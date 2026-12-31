// What is worked out of a large film, kept beside the records so that a start does not begin with nothing. To read everything that was
// measured in 3,500 clips takes seconds, and all of it was known when cut0 was stopped. So it is put down in a table, with the event it was
// true at, and after a start it is taken up a few clips at a time, with whoever asks answered in between. What the log brought since is read by
// the same steps as while cut0 runs. Where nothing is put down yet, where cut0 itself is another one, or where much came since, it is worked out on
// a thread of its own (kept-over-worker.mjs), and whoever asks of the film waits for that, and not everybody.
//
// What is put down is only what the records of the film say already, for each reader apart: the person's, and one for each kind of agent, by the
// classes it may have and the films it hears of. It holds what is said and seen in the clips, so what is held back, no longer shared or taken
// out of the film is gone from the table with that same write (the triggers below, which hold for every program that writes the records).
// And nothing of it is believed: each clip is looked at against the holds and the clips of this moment before anybody is told of it.
//
//   filmReady(store, project, kind)     waits until what is known of the film is there to be asked, in turns. Costs nothing after the first time
//   readyAhead(store, { signal })       the same for all films soon after a start, the one something happened in last first
//   takeUp(store, project, kinds)       a generator: takes up what is put down. true where that will do for a start
//   putDown(store, project, kinds, give)  in the thread: what is not in the table as it is now
//   keptClocks, keepClocks               how the clocks of the cameras lie to each other, by the clips they were heard in
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import v8 from 'node:v8';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { clipsOut } from './clips-out.mjs';
import { facesUpTo, facesWere } from './faces-read.mjs';
import { entryAgain, entryPlain, profileMarks, profilesMade, profilesThere, projectClipProfiles, putProfiles } from './footage/profile-cache.mjs';
import { recordUnderHold } from './holds.mjs';
import { madeTables } from './link-verdicts.mjs';
import { roomAhead } from './memory-kept.mjs';
import { keptOver, whenForgotten } from './newest.mjs';
import { within } from './own-film.mjs';
import { turn } from './turns.mjs';

const WORKER = new URL('./kept-over-worker.mjs', import.meta.url); const HEAP_MB = 3072; const THREAD_MS = 600000;
// A film with fewer clips is read in one go before anybody notices.
export const LARGE = 150;
// Read on by cut0 itself after a start: up to so many clips something was found in since, and so many events.
const FEW_CLIPS = 150; const MANY_SINCE = 40; const AGAIN_MS = 1200000; const FEW_EVENTS = 20000;
const CLIPS_A_STEP = 25; const STEP_MS = 30;

const TABLE = `CREATE TABLE IF NOT EXISTS kept_over (project TEXT NOT NULL, what TEXT NOT NULL, part TEXT NOT NULL, value BLOB NOT NULL, PRIMARY KEY (project, what, part));
CREATE INDEX IF NOT EXISTS kept_over_part ON kept_over (part);`;
// profiles of agents: every kind but the person's.
const OF_AGENTS = "what LIKE 'clips %' AND what <> 'clips O'";
const AT_ONCE = `CREATE TRIGGER IF NOT EXISTS kept_over_held AFTER INSERT ON events WHEN NEW.kind = 'hold' BEGIN DELETE FROM kept_over WHERE part = NEW.about_asset; END;
CREATE TRIGGER IF NOT EXISTS kept_over_shared AFTER INSERT ON events WHEN NEW.kind = 'setting' AND json_extract(NEW.payload, '$.name') LIKE 'share.%'
  BEGIN DELETE FROM kept_over WHERE ${OF_AGENTS} AND (NEW.project IS NULL OR NEW.project = '*' OR project = NEW.project); END;
CREATE TRIGGER IF NOT EXISTS kept_over_out AFTER INSERT ON clips_out BEGIN DELETE FROM kept_over WHERE project = NEW.project; END;
CREATE TRIGGER IF NOT EXISTS kept_over_in AFTER DELETE ON clips_out BEGIN DELETE FROM kept_over WHERE project = OLD.project; END;`;
const tables = new WeakSet();
function table(store) {
  const { db } = store;
  if (!tables.has(db)) { madeTables(store, TABLE); if (!store.readOnly) db.exec(AT_ONCE); tables.add(db); }
  return db;
}
// What is kept in memory of a film is gone (newest.mjs): whoever asks next waits for it as after a start. Where it was found wrong, what is put
// down of it was made from the same, and goes too. Where only the room was needed, that is what it is read again from.
whenForgotten((db, project, { room }) => {
  if (project === null) { readiness.delete(db); looked.delete(db); }
  else { readiness.get(db)?.delete(project); for (const k of [...(looked.get(db)?.keys() ?? [])]) if (k.startsWith(`${project}\0`)) looked.get(db).delete(k); }
  if (room || !tables.has(db)) return;
  try { if (project === null) db.exec('DELETE FROM kept_over'); else db.prepare('DELETE FROM kept_over WHERE project = ?').run(project); } catch { /* one that may only read */ }
});

const pack = (v) => zlib.zstdCompressSync(v8.serialize(v), { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } });
const open = (b) => v8.deserialize(zlib.zstdDecompressSync(b));

// ---------- whether it still holds ----------

// The program that made it, by every line of what the thread that works it out reads in (kept-over-worker.mjs): another cut0 may work the same out
// otherwise, and one that is new elsewhere alone does not.
let program = null; let marked = null;
export const programMark = () => (program ??= (async () => {
  const hash = crypto.createHash('sha256').update(process.version); const read = new Map(); let next = [fileURLToPath(new URL('./kept-over-worker.mjs', import.meta.url))];
  while (next.length) {
    const texts = await Promise.all(next.map(async (f) => { read.set(f, null); return [f, await fs.readFile(f, 'utf8').catch(() => '')]; })); const more = new Set();
    for (const [f, text] of texts) { read.set(f, text); for (const m of text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*(['"])(\.{1,2}\/[^'"\n]+)\1/g)) { const g = path.resolve(path.dirname(f), m[2]); if (!read.has(g)) more.add(g); } }
    next = [...more];
  }
  const src = path.dirname(fileURLToPath(import.meta.url)); for (const f of [...read.keys()].sort()) hash.update(path.relative(src, f)).update(read.get(f));
  return (marked = hash.digest('hex').slice(0, 24));
})());


const HEAD = 'head';
const outOf = (store, project) => crypto.hash('sha256', [...clipsOut(store.db, project)].sort().join(' '), 'hex').slice(0, 16);
function headOf(store, project, mark) {
  const row = table(store).prepare('SELECT value FROM kept_over WHERE project = ? AND what = ? AND part = ?').get(project, HEAD, '');
  if (!row) return null;
  try {
    const head = open(row.value);
    const there = store.db.prepare('SELECT hash FROM events WHERE id = ?').get(head.id);
    return head.mark === mark && there?.hash === head.hash && head.out === outOf(store, project) ? head : null;
  } catch { return null; }
}
// Whether little came since: then it is read on from there without a thread. The second goes by what was found in each clip, which is taken up by then.
const fewEvents = (store, head) => store.head().id - head.id <= FEW_EVENTS;
function little(store, project, head) {
  const { facesKey, assetKey, holdKey } = profileMarks(store, project);
  if (facesKey !== head.marks.facesKey || assetKey !== head.marks.assetKey || holdKey !== head.marks.holdKey) return false;
  return clipsSince(store, project, head) <= FEW_CLIPS;
}
const clipsSince = (store, project, head) => store.db.prepare("SELECT count(DISTINCT about_asset) AS n FROM events WHERE id > ? AND project = ? AND kind = 'observation'").get(head.id, project).n;

// ---------- taken up ----------

const fromDisk = new WeakSet();
const clipsOf = (kind) => `clips ${kind}`;
// anyway: also where much came since, or a kind of reader is not there: for the thread, and after it was at it.
export function* takeUp(store, project, kinds, mark, { anyway = false } = {}) {
  const head = headOf(store, project, mark); if (!head) return false; const { db } = store; const there = db.prepare('SELECT count(*) AS n FROM kept_over WHERE project = ? AND what = ?');
  // The rows of clips that were held back since are gone, and of readers who may have less since all of them.
  const has = (kind) => !!head.kinds[kind] && there.get(project, clipsOf(kind)).n >= head.kinds[kind].clips - FEW_CLIPS;
  if (!anyway && (!kinds.every((k) => profilesThere(store, project, k) || has(k)) || !fewEvents(store, head))) return false;
  const parts = db.prepare('SELECT part, value FROM kept_over WHERE project = ? AND what = ? AND part > ? ORDER BY part LIMIT ?');
  for (const t of keptOver()) {
    if (!head.things.includes(t.name) || t.films(db).get(project)?.id >= head.id) continue; let value = null;
    for (let at = ''; ;) { const [row] = parts.all(project, t.name, at, 1); if (!row) break; at = row.part; value = t.disk.add(value, open(row.value)); yield; }
    if (value !== null) t.put(store, project, { id: head.id, hash: head.hash, value });
  }
  if (kinds.some((k) => !profilesThere(store, project, k))) facesWere(store, project, head.faces);
  if (!anyway && !little(store, project, head)) return false;
  for (const kind of kinds) {
    if (profilesThere(store, project, kind) || !has(kind)) continue; const what = clipsOf(kind); const entries = new Map(); const { marks } = head.kinds[kind];
    for (let at = '!'; ;) {
      const rows = parts.all(project, what, at, CLIPS_A_STEP); if (!rows.length) break; at = rows.at(-1).part;
      for (const r of rows) { const e = entryAgain(open(r.value)); fromDisk.add(e); entries.set(r.part, e); } yield;
    }
    putProfiles(store, project, kind, { marks: open(marks), entries });
  }
  return true;
}

// Whoever asks for that kind (profile-cache.mjs profileKind): the classes it may have, and the films it hears of.
export function asKind(store, kind, fn) {
  const shown = (about) => !about?.asset || recordUnderHold(about, store.heldOf(about.asset));
  if (kind === 'O') return fn({ owner: true, seen: () => true, shown: () => true });
  const [d, p, words] = [...kind.slice(0, 3)].map((x) => x === '1'); const films = kind.length > 3 ? kind.slice(3).split('\0') : null; const run = films?.length > 1 && films.at(-1) === 'run'; if (run) films.pop();
  return within(films, () => fn({ owner: false, seen: (_, cls) => (cls === 'D' ? d : cls === 'P' && p), speechSeen: (_, cls) => (cls === 'D' ? d : cls === 'P' && words), shown }), { run });
}

// ---------- the clocks of the cameras ----------

const CLOCKS = 'clocks'; const MOST_CLOCKS = 12; const clocksMade = new WeakMap(); const nameOf = (key) => crypto.hash('sha256', key, 'hex').slice(0, 32);
export function keptClocks(store, project, key) {
  if (!marked || !tables.has(store.db)) return null;
  const row = store.db.prepare('SELECT value FROM kept_over WHERE project = ? AND what = ? AND part = ?').get(project, CLOCKS, nameOf(key)); if (!row) return null;
  try { const kept = open(row.value); return kept.mark === marked ? kept : null; } catch { return null; }
}
export function keepClocks(store, project, key, { cameras, at }) {
  if (!marked || !tables.has(store.db)) return; const row = [CLOCKS, nameOf(key), pack({ mark: marked, cameras, at })];
  if (store.readOnly) { clocksMade.set(store.db, [...(clocksMade.get(store.db) ?? []), row]); return; }
  store.db.prepare('INSERT OR REPLACE INTO kept_over (project, what, part, value) VALUES (?, ?, ?, ?)').run(project, ...row);
  store.db.prepare('DELETE FROM kept_over WHERE project = ? AND what = ? AND rowid NOT IN (SELECT rowid FROM kept_over WHERE project = ? AND what = ? ORDER BY rowid DESC LIMIT ?)').run(project, CLOCKS, project, CLOCKS, MOST_CLOCKS);
}

// ---------- put down ----------

// In the thread, after everything was asked for once: { rows: [[what, part, value]], gone: [[what, part]] } a few at a time, the head last.
export function putDown(store, project, kinds, mark, give) {
  const { db } = store; const at = db.prepare('SELECT id, hash FROM events ORDER BY id DESC LIMIT 1').get(); const had = headOf(store, project, mark);
  const head = { mark, ...at, out: outOf(store, project), faces: facesUpTo(store, project), marks: profileMarks(store, project), things: [], kinds: { ...had?.kinds } };
  // Until all of it is there nothing says that it is.
  give(had ? { gone: [[HEAD, '']] } : { all: true });
  for (const t of keptOver()) {
    const now = t.films(db).get(project); if (!now) continue; head.things.push(t.name); if (had?.things.includes(t.name) && now.putAt === now.id) continue;
    give({ gone: [[t.name, null]] }); t.disk.parts(now.value).forEach((x, i) => give({ rows: [[t.name, String(i).padStart(6, '0'), pack(x)]] }));
  }
  const there = db.prepare('SELECT part FROM kept_over WHERE project = ? AND what = ?');
  for (const kind of kinds) {
    const made = profilesMade(store, project, kind); if (!made) continue; const what = clipsOf(kind); head.kinds[kind] = { marks: pack(made.marks), clips: made.entries.size };
    const old = new Set(had ? there.all(project, what).map((r) => r.part) : []); let rows = [];
    for (const [id, e] of made.entries) {
      const same = old.delete(id) && fromDisk.has(e); if (same) continue; rows.push([what, id, pack(entryPlain(e))]);
      if (rows.length === CLIPS_A_STEP) { give({ rows }); rows = []; }
    }
    if (rows.length) give({ rows }); if (old.size) give({ gone: [...old].map((id) => [what, id]) });
  }
  give({ rows: [...(clocksMade.get(db) ?? []), [HEAD, '', pack(head)]] });
}
// What the thread hands over, written by the cut0 that writes the records. from: the last event it had read.
function write(store, project, { all = false, rows = [], gone = [] }, from) {
  const db = table(store);
  store.atomic(() => {
    if (all) db.prepare('DELETE FROM kept_over WHERE project = ?').run(project);
    for (const [what, part] of gone) db.prepare(`DELETE FROM kept_over WHERE project = ? AND what = ?${part === null ? '' : ' AND part = ?'}`).run(project, what, ...(part === null ? [] : [part]));
    if (!rows.length) return;
    // Held back, shared no longer or taken out while the thread was reading: that is not put down after all.
    const held = new Set(db.prepare("SELECT about_asset AS asset FROM events WHERE id > ? AND kind = 'hold'").all(from).map((r) => r.asset));
    const put = db.prepare('INSERT OR REPLACE INTO kept_over (project, what, part, value) VALUES (?, ?, ?, ?)');
    for (const [what, part, value] of rows) if (!held.has(part)) put.run(project, what, part, value);
  });
}

// ---------- who asks ----------

export async function inSteps(steps, signal = null) {
  let t = performance.now();
  for (;;) { const x = steps.next(); if (x.done) return x.value; if (performance.now() - t > STEP_MS) { await turn(); if (signal?.aborted) return true; t = performance.now(); } }
}
function onThread(store, project, kinds, mark, signal) {
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER, { workerData: { file: store.db.location(), project, kinds, mark }, resourceLimits: { maxOldGenerationSizeMb: HEAP_MB } }); w.unref(); let from = 0;
    const end = (go, v) => { clearTimeout(timer); signal?.removeEventListener('abort', gone); w.removeAllListeners(); w.on('error', () => {}); w.terminate().then(() => go(v)); }; const gone = () => end(resolve, false);
    const timer = setTimeout(() => end(reject, new Error('it took too long')), THREAD_MS); timer.unref(); signal?.addEventListener('abort', gone, { once: true });
    w.on('message', (m) => { try { if (m.error) end(reject, new Error(m.error)); else if (m.done) end(resolve, true); else if (m.from !== undefined) ({ from } = m); else { write(store, project, m.give, from); w.postMessage('on'); } } catch (e) { end(reject, e); } });
    w.once('error', (e) => end(reject, e)); w.once('exit', (code) => end(reject, new Error(`the thread ended with ${code}`)));
  });
}
const readiness = new WeakMap();
// Who asked of it last, the person among them: of a large film each of them takes some 35 MB.
const kindsOf = (store, project) => (tables.has(store.db) ? store.db.prepare("SELECT what FROM kept_over WHERE project = ? AND what LIKE 'clips %' GROUP BY what ORDER BY max(rowid) DESC LIMIT 3").all(project).map((r) => r.what.slice(6)) : []);
const large = (store, project) => store.db.prepare('SELECT count(DISTINCT asset) AS n FROM asset_paths WHERE project = ?').get(project).n >= LARGE;
export async function filmReady(store, project, kind = 'O', { signal = null, log = () => {} } = {}) {
  if (typeof project !== 'string' || !store.db.location()) return; let of = readiness.get(store.db); if (!of) readiness.set(store.db, (of = new Map()));
  let film = of.get(project); const done = (k) => film.kinds.has(k); if (film && done('O') && done(kind)) return;
  if (!film) { if (!store.getProject(project) || !large(store, project)) return; of.set(project, (film = { kinds: new Set(), last: Promise.resolve() })); }
  await (film.last = film.last.then(async () => {
    if ((done('O') && done(kind)) || signal?.aborted) return; const mark = await programMark(); const kinds = [...new Set(['O', kind])];
    try {
      table(store);
      if (!await inSteps(takeUp(store, project, kinds, mark), signal)) {
        // Who asked of it before is likely to ask again.
        if (await onThread(store, project, [...new Set([...kinds, ...kindsOf(store, project)])], mark, signal)) await inSteps(takeUp(store, project, kinds, mark, { anyway: true }), signal);
      }
      for (const k of kinds) { await turn(); if (signal?.aborted) return; asKind(store, k, (reader) => projectClipProfiles(store, project, reader)); }
    } catch (e) { log(`what is known of ${project} is read by cut0 itself, for what is kept of it could not be: ${e.message}`); }
    for (const k of kinds) film.kinds.add(k);
  }));
}
// While cut0 runs and clips are being read, what is put down falls behind, and the next start would have to work all of it out again. So where
// something was found in many clips since, the thread puts it down once more. Says of which films.
export async function putAgain(store, { signal = null, log = () => {} } = {}) {
  const done = []; const mark = await programMark();
  for (const project of [...(readiness.get(store.db)?.keys() ?? [])]) {
    if (signal?.aborted) break; const head = headOf(store, project, mark); if (!head || clipsSince(store, project, head) < MANY_SINCE) continue;
    try { if (await onThread(store, project, [...new Set(['O', ...kindsOf(store, project)])], mark, signal)) done.push(project); } catch (e) { log(`what is known of ${project} could not be put down again: ${e.message}`); }
  }
  return done;
}
export function keepPutDown(store, { signal, log }) {
  let at = false; const timer = setInterval(async () => { if (at) return; at = true; try { await putAgain(store, { signal, log }); } catch { /* the next start works it out */ } finally { at = false; } }, AGAIN_MS);
  timer.unref(); signal.addEventListener('abort', () => clearInterval(timer), { once: true });
}
// What an answer about the whole film is put together from, once by itself before the first of them: each piece is kept, and others are answered
// in between. run: how the reader reads, for a chat (door-graph.mjs as).
const looked = new WeakMap();
export async function lookedOver(store, project, steps, { key = 'O', run = (fn) => fn(), later = false } = {}) {
  let of = looked.get(store.db); if (!of) looked.set(store.db, (of = new Map())); const name = `${project}\0${key}`;
  if (!readiness.get(store.db)?.has(project)) return;
  const had = of.get(name); if (had && !later) had.later = false;
  if (!had) {
    const mine = { later }; of.set(name, mine);
    mine.done = (async () => {
      const list = run(() => steps(store, project));
      for (;;) { const t = performance.now(); if (run(() => list.next()).done) return; if (performance.now() - t > 5) await turn(mine.later); }
    })().catch(() => { /* said by whoever asks for it */ });
  }
  await of.get(name).done;
}
export async function readyAhead(store, { signal, log = () => {}, room = roomAhead, first = async () => {}, then = async () => {} }) {
  const last = store.db.prepare("SELECT max(id) AS id FROM events WHERE project = ? AND class <> 'N'");
  const films = store.db.prepare('SELECT id FROM projects').all().map(({ id }) => ({ id, at: last.get(id).id ?? 0 })).sort((a, b) => b.at - a.at);
  for (const { id } of films) {
    // The film something happened in last is always read. The others are where that leaves room, and else once they are asked for.
    if (signal.aborted || (id !== films[0].id && !room())) return;
    try {
      await first(id); await filmReady(store, id, 'O', { signal, log });
      // A chat that asked of the film something happened in last is likely to ask again.
      if (id === films[0].id) for (const kind of kindsOf(store, id)) { await filmReady(store, id, kind, { signal, log }); await then(id, kind); }
      await then(id, 'O');
    } catch { return; }
    await turn();
  }
}
