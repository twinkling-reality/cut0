// How far cut0 is with looking at the footage of a film, and how fast it goes now, so that an agent is told whether waiting is
// worth it. On a Mac that has much else to do the reading can stand still for an hour, and agents asked again and again.
import { readMemory } from '../heavy/gate.mjs';
import { gateFolder, limitsFor, readLimits, thisMac } from '../heavy/limits.mjs';

const WINDOW_S = 180; // how far back it is counted what was finished
const EARLY_S = 120; // before that, nothing finished yet says nothing

// kinds: which steps count, or null for all but going through the folder. Gives { left, by, state, minutes }: by, how many are left of
// each kind; state: 'done', 'begun' (it began just now), 'still' (nothing was finished in the last minutes) or 'goes', with minutes to go.
export function paceOf(store, project, kinds = null, now = Date.now()) {
  const of = kinds ? `kind IN (${kinds.map(() => '?').join(', ')})` : "kind != 'scan'"; const args = [project, ...(kinds ?? [])]; const get = (sql, ...more) => store.db.prepare(sql).get(...args, ...more);
  const by = new Map(store.db.prepare(`SELECT kind, count(*) AS n FROM main.jobs WHERE project = ? AND ${of} AND status IN ('queued', 'running') GROUP BY kind`).all(...args).map((r) => [r.kind, r.n])); const left = [...by.values()].reduce((a, b) => a + b, 0);
  if (!left) return { left, by, state: 'done', minutes: 0 };
  const began = Date.parse(get(`SELECT min(created) AS t FROM main.jobs WHERE project = ? AND ${of}`).t); const span = Math.min(WINDOW_S, Math.max(1, (now - began) / 1000));
  const done = get(`SELECT count(*) AS n FROM main.jobs WHERE project = ? AND ${of} AND status IN ('done', 'skipped') AND ended > ?`, new Date(now - span * 1000).toISOString()).n;
  return done ? { left, by, state: 'goes', minutes: left / (done / span) / 60 } : { left, by, state: span < EARLY_S ? 'begun' : 'still', minutes: null };
}
export const inWords = (minutes) => (minutes < 1.5 ? 'a minute' : minutes < 10 ? `${Math.ceil(minutes)} minutes` : minutes <= 90 ? `${Math.round(minutes / 5) * 5} minutes` : `${Math.round(minutes / 60)} hours`);

// Whether the Mac is so short of memory that cut0 starts nothing new now, as the line for all heavy work asks it (heavy/gate.mjs).
export async function memoryShort(keyDir = null, { read = readMemory, mac = thisMac() } = {}) {
  const { level = null, pressure = null } = await read() ?? {}; if (pressure !== null && pressure >= 2) return true;
  return level !== null && (level / 100) * mac.memory_gb < limitsFor(mac, readLimits(gateFolder(keyDir), mac)).free_memory_gb;
}
// What is true meanwhile, for the person and for whoever waits.
export const SHORT = 'this Mac is short of memory, so cut0 lists the clips and looks into none of them, and hears no song, until some is free. Then it goes on by itself. Tell the person: closing an app they do not need now helps';
