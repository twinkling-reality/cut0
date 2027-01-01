// The places of a film by the names somebody gave them: a house, a beach, a bridge. They are handed over once as a list (`cut0 kit places`, kit/places.mjs) or
// written with propose, each as a fact of a clip that was filmed there, or of some seconds of it:
//
//   place   label: the name. value: { also?: [the other names it goes by] }
//
// A name is one thing to the search then, and not its words: "the glass doors of Salt House" are glass doors at Salt House, and no house at all. A clip is there
// in every file it has. What somebody wrote who looked counts as well, where the name stands in it: of a moment (watched.mjs) at its seconds, and of where a happening
// was. A clip nobody named that was filmed in one go with one that is there (happenings.mjs) may be there too. It is told as that, and not as being there.
//
// Which clips were taken near each other, by the position in their files, is not used. That is the person's alone, and no agent is told of it.
import { copyIndexOf } from './copies.mjs';
import { OWNER_READER, mergeSpans, safeJson } from './footage/common.mjs';
import { readHappenings } from './happenings.mjs';
import { readerKey } from './reader-key.mjs';
import { momentsWatched } from './watched.mjs';

export const PLACE = 'place'; const KINDS = [PLACE, 'location', 'landmark']; const END_S = 0.1;
// A name as it is compared: 'Salt-House' and 'salt house' are one.
export const plainName = (s) => String(s ?? '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const says = (text, names) => { const t = ` ${plainName(text)} `; return [...names].some((n) => t.includes(` ${n} `)); };
const more = (map, id, at) => { const was = map.get(id); map.set(id, was === true || at === true ? true : mergeSpans([...(was ?? []), ...at])); };

function read(store, project, reader) {
  const may = (r) => store.heldOf(r.asset) !== true && (reader.owner || (reader.seen(project, r.class) && reader.shown({ asset: r.asset, in_s: r.from_s, out_s: r.to_s }) !== false));
  const rows = store.db.prepare(`SELECT asset, from_s, to_s, label, value, class FROM range_facts WHERE project = ? AND lower(kind) IN (${KINDS.map(() => '?').join(', ')}) AND label IS NOT NULL AND superseded_by IS NULL AND checked != 'rejected' ORDER BY event`).all(project, ...KINDS).filter((r) => plainName(r.label) && may(r));
  const places = []; const by = new Map(); if (!rows.length) return { places, by }; const { canonicalOf } = copyIndexOf(store, project); const one = (id) => canonicalOf.get(id) ?? id;
  // Two that share a name are one place, called by the name that came first.
  for (const r of rows) {
    const names = [r.label, ...[safeJson(r.value)?.also ?? []].flat()].filter((x) => typeof x === 'string' && plainName(x)); let p = names.map((x) => by.get(plainName(x))).find(Boolean); if (!p) places.push(p = { name: r.label.trim(), names: new Map(), there: new Map(), wrote: new Map(), go: new Set() });
    for (const x of names) { const k = plainName(x); if (!by.has(k)) { by.set(k, p); p.names.set(k, x.trim()); } }
    const long = Number(store.getAsset(r.asset)?.duration) || 0; more(p.there, one(r.asset), !(long > 0) || (r.from_s <= END_S && r.to_s >= long - END_S) ? true : [[r.from_s, r.to_s]]);
  }
  for (const m of momentsWatched(store, project, reader)) for (const p of places) if (says(`${m.place ?? ''} . ${m.what ?? ''}`, p.names.keys())) more(p.wrote, one(m.asset), [[m.from_s, m.to_s]]);
  // Of a happening only what somebody wrote of where it was: its place may else be that of one of its clips.
  for (const h of readHappenings(store, project, reader).happenings) {
    const clips = h.clips.map((c) => one(c.asset)); for (const p of places) { if (['agent', 'person'].includes(h.raw?.wrote.place) && says(h.place, p.names.keys())) for (const id of clips) more(p.wrote, id, true); if (clips.some((id) => p.there.has(id) || p.wrote.has(id))) for (const id of clips) p.go.add(id); }
  }
  for (const p of places) for (const id of [...p.there.keys(), ...p.wrote.keys()]) p.go.delete(id);
  return { places, by, one };
}
const kept = new WeakMap();
function placesOf(store, project, reader) {
  const head = store.head?.()?.hash ?? null; let of = kept.get(store); if (!of || of.head !== head || head === null) kept.set(store, of = { head, films: new Map() });
  const key = `${project}|${readerKey(reader, project)}|${reader.lane ?? ''}`; if (!of.films.has(key)) of.films.set(key, read(store, project, reader)); return of.films.get(key);
}

// { names: [{ name, also: [its other names], clips, said, in_go }], at(name, clip) }. clips: how many it was given to. said: of how many more somebody wrote that they are there. in_go: how
// many were filmed in one go with one of these and are not said to be there. at: { at: true or [[from_s, to_s]], wrote } of a clip that is there, { go: true } of one that was filmed in
// one go with such a one, {} of any other, and null where nobody gave a place that name.
export function placesNamed(store, project, reader = OWNER_READER) {
  const { places, by, one } = placesOf(store, project, reader); if (!places.length) return { names: [], at: () => null };
  return {
    names: places.map((p) => ({ name: p.name, also: [...p.names.values()].filter((x) => x !== p.name), clips: p.there.size, said: [...p.wrote.keys()].filter((id) => !p.there.has(id)).length, in_go: p.go.size })),
    at: (name, clip) => { const p = by.get(plainName(name)); if (!p) return null; const id = one(clip); const there = p.there.get(id) ?? p.wrote.get(id); return there ? { at: there, wrote: !p.there.has(id) } : p.go.has(id) ? { go: true } : {}; },
  };
}
