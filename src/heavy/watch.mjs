// cut0's side of the watcher (watch.js): starts it when the first program of a heavy job runs, ends
// it when none has run for a while, and starts it again if it ended by itself, also in the middle of
// stopping a job. Where it cannot run, a job is still held to its time, and is stopped by its own
// programs' ids and groups alone.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WATCHER = fileURLToPath(new URL('./watch.js', import.meta.url));
const STARTS = 3;

export function createWatch({ every = 1000, onLook = () => {}, log = () => {}, idleMs = 30000, command = ['/usr/bin/osascript', '-l', 'JavaScript', WATCHER, String(every)] } = {}) {
  let helper = null;
  let starts = 0;
  let idle = null;
  // name -> Map of pid -> { group, gone }, the programs of a job that run as far as cut0 knows. One that
  // led a group stays when it is gone: others may still be in it.
  const jobs = new Map();
  const stops = new Map(); // name -> { done, end, pids, grace, asked }
  const first = new Set(); // who waits for its first look

  const tell = (o) => { try { helper?.stdin.write(`${JSON.stringify(o)}\n`); } catch { /* it ended: see close */ } };
  const tellOf = (job, pids) => { for (const [on, { group, gone }] of pids) tell(gone ? { in: on, job } : { on, job, ...(group ? { group } : {}) }); };
  const alone = (pids) => {
    let found = 0;
    for (const [pid, { group }] of pids) try { process.kill(group ? -pid : pid, 'SIGKILL'); found++; } catch { /* ended */ }
    return { found, left: 0 };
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
      for (const [job, s] of [...stops]) if (starts >= STARTS || s.asked >= STARTS) { stops.delete(job); s.done(alone(s.pids)); }
      if (!jobs.size && !stops.size) return;
      if (starts >= STARTS) { log('heavy work: the watcher does not run on this Mac, so memory and programs are not held to a limit, only time'); return; }
      start();
    };
    child.on('error', ended);
    child.on('close', ended);
    awaited();
    for (const [job, pids] of jobs) tellOf(job, pids);
    for (const [job, s] of stops) { tellOf(job, s.pids); ask(job, s); }
  }
  function ask(job, s) { s.asked++; tell({ stop: job, grace: s.grace }); }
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
      if (!jobs.has(job)) jobs.set(job, new Map());
      jobs.get(job).set(pid, { group });
      if (helper) tellOf(job, new Map([[pid, { group }]])); else start();
    },
    off(job, pid) {
      const pids = jobs.get(job) ?? stops.get(job)?.pids;
      const how = pids?.get(pid);
      if (!how || how.gone) return;
      if (how.group) how.gone = true; else pids.delete(pid);
      tell({ off: pid, job });
    },
    end(job) { if (jobs.delete(job)) tell({ end: job }); rest(); },
    // Stops all of a job: resolves to { found, left } once nothing of it runs.
    stop(job, grace = 0) {
      const pids = jobs.get(job);
      jobs.delete(job);
      // Being stopped already: it is over for both when it is over.
      if (stops.has(job)) return stops.get(job).end;
      // Nothing was ever started, or it was stopped before.
      if (!pids) return Promise.resolve({ found: 0, left: 0 });
      if (!helper) return Promise.resolve(alone(pids));
      const s = { pids, grace, asked: 0 };
      s.end = new Promise((done) => { s.done = (r) => { done(r); rest(); }; });
      stops.set(job, s);
      awaited();
      ask(job, s);
      return s.end;
    },
    running: () => !!helper,
    close,
  };
}
