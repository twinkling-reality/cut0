// Pick the newest finished automatic backup of a Final Cut library, wait until it is stable,
// and (optionally) copy its databases. Read only under ~/Movies: it lists, stats and reads files,
// and never writes there.
//
// What Final Cut does, as seen on Final Cut 13: about every
// 15 minutes while the library changes, it copies the library's databases into a new bundle in
// "Final Cut Backups.localized/<library>/", named for that minute (YYYYMMDD_HHMM_TZ.fcpbundle).
// The copy keeps each file's birth and modification times; only ctime shows the copy, and the
// whole copy took about 1 s. __BackupInfo.plist is born at the end of the copy. A watcher
// sampling every 60 s never saw a bundle change after it appeared.
//
// Finished means: __BackupInfo.plist with a backupDate, CurrentVersion.plist and
// CurrentVersion.flexolibrary present, and no SQLite journal next to any database. Quiet means no
// database or plist written (mtime or ctime) for the quiet period. Stable means two snapshots
// (size, mtime, ctime and inode of every database and plist) a settle period apart are equal,
// the bundle keeps its inode, and the same holds again after the copy.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsePlist, MAX_PLIST_BYTES } from './plist.mjs';
import { PyDate } from './py.mjs';
import { snapshot, listBundle, copyLibrary, removeCopy } from './copy.mjs';

export const DEFAULT_ROOT = path.join(os.homedir(), 'Movies', 'Final Cut Backups.localized');
const NAME_RE = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})_([A-Z]{2,5})\.fcpbundle$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readPlist(p) {
  let fd;
  try {
    fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > MAX_PLIST_BYTES) return null;
    return parsePlist(fs.readFileSync(fd));
  } catch { return null; } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

export function describeBackup(dir) {
  const name = path.basename(dir);
  const st = fs.lstatSync(dir);
  const info = readPlist(path.join(dir, '__BackupInfo.plist'));
  const settings = readPlist(path.join(dir, 'Settings.plist'));
  const bd = info instanceof Map ? info.get('backupDate') : null;
  const { files, journals } = listBundle(dir);
  const has = (rel) => files.some((f) => f.rel === rel);
  // ctime, not only mtime: the backup copies keep the live library's mtimes
  const newest = files.reduce((a, f) => Math.max(a, Number(f.stat.mtimeMs), Number(f.stat.ctimeMs)), 0);
  return {
    bundle: name,
    path: dir,
    inode: Number(st.ino),
    bornAt: new Date(st.birthtimeMs).toISOString(),
    nameMatches: NAME_RE.test(name),
    backupDate: bd instanceof PyDate ? bd.isoformat() : null,
    libraryID: settings instanceof Map ? settings.get('libraryID') ?? null : null,
    databases: files.filter((f) => !f.rel.endsWith('.plist')).length,
    lastWriteAt: newest ? new Date(newest).toISOString() : null,
    lastWriteMs: newest,
    journals: journals.length,
    finished: bd instanceof PyDate && has('CurrentVersion.plist') && has('CurrentVersion.flexolibrary') && journals.length === 0,
  };
}

export function listBackups(root = DEFAULT_ROOT, library = null) {
  const libs = library ? [library] : fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name);
  const out = [];
  for (const lib of libs) {
    const dir = path.join(root, lib);
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || e.isSymbolicLink() || !e.name.endsWith('.fcpbundle')) continue;
      try { out.push({ library: lib, ...describeBackup(path.join(dir, e.name)) }); } catch { /* vanished while listing */ }
    }
  }
  // newest first: by the backup date Final Cut recorded, then by the name's timestamp
  out.sort((a, b) => String(b.backupDate ?? '').localeCompare(String(a.backupDate ?? '')) || b.bundle.localeCompare(a.bundle));
  return out;
}

export async function pickNewestBackup(opts = {}) {
  const root = opts.root || DEFAULT_ROOT;
  const quiet = (opts.quietSeconds ?? 60) * 1000;
  const settle = (opts.settleSeconds ?? 5) * 1000;
  const maxWait = (opts.maxWaitSeconds ?? 600) * 1000;
  const log = opts.log || (() => {});
  const now = opts.now || (() => Date.now());
  const started = now();
  const attempts = [];
  for (let round = 1; round <= (opts.rounds ?? 3); round++) {
    const all = listBackups(root, opts.library || null);
    const finished = all.filter((b) => b.finished);
    if (!finished.length) throw new Error('no finished automatic backup found');
    // with no library named, take the library whose newest finished backup is newest overall
    const cand = finished[0];
    log(`round ${round}: newest finished backup ${cand.bundle} (backupDate ${cand.backupDate}), ${all.length} backups listed`);
    let s1 = snapshot(cand.path);
    for (;;) {
      const age = now() - s1.newestChangeMs;
      if (age >= quiet) break;
      const left = maxWait - (now() - started);
      if (left <= 0 || quiet - age > left) throw new Error('backup did not go quiet within the wait limit');
      log(`  newest file is ${Math.round(age / 1000)} s old; waiting for ${Math.round(quiet / 1000)} s of quiet`);
      await sleep(Math.min(quiet - age + 100, 15000, left));
      s1 = snapshot(cand.path);
    }
    await sleep(settle);
    if (!fs.existsSync(cand.path)) { attempts.push({ bundle: cand.bundle, result: 'vanished before copy' }); continue; }
    const s2 = snapshot(cand.path);
    const ino2 = Number(fs.lstatSync(cand.path).ino);
    if (s2.key !== s1.key || ino2 !== cand.inode) { attempts.push({ bundle: cand.bundle, result: 'changed while settling' }); continue; }
    const picked = { ...cand, quietFor: `${Math.round((now() - s1.newestChangeMs) / 1000)} s`, settleSeconds: settle / 1000 };
    delete picked.path; delete picked.lastWriteMs;
    // the library folder name is the library's name: kept only when asked, like the reader's --names
    if (!opts.keepNames) delete picked.library;
    if (!opts.copy) return { picked, attempts, copied: false };
    const allowedRoots = opts.allowedRoots || [opts.scratch];
    const { dest, report } = await copyLibrary(cand.path, { scratch: opts.scratch, allowedRoots, name: opts.name || `backup-${cand.bundle.replace(/\.fcpbundle$/, '')}-${Date.now().toString(36)}` });
    let same = false;
    try {
      const s3 = fs.existsSync(cand.path) ? snapshot(cand.path) : null;
      same = !!(s3 && s3.key === s2.key && Number(fs.lstatSync(cand.path).ino) === ino2);
    } catch { same = false; }
    if (same && report.clean) {
      const res = { picked, attempts, copied: true, copyFolder: path.basename(dest), copy: report };
      Object.defineProperty(res, '_sourcePath', { value: cand.path, enumerable: false });
      return res;
    }
    try { if (fs.existsSync(dest)) removeCopy(dest, allowedRoots); } catch { /* best effort */ }
    attempts.push({ bundle: cand.bundle, result: same ? 'copy not clean' : 'source changed during copy', copyFolder: path.basename(dest) });
  }
  throw new Error(`no stable copy after ${attempts.length} attempts: ${JSON.stringify(attempts)}`);
}
