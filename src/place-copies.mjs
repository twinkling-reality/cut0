// A copy of each place of a film that they liked or turned down (places.mjs), and of what they keep for all their films (loved.mjs): a small
// movie of it with its sound, its pictures on one sheet, and what was measured in it (place-shape.mjs). It is made as soon as the words are
// there, since a film is rendered anew and the one they spoke of goes: so the place still plays, and can still be built from, when its film
// is gone. Each lies in a folder of its own in cut0's data, named by its film, its movie and its seconds, so a place that is written down anew
// keeps its copy. Nothing of this is in the log. Here is what one is, and how it is made; which are made, and when: places-kept.mjs.
//
//   placeCopy(store, project, place)    { dir, movie, sheet, picture, long_s, marks, ... } or null, where there is none
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { probeMedia } from './kit/render-part.mjs';
import { encodeH264, ffmpeg, h264Args, inputOf } from './media.mjs';
import { readPlace } from './place-shape.mjs';

export const VERSION = 1; // of what is measured: a copy from before is measured again, from itself
const LONG_SIDE = 640;
const MOST_S = 300;
const MEASURED_S = 60;
const SHEET = Object.freeze({ across: 10, most: 60, every_s: 0.5, long_side: 320 });
const folderOf = (store) => { const at = store.db.location?.(); return at ? path.join(path.dirname(at), 'places') : null; };
const tenth = (s) => Math.round(s * 10) / 10;
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

export const placeKey = (project, p) => crypto.createHash('sha256').update(JSON.stringify([project, p.cut ?? null, p.file ?? null, tenth(p.from_s), tenth(p.until_s)])).digest('hex').slice(0, 24);
export const readCopy = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'shape.json'), 'utf8')); } catch { return null; } };
export const copyIn = (dir) => { const x = readCopy(dir); return x?.movie ? { ...x, dir, movie: path.join(dir, x.movie), sheet: { ...x.sheet, file: path.join(dir, x.sheet.file) }, picture: path.join(dir, x.picture) } : null; };
export function placeCopy(store, project, p, dir = folderOf(store)) {
  return dir && Number.isFinite(p?.from_s) && (p.cut || p.file) ? copyIn(path.join(dir, placeKey(project, p))) : null;
}
// What was measured there, as an agent is told it, by the seconds of the place: [{ after_s, until_s?, what }].
export const measuredIn = (copy, most = 8) => (copy?.marks ?? []).slice(0, most).map((m) => ({ after_s: m.t, ...(m.until === undefined ? {} : { until_s: m.until }), what: m.what }));

// ---------- made ----------

// One place of this movie into that folder, whole or not at all.
export async function makePlaceCopy(movie, to, { from_s, until_s, more = {}, measure = readPlace }) {
  const info = await probeMedia(movie);
  const v = info?.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!v?.width) throw new Error('it has no picture');
  const turned = Math.abs(Number(v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
  const [w0, h0] = turned ? [v.height, v.width] : [v.width, v.height];
  const s = Math.min(1, LONG_SIDE / Math.max(w0, h0));
  const [width, height] = [even(w0 * s), even(h0 * s)];
  const work = `${to}.${process.pid}.tmp`;
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  try {
    const file = path.join(work, 'place.mp4');
    const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
    await encodeH264((enc) => [...QUIET, '-ss', from_s.toFixed(3), '-t', Math.min(MOST_S, until_s - from_s).toFixed(3), ...inputOf(movie), '-map', '0:v:0', '-map', '0:a:0?', '-vf', `scale=${width}:${height}:flags=area,format=yuv420p`,
      ...h264Args(enc, { crf: 27, preset: 'fast', gop: 30 }), '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-map_metadata', '-1', '-movflags', '+faststart', file]);
    const made = await probeMedia(file);
    const long_s = Number(made?.streams?.find((x) => x.codec_type === 'video')?.duration ?? made?.format?.duration);
    if (!(long_s > 0.2)) throw new Error('its movie is shorter than that');
    // A whole scene is no moment to be built again second by second: it is kept, and not measured.
    const long = Math.round(long_s * 1000) / 1000;
    const shape = long_s <= MEASURED_S ? await measure(file, { width, height, long_s: long }) : { long_s: long, marks: [], show_s: tenth(long_s / 2) };
    const every_s = Math.max(SHEET.every_s, Math.ceil((long_s / SHEET.most) * 10) / 10);
    const count = Math.max(1, Math.min(SHEET.most, Math.ceil(long_s / every_s - 0.05)));
    const k = SHEET.long_side / Math.max(width, height);
    const [pw, ph] = [even(width * k), even(height * k)];
    // Each picture is the one at its very time: rounded up, the last one before it is taken.
    await ffmpeg([...QUIET, ...inputOf(file), '-map', '0:v:0', '-vf', `fps=1/${every_s}:round=up,scale=${pw}:${ph}:flags=area,tile=${SHEET.across}x${Math.ceil(count / SHEET.across)}`, '-frames:v', '1', '-q:v', '4', path.join(work, 'sheet.jpg')]);
    await ffmpeg([...QUIET, '-ss', String(Math.min(shape.show_s ?? long_s / 2, Math.max(0, long_s - 0.2))), ...inputOf(file), '-map', '0:v:0', '-frames:v', '1', '-q:v', '3', path.join(work, 'picture.jpg')]);
    fs.writeFileSync(path.join(work, 'shape.json'), `${JSON.stringify({ v: VERSION, ...more, from_s, until_s, long_s: shape.long_s, width, height, movie: 'place.mp4', picture: 'picture.jpg', sheet: { file: 'sheet.jpg', every_s, count, across: SHEET.across, width: pw, height: ph }, show_s: shape.show_s, marks: shape.marks }, null, 1)}\n`);
    fs.rmSync(to, { recursive: true, force: true });
    fs.renameSync(work, to);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
  return copyIn(to);
}
