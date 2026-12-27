// A program that listens to a song and says where it was joined, from its sound alone: it is given no original, no list of
// joins, nothing of how the song was cut. It is what the cutting of songs is measured by (scripts/song-cut-eval.mjs).
// It has never been part of the cutting, and the cutting never asks it.
//
// At each moment it measures what gives a join away:
//   the sound       a click; sounds that are gone at once where they would ring on; a sound that is suddenly there
//   the beat        the beat after it falls elsewhere than the beat before it promised; the first beat of the bar moved
//   the loudness    louder or softer from one moment to the next
//   the music       what comes after it never comes after that anywhere else in the song, while both do come
//   the tones       single tones that stop where they would go on, or are there with nothing struck
//   an echo         the same piece of sound a moment after itself
// Each of them is also held against what is usual at the beats of the same piece: a piano has other habits than a band.
// How much each of these says was learned from joins made badly on purpose, in made songs and in recordings, against songs that nobody cut (learn below).
import { bandsOf, fft, halved, hann, levelIn, monoOf, powerOf } from './song-cut-signal.mjs';

const STEP = 0.01; // seconds between the moments it listens at
const clampAt = (n, i) => Math.max(0, Math.min(n - 1, i));

// ---------- what it hears of a whole song ----------

export function hear(channels, rate = 44100) {
  const mono = monoOf(channels); const x = halved(mono); const r2 = rate / 2; const hop = r2 * STEP;
  const quick = bandsOf(x, r2, { size: 256, hop: hop / 2, count: 16, low: 90, high: 10000 }); // every 5 ms
  const slow = bandsOf(x, r2, { size: 2048, hop, count: 24, low: 50, high: 9000, chroma: true }); // every 10 ms
  const power = powerOf(channels, rate, STEP); const n = slow.n; const seconds = mono.length / rate;
  // A click: a moment much rougher than the moments on both sides of it.
  const click = new Float32Array(n); { const w = 48; const m = Math.floor(mono.length / w); const e = new Float64Array(m); for (let i = 0; i < m; i++) { let s = 0; for (let k = i * w + 2; k < (i + 1) * w; k++) { const d = mono[k] - 2 * mono[k - 1] + mono[k - 2]; s += d * d; } e[i] = s / w; } for (let i = 4; i < m - 8; i++) { const before = Math.max(e[i - 2], e[i - 3], e[i - 4]); const after = Math.max(e[i + 2], e[i + 3], e[i + 4], e[i + 6]); const v = Math.log10((e[i] + 1e-12) / (Math.max(before, after) + 1e-10)); const f = clampAt(n, Math.round(((i + 0.5) * w) / rate / STEP)); if (v > click[f]) click[f] = v; } }
  // Sounds that are gone at once, and sounds that are suddenly there: in how much of what is heard, by how many dB.
  const gone = new Float32Array(n); const there = new Float32Array(n); const flux = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]; const Q = quick.count;
  { const at = (f, b) => quick.db[clampAt(quick.n, f) * Q + b]; const pool = (f, d, count, b, how) => { let v = how === 'min' ? 99 : how === 'max' ? -199 : 0; for (let i = 0; i < count; i++) { const y = at(f + d * i, b); v = how === 'min' ? Math.min(v, y) : how === 'max' ? Math.max(v, y) : v + y / count; } return v; };
    for (let f = 0; f < n; f++) { const q = 2 * f; let g = 0; let t = 0; let w = 0; let top = -99; for (let b = 0; b < Q; b++) top = Math.max(top, pool(q - 3, -1, 6, b, 'mean')); for (let b = 0; b < Q; b++) { const before = pool(q - 3, -1, 8, b, 'mean'); const floor = pool(q - 3, -1, 8, b, 'min'); const after = pool(q + 4, 1, 20, b, 'max'); const we = Math.max(0, Math.min(1, (before - top + 45) / 30)); w += we; g += we * Math.min(24, Math.max(0, floor - after)); const pre = pool(q - 3, -1, 6, b, 'max'); const post = pool(q + 3, 1, 8, b, 'min'); const wp = Math.max(0, Math.min(1, (post + 70) / 30)); t += wp * Math.min(24, Math.max(0, post - pre)); } gone[f] = w ? g / w : 0; there[f] = t / Q;
      for (let b = 0; b < Q; b++) { const d = Math.max(0, Math.min(20, Math.max(at(q, b), at(q + 1, b)) - Math.max(at(q - 2, b), at(q - 3, b), -75))); flux[b < 2 ? 0 : b < 9 ? 1 : 2][f] += d / (b < 2 ? 2 : 7); } } }
  const on = new Float32Array(n); for (let f = 0; f < n; f++) on[f] = flux[0][f] * 0.8 + flux[1][f] + flux[2][f] * 0.8; { const w = 100; let s = 0; const mean = new Float32Array(n); for (let f = -w; f < n; f++) { if (f + w < n) s += on[f + w]; if (f - w - 1 >= 0) s -= on[f - w - 1]; if (f >= 0) mean[f] = s / (2 * w + 1); } for (let f = 0; f < n; f++) on[f] = Math.max(0, on[f] - mean[f]); }
  const beat = beatIn(on, n);
  const bars = barIn({ beats: beat.beats, flux, slow, n });
  return { x, rate_x: r2, n, seconds, click, gone, there, flux, on, slow, power, ...beat, ...bars, echo: echoIn(x, r2, n), breaks: breaksIn({ n, flux, slow, quick }) };
}

// How long a beat is at each moment (seconds), and the beats, by the way that is in every textbook (Ellis 2007).
function beatIn(on, n) {
  const win = 800; const every = 50; const lo = 30; const hi = 110; const rows = []; const pri = (l) => Math.exp(-0.5 * (Math.log2(l / 52) / 0.7) ** 2);
  const ac = (from, to, l) => { let s = 0; let a = 0; for (let i = from; i + l < to; i++) { s += on[i] * on[i + l]; a += on[i] * on[i]; } return a ? s / a : 0; };
  for (let c = 0; c < n; c += every) { const from = Math.max(0, c - win / 2); const to = Math.min(n, c + win / 2); const row = new Float32Array(hi + 1); for (let l = lo; l <= hi; l++) row[l] = (ac(from, to, l) + 0.6 * ac(from, to, 2 * l)) * pri(l); rows.push(row); }
  const cost = rows.map(() => new Float32Array(hi + 1).fill(-1e9)); const back = rows.map(() => new Int16Array(hi + 1)); for (let l = lo; l <= hi; l++) cost[0][l] = rows[0][l];
  for (let i = 1; i < rows.length; i++) for (let l = lo; l <= hi; l++) { let best = -1e9; let from = l; for (let k = Math.max(lo, l - 4); k <= Math.min(hi, l + 4); k++) { const v = cost[i - 1][k] - 0.06 * Math.abs(k - l); if (v > best) { best = v; from = k; } } let jump = -1e9; let jf = l; for (let k = lo; k <= hi; k += 3) if (cost[i - 1][k] > jump) { jump = cost[i - 1][k]; jf = k; } if (jump - 0.5 > best) { best = jump - 0.5; from = jf; } cost[i][l] = best + rows[i][l]; back[i][l] = from; }
  const period = new Float32Array(rows.length); let l = lo; for (let k = lo; k <= hi; k++) if (cost.at(-1)[k] > cost.at(-1)[l]) l = k; for (let i = rows.length - 1; i >= 0; i--) { period[i] = l; l = back[i][l]; }
  const T = (f) => period[clampAt(period.length, Math.round(f / every))]; let sd = 0; for (let i = 0; i < n; i++) sd += on[i] ** 2; sd = Math.sqrt(sd / n) || 1;
  const score = new Float32Array(n); const prev = new Int32Array(n).fill(-1); for (let i = 0; i < n; i++) { const p = T(i); let best = 0; for (let k = Math.round(i - 2 * p); k <= i - p / 2; k++) { if (k < 0) continue; const v = score[k] - 4 * Math.log((i - k) / p) ** 2 * 3; if (v > best) { best = v; prev[i] = k; } } score[i] = best + on[i] / sd; }
  let at = n - 1; for (let i = Math.max(0, n - 200); i < n; i++) if (score[i] > score[at]) at = i; const beats = []; for (; at >= 0; at = prev[at]) beats.push(at); beats.reverse();
  return { beats, T };
}

// By how much the beat after a moment is late or early against the beat before it (in seconds), and how plainly.
export function shiftAt(h, f) {
  const p = h.T(f); const reach = Math.round(Math.max(300, 6 * p));
  const side = (from, to) => { let best = null; for (let q = p * 0.95; q <= p * 1.051; q += p * 0.01) { const z = []; let w = 0; for (let i = Math.max(0, from); i < Math.min(h.n, to); i++) w += h.on[i]; if (!w) return null; let s = 0; for (const k of [1, 2, 4]) { let re = 0; let im = 0; for (let i = Math.max(0, from); i < Math.min(h.n, to); i++) { const v = h.on[i]; if (!v) continue; const a = (2 * Math.PI * k * (i - f)) / q; re += v * Math.cos(a); im += v * Math.sin(a); } z.push([re / w, im / w]); s += Math.hypot(re, im) / w; } if (!best || s > best.s) best = { s, z, q }; } return best; };
  const a = side(f - reach, f - 3); const b = side(f + 4, f + reach); if (!a || !b) return [0, 0];
  let best = -9; let off = 0; let none = 0; let all = 0; [1, 2, 4].forEach((k, i) => { all += Math.hypot(...a.z[i]) * Math.hypot(...b.z[i]); });
  for (let d = -0.5; d <= 0.5; d += 0.01) { let s = 0; [1, 2, 4].forEach((k, i) => { const [ar, ai] = a.z[i]; const [br, bi] = b.z[i]; const c = 2 * Math.PI * k * d; const [rr, ri] = [ar * br + ai * bi, ar * bi - ai * br]; s += rr * Math.cos(c) + ri * Math.sin(c); }); if (Math.abs(d) < 0.005) none = s; if (s > best) { best = s; off = d; } }
  return [Math.abs(off) * p * STEP, all ? (best - none) / Math.max(0.02, all) * Math.min(1, all * 8) : 0];
}

// What each beat brings, how many beats make a bar, and whether the first of them moves.
function barIn({ beats, flux, slow, n }) {
  const N = beats.length; const D = 5; const f = new Float32Array(N * D); const C = slow.count; const chroma = new Float32Array(N * 12); const tone = new Float32Array(N * C);
  for (let i = 0; i < N; i++) { const a = beats[i]; const b = i + 1 < N ? beats[i + 1] : Math.min(n, a + 50); for (let k = 0; k < 3; k++) { let m = 0; for (let j = Math.max(0, a - 3); j < Math.min(n, a + 5); j++) m = Math.max(m, flux[k][j]); f[i * D + k] = m; } let w = 0; for (let j = a + 5; j < Math.max(a + 6, b - 2) && j < n; j++) { w++; for (let c = 0; c < 12; c++) chroma[i * 12 + c] += slow.notes[j * 12 + c]; for (let c = 0; c < C; c++) tone[i * C + c] += slow.db[j * C + c]; } let s = 0; for (let c = 0; c < 12; c++) s += chroma[i * 12 + c] ** 2; s = Math.sqrt(s) || 1; for (let c = 0; c < 12; c++) chroma[i * 12 + c] /= s; for (let c = 0; c < C; c++) tone[i * C + c] /= w || 1; }
  for (let i = 1; i < N; i++) { let s = 0; for (let c = 0; c < 12; c++) s += chroma[i * 12 + c] * chroma[(i - 1) * 12 + c]; f[i * D + 3] = 1 - s; let low = 0; for (let c = 0; c < 4; c++) low += Math.max(0, tone[i * C + c] - tone[(i - 1) * C + c]); f[i * D + 4] = low / 4; }
  const z = new Float32Array(N * D); for (let i = 0; i < N; i++) for (let k = 0; k < D; k++) { let m = 0; let v = 0; let c = 0; for (let j = Math.max(0, i - 12); j < Math.min(N, i + 13); j++) { m += f[j * D + k]; c++; } m /= c; for (let j = Math.max(0, i - 12); j < Math.min(N, i + 13); j++) v += (f[j * D + k] - m) ** 2; z[i * D + k] = (f[i * D + k] - m) / (Math.sqrt(v / c) + 0.15 * Math.abs(m) + 1e-6); }
  const same = (l) => { let s = 0; for (let i = 0; i + l < N; i++) for (let k = 0; k < D; k++) s += z[i * D + k] * z[(i + l) * D + k]; return s / Math.max(1, N - l); }; const meter = same(3) + same(6) > same(4) + same(2) * 0.5 + same(8) * 0.5 ? 3 : 4;
  const barShift = new Float32Array(N); for (let i = 4; i < N - 4; i++) { const reach = 3 * meter; const P = new Float64Array(meter * D); const A = new Float64Array(meter * D); let pc = 0; let ac = 0; for (let j = Math.max(0, i - reach); j < i; j++) { pc++; for (let k = 0; k < D; k++) P[(((j - i) % meter) + meter) % meter * D + k] += z[j * D + k]; } for (let j = i; j < Math.min(N, i + reach); j++) { ac++; for (let k = 0; k < D; k++) A[((j - i) % meter) * D + k] += z[j * D + k]; } if (pc < meter * 2 || ac < meter * 2) continue; let np = 0; let na = 0; for (let k = 0; k < P.length; k++) { np += P[k] ** 2; na += A[k] ** 2; } const at = (s) => { let v = 0; for (let m = 0; m < meter; m++) for (let k = 0; k < D; k++) v += P[m * D + k] * A[((m + s) % meter) * D + k]; return v / (Math.sqrt(np * na) + 1e-6); }; const own = at(0); let best = own; for (let s = 1; s < meter; s++) best = Math.max(best, at(s)); barShift[i] = best > 0.3 ? best - own : 0; }
  // What follows what: alike halves that are found elsewhere, but never one after the other.
  const flat = new Float32Array(N * C); { const mean = new Float32Array(C); for (let i = 0; i < N * C; i++) mean[i % C] += tone[i] / N; for (let i = 0; i < N; i++) { let s = 0; for (let c = 0; c < C; c++) { flat[i * C + c] = tone[i * C + c] - mean[c]; s += flat[i * C + c] ** 2; } s = Math.sqrt(s) + 6; for (let c = 0; c < C; c++) flat[i * C + c] /= s; } }
  const H = Array.from({ length: N }, () => new Float32Array(N)); const K = Array.from({ length: N }, () => new Float32Array(N)); for (let i = 0; i < N; i++) for (let j = 0; j <= i; j++) { let s = 0; for (let c = 0; c < 12; c++) s += chroma[i * 12 + c] * chroma[j * 12 + c]; let t = 0; for (let c = 0; c < C; c++) t += flat[i * C + c] * flat[j * C + c]; H[i][j] = H[j][i] = s; K[i][j] = K[j][i] = t; }
  const odd = new Float32Array(N); const oddTone = new Float32Array(N); const reach = 4; for (let i = reach; i + reach <= N; i++) { let [b0, r0, r1] = [0, 0, 0]; let [t0, u0, u1] = [-1, -1, -1]; for (let j = reach; j + reach <= N; j++) { if (Math.abs(j - i) < 3) continue; let p = 0; let a = 0; let tp = 0; let ta = 0; for (let k = 0; k < reach; k++) { p += H[i - 1 - k][j - 1 - k]; a += H[i + k][j + k]; tp += K[i - 1 - k][j - 1 - k]; ta += K[i + k][j + k]; } p /= reach; a /= reach; tp /= reach; ta /= reach; b0 = Math.max(b0, Math.min(p, a)); r0 = Math.max(r0, p); r1 = Math.max(r1, a); t0 = Math.max(t0, Math.min(tp, ta)); u0 = Math.max(u0, tp); u1 = Math.max(u1, ta); } odd[i] = Math.min(r0, r1) - b0; oddTone[i] = Math.min(u0, u1) - t0; }
  return { meter, barShift, odd, oddTone, chroma, tone, bands: C };
}

// Where time breaks: what comes before a moment is heard elsewhere in the song, and what comes after it too, but nowhere is the one
// followed by the other after the same time. Held against the whole song from moment to moment and not from beat to beat, so that
// half a beat too much is as plain as a wrong chord. Three times: by what begins when in low, middle and high; by the notes; by the
// sound. For each { split: by how much no place in the song has both, apart: how unlike the nearest is to one of them alone }.
function breaksIn({ n, flux, slow, quick }) {
  const every = 2; const m = Math.floor(n / every); const away = Math.round(0.3 / (every * STEP)); const far = Math.min(m - 1, Math.round(40 / (every * STEP))); const give = 2; const Q = quick.count;
  const sets = []; { // what begins, a little blurred, so that two players need not be together to the hundredth
    const D = 3; const v = new Float32Array(m * D); for (let k = 0; k < 3; k++) { const s = Float32Array.from(flux[k]).sort(); const u = s[Math.floor(s.length * 0.97)] || 1; for (let i = 0; i < m; i++) { let a = 0; for (let d = -3; d <= 4; d++) { const f = i * every + d; if (f >= 0 && f < n) a = Math.max(a, flux[k][f] * (1 - 0.18 * Math.abs(d - 0.5))); } v[i * D + k] = Math.min(1.5, a / u); } } sets.push({ v, D, long: 90 }); }
  { const D = 12; const v = new Float32Array(m * D); for (let i = 0; i < m; i++) { let s = 0; for (let c = 0; c < D; c++) { let a = 0; for (let d = 0; d < every; d++) a += slow.notes[Math.min(n - 1, i * every + d) * 12 + c]; v[i * D + c] = a; s += a * a; } s = Math.sqrt(s) || 1; for (let c = 0; c < D; c++) v[i * D + c] /= s * 0.7; } sets.push({ v, D, long: 60 }); }
  { const D = Q; const v = new Float32Array(m * D); for (let i = 0; i < m; i++) for (let b = 0; b < D; b++) { let a = 0; for (let d = 0; d < 2 * every; d++) a += Math.max(-75, quick.db[Math.min(quick.n - 1, i * 2 * every + d) * Q + b]); v[i * D + b] = a / (2 * every) / 12; } sets.push({ v, D, long: 40 }); }
  return sets.map(({ v, D, long }) => { const both = new Float32Array(m).fill(99); const one = new Float32Array(m).fill(99); const two = new Float32Array(m).fill(99); const sums = Array.from({ length: 2 * give + 1 }, () => new Float32Array(m + 1)); const at = []; // the last few lags, each summed along the song
    const sumOf = (l, into) => { let s = 0; into[0] = 0; for (let i = 0; i < m; i++) { let d = 0; if (i >= l) { const p = i * D; const q = (i - l) * D; for (let c = 0; c < D; c++) { const e = v[p + c] - v[q + c]; d += e < 0 ? -e : e; } d /= D; } s += d; into[i + 1] = s; } return into; };
    for (let l = away - give; l <= far + give; l++) { at.push({ l, s: sumOf(Math.max(1, l), at.length > 2 * give ? at.shift().s : sums[at.length]) }); if (at.length < 2 * give + 1) continue; const { l: lag, s } = at[give]; if (lag < away || lag > far) continue;
      // i against i - lag, and i - lag against i.
      for (let i = lag + long; i + long <= m; i++) { const before = (s[i] - s[i - long]) / long; let after = 99; for (const x of at) { const a = (x.s[i + long] - x.s[i]) / long; if (a < after) after = a; } if (before < one[i]) one[i] = before; if (after < two[i]) two[i] = after; const w = before > after ? before : after; if (w < both[i]) both[i] = w; const j = i - lag; if (j >= long) { if (before < one[j]) one[j] = before; if (after < two[j]) two[j] = after; if (w < both[j]) both[j] = w; } } }
    const split = new Float32Array(n); const apart = new Float32Array(n); for (let f = 0; f < n; f++) { const i = Math.min(m - 1, Math.round(f / every)); const e = Math.max(one[i], two[i]); if (both[i] < 90) { split[f] = both[i] - e; apart[f] = e; } } const sorted = Float32Array.from(split).sort(); return { split, apart, usual: sorted[Math.floor(0.97 * n)] + 0.01 }; });
}

// How exactly the half second that begins at each moment was heard already in the six seconds before it.
function echoIn(x, r2, n) {
  let y = x; let r = r2; while (r > 3000) { y = halved(y); r /= 2; } const size = 1 << Math.ceil(Math.log2(6.5 * r)); const w = Math.round(0.4 * r); const back = Math.min(Math.round(5 * r), size - w - 1); const least = Math.round(0.05 * r); const out = new Float32Array(n); const every = 0.2; const sum = new Float64Array(y.length + 1); for (let i = 0; i < y.length; i++) sum[i + 1] = sum[i] + y[i] * y[i];
  const vals = []; for (let t = 1; t + 0.4 < y.length / r; t += every) { const i0 = Math.round(t * r); const own = sum[i0 + w] - sum[i0]; const from = Math.max(0, i0 - back); if (own < 1e-4) { vals.push(0); continue; } const ar = new Float64Array(size); const ai = new Float64Array(size); for (let i = from; i < i0 + w && i - from < size; i++) ar[i - from] = y[i]; for (let i = 0; i < w; i++) ai[i] = y[i0 + i]; fft(ar, ai); const re = new Float64Array(size); const im = new Float64Array(size); for (let k = 0; k < size; k++) { const j = (size - k) % size; const xr = (ar[k] + ar[j]) / 2; const xi = (ai[k] - ai[j]) / 2; const yr = (ai[k] + ai[j]) / 2; const yi = (ar[j] - ar[k]) / 2; re[k] = xr * yr + xi * yi; im[k] = xi * yr - xr * yi; } fft(re, im, true); let best = 0; for (let l = 0; l < i0 - from - least; l++) { const e = sum[from + l + w] - sum[from + l]; const c = re[l] / size / Math.sqrt(own * e + 1e-9); if (c > best) best = c; } vals.push(best); }
  const sorted = [...vals].sort((a, b) => a - b); const usual = sorted[Math.floor(sorted.length * 0.95)] ?? 0; vals.forEach((v, i) => { const f = Math.round((1 + i * every) / STEP); for (let k = f - 15; k <= f + 15; k++) if (k >= 0 && k < n) out[k] = Math.max(out[k], Math.max(0, v - Math.min(0.97, usual)) + (v > 0.98 && usual < 0.9 ? 0.5 : 0)); });
  return out;
}

// Whether the single tones before a moment go on after it, and whether those after it were there before: by how many dB they are
// gone, a tenth of a second on, and a third. Both at once is what a join does and a new note does not.
const TONES = 2048; const TONE_W = hann(TONES); const TONES_TO = 420;
function tonesAt({ x, rate_x: rate }, t) {
  const c = Math.round(t * rate); const off = Math.round(0.058 * rate);
  const two = (a, b) => { const re = new Float64Array(TONES); const im = new Float64Array(TONES); for (let i = 0; i < TONES; i++) { const p = a - TONES / 2 + i; const q = b - TONES / 2 + i; re[i] = (p >= 0 && p < x.length ? x[p] : 0) * TONE_W[i]; im[i] = (q >= 0 && q < x.length ? x[q] : 0) * TONE_W[i]; } fft(re, im); return [0, 1].map((h) => { const o = new Float32Array(TONES_TO); for (let k = 4; k < TONES_TO; k++) { const j = TONES - k; const ar = h ? im[k] + im[j] : re[k] + re[j]; const ai = h ? re[j] - re[k] : im[k] - im[j]; o[k] = 10 * Math.log10((ar * ar + ai * ai) / (TONES * TONES) + 1e-11); } return o; }); };
  const [before, after] = two(c - off, c + off); const [long, later] = two(c - 3 * off, c + 3 * off); let top = -99; for (let k = 4; k < TONES_TO; k++) top = Math.max(top, before[k], after[k]);
  const lost = (p, q) => { let s = 0; let w = 0; for (let k = 5; k < TONES_TO - 2; k++) { if (p[k] < p[k - 1] || p[k] < p[k + 1] || p[k] < top - 40) continue; const v = (p[k] - top + 40) / 40; s += v * Math.min(24, Math.max(0, p[k] - Math.max(q[k - 1], q[k], q[k + 1]))); w += v; } return w ? s / w : 0; };
  const [gone, come] = [lost(before, after), lost(after, before)]; return [gone, come, Math.min(gone, come), lost(long, after), lost(later, before)];
}
// Whether what is struck after a moment comes at the same distances from what was struck before it as it does on each side by itself
// (six seconds of each, in steps of 20 ms): how unlike the two are, and how much better they fit when one of them is moved.
const FROM_L = 12; const TO_L = 210; const RHYTHM = 300;
function rhythmAt(h, frame) {
  h.pairs ??= h.flux.map((v) => Float32Array.from({ length: v.length >> 1 }, (_, i) => v[2 * i] + v[2 * i + 1])); const f = frame >> 1; const n = h.pairs[0].length; const across = new Float64Array(TO_L); const side = new Float64Array(TO_L); const a = Math.max(0, f - RHYTHM); const b = Math.min(n, f + RHYTHM);
  for (const v of h.pairs) { let e = 0; for (let i = a; i < b; i++) e += v[i] * v[i]; if (e < 1e-6) continue; for (let l = FROM_L; l < TO_L; l++) { let s = 0; for (let t = Math.max(f, l); t < Math.min(b, f + l); t++) s += v[t] * v[t - l]; across[l] += s / e / l; let u = 0; for (let t = a + l; t < f - 1; t++) u += v[t] * v[t - l]; for (let t = f + l + 1; t < b; t++) u += v[t] * v[t - l]; const m = Math.max(0, f - 1 - a - l) + Math.max(0, b - f - l - 1); side[l] += m ? u / e / m : 0; } }
  const even = (v) => { const o = new Float64Array(TO_L); let mean = 0; for (let l = FROM_L + 1; l < TO_L - 1; l++) { o[l] = 0.6 * v[l - 1] + v[l] + 0.6 * v[l + 1]; mean += o[l] / (TO_L - FROM_L - 2); } for (let l = FROM_L + 1; l < TO_L - 1; l++) o[l] -= mean; return o; }; const [p, q] = [even(across), even(side)];
  let [pp, qq, own, best] = [0, 0, 0, -9]; for (let l = FROM_L + 1; l < TO_L - 1; l++) { pp += p[l] * p[l]; qq += q[l] * q[l]; } for (let d = -30; d <= 30; d++) { let v = 0; for (let l = Math.max(FROM_L + 1, FROM_L + 1 - d); l < Math.min(TO_L - 1, TO_L - 1 - d); l++) v += p[l + d] * q[l]; if (!d) own = v; best = Math.max(best, v); } const z = Math.sqrt(pp * qq) + 1e-12; return [1 - own / z, (best - own) / z];
}

// ---------- one moment ----------

export const CLUES = Object.freeze(['click', 'gone', 'gone_most', 'there', 'there_most', 'late_s', 'late_plain', 'bar', 'louder', 'jump', 'level', 'odd', 'odd_tone', 'harmony', 'tone', 'off_beat', 'echo', 'hit', 'gone_no_hit', 'time_split', 'time_apart', 'notes_split', 'notes_apart', 'sound_split', 'sound_apart', 'time_most', 'notes_most', 'sound_most', 'tones_gone', 'tones_new', 'tones_both', 'tones_gone_far', 'tones_new_far', 'rhythm', 'rhythm_moved']);
const top = (a, f, w) => { let m = 0; for (let i = Math.max(0, f - w); i <= Math.min(a.length - 1, f + w); i++) m = Math.max(m, a[i]); return m; };
// The clues at frame f of what was heard. Beats are looked up by `near` (ordinary beats of the song), the context from there.
export function cluesAt(h, f) {
  if (!h.usual) { const q = (a, p) => { const s = Float32Array.from(a).sort(); return s[Math.floor(s.length * p)] || 1e-3; }; h.usual = { gone: q(h.gone, 0.995), there: q(h.there, 0.995), on: q(h.on, 0.97) }; h.shift = new Map(); }
  const t = f * STEP; let lo = 0; let hi = h.beats.length; while (lo < hi) { const m = (lo + hi) >> 1; if (h.beats[m] < f) lo = m + 1; else hi = m; } const near = [lo - 1, lo].filter((i) => i >= 0 && i < h.beats.length).sort((a, b) => Math.abs(h.beats[a] - f) - Math.abs(h.beats[b] - f))[0] ?? 0;
  const sf = Math.round(f / 5) * 5; if (!h.shift.has(sf)) h.shift.set(sf, shiftAt(h, sf)); const [late, plain] = h.shift.get(sf); h.rhythm ??= new Map(); if (!h.rhythm.has(sf)) h.rhythm.set(sf, rhythmAt(h, sf));
  const L = (a, b) => levelIn(h.power, a, b); const quick = L(t + 0.02, t + 0.12) - L(t - 0.12, t - 0.02); const wide = L(t + 0.05, t + 1.5) - L(t - 1.5, t - 0.05); const side = (a, b, from, C, src) => { const v = new Float32Array(C); for (let j = a; j < b; j++) { const g = clampAt(h.n, j); for (let c = 0; c < C; c++) v[c] += src[g * C + c]; } return v; };
  const cos = (a, b) => { let [s, x, y] = [0, 0, 0]; for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; x += a[i] ** 2; y += b[i] ** 2; } return s / (Math.sqrt(x * y) + 1e-9); }; const har = 1 - cos(side(f - 30, f - 5, 0, 12, h.slow.notes), side(f + 6, f + 31, 0, 12, h.slow.notes)); const C = h.slow.count; const ta = side(f - 40, f - 5, 0, C, h.slow.db); const tb = side(f + 6, f + 41, 0, C, h.slow.db); let td = 0; for (let c = 0; c < C; c++) td += Math.abs(ta[c] - tb[c]) / 35 / C;
  const T = h.T(f); const off = Math.min(...[lo - 1, lo].filter((i) => i >= 0 && i < h.beats.length).map((i) => Math.abs(h.beats[i] - f)), T) / T; const m = (a, w) => { let v = 0; for (let i = near - w; i <= near + w; i++) v = Math.max(v, a[i] ?? 0); return v; };
  const gone = top(h.gone, f, 2); const there = top(h.there, f, 2); const hit = top(h.on, f, 3) / h.usual.on;
  return [top(h.click, f, 2), gone / h.usual.gone, gone / 10, there / h.usual.there, there / 10, late, plain, m(h.barShift, 1), Math.max(-20, Math.min(20, wide)), Math.max(-20, Math.min(20, quick)), L(t - 0.5, t + 0.5), m(h.odd, 1), m(h.oddTone, 1), har, td, off, top(h.echo, f, 10), hit, (gone / h.usual.gone) * Math.max(0, 1 - hit), ...h.breaks.flatMap((b) => [b.split[f], b.apart[f]]), ...h.breaks.map((b) => b.split[f] / b.usual), ...tonesAt(h, t), ...h.rhythm.get(sf)];
}
// What each clue is at the beats of the piece itself, seventy of them at most: [its middle, what one beat in ten is above].
export function usualIn(h) {
  if (h.usually) return h.usually; const every = Math.max(1, Math.floor(h.beats.length / 70)); const rows = h.beats.filter((b, i) => i % every === 0 && b > 20 && b < h.n - 20).map((b) => cluesAt(h, b)); h.usually = usualOf(rows); return h.usually;
}
export const usualOf = (rows) => CLUES.map((_, d) => { const s = Float64Array.from(rows, (r) => r[d]).sort(); return s.length ? [s[s.length >> 1], s[Math.floor(0.9 * s.length)]] : [0, 0]; });
// The clues of a moment, and each of them against what is usual in the piece. scale: how much each differs from beat to beat in all songs together.
export const rowOf = (clues, usual, scale) => [...clues, ...clues.map((v, d) => (v - usual[d][0]) / (usual[d][1] - usual[d][0] + 0.3 * scale[d]))];
export const scaleOf = (rows) => CLUES.map((_, d) => { const s = Float64Array.from(rows, (r) => r[d]).sort(); const at = (p) => s[Math.max(0, Math.min(s.length - 1, Math.floor(p * s.length)))] ?? 0; return Math.max(1e-6, at(0.9) - at(0.5), 0.2 * (at(0.98) - at(0.02))); });
const oddIn = (h, model, f) => oddness(model, rowOf(cluesAt(h, f), usualIn(h), model.scale));

// ---------- learning, and what was learned: many small trees ----------

// rows: [clues]; is: 1 where it was joined. A tree asks three questions.
export function learn(rows, is, { trees = 160, rate = 0.12, bins = 24, weight = 1, seed = 5 } = {}) {
  const D = rows[0].length; const N = rows.length; const values = Array.from({ length: D }, (_, d) => Float64Array.from(rows, (r) => r[d]));
  const cut = values.map((v) => { const s = v.slice().sort(); return [...new Set(Array.from({ length: bins - 1 }, (_, i) => s[Math.floor(((i + 1) * N) / bins)]))]; });
  // By clue and not by row, as each question looks at one clue of all of them.
  const bin = values.map((v, d) => Uint8Array.from(v, (x) => { let k = 0; while (k < cut[d].length && x > cut[d][k]) k++; return k; }));
  const w = is.map((y) => (y ? weight : 1)); let pos = 0; let all = 0; is.forEach((y, i) => { pos += y * w[i]; all += w[i]; }); const base = Math.log(pos / (all - pos)); const f = new Float64Array(N).fill(base); const model = { clues: CLUES, base, trees: [] }; let s = seed; const u = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const g = new Float64Array(N); const hh = new Float64Array(N); const [gi, hi] = [new Float64Array(N), new Float64Array(N)];
  const grow = (idx, depth) => {
    const n = idx.length; let G = 0; let H = 0; for (let i = 0; i < n; i++) { G += gi[i] = g[idx[i]]; H += hi[i] = hh[idx[i]]; } const leaf = { v: (rate * G) / (H + 3) }; if (!depth || n < 40) return leaf; let best = null;
    for (let d = 0; d < D; d++) {
      const of = bin[d]; const gb = new Float64Array(bins + 1); const hb = new Float64Array(bins + 1); for (let i = 0; i < n; i++) { const k = of[idx[i]]; gb[k] += gi[i]; hb[k] += hi[i]; }
      let a = 0; let b = 0; for (let k = 0; k < cut[d].length; k++) { a += gb[k]; b += hb[k]; if (b < 4 || H - b < 4) continue; const gain = (a * a) / (b + 3) + ((G - a) ** 2) / (H - b + 3) - (G * G) / (H + 3); if (!best || gain > best.gain) best = { gain, d, k }; }
    }
    if (!best || best.gain < 1e-3) return leaf; const of = bin[best.d]; const l = idx.filter((i) => of[i] <= best.k); const r = idx.filter((i) => of[i] > best.k); return { d: best.d, at: cut[best.d][best.k], l: grow(l, depth - 1), r: grow(r, depth - 1) };
  };
  for (let t = 0; t < trees; t++) {
    const use = []; for (let i = 0; i < N; i++) { const p = 1 / (1 + Math.exp(-f[i])); g[i] = w[i] * (is[i] - p); hh[i] = w[i] * p * (1 - p); if (u() < 0.7) use.push(i); }
    const tree = grow(Int32Array.from(use), 3); model.trees.push(tree); for (let i = 0; i < N; i++) f[i] += leafOf(tree, rows[i]);
  }
  return model;
}
const leafOf = (tree, row) => { let t = tree; while (t.l) t = row[t.d] <= t.at ? t.l : t.r; return t.v; };
export const oddness = (model, row) => model.trees.reduce((s, t) => s + leafOf(t, row), model.base);

// How much it sounds joined at t seconds. Over model.line it says that it is: of a hundred places where a join would be made and nobody made one, it says it of two.
export const oddAt = (h, model, t) => Math.max(...[-1, 0, 1].map((d) => oddIn(h, model, Math.max(20, Math.min(h.n - 21, Math.round(t / STEP) + d)))));

// Every moment that sounds joined, the oddest first: [{ at_s, odd }], a second at least between two of them. from odd = `least`.
export function joinsHeard(h, model, { least = -Infinity, every = 2, most = 12 } = {}) {
  const v = []; for (let f = 20; f < h.n - 20; f += every) { if (levelIn(h.power, f * STEP - 0.4, f * STEP + 0.4) < -60) continue; v.push([f * STEP, oddIn(h, model, f)]); }
  v.sort((a, b) => b[1] - a[1]); const out = []; for (const [t, o] of v) { if (o < least || out.length >= most) break; if (out.every((x) => Math.abs(x.at_s - t) > 1)) out.push({ at_s: Math.round(t * 1000) / 1000, odd: Math.round(o * 1000) / 1000 }); }
  return out;
}
export const FRAME_S = STEP;
