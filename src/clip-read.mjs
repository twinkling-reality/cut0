// Reads the shots inside a clip off its file: ffmpeg gives every frame at the size of a stamp, and a thread of its
// own holds them against each other (clip-shots.mjs), so the daemon goes on answering meanwhile.
//
//   readShots(file, { width, height, duration, rate })
//     → { frames, rate, first_s, changes: [{ kind, from, to, from_s, to_s, plain }], flashes: [...] }
//
// Frames are counted from 0. Times are seconds in the clip, the start of the frame they name, so [to_s of one change,
// from_s of the next) is a shot from its first frame to the end of its last. A long clip is read in stretches
// that lie over each other, never held in memory whole.
//
//   cameraClip(file, { stream })   the same record of a clip that its camera wrote: one shot, and no frame is read for it; else null
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { cameraWrote, ffmpeg, inputOf, nicedCmd, run } from './media.mjs';

export const STAMP = 96; // pixels of the long side
const WORKER = new URL('./clip-shots-worker.mjs', import.meta.url);
const WAITING = 48 * 1024 * 1024; // bytes of frames on their way to the thread; more than that and ffmpeg waits
const HEAP_MB = 768;

export function stampOf(width, height) {
  const w = Number(width) || 16; const h = Number(height) || 9; const even = (x) => Math.max(18, 2 * Math.round(x / 2));
  return w >= h ? [STAMP, even((STAMP * h) / w)] : [even((STAMP * w) / h), STAMP];
}
// A path inside a filter graph option.
const inGraph = (p) => p.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:').replace(/,/g, '\\,');
const r6 = (x) => Math.round(x * 1e6) / 1e6;

export async function cameraClip(file, { stream = 0 } = {}) {
  let probed; try { probed = JSON.parse((await run(...nicedCmd('ffprobe', ['-v', 'error', ...inputOf(file), '-print_format', 'json', '-show_format', '-show_streams']), { timeoutMs: 30000 })).stdout); } catch { return null; }
  const v = (probed.streams ?? []).filter((s) => s.codec_type === 'video')[stream]; const long = Number(v?.duration ?? probed.format?.duration); if (!(long > 0) || !cameraWrote(probed)) return null;
  const [a, b = 1] = String(v.avg_frame_rate ?? '').split('/').map(Number); const rate = a / b > 0 ? a / b : 25; const first = Math.max(0, (Number(v.start_time) || 0) - (Number(probed.format.start_time) || 0));
  return { frames: Number(v.nb_frames) || Math.round(long * rate), rate: Math.round(rate * 1000) / 1000, first_s: r6(first), end_s: r6(first + long), changes: [], flashes: [] };
}

// The frames themselves, to a function that may ask for time: { frames, times } of what was read.
async function stamps(file, { w, h, stream, duration, onProgress, onData, workDir, hardware }) {
  const at = path.join(workDir, `cut0-times-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  const vf = [`scale=${w}:${h}:flags=area`, 'format=yuv444p', 'settb=1/1000000', 'metadata=mode=add:key=at:value=1', `metadata=mode=print:file='${inGraph(at)}'`].join(',');
  try {
    await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...(hardware ? ['-hwaccel', 'videotoolbox'] : []), ...inputOf(file),
      '-map', `0:v:${stream}`, '-fps_mode', 'passthrough', '-vf', vf, '-f', 'rawvideo', 'pipe:1'], { onProgress, duration, onData });
    const times = []; for (const m of (await fsp.readFile(at, 'utf8')).matchAll(/^frame:(\d+)\s+pts:(-?\d+)/gm)) times[Number(m[1])] = Number(m[2]) / 1e6;
    return times;
  } finally { await fsp.rm(at, { force: true }); }
}

export async function readShots(file, { width, height, duration, rate = null, stream = 0, onProgress, workDir = os.tmpdir(), hardware = true } = {}) {
  const [w, h] = stampOf(width, height);
  const once = async (hw) => {
    const thread = new Worker(WORKER, { workerData: { w, h, rate: Number(rate) || null }, resourceLimits: { maxOldGenerationSizeMb: HEAP_MB } });
    let wake = null; let fail = null; let sent = 0; let read = 0;
    const answer = new Promise((resolve, reject) => {
      fail = reject;
      thread.on('message', (m) => { if (m.read) { read = m.read; if (sent - read < WAITING / 2) { wake?.(); wake = null; } } else resolve(m); });
      thread.on('error', reject); thread.on('exit', (code) => reject(new Error(`the thread that reads the shots ended with ${code}`)));
    });
    answer.catch(() => { wake?.(); wake = null; });
    try {
      const times = await stamps(file, { w, h, stream, duration, onProgress, workDir, hardware: hw, onData: (d) => {
        const own = new Uint8Array(d); sent += own.length; thread.postMessage({ data: own }, [own.buffer]);
        return sent - read > WAITING ? new Promise((r) => { wake = r; }) : null;
      } });
      thread.postMessage({ end: true });
      const out = await answer; if (out.error) throw new Error(out.error);
      return placed(out, times);
    } catch (e) { fail(e); throw e; } finally { thread.removeAllListeners('exit'); await thread.terminate(); }
  };
  if (!hardware) return once(false);
  try { return await once(true); } catch (e) { if (e?.name === 'AbortError' || e?.over || e?.missing) throw e; return once(false); }
}

// What was found, with the time of each frame it names. The clip's rate is told by its frames.
export function placed({ frames, changes, flashes }, times) {
  const steps = []; for (let i = 1; i < times.length; i++) if (times[i] > times[i - 1]) steps.push(times[i] - times[i - 1]);
  const step = steps.length ? steps.sort((a, b) => a - b)[steps.length >> 1] : 0;
  const at = (i) => r6(i < times.length ? times[i] : (times.at(-1) ?? 0) + step * (i - times.length + 1));
  // A camera that swings round and writes no frame for a moment shows another picture in the next one. What was edited has
  // its frames there, and a picture that stands may go without: only where both come together it is no cut.
  const real = changes.filter((x) => !(x.turning && x.from > 0 && times[x.from] - times[x.from - 1] > step * 1.8)).map(({ turning, ...x }) => x);
  const named = (x) => ({ ...x, from_s: at(x.from), to_s: at(x.to), ...(x.plain ? { plain_s: x.plain.map(at) } : {}) });
  return { frames, rate: step ? Math.round((1 / step) * 1000) / 1000 : null, first_s: at(0), end_s: at(frames), changes: real.map(named), flashes: flashes.map(named) };
}
