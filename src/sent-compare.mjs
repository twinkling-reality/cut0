// Compare a version/film against what the owner last saw (the latest sent film), classify every
// measurement as new | carried | fixed, and enforce the declared-change contract (film.py). Whether a finished file shows
// and sounds as the cut did is kit/as-sent.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { loadFilmTableUses, findRepeats } from './repeat-finder.mjs';
import { readProjectFormat, readFilmManifest, listSentFilms } from './work-folders/project-format.mjs';
import { recordSentFilm, inferProjectRoot, formatClock, partsKept, partsTold } from './sent-films.mjs';
import { Refusal } from './refusal.mjs';
import { CHECKS } from './continuity/same.mjs';
import { round6 } from './records.mjs';
import { listKey } from './work-folders/version-file.mjs';
import { DEFAULT_FPS } from './frame-rate.mjs';
import { changedPlaces, isSaid, mediaOf, samePlayed, saidAs, saidOf } from './changed-places.mjs';

// Compare two lists of measurements/findings (prev = what owner saw, cur = candidate) and label
// every item as `new`, `carried`, or `fixed`.
export function diffMeasurements(prevList = [], curList = []) {
  const sameItem = (a, b) => {
    const ka = a.check ?? a.kind;
    const kb = b.check ?? b.kind;
    if (ka !== kb) return false;
    if (CHECKS[ka]?.same) {
      const na = { ...a, ...(a.detail ?? {}) };
      const nb = { ...b, ...(b.detail ?? {}) };
      try { if (CHECKS[ka].same(na, nb)) return true; } catch { /* fallback below */ }
    }
    const assetA = a.asset ?? a.media ?? a.detail?.asset ?? a.ranges?.[0]?.asset ?? a.occurrences?.[0]?.key ?? null;
    const assetB = b.asset ?? b.media ?? b.detail?.asset ?? b.ranges?.[0]?.asset ?? b.occurrences?.[0]?.key ?? null;
    if (assetA && assetB && assetA !== assetB) return false;
    const atA = Number(a.at_s ?? a.film_at_s ?? a.film_in_s ?? a.overlap?.in_s ?? 0);
    const atB = Number(b.at_s ?? b.film_at_s ?? b.film_in_s ?? b.overlap?.in_s ?? 0);
    return Math.abs(atA - atB) <= 2.0;
  };

  const added = [];
  const carried = [];
  const fixed = [];
  for (const item of curList) {
    if (prevList.some((p) => sameItem(p, item))) carried.push({ ...item, diff: 'carried' });
    else added.push({ ...item, diff: 'new' });
  }
  for (const item of prevList) {
    if (!curList.some((c) => sameItem(item, c))) fixed.push({ ...item, diff: 'fixed' });
  }
  return {
    new: added,
    carried,
    fixed,
    counts: { new: added.length, carried: carried.length, fixed: fixed.length },
  };
}

const rowSig = (r) => `${r.kind}|${r.row}|${mediaOf(r)}`;

// The file a row plays, as its list writes it; of a title also its words, which stand in its note.
const playsOf = (r) => [r.file ? path.posix.normalize(String(r.file)) : '', r.kind === 'title' ? r.note ?? '' : ''].join('\n');
function rowEqual(a, b) {
  if (mediaOf(a) !== mediaOf(b) || (a.file && b.file ? playsOf(a) !== playsOf(b) : a.kind === 'title' && (a.note ?? '') !== (b.note ?? ''))) return false;
  const fields = ['kind', 'row', 'src_in', 'src_out', 'rec_in', 'rec_out', 'lane', 'level_db', 'keys', 'fade_in', 'fade_out', 'speed', 'trans_out', 'framing', 'scale', 'pos_x', 'pos_y', 'crop_l', 'crop_r', 'crop_t', 'crop_b', 'channels'];
  for (const f of fields) {
    const va = a[f] ?? null;
    const vb = b[f] ?? null;
    if (typeof va === 'number' && typeof vb === 'number') {
      if (Math.abs(va - vb) > 1e-3) return false;
    } else if (va !== vb) {
      return false;
    }
  }
  return true;
}

// The loudness on the way, by the frames of the part, as it is where all of it comes so much later.
const keysLater = (keys, by) => (keys ? String(keys).split(';').map((k) => { const m = /^\s*(-?\d+(?:\.\d+)?)\s*:(.*)$/.exec(k); return m ? `${Number(m[1]) + by}:${m[2].trim()}` : k.trim(); }).join(';') : null);
// Whether a row is the same in all but when it comes.
function sameButLater(a, b) {
  const by = (b.rec_in ?? 0) - (a.rec_in ?? 0);
  return rowEqual({ ...a, rec_in: b.rec_in, rec_out: a.rec_out === null ? null : a.rec_out + by, keys: keysLater(a.keys, by) }, { ...b, keys: keysLater(b.keys, 0) });
}

// A name is only what a row is called: with another shot before it a list is often numbered afresh. So a row is compared
// under one name with another that shows the same clip. A title does not say in these places what it shows: it keeps its name.
const underOneName = (same) => (a, b) => same(a, b) || ((mediaOf(b) !== '' || b.kind === 'gap') && same({ ...a, row: b.row }, b));
const sameShot = underOneName(rowEqual);
const sameShotLater = underOneName(sameButLater);
// Which row of the one list is which of the other, [[was, now]], with null for one that is only in the one of them. First
// those that are the same in all, or in all but when they come, under their own name and then under another; then those
// of one name and clip, which have changed; then the shots that are one by the order of the pictures (shots).
function pairsOf(prevRows, curRows, shots = []) {
  const [was, now] = [new Set(prevRows), new Set(curRows)];
  const pairs = [];
  const pair = (same) => {
    for (const b of now) {
      const a = [...was].find((x) => same(x, b));
      if (a) { was.delete(a); now.delete(b); pairs.push([a, b]); }
    }
  };
  const named = (same) => (a, b) => rowSig(a) === rowSig(b) && same(a, b);
  for (const same of [named(rowEqual), named(sameButLater), sameShot, sameShotLater, named(() => true)]) pair(same);
  for (const [a, b] of shots) if (was.has(a) && now.has(b)) { was.delete(a); now.delete(b); pairs.push([a, b]); }
  return [...pairs, ...[...was].map((a) => [a, null]), ...[...now].map((b) => [null, b])];
}

// Where a change lies in the new list, as changed-places.mjs found it: what was said is held against that.
const placesOf = new WeakMap();
// changed: from the first frame to the last, as it can be said; places: each stretch of it, where there are several.
const changedOf = (at) => { const places = saidAs(at); return { changed: [places[0][0], Math.max(...places.map((p) => p[1]))], ...(places.length > 1 ? { places } : {}), says: [...new Set(at.map((p) => p.says).filter(Boolean))] }; };

// Diff two part TSV tables and classify every changed row as new | gone | shorter | longer | adjusted. pieces: the ready-made
// pieces of the two, { was, now }, each [{ file, from, to, note }], null where the old cut did not keep them.
export function diffPartTables(partName, prevText, curText, { startFrame = 0, fps = DEFAULT_FPS, pieces = null } = {}) {
  const prevRows = parseEditTableTsv(prevText ?? '', { part: partName }).rows;
  const curRows = parseEditTableTsv(curText ?? '', { part: partName }).rows;
  const found = changedPlaces(prevRows, curRows, { fps, pieces });
  const left = new Set(found.changes);
  // What was found of a row, or of one that is it under another name: taken once.
  const take = (is) => { const of = [...left].filter(is); for (const c of of) left.delete(c); return of.flatMap((c) => c.places); };
  const tell = (entry, at) => { if (at.length) { placesOf.set(entry, at); Object.assign(entry, changedOf(at)); } return entry; };
  const pairs = pairsOf(prevRows, curRows, found.pairs);

  const fmtRow = (r, extra = {}) => {
    const filmInF = r.rec_in !== null ? startFrame + r.rec_in : null;
    const filmOutF = r.rec_out !== null ? startFrame + r.rec_out : null;
    const filmInS = filmInF !== null ? round6(filmInF / fps) : null;
    const filmOutS = filmOutF !== null ? round6(filmOutF / fps) : null;
    return {
      part: partName,
      kind: r.kind,
      row: r.row,
      media: r.media ?? (r.file ? path.parse(path.basename(r.file)).name : null),
      src_in: r.src_in,
      src_out: r.src_out,
      rec_in: r.rec_in,
      rec_out: r.rec_out,
      film_in_frame: filmInF,
      film_out_frame: filmOutF,
      film_in_s: filmInS,
      film_out_s: filmOutS,
      clock: filmInS !== null ? formatClock(filmInS) : null,
      note: r.note ?? null,
      ...(r.lane ? { lane: r.lane } : {}),
      ...extra,
    };
  };

  const changes = [];
  for (const [a, b] of pairs) {
    const is = (c) => (b && c.now === b) || (a && c.was === a && (!c.now || c.now === b));
    if (!a) changes.push(tell(fmtRow(b, { change: 'new' }), take(is)));
    else if (!b) changes.push(tell(fmtRow(a, { change: 'gone' }), take(is)));
    else if (!sameShot(a, b)) {
      const durA = (a.rec_out ?? 0) - (a.rec_in ?? 0);
      const durB = (b.rec_out ?? 0) - (b.rec_in ?? 0);
      const change = durB < durA ? 'shorter' : durB > durA ? 'longer' : (a.rec_in !== b.rec_in ? 'moved' : 'adjusted');
      changes.push(tell(fmtRow(b, {
        change,
        prev_rec_in: a.rec_in,
        prev_rec_out: a.rec_out,
        prev_src_in: a.src_in,
        prev_src_out: a.src_out,
        delta_frames: durB - durA,
        ...(a.row !== b.row ? { prev_row: a.row } : {}),
        ...(change === 'moved' && sameShotLater(a, b) ? { only_later: b.rec_in - a.rec_in } : {}),
      }), take(is)));
    }
  }
  // A piece that stands in for shots, and what no row of its own was named for.
  for (const c of [...left]) {
    if (!left.has(c)) continue;
    const p = c.piece; const r = c.now ?? c.was;
    const of = take((x) => x === c);
    changes.push(tell(p ? { part: partName, kind: 'piece', row: path.basename(p.file), change: c.now ? 'new' : 'gone', rec_in: p.from, rec_out: p.to, film_in_frame: startFrame + p.from, film_out_frame: startFrame + p.to, clock: formatClock(round6((startFrame + p.from) / fps)), note: p.note } : fmtRow(r, { change: 'adjusted' }), of));
  }
  changes.sort((x, y) => (x.rec_in ?? 0) - (y.rec_in ?? 0) || String(x.row).localeCompare(String(y.row)));
  return changes;
}

// Diff two credits-table photo JSON manifests (e.g. table-prints-v9k.json vs table-prints-v9m.json).
export function diffCreditsPrints(prevPath, curPath) {
  if (!prevPath || !curPath || !fs.existsSync(prevPath) || !fs.existsSync(curPath)) return [];
  let a; let b;
  try {
    a = JSON.parse(fs.readFileSync(prevPath, 'utf8'));
    b = JSON.parse(fs.readFileSync(curPath, 'utf8'));
  } catch { return []; }
  if (!Array.isArray(a) || !Array.isArray(b)) return [];
  const changes = [];
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i] ?? null;
    const y = b[i] ?? null;
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    changes.push({
      part: 'Credits',
      kind: 'credits_photo',
      slot: i,
      change: !x ? 'new' : !y ? 'gone' : 'replaced',
      from_id: x?.id ?? x?.file ?? null,
      to_id: y?.id ?? y?.file ?? null,
      note: y?.note ?? x?.note ?? null,
    });
  }
  return changes;
}

// Auto-select the credits table-prints JSON active at a given sent directory's mtime.
function creditsPrintsAt(creditsWallDir, atMs) {
  if (!creditsWallDir || !fs.existsSync(creditsWallDir)) return null;
  const files = fs.readdirSync(creditsWallDir)
    .filter((f) => /^table-prints-[^/]+\.json$/i.test(f))
    .map((f) => {
      const full = path.join(creditsWallDir, f);
      return { name: f, full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => a.mtime - b.mtime);
  if (!files.length) return null;
  if (!Number.isFinite(atMs)) return files.at(-1).full;
  const before = files.filter((f) => f.mtime <= atMs + 60_000);
  return (before.at(-1) ?? files[0]).full;
}

// The ready-made pieces of each part of a cut, by the key of its list: a movie that stands in for shots of it, which the
// list does not name. null for a cut that was sent before its pieces were kept with it.
function piecesOf(dir) {
  const file = path.join(dir, 'PIECES.tsv');
  if (!fs.existsSync(file)) return null;
  const [head, ...lines] = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).map((l) => l.split('\t').map((c) => c.trim()));
  const at = (name) => (head ?? []).indexOf(name);
  const all = lines.map((c) => ({ part: listKey(path.parse(c[at('table')] ?? '').name), file: c[at('file')] ?? '', from: Number(c[at('from')]), to: Number(c[at('to')]), note: c[at('what')] || null })).filter((p) => p.part && p.file && p.to > p.from);
  return (part) => all.filter((p) => p.part === part);
}

// One change that nobody said, in the form in which it can be said, and what it is.
export const undeclaredLine = (ch) => `${ch.kind === 'credits_photo' ? `${ch.part} ${ch.slot}` : `${(ch.places ?? [ch.changed ?? [ch.rec_in ?? 0, ch.rec_out ?? 0]]).map((p) => `${ch.part}:${p.join('-')}`).join(',')} ${ch.row}`} (${ch.prev_row ? `was ${ch.prev_row}, ` : ''}${ch.says?.length ? ch.says.join(', ') : ch.change}${ch.note ? `: ${ch.note}` : ''})`;

// What of the changes nobody said: each with the places of it that were not, and so with nothing in it that only comes
// later by what was.
function notSaid(all, declared, { startOf, fps }) {
  const photos = declared.some((d) => /^credits_photos?$/.test(d.kind ?? '') || (d.part && listKey(d.part) === 'credits'));
  return all.flatMap((ch) => {
    if (ch.kind === 'credits_photo') return photos ? [] : [ch];
    const said = saidOf(declared, (name) => listKey(name) === listKey(ch.part), startOf(ch.part));
    const at = (placesOf.get(ch) ?? []).filter((p) => !isSaid(p, said, fps));
    if (!at.length) return [];
    const { places, ...rest } = ch;
    const left = { ...rest, ...changedOf(at) };
    placesOf.set(left, at);
    return [left];
  });
}

// Compare two sent films (or working dir vs last sent film), with optional declared-change enforcement
// and --sent / --told recording into cut0's event log.
export function compareSentFilms({
  prevDir,
  curDir,
  prevName = null,
  curName = null,
  manifest = null,
  fps = DEFAULT_FPS,
  prevCreditsPrints = null,
  curCreditsPrints = null,
  creditsWallDir = null,
  declared = null,
  store = null,
  project = null,
  markSent = false,
  told = null,
  env = null,
} = {}) {
  if (!prevDir || !curDir || !fs.existsSync(prevDir) || !fs.existsSync(curDir)) {
    throw new Error('compareSentFilms requires existing prevDir and curDir');
  }
  const effFps = manifest?.fps ?? fps;
  const startByKey = new Map();
  const displayByKey = new Map();
  for (const p of manifest?.parts ?? []) {
    startByKey.set(p.key, p.starts);
    displayByKey.set(p.key, p.name);
    if (p.key === 'credits') {
      startByKey.set('outtakes', p.starts);
      displayByKey.set('outtakes', p.name);
    }
  }

  const listTsv = (d) => fs.readdirSync(d).filter((f) => /\.tsv$/i.test(f) && !/^FILM\.tsv$/i.test(f) && !/^(?:PIECES|LIKED|REJECTED|INSIDE)\.tsv$/i.test(f)).sort();
  const allFiles = [...new Set([...listTsv(prevDir), ...listTsv(curDir)])];

  const shotChanges = [];
  const pieceChanges = [];
  const [wasPieces, nowPieces] = [prevDir, curDir].map(piecesOf);
  for (const fn of allFiles) {
    const p1 = path.join(prevDir, fn);
    const p2 = path.join(curDir, fn);
    const t1 = fs.existsSync(p1) ? fs.readFileSync(p1, 'utf8') : '';
    const t2 = fs.existsSync(p2) ? fs.readFileSync(p2, 'utf8') : '';
    const rawPart = path.parse(fn).name;
    const k = listKey(rawPart);
    const pieces = wasPieces ? { was: wasPieces(k), now: nowPieces?.(k) ?? [] } : null;
    if (t1 === t2 && JSON.stringify(pieces?.was) === JSON.stringify(pieces?.now)) continue;
    const partName = displayByKey.get(k) ?? rawPart;
    const startFrame = startByKey.get(k) ?? 0;
    const found = diffPartTables(partName, t1, t2, { startFrame, fps: effFps, pieces });
    shotChanges.push(...found.filter((c) => c.kind !== 'piece'));
    pieceChanges.push(...found.filter((c) => c.kind === 'piece'));
  }

  // Credits photo table diff (explicit paths or inferred from creditsWallDir timestamps)
  let pPrints = prevCreditsPrints;
  let cPrints = curCreditsPrints;
  if (!pPrints && !cPrints && creditsWallDir) {
    pPrints = creditsPrintsAt(creditsWallDir, fs.statSync(prevDir).mtimeMs);
    cPrints = creditsPrintsAt(creditsWallDir, fs.statSync(curDir).mtimeMs);
  }
  const creditsChanges = pPrints && cPrints && pPrints !== cPrints ? diffCreditsPrints(pPrints, cPrints) : [];

  // Neutral repeat measurements diff (new | carried | fixed)
  const prevUses = loadFilmTableUses({ dir: prevDir, fps: effFps, creditsPrints: pPrints });
  const curUses = loadFilmTableUses({ dir: curDir, fps: effFps, creditsPrints: cPrints });
  const prevRep = findRepeats({ ...prevUses, store, project });
  const curRep = findRepeats({ ...curUses, store, project });
  const repeatDiff = diffMeasurements(
    prevRep.measurements.overlaps.map((x) => ({ kind: 'duplicate_footage', ...x })),
    curRep.measurements.overlaps.map((x) => ({ kind: 'duplicate_footage', ...x })),
  );

  // Declared-change contract check
  const allChanges = [...shotChanges, ...creditsChanges, ...pieceChanges];
  const undeclared = Array.isArray(declared)
    ? notSaid(allChanges, declared, { startOf: (part) => startByKey.get(listKey(part)) ?? 0, fps: effFps })
    : [];
  const declaredOk = !Array.isArray(declared) || undeclared.length === 0;

  let sentRecord = null;
  if (markSent && store && project) {
    if (!declaredOk) {
      throw new Error(`Cannot mark sent: ${undeclared.length} undeclared change(s) outside declared ranges.`);
    }
    if (!told || !String(told).trim()) {
      throw new Error('Cannot mark sent without told text describing what the owner was told.');
    }
    sentRecord = recordSentFilm(store, env, project, {
      name: curName ?? path.basename(curDir),
      parent: prevName ?? path.basename(prevDir),
      current: true,
      told: String(told).trim(),
      tables: listTsv(curDir),
      declared_changes: declared ?? [],
    });
  }

  return {
    prev: prevName ?? path.basename(prevDir),
    cur: curName ?? path.basename(curDir),
    counts: {
      total_changes: allChanges.length,
      shot_changes: shotChanges.length,
      new: shotChanges.filter((c) => c.change === 'new').length,
      gone: shotChanges.filter((c) => c.change === 'gone').length,
      shorter: shotChanges.filter((c) => c.change === 'shorter').length,
      longer: shotChanges.filter((c) => c.change === 'longer').length,
      adjusted: shotChanges.filter((c) => c.change === 'adjusted' || c.change === 'moved').length,
      credits_photo_changes: creditsChanges.length,
      undeclared: undeclared.length,
    },
    shot_changes: shotChanges,
    credits_photo_changes: creditsChanges,
    ...(pieceChanges.length ? { piece_changes: pieceChanges } : {}),
    measurements_diff: {
      repeats: repeatDiff,
    },
    declared_ok: declaredOk,
    undeclared_changes: undeclared,
    ...(sentRecord ? { sent: sentRecord } : {}),
    line: `${curName ?? path.basename(curDir)} vs ${prevName ?? path.basename(prevDir)}: ${shotChanges.length} shot change${shotChanges.length === 1 ? '' : 's'}, ${creditsChanges.length} credits photo change${creditsChanges.length === 1 ? '' : 's'}${Array.isArray(declared) ? (declaredOk ? ' (all declared)' : ` (${undeclared.length} UNDECLARED)`) : ''}.`,
  };
}

// High-level project compare by sent film names (e.g. 'film-v7o' vs 'film-v7p', or 'last' vs 'working').
export function compareProjectSent(store, project, prevRef, curRef, opts = {}) {
  store.needProject(project);
  const root = opts.root ?? inferProjectRoot(store, project);
  if (!root) throw new Refusal({ field: 'project', fix: `no work folder found for project ${project}.` }, 404);
  const fmt = readProjectFormat(root, store, project);
  const manifest = readFilmManifest(root, fmt);
  const sent = listSentFilms(root, fmt);
  const resolveDir = (ref) => {
    if (ref === 'working') return { name: 'working', dir: path.join(root, fmt.parts_dir ?? 'film/v5') };
    if (ref === 'last' || ref === 'last-sent') {
      const hit = sent.films.find((f) => f.name === sent.last_sent) ?? sent.films.at(-1);
      if (!hit) throw new Refusal({ field: 'prev', fix: 'no sent films found for this project.' }, 404);
      return { name: hit.name, dir: hit.full_dir };
    }
    const hit = sent.films.find((f) => f.name === ref || f.name === `film-${ref}`);
    if (!hit) throw new Refusal({ field: 'ref', fix: `unknown sent film ${ref}.` }, 404);
    return { name: hit.name, dir: hit.full_dir };
  };
  const a = resolveDir(prevRef);
  const b = resolveDir(curRef);
  const out = {
    project,
    ...compareSentFilms({
      prevDir: a.dir,
      curDir: b.dir,
      prevName: a.name,
      curName: b.name,
      manifest,
      creditsWallDir: fmt.credits_wall_dir ? path.join(root, fmt.credits_wall_dir) : null,
      prevCreditsPrints: opts.prevCreditsPrints ?? null,
      curCreditsPrints: opts.curCreditsPrints ?? null,
      declared: opts.declared ?? null,
      store,
      project,
      markSent: opts.markSent ?? false,
      told: opts.told ?? null,
      env: opts.env ?? null,
    }),
  };
  if (!partsKept(store, project)) return out;
  const told = partsTold(store, project);
  return JSON.parse(JSON.stringify(out, (k, v) => (['part', 'scene', 'scene_name'].includes(k) ? told(v) : v)));
}
