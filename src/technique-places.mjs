// Where each editing technique stands in a film, for the Techniques view: the shots of the film as it is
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
import { filmOf, madeOf } from './scene-tree.mjs';
import { copyIndexOf } from './copies.mjs';
import { shotsOfVersion } from './shots.mjs';
import { sincePicked, versionShotsOf } from './version-shots.mjs';
import { FOUND } from './techniques.mjs';
import { conceptLookup, staticConceptsMap, techniquesNamed } from './technique-names.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';

const READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
// How many places of one technique are given; the count is of all.
const PLACES = 60;
// The join that is there when there is no other: every cut is one, so it is not listed.
const PLAIN = new Set(['hard-cut']);

// ---------- what the camera does ----------
// Read from how the picture moves between looks at a clip (derived-vision.mjs), where one look alone is
// as often somebody moving in the picture: so only a move that goes on this long inside the shot counts.
const MOVE_LEAST_S = 2;
// A camera in a hand moves the whole picture a little, to and fro, for most of the shot: at least this
// much of it a second, turning round at least this often.
const HAND = Object.freeze({ share: 0.5, speed: 0.03, turns: 0.25 });
const tenths = (s) => `${Math.round(s * 10) / 10} s`;
const CAMERA = {
  push_in: ['push-in', (s) => `The view moves closer for ${s}.`],
  pull_out: ['pull-back', (s) => `The view moves away for ${s}.`],
  pan_left: ['pan-tilt', (s) => `The camera turns to the left for ${s}.`],
  pan_right: ['pan-tilt', (s) => `The camera turns to the right for ${s}.`],
  tilt_up: ['pan-tilt', (s) => `The camera turns up for ${s}.`],
  tilt_down: ['pan-tilt', (s) => `The camera turns down for ${s}.`],
  handheld: ['handheld', () => 'The picture moves a little all the time, as with a camera held by hand.'],
};
function cameraIn(facts, s) {
  const out = new Map();
  const lasts = s.source_out_s - s.source_in_s;
  for (const f of facts ?? []) {
    const c = f.kind === 'camera_motion' ? CAMERA[f.label] : null;
    if (!c) continue;
    const here = Math.min(f.to_s, s.source_out_s) - Math.max(f.from_s, s.source_in_s);
    if (here < MOVE_LEAST_S) continue;
    if (f.label === 'handheld' && (here < lasts * HAND.share || !(f.raw?.speed_mean >= HAND.speed && f.raw.direction_jitter >= HAND.turns))) continue;
    if (!(out.get(c[0])?.here >= here)) out.set(c[0], { here, concept: c[0], line: c[1](tenths(here)) });
  }
  return [...out.values()];
}

const RANK = new Map([...FOUND, ...staticConceptsMap().keys()].filter((id, i, all) => all.indexOf(id) === i).map((id, i) => [id, i]));
const CAMERA_LAST = new Set(Object.values(CAMERA).map(([id]) => id));
const rankOf = (id, said) => (CAMERA_LAST.has(id) ? 1e6 : said * 1e4) + (RANK.get(id) ?? 1e3);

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
  const film = filmOf(store, project);
  const made = madeOf(film, (scene) => newest.get(scene));
  const copies = copyIndexOf(store, project);
  const same = (id) => copies.canonicalOf.get(id) ?? id;
  const { clips } = projectClipProfiles(store, project, READER);
  const versions = versionShotsOf(store);
  const told = new Map();
  const named = (text) => { if (!told.has(text)) told.set(text, techniquesNamed(text, { store }).map((t) => t.concept).filter((id) => !PLAIN.has(id))); return told.get(text); };
  const branches = new Map(all.map((b) => [b.id, b]));
  const look = conceptLookup(store);
  const methodsOf = (list) => (Array.isArray(list) ? list : []).map((m) => (typeof m === 'string' ? { concept: m } : m)).filter((m) => m?.concept && !PLAIN.has(m.concept)).map((m) => ({ concept: m.concept, said: m.note ?? look(m.concept)?.label ?? m.concept }));

  // The shots of a version, or of a scene of the film, with what is found on each; null when it cannot be read.
  const shotsOf = async (ref) => {
    await breathe();
    try { return (/^b\d+$/.test(ref) ? followed?.shots(project, ref, { limit: 2000 }) : null) ?? shotsOfVersion(store, project, ref, { limit: 2000, techniques: true }, READER); } catch (e) { if (e instanceof Refusal) return null; throw e; }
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
  function take(group, read, about, { only = () => true, words = null, branch = null } = {}) {
    if (!read) return;
    const shots = read.shots.filter(only);
    const first = shots[0]?.index ?? 1;
    const mine = new Map(shots.map((s) => [s.index, { ...s, index: s.index - first + 1 }]));
    for (const t of read.techniques?.whole ?? []) {
      const [from, to] = [mine.get(t.shots[0]), mine.get(t.shots[1])];
      if (from && to) put(group, t.concept, from, about, { shots: [from.index, to.index], to_s: to.film_out_s ?? null, line: t.line, measured: true });
    }
    const there = new Set((read.techniques?.whole ?? []).map((t) => t.concept));
    for (const [i, raw] of shots.entries()) {
      const s = mine.get(raw.index);
      const here = new Set();
      for (const t of raw.techniques ?? []) {
        here.add(t.concept);
        put(group, t.concept, s, about, { line: t.line, measured: true, ...(t.play_from_s !== undefined ? { play_from_s: t.play_from_s } : {}), ...(t.to_s > s.film_out_s ? { to_s: t.to_s } : {}) });
      }
      const file = words && words.length === shots.length ? words[i] : raw;
      for (const text of [file.method, file.join].map((x) => (typeof x === 'string' ? x : x?.text)).filter(Boolean)) {
        for (const concept of named(text)) if (!here.has(concept)) { here.add(concept); put(group, concept, s, about, { said: text.trim(), measured: false }); }
      }
      for (const m of branch?.ranges?.length === shots.length ? methodsOf(branch.ranges[i].concepts) : []) if (!here.has(m.concept)) { here.add(m.concept); put(group, m.concept, s, about, { said: m.said, measured: false }); }
      for (const id of here) there.add(id);
      for (const c of raw.clip ? cameraIn(clips.get(raw.clip)?.facts, raw) : []) if (!here.has(c.concept)) put(group, c.concept, s, about, { line: c.line, measured: true });
    }
    // Named for the version and found on no shot of it: the version as a whole, from its first shot.
    for (const m of methodsOf(branch?.methods)) {
      const last = mine.get(shots.at(-1)?.index);
      if (last && !there.has(m.concept)) put(group, m.concept, mine.get(first), about, { shots: [1, last.index], to_s: last.film_out_s ?? null, said: m.said, measured: false });
    }
  }

  // The film, part after part.
  const about = (b, scene, more = {}) => ({ version: b?.id ?? null, label: b?.label ?? null, part: names.get(scene) || null, scene, ...(b?.author?.lane ? { lane: b.author.lane } : {}), ...more });
  const under = (id, top) => { for (let n = film.nodes.get(id), i = 0; n && i < 50; n = film.nodes.get(n.parent?.id ?? n.row?.parent), i++) if (n.id === top) return true; return false; };
  const asPicked = new Set();
  for (const x of made) {
    if (!x.since && x.branch) asPicked.add(x.branch);
    const state = x.since && x.pinned ? versions.stateOf(x.pinned) : null;
    take('film', await shotsOf(x.ref), about(branches.get(x.branch), x.scene, x.since ? { as_picked: true } : {}), { words: state?.shots ?? null, branch: state ? null : branches.get(x.branch) });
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
