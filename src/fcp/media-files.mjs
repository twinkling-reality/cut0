// Which file each media item of a library is. The library keeps, for each asset, a media rep whose
// projectRelativePath ("Original Media/<file>") is relative to the asset's event folder in the
// bundle that was named or copied. Media is resolved only inside that bundle, never through
// __BackupInfo.plist's originalURL. Each file found gets cut0's content id, so a library asset can
// be joined to the asset cut0 ingested from the same bytes. Paths are class N: they stay in this
// process, and only content ids and sizes leave it.
import fs from 'node:fs';
import path from 'node:path';
import { Store } from './reader.mjs';
import { contentId } from '../media.mjs';

const safeRel = (s) => typeof s === 'string' && s.length > 0 && !s.startsWith('/') && !s.includes('\0') && !s.split('/').includes('..');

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

function safeBundleFile(liveRoot, realRoot, ...relParts) {
  const segs = relParts.flatMap((p) => String(p).split('/')).filter(Boolean);
  if (!segs.length) return null;
  let cur = liveRoot;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg === '.' || seg === '..' || seg.includes('\0')) return null;
    cur = path.join(cur, seg);
    let lst;
    try { lst = fs.lstatSync(cur); } catch { return null; }
    if (lst.isSymbolicLink()) return null;
    if (i < segs.length - 1 ? !lst.isDirectory() : !lst.isFile()) return null;
  }
  let real;
  try { real = fs.realpathSync(cur); } catch { return null; }
  if (!realRoot || !real.startsWith(realRoot + path.sep)) return null;
  let fd;
  try {
    fd = fs.openSync(cur, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return null;
    return { file: real, st };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

// Content ids of the media files, with a cache of earlier answers by file identity (device, inode,
// size, modification time), so a library read every few minutes does not reread the footage.
export async function mediaIdsOf(copyFolder, live, { cacheFile = null } = {}) {
  const cache = (() => { try { return cacheFile ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {}; } catch { return {}; } })();
  const next = {};
  const ids = {};
  let found = 0; let missing = 0; let hashed = 0;
  const liveRoot = live ? path.resolve(live) : null;
  const realRoot = liveRoot ? (() => { try { return fs.realpathSync(liveRoot); } catch { return null; } })() : null;
  const reps = mediaRepsOf(copyFolder);
  for (const [uid, rep] of reps) {
    if (!liveRoot) { missing++; continue; }
    const resolved = safeBundleFile(liveRoot, realRoot, rep.folder, rep.rel);
    if (!resolved) { missing++; continue; }
    const { file, st } = resolved;
    const key = `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}`;
    let id = cache[uid]?.key === key ? cache[uid].id : null;
    if (!id) {
      try { id = (await contentId(file)).id; hashed++; } catch { missing++; continue; }
    }
    next[uid] = { key, id };
    ids[uid] = { content_id: id, size: st.size };
    found++;
  }
  if (cacheFile) fs.writeFileSync(cacheFile, JSON.stringify(next), { mode: 0o600 });
  return { ids, found, missing, hashed, live: !!liveRoot };
}
