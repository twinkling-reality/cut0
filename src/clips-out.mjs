// A folder of footage the owner took out of a film again, and the clips that are out with it.
//
// Nothing is deleted and no row is moved. The owner's event (ingest/owner.mjs) says which folder.
// folders_out holds the folders taken out, clips_out the clips that are out because of them, and in
// front of each table of HIDDEN stands a temporary view of the same name that leaves their rows out.
// SQLite looks among its temporary names first: so every read of a film does without those clips, and
// none has to know of it. With the folder added again the rows are there as they were.
//
// So a write names the table itself (main.observations), and so does a read that must see all of it.
// A word search cannot read through a view: its two reads (store.mjs, moment-search.mjs) ask STAYS.
//
// A clip is out when every place it was found at in this film lies under a folder taken out, and no
// version still names it. What a Final Cut library calls that clip is out and back with it: the library
// stays connected, and brings a clip back by using it in a timeline, not by having it. It is worked out from the tables alone, so it is the same after each event
// as when all of the log is read again.
import path from 'node:path';
import { fileAt, readNumber } from './clip-numbers.mjs';
import { byRun } from './newest.mjs';

// The source of the owner's event, of the kind "connector": a cut0 from before it reads past it, and
// has the folder as it was.
export const OUT = 'footage-out';

export const OUT_VIEWS = `
CREATE TABLE IF NOT EXISTS folders_out (project TEXT NOT NULL, path TEXT NOT NULL, event INTEGER NOT NULL, PRIMARY KEY (project, path));
CREATE TABLE IF NOT EXISTS clips_out (project TEXT NOT NULL, asset TEXT NOT NULL, PRIMARY KEY (project, asset)) WITHOUT ROWID;`;
// The log says which folders are out. Which clips that takes is worked out from the other tables (settle),
// also of events a check of the log in parts never puts into a table, so clips_out is none of those that
// are compared with the log and made again from it: it is worked out anew after them.
export const OUT_TABLES = ['folders_out'];

// The tables with rows of one clip in one film that are left out, and the column that names the clip.
// The jobs with them: the work on a clip that is out waits, and goes on when it is back.
export const HIDDEN = Object.freeze({
  asset_paths: 'asset', asset_tags: 'asset', asset_labels: 'asset', runs: 'asset', observations: 'asset', claims: 'asset',
  range_facts: 'asset', visual_embeddings: 'asset', jobs: 'ref',
});
// Those that name a film and a clip and keep every row, with the reason. A new table with both is
// put in one of the two (test/folder-out.test.mjs asks).
export const KEEPS_ALL = Object.freeze({
  events: 'the log: what happened stays written',
  clips_out: 'says which clips are out',
  search: 'the words of the clips: a word search asks STAYS itself',
  search_private: 'the same',
  moment_search: 'the words of the clips: a word search asks STAYS itself',
  owner_words: 'what he said stays said, also of a clip that is out',
  level_records: 'his rules, arcs and references reach other films too; a setup and its payoff ask STAYS where they are listed',
  reason_search: 'why a version was made: the clip is only its first shot, and the version stays',
});

// The folders themselves, left out of the film's list the same way. Their rows stay, so that a cut0 from
// before this has them as they were, their paths are still withheld from agents, and a clip that stays is
// still served from one.
const FOLDERS = 'folders';

// That a row is not of a clip that is out. `row` is the table, or its name in the query.
export const STAYS = (row, clip = 'asset') => `NOT EXISTS (SELECT 1 FROM main.clips_out out_ WHERE out_.project = ${row}.project AND out_.asset = ${row}.${clip})`;

// The observations, as `row`, looked up by the run that found them: an index is named of a table, never
// of a view, so this names the table and leaves the clips that are out to `stays`, for its WHERE. For a
// query that is prepared when it is asked.
const hasObsView = new WeakMap();
export function rowsByRun(db, row = 'observations') {
  let has = hasObsView.get(db);
  if (has === undefined) {
    has = standing(db).has('observations');
    hasObsView.set(db, has);
  }
  return has
    ? { from: `main.observations AS ${row} ${byRun(db)}`, stays: STAYS(row) }
    : { from: `observations AS ${row} ${byRun(db)}`, stays: '1 = 1' };
}

const standing = (db) => new Set(db.prepare("SELECT name FROM sqlite_temp_master WHERE type = 'view'").all().map((r) => r.name));

// The views, for this connection: they stand only while a folder is out, so a film with none reads its
// tables as ever. show() takes them away, before the tables themselves are made again.
export function hide(db) {
  if (!db.prepare('SELECT 1 FROM main.folders_out LIMIT 1').get()) return show(db);
  const have = standing(db);
  for (const [table, clip] of Object.entries(HIDDEN)) {
    if (have.has(table)) continue;
    // The look through a folder that is out waits too.
    const scan = table === 'jobs' ? ' AND NOT EXISTS (SELECT 1 FROM main.folders_out gone_ WHERE gone_.project = row_.project AND gone_.path = row_.ref)' : '';
    db.exec(`CREATE TEMP VIEW ${table} AS SELECT * FROM main.${table} AS row_ WHERE ${STAYS('row_', clip)}${scan}`);
  }
  if (!have.has(FOLDERS)) db.exec(`CREATE TEMP VIEW ${FOLDERS} AS SELECT * FROM main.${FOLDERS} AS row_ WHERE NOT EXISTS (SELECT 1 FROM main.folders_out gone_ WHERE gone_.project = row_.project AND gone_.path = row_.path)`);
  hasObsView.set(db, true);
}
// The same for a connection of its own, also to a database from before this: the doctor's. Every other reader
// of cut0.db asks the store, which has the views, or reads the log alone (test/folder-out-live.test.mjs).
export function hideIn(db) {
  if (db.prepare("SELECT 1 FROM main.sqlite_master WHERE type = 'table' AND name = 'folders_out'").get()) hide(db);
}
export function show(db) {
  const have = standing(db);
  for (const table of [...Object.keys(HIDDEN), FOLDERS]) if (have.has(table)) db.exec(`DROP VIEW temp.${table}`);
  hasObsView.set(db, false);
}

// The clips of a film that are out, for a read that looks through all of it and leaves them out at the end.
export const clipsOut = (db, project) => new Set(db.prepare('SELECT asset FROM main.clips_out WHERE project = ?').all(project).map((r) => r.asset));

const under = (file, folder) => file.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const IDS = /\ba[0-9a-f]{16}\b/g;
// A shot of a version file may name its clip by the start of its id, or of its file name.
const START = 8;
const stemOf = (base) => path.basename(base, path.extname(base));
const ID_START = /^a[0-9a-f]{7,16}$/i;

// What versions name, read from what each of them says: every clip id in a version that stands, the
// clips the shots of a followed version file name, the files in use in the newest read of each Final
// Cut Pro library, and the shots he kept or asked back, which the next version has to have. A version
// that was replaced or dropped holds nothing, unless it is picked. files: the paths of the film's
// clips, all of them.
function namedByVersions(db, project, files) {
  const named = new Set();
  const gone = new Set();
  const picked = new Set(db.prepare("SELECT json_extract(data, '$.pick.id') AS id FROM precedents WHERE project = ? AND kind = 'pick' AND status = 'standing'").all(project).map((r) => r.id));
  for (const b of db.prepare(`SELECT b.id, b.data, s.state, s.verdict, s.branch AS said FROM branches b LEFT JOIN branch_states s ON s.branch = b.id WHERE b.project = ?`).all(project)) {
    const own = b.said ? null : parse(b.data);
    const state = b.said ? b.state : own?.state;
    const verdict = b.said ? parse(b.verdict)?.status : own?.verdict?.status;
    if ((state === 'superseded' || verdict === 'cut') && !picked.has(b.id)) { gone.add(b.id); continue; }
    for (const id of b.data.match(IDS) ?? []) named.add(id);
  }

  const states = new Map();
  for (const r of db.prepare("SELECT value FROM main.observations WHERE project = ? AND asset IS NULL AND name = 'work_folder.version' ORDER BY event").all(project)) {
    const v = parse(r.value);
    if (typeof v?.id === 'string') states.set(v.id, v);
  }
  const said = [...states.values()].filter((v) => !gone.has(v.branch)).flatMap((v) => v.shots ?? []);
  for (const s of said) if (typeof s?.asset === 'string') named.add(s.asset);
  const names = [...new Set(said.map((s) => s?.media).filter((m) => typeof m === 'string' && m))];
  if (names.length) for (const id of clipsNamed(names, files)) named.add(id);
  for (const n of names.map(readNumber)) { const id = n === null ? null : fileAt(db, project, n); if (id) named.add(id); }

  const his = ["SELECT data AS said FROM checks WHERE project = ? AND status = 'standing' AND measure = 'shot.kept'",
    "SELECT shot_back AS said FROM agent_asks WHERE project = ? AND status = 'open' AND shot_back IS NOT NULL"];
  for (const sql of his) for (const r of db.prepare(sql).all(project)) for (const id of r.said.match(IDS) ?? []) named.add(id);

  const read = db.prepare(`SELECT DISTINCT asset FROM main.observations ${byRun(db)} WHERE run = ? AND project = ? AND name = 'fcp.use' AND asset IS NOT NULL`);
  const libraries = new Set();
  for (const r of db.prepare("SELECT id, params FROM main.runs WHERE project = ? AND extractor = 'cut0.fcp-library' ORDER BY event DESC").all(project)) {
    const library = parse(r.params)?.library;
    if (libraries.has(library)) continue;
    const uses = read.all(r.id, project);
    // A read that is still being written down has none yet: the one before it says it meanwhile.
    if (uses.length) libraries.add(library);
    for (const u of uses) named.add(u.asset);
  }
  return named;
}

// The clips that answer to these names, in the order a version's shot is matched (version-shots.mjs),
// but all of them where more than one does: a clip a version may mean stays.
function clipsNamed(names, files) {
  const by = { path: new Map(), base: new Map(), stem: new Map() };
  const add = (map, key, id) => map.set(key, (map.get(key) ?? new Set()).add(id));
  for (const f of files) {
    const base = path.basename(f.path).toLowerCase();
    add(by.path, f.path, f.asset);
    add(by.base, base, f.asset);
    add(by.stem, stemOf(base), f.asset);
  }
  const ids = [...new Set(files.map((f) => f.asset))];
  const out = new Set();
  for (const name of names) {
    const base = path.basename(name).toLowerCase();
    let hits = ID_START.test(name) ? ids.filter((id) => id.startsWith(name.toLowerCase())) : [];
    if (!hits.length) hits = [...(by.path.get(name) ?? by.base.get(base) ?? (path.extname(base) ? null : by.stem.get(base)) ?? [])];
    if (!hits.length && base.length >= START) hits = [...by.base].filter(([b]) => b.startsWith(base)).flatMap(([, set]) => [...set]);
    for (const id of hits) out.add(id);
  }
  return out;
}

// What the Final Cut libraries of a film call its clips: the id of an entry in a library, with the clip its
// newest record names.
function entriesOf(db, project, files) {
  const newest = db.prepare("SELECT value FROM main.observations WHERE project = ? AND asset = ? AND name = 'fcp.file' ORDER BY event DESC LIMIT 1");
  return files.filter((f) => f.path.startsWith('fcp://')).map((f) => [f.asset, parse(newest.get(project, f.asset)?.value ?? null)?.asset]).filter(([, clip]) => clip);
}

// What is out of a film, or would be with one more folder taken out: { out, held }, two Sets of clips.
// out: those that are out. held: those that would be, and stay because a version names them.
export function outOf(db, project, { take = null } = {}) {
  const folders = (table) => db.prepare(`SELECT path FROM main.${table} WHERE project = ?`).all(project).map((r) => r.path);
  const gone = [...folders('folders_out'), ...(take ? [take] : [])];
  if (!gone.length) return { out: new Set(), held: new Set() };
  const here = folders('folders').filter((f) => !gone.includes(f));
  const files = db.prepare('SELECT asset, path FROM main.asset_paths WHERE project = ?').all(project);
  const out = new Set();
  const stay = new Set();
  for (const f of files) (gone.some((g) => under(f.path, g)) && !here.some((h) => under(f.path, h)) ? out : stay).add(f.asset);
  for (const id of stay) out.delete(id);
  if (!out.size) return { out, held: new Set() };
  const named = namedByVersions(db, project, files);
  const entries = entriesOf(db, project, files);
  for (const [entry, clip] of entries) if (named.has(entry)) named.add(clip);
  const held = new Set([...out].filter((id) => named.has(id)));
  for (const id of held) out.delete(id);
  for (const [entry, clip] of entries) if (out.has(clip)) out.add(entry);
  return { out, held };
}

// What taking a folder out would do, for the question before it: { clips, stay, shared }. clips: those
// that are in this film through this folder alone; stay: how many of them stay, because a version uses
// them; shared: how many more are in another folder of the film too, the same file or another of the same
// clip (siblingsOf of copies.mjs), and stay with that.
export function leaving(db, project, folder, siblingsOf = new Map()) {
  const { out, held } = outOf(db, project, { take: folder });
  const files = db.prepare('SELECT asset, path FROM asset_paths WHERE project = ?').all(project);
  const mine = new Set(files.filter((f) => under(f.path, folder)).map((f) => f.asset));
  const stay = [...mine].filter((id) => held.has(id)).length;
  const copied = [...mine].filter((id) => out.has(id) && siblingsOf.get(id)?.some((x) => !out.has(x)));
  const clips = [...mine].filter((id) => out.has(id)).length + stay - copied.length;
  // What is left stays with another place: a folder, or a Final Cut library that brought the clip in itself.
  const others = db.prepare('SELECT path FROM folders WHERE project = ? AND path <> ?').all(project, folder).map((r) => r.path);
  const shared = new Set(files.filter((f) => mine.has(f.asset) && !out.has(f.asset) && !held.has(f.asset) && others.some((o) => under(f.path, o))).map((f) => f.asset)).size;
  return { clips, stay, shared: shared + copied.length };
}

// Whether an event can change which clips of its film are out.
const VERSIONS = new Set(['branch', 'version_state', 'precedent', 'check', 'agent_ask', 'agent_ask_reply']);
const NAMES = new Set(['work_folder.version', 'fcp.use', 'fcp.file']);
export function moves(kind, payload) {
  if (kind === 'connector') return payload.source === OUT;
  if (kind === 'folder' || kind === 'asset-path' || VERSIONS.has(kind)) return true;
  if (kind === 'verdict') return /^b\d+$/.test(payload.target ?? '');
  return kind === 'observation' && NAMES.has(payload.name);
}

// clips_out of one film brought up to what the tables say. True when it changed.
export function settle(db, project) {
  const was = clipsOut(db, project);
  const { out } = outOf(db, project);
  const gone = [...out].filter((id) => !was.has(id));
  const back = [...was].filter((id) => !out.has(id));
  const put = db.prepare('INSERT INTO main.clips_out (project, asset) VALUES (?, ?)');
  const take = db.prepare('DELETE FROM main.clips_out WHERE project = ? AND asset = ?');
  for (const id of gone) put.run(project, id);
  for (const id of back) take.run(project, id);
  hide(db);
  if (gone.length) waitNoMore(db);
  return gone.length + back.length > 0;
}
// Work that is still in the film and waits for work on a clip that is out goes on without it: that waits
// until its folder is back, which may be never.
function waitNoMore(db) {
  const held = db.prepare(`SELECT d.job, d.dep FROM job_deps d JOIN jobs j ON j.id = d.job JOIN main.jobs w ON w.id = d.dep
    WHERE j.status = 'queued' AND j.waiting > 0 AND w.status IN ('queued', 'running') AND NOT EXISTS (SELECT 1 FROM jobs s WHERE s.id = d.dep)`).all();
  const free = db.prepare('DELETE FROM job_deps WHERE job = ? AND dep = ?');
  const less = db.prepare('UPDATE main.jobs SET waiting = waiting - 1 WHERE id = ?');
  for (const h of held) { free.run(h.job, h.dep); less.run(h.job); }
}
export function settleAll(db) {
  let changed = false;
  for (const r of db.prepare('SELECT project FROM main.folders_out UNION SELECT project FROM main.clips_out').all()) changed = settle(db, r.project) || changed;
  return changed;
}

// At a start: the folders taken out as the log has them, since a cut0 from before this may have written
// to it meanwhile and left these two tables as they were. True when something was not as it should be.
export function outAgain(db) {
  const last = new Map();
  for (const a of db.prepare(`SELECT id, project, json_extract(payload, '$.folder') AS folder FROM events INDEXED BY events_owner
    WHERE actor_type = 'owner' AND kind = 'connector' AND json_extract(payload, '$.source') = ? ORDER BY id`).all(OUT)) last.set(JSON.stringify([a.project, a.folder]), a);
  const was = db.prepare('SELECT event FROM main.folders_out WHERE project = ? AND path = ?');
  const since = db.prepare("SELECT 1 FROM events WHERE id > ? AND kind = 'folder' AND project = ? AND json_extract(payload, '$.path') = ? ORDER BY id LIMIT 1");
  let changed = false;
  for (const a of last.values()) {
    if (was.get(a.project, a.folder)?.event === a.id || since.get(a.id, a.project, a.folder)) continue;
    folderOut(db, a.project, a.folder, a.id);
    changed = true;
  }
  return settleAll(db) || changed;
}

// Whether any folder of any film was ever taken out.
export const anyOut = (db) => !!db.prepare(`SELECT 1 FROM events INDEXED BY events_owner WHERE actor_type = 'owner' AND kind = 'connector' AND json_extract(payload, '$.source') = ? LIMIT 1`).get(OUT)
  || !!db.prepare('SELECT 1 FROM main.folders_out LIMIT 1').get();

export function folderOut(db, project, folder, event) {
  db.prepare('INSERT OR REPLACE INTO main.folders_out (project, path, event) VALUES (?, ?, ?)').run(project, folder, event);
}
export function folderIn(db, project, folder) {
  db.prepare('DELETE FROM main.folders_out WHERE project = ? AND path = ?').run(project, folder);
}
