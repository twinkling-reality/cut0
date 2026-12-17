import { Refusal, isStr, singleLine } from './refusal.mjs';

export const PERSON_NAME_KINDS = Object.freeze({ owner: ['person_name'] });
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
`;
export const PERSON_NAME_TABLES = ['person_names'];

const PERSON_KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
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

export function applyPersonNames(db, ev, p) {
  if (ev.kind !== 'person_name') return false;
  db.prepare(`INSERT OR REPLACE INTO person_names (project, person, name, class, by, time, event)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(ev.project, p.person, p.name ?? null, ev.class, ev.actor, ev.time, ev.id);
  return true;
}

export function personNameStore({ db }) {
  const qByProject = db.prepare('SELECT project, person, name, class, by, time, event FROM person_names WHERE project = ? AND name IS NOT NULL ORDER BY person');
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
  };
}
