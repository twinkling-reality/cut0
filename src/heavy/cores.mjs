// How busy the cores of this Mac are: the share of their time in use over the last few seconds, 0 to 1. The load
// average is no measure of that: it counts every thread that waits for a disk or another program too, and on a
// Mac with much open it stands far over the number of cores while half of them are free.
import os from 'node:os';

const LEAST_MS = 3000;
const MOST_MS = 15000;

const ticks = () => os.cpus().reduce((sum, { times: t }) => { const all = t.user + t.nice + t.sys + t.irq + t.idle; return { idle: sum.idle + t.idle, all: sum.all + all }; }, { idle: 0, all: 0 });

// A reading, asked for again and again: null until it knows a few seconds (LEAST_MS), then over at most the last
// MOST_MS. anew() reads from here on, as when something big has just ended: what was known holds until a few seconds are.
export function createCores({ read = ticks, clock = () => performance.now() } = {}) {
  let known = [];
  let last = null; // { at, is }: what was known as it was told to read from here on
  let share = null;
  function busy() {
    const now = { at: clock(), ...read() };
    known = known.filter((x) => now.at - x.at <= MOST_MS);
    const from = known.find((x) => now.at - x.at >= LEAST_MS);
    known.push(now);
    const all = from ? now.all - from.all : 0;
    share = all > 0 ? { at: now.at, is: 1 - (now.idle - from.idle) / all } : null;
    if (share) last = null;
    return share?.is ?? (last && now.at - last.at <= MOST_MS ? last.is : null);
  }
  return { busy, anew() { known = []; last = share ?? last; share = null; } };
}
