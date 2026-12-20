// Clips that come in later are made searchable by what is in the picture, like the first ones: each after its
// frames were looked at, and those that missed it at the next start, behind all other work. A stand-in program
// answers in place of the model, and the model's files are empty ones.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { makeMedia, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { putPictureModel } from './asked-made.mjs';
import { createIngest } from '../src/ingest.mjs';
import { createEmbedHandlers } from '../src/ingest/handlers/embed.mjs';
import { run } from '../src/media.mjs';
import { createAgentWork } from '../src/agent-work.mjs';
import { createCores } from '../src/heavy/cores.mjs';
import { folderProgress } from '../src/ingest/owner.mjs';
import { DAEMON, LATER_TIER, extractorActor, openStore } from '../src/store.mjs';
import { SIGLIP2_DIM, closeVisualWorkers, encodeFloat32ToFloat16Buf, upsertVisualEmbeddings, visualAssets } from '../src/visual-search.mjs';

const E = extractorActor('probe', 'ffprobe', 'test');
const VEC = encodeFloat32ToFloat16Buf(Float32Array.from({ length: SIGLIP2_DIM }, (_, i) => (i ? 0 : 1)));
const id = (n) => `a${String(n).padStart(16, '0')}`;
const jobs = (store, ref = null) => store.listJobs({ project: 'film', ...(ref ? { ref } : {}) }).filter((j) => j.kind === 'visual-embed');

// The program in place of the model: it keeps what it was asked, and answers one frame for each time.
const dir = tmpDir('pictures-later-program');
const asked = path.join(dir, 'asked.txt');
const program = path.join(dir, 'looks.mjs');
fs.writeFileSync(program, `#!${process.execPath}
import fs from 'node:fs';
import readline from 'node:readline';
fs.appendFileSync(${JSON.stringify(asked)}, JSON.stringify({ started: process.argv.slice(3) }) + '\\n');
if (fs.existsSync(${JSON.stringify(path.join(dir, 'lacks'))})) { console.error('No module named onnxruntime'); process.exit(1); }
for await (const line of readline.createInterface({ input: process.stdin })) {
  const q = JSON.parse(line);
  fs.appendFileSync(${JSON.stringify(asked)}, JSON.stringify(q) + '\\n');
  while (fs.existsSync(${JSON.stringify(path.join(dir, 'slow'))})) await new Promise((r) => { setTimeout(r, 20); });
  console.log(JSON.stringify({ ok: true, dim: ${SIGLIP2_DIM}, ms: fs.existsSync(${JSON.stringify(path.join(dir, 'pace'))}) ? 5000 * q.timestamps.length : 1, frames: (q.timestamps ?? [0]).map((t) => ({ t, vec_f16_b64: ${JSON.stringify(VEC.toString('base64'))} })) }));
}
`, { mode: 0o755 });
process.env.CUT0_PYTHON = program;
const questions = () => fs.readFileSync(asked, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
after(() => { closeVisualWorkers(); delete process.env.CUT0_PYTHON; });

// A film of made-up clips, each a small file that is there; and the ingest of a cut0 that starts on it.
function film(name, clips) {
  const dataDir = tmpDir(name);
  const store = openStore(path.join(dataDir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  for (const [n, { file = true, type = 'video', long = 4 } = {}] of clips) {
    const p = path.join(dataDir, `clip_${n}.mov`);
    if (file === true) fs.writeFileSync(p, `clip ${n}`); else if (file) fs.copyFileSync(file, p);
    store.recordAsset(E, 'film', { id: id(n), path: file ? p : `fcp://library/clip_${n}`, type, probe: { type, duration: long, width: 640, height: 360, rate: '25' } });
  }
  // Nothing else can be read of such a file: the other steps fail at once.
  const none = async () => { throw new Error('made up'); };
  const begin = (opts = {}) => createIngest({ store, extractor: { info: none, meta: none, closeWorkers() {} }, dataDir, loadLimit: Infinity, pollMs: 20, pressure: async () => 1, ...opts });
  return { dataDir, store, begin };
}
const hold = (store, ref, held) => store.ownerFinish(store.ownerBegin([{ op: 'hold', asset: id(ref), hold: held }]));

test('a new clip is made searchable by picture after its frames were looked at, where the model is here', () => {
  const f = film('later-new', [[1], [2, { type: 'image' }], [3, { type: 'audio' }]]);
  const ingest = f.begin();
  const queue = (n) => { ingest.queueAsset('film', f.store.getAsset(id(n))); return jobs(f.store, id(n)); };
  assert.deepEqual(queue(1), [], 'without the model nothing is queued');
  putPictureModel(f.dataDir, ['tokenizer.model', 'onnx/text_model.onnx']);
  assert.deepEqual(queue(1), [], 'nor with the half of it that only reads words');
  putPictureModel(f.dataDir);
  for (const n of [1, 2]) {
    const [job, ...more] = queue(n);
    assert.ok(job && !more.length);
    assert.deepEqual([job.after, job.tier], [[f.store.jobFor('vision', id(n), 'film').id], 3]);
  }
  assert.deepEqual(queue(3), [], 'a sound has no picture');
  f.store.close();
});

test('clips that missed it are queued once at a start, the newest first, without those that are held or have no file', () => {
  const f = film('later-start', [[1], [2], [3], [4, { file: false }], [5], [6], [7]]);
  const { store } = f;
  hold(store, 3, true);
  upsertVisualEmbeddings(store, 'film', id(5), [{ t: 0, vec: VEC }]);
  // One was asked for while the model was not here, and one could not be looked at.
  store.finishJob(store.enqueueJob({ project: 'film', ref: id(6), kind: 'visual-embed' }).id, 'skipped', { note: 'no SigLIP 2 models in the data folder: cut0 doctor says which files go where' });
  store.finishJob(store.enqueueJob({ project: 'film', ref: id(7), kind: 'visual-embed' }).id, 'failed', { error: 'no' });
  const said = [];
  const start = async () => { said.length = 0; const ingest = f.begin({ resources: ['light'], log: (l) => said.push(l) }); ingest.start(); await ingest.stop(); };
  return (async () => {
    await start();
    assert.equal(jobs(store).filter((j) => j.status === 'queued').length, 0, 'without the model nothing is queued');
    putPictureModel(f.dataDir);
    await start();
    const queued = () => jobs(store).filter((j) => j.status === 'queued').sort((a, b) => a.id - b.id);
    assert.deepEqual(queued().map((j) => j.ref), [6, 2, 1].map(id));
    assert.ok(queued().every((j) => j.tier === LATER_TIER));
    assert.ok(said.includes('queued 3 files ingested before to be searched by picture, behind all other work'), said.join('\n'));
    const before = queued().map((j) => j.id);
    await start();
    assert.deepEqual(queued().map((j) => j.id), before, 'a second start queues nothing again');
    assert.ok(!said.some((l) => /by picture/.test(l)));
    // A hold that is taken away again: the clip comes at the next start.
    store.ownerFinish(store.ownerBegin([{ op: 'release', asset: id(3) }]));
    await start();
    assert.deepEqual(queued().map((j) => j.ref), [6, 2, 1, 3].map(id));
    store.close();
    // Its place is kept when the log is opened again.
    const again = openStore(path.join(f.dataDir, 'cut0.db'));
    assert.ok(jobs(again).filter((j) => j.status === 'queued').every((j) => j.tier === LATER_TIER));
    again.close();
  })();
});

test('it starts when nothing else is to be done, one at a time, and takes its usual place when it is asked for', () => {
  const { store } = film('later-place', [[1], [2]]);
  const later = (n) => store.enqueueJob({ project: 'film', ref: id(n), kind: 'visual-embed', later: true });
  const [a, b] = [later(1), later(2)];
  const speech = store.enqueueJob({ project: 'film', ref: id(1), kind: 'speech' });
  assert.equal(store.nextJob(['gpu']), null, 'a step of another kind waits');
  store.startJob(speech.id);
  assert.equal(store.nextJob(['gpu']), null, 'or runs');
  store.finishJob(speech.id, 'done');
  store.enqueuePreviewQueue({ kind: 'preview', preview_id: 'pv1', render_key: 'k', qos: 'owner' });
  assert.equal(store.nextJob(['gpu']), null, 'a preview the owner asked for waits');
  store.removePreviewQueue('preview', 'pv1');
  store.startJob(store.nextJob(['gpu']).id);
  assert.equal(store.getJob(a.id).status, 'running');
  assert.equal(store.nextJob(['gpu']), null, 'one at a time');
  // Asked for by name, the second has its usual place: beside the first, before other late work.
  assert.deepEqual([store.enqueueJob({ project: 'film', ref: id(2), kind: 'visual-embed' }).id, store.getJob(b.id).tier], [b.id, 3]);
  assert.equal(store.nextJob(['gpu']).id, b.id);
  // What the owner asks of the same model place goes before it.
  const told = store.enqueueJob({ project: 'film', ref: id(1), kind: 'vlm' });
  assert.equal(store.nextJob(['gpu']).id, told.id);
  store.close();
});

test('the frames are looked at in lots, a hold that comes meanwhile is kept, and what is there is not done twice', async () => {
  const file = (await makeMedia(tmpDir('later-small'), ['late.mp4']))['late.mp4'];
  // Two lengths: a hold on one file of a clip would be on the other too.
  const f = film('later-frames', [[1, { file }], [2, { file, long: 9 }]]);
  const { store } = f;
  putPictureModel(f.dataDir);
  const see = (n, count) => store.atomic(() => store.observe(store.startRun(extractorActor('vision', 'Vision', 'test'), 'film', { asset: id(n), params: {} }), [{ name: 'vision.frames', value: { frames: Array.from({ length: count }, (_, t) => ({ t: t + 0.5, labels: [], people: 0, faces: 0 })) } }]));
  see(1, 70);
  see(2, 40);
  hold(store, 2, [[0, 10]]);
  const ingest = f.begin();
  ingest.start();
  await ingest.idle();
  const of = (n) => questions().filter((q) => q.file?.endsWith(`clip_${n}.mov`)).map((q) => q.timestamps.length);
  assert.deepEqual([of(1), of(2)], [[8, 32, 30], [8, 22]], 'the first lot is small: how fast it goes is not known yet');
  const kept = (n) => store.db.prepare('SELECT t FROM visual_embeddings WHERE asset = ? ORDER BY t').all(id(n)).map((r) => r.t);
  assert.equal(kept(1).length, 70);
  assert.equal(Math.min(...kept(2)), 10.5, 'nothing of what is held is looked at');
  assert.ok(questions().filter((q) => q.started).length === 1, 'one program for every clip');
  // Asked again, the frames that are there are left alone, and the others are looked at.
  store.db.prepare('DELETE FROM visual_embeddings WHERE asset = ? AND t > 60').run(id(1));
  ingest.reanalyseLayer('film', 'visual-embed');
  await ingest.idle();
  assert.deepEqual([of(1), of(2)], [[8, 32, 30, 8, 2], [8, 22]]);
  assert.match(store.jobFor('visual-embed', id(2), 'film').note, /^already embedded \(30 keyframes\)$/);
  // A hold that comes while the frames are looked at.
  const slow = path.join(dir, 'slow');
  const anew = async (many) => {
    fs.writeFileSync(slow, '');
    store.db.prepare('DELETE FROM visual_embeddings WHERE asset = ?').run(id(1));
    ingest.reanalyseLayer('film', 'visual-embed', { assets: [id(1)] });
    await waitFor(() => of(1).length === many);
  };
  await anew(6);
  hold(store, 1, [[0, 20]]);
  fs.rmSync(slow);
  await ingest.idle();
  assert.deepEqual([Math.min(...kept(1)), kept(1).length], [20.5, 50]);
  // cut0 stops while a clip is looked at: it is queued again, and the program is gone.
  await anew(9);
  await ingest.stop();
  assert.equal(store.jobFor('visual-embed', id(1), 'film').status, 'queued');
  fs.rmSync(slow);
  // A program that ends at once, for a module it lacks, fails its clip and nothing else.
  fs.writeFileSync(path.join(dir, 'lacks'), '');
  const next = f.begin();
  next.start();
  await next.idle();
  const failed = store.jobFor('visual-embed', id(1), 'film');
  assert.deepEqual([failed.status, /No module named onnxruntime/.test(failed.error)], ['failed', true]);
  await next.stop();
  fs.rmSync(path.join(dir, 'lacks'));
  store.close();
});

test('of what is caught up on, the quick ones go first, whatever they are and whenever they were queued', () => {
  const f = film('later-quick', [[1, { long: 900 }], [2, { long: 45 }], [3, { type: 'image' }], [4, { long: 900 }]]);
  const { store } = f;
  const later = (n, kind = 'visual-embed') => store.enqueueJob({ project: 'film', ref: id(n), kind, later: true }).id;
  const [long, short, still, look] = [later(1), later(2), later(3), later(4, 'twin')];
  // Each is asked for by its own slots: a long one does not start while a quick one of another kind is ready.
  const next = () => {
    const of = ['gpu', 'decode', 'cpu', 'light', 'encode'].map((r) => store.nextJob([r])).filter(Boolean);
    store.startJob(of[0].id);
    assert.ok(['gpu', 'decode', 'cpu', 'light', 'encode'].every((r) => !store.nextJob([r])), 'one at a time');
    store.finishJob(of[0].id, 'done');
    return of[0].id;
  };
  const [first, second, ...rest] = [next(), next(), next(), next()];
  assert.deepEqual([[first, second].sort((a, b) => a - b), rest], [[still, look], [short, long]]);
  // All stand in the one tier an older cut0 knows too, so it takes them up as well.
  const again = [later(1), later(2), later(3)];
  assert.ok(again.every((j) => store.getJob(j).tier === LATER_TIER));
  assert.deepEqual([next(), next(), next()], [...again].reverse());
  store.close();
});

test('new footage is looked at at a level that gets on, and what is caught up on steps back for it', async () => {
  const file = (await makeMedia(tmpDir('later-levels-small'), ['late.mp4']))['late.mp4'];
  const f = film('later-levels', [[1, { file }], [2, { file, long: 9 }]]);
  const { store } = f;
  putPictureModel(f.dataDir);
  const see = (n, count) => store.atomic(() => store.observe(store.startRun(extractorActor('vision', 'Vision', 'test'), 'film', { asset: id(n), params: {} }), [{ name: 'vision.frames', value: { frames: Array.from({ length: count }, (_, t) => ({ t: t + 0.5, labels: [], people: 0, faces: 0 })) } }]));
  see(1, 20);
  see(2, 40);
  const slow = path.join(dir, 'slow');
  fs.writeFileSync(slow, '');
  const from = questions().length;
  const told = () => questions().slice(from).map((q) => (q.started ? 'a program' : `${path.basename(q.file, '.mov')} ${q.timestamps?.length ?? 1}`));
  let pressure = 1;
  const ingest = f.begin({ pressure: async () => pressure });
  const old = store.enqueueJob({ project: 'film', ref: id(1), kind: 'visual-embed', later: true });
  ingest.start();
  await waitFor(() => told().length === 2);
  const fresh = store.enqueueJob({ project: 'film', ref: id(2), kind: 'visual-embed' });
  ingest.wake();
  fs.rmSync(slow);
  await ingest.idle();
  // The old one stopped after its first lot and went on when the new one was done; one program at a time.
  assert.deepEqual(told(), ['a program', 'clip_1 8', 'a program', 'clip_2 8', 'clip_2 32', 'a program', 'clip_1 8', 'clip_1 4']);
  const ended = (j) => store.getJob(j.id);
  assert.deepEqual([ended(old), ended(fresh)].map((j) => [j.status, j.data.qos, j.attempts]), [['done', 'background', 1], ['done', 'nice', 1]]);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM visual_embeddings').get().n, 60);
  // Short of memory, it lets go of its program too, and goes on when there is more.
  store.db.prepare('DELETE FROM visual_embeddings').run();
  fs.writeFileSync(slow, '');
  const n = told().length;
  const held = store.enqueueJob({ project: 'film', ref: id(2), kind: 'visual-embed' });
  ingest.wake();
  await waitFor(() => told().length === n + 2);
  pressure = 2;
  fs.rmSync(slow);
  await waitFor(() => ended(held).status === 'queued');
  assert.match(ended(held).note, /^stepped back until the Mac has more memory free$/);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM visual_embeddings').get().n, 8, 'what was done is kept');
  pressure = 1;
  await ingest.idle();
  assert.deepEqual(told().slice(n), ['a program', 'clip_2 8', 'a program', 'clip_2 8', 'clip_2 24']);
  await ingest.stop();
  store.close();
});

test('on a busy Mac the lots get smaller, and what ran out of time goes on by itself', async (t) => {
  const file = (await makeMedia(tmpDir('later-busy-small'), ['late.mp4']))['late.mp4'];
  const f = film('later-busy', [[1, { file }], [2], [3, { file, long: 9 }]]);
  const { store } = f;
  putPictureModel(f.dataDir);
  store.atomic(() => store.observe(store.startRun(extractorActor('vision', 'Vision', 'test'), 'film', { asset: id(1), params: {} }), [{ name: 'vision.frames', value: { frames: Array.from({ length: 20 }, (_, t) => ({ t: t + 0.5, labels: [], people: 0, faces: 0 })) } }]));
  const [slow, pace] = [path.join(dir, 'slow'), path.join(dir, 'pace')];
  // Left behind, they would hold up every test after this one.
  t.after(() => { for (const x of [slow, pace]) fs.rmSync(x, { force: true }); });
  const from = questions().length;
  const lots = () => questions().slice(from).filter((q) => q.file).map((q) => q.timestamps?.length ?? 1);
  const job = () => ({ id: 1, project: 'film', ref: id(1), tier: 3, data: {} });
  const ctx = { store, dataDir: f.dataDir, sourceFile: () => path.join(f.dataDir, 'clip_1.mov'), progress: () => () => {} };
  // The program is started by a look that has all the time it needs: on a Mac as busy as that it takes some.
  assert.deepEqual(await createEmbedHandlers(ctx, { stepBack: async () => 'first' }).visualEmbed(job()), { steppedBack: 'stepped back for newer work' });
  // Five seconds a frame: after the first lot, as many as take half a minute. The second one never ends.
  fs.writeFileSync(pace, '');
  const { visualEmbed } = createEmbedHandlers(ctx, { timeoutMs: 6000, stepBack: async () => { fs.writeFileSync(slow, ''); return null; } });
  assert.deepEqual(await visualEmbed(job()), { steppedBack: 'stepped back: the Mac was too busy to get on' });
  assert.deepEqual([lots(), store.db.prepare('SELECT count(*) AS n FROM visual_embeddings').get().n], [[8, 8, 4], 16], 'what was done is kept');
  fs.rmSync(slow);
  fs.rmSync(pace);
  assert.equal((await createEmbedHandlers(ctx).visualEmbed(job())).data.frames, 4);
  // Any step: tried again a few times, each when the Mac lets it, then it has failed.
  const ingest = f.begin();
  let runs = 0;
  ingest.handle('speech', async () => { runs++; throw Object.assign(new Error('it took too long'), { timedOut: true }); });
  const late = store.enqueueJob({ project: 'film', ref: id(2), kind: 'speech' });
  // What an older cut0 left as failed for this is taken up at a start, and nothing else that failed.
  store.finishJob(store.enqueueJob({ project: 'film', ref: id(3), kind: 'visual-embed' }).id, 'failed', { error: 'siglip2 worker closed' });
  store.finishJob(store.enqueueJob({ project: 'film', ref: id(2), kind: 'visual-embed' }).id, 'failed', { error: 'another fault' });
  ingest.start();
  await ingest.idle();
  assert.deepEqual([runs, store.getJob(late.id).status, store.getJob(late.id).attempts], [4, 'failed', 4]);
  assert.deepEqual([2, 3].map((n) => store.jobFor('visual-embed', id(n), 'film').status), ['failed', 'done']);
  await ingest.stop();
  store.close();
});

test('new footage goes by how busy the cores are, not by the load, and says why it waits', async () => {
  const file = (await makeMedia(tmpDir('later-load-small'), ['late.mp4']))['late.mp4'];
  const f = film('later-load', [[1, { file }], [2, { file: false, long: 9 }], [3, { file, long: 10 }]]);
  const { store } = f;
  putPictureModel(f.dataDir);
  const agents = (ingest) => createAgentWork({ store, pictures: ingest.pictures }).view('film', []).chats.map((c) => [c.name, c.doing.text, c.waits === true]);
  const of = (n, kind = 'visual-embed') => store.jobFor(kind, id(n), 'film').status;
  let [share, pressure] = [0.95, 1];
  let asked = 0;
  const busy = { loadLimit: undefined, loadOf: () => 100, cores: { busy: () => { asked++; return share; }, anew() {} }, pressure: async () => pressure };
  const seen = (n) => waitFor(() => asked >= n);
  store.enqueueJob({ project: 'film', ref: id(1), kind: 'visual-embed' });
  for (const kind of ['motion', 'speech']) store.enqueueJob({ project: 'film', ref: id(2), kind });
  store.enqueueJob({ project: 'film', ref: id(3), kind: 'visual-embed', later: true });
  let ingest = f.begin(busy);
  ingest.start();
  await seen(4);
  assert.deepEqual([of(1), agents(ingest)], ['queued', [['cut0', '1 new clip waits to be looked at: other programs use nearly all of this Mac now. It goes on by itself.', true]]]);
  // Short of memory: that is looked at first, and says no with every core free.
  [share, pressure] = [0.1, 2];
  asked = 0;
  await seen(4);
  assert.deepEqual([of(1), agents(ingest)[0][1]], ['queued', '1 new clip waits to be looked at: this Mac is short of memory now. It goes on by itself.']);
  // With cores free it starts, alone: what else waits for the load still does, and so does what is caught up on.
  [share, pressure] = [0.89, 1];
  await waitFor(() => of(1) === 'done');
  asked = 0;
  await seen(4);
  assert.deepEqual([of(2, 'motion'), of(2, 'speech'), of(3), agents(ingest)], ['queued', 'queued', 'queued', []]);
  // One whose frames are not looked at yet: that comes first.
  store.enqueueJob({ project: 'film', ref: id(2), kind: 'visual-embed', after: [store.jobFor('speech', id(2), 'film').id] });
  asked = 0;
  await seen(4);
  assert.equal(agents(ingest)[0][1], 'Reads in 1 new clip, then looks at the pictures, so that they can be searched.');
  await ingest.stop();
  // A limit of his own holds back all there is.
  store.db.prepare("UPDATE jobs SET waiting = 0 WHERE kind = 'visual-embed'").run();
  ingest = f.begin({ ...busy, loadLimit: 18 });
  ingest.start();
  asked = 0;
  await seen(4);
  assert.deepEqual([of(2), agents(ingest)[0][1]], ['queued', '1 new clip waits to be looked at: this Mac is busier than the limit you gave cut0. It goes on by itself.']);
  await ingest.stop();
  store.close();
});

test('how busy the cores are is read over some seconds, not at one moment', () => {
  let [at, idle, all] = [0, 0, 0];
  const cores = createCores({ clock: () => at, read: () => ({ idle, all }) });
  const after = (s, free) => { at += s * 1000; all += s * 100; idle += s * 100 * free; return cores.busy(); };
  assert.equal(cores.busy(), null);
  assert.equal(after(1, 1), null, 'one second says nothing');
  assert.equal(after(1, 0), null);
  assert.equal(after(2, 0), 0.75);
  assert.equal(after(30, 1), null, 'what was read long ago is not taken for now');
  assert.equal(after(5, 0.5), 0.5);
  cores.anew();
  assert.equal(cores.busy(), null);
  assert.ok(Number.isFinite(createCores().busy() ?? 0));
});

test('a program that is stopped at its time says so', async () => {
  await assert.rejects(run('/bin/sleep', ['5'], { timeoutMs: 200 }), (e) => e.timedOut === true && e.signal === 'SIGTERM');
  await assert.rejects(run('/usr/bin/false', []), (e) => !e.timedOut);
});

test('a folder that was read in stays read in while its clips wait for this', async () => {
  const f = film('later-folder', [[1]]);
  const { store } = f;
  store.finishJob(store.enqueueJob({ project: 'film', ref: f.dataDir, kind: 'scan' }).id, 'done', { data: { files: 1 } });
  store.finishJob(store.enqueueJob({ project: 'film', ref: id(1), kind: 'vision' }).id, 'done');
  store.enqueueJob({ project: 'film', ref: id(1), kind: 'visual-embed' });
  assert.deepEqual([folderProgress(store, 'film', f.dataDir).line, folderProgress(store, 'film', f.dataDir).steps.total], ['Read in', 1]);
  store.enqueueJob({ project: 'film', ref: id(1), kind: 'speech' });
  assert.match(folderProgress(store, 'film', f.dataDir).line, /^Reading in/);
  store.close();
});

test('a folder of real files goes all the way', async () => {
  const media = tmpDir('later-media');
  await makeMedia(media, ['clip30.mp4', 'still.jpg']);
  const d = await startTestDaemon('later-whole', { workFolders: false, claudeCode: false, fcpWatch: false });
  try {
    putPictureModel(d.dataDir);
    d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
    d.ingest.folder('film', fs.realpathSync(media));
    await waitFor(() => { const s = d.store.jobSummary('film'); return s.total > 1 && s.idle; }, { timeoutMs: 120000 });
    const clips = d.store.listAssets('film').map((a) => a.id);
    assert.deepEqual(clips.map((c) => d.store.jobFor('visual-embed', c, 'film').status), ['done', 'done']);
    assert.deepEqual([...visualAssets(d.store, 'film')].sort(), clips.sort());
  } finally { await d.stop(); }
});
