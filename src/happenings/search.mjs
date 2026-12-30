// Finds a clip by what happens in it: the line somebody wrote who looked at it (or a model that was shown stills), with what is said
// of the happening it belongs to. A clip is found by its own line first; that a word stands in the title of its happening,
// or in the line of another clip of it, counts less. Words that mean the same are found too (meanings.mjs, deeds.mjs), a
// word that stands in few lines says more than one that stands in most, and no model is asked.
import { lookedAt, readHappenings, seenByClip } from '../happenings.mjs';
import { wordsIn } from '../footage/common.mjs';
import { LONG_NAMES, asOne, mishapOf, rootOf, waysOf } from '../footage/meanings.mjs';
import { mishapsIn } from '../footage/mishaps.mjs';
import { deedsIn, deedsNear } from './deeds.mjs';

// What a word is worth by where it stands: in the sentence of the clip, among the things to be seen in it, in what is said of
// the whole happening, in how somebody in it looks, in the line of another clip of it, in how it is filmed.
const IN = { line: 1, words: 0.8, title: 0.62, looks: 0.55, about: 0.45, beside: 0.34, how: 0.3 };
const LOCAL = 0.9; const CLOUD = 0.95; // a line of the model on this Mac, or of a cloud model, next to one of somebody who looked
const NEAR = 0.12; const ORDER = 0.06; // for words that stand by one another in the line as they were asked
const TAKES = 0.04; // how much each further take of one happening gives way
const LONG = 0.1; // how much a long line gives way to a short one that says it alike
// Words of a question that say nothing of what happens.
const SMALL = new Set(('a an the this that these those there here it its he she they them his her their him i we us our my me you your and or but nor so as than then when while where which who whom whose what how why is are was were be been being am do does did done doing has have had having will would can could shall should may might must '
  + 'of in on at to from by with without into onto off out up down over under about around through across along near next beside behind before after during between for not no any some every all each both just only also very really quite too much many more most lot bit '
  + 'finally suddenly slowly quickly again already almost always never ever still yet soon later now today there here maybe perhaps nearly actually '
  + 'somebody someone something anybody anyone everybody everyone one ones thing things clip clips shot shots video videos footage scene scenes moment moments part parts take takes picture pictures show shows showing see seen find looking look looks got get gets getting going goes go').split(' '));
// Words for somebody: they say little next to what is done, as nearly every line has one.
const SOMEBODY = new Set('man men woman women guy guys lady person people friend friends kid kids child children boy girl group couple two three four five'.split(' ').map(rootOf));

// Words for how something is: they say less than the thing itself, and nothing at all of another thing.
const HOW = new Set('old new big small little large huge tiny long short tall high low red blue green yellow orange pink purple white black brown grey gray golden dark bright light wet dry hot cold warm nice good great beautiful pretty empty full happy sad'.split(' ').map(rootOf));
const AGAIN = 0.35; // for a word of the line that a word of the question was found by already
// A fishing rod is no fishing: what is done names a thing there.
const THING = /\b(\w{3,}ing) (rods?|boats?|bags?|pools?|sticks?|boots?|shoes?|poles?|trunks?|suits?|jackets?|tables?|chairs?|machines?|boards?|rooms?|lines?|nets?|caps?|pans?|gear|house|glass(?:es)?|desk|mat|paper|bowl|lamp|wheel)\b/g;
const wordsOfLine = (text) => {
  const t = asOne(String(text ?? '').toLowerCase()); const named = new Set([...t.matchAll(THING)].map((m) => m.index)); const out = []; const at = [];
  for (const m of t.matchAll(/[\p{L}\p{N}]+/gu)) { at.push(m.index); out.push({ r: rootOf(m[0]), thing: named.has(m.index), w: m[0], place: out.length }); }
  for (const x of deedsIn(t)) out.push({ r: x.root, thing: false, w: null, place: at.findIndex((i) => i >= x.at) });
  for (const x of mishapsIn(text)) out.push({ r: x.mark, thing: false, w: null, said: x.said, mark: true, place: (String(text).slice(0, x.at).match(/[\p{L}\p{N}]+/gu) ?? []).length }); return out;
};
const A_PERSON = /^p\d{1,3}$/;

const kept = new WeakMap();
// The lines of a film, once for each state of it and each reader: [{ c, h, at: Map root -> { worth, places in the line, said: the word as it stands there }, parts, n }].
function linesOf(store, project, reader) {
  const { happenings } = readHappenings(store, project, reader); const was = kept.get(happenings); if (was) return was; const seen = seenByClip(store, project, reader);
  const docs = []; const counts = new Map(); const inAll = new Map();
  for (const h of happenings) {
    const people = new Map(h.who.map((p) => [p.key, p])); const inPeople = (k) => { const p = people.get(k); return p ? [...wordsIn((p.looks ?? '').toLowerCase()).map((w) => [rootOf(w), IN.looks]), ...wordsIn((p.name ?? '').toLowerCase()).map((w) => [rootOf(w), 1])] : []; };
    const whole = new Map(); const most = (m, r, worth) => { if (!((m.get(r) ?? 0) >= worth)) m.set(r, worth); }; const add = (m, text, worth) => { for (const { r, w, said, mark } of wordsOfLine(text)) if (w && A_PERSON.test(w)) for (const [k, x] of inPeople(w)) most(m, k, worth * x); else if (!mark) most(m, r, worth); else if (!((marks.get(r)?.worth ?? 0) >= worth)) marks.set(r, { worth, said }); };
    // That something goes wrong is said of the whole for the clips of it only where no line says in which: else that clip alone is meant.
    const marks = new Map(); const linesIn = new Map(h.clips.map((c) => [c, c.what ? [...wordsOfLine(c.raw.what ?? c.what), ...(seen.get(c.asset)?.does ?? []).flatMap((x) => wordsOfLine(x).map((y) => ({ ...y, place: null })))] : []])); const inLines = new Set([...linesIn.values()].flat().filter((x) => x.mark).map((x) => x.r));
    add(whole, h.raw.title ?? h.title, IN.title); for (const t of [h.raw.what ?? h.what, h.place, (h.comes_back ?? []).join(' '), h.feels, h.good_for]) add(whole, t, IN.about);
    const others = new Map(); for (const c of h.clips) for (const r of new Set(wordsIn(asOne(String(c.what ?? '').toLowerCase())).map(rootOf))) others.set(r, (others.get(r) ?? 0) + 1);
    for (const c of h.clips) {
      // What the model on this Mac says of a clip by itself, not as a line of what happened, the search reads with the labels.
      if (!(c.what && (c.fact || c.by !== 'local')) && !(whole.size && lookedAt(h))) continue; const own = { local: LOCAL, cloud: CLOUD }[c.by] ?? 1; const at = new Map(); const put = (r, worth, place = null, said = null) => { const now = at.get(r); if (!now) at.set(r, { worth, places: place === null ? [] : [place], said }); else { if (worth > now.worth) { now.worth = worth; now.said = said ?? now.said; } if (place !== null) now.places.push(place); } };
      const line = linesIn.get(c); let n = 0; const mine = new Set(line.map((x) => x.r));
      for (const { r, thing, w, place, said } of line) if (w && A_PERSON.test(w)) for (const [k, x] of inPeople(w)) { put(k, x * IN.line * own, place); mine.add(k); } else { put(r, (thing ? 0.5 : 1) * IN.line * own, place, said ?? w); if (w && place !== null) n += 1; }
      for (const { r, thing, w, said } of wordsOfLine(c.words.join(' , '))) put(r, (thing ? 0.5 : 1) * IN.words * own, null, said ?? w); for (const r of wordsIn(String(c.how ?? '').toLowerCase()).map(rootOf)) put(r, IN.how);
      for (const [r, worth] of whole) put(r, worth * own); for (const [r, x] of marks) if (!inLines.has(r)) put(r, x.worth * own, null, x.said); for (const [r, k] of others) if (!mine.has(r) || k > 1) put(r, IN.beside * own);
      docs.push({ c, h, at, n, parts: seen.get(c.asset)?.parts ?? [] }); for (const [r, x] of at) if (x.worth >= IN.words * LOCAL) counts.set(r, (counts.get(r) ?? 0) + 1); for (const r of at.keys()) inAll.set(r, (inAll.get(r) ?? 0) + 1);
    }
  }
  const lengths = docs.map((d) => d.n).filter(Boolean).sort((a, b) => a - b); const out = { docs, counts, inAll, middle: lengths[lengths.length >> 1] || 1 }; kept.set(happenings, out); return out;
}

// What a word of a question may be found as: [{ stems, weight }].
const ways = new Map();
function waysFor(w) {
  if (!ways.has(w)) {
    const all = new Map(); const put = (stems, weight) => { const k = stems.join(' '); if (!((all.get(k)?.weight ?? 0) >= weight)) all.set(k, { stems, weight }); };
    put(w.split(' ').map(rootOf), 1); for (const x of waysOf(w)) put(x.stems, x.perhaps ? 0.35 : x.weight >= 1 ? 1 : x.weight * 0.9); for (const x of deedsNear(rootOf(w))) put([x.root], x.weight);
    if (ways.size > 4000) ways.clear(); ways.set(w, [...all.values()]);
  }
  return ways.get(w);
}

// The words of a question that say what happens: [{ w, ways, much }], much: how much it says here. Words that say one thing
// done together ("comes down") are one.
const LIGHT = new Set('come go get put take give hold look set turn pull fall throw raise arm hand fist stay blow'.split(' ').map(rootOf));
function wordsOf(text, index) {
  const t = asOne(String(text).toLowerCase()); const deeds = deedsIn(t); const all = [...t.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ w: m[0], at: m.index })); const plainly = []; const put = (w, ways = null) => { if (!plainly.some((x) => rootOf(x.w) === rootOf(w))) plainly.push({ w, ways: ways ?? waysFor(w) }); };
  for (let i = 0; i < all.length; i += 1) {
    const { w, at } = all[i]; const deed = deeds.find((x) => at >= x.at && at < x.to);
    if (deed) { if (at === deed.at || !all.some((y) => y.at === deed.at)) { const own = all.filter((y) => y.at >= deed.at && y.at < deed.to && !SMALL.has(y.w) && !LIGHT.has(rootOf(y.w))); put(deed.said, [{ stems: [deed.root], weight: 1 }, ...deedsNear(deed.root).map((x) => ({ stems: [x.root], weight: x.weight })), ...own.flatMap((y) => waysFor(y.w).map((x) => ({ ...x, weight: x.weight * 0.85 })))]); } continue; }
    const two = `${w} ${all[i + 1]?.w}`; if (LONG_NAMES.has(two)) { put(two); i += 1; } else if (!SMALL.has(w)) put(w);
  }
  const N = index.docs.length || 1;
  return plainly.map(({ w, ways: list }) => {
    // How many lines have it: the word itself where any has, else those that mean the same.
    let df = 0; let near = 0; for (const way of list) if (way.stems.length === 1) { const n = index.counts.get(way.stems[0]) ?? 0; if (way.weight >= 1) df += n; else if (way.weight >= 0.6) near += n; } df += df ? near * 0.25 : near;
    const there = list.some((way) => way.stems.every((s) => index.inAll.has(s)));
    const much = Math.log(1 + N / (Math.min(df, N) + 0.5)) * (SOMEBODY.has(rootOf(w)) ? 0.35 : HOW.has(rootOf(w)) || LIGHT.has(rootOf(w)) ? 0.6 : 1); return { w, ways: list, much: there ? much : much * 0.6, how: HOW.has(rootOf(w)), mishap: mishapOf(w) !== null };
  });
}

// How well each clip answers a question: [{ asset, h, c, part, score (1: all of it in the line, as it was asked), has: [words], lacks: [words] }], the best first.
// Of what nothing measures (mishaps.mjs) has gives the words of the line itself, "falls", and no word for how funny it is. part: the stretch of the clip that says it.
// questions: the same thing said in one or more ways; of a clip the best of them counts, and a little for the others.
export function findLines(store, project, reader, questions) {
  const index = linesOf(store, project, reader); if (!index.docs.length) return []; const asked = questions.map((q) => wordsOf(q, index)).filter((ws) => ws.length); if (!asked.length) return []; const out = [];
  const totals = asked.map((ws) => ws.reduce((s, x) => s + x.much, 0) || 1);
  for (const d of index.docs) {
    let best = 0; let rest = 0; let has = null; let lacks = []; let roots = null;
    asked.forEach((ws, q) => {
      let sum = 0; const got = []; const told = []; let last = null; let alone = 0; const used = new Set();
      for (const x of ws) {
        let top = 0; let place = null; let by = null; for (const way of x.ways) { let worth = Infinity; let p = null; for (const s of way.stems) { const at = d.at.get(s); if (!at) { worth = 0; break; } worth = Math.min(worth, at.worth); p = at.places; } const v = worth * way.weight * (way.stems.every((s) => used.has(s)) ? AGAIN : 1); if (v > top) { top = v; place = p; by = way.stems; } }
        if (!top) { sum -= alone; alone = 0; continue; } sum += x.much * top; alone = 0; got.push(x.w); told.push((x.mishap && d.at.get(by[0]).said) || x.w);
        // An old cup is no old man: how something is counts little where the thing itself is not there.
        if (x.how) alone = x.much * top * 0.7; for (const s of by) used.add(s);
        if (place?.length && last?.length) { const near = Math.min(...place.flatMap((a) => last.map((b) => (a >= b ? a - b : (b - a) + 2)))); if (near <= 4) sum += x.much * (near <= 2 ? NEAR + ORDER : NEAR) * top; }
        last = place?.length ? place : last;
      }
      // How long a line is says something of how much of it is about the words asked for, and nothing where none was asked for.
      if (!sum) return; let score = sum / totals[q]; if (d.n && !ws.every((x) => x.mishap)) score *= 1 - LONG * Math.tanh(Math.log(d.n / index.middle)); if (score > best) { rest += best; best = score; has = told; roots = used; lacks = ws.filter((x) => !got.includes(x.w)).map((x) => x.w); } else rest += score;
    });
    if (best) out.push({ asset: d.c.asset, h: d.h, c: d.c, part: partFor(d.parts, roots), score: best + 0.1 * (rest / Math.max(1, asked.length)), has, lacks });
  }
  const order = (a, b) => b.score - a.score || (a.c.wrong ? 1 : 0) - (b.c.wrong ? 1 : 0) || (a.h.best?.asset === a.asset ? 0 : 1) - (b.h.best?.asset === b.asset ? 0 : 1) || a.asset.localeCompare(b.asset);
  // The other takes of one happening stand behind what fits nearly as well and is something else.
  const before = new Map(); for (const x of out.sort(order)) { const k = before.get(x.h.id) ?? 0; before.set(x.h.id, k + 1); x.score *= 1 - TAKES * Math.min(k, 4); }
  return out.sort(order);
}
// Of the stretches a model told apart in a clip the one with most of what was found, the first of them; null where the clip has none, or none has any of it.
function partFor(parts, roots) {
  const all = parts.map((p) => ({ p, n: new Set([p.what, p.does].filter(Boolean).flatMap(wordsOfLine).map((x) => x.r).filter((r) => roots.has(r))).size })); const most = Math.max(0, ...all.map((x) => x.n)); return most ? all.find((x) => x.n === most).p : null;
}
// Whether what somebody wrote has all of these words, or others for the same.
export function saidInLines(store, project, reader, text) { const list = wordsOf(text, linesOf(store, project, reader)); return list.length > 0 && list.every((x) => x.ways.some((way) => way.weight >= 0.5 && way.stems.every((s) => linesOf(store, project, reader).inAll.has(s)))); }
// The seconds of a clip its line is about: a little before the moment and on from there; all of a short one; of what a model told of one stretch, that stretch.
export function secondsIn({ c, h, part = null }, long) {
  if (part) return [Math.round(part.from_s * 100) / 100, Math.round(Math.min(part.to_s, long) * 100) / 100];
  if (c.at_s === null || c.at_s === undefined) return h.best?.asset === c.asset ? [h.best.in_s, h.best.out_s] : [0, long];
  if (long <= 6) return [0, long]; const from = Math.max(0, Math.min(c.at_s - 2, long - 6)); return [Math.round(from * 100) / 100, Math.round((from + 6) * 100) / 100];
}
