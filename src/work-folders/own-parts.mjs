// Where in the film a version from a file stands. A file names its part in an agent's words, and the
// film has names of its own, so the two do not always meet:
//
//   - none has, but versions of that name stand somewhere already (the owner named their part anew, or
//     put it together with another): with them;
//   - else in a part made for it, under the name the file gives, by the version's own record, as any
//     record of an agent's that names a new part makes it (scenes.mjs). Nothing plays in it and nothing
//     the owner arranged is touched, so the person can look at what was made all the same.
//
// A file that names another part later takes its version there, as an agent does that puts the file's
// version into one itself, and a part made for it that is left empty goes. Not once the owner has said
// anything on that part: then it is the owner's, and stays.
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
      // A part that went with the last of its versions is in none: they went by what their files say now.
      if (store.sceneRow(project, v.scene)?.ended?.action === 'name') continue;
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

  // Whether a version stands in a part made for it that the owner has said nothing on, so that it may go
  // to another; or in one that went: with the last of the others, or as its name or what is in it went to
  // a part of the film.
  function free(project, v) {
    if (!v?.branch || !made(project, v.scene)) return false;
    const row = store.sceneRow(project, v.scene);
    return row.status !== 'live' || !store.ownerSpokeOn(project, v.scene);
  }

  const leaves = (project, v, part) => free(project, v) && (store.sceneRow(project, v.scene).status !== 'live' || nameKey(v.part) !== nameKey(part));

  // Where what was in its part is now, once the owner put that part together with another, or one of its
  // name took it over: { id, name }, or null.
  function wentTo(project, v) {
    const { status, ended } = store.sceneRow(project, v.scene);
    if (status === 'live' || ended?.action === 'name') return null;
    const rows = live(project);
    const at = store.liveSpans(project, [{ scene: v.scene }]).map((x) => rows.find((r) => r.id === x.scene));
    return at.length === 1 && at[0] && !holds(rows, at[0]) ? { id: at[0].id, name: at[0].name } : null;
  }

  // The record of a version that went to another part, `to`, is replaced by the one there, unless the owner
  // set how it stands.
  function replaced(project, v, to) {
    if (store.branchStateRow(v.branch)?.owner_event) return;
    const movedTo = free(project, v) ? to : null;
    store.setVersionState({ actor: store.getBranch(v.branch).author, type: 'agent', ...tool }, project, { branch: v.branch, state: 'superseded' }, { movedTo });
  }

  // The part of the film its file names now that it does not go to, as the owner spoke on the one made for
  // it: { at, asks }, the ids of the two, or null.
  function kept(project, v) {
    if (!v?.branch || !made(project, v.scene)) return null;
    const asks = partOf(project, v.part);
    return asks.id && asks.id !== v.scene && !free(project, v) ? { at: v.scene, asks: asks.id } : null;
  }

  return { partOf, besideOf, may, freeName, free, leaves, wentTo, replaced, kept };
}
