// One thread of the check of a long log (store-parts.mjs): it reads, and writes nothing but files of
// its own, when tables are to be filled again.
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import { SCHEMA_KEYED } from './records.mjs';
import { BIG, COLS, VIEWS, VIEW_INDEXES, VIEW_TABLES, ZERO, madeOf } from './store-schema.mjs';
import { applyEvent, eventText, prepApply, rowSum, sha256, sumText, tableSum, ROW_SUM } from './store-chain.mjs';
import { PART_KINDS, rowsFile, rowsTable } from './store-parts.mjs';

const { file, key, made, pinned, n: number } = workerData;
const hmacKey = crypto.createSecretKey(Buffer.from(key));
const db = new DatabaseSync(file, { readOnly: true });
db.exec('PRAGMA busy_timeout = 5000');
// One look at the log and the tables for all of the check, whatever is written meanwhile.
const holdStill = (d, schema = 'main') => { d.exec('BEGIN'); d.prepare(`SELECT 1 FROM ${schema}.events LIMIT 1`).get(); };
if (pinned) holdStill(db);

// A text with a zero or half a sign in it is not read back from a table as it was written: such a row
// goes through one.
const ODD = /[\0\p{Cs}]/u;
const scrap = new DatabaseSync(':memory:');
const wide = new Map();
function asKept(row) {
  if (!row.some((v) => typeof v === 'string' && ODD.test(v))) return row;
  if (!wide.has(row.length)) {
    const cols = row.map((_, i) => `c${i}`);
    scrap.exec(`CREATE TABLE w${row.length} (${cols.join(', ')})`);
    const get = scrap.prepare(`SELECT * FROM w${row.length}`);
    get.setReturnArrays(true);
    wide.set(row.length, { put: scrap.prepare(`INSERT INTO w${row.length} VALUES (${cols.map(() => '?').join(', ')})`), get, clear: scrap.prepare(`DELETE FROM w${row.length}`) });
  }
  const w = wide.get(row.length);
  w.clear.run();
  w.put.run(...row);
  return w.get.get();
}

// A file of this thread's own, for the rows of its parts: nobody needs it after this start.
let out = null;
function rowsOut() {
  if (!out) {
    out = { file: rowsFile(made, number), db: new DatabaseSync(rowsFile(made, number)) };
    out.db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF');
  }
  return out;
}
const RUNS = { runs: 'run', observations: 'observation', search: 'fts', search_private: 'ftsPrivate', moment_search: 'moment' };
const WIDTH = { runs: 9, observations: 15, search: 6, search_private: 6, moment_search: 9 };
const cols = (t) => Array.from({ length: WIDTH[t] }, (_, i) => `c${i}`);
const putInto = (d, name, t) => { d.exec(`CREATE TABLE ${name} (ev, ${cols(t).join(', ')})`); return d.prepare(`INSERT INTO ${name} VALUES (?${', ?'.repeat(WIDTH[t])})`); };
// What applyEvent writes measurements to: into(table)(...row) for each row.
const sinks = (into) => Object.fromEntries(BIG.map((t) => [RUNS[t], { run: into(t) }]));
// The rows of the events from a to b that go into these tables, written down. each(put) goes through the events.
function writeRows(tables, a, each) {
  const { file: name, db: d } = rowsOut();
  d.exec('BEGIN');
  const put = Object.fromEntries(tables.map((t) => [t, putInto(d, rowsTable(t, a), t)]));
  const r = each(put);
  d.exec('COMMIT');
  return { ...r, wrote: tables, file: name };
}

// The events from a to b: whole, and what their measurements put into the tables. tables: those whose rows
// are written down as well.
const at = Object.fromEntries(COLS.map((c, i) => [c, i]));
const logRows = db.prepare(`SELECT ${COLS.join(', ')}, prev, hash FROM events WHERE id BETWEEN ? AND ? ORDER BY id`);
logRows.setReturnArrays(true);
const hashAt = db.prepare('SELECT hash FROM events WHERE id = ?');
const eventOf = (row) => Object.fromEntries(COLS.map((c, i) => [c, row[i]]));
const log = ({ a, b, tables }) => (tables.length ? writeRows(tables, a, (put) => logPart(a, b, put)) : logPart(a, b, {}));
function logPart(a, b, put) {
  const sums = Object.fromEntries(BIG.map((t) => [t, { n: 0, sum: 0n }]));
  let n = a - 1;
  const vq = sinks((t) => (...row) => { sums[t].n++; sums[t].sum = (sums[t].sum + rowSum(asKept(row))) & ROW_SUM; put[t]?.run(n, ...row); });
  const worked = new Map();
  const schemas = { from: a, firstKeyed: null, lastPlain: null };
  let prev = a === 1 ? ZERO : hashAt.get(a - 1)?.hash;
  const events = logRows.iterate(a, b);
  for (;;) {
    // One that the disk does not give back is no more whole than one that was changed.
    let next;
    try { next = events.next(); } catch { return { bad: n + 1, a }; }
    if (next.done) break;
    const row = next.value;
    n++;
    const hash = row[18];
    if (row[0] !== n || row[17] !== prev) return { bad: n, a };
    row.length = 17;
    const text = eventText(prev, row);
    if (row[at.schema] >= SCHEMA_KEYED) schemas.firstKeyed ??= n; else schemas.lastPlain = n;
    if ((row[at.schema] >= SCHEMA_KEYED ? crypto.createHmac('sha256', hmacKey).update(text).digest('hex') : sha256(text)) !== hash) return { bad: n, a };
    prev = hash;
    if (PART_KINDS.includes(row[at.kind])) applyEvent(null, vq, eventOf(row), worked);
    else if (row[at.project] && row[at.kind] !== 'project' && !(worked.get(row[at.project]) >= row[at.time])) worked.set(row[at.project], row[at.time]);
  }
  if (n !== b) return { bad: n + 1, a };
  return { did: 'log', a, b, sums, worked: [...worked], schemas };
}
// The same rows of a part that was checked before.
const measured = db.prepare(`SELECT ${COLS.join(', ')} FROM events WHERE id BETWEEN ? AND ? AND kind IN (${PART_KINDS.map((k) => `'${k}'`).join(', ')}) ORDER BY id`);
measured.setReturnArrays(true);
const rows = ({ tables, a, b }) => writeRows(tables, a, (put) => {
  let n = 0;
  const vq = sinks((t) => (put[t] ? (...row) => { put[t].run(n, ...row); } : () => {}));
  for (const row of measured.iterate(a, b)) { n = row[0]; applyEvent(null, vq, eventOf(row), none); }
  return { did: 'rows', a, b };
});
// The time a film was worked on last is asked of every part of the log.
const none = new Map();

const table = ({ table: t, a, b }) => ({ did: 'table', table: t, sum: tableSum(db, t, 'WHERE rowid BETWEEN ? AND ?', a, b) });

// Every other event, applied in order to tables in memory. A name that is not there is the log file's
// own: its events, and nothing it could be written through.
let memory = null;
let vq = null;
// The event each row of the big tables came from here.
const from = { search: new Map(), search_private: new Map(), moment_search: new Map() };
function beginRest() {
  memory = new DatabaseSync(':memory:');
  memory.exec(`CREATE TABLE events (${COLS.join(', ')})`);
  memory.exec(VIEWS);
  memory.exec('DROP TABLE events');
  // SQLite reads the end of a text where it finds an apostrophe, also in an address.
  memory.exec(`ATTACH '${pathToFileURL(file).href.replaceAll("'", '%27')}?mode=ro' AS log`);
  holdStill(memory, 'log');
}
function rest() {
  if (!memory) beginRest();
  const real = prepApply(memory);
  let now = 0;
  const told = (t) => ({ run: (...row) => { from[t].set(Number(real[RUNS[t]].run(...row).lastInsertRowid), now); } });
  vq = { ...real, fts: told('search'), ftsPrivate: told('search_private'), moment: told('moment_search') };
  const events = memory.prepare(`SELECT ${COLS.filter((c) => c !== 'schema').join(', ')} FROM events WHERE kind NOT IN (${PART_KINDS.map((k) => `'${k}'`).join(', ')}) ORDER BY id`);
  // One that is not whole may not be read at all: then it is told by the part it is in.
  try { for (const ev of events.iterate()) { now = ev.id; applyEvent(memory, vq, ev, none); } } catch (e) { return { did: 'applied', ended: `event ${now}: ${e.message}` }; }
  memory.exec('COMMIT');
  return { did: 'applied' };
}

// The tables that are not made as cut0 makes them today, with the same indexes and nothing more.
function otherwiseMade() {
  const [now, there] = [madeOf(memory), madeOf(memory, 'log')];
  return VIEW_TABLES.filter((t) => JSON.stringify(now.get(t)) !== JSON.stringify(there.get(t)));
}
function compare({ worked }) {
  for (const [id, time] of worked) vq.touchProject.run(time, time, id);
  for (const sql of VIEW_INDEXES.split(';\n')) if (sql.trim() && !/ ON events /.test(sql)) memory.exec(sql);
  const digests = {};
  const changed = [];
  const sums = {};
  for (const t of VIEW_TABLES) {
    const made = tableSum(memory, `main.${t}`);
    if (BIG.includes(t)) { sums[t] = made; continue; }
    digests[t] = sumText(made);
    if (digests[t] !== sumText(tableSum(db, t))) changed.push(t);
  }
  const other = otherwiseMade();
  return { did: 'compared', digests, sums, changed, fill: [...new Set([...changed, ...other])].filter((t) => !BIG.includes(t)), other: other.filter((t) => BIG.includes(t)) };
}
// What the tables are filled from: the small ones as they are here, and the rows that events which are no
// measurements put into the big ones, each with its event.
function write({ again }) {
  memory.exec('DETACH log');
  for (const t of BIG) {
    const put = putInto(memory, `rows_${t}`, t);
    if (again.includes(t) && from[t]) {
      const kept = memory.prepare(`SELECT rowid, * FROM main.${t} ORDER BY rowid`);
      kept.setReturnArrays(true);
      for (const [id, ...row] of kept.all()) put.run(from[t].get(id), ...row);
    }
    memory.exec(`DELETE FROM main.${t}`);
  }
  memory.exec(`VACUUM INTO '${made.replaceAll("'", "''")}'`);
  return { did: 'write' };
}

const all = { log, rows, table, rest, compare, write };
parentPort.on('message', (job) => parentPort.postMessage(all[job.do](job)));
// The first job is that of every other event, and goes to the first one here.
if (pinned && number === 1) beginRest();
parentPort.postMessage({ did: 'up' });
