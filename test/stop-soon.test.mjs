// cut0 stops within seconds, whatever it is at: an answer of the model on this Mac takes minutes on a busy one, and nobody who
// stops cut0 waits for it. What was at work is queued again.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createScheduler } from '../src/ingest/scheduler.mjs';
import { createLinkMaker, setSoon } from '../src/links-kept.mjs';
import { withJobSignal } from '../src/media.mjs';
import { callLocalQwenVlm } from '../src/vlm.mjs';
import { startTestDaemon, waitFor } from './helpers.mjs';

const d = await startTestDaemon('stop-soon', { workFolders: false, claudeCode: false, fcpWatch: false });
const project = 'film'; d.store.createProject({ actor: 'cut0.test', type: 'daemon', tool: null, version: null }, { id: project, title: 'Film' });
after(() => d.stop());
const took = async (fn) => { const t = Date.now(); await fn(); return Date.now() - t; };

test('an answer of the model on this Mac that has not come yet is given up when its step is stopped', async (t) => {
  let asked = 0; const model = http.createServer(() => { asked++; }); await new Promise((go) => { model.listen(0, '127.0.0.1', go); });
  t.after(() => { model.closeAllConnections(); model.close(); });
  const stop = new AbortController(); const localServerUrl = `http://127.0.0.1:${model.address().port}`;
  const call = withJobSignal(stop.signal, () => callLocalQwenVlm({ frames: [], prompt: 'made up', modelsDir: null, localServerUrl, fallbackToCli: false }));
  const end = assert.rejects(call, { name: 'AbortError' });
  await waitFor(() => asked === 1);
  assert.ok(await took(async () => { stop.abort(); await end; }) < 2000);
});

test('who waits for links gets what there is when they are no longer made', async () => {
  const maker = createLinkMaker({ store: d.store }); await maker.stop();
  assert.ok(await took(() => setSoon(d.store, project, { owner: true, seen: () => true, shown: () => true })) < 5000);
});

test('a step that does not hear that it is to end is left, and is done again after the next start', async () => {
  const said = []; let went = false; await d.ingest.stop();
  const s = createScheduler({ store: d.store, stopMs: 300, pollMs: 5, loadOf: () => 0, pressure: async () => 1, log: (l) => said.push(l), handlers: { sound: () => { went = true; return new Promise(() => {}); } } });
  const job = d.store.enqueueJob({ project, ref: 'a0123456789abcdef', kind: 'sound' }); s.startLoops(); await waitFor(() => went);
  assert.ok(await took(() => s.stop()) < 3000);
  assert.equal(d.store.getJob(job.id).status, 'queued'); assert.match(said.join('\n'), /did not wait for sound a0123456789abcdef/);
});
