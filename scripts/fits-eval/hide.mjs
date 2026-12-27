// How fits-eval.mjs hides a shot: not by asking anybody to look away, but by a throw-away copy of the film's records in
// which the shot is not there. What could tell of it goes: every other cut and version, what Final Cut was read to play, notes,
// keeps, rules, claims, agents' facts, posts, plans that name a clip, the log itself, and the words of the lists. What stays is what
// was measured of the footage, and the newest cut with a hole where the shot was.
//
// The copy a film lives in is never opened: its files are cloned (on APFS that takes no room) and the clone is.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const NAME = 'cut';
const PART_LISTS = 'film/lists';
const SENT = 'film/sent';

// Records of what was measured or read of a file. Any other record of an extractor is left out and counted: one that
// cut0 learns to write later may tell of a cut, and is looked at before it is let in here. media.derived_link is not: it says
// which seconds of which clips a list of the film plays (work-folders/referenced-media.mjs).
const MEASURED = /^(?:(?:vision|motion|sound|speech|loudness|music|meta|vlm|segment|frame|copy|color|colour|light|camera|depth|pose|saliency|gaze)\.[a-z_]+|clip\.(?:shots|marks|words|follow)|people\.numbers)$/;
// Tables that stay as they are. Of the others the rows go, all of them.
const KEEP = new Set(['projects', 'settings', 'assets', 'asset_paths', 'runs', 'observations', 'holds', 'visual_embeddings', 'person_names', 'person_links', 'place_names', 'folders_out', 'clips_out', 'story_plans', 'scenes']);

export const copyFile = (from, to) => { fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE); fs.chmodSync(to, 0o600); };
// The database with what was written last beside it.
export function cloneData(file, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
  copyFile(file, to);
  if (fs.existsSync(`${file}-wal`)) copyFile(`${file}-wal`, `${to}-wal`);
  return to;
}
// The files of a data folder's database as they are, to show afterwards that nothing was written to them.
export const stateOf = (file) => [file, `${file}-wal`].map((f) => { const s = fs.statSync(f, { bigint: true, throwIfNoEntry: false }); return s ? `${s.ino}:${s.size}:${s.mtimeNs}` : '-'; }).join(' ');

// Takes out of a clone everything but what was measured of the footage. Gives how many records it did not know.
export function onlyMeasured(file, project) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF; PRAGMA secure_delete = OFF');
    const list = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all();
    for (const t of list.filter((x) => x.type === 'trigger')) db.exec(`DROP TRIGGER IF EXISTS "${t.name}"`);
    const virtual = list.filter((x) => x.type === 'table' && /^\s*CREATE VIRTUAL TABLE/i.test(x.sql ?? '')).map((x) => x.name);
    const shadow = (n) => virtual.some((v) => n !== v && n.startsWith(`${v}_`));
    const tables = list.filter((x) => x.type === 'table' && !shadow(x.name));
    const indexes = list.filter((x) => x.type === 'index' && x.sql);
    let unknown = 0;
    db.exec('BEGIN');
    for (const t of tables) {
      if (KEEP.has(t.name)) continue;
      // The words the search knows of a clip were measured, those said of it were not.
      if (t.name === 'moment_search') { db.exec("DELETE FROM moment_search WHERE kind NOT IN ('speech', 'sound', 'vision', 'moment', 'music')"); continue; }
      if (virtual.includes(t.name)) { db.exec(`DELETE FROM "${t.name}"`); continue; }
      // Made anew and empty: in a long log that is far less to write than taking its rows out.
      // But a store reads what the owner holds back from the log and nowhere else, and such a clip is nobody's answer.
      if (t.name === 'events') db.exec("CREATE TEMP TABLE held_back AS SELECT * FROM events WHERE kind = 'hold'");
      db.exec(`DROP TABLE "${t.name}"`); db.exec(t.sql);
      if (t.name === 'events') db.exec('INSERT INTO events SELECT * FROM temp.held_back; DROP TABLE temp.held_back');
      for (const i of indexes) if (new RegExp(`\\bON\\s+"?${t.name}"?\\s*\\(`, 'i').test(i.sql)) db.exec(i.sql);
    }
    // A search index keeps the words of rows that went until it is put in order.
    for (const v of virtual) db.exec(`INSERT INTO "${v}"("${v}") VALUES ('optimize')`);
    const names = db.prepare('SELECT name, count(*) AS n FROM observations GROUP BY name').all();
    for (const { name, n } of names) {
      if (MEASURED.test(name)) continue;
      if (!/^(?:fcp|work_folder|sent|project|deliver|agent|export|listen|share|reference|media|movie)\./.test(name)) unknown += n;
      db.prepare('DELETE FROM observations WHERE name = ?').run(name);
    }
    db.prepare('DELETE FROM runs WHERE id NOT IN (SELECT run FROM observations)').run();
    // That a clip is in a Final Cut library as well says something of what is played. One that is known from there alone stays.
    db.exec("DELETE FROM asset_paths WHERE path LIKE 'fcp://%' AND EXISTS (SELECT 1 FROM asset_paths p WHERE p.project = asset_paths.project AND p.asset = asset_paths.asset AND p.path NOT LIKE 'fcp://%')");
    // What the story says of the film and its parts stays, but not a line that names a clip.
    for (const r of db.prepare('SELECT rowid AS at, parts_json FROM story_plans').all()) db.prepare('UPDATE story_plans SET parts_json = ? WHERE rowid = ?').run(withoutClips(r.parts_json), r.at);
    db.prepare("DELETE FROM scenes WHERE project <> ? OR status <> 'live'").run(project);
    db.exec("UPDATE scenes SET line = NULL, role = NULL, cut = NULL, carried = '[]', came_from = '[]', made = '{}'");
    db.exec('COMMIT');
    return { unknown };
  } finally { db.close(); }
}
const CLIP_NAMED = /\ba[0-9a-f]{7,16}\b|\.(?:mov|mp4|m4v|mts|mxf|jpe?g|heic|png|dng)\b/i;
function withoutClips(json) {
  const clean = (v) => (typeof v === 'string' ? (CLIP_NAMED.test(v) ? '' : v) : Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v);
  try { return JSON.stringify(clean(JSON.parse(json))); } catch { return '[]'; }
}

// The same clone with nothing held back in it, for what is asked of all that was filmed.
export function withoutHolds(file, to) {
  cloneData(file, to); const db = new DatabaseSync(to);
  try { db.exec('DELETE FROM events'); } finally { db.close(); }
  return to;
}

// ---------- the newest cut, and the same with holes ----------

const cellsOf = (line) => line.split('\t');
// A film's cut as cut0 reads it, with the rows of its lists; null where there is none of that name. code: { readSentFilmTimeline }.
export function readCut(code, store, project, { name = null, root = null } = {}) {
  const tl = code.readSentFilmTimeline(store, project, { ...(name ? { name } : {}), ...(root ? { root } : {}), lists: true });
  if (name && !tl.sent) return null;
  const parts = tl.parts.map((p) => ({ name: p.name, start_s: p.start_s, end_s: p.end_s, frames: p.frames, rows: p.list && fs.existsSync(p.list) ? rowsOf(fs.readFileSync(p.list, 'utf8')) : null }));
  return { fps: tl.fps, parts, shots: tl.shots, root };
}
// A list as its head and its rows by column, with no line of words above them.
function rowsOf(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  const head = cellsOf(lines[0] ?? '').map((h) => h.trim());
  return { head, rows: lines.slice(1).map((l) => { const c = cellsOf(l); return Object.fromEntries(head.map((h, i) => [h, (c[i] ?? '').trim()])); }) };
}

const num = (v) => (v === '' || v === undefined || v === null ? null : Number(v));
// Writes the cut into a folder of its own with these shots gone (hidden: their numbers): each is a gap of the same
// frames, and what is only heard or laid over inside that gap, and the clip's own sound in this part, is gone with it.
// words: 'none' leaves out every reason; 'others' keeps those of the other shots. fileOf: where a clip lies.
export function writeCut(root, cut, hidden, { words = 'none', fileOf, clipOf }) {
  fs.rmSync(root, { recursive: true, force: true });
  for (const d of [PART_LISTS, `${SENT}/${NAME}`]) fs.mkdirSync(path.join(root, d), { recursive: true, mode: 0o700 });
  const manifest = [['part', 'file', 'frames', 'starts'].join('\t')];
  const slack = Math.round(cut.fps / 2);
  for (const part of cut.parts) {
    const starts = Math.round(part.start_s * cut.fps);
    manifest.push([part.name, '', part.frames, starts].join('\t'));
    if (!part.rows) continue;
    const own = cut.shots.filter((s) => s.part === part.name);
    const holes = own.filter((s) => hidden.has(s.index)).map((s) => ({ from: s.rec_in, to: s.rec_out, clip: s.asset, row: s.row }));
    const { head } = part.rows;
    // The columns a hole and a picture are read by are always there.
    const cols = [...new Set([...head, 'kind', 'row', 'media', 'file', 'src_in', 'src_out', 'rec_in', 'rec_out', 'lane', 'note'])];
    const out = [cols.join('\t')];
    for (const r of part.rows.rows) {
      const [a, b, lane] = [num(r.rec_in), num(r.rec_out), num(r.lane) ?? 0];
      const kind = String(r.kind).toLowerCase();
      const main = lane === 0 && ['pic', 'title', 'gap'].includes(kind);
      const hole = main ? holes.find((h) => h.from === a && h.to === b && kind === 'pic') : null;
      if (hole) { out.push(cols.map((c) => ({ kind: 'gap', row: r.row, rec_in: r.rec_in, rec_out: r.rec_out, lane: '0' })[c] ?? '').join('\t')); continue; }
      const clip = kind === 'gap' ? null : clipOf(r.file || '', r.media || '');
      const music = r.role === 'music' || /\/music\//.test(r.file ?? '');
      if (!main && holes.some((h) => (!music && a >= h.from - slack && b <= h.to + slack) || (clip && clip === h.clip))) continue;
      const file = clip ? fileOf(clip) ?? r.file : r.file;
      out.push(cols.map((c) => (c === 'note' && words === 'none' ? '' : c === 'file' ? file ?? '' : r[c] ?? '')).join('\t'));
    }
    for (const d of [PART_LISTS, `${SENT}/${NAME}`]) fs.writeFileSync(path.join(root, d, `${part.name.replace(/[/\0]/g, '-')}.tsv`), `${out.join('\n')}\n`, { mode: 0o600 });
  }
  fs.writeFileSync(path.join(root, 'film/FILM.tsv'), `${manifest.join('\n')}\n`, { mode: 0o600 });
  fs.writeFileSync(path.join(root, 'film/LAST-SENT.txt'), `${NAME}\n`, { mode: 0o600 });
  fs.writeFileSync(path.join(root, SENT, NAME, 'SENT.json'), JSON.stringify({ date: '2020-01-01T00:00:00Z', fps: cut.fps, parts: cut.parts.map((p) => ({ name: p.name, frames: p.frames, starts: Math.round(p.start_s * cut.fps) })) }), { mode: 0o600 });
}
// Tells a clone where that folder is, in place of the film's own. fps left out: only that, its lists are written as they were.
export function pointTo(file, project, root, fps = null) {
  const db = new DatabaseSync(file);
  try {
    db.exec(`DELETE FROM observations WHERE name IN ('project.root'${fps === null ? '' : ", 'project.format', 'sent.film'"})`);
    const put = db.prepare("INSERT INTO observations (id, event, time, project, run, extractor, name, class, value, derived_from) VALUES (?, 1, '2020-01-01T00:00:00Z', ?, 'r1', 'cut0.project-format', ?, 'D', ?, '[]')");
    if (fps !== null) put.run('o-fits-1', project, 'project.format', JSON.stringify({ manifest: { path: 'film/FILM.tsv' }, parts_dir: PART_LISTS, sent_dir: SENT, last_sent_file: 'film/LAST-SENT.txt', previews_dir: null, fps: String(fps), reason_column: 'note', ignore: [] }));
    put.run('o-fits-2', project, 'project.root', JSON.stringify({ root }));
  } finally { db.close(); }
}
// A version of a shot before and a shot after with nothing between them, in a clone of its own, for the reads of cut0 that
// ask of a version what could fill its hole. Gives the version's number.
export function putHoles(file, project, holes) {
  const db = new DatabaseSync(file);
  try {
    const put = db.prepare("INSERT INTO observations (id, event, time, project, run, extractor, name, class, value, derived_from) VALUES (?, ?, '2020-01-01T00:00:00Z', ?, 'r1', 'cut0.work-folders', 'work_folder.version', 'D', ?, '[]')");
    db.exec('BEGIN');
    holes.forEach((h, i) => put.run(`o-hole-${i}`, 10 + i, project, JSON.stringify({ id: `hole-${i}`, hash: `h${i}`, folder: '/none', branch: h.branch, part: 'hole', name: 'hole', fps: h.fps, shots: h.shots })));
    db.exec('COMMIT');
  } finally { db.close(); }
}
