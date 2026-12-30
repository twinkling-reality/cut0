// `kill -INFO` on a running cut0 writes down what it was busy with, readable by the owner alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpDir, waitFor } from './helpers.mjs';
import { clipsWait } from '../src/board/live-sync.js';
import { busyOnSignal } from '../src/daemon/profile.mjs';
import { DAEMON, openStore } from '../src/store.mjs';

test('what a process is busy with is written down once for a signal', async () => {
  const web = http.createServer((q, res) => res.end('x')); await new Promise((go) => { web.listen(0, '127.0.0.1', go); });
  const dataDir = tmpDir('busy-recording'); const said = []; const off = busyOnSignal({ dataDir, ms: 1200, log: (l) => said.push(l) });
  process.kill(process.pid, 'SIGINFO'); process.kill(process.pid, 'SIGINFO');
  function busyHere() { let n = 0; const end = Date.now() + 100; while (Date.now() < end) n += Math.sqrt(n); return n; }
  const at = setInterval(busyHere, 5); try { await fetch(`http://127.0.0.1:${web.address().port}/some/a0123456789abcdef?words=private`).then((x) => x.text()); await waitFor(() => said.length > 0); } finally { clearInterval(at); off(); web.close(); }
  const files = fs.readdirSync(path.join(dataDir, 'work')); assert.equal(files.length, 2); assert.match(said[0], /what cut0 was busy with is in /);
  const file = path.join(dataDir, 'work', files.find((f) => f.endsWith('.cpuprofile'))); assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).nodes.some((n) => n.callFrame.url.endsWith('busy-recording.test.mjs')));
  const asked = JSON.parse(fs.readFileSync(file.replace(/cpuprofile$/, 'asked.json'), 'utf8')); assert.deepEqual(asked.map((x) => [x.asked, x.times]), [['GET /some/<id> node', 1]]);
});

test('the page waits longer to read a film again for clips that came, the longer that takes', () => {
  assert.equal(clipsWait(0), 3000); assert.equal(clipsWait(150), 3000); assert.equal(clipsWait(3000), 45000); assert.equal(clipsWait(9000), 60000);
});

test('the queue is counted once until something in it changes', (t) => {
  const store = openStore(path.join(tmpDir('queue-once'), 'cut0.db')); t.after(() => store.close()); store.createProject(DAEMON, { id: 'p', title: 'P' });
  const a = store.enqueueJob({ project: 'p', ref: 'x', kind: 'loudness' }); const one = store.jobSummary(); assert.equal(store.jobSummary(), one); assert.equal(one.by_status.queued, 1); assert.equal(store.jobSummary('p').by_status.queued, 1);
  store.startJob(a.id); assert.equal(store.jobSummary().running.length, 1); store.finishJob(a.id, 'done'); assert.equal(store.jobSummary().idle, true); assert.equal(store.jobSummary('p').by_status.done, 1);
});
