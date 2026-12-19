// The limits of This Mac as the owner set them, in Settings, This Mac:
//   { op: 'this_mac', limit: 'jobs_at_once', value: 4 }      null for what cut0 works out itself
// Each is an owner event of kind "connector" with no film, class N: it is about this Mac, and no agent
// and no film says it. It is kept with the Mac it was set on, its cores and its memory, and holds on
// that Mac alone: on another one the numbers are worked out from that one until the owner sets them.
import { Refusal, requestMeta, unknownFields } from '../refusal.mjs';
import { MAC_LIMITS, defaultsFor, limitsBy, limitsFor, rangesFor, sameMac, thisMac, writeLimits } from './limits.mjs';

export const SOURCE = 'this-mac';

// What Settings hands in, held to the ranges of this Mac.
export function checkMacLimit(input, mac) {
  const bad = unknownFields(input ?? {}, ['op', 'limit', 'value'], { what: 'this_mac' });
  if (bad.length) throw new Refusal(bad);
  const { limit, value } = input ?? {};
  if (!MAC_LIMITS.includes(limit)) throw new Refusal({ field: 'limit', fix: `limit is one of ${MAC_LIMITS.join(', ')}.` });
  const [least, most] = rangesFor(mac)[limit];
  if (value !== null && !(Number.isInteger(value) && value >= least && value <= most)) {
    throw new Refusal({ field: 'value', fix: `${limit} is a whole number from ${least} to ${most} on this Mac, or null for what cut0 works out itself (${defaultsFor(mac)[limit]}).` });
  }
  return { limit, value };
}
// What Settings shows: each limit that holds, what cut0 works out for it, whether the owner set it, its range.
export function limitsView(mac, set) {
  const now = limitsFor(mac, set);
  const usual = defaultsFor(mac);
  const ranges = rangesFor(mac);
  return { mac, limits: Object.fromEntries(MAC_LIMITS.map((k) => [k, { value: now[k], usual: usual[k], set: Object.hasOwn(set, k), least: ranges[k][0], most: ranges[k][1] }])) };
}

export function createMacLimits({ store, dir, by = null, mac = thisMac(), log = () => {} }) {
  const rows = store.db.prepare("SELECT id, payload FROM events WHERE id > ? AND kind = 'connector' AND actor_type = 'owner' ORDER BY id");
  const set = {};
  let last = 0;
  // One that changed is written down for `cut0 run`, which must know it when no cut0 runs.
  function keep() {
    try { writeLimits(dir, { mac, set, by }); } catch (e) { log(`the limits of this Mac could not be written down for cut0 run: ${e.code ?? e.message}`); }
  }
  function sync() {
    let changed = false;
    for (const r of rows.all(last)) {
      last = r.id;
      let p;
      try { p = JSON.parse(r.payload); } catch { continue; }
      if (p.source !== SOURCE || !MAC_LIMITS.includes(p.limit) || !sameMac(p.mac, mac)) continue;
      if (p.value === null) delete set[p.limit]; else set[p.limit] = p.value;
      changed = true;
    }
    return changed;
  }
  // A second cut0 in which nothing was set leaves alone what was set in the first.
  if (sync() || Object.keys(set).length || [null, by].includes(limitsBy(dir))) keep();

  store.ownerOp('this_mac', (input, request) => {
    const { limit, value } = checkMacLimit(input, mac);
    return { kind: 'connector', project: null, ref: null, about: null, class: 'N', payload: { source: SOURCE, limit, value, mac, request: requestMeta(request) } };
  });

  // The numbers that hold now. A job keeps the ones it began with.
  const limits = () => { if (sync()) keep(); return limitsFor(mac, set); };
  const view = () => { limits(); return limitsView(mac, set); };
  return { limits, view, route: (p) => (p === '/api/board/this-mac' ? view() : undefined) };
}
