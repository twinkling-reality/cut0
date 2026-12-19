// Scenes in the store: the film as a tree, made by the records that name scenes; what each scene
// plays (a pick, the scenes inside it, its cut, nothing) and where it sits in the film; records an
// older cut0 wrote with parts, read as scenes. Synthetic records only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir } from './helpers.mjs';
import { openStore, OWNER, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { sceneKey, MAX_DEPTH } from '../src/scenes.mjs';
import { storyOf, createStory } from '../src/story.mjs';
import { createScenePlans, proposeScene } from '../src/scene-plan.mjs';
import { HIDDEN } from '../src/reasons.mjs';
import { createThreads, threadChange } from '../src/threads.mjs';
import { filmOf } from '../src/scene-tree.mjs';
import { giveWork } from '../src/scene-work.mjs';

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
// Media on other grids: 29.97 video and 48 kHz sound.
const NTSC = 'a1111111111111111';
const WAV = 'a2222222222222222';
const ntsc = { type: 'video', width: 320, height: 180, duration: 30, rate: '30000/1001', fps: 29.97, sound: { codec: 'aac', channels: 2, rate: 48000 } };
const wav = { type: 'audio', duration: 60, sound: { codec: 'pcm_s16le', channels: 2, rate: 48000 } };
// What the film plays, as runs of one file joined where they meet: what no boundary change may change.
function plays(s) {
  const out = [];
  for (const g of filmOf(s, 'demo').root.segs) {
    const last = out.at(-1);
    if (last && last[0] === g.asset && last[2].eq(g.in)) last[2] = g.out;
    else out.push([g.asset, g.in, g.out]);
  }
  return out.map(([a, i, o]) => `${a} ${i}-${o}`);
}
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
  count(); // the first read of a store also prepares, once, what all its reads share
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

// A film of picked versions on three grids, a scene inside a picked one, and one that plays nothing.
function changing(name) {
  const s = fresh(name);
  const probe = extractorActor('probe', 'ffprobe', 'test');
  s.recordAsset(probe, 'demo', { id: NTSC, path: '/media/folder/ntsc.mov', type: 'video', probe: ntsc });
  s.recordAsset(probe, 'demo', { id: WAV, path: '/media/folder/room.wav', type: 'audio', probe: wav });
  createStory({ store: s, previews: null });
  createScenePlans({ store: s });
  const picked = (scene, ...lists) => {
    const ids = lists.map((ranges, i) => s.addBranch(lane, 'demo', { scene, label: `${scene} ${i}`, rationale: 'x', ranges }).id);
    owner(s, { op: 'story_pick', project: 'demo', choice: `versions:${s.getBranch(ids[0]).scene}`, option: ids[0] });
    return s.getBranch(ids[0]).scene;
  };
  const alpha = picked('Alpha', [{ asset: ID, in: 0, out: 3 }, { asset: NTSC, in: 1, out: 2.5 }], [{ asset: ID, in: 0, out: 1 }]);
  const detail = s.getBranch(branch(s, 'Alpha detail', 'd', 0, 1)).scene;
  const beta = picked('Beta', [{ asset: WAV, in: 10, out: 14 }], [{ asset: WAV, in: 0, out: 1 }]);
  const gamma = picked('Gamma', [{ asset: ID, in: 5, out: 9 }, { asset: ID, in: 9, out: 12 }], [{ asset: ID, in: 0, out: 2 }]);
  const quiet = s.getDecision(s.addDecision(lane, 'demo', { choice: 'quiet.q', scene: 'Quiet', question: 'Which?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }] }).id).scene;
  return { s, alpha, detail, beta, gamma, quiet };
}
const change = (s, input) => owner(s, { op: 'scene', project: 'demo', ...input });
const kids = (s, id = 'film') => storyOf(s, 'demo', { reader: OWNER_READER, ...(id === 'film' ? {} : { scene: id }) }).film.children;
const sceneOf = (s, id) => {
  const all = (n) => [n, ...n.children.flatMap(all)];
  return all(storyOf(s, 'demo', { reader: OWNER_READER }).film).find((n) => n.id === id);
};

test('split, boundary, divide, merge, nest and unnest change the scenes and never what the film plays; picks carry into cuts', () => {
  const { s, alpha, detail, beta, gamma, quiet } = changing('scenes-changes');
  const before = plays(s);
  assert.equal(before.length, 4, 'four runs of three files');
  assert.deepEqual(kids(s).map((n) => n.id), [alpha, beta, gamma, quiet]);
  // Split: two scenes in its place, each with a cut of what it played; it ends, into them.
  const e1 = change(s, { action: 'split', scene: 'beta', at_s: 1.5 }).id;
  const [b1, b2] = [`sc${e1}`, `sc${e1}-2`];
  assert.deepEqual(plays(s), before);
  assert.deepEqual(kids(s).map((n) => [n.id, n.name, n.plays.from, n.duration_s]), [
    [alpha, 'Alpha', 'pick', 4.5015], [b1, 'Beta 1', 'cut', 1.5], [b2, 'Beta 2', 'cut', 2.5], [gamma, 'Gamma', 'pick', 7], [quiet, 'Quiet', 'nothing', 0]]);
  assert.deepEqual(sceneOf(s, b1).cut, { pieces: [{ kind: 'ranges', ranges: [`cut0://range/${WAV}/10-23/2`] }], duration_s: 1.5, made: 'split' });
  assert.deepEqual([s.sceneRow('demo', beta).status, s.sceneRow('demo', beta).ended.into], ['ended', [b1, b2]]);
  // A record that names the ended scene is told where its material went.
  assert.throws(() => branch(s, beta, 'late', 0, 1), refusal(new RegExp(`${beta} was ended by a split change; its material is in ${b1}, ${b2}: name one of those`)));
  // Boundary: the shared boundary moves, on the 48 kHz grid, exactly.
  change(s, { action: 'boundary', scenes: [b1, 'beta-2'], at_s: '1001/1000' });
  assert.deepEqual(plays(s), before);
  assert.deepEqual([sceneOf(s, b1).duration_s, sceneOf(s, b2).duration_s, sceneOf(s, b2).cut.made], [1.001, 2.999, 'boundary']);
  // Divide: a picked scene gets scenes inside it, cut from its pick, which no longer plays over them.
  const ruling = sceneOf(s, gamma).plays.ruling;
  const e3 = change(s, { action: 'divide', scene: gamma, at_s: [1, 2.04] }).id;
  assert.deepEqual(plays(s), before);
  const g = sceneOf(s, gamma);
  assert.deepEqual([g.plays.from, g.cut, g.children.map((n) => [n.id, n.name, n.depth, n.duration_s, n.film_in_s])], ['scenes', null, [
    [`sc${e3}`, 'Gamma 1', 2, 1, 8.5015], [`sc${e3}-2`, 'Gamma 2', 2, 1.04, 9.5015], [`sc${e3}-3`, 'Gamma 3', 2, 4.96, 10.5415]]]);
  assert.deepEqual(g.children[2].cut.pieces, [{ kind: 'ranges', ranges: [`cut0://range/${ID}/176/25-12`] }], 'joined where the pick\'s ranges met');
  assert.deepEqual(s.sceneRow('demo', gamma).carried, [ruling]);
  // Merge: side by side into one, which plays both.
  const e4 = change(s, { action: 'merge', scenes: [b2, b1] }).id;
  const merged = `sc${e4}`;
  assert.deepEqual(plays(s), before);
  assert.deepEqual([sceneOf(s, merged).name, sceneOf(s, merged).cut.pieces], ['Beta 1 and Beta 2', [{ kind: 'ranges', ranges: [`cut0://range/${WAV}/10-14`] }]]);
  assert.deepEqual(s.sceneRow('demo', merged).from, [b1, b2]);
  // Nest and unnest: a scene around side-by-side scenes, and taken away again.
  const e5 = change(s, { action: 'nest', scenes: [merged, gamma], name: 'Late' }).id;
  assert.deepEqual(plays(s), before);
  assert.deepEqual(kids(s).map((n) => n.id), [alpha, `sc${e5}`, quiet]);
  assert.deepEqual([sceneOf(s, `sc${e5}`).children.map((n) => n.id), sceneOf(s, `sc${e3}`).depth], [[merged, gamma], 3]);
  change(s, { action: 'unnest', scene: 'late' });
  assert.deepEqual(plays(s), before);
  assert.deepEqual(kids(s).map((n) => n.id), [alpha, merged, gamma, quiet]);
  // Remove takes out a scene that plays nothing and holds nothing; add makes an empty one; rename
  // names it again.
  const gone = `sc${change(s, { action: 'add', name: 'Gone' }).id}`;
  change(s, { action: 'remove', scene: gone });
  const e8 = change(s, { action: 'add', name: 'Coda', after: gamma }).id;
  change(s, { action: 'rename', scene: 'coda', name: 'Ending' });
  assert.deepEqual(plays(s), before);
  assert.deepEqual(kids(s).map((n) => [n.id, n.name]), [[alpha, 'Alpha'], [merged, 'Beta 1 and Beta 2'], [gamma, 'Gamma'], [`sc${e8}`, 'Ending'], [quiet, 'Quiet']]);
  assert.equal(s.sceneFor('demo', 'ending').id, `sc${e8}`);
  // Order changes what plays in order only.
  change(s, { action: 'order', scene: 'film', children: [merged, alpha, gamma, `sc${e8}`, quiet] });
  assert.deepEqual(plays(s), [before[2], before[0], before[1], before[3]]);
  // Nothing is lost: the ended scenes stay, with their versions and where their material went.
  const earlier = storyOf(s, 'demo', { reader: OWNER_READER }).earlier;
  assert.deepEqual(earlier.map((e) => [e.id, e.ended.action, e.ended.into]), [[beta, 'split', [b1, b2]], [b1, 'merge', [merged]], [b2, 'merge', [merged]], [`sc${e5}`, 'unnest', [merged, gamma]], [gone, 'remove', []]]);
  assert.deepEqual(earlier[0].choices.map((c) => [c.id, c.status]), [[`versions:${beta}`, 'picked']]);
  assert.deepEqual(sceneOf(s, alpha).children.map((n) => [n.id, n.plays.covered_by]), [[detail, alpha]], 'untouched');
  // The views rebuild from the log alone.
  const snap = s.snapshot();
  s.rebuild();
  assert.deepEqual(s.snapshot(), snap);
  s.close();
});

test('a note on a scene a change ended reaches the scenes its material went to, and shows on them in the story', () => {
  const { s, beta, gamma, quiet } = changing('scenes-notes-carried');
  const note = owner(s, { op: 'precedent', project: 'demo', kind: 'note', text: 'let the room breathe', scene: beta }).ref;
  const e = change(s, { action: 'split', scene: beta, at_s: 2 }).id;
  const reaches = (id, n) => s.standingFor({ project: 'demo', scene: id, projects: () => true }).some((p) => p.id === n);
  for (const id of [`sc${e}`, `sc${e}-2`]) assert.ok(reaches(id, note), id);
  const shown = (id) => sceneOf(s, id).notes.map((x) => [x.id, x.from]);
  assert.deepEqual([shown(`sc${e}`), shown(`sc${e}-2`)], [[[note, beta]], [[note, beta]]], 'on the scenes it went into, saying where from');
  assert.deepEqual(storyOf(s, 'demo', { reader: OWNER_READER }).earlier.find((x) => x.id === beta).notes.map((x) => x.id), [note]);
  // An unnest records where its scenes came from: a note on the scene it ends still reaches them.
  const n = change(s, { action: 'nest', scenes: [gamma, quiet], name: 'Late' }).id;
  const late = owner(s, { op: 'precedent', project: 'demo', kind: 'note', text: 'slow down', scene: `sc${n}` }).ref;
  change(s, { action: 'unnest', scene: `sc${n}` });
  for (const id of [gamma, quiet]) {
    assert.ok(reaches(id, late), id);
    assert.deepEqual(shown(id), [[late, `sc${n}`]]);
  }
  s.close();
});

// A name of any length, in any script, never breaks a scene change: each one lands with every scene
// named and every key its own, or is refused in words. Keys are whole: names that differ past the
// 64th character keep apart, and names that are the same text once normalised meet.
test('scenes of any name, of any length and script, split, divide, merge, nest and reorder, or are refused in words; every key stays its own', () => {
  const { s, alpha, beta, gamma } = changing('scenes-any-name');
  const before = plays(s);
  // The keys themselves.
  assert.notEqual(sceneKey(`${'a'.repeat(100)} x`), sceneKey(`${'a'.repeat(100)} y`), 'apart past the 64th character');
  assert.notEqual(sceneKey(`${'x'.repeat(63)} 1`), sceneKey(`${'x'.repeat(63)} 2`));
  assert.equal(sceneKey('ﬁle one'), sceneKey('file one'), 'a ligature is its letters');
  assert.equal(sceneKey('Ｂｅｔａ'), sceneKey('beta'), 'full width is its letters');
  assert.equal(sceneKey('Café'), sceneKey('Café'));
  for (const [a, b] of [['東京', '大阪'], ['Привет', 'Пока'], ['한국', '일본'], ['नमस्ते', 'नमस्कार'], ['مرحبا', 'شكرا']]) {
    assert.ok(sceneKey(a) && sceneKey(b), `${a} has a key`);
    assert.notEqual(sceneKey(a), sceneKey(b), `${a} and ${b} keep apart`);
  }
  // Names that differ past the 64th character are two scenes; the same text once normalised is one.
  change(s, { action: 'rename', scene: alpha, name: `${'a'.repeat(100)} x` });
  change(s, { action: 'rename', scene: gamma, name: `${'a'.repeat(100)} y` });
  assert.throws(() => change(s, { action: 'rename', scene: gamma, name: `${'A'.repeat(100)} X` }), refusal(new RegExp(`${alpha} is named`), 409));
  change(s, { action: 'rename', scene: gamma, name: 'ﬁle one' });
  assert.throws(() => change(s, { action: 'rename', scene: alpha, name: 'file one' }), refusal(new RegExp(`${gamma} is named`), 409));

  const scripts = ['Lorem ipsum ', 'Καλημέρα κόσμε ', 'Привет мир ', '東京の夜 ', '한국어 이름 ', 'مرحبا بالعالم ', 'नमस्ते दुनिया ', 'สวัสดีชาวโลก ', 'שלום עולם ',
    '🎬🎞️👩‍👩‍👧 ', 'Ｆｕｌｌ ', 'ﬁﬂ ', 'ǅemal İı ß ', 'é́ ', '​‎\u0007 x ', '-!? '];
  const lengths = [1, 63, 64, 65, 200, 201, 500];
  const names = ['', ' ', 'film', 'Film', 'whole film', 'sc12', 'th12', 'sp3', '\ud800 lone', 'Grandmas ninetieth birthday weekend by the lake with all the cousins'];
  for (const script of scripts) for (const n of lengths) names.push(script.repeat(Math.ceil(n / script.length) + 1).slice(0, n));
  names.push(names.at(-1), names.at(-8));
  const live = () => s.db.prepare("SELECT id, name, key, name_key FROM scenes WHERE project = 'demo' AND status = 'live' AND id != 'film'").all();
  const holds = (what) => {
    const rows = live();
    for (const r of rows) assert.ok(typeof r.name === 'string' && r.name && r.key && r.name_key, `${what}: ${r.id} is named, with a key`);
    assert.equal(new Set(rows.map((r) => r.name_key)).size, rows.length, `${what}: every key is its own`);
    assert.deepEqual(plays(s), before, `${what}: the film plays what it played`);
  };
  // An act lands, or is refused in words with a status below 500.
  const tryIt = (input) => {
    try {
      return change(s, input);
    } catch (e) {
      if (e?.name !== 'Refusal' || !(e.status < 500) || !/[a-z]/.test(e.message)) assert.fail(`${JSON.stringify(input).slice(0, 160)} threw ${e?.stack ?? e}`);
      return null;
    }
  };
  const must = (input) => {
    const out = tryIt(input);
    assert.ok(out, `${JSON.stringify(input).slice(0, 160)} lands`);
    return out.id;
  };
  let target = beta;
  const order = () => s.db.prepare("SELECT id FROM scenes WHERE project = 'demo' AND status = 'live' AND parent = 'film' ORDER BY position").all().map((r) => r.id);
  for (const name of names) {
    const what = JSON.stringify(name.slice(0, 40));
    tryIt({ action: 'rename', scene: target, name });
    const e1 = must({ action: 'split', scene: target, at_s: 2 });
    holds(`${what} split`);
    target = `sc${must({ action: 'merge', scenes: [`sc${e1}`, `sc${e1}-2`] })}`;
    const e2 = must({ action: 'divide', scene: target, at_s: [1, 3] });
    holds(`${what} divide`);
    const three = [`sc${e2}`, `sc${e2}-2`, `sc${e2}-3`];
    const e3 = tryIt({ action: 'merge', scenes: three, name }) ?? tryIt({ action: 'merge', scenes: three });
    assert.ok(e3, `${what} the three merge back`);
    must({ action: 'unnest', scene: target });
    target = `sc${e3.id}`;
    const nest = tryIt({ action: 'nest', scenes: [target], name }) ?? tryIt({ action: 'nest', scenes: [target], name: `${name} holder` });
    if (nest) must({ action: 'unnest', scene: `sc${nest.id}` });
    const was = order();
    must({ action: 'order', scene: 'film', children: [...was].reverse() });
    must({ action: 'order', scene: 'film', children: was });
    holds(`${what} order`);
  }
  s.close();
});

test('remove counts the notes a scene holds from scenes a change ended, and only lanes that can still work there', () => {
  const { s } = changing('scenes-remove-holds');
  const e1 = `sc${change(s, { action: 'add', name: 'E1' }).id}`;
  const e2 = `sc${change(s, { action: 'add', name: 'E2' }).id}`;
  const note = (scene) => owner(s, { op: 'precedent', project: 'demo', kind: 'note', text: 'keep', scene }).ref;
  note(e1);
  const held = (scene, re) => assert.throws(() => change(s, { action: 'remove', scene }), refusal(re, 409));
  held(e1, /holds 1 standing precedent/);
  const holder = `sc${change(s, { action: 'nest', scenes: [e1], name: 'Holder' }).id}`;
  note(holder);
  change(s, { action: 'unnest', scene: holder });
  const merged = `sc${change(s, { action: 'merge', scenes: [e1, e2] }).id}`;
  held(merged, /holds 2 standing precedents/);
  // A lane revoked since it was given a scene works there no more.
  const e3 = `sc${change(s, { action: 'add', name: 'E3' }).id}`;
  s.mintToken(DAEMON, { lane: 'gone-lane', scopes: ['read'] });
  giveWork(s, 'gone-lane', 'demo', { scene: e3 });
  held(e3, /holds 1 lane working there/);
  s.revokeTokens(DAEMON, { lane: 'gone-lane' });
  change(s, { action: 'remove', scene: e3 });
  s.close();
});

test('each scene change is refused, with the fix, when it would lose material, go too deep, or name what is not there', () => {
  const { s, alpha, detail, beta, gamma, quiet } = changing('scenes-refusals');
  const no = (input, re, status) => assert.throws(() => change(s, input), refusal(re, status), JSON.stringify(input));
  no({ action: 'cut' }, /action is one of add, rename, role, line, planned_after, split, divide, merge, boundary, order, nest, unnest, remove/);
  no({ action: 'split' }, /add scene: a scene's id/);
  no({ action: 'split', scene: 'Omega', at_s: 1 }, /no scene named "Omega" in project demo/, 404);
  no({ action: 'split', scene: 'sc999999', at_s: 1 }, /no scene sc999999/, 404);
  no({ action: 'split', scene: 'film', at_s: 1 }, /the film itself cannot be changed this way/);
  no({ action: 'split', scene: alpha, at_s: 1 }, new RegExp(`${alpha} has scenes inside it: split one of them, or unnest ${alpha} first`), 409);
  no({ action: 'split', scene: quiet, at_s: 1 }, new RegExp(`${quiet} plays nothing: there is nothing to split`), 409);
  for (const at of [0, 4, 9, -1, 'soon', null]) no({ action: 'split', scene: beta, at_s: at }, /at_s (is inside .* more than 0 and less than 4 s|is seconds into)/);
  no({ action: 'split', scene: beta, at_s: 0.00001 }, /more than 0 and less than 4 s, on a frame/);
  no({ action: 'split', scene: beta, at_s: 2, names: ['One'] }, /names lists 2 names/);
  no({ action: 'split', scene: beta, at_s: 2, names: ['Gamma', 'Two'] }, new RegExp(`${gamma} is named gamma already`), 409);
  no({ action: 'split', scene: beta, at_s: 2, names: ['Same', 'same'] }, /two scenes of this change would be named same/);
  no({ action: 'divide', scene: gamma, at_s: [3, 2] }, /the times are in order/);
  no({ action: 'divide', scene: gamma, at_s: [] }, /at_s lists 1 to 199 times/);
  no({ action: 'merge', scenes: [alpha] }, /scenes lists 2 to 200 scenes/);
  no({ action: 'merge', scenes: [beta, beta] }, /a scene is listed twice/);
  no({ action: 'merge', scenes: [alpha, gamma] }, /side by side, with nothing between them: in film the order is/, 409);
  no({ action: 'merge', scenes: [alpha, beta] }, /merge scenes that each play a cut, or scenes that each have scenes inside them, not both/, 409);
  no({ action: 'merge', scenes: [detail, beta] }, /the scenes are side by side in one scene/, 409);
  no({ action: 'boundary', scenes: [gamma, beta], at_s: 1 }, new RegExp(`name them in film order: ${beta}, ${gamma}`));
  no({ action: 'boundary', scenes: [alpha, beta], at_s: 5 }, new RegExp(`${alpha} has scenes inside it, and a boundary never moves past them`), 409);
  no({ action: 'boundary', scenes: [beta, gamma], at_s: 4 }, /the boundary is at 4 s already/, 409);
  no({ action: 'boundary', scenes: [beta, gamma, quiet], at_s: 4 }, /the two scenes the boundary is between/);
  no({ action: 'order', scene: 'film', children: [alpha, beta, gamma] }, /children lists every scene inside film/);
  no({ action: 'order', scene: 'film', children: [alpha, beta, gamma, quiet] }, /in this order already/, 409);
  no({ action: 'order', scene: beta, children: [alpha, gamma] }, new RegExp(`${beta} has 0 scenes inside it: nothing to order`), 409);
  no({ action: 'unnest', scene: beta }, /has no scenes inside it: nothing to unnest/, 409);
  no({ action: 'unnest', scene: alpha }, /pick \(t\d+\) plays in place of the scenes inside it: reverse that pick first/, 409);
  no({ action: 'remove', scene: beta }, /plays 4 s: merge it with a scene beside it instead/, 409);
  no({ action: 'remove', scene: quiet }, new RegExp(`${quiet} holds 1 decision: a scene removed would leave it without a scene`), 409);
  no({ action: 'split', scene: beta, at_s: 1e22 }, /at_s is seconds into/);
  no({ action: 'add', name: 'sc92' }, /"sc92" reads as a scene's id: give the scene a name with words/);
  no({ action: 'add', name: 'SC92-1' }, /reads as a scene's id/);
  no({ action: 'add', name: 'Alpha' }, new RegExp(`${alpha} is named alpha already`), 409);
  no({ action: 'add', name: '???' }, /no letters or digits/);
  no({ action: 'add', name: 'Whole film' }, /names the film itself/);
  no({ action: 'add', name: 'Coda', after: detail }, new RegExp(`${detail} is not inside film`));
  no({ action: 'add', name: 'Coda', class: 'secret' }, /class is "D", or "P"/);
  no({ action: 'rename', scene: beta, name: 'Beta' }, /is named that already/, 409);
  // A scene with a cut has none inside it until it is divided.
  const e = change(s, { action: 'split', scene: beta, at_s: 2 }).id;
  no({ action: 'add', parent: `sc${e}`, name: 'Inside' }, new RegExp(`sc${e} plays its cut: divide it to make scenes inside it, or add the scene beside it \\(parent: "film"\\)`), 409);
  // Four levels down at most.
  let inner = `sc${e}`;
  for (const at of [1, 0.5, 0.25]) inner = `sc${change(s, { action: 'divide', scene: inner, at_s: [at] }).id}`;
  assert.equal(sceneOf(s, inner).depth, 4);
  no({ action: 'divide', scene: inner, at_s: [0.1] }, /4 levels down, as deep as scenes go: split it instead/, 409);
  no({ action: 'nest', scenes: [inner], name: 'Deeper' }, /deeper than 4: unnest some first/, 409);
  // One scene change at a time, and on the film as it is when written.
  const both = s.ownerBegin([{ op: 'scene', project: 'demo', action: 'rename', scene: gamma, name: 'G' }, { op: 'scene', project: 'demo', action: 'rename', scene: quiet, name: 'Q' }]);
  assert.throws(() => s.ownerFinish({ challenge: both.challenge, events: both.events }), refusal(/send one scene change at a time/, 409));
  const late = s.ownerBegin([{ op: 'scene', project: 'demo', action: 'split', scene: gamma, at_s: 2 }]);
  change(s, { action: 'boundary', scenes: [`sc${e}-2`, gamma], at_s: 1 });
  assert.throws(() => s.ownerFinish({ challenge: late.challenge, events: late.events }), refusal(/the film changed since this change was asked for: ask for it again/, 409));
  // One the film moved past so that it would now be refused says so, as a change of the film.
  const length = sceneOf(s, gamma).duration_s;
  const past = s.ownerBegin([{ op: 'scene', project: 'demo', action: 'split', scene: gamma, at_s: length - 0.5 }]);
  change(s, { action: 'boundary', scenes: [`sc${e}-2`, gamma], at_s: sceneOf(s, `sc${e}-2`).duration_s + 1 });
  assert.throws(() => s.ownerFinish({ challenge: past.challenge, events: past.events }), refusal(/the film changed since this change was asked for: at_s is inside .* Ask for it again\./, 409));
  // An agent cannot write one.
  assert.throws(() => s.db.prepare(`INSERT INTO events (time, schema, kind, project, actor, actor_type, derived_from, class, payload, prev, hash)
    VALUES ('t', 1, 'scene', 'demo', 'lane-a', 'agent', '[]', 'D', '{}', '', '')`).run(), /this actor may not write this kind of event/);
  s.close();
});

test('an agent proposes scene changes with a reason; nothing changes until the owner accepts, and one the film moved past is refused with what changed', () => {
  const { s, alpha, beta, gamma, quiet } = changing('scenes-proposals');
  // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
  { const o = s.ownerBegin([{ op: 'setting', project: 'demo', name: 'reasons.before_pick', value: false }]); s.ownerFinish({ challenge: o.challenge, events: o.events }); }
  const other = agentActor('lane-b', { tool: 'test-model' });
  const before = plays(s);
  const sp1 = proposeScene(s, lane, 'demo', { action: 'split', scene: 'beta', at_s: 2, reason: 'two beats in the room' }).id;
  const sp2 = proposeScene(s, other, 'demo', { action: 'order', scene: 'film', children: [gamma, alpha, beta, quiet], reason: 'start late' }).id;
  assert.deepEqual([sp1, sp2].map((id) => /^sp\d+$/.test(id)), [true, true]);
  assert.deepEqual(kids(s).map((n) => n.id), [alpha, beta, gamma, quiet], 'nothing changed');
  // The owner reads them waiting, reasons hidden until answered or looked at; a lane reads its own.
  const read = (reader) => storyOf(s, 'demo', { reader });
  const mine = { owner: false, seen: () => true, shown: () => true, lane: 'lane-a' };
  assert.deepEqual(read(OWNER_READER).proposals.map((p) => [p.id, p.action, p.scene, p.at_s, p.names, p.by.lane, p.status, p.reasons]), [
    [sp1, 'split', beta, 2, ['Beta 1', 'Beta 2'], 'lane-a', 'open', { withheld: HIDDEN }], [sp2, 'order', 'film', undefined, undefined, 'lane-b', 'open', { withheld: HIDDEN }]]);
  assert.deepEqual(read(mine).proposals.map((p) => p.reasons), [{ reason: 'two beats in the room' }, { withheld: HIDDEN }]);
  assert.match(read(OWNER_READER).line, /, and 2 scene changes for an answer\.$/);
  // Another order is an option of the scene's order choice, picked by answering it.
  const order = read(OWNER_READER).film.choices.find((c) => c.id === 'order:film');
  assert.deepEqual(order.options.map((o) => [o.id, o.label, o.order, o.by.owner ?? o.by.lane, o.status]), [
    ['current', 'Current order', [alpha, beta, gamma, quiet], true, 'open'], [sp2, 'Proposed order', [gamma, alpha, beta, quiet], 'lane-b', 'open']]);
  assert.throws(() => owner(s, { op: 'story_pick', project: 'demo', choice: 'order:film', option: sp2 }), refusal(/an order is picked by answering its proposal: \{"op": "scene_answer"/));
  owner(s, { op: 'reveal', project: 'demo', choice: 'order:film' });
  assert.deepEqual(read(OWNER_READER).proposals.map((p) => p.reasons), [{ withheld: HIDDEN }, { reason: 'start late' }], 'a look at the order choice shows its reasons');
  // Accepted, the change is the owner's own, as worked out now.
  const e = owner(s, { op: 'scene_answer', project: 'demo', proposal: sp1, answer: 'accept', text: 'yes, there' }).id;
  assert.deepEqual(kids(s).map((n) => n.id), [alpha, `sc${e}`, `sc${e}-2`, gamma, quiet]);
  assert.deepEqual(plays(s), before);
  assert.deepEqual([s.getSceneProposal(sp1).status, s.getSceneProposal(sp1).answer], ['accepted', e]);
  assert.deepEqual(read({ ...mine, lane: 'lane-b' }).proposals.map((p) => p.id), [sp2], 'answered, it waits no more');
  // The order proposal no longer fits the film: refused, with what changed.
  assert.throws(() => owner(s, { op: 'scene_answer', project: 'demo', proposal: sp2, answer: 'accept' }),
    refusal(new RegExp(`the film changed since ${sp2} was proposed: 1 scene change since \\(split\\); .*${beta} was ended by a split change.*Decline it, or ask lane-b for another`), 409));
  // Said once, in whole sentences: no doubled full stop, no sentence twice, when refused now or as written.
  const once = (fn, id) => {
    let line = null;
    try { fn(); } catch (err) { line = err.problems?.[0]?.fix ?? err.message; }
    assert.ok(line, 'refused');
    assert.ok(!/\.\./.test(line), line);
    assert.equal(line.split(`since ${id} was proposed`).length, 2, line);
    return line;
  };
  once(() => owner(s, { op: 'scene_answer', project: 'demo', proposal: sp2, answer: 'accept' }), sp2);
  const sp9 = proposeScene(s, lane, 'demo', { action: 'rename', scene: quiet, name: 'Hush now', reason: 'softer' }).id;
  const begun = s.ownerBegin([{ op: 'scene_answer', project: 'demo', proposal: sp9, answer: 'accept' }]);
  change(s, { action: 'add', name: 'Hush now' });
  assert.match(once(() => s.ownerFinish({ challenge: begun.challenge, events: begun.events }), sp9), /named hush-now already|is named .*already/);
  owner(s, { op: 'scene_answer', project: 'demo', proposal: sp9, answer: 'decline' });
  owner(s, { op: 'scene_answer', project: 'demo', proposal: sp2, answer: 'decline' });
  assert.equal(s.getSceneProposal(sp2).status, 'declined');
  assert.deepEqual(read(OWNER_READER).proposals, []);
  assert.throws(() => owner(s, { op: 'scene_answer', project: 'demo', proposal: sp2, answer: 'accept' }), refusal(new RegExp(`${sp2} was declined already`), 409));
  // A rename asked for on a name the owner has changed since is refused, not written over it.
  const sp4 = proposeScene(s, lane, 'demo', { action: 'rename', scene: gamma, name: 'Late light', reason: 'warmer' }).id;
  change(s, { action: 'rename', scene: gamma, name: 'Dusk' });
  assert.throws(() => owner(s, { op: 'scene_answer', project: 'demo', proposal: sp4, answer: 'accept' }), refusal(new RegExp(`the film changed since ${sp4} was proposed`), 409));
  assert.equal(s.sceneRow('demo', gamma).name, 'Dusk');
  owner(s, { op: 'scene_answer', project: 'demo', proposal: sp4, answer: 'decline' });
  // A proposal that would be refused as the owner's change is refused as it is proposed.
  assert.throws(() => proposeScene(s, lane, 'demo', { action: 'remove', scene: gamma, reason: 'too long' }), refusal(/plays 7 s: merge it with a scene beside it instead/, 409));
  assert.throws(() => proposeScene(s, lane, 'demo', { action: 'remove', scene: quiet }), refusal(/add reason: why this change/));
  assert.throws(() => proposeScene(s, lane, 'demo', ['x']), refusal(/a scene change is an object/));
  for (const [input, re, status] of [
    [{ proposal: 'p1', answer: 'accept' }, /proposal is a scene proposal's id/],
    [{ proposal: 'sp999999', answer: 'accept' }, /no scene proposal sp999999 in project demo/, 404],
    [{ proposal: sp1, answer: 'maybe' }, /answer is "accept" or "decline"/],
    [{ proposal: sp1, answer: 'accept', text: 7 }, /text is your words on the answer/],
  ]) assert.throws(() => owner(s, { op: 'scene_answer', project: 'demo', ...input }), refusal(re, status), JSON.stringify(input));
  // An agent's change it may not see the name of reads as withheld; the views rebuild alike.
  const sp3 = proposeScene(s, lane, 'demo', { action: 'rename', scene: quiet, name: 'Grandma waits', class: 'P', reason: 'it is her scene' }).id;
  const theirs = read({ ...mine, seen: (_p, c) => c !== 'P' }).proposals.find((p) => p.id === sp3);
  assert.deepEqual([theirs.name, theirs.reasons, theirs.withheld], [undefined, undefined, 'class P: shared with agents only when the owner turns on share.private for this project']);
  const snap = s.snapshot();
  s.rebuild();
  assert.deepEqual(s.snapshot(), snap);
  s.close();
});

test('threads run across scenes, made by the owner or a lane: they span scenes and the scenes inside, follow them through changes, and carry notes', () => {
  const { s, alpha, detail, beta, gamma, quiet } = changing('scenes-threads');
  createThreads({ store: s });
  const other = agentActor('lane-b', { tool: 'test-model' });
  const t1 = owner(s, { op: 'thread', project: 'demo', action: 'add', name: 'Room tone', purpose: 'the room under every cut', spans: [{ scene: 'alpha', line: 'enters low' }, { scene: beta, line: 'swells' }] }).ref;
  const t2 = s.addThread(lane, 'demo', threadChange(s, lane, 'demo', { action: 'add', name: 'Pacing', spans: [{ scene: gamma }] })).id;
  assert.deepEqual([t1, t2].map((id) => /^th\d+$/.test(id)), [true, true]);
  const read = (reader = OWNER_READER) => storyOf(s, 'demo', { reader });
  assert.deepEqual(read().threads.map((t) => [t.id, t.name, t.purpose, t.by.owner ?? t.by.lane, t.spans, t.film]), [
    [t1, 'Room tone', 'the room under every cut', true, [{ scene: alpha, line: 'enters low' }, { scene: beta, line: 'swells' }], [[0, 8.5015]]],
    [t2, 'Pacing', null, 'lane-a', [{ scene: gamma }], [[8.5015, 15.5015]]]]);
  assert.deepEqual([alpha, detail, beta, gamma, quiet].map((id) => sceneOf(s, id).threads), [[t1], [t1], [t1], [t2], []], 'a span covers the scenes inside');
  // A note on a thread is the thread's, not the film's.
  const note = owner(s, { op: 'precedent', project: 'demo', kind: 'note', text: 'never silent', thread: t1 }).ref;
  assert.deepEqual([read().threads[0].notes.map((n) => [n.id, n.text]), read().film.notes], [[[note, 'never silent']], []]);
  assert.equal(s.getPrecedent(note).thread, t1);
  // The film changes under it: the spans read as the scenes the material went to.
  const e = change(s, { action: 'split', scene: beta, at_s: 1 }).id;
  assert.deepEqual(read().threads[0].spans, [{ scene: alpha, line: 'enters low' }, { scene: `sc${e}`, line: 'swells' }, { scene: `sc${e}-2`, line: 'swells' }]);
  assert.deepEqual(read().threads[0].film, [[0, 8.5015]], 'the same stretch of film');
  // Changed by its maker or the owner; another lane changes only its own.
  owner(s, { op: 'thread', project: 'demo', action: 'span', thread: t2, spans: [{ scene: quiet, line: 'a breath' }] });
  s.addThread(lane, 'demo', threadChange(s, lane, 'demo', { action: 'purpose', thread: t2, purpose: 'slow, then quick' }));
  assert.throws(() => threadChange(s, other, 'demo', { action: 'rename', thread: t2, name: 'Mine' }), refusal(new RegExp(`${t2} is lane-a's: a lane changes only the threads it made`), 403));
  assert.throws(() => threadChange(s, lane, 'demo', { action: 'end', thread: t1 }), refusal(new RegExp(`${t1} is the owner's`), 403));
  owner(s, { op: 'thread', project: 'demo', action: 'unspan', thread: t2, scenes: [gamma] });
  owner(s, { op: 'thread', project: 'demo', action: 'rename', thread: t1, name: 'The room' });
  const t2now = read().threads.find((t) => t.id === t2);
  assert.deepEqual([t2now.purpose, t2now.spans, read().threads[0].name], ['slow, then quick', [{ scene: quiet, line: 'a breath' }], 'The room']);
  // A change asked for before the thread ended is refused when it is written.
  const late = s.ownerBegin([{ op: 'thread', project: 'demo', action: 'span', thread: t2, spans: [{ scene: gamma }] }]);
  owner(s, { op: 'thread', project: 'demo', action: 'end', thread: t2 });
  assert.throws(() => s.ownerFinish({ challenge: late.challenge, events: late.events }), refusal(new RegExp(`the film changed since this change was asked for: ${t2} was ended`), 409));
  assert.deepEqual(read().threads.map((t) => t.id), [t1]);
  // Refusals, each with its fix.
  for (const [input, re, status] of [
    [{ action: 'weave' }, /action is one of add, rename, purpose, kind, span, unspan, end/],
    [{ action: 'add' }, /add name/],
    [{ action: 'add', name: 'x', spans: [{ scene: 'Omega' }] }, /no scene named "Omega" in project demo/, 404],
    [{ action: 'add', name: 'x', spans: [{ scene: alpha }, { scene: 'alpha' }] }, /a scene is spanned twice/],
    [{ action: 'add', name: 'x', spans: [{ scene: alpha, line: 'y'.repeat(301) }] }, /line is text of up to 300 characters/],
    [{ action: 'add', name: 'x', class: 'Q' }, /class is "D", or "P"/],
    [{ action: 'rename', thread: 'th999999', name: 'y' }, /no thread th999999 in project demo/, 404],
    [{ action: 'rename', thread: 'x1', name: 'y' }, /thread is a thread's id/],
    [{ action: 'span', thread: t2, spans: [{ scene: alpha }] }, new RegExp(`${t2} was ended`), 409],
    [{ action: 'unspan', thread: t1, scenes: [gamma] }, new RegExp(`${t1} does not span ${gamma}`)],
  ]) assert.throws(() => owner(s, { op: 'thread', project: 'demo', ...input }), refusal(re, status), JSON.stringify(input));
  assert.throws(() => owner(s, { op: 'precedent', project: 'demo', kind: 'note', text: 'x', thread: t1, scene: alpha }), refusal(/a precedent is on a scene or on a thread: give one of them/));
  assert.throws(() => owner(s, { op: 'precedent', project: 'demo', kind: 'note', text: 'x', thread: t2 }), refusal(new RegExp(`${t2} was ended`)));
  assert.throws(() => owner(s, { op: 'precedent', project: 'demo', kind: 'note', text: 'x', thread: 'th1' }), refusal(/thread is a thread of project demo/));
  // A class P thread is withheld from an agent that may not see it, but for where it plays.
  const t3 = owner(s, { op: 'thread', project: 'demo', action: 'add', name: 'Grandma', class: 'P', spans: [{ scene: alpha, line: 'her hands' }] }).ref;
  const agent = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true, lane: 'lane-a' };
  const hidden = read(agent).threads.find((t) => t.id === t3);
  assert.deepEqual([hidden.name, hidden.spans, hidden.film, hidden.withheld], [undefined, [{ scene: alpha }], [[0, 4.5015]], 'class P: shared with agents only when the owner turns on share.private for this project']);
  const snap = s.snapshot();
  s.rebuild();
  assert.deepEqual(s.snapshot(), snap);
  s.close();
});

test('scene role: owner op and scene.role claims, 1 to 3 arbitrary words, owner precedence, class P withholding, rebuild', () => {
  const s = fresh('scene-role');
  createScenePlans({ store: s });
  const other = agentActor('lane-b', { tool: 'test-model' });
  const a1 = `sc${change(s, { action: 'add', name: 'Intro Beat' }).id}`;
  const a2 = `sc${change(s, { action: 'add', name: 'Final Beat' }).id}`;
  const read = (reader = OWNER_READER) => storyOf(s, 'demo', { reader });
  const find = (id, reader = OWNER_READER) => read(reader).film.children.find((x) => x.id === id);
  const agent = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true, lane: 'lane-a' };

  assert.equal(find(a1).role, null);
  // Validation: 1 to 3 words, single line, max 60 chars; no fixed list.
  for (const bad of ['', '   ', 'one\ntwo', 'one two three four', 'a'.repeat(61), 42]) {
    assert.throws(() => change(s, { action: 'role', scene: a1, role: bad }), refusal(/role/), JSON.stringify(bad));
    assert.throws(() => s.propose(lane, 'demo', [{ subject: { scene: a1 }, predicate: 'scene.role', value: bad }]), refusal(/value/), JSON.stringify(bad));
  }
  assert.throws(() => s.propose(lane, 'demo', [{ subject: 'project', predicate: 'scene.role', value: 'hook' }]), refusal(/scene\.role/));

  // Agent proposes scene.role via URI and via object { scene: key }.
  const [c1] = s.propose(lane, 'demo', [{ subject: `cut0://scene/demo/${a1}`, predicate: 'scene.role', value: '  cold   open  ' }]);
  assert.equal(find(a1).role.text, 'cold open');
  assert.equal(find(a1).role.by.lane, 'lane-a');
  assert.equal(typeof find(a1).role.time, 'string');
  const [c2] = s.propose(other, 'demo', [{ subject: { scene: 'final-beat' }, predicate: 'scene.role', value: 'last word' }]);
  assert.equal(find(a2).role.text, 'last word');
  assert.equal(find(a2).role.by.lane, 'lane-b');

  // Owner accepts/edits agent claim: promotes to owner precedence, later agent claim cannot override.
  owner(s, { op: 'verdict', target: c2, verdict: 'edit', value: 'earned payoff' });
  assert.deepEqual(find(a2).role.by, { owner: true });
  assert.equal(find(a2).role.text, 'earned payoff');
  s.propose(lane, 'demo', [{ subject: { scene: a2 }, predicate: 'scene.role', value: 'wrong guess' }]);
  assert.equal(find(a2).role.text, 'earned payoff');
  assert.deepEqual(find(a2).role.by, { owner: true });

  // Owner scene role action overrides agent claim; later agent claim cannot override or clear it.
  change(s, { action: 'role', scene: a1, role: 'bright spark' });
  assert.equal(find(a1).role.text, 'bright spark');
  assert.deepEqual(find(a1).role.by, { owner: true });
  s.propose(other, 'demo', [{ subject: { scene: a1 }, predicate: 'scene.role', value: 'slow intro' }]);
  assert.equal(find(a1).role.text, 'bright spark');

  // Class P role is withheld from agents that cannot read class P, keeping by and time.
  change(s, { action: 'role', scene: a1, role: 'family reveal', class: 'P' });
  assert.equal(find(a1, OWNER_READER).role.text, 'family reveal');
  const hidden = find(a1, agent).role;
  assert.equal(hidden.text, undefined);
  assert.match(hidden.withheld, /^class P:/);
  assert.deepEqual(hidden.by, { owner: true });
  assert.equal(typeof hidden.time, 'string');

  // Owner clears role with null: role becomes null (older agent claims do not resurface).
  change(s, { action: 'role', scene: a1, role: null });
  assert.equal(find(a1).role, null);

  // An un-verdicted agent scene.role claim proposed AFTER an owner role: null clear must NOT override it!
  const [postClear] = s.propose(other, 'demo', [{ subject: { scene: a1 }, predicate: 'scene.role', value: 'sneaky hook' }]);
  assert.equal(find(a1).role, null, 'agent claim after owner clear must not override role: null');

  // Owner can still set a role later by verdicting that claim or by a later owner scene role action.
  owner(s, { op: 'verdict', target: postClear, verdict: 'accept' });
  assert.equal(find(a1).role.text, 'sneaky hook');
  assert.deepEqual(find(a1).role.by, { owner: true });
  change(s, { action: 'role', scene: a1, role: null });
  assert.equal(find(a1).role, null);
  s.propose(lane, 'demo', [{ subject: { scene: a1 }, predicate: 'scene.role', value: 'still blocked' }]);
  assert.equal(find(a1).role, null);
  change(s, { action: 'role', scene: a1, role: 'true open' });
  assert.equal(find(a1).role.text, 'true open');
  assert.deepEqual(find(a1).role.by, { owner: true });

  // Rebuild matches snapshot and story read identically.
  const snap = s.snapshot();
  const beforeRebuild = read();
  s.rebuild();
  assert.deepEqual(s.snapshot(), snap);
  assert.deepEqual(read(), beforeRebuild);
  s.close();
});

test('thread kind: song, clip sound, voice, look on add and kind action, author lock, class P withholding, old-DB upgrade, rebuild', () => {
  const dir = tmpDir('scenes-thread-kind');
  const dbFile = path.join(dir, 'cut0.db');
  const s = openStore(dbFile);
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createScenePlans({ store: s });
  createThreads({ store: s });
  const other = agentActor('lane-b', { tool: 'test-model' });
  const alpha = `sc${change(s, { action: 'add', name: 'Alpha' }).id}`;
  const beta = `sc${change(s, { action: 'add', name: 'Beta' }).id}`;
  const gamma = `sc${change(s, { action: 'add', name: 'Gamma' }).id}`;
  const read = (reader = OWNER_READER) => storyOf(s, 'demo', { reader });
  const agent = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true, lane: 'lane-a' };

  // Owner adds threads with each valid kind and one without kind.
  const tSong = owner(s, { op: 'thread', project: 'demo', action: 'add', name: 'Main theme', kind: 'song', spans: [{ scene: alpha, line: 'enters' }] }).ref;
  const tClip = owner(s, { op: 'thread', project: 'demo', action: 'add', name: 'Plane hum', kind: 'clip sound', spans: [{ scene: beta }] }).ref;
  const tVoice = owner(s, { op: 'thread', project: 'demo', action: 'add', name: 'Car voice', kind: 'voice', spans: [{ scene: gamma }] }).ref;
  const tLook = owner(s, { op: 'thread', project: 'demo', action: 'add', name: 'Tape grain', kind: 'look', spans: [{ scene: alpha }] }).ref;
  const tNone = owner(s, { op: 'thread', project: 'demo', action: 'add', name: 'Unclassified', spans: [{ scene: alpha }] }).ref;
  const tAgent = s.addThread(lane, 'demo', threadChange(s, lane, 'demo', { action: 'add', name: 'Agent song', kind: 'song', spans: [{ scene: beta }] })).id;

  assert.deepEqual(read().threads.map((t) => [t.id, t.kind]), [
    [tSong, 'song'], [tClip, 'clip sound'], [tVoice, 'voice'], [tLook, 'look'], [tNone, null], [tAgent, 'song'],
  ]);

  // Action kind sets and clears kind; agent updates only its own thread; owner updates any.
  owner(s, { op: 'thread', project: 'demo', action: 'kind', thread: tNone, kind: 'voice' });
  assert.equal(read().threads.find((t) => t.id === tNone).kind, 'voice');
  owner(s, { op: 'thread', project: 'demo', action: 'kind', thread: tNone, kind: null });
  assert.equal(read().threads.find((t) => t.id === tNone).kind, null);

  s.addThread(lane, 'demo', threadChange(s, lane, 'demo', { action: 'kind', thread: tAgent, kind: 'clip sound' }));
  assert.equal(read().threads.find((t) => t.id === tAgent).kind, 'clip sound');
  assert.throws(() => threadChange(s, other, 'demo', { action: 'kind', thread: tAgent, kind: 'look' }), refusal(/a lane changes only the threads it made/, 403));
  assert.throws(() => threadChange(s, lane, 'demo', { action: 'kind', thread: tSong, kind: 'look' }), refusal(/the owner's/, 403));
  owner(s, { op: 'thread', project: 'demo', action: 'kind', thread: tAgent, kind: 'look' });
  assert.equal(read().threads.find((t) => t.id === tAgent).kind, 'look');

  // Invalid kinds and missing kind on action: 'kind' are refused 422.
  for (const bad of ['music', 'sfx', 'SOUND', '', 123, true]) {
    assert.throws(() => owner(s, { op: 'thread', project: 'demo', action: 'add', name: 'Bad', kind: bad }), refusal(/kind is one of song, clip sound, voice, look/, 422), JSON.stringify(bad));
    assert.throws(() => owner(s, { op: 'thread', project: 'demo', action: 'kind', thread: tSong, kind: bad }), refusal(/kind is one of song, clip sound, voice, look/, 422), JSON.stringify(bad));
  }
  assert.throws(() => owner(s, { op: 'thread', project: 'demo', action: 'kind', thread: tSong }), refusal(/kind is one of song, clip sound, voice, look/, 422));

  // Class P thread hides kind from agents without share.private, visible to owner.
  const tPriv = owner(s, { op: 'thread', project: 'demo', action: 'add', name: 'Private voice', kind: 'voice', class: 'P', spans: [{ scene: alpha }] }).ref;
  assert.equal(read(OWNER_READER).threads.find((t) => t.id === tPriv).kind, 'voice');
  const hidden = read(agent).threads.find((t) => t.id === tPriv);
  assert.equal(hidden.kind, undefined);
  assert.match(hidden.withheld, /^class P:/);

  // Rebuild and verifyChain.
  const snap = s.snapshot();
  assert.deepEqual(s.rebuildViews().changed, []);
  assert.deepEqual(s.snapshot(), snap);
  assert.equal(s.verifyChain().ok, true);
  s.close();

  // Older DB missing kind column on threads upgrades cleanly on openStore.
  const raw = new DatabaseSync(dbFile);
  raw.exec('DROP TABLE threads');
  raw.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL, name TEXT NOT NULL, purpose TEXT, status TEXT NOT NULL, class TEXT NOT NULL, spans TEXT NOT NULL, changed TEXT NOT NULL)');
  raw.close();
  const reopened = openStore(dbFile);
  assert.equal(reopened.getThread(tSong).kind, 'song');
  assert.equal(reopened.getThread(tAgent).kind, 'look');
  assert.equal(reopened.getThread(tNone).kind, null);
  assert.equal(reopened.verifyChain().ok, true);
  reopened.close();
});

test('scene line: owner action, scene add, scene.line claims, owner clear lock, class P withholding, old-DB upgrade, rebuild', () => {
  const dir = tmpDir('scene-line');
  const dbFile = path.join(dir, 'cut0.db');
  const s = openStore(dbFile);
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createScenePlans({ store: s });
  const other = agentActor('lane-b', { tool: 'test-model' });
  const a1 = `sc${change(s, { action: 'add', name: 'Intro Beat' }).id}`;
  const a2 = `sc${change(s, { action: 'add', name: 'Final Beat', line: 'The last tray comes out of the oven.' }).id}`;
  const read = (reader = OWNER_READER) => storyOf(s, 'demo', { reader });
  const find = (id, reader = OWNER_READER) => read(reader).film.children.find((x) => x.id === id);
  const agent = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true, lane: 'lane-a' };

  assert.equal(find(a1).line, null);
  assert.equal(find(a2).line.text, 'The last tray comes out of the oven.');
  assert.deepEqual(find(a2).line.by, { owner: true });

  // Validation: 1 to 300 chars, single line (control chars / newlines collapsed to spaces, trimmed).
  for (const bad of ['', '   ', '\n\t\r', 'x'.repeat(301), 42, true, {}]) {
    assert.throws(() => change(s, { action: 'line', scene: a1, line: bad }), refusal(/line/), JSON.stringify(bad));
    assert.throws(() => s.propose(lane, 'demo', [{ subject: { scene: a1 }, predicate: 'scene.line', value: bad }]), refusal(/value/), JSON.stringify(bad));
  }
  assert.throws(() => s.propose(lane, 'demo', [{ subject: 'project', predicate: 'scene.line', value: 'Why here' }]), refusal(/scene\.line/));

  // Newlines and tabs collapse cleanly to single spaces.
  const [c1] = s.propose(lane, 'demo', [{ subject: `cut0://scene/demo/${a1}`, predicate: 'scene.line', value: '  The oven\n\tis   lit  ' }]);
  assert.equal(find(a1).line.text, 'The oven is lit');
  assert.equal(find(a1).line.by.lane, 'lane-a');

  // Newer agent claim updates proposed line; owner edit verdict takes precedence.
  const [c2] = s.propose(other, 'demo', [{ subject: { scene: 'intro-beat' }, predicate: 'scene.line', value: 'The flour goes up in the light.' }]);
  assert.equal(find(a1).line.text, 'The flour goes up in the light.');
  assert.equal(find(a1).line.by.lane, 'lane-b');
  owner(s, { op: 'verdict', target: c1, verdict: 'edit', value: 'Owner edited why line.' });
  assert.equal(find(a1).line.text, 'Owner edited why line.');
  assert.deepEqual(find(a1).line.by, { owner: true });
  // Edit verdict also validates 1..300 chars.
  assert.throws(() => owner(s, { op: 'verdict', target: c2, verdict: 'edit', value: 'a'.repeat(301) }), refusal(/value/));

  // Owner scene action 'line' takes precedence over later agent claims.
  change(s, { action: 'line', scene: a1, line: 'Sets the whole tone before the band enters.' });
  assert.equal(find(a1).line.text, 'Sets the whole tone before the band enters.');
  assert.deepEqual(find(a1).line.by, { owner: true });
  s.propose(other, 'demo', [{ subject: { scene: a1 }, predicate: 'scene.line', value: 'Agent tries after owner' }]);
  assert.equal(find(a1).line.text, 'Sets the whole tone before the band enters.');

  // Class P line is withheld from agents without share.private, visible to owner.
  change(s, { action: 'line', scene: a1, line: 'Private beat note about a person.', class: 'P' });
  assert.equal(find(a1, OWNER_READER).line.text, 'Private beat note about a person.');
  const hidden = find(a1, agent).line;
  assert.equal(hidden.text, undefined);
  assert.match(hidden.withheld, /^class P:/);
  assert.deepEqual(hidden.by, { owner: true });
  assert.equal(typeof hidden.time, 'string');

  // Owner clears line with null: authoritative over both earlier AND later un-verdicted agent claims!
  change(s, { action: 'line', scene: a1, line: null });
  assert.equal(find(a1).line, null);
  const [postClear] = s.propose(other, 'demo', [{ subject: { scene: a1 }, predicate: 'scene.line', value: 'Should not override clear' }]);
  assert.equal(find(a1).line, null, 'agent claim after owner clear must not override line: null');
  // Owner can still set line later by verdicting that claim or by a later owner scene line action.
  owner(s, { op: 'verdict', target: postClear, verdict: 'accept' });
  assert.equal(find(a1).line.text, 'Should not override clear');
  assert.deepEqual(find(a1).line.by, { owner: true });
  change(s, { action: 'line', scene: a1, line: 'Restored owner line.' });
  assert.equal(find(a1).line.text, 'Restored owner line.');

  // Rebuild and verifyChain.
  const snap = s.snapshot();
  assert.deepEqual(s.rebuildViews().changed, []);
  assert.deepEqual(s.snapshot(), snap);
  assert.equal(s.verifyChain().ok, true);
  s.close();

  // Older DB missing line column on scenes upgrades cleanly on openStore.
  const raw = new DatabaseSync(dbFile);
  raw.exec('DROP TABLE scenes');
  raw.exec("CREATE TABLE scenes (project TEXT NOT NULL, id TEXT NOT NULL, event INTEGER NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL, parent TEXT, position INTEGER, name TEXT NOT NULL, key TEXT NOT NULL, name_key TEXT NOT NULL, class TEXT NOT NULL, status TEXT NOT NULL, cut TEXT, made TEXT NOT NULL, ended TEXT, carried TEXT NOT NULL DEFAULT '[]', came_from TEXT NOT NULL DEFAULT '[]', role TEXT, role_class TEXT, role_by TEXT, role_time TEXT, role_event INTEGER, PRIMARY KEY (project, id))");
  raw.close();
  const reopened = openStore(dbFile);
  assert.equal(reopened.sceneRow('demo', a1).line, 'Restored owner line.');
  assert.equal(reopened.sceneRow('demo', a2).line, 'The last tray comes out of the oven.');
  assert.equal(reopened.verifyChain().ok, true);
  reopened.close();
});

test('splitting a scene keeps agents\' versions readable in earlier on both whole-film and child-scene reads', () => {
  const s = fresh('split-versions');
  createScenePlans({ store: s });
  createStory({ store: s });
  const change = (body) => owner(s, { op: 'scene', project: 'demo', ...body });
  // Scene S with two solo versions (one picked), a decision, and an owner note; plus an unrelated scene U.
  const b1 = branch(s, 'Harbor', 'steady', 0, 12);
  const b2 = branch(s, 'Harbor', 'tighter', 2, 10);
  const S = s.getBranch(b1).scene;
  const d1 = s.addDecision(lane, 'demo', { choice: 'harbor.open', scene: S, question: 'Which open?', options: [{ id: 'A', label: 'a', media: [{ asset: ID, in: 0, out: 6 }] }, { id: 'B', label: 'b', media: [{ asset: ID, in: 4, out: 10 }] }] }).id;
  s.addPrecedent(OWNER, 'demo', { kind: 'note', scene: S, text: 'hold the boat sound' });
  owner(s, { op: 'story_pick', project: 'demo', choice: `versions:${S}`, option: b1 });
  // Unrelated scene U also gets split so we prove child-scene reads only carry their own ended ancestors.
  const bu1 = branch(s, 'Other', 'other-v1', 12, 18);
  const U = s.getBranch(bu1).scene;
  const bu2 = branch(s, U, 'other-v2', 13, 19);
  owner(s, { op: 'precedent', project: 'demo', kind: 'pick', branches: [bu1, bu2], pick: bu1 });
  change({ action: 'split', scene: U, at_s: 3, names: ['Other A', 'Other B'] });

  // Owner splits S into [S1, S2], then splits S1 into [S1a, S1b].
  change({ action: 'split', scene: S, at_s: 6, names: ['Harbor Early', 'Harbor Late'] });
  const S1 = s.sceneFor('demo', 'harbor-early').id;
  const S2 = s.sceneFor('demo', 'harbor-late').id;
  change({ action: 'split', scene: S1, at_s: 3, names: ['Harbor Arrival', 'Harbor Dock'] });
  const S1a = s.sceneFor('demo', 'harbor-arrival').id;
  const S1b = s.sceneFor('demo', 'harbor-dock').id;

  // Whole-film read: S is in earlier with BOTH its decision and its versions choice, never crashes.
  const whole = storyOf(s, 'demo', { reader: OWNER_READER });
  const earlierS = whole.earlier.find((e) => e.id === S);
  assert.ok(earlierS, 'ended scene S is in whole-film earlier');
  assert.deepEqual(earlierS.ended.into, [S1, S2]);
  assert.deepEqual(earlierS.choices.map((c) => c.id).sort(), [d1, `versions:${S}`].sort());
  assert.deepEqual(earlierS.choices.find((c) => c.id === `versions:${S}`).options.map((o) => o.id), [b1, b2]);

  // Single-scene read of chained split child S1a: earlier includes BOTH S and S1, NOT unrelated U!
  const readS1a = storyOf(s, 'demo', { scene: S1a, reader: OWNER_READER });
  assert.deepEqual(readS1a.earlier.map((e) => e.id).sort(), [S, S1].sort(), 'child-scene read preserves ended ancestors S and S1');
  const fromS = readS1a.earlier.find((e) => e.id === S);
  assert.deepEqual(fromS.choices.map((c) => c.id).sort(), [d1, `versions:${S}`].sort(), 'agents\' versions on S remain visible when reading split child S1a');
  assert.ok(readS1a.film.notes.some((n) => n.text === 'hold the boat sound' && n.from === S));

  // Single-scene read of S2: earlier includes S (with its versions) and NOT S1 or U.
  const readS2 = storyOf(s, 'demo', { scene: S2, reader: OWNER_READER });
  assert.deepEqual(readS2.earlier.map((e) => e.id), [S]);
  assert.deepEqual(readS2.earlier[0].choices.map((c) => c.id).sort(), [d1, `versions:${S}`].sort());

  // Picking a choice from ended scene S refuses cleanly with 409 naming where its material went.
  assert.throws(() => owner(s, { op: 'story_pick', project: 'demo', choice: d1, option: 'A' }), refusal(new RegExp(`${S}.*split.*${S1}, ${S2}`), 409));
  // Split children play the exact carried ranges of b1 cleanly (3s + 3s + 6s = 12s).
  assert.equal(readS1a.film.duration_s, 3);
  assert.equal(storyOf(s, 'demo', { scene: S1b, reader: OWNER_READER }).film.duration_s, 3);
  assert.equal(readS2.film.duration_s, 6);
  s.close();
});
