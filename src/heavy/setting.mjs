// The limits of This Mac as the owner set them, in Settings, This Mac:
//   { op: 'this_mac', limit: 'jobs_at_once', value: 4 }      null for what cut0 works out itself
//   { op: 'this_mac', first_place: 'harbour' }               the film whose work goes ahead, or null for none
// Each is an owner event of kind "connector" with no film, class N: it is about this Mac, and no agent
// and no film says it. It is kept with the Mac it was set on, its cores and its memory, and holds on
// that Mac alone: on another one the numbers are worked out from that one until the owner sets them. The film with the first place
// is kept in the same way, and is nobody's any more once cut0 has no such film.
import { Refusal, requestMeta, unknownFields } from '../refusal.mjs';
import { MAC_LIMITS, defaultsFor, limitsBy, limitsFor, rangesFor, sameMac, thisMac, writeLimits } from './limits.mjs';

export const SOURCE = 'this-mac';

// What Settings hands in, held to the ranges of this Mac.
export function checkMacLimit(input, mac, films = []) {
  if (input && Object.hasOwn(input, 'first_place')) {
    const extra = unknownFields(input, ['op', 'first_place'], { what: 'this_mac' });
    if (extra.length) throw new Refusal(extra);
    if (input.first_place !== null && !films.includes(input.first_place)) throw new Refusal({ field: 'first_place', fix: 'first_place is the id of a film of cut0, or null for none.' });
    return { first_place: input.first_place };
  }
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

export function createMacLimits({ store, dir, by = null, mac = thisMac(), log = () => {}, foldersOf = () => [], now = () => Date.now() }) {
  const rows = store.db.prepare("SELECT id, payload FROM events WHERE id > ? AND kind = 'connector' AND actor_type = 'owner' ORDER BY id");
  const set = {};
  let last = 0;
  let firstPlace = null;
  const films = () => store.listProjects().map((p) => p.id);
  // The film with the first place, and the folders it is worked on in, which grow with its chats: looked at anew every few seconds.
  let kept = null; let keptAt = -Infinity; let wrote = null;
  function first() {
    if (!firstPlace) { kept = null; return null; }
    if (kept?.film !== firstPlace || now() - keptAt > 5000) { kept = films().includes(firstPlace) ? { film: firstPlace, folders: [...new Set(foldersOf(firstPlace))].sort() } : null; keptAt = now(); }
    return kept;
  }
  // One that changed is written down for `cut0 run`, which must know it when no cut0 runs.
  function keep() {
    try { wrote = JSON.stringify(first()); writeLimits(dir, { mac, set, by, first: first() }); } catch (e) { log(`the limits of this Mac could not be written down for cut0 run: ${e.code ?? e.message}`); }
  }
  function sync() {
    let changed = false;
    for (const r of rows.all(last)) {
      last = r.id;
      let p;
      try { p = JSON.parse(r.payload); } catch { continue; }
      if (p.source !== SOURCE || !sameMac(p.mac, mac)) continue;
      if (Object.hasOwn(p, 'first_place')) { firstPlace = p.first_place; changed = true; continue; }
      if (!MAC_LIMITS.includes(p.limit)) continue;
      if (p.value === null) delete set[p.limit]; else set[p.limit] = p.value;
      changed = true;
    }
    return changed;
  }
  // A second cut0 in which nothing was set leaves alone what was set in the first.
  if (sync() || firstPlace || Object.keys(set).length || [null, by].includes(limitsBy(dir))) keep();

  store.ownerOp('this_mac', (input, request) => {
    const said = checkMacLimit(input, mac, films());
    return { kind: 'connector', project: null, ref: null, about: null, class: 'N', payload: { source: SOURCE, ...said, mac, request: requestMeta(request) } };
  });

  // The numbers that hold now. A job keeps the ones it began with.
  const limits = () => { if (sync() || (firstPlace && JSON.stringify(first()) !== wrote)) keep(); return limitsFor(mac, set); };
  const view = () => { limits(); return { ...limitsView(mac, set), first_place: first()?.film ?? null }; };
  return { limits, view, first: () => { limits(); return first(); }, route: (p) => (p === '/api/board/this-mac' ? view() : undefined) };
}
