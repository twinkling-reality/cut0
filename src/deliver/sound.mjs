// The sound of a film file: measured first, then one gain for the whole film, so the parts keep the
// balance the person gave them, and a limiter for the peaks that would pass the limit.
//
// Loudness is measured as ITU-R BS.1770-4 says and EBU R 128 uses it: blocks of 400 ms, one every
// 100 ms, those under -70 LUFS left out, then those more than 10 LU under the mean of the rest. The
// blocks of all the parts together give the loudness of the film before it is made. Peaks are true
// peaks: the sound is looked at four times as finely as it is stored.
//
// The limiter takes no more than the person allows. When reaching the loudness would ask for more at
// any moment, the film is left quieter and the moment is said.
import { ffmpeg, inputOf } from '../media.mjs';
import { Q, seconds } from '../time.mjs';

export const RATE = 48000;
const STEP_S = 0.1;
export const SILENT = -70;
// Under this a film is as good as silent: raising it would raise its noise.
const FAINT = -50;
// What an encoder that throws sound away may add to a peak: the limiter stops this much lower.
const CODED_ROOM = 0.3;

// The place of a frame in samples, the same from wherever it is counted, so no part drifts.
export const sampleOf = (frames, rate) => Number(new Q(BigInt(frames)).div(seconds(rate)).mul(new Q(BigInt(RATE))).roundHalfUp());

// The sound of one part as it goes into the film: from the first frame of its picture, as long as its
// picture to the sample, in two channels at 48 kHz. input: its number among the inputs.
export function soundOf(look, samples, input = 0) {
  const end = `atrim=end_sample=${samples},asetpts=N/SR/TB`;
  if (!look?.sound) return `anullsrc=r=${RATE}:cl=stereo,${end}`;
  return `[${input}:a:${look.sound.at}]asetpts=PTS-(${look.start})/TB,aresample=${RATE}:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_len=${samples},${end}`;
}

// Loudness and true peak every 100 ms: { m, p }, in LUFS and dBTP, the first value 100 ms in.
const MEASURE = 'ebur128=metadata=1:framelog=quiet,ametadata=mode=print:key=lavfi.r128.M:file=-:direct=1,aresample=192000,asetnsamples=n=19200:p=0,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level:file=-:direct=1';
export async function measure(file, filter) {
  const m = [];
  const p = [];
  const at = (x) => { const v = Number(x); return Number.isFinite(v) ? Math.round(v * 100) / 100 : -120; };
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-copyts', ...(file ? inputOf(file) : []), '-filter_complex', `${filter},${MEASURE}[o]`, '-map', '[o]', '-f', 'null', '-'], {
    onLine: (l) => {
      if (l.startsWith('lavfi.r128.M=')) m.push(Math.max(-120, at(l.slice(13))));
      else if (l.startsWith('lavfi.astats.Overall.Peak_level=')) p.push(Math.max(-120, at(l.slice(32))));
    },
  });
  return { m, p };
}
export const measurePart = (look, samples) => measure(look.sound ? look.file : null, soundOf(look, samples));
export const measureFile = (file) => measure(file, `[0:a:0]aresample=${RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`);

const power = (lufs) => 10 ** (lufs / 10);
const meanOf = (list) => 10 * Math.log10(list.reduce((s, x) => s + power(x), 0) / list.length);
// The gated loudness of some momentary values, or null when there is nothing to hear.
export function integrated(values) {
  const heard = values.filter((x) => x > SILENT);
  if (!heard.length) return null;
  const gate = meanOf(heard) - 10;
  return meanOf(heard.filter((x) => x > gate));
}
// The first blocks of a file reach back before its start: they are not whole.
const whole = (m) => m.slice(3);
export const loudnessOf = (list) => integrated(list.flatMap((x) => whole(x.m)));
// The highest true peak of some parts one after the other: { db, part, s }, s from the part's start.
export function peakOf(list) {
  let top = { db: -120, part: 0, s: 0 };
  list.forEach((x, part) => x.p.forEach((db, i) => { if (db > top.db) top = { db, part, s: i * STEP_S }; }));
  return top;
}

// What is done to the sound: { gain, ceiling, takes, loudness, reaches, short }. want: { loudness, peak,
// most }, or null to leave the sound as it is. short: the moment that keeps the film quieter than
// asked, { part, s, over }. lower and more: what the sound made before showed to be missing, under the
// limit and in loudness.
export function levelFor(list, want, { coded = true, lower = 0, more = 0 } = {}) {
  const loudness = loudnessOf(list);
  const top = peakOf(list);
  const none = { gain: 0, ceiling: null, takes: 0, loudness, reaches: loudness, peak: top.db, short: null };
  if (!want) return none;
  if (loudness === null) return { ...none, why: 'silent' };
  if (loudness < FAINT) return { ...none, why: 'faint' };
  const ceiling = want.peak - (coded ? CODED_ROOM : 0) - lower;
  let gain = want.loudness - loudness + more;
  const over = top.db + gain - ceiling;
  let short = null;
  if (over > want.most + 0.05) { gain -= over - want.most; short = { part: top.part, s: top.s, over }; }
  return { gain, ceiling, takes: Math.max(0, Math.min(over, want.most)), loudness, reaches: loudness + gain, peak: top.db, short };
}

// The sound of the whole film in one file: every part in its place, the gain, the limiter when a peak
// asks for it. codec: 'aac' (an .m4a) or 'pcm' (a .mov). Progress is of the sound's length.
export async function makeSound(parts, level, out, { codec, kbps = 256, total, onProgress }) {
  const inputs = [];
  const lines = parts.map((p, k) => {
    const input = p.look.sound ? inputs.push(p.look.file) - 1 : 0;
    return `${soundOf(p.look, p.samples, input)}[s${k}]`;
  });
  const limit = level.takes > 0 ? `,aresample=192000,alimiter=level_in=1:level_out=1:limit=${(10 ** (level.ceiling / 20)).toFixed(6)}:attack=5:release=60:level=disabled:latency=1,aresample=${RATE}` : '';
  const chain = `${lines.join(';')};${parts.map((_, k) => `[s${k}]`).join('')}concat=n=${parts.length}:v=0:a=1${level.gain ? `,volume=${level.gain.toFixed(3)}dB:precision=float` : ''}${limit},apad=whole_len=${total},atrim=end_sample=${total}[o]`;
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-copyts', ...inputs.flatMap((f) => inputOf(f)), '-filter_complex', chain, '-map', '[o]', '-map_metadata', '-1',
    ...(codec === 'aac' ? ['-c:a', 'aac', '-b:a', `${kbps}k`, '-f', 'mp4'] : ['-c:a', 'pcm_s24le', '-f', 'mov']), out], { onProgress, duration: total / RATE });
}
