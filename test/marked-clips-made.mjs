// Clips with something put on them, and clips with words in the scene, drawn in code: what stands on each, where and when
// is known, so what a reader of marks says can be held against it (test/clip-marks.test.mjs, scripts/marks-eval.mjs).
// The pictures are those of cut-clips-made.mjs; the words are drawn by this Mac's own fonts (draw-words.swift).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAMERA, LIGHT, mulberry, place, walkers, writeClip } from './cut-clips-made.mjs';

const SWIFT = fileURLToPath(new URL('./draw-words.swift', import.meta.url));
const FONTS = [['Helvetica', ''], ['Futura-Bold', ''], ['system', 'bold'], ['Georgia', ''], ['Avenir-Heavy', ''], ['Menlo-Regular', ''], ['Impact', ''], ['system', '']];
const SAID = ['Where did you leave the boat?', 'I thought it was yours.', 'Nobody told me about the rain.', 'Come here, look at this!', 'We should have gone home.', 'It was never this quiet.', 'Then what happened?', 'Wait for me at the gate.', 'You said two more days.', 'Not a word to the others.', 'Ça va, on y va demain.', 'Der Zug fährt um neun.'];
const TITLES = ['THE LONG WAY', 'Three days in May', 'NORTH SHORE', 'Part Two', 'A Quiet House', 'LAST SUMMER'];
const SIGNS = ['HARBOUR CAFE', 'BAKERY', 'EXIT 24', 'NO PARKING', 'Hotel Aurora', 'FRESH FISH', 'PLATFORM 3', 'BOOKS & MAPS', 'TICKETS', 'SLOW DOWN'];
const SHIRTS = ['RUNNING CLUB', 'TEAM 07', 'STAFF', 'COAST 1984']; const NAMES = ['@made.up.films', 'made-up.tv', 'SAMPLE COPY'];

// The words drawn: { w, h, a } of 0 to 255, by [words, size, which font].
export function wordsDrawn(folder, list) {
  fs.mkdirSync(folder, { recursive: true }); const nameOf = ([t, size, f]) => Buffer.from(`${t}\0${size}\0${f}`).toString('hex').slice(-160); const wants = list.filter((x) => !fs.existsSync(path.join(folder, `${nameOf(x)}.pgm`)));
  if (wants.length) execFileSync('swift', [SWIFT, folder], { input: `${wants.map((x) => `${nameOf(x)}|${x[0]}|${FONTS[x[2] % FONTS.length][0]}|${x[1]}|${FONTS[x[2] % FONTS.length][1]}`).join('\n')}\n` });
  return list.map((x) => { const d = fs.readFileSync(path.join(folder, `${nameOf(x)}.pgm`)); const head = /^P5 (\d+) (\d+) 255\n/.exec(d.subarray(0, 40).toString('latin1')); return { w: Number(head[1]), h: Number(head[2]), a: d.subarray(head[0].length) }; });
}
// A mask laid on a picture of W by H at x, y (parts of a pixel too), as large as k, in a colour, so much of it.
export function lay(out, W, H, m, x, y, colour, { k = 1, much = 1, line = 0 } = {}) {
  const at = (u, v) => (u >= 0 && v >= 0 && u < m.w && v < m.h ? m.a[v * m.w + u] : 0); const soft = (u, v) => { const a = Math.floor(u); const b = Math.floor(v); const p = u - a; const q = v - b; return (at(a, b) * (1 - p) + at(a + 1, b) * p) * (1 - q) + (at(a, b + 1) * (1 - p) + at(a + 1, b + 1) * p) * q; };
  for (let j = Math.floor(y - line); j < y + m.h * k + line; j++) for (let i = Math.floor(x - line); i < x + m.w * k + line; i++) {
    if (i < 0 || j < 0 || i >= W || j >= H) continue; const u = (i - x) / k; const v = (j - y) / k; const o = (j * W + i) * 3;
    if (line) { let e = 0; for (const [a, b] of [[-line, 0], [line, 0], [0, -line], [0, line], [-line, -line], [line, line], [-line, line], [line, -line]]) e = Math.max(e, soft(u + a / k, v + b / k)); for (let q = 0; q < 3; q++) out[o + q] *= 1 - (e / 255) * much; }
    const f = (soft(u, v) / 255) * much; if (f > 0) for (let q = 0; q < 3; q++) out[o + q] += (colour[q] - out[o + q]) * f;
  }
}
const box = (out, W, H, [x, y, w, h], colour, much = 1) => { for (let j = Math.max(0, Math.round(y)); j < Math.min(H, y + h); j++) for (let i = Math.max(0, Math.round(x)); i < Math.min(W, x + w); i++) for (let q = 0; q < 3; q++) { const o = (j * W + i) * 3 + q; out[o] += (colour[q] - out[o]) * much; } };
// A made-up station's mark: a ring with a star in it.
const LOGO = (() => { const w = 64; const a = Buffer.alloc(w * w); for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const dx = x - 31.5; const dy = y - 31.5; const r = Math.hypot(dx, dy); const t = Math.atan2(dy, dx); if ((r > 25 && r < 31) || r < 9 + 9 * Math.cos(5 * t + Math.PI / 2) ** 2) a[y * w + x] = 255; } return { w, h: w, a }; })();

export const KINDS = ['subtitles over a pan', 'subtitles, by hand', 'subtitles, camera stands', 'title, by hand', 'title, camera stands', 'name over cuts', 'caption in a box, slow', 'words on a card', 'words all along, camera stands',
  'sign in a pan', 'sign, by hand', 'sign in a zoom', 'shirt', 'sign, camera stands', 'sign, somebody passes', 'sign, the light changes', 'sign, the camera follows', 'no words', 'sign and subtitles',
  'logo over cuts', 'logo, by hand', 'faint logo over cuts', 'no logo over cuts', 'bars above and below', 'bars left and right', 'upright in black', 'window in a blurred frame', 'dark, no bars', 'bars and subtitles', 'one shot of four in bars', 'a screen on black', 'black along two sides',
  'quick subtitles', 'title among signs', 'title that slides in'];

// One drawing of each kind: { kind, spec, codec, truth: { text: [{ kind, words, from_s, to_s, maybe }], logo, picture } }.
// maybe: nothing in the clip tells, so that it cannot be told is right too.
export function markedClip(kind, round, folder, { size = [640, 360] } = {}) {
  const n = KINDS.indexOf(kind); const seed = 1000 * (n + 1) + round * 37; const r = mulberry(seed); const pick = (list) => list[Math.floor(r() * list.length)]; const [W, H] = size; const rate = pick([24, 25, 30]); const u = H / 360;
  const at = (k = 0, w) => place(seed + k * 11, w ?? pick(['land', 'street', 'room', 'street'])); const people = (k = 1) => walkers(seed + 5, k, { speed: 0.15, size: 0.5 });
  const pan = () => CAMERA.pan({ x: 0.35, vx: 0.02 + r() * 0.05, vy: (r() - 0.5) * 0.01 }); const hand = (shake = 0.008 + r() * 0.012) => CAMERA.hand({ seed: seed + 3, shake }); const still = () => CAMERA.still({ x: 0.4 + r() * 0.2 }); const s = (x) => Math.round(x * rate);
  const white = [250, 250, 248]; const colour = pick([white, white, [250, 220, 60]]); const font = Math.floor(r() * FONTS.length); const line = u;
  const draw = (t, px, f = font) => wordsDrawn(folder, [[t, Math.round(px), f]])[0]; const text = []; const parts = [];
  // Words put on, from a time to a time.
  const put = (t, px, y, from, to, { x = null, look = {}, back = null, maybe = false } = {}) => { const m = draw(t, px); const X = Math.round(x === null ? (W - m.w) / 2 : x < 0 ? W + x * W - m.w : x * W); const Y = Math.round(y * H); parts.push((out, f) => { if (f < s(from) || f >= s(to)) return; if (back) box(out, W, H, [X - 8 * u, Y - 2 * u, m.w + 16 * u, m.h + 4 * u], back); lay(out, W, H, m, X, Y, colour, { line, ...look }); }); text.push({ kind: 'put on', words: t, from_s: from, to_s: to, ...(maybe ? { maybe } : {}) }); };
  const subtitles = (from = 0.3, y = 0.86) => { let t = from; for (let k = 0; k < 3; k++) { const d = 1.1 + r() * 0.6; put(pick(SAID), 19 * u, y, t, t + d); t += d + r() * 0.5; } return t + 0.4; };
  // A sign painted on the place: a board with words, seen from somewhere near the middle.
  const sign = (pl, { x = 0.5, y = 0.5, size: px = 44, maybe = false } = {}) => { const t = pick(SIGNS); const m = draw(t, px); const X = Math.round(x * pl.w - m.w / 2 + (r() - 0.5) * 60); const Y = Math.round(y * pl.h - m.h / 2 + (r() - 0.5) * 60); const dark = r() < 0.5; const board = dark ? [30 + r() * 60, 40 + r() * 60, 60 + r() * 60] : [215, 205 + r() * 30, 180 + r() * 40]; const f = new Float32Array(pl.rgb); box(f, pl.w, pl.h, [X - 24, Y - 12, m.w + 48, m.h + 24], board); lay(f, pl.w, pl.h, m, X, Y, dark ? [240, 235, 220] : [40, 30, 50], {}); for (let i = 0; i < f.length; i++) pl.rgb[i] = f[i]; text.push({ kind: 'in the scene', words: t, from_s: 0, to_s: 99, ...(maybe ? { maybe } : {}) }); return pl; };
  const spec = { rate, size, seed, shots: [], noise: 2.5 }; let picture = null; let logo = null; let codec; const shot = (pl, camera, seconds, more = {}) => spec.shots.push({ place: pl, camera, frames: s(seconds), ...more }); const four = (more) => { for (let k = 0; k < 4; k++) shot(at(k), k % 2 ? pan() : hand(), 1.4 + r() * 0.8, more?.(k)); };
  const mark = (much) => { const k = (0.55 + r() * 0.35) * u; const m = LOGO; const [cx, cy] = pick([[0.04, 0.05], [null, 0.05], [null, null], [0.04, null]]); const X = Math.round(cx === null ? W * 0.96 - 64 * k : cx * W); const Y = Math.round(cy === null ? H * 0.94 - 64 * k : cy * H); parts.push((out) => lay(out, W, H, m, X, Y, white, { k, much })); logo = { x: X / W, y: Y / H, w: (64 * k) / W, h: (64 * k) / H }; };
  switch (kind) {
    case 'subtitles over a pan': shot(at(), pan(), subtitles()); break;
    case 'subtitles, by hand': shot(at(), hand(), subtitles(), { people: people() }); break;
    case 'subtitles, camera stands': shot(at(), still(), subtitles(), { people: people(2) }); break;
    case 'title, by hand': put(pick(TITLES), 46 * u, 0.42, 1, 3.4); shot(at(), hand(), 4.6); break;
    case 'title, camera stands': put(pick(TITLES), 46 * u, 0.42, 1, 3.4); shot(at(), still(), 4.6, { people: people() }); break;
    case 'name over cuts': put(pick(NAMES), 16 * u, r() < 0.5 ? 0.05 : 0.88, 0, 99, { x: r() < 0.5 ? 0.04 : -0.04, look: { much: 0.75, line: 0 } }); four(); break;
    case 'caption in a box, slow': put(pick(SAID), 20 * u, 0.8, 0, 99, { back: [12, 12, 14], look: { line: 0 } }); shot(at(), hand(0.004), 5); break;
    case 'words on a card': { const plain = { w: 1500, h: 860, rgb: new Uint8ClampedArray(1500 * 860 * 3).fill(r() < 0.6 ? 6 : 238) }; const dark = plain.rgb[0] < 100; shot(at(), pan(), 1.5); shot(plain, still(), 2); shot(at(1), hand(), 1.5); put(pick(TITLES), 40 * u, 0.44, 1.5, 3.5, { look: dark ? { line: 0 } : { line: 0 } }); if (!dark) parts.splice(0, 1, ((m) => (out, f) => { if (f >= s(1.5) && f < s(3.5)) lay(out, W, H, m, (W - m.w) / 2, 0.44 * H, [20, 20, 24], {}); })(draw(text[0].words, 40 * u))); break; }
    case 'words all along, camera stands': put(pick(TITLES), 34 * u, 0.7, 0, 99, { maybe: true }); shot(at(), still(), 4, { people: people() }); break;
    case 'sign in a pan': shot(sign(at(), { x: 0.42 }), pan(), 4); break;
    case 'sign, by hand': shot(sign(at()), hand(), 4, { people: people() }); break;
    case 'sign in a zoom': shot(sign(at()), CAMERA.pan({ x: 0.5, vx: 0, sees: 0.62, zoom: 0.05 + r() * 0.08 }), 4); break;
    case 'shirt': { const t = pick(SHIRTS); const m = draw(t, 26 * u); const who = { x: 0.2 + r() * 0.15, y: 0.62, vx: 0.09 + r() * 0.08, size: 0.85, colour: [40 + r() * 60, 60 + r() * 60, 110 + r() * 60], sway: r() * 6 }; parts.push((out, f) => { const q = f / rate; lay(out, W, H, m, (who.x + who.vx * q) * W - m.w * 0.4, (who.y + 0.01 * Math.sin(q * 7 + who.sway)) * H - 8 * u, [235, 235, 230], { k: 0.8 }); }); text.push({ kind: 'in the scene', words: t, from_s: 0, to_s: 99 }); shot(at(), r() < 0.5 ? still() : hand(), 4, { people: [who] }); break; }
    case 'sign, camera stands': shot(sign(at(), { maybe: true }), CAMERA.still({}), 4, { people: people() }); break;
    case 'sign, somebody passes': shot(sign(at(), { maybe: true }), CAMERA.still({}), 4, { people: [{ x: -0.1, y: 0.55, vx: 0.32, size: 1.1, colour: [60, 50, 70], sway: 0 }, { x: 1.2, y: 0.6, vx: -0.3, size: 0.9, colour: [150, 60, 50], sway: 1 }] }); break;
    case 'sign, the light changes': shot(sign(at(), { maybe: true }), CAMERA.still({}), 4, { light: r() < 0.5 ? LIGHT.drift({ to: 0.45, over: 3 }) : LIGHT.flash([[s(1.5), s(1.5) + 4], [s(2.8), s(2.8) + 5]]) }); break;
    case 'sign, the camera follows': { const t = pick(SIGNS); const m = draw(t, 24 * u); const shake = CAMERA.hand({ seed: seed + 9, shake: 0.012 }); parts.push((out, f) => { const c = shake(f / rate); const X = W * (0.5 + (c.x - 0.5) * 1.6) - m.w / 2; const Y = H * (0.5 + (c.y - 0.5) * 1.6); box(out, W, H, [X - 60 * u, Y - 34 * u, m.w + 120 * u, 96 * u], [180, 40, 36]); lay(out, W, H, m, X, Y, [240, 235, 220], {}); }); text.push({ kind: 'in the scene', words: t, from_s: 0, to_s: 99 }); shot(at(0, 'street'), CAMERA.pan({ x: 0.3, vx: 0.09 }), 4); break; }
    case 'no words': shot(at(0, 'street'), pan(), 2, { people: people(3) }); shot(at(1, 'street'), hand(), 2); break;
    case 'sign and subtitles': shot(sign(at(), { y: 0.42 }), hand(), subtitles()); break;
    case 'logo over cuts': four(); mark(1); break;
    case 'logo, by hand': shot(at(), pan(), 6); mark(0.9); break;
    case 'faint logo over cuts': four(); mark(0.4); break;
    case 'no logo over cuts': four((k) => ({ people: people(k) })); picture = null; break;
    case 'bars above and below': four(); picture = { x: 0, w: 1, h: 1 / (pick([2.35, 2.39, 2, 1.85]) / (16 / 9)) }; picture.y = (1 - picture.h) / 2; break;
    case 'bars left and right': four(); picture = { y: 0, h: 1, w: pick([4 / 3, 1, 1.5]) / (16 / 9) }; picture.x = (1 - picture.w) / 2; break;
    case 'upright in black': shot(at(), hand(), 4); picture = { y: 0, h: 1, w: 9 / 16 / (16 / 9) }; picture.x = (1 - picture.w) / 2; break;
    case 'window in a blurred frame': { const upright = r() < 0.7; spec.size = upright ? [2 * Math.round(H * 9 / 32), H] : [W, H]; shot(at(), hand(), 4); const [ow, oh] = upright ? [W, H] : [2 * Math.round(H * 9 / 32), H]; const fg = upright ? 'null' : `scale=${ow}:-2`; codec = ['-filter_complex', `[0:v]split[a][b];[a]scale=${ow}:${oh}:force_original_aspect_ratio=increase,crop=${ow}:${oh},gblur=sigma=${12 * u},eq=brightness=-0.05[bg];[b]${fg}[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20']; picture = upright ? { y: 0, h: 1, w: spec.size[0] / W, x: (1 - spec.size[0] / W) / 2, window: true } : { x: 0, w: 1, h: (ow * H / W) / oh, window: true }; if (!upright) picture.y = (1 - picture.h) / 2; break; }
    case 'dark, no bars': { const pl = place(seed, 'street', { palette: 3 }); for (let y = 0; y < pl.h; y++) for (let x = 0; x < pl.w; x++) if (y < pl.h * (0.36 + 0.03 * Math.sin(x / 90) + 0.02 * Math.sin(x / 23))) for (let q = 0; q < 3; q++) pl.rgb[(y * pl.w + x) * 3 + q] = 3; shot(pl, hand(), 4, { people: people() }); break; }
    case 'bars and subtitles': four(); picture = { x: 0, w: 1, h: 1 / (2.39 / (16 / 9)) }; picture.y = (1 - picture.h) / 2; subtitles(0.3, 0.885); break;
    case 'one shot of four in bars': four(); picture = { x: 0, w: 1, h: 0.76, y: 0.12, only: 2 }; break;
    // A thing with straight sides that stands before black, and a picture that is black along two sides: neither was put on.
    case 'a screen on black': four(); parts.push((out) => { const [x, y, w, h] = [W * 0.26, H * 0.09, W * 0.48, H * 0.82].map(Math.round); const b = y + h; const a = Math.round(W * 0.2); for (const c of [[0, 0, W, y], [0, y, x, h], [x + w, y, W, h], [0, b, a, H], [W - a, b, W, H], [0, Math.round(H * 0.95), W, H]]) box(out, W, H, c, [0, 0, 0]); }); break;
    case 'black along two sides': four(); parts.push((out) => { box(out, W, H, [0, 0, W, Math.round(H * 0.045)], [0, 0, 0]); box(out, W, H, [Math.round(W * 0.978), 0, W, H], [0, 0, 0]); }); break;
    // Lines that are gone before a third look; a title that stands right by a sign while the sign goes on; one that comes in from the side.
    case 'quick subtitles': { let t = 0.2; for (let k = 0; k < 9; k++) { const d = 0.55 + r() * 0.25; put(SAID[(k * 5 + round) % SAID.length], 19 * u, 0.86, t, t + d); t += d + r() * 0.1; } shot(at(), hand(), t + 0.3, { people: people() }); break; }
    case 'title among signs': put(TITLES[round % TITLES.length], 30 * u, 0.36, 0.6, 3.6); shot(sign(sign(at(), { x: 0.44, y: 0.56, size: 34 }), { x: 0.7, y: 0.58, size: 32 }), CAMERA.hand({ seed: seed + 3, shake: 0.012, vx: 0.045 }), 4.4); break;
    case 'title that slides in': { const t = pick(TITLES); const m = draw(t, 40 * u); const Y = Math.round(0.44 * H); parts.push((out, f) => { const q = f / rate - 0.6; if (q < 0 || q > 3) return; const e = Math.min(1, q / 0.5); lay(out, W, H, m, Math.round(-m.w + ((W + m.w) / 2) * e * (2 - e)), Y, colour, { line }); }); text.push({ kind: 'put on', words: t, from_s: 0.6, to_s: 3.6 }); shot(at(), hand(), 4.4); break; }
    default: throw new Error(`no such clip: ${kind}`);
  }
  // The bars are under the words, over the picture.
  const spans = []; let f0 = 0; for (const x of spec.shots) { spans.push([f0, f0 + x.frames]); f0 += x.frames; }
  if (picture && !picture.window) parts.unshift((out, f) => { if (picture.only !== undefined && !(f >= spans[picture.only][0] && f < spans[picture.only][1])) return; const [x, y, w, h] = [picture.x * W, picture.y * H, picture.w * W, picture.h * H]; box(out, W, H, [0, 0, W, Math.round(y)], [0, 0, 0]); box(out, W, H, [0, Math.round(y + h), W, H], [0, 0, 0]); box(out, W, H, [0, 0, Math.round(x), H], [0, 0, 0]); box(out, W, H, [Math.round(x + w), 0, W, H], [0, 0, 0]); });
  if (parts.length) spec.over = (out, f) => { for (const p of parts) p(out, f); };
  const length = f0 / rate; for (const t of text) t.to_s = Math.min(t.to_s, length);
  if (picture?.only !== undefined) { const [a, b] = spans[picture.only]; picture.from_s = a / rate; picture.to_s = b / rate; }
  return { kind, spec, codec, truth: { text, logo, picture }, length };
}
export async function writeMarked(file, clip) { const out = await writeClip(file, clip.spec, clip.codec ? { codec: clip.codec } : {}); return { ...clip, ...out, truth: clip.truth, cuts: out.truth }; }

// What was read of a clip against what is on it. For each word: right, not told (nothing in the clip had to tell it apart
// where maybe is set, and that is right too), wrong, or missed. found: { text, words, logos, pictures } of clip-marks.mjs.
export function scoreMarks(found, truth, sameWords) {
  const out = { words: { right: 0, untold: 0, wrong: 0, missed: 0, made_up: 0 }, logo: { right: 0, missed: 0, made_up: 0 }, picture: { right: 0, missed: 0, wrong: 0, made_up: 0 }, bad: [] }; const used = new Set();
  // What was read belongs to the words on the clip that it is most like: "for me at" is of "Wait for me at the gate", not of "PLATFORM".
  const plain = (v) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); const partOf = (a, b) => plain(b).includes(plain(a));
  for (const t of truth.text) {
    const like = found.words.filter((w) => sameWords(w.words, t.words) >= 0.55 && (partOf(w.words, t.words) || !truth.text.some((o) => partOf(w.words, o.words))) && w.in_s <= t.to_s + 0.6 && w.out_s >= t.from_s - 0.6); for (const w of like) used.add(w); const kinds = like.map((w) => found.text[w.text].kind);
    if (!like.length) { out.words.missed++; out.bad.push(`missed "${t.words}"`); continue; } const wrong = t.kind === 'put on' ? 'in the scene' : 'put on';
    if (kinds.includes(wrong)) { out.words.wrong++; out.bad.push(`"${t.words}" is ${t.kind}, told as ${wrong} (${found.text[like[kinds.indexOf(wrong)].text].told.join(', ')})`); } else if (kinds.includes(t.kind)) out.words.right++; else { out.words[t.maybe ? 'right' : 'untold']++; if (!t.maybe) out.bad.push(`"${t.words}" is ${t.kind}: not told`); }
  }
  for (const w of found.words) if (!used.has(w) && !truth.text.some((t) => sameWords(w.words, t.words) >= 0.3)) { out.words.made_up++; out.bad.push(`read "${w.words}" (${found.text[w.text].kind}) where no words are`); }
  const share = (a, b) => { const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x); const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return x > 0 && y > 0 ? (x * y) / (a.w * a.h + b.w * b.h - x * y) : 0; };
  const [logo] = found.logos; if (truth.logo) { if (logo && share(logo.box, truth.logo) > 0.4) out.logo.right++; else { out.logo.missed++; out.bad.push(`logo missed${logo ? `, ${JSON.stringify(logo)} told` : ''}`); } } else if (logo) { out.logo.made_up++; out.bad.push(`a logo told: ${JSON.stringify(logo)}`); }
  const p = found.pictures; if (truth.picture) { const q = p[0]; const near = q && p.length === 1 && ['x', 'y', 'w', 'h'].every((k) => Math.abs(q.box[k] - truth.picture[k]) < 0.012) && (q.kind === 'a window in a blurred frame') === Boolean(truth.picture.window) && (truth.picture.only === undefined || (q.in_s >= truth.picture.from_s - 0.05 && q.out_s <= truth.picture.to_s + 0.05)); if (near) out.picture.right++; else { out.picture[q ? 'wrong' : 'missed']++; out.bad.push(`picture ${JSON.stringify(truth.picture)}, told ${JSON.stringify(p)}`); } } else if (p.length) { out.picture.made_up++; out.bad.push(`bars told: ${JSON.stringify(p)}`); }
  return out;
}
