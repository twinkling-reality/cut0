// The owner holds a clip, not a file of it. After each write that holds a file, or that may link two files
// (copies.mjs), every file of the same clip as a held one is held too, and in the same write, so that no
import { linkedTo, pairsOf } from './copies.mjs';
import { mergeHolds, round6 } from './records.mjs';

// What files are told to be one clip by.
const TOLD_BY = new Set(['copy.of', 'loudness.momentary', 'motion.ydif']);
// Two files are laid side by side to a frame or two: so much more of the other is held, in seconds.
const MORE = 0.1;

// The files an event may hold or link.
export function mayHold(store, ev, payload) {
  if (ev.kind === 'observation') return TOLD_BY.has(payload.name) && ev.about_asset ? [ev.about_asset] : [];
  if (ev.kind === 'asset-hash') return [ev.ref];
  if (ev.kind === 'asset-path') return store.heldOf(ev.ref) ? [ev.ref] : [];
  if (ev.kind !== 'hold' || payload.release || payload.copy_of) return [];
  return payload.asset ? [payload.asset] : store.assetsAt(payload.path);
}

// Every file of the clip this file is of, in every film and also out of one, itself first, each with how much
// later than this one it shows the same. among: only these.
export function filesOf(store, asset, among = null) {
  const at = new Map([[asset, [0, 0]]]);
  for (const [id, by] of at) {
    for (const project of new Set(store.assetPaths(id, null, { ever: true }).map((p) => p.project))) {
      for (const x of linkedTo(store, project, id, among)) if (!at.has(x.asset)) at.set(x.asset, [by[0] + x.later[0], by[1] + x.later[1]]);
    }
  }
  return at;
}

const moved = (hold, [least, most]) => (hold === true ? true : hold.map(([a, b]) => [round6(Math.max(0, a + least - MORE)), round6(b + most + MORE)]));
const covered = (hold, by) => by === true || (hold !== true && !!by && hold.every(([a, b]) => by.some(([s, e]) => s <= a && e >= b)));

// What has to be held beside this file now, as the payloads of hold events.
export function holdsToAdd(store, asset) {
  // A file that is not held is held only by one that is: the others are not looked through for it.
  if (!store.heldOf(asset) && filesOf(store, asset, store.filesHeld()).size < 2) return [];
  const files = [...filesOf(store, asset).keys()];
  const held = new Map(files.map((id) => [id, store.heldOf(id)]));
  const out = [];
  for (const from of files) {
    // A hold another file of this clip gave is not handed on: only what it came from is.
    const hold = store.holdOf(from, null, (h) => h.copy_of && files.includes(h.copy_of));
    // How much later each shows it is asked of this one, so it is the same whichever file was looked at.
    for (const [to, later] of hold ? filesOf(store, from) : []) {
      if (to === from) continue;
      const here = mergeHolds(null, moved(hold, later), { cap: false });
      if (covered(here, held.get(to))) continue;
      out.push({ asset: to, path: null, hold: here, copy_of: from });
      held.set(to, mergeHolds(held.get(to) ?? null, here, { cap: false }));
    }
  }
  return out;
}

// At a start: what cut0 held before it held a clip with all its files. The files held now.
export function holdWithFiles(store) {
  if (!store.hasHolds()) return [];
  return store.listProjects().flatMap((p) => pairsOf(store, p.id)).flatMap(([a, b]) => (
    [a, b].some((id) => store.heldOf(id)) ? [...store.holdFilesOf(a), ...store.holdFilesOf(b)] : []));
}
