// How loud a cut is along its length, heard once and kept. Hearing it is the one slow step in the shape of a cut
// (film-shape-read.mjs): the whole movie is read for it. So it is done when a cut is sent or found, and not when somebody
// opens it, behind the one gate for heavy work.
//
// What was heard is a small file: beside the lists of the cut where the kit sent it (kit/preview.mjs, which listens to each
// cut anyway), else in cut0's own folder. It names the size and the date of the movie, and counts for no other.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { beginsOf } from './counted-in.mjs';
import { openGate } from './heavy/gate.mjs';
import { ffmpeg, inputOf, withJobSignal, withQos } from './media.mjs';

// The name of that file beside a cut's lists.
export const SOUND_FILE = 'SOUND.json';
// So many are kept in cut0's own folder; the oldest goes first.
const KEEP = 60;
// The phone copy has the sound of the movie, and is a hundredth of its size. It stands for it where it is as long.
const AS_LONG_S = 0.6;

// The filter that says it, ten times a second, and the reader of its lines: { filter, onLine, along() }. along: { t0, step,
// values } in LUFS, or null where nothing was heard.
export function hearing() {
  const values = [];
  return {
    filter: 'ebur128=metadata=1:framelog=quiet,ametadata=mode=print:key=lavfi.r128.M:file=-:direct=1',
    onLine: (l) => { if (l.startsWith('lavfi.r128.M=')) values.push(Number(l.slice(13))); },
    // Each is of the 0.4 seconds before its own end.
    along: () => (values.length ? { t0: -0.1, step: 0.1, values } : null),
  };
}
// null: it has no sound. Throws where it could not be heard.
export async function loudOf(file) {
  const h = hearing();
  try {
    await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...inputOf(file), '-map', '0:a:0', '-vn', '-af', h.filter, '-f', 'null', '-'], { onLine: h.onLine });
  } catch (e) {
    if (/matches no streams/i.test(e?.stderr ?? '')) return null;
    throw e;
  }
  return h.along();
}

// How loud it is from a to b, in LUFS: the mean of what lies in it whole, null where that is not known. Silence counts as FLOOR_LUFS.
export const FLOOR_LUFS = -70;
export function loudIn(loud, a, b) {
  if (!loud) return null; const at = (s) => (s - loud.t0) / loud.step; let sum = 0; let n = 0;
  for (let i = Math.max(0, Math.ceil(at(a + 0.2) - 1e-6)); i <= Math.min(loud.values.length - 1, Math.floor(at(b - 0.2) + 1e-6)); i++) { const v = loud.values[i]; sum += 10 ** (Math.max(FLOOR_LUFS, Number.isFinite(v) ? v : FLOOR_LUFS) / 10); n++; }
  return n ? 10 * Math.log10(sum / n) : null;
}

const markOf = (file) => { try { const st = fs.statSync(file); return st.isFile() ? { bytes: st.size, time: Math.round(st.mtimeMs) } : null; } catch { return null; } };
export function writeSound(to, movie, loud) {
  const of = markOf(movie);
  if (!of) return;
  const tmp = `${to}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify({ movie: of, ...(loud ? { t0: loud.t0, step: loud.step, tenths: loud.values.map((v) => (Number.isFinite(v) ? Math.round(v * 10) : null)) } : { sound: false }) })}\n`);
    fs.renameSync(tmp, to);
  } catch { fs.rmSync(tmp, { force: true }); }
}
// undefined where it is not there, is of another movie or cannot be read.
export function readSound(from, movie) {
  const of = markOf(movie);
  let v;
  try { v = of && JSON.parse(fs.readFileSync(from, 'utf8')); } catch { return undefined; }
  if (!v || v.movie?.bytes !== of.bytes || v.movie?.time !== of.time) return undefined;
  if (v.sound === false) return null;
  if (!Array.isArray(v.tenths) || !v.tenths.length || !(v.step > 0) || !Number.isFinite(v.t0)) return undefined;
  return { t0: v.t0, step: v.step, values: v.tenths.map((x) => (Number.isFinite(x) ? x / 10 : NaN)) };
}

// of a cut: { movie, small, dir, long_s }: its movie, its phone copy or null, the folder of its lists or null, and how long it is.
export function createFilmSound({ dataDir = null, heavy = openGate, log = () => {} } = {}) {
  const own = dataDir && path.join(dataDir, 'heard');
  const fileOf = (movie) => { const m = markOf(movie); return own && m ? path.join(own, `${crypto.createHash('sha256').update(`${movie}\u0000${m.bytes}\u0000${m.time}`).digest('hex').slice(0, 24)}.json`) : null; };
  const recent = new Map();
  const keep = (movie, loud) => {
    const m = markOf(movie);
    recent.set(movie, { of: `${m?.bytes} ${m?.time}`, loud });
    if (recent.size > 8) recent.delete(recent.keys().next().value);
    return loud;
  };
  // What is known without listening: undefined where nothing is.
  function known({ movie, dir }) {
    const m = markOf(movie);
    if (!m) return null;
    const was = recent.get(movie);
    if (was?.of === `${m.bytes} ${m.time}`) return was.loud;
    for (const from of [dir && path.join(dir, SOUND_FILE), fileOf(movie)]) {
      const loud = from ? readSound(from, movie) : undefined;
      if (loud !== undefined) return keep(movie, loud);
    }
    return undefined;
  }
  async function listen(cut) {
    const m = [markOf(cut.movie), cut.small && cut.small !== cut.movie ? markOf(cut.small) : null];
    let loud;
    if (m[1] && m[1].bytes < m[0]?.bytes && m[1].time >= m[0].time - 1000) {
      loud = await loudOf(cut.small).catch((e) => { if (e?.name === 'AbortError') throw e; return null; });
      if (!loud || Math.abs(loud.values.length * loud.step - cut.long_s) > AS_LONG_S) loud = undefined;
    }
    if (loud === undefined) loud = await loudOf(cut.movie);
    const to = fileOf(cut.movie);
    if (to) {
      fs.mkdirSync(own, { recursive: true, mode: 0o700 });
      writeSound(to, cut.movie, loud);
      const all = fs.readdirSync(own).map((f) => ({ f: path.join(own, f), t: fs.statSync(path.join(own, f), { throwIfNoEntry: false })?.mtimeMs ?? 0 })).sort((a, b) => b.t - a.t);
      for (const { f } of all.slice(KEEP)) fs.rmSync(f, { force: true });
    }
    return keep(cut.movie, loud);
  }
  const waiting = new Map();
  const end = new AbortController();
  // now: somebody waits for it, so it stands in no line but for memory. null: without sound, or it could not be heard now.
  function hear(cut, { now = false } = {}) {
    const loud = known(cut);
    if (loud !== undefined) return Promise.resolve(loud);
    const key = `${cut.movie}\u0000${now}`;
    if (!waiting.has(key)) {
      waiting.set(key, withJobSignal(end.signal, () => heavy.run({ kind: 'listening to a cut', now, signal: end.signal }, () => { const was = known(cut); return was !== undefined ? was : withQos(now ? 'owner' : 'utility', () => listen(cut)); }))
        .catch((e) => { if (!end.signal.aborted) log(`a cut could not be listened to: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`); return undefined; })
        .finally(() => waiting.delete(key)));
    }
    return waiting.get(key);
  }
  // Where sounds begin in some seconds of it (counted-in.mjs), kept while cut0 runs. null: it could not be heard now.
  const places = new Map();
  function begins(cut, spans) {
    const m = markOf(cut.movie); if (!m) return Promise.resolve(null); const key = JSON.stringify([cut.movie, m, spans]);
    if (!places.has(key)) {
      if (places.size > 20) places.delete(places.keys().next().value);
      places.set(key, withJobSignal(end.signal, () => heavy.run({ kind: 'listening to a cut', now: true, signal: end.signal }, () => withQos('owner', () => beginsOf(cut.movie, spans))))
        .catch((e) => { places.delete(key); if (!end.signal.aborted) log(`some seconds of a cut could not be listened to: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`); return null; }));
    }
    return places.get(key);
  }
  return { known, hear, begins, close: () => end.abort() };
}
