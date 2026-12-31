// What was written of the happenings some clips belong to, for every answer that hands out clips: how it feels, what it is good for, what comes back,
// the place and its moments, and who wrote each: an agent who looked, the person, or a model on this Mac. Each happening once, beside the clips.
//
//   writtenOf(h)                                          { title, what, feels, good_for, comes_back, place, best, moments, written_by } of one happening, only what
//                                                         is there; null where nobody wrote anything of it
//   happeningsOf(store, project, reader, assets, { most })   the same with id, clips (how many it has) and here (which of these are of it), for the
//                                                         happenings of these clips, in their order
//   happeningsSaying(store, project, reader, text, most)     the ids of those that say all of a text, by a title first
import { groupsOf, readHappenings } from '../happenings.mjs';
import { saidBy } from './store.mjs';
import { findLines } from './search.mjs';
import { tokensOf } from '../read-budget.mjs';

const FIELDS = ['title', 'what', 'feels', 'good_for', 'comes_back', 'place'];
const MOMENTS = 3; // of one happening, where the clips are not named one by one
const MOST_TOKENS = 1400;
const WHO = { person: 'the person', agent: 'an agent', local: 'this Mac' };
const r2 = (x) => Math.round(x * 100) / 100; const some = (v) => (Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined);

export function writtenOf(h, { moments = MOMENTS } = {}) {
  const wrote = h.raw?.wrote ?? {}; const out = {}; const by = {};
  for (const k of FIELDS) if (some(h[k])) { out[k] = h[k]; by[k] = WHO[wrote[k]] ?? 'cut0, from the places of its clips'; }
  if (!Object.keys(wrote).length) return null;
  // Its moments: the second of each clip at which it happens, the one that is best first.
  const lines = h.clips.filter((c) => c.what && Number.isFinite(c.at_s)).sort((a, b) => (h.best?.asset === b.asset) - (h.best?.asset === a.asset)).slice(0, moments).map((c) => ({ asset: c.asset, at_s: c.at_s, what: c.what, by: WHO[c.by] ?? saidBy(c) }));
  const all = new Set(Object.values(by)); return { ...out, ...(h.best ? { best: { asset: h.best.asset, in_s: r2(h.best.in_s), out_s: r2(h.best.out_s), by: WHO[wrote.best] ?? 'cut0, from the lines of its clips' } } : {}), ...(lines.length ? { moments: lines } : {}), written_by: all.size === 1 ? [...all][0] : by };
}

export function happeningsOf(store, project, reader, assets, { most = 6, moments = MOMENTS, first = [] } = {}) {
  const { happenings } = readHappenings(store, project, reader); if (!happenings.length) return []; const byId = new Map(happenings.map((h) => [h.id, h]));
  const lead = new Map(groupsOf(store, project).items.flatMap((x) => x.files.map((f) => [f, x.id]))); const at = new Map(happenings.flatMap((h) => h.clips.map((c) => [c.asset, h])));
  const of = (a) => at.get(lead.get(a) ?? a)?.id; const ids = [...new Set([...first, ...assets.map(of)])].filter((id) => byId.has(id)); const out = [];
  for (const id of ids) { if (out.length >= most) break; const h = byId.get(id); const said = writtenOf(h, { moments }); if (said) { const here = [...new Set(assets.filter((a) => of(a) === id))]; out.push({ id, clips: h.clips.length, ...(here.length ? { here } : {}), ...said }); } }
  // Where it is long, the moments of the first alone: the others have theirs at cut0://happenings.
  return tokensOf(out) > MOST_TOKENS ? out.map(({ moments: its, ...x }, i) => (i || !its ? x : { ...x, moments: its })) : out;
}

export const happeningsSaying = (store, project, reader, text, most = 3) => [...new Set(findLines(store, project, reader, [text]).filter((x) => !x.lacks.length).map((x) => x.h.id))].slice(0, most);
