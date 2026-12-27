// The lists of a film that `cut0 kit lay` writes and goes on from. The list is the one truth: what was said of each shot
// stands at the end of it as remarks, which no reader of lists takes for a row, so it goes with every copy of the list
// (a cut that was sent, a try) and comes back with it.
//
//   # said song Old Street, 90 s, big at 52 s
//   # said V5 [3f2a9c]: MVI_0431, "My father" ... "in the morning" | what she says of him
//
// In [ ] is a mark of the row as it was laid: where it is another by now somebody changed the row by hand, and the row counts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { parseRate } from '../frame-rate.mjs';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { markAt, marksOf } from '../loudness-marks.mjs';
import { initFilmKit, partFileName, partSlug } from './init.mjs';
import { HEADER, rowLine } from './lay-rows.mjs';
import { piecesFor, writePieces } from './try.mjs';
import { kitFilm, listIn, sameRows, tryStem, versionsOf } from './versions.mjs';

const OF_SOUND = ['keys', 'fade_in', 'fade_out'];
const OF_ROW = ['media', 'src_in', 'src_out', 'level_db', 'framing', 'scale', 'pos_x', 'pos_y', 'crop_l', 'crop_r', 'crop_t', 'crop_b', 'speed', 'trans_out', 'note'];
const plain = (v) => { const t = String(v ?? '').trim(); return t !== '' && Number.isFinite(Number(t)) ? String(Number(t)) : t; };
export const markOf = (row) => crypto.createHash('sha256').update([...OF_ROW, ...(row.kind === 'snd' ? OF_SOUND : [])].map((k) => (k === 'media' ? row.media || row.file || '' : k === 'speed' ? String(row.speed || 100) : k === 'trans_out' ? row[k] || 'cut'
  : OF_SOUND.includes(k) ? plain(row[k] || '') : plain(row[k]))).join('\t')).digest('hex').slice(0, 6);
// Whether two lists show and sound the same, whoever wrote them: the order of their rows, how a number is written, an id beside a file and marks of a level
// that say what is so without them are nobody's change.
// The course of its loudness is what is heard of it, from its first picture to its last.
const courseOf = (r) => {
  const all = marksOf(r.keys); if (!all.length || !(r.rec_out > r.rec_in)) return String(r.keys ?? ''); const db = (x) => Math.round(x * 10) / 10; const at = [[r.rec_in, db(markAt(all, r.rec_in))], ...all.filter(([f]) => f > r.rec_in && f < r.rec_out).map(([f, x]) => [f, db(x)]), [r.rec_out, db(all.find(([f]) => f === r.rec_out)?.[1] ?? markAt(all, r.rec_out))]];
  const k = at.filter(([, x], i) => i === 0 || i === at.length - 1 || x !== at[i - 1][1] || x !== at[i + 1][1]); return k.every(([, x]) => x === 0) ? '' : k.map((x) => x.join(':')).join(';');
};
export function sameList(a, b) {
  const of = (text) => { const { rows, parse_errors: bad } = parseEditTableTsv(text); if (bad.length) return null; return rows.map((r) => Object.entries({ ...r, media: r.file ? '' : r.media, keys: courseOf(r), speed: r.speed || 100, trans_out: r.trans_out || 'cut', line_no: '' }).map(([k, v]) => `${k}=${plain(v)}`).sort().join('\t')).sort().join('\n'); };
  const [x, y] = [of(a), of(b)]; return x !== null && x === y;
}
const SAID = /^#\s*said\s+(?:(song|film)\b|(\S+)\s+\[([0-9a-f]*)\]:)\s*(.*)$/i;
const onOne = (t) => String(t).replace(/\s+/g, ' ').trim();

// What a change cannot go on from: a line that is no row, a row without its place, and a picture over another. It would be left out, or put behind.
function badIn(rows, errors) {
  const bad = errors.filter((e) => /^line/.test(e)); let last = null; const noPlace = (r) => !Number.isFinite(r.rec_in) || !Number.isFinite(r.rec_out) || (r.kind === 'pic' && !(r.src_out > r.src_in));
  for (const r of rows.filter(noPlace)) bad.push(`${r.row} does not say which seconds of its clip are seen from which frame to which`);
  for (const r of rows.filter((x) => x.kind !== 'snd' && !noPlace(x)).sort((x, y) => x.rec_in - y.rec_in)) { if (last && r.rec_in < last.rec_out) bad.push(`${r.row} begins while ${last.row} is still seen`); last = r; }
  return bad;
}
// A list as it stands: { rows, heads: [{ at, text }], said: Map(row -> { text, mark }), bad: [text] }. at: the row a song begins with.
export function readList(text) {
  const { rows, parse_errors: errors } = parseEditTableTsv(text); const said = new Map(); const heads = [];
  for (const l of String(text).split(/\r?\n/)) {
    const m = SAID.exec(l.trim()); if (!m) continue;
    if (m[1]) { const at = /^\s*(?:@(\S+)\s+)?(.*)$/.exec(m[4]); heads.push({ kind: m[1].toLowerCase(), at: at[1] ?? null, text: at[2] }); } else said.set(m[2], { mark: m[3], text: m[4] });
  }
  return { rows, heads, said, bad: badIn(rows, errors) };
}
// The remarks in a list that somebody else wrote there. Why a version is as it is (versions.mjs) is no longer true of one with other rows.
export const othersIn = (text, same) => String(text ?? '').split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => /^\s*#/.test(l) && !SAID.test(l.trim()) && (same || !/^\s*#+\s*why\s*[:=]/i.test(l)));
// heads: [{ kind, at, text }], text without the word song. said: Map(row id -> the line). others: remarks as they stand.
export function listText(rows, { heads = [], said = new Map(), others = [] } = {}) {
  const by = new Map(rows.map((r) => [r.row, r])); const remarks = [...others, ...heads.map((h) => `# said ${h.kind} ${h.at ? `@${h.at} ` : ''}${onOne(h.text)}`), ...[...said].filter(([id]) => by.has(id)).map(([id, t]) => `# said ${id} [${markOf(by.get(id))}]: ${onOne(t)}`)];
  return `${[HEADER, ...rows.map(rowLine), ...remarks].join('\n')}\n`;
}

// The film in a folder: { root, film (versions.mjs) or null, parts: [{ name, file, text, list }], fps, rate, width, height }.
export function openLists(dir, { store, project }) {
  const root = path.resolve(dir); if (!fs.existsSync(path.join(root, 'cut0.project.json')) && !fs.existsSync(path.join(root, 'film'))) return { root, film: null, parts: [] };
  let film; try { film = kitFilm(root, { store, project }); } catch { return { root, film: null, parts: [] }; }
  const parts = film.manifest.parts.map((p) => { const file = listIn(film.partsDir, p.name); const text = file ? fs.readFileSync(file, 'utf8') : null; return { name: p.name, file, text, list: text ? readList(text) : { rows: [], heads: [], said: new Map(), bad: [] }, preview: p.preview_rel }; });
  return { root, film, parts, fps: film.fps, rate: film.rate, width: Number(film.fmt.width) || 1920, height: Number(film.fmt.height) || 1080 };
}
// The same for lists that were given as text: [{ part, text }] in the order of the film. What the film is stands in them.
export function listsOf(given, fps = null) {
  const parts = given.map((g) => ({ name: g.part, file: null, text: g.text, list: readList(g.text) })); const said = parts.flatMap((p) => p.list.heads).filter((h) => h.kind === 'film').map((h) => h.text).join(', ');
  const is = fps ?? /(\d+(?:\.\d+)?(?:\/\d+)?)\s*(?:fps|pictures)/i.exec(said)?.[1]; if (!is && parts.some((p) => p.list.rows.length)) throw new Said('No list says how many pictures a second the film has, so nothing was laid. Hand each in whole, as it was given, with the lines that begin with #, or add one: # said film 25 fps, 1920x1080.');
  const rate = parseRate(is ?? '25'); const size = /(\d{3,5})\s*x\s*(\d{3,5})/i.exec(said); const up = /\bupright\b/i.test(said);
  return { root: null, film: parts.length ? {} : null, parts, fps: rate.fps, rate: rate.rate, width: Number(size?.[1] ?? (up ? 1080 : 1920)), height: Number(size?.[2] ?? (up ? 1920 : 1080)) };
}
export const makeFilm = (dir, { store, project, ...o }) => { initFilmKit(dir, { project, ...o }); return openLists(dir, { store, project }); };

const read = (file) => fs.readFileSync(file, 'utf8'); const linesIn = (text) => text.split(/\r?\n/).filter((l) => l.trim() && !/^\s*#/.test(l)).length; // its header and its rows, also those that cannot be read
// Puts the lists of these parts where they belong: parts: [{ name, text, frames }] in the order of the film, text null for one that
// stays. keep: the names of the parts whose list is kept as one first, where it is in no cut and no try; null for all. Gives [{ part, name, file, over }] of those that
// were kept, over: the list it goes back to by hand, as cut0 kit next needs a cut that was sent.
export function writeLists({ film, root }, parts, { keep = null } = {}) {
  const kept = []; const was = new Map(film.manifest.parts.map((p) => [p.name, p]));
  for (const p of parts) {
    if (p.text === null) continue;
    const file = listIn(film.partsDir, p.name) ?? path.join(film.partsDir, partFileName(p.name)); const now = fs.existsSync(file) ? read(file) : null; const table = path.basename(file);
    const its = now === null ? [] : versionsOf(film, p.name); const working = its.find((x) => x.kind === 'working');
    if (now !== null && !sameRows(now, p.text)) {
      if ((!keep || keep.has(p.name)) && linesIn(now) > 1 && !its.some((x) => x.kind !== 'working' && x.file && x.file !== file && fs.existsSync(x.file) && sameRows(read(x.file), now))) {
        let as = 'before'; for (let n = 2; fs.existsSync(path.join(film.triesDir, `${tryStem(p.name, as)}.tsv`)); n++) as = `before ${n}`;
        const at = path.join(film.triesDir, `${tryStem(p.name, as)}.tsv`); fs.mkdirSync(film.triesDir, { recursive: true }); fs.writeFileSync(at, now); kept.push({ part: p.name, name: as, file: film.rel(at), ...(film.sent.films.length ? {} : { over: film.rel(file) }) });
        writePieces(path.join(film.triesDir, 'PIECES.tsv'), path.basename(at), piecesFor(working?.pieces ?? [], now, now, path.basename(at)).kept);
      }
      if (working?.pieces.length) { const of = piecesFor(working.pieces, now, p.text, table); writePieces(film.piecesFile, table, of.kept); p.pieces_gone = of.dropped.length; }
    }
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, p.text);
  }
  let at = 0; const rows = parts.map((p) => { const row = [p.name, was.get(p.name)?.preview_rel ?? `renders/${partSlug(p.name)}-preview.mp4`, p.frames, at].join('\t'); at += p.frames; return row; });
  fs.writeFileSync(path.join(root, film.manifest.path), `part\tfile\tframes\tstarts\n${rows.join('\n')}\n`);
  return kept;
}
