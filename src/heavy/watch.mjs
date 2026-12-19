// cut0's side of the watcher (watch.js): starts it when the first program of a heavy job runs, ends
// it when none has run for a while, and starts it again if it ended by itself. Where it cannot run,
// a job is still held to its time, and is stopped by its own programs' ids alone.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WATCHER = fileURLToPath(new URL('./watch.js', import.meta.url));
const STARTS = 3;

export function createWatch({ every = 1000, onLook = () => {}, log = () => {}, idleMs = 30000, command = ['/usr/bin/osascript', '-l', 'JavaScript', WATCHER, String(every)] } = {}) {
  let helper = null;
  let starts = 0;
  let idle = null;
  const jobs = new Map(); // name -> Map of pid -> { group }, the programs of a job that run as far as cut0 knows
  const stops = new Map(); // name -> { done, pids }
  const first = new Set(); // who waits for its first look

  const tell = (o) => { try { helper?.stdin.write(`${JSON.stringify(o)}\n`); } catch { /* it ended: see close */ } };
  const alone = (name, pids) => {
    for (const p of pids.keys()) try { process.kill(p, 'SIGKILL'); } catch { /* ended */ }
    return { stopped: name, found: pids.size, left: 0 };
  };
  const looking = () => { for (const go of [...first]) go(); };
  function heard(line) {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.stopped) { const s = stops.get(m.stopped); stops.delete(m.stopped); s?.done({ found: m.found, left: m.left }); } else if (m.jobs) { starts = 0; looking(); onLook(m); }
  }
  function start() {
    if (helper || starts >= STARTS) return;
    starts++;
    const child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', 'ignore'], detached: true });
    helper = child;
    let text = '';
    child.stdout.on('data', (d) => { text += d; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n')) { const l = text.slice(0, i); text = text.slice(i + 1); heard(l); } });
    child.stdin.on('error', () => {});
    child.stdout.on('error', () => {});
    let over = false;
    const ended = () => {
      if (over) return;
      over = true;
      if (helper === child) helper = null;
      looking();
      for (const [name, s] of [...stops]) { stops.delete(name); s.done(alone(name, s.pids)); }
      if (!jobs.size) return;
      if (starts >= STARTS) { log('heavy work: the watcher does not run on this Mac, so memory and programs are not held to a limit, only time'); return; }
      start();
    };
    child.on('error', ended);
    child.on('close', ended);
    awaited();
    for (const [job, pids] of jobs) for (const [on, how] of pids) tell({ on, job, ...how });
  }
  // Nothing waits for the watcher, so a cut0 that is done may end, except for the answer to a stop.
  function awaited() {
    const how = stops.size ? 'ref' : 'unref';
    for (const h of [helper, helper?.stdin, helper?.stdout]) h?.[how]?.();
  }
  function rest() {
    awaited();
    clearTimeout(idle);
    idle = jobs.size || stops.size || !helper ? null : setTimeout(() => { if (!jobs.size && !stops.size) close(); }, idleMs);
    idle?.unref?.();
  }
  function close() {
    clearTimeout(idle);
    const child = helper;
    helper = null;
    try { child?.stdin.end(); } catch { /* ended */ }
  }

  return {
    // Looks already, before the first program is started: for one that may start hundreds in the moment
    // the watcher takes to begin. Waits no longer than ms.
    ready(ms = 2000) {
      start();
      if (!helper) return Promise.resolve();
      return new Promise((resolve) => {
        const go = () => { clearTimeout(late); first.delete(go); rest(); resolve(); };
        const late = setTimeout(go, ms);
        first.add(go);
      });
    },
    on(job, pid, { group = false } = {}) {
      clearTimeout(idle);
      const how = group ? { group } : {};
      if (!jobs.has(job)) jobs.set(job, new Map());
      jobs.get(job).set(pid, how);
      if (helper) tell({ on: pid, job, ...how }); else start();
    },
    off(job, pid) { if (jobs.get(job)?.delete(pid)) tell({ off: pid, job }); },
    end(job) { if (jobs.delete(job)) tell({ end: job }); rest(); },
    // Stops all of a job: resolves to { found, left } once nothing of it runs.
    stop(job, grace = 0) {
      const pids = jobs.get(job);
      jobs.delete(job);
      // Nothing was ever started, or it was stopped already.
      if (!pids) return Promise.resolve({ found: 0, left: 0 });
      if (!helper) return Promise.resolve(alone(job, pids));
      return new Promise((done) => { stops.set(job, { done: (r) => { done(r); rest(); }, pids }); awaited(); tell({ stop: job, grace }); });
    },
    running: () => !!helper,
    close,
  };
}
