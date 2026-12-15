// Scenes in the store: the film as a tree, made by the records that name scenes; what each scene
// plays (a pick, the scenes inside it, its cut, nothing) and where it sits in the film; records an
// older cut0 wrote with parts, read as scenes. Synthetic records only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, OWNER, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { sceneKey, MAX_DEPTH } from '../src/scenes.mjs';
import { storyOf, createStory } from '../src/story.mjs';

const lane = agentActor('lane-a', { tool: 'test-model' });
const ID = 'a0123456789abcdef';
const video = { type: 'video', width: 320, height: 180, duration: 20, rate: '25', fps: 25, sound: { codec: 'aac', channels: 1, rate: 48000 } };
const OWNER_READER = { owner: true, seen: () => true, shown: () => true };
const refusal = (re, status) => (e) => e.name === 'Refusal' && re.test(e.message) && (!status || e.status === status);

function fresh(name) {
  const s = openStore(path.join(tmpDir(name), 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  s.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id: ID, path: '/media/folder/clip.mov', type: 'video', probe: video });
  return s;
}
const branch = (s, scene, label, a, b, extra = {}) => s.addBranch(lane, 'demo', { scene, label, rationale: `why ${label}`, ranges: [{ asset: ID, in: a, out: b }], ...extra }).id;
const eventOf = (s, ref) => s.db.prepare('SELECT id FROM events WHERE ref = ? ORDER BY id LIMIT 1').get(ref).id;
const owner = (s, op) => { const b = s.ownerBegin([op]); return s.ownerFinish({ challenge: b.challenge, events: b.events })[0]; };
// Each scene of the tree as [id, depth, plays, film_in_s, duration_s], depth first.
const flat = (n) => [[n.id, n.depth, n.plays.from, n.film_in_s, n.duration_s], ...n.children.flatMap(flat)];

test('a record that names a scene no scene has makes it, under the film, inside the scene whose key its own extends; ids follow the log', () => {
  const s = fresh('scenes-made');
  const b1 = branch(s, 'Intro: the opening', 'v1', 0, 1);
  const intro = s.getBranch(b1).scene;
  assert.equal(intro, `sc${eventOf(s, b1)}`, 'the event that first named it');
  const row = s.sceneRow('demo', intro);
  assert.deepEqual([row.parent, row.key, row.name, row.class, row.made, row.status], ['film', 'intro-the-opening', 'Intro: the opening', 'D', 'named', 'live']);
  // Named again by key, by name or by id: the same scene.
  for (const name of ['intro-the-opening', 'INTRO the opening', intro]) assert.equal(s.getBranch(branch(s, name, 'again', 0, 1)).scene, intro);
  // A scene named later whose key the first one extends takes it inside; one that extends a key goes inside.
  const d1 = s.addDecision(lane, 'demo', { choice: 'intro.q', scene: 'Intro', question: 'How?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }] }).id;
  const outer = s.getDecision(d1).scene;
  assert.equal(s.sceneRow('demo', intro).parent, outer);
  const shot = s.getBranch(branch(s, 'Intro the opening, first shot', 'v1', 0, 1)).scene;
  assert.equal(s.sceneRow('demo', shot).parent, intro);
  // At most MAX_DEPTH levels under the film: a deeper name sits as deep as the tree allows.
  const deep = ['a', 'a b', 'a b c', 'a b c d', 'a b c d e'].map((n) => s.getBranch(branch(s, n, n, 0, 1)).scene);
  const film = storyOf(s, 'demo', { reader: OWNER_READER }).film;
  const depthOf = new Map(flat(film).map(([id, depth]) => [id, depth]));
  assert.deepEqual(deep.map((id) => depthOf.get(id)), [1, 2, 3, MAX_DEPTH, MAX_DEPTH]);
  assert.equal(s.sceneRow('demo', deep[4]).parent, deep[2], 'beside the deepest it would have gone in');
  // The film itself, and refusals.
  assert.equal(s.addPrecedent(OWNER, 'demo', { kind: 'note', scene: 'whole film', text: 'all of it' }) && s.listPrecedents({ project: 'demo' }).at(-1).scene, 'film');
  assert.deepEqual(s.sceneFor('demo', 'film'), { id: 'film' });
  assert.deepEqual(s.sceneFor('demo', 'The ferry'), { name: 'The ferry' }, 'a name no scene has');
  assert.throws(() => s.sceneFor('demo', 'sc999999'), refusal(/no scene sc999999 in project demo/, 404));
  assert.throws(() => s.sceneFor('demo', '...'), refusal(/no letters or digits/));
  assert.throws(() => s.sceneFor('demo', 7), refusal(/a scene's id/));
  assert.throws(() => s.sceneFor('demo', 'x'.repeat(201)), refusal(/up to 200 characters/));
  assert.throws(() => branch(s, '!!!', 'x', 0, 1), refusal(/no letters or digits/));
  s.close();
});

test('a class P name is keyed by the scene\'s id and withheld from agents; records that name it by name still find it', () => {
  const s = fresh('scenes-private');
  const d1 = s.addDecision(lane, 'demo', { choice: 'g.q', scene: 'Grandma at the lake', class: 'P', question: 'Which?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }] }).id;
  const id = s.getDecision(d1).scene;
  assert.deepEqual([s.sceneRow('demo', id).key, s.sceneRow('demo', id).class], [id, 'P']);
  assert.equal(s.getBranch(branch(s, 'Grandma at the lake', 'v', 0, 1)).scene, id, 'found by its name');
  const agent = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true, lane: 'lane-a' };
  const seen = storyOf(s, 'demo', { reader: agent }).film.children.find((x) => x.id === id);
  assert.deepEqual([seen.key, seen.name], [id, { withheld: 'class P: shared with agents only when the owner turns on share.private for this project' }]);
  assert.equal(storyOf(s, 'demo', { reader: OWNER_READER }).film.children.find((x) => x.id === id).name, 'Grandma at the lake');
  s.close();
});

test('records an older cut0 wrote with parts are read as scenes: the first to name a part makes its scene, the same on every rebuild', () => {
  const s = fresh('scenes-parts');
  const b1 = branch(s, 'Intro: the opening', 'v1', 0, 1);
  const d1 = s.addDecision(lane, 'demo', { choice: 'intro.q', scene: 'Intro', question: 'How?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }] }).id;
  const t1 = s.addPrecedent(OWNER, 'demo', { kind: 'note', scene: 'Ending', text: 'end quiet' }).id;
  const t2 = s.addPrecedent(OWNER, 'demo', { kind: 'rule', scene: 'whole film', text: 'no names on faces' }).id;
  // The log as an older cut0 wrote it: each record named its part by key and label.
  s.db.exec('DROP TRIGGER events_no_update');
  for (const e of s.db.prepare("SELECT id, payload FROM events WHERE kind IN ('decision', 'branch', 'precedent')").all()) {
    const { scene_name: name, scene, ...p } = JSON.parse(e.payload);
    const label = name ?? (scene === 'film' ? 'whole film' : null);
    if (label) s.db.prepare('UPDATE events SET payload = ? WHERE id = ?').run(JSON.stringify({ ...p, part: sceneKey(label), part_label: label }), e.id);
  }
  assert.ok(!s.db.prepare("SELECT 1 FROM events WHERE payload LIKE '%scene%' AND kind IN ('decision', 'branch', 'precedent')").get());
  s.rebuild();
  const [intro, outer] = [s.getBranch(b1).scene, s.getDecision(d1).scene];
  assert.deepEqual([intro, outer, s.getPrecedent(t1).scene, s.getPrecedent(t2).scene], [`sc${eventOf(s, b1)}`, `sc${eventOf(s, d1)}`, `sc${eventOf(s, t1)}`, 'film']);
  assert.equal(s.sceneRow('demo', intro).parent, outer, 'a part whose key extends another\'s is read inside it');
  assert.equal(s.sceneRow('demo', intro).name, 'Intro: the opening', 'named by its label');
  assert.equal(s.getBranch(b1).part, undefined, 'the read model says scene');
  const before = s.snapshot();
  s.rebuild();
  assert.deepEqual(s.snapshot(), before);
  // New records name the same scenes; part is no longer taken.
  assert.equal(s.getBranch(branch(s, 'intro', 'v2', 0, 1)).scene, outer);
  assert.throws(() => s.addBranch(lane, 'demo', { part: 'Intro', scene: 'Intro', label: 'v', rationale: 'x', ranges: [{ asset: ID, in: 0, out: 1 }] }), refusal(/names its scene with scene/));
  // Views an older cut0 made, with a part column, are made again from the log when the store opens.
  const now = s.snapshot();
  const file = s.db.prepare('PRAGMA database_list').get().file;
  s.db.exec(`DROP INDEX precedents_scene; DROP INDEX branches_scene; DROP TABLE scenes;
    ALTER TABLE precedents RENAME COLUMN scene TO part; ALTER TABLE branches RENAME COLUMN scene TO part; ALTER TABLE decisions RENAME COLUMN scene TO part`);
  s.close();
  const again = openStore(file);
  assert.deepEqual(again.snapshot(), now);
  again.close();
});

test('what a scene plays: its pick, else the scenes inside it, else nothing; film times follow what plays, and a pick covers the scenes inside', () => {
  const s = fresh('scenes-plays');
  createStory({ store: s, previews: null });
  const [o1, o2] = [branch(s, 'Opening', 'short', 0, 2), branch(s, 'Opening', 'long', 2, 5)];
  const [m1, m2] = [branch(s, 'Middle', 'one', 5, 6), branch(s, 'Middle', 'two', 6, 8)];
  const [opening, middle] = [s.getBranch(o1).scene, s.getBranch(m1).scene];
  const read = () => storyOf(s, 'demo', { reader: OWNER_READER });
  assert.deepEqual(flat(read().film), [['film', 0, 'scenes', 0, 0], [opening, 1, 'nothing', 0, 0], [middle, 1, 'nothing', 0, 0]], 'versions with no pick play nothing');
  owner(s, { op: 'story_pick', project: 'demo', choice: `versions:${opening}`, option: o2 });
  owner(s, { op: 'story_pick', project: 'demo', choice: `versions:${middle}`, option: m1 });
  const v = read();
  assert.deepEqual(flat(v.film), [['film', 0, 'scenes', 0, 4], [opening, 1, 'pick', 0, 3], [middle, 1, 'pick', 3, 1]]);
  const o = v.film.children[0];
  assert.deepEqual([o.plays.version, o.plays.ruling, o.cut, o.film_out_s], [{ branch: o2 }, s.listPrecedents({ project: 'demo', kind: 'pick' })[0].id, null, 3]);
  // A scene inside a picked scene is covered: its own pick does not play, nor can it be made.
  const [f1, f2] = [branch(s, 'Opening first shot', 'a', 0, 1), branch(s, 'Opening first shot', 'b', 1, 2)];
  const shot = s.getBranch(f1).scene;
  const covered = read().film.children[0].children[0];
  assert.deepEqual([covered.id, covered.plays, covered.film_in_s, read().film.children[0].plays.from], [shot, { from: 'nothing', covered_by: opening }, null, 'pick']);
  assert.throws(() => owner(s, { op: 'story_pick', project: 'demo', choice: `versions:${shot}`, option: f1 }), refusal(new RegExp(`${shot} plays inside ${opening}, whose pick \\(t\\d+\\) plays instead: reverse that pick first`), 409));
  // Reversed, the opening plays the scene inside it.
  owner(s, { op: 'precedent', project: 'demo', kind: 'reversal', supersedes: [o.plays.ruling] });
  owner(s, { op: 'story_pick', project: 'demo', choice: `versions:${shot}`, option: f2 });
  assert.deepEqual(flat(read().film), [['film', 0, 'scenes', 0, 2], [opening, 1, 'scenes', 0, 1], [shot, 2, 'pick', 0, 1], [middle, 1, 'pick', 1, 1]]);
  assert.ok(f2);
  s.close();
});

test('a story read runs as many statements for 60 versions and decisions as for 6: no query a version or a decision', () => {
  const s = fresh('scenes-counted');
  const add = (n) => {
    for (let i = 0; i < n; i++) {
      const b = branch(s, `Scene ${i % 3}`, `v${i}`, 0, 1);
      if (i % 2) branch(s, `Scene ${i % 3}`, `v${i} again`, 0, 2, { parent: b });
      s.addDecision(lane, 'demo', { choice: `q${i}`, scene: `Scene ${i % 3}`, question: 'Which?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }] });
    }
  };
  const count = () => {
    const prepare = s.db.prepare;
    let n = 0;
    s.db.prepare = (...a) => { n++; return prepare.apply(s.db, a); };
    try { storyOf(s, 'demo', { reader: OWNER_READER }); } finally { s.db.prepare = prepare; }
    return n;
  };
  add(3);
  const few = count();
  add(27);
  assert.equal(count(), few);
  s.close();
});

test('each scene lists its standing notes; a class P note\'s text is withheld from agents; notes on no scene are the film\'s', () => {
  const s = fresh('scenes-notes');
  const opening = s.getBranch(branch(s, 'Opening', 'v', 0, 1)).scene;
  const n1 = owner(s, { op: 'precedent', project: 'demo', kind: 'note', text: 'hold on the lake', scene: opening }).ref;
  const n2 = s.addPrecedent({ actor: 'relayed', type: 'agent', relayed_by: 'lead' }, 'demo', { kind: 'note', scene: opening, text: 'he said: slower', words_kind: 'verbatim', class: 'P' }).id;
  const n3 = owner(s, { op: 'precedent', project: 'demo', kind: 'note', text: 'keep it short' }).ref;
  const n4 = owner(s, { op: 'precedent', project: 'demo', kind: 'note', text: 'gone', scene: opening }).ref;
  owner(s, { op: 'precedent', project: 'demo', kind: 'reversal', supersedes: [n4] });
  const v = storyOf(s, 'demo', { reader: OWNER_READER });
  const notes = v.film.children[0].notes;
  assert.deepEqual(notes.map((n) => [n.id, n.text, n.by]), [[n1, 'hold on the lake', { owner: true }], [n2, 'he said: slower', { relayed: true, lane: 'lead' }]], 'standing ones');
  assert.ok(notes.every((n) => typeof n.time === 'string'));
  assert.deepEqual(v.film.notes.map((n) => n.id), [n3]);
  const agent = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true, lane: 'lane-a' };
  const theirs = storyOf(s, 'demo', { reader: agent }).film.children[0].notes;
  assert.deepEqual(theirs[1], { id: n2, withheld: 'class P: shared with agents only when the owner turns on share.private for this project', time: notes[1].time, by: { relayed: true, lane: 'lead' } });
  s.close();
});
