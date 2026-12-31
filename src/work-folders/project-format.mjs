// Project format descriptor: lets cut0 read the project's own layout instead of asking agents
// to rewrite the owner's working format.
//
// Loaded from (in priority order):
//   1. Stored project.format record in cut0's event log (written by lead, confirmed by owner)
//   2. <root>/cut0.project.json if present
//   3. Automatic discovery of a FILM.tsv manifest + standard backup/scratch ignore rules
import fs from 'node:fs';
import path from 'node:path';
import { listKey } from './version-file.mjs';
import { round6 } from '../records.mjs';
import { DEFAULT_FPS, DEFAULT_FPS_RATE, parseRate } from '../frame-rate.mjs';
import { extractorActor } from '../refusal.mjs';

export const DEFAULT_IGNORE_DIRS = Object.freeze(new Set([
  'node_modules',
  'work',
  'backup',
  'backups',
  'archive',
  'archived',
  'scratch',
  'tmp',
  'temp',
  'exports-old',
]));

export const DEFAULT_IGNORE_PATHS = Object.freeze([
  'film/renders/full',
  'renders/full',
  'exports-old',
]);

// Check if a relative path inside a followed work folder is a backup/scratch/ignored folder.
export function isIgnoredPath(rel, format = null) {
  if (!rel) return false;
  const norm = String(rel).replace(/\\/g, '/').replace(/^\.\//, '');
  const segs = norm.split('/').filter(Boolean);
  if (!segs.length) return false;
  const dirs = segs.slice(0, -1);
  // Explicit descriptor ignore prefixes/globs
  const custom = Array.isArray(format?.ignore) ? format.ignore : [];
  for (const pat of custom) {
    const p = String(pat).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!p) continue;
    if (norm === p || norm.startsWith(`${p}/`) || dirs.includes(p)) return true;
  }
  // Never ignore inside declared sent_dir or parts_dir root itself
  const sentDir = format?.sent_dir ? String(format.sent_dir).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : null;
  if (sentDir && (norm === sentDir || norm.startsWith(`${sentDir}/`))) return false;
  // Default ignored multi-segment paths
  for (const p of DEFAULT_IGNORE_PATHS) {
    if (norm === p || norm.startsWith(`${p}/`)) return true;
  }
  // Default ignored directory segment names (e.g. work/, old/, test/, fcp/, exports-old/, boards/).
  // Plain non-manifest folders (source === 'default' without explicit ignore) may keep JSON versions in work/.
  const plainDefault = format?.source === 'default' && !format.manifest && !(format.ignore?.length);
  for (const d of dirs) {
    const low = d.toLowerCase();
    if (plainDefault && low === 'work') continue;
    if (DEFAULT_IGNORE_DIRS.has(low) || /^old[-_]/.test(low) || /^backup[-_]/.test(low) || /^exports[-_]old/.test(low)) {
      return true;
    }
  }
  return false;
}

// Discover FILM.tsv in a work folder when no descriptor is stored yet.
function discoverManifest(root) {
  if (!root || !fs.existsSync(root)) return null;
  for (const rel of ['film/v5/FILM.tsv', 'FILM.tsv', 'film/FILM.tsv']) {
    const full = path.join(root, rel);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return rel;
  }
  return null;
}

// ---------- where a film is made ----------

const FILM_JSON = 'cut0.project.json';
export const holdsFilm = (dir) => fs.existsSync(path.join(dir, FILM_JSON)) || discoverManifest(dir) !== null;
// When a cut was last sent from a folder; 0 where none was.
const sentAt = (dir) => { const file = readProjectFormat(dir).last_sent_file; return (file && fs.statSync(path.resolve(dir, file), { throwIfNoEntry: false })?.mtimeMs) || 0; };
// The folders inside one that is followed in which a film of this project was begun, from its lists that were read: the newest first.
function begunInside(store, project, root) {
  const dirs = new Set(); const seen = new Set();
  for (const r of store.db.prepare("SELECT value FROM observations WHERE project = ? AND name IN ('work_folder.film', 'work_folder.version') ORDER BY event DESC LIMIT 60").all(project)) {
    let v = null; try { v = JSON.parse(r.value); } catch { continue; }
    if (v?.folder !== root) continue;
    for (let at = v.dir ?? path.dirname(v.file ?? ''); at && at !== '.' && at !== path.dirname(at) && !seen.has(at); at = path.dirname(at)) { seen.add(at); if (fs.existsSync(path.join(root, at, FILM_JSON))) dirs.add(at); }
  }
  return [...dirs];
}
// The folder a film is made in: the one that is followed, or one inside it where an agent began the film in a folder of its
// own (`cut0 kit init` writes cut0.project.json there). The followed one has it as soon as a cut was sent from there; else it is
// the one inside from which one was sent last, then the followed one, then the one inside that changed last.
// One that a link has been put in the place of lies elsewhere, and is not looked into.
// inside: the folders in it that hold a cut0.project.json, the newest first, for whoever has just looked; else from what was read.
export function filmFolder(store, project, root, inside = null) {
  const own = holdsFilm(root); if (own && sentAt(root)) return root;
  const dirs = (inside ?? begunInside(store, project, root)).map((d) => path.join(root, d)).filter((d) => { try { if (path.relative(fs.realpathSync(root), fs.realpathSync(d)) !== path.relative(root, d)) return false; const { project: of } = JSON.parse(fs.readFileSync(path.join(d, FILM_JSON), 'utf8')); return !of || of === project; } catch { return false; } });
  const best = dirs.map((d) => ({ d, at: sentAt(d) })).reduce((a, b) => (a && a.at >= b.at ? a : b), null);
  return best && (best.at || !own) ? best.d : root;
}

export function readStoredProjectFormat(store, project) {
  if (!store?.db || !project) return null;
  try {
    const row = store.db.prepare(`
      SELECT value FROM observations
      WHERE project = ? AND name = 'project.format'
      ORDER BY event DESC LIMIT 1
    `).get(project);
    if (row?.value) return JSON.parse(row.value);
  } catch { /* ignore */ }
  return null;
}

export function saveProjectFormat(store, env, project, descriptor) {
  store.needProject(project);
  const actor = env?.type === 'extractor' ? env : extractorActor('project-format', 'cut0', '1');
  const runId = store.startRun(actor, project, { params: { kind: 'project.format' } });
  const clean = {
    manifest: descriptor.manifest ?? null,
    parts_dir: descriptor.parts_dir ?? null,
    part_tables: descriptor.part_tables ?? null,
    fps: descriptor.fps ?? DEFAULT_FPS_RATE,
    reason_column: descriptor.reason_column ?? 'note',
    previews_dir: descriptor.previews_dir ?? null,
    sent_dir: descriptor.sent_dir ?? null,
    last_sent_file: descriptor.last_sent_file ?? null,
    pieces_file: descriptor.pieces_file ?? null,
    liked_file: descriptor.liked_file ?? null,
    rejected_file: descriptor.rejected_file ?? null,
    credits_wall_dir: descriptor.credits_wall_dir ?? null,
    delivery: descriptor.delivery ?? null,
    ignore: Array.isArray(descriptor.ignore) ? descriptor.ignore : [],
    confirmed: descriptor.confirmed === true,
  };
  const obs = [{
    name: 'project.format',
    value: clean,
    text: `Project format descriptor for ${project}`,
    class: 'D',
  }];
  if (typeof descriptor.project_root === 'string' && descriptor.project_root.trim()) {
    obs.push({
      name: 'project.root',
      value: { root: descriptor.project_root.trim() },
      text: `Local project root for ${project}`,
      class: 'N',
    });
  }
  store.observe(runId, obs);
  return clean;
}

// Load the effective project format descriptor for a root folder (without writing anything to root).
export function readProjectFormat(root, store = null, project = null) {
  const stored = readStoredProjectFormat(store, project);
  let fileDesc = null;
  if (root) {
    const fp = path.join(root, 'cut0.project.json');
    if (fs.existsSync(fp)) {
      try { fileDesc = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch { /* ignore */ }
    }
  }
  const base = stored ?? fileDesc ?? {};
  const manifestRel = typeof base.manifest === 'string'
    ? base.manifest
    : (base.manifest?.path ?? discoverManifest(root));
  const partsDir = base.parts_dir ?? (manifestRel ? path.dirname(manifestRel) : null);
  const sentDir = base.sent_dir ?? (partsDir && root && fs.existsSync(path.join(root, partsDir, 'sent')) ? path.join(partsDir, 'sent') : null);
  const lastSentFile = base.last_sent_file ?? (partsDir && root && fs.existsSync(path.join(root, partsDir, 'LAST-SENT.txt')) ? path.join(partsDir, 'LAST-SENT.txt') : null);
  const piecesFile = base.pieces_file ?? (partsDir && root && fs.existsSync(path.join(root, partsDir, 'PIECES.tsv')) ? path.join(partsDir, 'PIECES.tsv') : null);
  const likedFile = base.liked_file ?? (partsDir && root && fs.existsSync(path.join(root, partsDir, 'LIKED.tsv')) ? path.join(partsDir, 'LIKED.tsv') : null);
  const rejectedFile = base.rejected_file ?? (partsDir && root && fs.existsSync(path.join(root, partsDir, 'REJECTED.tsv')) ? path.join(partsDir, 'REJECTED.tsv') : null);
  const previewsDir = base.previews_dir ?? (root && fs.existsSync(path.join(root, 'film/renders')) ? 'film/renders' : null);
  const creditsWallDir = base.credits_wall_dir ?? (root && fs.existsSync(path.join(root, 'film/renders/credits-wall')) ? 'film/renders/credits-wall' : null);
  const { rate, fps } = parseRate(base.fps ?? DEFAULT_FPS_RATE);
  const discoveredIgnore = [];
  if (manifestRel && root) {
    const parentDir = path.dirname(partsDir);
    for (const rel of [
      path.join(partsDir, 'old'),
      path.join(partsDir, 'fcp'),
      path.join(partsDir, 'test'),
      ...(parentDir && parentDir !== '.' ? [path.join(parentDir, 'fcp'), path.join(parentDir, 'boards'), path.join(parentDir, 'renders', 'full')] : []),
    ]) {
      if (fs.existsSync(path.join(root, rel))) discoveredIgnore.push(`${rel.replaceAll('\\', '/')}/`);
    }
  }

  return {
    ...base,
    source: stored ? 'store' : fileDesc ? 'file' : manifestRel ? 'discovered' : 'default',
    manifest: manifestRel ? { path: manifestRel, columns: base.manifest?.columns ?? { part: 'part', preview: 'file', frames: 'frames', starts: 'starts' } } : null,
    parts_dir: partsDir,
    fps_rate: rate,
    fps,
    reason_column: base.reason_column ?? 'note',
    previews_dir: previewsDir,
    sent_dir: sentDir,
    last_sent_file: lastSentFile,
    pieces_file: piecesFile,
    liked_file: likedFile,
    rejected_file: rejectedFile,
    credits_wall_dir: creditsWallDir,
    delivery: base.delivery ?? (root && fs.existsSync(path.join(root, 'film/tools/sb/full_film.py')) ? { mode: 'external', tool: 'film/tools/sb/full_film.py' } : null),
    ignore: Array.isArray(base.ignore) && base.ignore.length ? base.ignore : discoveredIgnore,
  };
}

// Parse a FILM.tsv manifest into ordered parts with exact frames, start frames, durations,
// preview movie paths, and corresponding part table paths.
export function readFilmManifest(root, format = null) {
  if (!root) return null;
  const fmt = format ?? readProjectFormat(root);
  const rel = fmt?.manifest?.path;
  if (!rel) return null;
  const full = path.isAbsolute(rel) ? rel : path.join(root, rel);
  if (!fs.existsSync(full)) return null;
  const raw = fs.readFileSync(full, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (lines.length < 2) return null;
  const header = lines[0].split('\t').map((h) => h.trim().toLowerCase());
  const cols = fmt.manifest.columns ?? { part: 'part', preview: 'file', frames: 'frames', starts: 'starts' };
  const iPart = header.indexOf(String(cols.part ?? 'part').toLowerCase());
  const iFile = header.indexOf(String(cols.preview ?? 'file').toLowerCase());
  const iFrames = header.indexOf(String(cols.frames ?? 'frames').toLowerCase());
  const iStarts = header.indexOf(String(cols.starts ?? 'starts').toLowerCase());
  if (iPart < 0 || iFrames < 0) return null;

  const partsDir = fmt.parts_dir ? path.join(root, fmt.parts_dir) : path.dirname(full);
  const tsvFiles = fs.existsSync(partsDir)
    ? fs.readdirSync(partsDir).filter((f) => /\.tsv$/i.test(f) && !/^FILM\.tsv$/i.test(f) && !/^(?:PIECES|LIKED|REJECTED|INSIDE)\.tsv$/i.test(f))
    : [];
  const tsvByKey = new Map(tsvFiles.map((f) => [listKey(path.parse(f).name), f]));

  const fps = fmt.fps || DEFAULT_FPS;
  const parts = [];
  let cursor = 0;
  for (const line of lines.slice(1)) {
    const cells = line.split('\t');
    const name = (cells[iPart] ?? '').trim();
    if (!name) continue;
    const frames = Number(cells[iFrames]);
    if (!Number.isFinite(frames) || frames < 0) continue;
    const starts = iStarts >= 0 && cells[iStarts]?.trim() ? Number(cells[iStarts]) : cursor;
    const previewRel = iFile >= 0 ? (cells[iFile] ?? '').trim() || null : null;
    const previewFile = previewRel ? (path.isAbsolute(previewRel) ? previewRel : path.join(root, previewRel)) : null;
    const key = listKey(name);
    const tableName = tsvByKey.get(key) ?? (key === 'credits' ? tsvByKey.get('outtakes') : null) ?? null;
    const tableFile = tableName ? path.join(partsDir, tableName) : null;
    const tableRel = tableFile ? path.relative(root, tableFile) : null;
    parts.push({
      index: parts.length,
      name,
      key,
      frames,
      starts: Number.isFinite(starts) ? starts : cursor,
      start_s: round6((Number.isFinite(starts) ? starts : cursor) / fps),
      duration_s: round6(frames / fps),
      end_s: round6(((Number.isFinite(starts) ? starts : cursor) + frames) / fps),
      preview_rel: previewRel,
      preview_file: previewFile && fs.existsSync(previewFile) ? previewFile : null,
      table_rel: tableRel,
      table_file: tableFile,
    });
    cursor = (Number.isFinite(starts) ? starts : cursor) + frames;
  }

  return {
    path: rel,
    fps,
    rate: fmt.fps_rate ?? DEFAULT_FPS_RATE,
    total_frames: cursor,
    total_duration_s: round6(cursor / fps),
    part_count: parts.length,
    parts,
  };
}

// The part of a film's list of parts that a name says, or null.
export function partNamed(parts, partName) {
  if (!partName) return null;
  const k = listKey(partName);
  return parts.find((p) => p.key === k || (k === 'outtakes' && p.key === 'credits') || (k === 'credits' && p.key === 'outtakes')) ?? null;
}
// Resolve a part's preview movie path from FILM.tsv (if declared and existing on disk).
export const previewForPart = (root, partName, format = null) => partNamed(readFilmManifest(root, format)?.parts ?? [], partName)?.preview_file ?? null;

// List every sent film in the project's sent ledger (e.g. film/v5/sent/film-v6a .. film-v7p).
// What cut0 kit writes beside the lists of a cut it sends: what the owner was told, which cut it follows, and how long
// each part was then, so that a time said of it later still finds its shot; why each part is as it is in it
// (`whys`, by the part's name); what it replies to their comments, each
// { note, text, at_s? }, at_s in this cut; what it sets up and where that comes back (set-ups.mjs); and the parts whose
// sentence its agent was asked for (unsaid.mjs). cut0 reads it there: the kit is a program of its own, and only cut0
// writes in its log.
export const SENT_NOTE = 'SENT.json';
const whole = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);
function sentNote(dir) {
  let v = null;
  try { v = JSON.parse(fs.readFileSync(path.join(dir, SENT_NOTE), 'utf8')); } catch { /* none, or not one */ }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const str = (x) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 4000) : null);
  const out = {
    told: str(v.told), parent: str(v.parent), date: Number.isNaN(Date.parse(v.date)) ? null : new Date(v.date).toISOString(),
    total_frames: whole(v.total_frames), total_duration_s: Number.isFinite(v.total_duration_s) ? v.total_duration_s : null, fps: Number.isFinite(v.fps) ? v.fps : null,
    parts: Array.isArray(v.parts) ? v.parts.filter((p) => str(p?.name) && whole(p.frames) !== null).map((p) => ({ name: str(p.name), frames: p.frames, starts: whole(p.starts) })) : null,
    declared_changes: Array.isArray(v.declared_changes) ? v.declared_changes : null,
    whys: v.whys && typeof v.whys === 'object' && !Array.isArray(v.whys) ? Object.fromEntries(Object.entries(v.whys).filter(([, x]) => str(x)).map(([k, x]) => [k, str(x)])) : null,
    replies: Array.isArray(v.replies) ? v.replies.filter((r) => str(r?.note) && str(r.text)).map((r) => ({ note: str(r.note), text: str(r.text), at_s: Number.isFinite(r.at_s) && r.at_s >= 0 ? r.at_s : null })) : null,
    first_minute: v.first_minute === true ? true : null,
    asked: Array.isArray(v.asked) ? v.asked.map(str).filter(Boolean) : null,
    set_ups: Array.isArray(v.set_ups) ? v.set_ups.filter((r) => str(r?.text) && Number.isFinite(r.at_s)).map((r) => ({ at_s: r.at_s, back_s: Number.isFinite(r.back_s) ? r.back_s : null, text: str(r.text), ...(str(r.how) ? { how: str(r.how) } : {}) })) : null,
  };
  return Object.fromEntries(Object.entries(out).filter(([, x]) => x !== null));
}

// The parts of a cut in the order they play, as what was written when it was sent says it; null where nothing does.
export const sentOrder = (dir) => { const { parts } = sentNote(dir); return parts?.length ? parts.map((p) => p.name) : null; };

// When a cut was sent, in ms, where that is written beside it; else null.
export const cutSentAt = (dir) => { const { date } = sentNote(dir); return date ? Date.parse(date) : null; };

// The cut that others are held against, or null: the one sent last, and where that is the first minute alone (first-minute.mjs), the last one of
// more. The sent cuts as listSentFilms gives them.
export function lastWhole({ films, last_sent }) {
  const last = films.find((f) => f.name === last_sent) ?? films.at(-1) ?? null;
  return last?.note?.first_minute ? films.findLast((f) => !f.note?.first_minute) ?? null : last;
}

export function listSentFilms(root, format = null) {
  if (!root) return { last_sent: null, films: [] };
  const fmt = format ?? readProjectFormat(root);
  const sentRel = fmt?.sent_dir;
  if (!sentRel) return { last_sent: null, films: [] };
  const sentFull = path.isAbsolute(sentRel) ? sentRel : path.join(root, sentRel);
  if (!fs.existsSync(sentFull)) return { last_sent: null, films: [] };

  let lastSent = null;
  let lastSentFilePath = null;
  if (fmt.last_sent_file) {
    const lf = path.isAbsolute(fmt.last_sent_file) ? fmt.last_sent_file : path.join(root, fmt.last_sent_file);
    if (fs.existsSync(lf)) {
      const txt = fs.readFileSync(lf, 'utf8').trim().split(/\r?\n/)[0]?.trim();
      if (txt) {
        lastSentFilePath = txt;
        const base = path.basename(txt).replace(/\.(?:mp4|mov|m4v|mkv)$/i, '').replace(/-(?:phone|preview|full)$/i, '');
        lastSent = base || txt;
      }
    }
  }

  const dirs = fs.readdirSync(sentFull, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => {
      const full = path.join(sentFull, e.name);
      const st = fs.statSync(full);
      const tables = fs.readdirSync(full).filter((f) => /\.tsv$/i.test(f)).sort();
      const phoneRel = fmt.previews_dir ? path.join(fmt.previews_dir, `${e.name}-phone.mp4`) : null;
      const phoneFull = phoneRel ? path.join(root, phoneRel) : null;
      const toldPath = path.join(full, 'TOLD.txt');
      const told = fs.existsSync(toldPath) ? fs.readFileSync(toldPath, 'utf8').trim() : null;
      return {
        name: e.name,
        dir: path.relative(root, full),
        full_dir: full,
        mtime: Math.floor(st.mtimeMs),
        date: new Date(st.mtimeMs).toISOString(),
        tables,
        table_count: tables.length,
        phone_rel: phoneFull && fs.existsSync(phoneFull) ? phoneRel : null,
        phone_file: phoneFull && fs.existsSync(phoneFull) ? phoneFull : null,
        told,
        note: sentNote(full),
      };
    })
    .map((f) => ({ ...f, ...(f.note.date ? { date: f.note.date, mtime: Date.parse(f.note.date) } : {}), told: f.note.told ?? f.told }))
    .sort((a, b) => a.mtime - b.mtime || a.name.localeCompare(b.name, undefined, { numeric: true }));

  const films = dirs.map((f, idx) => ({
    ...f,
    parent: f.note.parent ?? (idx > 0 ? dirs[idx - 1].name : null),
    current: lastSent ? f.name === lastSent : idx === dirs.length - 1,
  }));

  return {
    last_sent: lastSent ?? films.at(-1)?.name ?? null,
    films,
  };
}
