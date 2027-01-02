// What the two pages about places read (src/place-pages.mjs): each way of telling a story they like, with every place it was seen in over all
// their films, what they turned down by its reason, and every try at a place of one film in its order. People, films and words are made up,
// and no clip is opened.
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentActor } from '../src/store.mjs';
import { watchLoved } from '../src/loved.mjs';
import { ownerRulesOf } from '../src/owner-rules.mjs';
import { allWays, createPlacePages, triesOf } from '../src/place-pages.mjs';
import { placesOf } from '../src/places.mjs';
import { boardGet, ownerPost, request, startTestDaemon, tool } from './helpers.mjs';
import { listFilm } from './list-film.mjs';

const AGENT = agentActor('harbour-edit');
const CUT = { Start: { shots: [['a', 0, 10], ['b', 0, 10]] }, Town: { shots: [['c', 0, 40], ['d', 0, 40]] }, Night: { shots: [['e', 0, 30], ['f', 0, 30]] }, Home: { shots: [['g', 0, 20], ['h', 0, 20]] } };
const WORKS = 'The radio is heard before anything is seen, so the picture answers a question';
const NOWHERE = 'Nothing before the cut leads to what comes after it';

// Two films of one person: an opening they like in the first, and one in the second that was built like it.
function films(t, how = {}) {
  const one = listFilm(t, { name: 'place-pages', project: 'harbour', title: 'The Harbour', ...how });
  one.send('cut-1', CUT);
  const two = listFilm(t, { name: 'place-pages-two', project: 'island', title: 'The Island', store: one.store });
  two.send('cut-1', CUT);
  watchLoved({ store: one.store });
  ownerRulesOf(one.store);
  const { store } = one;
  const say = (film, v) => film.relay(v).items[0].id;
  const write = (film, reason, place, more = {}) => store.addLevel(AGENT, 'reference', { project: film.project, level: 'work', reason, ai_made: false, place, ...more }).id;
  const press = (...ops) => { const { challenge, events } = store.ownerBegin(ops, null); return store.ownerFinish({ challenge, events }); };
  const love = say(one, { version: 'cut-1', t: '0:02 to 0:12', verdict: 'yes', text: 'I love how the radio opens it' });
  const radio = write(one, WORKS, { name: 'The Radio', cut: 'cut-1', from: 2, to: 12, said: [love], steps: [{ t: 2, what: 'Only the radio is heard' }, { t: 6, what: 'The camera comes closer' }], made: { with: 'Blender' } });
  return { one, two, store, say, write, press, love, radio };
}
const names = (way) => way.places.map((p) => p.name ?? p.id);

test('a way they like has every place that was built like the first one, over all films, and is called by what makes the first one work', (t) => {
  const { one, two, store, say, write, press, love, radio } = films(t);
  // One film alone: one way, one place of it, with the clip that stands there as long as there is no copy of it.
  let { films: of, liked, turned_down: noes, loose } = allWays(store);
  assert.deepEqual([of, noes, loose], [[{ id: 'harbour', title: 'The Harbour' }], [], []]);
  assert.equal(liked.length, 1);
  assert.deepEqual([liked[0].where, liked[0].kinds, liked[0].works, liked[0].rule], ['opening', ['opening'], { text: WORKS, by: 'agent', theirs: null }, null]);
  const [p] = liked[0].places;
  assert.deepEqual([p.id, p.film, p.state, p.name, p.cut, p.from_s, p.until_s, p.made, p.kept, p.far, p.copy], [radio, 'harbour', 'liked', 'The Radio', 'cut-1', 2, 12, { with: 'Blender' }, null, null, null]);
  assert.deepEqual(p.steps, [{ t: 0, what: 'Only the radio is heard' }, { t: 4, what: 'The camera comes closer' }], 'by its own seconds, as its copy plays');
  assert.deepEqual([p.clip.asset.length, p.clip.from_s, p.clip.to_s], [17, 0, 10], 'the clip that stands in the middle of it');

  // They keep it for all their films, and the ending of the second film is built like it.
  press({ op: 'keep_for_all', project: 'harbour', place: radio });
  const kept = allWays(store).liked[0].places[0];
  assert.ok(kept.kept && kept.far === 'all' && kept.id === radio, 'the place is there once, and as what the agent wrote');
  const wow = say(two, { version: 'cut-1', t: '2:50 to 3:20', verdict: 'yes', text: 'this is perfect' });
  const light = write(two, 'The light is heard to hum before it is seen', { name: 'The Lighthouse', cut: 'cut-1', from: 170, to: 200, said: [wow], like: kept.kept });
  ({ films: of, liked } = allWays(store));
  assert.deepEqual(of.map((f) => f.title), ['The Harbour', 'The Island']);
  assert.deepEqual([liked.length, names(liked[0]), liked[0].works.text, liked[0].kinds], [1, ['The Radio', 'The Lighthouse'], WORKS, ['opening', 'ending']]);

  // In their own words it is called by those.
  const [{ ref: own }] = press({ op: 'precedent', project: 'harbour', kind: 'note', scope: 'item', text: 'You want to know where it comes from', question: 'What makes it work?', origin: `works:${radio}` });
  const [way] = allWays(store).liked;
  assert.deepEqual([way.works, way.places.map((x) => [x.why, x.by, x.theirs])], [{ text: 'You want to know where it comes from', by: 'them', theirs: own }, [['You want to know where it comes from', 'them', own], ['The light is heard to hum before it is seen', 'agent', null]]]);

  // What they take back is gone, and what was built like it stands by itself.
  press({ op: 'reference', retire: allWays(store).liked[0].places[0].kept }, { op: 'precedent', project: 'harbour', kind: 'reversal', scope: 'item', supersedes: [love], text: 'Not liked any more.' });
  ({ liked } = allWays(store));
  assert.deepEqual(liked.map((w) => [names(w), w.works.text]), [[['The Lighthouse'], 'The light is heard to hum before it is seen']]);
  assert.equal(liked[0].places[0].id, light);
});

test('how far a place goes is told with the word that said so, and is open again when that is taken back', (t) => {
  const { store, press, love } = films(t);
  const now = () => { const [p] = allWays(store).liked[0].places; return [p.far, p.far_by]; };
  assert.deepEqual(now(), [null, null], 'nobody asked them');
  const [{ ref }] = press({ op: 'precedent', project: 'harbour', kind: 'note', scope: 'item', text: 'Only for this film.', question: 'Is it for all your films, or only for this one?', origin: `films:${love}`, for_films: 'this' });
  assert.deepEqual(now(), ['this', ref]);
  press({ op: 'precedent', project: 'harbour', kind: 'reversal', scope: 'item', supersedes: [ref], text: 'Not decided yet.' });
  assert.deepEqual(now(), [null, null]);
});

test('what they turned down stands by its reason, with the tries cut0 knows a place of and the words it knows none of', (t) => {
  const { one, store, say, write, press } = films(t);
  const at = say(one, { version: 'cut-1', t: 101, verdict: 'no', text: 'the night comes out of nowhere' });
  const noes = ['suddenly there is a boat', 'no reason at all to go to the market'].map((text) => say(one, { verdict: 'no', text, topics: ['transition'] }));
  let ways = allWays(store);
  // Nobody read a reason in them yet: the one with a time is a try, the others are words.
  assert.deepEqual([ways.turned_down.map((w) => [w.works, w.places.length, w.words.length, w.rule]), ways.loose.map((w) => w.id).sort()], [[[null, 1, 0, null]], [...noes].sort()]);
  write(one, NOWHERE, { said: [at, ...noes] });
  ways = allWays(store);
  assert.deepEqual([ways.turned_down.length, ways.loose.length], [1, 0]);
  const [way] = ways.turned_down;
  const reading = way.id;
  assert.deepEqual([way.where, way.works, way.places.map((p) => [p.state, p.said.map((w) => w.text)]), way.words.map((w) => [w.id, w.film])], ['change', { text: NOWHERE, by: 'agent', theirs: null }, [['no', ['the night comes out of nowhere']]], noes.map((id) => [id, 'harbour'])]);
  // It is a rule only where they make it one, here or for all their films, and none again when they take it back.
  const rule = () => { const { id, film, level } = allWays(store).turned_down[0].rule; return [!!id, film, level]; };
  assert.deepEqual(rule(), [false, 'harbour', null]);
  assert.equal(way.rule.text, `No change like this: ${NOWHERE}`);
  press({ op: 'rule', project: way.rule.film, text: way.rule.text, level: 'person' });
  assert.deepEqual(rule(), [true, 'harbour', 'person']);
  const { id } = allWays(store).turned_down[0].rule;
  press({ op: 'rule', project: 'harbour', rule: id, level: 'work' });
  assert.deepEqual(rule(), [true, 'harbour', 'work']);
  // Put in their own words since, it is that rule still.
  press({ op: 'precedent', project: 'harbour', kind: 'note', scope: 'item', text: 'I do not know why we are there', question: 'Why not?', origin: `works:${reading}` });
  assert.deepEqual([allWays(store).turned_down[0].works.text, allWays(store).turned_down[0].works.by, rule()], ['I do not know why we are there', 'them', [true, 'harbour', 'work']]);
  press({ op: 'rule', project: 'harbour', rule: allWays(store).turned_down[0].rule.id, drop: true });
  assert.deepEqual(rule(), [false, 'harbour', null]);
});

test('a reason read in two films, and made a rule in the first, is of its own film in each: what they say of it there stands there', (t) => {
  const { one, two, store, say, write, press } = films(t);
  const [a, b] = [one, two].map((f) => write(f, NOWHERE, { said: [say(f, { verdict: 'no', text: 'suddenly there is a boat', topics: ['transition'] }), say(f, { verdict: 'no', text: 'no reason at all to go there', topics: ['transition'] })] }));
  const way = (id) => allWays(store).turned_down.find((w) => w.id === id);
  press({ op: 'rule', project: way(a).film, text: way(a).rule.text, level: 'person' });
  assert.deepEqual([a, b].map((id) => [way(id).film, way(id).rule.film]), [['harbour', 'harbour'], ['island', 'harbour']]);
  press({ op: 'precedent', project: way(b).film, kind: 'note', scope: 'item', text: 'It comes out of nothing', question: 'Why not?', origin: `works:${b}` });
  assert.deepEqual([a, b].map((id) => way(id).works.by), ['agent', 'them']);
});

test('a word about another film stands with that film\'s place, and says in which film they said it', (t) => {
  const { two, store, radio } = films(t);
  const again = two.relay({ film: 'harbour', verdict: 'yes', text: 'the radio in the opening of the harbour is still the best' }).items[0].id;
  const [p] = allWays(store).liked.flatMap((w) => w.places).filter((x) => x.id === radio);
  assert.deepEqual(p.said.map((w) => [w.id === again, w.film ?? null]), [[false, null], [true, 'island']]);
  assert.deepEqual(placesOf(store, 'harbour').length, 1);
});

test('the tries at a place of a film stand in the order they spoke of them, each with how they took it, and then what is about to be made', (t) => {
  const { one, store, say, write, radio } = films(t);
  for (const f of ['ending-1', 'ending-2', 'ending-3']) fs.writeFileSync(path.join(one.root, `renders/${f}.mp4`), 'made up');
  const no = say(one, { verdict: 'no', text: 'that ending is about nobody' });
  const first = write(one, 'It shows none of the people', { name: 'The Empty Pier', file: 'renders/ending-1.mp4', from: 0, to: 12, said: [no], idea: 'The Empty Pier' });
  const both = ['I love the boats', 'but the song is wrong here'].map((text, i) => say(one, { verdict: i ? 'no' : 'yes', text, topics: ['ending'] }));
  const second = write(one, 'Everybody leaves by water', { name: 'The Boats', file: 'renders/ending-2.mp4', from: 0, to: 20, said: both, after: first });
  const yes = say(one, { version: 'cut-1', t: '3:05 to 3:15', verdict: 'yes', text: 'yes, take that one' });
  const { film, tries, liked, ideas } = triesOf(store, 'harbour');
  assert.deepEqual(film, { id: 'harbour', title: 'The Harbour' });
  assert.deepEqual(tries.map((p) => [p.id, p.where, p.state, p.after]), [[radio, 'opening', 'liked', null], [first, 'ending', 'no', null], [second, 'ending', 'partly', first], [yes, 'ending', 'yes', null]]);
  assert.equal(tries[1].idea, 'The Empty Pier');
  assert.deepEqual(ideas, []);
  // A plain yes lets a place pass: it is a try of the film, and nothing they said they like.
  assert.ok(!allWays(store).liked.some((w) => w.places.some((p) => p.id === yes)));
  assert.ok(liked.some((p) => p.id === radio && p.works.text === WORKS), 'what one can be built like is there with what makes it work');
});

test('the page reads both, an agent neither; what an agent asked about last is the next try, until one comes', { timeout: 240000 }, async (t) => {
  const d = await startTestDaemon('place-pages', { workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  const film = listFilm(t, { name: 'place-pages-run', project: 'harbour', title: 'The Harbour', store: d.store });
  film.send('cut-1', CUT);
  const token = /Bearer (\S+?)"/.exec((await ownerPost(d, 'connect', { project: 'harbour' })).json.connect.line)[1];
  film.relay({ version: 'cut-1', t: '0:02 to 0:12', verdict: 'yes', text: 'I love how the radio opens it' });
  const read = async (q = '') => (await boardGet(d, `/api/board/film-places${q}`)).json;
  assert.deepEqual((await read()).liked.map((w) => w.works), [null], 'nobody wrote down what makes it work');
  await tool(d, token, 'taste', { project: 'harbour', idea: 'The film ends on the radio, which plays on in an empty kitchen.' });
  const [idea, ...more] = (await read('?project=harbour')).ideas;
  assert.deepEqual([idea.where, idea.text, more.length], ['ending', 'The film ends on the radio, which plays on in an empty kitchen.', 0]);
  film.relay({ version: 'cut-1', t: '3:05 to 3:15', verdict: 'no', text: 'no, not in a kitchen' });
  assert.deepEqual((await read('?project=harbour')).ideas, [], 'they have seen it');
  assert.equal((await boardGet(d, '/api/board/film-places?film=harbour')).status, 422);
  assert.equal((await boardGet(d, '/api/board/film-places?project=nowhere')).status, 404);
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/film-places`, { headers: { authorization: `Bearer ${token}` } })).status, 403);
  // The mark the page hears moves with each word of theirs, and as a copy is there.
  const pages = createPlacePages({ store: d.store });
  const was = pages.state().mark;
  film.relay({ verdict: 'no', text: 'that ending is about nobody' });
  assert.ok(was !== pages.state().mark && pages.state(1).mark !== pages.state(2).mark);
});
