// `kill -USR2` on a running cut0 writes down what it was busy with, readable by the owner alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, waitFor } from './helpers.mjs';
import { busyOnSignal } from '../src/daemon/profile.mjs';

test('what a process is busy with is written down once for a signal', async () => {
  const dataDir = tmpDir('busy-recording'); const said = []; const off = busyOnSignal({ dataDir, ms: 300, log: (l) => said.push(l) });
  process.kill(process.pid, 'SIGUSR2'); process.kill(process.pid, 'SIGUSR2');
  function busyHere() { let n = 0; const end = Date.now() + 100; while (Date.now() < end) n += Math.sqrt(n); return n; }
  const at = setInterval(busyHere, 5); try { await waitFor(() => said.length > 0); } finally { clearInterval(at); off(); }
  const files = fs.readdirSync(path.join(dataDir, 'work')); assert.equal(files.length, 1); assert.match(said[0], /what cut0 was busy with is in /);
  const file = path.join(dataDir, 'work', files[0]); assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).nodes.some((n) => n.callFrame.functionName === 'busyHere'));
});
