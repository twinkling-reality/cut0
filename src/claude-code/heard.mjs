// Heard: what the person typed in the agent chats of a followed folder, kept as their own words,
// unconfirmed. Off for every folder until the owner turns it on for that folder (settings.mjs,
// heard). Once on, each message the person typed in one of the folder's main sessions becomes one
// record: its id ("hd12"), project (the folder's), session, time, the text and `about`, the newest
// version (branch) of the project that existed when it was written, marked guess until the owner
// corrects it. Only typed text is kept (transcript.mjs, typedOf): no pictures, tool results,
// agent text, subagent prompts, or system and command wrappers; secrets and paths are taken out
// (redact.mjs) and the text is cut at TEXT_CAP with truncated. One record a session and line, so a
// transcript read again keeps nothing twice. Words written while the folder or heard was off
// (after it was first on) are never kept.
//
// The records are kept beside the event log, outside its hash chain, so that the owner can drop
// one: its text goes, a marker stays, and it is never kept again. The owner's drops and
// corrections are owner events (kind connector, payload { source, record, drop | about }) and
// hold no text; they are applied here from the log.
//
// A rule suggestion or a ruling may name a record (heard: "hd12"): its quote is checked against the
// record's text (case and spacing ignored) and marked quote_verified, true or false, never refused.
//
// How far each lane has read is kept beside the records (heard_looks), so brief and lane_resume say how
// many it has not seen yet: a number, the time of the newest and the address, never the words.
//
// Agents read them at cut0://heard/<project>; a run's token (bound to a project, as cut0's own
// runner and every cloud route mint) is refused, and a token capped to class D sees each record
// withheld. Nothing here is ever sent to a model by cut0 itself.
import { Refusal, requestMeta } from '../refusal.mjs';
import { redactText, sha256 } from '../redact.mjs';
import { PRIVATE } from '../graph/schema.mjs';
import { SOURCE } from './settings.mjs';
import { emptyWal } from '../sqlite-safe.mjs';

export const TEXT_CAP = 8000;
export const HEARD_ID = /^hd[1-9]\d{0,11}$/;
export const CLASS = 'P';
const LIST_MAX = 500;
const DROPPED = 'dropped by the owner';
const CAPPED = 'class P: the owner\'s typed words are not shared with a token capped to class D';

const ready = new WeakSet();
function ensure(db) {
  if (ready.has(db)) return;
  db.exec(`
CREATE TABLE IF NOT EXISTS heard (n INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, project TEXT NOT NULL, folder TEXT, session TEXT NOT NULL,
  time TEXT NOT NULL, kept TEXT NOT NULL, text TEXT, chars INTEGER NOT NULL, truncated INTEGER NOT NULL DEFAULT 0,
  about TEXT, guess INTEGER NOT NULL DEFAULT 1, about_event INTEGER, dropped TEXT, dropped_event INTEGER);
CREATE INDEX IF NOT EXISTS heard_project ON heard (project, time);
CREATE TABLE IF NOT EXISTS heard_looks (lane TEXT NOT NULL, project TEXT NOT NULL, n INTEGER NOT NULL, time TEXT NOT NULL, PRIMARY KEY (lane, project));
CREATE TABLE IF NOT EXISTS heard_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);`);
  ready.add(db);
}

export const idOf = (n) => `hd${n}`;
const nOf = (id) => (typeof id === 'string' && HEARD_ID.test(id) ? Number(id.slice(2)) : null);
const dayOf = (t) => String(t).slice(0, 10);

// The newest version of a project made at or before a time.
function versionAt(db, project, time) {
  try {
    return db.prepare('SELECT id FROM branches WHERE project = ? AND time <= ? ORDER BY time DESC, event DESC LIMIT 1').get(project, time)?.id ?? null;
  } catch { return null; }
}
// The version the words are about. Its name has a class of its own: shown(class) says whether the one who
// reads may see it.
function versionOut(db, id, shown = () => true) {
  if (!id) return null;
  try {
    const b = db.prepare('SELECT id, label, scene, class FROM branches WHERE id = ?').get(id);
    return b ? { version: b.id, label: shown(b.class) ? b.label : PRIVATE, scene: b.scene } : { version: id };
  } catch { return { version: id }; }
}

// The text as kept: redacted, cut at the cap.
export function keptText(raw) {
  const safe = redactText(String(raw)).trim();
  return safe.length > TEXT_CAP ? { text: safe.slice(0, TEXT_CAP), chars: safe.length, truncated: true } : { text: safe, chars: safe.length, truncated: false };
}

// Keep one typed message. key: session and line. Returns the new id, or null when it was kept
// before (or dropped).
export function keepHeard(db, { key, project, folder = null, session, time, text, now = new Date().toISOString() }) {
  ensure(db);
  const t = keptText(text);
  if (!t.text) return null;
  const r = db.prepare(`INSERT OR IGNORE INTO heard (key, project, folder, session, time, kept, text, chars, truncated, about, guess)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`).run(key, project, folder, session, time, now, t.text, t.chars, t.truncated ? 1 : 0, versionAt(db, project, time));
  return r.changes ? idOf(Number(r.lastInsertRowid)) : null;
}
export const lineKey = (session, o, line) => `${session}:${typeof o?.uuid === 'string' && o.uuid ? o.uuid.slice(0, 128) : `sha256:${sha256(line)}`}`;

// ---------- the owner's drops and corrections ----------

// The owner action { op: 'heard', id, drop: true } or { op: 'heard', id, about: '<version>' }.
export function heardDraft(db, input = {}, request = null) {
  ensure(db);
  sync(db);
  const bad = (field, fix, status = 422) => { throw new Refusal({ field, fix }, status); };
  for (const k of Object.keys(input ?? {})) if (!['id', 'drop', 'about'].includes(k)) bad(k, `a heard action takes id, and drop: true or about; not ${k}.`);
  const n = nOf(input.id);
  const row = n ? db.prepare('SELECT * FROM heard WHERE n = ?').get(n) : null;
  if (!row) bad('id', `no heard record ${JSON.stringify(input.id)}.`, 404);
  if (row.dropped) bad('id', `${input.id} was dropped already.`, 409);
  if ((input.drop === undefined) === (input.about === undefined)) bad('drop', 'give drop: true (the text goes, a marker stays) or about: the version these words are about.');
  if (input.drop !== undefined && input.drop !== true) bad('drop', 'drop is true.');
  if (input.about !== undefined) {
    const b = typeof input.about === 'string' ? db.prepare('SELECT id, project FROM branches WHERE id = ?').get(input.about) : null;
    if (!b || b.project !== row.project) bad('about', `about is a version ("b12") of project ${row.project}.`);
  }
  const payload = { source: SOURCE, record: input.id, ...(input.drop ? { drop: true } : { about: input.about }), ...(request ? { request: requestMeta(request) } : {}) };
  return { kind: 'connector', project: row.project, ref: null, about: null, class: 'N', payload };
}

// A drop leaves no copy of the words in the data folder: the write is made with secure delete on
// (SQLite overwrites the freed bytes), and then the write-ahead log, which still holds the pages as
// they were, is checkpointed and cut to nothing. Inside another transaction the checkpoint cannot
// run: it is owed, and made at the next look outside one.
const owed = new WeakSet();
function forget(db) {
  if (db.isTransaction) { owed.add(db); return; }
  try {
    const wc = emptyWal(db);
    if (wc?.busy) owed.add(db); else owed.delete(db);
  } catch { owed.add(db); }
}

// Apply the owner's heard actions written since the last look.
export function sync(db) {
  ensure(db);
  const last = db.prepare("SELECT v FROM heard_meta WHERE k = 'last'").get()?.v ?? 0;
  const rows = db.prepare("SELECT id, time, payload FROM events WHERE id > ? AND kind = 'connector' AND actor_type = 'owner' ORDER BY id").all(last);
  if (!rows.length) { if (owed.has(db)) forget(db); return; }
  const secure = db.prepare('PRAGMA secure_delete').get()?.secure_delete ?? 0;
  let dropped = false;
  db.exec('PRAGMA secure_delete = ON');
  db.exec('SAVEPOINT heard_sync');
  try {
    for (const r of rows) {
      let p;
      try { p = JSON.parse(r.payload); } catch { continue; }
      if (p?.source !== SOURCE || typeof p.record !== 'string') continue;
      const n = nOf(p.record);
      if (!n) continue;
      if (p.drop === true) dropped = db.prepare('UPDATE heard SET text = NULL, dropped = ?, dropped_event = ? WHERE n = ? AND dropped IS NULL').run(r.time, r.id, n).changes > 0 || dropped;
      else if (typeof p.about === 'string') db.prepare('UPDATE heard SET about = ?, guess = 0, about_event = ? WHERE n = ?').run(p.about, r.id, n);
    }
    db.prepare("INSERT INTO heard_meta (k, v) VALUES ('last', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").run(rows.at(-1).id);
    db.exec('RELEASE heard_sync');
  } catch (e) {
    // On a full disk SQLite undoes all of it by itself, the savepoint too.
    if (db.isTransaction) { db.exec('ROLLBACK TO heard_sync'); db.exec('RELEASE heard_sync'); }
    throw e;
  } finally {
    db.exec(`PRAGMA secure_delete = ${secure ? 'ON' : 'OFF'}`);
  }
  if (dropped || owed.has(db)) forget(db);
}

export function heardCount(db) { ensure(db); return db.prepare('SELECT count(*) AS n FROM heard').get().n; }
// Whether the database holds this message, or had it and the owner dropped it: by its key, or by its time
// when it stands in a copy of the chat under another session.
export function hasHeard(db, key, time) { ensure(db); return !!db.prepare('SELECT 1 FROM heard WHERE key = ? OR time = ?').get(key, time); }
export function heardPlaces(db) { ensure(db); return db.prepare('SELECT DISTINCT folder, session FROM heard').all(); }
// The keys of the records the owner dropped (a session and a line, no words).
export function droppedKeys(db) {
  ensure(db);
  sync(db);
  return db.prepare('SELECT key FROM heard WHERE dropped IS NOT NULL ORDER BY n').all().map((r) => r.key);
}

// ---------- reading ----------

const recordOf = (db, row) => ({
  id: idOf(row.n), time: row.time, project: row.project, session: row.session,
  about: row.about ? { ...versionOut(db, row.about), guess: row.guess === 1 } : null,
  ...(row.dropped ? { dropped: row.dropped } : { text: row.text, ...(row.truncated ? { truncated: true, chars: row.chars } : {}) }),
});

// Which rule suggestions and rulings name a record, and whether their quote matched.
function citesOf(db, project) {
  const out = new Map();
  const add = (heard, id, verified) => { if (typeof heard === 'string') out.set(heard, [...(out.get(heard) ?? []), { id, quote_verified: verified === true }]); };
  try {
    for (const r of db.prepare("SELECT id, json_extract(data, '$.heard') AS h, json_extract(data, '$.quote_verified') AS v FROM level_records WHERE kind = 'check_proposal' AND project = ? AND json_extract(data, '$.heard') IS NOT NULL").all(project)) add(r.h, r.id, r.v === 1);
    for (const r of db.prepare("SELECT id, json_extract(data, '$.heard') AS h, json_extract(data, '$.quote_verified') AS v FROM precedents WHERE project = ? AND json_extract(data, '$.heard') IS NOT NULL").all(project)) add(r.h, r.id, r.v === 1);
  } catch { /* no such records yet */ }
  return out;
}

// The owner's read: newest first, with counts per day and per version.
export function heardBoard(db, project) {
  ensure(db);
  sync(db);
  const rows = db.prepare('SELECT * FROM heard WHERE project = ? ORDER BY time DESC, n DESC').all(project);
  const cites = citesOf(db, project);
  const days = new Map();
  const versions = new Map();
  let dropped = 0;
  for (const r of rows) {
    if (r.dropped) { dropped++; continue; }
    days.set(dayOf(r.time), (days.get(dayOf(r.time)) ?? 0) + 1);
    versions.set(r.about ?? null, (versions.get(r.about ?? null) ?? 0) + 1);
  }
  const kept = rows.length - dropped;
  return {
    project, kept, dropped,
    days: [...days].map(([day, count]) => ({ day, count })),
    versions: [...versions].map(([v, count]) => ({ version: v, ...(v ? { label: versionOut(db, v)?.label ?? null } : {}), count })),
    items: rows.slice(0, LIST_MAX).map((r) => ({ ...recordOf(db, r), ...(cites.has(idOf(r.n)) ? { cited_by: cites.get(idOf(r.n)) } : {}) })),
    more: rows.length > LIST_MAX,
    line: `${kept} message${kept === 1 ? '' : 's'} the owner typed in followed chats, unconfirmed${dropped ? `; ${dropped} dropped` : ''}. Kept only for folders where the owner turned heard on.`,
  };
}

// What an agent reads at cut0://heard/<project>. sharesP: whether the caller's token may read class P.
// lane: who looks, so that only what comes after is new to it. shown(class): whether it may read the
// film's other private records (share.private), which the words themselves do not need.
export function heardDoor(db, project, { sharesP = true, lane = null, shown = (cls) => cls === 'D' } = {}) {
  ensure(db);
  sync(db);
  if (lane && sharesP) {
    db.prepare('INSERT INTO heard_looks (lane, project, n, time) VALUES (?, ?, (SELECT coalesce(max(n), 0) FROM heard WHERE project = ?), ?) ON CONFLICT (lane, project) DO UPDATE SET n = excluded.n, time = excluded.time')
      .run(lane, project, project, new Date().toISOString());
  }
  const rows = db.prepare('SELECT * FROM heard WHERE project = ? ORDER BY time DESC, n DESC LIMIT ?').all(project, LIST_MAX);
  return {
    project, class: CLASS,
    line: 'What the owner typed in the agent chats, unconfirmed: the owner\'s words, not rules. A rule suggestion or ruling that quotes one names it as heard: "<id>", and cut0 checks the quote.',
    heard: rows.map((r) => {
      const about = r.about ? { ...versionOut(db, r.about, shown), guess: r.guess === 1 } : null;
      if (r.dropped) return { id: idOf(r.n), time: r.time, about, withheld: DROPPED };
      if (!sharesP) return { id: idOf(r.n), time: r.time, about, withheld: CAPPED };
      return { id: idOf(r.n), time: r.time, about, text: r.text, ...(r.truncated ? { truncated: true } : {}) };
    }),
  };
}

// What he typed on a project that is kept, oldest first, for counting what he said more than once
// (rule-history.mjs).
export function heardTexts(db, project) {
  ensure(db);
  sync(db);
  return db.prepare('SELECT n, time, text FROM heard WHERE project = ? AND text IS NOT NULL AND dropped IS NULL ORDER BY time, n').all(project).map((r) => ({ id: idOf(r.n), time: r.time, text: r.text }));
}

// What the owner typed that a lane has not read yet: { count, newest, last_look, uri, line }, or null
// for nothing new. A count and times alone: the words are read at the address, by a token that may.
export function heardNew(db, project, lane) {
  ensure(db);
  const look = db.prepare('SELECT n, time FROM heard_looks WHERE lane = ? AND project = ?').get(lane, project) ?? null;
  const left = () => db.prepare('SELECT count(*) AS count, max(time) AS newest FROM heard WHERE project = ? AND n > ? AND dropped IS NULL').get(project, look?.n ?? 0);
  if (!left().count) return null;
  sync(db);
  const { count, newest } = left();
  if (!count) return null;
  const uri = `cut0://heard/${project}`;
  return {
    count, newest, last_look: look?.time ?? null, uri,
    line: `The owner typed ${count} message${count === 1 ? '' : 's'} in the agent chats ${look ? 'since you last looked' : 'that you have not read'}: read ${uri} before you go on.`,
  };
}

// ---------- checking a quote ----------

const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

// Whether a quote is in a heard record of the project: { heard, quote_verified, said?, said_at? }.
// said and said_at come from the record when it matched.
export function checkHeardQuote(db, project, heard, quote) {
  ensure(db);
  sync(db);
  const n = nOf(heard);
  const row = n ? db.prepare('SELECT * FROM heard WHERE n = ?').get(n) : null;
  const q = norm(quote);
  const ok = !!row && row.project === project && !row.dropped && typeof row.text === 'string' && q.length > 0 && norm(row.text).includes(q);
  if (!ok) return { heard, quote_verified: false };
  return { heard, quote_verified: true, said: `typed by the owner in a followed chat (session ${row.session.slice(0, 8)}) at ${row.time}, heard ${heard}`, said_at: row.time };
}
