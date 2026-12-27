// Work folders: a folder the owner switches on is followed read only, and a version file an agent
// saves there, with the movie beside it, becomes a version of its part with no call from the agent.
// Every folder, file, clip and movie here is made up, in temp folders. Every port is the Mac's own free one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { Writable } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, startTestDaemon, makeMedia, request, board, boardGet, ownerPost, bearer, forged, tool, mint, waitFor, ROOT } from './helpers.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { contentId } from '../src/media.mjs';
import { recordsOf, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { HIDDEN } from '../src/reasons.mjs';
import { readTime } from '../src/records.mjs';
import { readVersion, walk, nameKey, safeText, rateOf } from '../src/work-folders/version-file.mjs';
import { validateWorkFolder, realFolder, readSwitches, SOURCE, NO_PLACE } from '../src/work-folders/settings.mjs';
import { folderNameOf } from '../src/claude-code/places.mjs';
import { OBSERVATION, READER, previewId, versionId, createWorkFolders } from '../src/work-folders/follower.mjs';
import { matchShots, changesOf, removedOf, adjustedOf, SAME_RANGE } from '../src/work-folders/changes.mjs';
import { transitionOf, percentOf, scaleOf, reframeOf, stretchesOf, listChanges, titleKey } from '../src/work-folders/extras.mjs';
import { createChecks } from '../src/work-folders/checks.mjs';
import { pairsOf, askOf } from '../src/work-folders/compare.mjs';
import { hasFfmpeg, hasFilters, makeMovie } from './movie-compare-made.mjs';

let d;
let dataDir;
let work;
let media;
let claudeRoot;
const ids = {};
const scenes = {};
const S1 = '1a2b3c4d-0000-4000-8000-000000000001';
const CC_FOLDER = '-synthetic-work-alpha';

const ok = (r, status = 200) => { assert.ok([status, 201].includes(r.status), `${r.status} ${r.text}`); return r.json; };
const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
const folders = async (q = 'project=film') => ok(await boardGet(d, `/api/board/work-folders?${q}`));
const shotsOf = async (version) => ok(await boardGet(d, `/api/board/shots?project=film&version=${version}`));
const story = async () => ok(await boardGet(d, '/api/board/story?project=film'));
const nodes = (n) => [n, ...(n.children ?? []).flatMap(nodes)];
const optionsOf = (s) => nodes(s.film).flatMap((n) => n.choices ?? []).flatMap((c) => c.options ?? []);
const optionOf = async (branch) => optionsOf(await story()).find((o) => o.branch === branch);
const events = () => d.store.db.prepare('SELECT count(*) AS n FROM events').get().n;
// The same without what the daemon itself adds in the background (the camera tags, the prints of the pictures, the
// ends of the shots and what was put on them, of clips it has not read yet, and how a version stands against the
// owner's rules), which lands whenever it does.
const written = () => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE actor NOT IN ('cut0.meta', 'cut0.prints', 'cut0.shots', 'cut0.marks') AND kind <> 'version_result'").get().n;
const branches = () => d.store.listBranches({ project: 'film' });
const versionOf = async (file) => (await folders()).versions.find((v) => v.file === file);
const save = (rel, doc) => {
  const f = path.join(work, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, typeof doc === 'string' ? doc : JSON.stringify(doc));
  return f;
};
const asOld = (file, days = 5) => fs.utimesSync(file, Date.now() / 1000 - days * 86400, Date.now() / 1000 - days * 86400);
const readAs = (token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });
const setting = (name, value) => ownerPost(d, 'setting', { project: 'film', name, value });
// A signed preview URL as the board page asks for it: the board's headers, without the session.
const signed = (url, extra = {}) => request(`${d.api}${url}`, { headers: { ...forged(d), ...extra } });
const sw = (body) => ownerPost(d, 'work_folder', { project: 'film', folder: work, ...body });

// A version's first picture as the board asks for it, once it is made or cannot be.
const stillOf = async (option) => {
  const ask = async () => ok(await request(`${d.api}/api/board/stills`, { method: 'POST', headers: board(d), body: { stills: [option.preview.still] } })).stills[0];
  let got = await ask();
  for (let i = 0; i < 100 && ['waiting', 'pending'].includes(got.status); i++) { await new Promise((r) => setTimeout(r, 100)); got = await ask(); }
  return got;
};

// A cut file as a chat writes it: <part>-<version>.json with title, sub, cols and shots.
const openingV12 = (extra = {}) => ({
  title: 'OPENING v12', sub: 'cold open on the wide, then the hands', cols: 4,
  shots: [
    { num: '1', rec: [0, 30], media: 'clip30.mp4', in: 0.5, peak: 1, out: 1.5, what: 'the wide', why: 'WHY-SETS-THE-PLACE', join: 'cut on the beat', keep: true },
    { num: '2', rec: [30, 55], media: 'CLIP25.MOV', in: 1, peak: 1.2, out: 2, what: 'hands', why: 'WHY-FIRST-TOUCH', join: 'match cut', keep: false },
  ],
  ...extra,
});

function fcpDoc() {
  const mk = (id, name, dur) => ({
    id, name, event: 'Main', durationR: `${dur}s`, duration: dur, frameDuration: '1/25s', fps: 25, frameSize: [320, 180],
    timeline: [{ kind: 'clip', id: `${id}-c1`, lane: 0, startR: '0s', durationR: `${dur}s`, sourceStartR: '0s', assetUIDs: ['U-A'], tc: '00:00:00:00' }],
  });
  return {
    library: { libraryID: 'WF-LIB' },
    assets: [{ uid: 'U-A', startR: '0s', durationR: '30s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: false }],
    projects: [mk('PROJ-ACTB2', 'Act B v2', 4), mk('PROJ-FINAL', 'Opening Final', 5)],
  };
}


before(async () => {
  work = tmpDir('wf-work');
  claudeRoot = tmpDir('wf-claude');
  fs.mkdirSync(path.join(claudeRoot, CC_FOLDER));
  media = await makeMedia(tmpDir('wf-media'), ['clip30.mp4', 'clip25.mov', 'hlg.mov']);
  dataDir = tmpDir('wf');
  d = await startTestDaemon('wf', { dataDir, footage: [path.dirname(media['clip30.mp4'])], workFolders: false, workFoldersSettleMs: 0, claudeProjects: claudeRoot, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  d.store.createProject(DAEMON, { id: 'other', title: 'Other' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  ids.c30 = (await contentId(media['clip30.mp4'])).id;
  ids.c25 = (await contentId(media['clip25.mov'])).id;
  d.store.recordAsset(probe, 'film', { id: ids.c30, path: media['clip30.mp4'], type: 'video', probe: { duration: 4, rate: '30', width: 320, height: 180 } });
  d.store.recordAsset(probe, 'film', { id: ids.c25, path: media['clip25.mov'], type: 'video', probe: { duration: 3, rate: '25', width: 320, height: 180 } });
  for (const name of ['Opening', 'Act B', 'Ending']) {
    ok(await ownerPost(d, 'scene', { project: 'film', action: 'add', name }));
    scenes[name] = d.store.sceneRows('film').find((r) => r.name === name).id;
  }
});
after(async () => { await d?.stop(); });

// ---------- the parts ----------

test('a version file is told by its shape: both shapes read, problems named, everything else ignored', () => {
  const film = readVersion(JSON.stringify(openingV12()), '/x/sheets/opening-v12.json').version;
  assert.deepEqual([film.part, film.version, film.title, film.line, film.shots.length], ['opening', 'v12', 'OPENING v12', 'cold open on the wide, then the hands', 2]);
  assert.deepEqual(film.shots[0], { media: 'clip30.mp4', in: 0.5, out: 1.5, peak: 1, rec: [0, 30], row: '1', what: 'the wide', why: 'WHY-SETS-THE-PLACE', join: 'cut on the beat', keep: true });
  assert.equal(film.shots[1].keep, undefined, 'keep is the file\'s own mark: kept when truthy, and no more is read into it');
  assert.deepEqual(film.left_out, ['cols'], 'fields with no known meaning are left out and named');
  // false under why, method or join says "none, and take none over from the version before".
  // liked is the agent's report that the owner said he liked a shot: a text, or { said, quote }.
  const stopped = readVersion(JSON.stringify({ shots: [
    { media: 'a.mov', in: 0, out: 1, why: false, method: false, join: 'a cut', keep: 1, liked: false },
    { media: 'b.mov', in: 0, out: 1, why: null, keep: 0, liked: ' at 14:05 ' },
    { media: 'c.mov', in: 0, out: 1, liked: { said: 'on the call', quote: ' his own words ', more: 1 } },
    { media: 'd.mov', in: 0, out: 1, liked: { quote: 'no said' } },
    { media: 'e.mov', in: 0, out: 1, liked: true },
    { media: 'f.mov', in: 0, out: 1, liked: null },
  ] }), '/x/opening-v2.json').version;
  assert.deepEqual(stopped.shots, [
    { media: 'a.mov', in: 0, out: 1, join: 'a cut', keep: true, stops: ['why', 'method', 'liked'] },
    { media: 'b.mov', in: 0, out: 1, liked: { said: 'at 14:05', reported_by: 'agent' } },
    { media: 'c.mov', in: 0, out: 1, liked: { said: 'on the call', quote: 'his own words', reported_by: 'agent' } },
    { media: 'd.mov', in: 0, out: 1 }, { media: 'e.mov', in: 0, out: 1 }, { media: 'f.mov', in: 0, out: 1 },
  ]);
  assert.deepEqual(stopped.left_out, ['shots.liked'], 'a liked that is neither a text nor an object with said is left out and named');
  assert.deepEqual([film.fps, film.preview_from_s], [null, null], 'neither is needed');
  // The contract's own frame rate and movie start, and a shot's place in frames.
  assert.deepEqual([rateOf(25), rateOf('24000/1001'), rateOf(' 30 '), rateOf('23.976'), rateOf('fast'), rateOf(0), rateOf('1/0'), rateOf(null)], [25, 24000 / 1001, 30, 23.976, null, null, null, null]);
  const placed = readVersion(JSON.stringify({ fps: '24000/1001', preview_from_s: 2.5, shots: [{ media: 'a.mov', in: 0, out: 1, rec: [12, 36] }, { media: 'b.mov', in: 0, out: 1, rec: [36, 30] }, { media: 'c.mov', in: 0, out: 1, rec: [1.5, 9] }] }), '/x/opening-v2.json').version;
  assert.deepEqual([placed.fps, placed.preview_from_s, placed.shots.map((s) => s.rec ?? null)], [24000 / 1001, 2.5, [[12, 36], null, null]], 'a rec that ends before it starts, or is not in whole frames, is not kept');
  assert.deepEqual(placed.left_out, ['shots.rec'], 'and is named as left out');
  assert.deepEqual(readVersion(JSON.stringify({ fps: 'fast', preview_from_s: -1, shots: [{ media: 'a.mov', in: 0, out: 1 }] }), '/x/opening-v2.json').version.left_out, ['fps', 'preview_from_s']);
  const general = readVersion(JSON.stringify({
    part: 'Act B', version: 'v2', after: 'v1', line: 'starts later', preview: 'renders/act.mp4', fcp: 'Act B v2',
    shots: [{ media: 'clip30', in: 1, out: 2, what: 'a', why: 'b', method: 'match cut', join: 'c' }],
  }), '/x/anything.json').version;
  assert.deepEqual([general.part, general.version, general.after, general.line, general.preview, general.fcp], ['Act B', 'v2', 'v1', 'starts later', 'renders/act.mp4', 'Act B v2']);
  assert.equal(general.shots[0].method, 'match cut');
  assert.equal(readVersion('{"name": "a package"}', '/x/package.json'), null, 'JSON that is not a version is ignored');
  assert.equal(readVersion('[1, 2]', '/x/list.json'), null);
  assert.equal(readVersion('{ not json', '/x/odd.json'), null, 'broken JSON that names no shots is ignored');
  assert.match(readVersion('{"shots": [ {"media": ', '/x/opening-v1.json').problem, /not valid JSON/);
  assert.match(readVersion('{"shots": []}', '/x/opening-v1.json').problem, /no shots/);
  // A file is a problem only when none of its shots can be used: the first fault is named.
  assert.match(readVersion(JSON.stringify({ shots: [{ media: 'a.mov', in: 3, out: 1 }] }), '/x/opening-v1.json').problem, /none of its shots can be used \(shot 1: the file gives this shot an out \(1\) before its in \(3\)\)/);
  assert.match(readVersion(JSON.stringify({ shots: [{ media: 'a.mov', out: 2 }, { in: 1, out: 2 }] }), '/x/opening-v1.json').problem, /none of its 2 shots can be used \(shot 1: the file gives this shot no in\)/);
  // One shot that cannot be used stays in its place, with what is wrong with it.
  const mixed = readVersion(JSON.stringify({ shots: [{ media: 'a.mov', in: 1, out: 2 }, { in: 1, out: 2, what: 'x' }, { media: 'b.mov', in: 2, out: 2 }, null] }), '/x/opening-v1.json').version;
  assert.deepEqual(mixed.shots, [
    { media: 'a.mov', in: 1, out: 2 },
    { in: 1, out: 2, what: 'x', unusable: 'the file names no piece for this shot' },
    { media: 'b.mov', unusable: 'the file gives this shot the same in and out (2), so it has no length' },
    { unusable: 'the file holds no readable shot here' },
  ]);
  // A part's own dashes stay with the part: the name is cut at its last dash. Nothing a shot may
  // leave empty (why, join, peak) is a problem: the shot is kept with what it has.
  const bare = readVersion(JSON.stringify({ title: 'ACT A v13', shots: [{ num: 1, media: 'a1b2c3d4', in: 0, peak: null, out: 1, what: 'x', why: null, join: null }] }), '/x/act-a-v13.json').version;
  assert.deepEqual([bare.part, bare.version], ['act-a', 'v13']);
  assert.deepEqual(bare.shots, [{ media: 'a1b2c3d4', in: 0, out: 1, row: '1', what: 'x' }]);
  assert.equal(nameKey('Act B'), nameKey('act-b'));
  assert.equal(nameKey('ACT  B'), 'actb');
  assert.notEqual(nameKey('Act B'), nameKey('Act C'));
  assert.equal(safeText('opens on clip30.mp4 then the hands'), 'opens on [withheld: path] then the hands');
  assert.equal(safeText('plain words'), 'plain words');
});

test('a folder is compared as the disk writes it: the home folder in another letter case is the home folder, and a switch kept in another case can be turned off', () => {
  const home = os.homedir();
  // Where the disk tells letter case apart, another case is another folder.
  const same = fs.existsSync(home.toUpperCase());
  const refused = (folder) => { try { validateWorkFolder({ project: 'film', folder, on: true }); return null; } catch (e) { return e.problems[0].fix; } };
  assert.match(refused(home), /not the whole disk or your home folder/);
  if (same) assert.match(refused(home.toUpperCase()), /not the whole disk or your home folder/);
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'cut0-Case-'));
  const db = new DatabaseSync(':memory:');
  try {
    const other = path.join(path.dirname(dir), path.basename(dir).toLowerCase());
    const on = validateWorkFolder({ project: 'film', folder: dir, on: true });
    assert.deepEqual([on.folder, on.given], [dir, undefined]);
    if (same) assert.deepEqual([validateWorkFolder({ project: 'film', folder: other, on: true }).folder, realFolder(other)], [dir, dir]);
    // Turned on before the folder was kept as the disk writes it, then off from the row that names it so.
    db.exec('CREATE TABLE events (id INTEGER PRIMARY KEY, time TEXT, kind TEXT, actor_type TEXT, payload TEXT)');
    const put = (p) => db.prepare("INSERT INTO events (time, kind, actor_type, payload) VALUES ('2026-01-01', 'connector', 'owner', ?)").run(JSON.stringify(p));
    put({ source: 'work-folder', project: 'film', folder: other, on: true });
    put(validateWorkFolder({ project: 'film', folder: other, on: false }));
    assert.deepEqual([...readSwitches(db).folders].map(([folder, x]) => [folder, x.on]), [[other, false]]);
  } finally { db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the walk is bounded and never follows a link', () => {
  const root = tmpDir('wf-walk');
  const outside = tmpDir('wf-walk-out');
  fs.writeFileSync(path.join(outside, 'secret-v1.json'), '{"shots": []}');
  fs.writeFileSync(path.join(root, 'a-v1.json'), '{}');
  fs.mkdirSync(path.join(root, 'one', 'two', 'three'), { recursive: true });
  fs.writeFileSync(path.join(root, 'one', 'two', 'three', 'deep-v1.json'), '{}');
  fs.writeFileSync(path.join(root, 'one', 'a-v1-preview.mp4'), 'x');
  fs.writeFileSync(path.join(root, 'one', 'other.mp4'), 'x');
  fs.writeFileSync(path.join(root, '.hidden-v1.json'), '{}');
  fs.symlinkSync(outside, path.join(root, 'linked'));
  fs.symlinkSync(path.join(outside, 'secret-v1.json'), path.join(root, 'link-v1.json'));
  const all = walk(root);
  assert.deepEqual(all.json.map((f) => f.rel).sort(), ['a-v1.json', path.join('one', 'two', 'three', 'deep-v1.json')]);
  assert.deepEqual([...all.movies.keys()], ['a-v1'], 'only movies named <name>-preview are noticed');
  assert.equal(all.truncated, false);
  assert.deepEqual(walk(root, { maxDepth: 1 }).json.map((f) => f.rel), ['a-v1.json'], 'no deeper than the depth');
  assert.equal(walk(root, { maxEntries: 2 }).truncated, true, 'no more entries than the count, and it says so');
});

// ---------- the owner's switch ----------

test('off by default: nothing is read until the owner turns the folder on, and only the owner can', async () => {
  save('sheets/opening-v12.json', openingV12());
  const n = events();
  await look();
  assert.equal(events(), n, 'nothing written');
  const off = await folders();
  assert.deepEqual([off.folders, off.versions, off.problems], [[], [], []]);
  assert.ok(!fs.existsSync(path.join(dataDir, 'work-folders', 'state.json')), 'nothing was read');

  // What the switch refuses.
  assert.equal((await ownerPost(d, 'work_folder', { project: 'film', folder: 'relative/folder', on: true })).status, 422);
  assert.equal((await ownerPost(d, 'work_folder', { project: 'film', folder: path.join(work, 'absent'), on: true })).status, 404);
  assert.equal((await ownerPost(d, 'work_folder', { project: 'nope', folder: work, on: true })).status, 404);
  assert.equal((await ownerPost(d, 'work_folder', { project: 'film', folder: work })).status, 422, 'on is asked for');
  for (const folder of [dataDir, path.join(dataDir, 'previews'), path.dirname(dataDir), os.homedir(), '/']) {
    const r = await ownerPost(d, 'work_folder', { project: 'film', folder, on: true });
    assert.equal(r.status, 422, `${folder}: ${r.text}`);
  }
  assert.throws(() => validateWorkFolder({ project: 'film', folder: work, on: true, extra: 1 }), /not a field/);
  // Not the owner: an agent's token, and the board's headers without the session.
  const lane = await mint(d, 'cutter', ['read', 'propose']);
  const asAgent = await request(`${d.api}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'work_folder', project: 'film', folder: work, on: true }] }, headers: bearer(lane) });
  assert.ok([401, 403].includes(asAgent.status), `${asAgent.status}`);
  assert.equal((await tool(d, lane, 'work_folder', { project: 'film', folder: work, on: true })).status, 404, 'no door tool turns a folder on');
  assert.equal((await request(`${d.api}/api/board/work-folders`, { headers: bearer(lane) })).status, 403, 'the board only');
  assert.equal(d.store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'connector'").get().n, 0, 'no switch was written');

  // On: an owner event of kind connector, class N, like the Claude Code connector's.
  ok(await sw({ on: true }));
  const ev = d.store.db.prepare('SELECT kind, actor_type, class, project, payload FROM events ORDER BY id DESC LIMIT 1').get();
  const p = JSON.parse(ev.payload);
  assert.deepEqual([ev.kind, ev.actor_type, ev.class, ev.project, p.source, p.folder, p.on], ['connector', 'owner', 'N', 'film', SOURCE, work, true]);
  assert.equal(ok(await boardGet(d, '/api/board/claude-code')).folders.some((f) => f.folder === work), false, 'the Claude Code connector does not take it for one of its own');
  assert.deepEqual((await folders()).folders.map((f) => [f.folder, f.on, f.versions]), [[work, true, 0]], 'the board that asks right after it, before the next look, is told of it');
  await look();
  const on = await folders();
  assert.deepEqual(on.folders.map((f) => [f.folder, f.project, f.on]), [[work, 'film', true]]);
  assert.equal(on.versions.length, 1);
  assert.match(on.line, /^1 folder is followed, 1 version found, 0 problems\.$/);
  assert.deepEqual((await folders('project=other')).versions, [], 'one folder, one project');

  // Off again: nothing new is read.
  ok(await sw({ on: false }));
  assert.deepEqual((await folders()).folders.map((f) => f.on), [false], 'and that it is off');
  save('sheets/opening-v9.json', openingV12());
  const m = events();
  await look();
  assert.equal(events(), m);
  assert.equal((await folders()).versions.length, 1);
  fs.rmSync(path.join(work, 'sheets', 'opening-v9.json'));
  ok(await sw({ on: true }));
  await look();
});

// ---------- finding and records ----------

test('a version file becomes a version of its part, by the same records a door write makes; the film does not change', async () => {
  const v = await versionOf(path.join('sheets', 'opening-v12.json'));
  assert.deepEqual([v.part, v.version, v.title, v.scene, v.scene_name, v.shots, v.missing, v.revisions], ['opening', 'v12', 'OPENING v12', scenes.Opening, 'Opening', 2, 0, 1]);
  const b = d.store.getBranch(v.branch);
  assert.deepEqual([b.scene, b.label, b.rationale, b.state, b.src, b.class], [scenes.Opening, 'Opening v12', 'cold open on the wide, then the hands', 'done', `${SOURCE}:${v.id}`, 'D']);
  assert.deepEqual(b.ranges.map((r) => [r.asset, readTime(r.in).toNumber(), readTime(r.out).toNumber()]), [[ids.c30, 0.5, 1.5], [ids.c25, 1, 2]], 'a clip is matched by its file name, whatever its case');
  // Who made it: no session is known to have written the file, so the work folder itself.
  assert.match(b.author, /^work-folder-\d+$/);
  assert.equal(v.by, b.author);
  assert.equal((await folders()).folders[0].maker, b.author);
  const row = d.store.db.prepare('SELECT kind, actor_type FROM events WHERE ref = ?').get(v.branch);
  assert.deepEqual([row.kind, row.actor_type], ['branch', 'agent']);
  // The story read shows it under its part, as it shows any version.
  const s = await story();
  const opening = nodes(s.film).find((n) => n.id === scenes.Opening);
  const choice = opening.choices.find((c) => c.id === `versions:${scenes.Opening}`);
  assert.deepEqual(choice.options.map((o) => [o.branch, o.label, o.by.lane]), [[v.branch, 'Opening v12', b.author]]);
  assert.equal(choice.status, 'open', 'nothing is picked: only the owner picks');
  assert.equal(d.store.listPrecedents({ project: 'film' }).length, 0);
  // What the folder holds besides is ignored: other JSON, links, dot files.
  save('package.json', { name: 'x', version: '1.0.0' });
  save('notes/list.json', [1, 2, 3]);
  const outside = tmpDir('wf-outside');
  fs.writeFileSync(path.join(outside, 'ending-v1.json'), JSON.stringify(openingV12()));
  fs.symlinkSync(outside, path.join(work, 'linked'));
  fs.symlinkSync(path.join(outside, 'ending-v1.json'), path.join(work, 'sheets', 'ending-v1.json'));
  const n = events();
  await look();
  assert.equal(events(), n);
  const now = await folders();
  assert.deepEqual([now.versions.length, now.problems.length], [1, 0]);
});

test('an old version whose part matches nothing is listed unplaced with its name, until its part is there', async () => {
  const sceneCount = d.store.sceneRows('film').length;
  asOld(save('sheets/outro-v1.json', openingV12({ title: 'OUTRO v1' })));
  await look();
  const v = await versionOf(path.join('sheets', 'outro-v1.json'));
  assert.deepEqual([v.branch, v.scene], [null, null]);
  assert.match(v.unplaced, /no part of this film is named "outro"/);
  assert.equal(d.store.sceneRows('film').length, sceneCount, 'no part was made for it');
  assert.equal(branches().length, 1);
  const s = await story();
  const un = s.unplaced.find((c) => c.id === v.id);
  assert.deepEqual([un.kind, un.status, un.name, un.part, un.version, un.shots], ['followed', 'unplaced', 'outro v1', 'outro', 'v1', 2]);
  assert.match(un.line, /not placed in any part/);
  assert.ok((await folders()).problems.some((p) => p.version === v.id && /no part of this film is named "outro"/.test(p.reason)));
  // Its shots can still be read, by its own id.
  assert.equal((await shotsOf(v.id)).shots.length, 2);
  // Once the owner makes the part, it is placed there: the same version, now a branch.
  ok(await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'OUTRO' }));
  await look();
  const placed = await versionOf(path.join('sheets', 'outro-v1.json'));
  assert.equal(placed.id, v.id);
  assert.match(placed.branch, /^b\d+$/);
  assert.equal(placed.scene_name, 'OUTRO');
  assert.equal((await story()).unplaced.some((c) => c.id === v.id), false);
  assert.equal((await folders()).problems.length, 0);
  const n = events();
  await look();
  assert.equal(events(), n, 'placed once');
});

test('who made it: the Claude Code session whose kept write names the file', async () => {
  const file = path.join(work, 'sheets', 'ending-v2.json');
  ok(await ownerPost(d, 'connector', { source: 'claude-code', folder: CC_FOLDER, on: true, project: 'film' }));
  const base = { sessionId: S1, version: '9.9.9-test', cwd: '/srv/synthetic/work', gitBranch: 'main', userType: 'external', isSidechain: false };
  const stamp = (ms) => new Date(Date.now() + ms).toISOString();
  const lines = [
    { ...base, uuid: crypto.randomUUID(), type: 'user', timestamp: stamp(0), message: { role: 'user', content: 'cut the ending' } },
    { ...base, uuid: crypto.randomUUID(), type: 'assistant', timestamp: stamp(1), message: { id: 'msg_w1', role: 'assistant', model: 'model-test-1', content: [{ type: 'tool_use', id: 'toolu_w1', name: 'Write', input: { file_path: file, content: 'x' } }] } },
    { ...base, uuid: crypto.randomUUID(), type: 'user', timestamp: stamp(2), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_w1', content: 'File created' }] } },
  ];
  fs.writeFileSync(path.join(claudeRoot, CC_FOLDER, `${S1}.jsonl`), lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  d.claudeCode.tick();
  assert.equal(d.store.activity.list({ limit: 50 }).items.filter((c) => c.via === 'claude-code' && c.tool === 'Write').length, 1);
  save('sheets/ending-v2.json', openingV12({ title: 'ENDING v2' }));
  await look();
  const v = await versionOf(path.join('sheets', 'ending-v2.json'));
  assert.equal(v.by, 'claude-code:1a2b3c4d');
  assert.equal(d.store.getBranch(v.branch).author, 'claude-code:1a2b3c4d');
  assert.equal((await optionOf(v.branch)).by.lane, 'claude-code:1a2b3c4d');
});

// ---------- shots ----------

test('the shots read lists a followed version in order with what, why, method, join and its line; a clip cut0 lacks stays, marked', async () => {
  save('sheets/act-b-v1.json', {
    part: 'act-b', version: 'v1', line: 'LINE-STARTS-ON-THE-HANDS because the wide comes late',
    shots: [
      { media: 'clip25', in: 0.5, out: 1.25, peak: 1, what: 'hands', why: 'WHY-ONE', method: 'match cut', join: 'on the snare' },
      { media: 'ghost.mov', in: 2, out: 3.5, what: 'the gate', why: 'WHY-TWO', method: 'J cut', join: 'sound first' },
      { media: media['clip30.mp4'], in: 0, out: 1, what: 'the wide', why: 'WHY-THREE' },
    ],
  });
  await look();
  const v = await versionOf(path.join('sheets', 'act-b-v1.json'));
  assert.deepEqual([v.scene, v.shots, v.missing], [scenes['Act B'], 3, 1], 'the part is matched whatever its case, spaces and dashes');
  const r = await shotsOf(v.branch);
  assert.deepEqual([r.version, r.scene, r.total_shots, r.missing_shots, r.duration_s], [v.branch, scenes['Act B'], 3, 1, 3.25]);
  assert.equal(r.line, 'LINE-STARTS-ON-THE-HANDS because the wide comes late');
  assert.deepEqual(r.shots.map((s) => [s.index, s.clip, s.missing === true, s.source_in_s, s.source_out_s, s.film_in_s, s.film_out_s]), [
    [1, ids.c25, false, 0.5, 1.25, 0, 0.75],
    [2, null, true, 2, 3.5, 0.75, 2.25],
    [3, ids.c30, false, 0, 1, 2.25, 3.25],
  ]);
  assert.deepEqual(r.shots.map((s) => [s.what, s.why, s.method ?? null, s.join ?? null]), [
    ['hands', 'WHY-ONE', 'match cut', 'on the snare'],
    ['the gate', 'WHY-TWO', 'J cut', 'sound first'],
    ['the wide', 'WHY-THREE', null, null],
  ]);
  assert.equal(r.shots[1].missing_line, 'cut0 does not have this piece');
  assert.deepEqual([r.shots[2].method, r.shots[2].join, r.shots[2].peak_s], [null, null, null], 'what the file does not give reads as null');
  assert.deepEqual([r.whys, v.whys], [3, 3]);
  assert.deepEqual([r.shots[0].peak_s, r.shots[0].action_frame_s, r.shots[0].sample_still.of.asset, r.shots[0].crop.mode], [1, 1, ids.c25, 'fit_16x9']);
  assert.equal(r.shots[1].sample_still, undefined);
  assert.deepEqual({ ...(await shotsOf(v.id)), preview: null }, { ...r, preview: null }, 'the same by the version\'s own id');
  assert.equal((await shotsOf(v.branch + '&limit=2')).shots.length, 2);
  // With a clip missing, cut0 has nothing of its own to play: no ranges, the length as the file gives it.
  const b = d.store.getBranch(v.branch);
  assert.deepEqual([b.ranges, b.duration_s], [[], 3.25]);
  // A version that is not followed reads as before.
  const plain = ok(await boardGet(d, `/api/board/shots?project=film&version=${scenes.Opening}`));
  assert.equal(plain.followed, undefined);
});

test('matching is the owner\'s: an agent lane reading the same version gets no path and no media file name', async () => {
  save('sheets/ending-v3.json', openingV12({ title: 'ENDING v3', sub: 'opens on clip30.mp4 and holds' }));
  await look();
  const v = await versionOf(path.join('sheets', 'ending-v3.json'));
  const missing = await versionOf(path.join('sheets', 'act-b-v1.json'));
  assert.equal(d.store.getBranch(v.branch).rationale, 'opens on [withheld: path] and holds', 'a file name in the line is withheld from the record agents read');
  assert.equal((await shotsOf(v.branch)).line, 'opens on clip30.mp4 and holds', 'the owner reads the line as the file gives it');
  const lane = await mint(d, 'reader', ['read', 'propose']);
  const reads = [
    await readAs(lane, 'cut0://story/film'), await readAs(lane, `cut0://shots/film/${v.branch}`), await readAs(lane, `cut0://shots/film/${missing.branch}`),
    await readAs(lane, `cut0://shots/film/${v.id}`), await readAs(lane, `cut0://branch/${v.branch}`), await readAs(lane, `cut0://branch/${missing.branch}`),
    await readAs(lane, 'cut0://project/film'), await tool(d, lane, 'find', { project: 'film', type: 'branch' }), await tool(d, lane, 'find', { project: 'film', text: 'ghost' }),
    await tool(d, lane, 'find', { project: 'film', type: 'observation' }),
  ];
  for (const r of reads) {
    assert.ok(r.status < 500, `${r.status} ${r.text}`);
    for (const word of ['clip30.mp4', 'clip25.mov', 'CLIP25.MOV', 'ghost', work, path.basename(work), 'sheets', '.json', 'opening-v12', OBSERVATION, 'WHY-ONE', 'WHY-SETS-THE-PLACE']) {
      assert.ok(!r.text.includes(word), `an agent read carries ${word}: ${r.text.slice(0, 300)}`);
    }
  }
  // The agent's read of the version is the door's own: its clips by id, and none of what the file says of each shot.
  const own = ok(await readAs(lane, `cut0://shots/film/${v.branch}`));
  assert.deepEqual(own.shots.map((s) => s.clip), [ids.c30, ids.c25]);
  assert.deepEqual(own.shots.map((s) => [s.what, s.why, s.join, s.media]), [[undefined, undefined, undefined, undefined], [undefined, undefined, undefined, undefined]]);
  assert.equal(own.followed, undefined);
  // Each state of a file is kept class N: it never leaves cut0.
  const kept = d.store.db.prepare('SELECT DISTINCT class FROM observations WHERE name = ?').all(OBSERVATION).map((x) => x.class);
  assert.deepEqual(kept, ['N']);
});

// ---------- reasons before the pick ----------

test('reasons show before the pick unless the owner turns that off; followed and door-written versions obey the same setting', async () => {
  const v = await versionOf(path.join('sheets', 'act-b-v1.json'));
  const lane = await mint(d, 'cutter-two', ['read', 'propose']);
  const made = ok(await tool(d, lane, 'propose', { project: 'film', branches: [{ scene: scenes['Act B'], label: 'door cut', rationale: 'WHY-DOOR', ranges: [{ asset: ids.c30, in: 0, out: 1 }] }] }), 201).records.branches[0];
  const both = async () => {
    const opts = optionsOf(await story());
    const f = opts.find((o) => o.branch === v.branch);
    const door = opts.find((o) => o.branch === made);
    const sh = await shotsOf(v.branch);
    return { f, door, sh, list: (await folders()).versions.find((x) => x.id === v.id) };
  };
  // On unless he turns it off.
  assert.equal(d.store.settingOf('film', 'reasons.before_pick'), undefined);
  let x = await both();
  assert.deepEqual([x.f.why, x.f.reasons.rationale, x.f.followed.line], Array(3).fill('LINE-STARTS-ON-THE-HANDS because the wide comes late'));
  assert.deepEqual([x.door.why, x.door.reasons.rationale], ['WHY-DOOR', 'WHY-DOOR']);
  assert.deepEqual(x.sh.shots.map((s) => s.why), ['WHY-ONE', 'WHY-TWO', 'WHY-THREE']);
  // Off: the reasons wait for the pick, as they did before the setting existed.
  ok(await setting('reasons.before_pick', false));
  x = await both();
  assert.deepEqual([x.f.why, x.f.reasons, x.f.followed.line], [null, { withheld: HIDDEN }, HIDDEN]);
  assert.deepEqual([x.door.why, x.door.reasons], [null, { withheld: HIDDEN }]);
  assert.deepEqual(x.sh.shots.map((s) => s.why), [HIDDEN, HIDDEN, HIDDEN]);
  assert.deepEqual(x.sh.shots.map((s) => s.what), ['hands', 'the gate', 'the wide'], 'what a shot is still shows');
  assert.deepEqual([x.sh.line, x.list.line], [HIDDEN, HIDDEN]);
  // The owner looks first (the reveal that was always there): both show.
  ok(await ownerPost(d, 'reveal', { project: 'film', choice: `versions:${scenes['Act B']}` }));
  x = await both();
  assert.deepEqual([x.f.reasons.rationale, x.door.reasons.rationale, x.sh.shots[0].why, x.sh.line.slice(0, 4)], ['LINE-STARTS-ON-THE-HANDS because the wide comes late', 'WHY-DOOR', 'WHY-ONE', 'LINE']);
  // An agent's read of another lane's reasons keeps its own rule, whatever the setting.
  ok(await setting('reasons.before_pick', true));
  const other = await mint(d, 'reader-two', ['read']);
  const openingBranch = (await versionOf(path.join('sheets', 'opening-v12.json'))).branch;
  const seen = optionsOf(ok(await readAs(other, 'cut0://story/film'))).find((o) => o.branch === openingBranch);
  assert.deepEqual([seen.why, seen.reasons], [null, { withheld: HIDDEN }]);
  assert.equal((await optionOf(openingBranch)).why, 'cold open on the wide, then the hands');
});

// ---------- playing ----------

test('the movie beside the file is the version\'s preview: ready, played as it is with no render, never to an agent', async () => {
  const movie = path.join(work, 'renders', 'deep', 'opening-v12-preview.mp4');
  fs.mkdirSync(path.dirname(movie), { recursive: true });
  fs.copyFileSync(media['clip30.mp4'], movie);
  await look();
  const v = await versionOf(path.join('sheets', 'opening-v12.json'));
  assert.deepEqual([v.preview.status, v.preview.as_is, v.preview.id], ['ready', true, previewId(v.id)]);
  const o = await optionOf(v.branch);
  assert.deepEqual([o.preview.status, o.preview.as_is, o.preview.id], ['ready', true, v.preview.id]);
  assert.match(o.preview.url, /^\/media\/preview\/v[0-9a-f]{16}\?exp=\d+&sig=/);
  assert.equal((await shotsOf(v.branch)).preview.status, 'ready');
  // Its picture: no request, for it was not made here, but the first one of that movie.
  assert.deepEqual([o.preview.request, o.preview.still], [undefined, { movie: v.preview.id }]);
  assert.equal((await stillOf(o)).status, 'ready');
  // Through the existing preview route: the file's own bytes, in ranges.
  const whole = await signed(o.preview.url);
  assert.deepEqual([whole.status, whole.headers['content-type']], [200, 'video/mp4']);
  assert.ok(whole.body.equals(fs.readFileSync(movie)), 'the movie as it is');
  const part = await signed(o.preview.url, { range: 'bytes=0-99' });
  assert.deepEqual([part.status, part.body.length], [206, 100]);
  assert.equal((await boardGet(d, `/media/preview/${v.preview.id}`)).status, 200, 'the owner\'s session');
  // Nothing was rendered or copied.
  assert.ok(!fs.existsSync(path.join(dataDir, 'work-folders', 'previews')));
  assert.equal(d.previews.get(v.preview.id), null, 'no preview was made for it');
  // Never to an agent: no URL in what it reads, and the route refuses its token.
  const lane = await mint(d, 'watcher', ['read', 'propose']);
  const agentStory = await readAs(lane, 'cut0://story/film');
  assert.ok(!agentStory.text.includes(v.preview.id) && !agentStory.text.includes('/media/preview/'));
  // What an agent gets of a followed version: counts, and nothing the file says.
  const agentSees = optionsOf(agentStory.json).find((x) => x.branch === v.branch);
  assert.deepEqual(Object.keys(agentSees.followed).sort(), ['adjusted', 'changes', 'liked', 'lost_liked', 'lost_liked_shots', 'moved', 'movie_checks', 'new', 'removed', 'same', 'shots', 'trimmed', 'whys', 'whys_carried']);
  assert.deepEqual([agentSees.followed.shots, agentSees.followed.whys], [2, 2]);
  assert.equal(agentSees.preview?.still, undefined, 'nor its picture');
  assert.ok(!/WHY-|clip30|sheets|json/.test(JSON.stringify(agentSees.followed)));
  assert.equal((await request(`${d.api}/media/preview/${v.preview.id}`, { headers: bearer(lane) })).status, 403, 'the board only');
  assert.equal((await signed(`/media/preview/${v.preview.id}`, bearer(lane))).status, 401, 'a token is no session');
  assert.equal((await signed(`/media/preview/${v.preview.id}`)).status, 401);
  assert.equal((await signed(o.preview.url.replace(/sig=.*/, 'sig=AAAA'))).status, 401);
  assert.equal((await tool(d, lane, 'preview', { project: 'film', id: v.preview.id })).status, 404, 'the door knows no such preview');
  // A version with a clip cut0 lacks plays its movie too, and is done once it plays.
  fs.copyFileSync(media['clip30.mp4'], path.join(work, 'sheets', 'act-b-v1-preview.mp4'));
  await look();
  const act = await versionOf(path.join('sheets', 'act-b-v1.json'));
  assert.equal((await optionOf(act.branch)).preview.status, 'ready');
  assert.equal(d.store.getBranch(act.branch).state, 'done');
});

test('a movie a browser cannot play is made into one on this Mac, and a movie the file names is used', async () => {
  save('sheets/ending-v4.json', { part: 'Ending', version: 'v4', preview: 'out/ending-final.mov', shots: [{ media: 'clip30.mp4', in: 0, out: 1 }] });
  fs.mkdirSync(path.join(work, 'out'));
  fs.copyFileSync(media['hlg.mov'], path.join(work, 'out', 'ending-final.mov'));
  await look();
  const v = await versionOf(path.join('sheets', 'ending-v4.json'));
  assert.deepEqual([v.preview.status, v.preview.as_is], ['ready', false]);
  assert.match(v.preview.line, /Made into a movie a browser plays, on this Mac/);
  const made = fs.readdirSync(path.join(dataDir, 'work-folders', 'previews'));
  assert.equal(made.length, 1);
  const got = await signed(v.preview.url);
  assert.deepEqual([got.status, got.headers['content-type']], [200, 'video/mp4']);
  assert.ok(got.body.equals(fs.readFileSync(path.join(dataDir, 'work-folders', 'previews', made[0]))));
  // A preview named outside the folder is not used.
  save('sheets/ending-v5.json', { part: 'Ending', version: 'v5', preview: media['clip30.mp4'], shots: [{ media: 'clip30.mp4', in: 0, out: 1 }] });
  save('sheets/ending-v6.json', { part: 'Ending', version: 'v6', preview: '../../etc/x.mp4', shots: [{ media: 'clip30.mp4', in: 0, out: 1 }] });
  await look();
  assert.equal((await versionOf(path.join('sheets', 'ending-v5.json'))).preview, null);
  assert.equal((await versionOf(path.join('sheets', 'ending-v6.json'))).preview, null);
});

test('versions that play one movie share one copy of it, and a copy nothing plays any more goes', async () => {
  const dir = path.join(dataDir, 'work-folders', 'previews');
  const before = new Set(fs.readdirSync(dir));
  const mine = () => fs.readdirSync(dir).filter((f) => !before.has(f));
  const movie = path.join(work, 'out', 'credits-now.mov');
  fs.copyFileSync(media['hlg.mov'], movie);
  asOld(movie, 3);
  for (const n of [1, 2, 3]) save(`sheets/credits-v${n}.json`, { part: 'Credits', version: `v${n}`, preview: 'out/credits-now.mov', shots: [{ media: 'clip30.mp4', in: 0, out: 1 }] });
  await look();
  const each = async () => { for (const n of [1, 2, 3]) { const v = await versionOf(path.join('sheets', `credits-v${n}.json`)); assert.equal(v.preview.status, 'ready'); assert.equal((await signed(v.preview.url)).status, 200); } };
  await each();
  assert.equal(mine().length, 1, 'three versions, one copy');
  const first = mine()[0];
  // The movie is saved again: its copy is a new one, and the one of before and what a stop left behind are gone.
  fs.writeFileSync(path.join(dir, `${first}.part-1-00000000.mp4`), 'half');
  asOld(movie, 2);
  await look();
  await each();
  assert.equal(mine().length, 1);
  assert.notEqual(mine()[0], first);
});

test('the picture of a version comes out of its own movie, whatever cut0 has of its clips', async () => {
  // None of its clips is read in, and its movie fades in from black.
  save('sheets/ending-v7.json', { part: 'Ending', version: 'v7', shots: [{ media: 'never-read-in.mp4', in: 0, out: 1 }] });
  const movie = path.join(work, 'sheets', 'ending-v7-preview.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-i', media['clip30.mp4'], '-vf', 'drawbox=c=black:t=fill:enable=lt(t\\,0.5)', '-an', movie]);
  d.workFolders.tick();
  const v = (await folders()).versions.find((x) => x.file.endsWith('ending-v7.json'));
  // Named from the first moment, while the movie is still being checked.
  assert.deepEqual((await optionOf(v.branch)).preview.still, { movie: previewId(v.id) });
  await look();
  const o = await optionOf(v.branch);
  assert.deepEqual([o.preview.status, o.preview.still], ['ready', { movie: o.preview.id }]);
  const given = await stillOf(o);
  assert.equal(given.status, 'ready', JSON.stringify(given));
  const pic = await signed(given.url);
  assert.deepEqual([pic.status, pic.headers['content-type']], [200, 'image/jpeg']);
  const jpg = path.join(tmpDir('wf-pic'), 'first.jpg');
  fs.writeFileSync(jpg, pic.body);
  const grey = execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', jpg, '-vf', 'scale=1:1', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']);
  assert.ok(grey[0] > 30, `not the black it fades in from (${grey[0]})`);
  // Nobody but the owner.
  assert.equal((await signed(given.url.replace(/\?.*/, ''))).status, 401);
  const lane = await mint(d, 'picture-reader', ['read']);
  assert.equal((await request(`${d.api}${given.url.replace(/\?.*/, '')}`, { headers: bearer(lane) })).status, 403);
  // A movie that cannot be played has none: the first shot cut0 has the clip of stands in.
  save('sheets/ending-v8.json', { part: 'Ending', version: 'v8', shots: [{ media: 'never-read-in.mp4', in: 0, out: 1 }, { media: 'clip30.mp4', in: 1, out: 2 }] });
  fs.writeFileSync(path.join(work, 'sheets', 'ending-v8-preview.mp4'), 'no movie at all');
  await look();
  const bad = await optionOf((await versionOf(path.join('sheets', 'ending-v8.json'))).branch);
  assert.deepEqual([bad.preview.status, bad.preview.still], ['failed', { project: 'film', recipe: 'range', of: { asset: ids.c30, in: 1, out: 1.5 } }]);
  assert.equal((await stillOf(bad)).status, 'ready');
  // Saved again as a real one, the picture is out of the movie again (and neither is a problem to list).
  for (const n of [7, 8]) fs.copyFileSync(media['clip30.mp4'], path.join(work, 'sheets', `ending-v${n}-preview.mp4`));
  await look();
  assert.deepEqual((await optionOf(bad.branch)).preview.still, { movie: bad.preview.id });
});

// ---------- changes ----------

test('a changed file updates the same version with its history kept; a removed file leaves it as it was', async () => {
  const rel = path.join('sheets', 'opening-v12.json');
  const first = await versionOf(rel);
  const count = branches().length;
  const doc = openingV12();
  doc.shots[0].why = 'WHY-CHANGED';
  doc.shots.push({ num: '3', media: 'clip30.mp4', in: 2, out: 3, what: 'the last look', why: 'WHY-ADDED', join: 'fade' });
  save('sheets/opening-v12.json', doc);
  await look();
  const second = await versionOf(rel);
  assert.deepEqual([second.id, second.branch, second.revisions, second.shots], [first.id, first.branch, 2, 3]);
  assert.equal(branches().length, count, 'no second version');
  assert.deepEqual((await shotsOf(first.branch)).shots.map((s) => s.why), ['WHY-CHANGED', 'WHY-FIRST-TOUCH', 'WHY-ADDED']);
  assert.equal((await optionOf(first.branch)).followed.revisions, 2);
  // Its history: one event for each state of the file.
  const states = d.store.db.prepare('SELECT o.value AS value, e.kind AS kind, e.actor AS actor FROM observations o JOIN events e ON e.id = o.event WHERE o.name = ? ORDER BY o.event').all(OBSERVATION)
    .map((r) => ({ ...JSON.parse(r.value), kind: r.kind, actor: r.actor })).filter((x) => x.id === first.id);
  assert.deepEqual(states.map((x) => [x.kind, x.actor, x.shots.length, x.shots[0].why]), [['observation', 'cut0.work-folder', 2, 'WHY-SETS-THE-PLACE'], ['observation', 'cut0.work-folder', 3, 'WHY-CHANGED']]);
  // Saved again with the same bytes: nothing is written.
  const n = events();
  save('sheets/opening-v12.json', doc);
  await look();
  assert.equal(events(), n);
  // Removed: the version stays as it last was.
  fs.rmSync(path.join(work, rel));
  await look();
  assert.equal(events(), n);
  const gone = await versionOf(rel);
  assert.deepEqual([gone.branch, gone.revisions, gone.shots], [first.branch, 2, 3]);
  assert.equal((await shotsOf(first.branch)).shots.length, 3);
  assert.equal((await optionOf(first.branch)).label, 'Opening v12');
  assert.equal(d.store.verifyChain().ok, true);
});

test('a restart reads nothing twice, with or without its state file', async () => {
  const n = written();
  const count = branches().length;
  const found = (await folders()).versions.length;
  await d.stop();
  d = await startTestDaemon('wf', { dataDir, workFolders: false, workFoldersSettleMs: 0, claudeProjects: claudeRoot, claudeCode: false, fcpWatch: false });
  await look();
  assert.deepEqual([written(), branches().length, (await folders()).versions.length], [n, count, found]);
  await d.stop();
  // A state file an older reader left: each file is read once more, and a file that says nothing
  // new to the newer reader writes nothing.
  const stateFile = path.join(dataDir, 'work-folders', 'state.json');
  const old = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.ok(Object.values(old.files).length > 0 && Object.values(old.files).every((f) => f.r === READER));
  for (const f of Object.values(old.files)) delete f.r;
  // A movie that plays and was never checked (cut0 stopped first, or an older cut0 made it ready)
  // is checked now, and that writes no event either.
  const ready = Object.values(old.previews).filter((p) => p.status === 'ready');
  assert.ok(ready.length > 0 && ready.every((p) => p.checks?.status === 'done'));
  for (const p of ready) delete p.checks;
  fs.writeFileSync(stateFile, JSON.stringify(old));
  d = await startTestDaemon('wf', { dataDir, workFolders: false, workFoldersSettleMs: 0, claudeProjects: claudeRoot, claudeCode: false, fcpWatch: false });
  await look();
  assert.deepEqual([written(), branches().length, (await folders()).versions.length], [n, count, found]);
  assert.ok((await folders()).versions.filter((v) => v.preview?.status === 'ready').every((v) => v.movie_checks.status === 'done'));
  await d.stop();
  assert.ok(Object.values(JSON.parse(fs.readFileSync(stateFile, 'utf8')).files).every((f) => f.r === READER));
  fs.rmSync(path.join(dataDir, 'work-folders', 'state.json'));
  d = await startTestDaemon('wf', { dataDir, workFolders: false, workFoldersSettleMs: 0, claudeProjects: claudeRoot, claudeCode: false, fcpWatch: false });
  await look();
  assert.deepEqual([written(), branches().length, (await folders()).versions.length], [n, count, found], 'the folders and the log rebuild it with no second version');
  assert.equal((await versionOf(path.join('sheets', 'act-b-v1.json'))).preview.status, 'ready');
});

test('a save shows up within five seconds, with no call from anyone', async () => {
  const live = tmpDir('wf-live');
  const liveData = tmpDir('wf-live-data');
  const e = await startTestDaemon('wf-live', { dataDir: liveData, claudeCode: false, fcpWatch: false });
  try {
    e.store.createProject(DAEMON, { id: 'film', title: 'Film' });
    assert.equal((await ownerPost(e, 'scene', { project: 'film', action: 'add', name: 'Opening' })).status, 201);
    assert.equal((await ownerPost(e, 'work_folder', { project: 'film', folder: live, on: true })).status, 201);
    await waitFor(async () => (await boardGet(e, '/api/board/work-folders')).json.folders.length === 1, { timeoutMs: 5000 });
    const t0 = Date.now();
    fs.writeFileSync(path.join(live, 'opening-v1.json'), JSON.stringify(openingV12()));
    fs.copyFileSync(media['clip30.mp4'], path.join(live, 'opening-v1-preview.mp4'));
    await waitFor(async () => {
      const v = (await boardGet(e, '/api/board/work-folders')).json.versions[0];
      return v?.branch && v.preview?.status === 'ready';
    }, { timeoutMs: 5000, everyMs: 50 });
    assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
  } finally { await e.stop(); }
});

// ---------- problems ----------

test('a file that looks like a version and cannot be used is listed with a plain reason, never skipped in silence', async () => {
  save('bad/opening-v7.json', '{"title": "OPENING v7", "shots": [ {"media": "clip30.mp4", "in": 0,');
  save('bad/opening-v8.json', { title: 'OPENING v8', shots: [] });
  save('bad/opening-v9.json', { title: 'OPENING v9', shots: [{ media: 'clip30.mp4', in: 2, out: 1 }] });
  save('bad/opening-v10.json', { title: 'OPENING v10', shots: [{ media: 'clip30.mp4', in: 0, out: 400 }] });
  save('bad/whole-v1.json', { part: 'film', version: 'v1', shots: [{ media: 'clip30.mp4', in: 0, out: 1 }] });
  const count = branches().length;
  await look();
  const r = await folders();
  const reason = (file) => r.problems.find((p) => p.file === path.join('bad', file))?.reason ?? null;
  assert.match(reason('opening-v7.json'), /not valid JSON/);
  assert.match(reason('opening-v8.json'), /no shots/);
  assert.match(reason('opening-v9.json'), /none of its shots can be used \(shot 1: the file gives this shot an out \(1\) before its in \(2\)\)/);
  // One of the film itself is in a part of its own.
  assert.deepEqual([reason('whole-v1.json'), r.versions.find((x) => x.file === path.join('bad', 'whole-v1.json')).scene_name], [null, 'The whole film']);
  // Shots the store refuses as a cut of its own clips do not cost the version: it is kept without
  // one, and what was refused is said on it.
  assert.equal(reason('opening-v10.json'), null);
  const kept = r.versions.find((x) => x.file === path.join('bad', 'opening-v10.json'));
  assert.match(kept.branch, /^b\d+$/);
  assert.match(kept.refused, /^cut0 plays this version from its movie only, not from its own clips: \S/);
  assert.deepEqual(d.store.getBranch(kept.branch).ranges, []);
  assert.equal(branches().length, count + 2, 'no other became a version of a part');
  assert.match(r.line, /3 problems\.$/);
  assert.ok(r.problems.every((p) => p.id === null || /^wf[0-9a-f]{12}$/.test(p.id)), 'each problem file has an id');
  assert.ok(r.problems.every((p) => p.folder === work && p.project === 'film'));
  // Looked at again, nothing more is written: a problem is not an event each look.
  const n = events();
  await look();
  await look();
  assert.equal(events(), n);
  // Mended, it becomes a version and its problem goes.
  save('bad/opening-v8.json', openingV12({ title: 'OPENING v8' }));
  await look();
  const now = await folders();
  assert.equal(now.problems.some((p) => p.file === path.join('bad', 'opening-v8.json')), false);
  assert.match((await versionOf(path.join('bad', 'opening-v8.json'))).branch, /^b\d+$/);
  // A folder that is gone is said, too.
  const lost = tmpDir('wf-lost');
  ok(await ownerPost(d, 'work_folder', { project: 'film', folder: lost, on: true }));
  fs.rmSync(lost, { recursive: true });
  await look();
  assert.ok((await folders()).problems.some((p) => p.folder === lost && p.file === null && p.kind === 'gone' && /the folder is gone/.test(p.reason)));
  ok(await ownerPost(d, 'work_folder', { project: 'film', folder: lost, on: false }));
  await look();
  assert.equal((await folders()).problems.some((p) => p.folder === lost), false);
});

// ---------- the Final Cut tie ----------

test('a version is tied to the Final Cut project of its name, or the one the file names', async () => {
  save('fcp/act-b-v2.json', { title: 'ACT B v2', shots: [{ media: 'clip30.mp4', in: 0, out: 1, what: 'a', why: 'b' }] });
  await look();
  const early = await versionOf(path.join('fcp', 'act-b-v2.json'));
  assert.equal(early.fcp, null, 'no library read yet');
  // The library read arrives: two projects, by name.
  const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const { assets, items } = recordsOf(fcpDoc(), { keepNames: true, files: {} });
  const run = d.store.startRun(env, 'film', { params: { library: 'WF-LIB', digest: 'wf-1', names: true } });
  for (const a of assets) d.store.recordAsset(env, 'film', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(run, items);
  save('fcp/act-b-v3.json', { part: 'Act B', version: 'v3', fcp: 'Opening Final', shots: [{ media: 'clip30.mp4', in: 0, out: 1 }] });
  save('fcp/opening-final.json', { part: 'opening', version: 'final', shots: [{ media: 'clip30.mp4', in: 0, out: 1 }] });
  save('fcp/ending-v7.json', { part: 'Ending', version: 'v7', fcp: 'No Such Project', shots: [{ media: 'clip30.mp4', in: 0, out: 1 }] });
  await look();
  // Made before the read: tied by a new state of the version (its record stays as it was made).
  const late = await versionOf(path.join('fcp', 'act-b-v2.json'));
  assert.deepEqual([late.fcp, late.revisions, late.branch], [{ sequence: sequenceAssetId('PROJ-ACTB2'), name: 'Act B v2' }, 2, early.branch]);
  // Made after it: the tie is on the version's record, as a part made from the library read has it.
  const named = await versionOf(path.join('fcp', 'act-b-v3.json'));
  assert.deepEqual(named.fcp, { sequence: sequenceAssetId('PROJ-FINAL'), name: 'Opening Final' }, 'the project the file names');
  const b = d.store.getBranch(named.branch);
  assert.deepEqual([b.sequence, b.ranges.length, b.ranges[0].asset, b.state], [sequenceAssetId('PROJ-FINAL'), 1, sequenceAssetId('PROJ-FINAL'), 'done']);
  assert.equal((await optionOf(named.branch)).sequence, sequenceAssetId('PROJ-FINAL'));
  const same = await versionOf(path.join('fcp', 'opening-final.json'));
  assert.equal(same.fcp.name, 'Opening Final', 'the project named as the version');
  assert.equal(d.store.getBranch(same.branch).sequence, sequenceAssetId('PROJ-FINAL'));
  assert.equal((await versionOf(path.join('fcp', 'ending-v7.json'))).fcp, null, 'a name no project carries ties nothing');
  // Its shots are still the file's.
  assert.equal((await shotsOf(named.branch)).shots[0].clip, ids.c30);
  const n = events();
  await look();
  assert.equal(events(), n, 'tied once');
  assert.equal(d.store.verifyChain().ok, true);
});

// ---------- files as a chat writes them ----------

test('a file as a chat writes it: why, join and peak null on every shot, clips named by the start of their id, a part with a dash, the movie in another folder', async () => {
  assert.equal((await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'Act A' })).status, 201);
  const actA = d.store.sceneRows('film').find((r) => r.name === 'Act A').id;
  // Two made-up clips whose ids start with the same eight characters.
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const twins = ['adeadbee000000001', 'adeadbee000000002'];
  twins.forEach((id, i) => d.store.recordAsset(probe, 'film', { id, path: path.join(tmpDir('wf-twins'), `twin-${i + 1}.mov`), type: 'video', probe: { duration: 5 + i, rate: '25', width: 320, height: 180 } }));
  const before = (await folders()).no_why;
  // Each shot's place: ten frames, one after the other, the first twelve frames into the part.
  const shot = (num, media, tin, tout, what) => ({ num: String(num), rec: [num * 10 + 2, num * 10 + 12], media, in: tin, peak: null, out: tout, what, why: null, join: null, keep: true });
  save('sheets/act-a-v13.json', {
    title: 'ACT A v13', sub: 'the second pass, tighter', cols: 5,
    shots: [
      shot(1, ids.c30.slice(0, 8), 0.5, 1.5, 'the ridge'),
      shot(2, ids.c25.slice(0, 8).toUpperCase(), 1, 2, 'boots'),
      shot(3, 'black', 0, 0.5, 'black'),
      shot(4, 'adeadbee', 1, 2, 'one of two'),
      shot(5, twins[1], 1, 2, 'a twin by its whole id'),
      shot(6, 'clip30', 2, 3, 'by its name'),
    ],
  });
  // Its movie lies in another folder under the same root.
  fs.mkdirSync(path.join(work, 'renders'), { recursive: true });
  fs.copyFileSync(media['clip30.mp4'], path.join(work, 'renders', 'act-a-v13-preview.mp4'));
  await look();
  const all = await folders();
  const v = all.versions.find((x) => x.file === path.join('sheets', 'act-a-v13.json'));
  assert.deepEqual([v.part, v.version, v.scene, v.shots, v.missing, v.whys], ['act-a', 'v13', actA, 6, 2, 0], 'taken in under the part its name gives, with no why at all');
  assert.equal(all.problems.some((p) => p.file === v.file), false, 'a shot with no why, join or peak is not a problem');
  assert.deepEqual(v.left_out, ['cols']);
  // The board read counts the versions that say why on no shot, as a plain number.
  assert.equal(all.no_why, before + 1);
  assert.equal(all.no_why, all.versions.filter((x) => x.whys + x.whys_carried === 0).length, 'a version with no reason on any shot, written or carried');
  assert.ok(all.line.includes(`(${before + 1} with no why on any shot)`), all.line);
  assert.deepEqual([v.preview.status, v.preview.as_is], ['ready', true]);
  const r = await shotsOf(v.branch);
  assert.deepEqual(r.shots.map((s) => [s.row, s.clip, s.missing === true, s.what, s.why, s.join, s.method, s.peak_s]), [
    ['1', ids.c30, false, 'the ridge', null, null, null, null],
    ['2', ids.c25, false, 'boots', null, null, null, null],
    ['3', null, true, 'black', null, null, null, null],
    ['4', null, true, 'one of two', null, null, null, null],
    ['5', twins[1], false, 'a twin by its whole id', null, null, null, null],
    ['6', ids.c30, false, 'by its name', null, null, null, null],
  ]);
  assert.deepEqual([r.shots[2].missing_line, r.shots[3].missing_line], ['cut0 does not have this piece', 'more than one clip in cut0 answers to this name, so none was picked'], 'two clips that start alike: none is picked');
  assert.deepEqual([r.whys, r.line, r.total_shots, r.missing_shots], [0, 'the second pass, tighter', 6, 2]);
  assert.equal(r.preview.status, 'ready');
  // The file gives no fps: its rec frames count in the project's own rate from its Final Cut read
  // (25 here). The version starts twelve frames into its part; a piece cut0 lacks keeps its place.
  assert.deepEqual([r.placed_by, r.fps, r.fps_from, r.start_s, r.end_s, r.duration_s, r.preview_from_s], ['rec', 25, 'final cut', 0.48, 2.88, 2.4, 0]);
  assert.deepEqual(r.shots.map((s) => [s.part_in_s, s.part_out_s, s.film_in_s, s.film_out_s, s.duration_s, s.movie_in_s]), [
    [0.48, 0.88, 0, 0.4, 0.4, 0.48], [0.88, 1.28, 0.4, 0.8, 0.4, 0.88], [1.28, 1.68, 0.8, 1.2, 0.4, 1.28],
    [1.68, 2.08, 1.2, 1.6, 0.4, 1.68], [2.08, 2.48, 1.6, 2, 0.4, 2.08], [2.48, 2.88, 2, 2.4, 0.4, 2.48],
  ]);
  assert.deepEqual([r.shots[0].source_in_s, r.shots[0].source_out_s], [0.5, 1.5], 'the source range stays as the file gives it');
  assert.deepEqual([v.start_s, v.length_s, v.fps, v.fps_from], [0.48, 2.4, 25, 'final cut']);
  assert.equal((await optionOf(v.branch)).followed.whys, 0);
});

// ---------- one shot that cannot be used ----------

test('one shot that cannot be used does not cost the version: it stays in its place, marked, and film times stop where a length is not known', async () => {
  save('odd/ending-v3.json', {
    part: 'Ending', version: 'v3', line: 'ends on black',
    shots: [
      { media: 'clip30.mp4', in: 0, out: 1, what: 'the wide', why: 'WHY-A' },
      { in: 0, out: 1, what: 'no piece named' },
      { media: 'black', in: null, out: null, what: 'black' },
      { media: 'clip25.mov', in: 1, out: 1, what: 'a held frame' },
      { media: 'clip25.mov', in: 2, out: 1.5, what: 'backwards' },
      'not a shot',
      { media: 'clip25.mov', in: 0.5, out: 1.5, what: 'boots', why: 'WHY-B' },
    ],
  });
  save('odd/ending-v4.json', { part: 'Ending', version: 'v4', shots: [{ media: 'black' }, { media: 'clip25.mov', in: 1, out: 1 }] });
  await look();
  const all = await folders();
  const v = all.versions.find((x) => x.file === path.join('odd', 'ending-v3.json'));
  assert.match(v.branch, /^b\d+$/, 'the version is taken in');
  assert.deepEqual([v.scene, v.shots, v.missing, v.unusable, v.whys], [scenes.Ending, 7, 5, 5, 2]);
  assert.equal(all.problems.some((p) => p.file === v.file), false, 'it is not a problem');
  const r = await shotsOf(v.branch);
  assert.deepEqual(r.shots.map((s) => [s.index, s.clip, s.missing === true, s.unusable === true, s.source_in_s, s.source_out_s, s.duration_s, s.film_in_s, s.film_out_s]), [
    [1, ids.c30, false, false, 0, 1, 1, 0, 1],
    [2, null, true, true, 0, 1, 1, 1, 2],
    [3, null, true, true, null, null, null, 2, null],
    [4, ids.c25, true, true, null, null, null, null, null],
    [5, ids.c25, true, true, null, null, null, null, null],
    [6, null, true, true, null, null, null, null, null],
    [7, ids.c25, false, false, 0.5, 1.5, 1, null, null],
  ], 'each shot in its place; no film time is given once a length is not known');
  assert.deepEqual(r.shots.slice(1, 6).map((s) => s.missing_line), [
    'the file names no piece for this shot',
    'the file gives this shot no in and out',
    'the file gives this shot the same in and out (1), so it has no length',
    'the file gives this shot an out (1.5) before its in (2)',
    'the file holds no readable shot here',
  ]);
  assert.deepEqual(r.shots.map((s) => s.what), ['the wide', 'no piece named', 'black', 'a held frame', 'backwards', null, 'boots']);
  assert.deepEqual([r.duration_s, r.total_shots, r.missing_shots, r.unusable_shots, r.whys], [null, 7, 5, 5, 2]);
  assert.match(r.summary, /^7 shots in the order the file gives them; film times stop at shot 3, which has no length in the file, so the length of the version is not known from its shots; the file does not say enough about 5 of them to use them[;.]/);
  assert.equal(r.shots[6].sample_still.of.asset, ids.c25, 'a shot that can be used still has its still');
  assert.equal(r.shots[3].sample_still, undefined);
  // The record claims no length and no cut of cut0's clips.
  const b = d.store.getBranch(v.branch);
  assert.deepEqual([b.ranges, b.duration_s ?? null, b.state], [[], null, 'not built']);
  assert.equal((await optionOf(v.branch)).followed.unusable, 5);
  // A file with no shot at all that can be used is a problem, with the first fault named.
  assert.match(all.problems.find((p) => p.file === path.join('odd', 'ending-v4.json')).reason, /^none of its 2 shots can be used \(shot 1: the file gives this shot no in and out\)$/);
  assert.equal(all.versions.some((x) => x.file === path.join('odd', 'ending-v4.json')), false);
  const n = events();
  await look();
  assert.equal(events(), n, 'nothing more is written on the next look');
});

// ---------- the live stream ----------

test('the live stream says when a followed version appears or changes and when a file cannot be used, with no path', async () => {
  const chunks = [];
  const out = new Writable({ write(c, enc, cb) { chunks.push(c.toString('utf8')); cb(); } });
  const messages = () => chunks.join('').split('\n\n').filter((b) => b && !b.startsWith(':'))
    .map((b) => Object.fromEntries(b.split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)])));
  const states = () => messages().filter((m) => m.event === 'work_folders');
  const last = () => JSON.parse(states().at(-1).data);
  d.stream.attach(out);
  try {
    // On connect: the state as the board read counts it.
    await waitFor(() => states().length === 1);
    const r0 = await folders();
    const s0 = last();
    assert.deepEqual([s0.on, s0.versions, s0.problems, s0.no_why, s0.line], [r0.folders.filter((f) => f.on).length, r0.versions.length, r0.problems.length, r0.no_why, r0.line]);
    assert.match(s0.mark, /^[0-9a-f]{12}$/);
    assert.equal(states()[0].id, undefined, 'a state carries no id: it replaces what the board holds');
    // A version appears.
    save('stream/opening-s1.json', { title: 'OPENING s1', shots: [{ media: 'clip30.mp4', in: 0, out: 1, what: 'a', why: 'b' }] });
    await look();
    await waitFor(() => states().length === 2);
    const s1 = last();
    const v1 = await versionOf(path.join('stream', 'opening-s1.json'));
    assert.deepEqual([s1.versions, s1.problems], [s0.versions + 1, s0.problems]);
    assert.deepEqual(s1.newest[0], { id: v1.id, project: 'film', branch: v1.branch, part: 'opening', version: 's1', revisions: 1, changed: v1.changed, preview: null, checks: null, compare: null });
    assert.notEqual(s1.mark, s0.mark);
    // It changes: the same version, one more state of it.
    save('stream/opening-s1.json', { title: 'OPENING s1', shots: [{ media: 'clip30.mp4', in: 0, out: 2, what: 'a longer one', why: 'b' }] });
    await look();
    await waitFor(() => states().length === 3);
    const s2 = last();
    assert.deepEqual([s2.versions, s2.newest[0].id, s2.newest[0].revisions], [s1.versions, v1.id, 2]);
    assert.notEqual(s2.mark, s1.mark);
    // Its movie is found: the state says it is ready.
    fs.copyFileSync(media['clip30.mp4'], path.join(work, 'stream', 'opening-s1-preview.mp4'));
    await look();
    await waitFor(() => states().length >= 4 && last().newest[0].preview === 'ready');
    // A file that cannot be used appears.
    const seen = states().length;
    save('stream/opening-s2.json', '{"title": "OPENING s2", "shots": [ {"media": ');
    await look();
    await waitFor(() => states().length === seen + 1);
    const s3 = last();
    assert.equal(s3.problems, s0.problems + 1);
    const bad = s3.problem_list.find((p) => p.id === versionId(fs.realpathSync(work), path.join('stream', 'opening-s2.json')));
    assert.deepEqual([bad.project, /not valid JSON/.test(bad.reason)], ['film', true]);
    assert.ok(s3.newest.length <= 20 && s3.problem_list.length <= 20);
    // A look that finds nothing new sends nothing.
    await look();
    await look();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(states().length, seen + 1);
    // No path and no file name goes out.
    const sent = states().map((m) => m.data).join('\n');
    for (const word of [work, fs.realpathSync(work), 'opening-s1.json', 'opening-s2.json', 'opening-s1-preview.mp4', 'clip30.mp4']) assert.ok(!sent.includes(word), word);
  } finally { out.destroy(); }
});

// ---------- rec, fps and where the movie starts ----------

test('rec places each shot in its part: the file\'s fps, a start that is not 0, times from the part and from the first shot, and rec wins over out minus in', async () => {
  const fps = 24000 / 1001;
  const at = (frames) => Math.round((frames / fps) * 1e6) / 1e6;
  const doc = (extra = {}) => ({
    part: 'Ending', version: 'r1', fps: '24000/1001', line: 'starts late', ...extra,
    shots: [
      { media: 'clip30.mp4', in: 0.5, out: 1.5, rec: [140, 164], what: 'as long as its place' },
      { media: 'clip25.mov', in: 1, out: 2.5, rec: [164, 188], what: 'a source range longer than its place' },
      { media: 'clip25.mov', in: 1, out: 1, rec: [188, 200], what: 'no length in its in and out' },
      { media: 'rendered', in: 0, out: 0.5, rec: [200, 212], what: 'a rendered piece' },
    ],
  });
  save('rec/ending-r1.json', doc());
  await look();
  const v = await versionOf(path.join('rec', 'ending-r1.json'));
  assert.match(v.branch, /^b\d+$/);
  assert.deepEqual([v.start_s, v.length_s, v.fps, v.fps_from, v.rec_line ?? null], [at(140), at(72), Math.round(fps * 1e6) / 1e6, 'file', null]);
  const r = await shotsOf(v.branch);
  assert.deepEqual([r.placed_by, r.fps, r.fps_from, r.start_s, r.end_s, r.duration_s, r.preview_from_s], ['rec', v.fps, 'file', at(140), at(212), at(72), 0]);
  assert.deepEqual(r.shots.map((s) => [s.part_in_s, s.part_out_s, s.film_in_s, s.film_out_s, s.duration_s]), [
    [at(140), at(164), 0, at(24), at(24)],
    [at(164), at(188), at(24), at(48), at(24)],
    [at(188), at(200), at(48), at(60), at(12)],
    [at(200), at(212), at(60), at(72), at(12)],
  ], 'a shot\'s length and times are its place\'s, whatever its in and out');
  assert.deepEqual(r.shots.map((s) => [s.part_in_frame, s.part_out_frame, s.film_in_frame, s.film_out_frame, s.film_frames]), [[140, 164, 0, 24, 24], [164, 188, 24, 48, 24], [188, 200, 48, 60, 12], [200, 212, 60, 72, 12]]);
  assert.deepEqual(r.shots.map((s) => [s.source_in_s, s.source_out_s]), [[0.5, 1.5], [1, 2.5], [null, null], [0, 0.5]]);
  // The shot with no length in its in and out keeps its warning, and its place; so does a piece
  // cut0 does not have.
  assert.deepEqual(r.shots.map((s) => [s.missing === true, s.unusable === true, s.missing_line ?? null]), [
    [false, false, null], [false, false, null],
    [true, true, 'the file gives this shot the same in and out (1), so it has no length'],
    [true, false, 'cut0 does not have this piece'],
  ]);
  // In the movie: the movie begins at the start of the part unless the file says otherwise.
  assert.deepEqual(r.shots.map((s) => [s.movie_in_s, s.movie_out_s]), [[at(140), at(164)], [at(164), at(188)], [at(188), at(200)], [at(200), at(212)]]);
  assert.match(r.summary, new RegExp(`^4 shots in the order the file gives them \\(${at(72)} s\\), placed by their rec frames at ${v.fps} frames a second \\(the file gives the rate\\), starting ${at(140)} s into the part; `));
  // The record claims the length of the places, and no cut of cut0's clips.
  const b = d.store.getBranch(v.branch);
  assert.deepEqual([b.ranges, b.duration_s, b.state], [[], at(72), 'not built']);
  // The file says where its movie begins: the same version, its shots that much earlier in the movie.
  save('rec/ending-r1.json', doc({ preview_from_s: 5 }));
  await look();
  const again = await shotsOf(v.branch);
  assert.deepEqual([again.followed.revisions, again.preview_from_s, again.shots[0].movie_in_s, again.shots[0].part_in_s], [2, 5, Math.round((at(140) - 5) * 1e6) / 1e6, at(140)]);
  // The movie may run before the first shot and after the last: no shot is given for those times,
  // and nothing is a problem.
  fs.mkdirSync(path.join(work, 'rec', 'out'), { recursive: true });
  fs.copyFileSync(media['clip30.mp4'], path.join(work, 'rec', 'out', 'ending-r1-preview.mp4'));
  await look();
  const all = await folders();
  const now = all.versions.find((x) => x.file === v.file);
  assert.equal(now.preview.status, 'ready');
  assert.ok(now.preview.duration_s > again.shots.at(-1).movie_out_s, 'the movie runs on after the last shot');
  assert.equal(all.problems.some((p) => p.file === v.file), false);
  assert.equal((await shotsOf(v.branch)).total_shots, 4);
});

test('with rec, cut0 plays a version from its own clips only when each shot\'s source range is as long as its place', async () => {
  const two = (out) => ({
    part: 'Ending', fps: 25,
    shots: [{ media: 'clip30.mp4', in: 0, out, rec: [0, 25], what: 'a' }, { media: 'clip25.mov', in: 1, out: 2, rec: [25, 50], what: 'b' }],
  });
  save('rec/ending-r2.json', { ...two(1), version: 'r2' });
  save('rec/ending-r3.json', { ...two(1.4), version: 'r3' });
  await look();
  const fit = await versionOf(path.join('rec', 'ending-r2.json'));
  const b2 = d.store.getBranch(fit.branch);
  assert.deepEqual([b2.ranges.length, b2.state, fit.refused ?? null], [2, 'done', null]);
  assert.deepEqual(b2.ranges.map((x) => [x.asset, readTime(x.in).toNumber(), readTime(x.out).toNumber()]), [[ids.c30, 0, 1], [ids.c25, 1, 2]]);
  const long = await versionOf(path.join('rec', 'ending-r3.json'));
  const b3 = d.store.getBranch(long.branch);
  assert.deepEqual([b3.ranges, b3.duration_s, b3.state], [[], 2, 'not built'], 'the length is the places\', not the source ranges\'');
  assert.match(long.refused, /^cut0 plays this version from its movie only, not from its own clips: the places of its shots \(rec\) and their source ranges \(in and out\) differ in length/);
  assert.deepEqual((await shotsOf(long.branch)).shots.map((s) => [s.duration_s, s.source_out_s]), [[1, 1.4], [1, 2]]);
});

test('rec cannot be placed without a frame rate or on every shot: lengths then come from out minus in, and the read says why', async () => {
  // A project with no Final Cut read, and a file with no fps.
  const work2 = tmpDir('wf-work2');
  assert.equal((await ownerPost(d, 'scene', { project: 'other', action: 'add', name: 'Opening' })).status, 201);
  assert.equal((await ownerPost(d, 'work_folder', { project: 'other', folder: work2, on: true })).status, 201);
  try {
    fs.writeFileSync(path.join(work2, 'opening-n1.json'), JSON.stringify({ shots: [{ media: 'x', in: 0, out: 1, rec: [12, 30], what: 'a' }, { media: 'y', in: 2, out: 2.5, rec: [30, 60], what: 'b' }] }));
    await look();
    const read = ok(await boardGet(d, '/api/board/work-folders?project=other'));
    const v = read.versions.find((x) => x.file === 'opening-n1.json');
    assert.match(v.rec_line, /^the file gives no fps and this project has no frame rate of its own from Final Cut, so the shots are placed by their in and out$/);
    assert.deepEqual([v.start_s ?? null, v.fps ?? null], [null, null]);
    const r = ok(await boardGet(d, `/api/board/shots?project=other&version=${v.branch}`));
    assert.deepEqual([r.placed_by, r.start_s, r.end_s, r.duration_s, r.fps ?? null, r.rec_line], ['in and out', null, null, 1.5, null, v.rec_line]);
    assert.deepEqual(r.shots.map((s) => [s.part_in_s, s.film_in_s, s.film_out_s, s.duration_s, s.movie_in_s]), [[null, 0, 1, 1, null], [null, 1, 1.5, 0.5, null]], 'as before rec was read');
    assert.ok(r.summary.includes(v.rec_line), r.summary);
    assert.equal(read.problems.some((p) => p.file === 'opening-n1.json'), false, 'it is said on the version, and is no problem');
  } finally {
    assert.equal((await ownerPost(d, 'work_folder', { project: 'other', folder: work2, on: false })).status, 201);
    await look();
  }
  // A file with fps where one shot gives no rec.
  save('rec/ending-r4.json', { part: 'Ending', version: 'r4', fps: 25, shots: [{ media: 'clip30.mp4', in: 0, out: 1, rec: [0, 25] }, { media: 'clip25.mov', in: 1, out: 2 }] });
  // A file whose rec frames leave a gap: they still place the shots, and the read says so.
  save('rec/ending-r5.json', { part: 'Ending', version: 'r5', fps: 25, shots: [{ media: 'clip30.mp4', in: 0, out: 1, rec: [0, 25] }, { media: 'clip25.mov', in: 1, out: 2, rec: [50, 75] }] });
  await look();
  const part = await shotsOf((await versionOf(path.join('rec', 'ending-r4.json'))).branch);
  assert.deepEqual([part.placed_by, part.rec_line, part.duration_s], ['in and out', 'shot 2 gives no rec that can be read, so the shots are placed by their in and out', 2]);
  const gap = await shotsOf((await versionOf(path.join('rec', 'ending-r5.json'))).branch);
  assert.deepEqual([gap.placed_by, gap.rec_line, gap.duration_s, gap.shots[1].film_in_s], ['rec', 'shots 1 and 2 leave a gap in the file\'s rec frames', 3, 2]);
});

test('a piece named by the start of a file name matches only when exactly one of the project\'s files starts so', async () => {
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const dir = tmpDir('wf-named');
  const made = { sunrise: 'a1110000000000001', east: 'a1110000000000002', west: 'a1110000000000003', water: 'a1110000000000004' };
  const files = { sunrise: 'sunrise-over-the-ridge.mov', east: 'harbour-east.mov', west: 'harbour-west.mov', water: 'blackwater.mov' };
  Object.keys(made).forEach((k, i) => d.store.recordAsset(probe, 'film', { id: made[k], path: path.join(dir, files[k]), type: 'video', probe: { duration: 5 + i, rate: '25', width: 320, height: 180 } }));
  save('named/ending-n1.json', {
    part: 'Ending', version: 'n1',
    shots: [
      { media: 'sunrise-', in: 0, out: 1, what: 'the first eight letters of one file' },
      { media: 'SUNRISE-OVER', in: 0, out: 1, what: 'more of them, in capitals' },
      { media: 'harbour-', in: 0, out: 1, what: 'two files start so' },
      { media: 'black', in: 0, out: 1, what: 'a short name is not the start of a file name' },
      { media: 'rendered-piece', in: 0, out: 1, what: 'no file starts so' },
    ],
  });
  await look();
  const v = await versionOf(path.join('named', 'ending-n1.json'));
  const r = await shotsOf(v.branch);
  assert.deepEqual(r.shots.map((s) => [s.clip, s.missing === true, s.missing_line ?? null]), [
    [made.sunrise, false, null],
    [made.sunrise, false, null],
    [null, true, 'more than one clip in cut0 answers to this name, so none was picked'],
    [null, true, 'cut0 does not have this piece'],
    [null, true, 'cut0 does not have this piece'],
  ]);
  assert.deepEqual([v.shots, v.missing], [5, 3]);
});

// ---------- the version before: what changed, and the reasons that carry ----------

test('two versions side by side: shots match by piece and half of the shorter source range, best overlap first; new, same, trimmed, moved, removed', () => {
  const shot = (media, tin, tout, what) => ({ media, in: tin, out: tout, what });
  assert.equal(SAME_RANGE, 0.5);
  // Half of the shorter range is enough, less is not, and another piece never is.
  assert.deepEqual(matchShots([shot('x', 2, 10)], [shot('x', 0, 4)]), [0]);
  assert.deepEqual(matchShots([shot('x', 2.1, 10)], [shot('x', 0, 4)]), [null]);
  assert.deepEqual(matchShots([shot('y', 0, 4)], [shot('x', 0, 4)]), [null]);
  // The clip cut0 resolved says which piece it is, whatever each file calls it; else the text.
  assert.deepEqual(matchShots([{ asset: 'a1', media: 'one name', in: 0, out: 4 }], [{ asset: 'a1', media: 'another', in: 0, out: 4 }]), [0]);
  assert.deepEqual(matchShots([{ asset: 'a1', media: 'x', in: 0, out: 4 }], [{ asset: 'a2', media: 'x', in: 0, out: 4 }]), [null]);
  assert.deepEqual(matchShots([shot('Card', 0, 4)], [shot(' card ', 0, 4)]), [0]);
  // One match for each shot, the best overlap first.
  assert.deepEqual(matchShots([shot('x', 0, 10), shot('x', 0, 4)], [shot('x', 0, 4.5)]), [null, 0]);
  assert.deepEqual(matchShots([shot('x', 0, 4), shot('x', 0, 4)], [shot('x', 0, 4), shot('x', 0, 4)]), [0, 1], 'a shot used twice keeps its order');
  // With no source range on one of them: the same piece and the same what.
  assert.deepEqual(matchShots([{ media: 'card', what: 'the title' }, { media: 'card', what: 'the end' }, { media: 'card' }], [{ media: 'card', what: 'the end' }, { media: 'card', what: 'the title' }, { what: 'the title' }]), [1, 0, null]);
  // What happened to each shot. One frame here is 0.04 s.
  const was = [shot('a', 0, 2), shot('b', 0, 2), shot('c', 0, 2), shot('d', 0, 2), shot('e', 0, 2)];
  const now = [shot('a', 0.03, 2), shot('c', 0, 2), shot('b', 0, 1.5), shot('d', 0.5, 2), shot('f', 0, 2)];
  const to = matchShots(now, was);
  assert.deepEqual(to, [0, 2, 1, 3, null]);
  assert.deepEqual(changesOf(now, was, to, 0.04), [
    { change: 'same', was: 0 }, { change: 'moved', was: 2 }, { change: 'trimmed', was: 1 }, { change: 'trimmed', was: 3 }, { change: 'new' },
  ]);
  assert.equal(changesOf(now, was, to, 0)[0].change, 'trimmed', 'with no frame rate known, a range is the same only when it is equal');
  assert.deepEqual(changesOf([shot('b', 0, 1), shot('a', 0, 2)], was, [1, 0], 0.04)[0], { change: 'moved', was: 1, trimmed: true }, 'moved wins, and the trim is still said');
  assert.deepEqual(removedOf(was, to), [4]);
});

test('reasons survive a new version: a why and a liked are carried from the version before with where they were first written, the file wins, false stops them', async () => {
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const dir = tmpDir('wf-since');
  const clip = {};
  ['kite', 'pier', 'gull', 'rope', 'lamp'].forEach((name, i) => {
    clip[name] = `a22200000000000${i + 1}0`;
    d.store.recordAsset(probe, 'film', { id: clip[name], path: path.join(dir, `${name}.mov`), type: 'video', probe: { duration: 20, rate: '25', width: 320, height: 180 } });
  });
  for (const name of ['Middle', 'Late']) {
    ok(await ownerPost(d, 'scene', { project: 'film', action: 'add', name }));
    scenes[name] = d.store.sceneRows('film').find((r) => r.name === name).id;
  }
  const lane = await mint(d, 'since-reader', ['read', 'propose']);
  const said = (text, quote) => ({ said: text, ...(quote ? { quote } : {}), reported_by: 'agent' });
  // No version before: nothing is compared, nothing is carried, nothing is an error. liked comes
  // as a text or as { said, quote }.
  save('since/middle-v1.json', {
    part: 'Middle', version: 'v1', fps: 25,
    shots: [
      { media: 'kite.mov', in: 1, out: 3, what: 'kite up', why: 'WHY-KITE', method: 'METHOD-KITE', join: 'JOIN-KITE', keep: true, liked: 'said at 14:05' },
      { media: 'pier.mov', in: 0, out: 2, what: 'the pier', why: 'WHY-PIER', join: 'JOIN-PIER', liked: 'said yesterday' },
      { media: 'gull.mov', in: 4, out: 6, what: 'a gull', why: 'WHY-GULL', keep: true, liked: { said: 'said on the call', quote: 'QUOTE-GULL' } },
      { media: 'rope.mov', in: 2, out: 5, what: 'rope', why: 'WHY-ROPE', liked: { said: 'said at 15:10' } },
      { media: 'title-card', what: 'the title', why: 'WHY-TITLE' },
    ],
  });
  // The next version: a liked shot gone, a liked shot trimmed, one new, the rest as they were.
  save('since/middle-v2.json', {
    part: 'Middle', version: 'v2', after: 'v1', fps: 25,
    shots: [
      { media: 'kite.mov', in: 1, out: 3, what: 'kite up' },
      { media: 'pier.mov', in: 0, out: 2, what: 'the pier', why: 'WHY-PIER-NEW', liked: 'said again today' },
      { media: 'rope.mov', in: 2.5, out: 5, what: 'rope', why: null },
      { media: 'lamp.mov', in: 0, out: 1, what: 'a lamp' },
      { media: 'title-card', what: 'the title' },
    ],
  });
  // The one after: two shots swapped, a why and a liked stopped with false, one range a frame off.
  save('since/middle-v3.json', {
    part: 'Middle', version: 'v3', after: 'v2', fps: 25,
    shots: [
      { media: 'pier.mov', in: 0, out: 2, what: 'the pier' },
      { media: 'kite.mov', in: 1, out: 3, what: 'kite up', why: false, liked: false },
      { media: 'rope.mov', in: 2.52, out: 5, what: 'rope' },
      { media: 'lamp.mov', in: 0, out: 1, what: 'a lamp', why: 'WHY-LAMP' },
      { media: 'title-card', what: 'the title' },
    ],
  });
  // A file that says it follows a version cut0 has not found.
  save('since/middle-x1.json', { part: 'Middle', version: 'x1', after: 'v0', shots: [{ media: 'kite.mov', in: 1, out: 3, what: 'kite up' }] });
  await look();
  const all = await folders();
  const of = (name) => all.versions.find((x) => x.file === path.join('since', `middle-${name}.json`));
  const [v1, v2, v3, x1] = ['v1', 'v2', 'v3', 'x1'].map(of);
  const counts = (v) => [v.whys, v.whys_carried, v.new, v.same, v.trimmed, v.moved, v.removed, v.liked, v.lost_liked];

  // v1: no version before.
  assert.deepEqual([v1.before, counts(v1), v1.removed_shots, v1.lost_liked_shots, v1.before_line ?? null], [null, [5, 0, null, null, null, null, null, 4, null], [], [], null]);
  const r1 = await shotsOf(v1.branch);
  assert.deepEqual(r1.shots.map((s) => [s.change, s.why, s.why_from ?? null, s.keep, s.liked, s.liked_from ?? null]), [
    [null, 'WHY-KITE', null, true, said('said at 14:05'), null],
    [null, 'WHY-PIER', null, false, said('said yesterday'), null],
    [null, 'WHY-GULL', null, true, said('said on the call', 'QUOTE-GULL'), null],
    [null, 'WHY-ROPE', null, false, said('said at 15:10'), null],
    [null, 'WHY-TITLE', null, false, null, null],
  ], 'liked is kept as the agent\'s report, in its text form and its object form');
  assert.equal(all.problems.some((p) => p.version === v1.id), false);

  // v2 against v1.
  assert.deepEqual(v2.before, { id: v1.id, version: 'v1', branch: v1.branch, by: 'after' });
  assert.deepEqual(counts(v2), [1, 3, 1, 3, 1, 0, 1, 3, 2]);
  const r2 = await shotsOf(v2.branch);
  const from1 = (shot) => ({ version: 'v1', shot, id: v1.id });
  assert.deepEqual(r2.shots.map((s) => [s.change, s.why, s.why_from ?? null, s.was?.shot ?? null]), [
    ['same', 'WHY-KITE', from1(1), 1],
    ['same', 'WHY-PIER-NEW', null, 2],
    ['trimmed', 'WHY-ROPE', from1(4), 4],
    ['new', null, null, null],
    ['same', 'WHY-TITLE', from1(5), 5],
  ], 'a why the file gives wins; one it does not give is the matched shot\'s; a rendered piece with no source range is matched by its name and its what');
  assert.deepEqual(r2.shots[2].was, { shot: 4, row: '4', source_in_s: 2, source_out_s: 5 });
  // A liked carries exactly as a why does, and a liked in the file wins.
  assert.deepEqual(r2.shots.map((s) => [s.liked, s.liked_from ?? null]), [
    [said('said at 14:05'), from1(1)], [said('said again today'), null], [said('said at 15:10'), from1(4)], [null, null], [null, null],
  ]);
  // A method and a join are taken over only while the shot and both its neighbours are as they were.
  assert.deepEqual(r2.shots.map((s) => [s.method, s.method_from ?? null, s.join, s.join_from ?? null]), [
    ['METHOD-KITE', from1(1), 'JOIN-KITE', from1(1)],
    [null, null, null, null],
    [null, null, null, null], [null, null, null, null], [null, null, null, null],
  ], 'the pier\'s next shot is another one now, so its join is not taken over');
  // What is gone, as the version before had it. keep is only the file's own mark: no warning is built on it.
  const gull = { shot: 3, row: '3', media: 'gull.mov', clip: clip.gull, what: 'a gull', why: 'WHY-GULL', source_in_s: 4, source_out_s: 6, keep: true, liked: said('said on the call', 'QUOTE-GULL') };
  assert.deepEqual([v2.removed_shots, r2.removed_shots, counts(r2)], [[gull], [gull], counts(v2)]);
  assert.deepEqual([v2.dropped_keeps, v2.keeps_dropped, v2.keep_line], [undefined, undefined, undefined]);
  // A shot with a liked in the version before that is removed or trimmed here: a warning, never a refusal.
  const lost = [
    { shot: 3, row: '3', how: 'removed', what: 'a gull', media: 'gull.mov', clip: clip.gull, was: { source_in_s: 4, source_out_s: 6 }, now: null, ...said('said on the call', 'QUOTE-GULL'), liked_from: from1(3) },
    { shot: 4, row: '4', how: 'trimmed', what: 'rope', media: 'rope.mov', clip: clip.rope, was: { source_in_s: 2, source_out_s: 5 }, now: { shot: 3, row: '3', source_in_s: 2.5, source_out_s: 5 }, ...said('said at 15:10'), liked_from: from1(4) },
  ];
  const line = '2 shots the owner liked in Middle v1 were removed or trimmed in Middle v2';
  assert.deepEqual([v2.lost_liked_shots, v2.liked_line, r2.lost_liked_shots], [lost, line, lost]);
  assert.match(r2.summary, /; against Middle v1: 1 new, 1 trimmed, 0 moved, 1 removed; 3 reasons carried from earlier versions; 2 shots the owner liked in Middle v1 were removed or trimmed in Middle v2\.$/);
  assert.match(v2.branch, /^b\d+$/, 'the version is taken in all the same');
  const warned = all.problems.filter((p) => p.version === v2.id);
  assert.deepEqual(warned.map((p) => [p.warning, p.file, p.reason]), [[true, v2.file, line]]);
  assert.ok(d.workFolders.streamState().problem_list.some((p) => p.id === v2.id && p.reason === line), 'the live stream says it too');

  // v3 against v2: across two versions the origin is still the file that first wrote it.
  assert.deepEqual([v3.before.version, counts(v3)], ['v2', [1, 3, 0, 4, 0, 1, 0, 2, 0]]);
  const r3 = await shotsOf(v3.branch);
  assert.deepEqual(r3.shots.map((s) => [s.change, s.why, s.why_from ?? null]), [
    ['moved', 'WHY-PIER-NEW', { version: 'v2', shot: 2, id: v2.id }],
    ['same', null, null],
    ['same', 'WHY-ROPE', from1(4)],
    ['same', 'WHY-LAMP', null],
    ['same', 'WHY-TITLE', from1(5)],
  ], 'false stops a why; a range within one frame is the same range');
  assert.deepEqual(r3.shots.map((s) => [s.liked, s.liked_from ?? null]), [
    [said('said again today'), { version: 'v2', shot: 2, id: v2.id }], [null, null], [said('said at 15:10'), from1(4)], [null, null], [null, null],
  ], 'false stops a liked; a liked is carried across two versions; a moved shot is not a lost one');
  assert.deepEqual([v3.removed_shots, v3.lost_liked_shots, v3.liked_line ?? null, all.problems.some((p) => p.version === v3.id)], [[], [], null, false]);

  // "after" names a version that is not there: compared with nothing, and not an error.
  assert.deepEqual([x1.before, counts(x1)], [null, [0, 0, null, null, null, null, null, 0, null]]);
  assert.match(x1.before_line, /^the file says it follows "v0", and no followed version of this part has that name, so it is compared with nothing and no reason is carried$/);
  assert.equal((await shotsOf(x1.branch)).shots[0].why, null);
  assert.equal(all.problems.some((p) => p.version === x1.id), false);
  assert.equal(all.no_why, all.versions.filter((x) => x.whys + x.whys_carried === 0).length);

  // The story's option carries the same for the owner. An agent gets the counts, the change of
  // each shot and when a liked was said: no reason, no quote of the owner's words, no name, no path.
  const mine = (await optionOf(v2.branch)).followed;
  assert.deepEqual([counts(mine), mine.before, mine.removed_shots, mine.lost_liked_shots, mine.liked_line], [counts(v2), v2.before, [gull], lost, line]);
  // Of its part alone: the story of the whole film is too long by now, and a long one leaves out each shot's change.
  const agentStory = await readAs(lane, `cut0://story/film/${v2.scene}`);
  assert.deepEqual(optionsOf(agentStory.json).find((x) => x.branch === v2.branch).followed, {
    shots: 5, whys: 1, whys_carried: 3, new: 1, same: 3, adjusted: 0, trimmed: 1, moved: 0, removed: 1, liked: 3, lost_liked: 2,
    changes: [
      { shot: 1, change: 'same', liked: 'said at 14:05' }, { shot: 2, change: 'same', liked: 'said again today' },
      { shot: 3, change: 'trimmed', liked: 'said at 15:10' }, { shot: 4, change: 'new' }, { shot: 5, change: 'same' },
    ],
    lost_liked_shots: [{ shot: 3, how: 'removed', said: 'said on the call' }, { shot: 4, how: 'trimmed', said: 'said at 15:10' }],
  });
  assert.deepEqual(optionsOf(agentStory.json).find((x) => x.branch === v1.branch).followed.changes[2], { shot: 3, change: null, liked: 'said on the call' });
  assert.ok(!agentStory.text.includes('QUOTE-GULL'), 'the owner\'s quoted words never reach an agent');

  // Reasons hidden until the pick: a carried why is hidden as a written one is; where it came
  // from is not a reason, and neither is a liked.
  ok(await setting('reasons.before_pick', false));
  try {
    const hid = await shotsOf(v2.branch);
    assert.deepEqual(hid.shots.map((s) => [s.why, s.why_from ?? null]), [[HIDDEN, from1(1)], [HIDDEN, null], [HIDDEN, from1(4)], [null, null], [HIDDEN, from1(5)]]);
    assert.deepEqual([hid.removed_shots[0].why, hid.shots[0].liked, hid.lost_liked_shots], [HIDDEN, said('said at 14:05'), lost]);
  } finally { ok(await setting('reasons.before_pick', true)); }

  // A changed older file reaches the newer ones only through the chain.
  const n = d.store.listBranches({ project: 'film' }).length;
  save('since/middle-v1.json', {
    part: 'Middle', version: 'v1', fps: 25,
    shots: [
      { media: 'kite.mov', in: 1, out: 3, what: 'kite up', why: 'WHY-KITE', keep: true, liked: 'said at 14:05' },
      { media: 'pier.mov', in: 0, out: 2, what: 'the pier', why: 'WHY-PIER', liked: 'said yesterday' },
      { media: 'gull.mov', in: 4, out: 6, what: 'a gull', why: 'WHY-GULL', keep: true },
      { media: 'rope.mov', in: 2, out: 5, what: 'rope', why: 'WHY-ROPE-REWRITTEN' },
      { media: 'title-card', what: 'the title', why: 'WHY-TITLE' },
    ],
  });
  await look();
  assert.equal(d.store.listBranches({ project: 'film' }).length, n);
  const later = await folders();
  const v2b = later.versions.find((x) => x.id === v2.id);
  assert.deepEqual([v2b.before.id, v2b.revisions, v2b.liked, v2b.lost_liked, v2b.lost_liked_shots, later.problems.some((p) => p.version === v2.id)], [v1.id, v2.revisions, 2, 0, [], false], 'no liked is reported on the gull or the rope now, so the warning is gone, keep mark or not');
  const r3b = await shotsOf(v3.branch);
  assert.deepEqual(r3b.shots.map((s) => s.why), ['WHY-PIER-NEW', null, 'WHY-ROPE-REWRITTEN', 'WHY-LAMP', 'WHY-TITLE']);
  assert.deepEqual(r3b.shots.map((s) => s.liked?.said ?? null), ['said again today', null, null, null, null]);
});

test('the version before is the one the file names, not the one that arrived first; with no name, the one read just before it', async () => {
  const of = async (name) => (await folders()).versions.find((x) => x.file === path.join('since', `late-${name}.json`));
  // The newer file arrives first: the version it follows is not there yet.
  save('since/late-b.json', { part: 'Late', version: 'b', after: 'a', shots: [{ media: 'kite.mov', in: 1, out: 3, what: 'kite up' }, { media: 'pier.mov', in: 0, out: 2, what: 'the pier' }] });
  await look();
  let b = await of('b');
  assert.deepEqual([b.before, b.whys_carried, b.new, b.liked, b.lost_liked], [null, 0, null, 0, null]);
  assert.match(b.before_line, /follows "a"/);
  // Then the older one, which names nothing.
  const older = (why) => ({ part: 'Late', version: 'a', shots: [{ media: 'kite.mov', in: 1, out: 3, what: 'kite up', why, liked: 'said at noon' }, { media: 'gull.mov', in: 4, out: 6, what: 'a gull', why: 'WHY-LATE-GULL', liked: { said: 'said at one', quote: 'QUOTE-LATE' } }] });
  save('since/late-a.json', older('WHY-LATE-KITE'));
  await look();
  const a = await of('a');
  b = await of('b');
  assert.deepEqual([b.before, b.before_line ?? null], [{ id: a.id, version: 'a', branch: a.branch, by: 'after' }, null]);
  assert.deepEqual([b.whys, b.whys_carried, b.new, b.same, b.removed, b.liked, b.lost_liked, b.liked_line], [0, 1, 1, 1, 1, 1, 1, '1 shot the owner liked in Late a was removed or trimmed in Late b']);
  assert.deepEqual((await shotsOf(b.branch)).shots.map((s) => [s.change, s.why, s.why_from ?? null, s.liked?.said ?? null]), [['same', 'WHY-LATE-KITE', { version: 'a', shot: 1, id: a.id }, 'said at noon'], ['new', null, null, null]]);
  // The older one was read after the newer one, and is still not compared with it: b says it follows a.
  assert.deepEqual([a.before, a.new, a.whys, a.whys_carried, a.liked], [null, null, 2, 0, 2]);
  // The older file read again does not change which version is before which.
  save('since/late-a.json', older('WHY-LATE-KITE-AGAIN'));
  await look();
  const a2 = await of('a');
  b = await of('b');
  assert.deepEqual([a2.revisions, a2.before, b.before.id, b.revisions], [2, null, a.id, 1]);
  assert.equal((await shotsOf(b.branch)).shots[0].why, 'WHY-LATE-KITE-AGAIN', 'what it carries changes only through the chain');
  // A file that names no version before follows the one read just before it. Its gull moved and
  // its range changed: a liked shot that is trimmed is warned about, moved or not.
  save('since/late-c.json', { part: 'Late', version: 'c', shots: [{ media: 'gull.mov', in: 4.5, out: 6, what: 'a gull, later' }, { media: 'kite.mov', in: 1, out: 3, what: 'kite up' }] });
  await look();
  const c = await of('c');
  assert.deepEqual([c.before, c.whys_carried, c.trimmed, c.moved, c.same, c.removed, c.liked, c.lost_liked], [{ id: a.id, version: 'a', branch: a.branch, by: 'order' }, 2, 0, 1, 1, 0, 2, 1]);
  assert.deepEqual((await shotsOf(c.branch)).shots.map((s) => [s.change, s.trimmed === true, s.why, s.liked?.said ?? null]), [['moved', true, 'WHY-LATE-GULL', 'said at one'], ['same', false, 'WHY-LATE-KITE-AGAIN', 'said at noon']]);
  assert.deepEqual(c.lost_liked_shots.map((x) => [x.shot, x.how, x.was, x.now, x.said, x.quote, x.reported_by]), [[2, 'trimmed', { source_in_s: 4, source_out_s: 6 }, { shot: 1, row: '1', source_in_s: 4.5, source_out_s: 6 }, 'said at one', 'QUOTE-LATE', 'agent']]);
  assert.equal(c.liked_line, '1 shot the owner liked in Late a was removed or trimmed in Late c');
});

// ---------- how a shot is shown, titles, rendered pieces, and the two checks ----------

test('a version file may say how a shot is shown and give titles, rendered pieces and meant changes: each optional, and named in left_out when it cannot be read', () => {
  const v = readVersion(JSON.stringify({
    part: 'Harbour', version: 'h1', edit_table: ' tables/harbour-h1.tsv ',
    titles: [{ from_s: 0, to_s: 2, what: ' TITLE ONE ' }, { from_s: '3', to_s: '4.5' }],
    pieces: [{ from_s: 5, to_s: 8, file: 'renders/map-piece.mov', what: 'the map' }],
    meant: [],
    shots: [
      { media: 'a.mov', in: 0, out: 1, trans_out: 'Dissolve:12', scale: 110, speed: '50%', reframe: '0:0.5; 1.5:0.3' },
      { media: 'b.mov', in: 0, out: 1, trans_out: { kind: 'wipe', frames: '8' }, scale: '95', speed: -100, reframe: [{ at_s: 0, y: 0.4, x: 0.6 }, { at_s: 2, y: 1 }] },
      { media: 'c.mov', in: 0, out: 1, trans_out: 'cut', scale: null },
      { media: 'd.mov', in: 0, out: 1, trans_out: 'dissolve:soon', scale: 0, speed: 'fast', reframe: '0:1.5' },
      { media: 'e.mov', in: 0, out: 1, trans_out: 12, reframe: [{ at_s: 0 }] },
    ],
  }), '/x/harbour-h1.json').version;
  assert.deepEqual(v.shots, [
    { media: 'a.mov', in: 0, out: 1, transition_out: { kind: 'dissolve', frames: 12 }, scale: 110, speed: 50, reframe: [{ at_s: 0, y: 0.5 }, { at_s: 1.5, y: 0.3 }] },
    { media: 'b.mov', in: 0, out: 1, transition_out: { kind: 'wipe', frames: 8 }, scale: 95, speed: -100, reframe: [{ at_s: 0, y: 0.4, x: 0.6 }, { at_s: 2, y: 1 }] },
    { media: 'c.mov', in: 0, out: 1, transition_out: { kind: 'cut', frames: null } },
    { media: 'd.mov', in: 0, out: 1 }, { media: 'e.mov', in: 0, out: 1 },
  ], 'a kind with no frames keeps frames null: no length is made up');
  assert.deepEqual([v.titles, v.pieces, v.meant, v.edit_table], [
    [{ from_s: 0, to_s: 2, what: 'TITLE ONE' }, { from_s: 3, to_s: 4.5, what: null }],
    [{ from_s: 5, to_s: 8, file: 'renders/map-piece.mov', what: 'the map' }], [], 'tables/harbour-h1.tsv',
  ]);
  assert.deepEqual(v.left_out, ['fps', 'shots.reframe', 'shots.scale', 'shots.speed', 'shots.trans_out'], 'a file that names an edit table and gives no fps has fps named too');
  assert.deepEqual(readVersion(JSON.stringify({ part: 'Harbour', version: 'h1', fps: 25, edit_table: 't.tsv', shots: [{ media: 'a.mov', in: 0, out: 1 }] }), '/x/harbour-h1.json').version.left_out, []);
  // A list is read whole or not at all; a file that gives none of this carries none of it.
  const bad = readVersion(JSON.stringify({
    part: 'Harbour', version: 'h2', edit_table: 5, titles: [{ from_s: 0, to_s: 1, what: 'fine' }, { from_s: 2, to_s: 1, what: 'ends before it starts' }],
    pieces: [{ from_s: 0, to_s: 1, what: 'names no file' }], meant: 'soon', shots: [{ media: 'a.mov', in: 0, out: 1 }],
  }), '/x/harbour-h2.json').version;
  assert.deepEqual([bad.left_out, 'titles' in bad, 'pieces' in bad, 'meant' in bad, 'edit_table' in bad], [['edit_table', 'meant', 'pieces', 'titles'], false, false, false, false]);
  const none = readVersion(JSON.stringify({ part: 'Harbour', version: 'h3', shots: [{ media: 'a.mov', in: 0, out: 1 }] }), '/x/harbour-h3.json').version;
  assert.deepEqual([none.left_out, 'titles' in none, Object.keys(none.shots[0])], [[], false, ['media', 'in', 'out']]);

  assert.deepEqual([transitionOf('cross dissolve : 6'), transitionOf({ kind: 'Fade' }), transitionOf('a:b:3'), transitionOf(''), transitionOf({ frames: 3 }), transitionOf('dissolve:-2')],
    [{ kind: 'cross dissolve', frames: 6 }, { kind: 'fade', frames: null }, null, null, null, null]);
  assert.deepEqual([percentOf(100), percentOf(' 12.5 % '), percentOf('-50'), percentOf(0), percentOf('half'), percentOf(true), scaleOf(-50), scaleOf('80%')], [100, 12.5, -50, null, null, null, null, 80]);
  assert.deepEqual([reframeOf('2:0'), reframeOf('2:0;'), reframeOf(''), reframeOf('2'), reframeOf([{ at_s: -1, y: 0.5 }]), reframeOf([{ at_s: 0, y: 0.5, x: 2 }]), reframeOf({ at_s: 0, y: 0.5 })],
    [[{ at_s: 2, y: 0 }], [{ at_s: 2, y: 0 }], null, null, null, null, null]);
  assert.deepEqual([stretchesOf([]), stretchesOf([{ from_s: 1, to_s: 1 }]), stretchesOf([{ from_s: 0, to_s: 1, what: 'x' }], { file: true }), stretchesOf({})], [[], null, null, null]);

  // Two versions side by side: only what both files give is compared.
  const now = [{ media: 'a', in: 0, out: 1, scale: 110, speed: 100 }, { media: 'b', in: 0, out: 1, scale: 100 }, { media: 'c', in: 0, out: 1, transition_out: { kind: 'cut', frames: null } }, { media: 'd', in: 0, out: 1.5, speed: 50 }];
  const was = [{ media: 'a', in: 0, out: 1, scale: 100, speed: 100 }, { media: 'b', in: 0, out: 1 }, { media: 'c', in: 0, out: 1, transition_out: { kind: 'dissolve', frames: 12 } }, { media: 'd', in: 0, out: 1, speed: 100 }];
  assert.deepEqual(adjustedOf(now[0], was[0]), ['scale']);
  assert.deepEqual(changesOf(now, was, matchShots(now, was)), [
    { change: 'adjusted', was: 0, adjusted: ['scale'] }, { change: 'same', was: 1 }, { change: 'adjusted', was: 2, adjusted: ['transition_out'] },
    { change: 'trimmed', was: 3, adjusted: ['speed'] },
  ], 'a range that changed is trimmed, and still says what else differs');
  assert.deepEqual(listChanges(
    [{ from_s: 0, to_s: 2, what: 'ONE' }, { from_s: 6, to_s: 7, what: 'two' }, { from_s: 9, to_s: 10, what: 'four' }],
    [{ from_s: 0, to_s: 2.02, what: 'one' }, { from_s: 4, to_s: 5, what: 'two' }, { from_s: 8, to_s: 9, what: 'three' }], titleKey, 0.04,
  ), { appeared: [{ from_s: 9, to_s: 10, what: 'four' }], gone: [{ from_s: 8, to_s: 9, what: 'three' }], moved: [{ from_s: 6, to_s: 7, what: 'two', was: { from_s: 4, to_s: 5 } }] });
});

test('what changed since the version before also says a shot that is shown another way, and the titles and rendered pieces that appeared, went or moved', async () => {
  ok(await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'Harbour' }));
  const lane = await mint(d, 'more-reader', ['read', 'propose']);
  const t = (from_s, to_s, what) => ({ from_s, to_s, what });
  const piece = (from_s, to_s, name, what) => ({ from_s, to_s, file: `renders/${name}`, what });
  save('more/harbour-h1.json', {
    part: 'Harbour', version: 'h1', fps: 25,
    titles: [t(0, 2, 'TITLE-ONE'), t(4, 5, 'TITLE-TWO'), t(8, 9, 'TITLE-THREE')],
    pieces: [piece(5, 8, 'map-piece.mov', 'PIECE-MAP'), piece(9, 10, 'end-piece.mov', 'PIECE-END')],
    shots: [
      { media: 'kite.mov', in: 1, out: 3, what: 'kite up', why: 'WHY-H-KITE', join: 'JOIN-H-KITE', trans_out: 'cut', scale: 100, speed: 100 },
      { media: 'pier.mov', in: 0, out: 2, what: 'the pier', trans_out: 'dissolve:12', scale: 100 },
      { media: 'gull.mov', in: 4, out: 6, what: 'a gull', scale: 100, reframe: '0:0.5;1:0.4' },
      { media: 'rope.mov', in: 2, out: 5, what: 'rope' },
    ],
  });
  save('more/harbour-h2.json', {
    part: 'Harbour', version: 'h2', after: 'h1', fps: 25,
    titles: [t(0, 2, 'TITLE-ONE'), t(6, 7, 'TITLE-TWO'), t(9, 10, 'TITLE-FOUR')],
    pieces: [piece(5.5, 8.5, 'map-piece.mov', 'PIECE-MAP')],
    meant: [t(5, 9, 'MEANT-NEW-MAP')],
    shots: [
      { media: 'kite.mov', in: 1, out: 3, what: 'kite up', trans_out: 'cut', scale: 120, speed: 50 },
      { media: 'pier.mov', in: 0, out: 2, what: 'the pier', trans_out: 'dissolve:12', scale: 100 },
      { media: 'gull.mov', in: 4.5, out: 6, what: 'a gull', scale: 100, reframe: '0:0.5;1:0.2' },
      { media: 'rope.mov', in: 2, out: 5, what: 'rope', scale: 90 },
    ],
  });
  // A later file that gives no titles and no pieces says nothing about them.
  save('more/harbour-h3.json', { part: 'Harbour', version: 'h3', after: 'h2', fps: 25, shots: [{ media: 'kite.mov', in: 1, out: 3, what: 'kite up' }] });
  fs.mkdirSync(path.join(work, 'more', 'renders'), { recursive: true });
  fs.copyFileSync(media['clip25.mov'], path.join(work, 'more', 'renders', 'map-piece.mov'));
  await look();
  const all = await folders();
  const [h1, h2, h3] = ['h1', 'h2', 'h3'].map((n) => all.versions.find((x) => x.file === path.join('more', `harbour-${n}.json`)));

  // The shots: a shot whose range is the same and whose scale and speed are not is adjusted.
  assert.deepEqual([h2.new, h2.same, h2.adjusted, h2.trimmed, h2.moved, h2.removed], [0, 2, 1, 1, 0, 0]);
  const r2 = await shotsOf(h2.branch);
  assert.deepEqual(r2.shots.map((s) => [s.change, s.adjusted ?? null]), [['adjusted', ['scale', 'speed']], ['same', null], ['trimmed', ['reframe']], ['same', null]], 'a scale only this file gives is not compared');
  assert.deepEqual(r2.shots[0].was, { shot: 1, row: '1', source_in_s: 1, source_out_s: 3, scale: 100, speed: 100 });
  assert.deepEqual(r2.shots[2].was.reframe, [{ at_s: 0, y: 0.5 }, { at_s: 1, y: 0.4 }]);
  assert.deepEqual(r2.shots.map((s) => [s.transition_out, s.scale, s.speed, s.reframe]), [
    [{ kind: 'cut', frames: null }, 120, 50, null], [{ kind: 'dissolve', frames: 12 }, 100, null, null],
    [null, 100, null, [{ at_s: 0, y: 0.5 }, { at_s: 1, y: 0.2 }]], [null, 90, null, null],
  ]);
  // A reason belongs to the shot and is carried; how it joins the next one is not taken over
  // from a shot that is shown another way now.
  assert.deepEqual([r2.shots[0].why, r2.shots[0].why_from.shot, r2.shots[0].join], ['WHY-H-KITE', 1, null]);
  assert.match(r2.summary, /; against Harbour h1: 0 new, 1 trimmed, 0 moved, 0 removed, 1 adjusted; /);

  // The version's own lists, in full for the owner, and what appeared, went or moved.
  const lists = {
    titles: [t(0, 2, 'TITLE-ONE'), t(6, 7, 'TITLE-TWO'), t(9, 10, 'TITLE-FOUR')],
    pieces: [{ ...piece(5.5, 8.5, 'map-piece.mov', 'PIECE-MAP'), found: true }],
    meant: [t(5, 9, 'MEANT-NEW-MAP')],
    titles_changed: { appeared: [t(9, 10, 'TITLE-FOUR')], gone: [t(8, 9, 'TITLE-THREE')], moved: [{ ...t(6, 7, 'TITLE-TWO'), was: { from_s: 4, to_s: 5 } }] },
    pieces_changed: { appeared: [], gone: [piece(9, 10, 'end-piece.mov', 'PIECE-END')], moved: [{ ...piece(5.5, 8.5, 'map-piece.mov', 'PIECE-MAP'), was: { from_s: 5, to_s: 8 } }] },
  };
  const pick = (x) => Object.fromEntries(Object.keys(lists).map((k) => [k, x[k]]));
  assert.deepEqual([pick(h2), pick(r2), pick((await optionOf(h2.branch)).followed)], [lists, lists, lists]);
  // No version before, or a file that leaves the lists out: nothing is said to have gone.
  assert.deepEqual([h1.titles_changed, h1.pieces_changed, h1.meant, h3.titles, h3.pieces, h3.titles_changed, h3.pieces_changed], [null, null, null, null, null, null, null]);
  // A rendered piece that is not in the folder is said plainly, and found once it is there.
  assert.deepEqual(h1.pieces.map((p) => [p.file, p.found, p.line ?? null]), [
    ['renders/map-piece.mov', true, null],
    ['renders/end-piece.mov', false, 'the file names "renders/end-piece.mov" for this piece, and no such movie is in the followed folder'],
  ]);
  fs.copyFileSync(media['clip25.mov'], path.join(work, 'more', 'renders', 'end-piece.mov'));
  await look();
  assert.deepEqual((await versionOf(path.join('more', 'harbour-h1.json'))).pieces.map((p) => [p.found, p.line ?? null]), [[true, null], [true, null]]);

  // An agent gets counts: none of the words, no file name. What became of each shot is in the part's own read.
  const agent = await readAs(lane, `cut0://story/film/${h2.scene}`);
  assert.deepEqual(optionsOf(agent.json).find((x) => x.branch === h2.branch).followed, {
    shots: 4, whys: 0, whys_carried: 1, new: 0, same: 2, adjusted: 1, trimmed: 1, moved: 0, removed: 0, liked: 0, lost_liked: 0,
    changes: [{ shot: 1, change: 'adjusted' }, { shot: 2, change: 'same' }, { shot: 3, change: 'trimmed' }, { shot: 4, change: 'same' }],
    lost_liked_shots: [],
    shown: { transition_out: 2, scale: 4, speed: 1, reframe: 1 },
    titles: 3, pieces: 1, meant: 1, pieces_missing: 0, pieces_not_known: 1,
    titles_changed: { appeared: 1, gone: 1, moved: 1 }, pieces_changed: { appeared: 0, gone: 1, moved: 1 },
  });
  for (const word of ['TITLE-ONE', 'TITLE-FOUR', 'PIECE-MAP', 'MEANT-NEW-MAP', 'map-piece', 'end-piece']) assert.ok(!agent.text.includes(word), word);
});

test('the edit table a version file names is checked with no call: what the checker finds is a warning on the version, never a refusal', async () => {
  const lane = await mint(d, 'table-reader', ['read', 'propose']);
  const head = ['kind', 'row', 'media', 'file', 'src_in', 'src_out', 'rec_in', 'rec_out', 'lane', 'fade_in', 'fade_out', 'speed', 'trans_out', 'role'];
  const tsv = (rows) => [head, ...rows].map((r) => r.join('\t')).join('\n');
  const file = path.join('more', 'harbour-h4.json');
  save(file, { part: 'Harbour', version: 'h4', fps: 25, edit_table: 'tables/harbour-h4.tsv', shots: [{ media: 'kite.mov', in: 1, out: 3, what: 'kite up' }] });
  // A table outside the followed folder is never opened.
  const outside = path.join(tmpDir('wf-outside'), 'elsewhere.tsv');
  fs.writeFileSync(outside, tsv([['pic', 'P1', 'kite.mov', '', 1, 3, 0, 50, 0, '', '', 100, 'cut', 'video']]));
  save('more/harbour-h5.json', { part: 'Harbour', version: 'h5', fps: 25, edit_table: outside, shots: [{ media: 'kite.mov', in: 1, out: 3, what: 'kite up' }] });
  await look();
  const missing = 'Harbour h4 names an edit table that is not in the followed folder as a .tsv file';
  let all = await folders();
  let h4 = all.versions.find((x) => x.file === file);
  assert.match(h4.branch, /^b\d+$/, 'the version is taken in all the same');
  assert.deepEqual(h4.edit_table, { file: 'tables/harbour-h4.tsv', status: 'missing', line: missing });
  assert.deepEqual(all.problems.filter((p) => p.version === h4.id).map((p) => [p.warning, p.check, p.reason]), [[true, 'edit table', missing]]);
  assert.equal(all.versions.find((x) => x.file === path.join('more', 'harbour-h5.json')).edit_table.status, 'missing');

  // With zero standing checks, speech_fade is a measured note (not a warning), while structural faults still report.
  save('more/tables/harbour-h4.tsv', tsv([
    ['pic', 'P1', 'a222000000000001', '', 1, 3, 0, 50, 0, '', '', 100, 'cut', 'video'],
    ['pic', 'P2', '', '/Volumes/Work/footage/pier.mov', 0, 2, 40, 90, 0, '', '', 100, 'cut', 'video'],
    ['pic', 'P3', 'gull.mov', '', 19, 21, 90, 140, 0, '', '', 100, 'cut', 'video'],
    ['snd', 'S1', '', 'sound/voice.wav', 0, 2, 0, 50, 1, 0, 0, 100, 'cut', 'dialogue'],
    ['wobble', 'X1', '', '', '', '', '', '', '', '', '', '', '', ''],
  ]));
  await look();
  all = await folders();
  h4 = all.versions.find((x) => x.file === file);
  assert.equal(h4.edit_table.faults, 2);
  assert.equal(h4.edit_table.warnings, 0, 'speech_fade is not a warning without a standing owner check');

  // Owner enables speech.fade check -> speech_fade now reports as a warning!
  const fadePrec = ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'rule', scope: 'rule', text: 'Put fades on spoken lines.' })).ref;
  ok(await ownerPost(d, 'check', { project: 'film', precedent: fadePrec, measure: 'speech.fade', enabled: true }));
  // Touch table mtime so work-folders re-checks it under the new owner rule.
  save('more/tables/harbour-h4.tsv', tsv([
    ['pic', 'P1', 'a222000000000001', '', 1, 3, 0, 50, 0, '', '', 100, 'cut', 'video'],
    ['pic', 'P2', '', '/Volumes/Work/footage/pier.mov', 0, 2, 40, 90, 0, '', '', 100, 'cut', 'video'],
    ['pic', 'P3', 'gull.mov', '', 19, 21, 90, 140, 0, '', '', 100, 'cut', 'video'],
    ['snd', 'S1', '', 'sound/voice.wav', 0, 2, 0, 50, 1, 0, 0, 100, 'cut', 'dialogue'],
    ['wobble', 'X1', '', '', '', '', '', '', '', '', '', '', '', ''],
  ]) + '\n');
  await look();
  all = await folders();
  h4 = all.versions.find((x) => x.file === file);
  const line = 'the edit table of Harbour h4 has 2 faults (overlap 1, source length 1), 1 warning (speech fade 1), 1 line that could not be read';
  const { findings, parse_errors: unread, ...rest } = h4.edit_table;
  assert.deepEqual(rest, {
    file: 'tables/harbour-h4.tsv', status: 'checked', rows: 4, unread_lines: 1, fps: 25, rows_matched: 3, songs_with_starts: 0,
    faults: 2, warnings: 1, notes: 0, fault_kinds: { overlap: 1, source_length: 1 }, warning_kinds: { speech_fade: 1 }, line,
  });
  assert.deepEqual(findings.map((x) => [x.level, x.check, x.row]), [['fault', 'overlap', 'P2'], ['fault', 'source_length', 'P3'], ['warning', 'speech_fade', 'S1']]);
  assert.ok(findings.every((x) => typeof x.message === 'string' && x.message) && unread.length === 1 && /wobble/.test(unread[0]));
  assert.deepEqual(all.problems.filter((p) => p.version === h4.id).map((p) => [p.warning, p.check, p.reason]), [[true, 'edit table', line]]);
  assert.ok(d.workFolders.streamState().problem_list.some((p) => p.id === h4.id && p.reason === line), 'the live stream says it too');
  assert.deepEqual([(await shotsOf(h4.branch)).edit_table, (await optionOf(h4.branch)).followed.edit_table], [h4.edit_table, h4.edit_table]);
  // An agent gets how much was found, not what.
  const agent = await readAs(lane, 'cut0://story/film');
  assert.deepEqual(optionsOf(agent.json).find((x) => x.branch === h4.branch).followed.edit_table, { status: 'checked', rows: 4, faults: 2, warnings: 1 });
  for (const word of ['storyline overlap', 'harbour-h4.tsv', 'voice.wav']) assert.ok(!agent.text.includes(word), word);

  // The table saved again with nothing wrong in it: the warning goes, with no new state of the version.
  const n = events();
  save('more/tables/harbour-h4.tsv', tsv([
    ['pic', 'P1', 'a222000000000001', '', 1, 3, 0, 50, 0, '', '', 100, 'cut', 'video'],
    ['pic', 'P2', '', '/Volumes/Work/footage/pier.mov', 0, 2, 50, 100, 0, '', '', 100, 'cut', 'video'],
    ['pic', 'P3', 'gull.mov', '', 17, 19, 100, 150, 0, '', '', 100, 'cut', 'video'],
    ['snd', 'S1', '', 'sound/voice.wav', 0, 2, 0, 50, 1, 8, 8, 100, 'cut', 'dialogue'],
  ]));
  await look();
  all = await folders();
  h4 = all.versions.find((x) => x.file === file);
  assert.deepEqual([h4.edit_table.status, h4.edit_table.faults, h4.edit_table.warnings, h4.edit_table.findings, h4.edit_table.line, h4.revisions],
    ['checked', 0, 0, [], 'the edit table of Harbour h4 was checked: 4 rows, nothing found', 1]);
  assert.deepEqual([all.problems.some((p) => p.version === h4.id), events()], [false, n]);

  // A version file that names a table and gives no fps: the table is not checked, and no rate is
  // taken from elsewhere (this project has one of its own from Final Cut, and it is not used).
  const unratedFile = path.join('more', 'harbour-h8.json');
  save(unratedFile, { part: 'Harbour', version: 'h8', edit_table: 'tables/harbour-h4.tsv', shots: [{ media: 'kite.mov', in: 1, out: 3, what: 'kite up' }] });
  await look();
  all = await folders();
  const h8 = all.versions.find((x) => x.file === unratedFile);
  const unchecked = 'the edit table of Harbour h8 was not checked: its version file gives no frame rate (fps), and none is taken from elsewhere';
  assert.match(h8.branch, /^b\d+$/);
  assert.deepEqual([h8.edit_table, h8.left_out], [{ file: 'tables/harbour-h4.tsv', status: 'not checked', rows: 4, line: unchecked }, ['fps']]);
  assert.deepEqual(all.problems.filter((p) => p.version === h8.id).map((p) => [p.warning, p.check, p.reason]), [[true, 'edit table', unchecked]], 'one plain warning');
  // The same from the check itself, whatever else is known: with no rate it does not run.
  const unrated = createChecks({ store: d.store }).table('film', { parsed: { rows: [{}, {}], parse_errors: [] } }, { named: 't.tsv', name: 'Harbour h9', part: 'Harbour', rate: null, clipOf: () => null });
  assert.deepEqual([unrated.out.status, unrated.out.rows, unrated.out.faults, unrated.problem], ['not checked', 2, undefined, unrated.out.line]);
});

test('a version\'s movie is checked in the background when it appears: what is found is a warning, one line for each kind', async () => {
  const lane = await mint(d, 'movie-reader', ['read', 'propose']);
  // Owner enables standing checks for black frames and silent stretches before movie checks run.
  const movPrec = ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'rule', scope: 'rule', text: 'Flag black frames and silent stretches.' })).ref;
  ok(await ownerPost(d, 'check', { project: 'film', precedent: movPrec, measure: 'export.black', enabled: true }));
  ok(await ownerPost(d, 'check', { project: 'film', precedent: movPrec, measure: 'export.silence', enabled: true }));
  // A made-up movie of six seconds: two with a picture and a tone, two black and silent, two with a picture and a tone.
  const gap = path.join(tmpDir('wf-gap'), 'gap.mp4');
  execFileSync('ffmpeg', [
    '-nostdin', '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=2:r=25', '-f', 'lavfi', '-i', 'sine=f=440:d=2',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=2:r=25', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=2',
    '-f', 'lavfi', '-i', 'color=c=green:s=320x180:d=2:r=25', '-f', 'lavfi', '-i', 'sine=f=440:d=2',
    '-filter_complex', '[0:v][1:a][2:v][3:a][4:v][5:a]concat=n=3:v=1:a=1[v][a]', '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', gap,
  ]);
  const file = path.join('more', 'harbour-h6.json');
  const movie = path.join(work, 'more', 'harbour-h6-preview.mp4');
  save(file, { part: 'Harbour', version: 'h6', fps: 25, shots: [{ media: 'kite.mov', in: 1, out: 3, what: 'kite up' }] });
  fs.copyFileSync(gap, movie);
  // A version in no part, as one of an old file, has no cut in cut0: its movie is measured all the same.
  asOld(save('more/nowhere-n7.json', { part: 'Nowhere', version: 'n7', shots: [{ media: 'kite.mov', in: 1, out: 3 }] }));
  fs.copyFileSync(gap, path.join(work, 'more', 'nowhere-n7-preview.mp4'));
  await look();
  let all = await folders();
  let h6 = all.versions.find((x) => x.file === file);
  const c = h6.movie_checks;
  assert.deepEqual([h6.preview.status, c.status, c.measured, c.with_cut], ['ready', 'done', true, true]);
  assert.ok(c.kinds.silent_stretch >= 1 && c.kinds.black_frames >= 1, JSON.stringify(c.kinds));
  assert.equal(c.total, Object.values(c.kinds).reduce((a, b) => a + b, 0));
  assert.ok(c.findings.length === c.total && c.findings.every((x) => typeof x.sentence === 'string' && typeof x.at_s === 'number' && c.kinds[x.kind] > 0));
  assert.ok(Math.abs(c.duration_s - 6) < 0.3 && typeof c.loudness.integrated_lufs === 'number' && Number.isFinite(c.took_ms) && !Number.isNaN(Date.parse(c.at)));
  assert.match(c.line, /^the checks on the movie of Harbour h6 found \d+ things? \(/);
  // One line under problems for each kind of thing found, each a warning.
  const lines = all.problems.filter((p) => p.version === h6.id);
  assert.deepEqual(lines.map((p) => [p.warning, p.check]), lines.map(() => [true, 'movie']));
  assert.deepEqual(lines.map((p) => [p.kind, p.count]).sort(), Object.entries(c.kinds).sort());
  assert.match(lines.find((p) => p.kind === 'silent_stretch').reason, /^the movie of Harbour h6: At 0:0\d, /);
  const s = d.workFolders.streamState();
  assert.equal(s.newest.find((x) => x.id === h6.id).checks, 'done');
  assert.ok(lines.every((p) => s.problem_list.length === 20 || s.problem_list.some((x) => x.id === h6.id && x.reason === p.reason)));
  assert.deepEqual([(await shotsOf(h6.branch)).movie_checks, (await optionOf(h6.branch)).followed.movie_checks], [c, c]);
  const n7 = all.versions.find((x) => x.file === path.join('more', 'nowhere-n7.json'));
  assert.deepEqual([n7.branch, n7.movie_checks.status, n7.movie_checks.with_cut, n7.movie_checks.kinds.silent_stretch >= 1], [null, 'done', false, true]);
  // An agent gets how much was found, not the sentences.
  const agent = await readAs(lane, 'cut0://story/film');
  assert.deepEqual(optionsOf(agent.json).find((x) => x.branch === h6.branch).followed.movie_checks, { status: 'done', findings: c.total, kinds: c.kinds });
  assert.ok(!agent.text.includes('goes silent') && !agent.text.includes('picture is black'));

  // The movie saved again, with sound and picture all the way: checked again, and those lines go.
  fs.copyFileSync(media['clip30.mp4'], movie);
  await look();
  all = await folders();
  h6 = all.versions.find((x) => x.file === file);
  assert.deepEqual([h6.movie_checks.status, h6.movie_checks.kinds.silent_stretch ?? 0, h6.movie_checks.kinds.black_frames ?? 0], ['done', 0, 0]);
  assert.ok(Date.parse(h6.movie_checks.at) >= Date.parse(c.at));
  assert.equal(all.problems.some((p) => p.version === h6.id && ['silent_stretch', 'black_frames'].includes(p.kind)), false);
});

// ---------- the movie beside the movie of the version before ----------

test('the pairs of stretches to compare come from the shot matching: a shot is laid over itself where it now lies', () => {
  const base = { frame: 0.04, oldLength: 10, newLength: 10 };
  const one = (now, was, change, nowAt, wasAt, more = {}) => pairsOf({ ...base, now: [now], was: [was], changes: [{ was: 0, ...change }], nowAt: [nowAt], wasAt: [wasAt], ...more });
  const clip = { in: 1, out: 3 };
  // The same shot at the same seconds: picture and sound.
  assert.deepEqual(one(clip, clip, { change: 'same' }, [0, 2], [0, 2]), { pairs: [{ id: 'shot 1', old: [0, 2], new: [0, 2], expect: 'same' }], picture_only: 0 });
  // A shot that only moved is compared with itself where it now lies, by its picture alone.
  assert.deepEqual(one(clip, clip, { change: 'moved' }, [0, 2], [2, 4]), { pairs: [{ id: 'shot 1', old: [2, 4], new: [0, 2], expect: 'same', sound: false }], picture_only: 1 });
  // Trimmed at its head: what both versions play of its source is expected to be the same.
  assert.deepEqual(one({ in: 1.5, out: 3 }, clip, { change: 'trimmed' }, [0, 1.5], [0, 2]), { pairs: [{ id: 'shot 1', old: [0.5, 2], new: [0, 1.5], expect: 'same', sound: false }], picture_only: 1 });
  // Made longer at both ends: the part it had is the same, and the rest is new.
  assert.deepEqual(one({ in: 0.5, out: 4 }, clip, { change: 'trimmed' }, [0, 3.5], [0, 2]).pairs, [
    { id: 'shot 1', old: [0, 2], new: [0.5, 2.5], expect: 'same', sound: false },
    { id: 'shot 1 head', new: [0, 0.5], expect: 'new' },
    { id: 'shot 1 tail', new: [2.5, 3.5], expect: 'new' },
  ]);
  // Shown another way: expected to change, where it lies.
  assert.deepEqual(one({ ...clip, scale: 120 }, { ...clip, scale: 100 }, { change: 'adjusted', adjusted: ['scale'] }, [0, 2], [0, 2]).pairs, [{ id: 'shot 1', old: [0, 2], new: [0, 2], expect: 'changed' }]);
  // A shot that does not play its source range as it is cannot be laid over itself by source time: compared whole.
  assert.deepEqual(one({ ...clip, speed: 50 }, { ...clip, speed: 100 }, { change: 'adjusted', adjusted: ['speed'] }, [0, 4], [0, 2]).pairs, [{ id: 'shot 1', old: [0, 2], new: [0, 4], expect: 'changed' }]);
  assert.deepEqual(one({ ...clip, speed: 50 }, { ...clip, speed: 50 }, { change: 'same' }, [0, 4], [0, 4]).pairs, [{ id: 'shot 1', old: [0, 4], new: [0, 4], expect: 'same' }]);
  assert.deepEqual(one({ what: 'black' }, { what: 'black' }, { change: 'same' }, [0, 1], [0, 2]).pairs, [{ id: 'shot 1', old: [0, 2], new: [0, 1], expect: 'changed' }], 'a piece with no source range whose place got shorter');
  // Only what both movies hold of a shot is compared.
  assert.deepEqual(one(clip, clip, { change: 'same' }, [-1, 1], [-1, 1]).pairs, [{ id: 'shot 1', old: [0, 1], new: [0, 1], expect: 'same' }]);
  assert.deepEqual(one(clip, clip, { change: 'same' }, [9, 11], [9, 11]).pairs, [{ id: 'shot 1', old: [9, 10], new: [9, 10], expect: 'same' }]);
  assert.deepEqual(one(clip, clip, { change: 'same' }, [12, 14], [0, 2]).pairs, [], 'a shot the movie does not reach');
  // A shot the version before did not have.
  assert.deepEqual(pairsOf({ ...base, now: [clip], was: [], changes: [{ change: 'new' }], nowAt: [[2, 4]], wasAt: [] }), { pairs: [{ id: 'shot 1', new: [2, 4], expect: 'new' }], picture_only: 0 });
  // No word of either file is in what is asked: a piece goes by a number that stands for its file.
  const ask = askOf({
    ...base, version: 'b2', before: 'b1', now: [{ ...clip, what: 'SECRET SHOT', scale: 120 }], was: [clip], changes: [{ change: 'same', was: 0 }], nowAt: [[0, 2]], wasAt: [[0, 2]],
    lists: { titles: [{ from_s: 0, to_s: 1, what: 'SECRET TITLE' }], meant: [{ from_s: 1, to_s: 2, what: 'SECRET MEANT' }], pieces: [{ from_s: 4, to_s: 5, file: 'Pieces/Secret.mov', what: 'SECRET PIECE' }] },
    listsBefore: { pieces: [{ from_s: 3, to_s: 4, file: 'pieces/secret.mov', what: null }, { from_s: 5, to_s: 6, file: 'pieces/other.mov', what: null }] },
  });
  assert.ok(!/secret|other/i.test(JSON.stringify(ask)));
  assert.deepEqual([ask.pieces, ask.meant, ask.titles, ask.shots], [
    { old: [{ from_s: 3, to_s: 4, file: '#2' }, { from_s: 5, to_s: 6, file: '#1' }], new: [{ from_s: 4, to_s: 5, file: '#2' }] },
    [{ from_s: 1, to_s: 2, what: 'meant 1' }], [{ id: 'title 1', from_s: 0, to_s: 1 }], [{ id: 'shot 1', from_s: 0, to_s: 2, scale: 120 }],
  ]);
});

test('a version\'s movie is compared with the movie of the version before in the background: what the file does not say, and what it says and the movie does not show, are warnings', { skip: !hasFfmpeg() || hasFilters(['smptebars', 'testsrc2', 'mandelbrot', 'loop']).length > 0 }, async () => {
  const lane = await mint(d, 'compare-reader', ['read', 'propose']);
  ok(await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'Quay' }));
  const made = tmpDir('wf-compare');
  // Two made-up movies of eight seconds, four shots of two seconds each. In the second one the
  // second shot and the last two seconds are another picture; the rest is the same.
  const first = makeMovie(made, 'first', [{ pic: 'bars', s: 2, still: true }, { pic: 'busy', s: 2 }, { pic: 'fractal', s: 2 }, { pic: 'blue', s: 2 }]);
  const second = makeMovie(made, 'second', [{ pic: 'bars', s: 2, still: true }, { pic: 'red', s: 2 }, { pic: 'fractal', s: 2 }, { pic: 'red', s: 2 }]);
  const rows = (scale) => [
    { media: 'kite.mov', in: 1, out: 3, rec: [0, 48], what: 'kite up' },
    { media: 'pier.mov', in: 2, out: 4, rec: [48, 96], what: 'pier' },
    { media: 'gull.mov', in: 0, out: 2, rec: [96, 144], what: 'gull', scale },
    { media: 'rope.mov', in: 5, out: 7, rec: [144, 192], what: 'rope' },
  ];
  const pieces = [{ from_s: 6, to_s: 8, file: 'pieces/quay-end.mov', what: 'END CARD' }];
  const f1 = path.join('quay', 'quay-q1.json');
  const f2 = path.join('quay', 'quay-q2.json');
  const m1 = path.join(work, 'quay', 'quay-q1-preview.mp4');
  const m2 = path.join(work, 'quay', 'quay-q2-preview.mp4');
  save(f1, { part: 'Quay', version: 'q1', fps: 24, shots: rows(100), pieces });
  await look();
  // The second file says: the same four shots, the third shown larger, a title over the first,
  // and the same rendered piece at the end. Its movie shows none of that, and changes the second shot.
  save(f2, { part: 'Quay', version: 'q2', after: 'q1', fps: 24, shots: rows(120), pieces, titles: [{ from_s: 0.5, to_s: 1.5, what: 'QUAY TITLE' }] });
  fs.copyFileSync(second, m2);
  await look();
  await look();
  // The version before has no movie: said plainly, once, on the version, and nothing is measured.
  let all = await folders();
  let q2 = all.versions.find((x) => x.file === f2);
  const q1 = all.versions.find((x) => x.file === f1);
  assert.deepEqual(q2.movie_compare, { status: 'not compared', before: { id: q1.id, version: 'q1', branch: q1.branch }, line: 'Quay q1, the version before, has no movie, so the movie of Quay q2 is compared with nothing' });
  assert.deepEqual(q1.movie_compare, null, 'no version before, nothing to compare');
  assert.equal(all.problems.some((p) => p.check === 'movie compare'), false);
  let s = d.workFolders.streamState();
  assert.deepEqual([s.newest.find((x) => x.id === q2.id).preview, s.newest.find((x) => x.id === q2.id).compare, s.newest.find((x) => x.id === q1.id).compare], ['ready', 'not compared', null]);
  const stored = () => d.store.db.prepare("SELECT count(*) AS n FROM observations WHERE project = 'film' AND name = 'movie.compare'").get().n;
  const none = stored();

  // The movie of the version before appears: the two are compared, with no call from anyone.
  // While that runs the stream does not say the newer version's movie is ready.
  const seen = [];
  const watch = setInterval(() => { const x = d.workFolders.streamState().newest.find((e) => e.id === q2.id); if (x) seen.push([x.preview, x.checks, x.compare]); }, 2);
  fs.copyFileSync(first, m1);
  await look();
  await look();
  clearInterval(watch);
  assert.ok(seen.some(([preview, , compare]) => preview === 'pending' && compare === 'pending'), 'held while the comparison is due');
  assert.ok(seen.every(([preview, checks, compare]) => preview !== 'ready' || (checks !== 'pending' && compare !== 'pending')), JSON.stringify(seen.slice(-5)));
  all = await folders();
  q2 = all.versions.find((x) => x.file === f2);
  const c = q2.movie_compare;
  const counts = { changed_not_said: 2, said_not_changed: 1, pairs: 4, new_stretches: 0, uncovered: 0, gone: 0, piece_missing: 1, promised_not_seen: 1, promised_seen: 0, not_measured: 1, picture_only: 0 };
  assert.deepEqual([c.status, c.before, c.counts, c.ran], ['done', { id: q1.id, version: 'q1', branch: q1.branch }, counts, true], JSON.stringify(c));
  assert.equal(c.line, 'the movie of Quay q2 against the movie of Quay q1: 2 stretches changed that the file does not say; 1 change the file says is not seen; 1 rendered piece of Quay q1 is not in it as before; 1 thing the file\'s list says is not in the movie');
  assert.ok(c.pairs === undefined && !Number.isNaN(Date.parse(c.at)) && !Number.isNaN(Date.parse(c.measured_at)) && Number.isFinite(c.took_ms));
  assert.equal(stored(), none + 1);
  s = d.workFolders.streamState();
  assert.deepEqual([s.newest.find((x) => x.id === q2.id).preview, s.newest.find((x) => x.id === q2.id).compare], ['ready', 'done']);
  // One line under problems for each kind, each a warning, by shot number and the movie's clock.
  const lines = all.problems.filter((p) => p.version === q2.id && p.check === 'movie compare');
  assert.deepEqual(lines.map((p) => [p.warning, p.kind, p.count]), [[true, 'changed_not_said', 2], [true, 'said_not_changed', 1], [true, 'piece_missing', 1], [true, 'promised_not_seen', 1]]);
  assert.match(lines[0].reason, /^the movie of Quay q2 against the movie of Quay q1: shot 2 changed and the file does not say so, its picture( and detail)? at 0:02 to 0:04 \(and 1 more of this kind\)$/);
  assert.equal(lines[1].reason, 'the movie of Quay q2 against the movie of Quay q1: the file says shot 3 changed, and at 0:04 to 0:06 it looks and sounds as it did');
  assert.equal(lines[2].reason, 'the movie of Quay q2 against the movie of Quay q1: a rendered piece of Quay q1 is not in it as it was, at 0:06 to 0:08');
  assert.equal(lines[3].reason, 'the movie of Quay q2: the file says a title at 0:01 to 0:02, and the movie does not show it');
  assert.ok(lines.every((p) => !/QUAY TITLE|END CARD|quay-end/.test(p.reason)));
  // The owner reading the one version gets the whole answer, with the words of the two files.
  const full = (await shotsOf(q2.branch)).movie_compare;
  assert.deepEqual([full.status, full.counts, full.line], ['done', counts, c.line]);
  assert.deepEqual(full.pairs.map((p) => [p.id, p.expect, p.verdict]).sort(), [['piece:#1', 'same', 'changed_not_said'], ['shot 1', 'same', 'as_said'], ['shot 2', 'same', 'changed_not_said'], ['shot 3', 'changed', 'said_not_changed']]);
  assert.deepEqual(full.pairs.find((p) => p.id === 'piece:#1').piece, { file: 'pieces/quay-end.mov', what: 'END CARD' });
  assert.deepEqual(full.piece_missing.map((p) => [p.file, p.what, p.new, p.listed]), [['pieces/quay-end.mov', 'END CARD', [6, 8], true]]);
  assert.deepEqual(full.promised_not_seen.map((p) => [p.kind, p.id, p.what, p.from_s, p.to_s]), [['title', 'title 1', 'QUAY TITLE', 0.5, 1.5]]);
  assert.deepEqual(full.not_measured.map((p) => [p.kind, p.id]), [['scale', 'shot 3']]);
  assert.ok(Math.abs(full.old.duration_s - 8) < 0.2 && full.new.fps === 24 && typeof full.measured_line === 'string');
  assert.deepEqual((await optionOf(q2.branch)).followed.movie_compare, c, 'the story gives what the folder read gives');
  // An agent gets the counts and the flagged stretches by number and seconds: no line, no name, no word of a file.
  const agent = await readAs(lane, 'cut0://story/film');
  const got = optionsOf(agent.json).find((x) => x.branch === q2.branch).followed.movie_compare;
  assert.deepEqual([got.status, got.counts, Object.keys(got).sort()], ['done', counts, ['counts', 'status', 'stretches']]);
  assert.deepEqual([...new Set(got.stretches.map((x) => x.kind))], ['changed_not_said', 'said_not_changed', 'piece_missing', 'promised_not_seen']);
  assert.ok(got.stretches.every((x) => (x.id === undefined || /^(shot \d+( head| tail)?|piece:#\d+|title \d+)$/.test(x.id)) && Number.isFinite(x.from_s) && Number.isFinite(x.to_s)), JSON.stringify(got.stretches));
  assert.deepEqual(got.stretches.filter((x) => x.kind !== 'changed_not_said'), [
    { kind: 'said_not_changed', id: 'shot 3', from_s: 4, to_s: 6 }, { kind: 'piece_missing', from_s: 6, to_s: 8 }, { kind: 'promised_not_seen', id: 'title 1', promised: 'title', from_s: 0.5, to_s: 1.5 },
  ]);
  assert.ok(!/QUAY TITLE|END CARD|quay-end/.test(agent.text));
  // What the comparison itself keeps, which any agent of the project may read, holds no word of a file either.
  const kept = await readAs(lane, `cut0://movie-compare/film/${q2.branch}`);
  assert.deepEqual([kept.status, kept.json.stored, kept.json.changed_not_said, kept.json.before], [200, true, 2, q1.branch]);
  assert.ok(!/QUAY TITLE|END CARD|quay-end|kite|pier|gull|rope/.test(kept.text));

  // The same two movies and the same two files again (cut0 started again with that answer lost
  // from its state): the comparison gives the answer it kept, and reads no movie a second time.
  await d.stop();
  const stateFile = path.join(dataDir, 'work-folders', 'state.json');
  const old = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(old.previews[q2.id].compare.status, 'done');
  delete old.previews[q2.id].compare;
  fs.writeFileSync(stateFile, JSON.stringify(old));
  d = await startTestDaemon('wf', { dataDir, workFolders: false, workFoldersSettleMs: 0, claudeProjects: claudeRoot, claudeCode: false, fcpWatch: false });
  await look();
  await look();
  const again = (await versionOf(f2)).movie_compare;
  assert.deepEqual([again.status, again.ran, again.measured_at, again.counts], ['done', false, c.measured_at, counts]);
  assert.equal(stored(), none + 1, 'nothing was measured or kept a second time');

  // The movie of the version before goes, and the newer movie is saved again: said plainly, once, and not tried again.
  fs.rmSync(m1);
  fs.copyFileSync(first, m2);
  await look();
  await look();
  const gone = (await versionOf(f2)).movie_compare;
  assert.deepEqual([gone.status, gone.line], ['not compared', 'the movie of Quay q1 is no longer in its folder, so the two movies are not compared']);
  await look();
  await look();
  assert.deepEqual((await versionOf(f2)).movie_compare, gone);
  assert.equal(stored(), none + 1);
  assert.equal((await folders()).problems.some((p) => p.version === q2.id && p.check === 'movie compare'), false);
});

// ---------- measured against the owner's rules ----------

test('a version picked up from the folder is measured against the owner\'s standing rules, as a warning', async () => {
  const p = ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'rule', topics: ['pace'], text: 'MADE-UP-RULE no shot past a second and a half' }), 201);
  ok(await ownerPost(d, 'check', { project: 'film', measure: 'shot.length', max: 1.5, precedent: p.ref }), 201);
  save('measured/ending-m1.json', { part: 'Ending', version: 'm1', shots: [{ media: 'clip30.mp4', in: 0, out: 1, what: 'short' }, { media: 'clip25.mov', in: 0, out: 2.5, what: 'long hold' }] });
  await look();
  const v = await versionOf(path.join('measured', 'ending-m1.json'));
  assert.ok(v?.branch, JSON.stringify(v));
  const latest = () => d.store.db.prepare('SELECT data FROM version_results WHERE project = ? AND branch = ? ORDER BY event DESC LIMIT 1').get('film', v.branch);
  const r = JSON.parse((await waitFor(latest, { timeoutMs: 10000 })).data);
  assert.deepEqual([r.rule_count, r.breaks, r.shots], [1, 1, 2], JSON.stringify(r));
  assert.equal(d.store.getBranch(v.branch).state, 'done', 'a break is a warning, never a refusal');
});

// ---------- by its Claude Code name ----------

test('the switch takes a path or a Claude Code name, never both, and checks a path found by name as it checks a typed one', () => {
  const keep = [dataDir, `${dataDir}-keys`];
  const refusalOf = (fn) => { try { fn(); } catch (e) { return e; } return null; };
  const byName = (place, name = folderNameOf(place)) => validateWorkFolder({ project: 'film', claude_code_folder: name, on: true }, { keep, placeOf: () => place });
  // A place that passes gives the same switch as the path typed.
  assert.deepEqual(byName(work), validateWorkFolder({ project: 'film', folder: work, on: true }, { keep }));
  assert.deepEqual(validateWorkFolder({ project: 'film', claude_code_folder: folderNameOf(work), on: false }, { placeOf: () => work }), { source: SOURCE, folder: work, on: false, project: 'film' });
  // Every refusal a typed path gets, with the same words and status, on the field that was sent.
  for (const place of [dataDir, path.join(dataDir, 'previews'), path.dirname(dataDir), `${dataDir}-keys`, os.homedir(), '/', path.join(work, 'absent')]) {
    const typed = refusalOf(() => validateWorkFolder({ project: 'film', folder: place, on: true }, { keep }));
    const named = refusalOf(() => byName(place));
    assert.ok(typed?.name === 'Refusal' && named?.name === 'Refusal', place);
    assert.deepEqual([named.status, named.problems.map((p) => p.fix), named.problems.map((p) => p.field)], [typed.status, typed.problems.map((p) => p.fix), ['claude_code_folder']], place);
  }
  // No place known, no connector to ask, or a place whose dashed form is not the name: the same fix, with no path in it.
  for (const e of [
    refusalOf(() => byName(null, '-synthetic-nowhere')), refusalOf(() => validateWorkFolder({ project: 'film', claude_code_folder: '-synthetic-nowhere', on: true })),
    refusalOf(() => byName(work, '-synthetic-nowhere')), refusalOf(() => byName(path.join(work, 'sheets'), folderNameOf(work))), refusalOf(() => byName('relative/place', 'relative-place')),
    refusalOf(() => validateWorkFolder({ project: 'film', claude_code_folder: folderNameOf(work), on: false }, { placeOf: () => null })),
  ]) {
    assert.deepEqual([e?.name, e?.status, e?.problems], ['Refusal', 404, [{ field: 'claude_code_folder', fix: NO_PLACE }]]);
    assert.ok(!e.message.includes(work));
  }
  assert.equal(NO_PLACE, "cut0 does not know this folder's place yet: turn on Read its chats for it, or give the folder's full path.");
  // Both, or a name that is no name.
  const both = refusalOf(() => validateWorkFolder({ project: 'film', folder: work, claude_code_folder: folderNameOf(work), on: true }, { placeOf: () => work }));
  assert.deepEqual([both.status, both.problems[0].field], [422, 'claude_code_folder']);
  assert.match(both.message, /never both/);
  assert.ok(!both.message.includes(work));
  for (const name of [7, '', null, ['x'], {}]) assert.equal(refusalOf(() => validateWorkFolder({ project: 'film', claude_code_folder: name, on: true }, { placeOf: () => work }))?.status, 422, JSON.stringify(name));
});

test('a follower is handed what the Claude Code connector knows: with nothing handed in it follows a typed path as before and refuses a name', async () => {
  const place = tmpDir('wf-handed');
  const name = folderNameOf(place);
  // A follower on a store of its own, with no daemon around it.
  const made = (places) => {
    const data = tmpDir('wf-alone');
    const store = openStore(path.join(data, 'x.db'));
    store.createProject(DAEMON, { id: 'film' });
    const wf = createWorkFolders({ store, dataDir: data, ...(places ? { places } : {}) });
    return {
      send: (body) => store.ownerFinish(store.ownerBegin([{ op: 'work_folder', project: 'film', on: true, ...body }])),
      row: () => { wf.tick(); return wf.route('/api/board/work-folders', new URLSearchParams()).folders.find((x) => x.folder === place); },
      end: async () => { await wf.stop(); store.close(); },
    };
  };
  const noPlace = (e) => e.name === 'Refusal' && e.status === 404 && e.problems.length === 1 && e.problems[0].fix === NO_PLACE && !e.message.includes(place);
  const alone = made(null);
  try {
    assert.throws(() => alone.send({ claude_code_folder: name }), noPlace);
    assert.equal(alone.row(), undefined, 'a refused name follows nothing');
    alone.send({ folder: place });
    assert.deepEqual([alone.row().on, alone.row().project, alone.row().claude_code_folder], [true, 'film', null]);
  } finally { await alone.end(); }
  // Handed the two answers: where a folder of a name is, and which names the Claude Code read lists.
  const asked = [];
  const handed = made({ placeOf: (n) => { asked.push(n); return n === name ? place : null; }, names: () => new Set([name]) });
  try {
    assert.throws(() => handed.send({ claude_code_folder: '-synthetic-nowhere' }), noPlace);
    handed.send({ claude_code_folder: name });
    assert.deepEqual([handed.row().on, handed.row().claude_code_folder, asked], [true, name, ['-synthetic-nowhere', name]]);
  } finally { await handed.end(); }
});

test('a Claude Code folder is followed for versions by its name: cut0 finds the path from that folder\'s own lines, and it reaches no agent and no refusal', async () => {
  const named = tmpDir('wf-named');
  const name = folderNameOf(named);
  const typed = tmpDir('wf-typed');
  const gone = path.join(tmpDir('wf-gone'), 'absent');
  const target = tmpDir('wf-target');
  const link = path.join(tmpDir('wf-links'), 'cut');
  fs.symlinkSync(target, link);
  const sessions = { [name]: 'b1b1b1b1-0000-4000-8000-0000000000b1', [folderNameOf(os.homedir())]: 'b2b2b2b2-0000-4000-8000-0000000000b2', [folderNameOf(gone)]: 'b3b3b3b3-0000-4000-8000-0000000000b3', [folderNameOf(link)]: 'b4b4b4b4-0000-4000-8000-0000000000b4' };
  // A stand-in chat of one line in a Claude Code folder, as Claude Code names it for a working folder.
  const chat = (cwd) => {
    const folder = folderNameOf(cwd);
    fs.mkdirSync(path.join(claudeRoot, folder), { recursive: true });
    const line = { sessionId: sessions[folder], version: '9.9.9-test', cwd, gitBranch: 'main', userType: 'external', isSidechain: false, uuid: crypto.randomUUID(), type: 'user', timestamp: new Date(Date.now() - 1000).toISOString(), message: { role: 'user', content: 'made-up words' } };
    fs.writeFileSync(path.join(claudeRoot, folder, `${sessions[folder]}.jsonl`), `${JSON.stringify(line)}\n`);
    return folder;
  };
  const ccFolder = async (n) => ok(await boardGet(d, '/api/board/claude-code')).folders.find((x) => x.name === n);
  const chatsOn = async (n) => { ok(await ownerPost(d, 'connector', { source: 'claude-code', folder: n, on: true, project: 'film' }), 201); d.claudeCode.tick(); };
  const follow = (body) => ownerPost(d, 'work_folder', { project: 'film', on: true, ...body });
  const lastSwitch = () => JSON.parse(d.store.db.prepare("SELECT payload FROM events WHERE kind = 'connector' ORDER BY id DESC LIMIT 1").get().payload);
  const rowOf = async (folder) => (await folders()).folders.find((x) => x.folder === folder);
  const refusals = [];
  const refused = async (body, status, fix) => {
    const r = await follow(body);
    assert.equal(r.status, status, r.text);
    if (typeof fix === 'string') assert.deepEqual(r.json.problems, [{ field: 'claude_code_folder', fix }]);
    else assert.match(r.json.problems[0].fix, fix);
    refusals.push(r.text);
  };
  for (const cwd of [named, os.homedir(), gone, link]) chat(cwd);
  const switches = () => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'connector'").get().n;

  // Off: nothing under the folder is read, so cut0 knows no place for it and the name is refused.
  d.claudeCode.tick();
  assert.deepEqual([(await ccFolder(name)).on, (await ccFolder(name)).has_path], [false, false]);
  const n0 = switches();
  await refused({ claude_code_folder: name }, 404, NO_PLACE);
  await refused({ claude_code_folder: '-synthetic-no-such-folder' }, 404, NO_PLACE);
  await refused({ claude_code_folder: named }, 404, NO_PLACE);
  // A folder whose chats are on and whose lines name another place: no path that dashes to it, refused.
  const alpha = await ccFolder(CC_FOLDER);
  assert.deepEqual([alpha.on, alpha.has_path], [true, false]);
  await refused({ claude_code_folder: CC_FOLDER }, 404, NO_PLACE);

  // Its chats turned on: the place is learned from its own line, and the read says only that it is known.
  await chatsOn(name);
  const known = await ccFolder(name);
  assert.equal(known.has_path, true);
  assert.equal(Object.values(known).some((v) => typeof v === 'string' && v.includes(path.sep)), false, 'no path in the read');
  // Both a path and a name: refused.
  await refused({ folder: named, claude_code_folder: name }, 422, /never both/);
  assert.equal(switches(), n0 + 1, 'no switch was written by a refused action');

  // By name: the same switch a typed path writes, kept as the real path, class N.
  ok(await follow({ claude_code_folder: name }), 201);
  const p = lastSwitch();
  assert.deepEqual([p.source, p.folder, p.on, p.project, p.claude_code_folder], [SOURCE, named, true, 'film', undefined]);
  assert.equal(d.store.db.prepare("SELECT class FROM events WHERE kind = 'connector' ORDER BY id DESC LIMIT 1").get().class, 'N');
  fs.writeFileSync(path.join(named, 'ending-n1.json'), JSON.stringify({ part: 'Ending', version: 'n1', shots: [{ media: 'clip30.mp4', in: 0, out: 1, what: 'the wide', why: 'WHY-BY-NAME' }] }));
  await look();
  const row = await rowOf(named);
  assert.deepEqual([row.on, row.project, row.versions, row.claude_code_folder], [true, 'film', 1, name]);
  const v = (await folders()).versions.find((x) => x.folder === named);
  assert.match(v.branch, /^b\d+$/, 'the folder followed by name gives its versions like any other');

  // The work folders read names the Claude Code folder a path dashes to only when the Claude Code read lists one.
  assert.equal((await rowOf(work)).claude_code_folder, null);
  ok(await follow({ folder: typed }), 201);
  await look();
  assert.equal((await rowOf(typed)).claude_code_folder, null);
  fs.mkdirSync(path.join(claudeRoot, folderNameOf(typed)));
  assert.equal((await rowOf(typed)).claude_code_folder, folderNameOf(typed), 'listed, on or off');
  assert.equal((await ccFolder(folderNameOf(typed))).has_path, false, 'a typed path teaches the connector nothing');

  // The checks of a typed path apply to a path found by name: the home folder, a folder that is gone.
  for (const cwd of [os.homedir(), gone, link]) await chatsOn(folderNameOf(cwd));
  for (const cwd of [os.homedir(), gone, link]) assert.equal((await ccFolder(folderNameOf(cwd))).has_path, true);
  await refused({ claude_code_folder: folderNameOf(os.homedir()) }, 422, 'folder is the folder the versions are saved in, not the whole disk or your home folder.');
  await refused({ claude_code_folder: folderNameOf(gone) }, 404, 'there is no folder at that path on this Mac: give the absolute path of the folder the versions are saved in.');
  // A place that is a link is kept as its real path, and still answers to the name it was found under.
  ok(await follow({ claude_code_folder: folderNameOf(link) }), 201);
  await look();
  assert.deepEqual([lastSwitch().folder, lastSwitch().given], [target, link]);
  assert.equal((await rowOf(target)).claude_code_folder, folderNameOf(link));

  // No refusal carries a path, and no agent read carries the path, the name or the new fields.
  for (const text of refusals) for (const word of [named, path.basename(named), os.homedir(), gone, path.dirname(gone), link, target]) assert.ok(!text.includes(word), `a refusal carries ${word}: ${text}`);
  const lane = await mint(d, 'reader-by-name', ['read', 'propose']);
  const reads = [
    await readAs(lane, 'cut0://story/film'), await readAs(lane, 'cut0://project/film'), await readAs(lane, 'cut0://projects'), await readAs(lane, `cut0://branch/${v.branch}`),
    await readAs(lane, `cut0://shots/film/${v.branch}`), await tool(d, lane, 'find', { project: 'film', type: 'branch' }), await tool(d, lane, 'find', { project: 'film', type: 'observation' }),
    await tool(d, lane, 'work_folder', { project: 'film', claude_code_folder: name, on: true }),
  ];
  for (const r of reads) {
    assert.ok(r.status < 500, `${r.status} ${r.text}`);
    for (const word of [named, path.basename(named), name, target, path.basename(target), 'has_path', 'claude_code_folder', 'ending-n1']) assert.ok(!r.text.includes(word), `an agent read carries ${word}: ${r.text.slice(0, 300)}`);
  }
  const asAgent = await request(`${d.api}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'work_folder', project: 'film', claude_code_folder: name, on: false }] }, headers: bearer(lane) });
  assert.ok([401, 403].includes(asAgent.status) && !asAgent.text.includes(named), `${asAgent.status}`);

  // Off by name; then a restart keeps what was learned, with nothing read again.
  ok(await follow({ claude_code_folder: name, on: false }), 201);
  await look();
  assert.deepEqual([(await rowOf(named)).on, (await rowOf(named)).claude_code_folder], [false, name]);
  await d.stop();
  d = await startTestDaemon('wf', { dataDir, workFolders: false, workFoldersSettleMs: 0, claudeProjects: claudeRoot, claudeCode: false, fcpWatch: false });
  assert.equal((await ccFolder(name)).has_path, true);
  ok(await follow({ claude_code_folder: name }), 201);
  await look();
  assert.deepEqual([(await rowOf(named)).on, (await rowOf(named)).versions, lastSwitch().folder], [true, 1, named]);
});

test('versions whose movie is one file under two names have its picture each', async () => {
  const at = (n) => path.join(work, 'sheets', `twice-v${n}-preview.mp4`);
  for (const n of [1, 2]) save(`sheets/twice-v${n}.json`, { part: 'Twice', version: `v${n}`, shots: [{ media: 'never-read-in.mp4', in: 0, out: 1 }] });
  fs.copyFileSync(media['clip30.mp4'], at(1));
  fs.linkSync(at(1), at(2));
  await look();
  for (const n of [1, 2]) {
    const given = await stillOf(await optionOf((await versionOf(path.join('sheets', `twice-v${n}.json`))).branch));
    assert.equal(given.status, 'ready', `v${n}: ${JSON.stringify(given)}`);
  }
});

// ---------- docs ----------

test('the contract and the switch are described where the repo describes its connectors', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const page = read('docs/how-to/work-folders.md');
  for (const word of ['movie_compare', 'changed_not_said', 'said_not_changed', 'piece_missing', 'promised_not_seen', 'picture_only']) assert.ok(read('docs/how-to/work-folders.md').includes(word), word);
  for (const word of ['work_folder', '/api/board/work-folders', '"shots"', '-preview', 'reasons.before_pick', 'unplaced']) assert.ok(page.includes(word), word);
  assert.ok(read('docs/README.md').includes('how-to/work-folders.md'));
  // Following a folder by its Claude Code name: the field, the fix word for word, and what the two reads gain.
  for (const word of ['claude_code_folder', NO_PLACE, 'has_path', 'claude-code-sessions.md#where-a-folder-is']) assert.ok(page.includes(word), word);
  const connector = read('docs/how-to/claude-code-sessions.md');
  for (const word of ['has_path', '## Where a folder is', 'work-folders.md#turn-a-folder-on-or-off', 'state.json']) assert.ok(connector.includes(word), word);
  for (const word of ['claude_code_folder', 'never both', NO_PLACE]) assert.ok(read('docs/reference/owner-actions.md').includes(word), word);
  for (const word of ['has_path', 'claude_code_folder', 'claude-code-sessions.md#where-a-folder-is']) assert.ok(read('docs/reference/http-api.md').includes(word), word);
  for (const f of ['docs/how-to/claude-code-sessions.md', 'docs/reference/owner-actions.md', 'docs/reference/http-api.md', 'src/claude-code/places.mjs', 'src/claude-code/connector.mjs', 'test/claude-code.test.mjs']) {
    assert.ok(!read(f).includes(String.fromCharCode(0x2014)), `${f} has no em dash`);
  }
  assert.ok(read('docs/reference/owner-actions.md').includes('work_folder'));
  assert.ok(read('docs/reference/http-api.md').includes('/api/board/work-folders'));
  assert.ok(read('docs/reference/http-api.md').includes('| `work_folders` |'), 'the stream state is in the stream\'s table');
  for (const word of ['work_folders', 'unusable', 'refused', '`fps`', '`rec`', '`preview_from_s`', 'part_in_s', 'movie_in_s']) assert.ok(page.includes(word), word);
  for (const word of ['why_from', 'whys_carried', 'removed_shots', '"why": false', '`keep`', 'trimmed', 'moved', '`liked`', 'liked_from', 'lost_liked', 'lost_liked_shots', 'reported_by', '"liked": false',
    '`trans_out`', 'transition_out', '`reframe`', '`adjusted`', 'titles_changed', 'pieces_changed', '`meant`', '`edit_table`', 'movie_checks', 'unsure']) assert.ok(page.includes(word), word);
  for (const f of ['docs/how-to/work-folders.md', 'src/work-folders/follower.mjs', 'src/work-folders/version-file.mjs', 'src/work-folders/settings.mjs', 'test/work-folders.test.mjs']) {
    assert.ok(!read(f).includes(String.fromCharCode(0x2014)), `${f} has no em dash`);
  }
});
