// Which file each media item of a library is. The library keeps, for each asset, a media rep whose
// projectRelativePath ("Original Media/<file>") is relative to the asset's event folder in the
// bundle that was named or copied. Media is resolved only inside that bundle, never through
// __BackupInfo.plist's originalURL. Each file found gets cut0's content id, so a library asset can
// be joined to the asset cut0 ingested from the same bytes. Paths are class N: they stay in this
// process, and only content ids and sizes leave it.
import fs from 'node:fs';
import path from 'node:path';
import { Store } from './reader.mjs';
import { contentId, inside } from '../media.mjs';
import { openRegularNoFollow } from '../io-safe.mjs';

const safeRel = (s) => typeof s === 'string' && s.length > 0 && !s.startsWith('/') && !s.includes('\0') && !s.split('/').includes('..');
const realOrNull = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

// The bundle to resolve media inside: only the named or copied bundle, never originalURL.
export function liveLibraryOf(copyFolder, source = {}) {
  if (source.bundle) return path.resolve(source.bundle);
  if (source.sourceBundle) return path.resolve(source.sourceBundle);
  if (source.copy) return path.resolve(source.copy);
  return null;
}

// uid -> { event folder, projectRelativePath, fileSize } from a copy's databases.
export function mediaRepsOf(copyFolder) {
  const out = new Map();
  const root = path.resolve(copyFolder);
  const lib = new Store(path.join(root, 'CurrentVersion.flexolibrary'));
  for (const ev of lib.ofType('FFEventRecord')) {
    const folder = lib.meta(ev).get('relativePath');
    if (!safeRel(folder)) continue;
    const file = path.resolve(root, folder, 'CurrentVersion.fcpevent');
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) continue;
    const st = new Store(file);
    for (const a of st.ofType('FFAsset')) {
      const uid = st.meta(a).get('mediaIdentifier');
      if (typeof uid !== 'string') continue;
      for (const r of st.rel(a, 'originalMediaRep')) {
        const m = st.meta(r);
        const rel = m.get('projectRelativePath');
        if (safeRel(rel)) {
          out.set(uid, { folder, rel, size: typeof m.get('fileSize') === 'number' ? m.get('fileSize') : null });
          break;
        }
      }
    }
  }
  return out;
}

// Walk every path segment under liveRoot with lstatSync so no intermediate directory symlink is
// ever followed. A regular leaf inside the bundle is opened with O_NOFOLLOW; a leaf symlink (Final
// Cut "Leave files in place") is accepted only when its canonical target sits inside an explicitly
// owner-approved root (store folders or --footage) and opens as a regular file with O_NOFOLLOW.
function safeBundleFile(liveRoot, realRoot, allowedRealRoots, ...relParts) {
  const segs = relParts.flatMap((p) => String(p).split('/')).filter(Boolean);
  if (!segs.length) return null;
  let cur = liveRoot;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg === '.' || seg === '..' || seg.includes('\0')) return null;
    cur = path.join(cur, seg);
    let lst;
    try { lst = fs.lstatSync(cur); } catch { return null; }
    const isLeaf = i === segs.length - 1;
    if (!isLeaf) {
      if (lst.isSymbolicLink() || !lst.isDirectory()) return null;
      continue;
    }
    if (lst.isSymbolicLink()) {
      if (!allowedRealRoots.length) return null;
      const real = realOrNull(cur);
      if (!real || !inside(real, allowedRealRoots)) return null;
      let opened;
      try {
        opened = openRegularNoFollow(real);
        return { file: real, st: opened.stat };
      } catch {
        return null;
      } finally {
        if (opened !== undefined) try { fs.closeSync(opened.fd); } catch { /* ignore */ }
      }
    }
    if (!lst.isFile()) return null;
  }
  const real = realOrNull(cur);
  if (!real || !realRoot || !real.startsWith(realRoot + path.sep)) return null;
  let opened;
  try {
    opened = openRegularNoFollow(cur);
    return { file: real, st: opened.stat };
  } catch {
    return null;
  } finally {
    if (opened !== undefined) try { fs.closeSync(opened.fd); } catch { /* ignore */ }
  }
}

// True when liveRoot has at least one non-symlink media directory (e.g. Event/Original Media).
// Automatic backups in Final Cut Backups.localized copy only databases and have no media folders.
function hasBundleMediaDir(liveRoot, realRoot, reps) {
  if (!liveRoot || !realRoot) return false;
  const checked = new Set();
  for (const rep of reps.values()) {
    const dirRel = path.posix.dirname(rep.rel);
    if (!dirRel || dirRel === '.') continue;
    const key = `${rep.folder}/${dirRel}`;
    if (checked.has(key)) continue;
    checked.add(key);
    const segs = [...rep.folder.split('/'), ...dirRel.split('/')].filter(Boolean);
    let cur = liveRoot;
    let ok = true;
    for (const seg of segs) {
      if (seg === '.' || seg === '..' || seg.includes('\0')) { ok = false; break; }
      cur = path.join(cur, seg);
      let lst;
      try { lst = fs.lstatSync(cur); } catch { ok = false; break; }
      if (lst.isSymbolicLink() || !lst.isDirectory()) { ok = false; break; }
    }
    if (ok) {
      const real = realOrNull(cur);
      if (real && real.startsWith(realRoot + path.sep)) return true;
    }
  }
  return false;
}

// Content ids of the media files, with a cache of earlier answers by file identity (device, inode,
// size, modification time), so a library read every few minutes does not reread the footage.
// Intermediate directory symlinks are never followed; leaf symlinks are resolved only into
// owner-approved roots (store folders or --footage). Database-only backups carry forward prior
// fcp.file links and unique (basename, size) matches among already-ingested files.
export async function mediaIdsOf(copyFolder, live, {
  cacheFile = null, allowedRoots = [], priorFiles = null, knownByNameSize = null, includePaths = false, automaticBackup = false,
} = {}) {
  const cache = (() => { try { return cacheFile ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {}; } catch { return {}; } })();
  const next = {};
  const ids = {};
  const paths = {};
  let found = 0; let missing = 0; let hashed = 0;
  const liveRoot = live ? path.resolve(live) : null;
  const realRoot = liveRoot ? realOrNull(liveRoot) : null;
  const allowedRealRoots = (Array.isArray(allowedRoots) ? allowedRoots : []).map(realOrNull).filter(Boolean);
  const reps = mediaRepsOf(copyFolder);
  const unresolved = [];
  for (const [uid, rep] of reps) {
    if (!liveRoot) { unresolved.push([uid, rep]); missing++; continue; }
    const resolved = safeBundleFile(liveRoot, realRoot, allowedRealRoots, rep.folder, rep.rel);
    if (!resolved) { unresolved.push([uid, rep]); missing++; continue; }
    const { file, st } = resolved;
    const key = `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}`;
    let id = cache[uid]?.key === key ? cache[uid].id : null;
    if (!id) {
      try { id = (await contentId(file)).id; hashed++; } catch { unresolved.push([uid, rep]); missing++; continue; }
    }
    next[uid] = { key, id };
    ids[uid] = { content_id: id, size: st.size };
    if (includePaths) paths[uid] = file;
    found++;
  }
  // Database-only automatic backups (which may still contain empty Event/Original Media folders):
  // carry forward prior known fcp.file mappings and unique (basename, size) matches from
  // already-ingested files.
  const bundleHasMedia = !automaticBackup && (found > 0 || hasBundleMediaDir(liveRoot, realRoot, reps));
  if (!bundleHasMedia && unresolved.length && (priorFiles || knownByNameSize)) {
    for (const [uid, rep] of unresolved) {
      const nameSizeHit = knownByNameSize && typeof rep.size === 'number' && rep.size > 0
        ? knownByNameSize[`${path.basename(rep.rel).toLowerCase()}\u0000${rep.size}`] ?? null
        : null;
      const prior = priorFiles && typeof priorFiles === 'object' ? priorFiles[uid] : null;
      if (nameSizeHit && typeof nameSizeHit.content_id === 'string') {
        ids[uid] = { content_id: nameSizeHit.content_id, size: nameSizeHit.size ?? rep.size };
        if (includePaths && typeof nameSizeHit.path === 'string') paths[uid] = nameSizeHit.path;
        found++;
        missing--;
        continue;
      }
      if (prior && typeof prior.content_id === 'string' && (rep.size === null || prior.size === null || prior.size === rep.size)) {
        ids[uid] = { content_id: prior.content_id, size: prior.size ?? rep.size };
        found++;
        missing--;
        continue;
      }
    }
  }
  if (!bundleHasMedia && priorFiles && typeof priorFiles === 'object') {
    for (const [uid, prior] of Object.entries(priorFiles)) {
      if (ids[uid] || reps.has(uid)) continue;
      if (prior && typeof prior.content_id === 'string') {
        ids[uid] = { content_id: prior.content_id, size: prior.size ?? null };
        found++;
      }
    }
  }
  if (cacheFile) fs.writeFileSync(cacheFile, JSON.stringify(next), { mode: 0o600 });
  return { ids, ...(includePaths ? { paths } : {}), found, missing, hashed, live: !!liveRoot };
}
