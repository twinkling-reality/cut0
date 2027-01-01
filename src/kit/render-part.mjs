// Project-agnostic part TSV renderer (generalizes preview.py & full_film.py in Node + ffmpeg).
// Handles framing (fill, fit, camcorder), scale/pos/crop, speed, cuts & dissolves, still photos,
// PIECES.tsv overrides, audio level_db/keys/fades/channels and HLG/SDR color tags. Every shot is a piece of its own and so
// is every dissolve; made.mjs keeps them, and join.mjs puts them together.
import fs from 'node:fs';
import path from 'node:path';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { encodeH264, ffmpeg, h264Args, parseEncoderMode, resolveH264Encoders, run, wanted } from '../media.mjs';
import { halfMade } from './half-made.mjs';
import { parseKitRate } from './init.mjs';
import { HZ, QUIET, joinParts, samplesOf } from './join.mjs';
import { madeIn } from './made.mjs';
import { marksOf } from '../loudness-marks.mjs';

export async function probeMedia(filePath) {
  const res = await run('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath]);
  return JSON.parse(res.stdout || '{}');
}

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.bmp', '.heic', '.heif', '.avif', '.dng']);

export function parsePiecesTsv(text) {
  const out = [];
  const lines = String(text ?? '').split(/\r?\n/);
  if (!lines.length) return out;
  const header = lines[0].split('\t').map((h) => h.trim().toLowerCase());
  const idx = (k) => header.indexOf(k);
  const iTable = idx('table');
  const iFile = idx('file');
  const iFrom = idx('from');
  const iTo = idx('to');
  const iWhat = idx('what');
  if (iTable < 0 || iFile < 0) return out;
  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const c = raw.split('\t');
    const table = (c[iTable] ?? '').trim();
    const file = (c[iFile] ?? '').trim();
    const from = Number(c[iFrom]);
    const to = Number(c[iTo]);
    if (!table || !file || !Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;
    out.push({ table, file, from, to, what: iWhat >= 0 ? (c[iWhat] ?? '').trim() : '' });
  }
  return out;
}

// Where the file a list names lies: seen from the list, from the film's folder, else from one of `dirs`.
export function resolveMediaFile(rawFile, rootDir, tsvDir, dirs = []) {
  if (!rawFile) return null;
  if (path.isAbsolute(rawFile) && fs.existsSync(rawFile)) return rawFile;
  for (const dir of [tsvDir, rootDir, ...dirs]) { const p = path.resolve(dir, rawFile); if (fs.existsSync(p)) return p; }
  return null;
}

function parseDissolveFrames(transOut) {
  if (typeof transOut !== 'string') return 0;
  const m = /^dissolve\s*:\s*(\d+)$/i.exec(transOut.trim());
  return m ? Math.max(0, Number(m[1])) : 0;
}

// `fade:N`: the shot goes to black over its last N frames, as the end of a film does.
function parseFadeFrames(transOut) {
  const m = /^fade\s*:\s*(\d+)$/i.exec(String(transOut ?? '').trim());
  return m ? Number(m[1]) : 0;
}

// Whether a row is not to be heard: its list says so, or gives it a level nobody hears.
const isMuted = (row) => row.level_db === 'mute' || (Number.isFinite(row.level_db) && row.level_db <= -90);

// Convert `frame:dB;frame:dB` keys + base level_db into an ffmpeg volume filter expression. The frames are those of the
// part, and begins is the one the sound begins at.
function audioVolumeFilter(row, fps, begins) {
  const baseDb = Number.isFinite(row.level_db) ? row.level_db : 0;
  const pts = marksOf(row.keys).map(([f, db]) => ({ t: (f - begins) / fps, db }));
  if (!pts.length) return baseDb !== 0 ? `volume=${baseDb.toFixed(2)}dB` : null;
  // Piecewise-linear dB curve -> linear amplitude via 10^(db/20)
  const dbToLin = (db) => Math.pow(10, (db + baseDb) / 20);
  if (pts.length === 1) return `volume=${dbToLin(pts[0].db).toFixed(5)}`;
  // The stretch before mark i: before the first and after the last it stays as it is there.
  const stretch = (i) => {
    if (i === 0 || i === pts.length) return dbToLin(pts[i === 0 ? 0 : i - 1].db).toFixed(5);
    const [a, b] = [pts[i - 1], pts[i]];
    const [va, vb] = [dbToLin(a.db), dbToLin(b.db)];
    return `(${va.toFixed(5)}+(${(vb - va).toFixed(5)})*(t-${a.t.toFixed(4)})/${Math.max(1e-4, b.t - a.t).toFixed(4)})`;
  };
  // Halved again and again, as ffmpeg takes no more than about a hundred ifs one inside the other.
  const from = (a, b) => { if (a === b) return stretch(a); const m = (a + b) >> 1; return `if(lt(t,${pts[m].t.toFixed(4)}),${from(a, m)},${from(m + 1, b)})`; };
  return `volume='${from(0, pts.length)}':eval=frame`;
}

// What the pictures are made as: how fine, and which colours they say they are in.
const looksAs = (color, codec) => {
  const [p, t, m] = color === 'hlg' ? ['bt2020', 'arib-std-b67', 'bt2020nc'] : ['bt709', 'bt709', 'bt709'];
  const pix = codec === 'prores' ? 'yuv422p10le' : color === 'hlg' ? 'yuv420p10le' : 'yuv420p';
  return { pix, filter: `format=${pix},setparams=color_primaries=${p}:color_trc=${t}:colorspace=${m}:range=tv`, colorArgs: ['-color_primaries', p, '-color_trc', t, '-colorspace', m], args: ['-pix_fmt', pix, '-color_primaries', p, '-color_trc', t, '-colorspace', m] };
};

// A clip in other colours than the film is brought to them. What was filmed in HLG or PQ (as an iPhone does) in an ordinary film,
// and an ordinary clip or a still in a film made as HLG, by the Mac's own converter, as every copy cut0 makes to play is. A still,
// a clip of an older camera (Rec. 601) and one in full range are first written in the numbers of an ordinary film: else a red
// would be another red. info: what probeFile says. The filters; none where the clip is as the film.
export const MAC = ['-init_hw_device', 'videotoolbox=mac', '-filter_hw_device', 'mac'];
export function broughtTo(color, { light, isImage, matrix, range }) {
  const old = ['smpte170m', 'bt470bg'].includes(matrix);
  const plain = isImage ? ['scale=out_color_matrix=bt709:out_range=tv', 'format=yuv444p'] : old || range === 'pc' ? [`scale=in_color_matrix=${old ? 'bt601' : 'bt709'}:out_color_matrix=bt709:out_range=tv`] : [];
  if (light === color) return light === 'sdr' ? plain : [];
  const to = color === 'hlg' ? 'color_matrix=bt2020nc:color_primaries=bt2020:color_transfer=arib-std-b67' : 'color_matrix=bt709:color_primaries=bt709:color_transfer=bt709';
  return [...(light === 'sdr' ? [...plain, 'format=p010le', 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv'] : ['format=p010le']), 'hwupload', `scale_vt=${to}`, 'hwdownload', 'format=p010le'];
}

const OTHER_SHAPE = 0.02;
function buildVideoFilter(row, { width, height, rate, color = 'sdr', codec = 'h264', brought = [], frame = null }) {
  const filters = [];
  const framing = String(row.framing || 'fill').trim().toLowerCase();
  if (framing === 'camcorder') {
    filters.push('yadif=mode=0');
  }
  const speed = Number.isFinite(row.speed) && row.speed > 0 && Math.abs(row.speed - 100) > 0.01 ? row.speed : 100;
  if (speed !== 100) {
    filters.push(`setpts=PTS*(${(100 / speed).toFixed(6)})`);
  }
  filters.push(...brought);
  const cl = Math.max(0, Math.min(45, Number(row.crop_l) || 0));
  const cr = Math.max(0, Math.min(45, Number(row.crop_r) || 0));
  const ct = Math.max(0, Math.min(45, Number(row.crop_t) || 0));
  const cb = Math.max(0, Math.min(45, Number(row.crop_b) || 0));
  if (cl > 0 || cr > 0 || ct > 0 || cb > 0) {
    const wf = Math.max(0.1, (100 - cl - cr) / 100);
    const hf = Math.max(0.1, (100 - ct - cb) / 100);
    filters.push(`crop=trunc(iw*${wf.toFixed(4)}/2)*2:trunc(ih*${hf.toFixed(4)}/2)*2:trunc(iw*${(cl / 100).toFixed(4)}/2)*2:trunc(ih*${(ct / 100).toFixed(4)}/2)*2`);
  }

  const scalePct = Number.isFinite(row.scale) && row.scale > 0 ? row.scale / 100 : 1;
  // Counted in the dots of the film at its full size, right and up, whatever size is made here.
  const small = frame?.width > 0 ? width / frame.width : 1;
  const posX = Number.isFinite(row.pos_x) ? row.pos_x * small : 0;
  const posY = Number.isFinite(row.pos_y) ? row.pos_y * small : 0;

  if (framing === 'fit' || framing === 'camcorder') {
    const tw = Math.max(2, Math.round((width * scalePct) / 2) * 2);
    const th = Math.max(2, Math.round((height * scalePct) / 2) * 2);
    filters.push(`scale=${tw}:${th}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`);
    // Larger than the frame one way it is cut off there, and where it is still narrower the other way it has its bars.
    if (tw > width || th > height) filters.push(`crop=min(iw\\,${width}):min(ih\\,${height}):max(0\\,min(iw-${width}\\,(iw-${width})/2-${Math.round(posX)})):max(0\\,min(ih-${height}\\,(ih-${height})/2+${Math.round(posY)}))`);
    filters.push(`pad=${width}:${height}:max(0\\,min(${width}-iw\\,(${width}-iw)/2+${Math.round(posX)})):max(0\\,min(${height}-ih\\,(${height}-ih)/2-${Math.round(posY)})):black`);
  } else {
    // 'fill' (default): scale to cover canvas * scalePct, then crop with pos_x/pos_y offset
    const cw = Math.max(width, Math.round((width * scalePct) / 2) * 2);
    const ch = Math.max(height, Math.round((height * scalePct) / 2) * 2);
    filters.push(`scale=${cw}:${ch}:force_original_aspect_ratio=increase:force_divisible_by=2:flags=lanczos`);
    filters.push(`crop=${width}:${height}:max(0\\,min(iw-${width}\\,(iw-${width})/2-${Math.round(posX)})):max(0\\,min(ih-${height}\\,(ih-${height})/2+${Math.round(posY)}))`);
  }

  filters.push(`fps=${rate}`, 'setsar=1', looksAs(color, codec).filter);
  return filters.join(',');
}

// What is known of a file before it is cut from: a still, whether it has sound, its light and its
// colours (as it says of itself), how long it is and how long one of its
// pictures stands, in seconds, and how wide it is for its height as it is seen (null where that is not said).
export async function probeFile(filePath) {
  const none = { isImage: false, hasAudio: false, light: 'sdr', matrix: null, range: null, long: null, one: null, shape: null };
  const isImage = IMAGE_EXTS.has(path.extname(filePath).toLowerCase());
  try {
    const p = await probeMedia(filePath);
    const streams = Array.isArray(p?.streams) ? p.streams : [];
    const vs = streams.find((s) => s.codec_type === 'video');
    const as = streams.find((s) => s.codec_type === 'audio');
    const light = vs?.color_transfer === 'arib-std-b67' ? 'hlg' : vs?.color_transfer === 'smpte2084' || vs?.color_primaries === 'bt2020' ? 'hdr' : 'sdr';
    const turned = Math.abs(Number((vs?.side_data_list ?? []).find((x) => x.rotation !== undefined)?.rotation ?? 0)) % 180 === 90; const [w, h] = turned ? [vs?.height, vs?.width] : [vs?.width, vs?.height]; const shape = w > 0 && h > 0 ? w / h : null;
    if (isImage) return { ...none, isImage, shape };
    const [n, d] = String(vs?.avg_frame_rate ?? '').split('/').map(Number);
    const long = Number(vs?.duration ?? p?.format?.duration);
    return { ...none, hasAudio: !!as, light, matrix: vs?.color_space ?? null, range: vs?.color_range ?? null, long: long > 0 ? long : null, one: n > 0 && d > 0 ? d / n : null, shape };
  } catch {
    return { ...none, isImage };
  }
}

// The rows of a part's list as they are shown and heard: { picRows, sndRows, maxFrame, pieceOver, mediaOf, shots }.
// table: the file of the list; root: the folder of the film; pieces: those of PIECES.tsv.
export function layPart(rows, { table, root, pieces = [], dirs = [], fileOf = null }) {
  const timed = (kind) => rows.filter((r) => r.kind === kind && Number.isFinite(r.rec_in) && Number.isFinite(r.rec_out) && r.rec_out > r.rec_in).sort((a, b) => a.rec_in - b.rec_in);
  const [picRows, sndRows] = [timed('pic'), timed('snd')];
  const maxFrame = Math.max(0, ...picRows.map((r) => r.rec_out), ...sndRows.map((r) => r.rec_out), ...timed('gap').map((r) => r.rec_out));
  // The ready-made pieces that stand in for shots of this list.
  const myPieces = pieces.filter((pc) => pc.table.toLowerCase() === path.basename(table).toLowerCase() || pc.table.toLowerCase() === path.parse(table).name.toLowerCase());
  const pieceOver = (r) => myPieces.find((pc) => r.rec_in >= pc.from && r.rec_out <= pc.to) ?? null;
  const found = new Map();
  const mediaOf = (row) => {
    if (!found.has(row)) { const f = resolveMediaFile(row.file, root, path.dirname(table), dirs); found.set(row, fileOf ? fileOf(row, f) : f); }
    return found.get(row);
  };
  // The shots in order, with black where there is none: each { row, piece, src, from, to } in frames of the part.
  const shots = [];
  let cursor = 0;
  for (const row of picRows) {
    // Two rows that lie over each other: the later one begins where the one before it ends.
    const from = Math.max(row.rec_in, cursor);
    if (from >= row.rec_out) continue;
    if (from > cursor) shots.push({ row: null, piece: null, src: null, from: cursor, to: from });
    const piece = pieceOver(row);
    shots.push({ row, piece, src: mediaOf(piece ?? row), from, to: row.rec_out });
    cursor = row.rec_out;
  }
  if (cursor < maxFrame) shots.push({ row: null, piece: null, src: null, from: cursor, to: maxFrame });
  return { picRows, sndRows, maxFrame, pieceOver, mediaOf, shots };
}

// All that is heard of it: the shots' own sound, but where a piece stands in for one, and the rows of sound. Each
// { file, src_in, rec_in, rec_out, row }. hasSound(file): whether there is any in it.
export async function heardIn({ shots, sndRows, mediaOf }, fps, hasSound) {
  const heard = [];
  for (const s of shots) if (s.src && !s.piece && !isMuted(s.row) && await hasSound(s.src)) heard.push({ file: s.src, src_in: Math.max(0, Number(s.row.src_in) || 0) + (s.from - s.row.rec_in) / fps, rec_in: s.from, rec_out: s.to, row: s.row });
  for (const r of sndRows) if (mediaOf(r) && !isMuted(r) && await hasSound(mediaOf(r))) heard.push({ file: mediaOf(r), src_in: Math.max(0, Number(r.src_in) || 0), rec_in: r.rec_in, rec_out: r.rec_out, row: r });
  return heard;
}

// A part's sound as it was mixed, beside a movie that is made without a folder of kept pieces, and out of sight.
export const partSound = (outPath) => path.join(path.dirname(outPath), `.${path.basename(outPath)}.sound`);

// Makes the movie of a part from its list, in the pieces it is joined from, and gives them for the whole film:
// pictures: [{ file, frames }], sound: its mix as FLAC. keep: where they are kept (madeIn, made.mjs), so that only what is
// another than before is made; without it the movie alone stays, with its sound beside it (partSound). movie: false makes
// the pieces and no movie of the part.
export async function renderPartFromTsv(partTsvPath, outPath, {
  rootDir = null,
  fps = '24000/1001',
  width = 1280,
  height = 720,
  // The full size of the film, { width, height }, where another is made: what pos_x and pos_y are counted in.
  frame = null,
  crf = 21,
  preset = 'veryfast',
  audioBitrate = '192k',
  color = 'sdr',
  codec = 'h264',
  encoder = 'auto',
  pieces = [],
  force = false,
  dirs = [],
  keep = null,
  movie = true,
  // fileOf(row, file): the file to play for a row, where it is another than the one its list names (cut0's lighter copies).
  fileOf = null,
} = {}) {
  if (!fs.existsSync(partTsvPath)) throw new Error(`Part TSV not found: ${partTsvPath}`);
  const tsvText = fs.readFileSync(partTsvPath, 'utf8');
  const effRoot = rootDir ? path.resolve(rootDir) : path.dirname(partTsvPath);
  const { rate, fps: fpsNum } = parseKitRate(fps);
  const partName = path.parse(partTsvPath).name;
  const parsed = parseEditTableTsv(tsvText, { part: partName, fps: fpsNum });

  await wanted(parsed.rows.flatMap((r) => [r.file, r.file && fileOf?.(r, r.file)]).filter(Boolean));
  const { picRows, sndRows, maxFrame, pieceOver, mediaOf, shots } = layPart(parsed.rows, { table: partTsvPath, root: effRoot, pieces, dirs, fileOf });
  if (maxFrame <= 0) {
    throw new Error(`Part TSV ${partTsvPath} has no rows with positive rec_out frames.`);
  }
  // The frames a shot goes over into the next one, half before the cut and half after it.
  const over = shots.map((s, i) => (s.row && shots[i + 1] ? Math.min(parseDissolveFrames(s.row.trans_out), Math.floor((s.to - s.from) / 2), shots[i + 1].to - shots[i + 1].from) : 0));

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const work = keep ? null : halfMade(path.dirname(outPath), `part-${partName}`);
  const kept = keep ?? madeIn(work);
  const before = kept.makes;
  try {
    const known = new Map();
    const probed = async (f) => {
      if (!known.has(f)) known.set(f, JSON.parse(fs.readFileSync(await kept.of(['probe', 4], [f], 'json', async (to) => fs.writeFileSync(to, JSON.stringify(await probeFile(f)))), 'utf8')));
      return known.get(f);
    };
    const looks = looksAs(color, codec);
    const ext = codec === 'prores' ? 'mov' : 'mp4';
    const encoderMode = parseEncoderMode(encoder);
    const h264Candidates = codec === 'prores' ? null : await resolveH264Encoders({ mode: encoderMode, tenBit: color === 'hlg' });
    const gop = Math.max(1, Math.round(fpsNum * 2));
    const videoArgsFor = (enc) => (codec === 'prores'
      ? ['-c:v', 'prores_ks', '-profile:v', '2', '-vendor', 'apl0', ...looks.args, '-an']
      : [...h264Args(enc, { crf, preset, profile: color === 'hlg' ? null : 'high', pixFmt: looks.pix, gop }), ...looks.colorArgs, '-an']);
    const primaryEnc = h264Candidates ? h264Candidates[0] : 'prores_ks';
    const short = new Map();

    // The pictures of a shot from one frame of the part to another, which may lie beyond its ends (a dissolve): what
    // ffmpeg reads and what it does to it. Where the file has none left the last one is held, so that what comes after
    // stays with its sound.
    const take = async (s, from, to) => {
      const seconds = (to - from) / fpsNum;
      if (!s.src) return { files: [], input: ['-f', 'lavfi', '-i', `color=c=black:s=${width}x${height}:r=${rate}:d=${seconds.toFixed(6)}`], filter: looks.filter };
      const info = await probed(s.src);
      // A ready-made piece is as it is to be seen: the speed and the framing of the shot under it are in it already. One of another shape than the
      // film is shown whole, with bars.
      const row = !s.piece ? s.row : info.shape && Math.abs(info.shape / (width / height) - 1) > OTHER_SHAPE ? { framing: 'fit' } : {};
      const speed = Number.isFinite(row.speed) && row.speed > 0 ? row.speed / 100 : 1;
      const brought = broughtTo(color, info);
      const look = buildVideoFilter(row, { width, height, rate, color, codec, brought, frame });
      if (info.isImage) return { files: [s.src], mac: brought.includes('hwupload'), input: ['-loop', '1', '-t', seconds.toFixed(6), '-i', s.src], filter: `${look},tpad=stop=-1:stop_mode=clone` };
      const at = s.piece ? (from - s.piece.from) / fpsNum : (Number(s.row.src_in) || 0) + ((from - s.row.rec_in) / fpsNum) * speed;
      const early = at < 0 ? Math.min(to - from - 1, Math.round((-at / speed) * fpsNum)) : 0;
      const last = info.long === null ? Infinity : Math.max(0, info.long - 1.2 * (info.one ?? 1 / fpsNum));
      const lacks = info.long === null ? 0 : at + seconds * speed - info.long;
      if (!s.piece && from >= s.from && to <= s.to && lacks > 1.5 / fpsNum) short.set(s.row, lacks / speed);
      return { files: [s.src], mac: brought.includes('hwupload'), input: [...(brought.length && info.light !== 'sdr' ? ['-hwaccel', 'videotoolbox'] : []), '-ss', Math.min(Math.max(0, at), last).toFixed(6), '-t', (seconds * speed + 0.1).toFixed(6), '-i', s.src], filter: `${look},tpad=start=${early}:start_mode=clone:stop=-1:stop_mode=clone` };
    };
    const piece = async (frames, takes, filter) => {
      const base = [...(takes.some((t) => t.mac) ? MAC : []), ...takes.flatMap((t) => t.input), ...filter, '-frames:v', String(frames)];
      const keyArgs = [...base, ...videoArgsFor(primaryEnc)];
      const file = await kept.of(keyArgs, takes.flatMap((t) => t.files), ext, async (to) => {
        if (codec === 'prores') {
          await ffmpeg([...QUIET, ...keyArgs, to]);
        } else {
          await encodeH264((enc) => [...QUIET, ...base, ...videoArgsFor(enc), to], { mode: encoderMode, tenBit: color === 'hlg' });
        }
      });
      return { file, frames };
    };

    const pictures = [];
    for (const [i, s] of shots.entries()) {
      const from = s.from + Math.ceil((over[i - 1] ?? 0) / 2);
      const to = s.to - Math.floor(over[i] / 2);
      if (to > from) {
        const t = await take(s, from, to);
        const black = s.row && !s.piece ? Math.min(parseFadeFrames(s.row.trans_out), to - from) : 0;
        pictures.push(await piece(to - from, [t], ['-vf', [t.filter, black ? `fade=t=out:start_frame=${to - from - black}:nb_frames=${black}` : null].filter(Boolean).join(',')]));
      }
      if (over[i]) {
        const both = [await take(s, to, to + over[i]), await take(shots[i + 1], to, to + over[i])];
        pictures.push(await piece(over[i], both, ['-filter_complex', `${both.map((t, k) => `[${k}:v]${t.filter},settb=AVTB,setpts=PTS-STARTPTS[p${k}]`).join(';')};[p0][p1]xfade=transition=fade:duration=${(over[i] / fpsNum).toFixed(6)}:offset=0,fps=${rate},${looks.filter}[seen]`, '-map', '[seen]']));
      }
    }

    const heard = await heardIn({ shots, sndRows, mediaOf }, fpsNum, async (file) => (await probed(file)).hasAudio);
    const args = mixArgs(heard, maxFrame, fpsNum);
    let sound = await kept.of(args, heard.map((x) => x.file), 'flac', (to) => ffmpeg([...QUIET, ...args, '-c:a', 'flac', '-sample_fmt', 's16', '-f', 'flac', to]));

    const joined = movie ? await joinParts([{ pictures, sound, frames: maxFrame }], outPath, { fps: fpsNum, audioBitrate, again: force }) : null;
    if (work) { fs.renameSync(sound, partSound(outPath)); sound = partSound(outPath); fs.rmSync(`${outPath}.kit.json`, { force: true }); }
    // Beside its movie an earlier cut0 kit kept its sound.
    else fs.rmSync(partSound(outPath), { force: true });
    // The files its rows name that are nowhere: black, or silence, stands in for them.
    const lost = (rows) => [...new Set(rows.map((r) => (r.kind === 'pic' ? pieceOver(r) ?? r : r)).filter((r) => r.file && !mediaOf(r) && !(r.kind === 'snd' && isMuted(r))).map((r) => path.basename(r.file)))];
    const soundless = async () => { const none = []; for (const r of sndRows) if (mediaOf(r) && !isMuted(r) && !(await probed(mediaOf(r))).hasAudio) none.push({ row: r.row, file: path.basename(r.file) }); return none; };
    return {
      outPath,
      part: partName,
      pictures: work ? [] : pictures,
      sound,
      // What is heard in it, each { file, src_in, rec_in, rec_out, row }: soundOf makes one of them by itself.
      heard,
      frames: maxFrame,
      duration_s: Number((maxFrame / fpsNum).toFixed(4)),
      fps: fpsNum,
      rate,
      width,
      height,
      shot_count: picRows.length,
      audio_count: sndRows.length,
      missing: lost([...picRows, ...sndRows]),
      black: lost(picRows),
      // The rows of sound whose file has none.
      soundless: await soundless(),
      // The shots that ask for more than their clip has, and for how many seconds of the film.
      short: [...short].map(([r, s]) => ({ row: r.row, file: path.basename(r.file), seconds: Number(s.toFixed(2)) })),
      // Nothing was made of it: all of it was there.
      skipped: kept.makes === before && (joined?.skipped ?? true),
    };
  } finally {
    if (work) fs.rmSync(work, { recursive: true, force: true });
  }
}

// What ffmpeg reads of one sound of a part and does to it, as it is in the mix but for where it stands.
export function soundOf(job, fps) {
  const seconds = (job.rec_out - job.rec_in) / fps;
  const input = ['-ss', job.src_in.toFixed(6), '-t', (seconds + 0.05).toFixed(6), '-i', job.file];
  const chain = [`aresample=${HZ}`, 'aformat=sample_fmts=fltp:channel_layouts=stereo', `atrim=duration=${seconds.toFixed(6)}`, 'asetpts=PTS-STARTPTS'];
  const ch = String(job.row.channels || '').trim().toUpperCase();
  if (ch === 'L') chain.push('pan=stereo|c0=c0|c1=c0');
  else if (ch === 'R') chain.push('pan=stereo|c0=c1|c1=c1');
  const vol = audioVolumeFilter(job.row, fps, job.rec_in);
  if (vol) chain.push(vol);
  const fin = Number(job.row.fade_in) || 0;
  const fout = Number(job.row.fade_out) || 0;
  if (fin > 0) chain.push(`afade=t=in:st=0:d=${(fin / fps).toFixed(4)}`);
  if (fout > 0) chain.push(`afade=t=out:st=${Math.max(0, seconds - fout / fps).toFixed(4)}:d=${(fout / fps).toFixed(4)}`);
  return { input, chain };
}

// What ffmpeg takes to mix all that is heard in a part, as long as its pictures to the sample. then: a filter it goes through.
export function mixArgs(heard, frames, fps, then = null) {
  const silence = `anullsrc=channel_layout=stereo:sample_rate=${HZ}`;
  const end = `atrim=end_sample=${samplesOf(frames, fps)},asetpts=PTS-STARTPTS${then ? `,${then}` : ''}`;
  if (!heard.length) return ['-f', 'lavfi', '-i', silence, '-af', end];
  const inputs = [];
  const chains = [];
  for (const [i, job] of heard.entries()) {
    const { input, chain } = soundOf(job, fps);
    inputs.push(...input);
    // To the sample, so that a stretch that starts at another time sounds as it did: by the thousandth of a second two
    // sounds of it would stand up to 48 samples nearer or further apart.
    const at = samplesOf(job.rec_in, fps);
    if (at > 0) chain.push(`adelay=${at}S|${at}S`);
    chains.push(`[${i}:a]${chain.join(',')}[a${i}]`);
  }
  // Silence as long as the part under it all, so that the mix is never shorter.
  inputs.push('-f', 'lavfi', '-t', (frames / fps + 0.1).toFixed(6), '-i', silence);
  const n = heard.length;
  chains.push(`${heard.map((_, i) => `[a${i}]`).join('')}[${n}:a]amix=inputs=${n + 1}:normalize=0:dropout_transition=0,alimiter=limit=0.8:level=0:latency=1,${end}[aout]`);
  return [...inputs, '-filter_complex', chains.join(';'), '-map', '[aout]'];
}
