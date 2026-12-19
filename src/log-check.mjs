// Looking at an event log from outside the daemon: where it ends, which key made which of its events,
// where it was changed, and whether a newer cut0 wrote it.
//
// Nothing here changes a log. Databases are opened read-only, and one that was closed cleanly as an
// immutable file, so not even SQLite's side files are made.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SCHEMA_KEYED } from './records.mjs';
import { VERSION, DAEMON } from './refusal.mjs';
import { COLS, ZERO, LOG_FORMAT, OWNER_KINDS, AGENT_KINDS, EXTRACTOR_KINDS, DAEMON_KINDS } from './store-schema.mjs';
import { chainPayload, digestRow, eventText, hashEvent, verifyChain } from './store-chain.mjs';

const ROW = `${COLS.join(', ')}, prev, hash`;
export const fileThere = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };

// A database opened to be read and nothing else. With one of SQLite's side files there a program has
// it open, or was killed, and the newest events may be beside it; without them the file is all there is.
export function openToRead(file) {
  if (fileThere(`${file}-wal`) || fileThere(`${file}-shm`)) return new DatabaseSync(file, { readOnly: true });
  const at = pathToFileURL(file);
  at.searchParams.set('immutable', '1');
  return new DatabaseSync(at, { readOnly: true });
}

// The ends of a log: its newest event, its first, the first and newest chained with a key, and the
// first of the newest chain when one was begun after a key was lost.
// Null when there is no log, or no event in it. Throws when the file cannot be read as a database.
export function logEnds(file) {
  if (!fileThere(file)) return null;
  const db = openToRead(file);
  try {
    const last = db.prepare(`SELECT ${ROW} FROM events ORDER BY id DESC LIMIT 1`).get();
    if (!last) return null;
    return {
      last, first: db.prepare(`SELECT ${ROW} FROM events ORDER BY id LIMIT 1`).get(),
      firstKeyed: db.prepare(`SELECT ${ROW} FROM events WHERE schema >= ${SCHEMA_KEYED} ORDER BY id LIMIT 1`).get() ?? null,
      lastKeyed: last.schema >= SCHEMA_KEYED ? last : db.prepare(`SELECT ${ROW} FROM events WHERE schema >= ${SCHEMA_KEYED} ORDER BY id DESC LIMIT 1`).get() ?? null,
      turn: db.prepare(`SELECT ${ROW} FROM events WHERE kind = 'chain' ORDER BY id DESC LIMIT 1`).get() ?? null,
    };
  } catch (e) {
    if (/no such table: events/.test(String(e?.message))) return null;
    throw e;
  } finally {
    db.close();
  }
}

// The hash of one event of a log, or null.
export function hashAt(file, id) {
  if (!fileThere(file)) return null;
  let db = null;
  try {
    db = openToRead(file);
    return db.prepare('SELECT hash FROM events WHERE id = ?').get(id)?.hash ?? null;
  } catch { return null; } finally { db?.close(); }
}

// Whether this key made this event.
export const keyMade = (key, row) => !!row && row.schema >= SCHEMA_KEYED && hashEvent(row.prev, row, key) === row.hash;

// Whether the log in a file holds together under this key: null when it does, else the number of the
// first event that shows it does not, or 0 when the file cannot be read.
export function chainBreak(file, key) {
  let db = null;
  try {
    db = openToRead(file);
    const rows = db.prepare(`SELECT ${ROW} FROM events WHERE id > ? ORDER BY id`);
    rows.setReturnArrays(true);
    const r = verifyChain(db, rows, crypto.createSecretKey(key), null);
    return r.ok ? null : r.bad;
  } catch { return 0; } finally { db?.close(); }
}

// The event that began a new chain after a key was lost, when what it says of all the events before it is
// true: { id, time }, or null. No key is asked, so it says where a chain began and proves nothing.
export function turnHolds(file) {
  let db = null;
  try {
    db = openToRead(file);
    const turn = db.prepare("SELECT id, time, payload FROM events WHERE kind = 'chain' ORDER BY id DESC LIMIT 1").get();
    if (!turn) return null;
    const rows = db.prepare(`SELECT ${ROW} FROM events WHERE id < ? ORDER BY id`);
    rows.setReturnArrays(true);
    const digest = crypto.createHash('sha256');
    for (const row of rows.iterate(turn.id)) digestRow(digest, row);
    return chainPayload(turn.payload)?.digest === digest.digest('hex') ? { id: turn.id, time: turn.time } : null;
  } catch { return null; } finally { db?.close(); }
}

// ---------- a log a newer cut0 wrote ----------

// Every kind of event this cut0 can read. No kind was ever taken away, so an event of any other kind
// was written by a later cut0.
const KNOWN_KINDS = [...new Set([...OWNER_KINDS, ...AGENT_KINDS, ...EXTRACTOR_KINDS, ...DAEMON_KINDS, 'step'])];
const listed = KNOWN_KINDS.map((k) => `'${k}'`).join(', ');

// What a log holds that this cut0 would skip or misread, in words, or null: an event of a kind it does
// not know, of a later chain, or a later format noted in the log. Nothing is changed. after: an event
// up to which the log is known to hold none, so a start need not read all of it again. A file that
// cannot be read is null here: what opens it next says so.
export function newerLog(file, { after = 0, format = LOG_FORMAT } = {}) {
  if (!fileThere(file)) return null;
  let db = null;
  try {
    db = openToRead(file);
    if (!db.prepare(`SELECT 1 FROM events WHERE id > ? AND (schema > ${SCHEMA_KEYED} OR kind NOT IN (${listed}) OR kind = 'log_format') LIMIT 1`).get(after)) return null;
    const noted = notedFormat(db);
    const unknown = db.prepare(`SELECT kind, count(*) AS events, min(id) AS first FROM events WHERE kind NOT IN (${listed}) GROUP BY kind ORDER BY first`).all();
    const chain = db.prepare('SELECT max(schema) AS v FROM events').get().v;
    const holds = [
      ...unknown.slice(0, 3).map((u) => `${u.events} ${u.events === 1 ? 'event' : 'events'} of the kind "${u.kind}" (first at event ${u.first})`),
      ...(unknown.length > 3 ? [`${unknown.length - 3} more kinds`] : []),
      ...(noted?.format > format ? [`events in format ${noted.format}, where this cut0 reads up to ${format}`] : []),
      ...(chain > SCHEMA_KEYED ? [`a chain of version ${chain}, where this cut0 knows up to ${SCHEMA_KEYED}`] : []),
    ];
    if (!holds.length) return null;
    const by = (noted?.format > format ? noted.version : null)
      ?? db.prepare("SELECT actor_version AS v FROM events WHERE actor_type = 'daemon' AND actor_version IS NOT NULL ORDER BY id DESC LIMIT 1").get()?.v ?? null;
    const who = !by ? `a newer cut0 than this one, which is version ${VERSION}` : by === VERSION ? `a newer cut0 than this one (both are numbered ${VERSION})` : `a newer cut0, version ${by}, and this one is version ${VERSION}`;
    return `the log was written by ${who}. It holds what this one cannot read: ${holds.join(', ')}.`;
  } catch { return null; } finally { db?.close(); }
}

// The newest format noted in a log: { format, version }, or null.
function notedFormat(db) {
  try {
    const p = JSON.parse(db.prepare("SELECT payload FROM events WHERE kind = 'log_format' ORDER BY id DESC LIMIT 1").get().payload);
    return Number.isInteger(p.format) ? { format: p.format, version: typeof p.version === 'string' ? p.version : null } : null;
  } catch { return null; }
}

export function noteFormat(store, { format = LOG_FORMAT, version = VERSION } = {}) {
  if (format <= 1) return;
  if (!(notedFormat(store.db)?.format >= format)) store.appendEvents([{ env: { ...DAEMON, class: 'N' }, kind: 'log_format', payload: { format, version } }]);
}

// ---------- which key made which events ----------

// Reads a whole log once and says, stretch by stretch, what proves its events:
//   by: the index in `keys` of the key that made them; 'hash' for events from before there was a key,
//       whose own SHA-256 is right; 'kept' for events before a new chain (the chain event's digest of
//       them is right, under a key cut0 has); 'none' when no key cut0 has made them; 'changed' when
//       they are certainly not as they were written.
// brokenAt is the first event that does not follow the one before it. digest is over every event.
export function surveyLog(db, keys, { onEvents = null } = {}) {
  const stmt = db.prepare(`SELECT ${ROW} FROM events ORDER BY id`);
  stmt.setReturnArrays(true);
  const secrets = keys.map((k) => crypto.createSecretKey(k));
  let runs = [];
  let brokenAt = null;
  let keyed = false;
  let n = 0;
  let prev = ZERO;
  let last = 0;
  const digest = crypto.createHash('sha256');
  for (const row of stmt.iterate()) {
    const [id, , schema, kind] = row;
    const rowPrev = row[17];
    const hash = row[18];
    if (brokenAt === null && (id !== n + 1 || rowPrev !== prev)) brokenAt = id;
    n = id;
    const text = eventText(rowPrev, row.slice(0, 17));
    let by = 'changed';
    if (schema >= SCHEMA_KEYED) {
      keyed = true;
      const made = (i) => crypto.createHmac('sha256', secrets[i]).update(text).digest('hex') === hash;
      by = 'none';
      for (let i = 0; i < secrets.length; i++) {
        const k = (last + i) % secrets.length;
        if (made(k)) { by = k; last = k; break; }
      }
    } else if (!keyed && crypto.hash('sha256', text, 'hex') === hash) by = 'hash';
    if (kind === 'chain' && typeof by === 'number') {
      if (chainPayload(row[16])?.digest === digest.copy().digest('hex') && rowPrev === prev) {
        runs = [{ from: 1, to: id - 1, by: 'kept' }];
        brokenAt = null;
      }
    }
    const run = runs.at(-1);
    if (run && run.by === by) run.to = id;
    else runs.push({ from: id, to: id, by });
    digestRow(digest, row);
    prev = hash;
    if (onEvents && n % 50000 === 0) onEvents(n);
  }
  return { events: n, head: prev, runs, brokenAt, digest: digest.digest('hex') };
}

// What a survey says about the log as a whole:
//   empty    there is nothing in it
//   whole    one key made every event that has one, and nothing is out of place
//   changed  it was changed outside the daemon, at: the first event that shows it
//   lost     the first `to` events with a key were made with one cut0 does not have
//   two      every event is proven, but by more than one key, so no start can check it with one
export function verdictOf(s) {
  if (!s.events) return { state: 'empty' };
  const changed = s.runs.find((r) => r.by === 'changed');
  const at = Math.min(changed?.from ?? Infinity, s.brokenAt ?? Infinity);
  if (at !== Infinity) return { state: 'changed', at };
  const keyed = s.runs.filter((r) => r.by !== 'hash' && r.by !== 'kept');
  if (!keyed.length) return { state: 'whole', key: null };
  const seen = new Set();
  for (const [i, r] of keyed.entries()) {
    // The same key before and after a stretch no key fits, or a stretch no key fits after one that
    // does: those events were changed, or written by something else than cut0.
    if (typeof r.by === 'number' && seen.has(r.by)) return { state: 'changed', at: keyed[i - 1].from };
    if (r.by === 'none' && i > 0) return { state: 'changed', at: r.from };
    if (typeof r.by === 'number') seen.add(r.by);
  }
  if (keyed[0].by === 'none') return { state: 'lost', from: keyed[0].from, to: keyed[0].to, key: typeof keyed.at(-1).by === 'number' ? keyed.at(-1).by : null };
  if (seen.size > 1) return { state: 'two', key: keyed.at(-1).by };
  return { state: 'whole', key: keyed[0].by };
}
