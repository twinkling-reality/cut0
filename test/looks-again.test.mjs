// Steps that failed for the state this Mac was in: cut0 takes them up again by itself, one first and the rest once that
// one went well, and not for ever. A file that is damaged itself is told apart by a second look, and stays as it is. A
// stand-in answers in place of the readers and fails on command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpDir, waitFor } from './helpers.mjs';
import { createIngest } from '../src/ingest.mjs';
import { explain, jobReason, problemSaid } from '../src/ingest/why.mjs';
import { problemsOf } from '../src/ingest/again.mjs';
import { createBackfills } from '../src/ingest/backfill.mjs';
import { createSecondLook } from '../src/ingest/second-look.mjs';
import { DAEMON, LATER_TIER, extractorActor, openStore } from '../src/store.mjs';

const E = extractorActor('probe', 'ffprobe', 'test');
const id = (n) => `a${String(n).padStart(16, '0')}`;
const NO = 'no frame of this movie could be decoded: AVFoundationErrorDomain -11821, Cannot Decode';
const FRAME = { t: 0.5, labels: [['boat', 0.9]], people: 0 };

function film(name, count) {
  const dataDir = tmpDir(name);
  const store = openStore(path.join(dataDir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  for (let n = 1; n <= count; n++) {
    const p = path.join(dataDir, `clip_${n}.mov`);
    fs.writeFileSync(p, `clip ${n}`);
    store.recordAsset(E, 'film', { id: id(n), path: p, type: 'video', probe: { type: 'video', duration: 4, width: 640, height: 360, rate: '25' } });
    // Nothing else is to be done for them at a start.
    for (const kind of ['meta', 'twin', 'shots', 'marks', 'prints']) store.finishJob(store.enqueueJob({ project: 'film', ref: id(n), kind }).id, 'skipped', { note: 'not asked about here' });
  }
  const none = async () => { throw new Error('made up'); };
  // What the queue does is looked at, and not the work: nothing runs.
  const starts = async (opts = {}) => { const said = []; const ingest = createIngest({ store, extractor: { info: none, meta: none, closeWorkers() {} }, dataDir, loadLimit: Infinity, pollMs: 20, pressure: async () => 1, resources: ['light'], log: (l) => said.push(l), ...opts }); ingest.start(); await ingest.stop(); return said; };
  return { dataDir, store, starts };
}
const fails = async (store, kind, n, message = NO) => { const { why, error } = await explain(new Error(message)); const j = store.enqueueJob({ project: 'film', ref: id(n), kind }); store.finishJob(j.id, 'failed', { error, data: { why } }); return j.id; };
const queued = (store, kind) => store.listJobs({ project: 'film', status: 'queued' }).filter((j) => j.kind === kind).map((j) => j.ref).sort();

test('a step whose pictures this Mac could not decode or make just then has a cause of its own, whichever tool says it', async () => {
  for (const said of [NO, 'not a movie this Mac can read: Cannot Decode', '[vost#0:0/h264_videotoolbox @ 0x78] [enc:h264_videotoolbox @ 0x78] Could not open encoder before EOF', '[h264_videotoolbox @ 0x1] Error: cannot create compression session: -12908']) {
    const { why, error } = await explain(new Error(said));
    assert.equal(why, 'mac-pictures', said);
    assert.match(error, /^This Mac could not decode or make its pictures just then: /);
  }
  // A file that is damaged stays that, and what is not known stays not known.
  assert.equal((await explain(new Error('moov atom not found'))).why, 'damaged');
  assert.equal((await explain(new Error('made up'))).why, 'other');
  const f = film('looks-cause', 1);
  await fails(f.store, 'vision', 1);
  const [p] = problemsOf(f.store, 'film');
  assert.deepEqual([p.why, p.again, problemSaid(p)], ['mac-pictures', true, '1 task was stopped because this Mac could not decode or make pictures just then.']);
  assert.match(jobReason(f.store.jobFor('vision', id(1), 'film'), { look: (x) => ({ why: x.why, ready: false }) }).line, /^This Mac could not decode or make its pictures just then/);
  f.store.close();
});

test('one of each kind is tried again at a start, and the rest once one of that kind went well', async () => {
  const f = film('looks-first', 4);
  const { store } = f;
  for (const n of [1, 2, 3]) await fails(store, 'follow', n);
  // Those an older cut0 left behind say no cause of their own.
  for (const n of [1, 2]) { const j = store.enqueueJob({ project: 'film', ref: id(n), kind: 'faces-reid' }); store.finishJob(j.id, 'failed', { error: 'no frame of this movie could be decoded', data: { why: 'other' } }); }
  const other = store.enqueueJob({ project: 'film', ref: id(4), kind: 'follow' }); store.finishJob(other.id, 'failed', { error: 'made up', data: { why: 'other' } });
  const said = await f.starts();
  assert.deepEqual([queued(store, 'follow'), queued(store, 'faces-reid')], [[id(1)], [id(1)]]);
  assert.ok(said.includes('queued 2 steps again that this Mac could not do then'), said.join('\n'));
  // Behind what came in since, whatever place they had.
  assert.deepEqual([store.jobFor('follow', id(1), 'film').tier, store.jobFor('segment', id(1), 'film')?.tier ?? LATER_TIER], [LATER_TIER, LATER_TIER]);
  // Nothing more while that one waits.
  await f.starts();
  assert.deepEqual(queued(store, 'follow'), [id(1)]);
  store.finishJob(store.jobFor('follow', id(1), 'film').id, 'done', { note: '40 looks' });
  await f.starts();
  assert.deepEqual([queued(store, 'follow'), queued(store, 'faces-reid')], [[id(2), id(3)], [id(1)]]);
  store.close();
});

test('while cut0 runs it is tried again after a while, later each time, and at most four times, however often it starts', async () => {
  const f = film('looks-while', 1);
  const { store } = f;
  // Another step read this clip, so that it is not the file.
  store.finishJob(store.enqueueJob({ project: 'film', ref: id(1), kind: 'motion' }).id, 'done');
  const run = async () => { throw new Error(NO); };
  let now = Date.now();
  const ingest = createIngest({ store, extractor: { info: run, closeWorkers() {} }, dataDir: f.dataDir, loadLimit: Infinity, pollMs: 20, pressure: async () => 1, again: { everyMs: 20, now: () => now } });
  ingest.handle('follow', run);
  await fails(store, 'follow', 1);
  ingest.start();
  const tries = () => store.jobFor('follow', id(1), 'film');
  const waits = async (n) => { await waitFor(() => tries().status === 'failed' && tries().data.again === n); };
  // A start tries it at once, which is not held against it.
  await waits(0);
  await ingest.stop(); ingest.start(); await waitFor(() => tries().status === 'queued' || tries().started > 0); await waits(0);
  now += 11 * 60000; await waits(1);
  // Not before its time.
  now += 25 * 60000; await new Promise((r) => { setTimeout(r, 120); });
  assert.equal(tries().data.again, 1);
  for (const [n, minutes] of [[2, 11], [3, 161], [4, 641]]) { now += minutes * 60000; await waits(n); }
  now += 1e9; await new Promise((r) => { setTimeout(r, 120); });
  assert.deepEqual([tries().data.again, tries().status, tries().data.why], [4, 'failed', 'mac-pictures']);
  await ingest.stop();
  store.close();
});

test('a clip whose small copy could not be made is looked at after it is made, and not before', async () => {
  const f = film('looks-copy', 2);
  const { store } = f;
  for (const n of [1, 2]) { await fails(store, 'proxy', n, 'Could not open encoder before EOF'); await fails(store, 'vision', n, 'Could not open encoder before EOF'); await fails(store, 'follow', n, 'Could not open encoder before EOF'); }
  await f.starts();
  assert.deepEqual([queued(store, 'proxy'), queued(store, 'vision'), queued(store, 'follow')], [[id(1)], [id(1)], [id(1)]]);
  const copy = store.jobFor('proxy', id(1), 'film').id;
  const waits = (kind) => store.db.prepare('SELECT waiting FROM jobs WHERE id = ?').get(store.jobFor(kind, id(1), 'film').id).waiting;
  assert.deepEqual([waits('vision'), waits('follow'), copy > 0], [1, 1, true]);
  store.close();
});

test('a clip that an older cut0 kept as looked at, with none of its pictures, is looked at again once, behind all other work', async () => {
  const f = film('looks-empty', 4);
  const { store } = f;
  const looked = (n, frames, note, hold = null) => {
    const j = store.enqueueJob({ project: 'film', ref: id(n), kind: 'vision' });
    const run = store.startRun(extractorActor('vision', 'Vision', 'test'), 'film', { asset: id(n), params: {} });
    store.observe(run, [{ name: 'vision.frames', value: { frames } }]);
    store.finishJob(j.id, 'done', { note });
    const g = store.enqueueJob({ project: 'film', ref: id(n), kind: 'faces' }); store.finishJob(g.id, 'done', { note: '0 unnamed face detections across 0 frames' });
    if (hold) store.hold(DAEMON, { asset: id(n), hold, project: 'film' });
  };
  looked(1, [], '0 frames, 0 ms a frame');
  looked(2, [FRAME], '1 frames, 100 ms a frame');
  // Held but for a moment nothing was looked at in: that is no fault.
  looked(3, [], '0 frames, 90 ms a frame', [[0, 3.9]]);
  const said = await f.starts();
  assert.deepEqual([queued(store, 'vision'), queued(store, 'faces'), queued(store, 'segment')], [[id(1)], [id(1)], [id(1)]]);
  assert.equal(store.jobFor('vision', id(1), 'film').tier, LATER_TIER);
  assert.ok(said.includes('queued a new look at 1 video of which no picture could be decoded, behind all other work'), said.join('\n'));
  store.finishJob(store.jobFor('vision', id(1), 'film').id, 'failed', { error: 'made up', data: { why: 'other' } });
  await f.starts();
  assert.deepEqual(queued(store, 'vision'), []);
  store.close();
});

test('prints an older cut0 kept as done though most pictures were refused are made again once, behind all other work', async () => {
  const f = film('looks-refused', 4);
  const { store } = f;
  const printed = (n, note) => store.finishJob(store.enqueueJob({ project: 'film', ref: id(n), kind: 'prints' }).id, 'done', { note });
  printed(1, '0 prints of 9 frames (key frames, about one a second), 0 ms each; 9 could not be made');
  printed(2, '5 prints of 38 frames (key frames, about one a second), 277 ms each; 36 could not be made');
  // One picture that could not be decoded is no refusal, and nothing is wrong with the last.
  printed(3, '20 prints of 20 frames (key frames, about one a second), 7 ms each; 1 could not be made');
  printed(4, '6 prints of 6 frames (key frames, about one a second), 7 ms each');
  const said = await f.starts();
  assert.deepEqual(queued(store, 'prints').sort(), [id(1), id(2)].sort());
  assert.equal(store.jobFor('prints', id(1), 'film').tier, LATER_TIER);
  assert.equal(store.jobFor('prints', id(1), 'film').data.force, true);
  assert.ok(said.includes('queued the frame prints of 2 files again: the neural engine had refused their pictures, behind all other work'), said.join('\n'));
  for (const n of [1, 2]) store.finishJob(store.jobFor('prints', id(n), 'film').id, 'done', { note: '9 prints of 9 frames (key frames, about one a second), 7 ms each' });
  await f.starts();
  assert.deepEqual(queued(store, 'prints'), []);
  store.close();
});

test('a step that is tried again after it failed has all its time again, and one that ran out of time holds up nobody', () => {
  const f = film('looks-late', 3);
  const { store } = f;
  const jobs = [1, 2, 3].map((n) => store.enqueueJob({ project: 'film', ref: id(n), kind: 'visual-embed' }));
  const runs = () => { const j = store.nextJob(['gpu', 'cpu', 'media', 'light', 'decode', 'encode', 'cloud']); return j; };
  const first = runs();
  assert.equal(first.id, jobs[0].id);
  store.db.prepare("UPDATE main.jobs SET status = 'running' WHERE id = ?").run(first.id);
  store.putBack(first.id, 'took too long', { late: 3 });
  // The other two are done: what is left ran out of time before, and is no new footage that waits for its first turn.
  assert.equal(store.firstTurnWaits(store.getJob(jobs[1].id)), true);
  store.finishJob(jobs[2].id, 'done');
  assert.equal(store.firstTurnWaits(store.getJob(jobs[1].id)), false);
  store.finishJob(first.id, 'failed', { error: 'took too long', data: { why: 'job-time' } });
  assert.equal(store.retryJob(first.id, 'asked for again'), true);
  assert.equal(store.getJob(first.id).data.late, undefined);
  store.close();
});

const NEURAL = ['Building espresso plan [espresso error: -1]', 'Unable to compute the prediction using a neural network model. It can be an invalid input or broken/unsupported model (error code: -1).', 'failed to load ANE model with error: ANECF error'];

test('a file that reads by another way, or was read before, is not broken, and one that ffmpeg cannot read either is', async () => {
  const f = film('second-look', 3);
  const { store } = f;
  const good = path.join(f.dataDir, 'good.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=1', '-f', 'lavfi', '-i', 'sine=d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', good]);
  const bad = path.join(f.dataDir, 'bad.mp4');
  fs.writeFileSync(bad, 'not a clip at all');
  const look = createSecondLook({ store });
  const why = async (kind, message, file, n = 1) => { const r = await look(new Error(message), { kind, ref: id(n) }, { file }); return r.why; };
  for (const said of ['not a movie this Mac can read', 'made up', ...NEURAL]) {
    assert.equal(await why('faces', said, good), 'mac-busy', said);
    assert.equal(await why('faces', said, bad), 'damaged', said);
  }
  assert.equal(await why('follow', NO, good), 'mac-pictures');
  assert.equal(await why('follow', NO, bad), 'damaged');
  assert.equal(await why('sound', 'made up', good), 'mac-busy');
  // A step that is no look at the clip, and a fault of cut0's own, are not put on the Mac.
  assert.equal(await why('segment', 'made up', good), 'other');
  assert.equal(await why('visual-embed', "ModuleNotFoundError: No module named 'cv2'", good), 'other');
  assert.equal((await look(new TypeError('x is not a function'), { kind: 'faces', ref: id(1) }, { file: good })).why, 'other');
  // Its file is not asked where another step had it, but where the reader said that it is damaged.
  store.finishJob(store.enqueueJob({ project: 'film', ref: id(2), kind: 'vision' }).id, 'done', { note: '12 frames' });
  assert.equal(await why('faces', 'made up', bad, 2), 'mac-busy');
  assert.equal(await why('faces', 'moov atom not found', bad, 2), 'damaged');
  store.finishJob(store.enqueueJob({ project: 'film', ref: id(3), kind: 'vision' }).id, 'done', { note: '0 frames, 0 ms a frame' });
  assert.equal(await why('faces', 'made up', bad, 3), 'damaged');
  store.close();
});

test('what an older cut0 could not read is tried again once by the one that can, with no wait, and not for ever', async () => {
  const f = film('looks-better', 4);
  const { store } = f;
  const old = (kind, n, error) => store.finishJob(store.enqueueJob({ project: 'film', ref: id(n), kind }).id, 'failed', { error, data: { why: 'other' } });
  for (const n of [1, 2, 3]) old('visual-embed', n, "siglip2: cannot identify image file 'a file'");
  old('faces', 1, 'not a movie this Mac can read');
  for (const [n, said] of NEURAL.entries()) old('vision', n + 1, said);
  await f.starts();
  assert.deepEqual([queued(store, 'visual-embed'), queued(store, 'faces'), queued(store, 'vision')], [[id(1)], [id(1)], [id(1)]]);
  store.finishJob(store.jobFor('visual-embed', id(1), 'film').id, 'done');
  // Again it is not a picture: that is as this cut0 reads it.
  await f.starts();
  assert.deepEqual(queued(store, 'visual-embed'), [id(2), id(3)]);
  for (const n of [2, 3]) store.finishJob(store.jobFor('visual-embed', id(n), 'film').id, 'failed', { error: "cannot identify image file 'a file'", data: { why: 'other' } });
  await f.starts();
  assert.deepEqual(queued(store, 'visual-embed'), []);
  store.close();
});

test('two thousand of them hold up neither new footage nor each other: forty are queued at once, behind all else', async () => {
  const f = film('looks-many', 1);
  const { store } = f;
  store.atomic(() => {
    for (let n = 2; n <= 2001; n++) {
      store.recordAsset(E, 'film', { id: id(n), path: path.join(f.dataDir, `x_${n}.mov`), type: 'video', probe: { type: 'video', duration: 4, width: 640, height: 360, rate: '25' } });
      store.finishJob(store.enqueueJob({ project: 'film', ref: id(n), kind: 'faces' }).id, 'failed', { error: NEURAL[0], data: { why: 'mac-busy' } });
    }
  });
  const looks = createBackfills({ store, dataDir: f.dataDir, extractor: {}, ownFile: () => true, localFile: () => null, canMeta: () => false, queueSpeechWithSegment() {} }, { wakeAll() {}, trackLayerRun() {} });
  const t0 = performance.now();
  assert.equal(looks.takeUpStopped({ start: true }), 1);
  assert.ok(performance.now() - t0 < 2000);
  const first = store.listJobs({ project: 'film', status: 'queued' }).find((j) => j.kind === 'faces');
  const fresh = store.enqueueJob({ project: 'film', ref: id(1), kind: 'faces' });
  assert.equal(store.nextJob().id, fresh.id);
  store.finishJob(fresh.id, 'done');
  store.finishJob(first.id, 'done');
  assert.equal(looks.takeUpStopped({ start: true }), 40);
  const waits = store.listJobs({ project: 'film', status: 'queued', limit: 1e4 });
  assert.ok(waits.every((j) => j.tier === LATER_TIER));
  assert.equal(looks.takeUpStopped({ start: true }), 0, 'no more while those wait');
  // The Mac is full again: one goes first again, and not the next forty.
  for (const j of waits.filter((x) => x.kind === 'faces')) store.finishJob(j.id, 'failed', { error: NEURAL[0], data: { why: 'mac-busy' } });
  assert.equal(looks.takeUpStopped({ start: true }), 1);
  store.close();
});
