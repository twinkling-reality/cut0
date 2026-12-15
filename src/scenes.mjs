// Scenes: the film as a tree. The root is the film itself (id "film"); the scenes inside it are
// whatever the owner calls them (sections, scenes, moments), at most MAX_DEPTH levels down, and
// each parent's scenes tile it in order. cut0 names no level.
//
//   scene           a node: its parent and place, its name, and its cut (what it plays when nothing
//                   is picked: pieces of a Final Cut project's timeline, or fixed ranges). Its key
//                   is its name as a slug, or its id when the name is class P; a record that names
//
// A decision, branch or precedent names its scene. One that names a scene no live scene has (by
// id, or by its name's key) makes it: an empty scene under the film, after the others, read inside
// part before scenes existed are read the same way, so the first record to name a part makes its
// scene, sc<that event>, and a rebuild gives the same ids. No event is rewritten.
import { Refusal, isStr } from './refusal.mjs';

export const FILM = 'film';
export const WHOLE_FILM = 'whole-film';
export const MAX_DEPTH = 4;
export const SCENE_ID = /^(?:film|sc\d{1,12}(?:-\d{1,3})?)$/;
export const NAME_MAX = 200;

export const SCENE_VIEWS = `
CREATE TABLE IF NOT EXISTS scenes (project TEXT NOT NULL, id TEXT NOT NULL, event INTEGER NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL,
  parent TEXT, position INTEGER, name TEXT NOT NULL, key TEXT NOT NULL, name_key TEXT NOT NULL, class TEXT NOT NULL, status TEXT NOT NULL, cut TEXT, made TEXT NOT NULL,
  ended TEXT, carried TEXT NOT NULL DEFAULT '[]', came_from TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (project, id));
CREATE INDEX IF NOT EXISTS scenes_parent ON scenes (project, parent, status);
CREATE INDEX IF NOT EXISTS scenes_key ON scenes (project, name_key, status);
`;
export const SCENE_TABLES = ['scenes'];

// whole name, in any script: letters, digits and the marks of a script are kept, the accents of the
// Latin alphabet are dropped and every other run becomes one "-". Names that are the same text once
// normalised share a key; no two other names do, however long.
export function sceneKey(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+|-+$/g, '').normalize('NFC');
}
// The one line a name is kept as.
export const cleanName = (s, max = NAME_MAX) => (typeof s === 'string' ? s.normalize('NFKC').replace(/\p{C}+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).replace(/[\ud800-\udbff]$/, '').trim() : '');
// The key a scene is shown by: its id when its name is class P.
const keyFor = (id, name, cls) => (cls === 'P' ? id : sceneKey(name) || id);
const nameKey = (id, name) => sceneKey(name) || id;
const newSceneId = (event) => `sc${event}`;
const json = (s, dflt = null) => (s === null || s === undefined ? dflt : JSON.parse(s));

function rowsOf(db, project, where = '', ...args) {
  return db.prepare(`SELECT * FROM scenes WHERE project = ? ${where}`).all(project, ...args);
}
function liveRow(db, project, id) {
  return db.prepare("SELECT * FROM scenes WHERE project = ? AND id = ? AND status = 'live'").get(project, id) ?? null;
}
function depthOf(db, project, id) {
  let d = 0;
  for (let r = liveRow(db, project, id); r && r.parent; r = liveRow(db, project, r.parent)) d++;
  return d;
}
// How many levels the scenes inside a scene go down.
function heightOf(db, project, id, guard = 0) {
  if (guard > MAX_DEPTH + 1) return guard;
  const kids = rowsOf(db, project, "AND parent = ? AND status = 'live'", id);
  return kids.length ? 1 + Math.max(...kids.map((k) => heightOf(db, project, k.id, guard + 1))) : 0;
}
function ensureFilm(db, project, ev) {
  db.prepare(`INSERT OR IGNORE INTO scenes (project, id, event, time, author, parent, position, name, key, name_key, class, status, cut, made)
    VALUES (?, 'film', ?, ?, ?, NULL, 0, '', 'film', 'film', 'D', 'live', NULL, 'film')`).run(project, ev.id, ev.time, ev.actor);
}

// The live scene a record names, as it is applied: by id, by its name's key, or a new scene made
// by naming it; "film" for the film as a whole ("film" or "whole-film"), null when none is named.
export function placeScene(db, project, ev, given) {
  if (!given) return null;
  if (given.id) return given.id;
  const name = cleanName(given.name ?? '');
  const key = sceneKey(name);
  if (!key) return null;
  if (key === FILM || key === WHOLE_FILM) return FILM;
  const hit = db.prepare("SELECT id FROM scenes WHERE project = ? AND name_key = ? AND status = 'live' ORDER BY event LIMIT 1").get(project, key);
  if (hit) return hit.id;
  ensureFilm(db, project, ev);
  const sid = newSceneId(ev.id);
  const cls = ev.class === 'P' ? 'P' : 'D';
  const around = rowsOf(db, project, "AND status = 'live' AND id <> 'film'").filter((r) => key.startsWith(`${r.name_key}-`)).sort((a, b) => b.name_key.length - a.name_key.length);
  const parent = around.find((r) => depthOf(db, project, r.id) < MAX_DEPTH)?.id ?? FILM;
  db.prepare(`INSERT INTO scenes (project, id, event, time, author, parent, position, name, key, name_key, class, status, cut, made)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'live', NULL, 'named')`).run(project, sid, ev.id, ev.time, ev.actor, parent, name, keyFor(sid, name, cls), key, cls);
  // Scenes named before it whose keys extend its own, not yet placed by the owner, move inside it.
  const depth = depthOf(db, project, sid);
  for (const r of rowsOf(db, project, "AND status = 'live' AND made = 'named' AND position IS NULL AND parent = ? AND id <> ?", parent, sid)) {
    if (r.name_key.startsWith(`${key}-`) && depth + 1 + heightOf(db, project, r.id) <= MAX_DEPTH) db.prepare('UPDATE scenes SET parent = ? WHERE project = ? AND id = ?').run(sid, project, r.id);
  }
  return sid;
}

// What a record's payload names as its scene: an id, the name of the scene it makes, or the part
// it named before scenes existed.
export function sceneGiven(p) {
  if (p.scene) return { id: p.scene };
  const name = p.scene_name ?? p.part_label ?? p.part;
  return name ? { name } : null;
}

const sceneOut = (r) => r && {
  project: r.project, id: r.id, event: r.event, time: r.time, author: r.author, parent: r.parent, position: r.position, name: r.name, key: r.key,
  class: r.class, status: r.status, cut: json(r.cut), made: r.made, ended: json(r.ended), carried: json(r.carried, []), from: json(r.came_from, []),
};

export function sceneStore({ db }) {
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  // The live scenes inside a scene, and it.
  function under(project, id) {
    const out = new Set([id ?? FILM]);
    const kids = new Map();
    for (const r of rowsOf(db, project, "AND status = 'live'")) if (r.parent) kids.set(r.parent, [...(kids.get(r.parent) ?? []), r.id]);
    const walk = (x, d) => { for (const k of kids.get(x) ?? []) if (d < 8 && !out.has(k)) { out.add(k); walk(k, d + 1); } };
    walk(id ?? FILM, 0);
    return out;
  }
  // The scenes a precedent on which reaches a lane on this scene: it, the scenes around it up to
  function around(project, id) {
    const out = under(project, id);
    for (let r = get('SELECT * FROM scenes WHERE project = ? AND id = ?', project, id ?? FILM), n = 0; r && n < 8; r = r.parent ? get('SELECT * FROM scenes WHERE project = ? AND id = ?', project, r.parent) : null, n++) out.add(r.id);
    return out;
  }
  return {
    sceneRows: (project) => rowsOf(db, project, 'ORDER BY event, id').map(sceneOut),
    sceneRow: (project, id) => sceneOut(get('SELECT * FROM scenes WHERE project = ? AND id = ?', project, id)),
    scenesUnder: under,
    scenesAround: around,
    // The scene a record names, before it is written: { id } of a live scene (by id or key), or
    // { name } for one the record makes. An ended scene is refused with where its material went.
    sceneFor(project, value, field = 'scene') {
      if (value === undefined || value === null) return null;
      if (!isStr(value) || value.length > NAME_MAX) throw new Refusal({ field, fix: `${field} is a scene's id ("sc12"), its key, or a new scene's name, up to ${NAME_MAX} characters; "film" for the whole film.` });
      const v = value.trim();
      if (SCENE_ID.test(v) && v !== FILM) {
        const r = get('SELECT * FROM scenes WHERE project = ? AND id = ?', project, v);
        if (!r) throw new Refusal({ field, fix: `no scene ${v} in project ${project}: read cut0://story/${project} for its scenes.` }, 404);
        if (r.status !== 'live') {
          const into = json(r.ended)?.into ?? [];
          throw new Refusal({ field, fix: `${v} was ended by a ${json(r.ended)?.action} change${into.length ? `; its material is in ${into.join(', ')} now` : ''}: name one of those.` }, 409);
        }
        return { id: v };
      }
      const key = sceneKey(v);
      if (!key) throw new Refusal({ field, fix: `${field} has no letters or digits to name a scene by.` });
      if (key === FILM || key === WHOLE_FILM) return { id: FILM };
      const hits = all("SELECT id FROM scenes WHERE project = ? AND name_key = ? AND status = 'live' ORDER BY event", project, key);
      if (hits.length > 1) throw new Refusal({ field, fix: `${hits.length} scenes are named ${key}: name one by its id (${hits.map((h) => h.id).join(', ')}).` }, 409);
      return hits.length ? { id: hits[0].id } : { name: cleanName(v) };
    },
  };
}
