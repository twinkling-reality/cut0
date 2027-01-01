// What of the footage is to stay out of one film: never to be used, or only once the person was asked. A chat hands it over as a list of clips, or
// of some seconds of one, each with the reason (`cut0 kit keep-out`, kit/keep-out.mjs). It is kept as facts of a kind of its own:
//
//   keep_out   the whole clip, or a stretch of it. label: the reason. value: { limit: 'never' | 'ask first', whole?, why? }
//              why: all of the reason, where the label is cut
//
// What is never to be used is offered to no agent: no search gives it, no page of stills has it, no picture of it is handed out, and no shot is
// laid of it. What the person is to be asked about first is offered with the reason beside it. An answer that names such a clip all the same, as
// one about a cut that has it, says so before all else.
//
// It is the word of an agent that passes on what the person said, for this one film. It is no hold (holds.mjs): only the person lifts one, and it
// hides a clip from every agent in every film. This list says which clips they are, and is put right by handing it over again. The person finds
// and sees all of it as before.
//
// A clip in several files is one, by the same seconds in each of them, as it is for a hold.
import { clockTenths } from './clock.mjs';
import { copyIndexOf } from './copies.mjs';
import { mergeSpans, safeJson, subtractSpanList } from './footage/common.mjs';
import { round6 } from './records.mjs';
import { createProjectContext } from './timeline-expand.mjs';

export const KEEP_OUT = 'keep_out'; export const NEVER = 'never'; export const ASK = 'ask first';
const AGENT = { owner: false, seen: (_, cls) => cls === 'D', shown: () => true };
const NAMED = 12; const WHY = 90; const TOLD = 200; const END_S = 0.1; const DAY_S = 86400;
const s1 = (x) => String(Math.round(x * 10) / 10); const num = (n) => n.toLocaleString('en-US');

// ---------- what is on it ----------

const NOTHING = Object.freeze({ clips: [], of: new Map(), never: new Map() });
function read(store, project) {
  const rows = store.db.prepare(`SELECT id, asset, from_s, to_s, label, value, class FROM range_facts WHERE project = ? AND lower(kind) = '${KEEP_OUT}' AND superseded_by IS NULL AND checked != 'rejected' ORDER BY event`).all(project); if (!rows.length) return NOTHING;
  const ctx = createProjectContext(store, project, AGENT); const { canonicalOf, siblingsOf } = copyIndexOf(store, project); const by = new Map();
  for (const r of rows) {
    const v = safeJson(r.value) ?? {}; const a = store.getAsset(r.asset); if (!a) continue; const long = Number(a.duration) || 0; const one = canonicalOf.get(r.asset) ?? r.asset;
    const x = by.get(one) ?? { clip: r.asset, ids: [...new Set([r.asset, ...(siblingsOf.get(r.asset) ?? [])].flatMap((id) => [id, ...ctx.aliasesOf(id)]))], limits: [] }; by.set(one, x);
    // One that says neither is taken for the stricter of the two.
    x.limits.push({ limit: v.limit === ASK ? ASK : NEVER, whole: v.whole === true || a.type === 'image' || (r.from_s <= 1e-6 && long > 0 && r.to_s >= long - END_S), in_s: r.from_s, out_s: r.to_s, why: (typeof v.why === 'string' && v.why.trim()) || r.label || null, class: r.class, fact: r.id });
  }
  const clips = [...by.values()]; const never = new Map();
  for (const x of clips) { const l = x.limits.filter((k) => k.limit === NEVER); if (l.length) { const spans = l.some((k) => k.whole) ? true : mergeSpans(l.map((k) => [k.in_s, k.out_s])); for (const id of x.ids) never.set(id, spans); } }
  return { clips, of: new Map(clips.flatMap((x) => x.ids.map((id) => [id, x]))), never };
}
// { clips: [{ clip, ids: all it goes by, limits: [{ limit, whole, in_s, out_s, why, class, fact }] }], of: Map(id -> one of them),
// never: Map(id -> true for the whole clip, or [[from, to]]) }, kept for as long as nothing is written.
const kept = new WeakMap();
export function keptOut(store, project) {
  const head = store.head?.()?.hash ?? null; let of = kept.get(store); if (!of || of.head !== head || head === null) { of = { head, films: new Map() }; kept.set(store, of); }
  if (!of.films.has(project)) of.films.set(project, read(store, project)); return of.films.get(project);
}
// Map(id -> true or [[from, to]]), for whoever offers clips, and what of [[from, to]] is left beside one of them.
export const neverOf = (store, project) => keptOut(store, project).never;
export const leftOf = (spans, never) => (never === true ? [] : never ? subtractSpanList(spans, never) : spans);
// What no moment is made of and no first cut is laid from (range-facts-store.mjs, dead): a clip's seconds as they are there, with these added.
export function withNever(store, project, by) {
  for (const [id, x] of neverOf(store, project)) { const of = by.get(id) ?? { dead: [], payoffs: [] }; by.set(id, { ...of, dead: [...of.dead, ...(x === true ? [[0, Number(store.getAsset(id)?.duration) || DAY_S]] : x).map(([from_s, to_s]) => ({ from_s, to_s, kind: KEEP_OUT, label: NEVER, source: 'agent', checked: 'unverified' }))] }); }
  return by;
}
// Whether any of these seconds of a clip is never to be used.
export const neverAt = (store, project, id, in_s, out_s) => { const x = neverOf(store, project).get(id); return x === true || !!x?.some(([a, b]) => in_s < b - 1e-3 && out_s > a + 1e-3); };
// What the list says of these seconds of a clip, the stricter first.
export function limitsAt(store, project, id, in_s = null, out_s = null) {
  const x = keptOut(store, project).of.get(id); if (!x) return []; const touches = (l) => l.whole || in_s === null || (in_s < l.out_s - 1e-3 && out_s > l.in_s + 1e-3);
  return x.limits.filter(touches).sort((a, b) => (a.limit === b.limit ? a.in_s - b.in_s : a.limit === NEVER ? -1 : 1));
}

// ---------- as it is told ----------

// Whether the person is to be asked before these seconds of a clip are used: { why: the reason, or null }, or null where they are not.
export function askFirstAt(store, project, reader, id, in_s = null, out_s = null) {
  const l = keptOut(store, project).of.has(id) ? limitsAt(store, project, id, in_s, out_s).filter((x) => x.limit === ASK) : []; return l.length ? { why: l.find((x) => x.why && (reader.owner || reader.seen(project, x.class)))?.why ?? null } : null;
}

// Moments ([{ asset, ... }], span: from when to when each of them is) as an agent is offered them: those of what is never to be used are left out, and how many
// that were is said. All of them for the person, and of a clip that is asked for by itself. asks: what stands beside one the person is to be asked about first.
export function offered(store, project, reader, list, { span, asset = null }) {
  const asks = (m) => { const a = reader.owner ? null : askFirstAt(store, project, reader, m.asset, ...span(m)); return a ? { ask_first: a.why ?? true } : {}; }; if (reader.owner || asset) return { list, asks, line: null };
  const open = list.filter((m) => !neverAt(store, project, m.asset, ...span(m))); const n = list.length - open.length; return { list: open, asks, line: n ? `${num(n)} more ${n === 1 ? 'is' : 'are'} of what is never to be used in this film, and left out.` : null };
}

// The same as a reader may have it: nothing of what the person holds back, and the reason only where they may read it.
function toldTo(store, project, reader, clips = keptOut(store, project).clips) {
  if (!reader.owner && !reader.seen(project, 'D')) return []; const may = (x, l) => reader.owner || (store.heldOf(x.clip) !== true && reader.shown({ asset: x.clip, ...(l.whole ? {} : { in_s: l.in_s, out_s: l.out_s }) }) !== false);
  return clips.map((x) => ({ ...x, limits: x.limits.filter((l) => may(x, l)).map((l) => (reader.owner || reader.seen(project, l.class) ? l : { ...l, why: null })) })).filter((x) => x.limits.length);
}
const short = (t, most = WHY) => (t.length > most ? `${t.slice(0, most - 4).replace(/\s+\S*$/, '')} ...` : t.replace(/[.\s]+$/, ''));
export const atSeconds = (l) => (l.whole ? '' : ` at ${s1(l.in_s)} to ${s1(l.out_s)} s`);
const fields = (x, l) => ({ clip: x.clip, ...(l.whole ? {} : { in_s: round6(l.in_s), out_s: round6(l.out_s) }), ...(l.why ? { why: short(l.why, TOLD) } : {}) });
const HEAD = { [NEVER]: 'Never to be used', [ASK]: 'Ask the person before it is used' };
// Where a cut shows it: 'seen at 1:06.6 and 2:10', and heard, where its sound is laid by itself and not under its own picture.
function shownAt(x, l) {
  const at = x.shots.filter((s) => s.facts.includes(l.fact)); const seen = at.filter((s) => !s.heard); const heard = at.filter((s) => s.heard && !seen.some((y) => Math.abs(y.film_in_s - s.film_in_s) < 0.1));
  const where = ([k, how]) => { const known = k.filter((s) => Number.isFinite(s.film_in_s)); return known.length ? `${how} at ${known.slice(0, 4).map((s) => clockTenths(s.film_in_s)).join(', ')}${k.length > 4 ? ` and ${num(k.length - 4)} more times` : ''}` : `${how} ${k.length === 1 ? 'once' : `${num(k.length)} times`}, not known where in the film`; };
  return [[seen, 'seen'], [heard, 'heard']].filter(([k]) => k.length).map(where).join(' and ');
}
// 'Never to be used: a51... (why), a77... at 143.1 to 160 s (why). Ask the person before it is used: ...', each with where a cut shows it, where the list is of one
// (keptOutInFilm). name: what a clip is called there.
export function keepOutLine(list, { name = (x) => x.clip, most = NAMED } = {}) {
  const say = (limit) => { const l = list.flatMap((x) => x.limits.filter((k) => k.limit === limit).map((k) => `${name(x)}${atSeconds(k)}${k.why ? ` (${short(k.why)})` : ''}${x.shots ? `, ${shownAt(x, k)}` : ''}`)); return l.length ? `${HEAD[limit]}: ${l.slice(0, most).join(list[0].shots ? '; ' : ', ')}${l.length > most ? ` and ${num(l.length - most)} more` : ''}.` : null; };
  return [say(NEVER), say(ASK)].filter(Boolean).join(' ') || null;
}

// What is said of one clip, or of these seconds of it: { limits, line: 'Never to be used at 143.1 to 160 s: why. Ask the person before it is used: why.' }, or null.
export function saidOfClip(store, project, id, { in_s = null, out_s = null, reader = AGENT } = {}) {
  const x = keptOut(store, project).of.get(id); if (!x) return null; const [mine] = toldTo(store, project, reader, [{ ...x, limits: limitsAt(store, project, id, in_s, out_s) }]); if (!mine) return null;
  return { limits: mine.limits, line: mine.limits.map((l) => `${HEAD[l.limit]}${atSeconds(l)}${l.why ? `: ${short(l.why, TOLD)}` : ''}.`).join(' ') };
}
// Of the clips of a folder ([{ media }]): which of them are to be left out of a list, how many are to be asked about, and what is said of both before the list. how: where
// it says which ones and why.
export function keptOutIn(store, project, clips, { how = null } = {}) {
  const here = new Set(clips.map((c) => keptOut(store, project).of.get(c.media)).filter(Boolean)); const list = toldTo(store, project, AGENT, [...here]); if (!list.length) return { line: null };
  const [never, ask] = [tallyOf(list, NEVER), tallyOf(list, ASK)]; const asked = many(ask); return { ...(many(never) ? { never } : {}), ...(asked ? { ask_first: ask } : {}), line: [neverSaid(never), asked && askSaid(ask), how && `Which ones, and why: ${how}`].filter(Boolean).join(' ') };
}

// An answer that names such a clip, with that said first, before it only its own address.
export function withKeptOut(store, project, reader, res) {
  if (!project || !res || typeof res !== 'object' || Array.isArray(res)) return res; const all = toldTo(store, project, reader); if (!all.length) return res;
  const text = JSON.stringify(res) ?? ''; const named = all.filter((x) => x.ids.some((id) => text.includes(id))); if (!named.length) return res;
  const of = (limit) => named.flatMap((x) => x.limits.filter((l) => l.limit === limit).map((l) => fields(x, l))); const [never, ask] = [of(NEVER), of(ASK)]; const more = Math.max(never.length - NAMED, 0) + Math.max(ask.length - NAMED, 0); const { uri, ...rest } = res;
  const say = [never.length ? `${num(never.length)} ${never.length === 1 ? 'is' : 'are'} never to be used` : null, ask.length ? `${num(ask.length)} only once the person was asked` : null].filter(Boolean).join(', and ');
  return { ...(uri === undefined ? {} : { uri }), keep_out: { line: `Of the clips named here ${say}.`, ...(never.length ? { never: never.slice(0, NAMED) } : {}), ...(ask.length ? { ask_first: ask.slice(0, NAMED) } : {}), ...(more ? { left_out: more, all: `cut0://facts/${project}?kind=${KEEP_OUT}` } : {}) }, ...rest };
}

// Which of them a cut shows or lets be heard, by the seconds of each shot: [{ clip, ids, limits, shots: [{ shot, part, film_in_s, in_s, out_s, facts }] }]. Of a shot whose
// seconds in the clip are not known every limit of the clip is told. facts: which of the limits each shot is of.
export function keptOutInFilm(store, project, tl, reader = AGENT) {
  const out = new Map(); const put = (asset, in_s, out_s, shot) => { const l = limitsAt(store, project, asset, in_s, out_s); if (!l.length) return; const x = keptOut(store, project).of.get(asset); const of = out.get(x) ?? { clip: x.clip, ids: x.ids, limits: new Set(), shots: [] }; for (const k of l) of.limits.add(k); of.shots.push({ ...shot, ...(in_s === null ? {} : { in_s: round6(in_s), out_s: round6(out_s) }), facts: l.map((k) => k.fact) }); out.set(x, of); };
  for (const s of tl?.shots ?? []) if (s.asset) put(s.asset, s.src_in_s ?? null, s.src_out_s ?? s.src_in_s ?? null, { shot: s.index, part: s.part, film_in_s: s.film_in_s });
  for (const v of tl?.voices ?? []) put(v.asset, v.in_s, v.in_s + Math.max(0, v.end_s - v.at_s), { heard: true, film_in_s: v.at_s });
  return toldTo(store, project, reader, [...out.values()].map((x) => ({ ...x, limits: [...x.limits] })));
}

// The same of a version as it is held against the rules (continuity/plain-findings.mjs): one entry for each limit of each clip that is in it,
// [{ asset, limit, in_s, out_s, why, shots: [where] }], without the seconds where it is of the whole clip.
export function keptOutUses({ uses, project, store, reader, placeOf }) {
  const { of } = keptOut(store, project); const out = new Map(); if (!of.size) return [];
  for (const { it, target } of uses) {
    const x = target && it.enabled !== false && it.kind !== 'gap' && it.kind !== 'transition' ? of.get(it.asset) : null; if (!x || (!reader.owner && it.held)) continue;
    const at = placeOf(it); const [mine] = toldTo(store, project, reader, [{ ...x, limits: limitsAt(store, project, it.asset, at.source_in_s ?? null, at.source_out_s ?? null) }]);
    for (const l of mine?.limits ?? []) { if (!out.has(l.fact)) out.set(l.fact, { asset: x.clip, limit: l.limit, ...(l.whole ? {} : { in_s: round6(l.in_s), out_s: round6(l.out_s) }), why: l.why, shots: [] }); out.get(l.fact).shots.push(at); }
  }
  return [...out.values()].sort((a, b) => (a.limit === b.limit ? 0 : a.limit === NEVER ? -1 : 1));
}

// How many clips a limit is of as a whole, and of how many more it is of some seconds.
export const tallyOf = (list, limit) => { const l = list.map((x) => x.limits.filter((k) => k.limit === limit)).filter((x) => x.length); const clips = l.filter((x) => x.some((k) => k.whole)).length; return { clips, in_part: l.length - clips }; };
const many = ({ clips: n, in_part: p }) => { const clips = (k) => `${num(k)} clip${k === 1 ? '' : 's'}`; return n && p ? `${clips(n)}, and some seconds of ${num(p)} more,` : n ? clips(n) : p ? `some seconds of ${clips(p)}` : null; };
const neverSaid = (t) => { const who = many(t); const are = t.clips === 1 && !t.in_part ? 'is' : 'are'; return who && `${who[0].toUpperCase()}${who.slice(1)} ${are} never to be used and ${are} not offered.`; };
const askSaid = (t) => `The person is to be asked before ${many(t)} ${t.clips === 1 && !t.in_part ? 'is' : 'are'} used.`;
// What a search or a list says to an agent that leaves them out: '58 clips, and some seconds of 6 more, are never to be used and are not offered.', or null. Of what the
// person holds back nothing is said, also not how much of it is on the list.
export const neverLine = (store, project) => neverSaid(tallyOf(toldTo(store, project, AGENT), NEVER));
// What a chat is told of it that begins, in two sentences and with where each of them stands: { line, never, ask_first, all }, or null where nothing is on it.
export function keepOutSaid(store, project, reader) {
  const list = toldTo(store, project, reader); if (!list.length) return null; const [never, ask] = [tallyOf(list, NEVER), tallyOf(list, ASK)]; const asked = many(ask); const all = `cut0://facts/${project}?kind=${KEEP_OUT}`;
  return { line: [neverSaid(never), asked && askSaid(ask)].filter(Boolean).join(' '), ...(many(never) ? { never } : {}), ...(asked ? { ask_first: ask } : {}), all };
}
