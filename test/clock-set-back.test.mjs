// The clock of a Mac may be set back while cut0 runs: a wrong hour put right, a new battery. What cut0 waits
// for goes by the time that passes and not by that clock, or it would wait until the clock is where it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as nap } from 'node:timers/promises';
import { tmpDir, startTestDaemon, request, bearer } from './helpers.mjs';
import { openStore, DAEMON } from '../src/store.mjs';
import { createScheduler } from '../src/ingest/scheduler.mjs';

const HOUR = 3600000;
const until = async (is) => { for (let i = 0; !is(); i++) { assert.ok(i < 500, 'not after 5 s'); await nap(10); } };

test('an agent that spent its calls may call again a minute later, whatever the clock says', async (t) => {
  const d = await startTestDaemon('clock-set-back');
  t.after(() => d.stop());
  d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  const { token } = (await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'small', scopes: ['read'], budget: { calls_per_minute: 3 } }, headers: bearer(d.leadToken) })).json;
  const call = async () => (await request(`${d.api}/api/tools/find`, { method: 'POST', body: { project: 'film', type: 'asset' }, headers: bearer(token) })).status;
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push(await call());
  assert.deepEqual(codes, [200, 200, 200, 429]);
  const [clock, passed] = [Date.now, performance.now.bind(performance)];
  t.mock.method(Date, 'now', () => clock() - HOUR);
  assert.equal(await call(), 429, 'not at once');
  t.mock.method(performance, 'now', () => passed() + 61000);
  assert.equal(await call(), 200, 'after a minute');
});

test('work that waited because the Mac was short of memory goes on once it is not', async (t) => {
  const store = openStore(path.join(tmpDir('clock-set-back-work'), 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  store.enqueueJob({ kind: 'probe', ref: 'a', project: 'film' });
  const read = { level: 2, times: 0 };
  const ran = [];
  const s = createScheduler({
    store, loadLimit: Infinity, pollMs: 20, pressure: async () => { read.times++; return read.level; },
    handlers: { probe: async (job) => { ran.push(job.ref); return { status: 'done' }; } },
  });
  t.after(async () => { await s.stop(); store.close(); });
  s.startLoops();
  await until(() => read.times > 1);
  assert.deepEqual(ran, []);
  const clock = Date.now;
  t.mock.method(Date, 'now', () => clock() - HOUR);
  read.level = 1;
  await until(() => ran.length);
});
