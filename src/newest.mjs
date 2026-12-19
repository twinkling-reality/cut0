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
  if (!hasIndex.has(db)) hasIndex.set(db, db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'observations_run_asset'"));
  return hasIndex.get(db).get() ? 'INDEXED BY observations_run_asset' : '';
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

// Which file is which clip of a library, as its reads say: { fileOf: Map of a library clip to its file,
const known = new WeakMap();
export function fileLinks(db, project) {
  let of = known.get(db);
  if (!of) known.set(db, (of = { head: db.prepare('SELECT id, hash FROM events ORDER BY id DESC LIMIT 1'), hashAt: db.prepare('SELECT hash FROM events WHERE id = ?'), films: new Map() }));
  const head = of.head.get() ?? { id: 0, hash: null };
  const was = of.films.get(project);
  if (was && was.id === head.id && was.hash === head.hash) return was;
  // Events that were undone, as after a failed write, leave their numbers to others: then it starts again.
  const on = was && was.id <= head.id && (was.id === 0 || of.hashAt.get(was.id)?.hash === was.hash) ? was : null;
  const rows = on
    ? db.prepare("SELECT about_asset AS asset, json_extract(payload, '$.value') AS value FROM events WHERE id > ? AND kind = 'observation' AND project = ? AND json_extract(payload, '$.name') = 'fcp.file' ORDER BY id").all(on.id, project)
    : db.prepare("SELECT asset, value FROM observations WHERE project = ? AND name = 'fcp.file' ORDER BY event").all(project);
  const last = new Map();
  let fileOf = on?.fileOf ?? new Map();
  let links = on?.links ?? new Map();
  let own = !on;
  for (const { asset, value } of rows) {
    // Most reads say again what the read before said.
    if (!asset || last.get(asset) === value) continue;
    last.set(asset, value);
    let file = null;
    try { file = JSON.parse(value)?.asset; } catch { /* a malformed record says nothing */ }
    if (!(typeof file === 'string' && ASSET_ID.test(file)) || (fileOf.get(asset) === file && (asset === file || links.get(asset)?.has(file)))) continue;
    if (!own) {
      fileOf = new Map(fileOf);
      links = new Map([...links].map(([k, v]) => [k, new Set(v)]));
      own = true;
    }
    fileOf.set(asset, file);
    if (asset === file) continue;
    for (const [a, b] of [[asset, file], [file, asset]]) links.set(a, (links.get(a) ?? new Set()).add(b));
  }
  const now = { id: head.id, hash: head.hash, fileOf, links };
  of.films.set(project, now);
  return now;
}
