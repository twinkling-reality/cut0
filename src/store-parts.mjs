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
// What is found wrong is never put right here: null means the long way (verifyChain, rebuildViews),
// which says which event it is and makes the tables again. But tables that hold no measurements are
// few rows, and are filled again from the ones in memory.
import fs from 'node:fs';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { BIG, VIEWS, VIEW_TABLES, makeIndexes } from './store-schema.mjs';
import { addSum, digestsHash, sumText } from './store-chain.mjs';
import { hide, settleAll, show } from './clips-out.mjs';

// The events that measurements make, and how many events or rows are one part.
export const PART_KINDS = ['run', 'observation'];
const PART = 100000;
// A shorter log is read in one pass sooner than the threads are up.
export const PARTS_FROM = 50000;
const threadsFor = () => Math.max(2, Math.min(8, Math.floor(os.availableParallelism() / 2)));

const NONE = { n: 0, sum: 0n };
const partsOf = (total, size) => Array.from({ length: Math.ceil(total / size) }, (_, i) => [i * size + 1, Math.min(total, (i + 1) * size)]);

// Resolves to { events, head, keyed, changed, fill, made, digestHash } when every event is whole, or to
// null. changed names the small tables that are not as the log says, fill those and the ones made in
// another way than now, and made the file they were written to. onStep as in verifyChain. scratch(): the
// name of a file that may be written.
export async function checkInParts({ db, file, key, onStep = null, threads = threadsFor(), part = PART, from = PARTS_FROM, scratch = () => null, log = () => {} }) {
  const last = db.prepare('SELECT id, hash, schema FROM events ORDER BY id DESC LIMIT 1').get();
  if (!key || !last || last.id < from || db.prepare("SELECT 1 FROM events WHERE kind = 'chain' LIMIT 1").get()) return null;
  const rows = Object.fromEntries(BIG.map((t) => [t, db.prepare(`SELECT rowid AS n FROM main.${t} ORDER BY rowid DESC LIMIT 1`).get()?.n ?? 0]));
  const logParts = partsOf(last.id, part);
  const tableParts = BIG.flatMap((table) => partsOf(rows[table], part).map(([a, b]) => ({ do: 'table', table, a, b })));
  const jobs = [{ do: 'rest' }, ...logParts.map(([a, b]) => ({ do: 'log', a, b })), ...tableParts];
  const want = Object.fromEntries(BIG.map((t) => [t, NONE]));
  const have = Object.fromEntries(BIG.map((t) => [t, NONE]));
  const worked = new Map();
  const schemas = [];
  const left = { log: logParts.length, rest: 1, ...Object.fromEntries(BIG.map((t) => [t, tableParts.filter((p) => p.table === t).length])) };
  let checked = 0;
  let rest = null;
  let scratchFile = null;
  const tell = () => {
    if (left.log) onStep?.('check', checked, last.id);
    else onStep?.('compare', (rest ? VIEW_TABLES.length - BIG.length : 0) + BIG.filter((t) => !left[t]).length, VIEW_TABLES.length);
  };
  const workers = [];
  let restOn = null;
  let out = null;
  try {
    await new Promise((resolve, reject) => {
      // The events that are no measurements are through, and every part says when each film was worked on last.
      const finish = () => {
        if (restOn && !left.log) { restOn.postMessage({ do: 'finish', worked: [...worked], scratch: (scratchFile = scratch()) }); restOn = null; }
        if (Object.values(left).every((n) => n === 0)) resolve();
      };
      const took = {
        log(r) {
          checked += r.events;
          left.log--;
          schemas.push(r.schemas);
          for (const t of BIG) want[t] = addSum(want[t], r.sums[t]);
          for (const [id, time] of r.worked) if (!worked.has(id) || worked.get(id) < time) worked.set(id, time);
        },
        table(r) { left[r.table]--; have[r.table] = addSum(have[r.table], r.sum); },
        applied(r, w) { restOn = w; },
        rest(r) { left.rest--; rest = r; },
      };
      for (let i = 0; i < Math.min(threads, jobs.length); i++) {
        const w = new Worker(new URL('./store-parts-worker.mjs', import.meta.url), { workerData: { file, key } });
        workers.push(w);
        w.on('error', reject);
        w.on('exit', (code) => { if (code) reject(new Error(`a part of the check ended with ${code}`)); });
        w.on('message', (r) => {
          try {
            if (r.bad) { resolve('bad'); return; }
            took[r.did]?.(r, w);
            tell();
            finish();
            if (r.did !== 'applied') { const job = jobs.shift(); if (job) w.postMessage(job); }
          } catch (e) { reject(e); }
        });
      }
    }).then((bad) => { if (!bad) out = rest; });
  } catch (e) { log(`The log is checked in one pass: the check in parts ended with ${e?.message ?? e}.`); out = null; } finally {
    await Promise.all(workers.map((w) => w.terminate()));
    if (!out?.made && scratchFile) fs.rmSync(scratchFile, { force: true });
  }
  const drop = (o, why = null) => {
    if (o?.made) fs.rmSync(o.made, { force: true });
    if (why) log(`The tables are made again from the log: ${why}.`);
    return null;
  };
  // Once events are under the key, every later one is.
  const all = schemas.sort((a, b) => a.from - b.from);
  const firstKeyed = Math.min(...all.map((s) => s.firstKeyed ?? Infinity));
  if (!out || all.some((s) => (s.lastPlain ?? 0) > firstKeyed)) return drop(out);
  if (out.other.length || (out.fill.length && !out.made)) return drop(out, `the table ${out.other[0] ?? out.fill[0]} was made in another way`);
  const digests = { ...out.digests };
  for (const t of BIG) {
    const made = addSum(want[t], out.sums[t]);
    if (made.n !== have[t].n || made.sum !== have[t].sum) return drop(out, `the table ${t} is not as the log says`);
    digests[t] = sumText(made);
  }
  return {
    events: last.id, head: last.hash, keyed: firstKeyed !== Infinity, changed: out.changed, fill: out.fill, made: out.made,
    digestHash: digestsHash(digests),
  };
}

// Those small tables made again, and filled from the ones that were made in memory. tx: one transaction.
export function fillTables(db, fill, made, tx) {
  db.exec(`ATTACH '${made.replaceAll("'", "''")}' AS made`);
  try {
    tx(() => {
      // The tables themselves, not the views in front of them (clips-out.mjs).
      show(db);
      for (const t of fill) db.exec(`DROP TABLE main.${t}`);
      db.exec(VIEWS);
      for (const t of fill) db.exec(`INSERT INTO main.${t} SELECT * FROM made.${t}`);
      makeIndexes(db);
      settleAll(db);
      hide(db);
    });
  } finally { db.exec('DETACH made'); fs.rmSync(made, { force: true }); }
}
