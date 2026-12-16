// Following one file as it grows, read only: the complete lines after an offset. A line still being
// written (no newline yet) is left for the next read. A file replaced by another (a new inode) or cut
// shorter than the offset is read again from the start; whoever reads the lines skips what it has
// seen. A line longer than lineMax is skipped whole.
import fs from 'node:fs';

export const READ_MAX = 4 * 1024 * 1024;
export const LINE_MAX = 8 * 1024 * 1024;

// state: { ino, dev, offset, skipping } from the read before, or {} for a new file. Returns
// { state, lines, bytes, restarted, skipped, gone }.
export function readNew(file, state = {}, { maxBytes = READ_MAX, lineMax = LINE_MAX } = {}) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch {
    return { state, lines: [], bytes: 0, gone: true };
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { state, lines: [], bytes: 0, gone: true };
    let offset = Number.isInteger(state.offset) && state.offset >= 0 ? state.offset : 0;
    let skipping = state.skipping === true;
    let restarted = false;
    if ((state.ino !== undefined && (state.ino !== st.ino || state.dev !== st.dev)) || st.size < offset) {
      offset = 0;
      skipping = false;
      restarted = true;
    }
    const next = (o, extra = {}) => ({ ino: st.ino, dev: st.dev, offset: o, size: st.size, mtimeMs: st.mtimeMs, skipping, ...extra });
    if (st.size === offset) return { state: next(offset), lines: [], bytes: 0, restarted };
    const lines = [];
    let skipped = 0;
    let read = 0;
    let want = Math.min(maxBytes, st.size - offset);
    for (;;) {
      const buf = Buffer.allocUnsafe(want);
      const n = fs.readSync(fd, buf, 0, want, offset);
      read += n;
      const chunk = buf.subarray(0, n);
      let start = 0;
      for (;;) {
        const nl = chunk.indexOf(10, start);
        if (nl < 0) break;
        if (skipping) skipping = false;
        else {
          const line = chunk.subarray(start, nl).toString('utf8').replace(/\r$/, '');
          if (line.trim()) lines.push(line);
        }
        start = nl + 1;
      }
      if (start > 0 || n === 0) { offset += start; break; }
      // No newline in what was read: one line longer than the read.
      if (skipping) { offset += n; break; }
      if (offset + n >= st.size) break; // still being written: wait for its end
      if (want >= lineMax) {
        // Too long to keep: skip to its end, across reads if need be.
        skipping = true;
        skipped++;
        offset += n;
        break;
      }
      want = Math.min(lineMax, want * 2, st.size - offset);
    }
    return { state: next(offset), lines, bytes: read, restarted, skipped };
  } catch {
    return { state, lines: [], bytes: 0, gone: true };
  } finally {
    fs.closeSync(fd);
  }
}
