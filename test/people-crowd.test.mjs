// Who counts as somebody of the film: those who come back over many clips, not everybody who walks through a
// picture. Made-up faces (people-made.mjs): a long shoot of six people among strangers, with a mirror.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { clusterFaceDetections, faceRules } from '../src/face-groups.mjs';
import { firstNumbers, howMany, inPassing, peopleOf } from '../src/people.mjs';
import { filmSaid, presenceOfProject } from '../src/presence.mjs';
import { facesOfProject } from '../src/faces.mjs';
import { createBreakdownViews } from '../src/breakdown.mjs';
import { dice, judge, madeCrowd, madeFilm, madeShoot } from './people-made.mjs';

const film = (name) => madeFilm(openStore, { DAEMON, agentActor, extractorActor }, path.join(tmpDir(`crowd-${name}`), 'cut0.db'));
const people = (f) => peopleOf(f.store, 'film').people;
const back = (f) => people(f).filter((p) => !p.passing);
const seen = (shoot) => shoot.clips.flatMap((c) => c.frames.flatMap((f) => f.faces.map((x, i) => ({ asset: c.id, t: f.t, face_index: i, box: x.box, capture_quality: x.capture_quality, vec: Float32Array.from(x.print) }))));
const put = (f, shoot, reader) => { for (const c of shoot.clips) f.clip(Array.from({ length: c.duration }, (_, i) => c.frames.find((x) => x.t === i + 0.5)?.faces ?? []), { id: c.id, reader, day: c.day }); };
const face = (...v) => { const x = [...v, 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 8); const n = Math.hypot(...x); return x.map((y) => y / n); };
const ANN = face(1);
const BEN = face(0, 1);
const CAS = face(0, 0, 1);
const at = (print, h, x = 0.1) => ({ print, box: [x, 0.2, h * 0.6, h] });

const READERS = [[true, {}], [true, { look: 0.95, noise: 0.9 }], [false, { dims: 128, look: 0.35, noise: 0.3, turned: 0.2 }],
  [false, { dims: 128, look: 0.45, noise: 0.4, turned: 0.35, alike: 0.5 }]];

test('of six people among 150 strangers in 300 clips six are the people of the film, whichever reader and light', () => {
  for (const [i, [finer, how]] of READERS.entries()) for (const seed of [1, 4]) {
    const shoot = madeCrowd(seed, how);
    const f = film(`crowd-${i}-${seed}`);
    put(f, shoot, finer ? 'vision.faces_reid' : 'vision.faces');
    const they = back(f);
    const r = judge(shoot, they, (g) => g.total_seconds);
    const off = r.off.filter((o) => typeof o.who === 'number');
    const share = off.reduce((n, o) => n + Math.abs(o.said - o.hand), 0) / off.reduce((n, o) => n + o.hand, 0);
    const told = `${finer ? 'finer' : 'plain'} ${seed}: ${they.map((g) => g.asset_count)} clips, ${r.as_two} as two, ${r.as_one} as one, seconds off ${(100 * share).toFixed(1)} in 100`;
    assert.equal(they.length, 6, told);
    assert.ok(off.every((o) => o.said > 0) && r.as_two <= 1 && r.as_one <= 1 && share < 0.1, told);
    f.store.close();
  }
});

test('every place says the same: six people, and those in passing apart and after them', () => {
  const f = film('said');
  const shoot = madeCrowd(3);
  put(f, shoot, 'vision.faces_reid');
  const all = people(f);
  const n = all.filter((p) => p.passing).length;
  assert.equal(all.length - n, 6);
  assert.ok(n > 0);
  assert.ok(all.slice(0, 6).every((p) => !p.passing), 'those who come back first');
  assert.equal(howMany(all), `6 people, and ${n} seen in passing`);
  const faces = facesOfProject(f.store, 'film');
  assert.deepEqual([faces.total_people, faces.seen_in_passing, faces.everyone.total_people], [6, n, 6]);
  const p = presenceOfProject(f.store, 'film');
  const unused = p.unused.people;
  assert.deepEqual([unused.filter((x) => !x.passing).length, unused.findIndex((x) => x.passing)], [6, 6]);
  assert.ok(p.unused.unidentified_people_s > 0, 'who cannot be told is somebody');
  const view = createBreakdownViews({ store: f.store, clips: () => [] });
  const ask = (q) => view.route('/api/board/breakdown', new URLSearchParams({ project: 'film', ...q }));
  assert.deepEqual([ask({}).counts.people, ask({}).counts.passing, ask({}).counts['unused:people'], ask({}).counts['unused:passing']], [6, n, 6, n]);
  assert.equal(ask({ list: 'unused:passing' }).total, n);
  // Nobody is thrown away: who gets a name counts.
  const stranger = all.at(-1);
  f.do('name_person', { person: stranger.id, name: 'The guide' });
  assert.deepEqual([back(f).length, back(f).find((x) => x.name)?.id], [7, stranger.id]);
});

test('in footage of several days who is there on one day alone is seen in passing, whatever is sold or said that day', () => {
  for (const seed of [4, 5]) {
    const shoot = madeCrowd(seed, { days: 10, vendors: 5 });
    const f = film(`days-${seed}`);
    put(f, shoot, 'vision.faces_reid');
    const whoOf = (p) => { const n = new Map(); for (const x of p.appearances) { const w = shoot.clips.find((c) => c.id === x.asset).frames.find((y) => y.t === x.t).faces.find((y) => `${y.box}` === `${x.box}`).who; n.set(w, (n.get(w) ?? 0) + 1); } return [...n].sort((x, y) => y[1] - x[1])[0][0]; };
    assert.deepEqual(back(f).map(whoOf).sort(), [0, 1, 2, 3, 4, 5]);
    const vendors = people(f).filter((p) => p.passing && String(whoOf(p)).startsWith('v'));
    assert.ok(vendors.filter((p) => p.asset_count >= 4).length >= 4, `${vendors.map((p) => p.asset_count)}: they are there often enough`);
    f.store.close();
  }
});

test('a film of a street has nobody, and one of two who are asked has the two', () => {
  const r = dice(11);
  const some = () => { const v = Array.from({ length: 512 }, r.bell); const n = Math.hypot(...v); return v.map((x) => x / n); };
  const near = (v) => { const x = v.map((y) => y + (0.5 * r.bell()) / Math.sqrt(512)); const n = Math.hypot(...x); return x.map((y) => y / n); };
  const f = film('street');
  put(f, madeCrowd(6, { people: 0, clips: 60, strangers: 60 }), 'vision.faces_reid');
  assert.deepEqual([back(f).length, people(f).length > 5], [0, true]);
  const two = [some(), some()].map((v) => f.clip(Array.from({ length: 120 }, () => [at(near(v), 0.4)]), { reader: 'vision.faces_reid' }));
  assert.deepEqual(back(f).map((p) => p.assets), two.map((x) => [x]));
});

// [clips, seconds, { name, likely, days }]: likely, so many of the clips are only likely theirs; days, on so many
// days they were taken (none: it is not known).
const of = (...list) => list.map(([clips, seconds, { name = null, likely = 0, days = 0 } = {}], i) => {
  const assets = Array.from({ length: clips }, (_, k) => `${days ? `day${k % days}` : ''}/${(i * 7 + k) % 60}`);
  return { id: i, name, asset_count: clips, total_seconds: seconds, assets, clips: assets.map((asset, k) => ({ asset, seconds: seconds / clips, ...(k < likely ? { likely: true } : {}) })) };
});
const count = (...list) => { const l = of(...list); const out = inPassing(l, (asset) => asset.split('/')[0] || null); return l.filter((p) => !out.has(p)).map((p) => p.id); };

test('where the people of a film end comes from its footage', () => {
  assert.deepEqual(count([30, 300], [22, 200], [18, 160], [12, 100], [4, 20], [3, 9], [1, 2], [1, 2]), [0, 1, 2, 3], 'at a drop');
  assert.deepEqual(count([40, 400], [9, 90], [8, 85], [8, 80], [7, 70], [2, 8], [1, 3]), [0, 1, 2, 3, 4], 'the lowest one, not below the one a film is mostly about');
  assert.deepEqual(count([9, 90], [7, 70], [6, 60], [4, 40], [3, 30], [2, 5], [1, 5]), [0, 1, 2, 3, 4], 'without a drop, who is in three clips');
  assert.deepEqual(count([9, 900], [8, 700], [6, 500], [5, 450], [5, 10], [1, 2]), [0, 1, 2, 3], 'not who is in as many and hardly seen');
  assert.deepEqual(count([12, 100], [1, 900], [1, 800], [1, 4], [1, 3], [1, 3]), [0, 1, 2], 'who is in one clip and speaks in it for long counts');
  assert.deepEqual(count([1, 900], [1, 800], ...Array.from({ length: 20 }, () => [1, 3])), [0, 1], 'also where nobody comes back at all');
  assert.deepEqual(count(...Array.from({ length: 30 }, (_, i) => [1 + (i % 2), 2 + (i % 5)])), [], 'and where nobody does and nobody is long, there is nobody');
  assert.deepEqual(count([30, 300], [22, 200], [18, 160], [20, 250, { likely: 20 }], [12, 100, { likely: 1 }], [1, 2]), [0, 1, 2, 4], 'nor is somebody who may be several, in no clip for sure');
  assert.deepEqual(count([30, 300], [22, 200], [18, 160], [20, 250, { likely: 18 }], [12, 100], [1, 2]), [0, 1, 2, 4], 'or in two');
  assert.deepEqual(count([2, 20], [1, 4], [1, 3]), [0, 1, 2], 'in a few clips everybody counts');
  assert.deepEqual(count([30, 300], [22, 200], [1, 2, { name: 'Ann' }], [1, 2]), [0, 1, 2], 'and so does who has a name');
});

test('the days say who was only there that day, where the film has several and they are known', () => {
  assert.deepEqual(count([30, 300, { days: 6 }], [20, 200, { days: 5 }], [4, 25, { days: 2 }], [11, 40, { days: 1 }], [6, 30, { days: 1 }]), [0, 1, 2], 'on one day in many clips, and on two in a few');
  assert.deepEqual(count([30, 300, { days: 6 }], [20, 200, { days: 5 }], [4, 300, { days: 1 }], [6, 30, { days: 1 }]), [0, 1, 2], 'unless they are long in it');
  assert.deepEqual(count([30, 300, { days: 6 }], [20, 200, { days: 5 }], [16, 150], [4, 20], [6, 30, { days: 1 }]), [0, 1, 2], 'of whom no day is known, how often and how long decides');
  assert.deepEqual(count([30, 300, { days: 1 }], [20, 200, { days: 1 }], [9, 80, { days: 1 }], [2, 5, { days: 1 }]), [0, 1, 2], 'a film of one day goes by the drop');
  assert.deepEqual(count([8, 80, { days: 2 }], [20, 900, { days: 1 }], [18, 800, { days: 1 }], [16, 700, { days: 1 }], [1, 2, { days: 1 }]), [0, 1, 2, 3], 'and so does one whose people are mostly there on one');
});

test('beside a person stands the number of clips that are surely theirs', () => {
  const f = film('sure');
  // Ann in four clips, and in two more somebody who is like her and not surely her.
  const ann = Array.from({ length: 4 }, () => f.clip(Array(6).fill([ANN])));
  const like = [1, -1].map((x) => f.clip(Array(6).fill([face(1, 0, 0, x * 0.56)])));
  assert.deepEqual(people(f).map((p) => [p.id, p.asset_count, p.clips.filter((c) => c.likely).map((c) => c.asset).sort()]), [['person-1', 6, [...like].sort()]]);
  const her = presenceOfProject(f.store, 'film').unused.people[0];
  assert.deepEqual([her.assets, her.only_likely_assets], [ann.length, 2]);
  const item = createBreakdownViews({ store: f.store, clips: () => [] }).route('/api/board/breakdown', new URLSearchParams({ project: 'film', list: 'unused:people' })).items[0];
  assert.deepEqual([item.clips, item.likely_clips], [4, 2]);
});

test('the film itself says how near two faces of one person lie', () => {
  const limit = (shoot) => { let said; clusterFaceDetections(seen(shoot), { ...faceRules(true).how, arrange: (groups, more) => { said = more.threshold; return groups.map((tracks) => ({ tracks })); } }); return said; };
  const { threshold, highest, lowest } = faceRules(true).how;
  assert.equal(limit(madeShoot(1, { people: 12, clips: 80, alike: 0 })), highest, 'people who look nothing alike: as loose as it may be');
  const sisters = limit(madeShoot(1, { people: 12, clips: 80, look: 0.5, noise: 0.6, turned: 0, alike: 0.5 }));
  assert.ok(sisters < highest && sisters >= lowest, `${sisters}: in a family it is tighter`);
  assert.equal(limit(madeShoot(1, { people: 12, clips: 4, look: 0.5, noise: 0.6, turned: 0, alike: 0.5 })), threshold, 'too few pictures with two in them to say');
});

test('a mirror does not make two of one person, and two people side by side stay two', () => {
  const f = film('mirror');
  const turned = face(1, 0.55);
  // Ann from the front in some clips and from the side in others, and once both at a mirror.
  for (let i = 0; i < 5; i++) { f.clip(Array(6).fill([ANN])); f.clip(Array(6).fill([turned])); }
  f.clip([[ANN, turned], [ANN, turned], [ANN], [ANN], [ANN]].map((l) => l.map((p, i) => at(p, 0.2, 0.1 + 0.5 * i))));
  f.clip(Array(6).fill([ANN, BEN]));
  assert.deepEqual(people(f).map((p) => p.asset_count).sort((a, b) => b - a), [12, 1]);
});

test('a small short look is theirs whom it is clearly nearest to, or somebody without a number', () => {
  const f = film('small');
  f.clip(Array(6).fill([ANN]));
  f.clip(Array(6).fill([BEN]));
  const near = f.clip([[at(face(1, 0, 0, 0.3), 0.06)], []]);
  const between = f.clip([[at(face(1, 1, 0.4), 0.06)], []]);
  const other = f.clip([[at(CAS, 0.06)], []]);
  const whoIn = (clip) => people(f).filter((p) => p.assets.includes(clip)).map((p) => p.id);
  assert.deepEqual([people(f).length, whoIn(near), whoIn(between), whoIn(other)], [2, ['person-1'], [], []]);
  assert.deepEqual(peopleOf(f.store, 'film').someone.map((x) => x.asset).sort(), [between, other].sort());
  assert.ok(presenceOfProject(f.store, 'film').unused.unidentified_people_s > 0);
  // With a longer look in another clip they are somebody after all, and that look is theirs.
  f.clip(Array(6).fill([CAS]));
  assert.deepEqual([people(f).length, whoIn(other)], [3, ['person-3']]);
});

test('what the owner said of somebody holds on a face that would make nobody', () => {
  const f = film('said-of-small');
  f.clip(Array(6).fill([ANN]));
  const large = f.clip(Array(6).fill([CAS]));
  const small = f.clip([[at(CAS, 0.06)], []]);
  const cas = people(f).find((p) => p.assets.includes(small));
  assert.deepEqual(cas.assets, [large, small]);
  f.do('name_person', { person: cas.id, name: 'Cas' });
  f.do('hold', { project: undefined, asset: large, hold: true });
  const now = people(f).find((p) => p.assets.includes(small));
  assert.deepEqual([now?.id, now?.name?.name], [cas.id, 'Cas']);
});

test('the words an agent starts with count those who come back', () => {
  const f = film('words');
  // Ann and Ben in every clip of a film, and in three of them somebody else for a moment.
  const clips = Array.from({ length: 14 }, (_, i) => f.clip(Array(5).fill([ANN, BEN, ...(i < 3 ? [face(0, 0, 0, ...Array.from({ length: 3 }, (_x, k) => Number(k === i)))] : [])])));
  const v = f.version('All', clips.map((c) => [c, 0, 5]));
  f.do('precedent', { kind: 'pick', branches: [v, f.version('Two', [[clips[0], 0, 1]])], pick: v });
  const p = presenceOfProject(f.store, 'film');
  assert.deepEqual(p.film.people.map((x) => !!x.passing), [false, false, true, true, true]);
  assert.match(p.line, /^Presence in film: 2 people, and 3 seen in passing, /);
  assert.deepEqual(filmSaid(f.store, 'film'), [], 'presence summary is off by default');
  f.do('setting', { name: 'presence.say', value: true });
  const line = filmSaid(f.store, 'film')[0];
  assert.match(line, /Person 1 in .*, Person 2 in .*, 3 seen in passing/);
  assert.doesNotMatch(line, /Person 3/);
});

test('a film is told by the finer reader once it has read half of the clips, and not by it for one', () => {
  const f = film('reader');
  const clips = Array.from({ length: 6 }, () => f.clip(Array(4).fill([ANN, BEN])));
  const again = (id) => f.store.observe(f.store.startRun(extractorActor('faces-reid', 'x', '1'), 'film', { asset: id, params: { every_s: 1 } }), [{ name: 'vision.faces_reid', value: { frames: [0.5, 1.5, 2.5].map((t) => ({ t, faces: [{ print: ANN, box: [0.1, 0.2, 0.15, 0.2] }] })) } }]);
  again(clips[0]);
  assert.deepEqual([peopleOf(f.store, 'film').source, people(f)[0].asset_count], ['vision.faces', 6], 'nobody is gone from five clips for the one');
  again(clips[1]);
  again(clips[2]);
  assert.equal(peopleOf(f.store, 'film').source, 'vision.faces_reid');
});

test('the numbers a film was shown by stay with their faces, also of somebody who is no longer counted', () => {
  const f = film('numbers');
  f.clip([[at(CAS, 0.06)], [], []], { id: 'a00000000000000ff' });
  for (let i = 0; i < 3; i++) f.clip(Array(5).fill([ANN]));
  f.clip(Array(5).fill([BEN]));
  // As an older cut0 showed them: Ann 1, Ben 2, and Cas 3, though seen for one small look.
  firstNumbers(f.store);
  assert.deepEqual(people(f).map((p) => p.id), ['person-1', 'person-2']);
  assert.equal(peopleOf(f.store, 'film').numbered('person-3'), null);
  const dan = f.clip(Array(5).fill([face(0, 0, 0, 1)]));
  const who = () => Object.fromEntries(people(f).map((p) => [p.id, p.assets[0]]));
  assert.equal(who()['person-4'], dan, 'the number 3 is nobody else\'s');
  const cas = f.clip(Array(5).fill([CAS]));
  assert.equal(people(f).find((p) => p.assets.includes(cas)).id, 'person-3', 'and theirs when they are somebody');
});
