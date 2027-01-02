// Whether a clip is as wide for its height in a finished film as it was filmed. In one that was put together elsewhere a clip can be pulled wide or pressed
// together: a picture that stands on end and fills a wide frame is three times as wide as it was. No list says so, only the picture does.
//
// Some moments of each piece are held against the same seconds of its clip, as small pictures without their light and shade. Where the crop lies is looked for
// roughly first (inside-picture.mjs), at every size and place, and where the two are not alike then, at other widths as well. From there its four sides are
// moved by smaller and smaller steps for as long as the two get more alike, so what comes out is measured and no step of a list. It is told where all the moments
// that can be read agree on a width that is clearly another one. Where the picture is dark, covered or changed too much, that is not known, and said.
//
// What was found is kept in a small file beside the list of the cut. It names the size and the date of the film and the list, and counts for no other.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { boxOf, edged, layer, placed, resized, thinOf } from './inside-picture.mjs';
import { run, inputOf } from './media.mjs';
import { pictureOf } from './picture-against.mjs';
import { USED_LIST } from './work-folders/edit-names.mjs';

const WIDTHS_FILE = 'WIDTHS.json';
const TALL = 72; // lines of a picture of the film as it is read
const LOW = 36; const LOW_WIDE = 40; // at the rough look: lines of the clip's picture, and how many dots across it has at least, as of a clip that stands on end a wide film shows a third
const STEP = 1.12; const MOST = 4; const SMALLEST = 0.05; // from one width to the next at the rough look, the widest and the narrowest, and a crop is no smaller part of the clip's picture than this
const POINTS = 1500; const FROM = 0.06; const TO = 0.005; // points of a picture as two are held against each other at the end, and the first and the last step of its sides, in shares of them
const ALIKE = 0.85; const LEAST = 0.6; // as alike as this no other width is looked at, and less than that is not known
const SURE = 0.95; const SAME = 1.03; // one moment that is so alike at a width so near is proof enough that it is as it was filmed
const NEAR = 1.125; const AGREE = 1.12; // how far off is still as it was filmed, and how far apart the moments of one piece may lie
const MOMENTS = 3; const WITHIN_S = 1.5; const INNER = 0.6; const AT_ONCE = 3; // of a piece three moments in its inner part
const TURN = 2.5; const TURNS = [1, 2, 3, 4, 5, 6].flatMap((n) => [n * TURN, -n * TURN]); // degrees, as far as a horizon is levelled
const WIDTHS = (() => { const l = []; for (let k = STEP; k <= MOST; k *= STEP) l.push(k, 1 / k); return l; })();
const MOVES = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1], [0, 0, 1, 1], [0, 0, 1, -1]]; // to the side, down, wider, higher, larger, and wider and lower at once

const lowOf = (p, w, h) => { const H = Math.round(Math.max(LOW, (LOW_WIDE * h) / w)); const W = Math.max(8, Math.round((H * w) / h)); return edged(resized(p, w, h, W, H), W, H); };
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
// From a place where a crop lies roughly, { x, y, fw, fh } in shares of the clip's picture, to where the two are most alike.
function settled(made, { p, w, h }, at) {
  const alikeAt = ({ x, y, fw, fh }) => { const e = edged(resized(p, w, h, made.w, made.h, [x * w, y * h, (x + fw) * w, (y + fh) * h]), made.w, made.h).edges; return e ? dot(made.edges, e) : 0; };
  const inside = ({ x, y, fw, fh }) => { const [a, b] = [Math.min(1, fw), Math.min(1, fh)]; return { x: Math.min(1 - a, Math.max(0, x + (fw - a) / 2)), y: Math.min(1 - b, Math.max(0, y + (fh - b) / 2)), fw: a, fh: b }; };
  let best = { ...inside(at) }; best.alike = alikeAt(best);
  for (let d = FROM; d >= TO;) {
    let more = null;
    for (const [dx, dy, dw, dh] of MOVES) for (const s of [d, -d]) { const fw = best.fw * Math.exp(s * dw); const fh = best.fh * Math.exp(s * dh); const to = inside({ x: best.x + s * dx * best.fw + (best.fw - fw) / 2, y: best.y + s * dy * best.fh + (best.fh - fh) / 2, fw, fh }); const alike = alikeAt(to); if (alike > (more ?? best).alike + 1e-4) more = { ...to, alike }; }
    if (more) best = more; else d /= 2;
  }
  return best;
}
const off = (k, by) => Math.abs(Math.log(k)) > Math.log(by);
// A picture turned round its middle by so many degrees, as large as it was. Where it has nothing then it is as at its edge.
export function turned({ p, w, h }, deg) {
  const [c, s] = [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180)]; const out = new Float32Array(w * h); const [mx, my] = [(w - 1) / 2, (h - 1) / 2];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = Math.min(w - 1, Math.max(0, mx + c * (x - mx) + s * (y - my))); const v = Math.min(h - 1, Math.max(0, my - s * (x - mx) + c * (y - my))); const [i, j] = [Math.min(w - 2, Math.floor(u)), Math.min(h - 2, Math.floor(v))]; const [f, g] = [u - i, v - j]; const at = j * w + i;
    out[y * w + x] = (p[at] * (1 - f) + p[at + 1] * f) * (1 - g) + (p[at + w] * (1 - f) + p[at + w + 1] * f) * g;
  }
  return { p: out, w, h };
}
// One moment: { times, alike }, or null where the two are not alike at any width. A picture that was turned, so that its horizon lies level, is
// like none of them, or like one that is pulled wide, only less. So where it is not as it was filmed, the clip is turned to both sides too. What is
// most alike counts, and of a turned one only what is clearly alike: so many are tried that one fits by chance.
function momentOf({ film, clip }) {
  const flat = flatMoment({ film, clip }); if (flat && !off(flat.times, NEAR)) return flat; let best = flat;
  const take = (list) => { for (const deg of list) { const x = flatMoment({ film, clip: turned(clip, deg) }, true); if (x && x.alike > (best?.alike ?? 0)) best = { ...x, deg }; } };
  take(TURNS); if (best?.deg) for (const d of [TURN / 2, TURN / 4]) take([best.deg - d, best.deg + d]);
  return best?.deg ? (best.alike >= ALIKE ? { times: best.times, alike: best.alike } : flat) : best;
}
// asFilmed: no other width is looked for.
function flatMoment({ film, clip }, asFilmed = false) {
  const low = lowOf(clip.p, clip.w, clip.h); const box = film.box ?? [0, 0, film.w, film.h]; const shape = (box[2] - box[0]) / (box[3] - box[1]); if (!low.edges) return null; const own = clip.w / clip.h; const made = layer(film.p, film.w, film.h, box);
  const H = Math.max(12, Math.round(Math.sqrt(POINTS / shape))); const W = Math.max(12, Math.round(H * shape)); const close = edged(resized(film.p, film.w, film.h, W, H, box), W, H); if (!close.edges) return null;
  const rough = (k) => { const r = placed(made, shape / k, low); return r && r.fw * r.fh >= SMALLEST ? r : null; }; const settle = (r) => { const x = settled(close, clip, r); return { times: shape / ((x.fw / x.fh) * own), alike: x.alike }; };
  const first = rough(1); let best = first && settle(first); if (best?.alike >= ALIKE || asFilmed) return best?.alike >= LEAST ? best : null;
  for (const r of WIDTHS.map(rough).filter(Boolean).sort((a, b) => b.alike - a.alike).slice(0, 2)) { const x = settle(r); if (!best || x.alike > best.alike) best = x; }
  return best?.alike >= LEAST ? best : null;
}
// moments: [{ film: { p, w, h, box }, clip: { p, w, h } }], the same second of both. { times, each }: how many times as wide for its height as it was filmed it is, 1 where it is as it was filmed, and
// what came out at each moment that was looked at; or null where it is not known.
export function widthOf(moments) {
  const each = []; const mid = Math.floor((moments.length - 1) / 2);
  for (const m of [moments[mid], ...moments.filter((_, i) => i !== mid)].filter(Boolean)) { const x = momentOf(m); if (!x) continue; each.push(x); if (x.alike >= SURE && !off(x.times, SAME)) return { times: 1, each }; }
  each.sort((a, b) => a.times - b.times); if (each.length < Math.min(2, moments.length) || !each.length) return null; if (each.some((x) => off(x.times, NEAR)) && each.at(-1).times / each[0].times > AGREE) return null;
  const { times } = each[Math.floor((each.length - 1) / 2)]; return { times: off(times, NEAR) ? times : 1, each };
}

async function shapeOf(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,sample_aspect_ratio:stream_side_data=rotation', '-of', 'json', ...inputOf(file)], { timeoutMs: 30000 }); const v = JSON.parse(stdout).streams?.[0]; if (!(v?.width > 0 && v.height > 0)) return null;
  const turned = Math.abs(Math.round(Number(v.side_data_list?.find((x) => x.rotation !== undefined)?.rotation) || 0)) % 180 === 90; const [a, b] = String(v.sample_aspect_ratio ?? '1:1').split(':').map(Number); const wide = v.width * (a > 0 && b > 0 ? a / b : 1); return turned ? v.height / wide : wide / v.height;
}
// A photo as it is seen, without its colours. How wide it is comes from the picture: the file of a HEIC gives the size of one of the tiles it is stored in.
async function photoOf(file) {
  const x = await pictureOf(file); if (!x) return { frames: [] }; const p = new Float32Array(x.w * x.h); for (let i = 0; i < p.length; i++) p[i] = 0.299 * x.p[3 * i] + 0.587 * x.p[3 * i + 1] + 0.114 * x.p[3 * i + 2]; return { w: x.w, h: x.h, frames: [p] };
}
// film: the finished file. pieces: [{ at_s, to_s, asset, in_s, out_s }]. open(asset): { input, still, hold } of the clip, the lightest file there is of it, or null. What is held back of one is not
// opened. until: no piece is begun after that (as performance.now() counts). [{ ...piece, times } | { ...piece, why }] in the order they came. why is NO_FILE where there is no file of the clip, or none
// that may be opened or can be read, DIM where the two cannot be told to be alike, and LATER where there was no time for it or the film itself could not be read there just now.
export const NO_FILE = 'no file'; export const DIM = 'not known'; export const LATER = 'not looked at yet'; const stops = (e) => e?.name === 'AbortError' || !!e?.missing;
export async function widthsIn(film, pieces, { open, until = Infinity }) {
  const shape = await shapeOf(film); if (!shape) throw new Error('no picture can be read in the film'); const shapes = new Map(); const out = []; let next = 0;
  const one = async (x) => {
    const clip = open(x.asset); if (!clip || clip.hold === true) return { ...x, why: NO_FILE }; const long = x.to_s - x.at_s; const took = x.out_s - x.in_s; const held = Array.isArray(clip.hold) ? clip.hold : [];
    const span = Math.min(long * INNER, WITHIN_S); const from = x.at_s + (long - span) / 2; const rate = (MOMENTS - 1) / span; const speed = clip.still ? 1 : took / long; const lasts = span + 0.6 / rate; const src = x.in_s + (from - x.at_s) * speed;
    if (held.some(([a, b]) => a < src + span * speed && b > src)) return { ...x, why: NO_FILE }; let theirs = null;
    try {
      if (clip.still) theirs = await photoOf(clip.input); else {
        if (!shapes.has(clip.input)) shapes.set(clip.input, shapeOf(clip.input)); const own = await shapes.get(clip.input);
        if (own) theirs = await thinOf(clip.input, { shape: own, tall: Math.round(TALL * Math.max(1, shape / own)), rate: rate / speed, from: src, lasts: lasts * speed });
      }
    } catch (e) { if (stops(e)) throw e; }
    if (!theirs?.frames.length) return { ...x, why: NO_FILE }; const made = await thinOf(film, { shape, tall: TALL, rate, from, lasts }); if (!made.frames.length) return { ...x, why: DIM }; const box = boxOf(made);
    const r = widthOf(made.frames.slice(0, MOMENTS).map((p, i) => (clip.still || theirs.frames[i] ? { film: { p, w: made.w, h: made.h, box }, clip: { p: theirs.frames[clip.still ? 0 : i], w: theirs.w, h: theirs.h } } : null)).filter(Boolean)); return r ? { ...x, times: r.times, each: r.each } : { ...x, why: DIM };
  };
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < pieces.length) { const i = next++; if (performance.now() > until) { out[i] = { ...pieces[i], why: LATER }; continue; } try { out[i] = await one(pieces[i]); } catch (e) { if (stops(e)) throw e; out[i] = { ...pieces[i], why: LATER }; } } })); return out;
}

// ---------- kept ----------

const markOf = (file) => { try { const st = fs.statSync(file); return st.isFile() ? { bytes: st.size, time: Math.round(st.mtimeMs) } : null; } catch { return null; } };
// Of its pieces alone: another list of songs changes none of them, and another reason for the cut neither.
const sumOf = (dir) => { try { return crypto.hash('sha256', fs.readFileSync(path.join(dir, USED_LIST), 'utf8').split('\n').filter((l) => !/^(?:snd\t|# why:)/.test(l)).join('\n'), 'hex').slice(0, 16); } catch { return null; } };
// { as_filmed, not_known, no_file, left: how many pieces are so, other: [those that are not as wide, with times], pieces: all of them }
function summed(pieces) {
  const n = (f) => pieces.filter(f).length; return { as_filmed: n((x) => x.times === 1), not_known: n((x) => x.why === DIM), no_file: n((x) => x.why === NO_FILE), left: n((x) => x.why === LATER), other: pieces.filter((x) => x.times && x.times !== 1), pieces };
}
// dir: the folder of the cut, where its list lies. film: the finished file. found: as widthsIn gives it. null where there is no such film or list.
export function keepWidths(dir, film, found) {
  const movie = markOf(film); const list = sumOf(dir); if (!movie || !list) return null; const to = path.join(dir, WIDTHS_FILE); const tmp = `${to}.${process.pid}.tmp`;
  const pieces = found.map(({ at_s, to_s, asset, in_s, out_s, times, why }) => ({ at_s, to_s, asset, in_s, out_s, ...(times ? { times: Math.round(times * 100) / 100 } : { why }) }));
  try { fs.writeFileSync(tmp, `${JSON.stringify({ film: path.relative(dir, film), movie, list, turned: true, pieces })}\n`); fs.renameSync(tmp, to); } catch { fs.rmSync(tmp, { force: true }); } return summed(pieces);
}
// The same as it was kept, or null where nobody looked, or where the film or its list is another one since. film: only that of this file counts.
export function widthsKept(dir, film = null) {
  let v; try { v = JSON.parse(fs.readFileSync(path.join(dir, WIDTHS_FILE), 'utf8')); } catch { return null; } if (!Array.isArray(v?.pieces) || typeof v.film !== 'string' || (film && path.resolve(dir, v.film) !== path.resolve(film))) return null;
  // turned: a clip that was turned to lie level was told from one that is pulled wide. Where nobody looked for that yet, another width is looked at again.
  const pieces = v.turned ? v.pieces : v.pieces.map(({ times, ...x }) => (times && times !== 1 ? { ...x, why: LATER } : { ...x, ...(times ? { times } : {}) }));
  const of = markOf(path.resolve(dir, v.film)); return of && v.movie?.bytes === of.bytes && v.movie?.time === of.time && v.list === sumOf(dir) ? summed(pieces) : null;
}

// ---------- in words ----------

const about = (k) => (k >= 1.95 ? Math.round(k * 10) / 10 : Math.round(k * 20) / 20);
// 'about 3.2 times as wide as it was filmed', 'pressed together: about a third as wide as it was filmed'
export const widthWords = (times) => (times > 1 ? `pulled wide: about ${about(times)} times as wide for its height as it was filmed` : `pressed together: about ${about(1 / times)} times as high for its width as it was filmed`);
