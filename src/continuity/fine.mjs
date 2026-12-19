// What the owner said is fine as it is (finding-fine.mjs), taken off the checks of a film or a version until
// it changes (same.mjs), in one place for every read of them: his, an agent's, what is said at a save.
import { factsOf, markOf, stillAs } from './same.mjs';

// lists: the findings of each check, [{...}]; findings: the one list of those told, in the same order check
// by check. Both lose what is fine. said: what he said is fine, by check. marks: for his own read of the film,
// where he says it. Gives { left, fine, marked }: how many were taken off each check, and with marks what they
// are and every other one by its mark.
export function leaveFine({ lists, findings, said, marks }) {
  const told = new Map();
  for (const f of findings) { if (!told.has(f.check)) told.set(f.check, []); told.get(f.check).push(f); }
  const left = {};
  const fine = [];
  const marked = new Map();
  const gone = new Set();
  for (const [check, list] of Object.entries(lists)) {
    const his = said.get(check) ?? [];
    if (!his.length && !marks) continue;
    const open = list.filter((x) => !x.meant);
    const shown = told.get(check);
    open.forEach((x, i) => {
      const f = shown?.[i] ?? x;
      const was = his.find((r) => stillAs(check, x, r.facts));
      if (was) {
        left[check] = (left[check] ?? 0) + 1;
        gone.add(f).add(x);
        if (marks) fine.push({ ...f, check, mark: was.mark });
        return;
      }
      if (!marks) return;
      const facts = factsOf(check, x);
      f.mark = markOf(check, facts);
      marked.set(f.mark, { check, facts });
    });
    // A moment shown again stays in the list of such moments, as one that is meant.
    if (check === 'duplicate_footage') for (const x of list) { if (gone.has(x)) x.meant = { by: 'owner' }; }
    else if (left[check]) list.splice(0, list.length, ...list.filter((x) => !gone.has(x)));
  }
  if (gone.size) findings.splice(0, findings.length, ...findings.filter((f) => !gone.has(f)));
  return { left, fine, marked };
}
