// How many files of footage lie in the folders of a film and beside them, counted by name alone: no file is opened, so
// nothing is fetched from iCloud. It is counted when a folder was gone through, at a start and once in a while, and kept with the folder's
// newest scan (data.here), so that an answer walks no disk (footage-here.mjs). Only numbers are kept, and no name.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UNREAD_EXT, mediaType } from './common.mjs';
import { folderPlace, realFolder } from './place.mjs';
import { inside } from '../media.mjs';
import { DERIVED_DIRS, dirRule, fileNamed, namesOf } from '../scan-rules.mjs';

// More names than this are not gone through beside a folder: then there are at least so many.
export const MOST_ENTRIES = 20000;
// A file with nothing of it on the disk that says it is this large is one iCloud keeps.
const EMPTY = 64 * 1024;
const CLOUD = /^\.(.+)\.icloud$/;
// The folders macOS makes in a home folder hold everything of a person's: what lies in one beside a film's folder says nothing.
const USUAL = new Set(['Applications', 'Desktop', 'Documents', 'Downloads', 'Library', 'Movies', 'Music', 'Pictures', 'Public', 'com~apple~CloudDocs']);

// { files, offline, kinds, left_out, absent, more } of one folder, by the rules its scan goes by. have: the paths the film has
// a clip at: absent of them are not there any more. out: folders that are not gone into.
export async function countIn(folder, { names = [], derived = false, skip = [], have = new Set(), out = [], most = Infinity, stop = null } = {}) {
  const n = { files: 0, offline: 0, kinds: 0, left_out: 0, absent: 0, more: false };
  const named = namesOf(names);
  const shut = new Set(out);
  let seen = 0;
  let found = 0;
  const walk = async (dir, leftOut) => {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (stop?.()) return;
      if (++seen > most) { n.more = true; return; }
      const cloud = CLOUD.exec(e.name)?.[1] ?? null;
      if (e.name.startsWith('.') && !cloud) continue;
      const p = path.join(dir, cloud ?? e.name);
      if (e.isDirectory()) {
        if (shut.has(p)) continue;
        const why = dirRule(folder, p, { skip, named, derived });
        if (why === 'skip' || (why && !derived && DERIVED_DIRS.test(e.name))) continue;
        await walk(p, leftOut || why === 'named');
        if (n.more) return;
      } else if (e.isFile()) {
        const kind = !!mediaType(p);
        if (!kind && !UNREAD_EXT.has(path.extname(p).toLowerCase())) continue;
        if (have.has(p)) { found++; n.files++; } else if (leftOut || fileNamed(folder, p, named)) n.left_out++;
        else if (cloud || (await notHere(p))) n.offline++;
        else if (kind) n.files++;
        else n.kinds++;
      }
    }
  };
  const notHere = async (p) => { try { const st = await fsp.stat(p); return st.size > EMPTY && st.blocks === 0; } catch { return false; } };
  await walk(folder, false);
  n.absent = have.size - found;
  return n;
}

// The folder that holds a film's folder, where what else is in it may belong to the film too, or null: a home folder, what is above
// one, a disk, and what macOS keeps everything of a person's in are none.
export function aroundOf(folder, { home = os.homedir() } = {}) {
  const up = path.dirname(folder);
  if (up === folder || up === '/Volumes' || USUAL.has(path.basename(up)) || path.dirname(up) === up) return null;
  const at = folderPlace(up);
  return at.dir && !at.home && !at.disk && up !== realFolder(home) ? up : null;
}

// Counts the folders of a film, or the one given, and keeps it. keep: cut0's own folders.
export async function countHere(store, project, { keep = [], stop = null } = {}) {
  const all = store.folders(project).map((f) => f.path);
  const folders = all.filter((f) => !all.some((x) => x !== f && inside(f, [x])));
  const others = store.allFolders({ ever: true });
  const put = store.db.prepare("UPDATE main.jobs SET data = json_set(data, '$.here', json(?)) WHERE id = ? AND status = 'done'");
  const around = new Set();
  let n = 0;
  for (const folder of folders) {
    const scan = store.jobFor('scan', folder, project);
    if (scan?.status !== 'done') continue;
    const have = new Set(store.db.prepare('SELECT DISTINCT path FROM main.asset_paths WHERE project = ? AND path >= ? AND path < ?').all(project, `${folder}/`, `${folder}0`).map((r) => r.path));
    const here = await countIn(folder, { names: scan.data?.skip ?? [], derived: scan.data?.derived === true, skip: keep, have, stop });
    const up = aroundOf(folder);
    // What lies beside two folders of a film is counted once. Another film's folder is that one's.
    if (up && !around.has(up) && !others.some((x) => inside(up, [x]))) {
      around.add(up);
      const beside = await countIn(up, { skip: keep, out: others, most: MOST_ENTRIES, stop });
      here.beside = { files: beside.files + beside.offline, ...(beside.more ? { more: true } : {}) };
    }
    if (stop?.()) return n;
    put.run(JSON.stringify({ ...here, at: new Date().toISOString() }), scan.id);
    n++;
  }
  return n;
}
