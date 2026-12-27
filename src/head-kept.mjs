// A second copy of the log head beside the first (head.before.json in the key folder), for a Mac that
// loses its power or crashes.
//
// head.json is written with every event, and waiting for the disk each time would make every event slow. So a
// crash can leave it with nothing in it, although the log beside it is whole: SQLite does wait. The
// copy is written after it, at most once in EVERY_MS, and the disk is waited for off the thread that answers.
// A start that finds head.json empty takes the copy, checks the log against it as against any head, and says
// so. What it cannot tell then is whether events between the two were cut off. A head that is
// missing or that says something else is not mended: no crash does that.
import fs from 'node:fs';
import path from 'node:path';
import { openRegularNoFollow, writeFileAtomic } from './io-safe.mjs';
import { readHeadFile } from './store-chain.mjs';

export const HEAD_BEFORE_FILE = 'head.before.json';
const EVERY_MS = 10000;
const text = (h) => `${JSON.stringify({ id: h.id, hash: h.hash })}\n`;

// moved(head): the head is this one now. stop(): the copy is written once more, and no more after it.
export function keepHeadBefore(dir, { everyMs = EVERY_MS, log = () => {} } = {}) {
  const file = path.join(dir, HEAD_BEFORE_FILE);
  let head = null;
  let timer = null;
  let writing = null;
  let told = false;
  const failed = (e) => { if (!told) { told = true; log(`the second copy of the log head could not be written: ${e.message}`); } };
  const write = async () => {
    const now = head;
    head = null;
    const tmp = `${file}.tmp`;
    try {
      await fs.promises.rm(tmp, { force: true });
      const f = await fs.promises.open(tmp, 'wx', 0o600);
      try { await f.writeFile(text(now)); await f.sync(); } finally { await f.close(); }
      await fs.promises.rename(tmp, file);
    } catch (e) { failed(e); }
  };
  const soon = () => {
    if (timer || writing || !head) return;
    timer = setTimeout(() => { timer = null; writing = write().finally(() => { writing = null; soon(); }); }, everyMs);
    timer.unref();
  };
  return {
    moved(h) { head = h; soon(); },
    async stop() {
      clearTimeout(timer);
      timer = null;
      const h = head;
      head = null;
      await writing;
      if (h) try { writeFileAtomic(file, text(h), { mode: 0o600, fsync: true }); } catch (e) { failed(e); }
    },
  };
}

// The copy, when the head is there with nothing in it; else null.
function headToMend(dir, name) {
  const file = path.join(dir, name);
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > 4096) return null;
    if (st.size && openRegularNoFollow(file, { buffer: true, maxBytes: 4096 }).some((b) => b !== 0)) return null;
  } catch { return null; }
  return readHeadFile(path.join(dir, HEAD_BEFORE_FILE));
}
// The head the next start goes by, or null.
export const nextHead = (dir, name = 'head.json') => readHeadFile(path.join(dir, name)) ?? headToMend(dir, name);

// Before a start looks at the head: one that is there with nothing in it is written again from the copy. Returns
// the line that says so, or null.
export function mendHead(dir, name = 'head.json') {
  const before = headToMend(dir, name);
  if (!before) return null;
  const file = path.join(dir, name);
  writeFileAtomic(file, text(before), { mode: 0o600, fsync: true });
  return `${file} had nothing in it, as after a crash or a power cut: the log is checked against the head flushed to the disk before it, event ${before.id}. Whether events after that one were cut off cannot be told.`;
}
