// The picture of a film file: the parts' pictures one after the other. A picture is copied as it is
// wherever the files allow it; where they do not, it is encoded again once, into a piece that is kept
// and used again for as long as its part does not change.
import fsp from 'node:fs/promises';
import { encodeH264, ffmpeg, h264Args, hasEncoder, inputOf, inputList, even, parseEncoderMode, resolveH264Encoders } from '../media.mjs';
import { seconds, Q } from '../time.mjs';
import { lookAt, pictureKey, hdrOf } from './look.mjs';

const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
const PRORES = { apco: 0, apcs: 1, apcn: 2, apch: 3, ap4h: 4, ap4x: 5 };
const exact = (x) => x.toNumber().toFixed(6);

// Frames as seconds, exactly.
export const lasts = (frames, rate) => new Q(BigInt(frames)).div(seconds(rate));
// The colour a picture is marked with, as the film's other pictures are: a mark, never a conversion.
const marked = ({ primaries, transfer, matrix, range }) => `setparams=color_primaries=${primaries ?? 'unknown'}:color_trc=${transfer ?? 'unknown'}:colorspace=${matrix ?? 'unknown'}:range=${range ?? 'unspecified'}`;
const REC709 = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', range: 'tv' };

// The filters that make a picture fit the film's: one picture for each tick of the film's rate, the
// whole picture inside the film's frame, bars where it does not fill it. Colours are not touched.
export function fitted(look, target, { width = target.width, height = target.height, sar = target.sar } = {}) {
  const f = [];
  if (look.interlaced && !target.interlaced) f.push('bwdif=mode=send_frame');
  f.push('setpts=PTS-STARTPTS');
  if (look.rate !== target.rate || !look.steady || !look.ticks) f.push(`fps=${target.rate}`);
  if (look.sar !== '1') f.push('scale=trunc(iw*sar/2)*2:ih', 'setsar=1');
  if (look.width !== width || look.height !== height) f.push(`scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`, `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`);
  f.push(`setsar=${sar}`, `settb=1/${target.timescale}`, `setpts=round(N/(${target.rate}*TB))`);
  return f;
}

// How a piece is encoded: near enough to its source that the eye does not tell, the same settings for
// every piece of a film, so that they follow each other as they are.
function encoder(look, target, hardware) {
  const { codec, pix } = target;
  if (codec === 'prores') {
    const profile = PRORES[target.tag] ?? 3;
    return ['-c:v', 'prores_ks', '-profile:v', String(profile), '-vendor', 'apl0', '-pix_fmt', profile >= 4 ? 'yuva444p10le' : 'yuv422p10le'];
  }
  // The bit rate of a piece made by the Mac's own encoder: half as much again as its source had.
  const rate = Math.round(Math.min(200e6, Math.max(4e6, 1.5 * (look.bps ?? 20e6))));
  const gop = String(Math.max(1, Math.round(target.fps)));
  if (codec === 'hevc') {
    const deep = /10|12/.test(pix ?? '');
    return hardware ? ['-c:v', 'hevc_videotoolbox', '-allow_sw', '1', '-profile:v', deep ? 'main10' : 'main', '-pix_fmt', deep ? 'p010le' : 'nv12', '-b:v', String(rate), '-g', gop, '-tag:v', 'hvc1']
      : ['-c:v', 'libx265', '-preset', 'fast', '-crf', '17', '-pix_fmt', deep ? 'yuv420p10le' : 'yuv420p', '-g', gop, '-x265-params', 'log-level=error', '-tag:v', 'hvc1'];
  }
  return hardware ? ['-c:v', 'h264_videotoolbox', '-allow_sw', '1', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-b:v', String(rate), '-g', gop]
    : ['-c:v', 'libx264', '-preset', 'fast', '-crf', '16', '-pix_fmt', /^yuv4(20|22)p(10le)?$/.test(pix ?? '') ? pix : 'yuv420p', '-g', gop, '-x264-params', 'stitchable=1'];
}
// Both H.264 and HEVC prefer Apple Silicon VideoToolbox first, falling back to software only if present.
const FIRST = { h264: true, hevc: true, prores: false };

// A part's picture as a piece of its own: a copy with the film's clock, or encoded again.
export async function makePiece(look, target, how, out, { onProgress, encoder: encoderMode = 'auto' } = {}) {
  const tail = ['-an', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-video_track_timescale', String(target.timescale), '-f', target.ext, out];
  if (how === 'rewrapped') {
    await ffmpeg([...QUIET, '-copyts', ...inputList([{ file: look.file, lines: [`inpoint ${look.start.toFixed(6)}`, `duration ${exact(lasts(look.frames, look.rate))}`] }]), '-map', `0:v:${look.video}`, '-c', 'copy', ...(target.codec === 'hevc' ? ['-tag:v', 'hvc1'] : target.codec === 'h264' ? ['-tag:v', 'avc1'] : []), '-write_tmcd', '0', ...tail], { onProgress, duration: look.seconds });
    return;
  }
  const go = (hardware) => ffmpeg([...QUIET, ...inputOf(look.file), '-map', `0:v:${look.video}`, '-vf', [...fitted(look, target), marked(target.color)].join(','), '-fps_mode', 'passthrough', '-enc_time_base', `1:${target.timescale}`,
    ...encoder(look, target, hardware), '-write_tmcd', '0', ...tail], { onProgress, duration: look.seconds });
  if (target.codec === 'h264') {
    const tenBit = /10|12/.test(target.pix ?? '');
    const candidates = await resolveH264Encoders({ mode: parseEncoderMode(encoderMode), tenBit });
    let lastErr = null;
    for (let i = 0; i < candidates.length; i++) {
      try {
        await go(candidates[i] === 'h264_videotoolbox');
        return;
      } catch (e) {
        lastErr = e;
        if (i + 1 >= candidates.length || e.name === 'AbortError' || !/encoder|videotoolbox|libx26/i.test(e.stderr ?? '')) throw e;
      }
    }
    throw lastErr;
  }
  const firstHw = FIRST[target.codec] ?? false;
  try { await go(firstHw); } catch (e) {
    if (e.name === 'AbortError' || target.codec === 'prores' || !/encoder|videotoolbox|libx26/i.test(e.stderr ?? '')) throw e;
    const alt = target.codec === 'hevc' ? (firstHw ? 'libx265' : 'hevc_videotoolbox') : null;
    if (alt && !(await hasEncoder(alt))) throw e;
    await go(!firstHw);
  }
}

// The pieces of one film follow each other as they are, or the film is not made.
export async function checkPieces(looks) {
  const odd = looks.find((x) => pictureKey(x) !== pictureKey(looks[0]) || x.timescale !== looks[0].timescale || x.stream !== looks[0].stream);
  if (odd) throw Object.assign(new Error('the parts could not be brought to one format: their pictures still differ'), { why: 'format' });
  return looks[0];
}

// The film: the pictures of pieces ({ look, frames }) copied one after the other, and the sound beside them.
export async function joinFilm(pieces, sound, out, { target, seconds: long, onProgress }) {
  await ffmpeg([...QUIET, '-copyts', ...inputList(pieces.map((x) => ({ file: x.look.file, lines: [`inpoint ${x.look.start.toFixed(6)}`, `duration ${exact(lasts(x.frames, target.rate))}`] }))), ...inputOf(sound),
    '-map', `0:${pieces[0].look.stream}`, '-map', '1:a:0', '-c', 'copy', ...(target.codec === 'hevc' ? ['-tag:v', 'hvc1'] : []), '-map_metadata', '-1', '-map_chapters', '-1', '-video_track_timescale', String(target.timescale),
    '-write_tmcd', '0', ...(target.ext === 'mp4' ? ['-movflags', '+faststart'] : []), '-f', target.ext, out], { onProgress, duration: long });
}

// ---------- the phone copy ----------

// Under this many bits a second a film is not worth looking at.
const LEAST = 120_000;
const STEP = 1.06;
const stepDown = (bps) => Math.round(100_000 * STEP ** Math.floor(Math.log(bps / 100_000) / Math.log(STEP) + 1e-9));

// What a phone copy may spend: { video, audio, width, height } for a size in bytes, or { least }, the
// size it would take, when that is too small. before: the rate the last copy had, kept while it fits
// and is not much lower than it could be, so that the parts that did not change are not made again.
export function phonePlan(bytes, long, target, { before = null, factor = 1 } = {}) {
  const audio = (bytes * 8) / long > 900_000 ? 128_000 : 96_000;
  // The index of the file takes about 12 bytes for a frame, and 12 for each packet of sound.
  const index = 12 * 8 * (target.fps + 48000 / 1024) + 4000 / long;
  const room = ((bytes * 8) / long) * 0.97 * factor - audio - index;
  if (room < LEAST) return { least: Math.ceil((((LEAST * 1.03 + audio + index) / 0.97) * long) / 8 / 1e5) / 10 };
  const ideal = stepDown(Math.min(room, 8e6));
  const video = before && before <= room && before >= ideal * 0.8 ? before : ideal;
  // As many pixels as the bits can fill: 0.07 bits for each pixel of each frame.
  const most = video / (0.07 * target.fps);
  const long0 = Math.max(target.width, target.height);
  const edge = [1920, 1280, 960, 640, 480].find((e) => e <= long0 && e * e * (Math.min(target.width, target.height) / long0) <= most) ?? Math.min(480, long0);
  const scale = edge / long0;
  return { video, audio, width: even(target.width * scale), height: even(target.height * scale) };
}

// One part of the phone copy: H.264 in 8 bits and Rec. 709, which every phone plays.
export async function makeSmall(look, target, plan, out, { onProgress, encoder: encoderMode = 'auto' } = {}) {
  const t = { ...target, timescale: phoneScale(target), sar: '1' };
  const hdr = hdrOf({ color: target.color });
  const size = { width: plan.width, height: plan.height, sar: '1' };
  // HDR is brought to Rec. 709 by the Mac's own scaler, as the movies cut0 makes to play are.
  const first = hdr ? ['-hwaccel', 'videotoolbox', '-hwaccel_output_format', 'videotoolbox_vld'] : [];
  const turned = look.rotation % 180 !== 0;
  const bring = hdr ? [`scale_vt=w=${turned ? look.height : look.width}:h=${turned ? look.width : look.height}:color_matrix=bt709:color_primaries=bt709:color_transfer=bt709`, 'hwdownload', 'format=p010le'] : [];
  const vf = [...bring, ...fitted(look, t, size), 'format=yuv420p', marked(hdr || !target.color.primaries ? REC709 : target.color)].join(',');
  await encodeH264((enc) => [
    ...QUIET, ...first, ...inputOf(look.file), '-map', `0:v:${look.video}`, '-vf', vf, '-fps_mode', 'passthrough', '-enc_time_base', `1:${t.timescale}`,
    ...h264Args(enc, { preset: 'veryfast', profile: 'high', bitrate: String(plan.video), maxrate: String(Math.round(plan.video * 1.5)), bufsize: String(plan.video * 3), gop: String(Math.round(target.fps * 2)), stitchable: true }),
    '-an', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-video_track_timescale', String(t.timescale), '-f', 'mp4', out,
  ], { mode: encoderMode, ffmpegOpts: { onProgress, duration: look.seconds } });
}
export const phoneScale = (target) => { const n = Number(seconds(target.rate).n); return n >= 1000 ? n : n * 1000; };

export async function joinPhone(pieces, film, out, { target, plan, lower = 0, seconds: long, onProgress }) {
  const scale = phoneScale(target);
  await ffmpeg([...QUIET, '-copyts', ...inputList(pieces.map((x) => ({ file: x.look.file, lines: [`inpoint ${x.look.start.toFixed(6)}`, `duration ${exact(lasts(x.frames, target.rate))}`] }))), ...inputOf(film),
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', String(plan.audio), ...(lower ? ['-af', `volume=-${lower.toFixed(2)}dB`] : []), '-map_metadata', '-1', '-map_chapters', '-1', '-video_track_timescale', String(scale), '-movflags', '+faststart', '-f', 'mp4', out], { onProgress, duration: long });
}

// Looks at a file just made and gives what it holds.
export async function made(file) {
  const look = await lookAt(file);
  return { look, frames: look.frames, bytes: (await fsp.stat(file)).size };
}
