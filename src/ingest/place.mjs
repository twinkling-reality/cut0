// Where a folder is, whatever its path was typed as: the one check for a folder of footage, the
// owner's and the lead's, and for a work folder. macOS takes many paths for one folder: another letter
// case, a link, the data volume by its own name (/System/Volumes/Data in front), a folder by its disk
// and number (/.vol/...). So folders are compared by what they are, the device and file number of the
// folder and of each folder above it, and a folder is kept under its one plain path.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// What macOS calls the volume the files of the Mac are on, whose folders stand in / as well.
const DATA_VOLUME = '/System/Volumes/Data';
const BIG = { bigint: true };
const idOf = (p, stat) => { try { const s = stat(p, BIG); return `${s.dev}:${s.ino}`; } catch { return null; } };

// A folder's one plain path: no link in it, the letter case it has on the disk, and not through the
// data volume when it stands in / as well. A folder that is gone keeps the path as given (so it can
// still be turned off).
export function realFolder(folder) {
  const abs = path.resolve(folder);
  let real;
  try { real = fs.realpathSync.native(abs); } catch { return abs; }
  if (!real.startsWith(`${DATA_VOLUME}/`)) return real;
  const short = real.slice(DATA_VOLUME.length);
  const is = idOf(real, fs.statSync);
  return is && is === idOf(short, fs.statSync) ? short : real;
}

// Whether a folder is still the one at its path: no link took its place, or the place of a folder
// above it. A name that changed only its letter case is the same folder.
export const CHANGED = 'folder is not the one you said yes to: another folder is in its place now, through a link. Put it back, or add the folder you mean.';
const plain = (p) => p.normalize('NFC').toLowerCase();
export function stillAt(folder) {
  try { return plain(fs.realpathSync.native(folder)) === plain(path.resolve(folder)); } catch { return false; }
}

// The folder and every folder above it, by device and file number.
function above(real, stat) {
  const ids = new Set();
  for (let p = real; ; p = path.dirname(p)) {
    const id = idOf(p, stat);
    if (id) ids.add(id);
    if (p === path.dirname(p)) return ids;
  }
}
// What holds a folder cut0 keeps or the home folder: what is above it, the data volume's way as well.
const holders = (p, stat) => {
  const real = realFolder(p);
  return new Set([...above(real, stat), ...(realFolder(DATA_VOLUME + real) === real ? above(DATA_VOLUME + real, stat) : [])]);
};

// keep: the folders cut0 keeps its own files in (the data folder, the key folder). stat is the system
// call, given so a test can stand in a disk. Returns the folder's plain path and what it is:
//   named   the path is one a person would give: not a disk and file number, nor a path that says how
//           links are followed (all of those begin with "/.")
//   dir     a folder is there
//   disk    a whole disk: / or a folder a disk is mounted at (its device is not its parent's)
//   home    the home folder, or one that holds it
//   own     one of keep, or one that holds it, or one inside it
export function folderPlace(folder, { keep = [], stat = fs.statSync } = {}) {
  const real = realFolder(folder);
  const out = { real, named: !/^\/+\./.test(real), dir: false, disk: false, home: false, own: false };
  try { out.dir = stat(real).isDirectory(); } catch { /* gone */ }
  if (!out.dir) return out;
  const id = idOf(real, stat);
  const up = above(real, stat);
  try { out.disk = real === path.parse(real).root || stat(real).dev !== stat(path.dirname(real)).dev; } catch { /* gone since */ }
  out.home = holders(os.homedir(), stat).has(id);
  out.own = keep.filter(Boolean).some((k) => up.has(idOf(realFolder(k), stat)) || holders(k, stat).has(id));
  return out;
}
