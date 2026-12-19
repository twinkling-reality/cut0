// Who is who in the footage, and for how long: how often cut0 takes one person for two or two for one, how
// its seconds lie beside a count by hand, and that what the owner says of somebody stays with them.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { clusterFaceDetections, faceRules } from '../src/face-groups.mjs';
import { peopleOf } from '../src/people.mjs';
import { onScreen, onScreenOfList, seenIn } from '../src/on-screen.mjs';
import { presenceOfProject } from '../src/presence.mjs';
import { judge, madeFilm, madeShoot } from './people-made.mjs';

const film = (name) => madeFilm(openStore, { DAEMON, agentActor, extractorActor }, path.join(tmpDir(`people-${name}`), 'cut0.db'));
// Faces of eight numbers: near() is the same face read again, a little differently.
const face = (...v) => { const x = [...v, 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 8); const n = Math.hypot(...x); return x.map((y) => y / n); };
const ANN = face(1);
const BEN = face(0, 1);
const CAS = face(0, 0, 1);
const near = (v, by = 0.1, at = 7) => face(...v.map((x, i) => (i === at ? x + by : x)));
const people = (f) => peopleOf(f.store, 'film').people;
const whoIn = (f, clip) => people(f).filter((p) => p.assets.includes(clip));
const called = (f) => Object.fromEntries(people(f).filter((p) => p.name).map((p) => [p.name.name, p.assets]));
const other = { owner: false, seen: (_p, cls) => cls === 'D', shown: () => true };

// ---------- how often it is wrong ----------

const measured = (finer, how, seeds) => {
  const all = { people: 0, as_two: 0, as_one: 0, off: 0, hand: 0 };
  const rules = faceRules(finer).how;
  for (const seed of seeds) {
    const shoot = madeShoot(seed, { dims: finer ? 512 : 128, ...how });
    const list = shoot.clips.flatMap((c) => c.frames.flatMap((f) => f.faces.map((x, i) => ({ asset: c.id, t: f.t, face_index: i, box: x.box, capture_quality: x.capture_quality, vec: Float32Array.from(x.print) }))));
    const r = judge(shoot, clusterFaceDetections(list, rules), (g) => g.total_seconds);
    all.people += r.people; all.as_two += r.as_two; all.as_one += r.as_one;
    for (const o of r.off) { all.off += Math.abs(o.said - o.hand); all.hand += o.hand; }
  }
  return { ...all, off: all.off / all.hand };
};

test('of 40 made-up people in 200 clips none is taken for two, no two for one, and their seconds are 8 in 100 off at most', () => {
  const r = measured(true, { look: 0.8, noise: 0.9, missed: 0.12 }, [1, 2, 3, 4, 5]);
  assert.equal(r.people, 40);
  assert.deepEqual([r.as_two, r.as_one], [0, 0]);
  assert.ok(r.off < 0.08, `seconds off by ${(100 * r.off).toFixed(1)} in 100`);
});

test('two who look much alike are kept apart nearly always, and the plainer face reader does as well', () => {
  const sisters = measured(true, { look: 0.7, turned: 0.25, alike: 0.35 }, [1, 2, 3, 4, 5]);
  assert.ok(sisters.as_two <= 2 && sisters.as_one <= 3, JSON.stringify(sisters));
  const plain = measured(false, { look: 0.25, noise: 0.3, turned: 0.2, alike: 0.5 }, [1, 2, 3, 4, 5]);
  assert.deepEqual([plain.as_two, plain.as_one], [0, 0], JSON.stringify(plain));
});

// ---------- what the owner says of somebody stays with them ----------

test('a name stays with the person it was given to when later footage changes who is seen most', () => {
  const f = film('name');
  const a = f.clip([[ANN], [ANN], [ANN]]);
  const b = f.clip([[BEN], [BEN]]);
  assert.deepEqual(people(f).map((p) => [p.id, p.assets]), [['person-1', [a]], ['person-2', [b]]]);
  f.do('name_person', { person: 'person-1', name: 'Ann' });
  f.do('name_person', { person: 'person-2', name: 'Ben' });
  // Ben is in three more clips: he is seen most now, and is who he was.
  const more = [1, 2, 3].map((i) => f.clip([[near(BEN, i / 20)], [BEN], [BEN], [BEN]]));
  assert.deepEqual(called(f), { Ben: [b, ...more], Ann: [a] });
  assert.equal(people(f)[0].name.name, 'Ben');
  const said = presenceOfProject(f.store, 'film').unused.people.map((p) => [p.id, p.name, p.seconds]);
  assert.deepEqual(said, [['person-2', 'Ben', 14], ['person-1', 'Ann', 3]]);
  // An agent is told a private name by nobody.
  const agents = presenceOfProject(f.store, 'film', { reader: other }).unused.people.map((p) => [p.id, p.name]);
  assert.deepEqual(agents, [['person-2', null], ['person-1', null]]);
  f.store.close();
});

test('a name that was given to a number alone, as an older cut0 kept it, is laid on nobody and stays to be given', () => {
  let names = 0;
  for (const reader of ['vision.faces_reid', 'vision.faces']) for (const seed of [11, 12, 13, 14]) {
    const f = film(`before-${seed}-${reader.length}`);
    const shoot = madeShoot(seed, { people: 7, ...(reader === 'vision.faces' ? { dims: 128, look: 0.35, noise: 0.3, turned: 0.2 } : {}) });
    const add = (clips) => { for (const c of clips) f.clip(Array.from({ length: c.duration }, (_, i) => c.frames.find((x) => x.t === i + 0.5)?.faces ?? []), { id: c.id, reader }); };
    // With no face to go by, the number is all that is kept of whom a name was given to.
    const given = Array.from({ length: 7 }, (_, i) => `Who ${i}`);
    given.forEach((name, i) => f.do('name_person', { person: `person-${i + 1}`, name }));
    names += given.length;
    add(shoot.clips.slice(0, 28));
    assert.ok(people(f).length >= 5, `${reader} ${seed}: ${people(f).length} people`);
    assert.deepEqual([called(f), presenceOfProject(f.store, 'film').names_open], [{}, given], `${reader} ${seed}`);
    add(shoot.clips.slice(28));
    assert.deepEqual([called(f), presenceOfProject(f.store, 'film').names_open], [{}, given], `${reader} ${seed}, with more clips`);
    // Given again, to somebody he sees: it is theirs, and is offered no more. No agent hears of the others.
    const who = people(f)[2];
    f.do('name_person', { person: who.id, name: 'Who 5' });
    assert.deepEqual(called(f), { 'Who 5': who.assets });
    assert.deepEqual(presenceOfProject(f.store, 'film').names_open, given.filter((n) => n !== 'Who 5'));
    assert.equal(JSON.stringify(presenceOfProject(f.store, 'film', { reader: other })).includes('Who '), false);
    f.store.close();
  }
  assert.equal(names, 56);
});

test('two that are one are joined in one act, and stay one when footage comes in', () => {
  const f = film('join');
  const a = f.clip([[ANN], [ANN]]);
  const b = f.clip([[CAS], [CAS], [CAS]]); // the same person with a hat and a beard
  f.clip([[BEN]]);
  f.do('name_person', { person: whoIn(f, a)[0].id, name: 'Ann' });
  assert.equal(people(f).length, 3);
  f.do('join_people', { person: whoIn(f, b)[0].id, with: whoIn(f, a)[0].id });
  assert.equal(people(f).length, 2);
  assert.deepEqual(called(f), { Ann: [a, b] });
  const c = f.clip([[near(CAS)], [near(CAS)]]);
  const d = f.clip([[near(ANN)]]);
  assert.deepEqual(called(f), { Ann: [a, b, c, d] });
  assert.throws(() => f.do('join_people', { person: whoIn(f, a)[0].id, with: whoIn(f, b)[0].id }), /one person already/);
  f.store.close();
});

test('somebody who was taken for another is parted in one act, and so is who looks like them later', () => {
  const f = film('part');
  const twin = face(1, 0.55);
  const [a, b, c] = [f.clip([[ANN], [ANN], [ANN]]), f.clip([[twin], [twin]]), f.clip([[near(ANN)]])];
  assert.equal(people(f).length, 1, 'they are taken for one');
  f.do('name_person', { person: 'person-1', name: 'Ann' });
  f.do('part_person', { person: 'person-1', asset: b });
  assert.deepEqual(people(f).map((p) => [p.assets, p.name?.name ?? null]), [[[a, c], 'Ann'], [[b], null]]);
  const d = f.clip([[near(twin)], [near(twin)]]);
  const e = f.clip([[near(ANN, -0.1)]]);
  assert.deepEqual(called(f), { Ann: [a, c, e] });
  assert.deepEqual(whoIn(f, d)[0].assets, [b, d]);
  // Said wrong: joined again in one act.
  f.do('join_people', { person: whoIn(f, a)[0].id, with: whoIn(f, b)[0].id });
  assert.deepEqual(called(f), { Ann: [a, b, c, d, e] });
  f.store.close();
});

test('two the owner gave two names are never one, whatever comes in between them', () => {
  const f = film('two-names');
  const other1 = face(1, 1.1);
  const [a, b] = [f.clip([[ANN], [ANN]]), f.clip([[other1], [other1]])];
  assert.equal(people(f).length, 2);
  f.do('name_person', { person: whoIn(f, a)[0].id, name: 'Ann' });
  f.do('name_person', { person: whoIn(f, b)[0].id, name: 'Bea' });
  for (const k of [0.2, 0.35, 0.5, 0.65, 0.8, 0.95]) f.clip([[face(1, k)], [face(1, k)]]);
  const names = called(f);
  assert.deepEqual(Object.keys(names).sort(), ['Ann', 'Bea']);
  assert.ok(names.Ann.includes(a) && !names.Ann.includes(b));
  assert.ok(names.Bea.includes(b) && !names.Bea.includes(a));
  f.store.close();
});

test('nobody else gets another number when somebody is named, joined or parted', () => {
  const f = film('numbers');
  const twin = face(1, 0.55);
  const [a, b, c, d] = [f.clip(Array(6).fill([ANN])), f.clip(Array(4).fill([BEN])), f.clip(Array(3).fill([CAS])), f.clip([[face(0, 0, 0, 1)], [face(0, 0, 0, 1)]])];
  const e = f.clip([[twin]]);
  const numbers = () => Object.fromEntries(people(f).map((p) => [p.id, p.assets]));
  assert.deepEqual(numbers(), { 'person-1': [a, e], 'person-2': [b], 'person-3': [c], 'person-4': [d] });
  f.do('name_person', { person: 'person-3', name: 'Cas' });
  assert.deepEqual(Object.keys(numbers()), ['person-1', 'person-2', 'person-3', 'person-4']);
  // Cas is seen more than Ben now, and Ben stays the second. The higher number is nobody's.
  f.do('join_people', { person: 'person-4', with: 'person-3' });
  assert.deepEqual(numbers(), { 'person-1': [a, e], 'person-3': [c, d], 'person-2': [b] });
  // Somebody taken out of the first is a new one, after all there were.
  f.do('part_person', { person: 'person-1', asset: e });
  assert.deepEqual(numbers(), { 'person-1': [a], 'person-3': [c, d], 'person-2': [b], 'person-5': [e] });
  // Every read says the same one.
  const agents = presenceOfProject(f.store, 'film', { reader: other }).unused.people.map((p) => p.id);
  assert.deepEqual(agents.sort(), ['person-1', 'person-2', 'person-3', 'person-5']);
  f.store.close();
});

test('a number that is no longer anybody is refused, and a name whose face is held goes with it', () => {
  const f = film('gone');
  const a = f.clip([[ANN], [ANN]]);
  const b = f.clip([[BEN]]);
  assert.throws(() => f.do('name_person', { person: 'person-9', name: 'Nobody' }), /no such person/);
  f.do('name_person', { person: whoIn(f, a)[0].id, name: 'Ann' });
  f.do('hold', { project: undefined, asset: a, hold: true });
  assert.deepEqual(people(f).map((p) => [p.id, p.assets, p.name]), [['person-2', [b], null]]);
  f.store.close();
});

test('what the owner said is the same after the log is read again from the start', () => {
  const f = film('again');
  const [a, b, c] = [f.clip([[ANN], [ANN]]), f.clip([[CAS]]), f.clip([[face(1, 0.5)]])];
  f.do('name_person', { person: whoIn(f, a)[0].id, name: 'Ann' });
  f.do('join_people', { person: whoIn(f, a)[0].id, with: whoIn(f, b)[0].id });
  f.do('part_person', { person: whoIn(f, a)[0].id, asset: c });
  const was = called(f);
  assert.deepEqual(was, { Ann: [a, b] });
  assert.equal(f.store.verifyChain().ok, true);
  assert.deepEqual(f.store.rebuildViews().changed, []);
  assert.deepEqual(called(f), was);
  f.store.close();
});

// ---------- the seconds of what plays ----------

const CLIPS = { a1: { type: 'video', duration: 10, width: 1920, height: 1080 }, a2: { type: 'video', duration: 20, width: 1920, height: 1080 }, up: { type: 'video', duration: 20, width: 1080, height: 1920 }, pic: { type: 'image', width: 1920, height: 1080 }, seq: { type: 'sequence', width: 1920, height: 1080 } };
const ctx = (hold = {}) => ({ canonicalAsset: (id) => id, assetOf: (id) => CLIPS[id] ?? null, mergedHoldOf: (id) => hold[id] ?? null, reader: { owner: true }, project: 'film', store: { db: { prepare: () => ({ all: () => [] }) } } });
const item = (asset, at, end, from, more = {}) => ({ kind: 'clip', asset, at, end, duration: end - at, sourceIn: from, sourceOut: from + (end - at), ...more });
const says = (list) => list.map((x) => [x.at, x.end, x.asset, x.from ?? null, x.to ?? null, x.way]);

test('what is under another clip is not seen, and what lies over it is', () => {
  const items = [item('a1', 0, 10, 0)];
  assert.deepEqual(says(onScreen(ctx(), { items, overlays: [item('a2', 4, 6, 12, { lane: 1, sequence: 'seq' })] })), [[0, 4, 'a1', 0, 4, 'range'], [4, 6, 'a2', 12, 14, 'range'], [6, 10, 'a1', 6, 10, 'range']]);
  // An upright clip over a wide one does not fill it, and a title hides nothing: both are seen.
  assert.deepEqual(says(onScreen(ctx(), { items, overlays: [item('up', 4, 6, 12, { lane: 1, sequence: 'seq' })] })).map((x) => x.slice(0, 3)), [[0, 10, 'a1'], [4, 6, 'up']]);
  assert.equal(onScreen(ctx(), { items, overlays: [{ kind: 'title', at: 1, end: 3, lane: 1 }] }).length, 1);
});

test('a slowed shot counts for as long as it plays, a still and a held frame for as long as they stand', () => {
  const slow = { at: 0, end: 8, asset: 'a1', from: 2, to: 4, way: 'range' };
  assert.deepEqual(seenIn([[3, 9]], slow), [[4, 8]]);
  assert.deepEqual(seenIn([[0, 1], [2.5, 3]], slow), [[2, 4]]);
  const [still, held] = onScreen(ctx(), { items: [item('pic', 0, 5, 0), { ...item('a1', 5, 9, 3), sourceOut: 3 }] });
  assert.deepEqual([still.way, held.way], ['still', 'still']);
  assert.deepEqual([seenIn([[0, 1]], still), seenIn([[2, 4]], held), seenIn([[4, 6]], held)], [[[0, 5]], [[5, 9]], []]);
});

test('where it is not said which part of a shot plays, only who is in all of it counts', () => {
  const list = [{ asset: 'a1', in: 0, out: 6, rec: [0, 60] }, { asset: 'a2', in: 0, out: 4, rec: [60, 300], speed: 50 }, { asset: null, in: 0, out: 1, rec: [300, 330] }];
  const r = onScreenOfList(ctx(), list, { placed: true, fps: 30, first: 0, last: 330 });
  assert.equal(r.duration, 11);
  assert.deepEqual(says(r.stretches), [[0, 2, 'a1', 0, 6, 'some'], [2, 10, 'a2', 0, 4, 'range'], [10, 11, null, null, null, 'unread']]);
  assert.deepEqual([seenIn([[0, 6]], r.stretches[0]), seenIn([[0, 3]], r.stretches[0]), seenIn([[0, 1]], r.stretches[1])], [[[0, 2]], [], [[2, 4]]]);
});

test('seconds in the film lie beside a count by hand, with several people in a picture and a look missed', () => {
  const f = film('hand');
  // Ann 0 to 10 with one look missed, Ben 3 to 6 beside her, nobody from 10 to 14.
  f.clip([[ANN], [ANN], [ANN], [ANN, BEN], [ANN, BEN], [ANN, BEN], [], [ANN], [ANN], [ANN], [], [], [], []]);
  const out = presenceOfProject(f.store, 'film').unused;
  assert.deepEqual(out.people.map((p) => p.seconds), [10, 3]);
  f.store.close();
});

test('a clip with a held part gives the rest of it, and nobody from under the hold', () => {
  const f = film('held');
  const a = f.clip([[ANN], [ANN], [ANN], [BEN], [BEN], [ANN], [ANN]]);
  f.do('hold', { project: undefined, asset: a, hold: [[3, 5]] });
  for (const reader of [undefined, other]) {
    const r = presenceOfProject(f.store, 'film', reader ? { reader } : {}).unused.people;
    assert.deepEqual(r.map((p) => p.id), ['person-1']);
    assert.ok(r[0].seconds >= 4 && r[0].seconds <= 5.01, String(r[0].seconds));
  }
  f.store.close();
});

test('a photo has no seconds until it plays', () => {
  const f = film('photo');
  f.clip([[ANN]], { type: 'image', labels: [['dog']] });
  assert.deepEqual(presenceOfProject(f.store, 'film').unused.people, []);
  f.store.close();
});

test('who is in the footage is worked out once, until a face comes in or the owner says who one is', () => {
  const f = film('once');
  const a = f.clip([[ANN], [ANN]]);
  const first = peopleOf(f.store, 'film');
  f.version('One', [[a, 0, 2]]);
  assert.equal(peopleOf(f.store, 'film'), first, 'a version is no face');
  f.do('name_person', { person: 'person-1', name: 'Ann' });
  const named = peopleOf(f.store, 'film');
  assert.notEqual(named, first);
  f.clip([[BEN]]);
  assert.equal(peopleOf(f.store, 'film').people.length, 2);
  f.store.close();
});

// ---------- asked once who somebody is ----------

test('the few seen most are asked for, each until it is named or put off; somebody seen little never is', () => {
  const f = film('ask');
  const many = (n, who) => Array.from({ length: n }, () => [who]);
  const dan = face(0, 0, 0, 1);
  const eve = face(0, 0, 0, 0, 1);
  const [a, b] = [f.clip(many(50, ANN)), f.clip(many(40, BEN))];
  f.clip(many(30, CAS));
  f.clip(many(20, dan));
  f.clip(many(15, eve));
  const asked = () => presenceOfProject(f.store, 'film').who_is;
  assert.deepEqual(asked(), ['person-1', 'person-2', 'person-3', 'person-4'], 'not the fifth');
  f.do('name_person', { person: 'person-1', name: 'Ann' });
  f.do('name_person', { person: 'person-2', later: true });
  assert.deepEqual(asked(), ['person-3', 'person-4']);
  // Ben is seen most now: put off stays put off.
  f.clip(many(40, near(BEN)));
  assert.deepEqual([people(f)[0] === whoIn(f, b)[0], whoIn(f, b)[0].id, asked()], [true, 'person-2', ['person-3', 'person-4']]);
  // What an agent reads says nothing of it.
  assert.equal(presenceOfProject(f.store, 'film', { reader: other }).who_is, undefined);
  assert.equal(whoIn(f, a)[0].name.name, 'Ann');
  f.store.close();
});

test('a name is given to the face that was shown, also when the numbers moved meanwhile', () => {
  const f = film('shown');
  const a = f.clip([[ANN], [ANN], [ANN]]);
  f.clip([[BEN], [BEN]]);
  const shown = presenceOfProject(f.store, 'film').unused.people[0];
  assert.equal(shown.id, 'person-1');
  for (const i of [1, 2]) f.clip([[near(BEN, i / 20)], [BEN], [BEN]]);
  f.do('name_person', { person: shown.id, face: shown.face, name: 'Ann' });
  assert.deepEqual(called(f), { Ann: [a] });
  f.store.close();
});

test('a name somebody has already is asked back once: the same person, or two of one name', () => {
  const f = film('alike');
  const [a, b, c] = [f.clip([[ANN], [ANN], [ANN]]), f.clip([[BEN], [BEN]]), f.clip([[CAS]])];
  f.do('name_person', { person: 'person-1', name: 'Ann' });
  assert.throws(() => f.do('name_person', { person: 'person-2', name: 'ann ' }), /somebody in this film already/);
  f.do('name_person', { person: 'person-2', name: 'ann', same: true });
  assert.deepEqual(called(f), { Ann: [a, b] });
  // The third is still the third.
  f.do('name_person', { person: 'person-3', name: 'Ann', same: false });
  assert.deepEqual(people(f).map((p) => [p.name?.name, p.assets]), [['Ann', [a, b]], ['Ann', [c]]]);
  f.store.close();
});
