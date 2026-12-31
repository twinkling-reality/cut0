// `cut0 run <command>`: the command's own exit code, a place taken once, all of it stopped over a
// limit, and the case that filled a Mac: a shell function that calls itself and keeps starting
// programs. The programs are harmless (sleep), the memory limit is 1 GB at most.
// test-all: alone, with many programs: it tries the limit on them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from './temp-folder.mjs';
import { ROOT, waitFor } from './helpers.mjs';
import { runCommand } from '../src/heavy/run.mjs';
import { commandOf } from '../src/cli-options.mjs';
import { createPlaces } from '../src/heavy/places.mjs';
import { createWatch } from '../src/heavy/watch.mjs';
import { thisMac, writeLimits } from '../src/heavy/limits.mjs';

const CUT0 = path.join(ROOT, 'bin', 'cut0.mjs');
const fixture = (f) => fileURLToPath(new URL(`./fixtures/${f}`, import.meta.url));
// A key folder of the test's own, with the limits the owner is meant to have set.
function keys(name, set = {}) {
  const dir = tempDir(name);
  writeLimits(path.join(dir, 'this-mac'), { mac: thisMac(), set: { job_memory_gb: 1, free_memory_gb: 1, ...set } });
  return dir;
}
function cut0(keyDir, command, { env = {} } = {}) {
  const c = spawn(process.execPath, [CUT0, 'run', '--keys', keyDir, ...command], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CUT0_RUN: '', ...env } });
  const r = { child: c, out: '', err: '' };
  c.stdout.on('data', (d) => { r.out += d; });
  c.stderr.on('data', (d) => { r.err += d; });
  r.end = new Promise((go) => { c.on('close', (code, signal) => go({ ...r, code, signal })); });
  return r;
}
const alive = (mark) => execFileSync('/bin/ps', ['-axo', 'pid=,args='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(mark) && !l.includes('/bin/ps')).length;
const mark = (n) => `0.10${n}${process.pid}`;
const table = (...columns) => execFileSync('/bin/ps', ['-axo', columns.map((c) => `${c}=`).join(',')], { encoding: 'utf8' }).split('\n').map((l) => l.trim().split(/\s+/));
// The watcher that a process started, by its id.
const watcherOf = (pid) => Number(table('ppid', 'pid', 'args').find((l) => l[0] === String(pid) && l.join(' ').includes('heavy/watch.js'))?.[1] ?? 0);

test('the command\'s own options are its own: cut0\'s stand before it', () => {
  assert.deepEqual(commandOf(['run', 'ffmpeg', '-i', 'a.mov', '--keys', 'x']), { own: ['run'], command: ['ffmpeg', '-i', 'a.mov', '--keys', 'x'] });
  assert.deepEqual(commandOf(['run', '--keys', '/k', '--data=/d', '--', '-odd', 'x']), { own: ['run', '--keys', '/k', '--data=/d'], command: ['-odd', 'x'] });
  assert.deepEqual(commandOf(['run', '--fast', 'ffmpeg']), { own: ['run', '--fast'], command: ['ffmpeg'] }, 'and cut0 refuses --fast');
  assert.deepEqual(commandOf(['find', 'run']), { own: ['find', 'run'], command: null });
});

test('it gives back the command\'s own exit code, its words and nothing of its own', async () => {
  const k = keys('run-code');
  const r = await cut0(k, ['/bin/sh', '-c', 'echo said; echo loud >&2; exit 7']).end;
  assert.deepEqual([r.code, r.out, r.err], [7, 'said\n', 'loud\n']);
  const killed = await cut0(k, ['/bin/sh', '-c', 'kill -TERM $$']).end;
  assert.equal(killed.code, 143);
  const none = await cut0(k, ['no-such-command-here']).end;
  assert.deepEqual([none.code, none.err], [127, 'cut0 run: no-such-command-here: no such command\n']);
  const empty = await cut0(k, []).end;
  assert.equal(empty.code, 2);
  assert.deepEqual(fs.readdirSync(path.join(k, 'this-mac', 'places')), [], 'its place is given back');
});

test('a shell function that calls itself and keeps starting programs is stopped, every one of them', async () => {
  const k = keys('run-itself');
  const t0 = Date.now();
  const r = await cut0(k, ['/bin/zsh', fixture('calls-itself.sh')]).end;
  assert.equal(r.code, 137, r.err);
  assert.match(r.err, /Stopped: it (ran \d+ programs at once and a job may run 200|took [\d.]+ GB of memory and a job may take 1 GB)\./);
  assert.equal(alive('calls-itself.sh'), 0);
  assert.equal(alive('/bin/sleep 25'), 0);
  assert.ok(Date.now() - t0 < 20000, 'before the programs would have ended by themselves');
});

test('a command that takes more memory than a job may is stopped, with the limit and the step in its words', async () => {
  const k = keys('run-memory');
  const said = [];
  const code = await runCommand([process.execPath, fixture('takes.mjs'), '400'], {
    dir: path.join(k, 'this-mac'), say: (l) => said.push(l), stdio: 'ignore', env: { ...process.env, CUT0_RUN: '' },
    limits: () => ({ jobs_at_once: 1, job_memory_gb: 0.2, job_minutes: 5, free_memory_gb: 0 }),
  });
  assert.equal(code, 137);
  assert.match(said.join('\n'), /^Stopped: it took 0\.\d GB of memory and a job may take 0\.2 GB\. Make it smaller, or ask the owner to change it in Settings, This Mac\.$/m);
});

test('a command that is stopped because the Mac ran short of memory ends with 137, never as if it had gone well', async () => {
  const k = keys('run-short'); const said = []; let short = false; setTimeout(() => { short = true; }, 2500).unref();
  const code = await runCommand([process.execPath, fixture('takes.mjs'), '1300', '64'], {
    dir: path.join(k, 'this-mac'), say: (l) => said.push(l), stdio: 'ignore', env: { ...process.env, CUT0_RUN: '' },
    limits: () => ({ jobs_at_once: 1, job_memory_gb: 8, job_minutes: 5, free_memory_gb: short ? 100000 : 0 }),
  });
  assert.equal(code, 137); assert.match(said.join('\n'), /^Stopped: this Mac was running out of memory\. Run it again when less is going on, or make it smaller\.$/m);
});

test('a command that runs too long is stopped, 124', async () => {
  const k = keys('run-time');
  const m = mark(1);
  const said = [];
  const code = await runCommand(['/bin/sh', '-c', `/bin/sleep 3${m} & /bin/sleep 4${m}`], {
    dir: path.join(k, 'this-mac'), say: (l) => said.push(l), stdio: 'ignore', env: { ...process.env, CUT0_RUN: '' },
    limits: () => ({ jobs_at_once: 1, job_memory_gb: 1, job_minutes: 1 / 60, free_memory_gb: 0 }), gateOptions: { tickMs: 100 },
  });
  assert.equal(code, 124, said.join('\n'));
  assert.equal(alive(m), 0);
});

test('what the command leaves running is stopped when it ends, also what it let go of', async () => {
  const m = mark(2);
  const r = await cut0(keys('run-left'), ['/bin/sh', '-c', `/bin/sleep 3${m} & (/bin/sleep 4${m} &); exit 3`]).end;
  assert.equal(r.code, 3);
  assert.match(r.err, /2 programs it left running were stopped/);
  assert.equal(alive(m), 0);
});

test('a command inside `cut0 run` takes no second place; a place that is no more counts for nothing', async () => {
  const k = keys('run-inside', { jobs_at_once: 1 });
  const r = await cut0(k, [process.execPath, CUT0, 'run', '--keys', k, '/bin/sh', '-c', 'echo in; exit 5']).end;
  assert.deepEqual([r.code, r.out, r.err], [5, 'in\n', '']);
  const places = createPlaces({ dir: path.join(k, 'this-mac'), every: 20 });
  const held = await places.take({ kind: 'test', most: () => 1 });
  const other = cut0(k, ['/bin/echo', 'late'], { env: { CUT0_RUN: '9' } });
  await new Promise((go) => { setTimeout(go, 700); });
  assert.equal(other.out, '', 'it waits for a place of its own');
  held.release();
  assert.equal((await other.end).out, 'late\n');
});

test('one waits while another runs where one job may run, and says so', async () => {
  const k = keys('run-line', { jobs_at_once: 1 });
  const places = createPlaces({ dir: path.join(k, 'this-mac'), every: 20 });
  const held = await places.take({ kind: 'test', most: () => 1 });
  const r = cut0(k, ['/bin/echo', 'mine']);
  await waitFor(() => /another heavy job runs on this Mac: the command waits for its turn/.test(r.err), { timeoutMs: 10000, everyMs: 50 });
  assert.equal(r.out, '');
  held.release();
  const end = await r.end;
  assert.deepEqual([end.code, end.out], [0, 'mine\n']);
  assert.match(end.err, /waited \d+ s/);
});

test('when `cut0 run` itself is killed, the command goes with it', async () => {
  const m = mark(3);
  const r = cut0(keys('run-killed'), ['/bin/sh', '-c', `/bin/sleep 5${m} & /bin/sleep 6${m}`]);
  await waitFor(() => alive(m) >= 2, { timeoutMs: 10000, everyMs: 50 });
  // Its watcher is up a moment after the command.
  await new Promise((go) => { setTimeout(go, 800); });
  r.child.kill('SIGKILL');
  await waitFor(() => alive(m) === 0, { timeoutMs: 10000, everyMs: 50 });
});

test('told to end, it ends with all it started, also a command that takes no notice', async () => {
  const m = mark(4);
  const r = cut0(keys('run-told'), ['/bin/sh', '-c', `trap "" TERM; /bin/sleep 5${m} & /bin/sleep 6${m}`]);
  await waitFor(() => alive(m) >= 2, { timeoutMs: 10000, everyMs: 50 });
  r.child.kill('SIGTERM');
  const end = await r.end;
  assert.equal(end.code, 137);
  assert.equal(alive(m), 0);
});

test('no program is paused while a job is stopped, so a watcher that is killed then leaves none behind', async () => {
  const m = mark(5);
  const w = createWatch({ every: 100 });
  await w.ready();
  const c = spawn('/bin/sh', ['-c', `n=0; while [ $n -lt 120 ]; do n=$((n+1)); /bin/sleep 2${m} & done; wait`], { stdio: 'ignore', detached: true });
  w.on('many', c.pid, { group: true });
  await waitFor(() => alive(`/bin/sleep 2${m}`) >= 120, { timeoutMs: 20000, everyMs: 100 });
  const watcher = watcherOf(process.pid);
  assert.ok(watcher);
  let over = false;
  const stopped = w.stop('many').then((r) => { over = true; return r; });
  let paused = 0;
  while (!over) {
    const now = table('pgid', 'stat').filter(([group, stat]) => group === String(c.pid) && stat.startsWith('T')).length;
    if (now && !paused) try { process.kill(watcher, 'SIGKILL'); } catch { /* ended */ }
    paused = Math.max(paused, now);
    await new Promise((go) => { setImmediate(go); });
  }
  await stopped;
  w.close();
  assert.equal(paused, 0);
  assert.equal(alive(m), 0);
});

test('a watcher that is told to end, as with a whole tree of programs, first ends what it watches', async () => {
  const m = mark(6);
  const r = cut0(keys('run-tree'), ['/bin/sh', '-c', `(/bin/sleep 5${m} &); /bin/sleep 6${m}`]);
  await waitFor(() => alive(`/bin/sleep 5${m}`) && alive(`/bin/sleep 6${m}`), { timeoutMs: 10000, everyMs: 50 });
  await new Promise((go) => { setTimeout(go, 800); });
  process.kill(watcherOf(r.child.pid), 'SIGTERM');
  r.child.kill('SIGKILL');
  await waitFor(() => alive(m) === 0, { timeoutMs: 10000, everyMs: 50 });
});

test('when the watcher is killed in the middle of a stop, another one goes on with it', async () => {
  const m = mark(7);
  // The command has ended; what it left takes no notice of being told to.
  const r = cut0(keys('run-again'), ['/bin/sh', '-c', `/bin/sh -c 'trap "" TERM; /bin/sleep 5${m} & /bin/sleep 6${m}' & while ! /usr/bin/pgrep -qf '^/bin/sleep 6${m}'; do /bin/sleep 0.05; done; exit 3`]);
  // cut0 itself, and the three that are left.
  await waitFor(() => alive(m) === 4, { timeoutMs: 10000, everyMs: 50 });
  await new Promise((go) => { setTimeout(go, 300); });
  process.kill(watcherOf(r.child.pid), 'SIGKILL');
  const end = await r.end;
  assert.equal(end.code, 3);
  assert.equal(alive(m), 0);
  assert.match(end.err, /3 programs it left running were stopped/);
});

test('a program that was paused goes on to end when the run does, and so does a paused command that is told to', async () => {
  const m = mark(8);
  const k = keys('run-paused');
  const said = path.join(k, 'said');
  const paused = `trap 'echo bye >> "${said}"; exit 0' TERM; kill -STOP $$; /bin/sleep 5${m}`;
  const isPaused = () => table('stat', 'args').filter((l) => l[0].startsWith('T') && l.join(' ').includes(m)).length;
  const left = cut0(k, ['/bin/sh', '-c', `/bin/sh -c '${paused.replaceAll("'", `'\\''`)}' & while ! /bin/ps -o stat= -p $! | /usr/bin/grep -q T; do /bin/sleep 0.05; done; exit 4`]);
  assert.equal((await left.end).code, 4);
  assert.equal(alive(m), 0);
  assert.equal(fs.readFileSync(said, 'utf8'), 'bye\n', 'it was let end by itself');
  const told = cut0(k, ['/bin/sh', '-c', paused]);
  await waitFor(() => isPaused() === 1, { timeoutMs: 10000, everyMs: 50 });
  told.child.kill('SIGTERM');
  assert.equal((await told.end).code, 0);
  assert.equal(fs.readFileSync(said, 'utf8'), 'bye\nbye\n');
});
