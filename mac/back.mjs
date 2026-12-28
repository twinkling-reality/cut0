// Going back to a copy, for the Mac app: a program of its own, started by mac/keeper.mjs once cut0 has
// stopped, so that it comes to its end whatever becomes of the app meanwhile. What it does is src/restore.mjs.
//   node mac/back.mjs look --data <folder> [--keys <folder>] [--backups <folder>]
//        { name }  the newest copy that can be put back; {} there is none; { full } the disk had no
//                  room to look
//   node mac/back.mjs go <name> --data <folder> [...]
//        { done }, or { full } or { line } when it could not be
// What it is at is in NOTE, in the data folder, until it has ended: a Mac that went down in the middle has
// no database, and the app then finishes what was asked for (unfinished).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clearHalf, copiesOf, restore } from '../src/restore.mjs';
import { writeFileAtomic } from '../src/io-safe.mjs';
import { DB_NAME } from '../src/key-folder.mjs';

const NOTE = 'going-back.json';
export const COPY = /^cut0-\d{8}T\d{6}Z-e\d+(-[0-9a-f]{8}(-hand)?)?\.db(\.zst)?$/;

// The copy that was being put back when everything stopped, with the database out of its place: its name,
// or null. A note with the database there is of one that ended, or had changed nothing yet.
export function unfinished(dataDir) {
  try {
    const { name } = JSON.parse(fs.readFileSync(path.join(dataDir, NOTE), 'utf8'));
    return COPY.test(name) && !fs.existsSync(path.join(dataDir, DB_NAME)) ? name : null;
  } catch { return null; }
}

// What one that was cut off before it had changed anything leaves: its half of a copy, as large as the film's
// record may be, and the note. Asked as cut0 is about to start.
export function tidy(dataDir) {
  if (!fs.existsSync(path.join(dataDir, NOTE)) || !fs.existsSync(path.join(dataDir, DB_NAME))) return;
  clearHalf(dataDir);
  fs.rmSync(path.join(dataDir, NOTE), { force: true });
}

export async function look(at) {
  for (const b of copiesOf(at).all()) {
    if (b.other || b.broken) continue;
    const r = await restore({ ...at, backup: b.name, look: true });
    if (r.code === 0) return { name: b.name };
    if (r.full) return { full: true };
  }
  return {};
}

export async function go(name, at, more = {}) {
  const note = path.join(at.dataDir, NOTE);
  try { writeFileAtomic(note, `${JSON.stringify({ name })}\n`, { mode: 0o600, fsync: true, syncDir: true }); } catch (e) { return e?.code === 'ENOSPC' ? { full: true } : { line: `cut0 cannot write in its folder (${e?.code ?? e?.message}).` }; }
  const r = await restore({ ...at, backup: name, replace: true, ...more });
  // Cut off in its middle, by a full disk too, the note stays.
  if (r.code === 0 || fs.existsSync(path.join(at.dataDir, DB_NAME))) fs.rmSync(note, { force: true });
  return r.code === 0 ? { done: true } : r.full ? { full: true } : { line: r.lines[0] };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [what, name] = process.argv.slice(2);
  const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
  process.umask(0o077);
  process.stdout.on('error', () => {});
  const at = { dataDir: arg('--data'), given: arg('--keys'), backupsDir: arg('--backups') };
  let r;
  try { r = what === 'look' ? await look(at) : await go(name, at); } catch (e) { r = { line: String(e?.message ?? e).split('\n')[0] }; }
  process.stdout.write(`${JSON.stringify(r)}\n`);
}
