// How many files of footage lie in the folders of a film and beside them, and how many of those in them are new since cut0 went through
// them, by name and size alone: no file is opened, so nothing is fetched from iCloud, and none is taken in: that is the owner's to say. It is counted when a folder was gone through, at a start and once in a while, and kept with the folder's
// newest scan (data.here), so that an answer walks no disk (footage-here.mjs). Only numbers are kept, and no name.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UNREAD_EXT, mediaType } from './common.mjs';
import { folderPlace, realFolder } from './place.mjs';
import { shutWhy } from './why.mjs';
import { inside } from '../media.mjs';
import { DERIVED_DIRS, cloudName, dirRule, fileNamed, hiddenFolder, namesOf } from '../scan-rules.mjs';

// More names than this are not gone through beside a folder: then there are at least so many.
export const MOST_ENTRIES = 20000;
// A file with nothing of it on the disk that says it is this large is one iCloud keeps.
const EMPTY = 64 * 1024;
// A file is still being copied while it was written to this short a time ago, or has another size than at the last look.
const STILL_MS = 60 * 1000;
export const growing = (st, { now = Date.now(), was } = {}) => now - st.ctimeMs < STILL_MS || (was !== undefined && was !== st.size);
// The folders macOS makes in a home folder hold everything of a person's: what lies in one beside a film's folder says nothing.
const USUAL = new Set(['Applications', 'Desktop', 'Documents', 'Downloads', 'Library', 'Movies', 'Music', 'Pictures', 'Public', 'com~apple~CloudDocs']);

// { files, fresh, growing, offline, kinds, left_out, hidden, links, absent, more } of one folder, by the rules its scan goes by. have: the paths the film has
// a clip at: absent of them are not there any more. out: folders that are not gone into. apart: folders whose files count as left out.
// failed: the files the scan could not read, and when it ended: they are new only when they changed since. sizes: how large each file
// was at the last look, kept up here. all: files in folders with a dot in front and links are counted too, but for a link to a file the
// film has: all says whether it has the file at a path.
export async function countIn(folder, { names = [], derived = false, skip = [], have = new Set(), out = [], apart = [], failed = null, sizes = null, now = Date.now(), most = Infinity, stop = null, all = null } = {}) {
  const n = { files: 0, fresh: 0, growing: 0, offline: 0, kinds: 0, left_out: 0, hidden: 0, links: 0, absent: 0, more: false };
  const named = namesOf(names);
  const shut = new Set(out);
  const aside = new Set(apart);
  const tried = new Set(failed?.names);
  const looked = new Map();
  let seen = 0;
  let found = 0;
  const walk = async (dir, leftOut, hidden = false) => {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (stop?.()) return;
      if (++seen > most) { n.more = true; return; }
      const cloud = cloudName(e.name);
      const goes = hidden || (!!all && e.isDirectory() && hiddenFolder(e.name));
      if (e.name.startsWith('.') && !cloud && !(goes && e.isDirectory() && hiddenFolder(e.name))) continue;
      const p = path.join(dir, cloud ?? e.name);
      if (all && e.isSymbolicLink() && mediaType(p) && !leftOut && !hidden) { const to = await fsp.realpath(p).catch(() => null); if (to && !all(to)) n.links++; }
      if (e.isDirectory()) {
        if (shut.has(p)) continue;
        const why = dirRule(folder, p, { skip, named, derived });
        if (why === 'skip' || (why && !derived && DERIVED_DIRS.test(e.name))) continue;
        await walk(p, leftOut || why === 'named' || aside.has(p), goes);
        if (n.more) return;
      } else if (e.isFile()) {
        const kind = !!mediaType(p);
        if (!kind && !UNREAD_EXT.has(path.extname(p).toLowerCase())) continue;
        if (have.has(p)) { found++; n.files++; } else if (hidden) n.hidden += kind && !leftOut ? 1 : 0; else if (leftOut || fileNamed(folder, p, named)) n.left_out++;
        else {
          const st = cloud ? null : await fsp.stat(p).catch(() => null);
          if (!cloud && !st) continue;
          if (cloud || (st.size > EMPTY && st.blocks === 0)) n.offline++;
          else if (!kind) n.kinds++;
          else {
            n.files++;
            const was = sizes?.get(p);
            looked.set(p, st.size);
            if (growing(st, { now, was })) n.growing++;
            else if (st.size > 0 && (!tried.has(p) || st.ctimeMs > failed.at)) n.fresh++;
          }
        }
      }
    }
  };
  await walk(folder, false);
  n.absent = have.size - found;
  sizes?.clear();
  for (const [p, size] of looked) sizes?.set(p, size);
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

// Counts the folders of a film and keeps it: how many of its files still are being copied. keep: cut0's own folders. sizes: a Map kept
// from one look to the next. Of a folder that is not there, or that lies in another of the film, no count is kept.
export async function countHere(store, project, { keep = [], stop = null, sizes = new Map(), now = Date.now() } = {}) {
  const all = store.folders(project).map((f) => f.path);
  const folders = all.filter((f) => !all.some((x) => x !== f && inside(f, [x])));
  const others = store.allFolders({ ever: true });
  const put = store.db.prepare("UPDATE main.jobs SET data = json_set(data, '$.here', json(?)) WHERE id = ? AND status = 'done'");
  const none = store.db.prepare("UPDATE main.jobs SET data = json_remove(data, '$.here') WHERE id = ? AND json_extract(data, '$.here') IS NOT NULL");
  const taken = store.db.prepare('SELECT path FROM main.folders_out WHERE project = ?').all(project).map((r) => r.path);
  const known = store.db.prepare('SELECT 1 FROM main.asset_paths WHERE project = ? AND path = ? LIMIT 1');
  const around = new Set();
  let waits = 0;
  for (const folder of all) if (!folders.includes(folder)) { const scan = store.jobFor('scan', folder, project); if (scan) none.run(scan.id); }
  for (const folder of folders) {
    const scan = store.jobFor('scan', folder, project);
    if (scan?.status !== 'done') continue;
    if (shutWhy(folder, { dir: true })) { none.run(scan.id); continue; }
    const have = new Set(store.db.prepare('SELECT DISTINCT path FROM main.asset_paths WHERE project = ? AND path >= ? AND path < ?').all(project, `${folder}/`, `${folder}0`).map((r) => r.path));
    const here = await countIn(folder, { names: scan.data?.skip ?? [], derived: scan.data?.derived === true, skip: keep, have, stop, now, apart: taken, all: (p) => !!known.get(project, p),
      failed: { names: (scan.data?.left ?? []).filter((x) => !x.folder).map((x) => path.join(folder, x.name)), at: Date.parse(scan.ended) }, sizes: sizesOf(sizes, `${project} ${folder}`) });
    const up = aroundOf(folder);
    // What lies beside two folders of a film is counted once. Another film's folder is that one's.
    if (up && !around.has(up) && !others.some((x) => inside(up, [x]))) {
      around.add(up);
      const beside = await countIn(up, { skip: keep, out: others, most: MOST_ENTRIES, stop });
      here.beside = { files: beside.files + beside.offline, ...(beside.more ? { more: true } : {}) };
    }
    if (stop?.()) return waits;
    // The disk went while it was counted.
    if (shutWhy(folder, { dir: true })) { none.run(scan.id); continue; }
    // Those the scan could not read and did not name are not new.
    here.fresh = Math.max(0, here.fresh - Math.max(0, (Number(scan.data?.failed) || 0) - (scan.data?.left ?? []).filter((x) => !x.folder).length));
    put.run(JSON.stringify({ ...here, at: new Date().toISOString() }), scan.id);
    waits += here.growing;
  }
  return waits;
}
// The files a folder is gone through for once more, without those that are still being copied and those in a folder taken out: they are left as they are.
export async function settled(store, project, files) {
  const have = new Set(store.db.prepare('SELECT path FROM main.asset_paths WHERE project = ?').all(project).map((r) => r.path));
  const taken = store.db.prepare('SELECT path FROM main.folders_out WHERE project = ?').all(project).map((r) => r.path);
  const out = [];
  for (const f of files) {
    if (!have.has(f)) {
      const st = await fsp.stat(f).catch(() => null);
      if (!st || growing(st) || inside(f, taken)) continue;
    }
    out.push(f);
  }
  return out;
}
const sizesOf = (sizes, key) => { if (!sizes.has(key)) sizes.set(key, new Map()); return sizes.get(key); };
