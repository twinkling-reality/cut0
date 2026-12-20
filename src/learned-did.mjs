// What he did with something he learned from a note of his (learned.js), each with when: told the wrong one and
// the right one apart before anything was said of them, found the same thing in the film as it is, used it. What
// happened is kept as it happened, also when he took the other one; nothing is counted, shared out or praised.
//
//   POST /api/owner/begin  {"op": "learned_did", "project", "entry", "note"?, "did", "right", "version"?, "shot"?}
//
//   did   "told-apart"  the two of this film, with no names on them
//         "found"       a place in the film as it is now: whether it is so there
//         "used-later"  the two of an earlier film, told apart for the first time in this one
//
// "used" is no act of its own: it is read from what he asks his agents for (didOf), never from a page he opened.
// The entry's id is the rule's and changes when he words it anew, so the note's, which stays, is kept with it.
import { Refusal, checkProjectId, isStr, requestMeta, unknownFields } from './refusal.mjs';

// The source of the owner's event, of the kind "connector": a cut0 from before it reads past it.
export const DID = 'learned-did';
const KINDS = ['told-apart', 'found', 'used-later'];
const ID = /^[A-Za-z]{1,12}\d{1,12}$/;

export const DID_VIEWS = `
CREATE TABLE IF NOT EXISTS learned_did (
  event INTEGER PRIMARY KEY,
  project TEXT NOT NULL,
  entry TEXT NOT NULL,
  note TEXT,
  did TEXT NOT NULL,
  is_right INTEGER NOT NULL,
  version TEXT,
  shot INTEGER,
  time TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS learned_did_note ON learned_did(note);
CREATE INDEX IF NOT EXISTS learned_did_entry ON learned_did(entry);
`;
export const DID_TABLES = ['learned_did'];

export function applyLearnedDid(db, ev, p) {
  if (p.source !== DID) return;
  db.prepare('INSERT OR REPLACE INTO learned_did (event, project, entry, note, did, is_right, version, shot, time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(ev.id, ev.project, p.entry, p.note ?? null, p.did, p.right ? 1 : 0, p.version ?? null, p.shot ?? null, ev.time);
}

export function watchLearned({ store }) {
  store.ownerOp('learned_did', (input, request) => {
    const bad = unknownFields(input ?? {}, ['op', 'project', 'entry', 'note', 'did', 'right', 'version', 'shot'], { what: 'learned_did' });
    if (bad.length) throw new Refusal(bad);
    const { project, entry, note, did, right, version, shot } = input ?? {};
    checkProjectId(project, 'project');
    store.needProject(project);
    const id = (field, x) => { if (!isStr(x) || !ID.test(x)) throw new Refusal({ field, fix: `${field} is an id as /api/board/learned gives it.` }); };
    id('entry', entry);
    if (note !== undefined) id('note', note);
    if (!KINDS.includes(did)) throw new Refusal({ field: 'did', fix: `did is one of ${KINDS.join(', ')}.` });
    if (typeof right !== 'boolean') throw new Refusal({ field: 'right', fix: 'right is true where he took the right one, else false.' });
    if (version !== undefined && (!isStr(version) || !/^b\d+$/.test(version))) throw new Refusal({ field: 'version', fix: 'version is the id of a version, like b12.' });
    if (shot !== undefined && (!Number.isInteger(shot) || shot < 1)) throw new Refusal({ field: 'shot', fix: 'shot is the number of a shot, from 1.' });
    return { kind: 'connector', project, ref: null, about: null, class: 'N', payload: { source: DID, entry, ...(note ? { note } : {}), did, right, ...(version ? { version } : {}), ...(shot ? { shot } : {}), request: requestMeta(request) } };
  });
}

// ---------- read ----------

const plain = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// What he did with an entry, oldest first, in every film: [{ did, at, right, where }], where is the version and
// shot it was done on and, when that was in another film than `project`, the film. `names` are what it is called:
// an ask of his, written after he first told the two apart, that names it is "used". It is told by his act
// alone: what was shown to him, and how often, is not here. `also` are ids the entry had before, so that what he
// did with what cut0 found goes on with the rule he made of it.
export function didOf(store, project, { entry, note = null, names = [], also = [] }) {
  const { db } = store;
  const label = db.prepare('SELECT label FROM branches WHERE id = ?');
  const title = db.prepare('SELECT title FROM projects WHERE id = ?');
  const version = (id) => (id ? { id, label: label.get(id)?.label ?? null } : null);
  const film = (id) => (id === project ? null : { id, title: title.get(id)?.title ?? id });
  const rows = db.prepare('SELECT * FROM learned_did WHERE entry IN (SELECT value FROM json_each(?)) OR (note IS NOT NULL AND note = ?) ORDER BY event').all(JSON.stringify([entry, ...also]), note);
  const out = rows.map((r) => ({ did: r.did, at: r.time, right: r.is_right === 1, where: r.version || r.project !== project ? { version: version(r.version), shot: r.shot, film: film(r.project) } : null, event: r.event }));
  const known = names.map(plain).filter(Boolean);
  if (rows.length && known.length) {
    const asks = db.prepare("SELECT a.event, a.time, a.project, a.branch, a.text FROM agent_asks a JOIN events e ON e.id = a.event WHERE a.event > ? AND a.status <> 'taken_back' AND e.actor_type = 'owner' ORDER BY a.event").all(rows[0].event);
    for (const a of asks) {
      const said = ` ${plain(a.text)} `;
      if (known.some((n) => said.includes(` ${n} `))) out.push({ did: 'used', at: a.time, where: { version: version(a.branch), shot: null, film: film(a.project) }, event: a.event });
    }
  }
  return out.sort((x, y) => x.event - y.event).map(({ event, ...y }) => y);
}
