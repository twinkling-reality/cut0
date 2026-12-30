// Ingest at scale: one job per resource at a time (encoder, decoder, CPU); every proxy before any
// analysis but the words of the clips; the next job in one indexed query; an old jobs table migrated; derived folders left
// out; the WAV cache deleted after speech; Vision with a time tolerance, from the proxy for 4K;
// proxies never above the source's bit rate; HEVC remuxed only when asked; the gate pauses on
// memory pressure; media tools under a background QoS clamp. Synthetic media only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, makeMedia, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { openStore, DAEMON } from '../src/store.mjs';
import { proxyRate, remuxable, niced, nicedCmd, setQos, withQos, run } from '../src/media.mjs';
import { listMedia } from '../src/ingest.mjs';
import { FIRST_STEPS } from '../src/ingest/scheduler.mjs';

const ANALYSIS = new Set(['loudness', 'sound', 'speech', 'motion', 'vision', 'segment', 'hash']);

function fresh(name) {
  const s = openStore(path.join(tmpDir(name), 'cut0.db'));
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  return s;
}

test('a look for copies goes first in its own place, and what is ready of other clips goes on beside it', () => {
  const s = fresh('looks-beside');
  const look = s.enqueueJob({ project: 'demo', ref: 'a1', kind: 'twin' }); const mine = s.enqueueJob({ project: 'demo', ref: 'a1', kind: 'loudness', after: [look.id] });
  const loud = s.enqueueJob({ project: 'demo', ref: 'a2', kind: 'loudness' }); const motion = s.enqueueJob({ project: 'demo', ref: 'a2', kind: 'motion' });
  for (const way of [{}, { first: FIRST_STEPS }, { only: FIRST_STEPS }]) {
    assert.equal(s.nextJob(['cpu'], way).id, loud.id, 'another clip, whose look is done');
    assert.equal(s.nextJob(['decode'], way).id, look.id, 'the look has the first turn at the pictures');
  }
  s.startJob(look.id); assert.equal(s.nextJob(['decode']).id, motion.id); assert.equal(s.getJob(mine.id).waiting, 1, 'its own clip waits');
  s.enqueueJob({ project: 'demo', ref: 'a3', kind: 'proxy' }); assert.equal(s.nextJob(['cpu']), null, 'a small copy still goes before all of it');
});

test('the picker: one resource at a time, proxies before analysis, nothing before what it waits on', () => {
  const s = fresh('picker');
  const scan = s.enqueueJob({ project: 'demo', ref: 'f', kind: 'scan' });
  const p1 = s.enqueueJob({ project: 'demo', ref: 'a1', kind: 'proxy', after: [scan.id] });
  const p2 = s.enqueueJob({ project: 'demo', ref: 'a2', kind: 'proxy', after: [scan.id] });
  const loud = s.enqueueJob({ project: 'demo', ref: 'a1', kind: 'loudness', after: [scan.id] });
  const motion = s.enqueueJob({ project: 'demo', ref: 'a1', kind: 'motion', after: [scan.id] });
  const vision = s.enqueueJob({ project: 'demo', ref: 'a1', kind: 'vision', after: [p1.id] });
  assert.deepEqual([p1.resource, p1.tier, p1.waiting], ['encode', 1, 1]);
  assert.equal(s.nextJob(['encode']), null, 'proxies wait for the scan');
  assert.equal(s.nextJob(['cpu']).id, scan.id);
  s.startJob(scan.id);
  s.finishJob(scan.id, 'done');
  assert.equal(s.getJob(p1.id).waiting, 0);
  assert.equal(s.nextJob(['encode']).id, p1.id);
  assert.equal(s.nextJob(['cpu']), null, 'no analysis while a proxy is queued');
  // A library read decodes no footage: it need not wait for the proxies, and holds up nothing.
  const read = s.enqueueJob({ project: 'demo', ref: 'fcp-watch:w1', kind: 'fcp-read', data: { watch: 'w1' } });
  assert.deepEqual([read.resource, read.tier], ['light', 2]);
  assert.equal(s.nextJob(['light']).id, read.id);
  s.startJob(read.id); s.finishJob(read.id, 'done');
  assert.equal(s.nextJob(['decode']), null);
  s.startJob(p1.id);
  s.finishJob(p1.id, 'failed');
  assert.equal(s.nextJob(['cpu']), null, 'nor while one is still to come');
  s.startJob(p2.id);
  assert.equal(s.nextJob(['cpu']), null, 'nor while one runs');
  s.finishJob(p2.id, 'done');
  assert.equal(s.nextJob(['cpu']).id, loud.id);
  assert.equal(s.nextJob(['decode']).id, motion.id);
  assert.equal(s.getJob(vision.id).waiting, 0, 'a failed job counts as finished for what waits on it');
  assert.equal(s.nextJob().id, loud.id, 'across resources: by tier, then age');
  // A board post's media goes before any proxy.
  const pm = s.enqueueJob({ project: 'demo', ref: 'p1', kind: 'post-media' });
  const p3 = s.enqueueJob({ project: 'demo', ref: 'a3', kind: 'proxy' });
  assert.equal(s.nextJob(['encode']).id, pm.id);
  assert.equal(s.nextJob(['cpu']), null);
  s.startJob(pm.id); s.finishJob(pm.id, 'done');
  s.startJob(p3.id); s.finishJob(p3.id, 'done');
  // A job's dependencies counted at enqueue: one finished, one not.
  const later = s.enqueueJob({ project: 'demo', ref: 'a1', kind: 'segment', after: [loud.id, p2.id] });
  assert.equal(later.waiting, 1);
  s.startJob(loud.id); s.finishJob(loud.id, 'skipped');
  assert.equal(s.getJob(later.id).waiting, 0);
  s.close();
});

test('the next job is one indexed query, also behind 10,000 jobs that wait', () => {
  const s = fresh('picker-scale');
  const blocker = s.enqueueJob({ project: 'demo', ref: 'x', kind: 'scan' });
  s.startJob(blocker.id);
  s.atomic(() => { for (let i = 0; i < 10000; i++) s.enqueueJob({ project: 'demo', ref: `a${i}`, kind: 'vision', after: [blocker.id] }); });
  const ready = s.enqueueJob({ project: 'demo', ref: 'z', kind: 'motion' });
  s.finishJob(blocker.id, 'done');
  const plan = s.db.prepare("EXPLAIN QUERY PLAN SELECT * FROM jobs WHERE status = 'queued' AND resource = ? AND waiting = 0 AND tier <= ? ORDER BY tier, id LIMIT 1").all('decode', 9).map((r) => r.detail).join(' ');
  assert.match(plan, /USING INDEX jobs_pick/);
  assert.doesNotMatch(plan, /TEMP B-TREE/);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 100; i++) s.nextJob(['decode']);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 100;
  assert.ok(ms < 2, `${ms} ms a pick`);
  assert.equal(s.nextJob(['decode']).kind, 'vision');
  assert.ok(ready.id > blocker.id);
  s.close();
});

test('a jobs table from before resources and tiers is migrated in place', () => {
  const dir = tmpDir('jobs-migrate');
  const file = path.join(dir, 'cut0.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE jobs (id INTEGER PRIMARY KEY, project TEXT, ref TEXT, kind TEXT NOT NULL, status TEXT NOT NULL, after TEXT NOT NULL,
    progress REAL NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, error TEXT, note TEXT, data TEXT NOT NULL, created TEXT NOT NULL, started TEXT, ended TEXT);`);
  const add = old.prepare("INSERT INTO jobs (id, project, ref, kind, status, after, data, created) VALUES (?, 'demo', ?, ?, ?, ?, '{}', '2026-01-01T00:00:00Z')");
  add.run(1, 'f', 'scan', 'done', '[]');
  add.run(2, 'a1', 'proxy', 'running', '[1]');
  add.run(3, 'a1', 'vision', 'queued', '[2]');
  add.run(4, 'a1', 'loudness', 'queued', '[1]');
  old.close();
  const s = openStore(file);
  assert.deepEqual(['resource', 'tier', 'waiting'].map((k) => s.getJob(2)[k]), ['encode', 1, 0]);
  assert.deepEqual(['resource', 'tier', 'waiting'].map((k) => s.getJob(3)[k]), ['decode', 2, 1]);
  assert.equal(s.nextJob(['cpu']), null, 'the running proxy holds analysis back');
  s.finishJob(2, 'done');
  assert.equal(s.nextJob(['decode']).id, 3);
  s.close();
  const again = openStore(file);
  assert.equal(again.getJob(3).waiting, 0, 'migrated once');
  again.close();
});

test('proxy bit rate never above the source; HEVC remux only for what a remux can fix; QoS by tier unless one level is set', async () => {
  const m = { bytes: 10e6, duration: 10 };
  assert.equal(proxyRate(m, 1920, 1080, 60), 8e6, 'an 8 Mb/s source caps a 1080p60 proxy at 8 Mb/s');
  assert.equal(proxyRate({ bytes: 100e6, duration: 10 }, 1920, 1080, 60), 16e6);
  assert.equal(proxyRate({}, 1920, 1080, 30), 8e6);
  assert.equal(proxyRate({ bytes: 1e5, duration: 10 }, 1920, 1080, 30), 5e5, 'never under 0.5 Mb/s');
  const hevc = { type: 'video', codec: 'hevc', plan: { interlaced: false, sar: 1 } };
  assert.equal(remuxable({ ...hevc, reasons: ['hevc video', 'pixel format yuv420p10le', 'HLG HDR', 'QuickTime container', 'pcm_s16le sound'] }), true);
  assert.equal(remuxable({ ...hevc, reasons: ['hevc video', 'pixel format yuv422p10le'] }), false);
  assert.equal(remuxable({ ...hevc, plan: { interlaced: true, sar: 1 }, reasons: ['hevc video', 'interlaced'] }), false);
  assert.equal(remuxable({ ...hevc, hold: [[1, 2]], reasons: ['hevc video'] }), false);
  assert.equal(remuxable({ ...hevc, codec: 'prores', reasons: ['prores video'] }), false);
  const clamp = (level) => ['/usr/sbin/taskpolicy', '-c', level, 'nice', '-n', '10'];
  // By tier: background outside a job, and what each job asks for inside it.
  assert.deepEqual(niced(), clamp('background'));
  assert.deepEqual(withQos('utility', niced), clamp('utility'));
  assert.deepEqual(await withQos('utility', async () => { await new Promise((r) => setTimeout(r, 5)); return niced(); }), clamp('utility'), 'the level follows the job across awaits');
  // Long work somebody waits for: behind the apps in front, and on every core that is free.
  assert.deepEqual(withQos('nice', niced), ['nice', '-n', '10']);
  assert.throws(() => withQos('fast', niced), /QoS is one of/);
  try {
    // One level for every job.
    assert.deepEqual(setQos('background'), clamp('background'));
    assert.deepEqual(withQos('utility', niced), clamp('background'));
    assert.deepEqual(withQos('nice', niced), clamp('background'));
    assert.deepEqual(setQos(null), ['nice', '-n', '10']);
    assert.deepEqual(withQos('utility', niced), ['nice', '-n', '10']);
    assert.throws(() => setQos('fast'), /QoS is/);
    // What the owner is looking at is never clamped or niced, whatever the daemon's flag.
    for (const level of ['background', 'utility', null]) {
      setQos(level);
      assert.deepEqual(withQos('owner', niced), [], `under ${level}`);
      assert.deepEqual(withQos('owner', () => nicedCmd('ffmpeg', ['-version'])), ['ffmpeg', ['-version']]);
    }
    setQos('background');
    assert.deepEqual(withQos('owner', () => withQos('utility', niced)), clamp('background'), 'a job inside it at its own level');
  } finally {
    setQos('tier');
  }
  // The clamp runs the program it is given.
  const [cmd, ...pre] = withQos('utility', niced);
  const { stdout } = await run(cmd, [...pre, 'echo', 'clamped']);
  assert.equal(stdout.trim(), 'clamped');
});

test('derived folders are left out unless asked for, and so are the folders an ingest names', async () => {
  const dir = tmpDir('derived');
  for (const sub of ['frames', 'Render Files', 'keep', 'keep/old', 'exports']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  for (const f of ['a.jpg', 'frames/f.jpg', 'Render Files/r.mov', 'keep/k.jpg', 'keep/old/o.jpg', 'exports/e.jpg']) fs.writeFileSync(path.join(dir, f), 'x');
  const rel = (list) => list.map((f) => path.relative(dir, f)).sort();
  const skipped = [];
  assert.deepEqual(rel(await listMedia(dir, { names: ['exports', 'keep/old'], skipped })), ['a.jpg', 'keep/k.jpg']);
  assert.deepEqual(skipped.sort(), ['exports', 'frames', 'keep/old', 'render files']);
  assert.deepEqual(rel(await listMedia(dir, { derived: true })), ['Render Files/r.mov', 'a.jpg', 'exports/e.jpg', 'frames/f.jpg', 'keep/k.jpg', 'keep/old/o.jpg']);
});

let d;
let dr;
let level = 1;
let footage;
// What the worker did, in the order it did it: each job it started and each it ended.
const steps = [];
before(async () => {
  const dir = tmpDir('scheduling');
  footage = path.join(dir, 'footage');
  await makeMedia(footage, ['clip30.mp4', 'big4k.mov', 'hlg.mov', 'interlaced.mpg', 'still.jpg']);
  await makeMedia(path.join(footage, 'frames'), ['still.jpg']);
  fs.mkdirSync(path.join(footage, 'extra'));
  fs.copyFileSync(path.join(footage, 'still.jpg'), path.join(footage, 'extra', 'other.jpg'));
  fs.appendFileSync(path.join(footage, 'extra', 'other.jpg'), 'different bytes');
  d = await startTestDaemon('scheduling', { qos: 'tier', pressure: async () => level });
  for (const op of ['startJob', 'finishJob']) {
    const real = d.store[op];
    d.store[op] = (...a) => {
      const j = real(...a);
      steps.push({ op, id: j.id, kind: j.kind, resource: j.resource });
      return j;
    };
  }
  dr = await startTestDaemon('scheduling-remux', { qos: 'tier', remuxHevc: true });
});
after(async () => { await d?.stop(); await dr?.stop(); });

test('the memory gate holds every job while memory is short, and lets them go when it is normal', async () => {
  level = 4;
  try {
    // The gate reads the pressure once per poll (100 ms here): let it see the new level first.
    await waitFor(() => d.ingest.paused.why === 'memory', { timeoutMs: 5000, everyMs: 20 });
    const r = await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage, skip: ['extra'] });
    assert.equal(r.status, 200, r.text);
    await new Promise((res) => setTimeout(res, 600));
    assert.equal(d.ingest.paused.why, 'memory');
    assert.equal(d.store.jobSummary('demo').running.length, 0);
    assert.ok(!d.store.listJobs({ project: 'demo' }).some((j) => j.started), 'nothing started');
  } finally {
    level = 1;
  }
  d.ingest.kick();
  await waitFor(() => { const j = d.store.jobSummary('demo'); return j.total > 1 && j.idle ? j : null; }, { timeoutMs: 300000, everyMs: 100 });
  assert.equal(d.ingest.paused.now, false);
});

test('resource pools respect slot caps, run in parallel, and finish every proxy before any analysis but the words', () => {
  const jobs = d.store.listJobs({ project: 'demo', limit: 1000 }).filter((j) => j.started && j.ended);
  assert.equal(jobs.filter((j) => j.status === 'failed').length, 0, JSON.stringify(jobs.filter((j) => j.status === 'failed')));
  // Read from the order the worker started and ended jobs in, never from clock times, which a
  // busy machine can make look overlapping.
  const ids = new Set(jobs.map((j) => j.id));
  const proxies = jobs.filter((j) => j.kind === 'proxy').length;
  assert.ok(proxies > 0 && jobs.some((j) => ANALYSIS.has(j.kind)));
  const going = new Map();
  let proxiesEnded = 0;
  let sideBySide = false;
  for (const x of steps.filter((y) => ids.has(y.id))) {
    if (x.op === 'finishJob') {
      going.delete(x.id);
      if (x.kind === 'proxy') proxiesEnded++;
      continue;
    }
    // Concurrency within each resource pool never exceeds its configured slot cap.
    const cap = d.ingest.pools?.[x.resource] ?? 1;
    const sameCount = [...going.values()].filter((g) => g.resource === x.resource).length;
    assert.ok(sameCount < cap, `${x.resource}: ${sameCount + 1} jobs ran at once, exceeding pool cap ${cap}`);
    // Every proxy ended before any analysis starts, but for what is heard and said in the clips.
    if (ANALYSIS.has(x.kind) && !['sound', 'speech'].includes(x.kind)) assert.equal(proxiesEnded, proxies, `${x.kind} started before the last proxy ended`);
    if ([...going.values()].some((g) => g.resource !== x.resource)) sideBySide = true;
    going.set(x.id, x);
  }
  assert.equal(going.size, 0, 'every job started was ended');
  assert.ok(sideBySide, 'jobs of different resources ran side by side');
  // Proxies at utility QoS, the first look and what else a first cut is made from only niced, the rest of the analysis at background.
  for (const j of jobs) assert.equal(j.data.qos, j.tier < 2 ? 'utility' : FIRST_STEPS.includes(j.kind) ? 'nice' : 'background', `${j.kind} ran at ${j.data.qos}`);
});

test('derived and named folders were left out; the WAV caches are gone; Vision read the proxy of the 4K clip with a tolerance', () => {
  const assets = d.store.listAssets('demo');
  assert.equal(assets.length, 5, 'frames/ and extra/ were not ingested');
  assert.match(d.store.listJobs({ project: 'demo' }).find((j) => j.kind === 'scan').note, /2 folders skipped/);
  const wavs = fs.readdirSync(d.ingest.dirs.work).filter((f) => f.endsWith('.wav'));
  assert.deepEqual(wavs, []);
  const runs = d.store.db.prepare("SELECT asset, params FROM runs WHERE json_extract(params, '$.every_s') = 1").all().map((r) => ({ asset: r.asset, ...JSON.parse(r.params) }));
  const big = assets.find((a) => a.width === 3840);
  const still = assets.find((a) => a.type === 'image');
  const vr = (a) => runs.find((r) => r.asset === a.id);
  assert.deepEqual([vr(big).read, vr(big).tolerance_s], ['proxy', 0.5]);
  assert.deepEqual([vr(still).read, vr(still).tolerance_s], ['source', 0]);
  const clip = assets.find((a) => a.codec === 'h264' && a.width === 320 && a.sound);
  assert.equal(vr(clip).read, 'source', 'an HD source is read as it is');
});

test('HEVC becomes an H.264 proxy by default, and is remuxed into MP4 as it is only when the daemon is asked to', async () => {
  const hlg = d.store.listAssets('demo').find((a) => a.codec === 'hevc');
  assert.equal(hlg.media.remux, false);
  assert.match(hlg.media.serve, /[0-9a-f]\.mp4$/);
  const probe = async (file) => JSON.parse((await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,codec_tag_string', '-of', 'json', file])).stdout).streams[0];
  assert.equal((await probe(hlg.media.serve)).codec_name, 'h264');
  const r = await tool(dr, dr.leadToken, 'ingest', { project: 'remux', folder: footage, skip: ['extra'] });
  assert.equal(r.status, 200, r.text);
  await waitFor(() => { const j = dr.store.jobSummary('remux'); return j.total > 1 && j.idle ? j : null; }, { timeoutMs: 300000, everyMs: 100 });
  const a = dr.store.getAsset(hlg.id);
  assert.equal(a.media.remux, true);
  assert.match(a.media.serve, /\.hvc1\.mp4$/);
  assert.deepEqual(await probe(a.media.serve), { codec_name: 'hevc', codec_tag_string: 'hvc1' });
  // What a remux cannot fix still gets a proxy: the interlaced camcorder clip.
  const sd = dr.store.listAssets('remux').find((x) => x.codec === 'mpeg2video');
  assert.equal(sd.media.remux, false);
  assert.equal((await probe(sd.media.serve)).codec_name, 'h264');
});

test('ingest.stop() aborts an in-flight child process promptly and requeues the job instead of hanging', async () => {
  const { createIngest } = await import('../src/ingest.mjs');
  const { openStore, DAEMON, extractorActor } = await import('../src/store.mjs');
  const dir = tmpDir('ingest-stop-fast');
  const store = openStore(path.join(dir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  const file = path.join(dir, 'clip.wav');
  fs.writeFileSync(file, Buffer.alloc(64));
  const id = 'a1234567890abcdef';
  store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id, path: file, type: 'audio', probe: { type: 'audio', duration: 30, sound: { codec: 'pcm_s16le', rate: 48000, stream: 0 } } });
  let startedJob = false;
  const stubExtractor = {
    async info() { return { ffmpeg: 'test', extract: 'cut0-extract test', os: 'macOS', speech_available: false }; },
    async loudness() {
      startedJob = true;
      await run('/bin/sleep', ['4'], { timeoutMs: 30000 });
      return { integrated: -23, lra: 1, peak: -1, block_s: 0.05, t0: 0, values: [] };
    },
    async dropWav() {},
  };
  const ingest = createIngest({ store, extractor: stubExtractor, dataDir: dir, pollMs: 20, loadLimit: Infinity, pressure: async () => 1 });
  ingest.start();
  try {
    const job = store.enqueueJob({ project: 'demo', ref: id, kind: 'loudness' });
    ingest.kick();
    await waitFor(() => startedJob, { timeoutMs: 5000, everyMs: 20 });
    const t0 = performance.now();
    await ingest.stop();
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 2000, `ingest.stop() hung for ${elapsed.toFixed(0)} ms waiting for child`);
    assert.equal(store.getJob(job.id).status, 'queued', 'aborted job is requeued cleanly, not failed');
  } finally {
    await ingest.stop();
    store.close();
  }
});
