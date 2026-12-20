// The owner's switch for a work folder, as an owner event of kind "connector" (written through
// /api/owner/begin and finish, like every owner action, and read back from the log):
//
//   { op: 'work_folder', project: 'film', folder: '/absolute/path', on: true }
//   { op: 'work_folder', project: 'film', claude_code_folder: '<name>', on: true }
//
// The folder is named by its absolute path, or by the name Claude Code gives it (as the Claude Code
// folders read lists it), never both. With the name, cut0 finds the path itself (claude-code/
// places.mjs) and then checks it as it checks a typed one.
//
// While a folder is on, cut0 follows it read only: a version file an agent saves there becomes a
// version of its part (follower.mjs). Every folder is off until the owner turns it on, and nothing
// under a folder is listed or read while it is off. The folder is kept as its real path, class N:
// it never leaves cut0.
import crypto from 'node:crypto';
import path from 'node:path';
import { Refusal, checkProjectId, unknownFields } from '../refusal.mjs';
import { placeFor } from '../claude-code/places.mjs';
import { folderPlace, realFolder } from '../ingest/place.mjs';

export const SOURCE = 'work-folder';
// The preview id of the movie beside a followed version's file.
export const previewId = (id) => `v${crypto.createHash('sha256').update(`${SOURCE}\0${id}`).digest('hex').slice(0, 16)}`;
const MAX_PATH = 1024;
// What the owner is told when a folder named by its Claude Code name has no place cut0 knows.
export const NO_PLACE = "cut0 does not know this folder's place yet: turn on Read its chats for it, or give the folder's full path.";

export { realFolder } from '../ingest/place.mjs';

// keep: the folders cut0 keeps its own files in (the data folder, the key folder): never followed.
// placeOf: where a Claude Code folder of a name is, as the connector learned it, or null. The path
// it gives is checked like a typed one, and no refusal carries it.
export function validateWorkFolder(input, { keep = [], placeOf = null } = {}) {
  const bad = (field, fix, status) => { throw new Refusal({ field, fix }, status); };
  const extra = unknownFields(input ?? {}, ['project', 'folder', 'claude_code_folder', 'on'], { what: 'a work folder switch' });
  if (extra.length) throw new Refusal(extra);
  const { project, on, claude_code_folder: name } = input ?? {};
  let { folder } = input ?? {};
  checkProjectId(project, 'project');
  if (typeof on !== 'boolean') bad('on', 'on is true (follow this folder) or false (stop).');
  const byName = name !== undefined;
  // What a refusal names: the field the owner sent.
  const field = byName ? 'claude_code_folder' : 'folder';
  if (byName) {
    if (folder !== undefined) bad(field, 'give folder (its full path) or claude_code_folder (its name as the Claude Code folders read gives it), never both.');
    if (typeof name !== 'string' || !name) bad(field, 'claude_code_folder is the name of one Claude Code folder, exactly as the Claude Code folders read gives it.');
    // A path whose dashed form is not that name is never used for it.
    folder = placeFor(name, typeof placeOf === 'function' ? placeOf(name) : null);
    if (!folder) bad(field, NO_PLACE, 404);
  }
  if (typeof folder !== 'string' || !folder || folder.length > MAX_PATH || folder.includes('\0') || !path.isAbsolute(folder)) {
    bad('folder', 'folder is the absolute path of one folder on this Mac, e.g. "/Volumes/Work/film".');
  }
  // One turned off is named as it was turned on, whatever is there now.
  const at = on ? folderPlace(folder, { keep }) : null;
  const real = at?.real ?? realFolder(folder);
  if (at) {
    if (!at.named) bad(field, 'folder is the absolute path of one folder on this Mac, as the Finder shows it, e.g. "/Volumes/Work/film".');
    if (!at.dir) bad(field, 'there is no folder at that path on this Mac: give the absolute path of the folder the versions are saved in.', 404);
    if (at.home || real === path.parse(real).root) bad(field, 'folder is the folder the versions are saved in, not the whole disk or your home folder.');
    if (at.own) bad(field, 'folder is, holds or sits in a folder cut0 keeps its own files in: give the folder the versions are saved in.');
  }
  return { source: SOURCE, folder: real, ...(real !== path.resolve(folder) ? { given: path.resolve(folder) } : {}), on, project };
}

// The switches as the log says, from the owner's connector events, and cut0's own that rest on one, after `into.last`: for each
// folder whether it is on, its project, the path it was given as, and the event that first turned
// it on (the name of the folder as a maker of versions).
export function readSwitches(db, into = { folders: new Map(), last: 0 }) {
  const rows = db.prepare("SELECT id, time, payload FROM events WHERE id > ? AND kind = 'connector' AND actor_type IN ('owner', 'daemon') ORDER BY id").all(into.last);
  for (const r of rows) {
    into.last = r.id;
    let p;
    try { p = JSON.parse(r.payload); } catch { continue; }
    if (p.source !== SOURCE || typeof p.folder !== 'string') continue;
    // A folder turned on in another letter case, before it was kept as the disk writes it, is the same
    // switch: it can still be turned off.
    const key = typeof p.given === 'string' && into.folders.has(p.given) ? p.given : p.folder;
    const prev = into.folders.get(key);
    into.folders.set(key, {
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
