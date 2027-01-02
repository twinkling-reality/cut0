// The versions of a part as a film's folder holds them, for the commands that go on from one (`cut0 kit try`, `cut0 kit
// next`): the list being worked on, the list of every cut that was sent, every try, any other list named for the part,
// and what cut0 has read of versions that have no list. Each with the ready-made pieces that stand in for its shots.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EDIT_TABLE_COLUMNS, parseEditTableTsv } from '../edit-table-parse.mjs';
import { listKey, nameKey } from '../work-folders/version-file.mjs';
import { lastWhole, listSentFilms, readFilmManifest, readProjectFormat } from '../work-folders/project-format.mjs';
import { reasonOf } from '../says-why.mjs';
import { parseKitRate, partFileName, partSlug } from './init.mjs';
import { parsePiecesTsv } from './render-part.mjs';

export const TRIES = 'tries';
const NO_PART = /^(?:FILM|PIECES|LIKED|REJECTED|INSIDE)\.tsv$/i;
const NEAR_S = 0.06;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const said = (text) => /^#+\s*why\s*[:=]\s*(.+)$/im.exec(String(text ?? '').split(/\r?\n/).filter((l) => l.trim().startsWith('#')).join('\n'))?.[1].trim() ?? null;

// The first line of a list that says why the version is there, and the list without it.
export const reasonIn = said;
export const bare = (text) => String(text ?? '').split(/\r?\n/).filter((l) => !/^\s*#+\s*why\s*[:=]/i.test(l)).join('\n');
export const withReason = (text, why) => (why ? `# why: ${String(why).replace(/\s+/g, ' ').trim()}\n${bare(text)}` : bare(text));
// Two lists that hold the same rows, whatever is said over them.
export const sameRows = (a, b) => { const of = (t) => bare(t).split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim() && !l.trim().startsWith('#')).join('\n'); return of(a) === of(b); };

// needed: false gives null for a film that has no list of its parts, as one that was made outside cut0 and only handed over.
export function kitFilm(rootDir, { store = null, project = null, format = null, needed = true } = {}) {
  const root = path.resolve(rootDir);
  const fmt = format ?? readProjectFormat(root, store, project);
  const manifest = readFilmManifest(root, fmt);
  if (!manifest?.parts.length && !needed) return null;
  if (!manifest?.parts.length) throw new Error(`No FILM.tsv parts found in ${root}. Run "cut0 kit init" first.`);
  const under = fmt.parts_dir ?? 'film/v1';
  const { rate, fps } = parseKitRate(fmt.fps ?? manifest.rate ?? '24000/1001');
  const partsDir = path.join(root, under);
  const sent = listSentFilms(root, fmt);
  return {
    root, fmt, manifest, rate, fps, store, project, partsDir, sent,
    triesDir: path.join(partsDir, TRIES), workDir: path.join(partsDir, TRIES, 'work'),
    previewsDir: path.join(root, fmt.previews_dir ?? 'renders'),
    piecesFile: path.join(root, fmt.pieces_file ?? path.join(under, 'PIECES.tsv')),
    lastSent: lastWhole(sent),
    rel: (file) => path.relative(root, file).split(path.sep).join('/'),
  };
}

export function partNamed(film, name) {
  const of = film.manifest.parts.map((p) => p.name);
  if (typeof name !== 'string' || !name.trim()) throw new Error(`Say which part: --part <name>. The film has ${of.join(', ')}.`);
  const k = listKey(name);
  const hit = film.manifest.parts.find((p) => p.name === name.trim()) ?? film.manifest.parts.find((p) => p.key === k || nameKey(p.name) === nameKey(name));
  if (!hit) throw new Error(`The film has no part "${name}". It has ${of.join(', ')}.`);
  return hit.name;
}

// The list of a part in a folder of lists, or null.
export function listIn(dir, part) {
  if (!fs.existsSync(dir)) return null;
  const k = listKey(part);
  const names = fs.readdirSync(dir).filter((f) => /\.tsv$/i.test(f) && !NO_PART.test(f));
  const hit = names.find((f) => f === partFileName(part)) ?? names.find((f) => listKey(path.parse(f).name) === k);
  return hit ? path.join(dir, hit) : null;
}
const piecesIn = (file) => (fs.existsSync(file) ? parsePiecesTsv(fs.readFileSync(file, 'utf8')) : []);
const ofTable = (pieces, table) => { const k = path.basename(table).toLowerCase(); return pieces.filter((p) => [k, path.parse(k).name].includes(p.table.toLowerCase())); };

// ---------- what cut0 has read ----------

// The versions of a part that cut0 found in this folder: [{ branch, name, line, file, table, shots, fps }], the newest first.
function followed(film, part) {
  if (!film.store || !film.project) return [];
  const newest = new Map();
  for (const r of film.store.db.prepare("SELECT value FROM observations WHERE project = ? AND name = 'work_folder.version' ORDER BY event").all(film.project)) {
    try { const v = JSON.parse(r.value); if (v?.id) newest.set(v.id, v); } catch { /* another cut0 wrote it */ }
  }
  let scene = null;
  try { scene = film.store.sceneFor(film.project, part, 'part')?.id ?? null; } catch { /* no such part in cut0 */ }
  return [...newest.values()].filter((v) => v.branch && (nameKey(v.part) === nameKey(part) || (scene && v.scene === scene))).reverse();
}
const pathOf = (film, asset) => (asset ? film.store.db.prepare('SELECT path FROM asset_paths WHERE asset = ? AND project = ? ORDER BY path').all(asset, film.project).map((r) => r.path).find((p) => fs.existsSync(p)) ?? null : null);
const clipName = (r) => path.parse(path.basename(String(r.file ?? r.media ?? ''))).name.toLowerCase();
// Whether a list shows the shots of a version: the same ranges of the same clips, in order.
function shows(text, shots) {
  const pics = parseEditTableTsv(text).rows.filter((r) => r.kind === 'pic');
  return pics.length === shots.length && pics.every((r, i) => Math.abs((r.src_in ?? 0) - (shots[i].in ?? 0)) < NEAR_S && Math.abs((r.src_out ?? 0) - (shots[i].out ?? 0)) < NEAR_S
    && (!shots[i].media || clipName(r) === clipName({ file: shots[i].media }) || r.media === shots[i].media || clipName(r).startsWith(clipName({ file: shots[i].media }))));
}
const tsvOf = (rows) => `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => String(r[c] ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t'))].join('\n')}\n`;
// A version that has no list, as one: its shots end to end where nothing says their places, and its song.
function listOfShots(film, shots, song = null) {
  let at = 0;
  const placed = shots.every((s) => Array.isArray(s.rec));
  const first = placed ? Math.min(...shots.map((s) => s.rec[0])) : 0;
  const rows = shots.map((s, i) => {
    const long = placed ? s.rec[1] - s.rec[0] : Math.round((s.out - s.in) * film.fps * 100 / (s.speed ?? 100));
    const from = placed ? s.rec[0] - first : at;
    at = from + long;
    const file = pathOf(film, s.asset);
    return { kind: 'pic', row: `V${i + 1}`, media: s.asset ?? '', file: file ? (path.relative(film.root, file).startsWith('..') ? file : film.rel(file)) : s.media ?? '', src_in: s.in, src_out: s.out, rec_in: from, rec_out: from + long, lane: 0, scale: s.scale ?? '', speed: s.speed ?? '', trans_out: s.transition_out?.kind === 'dissolve' && s.transition_out.frames ? `dissolve:${s.transition_out.frames}` : 'cut', role: 'video', note: s.why ?? s.what ?? '' };
  });
  if (song?.asset) {
    const file = pathOf(film, song.asset);
    const from = Math.round((Number(song.film_in) || 0) * film.fps);
    if (file && from < at) rows.push({ kind: 'snd', row: 'A1', media: song.asset, file: path.relative(film.root, file).startsWith('..') ? file : film.rel(file), src_in: Number(song.song_in) || 0, src_out: (Number(song.song_in) || 0) + (at - from) / film.fps, rec_in: from, rec_out: at, lane: -1, role: 'music' });
  }
  return tsvOf(rows);
}

// ---------- every version of a part ----------

// What a list's name says beyond the part it is of: "v2" of ENDING-v2; null where it is of another.
function restOf(stem, part) {
  for (let i = stem.indexOf('-'); i > 0; i = stem.indexOf('-', i + 1)) if (listKey(stem.slice(0, i)) === listKey(part)) return stem.slice(i + 1) || null;
  return null;
}

// Every version of a part to go on from, the one being watched first: { kind, name, names, file, text(), pieces, reason,
// branch }. kind: cut (as it is in a cut that was sent), working, try, list, version.
export function versionsOf(film, part) {
  const out = [];
  const work = listIn(film.partsDir, part);
  const read = (file) => fs.readFileSync(file, 'utf8');
  const add = (x) => { out.push({ branch: null, reason: null, ...x, names: [x.name, ...(x.names ?? [])] }); return x; };
  for (const f of [...film.sent.films].reverse()) {
    const file = listIn(f.full_dir, part);
    if (file) add({ kind: 'cut', name: f.name, file, text: () => read(file), pieces: ofTable(piecesIn(path.join(f.full_dir, 'PIECES.tsv')), file), reason: said(read(file)) ?? f.note.whys?.[part] ?? null });
  }
  if (work) add({ kind: 'working', name: 'working', names: ['now', 'current'], file: work, text: () => read(work), pieces: ofTable(piecesIn(film.piecesFile), work), reason: said(read(work)) });
  for (const t of triesOf(film, part)) add({ kind: 'try', name: t.name, names: [`${part}-${t.name}`, `${part} ${t.name}`], file: t.list, text: () => read(t.list), pieces: ofTable(piecesIn(path.join(film.triesDir, 'PIECES.tsv')), t.list), reason: t.why, try: t });
  // Any other list named for the part, beside the ones being worked on or among the tries.
  const has = new Set(out.map((x) => x.file));
  for (const [dir, pieces] of [[film.partsDir, film.piecesFile], [film.triesDir, path.join(film.triesDir, 'PIECES.tsv')]]) if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, f);
    const name = /\.tsv$/i.test(f) && !NO_PART.test(f) && !has.has(file) ? restOf(path.parse(f).name, part) : null;
    if (name) add({ kind: 'list', name, names: [path.parse(f).name], file, text: () => read(file), pieces: ofTable(piecesIn(pieces), file), reason: said(read(file)) });
  }
  // Those cut0 knows: the same list under the name the page has for it, or a version with no list of its own.
  for (const v of followed(film, part)) {
    const shots = (v.shots ?? []).filter((s) => !s.unusable && Number.isFinite(s.in) && s.out > s.in);
    const names = [v.branch, v.version, `${part} ${v.version}`];
    const own = [v.edit_table_named, v.file].filter((x) => /\.tsv$/i.test(x ?? '')).map((x) => path.resolve(v.folder, x));
    // A list is this version where it is the one cut0 read it from (a file may hold another by now), or holds the same
    // rows as that; else, of those that show its shots, the first cut's.
    const free = out.filter((x) => !x.branch && x.file && fs.existsSync(x.file));
    const its = (x) => { const t = read(x); return [t, bare(t)].some((y) => sha(y) === v.hash); };
    const mine = own.find((x) => fs.existsSync(x) && (x === own[0] && v.edit_table_named ? shows(read(x), shots) : its(x))) ?? free.find((x) => its(x.file))?.file ?? null;
    const like = mine || v.edit_table_named ? [] : free.filter((x) => shows(x.text(), shots));
    const those = mine ? free.filter((x) => x.file === mine || sameRows(x.text(), read(mine))) : [like.findLast((x) => x.kind === 'cut') ?? like[0]].filter(Boolean);
    if (those.length) { for (const x of those) { x.names.push(...names); x.branch = v.branch; x.reason ??= v.line ?? null; } continue; }
    add({ kind: 'version', name: v.version, names, branch: v.branch, file: mine ?? path.resolve(v.folder, v.file), text: mine ? () => read(mine) : () => listOfShots(film, shots), shots_only: !mine, pieces: [], reason: v.line ?? null });
  }
  if (film.store && film.project) {
    let scene = null;
    try { scene = film.store.sceneFor(film.project, part, 'part')?.id ?? null; } catch { /* no such part in cut0 */ }
    for (const b of scene ? film.store.listBranches({ project: film.project }).filter((x) => x.scene === scene && x.ranges?.length && !out.some((o) => o.branch === x.id)) : []) {
      const full = film.store.getBranch(b.id) ?? b;
      const shots = full.ranges.map((r) => ({ asset: r.asset, in: Number(r.in), out: Number(r.out), why: r.note })).filter((s) => s.out > s.in);
      if (shots.length) add({ kind: 'version', name: full.label, names: [b.id], branch: b.id, file: null, text: () => listOfShots(film, shots, full.song), shots_only: true, pieces: [], reason: reasonOf(full) });
    }
  }
  return out;
}

// The tries of a part that are finished, the newest first: { name, why, asked, list, file, movie, after }.
export function triesOf(film, part) {
  if (!fs.existsSync(film.triesDir)) return [];
  return fs.readdirSync(film.triesDir).filter((f) => /\.json$/i.test(f)).flatMap((f) => {
    const file = path.join(film.triesDir, f);
    const doc = json(file);
    const list = path.join(film.triesDir, `${path.parse(f).name}.tsv`);
    if (!doc || nameKey(doc.part) !== nameKey(part) || !fs.existsSync(list)) return [];
    return [{ name: String(doc.version), why: doc.line ?? null, asked: doc.asked ?? null, list, file, movie: doc.preview ? path.resolve(film.root, doc.preview) : null, from: doc.from_list ?? null, at: fs.statSync(file).mtimeMs }];
  }).sort((a, b) => b.at - a.at);
}
export const tryNamed = (film, part, name) => triesOf(film, part).find((t) => nameKey(t.name) === nameKey(name)) ?? null;
export const tryStem = (part, name) => `${partFileName(part).replace(/\.tsv$/i, '')}-${partSlug(name)}`;

// The one that is meant by a name: a cut, a try, a version by its name or by its id in cut0; else the part as the
// newest cut that was sent has it, which is what the person watches.
export function versionNamed(film, part, ref = null) {
  const all = versionsOf(film, part);
  if (!all.length) throw new Error(`${part} has no list yet, in no cut and not in ${film.rel(film.partsDir)}.`);
  if (ref === null) return all.find((x) => x.kind === 'cut' && x.name === film.lastSent?.name) ?? all.find((x) => x.kind === 'working') ?? all[0];
  const want = String(ref).trim();
  const hit = all.find((x) => x.names.includes(want)) ?? all.find((x) => x.names.some((n) => nameKey(n) === nameKey(want)));
  if (hit) return hit;
  const names = [...new Set(all.map((x) => x.name))];
  throw new Error(`${part} has no version "${want}". It has ${names.slice(0, 12).join(', ')}${names.length > 12 ? ` and ${names.length - 12} more` : ''}.`);
}
// What a version is called in a sentence.
export const calledIn = (part, x) => (x.kind === 'cut' ? `${part} as it is in ${x.name}` : x.kind === 'working' ? `${part} as it is being worked on` : `${part}, ${x.name}`);
