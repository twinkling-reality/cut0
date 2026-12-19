// The hold on a data folder and its key folder for a command that writes to them by itself (restore,
// lost-key), from before its first look at the log until its last change.
//
// It is the hold a running cut0 has (folder-lock.mjs), so neither starts while the other is at work.
// Beside it the database must be had alone for a moment, which SQLite gives to nobody while any other
// program has it open: that finds a database browser, and a cut0 from before the hold. No port is
// asked and no key is sent.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { holdFolder, inUseLine } from './folder-lock.mjs';

const BUSY = new Set([5, 6]); // SQLITE_BUSY, SQLITE_LOCKED
const BROKEN = new Set([11, 26]); // SQLITE_CORRUPT, SQLITE_NOTADB: no cut0 can run on such a file
const code = (e) => (Number.isInteger(e?.errcode) ? e.errcode & 0xff : null);

// null when the database can be had alone, 'open' when another program has it, else why it could not
// be asked. With a write-ahead log left by a cut0 that was killed, nothing is folded into the
// database here: the connection that is closed last only reads. Without one, no side file is left.
export function openElsewhere(file, { waitMs = 500 } = {}) {
  try { if (!fs.statSync(file).isFile()) return 'it is not a file'; } catch (e) { return e?.code === 'ENOENT' ? null : `it cannot be looked at (${e?.code ?? 'error'})`; }
  const waits = ['-wal', '-shm'].some((s) => fs.existsSync(file + s));
  let alone = null;
  let last = null;
  try {
    alone = new DatabaseSync(file);
    alone.exec(`PRAGMA busy_timeout = ${waitMs}`);
    alone.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get();
    alone.exec('PRAGMA locking_mode = EXCLUSIVE');
    let got = null;
    try { alone.exec('BEGIN EXCLUSIVE'); alone.exec('ROLLBACK'); } catch (e) {
      if (!BUSY.has(code(e))) throw e;
      got = 'open';
    }
    alone.exec('PRAGMA locking_mode = NORMAL');
    try { alone.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get(); } catch { /* still open elsewhere */ }
    if (waits) {
      last = new DatabaseSync(file, { readOnly: true });
      try { last.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get(); } catch { /* still open elsewhere */ }
    }
    return got;
  } catch (e) {
    if (BUSY.has(code(e))) return 'open';
    if (BROKEN.has(code(e))) return null;
    return `it cannot be opened (${String(e?.message ?? e).split('\n')[0]})`;
  } finally {
    try { alone?.close(); } catch { /* never opened */ }
    try { last?.close(); } catch { /* never opened */ }
  }
}

// Hold a data folder that is there, and its key folder when there is one, for the command `what` ("cut0
// restore"): { release }, to be called at its end, or { line }: one line that says who uses the folder
// and what to do.
export async function holdToWrite(dataDir, keyDir, what) {
  const held = [];
  const release = () => { for (const h of held.splice(0)) h.release(); };
  try {
    held.push(await holdFolder(dataDir, { what }));
    if (fs.statSync(keyDir, { throwIfNoEntry: false })?.isDirectory() && !held[0].is(keyDir)) held.push(await holdFolder(keyDir, { what, keys: true }));
  } catch (e) {
    release();
    if (e?.name !== 'InUse') throw e;
    const { port, older, what: other, pid } = e.who;
    const stop = other ? 'Run this again when it has ended.' : `Stop it first${port ? `: ${port === 4756 ? '' : `CUT0_PORT=${port} `}zsh scripts/dev.zsh stop` : older && pid ? `: kill ${pid}` : ''}. Then run this again.`;
    return { line: `${inUseLine(e.who)} ${stop}` };
  }
  const open = openElsewhere(path.join(dataDir, 'cut0.db'));
  if (!open) return { release };
  release();
  return { line: open === 'open' ? `Another program, perhaps an older cut0, has the database in ${dataDir} open. Nothing was changed. Stop it first. Then run this again.`
    : `The database in ${dataDir} cannot be had alone, so nothing was changed: ${open}. Close what uses it, or put its permissions right (mode 600, yours), then run this again.` };
}
