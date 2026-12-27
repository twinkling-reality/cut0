// Who looks at which happenings now, so that the page can say it where it stands. Kept in memory only: it is over once the
// happening is written down, or after the agent goes silent.
export const SILENCE_MS = 10 * 60 * 1000;
const of = new WeakMap();
const at = (store, project) => { if (!of.has(store)) of.set(store, new Map()); const all = of.get(store); if (!all.has(project)) all.set(project, new Map()); return all.get(project); };
function lastCallMs(store, project, lane) {
  try {
    const r = store?.db?.prepare('SELECT max(time) AS t FROM calls WHERE project = ? AND lane = ?').get(project, lane);
    const ms = r?.t ? Date.parse(r.t) : 0;
    return Number.isFinite(ms) ? ms : 0;
  } catch { return 0; }
}
export function nowLooking(store, project, ids, name, { now = Date.now } = {}) {
  const m = at(store, project);
  const time = new Date(now()).toISOString();
  for (const id of ids) m.set(id, { name, time });
}
export function doneLooking(store, project, ids) { const m = at(store, project); for (const id of ids) m.delete(id); }
// -> null | { name, what, time, until }
export function workingOn(store, project, id, { now = Date.now, silenceMs = SILENCE_MS } = {}) {
  const m = at(store, project);
  const w = m.get(id);
  if (!w) return null;
  const last = Math.max(Date.parse(w.time) || 0, lastCallMs(store, project, w.name));
  if (now() - last > silenceMs) { m.delete(id); return null; }
  return { name: w.name, what: 'looks at the footage', time: w.time, until: new Date(last + silenceMs).toISOString() };
}
// All active entries for a project, dropping any whose agent went silent. -> Map<happeningId, { name, what, time, until }>
export function allLooking(store, project, { now = Date.now, silenceMs = SILENCE_MS } = {}) {
  const m = at(store, project);
  const out = new Map();
  const seen = new Map();
  const t = now();
  for (const [id, w] of [...m.entries()]) {
    if (!seen.has(w.name)) seen.set(w.name, lastCallMs(store, project, w.name));
    const last = Math.max(Date.parse(w.time) || 0, seen.get(w.name));
    if (t - last > silenceMs) { m.delete(id); continue; }
    out.set(id, { name: w.name, what: 'looks at the footage', time: w.time, until: new Date(last + silenceMs).toISOString() });
  }
  return out;
}
