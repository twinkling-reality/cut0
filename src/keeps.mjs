// What the owner keeps: a shot that stays in the film, and a part of the film locked as it stands in
// one version. Both are his own records (check events of the measures shot.kept and part.locked,
// learning.mjs), which the database takes from him alone; no lane proposes, makes or lets go of one.
//
//   keep   a source clip and a range of it, in one part of the film or anywhere in it, with his words
//          if he gives any. A version keeps it when a shot (or shots of that clip that run on from
//          each other) plays the whole range, to within a frame: a shot cut shorter that still holds
//          the range keeps it, and one that loses some of it breaks the keep by that much. Of a moment
//          (`moment`), some of it is enough: it was liked before there was a cut, and may be trimmed.
//   lock   a part as it stands in a named version: its shots, written down at that moment, so a
//          version file saved again later is compared with what he locked. A new version of the part
//          is allowed, and says that the part is locked and what it changes.
//
// Which versions a keep or a lock reaches:
//   - a version of its part, or of a part around it, has to hold it;
//   - a version of a part inside it (every part, for a shot kept anywhere in the film) has to hold it
//     when that part held it as the owner kept it, or since, and the film plays it in no other part;
//   - of those, the versions that appeared or play something else since, and the newest version of
//     each part and the one the film plays, whatever their age: another old version is not told off
//     for what was asked later. A version followed from a file, or of a Final Cut project, is judged by
//     what it plays now, and what it played when he kept the shot is read as it was (version-shots.mjs).
//
// A shot liked while a version of a part played on the Film page (`liked_in`) is kept like any other, and is wanted in
// what comes: a version that was there already has not lost it.
//
// What the film plays of a part is the version he picked for it, else its newest (scene-tree.mjs
// madeOf). Where the file of the one he picked was saved again since, the film goes on playing the
// shots he picked, and those are read: a shot only the file has now is not in the film.
//
// Nothing here refuses a version. What one breaks is said in its record (version-results.mjs), in its
// own read, in the film read and to the lane that made it.
//
// A clip is given to an agent as its id and range, with what cut0's own reading of it says it is:
// never the words of a followed version file, which are the owner's side alone. His own words go to
// an agent unless he marks them private (class P).
//
//   POST /api/owner/begin  {"op": "keep", ...} or {"op": "lock", ...}, then /finish
//   GET /api/board/keeps?project=<id>                   owner board read: what he keeps now
import { Refusal, checkProjectId, isStr, requestMeta, unknownFields } from './refusal.mjs';
import { readTime, round6, ASSET_ID } from './records.mjs';
import { HELD, PRIVATE } from './graph/schema.mjs';
import { FILM } from './scenes.mjs';
import { copyIndexOf } from './copies.mjs';
import { shotOfNote } from './film-notes.mjs';
import { parseNoteOrigin } from './note-origin.mjs';
import { shotsOfVersion } from './shots.mjs';
import { rateFor } from './frame-rate.mjs';
import { loadProjectLabelContext } from './clip-labels.mjs';
import { SHOWN, matchShots, changesOf, removedOf } from './work-folders/changes.mjs';
import { saidWhen, sinceFor, sinceSaid, versionShotsOf } from './version-shots.mjs';
import { filmOf, madeOf } from './scene-tree.mjs';
import { createShotBack } from './shot-back.mjs';
import { KEPT, LOCKED, KEEP_MEASURES } from './learning.mjs';
import { keptTurn } from './newest.mjs';

export const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
// How far two ranges may be apart and still be the same when no frame rate is known.
const LOOSE_S = 0.05;
const TEXT_MAX = 2000;
const MOST_SHOTS = 5000;
// The most changed shots a lock lists one by one; the counts hold them all.
const MOST_LISTED = 50;
// How many of the states a version's file had since a keep are looked at for the kept shot, newest first.
const MOST_STATES = 20;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const r2 = (x) => Math.round(x * 100) / 100;
const secs = (t) => (t === null || t === undefined ? null : readTime(t)?.toNumber() ?? null);
const list = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0] ?? '');

// What a reply says of how much the owner keeps: '' for nothing.
export function keepsLine({ kept_shots: shots, locked_parts: parts }, { project = null } = {}) {
  const what = [shots ? plural(shots, 'shot') + ' to keep' : null, parts ? plural(parts, 'locked part') : null].filter(Boolean);
  return what.length ? ` The owner has ${list(what)}${project ? ` in ${project}` : ''}: ${project ? 'brief lists them' : 'kept_shots and locked_parts list them'}, to follow before you cut.` : '';
}

const memo = new WeakMap();
// The one keeper of a store: the door, the owner's views, the measurer and the daemon share it.
export function keepsOf(store) {
  let k = memo.get(store);
  if (!k) { k = createKeeps({ store }); memo.set(store, k); }
  return k;
}

// How much of a moment ({ from_s, to_s }) has to stand in a film, in seconds of its clip: half of it, or half a second,
// whichever is less. A shot has to stand whole.
export const enoughOf = (m) => round6(Math.min((m.to_s - m.from_s) / 2, 0.5));

// How well a list of shots ({ asset, in, out }) holds a range of a clip: { state: 'kept', shot } or
// { state: 'shortened', shot, held, lost_* } or { state: 'gone', other }. canon(asset) is the clip a
// copy stands for; shots of the clip that run on from each other count as one. least: how much of it, in
// seconds, is enough, where the owner kept a moment and not a shot (marks.mjs).
export function holdingOf(range, shots, { canon = (a) => a, within = LOOSE_S, least = null } = {}) {
  const clip = canon(range.asset);
  const runs = [];
  shots.forEach((s, i) => {
    if (!s.asset || canon(s.asset) !== clip || typeof s.in !== 'number' || typeof s.out !== 'number') return;
    const last = runs[runs.length - 1];
    if (last && last.to === i - 1 && Math.abs(s.in - last.out) <= within) { last.out = s.out; last.to = i; } else runs.push({ from: i, to: i, in: s.in, out: s.out });
  });
  let best = null;
  for (const r of runs) {
    const held = Math.min(r.out, range.out_s) - Math.max(r.in, range.in_s);
    if (held > 0 && (!best || held > best.held)) best = { ...r, held };
  }
  const other = runs.map((r) => r.from);
  if (!best) return { state: 'gone', shot: null, other };
  const start = Math.max(0, best.in - range.in_s);
  const end = Math.max(0, range.out_s - best.out);
  const index = (i) => shots[i].index ?? i + 1;
  if ((start <= within + 1e-6 && end <= within + 1e-6) || (least !== null && best.held >= least - 1e-6)) return { state: 'kept', shot: index(best.from), at: best.from };
  const lostStart = start > within + 1e-6 ? start : 0;
  const lostEnd = end > within + 1e-6 ? end : 0;
  return {
    state: 'shortened', shot: index(best.from), at: best.from, held: [round6(Math.max(best.in, range.in_s)), round6(Math.min(best.out, range.out_s))],
    lost_start_s: round6(lostStart), lost_end_s: round6(lostEnd), lost_s: round6(lostStart + lostEnd), other: [],
  };
}

// What stands where a shot stood: of the shots of now, the index of the one between the two that were
// the neighbours of shot i of was, or null when there is no one shot there.
export function inPlaceOf(now, was, i) {
  const to = matchShots(now, was);
  const back = new Map(to.map((j, k) => [j, k]).filter(([j]) => j !== null));
  const p = i === 0 ? -1 : back.get(i - 1);
  const n = i === was.length - 1 ? now.length : back.get(i + 1);
  return p === undefined || n === undefined || n - p !== 2 || to[p + 1] !== null ? null : p + 1;
}

export function createKeeps({ store }) {
  const db = store.db;
  const q = {
    standing: db.prepare("SELECT * FROM checks WHERE project = ? AND status = 'standing' AND measure IN (?, ?) ORDER BY event"),
    one: db.prepare('SELECT * FROM checks WHERE id = ?'),
    event: db.prepare('SELECT payload FROM events WHERE id = ?'),
  };
  // The work folders (work-folders/follower.mjs), whose versions are read from files; or null.
  let followed = null;
  const plays = versionShotsOf(store);

  const recordOf = (row) => {
    const p = parse(row.data) ?? {};
    return {
      id: row.id, event: row.event, time: row.time, project: row.project, measure: row.measure, ...(p.condition ?? {}), asset: p.asset ?? null,
      text: p.text ?? null, private: p.words_class === 'P', from: p.from ?? null, liked_in: p.liked_in ?? null, held_by: p.held_by ?? [], stood: p.stood ?? null,
    };
  };
  const standing = (project) => q.standing.all(project, KEPT, LOCKED).map(recordOf);

  // ---------- what a version plays ----------

  // Everything worked out from the log and the followed files as they are now, dropped when either
  // moves on.
  let held = { key: null };
  function now(project) {
    const key = `${store.head().hash}\0${followed?.story.version() ?? 0}\0${keptTurn()}`;
    if (held.key !== key) held = { key, projects: new Map() };
    let p = held.projects.get(project);
    if (!p) {
      p = { canon: null, shots: new Map(), branches: null, byScene: null, records: standing(project), under: new Map(), before: new Map(), holding: new Map(), film: null, filmHolding: new Map(), outcome: new Map() };
      held.projects.set(project, p);
    }
    return p;
  }
  const canonOf = (project) => {
    const p = now(project);
    if (!p.canon) { const of = copyIndexOf(store, project).canonicalOf; p.canon = (a) => of.get(a) ?? a; }
    return p.canon;
  };
  // The shots of a version, in order, as { index, asset, in, out, media?, what? }, with one frame in
  // seconds (0 when no rate is known); or null when cut0 cannot read them.
  function shotsFor(project, id) {
    const p = now(project);
    if (!p.shots.has(id)) p.shots.set(id, readShots(project, id));
    return p.shots.get(id);
  }
  function readShots(project, id) {
    const f = followed?.versionOf(project, id);
    if (f) return f.shots.length ? { shots: f.shots.map((s, i) => piece(s, i)), frame: f.frame, read: f.read } : null;
    const b = store.getBranch(id);
    if (!b || b.project !== project || !b.ranges?.length) return null;
    const direct = b.ranges.map((r, i) => {
      const a = store.getAsset(r.asset);
      const out = secs(r.out) ?? (a?.type === 'sequence' ? null : a?.duration ?? null);
      return a && a.type !== 'sequence' && out !== null ? { index: i + 1, asset: r.asset, in: round6(secs(r.in) ?? 0), out: round6(out) } : null;
    });
    const p = now(project);
    p.fps ??= rateFor(store, project).fps ?? 0;
    const fps = p.fps;
    if (direct.every(Boolean)) return { shots: direct, frame: fps ? 1 / fps : 0 };
    return laidOut(project, id);
  }
  // The same of shots cut0 lays out itself: a version's, or those the film plays in a part (`ref`, as
  // shotsOfVersion takes it).
  function laidOut(project, ref) {
    try {
      const v = shotsOfVersion(store, project, ref, { limit: MOST_SHOTS, cut: true }, OWNER_READER);
      const shots = v.shots.filter((s) => s.clip).map((s) => ({ index: s.index, asset: s.clip, in: s.source_in_s, out: s.source_out_s }));
      return shots.length ? { shots, frame: v.fps ? 1 / v.fps : 0 } : null;
    } catch (e) { if (e instanceof Refusal) return null; throw e; }
  }
  // The same as a followed version's file gave them when an event was written; of any other version,
  // its shots as they are.
  function shotsAt(project, id, event) {
    const was = plays.filedAt(id, saidWhen(event));
    return was ? { shots: was.map((s, i) => piece(s, i)), frame: shotsFor(project, id)?.frame ?? 0 } : shotsFor(project, id);
  }
  const heldIn = (project, c, v) => (v ? holdingOf(c, v.shots, { canon: canonOf(project), within: v.frame > 0 ? v.frame : LOOSE_S, least: c.least_s ?? null }) : null);
  // A followed file's shot. One that names no piece (black, a title) is known by what it says.
  const piece = (s, i) => ({ ...s, index: i + 1, ...(s.asset || (typeof s.media === 'string' && s.media.trim()) ? {} : { media: `nothing named ${s.what ?? ''}` }) });

  // ---------- the parts of the film ----------

  const branches = (project) => { const p = now(project); p.branches ??= store.listBranches({ project }); return p.branches; };
  const sceneOf = (b) => b.scene ?? FILM;
  // The versions of a part, oldest first.
  function versionsIn(project, scene) {
    const p = now(project);
    if (!p.byScene) {
      p.byScene = new Map();
      for (const b of branches(project)) { const l = p.byScene.get(sceneOf(b)); if (l) l.push(b); else p.byScene.set(sceneOf(b), [b]); }
    }
    return p.byScene.get(scene) ?? [];
  }
  const under = (project, scene) => { const p = now(project); if (!p.under.has(scene)) p.under.set(scene, store.scenesUnder(project, scene)); return p.under.get(scene); };
  const before = (project, scene) => { const p = now(project); if (!p.before.has(scene)) p.before.set(scene, store.scenesBefore(project, [scene])); return p.before.get(scene); };
  // How a version's part stands to the part a keep or lock is on: 'same', 'around' (it holds that
  // part), 'inside', or null when one has nothing to do with the other. A part that came from the
  // other by a change of the scenes counts as inside it.
  function relation(project, on, scene) {
    if (scene === on) return 'same';
    if (under(project, scene).has(on)) return 'around';
    if (under(project, on).has(scene) || before(project, scene).has(on)) return 'inside';
    return null;
  }
  // Whether a version appeared after an event, or plays something else now than it did then.
  const changedAfter = (b, event) => Number(b.id.slice(1)) > event || plays.changedSince(b.id, saidWhen(event)) !== null;
  const newestIn = (project, scene) => versionsIn(project, scene).at(-1) ?? null;
  // What the film is made of now: the versions it plays (scene-tree.mjs madeOf), and the parts with no
  // version that play their cut of a Final Cut project.
  function inFilm(project) {
    const p = now(project);
    if (!p.film) {
      const film = filmOf(store, project, { branches: branches(project) });
      p.film = madeOf(film, (scene) => newestIn(project, scene)?.id);
      const has = new Set(p.film.map((x) => x.scene));
      for (const n of film.nodes.values()) if (n.plays === 'cut' && !n.covered_by && !n.under && !has.has(n.id)) p.film.push({ scene: n.id, branch: null, ref: n.id });
    }
    return p.film;
  }
  const filmShots = (project, x) => (x.pinned ? shotsAt(project, x.branch, x.pinned) : x.branch ? shotsFor(project, x.branch) : laidOut(project, x.ref));
  const filmPlays = (project, b) => inFilm(project).some((x) => x.ref === b.id);
  const reached = (project, c, b) => changedAfter(b, c.event) || newestIn(project, sceneOf(b))?.id === b.id || filmPlays(project, b);

  // ---------- a kept shot against a version ----------

  function holding(project, c, id) {
    const p = now(project);
    const k = `${c.id}\0${id}`;
    if (!p.holding.has(k)) p.holding.set(k, heldIn(project, c, shotsFor(project, id)));
    return p.holding.get(k);
  }
  const keeps = (project, c, id) => holding(project, c, id)?.state === 'kept';
  // The same of what the film plays in a part.
  function filmHolding(project, c, x) {
    const p = now(project);
    const k = `${c.id}\0${x.scene}`;
    if (!p.filmHolding.has(k)) p.filmHolding.set(k, heldIn(project, c, filmShots(project, x)));
    return p.filmHolding.get(k);
  }
  const filmHolds = (project, c, x) => filmHolding(project, c, x)?.state === 'kept';
  // The version this one was made from, or the one before that, that held the shot; else the newest
  // earlier version of the same part that did; else the one the owner kept it from.
  function lastWith(project, c, b) {
    for (let id = b.parent, n = 0; id && n < 100; n++) {
      if (keeps(project, c, id)) return store.getBranch(id);
      id = store.getBranch(id)?.parent;
    }
    const n = Number(b.id.slice(1));
    const own = [...versionsIn(project, sceneOf(b)), ...[...before(project, sceneOf(b))].flatMap((s) => versionsIn(project, s))]
      .filter((x) => Number(x.id.slice(1)) < n).sort((x, y) => Number(y.id.slice(1)) - Number(x.id.slice(1)));
    return own.find((x) => keeps(project, c, x.id)) ?? (c.from?.version && c.from.version !== b.id && keeps(project, c, c.from.version) ? store.getBranch(c.from.version) : null);
  }
  // Whether the part a version is of held the shot when the owner kept it, or has since: in one of its
  // versions, or as the film plays it, by an earlier version he picked.
  function partHeld(project, c, b) {
    if (c.from?.version === b.id || c.held_by.includes(b.id)) return true;
    const scenes = [sceneOf(b), ...before(project, sceneOf(b))];
    if ([c.from?.version, ...c.held_by].some((id) => id && scenes.includes(store.getBranch(id)?.scene ?? FILM))) return true;
    // The version itself, before its file was saved again.
    const frame = shotsFor(project, b.id)?.frame ?? 0;
    if (plays.pastShots(b.id, c.event, MOST_STATES).some((was) => heldIn(project, c, { shots: was, frame })?.state === 'kept')) return true;
    if (inFilm(project).some((x) => x.branch && scenes.includes(x.scene) && Number(x.branch.slice(1)) < Number(b.id.slice(1)) && filmHolds(project, c, x))) return true;
    const list = scenes.flatMap((s) => versionsIn(project, s)).filter((x) => Number(x.id.slice(1)) < Number(b.id.slice(1)));
    const then = list.filter((x) => Number(x.id.slice(1)) < c.event).at(-1);
    return list.some((x) => (x === then || Number(x.id.slice(1)) > c.event) && keeps(project, c, x.id));
  }
  // What stands where the shot stood, against the version that last held it.
  function standsThere(project, c, b, last) {
    if (!last) return null;
    const now_ = shotsFor(project, b.id).shots;
    const at = inPlaceOf(now_, shotsFor(project, last.id).shots, holding(project, c, last.id).at);
    if (at === null) return null;
    const s = now_[at];
    return { shot: s.index, clip: s.asset ?? null, in_s: typeof s.in === 'number' ? s.in : null, out_s: typeof s.out === 'number' ? s.out : null };
  }
  function keepOutcome(project, c, b) {
    const how = relation(project, c.scene ?? FILM, sceneOf(b));
    const v = how ? shotsFor(project, b.id) : null;
    if (!v) return null;
    const h = holding(project, c, b.id);
    // A version that holds it says so whatever its age; one that does not is asked only when reached.
    if (h.state === 'kept') return { check: c, state: 'kept', shot: h.shot };
    if (!reached(project, c, b) || (c.liked_in?.version && !changedAfter(b, c.event))) return null;
    if (how === 'inside') {
      if (!partHeld(project, c, b)) return null;
      if (inFilm(project).some((x) => x.scene !== sceneOf(b) && relation(project, c.scene ?? FILM, x.scene) && filmHolds(project, c, x))) return null;
    }
    const last = lastWith(project, c, b);
    // With no other version that holds it: the version he kept it from, as it stood then.
    const own = last || c.from?.version !== b.id ? null : { version: b.id, shot: c.from.shot, changed: true };
    const there = h.state === 'gone' ? standsThere(project, c, b, last) : null;
    return {
      check: c, state: h.state, shot: h.shot, held: h.held ?? null,
      lost_s: h.state === 'gone' ? round6(c.out_s - c.in_s) : h.lost_s, lost_start_s: h.lost_start_s ?? null, lost_end_s: h.lost_end_s ?? null,
      other_shots: h.other.map((i) => v.shots[i].index), replaced_by: there,
      stood: last ? { version: last.id, shot: holding(project, c, last.id).shot } : own,
      unread: v.shots.filter((s) => !s.asset).length,
    };
  }

  // ---------- a locked part against a version ----------

  // The locked version's shots as they stood when the owner locked it.
  function stoodShots(project, l) {
    if (l.stood?.read) {
      const value = parse(q.event.get(l.stood.read)?.payload)?.value;
      return (value?.shots ?? []).map((s, i) => piece({ ...s, asset: s.asset ?? (s.media ? followed?.clipOf(project, s.media, s) ?? null : null) }, i));
    }
    return (l.stood?.shots ?? []).map(([asset, from, to], i) => ({ index: i + 1, asset, in: from, out: to }));
  }
  function lockOutcome(project, l, b) {
    const how = relation(project, l.scene, sceneOf(b));
    if (!how) return null;
    const own = b.id === l.version;
    if (!own && !reached(project, l, b)) return null;
    const r = lockChanges(project, l, shotsFor(project, b.id), how);
    return own && !r.changes ? null : r;
  }
  // What shots change of a locked part, theirs standing to it as `how` says.
  function lockChanges(project, l, v, how) {
    if (!v) return { check: l, changes: null, counts: null, shots: [], lost: [] };
    const canon = canonOf(project);
    const same = (s) => (s.asset ? { ...s, asset: canon(s.asset) } : s);
    const was = stoodShots(project, l).map(same);
    const is = v.shots.map(same);
    const to = matchShots(is, was);
    const all = changesOf(is, was, to, v.frame > 0 ? v.frame : LOOSE_S);
    // A version of a larger part plays the locked one among others: what is new counts only between
    // the locked shots. One of a smaller part plays some of it: what it leaves out is not counted.
    const at = to.map((j, i) => (j === null ? null : i)).filter((i) => i !== null);
    const mine = (i) => how !== 'around' || (at.length > 0 && i > at[0] && i < at[at.length - 1]);
    const shots = [];
    all.forEach((c, i) => {
      if (c.change === 'same' || (c.change === 'new' && !mine(i))) return;
      shots.push({ shot: is[i].index, change: c.change === 'new' ? 'added' : c.change, ...(c.trimmed ? { trimmed: true } : {}), was: c.was === undefined ? null : was[c.was].index });
    });
    const lost = how === 'inside' ? [] : removedOf(was, to).map((j) => ({ was: was[j].index, clip: was[j].asset ?? null, in_s: was[j].in ?? null, out_s: was[j].out ?? null }));
    const n = (k) => shots.filter((s) => s.change === k).length;
    const counts = { trimmed: shots.filter((s) => s.change === 'trimmed' || s.trimmed).length, moved: n('moved'), removed: lost.length, added: n('added'), adjusted: n('adjusted') };
    const changes = shots.length + lost.length;
    return { check: l, changes, counts, shots, lost, same: was.length - lost.length - shots.filter((s) => s.was !== null).length, of: was.length };
  }

  // Whether the film, as it plays now, holds a kept shot whole somewhere it may stand; null when it
  // plays nothing there, or nothing cut0 can read holds it and there is more.
  function filmKeeps(project, c) {
    const there = inFilm(project).filter((x) => relation(project, c.scene ?? FILM, x.scene));
    if (there.some((x) => filmHolds(project, c, x))) return true;
    return there.length && there.every((x) => filmHolding(project, c, x)) ? false : null;
  }
  // Whether it plays a locked part as he locked it; null when it plays nothing there, or cut0 cannot
  // read all of it: what the parts inside a locked one leave out of it is not known of any one of them.
  function filmLocked(project, l) {
    const said = inFilm(project).flatMap((x) => { const how = relation(project, l.scene, x.scene); return how ? [[how, lockChanges(project, l, filmShots(project, x), how).changes]] : []; });
    if (said.some(([, n]) => n > 0)) return false;
    return said.length && said.every(([how, n]) => how !== 'inside' && n === 0) ? true : null;
  }

  // Whether the film or any version holds a kept shot now, its newest first: a version is judged by what
  // it plays now, and one he picked whose file changed since by the shots the film plays of it. One that
  // nothing holds any more is kept all the same, but speaks for no suggestion (learning.mjs).
  function stillHeld(project, id) {
    const c = now(project).records.find((x) => x.id === id && x.measure === KEPT);
    if (!c) return false;
    return (!!c.from?.version && keeps(project, c, c.from.version)) || filmKeeps(project, c) === true || branches(project).some((b) => keeps(project, c, b.id));
  }
  // Whether an act of his (act-records.mjs) may speak for a suggestion in that respect.
  const holdsAct = (project, a) => a.kind !== 'kept_shot' || stillHeld(project, a.id);

  // What a version does to all the owner keeps: { kept, broken, locked }.
  function outcomeOf(project, id) {
    const p = now(project);
    if (!p.outcome.has(id)) {
      const b = p.records.length ? store.getBranch(id) : null;
      const out = { kept: [], broken: [], locked: [] };
      if (b && b.project === project) {
        for (const c of p.records) {
          if (c.measure === KEPT) { const r = keepOutcome(project, c, b); if (r) (r.state === 'kept' ? out.kept : out.broken).push(r); }
          else { const r = lockOutcome(project, c, b); if (r) out.locked.push(r); }
        }
      }
      p.outcome.set(id, out);
    }
    return p.outcome.get(id);
  }

  // The same as entries of a version's kept result (version-results.mjs): ids, ranges and counts, no
  // words of the owner's and no file name.
  function rulesFor(project, id) {
    const o = outcomeOf(project, id);
    const entry = (c, breaks, shots, more) => ({ check: c.id, measure: c.measure, level: 'work', says: KEEP_MEASURES[c.measure].says(c), breaks, shots, ...more });
    return [
      ...o.kept.map((r) => entry(r.check, 0, [], {})),
      ...o.broken.map((r) => entry(r.check, 1, r.shot === null ? [] : [r.shot], { kept: brokenRaw(r), line: brokenLine(r, { name: null, stood: r.stood?.version }) })),
      ...o.locked.map((r) => entry(r.check, r.changes ?? 0, r.shots.map((s) => s.shot).slice(0, MOST_LISTED), { locked: { version: r.check.version, changes: r.changes, ...(r.counts ?? {}) }, line: lockLine(r, { part: r.check.scene, version: r.check.version }) })),
    ];
  }

  // What a followed file says a version plays, for the fingerprint of its state; null for any other.
  const filedShots = (project, id) => followed?.versionOf(project, id)?.shots.map((s) => [
    s.asset ?? null, s.media ?? null, s.in ?? null, s.out ?? null, s.what ?? null, ...(SHOWN.some((k) => s[k] !== undefined) ? [SHOWN.map((k) => s[k] ?? null)] : []),
  ]) ?? null;

  // ---------- in words ----------

  const brokenRaw = (r) => ({
    clip: r.check.asset, in_s: r.check.in_s, out_s: r.check.out_s, ...(r.check.least_s ? { moment: true } : {}), state: r.state, shot: r.shot, held: r.held, lost_s: r.lost_s, lost_start_s: r.lost_start_s, lost_end_s: r.lost_end_s,
    other_shots: r.other_shots, replaced_by: r.replaced_by, stood: r.stood,
  });
  const spanOf = (c) => `${r2(c.in_s)} to ${r2(c.out_s)} s of ${c.asset}`;
  function brokenLine(r, { name, stood }) {
    const what = `${name ? `${name}, ` : ''}${spanOf(r.check)}`;
    const was = !r.stood ? '' : r.stood.changed ? ` It stood as shot ${r.stood.shot} of this version, which changed since the shot was kept.` : ` It stood as shot ${r.stood.shot} of ${stood ?? r.stood.version}.`;
    if (r.state === 'shortened') {
      const lost = [r.lost_start_s ? `${r2(r.lost_start_s)} s at its start` : null, r.lost_end_s ? `${r2(r.lost_end_s)} s at its end` : null].filter(Boolean);
      return `A kept shot is cut too short: ${what}. Shot ${r.shot} loses ${lost.join(' and ')}.`;
    }
    return `A kept shot is missing: ${what}.${r.replaced_by ? ` Shot ${r.replaced_by.shot} stands in its place.` : ''}${r.other_shots.length ? ` Shot${r.other_shots.length === 1 ? '' : 's'} ${list(r.other_shots.map(String))} play${r.other_shots.length === 1 ? 's' : ''} another moment of the clip.` : ''}${was}`
      + (r.unread ? ` ${plural(r.unread, 'shot')} of this version name${r.unread === 1 ? 's' : ''} a piece cut0 could not place.` : '');
  }
  function lockLine(r, { part, version }) {
    const head = `${part} is locked as it stands in ${version}.`;
    if (r.changes === null) return `${head} cut0 cannot read the shots of this version, so it cannot say what it changes.`;
    if (!r.changes) return `${head} This version changes nothing in it.`;
    if (!r.same && !r.shots.some((s) => s.was !== null)) return `${head} This version is a new cut of it: none of its ${plural(r.of, 'shot')} is left.`;
    const c = r.counts;
    const did = [c.trimmed ? `trims ${c.trimmed}` : null, c.moved ? `moves ${c.moved}` : null, c.removed ? `drops ${c.removed}` : null, c.adjusted ? `shows ${c.adjusted} in another way` : null].filter(Boolean);
    const said = [did.length ? `${list(did)}, out of its ${plural(r.of, 'shot')}` : null, c.added ? `adds ${plural(c.added, 'shot')}` : null].filter(Boolean);
    return `${head} This version ${said.join(', and ')}.`;
  }

  // ---------- as one reader may see it ----------

  // reader: { owner, seen(project, class), shown(about), speechSeen? }. The owner sees what a followed
  // file calls a shot and a clip's file name; an agent sees what cut0's own reading of the clip says,
  // and nothing about a clip the owner holds.
  function viewFor(project, reader = OWNER_READER) {
    let labels = null;
    // Beside a version he named: that it changed since.
    const since = (id, c) => { const x = sinceFor(sinceSaid(plays.changedSince(id, saidWhen(c.event))), reader); return x ? { changed_since: x } : {}; };
    const told = (c) => reader.owner || !c.asset || reader.shown({ asset: c.asset, in_s: c.in_s ?? null, out_s: c.out_s ?? null });
    const words = (c) => (c.text === null ? null : reader.owner || !c.private || reader.seen(project, 'P') ? c.text : PRIVATE);
    const sceneName = (id) => {
      if (!id || id === FILM) return 'the whole film';
      const r = store.sceneRow(project, id);
      return r && (reader.owner || reader.seen(project, r.class)) ? r.name : id;
    };
    const labelOf = (id) => {
      const b = id ? store.getBranch(id) : null;
      return b && (reader.owner || reader.seen(project, b.class)) ? b.label : null;
    };
    const named = (id) => { const l = labelOf(id); return l ? `${l} (${id})` : id; };
    // What a kept clip is, in a few words, or null.
    function whatIs(c) {
      if (!told(c)) return null;
      if (reader.owner) {
        // As that version's file called the shot when he kept it.
        const v = c.from ? shotsAt(project, c.from.version, c.event) : null;
        const at = heldIn(project, c, v)?.at;
        const said = at !== undefined ? v.shots[at]?.what : null;
        if (typeof said === 'string' && said.trim()) return said.trim();
      } else if (!reader.shown({ asset: c.asset, in_s: null, out_s: null })) return null;
      const a = store.getAsset(c.asset);
      if (!a) return null;
      labels ??= loadProjectLabelContext(store, project, { isOwner: !!reader.owner, seen: reader.seen, speechSeen: reader.speechSeen ?? (() => false) });
      const l = labels.forAsset(a);
      return l.label_source !== 'filename' ? l.label : reader.owner && l.file_name !== a.id ? l.file_name : null;
    }
    // Which version of a part they liked it in, or kept it from: { version, label, part } or { cut, part }, the shot in it
    // where that is known, and `line`; null where they did neither.
    function likedIn(c) {
      const l = c.liked_in ?? (c.from ? { version: c.from.version, shot: c.from.shot } : null);
      if (!l) return null;
      const part = l.version ? sceneName(store.getBranch(l.version)?.scene) : l.part;
      return { ...l, ...(l.version ? { label: labelOf(l.version) } : {}), part, line: `${l.shot ? `shot ${l.shot} of ` : ''}${l.version ? `${named(l.version)}, a version of ${part}` : `${l.cut}, in ${part}`}` };
    }
    const quote = (c) => { const w = words(c); return typeof w === 'string' ? ` The owner's words: "${w}"` : ''; };
    // Of the version's other shots an agent gets numbers: a followed file's clips and ranges are the
    // owner's side alone.
    const numbered = (x, k) => (!x || reader.owner ? x : { [k]: x[k] });

    function keptOut(c) {
      const head = { id: c.id, scene: c.scene ?? null, scene_name: c.scene ? sceneName(c.scene) : null, time: c.time };
      if (!told(c)) return { ...head, ...HELD, text: words(c), line: 'The owner keeps a shot of a clip he holds back from agents: say so, and ask him before you cut around it.' };
      const what = whatIs(c);
      const liked = c.liked_in && likedIn(c);
      return {
        ...head, clip: c.asset, in_s: c.in_s, out_s: c.out_s, what, text: words(c), from: c.from ? { version: c.from.version, label: labelOf(c.from.version), shot: c.from.shot, ...since(c.from.version, c) } : null,
        ...(liked ? { liked_in: { ...c.liked_in, part: liked.part, ...(liked.label ? { label: liked.label } : {}) } } : {}),
        line: `${reader.owner ? 'Kept' : 'Keep'}: ${what ? `${what}, ` : ''}${spanOf(c)}, ${c.least_s ? `at least ${r2(c.least_s)} s of it, ` : reader.owner ? '' : 'whole, '}${c.scene ? `in ${sceneName(c.scene)}` : 'anywhere in the film'}.${liked ? ` Liked ${liked.shot ? 'as' : 'in'} ${liked.line}.` : ''}${quote(c)}`,
      };
    }
    const lockedOut = (l) => ({
      id: l.id, scene: l.scene, scene_name: sceneName(l.scene), version: l.version, version_label: labelOf(l.version), ...since(l.version, l), shots: l.shots, time: l.time, text: words(l),
      line: `${sceneName(l.scene)} is locked as it stands in ${named(l.version)}: ${plural(l.shots, 'shot')}.${reader.owner ? '' : ' You may propose a new version of it; that version will say the part is locked and what it changes.'}${quote(l)}`,
    });

    // What one version does to what the owner keeps, or null when nothing of it reaches the version:
    // { covered, kept, broken, locked, line }.
    function forVersion(id) {
      const o = outcomeOf(project, id);
      if (!o.kept.length && !o.broken.length && !o.locked.length) return null;
      const broken = o.broken.map((r) => {
        const c = r.check;
        if (!told(c)) return { check: c.id, ...HELD, state: r.state, lost_s: r.lost_s, text: words(c), line: 'A kept shot of a clip the owner holds back from agents is missing or cut short here.' };
        const what = whatIs(c);
        return { check: c.id, what, text: words(c), ...brokenRaw(r), replaced_by: numbered(r.replaced_by, 'shot'), line: `${brokenLine(r, { name: what, stood: r.stood ? named(r.stood.version) : null })}${quote(c)}` };
      });
      const locked = o.locked.map((r) => ({
        check: r.check.id, scene: r.check.scene, scene_name: sceneName(r.check.scene), version: r.check.version, version_label: labelOf(r.check.version), text: words(r.check),
        changes: r.changes, ...(r.counts ?? {}), shots: r.shots.slice(0, MOST_LISTED), lost: r.lost.slice(0, MOST_LISTED).map((x) => numbered(x, 'was')),
        line: `${lockLine(r, { part: sceneName(r.check.scene), version: named(r.check.version) })}${quote(r.check)}`,
      }));
      const said = [...locked, ...broken].map((x) => x.line);
      return { covered: o.kept.length + o.broken.length, kept: o.kept.length, broken, locked, line: said.length ? said.join(' ') : `Holds ${o.kept.length === 1 ? 'the kept shot' : `all ${o.kept.length} kept shots`} that reach${o.kept.length === 1 ? 'es' : ''} it.` };
    }

    // The keeps and locks that reach a part (all of them with no part given), the part's own first,
    // each with the versions that break it now, of the newest of each part and the ones the film plays;
    // and whether the film holds it as it plays now (`in_film`).
    function reaching(scene = null) {
      const p = now(project);
      const mine = p.records.filter((c) => !scene || scene === FILM || relation(project, c.scene ?? FILM, scene));
      const rank = (c) => (scene && (c.scene ?? FILM) === scene ? 0 : c.scene ? 1 : 2);
      mine.sort((a, b) => rank(a) - rank(b) || a.event - b.event);
      const now_ = mine.length ? new Set([...branches(project).map((b) => newestIn(project, sceneOf(b)).id), ...inFilm(project).filter((x) => x.ref === x.branch).map((x) => x.branch)]) : new Set();
      const asked = branches(project).filter((b) => now_.has(b.id) && (reader.owner || reader.seen(project, b.class)));
      const brokenBy = (c) => asked.filter((b) => {
        const o = outcomeOf(project, b.id);
        return o.broken.some((r) => r.check.id === c.id) || o.locked.some((r) => r.check.id === c.id && r.changes);
      }).map((b) => b.id);
      return {
        kept_shots: mine.filter((c) => c.measure === KEPT).map((c) => ({ ...keptOut(c), broken_in: brokenBy(c), in_film: filmKeeps(project, c) })),
        locked_parts: mine.filter((c) => c.measure === LOCKED).map((c) => ({ ...lockedOut(c), changed_in: brokenBy(c), in_film: filmLocked(project, c) })),
      };
    }
    // Which kept shots each shot of a version holds: shot index to check ids, for the owner's marks.
    function marks(id) {
      const out = new Map();
      for (const r of outcomeOf(project, id).kept) out.set(r.shot, [...(out.get(r.shot) ?? []), r.check.id]);
      return out;
    }
    return { forVersion, reaching, marks, say: { told, whatIs, named, labelOf, likedIn } };
  }
  const countsFor = (project, scene = null) => {
    const list_ = now(project).records.filter((c) => !scene || scene === FILM || relation(project, c.scene ?? FILM, scene));
    return { kept_shots: list_.filter((c) => c.measure === KEPT).length, locked_parts: list_.filter((c) => c.measure === LOCKED).length };
  };

  // ---------- the owner's two actions ----------

  const no = (field, fix, status) => { throw new Refusal({ field, fix }, status); };
  // A standing record of the project to let go of, or a refusal.
  function standingOne(project, id, measure, field) {
    const row = typeof id === 'string' ? q.one.get(id) : null;
    const what = measure === KEPT ? 'kept shot' : 'locked part';
    if (!row || row.project !== project || row.measure !== measure) no(field, `${JSON.stringify(id)} is no ${what} of project ${project}: give the id of one from the list of what is kept.`);
    if (row.status !== 'standing') no(field, `this ${what} was let go already.`, 409);
    return row;
  }
  function wordsOf(input) {
    if (input.text !== undefined && input.text !== null && (!isStr(input.text) || !input.text.trim() || input.text.length > TEXT_MAX)) no('text', `text is the owner's own words, up to ${TEXT_MAX} characters. Leave it out when there are none.`);
    if (input.class !== undefined && !['D', 'P'].includes(input.class)) no('class', 'class is "D", words agents may read, or "P", words kept from them.');
    const text = input.text?.trim() || null;
    return text ? { text, ...(input.class === 'P' ? { words_class: 'P' } : {}) } : {};
  }
  const draft = (project, payload, request) => ({ kind: 'check', project, ref_prefix: 'q', about: null, class: payload.words_class === 'P' ? 'P' : 'D', payload: { ...payload, request: requestMeta(request) } });
  function opened(input, allowed, what) {
    const bad = unknownFields(input, ['op', 'project', ...allowed], { what });
    if (bad.length) throw new Refusal(bad);
    checkProjectId(input.project, 'project');
    store.needProject(input.project);
    return input.project;
  }
  function versionIn(project, id, field = 'version') {
    const b = typeof id === 'string' && /^b\d+$/.test(id) ? store.getBranch(id) : null;
    if (!b || b.project !== project) no(field, `${JSON.stringify(id)} is no version of project ${project}: give a version's id, like "b12".`);
    return b;
  }
  function partIn(project, value) {
    if (value === undefined || value === null) return null;
    const s = store.sceneFor(project, value, 'scene');
    if (!s?.id) no('scene', `no part named ${JSON.stringify(value)} in project ${project}: give a part's id, like "sc12", or leave scene out to keep the shot anywhere in the film.`);
    return s.id === FILM ? null : s.id;
  }

  // The newest version of each part that holds a range now, the one the film plays there, and each version of a
  // Final Cut project that does, so one that loses it later is told: { held_by } or {}. but: one left out.
  function heldNow(project, range, but = null) {
    const holds = (v) => heldIn(project, range, v)?.state === 'kept';
    const by = [...new Set([
      ...[...new Set([...branches(project).map((b) => newestIn(project, sceneOf(b))), ...branches(project).filter((b) => b.sequence)])].filter((b) => holds(shotsFor(project, b.id))).map((b) => b.id),
      ...inFilm(project).filter((x) => x.branch && holds(filmShots(project, x))).map((x) => x.branch),
    ])].filter((id) => id !== but);
    return by.length ? { held_by: by } : {};
  }
  // Where a shot was liked, when that was while a version of a part played: a time of what an agent made, or of the cut
  // the version is from, written as a comment's is.
  function likedAt(project, origin, range) {
    const made = /^made:(b\d+)(?::\d+(?:\.\d+)?)?$/.exec(isStr(origin) ? origin : '');
    if (made) {
      const { id } = versionIn(project, made[1], 'origin');
      const at = heldIn(project, range, shotsFor(project, id));
      return { version: id, ...(at?.state === 'kept' ? { shot: at.shot } : {}) };
    }
    const at = parseNoteOrigin(origin) && shotOfNote(store, project, origin);
    if (!at) no('origin', 'origin is where the shot was liked: "made:<version>:<seconds>", or "watch:<cut>:<seconds>" with a cut that was sent.');
    return { cut: at.film, part: at.part, shot: at.shot };
  }
  function keepDraft(input, request) {
    const project = opened(input, ['version', 'shot', 'asset', 'in', 'out', 'moment', 'scene', 'origin', 'text', 'class', 'let_go'], 'keep');
    if (input.let_go !== undefined) {
      standingOne(project, input.let_go, KEPT, 'let_go');
      return draft(project, { retire: input.let_go }, request);
    }
    let asset = input.asset;
    let from = secs(input.in);
    let to = secs(input.out);
    let kept = null;
    if (input.version !== undefined) {
      const b = versionIn(project, input.version);
      const v = shotsFor(project, b.id);
      if (!Number.isInteger(input.shot) || input.shot < 1) no('shot', 'shot is the number of the shot in that version, from 1.');
      const s = v?.shots.find((x) => x.index === input.shot);
      if (!s) no('shot', `${b.id} has no shot ${input.shot} that cut0 can read${v ? `; it has ${plural(v.shots.length, 'shot')}` : ''}.`);
      if (!s.asset) no('shot', `cut0 does not have the clip of shot ${input.shot}, so it cannot watch over it: add the clip to the project first.`);
      if (typeof s.in !== 'number' || typeof s.out !== 'number') no('shot', `the file does not say which range of its clip shot ${input.shot} plays, so it cannot be kept.`);
      if (asset !== undefined && canonOf(project)(asset) !== canonOf(project)(s.asset)) no('asset', `shot ${input.shot} of ${b.id} plays another clip: leave asset out.`);
      asset = s.asset;
      from ??= s.in;
      to ??= s.out;
      kept = { version: b.id, shot: s.index };
    } else if (input.shot !== undefined) no('version', 'shot is a shot of a version: give version too, or asset with in and out.');
    if (typeof asset !== 'string' || !ASSET_ID.test(asset) || !store.inProject(project, asset)) no('asset', `give the shot to keep: version and shot, or asset (a clip of project ${project}) with in and out in seconds.`);
    if (from === null || to === null || !(from >= 0) || !(to > from)) no(from === null || !(from >= 0) ? 'in' : 'out', 'in and out are seconds of the clip, out after in.');
    const length = store.getAsset(asset)?.duration ?? null;
    if (length !== null && to > length + LOOSE_S) no('out', `the clip is ${r2(length)} s long: out is past its end.`);
    if (input.moment !== undefined && typeof input.moment !== 'boolean') no('moment', 'moment is true for one they like and that may be trimmed, else leave it out.');
    // A moment they like may be trimmed: some of it is enough. A shot stays whole.
    const range = { asset, in_s: round6(from), out_s: round6(to), ...(input.moment ? { least_s: enoughOf({ from_s: from, to_s: to }) } : {}) };
    const scene = partIn(project, input.scene);
    const canon = canonOf(project);
    const twin = standing(project).find((c) => c.measure === KEPT && canon(c.asset) === canon(asset) && (c.scene ?? null) === scene && Math.abs(c.in_s - from) < 0.005 && Math.abs(c.out_s - to) < 0.005);
    if (twin) no(input.version !== undefined ? 'shot' : 'asset', `this shot is kept already (${twin.id}).`, 409);
    return draft(project, {
      measure: KEPT, condition: { in_s: range.in_s, out_s: range.out_s, ...(range.least_s ? { least_s: range.least_s } : {}), ...(scene ? { scene } : {}) }, scope: 'video', asset, ...(kept ? { from: kept } : {}), ...(input.origin !== undefined ? { liked_in: likedAt(project, input.origin, { asset, in_s: from, out_s: to }) } : {}), ...heldNow(project, range, kept?.version), ...wordsOf(input),
    }, request);
  }

  function lockDraft(input, request) {
    const project = opened(input, ['version', 'scene', 'text', 'class', 'unlock'], 'lock');
    if (input.unlock !== undefined) {
      standingOne(project, input.unlock, LOCKED, 'unlock');
      return draft(project, { retire: input.unlock }, request);
    }
    const b = versionIn(project, input.version);
    const scene = sceneOf(b);
    if (input.scene !== undefined && input.scene !== null) {
      const named = store.sceneFor(project, input.scene, 'scene')?.id ?? null;
      if (named !== scene) no('scene', `${b.id} is a version of ${scene}, not of ${JSON.stringify(input.scene)}: leave scene out, or give a version of that part.`);
    }
    const v = shotsFor(project, b.id);
    if (!v) no('version', `cut0 cannot read the shots of ${b.id}, so it could not say what a later version changes: lock a version whose shots it can read.`);
    const old = standing(project).find((c) => c.measure === LOCKED && c.scene === scene);
    if (old?.version === b.id && !lockOutcome(project, old, b)) no('version', `this part is locked as it stands in ${b.id} already (${old.id}).`, 409);
    return draft(project, {
      measure: LOCKED, condition: { scene, version: b.id, shots: v.shots.length }, scope: 'video',
      // As it stands now: the state of its file that was read, or its shots.
      stood: v.read ? { read: v.read } : { shots: v.shots.map((s) => [s.asset, s.in, s.out]) },
      ...(old ? { supersedes: old.id } : {}), ...wordsOf(input),
    }, request);
  }
  // The moments the owner keeps at once from what was noted of their words (marks.mjs), each a kept shot like
  // any other, of which least_s seconds are enough. rows: [{ asset, in_s, out_s, least_s, text }].
  function keepMoments(project, rows, request) {
    return rows.map(({ asset, in_s, out_s, least_s, text }) => {
      const range = { asset, in_s: round6(in_s), out_s: round6(out_s), least_s };
      return draft(project, {
        measure: KEPT, condition: { in_s: range.in_s, out_s: range.out_s, least_s }, scope: 'video', asset, ...heldNow(project, range),
        // Words an agent wrote down of theirs: kept from agents, as the list they stand in is.
        ...(text ? { text: text.slice(0, TEXT_MAX), words_class: 'P' } : {}),
      }, request);
    });
  }
  const letGoMoments = (project, is, request) => standing(project).filter((c) => c.measure === KEPT && c.asset && is(c)).map((c) => draft(project, { retire: c.id }, request));

  store.ownerOp('keep', keepDraft);
  store.ownerOp('lock', lockDraft);

  // ---------- the owner's read ----------

  function route(p, query) {
    if (p !== '/api/board/keeps') return undefined;
    const bad = [...query.keys()].find((k) => k !== 'project');
    if (bad) no(bad, `unknown query parameter ${JSON.stringify(bad)} on keeps: give project.`);
    const project = query.get('project');
    checkProjectId(project, 'project');
    store.needProject(project);
    const r = viewFor(project).reaching();
    return { project, ...r, line: `${plural(r.kept_shots.length, 'shot')} kept, ${plural(r.locked_parts.length, 'part')} locked.` };
  }

  // Asking for a shot back (shot-back.mjs), which reads versions as the keeps do.
  const back = createShotBack({
    store, keeps: { shotsFor, shotsAt, holding, newestIn, lastWith, relation, sceneOf, changedAfter, standing, versionIn, viewFor, followed: () => followed, standingOne: (project, id, field) => standingOne(project, id, KEPT, field) },
  });
  store.shotBackDraft = back.draft;

  return {
    // The work folders, so versions read from files are read here too.
    follow(workFolders) { followed = workFolders; held = { key: null }; },
    standing, canonOf, keepMoments, letGoMoments, stillHeld, holdsAct, viewFor, countsFor, rulesFor, filedShots, shotsFor, shotsAt, route, shotBack: back.shown, shotsFound: back.found,
  };
}
