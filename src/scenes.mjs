// Scenes: the film as a tree. The root is the film itself (id "film"); the scenes inside it are
// whatever the owner calls them (sections, scenes, moments), at most MAX_DEPTH levels down, and
// each parent's scenes tile it in order. cut0 names no level.
//
//   scene           a node: its parent and place, its name, and its cut (what it plays when nothing
//                   is picked: pieces of a Final Cut project's timeline, or fixed ranges). Its key
//                   is its name as a slug, or its id when the name is class P; a record that names
//                   it by name finds it by its name's slug either way, as parts were found. A
//                   class P name is found by name only by a reader who may read class P: to
//                   anyone else it is no scene's name, and naming it gets the same answer as a name
//                   no scene has (a new scene, or the same refusal).
//   scene event     the owner's change to the tree (add, rename, split, divide, merge, boundary,
//                   order, nest, unnest, remove). Its payload carries the patch the change makes,
//                   worked out when it was asked for (scene-plan.mjs), so the views rebuild from
//                   the log alone. A scene a change ends stays, with where its material went.
//                   It names the proposal it accepts or declines, when it answers one.
//   scene_proposal  an agent's change, sp<event>, with its reason; it changes nothing until the
//                   owner accepts it
//   thread          a thread across scenes, th<event>: a name, a purpose and the scenes it spans,
//                   with one line for each (threads.mjs)
//   scene_work      the scene or thread a lane was given, written by the daemon when its token is
//                   minted or its run starts (scene-work.mjs)
//
// A decision, branch or precedent names its scene. One that names a scene no live scene has (by
// id, or by its name's key) makes it: an empty scene under the film, after the others, read inside
// the scene whose key its own extends ("intro-the-first-light" inside "intro"). Records that named a
// part before scenes existed are read the same way, so the first record to name a part makes its
// scene, sc<that event>, and a rebuild gives the same ids. No event is rewritten.
import { AsyncLocalStorage } from 'node:async_hooks';
import { asTyped } from './own-film.mjs';
import { Refusal, isStr, singleLine } from './refusal.mjs';

export const FILM = 'film';
export const WHOLE_FILM = 'whole-film';
export const MAX_DEPTH = 4;
export const SCENE_ID = /^(?:film|sc\d{1,12}(?:-\d{1,3})?)$/;
// Who is naming scenes, while an agent's call runs (door-graph.mjs): a function of a project,
// whether the caller may read class P names in it. Outside an agent's call, every name is found.
const nameReader = new AsyncLocalStorage();
export const SCENE_ACTIONS = ['add', 'rename', 'role', 'line', 'planned_after', 'split', 'divide', 'merge', 'boundary', 'order', 'nest', 'unnest', 'remove'];
export const PROPOSAL_ID = /^sp\d{1,12}$/;
export const THREAD_ID = /^th\d{1,12}$/;
export const THREAD_KINDS = Object.freeze(['song', 'clip sound', 'voice', 'look']);
export const THREAD_ACTIONS = ['add', 'rename', 'purpose', 'kind', 'span', 'unspan', 'end'];
export const ROUTE_ID = /^rt\d{1,12}$/;
export const ROUTE_ACTIONS = ['add', 'update', 'end'];
export const SCENE_KINDS = Object.freeze({ owner: ['scene', 'thread', 'prior_route', 'scene_work'], agent: ['scene_proposal', 'thread', 'film_parts', 'prior_route'], daemon: ['scene_work'] });
export const NAME_MAX = 200;

export const SCENE_VIEWS = `
CREATE TABLE IF NOT EXISTS scenes (project TEXT NOT NULL, id TEXT NOT NULL, event INTEGER NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL,
  parent TEXT, position INTEGER, planned_after TEXT, name TEXT NOT NULL, key TEXT NOT NULL, name_key TEXT NOT NULL, class TEXT NOT NULL, status TEXT NOT NULL, cut TEXT, made TEXT NOT NULL,
  ended TEXT, carried TEXT NOT NULL DEFAULT '[]', came_from TEXT NOT NULL DEFAULT '[]',
  role TEXT, role_class TEXT, role_by TEXT, role_time TEXT, role_event INTEGER,
  line TEXT, line_class TEXT, line_by TEXT, line_time TEXT, line_event INTEGER, PRIMARY KEY (project, id));
CREATE INDEX IF NOT EXISTS scenes_parent ON scenes (project, parent, status);
CREATE INDEX IF NOT EXISTS scenes_key ON scenes (project, name_key, status);
CREATE TABLE IF NOT EXISTS scene_changes (event INTEGER PRIMARY KEY, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL, action TEXT NOT NULL,
  class TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scene_proposals (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  action TEXT NOT NULL, status TEXT NOT NULL, answer INTEGER, class TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS scene_proposals_project ON scene_proposals (project, status, event);
CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  name TEXT NOT NULL, purpose TEXT, kind TEXT, status TEXT NOT NULL, class TEXT NOT NULL, spans TEXT NOT NULL, changed TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS threads_project ON threads (project, event);
CREATE TABLE IF NOT EXISTS prior_routes (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  name TEXT NOT NULL, sequence TEXT, duration_s REAL, dropped_at TEXT NOT NULL, why TEXT NOT NULL, pieces TEXT NOT NULL, status TEXT NOT NULL,
  class TEXT NOT NULL, changed TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS prior_routes_project ON prior_routes (project, event);
CREATE TABLE IF NOT EXISTS scene_work (event INTEGER PRIMARY KEY, time TEXT NOT NULL, project TEXT NOT NULL, lane TEXT NOT NULL, scene TEXT, thread TEXT,
  run TEXT, by TEXT);
CREATE INDEX IF NOT EXISTS scene_work_lane ON scene_work (lane, event);
`;
export const SCENE_TABLES = ['scenes', 'scene_changes', 'scene_proposals', 'threads', 'prior_routes', 'scene_work'];

// A scene's name as a key: "Intro: the first light" becomes "intro-the-first-light". The key is the
// whole name, in any script: letters, digits and the marks of a script are kept, the accents of the
// Latin alphabet are dropped and every other run becomes one "-". Names that are the same text once
// normalised share a key; no two other names do, however long.
export function sceneKey(s) {
  return String(asTyped(s) ?? '').normalize('NFKC').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+|-+$/g, '').normalize('NFC');
}
// The one line a name is kept as.
export const cleanName = (s, max = NAME_MAX) => singleLine(asTyped(s), max);
// The key a scene is shown by: its id when its name is class P.
const keyFor = (id, name, cls) => (cls === 'P' ? id : sceneKey(name) || id);
const nameKey = (id, name) => sceneKey(name) || id;
// The id of the nth scene one event makes.
export const newSceneId = (event, n = 1) => (n === 1 ? `sc${event}` : `sc${event}-${n}`);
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

// Whether a part was made for a version file that named none of the film's. The record of that version says
// so, which the folders cut0 follows alone write (work-folders/own-parts.mjs): no tool takes the field.
const MADE_FOR = `SELECT s.id FROM scenes s JOIN events e ON e.id = s.event
  WHERE s.project = ? AND s.made = 'named' AND e.kind = 'branch' AND json_extract(e.payload, '$.new_part') = 1`;
export const forFiles = (db, project, id) => !!db.prepare(`${MADE_FOR} AND s.id = ?`).get(project, id);
// All of them in a film, in one read.
export const allForFiles = (db, project) => new Set(db.prepare(MADE_FOR).all(project).map((r) => r.id));
// Such a part, left by a version for another one: it goes with the last of them, and says where they went.
// Not while a question stands in it.
export function leaveScene(db, ev, from, to) {
  if (from === to || !forFiles(db, ev.project, from) || rowsOf(db, ev.project, "AND parent = ? AND status = 'live'", from).length) return;
  if (db.prepare(`SELECT 1 FROM branches b LEFT JOIN branch_states s ON s.branch = b.id
    WHERE b.project = ? AND b.scene = ? AND COALESCE(s.state, '') <> 'superseded' LIMIT 1`).get(ev.project, from)) return;
  if (db.prepare('SELECT 1 FROM decisions WHERE project = ? AND scene = ? AND superseded_by IS NULL LIMIT 1').get(ev.project, from)) return;
  db.prepare("UPDATE scenes SET status = 'ended', ended = ? WHERE project = ? AND id = ? AND status = 'live'")
    .run(JSON.stringify({ action: 'name', event: ev.id, time: ev.time, into: [to] }), ev.project, from);
}

// A part that only questions made, left by the last of them as it is taken back (graph/withdraw.mjs): it goes
// with it, and so does one around it that is left the same way. Not while anything else is in it, or was
// done to it or said of it, and not while somebody else works there.
export function leaveAsked(db, ev, id) {
  for (let at = id, n = 0; at && at !== FILM && n <= MAX_DEPTH; n++) {
    const r = liveRow(db, ev.project, at);
    if (!r || !onlyAsked(db, ev, r)) return;
    db.prepare("UPDATE scenes SET status = 'ended', ended = ? WHERE project = ? AND id = ?")
      .run(JSON.stringify({ action: TAKEN_BACK, event: ev.id, time: ev.time, into: [] }), ev.project, at);
    at = r.parent;
  }
}
const TAKEN_BACK = 'withdraw';
const goneAsked = (r) => r?.status === 'ended' && json(r.ended)?.action === TAKEN_BACK;
function onlyAsked(db, ev, r) {
  const { project } = ev;
  const { id } = r;
  const has = (sql, ...a) => !!db.prepare(`${sql} LIMIT 1`).get(...a);
  if (r.made !== 'named' || r.cut || r.role || r.line || !has("SELECT 1 FROM events WHERE id = ? AND kind = 'decision'", r.event)) return false;
  if (has("SELECT 1 FROM scenes WHERE project = ? AND parent = ? AND status = 'live'", project, id)) return false;
  if (has('SELECT 1 FROM decisions WHERE project = ? AND scene = ? AND superseded_by IS NULL', project, id) || has('SELECT 1 FROM branches WHERE project = ? AND scene = ?', project, id)) return false;
  if (has("SELECT 1 FROM precedents WHERE project = ? AND scene = ? AND status IN ('standing', 'open')", project, id)) return false;
  if (has("SELECT 1 FROM posts WHERE project = ? AND superseded_by IS NULL AND json_extract(data, '$.scene') = ?", project, id)) return false;
  if (has("SELECT 1 FROM agent_asks WHERE project = ? AND scene = ? AND status <> 'taken_back'", project, id)) return false;
  const address = `cut0://scene/${project}/${id}`;
  if (has("SELECT 1 FROM claims WHERE project = ? AND subject = ? AND superseded_by IS NULL AND status <> 'rejected'", project, address) || has('SELECT 1 FROM owner_words WHERE project = ? AND subject = ?', project, address)) return false;
  if (has("SELECT 1 FROM threads t, json_each(t.spans) s WHERE t.project = ? AND t.status = 'live' AND json_extract(s.value, '$.scene') = ?", project, id)) return false;
  if (has("SELECT 1 FROM prior_routes r, json_each(r.pieces) p WHERE r.project = ? AND r.status = 'live' AND json_extract(p.value, '$.replaced_by') = ?", project, id)) return false;
  if (has('SELECT 1 FROM scene_work w WHERE w.project = ? AND w.scene = ? AND w.lane <> ? AND w.event = (SELECT max(event) FROM scene_work WHERE lane = w.lane)', project, id, ev.actor)) return false;
  // A change of other scenes that only moves this one along is none of it.
  const of = ({ scene, scenes, children, parent, after, patch }) => JSON.stringify([scene, scenes, children, parent, after, [...patch?.set ?? [], ...patch?.end ?? []].map((x) => x.id)]);
  return ![...db.prepare('SELECT data FROM scene_changes WHERE project = ? AND instr(data, ?) > 0').all(project, `"${id}"`),
    ...db.prepare("SELECT data FROM scene_proposals WHERE project = ? AND status = 'open' AND instr(data, ?) > 0").all(project, `"${id}"`)]
    .some((x) => of(json(x.data, {})).includes(`"${id}"`));
}
// Such a part, named again: it is there as before, inside the one it was in while that one is there.
function namedAgain(db, project, key, seesP) {
  const r = rowsOf(db, project, "AND name_key = ? AND status = 'ended' AND (class = 'D' OR ?) ORDER BY event", key, seesP).find(goneAsked);
  if (!r) return null;
  comesBack(db, project, r);
  return { ...r, position: null };
}
// By its id or its address. An older cut0 knows no such end: what it wrote about the part after it names it
// so, and the part is there for that again.
export function standsAgain(db, project, named) {
  const id = /^(?:cut0:\/\/scene\/[^/]+\/)?(sc[^/]+)$/.exec(typeof named === 'string' ? named : '')?.[1];
  const r = id && db.prepare("SELECT * FROM scenes WHERE project = ? AND id = ? AND status = 'ended'").get(project, id);
  if (r && goneAsked(r)) comesBack(db, project, r);
}
function comesBack(db, project, r) {
  const up = r.parent && r.parent !== FILM ? db.prepare('SELECT * FROM scenes WHERE project = ? AND id = ?').get(project, r.parent) : null;
  if (goneAsked(up)) comesBack(db, project, up);
  const parent = !up || goneAsked(up) || (up.status === 'live' && !up.cut) ? r.parent : FILM;
  db.prepare("UPDATE scenes SET status = 'live', ended = NULL, parent = ?, position = NULL WHERE project = ? AND id = ?").run(parent, project, r.id);
}

// The live scene a record names, as it is applied: by id, by its name's key, or a new scene made
// by naming it; "film" for the film as a whole ("film" or "whole-film"), null when none is named.
export function placeScene(db, project, ev, given) {
  if (!given) return null;
  const plannedAfter = typeof given.planned_after === 'string' && given.planned_after ? given.planned_after : null;
  if (given.id) {
    standsAgain(db, project, given.id);
    if (plannedAfter && plannedAfter !== given.id) {
      const cur = db.prepare("SELECT id, made, position, author FROM scenes WHERE project = ? AND id = ? AND status = 'live'").get(project, given.id);
      if (cur && cur.made === 'named' && cur.position === null && cur.author !== 'owner') {
        db.prepare('UPDATE scenes SET planned_after = ? WHERE project = ? AND id = ?').run(plannedAfter, project, cur.id);
      }
    }
    return given.id;
  }
  if (given.ref) return newSceneId(ev.id - given.ref.back, given.ref.n);
  const name = cleanName(given.name ?? '');
  const key = sceneKey(name);
  if (!key) return null;
  if (key === FILM || key === WHOLE_FILM) return FILM;
  // A record of class D finds only scenes of class D by name: a private name is not its to find.
  const hit = db.prepare("SELECT id, made, position, author FROM scenes WHERE project = ? AND name_key = ? AND status = 'live' AND (class = 'D' OR ?) ORDER BY event LIMIT 1").get(project, key, ev.class === 'P' ? 1 : 0)
    ?? namedAgain(db, project, key, ev.class === 'P' ? 1 : 0);
  if (hit) {
    if (plannedAfter && plannedAfter !== hit.id && hit.made === 'named' && hit.position === null && hit.author !== 'owner') {
      db.prepare('UPDATE scenes SET planned_after = ? WHERE project = ? AND id = ?').run(plannedAfter, project, hit.id);
    }
    return hit.id;
  }
  ensureFilm(db, project, ev);
  const sid = newSceneId(ev.id);
  const cls = ev.class === 'P' ? 'P' : 'D';
  // Inside the live scene whose key its own extends the most, as deep as the tree allows; never
  // inside a scene with a cut, which has no scenes inside it until the owner divides it, nor inside one
  // made for a version file. Such a one stands by itself (given.alone): no part of the owner's is made one
  // of others by it, and none goes into it.
  const around = given.alone ? [] : rowsOf(db, project, "AND status = 'live' AND id <> 'film' AND cut IS NULL").filter((r) => key.startsWith(`${r.name_key}-`) && !forFiles(db, project, r.id)).sort((a, b) => b.name_key.length - a.name_key.length);
  const parent = around.find((r) => depthOf(db, project, r.id) < MAX_DEPTH)?.id ?? FILM;
  db.prepare(`INSERT INTO scenes (project, id, event, time, author, parent, position, planned_after, name, key, name_key, class, status, cut, made)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'live', NULL, 'named')`).run(project, sid, ev.id, ev.time, ev.actor, parent, plannedAfter !== sid ? plannedAfter : null, name, keyFor(sid, name, cls), key, cls);
  if (given.alone) return sid;
  // Scenes named before it whose keys extend its own, not yet placed by the owner, move inside it.
  const depth = depthOf(db, project, sid);
  for (const r of rowsOf(db, project, "AND status = 'live' AND made = 'named' AND position IS NULL AND parent = ? AND id <> ?", parent, sid)) {
    if (r.name_key.startsWith(`${key}-`) && depth + 1 + heightOf(db, project, r.id) <= MAX_DEPTH) db.prepare('UPDATE scenes SET parent = ? WHERE project = ? AND id = ?').run(sid, project, r.id);
  }
  return sid;
}

// One change to the tree: the patch its payload carries, with "new:<n>" for the scenes it makes.
function applyChange(db, ev, p) {
  const project = ev.project;
  ensureFilm(db, project, ev);
  const idOf = (ref) => (typeof ref === 'string' && ref.startsWith('new:') ? newSceneId(ev.id, Number(ref.slice(4))) : ref);
  const patch = p.patch ?? {};
  for (const id of [...(patch.create ?? []).map((c) => c.parent), ...[...(patch.move ?? []), ...(patch.set ?? []), ...(patch.end ?? [])].map((x) => x.id)]) standsAgain(db, project, id);
  for (const c of patch.create ?? []) {
    const id = idOf(`new:${c.n}`);
    const cls = c.class === 'P' ? 'P' : 'D';
    const hasRole = c.role !== undefined && c.role !== null;
    const hasLine = c.line !== undefined && c.line !== null;
    const plannedAfter = c.planned_after !== undefined && c.planned_after !== null ? idOf(c.planned_after) : null;
    db.prepare(`INSERT INTO scenes (project, id, event, time, author, parent, position, planned_after, name, key, name_key, class, status, cut, made, came_from,
      role, role_class, role_by, role_time, role_event, line, line_class, line_by, line_time, line_event)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(project, id, ev.id, ev.time, ev.actor, idOf(c.parent), c.position ?? null, plannedAfter, c.name, keyFor(id, c.name, cls), nameKey(id, c.name), cls,
      c.cut ? JSON.stringify(c.cut) : null, c.made, JSON.stringify(c.from ?? []),
      hasRole ? c.role : null, hasRole ? (c.role_class === 'P' ? 'P' : 'D') : null, hasRole ? ev.actor : null, hasRole ? ev.time : null, hasRole ? ev.id : null,
      hasLine ? c.line : null, hasLine ? (c.line_class === 'P' ? 'P' : 'D') : null, hasLine ? ev.actor : null, hasLine ? ev.time : null, hasLine ? ev.id : null);
  }
  for (const m of patch.move ?? []) db.prepare('UPDATE scenes SET parent = ?, position = ? WHERE project = ? AND id = ?').run(idOf(m.parent), m.position, project, idOf(m.id));
  for (const s of patch.set ?? []) {
    const id = idOf(s.id);
    if (Object.hasOwn(s, 'cut')) db.prepare('UPDATE scenes SET cut = ? WHERE project = ? AND id = ?').run(s.cut ? JSON.stringify(s.cut) : null, project, id);
    if (Object.hasOwn(s, 'made')) db.prepare('UPDATE scenes SET made = ? WHERE project = ? AND id = ?').run(s.made, project, id);
    if (Object.hasOwn(s, 'carried')) db.prepare('UPDATE scenes SET carried = ? WHERE project = ? AND id = ?').run(JSON.stringify(s.carried), project, id);
    if (Object.hasOwn(s, 'from')) db.prepare('UPDATE scenes SET came_from = ? WHERE project = ? AND id = ?').run(JSON.stringify(s.from), project, id);
    if (Object.hasOwn(s, 'name')) {
      const cls = s.class === 'P' ? 'P' : 'D';
      db.prepare('UPDATE scenes SET name = ?, key = ?, name_key = ?, class = ? WHERE project = ? AND id = ?').run(s.name, keyFor(id, s.name, cls), nameKey(id, s.name), cls, project, id);
    }
    if (Object.hasOwn(s, 'role')) {
      const rCls = s.role === null ? null : (s.role_class === 'P' ? 'P' : 'D');
      db.prepare('UPDATE scenes SET role = ?, role_class = ?, role_by = ?, role_time = ?, role_event = ? WHERE project = ? AND id = ?')
        .run(s.role, rCls, ev.actor, ev.time, ev.id, project, id);
    }
    if (Object.hasOwn(s, 'line')) {
      const lCls = s.line === null ? null : (s.line_class === 'P' ? 'P' : 'D');
      db.prepare('UPDATE scenes SET line = ?, line_class = ?, line_by = ?, line_time = ?, line_event = ? WHERE project = ? AND id = ?')
        .run(s.line, lCls, ev.actor, ev.time, ev.id, project, id);
    }
    if (Object.hasOwn(s, 'planned_after')) {
      const pa = s.planned_after === null || s.planned_after === undefined ? null : idOf(s.planned_after);
      db.prepare('UPDATE scenes SET planned_after = ? WHERE project = ? AND id = ?').run(pa, project, id);
    }
  }
  for (const e of patch.end ?? []) {
    db.prepare("UPDATE scenes SET status = 'ended', ended = ? WHERE project = ? AND id = ?")
      .run(JSON.stringify({ action: p.action, event: ev.id, time: ev.time, into: (e.into ?? []).map(idOf) }), project, idOf(e.id));
  }
  for (const cur of patch.current ?? []) {
    const sid = idOf(cur.scene);
    const rows = db.prepare('SELECT id, data FROM branches WHERE project = ? AND scene = ? ORDER BY event').all(project, sid);
    for (const row of rows) {
      const d = JSON.parse(row.data);
      const match = cur.branch ? row.id === cur.branch : false;
      if (d.current !== match && (d.current === true || match)) {
        d.current = match;
        db.prepare('UPDATE branches SET data = ? WHERE id = ?').run(JSON.stringify(d), row.id);
      }
    }
  }
  db.prepare('INSERT INTO scene_changes (event, time, project, author, action, class, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(ev.id, ev.time, project, ev.actor, p.action, ev.class, JSON.stringify(p));
}

function applyThread(db, ev, p) {
  if (p.action === 'add') {
    db.prepare("INSERT INTO threads (id, event, time, project, author, name, purpose, kind, status, class, spans, changed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'live', ?, ?, ?)")
      .run(ev.ref, ev.id, ev.time, ev.project, ev.actor, p.name, p.purpose ?? null, p.kind ?? null, ev.class, JSON.stringify(p.spans ?? []), ev.time);
    return;
  }
  const t = db.prepare('SELECT * FROM threads WHERE id = ?').get(p.thread);
  if (!t) return;
  let spans = json(t.spans, []);
  if (p.action === 'span') for (const sp of p.spans) spans = [...spans.filter((x) => x.scene !== sp.scene), sp];
  if (p.action === 'unspan') spans = spans.filter((x) => !p.scenes.includes(x.scene));
  db.prepare('UPDATE threads SET name = ?, purpose = ?, kind = ?, status = ?, class = ?, spans = ?, changed = ? WHERE id = ?').run(
    p.action === 'rename' ? p.name : t.name, p.action === 'purpose' ? p.purpose : t.purpose,
    p.action === 'kind' ? (p.kind ?? null) : t.kind, p.action === 'end' ? 'ended' : t.status,
    ev.class === 'P' ? 'P' : t.class, JSON.stringify(spans), ev.time, t.id);
}

function applyPriorRoute(db, ev, p) {
  const resolvePieces = (list) => (list ?? []).map((pc) => {
    const { replaced_by_ref, ...rest } = pc;
    const replaced_by = replaced_by_ref && Number.isInteger(replaced_by_ref.back) && replaced_by_ref.back > 0 && Number.isInteger(replaced_by_ref.n) && replaced_by_ref.n > 0
      ? newSceneId(ev.id - replaced_by_ref.back, replaced_by_ref.n)
      : (rest.replaced_by ?? null);
    return {
      name: rest.name,
      sequence: rest.sequence ?? null,
      duration_s: rest.duration_s ?? null,
      replaced_by,
      why: rest.why ?? null,
    };
  });
  if (p.action === 'add') {
    db.prepare(`INSERT INTO prior_routes (id, event, time, project, author, name, sequence, duration_s, dropped_at, why, pieces, status, class, changed)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?, ?)`).run(
      ev.ref, ev.id, ev.time, ev.project, ev.actor, p.name, p.sequence ?? null, p.duration_s ?? null,
      p.dropped_at ?? ev.time, p.why, JSON.stringify(resolvePieces(p.pieces)), ev.class, ev.time,
    );
    return;
  }
  const r = db.prepare('SELECT * FROM prior_routes WHERE id = ?').get(p.route);
  if (!r) return;
  if (p.action === 'end') {
    db.prepare("UPDATE prior_routes SET status = 'ended', changed = ? WHERE id = ?").run(ev.time, r.id);
    return;
  }
  const name = Object.hasOwn(p, 'name') ? p.name : r.name;
  const sequence = Object.hasOwn(p, 'sequence') ? p.sequence : r.sequence;
  const duration_s = Object.hasOwn(p, 'duration_s') ? p.duration_s : r.duration_s;
  const dropped_at = Object.hasOwn(p, 'dropped_at') ? p.dropped_at : r.dropped_at;
  const why = Object.hasOwn(p, 'why') ? p.why : r.why;
  const pieces = Object.hasOwn(p, 'pieces') ? JSON.stringify(resolvePieces(p.pieces)) : r.pieces;
  const cls = Object.hasOwn(p, 'class') ? p.class : (ev.class === 'P' ? 'P' : r.class);
  db.prepare('UPDATE prior_routes SET name = ?, sequence = ?, duration_s = ?, dropped_at = ?, why = ?, pieces = ?, class = ?, changed = ? WHERE id = ?')
    .run(name, sequence, duration_s, dropped_at, why, pieces, cls, ev.time, r.id);
}

export function applyScenes(db, ev, p) {
  if (ev.kind === 'scene_work') {
    db.prepare('INSERT INTO scene_work (event, time, project, lane, scene, thread, run, by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(ev.id, ev.time, ev.project, p.lane, p.scene ?? null, p.thread ?? null, p.run ?? null, p.by ?? null);
    return true;
  }
  if (ev.kind === 'thread') {
    applyThread(db, ev, p);
    return true;
  }
  if (ev.kind === 'prior_route') {
    applyPriorRoute(db, ev, p);
    return true;
  }
  if (ev.kind === 'scene_proposal') {
    db.prepare("INSERT INTO scene_proposals (id, event, time, project, author, action, status, answer, class, data) VALUES (?, ?, ?, ?, ?, ?, 'open', NULL, ?, ?)")
      .run(ev.ref, ev.id, ev.time, ev.project, ev.actor, p.action, ev.class, JSON.stringify(p));
    return true;
  }
  if (ev.kind === 'film_parts') {
    applyChange(db, ev, p);
    return true;
  }
  if (ev.kind !== 'scene') return false;
  if (!p.declines) applyChange(db, ev, p);
  if (p.accepts) db.prepare("UPDATE scene_proposals SET status = 'accepted', answer = ? WHERE id = ?").run(ev.id, p.accepts);
  if (p.declines) db.prepare("UPDATE scene_proposals SET status = 'declined', answer = ? WHERE id = ?").run(ev.id, p.declines);
  return true;
}

// What a record's payload names as its scene: an id, the name of the scene it makes, or the part
// it named before scenes existed.
export function sceneGiven(p) {
  const pa = typeof p.planned_after === 'string' && p.planned_after ? { planned_after: p.planned_after } : {};
  if (p.scene) return { id: p.scene, ...pa };
  if (p.scene_ref && Number.isInteger(p.scene_ref.back) && p.scene_ref.back > 0 && Number.isInteger(p.scene_ref.n) && p.scene_ref.n > 0) {
    return { ref: p.scene_ref, ...pa };
  }
  const name = p.scene_name ?? p.part_label ?? p.part;
  return name ? { name, ...pa, ...(p.new_part === true ? { alone: true } : {}) } : null;
}

// Whether owner authority has locked the scenes of `project` against an agent's film_parts write:
// true (returning a plain description) whenever the owner has written any scene event, owns a
// non-root scene, or has attached an owner precedent (pick, note, rejection, rule, delegation),
// claim verdict, owner_words, or live owner thread to any live final-cut scene (or any scene in
// `extraIds`) that film_parts would end or replace.
export function ownerSceneLock(db, project, extraIds = []) {
  if (typeof project !== 'string' || !project) return null;
  // Owner-signed setting `agent.film_parts = true` explicitly delegates film_parts access for this project (or All Films unless overridden).
  const delegated = db.prepare("SELECT value FROM settings WHERE project = ? AND name = 'agent.film_parts'").get(project)
    ?? db.prepare("SELECT value FROM settings WHERE project = '*' AND name = 'agent.film_parts'").get();
  if (delegated) {
    try { if (JSON.parse(delegated.value) === true) return null; } catch { /* ignore malformed */ }
  }
  // An auto-imported film arrangement marked `imported: true` is not an owner ruling and does not
  // lock connected film lanes out of film_parts unless the owner later arranges or rules on scenes.
  if (
    db.prepare("SELECT 1 FROM events WHERE project = ? AND actor_type = 'owner' AND kind = 'scene' AND COALESCE(json_extract(payload, '$.imported'), 0) <> 1 LIMIT 1").get(project)
    || db.prepare("SELECT 1 FROM scene_changes WHERE project = ? AND author = 'owner' AND COALESCE(json_extract(data, '$.imported'), 0) <> 1 LIMIT 1").get(project)
    || db.prepare("SELECT 1 FROM scenes s WHERE s.project = ? AND s.id <> 'film' AND s.author = 'owner' AND NOT EXISTS (SELECT 1 FROM scene_changes sc WHERE sc.event = s.event AND COALESCE(json_extract(sc.data, '$.imported'), 0) = 1) LIMIT 1").get(project)
  ) {
    return `the scenes of work ${project}`;
  }
  const liveRows = db.prepare("SELECT id, parent, event, made, cut FROM scenes WHERE project = ? AND status = 'live' AND id <> 'film'").all(project);
  const filmEvents = new Set(db.prepare("SELECT event FROM scene_changes WHERE project = ? AND action = 'film'").all(project).map((r) => r.event));
  const kids = new Map();
  for (const r of liveRows) if (r.parent) kids.set(r.parent, [...(kids.get(r.parent) ?? []), r.id]);
  const target = new Set();
  const addSub = (id, d = 0) => {
    if (d > 8 || typeof id !== 'string' || !id || id === FILM || target.has(id)) return;
    target.add(id);
    for (const k of kids.get(id) ?? []) addSub(k, d + 1);
  };
  for (const id of extraIds) addSub(id);
  for (const r of liveRows) {
    let hasFc = r.made === 'final-cut' || filmEvents.has(r.event);
    if (!hasFc && r.cut) {
      try { hasFc = JSON.parse(r.cut)?.pieces?.some((x) => x.kind === 'final-cut'); } catch { /* ignore */ }
    }
    if (hasFc) addSub(r.id);
  }
  if (!target.size) return null;
  const ids = [...target];
  const ph = ids.map(() => '?').join(',');
  const subjects = ids.map((id) => `cut0://scene/${project}/${id}`);
  if (
    db.prepare(`SELECT 1 FROM precedents WHERE project = ? AND author = 'owner' AND (scene IN (${ph}) OR decision IN (SELECT id FROM decisions WHERE project = ? AND scene IN (${ph}))) LIMIT 1`).get(project, ...ids, project, ...ids)
    || db.prepare(`SELECT 1 FROM claims WHERE project = ? AND verdict_event IS NOT NULL AND subject IN (${ph}) LIMIT 1`).get(project, ...subjects)
    || db.prepare(`SELECT 1 FROM owner_words WHERE project = ? AND author = 'owner' AND subject IN (${ph}) LIMIT 1`).get(project, ...subjects)
    || db.prepare(`SELECT 1 FROM branch_states bs JOIN branches b ON b.id = bs.branch WHERE b.project = ? AND (bs.owner_event IS NOT NULL OR bs.verdict_owner_event IS NOT NULL) AND b.scene IN (${ph}) LIMIT 1`).get(project, ...ids)
  ) {
    return `the scenes of work ${project}`;
  }
  for (const t of db.prepare("SELECT spans FROM threads WHERE project = ? AND author = 'owner' AND status = 'live'").all(project)) {
    const spans = json(t.spans, []);
    if (Array.isArray(spans) && spans.some((sp) => target.has(sp?.scene))) return `the scenes of work ${project}`;
  }
  for (const r of db.prepare("SELECT pieces FROM prior_routes WHERE project = ? AND author = 'owner' AND status = 'live'").all(project)) {
    const pieces = json(r.pieces, []);
    if (Array.isArray(pieces) && pieces.some((pc) => target.has(pc?.replaced_by))) return `the scenes of work ${project}`;
  }
  return null;
}

const sceneOut = (r) => r && {
  project: r.project, id: r.id, event: r.event, time: r.time, author: r.author, parent: r.parent, position: r.position, planned_after: r.planned_after ?? null, name: r.name, key: r.key,
  class: r.class, status: r.status, cut: json(r.cut), made: r.made, ended: json(r.ended), carried: json(r.carried, []), from: json(r.came_from, []),
  role: r.role ?? null, role_class: r.role_class ?? null, role_by: r.role_by ?? null, role_time: r.role_time ?? null, role_event: r.role_event ?? null,
  line: r.line ?? null, line_class: r.line_class ?? null, line_by: r.line_by ?? null, line_time: r.line_time ?? null, line_event: r.line_event ?? null,
};

const threadOut = (r) => r && {
  id: r.id, project: r.project, event: r.event, time: r.time, author: r.author, name: r.name, purpose: r.purpose, kind: r.kind ?? null, status: r.status, class: r.class,
  spans: json(r.spans, []), changed: r.changed,
};
const priorRouteOut = (r) => r && {
  id: r.id, project: r.project, event: r.event, time: r.time, author: r.author, name: r.name, sequence: r.sequence ?? null,
  duration_s: r.duration_s ?? null, dropped_at: r.dropped_at, why: r.why, pieces: json(r.pieces, []), status: r.status,
  class: r.class, changed: r.changed,
};
const proposalOut = (r) => r && {
  ...json(r.data), id: r.id, project: r.project, event: r.event, time: r.time, author: r.author, action: r.action, status: r.status, answer: r.answer, class: r.class,
};

// The store's side: the scenes read back, and an agent's proposals.
export function sceneStore({ db, tx, append }) {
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
  // the film, the scenes inside it, and the scenes they came from (ended by a change).
  function around(project, id) {
    const out = under(project, id);
    for (let r = get('SELECT * FROM scenes WHERE project = ? AND id = ?', project, id ?? FILM), n = 0; r && n < 8; r = r.parent ? get('SELECT * FROM scenes WHERE project = ? AND id = ?', project, r.parent) : null, n++) out.add(r.id);
    const from = [...out];
    for (let i = 0; i < from.length && i < 500; i++) {
      const r = get('SELECT came_from FROM scenes WHERE project = ? AND id = ?', project, from[i]);
      for (const f of json(r?.came_from, [])) if (!out.has(f)) { out.add(f); from.push(f); }
    }
    return out;
  }
  // The scenes a change ended whose material is now in these, and the ones before them.
  function before(project, ids) {
    const out = new Set();
    const queue = [...ids];
    for (let i = 0; i < queue.length && i < 2000; i++) {
      const r = get('SELECT came_from FROM scenes WHERE project = ? AND id = ?', project, queue[i]);
      for (const f of json(r?.came_from, [])) if (!out.has(f)) { out.add(f); queue.push(f); }
    }
    return out;
  }
  const self = {
    scenesBefore: before,
    sceneRows: (project) => rowsOf(db, project, 'ORDER BY event, id').map(sceneOut),
    sceneRow: (project, id) => sceneOut(get('SELECT * FROM scenes WHERE project = ? AND id = ?', project, id)),
    sceneForFiles: (project, id) => forFiles(db, project, id),
    // Whether the owner said or did anything on a scene or a version in it since it was made: a pick, a
    // note, a name. A change of other scenes that moves this one along, or names it to say where, is none.
    ownerSpokeOn(project, id) {
      const ids = [id, ...all('SELECT id FROM branches WHERE project = ? AND scene = ?', project, id).map((b) => b.id)];
      const named = new RegExp(`(?<![A-Za-z0-9])(?:${ids.join('|')})(?![A-Za-z0-9-])`);
      const of = ({ scene, scenes, children, parent, patch }) => JSON.stringify([scene, scenes, children, parent, [...patch.set ?? [], ...patch.end ?? []].map((x) => x.id)]);
      return all("SELECT ref, payload FROM events WHERE project = ? AND actor_type = 'owner' AND id > (SELECT event FROM scenes WHERE project = ? AND id = ?)", project, project, id)
        .some((e) => ids.includes(e.ref) || (named.test(e.payload) && (!e.payload.includes('"patch"') || !json(e.payload).patch || named.test(of(json(e.payload))))));
    },
    scenesForFiles: (project) => allForFiles(db, project),
    scenesUnder: under,
    scenesAround: around,
    // Runs fn as a reader that may read class P names where seesPrivate(project) says so.
    namedBy: (seesPrivate, fn) => nameReader.run(seesPrivate, fn),
    // Whether the reader naming scenes now may read class P names in a project.
    seesPrivateNames: (project) => { const names = nameReader.getStore(); return !names || !!names(project); },
    // The scene a record names, before it is written: { id } of a live scene (by id or key), or
    // { name } for one the record makes. An ended scene is refused with where its material went.
    sceneFor(project, value, field = 'scene') {
      if (value === undefined || value === null) return null;
      if (!isStr(value) || value.length > NAME_MAX) throw new Refusal({ field, fix: `${field} is a scene's id ("sc12"), its key, or a new scene's name, up to ${NAME_MAX} characters; "film" for the whole film.` });
      const v = value.trim();
      if (SCENE_ID.test(v) && v !== FILM) {
        const r = get('SELECT * FROM scenes WHERE project = ? AND id = ?', project, v);
        if (!r) throw new Refusal({ field, fix: `no scene ${v} in project ${project}: read cut0://story/${project} for its scenes.` }, 404);
        // One that went with its question is named by its name, which brings it back.
        if (goneAsked(r) && (r.class !== 'P' || self.seesPrivateNames(project))) return self.sceneFor(project, r.name, field);
        if (r.status !== 'live') {
          const into = json(r.ended)?.into ?? [];
          throw new Refusal({ field, fix: `${v} was ended by a ${json(r.ended)?.action} change${into.length ? `; its material is in ${into.join(', ')}: name one of those.` : ': name a live scene.'}` }, 409);
        }
        return { id: v };
      }
      const key = sceneKey(v);
      if (!key) throw new Refusal({ field, fix: `${field} has no letters or digits to name a scene by.` });
      if (key === FILM || key === WHOLE_FILM) return { id: FILM };
      const names = nameReader.getStore();
      const hits = all("SELECT id FROM scenes WHERE project = ? AND name_key = ? AND status = 'live' AND (class = 'D' OR ?) ORDER BY event", project, key, !names || names(project) ? 1 : 0);
      if (hits.length > 1) throw new Refusal({ field, fix: `${hits.length} scenes are named ${key}: name one by its id (${hits.map((h) => h.id).join(', ')}).` }, 409);
      return hits.length ? { id: hits[0].id } : { name: cleanName(v) };
    },
    // An agent's change, worked out by scene-plan.mjs: { action, fields, patch, class } and its reason.
    addSceneProposal(env, project, plan, reason) {
      const { ref } = tx(() => append({ ...env, project, ref: (id) => `sp${id}`, class: plan.class }, 'scene_proposal', { action: plan.action, ...plan.fields, patch: plan.patch, reason }));
      return proposalOut(get('SELECT * FROM scene_proposals WHERE id = ?', ref));
    },
    // An agent's grouping of Final Cut projects into parts and versions (film_parts tool): writes
    // the scenes, each version as a branch, and each part's role as a scene.role claim in one tx.
    addFilmParts(env, project, plan) {
      return tx(() => {
        const payload = {
          action: 'film', ...plan.fields, patch: plan.patch,
          ...(plan.touched_scenes?.length ? { touched_scenes: plan.touched_scenes } : {}),
        };
        const ev = append({ ...env, project, ref: null, class: plan.class }, 'film_parts', payload);
        const sceneOf = (item) => item.scene ?? newSceneId(ev.id, item.newN ?? (item.partIndex + 1));
        const created = (plan.patch.create ?? []).map((c) => ({ id: newSceneId(ev.id, c.n), name: c.name, current: c.cut?.pieces?.[0]?.sequence ?? null }));
        const scenes = [...created];
        if (plan.patch_mode && plan.touched_scenes?.length) {
          const seen = new Set(scenes.map((s) => s.id));
          for (const sid of plan.touched_scenes) {
            if (seen.has(sid)) continue;
            const row = get('SELECT id, name, class, cut FROM scenes WHERE project = ? AND id = ?', project, sid);
            if (!row) continue;
            seen.add(sid);
            const cut = json(row.cut);
            const seesP = self.seesPrivateNames(project);
            scenes.push({ id: row.id, name: row.class === 'P' && !seesP ? null : row.name, current: cut?.pieces?.[0]?.sequence ?? null });
          }
        }
        const branches = [];
        for (const b of plan.branches ?? []) {
          const scene = sceneOf(b);
          const ref = append(
            { ...env, project, ref: (id) => `b${id}`, class: b.class, about: b.about ?? undefined },
            'branch',
            { scene, ...b.payload },
          ).ref;
          branches.push({ id: ref, scene, sequence: b.payload.sequence ?? null, current: b.payload.current === true });
        }
        const claims = [];
        for (const r of plan.roles ?? []) {
          const scene = sceneOf(r);
          const ref = append(
            { ...env, project, ref: (id) => `c${id}`, class: r.class },
            'claim',
            { subject: `cut0://scene/${project}/${scene}`, predicate: 'scene.role', value: r.text, confidence: 0.8, basis: 'judged', how: 'film_parts', evidence: [], supersedes: null },
          ).ref;
          claims.push({ id: ref, scene, role: r.text });
        }
        for (const l of plan.lines ?? []) {
          const scene = sceneOf(l);
          const ref = append(
            { ...env, project, ref: (id) => `c${id}`, class: l.class },
            'claim',
            { subject: `cut0://scene/${project}/${scene}`, predicate: 'scene.line', value: l.text, confidence: 0.8, basis: 'judged', how: 'film_parts', evidence: [], supersedes: null },
          ).ref;
          claims.push({ id: ref, scene, line: l.text });
        }
        const prior_routes = [];
        for (const rt of plan.prior_routes ?? []) {
          const pieces = rt.payload.pieces.map((pc) => {
            const { replaced_by_part, ...rest } = pc;
            return { ...rest, replaced_by: Number.isInteger(replaced_by_part) ? newSceneId(ev.id, replaced_by_part + 1) : (rest.replaced_by ?? null) };
          });
          const ref = append(
            { ...env, project, ref: (id) => `rt${id}`, class: rt.class },
            'prior_route',
            { ...rt.payload, pieces },
          ).ref;
          prior_routes.push({ id: ref, name: rt.payload.name });
        }
        if (plan.premise !== undefined) {
          append({ ...env, project, ref: project, class: 'D' }, 'project_premise', { premise: plan.premise });
        }
        return { event: ev.id, scenes, branches, claims, prior_routes, ...(plan.premise !== undefined ? { premise: plan.premise } : {}) };
      });
    },
    listSceneProposals: (project, { status } = {}) => all(`SELECT * FROM scene_proposals WHERE project = ? ${status ? 'AND status = ?' : ''} ORDER BY event`, ...(status ? [project, status] : [project])).map(proposalOut),
    getSceneProposal: (id) => proposalOut(get('SELECT * FROM scene_proposals WHERE id = ?', id)),
    // A thread change, worked out by threads.mjs: { ref, class, payload }.
    addThread(env, project, change) {
      const { ref } = tx(() => append({ ...env, project, ref: change.ref, class: change.class }, 'thread', change.payload));
      return threadOut(get('SELECT * FROM threads WHERE id = ?', ref));
    },
    getThread: (id) => threadOut(get('SELECT * FROM threads WHERE id = ?', id)),
    listThreads: (project) => all('SELECT * FROM threads WHERE project = ? ORDER BY event', project).map(threadOut),
    addPriorRoute(env, project, change) {
      const { ref } = tx(() => append({ ...env, project, ref: change.ref, class: change.class }, 'prior_route', change.payload));
      return priorRouteOut(get('SELECT * FROM prior_routes WHERE id = ?', ref));
    },
    getPriorRoute: (id) => priorRouteOut(get('SELECT * FROM prior_routes WHERE id = ?', id)),
    listPriorRoutes: (project) => all('SELECT * FROM prior_routes WHERE project = ? ORDER BY event', project).map(priorRouteOut),
    // The scenes a thread spans now: each span's scene, or the live scenes its material went to.
    liveSpans(project, spans) {
      const out = [];
      const seen = new Set();
      const walk = (id, line, n) => {
        const r = id === FILM ? { id, status: 'live' } : get('SELECT status, ended FROM scenes WHERE project = ? AND id = ?', project, id);
        if (!r || n > 50) return;
        if (r.status === 'live') {
          if (!seen.has(id)) { seen.add(id); out.push({ scene: id, ...(line ? { line } : {}) }); }
          return;
        }
        for (const x of json(r.ended)?.into ?? []) walk(x, line, n + 1);
      };
      for (const sp of spans) walk(sp.scene, sp.line, 0);
      return out;
    },
    // The live threads that span a scene, or a scene around it.
    threadsOver(project, scene) {
      const up = new Set();
      for (let r = get('SELECT id, parent FROM scenes WHERE project = ? AND id = ?', project, scene ?? FILM), n = 0; r && n < 8; r = r.parent ? get('SELECT id, parent FROM scenes WHERE project = ? AND id = ?', project, r.parent) : null, n++) up.add(r.id);
      return all("SELECT id, spans FROM threads WHERE project = ? AND status = 'live' ORDER BY event", project)
        .filter((t) => self.liveSpans(project, json(t.spans, [])).some((sp) => up.has(sp.scene))).map((t) => t.id);
    },
    // The daemon's note of the scene or thread a lane was given, and the newest one of a lane.
    noteWork(env, { lane, project, scene = null, thread = null, run = null, by = null }) {
      return tx(() => append({ ...env, project, ref: lane, class: 'D' }, 'scene_work', { lane, ...(scene ? { scene } : {}), ...(thread ? { thread } : {}), ...(run ? { run } : {}), ...(by ? { by } : {}) }));
    },
    workOf: (lane) => get('SELECT * FROM scene_work WHERE lane = ? ORDER BY event DESC LIMIT 1', lane) ?? null,
    listWork: (project) => all('SELECT * FROM scene_work WHERE project = ? ORDER BY event', project),
    sceneChanges: (project) => all('SELECT * FROM scene_changes WHERE project = ? ORDER BY event', project).map((r) => ({ ...r, data: json(r.data) })),
  };
  return self;
}
