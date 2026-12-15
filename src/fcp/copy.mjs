// Copy a Final Cut library bundle's database and plist files into a scratch folder, read only.
// As the Python reader's copy_library, with a stronger torn-copy check.
//
// Rules:
// - Copies only .flexolibrary, .fcpevent and .plist files, each at most 64 MB.
// - Never follows a symlink (Original Media holds links to footage) and skips media, render,
//   analysis, temp, trash and search-index folders.
// - Refuses any destination under ~/Movies, inside the source bundle, or outside the allowed
//   roots (the caller names them).
// - Reads each source file through one read-only file descriptor and checks size, mtime and inode
//   before and after; on a change it retries up to 3 times, then flags the file.
// - Notes any -journal, -wal or -shm file (an unfinished SQLite write), and compares a snapshot of
//   the whole bundle before and after the copy, so a copy that spans one of Final Cut's saves is
//   flagged even when each file on its own looked stable.
// - Makes every copy read only (0444) and runs quick_check on each database copy.
// It never opens a database inside the bundle and never contacts Final Cut Pro.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { MOVIES, isUnder, realish } from './reader.mjs';

const DB_SUFFIXES = ['.flexolibrary', '.fcpevent', '.plist'];
const SKIP_DIRS = new Set(['Original Media', 'Transcoded Media', 'Render Files', 'Analysis Files', 'Shared Items',
  '__Temp', '__Trash', 'Motion Templates.localized', '__.fcpdata.apple.com', '.lock-dir']);
const MAX_COPY_BYTES = 64 * 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// ctime as well as mtime: Final Cut's backups copy files with their mtime kept, so only ctime
// shows when a file was last written or replaced
const statKey = (s) => `${s.size}:${s.mtimeNs}:${s.ctimeNs}:${s.ino}`;
const changedMs = (s) => Math.max(Number(s.mtimeMs), Number(s.ctimeMs));

export function checkDestination(dest, src, allowed) {
  if (!Array.isArray(allowed) || !allowed.length) throw new Error('refusing: no allowed copy roots were given');
  if (isUnder(dest, MOVIES)) throw new Error('refusing: the destination is under ~/Movies');
  if (src && isUnder(dest, src)) throw new Error('refusing: the destination is inside the source bundle');
  if (!allowed.some((r) => isUnder(dest, r))) throw new Error(`refusing: the destination is outside the allowed copy roots (${allowed.join(', ')})`);
}

// Walk a bundle without following links. Returns { files: [{rel, abs, stat}], journals, symlinks }.
export function listBundle(src) {
  const files = []; const journals = []; let symlinks = 0;
  const walk = (dir, rel) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const abs = path.join(dir, e.name); const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) { symlinks++; continue; }
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(abs, r); continue; }
      if (!e.isFile()) continue;
      if (/-(journal|wal|shm)$/.test(e.name)) { journals.push(r); continue; }
      if (!DB_SUFFIXES.some((s) => e.name.endsWith(s))) continue;
      let st;
      try { st = fs.lstatSync(abs, { bigint: true }); } catch { continue; }
      files.push({ rel: r, abs, stat: st });
    }
  };
  walk(src, '');
  return { files, journals, symlinks };
}

export function snapshot(src) {
  const { files, journals } = listBundle(src);
  return { key: files.map((f) => `${f.rel}=${statKey(f.stat)}`).join('\n'), files: files.length, journals: journals.length,
    newestChangeMs: files.reduce((a, f) => Math.max(a, changedMs(f.stat)), 0) };
}

function copyOne(abs, target) {
  // read through one read-only descriptor; compare fstat and path stat before and after
  const fd = fs.openSync(abs, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    const pathBefore = fs.lstatSync(abs, { bigint: true });
    const size = Number(before.size);
    const buf = Buffer.allocUnsafe(size);
    let off = 0;
    while (off < size) { const n = fs.readSync(fd, buf, off, size - off, off); if (!n) break; off += n; }
    const extra = fs.readSync(fd, Buffer.alloc(1), 0, 1, size);
    const after = fs.fstatSync(fd, { bigint: true });
    const pathAfter = fs.lstatSync(abs, { bigint: true });
    const stable = off === size && extra === 0 && statKey(before) === statKey(after) && statKey(pathBefore) === statKey(pathAfter) && statKey(before) === statKey(pathBefore);
    fs.writeFileSync(target, buf.subarray(0, off), { mode: 0o644, flag: 'w' });
    return { stable, bytes: off };
  } finally {
    fs.closeSync(fd);
  }
}

function quickCheck(file) {
  try {
    const db = new DatabaseSync(new URL(`${pathToFileURL(file).href}?mode=ro&immutable=1`), { readOnly: true });
    try { return Object.values(db.prepare('pragma quick_check').get())[0]; } finally { db.close(); }
  } catch (e) { return `error: ${e.message}`; }
}

export async function copyLibrary(src, opts = {}) {
  const scratch = opts.scratch;
  if (!scratch) throw new Error('refusing: no copy folder was given');
  const allowed = opts.allowedRoots || [scratch];
  const real = fs.realpathSync(src);
  const st = fs.lstatSync(src);
  if (st.isSymbolicLink() || !fs.statSync(real).isDirectory()) throw new Error('refusing: the source is not a bundle folder');
  if (!real.endsWith('.fcpbundle')) throw new Error('refusing: the source is not a .fcpbundle');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const dest = path.join(realish(scratch), opts.name || `fcplib-copy-${stamp}`);
  checkDestination(dest, real, allowed);
  if (fs.existsSync(dest)) throw new Error('refusing: the destination exists already');
  const report = { source_kind: 'bundle', files: 0, bytes: 0, skipped_large: 0, changed_during_copy: [], journal_present: [],
    symlinks_skipped: 0, attempts: 0, bundle_changed_during_copy: false, quick_check_failed: 0 };
  const retries = opts.retries ?? 3;
  for (let attempt = 1; attempt <= retries; attempt++) {
    report.attempts = attempt;
    const before = snapshot(real);
    const { files, journals, symlinks } = listBundle(real);
    report.symlinks_skipped = symlinks;
    // the depth of each flagged path only, so no folder name (a project or event name) is reported
    report.journal_present = journals.map((r) => r.split('/').length - 1);
    report.files = 0; report.bytes = 0; report.skipped_large = 0; report.changed_during_copy = []; report.quick_check_failed = 0;
    if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
    for (const f of files) {
      if (Number(f.stat.size) > MAX_COPY_BYTES) { report.skipped_large++; continue; }
      const target = path.join(dest, f.rel);
      checkDestination(target, real, allowed);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      let ok = false; let bytes = 0;
      for (let i = 0; i < 3; i++) {
        ({ stable: ok, bytes } = copyOne(f.abs, target));
        if (ok) break;
        await sleep(500);
      }
      if (!ok) report.changed_during_copy.push(f.rel.split('/').length - 1);
      fs.chmodSync(target, 0o444);
      report.files++; report.bytes += bytes;
      if (!f.rel.endsWith('.plist') && quickCheck(target) !== 'ok') report.quick_check_failed++;
    }
    const after = snapshot(real);
    report.bundle_changed_during_copy = before.key !== after.key;
    const clean = !report.bundle_changed_during_copy && !report.changed_during_copy.length && !report.journal_present.length && !report.quick_check_failed;
    report.clean = clean;
    if (clean || attempt === retries) break;
    await sleep(opts.retryWaitMs ?? 2000);
  }
  return { dest, report };
}

// make a copy writable again so it can be removed (copies are 0444)
export function removeCopy(dest, allowed) {
  checkDestination(dest, null, allowed);
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else fs.chmodSync(p, 0o644); } };
  walk(dest);
  fs.rmSync(dest, { recursive: true, force: true });
}
