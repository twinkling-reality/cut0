// What cut0 keeps in memory of each film (newest.mjs), so that a film is read through once and then only what is
// new in it, grows with every film that is opened: some 400 MB for one of two thousand clips. Node ends a
// program whose memory is full, and cut0 runs for weeks. So once half of what this program may have is still in use
// after its memory was tidied, all that is kept is let go, and the film that is asked for next is read through
// again, from what is put down of it (kept-over.mjs). One film that is that large by itself is let go only when the memory is nearly full, and once
// in ten minutes.
import v8 from 'node:v8';
import { PerformanceObserver, constants } from 'node:perf_hooks';
import { filmsKept, forgetAll } from './newest.mjs';

const HALF = 0.5;
// What is read before anybody asks takes no more than this.
const AHEAD = 0.33;
const MOST = 0.75;
const AGAIN_MS = 600000;
const MB = (n) => Math.round(n / 2 ** 20);

const inUse = () => { const { used_heap_size: used, heap_size_limit: most } = v8.getHeapStatistics(); return { used, most }; };
export const roomAhead = () => { const { used, most } = inUse(); return used < most * AHEAD; };

export function keepRoom(db, { log = () => {} } = {}) {
  let last = -Infinity;
  const look = () => {
    const { used, most } = inUse(); const now = performance.now();
    if (used < most * HALF || (filmsKept(db) < 2 && (used < most * MOST || now - last < AGAIN_MS))) return;
    last = now;
    forgetAll(db, { room: true });
    log(`what was kept in memory of the films is let go, to be read again: ${MB(used)} of ${MB(most)} MB were in use`);
  };
  const tidied = new PerformanceObserver((list) => { if (list.getEntries().some((e) => e.detail?.kind === constants.NODE_PERFORMANCE_GC_MAJOR)) look(); });
  tidied.observe({ entryTypes: ['gc'] });
  return () => tidied.disconnect();
}
