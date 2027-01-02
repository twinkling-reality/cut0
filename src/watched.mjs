// What an agent wrote who watched a clip: that it watched it and how, what happens in it from which second to which, or that nothing does.
// It is the word of an agent. No person has seen the clip by that, and it stands apart from what the model on this Mac saw in motion
// (seen-moving.mjs), which looks by itself and is counted by itself.
//
// It is kept as two kinds of an agent's facts (range-facts-store.mjs). `cut0 kit watched` writes them out of a list (kit/watched.mjs), and an
// agent can write them with propose:
//
//   watched   the whole clip. label: what it is. value: { how?, moments? }
//             how: in the words of who watched, like "stills, 1 to 10 a second, no sound". moments: how many it wrote down, 0 where nothing happens in it
//   moment    from where it begins to where it is over. label: what happens. value: { peak_s?, what?, why?, kind?, score?, who?, place?,
//             set_up_by?, pays_off?, goes_with?, with?, first?, last?, against? }
//             what: the whole sentence, where the label is cut. first, last: what its first and its last second show. with: the clips its words name
//
// What nobody wrote is not in it. An answer leaves it out, and nothing is guessed in its place.
//
//   watchedByClip(store, project, reader)         Map(clip, { how, what, moments })
//   momentsWatched(store, project, reader, { assets }) [{ id, asset, from_s, peak_s?, to_s, what, why?, kind?, score?, ..., person_confirmed? }], clip by clip
//   writtenByWatchers(store, project, reader)     the same for who lists clips by what is seen in them (happenings.mjs): { lines: Map(clip -> its one
//                                                 sentence), stretches: Map(clip -> [moment]) }
//   edgesOf(moment)                               what its first and its last second show, each as a stretch of its own
//   howSaid(watched)                              how they were watched, where it is the same for all of them
import { OWNER_READER, safeJson } from './footage/common.mjs';

export const WATCHED = 'watched'; export const MOMENT = 'moment';
// What of a moment is told as it was written.
export const SAID_OF_IT = Object.freeze(['why', 'kind', 'who', 'place', 'set_up_by', 'pays_off', 'goes_with', 'first', 'last', 'against']);
const EDGE_S = 1;
const STANDS = "actor_type = 'agent' AND superseded_by IS NULL AND checked != 'rejected'";
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const words = (x) => (typeof x === 'string' && x.trim() ? x.trim() : null);

export function watchedByClip(store, project, reader = OWNER_READER) {
  const out = new Map();
  for (const r of store.db.prepare(`SELECT asset, label, value, class FROM range_facts WHERE project = ? AND lower(kind) = '${WATCHED}' AND ${STANDS} ORDER BY event`).all(project)) {
    if (store.heldOf(r.asset) === true || !(reader.owner || (reader.seen(project, r.class) && reader.shown({ asset: r.asset }) !== false))) continue; const v = safeJson(r.value) ?? {};
    out.set(r.asset, { how: words(v.how), what: words(r.label), moments: num(v.moments) });
  }
  return out;
}

const OF_ONE = 'id, asset, from_s, to_s, label, value, class, checked, checked_by_type';
// One fact of the kind as it is told.
export function momentOf(r) {
  const v = safeJson(r.value); const of = v && typeof v === 'object' && !Array.isArray(v) ? v : {}; const peak = num(of.peak_s); const score = num(of.score);
  return {
    id: r.id, asset: r.asset, from_s: r.from_s, ...(peak !== null && peak >= r.from_s - 0.1 && peak <= r.to_s + 0.1 ? { peak_s: peak } : {}), to_s: r.to_s, what: words(of.what) ?? r.label,
    ...(score === null ? {} : { score }), ...Object.fromEntries(SAID_OF_IT.map((k) => [k, words(of[k])]).filter(([, x]) => x)), ...(Array.isArray(of.with) && of.with.length ? { with: of.with } : {}),
    ...(r.checked === 'confirmed' && r.checked_by_type === 'owner' ? { person_confirmed: true } : {}),
  };
}
export function momentsWatched(store, project, reader = OWNER_READER, { assets = null } = {}) {
  const rows = assets ? assets.flatMap((a) => store.db.prepare(`SELECT ${OF_ONE} FROM range_facts WHERE project = ? AND asset = ? AND lower(kind) = '${MOMENT}' AND ${STANDS} AND label IS NOT NULL ORDER BY from_s, event`).all(project, a))
    : store.db.prepare(`SELECT ${OF_ONE} FROM range_facts WHERE project = ? AND lower(kind) = '${MOMENT}' AND ${STANDS} AND label IS NOT NULL ORDER BY asset, from_s, event`).all(project);
  const may = (r) => store.heldOf(r.asset) !== true && (reader.owner || (reader.seen(project, r.class) && reader.shown({ asset: r.asset, in_s: r.from_s, out_s: r.to_s })));
  // A clip its words name that is held back is not named.
  const open = new Map(); const named = (id) => { if (!open.has(id)) open.set(id, store.heldOf(id) !== true && (reader.owner || reader.shown({ asset: id }) !== false)); return open.get(id); };
  return rows.filter(may).map((r) => { const m = momentOf(r); if (!m.with) return m; const shut = m.with.filter((id) => !named(id)); if (!shut.length) return m; const hide = (t) => shut.reduce((s, id) => s.replaceAll(id, 'a clip that is held back'), t); const left = m.with.filter((id) => named(id)); const { with: _, ...rest } = m; return { ...Object.fromEntries(Object.entries(rest).map(([k, x]) => [k, typeof x === 'string' && k !== 'id' && k !== 'asset' ? hide(x) : x])), ...(left.length ? { with: left } : {}) }; });
}

// The one sentence of a clip is what happens in its best moment, the first of those, and where nothing happens in it what it is. Whoever wrote down a
// moment and not that they watched the clip says nothing of the rest of it: that is no sentence for the clip.
export function writtenByWatchers(store, project, reader = OWNER_READER) {
  const stretches = new Map(); const lines = new Map(); const whole = watchedByClip(store, project, reader);
  for (const m of momentsWatched(store, project, reader)) { stretches.set(m.asset, [...(stretches.get(m.asset) ?? []), m]); const best = lines.get(m.asset); if (whole.has(m.asset) && (!best || (m.score ?? 0) > (best.score ?? 0))) lines.set(m.asset, { what: m.what, at_s: m.peak_s ?? m.from_s, score: m.score }); }
  for (const [asset, w] of whole) if (w.what && !lines.has(asset)) lines.set(asset, { what: w.what, at_s: null });
  return { lines, stretches };
}

// [{ from_s, to_s, what, edge: 'first' | 'last' }]: what a change from one place to another is built on.
export function edgesOf(m) {
  const long = Math.min(EDGE_S, m.to_s - m.from_s); if (!(long > 0)) return [];
  return [...(m.first ? [{ from_s: m.from_s, to_s: m.from_s + long, what: m.first, edge: 'first' }] : []), ...(m.last ? [{ from_s: m.to_s - long, to_s: m.to_s, what: m.last, edge: 'last' }] : [])];
}

export function howSaid(watched) { const all = new Set([...watched].map((w) => w.how)); return all.size === 1 ? [...all][0] : null; }
