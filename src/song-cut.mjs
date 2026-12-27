// A song made shorter or longer by joining pieces of it: where it can be left and come back in with nothing to hear, and which
// of these joins together give a length, with its big moment at the second that was asked for and with its own last chord.
//
// A join is good where two STRETCHES of the song are alike, not where two beats are. If what comes before the place where the song is
// left is alike to what comes before the place where it comes back in, then what follows is what follows there in the song itself;
// the same holds for what comes after. One of the two has to hold over bars, both have to hold close to the join. So the same place
// in the bar, the same harmony, the same instruments and the same loudness come out of one measure, taken from the sound, and
// nothing has to be right about which beat is the first of the bar. Then the two sides are laid over each other to the
// thousandth of a second, and the seam goes where they differ least: where other words are sung over the same music, that is the
// breath between two words.
//
//   heardOf(channels, rate, known)   what is needed of a song, once. known: { beats, sections, ... } as `cut0-extract music` tells it
//   waysTo(song, ask)                the ways to what was asked, the best first, or why there is none and what comes nearest
//   soundOf(channels, rate, way)     the sound of one of them
import { bandsOf, halved, levelIn, monoOf, powerOf } from './song-cut-signal.mjs';

export const LIMITS = Object.freeze({
  least_s: 5, // no shorter song is made
  piece_s: 4, // no piece of it is shorter
  joins: 3, // in one span at most
  away_s: 2.5, // a join goes at least so far
  song_s: 15 * 60,
});
const HOP = 0.01; const r2 = (x) => Math.round(x * 100) / 100; const r3 = (x) => Math.round(x * 1000) / 1000;
const mid = (list) => { const s = Float64Array.from(list).sort(); return s.length ? s[s.length >> 1] : 0; };
const share = (sorted, p) => sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor(p * sorted.length)))];

// ---------- what is needed of a song ----------

// Even steps through the whole song: its beats, and where none were heard, steps as long as the beats beside them.
function stepsOf(beats, seconds) {
  const b = (beats ?? []).filter((t) => t >= 0 && t < seconds); const gaps = b.slice(1).map((t, i) => t - b[i]); let usual = mid(gaps) || 0.5; const out = [];
  const fill = (from, to, step) => { const n = Math.max(1, Math.round((to - from) / step)); for (let i = 0; i < n; i++) out.push(from + ((to - from) * i) / n); };
  if (b.length < 8) { fill(0, seconds, 0.4); return { at: Float64Array.from(out), step: 0.4, beats: false }; }
  for (let t = b[0] - usual; t > 0.05; t -= usual) out.unshift(t);
  b.forEach((t, i) => { if (i + 1 < b.length) { if (gaps[i] > 1.6 * usual) fill(t, b[i + 1], usual); else out.push(t); } else out.push(t); });
  for (let t = b.at(-1) + usual; t < seconds - 0.05; t += usual) out.push(t);
  let at = out; while (at.length > 1500) { at = at.filter((_, i) => i % 2 === 0); usual *= 2; }
  return { at: Float64Array.from(at), step: usual, beats: true };
}

// A pulse for a song of which no steady beat was told: played live, or by one hand that waits and hurries. How long a beat is
// is looked for along the song, a stretch of eight seconds at a time, and goes from one to the next as evenly as it can; then the beats go
// where most is struck and they stand that far apart (Ellis, Beat tracking by dynamic programming, 2007). Whether it is the beat a
// listener would tap does not matter here, as long as the same music gets the same steps each time it is played.
export function pulseOf(begins) {
  const n = begins.length;
  const R = 0.01;
  if (n * R < 12) return [];
  const x = new Float32Array(n);
  { const w = 40; let s = 0; for (let f = -w; f < n; f++) { if (f + w < n) s += begins[f + w]; if (f - w - 1 >= 0) s -= begins[f - w - 1]; if (f >= 0) x[f] = Math.max(0, begins[f] - (1.1 * s) / (2 * w + 1)); } } const o = new Float32Array(n);
  for (let f = 0; f < n; f++) o[f] = 0.5 * x[f] + 0.25 * ((x[f - 1] ?? 0) + (x[f + 1] ?? 0));
  const [lo, hi] = [30, 100];
  const span = 800;
  const hop = 200;
  const m = Math.max(1, Math.ceil((n - span) / hop) + 1);
  const S = [];
  for (let k = 0; k < m; k++) { const a = Math.min(k * hop, Math.max(0, n - span)); const e = Math.min(n, a + span); const ac = new Float32Array(2 * hi + 3); let own = 1e-6; for (let f = a; f < e; f++) own += o[f] * o[f]; for (let d = lo - 1; d < ac.length; d++) { let c = 0; for (let f = a; f + d < e; f++) c += o[f] * o[f + d]; ac[d] = c / own; }
    S.push(Float32Array.from({ length: hi - lo + 1 }, (_, i) => { const d = lo + i; const two = Math.max(ac[2 * d - 1], ac[2 * d], ac[2 * d + 1]); return (Math.max(ac[d - 1] * 0.9, ac[d], ac[d + 1] * 0.9) + 0.6 * two) * Math.exp(-0.5 * (Math.log2(d / 52) / 0.7) ** 2); }));
    }
  const W = hi - lo + 1;
  const to = [];
  let was = S[0];
  for (let k = 1; k < m; k++) { const now = new Float32Array(W); const from = new Int16Array(W); for (let i = 0; i < W; i++) { let best = -1e9; for (let j = 0; j < W; j++) { const v = was[j] - 6 * Math.abs(Math.log((lo + i) / (lo + j))); if (v > best) { best = v; from[i] = j; } } now[i] = best + S[k][i]; } to.push(from); was = now; } const path = new Int16Array(m);
  path[m - 1] = was.indexOf(Math.max(...was));
  for (let k = m - 2; k >= 0; k--) path[k] = to[k][path[k + 1]];
  const every = (f) => { const k = Math.max(0, Math.min(m - 1, (f - span / 2) / hop)); const a = Math.floor(k); const b = Math.min(m - 1, a + 1); return lo + path[a] + (path[b] - path[a]) * (k - a); };
  let sd = 0;
  for (const v of o) sd += v * v;
  sd = Math.sqrt(sd / n) || 1;
  const sum = new Float32Array(n);
  const back = new Int32Array(n).fill(-1);
  for (let f = 0; f < n; f++) { const p = every(f); let best = 0; for (let g = Math.max(0, Math.round(f - 1.7 * p)); g <= f - 0.6 * p; g++) { const v = sum[g] - 40 * Math.log((f - g) / p) ** 2; if (v > best) { best = v; back[f] = g; } } sum[f] = o[f] / sd + best; }
  let at = 0;
  for (let f = Math.max(0, n - Math.round(1.5 * every(n))); f < n; f++) if (sum[f] >= sum[at]) at = f;
  const out = [];
  while (at >= 0) { out.unshift(at * R); at = back[at]; } return out;
}

export function heardOf(channels, rate, known = {}) {
  const mono = monoOf(channels); let x = halved(mono); const rx = rate / 2; const seconds = mono.length / rate; const hop = rx * HOP;
  const fine = bandsOf(x, rx, { size: 1024, hop, count: 32, low: 60, high: 10000, floor: -80 });
  const deep = bandsOf(x, rx, { size: 4096, hop: hop * 4, count: 4, chroma: true });
  const power = powerOf(channels, rate, HOP);
  const B = fine.count;
  // How much newly begins at each moment.
  const begins = new Float32Array(fine.n);
  const parts = [0, 1, 2].map(() => new Float32Array(fine.n));
  for (let f = 2; f < fine.n; f++) { let s = 0; for (let b = 0; b < B; b++) { const d = Math.max(0, Math.min(18, fine.db[f * B + b] - Math.max(fine.db[(f - 2) * B + b], -65))); s += d; parts[b < 6 ? 0 : b < 20 ? 1 : 2][f] += d / (b < 6 ? 6 : b < 20 ? 14 : 12); } begins[f] = s / B; } const strong = Math.max(0.3, share(Float32Array.from(begins).sort(), 0.97));
  // Where its sound begins and where it is over; the last thing struck, which the end rings from.
  const loud = (t) => levelIn(power, t, t + 0.05);
  let first = 0;
  while (first < seconds - 0.1 && loud(first) < -50) first += 0.01;
  let over = seconds;
  while (over > 0.1 && loud(over - 0.05) < -55) over -= 0.01;
  const steps = stepsOf(known.beats?.length >= 8 ? known.beats : pulseOf(begins), seconds); const N = steps.at.length; const Q = 4;
  const tones = new Float32Array(N * Q * B);
  const notes = new Float32Array(N * 2 * 12);
  const level = new Float32Array(N);
  const hits = new Float32Array(N * Q * 3);
  const tops = parts.map((p) => Math.max(1, share(Float32Array.from(p).sort(), 0.985)));
  for (let i = 0; i < N; i++) { const a = steps.at[i]; const e = i + 1 < N ? steps.at[i + 1] : Math.min(seconds, a + steps.step);
    for (let q = 0; q < Q; q++) { const f0 = Math.round((a + ((e - a) * q) / Q) / HOP); const f1 = Math.max(f0 + 1, Math.round((a + ((e - a) * (q + 1)) / Q) / HOP)); const to = (i * Q + q) * B; let n = 0; for (let f = f0; f < f1 && f < fine.n; f++) { n++; for (let b = 0; b < B; b++) tones[to + b] += fine.db[f * B + b]; } for (let b = 0; b < B; b++) tones[to + b] = n ? tones[to + b] / n : -80; }
    for (let h = 0; h < 2; h++) { const f0 = Math.round((a + ((e - a) * h) / 2) / HOP / 4); const f1 = Math.max(f0 + 1, Math.round((a + ((e - a) * (h + 1)) / 2) / HOP / 4)); const to = (i * 2 + h) * 12; for (let f = f0; f < f1 && f < deep.n; f++) for (let c = 0; c < 12; c++) notes[to + c] += deep.notes[f * 12 + c]; let s = 0; for (let c = 0; c < 12; c++) s += notes[to + c] ** 2; s = Math.sqrt(s) || 1; for (let c = 0; c < 12; c++) notes[to + c] /= s; }
    // What is struck in each quarter of it: low, middle, high.
    for (let q = 0; q < Q; q++) { const f0 = Math.round((a + ((e - a) * q) / Q) / HOP - 2); const f1 = Math.round((a + ((e - a) * (q + 1)) / Q) / HOP - 2); for (let k = 0; k < 3; k++) { let m = 0; for (let f = Math.max(0, f0); f < f1 && f < fine.n; f++) m = Math.max(m, parts[k][f]); hits[(i * Q + q) * 3 + k] = Math.min(1.5, m / tops[k]); } }
    level[i] = levelIn(power, a, e); }
  const song = { seconds, first_s: first, over_s: over, fine, begins, strong, power, steps, tones, notes, level, x, rate_x: rx, known, hits };
  alikeIn(song);
  return song;
}

export const ALIKE = { struck: 1 };
// How unlike every step is to every other: 0 where nothing is to be heard between them, about 1 for two steps of the song taken anywhere.
function alikeIn(song) {
  const { steps, tones, notes, level, fine, hits } = song; const N = steps.at.length; const W = 4 * fine.count; const D = new Float32Array(N * N);
  for (let i = 0; i < N; i++) for (let j = 0; j < i; j++) { let s = 0; const a = i * W; const b = j * W; for (let k = 0; k < W; k++) { let d = tones[a + k] - tones[b + k]; if (d < 0) d = -d; s += d > 24 ? 24 : d; } let h = 0; const p = i * 24; const q = j * 24; for (let k = 0; k < 24; k++) h += notes[p + k] * notes[q + k]; let u = 0; for (let k = 0; k < 12; k++) { const d = hits[i * 12 + k] - hits[j * 12 + k]; u += d < 0 ? -d : d; } const quiet = level[i] < -50 && level[j] < -50; D[i * N + j] = D[j * N + i] = quiet ? 0 : (s / W) / 12 + 1.1 * (1 - h / 2) + Math.min(8, Math.abs(level[i] - level[j])) / 24 + (ALIKE.struck * u) / 12; }
  const some = [];
  for (let i = 0; i < N * N; i += 1 + Math.floor((N * N) / 40000)) if (D[i]) some.push(D[i]);
  some.sort((a, b) => a - b);
  const usual = share(some, 0.5) || 1;
  for (let i = 0; i < D.length; i++) D[i] /= usual;
  // Along each lag: close by (about two beats) and over bars (about eight), before each pair of steps and from it on.
  const run = (keep, dir) => { const R = new Float32Array(N * N); const go = 1 - keep; if (dir < 0) { for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) R[i * N + j] = i && j ? keep * R[(i - 1) * N + j - 1] + go * D[(i - 1) * N + j - 1] : 0.8; } else for (let i = N - 1; i >= 0; i--) for (let j = N - 1; j >= 0; j--) R[i * N + j] = go * D[i * N + j] + keep * (i + 1 < N && j + 1 < N ? R[(i + 1) * N + j + 1] : 0.8); return R; };
  const [nb, na, fb, fa] = [run(0.45, -1), run(0.45, 1), run(0.86, -1), run(0.86, 1)];
  const cost = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) cost[i] = 0.5 * (nb[i] + na[i]) * 0.5 + 0.2 * Math.max(nb[i], na[i]) + 0.4 * Math.min(fb[i], fa[i]) + 0.1 * Math.max(fb[i], fa[i]);
  song.D = D; song.cost = cost; song.far = { before: fb, after: fa }; song.near = { before: nb, after: na };
}

// ---------- the joins of a song ----------

// A join has to fit better than those a beat or a few beside it: where it does not, the right one is there and this one loses or doubles beats.
export const RIVAL = { reach: 3, weight: 2 };
// Every place where it can be left and come back in that is worth a look, finely laid over each other: [{ out_s, in_s, lag_s, cost, ... }],
// each once, with the earlier place first (a join can be gone both ways).
export function joinsOf(song, { most = 1400, closed = [] } = {}) {
  if (song.joins) return song.joins; const { steps, cost } = song; const N = steps.at.length; const T = steps.at; const found = [];
  const K = RIVAL.reach;
  const rival = (i, j, c) => { let least = 9; for (let k = 1; k <= K; k++) { if (j + k < N) least = Math.min(least, cost[i * N + j + k]); if (j - k >= 0) least = Math.min(least, cost[i * N + j - k]); if (i + k < N) least = Math.min(least, cost[(i + k) * N + j]); if (i - k >= 0) least = Math.min(least, cost[(i - k) * N + j]); } return Math.max(0, c - least); };
  for (let lag = Math.max(3, Math.ceil(LIMITS.away_s / steps.step)); lag < N - 3; lag++) { const own = []; for (let i = 2; i + lag < N - 1; i++) { const c = cost[i * N + i + lag]; if (c < cost[(i - 1) * N + i + lag - 1] || c < cost[(i + 1) * N + i + lag + 1] || i % 4 === 0) own.push([c, i]); } own.sort((a, b) => a[0] - b[0]); const kept = []; for (const [c, i] of own) { if (kept.length >= 7) break; if (kept.every((k) => Math.abs(k[1] - i) >= 4)) kept.push([c, i]); } for (const [c, i] of kept) found.push([c + RIVAL.weight * rival(i, i + lag, c), i, i + lag]); }
  found.sort((a, b) => a[0] - b[0]);
  const per = new Map();
  const chosen = [];
  for (const p of found) { const lag = p[2] - p[1]; const n = per.get(lag) ?? 0; if (chosen.length < most / 2 || n < 3) { chosen.push(p); per.set(lag, n + 1); } if (chosen.length >= most * 2) break; }
  song.joins = chosen.map(([c, i, j]) => laid(song, i, j, c)).filter((j) => j && j.lag_s >= LIMITS.away_s); return song.joins;
}

// What the place of a seam is chosen by: how unlike the two sides are at it and around it, how loud it is, whether something is struck right after it or was just before, and how far it is from the step.
export const SEAM = { close: 0.3, near: 0.25, level: 0.5, strike: 0.7, on: 0.4, off: 0.25 };
export const GIVE = { most: 14 };
// Two steps of the song laid over each other: by how much the second has to move, and where between them the seam goes.
function laid(song, i, j, coarse) {
  const { steps, fine, begins, strong } = song;
  const B = fine.count;
  const db = fine.db;
  const n = fine.n;
  const fa = Math.round(steps.at[i] / HOP);
  const fb = Math.round(steps.at[j] / HOP);
  const beat = Math.round(steps.step / HOP);
  const reach = Math.min(110, Math.round(1.5 * beat));
  const most = Math.min(steps.beats ? GIVE.most : 24, Math.round(0.55 * beat));
  const off = (d, step, w) => { let s = 0; let c = 0; for (let f = -w; f <= w; f += step) { const p = fa + f; const q = fb + d + f; if (p < 0 || q < 0 || p >= n || q >= n) continue; let v = 0; for (let b = 0; b < B; b++) { const y = db[p * B + b] - db[q * B + b]; v += y < 0 ? Math.min(20, -y) : Math.min(20, y); } const k = 1 + Math.min(3, (begins[p] + begins[q]) / 3); s += k * v; c += k; } return c ? s / c / B : 99; };
  const tried = new Map();
  let best = 0;
  for (let d = -most; d <= most; d += 2) { const v = off(d, 3, reach) + Math.abs(d) * 0.012; tried.set(d, v); if (v < (tried.get(best) ?? 99)) best = d; } for (const d of [best - 1, best + 1]) { const v = off(d, 2, reach); if (v < off(best, 2, reach)) best = d; } const shift = best;
  // How unlike the two are at each moment, what is sung weighing most, and how loud it is there.
  const w = Math.min(beat * 2, 160);
  const un = new Float32Array(2 * w + 1);
  const lv = new Float32Array(2 * w + 1);
  for (let f = -w; f <= w; f++) { const p = Math.max(0, Math.min(n - 1, fa + f)); const q = Math.max(0, Math.min(n - 1, fb + shift + f)); let s = 0; let g = 0; let l = 0; for (let b = 0; b < B; b++) { const u = db[p * B + b]; const v = db[q * B + b]; const top = Math.max(u, v); const heard = Math.max(0, Math.min(1, (top + 68) / 30)) * (b > 5 && b < 24 ? 1.4 : 0.8); s += heard * Math.min(20, Math.abs(u - v)); g += heard; l += 10 ** (top / 10); } un[f + w] = g > 0.5 ? s / g : 0; lv[f + w] = 10 * Math.log10(l + 1e-9); }
  const mean = (a, from, to) => { let s = 0; let c = 0; for (let k = Math.max(0, from); k <= Math.min(a.length - 1, to); k++) { s += a[k]; c++; } return c ? s / c : 99; };
  const high = Math.max(...lv);
  let seam = 0;
  let least = 1e9;
  for (let f = -w + 10; f <= w - 10; f++) { const k = f + w; const p = fa + f; const strike = Math.max(begins[Math.min(n - 1, p + 2)], begins[Math.min(n - 1, p + 3)], begins[Math.min(n - 1, p + 1)]); const on = Math.max(begins[Math.max(0, p)], begins[Math.max(0, p - 1)], begins[Math.max(0, p - 2)]); const c = SEAM.close * mean(un, k - 6, k + 3) + SEAM.near * mean(un, k - 20, k + 20) + SEAM.level * Math.max(0, lv[k] - high + 25) - SEAM.strike * Math.min(2.5, strike / strong) + SEAM.on * Math.min(2.5, on / strong) + (SEAM.off * Math.abs(f)) / beat; if (c < least) { least = c; seam = f; } }
  const at = seam + w;
  const out = fa * HOP + seam * HOP;
  const lag = (fb + shift - fa) * HOP;
  const near = mean(un, at - beat, at + beat);
  const close = mean(un, at - 8, at + 6);
  // The rest of a thousandth is found in the waves themselves, where they are alike enough to say.
  const { x, rate_x: rx } = song;
  const half = Math.round(0.03 * rx);
  const c0 = Math.round((out + 0.012) * rx);
  const c1 = Math.round((out + lag + 0.012) * rx);
  const slide = Math.round(0.009 * rx);
  let top = 0;
  let move = 0;
  if (c0 - half - slide > 0 && c1 + half + slide < x.length) { let ea = 0; for (let k = -half; k < half; k++) ea += x[c0 + k] ** 2; for (let d = -slide; d <= slide; d++) { let s = 0; let eb = 0; for (let k = -half; k < half; k += 2) { s += x[c0 + k] * x[c1 + d + k]; eb += x[c1 + d + k] ** 2; } const v = (2 * s) / Math.sqrt(ea * 2 * eb + 1e-12); if (v > top) { top = v; move = d; } } } const fineLag = lag + (top > 0.45 ? move / rx : 0);
  const steady = mean(begins.subarray(Math.max(0, fa + seam - 30), Math.min(n, fa + seam + 30)), 0, 60);
  const lv0 = (t) => levelIn(song.power, t - 1.6, t);
  const lv1 = (t) => levelIn(song.power, t, t + 1.6);
  const jump = Math.max(Math.abs(lv0(out) - lv0(out + lag)), Math.abs(lv1(out) - lv1(out + lag))) * 0.4 + Math.min(Math.abs(lv0(out) - lv0(out + lag)), Math.abs(lv1(out) - lv1(out + lag))) * 0.6;
  const N = steps.at.length; const bars = runOf(song, i, j); const cost = coarse + 0.045 * near + 0.05 * Math.max(0, jump - 3);
  return { i, j, out_s: out, in_s: out + fineLag, lag_s: fineLag, cost, coarse, near_db: r2(near), close_db: r2(close), jump_db: r2(jump), same: r2(top), alike_s: bars, steady, before: song.far.before[i * N + j], after: song.far.after[i * N + j] };
}
// For how many seconds around the join the two stretches stay alike.
function runOf({ D, steps }, i, j) { const N = steps.at.length; let a = 0; let b = 0; let miss = 0; for (let k = 1; i - k >= 0 && j - k >= 0; k++) { if (D[(i - k) * N + j - k] > 0.62) { if (++miss > 1) break; } else { a = k; miss = 0; } } miss = 0; for (let k = 0; i + k < N && j + k < N; k++) { if (D[(i + k) * N + j + k] > 0.62) { if (++miss > 1) break; } else { b = k + 1; miss = 0; } } return r2((a + b) * steps.step); }

// How likely a join is to be heard, from what it costs (0 to 1). The two numbers come from scripts/song-cut-eval.mjs, which says how often a join of each cost was heard.
const HEARD = { at: 0.78, steep: 8 };
export const riskOf = (cost) => 1 / (1 + Math.exp(-HEARD.steep * (cost - HEARD.at)));

// ---------- where it is big, where it ends ----------

// Where the song gets big: each place where it steps up and stays up, the biggest first: [{ at_s, level_db, rise_db }]. None where it
// is about as big throughout, as the map of a song has it (src/song-maps.mjs): its loudest bar is no place that anybody hears as one.
// Nor where it comes back after seconds that are held back (silenced, song-cut-file.mjs): the silence there is none of the song's.
const STEP_DB = 1.5;
export function bigPlaces(song) {
  if (song.bigs) return song.bigs; const { steps, power, begins, known } = song; const end = song.over_s; const wide = widthOf(song);
  // How big it is: how loud, and in how much of what can be heard. A voice alone may be as loud as the whole band.
  const L = (a, b) => 0.5 * levelIn(power, Math.max(song.first_s, a), Math.min(end, b)) + 0.5 * wide(Math.max(song.first_s, a), Math.min(end, b));
  const T = Array.from(steps.at).filter((t) => t > song.first_s + 1 && t < end - 6 && !(song.silenced ?? []).some(([a, b]) => t > a - 0.2 && t < b + 5.2));
  let most = -99;
  for (const t of T) most = Math.max(most, L(t, t + 8));
  const strikes = Float32Array.from(begins).sort();
  const strong = share(strikes, 0.97) || 1;
  const near = (t, list, w) => (list ?? []).some((x) => Math.abs(x - t) <= w);
  const edges = (known.sections ?? []).slice(1).map((s) => s.t);
  const marks = (known.marks ?? []).filter((m) => ['lift', 'drop'].includes(m.kind)).map((m) => m.t);
  const all = T.map((t) => { let at = t; let hit = 0; for (let f = Math.round((t - 0.1) / HOP); f <= Math.round((t + 0.1) / HOP); f++) if ((begins[f] ?? 0) > hit) { hit = begins[f]; at = f * HOP; } const level = L(t, t + 8) - most; const rise = L(t, t + 5) - L(t - 5, t - 0.05); const quick = 0.5 * (L(t, t + 1.5) - L(t - 1.5, t - 0.05)) + 0.5 * (wide(t, t + 0.6) - wide(t - 0.6, t)); return { at_s: at, level_db: level, rise_db: rise, score: level + 0.2 * Math.min(12, rise) + 0.6 * Math.max(-3, Math.min(12, rise, quick)) + 0.6 * Math.min(1.5, hit / strong) + (near(t, edges, 0.6) ? 1.2 : 0) + (near(t, marks, 0.8) ? 1 : 0) }; }).filter((x) => x.level_db > -4).sort((a, b) => b.score - a.score);
  const out = []; for (const x of all) { if (out.length >= 5) break; if (out.every((y) => Math.abs(y.at_s - x.at_s) > 6)) out.push(x); }
  // Only where it steps up nearly as much as where it does most: the second bar of a chorus is as loud as the first, and no beginning.
  const top = out[0]?.score ?? 0; while (out.length > 1 && (out.at(-1).score < top / 2 || out.at(-1).rise_db < 2)) out.pop();
  if (out.every((x) => x.rise_db < STEP_DB)) out.length = 0;
  song.bigs = out.map((x) => ({ at_s: r3(x.at_s), level_db: r2(x.level_db), rise_db: r2(x.rise_db), score: x.score })); return song.bigs;
}
// The level of all its bands on average from a to b, in dB. What is struck and gone within a tenth of a second counts for nothing in
// it, so a roll of the drums before a chorus is not taken for the chorus.
function widthOf({ fine }) { const B = fine.count; const n = fine.n; const sum = new Float64Array(n + 1); const w = 11; for (let f = 0; f < n; f++) { let s = 0; for (let b = 0; b < B; b++) { let v = 99; for (let k = 0; k < w; k++) { const y = fine.db[Math.min(n - 1, f + k) * B + b]; if (y < v) v = y; } s += v < -75 ? -75 : v; } sum[f + 1] = sum[f] + s / B; } return (a, b) => { const p = Math.max(0, Math.min(n - 1, Math.round(a / HOP))); const q = Math.max(p + 1, Math.min(n, Math.round(b / HOP) - w)); return (sum[Math.max(q, p + 1)] - sum[p]) / (Math.max(q, p + 1) - p); }; }
// How the song itself ends: { at_s: its last chord, over_s, ring_s, fades }. The last chord is the last loud strike, or a softer one after it, or
// a swell with no strike, as of strings: where it gets louder once more, and not far below the loudest of the end, it was not over yet.
const LAST = { rise_db: 2.5, swell_db: 6, under_db: 24, strike: 0.1 };
export function ownEnd(song) {
  if (song.end) return song.end;
  const { begins, power } = song;
  const over = song.over_s;
  const L = (a, b) => levelIn(power, a, b);
  let strong = 0.3;
  for (let k = Math.max(0, Math.round((over - 14) / HOP)); k < begins.length; k++) strong = Math.max(strong, begins[k]);
  const end = Math.round((over - 0.15) / HOP);
  let f = end;
  while (f > 0 && begins[f] < 0.45 * strong) f--;
  const loud = f;
  let top = -70; for (let s = Math.max(0, over - 14); s < over - 0.5; s += 0.25) top = Math.max(top, L(s, s + 0.5));
  for (let k = end; k > loud; k--) { const s = k * HOP; const level = L(s, s + 0.25); const rise = level - L(s - 0.27, s - 0.02); if (level < top - LAST.under_db || rise < LAST.rise_db) continue; let hit = k; for (let q = Math.max(loud + 1, k - 8); q <= k + 8; q++) if ((begins[q] ?? 0) > (begins[hit] ?? 0)) hit = q; if (begins[hit] >= LAST.strike * strong) { f = hit; break; } if (rise >= LAST.swell_db) { f = k; break; } }
  // Its strikes grow softer and softer: a fade, which has no last chord.
  const at = f * HOP;
  const ring = over - at;
  const slope = [30, 20, 12, 6, 2].map((b) => L(over - b, over - b + 2));
  const usual = L(over - 60, over - 30);
  const fades = over - loud * HOP < 2.5 && slope[3] < usual - 4 && slope[4] < slope[3] - 3 && slope[2] < usual - 1.5;
  song.end = { at_s: r3(at), over_s: r3(over), ring_s: r3(ring), fades };
  return song.end;
}

// ---------- the ways to a length ----------

// All the ways to go from `from` to `to` of the song in `length` seconds, give or take `about`, with so many joins at most.
// first, last: the least the first and the last piece last. ok(a, b): whether a piece from a to b may be played.
function spansOf(joins, { from, to, length, about, most, first = LIMITS.piece_s, last = LIMITS.piece_s, ok, free = false }) {
  const plain = to - from;
  const out = [];
  const put = (js, total) => { let at = from; for (const j of js) { if (!ok(at, j.out_s)) return; at = j.in_s; } if (ok(at, to)) out.push({ joins: js, total, cost: js.reduce((s, j) => s + j.risk_log + 0.05, 0) }); };
  if (Math.abs(plain - length) <= about) put([], plain); if (free) return out;
  const need = plain - length;
  const both = need < about;
  const P = LIMITS.piece_s;
  const list = joins.flatMap((j) => [j, ...(both ? [j.back] : [])]).filter((j) => j.out_s >= from + 0.02 && j.in_s <= to && j.in_s >= from).sort((a, b) => a.lag_s - b.lag_s);
  const lags = list.map((j) => j.lag_s);
  const low = (v) => { let a = 0; let b = lags.length; while (a < b) { const m = (a + b) >> 1; if (lags[m] < v) a = m + 1; else b = m; } return a; };
  const starts = (j) => j.out_s >= from + first; const ends = (j) => j.in_s <= to - last;
  for (let k = low(need - about); k < list.length && lags[k] <= need + about; k++) if (starts(list[k]) && ends(list[k])) put([list[k]], plain - lags[k]);
  if (most < 2) return out; const best = [...list].sort((a, b) => a.risk_log - b.risk_log); const A = best.filter(starts).slice(0, 500);
  for (const a of A) for (let k = low(need - a.lag_s - about); k < list.length && lags[k] <= need - a.lag_s + about; k++) { const b = list[k]; if (b.out_s >= a.in_s + P && ends(b) && a.risk_log + b.risk_log < 3) put([a, b], plain - a.lag_s - b.lag_s); }
  if (most < 3) return out;
  const few = best.slice(0, 160);
  for (const a of few) { if (!starts(a)) continue; for (const b of few) { if (b.out_s < a.in_s + P || a.risk_log + b.risk_log > 0.9) continue; const left = need - a.lag_s - b.lag_s; for (let k = low(left - about); k < list.length && lags[k] <= left + about; k++) { const c = list[k]; if (c.out_s >= b.in_s + P && ends(c) && a.risk_log + b.risk_log + c.risk_log < 1.6) put([a, b, c], plain - a.lag_s - b.lag_s - c.lag_s); } } }
  return out;
}

// ask: { length, about, big_at, big, start: 'own' | 'any' | seconds (left out: its own, and another where that can not be had), ends: 'own' | 'fade' | 'any', keep: [[a, b]], without: [[a, b]], ways }
export function waysTo(song, ask) {
  const start = ask.start ?? 'own';
  const ends = ask.ends ?? 'own';
  const length = ask.length;
  const about = ask.about ?? Math.max(1.5, Math.min(4, 0.04 * length));
  const wide = ask.big_about ?? 2.5;
  const end = ownEnd(song);
  const without = ask.without ?? [];
  const keep = ask.keep ?? [];
  // None is left after its last chord was struck: the song would be over there, and then go on.
  const joins = joinsOf(song).filter((j) => end.fades || j.in_s <= end.at_s + 0.02);
  for (const j of joins) if (j.risk === undefined) { j.risk = riskOf(j.cost); j.risk_log = -Math.log(Math.max(1e-6, 1 - j.risk)); j.back = { ...j, out_s: j.in_s, in_s: j.out_s, lag_s: -j.lag_s, turned: true }; }
  const ok = (a, b) => !without.some(([x, y]) => a < y && b > x);
  const tos = [...(ends !== 'fade' ? [{ at: end.over_s, cost: 0, how: end.fades ? 'own fade' : 'own', ring: end.fades ? 0 : Math.max(0, end.ring_s) }] : []), ...(ends === 'any' ? stopsOf(song).map((s) => ({ at: s.over_s, cost: 0.12, how: 'stop', ring: 0 })) : []), ...(ends === 'fade' || ends === 'any' ? [{ at: null, cost: ends === 'fade' ? 0 : 0.3, how: 'fade', ring: 0 }] : [])];
  const bigs = ask.big_at === undefined || ask.big_at === null ? [null] : (ask.big !== undefined && ask.big !== null ? [{ at_s: strikeNear(song, ask.big), score: 0, asked: true }] : bigPlaces(song).slice(0, 4));
  const top = bigs[0]?.score ?? 0;
  const found = [];
  // Where it would have to begin for there to be no join before the big moment, or none at all.
  const wanted = bigs[0] === null ? tos.filter((t) => t.at !== null).map((t) => [t.at - length, about]) : bigs.map((g) => [g.at_s - ask.big_at, wide]);
  const froms = typeof start === 'number' ? [{ at: start, cost: 0, how: 'asked' }] : [{ at: Math.max(0, song.first_s - 0.05), cost: 0, how: 'own' }, ...(start === 'any' ? startsOf(song, wanted) : [])];
  const add = (f, t, g, pre, post) => { const js = [...(pre?.joins ?? []), ...post.joins]; const last = js.at(-1)?.in_s ?? f.at; const to = t.at ?? post.to; let total = (pre?.total ?? 0) + post.total; let trim = 0; if (total > length && t.ring > 1.5) { trim = Math.min(total - length, 0.6 * t.ring); total -= trim; } const far = Math.abs(total - length); const off = g ? Math.abs(pre.total - ask.big_at) : 0; const edges = [f.at, ...js.flatMap((j) => [j.out_s, j.in_s]), to]; const pieces = []; for (let i = 0; i < edges.length; i += 2) pieces.push([edges[i], edges[i + 1]]); if (keep.some(([a, b]) => !pieces.some(([x, y]) => x <= a + 0.05 && y >= b - 0.05))) return; const more = againIn(pieces); const short = pieces.reduce((s, [a, b]) => s + 0.05 * Math.max(0, (8 - (b - a)) / 4), 0);
    found.push({ from: f, to: t, big: g ? { at_s: pre.total, song_s: g.at_s, level_db: g.level_db, rise_db: g.rise_db } : null, joins: js, pieces, total, trim, last, cost: js.reduce((s, j) => s + j.risk_log + 0.05, 0) + f.cost + t.cost + 0.035 * far + 0.12 * off + (g ? 0.06 * Math.max(0, top - g.score) : 0) + short + AGAIN.second * more.reduce((s, [a, b, n]) => s + (n - 1) * (b - a), 0) + (more.some(([, , n]) => n > 2) ? AGAIN.thrice : 0) });
    };
  const search = (tol) => { for (const f of froms) for (const t of tos) { const slack = tol + (t.ring > 1.5 ? 0.6 * t.ring : 0); const fade = t.at === null;
    const lastPiece = Math.max(LIMITS.piece_s, (t.ring ?? 0) + 2.5);
    if (bigs[0] === null) { if (fade) { for (const p of fadesTo(joins, song, f.at, length, ok)) add(f, t, null, null, p); } else for (const p of spansOf(joins, { from: f.at, to: t.at, length: length + (slack - tol) / 2, about: (slack + tol) / 2, most: LIMITS.joins, last: lastPiece, ok })) add(f, t, null, null, p); continue; }
    for (const g of bigs) { if (g.at_s <= f.at || (t.at !== null && g.at_s >= t.at)) continue; const pres = spansOf(joins, { from: f.at, to: g.at_s, length: ask.big_at, about: wide, most: 2, last: -0.02, ok }).sort((a, b) => a.cost + 0.12 * Math.abs(a.total - ask.big_at) - b.cost - 0.12 * Math.abs(b.total - ask.big_at)).slice(0, 14); if (!pres.length) continue;
      for (const pre of pres.slice(0, 14)) { const rest = length - pre.total; if (rest < 2) continue; const posts = fade ? fadesTo(joins, song, g.at_s, rest, ok) : spansOf(joins, { from: g.at_s, to: t.at, length: rest + (slack - tol) / 2, about: (slack + tol) / 2, most: 2, last: lastPiece, ok }).sort((a, b) => a.cost + 0.035 * Math.abs(a.total - rest) - b.cost - 0.035 * Math.abs(b.total - rest)).slice(0, 14); for (const post of posts) add(f, t, g, pre, post); } } } };
  search(about);
  const good = found.filter((w) => riskIn(w) < (ask.nearest ? 0.3 : 0.5));
  const gap = (w) => Math.abs(w.total - length) + (w.big ? Math.abs(w.big.at_s - ask.big_at) : 0);
  // The best first; of what is only near to what was asked, the nearest.
  if (ask.nearest) good.sort((a, b) => gap(a) + 4 * riskIn(a) + a.cost - gap(b) - 4 * riskIn(b) - b.cost); else good.sort((a, b) => a.cost - b.cost);
  // One that may be heard is only offered where there is no better.
  const most = good.length ? Math.max(0.3, 1.2 * riskIn(good[0])) : 0;
  const chosen = [];
  for (const w of good) { if (chosen.length >= (ask.ways ?? 4)) break; if (riskIn(w) <= most && chosen.every((c) => unlike(c, w))) chosen.push(w); }
  if (!chosen.length && !ask.nearest) { // from its own beginning if that can be had; where nothing was said of the beginning, from another part of it
    if (ask.start === undefined || ask.start === null) { const later = waysTo(song, { ...ask, start: 'any' }); return later.none ? later : { ...later, later: true }; }
    return { ways: [], none: true, nearest: nearestTo(song, ask), about };
  }
  const ways = chosen.map((w) => told(song, w, length));
  if (ask.nearest || (ask.start !== undefined && ask.start !== null) || riskIn(chosen[0]) < 0.25) return { ways, about };
  // From its own beginning it may be heard: where it is heard less from another place of the song, that is offered beside it.
  const elsewhere = waysTo(song, { ...ask, start: 'any', ways: 2 }).ways.filter((w) => w.starts.how !== 'own' && w.heard < 0.5 * ways[0].heard);
  return { ways: [...ways.slice(0, Math.max(1, (ask.ways ?? 4) - elsewhere.length)), ...elsewhere], about };
}
export const riskIn = (w) => 1 - w.joins.reduce((p, j) => p * (1 - j.risk), 1);

// What is played more than once: [[from_s, to_s, times]] in seconds of the song. It costs a little for each second, and a third time costs a lot: no join is
// heard there, but the same thing over and over is.
const AGAIN = { second: 0.006, thrice: 0.3 };
export function againIn(pieces) {
  const edges = [...new Set(pieces.flat())].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 1 < edges.length; i++) { const [a, b] = [edges[i], edges[i + 1]]; const n = pieces.filter(([x, y]) => x < b - 1e-6 && y > a + 1e-6).length; if (n < 2) continue; const last = out.at(-1); if (last && last[2] === n && a - last[1] < 0.3) last[1] = b; else if (b - a > 0.3) out.push([a, b, n]); } return out;
}

// Two ways are two only where they play other parts of the song, or have their big moment from elsewhere.
function unlike(a, b) { const len = (p) => p.reduce((s, [x, y]) => s + y - x, 0); let both = 0; for (const [x, y] of a.pieces) for (const [u, v] of b.pieces) both += Math.max(0, Math.min(y, v) - Math.max(x, u)); return both < 0.9 * Math.max(len(a.pieces), len(b.pieces)); }

// What can be had near it with nothing to hear: what was asked for, but begun at another part of the song; another length; the big
// moment sooner or later; or no big moment.
function nearestTo(song, ask) {
  const as = { ...ask, nearest: true };
  const big = ask.big_at !== undefined && ask.big_at !== null;
  const out = ask.start === 'own' ? waysTo(song, { ...as, start: 'any', ways: 1 }).ways : [];
  const wide = { ...as, about: Math.max(15, 0.4 * ask.length), big_about: 15, ways: 3 - out.length };
  // Just as long and just as big as asked, only faded and not over on its last chord.
  if ((ask.ends ?? 'own') === 'own' && !ownEnd(song).fades) { const faded = waysTo(song, { ...as, start: typeof ask.start === 'number' ? ask.start : 'any', ends: 'fade', ways: 1 }).ways; out.push(...faded); wide.ways -= faded.length; }
  out.push(...waysTo(song, wide).ways); if (out.length || !big) return out; const { big_at, big: at, ...rest } = wide; return waysTo(song, rest).ways;
}

// Where a new part of the song begins, for a song of which nobody told: where what comes after is unlike what came before, over about
// eight seconds on each side, and each side is alike in itself (Foote, Automatic audio segmentation using a measure of audio novelty, 2000).
function partsOf(song) {
  const { known, steps, D } = song; if ((known.sections ?? []).length > 1) return known.sections.slice(1).map((s) => s.t); if (song.parts) return song.parts;
  const N = steps.at.length;
  const L = Math.max(4, Math.round(8 / steps.step));
  const nov = new Float32Array(N);
  for (let i = L; i < N - L; i++) { let [across, a, b] = [0, 0, 0]; for (let p = 1; p <= L; p++) for (let q = 0; q < L; q++) { across += D[(i - p) * N + i + q]; if (q) a += D[(i - p) * N + i - q]; if (p < L) b += D[(i + p) * N + i + q]; } nov[i] = (across - 0.5 * (a + b)) / (L * L); }
  const m = nov.reduce((x, y) => x + y, 0) / N;
  const sd = Math.sqrt(nov.reduce((x, y) => x + (y - m) ** 2, 0) / N);
  const out = [];
  for (const i of [...nov.keys()].sort((x, y) => nov[y] - nov[x])) { if (nov[i] < m + 0.5 * sd || out.length >= 14) break; if (out.every((k) => Math.abs(steps.at[k] - steps.at[i]) > 7)) out.push(i); }
  song.parts = out.map((i) => steps.at[i]).sort((x, y) => x - y); return song.parts;
}
// Places a song can begin at besides its own beginning: where a part of it begins with a strike, and little rings over into it.
// around: [[t, w]], seconds near which it may also begin in the middle of a part, on a bar where the bars are known: those are dearer.
function startsOf(song, around = []) {
  const parts = partStarts(song);
  const more = around.flatMap(([t, w]) => barStarts(song, t, w));
  return [...parts, ...more.filter((s, i) => [...parts, ...more.slice(0, i)].every((x) => Math.abs(x.at - s.at) >= 0.5))];
}
const FROM_BAR = 0.12; // what it costs to begin in the middle of a part: as much as a join that is heard one time in ten, and more where it begins badly
function barStarts(song, t, w) {
  const { steps, begins, strong, power, known, D } = song; const N = steps.at.length; const out = [];
  for (let i = 1; i < N; i++) { if (Math.abs(steps.at[i] - t) > w || steps.at[i] < song.first_s + 2 || steps.at[i] > song.over_s - 10) continue; const at = strikeNear(song, steps.at[i]); const hit = Math.min(1.5, (begins[Math.round(at / HOP)] ?? 0) / strong); const over = levelIn(power, at - 0.2, at - 0.03) - levelIn(power, at + 0.01, at + 0.4); const first = (known.downbeats ?? []).some((d) => Math.abs(d - at) < 0.08); const turns = Math.min(1.5, D[(i - 1) * N + i]);
    out.push({ at: at - 0.015, cost: FROM_BAR + 0.02 * Math.max(0, over + 10) + 0.08 * (1.5 - hit) + 0.05 * (1.5 - turns) + (first || !known.downbeats?.length ? 0 : 0.15), how: 'bar' });
    }
  return out.sort((a, b) => a.cost - b.cost).filter((s, i, all) => all.findIndex((x) => Math.abs(x.at - s.at) < 0.3) === i).slice(0, 3);
}
function partStarts(song) {
  const { power, known } = song;
  return [...partsOf(song), ...(known.marks ?? []).filter((m) => ['lift', 'drop'].includes(m.kind)).map((m) => m.t), ...stopsOf(song).map((s) => s.back_s)].filter((t) => t > song.first_s + 2 && t < song.over_s - 10).map((t) => { const at = strikeNear(song, t); const over = levelIn(power, at - 0.2, at - 0.03) - levelIn(power, at + 0.01, at + 0.4); return { at: at - 0.015, cost: 0.12 + 0.05 * Math.max(0, over + 10), how: 'part' }; }).filter((s, i, all) => all.findIndex((x) => Math.abs(x.at - s.at) < 1) === i);
}
// Where the whole song stops for a moment: [{ at_s, over_s, back_s }].
function stopsOf(song) {
  if (song.stops) return song.stops;
  const { power, known } = song;
  song.stops = (known.marks ?? []).filter((m) => ['stop', 'silence'].includes(m.kind)).map((m) => ({ at_s: m.t, over_s: Math.max(m.t + 0.3, m.t_end - 0.05), back_s: m.t_end })).filter((s) => levelIn(power, s.over_s - 0.2, s.over_s) < levelIn(power, s.at_s - 4, s.at_s) - 22);
  return song.stops;
}
function strikeNear(song, t) { let at = t; let hit = 0; for (let f = Math.max(0, Math.round((t - 0.25) / HOP)); f <= Math.round((t + 0.25) / HOP); f++) { const v = (song.begins[f] ?? 0) - 6 * Math.abs(f * HOP - t); if (v > hit) { hit = v; at = f * HOP; } } return at; }
// To an end that is faded: any second will do, so the fewest joins, one at most.
function fadesTo(joins, song, from, length, ok) {
  const out = [];
  const last = ownEnd(song).fades ? song.over_s - 12 : ownEnd(song).at_s;
  if (from + length <= last && ok(from, from + length)) out.push({ joins: [], total: length, to: from + length, cost: 0 });
  for (const a of joins) for (const j of [a, ...(from + length > last ? [a.back] : [])]) { const first = j.out_s - from; const rest = length - first; if (first < 8 || rest < 10 || j.in_s + rest > last || !ok(from, j.out_s) || !ok(j.in_s, j.in_s + rest)) continue; out.push({ joins: [j], total: length, to: j.in_s + rest, cost: j.risk_log }); }
  return out.sort((a, b) => a.cost - b.cost).slice(0, 12);
}

// ---------- one way, told ----------

const FADE_S = 5;
function told(song, w, asked) {
  let at = 0;
  const pieces = w.pieces.map(([a, b], i) => { const p = { from_s: r3(a), to_s: r3(b - (i === w.pieces.length - 1 ? w.trim : 0)), at_s: r3(at) }; at += p.to_s - p.from_s; return p; });
  const joins = w.joins.map((j, i) => ({ at_s: pieces[i + 1].at_s, out_s: r3(j.out_s), in_s: r3(j.in_s), heard: r2(j.risk), alike_s: j.alike_s, near_db: j.near_db, jump_db: j.jump_db, blend_s: r3(blendOf(j)), same: j.same }));
  const left = [];
  { const played = [...w.pieces].sort((a, b) => a[0] - b[0]); let p = w.from.how === 'own' ? w.from.at : 0; for (const [a, b] of played) { if (a - p > 0.5) left.push([r2(p), r2(a)]); p = Math.max(p, b); } const over = song.over_s; if (over - p > 0.5) left.push([r2(p), r2(over)]); }
  const again = againIn(w.pieces).map(([a, b, n]) => [r2(a), r2(b), n]);
  const fade = w.to.how === 'fade' ? Math.min(FADE_S, w.total / 4) : w.trim > 0.05 ? Math.min(3, Math.max(0.8, w.to.ring - w.trim) * 0.6) : 0;
  const end = ownEnd(song);
  return { seconds: r3(at), off_s: r2(at - asked), heard: r2(riskIn(w)), pieces, joins, left_out: left, ...(again.length ? { again } : {}), starts: { how: w.from.how, song_s: r3(w.from.at) }, ends: { how: w.to.how, ...(w.to.how === 'own' ? { last_chord_s: r3(at - (end.over_s - w.trim - end.at_s)) } : {}), ...(fade ? { fade_s: r2(fade) } : {}) }, ...(w.big ? { big: { at_s: r2(w.big.at_s), song_s: r2(w.big.song_s), rise_db: r2(w.big.rise_db ?? 0) } } : {}) };
}
// Over how long one side goes into the other: a moment before a strike, longer where nothing is struck.
export const blendOf = (j) => (j.steady < 0.35 ? 0.25 : j.steady < 0.8 ? 0.08 : 0.022);

// ---------- its sound ----------

// The channels of the song as one way plays it. Each side goes into the other over blend_s, which ends where the join is; how
// strong both are meanwhile follows how alike their waves are, so that it gets neither louder nor softer.
export function soundOf(channels, rate, way) {
  const n = Math.round(way.seconds * rate); const out = channels.map(() => new Float32Array(n)); let at = 0;
  way.pieces.forEach((p, i) => { const a = Math.round(p.from_s * rate); const len = i === way.pieces.length - 1 ? n - at : Math.round((p.to_s - p.from_s) * rate); const j = i ? way.joins[i - 1] : null; const w = j ? Math.min(at, a, Math.round(j.blend_s * rate)) : 0; let rho = 0; if (w) { let [s, x, y] = [0, 0, 0]; for (let k = 1; k <= w; k++) { const u = out[0][at - k]; const v = channels[0][a - k] ?? 0; s += u * v; x += u * u; y += v * v; } rho = Math.max(0, Math.min(1, s / Math.sqrt(x * y + 1e-12))); }
    channels.forEach((c, ch) => { out[ch].set(c.subarray(a, Math.min(c.length, a + len, a + n - at)), at); for (let k = 1; k <= w; k++) { const u = (k - 0.5) / w; const g = Math.sqrt(u * u + (1 - u) * (1 - u) + 2 * rho * u * (1 - u)); out[ch][at - k] = (out[ch][at - k] * u + (c[a - k] ?? 0) * (1 - u)) / g; } });
    at += len;
    });
  const edge = Math.round(0.004 * rate);
  const fade = Math.round((way.ends.fade_s ?? 0) * rate);
  for (const c of out) { if (way.starts.how !== 'own') for (let k = 0; k < edge && k < n; k++) c[k] *= k / edge; for (let k = 0; k < Math.max(fade, edge) && k < n; k++) c[n - 1 - k] *= fade ? Math.sin(((k / fade) * Math.PI) / 2) ** 1.5 : k / edge; }
  return out;
}
