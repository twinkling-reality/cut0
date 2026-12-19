// Where each technique stands in a film (src/technique-places.mjs), as the Techniques view reads it: in the
// versions the film plays now and in its others, as cut0 finds them, as the agent that made a version names
// them on its shots, and what the camera does in what a shot plays. Every clip, version and word is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, boardGet, ownerPost, mint, tmpDir, request, bearer } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { techniquePlaces } from '../src/technique-places.mjs';

const P = 'pier';
const clip = (k) => `a00000000000098${k}`.padEnd(17, '0').slice(0, 17);
const C = { boat: clip('10'), gull: clip('20'), net: clip('30'), lamp: clip('40'), rope: clip('50') };
let d;
let work;

const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text}`); return r.json; };
const owned = async (what, body) => ok(await ownerPost(d, what, { project: P, ...body }), 201);
const places = async () => ok(await boardGet(d, `/api/board/techniques?project=${P}`));
const nameOf = (id) => Object.entries(C).find(([, x]) => x === id)?.[0] ?? id;
// Short: technique, then each place as [version's label, shot, clip].
const told = (list) => Object.fromEntries(list.map((t) => [t.concept, t.places.map((p) => [p.label, p.shot, nameOf(p.clip)])]));
const see = (name, asset, value) => d.store.observe(d.store.startRun(extractorActor(name.split('.')[0], 'made up', 'test'), P, { asset }), [{ name, about: { asset }, value }]);
const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
const cut = (...list) => { let at = 0; return list.map(([name, from, to, more], i) => { const rec = [at, at + Math.round((to - from) * 25)]; at = rec[1]; return { num: String(i + 1), rec, media: `${name}.mov`, in: from, out: to, what: `${name} what`, ...more }; }); };
const save = async (name, shots, more = {}) => { fs.writeFileSync(path.join(work, `${name}.json`), JSON.stringify({ fps: 25, ...more, shots })); await look(); return d.workFolders.status().versions.find((v) => v.file === `${name}.json`).branch; };
const sceneOf = (b) => d.store.getBranch(b).scene;

before(async () => {
  const data = tmpDir('places-data');
  work = path.join(tmpDir('places-work'), 'versions');
  fs.mkdirSync(work);
  d = await startTestDaemon('places', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(data, 'data'), keyDir: path.join(data, 'keys'), claudeProjects: tmpDir('places-claude') });
  d.store.createProject(DAEMON, { id: P, title: 'A morning at the pier' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const [name, id] of Object.entries(C)) d.store.recordAsset(probe, P, { id, path: `/made/${name}.mov`, type: 'video', probe: { duration: 60, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac', sound: { rate: 48000, channels: 2 } } });
  // The boat and the gull were filmed from a tripod; before the lamp the camera turns for its first ten seconds.
  for (const id of [C.boat, C.gull]) see('vision.frames', id, { frames: Array.from({ length: 60 }, (_, i) => ({ t: i + 0.5, moves: [0.002, 0], grow: 0, change: 0.1 })) });
  see('vision.frames', C.lamp, { frames: Array.from({ length: 60 }, (_, i) => ({ t: i + 0.5, moves: [i < 10 ? 0.2 : 0.002, 0], grow: 0, change: 0.1 })) });
  // Once, for a single look, something moves in front of the net: that is not the camera.
  see('vision.frames', C.net, { frames: Array.from({ length: 60 }, (_, i) => ({ t: i + 0.5, moves: [0.002, 0], grow: i === 1 ? -0.4 : 0, change: 0.1 })) });
  await owned('work_folder', { folder: work, on: true });
});
after(async () => { await d?.stop(); });

test('with no version there is nothing to show, and it says so in a sentence', async () => {
  const r = await places();
  assert.deepEqual([r.film, r.other, r.versions], [[], [], 0]);
  assert.equal(r.line, '0 techniques in the film, 0 techniques in its other versions.');
});

let one;
let two;
test('the film is the newest version while none is picked; the others give what it has not', async () => {
  // Both leave out the same seven seconds of the boat; the first one's sound comes in early, the second one
  // runs two shots into each other, and its agent names what it did.
  one = await save('opening-v1', cut(['boat', 0, 2], ['boat', 9, 12], ['net', 0, 2, { sound_out: 1.5 }], ['gull', 4, 6, { sound_in: 3.5 }]));
  two = await save('opening-v2', cut(['boat', 0, 2], ['boat', 9, 12, { join: 'jump cut' }], ['net', 0, 2, { trans_out: { kind: 'dissolve', frames: 12 } }], ['lamp', 2, 5, { method: 'Match cut on the round shape', join: 'hard cut' }]));
  const r = await places();
  const [a, b] = [one, two].map((id) => d.store.getBranch(id).label);
  assert.deepEqual(told(r.film), { 'jump-cut': [[b, 2, 'boat']], dissolve: [[b, 4, 'lamp']], 'match-cut': [[b, 4, 'lamp']], 'pan-tilt': [[b, 4, 'lamp']] });
  assert.deepEqual(told(r.other), { 'j-cut': [[a, 4, 'gull']] }, 'the jump cut both have is the film\'s');
  assert.equal(r.versions, 2);
  assert.equal(r.line, '4 techniques in the film, 1 technique in its other versions.');
  for (const t of [...r.film, ...r.other]) assert.equal(t.count, t.places.length);
});

test('a place says where it stands, what was measured there, and from where to play it', async () => {
  const r = await places();
  const of = (list, id) => list.find((t) => t.concept === id).places[0];
  const dissolve = of(r.film, 'dissolve');
  assert.deepEqual([dissolve.version, dissolve.scene, dissolve.in_s, dissolve.out_s, dissolve.measured], [two, sceneOf(two), 2, 5, true]);
  assert.match(dissolve.part, /^opening$/i);
  assert.equal(dissolve.line, 'The two shots run into each other over 12 frames.');
  assert.deepEqual([dissolve.from_s, dissolve.to_s], [7, 10]);
  const early = of(r.other, 'j-cut');
  assert.match(early.line, /^The sound comes in 1[23] frames before the picture\.$/);
  assert.ok(early.play_from_s < early.from_s, 'from before its picture, so that its sound is heard coming in');
  // What cut0 did not find itself is in the words of the agent, and said to be.
  const match = of(r.film, 'match-cut');
  assert.deepEqual([match.said, match.measured, 'line' in match], ['Match cut on the round shape', false, false]);
  // What cut0 finds where the agent says so too stands once, as measured.
  const jump = of(r.film, 'jump-cut');
  assert.deepEqual([jump.measured, 'said' in jump], [true, false]);
  // The camera turns all the time this shot plays, and not where nothing turns.
  assert.deepEqual([of(r.film, 'pan-tilt').measured, of(r.film, 'pan-tilt').line], [true, 'The camera turns to the right for 3 s.']);
  // A plain cut is no technique to learn from.
  assert.equal([...r.film, ...r.other].some((t) => t.concept === 'hard-cut'), false);
});

test('of a clip he holds back nothing that was seen in it, and all of it again when it is let go', async () => {
  const was = told((await places()).film);
  await owned('hold', { asset: C.lamp, hold: true });
  const r = told((await places()).film);
  assert.equal('pan-tilt' in r, false, 'what the camera does in it');
  assert.deepEqual(r, Object.fromEntries(Object.entries(was).filter(([k]) => k !== 'pan-tilt')), 'how the version is cut, and what its agent said of that, stays');
  await owned('release', { asset: C.lamp });
  assert.deepEqual(told((await places()).film), was);
});

test('a version picked is the film, and the one before it gives what it has more', async () => {
  await owned('precedent', { kind: 'pick', scene: sceneOf(one), branches: [one, two], pick: one, text: 'this one' });
  const r = await places();
  const [a, b] = [one, two].map((id) => d.store.getBranch(id).label);
  assert.deepEqual(told(r.film), { 'j-cut': [[a, 4, 'gull']], 'jump-cut': [[a, 2, 'boat']] });
  assert.deepEqual(told(r.other), { dissolve: [[b, 4, 'lamp']], 'match-cut': [[b, 4, 'lamp']], 'pan-tilt': [[b, 4, 'lamp']] });
});

test('a picked version whose file goes on: the film has what was picked, the others what the file says now', async () => {
  await save('opening-v1', cut(['boat', 0, 2], ['boat', 9, 12], ['net', 0, 2], ['rope', 4, 6, { method: 'smash cut' }]));
  const r = await places();
  assert.deepEqual(Object.keys(told(r.film)), ['j-cut', 'jump-cut']);
  const now = r.other.find((t) => t.concept === 'smash-cut').places[0];
  assert.deepEqual([now.version, nameOf(now.clip), !!now.changed_since], [one, 'rope', true]);
  assert.equal(r.film.find((t) => t.concept === 'j-cut').places[0].as_picked, true);
});

test('a second part, each shot told by its number in its own part; a technique in both parts has two places', async () => {
  const sea = await save('sea-v1', cut(['rope', 0, 2], ['gull', 0, 2], ['gull', 9, 12]));
  const r = await places();
  const jump = r.film.find((t) => t.concept === 'jump-cut');
  assert.deepEqual(jump.places.map((p) => [p.version, p.shot]), [[one, 2], [sea, 3]]);
  assert.equal(jump.count, 2);
});

test('read while cut0 does other things, and once for as long as nothing changes', async () => {
  const [a, b] = await Promise.all([techniquePlaces(d.store, P, { followed: d.workFolders }), techniquePlaces(d.store, P, { followed: d.workFolders })]);
  assert.equal(a, b);
  assert.equal(await techniquePlaces(d.store, P, { followed: d.workFolders }), a);
  await owned('scene', { action: 'add', name: 'Market' });
  assert.notEqual(await techniquePlaces(d.store, P, { followed: d.workFolders }), a);
});

test('it is for the owner: no agent reads it, and a field it does not know is refused', async () => {
  const token = await mint(d, 'lane-maker', ['read', 'propose']);
  assert.ok([401, 403].includes((await request(`${d.api}/api/board/techniques?project=${P}`, { headers: bearer(token) })).status));
  assert.equal((await boardGet(d, `/api/board/techniques?project=${P}&limit=3`)).status, 422);
});
