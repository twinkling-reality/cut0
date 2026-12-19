//
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { probePort } from './doctor-probes.mjs';

const BUSY = new Set([5, 6]); // SQLITE_BUSY, SQLITE_LOCKED
const BROKEN = new Set([11, 26]); // SQLITE_CORRUPT, SQLITE_NOTADB: no cut0 can run on such a file
const code = (e) => (Number.isInteger(e?.errcode) ? e.errcode & 0xff : null);

// null when the database can be had alone, 'open' when another program has it, else why it could not
// be asked. With a write-ahead log left by a cut0 that was killed, nothing is folded into the
export function openElsewhere(file, { waitMs = 500 } = {}) {
  try { if (!fs.statSync(file).isFile()) return 'it is not a file'; } catch (e) { return e?.code === 'ENOENT' ? null : `it cannot be looked at (${e?.code ?? 'error'})`; }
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
    last = new DatabaseSync(file, { readOnly: true });
    try { last.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get(); } catch { /* still open elsewhere */ }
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

export async function folderInUse(dataDir, { port, probe = probePort } = {}) {
  const how = 'Stop cut0 first: zsh scripts/dev.zsh stop, or Ctrl-C where it runs, or node bin/cut0.mjs service uninstall when it starts at login. Then run this again.';
  const held = openElsewhere(path.join(dataDir, 'cut0.db'));
  if (held === 'open') return `A program has the database in ${dataDir} open: cut0 is running on this data folder. ${how}`;
  if (held) return `The database in ${dataDir} cannot be had alone, so it is left as it is: ${held}. Close what uses it, or put its permissions right (mode 600, yours), then run this again.`;
  let token = null;
  try { token = fs.readFileSync(path.join(dataDir, 'lead.token'), 'utf8').trim(); } catch { /* never started */ }
  if (!token || !Number.isInteger(port) || (await probe(port)).state !== 'cut0') return null;
  const knows = await fetch(`http://127.0.0.1:${port}/api/status`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false);
  return knows ? `The cut0 on port ${port} answers for the data folder ${dataDir}. ${how}` : null;
}
