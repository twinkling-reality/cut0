// Which files a folder's scan reads, by their path alone: the rules listMedia walks by, and the
// same rules for a file an agent names inside a project's folder.
import path from 'node:path';
import { inside } from './media.mjs';

const SKIP_DIRS = /\.(fcpbundle|photoslibrary|app|bundle|lrlibrary|cocatalog|imovielibrary|tvlibrary)$/i;
// Folders of media made from other media: frames and thumbnails, and editors' render, proxy,
// transcode and analysis caches. Skipped unless an ingest asks for them.
export const DERIVED_DIRS = /^(frames|thumbs|thumbnails|proxies|proxy media|transcoded media|optimized media|render files|analysis files|thumbnail media|peaks data)$/i;

// The names and relative paths a scan is told to skip, as it compares them: of folders, and of files. A name
// alone is meant wherever it stands, "./name" only right in the folder. In a file's own name "#" stands for a
// number, so that "frame_#.png" is a whole numbered run.
export const MOST_SKIPPED = 500;
export const namesOf = (names = []) => new Set(names.map((n) => n.replace(/\/+$/, '').toLowerCase()));
export function fileNamed(folder, file, named) {
  if (!named.size) return false;
  const name = path.basename(file).toLowerCase();
  const dir = path.relative(folder, path.dirname(file)).toLowerCase();
  return [name, name.replace(/\d+/g, '#')].some((n) => named.has(n) || named.has(path.join(dir, n)) || named.has(`./${path.join(dir, n)}`));
}

// What no scan goes into or follows, and what a count of the files left out does name: a folder with a dot in front, but for those that
// programs keep for themselves, and a link. A file whose own name begins with a dot is none that anybody filmed.
const PROGRAMS_OWN = /^\.(git|svn|hg|trash|trashes|cache|npm|venv|spotlight-v100|fseventsd|documentrevisions-v100|temporaryitems|cut0.*)$/i;
export const hiddenFolder = (name) => name.startsWith('.') && !PROGRAMS_OWN.test(name);
// A file iCloud keeps elsewhere stands here under this name, as macOS did it before it left the file's own name: its own name, or null.
export const cloudName = (name) => /^\.(.+)\.icloud$/.exec(name)?.[1] ?? null;

// Why a scan of folder does not go into dir: 'skip' (a bundle, or one of cut0's own folders in
// skip), 'named' (a derived folder unless derived, or a folder named), or null when it does.
export function dirRule(folder, dir, { skip = [], named = new Set(), derived = false } = {}) {
  const name = path.basename(dir);
  if (SKIP_DIRS.test(name) || skip.includes(dir)) return 'skip';
  const rel = path.relative(folder, dir).toLowerCase();
  if ((!derived && DERIVED_DIRS.test(name)) || named.has(name.toLowerCase()) || named.has(rel) || named.has(`./${rel}`)) return 'named';
  return null;
}

// Whether a scan of folder reaches file: nothing on the way hidden, and no folder or file it skips.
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
  return !fileNamed(folder, file, named);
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
