// Picture sheets: stills of one clip side by side, each with its second in the clip written on it, so that a second seen
// there can stand in a list of shots as it is. `cut0 kit footage --sheets` makes one for each clip of a film, and
// `cut0 kit helpers contact-sheet` one of a single file (helpers.mjs).
//
// A still is taken by going to its second, not by reading through the clip, so that a long clip costs no more than a short
// one. What the person holds back is never on one: its seconds are not even read.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg, inputOf } from '../media.mjs';
import { digits, plate } from './clock.mjs';

export const MOST_STILLS = 24; // on one sheet: more are too small to see anything in
const EACH = [1, 2, 3, 4, 5, 10, 15, 20, 30, 60, 120, 300, 600]; // seconds from one still to the next
const LONG = 320; // the longer side of a still, in pixels
const GAP = 4; const AT_ONCE = 3;
const NEAR_S = 0.5; // a still shows the first picture from its second on, and none that comes later than this

// The seconds that stills are taken at: one each second, or as many as a sheet holds.
export function timesOf(from, to) {
  const every = EACH.find((s) => Math.ceil((to - from) / s - 1e-6) <= MOST_STILLS) ?? Math.ceil((to - from) / MOST_STILLS);
  return Array.from({ length: Math.max(1, Math.ceil((to - from) / every - 1e-6)) }, (_, i) => Math.round((from + i * every) * 100) / 100);
}

// The picture at a second as { w, h, rgb }, or null where there is none. until: no picture from there on.
async function stillAt(file, t, until, long) {
  const parts = [];
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(6), '-t', Math.min(NEAR_S, until - t).toFixed(6), ...inputOf(file), '-map', '0:v:0', '-frames:v', '1',
    '-vf', `scale='trunc(iw*sar/2)*2':ih,scale=${long}:${long}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`, '-c:v', 'ppm', '-pix_fmt', 'rgb24', '-f', 'image2pipe', 'pipe:1'], { onData: (d) => { parts.push(d); } });
  const all = Buffer.concat(parts); const head = /^P6\s(\d+) (\d+)\s255\s/.exec(all.subarray(0, 40).toString('latin1'));
  return head ? { w: Number(head[1]), h: Number(head[2]), rgb: all.subarray(head[0].length) } : null;
}

// The digits are drawn once, by macOS (clock.mjs), for all sheets with stills of one size.
export const digitsFor = (dir, long = LONG) => digits(Math.max(12, Math.round(long * 0.07)), dir);

// times: seconds of the clip; hold: the stretches that are held back; cols: how many beside each other, else as many as make
// the sheet a little wider than high. Gives { stills, cols, rows }, or null where the clip shows nothing.
export async function sheetOf({ input, output, times, hold = null, cols = null, long = LONG, drawn, dir }) {
  const stills = [];
  for (const t of times) {
    if ((hold ?? []).some(([a, b]) => t >= a && t < b)) continue;
    const next = Math.min(Infinity, ...(hold ?? []).map(([a]) => a).filter((a) => a > t));
    const still = await stillAt(input, t, next, long); if (still) stills.push({ t, ...still });
  }
  if (!stills.length) return null;
  const { w, h } = stills[0]; const wide = Math.max(1, Math.min(stills.length, cols ?? Math.round(Math.sqrt((stills.length * h * 4) / (w * 3))))); const rows = Math.ceil(stills.length / wide);
  const [W, H] = [wide * (w + GAP) + GAP, rows * (h + GAP) + GAP]; const sheet = Buffer.alloc(W * H * 3);
  stills.forEach((s, i) => {
    const [x0, y0] = [GAP + (i % wide) * (w + GAP), GAP + Math.floor(i / wide) * (h + GAP)];
    for (let y = 0; y < Math.min(h, s.h); y++) s.rgb.copy(sheet, ((y0 + y) * W + x0) * 3, y * s.w * 3, (y * s.w + Math.min(w, s.w)) * 3);
    const label = plate(String(s.t), drawn);
    for (let y = 0; y < Math.min(label.height, h - GAP); y++) for (let x = 0; x < Math.min(label.width, w - GAP); x++) {
      const from = (y * label.width + x) * 2; const alpha = label.pixels[from + 1] / 255; const to = ((y0 + GAP + y) * W + x0 + GAP + x) * 3;
      for (let c = 0; c < 3; c++) sheet[to + c] = Math.round(label.pixels[from] * alpha + sheet[to + c] * (1 - alpha));
    }
  });
  const raw = path.join(dir, `${path.basename(output)}-${process.hrtime.bigint()}.rgb`); fs.mkdirSync(path.dirname(output), { recursive: true });
  try {
    fs.writeFileSync(raw, sheet);
    await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-video_size', `${W}x${H}`, '-i', raw, '-frames:v', '1', ...(/\.jpe?g$/i.test(output) ? ['-q:v', '3'] : []), '-update', '1', output]);
  } finally { fs.rmSync(raw, { force: true }); }
  return { stills: stills.map((s) => s.t), cols: wide, rows };
}

// One for each clip: [{ file, input, seconds, hold }] into a folder, a few at a time, each called after the file of its clip:
// jetty.mp4.jpg, in the folders the clips have. Gives a Map of file to { sheet, every_s } or { none: why }.
export async function sheetsOf(clips, folder) {
  const out = new Map(); if (!clips.length) return out;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-sheets-')); const left = [...clips];
  try {
    const drawn = await digitsFor(dir);
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let c = left.shift(); c; c = left.shift()) {
        const output = sheetIn(folder, c.file); fs.rmSync(output, { force: true }); const times = timesOf(0, c.seconds || 0.1);
        try { const made = await sheetOf({ input: c.input, output, times, hold: c.hold, drawn, dir }); out.set(c.file, made ? { sheet: output, every_s: times.length > 1 ? times[1] - times[0] : 1 } : { none: 'it shows no picture' }); }
        catch (e) { out.set(c.file, { none: String(e.stderr || e.message).trim().split('\n')[0] }); }
      }
    }));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return out;
}
export const sheetIn = (folder, file) => path.join(folder, `${file}.jpg`);
