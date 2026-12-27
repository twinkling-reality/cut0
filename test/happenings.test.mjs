// The happenings of a film (src/happenings.mjs): which clips belong together, that a happening keeps its name when clips
// are added, clips that say no time, and that an agent is told nothing of what is held back.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { happeningsForAgent } from '../src/door-tools/happenings.mjs';
import { partInto } from '../src/happenings/group.mjs';
import { countOf, groupsOf, happeningNow, readHappenings, timeInName } from '../src/happenings.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { THINGS, madeTrip } from './happenings-made.mjs';
import { tempDir } from './temp-folder.mjs';

const agent = (store) => ({ owner: false, seen: (p, cls) => cls === 'D', shown: (x) => { const h = store.heldOf(x.asset); return !h || (Array.isArray(h) && x.in_s !== undefined && !h.some(([a, b]) => x.in_s < b && x.out_s > a)); }, speechSeen: () => false, lane: 'other' });
const film = (name, things, o) => { const store = openStore(path.join(tempDir(name), 'cut0.db')); return { store, made: madeTrip(store, 'trip', things, o) }; };
const sets = (hs) => hs.map((h) => h.clips.map((c) => c.asset).sort().join(' ')).sort();

test('clips filmed in one go are one happening, in the order of the days', () => {
  const { store, made } = film('happenings-plain'); const { happenings } = readHappenings(store, 'trip');
  assert.deepEqual(sets(happenings), THINGS.map((t) => made.of(t.name).sort().join(' ')).sort());
  assert.deepEqual(happenings.map((h) => h.day), ['2024-06-01', '2024-06-01', '2024-06-01', '2024-06-01', '2024-06-02', '2024-06-02', '2024-06-02']);
  assert.equal(happenings[0].from, '2024-06-01T09:00:00', 'the clock of the place, not of this Mac'); assert.equal(happenings[0].seen, 'not yet'); assert.ok(happenings[0].best.out_s > happenings[0].best.in_s);
  store.close();
});

test('how long a rest is long comes from the film: a phone every few minutes, a camera every few seconds', () => {
  const at = (l, rest, from) => Array.from({ length: l }, (_, i) => ({ start: from + i * (rest + 8), end: from + i * (rest + 8) + 8 }));
  const of = (rest, between) => { let from = 0; return Array.from({ length: 8 }, (_, g) => { const l = at(7, rest, from).map((x, i) => ({ id: `${g}.${i}`, ...x })); from = l.at(-1).end + between; return l; }); };
  for (const [rest, between] of [[6, 420], [240, 7200]]) { const g = of(rest, between); assert.deepEqual(partInto(g.flat()).groups.map((x) => x.length), g.map((x) => x.length), `${rest} s inside, ${between} s between`); }
});

test('takes, some minutes of waiting, takes again are one thing where the pictures stay the same, and two where they do not', () => {
  // Twelve days with four things each, every one filmed in three goes some minutes apart: the short rests are those inside of a go.
  const day = (d, h, m) => new Date(Date.UTC(2024, 5, 1 + d, h, m)).toISOString().replace('.000Z', 'Z'); const things = [];
  for (let d = 0; d < 12; d++) for (let k = 0; k < 4; k++) for (let go = 0; go < 3; go++) things.push({ name: `d${d}k${k}`, look: go === 2 && k === 3 ? `other${d}` : `d${d}k${k}`, at: day(d, 8 + k * 3, go * 7), clips: 6, rest: 8 });
  const { store } = film('happenings-pause', things); const { groups } = groupsOf(store, 'trip'); const sizes = groups.map((g) => g.clips.length); store.close();
  assert.deepEqual([sizes.filter((n) => n === 18).length, sizes.filter((n) => n === 12).length, sizes.filter((n) => n === 6).length, sizes.length], [36, 12, 12, 60]);
});

test('one long party falls apart where its pictures change for good, and a clip alone goes to what it is near', () => {
  const { store, made } = film('happenings-party', [...THINGS, { name: 'speeches', at: '2024-06-03T18:00:00+02:00', clips: 24 }, { name: 'dancing', at: '2024-06-03T18:11:30+02:00', clips: 24 }, { name: 'cake', at: '2024-06-04T12:00:00+02:00', clips: 6 }, { name: 'late', look: 'cake', at: '2024-06-04T12:13:00+02:00', clips: 1 }]);
  const { groups } = groupsOf(store, 'trip'); const with_ = (id) => groups.find((g) => g.clips.some((x) => x.id === id)).clips.map((x) => x.id);
  assert.deepEqual(with_(made.of('speeches')[0]).filter((x) => made.of('dancing').includes(x)).length, 0, 'the speeches are not the dancing'); assert.equal(with_(made.of('dancing')[0]).length, 24);
  assert.equal(with_(made.of('late')[0]).length, 7, 'eleven minutes after the cake, and it looks like it'); store.close();
});

test('a happening keeps its name when clips are added before, in and after it', () => {
  const { store, made } = film('happenings-names'); const was = groupsOf(store, 'trip').groups.map((g) => g.id);
  madeTrip(store, 'trip', [{ name: 'early', at: '2024-06-01T06:00:00+02:00', clips: 4, cam: 'B', files: 'P' }, { name: 'boat', at: '2024-06-01T08:58:30+02:00', clips: 9, cam: 'B', files: 'P' }, { name: 'after', at: '2024-06-03T12:00:00+02:00', clips: 3, files: 'P' }], { seed: 9, first: 500, create: false, looks: made.looks });
  const { groups } = groupsOf(store, 'trip'); assert.equal(groups.length, 9); for (const id of was) assert.ok(groups.some((g) => g.id === id), `${id} is still there`);
  assert.equal(groups.find((g) => g.id === was[0]).clips.length, 15); assert.equal(happeningNow(store, 'trip', was[3]).id, was[3]); assert.equal(happeningNow(store, 'trip', 'hp0000000000'), null); store.close();
});

test('clips that say no time go by their count, or to what they look like, or stand by themselves and say so', () => {
  const { store, made } = film('happenings-untimed', [...THINGS.slice(0, 6), { name: 'lost', look: 'kite', clips: 4, files: 'OLD' }, { name: 'nowhere', clips: 5, files: 'OLD' }]);
  const { happenings } = readHappenings(store, 'trip'); const of = (id) => happenings.find((h) => h.clips.some((c) => c.asset === id));
  assert.equal(of(made.of('lost')[0]), of(made.of('kite')[0])); const alone = of(made.of('nowhere')[2]); assert.equal(alone.clips.length, 5); assert.equal(alone.day, null); assert.equal(alone.time, 'not known'); assert.equal(happenings.at(-1), alone);
  assert.equal(countOf('DSC00412.MTS').n, 412); assert.equal(new Date(timeInName('IMG_20240601_142011.mp4') * 1000).getMinutes(), 20); assert.equal(timeInName('C0412.MP4'), null); store.close();
});

test('an agent is told nothing of a clip that is held back, and nothing of a happening that is held back whole', () => {
  const { store, made } = film('happenings-held'); const kite = made.of('kite'); const fire = made.of('fire');
  store.hold(DAEMON, { asset: kite[2], hold: true }); for (const id of fire) store.hold(DAEMON, { asset: id, hold: true });
  const mine = readHappenings(store, 'trip').happenings; const theirs = readHappenings(store, 'trip', agent(store)).happenings;
  assert.equal(mine.length, 7); assert.equal(theirs.length, 6); assert.equal(mine.find((h) => h.clips.some((c) => c.asset === kite[2])).held, 'in part'); assert.equal(mine.at(-1).held, 'held');
  const text = JSON.stringify(theirs) + JSON.stringify(happeningsForAgent(store, 'cut0://happenings/trip', agent(store))) + JSON.stringify(happeningsForAgent(store, `cut0://happenings/trip/${mine[2].id}`, agent(store)));
  for (const id of [kite[2], ...fire]) assert.ok(!text.includes(id)); assert.ok(!/"held":"|\.MP4/.test(text), 'nor that there is something, nor a name of a file'); assert.throws(() => happeningsForAgent(store, `cut0://happenings/trip/${mine.at(-1).id}`, agent(store)), /no happening/); store.close();
});
