// What was put on a clip before it came here: words (subtitles, a title, a watermark), a logo that stays in a corner, bars
// around the picture, or the picture as a window in a blurred copy of itself. Read off pairs of grey frames taken all over
// the clip (clip-marks-read.mjs), with the words Apple's reader found in the first of each pair.
//
//   planMarks(shots, { frames, rate })          which frames to look at: [{ a, b, shot }], a and b a few frames apart
//   marksReader({ w, h, samples, lines, at }).take(k, A, B), .end()   { looked, pictures, text, logos } and the words apart
//
// Words that were put on stay where they are while the picture under them moves, stand on through a cut, come and go in one
// place while all around them stays, or stand on a card. Words in the scene, on a sign or a shirt, move with it; those on a
// thing that goes with the camera (a phone in the hand, a watch, a car's panel) stay, but so does the thing around them, and
// they are seldom still. Where the picture does not move and nothing comes or goes, it cannot be told, and that is what is said.
// A camera wrote most clips, and nothing was put on those: where it is not sure, it is not told as put on.
//
// Nothing here says that a clip is bad: it says what is on it, where, and from when to when.
import { shotsOf } from './clip-cuts.mjs';

const MOST = 110; // pairs of a clip
const STEP_S = 0.5; const APART_S = 0.2;
const r4 = (x) => Math.round(x * 1e4) / 1e4; const r3 = (x) => Math.round(x * 1000) / 1000;
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };

export function planMarks(record, { frames, rate, duration }) {
  const fps = record?.rate || rate || 25; const total = record?.frames || frames || Math.round((duration || 0) * fps); if (!(total > 0)) return [];
  const shots = record ? shotsOf(record) : [{ from: 0, to: total }]; const apart = Math.max(2, Math.round(APART_S * fps)); const step = Math.max(STEP_S * fps, total / MOST); const out = [];
  shots.forEach((s, shot) => {
    const edge = s.to - s.from > 12 ? 2 : 0; const lo = s.from + edge; const hi = s.to - 1 - edge; if (hi < lo) return;
    const n = Math.max(1, Math.ceil((hi - lo) / step)); const gap = (hi - lo) / n; const d = Math.min(apart, Math.max(0, hi - lo));
    for (let k = 0; k < n; k++) { const a = Math.min(hi - d, Math.round(lo + (k + 0.5) * gap - d / 2)); out.push({ a: Math.max(lo, a), b: Math.max(lo, a) + d, shot }); }
    if (n > 2) { out[out.length - n].a = lo; out[out.length - n].b = lo + d; out[out.length - 1].a = hi - d; out[out.length - 1].b = hi; }
  });
  if (out.length <= MOST) return out;
  // Too many shots for one pair of each: the rest evenly.
  return Array.from({ length: MOST }, (_, i) => out[Math.floor((i * out.length) / MOST)]);
}

// ---------- how a patch moves from one frame to another ----------

const half = (img, w, h) => { const W = w >> 1; const H = h >> 1; const out = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * w + x) * 2; out[y * W + x] = (img[i] + img[i + 1] + img[i + w] + img[i + w + 1] + 2) >> 2; } return [out, W, H]; };
export function pyramid(img, w, h) { const a = half(img, w, h); const b = half(...a); return [[img, w, h], a, b]; }
// How alike b is to a over the patch when moved by dx, dy: 1 the same but for light, 0 nothing in common.
function alike([a, w, h], [b], x0, y0, pw, ph, dx, dy, jump) {
  let n = 0; let sa = 0; let sb = 0; let saa = 0; let sbb = 0; let sab = 0;
  const xa = Math.max(x0, -dx); const xb = Math.min(x0 + pw, w - dx, w); const ya = Math.max(y0, -dy); const yb = Math.min(y0 + ph, h - dy, h);
  if ((xb - xa) * (yb - ya) < pw * ph * 0.6) return -1;
  for (let y = ya; y < yb; y += jump) { const ra = y * w; const rb = (y + dy) * w + dx; for (let x = xa; x < xb; x += jump) { const p = a[ra + x]; const q = b[rb + x]; n++; sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q; } }
  const va = saa - (sa * sa) / n; const vb = sbb - (sb * sb) / n; if (va < n * 6 || vb < n * 6) return 0;
  return (sab - (sa * sb) / n) / Math.sqrt(va * vb);
}
// { dx, dy, k } of the patch from frame A to frame B (pyramids), to a part of a pixel; k how alike it is there.
export function moved(A, B, [x, y, pw, ph], reach) {
  const [x2, y2, w2, h2] = [x >> 2, y >> 2, Math.max(4, pw >> 2), Math.max(3, ph >> 2)]; const r = Math.ceil(reach / 4); let best = [-2, 0, 0];
  const jump2 = Math.max(1, Math.floor(Math.sqrt((w2 * h2) / 500)));
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const k = alike(A[2], B[2], x2, y2, w2, h2, dx, dy, jump2) - 0.0004 * Math.hypot(dx, dy); if (k > best[0]) best = [k, dx, dy]; }
  const finer = (level, scale, [px, py, qw, qh]) => { const [, cx, cy] = best; best = [-2, 0, 0]; const jump = Math.max(1, Math.floor(Math.sqrt((qw * qh) / 1500))); for (let dy = 2 * cy - 2; dy <= 2 * cy + 2; dy++) for (let dx = 2 * cx - 2; dx <= 2 * cx + 2; dx++) { const k = alike(A[level], B[level], px, py, qw, qh, dx, dy, jump); if (k > best[0]) best = [k, dx, dy]; } };
  finer(1, 2, [x >> 1, y >> 1, pw >> 1, ph >> 1]); finer(0, 1, [x, y, pw, ph]);
  const [k, dx, dy] = best; const jump = Math.max(1, Math.floor(Math.sqrt((pw * ph) / 1500))); const at = (p, q) => alike(A[0], B[0], x, y, pw, ph, dx + p, dy + q, jump);
  const part = (l, c, u) => { const d = l - 2 * c + u; return d < -1e-9 && l > -1 && u > -1 ? Math.max(-0.5, Math.min(0.5, (l - u) / (2 * d))) : 0; };
  return { dx: dx + part(at(-1, 0), k, at(1, 0)), dy: dy + part(at(0, -1), k, at(0, 1)), k };
}

// How the picture as a whole moves from A to B, told by blocks all over it: a move, a turn and a zoom. of(x, y) is how far a
// point goes; null where the blocks do not agree or show nothing.
const BLOCK = 0.075;
export function cameraBetween(A, B, w, h, keepOut, reach) {
  const side = Math.round(Math.max(w, h) * BLOCK) & ~3; const across = Math.max(3, Math.round(w / (side * 2.1))); const down = Math.max(3, Math.round(h / (side * 1.9))); const seen = [];
  for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
    const x = Math.round(((i + 0.5) / across) * (w - side)); const y = Math.round(((j + 0.5) / down) * (h - side));
    if (keepOut.some(([a, b, c, d]) => x < a + c && x + side > a && y < b + d && y + side > b)) continue;
    const m = moved(A, B, [x, y, side, side], reach); if (m.k > 0.75) seen.push({ x: x + side / 2, y: y + side / 2, dx: m.dx, dy: m.dy });
  }
  if (seen.length < 3) return null;
  let use = seen; let fit = null;
  for (let turn = 0; turn < 4; turn++) {
    // Least squares of dx = a + s x - r y, dy = b + r x + s y, around the middle of the blocks; a move alone when they are few.
    const n = use.length; const mx = use.reduce((s, p) => s + p.x, 0) / n; const my = use.reduce((s, p) => s + p.y, 0) / n;
    const dx = turn === 0 ? median(use.map((p) => p.dx)) : use.reduce((s, p) => s + p.dx, 0) / n; const dy = turn === 0 ? median(use.map((p) => p.dy)) : use.reduce((s, p) => s + p.dy, 0) / n;
    let q = 0; let zs = 0; let rs = 0; for (const p of use) { const x = p.x - mx; const y = p.y - my; q += x * x + y * y; zs += x * (p.dx - dx) + y * (p.dy - dy); rs += x * (p.dy - dy) - y * (p.dx - dx); }
    const z = n >= 5 && q > 0 ? zs / q : 0; const r = n >= 5 && q > 0 ? rs / q : 0;
    fit = { of: (x, y) => [dx + z * (x - mx) - r * (y - my), dy + r * (x - mx) + z * (y - my)], zoom: z };
    const off = seen.map((p) => { const [a, b] = fit.of(p.x, p.y); return Math.hypot(a - p.dx, b - p.dy); }); const limit = Math.max(turn < 2 ? 3 : 1, median(off) * 2.5);
    use = seen.filter((_, i) => off[i] <= limit); if (use.length < 3) return null;
  }
  // Somebody who walks through moves a part of the picture; a camera moves it from side to side, and leaves nothing behind.
  if (use.length < Math.max(3, seen.length * 0.45)) return null; const wide = (k) => Math.max(...use.map((p) => p[k])) - Math.min(...use.map((p) => p[k]));
  const goes = seen.filter((p) => Math.hypot(...fit.of(p.x, p.y)) > 1.2); const stood = goes.filter((p) => Math.hypot(p.dx, p.dy) < 0.5).length;
  return wide('x') >= w * 0.45 && wide('y') >= h * 0.3 && stood <= goes.length * 0.15 ? { ...fit, blocks: use.length } : null;
}

// ---------- bars, and a window in a blurred frame ----------

const LEAST_BAR = 0.012;
// The bars of one frame: how many rows and columns of one plain colour stand at each side, and how straight each ends.
function barsOf(img, w, h, masks) {
  const covered = (x, y) => masks.some(([a, b, c, d]) => x >= a && x < a + c && y >= b && y < b + d);
  const side = (count, len, at) => {
    const jump = Math.max(1, len >> 8); let level = null; let n = 0; let straight = 0;
    for (; n < count * 0.46; n++) {
      const row = []; for (let i = jump >> 1; i < len; i += jump) { const [x, y] = at(n, i); if (!covered(x, y)) row.push(img[y * w + x]); }
      if (row.length < 8) continue; row.sort((a, b) => a - b); const lo = row[Math.floor(row.length * 0.04)]; const hi = row[Math.floor(row.length * 0.96)]; const mid = row[row.length >> 1];
      if (level === null) level = mid;
      if (hi - lo > 9 || Math.abs(mid - level) > 6) { straight = row.filter((v) => Math.abs(v - level) > 9).length / row.length; break; }
    }
    // The row where a bar ends is often a mix of both: the next one says how straight it ends.
    if (n && n + 1 < count) { let off = 0; let all = 0; for (let i = jump >> 1; i < len; i += jump) { const [x, y] = at(n + 1, i); if (covered(x, y)) continue; all++; if (Math.abs(img[y * w + x] - level) > 9) off++; } straight = Math.max(straight, all ? off / all : 0); }
    return { n: n >= count * 0.46 - 1 ? null : n, straight, level };
  };
  return { top: side(h, w, (n, i) => [i, n]), bottom: side(h, w, (n, i) => [i, h - 1 - n]), left: side(w, h, (n, i) => [n, i]), right: side(w, h, (n, i) => [w - 1 - n, i]) };
}
// How light a row is where it is light, without the lightest tenth.
const lightOf = (levels, from, all) => { let n = 0; for (let i = 0; i < 16; i++) { n += levels[from + i]; if (n >= all * 0.9) return i * 16; } return 255; };
// Straight edges from side to side of the frame, sharp inside of them and blurred outside: for each column (or row) how much
// of its length is an edge, and how sharp the picture is there.
function seamsOf(img, w, h) {
  const of = (n) => ({ edge: new Float32Array(n), sharp: new Float32Array(n), levels: new Uint16Array(n * 16), light: new Float32Array(n) }); const across = of(w); const down = of(h); let nx = 0; let ny = 0;
  for (let y = 2; y < h - 2; y += 3) { nx++; for (let x = 1; x < w - 1; x++) { const i = y * w + x; const g = Math.abs(img[i + 1] - img[i - 1]); if (g > 9) across.edge[x]++; across.levels[x * 16 + (img[i] >> 4)]++; across.sharp[x] += Math.abs(2 * img[i] - img[i - 1] - img[i + 1]) + Math.abs(2 * img[i] - img[i - w] - img[i + w]); } }
  for (let x = 2; x < w - 2; x += 3) { ny++; for (let y = 1; y < h - 1; y++) { const i = y * w + x; const g = Math.abs(img[i + w] - img[i - w]); if (g > 9) down.edge[y]++; down.levels[y * 16 + (img[i] >> 4)]++; down.sharp[y] += Math.abs(2 * img[i] - img[i - 1] - img[i + 1]) + Math.abs(2 * img[i] - img[i - w] - img[i + w]); } }
  for (let x = 0; x < w; x++) { across.edge[x] /= nx; across.sharp[x] /= nx; across.light[x] = lightOf(across.levels, x * 16, nx); } for (let y = 0; y < h; y++) { down.edge[y] /= ny; down.sharp[y] /= ny; down.light[y] = lightOf(down.levels, y * 16, ny); }
  return { across, down };
}
const mean = (list, a, b) => { let s = 0; for (let i = a; i < b; i++) s += list[i]; return b > a ? s / (b - a) : 0; };
function windowIn(sum, frames, len) {
  let best = null;
  for (let a = Math.round(len * 0.06); a < len * 0.4; a++) {
    // The strongest edge near its mirror on the other side.
    let m = a; for (let k = len - 1 - a - Math.ceil(len * 0.012); k <= len - 1 - a + Math.ceil(len * 0.012); k++) if (sum.edge[k] > (sum.edge[m] ?? 0) || m === a) m = k;
    const e = Math.min(sum.edge[a], sum.edge[m]) / frames; if (e < 0.42 || (best && e <= best.e)) continue;
    const pad = Math.max(3, Math.round(len * 0.008)); const out = Math.max(mean(sum.sharp, 2, a - pad), mean(sum.sharp, m + pad, len - 2)) / frames; const inside = mean(sum.sharp, a + pad, m - pad) / frames;
    // Outside of it there is a picture too, only blurred: what stands before black is no window.
    const light = Math.max(mean(sum.light, 2, a - pad), mean(sum.light, m + pad, len - 2)) / frames;
    // What is blurred has hardly an edge anywhere; a photograph full of small things has them on both sides.
    const edges = Math.max(mean(sum.edge, 2, a - pad), mean(sum.edge, m + pad, len - 2)) / frames; const sure = e > 0.7;
    if (edges < 0.15 && inside > (sure ? 1.2 : 2.5) && out < inside * (sure ? 0.55 : 0.4) && light > 48) best = { a, b: m, e };
  }
  return best;
}

// ---------- the reader ----------

const plainWords = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
// How much two readings of words have in common, by pairs of letters.
function pairsInBoth(p, q) {
  const pairs = new Map(); for (let i = 1; i < p.length; i++) { const k = p.slice(i - 1, i + 1); pairs.set(k, (pairs.get(k) ?? 0) + 1); }
  let both = 0; for (let i = 1; i < q.length; i++) { const k = q.slice(i - 1, i + 1); const n = pairs.get(k); if (n) { both++; pairs.set(k, n - 1); } }
  return both;
}
export function sameWords(a, b) {
  const p = plainWords(a); const q = plainWords(b); if (!p.length || !q.length) return 0; if (p === q) return 1; if (p.length < 2 || q.length < 2) return 0;
  return (2 * pairsInBoth(p, q)) / (p.length + q.length - 2);
}
// How much of a piece of a line is in the line.
const partOf = (a, b) => { const p = plainWords(a); return p.length < 2 ? 0 : pairsInBoth(p, plainWords(b)) / (p.length - 1); };
const over = (a, b) => { const x = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]); const y = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]); return x > 0 && y > 0 ? (x * y) / (a[2] * a[3] + b[2] * b[3] - x * y) : 0; };
// How far a line lies from another place of the same line, in heights of it: by its middle up and down, and along by the end that
// moved less, since a line is not always read whole.
const offBy = (a, b, tall) => Math.max(Math.abs(a[1] + a[3] / 2 - b[1] - b[3] / 2), Math.min(Math.abs(a[0] - b[0]), Math.abs(a[0] + a[2] - b[0] - b[2]))) / tall;
// How much of a lies in b.
const within = (a, b) => { const x = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]); const y = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]); return x > 0 && y > 0 ? (x * y) / (a[2] * a[3]) : 0; };
const around = ([x, y, bw, bh], by, w, h) => { const p = Math.round(bh * by); const a = Math.max(0, x - p); const b = Math.max(0, y - p); return [a, b, Math.min(w, x + bw + p) - a, Math.min(h, y + bh + p) - b]; };
const union = (list) => { const a = Math.min(...list.map((b) => b[0])); const b = Math.min(...list.map((q) => q[1])); return [a, b, Math.max(...list.map((q) => q[0] + q[2])) - a, Math.max(...list.map((q) => q[1] + q[3])) - b]; };

// lines[k]: what was read in frame a of sample k: [{ words, sure, box: [x, y, w, h] of 0 to 1 }]. at(frame): its time.
export function marksReader({ w, h, samples, lines, at }) {
  const reach = Math.round(Math.max(w, h) * 0.05); const tracks = []; let last = null; let nearer = 1; const bars = new Map(); const logo = createLogo(w, h);
  // What it reads into gravel or leaves it is not sure of (0.3); of words that are there it is (0.5 or 1).
  const boxesAt = lines.map((list) => list.filter((l) => l.sure >= 0.4 && plainWords(l.words).length >= 2).map((l) => ({ ...l, px: [Math.round(l.box[0] * w), Math.round(l.box[1] * h), Math.max(8, Math.round(l.box[2] * w)), Math.max(6, Math.round(l.box[3] * h))] })));
  const vote = (t, kind, by) => { t.votes[kind] = (t.votes[kind] ?? 0) + by; };

  // What the words do between two frames, against what the picture does.
  function against(t, px, A, B, camera, alikeWords = false) {
    const stays = (by) => vote(t, onWhatMoves(px, A, B) ? 'stays' : 'stays with what is around it', by);
    const m = moved(A, B, around(px, 0.15, w, h), reach); if (m.k < 0.6) return; const go = Math.hypot(m.dx, m.dy); const u = Math.max(w, h) / 1280; if (go <= 0.4 && alikeWords && camera && Math.abs(camera.zoom) * px[2] < 1 && Math.hypot(...camera.of(px[0] + px[2] / 2, px[1] + px[3] / 2)) < 0.6 && overWhatPasses(px, A, B)) vote(t, 'over what passes', 0.7);
    if (camera) {
      const [cx, cy] = camera.of(px[0] + px[2] / 2, px[1] + px[3] / 2); const cam = Math.hypot(cx, cy); const apart = Math.hypot(m.dx - cx, m.dy - cy);
      // Over a picture full of small things the picture around thin letters can decide what is found again: where the camera
      // goes far, the letters alone say whether they are still there or went with it.
      if (cam >= 3 && (go <= 0.4 || apart <= Math.max(0.7, cam * 0.25))) {
        const here = alike(A[0], B[0], ...px, 0, 0, 1); const there = alike(A[0], B[0], ...px, Math.round(cx), Math.round(cy), 1);
        if (here - there >= 0.2) stays(Math.min(3, cam / 1.5)); else if (there - here >= 0.2) vote(t, 'with', Math.min(3, cam / 1.5)); return;
      }
      if (cam >= 1.2 && go <= 0.4 && apart >= 1) { stays(Math.min(3, cam / 1.5)); return; }
      if (cam >= 1.2 && apart <= Math.max(0.7, cam * 0.25)) { vote(t, 'with', Math.min(3, cam / 1.5)); return; }
      // In the middle of a zoom nothing moves; its size tells.
      if (go >= Math.max(1.5, 2 * u) && apart > 1.2) vote(t, 'own', 1);
    } else if (go >= Math.max(1.5, 2 * u)) vote(t, 'own', 1);
  }
  // Whether the picture goes on right around the words, so that they were laid on it. What stands on a thing has the thing
  // around it, and that stays as they do.
  function onWhatMoves(px, [[p]], [[q]]) {
    const [x0, y0, bw, bh] = around(px, 1, w, h); let n = 0; let c = 0;
    for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) { if (x >= px[0] - 2 && x < px[0] + px[2] + 2 && y >= px[1] - 2 && y < px[1] + px[3] + 2) continue; n++; if (Math.abs(p[y * w + x] - q[y * w + x]) > 10) c++; }
    return n >= 40 && c / n >= 0.06;
  }
  // How surely only the words changed between two frames in which all around them stayed.
  function cameAlone(px, P, Q, camera) {
    const [dx, dy] = camera ? camera.of(px[0] + px[2] / 2, px[1] + px[3] / 2).map(Math.round) : [0, 0]; if (Math.hypot(dx, dy) > reach * 0.5) return 0;
    // Told a piece of the line at a time, against what stands above and below it, so that somebody who walks past behind the
    // words spoils only the pieces they are at.
    const [p] = P[0]; const [q] = Q[0]; const n = Math.max(3, Math.round(px[2] / px[3])); let quiet = 0; let came = 0; let all = 0;
    const share = (x0, x1, y0, y1, by) => { let f = 0; let c = 0; for (let y = Math.max(0, y0, dy); y < Math.min(h, y1, h + dy); y++) for (let x = Math.max(0, x0, dx); x < Math.min(w, x1, w + dx); x++) { c++; if (Math.abs(q[y * w + x] - p[(y - dy) * w + x - dx]) > by) f++; } return c >= 12 ? f / c : null; };
    for (let i = 0; i < n; i++) {
      const a = Math.round(px[0] + (i / n) * px[2]); const b = Math.round(px[0] + ((i + 1) / n) * px[2]); const gap = Math.round(px[3] * 0.3); const tall = Math.max(4, Math.round(px[3] * 0.6));
      const ring = [share(a, b, px[1] - gap - tall, px[1] - gap, 12), share(a, b, px[1] + px[3] + gap, px[1] + px[3] + gap + tall, 12)].filter((v) => v !== null); if (!ring.length || Math.max(...ring) > 0.04) continue;
      quiet++; const f = share(a, b, px[1], px[1] + px[3], 26); all += f; if (f >= 0.05) came++;
    }
    // Where all of the place changed and not the strokes alone, it is a caption in a box, or something that came before the words.
    return quiet >= Math.max(2, n * 0.6) && came >= quiet * 0.8 ? (all > quiet * 0.6 ? 0.5 : 2) : 0;
  }
  // Whether the letters stayed as they were while what is seen between them changed: they stand over what passes. Light
  // that changes makes the same of all that was alike, and is no such thing.
  function overWhatPasses(px, [[p]], [[q]]) {
    const was = []; const is = []; for (let y = px[1]; y < px[1] + px[3]; y++) for (let x = px[0]; x < px[0] + px[2]; x++) { was.push(p[y * w + x]); is.push(q[y * w + x]); }
    const s = [...was].sort((a, b) => a - b); const hi = s[Math.floor(s.length * 0.92)]; const lo = s[Math.floor(s.length * 0.08)]; if (hi - lo <= 60) return false;
    const like = Array.from({ length: 16 }, () => []); was.forEach((v, i) => like[v >> 4].push(is[i])); const now = like.map(median); let rest = 0; let other = 0; const ends = [[0, 0], [0, 0]];
    was.forEach((v, i) => { const e = v >= hi ? ends[0] : v <= lo ? ends[1] : null; if (e) { e[0]++; if (Math.abs(is[i] - v) > 26) e[1]++; } else { rest++; if (Math.abs(is[i] - v) > 26 && Math.abs(is[i] - now[v >> 4]) > 26) other++; } });
    return other / rest >= 0.12 && ends.some(([n, c]) => c / n <= 0.03);
  }
  // Whether the words stand on a card: one colour without any grain, as only a program draws it, all over the frame but for words.
  function onCard(px, [img], masks) {
    const wide = around(px, 1.2, w, h); const list = []; const jump = Math.max(1, Math.round(Math.sqrt((wide[2] * wide[3]) / 3000)));
    for (let y = wide[1]; y < wide[1] + wide[3]; y += jump) for (let x = wide[0]; x < wide[0] + wide[2]; x += jump) if (!(x >= px[0] - 3 && x < px[0] + px[2] + 3 && y >= px[1] - 3 && y < px[1] + px[3] + 3)) list.push(img[y * w + x]);
    if (list.length < 60) return false; const m = median(list); if (list.filter((v) => Math.abs(v - m) <= 1).length / list.length < 0.95) return false;
    let n = 0; let c = 0; for (let y = 3; y < h; y += 7) for (let x = 3; x < w; x += 7) { if (masks.some(([a, b, e, f]) => x >= a && x < a + e && y >= b && y < b + f)) continue; n++; if (Math.abs(img[y * w + x] - m) <= 2) c++; } return n > 0 && c / n >= 0.8;
  }

  function take(k, a, b) {
    const s = samples[k]; const A = pyramid(a, w, h); const B = b ? pyramid(b, w, h) : null; const boxes = boxesAt[k]; const masks = boxes.map((l) => around(l.px, 0.35, w, h)); const same = last && last.shot === s.shot;
    // The bars and the window of each shot by themselves.
    if (!bars.has(s.shot)) bars.set(s.shot, { frames: 0, light: 0, sides: { top: [], bottom: [], left: [], right: [] }, seams: null, first: k, last: k });
    const g = bars.get(s.shot); g.frames++; g.last = k; const of = barsOf(a, w, h, masks); for (const [name, x] of Object.entries(of)) g.sides[name].push(x);
    let bright = 0; for (let i = 0; i < a.length; i += 97) bright = Math.max(bright, a[i]); g.light = Math.max(g.light, bright);
    const seams = seamsOf(a, w, h); if (!g.seams) g.seams = seams; else for (const d of ['across', 'down']) for (const x of ['edge', 'sharp', 'light']) for (let i = 0; i < g.seams[d][x].length; i++) g.seams[d][x][i] += seams[d][x][i];

    // Each reading goes on with the words of the look before, or begins its own.
    const open = tracks.filter((t) => k - t.seen.at(-1).k <= 2); const taken = new Set(); const now = [];
    for (const l of boxes) {
      let best = null;
      for (const t of open) {
        if (taken.has(t)) continue; const e = t.seen.at(-1); const like = sameWords(l.words, e.words); const lies = over(l.px, e.px); const near = Math.hypot(l.px[0] - e.px[0], l.px[1] - e.px[1]) / Math.max(w, h);
        const score = like >= 0.55 ? like + lies + (near < 0.3 ? 0.2 : 0) : like >= 0.45 && lies > 0.7 ? like + lies : 0; if (score > (best?.score ?? 0)) best = { score, t };
      }
      const t = best?.t ?? { seen: [], votes: {} }; if (!best) { tracks.push(t); t.fresh = true; } taken.add(t); t.seen.push({ k, shot: s.shot, words: l.words, sure: l.sure, px: l.px, nearer: 1 }); now.push([t, l]);
    }
    const camera = B ? cameraBetween(A, B, w, h, masks, reach) : null; const between = same ? cameraBetween(last.A, A, w, h, [...masks, ...last.masks], reach) : null;
    nearer = same ? (between ? nearer * (1 + between.zoom) : NaN) : 1; for (const [t] of now) t.seen.at(-1).nearer = nearer;
    logo.take(A[1], s.shot, k, a, b, camera);
    for (const [t, l] of now) {
      if (B) against(t, l.px, A, B, camera);
      const e = t.seen.at(-2);
      if (e && last && e.k === last.k) {
        if (same) { if (sameWords(e.words, l.words) >= 0.8) against(t, e.px, last.A, A, between, plainWords(e.words) === plainWords(l.words)); } else { const m = moved(last.A, A, around(e.px, 0.1, w, h), 8); if (m.k > 0.55 && Math.hypot(m.dx, m.dy) <= 1.2 && !(cameraBetween(last.A, A, w, h, [...masks, ...last.masks], 8)) && onWhatMoves(e.px, last.A, A)) vote(t, 'over a cut', 3); }
      } else if (!e && same) vote(t, 'comes', cameAlone(l.px, last.A, A, between));
      if (onCard(l.px, A[0], masks)) vote(t, 'on a card', 0.5);
    }
    // Those that were there a look ago and are gone.
    if (same) for (const t of tracks) { const e = t.seen.at(-1); if (e.k === last.k && !now.some(([x]) => x === t)) vote(t, 'goes', cameAlone(e.px, A, last.A, between && { of: (x, y) => between.of(x, y).map((v) => -v) })); }
    last = { A, shot: s.shot, k, masks };
  }

  // Where the camera comes nearer or goes away, words in the scene grow and shrink with it, and those that were put on do not.
  function grown(t) {
    const a = t.seen[0]; const b = t.seen.findLast((e) => e.shot === a.shot && plainWords(e.words) === plainWords(a.words)); if (!b || b === a) return; const camera = b.nearer / a.nearer; const size = b.px[2] / a.px[2];
    if (!(Math.abs(camera - 1) >= 0.06)) return; const as = Math.log(size) / Math.log(camera); if (as > 0.6 && as < 1.5) vote(t, 'with', 3); else if (Math.abs(size - 1) < 0.02 && t.votes.stays) vote(t, 'stays', 3);
  }
  const timeOf = (k) => at(samples[k].a);
  const boxOut = ([x, y, bw, bh]) => ({ x: r4(x / w), y: r4(y / h), w: r4(bw / w), h: r4(bh / h) });
  const sum = (v, ...of) => of.reduce((n, k) => n + (v[k] ?? 0), 0);
  const forIt = (t) => sum(t.votes, 'stays', 'over a cut', 'comes', 'goes', 'over what passes', 'other words after it', 'on a card');
  // What was put on does not move by itself: a title that does is missed, and that is the lesser fault.
  const againstIt = (t) => sum(t.votes, 'with') + sum(t.votes, 'own') * 3;
  // Whether it stands in one place all the while and was never seen elsewhere, and is no part of something half out of the frame,
  // nor a number that a display shows (a speed, the time).
  function stands(t) {
    const boxes = t.seen.map((e) => e.px); const mid = [0, 1, 2, 3].map((i) => median(boxes.map((p) => (i === 2 ? p[0] + p[2] : p[i])))); const at = [mid[0], mid[1], mid[2] - mid[0], mid[3]]; const off = boxes.map((p) => offBy(p, at, mid[3])); const near = off.filter((d) => d <= Math.max(0.22, 2.5 / mid[3])).length;
    t.moves = near < boxes.length * 0.6; const edge = boxes.filter(([x, y, bw, bh]) => x <= w * 0.004 || y <= h * 0.004 || x + bw >= w * 0.996 || y + bh >= h * 0.996).length;
    return near >= boxes.length * 0.75 && Math.max(...off) <= 1 && edge < boxes.length * 0.5 && (/\p{L}/u.test(t.best) || plainWords(t.best).length > 5);
  }
  // A title, a name or a mark is there for about a second at the least.
  const lasts = (t) => t.seen.length >= 3 || t.to - t.from >= 0.9;
  function kindOf(t) {
    const put = forIt(t); const scene = againstIt(t);
    if (put >= 1 && t.fits && (t.row || lasts(t))) return 'put on'; if (scene >= 1 && scene > put) return 'in the scene'; return 'not told';
  }
  // Whether two lines stand on the same thing: side by side at the same moment, and neither goes away from the other.
  function together(a, b) {
    const both = a.seen.flatMap((e) => { const o = b.seen.find((x) => x.k === e.k); return o ? [[e.px, o.px]] : []; }); if (!both.length) return false; const tall = Math.max(...both[0].map((p) => p[3])); const gap = (p, q, i) => Math.max(p[i], q[i]) - Math.min(p[i] + p[i + 2], q[i] + q[i + 2]);
    if (!both.some(([p, q]) => gap(p, q, 1) <= tall * 1.5 && gap(p, q, 0) <= tall * 2.5)) return false;
    const [p0, q0] = both[0]; const off = Math.max(...both.map(([p, q]) => offBy([q[0] - p[0], q[1] - p[1], q[2], q[3]], [q0[0] - p0[0], q0[1] - p0[1], q0[2], q0[3]], tall))); return off <= (both.length > 2 ? 0.6 : 1.5);
  }
  function end() {
    const pictures = []; const looks = [...bars.entries()];
    for (const [shot, g] of looks) { const box = pictureOf(g); if (!box) continue; const before = pictures.at(-1); const from = timeOf(g.first); const to = timeOf(g.last);
      if (before && before.kind === box.kind && before.shot === shot - 1 && box.px.every((v, i) => Math.abs(v - before.px[i]) <= Math.max(w, h) * 0.006)) { before.out_s = to; before.shot = shot; } else pictures.push({ ...box, in_s: from, out_s: to, shot, first: shot }); }
    for (const t of tracks) grown(t);
    // On a bar nothing moves around the words, and they were put there all the same.
    for (const t of tracks) { const by = t.votes['stays with what is around it']; const e = t.seen[0]; const bar = by && pictures.find((x) => x.first <= e.shot && x.shot >= e.shot && x.kind.startsWith('bars')); if (bar && !over(e.px, bar.px)) vote(t, 'stays', by); }
    // One reading by itself, not sure, is no words.
    const known = tracks.filter((t) => t.seen.length > 1 || (t.seen[0].sure >= 0.5 && plainWords(t.seen[0].words).length >= 3)).map((t) => ({ ...t, px: union(t.seen.map((e) => e.px)), best: [...t.seen].sort((a, b) => b.sure - a.sure || b.words.length - a.words.length)[0].words, from: timeOf(t.seen[0].k), to: timeOf(t.seen.at(-1).k) }));
    for (const t of known) { t.stands = stands(t); t.fits = t.stands && forIt(t) >= againstIt(t) * 2; }
    // A piece of a line that was read by itself, while somebody stood before the rest, is that line.
    const bits = new Set(known.filter((t) => t.seen.length <= 2 && known.some((o) => o !== t && o.seen.length > t.seen.length && t.from >= o.from - 1.2 && t.to <= o.to + 1.2 && within(t.px, o.px) > 0.7 && plainWords(t.best).length < plainWords(o.best).length && partOf(t.best, o.best) >= (t.seen.length > 1 ? 0.5 : 0.3))));
    for (const t of bits) known.splice(known.indexOf(t), 1);
    // Other words after the last ones, of one height in one row, are lines put on; a sign says what it says. Three of them in the
    // very same place, one after another, are subtitles, however short each is there; not among a page or a shelf full of words, where
    // some always lie so. Seen at one look, a line that is gone for the next one a moment later seems to have moved: that is not held
    // against it in such a row.
    const once = (t) => t.stands && t.seen.length === 1 && !t.votes.with;
    const inRow = (a, b) => Math.abs(a[1] + a[3] / 2 - b[1] - b[3] / 2) < h * 0.02 && Math.abs(a[3] - b[3]) < Math.max(a[3], b[3]) * 0.35; const others = (o, t) => o !== t && (o.fits || once(o)) && (o.from > t.to || o.to < t.from) && inRow(o.seen[0].px, t.seen[0].px) && sameWords(o.best, t.best) < 0.45 && partOf(o.best, t.best) < 0.5 && partOf(t.best, o.best) < 0.5;
    const inPlace = ([x, y, bw, bh], [a, b, c, d]) => { const tall = Math.max(bh, d); return Math.abs(y + bh / 2 - b - d / 2) <= tall * 0.35 && Math.min(Math.abs(x + bw / 2 - a - c / 2), Math.abs(x - a)) <= tall * 0.6; };
    const few = (t) => boxesAt[t.seen[0].k].length <= 8;
    for (const t of known.filter((x) => (x.fits || once(x)) && few(x))) { const row = [t, ...known.filter((o) => others(o, t) && few(o) && inPlace(o.seen[0].px, t.seen[0].px))]; if (row.length > 2 && row.filter((x) => forIt(x) >= 1).length > 1) t.row = true; }
    for (const t of known) if (t.row) { if (once(t)) delete t.votes.own; t.fits = true; vote(t, 'other words after it', 2); }
    for (const t of known) t.kind = kindOf(t);
    for (const t of known.filter((x) => x.kind === 'not told' && x.fits && x.seen.length > 1)) if (known.some((o) => o.kind !== 'in the scene' && o.seen.length > 1 && others(o, t) && over([o.px[0], 0, o.px[2], 1], [t.px[0], 0, t.px[2], 1]) > 0.3)) { vote(t, 'other words after it', 2); t.follows = true; }
    for (const t of known) if (t.follows) t.kind = kindOf(t);
    // What stands right by words of the scene is on the same thing as they are, whatever is told of it by itself, but where the
    // one was seen to go away from the other.
    for (let more = true; more;) { more = false; for (const t of known) if (t.kind === 'put on' && !t.row && known.some((o) => o !== t && (o.kind === 'in the scene' || (o.moves && o.kind !== 'put on')) && together(t, o))) { t.kind = 'in the scene'; more = true; } }
    known.sort((a, b) => (a.kind === 'put on' ? 0 : 1) - (b.kind === 'put on' ? 0 : 1) || a.from - b.from);
    // Lines put on in one row of the frame are one thing: subtitles, when the words change.
    const groups = [];
    for (const t of known) {
      const e = t.seen[0].px; const row = t.kind === 'in the scene' ? null : groups.find((g) => g.kind !== 'in the scene' && (g.kind === t.kind || g.kind === 'put on') && g.rows.some((r) => inRow(r, e))
        || (g.kind === t.kind && g.tracks.some((o) => o.from === t.from && o.to === t.to && Math.abs(o.px[1] + o.px[3] - t.px[1]) < e[3] * 1.2 && over([o.px[0], 0, o.px[2], 1], [t.px[0], 0, t.px[2], 1]) > 0.1)));
      if (row) { row.tracks.push(t); row.rows.push(e); } else groups.push({ kind: t.kind, tracks: [t], rows: [e] });
    }
    const words = []; const long = timeOf(samples.length - 1) - timeOf(0);
    const text = groups.map((g, n) => {
      const px = union(g.tracks.map((t) => t.px)); const from = Math.min(...g.tracks.map((t) => t.from)); const to = Math.max(...g.tracks.map((t) => t.to)); const told = {}; for (const t of g.tracks) for (const [k, v] of Object.entries(t.votes)) told[k] = (told[k] ?? 0) + v;
      const lines = new Set(g.tracks.map((t) => plainWords(t.best))).size; const turns = g.tracks.filter((t) => !g.tracks.some((o) => o !== t && o.from <= t.to && o.to >= t.from)).length;
      for (const t of g.tracks) words.push({ text: n, words: t.best, box: boxOut(t.px), in_s: r3(t.from), out_s: r3(t.to) });
      const stays = g.kind === 'put on' && lines === 1 && to - from >= long * 0.7 && px[3] < h * 0.12 && (px[1] + px[3] < h * 0.25 || px[1] > h * 0.75);
      return { n, kind: g.kind, ...(g.kind === 'put on' ? { what: turns > 1 && lines > 1 ? 'subtitles' : stays ? 'watermark' : 'words' } : {}), box: boxOut(px), in_s: r3(from), out_s: r3(to), told: Object.entries(told).filter(([, v]) => v >= 0.9).sort((a, b) => b[1] - a[1]).map(([k]) => k) };
    });
    const put = known.filter((t) => t.kind === 'put on').map((t) => t.px); const mark = logo.end(put.concat(known.filter((t) => t.kind !== 'put on').map((t) => t.px)));
    return { looked: [r3(timeOf(0)), r3(timeOf(samples.length - 1))], pictures: pictures.map(({ kind, px, in_s, out_s }) => ({ kind, box: boxOut(px), in_s: r3(in_s), out_s: r3(out_s) })), text, logos: mark ? [{ box: boxOut(mark.px), in_s: r3(timeOf(mark.from)), out_s: r3(timeOf(mark.to)) }] : [], words };
  }
  // The picture inside of the bars of one shot, or null when it fills the frame. A side counts when it ends in a straight line.
  function pictureOf(g) {
    if (g.light < 40) return null; const size = { top: h, bottom: h, left: w, right: w }; const by = {};
    for (const [name, list] of Object.entries(g.sides)) { const n = list.some((x) => x.n === null) && list.every((x) => x.n === null) ? 0 : Math.min(...list.map((x) => x.n ?? Infinity)); const straight = Math.max(...list.filter((x) => x.n !== null && Math.abs(x.n - n) <= 1).map((x) => x.straight), 0); by[name] = Number.isFinite(n) && n >= size[name] * LEAST_BAR && n >= 3 && straight >= 0.45 ? n : 0; }
    // Bars come in pairs: where one side ends in a straight line, the other is as wide, however faint its own line. Black at
    // one side alone, or much wider at one than at the other, belongs to what was filmed.
    for (const [a, b] of [['top', 'bottom'], ['left', 'right']]) {
      const near = (n, m) => Number.isFinite(n) && Math.abs(n - m) <= Math.max(3, size[a] * 0.02);
      for (const [p, q] of [[a, b], [b, a]]) if (by[p] && !by[q]) { const n = Math.min(...g.sides[q].map((x) => x.n ?? Infinity)); if (near(n, by[p])) by[q] = Math.min(n, by[p]); }
      if (!by[a] || !by[b] || !near(by[a], by[b])) by[a] = by[b] = 0;
    }
    if (by.top || by.bottom || by.left || by.right) return { kind: by.top + by.bottom > 0 && by.left + by.right > 0 ? 'bars all round' : by.top + by.bottom > 0 ? 'bars above and below' : 'bars left and right', px: [by.left, by.top, w - by.left - by.right, h - by.top - by.bottom] };
    const across = windowIn(g.seams.across, g.frames, w); if (across) return { kind: 'a window in a blurred frame', px: [across.a, 0, across.b - across.a + 1, h] };
    const down = windowIn(g.seams.down, g.frames, h); return down ? { kind: 'a window in a blurred frame', px: [0, down.a, w, down.b - down.a + 1] } : null;
  }
  return { take, end, tracks };
}

// ---------- a logo that stays in a corner ----------

// Edges that stand at the same place all through the clip, in a corner where the picture under them changes. Frames of half
// the size are added up; what stays has the same slope each time, what changes goes to nothing.
function createLogo(w, h) {
  const W = w >> 1; const H = h >> 1; const cw = Math.round(W * 0.3); const ch = Math.round(H * 0.32);
  const corners = [[0, 0], [W - cw, 0], [0, H - ch], [W - cw, H - ch]].map(([ox, oy]) => ({ ox, oy, n: 0, x: new Float32Array(cw * ch), y: new Float32Array(cw * ch), q: new Float32Array(cw * ch), kept: [] }));
  const apart = (a, b, [x0, y0, x1, y1], but = null) => { let d = 0; let n = 0; for (let y = Math.max(0, y0); y < Math.min(ch, y1); y += 2) for (let x = Math.max(0, x0); x < Math.min(cw, x1); x += 2) { if (but && x >= but[0] && x < but[2] && y >= but[1] && y < but[3]) continue; const i = y * cw + x; d += Math.abs(a[i] - b[i]); n++; } return n >= 12 ? d / n : 0; };
  const slope = (g, i) => [g[i + 1] - g[i - 1], g[i + cw] - g[i - cw]];
  // To tell whether what stays there goes with the picture: corners of pairs of frames between which the camera moved, and
  // of the first look at each shot.
  const pairs = []; const firsts = []; const crop = (img, c) => { const g = new Uint8Array(4 * cw * ch); for (let y = 0; y < 2 * ch; y++) g.set(img.subarray((2 * c.oy + y) * w + 2 * c.ox, (2 * c.oy + y) * w + 2 * c.ox + 2 * cw), y * 2 * cw); return g; };
  function take([img], shot, k, a, b, camera) {
    if (firsts.at(-1)?.shot !== shot && firsts.length < 40) firsts.push({ shot, at: corners.map((c) => crop(a, c)) });
    if (b && camera && pairs.length < 40) { const go = corners.map((c) => camera.of(2 * c.ox + cw, 2 * c.oy + ch)); if (go.some(([x, y]) => Math.hypot(x, y) >= 2)) pairs.push({ go, a: corners.map((c) => crop(a, c)), b: corners.map((c) => crop(b, c)) }); }
    for (const c of corners) {
      const g = new Uint8Array(cw * ch); for (let y = 0; y < ch; y++) g.set(img.subarray((c.oy + y) * W + c.ox, (c.oy + y) * W + c.ox + cw), y * cw);
      // Only looks at another picture count: a camera that stands shows the same edges each time.
      const last = c.kept.at(-1); if (last && apart(last.g, g, [0, 0, cw, ch]) < 6) { last.to = k; continue; }
      c.n++; c.kept.push({ from: k, to: k, g }); for (let y = 1; y < ch - 1; y++) for (let x = 1; x < cw - 1; x++) { const i = y * cw + x; const [a, b] = slope(g, i); c.x[i] += a; c.y[i] += b; c.q[i] += a * a + b * b; }
    }
  }
  // How alike the edges are where the thing stands, in one frame and in another moved by dx, dy.
  function edgesAlike(a, b, g, on, dx, dy) {
    const W2 = 2 * cw; const H2 = 2 * ch; let ab = 0; let aa = 0; let bb = 0; let n = 0; const [mx, my] = [Math.round(dx), Math.round(dy)];
    for (let y = g.y0; y <= g.y1; y++) for (let x = g.x0; x <= g.x1; x++) { if (!on[y * cw + x]) continue; for (const [p, q] of [[2 * x, 2 * y], [2 * x + 1, 2 * y + 1]]) { const [u, v] = [p + mx, q + my]; if (p < 1 || q < 1 || p >= W2 - 1 || q >= H2 - 1 || u < 1 || v < 1 || u >= W2 - 1 || v >= H2 - 1) continue; const i = q * W2 + p; const j = v * W2 + u; const [ax, ay, bx, by] = [a[i + 1] - a[i - 1], a[i + W2] - a[i - W2], b[j + 1] - b[j - 1], b[j + W2] - b[j - W2]]; ab += ax * bx + ay * by; aa += ax * ax + ay * ay; bb += bx * bx + by * by; n++; } }
    return n >= 24 && aa && bb ? ab / Math.sqrt(aa * bb) : null;
  }
  // It stays where it is while the picture moves under it, or through cuts. What only stands in a picture that stands is not told.
  function stays(j, g, on) {
    let yes = 0; let no = 0; for (const p of pairs) { const [dx, dy] = p.go[j]; if (Math.hypot(dx, dy) < 2) continue; const here = edgesAlike(p.a[j], p.b[j], g, on, 0, 0); const there = edgesAlike(p.a[j], p.b[j], g, on, dx, dy); if (here === null || there === null) continue; if (here > there + 0.05) yes++; else no++; }
    for (let i = 1; i < firsts.length; i++) { const k = edgesAlike(firsts[i - 1].at[j], firsts[i].at[j], g, on, 0, 0); if (k !== null) { if (k > 0.3) yes++; else no++; } }
    return yes >= 3 && yes >= no * 3;
  }
  function end(words) {
    let best = null;
    for (const c of corners) {
      const { n } = c; if (n < 5) continue; const on = new Uint8Array(cw * ch); let all = 0;
      for (let i = 0; i < on.length; i++) { const size = Math.hypot(c.x[i], c.y[i]) / n; const spread = Math.sqrt(Math.max(0, c.q[i] / n - size * size) / n) + 0.35; if (size > 4 && size / spread > 5.5) { on[i] = 1; all++; } }
      // Edges everywhere: the picture itself stands.
      if (all < 24 || all > on.length * 0.2) continue;
      const seen = new Uint8Array(on.length); const join = Math.max(2, Math.round(W * 0.012));
      for (let i = 0; i < on.length; i++) {
        if (!on[i] || seen[i]) continue; const stack = [i]; seen[i] = 1; const g = { x0: cw, y0: ch, x1: 0, y1: 0, n: 0 };
        while (stack.length) { const p = stack.pop(); const x = p % cw; const y = (p - x) / cw; g.n++; g.x0 = Math.min(g.x0, x); g.y0 = Math.min(g.y0, y); g.x1 = Math.max(g.x1, x); g.y1 = Math.max(g.y1, y); for (let b = Math.max(0, y - join); b <= Math.min(ch - 1, y + join); b++) for (let a = Math.max(0, x - join); a <= Math.min(cw - 1, x + join); a++) { const q = b * cw + a; if (on[q] && !seen[q]) { seen[q] = 1; stack.push(q); } } }
        const gw = g.x1 - g.x0 + 1; const gh = g.y1 - g.y0 + 1; if (g.n < 24 || gw < W * 0.015 || gh < H * 0.02 || gw > W * 0.28 || gh > H * 0.3 || gw / gh > 14 || gh / gw > 14) continue;
        // It ends in its corner: what goes on into the picture is of the picture.
        if ((c.ox ? g.x0 <= 2 : g.x1 >= cw - 3) || (c.oy ? g.y0 <= 2 : g.y1 >= ch - 3)) continue;
        // A drawn thing has edges in more than one direction. One straight edge alone stays by itself in a zoom that goes along it.
        let xx = 0; let yy = 0; let xy = 0; for (let y = g.y0; y <= g.y1; y++) for (let x = g.x0; x <= g.x1; x++) { const q = y * cw + x; if (on[q]) { xx += c.x[q] ** 2; yy += c.y[q] ** 2; xy += c.x[q] * c.y[q]; } }
        const way = Math.hypot(xx - yy, 2 * xy); if (xx + yy - way < 0.12 * (xx + yy + way)) continue;
        const px = [(c.ox + g.x0) * 2, (c.oy + g.y0) * 2, gw * 2, gh * 2]; if (words.some((b) => over(b, px) > 0.12 || (px[0] >= b[0] - 4 && px[1] >= b[1] - 4 && px[0] + px[2] <= b[0] + b[2] + 4 && px[1] + px[3] <= b[1] + b[3] + 4))) continue;
        // What is right around it has to have changed, time and again, while it stayed.
        const box = [g.x0 - 1, g.y0 - 1, g.x1 + 2, g.y1 + 2]; const p = Math.max(4, Math.round(Math.max(gw, gh) * 0.4)); const wide = [g.x0 - p, g.y0 - p, g.x1 + p + 1, g.y1 + p + 1]; let changes = 0; let before = null; for (const k of c.kept) if (!before || apart(before.g, k.g, wide, box) > 6) { changes++; before = k; }
        if (changes < 5) continue;
        if (!stays(corners.indexOf(c), g, on)) continue; if (!best || g.n > best.g.n) best = { g, px, c };
      }
    }
    if (!best) return null; const { g, c } = best;
    // From the first look that shows it to the last.
    const shows = c.kept.filter((k) => { let ab = 0; let aa = 0; let bb = 0; for (let y = Math.max(1, g.y0); y <= Math.min(ch - 2, g.y1); y++) for (let x = Math.max(1, g.x0); x <= Math.min(cw - 2, g.x1); x++) { const i = y * cw + x; const [a, b] = slope(k.g, i); const mx = c.x[i] / c.n; const my = c.y[i] / c.n; ab += a * mx + b * my; aa += a * a + b * b; bb += mx * mx + my * my; } return aa && bb && ab / Math.sqrt(aa * bb) > 0.35; });
    // Nothing passes before what was laid on: a hand that hides it for a look was nearer to the lens than it is.
    const hidden = c.kept.indexOf(shows.at(-1)) - c.kept.indexOf(shows[0]) + 1 - shows.length;
    return shows.length >= Math.max(4, c.kept.length * 0.4) && hidden <= shows.length * 0.08 ? { px: best.px, from: shows[0].from, to: shows.at(-1).to } : null;
  }
  return { take, end };
}
