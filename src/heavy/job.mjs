// The heavy job that the code running now belongs to: a context that follows it across awaits, so
// every program it starts is watched as part of it. Kept apart from the gate (gate.mjs) because
// media.mjs names its programs here and the gate needs media.mjs.
import { AsyncLocalStorage } from 'node:async_hooks';

const context = new AsyncLocalStorage();
export const jobNow = () => context.getStore() ?? null;
export const inJob = (job, fn) => context.run(job, fn);
// A job that works through many clips or pieces has ended one of them: the time a job may take counts
// from here again, since it is meant for one, not for however many there are.
export const partDone = () => context.getStore()?.partDone();

// Hears of every program that is started outside all jobs. For the tests, which tell by it whether work goes
// past the gate (test/heavy-net.mjs); cut0 itself asks nobody.
let stray = null;
export const hearStray = (fn) => { stray = fn; };
// A program belongs to the job that started it, or that it works for now. Gives back what takes it
// out again: for a worker that stays for the next job, and must not count for the one that is over.
// group: the program leads a process group of its own, so whatever is in that group is the job's too.
export function adopt(child, job = jobNow(), { group = false } = {}) {
  if (!job) stray?.(child);
  if (!job || !Number.isInteger(child?.pid)) return () => {};
  const { pid } = child;
  // Its number may be another program's a moment after it ends.
  const leave = () => { child.removeListener?.('exit', leave); job.leave(pid); };
  job.adopt(pid, { group });
  child.once?.('exit', leave);
  return leave;
}

// A job was stopped because it went over a limit of This Mac. why: memory, time, processes, or mac
// (the Mac as a whole ran short and this was the biggest job). limit: what it may take, in the unit
// of the setting (GB, minutes, programs). took: what it took when it was stopped.
export class OverLimit extends Error {
  constructor({ why, limit, took }) {
    super(said({ why, limit, took }));
    this.name = 'OverLimit';
    this.over = { why, limit, took };
  }
}

// For a step that says itself why it was stopped, where the person asked for it: what stopped the job
// it runs in, or null. Once asked, the job's own end is what the step gives.
export function stoppedAt() {
  const job = jobNow();
  if (!job?.over) return null;
  job.answered = true;
  return new OverLimit(job.over);
}

// The limits the owner can change, by their names in Settings, This Mac. How many programs a job may run
// is no setting.
export const SET_IN = Object.freeze({ memory: 'Memory per Job', time: 'Time per Job' });
// What a person reads of a job that was stopped: the reason, and where its limit is changed if it can be.
export const plainly = (e) => (e?.over ? `Stopped: ${e.message}.${SET_IN[e.over.why] ? ' Change it in Settings, This Mac.' : ''}` : null);

const gb = (n) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);
// The plain reason, as one sentence without a dot. It names no file.
export function said({ why, limit, took }) {
  if (why === 'memory') return `it took ${gb(took)} GB of memory and a job may take ${gb(limit)} GB`;
  if (why === 'time') return `it ran for ${limit} ${limit === 1 ? 'minute' : 'minutes'} and a job may run no longer`;
  if (why === 'turn') return 'it made room for work somebody waits for, and is done again later';
  if (why === 'processes') return `it ran ${took} programs at once and a job may run ${limit}`;
  return 'this Mac was running out of memory';
}
