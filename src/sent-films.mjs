// Sent film ledger & live film manifest state.
//
// Treats the sent ledger (e.g. film/v5/sent/<name>/) as the authoritative record of what the owner
// actually saw: each sent film carries its part tables, phone render indicator, date, parent sent
// film, recorded --told text (kept here since film.py does not save it), and current flag.
//
// Strictly strips all local host file paths from agent reads while preserving them for owner reads.
import fs from 'node:fs';
import path from 'node:path';
import { extractorActor } from './refusal.mjs';
import { SENT_NOTE, filmFolder, readProjectFormat, readStoredProjectFormat, readFilmManifest, listSentFilms } from './work-folders/project-format.mjs';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { round6 } from './records.mjs';
import { listKey } from './work-folders/version-file.mjs';
import { USED_LIST } from './work-folders/edit-names.mjs';
import { readUsed, usedTable } from './work-folders/used-list.mjs';
import { goproTwins, inside } from './media.mjs';
import { formatClock as formatClockBase } from './clock.mjs';
import { ofCut, parseNoteOrigin } from './note-origin.mjs';
import { DEFAULT_FPS, DEFAULT_FPS_RATE } from './frame-rate.mjs';
import { wording } from './whose-words.mjs';

export const SENT_FILM_OBS = 'sent.film';
const PICTURE = /^\.(?:jpe?g|png|heic|heif|tiff?|webp|gif|dng)$/;
const parseJson = (s) => { try { return JSON.parse(s); } catch { return null; } };

export const formatClock = (s) => formatClockBase(s, { hours: true });

// Record one sent film into cut0's append-only, hash-chained event log (class D, zero host paths).
export function recordSentFilm(store, env, project, film) {
  store.needProject(project);
  const actor = env?.type === 'extractor' ? env : extractorActor('sent-films', 'cut0', '1');
  const payload = {
    name: String(film.name),
    date: film.date ?? new Date().toISOString(),
    parent: film.parent ?? null,
    current: film.current === true,
    told: film.told ?? null,
    tables: Array.isArray(film.tables) ? film.tables : [],
    table_count: Number(film.table_count ?? film.tables?.length ?? 0),
    has_phone: Boolean(film.has_phone || film.phone_file || film.phone_rel),
    ...(film.phone_rel ? { phone_rel: film.phone_rel } : {}),
    ...(film.dir ? { dir: film.dir } : {}),
    ...(film.total_frames ? { total_frames: film.total_frames } : {}),
    ...(film.total_duration_s ? { total_duration_s: film.total_duration_s } : {}),
    ...(film.fps ? { fps: film.fps } : {}),
    ...(Array.isArray(film.parts) ? { parts: film.parts } : {}),
    ...(Array.isArray(film.declared_changes) ? { declared_changes: film.declared_changes } : {}),
  };
  const runId = store.startRun(actor, project, { params: { kind: SENT_FILM_OBS, name: payload.name } });
  store.observe(runId, [{
    name: SENT_FILM_OBS,
    value: payload,
    text: `Sent film ${payload.name}${payload.current ? ' (current)' : ''}`,
    class: 'D',
  }]);
  return payload;
}

// The newest cut by its name: the one sent last, or a film made outside cut0 whose list was handed over after it (cut0 kit used). One that is less
// than half as long as the film is a piece to try something in, and not the film. list: the cuts, the oldest first. sent: the one sent last.
const handedOver = (f) => f.tables?.length === 1 && f.tables[0] === USED_LIST;
function newestWhole(list, sent) {
  const named = list.findIndex((f) => f.name === sent); const at = named >= 0 && !handedOver(list[named]) ? named : list.findLastIndex((f) => !handedOver(f));
  const film = Math.max(0, ...(at < 0 ? list : [list[at]]).map((f) => f.total_duration_s ?? 0));
  return list.findLast((f, i) => i > at && handedOver(f) && !f.first_minute && (f.total_duration_s ?? film) >= film / 2)?.name ?? list[at]?.name ?? sent;
}

// Read the sent ledger for a project (merging stored sent.film observations, work_folder.film
// observations with sent=true, and live folder discovery when available). words: also what was said of each.
export function readSentLedger(store, project, { root = null, format = null, reader = { owner: true }, words = true } = {}) {
  store.needProject(project);
  const isOwner = !!reader?.owner;
  const byName = new Map();

  // 1. Existing work_folder.film observations marked sent=true
  for (const r of store.db.prepare("SELECT event, time, value FROM observations WHERE project = ? AND name = 'work_folder.film' ORDER BY event").all(project)) {
    const v = parseJson(r.value);
    if (!v || !v.sent) continue;
    const rawName = v.dir ? path.basename(v.dir) : (v.name ?? v.id);
    if (!rawName) continue;
    byName.set(rawName, {
      name: rawName,
      date: v.made ? new Date(v.made).toISOString() : r.time,
      parent: null,
      current: false,
      told: null,
      tables: Array.isArray(v.parts) ? v.parts.map(([p]) => p) : [],
      table_count: Array.isArray(v.parts) ? v.parts.length : 0,
      has_phone: false,
      dir: v.dir ?? null,
      source: 'work_folder.film',
    });
  }

  // 2. Stored sent.film observations (authoritative --told, parent, current, parts)
  for (const r of store.db.prepare("SELECT event, time, value FROM observations WHERE project = ? AND name = ? ORDER BY event").all(project, SENT_FILM_OBS)) {
    const v = parseJson(r.value);
    if (!v?.name) continue;
    byName.set(v.name, { ...(byName.get(v.name) ?? {}), ...v, source: SENT_FILM_OBS });
  }

  // 3. Live sent directory discovery if root is known
  const effectiveRoot = root ?? inferProjectRoot(store, project);
  let lastSent = null;
  const fmt = effectiveRoot && fs.existsSync(effectiveRoot) ? format ?? readProjectFormat(effectiveRoot, store, project) : null;
  if (fmt) {
    const live = listSentFilms(effectiveRoot, fmt);
    lastSent = live.last_sent;
    for (const f of live.films) {
      const prev = byName.get(f.name) ?? {};
      byName.set(f.name, {
        ...prev,
        name: f.name,
        date: prev.date ?? f.date,
        parent: prev.parent ?? f.parent,
        current: prev.current || f.current,
        told: prev.told ?? f.told ?? null,
        tables: f.tables,
        table_count: f.table_count,
        has_phone: Boolean(f.phone_file) || prev.has_phone,
        phone_rel: f.phone_rel ?? prev.phone_rel ?? null,
        dir: f.dir,
        source: prev.source ?? 'disk',
        // What cut0 kit wrote of it when it sent it, the last time it did.
        ...f.note,
      });
    }
  }

  // Sort chronologically and link missing parent pointers
  const list = [...byName.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name, undefined, { numeric: true })));
  for (let i = 0; i < list.length; i++) {
    if (!list[i].parent && i > 0) list[i].parent = list[i - 1].name;
  }
  const currentName = newestWhole(list, lastSent ?? list.findLast((x) => x.current)?.name ?? null) ?? list.at(-1)?.name ?? null;

  // Attach any relayed/owner precedents that reference a sent film by name
  const precedents = words ? store.listPrecedents({ project, status: 'standing' }) : [];
  const named = new Map(list.map((f) => [f.name, new RegExp(`\\b(?:film-)?${f.name.replace(/^film-/i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')]));
  const verdictsByFilm = new Map();
  for (const p of precedents) {
    if (!isOwner && !reader?.seen?.(project, p.class)) continue;
    const text = p.words?.text ?? p.text ?? '';
    const refText = `${p.source?.note ?? ''} ${text}`;
    const on = parseNoteOrigin(p.origin);
    for (const f of list) {
      if (named.get(f.name).test(refText) || on?.film === f.name || p.origin === ofCut(f.name)) {
        if (!verdictsByFilm.has(f.name)) verdictsByFilm.set(f.name, []);
        verdictsByFilm.get(f.name).push({ id: p.id, kind: p.kind, verified: p.voice === 'owner', ...(on?.film === f.name ? { at: formatClockBase(on.t, { hours: true, floor: true }) } : {}), text: text.slice(0, 200), ...wording(p) });
      }
    }
  }

  const films = list.map((f) => {
    const out = {
      name: f.name,
      date: f.date,
      parent: f.parent,
      current: f.name === currentName,
      told: f.told ?? null,
      table_count: f.table_count,
      has_phone: Boolean(f.has_phone),
      verdicts: verdictsByFilm.get(f.name) ?? [],
      ...(f.total_frames ? { total_frames: f.total_frames } : {}),
      ...(f.total_duration_s ? { total_duration_s: f.total_duration_s } : {}),
      ...(f.first_minute ? { first_minute: true } : {}),
    };
    if (isOwner) {
      if (f.dir) out.dir = f.dir;
      if (f.phone_rel) out.phone_rel = f.phone_rel;
      if (f.tables?.length) out.tables = f.tables;
      if (f.parts?.length) out.parts = f.parts;
      if (f.replies?.length) out.replies = f.replies;
      if (f.whys) out.whys = f.whys;
      if (f.set_ups) out.set_ups = f.set_ups;
      if (effectiveRoot) {
        const media = resolveSentFilmMediaInRoot(effectiveRoot, f, fmt ?? readProjectFormat(effectiveRoot, store, project));
        if (media) {
          out.phone_size_bytes = media.size_bytes;
          out.media_kind = media.kind;
          out.video_url = `/api/board/sent-films/video?project=${encodeURIComponent(project)}&name=${encodeURIComponent(f.name)}`;
        }
      }
    }
    return out;
  });

  return {
    project,
    count: films.length,
    current: currentName,
    films,
  };
}

// What agents replied to the owner's comments with the cuts they sent, by the comment's id, the oldest cut first:
// { cut, date, text, at_s }. A cut is a file beside the log, so what is made of this says when it was by its date.
export function repliesByNote(store, project) {
  const out = new Map();
  const root = inferProjectRoot(store, project);
  if (!root) return out;
  for (const f of listSentFilms(root, readProjectFormat(root, store, project)).films) {
    for (const { note, text, at_s } of f.note.replies ?? []) out.set(note, [...(out.get(note) ?? []), { cut: f.name, date: f.date, text, at_s }]);
  }
  return out;
}

// The folder that was said to be the film's; null where nobody said it.
export function saidRoot(store, project) {
  try {
    const pr = store.db.prepare("SELECT json_extract(value, '$.root') AS root FROM observations WHERE project = ? AND name = 'project.root' ORDER BY event DESC LIMIT 1").get(project);
    if (pr?.root && fs.existsSync(pr.root)) return pr.root;
  } catch { /* ignore */ }
  try {
    const stored = readStoredProjectFormat(store, project);
    if (stored?.project_root && fs.existsSync(stored.project_root)) return stored.project_root;
  } catch { /* ignore */ }
  return null;
}

// Infer the project's work-folder root from work_folder.film observations or registered folders. It is the folder the film is
// made in, which may lie inside the one that is followed (filmFolder).
export function inferProjectRoot(store, project) {
  if (!store?.db || !project) return null;
  const said = saidRoot(store, project);
  if (said) return said;
  try {
    const wf = store.db.prepare("SELECT json_extract(value, '$.folder') AS folder FROM observations WHERE project = ? AND name IN ('work_folder.film', 'work_folder.version') AND json_extract(value, '$.folder') IS NOT NULL ORDER BY event DESC LIMIT 1").get(project);
    if (wf?.folder && fs.existsSync(wf.folder)) return filmFolder(store, project, wf.folder);
  } catch { /* ignore */ }
  try {
    for (const f of store.folders(project)) {
      let cur = f.path;
      for (let i = 0; i < 4 && cur && cur !== path.dirname(cur); i++) {
        if (fs.existsSync(path.join(cur, 'film/v5/FILM.tsv')) || fs.existsSync(path.join(cur, 'cut0.project.json'))) return cur;
        cur = path.dirname(cur);
      }
    }
  } catch { /* ignore */ }
  try {
    const samplePaths = store.db.prepare("SELECT path FROM asset_paths WHERE project = ? AND path LIKE '/%' LIMIT 25").all(project);
    const tried = new Set();
    for (const r of samplePaths) {
      let cur = path.dirname(r.path);
      for (let i = 0; i < 5 && cur && cur !== path.dirname(cur); i++) {
        if (tried.has(cur)) break;
        tried.add(cur);
        if (fs.existsSync(path.join(cur, 'film/v5/FILM.tsv')) || fs.existsSync(path.join(cur, 'cut0.project.json'))) return cur;
        cur = path.dirname(cur);
      }
    }
  } catch { /* ignore */ }
  return null;
}

// clean: the copy without the running clock first, for a page that has a clock of its own.
export function resolveSentFilmMediaInRoot(root, film, fmt, { clean = false } = {}) {
  if (!root || !film?.name) return null;
  const preDir = path.join(root, fmt?.previews_dir || 'film/renders');
  const candidates = [
    film.phone_rel ? { path: path.resolve(root, film.phone_rel), kind: 'phone' } : null,
    { path: path.join(preDir, `${film.name}-phone.mp4`), kind: 'phone' },
    { path: path.join(preDir, `${film.name}-play.mp4`), kind: 'play' },
    { path: path.join(preDir, `${film.name}.mp4`), kind: 'play' },
    film.dir ? { path: path.join(film.dir, `${film.name}-phone.mp4`), kind: 'phone' } : null,
    film.dir ? { path: path.join(film.dir, `${film.name}.mp4`), kind: 'play' } : null,
  ].filter(Boolean);
  for (const c of clean ? [...candidates].sort((a, b) => (a.kind === 'phone') - (b.kind === 'phone')) : candidates) {
    try {
      if (!inside(c.path, [root])) continue;
      const st = fs.statSync(c.path);
      if (st.isFile() && st.size > 0) {
        return { path: c.path, size_bytes: st.size, filename: path.basename(c.path), kind: c.kind };
      }
    } catch { /* ignore */ }
  }
  return null;
}

// Resolve a playable MP4 for a sent film on disk (owner-only, confined to project root).
export function resolveSentFilmMedia(store, project, name, options) {
  store.needProject(project);
  const root = inferProjectRoot(store, project);
  if (!root || !fs.existsSync(root)) return null;
  const fmt = readProjectFormat(root, store, project);
  const ledger = readSentLedger(store, project, { root, format: fmt, reader: { owner: true }, words: false });
  const targetName = name || ledger.current;
  const film = ledger.films.find((f) => f.name === targetName) ?? null;
  if (!film) return null;
  return resolveSentFilmMediaInRoot(root, film, fmt, options);
}

// The newest cut that was sent, where it came without any list of its shots and later than `since` (a time as the log writes
// them): { name, at }, else null. What it plays is not known, so that what an older one plays is not taken for it.
export function sentWithoutList(store, project, since, reader) {
  let films = [];
  try { films = readSentLedger(store, project, { reader, words: false }).films; } catch { return null; }
  const last = films.filter((f) => !f.first_minute).at(-1);
  return last && last.table_count === 0 && (!since || last.date > since) ? { name: last.name, at: last.date } : null;
}

// List saved owner watch pins (notes, keeps, rejections, rules) pinned to a sent film or sequence.
export function sentFilmWatchPins(store, project, sequenceKey) {
  const keys = new Set([sequenceKey, `sent:${sequenceKey}`].filter(Boolean));
  const out = [];
  const rows = store.db.prepare("SELECT id, time, author, status, data FROM precedents WHERE project = ? AND author = 'owner' AND status != 'reversed' ORDER BY event").all(project);
  for (const row of rows) {
    const data = parseJson(row.data);
    if (!data) continue;
    const seq = data.sequence ?? null;
    const t = data.t ?? null;
    const origin = typeof data.origin === 'string' ? data.origin : '';
    let atS = Number.isFinite(Number(t)) ? Number(t) : null;
    if (atS === null && origin.startsWith('watch:')) {
      const m = /^watch:([^:]+):([\d.]+)/.exec(origin);
      if (m && keys.has(m[1])) atS = Number(m[2]);
    }
    const matchesSeq = (seq && keys.has(seq)) || (origin.startsWith('watch:') && [...keys].some((k) => origin.startsWith(`watch:${k}:`)));
    if (!matchesSeq || atS === null) continue;
    out.push({
      id: row.id,
      kind: data.kind || 'note',
      t: round6(atS),
      clock: formatClockBase(atS, { hours: true, floor: true }),
      text: data.words?.text ?? data.text ?? '',
      ...wording(data),
      resolution: data.resolution ?? null,
      time: row.time ?? null,
    });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

// Build shot-level timeline for a sent film (from its frozen sent/<name>/ TSV tables + FILM.tsv)
// and optionally resolve the exact shot/clip/source range at timestamp `t` (seconds).
// The shot that plays at a time. On a cut it is the one that begins there, not the one that ends. The very end is
// still the last shot; credits that run on past it, or a gap, are no shot.
export function shotAt(shots, t) {
  return shots.find((s) => t >= s.film_in_s - 1e-4 && t < s.film_out_s - 1e-4)
    ?? (shots.length && t >= shots.at(-1).film_in_s && t <= shots.at(-1).film_out_s + 0.1 ? shots.at(-1) : null);
}

// The clip of a row: by its whole path, else by its file name where one clip alone has it, else, for a copy
// made to cut with (00012.mov of 00012.mts), by the name without its ending, and for a GoPro's by the name its other
// file has. Two cameras both write IMG_0001, and the wrong one of them is worse than none.
export function clipOfRow(store, project, root) {
  const assetByPath = new Map();
  const assetsByName = new Map();
  const stem = (name) => { const { name: n, ext } = path.parse(path.basename(name).toLowerCase()); return `${PICTURE.test(ext) ? 'picture' : 'movie'}:${n}`; };
  for (const row of store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ?').all(project)) {
    assetByPath.set(row.path.toLowerCase(), row.asset);
    for (const k of [path.basename(row.path).toLowerCase(), stem(row.path)]) assetsByName.set(k, (assetsByName.get(k) ?? new Set()).add(row.asset));
  }
  const oneNamed = (name) => {
    const s = assetsByName.get(path.basename(name).toLowerCase()) ?? assetsByName.get(stem(name));
    if (s) return s.size === 1 ? [...s][0] : null;
    const twins = new Set(goproTwins(path.parse(path.basename(name).toLowerCase()).name).flatMap((n) => [...assetsByName.get(`movie:${n}`) ?? []]));
    return twins.size === 1 ? [...twins][0] : null;
  };
  return (file, media) => (file && (assetByPath.get((root ? path.resolve(root, file) : file).toLowerCase()) ?? oneNamed(file)))
    || (media && oneNamed(media)) || null;
}

// The names of the parts of a cut as whoever reads now may have them (scenes.mjs namedBy). They stand in its lists, and are
// those of the parts of the film: one whose name the person keeps to themselves is told by its id, by which it is found too.
export function partsTold(store, project) {
  if (!partsKept(store, project)) return (name) => name;
  // Of two of one name a part of the film goes before one that was ended, and an open one before one that is kept.
  const of = new Map(store.sceneRows(project).map((r) => [(r.status === 'live' ? 2 : 0) + (r.class === 'D' ? 1 : 0), r]).sort((a, b) => a[0] - b[0]).map(([, r]) => [listKey(r.name), r]));
  return (name) => { const r = of.get(listKey(name)); return r && r.class !== 'D' ? r.id : name; };
}

// Those parts for whoever reads now, as one text, empty where there is none: what is kept of a cut is kept apart by this, so it is
// read again as soon as one more is kept back.
export const partsKept = (store, project) => (store.seesPrivateNames(project) ? '' : store.sceneRows(project).filter((r) => r.class !== 'D').map((r) => `${r.id} ${r.status} ${r.name}`).join('\n'));

// The rows of a part of a cut ({ name, list } of a cut read with `lists`), in frames of the film. The list of the pieces that a film made
// outside cut0 plays is read as one of cut0's own, however its columns are called (cut0 kit used).
export function rowsOfPart(part, { rate = null } = {}) {
  if (!part.list || !fs.existsSync(part.list)) return [];
  const text = fs.readFileSync(part.list, 'utf8'); const used = madeOutside(part) ? readUsed(text, { rate }) : null;
  return parseEditTableTsv(used ? usedTable({ ...used, rate: rate ?? used.rate }).text : text, { part: part.name }).rows;
}
// Whether a part is such a film, of which its list says only what it plays and when: not how loud, nor what is faded.
export const madeOutside = (part) => !!part.list && path.basename(part.list) === USED_LIST;

// What is the same for every cut of a film: its folder, how that is laid out, the list of its parts, the cuts that were sent, which clip a row
// plays, and how its parts are told. Whoever reads several cuts reads this once.
export function sentFilm(store, project, { root: folder = null, format = null } = {}) {
  store.needProject(project);
  const root = folder ?? inferProjectRoot(store, project);
  const fmt = format ?? (root && fs.existsSync(root) ? readProjectFormat(root, store, project) : null);
  const manifest = root && fmt ? readFilmManifest(root, fmt) : liveManifest(store, project);
  return { root, fmt, manifest, ledger: readSentLedger(store, project, { root, format: fmt, reader: { owner: true }, words: false }), assetOf: clipOfRow(store, project, root), told: partsTold(store, project) };
}

// working: the lists as they stand now, before they are sent. root: the film's folder, where the caller knows it.
// lists: also the file of each part's list, voices, where the sound of a clip is laid beside the pictures, and clip_of, which tells the clip of a row, for who reads more in it (film-story.mjs); never for an answer.
// of: what is the same for every cut of the film (sentFilm), from whoever reads several of them.
export function readSentFilmTimeline(store, project, { name = null, t = null, working = false, root: folder = null, lists = false, format = null, over = false, of = sentFilm(store, project, { root: folder, format }) } = {}) {
  const { root, fmt, manifest, ledger, assetOf, told } = of;
  const targetName = name || ledger.current;
  const film = working ? null : ledger.films.find((f) => f.name === targetName) ?? null;
  const fps = manifest?.fps || fmt?.fps || DEFAULT_FPS; const rate = manifest?.rate ?? fmt?.fps_rate ?? DEFAULT_FPS_RATE;

  const shots = []; const voices = [];
  const partsOut = [];
  // The film's own lists, as they were sent: its folder is written from the film's root.
  const ownDir = film?.dir ? (root ? path.resolve(root, film.dir) : film.dir) : null;
  // Where they are gone it has none: those worked on now are another cut's.
  const tableDir = ownDir ?? (root && fmt ? path.join(root, fmt.parts_dir || 'film/v5') : null);

  if (tableDir && fs.existsSync(tableDir)) {
    const files = fs.readdirSync(tableDir).filter((f) => /\.tsv$/i.test(f) && !/^(FILM|PIECES|LIKED|REJECTED|INSIDE)\b/i.test(f)).sort();
    // Of a cut made outside cut0 only its pieces are known (cut0 kit used): it is one part, the whole film.
    const outside = tableDir === ownDir && files.length === 1 && files[0] === USED_LIST;
    const byKey = new Map(files.map((f) => [listKey(f.replace(/\.tsv$/i, '')), path.join(tableDir, f)]));
    const fileOf = (p) => { const k = listKey(p.name); return byKey.get(k) ?? (k === 'credits' ? byKey.get('outtakes') : null) ?? null; };
    // Its parts, their order and where each starts: as they were when it was sent, where that is known. The list
    // of parts on disk is the newest cut's, which may have others by now.
    const known = (film?.parts ?? []).filter((p) => Number.isFinite(p.frames));
    // A part cut from a list now, of which this cut has none among its own, was not in it.
    const later = (p) => tableDir === ownDir && p.table_file && !fileOf(p);
    const orderedParts = outside
      ? [{ name: 'The whole film', file: path.join(tableDir, USED_LIST), starts: 0, frames: film.total_duration_s ? Math.round(film.total_duration_s * fps) : null }]
      : known.length
      ? known.map((p) => ({ name: p.name, file: fileOf(p), starts: p.starts ?? null, frames: p.frames }))
      : manifest?.parts?.length
        ? manifest.parts.filter((p) => !later(p)).map((p) => ({ name: p.name, file: fileOf(p) ?? p.table_file ?? null, starts: p.starts, frames: p.frames }))
        : files.map((f) => ({ name: f.replace(/\.tsv$/i, ''), file: path.join(tableDir, f), starts: null, frames: null }));
    // Where that is not known, the lengths on disk stand for a cut as long as the newest. Else a part is as long as
    // its own table, and as much longer as it is now (credits run on past the last shot listed).
    if (film && !outside && !known.length && !(film.total_frames && film.total_frames === manifest?.total_frames)) {
      const longest = (file) => (file && fs.existsSync(file) ? parseEditTableTsv(fs.readFileSync(file, 'utf8')).rows.reduce((n, r) => (Number.isFinite(r.rec_out) && ['pic', 'title', 'gap'].includes(r.kind) && !r.lane ? Math.max(n, r.rec_out) : n), 0) : 0);
      const now = new Map((manifest?.parts ?? []).map((p) => [listKey(p.name), p]));
      for (const p of orderedParts) {
        p.starts = null;
        if (!p.file || !fs.existsSync(p.file)) continue;
        const n = now.get(listKey(p.name));
        const listed = longest(n?.table_file);
        const own = longest(p.file);
        p.frames = own ? own + (listed ? Math.max(0, (n.frames ?? 0) - listed) : 0) : null;
      }
    }

    let cursorFrames = 0;
    for (const part of orderedParts) {
      const partStartFrames = Number.isFinite(part.starts) ? part.starts : cursorFrames;
      let maxRecOut = 0;
      if (part.file && fs.existsSync(part.file)) {
        for (const r of rowsOfPart({ name: part.name, list: part.file }, { rate })) {
          if (lists && r.kind === 'snd' && r.role !== 'music' && r.rec_out > r.rec_in && Number.isFinite(r.src_in) && r.level_db !== 'mute' && !(r.level_db <= -90)) { const asset = assetOf(r.file || '', r.media || ''); if (asset) voices.push({ asset, in_s: r.src_in, at_s: round6((partStartFrames + r.rec_in) / fps), end_s: round6((partStartFrames + r.rec_out) / fps) }); }
          if (r.kind !== 'pic' && r.kind !== 'title' && r.kind !== 'gap') continue;
          if (r.lane && r.lane !== 0 && !(over && r.kind === 'pic')) continue;
          if (!Number.isFinite(r.rec_in) || !Number.isFinite(r.rec_out) || r.rec_out <= r.rec_in) continue;
          if (r.rec_out > maxRecOut) maxRecOut = r.rec_out;
          const filmInFrames = partStartFrames + r.rec_in;
          const filmOutFrames = partStartFrames + r.rec_out;
          const filmInS = round6(filmInFrames / fps);
          const filmOutS = round6(filmOutFrames / fps);
          const fileStr = r.file || '';
          const mediaStr = r.media || '';
          const assetId = assetOf(fileStr, mediaStr);
          shots.push({
            index: shots.length + 1,
            part: part.name,
            row: r.row || String(shots.length + 1),
            kind: r.kind,
            media: mediaStr || path.basename(fileStr) || r.kind,
            file: fileStr || null,
            asset: assetId,
            src_in_s: Number.isFinite(r.src_in) ? round6(r.src_in) : null,
            src_out_s: Number.isFinite(r.src_out) ? round6(r.src_out) : null,
            rec_in: r.rec_in,
            rec_out: r.rec_out,
            film_in_s: filmInS,
            film_out_s: filmOutS,
            duration_s: round6(filmOutS - filmInS),
            clock: formatClock(filmInS),
            note: r.note || '',
            ...(r.speed > 0 && r.speed !== 100 ? { speed: r.speed } : {}),
          });
        }
      }
      const frames = Number.isFinite(part.frames) && part.frames > 0 ? part.frames : maxRecOut;
      partsOut.push({
        name: part.name,
        start_s: round6(partStartFrames / fps),
        end_s: round6((partStartFrames + frames) / fps),
        frames,
        ...(lists ? { list: part.file } : {}),
      });
      cursorFrames = partStartFrames + frames;
    }
  }

  shots.sort((a, b) => a.film_in_s - b.film_in_s || a.index - b.index).forEach((s, i) => { s.index = i + 1; });
  for (const s of shots) s.part = told(s.part);
  for (const p of partsOut) p.name = told(p.name);
  const totalDurationS = partsOut.length
    ? partsOut.at(-1).end_s
    : (film?.total_duration_s ?? manifest?.total_duration_s ?? 0);

  let at = null;
  if (t !== null && t !== undefined && t !== '') {
    const ts = Number(t);
    if (Number.isFinite(ts) && ts >= 0) {
      const hit = shotAt(shots, ts);
      if (hit) {
        const offset = Math.max(0, ts - hit.film_in_s);
        const srcAt = hit.src_in_s !== null
          ? round6(Math.min(hit.src_out_s ?? Infinity, hit.src_in_s + (offset * (hit.speed ?? 100)) / 100))
          : null;
        at = { ...hit, t_s: round6(ts), source_at_s: srcAt };
      }
    }
  }

  const media = root && film && fmt ? resolveSentFilmMediaInRoot(root, film, fmt) : null;
  return {
    project,
    name: targetName,
    sent: Boolean(film),
    date: film?.date ?? null,
    fps: round6(fps),
    duration_s: round6(totalDurationS),
    told: film?.told ?? null,
    // Whether it is the first minute alone, of a film that goes on (first-minute.mjs).
    ...(film?.first_minute ? { first_minute: true } : {}),
    video_url: media ? `/api/board/sent-films/video?project=${encodeURIComponent(project)}&name=${encodeURIComponent(targetName)}` : null,
    phone_size_bytes: media?.size_bytes ?? null,
    parts: partsOut,
    ...(lists ? { rate, clip_of: assetOf, voices, dir: ownDir } : {}),
    shots,
    pins: targetName ? sentFilmWatchPins(store, project, targetName) : [],
    ...(at ? { at } : {}),
  };
}

// Read live manifest state (e.g. FILM.tsv: 6 parts, exact frames & duration) for story & song-maps.
export function readLiveManifest(store, project, how) {
  const m = liveManifest(store, project, how);
  const told = partsTold(store, project);
  return m?.parts ? { ...m, parts: m.parts.map((p) => ({ ...p, name: told(p.name) })) } : m;
}
function liveManifest(store, project, { followed = null, root = null } = {}) {
  const fromFollowed = followed?.manifest?.(project) ?? null;
  if (fromFollowed) return fromFollowed;
  const effRoot = root ?? inferProjectRoot(store, project);
  if (effRoot) {
    const fmt = readProjectFormat(effRoot, store, project);
    const m = readFilmManifest(effRoot, fmt);
    if (m) return { root: effRoot, format: fmt, ...m };
  }
  // Fallback to current stored sent.film parts if no live folder is mounted
  const row = store.db.prepare("SELECT value FROM observations WHERE project = ? AND name = ? AND json_extract(value, '$.current') = 1 ORDER BY event DESC LIMIT 1").get(project, SENT_FILM_OBS);
  const v = row ? parseJson(row.value) : null;
  if (v?.parts?.length) {
    return {
      root: null,
      format: null,
      path: null,
      fps: v.fps ?? DEFAULT_FPS,
      rate: '24000/1001',
      total_frames: v.total_frames ?? v.parts.reduce((s, p) => s + (p.frames || 0), 0),
      total_duration_s: v.total_duration_s ?? round6(v.parts.reduce((s, p) => s + (p.duration_s || 0), 0)),
      part_count: v.parts.length,
      parts: v.parts.map((p, idx) => ({ index: idx, key: listKey(p.name), ...p })),
    };
  }
  return null;
}

// Where the newest cut sent of each film stands, as a mark that moves when another is sent: by the file that names it,
// written last (cut0 kit and a film's own tools), and by cut0's own records. For the live line (stream.mjs), so that a
// page that is open plays it as it comes.
const LOOKED_MS = 15000;
const lastFiles = new WeakMap();
function lastSentFile(store, project, of) {
  if (!lastFiles.has(store)) lastFiles.set(store, new Map());
  const files = lastFiles.get(store);
  const had = files.get(project);
  // A film that has a folder only since then is looked at anew, by whoever knows the folder.
  if (had && Date.now() - had.at < LOOKED_MS && (of === undefined || of === had.root)) return had;
  let file = null; let dir = null; let root = null;
  try {
    root = of ?? inferProjectRoot(store, project);
    const { last_sent_file: last, sent_dir: sent } = (root && readProjectFormat(root, store, project)) || {};
    file = last ? path.resolve(root, last) : null; dir = sent ? path.resolve(root, sent) : null;
  } catch { /* it has none */ }
  files.set(project, { at: Date.now(), file, dir, root });
  return { file, dir };
}
const changedAt = (file) => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
// When a list of a film made outside cut0 was last handed over (cut0 kit used), as nobody sent that film from here and it is as new as one that was; or
// what is written beside a cut, as what it replies to them can come later.
function handedAt(dir) {
  try { return Math.max(0, ...fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => [USED_LIST, SENT_NOTE].map((f) => changedAt(path.join(dir, e.name, f))))); } catch (e) { if (e.code === 'ENOENT') return 0; throw e; }
}
// Of one film, the part of it the log does not have: for what is kept by the state of the log and has replies in it. root: its folder, where it is known.
export const sentMark = (store, project, root) => { const { file, dir } = lastSentFile(store, project, root); return Math.max(file ? changedAt(file) : 0, dir ? handedAt(dir) : 0); };
export function createSentMarks(store) {
  const recorded = store.db.prepare('SELECT MAX(event) AS at FROM observations WHERE project = ? AND name = ?');
  return () => Object.fromEntries(store.db.prepare('SELECT id FROM projects ORDER BY id').all().flatMap(({ id }) => {
    const mark = [recorded.get(id, SENT_FILM_OBS)?.at ?? 0, sentMark(store, id)];
    return mark.some(Boolean) ? [[id, mark.join('-')]] : [];
  }));
}
