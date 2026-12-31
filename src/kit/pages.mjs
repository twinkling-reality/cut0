// Picture pages: stills of many clips on one picture, in the order they are given, each clip under its name and each still
// with its second in the clip, so that a whole shoot is seen in a few looks. `cut0 kit begin` makes them of the footage, and
// a cut that is made gets one of its own shots, by the clock of the film. A sheet of one clip is sheets.mjs.
//
// A page is as large as an agent sees a picture without it being made smaller. How many stills a clip gets follows from how
// much there is: as many as fit on a few pages, and where the clips alone are too many for that, one each, smaller. What the
// person holds back is on none, and a page that shows a second they hold back since is taken away.
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SMALL, ffmpeg } from '../media.mjs';
import { rgbOf } from '../on-chip.mjs';
import { digits, plate } from './clock.mjs';

const execFileP = promisify(execFile);
const LABELS = fileURLToPath(new URL('./label-glyphs.js', import.meta.url));
export const PAGE = Object.freeze({ w: 1948, h: 1880 }); // about 3.7 million dots, which is not made smaller
export const MOST_PAGES = 4;
const GAP = 4; const BAR = 3; // between stills, and the line over the stills of one clip
// How large a still is: the box it is put in, wide and upright, and the type of a name over it.
const SIZES = { large: { wide: [320, 180], upright: [158, 281], type: 17 }, middle: { wide: [240, 135], upright: [118, 210], type: 14 }, small: { wide: [212, 119], upright: [104, 185], type: 12 } };
const sizeOf = (size) => SIZES[size] ?? size;
const EVERY = [1, 1.5, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 60, 120, 300, 600]; // seconds from one still to the next
const MOST_OF_ONE = 8; // stills of one clip, however long
const AT_ONCE = 4; const NEAR_S = 0.5;
// A still is very dark where half of it is darker than this and something is in it all the same, of 255. Lifted, it is made
// about as light as LIFT_TO at the middle, at most LIFT_MOST in its strongest colour, and from KEPT_FROM on it stays as it is.
const DARK = 40; const BLACK = 14; const LIFT_TO = 95; const LIFT_MOST = 145; const MOST_LIFT = 6; const KEPT_FROM = 217; const LIFTED = 'Lifted';
const COLOURS = [[96, 170, 255], [255, 176, 64]]; // of the line over a clip's stills, by turns
const MADE_BY = 2; // counts up when a page is made in another way

const r1 = (x) => Math.round(x * 10) / 10;
const upright = (c) => c.height > c.width;

// n seconds of a clip, each in the middle of its share of what may be seen.
export function secondsOf({ seconds, hold = null }, n, round = r1) {
  const open = []; let at = 0; for (const [a, b] of [...(hold ?? [])].sort((x, y) => x[0] - y[0])) { if (a > at) open.push([at, a]); at = Math.max(at, b); }
  if (seconds > at) open.push([at, seconds]); const all = open.reduce((s, [a, b]) => s + b - a, 0); if (!(all > 0)) return [];
  return Array.from({ length: n }, (_, i) => { let left = ((i + 0.5) / n) * all; for (const [a, b] of open) { if (left < b - a) { const t = round(a + left); return t >= a && t < b ? t : a + left; } left -= b - a; } return round(open.at(-1)[0]); });
}

// How the stills lie on pages: [{ rows: [{ y, h, cells: [{ clip, t, x, w, h, first, wide }] }] }]. A clip goes on in the
// next line under its name again; clips held upright and wide ones share no line. w: how wide a page may be.
export function layPages(list, { size = 'large', w: across = PAGE.w } = {}) {
  const s = sizeOf(size); const name = s.type + 8; const pages = []; let page = null; let row = null; let y = 0; let x = 0;
  const line = (tall) => {
    const h = (tall ? s.upright : s.wide)[1]; const high = name + h + GAP * 2;
    if (!page || y + high > PAGE.h) { page = { rows: [], h: 0 }; pages.push(page); y = 0; }
    row = { y, h, tall, cells: [] }; page.rows.push(row); y += high; page.h = y; x = 0;
  };
  for (const { clip, times } of list) {
    const tall = upright(clip); const w = (tall ? s.upright : s.wide)[0]; let head = null; const long = times.length * (w + GAP) - GAP; if (clip.begins || (clip.together && row && x && x + long > across && long <= across)) row = null;
    for (const t of times) {
      if (!row || row.tall !== tall || x + w > across) { line(tall); head = null; }
      const cell = { clip, t, x, w, h: row.h, first: !head, wide: w }; if (head) head.wide = x + w - head.x; else head = cell;
      row.cells.push(cell); x += w + GAP;
    }
  }
  return pages;
}

// How far to the right the stills of a page go.
const wideOf = (page) => Math.max(...page.rows.flatMap((r) => r.cells.map((c) => c.x + c.w)));
// The largest stills with which all of a list goes on one page, for a look at a few clips closely: { list, size, w }, w: how wide that page is.
// All are of one size, wide ones and upright ones each in the shape of its clips, and none is larger than the clips themselves are (most, else
// width and height). null where not even middle ones fit. Clips begin a line each, but where they are clearly larger beside each other.
export function fillPage(list) {
  const shape = (tall, usual) => { const of = list.filter((x) => upright(x.clip) === tall).map((x) => x.clip.width / x.clip.height); return of.length ? Math.max(...of) : usual; };
  const [flat, tall] = [shape(false, 16 / 9), shape(true, 9 / 16)]; const most = Math.max(...list.map(({ clip }) => clip.most ?? Math.max(clip.width, clip.height)));
  const down = (x) => Math.max(2, Math.floor(x / 2) * 2); const at = (long) => { const high = (long * 281) / 320; return { wide: [down(long), down(long / flat)], upright: [down(high * tall), down(high)], type: long < 320 ? SIZES.middle.type : SIZES.large.type }; };
  const top = Math.min(2140, Math.max(320, list.some((x) => !upright(x.clip)) ? most : (most * 320) / 281));
  // As narrow as it goes with these stills: the same rows with no empty end cost less to look at.
  const narrow = (of, size) => { const step = Math.max(...of.map((x) => size[upright(x.clip) ? 'upright' : 'wide'][0])) + GAP; for (let w = step - GAP; w < PAGE.w; w += step) if (layPages(of, { size, w }).length === 1) return w; return PAGE.w; };
  const largest = (of) => { for (let long = down(top); long >= 240; long -= 4) { const size = at(long); if (Math.max(size.wide[0] * of.some((x) => !upright(x.clip)), size.upright[0] * of.some((x) => upright(x.clip))) > PAGE.w) continue; const laid = layPages(of, { size }); if (laid.length === 1 && laid[0].h <= PAGE.h) { const w = narrow(of, size); return { list: of, long, size, w: Math.ceil(wideOf(layPages(of, { size, w })[0]) / 2) * 2 }; } } return null; };
  const apart = largest(list.map((x) => ({ ...x, clip: { ...x.clip, begins: true } }))); const beside = list.length > 1 ? largest(list.map((x) => ({ ...x, clip: { ...x.clip, begins: false } }))) : null;
  return beside && beside.long > (apart?.long ?? 0) * 1.15 ? beside : apart;
}

// Which stills of which clips, so that they fit on the pages there may be: { list: [{ clip, times }], size, every_s, one_in }.
// one_in: where there are too many clips to show one still of each, every how many-th is there.
export function choose(clips, { most = MOST_PAGES } = {}) {
  const with_ = (count) => clips.map((clip) => ({ clip, times: clip.times ?? secondsOf(clip, count(clip)) })).filter((x) => x.times.length);
  const fits = (list, size) => layPages(list, { size }).length <= most;
  if (clips.every((c) => c.times)) { const list = with_(); return { list, size: fits(list, 'large') ? 'large' : 'small', every_s: null, one_in: 1 }; }
  for (const every of EVERY) { const list = with_((c) => Math.min(MOST_OF_ONE, Math.max(2, Math.ceil(c.seconds / every - 1e-6)))); if (fits(list, 'large')) return { list, size: 'large', every_s: every, one_in: 1 }; }
  const one = with_(() => 1); for (const size of ['large', 'small']) if (fits(one, size)) return { list: one, size, every_s: null, one_in: 1 };
  for (let k = 2; ; k++) { const list = one.filter((_, i) => i % k === 0); if (fits(list, 'small')) return { list, size: 'small', every_s: null, one_in: k }; }
}

// The still of a cell, by going to its second: from the copy that plays where there is one, which is quicker to go into.
// Where the clip is over by then, a little earlier. A second that is held back is not even read.
async function still({ clip, t, w, h }) {
  const hold = clip.hold ?? [];
  for (const at of [t, Math.max(0, t - 0.5)]) {
    if (hold.some(([a, b]) => at >= a && at < b)) continue;
    const long = Math.min(NEAR_S, Math.min(Infinity, ...hold.map(([a]) => a).filter((a) => a > at)) - at);
    // A still larger than the small copy is taken from what is finer, where there is such a file. None is made larger than its clip.
    const less = Math.min(1, (clip.most ?? Infinity) / Math.max(w, h)); const box = [w, h].map((x) => Math.max(2, Math.floor((x * less) / 2) * 2));
    for (const file of clip.fine && Math.max(...box) > SMALL * 1.1 ? [clip.fine, clip.input] : [clip.input]) { const got = await rgbOf(file, { first: ['-ss', at.toFixed(6), '-t', long.toFixed(6)], box }).catch((e) => { if (file === clip.input) throw e; return null; }); if (got) return got; }
  }
  return null;
}

// How dark a picture is: { dark, middle }, by its brightness as it is shown.
function lightOf({ rgb }) {
  const n = new Uint32Array(256); let of = 0; for (let i = 0; i + 2 < rgb.length; i += 3) { n[(rgb[i] * 54 + rgb[i + 1] * 183 + rgb[i + 2] * 19) >> 8]++; of++; }
  const at = (share) => { let left = of * share; for (let k = 0; k < 256; k++) { left -= n[k]; if (left < 0) return k; } return 255; };
  const middle = at(0.5); return { dark: middle < DARK && at(0.98) >= BLACK, middle };
}
// Its dark parts lighter. Each dot goes by the strongest of its three colours, and all three are made lighter by the same factor: its colour
// stays, and none of them is pushed to its end, where what was to be seen in it would go flat. What is brighter comes out brighter, always.
// middle: its brightness at the middle. A picture in one strong colour looks darker than that colour is, so it is lifted by more.
export function lifted(pic, middle) {
  const n = new Uint32Array(256); const strong = (i) => Math.max(pic.rgb[i], pic.rgb[i + 1], pic.rgb[i + 2]); for (let i = 0; i + 2 < pic.rgb.length; i += 3) n[strong(i)]++;
  let left = pic.rgb.length / 6; let m = 0; while (m < 255 && (left -= n[m]) >= 0) m++; m = Math.max(2, m);
  const to = Math.max(m, Math.min(LIFT_MOST, MOST_LIFT * m, LIFT_TO * Math.sqrt(m / Math.max(1, Math.min(m, middle))))); const [x, t] = [m / KEPT_FROM, to / KEPT_FROM]; const bend = t > x ? (t - x) / (x * (1 - t)) : 0;
  // From black up to the middle and on to what is kept, half as a line with a knee and half as a bow: never level.
  const by = Float64Array.from({ length: 256 }, (_, v) => { if (!v || v >= KEPT_FROM) return 1; const y = v / KEPT_FROM; const knee = v <= m ? (to * v) / m : to + ((KEPT_FROM - to) * (v - m)) / (KEPT_FROM - m); return Math.min(MOST_LIFT, (knee + (KEPT_FROM * y * (1 + bend)) / (1 + bend * y)) / 2 / v); });
  const rgb = Buffer.alloc(pic.rgb.length); for (let i = 0; i + 2 < rgb.length; i += 3) { const g = by[strong(i)]; for (let c = 0; c < 3; c++) rgb[i + c] = Math.round(pic.rgb[i + c] * g); }
  return { ...pic, rgb };
}

// labels: { h, w, wide, pixels } drawn once for all pages.
async function labelsFor(texts, size, dir) {
  const [ask, png, raw] = ['labels.json', 'labels.png', 'labels.raw'].map((n) => path.join(dir, n)); const wide = PAGE.w;
  fs.writeFileSync(ask, JSON.stringify({ size, wide, labels: texts }));
  const { stdout } = await execFileP('/usr/bin/osascript', ['-l', 'JavaScript', LABELS, ask, png], { timeout: 20000 }); const { h, w } = JSON.parse(stdout);
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'rgba', raw]);
  return { h, w, wide, pixels: fs.readFileSync(raw), at: new Map(texts.map((t, i) => [t, i])) };
}

async function draw(page, output, { drawn, labels, size, dir, atOnce, light = null, w = PAGE.w }) {
  const [W, H] = [w, Math.ceil(page.h / 2) * 2]; const out = Buffer.alloc(W * H * 3, 18); const name = sizeOf(size).type + 8; let made = 0; let dark = 0;
  const cells = page.rows.flatMap((row) => row.cells.map((c, i) => ({ ...c, y: row.y, n: i }))); const left = [...cells];
  const put = (x, y, grey, alpha) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const at = (y * W + x) * 3; for (let c = 0; c < 3; c++) out[at + c] = Math.round(grey * alpha + out[at + c] * (1 - alpha)); };
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let c = left.shift(); c; c = left.shift()) {
      const top = c.y + name + GAP; let pic = await still(c).catch(() => null); if (!pic) continue; made++;
      const how = light && lightOf(pic); if (how?.dark) { dark++; if (light === 'lift') pic = lifted(pic, how.middle); }
      const x0 = c.x + Math.floor((c.w - pic.w) / 2);
      for (let y = 0; y < Math.min(c.h, pic.h); y++) pic.rgb.copy(out, ((top + y) * W + x0) * 3, y * pic.w * 3, (y * pic.w + Math.min(pic.w, W - x0)) * 3);
      const p = plate(String(c.said ?? c.clip.said?.(c.t) ?? c.t), drawn);
      for (let y = 0; y < p.height; y++) for (let x = 0; x < Math.min(p.width, c.w); x++) { const at = (y * p.width + x) * 2; if (p.pixels[at + 1]) put(x0 + GAP + x, top + GAP + y, p.pixels[at], p.pixels[at + 1] / 255); }
      if (how?.dark && light === 'lift') {
        const i = labels.at.get(LIFTED); const wide = labels.w[i]; const [x1, y1] = [x0 + Math.min(c.w, pic.w) - wide - GAP * 3, top + GAP];
        for (let y = -1; y < labels.h; y++) for (let x = -GAP; x < wide + GAP; x++) { put(x1 + GAP + x, y1 + y, 0, 0.6); const a = y >= 0 && x >= 0 && x < wide ? labels.pixels[((i * labels.h + y) * labels.wide + x) * 4 + 3] : 0; if (a) put(x1 + GAP + x, y1 + y, 255, a / 255); }
      }
    }
  }));
  for (const c of cells.filter((x) => x.first)) {
    const colour = COLOURS[c.clip.n % 2]; for (let y = 0; y < BAR; y++) for (let x = c.x; x < Math.min(W, c.x + c.wide); x++) for (let k = 0; k < 3; k++) out[((c.y + name + y - 1) * W + x) * 3 + k] = colour[k];
    const i = labels.at.get(c.clip.label); const wide = Math.min(labels.w[i], c.wide - 2);
    for (let y = 0; y < labels.h && y < name - 1; y++) for (let x = 0; x < wide; x++) { const a = labels.pixels[((i * labels.h + y) * labels.wide + x) * 4 + 3]; if (a) put(c.x + 1 + x, c.y + 1 + y, 255, a / 255); }
  }
  if (!made) return { made, dark };
  const raw = path.join(dir, `${path.basename(output)}.rgb`); fs.mkdirSync(path.dirname(output), { recursive: true });
  try {
    fs.writeFileSync(raw, out); const half = `${output}.part.jpg`;
    await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-video_size', `${W}x${H}`, '-i', raw, '-frames:v', '1', '-q:v', '3', '-update', '1', half]);
    fs.renameSync(half, output);
  } finally { fs.rmSync(raw, { force: true }); }
  return { made, dark };
}

// What was made is written down beside it: by page what it shows, so that one that stands is not made again.
const KEPT = '.pages.json';
const readKept = (folder) => { try { const v = JSON.parse(fs.readFileSync(path.join(folder, KEPT), 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
const writeKept = (folder, kept) => { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, KEPT), `${JSON.stringify(kept)}\n`); };
// Takes away every page in a folder that shows a second which the person holds back by now. held(media): true, stretches or
// null. A still shows the first picture from its second on: one just before a stretch goes too, unless the page was made with
// that stretch known.
export function dropHeld(folder, held) {
  const kept = readKept(folder); let gone = 0;
  const showsHeld = ([media, times, knew = null]) => { const h = held(media); if (!Array.isArray(h)) return h === true; const near = JSON.stringify(h) === JSON.stringify(knew) ? 0 : NEAR_S; return times.some((t) => h.some(([a, b]) => t >= a - near && t < b)); };
  for (const [file, p] of Object.entries(kept)) if ((p.shows ?? []).some(showsHeld)) { fs.rmSync(path.join(folder, path.basename(file)), { force: true }); delete kept[file]; gone++; }
  if (gone) writeKept(folder, kept); return gone;
}

// Takes away the pages whose name begins so, once nobody needs them any more.
export function dropPages(folder, begins) {
  const kept = readKept(folder); const gone = Object.keys(kept).filter((f) => f.startsWith(begins)); for (const f of gone) { fs.rmSync(path.join(folder, path.basename(f)), { force: true }); delete kept[f]; } if (gone.length) writeKept(folder, kept); return gone.length;
}

// clips: [{ label, media, input, seconds, hold, width, height, times?, said?, shown?, knew?, begins?, together?, fine?, most? }]; fine: a file with more to see than input, for large stills; most: how long the longer side of a still may be; begins: true where a new
// line is begun for it, together: true where its stills are not to be parted by the end of a line; size: how large the stills are, by name or as fillPage gives it with w, where every clip brings its times; said(t): what stands on a still in place
// of its second; shown(t): which second of its media a still shows, where the input is another movie, and knew: what is held
// back of that media; name: what the pages are called, all-1.jpg, all-2.jpg.
// source(t): { media, at } in place of shown, where the stills of one input are of several media. light: 'tell' to say of each page how many of its
// stills are very dark (dark), 'lift' to show those lighter too, with "Lifted" on each.
// atOnce: how many stills are read at the same time. until: the moment by which it is to end: what is not made by then is made the next time it is asked for.
// Gives { pages: [{ file, from, to, stills }], left: how many are still to be made, every_s, one_in, size }.
export async function pagesOf(clips, folder, { name = 'all', until = Infinity, most = MOST_PAGES, size = null, atOnce = AT_ONCE, light = null, w = null } = {}) {
  const all = clips.map((c, n) => ({ ...c, n })); const chosen = size ? { list: all.map((clip) => ({ clip, times: clip.times })), size, every_s: null, one_in: 1 } : choose(all, { most }); const laid = layPages(chosen.list, { size: chosen.size, ...(w ? { w } : {}) }); const kept = readKept(folder);
  const files = laid.map((page, i) => {
    const cells = page.rows.flatMap((r) => r.cells); const shows = []; for (const c of cells) { const { media, at } = c.clip.source?.(c.t) ?? { media: c.clip.media, at: c.clip.shown?.(c.t) ?? c.t }; const last = shows.at(-1); if (last?.[0] === media) last[1].push(at); else shows.push([media, [at], c.clip.knew ?? c.clip.hold ?? null]); }
    const key = crypto.createHash('sha256').update(JSON.stringify([MADE_BY, ...(light ? [light === 'lift' ? 'lift 2' : light] : []), ...(w ? [w] : []), chosen.size, page.rows.map((r) => [r.y, r.h, r.cells.map((c) => [c.clip.media, c.clip.label, c.clip.key ?? null, c.t, c.x, c.w])])])).digest('hex').slice(0, 16);
    return { file: `${name}-${i + 1}.jpg`, page, shows, key, from: cells[0].clip.label, to: cells.at(-1).clip.label, stills: cells.length };
  });
  // Those of the last time that are none of these any more.
  for (const f of Object.keys(kept)) if (f.startsWith(`${name}-`) && /^\d+\.jpg$/.test(f.slice(name.length + 1)) && !files.some((x) => x.file === f && x.key === kept[f].key)) { fs.rmSync(path.join(folder, path.basename(f)), { force: true }); delete kept[f]; }
  const stands = (x) => kept[x.file]?.key === x.key && fs.existsSync(path.join(folder, x.file)); const todo = files.filter((x) => !stands(x)); let took = 0;
  if (todo.length) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-pages-'));
    try {
      const { type } = sizeOf(chosen.size); const [drawn, labels] = [await digits(type - 1, dir), await labelsFor([...new Set([...chosen.list.map((x) => x.clip.label), ...(light === 'lift' ? [LIFTED] : [])])], type, dir)];
      for (const x of todo) {
        // Not begun where the last one says that it would not end in time. The first is made in any case, or a slow Mac never got one.
        const now = Date.now(); if (took && now + took > until) break;
        const { made, dark } = await draw(x.page, path.join(folder, x.file), { drawn, labels, size: chosen.size, dir, atOnce, light, w: w ?? PAGE.w }); took = Date.now() - now;
        kept[x.file] = { key: x.key, shows: x.shows, made, ...(light ? { dark } : {}) }; writeKept(folder, kept);
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const there = files.filter(stands).map(({ file, from, to, stills }) => ({ file: path.join(folder, file), from, to, stills, ...(kept[file].dark ? { dark: kept[file].dark } : {}) }));
  return { pages: there, left: files.length - there.length, every_s: chosen.every_s, one_in: chosen.one_in, size: chosen.size };
}
