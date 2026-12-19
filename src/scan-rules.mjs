// Which files a folder's scan reads, by their path alone: the rules listMedia walks by, and the
// same rules for a file an agent names inside a project's folder.
import path from 'node:path';
import { inside } from './media.mjs';

const SKIP_DIRS = /\.(fcpbundle|photoslibrary|app|bundle|lrlibrary|cocatalog|imovielibrary|tvlibrary)$/i;
// Folders of media made from other media: frames and thumbnails, and editors' render, proxy,
// transcode and analysis caches. Skipped unless an ingest asks for them.
export const DERIVED_DIRS = /^(frames|thumbs|thumbnails|proxies|proxy media|transcoded media|optimized media|render files|analysis files|thumbnail media|peaks data)$/i;

export const namesOf = (names = []) => new Set(names.map((n) => n.replace(/\/+$/, '').toLowerCase()));

// Why a scan of folder does not go into dir: 'skip' (a bundle, or one of cut0's own folders in
// skip), 'named' (a derived folder unless derived, or a folder named), or null when it does.
export function dirRule(folder, dir, { skip = [], named = new Set(), derived = false } = {}) {
  const name = path.basename(dir);
  if (SKIP_DIRS.test(name) || skip.includes(dir)) return 'skip';
  const rel = path.relative(folder, dir).toLowerCase();
  if ((!derived && DERIVED_DIRS.test(name)) || named.has(name.toLowerCase()) || named.has(rel)) return 'named';
  return null;
}

export function scanReaches(folder, file, { skip = [], names = [], derived = false } = {}) {
  const rel = path.relative(folder, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  const parts = rel.split(path.sep);
  if (parts.some((n) => n.startsWith('.'))) return false;
  const named = namesOf(names);
  let dir = folder;
  for (const n of parts.slice(0, -1)) {
    dir = path.join(dir, n);
    if (dirRule(folder, dir, { skip, named, derived })) return false;
  }
  return true;
}

// Whether cut0 reads a file an agent names (real, its real path; id, its content id): anywhere in
// a folder the owner named with --footage; in a project's folder, only at a path an asset already
// has or where the folder's newest scan for a project goes. skip: cut0's own folders.
export function agentMayRead(store, real, id, { folders = store.allFolders({ ever: false }), footage = [], skip = [] } = {}) {
  if (inside(real, footage)) return true;
  if (id && store.assetPaths(id).some((p) => p.path === real)) return true;
  return folders.filter((f) => inside(real, [f])).some((f) => {
    const scans = new Map();
    for (const j of store.listJobs({ ref: f })) if (j.kind === 'scan' && !scans.has(j.project)) scans.set(j.project, j.data);
    if (!scans.size) scans.set(null, {});
    return [...scans.values()].some((d) => scanReaches(f, real, { skip, names: d.skip ?? [], derived: d.derived === true }));
  });
}
