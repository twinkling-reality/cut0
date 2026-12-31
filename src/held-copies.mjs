// The owner holds a clip, not a file of it. After each write that holds a file, or that may link two files
// (copies.mjs), every file of the same clip as a held one is held too, and in the same write, so that no
// read comes between. A hold taken over names the file it comes from (copy_of).
//
// Where the look at two files could not say (copy-look.mjs: nothing moves in them, and what is heard agrees),
// they are not linked. Beside a held one the other is held all the same, since what is told once cannot be
// taken back. That hold names the held file too (like); it is handed to its own copies, and to nothing that
// looks like it in turn.
//
// A link that is undone leaves both files held, until the owner lets each go. When he lets a clip go, what was
// held only for looking like it goes with it. When he lets go what looked like another, that one alone goes, and
// the two are not held for each other again (apart).
import { linkedTo, looksOf, pairsOf } from './copies.mjs';
import { onlySoundParts } from './copy-look.mjs';
import { mergeHolds, round6 } from './records.mjs';

// What files are told to be one clip by.
const TOLD_BY = new Set(['copy.of', 'loudness.momentary', 'motion.ydif']);
// Two files are laid side by side to a frame or two: so much more of the other is held, in seconds.
const MORE = 0.1;
// Where nothing moves, one may begin this much later than the other (LAG in copy-look.mjs).
const APART = [-0.15, 0.15];
const SAME_TIME = 2000; // milliseconds two files of one recording may differ in when they say it was made

// The files an event may hold or link.
export function mayHold(store, ev, payload) {
  if (ev.kind === 'observation') return TOLD_BY.has(payload.name) && ev.about_asset ? [ev.about_asset] : [];
  if (ev.kind === 'asset-hash') return [ev.ref];
  if (ev.kind === 'asset-path') return store.heldOf(ev.ref) ? [ev.ref] : [];
  if (ev.kind !== 'hold' || payload.release || payload.copy_of) return [];
  return payload.asset ? [payload.asset] : store.assetsAt(payload.path);
}

const filmsOf = (store, asset) => new Set(store.assetPaths(asset, null, { ever: true }).map((p) => p.project));

// Every file of the clip this file is of, in every film and also out of one, itself first, each with how much
// later than this one it shows the same. among: only these.
export function filesOf(store, asset, among = null) {
  const at = new Map([[asset, [0, 0]]]);
  for (const [id, by] of at) {
    for (const project of filmsOf(store, id)) {
      for (const x of linkedTo(store, project, id, among)) if (!at.has(x.asset)) at.set(x.asset, [by[0] + x.later[0], by[1] + x.later[1]]);
    }
  }
  return at;
}

// When a file itself says it was recorded, whatever its clock was found to be off by, in milliseconds; null when it does not, or not in which time zone.
function recorded(store, id) {
  let at = store.getAsset(id)?.taken;
  if (!at) {
    const row = store.db.prepare("SELECT value FROM main.observations WHERE asset = ? AND name = 'meta.taken' ORDER BY event DESC LIMIT 1").get(id);
    try { const v = JSON.parse(row?.value ?? 'null'); at = v?.said?.time ?? v?.time; } catch { /* one that cannot be read says nothing */ }
  }
  const ms = /(?:z|[+-]\d\d:?\d\d)$/i.test(String(at ?? '')) ? Date.parse(at) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

// Whether a look that was no yes leaves it open that the two are one recording. Their length and shape agree,
// or it would not have been. x: what it said of them (looked, in copy.of).
export function leftOpen(store, one, other, x) {
  if (x.same || x.sound === undefined) return false;
  // The same pictures with another sound, or with none, show what the other does.
  if (x.pictures === 'same') return true;
  if (!['nothing', 'unsure'].includes(x.pictures) || x.sound === 'other') return false;
  if (x.sound !== 'nothing') return true;
  // Nothing moves and nothing is heard: the time of recording is all there is to go by, where both have one.
  const [a, b] = [recorded(store, one), recorded(store, other)];
  return a === null || b === null || Math.abs(a - b) <= SAME_TIME;
}
// Where a link was undone for the sound alone, the two still show the same.
const openIn = (store, asset, value) => (value.looked ?? []).filter((x) => (x.asset === value.undone?.of ? onlySoundParts(value.undone) : leftOpen(store, asset, x.asset, x))).map((x) => x.asset);

// The files that may be this recording too, for all a look could say, whichever of the two was looked at.
function maybes(store, asset) {
  const out = new Set();
  for (const project of filmsOf(store, asset)) {
    const beside = store.db.prepare("SELECT DISTINCT asset FROM main.observations WHERE project = ? AND name = 'copy.of' AND (asset = ? OR instr(value, ?) > 0)").all(project, asset, `"${asset}"`).map((r) => r.asset);
    for (const { asset: id, value } of beside.length ? looksOf(store.db, project, beside) : []) {
      const open = openIn(store, id, value);
      if (id === asset) open.forEach((x) => out.add(x)); else if (open.includes(asset)) out.add(id);
    }
  }
  return out;
}

// The file a file is held for looking like, when that is all that holds it.
export function likeOf(store, asset, seen = new Set()) {
  if (seen.has(asset)) return null;
  seen.add(asset);
  let like = null;
  const rest = store.holdOf(asset, null, (h) => {
    const from = h.like ?? (h.copy_of ? likeOf(store, h.copy_of, seen) : null);
    like ??= from;
    return !!from;
  });
  return rest === null ? like : null;
}
// How a file is held, but for what it is held for looking like.
const itself = (store, asset) => store.holdOf(asset, null, (h) => !!h.like || (!!h.copy_of && !!likeOf(store, h.copy_of)));

const moved = (hold, [least, most]) => (hold === true ? true : hold.map(([a, b]) => [round6(Math.max(0, a + least - MORE)), round6(b + most + MORE)]));
const covered = (hold, by) => by === true || (hold !== true && !!by && hold.every(([a, b]) => by.some(([s, e]) => s <= a && e >= b)));
const anyApart = (store, some, others) => some.some((a) => others.some((b) => store.letApart(a, b)));

// What has to be held beside this file now, as the payloads of hold events.
export function holdsToAdd(store, asset) {
  // A file that is not held is held only by one that is: the others are not looked through for it.
  if (!store.heldOf(asset) && filesOf(store, asset, store.filesHeld()).size < 2 && ![...maybes(store, asset)].some((id) => store.heldOf(id))) return [];
  const files = [...filesOf(store, asset).keys()];
  const held = new Map(files.map((id) => [id, store.heldOf(id)]));
  const out = [];
  const add = (to, hold, why) => {
    const here = mergeHolds(null, hold, { cap: false });
    if (covered(here, held.get(to) ?? store.heldOf(to))) return;
    out.push({ asset: to, path: null, hold: here, ...why });
    held.set(to, mergeHolds(held.get(to) ?? store.heldOf(to), here, { cap: false }));
  };
  for (const from of files) {
    // A hold another file of this clip gave is not handed on: only what it came from is.
    const hold = store.holdOf(from, null, (h) => (h.copy_of && files.includes(h.copy_of)) || (h.like && anyApart(store, files, [h.like])));
    // How much later each shows it is asked of this one, so it is the same whichever file was looked at.
    for (const [to, later] of hold ? filesOf(store, from) : []) if (to !== from) add(to, moved(hold, later), { copy_of: from });
  }
  for (const one of files) {
    for (const other of maybes(store, one)) {
      if (files.includes(other)) continue;
      for (const [from, to] of [[one, other], [other, one]]) {
        const hold = itself(store, from);
        if (hold && !anyApart(store, files, [...filesOf(store, other).keys()])) add(to, moved(hold, APART), { like: from });
      }
    }
  }
  return out;
}

// What lets the files of a clip go for good and leaves nothing held for them. apart: each of them with every
// held file one of them looks like, [[one, other]]. with: what was held only for looking like one of them, each
// of its files with that one.
export function letGoWith(store, files) {
  const gone = new Set(files);
  const others = [...new Set(files.flatMap((id) => [...maybes(store, id)]))].filter((x) => !gone.has(x) && itself(store, x));
  const apart = files.flatMap((id) => others.map((x) => [id, x]));
  const also = new Map();
  for (const id of store.filesHeld()) {
    const like = gone.has(id) || also.has(id) ? null : likeOf(store, id);
    if (!like || !gone.has(like)) continue;
    const clip = [...filesOf(store, id).keys()];
    const only = (h) => (h.like ? gone.has(h.like) || !store.heldOf(h.like) : clip.includes(h.copy_of));
    if (clip.every((x) => store.holdOf(x, null, only) === null)) for (const x of clip) if (!gone.has(x) && store.heldOf(x)) also.set(x, like);
  }
  return { apart, with: also };
}

// How every held file is held now, and the files that are held otherwise since then.
export const holdsNow = (store) => new Map(store.filesHeld().map((id) => [id, JSON.stringify(store.heldOf(id))]));
export function heldSince(store, was) {
  const now = holdsNow(store);
  return [...new Set([...was.keys(), ...now.keys()])].filter((id) => was.get(id) !== now.get(id));
}

// At a start: what cut0 held before it held a clip with all its files. The files held now.
export function holdWithFiles(store) {
  if (!store.hasHolds()) return [];
  const was = holdsNow(store);
  for (const { id } of store.listProjects({ undone: true })) {
    const pairs = pairsOf(store, id).concat(looksOf(store.db, id).flatMap(({ asset, value }) => openIn(store, asset, value).map((x) => [asset, x])));
    for (const pair of pairs) if (pair.some((x) => store.heldOf(x))) pair.forEach((x) => store.holdFilesOf(x));
  }
  return heldSince(store, was);
}
