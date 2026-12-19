// Where in the film a version from a file stands. A file names its part in an agent's words, and the
// film has names of its own, so the two do not always meet:
//
//   - none has, but versions of that name stand somewhere already (the owner named their part anew, or
//     put it together with another): with them;
//   - else in a part made for it, under the name the file gives, by the version's own record, as any
//     record of an agent's that names a new part makes it (scenes.mjs). Nothing plays in it and nothing
//     the owner arranged is touched, so the person can look at what was made all the same.
//
//
// Old files make no parts in a film that has its own: they wait, as the story read lists them, until
// their part is there or they are saved again.
import { FILM, SCENE_ID, WHOLE_FILM, cleanName, sceneKey } from '../scenes.mjs';
import { nameKey, safeText } from './version-file.mjs';

// The most parts of a film made like this, and how old a file may be that makes one beside the film's own.
const MOST = 40;
const LATELY_MS = 24 * 3600000;
const asKey = (s) => nameKey(sceneKey(s));

export function createOwnParts({ store, versions, tool, now = () => Date.now() }) {
  const live = (project) => store.sceneRows(project).filter((r) => r.status === 'live' && r.id !== FILM);
  const made = (project, id) => store.sceneForFiles(project, id);
  const holds = (rows, r) => rows.some((x) => x.parent === r.id);

  function partOf(project, part) {
    const rows = live(project);
    const said = nameKey(part);
    const key = asKey(part);
    const hits = rows.filter((r) => r.id === part.trim() || nameKey(r.name) === said || nameKey(r.key) === said || (key && asKey(r.name) === key));
    if (hits.length > 1) return { why: `more than one part of this film is named "${part}"` };
    if (!hits.length) return { none: true, why: `no part of this film is named "${part}"` };
    if (holds(rows, hits[0])) return { why: `the part of this film named "${part}" is made of other parts` };
    return { id: hits[0].id, name: hits[0].name };
  }

  // The part where the versions that name the same one stand now, the newest first, or null.
  function besideOf(project, part) {
    const rows = live(project);
    const same = [...versions.values()].filter((v) => v.project === project && v.branch && v.scene !== FILM && nameKey(v.part) === nameKey(part)).sort((a, b) => b.event - a.event);
    for (const v of same) {
      const at = store.liveSpans(project, [{ scene: v.scene }]).map((x) => rows.find((r) => r.id === x.scene));
      if (at.length === 1 && at[0] && !holds(rows, at[0])) return { id: at[0].id, name: at[0].name };
    }
    return null;
  }

  // Whether a part may be made for a file. saved: when the file was last saved.
  function may(project, saved) {
    const rows = live(project);
    const forFiles = store.scenesForFiles(project);
    const own = rows.filter((r) => forFiles.has(r.id)).length;
    return own < MOST && (own === rows.length || now() - saved < LATELY_MS);
  }

  // A name no part has: what the file calls it, unless that names the film itself, or reads as an id.
  function freeName(project, part) {
    const said = cleanName(safeText(part));
    const key = sceneKey(said);
    const name = !key ? 'Part' : key === FILM || key === WHOLE_FILM ? 'The whole film' : SCENE_ID.test(key) ? `Part ${said}` : said;
    const taken = new Set(live(project).map((r) => sceneKey(r.name)));
    if (!taken.has(sceneKey(name))) return name;
    let n = 2;
    while (taken.has(sceneKey(`${name} ${n}`))) n++;
    return `${name} ${n}`;
  }

  function spoken(project, row) {
    const ids = [row.id, ...store.listBranches({ project, scene: row.id }).map((b) => b.id)];
    const named = new RegExp(`(?<![A-Za-z0-9])(?:${ids.join('|')})(?![A-Za-z0-9-])`);
    return store.db.prepare("SELECT ref, payload FROM events WHERE project = ? AND actor_type = 'owner' AND id > ?").all(project, row.event).some((e) => ids.includes(e.ref) || named.test(e.payload));
  }

  function leaves(project, v, part) {
    if (!v?.branch || !made(project, v.scene)) return false;
    const row = store.sceneRow(project, v.scene);
    if (row?.status !== 'live') return row?.ended?.action === 'film';
    return nameKey(v.part) !== nameKey(part) && !spoken(project, row);
  }

  function replaced(project, v) {
    if (store.branchStateRow(v.branch)?.owner_event) return;
    store.setVersionState({ actor: store.getBranch(v.branch).author, type: 'agent', ...tool }, project, { branch: v.branch, state: 'superseded' });
  }

  return { partOf, besideOf, may, freeName, leaves, replaced };
}
