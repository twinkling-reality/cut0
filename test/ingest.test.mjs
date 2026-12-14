// Ingest end to end: a folder of synthetic media becomes assets with content ids, extractor runs
// and observations, moments, proxies and full hashes; jobs report progress, survive a restart and
// are not repeated; an export of moments downloads from the board.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, boardGet, tool, mint, bearer, waitFor, probe } from './helpers.mjs';

let d;
let dir;
let folder;
let tok;
let wall;
const idle = (daemon, project = 'demo') => waitFor(() => { const j = daemon.store.jobSummary(project); return j.total > 1 && j.idle ? j : null; }, { timeoutMs: 300000, everyMs: 100 });

before(async () => {
  dir = tmpDir('ingest');
  folder = path.join(dir, 'footage');
  await makeMedia(folder, ['tone.wav', 'clip30.mp4', 'held.mp4', 'still.jpg', 'interlaced.mpg', 'clip25.mov']);
  fs.mkdirSync(path.join(folder, '.hidden'));
  fs.writeFileSync(path.join(folder, 'notes.txt'), 'not media');
  fs.mkdirSync(path.join(folder, 'Library.photoslibrary'));
  fs.copyFileSync(path.join(folder, 'still.jpg'), path.join(folder, 'Library.photoslibrary', 'inside.jpg'));
  d = await startTestDaemon('ingest', { dataDir: path.join(dir, 'data') });
  tok = await mint(d, 'lane-a');
  const t0 = Date.now();
  const r = await tool(d, d.leadToken, 'ingest', { project: 'demo', folder, title: 'Demo' });
  assert.equal(r.status, 200, r.text);
  await idle(d);
  wall = (Date.now() - t0) / 1000;
});
after(async () => { await d?.stop(); });

const obs = (asset, name) => d.store.listObservations({ project: 'demo', asset, name, full: true })[0];
const byType = (type) => d.store.listAssets('demo', { type });

test('every media file becomes one asset; hidden files, bundles and other files are skipped', () => {
  const assets = d.store.listAssets('demo');
  assert.equal(assets.length, 6, assets.map((a) => a.type).join());
  assert.deepEqual(Object.fromEntries(['video', 'audio', 'image'].map((t) => [t, byType(t).length])), { video: 4, audio: 1, image: 1 });
  for (const a of assets) assert.match(a.id, /^a[0-9a-f]{16}$/);
  const summary = d.store.jobSummary('demo');
  assert.equal(summary.by_status.failed ?? 0, 0, JSON.stringify(d.store.listJobs({ project: 'demo', status: 'failed' })));
  assert.ok(wall < 120, `ingest took ${wall} s`);
});

test('each extractor run is registered with its tool, version and parameters; observations point at it', () => {
  const tone = byType('audio')[0];
  const o = obs(tone.id, 'loudness.summary');
  const run = d.store.getRun(o.run);
  assert.equal(run.extractor, 'cut0.loudness');
  assert.match(run.version, /^ffmpeg \d/);
  assert.equal(run.params.block_s, 0.05);
  assert.ok(Math.abs(o.value.integrated - -23) <= 0.2, String(o.value.integrated));
  const sound = d.store.getRun(obs(tone.id, 'sound.windows').run);
  assert.match(sound.version, /cut0-extract 1; macOS/);
});

test('measurements: a held frame is found, speech is skipped where none is heard, Vision looks once a second', () => {
  const held = d.store.listAssets('demo').find((a) => obs(a.id, 'motion.held')?.value.count === 1);
  assert.ok(held, 'one asset has one held frame');
  assert.equal(obs(held.id, 'motion.held').value.frames[0].frame, 60);
  const speechJobs = d.store.listJobs({ project: 'demo' }).filter((j) => j.kind === 'speech');
  assert.ok(speechJobs.length >= 3);
  assert.ok(speechJobs.every((j) => j.status === 'skipped' && /no speech heard/.test(j.note)), speechJobs.map((j) => j.note).join('; '));
  assert.equal(d.store.listObservations({ project: 'demo', name: 'speech.text' }).length, 0);
  for (const v of byType('video')) assert.ok(obs(v.id, 'vision.frames').value.frames.length >= 2, v.id);
  assert.equal(obs(byType('image')[0].id, 'vision.frames').value.frames.length, 1);
});

test('moments cover each asset in order, cut on the asset\'s own grid', () => {
  for (const a of [...byType('video'), ...byType('audio')]) {
    const ms = d.store.listObservations({ project: 'demo', asset: a.id, name: 'segment.moment' });
    assert.ok(ms.length >= 1, a.id);
    assert.equal(ms[0].about.in_s, 0);
    for (let i = 1; i < ms.length; i++) assert.equal(ms[i].about.in, ms[i - 1].about.out);
    assert.ok(Math.abs(ms[ms.length - 1].about.out_s - a.duration) < 0.05, `${a.id} ends at ${ms[ms.length - 1].about.out_s} of ${a.duration}`);
  }
});

test('proxies where a browser needs them: the camcorder clip plays as 59.94p H.264 from the board', async () => {
  const cam = d.store.listAssets('demo').find((a) => a.field_order === 'tt');
  assert.ok(cam.media.proxy);
  assert.ok(cam.media.serve.startsWith(path.join(d.dataDir, 'proxies')));
  const v = (await probe(cam.media.serve)).streams.find((s) => s.codec_type === 'video');
  assert.equal(v.r_frame_rate, '60000/1001');
  const r = await boardGet(d, `/media/asset/${cam.id}/file`, { range: 'bytes=0-1' });
  assert.equal(r.status, 206);
  assert.equal(r.headers['content-type'], 'video/mp4');
  const bad = await boardGet(d, `/media/asset/${cam.id}/file`, { range: 'bytes=999999999-' });
  assert.equal(bad.status, 416);
  assert.match(bad.headers['content-range'], /^bytes \*\/\d+$/);
  const poster = await boardGet(d, `/media/asset/${cam.id}/poster`);
  assert.equal(poster.status, 200);
  assert.equal(poster.headers['content-type'], 'image/jpeg');
});

test('full hashes come in the background; progress reaches 1 for every finished job', () => {
  for (const a of d.store.listAssets('demo')) assert.match(a.full_hash, /^[0-9a-f]{64}$/);
  for (const j of d.store.listJobs({ project: 'demo', status: 'done' })) assert.equal(j.progress, 1, `${j.kind} ${j.id}`);
});

test('ingesting the same folder again adds nothing; a second project shares assets by content id', async () => {
  const events = d.store.head().id;
  await tool(d, d.leadToken, 'ingest', { project: 'demo', folder });
  await idle(d);
  const scans = d.store.listJobs({ project: 'demo' }).filter((j) => j.kind === 'scan');
  assert.match(scans[0].note, /0 new/);
  assert.equal(d.store.head().id, events, 'no new events');
  await tool(d, d.leadToken, 'ingest', { project: 'second', folder });
  await idle(d, 'second');
  assert.equal(d.store.listAssets('second').length, 6);
  assert.equal(d.store.db.prepare('SELECT count(*) AS n FROM assets').get().n, 6, 'one asset per file across projects');
});

test('export: moments become an FCPXML file the board downloads; the agent never sees its path', async () => {
  const v25 = d.store.listAssets('demo').find((a) => a.rate === '25');
  const ms = d.store.listObservations({ project: 'demo', asset: v25.id, name: 'segment.moment' });
  const tone = byType('audio')[0];
  const r = await tool(d, tok, 'export_fcpxml', { project: 'demo', name: 'first cut', ranges: [ms[0].id, { asset: tone.id, in: 1, out: 2.5 }], rate: '24000/1001' });
  assert.equal(r.status, 201, r.text);
  assert.ok(!r.text.includes(d.dataDir));
  const x = d.store.getExport(r.json.id);
  assert.ok(x.file.startsWith(path.join(d.dataDir, 'exports', 'demo')));
  assert.equal(fs.statSync(x.file).mode & 0o777, 0o600);
  const dl = await boardGet(d, `/api/board/export/${r.json.id}`);
  assert.equal(dl.status, 200);
  assert.match(dl.text, /<fcpxml version="1.14">/);
  assert.match(dl.text, /start="36000s"/, 'the 25p clip\'s asset starts at its 10:00:00:00 timecode');
  assert.match(dl.text, /<conform-rate scaleEnabled="0" srcFrameRate="25"\/>/);
  assert.match(dl.headers['content-disposition'], /first cut\.fcpxml/);
  assert.equal((await request(`${d.api}/api/board/export/${r.json.id}`, { headers: bearer(tok) })).status, 403);
  const still = await tool(d, tok, 'export_fcpxml', { project: 'demo', name: 'stills', ranges: [`cut0://asset/${byType('image')[0].id}`] });
  assert.equal(still.status, 422);
});

test('budgets: a lane over its calls per minute gets 429', async () => {
  const r = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'lane-tight', scopes: ['read'], budget: { calls_per_minute: 3 } }, headers: bearer(d.leadToken) });
  const tight = r.json.token;
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await tool(d, tight, 'find', { project: 'demo', type: 'asset' })).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  await request(`${d.api}/api/tokens/revoke`, { method: 'POST', body: { lane: 'lane-tight' }, headers: bearer(d.leadToken) });
  assert.equal((await tool(d, tight, 'find', { project: 'demo', type: 'asset' })).status, 401);
});

test('a restart requeues the job that was running, keeps the log intact and rebuilds the same views', async () => {
  const a = byType('audio')[0];
  const job = d.store.enqueueJob({ project: 'demo', ref: a.id, kind: 'loudness' });
  // Stop first, then mark the job as running, as a crash in the middle of it would leave it.
  const dataDir = d.dataDir;
  await d.stop();
  const { openStore } = await import('../src/store.mjs');
  const s = openStore(path.join(dataDir, 'cut0.db'));
  s.startJob(job.id);
  const before = s.snapshot();
  s.rebuild();
  assert.deepEqual(s.snapshot(), before, 'views rebuilt from the log match');
  s.close();
  d = await startTestDaemon('ingest-restart', { dataDir });
  assert.equal(d.chain.ok, true);
  await waitFor(() => d.store.getJob(job.id).status === 'done', { timeoutMs: 60000 });
  assert.equal(d.store.getJob(job.id).attempts, 2);
  tok = await mint(d, 'lane-a');
  assert.equal((await tool(d, tok, 'find', { project: 'demo', type: 'asset' })).json.count, 6);
});
