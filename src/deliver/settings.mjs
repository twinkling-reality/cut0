// What a person sets for the film file of a project, as an owner event of kind "connector" (written
// through /api/owner/begin and finish, like every owner action, and read back from the log):
//
//   { op: 'deliver', project: 'film', folder: '/absolute/path', loudness: -16, peak: -1, most: 3, phone_mb: 200 }
//
//   folder     where the film is written: a folder of the person's, or null for cut0's own
//   loudness   the loudness the film is brought to, in LUFS (-40 to -8)
//   peak       the limit no true peak passes, in dBTP (-12 to 0)
//   most       how much the limiter may take from a peak, in dB (0 to 12)
//   level      false to leave the sound as the parts have it
//   phone_mb   the size of the phone copy in megabytes, or null for none
//
// Each is changed on its own: what is not named stays as it was. The folder is class N: it never
// leaves cut0.
import os from 'node:os';
import path from 'node:path';
import { Refusal, checkProjectId, unknownFields } from '../refusal.mjs';
import { folderPlace, realFolder } from '../ingest/place.mjs';
import { inLibrary } from './plan.mjs';

export const SOURCE = 'deliver';
// -16 LUFS and -1 dBTP: what Apple asks of podcasts, and the peak limit of EBU R 128. docs/how-to/film-file.md.
export const START = Object.freeze({ folder: null, level: true, loudness: -16, peak: -1, most: 3, phone_mb: null });
const RANGES = { loudness: [-40, -8, 'LUFS'], peak: [-12, 0, 'dBTP'], most: [0, 12, 'dB'] };

// The folder a film may be written in, as its one plain path, or a refusal. keep: cut0's own folders;
// footage: the folders whose files cut0 reads, which it never writes in.
export function checkFolder(folder, { keep = [], footage = [], movies = path.join(os.homedir(), 'Movies') } = {}) {
  const bad = (fix, status) => { throw new Refusal({ field: 'folder', fix }, status); };
  if (typeof folder !== 'string' || !folder || folder.length > 1024 || folder.includes('\0') || !path.isAbsolute(folder)) bad('folder is the absolute path of one folder on this Mac, e.g. "/Volumes/Work/films", or null for cut0\'s own.');
  const at = folderPlace(folder, { keep });
  if (!at.named) bad('folder is the absolute path of one folder on this Mac, as the Finder shows it.');
  if (!at.dir) bad('there is no folder at that path on this Mac: make it first, then name it here.', 404);
  if (at.home || at.disk && at.real === path.parse(at.real).root) bad('folder is a folder for the films, not the whole disk or your home folder.');
  if (at.own) bad('folder is, holds or sits in a folder cut0 keeps its own files in: name a folder of your own.');
  if (inLibrary(at.real)) bad('folder is inside a Final Cut library, and cut0 never writes there.');
  const within = (inner, outer) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
  const plain = (p) => realFolder(p).normalize('NFC').toLowerCase();
  const mine = plain(at.real);
  if (within(mine, plain(movies)) || within(plain(movies), mine)) bad('folder is in ~/Movies or holds it, and cut0 stays out of ~/Movies: name another folder.');
  if (footage.some((f) => within(mine, plain(f)))) bad('folder is a folder of footage or a work folder cut0 reads, and it never writes there: name another folder.');
  return at.real;
}

export function checkSettings(input, where) {
  const bad = (field, fix) => { throw new Refusal({ field, fix }); };
  const extra = unknownFields(input ?? {}, ['project', ...Object.keys(START)], { what: 'the settings of a film file' });
  if (extra.length) throw new Refusal(extra);
  checkProjectId(input?.project, 'project');
  const out = { source: SOURCE, project: input.project };
  if (input.folder !== undefined) out.folder = input.folder === null ? null : checkFolder(input.folder, where);
  for (const [k, [lo, hi, unit]] of Object.entries(RANGES)) {
    if (input[k] === undefined) continue;
    if (typeof input[k] !== 'number' || !(input[k] >= lo && input[k] <= hi)) bad(k, `${k} is a number from ${lo} to ${hi}, in ${unit}.`);
    out[k] = input[k];
  }
  if (input.level !== undefined) { if (typeof input.level !== 'boolean') bad('level', 'level is true (bring the film to its loudness) or false (leave the sound as it is).'); out.level = input.level; }
  if (input.phone_mb !== undefined) out.phone_mb = phoneSize(input.phone_mb);
  if (Object.keys(out).length === 2) bad('loudness', `name at least one of ${Object.keys(START).join(', ')}.`);
  return out;
}
export function phoneSize(x) {
  if (x !== null && (typeof x !== 'number' || !(x >= 1 && x <= 20000))) throw new Refusal({ field: 'phone_mb', fix: 'phone_mb is the size of the phone copy in megabytes, from 1 to 20000, or null for none.' });
  return x;
}

// The settings of a project as the log says.
export function readSettings(db, project, into = { byProject: new Map(), last: 0 }) {
  const rows = db.prepare("SELECT id, payload FROM events WHERE id > ? AND kind = 'connector' AND actor_type = 'owner' ORDER BY id").all(into.last);
  for (const r of rows) {
    into.last = r.id;
    let p;
    try { p = JSON.parse(r.payload); } catch { continue; }
    if (p.source !== SOURCE || typeof p.project !== 'string') continue;
    const now = { ...(into.byProject.get(p.project) ?? START) };
    for (const k of Object.keys(START)) if (p[k] !== undefined) now[k] = p[k];
    into.byProject.set(p.project, now);
  }
  return into.byProject.get(project) ?? START;
}
