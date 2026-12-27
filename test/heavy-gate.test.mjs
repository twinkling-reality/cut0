// The gate of This Mac: each limit with a program that breaks it, stopped with all it started; nothing
// new while memory is short and the biggest job stopped when the Mac runs short (both with readings
// handed in: no memory of this Mac is filled); a place taken once, however much runs inside.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './temp-folder.mjs';
import { waitFor } from './helpers.mjs';
import { createGate, readMemory } from '../src/heavy/gate.mjs';
import { adopt, partDone, plainly, stoppedAt } from '../src/heavy/job.mjs';
import { run, jobSignalNow } from '../src/media.mjs';

const TAKES = fileURLToPath(new URL('./fixtures/takes.mjs', import.meta.url));
const LIMITS = { jobs_at_once: 2, job_memory_gb: 1, job_minutes: 10, free_memory_gb: 10 };
const gates = [];
const gateOf = (name, opts = {}, limits = {}) => {
  const all = { ...LIMITS, ...limits };
  const g = createGate({ dir: path.join(tempDir(name), 'this-mac'), limits: () => all, every: 20, lookMs: 100, tickMs: 50, totalGb: 100, memory: async () => ({ level: 90, pressure: 1 }), ...opts });
  gates.push(g);
  return Object.assign(g, { all });
};
after(() => { for (const g of gates) g.close(); });

// The programs that carry this mark in their arguments and still run.
const alive = (mark) => execFileSync('/bin/ps', ['-axo', 'pid=,args='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(mark) && !l.includes('/bin/ps')).length;
// A shell that starts others and waits: the mark is in the arguments of each.
const mark = (n) => `0.00${n}${process.pid}`;
const start = (script) => { const c = spawn('/bin/sh', ['-c', script], { stdio: 'ignore' }); adopt(c); return new Promise((r) => { c.on('close', (code, signal) => r({ code, signal })); }); };

test('a job that takes more memory than it may is stopped with all it started, and says why', async () => {
  const g = gateOf('gate-memory', {}, { job_memory_gb: 0.2 });
  const m = mark(1);
  const job = g.run({ kind: 'test' }, () => start(`/bin/sleep 2${m} & '${process.execPath}' '${TAKES}' 400 & wait`));
  await assert.rejects(job, (e) => {
    assert.equal(e.name, 'OverLimit');
    assert.equal(e.over.why, 'memory');
    assert.match(plainly(e), /^Stopped: it took 0\.\d GB of memory and a job may take 0\.2 GB\. Change it in Settings, This Mac\.$/);
    return true;
  });
  assert.equal(alive(m), 0, 'the sleep beside it is gone too');
  assert.equal(g.places.taken(), 0, 'its place is free');
});

test('a job that runs longer than it may is stopped, also where it will not hear of it and where its parent is gone', async () => {
  const g = gateOf('gate-time', {}, { job_minutes: 1 / 60 });
  const m = mark(2);
  // One that takes no notice of being asked, and one whose parent ends while it goes on.
  const job = g.run({ kind: 'test' }, () => start(`trap "" TERM; (/bin/sleep 3${m} & /bin/sleep 0.6) & /bin/sleep 4${m} & wait; /bin/sleep 5${m}`));
  await waitFor(() => alive(m) >= 2, { timeoutMs: 5000, everyMs: 50 });
  await assert.rejects(job, (e) => e.over?.why === 'time' && /it ran for .* minutes? and a job may run no longer/.test(e.message));
  assert.equal(alive(m), 0);
});

test('the time is of one clip where a job works through many', async () => {
  const g = gateOf('gate-parts', {}, { job_minutes: 1 / 60 });
  await g.run({ kind: 'test' }, async () => {
    for (let i = 0; i < 6; i++) { await new Promise((r) => { setTimeout(r, 400); }); partDone(); }
  });
});

test('a job that starts more programs at once than it may is stopped, every one of them', async () => {
  const g = gateOf('gate-programs', { most: 12 });
  const m = mark(3);
  const job = g.run({ kind: 'test' }, () => start(`i=0; while [ $i -lt 40 ]; do /bin/sleep 2${m} & i=$((i+1)); done; wait`));
  await assert.rejects(job, (e) => e.over?.why === 'processes' && e.over.took > 12 && /and a job may run 12/.test(e.message));
  assert.equal(alive(m), 0);
});

test('two jobs at once where there are two places; the third starts when one of them ends', async () => {
  const g = gateOf('gate-two');
  let now = 0;
  let most = 0;
  const job = () => g.run({ kind: 'test' }, async () => { now++; most = Math.max(most, now); await new Promise((r) => { setTimeout(r, 150); }); now--; });
  await Promise.all([job(), job(), job(), job(), job()]);
  assert.equal(most, 2);
});

test('nothing new starts while less memory is free than is kept, or while macOS warns of it', async () => {
  let m = { level: 9, pressure: 1 };
  const g = gateOf('gate-free', { memory: async () => m, readMs: 0 });
  const said = [];
  let began = false;
  const job = g.run({ kind: 'test', onWait: (w) => said.push(w) }, async () => { began = true; });
  const shown = g.run({ kind: 'test', now: true }, async () => {});
  await new Promise((r) => { setTimeout(r, 150); });
  assert.equal(began, false, '9 GB free of 100, and 10 are kept');
  m = { level: 50, pressure: 2 };
  await new Promise((r) => { setTimeout(r, 150); });
  assert.equal(began, false, 'the kernel warns');
  m = { level: 11, pressure: 1 };
  await Promise.all([job, shown]);
  assert.equal(began, true);
  assert.deepEqual(said, ['memory']);
  // What cannot be read holds nobody up.
  m = { level: null, pressure: null };
  await g.run({ kind: 'test' }, async () => {});
});

test('small work somebody waits for is refused in plain words while memory is short, not kept waiting', async () => {
  const g = gateOf('gate-answer', { memory: async () => ({ level: 1, pressure: 1 }) });
  await assert.rejects(g.answer({ kind: 'test', waitMs: 60 }, async () => 1), (e) => e.status === 503 && /short of memory/.test(e.problems[0].fix));
});

test('work that takes next to no memory goes on while it is short, in a place and without one, until the Mac runs out', async () => {
  let m = { level: 90, pressure: 2 }; const g = gateOf('gate-small', { memory: async () => m, readMs: 0 }); const late = () => AbortSignal.timeout(150);
  const goes = async (more) => { try { const turn = await g.ask({ kind: 'test', signal: late(), ...more }); const n = await turn.run(async () => 1); turn.release(); return n; } catch (e) { assert.equal(e.name, 'AbortError'); return 0; } };
  // 6 GB free is under the 10 that are kept, and over half of it.
  for (const [now, all, small] of [[{ level: 90, pressure: 1 }, 1, 1], [{ level: 90, pressure: 2 }, 0, 1], [{ level: 6, pressure: 1 }, 0, 1], [{ level: 4, pressure: 1 }, 0, 0], [{ level: 90, pressure: 4 }, 0, 0]]) {
    m = now; for (const place of [true, false]) assert.deepEqual([await goes({ place }), await goes({ place, small: true })], [all, small], `${JSON.stringify(now)} ${place}`);
  }
  assert.equal(g.places.taken(), 0);
});

// A watcher that says what it is told to: the readings of a Mac that ran out, with none of it taken.
const played = () => {
  const w = { stopped: [], look: null };
  w.make = ({ onLook }) => { w.look = onLook; return { on() {}, off() {}, end() {}, close() {}, stop: async (job) => { w.stopped.push(job); return { found: 1, left: 0 }; } }; };
  return w;
};

test('a look told after the gate was closed is not heard: the limits can no longer be read', async () => {
  const w = played();
  let open = true;
  const g = gateOf('gate-closed', { makeWatch: w.make, limits: () => { if (!open) throw new Error('statement has been finalized'); return LIMITS; } });
  const job = g.run({ kind: 'test' }, () => new Promise((r) => { setTimeout(r, 50); }));
  await waitFor(() => g.running().length === 1, { timeoutMs: 2000, everyMs: 10 });
  g.close();
  open = false;
  w.look({ level: 1, pressure: 4, jobs: { [g.running()[0].id]: [2 ** 33, 1] } });
  await job;
  assert.deepEqual(w.stopped, []);
});

test('when the Mac itself runs short, the biggest job of all is stopped, and one at a time', async () => {
  const w = played();
  const g = gateOf('gate-mac', { makeWatch: w.make }, { job_memory_gb: 50 });
  const until = (signal) => new Promise((_, no) => { signal.addEventListener('abort', () => no(Object.assign(new Error('x'), { name: 'AbortError' })), { once: true }); });
  const small = g.run({ kind: 'small' }, () => until(jobSignalNow()));
  const big = g.run({ kind: 'big' }, () => until(jobSignalNow()));
  small.catch(() => {});
  await waitFor(() => g.running().length === 2, { timeoutMs: 2000, everyMs: 5 });
  const id = (kind) => g.running().find((j) => j.kind === kind)?.id;
  const gb = 1024 ** 3;
  const jobs = { [id('small')]: [2 * gb, 1], [id('big')]: [20 * gb, 3] };
  const bigId = id('big');
  // 6 GB free is under what is kept, but over half of it: nothing new starts, and nothing is stopped.
  for (let i = 0; i < 4; i++) w.look({ level: 6, pressure: 1, jobs });
  assert.deepEqual(w.stopped, []);
  w.look({ level: 4, pressure: 4, jobs });
  w.look({ level: 4, pressure: 4, jobs });
  await assert.rejects(big, (e) => e.over?.why === 'mac' && e.message === 'this Mac was running out of memory');
  assert.deepEqual(w.stopped, [bigId]);
  w.look({ level: 4, pressure: 4, jobs: { [id('small')]: [2 * gb, 1] } });
  assert.equal(w.stopped.length, 1, 'the memory is given a moment to come back');
  // Once it did, what is left runs on.
  w.look({ level: 60, pressure: 1, jobs: {} });
  for (const j of g.running()) j.abort.abort();
  await assert.rejects(small, { name: 'AbortError' });
});

test('a place is taken once: work that asks from inside a job goes on as part of it', async () => {
  const g = gateOf('gate-inside', {}, { jobs_at_once: 1 });
  const out = await g.run({ kind: 'outer' }, () => g.run({ kind: 'inner' }, async () => g.places.taken()));
  assert.equal(out, 1);
});

test('a step that swallowed the stop does not count as done, and one that answers for it does', async () => {
  const g = gateOf('gate-answered', {}, { job_minutes: 0.2 / 60 });
  const swallow = () => new Promise((r) => { jobSignalNow().addEventListener('abort', () => r('done'), { once: true }); });
  await assert.rejects(g.run({ kind: 'test' }, swallow), (e) => e.over?.why === 'time');
  const said = await g.run({ kind: 'test' }, async () => { await swallow(); return plainly(stoppedAt()); });
  assert.match(said, /^Stopped: it ran for .* Change it in Settings, This Mac\.$/);
});

test('a stopped job starts nothing more', async () => {
  const g = gateOf('gate-after', {}, { job_minutes: 0.2 / 60 });
  const m = mark(4);
  let code = null;
  await assert.rejects(g.run({ kind: 'test' }, async () => {
    await new Promise((r) => { jobSignalNow().addEventListener('abort', r, { once: true }); });
    const c = spawn('/bin/sleep', [`20${m}`], { stdio: 'ignore' });
    adopt(c);
    code = await new Promise((r) => { c.on('close', (_, signal) => r(signal)); });
  }), (e) => e.over?.why === 'time');
  assert.equal(code, 'SIGKILL');
});

test('the programs cut0 itself runs are counted: a tool of a job is stopped with it', async () => {
  const g = gateOf('gate-tool', {}, { job_minutes: 1 / 60 });
  const m = mark(5);
  await assert.rejects(g.run({ kind: 'test' }, () => run('/bin/sleep', [`20${m}`])), (e) => e.over?.why === 'time');
  assert.equal(alive(m), 0);
});

test('a job cut0 stops itself is not over a limit', async () => {
  const g = gateOf('gate-abort');
  await assert.rejects(g.run({ kind: 'test' }, async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); }), { name: 'AbortError' });
});

test('the memory of this Mac can be read', async () => {
  const m = await readMemory();
  assert.ok(m.level > 0 && m.level <= 100, `${m.level}`);
  assert.ok([1, 2, 4].includes(m.pressure));
});
