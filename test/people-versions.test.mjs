// How much of each person, place and thing is in a version beside the one before it, who is spoken of in
// it, and what an agent is told of it by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { outstanding, presenceOfProject } from '../src/presence.mjs';
import { lasting } from '../src/presence-words.mjs';
import { madeFilm } from './people-made.mjs';

const film = (name) => madeFilm(openStore, { DAEMON, agentActor, extractorActor }, path.join(tmpDir(`versions-${name}`), 'cut0.db'));
const [ANN, BEN, CAS] = [0, 1, 2].map((i) => Array.from({ length: 8 }, (_, k) => (k === i ? 1 : 0)));
const looks = (n, ...who) => Array.from({ length: n }, () => who);
const agent = (seen = ['D'], speech = false) => ({ owner: false, lane: null, seen: (_p, cls) => seen.includes(cls), speechSeen: () => speech, shown: () => true });
const of = (f, version, reader) => presenceOfProject(f.store, 'film', { version, ...(reader ? { reader } : {}) }).version;

// Ann alone, Ann and Ben, Cas, a shore with nobody.
function shoot(name) {
  const f = film(name);
  const a = f.clip(looks(40, ANN), { labels: looks(40, 'beach') });
  const ab = f.clip(looks(30, ANN, BEN), { labels: looks(30, 'dog') });
  const c = f.clip(looks(60, CAS));
  const shore = f.clip(looks(30), { labels: looks(30, 'beach') });
  return { f, a, ab, c, shore };
}

test('a version says how much more or less of everybody is in it than in the one before', () => {
  const { f, a, ab, shore } = shoot('beside');
  f.do('name_person', { person: 'person-1', name: 'Ann' });
  const one = f.version('One', [[a, 0, 33], [ab, 0, 20], [shore, 0, 8]]);
  const two = f.version('Two', [[a, 0, 33], [ab, 0, 8], [shore, 0, 20]]);
  assert.equal(of(f, one).before, undefined, 'nothing is before the first');
  const v = of(f, two);
  assert.deepEqual([v.before.version, v.before.why], [one, 'the one before it in its part']);
  assert.deepEqual(v.before.people.map((p) => [p.name ?? p.id, p.seconds, p.was]), [['Ann', 41, 53], ['person-3', 8, 20]]);
  assert.deepEqual(v.before.lines, [
    'Ann is in 41 s, 12 s less.', 'Person 3 is in 8 s, 12 s less.',
    '"beach" is in 53 s, 12 s more.', '"dog" is in 8 s, 12 s less.',
    'Person 2 is not in it at all, and in 1 min of the footage.',
    'Nobody is seen in the last 20 s, 8 s before.',
  ]);
  assert.deepEqual([v.nobody_s, v.nobody_at_end_s], [20, 20]);
  // An agent reads the same numbers, without a name that is the owner's own.
  const told = of(f, two, agent());
  assert.equal(told.before.lines[0], 'Person 1 is in 41 s, 12 s less.');
  assert.ok(!JSON.stringify(told).includes('Ann'));
  f.store.close();
});

test('who is gone and who is new is said as that, beside the version it was made from', () => {
  const { f, a, c } = shoot('gone');
  const one = f.version('One', [[a, 0, 10]]);
  f.version('Two', [[a, 0, 10], [c, 0, 5]]);
  const three = f.version('Three', [[c, 0, 9]], { more: { parent: one } });
  const v = of(f, three);
  assert.deepEqual([v.before.version, v.before.why], [one, 'made from it']);
  assert.deepEqual(v.before.lines.slice(0, 2), ['It runs 9 s, 1 s less.', 'Person 1 is not in it any more: 10 s before.']);
  assert.ok(v.before.lines.includes('Person 2 is in 9 s, and was not in it before.'));
  f.store.close();
});

test('a list of shots that is not cut yet is counted shot by shot, also when cut0 lacks a clip of it', () => {
  const { f, a, ab, shore } = shoot('list');
  const one = f.version('One', [[a, 0, 10]]);
  const id = f.version('Two', [[a, 0, 1]]);
  f.list(id, [{ media: a, in: 0, out: 6 }, { media: 'not-here.mov', in: 0, out: 4 }, { media: ab, in: 2, out: 5 }, { media: shore, in: 0, out: 7 }]);
  const v = of(f, id);
  assert.equal(v.duration_s, 20);
  assert.deepEqual(v.people.map((p) => [p.id, p.seconds]), [['person-1', 9], ['person-3', 3]]);
  assert.deepEqual([v.not_known_s, v.nobody_at_end_s, v.before.version], [4, 7, one]);
  // Placed by its frames, with a shot at half speed, the same people for as long as they play.
  f.list(id, [{ media: a, in: 0, out: 6, rec: [0, 180] }, { media: ab, in: 2, out: 5, rec: [180, 360], speed: 50 }]);
  assert.deepEqual(of(f, id).people.map((p) => [p.id, p.seconds]), [['person-1', 12], ['person-3', 6]]);
  // A shot with no length yet says nothing, and says so.
  f.list(id, [{ media: a, in: 0, out: 6 }, { media: ab }]);
  assert.deepEqual([of(f, id).people.map((p) => p.seconds), of(f, id).shots_without_length], [[6], 1]);
  f.store.close();
});

test('who and what is spoken of is counted where it plays; an agent is told only as the owner shares it', () => {
  const { f, a, ab } = shoot('spoken');
  f.do('name_person', { person: 'person-1', name: 'Ann Lee' });
  f.say(a, [[1, 'Is'], [1.5, "Ann's"], [2, 'dog'], [2.5, 'here'], [12, 'Ann']]);
  f.say(ab, [[3, 'Dogs!'], [4, 'ann'], [5, 'annual']]);
  const id = f.version('One', [[a, 0, 10], [ab, 0, 10]]);
  assert.deepEqual(of(f, id).spoken, [{ id: 'person-1', kind: 'person', label: 'Ann Lee', times: 2, first_s: 1.5 }, { id: 'dog', kind: 'thing', label: 'dog', times: 2, first_s: 2 }]);
  // All that is said in the film's own answer is the film's: that of its newest version, while none is picked.
  assert.deepEqual(presenceOfProject(f.store, 'film').film.spoken, of(f, id).spoken);
  const closed = of(f, id, agent());
  assert.deepEqual([closed.spoken, closed.spoken_left_out], [undefined, 'How often somebody or something is spoken of is left out: the owner has not shared what people say for this film. The owner can share what people say in cut0: Settings, Permissions, "Read what people say".']);
  // Shared speech does not share the name.
  assert.deepEqual(of(f, id, agent(['D'], true)).spoken.map((x) => x.label), ['dog']);
  assert.deepEqual(of(f, id, agent(['D', 'P'], true)).spoken.map((x) => [x.label, x.times]), [['Ann Lee', 2], ['dog', 2]]);
  f.store.close();
});

test('a thing with a double word is spoken of when one of its halves is said', () => {
  const f = film('double');
  const a = f.clip(looks(20), { labels: looks(20, 'sunset_sunrise') });
  f.say(a, [[1, 'What'], [1.5, 'a'], [2, 'sunset'], [3, 'or'], [4, 'two']]);
  const id = f.version('One', [[a, 0, 10]]);
  assert.deepEqual(of(f, id).spoken, [{ id: 'sunset-or-sunrise', kind: 'thing', label: 'sunset or sunrise', times: 1, first_s: 2 }]);
  f.store.close();
});

test('an agent that saved a version hears of who is missing, who is far above the rest, and what comes back, in two lines at most', () => {
  const { f, a, ab, c, shore } = shoot('says');
  for (let i = 0; i < 12; i++) f.clip(looks(4), { labels: looks(4, 'sky') });
  const hut = f.clip(looks(30), { labels: Array.from({ length: 30 }, (_, i) => (i % 10 < 2 ? ['lantern'] : [])) });
  const some = f.version('One', [[a, 0, 20], [ab, 0, 5], [shore, 0, 8]]);
  assert.deepEqual(outstanding(f.store, 'film', some, agent()), [], 'presence.say is off by default');
  f.do('setting', { name: 'presence.say', value: true });
  assert.deepEqual(outstanding(f.store, 'film', some, agent()).map((x) => x.text), [
    'Person 2 is in 1 min of the footage, and in neither this version nor the film.',
    'Person 1 is in 25 s of its 33 s; the next one, Person 3, is in 5 s.',
  ]);
  const back = f.version('Two', [[hut, 0, 30], [c, 0, 5], [a, 0, 5], [ab, 0, 5]]);
  assert.deepEqual(outstanding(f.store, 'film', back, agent()).map((x) => x.text), ['"lantern" comes back 3 times (0:00, 0:10, 0:20), and is in 1 of 17 clips.']);
  const even = f.version('Three', [[a, 0, 5], [c, 0, 5], [ab, 0, 5]]);
  assert.deepEqual(outstanding(f.store, 'film', even, agent()), [], 'nothing stands out, so nothing is said');
  f.do('setting', { name: 'presence.say', value: false });
  assert.deepEqual(outstanding(f.store, 'film', some, agent()), [], 'one press of the owner, and nothing is said');
  f.store.close();
});

test('seconds are said as a person says them', () => {
  assert.deepEqual([0.5, 6.52, 9.96, 41.4, 60, 200].map(lasting), ['0.5 s', '6.5 s', '10 s', '41 s', '1 min', '3 min 20 s']);
});
