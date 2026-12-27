// Project-agnostic new-film scaffolder: `cut0 kit init <dir>`.
// Creates cut0.project.json, FILM.tsv, starter 26-col part TSVs, PIECES.tsv, LIKED.tsv,
// REJECTED.tsv, sent/, renders/, music/, and exports/ with configurable fps and parts.
import fs from 'node:fs';
import path from 'node:path';
import { EDIT_TABLE_COLUMNS } from '../edit-table-parse.mjs';
import { DEFAULT_FPS_RATE, parseRate } from '../frame-rate.mjs';

export const DEFAULT_KIT_PARTS = ['Opening', 'Middle', 'Ending'];
export const DEFAULT_KIT_FPS = '24000/1001';

const PART_HEADER = `${EDIT_TABLE_COLUMNS.join('\t')}\n`;
const FILM_HEADER = 'part\tfile\tframes\tstarts\n';
const PIECES_HEADER = 'table\tfile\tfrom\tto\twhat\tfcp\n';
const LIKED_HEADER = 'media\tin\tout\tsaid\tquote\n';
const REJECTED_HEADER = 'media\tin\tout\twhy\n';

export function partFileName(name) {
  const clean = String(name ?? '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  return `${clean || 'PART'}.tsv`;
}

// What a part's movie is called: letters of any script, so that no two parts have the same one.
export const partSlug = (name) => String(name ?? '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'part';

export function parseKitRate(raw = DEFAULT_FPS_RATE) {
  const parsed = parseRate(raw, null);
  if (parsed) return parsed;
  throw new Error(`Invalid fps "${raw}": expected a rate like "24000/1001", "24", "25", or "30".`);
}

// The pictures a second of the film where nobody said it: those most of its clips have, 30 for 60.
export function rateOfClips(clips) {
  const by = new Map();
  for (const c of clips) if (c.fps > 0) { let f = c.fps; while (f > 31) f /= 2; const near = [['24000/1001', 23.976], ['24', 24], ['25', 25], ['30000/1001', 29.97], ['30', 30]].sort((a, b) => Math.abs(a[1] - f) - Math.abs(b[1] - f))[0][0]; by.set(near, (by.get(near) ?? 0) + 1); }
  return [...by].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '25';
}

// The size a movie of a film is made at: in the shape its folder says, upright where that is, as large as fits in `long` by
// `short`. A folder that says none holds a film of 16 by 9.
// How large the film is, which is what its lists count in when they move a picture.
export const frameOf = (shape) => ([shape?.width, shape?.height].map(Number).every((n) => n > 0) ? { width: Number(shape.width), height: Number(shape.height) } : { width: 1920, height: 1080 });

export function sizeWithin(shape, long, short) {
  const [w, h] = [shape?.width, shape?.height].map(Number).every((n) => n > 0) ? [Number(shape.width), Number(shape.height)] : [16, 9];
  const by = Math.min(long / Math.max(w, h), short / Math.min(w, h));
  const even = (n) => Math.max(2, Math.round((n * by) / 2) * 2);
  return { width: even(w), height: even(h) };
}

function writeIfAllowed(filePath, content, force) {
  if (!force && fs.existsSync(filePath)) return false;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
  return true;
}

export function initFilmKit(rootDir, {
  title = null,
  project = null,
  fps = DEFAULT_KIT_FPS,
  parts = DEFAULT_KIT_PARTS,
  partsDir = 'film/v1',
  width = 1920,
  height = 1080,
  loudness = null,
  force = false,
} = {}) {
  if (!rootDir || typeof rootDir !== 'string') {
    throw new Error('initFilmKit requires a target directory path.');
  }
  const absRoot = path.resolve(rootDir);
  const { rate, fps: fpsNum } = parseKitRate(fps);
  const w = Math.max(320, Math.round(Number(width) || 1920));
  const h = Math.max(240, Math.round(Number(height) || 1080));
  const partList = (Array.isArray(parts) ? parts : String(parts ?? '').split(','))
    .map((p) => String(p ?? '').trim())
    .filter(Boolean);
  const finalParts = partList.length ? partList : [...DEFAULT_KIT_PARTS];

  const relPartsDir = String(partsDir || 'film/v1').replace(/^\/+|\/+$/g, '');
  const sentDirRel = `${relPartsDir}/sent`;
  const manifestRel = `${relPartsDir}/FILM.tsv`;
  const lastSentRel = `${relPartsDir}/LAST-SENT.txt`;
  const previewsRel = 'renders';
  const musicRel = 'music';
  const exportsRel = 'exports';

  const createdDirs = [];
  for (const rel of [relPartsDir, sentDirRel, previewsRel, musicRel, exportsRel]) {
    const abs = path.join(absRoot, rel);
    if (!fs.existsSync(abs)) {
      fs.mkdirSync(abs, { recursive: true });
      createdDirs.push(rel);
    }
  }

  const createdFiles = [];
  const skippedFiles = [];
  const emit = (rel, content) => {
    const abs = path.join(absRoot, rel);
    if (writeIfAllowed(abs, content, force)) createdFiles.push(rel);
    else skippedFiles.push(rel);
  };

  const filmRows = finalParts.map((name) => {
    return `${name}\t${previewsRel}/${partSlug(name)}-preview.mp4\t0\t0`;
  });
  emit(manifestRel, `${FILM_HEADER}${filmRows.join('\n')}\n`);

  const partTables = [];
  for (const name of finalParts) {
    const fn = partFileName(name);
    const rel = `${relPartsDir}/${fn}`;
    emit(rel, PART_HEADER);
    partTables.push({ name, file: rel });
  }

  emit(`${relPartsDir}/PIECES.tsv`, PIECES_HEADER);
  emit(`${relPartsDir}/LIKED.tsv`, LIKED_HEADER);
  emit(`${relPartsDir}/REJECTED.tsv`, REJECTED_HEADER);

  const descriptor = {
    version: 1,
    title: title ?? path.basename(absRoot),
    ...(project ? { project } : {}),
    fps: rate,
    width: w,
    height: h,
    ...(loudness === null ? {} : { loudness }),
    manifest: { path: manifestRel },
    parts_dir: relPartsDir,
    sent_dir: sentDirRel,
    last_sent_file: lastSentRel,
    previews_dir: previewsRel,
    music_dir: musicRel,
    exports_dir: exportsRel,
    pieces_file: `${relPartsDir}/PIECES.tsv`,
    liked_file: `${relPartsDir}/LIKED.tsv`,
    rejected_file: `${relPartsDir}/REJECTED.tsv`,
    delivery: {
      mode: 'kit',
      tool: 'cut0 kit export',
    },
  };
  emit('cut0.project.json', `${JSON.stringify(descriptor, null, 2)}\n`);

  return {
    root: absRoot,
    title: descriptor.title,
    fps: fpsNum,
    rate,
    width: w,
    height: h,
    parts: partTables,
    descriptor_path: path.join(absRoot, 'cut0.project.json'),
    created_dirs: createdDirs,
    created_files: createdFiles,
    skipped_files: skippedFiles,
    line: `Initialized film kit in ${absRoot} (${finalParts.length} parts at ${rate} fps, ${w}x${h}).`,
  };
}
