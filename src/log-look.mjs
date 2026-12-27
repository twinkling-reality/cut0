// A look at a data folder's log from outside, for cut0 doctor and cut0 service: how far it goes, or
// the true reason it cannot be read this minute. Nothing is changed, and nothing is called damaged
// that another program may only be holding, starting on or keeping shut: SQLite itself must have said
// so every time it was asked for DAMAGED_MS.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PACKED, lookThrough } from './packed.mjs';
import { ZERO } from './store-schema.mjs';

export const BUSY_MS = 3000;
export const DAMAGED_MS = 1000;
// SQLite's result codes: busy and locked; a file that is damaged or no database.
const BUSY = new Set([5, 6]);
const DAMAGED = new Set([11, 26]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const size = async (file) => { try { const st = await fsp.stat(file); return st.isFile() ? st.size : null; } catch { return null; } };

// The database open to look, changing nothing. With both of SQLite's side files there (a cut0 has it
// open, or was killed) the newest events may be in cut0.db-wal, so it is opened read-only; otherwise as
// an immutable file, which makes no side file and leaves out what waits in cut0.db-wal.
export async function openToLook(file) {
  const { DatabaseSync } = await import('node:sqlite');
  const [wal, shm] = [await size(`${file}-wal`), await size(`${file}-shm`)];
  let location = file;
  if (wal === null || shm === null) {
    location = pathToFileURL(file);
    location.searchParams.set('immutable', '1');
  }
  return new DatabaseSync(location, { readOnly: true });
}

// How far the events each follow the one before, by their numbers and by the hash each names, which
// needs no key: { broken, seen, log } with the first that does not, or null, the last one looked at, and
// the hash of the first. What an event says is not checked here. A very long log is looked at for budgetMs.
export async function linkBreak(file, { budgetMs = 2000 } = {}) {
  // A packed backup was looked at so before it was packed: here it is read, as far as it comes in that time.
  if (PACKED.test(file)) { const l = await lookThrough(file, { budgetMs }); return { broken: l.whole ? null : 0, seen: l.last.id, log: l.first.hash }; }
  const db = await openToLook(file);
  try {
    const stmt = db.prepare('SELECT id, prev, hash FROM events ORDER BY id');
    stmt.setReturnArrays(true);
    let n = 0;
    let was = ZERO;
    let log = null;
    const until = Date.now() + budgetMs;
    for (const [id, prev, hash] of stmt.iterate()) {
      if (id !== n + 1 || prev !== was) return { broken: id, seen: n, log };
      if (id % 1000 === 0 && Date.now() >= until) return { broken: null, seen: id, log };
      n = id;
      was = hash;
      log ??= hash;
    }
    return { broken: null, seen: n, log };
  } finally { db.close(); }
}

// One read. waits: events wait in cut0.db-wal that it did not see.
async function read(file, at) {
  const waits = (await size(`${file}-wal`)) > 0 && (await size(`${file}-shm`)) === null;
  let db;
  try {
    db = await openToLook(file);
    const row = db.prepare('SELECT id, schema FROM events ORDER BY id DESC LIMIT 1').get();
    const hashOf = (id) => { try { return db.prepare('SELECT hash FROM events WHERE id = ?').get(id)?.hash ?? null; } catch { return null; } };
    const time = (order) => { try { return db.prepare(`SELECT time FROM events ORDER BY id ${order} LIMIT 1`).get()?.time ?? null; } catch { return null; } };
    return { events: row?.id ?? 0, schema: row?.schema ?? null, waits, hash: at ? hashOf(at) : null, log: hashOf(1), first: time('ASC'), last: time('DESC') };
  } catch (e) {
    if (/no such table/.test(String(e?.message))) return { events: 0, schema: null, waits, hash: null };
    return { error: String(e?.message ?? e).split('\n')[0].slice(0, 200), errcode: (e?.errcode ?? 0) & 0xff };
  } finally {
    try { db?.close(); } catch { /* never opened */ }
  }
}

// null when there is no database, else { events, schema, waits, hash, log, first, last } with hash the one
// of event `at`, log the one of its first event and the times of its first and last event, or { why, error }: why is
//   shut      the data folder cannot be looked into
//   closed    its permissions do not let this program read it
//   readonly  they let it read and not write
//   other     it belongs to another user
//   macos     macOS does not let this program read or write it
//   busy      another program held it for as long as this waited
//   damaged   SQLite finds it damaged
//   unread    anything else
// own is true when this process has the database open: closing a file of its own would drop the
// locks SQLite holds on it, so there it is only ever opened through SQLite.
export async function lookAtLog(file, { at = null, own = false, busyMs = BUSY_MS, damagedMs = DAMAGED_MS, uid = process.getuid?.() ?? null } = {}) {
  let st;
  try { st = await fsp.stat(file); } catch (e) {
    if (e?.code === 'EACCES') return { why: 'shut' };
    if (e?.code === 'EPERM') return { why: 'macos', part: path.dirname(file) };
    return null;
  }
  if (!st.isFile()) return { why: 'unread', error: 'it is not a file' };
  const can = async (flag) => { try { await fsp.access(file, flag); return null; } catch (e) { return e?.code ?? 'EIO'; } };
  const shut = (code, why) => ({ why: code === 'EPERM' ? 'macos' : uid !== null && st.uid !== uid ? 'other' : why, part: file });
  const noRead = await can(fs.constants.R_OK);
  if (noRead) return shut(noRead, 'closed');
  const noWrite = await can(fs.constants.W_OK);
  if (noWrite && noWrite !== 'EROFS') return shut(noWrite, 'readonly');
  const t0 = Date.now();
  for (;;) {
    const r = await read(file, at);
    if (!r.error) return r;
    const past = Date.now() - t0;
    if (DAMAGED.has(r.errcode) ? past >= damagedMs : past >= busyMs || !(BUSY.has(r.errcode) || past < damagedMs)) {
      if (DAMAGED.has(r.errcode)) return { why: 'damaged', error: r.error };
      if (BUSY.has(r.errcode)) return { why: 'busy', error: r.error };
      // SQLite does not say why a file does not open; the system does.
      if (!own) try { await (await fsp.open(file, 'r')).close(); } catch (e) { if (['EPERM', 'EACCES'].includes(e?.code)) return shut(e.code, 'closed'); }
      return { why: 'unread', error: r.error };
    }
    await sleep(100);
  }
}
