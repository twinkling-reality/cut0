// What a write to the database that failed leaves behind.
//
// SQLite can undo a whole transaction by itself when a write in it fails, as it does when the disk has
// no room. A ROLLBACK after that fails in its own right, and its words hide what was wrong.
import fs from 'node:fs';

// Undo the transaction a failed write was in, when there still is one.
export function undo(db) { if (db.isTransaction !== false) db.exec('ROLLBACK'); }

// The write-ahead log goes into the database and is cut to nothing. SQLite counts no change for it, although both
// files move: whoever looks at them (store.mjs, onlyOurs) asks here how often cut0 did it itself.
const emptied = new WeakMap();
export const timesEmptied = (db) => emptied.get(db) ?? 0;
export function emptyWal(db) {
  emptied.set(db, timesEmptied(db) + 1);
  return db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
}

// Whether something failed because the disk is full. It may work as it is once there is room again.
let filled = false;
export function diskFull(e) {
  const is = e?.code === 'ENOSPC' || ((e?.errcode ?? 0) & 0xff) === 13 || /database or disk is full/.test(e?.message ?? '');
  filled ||= is;
  return is;
}
// Whether the disk a folder is on has no room to open a database in: SQLite needs a little beside the file,
// and without it says no more than "disk I/O error", or that the file cannot be opened. A disk that takes no
// byte more still names some as free (1.9 MB on a small APFS disk), so full is under 32 MB.
export function noRoomAt(dir, free = (at) => { const s = fs.statfsSync(at); return s.bavail * s.bsize; }) {
  try { return free(dir) < 32 * 1024 * 1024; } catch { return false; }
}
// Whether a write failed for a full disk and there is still no room on the one this folder is on.
export const stillFull = (dir, free) => (filled &&= noRoomAt(dir, free));
const UNOPENED = new Set([10, 14]);
export const unopened = (e) => UNOPENED.has((e?.errcode ?? 0) & 0xff);
// Whether the database could not be used at this moment: held by another, no memory, stopped, a disk that
// fails or is full, a file that does not open. The same may work a moment later.
const JUST_NOW = new Set([5, 6, 7, 9, 10, 13, 14]);
export const notJustNow = (e) => JUST_NOW.has((e?.errcode ?? 0) & 0xff);
// Said to whoever sent what could not be written.
export const FULL_LINE = 'Not saved: the disk cut0 keeps its data on is full. Make room on it, then send this again.';

// Writes that can wait, for work that goes on by itself: room(write) does the write now, and with no
// room on the disk again and again until there is some, said once in the log. Undefined when cut0
// stops first. nap(ms) is the caller's own wait, which a stop cuts short.
export function waitsForRoom({ log = () => {}, stopping, nap, everyMs = 5000, what }) {
  let waits = false;
  return async function room(write) {
    for (;;) {
      try {
        const out = write();
        if (waits) log(`there is room on the disk again: ${what} go on`);
        waits = false;
        return out;
      } catch (e) {
        if (!diskFull(e)) throw e;
        if (!waits) log(`the disk is full: ${what} wait until there is room on it`);
        waits = true;
        if (stopping()) return undefined;
        await nap(everyMs);
        if (stopping()) return undefined;
      }
    }
  };
}
