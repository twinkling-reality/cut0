// The copy of a cut for a phone: under 30 MB, with its running clock. Its picture is made in stretches of a few shots, each kept
// (made.mjs) by what it shows and which second of the film it begins at, so that of a changed cut only the stretches with another
// picture, or with another time in the corner, are made; the sound is made beside them.
import fs from 'node:fs';
import path from 'node:path';
import { encodeH264, ffmpeg, h264Args, parseEncoderMode, resolveH264Encoders } from '../media.mjs';
import { clockOn } from './clock.mjs';
import { halfMade } from './half-made.mjs';
import { sizeWithin } from './init.mjs';
import { QUIET, listed, movieArgs, samplesOf } from './join.mjs';

export const PHONE_MAX_BYTES = 30 * 1024 * 1024;
const PHONE_TARGET_MB = 27.6;
const LEAST_S = 12; // so long is a stretch at least: x264 shares out its bytes over a stretch
const LAST_S = 6; // what is left at the end goes with the stretch before it where it is shorter

export function computePhoneBitrate(durationS, { targetMb = PHONE_TARGET_MB, audioKbps = 96 } = {}) {
  const dur = Math.max(1, Number(durationS) || 1);
  const totalKbps = (targetMb * 8192) / dur;
  const videoKbps = Math.max(180, Math.min(4500, Math.floor(totalKbps - audioKbps - 12)));
  const width = videoKbps < 260 ? 640 : videoKbps < 480 ? 960 : 1280;
  const height = videoKbps < 260 ? 360 : videoKbps < 480 ? 540 : 720;
  return { videoKbps, audioKbps, width, height };
}

// The rate goes down in steps, so that a film that is a few seconds longer or shorter than the last cut keeps the stretches it has.
const STEP = 1.05;
const inSteps = (kbps) => (kbps >= 4500 ? kbps : Math.max(180, Math.floor(180 * STEP ** Math.floor(Math.log(kbps / 180) / Math.log(STEP) + 1e-9))));

// pictures: [{ file, frames }] of the whole film. Gives [{ from, frames, of }]: the first frame of each stretch, how many it has, and what it shows.
export function stretchesOfFilm(pictures, fps) {
  const out = []; let at = 0;
  for (const p of pictures) {
    const last = out.at(-1);
    if (!last || last.frames >= LEAST_S * fps) out.push({ from: at, frames: 0, of: [] });
    out.at(-1).frames += p.frames; out.at(-1).of.push(path.basename(p.file)); at += p.frames;
  }
  if (out.length > 1 && out.at(-1).frames < LAST_S * fps) { const { frames, of } = out.pop(); out.at(-1).frames += frames; out.at(-1).of.push(...of); }
  return out;
}

// inputPath: the whole film, joined from these pictures. keep: madeIn. size: the shape of the film.
// It is put in its place once it is whole and small enough: one that failed leaves the one that is there.
export async function encodePhoneMp4(inputPath, outPath, frames, { fps, rate = null, maxBytes = PHONE_MAX_BYTES, clock = false, keep, pictures, size = null, encoder = 'auto' }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const encoderMode = parseEncoderMode(encoder);
  const [primaryEnc] = await resolveH264Encoders({ mode: encoderMode });
  const gop = Math.max(1, Math.round(fps * 2));
  const [num, den] = rate ? String(rate).split('/').map(Number) : [fps, 1];
  const second = (frame) => (frame * (den || 1)) / num;
  let targetMb = Math.min(PHONE_TARGET_MB, (maxBytes / (1024 * 1024)) * 0.92);
  let plan;
  let sizeBytes = 0;
  const work = halfMade(path.dirname(outPath), 'phone');
  try {
    const whole = path.join(work, `whole${path.extname(outPath)}`);
    const heard = path.join(work, 'sound.m4a');
    const sound = ffmpeg([...QUIET, '-i', inputPath, '-map', '0:a:0', '-vn', '-ac', '2', ...movieArgs(samplesOf(frames, fps), '96k'), heard]);
    sound.catch(() => {});
    let clocks = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      plan = computePhoneBitrate(frames / fps, { targetMb, audioKbps: 96 });
      plan.videoKbps = inSteps(plan.videoKbps);
      Object.assign(plan, sizeWithin(size, plan.width, plan.height));
      const vf = `scale=${plan.width}:${plan.height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${plan.width}:${plan.height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv`;
      const made = [];
      for (const s of stretchesOfFilm(pictures, fps)) {
        const file = await keep.of(['phone', 3, primaryEnc, s.of, s.frames, clock ? s.from : null, plan], [], 'mp4', async (to) => {
          if (clock) clocks ??= clockOn({ dir: work, durationS: frames / fps, height: Math.min(plan.width, plan.height) });
          const over = clock ? (await clocks)(vf, second(s.from)) : null;
          await encodeH264((enc) => [
            ...QUIET, ...(s.from ? ['-ss', (Math.floor(second(s.from) * 1e6) / 1e6).toFixed(6)] : []), '-i', inputPath, ...(over?.inputs ?? []),
            ...(over ? ['-filter_complex', over.filter, '-map', '[seen]'] : ['-map', '0:v:0', '-vf', vf]), '-frames:v', String(s.frames),
            ...h264Args(enc, { preset: 'fast', profile: 'high', bitrate: `${plan.videoKbps}k`, maxrate: `${Math.round(plan.videoKbps * 1.25)}k`, bufsize: `${plan.videoKbps * 2}k`, gop, stitchable: true }),
            '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-an', to,
          ], { mode: encoderMode });
        });
        made.push({ file, frames: s.frames });
      }
      await sound;
      const list = path.join(work, 'stretches.txt');
      fs.writeFileSync(list, listed(made, fps));
      await ffmpeg([...QUIET, '-f', 'concat', '-safe', '0', '-i', list, '-i', heard, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-movie_timescale', '48000', '-movflags', '+faststart', whole]);
      sizeBytes = fs.statSync(whole).size;
      if (sizeBytes < maxBytes) break;
      targetMb *= 0.8;
      clocks = null;
    }
    await sound;
    if (sizeBytes >= maxBytes) {
      throw new Error(`Phone preview ${path.basename(outPath)} is ${(sizeBytes / (1024 * 1024)).toFixed(2)} MB, exceeding ${(maxBytes / (1024 * 1024)).toFixed(1)} MB cap.`);
    }
    fs.renameSync(whole, outPath);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  return { path: outPath, size_bytes: sizeBytes, under_30mb: sizeBytes < PHONE_MAX_BYTES, clock, ...plan };
}
