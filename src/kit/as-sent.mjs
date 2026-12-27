// Whether a finished file shows and sounds as the cut that was sent: every picture and all of the sound of the two beside
// each other, whatever their size and their codec. Where they differ it says from when to when and in what: the picture
// stands so many dots higher, is so much larger, comes a picture late, has another light or other colours, or another
// thing in one corner; one of the sounds is missing, is so much softer, comes so many thousandths late.
//
// How. Both are made small (LONG dots on the longer side) and read side by side, so a film of any length needs the memory of
// a few pictures. A stretch is a shot, or a piece of one that is no longer than PIECE_S. Over a stretch the difference of the
// two pictures is put down to what can be wrong with one: how much of it goes away when the one is moved, made larger, made
// lighter, or taken a picture earlier says what is wrong. What is left when nothing is wrong is what the two encoders lost,
// which the limits below allow for. They were measured on made-up films of many kinds (dark, grainy, fast, foggy, faded,
// with titles, upright) of which a third was kept aside; test/as-sent.test.mjs holds the main ones.
import fs from 'node:fs';
import path from 'node:path';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { ffmpeg, inputOf, jobSignalNow, run } from '../media.mjs';
import { heardIn, layPart, soundOf } from './render-part.mjs';

const LONG = 320;
const PIECE_S = 1.5;
// How many pictures before and after are looked at for the one that fits.
const LAGS = 5;
// So many pairs of a stretch are kept to look at closely, where it is not as it was: closer together at its beginning, so
// that a short one has some too.
const KEPT = 6;
const TILE = 20;
const HZ = 8000;
const BLOCK_S = 0.25;

export const LIMITS = {
  // Dots of the small picture (LONG): how far an edge may be off, across or down. A picture is made and placed on even dots, in
  // the cut and in the file each by its own size: of shots placed by chance one in 300 lies over 0.65 off by that alone, and one
  // in 5,000 over 0.8. So under five dots of 1920 nobody can say.
  dots: 0.8,
  // Of all that differs, how much has to go away when the picture is moved or made larger.
  explained: 0.15,
  // How much less another picture near it may differ than the one that belongs there, of 1, and by how much at least in one
  // place (a square of TILE), each laid as near as the sizes may round.
  late: 0.75,
  lateBy: 0.5,
  // Light and colour, in steps of 255, over a whole stretch.
  light: 2,
  colour: 2.5,
  // How alike two pictures are at least that are the same one, whatever their light, of 1.
  like: 0.85,
  // One place of the picture (a square of TILE), over a stretch, and in a single picture.
  place: 14,
  picture: 9,
  // What is left between two sounds, in dB under the louder of them there and right beside it, and how loud it has to be at
  // all (dB under full). A coder loses the most in what is soft, up to 19 dB under it. A BLOCK_S by itself has to be more off.
  // One sound of the mix that is softer than this under the others is found by its row (soundWrong).
  sound: -16,
  once: -12,
  heard: -62,
  // How much louder or softer one sound of the mix may be, and how late, in dB and thousandths of a second.
  level: 1,
  ms: 4,
};
// Against the copy for a phone, which is all that is left of a cut whose movie is gone: it has lost more of its own.
const PHONE = { ...LIMITS, like: 0.8, place: 18, picture: 14, sound: -12, once: -9 };

const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

export async function lookAt(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file]);
  const streams = JSON.parse(stdout || '{}').streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video') ?? null;
  const [n, d] = String(v?.avg_frame_rate ?? '').split('/').map(Number);
  return {
    width: v?.width ?? 0, height: v?.height ?? 0, fps: n > 0 && d > 0 ? n / d : null,
    wide: ['arib-std-b67', 'smpte2084'].includes(v?.color_transfer), sound: streams.some((s) => s.codec_type === 'audio'),
  };
}

// What ffmpeg writes, in pieces of `size` bytes: next() gives the next one, null at the end. It is held up while more than
// a few of them wait, until signal ends it.
function piecesOf(args, size, signal) {
  let parts = [];
  let have = 0;
  let over = false;
  let fault = null;
  let wake = null;
  let on = null;
  ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...args, 'pipe:1'], {
    signal,
    onData(d) { if (signal.aborted) return null; parts.push(d); have += d.length; wake?.(); return have > Math.max(4 * size, 1 << 20) ? new Promise((go) => { on = go; }) : null; },
  }).catch((e) => { fault = e; }).then(() => { over = true; wake?.(); });
  // What is held up then goes to its end, so that its file is closed.
  signal.addEventListener('abort', () => on?.(), { once: true });
  return async () => {
    while (have < size && !over) { await new Promise((go) => { wake = go; }); wake = null; }
    if (fault) throw fault;
    if (have < size) return null;
    const all = parts.length === 1 ? parts[0] : Buffer.concat(parts);
    have -= size;
    parts = have ? [all.subarray(size)] : [];
    if (on && have <= 2 * size) { const go = on; on = null; go(); }
    return all.subarray(0, size);
  };
}

const apart = (a, b, n) => { let s = 0; for (let i = 0; i < n; i++) { const d = a[i] - b[i]; s += d < 0 ? -d : d; } return s / n; };

// ---------- what can be wrong with a picture ----------

// The six things a difference of light may come from, for every fourth dot, in turn along the rows, so that each row and each
// column has its share (an edge that lies across would else be seen twice as far off, or not at all): all of it lighter, more contrast, moved across,
// moved down, wider, higher. Adds what belongs to them to m (their products, 21) and v (each with the difference, 6), and
// gives the sum of the squares of the difference, how many dots it was, and what likeOf takes.
function weigh(a, b, W, H, m, v) {
  let [dd, n, sa, saa] = [0, 0, 0, 0];
  let [sb, sbb, sab] = [0, 0, 0];
  const [cx, cy] = [(W - 1) / 2, (H - 1) / 2];
  const r = [0, 0, 0, 0, 0, 0];
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1 + [0, 2, 1, 3][y & 3]; x < W - 1; x += 4) {
      const i = y * W + x;
      const d = b[i] - a[i];
      const gx = (a[i + 1] - a[i - 1] + b[i + 1] - b[i - 1]) / 4;
      const gy = (a[i + W] - a[i - W] + b[i + W] - b[i - W]) / 4;
      r[0] = 1; r[1] = (a[i] + b[i]) / 256 - 1; r[2] = -gx; r[3] = -gy; r[4] = (-gx * (x - cx)) / 100; r[5] = (-gy * (y - cy)) / 100;
      let k = 0;
      for (let p = 0; p < 6; p++) { const rp = r[p]; v[p] += rp * d; for (let q = p; q < 6; q++) m[k++] += rp * r[q]; }
      dd += d * d;
      sa += a[i]; sb += b[i]; saa += a[i] * a[i]; sbb += b[i] * b[i]; sab += a[i] * b[i];
      n++;
    }
  }
  return [dd, n, [n, sa, sb, saa, sbb, sab]];
}

// Where something is seen in a few pairs, as { x: [first, last], y }, from the middle of the picture: a clip that does not fill
// the frame has bars beside it, and how far it is moved or larger can only be told where it is.
function shownIn(pairs, W, H) {
  const flat = (at, step, n) => pairs.every(({ a, b }) => [a, b].every((p) => { let [lo, hi] = [255, 0]; for (let i = 0, k = at; i < n; i++, k += step) { if (p[k] < lo) lo = p[k]; if (p[k] > hi) hi = p[k]; } return hi - lo <= 8; }));
  const ends = (n, isFlat) => { let [from, to] = [0, n - 1]; while (from < n && isFlat(from)) from++; if (from === n) return [-(n - 1) / 2, (n - 1) / 2]; while (isFlat(to)) to--; return [Math.max(0, from - 1) - (n - 1) / 2, Math.min(n - 1, to + 1) - (n - 1) / 2]; };
  return pairs.length ? { x: ends(W, (x) => flat(x, W, H)), y: ends(H, (y) => flat(y * W, 1, W)) } : { x: [-(W - 1) / 2, (W - 1) / 2], y: [-(H - 1) / 2, (H - 1) / 2] };
}
// The most that anything seen in a picture is moved by, in dots, where it lies as { tx, ty, kx, ky } says.
const reach = ({ tx, ty, kx, ky }, { x, y }) => Math.max(...x.map((d) => Math.abs(tx + (kx - 1) * d)), ...y.map((d) => Math.abs(ty + (ky - 1) * d)));

// How alike two pictures are, whatever their light: 1 the same, 0 nothing in common; 1 where there is hardly anything in them.
const likeOf = ([n, sa, sb, saa, sbb, sab]) => { const [va, vb] = [saa - (sa * sa) / n, sbb - (sb * sb) / n]; return va < n && vb < n ? 1 : (sab - (sa * sb) / n) / Math.sqrt(Math.max(va, n * 0.1) * Math.max(vb, n * 0.1)); };

// The numbers that explain most of a difference, of those in `use`; little is taken from what hardly shows (a wall has no
// edges to tell a move by). Gives them and what is left of the squares.
function solve(m, v, dd, n, use, W, H) {
  const at = (p, q) => { const [i, j] = p < q ? [p, q] : [q, p]; return m[i * 6 - (i * (i - 1)) / 2 + j - i]; };
  const little = [n * 1e-4, n * 2e-3, n * 0.02, n * 0.02, (n * 0.02 * (W / 200) ** 2) / 3, (n * 0.02 * (H / 200) ** 2) / 3];
  const A = use.map((p, i) => [...use.map((q, j) => at(p, q) + (i === j ? little[p] : 0)), v[p]]);
  const k = use.length;
  for (let i = 0; i < k; i++) {
    let best = i;
    for (let j = i + 1; j < k; j++) if (Math.abs(A[j][i]) > Math.abs(A[best][i])) best = j;
    [A[i], A[best]] = [A[best], A[i]];
    if (Math.abs(A[i][i]) < 1e-9) continue;
    for (let j = 0; j < k; j++) if (j !== i) { const f = A[j][i] / A[i][i]; if (f) for (let c = i; c <= k; c++) A[j][c] -= f * A[i][c]; }
  }
  const x = [0, 0, 0, 0, 0, 0];
  use.forEach((p, i) => { x[p] = Math.abs(A[i][i]) < 1e-9 ? 0 : A[i][k] / A[i][i]; });
  let left = dd;
  for (const p of use) left -= 2 * x[p] * v[p];
  for (const p of use) for (const q of use) left += x[p] * x[q] * at(p, q);
  return { x, left: Math.max(0, left) };
}

// A picture made smaller by n each way.
function shrink(a, W, H, n) {
  const [w, h] = [Math.floor(W / n), Math.floor(H / n)];
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) s += a[(y * n + j) * W + x * n + i]; out[y * w + x] = s / (n * n); }
  return { a: out, w, h };
}

// The picture as it is when it is moved by (tx, ty) dots and made kx and ky times as large about its middle; NaN where
// nothing of it is.
function moved({ a, w, h }, { tx, ty, kx, ky }) {
  const out = new Float32Array(w * h);
  const [cx, cy] = [(w - 1) / 2, (h - 1) / 2];
  for (let y = 0; y < h; y++) {
    const sy = (y - ty - cy) / ky + cy;
    const y0 = Math.floor(sy);
    for (let x = 0; x < w; x++) {
      const sx = (x - tx - cx) / kx + cx;
      const x0 = Math.floor(sx);
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) { out[y * w + x] = NaN; continue; }
      const [fx, fy] = [sx - x0, sy - y0];
      const i = y0 * w + x0;
      out[y * w + x] = (a[i] * (1 - fx) + a[i + 1] * fx) * (1 - fy) + (a[i + w] * (1 - fx) + a[i + w + 1] * fx) * fy;
    }
  }
  return out;
}

const spreadOf = (a) => { const m = mean(a); return a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length; };

// How alike two pictures are where both show something, whatever their light: 1 the same, 0 nothing in common; null where
// one of them is all of one grey or too little of it is left.
function alike(a, b) {
  let [n, sa, sb, aa, bb, ab] = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < a.length; i++) { const [p, q] = [a[i], b[i]]; if (Number.isNaN(p) || Number.isNaN(q)) continue; n++; sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q; }
  if (n < a.length * 0.4) return null;
  const [va, vb] = [aa - (sa * sa) / n, bb - (sb * sb) / n];
  return va < n * 0.5 || vb < n * 0.5 ? null : (ab - (sa * sb) / n) / Math.sqrt(va * vb);
}

// The same, ever nearer: what is left when the one is moved as `at` says is weighed again.
function nearer(pairs, at, W, H) {
  let best = at;
  for (let i = 0; i < 6; i++) {
    const m = new Float64Array(21);
    const v = new Float64Array(6);
    let [dd, dots] = [0, 0];
    for (const p of pairs) {
      const a = moved({ a: p.a, w: W, h: H }, best);
      for (let k = 0; k < a.length; k++) if (Number.isNaN(a[k])) a[k] = p.b[k];
      const [x, y] = weigh(a, p.b, W, H, m, v); dd += x; dots += y;
    }
    const { x } = solve(m, v, dd, dots, [0, 1, 2, 3, 4, 5], W, H);
    best = { tx: best.tx + x[2], ty: best.ty + x[3], kx: best.kx * (1 + x[4] / 100), ky: best.ky * (1 + x[5] / 100) };
    if (Math.abs(x[2]) + Math.abs(x[3]) + Math.abs(x[4]) + Math.abs(x[5]) < 0.02) break;
  }
  const fits = pairs.map((p) => alike(moved({ a: p.a, w: W, h: H }, best), p.b)).filter((x) => x !== null);
  return { ...best, fit: fits.length ? mean(fits) : -1 };
}

// What is left between the two of each pair when the one is laid over the other, by no more than `dots`: { mean, worst } of the
// squares of the picture. Both are softened first, since a picture that is moved by half a dot is softer too.
function restOf(pairs, { W, H, tw, th, dots, box }) {
  if (!pairs.length) return null;
  const list = pairs.map((p) => ({ a: soft(p.a, W, H), b: soft(p.b, W, H) }));
  let at = nearer(list, { tx: 0, ty: 0, kx: 1, ky: 1 }, W, H);
  const far = reach(at, box);
  if (far > dots) { const k = dots / far; at = { tx: at.tx * k, ty: at.ty * k, kx: 1 + (at.kx - 1) * k, ky: 1 + (at.ky - 1) * k }; }
  const [sum, n] = [new Float64Array(tw * th), new Float64Array(tw * th)];
  for (const p of list) {
    const a = moved({ a: p.a, w: W, h: H }, at);
    let light = 0; let c = 0;
    for (let i = 0; i < a.length; i++) if (!Number.isNaN(a[i])) { light += p.b[i] - a[i]; c++; }
    light /= c || 1;
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const i = y * W + x; if (Number.isNaN(a[i])) continue; const k = Math.floor(y / TILE) * tw + Math.floor(x / TILE); sum[k] += Math.abs(p.b[i] - a[i] - light); n[k]++; }
  }
  const each = [...sum].map((v, k) => (n[k] ? v / n[k] : 0));
  return { mean: mean(each), worst: Math.max(...each), each, far };
}
function soft(a, W, H) {
  const out = Float32Array.from(a.subarray(0, W * H));
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; out[i] = (4 * a[i] + 2 * (a[i - 1] + a[i + 1] + a[i - W] + a[i + W]) + a[i - W - 1] + a[i - W + 1] + a[i + W - 1] + a[i + W + 1]) / 16; }
  return out;
}

// Where the picture of the cut (a) lies in the file's (b), of several pairs of one stretch: looked for in the small first and
// then ever finer. { tx, ty, kx, ky, fit } in dots of the pictures given, fit: how alike they are then. In the small many
// places look alike, and more so where a picture has one thing in it again and again: the best few are followed.
function find(pairs, W, H) {
  const score = (list, at) => { const all = list.map((p) => alike(moved(p.a, at), p.b.a)).filter((x) => x !== null); return all.length ? mean(all) : -1; };
  const at = (n) => pairs.map((p) => ({ a: shrink(p.a, W, H, n), b: shrink(p.b, W, H, n) }));
  const small = at(10).slice(0, 2);
  const all = [];
  for (const k of [1, 1.05, 0.95, 1.1, 0.9, 1.16, 0.86, 1.24, 0.8]) for (let ty = -5; ty <= 5; ty++) for (let tx = -7; tx <= 7; tx++) { const t = { tx: tx * 10, ty: ty * 10, kx: k, ky: k }; all.push({ ...t, fit: score(small, t) }); }
  all.sort((x, y) => y.fit - x.fit);
  let some = all.slice(0, 12);
  // Each time nearer to what it is, and fewer of them.
  for (const [n, keep] of [[5, 5], [2, 2]]) {
    const list = at(n).map((p) => ({ a: p.a.a, b: p.b.a, w: p.a.w, h: p.a.h }));
    some = some.map((x) => { const y = nearer(list, { ...x, tx: x.tx / n, ty: x.ty / n }, list[0].w, list[0].h); return { ...y, tx: y.tx * n, ty: y.ty * n }; }).sort((x, y) => y.fit - x.fit);
    some = some.filter((x, k) => !some.slice(0, k).some((y) => Math.hypot(x.tx - y.tx, x.ty - y.ty) < n / 2 && Math.abs(x.kx - y.kx) < 0.01)).slice(0, keep);
  }
  return some.map((x) => nearer(pairs, x, W, H)).sort((x, y) => y.fit - x.fit)[0];
}

const WHERE = [['at the top left', 'at the top', 'at the top right'], ['at the left', 'in the middle', 'at the right'], ['at the bottom left', 'at the bottom', 'at the bottom right']];

// The light of the one as it would be in the other, where the two are not lit in one way (a wide file and an ordinary one):
// each grey of the one is what stands there in the other on the whole.
const sums = new Float64Array(256);
const times = new Uint32Array(256);
function relit(a, b, n) {
  sums.fill(0); times.fill(0);
  for (let i = 0; i < n; i++) { sums[a[i]] += b[i]; times[a[i]]++; }
  const to = new Uint8Array(256);
  for (let i = 0; i < 256; i++) to[i] = times[i] ? Math.round(sums[i] / times[i]) : i;
  const out = Buffer.from(a);
  for (let i = 0; i < n; i++) out[i] = to[a[i]];
  return out;
}

// The pictures of both, side by side: { segs, ... }, segs: each stretch with its numbers, and what is wrong with it where
// something is. clock: a copy for a phone has the time of the film in its corner, which is no fault of the other. starts: the
// pictures the shots begin at, where the lists are known. One of the two may be a stretch of a movie: { file, from_s, frames }.
export async function pictures(cut, file, how) {
  // Where one of the two cannot be read, the other is ended too: held up with nobody to read it, it would never end by itself.
  const stop = new AbortController();
  const signal = AbortSignal.any([how.signal ?? jobSignalNow(), stop.signal].filter(Boolean));
  try { return await sideBySide(cut, file, { ...how, signal }); } finally { stop.abort(); }
}
async function sideBySide(cut, file, { W, H, fps, colours, clock, starts = new Set(), limits = LIMITS, signal, seen }) {
  const bytes = (W * H * 3) / 2;
  const n = W * H;
  // Of an ordinary clip the numbers in a wide file are the same, under another name (render-part.mjs looksAs): turned into those
  // of an ordinary file first, a strong red would be lighter than in the cut, and a green darker.
  const read = (f) => piecesOf([...(f.from_s > 0 ? ['-ss', f.from_s.toFixed(6)] : []), ...inputOf(f.file ?? f), ...(f.frames ? ['-frames:v', String(f.frames)] : []), '-map', '0:v:0', '-vf', `${colours ? '' : 'setparams=colorspace=bt709,'}scale=${W}:${H}:flags=area:out_range=tv:out_color_matrix=bt709,format=yuv420p`, '-fps_mode', 'passthrough', '-f', 'rawvideo'], bytes, signal);
  const [nextA, nextB] = [read(cut), read(file)];
  const [tw, th] = [Math.ceil(W / TILE), Math.ceil(H / TILE)];
  const tileOf = new Uint16Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) tileOf[y * W + x] = Math.floor(y / TILE) * tw + Math.floor(x / TILE);
  const inTile = new Float64Array(tw * th);
  for (const t of tileOf) inTile[t]++;
  const [cw, ch] = [W >> 1, H >> 1];
  const ring = [];
  let [countA, countB] = [0, 0];
  let last = null;
  const [clockW, clockH] = clock ? [Math.round(W * 0.42), Math.round(H * 0.12)] : [0, 0];
  const take = async () => {
    let [a, b] = await Promise.all([nextA(), nextB()]);
    if (a) countA++;
    if (b) countB++;
    if (!a || !b) return null;
    if (!colours) { a = relit(a, b, n); a.fill(128, n); b = Buffer.from(b); b.fill(128, n); }
    if (clockW) { b = Buffer.from(b); for (let y = 0; y < clockH; y++) b.set(a.subarray(y * W, y * W + clockW), y * W); for (const at of [n, n + cw * ch]) for (let y = 0; y < clockH >> 1; y++) b.set(a.subarray(at + y * cw, at + y * cw + (clockW >> 1)), at + y * cw); }
    const own = last ? apart(a, last, n) : 0;
    last = a;
    return { a, b, own };
  };
  for (let i = 0; i <= LAGS; i++) { const p = await take(); if (!p) break; ring.push(p); }
  let first = 0; // the number of ring[0]
  const segs = [];
  let [sum, worst, worstAt] = [0, 0, 0];
  const before = [];
  let seg = null;
  const fresh = (from) => ({ from, frames: [], kept: [] });
  const end = (to) => { if (!seg?.frames.length) return; const facts = factsOf({ ...seg, to }, { W, H, inTile, box: shownIn(seg.kept, W, H) }); seen?.(facts); segs.push({ ...facts, ...judge(facts, seg.kept, { W, H, tw, th, fps, colours, limits, seen }) }); };
  for (let t = 0; t - first < ring.length; t++) {
    const { a, b } = ring[t - first];
    const { own } = ring[t - first];
    // A cut: the picture is far more another one than those around it are from each other. Three of them are looked at on
    // each side, since a slow clip shows each of its pictures twice.
    const after = ring.slice(t - first + 1, t - first + 4).map((p) => p.own);
    const [was, comes] = [before, after].map((l) => (l.length ? Math.max(...l) : Infinity));
    const cutHere = own > 6 && own > 2.5 * Math.min(was, comes);
    if (!seg || cutHere || starts.has(t) || t - seg.from >= PIECE_S * fps) { end(t); seg = fresh(t); }
    if (t) before.push(own);
    if (before.length > 3) before.shift();
    const [place, tileU, tileV] = [new Float32Array(tw * th), new Float32Array(tw * th), new Float32Array(tw * th)];
    let d0 = 0;
    for (let i = 0; i < n; i++) { const d = b[i] - a[i]; const m = d < 0 ? -d : d; place[tileOf[i]] += m; d0 += m; }
    let most = 0;
    for (let k = 0; k < place.length; k++) { place[k] /= inTile[k]; if (place[k] > most) most = place[k]; }
    for (let y = 0, i = n; y < ch; y++) for (let x = 0; x < cw; x++, i++) { const k = tileOf[2 * y * W + 2 * x]; tileU[k] += b[i] - a[i]; tileV[k] += b[i + cw * ch] - a[i + cw * ch]; }
    d0 /= n;
    const m = new Float64Array(21);
    const v = new Float64Array(6);
    const [dd, dots, both] = weigh(a, b, W, H, m, v);
    // How far it is from the picture before it in the file, and from the one after it.
    const early = t > first ? apart(a, ring[t - first - 1].b, n) : Infinity;
    const late = ring[t - first + 1] ? apart(a, ring[t - first + 1].b, n) : Infinity;
    seg.frames.push({ t, d: d0, most, early, late, m, v, dd, dots, both, own, place, tileU, tileV });
    // A few pairs to look at closely, each with the pictures of the file around it.
    if (seg.kept.length < KEPT && t - seg.from >= PIECE_S * fps * ((seg.kept.length + 0.5) / KEPT) ** 1.5) seg.kept.push({ t, a, b, near: ring.map((p, i) => ({ by: first + i - t, b: p.b })) });
    sum += d0;
    if (d0 > worst) { worst = d0; worstAt = t; }
    const p = await take();
    if (p) ring.push(p);
    if (t - first >= LAGS) { ring.shift(); first++; }
  }
  const compared = Math.min(countA, countB);
  end(compared);
  // What one of them has more is counted too.
  if (countA !== countB) { for (;;) { const [a, b] = await Promise.all([nextA(), nextB()]); if (a) countA++; if (b) countB++; if (!a && !b) break; } }
  return { segs, countA, countB, compared, mean: compared ? sum / compared : 0, worst, worstAt };
}

// What one stretch of the pictures shows, in numbers: how much of the difference is of which kind.
function factsOf(seg, { W, H, inTile, box }) {
  const { frames } = seg;
  const usual = median(frames.map((f) => f.d));
  // Single pictures that are far more off than the rest are looked at by themselves, and those that the one beside them fits.
  const odd = frames.filter((f) => f.d > Math.max(2.5, 2.5 * usual + 1) || (f.d > Math.max(2.5, 2 * usual) && Math.min(f.early, f.late) < 0.5 * f.d));
  const rest = odd.length > frames.length * 0.5 ? frames : frames.filter((f) => !odd.includes(f));
  const m = new Float64Array(21);
  const v = new Float64Array(6);
  let [dd, dots] = [0, 0];
  for (const f of rest) { for (let i = 0; i < 21; i++) m[i] += f.m[i]; for (let i = 0; i < 6; i++) v[i] += f.v[i]; dd += f.dd; dots += f.dots; }
  const only = solve(m, v, dd, dots, [0, 1], W, H);
  const full = solve(m, v, dd, dots, [0, 1, 2, 3, 4, 5], W, H);
  const [tx, ty, kx, ky] = [full.x[2], full.x[3], full.x[4] / 100, full.x[5] / 100];
  // Its first and its last picture have another shot beside them.
  const inside = rest.filter((f) => f.t > seg.from && f.t < seg.to - 1 && Number.isFinite(f.early) && Number.isFinite(f.late));
  const lag = (k) => (inside.length ? mean(inside.map((f) => f[k])) : Infinity);
  const both = [0, 0, 0, 0, 0, 0];
  for (const f of rest) f.both.forEach((x, i) => { both[i] += x; });
  // Every square by itself, over the stretch.
  const over = (k) => [...inTile].map((_, i) => rest.reduce((n, f) => n + f[k][i], 0) / rest.length);
  const places = over('place');
  const [u, w] = [over('tileU'), over('tileV')];
  const chroma = u.map((x, k) => Math.hypot((4 * x) / inTile[k], (4 * w[k]) / inTile[k]));
  return {
    from: seg.from, to: seg.to, usual, d0: lag('d'), early: lag('early'), late: lag('late'), tx, ty, kx, ky, box,
    off: reach({ tx, ty, kx: 1 + kx, ky: 1 + ky }, box),
    explained: only.left > 0 ? 1 - full.left / only.left : 0,
    like: likeOf(both), light: v[0] / dots, contrast: only.x[1], tone: Math.sqrt(Math.max(0, dd - only.left) / dots), left: Math.sqrt(full.left / dots),
    places, place: Math.max(...places), typical: median(places), colour: mean(chroma), colourMost: Math.max(...chroma),
    odd: odd.map((f) => ({ t: f.t, d: f.d, early: f.early, late: f.late })), most: Math.max(...frames.map((f) => f.most)), own: mean(frames.map((f) => f.own)),
  };
}

const round = (x, n = 0) => { const k = 10 ** n; return Math.round(x * k) / k || 0; };

// What is wrong with a stretch, by its numbers: { wrong: [{ what, from, to, ... }] }, in pictures of the film and dots of the
// small picture. In the order in which one thing hides another: a picture late or early, moved or larger, lit or coloured in
// another way, one place of it, and at last another picture altogether.
export function judge(x, kept, { W, H, tw, th, fps, colours, limits = LIMITS, seen }) {
  const wrong = [];
  const add = (what, more = {}, from = x.from, to = x.to) => wrong.push({ what, from, to, ...more });
  // Single pictures: a cut that stands one picture off shows the shot beside it there.
  const runs = [];
  for (const o of x.odd) { const last = runs.at(-1); if (last && o.t === last.to) { last.to++; last.all.push(o); } else runs.push({ from: o.t, to: o.t + 1, all: [o] }); }
  if (x.odd.length <= x.to - x.from - 2 || x.to - x.from <= 2) {
    for (const { from, to, all } of runs) {
      const by = all.every((o) => Math.min(o.early, o.late) < 0.5 * o.d) ? (all[0].early < all[0].late ? -1 : 1) : 0;
      add(by ? 'cut' : 'picture', by ? { late: by } : {}, from, to);
    }
  }
  const pairs = kept.length > 3 ? kept.filter((_, i) => i % 2) : kept;
  const alikeAll = (list) => { const all = list.map(([a, b]) => alike(a, b)).filter((f) => f !== null); return all.length ? mean(all) : null; };
  const same = alikeAll(pairs.map((p) => [p.a, p.b])) ?? 1;
  const isOff = x.off > limits.dots && x.explained > limits.explained;
  const isLit = colours && (Math.abs(x.light) > limits.light || x.tone > limits.light);
  const isTinted = colours && x.colour > limits.colour;
  // Of a sharp picture much differs in one place, or all over it, when it lies no further off than the sizes may round: what
  // goes away when the one is laid so over the other is no fault. These say how much of it stays, of 1.
  const staysThere = () => { const [was, is] = [0, limits.dots].map((dots) => restOf(pairs, { W, H, tw, th, dots, box: x.box })?.worst ?? 1); return is / (was || 1); };
  const stays = x.off > limits.dots ? 1 : Math.sqrt(1 - Math.min(1, Math.max(0, x.explained)));
  const isAt = x.place > limits.place && x.place > 3 * x.typical + 2 && x.place * staysThere() > limits.place;
  // The grain of a wall or of a dark night is all that is in it, and each encoder keeps another part of that: what is seen
  // of such a picture is what is left of it when it is made small.
  const isGrain = () => pairs.length > 0 && pairs.every(({ a, b }) => {
    const [p, q] = [a, b].map((y) => shrink(y, W, H, 5).a);
    const flat = [p, q].filter((y) => spreadOf(y) < 0.5).length;
    return flat === 2 || (!flat && alike(p, q) >= limits.like);
  });
  const isOther = x.like < limits.like && !isGrain();
  // Where it lies in the other: a little off, or far off, looked for all over the picture where it is not found close by.
  let found = null;
  const lies = () => {
    if (found || !pairs.length) return found;
    const near = nearer(pairs, { tx: x.tx, ty: x.ty, kx: 1 + x.kx, ky: 1 + x.ky }, W, H);
    // From close by it can end in a place that only looks right, so one that is moved by more is looked for as well.
    const far = near.fit > 0.998 ? near : find(pairs, W, H);
    found = far.fit > near.fit + 0.001 ? far : near;
    return found;
  };
  const farOf = (f) => reach(f, x.box);
  const place = (f) => ({ tx: f.tx, ty: f.ty, kx: f.kx, ky: f.ky });
  // A picture late or early: one that stands beside it in the file fits better, each laid as near as the sizes may round. In
  // a slow pan with nothing else in it a picture is no more than that, and nobody can say. fits: one that does, but by less
  // than says it by itself.
  let fits = null;
  if (x.own > 0.3 && Math.min(x.early, x.late) < 1.1 * x.d0) {
    const near = new Map();
    for (const p of kept) for (const q of p.near) { if (!near.has(q.by)) near.set(q.by, []); near.get(q.by).push({ a: p.a, b: q.b, by: apart(p.a, q.b, W * H) }); }
    // Beside a cut one of them can have another shot there: the worst of three or more is not asked.
    const most = (d) => { const l = [...d].sort((p, q) => p.by - q.by); return l.length > 2 ? l.slice(0, -1) : l; };
    const all = [...near].filter(([by, d]) => by && d.length >= Math.max(1, kept.length - 1)).map(([by, d]) => [by, mean(most(d).map((p) => p.by))]).sort((p, q) => p[1] - q[1]).map(([by]) => by);
    // Those next to it and the two that look best: of those that are as good as each other the nearest.
    const rest = (by) => restOf(most(near.get(by) ?? []), { W, H, tw, th, dots: limits.dots, box: x.box });
    const each = [...new Set([...all.filter((by) => Math.abs(by) === 1), ...all.slice(0, 2)])].map((by) => ({ by, ...rest(by) }));
    const least = Math.min(...each.map((e) => e.mean));
    const then = each.filter((e) => e.mean <= 1.1 * least).sort((p, q) => Math.abs(p.by) - Math.abs(q.by) || p.mean - q.mean)[0];
    const now = rest(0);
    // Of one with another light the light has to go away with it, or it is the light that is wrong.
    const asLit = (by) => mean(most(near.get(by) ?? []).map((p) => p.by));
    if (now && then && !(isLit && asLit(then.by) > limits.late * asLit(0))) {
      seen?.({ of: 'late', from: x.from, by: then.by, now, then, each: each.map((e) => [e.by, round(e.mean, 2)]) });
      if (kept.length > 1 && then.mean < limits.late * now.mean && Math.max(...now.each.map((v, k) => v - then.each[k])) > limits.lateBy) {
        // One that is moved can be nearer to another picture of the pan too: what brings it nearest is what is wrong.
        const f = lies();
        seen?.({ of: 'lies', from: x.from, f, like: alikeAll(most(near.get(then.by)).map((p) => [p.a, p.b])), same });
        if (!(farOf(f) > limits.dots && f.fit > (alikeAll(most(near.get(then.by)).map((p) => [p.a, p.b])) ?? 1) + 0.003)) { add('late', { late: then.by }); return { wrong }; }
      }
      if (then.mean < now.mean) fits = then.by;
    }
  }
  // Something in it is not where it was, though little differs: a pattern that is there again and again.
  if (pairs.length && same < 0.99 && !(isOff || isOther || isAt)) {
    const f = lies();
    seen?.({ of: 'pattern', from: x.from, f, same });
    if (f.fit > 0.95 && f.fit > same + 0.6 * (1 - same) && farOf(f) > limits.dots) { add('moved', place(f)); return { wrong, fits }; }
  }
  if (pairs.length && (isOff || isOther || isAt)) {
    const f = lies();
    if (f.fit > 0.9 && f.fit > same + 0.2 * (1 - same) && farOf(f) > limits.dots) { add('moved', place(f)); return { wrong, fits }; }
    // One place that is off by itself is no more than an edge, where most of it goes away with the move.
    if (isOff && !isOther && (!isAt || x.explained > 0.4)) { add('moved', { tx: x.tx, ty: x.ty, kx: 1 + x.kx, ky: 1 + x.ky }); return { wrong, fits }; }
  }
  if (isOther) { add('other'); return { wrong, fits }; }
  // Another light is all over the picture; a title is in one place of it, and makes the whole a little lighter as well.
  const isPlace = isAt && x.tone ** 2 < 0.4 * (x.tone ** 2 + x.left ** 2);
  if (isLit && !isPlace) add('light', { light: x.light, contrast: x.contrast, tone: x.tone, tinted: isTinted });
  else if (isTinted && !isPlace) add('colour', { by: x.colour });
  if (isAt && !wrong.length) { const k = x.places.indexOf(x.place); add('place', { x: (k % tw + 0.5) / tw, y: (Math.floor(k / tw) + 0.5) / th }); }
  if (!wrong.length && x.usual * stays > limits.picture) add('other');
  return { wrong, fits };
}

// ---------- the sound ----------

const db = (x) => (x > 1e-14 ? 10 * Math.log10(x) : -140);
const LAG_S = 0.08;
// How far one sound is looked for where it is not found within LAG_S: one that was moved in the list goes by more.
const FAR_S = 3;
const LONG_S = 4;

// All of a sound, 8000 a second, as whole numbers: two bytes each, so an hour of it is 58 MB for each side.
async function heardOf(args, sides, signal) {
  const parts = [];
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...args, '-ac', String(sides), '-ar', String(HZ), '-f', 's16le', 'pipe:1'], { signal, onData: (d) => { parts.push(d); } });
  const all = Buffer.concat(parts);
  return new Int16Array(all.buffer, all.byteOffset, all.length >> 1);
}
const monoOf = (args, signal) => heardOf(args, 1, signal);
// Its two sides as they are, and the two together.
async function sidesOf(file, signal) {
  const both = await heardOf([...inputOf(file), '-map', '0:a:0', '-vn'], 2, signal);
  const mid = new Int16Array(both.length >> 1);
  for (let i = 0; i < mid.length; i++) mid[i] = (both[2 * i] + both[2 * i + 1]) >> 1;
  return { both, mid };
}

// How far b is behind a, in samples, of those within LAG_S: the one at which they are most alike, and how much that is, of 1.
function lagOf(a, b, from, to, most = Math.round(LAG_S * HZ)) {
  let [best, at] = [-Infinity, 0];
  let aa = 0;
  for (let i = from; i < to; i++) aa += a[i] * a[i];
  const all = new Float64Array(2 * most + 1);
  for (let k = -most; k <= most; k++) {
    let [ab, bb] = [0, 0];
    for (let i = Math.max(from, -k); i < to && i + k < b.length; i += 2) { const y = b[i + k]; ab += a[i] * y; bb += y * y; }
    const is = ab / Math.sqrt((aa / 2) * bb + 1);
    all[k + most] = is;
    if (is > best) { best = is; at = k; }
  }
  return { by: at, like: best, still: all[most] };
}

// Where in b the piece of x from `from` to `to` is, when it is not near the place where it was (start): looked for over
// FAR_S to each side in every fourth sample, and then nearer. As lagOf gives it; null where the cut (a) has the same sound
// at that place too, which is then another row of it and not this one moved.
function farOf(x, a, b, start, from, to) {
  const n = 4;
  const small = (s, at, long) => { const out = new Float64Array(Math.floor(long / n)); for (let i = 0; i < out.length; i++) { let v = 0; for (let j = 0; j < n; j++) v += s[at + i * n + j] ?? 0; out[i] = v / n; } return out; };
  const far = FAR_S * HZ;
  const [p, q] = [small(x, from, to - from), small(b, start + from - far, to - from + 2 * far)];
  let [pp, qq] = [0, 0];
  for (let i = 0; i < p.length; i++) { pp += p[i] * p[i]; qq += q[i] * q[i]; }
  let [best, at] = [-Infinity, 0];
  for (let k = 0; k + p.length <= q.length; k++) {
    let ab = 0;
    for (let i = 0; i < p.length; i++) ab += p[i] * q[i + k];
    const is = ab / Math.sqrt(pp * qq + 1);
    if (is > best) { best = is; at = k; }
    qq += (q[k + p.length] ?? 0) ** 2 - q[k] ** 2;
  }
  const by = at * n - far;
  const [was, is] = [a, b].map((s) => lagOf(x.subarray(from, to), Int16Array.from({ length: to - from + n }, (_, i) => s[start + from + by + i] ?? 0), 0, to - from, n));
  return was.like > 0.5 * is.like ? null : { by: by + is.by, like: is.like };
}

// One row of the mix against the two: how much of it is in each, and how late. x: the row alone, as the mix has it.
function rowIn(x, a, b, start) {
  const out = [];
  const step = LONG_S * HZ;
  for (let from = 0; from < x.length; from += step) {
    const to = Math.min(x.length, from + step);
    if (to - from < 0.4 * HZ && from) break;
    let [xx, ax, rx, rr, aa] = [0, 0, 0, 0, 0];
    for (let i = from; i < to; i++) { const [p, q, s] = [x[i], a[start + i] ?? 0, b[start + i] ?? 0]; xx += p * p; ax += q * p; rx += (s - q) * p; rr += (s - q) * (s - q); aa += q * q; }
    out.push({ from, to, xx, ax, rx, rr, aa });
  }
  return out;
}

export async function sounds(cut, file, { rows = [], limits = LIMITS, signal, seen } = {}) {
  const [A, B] = await Promise.all([cut, file].map((f) => sidesOf(f, signal)));
  const [a, b] = [A.mid, B.mid];
  const n = Math.min(a.length, b.length);
  const size = Math.round(BLOCK_S * HZ);
  const full = 32768 ** 2;
  const blocks = [];
  for (let from = 0; from + size / 2 < n; from += size) {
    const to = Math.min(n, from + size);
    let [aa, bb, ab] = [0, 0, 0];
    const sides = [0, 0, 0, 0]; // left and right in the cut, left and right in the file
    for (let i = 2 * from; i < 2 * to; i++) { const [p, q] = [A.both[i], B.both[i]]; aa += p * p; bb += q * q; ab += p * q; sides[i & 1] += p * p; sides[2 + (i & 1)] += q * q; }
    const of = 2 * (to - from) * full;
    blocks.push({ from, to, a: db(aa / of), b: db(bb / of), r: db((aa + bb - 2 * ab) / of), aa, bb, ab, sides });
  }
  // Where what is left between the two is more than the two encoders lose.
  const loud = (x) => Math.max(x.a, x.b);
  const beside = (i) => Math.max(...blocks.slice(Math.max(0, i - 1), i + 2).map(loud));
  const isOff = (i, by) => i >= 0 && i < blocks.length && blocks[i].r > limits.heard && blocks[i].r > beside(i) + by;
  const off = blocks.map((x, i) => isOff(i, limits.sound) && (isOff(i, limits.once) || isOff(i - 1, limits.sound) || isOff(i + 1, limits.sound)));
  const runs = [];
  off.forEach((is, i) => { if (!is) return; const last = runs.at(-1); if (last && i - last.to <= 2) { last.to = i + 1; last.n++; } else runs.push({ i, to: i + 1, n: 1 }); });
  // All of it: late by one length, or by one step of loudness.
  const sum = (k, i = 0, to = blocks.length) => blocks.slice(i, to).reduce((s, x) => s + x[k], 0);
  const told = [];
  for (const run of runs) {
    const [from, to] = [blocks[run.i].from, blocks[run.to - 1].to];
    const [aa, bb, ab] = ['aa', 'bb', 'ab'].map((k) => sum(k, run.i, run.to));
    const like = ab / Math.sqrt(aa * bb + 1);
    const gain = 10 * Math.log10((bb + 1) / (aa + 1));
    const mid = Math.round((from + to) / 2);
    const lag = lagOf(a, b, Math.max(from, mid - 4 * HZ), Math.min(to, mid + 4 * HZ));
    const x = { from: from / HZ, to: to / HZ, blocks: run.n, like, gain, late: (lag.by / HZ) * 1000, fits: lag.like, still: lag.still, r: db((aa + bb - 2 * ab) / (2 * (to - from)) / full), a: db(aa / (2 * (to - from)) / full), b: db(bb / (2 * (to - from)) / full) };
    seen?.({ of: 'sound', ...x });
    const [al, ar, bl, br] = [0, 1, 2, 3].map((k) => blocks.slice(run.i, run.to).reduce((s, y) => s + y.sides[k], 0));
    const gone = bl < 0.02 * al && br > 0.5 * ar ? 'left' : br < 0.02 * ar && bl > 0.5 * al ? 'right' : null;
    if (gone) told.push({ what: 'side', side: gone, ...x });
    else if (Math.abs(x.late) >= 1 && x.fits > 0.9 && x.fits > x.still + 0.02) told.push({ what: 'late', ...x });
    else if (Math.abs(gain) > 0.5 && like > 0.95 && (aa + bb - 2 * ab) > 0 && (bb - (ab * ab) / (aa + 1)) < 0.2 * (aa + bb - 2 * ab)) told.push({ what: 'level', ...x });
    else told.push({ what: 'sound', ...x });
  }
  const lates = told.some((x) => x.what === 'late');
  // One sound of it: which row of the lists is less, more or later in the file than in the cut. Told of the row, wherever it is.
  const found = [];
  if (rows.length) {
    const usual = [];
    const each = [];
    for (const row of rows) {
      let x;
      try { x = await monoOf(row.args, signal); } catch { continue; }
      const start = Math.round(row.at_s * HZ);
      const parts = rowIn(x, a, b, start).filter((w) => db(w.xx / ((w.to - w.from) * full)) > LIMITS.heard);
      if (!parts.length) continue;
      for (const w of parts) if (w.ax > 0) usual.push(w.ax / w.xx);
      each.push({ row, x, start, parts });
    }
    // How loud a row is in the mix against itself alone: the one gain over the whole film.
    const g = median(usual) || 1;
    for (const { row, x, start, parts } of each) {
      const s = parts.reduce((o, w) => { for (const k of ['xx', 'ax', 'rx', 'rr', 'aa']) o[k] += w[k]; return o; }, { xx: 0, ax: 0, rx: 0, rr: 0, aa: 0 });
      const part = s.rx / s.xx / g;
      // Of what is left between the two, how much this row explains, and how loud it is under all of the mix there.
      const explains = (s.rx * s.rx) / (s.xx * s.rr + 1);
      const under = db(((s.xx * g * g) + 1) / (s.aa + 1));
      const f = { row: row.row, part, explains, under, x: db(s.xx / parts.reduce((o, w) => o + w.to - w.from, 0) / full) };
      // knows: how late it is in the file is known. lost: it is heard in the cut, and nowhere near there in the file.
      let [late, knows, lost] = [0, false, false];
      if (explains > 0.02 || lates) {
        const w = [...parts].sort((p, q) => q.xx - p.xx)[0];
        const from = Math.max(0, w.from); const to = Math.min(x.length, w.to);
        const [la, near] = [a, b].map((s_) => lagOf(x, s_.subarray(start, start + x.length), from, to));
        // Something is most alike at one place or another; it is there only where it is about as alike as in the cut.
        const clear = la.like > 0.12;
        const far = clear && explains >= 0.25 && near.like < 0.9 * la.like ? farOf(x, a, b, start, from, to) : null;
        const lb = far && far.like > near.like ? far : near;
        f.lagA = la; f.lagB = lb;
        if (clear && lb.like > 0.12 && lb.like > 0.6 * la.like) { late = ((lb.by - la.by) / HZ) * 1000; knows = true; }
        lost = clear && !knows;
      }
      seen?.({ of: 'row', ...f, late });
      found.push({ ...f, late, knows, lost, at: { from: row.at_s, to: row.at_s + x.length / HZ }, name: row });
    }
  }
  return { n: n / HZ, long: [a.length / HZ, b.length / HZ], blocks, told, found, worst: blocks.length ? Math.max(...blocks.filter((x) => loud(x) > LIMITS.heard).map((x) => x.r - loud(x)), -140) : -140 };
}

// ---------- in words ----------

const clock = (s) => { const t = Math.round(s * 10) / 10; const m = Math.floor(t / 60); const rest = t - m * 60; return `${m}:${rest < 10 ? '0' : ''}${Number.isInteger(rest) ? rest : rest.toFixed(1)}`; };
const pictures_ = (n) => `${n} picture${n === 1 ? '' : 's'}`;
const WAYS = (n, a, b) => `${Math.abs(n)} dot${Math.abs(n) === 1 ? '' : 's'} ${n > 0 ? a : b}`;

const litSays = (w) => (Math.abs(w.light) > LIMITS.light ? `is ${w.light > 0 ? 'lighter' : 'darker'} by ${round(Math.abs(w.light))} of 255${Math.abs(w.contrast) > 4 ? `, with ${w.contrast > 0 ? 'more' : 'less'} contrast` : ''}` : `has ${w.contrast > 0 ? 'more' : 'less'} contrast`);
export function pictureSays(w, { scale, frames }) {
  // No further than LAGS was looked, so the last of them may be more.
  if (w.what === 'late') return `comes ${Math.abs(w.late) < LAGS ? pictures_(Math.abs(w.late)) : `${LAGS} pictures or more`} ${w.late > 0 ? 'late' : 'early'}`;
  if (w.what === 'cut') return `the cut comes ${pictures_(w.to - w.from)} ${w.late > 0 ? 'late' : 'early'}`;
  if (w.what === 'picture') return `${pictures_(w.to - w.from)} ${w.to - w.from === 1 ? 'is another one' : 'are other ones'}`;
  if (w.what === 'moved') {
    const [x, y] = [Math.round(w.tx * scale), Math.round(w.ty * scale)];
    const k = round((((w.kx - 1) + (w.ky - 1)) / 2) * 100, 1);
    const stands = [y ? WAYS(y, 'lower', 'higher') : null, x ? WAYS(x, 'to the right', 'to the left') : null].filter(Boolean).join(' and ');
    return [stands ? `stands ${stands}` : null, Math.abs(k) >= 0.2 ? `is ${Math.abs(k)}% ${k > 0 ? 'larger' : 'smaller'}` : null].filter(Boolean).join(', ') || 'stands a little otherwise';
  }
  if (w.what === 'light') return `${litSays(w)}${w.tinted ? ', and has other colours' : ''}`;
  if (w.what === 'colour') return 'has other colours';
  if (w.what === 'place') return `shows something else ${WHERE[Math.min(2, Math.floor(w.y * 3))][Math.min(2, Math.floor(w.x * 3))]}: a title or a piece that is not in it, or is another`;
  return frames ? 'is another picture altogether' : 'is another picture';
}
// Two stretches after each other that are wrong in one way are told as one.
const alikeWrong = (p, q) => p.what === q.what && q.from <= p.to && (p.late ?? 0) === (q.late ?? 0) && ['tx', 'ty'].every((k) => Math.abs((p[k] ?? 0) - (q[k] ?? 0)) < 0.6) && ['kx', 'ky'].every((k) => Math.abs((p[k] ?? 0) - (q[k] ?? 0)) < 0.006) && Math.sign(p.light ?? 0) === Math.sign(q.light ?? 0) && (p.what !== 'place' || Math.hypot(p.x - q.x, p.y - q.y) < 0.35);

// Whether `file` shows and sounds as `cut` does: { ok, differs: [{ of, at_s, to_s, what, says, ... }], video, audio, line }.
// phone: the cut is the copy for a phone, with a clock in its corner. rows: the sounds the lists have, each { row, note, at_s,
// args }, args: what ffmpeg reads and does to give one by itself. shots: [{ row, from_s, to_s }]. name: what the cut is called.
export async function asSent({ cut, file, phone = false, rows = [], shots = [], name = null, signal, seen } = {}) {
  const [a, b] = await Promise.all([lookAt(cut), lookAt(file)]);
  if (!a.width || !b.width) throw new Error(`${a.width ? file : cut} has no pictures in it.`);
  const fps = b.fps ?? a.fps ?? 25;
  const limits = phone ? PHONE : LIMITS;
  const differs = [];
  const tell = (of, w, says, more = {}) => differs.push({ of, what: w.what, at_s: round(w.from, 3), to_s: round(w.to, 3), says, ...more });
  // Both as large as the one shape fits in; a file of another shape is another picture, and is told as that.
  const shape = a.width / a.height;
  const [W, H] = shape >= 1 ? [LONG, even(LONG / shape)] : [even(LONG * shape), LONG];
  const other = Math.abs(b.width / b.height / shape - 1) > 0.02;
  if (other) tell('picture', { what: 'shape', from: 0, to: 0 }, `it is ${b.width} by ${b.height}, and the cut is ${a.width} by ${a.height}: another shape`);
  const v = await pictures(cut, file, { W, H, fps, colours: a.wide === b.wide, clock: phone, starts: new Set(shots.map((x) => Math.round(x.from_s * fps))), limits, signal, seen });
  const wrong = [];
  // A stretch of a shot that is late is late too, where that fits it better, and not another picture of its own.
  const lateOf = (s) => s?.wrong.find((w) => w.what === 'late')?.late;
  for (const [i, s] of v.segs.entries()) if (s.fits && [lateOf(v.segs[i - 1]), lateOf(v.segs[i + 1])].includes(s.fits)) s.wrong = [{ what: 'late', from: s.from, to: s.to, late: s.fits }];
  for (const w of v.segs.flatMap((s) => s.wrong)) { const last = wrong.findLast((x) => x.what === w.what); if (last && alikeWrong(last, w)) last.to = w.to; else wrong.push({ ...w }); }
  // A shot that comes a picture late has its cut late too: told once.
  for (let i = wrong.length - 1; i >= 0; i--) if (wrong[i].what === 'cut' && wrong.some((w) => w.what === 'late' && Math.sign(w.late) === Math.sign(wrong[i].late) && w.from <= wrong[i].to && w.to >= wrong[i].from)) wrong.splice(i, 1);
  // The shot it is in, or the first and the last of those it goes over.
  const shotAt = (from, to) => { const over = shots.filter((x) => Math.min(x.to_s, to) - Math.max(x.from_s, from) > Math.min(0.2, (to - from) / 2)); return over.length > 1 ? `${over[0].row} to ${over.at(-1).row}` : over[0]?.row ?? null; };
  for (const w of wrong) {
    const row = shotAt(w.from / fps, w.to / fps);
    tell('picture', { ...w, from: w.from / fps, to: w.to / fps }, pictureSays(w, { scale: b.width / W, frames: v.compared }), { ...(row ? { row } : {}), pictures: [w.from, w.to] });
  }
  if (v.countA !== v.countB) tell('picture', { what: 'length', from: v.compared / fps, to: Math.max(v.countA, v.countB) / fps }, `it has ${pictures_(Math.abs(v.countA - v.countB))} ${v.countB > v.countA ? 'more' : 'fewer'} than the cut (${v.countB} and ${v.countA})`);

  let heard = null;
  if (a.sound !== b.sound) tell('sound', { what: 'none', from: 0, to: v.compared / fps }, a.sound ? 'it has no sound' : 'it has a sound, and the cut has none');
  else if (a.sound) {
    heard = await sounds(cut, file, { rows, limits, signal, seen });
    for (const w of soundWrong(heard)) tell('sound', w, w.says, w.row ? { row: w.row } : {});
  }
  differs.sort((x, y) => x.at_s - y.at_s);
  const at = (d) => (d.to_s - d.at_s >= 0.95 * (v.compared / fps) ? 'All of it' : `${clock(d.at_s)}${d.to_s - d.at_s >= 0.2 ? ` to ${clock(d.to_s)}` : ''}`);
  const line = differs.length
    ? `${differs.length === 1 ? 'One thing is' : `${differs.length} things are`} not as in ${name ?? 'the cut'}. ${differs.slice(0, 6).map((d) => `${at(d)}${d.row ? ` (${d.row})` : ''}: ${d.of === 'picture' && !['cut', 'picture', 'length', 'shape'].includes(d.what) ? 'the picture ' : ''}${d.says}`).join('. ')}${differs.length > 6 ? `. And ${differs.length - 6} more` : ''}`
    : `all ${v.compared} pictures${heard ? ' and the sound' : ''} are as in ${name ?? 'the cut'}${a.wide !== b.wide ? ', but for their colours: one of the two is HLG and the other is not' : ''}`;
  return {
    ok: !differs.length,
    differs,
    video: { preview_frames: v.countA, export_frames: v.countB, compared_frames: v.compared, frame_count_match: v.countA === v.countB, mean_diff: round(v.mean, 3), worst_diff: round(v.worst, 3), worst_at_s: round(v.worstAt / fps, 3), colours_compared: a.wide === b.wide },
    audio: heard ? { compared_s: round(heard.n, 3), worst_left_db: round(heard.worst, 1), rows_heard: heard.found.length } : null,
    line,
  };
}

const lateSays = (ms) => `${Math.abs(ms) < 999.5 ? `${round(Math.abs(ms))} thousandths of a second` : `${round(Math.abs(ms) / 1000, 1)} s`} ${ms > 0 ? 'late' : 'early'}`;

// What is wrong with the sound, told of the row that is where that can be known.
export function soundWrong(heard) {
  const out = [];
  if (Math.abs(heard.long[0] - heard.long[1]) > 0.12) { const [x, y] = heard.long; out.push({ what: 'length', from: Math.min(x, y), to: Math.max(x, y), says: `the sound ends ${round(Math.abs(x - y), 2)} s ${y < x ? 'sooner' : 'later'} than in the cut` }); }
  let rows = [];
  const stepOf = (f) => (1 + f.part > 0.03 ? 20 * Math.log10(1 + f.part) : -Infinity);
  for (const f of heard.found) {
    if (f.explains < 0.25 || f.under < -30) continue;
    const step = stepOf(f);
    const named = f.name.note ? `${f.row} (${f.name.note})` : f.row;
    if (Math.abs(f.late) >= LIMITS.ms) rows.push({ what: 'late', row: f.row, ...f.at, says: `${named} comes ${lateSays(f.late)}` });
    // Of a sound that is gone what is left between the two is that sound; of one that has another in its place, that one too.
    else if (f.lost && f.explains < 0.8) rows.push({ what: 'missing', row: f.row, ...f.at, says: `${named} is not heard there: another sound is, or another piece of it` });
    else if (1 + f.part < 0.12) rows.push({ what: 'missing', row: f.row, ...f.at, says: `${named} is not heard` });
    else if (Math.abs(step) >= LIMITS.level) rows.push({ what: 'level', row: f.row, ...f.at, says: `${named} is ${round(Math.abs(step), 1)} dB ${step < 0 ? 'softer' : 'louder'}` });
  }
  // All of it is late, or softer, where each sound that is heard there is so by as much. Where one is and another is not, it is
  // told of that one, however loud it is.
  const meets = (p, q) => p.from < q.to && p.to > q.from;
  const all = heard.told.filter((x) => {
    if (x.what === 'sound') return false;
    if (x.what === 'side') return true;
    const there = heard.found.filter((f) => f.under > -20 && meets(f.at, x) && (x.what !== 'late' || f.knows));
    x.each = there.length > 0 && there.every((f) => (x.what === 'late' ? Math.abs(f.late - x.late) < 2 : Math.abs(stepOf(f) - x.gain) < 1));
    // Where one sound is heard alone for a while, all that is heard there is as it is; it is told of that sound.
    if (x.each && rows.some((r) => r.what === x.what && meets(r, x) && r.to - r.from > 1.25 * (x.to - x.from) + 0.5)) x.each = false;
    return x.each || !rows.some((r) => meets(r, x));
  });
  // Where one side is silent, each sound is softer for that alone.
  rows = rows.filter((r) => !all.some((x) => meets(r, x) && (x.what === 'side' ? r.what === 'level' : x.each && x.what === r.what)));
  for (const x of all) out.push({ what: x.what, from: x.from, to: x.to, says: x.what === 'side' ? `nothing is heard on the ${x.side}` : x.what === 'late' ? `all of the sound comes ${lateSays(x.late)}` : `all of the sound is ${round(Math.abs(x.gain), 1)} dB ${x.gain < 0 ? 'softer' : 'louder'}` });
  out.push(...rows);
  for (const x of heard.told.filter((t) => t.what === 'sound')) if (!rows.some((r) => r.from < x.to && r.to > x.from)) out.push({ what: 'sound', from: x.from, to: x.to, says: 'something else is heard than in the cut' });
  return out;
}

// The rows of a film's lists as asSent takes them, { rows, shots }: what is heard, and when each shot is. parts: its lists in
// order, each { name, table }; root: the folder of the film; pieces: those of PIECES.tsv; dirs: where a file is looked for beside
// the list, as the lists of a sent cut lie in another folder than they were written in. gone: the rows whose file is not there.
export async function rowsOfLists(parts, { root, pieces = [], fps, dirs = [] }) {
  const [rows, shots, gone] = [[], [], []];
  const known = new Map();
  const hasSound = (file) => { if (!known.has(file)) known.set(file, lookAt(file).then((x) => x.sound, () => false)); return known.get(file); };
  let start = 0;
  for (const { name, table } of parts) {
    const laid = layPart(parseEditTableTsv(fs.readFileSync(table, 'utf8'), { part: name, fps }).rows, { table, root, pieces, dirs });
    const called = (row) => (parts.length > 1 ? `${name} ${row.row}` : row.row);
    for (const [r, file] of [...laid.shots.filter((s) => s.row).map((s) => [s.row, s.src]), ...laid.sndRows.map((r) => [r, laid.mediaOf(r)])]) if (!file) gone.push(`${called(r)} (${r.file})`);
    for (const s of laid.shots) if (s.row) shots.push({ row: called(s.row), from_s: (start + s.from) / fps, to_s: (start + s.to) / fps });
    for (const job of await heardIn(laid, fps, hasSound)) {
      const { input, chain } = soundOf(job, fps);
      rows.push({ row: called(job.row), note: job.row.kind === 'pic' ? 'its own sound' : job.row.note || path.basename(job.file), at_s: (start + job.rec_in) / fps, args: [...input, '-vn', '-af', chain.join(',')] });
    }
    start += laid.maxFrame;
  }
  return { rows, shots, gone };
}
