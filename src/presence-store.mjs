// Owner-local naming for unnamed face clusters (`person-1`, `person-2`, ...), people referenced
// in range facts, and GPS place cells (`37.8,-122.4`). Stored as owner-only hash-chained
// `person_name` and `place_name` events (default class P so names stay with the owner unless
// share.private is explicitly enabled). Zero hardcoded people or places.
//
// A name of somebody whose face was found is kept with that face (people.mjs) under a key of its own:
// the number of a person moves as footage comes in. `person_link` is what the owner said of two people
// besides their names, with the faces he said it of: that they are one, or that they are not, or that he
// was asked who somebody is and will not say now.
import { Refusal, isStr, singleLine } from './refusal.mjs';

export const PERSON_NAME_KINDS = Object.freeze({ owner: ['person_name', 'place_name', 'person_link'] });
export const PERSON_NAME_VIEWS = `
CREATE TABLE IF NOT EXISTS person_names (
  project TEXT NOT NULL,
  person TEXT NOT NULL,
  name TEXT,
  letter TEXT,
  class TEXT NOT NULL,
  by TEXT NOT NULL,
  time TEXT NOT NULL,
  event INTEGER NOT NULL,
  faces TEXT,
  PRIMARY KEY (project, person)
);
CREATE TABLE IF NOT EXISTS person_links (
  event INTEGER PRIMARY KEY,
  project TEXT NOT NULL,
  time TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS place_names (
  project TEXT NOT NULL,
  cell TEXT NOT NULL,
  name TEXT,
  class TEXT NOT NULL,
  by TEXT NOT NULL,
  time TEXT NOT NULL,
  event INTEGER NOT NULL,
  PRIMARY KEY (project, cell)
);
`;
export const PERSON_NAME_TABLES = ['person_names', 'place_names', 'person_links'];

const PERSON_KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const CELL_KEY = /^-?\d{1,3}\.\d,-?\d{1,3}\.\d$/;
const NAME_MAX = 120;

// The face somebody was shown by: { asset, t, box }, as a read gives it. Null when none is given.
export function checkFace(v) {
  if (v === undefined || v === null) return null;
  const bad = () => { throw new Refusal({ field: 'face', fix: 'face is the one you saw, as the read gave it: {"asset", "t", "box"?}.' }); };
  if (typeof v !== 'object' || Array.isArray(v) || !/^a[0-9a-f]{16}$/.test(v.asset) || !Number.isFinite(v.t) || v.t < 0) bad();
  if (v.box !== undefined && v.box !== null && !(Array.isArray(v.box) && v.box.length === 4 && v.box.every(Number.isFinite))) bad();
  return { asset: v.asset, t: v.t, ...(v.box ? { box: v.box } : {}) };
}

export function checkPersonNameInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Refusal({ field: 'person', fix: 'send { project, person, name?, letter?, class? }.' });
  }
  const rawPerson = typeof input.person === 'string' ? input.person.trim().toLowerCase() : '';
  if (!rawPerson || !PERSON_KEY.test(rawPerson)) {
    throw new Refusal({ field: 'person', fix: 'person is an id like "person-1" (lowercase letters, digits, dots, dashes, underscores, up to 64 characters).' });
  }
  let name = null;
  if (input.name !== null && input.name !== undefined) {
    if (!isStr(input.name) || !input.name.trim() || input.name.trim().length > NAME_MAX) {
      throw new Refusal({ field: 'name', fix: `name is plain text of 1 to ${NAME_MAX} characters, or null to clear.` });
    }
    name = singleLine(input.name, NAME_MAX);
  }
  let letter = undefined;
  if (input.letter !== undefined) {
    if (input.letter === null || input.letter === '') {
      letter = null;
    } else if (isStr(input.letter) && /^[A-Za-z]$/.test(input.letter.trim())) {
      letter = input.letter.trim().toUpperCase();
    } else {
      throw new Refusal({ field: 'letter', fix: 'letter is a single letter A to Z (e.g. "A".."H") for agents, or null to clear.' });
    }
  }
  const cls = input.class === undefined || input.class === null ? 'P' : input.class;
  if (cls !== 'P' && cls !== 'D') {
    throw new Refusal({ field: 'class', fix: 'class is "P" (private to owner unless share.private is on) or "D".' });
  }
  for (const k of ['same', 'later']) if (input[k] !== undefined && typeof input[k] !== 'boolean') throw new Refusal({ field: k, fix: `${k} is true or false.` });
  return { person: rawPerson, name, letter, cls, face: checkFace(input.face) };
}

export function checkPlaceNameInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Refusal({ field: 'cell', fix: 'send { project, cell, name, class? }.' });
  }
  const rawCell = typeof input.cell === 'string' ? input.cell.trim() : '';
  if (!rawCell || !CELL_KEY.test(rawCell)) {
    throw new Refusal({ field: 'cell', fix: 'cell is a tenth-degree coordinate cell like "37.8,-122.4".' });
  }
  const [lat, lon] = rawCell.split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new Refusal({ field: 'cell', fix: 'cell latitude must be in [-90, 90] and longitude in [-180, 180].' });
  }
  const cell = `${lat.toFixed(1)},${lon.toFixed(1)}`;
  let name = null;
  if (input.name !== null && input.name !== undefined) {
    if (!isStr(input.name) || !input.name.trim() || input.name.trim().length > NAME_MAX) {
      throw new Refusal({ field: 'name', fix: `name is plain text of 1 to ${NAME_MAX} characters, or null to clear.` });
    }
    name = singleLine(input.name, NAME_MAX);
  }
  const cls = input.class === undefined || input.class === null ? 'P' : input.class;
  if (cls !== 'P' && cls !== 'D') {
    throw new Refusal({ field: 'class', fix: 'class is "P" (private to owner unless share.private is on) or "D".' });
  }
  return { cell, name, cls };
}

export function applyPersonNames(db, ev, p) {
  if (ev.kind === 'person_name') {
    const prev = db.prepare('SELECT name, letter, faces FROM person_names WHERE project = ? AND person = ?').get(ev.project, p.person);
    const nextName = p.name !== undefined ? p.name : (prev?.name ?? null);
    const nextLetter = p.letter !== undefined ? p.letter : (prev?.letter ?? null);
    const nextFaces = p.faces ? JSON.stringify(p.faces) : (prev?.faces ?? null);
    db.prepare(`INSERT OR REPLACE INTO person_names (project, person, name, letter, class, by, time, event, faces)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(ev.project, p.person, nextName, nextLetter, ev.class, ev.actor, ev.time, ev.id, nextFaces);
    return true;
  }
  if (ev.kind === 'person_link') {
    const { request, ...said } = p;
    db.prepare('INSERT OR REPLACE INTO person_links (event, project, time, data) VALUES (?, ?, ?, ?)').run(ev.id, ev.project, ev.time, JSON.stringify(said));
    return true;
  }
  if (ev.kind === 'place_name') {
    db.prepare(`INSERT OR REPLACE INTO place_names (project, cell, name, class, by, time, event)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(ev.project, p.cell, p.name ?? null, ev.class, ev.actor, ev.time, ev.id);
    return true;
  }
  return false;
}

export function personNameStore({ db }) {
  const qLinks = db.prepare('SELECT event, data FROM person_links WHERE project = ? ORDER BY event');
  const qByProject = db.prepare('SELECT project, person, name, letter, class, by, time, event, faces FROM person_names WHERE project = ? AND (name IS NOT NULL OR letter IS NOT NULL) ORDER BY person');
  const qPlacesByProject = db.prepare('SELECT project, cell, name, class, by, time, event FROM place_names WHERE project = ? AND name IS NOT NULL ORDER BY cell');
  return {
    personNameMap(project) {
      const m = new Map();
      for (const r of qByProject.all(project)) m.set(r.person, { ...r, faces: r.faces ? JSON.parse(r.faces) : null });
      return m;
    },
    // What the owner said of who is who, oldest first: { event, act: 'join' | 'part' | 'later', faces, with?, out? }.
    personLinks: (project) => qLinks.all(project).map((r) => ({ event: r.event, ...JSON.parse(r.data) })),
    placeNameMap(project) {
      const m = new Map();
      for (const r of qPlacesByProject.all(project)) m.set(r.cell, r);
      return m;
    },
  };
}
