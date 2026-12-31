// The day a clip was filmed takes a moment to read and orders everything on the Footage page, so it waits for no small copy:
// not on a quiet Mac, and not over the load limit, where only the first steps of new footage go on.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { FIRST_STEPS } from '../src/ingest/scheduler.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

test('file details are read while small copies wait, over the load limit too, and the analysis still waits for them', (t) => {
  const dir = tmpDir('dates-first'); const store = openStore(path.join(dir, 'cut0.db'));
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.createProject(DAEMON, { id: 'film' });
  const id = 'a0000000000000001';
  store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id, path: '/made-up/clip.mov', type: 'video', probe: { type: 'video', duration: 4 } });
  for (const kind of ['meta', 'loudness', 'proxy']) store.enqueueJob({ project: 'film', ref: id, kind });
  for (const over of [{ first: FIRST_STEPS }, { only: FIRST_STEPS }, { only: FIRST_STEPS, onTime: true }]) {
    assert.equal(store.nextJob(['light'], over)?.kind, 'meta', JSON.stringify(Object.keys(over)));
    assert.equal(store.nextJob(['cpu'], over), null, 'how loud it is waits for the small copies');
    assert.equal(store.nextJob(['encode'], over)?.kind, 'proxy');
  }
});

test('details that are read again for clips from before go ahead of the long reading of their faces', (t) => {
  const dir = tmpDir('dates-again'); const store = openStore(path.join(dir, 'cut0.db'));
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.createProject(DAEMON, { id: 'film' });
  const id = 'a0000000000000001';
  store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id, path: '/made-up/clip.mov', type: 'video', probe: { type: 'video', duration: 4 } });
  for (const kind of ['faces-reid', 'twin', 'meta']) store.enqueueJob({ project: 'film', ref: id, kind, later: true });
  const order = [];
  for (let job; (job = store.nextJob());) { order.push(job.kind); store.startJob(job.id); store.finishJob(job.id, 'done', {}); }
  assert.deepEqual(order.slice(0, 2), ['meta', 'faces-reid']);
  assert.equal(order.length, 3);
});
