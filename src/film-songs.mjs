// The songs of a film that lie in its work folder: files of music in a folder of songs there, or that a cut of it names. They are songs
// and not footage: no clip is made of one, so none is listed or counted among the clips, nobody's words are looked for in it, and no face
// or moment either. Each is read where it lies, never copied, changed or moved. Found and measured by work-folders/songs.mjs, as two
// records of class N, since both hold a file's name or belong to one:
//
//   song.file      { media, root, file, size, mtime, seconds, sound?, named?, broken?, gone? }  the newest of a path is what is there
//   song.measured  { media, seconds, took_s, observations: [{ name, in_s, out_s, value }], heard, failed? }
//
// media is the id its bytes have (media.mjs contentId), which is what a list writes in its `media` too. One that is also a clip of the film
// is that clip, and is left out here. Only what lies in a folder that is followed for the film now is told, and of no other film.
import path from 'node:path';
import { inside } from './media.mjs';
import { kept as keptOfFilm } from './newest.mjs';
import { inferProjectRoot } from './sent-films.mjs';
import { readSwitches } from './work-folders/settings.mjs';

export const SONG_FILE = 'song.file'; export const SONG_MEASURED = 'song.measured';
export const LEAST_S = 30; // a sound shorter than this is an effect or a sting
export const SONG_FOLDERS = Object.freeze(['songs', 'song', 'music', 'soundtrack']);
const switches = new WeakMap(); const kept = new WeakMap(); const roots = new WeakMap();

// The folders that are followed for a film now.
export function foldersOf(store, project) {
  if (!switches.has(store)) switches.set(store, { folders: new Map(), last: 0 });
  return [...readSwitches(store.db, switches.get(store)).folders].filter(([, f]) => f.on && f.project === project).map(([root]) => root);
}

// Every file of a song that is there: [{ media, root, file, path, seconds, sound, named, broken }], by name.
export function songFiles(store, project) {
  const head = store.head().hash; let of = kept.get(store); if (of?.head !== head) { of = { head, by: new Map() }; kept.set(store, of); }
  if (!of.by.has(project)) {
    const now = new Map(); const on = foldersOf(store, project);
    if (on.length) for (const r of store.db.prepare(`SELECT value FROM observations WHERE project = ? AND name = '${SONG_FILE}' ORDER BY event`).all(project)) { const v = JSON.parse(r.value); now.set(`${v.root}\0${v.file}`, v); }
    of.by.set(project, [...now.values()].filter((v) => !v.gone && on.includes(v.root)).map((v) => ({ ...v, path: path.join(v.root, v.file) })).sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true })));
  }
  return of.by.get(project);
}
// Where every such file of every film lies or lay, for the door, which lets no name of one out (door-filter.mjs).
export const songPaths = (store) => [...new Set(store.db.prepare('SELECT id FROM projects').all().flatMap(({ id }) => pathsOf(store, id)))];
const pathsOf = keptOfFilm('where the songs of a film lie or lay',
  ({ db }, project) => db.prepare(`SELECT DISTINCT json_extract(value, '$.root') AS root, json_extract(value, '$.file') AS file FROM observations WHERE project = ? AND name = '${SONG_FILE}'`).all(project).map((r) => path.join(r.root, r.file)),
  ({ db }, project, was, since) => (db.prepare(`SELECT 1 FROM events WHERE id > ? AND project = ? AND kind = 'observation' AND json_extract(payload, '$.name') = '${SONG_FILE}' LIMIT 1`).get(since, project) ? undefined : was), { say: (l) => [...l].sort() });
// The songs these are, each once: [{ media, seconds, sound, files: [path] }]. Not one that is a clip of the film, or that is held back anywhere.
export function filmSongs(store, project) {
  const by = new Map(); for (const f of songFiles(store, project)) if (f.media && !f.broken) { if (by.has(f.media)) by.get(f.media).files.push(f.path); else by.set(f.media, { media: f.media, seconds: f.seconds, sound: f.sound ?? null, files: [f.path] }); }
  return [...by.values()].filter((s) => s.seconds >= LEAST_S && !store.inProject(project, s.media) && !store.heldOf(s.media));
}
export const filmSong = (store, project, media) => filmSongs(store, project).find((s) => s.media === media) ?? null;

// What was measured of one, or null: { observations, heard, failed }.
export function songMeasured(store, project, media) {
  const row = store.db.prepare(`SELECT value FROM observations WHERE project = ? AND name = '${SONG_MEASURED}' AND json_extract(value, '$.media') = ? ORDER BY event DESC LIMIT 1`).get(project, media);
  return row ? JSON.parse(row.value) : null;
}
// Which of them were measured, without what was heard: Map(media -> { failed, took_s, seconds, voice }).
export const songsMeasured = (store, project) => new Map(store.db.prepare(`SELECT json_extract(value, '$.media') AS media, json_extract(value, '$.failed') AS failed, json_extract(value, '$.took_s') AS took_s, json_extract(value, '$.seconds') AS seconds, json_type(value, '$.heard') = 'object' AS voice FROM observations WHERE project = ? AND name = '${SONG_MEASURED}' ORDER BY event`).all(project).map((r) => [r.media, r]));

// What is known of a clip or a song, as the store lists it of a clip: whoever reads one reads the other.
export function heardOf(store, project, media) {
  if (store.inProject(project, media) || !filmSong(store, project, media)) return store.listObservations({ asset: media, project, full: true });
  return (songMeasured(store, project, media)?.observations ?? []).map((o) => ({ id: null, run: null, class: 'D', name: o.name, about: { asset: media, in_s: o.in_s, out_s: o.out_s }, value: o.value }));
}

// ---------- by their file ----------

const plain = (s) => String(s).normalize('NFC').toLowerCase().replaceAll('\\', '/').replace(/^(?:\.\/)+/, ''); const bare = (s) => s.replace(/\.[a-z0-9]{2,5}$/, '');
// The folder a film is made in, asked for once while nothing changes.
function rootOf(store, project) {
  const head = store.head().hash; let of = roots.get(store); if (of?.head !== head) { of = { head, by: new Map() }; roots.set(store, of); }
  if (!of.by.has(project)) of.by.set(project, inferProjectRoot(store, project)); return of.by.get(project);
}
// What a file is called in the work folder: its path from where the film is made, or from the folder that is followed, or null where it lies in none of them.
export function nameInFilm(store, project, file) {
  const on = foldersOf(store, project); if (typeof file !== 'string' || !inside(file, on)) return null; const root = rootOf(store, project);
  return path.relative(root && inside(root, on) && inside(file, [root]) ? root : on.filter((r) => inside(file, [r])).sort((a, b) => b.length - a.length)[0], file).split(path.sep).join('/');
}
// Where a path that somebody names would lie: { file }, or { outside } where that is in no work folder of the film.
export function placeNamed(store, project, named) {
  const on = foldersOf(store, project); if (!on.length) return {}; const root = rootOf(store, project); const bases = [...(root && inside(root, on) ? [root] : []), ...on];
  const all = path.isAbsolute(named) ? [path.resolve(named)] : bases.map((b) => path.resolve(b, named)); const files = all.filter((f) => inside(f, on) && !on.includes(f)); return files.length ? { files } : { outside: true };
}
// Which of [{ ref, files: [path] }] a name means: by its path in the work folder, else by the name of its file, each with or without its
// ending. A name of several is all of them, the nearest way of naming alone.
export function namedSongs(store, project, songs, name) {
  const at = path.isAbsolute(String(name)) ? nameInFilm(store, project, path.resolve(name)) : null; const want = plain(at ?? name); const by = new Map(songs.map((s) => [s, s.files.map((f) => plain(nameInFilm(store, project, f) ?? path.basename(f)))]));
  for (const is of [(n) => n === want, (n) => bare(n) === want, (n) => n.split('/').pop() === want, (n) => bare(n.split('/').pop()) === want]) { const hit = songs.filter((s) => by.get(s).some(is)); if (hit.length) return hit; }
  return [];
}

// Two files with the same sound, however each was written: as long, and as loud from moment to moment but for one step between them all.
export function soundsAlike(a, b) {
  if (!a?.mix || !b?.mix || a.step !== b.step || Math.abs(a.mix.length - b.mix.length) * a.step > 0.6) return false; const n = Math.min(a.mix.length, b.mix.length); if (n * a.step < 10) return false;
  for (let by = -4; by <= 4; by++) {
    const d = []; for (let i = Math.max(0, -by); i < n - Math.max(0, by); i += 3) if (a.mix[i] > -60 && b.mix[i + by] > -60) d.push(a.mix[i] - b.mix[i + by]); if (d.length < n / 6) continue;
    const mean = d.reduce((x, y) => x + y, 0) / d.length; if (Math.sqrt(d.reduce((x, y) => x + (y - mean) ** 2, 0) / d.length) < 0.8) return true;
  }
  return false;
}
