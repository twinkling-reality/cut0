// Whether something real counts a song in: a lighter that fails four times or steps, each on a beat of the song that has not begun yet. The
// beat is the one of its first notes, run backwards. It is measured in the sound of the finished film, and only between two songs: there
// whatever begins is a real sound, and under a song nobody could tell. It is no verdict, so how many would lie there by chance goes with it.
//
//   beginsIn(samples)                                    where sounds begin in a piece of sound at RATE: [seconds]
//   beginsOf(file, spans)                                the same of each { from_s, to_s } of a film, in seconds of the film: [{ from_s, to_s, at: [seconds] }]
//   beforeIt({ beats, left_s, first_s })                 what of the film has to be heard for it: { from_s, to_s }, or { not: why } where nothing can be told
//   countedIn({ beats, left_s, first_s, begins })        { beat_s, from_s, of, on: [{ at_s, beats, off_s }], chance }, or { not: why }
//                                                        beats: of the song, in seconds of the film. left_s: when the song before is over. first_s: its own first note
import { bandsOf, samplesOf } from './song-cut-signal.mjs';

export const RATE = 16000;
const HOP_S = 0.005; const SIZE = 256; const BANDS = 20;
// A step is heard low down, a word in the middle and a click high up, and a sea or a wind lies over all of it. So each of the three parts of a
// sound is looked at by itself: from which band to which, and by how many dB it has to rise. Low down few waves go into one row, so more is asked there.
const PARTS = [[0, 3, 12], [3, 12, 9], [12, BANDS, 7]];
const WAS = [4, 12]; // what it rises from: the rows from 0.06 to 0.02 s before
const HEARD_DB = -50; // what is quieter at its loudest is not heard
const APART_S = 0.05; const ALONE_S = 0.08; // two parts of one sound, and two sounds of one part
const MOST_BEATS = 8; const LEAST_BEATS = 9; const FITS = 16; // so many before it are looked at, and so many of the song's own tell how long one is
export const NOT_LISTENED = 'the film was not listened to there';
export const ON_S = 0.03; // so near to a beat a sound is on it: a picture is about as long
const EVEN_S = 0.03; // a beat that wanders further cannot be run backwards
const AFTER_S = 4; // what the film plays after the first note says where its beat is, to the hundredth
const r2 = (x) => Math.round(x * 100) / 100; const mid = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

export function beginsIn(x) {
  const hop = RATE * HOP_S; const { n, db } = bandsOf(x, RATE, { size: SIZE, hop, count: BANDS, low: 60, high: 7800, floor: -120 });
  const level = Float32Array.from({ length: n }, (_, f) => { let s = 0; for (let i = Math.max(0, (f - 1) * hop); i < Math.min(x.length, (f + 1) * hop); i++) s += x[i] * x[i]; return 10 * Math.log10(s / (2 * hop) + 1e-12); });
  const found = []; const near = Math.round(ALONE_S / HOP_S);
  for (const [a, b, least] of PARTS) {
    const up = new Float32Array(n);
    for (let f = WAS[1]; f < n; f++) { let s = 0; for (let k = a; k < b; k++) { let was = 0; for (let j = WAS[0]; j <= WAS[1]; j++) was += db[(f - j) * BANDS + k]; s += Math.max(-10, Math.min(25, db[f * BANDS + k] - was / (WAS[1] - WAS[0] + 1))); } up[f] = s / (b - a); }
    for (let f = WAS[1]; f < n; f++) {
      if (up[f] < least || !level.subarray(f, f + 6).some((l) => l >= HEARD_DB)) continue; let top = true; for (let j = Math.max(0, f - near); top && j <= Math.min(n - 1, f + near); j++) top = up[j] < up[f] || (up[j] === up[f] && j >= f); if (!top) continue;
      let from = f; while (from > 0 && up[from - 1] > up[f] / 2) from--; found.push(from * HOP_S);
    }
  }
  return found.sort((p, q) => p - q).filter((t, i, all) => !i || t - all[i - 1] >= APART_S);
}
export async function beginsOf(file, spans) {
  const out = []; for (const span of spans) { const { from_s, to_s } = span; const from = Math.max(0, from_s - 0.2); const [x] = await samplesOf(file, { rate: RATE, channels: 1, from_s: from, long_s: to_s - from }); out.push({ ...span, at: beginsIn(x).map((t) => from + t).filter((t) => t >= from_s) }); }
  return out;
}

// One even step through the first beats of a song: { one_s: the first of them, step_s }.
function evenly(beats, first_s) {
  const own = beats.filter((b) => b >= first_s - 2 * ON_S).slice(0, FITS + 1); if (own.length < LEAST_BEATS) return { not: 'the beat of the song is not known' };
  const n = own.length; const [mi, mt] = [(n - 1) / 2, own.reduce((a, b) => a + b, 0) / n]; let [up, down] = [0, 0]; own.forEach((t, i) => { up += (i - mi) * (t - mt); down += (i - mi) ** 2; }); const step_s = up / down; const one_s = mt - mi * step_s;
  return mid(own.map((t, i) => Math.abs(t - one_s - i * step_s))) > EVEN_S ? { not: 'the beat of the song is not even enough to be run backwards' } : { one_s, step_s };
}
const windowOf = ({ one_s, step_s }, left_s, first_s) => [Math.max(left_s + ON_S, one_s - MOST_BEATS * step_s - ON_S), Math.min(first_s, one_s) - ON_S];
export function beforeIt({ beats, left_s, first_s }) {
  const grid = evenly(beats, first_s); if (grid.not) return grid; const [a, b] = windowOf(grid, left_s, first_s); return b - a < grid.step_s ? { not: 'less than a beat of it lies between the two songs' } : { from_s: Math.max(0, a), to_s: first_s + AFTER_S };
}
export function countedIn({ beats, left_s, first_s, begins }) {
  const need = beforeIt({ beats, left_s, first_s }); if (need.not) return need; if (!begins) return { not: NOT_LISTENED }; const grid = evenly(beats, first_s);
  // Its list tells where the song lies in the film no nearer than a picture is long. What is struck in the film on its first beats does.
  const off = Array.from({ length: 8 }, (_, i) => grid.one_s + i * grid.step_s).flatMap((t) => { const d = begins.map((b) => b - t).sort((p, q) => Math.abs(p) - Math.abs(q))[0]; return Math.abs(d) <= 0.06 ? [d] : []; }); if (off.length > 2) grid.one_s += mid(off);
  const [a, b] = windowOf(grid, left_s, first_s); const here = begins.filter((t) => t >= a && t <= b); const at = (t) => { const k = Math.max(1, Math.round((grid.one_s - t) / grid.step_s)); return { at_s: r2(t), beats: k, off_s: r2(Math.abs(t - grid.one_s + k * grid.step_s)) }; };
  return { beat_s: r2(grid.step_s), from_s: r2(a), of: here.length, on: here.map(at).filter((o) => o.off_s <= ON_S), chance: Math.round((10 * here.length * 2 * ON_S) / grid.step_s) / 10 };
}
