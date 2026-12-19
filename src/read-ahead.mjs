// A database read once from end to end in large pieces, before all of it is looked through.
//
// SQLite asks for 4 KB at a time and waits for each. What the system has not in memory, as after the Mac
// was started again, takes far longer that way than the reading itself: one look through a log of 900 MB
// took 7 to 18 seconds, and about one after this.
//
// Only for a file that nothing in this process has open: the system gives up every lock a process has on
// a file as soon as the process closes it once, those of SQLite too.
import fs from 'node:fs';

const PIECE = 8 * 2 ** 20;
// A smaller one is soon read either way.
const FROM = 64 * 2 ** 20;

// How many bytes it read, of the database and of what stands beside it.
export function readAhead(file, { from = FROM, piece = PIECE } = {}) {
  let read = 0;
  for (const f of [file, `${file}-wal`]) {
    let fd = null;
    try {
      if (fs.statSync(f).size < from) continue;
      fd = fs.openSync(f, 'r');
      const buf = Buffer.allocUnsafe(piece);
      for (let n; (n = fs.readSync(fd, buf, 0, piece, null)) > 0;) read += n;
    } catch { /* whoever opens it says what is wrong with it */ } finally { if (fd !== null) fs.closeSync(fd); }
  }
  return read;
}
