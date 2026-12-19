// A clip that is in the film as two files, in two folders, and one of the folders is taken out: the file that
// is left stands in for the other. The recordings are made here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, request, board, boardGet, ownerPost, bearer, mint, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { record, write, remake } from './copy-made.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { createOwnerIngest } from '../src/ingest/owner.mjs';
import { copyIndexOf } from '../src/copies.mjs';
import { leavingWords } from '../src/board/choose-folder.js';
import { contentId } from '../src/media.mjs';

let d;
let agent;
const dir = tempDir('folder-out-copies');
const [camera, edit] = ['camera', 'edit'].map((n) => path.join(dir, n));
const id = {};
const ok = (r, status = 201) => { assert.equal(r.status, status, `${r.status} ${r.text}`); return r.json; };
const idle = () => waitFor(() => d.store.jobSummary('film').idle, { timeoutMs: 240000, everyMs: 50 });
const LANE = agentActor('cutter');
const version = (label, ids, more = {}) => d.store.addBranch(LANE, 'film', { scene: 'film', label, rationale: 'made up', ranges: ids.map((asset, i) => ({ asset, in: 1 + i, out: 2 + i })), ...more }).id;
const leaving = async (folder) => ok(await request(`http://127.0.0.1:${d.port}/api/owner/leaving`, { method: 'POST', body: { project: 'film', folder }, headers: board(d) }), 200);

before(async () => {
  const small = ['-vf', 'scale=256:144', '-r', '25', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k'];
  const files = { boat: await write(`${camera}/boat.mp4`, record({ scene: 3, take: 31, seconds: 6 })), pier: await write(`${camera}/pier.mp4`, record({ scene: 5, take: 52, seconds: 6 })) };
  fs.mkdirSync(edit, { recursive: true });
  files.small = await remake(files.boat, `${edit}/boat.mov`, small);
  for (const [k, f] of Object.entries(files)) id[k] = (await contentId(f)).id;
  d = await startTestDaemon('folder-out-copies', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), fcpWatch: false, fcpBases: false, claudeCode: false, workFolders: false, backup: false });
  ok(await ownerPost(d, 'ingest', { project: 'film', folder: camera, title: 'A made-up film' }));
  await idle();
  ok(await ownerPost(d, 'ingest', { project: 'film', folder: edit }));
  await idle();
  agent = await mint(d, 'reader', ['read']);
});
after(async () => { await d?.stop(); });

test('the file that is left is the clip, in a version that was dropped, in what the question says, and for an agent', async () => {
  const media = async () => ok(await boardGet(d, '/api/board/media?project=film&limit=24&offset=0'), 200).assets.map((a) => a.id).sort();
  const shots = async (v) => ok(await boardGet(d, `/api/board/shots?project=film&version=${v}`), 200).shots;
  const agentReads = (uri) => request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(agent) });
  const whole = await media();
  assert.deepEqual(copyIndexOf(d.store, 'film').siblingsOf.get(id.small)?.toSorted(), [id.boat, id.small].sort(), 'the two files are one clip');
  assert.match((await agentReads(`cut0://asset/${id.small}`)).text, new RegExp(`Another file of the recording in ${id.boat}`));
  const [used, dropped] = [version('first', [id.boat]), version('second', [id.boat, id.pier])];
  ok(await ownerPost(d, 'verdict', { target: dropped, verdict: 'cut' }));

  // A version that stands keeps the file it was cut from, and is as sharp as it was.
  assert.deepEqual(await leaving(camera), { name: 'camera', clips: 2, stay: 1, shared: 0 });
  ok(await ownerPost(d, 'take_out', { project: 'film', folder: camera }));
  assert.deepEqual(await media(), [id.boat, id.small].sort());
  assert.deepEqual((await shots(used)).map((s) => s.clip), [id.boat]);
  ok(await ownerPost(d, 'ingest', { project: 'film', folder: camera }));
  await idle();

  ok(await ownerPost(d, 'verdict', { target: used, verdict: 'cut' }));
  assert.deepEqual(await leaving(camera), { name: 'camera', clips: 1, stay: 0, shared: 1 }, 'one clip leaves, the other is in the folder that is left');
  assert.deepEqual(await leaving(edit), { name: 'edit', clips: 0, stay: 0, shared: 1 });
  ok(await ownerPost(d, 'take_out', { project: 'film', folder: camera }));
  assert.deepEqual(await media(), [id.small]);
  const was = await shots(dropped);
  assert.deepEqual(was.map((s) => [s.clip, s.source_in_s, s.source_out_s]), [[id.small, 1, 2], [id.pier, 2, 3]], 'at the same times');
  const still = async (s) => { const r = await request(`http://127.0.0.1:${d.port}/api/board/stills`, { method: 'POST', body: { stills: [{ project: 'film', recipe: 'range', of: { asset: s.clip, in: s.source_in_s, out: s.source_out_s } }] }, headers: board(d) }); return ok(r, 200).stills[0].status; };
  assert.deepEqual([await still(was[0]), await still(was[1])], ['ready', 'none'], 'its picture is there, and that of a clip with no other file is not');
  const r = await agentReads(`cut0://asset/${id.boat}`);
  assert.equal(r.status, 410);
  assert.match(r.text, new RegExp(`${id.small} is another file of the same clip: work with that`));
  assert.equal((await agentReads(`cut0://asset/${id.small}`)).text.includes(id.boat), false, 'the one that is out is not named');

  ok(await ownerPost(d, 'ingest', { project: 'film', folder: camera }));
  await idle();
  assert.deepEqual(await media(), whole);
  assert.deepEqual((await shots(dropped)).map((s) => s.clip), [id.boat, id.pier]);
  assert.equal(copyIndexOf(d.store, 'film').canonicalOf.get(id.small), id.boat);
});

test('two files that were both told by a third stay one clip when that is out', () => {
  const s = openStore(path.join(tempDir('folder-out-copies-three'), 'cut0.db'));
  createOwnerIngest({ store: s, ingest: { stopHidden() {}, folder: () => ({ id: 1 }), needs: null }, dataDir: dir });
  const own = (op, body) => { const b = s.ownerBegin([{ op, project: 'film', ...body }]); s.ownerFinish({ challenge: b.challenge, events: b.events }); };
  s.createProject(DAEMON, { id: 'film' });
  const [first, second, third, other] = [1, 2, 3, 4].map((n) => `a${String(n).padStart(16, '0')}`);
  const at = { [first]: ['/Volumes/Work/camera', 1920], [second]: ['/Volumes/Work/edit', 1280], [third]: ['/Volumes/Work/phone', 640], [other]: ['/Volumes/Work/phone', 640] };
  for (const folder of ['camera', 'edit', 'phone']) s.addFolder(DAEMON, 'film', { path: `/Volumes/Work/${folder}` });
  const MADE = extractorActor('copy', 'made', '1');
  for (const [clip, [folder, width]] of Object.entries(at)) s.recordAsset(MADE, 'film', { id: clip, path: `${folder}/${clip}.mov`, type: 'video', probe: { type: 'video', duration: clip === other ? 30 : 10, width, height: (width * 9) / 16, rate: '25' } });
  for (const clip of [second, third]) s.observe(s.startRun(MADE, 'film', { asset: clip }), [{ name: 'copy.of', value: { of: first, offset_s: 0.04, sound_offset_s: 0, looked: [{ asset: first, same: true }] } }]);
  const index = () => copyIndexOf(s, 'film');
  const groups = () => index().groups.map((g) => [g.canonical, g.copies.map((c) => c.asset)]);
  assert.deepEqual(groups(), [[first, [first, second, third]]]);

  own('take_out', { folder: '/Volumes/Work/camera' });
  assert.deepEqual(groups(), [[second, [second, third]]], 'they are one clip still, and counted once');
  assert.deepEqual([first, second, third, other].map((x) => index().canonicalOf.get(x) ?? null), [second, second, second, null], 'what a version says of the first counts for them');
  assert.deepEqual(index().siblingsOf.get(first), [second, third]);
  own('take_out', { folder: '/Volumes/Work/edit' });
  assert.deepEqual([groups(), index().canonicalOf.get(first), index().linked_asset_count], [[], third, 0]);
  own('take_out', { folder: '/Volumes/Work/phone' });
  assert.deepEqual([groups(), index().canonicalOf.size], [[], 0]);
  for (const folder of ['camera', 'edit', 'phone']) s.addFolder(DAEMON, 'film', { path: `/Volumes/Work/${folder}` });
  assert.deepEqual(groups(), [[first, [first, second, third]]]);
  s.close();
});

test('the question says how many clips leave, and why the others stay', () => {
  const says = (clips, stay, shared) => leavingWords({ name: 'camera', clips, stay, shared }).replace('Take camera out? ', '').replace(' The files stay where they are.', '');
  assert.deepEqual([[1, 0, 0], [3, 0, 0], [3, 1, 0], [4, 2, 0], [1, 1, 0], [2, 2, 0], [0, 0, 2], [0, 0, 1], [1, 0, 1], [3, 1, 2], [1, 1, 2], [0, 0, 0]].map((x) => says(...x)), [
    'Its clip leaves the film.', 'Its 3 clips leave the film.',
    '2 of its 3 clips leave the film. 1 is used in a version and stays.', '2 of its 4 clips leave the film. 2 are used in versions and stay.',
    'Its clip is used in a version and stays.', 'Its 2 clips are used in versions and stay.',
    'Its clips are in another folder of the film and stay.', 'Its clip is in another folder of the film and stays.', '1 of its 2 clips leaves the film.',
    '2 of its 5 clips leave the film. 1 is used in a version and stays.', 'No clip leaves the film.', 'No clip leaves the film.',
  ]);
});
