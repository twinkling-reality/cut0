// What cut0 sees at a place of a cut, in two or three words, for whoever passes on what somebody said of it. A time is held on to by its
// shot, and the number of a shot tells nobody whether it is the one they spoke of. Said is what the pictures there show that few other shots
// of the same cut show, in the words of the labels every clip has (board/label-words.js). Whether that is what they meant is for the reader
// to say: a bridge to the next part is no bridge, so where the words name something that is not seen, nothing is made of it here.
import { labelKey, plainLabel } from './board/label-words.js';
import { GENERIC_VISION } from './clip-labels.mjs';
import { underHold } from './holds.mjs';
import { loadShotSignals } from './shot-signals.mjs';

const LOOK_S = 0.6; // A clip is looked at once a second: the look nearest to a short shot may lie beside it.
const SURE = 0.5;
const COMMON = 0.25; // What more of the shots show than this tells none of them from the others.
const MOST = 3;

// A cut (sent-films.mjs readSentFilmTimeline) for a reader: the function that says what is seen in some of its shots, by their numbers.
export function seesIn(store, project, tl, { reader }) {
  const shots = tl.shots.filter((s) => s.kind === 'pic' && s.asset && reader.shown({ asset: s.asset, in_s: s.src_in_s, out_s: s.src_out_s }));
  const signals = loadShotSignals(store.db, project, new Set(shots.map((s) => s.asset)));
  // What is seen in each, and how surely at most: Map of a shot's number to a Map of a word's key to that. None, where nobody looked.
  const looks = new Map(shots.map((s) => {
    const value = signals.get(s.asset)?.get('vision.frames'); const hold = store.heldOf(s.asset); const seen = new Map();
    const all = value && hold ? underHold({ name: 'vision.frames', value }, hold)?.value?.frames : value?.frames; const still = store.getAsset(s.asset)?.type === 'image';
    for (const f of Array.isArray(all) ? all : []) {
      if (!still && !(f.t >= s.src_in_s - LOOK_S && f.t <= s.src_out_s + LOOK_S)) continue;
      for (const [label, sure] of f.labels ?? []) { const k = labelKey(label); if (sure >= SURE && !GENERIC_VISION.has(k)) seen.set(k, Math.max(seen.get(k) ?? 0, sure)); }
    }
    return [s.index, seen];
  }));
  const many = new Map(); for (const seen of looks.values()) for (const k of seen.keys()) many.set(k, (many.get(k) ?? 0) + 1);
  const few = Math.max(1, shots.length * COMMON);
  return (numbers) => {
    const here = new Map(); for (const n of numbers) for (const [k, sure] of looks.get(n) ?? []) if (many.get(k) <= few) here.set(k, Math.max(here.get(k) ?? 0, sure));
    // One thing has several names, each as sure as the other: the nearest is the one that fewest shots have, and comes last in a look.
    const by = [...here].map(([k, sure], i) => ({ k, sure, i, says: sure * Math.log((shots.length + 1) / many.get(k)) })).sort((a, b) => b.says - a.says || b.i - a.i);
    return [...new Set(by.filter((x, i) => by.findIndex((y) => y.sure === x.sure) === i).map((x) => plainLabel(x.k)))].slice(0, MOST);
  };
}
