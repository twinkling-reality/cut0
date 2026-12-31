// The gate that all heavy work on this Mac goes through: cut0's own (reading footage, previews, the
// exports and finished films, speech and picture tools) and what agents run with `cut0 run`.
//
// - Nothing new starts while the Mac has less free memory than the owner keeps, or while macOS
//   itself warns of it.
// - Only so many jobs run at once. The places are files (places.mjs), so cut0 and `cut0 run` share them.
// - A job is stopped, with every program it started, when it takes more memory or time than a job
//   may, or starts more programs at once than one may. When the Mac as a whole runs short all the
//   same, the biggest job is stopped.
//
// - Who waits is served in turn (places.mjs): a chat with many commands does not go before another's first, the film the owner gave the
//   first place goes ahead, and cut0's own background work goes last. That steps back too: where somebody waited two seconds
//   and every place is taken, the youngest job of it is stopped, and done again later.
//
// A job takes one place, however much it does inside: work that asks from within a job goes on.
import os from 'node:os';
import { run, jobSignalNow, withJobSignal } from '../media.mjs';
import { Refusal } from '../refusal.mjs';
import { inJob, jobNow, plainly, OverLimit } from './job.mjs';
import { createPlaces } from './places.mjs';
import { createWatch } from './watch.mjs';
import { MOST_PROGRAMS } from './limits.mjs';

const GB = 1024 ** 3;
const TICK_MS = 1000;
const PRESSED_MS = 2000;
// How long the programs of a job get to end by themselves. None where they start others without end.
const GRACE_MS = { memory: 500, mac: 500, time: 3000, turn: 1000, processes: 0 };
// Only a job of some size is stopped for the Mac's sake: a small one frees nothing.
const WORTH_BYTES = GB;

// How much of the Mac's memory is still available, in percent, and the kernel's own level (1 normal,
// 2 warning, 4 critical). Null for what cannot be read.
export async function readMemory() {
  try {
    const { stdout } = await run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level', 'kern.memorystatus_vm_pressure_level'], { timeoutMs: 5000, signal: new AbortController().signal });
    const [level, pressure] = stdout.trim().split('\n').map((s) => (/^\d+$/.test(s.trim()) ? Number(s) : null));
    return { level: level ?? null, pressure: pressure ?? null };
  } catch { return { level: null, pressure: null }; }
}

export function createGate({
  dir, limits, memory = readMemory, totalGb = os.totalmem() / GB, most = MOST_PROGRAMS, every = 250, lookMs = 1000, readMs = 250,
  who = 'cut0', first: firstFilm = () => null, pressedMs = PRESSED_MS,
  log = () => {}, places = createPlaces({ dir, every, first: firstFilm }), makeWatch = createWatch, clock = () => performance.now(), tickMs = TICK_MS,
}) {
  const running = new Map();
  let count = 0;
  let closed = false;

  // ---------- may something new start? ----------

  let reading = null;
  let readAt = -Infinity;
  const read = () => {
    if (!reading || clock() - readAt >= readMs) { readAt = clock(); reading = memory().catch(() => null); }
    return reading;
  };
  const freeGb = (m) => (m && m.level !== null && m.level !== undefined ? (m.level / 100) * totalGb : null);
  // 'memory' while the Mac is too short of it for anything new, else null. small: of work that takes next to none, as reading
  // the head of a file, which goes on until the Mac runs out (as look() has it, that stops a job then).
  async function short({ small = false } = {}) {
    const m = await read();
    if (closed) return null;
    if (m && m.pressure !== null && m.pressure >= (small ? 4 : 2)) return 'memory';
    const free = freeGb(m);
    return free !== null && free < limits().free_memory_gb / (small ? 2 : 1) ? 'memory' : null;
  }

  // ---------- what runs ----------

  async function stop(job, over, grace = GRACE_MS[over.why] ?? 0) {
    if (job.over || job.ended) return;
    job.over = over;
    log(`heavy work: a job was stopped (${job.kind}): ${new OverLimit(over).message}`);
    job.abort.abort();
    job.stopped = watch.stop(job.id, grace);
    const r = await job.stopped;
    if (r.left) log(`heavy work: ${r.left} programs of it would not end`);
  }
  let shortLooks = 0;
  function look({ level, pressure, jobs }) {
    // A last look told after the end: the log the limits are read from is closed by then.
    if (closed) return;
    for (const [id, [bytes, programs]] of Object.entries(jobs)) {
      const job = running.get(id);
      if (!job) continue;
      job.bytes = bytes;
      job.peak = Math.max(job.peak, bytes);
      job.programs = programs;
      if (bytes > job.limits.job_memory_gb * GB) stop(job, { why: 'memory', limit: job.limits.job_memory_gb, took: bytes / GB });
      else if (programs > most) stop(job, { why: 'processes', limit: most, took: programs });
    }
    // The Mac as a whole: under half of what is kept free, or at the kernel's last level. Sizes are
    // told at the first such look and compared at the next, across every process that runs jobs.
    const free = freeGb({ level });
    if (!((pressure ?? 1) >= 4 || (free !== null && free < limits().free_memory_gb / 2))) { shortLooks = 0; return; }
    shortLooks++;
    const mine = [...running.values()].filter((j) => !j.over).sort((a, b) => b.bytes - a.bytes);
    for (const j of mine) if (j.place) places.size(j.place.name, j.bytes);
    const big = mine[0];
    // One at a time, then a few looks for the memory to come back.
    if (shortLooks % 4 === 2 && big && big.bytes >= WORTH_BYTES && big.bytes >= places.biggest()) stop(big, { why: 'mac', limit: null, took: big.bytes / GB });
  }
  const watch = makeWatch({ every: lookMs, onLook: look, log });

  // Background work steps back for whoever waits: the youngest of it, which loses least, one at a time.
  let looksBack = null;
  function stepBack() {
    const back = [...running.values()].filter((j) => j.yields && j.place);
    if (!back.length) { clearInterval(looksBack); looksBack = null; return; }
    if (!back.some((j) => j.over) && places.pressed({ most: () => limits().jobs_at_once, ms: pressedMs })) stop(back.at(-1), { why: 'turn', limit: null, took: 0 });
  }

  async function perform({ kind, place, yields = false }, fn) {
    const id = `${process.pid}-${++count}`;
    const abort = new AbortController();
    const job = {
      id, kind, place, yields: yields && !!place, abort, limits: { ...limits() }, over: null, stopped: null, answered: false, ended: false, ran: 0, bytes: 0, peak: 0, programs: 0,
      // A job that was stopped starts nothing more, whatever the step that runs makes of it.
      adopt(pid, how) {
        if (job.over) try { process.kill(pid, 'SIGKILL'); } catch { /* ended */ }
        else if (!job.ended) watch.on(id, pid, how);
      },
      partDone() { job.ran = 0; },
      leave(pid) { watch.off(id, pid); },
    };
    running.set(id, job);
    if (job.yields && !looksBack) { looksBack = setInterval(stepBack, Math.min(tickMs, pressedMs)); looksBack.unref?.(); }
    const outer = jobSignalNow();
    // Time while the Mac slept is not the job's: a late tick counts as a few.
    let last = clock();
    const tick = setInterval(() => {
      const t = clock();
      job.ran += Math.min(t - last, tickMs * 5);
      last = t;
      if (job.ran > job.limits.job_minutes * 60000) stop(job, { why: 'time', limit: job.limits.job_minutes, took: Math.round(job.ran / 60000) });
    }, tickMs);
    tick.unref?.();
    try {
      let out;
      try { out = await inJob(job, () => withJobSignal(outer ? AbortSignal.any([outer, abort.signal]) : abort.signal, fn)); } catch (e) {
        if (!job.over || outer?.aborted) throw e;
      }
      // Whatever a step made of being stopped, the job was not done, unless it says so itself.
      if (job.over) await job.stopped;
      if (job.over && !job.answered) throw new OverLimit(job.over);
      return out;
    } finally {
      job.ended = true;
      clearInterval(tick);
      running.delete(id);
      if (!job.over) watch.end(id);
    }
  }

  // ---------- asking ----------

  // A turn for one heavy job: waits until it may start. kind: the plain word for the work.
  // first: the owner waits for it, so it goes to the head of the line. now: the owner asked for it
  // this moment, so it waits for memory but for no place. place false: work too small to fill a
  // place, held to the same limits. small: it takes next to no memory (short). spare: it waits for nothing, and gets null
  // where it cannot start now or would take the last place that is free. back: cut0's own work that nobody waits for: it goes last.
  // yields: it may be stopped for somebody who waits, and is asked for again then. party, film: whose work it is, where it is not this
  // program's own, and of which film. Gives { run(fn, { yields }), release() }.
  async function ask({ kind = 'work', first = false, back = false, yields = false, party = who, film = null, now = false, place = true, small = false, spare = false, signal, onWait = () => {} } = {}) {
    let held = null; const why = () => short({ small });
    if (spare) {
      if (place) held = await places.spare({ kind, who: party, film, most: () => limits().jobs_at_once, why });
      if (place ? !held : await why()) return null;
    } else if (place && !now) held = await places.take({ kind, first, back, who: party, film, most: () => limits().jobs_at_once, why, signal, onWait });
    else {
      for (let said = null, is = await why(); is; is = await why()) {
        if (is !== said) { said = is; onWait(is); }
        await places.nap(signal);
        if (signal?.aborted) throw Object.assign(new Error('the wait was stopped'), { name: 'AbortError' });
      }
      if (now) held = places.now(kind, { who: party, film });
    }
    return { name: held?.name ?? null, run: (fn, o = {}) => perform({ kind, place: held, yields: o.yields ?? yields }, fn), release: () => held?.release() };
  }

  return {
    dir,
    limits,
    ask,
    short,
    places,
    // One heavy job from its wait to its end. From within a job, the work goes on as part of it.
    async run(opts, fn) {
      if (jobNow()) return fn();
      const turn = await ask(opts);
      try { return await turn.run(fn); } finally { turn.release(); }
    },
    // Small work that somebody waits for in one answer, as a picture or a timeline: it fills no place,
    // and is refused in plain words where it would wait long or is stopped.
    async answer({ kind, waitMs = 10000 }, fn) {
      if (jobNow()) return fn();
      let turn;
      try { turn = await ask({ kind, place: false, signal: AbortSignal.timeout(waitMs) }); } catch (e) {
        if (e?.name !== 'AbortError') throw e;
        throw new Refusal({ field: 'mac', fix: 'this Mac is short of memory, so cut0 starts nothing new: try again in a moment.' }, 503);
      }
      try { return await turn.run(fn); } catch (e) {
        if (!e?.over) throw e;
        throw new Refusal({ field: 'mac', fix: plainly(e) }, 409);
      }
    },
    running: () => [...running.values()],
    ready: () => watch.ready(),
    stop,
    // Stops what is left of a job that has done its work: { found, left }.
    rest: (job) => watch.stop(job.id, GRACE_MS.time),
    close() {
      if (closed) return;
      closed = true;
      clearInterval(looksBack);
      watch.close();
    },
  };
}

// No gate: for a part of cut0 used without one (a test of that part alone).
export const openGate = {
  dir: null,
  ask: async () => ({ name: null, run: (fn) => fn(), release() {} }),
  run: async (opts, fn) => fn(),
  answer: async (opts, fn) => fn(),
  short: async () => null,
  running: () => [],
  close() {},
};
