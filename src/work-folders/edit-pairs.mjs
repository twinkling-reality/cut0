// Which version file an edit list is of, where several show the same pictures: a cut that was made again for its
// sound is another version, and a version file seldom says anything of the sound. So the files and the lists of
// one picture are paired all at once, and never one by one as they are read:
//
//   - a list and a file that both say where the sound of a shot is cut, and say the same, belong together; where
//     they say something else they do not;
//   - else the two that were saved nearest to one another, whichever came first. A list is saved with its file or
//     a little before it;
//   - a file is of one sound, and a sound has one file. Where nothing tells them apart, the newest comes first.
import crypto from 'node:crypto';

const CLOSE_S = 0.05;
const ENDS = ['sound_in', 'sound_out'];

// Whether two that show the same pictures cut their sound alike: true or false, null where not both say it.
export function soundsAlike(a, b) {
  if (a.length !== b.length) return null;
  const both = a.flatMap((s, i) => ENDS.filter((k) => typeof s[k] === 'number' && typeof b[i][k] === 'number').map((k) => Math.abs(s[k] - b[i][k]) <= CLOSE_S));
  return both.length ? both.every(Boolean) : null;
}

// A mark of what a list lets one hear, the same wherever in the film its part stands, or null where it says
// nothing of it. baseOf: a clip's name without its folder and its ending.
const r2 = (x) => (typeof x === 'number' ? Math.round(x * 100) / 100 : null);
export function soundOf({ sounds, shots, fps }, baseOf) {
  if (!sounds?.length) return null;
  const rec = shots[0]?.rec?.[0];
  const starts = sounds.map(([, , at]) => at).filter((x) => typeof x === 'number');
  const start = typeof rec === 'number' && fps > 0 ? rec / fps : starts.length ? Math.min(...starts) : 0;
  const place = (x) => (typeof x !== 'number' ? null : fps > 0 ? Math.round((x - start) * fps) : r2(x - start));
  const told = sounds.map(([media, from, at, to]) => JSON.stringify([baseOf(media), r2(from), place(at), place(to)])).sort();
  return crypto.createHash('sha256').update(told.join('\n')).digest('hex').slice(0, 16);
}

// The pairs: a Map from the key of a list's sound to the file it goes to. cuts and files: [{ key, at, name, shots }],
// at when it was saved, in ms. held: Map(a file's key -> the sound it stands for already), which no other sound takes.
const later = (x, y) => (y.at ?? -Infinity) - (x.at ?? -Infinity) || String(y.name ?? '').localeCompare(String(x.name ?? ''), 'en', { numeric: true }) || (x.key < y.key ? 1 : -1);
export function pairUp(cuts, files, held = new Map()) {
  const all = [];
  for (const cut of cuts) for (const file of files) {
    if (held.has(file.key) && held.get(file.key) !== cut.key) continue;
    const alike = soundsAlike(file.shots, cut.shots);
    if (alike !== false) all.push({ cut, file, said: alike ? 0 : 1, far: Number.isFinite(file.at) && Number.isFinite(cut.at) ? Math.abs(file.at - cut.at) : Infinity });
  }
  all.sort((a, b) => a.said - b.said || (a.far === b.far ? 0 : a.far - b.far) || (a.file === b.file ? 0 : later(a.file, b.file)) || (a.cut === b.cut ? 0 : later(a.cut, b.cut)));
  const out = new Map();
  const taken = new Set();
  for (const { cut, file } of all) if (!out.has(cut.key) && !taken.has(file.key)) { out.set(cut.key, file); taken.add(file.key); }
  return out;
}
