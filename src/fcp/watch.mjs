// Reading a library again after each finished automatic backup. A watch names a project and the
// backups to read (the backups folder and a library's folder name in it, both optional: the same
// picker as one import). Each tick compares the newest finished backup with the one seen last; a
// new one queues an fcp-read job, which the light loop runs at background QoS, and which writes
// the steps since the read before. Watches are kept in the data folder (mode 600), and only their
// ids go in the jobs table. After an older backup was put in the place of the database, the reads
// since are not in it (../read-marks.mjs), so the newest backup of each library is read again.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { listBackups, DEFAULT_ROOT } from './backups.mjs';
import { Refusal } from '../refusal.mjs';
import { writeFileAtomic } from '../io-safe.mjs';
import { marksOf, signed, whole } from '../read-marks.mjs';

const FILE = 'fcp-watch.json';
export const WATCH_EVERY_MS = 2 * 60 * 1000;
export const MAX_WATCHES = 32;

export function readWatches(dataDir) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(dataDir, FILE), 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
export const watchOf = (dataDir, id) => readWatches(dataDir).find((w) => w.id === id) ?? null;

// What a watch shows: no library name and no folder, only whether one was given.
const shown = (w) => ({
  id: w.id, project: w.project, library_named: !!w.library, root_given: !!w.root,
  since: w.since, seen_at: w.seen_at ?? null, last_job: w.last_job ?? null,
});

export function createFcpWatch({ store, dataDir, ingest, log = () => {}, everyMs = WATCH_EVERY_MS, list = listBackups, maxWatches = MAX_WATCHES }) {
  let timer = null;
  const marks = marksOf(store.db, 'fcp-watch');
  let fits = false;
  const write = (all) => marks.write((mark) => writeFileAtomic(path.join(dataDir, FILE), JSON.stringify(all.map((w) => signed({ ...w, mark })), null, 1), { mode: 0o600, fsync: false }));
  function watches() {
    const all = readWatches(dataDir);
    if (!fits && all.some((w) => !whole(w) || !marks.fits(w.mark))) {
      for (const w of all) delete w.seen;
      write(all);
    }
    fits = true;
    return all;
  }
  const newestKey = (w) => {
    const b = list(w.root ?? DEFAULT_ROOT, w.library ?? null).find((x) => x.finished);
    return b ? `${b.bundle}:${b.inode}:${b.lastWriteMs}` : null;
  };
  const update = (id, change) => {
    const all = watches();
    const w = all.find((x) => x.id === id);
    if (w) Object.assign(w, change);
    write(all);
  };

  // Queue a read for each watch whose newest finished backup is one it has not seen. Returns the job ids.
  function tick() {
    const queued = [];
    for (const w of watches()) {
      let key;
      try { key = newestKey(w); } catch (e) {
        log(`fcp watch ${w.id}: the backups could not be listed (${e.code ?? 'error'})`);
        continue;
      }
      if (!key || key === w.seen) continue;
      const job = store.enqueueJob({ project: w.project, ref: `fcp-watch:${w.id}`, kind: 'fcp-read', data: { watch: w.id } });
      update(w.id, { seen: key, seen_at: new Date().toISOString(), last_job: job.id });
      queued.push(job.id);
    }
    if (queued.length) ingest?.kick();
    return queued;
  }

  return {
    list: () => readWatches(dataDir).map(shown),
    // Turn a watch on (or off with on: false). One watch per project and backups source.
    set({ project, library = null, root = null, on = true }) {
      const id = crypto.createHash('sha256').update([project, library ?? '', root ?? ''].join('\u0000')).digest('hex').slice(0, 12);
      const current = watches();
      const rest = current.filter((w) => w.id !== id);
      if (on && rest.length >= maxWatches) {
        throw new Refusal({ field: 'watch', fix: `at most ${maxWatches} library watches may be active at once; turn off an unused watch with on: false first.` }, 422);
      }
      const w = { id, project, library, root, since: new Date().toISOString() };
      write(on ? [...rest, w] : rest);
      return on ? shown(w) : { id, project, off: true };
    },
    tick,
    start() {
      if (timer) return;
      timer = setInterval(() => { try { tick(); } catch (e) { log(`fcp watch: ${e.message}`); } }, everyMs);
      timer.unref();
    },
    stop() { clearInterval(timer); timer = null; },
  };
}
