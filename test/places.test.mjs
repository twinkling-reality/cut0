// The places of a film the person liked or turned down (src/places.mjs): each yes and no of theirs with a time is one, and an agent adds
// what it understood of it, what makes it work, what happens in it and how it was made. Whether they liked it is in their words, and no
// agent says so against them. The film, the clips and the words are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Refusal } from '../src/refusal.mjs';
import { agentActor } from '../src/store.mjs';
import { allWays } from '../src/place-pages.mjs';
import { placeClock, placesOf, samePlace } from '../src/places.mjs';
import { listFilm } from './list-film.mjs';
import { mint, startTestDaemon, tool } from './helpers.mjs';

const AGENT = agentActor('harbour-edit');
const WORKS = 'The radio plays before anything is seen, so the picture answers a question';
// A film of 200 s: a beginning, the town, the night, and the way home.
const CUT = { Start: { shots: [['a', 0, 10], ['b', 0, 10]] }, Town: { shots: [['c', 0, 40], ['d', 0, 40]] }, Night: { shots: [['e', 0, 30], ['f', 0, 30]] }, Home: { shots: [['g', 0, 20], ['h', 0, 20]] } };
function made(t) {
  const film = listFilm(t, { name: 'places', project: 'harbour', title: 'The harbour' });
  film.send('cut-1', CUT);
  film.send('cut-2', CUT);
  const ref = (place, more = {}) => film.store.addLevel(AGENT, 'reference', { project: 'harbour', level: 'work', reason: WORKS, ai_made: false, place, ...more }).id;
  const wrong = (place, field, says, more) => assert.throws(() => ref(place, more), (e) => e instanceof Refusal && e.problems.some((p) => p.field === field && says.test(p.fix)), `${field}: ${says}`);
  const say = (v) => film.relay(v).items[0].id;
  return { ...film, ref, wrong, say, places: (o) => placesOf(film.store, 'harbour', o) };
}

test('a yes or a no with a time is a place by itself, with the words and what kind of place it is', (t) => {
  const f = made(t);
  const love = f.say({ version: 'cut-2', t: '0:02 to 0:12', verdict: 'yes', text: 'the radio on the wall, I love that' });
  const no = f.say({ version: 'cut-2', t: 101, verdict: 'no', text: 'this comes out of nowhere' });
  const note = f.say({ version: 'cut-2', t: 130, verdict: 'note', text: 'who is that' });
  const [turned, liked, ...rest] = f.places();
  assert.equal(rest.length, 0, `a note is neither: ${note}`);
  assert.deepEqual([liked.id, liked.liked, liked.where, placeClock(liked), liked.said.map((x) => x.text)], [love, true, 'opening', '0:02 to 0:12', ['the radio on the wall, I love that']]);
  // At one time alone: the shot that plays there, with the two seconds before it.
  assert.deepEqual([turned.id, turned.liked, turned.where, turned.from_s, turned.until_s], [no, false, 'change', 99, 130]);
  // Said of the same place again it is the same place, and the newest of them; of another cut it is another.
  f.say({ version: 'cut-2', t: '0:03 to 0:11', verdict: 'yes', text: 'still the best opening' });
  assert.deepEqual(f.places().map((p) => [p.id, p.said.length]), [[love, 2], [no, 1]]);
  f.say({ version: 'cut-1', t: '0:03 to 0:11', verdict: 'yes', text: 'and here too' });
  assert.deepEqual(f.places().map((p) => [p.cut, p.liked]), [['cut-1', true], ['cut-2', true], ['cut-2', false]]);
});

test('an agent adds what makes it work, step by step, and how it was made', (t) => {
  const f = made(t);
  const love = f.say({ version: 'cut-2', t: '0:02 to 0:12', verdict: 'yes', text: 'the radio on the wall, I love that' });
  fs.mkdirSync(path.join(f.root, '3d')); fs.writeFileSync(path.join(f.root, '3d/radio.blend'), 'made up');
  const steps = [{ t: '0:06', what: 'The camera comes closer' }, { t: 2, what: 'Only the radio is heard' }];
  const id = f.ref({ name: 'The Radio', cut: 'cut-2', from: '0:02', to: 12, said: [love], steps, made: { with: 'Blender', file: '3d/radio.blend' }, idea: 'A sound first' });
  const [p, ...rest] = f.places();
  assert.equal(rest.length, 0, 'their yes is in it and stands nowhere beside it');
  assert.deepEqual([p.id, p.name, p.liked, p.where, p.cut, p.from_s, p.until_s, p.why, p.by], [id, 'The Radio', true, 'opening', 'cut-2', 2, 12, WORKS, 'harbour-edit']);
  assert.deepEqual([p.steps, p.made, p.idea], [[{ t: 2, what: 'Only the radio is heard' }, { t: 6, what: 'The camera comes closer' }], { with: 'Blender', file: '3d/radio.blend' }, 'A sound first']);
  // What they say there later is of the same place. Written down a second time it has to take the place of the first.
  const more = f.say({ version: 'cut-2', t: '0:02 to 0:10', verdict: 'yes', text: 'do that again' });
  assert.deepEqual(f.places().map((x) => [x.id, x.said.length]), [[id, 2]]);
  f.wrong({ name: 'The Wall', cut: 'cut-2', from: 2, to: 11, said: [more] }, 'place', new RegExp(`${id} is that place already`));
  const again = f.ref({ name: 'The Wall', cut: 'cut-2', from: 2, to: 11, said: [love, more] }, { supersedes: id });
  assert.deepEqual(f.places().map((x) => [x.id, x.name]), [[again, 'The Wall']]);
});

test('whether they liked it is in their words: an agent says it only where none of them is a yes or a no', (t) => {
  const f = made(t);
  const at = { name: 'Lanterns', cut: 'cut-2', from: 100, to: 110 };
  const no = f.say({ version: 'cut-2', t: '1:40 to 1:50', verdict: 'no', text: 'so random' });
  f.wrong({ ...at, said: [no], liked: true }, 'place.liked', /is a no of theirs to it/);
  const note = f.say({ verdict: 'note', text: 'the way the lanterns were' });
  f.wrong({ ...at, said: [note] }, 'place.liked', /none of these words is a yes or a no/);
  const read = f.ref({ ...at, said: [note], liked: true });
  assert.deepEqual(f.places().filter((p) => p.id === read).map((p) => [p.liked, p.read]), [[true, true]], 'and it is told as its reading');
  // Praise they typed is a yes, whatever it was passed on as; with something to change in it it is a note to work on.
  const typed = (text) => { const id = f.say({ verdict: 'note', version: 'cut-2', t: '0:30', text }); return f.places().find((p) => p.said.some((w) => w.id === id))?.liked; };
  assert.deepEqual([typed('I love this so much'), typed('I love this but it is too long')], [true, undefined]);
  // Liked after all: the newest of their answers holds.
  const yes = f.say({ version: 'cut-2', t: '1:40 to 1:50', verdict: 'yes', text: 'now it works' });
  const both = f.ref({ ...at, said: [no, yes] }, { supersedes: read });
  assert.equal(f.places().find((p) => p.id === both).liked, true);
});

test('a movie in the folder of the film is a place too, and a try names the one it came out of', (t) => {
  const f = made(t);
  for (const n of [1, 2]) fs.writeFileSync(path.join(f.root, `renders/ending-${n}.mp4`), 'made up');
  const one = f.say({ verdict: 'no', text: 'that ending is about nobody' });
  const two = f.say({ verdict: 'no', text: 'closer, but it is still flat', topics: ['ending'] });
  const first = f.ref({ name: 'The Empty Pier', file: 'renders/ending-1.mp4', from: 0, to: 12, said: [one], idea: 'The pier' });
  const second = f.ref({ name: 'The Full Pier', file: 'renders/ending-2.mp4', from: 0, to: 14, said: [two], after: first, idea: 'The pier' });
  assert.deepEqual(f.places().map((p) => [p.id, p.where, p.file, p.after ?? null]), [[second, 'ending', 'renders/ending-2.mp4', first], [first, 'ending', 'renders/ending-1.mp4', null]]);
  // The first is written anew: the second still came out of it.
  const anew = f.ref({ name: 'Nobody There', file: 'renders/ending-1.mp4', from: 0, to: 12, said: [one] }, { supersedes: first });
  assert.equal(f.places().find((p) => p.id === second).after, anew);
  f.wrong({ name: 'No', file: 'renders/ending-9.mp4', from: 0, to: 2, said: [one] }, 'place.file', /not there/);
  f.wrong({ name: 'No', file: '../other/ending.mp4', from: 0, to: 2, said: [one] }, 'place.file', /inside that folder/);
  f.wrong({ name: 'No', file: 'renders/ending-1.mp4', from: 0, to: 2, said: [one], after: 'z999' }, 'place.after', /id of the try/);
});

test('a cut and the movie of that name in the folder of the film are one film, and a sentence that was passed on twice is said once', (t) => {
  const f = made(t); for (const n of ['cut-2', 'cut-2-short']) fs.writeFileSync(path.join(f.root, `renders/${n}.mp4`), 'made up');
  const said = { verdict: 'yes', text: 'the radio on the wall, I love that', said_at: '2026-05-03T10:00:00Z' };
  const noted = f.say({ ...said, version: 'cut-2', t: '0:02 to 0:08' }); const again = f.say({ ...said, said_at: '2026-05-03T10:00:00.000Z', context: 'of the opening they were sent' }); assert.notEqual(noted, again);
  const at = f.ref({ name: 'Radio', file: 'renders/cut-2.mp4', from: 0, to: 14, said: [again] });
  const [one, ...more] = f.places(); assert.deepEqual([one.id, more.length], [at, 0]); assert.deepEqual(one.said.map((w) => w.id).sort(), [noted, again].sort(), 'both are known by their ids');
  const { liked } = allWays(f.store); assert.equal(liked.length, 1); assert.deepEqual(liked[0].places.map((p) => [p.name, p.said.length]), [['Radio', 1]]);
  // Another sentence on it is another one, also where the words are the same and the day is not; and a movie of another name is another film.
  f.say({ ...said, said_at: '2026-05-04T10:00:00Z', version: 'cut-2', t: '0:03 to 0:09' }); assert.equal(allWays(f.store).liked[0].places[0].said.length, 2);
  const short = f.say({ verdict: 'yes', text: 'the short one is lovely' }); f.ref({ name: 'Short Radio', file: 'renders/cut-2-short.mp4', from: 0, to: 14, said: [short] }); assert.equal(f.places().length, 2);
  assert.ok(samePlace({ file: 'renders/cut-2.mp4', from_s: 0, until_s: 9 }, { cut: 'cut-2', from_s: 2, until_s: 8 }) && !samePlace({ file: 'renders/cut-2.mp4', from_s: 0, until_s: 9 }, { file: 'old/cut-2.mp4', from_s: 0, until_s: 9 }) && !samePlace({ cut: 'cut-2', from_s: 0, until_s: 9 }, { cut: 'cut-1', from_s: 0, until_s: 9 }));
});

test('through its door cut0 takes the movie of a place by its file, and no other file name, and tells it to no other film', { timeout: 120000 }, async (t) => {
  const d = await startTestDaemon('places-door', { workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  const film = listFilm(t, { name: 'places-door', project: 'harbour', title: 'The harbour', store: d.store });
  listFilm(t, { name: 'places-door-two', project: 'island', title: 'The island', store: d.store }).send('cut-1', CUT);
  film.send('cut-1', CUT);
  fs.writeFileSync(path.join(film.root, 'renders/old-pier.mp4'), 'made up');
  const word = film.relay({ verdict: 'yes', text: 'this is the ending, everybody is there', topics: ['ending'] }).items[0].id;
  const agent = await mint(d, 'harbour-edit', ['read', 'propose']);
  const place = { name: 'All on the Pier', file: 'renders/old-pier.mp4', from: 0, to: 12, said: [word], where: 'ending' };
  const write = (more, reason = 'Everybody stands where the film began') => tool(d, agent, 'propose', { project: 'harbour', references: [{ level: 'work', reason, ai_made: false, place: { ...place, ...more } }] });
  for (const [r, field] of [[await write({}, 'It ends like renders/old-pier.mp4'), 'references[0].reason'], [await write({ name: 'old-pier.mp4' }), 'references[0].place.name'], [await write({ file: '/Users/somebody/old-pier.mp4' }), 'place.file']]) {
    assert.equal(r.status, 422, field); assert.ok(r.json.problems.some((p) => p.field.endsWith(field)), r.text);
  }
  const r = await write({}); assert.ok(r.status < 300, r.text);
  assert.deepEqual(placesOf(d.store, 'harbour').map((p) => [p.name, p.file]), [['All on the Pier', 'renders/old-pier.mp4']]);
  const other = await tool(d, agent, 'taste', { project: 'island', idea: 'everybody stands on the pier at the end', where: 'ending', film: 'The harbour' });
  assert.ok(other.status < 300, other.text); assert.match(other.text, /Everybody stands where the film began/); assert.doesNotMatch(other.text, /old-pier/);
  assert.deepEqual(['at', 'from', 'film'].map((k) => other.json.in_that_film[k]), ['0:00 to 0:12', 'The harbour', 'The harbour']);
});

test('without a movie it is what several of their words have in common, and no rule', (t) => {
  const f = made(t);
  const [a, b] = ['it comes out of nowhere', 'the market and then suddenly the boat'].map((text) => f.say({ verdict: 'no', text, topics: ['transition'] }));
  const id = f.store.addLevel(AGENT, 'reference', { project: 'harbour', level: 'work', reason: 'Nothing before the cut leads to what comes after it', place: { said: [a, b] } }).id;
  const [p] = f.places();
  assert.deepEqual([p.id, p.common, p.where, p.liked, p.why, p.said.map((x) => x.id)], [id, true, 'change', false, 'Nothing before the cut leads to what comes after it', [a, b]]);
  assert.equal(f.store.listPrecedents({ project: 'harbour', kind: 'rule' }).length, 0);
  f.wrong({ said: [a] }, 'place.said', /at least two/);
  f.wrong({ said: [a, b], from: 2 }, 'place.from', /goes with cut or file/);
});

test('words that are not there, not theirs or taken back carry no place', (t) => {
  const f = made(t);
  const at = { name: 'The Radio', cut: 'cut-2', from: 2, to: 12 };
  const love = f.say({ version: 'cut-2', t: '0:02 to 0:12', verdict: 'yes', text: 'love it' });
  f.wrong({ ...at, said: ['t999'] }, 'place.said[0]', /nothing the person said/);
  f.wrong({ ...at, said: [] }, 'place.said', /pass it on first with relay/);
  f.wrong({ ...at, cut: 'cut-9', said: [love] }, 'place.cut', /no cut that was sent/);
  f.wrong({ ...at, to: 1, said: [love] }, 'place.to', /before to/);
  f.wrong({ ...at, to: 500, said: [love] }, 'place.to', /3:20 long/);
  f.wrong({ ...at, name: 'a name that goes on and on', said: [love] }, 'place.name', /1 to 5 words/);
  f.wrong({ ...at, said: [love], steps: [{ t: 90, what: 'The boat' }] }, 'place.steps[0].t', /not between/);
  f.wrong({ ...at, said: [love], color: 'red' }, 'place.color', /./);
  const id = f.ref({ ...at, said: [love] });
  f.say({ version: 'cut-2', t: '0:02 to 0:12', verdict: 'reversal', text: 'no, not any more' });
  assert.ok(!f.places().some((p) => p.id === id), 'taken back, it is none any more');
});

test('what they keep to themselves is told to no agent', (t) => {
  const f = made(t);
  f.store.addPrecedent({ actor: 'owner', type: 'owner' }, 'harbour', { kind: 'pick', scope: 'item', pick: 'the light', text: 'this light is only for me', origin: 'watch:cut-2:30.00', class: 'P' });
  const reader = { seen: (_p, c) => c !== 'P', shown: () => true };
  assert.deepEqual([f.places().length, f.places({ reader }).length], [1, 0]);
});

test('the cuts that were sent are listed once, however many of them they spoke of', (t) => {
  const f = made(t);
  for (let n = 3; n <= 8; n++) { f.send(`cut-${n}`, CUT); f.say({ version: `cut-${n}`, t: '0:02 to 0:12', verdict: 'yes', text: `the radio again, in number ${n}` }); }
  const { db } = f.store; let listed = 0;
  db.prepare = (sql) => { if (/name = 'work_folder\.film' ORDER BY event/.test(sql)) listed++; return Object.getPrototypeOf(db).prepare.call(db, sql); };
  t.after(() => { delete db.prepare; });
  assert.deepEqual([f.places().length, listed], [6, 1]);
});
