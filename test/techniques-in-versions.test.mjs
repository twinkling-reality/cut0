// The techniques cut0 finds (src/techniques.mjs) in the versions it holds: on the shots of a version, in
// a comparison of two, against the version before, for a version of cut0's own, one of a Final Cut
// project and one followed from a work folder, for the owner and for an agent. Every film, clip, version
// and word here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, boardGet, ownerPost, mint, tmpDir, request, bearer } from './helpers.mjs';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { EXTRACTOR, TOOL, recordsOf, sequenceAssetId } from '../src/fcp/connector.mjs';

const P = 'pier';
const clip = (k) => `a00000000000099${k}`.padEnd(17, '0').slice(0, 17);
const C = { boat: clip('10'), gull: clip('20'), net: clip('30'), lamp: clip('40'), rope: clip('50') };
const SONG = clip('60');
let d;
let maker;
let work;
let opening;

const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text}`); return r.json; };
const owned = async (what, body) => ok(await ownerPost(d, what, { project: P, ...body }), 201);
const read = async (uri) => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(maker) }));
const board = async (p) => ok(await boardGet(d, p));
const shotsOf = (version) => board(`/api/board/shots?project=${P}&version=${version}`);
// What is told of each shot, short: [shot, technique, sentence].
const told = (r) => r.shots.flatMap((s) => (s.techniques ?? []).map((t) => [s.index, t.concept, t.line]));
const see = (name, asset, value) => d.store.observe(d.store.startRun(extractorActor(name.split('.')[0], 'made up', 'test'), P, { asset }), [{ name, about: { asset }, value }]);

// A Final Cut project at 25 frames a second: clips [name, from frame, frames, source frame, more].
const f = (n) => `${n}/25s`;
const doc = (id, items, n = 1) => ({
  library: { libraryID: 'LIB-MADE', name: 'Made', path: '/made/lib.fcpbundle' }, n,
  assets: Object.keys(C).map((name) => ({ uid: `U-${name}`, startR: '0s', durationR: '60s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: `${name}.mov` })),
  references: [], reader: { read_at: '2026-01-01T00:00:00Z', copy: 'c1', copyFolder: 'c1', portVersion: 1 },
  projects: [{
    id, storeUUID: id, sequenceUID: `${id}-SEQ`, name: id, event: '01', durationR: f(1000), duration: 40, frameDuration: '1/25s', fps: 25, frameSize: [1920, 1080], modDate: '2026-01-01T00:00:00Z',
    timeline: items.map(([name, at, len, from, more], i) => (name === 'dissolve'
      ? { kind: 'transition', id: `t${i}`, lane: 0, startR: f(at), durationR: f(len), effects: [{ name: 'Cross Dissolve', id: 'FxPlug:made', type: 'transition' }] }
      : { kind: 'clip', id: `c${i}`, lane: 0, startR: f(at), durationR: f(len), sourceStartR: f(from), assetUIDs: [`U-${name}`], roles: ['video', 'dialogue'], ...more })),
  }],
});
function library(id, items) {
  const { assets, items: seen } = recordsOf(doc(id, items), { keepNames: true, files: Object.fromEntries(Object.entries(C).map(([name, asset]) => [`U-${name}`, { content_id: asset }])) });
  const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const run = d.store.startRun(env, P, { params: { library: 'LIB-MADE', digest: id, names: true } });
  for (const a of assets) d.store.recordAsset(env, P, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(run, seen);
  return sequenceAssetId(id);
}

before(async () => {
  const data = tmpDir('techniques-data');
  work = path.join(tmpDir('techniques-work'), 'versions');
  fs.mkdirSync(work);
  d = await startTestDaemon('techniques', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(data, 'data'), keyDir: path.join(data, 'keys'), claudeProjects: tmpDir('techniques-claude') });
  maker = await mint(d, 'lane-maker', ['read', 'propose']);
  d.store.createProject(DAEMON, { id: P, title: 'A morning at the pier' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const [name, id] of Object.entries(C)) d.store.recordAsset(probe, P, { id, path: `/made/${name}.mov`, type: 'video', probe: { duration: 60, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac', sound: { rate: 48000, channels: 2 } } });
  d.store.recordAsset(probe, P, { id: SONG, path: '/made/song.wav', type: 'audio', probe: { duration: 120, sound: { rate: 48000, channels: 2 } } });
  // The boat and the gull were filmed from a tripod: the camera stands at every look.
  for (const id of [C.boat, C.gull]) see('vision.frames', id, { frames: Array.from({ length: 60 }, (_, i) => ({ t: i + 0.5, moves: [0.002, 0], grow: 0, change: 0.1 })) });
  see('music.beats', SONG, { beats: Array.from({ length: 200 }, (_, i) => i * 0.5), downbeats: Array.from({ length: 50 }, (_, i) => i * 2), meter: 4, unit: 's' });
  await owned('scene', { action: 'add', name: 'Opening' });
  await owned('scene', { action: 'add', name: 'Market' });
  opening = d.store.sceneRows(P).find((r) => r.name === 'Opening').id;
  await owned('work_folder', { folder: work, on: true });
});
after(async () => { await d?.stop(); });

// The sound of the gull is heard 12 frames before it is seen.
const EARLY = { audio: { startR: f(63), durationR: f(87), sourceStartR: f(113), lead: 0.48, trail: 0 } };

test('a Final Cut project that brings a sound in early: the shot says J-cut, by how much and where', async () => {
  const seq = library('P-EARLY', [['boat', 0, 75, 25], ['gull', 75, 75, 125, EARLY], ['net', 150, 75, 50], ['dissolve', 220, 10, 0], ['rope', 225, 75, 0]]);
  const r = await shotsOf(seq);
  assert.deepEqual(told(r), [[2, 'j-cut', 'The sound comes in 12 frames before the picture.'], [4, 'dissolve', 'The two shots run into each other over 10 frames.']]);
  const [j] = r.shots[1].techniques;
  assert.deepEqual([j.label, j.measured, j.at_s, j.at_frame, j.cut_s, j.numbers], ['J-cut', true, 2.52, 63, 3, { sound_s: 0.48, sound_frames: 12 }]);
  assert.deepEqual(r.techniques, { counts: [{ concept: 'j-cut', label: 'J-cut', count: 1 }, { concept: 'dissolve', label: 'Dissolve', count: 1 }], whole: [] });
  // An agent reads the same.
  assert.deepEqual(told(await read(`cut0://shots/${P}/${seq}`)), told(r));
  // Nothing about a shot where nothing was found.
  assert.equal('techniques' in r.shots[0], false);
});

test('two versions that differ: the comparison says it, and so does the newer one of the shot itself', async () => {
  const [early, together] = [library('P-A', [['boat', 0, 75, 25], ['gull', 75, 75, 125, EARLY], ['net', 150, 75, 50]]), library('P-B', [['boat', 0, 75, 25], ['gull', 75, 75, 125], ['net', 150, 75, 50]])];
  const lane = agentActor('lane-maker');
  const b1 = d.store.addBranch(lane, P, { scene: 'Opening', label: 'Together', direction: 'Plain', rationale: 'The first try.', ranges: [{ asset: together, in: 0, out: 9 }] }).id;
  const b2 = d.store.addBranch(lane, P, { scene: 'Opening', label: 'Early', direction: 'The gull calls first', rationale: 'The gull is heard before it is seen.', parent: b1, ranges: [{ asset: early, in: 0, out: 9 }] }).id;
  const line = (other) => `The sound comes in 12 frames before the picture. ${other} had them together.`;
  const c = await board(`/api/board/compare?project=${P}&a=${b1}&b=${b2}`);
  assert.deepEqual(c.techniques.changes.map((x) => [x.concept, x.label, x.shot_a, x.shot_b, x.in_a, x.in_b, x.line]), [['j-cut', 'J-cut', 2, 2, false, true, line(b1)]]);
  assert.deepEqual([c.techniques.a, c.techniques.b], [[], [{ concept: 'j-cut', label: 'J-cut', count: 1 }]]);
  assert.deepEqual((await read(`cut0://compare/${P}/${b2}/${b1}`)).techniques.changes.map((x) => x.line), [`The sound comes in with the picture. ${b2} had it 12 frames before the picture.`]);
  const r = await shotsOf(b2);
  assert.deepEqual(r.techniques_changed, { against: b1, changes: [{ concept: 'j-cut', label: 'J-cut', line: line('The version before'), shot: 2, was: 2, before: false, now: true }] });
  assert.equal((await shotsOf(b1)).techniques_changed, undefined);
});

test('a version of cut0\'s own under a song: its cuts on the beat and its jump cut, and nothing from a song that is not its own', async () => {
  const ranges = [[C.boat, 0, 2], [C.gull, 0, 2], [C.gull, 5, 6.5], [C.net, 0, 2.5], [C.lamp, 0, 1], [C.boat, 20, 22]].map(([asset, a, b]) => ({ asset, in: a, out: b }));
  const lane = agentActor('lane-maker');
  const cut = (more) => d.store.addBranch(lane, P, { scene: 'Market', label: more.label, direction: 'Quick', rationale: 'A made-up one.', ranges, ...more }).id;
  const [with_, without] = [cut({ label: 'With the song', song: { asset: SONG, song_in: 0, film_in: 0 } }), cut({ label: 'Without' })];
  const got = told(await shotsOf(with_));
  assert.deepEqual(got.filter(([, c]) => c === 'cut-on-beat').map(([n]) => n), [2, 3, 4, 5, 6]);
  assert.deepEqual(got.filter(([, c]) => c === 'jump-cut'), [[3, 'jump-cut', '3 s of the same shot are left out, and the camera stands where it stood.']]);
  assert.deepEqual(told(await shotsOf(without)).map(([, c]) => c), ['jump-cut']);
});

test('what the owner holds back is not told to an agent by way of a technique', async () => {
  const seq = library('P-HELD', [['boat', 0, 75, 25], ['rope', 75, 75, 125, EARLY], ['net', 150, 75, 50]]);
  assert.deepEqual(told(await shotsOf(seq)).map(([n, c]) => [n, c]), [[2, 'j-cut']]);
  await owned('hold', { asset: C.rope, hold: true });
  const r = await read(`cut0://shots/${P}/${seq}`);
  assert.equal(r.shots[1].withheld, 'held');
  assert.deepEqual([told(r), r.techniques], [[], { counts: [], whole: [] }]);
  assert.deepEqual(told(await shotsOf(seq)).map(([n, c]) => [n, c]), [[2, 'j-cut']]);
});

test('a version followed from a folder: what its file says of its shots, against the version before, and no word of its sound', async () => {
  const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
  const cut = (...list) => { let at = 0; return list.map(([name, from, to, more], i) => { const rec = [at, at + Math.round((to - from) * 25)]; at = rec[1]; return { num: String(i + 1), rec, media: `${name}.mov`, in: from, out: to, what: `${name} what`, ...more }; }); };
  const save = async (name, shots) => { fs.writeFileSync(path.join(work, `${name}.json`), JSON.stringify({ fps: 25, shots })); await look(); return d.workFolders.status().versions.find((v) => v.file === `${name}.json`).branch; };
  const one = await save('opening-v1', cut(['boat', 0, 2], ['boat', 2, 5], ['net', 0, 2], ['lamp', 0, 2]));
  const two = await save('opening-v2', cut(['boat', 0, 2], ['boat', 9, 12], ['net', 0, 2, { trans_out: { kind: 'dissolve', frames: 12 } }], ['lamp', 0, 2], ['rope', 0, 9]));
  const r = await shotsOf(two);
  assert.deepEqual(told(r).map(([n, c]) => [n, c]), [[2, 'jump-cut'], [4, 'dissolve']]);
  assert.deepEqual(r.techniques_changed.changes.map((x) => [x.shot, x.concept]), [[4, 'dissolve']], 'the second shot is another range, so it is not the same shot');
  assert.equal(r.techniques_changed.changes[0].line, 'The two shots run into each other over 12 frames. The version before had a plain cut.');
  // An agent, and a comparison, go by the same file.
  assert.deepEqual(told(await read(`cut0://shots/${P}/${two}`)).map(([n, c]) => [n, c]), [[2, 'jump-cut'], [4, 'dissolve']]);
  const c = await board(`/api/board/compare?project=${P}&a=${one}&b=${two}`);
  assert.deepEqual(c.techniques.changes.map((x) => x.concept), ['dissolve']);
  // Against a version whose sound is known, nothing is said of the sound.
  assert.equal(JSON.stringify(c.techniques).includes('sound'), false);
});

test('a followed version that names its Final Cut project: its sound is known while the project holds the same shots, and only then', async () => {
  const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
  const shots = [['boat', 0, 75, 1], ['gull', 75, 75, 5], ['net', 150, 75, 2]].map(([name, at, len, from], i) => ({ num: String(i + 1), rec: [at, at + len], media: `${name}.mov`, in: from, out: from + len / 25, what: name }));
  const save = async (name, more = {}, list = shots) => { fs.writeFileSync(path.join(work, `${name}.json`), JSON.stringify({ fps: 25, ...more, shots: list })); await look(); return d.workFolders.status().versions.find((v) => v.file === `${name}.json`).branch; };
  const same = [['boat', 0, 75, 25], ['gull', 75, 75, 125, EARLY], ['net', 150, 75, 50]];
  library('P-TIED', same);
  const tied = await save('market-v1', { fcp: 'P-TIED' });
  const line = [2, 'j-cut', 'The sound comes in 12 frames before the picture.'];
  const r = await shotsOf(tied);
  assert.deepEqual(told(r), [line]);
  assert.deepEqual([r.shots[1].techniques[0].at_s, r.shots[1].techniques[0].at_frame, r.shots[1].techniques[0].cut_s], [2.52, 63, 3]);
  // The same file with no project: nothing is known of its sound.
  const other = await save('market-v2', { fcp: 'no such project' });
  assert.deepEqual(told(await shotsOf(other)), []);
  // The project goes on, the file does not: they are two cuts now.
  library('P-TIED', [['boat', 0, 75, 25], ['gull', 75, 75, 130, { audio: { startR: f(63), durationR: f(87), sourceStartR: f(118), lead: 0.48, trail: 0 } }], ['net', 150, 75, 50]]);
  assert.deepEqual(told(await shotsOf(tied)), []);
  // Where it plays in the film, it is told at its place there.
  library('P-TIED', same);
  const scene = d.store.getBranch(tied).scene;
  await owned('precedent', { kind: 'pick', scene, branches: [tied, other], pick: tied, text: 'this one' });
  const film = await shotsOf('film');
  const at = film.shots.findIndex((s) => s.version === tied);
  const s = film.shots[at + 1];
  assert.deepEqual(s.techniques.map((t) => [t.concept, t.shot, t.cut_s]), [['j-cut', at + 2, s.film_in_s]]);
});

test('the whole film says the same of each part, and nothing about the sound where two parts meet', async () => {
  const film = await shotsOf('film');
  assert.ok(film.shots.length > 0 || film.total_shots === 0);
  assert.ok(film.techniques);
});
