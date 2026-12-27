// Ingest end to end: a folder of synthetic media becomes assets with content ids, extractor runs
// and observations, moments, proxies and full hashes; jobs report progress, survive a restart and
// are not repeated; failed jobs are queued again by the lead; an export of moments downloads from
// the board.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir, makeMedia, startTestDaemon, request, boardGet, tool, mint, bearer, waitFor, probe, ROOT } from './helpers.mjs';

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
  assert.match(sound.version, /cut0-extract 7; macOS/);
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

test('export: a range\'s audioStart and audioDuration always reach the file as a split edit, or are refused', async () => {
  const v = d.store.listAssets('demo').find((a) => a.type === 'video' && a.sound && a.rate === '25');
  const r = await tool(d, tok, 'export_fcpxml', { project: 'demo', name: 'j cut', ranges: [{ asset: v.id, in: 0, out: 1 }, { asset: v.id, in: 1.5, out: 2.5, audioStart: 1.1, audioDuration: 1.4 }], rate: '25' });
  assert.equal(r.status, 201, r.text);
  const text = fs.readFileSync(d.store.getExport(r.json.id).file, 'utf8');
  const clip = [...text.matchAll(/<asset-clip [^>]*>/g)][1][0];
  assert.match(clip, /audioStart="[^"]+"/);
  assert.match(clip, /audioDuration="7\/5s"/);
  const bad = await tool(d, tok, 'export_fcpxml', { project: 'demo', name: 'j cut', ranges: [{ asset: v.id, in: 1.5, out: 2.5, audioStart: 1.1 }], rate: '25' });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /before the timeline/);
  const nan = await tool(d, tok, 'export_fcpxml', { project: 'demo', name: 'j cut', ranges: [{ asset: v.id, in: 1.5, out: 2.5, audioStart: 'soon' }] });
  assert.equal(nan.status, 422);
  assert.match(nan.text, /audioStart/);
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

test('the lead queues failed jobs again: those whose cause is now handled, or all, and what uses their results', async () => {
  const tone = byType('audio')[0];
  const clip = byType('video')[0];
  const last = (kind, ref) => d.store.jobFor(kind, ref, 'demo');
  const fail = (job, error) => d.store.db.prepare("UPDATE jobs SET status = 'failed', error = ? WHERE id = ?").run(error, job.id);
  const segmentBefore = last('segment', tone.id).id;
  fail(last('sound', tone.id), 'ffmpeg exited 234\n[aist#0:1/none] Decoding requested, but no decoder found for: none');
  fail(last('meta', clip.id), "Protocol 'http' not on whitelist 'file'!");
  fail(last('motion', clip.id), 'something this version does not handle');
  // An older failure, already followed by a newer job of the same kind, stays as it is.
  fail(last('loudness', tone.id), 'no decoder found for: none');
  d.ingest.remake('loudness', 'demo', tone.id);
  await idle(d);

  assert.equal((await tool(d, tok, 'ingest', { project: 'demo', retry_failed: true })).status, 403, 'only the lead');
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', retry_failed: 'some' })).status, 422);
  const r = await tool(d, d.leadToken, 'ingest', { project: 'demo', retry_failed: true });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.requeued, 2);
  assert.deepEqual(r.json.by_kind, { sound: 1, meta: 1 });
  assert.deepEqual(r.json.left, { motion: 1, loudness: 1 });
  assert.ok(r.json.then >= 1, 'the moments are made again after the sound');
  assert.match(r.json.line, /Queued 2 failed jobs of demo again/);
  await idle(d);
  assert.equal(last('sound', tone.id).status, 'done');
  assert.equal(last('meta', clip.id).status, 'done');
  const seg = last('segment', tone.id);
  assert.ok(seg.id > segmentBefore && seg.status === 'done', 'segment ran again after the sound');
  assert.deepEqual(d.store.listJobs({ project: 'demo', status: 'failed' }).map((j) => j.kind).sort(), ['loudness', 'motion']);

  // All of them, from the command line.
  const out = await promisify(execFile)(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), 'ingest', '--project', 'demo', '--retry-failed', 'all'],
    { env: { PATH: process.env.PATH, CUT0_API: d.api, CUT0_LANE_TOKEN: d.leadToken } });
  assert.match(out.stdout, /Queued 1 failed jobs of demo again/);
  await idle(d);
  assert.equal(last('motion', clip.id).status, 'done');
  assert.deepEqual(d.store.listJobs({ project: 'demo', status: 'failed' }).map((j) => j.kind), ['loudness'], 'the older failure stays');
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
  // The lane's token comes from the log: the one minted before the restart still works.
  assert.equal((await tool(d, tok, 'find', { project: 'demo', type: 'asset' })).json.count, 6);
});

test('undecodable sound: fresh ingest, stale probe retryFailed, runtime fallback, and audio-only status', async () => {
  const { contentId, inspect } = await import('../src/media.mjs');
  const { extractorActor, DAEMON } = await import('../src/store.mjs');
  const { probeOf } = await import('../src/ingest.mjs');
  const badDir = path.join(dir, 'undecodable');
  fs.mkdirSync(badDir, { recursive: true });
  const makeBad = async (name, { video = true, fast = false, pattern = 'testsrc', freq = 440, folder: targetDir = badDir } = {}) => {
    const out = path.join(targetDir, name);
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
    if (video) args.push('-f', 'lavfi', '-i', `${pattern}=size=320x180:rate=30:duration=2`);
    args.push('-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=2`);
    const aIdx = video ? 1 : 0;
    if (video) args.push('-map', '0:v', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
    args.push('-map', `${aIdx}:a`, '-c:a', 'pcm_s16le', '-tag:a', 'zzzz', '-strict', 'experimental');
    if (fast) args.push('-movflags', '+faststart');
    args.push('-f', 'mov', out);
    await promisify(execFile)('ffmpeg', args);
    if (fast) {
      const b = fs.readFileSync(out);
      b.write('isom', b.indexOf(Buffer.from('qt  ')));
      fs.writeFileSync(out, b);
    }
    return out;
  };

  // 1. Fresh ingest of a faststart MP4 with undecodable audio gets a picture proxy, poster, and plain status word.
  const freshFile = await makeBad('fresh-bad.mp4', { video: true, fast: true });
  const freshId = (await contentId(freshFile)).id;
  const r1 = await tool(d, d.leadToken, 'ingest', { project: 'undec', folder: badDir, title: 'Undecodable' });
  assert.equal(r1.status, 200, r1.text);
  await idle(d, 'undec');
  assert.equal(d.store.jobSummary('undec').by_status.failed ?? 0, 0, JSON.stringify(d.store.listJobs({ project: 'undec', status: 'failed' })));
  const freshAsset = d.store.getAsset(freshId);
  assert.equal(freshAsset.media.status, 'ready');
  assert.equal(freshAsset.media.proxy, true);
  assert.equal(freshAsset.media.poster_status, 'ready');
  assert.equal(freshAsset.media.sound_status, 'no decoder');
  assert.equal(freshAsset.media.note, 'sound cannot be decoded');
  assert.deepEqual((await probe(freshAsset.media.serve)).streams.map((s) => s.codec_type), ['video']);
  assert.equal((await boardGet(d, `/media/asset/${freshId}/file`)).status, 200);
  assert.equal((await boardGet(d, `/media/asset/${freshId}/poster`)).status, 200);
  const view = await tool(d, tok, 'read', { uri: `cut0://asset/${freshId}` });
  assert.equal(view.status, 200, view.text);
  assert.equal(view.json.asset.media.status, 'ready');
  assert.equal(view.json.asset.media.sound_status, 'no decoder');
  assert.equal(view.json.asset.media.note, 'sound cannot be decoded');
  const boardMedia = await boardGet(d, '/api/board/media?project=undec');
  assert.equal(boardMedia.json.assets.find((a) => a.id === freshId).sound_status, 'no decoder');
  const rec = await boardGet(d, `/api/board/asset/${freshId}/record?project=undec`);
  assert.equal(rec.json.asset.sound_status, 'no decoder');

  // 2. Stale already-ingested video with sound: { codec: 'none', stream: 0 } and previously failed proxy, sound, loudness jobs.
  const staleDir = path.join(dir, 'stale-undec');
  fs.mkdirSync(staleDir, { recursive: true });
  const staleFile = await makeBad('stale-bad.mp4', { video: true, fast: true, pattern: 'testsrc2', freq: 550, folder: staleDir });
  const staleReal = fs.realpathSync(staleFile);
  const staleId = (await contentId(staleReal)).id;
  const realInfo = await inspect(staleReal);
  const staleProbe = { ...probeOf(realInfo), audio: 'none', sound: { codec: 'none', channels: 1, rate: 44100, stream: 0 }, sound_status: undefined, proxy: false, reasons: [] };
  d.store.addFolder(DAEMON, 'undec', { path: fs.realpathSync(staleDir) });
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'undec', { id: staleId, path: staleReal, type: 'video', probe: staleProbe });
  const failErr = 'ffmpeg exited 234\n[aist#0:1/none] Decoding requested, but no decoder found for: none';
  for (const kind of ['proxy', 'sound', 'loudness']) {
    const j = d.store.enqueueJob({ project: 'undec', ref: staleId, kind });
    d.store.startJob(j.id);
    d.store.finishJob(j.id, 'failed', { error: failErr });
  }
  const retried = await tool(d, d.leadToken, 'ingest', { project: 'undec', retry_failed: true });
  assert.equal(retried.status, 200, retried.text);
  assert.deepEqual(retried.json.by_kind, { proxy: 1, sound: 1, loudness: 1 });
  await idle(d, 'undec');
  assert.equal(d.store.jobSummary('undec').by_status.failed ?? 0, 0, JSON.stringify(d.store.listJobs({ project: 'undec', status: 'failed' })));
  assert.equal(d.store.jobFor('proxy', staleId, 'undec').status, 'done');
  assert.equal(d.store.jobFor('sound', staleId, 'undec').status, 'skipped');
  assert.match(d.store.jobFor('sound', staleId, 'undec').note, /sound cannot be decoded/);
  assert.equal(d.store.jobFor('loudness', staleId, 'undec').status, 'skipped');
  assert.match(d.store.jobFor('loudness', staleId, 'undec').note, /sound cannot be decoded/);
  const staleAsset = d.store.getAsset(staleId);
  assert.equal(staleAsset.media.status, 'ready');
  assert.equal(staleAsset.media.proxy, true);
  assert.equal(staleAsset.media.poster_status, 'ready');
  assert.equal(staleAsset.media.sound_status, 'no decoder');
  assert.equal(staleAsset.media.note, 'sound cannot be decoded');
  assert.deepEqual((await probe(staleAsset.media.serve)).streams.map((s) => s.codec_type), ['video']);

  // 3. Runtime no-decoder error during loudness and sound turns into skipped with plain status word, never failed.
  const clip = byType('video').find((a) => a.sound);
  const origLoud = d.extractor.loudness;
  const origWav = d.extractor.wav;
  const noDecErr = () => Object.assign(new Error('ffmpeg exited 234'), { stderr: '[aist#0:1/none] Decoding requested, but no decoder found for: none' });
  d.extractor.loudness = async () => { throw noDecErr(); };
  d.extractor.wav = async () => { throw noDecErr(); };
  try {
    d.ingest.remake('loudness', 'demo', clip.id);
    d.ingest.remake('sound', 'demo', clip.id);
    await idle(d, 'demo');
  } finally {
    d.extractor.loudness = origLoud;
    d.extractor.wav = origWav;
  }
  assert.equal(d.store.jobFor('loudness', clip.id, 'demo').status, 'skipped');
  assert.equal(d.store.jobFor('sound', clip.id, 'demo').status, 'skipped');
  assert.equal(d.store.getAsset(clip.id).media.sound_status, 'no decoder');

  // 4. Existing audio-only asset with undecodable sound gets a plain status word and 422 on serveMedia (never 500 or failed).
  const badAudioFile = await makeBad('bad-only.mov', { video: false });
  const badAudioReal = fs.realpathSync(badAudioFile);
  const badAudioId = (await contentId(badAudioReal)).id;
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'undec', {
    id: badAudioId, path: badAudioReal, type: 'audio',
    probe: { type: 'audio', duration: 2, codec: 'none', audio: 'none', sound: { codec: 'none', stream: 0 }, proxy: true, reasons: ['none sound'] },
  });
  d.ingest.remake('proxy', 'undec', badAudioId);
  await idle(d, 'undec');
  assert.equal(d.store.jobFor('proxy', badAudioId, 'undec').status, 'skipped');
  const badAudio = d.store.getAsset(badAudioId);
  assert.equal(badAudio.media.status, 'no decoder');
  assert.equal(badAudio.media.sound_status, 'no decoder');
  assert.equal(badAudio.media.note, 'sound cannot be decoded');
  const audioServe = await boardGet(d, `/media/asset/${badAudioId}/file`);
  assert.equal(audioServe.status, 422);
  assert.equal(audioServe.json.status, 'no decoder');
});
