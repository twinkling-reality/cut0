// Which clips a made sound was made of: a voice cleaned and laid under music, a laugh lifted out, lines of several clips joined
// into one file. Nothing says so but the sound itself, so each clip is held against it.
//
// First by a print of the sound (Haitsma and Kalker, 2002): 32 times a second, for 32 pairs of neighbouring bands, whether the
// one gains on the other. A gain, an equalizer or a song under it changes few of them, and all the footage fits in some
// megabytes. What is nearest there is then looked at by the wave: two files of one recording have the same phases in every
// cell of the spectrum where that recording is loud, down to the echo of the room. Another microphone in the same room, the same
// words said again or the same song in another room do not. So a yes rests on the wave alone, except where the speed was
// changed: there the wave is another and the print has to say it over a longer stretch.
import { ffmpeg, inputOf } from './media.mjs';
import { fft, hann } from './song-cut-signal.mjs';

export const RATE = 8000;
const SIZE = 1024; const HOP = 256; const BANDS = 33; const LOW = 250; const HIGH = 3500; const BACK = 2;
export const PRINT_S = HOP / RATE;
export const LOOK_S = 2; const STEP_S = 1; // the stretch of a made sound that is looked for at once, and how far apart two are
const LEAST_S = 0.7; // a shorter sound is looked for in one piece, and one shorter than this not at all
const NEAREST = 12; const CHANCE = 0.42;
const QUIET = 1e-3; // of full scale: under it there is nothing to hold against anything
const FINE = 512; const FINE_HOP = 128; const LOUDEST = 0.15;
const JOIN_S = 0.8;
const LAG_S = 0.1; export const STANDS_OUT = 7; const PHASES = 0.75; const PHASES_UNSURE = 0.45;
const PART_S = 0.5; const PART_STEP_S = (6 * FINE_HOP) / RATE; const BRIDGE_S = 1.2; const SHORTEST_S = 0.4; // a step is a whole number of hops: another length adds up to seconds over a long sound
// Where the speed was changed: the share of the bits that may differ, and how far off the next place has to be.
const RETIMED = 0.3; const RETIMED_APART = 0.05; const RETIMED_S = 2.5;
export const SPEEDS = Object.freeze([0.5, 0.6, 0.667, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1.05, 1.1, 1.15, 1.2, 1.25, 1.333, 1.4, 1.5, 1.667, 1.75, 2]);

// The sound of a file, thin: one channel, RATE samples a second. skip: stretches that are held back, which stay silent.
export async function waveOf(file, { stream = 0, from = null, lasts = null, skip = [] } = {}) {
  const parts = [];
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...(from === null ? [] : ['-ss', String(from)]), ...(lasts === null ? [] : ['-t', String(lasts)]), ...inputOf(file),
    '-map', `0:a:${stream}`, '-vn', '-af', `aresample=${RATE}:first_pts=0`, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { onData: (d) => parts.push(d) });
  const bytes = Buffer.concat(parts); const wave = new Float32Array(bytes.length >> 1);
  for (let i = 0; i < wave.length; i++) wave[i] = bytes.readInt16LE(i * 2) / 32768;
  for (const [a, b] of skip) wave.fill(0, Math.max(0, Math.floor((a - (from ?? 0)) * RATE)), Math.max(0, Math.ceil((b - (from ?? 0)) * RATE)));
  return wave;
}

// ---------- the print ----------

const EDGES = Array.from({ length: BANDS + 1 }, (_, i) => Math.round((LOW * (HIGH / LOW) ** (i / BANDS)) * SIZE / RATE));
const WINDOW = hann(SIZE);
// speed: how fast it plays what it was made of, where its pitch was kept.
export function printOf(wave, speed = 1) {
  const hop = HOP / speed; const n = Math.max(0, Math.floor((wave.length - SIZE) / hop) + 1); const bands = new Float64Array(n * BANDS); const loud = new Float32Array(n);
  const re = new Float64Array(SIZE); const im = new Float64Array(SIZE);
  // Two at a time: one in the real part, one in the imaginary.
  for (let f = 0; f < n; f += 2) {
    const a = Math.round(f * hop); const b = f + 1 < n ? Math.round((f + 1) * hop) : -1; let ea = 0; let eb = 0;
    for (let i = 0; i < SIZE; i++) { const x = wave[a + i]; const y = b < 0 ? 0 : wave[b + i]; re[i] = x * WINDOW[i]; im[i] = y * WINDOW[i]; ea += x * x; eb += y * y; }
    fft(re, im); loud[f] = Math.sqrt(ea / SIZE); if (b >= 0) loud[f + 1] = Math.sqrt(eb / SIZE);
    for (let q = 0; q < BANDS; q++) {
      let x = 0; let y = 0; const to = Math.max(EDGES[q] + 1, EDGES[q + 1]);
      for (let k = EDGES[q]; k < to; k++) { const [r1, i1, r2, i2] = [re[k], im[k], re[SIZE - k], im[SIZE - k]]; x += (r1 + r2) ** 2 + (i1 - i2) ** 2; y += (i1 + i2) ** 2 + (r2 - r1) ** 2; }
      bands[f * BANDS + q] = Math.log(x + 1e-9); if (b >= 0) bands[(f + 1) * BANDS + q] = Math.log(y + 1e-9);
    }
  }
  const out = new Uint32Array(n);
  for (let f = 0; f < n; f++) {
    // Silence is like nothing, other silence least of all.
    if (loud[f] < QUIET || f < BACK) { out[f] = Math.imul(f + 1 + n * 31, 2654435761) ^ Math.imul(f + 7, 40503); continue; }
    let bits = 0; const now = f * BANDS; const was = (f - BACK) * BANDS;
    for (let q = 0; q < 32; q++) if (bands[now + q] - bands[now + q + 1] > bands[was + q] - bands[was + q + 1]) bits |= 1 << q;
    out[f] = bits;
  }
  return out;
}
const ones = (v) => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24; };
// The places of a clip's print that are nearest to a stretch of another, each { at, off }: at in frames, off the share of
// bits that differ. at may be under 0 or past its end where only a part of the stretch is in the clip.
export function nearest(print, look, most = 3) {
  const n = look.length; const found = []; const room = Math.floor(n * 0.4);
  for (let at = -room; at + n <= print.length + room; at++) {
    const from = Math.max(0, -at); const to = Math.min(n, print.length - at); let d = 0; let k = 0;
    for (let i = from; i < to; i += 4) { d += ones(print[at + i] ^ look[i]); k++; }
    if (d > k * 32 * (CHANCE + 0.02)) continue;
    for (let i = from; i < to; i++) if ((i - from) % 4) { d += ones(print[at + i] ^ look[i]); k++; }
    const off = d / (k * 32) + (1 - k / n) * 0.1; if (off > CHANCE) continue;
    const near = found.find((x) => Math.abs(x.at - at) < 8);
    if (near) { if (off < near.off) Object.assign(near, { at, off }); } else found.push({ at, off });
  }
  return found.sort((a, b) => a.off - b.off).slice(0, most);
}

// The places in some clips, each { print }, where a look at a made sound fits by the print alone, from one of its seconds to another: [{ clip, off, at_s }], the nearest first.
// at_s: how many seconds of the clip lie before the start of the made sound.
export function nearIn(clips, print, [from, to], most = 3) {
  const a = Math.round(from / PRINT_S); const look = print.subarray(a, Math.max(a + 1, Math.min(print.length, Math.round((to - SIZE / RATE) / PRINT_S) + 1)));
  return clips.flatMap((clip) => nearest(clip.print, look, most).map((x) => ({ clip, off: x.off, at_s: x.at * PRINT_S - from }))).sort((x, y) => x.off - y.off).slice(0, NEAREST);
}

// ---------- the wave ----------

const pow2 = (n) => { let p = 1; while (p < n) p *= 2; return p; };
// Where a stretch fits best in a longer one: { lag, stands_out }, lag in samples from its start.
function lagOf(a, b) {
  const size = pow2(a.length + b.length); const ar = new Float64Array(size); const ai = new Float64Array(size); const br = new Float64Array(size); const bi = new Float64Array(size);
  ar.set(a); br.set(b); fft(ar, ai); fft(br, bi); const lo = Math.round(LOW * size / RATE); const hi = Math.round(HIGH * size / RATE);
  const xr = new Float64Array(size); const xi = new Float64Array(size);
  for (let k = lo; k < hi; k++) {
    const r = br[k] * ar[k] + bi[k] * ai[k]; const i = bi[k] * ar[k] - br[k] * ai[k]; const m = 1 / ((r * r + i * i) ** 0.4 + 1e-12);
    xr[k] = r * m; xi[k] = i * m; xr[size - k] = r * m; xi[size - k] = -i * m;
  }
  fft(xr, xi, true); const most = Math.max(1, b.length - a.length); let best = 0; let sq = 0;
  for (let l = 0; l <= most; l++) { if (xr[l] > xr[best]) best = l; }
  let n = 0; for (let l = 0; l <= most; l++) if (Math.abs(l - best) > 40) { sq += xr[l] ** 2; n++; }
  return { lag: best, stands_out: n ? xr[best] / Math.sqrt(sq / n + 1e-30) : 0 };
}
const FINE_WINDOW = hann(FINE);
function cells(wave) {
  const n = Math.max(0, Math.floor((wave.length - FINE) / FINE_HOP) + 1); const lo = Math.round(LOW * FINE / RATE); const hi = Math.round(HIGH * FINE / RATE); const w = hi - lo;
  const re = new Float32Array(n * w); const im = new Float32Array(n * w); const r = new Float64Array(FINE); const i = new Float64Array(FINE);
  for (let f = 0; f < n; f++) { for (let k = 0; k < FINE; k++) { r[k] = wave[f * FINE_HOP + k] * FINE_WINDOW[k]; i[k] = 0; } fft(r, i); for (let k = 0; k < w; k++) { re[f * w + k] = r[lo + k]; im[f * w + k] = i[lo + k]; } }
  return { n, w, re, im };
}
// How well the phases of two waves agree along them, in the cells where the second is loudest: one number for each part of
// PART_S, 1 the same and 0 chance. NaN where that one is silent.
function phasesAlong(x, y) {
  const n = Math.min(x.n, y.n); const { w } = x; const part = Math.round(PART_S * RATE / FINE_HOP); const step = Math.round(PART_STEP_S * RATE / FINE_HOP); const out = [];
  for (let f = 0; f + Math.min(part, n) <= n; f += step) {
    const to = Math.min(n, f + part); const size = (to - f) * w; const pow = new Float32Array(size); let sum = 0;
    for (let k = 0; k < size; k++) { const at = f * w + k; pow[k] = y.re[at] ** 2 + y.im[at] ** 2; sum += pow[k]; }
    if (Math.sqrt(sum / size) / FINE < QUIET / 8) { out.push(NaN); if (n <= part) break; continue; }
    const least = Float32Array.from(pow).sort()[Math.floor(size * (1 - LOUDEST))]; let s = 0; let c = 0; let all = 0;
    for (let k = 0; k < size; k++) {
      if (pow[k] < least) continue; const at = f * w + k; const r = x.re[at] * y.re[at] + x.im[at] * y.im[at]; const i = x.im[at] * y.re[at] - x.re[at] * y.im[at]; const m = Math.hypot(r, i);
      const g = Math.sqrt(pow[k]); all += g; if (m > 1e-20) { c += g * r / m; s += g * i / m; }
    }
    out.push(all ? Math.hypot(c, s) / all : NaN); if (n <= part) break;
  }
  return out;
}
const cut = (w, a, b) => { const out = new Float32Array(Math.max(0, b - a)); for (let i = Math.max(a, 0); i < Math.min(b, w.length); i++) out[i - a] = w[i]; return out; };
// A clip held against a made sound at one place: { stands_out, along, from_s }, along for each PART_STEP_S from from_s on.
// at_s: how many seconds of the clip lie before the start of the made sound (under 0 where the clip begins later).
export function waveSays(made, clip, at_s, [from_s, to_s]) {
  const [a, b] = [Math.round(from_s * RATE), Math.round(to_s * RATE)]; const most = Math.round(LAG_S * RATE); const off = Math.round(at_s * RATE);
  const { lag, stands_out } = lagOf(cut(made, a, b), cut(clip, a + off - most, b + off + most)); const at = off + lag - most;
  return { stands_out, at_s: at / RATE, along: (from, to) => phasesAlong(cells(cut(made, Math.round(from * RATE), Math.round(to * RATE))), cells(cut(clip, Math.round(from * RATE) + at, Math.round(to * RATE) + at))) };
}

// What is left of a sound once a clip it was made of is taken out of it, in cells: in each band the clip as loud and as late as it
// fits best there, so that an equalizer is taken out with it.
function without(x, y) {
  const n = Math.min(x.n, y.n); const { w } = x; const out = { n, w, re: x.re.slice(0, n * w), im: x.im.slice(0, n * w) };
  for (let k = 0; k < w; k++) {
    let [r, i, p] = [0, 0, 1e-20]; for (let o = k; o < n * w; o += w) { r += x.re[o] * y.re[o] + x.im[o] * y.im[o]; i += x.im[o] * y.re[o] - x.re[o] * y.im[o]; p += y.re[o] ** 2 + y.im[o] ** 2; } r /= p; i /= p;
    for (let o = k; o < n * w; o += w) { out.re[o] -= r * y.re[o] - i * y.im[o]; out.im[o] -= r * y.im[o] + i * y.re[o]; }
  }
  return out;
}

// The stretches of a made sound in which one clip is heard, from where it was found on, out to both sides. says: as waveSays gives it.
export function stretchesOf(says, length_s) {
  const along = says.along(0, length_s); const good = (v) => v >= PHASES_UNSURE; const out = []; let run = null;
  along.forEach((v, i) => { const [a, b] = [i * PART_STEP_S, i * PART_STEP_S + Math.min(PART_S, length_s)]; if (!good(v)) return; if (run && a - run.last <= BRIDGE_S) { run.last = b; run.all.push(v); } else out.push(run = { from: a, last: b, all: [v] }); });
  // The first and the last part reach over the edge of what is there by as much as they agree less than the rest.
  return out.map((r) => { const s = [...r.all].sort((x, y) => x - y); const usual = s[Math.floor(s.length * 0.6)]; const over = (v) => Math.min(PART_S, length_s) * Math.max(0, 1 - v / usual); return { from_s: r.from < 0.05 && over(r.all[0]) < 0.1 ? 0 : r.from + over(r.all[0]), to_s: r.last > length_s - 0.15 && over(r.all.at(-1)) < 0.1 ? length_s : r.last - over(r.all.at(-1)), phases: usual }; })
    .filter((r) => r.to_s - r.from_s >= Math.min(SHORTEST_S, length_s * 0.6));
}

// ---------- a made sound beside all the footage ----------

const r3 = (x) => Math.round(x * 1000) / 1000;
// made: its wave. clips: [{ id, print }]. waveAt(id, from_s, to_s) gives a stretch of a clip's wave. Gives [{ clip, from_s, to_s, in_s, out_s, speed,
// sure, by }], from_s and to_s in the made sound, the others in the clip.
export async function findInSound(made, clips, waveAt, { speeds = SPEEDS } = {}) {
  const length = made.length / RATE; if (length < LEAST_S) return [];
  const looks = []; const long = Math.min(LOOK_S, length); for (let t = 0; ; t += STEP_S) { const from = Math.min(t, length - long); looks.push([from, from + long]); if (from + long >= length - 1e-6) break; }
  const print = printOf(made); const found = [];
  const level = (from, to) => { let e = 0; const [a, b] = [Math.round(from * RATE), Math.min(made.length, Math.round(to * RATE))]; for (let i = a; i < b; i++) e += made[i] ** 2; return Math.sqrt(e / Math.max(1, b - a)); };
  for (const [from, to] of looks) {
    if (level(from, to) < QUIET) continue;
    for (const { clip: { id }, at_s } of nearIn(clips, print, [from, to])) {
      const n = { clip: id, at_s }; if (found.some((f) => f.clip === n.clip && Math.abs(f.in_s - f.from_s - n.at_s) < LAG_S && f.from_s <= from + 0.2 && f.to_s >= to - 0.2)) continue;
      const clip = await waveAt(n.clip, n.at_s - 1, n.at_s + length + 1); const says = waveSays(made, clip.wave, n.at_s - clip.from_s, [from, to]); if (says.stands_out < STANDS_OUT) continue;
      for (const s of stretchesOf(says, length)) {
        const in_s = s.from_s + says.at_s + clip.from_s; const one = { clip: n.clip, from_s: s.from_s, to_s: s.to_s, in_s, out_s: in_s + s.to_s - s.from_s, speed: 1, phases: s.phases, sure: s.phases >= PHASES, by: 'wave' };
        const same = found.find((f) => f.clip === one.clip && Math.abs(f.in_s - f.from_s - one.in_s + one.from_s) < 0.02 && Math.min(f.to_s, one.to_s) > Math.max(f.from_s, one.from_s));
        if (!same) found.push(one); else if (one.phases > same.phases) Object.assign(same, one);
      }
    }
  }
  for (const [from, to] of long < RETIMED_S * 0.8 ? [] : looksOf(length, RETIMED_S)) {
    if (found.some((f) => f.sure && f.from_s <= from + 0.5 && f.to_s >= to - 0.5) || level(from, to) < QUIET) continue;
    const best = retimed(made, clips, [from, to], speeds); if (best) found.push(best);
  }
  return joins(settled(await apart(found, made, waveAt))).map((f) => ({ ...f, from_s: r3(f.from_s), to_s: r3(f.to_s), in_s: r3(Math.max(0, f.in_s)), out_s: r3(f.out_s), ...(f.phases === undefined ? {} : { phases: r3(f.phases) }) }));
}
// A look reaches a little over the place where one clip goes into the next: what two share there is parted between them.
function joins(found) {
  for (const f of found) for (const g of found) {
    const both = f.to_s - g.from_s; if (f === g || !(both > 0 && both < JOIN_S && f.from_s < g.from_s && f.to_s < g.to_s)) continue; const mid = g.from_s + both / 2;
    f.out_s -= (f.to_s - mid) * f.speed; f.to_s = mid; g.in_s += (mid - g.from_s) * g.speed; g.from_s = mid;
  }
  return found;
}
// Of clips that are heard at the same seconds, those that are still there once the clearer one is taken out: two people at once are,
// another microphone of the same moment is not.
async function apart(found, made, waveAt) {
  const out = []; const mid = (l) => { const s = l.filter((v) => !Number.isNaN(v)).sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 0; };
  for (const f of found.filter((x) => x.by === 'wave').sort((a, b) => b.phases - a.phases)) {
    let ok = true;
    for (const g of out) {
      const [a, b] = [Math.max(f.from_s, g.from_s), Math.min(f.to_s, g.to_s)]; if (b - a < 0.5 * (f.to_s - f.from_s) || b - a < 0.3) continue;
      const of = async (x) => { const at = a + x.in_s - x.from_s; const { from_s, wave } = await waveAt(x.clip, at, at + b - a); const k = Math.round((at - from_s) * RATE); return cells(cut(wave, k, k + Math.round((b - a) * RATE))); };
      if (mid(phasesAlong(without(cells(cut(made, Math.round(a * RATE), Math.round(b * RATE))), await of(g)), await of(f))) < PHASES_UNSURE) { ok = false; break; }
    }
    if (ok) out.push(f);
  }
  return [...out, ...found.filter((x) => x.by !== 'wave')];
}
function looksOf(length, long) { const out = []; for (let t = 0; ; t += long / 2) { const from = Math.max(0, Math.min(t, length - long)); out.push([from, Math.min(length, from + long)]); if (from + long >= length - 1e-6) return out; } }

// The same recording at another speed, its pitch kept or not: by the print alone.
export function resampled(wave, speed) { const n = Math.floor(wave.length * speed); const out = new Float32Array(n); for (let i = 0; i < n; i++) { const x = i / speed; const k = Math.floor(x); out[i] = k + 1 < wave.length ? wave[k] + (wave[k + 1] - wave[k]) * (x - k) : 0; } return out; }
function retimed(made, clips, [from, to], speeds) {
  const cut = made.subarray(Math.round(from * RATE), Math.round(to * RATE)); const all = [];
  for (const speed of speeds) for (const pitch of [true, false]) {
    const look = pitch ? printOf(cut, speed) : printOf(resampled(cut, speed)); if (look.length < 30) continue;
    for (const c of clips) for (const x of nearest(c.print, look.subarray(BACK), 2)) all.push({ clip: c.id, off: x.off, in_s: (x.at - BACK) * PRINT_S, speed, long: look.length });
  }
  all.sort((x, y) => x.off - y.off); const [best] = all; if (!best) return null;
  const next = all.find((x) => x.clip !== best.clip || Math.abs(x.in_s - best.in_s) > 1.5); const apart = (next?.off ?? CHANCE) - best.off;
  if (best.off > RETIMED + 0.04 || apart < RETIMED_APART / 2) return null;
  return { clip: best.clip, from_s: from, to_s: to, in_s: best.in_s, out_s: best.in_s + (to - from) * best.speed, speed: best.speed, off: r3(best.off), sure: best.off <= RETIMED && apart >= RETIMED_APART, by: 'print' };
}
// Of two clips at the same seconds the clearly better one stays: another microphone of the same moment is no second source. Two
// that both say it for sure are both in it.
function settled(found) {
  const over = (a, b) => Math.min(a.to_s, b.to_s) - Math.max(a.from_s, b.from_s); const worth = (f) => (f.by === 'wave' ? f.phases : 1 - f.off);
  const out = found.filter((f) => !found.some((g) => g !== f && over(f, g) > 0.5 * (f.to_s - f.from_s) && g.sure && (!f.sure || (f.by === 'print' && g.by === 'wave')) && worth(g) > worth(f) - (f.by === g.by ? 0 : 1)));
  // The same clip told by the print in two looks that overlap is one stretch.
  const kept = []; for (const f of out.sort((a, b) => a.from_s - b.from_s)) { const was = kept.find((g) => g.by === 'print' && f.by === 'print' && g.clip === f.clip && g.speed === f.speed && f.from_s <= g.to_s + 0.1 && Math.abs((f.in_s - g.in_s) - (f.from_s - g.from_s) * f.speed) < 0.15); if (was) { was.to_s = Math.max(was.to_s, f.to_s); was.out_s = Math.max(was.out_s, f.out_s); was.sure ||= f.sure; } else kept.push(f); }
  return kept;
}
