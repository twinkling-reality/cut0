// What an exported part is: one file looked at with ffprobe, for joining it with others.
//
// Two questions are asked of two files. Do they look alike to a person: the size as shown, the rate,
// the colour (formatDiffers)? And can their pictures be put one after the other without making them
// again (pictureKey, wrapKey)? The second asks for more: the same codec with the same settings, down
// to the bytes a decoder is set up with.
import fs from 'node:fs';
import { run, inputOf, audioDecoders, decodableSound, selfContained } from '../media.mjs';
import { Refusal } from '../refusal.mjs';
import { Q, rateOf } from '../time.mjs';

const HDR = { 'arib-std-b67': 'HLG', smpte2084: 'PQ' };
const COPIED_SETUP = new Set(['h264', 'hevc']);
const KNOWN = (x) => (x && !['unknown', 'reserved', 'unspecified'].includes(x) ? x : null);
const num = (x) => (Number.isFinite(Number(x)) && x !== null && x !== undefined && x !== '' ? Number(x) : null);

// The mark of a file: it changes when the file is saved again or another file takes its name.
export function markOf(file) {
  let st;
  try { st = fs.lstatSync(file); } catch { return null; }
  return st.isFile() ? { size: st.size, mtime: Math.round(st.mtimeMs), ino: st.ino } : null;
}
export const sameMark = (a, b) => !!a && !!b && a.size === b.size && a.mtime === b.mtime && a.ino === b.ino;

const base = (s) => { const m = /^(\d+)\/(\d+)$/.exec(String(s ?? '')); return m && m[2] !== '0' ? new Q(BigInt(m[1]), BigInt(m[2])) : null; };

function rotationOf(stream) {
  for (const sd of stream.side_data_list ?? []) if (typeof sd.rotation === 'number') return ((Math.round(sd.rotation) % 360) + 360) % 360;
  return 0;
}

// The file as it is, or a refusal that says why it cannot be a part.
export async function lookAt(file) {
  const no = (fix, why) => Object.assign(new Refusal({ field: 'file', fix }), { why });
  const mark = markOf(file);
  if (!mark) throw no('the file is not there any more, or is not a plain file.', 'gone');
  let probe;
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(file), '-show_streams', '-show_format', '-show_data_hash', 'sha256', '-print_format', 'json'], { timeoutMs: 60000 });
    probe = JSON.parse(stdout);
  } catch (e) {
    if (e.name === 'AbortError' || e.missing || e.broken) throw e;
    throw Object.assign(no('ffprobe cannot read the file: it may be unfinished or damaged.', 'unreadable'), { cause: e });
  }
  const videos = (probe.streams ?? []).filter((s) => s.codec_type === 'video');
  const v = videos.filter((s) => !s.disposition?.attached_pic && KNOWN(s.codec_name)).reduce((best, s) => (!best || s.width * s.height > best.width * best.height ? s : best), null);
  if (!v) throw no('the file has no moving picture.', 'unreadable');
  if (/mov|mp4/.test(probe.format?.format_name ?? '') && !(await selfContained(file))) throw no('the file points at media in other files: export it as one whole movie.', 'unreadable');

  const tb = base(v.time_base);
  const rate = rateOf(v.r_frame_rate && !/^0\/|\/0$/.test(v.r_frame_rate) ? v.r_frame_rate : v.avg_frame_rate);
  if (!tb || !rate) throw no('the file does not say how many frames a second it has.', 'unreadable');
  let frames = num(v.nb_frames);
  if (!frames) {
    const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(file), '-select_streams', `v:${videos.indexOf(v)}`, '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0'], { timeoutMs: 3600_000 });
    frames = num(stdout.trim().split(/[\s,]/)[0]);
  }
  if (!frames) throw no('the file has no picture in it.', 'unreadable');
  // Every frame as long as the next: the mean rate is the rate, and the length is the frames' own.
  const avg = base(v.avg_frame_rate);
  const perFrame = new Q(1n).div(rate).div(tb);
  const steady = frames < 2 || (!!avg && Math.abs(avg.toNumber() / rate.toNumber() - 1) < 5e-4 && (num(v.duration_ts) === null || Math.abs(num(v.duration_ts) - perFrame.toNumber() * frames) < perFrame.toNumber() * 0.75));

  const rotation = rotationOf(v);
  const sar = base(String(v.sample_aspect_ratio ?? '').replace(':', '/')) ?? new Q(1n);
  const shown = [Math.round((v.width * sar.toNumber()) / 2) * 2, v.height];
  const [width, height] = rotation % 180 ? [shown[1], shown[0]] : shown;
  const color = { primaries: KNOWN(v.color_primaries), transfer: KNOWN(v.color_transfer), matrix: KNOWN(v.color_space), range: KNOWN(v.color_range) };
  const interlaced = !!KNOWN(v.field_order) && v.field_order !== 'progressive';

  const decoders = await audioDecoders();
  const audios = (probe.streams ?? []).filter((s) => s.codec_type === 'audio');
  const at = audios.findIndex((s) => decodableSound(s, decoders));
  const a = at < 0 ? null : audios[at];
  const start = num(v.start_time) ?? 0;

  const seconds = new Q(BigInt(frames)).div(rate).toNumber();
  return {
    file, mark, frames, rate: rate.toString(), fps: rate.toNumber(), seconds, steady, start,
    width, height, coded: [v.width, v.height], rotation, sar: sar.toString(), interlaced,
    codec: v.codec_name, tag: v.codec_tag_string ?? null, profile: v.profile ?? null, pix: v.pix_fmt ?? null, bits: num(v.bits_per_raw_sample) ?? (/10/.test(v.pix_fmt ?? '') ? 10 : /12/.test(v.pix_fmt ?? '') ? 12 : 8),
    bps: num(v.bit_rate) ?? (seconds ? Math.round((mark.size * 8) / seconds) : null),
    color, stream: v.index, video: videos.indexOf(v), timescale: Number(tb.d / tb.n) || 1, ticks: perFrame.d === 1n, setup: v.extradata_hash ?? null,
    container: probe.format?.format_name ?? '',
    sounds: audios.length,
    sound: a ? { at, codec: a.codec_name, channels: num(a.channels), rate: num(a.sample_rate), start: num(a.start_time) ?? 0, seconds: num(a.duration) } : null,
  };
}

// The colour as a person says it. A file that names none is read as Rec. 709, as players read it.
export const hdrOf = (look) => HDR[look.color.transfer] ?? null;
const tone = (x, plain) => (x === null || x === 'bt709' ? plain : x);
export function colorKey({ color }) {
  return [tone(color.primaries, 'bt709'), tone(color.transfer, 'bt709'), tone(color.matrix, 'bt709'), color.range === 'pc' ? 'full' : 'video'].join(' ');
}
export function colorSaid(look) {
  const { color } = look;
  const name = hdrOf(look) ? `${hdrOf(look)} (HDR)`
    : color.primaries === 'smpte432' || color.primaries === 'smpte431' ? 'P3'
      : color.primaries === 'bt2020' ? 'Rec. 2020'
        : ['smpte170m', 'bt470bg'].includes(color.primaries) ? 'Rec. 601' : colorKey(look).startsWith('bt709 bt709 bt709') ? 'Rec. 709' : colorKey(look);
  return color.range === 'pc' ? `${name}, full range` : name;
}
export const sizeSaid = (look) => `${look.width} by ${look.height}`;
export const rateSaid = (look) => `${Math.round(look.fps * 1000) / 1000} frames a second`;

// What a picture must share with the one before it to follow it as it is, and what its file must
// share too: a difference in the file alone is put right by a copy, with nothing made again.
export const pictureKey = (x) => JSON.stringify([x.codec, COPIED_SETUP.has(x.codec) ? null : x.tag, x.profile, x.pix, x.coded, x.sar, x.rotation, x.rate, x.steady && x.ticks, x.interlaced, colorKey(x), x.setup]);
export const wrapKey = (x) => JSON.stringify([x.stream, x.timescale, x.tag, x.container]);
// Whether two pictures differ only in how they were encoded, not in what a person sees.
export const formatKey = (x) => JSON.stringify([x.width, x.height, x.rate, x.steady, x.interlaced, colorKey(x)]);
