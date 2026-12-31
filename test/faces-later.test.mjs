// Who is in a clip is told by the finer face reader where its model is here: a new clip is read by it right after the
// plain one, and those that missed it at the next start, before all that is caught up on but file details. A stand-in answers
// in place of the reader, and the model's files are empty ones.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tmpDir } from './helpers.mjs';
import { createIngest } from '../src/ingest.mjs';
import { clipsToRead } from '../src/people.mjs';
import { DAEMON, LATER_TIER, extractorActor, openStore } from '../src/store.mjs';

const E = extractorActor('probe', 'ffprobe', 'test');
const id = (n) => `a${String(n).padStart(16, '0')}`;

function film(name, clips, { faces = true } = {}) {
  const dataDir = tmpDir(name);
  const store = openStore(path.join(dataDir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  if (faces) setting(store, true);
  for (const [n, { file = true, type = 'video', long = 4 } = {}] of clips) {
    const p = path.join(dataDir, `clip_${n}.mov`);
    if (file) fs.writeFileSync(p, `clip ${n}`);
    store.recordAsset(E, 'film', { id: id(n), path: file ? p : `fcp://library/clip_${n}`, type, probe: { type, duration: long, width: 640, height: 360, rate: '25' } });
  }
  const none = async () => { throw new Error('made up'); };
  const begin = (opts = {}) => createIngest({ store, extractor: { info: none, meta: none, closeWorkers() {} }, dataDir, loadLimit: Infinity, pollMs: 20, pressure: async () => 1, ...opts });
  const queued = () => store.listJobs({ project: 'film', status: 'queued' }).filter((j) => j.kind === 'faces-reid').sort((a, b) => a.id - b.id);
  return { dataDir, store, begin, queued };
}
const setting = (store, value) => { const b = store.ownerBegin([{ op: 'setting', project: 'film', name: 'vision.faces', value }], null); store.ownerFinish({ challenge: b.challenge, events: b.events }); };
const putModel = (dataDir, files = ['scrfd_10g_bnkps.onnx', 'glintr100.onnx']) => {
  const dir = path.join(dataDir, 'models', 'auraface-v1');
  fs.mkdirSync(dir, { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(dir, f), '');
};
const read = (store, n, name) => store.observe(store.startRun(extractorActor('faces', 'faces', 'test'), 'film', { asset: id(n), params: {} }), [{ name, value: { frames: [] } }]);

test('a new clip is read by the finer face reader right after the plain one, where its model is here and faces are looked for', () => {
  const f = film('faces-new', [[1], [2, { type: 'image' }], [3, { type: 'audio' }]]);
  const { store } = f;
  const ingest = f.begin();
  const queue = (n) => { ingest.queueAsset('film', store.getAsset(id(n))); return f.queued().filter((j) => j.ref === id(n)); };
  assert.deepEqual(queue(1), [], 'without the model nothing is queued');
  putModel(f.dataDir, ['glintr100.onnx']);
  assert.deepEqual(queue(1), [], 'nor with half of it');
  putModel(f.dataDir);
  for (const n of [1, 2]) {
    const [job, ...more] = queue(n);
    assert.ok(job && !more.length);
    assert.deepEqual([job.after, job.tier < LATER_TIER], [[store.jobFor('faces', id(n), 'film').id], true]);
  }
  assert.deepEqual(queue(3), [], 'a sound has no face');
  assert.equal(clipsToRead(store, 'film'), 2, 'each clip counts once, whichever of the two it waits for');
  const off = film('faces-off', [[1]], { faces: false });
  putModel(off.dataDir);
  off.begin().queueAsset('film', off.store.getAsset(id(1)));
  assert.deepEqual([off.queued(), clipsToRead(off.store, 'film')], [[], 0]);
  store.close();
  off.store.close();
});

test('clips the finer reader has not read are queued once at a start, the newest first, before all that is caught up on but the details of the files', async () => {
  const f = film('faces-start', [[1], [2], [3], [4, { file: false }], [5], [6], [7]]);
  const { store } = f;
  store.ownerFinish(store.ownerBegin([{ op: 'hold', asset: id(3), hold: true }]));
  for (const n of [1, 2, 5, 6, 7]) read(store, n, 'vision.faces');
  read(store, 5, 'vision.faces_reid');
  // One was asked for while the model was not here, and one could not be read.
  store.finishJob(store.enqueueJob({ project: 'film', ref: id(6), kind: 'faces-reid' }).id, 'skipped', { note: 'no AuraFace v1 models in the data folder: cut0 doctor says which files go where' });
  store.finishJob(store.enqueueJob({ project: 'film', ref: id(7), kind: 'faces-reid' }).id, 'failed', { error: 'no' });
  store.enqueueJob({ project: 'film', ref: id(1), kind: 'twin', later: true });
  store.enqueueJob({ project: 'film', ref: id(1), kind: 'visual-embed', later: true });
  const start = async () => { const ingest = f.begin({ resources: ['cloud'] }); ingest.start(); await ingest.stop(); };
  await start();
  assert.deepEqual(f.queued(), [], 'without the model nothing is queued');
  putModel(f.dataDir);
  await start();
  assert.deepEqual(f.queued().map((j) => j.ref), [6, 2, 1].map(id));
  assert.ok(f.queued().every((j) => j.tier === LATER_TIER), 'what makes a new clip visible goes before it');
  const before = f.queued().map((j) => j.id);
  await start();
  assert.deepEqual(f.queued().map((j) => j.id), before, 'a second start queues nothing again');
  // The order it is taken up in, once nothing else is to be done.
  for (const j of store.listJobs({ status: 'queued' })) if (j.tier < LATER_TIER) store.finishJob(j.id, 'skipped');
  const order = [];
  for (let j = store.nextJob(); j; j = store.nextJob()) { if (j.tier >= LATER_TIER) order.push(j.kind); store.startJob(j.id); store.finishJob(j.id, 'done'); }
  assert.ok(order.lastIndexOf('meta') < order.indexOf('faces-reid'), String(order));
  assert.deepEqual(order.filter((k) => k !== 'meta').slice(0, 3), ['faces-reid', 'faces-reid', 'faces-reid']);
  assert.ok(['twin', 'visual-embed'].every((k) => order.indexOf(k) > order.lastIndexOf('faces-reid')), String(order));
  store.close();
});

test('where the owner turns finding faces on, both readers are asked', () => {
  const f = film('faces-on', [[1], [2]], { faces: false });
  putModel(f.dataDir);
  const ingest = f.begin();
  setting(f.store, true);
  read(f.store, 2, 'vision.faces');
  ingest.backfillFaces('film');
  const jobs = f.store.listJobs({ project: 'film' }).filter((j) => /^faces/.test(j.kind)).map((j) => `${j.kind} ${j.ref}`).sort();
  assert.deepEqual(jobs, [`faces ${id(1)}`, `faces-reid ${id(1)}`, `faces-reid ${id(2)}`]);
  f.store.close();
});
