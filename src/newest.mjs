// Reads of what was found in the clips and the timelines that take no longer the more often it was found.
//
// A Final Cut library is read again after each change to it, and each read writes all that it found. So
// the records of one clip or one timeline pile up, read after read, while nearly every question is about
// the newest one. These look that one up, and go through none of the others.
import { ASSET_ID } from './records.mjs';

// The words in a query that make SQLite look observations up by the run that found them, and by the clip or
// timeline in it. It does not choose this index by itself, and goes through every read. Empty where the
// index is missing: an older cut0 started on the same data makes the tables again without it.
const hasIndex = new WeakMap();
export function byRun(db) {
  const cached = hasIndex.get(db);
  if (cached === true) return 'INDEXED BY observations_run_asset';
  const stmt = cached ?? db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'observations_run_asset'");
  if (stmt.get()) {
    hasIndex.set(db, true);
    return 'INDEXED BY observations_run_asset';
  }
  if (!cached) hasIndex.set(db, stmt);
  return '';
}

// (project, asset, name) -> the newest run that found something of that name there, or null. A run is
// numbered by the event that started it, and what it finds comes after: so a run newer than the one of
// the last record can only be among the records since that one started.
export function newestRuns(db) {
  const rows = 'FROM observations WHERE project = ? AND asset IS ? AND name = ?';
  const find = db.prepare(`SELECT run ${rows} AND event >= (SELECT min(event, CAST(substr(run, 2) AS INTEGER)) ${rows} ORDER BY event DESC LIMIT 1)
    ORDER BY CAST(substr(run, 2) AS INTEGER) DESC LIMIT 1`);
  return (project, asset, name) => find.get(project, asset, name, project, asset, name)?.run ?? null;
}

// ---------- what is kept of a film ----------

// The kinds of event whose effect on every thing kept below was thought through: either its next() reads them
// or they change nothing in it. After an event of any other kind all of it is read in full again. So a new
// kind is safe without a word here and only slow, and is added once it is known to be harmless or is read.
// Left out with intent: chain and log_format, after which the log may mean something else.
const KNOWN = new Set(`reveal answer comment verdict owner_words setting hold passkey check asset_tag project_title project_premise story_plan story_way happening clock clip_answer precedent practice
  concept_link branch version_state version_hold connector identity outlet placement lift override arc series reference fact setup payoff run_decision
  allow role_merge scene thread prior_route scene_work listen_decision connect disconnect batch range_fact range_fact_check note_status agent_ask
  person_name person_link place_name asset_label project folder claim post checkpoint export token revoke decision concept step action guide lift_proposal conflict
  check_proposal scene_proposal film_parts agent_ask_reply run observation asset asset-path asset-media asset-hash post-media export_download role
  role_join batch_state version_result`.split(/\s+/));

// Something made of all the events of a project, kept from one read to the next and brought up to date by the
// events since, so one new measurement costs what it says and not what was ever measured.
//   make(store, project, anew)         gives it in full, and with anew by nothing it remembers itself
//   next(store, project, value, since) gives it with the events after `since`, or nothing where that takes
//                                      making it in full again
//   also(store, project)               what it depends on that is not in the log: another answer makes it anew
//   say(value)                         the same in plain lists, to hold it beside a full read (compareKept)
//   disk                               what is also kept over a stop (kept-over.mjs): { parts(value) -> its plain pieces, add(value or null,
//                                      piece) -> value }, a piece small enough to be read in one go
const things = [];
export function kept(name, make, next, { also = () => '', say = (v) => v, disk = null } = {}) {
  const all = new WeakMap();
  const ofDb = (db) => {
    let of = all.get(db);
    if (!of) {
      all.set(db, (of = {
        head: db.prepare('SELECT id, hash FROM events ORDER BY id DESC LIMIT 1'), hashAt: db.prepare('SELECT hash FROM events WHERE id = ?'),
        kinds: db.prepare('SELECT DISTINCT kind FROM events NOT INDEXED WHERE id > ?'), films: new Map(),
        // What is still written of a clip that is out (clips-out.mjs) is in no full read.
        late: db.prepare('SELECT 1 FROM main.clips_out o JOIN events e ON e.project = o.project AND e.about_asset = o.asset WHERE o.project = ? AND e.id > ? LIMIT 1'),
      }));
    }
    return of;
  };
  const read = (store, project) => {
    const of = ofDb(store.db);
    const { id, hash } = of.head.get() ?? { id: 0, hash: null };
    const beside = also(store, project);
    const was = of.films.get(project);
    if (was && was.id === id && was.hash === hash && was.beside === beside) return was.value;
    of.films.delete(project);
    // Events that were undone, as after a failed write, leave their numbers to others: then it starts again.
    const on = was && was.beside === beside && was.id <= id && (was.id === 0 || of.hashAt.get(was.id)?.hash === was.hash)
      && of.kinds.all(was.id).every((e) => KNOWN.has(e.kind)) && !of.late.get(project, was.id);
    const value = (on ? next(store, project, was.value, was.id) : null) ?? make(store, project);
    of.films.set(project, { id, hash, beside, value });
    return value;
  };
  things.push({
    name, read, make, say, disk, films: (db) => all.get(db)?.films ?? new Map(),
    // What was kept over a stop, as if it had been read when the log ended with that event: the next read goes on from there.
    put(store, project, { id, hash, value }) { const { films } = ofDb(store.db); if (!(films.get(project)?.id >= id)) films.set(project, { id, hash, beside: also(store, project), value, putAt: id }); },
  });
  return read;
}

// A place for answers made from what is kept above, one for each store: a WeakMap, emptied where something kept
// was found wrong. Most of them hold until the next event, and some until one that they know of. keptTurn()
// is for those that go by a mark: another number after each time.
const answers = [];
let turn = 0;
export const keptTurn = () => turn;
export function forgettable() {
  let all = new WeakMap();
  answers.push(() => { all = new WeakMap(); });
  return { get: (k) => all.get(k), has: (k) => all.has(k), set: (k, v) => { all.set(k, v); }, delete: (k) => all.delete(k) };
}

// The things that are kept over a stop as well.
export const keptOver = () => things.filter((t) => t.disk);
// Called with (db, project, { room }) where something kept was found wrong or no longer holds, project null for all films. room: nothing was
// wrong with it, and only the memory was needed.
const forgets = [];
export const whenForgotten = (fn) => { forgets.push(fn); };

const plain = (key, v) => (v instanceof Map ? { map: [...v] } : v instanceof Set ? { set: [...v] } : v);

// Everything kept of the films of this store is made again when it is next asked for, and what was made
// from it: for when clips left a film, or are back in it, which no event says of itself.
export function forgetAll(db, { room = false } = {}) {
  for (const t of things) t.films(db).clear();
  for (const fn of forgets) fn(db, null, { room });
  turn++;
  for (const empty of answers) empty();
}

// How many films something is kept of.
export const filmsKept = (db) => new Set(things.flatMap((t) => [...t.films(db).keys()])).size;

// Each thing kept of the films of this store, held beside a full read. What is not the same is emptied, with
// the answers made from it, and told: [{ what, project }]. One thing of one film at a time: between two of them others are answered.
export async function compareKept(store, { between = () => new Promise((r) => { setImmediate(r); }) } = {}) {
  const differed = [];
  let compared = 0;
  for (const t of things) {
    for (const project of [...t.films(store.db).keys()]) {
      const [now, full] = [t.read(store, project), t.make(store, project, true)].map((v) => JSON.stringify(t.say(v), plain));
      compared++;
      if (now !== full) {
        differed.push({ what: t.name, project });
        t.films(store.db).delete(project);
        for (const fn of forgets) fn(store.db, project, { room: false });
        turn++;
        for (const empty of answers) empty();
      }
      await between();
    }
  }
  return { compared, differed };
}

// The events a query asks for, in their order, kept the same way: for the few of a kind among very many. The
// query's first question mark is the event to start after, its second, if it has one, the project.
export function keptEvents(name, sql) {
  const read = (store, project, since) => store.db.prepare(sql).all(...[since, project].slice(0, sql.split('?').length - 1));
  return kept(name, (store, project) => read(store, project, 0), (store, project, was, since) => was.concat(read(store, project, since)));
}

// Which file is which clip of a library, as its reads say: { fileOf: Map of a library clip to its file,
// links: Map of either to the Set of all it was ever said to be, newest: Map of a library clip to the file
// its newest record names, or null where that one names none }. What it gives is never changed afterwards:
// news makes new Maps.
const FILE = "name = 'fcp.file'";
export const fileLinks = kept('which file is which clip',
  (store, project) => withFiles({ fileOf: new Map(), links: new Map(), newest: new Map() }, store.db.prepare(`SELECT asset, value FROM observations WHERE project = ? AND ${FILE} ORDER BY event`).all(project), true),
  (store, project, was, since) => withFiles(was, store.db.prepare(`SELECT about_asset AS asset, json_extract(payload, '$.value') AS value FROM events
    WHERE id > ? AND kind = 'observation' AND project = ? AND json_extract(payload, '$.name') = 'fcp.file' ORDER BY id`).all(since, project), false),
  { disk: { parts: (v) => [v], add: (_, v) => v } },
);
function withFiles(was, rows, own) {
  const last = new Map();
  let { fileOf, links, newest } = was;
  for (const { asset, value } of rows) {
    // Most reads say again what the read before said.
    if (!asset || last.get(asset) === value) continue;
    last.set(asset, value);
    let file = null;
    try { file = JSON.parse(value)?.asset; } catch { /* a malformed record says nothing */ }
    const named = typeof file === 'string' ? file : null;
    const real = named !== null && ASSET_ID.test(named);
    if (newest.get(asset) === named && (!real || (fileOf.get(asset) === named && (asset === named || links.get(asset)?.has(named))))) continue;
    if (!own) {
      fileOf = new Map(fileOf);
      newest = new Map(newest);
      links = new Map([...links].map(([k, v]) => [k, new Set(v)]));
      own = true;
    }
    newest.set(asset, named);
    if (!real) continue;
    fileOf.set(asset, named);
    if (asset === named) continue;
    for (const [a, b] of [[asset, named], [named, asset]]) links.set(a, (links.get(a) ?? new Set()).add(b));
  }
  return { fileOf, links, newest };
}

// What was found in a project's clips, by name only: { last: the event of the newest record, count: how many
// records, names: Map of a clip to the sorted names of what was found in it }. For a glance: it changes with
// the next record.
export const found = kept('what was found in each clip',
  (store, project) => counted({ last: 0, count: 0, names: new Map() }, store.db.prepare('SELECT asset, name, count(*) AS n, max(event) AS last FROM observations WHERE project = ? GROUP BY asset, name').all(project)),
  (store, project, was, since) => counted(was, store.db.prepare(`SELECT about_asset AS asset, json_extract(payload, '$.name') AS name, count(*) AS n, max(id) AS last FROM events
    WHERE id > ? AND kind = 'observation' AND project = ? GROUP BY 1, 2`).all(since, project)),
  { disk: { parts: (v) => [v], add: (_, v) => v } },
);
function counted(was, rows) {
  const clips = was.names.size;
  for (const r of rows) {
    was.count += r.n;
    was.last = Math.max(was.last, r.last);
    if (!r.asset) continue;
    const names = was.names.get(r.asset) ?? [];
    if (names.includes(r.name)) continue;
    const at = names.findIndex((n) => n > r.name);
    names.splice(at < 0 ? names.length : at, 0, r.name);
    was.names.set(r.asset, names);
  }
  // The clips in the order of a full read, also when one is new.
  if (was.names.size > clips) was.names = new Map([...was.names].sort(([a], [b]) => (a < b ? -1 : 1)));
  return was;
}
