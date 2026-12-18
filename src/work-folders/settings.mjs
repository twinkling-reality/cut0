// The owner's switch for a work folder, as an owner event of kind "connector" (written through
// /api/owner/begin and finish, like every owner action, and read back from the log):
//
//   { op: 'work_folder', project: 'film', folder: '/absolute/path', on: true }
//
// While a folder is on, cut0 follows it read only: a version file an agent saves there becomes a
// version of its part (follower.mjs). Every folder is off until the owner turns it on, and nothing
// under a folder is listed or read while it is off. The folder is kept as its real path, class N:
// it never leaves cut0.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Refusal, checkProjectId, unknownFields } from '../refusal.mjs';

export const SOURCE = 'work-folder';
const MAX_PATH = 1024;

const within = (a, b) => a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);

export function realFolder(folder) {
  const abs = path.resolve(folder);
  try { return fs.realpathSync(abs); } catch { return abs; }
}

// keep: the folders cut0 keeps its own files in (the data folder, the key folder): never followed.
export function validateWorkFolder(input, { keep = [] } = {}) {
  const bad = (field, fix, status) => { throw new Refusal({ field, fix }, status); };
  const extra = unknownFields(input ?? {}, ['project', 'folder', 'on'], { what: 'a work folder switch' });
  if (extra.length) throw new Refusal(extra);
  const { project, folder, on } = input ?? {};
  checkProjectId(project, 'project');
  if (typeof on !== 'boolean') bad('on', 'on is true (follow this folder) or false (stop).');
  if (typeof folder !== 'string' || !folder || folder.length > MAX_PATH || folder.includes('\0') || !path.isAbsolute(folder)) {
    bad('folder', 'folder is the absolute path of one folder on this Mac, e.g. "/Volumes/Work/film".');
  }
  const real = realFolder(folder);
  if (on) {
    let st = null;
    try { st = fs.statSync(real); } catch { /* gone */ }
    if (!st?.isDirectory()) bad('folder', 'folder is not a folder on this Mac: give the absolute path of the folder the versions are saved in.', 404);
    const home = realFolder(os.homedir());
    if (real === path.parse(real).root || real === home || within(home, real)) {
      bad('folder', 'folder is the folder the versions are saved in, not the whole disk or your home folder.');
    }
    for (const k of keep.filter(Boolean).map(realFolder)) {
      if (within(real, k) || within(k, real)) bad('folder', 'folder is, holds or sits in a folder cut0 keeps its own files in: give the folder the versions are saved in.');
    }
  }
  return { source: SOURCE, folder: real, ...(real !== path.resolve(folder) ? { given: path.resolve(folder) } : {}), on, project };
}

// folder whether it is on, its project, the path it was given as, and the event that first turned
// it on (the name of the folder as a maker of versions).
export function readSwitches(db, into = { folders: new Map(), last: 0 }) {
  const rows = db.prepare("SELECT id, time, payload FROM events WHERE id > ? AND kind = 'connector' AND actor_type = 'owner' ORDER BY id").all(into.last);
  for (const r of rows) {
    into.last = r.id;
    let p;
    try { p = JSON.parse(r.payload); } catch { continue; }
    if (p.source !== SOURCE || typeof p.folder !== 'string') continue;
    const prev = into.folders.get(p.folder);
    into.folders.set(p.folder, {
      on: p.on === true,
      project: typeof p.project === 'string' ? p.project : prev?.project ?? null,
      given: typeof p.given === 'string' ? p.given : prev?.given ?? null,
      first: prev?.first ?? r.id,
      since: p.on === true ? r.time : prev?.since ?? null,
      event: r.id,
    });
  }
  return into;
}
