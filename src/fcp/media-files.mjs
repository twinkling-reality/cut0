// Which file each media item of a library is. The library keeps, for each asset, a media rep whose
// projectRelativePath ("Original Media/<file>") is relative to the asset's event folder in the
// live library, where Final Cut keeps a link to the footage (or the footage itself). The live
// library is the bundle that was named, or the one a backup's info names. Each file found gets
// cut0's content id, so a library asset can be joined to the asset cut0 ingested from the same
// bytes. Paths are class N: they stay in this process, and only content ids and sizes leave it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './reader.mjs';
import { parsePlist } from './plist.mjs';
import { contentId } from '../media.mjs';

const isMap = (x) => x instanceof Map;

// The live library a copy was made from: the bundle itself, or the original a backup names.
export function liveLibraryOf(copyFolder, source = {}) {
  if (source.bundle) return path.resolve(source.bundle);
  try {
    const info = parsePlist(fs.readFileSync(path.join(copyFolder, '__BackupInfo.plist')));
    const url = isMap(info) ? info.get('originalURL') : null;
    if (typeof url === 'string' && url.startsWith('file://')) return fileURLToPath(url).replace(/\/$/, '');
  } catch { /* no backup info: a copy of a live library */ }
  return null;
}

// uid -> { event folder, projectRelativePath, fileSize } from a copy's databases.
export function mediaRepsOf(copyFolder) {
  const out = new Map();
  const lib = new Store(path.join(copyFolder, 'CurrentVersion.flexolibrary'));
  for (const ev of lib.ofType('FFEventRecord')) {
    const folder = lib.meta(ev).get('relativePath');
    if (typeof folder !== 'string' || !folder || folder.includes('..') || folder.startsWith('/')) continue;
    const file = path.join(copyFolder, folder, 'CurrentVersion.fcpevent');
    if (!fs.existsSync(file)) continue;
    const st = new Store(file);
    for (const a of st.ofType('FFAsset')) {
      const uid = st.meta(a).get('mediaIdentifier');
      if (typeof uid !== 'string') continue;
      for (const r of st.rel(a, 'originalMediaRep')) {
        const m = st.meta(r);
        const rel = m.get('projectRelativePath');
        if (typeof rel === 'string' && rel && !rel.startsWith('/') && !rel.split('/').includes('..')) {
          out.set(uid, { folder, rel, size: typeof m.get('fileSize') === 'number' ? m.get('fileSize') : null });
          break;
        }
      }
    }
  }
  return out;
}

// Content ids of the media files, with a cache of earlier answers by file identity (device, inode,
// size, modification time), so a library read every few minutes does not reread the footage.
export async function mediaIdsOf(copyFolder, live, { cacheFile = null } = {}) {
  const cache = (() => { try { return cacheFile ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {}; } catch { return {}; } })();
  const next = { ...cache };
  const ids = {};
  let found = 0; let missing = 0; let hashed = 0;
  const reps = mediaRepsOf(copyFolder);
  for (const [uid, rep] of reps) {
    if (!live) { missing++; continue; }
    const at = path.join(live, rep.folder, rep.rel);
    let file; let st;
    try {
      file = fs.realpathSync(at);
      st = fs.statSync(file);
    } catch { missing++; continue; }
    if (!st.isFile()) { missing++; continue; }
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
  return { ids, found, missing, hashed, live: !!live };
}
