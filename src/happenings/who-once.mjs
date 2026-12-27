// Who is who, said once for a list of happenings that has little room: whoever is in two of them or more is P5 from there
// on, since how somebody looks, said over and over, is what fills a page.
import { personOf, saidOf } from './store.mjs';

const MOST = 16; const OFTEN = 2;
// Who a key means among these happenings, as their reader may know them.
export function personsIn(store, project, happenings) {
  const known = new Map(happenings.flatMap((h) => h.who.map((p) => [p.key, p]))); const state = saidOf(store, project);
  return (k) => known.get(personOf(state, k)?.key) ?? null;
}
// -> { list: [[P5, how they look]], as }, as in place of person where a line is written (withPeople), or null where nobody comes back.
export function whoOnce(happenings, person) {
  const all = new Map(); for (const h of happenings) for (const p of h.who) all.set(p.key, { p, n: (all.get(p.key)?.n ?? 0) + 1 });
  const often = [...all.values()].filter((x) => x.n >= OFTEN).sort((a, b) => b.n - a.n).slice(0, MOST); if (!often.length) return null;
  const listed = new Set(often.map((x) => x.p.key)); return { list: often.map(({ p }) => [p.key.toUpperCase(), [p.name, p.looks].filter(Boolean).join(', ')]), as: (k) => { const p = person(k); return p && listed.has(p.key) ? { ...p, name: p.key.toUpperCase() } : p; } };
}
