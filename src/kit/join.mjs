// The pieces of a film joined into a movie: the pictures as they are, one after another, and the sound made into AAC once,
// over the whole. It begins at 0 with its first picture, at the rate of the film, and its sound ends with its last one. (Joined
// from parts that have AAC in them, the pictures would begin 21 ms after the sound, and each part with a gap in it.)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg } from '../media.mjs';
import { halfMade } from './half-made.mjs';

export const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
export const HZ = 48000;
const quoted = (f) => `'${f.replace(/'/g, "'\\''")}'`;
export const lufsIn = (stderr) => { const v = Number(/Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/.exec(stderr)?.[1]); return Number.isFinite(v) && v > -70 ? v : null; };
// How many samples of sound go with so many frames.
export const samplesOf = (frames, fps) => Math.round((frames * HZ) / fps);
// The end of the command that writes a movie with `samples` of sound: AAC comes in steps of 1024, so the last is cut to
// where the pictures end, and the lengths are counted in samples, which every rate comes out even in.
export const movieArgs = (samples, audioBitrate) => ['-c:a', 'aac', '-b:a', audioBitrate, '-ar', String(HZ), '-bsf:a', `setts=duration=if(gt(PTS+DURATION\\,${samples})\\,max(1\\,${samples}-PTS)\\,DURATION)`, '-movie_timescale', String(HZ), '-movflags', '+faststart'];

// Which way the parts of a movie are made, written down beside it: to be raised where the same list comes out otherwise than
// before. A movie of a cut0 from before there was one has none.
export const WAY = 1;
export const readNote = (out) => { try { return JSON.parse(fs.readFileSync(`${out}.kit.json`, 'utf8')); } catch { return null; } };
const bytesOf = (f) => fs.statSync(f, { throwIfNoEntry: false })?.size ?? null;

// Pieces one after another for ffmpeg's concat. Where each starts is counted from the first frame, so that no rounding adds up over a long film.
export function listed(pictures, fps) {
  let at = 0; const us = (n) => Math.round((n * 1e6) / fps);
  return `${pictures.map((x) => { const from = us(at); at += x.frames; return `file ${quoted(x.file)}\nduration ${((us(at) - from) / 1e6).toFixed(6)}`; }).join('\n')}\n`;
}

// parts: [{ pictures: [{ file, frames }], sound, frames }], as renderPartFromTsv gives them. loudness: one gain over the
// whole brings it there, so that what was mixed louder or softer stays so. again: made even where it is there already.
// Gives { of, skipped }: of names what it is made of, and a note beside the movie keeps that.
export async function joinParts(parts, out, { fps, audioBitrate = '192k', loudness = null, again = false } = {}) {
  const of = crypto.createHash('sha256').update(JSON.stringify([3, fps, audioBitrate, loudness, parts.map((p) => [p.pictures.map((x) => [path.basename(x.file), x.frames]), path.basename(p.sound), p.frames])])).digest('hex');
  const was = readNote(out);
  const note = () => fs.writeFileSync(`${out}.kit.json`, `${JSON.stringify({ of, bytes: bytesOf(out), made: WAY })}\n`);
  // Made of the very same parts, it is as it would be made now.
  if (!again && was?.of === of && was.bytes === bytesOf(out)) { if (was.made !== WAY) note(); return { of, skipped: true }; }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = halfMade(path.dirname(out), 'join');
  try {
    const list = path.join(tmp, 'pieces.txt');
    fs.writeFileSync(list, listed(parts.flatMap((p) => p.pictures), fps));
    let frames = 0;
    const lengths = parts.map((p) => { const from = samplesOf(frames, fps); frames += p.frames; return samplesOf(frames, fps) - from; });
    const sounds = parts.flatMap((p) => ['-i', p.sound]);
    const each = lengths.map((n, i) => `[${i}:a:0]aresample=${HZ},aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_len=${n},atrim=end_sample=${n},asetpts=PTS-STARTPTS[s${i}]`);
    const joined = `${each.join(';')};${lengths.map((_, i) => `[s${i}]`).join('')}concat=n=${lengths.length}:v=0:a=1`;
    let louder = '';
    if (loudness !== null) {
      const { stderr } = await ffmpeg(['-nostdin', '-hide_banner', '-nostats', ...sounds, '-filter_complex', `${joined},ebur128=framelog=quiet[sound]`, '-map', '[sound]', '-f', 'null', '-']);
      const is = lufsIn(stderr);
      if (is !== null) louder = `,volume=${(loudness - is).toFixed(2)}dB,alimiter=limit=0.8:level=0:latency=1`;
    }
    const half = path.join(tmp, `whole${path.extname(out)}`);
    await ffmpeg([...QUIET, ...sounds, '-f', 'concat', '-safe', '0', '-i', list, '-filter_complex', `${joined}${louder}[sound]`, '-map', `${parts.length}:v:0`, '-map', '[sound]', '-c:v', 'copy', ...movieArgs(samplesOf(frames, fps), audioBitrate), half]);
    fs.renameSync(half, out);
    note();
    return { of, skipped: false };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
