// The movie of a part cut0 makes by itself, for a part nobody exported a movie of: the clips of the
// version that is in the film, each from its own file, one after the other as they were cut, with the
// sound they were filmed with. Cuts and nothing else: no title, effect, grade or mix.
//
// Each shot is made on its own, its picture as whole frames of the film's rate and its sound as exactly
// as many samples as those frames last, so that nothing drifts however many shots there are. The shots
// are then put together without making them again. The movie that comes of it is treated like one
// exported from an editor: looked at, brought to one loudness with the others, checked at its joins.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { encodeH264, h264Args, inputOf, parseEncoderMode } from '../media.mjs';
import { displaySizeOf, kindsOf } from '../preview-plan.mjs';
import { Q, seconds, nearestFrame, isProjectRate } from '../time.mjs';
import { lookAt, markOf, hdrOf } from './look.mjs';
import { fitted, joinFilm, checkPieces } from './join.mjs';
import { RATE, sampleOf } from './sound.mjs';

const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
const REC709 = Object.freeze({ primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', range: 'tv' });
const FASTEST = 60;
const ZERO = new Q(0n);

// What cut0 would make the part of, or why it cannot: { clips: [{ asset, file, mark, in, out, still, size,
// rate }], left: what of the version is not in it } or { why }. part: as partsOf gives it, its line laid
// out clip by clip, also where it plays a Final Cut project; playFile(id): the file of a still that can be
// shown as it is.
const LAYERS = 'the titles, effects, music and other layers of its Final Cut project';
export function clipsOf(store, project, part, playFile = () => null) {
  if (part.followed) return { why: 'its version is followed from a file of your editor' };
  if (!part.line.length || part.unknown || part.seconds === null) return { why: 'cut0 does not know all it plays' };
  const clips = [];
  for (const x of part.line) {
    if (x.kind === 'sequence') return { why: 'cut0 has not read the Final Cut project it plays' };
    if (x.kind === 'gap') return { why: 'there is a gap between its shots' };
    if (x.retimed) return { why: 'one of its shots runs at another speed' };
    const a = x.enabled && x.asset ? store.getAsset(x.asset) : null;
    const k = a ? kindsOf(a) : null;
    if (!k?.picture || !k.still && !x.sourceIn) return { why: 'one of its shots is no clip with a picture' };
    const file = (k.still ? playFile(a.id) : null) ?? [a.id, x.libAsset].filter(Boolean).flatMap((id) => store.assetPaths(id, project)).map((p) => p.path).find((p) => markOf(p)) ?? null;
    const mark = file ? markOf(file) : null;
    if (!mark) return { why: 'the file of one of its shots is not on this Mac now' };
    const from = k.still ? ZERO : x.sourceIn;
    clips.push({ asset: a.id, file, mark, in: from.toString(), out: from.add(x.duration).toString(), still: k.still, size: displaySizeOf(a), rate: a.rate ?? null });
  }
  return { clips, left: [part.song ? 'the song under it' : null, part.line.some((x) => x.sequence) ? LAYERS : null].filter(Boolean) };
}

const lasting = (c) => seconds(c.out).sub(seconds(c.in)).toNumber();
// Of some clips, what most of the running time has.
function most(clips, of) {
  const sums = new Map();
  for (const c of clips) { const v = of(c); if (v !== null) { const k = String(v); sums.set(k, { v, s: (sums.get(k)?.s ?? 0) + lasting(c) }); } }
  return [...sums.values()].reduce((best, x) => (!best || x.s > best.s + 1e-6 ? x : best), null)?.v ?? null;
}
// The format of a film that is made of clips alone: the size and the rate most of it was filmed in, a
// rate no film has (a slow motion clip's) left out.
export function ownFormat(clips) {
  const even = (x) => Math.max(2, 2 * Math.round(x / 2));
  const [width, height] = (most(clips, (c) => (c.size ? c.size.map(even) : null)) ?? [1920, 1080]);
  const rate = most(clips, (c) => { const r = c.still || !c.rate ? null : seconds(c.rate); return r && isProjectRate(r) && r.toNumber() <= FASTEST ? r : null; }) ?? new Q(30n);
  return { width, height, rate: rate.toString(), fps: rate.toNumber() };
}

// Where each clip ends in the part, in whole frames, from the running time so far: rounding never adds up.
function framesOf(clips, rate) {
  let at = ZERO;
  let was = 0;
  return clips.map((c) => {
    at = at.add(seconds(c.out).sub(seconds(c.in)));
    const end = Number(nearestFrame(at, seconds(rate)));
    const n = end - was;
    was = end;
    return n;
  });
}

// What the movie will be, before there is one: as look.mjs says it of a file.
export function ownLook(clips, want) {
  const frames = framesOf(clips, want.rate).reduce((s, n) => s + n, 0);
  return {
    file: null, mark: null, frames, rate: want.rate, fps: want.fps, seconds: new Q(BigInt(frames)).div(seconds(want.rate)).toNumber(), steady: true, start: 0,
    width: want.width, height: want.height, coded: [want.width, want.height], rotation: 0, sar: '1', interlaced: false,
    codec: 'h264', tag: 'avc1', profile: 'High', pix: 'yuv420p', bits: 8, bps: null, color: REC709, stream: 0, video: 0, timescale: scaleOf(want.rate), ticks: true, setup: 'cut0', container: 'mov,mp4,m4a,3gp,3g2,mj2',
    sounds: 1, sound: { at: 0, codec: 'pcm_s16le', channels: 2, rate: RATE, start: 0, seconds: null },
  };
}
function scaleOf(rate) { const n = Number(seconds(rate).n); return n >= 1000 ? n : n * 1000; }

// The header of a plain WAV file: two channels of 16 bits at 48 kHz.
function wavHead(bytes) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(bytes, 40);
  return h;
}

// The picture of one shot brought upright and to Rec. 709: the filters, and what is asked of the decoder.
function colours(look) {
  const { color } = look;
  if (hdrOf(look)) {
    // HDR is brought to Rec. 709 by the Mac's own scaler, as everything cut0 makes to play is, and turned after.
    const [w, h] = look.rotation % 180 ? [look.height, look.width] : [look.width, look.height];
    const turn = { 90: ['transpose_vt=dir=cclock'], 180: ['transpose_vt=dir=reversal'], 270: ['transpose_vt=dir=clock'] }[look.rotation] ?? [];
    return { first: ['-hwaccel', 'videotoolbox', '-hwaccel_output_format', 'videotoolbox_vld'], bring: [`scale_vt=w=${w}:h=${h}:color_matrix=bt709:color_primaries=bt709:color_transfer=bt709`, ...turn, 'hwdownload', 'format=p010le'], look: { ...look, sar: '1' } };
  }
  const from = ['smpte170m', 'bt470bg'].includes(color.matrix) ? ':in_color_matrix=bt601' : ':in_color_matrix=bt709';
  return { first: [], bring: from.endsWith('bt601') || color.range === 'pc' ? [`scale=out_color_matrix=bt709:out_range=tv${from}`] : [], look };
}

// One shot: its picture as a piece of its own and its sound beside it, as plain numbers.
async function makeShot(c, n, samples, target, picture, sound, { encoder = 'auto' } = {}) {
  const from = seconds(c.in).toNumber();
  const long = n / target.fps;
  const look = c.still ? null : await lookAt(c.file);
  const mark = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';
  const tick = [`settb=1/${target.timescale}`, `setpts=round(N/(${target.rate}*TB))`];
  const box = `scale=${target.width}:${target.height}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,pad=${target.width}:${target.height}:(ow-iw)/2:(oh-ih)/2`;
  // As many frames as the shot lasts, its last one held where its file ends before.
  const hold = `tpad=stop=-1:stop_mode=clone,trim=end_frame=${n}`;
  const silence = `anullsrc=r=${RATE}:cl=stereo,atrim=end_sample=${samples}[a]`;
  let first = [];
  let v;
  let a = silence;
  if (c.still) v = `[0:v:0]trim=end_frame=1,setpts=PTS-STARTPTS,fps=${target.rate},${box},setsar=1,format=yuv420p,${hold},${tick.join(',')},${mark}[v]`;
  else {
    const of = colours(look);
    // Read from half a frame before the first one, so that a time rounded the other way does not lose it.
    const early = Math.min(from, 0.5 / look.fps);
    first = [...of.first, '-ss', (from - early).toFixed(6), '-t', (long + early + 1).toFixed(3)];
    // Every frame of the film shows the frame of the clip nearest to its moment.
    const steady = [...of.bring, ...(look.interlaced ? ['bwdif=mode=send_frame'] : []), `setpts=PTS-${early.toFixed(6)}/TB`, `fps=${target.rate}:start_time=0:round=near`];
    const fit = fitted({ ...of.look, interlaced: false, rate: target.rate, steady: true, ticks: true }, { ...target, interlaced: false, sar: '1' }).filter((f) => !/^(setpts|settb|setsar=1$)/.test(f));
    v = `[0:v:${look.video}]${[...steady, ...fit, 'setsar=1', 'format=yuv420p', hold, ...tick, mark].join(',')}[v]`;
    if (look.sound) a = `[0:a:${look.sound.at}]asetpts=PTS-${early.toFixed(6)}/TB,aresample=${RATE}:async=1:first_pts=0,aformat=sample_fmts=s16:channel_layouts=stereo,apad=whole_len=${samples},atrim=end_sample=${samples}[a]`;
  }
  await encodeH264((enc) => [
    ...QUIET, ...first, ...inputOf(c.file), '-filter_complex', `${v};${a}`,
    '-map', '[v]', '-frames:v', String(n), '-fps_mode', 'passthrough', '-enc_time_base', `1:${target.timescale}`,
    ...h264Args(enc, { preset: 'fast', crf: 17, profile: 'high', gop: String(Math.max(1, Math.round(target.fps))), stitchable: true }),
    '-an', '-map_metadata', '-1', '-map_chapters', '-1', '-video_track_timescale', String(target.timescale), '-f', 'mp4', picture,
    '-map', '[a]', '-c:a', 'pcm_s16le', '-ar', String(RATE), '-ac', '2', '-f', 's16le', sound,
  ], { mode: encoder });
}

// Makes the movie of a part. dir: a folder of cut0's own, for what is made on the way; clean after.
export async function makeOwn(clips, want, dir, out, { onShot, encoder = 'auto' } = {}) {
  const encoderMode = parseEncoderMode(encoder);
  const target = { codec: 'h264', ext: 'mov', rate: want.rate, fps: want.fps, width: want.width, height: want.height, timescale: scaleOf(want.rate) };
  const frames = framesOf(clips, want.rate);
  const work = path.join(dir, `own-${path.basename(out)}`);
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true, mode: 0o700 });
  try {
    const pieces = [];
    const wave = path.join(work, 'sound.wav');
    let at = 0;
    const total = sampleOf(frames.reduce((s, n) => s + n, 0), want.rate);
    await fsp.writeFile(wave, wavHead(total * 4), { mode: 0o600 });
    for (const [i, c] of clips.entries()) {
      const n = frames[i];
      if (!n) continue;
      onShot?.(i);
      const [picture, sound] = [path.join(work, `${i}.mp4`), path.join(work, `${i}.pcm`)];
      const samples = sampleOf(at + n, want.rate) - sampleOf(at, want.rate);
      await makeShot(c, n, samples, target, picture, sound, { encoder: encoderMode });
      const look = await lookAt(picture);
      if (look.frames !== n) throw Object.assign(new Error(`shot ${i + 1} came out ${look.frames} frames long and not ${n}`), { why: 'frames' });
      const told = await fsp.readFile(sound);
      const whole = Buffer.alloc(samples * 4);
      told.copy(whole, 0, 0, Math.min(told.length, whole.length));
      await fsp.appendFile(wave, whole);
      await fsp.rm(sound, { force: true });
      pieces.push({ look, frames: n });
      at += n;
    }
    if (!pieces.length) throw Object.assign(new Error('no shot of the part is as long as one frame'), { why: 'frames' });
    target.stream = (await checkPieces(pieces.map((p) => p.look))).stream;
    await joinFilm(pieces, wave, out, { target, seconds: new Q(BigInt(at)).div(seconds(want.rate)).toNumber() });
  } finally { await fsp.rm(work, { recursive: true, force: true }); }
}
