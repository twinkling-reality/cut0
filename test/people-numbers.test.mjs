// A person's number ("Person 3") is given once and stays with their faces: whatever footage comes in,
// whatever the owner says, whichever of the two readers found the faces, and never for somebody else.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mint, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { peopleOf } from '../src/people.mjs';
import { presenceOfProject } from '../src/presence.mjs';
import { whereElse } from '../src/where-else.mjs';
import { loadProjectLabelContext } from '../src/clip-labels.mjs';
import { queryFootage } from '../src/footage/query.mjs';
import { madeFilm, madeShoot, readAgain } from './people-made.mjs';

const fileOf = (name) => path.join(tmpDir(`numbers-${name}`), 'cut0.db');
const film = (name) => madeFilm(openStore, { DAEMON, agentActor, extractorActor }, fileOf(name));
// Faces of eight numbers: near() is the same face read again, a little differently.
const face = (...v) => { const x = [...v, 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 8); const n = Math.hypot(...x); return x.map((y) => y / n); };
const [ANN, BEN, CAS, DAN] = [face(1), face(0, 1), face(0, 0, 1), face(0, 0, 0, 1)];
const near = (v, by = 0.1, at = 7) => face(...v.map((x, i) => (i === at ? x + by : x)));
const many = (n, ...who) => Array.from({ length: n }, () => who);
const numbers = (f) => Object.fromEntries(peopleOf(f.store, 'film').people.map((p) => [p.id, p.assets]));
const written = (f) => f.store.db.prepare("SELECT COUNT(*) AS n FROM observations WHERE name = 'people.numbers'").get().n;

// ---------- made-up shoots, where it is known who everybody is ----------

const put = (f, clips, reader) => { for (const c of clips) f.clip(Array.from({ length: c.duration }, (_, i) => c.frames.find((x) => x.t === i + 0.5)?.faces ?? []), { id: c.id, reader }); };
// By number, who most of it is.
function whoIs(f, ...shoots) {
  const at = new Map(shoots.flatMap((s) => s.clips.flatMap((c) => c.frames.flatMap((fr) => fr.faces.map((x) => [`${c.id}:${fr.t}:${x.box}`, x.who])))));
  return new Map(peopleOf(f.store, 'film').people.map((p) => {
    const by = new Map();
    for (const a of p.appearances) { const w = at.get(`${a.asset}:${a.t}:${a.box}`); by.set(w, (by.get(w) ?? 0) + 1); }
    return [p.id, [...by].sort((x, y) => y[1] - x[1])[0][0]];
  }));
}
// Of the numbers there were, those that are somebody else now.
const others = (was, now) => [...was].filter(([id, who]) => now.has(id) && now.get(id) !== who);

test('of 60 made-up people nobody has another number when a fifth more clips come in, or is somebody else', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const f = film(`more-${seed}`);
    const shoot = madeShoot(seed, { people: 12, clips: 60, look: 0.8, noise: 0.9, missed: 0.12 });
    put(f, shoot.clips.slice(0, 50), 'vision.faces_reid');
    const was = whoIs(f, shoot);
    put(f, shoot.clips.slice(50), 'vision.faces_reid');
    const now = whoIs(f, shoot);
    assert.deepEqual(others(was, now), [], `shoot ${seed}`);
    assert.deepEqual([...was.keys()].filter((id) => !now.has(id)), [], `shoot ${seed}`);
    f.store.close();
  }
});

test('the numbers are the same people when the finer face reader is turned on', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const f = film(`reader-${seed}`);
    const shoot = madeShoot(seed, { people: 12, clips: 60, dims: 128, look: 0.35, noise: 0.3, turned: 0.2 });
    put(f, shoot.clips, 'vision.faces');
    const was = whoIs(f, shoot);
    const finer = readAgain(shoot, seed, { dims: 512, look: 0.8, noise: 0.9, turned: 0.3 });
    put(f, finer.clips, 'vision.faces_reid');
    const now = whoIs(f, finer);
    assert.equal(peopleOf(f.store, 'film').source, 'vision.faces_reid');
    assert.deepEqual(others(was, now), [], `shoot ${seed}`);
    // The plain reader took some for two. Who asks by the second number is told of the one they are.
    const { numbered } = peopleOf(f.store, 'film');
    assert.deepEqual([...was].filter(([id, who]) => now.get(numbered(id)?.id) !== who), [], `shoot ${seed}`);
    f.store.close();
  }
});

// The clips the footage gives when it is asked for somebody.
const found = (f, person) => [...new Set(queryFootage(f.store, 'film', { person }).matches.map((m) => m.asset))].sort();

test('footage asked for by a number is of that person alone, not of every number that begins with it', () => {
  const f = film('begins');
  put(f, madeShoot(4, { people: 14, clips: 60, look: 0.8, noise: 0.9 }).clips, 'vision.faces_reid');
  const { people } = peopleOf(f.store, 'film');
  assert.ok(people.some((p) => p.id === 'person-12'));
  const [one] = people.filter((p) => p.id === 'person-1');
  assert.deepEqual(found(f, 'person-1'), [...one.assets].sort());
  f.store.close();
});

// ---------- one that becomes two, two that become one ----------

test('two who turn out to be one have the lower number, and whoever asks by the other is told of them', () => {
  const f = film('merge');
  const a = f.clip(many(5, ANN));
  const b = f.clip(many(4, BEN));
  const c = f.clip(many(3, CAS));
  const d = f.clip(many(2, face(0, 0, 1, 1.1)));
  assert.deepEqual(numbers(f), { 'person-1': [a], 'person-2': [b], 'person-3': [c], 'person-4': [d] });
  f.do('join_people', { person: 'person-4', with: 'person-2' });
  assert.deepEqual(numbers(f), { 'person-2': [b, d], 'person-1': [a], 'person-3': [c] });
  assert.deepEqual(whereElse(f.store, 'film', { person: 'person-4', reader: { owner: true } }).people.map((p) => p.person), ['person-2']);
  assert.deepEqual(found(f, 'person-4'), [b, d]);
  // Taken apart again, each has the number it had.
  f.do('part_person', { person: 'person-2', asset: d });
  assert.deepEqual(numbers(f), { 'person-1': [a], 'person-2': [b], 'person-3': [c], 'person-4': [d] });
  f.store.close();
});

test('footage that comes in of one of two who are joined goes back with that one when they are parted', () => {
  const f = film('apart');
  const [a, b] = [f.clip(many(3, ANN)), f.clip(many(2, CAS))];
  assert.deepEqual(numbers(f), { 'person-1': [a], 'person-2': [b] });
  f.do('join_people', { person: 'person-1', with: 'person-2' });
  const c = f.clip(many(9, near(CAS)));
  assert.deepEqual(numbers(f), { 'person-1': [a, b, c] });
  f.do('part_person', { person: 'person-1', asset: a });
  assert.deepEqual(numbers(f), { 'person-2': [b, c], 'person-1': [a] });
  f.store.close();
});

test('of one who turns out to be two, the one with most of the faces keeps the number', () => {
  const f = film('split');
  const twin = face(1, 0.55);
  const [a, b, c] = [f.clip(many(2, ANN)), f.clip(many(5, twin)), f.clip(many(3, CAS))];
  assert.deepEqual(numbers(f), { 'person-1': [a, b], 'person-2': [c] });
  f.do('part_person', { person: 'person-1', asset: a });
  assert.deepEqual(numbers(f), { 'person-1': [b], 'person-2': [c], 'person-3': [a] });
  f.store.close();
});

test('what an agent said of a number stays with the faces it was said of', () => {
  const f = film('said');
  const twin = face(1, 0.55);
  const [a, b] = [f.clip(many(5, ANN)), f.clip(many(4, twin))];
  assert.deepEqual(numbers(f), { 'person-1': [a, b] });
  for (const asset of [a, b]) f.store.addRangeFact(agentActor('lane-a'), 'film', { asset, from_s: 0, to_s: 2, kind: 'person', label: 'person-1' });
  f.clip(many(9, BEN));
  f.do('name_person', { person: 'person-1', name: 'Ann' });
  f.do('part_person', { person: 'person-1', asset: b });
  const who = (asset) => loadProjectLabelContext(f.store, 'film').forAsset(asset).label_parts?.who ?? null;
  assert.deepEqual([who(a), who(b)], ['Ann', null]);
  const seconds = () => Object.fromEntries(presenceOfProject(f.store, 'film').unused.people.map((p) => [p.id, p.seconds]));
  assert.deepEqual(seconds(), { 'person-1': 5, 'person-2': 9, 'person-3': 4 });
  f.store.close();
});

// ---------- never for somebody else ----------

test('the number of somebody who is held back or gone is given to nobody, and is theirs when they are back', () => {
  const f = film('held');
  const [a, b] = [f.clip(many(5, ANN)), f.clip(many(4, BEN))];
  assert.deepEqual(numbers(f), { 'person-1': [a], 'person-2': [b] });
  f.do('hold', { asset: b, hold: true });
  const c = f.clip(many(3, CAS));
  assert.deepEqual(numbers(f), { 'person-1': [a], 'person-3': [c] });
  assert.throws(() => f.do('name_person', { person: 'person-2', name: 'Ben' }), /no such person/);
  f.do('release', { asset: b });
  const d = f.clip(many(6, DAN));
  assert.deepEqual(numbers(f), { 'person-4': [d], 'person-1': [a], 'person-2': [b], 'person-3': [c] });
  f.store.close();
});

test('a few faces taken for somebody else give them no other number while the rest is held back', () => {
  const f = film('few');
  const [a, b] = [f.clip(many(9, face(1, 1.1))), f.clip(many(6, ANN))];
  const between = f.clip(many(1, face(1, 0.5)));
  assert.deepEqual(numbers(f), { 'person-1': [a, between], 'person-2': [b] });
  f.do('hold', { asset: a, hold: true });
  assert.deepEqual(numbers(f), { 'person-2': [b, between] });
  assert.throws(() => f.do('name_person', { person: 'person-1', name: 'Dan' }), /no such person/);
  f.do('release', { asset: a });
  assert.deepEqual(numbers(f), { 'person-1': [a, between], 'person-2': [b] });
  f.store.close();
});

test('a clip held back and let go again leaves every number where it was', () => {
  for (const seed of [1, 2]) {
    const f = film(`back-${seed}`);
    const shoot = madeShoot(seed, { people: 30, clips: 150, look: 0.7, turned: 0.25, alike: 0.35 });
    put(f, shoot.clips, 'vision.faces_reid');
    const was = numbers(f);
    const held = shoot.clips.filter((_, i) => i % 9 === seed);
    for (const c of held) f.do('hold', { asset: c.id, hold: true });
    numbers(f);
    for (const c of held) f.do('release', { asset: c.id });
    assert.deepEqual(numbers(f), was, `shoot ${seed}`);
    f.store.close();
  }
});

// ---------- kept ----------

test('the numbers a film shows before any is kept are the ones that are kept, and a film at rest writes nothing', () => {
  const file = fileOf('first');
  const f = madeFilm(openStore, { DAEMON, agentActor, extractorActor }, file);
  const shoot = madeShoot(3, { people: 8, clips: 24 });
  put(f, shoot.clips, 'vision.faces_reid');
  // Where the log takes nothing: told the same, and nothing kept.
  f.store.db.exec('PRAGMA query_only = 1');
  const was = numbers(f);
  assert.deepEqual([Object.keys(was), written(f)], [Array.from({ length: Object.keys(was).length }, (_, i) => `person-${i + 1}`), 0]);
  f.store.close();
  const open = { ...f, store: openStore(file) };
  assert.deepEqual(numbers(open), was);
  assert.equal(written(open), 1);
  open.store.close();
  const again = { ...f, store: openStore(file) };
  assert.deepEqual([numbers(again), written(again)], [was, 1]);
  assert.equal(again.store.verifyChain().ok, true);
  assert.deepEqual(again.store.rebuildViews().changed, []);
  assert.deepEqual([numbers(again), written(again)], [was, 1]);
  again.store.close();
});

test('the first start keeps the numbers a film shows before any face is added, and no agent reads what is kept', async (t) => {
  const dataDir = tmpDir('numbers-start');
  const before = await startTestDaemon('numbers-start', { dataDir });
  const f = madeFilm(() => before.store, { DAEMON, agentActor, extractorActor });
  const [a, b] = [f.clip(many(5, ANN)), f.clip(many(4, BEN))];
  assert.equal(written(f), 0);
  await before.stop();
  const d = await startTestDaemon('numbers-start', { dataDir });
  t.after(() => d.stop());
  const here = { ...f, store: d.store };
  assert.equal(written(here), 1);
  assert.deepEqual(numbers(here), { 'person-1': [a], 'person-2': [b] });
  const { id } = d.store.db.prepare("SELECT id FROM observations WHERE name = 'people.numbers'").get();
  const agent = await mint(d, 'lane-a', ['read']);
  const read = await tool(d, agent, 'read', { uri: `cut0://observation/${id}` });
  assert.ok(!JSON.stringify(read).includes('"last"'), JSON.stringify(read));
});
