// What really changed between two versions' movies. A comparison of shot lists cannot see a render
// that left out a finished title or a preview that did not draw a dissolve: the lists agree and only
// the pictures differ. This module reads both movies into numbers with ffmpeg and compares them by
// pairs of stretches the caller builds from the two versions' shot lists (a shot that only moved in
// time is compared with itself), then answers what changed that was not said, what was said and did
// not change, and what a version's list promises (a dissolve, a moving reframe, a title) that its
// movie does not show. All local, streamed, no model call; nothing leaves the machine.
//
//   GET /api/board/movie-compare?project=<id>&version=<ref>   owner board read (stored result)
//   read("cut0://movie-compare/<project>/<version>")           agent door read (stored result)
//   compareVersionMovies(store, project, {...})                the call when a version's movie appears
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Refusal, checkProjectId } from './refusal.mjs';
import { round6 } from './records.mjs';
import { run, ffmpeg, inputOf } from './media.mjs';
import { scopeOf } from './scene-work.mjs';
import { extractorActor } from './store.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const OBS_NAME = 'movie.compare';
const TOOL_VERSION = '1';

// ---------- What is read from a movie ----------

// Every frame is scaled to one small grey picture of this size before anything is measured, so two
// movies of different sizes are measured alike. 480 x 270 keeps a title stroke of a 1080p movie
// (about 6 px) at more than one pixel, which the detail measure needs.
export const READ_W = 480;
export const READ_H = 270;
// Cells of 15 x 15 px: a 32 x 18 grid. The whole-picture measure is the mean grey of each cell; the
// thin-detail measure is the mean edge strength (|dx| + |dy| of the grey) of each cell.
export const CELL = 15;
export const GRID_W = READ_W / CELL;
export const GRID_H = READ_H / CELL;
export const CELLS = GRID_W * GRID_H;
// Frames are read at the movie's own rate, at most this many a second (a 60 fps movie is read at 30).
export const MAX_READ_FPS = 30;
// Frames are read at this many a second when the movie file gives no rate: the tool's sampling choice, never the movie's frame rate.
export const NO_RATE_READ_FPS = 24;
// Sound: resampled to this rate and measured as RMS loudness in dB per window, per channel.
export const SOUND_RATE = 16000;
export const SOUND_WINDOW_S = 0.05;
// Quieter than this is silence; both sides are clamped to it so two silences never differ.
export const SILENCE_DB = -60;

// ---------- Thresholds (each measured on made movies, see the test) ----------

// Whole picture: mean absolute grey difference per cell (0 to 255). The same picture encoded again
// (x264 crf 18 against crf 32) measures at most about 1.5; a different shot measures 20 and more.
export const PICTURE_CHANGED = 6;
// Thin detail: the third largest cell change in mean edge strength, after scaling for the frame's
// overall edge strength. On the busiest made picture (a fractal), the same picture encoded again
// measures 3 (crf 23), 5 (crf 28), 9 (crf 32) and 14 (crf 38, visibly blocky); two thin bars 4 and 3
// px high across a third of a 640 px frame measure 24 and more, while the whole-picture measure
// stays under 0.5. A mark narrower than three cells (about 45 px of 480, a small logo) is not seen.
export const DETAIL_CHANGED = 16;
export const DETAIL_CELL_RANK = 3;
// Sound: the largest per-channel loudness difference in dB. A re-encode to AAC measures under 1 dB;
// a dropped or replaced sound measures 10 and more. A change must last this many windows (0.15 s),
// since one window either side of a cut can catch the neighbouring sound.
export const SOUND_CHANGED_DB = 6;
export const SOUND_MIN_WINDOWS = 3;
// The first and last frame of a stretch are not compared: a shot's edge, rounded to the frame, can
// hold one frame of its neighbour. Each frame is compared with the nearest frame of the other side
// and the frame either side of it, so a shot moved by a fraction of a frame is still itself.
export const EDGE_FRAMES = 1;
// Two changed runs this many frames apart or closer are one stretch.
export const JOIN_GAP_FRAMES = 2;
// Uncovered or gone stretches shorter than this many frames are rounding, not a finding.
export const COVER_SLACK_FRAMES = 2;

// What a list promises. A dissolve: around the cut, no single frame step carries more than this share
// of the difference between the two sides (a hard cut carries all of it, about 1; a dissolve of n
// frames carries about 1/n). Below DISSOLVE_MIN_CONTRAST the two sides look too alike to tell, and a
// dissolve shorter than DISSOLVE_MIN_FRAMES looks like a cut with one soft frame: both left out.
export const DISSOLVE_STEP_SHARE = 0.6;
export const DISSOLVE_MIN_CONTRAST = 8;
export const DISSOLVE_MIN_FRAMES = 4;
// A moving reframe: the picture half a second apart differs by more than STILL_MAX (whole-picture
// measure, median over the stretch). A held picture measures under 0.5; a slow pan across a still
// measures 2 and more.
export const MOVE_LAG_S = 0.5;
export const STILL_MAX = 1.2;
// A title: the edge strength inside the title's stretch rises over the same picture just
// before and after it (the thin-detail measure, gains only) by more than DETAIL_CHANGED, while the picture either side agrees (whole-picture
// measure under PICTURE_CHANGED). Where the picture under it changes, a title cannot be told apart.

// ---------- Reading a movie into numbers (streamed) ----------

const parseRate = (s) => {
  const m = /^(\d+)(?:\/(\d+))?$/.exec(String(s ?? ''));
  if (!m) return null;
  const v = Number(m[1]) / Number(m[2] ?? 1);
  return Number.isFinite(v) && v > 0 ? v : null;
};

export async function probeMovie(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,avg_frame_rate,r_frame_rate,channels:format=duration', '-of', 'json', ...inputOf(file)], { timeoutMs: 30000 });
  const p = JSON.parse(stdout);
  const v = (p.streams ?? []).find((s) => s.codec_type === 'video');
  const a = (p.streams ?? []).find((s) => s.codec_type === 'audio');
  const native = v ? (parseRate(v.avg_frame_rate) ?? parseRate(v.r_frame_rate)) : null;
  return {
    duration_s: Number(p.format?.duration) || 0,
    has_video: !!v,
    has_audio: !!a,
    native_fps: native,
    channels: a ? Math.max(1, Math.min(8, Number(a.channels) || 1)) : 0,
  };
}

// One frame of READ_W x READ_H grey into its cell means and cell edge strengths.
function measureFrame(px, coarseOut, fineOut, at) {
  const sum = new Float64Array(CELLS);
  const grad = new Float64Array(CELLS);
  for (let y = 0; y < READ_H; y++) {
    const row = y * READ_W;
    const cy = ((y / CELL) | 0) * GRID_W;
    for (let x = 0; x < READ_W; x++) {
      const i = row + x;
      const v = px[i];
      const c = cy + ((x / CELL) | 0);
      sum[c] += v;
      const dx = x + 1 < READ_W ? Math.abs(px[i + 1] - v) : 0;
      const dy = y + 1 < READ_H ? Math.abs(px[i + READ_W] - v) : 0;
      grad[c] += dx + dy;
    }
  }
  const n = CELL * CELL;
  for (let c = 0; c < CELLS; c++) {
    coarseOut[at + c] = Math.round(sum[c] / n);
    fineOut[at + c] = Math.min(255, Math.round(grad[c] / n));
  }
}

// Grows a typed array by doubling: the signature is kept, never the frames.
function grow(arr, need) {
  if (need <= arr.length) return arr;
  const next = new arr.constructor(Math.max(need, arr.length * 2));
  next.set(arr);
  return next;
}

// Reads one movie into its signature: per frame 576 cell means and 576 cell edge strengths (1152
// bytes), per 50 ms window one loudness per channel. Frames and samples are streamed through and
// dropped; only the signature is kept.
export async function readMovieSignature(file, { signal } = {}) {
  if (!file || !fs.existsSync(file)) throw new Refusal({ field: 'file', fix: 'give the path of a movie file that exists on this Mac.' }, 404);
  const pr = await probeMovie(file);
  const fps = pr.native_fps ? Math.min(MAX_READ_FPS, pr.native_fps) : NO_RATE_READ_FPS;
  const sig = { duration_s: round6(pr.duration_s), native_fps: pr.native_fps, read_fps: fps, frames: 0, coarse: new Uint8Array(0), fine: new Uint8Array(0), sound: null };
  if (pr.has_video) {
    const frameBytes = READ_W * READ_H;
    let coarse = new Uint8Array(CELLS * 256);
    let fine = new Uint8Array(CELLS * 256);
    const px = new Uint8Array(frameBytes);
    let fill = 0;
    let n = 0;
    await ffmpeg(['-hide_banner', '-nostats', '-v', 'error', ...inputOf(file), '-map', '0:v:0', '-an',
      '-vf', `fps=${fps},scale=${READ_W}:${READ_H}:flags=area,format=gray`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], {
      signal,
      onData: (chunk) => {
        let off = 0;
        while (off < chunk.length) {
          const take = Math.min(frameBytes - fill, chunk.length - off);
          px.set(chunk.subarray(off, off + take), fill);
          fill += take;
          off += take;
          if (fill === frameBytes) {
            coarse = grow(coarse, (n + 1) * CELLS);
            fine = grow(fine, (n + 1) * CELLS);
            measureFrame(px, coarse, fine, n * CELLS);
            n++;
            fill = 0;
          }
        }
      },
    });
    sig.frames = n;
    sig.coarse = coarse.slice(0, n * CELLS);
    sig.fine = fine.slice(0, n * CELLS);
  }
  if (pr.has_audio) {
    const ch = pr.channels;
    const per = Math.round(SOUND_RATE * SOUND_WINDOW_S);
    const acc = new Float64Array(ch);
    let env = new Float32Array(ch * 1024);
    let w = 0;
    let k = 0; // samples (per channel) in the current window
    let c = 0; // channel of the next sample
    let rest = Buffer.alloc(0);
    const flush = () => {
      env = grow(env, (w + 1) * ch);
      for (let j = 0; j < ch; j++) {
        const ms = acc[j] / Math.max(1, k);
        env[w * ch + j] = Math.max(SILENCE_DB, ms > 0 ? 10 * Math.log10(ms) : SILENCE_DB);
        acc[j] = 0;
      }
      w++;
      k = 0;
    };
    await ffmpeg(['-hide_banner', '-nostats', '-v', 'error', ...inputOf(file), '-map', '0:a:0', '-vn', '-ac', String(ch),
      '-ar', String(SOUND_RATE), '-acodec', 'pcm_f32le', '-f', 'f32le', 'pipe:1'], {
      signal,
      onData: (chunk) => {
        const buf = rest.length ? Buffer.concat([rest, chunk]) : chunk;
        const whole = buf.length - (buf.length % 4);
        for (let o = 0; o < whole; o += 4) {
          const s = buf.readFloatLE(o);
          acc[c] += s * s;
          c++;
          if (c === ch) { c = 0; k++; if (k === per) flush(); }
        }
        rest = Buffer.from(buf.subarray(whole));
      },
    });
    if (k > per / 2) flush();
    sig.sound = { window_s: SOUND_WINDOW_S, channels: ch, windows: w, env: env.slice(0, w * ch) };
  }
  return sig;
}

// ---------- Pure core: distances ----------

function pictureDist(a, i, b, j) {
  let s = 0;
  const ai = i * CELLS;
  const bj = j * CELLS;
  for (let c = 0; c < CELLS; c++) s += Math.abs(a.coarse[ai + c] - b.coarse[bj + c]);
  return s / CELLS;
}
// The thin-detail measure: the cells' edge strengths of frame i scaled to frame j's overall edge
// strength (a re-encode softens every edge alike, which this takes out), then the DETAIL_CELL_RANK-th
// largest cell difference, so a lone noisy cell does not count and a title, wider than a few cells,
// does. `signed` keeps only gains of frame j over frame i (detail added).
function detailCells(a, i, b, j, signed) {
  const ai = i * CELLS;
  const bj = j * CELLS;
  let sa = 0;
  let sb = 0;
  for (let c = 0; c < CELLS; c++) { sa += a.fine[ai + c]; sb += b.fine[bj + c]; }
  const k = sa > 0 ? sb / sa : 1;
  const top = new Array(DETAIL_CELL_RANK).fill(0);
  for (let c = 0; c < CELLS; c++) {
    const raw = b.fine[bj + c] - k * a.fine[ai + c];
    const d = signed ? raw : Math.abs(raw);
    if (d > top[DETAIL_CELL_RANK - 1]) {
      top[DETAIL_CELL_RANK - 1] = d;
      top.sort((x, y) => y - x);
    }
  }
  return top[DETAIL_CELL_RANK - 1];
}
const detailDist = (a, i, b, j) => detailCells(a, i, b, j, false);
const detailGain = (a, i, b, j) => detailCells(a, i, b, j, true);
function soundDist(a, wa, b, wb) {
  const ch = Math.min(a.channels, b.channels);
  let m = 0;
  for (let j = 0; j < ch; j++) {
    const d = Math.abs(a.env[wa * a.channels + j] - b.env[wb * b.channels + j]);
    if (d > m) m = d;
  }
  return m;
}

const frameAt = (sig, t) => Math.max(0, Math.min(sig.frames - 1, Math.round(t * sig.read_fps)));
const r3 = (x) => Math.round(x * 1000) / 1000;

// Runs of flagged indexes joined across gaps of at most `gap`, each with the measures that caught it.
function runsOf(flags, gap, minLen = 1) {
  const runs = [];
  let cur = null;
  for (const f of flags) {
    if (cur && f.k - cur.to <= gap + 1) { cur.to = f.k; for (const m of f.by) cur.by.add(m); cur.peak = Math.max(cur.peak, f.v ?? 0); continue; }
    if (cur) runs.push(cur);
    cur = { from: f.k, to: f.k, by: new Set(f.by), peak: f.v ?? 0 };
  }
  if (cur) runs.push(cur);
  return runs.filter((r) => r.to - r.from + 1 >= minLen);
}

// Compares one stretch of the old movie with one stretch of the new, by offset from each start.
export function compareStretch(oldSig, newSig, old, nu, { sound = true } = {}) {
  const lenO = old[1] - old[0];
  const lenN = nu[1] - nu[0];
  const frameS = 1 / Math.min(oldSig.read_fps || NO_RATE_READ_FPS, newSig.read_fps || NO_RATE_READ_FPS);
  const len = Math.max(0, Math.min(lenO, lenN));
  const stretches = [];
  let worst = { picture: 0, detail: 0, sound: 0 };
  if (oldSig.frames && newSig.frames) {
    const j0 = Math.ceil(nu[0] * newSig.read_fps - 1e-6) + EDGE_FRAMES;
    const j1 = Math.min(newSig.frames - 1, Math.ceil((nu[0] + len) * newSig.read_fps - 1e-6) - 1 - EDGE_FRAMES);
    const flags = [];
    for (let j = j0; j <= j1; j++) {
      const t = j / newSig.read_fps - nu[0];
      const i = Math.round((old[0] + t) * oldSig.read_fps);
      if (i < 0 || i >= oldSig.frames) { flags.push({ k: j, by: ['picture'], v: 255 }); continue; }
      let pd = Infinity;
      let dd = Infinity;
      for (let di = -1; di <= 1; di++) {
        const ii = i + di;
        if (ii < 0 || ii >= oldSig.frames) continue;
        pd = Math.min(pd, pictureDist(oldSig, ii, newSig, j));
        dd = Math.min(dd, detailDist(oldSig, ii, newSig, j));
      }
      worst.picture = Math.max(worst.picture, pd);
      worst.detail = Math.max(worst.detail, dd);
      const by = [];
      if (pd > PICTURE_CHANGED) by.push('picture');
      if (dd > DETAIL_CHANGED) by.push('detail');
      if (by.length) flags.push({ k: j, by, v: pd });
    }
    for (const r of runsOf(flags, JOIN_GAP_FRAMES)) {
      const nf = r.from / newSig.read_fps;
      const nt = (r.to + 1) / newSig.read_fps;
      stretches.push({ new: [r3(nf), r3(nt)], old: [r3(old[0] + nf - nu[0]), r3(old[0] + nt - nu[0])], by: r.by.has('picture') ? ['picture', ...(r.by.has('detail') ? ['detail'] : [])] : ['detail'] });
    }
  } else if (!!oldSig.frames !== !!newSig.frames) {
    stretches.push({ new: [r3(nu[0]), r3(nu[1])], old: [r3(old[0]), r3(old[1])], by: ['picture'] });
  }
  if (sound) {
    const a = oldSig.sound;
    const b = newSig.sound;
    if (a && b) {
      const w = b.window_s;
      const w0 = Math.ceil(nu[0] / w) + 1;
      const w1 = Math.min(b.windows - 1, Math.floor((nu[0] + len) / w) - 2);
      const flags = [];
      for (let k = w0; k <= w1; k++) {
        const t = k * w - nu[0];
        const i = Math.round((old[0] + t) / a.window_s);
        let sd = Infinity;
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          if (ii < 0 || ii >= a.windows) continue;
          sd = Math.min(sd, soundDist(a, ii, b, k));
        }
        if (!Number.isFinite(sd)) sd = 0;
        worst.sound = Math.max(worst.sound, sd);
        if (sd > SOUND_CHANGED_DB) flags.push({ k, by: ['sound'], v: sd });
      }
      for (const r of runsOf(flags, 1, SOUND_MIN_WINDOWS)) {
        const nf = r.from * w;
        const nt = (r.to + 1) * w;
        stretches.push({ new: [r3(nf), r3(nt)], old: [r3(old[0] + nf - nu[0]), r3(old[0] + nt - nu[0])], by: ['sound'] });
      }
    } else if (!!a !== !!b) {
      const has = a ?? b;
      const loud = has.env.some((x) => x > SILENCE_DB + SOUND_CHANGED_DB);
      if (loud) stretches.push({ new: [r3(nu[0]), r3(nu[1])], old: [r3(old[0]), r3(old[1])], by: ['sound'] });
    }
  }
  stretches.sort((x, y) => x.new[0] - y.new[0]);
  const lengthChanged = Math.abs(lenO - lenN) > frameS * 1.5;
  return {
    changed: stretches.length > 0 || lengthChanged,
    length_changed: lengthChanged,
    stretches,
    worst: { picture: r3(worst.picture), detail: r3(worst.detail), sound_db: r3(worst.sound) },
  };
}

// ---------- Pure core: pairs ----------

const overlap = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
const span = (x, field) => {
  if (!Array.isArray(x) || x.length !== 2 || !x.every(Number.isFinite) || x[1] < x[0]) {
    throw new Refusal({ field, fix: `${field} is [start_s, end_s] in seconds, start before end.` });
  }
  return x;
};

// Stretches of [0, total] that none of `spans` covers, longer than `slack`.
function gapsOf(spans, total, slack) {
  const s = [...spans].sort((a, b) => a[0] - b[0]);
  const out = [];
  let at = 0;
  for (const [a, b] of s) {
    if (a - at > slack) out.push([r3(at), r3(a)]);
    at = Math.max(at, b);
  }
  if (total - at > slack) out.push([r3(at), r3(total)]);
  return out;
}

const VERDICT_ORDER = { changed_not_said: 0, said_not_changed: 1, as_said: 2, changed: 0, same: 2 };
const said = (s) => `${r3(s[0])}-${r3(s[1])} s`;

// The comparison of two signatures. `pairs`: [{ id, old: [s, e], new: [s, e], expect: 'same' |
// 'changed', sound? }] and [{ id, new: [s, e], expect: 'new' }]. `meant`: [{ from_s, to_s, what }]
// in the new clock: a pair it covers is expected to change. `pieces`: { old: [...], new: [...] } of
// { from_s, to_s, file, what }: a finished piece is compared with the same piece in the movie before.
export function compareSignatures(oldSig, newSig, { pairs = null, meant = [], pieces = null } = {}) {
  const frameS = 1 / Math.min(oldSig.read_fps || NO_RATE_READ_FPS, newSig.read_fps || NO_RATE_READ_FPS);
  const slack = frameS * COVER_SLACK_FRAMES;
  const meantSpans = (meant ?? []).map((m, i) => ({ span: span([Number(m.from_s), Number(m.to_s)], `meant[${i}]`), what: m.what ?? null }));
  const piecesOld = pieces?.old ?? [];
  const piecesNew = pieces?.new ?? [];
  if ((!pairs || !pairs.length) && !piecesOld.length && !piecesNew.length) {
    if (Math.abs(oldSig.duration_s - newSig.duration_s) > frameS) {
      return {
        needs_pairs: true,
        old_duration_s: oldSig.duration_s,
        new_duration_s: newSig.duration_s,
        pairs: [], uncovered: [], gone: [], piece_missing: [],
        line: `The two movies differ in length (${r3(oldSig.duration_s)} s and ${r3(newSig.duration_s)} s): give pairs of stretches from the two shot lists to compare them.`,
      };
    }
    const whole = [0, Math.min(oldSig.duration_s, newSig.duration_s)];
    const c = compareStretch(oldSig, newSig, whole, whole);
    const r = { id: 'whole', expect: null, old: whole, new: whole, ...c, verdict: c.changed ? 'changed' : 'same' };
    return {
      needs_pairs: false, one_clock: true, pairs: [r], uncovered: [], gone: [], piece_missing: [],
      changed_not_said: 0, said_not_changed: 0,
      line: c.changed ? `On one clock, the movies differ in ${c.stretches.length} stretch${c.stretches.length === 1 ? '' : 'es'}, first at ${said(c.stretches[0]?.new ?? whole)}.` : 'On one clock, the two movies show the same picture and sound.',
    };
  }

  // Finished pieces govern the seconds they cover: the movie shows the piece, not the rows under it.
  const pieceNewSpans = piecesNew.map((p, i) => span([Number(p.from_s), Number(p.to_s)], `pieces.new[${i}]`));
  const work = [];
  const newOnly = [];
  for (const [i, p] of (pairs ?? []).entries()) {
    const id = p.id ?? `pair${i + 1}`;
    const nu = span(p.new, `pairs[${i}].new`);
    if (p.expect === 'new') { newOnly.push({ id, new: nu }); continue; }
    if (p.expect !== 'same' && p.expect !== 'changed') throw new Refusal({ field: `pairs[${i}].expect`, fix: 'expect is "same", "changed" or "new".' });
    const old = span(p.old, `pairs[${i}].old`);
    if (pieceNewSpans.some((s) => overlap(s, nu) > (nu[1] - nu[0]) / 2)) continue;
    work.push({ id, old, new: nu, expect: p.expect, sound: p.sound !== false });
  }
  const pieceMissing = [];
  for (const [i, p] of piecesOld.entries()) {
    const old = span([Number(p.from_s), Number(p.to_s)], `pieces.old[${i}]`);
    const match = piecesNew.find((q) => q.file && q.file === p.file);
    const nu = match ? [Number(match.from_s), Number(match.to_s)] : old;
    const meantHit = meantSpans.find((m) => overlap(m.span, nu) > frameS);
    if (!match && meantHit) continue;
    if (nu[1] > newSig.duration_s + frameS) {
      pieceMissing.push({ file: p.file ?? null, what: p.what ?? null, old, new: nu, listed: !!match, line: `The finished piece ${p.what ?? p.file ?? ''} at ${said(old)} before is past the end of the new movie.`.replace(/\s+/g, ' ') });
      continue;
    }
    const c = compareStretch(oldSig, newSig, old, nu);
    const id = `piece:${p.file ?? i}`;
    if (match) work.push({ id, old, new: nu, expect: meantHit ? 'changed' : 'same', sound: true, piece: p.what ?? p.file ?? null, pre: c });
    if (c.changed && !meantHit) {
      pieceMissing.push({ file: p.file ?? null, what: p.what ?? null, old, new: nu, listed: !!match, stretches: c.stretches, line: `The finished piece ${p.what ?? p.file ?? ''} at ${said(old)} in the version before is not what the new movie shows at ${said(nu)}${match ? ', though the new list still has it' : ''}.`.replace(/\s+/g, ' ') });
    }
  }

  const out = [];
  for (const w of work) {
    const meantHit = meantSpans.find((m) => overlap(m.span, w.new) > frameS);
    const expect = meantHit ? 'changed' : w.expect;
    const c = w.pre ?? compareStretch(oldSig, newSig, w.old, w.new, { sound: w.sound });
    const verdict = expect === 'same' ? (c.changed ? 'changed_not_said' : 'as_said') : (c.changed ? 'as_said' : 'said_not_changed');
    out.push({
      id: w.id, expect, ...(meantHit ? { meant: meantHit.what } : {}), ...(w.piece ? { piece: w.piece } : {}),
      old: w.old, new: w.new, changed: c.changed, length_changed: c.length_changed, stretches: c.stretches, worst: c.worst, verdict,
    });
  }
  out.sort((a, b) => VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] || a.new[0] - b.new[0]);

  const newCovered = [...work.map((w) => w.new), ...newOnly.map((n) => n.new), ...pieceNewSpans];
  const oldCovered = work.map((w) => w.old);
  const uncovered = gapsOf(newCovered, newSig.duration_s, slack);
  const gone = gapsOf(oldCovered, oldSig.duration_s, slack);
  const cns = out.filter((p) => p.verdict === 'changed_not_said').length;
  const snc = out.filter((p) => p.verdict === 'said_not_changed').length;
  const bits = [];
  if (cns) bits.push(`${cns} stretch${cns === 1 ? '' : 'es'} changed that no list said, first ${out.find((p) => p.verdict === 'changed_not_said').id}`);
  if (snc) bits.push(`${snc} said to change but look and sound the same`);
  if (pieceMissing.length) bits.push(`${pieceMissing.length} finished piece${pieceMissing.length === 1 ? '' : 's'} missing`);
  if (uncovered.length) bits.push(`${uncovered.length} stretch${uncovered.length === 1 ? '' : 'es'} of the new movie no pair covers`);
  if (gone.length) bits.push(`${gone.length} stretch${gone.length === 1 ? '' : 'es'} of the old movie nothing took over`);
  return {
    needs_pairs: false,
    pairs: out,
    new_stretches: newOnly,
    uncovered,
    gone,
    piece_missing: pieceMissing,
    changed_not_said: cns,
    said_not_changed: snc,
    line: bits.length ? `${bits.join('; ')}.` : `All ${out.length} pairs are as said.`,
  };
}

// ---------- Pure core: what a list promises ----------

// `shots`: [{ id, from_s, to_s, transition_out?: { kind: 'dissolve', frames }, scale?, speed?,
// reframe?: [{ at_s, y, x? }] }] in the version's clock, in film order. `titles`: [{ from_s, to_s, what }].
export function promisedNotSeen(sig, { shots = [], titles = [] } = {}) {
  const seen = [];
  const missing = [];
  const notMeasured = [];
  const fps = sig.read_fps || NO_RATE_READ_FPS;
  // A list counts its frames at the movie's own rate; with none, its frames cannot become seconds.
  const rateOfList = sig.native_fps || null;
  const frame = 1 / fps;
  const hasPicture = sig.frames > 0;
  for (const [i, s] of shots.entries()) {
    const id = s.id ?? `shot${i + 1}`;
    const from = Number(s.from_s);
    const to = Number(s.to_s);
    const tr = s.transition_out;
    if (tr && tr.kind === 'dissolve') {
      const frames = Number(tr.frames) || 0;
      const at = to;
      const place = { kind: 'dissolve', id, at_s: r3(at), frames };
      if (!hasPicture) notMeasured.push({ ...place, reason: 'the movie has no picture.' });
      else if (i === shots.length - 1) notMeasured.push({ ...place, reason: 'a dissolve out of the last shot has no next shot to blend into.' });
      else if (!rateOfList) notMeasured.push({ ...place, reason: `the movie gives no frame rate, so the list's ${frames} frames cannot be turned into seconds.` });
      else if (frames < DISSOLVE_MIN_FRAMES) notMeasured.push({ ...place, reason: `a dissolve of under ${DISSOLVE_MIN_FRAMES} frames cannot be told from a cut with one soft frame.` });
      else {
        const half = frames / rateOfList / 2;
        const margin = 2 * frame;
        const fa = frameAt(sig, at - half - margin - frame);
        const fb = frameAt(sig, at + half + margin + frame);
        const total = pictureDist(sig, fa, sig, fb);
        if (total < DISSOLVE_MIN_CONTRAST) notMeasured.push({ ...place, reason: 'the two shots look too alike either side of the cut to tell a dissolve from a cut.' });
        else {
          let maxStep = 0;
          for (let k = fa; k < fb; k++) maxStep = Math.max(maxStep, pictureDist(sig, k, sig, k + 1));
          const share = maxStep / total;
          const m = { ...place, measured: { largest_step_share: r3(share), contrast: r3(total) } };
          if (share <= DISSOLVE_STEP_SHARE) seen.push(m);
          else missing.push({ ...m, line: `The dissolve at ${r3(at)} s is a hard cut in the movie.` });
        }
      }
    }
    const pts = Array.isArray(s.reframe) ? s.reframe.filter((p) => Number.isFinite(Number(p.at_s))) : [];
    const moves = pts.length >= 2 && pts.some((p) => Number(p.y) !== Number(pts[0].y) || Number(p.x ?? 0.5) !== Number(pts[0].x ?? 0.5));
    if (moves) {
      const ats = pts.map((p) => Number(p.at_s)).sort((a, b) => a - b);
      const a = from + ats[0];
      const b = Math.min(to, from + ats[ats.length - 1]);
      const place = { kind: 'reframe_move', id, from_s: r3(a), to_s: r3(b) };
      const lag = Math.min(MOVE_LAG_S, (b - a) / 2);
      if (!hasPicture) notMeasured.push({ ...place, reason: 'the movie has no picture.' });
      else if (b - a < 4 * frame) notMeasured.push({ ...place, reason: 'the move is too short to measure.' });
      else {
        const diffs = [];
        const lagF = Math.max(1, Math.round(lag * fps));
        for (let k = frameAt(sig, a) + EDGE_FRAMES; k + lagF <= frameAt(sig, b) - EDGE_FRAMES; k++) diffs.push(pictureDist(sig, k, sig, k + lagF));
        diffs.sort((x, y) => x - y);
        const median = diffs.length ? diffs[diffs.length >> 1] : 0;
        const m = { ...place, measured: { median_change: r3(median), lag_s: r3(lagF / fps) } };
        if (median > STILL_MAX) seen.push({ ...m, note: 'the picture moves here; a move in the footage itself would measure the same.' });
        else missing.push({ ...m, line: `The moving reframe at ${r3(a)}-${r3(b)} s is a still hold in the movie.` });
      }
    }
    if (Number.isFinite(Number(s.scale)) && Number(s.scale) !== 100) {
      notMeasured.push({ kind: 'scale', id, from_s: r3(from), to_s: r3(to), scale: Number(s.scale), reason: 'a fixed zoom has no reference to compare against in one movie.' });
    }
    if (Number.isFinite(Number(s.speed)) && Number(s.speed) !== 100) {
      notMeasured.push({ kind: 'speed', id, from_s: r3(from), to_s: r3(to), speed: Number(s.speed), reason: 'a speed change cannot be told from the movie alone without its source clip.' });
    }
  }
  for (const [i, t] of titles.entries()) {
    const from = Number(t.from_s);
    const to = Number(t.to_s);
    const place = { kind: 'title', id: t.id ?? `title${i + 1}`, what: t.what ?? null, from_s: r3(from), to_s: r3(to) };
    if (!hasPicture) { notMeasured.push({ ...place, reason: 'the movie has no picture.' }); continue; }
    const mid = frameAt(sig, (from + to) / 2);
    const before = from - 3 * frame >= 0 ? frameAt(sig, from - 3 * frame) : null;
    const after = to + 3 * frame <= sig.duration_s ? frameAt(sig, to + 3 * frame) : null;
    const sides = [before, after].filter((x) => x !== null);
    if (!sides.length) { notMeasured.push({ ...place, reason: 'the title covers the whole movie: there is no picture without it to compare with.' }); continue; }
    const under = sides.length === 2 ? pictureDist(sig, before, sig, after) : 0;
    const steady = sides.every((k) => pictureDist(sig, k, sig, mid) <= PICTURE_CHANGED * 2);
    if (under > PICTURE_CHANGED || !steady) {
      notMeasured.push({ ...place, reason: 'the picture under the title changes, so added detail cannot be told apart from it.' });
      continue;
    }
    const gain = Math.min(...sides.map((k) => detailGain(sig, k, sig, mid)));
    const m = { ...place, measured: { detail_gain: r3(gain) } };
    if (gain > DETAIL_CHANGED) seen.push(m);
    else missing.push({ ...m, line: `The title${t.what ? ` "${t.what}"` : ''} at ${r3(from)}-${r3(to)} s is not in the movie.` });
  }
  return {
    promised_not_seen: missing,
    promised_seen: seen,
    not_measured: notMeasured,
    line: missing.length ? `${missing.length} promised effect${missing.length === 1 ? '' : 's'} not seen in the movie, first at ${missing[0].at_s ?? missing[0].from_s} s.` : `Every measured promise is in the movie (${seen.length} measured, ${notMeasured.length} not measurable).`,
  };
}

// ---------- Movies, results, storage ----------

const stateOf = (file) => {
  const st = fs.statSync(file);
  return { size: st.size, mtime_ms: Math.round(st.mtimeMs) };
};
const hashOf = (x) => crypto.createHash('sha256').update(JSON.stringify(x ?? null)).digest('hex').slice(0, 16);

// One movie as a result names it: fps is the movie's own frame rate (null when the file gives none),
// read_fps the rate its frames were read at.
export function movieSide(sig) {
  return {
    duration_s: sig.duration_s,
    fps: sig.native_fps ? round6(sig.native_fps) : null,
    read_fps: round6(sig.read_fps),
    frames: sig.frames,
    sound_channels: sig.sound?.channels ?? 0,
  };
}

// Both movies from disk, compared, and the new movie's list promises measured. No store.
export async function compareMovies({ oldMovie, newMovie, pairs = null, meant = [], pieces = null, shots = [], titles = [], signal } = {}) {
  const oldSig = await readMovieSignature(oldMovie, { signal });
  const newSig = await readMovieSignature(newMovie, { signal });
  const cmp = compareSignatures(oldSig, newSig, { pairs, meant, pieces });
  const prom = promisedNotSeen(newSig, { shots, titles });
  return {
    old: movieSide(oldSig),
    new: movieSide(newSig),
    ...cmp,
    promised_not_seen: prom.promised_not_seen,
    promised_seen: prom.promised_seen,
    not_measured: prom.not_measured,
    line: [cmp.line, prom.line].join(' '),
  };
}

function storedFor(store, project, version, key = null) {
  const rows = store.db.prepare(`SELECT value FROM observations WHERE project = ? AND name = ? ORDER BY event DESC LIMIT 200`).all(project, OBS_NAME);
  for (const r of rows) {
    try {
      const v = JSON.parse(r.value);
      if (v?.version !== version) continue;
      if (key && v.key !== key) continue;
      return v;
    } catch { /* not ours */ }
  }
  return null;
}

// The call when a version's movie appears. `version` is the new version's ref, `before` the version
// it is compared with (both as the caller names them). Movies are paths on this Mac. The result is
// stored once per pair of movie states (size and modified time of both files) and the same inputs;
// a second call with nothing changed returns the stored result and runs no ffmpeg.
export async function compareVersionMovies(store, project, { version, before = null, oldMovie, newMovie, pairs = null, meant = [], pieces = null, shots = [], titles = [], signal } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  if (typeof version !== 'string' || !version) throw new Refusal({ field: 'version', fix: 'give version: the ref of the version whose movie appeared.' });
  for (const [field, f] of [['oldMovie', oldMovie], ['newMovie', newMovie]]) {
    if (typeof f !== 'string' || !fs.existsSync(f)) throw new Refusal({ field, fix: `give ${field}: the path of a movie file on this Mac.` }, 404);
  }
  const states = { old: stateOf(oldMovie), new: stateOf(newMovie) };
  const key = hashOf({ states, inputs: hashOf({ pairs, meant, pieces, shots, titles }), tool: TOOL_VERSION });
  const hit = storedFor(store, project, version, key);
  if (hit) return { ...hit, stored: true };
  const res = await compareMovies({ oldMovie, newMovie, pairs, meant, pieces, shots, titles, signal });
  const report = { project, version, before, key, states, measured_at: new Date().toISOString(), ...res };
  if (!store.readOnly) {
    const env = extractorActor('movie-compare', 'cut0 movie-compare', TOOL_VERSION);
    const runId = store.startRun(env, project, { params: { version, before } });
    store.observe(runId, [{ name: OBS_NAME, value: report, text: report.line, class: 'D' }]);
  }
  return { ...report, stored: false };
}

// The stored result for a version, or { stored: false } when none was measured yet. Never runs ffmpeg.
export function readMovieCompare(store, project, version, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const scope = !reader.owner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read movie comparisons inside that project.` }, 403);
  }
  store.needProject(project);
  if (typeof version !== 'string' || !version) throw new Refusal({ field: 'version', fix: 'add version: the ref of a version whose movie was compared.' });
  const hit = storedFor(store, project, version);
  if (!hit) return { project, version, stored: false, line: `No movie comparison is stored for ${version} yet: it is made when the version's movie appears.` };
  return { ...hit, stored: true };
}

export function createMovieCompareViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/movie-compare') return undefined;
      for (const k of q.keys()) if (k !== 'project' && k !== 'version') throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on movie-compare: give project and version.` });
      return readMovieCompare(store, q.get('project'), q.get('version'), OWNER_READER);
    },
  };
}
