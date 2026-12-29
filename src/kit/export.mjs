// Project-agnostic No-Final-Cut Full Exporter + Frame/Audio Verifier (`cut0 kit export`).
// Generalizes full_film.py + hlg_tag.py:
//   - Exports 1080p or 4K finished MP4/MOV straight from FILM.tsv + part TSVs + PIECES.tsv
//   - Supports framing/scale/crop/pos, speed, dissolves/cuts, audio keys/fades, HLG or SDR color tags
//   - Holds every picture and all of the sound of it against the cut that was sent (as-sent.mjs) and writes a report
import fs from 'node:fs';
import path from 'node:path';
import { readProjectFormat, readFilmManifest, listSentFilms } from '../work-folders/project-format.mjs';
import { compareSentFilms, undeclaredLine } from '../sent-compare.mjs';
import { listKey } from '../work-folders/version-file.mjs';
import { asSent, rowsOfLists } from './as-sent.mjs';
import { frameOf, parseKitRate, partFileName, partSlug, sizeWithin } from './init.mjs';
import { listOfShots, shotsOf } from './cut-shots.mjs';
import { WAY, joinParts, readNote } from './join.mjs';
import { agentMayRead } from '../scan-rules.mjs';
import { MADE_DIR, madeIn } from './made.mjs';
import { parsePiecesTsv, renderPartFromTsv } from './render-part.mjs';
import { lacksOf, loudnessOf } from './preview.mjs';

// The longer and the shorter side of each, and the film in its own shape as large as fits (sizeWithin).
const RES_PRESETS = { '720p': [1280, 720], '1080p': [1920, 1080], '4k': [3840, 2160], '2160p': [3840, 2160] };

function findPartTsv(partsDir, partName) {
  const candidates = [
    path.join(partsDir, partFileName(partName)),
    path.join(partsDir, `${partName}.tsv`),
    path.join(partsDir, `${partName.toUpperCase()}.tsv`),
  ];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  if (!fs.existsSync(partsDir)) return null;
  const k = listKey(partName);
  for (const fn of fs.readdirSync(partsDir)) {
    if (!/\.tsv$/i.test(fn) || /^(?:FILM|PIECES|LIKED|REJECTED|INSIDE)\.tsv$/i.test(fn)) continue;
    if (listKey(path.parse(fn).name) === k) return path.join(partsDir, fn);
  }
  return null;
}

function findLatestPreview(rootDir, fmt) {
  const lastFile = path.join(rootDir, fmt.last_sent_file ?? path.join(fmt.parts_dir ?? 'film/v1', 'LAST-SENT.txt'));
  if (fs.existsSync(lastFile)) {
    const rel = fs.readFileSync(lastFile, 'utf8').trim();
    if (rel) {
      const full = path.isAbsolute(rel) ? rel : path.resolve(rootDir, rel);
      // The movie itself, not its copy for a phone, which has a clock in the corner.
      const whole = full.replace(/-phone(\.[a-z0-9]+)$/i, '$1');
      for (const f of [whole, full]) if (fs.existsSync(f)) return f;
    }
  }
  const previewsDir = path.join(rootDir, fmt.previews_dir ?? 'renders');
  if (!fs.existsSync(previewsDir)) return null;
  const candidates = fs.readdirSync(previewsDir)
    .filter((f) => /\.mp4$/i.test(f) && !/-preview\.mp4$/i.test(f))
    .map((f) => ({ full: path.join(previewsDir, f), mtime: fs.statSync(path.join(previewsDir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  const hit = candidates[0]?.full ?? null;
  if (!hit) return null;
  const whole = hit.replace(/-phone(\.[a-z0-9]+)$/i, '$1');
  return fs.existsSync(whole) ? whole : hit;
}

// The finished file against the movie of the cut: which picture and which sound of it is not as it was, by the rows of the
// lists, the parts and the pieces that cut was made of, and where those were changed since then, what.
async function heldAgainst(movie, file, { root, fmt, partsDir, sentDir, manifest, pieces, fps }) {
  const name = path.parse(movie).name.replace(/-phone$/i, '');
  const was = path.join(sentDir, name);
  const sent = fs.existsSync(was);
  const [now, then] = [manifest.parts, (sent && listSentFilms(root, fmt).films.find((f) => f.name === name)?.note.parts) || manifest.parts].map((parts) => parts.map((p) => p.name));
  const lists = then.map((part) => ({ name: part, table: findPartTsv(sent ? was : partsDir, part) }));
  const its = path.join(was, 'PIECES.tsv');
  const at = lists.every((p) => p.table) ? await rowsOfLists(lists, { root, pieces: sent && fs.existsSync(its) ? parsePiecesTsv(fs.readFileSync(its, 'utf8')) : pieces, fps, dirs: [partsDir] }) : {};
  const held = await asSent({ cut: movie, file, phone: /-phone\.\w+$/i.test(movie), name, rows: at.rows, shots: at.shots });
  if (at.gone?.length) held.line += `. The files of ${at.gone.slice(0, 4).join(', ')}${at.gone.length > 4 ? ` and ${at.gone.length - 4} more` : ''} are not there any more, so nothing is told of ${at.gone.length === 1 ? 'that row' : 'those rows'} by itself`;
  if (held.ok) return held;
  const changed = sent ? compareSentFilms({ prevDir: was, curDir: partsDir, prevName: name, manifest, fps, declared: [] }).undeclared_changes : [];
  const since = [
    then.map(listKey).join('\n') === now.map(listKey).join('\n') ? null : `It has the parts ${now.join(', ')}, and ${name} had ${then.join(', ')}.`,
    changed.length ? `The lists were changed after ${name}: ${changed.slice(0, 4).map(undeclaredLine).join('; ')}${changed.length > 4 ? `; and ${changed.length - 4} more` : ''}.` : null,
  ].filter(Boolean);
  since.push(since.length ? 'Send a cut of them as they are now before you make the finished film, or put back what they are not to have.' : 'Look at both there before you hand it over.');
  const note = readNote(movie);
  if (note && note.made !== WAY) since.splice(-1, 0, `${name} was made by an earlier cut0, which made some sounds and photographs otherwise, so what is told here can be that alone.`);
  return { ...held, ...(changed.length ? { changed_since: changed.length } : {}), line: `${held.line}. ${since.join(' ')}` };
}

// Where --to puts the finished file and the list of its shots beside it, looked at before anything is made: over a film that is
// there nothing is ever written, and among the footage it would come back as a clip.
function placeFor(to, { codec, store }) {
  const file = path.resolve(to); const { dir, name, ext } = path.parse(file); const kind = ext.slice(1).toLowerCase(); const list = path.join(dir, `${name}.tsv`);
  if (!['mp4', 'mov'].includes(kind) || (kind === 'mp4' && String(codec).toLowerCase() === 'prores')) throw new Error(`--to is a file that ends in ${String(codec).toLowerCase() === 'prores' ? '.mov' : '.mp4 or .mov'}, and ${to} was given. Nothing was made.`);
  for (const f of [file, list]) if (fs.existsSync(f)) throw new Error(`${path.relative(process.cwd(), f) || f} is there already, and cut0 writes over no film that was finished. Nothing was made. Give it the next name.`);
  let up = dir; while (!fs.existsSync(up)) up = path.dirname(up);
  if (store && agentMayRead(store, path.join(fs.realpathSync(up), path.relative(up, dir), `film.${kind}`), null)) throw new Error(`cut0 takes what is in ${dir} for footage of the film, so no finished film goes there. Nothing was made. In exports/ it is taken for none.`);
  // Another name for the same file where the disk can, else a copy: neither takes the place of one that came meanwhile.
  const put = (made) => { fs.mkdirSync(dir, { recursive: true }); try { fs.linkSync(made, file); } catch (e) { if (e.code === 'EEXIST') throw e; fs.copyFileSync(made, file, fs.constants.COPYFILE_EXCL); } fs.rmSync(made); };
  return { file, list, name, ext: kind, put };
}

export async function buildKitExport(rootDir, {
  name = 'export-master',
  res = '1080p',
  color = 'sdr',
  codec = 'h264',
  encoder = 'auto',
  container = null,
  crf = 16,
  preset = 'medium',
  audioBitrate = '320k',
  previewFile = null,
  to = null,
  verify = true,
  force = false,
  store = null,
  project = null,
} = {}) {
  const absRoot = path.resolve(rootDir);
  const given = to === null ? null : placeFor(to, { codec, store });
  if (given) { container = given.ext; name = name === 'export-master' ? given.name : name; }
  const fmt = readProjectFormat(absRoot, store, project);
  const manifest = readFilmManifest(absRoot, fmt);
  if (!manifest || !manifest.parts.length) {
    throw new Error(`No FILM.tsv parts found in ${absRoot}. Run "cut0 kit init" first.`);
  }
  const oneOf = (what, given, all) => { const v = String(given).toLowerCase(); if (!all.includes(v)) throw new Error(`--${what} is ${all.slice(0, -1).join(', ')} or ${all.at(-1)}, and ${given} was given. Nothing was made.`); return v; };
  const dims = sizeWithin(fmt, ...RES_PRESETS[oneOf('res', res, Object.keys(RES_PRESETS))]);
  const colorMode = oneOf('color', color, ['sdr', 'hlg']);
  oneOf('codec', codec, ['h264', 'prores']);
  const ext = String(container || (codec === 'prores' ? 'mov' : 'mp4')).replace(/^\./, '').toLowerCase();
  const { rate, fps } = parseKitRate(fmt.fps ?? manifest.rate ?? '24000/1001');
  if (verify && previewFile && !fs.existsSync(previewFile)) throw new Error(`--preview is the movie of the cut they said yes to, and there is no file ${path.resolve(previewFile)}. Nothing was made. Left out, it is the last cut you sent.`);

  const partsDir = path.join(absRoot, fmt.parts_dir ?? 'film/v1');
  const exportsDir = path.join(absRoot, fmt.exports_dir ?? 'exports');
  const piecesPath = path.join(absRoot, fmt.pieces_file ?? path.join(fmt.parts_dir ?? 'film/v1', 'PIECES.tsv'));
  const pieces = fs.existsSync(piecesPath) ? parsePiecesTsv(fs.readFileSync(piecesPath, 'utf8')) : [];
  fs.mkdirSync(exportsDir, { recursive: true });
  // Where an earlier cut0 kit kept its parts.
  fs.rmSync(path.join(exportsDir, '.parts'), { recursive: true, force: true });
  const keep = madeIn(path.join(absRoot, fmt.previews_dir ?? 'renders', MADE_DIR), { force });

  const renderedParts = [];
  for (const part of manifest.parts) {
    const tsvPath = findPartTsv(partsDir, part.name);
    if (!tsvPath) throw new Error(`No part TSV found for "${part.name}" in ${partsDir}.`);
    const r = await renderPartFromTsv(tsvPath, path.join(exportsDir, `${partSlug(part.name)}.${ext}`), {
      rootDir: absRoot,
      fps: rate,
      width: dims.width,
      height: dims.height,
      frame: frameOf(fmt),
      crf,
      preset,
      audioBitrate,
      color: colorMode,
      codec,
      encoder,
      pieces,
      keep,
      movie: false,
    });
    renderedParts.push({ ...r, name: part.name });
  }

  let outPath = path.join(exportsDir, `${name}.${ext}`);
  await joinParts(renderedParts, outPath, { fps, audioBitrate, loudness: loudnessOf(absRoot), again: force });
  keep.sweep();
  if (given) { given.put(outPath); outPath = given.file; }

  const totalFrames = renderedParts.reduce((s, p) => s + p.frames, 0);
  const totalDurationS = Number((totalFrames / fps).toFixed(4));
  const sizeBytes = fs.statSync(outPath).size;

  const refPreview = previewFile ? path.resolve(previewFile) : findLatestPreview(absRoot, fmt);
  let verification = null;
  let reportPath = null;
  if (verify && refPreview && fs.existsSync(refPreview)) {
    verification = await heldAgainst(refPreview, outPath, { root: absRoot, fmt, partsDir, sentDir: path.join(absRoot, fmt.sent_dir ?? path.join(fmt.parts_dir ?? 'film/v1', 'sent')), manifest, pieces, fps });
    reportPath = path.join(exportsDir, `${name}.verify.json`);
    const report = {
      export_file: outPath,
      preview_file: refPreview,
      created_at: new Date().toISOString(),
      resolution: `${dims.width}x${dims.height}`,
      fps: rate,
      color: colorMode,
      total_frames: totalFrames,
      duration_s: totalDurationS,
      size_bytes: sizeBytes,
      ...verification,
    };
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  const lacks = lacksOf(renderedParts);
  if (given) fs.writeFileSync(given.list, listOfShots(shotsOf(absRoot, renderedParts, { store, project })), { flag: 'wx' });
  return {
    root: absRoot,
    name,
    out_path: outPath,
    ...(given ? { list_path: given.list } : {}),
    size_bytes: sizeBytes,
    width: dims.width,
    height: dims.height,
    color: colorMode,
    codec,
    fps,
    rate,
    total_frames: totalFrames,
    duration_s: totalDurationS,
    parts: renderedParts.map((p) => ({ name: p.name, frames: p.frames, skipped: p.skipped })),
    verification,
    ...(lacks.length ? { lacks } : {}),
    report_path: reportPath,
    line: `Exported ${outPath} (${dims.width}x${dims.height}, ${colorMode.toUpperCase()}, ${(sizeBytes / (1024 * 1024)).toFixed(2)} MB)${given ? `, its shots in ${given.list}` : ''}${verification ? (verification.ok ? ` | verify: PASS, ${verification.line}.` : ` | verify: FAIL. ${verification.line}`) : verify ? '. It was held against no cut: there is no movie of one yet.' : '.'}${lacks.map((x) => ` ${x}`).join('')}`,
  };
}
