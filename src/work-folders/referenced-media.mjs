// Auto-discover and ingest project-local media referenced by active part tables (FILM.tsv),
// overlay tables (PIECES.tsv), credits photo tables (table-prints-*.json), and project song/clip folders,
// plus link derived renders back to their source clips/photos.
//
// Strictly stays inside the project root (realpaths checked with inside()), never touches outside files,
// never asks the owner to pick folders for files the film already names, and stores derived links as
// append-only observations.
import fs from 'node:fs';
import path from 'node:path';
import { contentId, inspect, probeOf, resolveAsset, inside } from '../media.mjs';
import { extractorActor } from '../refusal.mjs';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { readProjectFormat, readFilmManifest } from './project-format.mjs';

const MEDIA_EXT = new Set([
  '.mp4', '.mov', '.m4v', '.mkv', '.avi', '.mts', '.m2ts', '.mpg', '.mpeg', '.webm',
  '.m4a', '.mp3', '.wav', '.aif', '.aiff', '.flac', '.aac', '.ogg', '.opus',
  '.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp', '.tif', '.tiff',
]);

// Known project-local folders where songs, owner-sent clips, friends' picks, or photos live.
const LOCAL_MEDIA_DIRS = [
  'film/music',
  'cache/nz/owner-sent',
  'cache/nz/friends-picks',
];

const PHOTO_LOOKUP_DIRS = [
  'cache/nz/photos',
  'cache/nz/friends-picks',
  'cache/nz/owner-sent',
  'film/renders/credits-wall',
  'film/renders',
];

function isMediaFile(p) {
  return MEDIA_EXT.has(path.extname(String(p || '')).toLowerCase());
}

function safeReal(p) {
  try { return fs.realpathSync(p); } catch { return null; }
}

function resolveInside(projectReal, rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  const candidate = path.isAbsolute(trimmed) ? trimmed : path.resolve(projectReal, trimmed);
  const real = safeReal(candidate);
  if (!real || !inside(real, [projectReal])) return null;
  try {
    if (!fs.statSync(real).isFile()) return null;
  } catch {
    return null;
  }
  return real;
}

function latestCreditsTableJson(projectReal) {
  const dir = path.join(projectReal, 'film', 'renders', 'credits-wall');
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir)
    .filter((f) => /^table-prints-.*\.json$/i.test(f))
    .sort();
  if (!files.length) return null;
  return path.join(dir, files[files.length - 1]);
}

function buildPhotoIndex(projectReal) {
  const byKey = new Map();
  for (const relDir of PHOTO_LOOKUP_DIRS) {
    const abs = path.join(projectReal, relDir);
    if (!fs.existsSync(abs)) continue;
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.isFile() || !isMediaFile(ent.name)) continue;
      const real = resolveInside(projectReal, path.join(abs, ent.name));
      if (!real) continue;
      const lower = ent.name.toLowerCase();
      const stem = lower.replace(/\.[^.]+$/, '');
      if (!byKey.has(lower)) byKey.set(lower, real);
      if (!byKey.has(stem)) byKey.set(stem, real);
    }
  }
  return byKey;
}

// Parse source clip references mentioned in a derived render's row note, e.g.:
//   "(M2U00043 from 9.10, lifted)"
//   "IMG_8747 7.850 to 9.727"
//   "(265a66f6 from 5.40 s, brightened)"
//   "(M2U00121 from 20.800; baka_punch.py)"
function extractNoteSourceRefs(note) {
  const refs = [];
  const text = String(note || '');
  if (!text) return refs;
  const seen = new Set();
  const add = (id, fromS = null, toS = null) => {
    const key = `${id}:${fromS ?? ''}:${toS ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ ref: id, ...(fromS !== null ? { in_s: fromS } : {}), ...(toS !== null ? { out_s: toS } : {}) });
  };

  for (const m of text.matchAll(/\b(M2U\d{5}|IMG_\d{4}|DJI_\d{14}_\d{4}_D|[0-9a-f]{8,16})\b(?:\s+(?:from\s+)?(\d+(?:\.\d+)?)(?:\s*(?:to|-)\s*(\d+(?:\.\d+)?))?)?/g)) {
    const token = m[1];
    // Skip short hex words that are pure numbers like dates unless >=8 hex chars with a letter or standard clip prefix.
    if (/^[0-9a-f]{8,16}$/.test(token) && !/[a-f]/.test(token)) continue;
    const fromS = m[2] !== undefined ? Number(m[2]) : null;
    const toS = m[3] !== undefined ? Number(m[3]) : null;
    add(token, Number.isFinite(fromS) ? fromS : null, Number.isFinite(toS) ? toS : null);
  }
  return refs;
}

function parsePiecesTsv(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const head = lines[0].split('\t').map((h) => h.trim().toLowerCase());
  const idx = (k) => head.indexOf(k);
  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('\t');
    out.push({
      table: (cols[idx('table')] ?? '').trim(),
      file: (cols[idx('file')] ?? '').trim(),
      from: Number(cols[idx('from')]),
      to: Number(cols[idx('to')]),
      what: (cols[idx('what')] ?? '').trim(),
      fcp: (cols[idx('fcp')] ?? '').trim(),
    });
  }
  return out;
}

// Collect all project-local media files referenced by FILM.tsv part tables, PIECES.tsv,
// latest table-prints-*.json, and project media directories, plus derived-render -> source links.
export function collectReferencedMedia(projectRoot, format = null) {
  const projectReal = safeReal(projectRoot);
  if (!projectReal) return { project_root: projectRoot, files: [], links: [], missing_on_disk: [] };
  const fmt = format ?? readProjectFormat(projectReal);
  const manifest = readFilmManifest(projectReal, fmt);

  const fileMap = new Map(); // realPath -> { path, rel, roles: Set, parts: Set }
  const missingOnDisk = [];
  const links = [];

  const register = (realPath, role, part = null) => {
    if (!realPath || !isMediaFile(realPath)) return;
    let entry = fileMap.get(realPath);
    if (!entry) {
      entry = { path: realPath, rel: path.relative(projectReal, realPath), roles: new Set(), parts: new Set() };
      fileMap.set(realPath, entry);
    }
    if (role) entry.roles.add(role);
    if (part) entry.parts.add(part);
  };

  // Index part rows by table stem so PIECES.tsv overlays can link back to underlying source shots.
  const rowsByTable = new Map();

  // 1. Active part tables named by FILM.tsv.
  if (manifest?.parts?.length) {
    for (const part of manifest.parts) {
      const partName = part.name ?? part.part ?? part.key;
      const tableFile = part.table_file ?? part.table_path;
      if (!tableFile || !fs.existsSync(tableFile)) continue;
      let parsed;
      try {
        parsed = parseEditTableTsv(fs.readFileSync(tableFile, 'utf8'), { fps: manifest.fps });
      } catch { continue; }
      const tableStem = path.basename(tableFile, path.extname(tableFile)).toUpperCase();
      rowsByTable.set(tableStem, parsed.rows ?? []);

      for (const row of parsed.rows ?? []) {
        const rawFile = row.file;
        if (!rawFile) continue;
        const real = resolveInside(projectReal, rawFile);
        if (!real) {
          if (rawFile.startsWith(projectReal) || !path.isAbsolute(rawFile)) {
            missingOnDisk.push({ part: partName, row: row.row, file: rawFile });
          }
          continue;
        }
        const role = row.role || (row.kind === 'snd' ? 'audio' : 'video');
        register(real, role, partName);

        // If this file is a rendered piece inside film/renders/, link it to any source clips named in its note.
        const rel = path.relative(projectReal, real);
        if (rel.startsWith('film/renders/')) {
          const refs = extractNoteSourceRefs(row.note);
          if (refs.length) {
            links.push({
              derived_path: real,
              derived_rel: rel,
              kind: 'render_note_source',
              part: partName,
              row: row.row,
              source_refs: refs,
            });
          }
        }
      }
    }
  }

  // 2. PIECES.tsv overlays -> register both mp4 and fcp mov renders, and link to overlapping source shots.
  const piecesPath = path.join(projectReal, 'film', 'v5', 'PIECES.tsv');
  for (const piece of parsePiecesTsv(piecesPath)) {
    const tableKey = piece.table.toUpperCase();
    const partRows = rowsByTable.get(tableKey) ?? [];
    const overlapping = partRows
      .filter((r) => r.kind === 'pic' && Number.isFinite(r.rec_in) && Number.isFinite(r.rec_out)
        && r.rec_out > piece.from && r.rec_in < piece.to)
      .map((r) => ({ ref: r.media, path: resolveInside(projectReal, r.file), in_s: r.src_in, out_s: r.src_out }))
      .filter((x) => x.ref);

    for (const raw of [piece.file, piece.fcp]) {
      if (!raw) continue;
      const real = resolveInside(projectReal, raw);
      if (!real) continue;
      register(real, 'piece', piece.table || null);
      if (overlapping.length) {
        links.push({
          derived_path: real,
          derived_rel: path.relative(projectReal, real),
          kind: 'piece_overlay',
          part: piece.table || null,
          frames: [piece.from, piece.to],
          source_refs: overlapping,
        });
      }
    }
  }

  // 3. Credits photo table JSON -> register every source photo on disk and link credits renders to them.
  const creditsJsonPath = latestCreditsTableJson(projectReal);
  if (creditsJsonPath) {
    let prints = [];
    try { prints = JSON.parse(fs.readFileSync(creditsJsonPath, 'utf8')); } catch { prints = []; }
    if (Array.isArray(prints) && prints.length) {
      const photoIdx = buildPhotoIndex(projectReal);
      const photoRefs = [];
      for (const item of prints) {
        const id = String(item?.id || '').trim();
        if (!id) continue;
        const lower = id.toLowerCase();
        const stem = lower.replace(/\.[^.]+$/, '');
        const resolved = photoIdx.get(lower) ?? photoIdx.get(stem) ?? null;
        if (resolved) {
          register(resolved, 'credits_photo', 'Credits');
          photoRefs.push({ ref: id, path: resolved });
        } else {
          photoRefs.push({ ref: id, path: null });
        }
      }
      // Link any credits video render in fileMap to these source photos.
      for (const entry of fileMap.values()) {
        if (/credits-(?:part|table)/i.test(path.basename(entry.path))) {
          links.push({
            derived_path: entry.path,
            derived_rel: entry.rel,
            kind: 'credits_table_photos',
            part: 'Credits',
            table_file: path.relative(projectReal, creditsJsonPath),
            source_refs: photoRefs,
          });
        }
      }
    }
  }

  // 4. Local project media folders (film/music, owner-sent, friends-picks) so new files added there are never invisible.
  for (const relDir of LOCAL_MEDIA_DIRS) {
    const abs = path.join(projectReal, relDir);
    if (!fs.existsSync(abs)) continue;
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.isFile() || !isMediaFile(ent.name)) continue;
      const real = resolveInside(projectReal, path.join(abs, ent.name));
      if (!real) continue;
      const role = relDir === 'film/music' ? 'music' : path.basename(relDir);
      register(real, role, null);
    }
  }

  return {
    project_root: projectReal,
    files: [...fileMap.values()]
      .map((e) => ({ path: e.path, rel: e.rel, roles: [...e.roles].sort(), parts: [...e.parts].sort() }))
      .sort((a, b) => a.rel.localeCompare(b.rel)),
    links,
    missing_on_disk: missingOnDisk,
  };
}

// Automatically ingest project-local referenced files into cut0's store without asking the owner to pick folders,
// and record derived-render -> source links as append-only observations.
export async function ingestReferencedMedia(store, project, projectRoot, {
  ingest = null,
  format = null,
  queueJobs = true,
  limit = Infinity,
} = {}) {
  store.needProject(project);
  const collected = collectReferencedMedia(projectRoot, format);
  const probeActor = extractorActor('probe', 'ffprobe');
  const linkActor = extractorActor('referenced-media', '1');

  // Map currently known paths in project.
  const knownByPath = new Map();
  const knownByStem = new Map();
  for (const r of store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ?').all(project)) {
    knownByPath.set(r.path, r.asset);
    const base = path.basename(r.path).toLowerCase();
    const stem = base.replace(/\.[^.]+$/, '');
    if (!knownByStem.has(base)) knownByStem.set(base, r.asset);
    if (!knownByStem.has(stem)) knownByStem.set(stem, r.asset);
  }

  let alreadyKnown = 0;
  let ingested = 0;
  let failed = 0;
  const newlyIngested = [];

  for (const item of collected.files) {
    if (knownByPath.has(item.path)) {
      alreadyKnown++;
      continue;
    }
    if (ingested >= limit) continue;
    try {
      const sampled = (await contentId(item.path)).id;
      if (store.assetPaths(sampled, project).some((p) => p.path === item.path)) {
        knownByPath.set(item.path, sampled);
        alreadyKnown++;
        continue;
      }
      const { id } = await resolveAsset(store, item.path, sampled, { project });
      const info = await inspect(item.path, 'path', { id });
      const { asset, added } = ingest?.takeIn
        ? await ingest.takeIn(probeActor, project, { id, path: item.path, reference: false, type: info.type, probe: probeOf(info) })
        : store.recordAsset(probeActor, project, { id, path: item.path, reference: false, type: info.type, probe: probeOf(info) });
      knownByPath.set(item.path, asset.id);
      const base = path.basename(item.path).toLowerCase();
      knownByStem.set(base, asset.id);
      knownByStem.set(base.replace(/\.[^.]+$/, ''), asset.id);
      if (added) {
        ingested++;
        newlyIngested.push({ asset: asset.id, type: asset.type, roles: item.roles });
        if (ingest?.queueAsset && queueJobs) {
          ingest.queueAsset(project, asset, null);
        }
      } else {
        alreadyKnown++;
      }
    } catch {
      failed++;
    }
  }

  // Record derived-render -> source links idempotently as append-only observations (never exposing paths to agents).
  const existingLinks = new Set(
    store.db.prepare("SELECT asset, value FROM observations WHERE project = ? AND name = 'media.derived_link'")
      .all(project)
      .map((r) => `${r.asset}\0${r.value}`)
  );
  const toObserve = [];
  for (const link of collected.links) {
    const derivedAsset = knownByPath.get(link.derived_path);
    if (!derivedAsset) continue;
    const sources = link.source_refs.map((sr) => {
      const refLower = String(sr.ref || '').toLowerCase();
      const stem = refLower.replace(/\.[^.]+$/, '');
      const aid = (sr.path && knownByPath.get(sr.path)) || knownByStem.get(refLower) || knownByStem.get(stem) || null;
      return {
        ...(aid ? { asset: aid } : { ref: sr.ref }),
        ...(sr.in_s !== undefined ? { in_s: sr.in_s } : {}),
        ...(sr.out_s !== undefined ? { out_s: sr.out_s } : {}),
      };
    });
    const value = {
      kind: link.kind,
      part: link.part ?? null,
      ...(link.row ? { row: link.row } : {}),
      ...(link.frames ? { frames: link.frames } : {}),
      source_count: sources.length,
      sources: sources.slice(0, 200),
    };
    const key = `${derivedAsset}\0${JSON.stringify(value)}`;
    if (existingLinks.has(key)) continue;
    existingLinks.add(key);
    toObserve.push({
      about: { asset: derivedAsset },
      name: 'media.derived_link',
      value,
      class: 'D',
    });
  }

  let linksRecorded = 0;
  if (toObserve.length) {
    const run = store.startRun(linkActor, project, { params: { kind: 'referenced-media-links' } });
    store.observe(run, toObserve);
    linksRecorded = toObserve.length;
  }

  return {
    project,
    total_referenced: collected.files.length,
    already_known: alreadyKnown,
    ingested,
    failed,
    links_found: collected.links.length,
    links_recorded: linksRecorded,
    missing_on_disk: collected.missing_on_disk.length,
    newly_ingested: newlyIngested,
  };
}
