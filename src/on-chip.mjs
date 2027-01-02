// Pictures decoded by the video chip of this Mac, with the processor as the way back. One still of a 4K phone clip
// costs the processor three seconds of its time, and the chip next to none: it decodes, makes the picture small where it
// lies, and only the small one is brought over.
//
// What comes out is what the processor would have given, or the processor gives it:
//   the way up     with frames kept on the chip ffmpeg does not turn a clip a phone filmed upright, and says nothing. So
//                  the turn is read here and made on the small picture.
//   the size       the small picture is never smaller than twice what is asked for, and exactly a half, a quarter or an
//                  eighth of the whole one, so that the caller's own scale gives the size it always gave.
//   the colours    are not touched: HDR stays as it was filmed, in 10 bits, until the caller changes it.
//   the moment     is found by ffmpeg in the same way (-ss, -copyts), whatever decodes.
// A file the chip refuses, says something about, or gives no picture or a green one of is read by the processor, and so
// is every later picture of it while this program runs.
import fs from 'node:fs';
import { ffmpeg, inputOf, run } from './media-run.mjs';

// Under this a clip is decoded sooner than the chip is ready: 1280 by 720.
const SMALL_DOTS = 1280 * 720;
// What the frames of the chip are brought over as, by how the clip is stored. Any other is left to the processor.
const BROUGHT = new Map([['yuv420p', 'nv12'], ['yuvj420p', 'nv12'], ['yuv420p10le', 'p010le'], ['yuv422p10le', 'p210le']]);
const CODECS = new Set(['h264', 'hevc', 'prores']);
const KEPT = 2000;
export const ON_CHIP = Object.freeze(['-hwaccel', 'videotoolbox', '-hwaccel_output_format', 'videotoolbox_vld']);

// The turn a clip is shown with, clockwise: 0, 90, 180 or 270. null for one that is mirrored or lies askew.
function turnOf(stream) {
  const side = (stream.side_data_list ?? []).find((s) => typeof s.displaymatrix === 'string');
  if (!side) { const tag = Number(stream.tags?.rotate ?? 0); return Number.isFinite(tag) && tag % 90 === 0 ? ((tag % 360) + 360) % 360 : null; }
  const [a, b, , c, d] = side.displaymatrix.split('\n').map((l) => l.replace(/^\s*[0-9a-f]+:/i, '')).join(' ').trim().split(/\s+/).map((x) => Math.round(Number(x) / 65536));
  return a === 1 && d === 1 && !b && !c ? 0 : b === 1 && c === -1 && !a && !d ? 90 : a === -1 && d === -1 && !b && !c ? 180 : b === -1 && c === 1 && !a && !d ? 270 : null;
}

// What of a file's picture has to be known, read once for as long as the file stays as it is: { width, height (as
// stored), turn, brought, deep, base, begins, square }, or null where the chip is not for it. refused: it was tried.
const known = new Map();
const keyOf = (file, stream) => { try { const s = fs.statSync(file); return `${s.dev} ${s.ino} ${s.size} ${s.mtimeMs} ${stream}`; } catch { return null; } };
export async function shapeOf(file, stream = 0) {
  if (process.platform !== 'darwin') return null;
  const key = keyOf(file, stream); if (!key) return null;
  if (known.has(key)) return known.get(key);
  let shape = null;
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(file), '-select_streams', `v:${stream}`, '-show_streams', '-show_entries', 'format=start_time', '-print_format', 'json'], { timeoutMs: 30000 });
    const { streams: [v] = [], format } = JSON.parse(stdout);
    const turn = v ? turnOf(v) : null; const cut = (v?.side_data_list ?? []).some((s) => /cropping/i.test(s.side_data_type ?? ''));
    const straight = !v?.field_order || ['progressive', 'unknown'].includes(v.field_order);
    if (v?.width > 0 && v.height > 0 && turn !== null && !cut && straight && CODECS.has(v.codec_name) && BROUGHT.has(v.pix_fmt)) {
      shape = {
        width: v.width, height: v.height, turn, brought: BROUGHT.get(v.pix_fmt), deep: /10le$/.test(v.pix_fmt), base: v.time_base,
        begins: Math.max(0, (Number(v.start_time) || 0) - (Number(format?.start_time) || 0)), square: [undefined, '1:1', '0:1', 'N/A'].includes(v.sample_aspect_ratio),
      };
    }
  } catch (e) { if (e?.name === 'AbortError' || e?.missing) throw e; return null; }
  if (known.size > KEPT) known.clear();
  known.set(key, shape); return shape;
}
// The chip did not do with this file: it is not asked again.
export const refused = (file, stream = 0) => { const key = keyOf(file, stream); if (key) known.set(key, null); };
// Whether an error is one that no other way of decoding helps: the work was stopped, or the program is not there.
export const endsIt = (e) => e?.name === 'AbortError' || !!e?.over || !!e?.missing || !!e?.broken;

// The sizes a picture is made smaller in, each half of the one before, down to the last one at least twice so long as what
// is asked for: the chip takes one dot of four or so where it goes further at once, and fine lines break up.
export function halves({ width, height }, long) {
  const out = []; let [w, h] = [width, height];
  while (w % 4 === 0 && h % 4 === 0 && Math.max(w, h) / 2 >= long * 2) { [w, h] = [w / 2, h / 2]; out.push([w, h]); }
  return out;
}
export const scaled = (sizes) => sizes.map(([w, h]) => `scale_vt=w=${w}:h=${h}`);
const TURNED = { 0: [], 90: ['transpose=clock'], 180: ['hflip', 'vflip'], 270: ['transpose=cclock'] };

// How a file is decoded for a caller who needs its pictures no longer than `long` on their longer side: { chip, first, vf }.
// first goes before the input (and its -ss), vf before the caller's own filters. worth: the least number of dots the chip is asked for.
const PLAIN = Object.freeze({ chip: false, first: [], vf: '' });
export async function wayOf(file, { long, stream = 0, worth = SMALL_DOTS }) {
  const shape = await shapeOf(file, stream);
  if (!shape || shape.width * shape.height <= worth) return PLAIN;
  return { chip: true, first: [...ON_CHIP], vf: `${[...scaled(halves(shape, long)), 'hwdownload', `format=${shape.brought}`, ...TURNED[shape.turn]].join(',')},` };
}

// Pictures of a file, by the chip where it does and else by the processor. make(way) runs ffmpeg and gives { stderr, got }: got is what
// it made, or null for no picture. loud: ffmpeg tells more than its errors, so that only what sounds like one counts.
const FAULT = /videotoolbox|vt decoder|hardware accelerator|hwaccel|error while decoding|error submitting packet|invalid data found|corrupt/i;
export const faulty = (stderr, loud = false) => (loud ? FAULT.test(stderr ?? '') : !!stderr?.trim());
export async function pictures(file, { long, stream = 0, loud = false, worth = SMALL_DOTS }, make) {
  const way = await wayOf(file, { long, stream, worth });
  if (way.chip) {
    try {
      const { stderr, got } = await make(way);
      const some = got !== null && got !== undefined;
      if (some && !faulty(stderr, loud) && !green(got)) return got;
      // No picture there is no fault of the chip: the clip is over by then.
      if (some) refused(file, stream);
    } catch (e) { if (endsIt(e)) throw e; refused(file, stream); }
  }
  return (await make(PLAIN)).got ?? null;
}
// The same for pictures that go into files: args(way) are those of ffmpeg, outs the files. Tells whether all of them are there.
export async function picturesTo(file, outs, { long, stream = 0, signal } = {}, args) {
  const there = () => outs.every((f) => { try { return fs.statSync(f).size > 0; } catch { return false; } });
  return !!await pictures(file, { long, stream }, async (way) => {
    for (const f of outs) fs.rmSync(f, { force: true });
    const { stderr } = await ffmpeg(args(way), { signal });
    return { stderr, got: there() ? {} : null };
  });
}
// What a chip that could not decode a picture gives for it: nothing in brightness and colour, which is seen as green.
function green(got) {
  const p = got?.rgb; if (!p?.length) return false;
  let n = 0; const step = 3 * Math.max(1, Math.floor(p.length / 3 / 400)); let of = 0;
  for (let i = 0; i + 2 < p.length; i += step) { of++; if (p[i] < 12 && p[i + 2] < 12 && p[i + 1] > 60 && p[i + 1] < 160) n++; }
  return n > of * 0.5;
}

// A picture as ffmpeg writes it in PPM: { w, h, rgb }, or null.
export function ppmOf(all) {
  const head = /^P6\s(\d+) (\d+)\s255\s/.exec(all.subarray(0, 40).toString('latin1'));
  return head ? { w: Number(head[1]), h: Number(head[2]), rgb: all.subarray(head[0].length) } : null;
}
// One small picture as { w, h, rgb }, or null. first: what goes before the input, as -ss and -t; box: the [wide, high] it is fitted into.
export async function rgbOf(file, { first = [], box }) {
  const fit = `scale='trunc(iw*sar/2)*2':ih,scale=${box[0]}:${box[1]}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`;
  return pictures(file, { long: Math.max(...box) }, async (way) => {
    const parts = [];
    const { stderr } = await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...way.first, ...first, ...inputOf(file), '-map', '0:v:0', '-frames:v', '1', '-vf', `${way.vf}${fit}`,
      '-c:v', 'ppm', '-pix_fmt', 'rgb24', '-f', 'image2pipe', 'pipe:1'], { onData: (d) => { parts.push(d); } });
    return { stderr, got: ppmOf(Buffer.concat(parts)) };
  });
}
