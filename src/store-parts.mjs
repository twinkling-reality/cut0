// The check of a long log at a start, in parts: what store-chain.mjs does event by event (verifyChain,
// then rebuildViews), by several threads that only read.
//
// Nearly all of a long log is measurements: an event of kind "observation" makes rows of its own, and
// none that depends on another event. So each part of the log is read once, its hashes are checked, and
// the rows its measurements make go into the same order-free digest the tables are compared by
// (viewDigests). Every other event is applied, in order, to tables in memory. A part starts from the
// hash the event before it is stored with, which the part before it has checked. So what is told apart
// is what the one long pass tells apart, and tables that are as the log says are left as they are: they
// used to be made again each time, at a long log several times the size of the database.
//
// What is not as the log says is put right in one transaction (fillTables). The tables that hold no
// measurements are few rows, and are filled again from the ones in memory. One that measurements are in is
// filled from the rows the parts of the log make: the threads write them into files of their own, and they go
// in part after part, in the order of the log. An event that is not whole is told by its part, and the one
// pass says which it is, from the start of that part on. null means the long way for all of it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { BIG, NUMBERED, VIEWS, VIEW_TABLES, ZERO, makeIndexes } from './store-schema.mjs';
import { addSum, beforeFirst, digestsHash, sumText } from './store-chain.mjs';
import { hide, settleAll, show } from './clips-out.mjs';

// The events that measurements make, and how many events or rows are one part.
export const PART_KINDS = ['run', 'observation'];
const PART = 100000;
// A shorter log is read in one pass sooner than the threads are up.
export const PARTS_FROM = 50000;
// Each thread may write a file, and SQLite takes ten beside its own.
const MOST = 8;
const threadsFor = () => Math.max(2, Math.min(MOST, Math.floor(os.availableParallelism() / 2)));

const NONE = { n: 0, sum: 0n };
const ofBig = (fn) => Object.fromEntries(BIG.map((t) => [t, fn(t)]));
const partsOf = (total, size) => Array.from({ length: Math.ceil(total / size) }, (_, i) => [i * size + 1, Math.min(total, (i + 1) * size)]);
// What one thread writes the rows of its parts to, and the table in it for one part.
export const rowsFile = (made, n) => `${made}-${n}`;
export const rowsTable = (table, a) => `${table}_${a}`;
// The files such a check wrote, also those of a start that was cut off.
export function clearMade(made) {
  if (!made) return;
  try { for (const f of fs.readdirSync(path.dirname(made))) if (f.startsWith(path.basename(made)) && /^(-\d+)?(-journal)?$/.test(f.slice(path.basename(made).length))) fs.rmSync(path.join(path.dirname(made), f), { force: true }); } catch { /* nothing there */ }
}

// Threads with one job at a time each. does(jobs, took): the jobs in their order, each by whoever is free, or by
// the one it names (of); took(answer, thread, left) takes each answer and may change what is left. Resolves when
// nothing is left. The first jobs wait until every thread is up.
function crewOf(threads, workerData) {
  const idle = new Set();
  let now = null;
  let failed = null;
  const go = () => {
    if (!now || idle.size + now.running < workers.length) { if (now && failed) end(); return; }
    if (failed) { end(); return; }
    for (const w of [...idle]) {
      const i = now.left.findIndex((j) => (j.of ?? w) === w);
      if (i < 0) continue;
      const { of, ...job } = now.left.splice(i, 1)[0];
      idle.delete(w);
      now.running++;
      w.postMessage(job);
    }
    if (!now.running) end();
  };
  const end = () => { const { resolve, reject } = now; now = null; if (failed) reject(failed); else resolve(); };
  const fail = (e) => { failed ??= e; go(); };
  const workers = Array.from({ length: threads }, (_, i) => {
    const w = new Worker(new URL('./store-parts-worker.mjs', import.meta.url), { workerData: { ...workerData, n: i + 1 } });
    w.on('error', fail);
    w.on('exit', (code) => { if (code) fail(new Error(`a part of the check ended with ${code}`)); });
    w.on('message', (r) => {
      idle.add(w);
      // One that was still at work when another failed answers to nobody.
      if (r.did !== 'up' && now) {
        now.running--;
        try { now.took(r, w, now.left); } catch (e) { failed ??= e; }
      }
      go();
    });
    return w;
  });
  return {
    first: workers[0],
    // Every thread is there, and has nothing to do yet.
    ready: () => new Promise((resolve, reject) => { const look = () => { if (failed) reject(failed); else if (idle.size === workers.length) resolve(); else setTimeout(look, 5); }; look(); }),
    does: (jobs, took) => new Promise((resolve, reject) => { now = { left: [...jobs], running: 0, took, resolve, reject }; go(); }),
    end: () => Promise.all(workers.map((w) => w.terminate())),
  };
}

// Resolves to { events, head, keyed, changed, fill, again, rows, counts, made, digestHash } when every event is whole; to
// { bad: { id, hash, keyed } } when one is not: the last event before the part it is in, whole like all before
// it; and to null for the long way. changed names the tables that are not as the log says. fill are the small ones
// among them and those made in another way than now, again the ones measurements are in, with rows, by table: the
// parts [from, to, file] that they are filled from, and counts, how many there are. onStep as in verifyChain. made: the name that the files
// written for it begin with, or null when nothing may be written. onPinned(end): the log and the tables may be
// written to from here on, and what is checked is what they were at this moment; end() ends it early.
export async function checkInParts({ db, file, key, onStep = null, threads = threadsFor(), part = PART, from = PARTS_FROM, made = null, onPinned = null, log = () => {} }) {
  const last = db.prepare('SELECT id, hash, schema FROM events ORDER BY id DESC LIMIT 1').get();
  if (!key || !last || last.id < from || db.prepare("SELECT 1 FROM events WHERE kind = 'chain' LIMIT 1").get()) return null;
  // No part holds one from before the first: the one pass names it.
  if (beforeFirst(db) !== null) return null;
  clearMade(made);
  const count = ofBig((t) => db.prepare(`SELECT rowid AS n FROM main.${t} ORDER BY rowid DESC LIMIT 1`).get()?.n ?? 0);
  const logParts = partsOf(last.id, part);
  const tableParts = BIG.flatMap((table) => partsOf(count[table], part).map(([a, b]) => ({ do: 'table', table, a, b })));
  // An empty one was made anew for this start, so its rows are written down as the log is read.
  const empty = made ? BIG.filter((t) => !count[t]) : [];
  const want = ofBig(() => NONE);
  const have = ofBig(() => NONE);
  const rows = ofBig(() => []);
  const worked = new Map();
  const schemas = [];
  const left = { log: logParts.length, rest: 1, ...ofBig((t) => tableParts.filter((p) => p.table === t).length) };
  let checked = 0;
  let rest = null;
  let holds = null;
  let ended = null;
  let bad = Infinity;
  const wrote = (r) => { for (const t of r.wrote ?? []) rows[t].push([r.a, r.b, r.file]); };
  const tell = () => {
    if (left.log) onStep?.('check', checked, last.id);
    else onStep?.('compare', (rest ? VIEW_TABLES.length - BIG.length : 0) + BIG.filter((t) => !left[t]).length, VIEW_TABLES.length);
  };
  const took = {
    log(r) {
      checked += r.b - r.a + 1;
      left.log--;
      schemas.push(r.schemas);
      for (const t of BIG) want[t] = addSum(want[t], r.sums[t]);
      for (const [id, time] of r.worked) if (!worked.has(id) || worked.get(id) < time) worked.set(id, time);
      wrote(r);
    },
    table(r) { left[r.table]--; have[r.table] = addSum(have[r.table], r.sum); },
    applied(r, w) { if (r.ended) ended = r.ended; else holds = w; },
    compared(r) { left.rest--; rest = r; },
  };
  // Once events are under the key, every later one is.
  const oneKey = (parts) => { const first = Math.min(...parts.map((s) => s.firstKeyed ?? Infinity)); return parts.every((s) => (s.lastPlain ?? 0) < first) ? { keyed: first !== Infinity } : null; };
  let out = null;
  const crew = crewOf(Math.min(threads, MOST, 1 + logParts.length + tableParts.length), { file, key, made, pinned: !!onPinned });
  let stopped = false;
  try {
    if (onPinned) { await crew.ready(); onPinned(() => { stopped = true; return crew.end(); }); }
    await crew.does([{ do: 'rest', of: crew.first }, ...logParts.map(([a, b]) => ({ do: 'log', a, b, tables: empty })), ...tableParts], (r, w, jobs) => {
      if (r.bad) bad = Math.min(bad, r.a); else took[r.did](r, w);
      // Of several events that are not whole the first counts: only the parts before it are read on.
      if (bad !== Infinity) { jobs.splice(0, jobs.length, ...jobs.filter((j) => j.do === 'log' && j.a < bad)); return; }
      tell();
      // The events that are no measurements are through, and every part says when each film was worked on last.
      if (holds && !left.log && left.rest && !left.asked) { left.asked = true; jobs.unshift({ do: 'compare', worked: [...worked], of: holds }); }
    });
    if (ended && bad === Infinity) throw new Error(ended);
    // An event without the key that comes after one with it is not cut0's: it is in the first part up to which that is not so.
    const read = schemas.filter((s) => s.from < bad).sort((a, b) => a.from - b.from);
    bad = read.find((s, i) => !oneKey(read.slice(0, i + 1)))?.from ?? bad;
    if (bad !== Infinity) {
      const { keyed } = oneKey(read.filter((s) => s.from < bad));
      out = { bad: { id: bad - 1, hash: bad === 1 ? ZERO : db.prepare('SELECT hash FROM events WHERE id = ?').get(bad - 1).hash, keyed } };
    } else {
      const digests = { ...rest.digests };
      const counts = {};
      const again = BIG.filter((t) => {
        const sum = addSum(want[t], rest.sums[t]);
        digests[t] = sumText(sum);
        counts[t] = sum.n;
        return rest.other.includes(t) || digests[t] !== sumText(have[t]);
      });
      out = {
        events: last.id, head: last.hash, ...oneKey(schemas), changed: [...rest.changed, ...again.filter((t) => digests[t] !== sumText(have[t]))], fill: rest.fill, again, rows, counts, made, digestHash: digestsHash(digests),
      };
      for (const t of again) if (count[t]) log(`The table ${t} is made again from the log: it ${rest.other.includes(t) ? 'was made in another way' : 'is not as the log says'}.`);
      if (made && (again.length || out.fill.length)) {
        const later = again.filter((t) => !empty.includes(t));
        const jobs = later.length ? logParts.map(([a, b]) => ({ do: 'rows', a, b, tables: later })) : [];
        let read = 0;
        await crew.does([{ do: 'write', fill: out.fill, again, of: holds }, ...jobs], (r) => {
          if (r.did === 'rows') { wrote(r); onStep?.('build', Math.floor((read += r.b - r.a + 1) / 2), last.id); }
        });
        for (const t of BIG) rows[t].sort((a, b) => a[0] - b[0]);
      }
    }
  } catch (e) {
    if (!stopped) log(onPinned ? `The log could not be checked beside: ${e?.message ?? e}. All of it is checked first at the next start.` : `The log is checked in one pass: the check in parts ended with ${e?.message ?? e}.`);
    out = null;
  } finally {
    await crew.end();
    if (!out || out.bad || !(out.fill.length || out.again.length)) clearMade(made);
  }
  return out;
}

const quoted = (file) => `'${file.replaceAll("'", "''")}'`;
// Those tables made again and filled, from what checkInParts wrote. tx: one transaction.
export function fillTables(db, { fill, again, rows, counts, made, events }, tx, onStep = null) {
  const files = [...new Set(again.flatMap((t) => rows[t].map(([, , f]) => f)))];
  const nameOf = new Map(files.map((f, i) => [f, `rows${i + 1}`]));
  const kept = db.prepare('PRAGMA cache_size').get().cache_size;
  const attached = [];
  const attach = (file, as) => { db.exec(`ATTACH ${quoted(file)} AS ${as}`); attached.push(as); };
  try {
    attach(made, 'made');
    for (const [f, as] of nameOf) attach(f, as);
    if (again.length) db.exec('PRAGMA cache_size = -512000');
    tx(() => {
      // The tables themselves, not the views in front of them (clips-out.mjs).
      show(db);
      for (const t of [...fill, ...again]) db.exec(`DROP TABLE main.${t}`);
      db.exec(VIEWS);
      for (const t of fill) {
        const cols = NUMBERED.includes(t) ? ['rowid', ...db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().map((c) => c.name)].join(', ') : null;
        db.exec(`INSERT INTO main.${t} ${cols ? `(${cols})` : ''} SELECT ${cols ?? '*'} FROM made.${t}`);
      }
      for (const [i, t] of again.entries()) {
        let n = 0;
        const cols = db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().map((c) => c.name);
        const own = cols.map((_, i) => `c${i}`).join(', ');
        for (const [a, b, file] of rows[t]) {
          const from = `SELECT ev, rowid AS n, ${own} FROM ${nameOf.get(file)}.${rowsTable(t, a)}`;
          // What the other events put beside them, each at its place in the log.
          const beside = db.prepare(`SELECT 1 FROM made.rows_${t} WHERE ev BETWEEN ? AND ? LIMIT 1`).get(a, b);
          n += db.prepare(`INSERT INTO main.${t} (${cols.join(', ')}) SELECT ${own} FROM (${from}${beside ? ` UNION ALL SELECT ev, rowid, ${own} FROM made.rows_${t} WHERE ev BETWEEN ${a} AND ${b}` : ''}) ORDER BY ${beside ? 'ev, n' : 'n'}`).run().changes;
          onStep?.('build', Math.floor((events + (i * events + b) / again.length) / 2), events);
        }
        if (n !== counts[t]) throw new Error(`${t} has ${n} rows and not ${counts[t]}`);
      }
      makeIndexes(db, onStep);
      settleAll(db);
      hide(db);
    });
  } finally {
    db.exec(`PRAGMA cache_size = ${kept}`);
    for (const as of attached) db.exec(`DETACH ${as}`);
    clearMade(made);
  }
  // What went beside the database first is in it now, and the room it took is given back.
  if (again.length) db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
}
