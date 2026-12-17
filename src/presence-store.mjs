// Owner-local naming for unnamed face clusters (`person-1`, `person-2`, ...), people referenced
// in range facts, and GPS place cells (`37.8,-122.4`). Stored as owner-only hash-chained
// `person_name` and `place_name` events (default class P so names stay with the owner unless
// share.private is explicitly enabled). Zero hardcoded people or places.
import { Refusal, isStr, singleLine } from './refusal.mjs';

export const PERSON_NAME_KINDS = Object.freeze({ owner: ['person_name', 'place_name'] });
export const PERSON_NAME_VIEWS = `
CREATE TABLE IF NOT EXISTS person_names (
  project TEXT NOT NULL,
  person TEXT NOT NULL,
  name TEXT,
  class TEXT NOT NULL,
  by TEXT NOT NULL,
  time TEXT NOT NULL,
  event INTEGER NOT NULL,
  PRIMARY KEY (project, person)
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
export const PERSON_NAME_TABLES = ['person_names', 'place_names'];

const PERSON_KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const CELL_KEY = /^-?\d{1,3}\.\d,-?\d{1,3}\.\d$/;
const NAME_MAX = 120;

export function checkPersonNameInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Refusal({ field: 'person', fix: 'send { project, person, name, class? }.' });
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
  const cls = input.class === undefined || input.class === null ? 'P' : input.class;
  if (cls !== 'P' && cls !== 'D') {
    throw new Refusal({ field: 'class', fix: 'class is "P" (private to owner unless share.private is on) or "D".' });
  }
  return { person: rawPerson, name, cls };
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
    db.prepare(`INSERT OR REPLACE INTO person_names (project, person, name, class, by, time, event)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(ev.project, p.person, p.name ?? null, ev.class, ev.actor, ev.time, ev.id);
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
  const qByProject = db.prepare('SELECT project, person, name, class, by, time, event FROM person_names WHERE project = ? AND name IS NOT NULL ORDER BY person');
  const qPlacesByProject = db.prepare('SELECT project, cell, name, class, by, time, event FROM place_names WHERE project = ? AND name IS NOT NULL ORDER BY cell');
  return {
    personNames(project) {
      return qByProject.all(project).map((r) => ({
        person: r.person,
        name: r.name,
        class: r.class,
        by: r.by,
        time: r.time,
        event: r.event,
      }));
    },
    personNameMap(project) {
      const m = new Map();
      for (const r of qByProject.all(project)) m.set(r.person, r);
      return m;
    },
    placeNames(project) {
      return qPlacesByProject.all(project).map((r) => ({
        cell: r.cell,
        name: r.name,
        class: r.class,
        by: r.by,
        time: r.time,
        event: r.event,
      }));
    },
    placeNameMap(project) {
      const m = new Map();
      for (const r of qPlacesByProject.all(project)) m.set(r.cell, r);
      return m;
    },
  };
}
