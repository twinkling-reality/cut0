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
const agent = (seen = ['D']) => ({ owner: false, lane: null, seen: (_p, cls) => seen.includes(cls), shown: () => true });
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

test('a list of shots that is not cut yet is counted shot by shot, also when cut0 lacks a clip of it', () => {
  const { f, a, ab, shore } = shoot('list');
  const id = f.version('Two', [[a, 0, 1]]);
  f.list(id, [{ media: a, in: 0, out: 6 }, { media: 'not-here.mov', in: 0, out: 4 }, { media: ab, in: 2, out: 5 }, { media: shore, in: 0, out: 7 }]);
  const v = of(f, id);
  assert.equal(v.duration_s, 20);
  assert.deepEqual(v.people.map((p) => [p.id, p.seconds]), [['person-1', 9], ['person-3', 3]]);
  assert.deepEqual([v.not_known_s, v.nobody_at_end_s], [4, 7]);
  // Placed by its frames, with a shot at half speed, the same people for as long as they play.
  f.list(id, [{ media: a, in: 0, out: 6, rec: [0, 180] }, { media: ab, in: 2, out: 5, rec: [180, 360], speed: 50 }]);
  assert.deepEqual(of(f, id).people.map((p) => [p.id, p.seconds]), [['person-1', 12], ['person-3', 6]]);
  // A shot with no length yet says nothing, and says so.
  f.list(id, [{ media: a, in: 0, out: 6 }, { media: ab }]);
  assert.deepEqual([of(f, id).people.map((p) => p.seconds), of(f, id).shots_without_length], [[6], 1]);
  f.store.close();
});

test('an agent that saved a version hears of who is missing, who is far above the rest, and what comes back, in two lines at most', () => {
  const { f, a, ab, c, shore } = shoot('says');
  for (let i = 0; i < 12; i++) f.clip(looks(4), { labels: looks(4, 'sky') });
  const hut = f.clip(looks(30), { labels: Array.from({ length: 30 }, (_, i) => (i % 10 < 2 ? ['lantern'] : [])) });
  const some = f.version('One', [[a, 0, 20], [ab, 0, 5], [shore, 0, 8]]);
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
