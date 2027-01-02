// What a person says of a place of a film, as an agent passes it on (src/place-said.mjs, src/door-tools/relay-verdicts.mjs): praise lands
// with its place, they are asked once whether it is for all their films, and a film they name is looked up for them. People, films and words are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { listFilm } from './list-film.mjs';
import { filmMeant, praises } from '../src/place-said.mjs';
import { createLovedViews, keptPlace, lovedBefore, lovedOnMac, lovedTold, watchLoved } from '../src/loved.mjs';
import { placesOf } from '../src/places.mjs';
import { within } from '../src/own-film.mjs';

const AGENT = { actor: 'lane-1', type: 'agent' };
const CUT = { Morning: { shots: [['a', 0, 6], ['b', 0, 14]] }, Boat: { shots: [['c', 0, 30], ['d', 0, 30]] }, Market: { shots: [['e', 0, 40], ['f', 0, 40]] }, Night: { shots: [['g', 0, 20], ['h', 0, 20]] } };
// Two films of one person: the first was sent, of the second there is only its footage so far.
function films(t) {
  const one = listFilm(t, { name: 'place-said', project: 'harbour', title: 'The Harbour' });
  one.send('cut-1', CUT);
  const two = listFilm(t, { name: 'place-said-two', project: 'island', title: 'The Island', store: one.store });
  two.send('cut-1', { Ferry: { shots: [['a', 0, 30], ['b', 0, 30]] }, Hill: { shots: [['c', 0, 30], ['d', 0, 30]] } });
  return { one, two, store: one.store, later: () => within(['island'], () => lovedBefore(one.store, 'island')) };
}
const LOVE = { version: 'cut-1', t: '0:02 to 0:12', verdict: 'yes', text: 'I love how the radio opens it' };
const wrong = (film, v, field, re) => assert.throws(() => film.relay(v), (e) => { assert.deepEqual(e.problems?.map((p) => p.field), [field], e.stack); assert.match(e.problems[0].fix, re); return true; });

test('they are asked once whether what they like is for all their films, and not for a mere yes', (t) => {
  const { one, later } = films(t);
  assert.ok(praises('this is amazing') && !praises('yes, take it') && !praises('the boat at noon'));
  assert.equal(one.relay({ version: 'cut-1', t: '0:30', verdict: 'yes', text: 'yes' }).ask, undefined);
  const r = one.relay(LOVE);
  const id = r.items[0].id;
  assert.match(r.ask, /^Ask them once, as you next write to them: .*I love how the radio opens it.*in your other films too, or only in this one\?/);
  assert.ok(r.ask.includes(`{"place": "${id}", "for": "all_films"`), r.ask);
  assert.ok(r.line.includes(`"said": ["${id}"]`) && /what makes it work/.test(r.line), r.line);
  assert.deepEqual(later(), [], 'nothing goes into another film before they say so');
  // More praise of the same place: they were asked.
  assert.equal(one.relay({ ...LOVE, text: 'still love it' }).ask, undefined);
  // Of another place they are asked too.
  assert.match(one.relay({ version: 'cut-1', t: '1:00 to 1:12', verdict: 'yes', text: 'this part is so good' }).ask, /so good/);
});

test('their yes takes it along into every film, in their words, with what an agent knows of it by now', (t) => {
  const { one, store, later } = films(t);
  const id = one.relay(LOVE).items[0].id;
  wrong(one, { place: id, for: 'all_films', text: 'hm maybe later' }, 'verdicts[0].for', /do not say/);
  wrong(one, { place: id, for: 'everywhere', text: 'yes' }, 'verdicts[0].for', /for is "all_films"/);
  wrong(one, { place: 't999', for: 'all_films', text: 'yes' }, 'verdicts[0].place', /is no place of harbour/);
  const r = one.relay({ place: id, for: 'all_films', text: 'yes please, in all of them' });
  const { kept } = r.items[0];
  assert.match(kept, /^z\d+$/);
  assert.match(r.line, /goes along into all their films/);
  assert.deepEqual(later().map((x) => x.id), [kept]);
  assert.match(later()[0].text, /an opening.*I love how the radio opens it/);
  wrong(one, { place: kept, for: 'all_films', text: 'yes' }, 'verdicts[0].for', /is kept for all their films already/);
  // What makes it work is written down after it: the other film hears that too, by its own seconds, and not where it is from.
  store.addLevel(AGENT, 'reference', { project: 'harbour', level: 'work', reason: 'A sound nobody can place makes you wait for the picture', ai_made: false, place: { name: 'The Radio', cut: 'cut-1', from: 2, to: 12, said: [id], steps: [{ t: 2, what: 'Only the radio' }, { t: 6, what: 'All of it, at once' }] } });
  const told = within(['island'], () => lovedTold(store, store.levelHeard(store.getLevelRecord('reference', kept))));
  assert.equal(told.principle.text, 'A sound nobody can place makes you wait for the picture');
  assert.deepEqual([told.where, told.long_s, told.steps], ['opening', 10, [{ after_s: 0, what: 'Only the radio' }, { after_s: 4, what: 'All of it, at once' }]]);
  for (const own of ['harbour', 'cut-1', '"from_s"']) assert.ok(!JSON.stringify(told).toLowerCase().includes(own), own);
});

test('only for this film is an answer too, and they are not asked again', (t) => {
  const { one, store, later } = films(t);
  const id = one.relay(LOVE).items[0].id;
  wrong(one, { place: id, for: 'this_film', text: 'yes, all my films' }, 'verdicts[0].for', /yes to all their films/);
  assert.match(one.relay({ place: id, for: 'this_film', text: 'no, just this one' }).line, /stays with this film/);
  assert.deepEqual(later(), []);
  assert.equal(one.relay({ version: 'cut-1', t: '0:03 to 0:11', verdict: 'yes', text: 'I love this opening so much' }).ask, undefined);
  assert.equal(placesOf(store, 'harbour').length, 1, 'the answer is no praise of its own');
});

test('said with the praise itself, no question is left', (t) => {
  const { one, later } = films(t);
  wrong(one, { ...LOVE, for: 'all_films' }, 'verdicts[0].for', /do not say/);
  const r = one.relay({ ...LOVE, text: 'I love this, I want it in all my films', for: 'all_films' });
  assert.equal(r.ask, undefined);
  assert.deepEqual(later().map((x) => x.id), [r.items[0].kept]);
  wrong(one, { verdict: 'note', text: 'in all my films', t: '0:04', version: 'cut-1', for: 'all_films' }, 'verdicts[0].for', /goes with a yes/);
});

test('another film they name is looked up, and the place they mean goes along into all of them', (t) => {
  const { one, two, store } = films(t);
  one.relay({ version: 'cut-1', t: '1:10 to 1:20', verdict: 'yes', text: 'the boat there is so good' });
  const love = one.relay(LOVE).items[0].id;
  const r = two.relay({ film: 'the harbour', verdict: 'yes', text: 'start it like the opening of the harbour' });
  const { kept } = r.items[0];
  assert.match(r.line, new RegExp(`They mean an opening: cut0://reference/${kept}`));
  const said = store.getLevelRecord('reference', kept).loved;
  assert.deepEqual([said.place.from_s, said.place.until_s, said.said.map((x) => x.text)], [2, 12, ['start it like the opening of the harbour', LOVE.text]]);
  assert.equal(store.getPrecedent(r.items[0].id).origin, `film:harbour:${love}`);
  // The words are in the film they were said in, and it is no place of that one.
  assert.equal(placesOf(store, 'island').length, 0);
  // Said again there is one of it, with both their words.
  const again = two.relay({ film: 'The Harbour', verdict: 'yes', text: 'that opening with the radio, like in the harbour' }).items[0].kept;
  assert.deepEqual([store.getLevelRecord('reference', kept).status, store.getLevelRecord('reference', again).loved.said.length], ['superseded', 3]);
  // A no to it is kept as what they said, and takes nothing along.
  assert.equal(two.relay({ film: 'The Harbour', verdict: 'no', text: 'not like the ending of the harbour' }).items[0].kept, undefined);
  wrong(two, { film: 'The Lighthouse', verdict: 'yes', text: 'like there' }, 'verdicts[0].film', /no other film called "The Lighthouse"/);
  wrong(two, { film: 'The Island', verdict: 'yes', text: 'like there' }, 'verdicts[0].film', /no other film/);
  wrong(two, { film: 'The Harbour', verdict: 'yes', text: 'like in there' }, 'verdicts[0].film', /do not say which place/);
});

test('what makes a place of another film work is written down there, on what they said of it while they worked on this one', (t) => {
  const { one, two, store } = films(t);
  fs.writeFileSync(path.join(one.root, 'renders/whole.mp4'), 'made up');
  const r = two.relay({ film: 'harbour', verdict: 'yes', text: 'start it like the opening of the harbour' });
  const [{ id }] = r.items;
  assert.ok(r.line.includes('propose {"project": "harbour"') && r.line.includes(`"said": ["${id}"]`), r.line);
  const write = (said, more = {}) => store.addLevel(AGENT, 'reference', { project: 'harbour', level: 'work', reason: 'A sound nobody can place makes you wait for the picture', ai_made: false, place: { name: 'The Radio', file: 'renders/whole.mp4', from: 3, to: 9, said, steps: [{ t: 5, what: 'All of it, at once' }], ...more } }).id;
  // A chat that hears this film alone is told nothing of the other, and its words are none there.
  const here = within(['island'], () => two.relay({ film: 'harbour', verdict: 'yes', text: 'again, start it like the harbour', topics: ['opening'] }));
  assert.ok(!/propose|"harbour"/.test(here.line), here.line);
  within(['harbour'], () => assert.throws(() => write([id]), (e) => /is nothing the person said of harbour/.test(e.problems[0].fix)));
  // Of no film they named it is no word of this one.
  const other = two.relay({ version: 'cut-1', t: '0:30', verdict: 'yes', text: 'I love the ferry' }).items[0].id;
  assert.throws(() => write([other]), (e) => /is nothing the person said of harbour/.test(e.problems[0].fix));
  const place = write([id]);
  assert.deepEqual(placesOf(store, 'harbour').map((p) => [p.id, p.liked, p.where, p.said.map((w) => w.id)]), [[place, true, 'opening', [id]]]);
  // cut0 had taken the whole first part for it, as they named no time: what is kept for all their films is now what the agent found.
  const { loved } = keptPlace(store, here.items[0].kept);
  assert.deepEqual([loved.principle, loved.place.name, loved.place.file, loved.place.from_s, loved.place.until_s], ['A sound nobody can place makes you wait for the picture', 'The Radio', 'renders/whole.mp4', 3, 9]);
  // Praised again while they work on the other film, it is one more word on it, and a no is of what they work on.
  const more = two.relay({ film: 'harbour', verdict: 'yes', text: 'the radio in the opening of the harbour is still the best' }).items[0].id;
  two.relay({ film: 'harbour', verdict: 'no', text: 'not like the opening of the harbour' });
  assert.deepEqual(placesOf(store, 'harbour').map((p) => p.said.map((w) => w.id)), [[id, more]]);
  assert.deepEqual(within(['harbour'], () => placesOf(store, 'harbour')), [], 'a chat of that film alone is told nothing that was said in another');
});

test('of a film they said nothing about, its opening and its ending are found in its cut, or the time they give', (t) => {
  const { one, two, store } = films(t);
  const at = (r) => { const { place } = store.getLevelRecord('reference', r.items[0].kept).loved; return [place.where, place.cut, place.from_s, place.until_s]; };
  assert.deepEqual(at(two.relay({ film: 'harbour', verdict: 'yes', text: 'end it like the harbour', topics: ['ending'] })), ['ending', 'cut-1', 160, 200]);
  assert.deepEqual(at(two.relay({ film: 'harbour', t: '1:20 to 1:24', verdict: 'yes', text: 'this is how the harbour does it' })), ['change', 'cut-1', 80, 84]);
  // Two films by one name: they are asked which.
  listFilm(t, { name: 'place-said-three', project: 'harbour-2', title: 'The Harbour', store }).send('cut-1', CUT);
  assert.equal(filmMeant(store, 'the harbour', { but: 'island' }).film.id, 'harbour', 'one with their words in it comes first');
  one.relay({ place: placesOf(store, 'harbour')[0]?.id ?? one.relay(LOVE).items[0].id, verdict: 'note', text: 'so that there is one' });
});

test('words on a place that is known need no time, also where it is in a movie that was no cut', (t) => {
  const { one, store } = films(t);
  fs.writeFileSync(path.join(one.root, 'renders/ending-1.mp4'), 'made up');
  const first = one.relay({ verdict: 'no', text: 'that ending is about nobody' }).items[0].id;
  const place = store.addLevel(AGENT, 'reference', { project: 'harbour', level: 'work', reason: 'It shows none of the people', ai_made: true, place: { name: 'The Empty Pier', file: 'renders/ending-1.mp4', from: 0, to: 12, said: [first] } }).id;
  one.relay({ place, verdict: 'no', text: 'and it is too dark' });
  assert.deepEqual(placesOf(store, 'harbour').map((p) => [p.id, p.said.map((x) => x.text)]), [[place, ['that ending is about nobody', 'and it is too dark']]]);
  // In a cut it is a word at that time.
  const love = one.relay(LOVE).items[0].id;
  one.relay({ place: love, verdict: 'note', text: 'but turn the radio up' });
  assert.equal(store.listPrecedents({ project: 'harbour', kind: 'note' })[0].origin, 'watch:cut-1:2.00-12.00');
  wrong(one, { place: love, t: '0:30', verdict: 'no', text: 'no' }, 'verdicts[0].t', /leave t out/);
});

test('praise of no place is to be found and written down by the agent, without a word more from them', (t) => {
  const { one } = films(t);
  const r = one.relay({ verdict: 'yes', text: 'the thing with the radio is genius', context: 'said of the whole film' });
  assert.equal(r.ask, undefined);
  assert.match(r.line, new RegExp(`They said in ${r.items[0].id} what they like, and not where it is\\.`));
});

test('where it is to be watched is said on this Mac alone, and to no chat of another film', (t) => {
  const { one, store } = films(t);
  const id = one.relay({ ...LOVE, text: 'I love this, I want it in all my films', for: 'all_films' }).items[0].kept;
  fs.writeFileSync(path.join(one.root, 'renders/cut-1.mp4'), 'made up');
  const here = lovedOnMac(store, id);
  assert.deepEqual([here.movie.path, here.movie.there, here.movie.from_s, here.movie.to_s], [path.join(one.root, 'renders/cut-1.mp4'), true, 2, 12]);
  assert.match(here.line, /Watch it: .*cut-1\.mp4, 0:02 to 0:12/);
  assert.match(lovedOnMac(store).line, new RegExp(`${id}, an opening`));
  const page = createLovedViews({ store }).route('/api/board/loved', new URLSearchParams()).items[0];
  assert.deepEqual([page.id, page.film.title, page.place.where, page.place.cut, page.from_s, page.to_s, page.clip], [id, 'The Harbour', 'opening', 'cut-1', 2, 12, null]);
  const told = within(['island'], () => JSON.stringify(lovedTold(store, store.levelHeard(store.getLevelRecord('reference', id)))));
  for (const own of [one.root, 'cut-1', 'harbour']) assert.ok(!told.toLowerCase().includes(own.toLowerCase()), own);
});

test('their own press keeps it for all their films too, and what makes it work is told in their own words wherever they wrote those', (t) => {
  const { one, store } = films(t);
  const love = one.relay(LOVE).items[0].id;
  watchLoved({ store });
  const press = (op) => { const { challenge, events } = store.ownerBegin([{ project: 'harbour', ...op }], null); return store.ownerFinish({ challenge, events })[0].ref; };
  const note = (of, text, more = {}) => press({ op: 'precedent', kind: 'note', scope: 'item', text, question: 'What makes it work?', origin: `works:${of}`, ...more });
  const place = () => placesOf(store, 'harbour').find((p) => p.said.some((w) => w.id === love));
  const first = note(love, 'You hear it before you see it');
  assert.deepEqual([place().why, place().theirs, place().said.length, place().by], ['You hear it before you see it', first, 1, undefined], 'nobody wrote anything of it yet, and it is no word on the place');
  const id = press({ op: 'keep_for_all', place: love });
  const written = store.addLevel(AGENT, 'reference', { project: 'harbour', level: 'work', reason: 'The radio is old', ai_made: false, place: { name: 'The Radio', cut: 'cut-1', from: 2, to: 12, said: [love] } }).id;
  const kept = () => keptPlace(store, id).loved;
  const other = () => within(['island'], () => lovedTold(store, store.levelHeard(store.getLevelRecord('reference', id)))).principle;
  assert.deepEqual([place().id, place().why, place().read, kept().principle, kept().theirs, other()], [written, 'You hear it before you see it', 'The radio is old', 'You hear it before you see it', first, { text: 'You hear it before you see it', by: 'them' }]);
  assert.match(lovedOnMac(store, id).line, /What makes it work, in their own words: "You hear it before you see it"/);
  // Said otherwise, by the id it has now, and then not at all: it is as the agent read it, in both films.
  const second = note(written, 'You look for where it comes from', { supersedes: [first] });
  assert.deepEqual([place().theirs, kept().principle, other().by], [second, 'You look for where it comes from', 'them']);
  press({ op: 'precedent', kind: 'reversal', scope: 'item', supersedes: [second], text: 'Not said any more.' });
  assert.deepEqual([place().why, place().theirs, kept().principle, other()], ['The radio is old', undefined, 'The radio is old', { text: 'The radio is old', by: 'an agent, not confirmed by them' }]);
  // What they keep to themselves is told to nobody, and an agent cannot say it for them.
  note(written, 'It is the one of my grandmother', { class: 'P' });
  assert.deepEqual([place().why, kept().principle, other().text], ['It is the one of my grandmother', 'The radio is old', 'The radio is old']);
  assert.equal(placesOf(store, 'harbour', { reader: { owner: false, seen: (_, c) => c === 'D' } }).find((p) => p.id === written).why, 'The radio is old');
  store.addPrecedent({ actor: 'relayed', type: 'agent', relayed_by: 'lead' }, 'harbour', { kind: 'note', scope: 'item', text: 'It is loud', words_kind: 'verbatim', origin: `works:${written}` });
  assert.equal(place().why, 'It is the one of my grandmother');
  // None of it is a task for whoever works on the film.
  assert.ok(!store.standingFor({ project: 'harbour', scene: null }).some((p) => String(p.origin).startsWith('works:')));
});
