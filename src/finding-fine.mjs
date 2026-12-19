// What the owner says of one finding of the checks: it is fine as it is. It is then on no list of the
// checks, his or an agent's, until it changes: shown in another place too, longer, louder, at another word
// (continuity/same.mjs). His own record, taken back the same way. Nothing here changes the film.
//
//   POST /api/owner/begin  {"op": "finding_fine", "project", "check", "mark"}, then /finish
//                          with "fine": false it is taken back
//
// check and mark are a finding's own, as /api/board/findings gives them. Zero circular imports: the
// store reads the first half, and the checks come in through watchFindings.
import { Refusal, checkProjectId, isStr, requestMeta, unknownFields } from './refusal.mjs';

// The source of the owner's event, of the kind "connector": a cut0 from before it reads past it, and has the
// finding on its lists as it was.
export const FINE = 'finding-fine';

export const FINE_VIEWS = `
CREATE TABLE IF NOT EXISTS findings_fine (
  project TEXT NOT NULL,
  mark TEXT NOT NULL,
  check_name TEXT NOT NULL,
  facts TEXT NOT NULL,
  time TEXT NOT NULL,
  event INTEGER NOT NULL,
  PRIMARY KEY (project, mark)
);
`;
export const FINE_TABLES = ['findings_fine'];

export function applyFindingsFine(db, ev, p) {
  if (p.source !== FINE) return;
  if (p.fine === false) db.prepare('DELETE FROM findings_fine WHERE project = ? AND mark = ?').run(ev.project, p.mark);
  else db.prepare('INSERT OR REPLACE INTO findings_fine (project, mark, check_name, facts, time, event) VALUES (?, ?, ?, ?, ?, ?)').run(ev.project, p.mark, p.check, JSON.stringify(p.facts), ev.time, ev.id);
}

// What he said is fine in a film, by check: [{ mark, facts }].
export function fineIn(db, project) {
  const by = new Map();
  for (const r of db.prepare('SELECT mark, check_name, facts FROM findings_fine WHERE project = ? ORDER BY event').all(project)) {
    if (!by.has(r.check_name)) by.set(r.check_name, []);
    by.get(r.check_name).push({ mark: r.mark, facts: JSON.parse(r.facts) });
  }
  return by;
}

// read(project): the checks of the film as the owner reads them (continuity.mjs), each finding with its mark
// and what it is known by.
export function watchFindings({ store, read }) {
  store.ownerOp('finding_fine', (input, request) => {
    const bad = unknownFields(input ?? {}, ['op', 'project', 'check', 'mark', 'fine'], { what: 'finding_fine' });
    if (bad.length) throw new Refusal(bad);
    const { project, check, mark, fine = true } = input ?? {};
    checkProjectId(project, 'project');
    store.needProject(project);
    if (typeof fine !== 'boolean') throw new Refusal({ field: 'fine', fix: 'fine is true, or false to take it back.' });
    if (!isStr(mark) || !/^[0-9a-f]{16}$/.test(mark)) throw new Refusal({ field: 'mark', fix: 'mark is the mark of a finding, as the findings read gives it.' });
    const draft = (payload) => ({ kind: 'connector', project, ref: null, about: null, class: 'N', payload: { source: FINE, ...payload, request: requestMeta(request) } });
    if (!fine) {
      const was = store.db.prepare('SELECT check_name FROM findings_fine WHERE project = ? AND mark = ?').get(project, mark);
      if (!was) throw new Refusal({ field: 'mark', fix: 'this finding is on the list already: nothing to take back.' }, 409);
      return draft({ check: was.check_name, mark, fine: false });
    }
    const x = read(project).marked?.get(mark);
    if (!x || (check !== undefined && x.check !== check)) throw new Refusal({ field: 'mark', fix: 'this finding is not there any more: the film changed since. Read the findings again.' }, 409);
    return draft({ check: x.check, mark, facts: x.facts });
  });
}
