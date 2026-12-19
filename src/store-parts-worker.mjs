// One thread of the check of a long log (store-parts.mjs): it reads, and writes nothing but a file of
// its own when tables are to be filled again.
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import { SCHEMA_KEYED } from './records.mjs';
import { COLS, VIEWS, VIEW_INDEXES, VIEW_TABLES, ZERO } from './store-schema.mjs';
import { applyEvent, eventText, prepApply, rowSum, sha256, sumText, tableSum, ROW_SUM } from './store-chain.mjs';
import { BIG, PART_KINDS } from './store-parts.mjs';

const { file, key } = workerData;
const hmacKey = crypto.createSecretKey(Buffer.from(key));
const db = new DatabaseSync(file, { readOnly: true });
db.exec('PRAGMA busy_timeout = 5000');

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

// The events from a to b: whole, and what their measurements put into the tables.
const at = Object.fromEntries(COLS.map((c, i) => [c, i]));
const logRows = db.prepare(`SELECT ${COLS.join(', ')}, prev, hash FROM events WHERE id BETWEEN ? AND ? ORDER BY id`);
logRows.setReturnArrays(true);
const hashAt = db.prepare('SELECT hash FROM events WHERE id = ?');
function log({ a, b }) {
  const sums = Object.fromEntries(BIG.map((t) => [t, { n: 0, sum: 0n }]));
  const sink = (t) => ({ run: (...row) => { sums[t].n++; sums[t].sum = (sums[t].sum + rowSum(asKept(row))) & ROW_SUM; } });
  const vq = { run: sink('runs'), observation: sink('observations'), fts: sink('search'), moment: sink('moment_search') };
  const worked = new Map();
  const schemas = { from: a, firstKeyed: null, lastPlain: null };
  let prev = a === 1 ? ZERO : hashAt.get(a - 1)?.hash;
  let n = a - 1;
  for (const row of logRows.iterate(a, b)) {
    n++;
    const hash = row[18];
    if (row[0] !== n || row[17] !== prev) return { bad: n };
    row.length = 17;
    const text = eventText(prev, row);
    if (row[at.schema] >= SCHEMA_KEYED) schemas.firstKeyed ??= n; else schemas.lastPlain = n;
    if ((row[at.schema] >= SCHEMA_KEYED ? crypto.createHmac('sha256', hmacKey).update(text).digest('hex') : sha256(text)) !== hash) return { bad: n };
    prev = hash;
    if (PART_KINDS.includes(row[at.kind])) applyEvent(null, vq, Object.fromEntries(COLS.map((c, i) => [c, row[i]])), worked);
    else if (row[at.project] && row[at.kind] !== 'project' && !(worked.get(row[at.project]) >= row[at.time])) worked.set(row[at.project], row[at.time]);
  }
  if (n !== b) return { bad: n + 1 };
  return { did: 'log', events: b - a + 1, sums, worked: [...worked], schemas };
}

const table = ({ table: t, a, b }) => ({ did: 'table', table: t, sum: tableSum(db, t, 'WHERE rowid BETWEEN ? AND ?', a, b) });

// Every other event, applied in order to tables in memory. A name that is not there is the log file's
// own: its events, and nothing it could be written through.
let memory = null;
let vq = null;
function rest() {
  memory = new DatabaseSync(':memory:');
  memory.exec(`CREATE TABLE events (${COLS.join(', ')})`);
  memory.exec(VIEWS);
  memory.exec('DROP TABLE events');
  memory.exec(`ATTACH '${pathToFileURL(file).href}?mode=ro' AS log`);
  vq = prepApply(memory);
  const events = memory.prepare(`SELECT ${COLS.filter((c) => c !== 'schema').join(', ')} FROM events WHERE kind NOT IN (${PART_KINDS.map((k) => `'${k}'`).join(', ')}) ORDER BY id`);
  // The time a film was worked on last is asked of every part of the log.
  const none = new Map();
  memory.exec('BEGIN');
  for (const ev of events.iterate()) applyEvent(memory, vq, ev, none);
  memory.exec('COMMIT');
  return { did: 'applied' };
}

// search index is kept in goes by that index.
const things = (schema) => {
  const of = new Map(VIEW_TABLES.map((t) => [t, []]));
  for (const x of memory.prepare(`SELECT type, name, tbl_name, sql FROM ${schema}.sqlite_master ORDER BY name`).all()) {
    const t = of.has(x.tbl_name) ? x.tbl_name : BIG.find((b) => x.tbl_name.startsWith(`${b}_`));
    if (t) of.get(t).push([x.type, x.name, x.sql]);
  }
  return of;
};
function otherwiseMade() {
  const [now, there] = [things('main'), things('log')];
  return VIEW_TABLES.filter((t) => JSON.stringify(now.get(t)) !== JSON.stringify(there.get(t)));
}
function finish({ worked, scratch }) {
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
  const fill = [...new Set([...changed, ...other])].filter((t) => !BIG.includes(t));
  if (fill.length && scratch) {
    memory.exec('DETACH log');
    for (const t of BIG) memory.exec(`DELETE FROM ${t}`);
    memory.exec(`VACUUM INTO '${scratch.replaceAll("'", "''")}'`);
  }
  return { did: 'rest', digests, sums, changed, fill, other: other.filter((t) => BIG.includes(t)), made: fill.length && scratch ? scratch : null };
}

const all = { log, table, rest, finish };
parentPort.on('message', (job) => parentPort.postMessage(all[job.do](job)));
parentPort.postMessage({ did: 'up' });
