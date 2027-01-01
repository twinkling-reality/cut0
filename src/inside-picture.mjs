// Which clips a made picture was made of: a shot with an effect on it, punched in on, graded, slowed down, or several shots
// joined into one movie. Nothing says so but the picture itself, so the clips are held against it.
//
// The frame prints every clip has (frame-lookup.mjs) say which few it can be of. Those are opened around the times their prints
// give and held against it as small pictures without their light and shade (so that a grade changes little), at every size and
// place of a crop, and then along every speed. Two takes from one spot look alike too. What only one recording has is how the
// picture changes from one moment to the next (as copy-look.mjs has it): that has to agree for a yes. Where next to
// nothing moves it is not sure which seconds they are, nor that it is not another take, and that is what is said.
import { ffmpeg, inputOf } from './media.mjs';

export const FPS = 15; // pictures a second that are held against each other
const TALL = 72; const SMALL = 18; // lines of a clip's picture, close and at a first look
const SIZES = [1, 0.92, 0.84, 0.77, 0.7, 0.64, 0.58, 0.53, 0.48, 0.44, 0.4]; // how much of a clip's frame may be left by a crop
const CUT = 0.45; const SHORTEST_S = 0.25; const FLAT = 4;
export const PRINT_EVERY_S = 0.2;
const CLIPS = 16; const TIMES = [12, 12, 8, 8, 4, 4, 4, 4]; const TIMES_LEFT = 2; // how many places of a clip are looked at, by how likely it is
const AROUND_S = 1.1; const CLOSE = 4; const FIRST_ALIKE = 0.35;
const NEAR = 0.07; // how far off the place of a crop may be at the first look, in heights
const WIDE_S = 2.2; // how far off its time may be at the first look
const ONE_CROP = 0.9; const GROWN_FROM = 0.3; // between them one crop fits some of the shot, and one that grows is tried
const AS_GOOD = 0.04; const MOMENTS = 5;
const SETTLED = 0.995; const WORSE = 0.05; // so alike that nothing is looked at which was so much worse at the first look
const RIVAL = 2; const RIVAL_S = 0.4; // another place that far from it, and with less than twice as much that differs, leaves it open which it is
const MOVES_STILL = 0.93; const STILL_MOVES = 0.3; const STANDS = 0.12; // where the picture is as alike some tenths of a second off, only what moves in it says when it is
const PLACES = 3; const PARTED_S = 0.5; const APART = 4; const WHOLE = 0.7; const STRAY_S = 3; // where a shot that is not found is parted, the least of a part, and over how many pictures a dissolve is seen
const SHORT_S = 0.5; // a shorter shot gives too few pictures to know a speed from
const GROWS = [0.8, 0.86, 0.92, 0.96, 1, 1.04, 1.08, 1.16, 1.25];
const SPEEDS = [...new Set([1, ...Array.from({ length: 75 }, (_, i) => 0.24 * 1.03 ** i)])].sort((a, b) => Math.abs(Math.log(a)) - Math.abs(Math.log(b)));
const LOOKS = 0.6; const MOVES = 0.7; const LOOKS_OVER = 0.4; const MOVES_OVER = 0.8; // the second two with words or a mark laid over it
const MOVES_LEVEL = 1; const STILL_LOOKS = 0.85; const STEP_S = 0.2; const MOST_S = 12;

// ---------- small pictures ----------

// A file's pictures, gray and small: { w, h, rate, from_s, frames }. shape: how wide it is for its height, as it is seen.
// large: whether the decoder of the chip is worth its start, which is longer than a few seconds of a small file take.
export async function thinOf(file, { stream = 0, shape = 16 / 9, tall = TALL, rate = FPS, from = 0, lasts = null, large = false }) {
  const w = Math.max(8, Math.round(tall * shape)); const parts = [];
  const args = (hw) => ['-nostdin', '-hide_banner', '-loglevel', 'error', ...(hw ? ['-hwaccel', 'videotoolbox'] : []), ...(from > 0 ? ['-ss', from.toFixed(3)] : []), ...(lasts === null ? [] : ['-t', lasts.toFixed(3)]), ...inputOf(file), '-map', `0:v:${stream}`, '-an', '-vf', `fps=${rate}:start_time=0:round=near,scale=${w}:${tall}:flags=area,format=gray`, '-f', 'rawvideo', '-'];
  try { await ffmpeg(args(large), { onData: (d) => parts.push(d) }); } catch (e) { if (!large || e?.name === 'AbortError' || e?.missing) throw e; parts.length = 0; await ffmpeg(args(false), { onData: (d) => parts.push(d) }); }
  const all = Buffer.concat(parts); const size = w * tall; const frames = []; for (let i = 0; i + size <= all.length; i += size) frames.push(Float32Array.from(all.subarray(i, i + size)));
  return { w, h: tall, rate, from_s: Math.max(0, from), frames };
}
// A part of a picture at another size, each point the mean of what lies under it.
export function resized(p, w, h, W, H, [x0, y0, x1, y1] = [0, 0, w, h]) {
  const sums = sumsOf(p, w, h); const out = new Float32Array(W * H); const sx = (x1 - x0) / W; const sy = (y1 - y0) / H;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = meanIn(sums, w, h, x0 + x * sx, y0 + y * sy, x0 + (x + 1) * sx, y0 + (y + 1) * sy);
  return out;
}
const kept = new WeakMap();
function sumsOf(p, w, h) {
  let s = kept.get(p); if (s) return s; s = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += p[y * w + x]; s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + row; } }
  kept.set(p, s); return s;
}
// The mean over a box whose sides need not lie on points: the sums between the points lie on the line between them.
function meanIn(s, w, h, x0, y0, x1, y1) {
  const at = (x, y) => { x = Math.min(w, Math.max(0, x)); y = Math.min(h, Math.max(0, y)); const i = Math.min(w - 1, x | 0); const j = Math.min(h - 1, y | 0); const u = x - i; const v = y - j; const o = j * (w + 1) + i; return (s[o] * (1 - u) + s[o + 1] * u) * (1 - v) + (s[o + w + 1] * (1 - u) + s[o + w + 2] * u) * v; };
  const area = (Math.min(w, x1) - Math.max(0, x0)) * (Math.min(h, y1) - Math.max(0, y0)); return area > 1e-6 ? (at(x1, y1) - at(x0, y1) - at(x1, y0) + at(x0, y0)) / area : 0;
}
// Without its light and shade: each point less the mean around it, the whole of length one. null for a picture with nothing in it.
function edgesOf(p, w, h, r = Math.max(2, h / 6)) {
  const s = sumsOf(p, w, h); const out = new Float32Array(w * h); let sq = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = p[y * w + x] - meanIn(s, w, h, x + 0.5 - r, y + 0.5 - r, x + 0.5 + r, y + 0.5 + r); out[y * w + x] = v; sq += v * v; }
  if (Math.sqrt(sq / out.length) < FLAT / 4) return null; const k = 1 / Math.sqrt(sq); for (let i = 0; i < out.length; i++) out[i] *= k; return out;
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const spreadOf = (p) => { let m = 0; for (const v of p) m += v; m /= p.length; let s = 0; for (const v of p) s += (v - m) ** 2; return Math.sqrt(s / p.length); };

// Black bars that stay: the part of the picture between them.
export function boxOf({ w, h, frames }) {
  const most = new Float32Array(w * h); for (const f of frames) for (let i = 0; i < f.length; i++) if (f[i] > most[i]) most[i] = f[i];
  const row = (y) => { for (let x = 0; x < w; x++) if (most[y * w + x] > 24) return false; return true; }; const col = (x) => { for (let y = 0; y < h; y++) if (most[y * w + x] > 24) return false; return true; };
  let [x0, y0, x1, y1] = [0, 0, w, h]; while (y0 < h / 2 && row(y0)) y0++; while (y1 > h / 2 && row(y1 - 1)) y1--; while (x0 < w / 2 && col(x0)) x0++; while (x1 > w / 2 && col(x1 - 1)) x1--;
  if (x1 - x0 < w / 4 || y1 - y0 < h / 4) return [0, 0, w, h];
  return [x0 && x0 + 1, y0 && y0 + 1, x1 < w ? x1 - 1 : w, y1 < h ? y1 - 1 : h];
}
// How alike two pictures of one movie are, by their numbers.
function alikeIn({ w, h, frames }) {
  const small = frames.map((f) => { const s = resized(f, w, h, 32, 18); const m = s.reduce((a, b) => a + b, 0) / s.length; return s.map((v) => v - m); });
  return (i, j) => { const [a, b] = [i, j].map((k) => small[Math.max(0, Math.min(small.length - 1, k))]); return dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b) + 1e-6); };
}
// The shots of a made movie, by the cuts in it: [[from, to]] in pictures.
export function shotsIn(made, like = alikeIn(made)) {
  const long = made.frames.length; const out = []; let from = 0;
  for (let i = 1; i < long; i++) if (like(i, i - 1) < CUT || (like(i, i - 1) < 0.7 && like(i, i - 1) < Math.min(like(i - 1, i - 2), like(i + 1, i)) - 0.35)) { out.push([from, i]); from = i; }
  out.push([from, long]); return out;
}
// Where a shot may be two after all: a cut between two places that look alike, or one that goes over into the other. The first is
// where it changes most from one picture to the next, the others where it does over some.
function partings(like, [a, b]) {
  const least = Math.round(PARTED_S * FPS); const all = []; for (let i = a + least; i <= b - least; i++) all.push({ i, at_once: Math.min(like(i - 1, i - 2), like(i + 1, i)) - like(i, i - 1), slow: 1 - like(i - APART, i + APART) });
  const out = []; for (const by of ['at_once', 'slow', 'slow']) { const x = all.filter((y) => out.every((i) => Math.abs(i - y.i) > APART)).sort((p, q) => q[by] - p[by])[0]; if (x && out.length < PLACES) out.push(x.i); }
  return out;
}

// ---------- one picture in another ----------

// How a made picture lies in a clip's: the size of the window (1 the most of the clip's picture that has its shape) and
// its corner, in shares of the clip's picture; and how alike they are there.
const windowOf = (shape, of, size) => (shape >= of ? [size, size * of / shape] : [size * shape / of, size]);
export function placed(made, shape, clip, { sizes = SIZES, near = null, step = 1 } = {}) {
  let best = null; // step 2: a quarter of the points, for a look over many places
  for (const size of sizes) {
    const [fw, fh] = windowOf(shape, clip.w / clip.h, size); const W = Math.max(6, Math.round(fw * clip.w)); const H = Math.max(6, Math.round(fh * clip.h)); const m = made.at(W, H); if (!m) continue;
    const [X, Y] = [clip.w - W, clip.h - H]; const by = (NEAR * clip.h) | 0; const [mx, my] = near ? [Math.round((near.x + near.fw / 2) * clip.w - W / 2), Math.round((near.y + near.fh / 2) * clip.h - H / 2)] : [0, 0]; const ends = near ? [Math.max(0, mx - by), Math.min(X, mx + by), Math.max(0, my - by), Math.min(Y, my + by)] : [0, X, 0, Y];
    for (let y = ends[2]; y <= ends[3]; y++) for (let x = ends[0]; x <= ends[1]; x++) {
      let ab = 0; let aa = 0; let bb = 0; let sum = 0; let n = 0; const { edges } = clip;
      for (let j = 0; j < H; j += step) { let o = (y + j) * clip.w + x; let k = j * W; for (let i = 0; i < W; i += step, o += step, k += step) { const v = edges[o]; const u = m[k]; ab += v * u; aa += u * u; bb += v * v; sum += v; n++; } }
      bb = (bb - (sum * sum) / n) * aa; const alike = bb > 1e-9 ? ab / Math.sqrt(bb) : 0; if (!best || alike > best.alike) best = { alike, size, x: x / clip.w, y: y / clip.h, fw, fh };
    }
  }
  return best;
}
// A made picture, ready to be laid over others at any size.
export function layer(p, w, h, box) {
  const by = new Map(); const r = (H) => Math.max(2, H / 6);
  return { at(W, H, tall = null) { const k = `${W} ${H} ${tall}`; if (!by.has(k)) { const e = edgesOf(resized(p, w, h, W, H, box), W, H, tall ? r(tall) : r(H)); if (e) { const m = e.reduce((a, b) => a + b, 0) / e.length; let sq = 0; for (let i = 0; i < e.length; i++) { e[i] -= m; sq += e[i] ** 2; } const q = 1 / Math.sqrt(sq || 1); for (let i = 0; i < e.length; i++) e[i] *= q; } by.set(k, e); } return by.get(k); } };
}
export const edged = (p, w, h) => ({ w, h, edges: edgesOf(p, w, h) });

// ---------- a shot of a made movie beside a clip ----------

// The clips each shot may be of, the likeliest first: [[{ id, at: [seconds] }]]. shots: the prints of each. clips: each clip's
// prints, gone through once and not kept, as those of a whole film take some hundred megabytes.
export function likely(shots, clips, most = CLIPS) {
  const all = shots.map(() => []);
  for (const c of clips) {
    const n = c.times.length; if (!n) continue;
    shots.forEach((shot, k) => {
      const d = new Float32Array(n).fill(Infinity); let off = Infinity;
      for (const q of shot) { let qq = 0; for (const v of q) qq += v * v; for (let i = 0; i < n; i++) { let s = 0; const o = i * c.dims; const p = c.prints; for (let j = 0; j < c.dims; j++) s += p[o + j] * q[j]; const x = Math.sqrt(Math.max(0, c.square[i] + qq - 2 * s)); if (x < d[i]) d[i] = x; if (x < off) off = x; } }
      all[k].push({ id: c.id, times: c.times, d, off }); if (all[k].length > most * 3) all[k] = all[k].sort((x, y) => x.off - y.off).slice(0, most);
    });
  }
  return all.map((out) => out.sort((x, y) => x.off - y.off).slice(0, most).map(({ id, times, d, off }, k) => {
    // One place in a clip looks much like the next, all the more once it is cropped and graded: which it is only the look says.
    const at = []; for (const i of [...d.keys()].sort((x, y) => d[x] - d[y])) { if (at.length >= (TIMES[k] ?? TIMES_LEFT) || d[i] > off * 1.3 + 0.05) break; if (at.every((t) => Math.abs(t - times[i]) > AROUND_S * 1.6)) at.push(times[i]); }
    return { id, off, at };
  }));
}
// The prints in a file of them (frame-lookup.mjs readPrints), side by side. hold: seconds that are held back, which are left out.
export function packed(id, { dims, entries }, hold = []) {
  const e = entries.filter((x) => !hold.some(([a, b]) => x.t >= a - 0.5 && x.t <= b + 0.5)); const prints = new Float32Array(e.length * dims); e.forEach((x, i) => prints.set(x.print, i * dims));
  return { id, dims, times: e.map((x) => x.t), prints, square: e.map((x) => x.print.reduce((a, b) => a + b * b, 0)) };
}

// The line on which two rows of pictures agree best: { speed, start, looks }, start the time in the clip of the first picture.
function lineIn(S, rows, cols, { from_s }, speeds = SPEEDS) {
  let best = null; const at = (i, t) => { const x = t * FPS; const k = Math.floor(x); if (k < 0 || k + 1 >= cols) return k + 1 === cols && k >= 0 && x === k ? S[i * cols + k] : NaN; return S[i * cols + k] * (1 - x + k) + S[i * cols + k + 1] * (x - k); };
  const sumOn = (speed, start) => { let s = 0; let n = 0; for (let i = 0; i < rows; i++) { const v = at(i, start + (i / FPS) * speed); if (Number.isFinite(v)) { s += v; n++; } } return n >= rows * 0.7 ? s / rows : -1; };
  for (const speed of speeds) for (let j = -Math.floor(rows * 0.2 * speed); j < cols; j++) { const looks = sumOn(speed, j / FPS); if (looks > (best?.looks ?? -1) + (speed === 1 ? 0 : 0.004)) best = { speed, start: j / FPS, looks }; }
  if (!best) return null;
  // Close by: speeds a half of a hundredth apart, starts a fifth of a picture.
  const { speed, start } = best; for (let a = speeds.length > 1 ? -4 : 0; a <= (speeds.length > 1 ? 4 : 0); a++) for (let b = -5; b <= 5; b++) { const v = speed * 1.005 ** a; const s = start + b / FPS / 5 - ((v - speed) * rows) / FPS / 2; const looks = sumOn(v, s); if (looks > best.looks + (v === 1 ? 0 : 0.0015)) best = { speed: v, start: s, looks }; }
  if (best.speed !== 1 && Math.abs(best.speed - 1) < 0.03) { let one = null; for (let b = -8; b <= 8; b++) { const s = best.start + ((best.speed - 1) * rows) / FPS / 2 + b / FPS / 5; const looks = sumOn(1, s); if (!one || looks > one.looks) one = { speed: 1, start: s, looks }; } if (one.looks > best.looks - 0.01) best = one; }
  let off = 0; for (const by of [-0.4, -0.3, 0.3, 0.4]) off = Math.max(off, sumOn(best.speed, best.start + by)); return { ...best, off, at: (i) => at(i, best.start + (i / FPS) * best.speed), clip_s: from_s + best.start };
}
const lineAt = (S, rows, cols, { speed, start }) => { let s = 0; for (let i = 0; i < rows; i++) { const x = (start + (i / FPS) * speed) * FPS; const k = Math.floor(x); if (k >= 0 && k + 1 < cols) s += S[i * cols + k] * (1 - x + k) + S[i * cols + k + 1] * (x - k); } return s / rows; };
// Pictures from one place less what stays in all of them, each of length one.
function movingIn(frames) {
  const mean = new Float32Array(frames[0].length); for (const f of frames) for (let i = 0; i < f.length; i++) mean[i] += f[i] / frames.length;
  return frames.map((f) => { const o = f.map((v, i) => v - mean[i]); const k = 1 / Math.sqrt(dot(o, o) + 1e-6); return o.map((v) => v * k); });
}
// How alike the changes are, a fifth of a second apart, once the clip's pictures are cut as the made ones are.
function movesOn(made, theirs, long, line) {
  const step = Math.max(1, Math.round(STEP_S * FPS)); const n = made.length; const at = (i) => { const x = (line.start + (i / FPS) * line.speed) * FPS; const k = Math.floor(x); if (k < 0 || k + 1 >= long) return null; const [a, b, u] = [theirs(i, k), theirs(i, k + 1), x - k]; return a.map((v, q) => v * (1 - u) + b[q] * u); };
  let [ab, aa, bb, count] = [0, 0, 0, 0]; const seen = Array.from({ length: n }, (_, i) => at(i));
  for (let i = 0; i + step < n; i++) { if (!seen[i] || !seen[i + step]) continue; for (let q = 0; q < made[i].length; q++) { const x = made[i + step][q] - made[i][q]; const y = seen[i + step][q] - seen[i][q]; ab += x * y; aa += x * x; bb += y * y; count++; } }
  return count ? { alike: aa > 1e-6 && bb > 1e-6 ? ab / Math.sqrt(aa * bb) : 0, level: Math.sqrt(Math.min(aa, bb) / count) } : { alike: 0, level: 0 };
}

// One shot of a made movie: which clip, which of its seconds, how sure. thin(id, from_s, lasts_s, tall, rate) gives a clip's
// small pictures, null where it cannot be read. made: { w, h, frames } of the whole movie, box what of it is a picture.
// known: { clip, at(i) } of a shot beside it, which may go on in this one.
export async function findShot(made, box, [from, to], candidates, thin, known = []) {
  const shape = (box[2] - box[0]) / (box[3] - box[1]); const long = to - from; const middles = [0.5, 0.2, 0.8].map((k) => from + Math.min(long - 1, Math.floor(long * k))); const layers = new Map(); const over = (i) => { if (!layers.has(i)) layers.set(i, layer(made.frames[i], made.w, made.h, box)); return layers.get(i); };
  if (spreadOf(made.frames[middles[0]]) < FLAT) return null;
  const first = [];
  const look = [...known.map((k) => ({ id: k.clip, at: [k.at(middles[0])], known: true })), ...candidates];
  for (const c of look) for (const t of c.at) {
    const clip = await thin(c.id, Math.max(0, t - AROUND_S), 2 * AROUND_S, SMALL, 5); let best = null;
    for (const [i, p] of (clip?.frames ?? []).entries()) { const e = edged(p, clip.w, clip.h); if (e.edges) for (const m of middles) { const x = placed(over(m), shape, e); if (x && x.alike > (best?.alike ?? 0)) best = { ...x, m, t: clip.from_s + i / clip.rate }; } }
    if (best && best.alike >= FIRST_ALIKE) first.push({ id: c.id, ...best, ...(c.known ? { known: true, alike: best.alike + 1 } : {}) });
  }
  const agrees = (s, less = 0) => s.level >= MOVES_LEVEL && (s.looks - s.off >= STANDS / 2 || s.moves >= MOVES_STILL - less) && ((s.looks >= LOOKS && s.moves >= MOVES - less) || (s.looks >= LOOKS_OVER && s.moves >= MOVES_OVER - less / 2));
  const seen = []; let tried = 0;
  for (const f of first.sort((a, b) => b.alike - a.alike)) {
    if (tried >= CLOSE || (f.alike < first[0].alike - WORSE && seen.some((s) => agrees(s) && s.looks >= SETTLED && s.moves >= SETTLED))) break;
    if (seen.some((s) => s.clip === f.id && Math.abs(s.clip_s + ((f.m - from) / FPS) * s.speed - f.t) < 0.6)) continue; tried++;
    const span = Math.min(MOST_S, long / FPS); const a = from; const b = Math.min(to, from + Math.round(span * FPS)); const before = (f.m - a) / FPS; const start = Math.max(0, f.t - before * 2.2 - WIDE_S); const clip = await thin(f.id, start, f.t - start + ((b - f.m) / FPS) * 2.2 + WIDE_S, TALL, FPS); if (!clip?.frames.length) continue;
    const close = clip.frames.map((p) => edged(p, clip.w, clip.h)); const near = Math.round((f.t - clip.from_s) * FPS);
    // Where the camera is held in the hand, a crop lies as well on one moment as on another beside it, until it is looked at closely.
    // So each moment that is as good as the best is followed through the whole shot, where only the right one stays in its place.
    const back = Math.round(WIDE_S * FPS); const sized = (j, sizes, step = 1) => (close[j]?.edges ? placed(over(f.m), shape, close[j], { near: f, sizes, step }) : null); const wide = new Map();
    for (let j = Math.max(0, near - back); j <= Math.min(close.length - 1, near + back); j++) { const w = sized(j, [f.size], 2); if (w) wide.set(j, { ...w, j }); }
    const top = Math.max(0, ...[...wide.values()].map((w) => w.alike)); const tops = [...wide.values()].filter((w) => w.alike >= top - AS_GOOD && w.alike >= (wide.get(w.j - 1)?.alike ?? 0) && w.alike >= (wide.get(w.j + 1)?.alike ?? 0)).sort((p, q) => q.alike - p.alike).slice(0, MOMENTS);
    for (let [turn, best] of tops.entries()) {
    const { j } = best; for (const k of [j, j - 1, j + 1]) { const w = sized(k, [0.94, 0.96, 0.98, 1.02, 1.04, 1.06].map((v) => Math.min(1, f.size * v))); if (w && w.alike > best.alike) best = { ...w, j: k }; }
    const [W, H] = [Math.max(12, Math.round(36 * shape)), 36]; const plain = (p, w, h, r) => resized(p, w, h, W, H, r); const boxAt = (x) => [x.x * clip.w, x.y * clip.h, (x.x + x.fw) * clip.w, (x.y + x.fh) * clip.h];
    // Where one crop does not fit it all, the crop at both ends: a push in is another one at every moment.
    const growing = () => {
      const ends = [a, b - 1].map((i) => { let e = null; for (const v of [1, 0.5, 0.75, 1.5, 2]) for (const d of [-1, 0, 1]) { const j = Math.round(best.j + (i - f.m) * v) + d; const x = close[j]?.edges && placed(over(i), shape, close[j], { near: best, sizes: GROWS.map((k) => best.size * k).filter((k) => k <= 1 && k > 0.3), step: 2 }); if (x && x.alike > (e?.alike ?? 0)) e = x; } return e; });
      return ends.every((e) => e && e.alike > LOOKS) && Math.abs(Math.log(ends[1].size / ends[0].size)) > 0.05 ? ends.map(boxAt) : null;
    };
    let ends = null; const between = (i) => { const u = b - 1 > a ? (i - a) / (b - 1 - a) : 0; const [p, q] = ends; return p.map((v, k) => v * (1 - u) + q[k] * u); };
    const mine = made.frames.slice(a, b).map((p) => plain(p, made.w, made.h, box)); const x = mine.map((p) => edgesOf(p, W, H)); const speeds = (b - a) / FPS < SHORT_S ? [1] : SPEEDS; let line = null; let theirs = null;
    const timed = (S, n, of) => {
      const l = lineIn(S, x.length, n, clip, speeds); if (!l || l.looks - l.off >= STANDS) return l;
      const [p, q] = [movingIn(mine), movingIn(clip.frames.map((_, k) => of(0, k)))]; const M = new Float32Array(p.length * n); for (let i = 0; i < p.length; i++) for (let j = 0; j < n; j++) M[i * n + j] = dot(p[i], q[j]);
      const m = lineIn(M, p.length, n, clip, speeds); if (!m || m.looks <= STILL_MOVES) return l; const other = { ...m, looks: lineAt(S, x.length, n, m), off: l.off, at: l.at };
      return other.looks > l.looks - STANDS && movesOn(mine, of, n, other).alike > movesOn(mine, of, n, l).alike + 0.02 ? other : l;
    };
    for (const grown of [false, true]) {
      if (grown && (turn > 0 || line?.looks >= ONE_CROP || !(line?.looks >= GROWN_FROM) || !(ends = growing()))) break;
      const each = new Map(); const of = (i, k) => { const key = grown ? i * clip.frames.length + k : k; if (!each.has(key)) each.set(key, plain(clip.frames[k], clip.w, clip.h, grown ? between(a + i) : boxAt(best))); return each.get(key); };
      const n = clip.frames.length; const S = new Float32Array(x.length * n); const y = grown ? null : clip.frames.map((_, k) => edgesOf(of(0, k), W, H));
      for (let i = 0; i < x.length; i++) for (let j = 0; j < n; j++) { const e = grown ? edgesOf(of(i, j), W, H) : y[j]; S[i * n + j] = x[i] && e ? dot(x[i], e) : 0; }
      const l = grown ? lineIn(S, x.length, n, clip, speeds) : timed(S, n, of);
      if (l && l.looks > (line?.looks ?? -1) + 0.02) { line = l; theirs = of; }
    }
    // The crop was found on the points of a small picture. With the time known, it is set between them, and the time is told again.
    if (line && !ends) {
      const some = [...x.keys()].filter((i) => x[i] && i % Math.max(1, Math.floor(x.length / 8)) === 0); const at = (i) => Math.max(0, Math.min(clip.frames.length - 1, Math.round((line.start + (i / FPS) * line.speed) * FPS)));
      const fit = (q_) => { let t = 0; for (const i of some) { const e = edgesOf(plain(clip.frames[at(i)], clip.w, clip.h, q_), W, H); t += e ? dot(x[i], e) : 0; } return t / Math.max(1, some.length); };
      let bx = boxAt(best); const before_ = fit(bx); let best_ = before_; const inFrame = (q) => q[0] >= -0.01 && q[1] >= -0.01 && q[2] <= clip.w + 0.01 && q[3] <= clip.h + 0.01;
      for (const by of [1, 0.5, 0.25]) for (let again = true, turns = 0; again && turns < 4; turns++) {
        again = false; const [w_, h_] = [bx[2] - bx[0], bx[3] - bx[1]];
        for (const [dx, dy, g] of [[by, 0, 0], [-by, 0, 0], [0, by, 0], [0, -by, 0], [0, 0, by], [0, 0, -by]]) { const q = [bx[0] + dx - (g * w_) / h_ / 2, bx[1] + dy - g / 2, bx[2] + dx + (g * w_) / h_ / 2, bx[3] + dy + g / 2]; if (!inFrame(q)) continue; const v = fit(q); if (v > best_ + 0.001) { best_ = v; bx = q; again = true; } }
      }
      if (best_ > before_ + 0.003) {
        const kept = new Map(); const of = (_, k) => { if (!kept.has(k)) kept.set(k, plain(clip.frames[k], clip.w, clip.h, bx)); return kept.get(k); }; const n = clip.frames.length; const S = new Float32Array(x.length * n);
        for (let j = 0; j < n; j++) { const e = edgesOf(of(0, j), W, H); for (let i = 0; i < x.length; i++) S[i * n + j] = x[i] && e ? dot(x[i], e) : 0; }
        const l = timed(S, n, of); if (l && l.looks > line.looks) { line = l; theirs = of; }
      }
    }
    if (!line) continue; const moves = movesOn(mine, theirs, clip.frames.length, line);
    // A shot that comes in or goes out over another one is only as long as it is there alone.
    let [i0, i1] = [0, x.length]; const least = Math.min(0.5, line.looks * 0.6); while (i0 < i1 && !(line.at(i0) >= least)) i0++; while (i1 > i0 && !(line.at(i1 - 1) >= least)) i1--;
    if ((i1 - i0) / FPS < Math.min(SHORTEST_S, span * 0.5)) continue;
    seen.push({ clip: f.id, a: a + i0, b: b === to || i1 < x.length ? a + i1 : to, clip_s: line.clip_s, in_s: line.clip_s + (i0 / FPS) * line.speed, speed: line.speed, known: !!f.known, looks: line.looks, off: line.off, moves: moves.alike, level: moves.level, size: best.size });
    }
  }
  const worth = (s) => s.looks + (s.level >= MOVES_LEVEL ? s.moves : 0.3); seen.sort((p, q) => worth(q) - worth(p));
  const one = seen.find((s) => s.known && agrees(s)) ?? seen[0]; if (!one) return null;
  const rival = !one.known && seen.some((s) => s !== one && (s.clip !== one.clip || Math.abs(s.clip_s - one.clip_s) > RIVAL_S) && 1 - s.looks < RIVAL * (1 - one.looks) + 0.002 && 1 - s.moves < RIVAL * (1 - one.moves) + 0.005);
  const sure = agrees(one) && !rival && (one.known || (one.b - one.a) / FPS >= SHORT_S); const unsure = !sure && (one.looks >= STILL_LOOKS || agrees(one, 0.2));
  if (!sure && !unsure) return null;
  return { clip: one.clip, from_s: one.a / FPS, to_s: one.b / FPS, in_s: Math.max(0, one.in_s), out_s: one.in_s + ((one.b - one.a) / FPS) * one.speed, speed: one.speed, sure, by: 'picture', numbers: { looks: one.looks, off: one.off, moves: one.moves, level: one.level, size: one.size } };
}

// Two parts of what looked like one shot, of one clip and not one after the other in it, though near: at least one is at a wrong time.
const strays = (x, y) => !!x && !!y && x.clip === y.clip && Math.abs(y.in_s - x.out_s - (y.from_s - x.to_s) * x.speed) > 0.15 && Math.abs(y.in_s - x.out_s) < STRAY_S;

// Every shot of a made movie: [{ clip, from_s, to_s, in_s, out_s, speed, sure }], in its order. prints: its own, { t, print }.
// clips: { id, dims, times, prints, square } of each clip.
export async function findInPicture(made, prints, clips, thin) {
  const box = boxOf(made); const like = alikeIn(made); const goes = (g) => ({ clip: g.clip, at: (i) => g.in_s + (i / FPS - g.from_s) * g.speed });
  const near = (shots) => (shots.length ? likely(shots.map(([a, b]) => { const l = prints.filter((p) => p.t >= a / FPS - 0.01 && p.t < b / FPS); return (l.length ? l : prints.filter((p) => Math.abs(p.t - (a + b) / 2 / FPS) < 0.3)).map((p) => p.print); }), clips) : []);
  const shots = shotsIn(made, like).filter(([a, b]) => (b - a) / FPS >= SHORTEST_S / 2); const out = []; const first = near(shots);
  for (const [k, shot] of shots.entries()) out[k] = await findShot(made, box, shot, first[k], thin, out[k - 1]?.sure ? [goes(out[k - 1])] : []);
  for (let k = shots.length - 2; k >= 0; k--) if (!out[k]?.sure && out[k + 1]?.sure) { const g = await findShot(made, box, shots[k], [], thin, [goes(out[k + 1])]); if (g?.sure || !out[k]) out[k] = g; }
  // What was not found, or in part, may be more than one shot: each part is asked for by itself, and has to agree as well as a whole one.
  // One that a clip fits from end to end and that is unsure is no such shot: more than one place fits it, and a part of it would fit more.
  const lasts = ([a, b]) => (b - a) / FPS; const parted = async (shot, g, deep) => {
    const [a, b] = shot; const ways = g?.sure ? [[[a, Math.round(g.from_s * FPS)], [Math.round(g.to_s * FPS), b]].filter((x) => lasts(x) >= PARTED_S)].filter((x) => x.length) : lasts(shot) >= 2 * PARTED_S && !(g && g.to_s - g.from_s > lasts(shot) * WHOLE) ? partings(like, shot).map((i) => [[a, i], [i, b]]) : [];
    if (!ways.length || deep > 2) return g ? [g] : []; const which = near(ways.flat()); let best = null; let n = 0;
    for (const way of ways) { const got = []; for (const part of way) got.push(await findShot(made, box, part, which[n++], thin)); if (!g?.sure && strays(...got)) for (const x of got) x.sure = false; const sure = got.reduce((s, x) => s + (x?.sure ? x.to_s - x.from_s : 0), 0); if (sure > (best?.sure ?? 0)) best = { way, got, sure }; if (got.every((x) => x?.sure)) break; }
    if (!best) return g ? [g] : []; const all = g?.sure ? [g] : []; for (const [k, part] of best.way.entries()) all.push(...await parted(part, best.got[k], deep + 1)); return all.sort((x, y) => x.from_s - y.from_s);
  };
  const told = []; for (const [k, shot] of shots.entries()) told.push(...await parted(shot, out[k], 0));
  const joined = [];
  for (const g of told) {
    const was = joined.at(-1);
    if (was && was.clip === g.clip && was.sure === g.sure && g.from_s - was.to_s < 0.1 && Math.abs(g.in_s - was.out_s) < 0.15) { was.to_s = g.to_s; was.out_s = g.out_s; was.speed = Math.round((1000 * (was.out_s - was.in_s)) / (was.to_s - was.from_s)) / 1000; } else joined.push(g);
  }
  return joined;
}
