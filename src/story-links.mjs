// Links: what in the footage goes with what, and why. A cause and what came of it, a question and its answer weeks later, the same joke, the
// same person or place months apart, a thing that comes back, somebody who was always missing, two shots of one shape or one movement.
//
//   read("cut0://links/<project>?kind=joke&limit=12")            the best of the whole footage
//   read("cut0://links/<project>?asset=<clip>&t=<second>")       what could come after this, what set it up, and what is against each
//   joinsOf(store, project, reader) -> (a, b) => { why, kind, sure } | null
//
// Two clips in which one long line is heard by two cameras are one moment and no link, and where a camera's clock is off nothing rests on when
// its clips were filmed (link-clocks.mjs). Few that hold are told, and not many that may.
//
// One answer made of what is known already: what is said (speech-search.mjs, pairs-said.mjs, said-again.mjs), what somebody or a model
// wrote (happenings.mjs, moments-read.mjs), set-ups that came otherwise (pairs.mjs), set-ups and pay-offs that were sent (level_records),
// who is there (people.mjs), and what was measured of the pictures (link-marks.mjs). No text is held against every other: a word that is
// rare in the film leads to the few places it is in. A word of every day (everyday-words.mjs), or one that is in many happenings, leads nowhere.
//
// Every link says how it is known and how sure it is. `sure` is what the rule gives, from 0 to 1, and no share that was counted.
import { ASSET_ID } from './records.mjs';
import { onlyTakes } from './addresses.mjs';
import { STAYS } from './clips-out.mjs';
import { compareInTurns } from './copies.mjs';
import { EVERYDAY, HOUSEHOLD, TALK, saysMuch } from './everyday-words.mjs';
import { canSeeSpeech, n, round2 } from './footage/common.mjs';
import { unsureOf, NOT_MEASURED } from './footage/doubt.mjs';
import { heardLine, heardOf } from './footage/looked.mjs';
import { waysOf } from './footage/meanings.mjs';
import { GOES_WRONG, mishapsIn } from './footage/mishaps.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { groupsOf, readHappenings, seenByClip } from './happenings.mjs';
import { LOOK_HERE } from './happenings/by-mac.mjs';
import { saidBy } from './happenings/store.mjs';
import { overlaps } from './holds.mjs';
import { momentsTurnedDown, momentsUnsure } from './kept-in-film.mjs';
import { judgedIn, pairKey } from './link-verdicts.mjs';
import { SAME, alikeIn, leftToMark } from './link-marks.mjs';
import { RULES, lastSet, setSoon } from './links-kept.mjs';
import { certainIn, isSpot, namesIn } from './link-certain.mjs';
import { doubtfulClocks, sameMomentsIn } from './link-clocks.mjs';
import { filmUsesByAsset } from './moments.mjs';
import { momentsIn } from './moments-read.mjs';
import { allPairs, asSaid } from './pairs.mjs';
import { aboutOf, doneIn, goesInto, isIn, saysAfterAll, sentencesOf, setUpsIn, wrongWith } from './pairs-said.mjs';
import { peopleOf } from './people.mjs';
import { Refusal } from './refusal.mjs';
import { saidAgain } from './said-again.mjs';
import { scopeOf } from './scene-work.mjs';
import { cachedCorpus } from './speech-search.mjs';
import { SPEECH_WITHHELD } from './speech-switch.mjs';
import { createProjectContext } from './timeline-expand.mjs';

// What everybody says of anything: such words alone join nothing, however seldom one sentence of them stands in the film.
const short7 = (l) => new Set(l.map((r) => (r.length > 7 ? r.slice(0, 7) : r)));
const plain = short7([...EVERYDAY, ...TALK]);
// And what every house and street has: enough for a vow that was broken or a question that was answered, but one here and one there is nothing that came back.
const household = short7([...HOUSEHOLD]);

export const KINDS = Object.freeze(['cause', 'joke', 'answer', 'missing', 'back', 'person', 'place', 'shape', 'movement']);
// The kinds of which one end comes first, whatever is laid out first in the film.
const ONE_WAY = new Set(['cause', 'joke', 'answer', 'missing', 'back']);
// What a kind is worth to a story beside the others.
const WORTH = { cause: 1, joke: 1, answer: 1, missing: 1, back: 0.75, person: 0.6, movement: 0.55, shape: 0.55, place: 0.5 };
const FEW = 12; const MANY = 60; const NEXT = 6; const NEAR_S = 5;
const DAY = 86400;
const num = (x) => typeof x === 'number' && Number.isFinite(x);

export function parseLinks(query) {
  onlyTakes(query, 'links'); const limit = query.has('limit') ? Number(query.get('limit')) : null; const kind = query.get('kind') || null; const asset = query.get('asset') || null; const t = query.has('t') ? Number(query.get('t')) : null;
  if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > MANY)) throw new Refusal({ field: 'limit', fix: `limit is a whole number from 1 to ${MANY}.` });
  if (kind && !KINDS.includes(kind)) throw new Refusal({ field: 'kind', fix: `kind is one of ${KINDS.join(', ')}.` });
  if (asset && !ASSET_ID.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is the id of a clip, like a0123456789abcdef.' });
  if (t !== null && !(asset && t >= 0)) throw new Refusal({ field: 't', fix: 't is a second of the clip that asset names.' });
  return { limit, kind, asset, t };
}

// ---------- what there is to link ----------

const LAUGH_SURE = 0.4; const LAUGH_AFTER_S = 5;
const roots = new Map();
// Two words that mean the same are one: a cup and a mug.
const same = new Map();
function oneOf(r, word) {
  if (!same.has(r)) { const all = waysOf(word).filter((x) => x.weight >= 0.9 && x.stems.length === 1).map((x) => x.stems[0]).filter(saysMuch); same.set(r, saysMuch(r) && all.length ? all.sort()[0] : r); } return same.get(r);
}
// Of a long word the beginning: undulating and an undulation.
const LONG = 7; const shortened = (r) => (r.length > LONG ? r.slice(0, LONG) : r);
const rootIn = (w) => { if (/n['’]t$/i.test(w)) return null; const [r] = aboutOf(w.replace(/['’](?:s|ve|m|re|ll|d|t)$/iu, '')); return r ? shortened(oneOf(r, w.toLowerCase())) : null; };
// The roots of a text, each with the word it stands as there.
function rootsOf(text) {
  let x = roots.get(text); if (x) return x; x = new Map(); for (const w of String(text).match(/[\p{L}]+(?:['’][\p{L}]+)?/gu) ?? []) { const r = rootIn(w); if (r && !x.has(r)) x.set(r, w.toLowerCase()); }
  if (roots.size > 50000) roots.clear(); roots.set(text, x); return x;
}
const cut = (t, most = 110) => { const s = String(t).replace(/\s+/g, ' ').trim(); return s.length <= most ? s : `${s.slice(0, s.lastIndexOf(' ', most - 4))} ...`; };

// All that is known of the footage for this reader, piece by piece: { hs, clipOf, at, units, laughs, holdOf, closed }.
function worldOf(store, project, reader) {
  const { happenings } = readHappenings(store, project, reader); const groups = groupsOf(store, project); const itemOf = new Map(groups.items.map((x) => [x.id, x])); const clipOf = new Map(groups.items.flatMap((x) => x.files.map((f) => [f, x.id])));
  const { mergedHoldOf } = createProjectContext(store, project, reader); const holds = new Map(); const holdOf = (c) => { if (!holds.has(c)) holds.set(c, mergedHoldOf(c)); return holds.get(c); };
  const clocks = doubtfulClocks(groups.items); const at = new Map(); const hs = happenings.map((h, i) => { const t = h.clips.filter((c) => !clocks.off.has(c.asset)).map((c) => itemOf.get(c.asset)?.start).filter(num); for (const c of h.clips) { const x = itemOf.get(c.asset); at.set(c.asset, { h: i, start: num(x?.start) ? x.start : null, clock: clocks.off.get(c.asset) ?? 0, zone: x?.zone ?? null, dur: Number(x?.dur) || Number(c.s) || 0, photo: !!c.photo }); } return { id: h.id, t: t.length ? Math.min(...t) : null, h }; });
  // Where a laugh is heard: what is held back of a clip is in no laugh.
  const laughs = new Map(); for (const [id, windows] of projectClipProfiles(store, project, reader).laughs ?? []) { const c = clipOf.get(id); const hold = c && holdOf(c); if (!c || !windows || hold === true) continue; const l = windows.filter((w) => w.sure >= LAUGH_SURE && !(Array.isArray(hold) && overlaps(w.t, w.t + w.d, hold))).map((w) => [w.t, w.t + w.d]); if (l.length) laughs.set(c, l); }
  const laughAt = (c, from, to) => (laughs.get(c) ?? []).find(([a, b]) => b > from && a < to + LAUGH_AFTER_S) ?? null;
  const units = []; const put = (u) => { const x = at.get(u.clip); if (!x || !u.text) return; units.push({ ...u, id: units.length, h: x.h, start: x.start, from: round2(Math.max(0, u.from)), to: round2(Math.min(x.dur || Infinity, u.to)), roots: rootsOf(u.text) }); };
  // What is said, a sentence at a time.
  const words = canSeeSpeech(reader, project, 'P'); const segments = words ? cachedCorpus(store, project, reader).segments : []; const sentences = new Map();
  for (const [file, of] of Map.groupBy(segments, (s) => s.asset)) {
    const clip = clipOf.get(file); if (!clip || sentences.has(clip)) continue; const all = sentencesOf(of); sentences.set(clip, all);
    for (const s of all) { s.said = asSaid(of, s) || s.text; const line = of.find((x) => x.segment_in_s <= s.from_s + 0.01 && x.segment_out_s >= s.from_s); const doubt = unsureOf(line?.clear); put({ clip, by: 'said', text: s.said, from: s.from_s, to: s.to_s, s, asked: s.asked || ASKS.test(s.text), funny: !!laughAt(clip, s.to_s - 0.5, s.to_s), ...(doubt && doubt !== NOT_MEASURED ? { doubt } : {}) }); }
  }
  // What somebody or a model wrote of what is seen.
  const seen = seenByClip(store, project, reader); const told = new Set();
  for (const [file, x] of seen) {
    const clip = clipOf.get(file); if (!clip || told.has(clip)) continue; told.add(clip); const { dur } = at.get(clip) ?? { dur: 0 };
    const line = (what, from, to, by, whole = false) => { const m = mishapsIn(what); const wrong = m.find((y) => y.mark === GOES_WRONG)?.said ?? wrongWith(what); put({ clip, by: 'seen', text: what, from, to, ...(whole ? { whole } : {}), writer: saidBy(by), model: !['agent', 'person'].includes(by.by), wrong, funny: m.length > 0 || LAUGHS.test(what) || !!laughAt(clip, from, whole ? from : to) }); };
    if (x.what) line(x.what, num(x.at_s) ? x.at_s - 1 : 0, num(x.at_s) ? x.at_s + 2 : dur, x, !num(x.at_s)); for (const p of x.parts) line(p.what, p.from_s, p.to_s, p);
  }
  // What turns in the clips, as the model on this Mac saw it.
  const moments = momentsIn(store, project, reader).filter((m) => clipOf.has(m.asset) && !m.words_kept);
  for (const m of moments) put({ clip: clipOf.get(m.asset), by: 'seen', text: [m.turn.what, m.after?.what, m.reaction, m.know_first].filter(Boolean).join('. '), tells: m.turn.what, from: m.turn.from_s, to: m.turn.to_s, writer: 'a model on this Mac', model: true, funny: m.kind === 'joke', wrong: m.kind === 'trouble' ? m.turn.what : null });
  const moment = sameMomentsIn(segments, { clipOf, camOf: (c) => itemOf.get(c)?.cam ?? null });
  // What is said and what is seen in the same seconds are of one moment: the words of both say what it is about.
  for (const of of Map.groupBy(units, (u) => u.clip).values()) for (const u of of) { u.near = of.length === 1 ? of : of.filter((o) => o.from < u.to + AROUND_S && o.to > u.from - AROUND_S); u.around = new Set(u.near.flatMap((o) => [...o.roots.keys()])); }
  return { hs, clipOf, at, units, sentences, laughAt, laughs, holdOf, moments, segments, happenings, words, moment, off: clocks.off, cameras: [...new Set(groups.items.map((x) => x.cam))] };
}
const AROUND_S = 12;
const LAUGHS = /\b(?:laugh|giggl|crack(?:s|ed)? up|burst(?:s|ing)? out)/i;
// Asked without the mark of a question, as a recogniser leaves it out.
const ASKS = /^(?:(?:okay|so|and|but|hey|guys|wait) \|? ?)*(?:where|who|whose|when|why|what|which|how) (?:is|are|was|were|did|does|do|has|have|will|would|can|could|happened|many|much|long|far|come)\b/;

// ---------- the links ----------

const daysOf = (s) => s / DAY;
export const gapSaid = (s) => { const d = Math.round(daysOf(s)); if (s >= 1.5 * DAY) return n(d, 'day'); const h = Math.round(s / 3600); return h >= 2 ? n(h, 'hour') : n(Math.max(1, Math.round(s / 60)), 'minute'); };
// How far apart two ends are for a story, 0 to 1: months are more than days, and seconds are next to nothing.
const FULL_DAYS = 45;
const farOf = (x) => (x.same === 'clip' ? 0.1 : x.same === 'happening' ? 0.15 : x.apart_s === null ? 0.35 : 0.35 + 0.65 * Math.min(1, Math.log1p(daysOf(x.apart_s)) / Math.log1p(FULL_DAYS)));

function makeLinks(store, project, reader, w) {
  const { hs, at } = w; const H = Math.max(1, hs.length); const out = []; const timed = (p, q) => num(p?.start) && num(q?.start) && p.clock === q.clock;
  // One link: the ends in the order they were filmed, or null where they cannot be.
  // rests: every stretch its words come from, for who looks later whether one of them is held back by then.
  const link = (kind, a, b, { why, known, sure, rare = 0.7, thing = null, also = [], rests = [], told = false }) => {
    if (a.clip === b.clip && a.from < b.to && b.from < a.to && kind !== 'cause') return null; const [p, q] = [at.get(a.clip), at.get(b.clip)]; if (!p || !q) return null;
    // Two clips of one moment are no link, and what came first or how much later it was says nothing where a clock is off. Only where a person or an agent sent the two together it stands.
    if (a.clip !== b.clip && (w.moment.same(a.clip, b.clip) || (!told && !timed(p, q)))) return null; if (round2(sure) < LEAST_SURE) return null;
    const apart_s = a.clip === b.clip ? Math.max(0, b.from - a.to) : timed(p, q) ? Math.abs(q.start + b.from - p.start - a.from) : null; const same = a.clip === b.clip ? 'clip' : p.h === q.h ? 'happening' : null;
    const x = { kind, a: endOf(a), b: endOf(b), also: also.map(endOf), why, known: [...new Set(known)], sure: round2(Math.max(0.05, Math.min(0.95, sure))), apart_s, same, thing, ...(NAMED.has(kind) ? { named: true } : {}), rests: restsOf([a, b, ...also, ...rests]) };
    x.score = WORTH[kind] * (0.25 + 0.75 * farOf(x)) * (0.4 + 0.6 * Math.max(0, Math.min(1, rare))) * (0.35 + 0.65 * x.sure); out.push(x); return x;
  };
  const before = (a, b) => { const [p, q] = [at.get(a.clip), at.get(b.clip)]; return a.clip === b.clip ? a.from <= b.from : timed(p, q) ? p.start + a.from <= q.start + b.from : null; };
  const gap = (a, b) => { const [p, q] = [at.get(a.clip), at.get(b.clip)]; return timed(p, q) ? gapSaid(Math.abs(q.start - p.start)) : null; };
  const maybe = wordLinks(w, H, link, before, gap, judgedIn(store, project)); againLinks(w, link, before, gap); causeLinks(store, project, reader, w, link); peopleLinks(store, project, reader, w, H, link, gap); const changed = changedIn(store, project, w); placeLinks(w, H, link, gap, changed); alikeLinks(store, project, reader, w, link, before, gap, changed);
  return { list: bestOf(tidy(out, w.moment.root)), maybe };
}
// What its own rule holds for less likely than this is not told.
const LEAST_SURE = 0.45;
const NAMED = new Set(['person', 'missing', 'place']);
const restsOf = (us) => [...new Map(us.map((u) => [u.clip, round2(u.from), round2(u.to)]).map((x) => [x.join(' '), x])).values()];
const endOf = (u) => ({ clip: u.clip, in_s: round2(u.from), out_s: round2(u.to), ...(u.whole ? { whole: true } : {}), ...(u.by === 'said' ? { said: cut(u.text) } : u.text ? { seen: cut(u.tells ?? u.text) } : {}), ...(u.doubt ? { doubt: u.doubt } : {}) });
const knownBy = (...us) => us.flatMap((u) => (u.by === 'said' ? ['words'] : u.model ? ['a guess by the model'] : [u.writer === 'the person' ? 'a person' : 'an agent who looked']));

// What two texts have in common, as it stands in the later one: "frying pan".
function thingIn(text, shared, rare) {
  let best = null; let now = [];
  const close = () => { const k = now.filter((x) => rare.has(x.r)).length; if (k && (!best || k > best.k || (k === best.k && now.length > best.now.length))) best = { k, now }; now = []; };
  for (const word of String(text).match(/[\p{L}]+(?:['’][\p{L}]+)?|[^\s\p{L}]+/gu) ?? []) { const r = rootIn(word); if (r && shared.has(r)) now.push({ r, word: word.toLowerCase() }); else close(); } close();
  return best?.now.map((x) => x.word).join(' ') ?? [...rare].join(', ');
}
// In how many happenings a word may be that is rare: next to nothing more in a large film than in a small one, where a share would call a word
// of 40 happenings rare. Of a film so large that chance alone brings many words up twice (LARGE) it is the days that count, one word in both
// says little, and what they have in common of all they say counts besides.
const LEAST_CAP = 3; const MOST_CAP = 4; const SHARE = 0.04; const SAID_CAP = 5; const SAID_MOST = 8; const SAID_SHARE = 0.1; const LARGE = 80; const DAY_HAPPENINGS = 12; const COVER = 0.6; const PAYS = 0.1;
export const chanceIn = (H) => 1 - Math.min(1, (LARGE / H) ** 0.25);
const ONE_WORD = 0.42; const PLAIN = 0.3; const LEAST = 0.3; const LEAST_FEW = 0.25; const FEW_THERE = 30; const FAR_DAYS = 3; const BACK_DAYS = 1; const EACH = 2; const MOST_ASKED = 400;
const SET_SAID = { warning: 'Somebody said not to, or to take care', never: 'Somebody said they would not', boast: 'Somebody said it would be easy', bet: 'A bet was made', claim: 'Somebody said how it is', plan: 'A plan was said', question: 'Somebody asked whether it holds', count: 'A rule was said' };
// The words two moments share that few others have, and what that makes of the two.
function wordLinks(w, H, link, before, gap, judged) {
  const at = (a, b) => { const [p, q] = [w.at.get(a.clip), w.at.get(b.clip)]; return Math.abs(q.start - p.start) / DAY; };
  // What a person or an agent who looked said may come back counts also where it is an everyday thing, if it is said which one: "the yellow kettle", and
  // not "a kettle". What the model on this Mac names in every happening are things that could be seen anywhere.
  const noted = w.happenings.filter((h) => h.comes_back?.length && h.raw?.wrote?.comes_back !== 'local').flatMap((h) => h.comes_back.map((t) => [...rootsOf(typeof t === 'string' ? t : t?.what ?? '').keys()])).filter((l) => l.length > (l.every((r) => household.has(r)) ? 2 : l.every((r) => plain.has(r) || household.has(r)) ? 1 : 0));
  const named = new Set(noted.flat());
  // One certain thing that is in both, as far as the words say: noted as one that comes back, a name, or "my", lost, given, broken or talked about at each end. Else null.
  const certain = (a, b, telling) => {
    if (noted.some((l) => l.every((r) => a.around.has(r) && b.around.has(r)))) return 'noted'; if (!telling.length) return null;
    const at = (u, of) => new Set(u.near.flatMap((y) => [...of(y)])); const both = (of) => { const q = at(b, of); return [...at(a, of)].some((r) => q.has(r)); };
    return both((y) => namesIn(y.text, telling, rootIn)) ? 'name' : both((y) => certainIn(y.text, telling, { rootIn, by: y.by, model: y.model })) ? 'one' : null;
  };
  const by = new Map(); for (const u of w.units) for (const r of u.roots.keys()) { let l = by.get(r); if (!l) by.set(r, l = new Map()); const of = l.get(u.h); if (of) of.push(u); else l.set(u.h, [u]); }
  const cap = Math.max(LEAST_CAP, Math.min(MOST_CAP, Math.ceil(H * SHARE))); const capNamed = Math.max(SAID_CAP, Math.min(SAID_MOST, Math.ceil(H * SAID_SHARE))); const chance = chanceIn(H); const one = ONE_WORD * (1 - chance);
  const dayOf = (h) => (w.hs[h].t === null ? `h${h}` : Math.floor(w.hs[h].t / DAY)); const heard = new Map(); const often = (r) => heard.get(r) ?? 0; const weigh = (r) => Math.log((H + 1) / Math.max(1, often(r)));
  const shared = new Map(); const rarity = new Map();
  for (const [r, of] of by) heard.set(r, of.size);
  for (const [r, of] of by) {
    const most = named.has(r) ? capNamed : cap; const days = chance ? Map.groupBy(of, ([h]) => dayOf(h)) : null; if (chance ? days.size > most || of.size > DAY_HAPPENINGS : of.size > most) continue;
    const much = named.has(r) || !plain.has(r); rarity.set(r, H < 2 ? 0 : Math.max(0.2, Math.log((H + 1) / (days?.size ?? of.size)) / Math.log(H + 1)) * (much ? 1 : PLAIN));
    // Of each happening, or each day of a large film, the few that say most of it: a question, something said, something seen.
    const few = [...(days ? days.values().map((l) => l.flatMap(([, x]) => x)) : of.values())].flatMap((l) => { const pick = (is) => l.filter(is).sort((a, b) => !!b.funny - !!a.funny || !!b.wrong - !!a.wrong || !!a.whole - !!b.whole || a.roots.size - b.roots.size).slice(0, 2); return new Set([...pick((u) => u.asked), ...pick((u) => u.by === 'said' && !u.asked), ...pick((u) => u.by !== 'said')]).values().toArray(); });
    for (let i = 0; i < few.length; i++) for (let j = i + 1; j < few.length; j++) { if (few[i].clip === few[j].clip) continue; const k = `${Math.min(few[i].id, few[j].id)} ${Math.max(few[i].id, few[j].id)}`; if (!shared.has(k)) shared.set(k, null); }
  }
  const loose = new Map();
  // Of the same two happenings one of each kind, the best: and of a question all the times it was asked.
  const best = new Map(); const keep = (key, x) => { const was = best.get(key); if (!was || x.sure * x.rare > was.sure * was.rare) best.set(key, x); };
  for (const k of shared.keys()) {
    let [a, b] = k.split(' ').map((x) => w.units[Number(x)]); const order = before(a, b); if (order === false) [a, b] = [b, a];
    const all = new Set([...a.around].filter((r) => b.around.has(r))); const rare = new Set([...all].filter((r) => rarity.has(r))); const list = [...rare]; if (!list.length || w.moment.same(a.clip, b.clip)) continue; const rareness = 1 - list.reduce((p, r) => p * (1 - one * rarity.get(r)), 1); const more = Math.min(0.1, (all.size - rare.size) * 0.05); const same = a.h === b.h; const seenOnce = a.by !== 'said' || b.by !== 'said';
    const cover = chance ? coverOf(a, b, weigh) : 0; const strong = Math.min(1, rareness + more + COVER * chance * cover);
    // What little they have in common may be enough for who understands it: the model on this Mac is asked about the best of these.
    const telling = list.filter((r) => !plain.has(r)); const inBoth = telling.filter((r) => a.roots.has(r) && b.roots.has(r));
    if (order !== null && !same) { const far = at(a, b); const p = `${a.clip} ${b.clip}`; if (far >= FAR_DAYS && !(loose.get(p)?.weight >= strong)) loose.set(p, { a, b, weight: strong, days: Math.round(far) }); }
    // Words of every day alone are no link. What somebody who looked said may come back is one where one of the two is seen.
    if (!telling.length && !(list.some((r) => named.has(r)) && (a.by !== 'said' || b.by !== 'said'))) continue;
    // One word says that a thing came back where it stands as a thing in both: "a garden gnome", and not "she peels the tape" or "a long pale plank".
    const thingly = telling.length !== 1 ? 0 : [a, b].every((u) => asThing(u.text, telling[0], all)) ? 0.05 : -0.1;
    const paid = order !== null && !same ? paysIn(a, b) : null;
    // Two lines of who looked that alone have a word between them, in a large film: such a word is more than one that is only said twice.
    const alone = chance > 0 && strong + (paid ? PAYS : 0) < LEAST; if (alone && !(list.length === 1 && often(list[0]) === 2 && a.by !== 'said' && b.by !== 'said')) continue;
    if (!chance && rareness < (H < FEW_THERE && list.some((r) => named.has(r) || !plain.has(r)) ? LEAST_FEW : LEAST)) continue; const guess = [a, b].filter((u) => u.model).length * 0.06 + [a, b].filter((u) => u.doubt).length * 0.08; const thing = thingIn([b, ...b.near].find((u) => [...rare].some((r) => u.roots.has(r)))?.text ?? b.text, all, rare); const far = same ? null : gap(a, b); const later = far ? `${far} later` : 'in another clip'; const pair = `${a.h} ${b.h}`;
    const from = (l) => l.filter((u) => list.some((r) => u.roots.has(r))); const x = { a, b, rests: [...from(a.near), ...from(b.near), ...b.near.filter((u) => u.funny).flatMap((u) => [u, { clip: u.clip, from: u.to, to: u.to + LAUGH_AFTER_S }])], alone, thing: list.sort().join(' '), rare: strong, known: knownBy(...new Set([a, b, ...a.near.filter((u) => list.some((r) => u.roots.has(r) && !a.roots.has(r))), ...b.near.filter((u) => list.some((r) => u.roots.has(r) && !b.roots.has(r)))])) };
    if (order !== null && a.by === 'said' && a.asked && !b.asked) { if (inBoth.length && !same) keep(`answer ${pair} ${list.length > 1 ? '' : x.thing}`, { ...x, kind: 'answer', sure: 0.2 + strong * 0.65 - guess + thingly, why: `A question about "${thing}", and ${later} something that may answer it.` }); continue; }
    if (paid) { const set = paid; { keep(`cause ${pair}`, { ...x, a: set.p, b: set.q, kind: 'cause', known: knownBy(set.p, set.q), sure: 0.3 + strong * 0.5 - guess, why: `${SET_SAID[set.kind]}, and ${later} ${set.what}. "${thing}" is in both.` }); } }
    if (a.asked || b.asked) continue;
    // What is talked about all of one day does not come back in it.
    const things = telling.filter((r) => !household.has(r)); const certainly = certain(a, b, things); const both = things.length > 0 && a.near.some((u) => laughedAt(w, u, things)); if (same || order === null || at(a, b) < BACK_DAYS) continue;
    if (b.near.some((u) => laughedAt(w, u, telling) && u.from <= b.to + LAUGH_AFTER_S && u.to >= b.from - 1) && (paid || both || certainly)) { keep(`joke ${pair}`, { ...x, kind: 'joke', sure: 0.15 + strong * 0.65 + (both ? 0.12 : a.funny ? 0.08 : 0) - guess + (both ? Math.max(0, thingly) : thingly), why: `"${thing}" is in both, and ${later} it is something to laugh about.` }); continue; }
    // A kind of thing that is here and there comes back everywhere.
    if (!certainly) continue;
    keep(`back ${pair}`, { ...x, kind: 'back', rare: seenOnce || list.length > 1 ? strong : strong * 0.4, sure: (seenOnce ? 0.25 : 0.2) + strong * 0.65 - guess + Math.max(0, thingly), why: `"${thing}" comes back ${later}.` });
  }
  const maybe = []; const many = new Map();
  for (const x of [...loose.values()].sort((p, q) => q.weight - p.weight)) {
    if ([x.a, x.b].some((u) => (many.get(u.clip) ?? 0) >= EACH)) continue; for (const u of [x.a, x.b]) many.set(u.clip, (many.get(u.clip) ?? 0) + 1);
    const says = (u) => [...new Set(u.near.map((y) => (y.by === 'said' ? `somebody says "${cut(y.text, 160)}"` : `seen: ${cut(y.text, 160)}`)))].slice(0, 5).join('; '); const [a, b] = [says(x.a), says(x.b)]; const key = pairKey(a, b); const rests = [...x.a.near, ...x.b.near]; if (maybe.length < MOST_ASKED) maybe.push({ key, a, b, days: x.days, rests: restsOf(rests) });
    const v = judged.get(key); if (!v || v.silent) continue; const held = [...best.entries()].filter(([, y]) => y.a.clip === x.a.clip && y.b.clip === x.b.clip);
    if (v.kind === 'none') { for (const [, y] of held) y.sure *= 0.5; continue; } for (const [, y] of held) if (y.kind === v.kind) { y.sure = Math.min(0.9, y.sure + 0.2); y.known = [...y.known, 'a guess by the model']; } if (held.some(([, y]) => y.kind === v.kind)) continue;
    const a1 = (v.kind === 'answer' && x.a.near.find((u) => u.asked)) || x.a; best.set(`model ${key}`, { a: a1, b: x.b, rests, kind: v.kind, thing: key, rare: 0.75, sure: 0.5, known: ['a guess by the model'], why: v.why ?? 'The model on this Mac takes the two for one story.' });
  }
  const answers = [];
  for (const x of best.values()) { if (x.kind === 'answer') answers.push(x); else link(x.kind, x.a, x.b, x); }
  // Asked more than once and answered once is one link, from the first time on. Asked again on another occasion it is more of a question.
  for (const l of Map.groupBy(answers, (x) => `${x.b.id} ${x.thing}`).values()) {
    l.sort((p, q) => (before(p.a, q.a) ? -1 : 1)); const [x] = l; const times = l.length; const again = new Set(l.map((y) => y.a.h)).size > 1; const lately = gap(l.at(-1).a, x.b);
    link('answer', x.a, x.b, { ...x, sure: Math.max(...l.map((y) => y.sure)) + (again ? 0.12 : 0), rare: x.rare + (again ? 0.1 : 0), also: l.slice(1).map((y) => y.a), why: times > 1 ? `Asked ${times} times, and ${lately ? `${lately} after the last time` : 'later'} there is something that may answer it.` : x.why });
  }
  return maybe;
}
// Whether a word stands in a text as a thing: after "a", "the" or "my" with at most two words between, and before no "a" or "the" and no word it only describes, unless both have that word too: "a frying pan".
const BEFORE_IT = /^(?:a|an|the|this|that|these|those|my|your|his|her|our|their|its|some|any|another|every|no|one|two|three|four|five)$/i; const AFTER_IT = /(?:s|ed|ing|n['’]t)$|^(?:and|or|but|on|in|at|of|by|with|from|to|for|over|under|is|was|has|had|can|will|out|off|up|down|into|then|again|so|when|while|as|if|there|here|i|you|he|she|it|we|they|that|which|who)$/i;
function asThing(text, root, all) {
  const w = String(text).match(/[\p{L}]+(?:['’][\p{L}]+)?|[^\s\p{L}]+/gu) ?? [];
  return w.some((x, i) => rootIn(x) === root && [1, 2, 3].some((k) => BEFORE_IT.test(w[i - k] ?? '') && w.slice(i - k + 1, i).every((y) => /^\p{L}/u.test(y))) && (i + 1 >= w.length || !/^\p{L}/u.test(w[i + 1]) || AFTER_IT.test(w[i + 1]) || all.has(rootIn(w[i + 1]))));
}
// Whether it is this that people laugh about: it is in the very line the laugh comes on, or in what is seen when they do.
const LAUGH_ON_S = 2.5;
const laughedAt = (w, u, of) => u.funny && of.some((r) => u.roots.has(r)) && (u.by !== 'said' || (w.laughAt(u.clip, u.to - 0.5, u.to)?.[0] ?? Infinity) <= u.to + LAUGH_ON_S);
// How much of the shorter of two says what the other does, rare words more than common ones: 0 to 1. Of a single word half at the most.
function coverOf(a, b, weigh) {
  const all = (u) => [...u.roots.keys()].reduce((n, r) => n + weigh(r), 0); const both = [...a.roots.keys()].filter((r) => b.roots.has(r)).reduce((n, r) => n + weigh(r), 0); const least = Math.min(all(a), all(b));
  return least > 0 ? (both / least) * (Math.min(a.roots.size, b.roots.size) < 2 ? 0.5 : 1) : 0;
}
const paysIn = (a, b) => { for (const p of a.near) if (p.s && setsOf(p).length) for (const q of b.near) { const y = pays(p, q); if (y) return { ...y, p, q }; } return null; };
const setsOf = (u) => (u.sets ??= setUpsIn(u.s));
// What of what was said comes otherwise in what is seen or said later, or null.
function pays(a, b) {
  for (const set of setsOf(a)) {
    const done = b.by === 'seen' ? (set.deed && doneIn(b.text, set.deed)) || (set.denied && doneIn(b.text, set.denied)) : null; if (done) return { kind: set.kind, what: `it is done: "${done}"` }; if (set.kind === 'never' && b.by === 'seen' && goesInto(a.s.text) && isIn(b.text)) return { kind: set.kind, what: 'somebody goes in' };
    if (b.wrong && set.kind !== 'question') return { kind: set.kind, what: `it goes wrong: "${cut(b.wrong, 50)}"` }; if (set.denied && b.s && saysAfterAll(b.s, set.denied)) return { kind: set.kind, what: 'the opposite is said' };
  }
  return null;
}
// The same words said again in another happening.
function againLinks(w, link, before, gap) {
  if (!w.segments.length) return;
  for (const g of saidAgain(w.segments, { sameClip: (x) => w.clipOf.get(x) ?? x })) {
    const all = [...rootsOf(g.said).keys()]; const long = g.said.split(/\s+/).length; if (!all.some((r) => !plain.has(r))) continue;
    const takes = g.takes.map((t) => ({ clip: w.clipOf.get(t.asset), by: 'said', text: t.text, from: t.in_s, to: t.out_s })).filter((t) => w.at.get(t.clip)?.clock === 0).sort((p, q) => (before(p, q) === false ? 1 : -1)); const each = takes.filter((t, i) => !takes.slice(0, i).some((o) => w.at.get(o.clip).h === w.at.get(t.clip).h || w.moment.same(o.clip, t.clip))); if (each.length < 2) continue;
    const [a, b] = [each[0], each.at(-1)]; if (before(a, b) === null) continue; const funny = each.slice(1).some((t) => w.laughAt(t.clip, t.to - 0.5, t.to)); const far = gap(a, b);
    link(funny ? 'joke' : 'back', a, b, { why: `The same words are said ${each.length > 2 ? `${each.length} times, the last` : 'again'} ${far} later${funny ? ', and people laugh' : ''}.`, known: ['words', ...(funny ? ['measured'] : [])], sure: funny ? 0.8 : 0.7, rare: Math.min(1, 0.6 + long * 0.04) - (each.length > 6 ? 0.4 : 0), thing: all.sort().join(' '), also: each.slice(1, -1), rests: funny ? each.map((t) => ({ clip: t.clip, from: t.to, to: t.to + LAUGH_AFTER_S })) : [] });
  }
}

// ---------- one leads to the other ----------

const CAUSED_S = 3;
function causeLinks(store, project, reader, w, link) {
  const clip = (id) => w.clipOf.get(id) ?? id;
  if (w.words) for (const { set, x, clip: c } of allPairs(store, project, reader)) {
    const wrote = x.measured.some((m) => m.includes(' wrote ')); if (x.at === null && c.asset === set.asset) continue;
    link('cause', { clip: clip(set.asset), by: 'said', text: set.words, from: set.from_s, to: set.to_s }, { clip: clip(c.asset), from: x.from, to: x.to, ...(x.words ? { by: 'said', text: x.words } : {}) }, { why: x.why, known: ['words', wrote ? 'an agent who looked' : 'measured'], sure: 0.2 + x.weight * 0.13, rare: 0.7, thing: `pair ${set.asset} ${set.from_s}` });
  }
  // What the model on this Mac took for the cause of what turns.
  for (const m of w.moments) if (m.cause && num(m.cause.from_s) && m.cause.from_s < m.turn.to_s) {
    const c = clip(m.asset); const words = m.cause.by === 'words'; const said = words ? (w.sentences.get(c) ?? []).find((s) => s.from_s < m.cause.to_s && s.to_s > m.cause.from_s) : null;
    link('cause', { clip: c, from: m.cause.from_s, to: m.cause.to_s, ...(said ? { by: 'said', text: said.said } : { text: m.cause.what ?? '' }) }, { clip: c, from: m.turn.from_s, to: m.turn.to_s, text: m.turn.what }, { why: `${words ? 'Something is said' : 'A sound is heard'}, and then: ${cut(m.turn.what, 90).replace(/[.\s]+$/, '')}.`, known: ['a guess by the model'], sure: 0.45, rare: 0.6, thing: `turn ${m.id}` });
  }
  // The last thing said before a sudden movement and a splash, a crash or a scream at once.
  const { marks } = alikeIn(store, project);
  for (const [c, all] of w.sentences) {
    const hold = w.holdOf(c); if (hold === true) continue;
    for (const hit of marks.get(c)?.hits ?? []) {
      if (Array.isArray(hold) && overlaps(hit.from, hit.to, hold)) continue; const s = all.findLast((x) => x.to_s <= hit.at + 0.2 && hit.at - x.to_s <= CAUSED_S && x.words.length > 1); if (!s) continue; const sound = hit.what.replace(/_/g, ' ');
      link('cause', { clip: c, by: 'said', text: s.said, from: s.from_s, to: s.to_s }, { clip: c, from: hit.from, to: hit.to }, { why: `This is said ${round2(Math.max(0, hit.at - s.to_s)).toFixed(1)} s before a sudden movement and a sound (${sound}) at once. That it led to them is not known.`, known: ['words', 'measured'], sure: 0.3 + (/splash|crash|smash|shatter|break/i.test(hit.what) ? 0.15 : 0), rare: 0.6, thing: `hit ${c} ${hit.at}` });
    }
  }
  // What was sent as a set-up and its pay-off.
  const rows = store.db.prepare(`SELECT id, kind, author, target, asset, in_s, out_s, class, data FROM level_records AS r WHERE project = ? AND kind IN ('setup', 'payoff') AND ${STAYS('r')} ORDER BY event`).all(project).filter((r) => r.class === 'D' || reader.owner || reader.seen(project, r.class));
  for (const p of rows) {
    if (p.kind !== 'payoff') continue; const s = rows.find((x) => x.id === p.target); if (!s?.asset || !p.asset) continue; const end = (r) => { const c = clip(r.asset); const hold = w.holdOf(c); const from = r.in_s ?? 0; const to = r.out_s ?? w.at.get(c)?.dur ?? 0; return hold === true || (Array.isArray(hold) && overlaps(from, to, hold)) ? null : { clip: c, from, to, whole: r.in_s === null }; }; const [a, b] = [end(s), end(p)]; if (!a || !b) continue;
    let promise = null; try { promise = JSON.parse(s.data).promise; } catch { /* it stands without its words */ } const person = s.author === 'owner' || p.author === 'owner';
    link('cause', a, b, { why: promise ? `Set up as "${cut(promise, 80)}", and paid off here.` : 'One sets the other up.', known: [person ? 'a person' : 'an agent who looked'], sure: person ? 0.95 : 0.75, rare: 0.9, told: true, thing: `record ${s.id}` });
  }
}

// ---------- who is there ----------

const APART_DAYS = 7; const MISSED = 3; const OFTEN = 4; const TOGETHER = 2; const MOST_SEEN = 10;
function peopleLinks(store, project, reader, w, H, link, gap) {
  const all = new Map(); const add = (key, who, clip, from, to, whole) => { const x = w.at.get(clip); if (!x || !num(x.start)) return; const hold = w.holdOf(clip); if (hold === true || (Array.isArray(hold) && overlaps(from, to, hold))) return; let p = all.get(key); if (!p) all.set(key, p = { key, ...who, in: new Map() }); const l = p.in.get(x.h) ?? []; l.push({ clip, from, to, ...(whole ? { whole } : {}), start: x.start }); p.in.set(x.h, l); };
  const faces = peopleOf(store, project); const names = faces.named(reader);
  for (const p of faces.seenBy(reader)) for (const c of p.clips) { if (c.likely) continue; const r = [...(c.ranges ?? [])].sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0]; if (r) add(p.id, { name: names.get(p.id)?.name ?? null, how: 'picture', sure: 0.7, passing: !!p.passing }, w.clipOf.get(c.asset) ?? c.asset, r[0], r[1]); }
  for (const { h } of w.hs) { const known = new Map((h.who ?? []).map((p) => [p.key, p])); for (const c of h.clips) for (const k of c.who ?? []) { const p = known.get(k); add(k, { name: p?.name ?? null, looks: p?.looks ?? null, how: c.by === 'person' ? 'a person' : c.by === 'agent' ? 'an agent who looked' : 'a guess by the model', sure: 0.55 }, c.asset, num(c.at_s) ? Math.max(0, c.at_s - 1) : 0, num(c.at_s) ? c.at_s + 2 : w.at.get(c.asset)?.dur ?? 0, !num(c.at_s)); } }
  const said = (p) => p.name ?? cut(p.looks, 60); const order = (p) => [...p.in].sort(([, a], [, b]) => a[0].start - b[0].start);
  for (const p of all.values()) {
    const l = order(p); if (l.length < 2 || p.passing || !(p.name || p.looks)) continue; const often = l.length > Math.max(5, H * 0.2); const steps = often ? [[l[0], l.at(-1)]] : [...l.slice(1).map((x, i) => [l[i], x]), ...(l.length > 2 ? [[l[0], l.at(-1)]] : [])];
    for (const [[, a], [, b]] of steps) { if (b[0].start - a[0].start < APART_DAYS * DAY) continue; link('person', a[0], b[0], { why: `${said(p)} is in both, ${gap(a[0], b[0])} apart.`, known: [p.how], sure: p.sure, rare: Math.max(0.05, 1 - l.length / Math.max(6, H * 0.25)), thing: `person ${p.key}` }); }
  }
  // Who is often there, was missing from a run of happenings of the people they are with, and is back in a moment that is worth it.
  const people = [...all.values()].filter((p) => !p.passing && p.in.size >= OFTEN); const known = [...people].sort((p, q) => q.in.size - p.in.size).slice(0, MOST_SEEN); const found = [];
  for (const x of known) {
    const own = people.filter((p) => p !== x && p.how === x.how && [...p.in.keys()].filter((h) => x.in.has(h)).length >= TOGETHER); if (own.length < 2) continue;
    const theirs = w.hs.map((h, k) => ({ k, t: h.t, x: x.in.has(k), many: own.filter((p) => p.in.has(k)).length })).filter((h) => h.t !== null && (h.x || h.many >= 2)).sort((p, q) => p.t - q.t); let last = null; let run = []; let best = null;
    for (const h of theirs) {
      if (!h.x) { run.push(h.k); continue; }
      if (last !== null && run.length >= MISSED && !(best?.run.length >= run.length)) { const back = x.in.get(h.k).find((e) => worthIt(w, e)); if (back) best = { from: x.in.get(last)[0], back, run }; }
      last = h.k; run = [];
    }
    if (best) found.push({ x, ...best });
  }
  for (const { x, from, back, run } of found.sort((p, q) => q.run.length - p.run.length)) link('missing', from, back, { why: `${x.name || x.looks ? said(x) : `Somebody who is in ${x.in.size} happenings`} is not in the picture in the next ${run.length} happenings of the same people, and is back with this, ${gap(from, back)} later.`, known: [x.how], sure: x.sure + Math.min(0.15, (run.length - MISSED) * 0.03), rare: 0.95, thing: `missing ${x.key}`, also: run.map((k) => people.find((p) => p !== x && p.how === x.how && p.in.has(k)).in.get(k)[0]) });
}
// A moment that is worth coming back in: people laugh, something turns or goes wrong in it, or it is the best of its happening.
const worthIt = (w, e) => !!w.laughAt(e.clip, e.from, e.to) || w.moments.some((m) => (w.clipOf.get(m.asset) ?? m.asset) === e.clip) || w.hs[w.at.get(e.clip).h].h.best?.asset === e.clip || w.units.some((u) => u.clip === e.clip && u.by === 'seen' && (u.funny || u.wrong));

// ---------- where it is, and what the pictures have in common ----------

const PLACE_MOST = 10;
// What is otherwise at one spot the second time, in words, or null: nobody there and then many, light and then dark, the first day and the last. One
// spot that is as it was tells nothing.
const AROUND_END_S = 3; const FULL = 4; const DARKER = 25; const TRIP_DAYS = 7;
function changedIn(store, project, w) {
  const read = store.db.prepare("SELECT value FROM main.observations WHERE project = ? AND asset = ? AND name = 'vision.frames' ORDER BY event DESC LIMIT 1"); const kept = new Map();
  const at = (e) => {
    if (!kept.has(e.clip)) { let l = []; try { l = JSON.parse(read.get(project, e.clip)?.value ?? '{}').frames ?? []; } catch { /* not measured */ } kept.set(e.clip, l); } const hold = w.holdOf(e.clip); const [from, to] = e.whole ? [0, Infinity] : [e.from - AROUND_END_S, e.to + AROUND_END_S];
    const l = kept.get(e.clip).filter((f) => f.t >= from && f.t <= to && !(Array.isArray(hold) && hold.some(([a, b]) => f.t >= a && f.t <= b))); const light = l.map((f) => f.quality?.luma_mean).filter(num); const x = w.at.get(e.clip);
    return { most: l.length && l.every((f) => num(f.people)) ? Math.max(...l.map((f) => f.people)) : null, light: light.length ? light.reduce((s, v) => s + v, 0) / light.length : null, hour: x.start === null || x.zone === null ? null : (((x.start + x.zone * 60) % DAY) + DAY) % DAY / 3600, day: x.start === null || x.clock ? null : Math.floor((x.start + (x.zone ?? 0) * 60) / DAY) };
  };
  const days = [...w.at.values()].filter((x) => x.start !== null && !x.clock).map((x) => Math.floor((x.start + (x.zone ?? 0) * 60) / DAY)); const [first, last] = [days.reduce((a, b) => Math.min(a, b), Infinity), days.reduce((a, b) => Math.max(a, b), -Infinity)];
  const night = (p) => p.hour !== null && (p.hour >= 21 || p.hour < 5); const noon = (p) => p.hour !== null && p.hour >= 9 && p.hour < 17;
  return (a, b) => {
    const [p, q] = [at(a), at(b)]; const darker = (x, y) => x.light !== null && y.light !== null && y.light - x.light >= DARKER;
    if (p.most === 0 && q.most >= FULL) return `nobody is there, and then ${q.most} people`; if (p.most >= FULL && q.most === 0) return `${p.most} people are there, and then nobody`;
    if (noon(p) && night(q) && darker(q, p)) return 'by day, and then at night'; if (night(p) && noon(q) && darker(p, q)) return 'at night, and then by day';
    return last - first >= TRIP_DAYS && p.day === first && q.day === last ? 'on the first day and on the last' : null;
  };
}
function placeLinks(w, H, link, gap, changed) {
  const by = Map.groupBy(w.hs.filter((x) => x.t !== null && isSpot(x.h.place, w.cameras)), (x) => x.h.place.trim().toLowerCase()); const end = ({ h }) => { const b = h.best; const c = b && w.at.has(b.asset) ? { clip: b.asset, from: b.in_s, to: b.out_s } : null; return c ?? { clip: h.clips[0].asset, from: 0, to: w.at.get(h.clips[0].asset)?.dur ?? 0, whole: true }; };
  for (const [place, l] of by) {
    if (l.length < 2 || l.length > Math.max(4, Math.min(PLACE_MOST, H * 0.12))) continue; l.sort((a, b) => a.t - b.t); const steps = [...l.slice(1).map((x, i) => [l[i], x]), ...(l.length > 2 ? [[l[0], l.at(-1)]] : [])];
    for (const [a, b] of steps) { if (b.t - a.t < APART_DAYS * DAY) continue; const [p, q] = [end(a), end(b)]; const other = changed(p, q); if (!other) continue; link('place', p, q, { why: `Both are at ${cut(l[0].h.place, 60)}, ${gap(p, q)} apart: ${other}.`, known: ['the name of the place'], sure: 0.7, rare: 1 - l.length / Math.max(5, Math.min(PLACE_MOST * 1.25, H * 0.15)), thing: `place ${place}` }); }
  }
}
const ALIKE_SHARE = 0.03; const ALIKE_CAP = 3; const ALIKE_MOST = 6;
const manySaid = (k) => (k === 1 ? 'One person stands' : `${['', '', 'Two', 'Three', 'Four', 'Five'][k] ?? k} people stand`);
function alikeLinks(store, project, reader, w, link, before, gap, changed) {
  const { marks, pairs, of } = alikeIn(store, project); const most = Math.max(ALIKE_CAP, Math.min(ALIKE_MOST, Math.round(of * ALIKE_SHARE)));
  for (const p of pairs) {
    if (!w.at.has(p.a) || !w.at.has(p.b)) continue; const [a, b] = before({ clip: p.a, from: 0 }, { clip: p.b, from: 0 }) === false ? [{ c: p.b, k: p.j }, { c: p.a, k: p.i }] : [{ c: p.a, k: p.i }, { c: p.b, k: p.j }]; const [x, y] = [a, b].map(({ c, k }) => (p.kind === 'place' ? marks.get(c)?.pictures?.[k] : marks.get(c)?.[p.kind]?.[k])); if (x === undefined || y === undefined) continue;
    const many = p.kind === 'place' ? [a, b].map(({ c }) => marks.get(c).place_many ?? 1) : [x.many ?? 1, y.many ?? 1]; const worst = Math.max(...many); if (worst > most) continue;
    const end = ({ c }, m) => { const [from, to] = p.kind === 'place' ? [Math.max(0, m - 1), Math.min(w.at.get(c).dur, m + 1)] : [m.from, m.to]; const hold = w.holdOf(c); return hold === true || (Array.isArray(hold) && overlaps(from, to, hold)) ? null : { clip: c, from, to }; }; const [from, to] = [end(a, x), end(b, y)]; if (!from || !to) continue;
    const far = gap(from, to); const rare = 1 - (worst - 1) / most; const s = (z) => `${(z.to - z.from).toFixed(1)} s`;
    if (p.kind === 'place') { if (w.at.get(a.c).start !== null && w.at.get(b.c).start !== null && Math.abs(w.at.get(b.c).start - w.at.get(a.c).start) < APART_DAYS * DAY) continue; const other = changed(from, to); if (!other) continue; link('place', from, to, { why: `The pictures look like one place${far ? `, ${far} apart` : ''}: ${other}.`, known: ['picture'], sure: 0.3 + (p.alike - SAME.place) * 2, rare, thing: `looks ${a.c} ${b.c}` }); } else if (p.kind === 'shape') {
      const k = x.boxes.length; const [bx] = x.boxes; const plain = k === 1 && Math.abs(bx[0] + bx[2] / 2 - 0.5) < 0.12; link('shape', from, to, { why: `${manySaid(k)} in the same ${k === 1 ? 'place' : 'places'} of the picture, as large.`, known: ['measured'], sure: 0.35 + (p.alike - SAME.shape) * 1.2 + (k > 1 ? 0.15 : 0), rare: rare * (plain ? 0.5 : 1), thing: `shape ${k}` });
    } else link('movement', from, to, { why: x.deed ? `Somebody ${x.way} in both.` : `The camera ${x.way} in both, for ${s(x)} and ${s(y)}, about as fast.`, known: ['measured'], sure: 0.35 + (p.alike - SAME.movement) * 2, rare, thing: `move ${x.way}` });
  }
}

// ---------- in order ----------

// Two clips once, by what joins them best, with what else does. Within one clip each two moments of it are two of their own. Clips of one moment count as one.
function tidy(links, root) {
  const by = new Map(); links.sort((a, b) => b.score - a.score || (a.a.clip < b.a.clip ? -1 : 1) || a.a.in_s - b.a.in_s);
  for (const x of links) {
    const k = x.same === 'clip' ? `${x.a.clip} ${Math.round(x.b.in_s / 3)}` : [root(x.a.clip), root(x.b.clip)].sort().join(' '); const was = by.get(k); if (!was) { by.set(k, x); x.more = []; continue; }
    if (x.kind === was.kind || was.more.some((y) => y.kind === x.kind)) continue; was.more.push(x); was.score *= 1.1;
  }
  return [...by.values()].sort((a, b) => TURN[a.kind] - TURN[b.kind] || b.sure - a.sure || b.score - a.score);
}
// What a story is made of first, and within a kind the surest.
const TURN = { cause: 0, joke: 0, missing: 1, answer: 2, back: 3, place: 4, person: 5, shape: 6, movement: 6 };
// The best of each kind, and few: what holds is worth more to who cuts than how many there are.
const KEEPS = { cause: 8, joke: 6, missing: 5, answer: 4, back: 4, place: 3, person: 2, shape: 2, movement: 2 }; const OF_ONE = 2;
const bestOf = (links) => { const many = {}; const more = (k) => (many[k] = (many[k] ?? 0) + 1); return links.filter((x) => more(`${x.kind} ${x.thing}`) <= OF_ONE && more(x.kind) <= KEEPS[x.kind]); };
// All links this reader may have, put together anew from what is known now: { list, maybe, world }. It takes seconds in a large film, so it is
// done on a thread of its own and kept (links-kept.mjs): nobody who answers a question calls it.
export function linksOf(store, project, reader) {
  const world = worldOf(store, project, reader); return { ...makeLinks(store, project, reader, world), world };
}
// The same as it is kept, with what is said beside it: which files the clips are, how much of the footage was heard, how many clips are compared.
export function setOf(store, project, reader) {
  const { list, maybe, world } = linksOf(store, project, reader); const files = Map.groupBy(world.clipOf, ([, c]) => c);
  const words = world.words ? heardLine(heardOf(store, project, projectClipProfiles(store, project, reader).clips.values(), (c) => world.clipOf.has(c.asset.id)), true) : `${SPEECH_WITHHELD} So links made from what people say are not told, nor whether there are any.`;
  return { rules: RULES, list, maybe, moments: world.moment.pairs, off: world.off.size, clips: world.at.keys().map((c) => [c, ...(files.get(c) ?? []).map(([f]) => f).filter((f) => f !== c)]).toArray(), words, marks: leftToMark(store, project) };
}

// Whether two shots laid one after the other are joined by anything known: (a, b) => { why, kind, sure } or null. a, b: { asset, in_s, out_s },
// a the earlier one in the cut. A cause and a question only count with a as the first of the two. It is answered from the last finished set and
// waits for nothing, so null says only that none is known. Before the first set is there `known`
// is false, and `shared` is false where the reader may not have all that links are made from.
export function joinsOf(store, project, reader) {
  const set = lastSet(store, project, reader); if (!set) return Object.assign(() => null, { known: false }); const meets = (e, s) => e.in_s < s.out_s + 0.5 && e.out_s > s.in_s - 0.5;
  return Object.assign((a, b) => {
    const [p, q] = [set.clipOf.get(a.asset) ?? a.asset, set.clipOf.get(b.asset) ?? b.asset];
    const x = set.of(p).find((l) => { const first = [l.a, ...l.also]; const there = first.some((e) => e.clip === p && meets(e, a)) && l.b.clip === q && meets(l.b, b); return there || (!['cause', 'answer'].includes(l.kind) && l.b.clip === p && meets(l.b, a) && first.some((e) => e.clip === q && meets(e, b))); });
    return x ? { why: x.why, kind: x.kind, sure: x.sure } : null;
  }, { known: true, shared: reader.owner || (canSeeSpeech(reader, project, 'P') && !!reader.seen(project, 'P')) });
}

// ---------- what is told ----------

const spans = (l) => l.map((x) => (Array.isArray(x) ? { in_s: x[0], out_s: x[1] } : x));
// What speaks against taking the other end: that it is in the cut, that they said no to it, that its words are not sure. That something is
// held back is for the person alone: nobody else is told of such a clip at all.
function againstOf(store, project, reader, { clipOf, held }) {
  let uses = null; const they = reader.owner ? 'you' : 'they'; const said = [[momentsTurnedDown, `${they} said no to it before`], [momentsUnsure, `${they} were not sure about it`]].map(([f, what]) => [f(store, project), what]);
  return (end, x) => {
    uses ??= new Map([...filmUsesByAsset(store, project, reader)].map(([f, u]) => [clipOf.get(f) ?? f, u])); const out = []; const inIt = (a, b) => a < end.out_s && b > end.in_s; const used = uses.get(end.clip);
    if (used) { const r = spans(used.ranges ?? []).filter((y) => inIt(y.in_s, y.out_s)); if (r.length) out.push(`it is in the cut already (${r.slice(0, 2).map((y) => `${round2(y.in_s)} to ${round2(y.out_s)} s`).join(', ')})`); }
    if (reader.owner && held(end.clip, end.in_s, end.out_s)) out.push('it is held back');
    for (const [list, what] of said) if (list.some((y) => (clipOf.get(y.asset) ?? y.asset) === end.clip && inIt(y.in_s, y.out_s))) out.push(what);
    if (end.doubt) out.push(`its words are not sure: ${end.doubt}`); if (end.whole) out.push('the second it is at is not known'); if (x.apart_s === null) out.push('which was filmed first is not known');
    return out;
  };
}
const endTold = ({ clip, in_s, out_s, said, seen }) => ({ asset: clip, in_s, out_s, ...(said ? { said } : {}), ...(seen ? { seen } : {}) });
const common = (x) => ({ why: x.why, known: x.known, sure: x.sure, ...(x.more.length ? { also: x.more.map((y) => ({ kind: y.kind, why: y.why })) } : {}), ...(x.same ? { apart: x.same === 'clip' ? 'the same clip' : 'the same happening' } : x.apart_s !== null ? { apart: gapSaid(x.apart_s) } : {}) });
const LOOK = 'Each is a lead that ordinary code put together, and sure is what its rule gives, not a share that was counted. Look at both ends before you lay one on the other.';

// Told from the last finished set: a newer one is waited for a moment, and where it is not there yet the answer says of when this one is.
export async function tellLinks(store, project, { limit = null, kind = null, asset = null, t = null } = {}, reader) {
  store.needProject(project); const scope = !reader.owner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read links inside that project.` }, 403);
  const set = await setSoon(store, project, reader); if (!set) return { project, ...(asset ? { asset } : {}), line: 'The links of this film are being put together for the first time. In a large film that takes a minute: ask again then. Whether there are any is not known yet.' };
  const clip = asset ? set.clipOf.get(asset) ?? asset : null; if (asset && !set.has(clip)) throw new Refusal({ field: 'asset', fix: `there is no clip ${asset} in ${project} that you may read: cut0://footage/${project} has them.` }, 404);
  // What is in the cut is told by copies of a clip too, and which those are is compared in turns with whatever else is asked for.
  await compareInTurns(store, project); await new Promise((go) => { setImmediate(go); }); const list = set.list(); const against = againstOf(store, project, reader, set); const fits = (x) => !kind || x.kind === kind || x.more.some((y) => y.kind === kind); const { marks } = set;
  const had = judgedIn(store, project); const waits = set.maybe().filter((x) => !had.has(x.key)).length;
  const unknown = {
    by_words: `Links made from words alone miss most of what belongs together. The model on this Mac finds more when it reads what is known of both ends: ${waits ? `${n(waits, 'pair')} of this film ${waits === 1 ? 'waits' : 'wait'} for that${store.settingOf(project, LOOK_HERE) === true ? '' : ', and it is not asked before "Describe on This Mac" is turned on (Settings, This Mac)'}` : 'no pair of this film waits for that'}.`,
    ...(set.stale ? { made: `These were put together at ${set.made}. Something of the footage changed since, and is not in them yet. What was held back since is left out.` } : {}), words: set.words,
    ...(set.off ? { clocks: `${n(set.off, 'clip')} ${set.off === 1 ? 'is' : 'are'} from a camera whose clock lies far from all others, so when they were filmed is in doubt. No link here rests on it.` } : {}),
    ...(marks.left ? { pictures: `In ${marks.left} of ${n(marks.of, 'clip')} it is not compared yet where people stand, how the camera moves and what the place looks like. cut0 does it when nothing else is to be done.` } : {}),
  };
  if (!clip) {
    const all = list.filter(fits); const given = all.slice(0, limit ?? FEW); const kinds = Object.fromEntries(KINDS.map((k) => [k, all.filter((x) => x.kind === k || x.more.some((y) => y.kind === k)).length]).filter(([, c]) => c));
    return { project, line: all.length ? LOOK : 'Nothing that is known of the footage joins two moments of it. That is not that nothing does.', total: all.length, kinds, ...unknown, links: given.map((x) => ({ kind: x.kind, from: endTold(x.a), to: endTold(x.b), ...common(x), ...(x.also.length ? { also_from: x.also.slice(0, 5).map(({ clip: c, in_s, out_s }) => ({ asset: c, in_s, out_s })) } : {}), ...((l) => (l.length ? { against: l } : {}))([...new Set([...against(x.a, x), ...against(x.b, x)])]) })), ...(given.length < all.length ? { more: all.length - given.length } : {}) };
  }
  const mine = set.of(clip).filter(fits); const far = (e) => (t === null ? 0 : Math.max(0, e.in_s - t, t - e.out_s));
  // From here on: this end, the other one, and how far this one is from the second that was asked about.
  const ways = (which) => mine.flatMap((x) => { const starts = [x.a, ...x.also].filter((e) => e.clip === clip); const ends = x.b.clip === clip ? [x.b] : []; const here = which === 'next' ? [...starts.map((e) => [e, x.b]), ...(ONE_WAY.has(x.kind) ? [] : ends.map((e) => [e, x.a]))] : ONE_WAY.has(x.kind) ? ends.map((e) => [e, x.a]) : []; const best = here.sort((p, q) => far(p[0]) - far(q[0]))[0]; return best ? [{ x, here: best[0], there: best[1], off: far(best[0]) }] : []; });
  const most = limit ?? NEXT; const later = {};
  const few = (which) => {
    const all = ways(which); const near = all.filter((y) => y.off <= NEAR_S); if (t !== null && all.length > near.length) later[which] = all.length - near.length; const pool = (t === null ? all : near).map((y) => ({ ...y, bad: against(y.there, y.x) }));
    // The best of each kind, then the second best: what is in the cut already or was turned down comes after what is not.
    const worth = (y) => y.x.score * (y.bad.some((b) => /in the cut|said no|held back/.test(b)) ? 0.4 : 1); pool.sort((p, q) => worth(q) - worth(p)); const seen = new Map(); const clips = new Set(); for (const y of pool) { const k = seen.get(y.x.kind) ?? 0; seen.set(y.x.kind, k + 1); y.turn = k + (clips.has(y.there.clip) ? 1 : 0); clips.add(y.there.clip); }
    return pool.sort((p, q) => p.turn - q.turn || worth(q) - worth(p)).slice(0, most).map(({ x, here, there, bad }) => ({ kind: x.kind, ...endTold(there), here: [here.in_s, here.out_s], ...common(x), ...(bad.length ? { against: bad } : {}) }));
  };
  const [next, before] = [few('next'), few('before')]; const none = !next.length && !before.length;
  const moment = set.moments().flatMap((x) => (x.a.clip === clip ? [[x.a, x.b]] : x.b.clip === clip ? [[x.b, x.a]] : [])).slice(0, most).map(([here, there]) => ({ asset: there.clip, in_s: there.in_s, out_s: there.out_s, here: [here.in_s, here.out_s], why: 'The same line is heard in both, by two cameras.' }));
  return { project, asset: clip, ...(t === null ? {} : { t }), line: none ? `Nothing that is known joins ${t === null ? 'this clip' : 'this second'} to another. That is not that nothing does.` : LOOK, next, before, ...(moment.length ? { same_moment: moment } : {}), ...(later.next || later.before ? { elsewhere_in_clip: later } : {}), ...unknown };
}
