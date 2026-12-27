// The rows of a list of shots, for `cut0 kit lay`: what of a picture shows in the frame of the film, how loud a voice is and
// how far the song goes down under it, and all of it as the columns every list has (edit-table-parse.mjs). Sums over what is
// known already (lay-know.mjs): no file is opened.
import { EDIT_TABLE_COLUMNS } from '../edit-table-parse.mjs';
import { marksOf } from '../loudness-marks.mjs';
import { markWords, marksTold } from '../clip-marks-told.mjs';
import { loudOver, seenIn } from './lay-know.mjs';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r1 = (x) => Math.round(x * 10) / 10;
export const r4 = (x) => Math.round(x * 1e4) / 1e4;

const AS_USUAL = { fade_in: 0, fade_out: 0, speed: 100 }; // is left empty in a list
export const HEADER = EDIT_TABLE_COLUMNS.join('\t');
export const rowLine = (row) => EDIT_TABLE_COLUMNS.map((k) => { const v = row[k]; return v === null || v === undefined || v === '' || v === AS_USUAL[k] || (k === 'trans_out' && v === 'cut' && row.kind === 'snd') ? '' : String(v).replace(/[\t\r\n]+/g, ' '); }).join('\t');

// ---------- what of the picture shows ----------

const SIDE = { l: 'left', r: 'right', t: 'top', b: 'bottom' };
// How a clip sits in the frame of the film, between two of its seconds: { row: the columns, off: what is not as it should be, chose }.
// asks: { framing, scale, keep, crop } of the story. A clip of another shape fills the frame, moved so that the faces stay in it.
export function lookOf(clip, [from, to], asks, film) {
  const row = { framing: asks.framing ?? 'fill' }; const off = []; let chose = null;
  if (!clip.width || !clip.height) return { row, off, chose };
  const crop = { l: 0, r: 0, t: 0, b: 0 }; const put = marksTold(clip.marks, { within: [from, to], put: true }) ?? [];
  // Bars that are part of its picture are no picture: they are taken off.
  const bars = put.find((x) => x.picture && /bars/.test(x.what));
  if (bars) { const { x, y, w, h } = bars.picture; Object.assign(crop, { l: x / clip.width, r: 1 - (x + w) / clip.width, t: y / clip.height, b: 1 - (y + h) / clip.height }); chose = `the ${bars.what} are cropped away`; }
  for (const [k, v] of Object.entries(asks.crop ?? {})) crop[k] = Math.max(crop[k], v / 100);
  for (const k of Object.keys(crop)) if (crop[k] > 0.0005) row[`crop_${k}`] = r1(Math.min(45, Math.ceil(crop[k] * 1000) / 10));
  if (asks.scale) row.scale = asks.scale;
  const [w, h] = [clip.width * (1 - crop.l - crop.r), clip.height * (1 - crop.t - crop.b)]; const [W, H] = [film.width, film.height];
  const fit = row.framing === 'fit'; const k = (fit ? Math.min(W / w, H / h) : Math.max(W / w, H / h)) * ((asks.scale ?? 100) / 100);
  const shows = { x: Math.min(1, W / (w * k)), y: Math.min(1, H / (h * k)) }; const center = { x: 0.5, y: 0.5 };
  if (!fit && (shows.x < 0.98 || shows.y < 0.98)) {
    const { faces, look } = seenIn(clip, from, to); const bodies = clip.frames.filter((f) => f.t >= from - 0.75 && f.t <= to + 0.75).flatMap((f) => f.human_boxes ?? []).map(([x, y, bw, bh]) => ({ x, y, w: bw, h: bh })); const people = faces.length ? faces : bodies;
    for (const [a, len, cut0, cut1] of [['x', 'w', crop.l, crop.r], ['y', 'h', crop.t, crop.b]]) {
      const band = shows[a]; if (band >= 0.98) continue;
      const own = (v) => (v - cut0) / (1 - cut0 - cut1); const kept = asks.keep && { left: ['x', 0], right: ['x', 1], top: ['y', 0], bottom: ['y', 1], middle: [a, 0.5] }[asks.keep];
      const edges = people.map((b) => [clamp(own(b[a]), 0, 1), clamp(own(b[a] + b[len]), 0, 1)]); const eye = look ? clamp(own(look[a]), 0, 1) : null;
      let c = eye ?? (a === 'y' && clip.height > clip.width ? 0.4 : 0.5);
      if (kept && kept[0] === a) c = kept[1];
      else if (edges.length) {
        const [low, high] = [Math.min(...edges.map((e) => e[0])), Math.max(...edges.map((e) => e[1]))];
        if (faces.length) { const mid = edges.map((e) => (e[0] + e[1]) / 2).sort((x, y) => x - y); c = mid[mid.length >> 1]; }
        if (high - low <= band) c = clamp(c, high - band / 2, low + band / 2);
        else if (faces.length) off.push('not every face fits in the frame: "fit" shows the whole picture');
      }
      center[a] = clamp(c, band / 2, 1 - band / 2);
      // One whose face was not found is still somebody.
      if (!kept && !off.length && bodies.some((b) => Math.abs(own(b[a] + b[len] / 2) - center[a]) > band / 2)) off.push('somebody stands outside the frame: "fit" shows the whole picture');
      const move = a === 'x' ? (0.5 - center.x) * w * k : (center.y - 0.5) * h * k; if (Math.abs(move) >= 1) row[`pos_${a}`] = Math.round(move);
    }
  }
  // Words and signs that were put on the clip and are in what shows.
  const seen = { x0: crop.l + (center.x - shows.x / 2) * (1 - crop.l - crop.r), x1: crop.l + (center.x + shows.x / 2) * (1 - crop.l - crop.r), y0: crop.t + (center.y - shows.y / 2) * (1 - crop.t - crop.b), y1: crop.t + (center.y + shows.y / 2) * (1 - crop.t - crop.b) };
  const left = put.filter((x) => x.box && x.box.x < seen.x1 - 0.004 && x.box.x + x.box.w > seen.x0 + 0.004 && x.box.y < seen.y1 - 0.004 && x.box.y + x.box.h > seen.y0 + 0.004);
  if (left.length) {
    const all = { x0: Math.min(...left.map((x) => x.box.x)), x1: Math.max(...left.map((x) => x.box.x + x.box.w)), y0: Math.min(...left.map((x) => x.box.y)), y1: Math.max(...left.map((x) => x.box.y + x.box.h)) };
    const ways = Object.entries({ l: all.x1, r: 1 - all.x0, t: all.y1, b: 1 - all.y0 }).map(([side, v]) => [side, Math.ceil(v * 100) + 1]).sort((a, b) => a[1] - b[1]); const [side, much] = ways[0];
    off.push(`it shows ${[...new Set(left.map((x) => markWords({ ...x, all_along: true })))].join(' and ')}${much <= 30 ? `: "crop ${SIDE[side]} ${much}" takes that out` : ', and no crop takes that out'}`);
  }
  return { row, off, chose };
}

// ---------- how loud ----------

const MOST_UP = 12; // dB a voice is raised at most: more of it is more of the wind behind it
const VOICE_AT = -20; // LUFS a quiet voice is brought to, where its peaks leave the room
const DOWN = Object.freeze({ before_s: 0.35, after_s: 0.1, back_s: 0.6, near_s: 1.4 }); // how the song goes down and comes back

// The level of a sound that is to be heard: what was said of it, else what brings a quiet one up. { db, lufs, raised }.
export function levelOf(clip, from, to, asked = null) {
  const is = loudOver(clip, from, to); if (is === null) return { db: asked ?? 0, lufs: null, raised: false };
  const room = clip.peak_db === null ? 0 : Math.max(0, -2 - clip.peak_db); const up = asked ?? r1(clamp(VOICE_AT - is, 0, Math.min(MOST_UP, room)));
  return { db: up, lufs: is + up, raised: asked === null && up >= 1 };
}

// The marks of a song under voices, in seconds of the film: [[film_s, dB]]. voices: [{ from, to, lufs, over_db }]; at(from, to): how
// loud the song is there. Where the voice stands high enough already nothing is changed.
export function duckUnder(voices, at) {
  const need = voices.filter((v) => v.lufs !== null && v.to > v.from).map((v) => { const song = at(v.from, v.to); return song === null ? null : { ...v, db: r1(Math.min(0, v.lufs - v.over_db - song)) }; }).filter((v) => v && v.db < -0.4).sort((a, b) => a.from - b.from);
  const marks = [];
  need.forEach((v, i) => {
    const was = need[i - 1]; const next = need[i + 1]; const [a, b] = [v.from - 0.05, v.to + DOWN.after_s];
    if (!was || v.from - was.to >= DOWN.near_s) marks.push([a - DOWN.before_s, 0]);
    marks.push([Math.max(a, marks.at(-1)?.[0] + 0.02 || 0), v.db], [b, v.db]);
    if (!next || next.from - v.to >= DOWN.near_s) marks.push([Math.min(b + DOWN.back_s, next ? next.from - DOWN.before_s - 0.1 : Infinity), 0]);
  });
  return marks;
}
// The same marks in the frames of one row, from the first to the last of it.
export function keysOf(marks, fps, [from, to], begins = 0) {
  if (!marks.length) return null;
  const all = marksOf(marks.map(([t, db]) => `${Math.max(0, Math.round(t * fps))}:${db}`).join(';')); const value = (f) => { const i = all.findIndex(([x]) => x > f); if (i === 0) return all[0][1]; if (i < 0) return all.at(-1)[1]; const [[a, x], [b, y]] = [all[i - 1], all[i]]; return r1(x + ((y - x) * (f - a)) / (b - a)); };
  const inside = all.filter(([f]) => f > from && f < to); const out = [[from, value(from)], ...inside, [to, all.find(([f]) => f === to)?.[1] ?? value(to)]]; // of two marks at the end the first is this row's
  if (out.every(([, db]) => db === 0)) return null;
  const same = out.filter(([, db], i) => i === 0 || i === out.length - 1 || db !== out[i - 1][1] || db !== out[i + 1][1]);
  return same.map(([f, db]) => `${f - begins}:${db}`).join(';');
}

// What a row says, for one that nobody said or that is another by now.
export function lineOfRow(s) {
  const r = s.row; const long = Math.round((s.to - s.from) / s.fps * 100) / 100; const into = /^(dissolve|fade):(\d+)$/.exec(r.trans_out ?? '');
  if (r.kind !== 'pic') return { kind: 'gap', clip: null, asks: { long: { s: long } }, why: r.note };
  return { kind: 'shot', clip: r.file ?? r.media, why: r.note, asks: { from_s: r.src_in, to_s: r.src_out, ...(r.speed && r.speed !== 100 ? { speed: r.speed } : {}), ...(r.scale > 100 ? { scale: r.scale } : {}), ...(r.framing === 'fit' ? { framing: 'fit' } : {}), ...(into ? { into: { kind: into[1], frames: Number(into[2]) } } : {}), ...(s.level ? { hear: true, hear_db: Number(r.level_db) || 0 } : {}) } };
}
