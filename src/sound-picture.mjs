// The picture of a sound (a spectrogram) of a few seconds of a version or a clip, worked out on this Mac when
// it is asked for and kept nowhere: time runs left to right, pitch low to high, and each cell says how loud that
// pitch is then. With it what cut0 knows about the same seconds: where the cuts are, the words, which word a
// cut goes through, and where its own listening heard laughing or music. Two voices at once is not among them:
// cut0 cannot tell that.
//
//   GET /api/board/sound-picture?project=<id>&from_s=<n>&to_s=<n>&version=<id>[&movie=<preview id>&movie_from_s=<n>]
//   GET /api/board/sound-picture?project=<id>&from_s=<n>&to_s=<n>&clip=<asset>
//
// Of a version the seconds are the film's, as /api/board/shots has them. Its sound is taken from the movie
// that plays it (movie, where from_s is at movie_from_s in it), since that is what he hears; without one only
// the marks are given.
import { Refusal, checkProjectId } from './refusal.mjs';
import { ffmpeg, inputOf, withQos } from './media.mjs';
import { round6 } from './records.mjs';
import { SOUND_PICTURE } from './see-with.mjs';
import { wordCutsOf } from './word-cuts.mjs';
import { OWNER_READER } from './continuity/context.mjs';

export const MOST_S = 20;
export const RATE = 16000;
const HOP = 80; // a column each 5 ms
const WINDOW = 900; // 56 ms: the lines of a low voice stand apart, and a cut stays sharp
const SIZE = 2048;
const ROWS = 144;
const LOWEST_HZ = 60;
const HIGHEST_HZ = 7600;
// A cell is one byte: 0 is this many dB under full scale, 255 is full scale.
export const FLOOR_DB = -100;
// As everywhere in cut0 (assemble.mjs): a cut this close to a word's edge does not go through it.
const WORD_MARGIN_S = 0.04;
const SAME_CUT_S = 0.06;

// ---------- the sound ----------

// The sound of a file from a to b: samples of one channel, and how loud it is (LUFS, null for silence).
export async function soundOf(file, a, b) {
  const parts = [];
  // Whoever asked for it waits.
  const { stderr } = await withQos('nice', () => ffmpeg(['-nostdin', '-hide_banner', '-nostats', '-ss', String(a), '-t', String(b - a), ...inputOf(file), '-map', '0:a:0', '-vn',
    '-af', `ebur128=framelog=quiet,aresample=${RATE}:first_pts=0`, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { onData: (d) => parts.push(d) }));
  const bytes = Buffer.concat(parts);
  const pcm = new Float32Array(bytes.length >> 1);
  for (let i = 0; i < pcm.length; i++) pcm[i] = bytes.readInt16LE(i * 2) / 32768;
  const said = Number(/Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/.exec(stderr)?.[1]);
  return { pcm, lufs: Number.isFinite(said) && said > -70 ? said : null };
}

// ---------- its picture ----------

const mel = (hz) => 2595 * Math.log10(1 + hz / 700);
const hzOf = (m) => 700 * (10 ** (m / 2595) - 1);
// The pitch at the middle of each row, lowest first.
export const PITCHES = Array.from({ length: ROWS }, (_, r) => hzOf(mel(LOWEST_HZ) + ((r + 0.5) / ROWS) * (mel(HIGHEST_HZ) - mel(LOWEST_HZ))));

const HANN = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / WINDOW));
const GAIN = 2 / HANN.reduce((n, x) => n + x, 0);
const TURN = Array.from({ length: Math.log2(SIZE) }, (_, k) => [Math.cos(-Math.PI / 2 ** k), Math.sin(-Math.PI / 2 ** k)]);
function fft(re, im) {
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let half = 1, k = 0; half < SIZE; half <<= 1, k++) {
    const [wr, wi] = TURN[k];
    for (let at = 0; at < SIZE; at += half << 1) {
      let cr = 1;
      let ci = 0;
      for (let n = at; n < at + half; n++) {
        const m = n + half;
        const tr = re[m] * cr - im[m] * ci;
        const ti = re[m] * ci + im[m] * cr;
        re[m] = re[n] - tr;
        im[m] = im[n] - ti;
        re[n] += tr;
        im[n] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

// The picture: { cols, rows, hop_s, levels }, levels a byte a cell, a column at a time, the lowest pitch first.
export function pictureOf(pcm, seconds) {
  const cols = Math.max(1, Math.round((seconds * RATE) / HOP));
  const levels = Buffer.alloc(cols * ROWS);
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  // Each row reads the bins its pitch lies between, or the loudest of those its band covers.
  const bins = PITCHES.map((hz, r) => {
    const lo = r ? (PITCHES[r - 1] + hz) / 2 : LOWEST_HZ;
    const hi = r < ROWS - 1 ? (PITCHES[r + 1] + hz) / 2 : HIGHEST_HZ;
    return { at: (hz * SIZE) / RATE, lo: Math.ceil((lo * SIZE) / RATE), hi: Math.floor((hi * SIZE) / RATE) };
  });
  const power = new Float64Array(SIZE / 2 + 1);
  for (let c = 0; c < cols; c++) {
    re.fill(0);
    im.fill(0);
    const from = Math.round((c + 0.5) * HOP - WINDOW / 2);
    for (let i = 0; i < WINDOW; i++) { const x = pcm[from + i]; if (x) re[i] = x * HANN[i]; }
    fft(re, im);
    for (let k = 0; k < power.length; k++) power[k] = (re[k] * re[k] + im[k] * im[k]) * GAIN * GAIN;
    for (let r = 0; r < ROWS; r++) {
      const { at, lo, hi } = bins[r];
      const k = Math.floor(at);
      let p = power[k] + (power[k + 1] - power[k]) * (at - k);
      for (let b = lo; b <= hi; b++) if (power[b] > p) p = power[b];
      const db = p > 0 ? 10 * Math.log10(p) : FLOOR_DB;
      levels[c * ROWS + r] = Math.max(0, Math.min(255, Math.round(((db - FLOOR_DB) / -FLOOR_DB) * 255)));
    }
  }
  return { cols, rows: ROWS, hop_s: HOP / RATE, levels };
}

// ---------- what cut0 knows about the same seconds ----------

const newest = (rows) => { const top = Math.max(0, ...rows.map((r) => Number(String(r.run).slice(1)) || 0)); return rows.filter((r) => Number(String(r.run).slice(1)) === top); };
const read = (store, project, asset, name) => newest(store.db.prepare('SELECT run, in_s, out_s, value FROM observations WHERE project = ? AND asset = ? AND name = ? ORDER BY event').all(project, asset, name))
  .flatMap((r) => { try { return [{ ...r, value: JSON.parse(r.value) }]; } catch { return []; } });
// The words of a clip that touch a to b, each with its own times there; null where cut0 has no words of it.
function wordsOf(store, project, asset, a, b) {
  const rows = read(store, project, asset, 'speech.text');
  if (!rows.length) return null;
  return rows.flatMap((r) => (Array.isArray(r.value?.words) ? r.value.words : []))
    .filter((w) => Array.isArray(w) && Number.isFinite(w[0]) && Number.isFinite(w[1]) && w[1] > w[0] && w[1] > a && w[0] < b)
    .map(([x, y, text]) => ({ in_s: x, out_s: y, text: String(text ?? '').trim() }));
}
const HEARD = [['laughing', /laugh|giggl|chuckl|snicker/i], ['music', /^(music|singing)$/i]];
const SURE = 0.5;
function heardIn(store, project, asset, a, b) {
  const windows = read(store, project, asset, 'sound.windows').flatMap((r) => (Array.isArray(r.value?.windows) ? r.value.windows : []));
  const out = [];
  for (const [kind, like] of HEARD) {
    for (const w of windows) {
      const [from, to] = [w.t, w.t + (w.d ?? 1)];
      const sure = Math.max(0, ...(w.top ?? []).filter(([n]) => like.test(String(n))).map(([, share]) => Number(share) || 0));
      if (!(sure >= SURE) || !(from < b && to > a)) continue;
      const last = out.at(-1);
      if (last?.kind === kind && from <= last.out_s) last.out_s = Math.max(last.out_s, to); else out.push({ kind, in_s: from, out_s: to });
    }
  }
  return out;
}

// What stands between a and b of these shots (as /api/board/shots has them), in the film's seconds:
//   cuts   [{ at_s, word }], word the one the cut goes through: { text, in_s, out_s }, its whole length as it was
//          said, so that what is missing of it can be shown; null where it goes through none
//   words  [{ text, in_s, out_s, cut }] as they are heard, cut to their shot
//   heard  [{ kind: "laughing" | "music", in_s, out_s }]
//   words_known  false where cut0 has no words of one of the clips: no mark then means nothing
// through: the cuts of the version cut0 knows go through a word (word-cuts.mjs), each with its at_s. The file of a
// followed version says where its picture is cut, and the sound may run on under that: no word is marked as cut there.
// Without it each cut is taken as one of the sound too.
export function marksIn(store, project, shots, a, b, { through: known_cuts = null } = {}) {
  const cuts = new Map();
  const words = [];
  const heard = [];
  let known = true;
  const cutAt = (t, word = null) => { const k = round6(t); if (t <= a + 0.02 || t >= b - 0.02) return; if (word || !cuts.has(k)) cuts.set(k, { at_s: k, word }); };
  for (const s of shots) {
    const clip = s.clip ?? null;
    const [from, to] = [s.film_in_s, s.film_out_s];
    if (!clip || typeof s.source_in_s !== 'number' || !(to > a && from < b)) continue;
    // Where the sound of the shot starts and ends on its clip: with its picture, unless the version says otherwise.
    const start = s.sound_in_s ?? s.source_in_s;
    const end = s.sound_out_s ?? s.source_out_s;
    const film = (t) => from + (t - s.source_in_s);
    const said = wordsOf(store, project, clip, start, end);
    if (!said) known = false;
    const heardCut = (t) => !known_cuts || known_cuts.some((x) => Math.abs(x.at_s - film(t)) <= SAME_CUT_S);
    const through = (t) => (heardCut(t) ? said?.find((w) => t > w.in_s + WORD_MARGIN_S && t < w.out_s - WORD_MARGIN_S) : null) ?? null;
    const placed = (w) => (w ? { text: w.text, in_s: round6(film(w.in_s)), out_s: round6(film(w.out_s)) } : null);
    cutAt(film(start), placed(through(start)));
    cutAt(film(end), placed(through(end)));
    for (const w of said ?? []) {
      const [x, y] = [Math.max(w.in_s, start), Math.min(w.out_s, end)];
      if (y - x > 0.02 && film(y) > a && film(x) < b) words.push({ text: w.text, in_s: round6(film(x)), out_s: round6(film(y)), cut: (x > w.in_s + WORD_MARGIN_S && heardCut(x)) || (y < w.out_s - WORD_MARGIN_S && heardCut(y)) });
    }
    for (const x of heardIn(store, project, clip, start, end)) {
      const [i, o] = [Math.max(a, film(Math.max(x.in_s, start))), Math.min(b, film(Math.min(x.out_s, end)))];
      if (o > i) heard.push({ kind: x.kind, in_s: round6(i), out_s: round6(o) });
    }
  }
  return { cuts: [...cuts.values()].sort((x, y) => x.at_s - y.at_s), words: words.sort((x, y) => x.in_s - y.in_s), heard, words_known: known };
}

// ---------- the read ----------

const FIELDS = new Set(['project', 'version', 'clip', 'from_s', 'to_s', 'movie', 'movie_from_s']);
const number = (q, k) => {
  const n = q.has(k) && q.get(k).trim() !== '' ? Number(q.get(k)) : NaN;
  if (!Number.isFinite(n) || n < 0) throw new Refusal({ field: k, fix: `${k} is a number of seconds.` });
  return n;
};

// shots(project, version): the shots of a version, as the board reads them. clipFile(asset) and
// movieFile(id): the file that plays a clip or a movie, or null. All three are handed in by the daemon.
export function createSoundPictures({ store, shots, clipFile, movieFile }) {
  async function soundPicture(q) {
    for (const k of q.keys()) if (!FIELDS.has(k)) throw new Refusal({ field: k.slice(0, 40), fix: 'a sound picture takes project, from_s, to_s, and a version (with movie and movie_from_s) or a clip.' });
    const project = q.get('project');
    checkProjectId(project, 'project');
    store.needProject(project);
    const [a, b] = [number(q, 'from_s'), number(q, 'to_s')];
    if (!(b > a) || b - a > MOST_S) throw new Refusal({ field: 'to_s', fix: `to_s is after from_s, by ${MOST_S} seconds at most.` });
    const [version, clip] = [q.get('version'), q.get('clip')];
    if (!version === !clip) throw new Refusal({ field: 'version', fix: 'name a version or a clip, one of them.' });
    let file;
    let at = a;
    let rows;
    if (clip) {
      const asset = store.getAsset(clip);
      if (!asset || !store.assetPaths(clip).some((x) => x.project === project)) throw new Refusal({ field: 'clip', fix: 'this clip is not in this film.' }, 404);
      file = clipFile(clip);
      rows = [{ clip, film_in_s: 0, film_out_s: asset.duration, source_in_s: 0, source_out_s: asset.duration }];
    } else {
      rows = shots(project, version).shots;
      file = q.get('movie') ? movieFile(q.get('movie')) : null;
      at = q.has('movie_from_s') ? number(q, 'movie_from_s') : a;
    }
    const said = { project, ...(version ? { version } : { clip }), from_s: a, to_s: b, ...marksIn(store, project, rows, a, b, version ? { through: wordCutsOf(store, project, version, rows, OWNER_READER).cuts } : {}) };
    if (!file) return { ...said, lufs: null, picture: null };
    const { pcm, lufs } = await soundOf(file, at, at + b - a).catch((e) => { if (e?.missing) throw e; return { pcm: null, lufs: null }; });
    if (!pcm?.length) return { ...said, lufs: null, picture: null };
    const { levels, ...picture } = pictureOf(pcm, b - a);
    return { ...said, lufs, called: { name: SOUND_PICTURE.name, line: SOUND_PICTURE.line }, picture: { ...picture, floor_db: FLOOR_DB, lowest_hz: LOWEST_HZ, highest_hz: HIGHEST_HZ, levels: levels.toString('base64') } };
  }
  return { route: (p, q) => (p === '/api/board/sound-picture' ? soundPicture(q) : undefined) };
}
