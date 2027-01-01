// Finds a clip by what happens in it: the line somebody wrote who looked at it (or a model that was shown stills), with what is said
// of the happening it belongs to. The title of a happening weighs most, and of its clips those stand first whose own line has the word too; that a
// word stands in what else is said of it (how it feels, what it is good for, what comes back, the place), or in the line of another clip, counts less. Words that mean the same are found too (meanings.mjs, deeds.mjs), a
// word that stands in few lines says more than one that stands in most, and no model is asked. What somebody wrote of some seconds
// alone, in a label or a claim, is a line of its own, with those seconds. So is each moment of an agent who watched the clip (watched.mjs), found by its kind,
// its place and who is in it too, and what its first and its last second show, which counts a little less than what happens.
import { lookedAt, readHappenings, seenByClip, wroteOfSeconds } from '../happenings.mjs';
import { wordsIn } from '../footage/common.mjs';
import { LONG_NAMES, asOne, mishapOf, rootOf, waysOf } from '../footage/meanings.mjs';
import { askedAs, doneNames, likeIt, mishapsIn } from '../footage/mishaps.mjs';
import { COMES_DOWN, deedsIn, deedsNear } from './deeds.mjs';
import { lookedBy } from './store.mjs';

// What a word is worth by where it stands: in the sentence of the clip, among the things to be seen in it, in what is said of
// the whole happening, in how somebody in it looks, in the line of another clip of it, in how it is filmed.
const IN = { line: 1, words: 0.8, title: 1.05, looks: 0.55, about: 0.45, beside: 0.34, how: 0.3 };
const BOTH = 0.1; // a word of the title that the line of the clip has as well
const LOCAL = 0.9; const CLOUD = 0.95; // a line of the model on this Mac, or of a cloud model, next to one of somebody who looked
const EDGE = 0.85; // what the first or the last second of a moment shows, next to what happens in it
const STARS = 0.08; // how much the best moment of those who watched goes before their least where both fit alike
const NEAR = 0.12; const ORDER = 0.06; // for words that stand by one another in the line as they were asked
const SO = 0.3; // for two words or more that stand there as they were typed, side by side: in the title of the happening or in the line itself
// How much a happening is about a word: it stands in its title, or in what else is said of it, and in the lines of its own clips, of which each more counts
// half of the one before. What a happening is about goes before a line that says the word in passing.
const MAIN = 0.4; const MAIN_IN = { title: 0.6, about: 0.3, clips: 0.5 };
const FORM = 0.9; // for one card where cards were asked for, or the other way round
const ELSE = 0.3; // for a word that names another thing there: a bank card, a rubber band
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
const LIKELY = 0.9; const HALF = 0.5; const DOWN = 0.4; // for somebody who falls: one who tumbles, one who slips, and what comes down, which may be on the stairs
// A fishing rod is no fishing: what is done names a thing there.
const THING = /\b(\w{3,}ing) (rods?|boats?|bags?|pools?|sticks?|boots?|shoes?|poles?|trunks?|suits?|jackets?|tables?|chairs?|machines?|boards?|rooms?|lines?|nets?|caps?|pans?|gear|house|glass(?:es)?|desk|mat|paper|bowl|lamp|wheel)\b/g;
// Ordinary words with another word before them that makes them another thing: a bank card is none of the cards one plays, and a light breakfast gives no light.
const OTHER_THING = new RegExp(['(?:bank|credit|debit|health|insurance|business|identity|id|sim|memory|sd|member(?:ship)?|library|gift|greeting|report|score|key) (cards?)', '(?:rubber|elastic|watch|wrist|hair|head|arm|sweat|waist) (bands?)', '(?:wedding|bridal|long) (trains?)', '(light) (?:breakfast|lunch|dinner|supper|meal|snack|rain|breeze|wind|jacket|coat|sleep|blue|green|brown|grey|gray)',
  '(?:paper|cotton|origami|toy|gravy) (boats?|planes?|birds?|flowers?)', '(?:computer|optical) (mouse|mice)', '(?:river|snow|memory|food|left|right) (banks?)', '(?:base|foot|basket|volley|snow|cannon|meat|disco|crystal) (balls?)', '(?:tree|car|elephant) (trunks?)', '(?:finger|toe) (nails?)', '(?:traffic|bread|strawberry) (jams?)', '(?:roast|roasted|fried|grilled|rubber|peking) (ducks?|chickens?|lambs?|fish)', '(?:he|she|it|they|who|man|woman|boy|girl|child|n\\d+|p\\d+) (shows?)'].map((x) => `\\b${x}\\b`).join('|'), 'dg');
const otherThings = (t) => { const out = new Set(); for (const m of t.matchAll(OTHER_THING)) for (let i = 1; i < m.length; i += 1) if (m[i]) out.add(m.indices[i][0]); return out; };
const wordsOfLine = (text) => {
  const t = asOne(String(text ?? '').toLowerCase()); const named = new Set([...t.matchAll(THING)].map((m) => m.index)); const others = otherThings(t); const out = []; const at = [];
  for (const m of t.matchAll(/[\p{L}\p{N}]+/gu)) { at.push(m.index); out.push({ r: rootOf(m[0]), thing: named.has(m.index), other: others.has(m.index), w: m[0], place: out.length }); }
  for (const x of deedsIn(t)) for (const r of [x.root, x.name].filter(Boolean)) out.push({ r, thing: false, w: null, said: x.said, mark: r[0] === '*', place: at.findIndex((i) => i >= x.at) });
  // A word that names a thing as well stands there once more, by which of the two it is: "*fall" where somebody falls, "=fall" for the falls.
  for (const x of [...doneNames(text), ...mishapsIn(text).map((m) => ({ ...m, name: m.mark }))]) out.push({ r: x.name, thing: false, w: null, said: x.said, mark: x.name[0] === '*', place: (String(text).slice(0, x.at).match(/[\p{L}\p{N}]+/gu) ?? []).length }); return out;
};
const A_PERSON = /^p\d{1,3}$/;

// The words of a text as they are typed, without the small ones, for whether a few of them stand in it side by side.
const typedOf = (text) => ` ${(String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !SMALL.has(w)).join(' ')} `;

const kept = new WeakMap();
// The lines of a film, once for each state of it and each reader: [{ c, h, at: Map root -> { worth, places in the line, said: the word as it stands there, beside: only another clip of the happening has it }, parts, by, n }].
function linesOf(...given) { const steps = linesSteps(...given); let x; do x = steps.next(); while (!x.done); return x.value; }
export function* linesSteps(store, project, reader) {
  const { happenings } = readHappenings(store, project, reader); const was = kept.get(happenings); if (was) return was; const seen = seenByClip(store, project, reader); const wrote = wroteOfSeconds(store, project, reader);
  const docs = []; const counts = new Map(); const inAll = new Map(); let topScore = 0; for (const x of seen.values()) for (const p of x.parts) topScore = Math.max(topScore, p.score ?? 0);
  let n = 0;
  for (const h of happenings) {
    if (++n % 100 === 0) yield;
    const people = new Map(h.who.map((p) => [p.key, p])); const inPeople = (k) => { const p = people.get(k); return p ? [...wordsIn((p.looks ?? '').toLowerCase()).map((w) => [rootOf(w), IN.looks]), ...wordsIn((p.name ?? '').toLowerCase()).map((w) => [rootOf(w), 1])] : []; };
    const whole = new Map(); const most = (m, r, worth) => { if (!((m.get(r) ?? 0) >= worth)) m.set(r, worth); }; const add = (m, text, worth) => { for (const { r, w, said, mark, other } of wordsOfLine(text)) if (w && A_PERSON.test(w)) for (const [k, x] of inPeople(w)) most(m, k, worth * x); else if (!mark) most(m, r, worth * (other ? ELSE : 1)); else if (!((marks.get(r)?.worth ?? 0) >= worth)) marks.set(r, { worth, said }); };
    // That something goes wrong is said of the whole for the clips of it only where no line says in which: else that clip alone is meant.
    const marks = new Map(); const linesIn = new Map(h.clips.map((c) => [c, c.what ? [...wordsOfLine(c.raw.what ?? c.what), ...(seen.get(c.asset)?.does ?? []).flatMap((x) => wordsOfLine(x).map((y) => ({ ...y, place: null })))] : []]));
    const alone = new Map(h.clips.map((c) => [c, [...(seen.get(c.asset)?.parts ?? []).filter((p) => lookedBy(p.by)), ...(wrote.get(c.asset) ?? [])].map((part) => ({ part, line: wordsOfLine(part.what) }))])); const inLines = new Set([...linesIn.values(), ...[...alone.values()].flat().map((x) => x.line)].flat().filter((x) => x.mark).map((x) => x.r));
    add(whole, h.raw.title ?? h.title, IN.title); for (const t of [h.raw.what ?? h.what, h.place, (h.comes_back ?? []).join(' '), h.feels, h.good_for]) add(whole, t, IN.about);
    const title = typedOf(h.raw.title ?? h.title); const others = new Map(); for (const c of h.clips) for (const r of new Set(wordsIn(asOne(String(c.what ?? '').toLowerCase())).map(rootOf))) others.set(r, (others.get(r) ?? 0) + 1);
    // What it is about: root -> how much, by its title, what else is said of it and how many of its clips say it themselves.
    const main = new Map(); for (const [r, worth] of whole) main.set(r, (worth > IN.about ? MAIN_IN.title * Math.min(1, worth / IN.title) : MAIN_IN.about * Math.min(1, worth / IN.about))); const says = new Map();
    for (const l of linesIn.values()) { const here = new Map(); for (const { r, w, thing, other, mark } of l) if (!mark && !(w && A_PERSON.test(w))) here.set(r, Math.max(here.get(r) ?? 0, other ? ELSE : thing ? 0.5 : 1)); for (const [r, x] of here) says.set(r, [...says.get(r) ?? [], x]); }
    for (const [r, l] of says) main.set(r, (main.get(r) ?? 0) + l.sort((a, b) => b - a).reduce((sum, x, i) => sum + x * MAIN_IN.clips * 0.5 ** (i + 1), 0));
    const about = { main, typed: `${title}|${h.clips.map((c) => typedOf(c.raw.what ?? c.what)).join('|')}` };
    const put1 = (c, line, { by, parts, words = [], how = '', edge = false, good = 0 }) => {
      const own = edge ? EDGE : { local: LOCAL, cloud: CLOUD }[by] ?? 1; const at = new Map(); const put = (r, worth, place = null, said = null, beside = false) => { const now = at.get(r); if (!now) at.set(r, { worth, places: place === null ? [] : [place], said, beside }); else { if (worth > now.worth) { now.worth = worth; now.said = said ?? now.said; } if (place !== null) now.places.push(place); } };
      let n = 0; const mine = new Set(line.map((x) => x.r));
      for (const { r, thing, other, w, place, said } of line) if (w && A_PERSON.test(w)) for (const [k, x] of inPeople(w)) { put(k, x * IN.line * own, place); mine.add(k); } else { put(r, (other ? ELSE : thing ? 0.5 : 1) * IN.line * own, place, said ?? w); if (w && place !== null) n += 1; }
      for (const { r, thing, w, said } of wordsOfLine(words.join(' , '))) put(r, (thing ? 0.5 : 1) * IN.words * own, null, said ?? w); for (const r of wordsIn(String(how ?? '').toLowerCase()).map(rootOf)) put(r, IN.how);
      // How many lines have a word is counted by what they say themselves: a title is said once, and not once for each of its clips.
      for (const [r, x] of at) if (x.worth >= IN.words * LOCAL) counts.set(r, (counts.get(r) ?? 0) + 1);
      for (const [r, worth] of whole) put(r, worth * own + ((at.get(r)?.worth ?? 0) >= IN.line * own ? BOTH : 0)); for (const [r, x] of marks) if (!inLines.has(r)) put(r, x.worth * own, null, x.said); for (const [r, k] of others) if (!mine.has(r) || k > 1) put(r, IN.beside * own, null, null, true);
      docs.push({ c, h, about, at, n, parts, by, good, typed: `${title}|${typedOf(line.filter((x) => x.w && x.place !== null).map((x) => x.w).join(' '))}` }); for (const r of at.keys()) inAll.set(r, (inAll.get(r) ?? 0) + 1);
    };
    for (const c of h.clips) {
      for (const { part, line } of alone.get(c)) put1(c, line, { by: part.by, parts: [part], words: [part.kind, part.place, part.who].filter(Boolean), how: part.why, edge: !!part.edge, good: topScore && part.score ? STARS * (part.score / topScore - 0.6) : 0 });
      // What the model on this Mac says of a clip by itself, not as a line of what happened, the search reads with the labels.
      if ((c.what && (c.fact || c.by !== 'local')) || (whole.size && lookedAt(h))) put1(c, linesIn.get(c), { by: c.by, parts: (seen.get(c.asset)?.parts ?? []).filter((p) => !lookedBy(c.by) || lookedBy(p.by)), words: c.words, how: c.how });
    }
  }
  const lengths = docs.map((d) => d.n).filter(Boolean).sort((a, b) => a - b); const out = { docs, counts, inAll, middle: lengths[lengths.length >> 1] || 1 }; kept.set(happenings, out); return out;
}

// What a word of a question may be found as: [{ stems, weight }]. name: which of the two a word means that names a thing as well (askedAs).
const ways = new Map();
function waysFor(w, name = null) {
  const key = name ? `${w} ${name}` : w;
  if (!ways.has(key)) {
    const all = new Map(); const put = (stems, weight) => { const k = stems.join(' '); if (!((all.get(k)?.weight ?? 0) >= weight)) all.set(k, { stems, weight }); }; const root = rootOf(w); const done = name?.[0] === '*';
    put(name ? [name] : w.split(' ').map(rootOf), 1); if (done) { for (const x of likeIt(name)) put([x], LIKELY); if ([name, ...likeIt(name)].includes('*fall')) put([COMES_DOWN], DOWN); }
    if (!done) for (const x of waysOf(w)) if (!name || x.stems.join(' ') !== root) put(x.stems, x.perhaps ? 0.35 : x.weight >= 1 ? 1 : x.weight * 0.9);
    if (name?.[0] !== '=') for (const x of deedsNear(root)) put([x.root], x.weight * (done ? HALF : 1));
    if (ways.size > 4000) ways.clear(); ways.set(key, [...all.values()]);
  }
  return ways.get(key);
}

// The words of a question that say what happens: [{ w, ways, much, done }], much: how much it says here, done: it is something somebody does. Words that
// say one thing done together ("comes down") are one. as: how its words are meant that name a thing as well, by the sentence they were asked in.
// Who asks for playing cards or the band playing means the cards and the band: that something is played says little next to what.
const SAYS_LITTLE = new Set(['play'].map(rootOf));
const LIGHT = new Set('come go get put take give hold look set turn pull fall throw raise arm hand fist stay blow'.split(' ').map(rootOf));
// A snowball fight, a card game, a light show: what goes on has its kind from the word before it, which says more of the two.
const OF_A_KIND = /^(?:fight|game|show|party|race|contest|match|lesson|class|session|trip)s?$/; const TAIL = 0.6;
// "Light show", "the show": a thing, where "she shows her ring" is not one.
const aShow = (all, i) => /^shows?$/.test(all[i].w) && i === all.length - 1 && i > 0 && (/^(?:a|an|the)$/.test(all[i - 1].w) || (!SMALL.has(all[i - 1].w) && !SOMEBODY.has(rootOf(all[i - 1].w))));
function wordsOf(text, index, as = askedAs(text)) {
  const t = asOne(String(text).toLowerCase()); const deeds = deedsIn(t); const all = [...t.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ w: m[0], at: m.index })); const plainly = []; const put = (w, ways, name = null, tail = false) => { if (!plainly.some((x) => rootOf(x.w) === rootOf(w))) plainly.push({ w, ways, name, tail }); };
  for (let i = 0; i < all.length; i += 1) {
    const { w, at } = all[i]; const deed = deeds.find((x) => at >= x.at && at < x.to);
    if (deed) {
      if (at === deed.at || !all.some((y) => y.at === deed.at)) {
        const inside = all.filter((y) => y.at >= deed.at && y.at < deed.to); const own = inside.filter((y) => !SMALL.has(y.w) && !LIGHT.has(rootOf(y.w))); const name = deed.name ?? inside.map((y) => as[y.w]).find(Boolean) ?? null;
        const itself = !name ? [{ stems: [deed.root], weight: 1 }, ...deedsNear(deed.root).map((x) => ({ stems: [x.root], weight: x.weight }))] : name === COMES_DOWN ? [{ stems: [name], weight: 1 }, ...waysFor('falls', '*fall').map((x) => ({ ...x, weight: x.weight * LIKELY }))] : waysFor(w, name);
        put(deed.said, [...itself, ...own.flatMap((y) => waysFor(y.w, as[y.w]).map((x) => ({ ...x, weight: x.weight * 0.85 })))], name);
      } continue;
    }
    const two = `${w} ${all[i + 1]?.w}`; if (LONG_NAMES.has(two)) { put(two, waysFor(two)); i += 1; } else if (!SMALL.has(w) || aShow(all, i)) put(w, waysFor(w, as[w]), as[w], OF_A_KIND.test(w) && i > 0 && !SMALL.has(all[i - 1].w) && !SOMEBODY.has(rootOf(all[i - 1].w)) && !deeds.some((x) => all[i - 1].at >= x.at && all[i - 1].at < x.to));
  }
  const N = index.docs.length || 1; const only = plainly.length > 0 && plainly.every((x) => SAYS_LITTLE.has(rootOf(x.w)));
  return plainly.map(({ w, ways: list, name, tail }) => {
    // How many lines have it: the word itself where any has, else those that mean the same.
    let df = 0; let near = 0; for (const way of list) if (way.stems.length === 1) { const n = index.counts.get(way.stems[0]) ?? 0; if (way.weight >= 1) df += n; else if (way.weight >= 0.6) near += n; } df += df ? near * 0.25 : near;
    const there = list.some((way) => way.stems.every((s) => index.inAll.has(s)));
    const little = !only && SAYS_LITTLE.has(rootOf(w)); const much = Math.log(1 + N / (Math.min(df, N) + 0.5)) * (little || SOMEBODY.has(rootOf(w)) ? 0.35 : !name && (HOW.has(rootOf(w)) || LIGHT.has(rootOf(w))) ? 0.6 : 1) * (tail ? TAIL : 1); return { w, ways: list, much: there ? much : much * 0.6, little, how: HOW.has(rootOf(w)), mishap: mishapOf(w) !== null, done: name?.[0] === '*' };
  });
}

// Whether a text as typed has the word in the other number alone: one card where cards were asked for.
const otherNumber = (typed, w) => { if (w.includes(' ') || w.length < 3 || new RegExp(`[ |]${w}[ |]`).test(typed)) return false; return new RegExp(`[ |]${/s$/.test(w) ? w.slice(0, -1) : `${w}s`}[ |]`).test(typed); };
// How much a happening is about one word of a question, by the best of what it may be found as.
const mainOf = (about, x) => { let top = 0; for (const way of x.ways) top = Math.max(top, way.weight * Math.min(...way.stems.map((s) => about.main.get(s) ?? 0))); return top * (top && otherNumber(about.typed, x.w) ? FORM : 1); };
// How well each clip answers a question: [{ asset, h, c, part, score (1: all of it in the line, as it was asked), has: [words], lacks: [words], looked, misses }], the best first.
// has gives a word found under another name as it stands in the line: "tumbles" for who falls, "falls" for a blooper, and no word for how funny it is. part: the stretch of the
// clip that says it. looked: somebody wrote it who looked, and it has what was asked to be done, or else all of it. misses: it says of nobody that they do that.
// questions: the same thing said in one or more ways, each a text or { text, as } (askedAs); of a clip the best of them counts, and a little for the others.
export function findLines(store, project, reader, questions) {
  const index = linesOf(store, project, reader); if (!index.docs.length) return []; const said = questions.map((q) => ({ ws: wordsOf(q.text ?? q, index, q.as), typed: typedOf(q.text ?? q) })).filter((x) => x.ws.length); const asked = said.map((x) => x.ws); if (!asked.length) return []; const out = [];
  const typed = said.map((x) => (x.typed.trim().includes(' ') ? x.typed : null));
  const totals = asked.map((ws) => ws.reduce((s, x) => s + x.much, 0) || 1);
  for (const d of index.docs) {
    let best = 0; let rest = 0; let has = []; let lacks = []; let roots = null; let misses = false; let does = false; let full = false;
    asked.forEach((ws, q) => {
      let sum = 0; let theme = 0; const got = []; const told = []; let last = null; let alone = 0; const used = new Set();
      for (const x of ws) {
        let top = 0; let place = null; let by = null; for (const way of x.ways) { let worth = Infinity; let p = null; for (const s of way.stems) { const at = d.at.get(s); if (!at) { worth = 0; break; } worth = Math.min(worth, at.worth); p = at.places; } const v = worth * way.weight * (way.stems.every((s) => used.has(s)) ? AGAIN : 1); if (v > top) { top = v; place = p; by = way; } }
        theme += x.much * mainOf(d.about, x); if (!top) { sum -= alone; alone = 0; continue; } if (by.stems.length === 1 && otherNumber(d.typed, x.w)) top *= FORM; sum += x.much * top; alone = 0;
        // What only another clip of the happening shows is not said of this one.
        const [there] = by.stems.map((s) => d.at.get(s)); if (!there.beside) { got.push(x.w); told.push(((x.mishap || by.weight < 1) && by.stems.length === 1 && there.said) || x.w); }
        // An old cup is no old man: how something is counts little where the thing itself is not there.
        if (x.how) alone = x.much * top * 0.7; for (const s of by.stems) used.add(s);
        if (place?.length && last?.length) { const near = Math.min(...place.flatMap((a) => last.map((b) => (a >= b ? a - b : (b - a) + 2)))); if (near <= 4) sum += x.much * (near <= 2 ? NEAR + ORDER : NEAR) * top; }
        last = place?.length ? place : last;
      }
      // How long a line is says something of how much of it is about the words asked for, and nothing where none was asked for.
      if (!sum) return; let score = sum / totals[q]; if (d.n && !ws.every((x) => x.mishap)) score *= 1 - LONG * Math.tanh(Math.log(d.n / index.middle)); if (typed[q] && d.typed.includes(typed[q])) score += SO; score += (MAIN * theme) / totals[q] + d.good; if (score > best) { rest += best; best = score; has = told; roots = used; const left = ws.filter((x) => !got.includes(x.w)); lacks = left.map((x) => x.w); full = left.every((x) => x.little); misses = left.some((x) => x.done || x.mishap); does = !misses && ws.some((x) => x.done || x.mishap); } else rest += score;
    });
    if (best && has.length) out.push({ asset: d.c.asset, h: d.h, c: d.c, part: partFor(d.parts, roots), score: best + 0.1 * (rest / Math.max(1, asked.length)), has, lacks, looked: (does || full) && lookedBy(d.by), misses });
  }
  const order = (a, b) => b.looked - a.looked || b.score - a.score || (a.c.wrong ? 1 : 0) - (b.c.wrong ? 1 : 0) || (a.h.best?.asset === a.asset ? 0 : 1) - (b.h.best?.asset === b.asset ? 0 : 1) || a.asset.localeCompare(b.asset);
  // Of a clip with lines of its own for some seconds the one that says it best.
  const once = new Map(); for (const x of out.sort(order)) if (!once.has(x.asset)) once.set(x.asset, x); const all = [...once.values()];
  // The other takes of one happening stand behind what fits nearly as well and is something else.
  const before = new Map(); for (const x of all) { const k = before.get(x.h.id) ?? 0; before.set(x.h.id, k + 1); x.score *= 1 - TAKES * Math.min(k, 4); }
  return all.sort(order);
}
// Of the stretches a model told apart in a clip the one with most of what was found, the first of them; null where the clip has none, or none has any of it.
function partFor(parts, roots) {
  const all = parts.map((p) => ({ p, n: new Set([p.what, p.does].filter(Boolean).flatMap(wordsOfLine).map((x) => x.r).filter((r) => roots.has(r))).size })); const most = Math.max(0, ...all.map((x) => x.n)); return most ? all.find((x) => x.n === most).p : null;
}
// Whether what somebody wrote has all of these words, or others for the same. as: how they were meant in the question.
export function saidInLines(store, project, reader, text, as) { const list = wordsOf(text, linesOf(store, project, reader), as); return list.length > 0 && list.every((x) => x.ways.some((way) => way.weight >= 0.5 && way.stems.every((s) => linesOf(store, project, reader).inAll.has(s)))); }
// The seconds of a clip its line is about: a little before the moment and on from there; all of a short one; of what a model told of one stretch, that stretch.
export function secondsIn({ c, h, part = null }, long) {
  if (part) return [Math.round(part.from_s * 100) / 100, Math.round(Math.min(part.to_s, long) * 100) / 100];
  if (c.at_s === null || c.at_s === undefined) return h.best?.asset === c.asset ? [h.best.in_s, h.best.out_s] : [0, long];
  if (long <= 6) return [0, long]; const from = Math.max(0, Math.min(c.at_s - 2, long - 6)); return [Math.round(from * 100) / 100, Math.round((from + 6) * 100) / 100];
}
