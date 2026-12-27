// Where each editing technique stands in a film, for Techniques on the Footage page: the shots of the film as it is
// now that use one, and those of its other versions.
//
//   GET /api/board/techniques?project=<id>   owner board read
//
// The film is what the rules take for it (owner-rules.mjs): the version the owner picked for each part, or
// the newest where none is picked, and what Final Cut plays in a part without any. Found are, in this order:
//   what cut0 finds in a version (techniques.mjs), with its line;
//   what the agent that made it names (`method` and `join` on a shot of a version file, the techniques it
//     gave a range or the whole version): `said`, its words, where cut0 did not find that technique there;
//   what the camera does in the part of the clip the shot plays, as measured in the footage.
// A place is a shot. The same clip at the same moment in more than one version is one place, the film's
// if it is there, else the newest version's: a technique that every version of a part has stands once. So what is
// listed of the other versions is what they have and the film has not.
import { Refusal, checkProjectId } from './refusal.mjs';
import { FILM } from './scenes.mjs';
import { madeOf } from './scene-tree.mjs';
import { filmNow } from './timeline-expand.mjs';
import { copyIndexOf } from './copies.mjs';
import { namedFor, playedShots, rankOf, techniquesWith } from './played.mjs';
import { sincePicked, versionShotsOf } from './version-shots.mjs';
import { cameraMoves } from './footage/camera-moves.mjs';

const READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
// How many places of one technique are given; the count is of all.
const PLACES = 60;
// A film with many versions takes a second or two to read whole: kept until the log or a followed file moves
// on, and read a version at a time, so that nothing else waits for it.
const caches = new WeakMap();
const breathe = () => new Promise((go) => { setImmediate(go); });
export async function techniquePlaces(store, project, { followed = null } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const key = `${store.head()?.hash}\0${followed?.story?.version?.() ?? ''}`;
  let kept = caches.get(store);
  if (kept?.key !== key) caches.set(store, kept = { key, of: new Map() });
  if (!kept.of.has(project)) kept.of.set(project, read(store, project, followed));
  return kept.of.get(project);
}

async function read(store, project, followed) {
  const names = new Map(store.db.prepare('SELECT id, name FROM scenes WHERE project = ?').all(project).map((s) => [s.id, s.name]));
  const all = store.listBranches({ project });
  const newest = new Map(all.map((b) => [b.scene ?? FILM, b.id]));
  const { film } = filmNow(store, project, READER);
  await breathe();
  const made = madeOf(film, (scene) => newest.get(scene));
  const copies = copyIndexOf(store, project);
  const same = (id) => copies.canonicalOf.get(id) ?? id;
  await breathe();
  const versions = versionShotsOf(store);
  const techniquesOf = techniquesWith(store, cameraMoves(store, project, READER));
  const branches = new Map(all.map((b) => [b.id, b]));
  const links = store.db.prepare('SELECT * FROM concept_links WHERE (project = ? OR project IS NULL) AND retracted_by IS NULL ORDER BY event').all(project);
  const steps = new Map();
  for (const x of store.listSteps({ project })) if (x.branch) steps.set(x.branch, [...(steps.get(x.branch) ?? []), x]);

  // The shots of a version, or of a scene of the film, with what is found on each; null when it cannot be read.
  const shotsOf = async (ref) => {
    await breathe();
    try { return playedShots(store, project, ref, { followed }, READER); } catch (e) { if (e instanceof Refusal) return null; throw e; }
  };
  const places = { film: new Map(), other: new Map() };
  const taken = new Map();
  // One place, unless the same clip at the same moment is there already.
  function put(group, concept, s, about, what) {
    if (!s?.clip || !(s.source_out_s > s.source_in_s)) return;
    const k = `${concept}\0${same(s.clip)}`;
    const had = taken.get(k) ?? taken.set(k, []).get(k);
    const [a, b] = [s.source_in_s, s.source_out_s];
    if (had.some(([c, d]) => Math.min(b, d) - Math.max(a, c) >= Math.min(b - a, d - c) / 2)) return;
    had.push([a, b]);
    const list = places[group].get(concept) ?? places[group].set(concept, []).get(concept);
    list.push({ ...about, shot: s.index, clip: s.clip, in_s: a, out_s: b, still_s: s.action_frame_s ?? null, from_s: s.film_in_s ?? null, to_s: s.film_out_s ?? null, ...what });
  }
  // branch: the version itself, for what its agent named; as_was: its file went on since, and what is named for a
  // range of it now is of other shots. scene: the scene whose own names count too, in the film.
  function take(group, read, about, { only, words, branch: own = null, as_was: was = false, scene = null } = {}) {
    if (!read) return;
    const branch = own && was ? { ...own, ranges: [] } : own;
    const named = branch || scene ? namedFor({ project, branch, scene, steps: steps.get(branch?.id) ?? [], links }) : [];
    for (const { concept, shot, to, measured, line, said, play_from_s: from, to_s: ends } of techniquesOf(read, { only, words, branch, named })) {
      put(group, concept, shot, about, {
        ...(to ? { shots: [shot.index, to.index], to_s: to.film_out_s ?? null } : {}), ...(said === undefined ? { line } : { said }), measured,
        ...(from !== undefined ? { play_from_s: from } : {}), ...(ends > shot.film_out_s ? { to_s: ends } : {}),
      });
    }
  }

  // The film, part after part.
  const about = (b, scene, more = {}) => ({ version: b?.id ?? null, label: b?.label ?? null, part: names.get(scene) || null, scene, ...(b?.author?.lane ? { lane: b.author.lane } : {}), ...more });
  const under = (id, top) => { for (let n = film.nodes.get(id), i = 0; n && i < 50; n = film.nodes.get(n.parent?.id ?? n.row?.parent), i++) if (n.id === top) return true; return false; };
  const asPicked = new Set();
  for (const x of made) {
    if (!x.since && x.branch) asPicked.add(x.branch);
    const state = x.since && x.pinned ? versions.stateOf(x.pinned) : null;
    take('film', await shotsOf(x.ref), about(branches.get(x.branch), x.scene, x.since ? { as_picked: true } : {}), { words: state?.shots ?? null, branch: branches.get(x.branch), as_was: !!state, scene: x.scene });
  }
  // What Final Cut plays in the parts no version is made for.
  const whole = await shotsOf(FILM);
  const own = new Map();
  for (const s of whole?.shots ?? []) if (!s.version && !made.some((x) => under(s.scene, x.scene))) own.set(s.scene, 1);
  for (const scene of own.keys()) take('film', { ...whole, techniques: null }, about(null, scene), { only: (s) => s.scene === scene });
  // What cut0 finds in the film as a whole, over more than one part.
  for (const t of whole?.techniques?.whole ?? []) {
    const [from, to] = [whole.shots.find((s) => s.index === t.shots[0]), whole.shots.find((s) => s.index === t.shots[1])];
    if (!from || !to || (from.scene === to.scene && !own.has(from.scene))) continue;
    const start = whole.shots.find((s) => s.scene === from.scene).index;
    put('film', t.concept, { ...from, index: from.index - start + 1 }, about(branches.get(from.version), from.scene), { line: t.line, measured: true });
  }
  // Every other version, newest first.
  for (const b of [...all].reverse()) {
    if (asPicked.has(b.id)) continue;
    const since = made.find((x) => x.branch === b.id && x.since)?.since ?? null;
    take('other', await shotsOf(b.id), about(b, b.scene ?? FILM, since ? { changed_since: sincePicked(since, READER) } : {}), { branch: b });
  }
  // What was measured before what an agent says, in the list and among the places of one; then the order
  // cut0 finds them in, what the camera does last.
  const sure = (list) => (list.some((p) => p.measured) ? 0 : 1);
  const out = (group) => [...places[group]].sort(([a, x], [b, y]) => rankOf(a, sure(x)) - rankOf(b, sure(y)) || (a < b ? -1 : 1))
    .map(([concept, list]) => ({ concept, count: list.length, places: [...list.filter((p) => p.measured), ...list.filter((p) => !p.measured)].slice(0, PLACES) }));
  const inFilm = out('film');
  const others = out('other');
  const count = (list) => `${list.length} technique${list.length === 1 ? '' : 's'}`;
  return { project, film: inFilm, other: others, versions: all.length, line: `${count(inFilm)} in the film, ${count(others)} in its other versions.` };
}

export function createTechniqueViews({ store, followed = null }) {
  return {
    route(p, q) {
      if (p !== '/api/board/techniques') return undefined;
      for (const k of q.keys()) if (k !== 'project') throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)}: give project.` });
      return techniquePlaces(store, q.get('project'), { followed });
    },
  };
}
