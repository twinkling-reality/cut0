// Takes pairs of frames all over a clip, has the words in them read, and finds what was put on the clip (clip-marks.mjs).
//
//   readMarks(file, { width, height, duration, rate, stream, shots, words })
//     → { every_s, looked: [first, last], pictures: [...], text: [...], logos: [...], words: [...] }
//
// shots: the shots inside the clip (clip-read.mjs), so that no pair stands on both sides of a cut. words(frames file, w, h,
// frame numbers): the lines read in each. A short clip is read from end to end, of a long one only the places looked at.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { ffmpeg, inputOf } from './media.mjs';
import { planMarks } from './clip-marks.mjs';

const WORKER = new URL('./clip-marks-worker.mjs', import.meta.url);
// Past so many seconds it is quicker to go to each place than to read all of it.
const LONG_SIDE = 1280; const WHOLE_S = 400;
export const none = () => ({ every_s: null, looked: null, pictures: [], text: [], logos: [], words: [] });
const sizeOf = (width, height) => { const k = Math.min(1, LONG_SIDE / Math.max(width, height)); return [width, height].map((v) => Math.max(32, 4 * Math.round((v * k) / 4))); };

// One of these frames, for ffmpeg. It reads a sum of more than a hundred terms as too deep, so they are added two by two.
const anyOf = (list) => (list.length > 1 ? `(${anyOf(list.slice(0, list.length >> 1))}+${anyOf(list.slice(list.length >> 1))})` : `eq(n\\,${list[0]})`);

export async function readMarks(file, { width, height, duration, rate = null, stream = 0, shots = null, words, workDir = os.tmpdir(), wholeTo = WHOLE_S, onProgress } = {}) {
  const [w, h] = sizeOf(width || 1280, height || 720); const samples = planMarks(shots, { rate, duration }); if (!samples.length) return none();
  const fps = shots?.rate || rate || 25; const first = shots?.first_s ?? 0; const out = path.join(workDir, `cut0-marks-${process.pid}-${crypto.randomBytes(6).toString('hex')}`); const at = `${out}-at`;
  const numbers = [...new Set(samples.flatMap((s) => [s.a, s.b]))].sort((a, b) => a - b); const place = new Map(numbers.map((n, i) => [n, i]));
  const shape = `scale=${w}:${h}:flags=area,format=gray`;
  // hardware first; a clip it cannot read is read without it.
  const run = async (args, more) => { try { await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-hwaccel', 'videotoolbox', ...args], more); } catch (e) { if (e?.name === 'AbortError' || e?.over || e?.missing) throw e; await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], more); } };
  try {
    if (duration <= wholeTo) {
      await run(['-y', ...inputOf(file), '-map', `0:v:${stream}`, '-fps_mode', 'passthrough', '-vf', `select='${anyOf(numbers)}',${shape}`, '-frames:v', String(numbers.length), '-f', 'rawvideo', out], { onProgress, duration });
    } else {
      const fd = await fsp.open(out, 'w');
      try {
        for (const [k, s] of samples.entries()) {
          await run(['-y', '-ss', String(Math.max(0, first + (s.a - 0.5) / fps)), ...inputOf(file), '-map', `0:v:${stream}`, '-fps_mode', 'passthrough', '-vf', `select='eq(n\\,0)+eq(n\\,${s.b - s.a})',${shape}`, '-frames:v', s.b === s.a ? '1' : '2', '-f', 'rawvideo', at]);
          const got = await fsp.readFile(at); for (const [i, n] of [s.a, s.b].entries()) { const one = got.subarray(i * w * h, (i + 1) * w * h); if (one.length === w * h) await fd.write(one, 0, one.length, place.get(n) * w * h); }
          onProgress?.((k + 1) / samples.length);
        }
      } finally { await fd.close(); }
    }
    const have = Math.floor((await fsp.stat(out)).size / (w * h)); const look = samples.map((s) => ({ ...s, at: place.get(s.a) })).filter((s) => place.get(s.b) < have); if (!look.length) return none();
    const read = await words(out, w, h, look.map((s) => s.at)); const byFrame = new Map(read.map((x) => [x.frame, x.lines ?? []]));
    // A pair lies side by side in the file but where another pair stands between them.
    const times = new Map(numbers.map((n) => [n, Math.round((first + n / fps) * 1e6) / 1e6]));
    const thread = new Worker(WORKER, { workerData: { file: out, w, h, samples: look.map((s) => ({ ...s, next: place.get(s.b) })), lines: look.map((s) => byFrame.get(s.at) ?? []), times }, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    try {
      const found = await new Promise((resolve, reject) => { thread.on('message', resolve); thread.on('error', reject); thread.on('exit', (c) => reject(new Error(`the thread that reads the marks ended with ${c}`))); });
      return { every_s: Math.round((look.length > 1 ? (times.get(look.at(-1).a) - times.get(look[0].a)) / (look.length - 1) : 0) * 100) / 100, ...found, pictures: found.pictures.map((x) => ({ ...x, px: [x.box.x * width, x.box.y * height, x.box.w * width, x.box.h * height].map(Math.round) })) };
    } finally { thread.removeAllListeners('exit'); await thread.terminate(); }
  } finally { await Promise.all([out, at].map((f) => fsp.rm(f, { force: true }))); }
}
