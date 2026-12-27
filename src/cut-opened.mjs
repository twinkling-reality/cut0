// Whether they have watched a cut on the Film page. A mark beside the log, not in it, as how far they have looked is: a cut
// that nobody has opened, and of which nothing was said, may still be sent anew under its name (kit/instead.mjs).
import { Refusal, checkProjectId, isStr } from './refusal.mjs';

const TABLE = 'CREATE TABLE IF NOT EXISTS cut_opened (project TEXT NOT NULL, name TEXT NOT NULL, time TEXT NOT NULL, PRIMARY KEY (project, name))';

// When cut0 began to keep it stands under no film: whether they watched a cut that was sent before that, nobody knows.
const BEGAN = '';
const notKnown = (name) => `Whether they have watched ${name} is not known: cut0 did not keep it when that was sent.`;

// cuts(project): the names of the cuts that were sent of it.
export function createCutOpened({ store, cuts }) {
  const began = !store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cut_opened'").get();
  store.db.exec(TABLE);
  const put = store.db.prepare('INSERT OR IGNORE INTO cut_opened (project, name, time) VALUES (?, ?, ?)');
  if (began) put.run(BEGAN, BEGAN, new Date().toISOString());
  return {
    mark({ project, name, ...rest } = {}) {
      checkProjectId(project, 'project');
      store.needProject(project);
      const [more] = Object.keys(rest);
      if (more) throw new Refusal({ field: more, fix: 'send project and name, the cut they are watching.' });
      if (!isStr(name) || !cuts(project).includes(name)) throw new Refusal({ field: 'name', fix: 'name is a cut this film was sent as.' }, 404);
      put.run(project, name, new Date().toISOString());
      return { project, name, opened: true };
    },
  };
}

// What they have done with a cut, in a sentence, or null: neither watched on the Film page nor said anything of. date: when it
// was sent.
export function touchedCut(store, project, name, date = null) {
  let known = false;
  try {
    if (store.db.prepare('SELECT 1 FROM cut_opened WHERE project = ? AND name = ?').get(project, name)) return `They have watched ${name} on their Film page.`;
    const since = store.db.prepare('SELECT time FROM cut_opened WHERE project = ? AND name = ?').get(BEGAN, BEGAN)?.time;
    known = !since || !date || Date.parse(date) >= Date.parse(since);
  } catch { /* a cut0 that does not keep it has these records */ }
  const said = store.db.prepare(`SELECT ref FROM events WHERE project = ? AND actor IN ('owner', 'relayed')
    AND (instr(payload, ?) OR instr(payload, ?) OR instr(payload, ?)) LIMIT 1`).get(project, `"watch:${name}:`, `"cut:${name}"`, `"sent:${name}"`);
  return said ? `They have said something of ${name}${said.ref ? ` (${said.ref})` : ''}.` : known ? null : notKnown(name);
}
