// Looks for the pieces of one sentence (sentence.mjs) in every clip at once, and says of each clip what of it
// is there, at which seconds, and what is not. A piece is there, is not there, or nobody looked: the three are
// never taken for one another. Quiet, loud, calm, wild, bright and dark are held against this footage alone, by how
// many of its seconds are quieter or darker, never against a number of ours.
import { LABEL_WORDS, plainLabel } from '../board/label-words.js';
import { round6 } from '../records.mjs';
import { describedIn, namesPeople } from './described.mjs';
import { intersectSpanLists, mergeSpans, round2, stem, subtractSpanList, wordsIn } from './common.mjs';
import { matchCameraMotionFilter } from './filters.mjs';
import { looksForIt, mishapOf, rootOf, waysOf } from './meanings.mjs';
import { allSmall, contentOf, hoursOf, mostOf, nth, piecesGiven, piecesTold, readSentence, saysLittle, sentenceWithout, spokenDay, understood } from './sentence.mjs';
import { DONE_WORDS, MISHAPS, askedAs, doesIt, doneNames, likeIt, mishapsIn } from './mishaps.mjs';

// "Than most" is than three in five of the seconds of this footage.
const MOST = 0.6;
// Next to the surest picture of the same thing in this footage, less than so much of it is a guess.
const FAINT = 0.55;
// But not what this Mac is itself so sure of.
const SURE = 0.4;
// Of a sound: noise alone is taken for the sea, for wind and for rain with up to 0.5, second after second, and for one second
// with more. So sure in the mean, or a little less over so many seconds, is heard.
const HEARD_SURE = 0.6;
const HEARD_LONG = [0.5, 3];
// What one looks for stays one stretch across a gap of so many seconds: one picture a second is looked at.
const GAP_S = 1.5;
// Who speaks goes on speaking across a pause of so many.
const PAUSE_S = 3;
// Of one thing said in several ways a shot needs only part of the words: two fifths of what they say.
const MUCH = 0.4;
export const TOP = 5;
// What the words weigh as they were typed, all in one shot, next to all the pieces of the question.
const CLOSE = 1;
const ASIDE = 0.85;
const SHORTER = 0.05;
// A clip that shows it in several shots, next to one that shows it once.
const OFTEN = 0.05;

// ---------- the footage as a whole, once for each state of the film ----------

const kept = new WeakMap();
const roots = new WeakMap();
const allRoots = (text) => new Map(wordsIn(text).map((w) => [rootOf(w), w]));
const rootsOf = (f, text) => { let r = roots.get(f); if (!r) { r = new Map(wordsIn(text).map((w) => [rootOf(w), w])); roots.set(f, r); } return r; };
const KINDS = { vision_label: 'seen', sound_event: 'heard', speech: 'said' };
// What goes wrong, and who fools about, in what was written of a shot, and by which of the two each word stands there that names a thing as well ("*fall" where
// somebody falls, "=fall" for the falls): name -> the word as it stands there. Of what a model wrote only what it says happens: that the focus slips is a note on the picture.
const marks = new WeakMap();
function marksOf(f, whole) {
  let m = marks.get(f); if (m) return m; marks.set(f, m = new Map()); const put = (name, said) => { if (!m.has(name)) m.set(name, said); };
  const model = f.kind === 'vlm_shot'; const says = model ? [f.raw?.action, f.raw?.shot_description, f.raw?.expression] : [f.label, f.note];
  for (const text of says) { for (const x of mishapsIn(text)) put(x.mark, x.said); for (const x of doneNames(text)) if (x.name[0] === '*') put(x.name, x.said); }
  for (const text of model ? [whole] : says) for (const x of doneNames(text)) if (x.name[0] === '=') put(x.name, x.said); return m;
}
// A label, or what is said, does not tell the two apart.
const DONE_ROOTS = new Map(DONE_WORDS.map((w) => [rootOf(w), w])); const bothOf = (roots) => new Map([...roots].flatMap(([r, w]) => (DONE_ROOTS.has(r) ? [[`*${DONE_ROOTS.get(r)}`, w], [`=${DONE_ROOTS.get(r)}`, w]] : [])));
// Which of the two that nothing measures a piece asks for, funny or a blooper (mishaps.mjs), or null.
const mishapIn = (p) => (p.is === 'words' ? p.value.split('/').map(mishapOf).find(Boolean) ?? null : null);
// Whether it asks for what somebody does, by a word that names a thing as well; and for what is over in a moment, which no still of a clip need show.
const doneBy = (p) => p.is === 'words' && !!p.as && p.value.split('/').every((w) => p.as[w]?.[0] === '*');
const isThing = (p) => p.is === 'words' && !!p.as && Object.values(p.as).every((x) => x[0] === '=');
const QUICK = new Set('fall crash stumble tumble spill slip jump leap hop dive throw toss kick punch clap wink kiss sneeze hiccup clink splash explode'.split(' ').map(rootOf));
const isQuick = (p) => p.is === 'words' && !p.not && (!!mishapIn(p) || p.value.split('/').some((w) => (p.as?.[w] ? p.as[w][0] === '*' : QUICK.has(rootOf(w)))));
const whoDoes = (p) => `somebody or something ${p.value.split('/').map(doesIt).join(' or ')}`;
// The word something was found by, as it stands in what was written: "falls", where bloopers were asked for.
const asWritten = ({ e, way }) => e.marks?.get(way.stems[0]) ?? e.roots.get(way.stems[0]) ?? way.name;

// How much of the footage lies under a value: { at(x) } gives 0 to 1. list: [value, seconds].
function spread(list) {
  const all = list.filter(([v]) => Number.isFinite(v)).sort((a, b) => a[0] - b[0]);
  const total = all.reduce((n, [, s]) => n + s, 0);
  // Of what is all alike half lies under it.
  const upTo = []; let sum = 0;
  for (let i = 0; i < all.length;) { let j = i; let same = 0; while (j < all.length && all[j][0] === all[i][0]) same += all[j++][1]; upTo.push([all[i][0], sum + same / 2]); sum += same; i = j; }
  const at = (x) => { if (!total || !Number.isFinite(x)) return null; let [lo, hi] = [0, upTo.length]; while (lo < hi) { const mid = (lo + hi) >> 1; if (upTo[mid][0] <= x) lo = mid + 1; else hi = mid; } return lo ? upTo[lo - 1][1] / total : 0; };
  // The value under which that much of it lies.
  const value = (share) => upTo.find(([, s]) => s / total >= share)?.[0] ?? upTo.at(-1)?.[0] ?? null;
  return { at, value, some: upTo.length > 1, over: (x) => (total ? all.reduce((n, [v, s]) => n + (v >= x ? s : 0), 0) / total : 0), under: (x) => (total ? all.reduce((n, [v, s]) => n + (v <= x ? s : 0), 0) / total : 0), middle: value(0.5), ends: [value(0.05), value(0.95)] };
}
// So much louder is heard to be louder (LUFS); less than that tells nothing apart.
const HEARD = 3;
// Where most of the footage is alike, it stands apart from so much of the rest.
const APART = 0.1;
const MEASURES = { sound: ['loudness_level', 'mean_lufs'], moves: ['motion_level', 'ydif_mean'], light: ['visual_quality', 'luma_mean'], warm: ['visual_quality', 'warmth_mean'], looks: ['visual_quality', 'aesthetics_mean'] };

// head: the state of the store. factsOf: every fact of a clip this reader may have.
function footageOf(...given) { const steps = footageSteps(...given); let x; do x = steps.next(); while (!x.done); return x.value; }
// The same some clips at a time, for a large film before anybody asks (daemon/in-turns.mjs).
export function* footageSteps(prof, head, factsOf) {
  const had = kept.get(prof);
  if (had && head && had.head === head) return had;
  const by = new Map();
  const said = new Map();
  const best = new Map();
  const spreads = Object.fromEntries(Object.keys(MEASURES).map((k) => [k, []]));
  const days = new Set(); let n = 0;
  for (const c of prof.clips.values()) {
    if (++n % 200 === 0) yield;
    const id = c.asset.id;
    const facts = factsOf(c);
    if (['video', 'image'].includes(c.asset.type) && c.day) days.add(c.day);
    for (const f of facts) for (const [k, [kind, name]] of Object.entries(MEASURES)) if (f.kind === kind && Number.isFinite(f.raw?.[name])) spreads[k].push([f.raw[name], Math.max(0.1, f.to_s - f.from_s)]);
    for (const d of describedIn(facts, null, { all: true })) {
      const f = d.fact;
      const kind = KINDS[f.kind] ?? 'described';
      const sure = kind === 'seen' || kind === 'heard' ? Number(f.raw?.mean_confidence ?? f.confidence ?? 1) : 1;
      const label = kind === 'seen' || kind === 'heard' ? f.label : null;
      const e = { id, kind, text: d.text, from_s: d.from_s, to_s: d.to_s, sure, label, whole: d.whole, fact: f, roots: rootsOf(f, d.text), ends: kind === 'seen' ? endsOf(f) : null, marks: null };
      e.marks = kind === 'described' ? marksOf(f, d.text) : bothOf(e.roots);
      for (const m of e.marks.keys()) { const list = by.get(m); if (list) list.push(e); else by.set(m, [e]); }
      if (label) best.set(`${kind} ${label}`, Math.max(best.get(`${kind} ${label}`) ?? 0, sure));
      for (const [r, w] of e.roots) { const list = by.get(r); if (list) list.push(e); else by.set(r, [e]); if (!said.has(w)) said.set(w, 0); said.set(w, said.get(w) + 1); }
    }
  }
  const lengths = [...prof.clips.values()].filter((c) => c.asset.type === 'video' && c.asset.duration > 0).map((c) => [Number(c.asset.duration), 1]);
  // The shots described in words, of each clip.
  const told = new Map();
  for (const e of new Set([...by.values()].flat())) if (e.kind === 'described' && e.whole) { const list = told.get(e.id); if (list) list.push(e); else told.set(e.id, [e]); }
  const shots = [...told.values()].reduce((n, x) => n + x.length, 0);
  const main = new WeakMap();
  const plainly = (e) => { let r = main.get(e); if (!r) { const text = e.fact.raw?.shot_description; r = text ? allRoots(text) : e.roots; main.set(e, r); } return r; };
  const length = [...told.values()].flat().reduce((n, e) => n + e.roots.size, 0) / (shots || 1);
  const out = { head, by, told, shots, plainly, length, best, days: [...days].sort(), words: Object.assign(new Set(by.keys()), { words: [...said.keys()] }), said, spreads: { ...Object.fromEntries(Object.entries(spreads).map(([k, list]) => [k, spread(list)])), length: spread(lengths) } };
  kept.set(prof, out);
  return out;
}
// Of a thing with two words in its name the last one says what it is: a car seat is a seat.
const endsOf = (f) => new Set([f.label, ...(f.raw?.keys ?? [f.raw?.key]).filter(Boolean).map((k) => (LABEL_WORDS.has(k) ? plainLabel(k) : k.replace(/_/g, ' ')))].flatMap((x) => String(x).split(/, | or /)).map((x) => rootOf(wordsIn(x).at(-1) ?? '')));

// ---------- the words ----------

// A rain jacket is no rain, and a water bottle no water: the first word says there what the second is for.
const BESIDE = Object.entries({
  rain: 'jacket coat gear boot poncho pants trousers cover hat shell', water: 'bottle glass tank tower tap meter cooler jug fountain pump', snow: 'boot jacket pants suit tire', fire: 'truck engine extinguisher hydrant exit alarm station escape',
  car: 'park seat key door', beach: 'towel ball bag chair hut', mountain: 'bike jacket boot', wind: 'jacket turbine breaker', tree: 'house', boat: 'house shoe', lake: 'house', sun: 'glasses hat screen lounger', light: 'jacket house', bird: 'house cage bath', dog: 'house bed lead leash collar', table: 'cloth tennis', flower: 'pot bed', music: 'stand',
}).reduce((m, [w, list]) => m.set(rootOf(w), new Set(list.split(' ').map(rootOf))), new Map());
const besides = new WeakMap();
function onlyBeside(e, root) {
  const seconds = BESIDE.get(root);
  if (!seconds) return false;
  let of = besides.get(e);
  if (!of) besides.set(e, of = new Map());
  if (!of.has(root)) { const ws = wordsIn(e.text).map(rootOf); of.set(root, ws.every((w, i) => w !== root || seconds.has(ws[i + 1]))); }
  return of.get(root);
}

// The ways of a word that names a thing as well, by which of the two it was asked for (askedAs): who falls is found where somebody falls or tumbles, and the falls are not.
const waysAs = (word, name) => [{ name: word, stems: [name], weight: 1 }, ...(name[0] === '*' ? likeIt(name).map((x) => ({ name: x.slice(1), stems: [x], weight: 0.9 })) : waysOf(word).filter((x) => x.stems.join(' ') !== rootOf(word)))];
// Where a word is found: clip -> { sure: [evidence], perhaps: [evidence] }. only: seen, heard, said, or every way. as: how the words of it are meant.
function foundFor(footage, value, { only = null, as = null } = {}) {
  const out = new Map(); const done = !!as && value.split('/').some((w) => as[w]?.[0] === '*');
  for (const word of value.split('/')) {
    for (const way of as?.[word] ? waysAs(word, as[word]) : waysOf(word)) {
      const [first, ...more] = way.stems;
      for (const e of footage.by.get(first) ?? []) {
        if ((only && e.kind !== only) || more.some((r) => !e.roots.has(r))) continue;
        const rel = e.label ? e.sure / footage.best.get(`${e.kind} ${e.label}`) : 1;
        const whole = way.stems.length > 1 || !e.ends || e.ends.has(first);
        const heard = e.kind !== 'heard' || e.sure >= HEARD_SURE || (e.sure >= HEARD_LONG[0] && e.to_s - e.from_s >= HEARD_LONG[1]);
        const guess = way.perhaps || (e.kind === 'heard' ? !heard : rel < FAINT && !(e.label && e.sure >= SURE)) || !whole || (e.kind === 'described' && onlyBeside(e, first));
        // What a shot shows says more than what is heard in it, and that more than what is spoken in it.
        const s = way.weight * (only ? 1 : e.kind === 'heard' ? 0.8 : 1) * (e.kind === 'said' && only !== 'said' ? 0.55 : e.kind === 'described' ? 0.95 : 0.65 + 0.35 * rel);
        const at = out.get(e.id) ?? { sure: [], perhaps: [] };
        at[guess ? 'perhaps' : 'sure'].push({ e, s, way });
        out.set(e.id, at);
      }
    }
  }
  // Of what is seen, heard or described somewhere here, talk alone is only a guess: who says rain need not stand in it. That somebody fell is told long after.
  if (!only && (done || [...out.values()].some((x) => x.sure.some(({ e }) => e.kind !== 'said')))) for (const x of out.values()) {
    x.perhaps.push(...x.sure.filter(({ e }) => e.kind === 'said'));
    x.sure = x.sure.filter(({ e }) => e.kind !== 'said');
  }
  return out;
}
const spansOf = (list) => mergeSpans(list.map(({ e }) => [e.from_s, e.to_s]), GAP_S);
// The stretches a word is found at. What was seen or heard has its own seconds; a description is of the whole shot.
function stretches(list) {
  const own = list.filter(({ e }) => e.kind === 'seen' || e.kind === 'heard');
  const told = list.filter(({ e }) => e.kind === 'described');
  return own.length ? spansOf(own) : told.length ? shotsOf(told.map(({ e }) => e)) : spansOf(list);
}
// One shot ends where the next begins, and what one says is not said of the other.
const shotsOf = (es) => mergeSpans(es.map((e) => [e.from_s, e.to_s]), -1e-3);

// ---------- what was typed, word for word ----------

// How much each shot has of the words as they were typed, in its own description. A word that stands in few shots says more
// than one that stands in most, and all of them in one shot more than each somewhere in the clip. Gives { of(id): the shots
// of a clip, the best first, each with its share }, or null where nothing is described. words: [{ w, half, as }], half: read as a
// measure, which knows better than the word, as: which of the two is meant by a word that names a thing as well.
function typedIn(footage, words) {
  const seen = words.map((x) => ({ ...x, root: x.as ?? rootOf(x.w) })).filter((x, i, all) => all.findIndex((y) => y.root === x.root) === i)
    .map((x) => ({ ...x, at: (footage.by.get(x.root) ?? []).filter((e) => e.kind === 'described' && e.whole) }));
  const here = seen.filter((x) => x.at.length);
  if (!footage.shots || !here.length) return null;
  const says = (x) => Math.log((footage.shots + 1) / (x.at.length + 0.5)) * (x.half ? 0.5 : 1);
  const total = here.reduce((n, x) => n + says(x), 0) || 1;
  const by = new Map();
  for (const x of here) for (const e of x.at) {
    const had = by.get(e) ?? { e, share: 0, n: 0, words: [] };
    // What the sentence itself says of the shot comes before a note on its light or its clothes.
    had.share += (says(x) / total) * (x.as || footage.plainly(e).has(x.root) ? 1 : ASIDE); had.n += 1; had.words.push(x.w);
    by.set(e, had);
  }
  // Of two that say it alike the one that says less besides is more about it.
  for (const x of by.values()) x.share *= 1 - SHORTER * Math.tanh(Math.log(x.e.roots.size / footage.length));
  const clips = new Map();
  for (const x of by.values()) { const list = clips.get(x.e.id); if (list) list.push(x); else clips.set(x.e.id, [x]); }
  for (const list of clips.values()) list.sort((a, b) => b.share - a.share);
  return { all: seen.length, little: here.filter((x) => !x.half && saysLittle(x.w)).map((x) => x.w), any: [...by.values()].some((x) => x.n === seen.length), of: (id) => clips.get(id) ?? [] };
}
const listed = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);
const plain = (w) => String(w).replace(/_/g, ' ').replace(/\//g, ' or ');

// ---------- one piece in one clip ----------

const yes = (s, why, more = {}) => ({ is: 'yes', s, why, ...more });
const no = (why, more = {}) => ({ is: 'no', s: 0, why, ...more });
const unknown = (why, what = null) => ({ is: 'unknown', s: 0, why, what });
const COUNT = ['nobody', 'one person', 'two people', 'three people or more'];
const isPhoto = (c) => c.asset.type === 'image';
const time = (t) => /T(\d{2}):(\d{2})/.exec(String(t ?? ''));
const before = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
const within = (t, [a, b]) => { const h = Number(t[1]) + Number(t[2]) / 60; return (h >= a && h < b) || (h + 24 >= a && h + 24 < b); };
const clockOf = (c) => (c.taken_source === 'container.created' ? null : time(c.taken_time));

// A measure held against the rest of the footage: the stretches on the side asked for, and how far on that side.
// least: what is no further from the middle of it than this is not told apart.
function against(facts, sp, kind, name, low, least = 0) {
  const list = facts.filter((f) => f.kind === kind && Number.isFinite(f.raw?.[name]));
  if (!list.length || !sp.some) return null;
  const at = list.map((f) => ({ f, p: sp.at(f.raw[name]) }));
  const far = (v) => (low ? sp.middle - v : v - sp.middle) >= least;
  let fits = at.filter(({ f, p }) => (low ? 1 - p : p) >= MOST && far(f.raw[name]));
  // Where most of it is alike nothing is quieter than most: what is as quiet as any is what is quiet here.
  const alike = !fits.length && least > 0 && at.some(({ f }) => (low ? f.raw[name] <= sp.ends[0] + least : f.raw[name] >= sp.ends[1] - least));
  if (alike) fits = at.filter(({ f: { raw: { [name]: v } } }) => (low ? v <= sp.ends[0] + least && sp.over(v + least) >= APART : v >= sp.ends[1] - least && sp.under(v - least) >= APART)).map(({ f }) => ({ f, p: low ? 1 - MOST : MOST }));
  const long = (xs) => xs.reduce((n, { f }) => n + (f.to_s - f.from_s), 0) || 1;
  const mean = (xs) => xs.reduce((n, { f, p }) => n + p * (f.to_s - f.from_s), 0) / long(xs);
  return { alike: alike && fits.length > 0, spans: mergeSpans(fits.map(({ f }) => [f.from_s, f.to_s]), GAP_S), s: fits.length ? (low ? 1 - mean(fits) : mean(fits)) : 0 };
}
// Little moves and little is heard, or much of both: what moves counts more. As far as nobody listened, what moves alone.
function livelyOf(facts, spreads) {
  const [moves, loud] = [facts.filter((f) => f.kind === 'motion_level' && Number.isFinite(f.raw?.ydif_mean)), facts.filter((f) => f.kind === 'loudness_level' && Number.isFinite(f.raw?.mean_lufs))];
  const out = [];
  for (const m of moves) {
    const pm = spreads.moves.at(m.raw.ydif_mean);
    const parts = loud.map((l) => [Math.max(l.from_s, m.from_s), Math.min(l.to_s, m.to_s), l]).filter(([a, b]) => b > a);
    if (!parts.length) out.push([m.from_s, m.to_s, pm]);
    for (const [a, b, l] of parts) out.push([a, b, 0.65 * pm + 0.35 * spreads.sound.at(l.raw.mean_lufs)]);
  }
  return out;
}

const LOOK = {
  // By the seconds: of a clip the film has a piece of, the rest is not in it. A clip nobody used comes before those.
  used(p, c, k) {
    const { all, at, free } = k.usedIn(c);
    if (p.value) return all ? yes(1, 'in the film') : at.length ? yes(1, 'in the film', { spans: at }) : no('it is not in the film');
    return all || !free.length ? no('it is in the film already') : at.length ? yes(0.8, 'these seconds are not in the film', { spans: free }) : yes(1, 'not in the film');
  },
  type: (p, c) => (isPhoto(c) === (p.value === 'photo') ? yes(1, p.value === 'photo' ? 'a photo' : null) : no(isPhoto(c) ? 'it is a photo' : 'it is not a photo')),
  people(p, c, k) {
    const counted = k.prof.counted.get(c.asset.id);
    if (!counted?.looked) return unknown('nobody counted the people in it', 'not_looked');
    const spans = p.value === 'some' ? mergeSpans([...counted.one, ...counted.two, ...counted.more]) : counted[p.value];
    // A back in the dark is no person to macOS: whoever is named in words, or seen as people, is somebody.
    if (p.value === 'some' && !spans.length) {
      const seen = k.descriptionsOf(c).filter((x) => x.whole && namesPeople(x.text));
      if (seen.length) return yes(0.8, 'somebody, by its description', { spans: mergeSpans(seen.map((x) => [x.from_s, x.to_s])) });
    }
    // Where the words name somebody and no one was counted, or the other way round, neither is trusted.
    const named = p.value === 'none' ? mergeSpans(k.descriptionsOf(c).filter((x) => x.whole && namesPeople(x.text)).map((x) => [x.from_s, x.to_s])) : [];
    const sure = subtractSpanList(spans, named);
    if (sure.length) return yes(1, p.value === 'none' ? 'nobody in it' : p.value === 'some' ? 'somebody in it' : COUNT[{ one: 1, two: 2, more: 3 }[p.value]], { spans: mergeSpans(sure, GAP_S) });
    if (spans.length) return unknown('nobody was counted in it, and its description names somebody', 'unsure');
    const most = Math.min(3, counted.at(0, Infinity).people);
    return no(p.value === 'none' ? `${COUNT[most]} in it` : most ? `${COUNT[most]} in it` : 'nobody was counted in it');
  },
  person(p, c, k) {
    if (!k.prof.facesEnabled) return unknown('faces are not looked for in this film');
    const want = k.personWanted(p.value) ?? p.value.toLowerCase();
    const is = (f) => f.kind === 'face_appearance' && [f.raw?.person, f.raw?.letter, f.raw?.name, f.label].some((x) => String(x ?? '').toLowerCase() === want || (String(x ?? '').toLowerCase().split(' ')[0] === want && want.length > 1));
    const at = mergeSpans(k.factsOf(c).filter(is).map((f) => [f.from_s, f.to_s]), GAP_S);
    return at.length ? yes(1, p.value, { spans: at }) : no(`${p.value} is not seen in it`);
  },
  place(p, c, k) {
    const spot = k.spots?.at(p.value, c.asset.id); const silent = `nobody says that it is at ${p.value}`; const along = `filmed in one go with a clip that is at ${p.value}`;
    if (spot?.at) return yes(1, `at ${p.value}${spot.wrote ? ', as was written of it' : ''}`, spot.at === true ? {} : { spans: spot.at });
    const want = p.value.toLowerCase();
    const told = k.placesOf().get(c.asset.id);
    if (k.isOwner && c.place_name?.toLowerCase().includes(want)) return yes(1, c.place_name);
    // At a place somebody named for this film a clip is not for being the next one in time: that may be one of hours later. What was filmed in one go is another thing, below.
    if (told?.place?.toLowerCase().includes(want) && !(spot && told.inferred)) return yes(told.inferred ? 0.9 : 1, told.inferred ? `${told.place}, by the clips filmed near it in time` : told.place);
    if (k.factsOf(c).some((f) => (['place', 'location', 'setting', 'landmark'].includes(f.kind) && String(f.label).toLowerCase().includes(want)) || (f.kind === 'vlm_shot' && String(f.raw?.place_setting ?? '').toLowerCase().includes(want)))) return yes(0.9, p.value);
    // One that somebody named for this film. A clip at another of them can be at this one too, as a house is in a town: nobody named it here, and that is all.
    const words = spot ? byItsWords(p, c, k) : null;
    if (words?.is === 'yes') return words;
    if (spot?.go) return p.not ? unknown(along) : { is: 'perhaps', s: 0.5, has: along, why: silent };
    if (words && !p.not) return words;
    if (spot) return p.not ? no(silent) : unknown(silent);
    return told?.place || c.place_name ? no(`filmed at ${told?.place ?? c.place_name}`) : unknown('nothing says where it was filmed');
  },
  day(p, c, k) {
    if (!c.day) return unknown('nothing says which day it was filmed', 'time_unknown');
    const days = p.of ? k.daysWith(p.of) : k.footage.days;
    // A clip of after midnight belongs to the night before, where a night is asked for.
    const late = k.night && Number(time(c.taken_time)?.[1]) < 5;
    const day = late ? before(c.day) : c.day;
    const v = p.value;
    const at = typeof v === 'number' ? days.at(v > 0 ? v - 1 : v) === day && (v > 0 ? v <= days.length : -v <= days.length)
      : /^\d{4}/.test(v) ? v === day : /^\d\d-\d\d$/.test(v) ? day.endsWith(v)
        : new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }).toLowerCase() === v || new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' }).toLowerCase() === v;
    const i = days.indexOf(day) + 1;
    return at ? yes(1, !p.of && typeof v === 'number' ? `filmed on the ${nth(v)} day` : `filmed on ${spokenDay(day)}`) : no(i && !p.of && days.length <= 10 && typeof v === 'number' ? `filmed on the ${nth(i)} day` : `filmed on ${spokenDay(c.day)}`);
  },
  time(p, c) {
    const t = clockOf(c);
    if (!t) return unknown('nothing says at what time it was filmed', 'time_unknown');
    const zone = /Z$/i.test(c.taken_time);
    return within(t, hoursOf(p.value)) ? yes(1, `filmed at ${t[1]}:${t[2]}`, { zone }) : no(`filmed at ${t[1]}:${t[2]}`);
  },
  sound(p, c, k) {
    if (isPhoto(c)) return unknown('a photo has no sound');
    const r = against(k.factsOf(c), k.footage.spreads.sound, ...MEASURES.sound, p.value === 'quiet', HEARD);
    return !r ? unknown('nobody measured how loud it is') : r.spans.length ? yes(r.s, r.alike ? `as ${p.value} as any here` : p.value === 'quiet' ? 'quieter than most' : 'louder than most', { spans: r.spans }) : no(p.value === 'quiet' ? 'it is not quieter than most' : 'it is not louder than most');
  },
  feel(p, c, k) {
    const calm = p.value === 'calm';
    if (isPhoto(c)) return calm ? yes(0.5, 'a photo: nothing moves') : no('nothing moves in a photo');
    if (!k.footage.spreads.moves.some) return unknown('nobody measured how much moves in it');
    const all = livelyOf(k.factsOf(c), k.footage.spreads);
    if (!all.length) return unknown('nobody measured how much moves in it');
    const fits = all.filter(([, , m]) => (calm ? 1 - m : m) >= MOST);
    if (!fits.length) return no(calm ? 'it is not calmer than most' : 'it is not livelier than most');
    const s = fits.reduce((n, [a, b, m]) => n + (calm ? 1 - m : m) * (b - a), 0) / fits.reduce((n, [a, b]) => n + (b - a), 0);
    return yes(s, calm ? 'calmer than most' : 'livelier than most', { spans: mergeSpans(fits.map(([a, b]) => [a, b]), GAP_S) });
  },
  light(p, c, k) {
    const facts = k.factsOf(c);
    if (p.value === 'golden') {
      const low = foundFor(k.footage, 'sunset').get(c.asset.id)?.sure.filter(({ e }) => e.kind === 'seen') ?? [];
      if (low.length) return yes(1, 'a low sun', { spans: spansOf(low) });
      const r = against(facts, k.footage.spreads.warm, ...MEASURES.warm, false);
      return !r ? unknown('nobody measured the light in it') : r.spans.length && r.s >= 0.85 ? yes(r.s * 0.7, 'a warmer light than most', { spans: r.spans }) : no('the light in it is not warm');
    }
    const r = against(facts, k.footage.spreads.light, ...MEASURES.light, p.value === 'dark');
    return !r ? unknown('nobody measured the light in it') : r.spans.length ? yes(r.s, p.value === 'dark' ? 'darker than most' : 'brighter than most', { spans: r.spans }) : no(p.value === 'dark' ? 'it is not darker than most' : 'it is not brighter than most');
  },
  looks(p, c, k) {
    const r = against(k.factsOf(c), k.footage.spreads.looks, ...MEASURES.looks, p.value === 'bad');
    return !r ? unknown('nobody rated its pictures') : r.spans.length ? yes(r.s, p.value === 'good' ? 'macOS rates its pictures higher than most' : 'macOS rates its pictures lower than most', { spans: r.spans }) : no('macOS rates its pictures like most');
  },
  shape(p, c) {
    const [w, h] = [Number(c.asset.width), Number(c.asset.height)];
    if (!(w > 0 && h > 0)) return unknown('nothing says how it stands');
    const is = Math.abs(w / h - 1) < 0.03 ? 'square' : w < h ? 'upright' : 'sideways';
    const said = { upright: 'upright', sideways: 'wider than high', square: 'square' };
    return is === p.value ? yes(1, said[is]) : no(`it is ${said[is]}`);
  },
  length(p, c, k) {
    if (isPhoto(c)) return unknown('a photo has no length');
    const s = Number(c.asset.duration) || 0;
    const m = /^(under|over) (.+)$/.exec(p.value);
    if (m) return (m[1] === 'under' ? s <= Number(m[2]) : s >= Number(m[2])) ? yes(1, `${round2(s)} s long`) : no(`it is ${round2(s)} s long`);
    const at = k.footage.spreads.length.at(s);
    const side = p.value === 'short' ? 1 - at : at;
    return side >= MOST ? yes(side, `${p.value === 'short' ? 'shorter' : 'longer'} than most, ${round2(s)} s`) : no(`it is ${round2(s)} s long`);
  },
  camera(p, c, k) {
    const facts = k.factsOf(c);
    if (p.value === 'drone') {
      const told = foundFor(k.footage, 'drone/aerial').get(c.asset.id)?.sure.filter(({ e }) => e.kind === 'described') ?? [];
      return /drone|\bdji\b|mavic|phantom|skydio|autel|anafi|\bfc\d{3,4}\b/i.test(String(c.device ?? '')) ? yes(1, `filmed with ${c.device}`) : told.length ? yes(0.8, 'filmed from the air, by its description') : c.device ? no('it is not filmed with a drone') : unknown('nothing says what it was filmed with');
    }
    if (isPhoto(c)) return unknown('the camera does not move in a photo');
    const own = facts.filter((f) => f.kind === 'camera_motion');
    const told = facts.filter((f) => f.kind === 'vlm_shot' && f.raw?.camera_motion);
    if (!own.length && !told.length) return unknown('nobody looked how the camera moves');
    const want = { shaky: ['handheld', 'whip_pan'], moving: ['pan', 'tilt', 'zoom', 'handheld', 'whip_pan'] }[p.value] ?? [p.value];
    const is = (f) => matchCameraMotionFilter(f.kind === 'vlm_shot' ? f.raw.camera_motion : f.label, want);
    let at = own.some(is) || p.value === 'shaky' ? own.filter(is) : told.filter(is);
    let s = 1;
    if (p.value === 'shaky') {
      const lively = against(facts, k.footage.spreads.moves, ...MEASURES.moves, false);
      const spans = intersectSpanLists(mergeSpans(at.map((f) => [f.from_s, f.to_s]), GAP_S), lively?.spans ?? []);
      at = spans.map(([from_s, to_s]) => ({ from_s, to_s })); s = lively?.s ?? 0;
    }
    const spans = mergeSpans(at.map((f) => [f.from_s, f.to_s]), GAP_S);
    const [said, other] = [false, true].map((not) => understood({ is: 'camera', value: p.value, not }));
    if (p.not) return !spans.length ? yes(1, other) : rest(c, spans, other, said);
    return spans.length ? yes(s, said, { spans }) : no(other);
  },
  framing(p, c, k) {
    const want = { close: ['closeup', 'close_up', 'close', 'extreme_closeup'], medium: ['medium', 'medium_closeup', 'medium_wide'], wide: ['wide', 'extreme_wide'] }[p.value];
    const facts = k.factsOf(c);
    const told = facts.filter((f) => f.kind === 'vlm_shot' && f.raw?.framing);
    const own = facts.filter((f) => f.kind === 'shot_framing');
    if (!told.length && !own.length) return unknown('nobody looked how near it is');
    const is = (f) => want.includes(String(f.kind === 'vlm_shot' ? f.raw.framing : f.label).toLowerCase());
    // Measured by the faces alone: without a face it says wide, which a description knows better.
    const near = own.filter((f) => f.raw?.face_height_max > 0);
    const by = near.some(is) ? near.filter(is) : told.length ? told.filter(is) : own.filter(is);
    const said = understood({ is: 'framing', value: p.value });
    return by.length ? yes(told.length || near.length ? 1 : 0.6, said, { spans: mergeSpans(by.map((f) => [f.from_s, f.to_s]), GAP_S) }) : no(`it is not ${said}`);
  },
  speech(p, c, k) {
    if (isPhoto(c)) return unknown('a photo has no sound');
    const facts = k.factsOf(c);
    const at = mergeSpans(facts.filter((f) => f.kind === (p.value ? 'speech' : 'speech_silence') || (p.value && f.kind === 'sound_event' && f.raw?.key === 'speech')).map((f) => [f.from_s, f.to_s]), p.value ? PAUSE_S : 0.2);
    if (!at.length) return c.analyzers.sound || c.analyzers.speech || facts.some((f) => f.kind === 'sound_event' || f.kind === 'speech_silence') ? no(p.value ? 'nobody speaks in it' : 'somebody speaks all through it') : unknown('nobody listened to it yet');
    const long = at.reduce((n, [a, b]) => n + b - a, 0);
    return yes(p.value ? 0.5 + 0.5 * Math.min(1, long / 15) : 1, p.value ? 'somebody speaks' : 'nobody speaks', { spans: at });
  },
  said(p, c, k) {
    const at = k.saidOf(p).get(c.asset.id);
    if (!at) return no(`nobody says "${plain(p.value)}" in it`);
    return yes(at.share, `"${at.words.join(' ')}" is said`, { spans: at.spans, list: at.list });
  },
  heard(p, c, k) {
    if (isPhoto(c)) return unknown('a photo has no sound');
    const r = k.wordsOf(p).get(c.asset.id);
    if (r?.sure.length) return yes(Math.max(...r.sure.map((x) => x.s)), `${best(r.sure).e.label} is heard`, { spans: stretches(r.sure), list: r.sure });
    return c.analyzers.sound || k.factsOf(c).some((f) => f.kind === 'sound_event' || f.kind === 'speech_silence') ? no(`${plain(p.value)} is not heard in it`) : unknown('nobody listened to it yet');
  },
  words(p, c, k) {
    const r = k.wordsOf(p).get(c.asset.id);
    if (p.not) {
      const there = (r?.sure ?? []).filter(({ e }) => e.kind !== 'said');
      if (!there.length) return c.read ? yes(1, `no ${plain(p.value)}`) : unknown('nobody looked through it yet');
      return rest(c, stretches(there), `no ${plain(p.value)}`, `${plain(p.value)} in it`);
    }
    if (r?.sure.length) {
      const top = best(r.sure);
      if (!mishapIn(p)) return yes(top.s, wordWhy(p, top), { spans: stretches(r.sure), list: r.sure, told: top.e.kind !== 'described' ? null : doneBy(p) ? asWritten(top) : plain(p.value) });
      // Of what nothing measures the stretches where it is written, before those where a laugh is only heard. What is found both ways stands before what is found one way.
      const [said, heard] = ['described', 'heard'].map((kind) => r.sure.filter(({ e }) => e.kind === kind)); if (!said.length) return yes(top.s, wordWhy(p, top), { spans: stretches(r.sure), list: r.sure });
      return yes(top.s + (heard.length ? 0.1 : 0), null, { spans: stretches(said), list: r.sure, told: asWritten(best(said)), ...(heard.length ? { also: wordWhy(p, best(heard)) } : {}) });
    }
    const like = k.likeIt(p, c.asset.id);
    if (r?.perhaps.length && !(like && like.s >= best(r.perhaps).s)) {
      const top = best(r.perhaps);
      if (top.e.kind === 'said') return { is: 'perhaps', s: top.s * 0.6, has: wordWhy(p, top), why: `nothing else says ${plain(p.value)}`, spans: stretches(r.perhaps), list: r.perhaps, what: c.described ? null : 'not_described' };
      // It has what the thing is a kind of, or it has the thing for all that is known, and not surely.
      return { is: 'perhaps', s: top.s * 0.6, has: top.e.kind === 'described' && !top.way.perhaps ? null : top.way.perhaps ? top.e.label ?? null : `perhaps ${top.e.label ?? plain(p.value)}`, why: top.way.perhaps ? `nothing says ${plain(p.value)}` : `${top.e.label ?? plain(p.value)} is not sure in it`, spans: stretches(r.perhaps), list: r.perhaps, what: c.described ? null : 'not_described' };
    }
    if (mishapIn(p) || doneBy(p)) return c.described ? no(doneBy(p) ? `nothing says that ${whoDoes(p)}` : 'nothing written of it says so') : unknown('nobody wrote down what happens in it', 'not_described');
    // No picture of it is known to be outdoors.
    if (isInside(p) && c.analyzers.vision && !k.outdoors(c.asset.id)) return { is: 'perhaps', s: 0.3, has: 'nothing outdoors in it', why: `nothing says ${plain(p.value)}` };
    if (like) return { is: 'perhaps', s: like.s * 0.6, why: `nothing says ${plain(p.value)}`, spans: isPhoto(c) ? null : like.spans };
    return c.described || k.lookable(p, c) ? no(`nothing says ${plain(p.value)}`) : unknown(`nothing says ${plain(p.value)}`, 'not_described');
  },
};
// The name of a place may be a word of anything: a kitchen, a dock. A clip that nobody named is found by what is seen in it or written of it then, as it is
// where no place has that name, and counts for less than those that were named. Of a name of several words all have to be there at one time, and one
// with a word in it that says nothing by itself ("the back room", "pier 39") is that place alone.
const UNNAMED = 0.8;
function byItsWords(p, c, k) {
  const typed = String(p.said || p.value).trim().replace(/^(?:place: )?(?:not )?(?:(?:at|in|of|near|by|inside|outside) )?(?:the )?/i, ''); const words = contentOf(` ${typed} `);
  if (words.join(' ').split(/\s+/).length < typed.split(/\s+/).length) return null;
  const found = words.map((value) => LOOK.words({ is: 'words', value, said: value }, c, k));
  if (!found.length || !found.every((f) => f.is === 'yes' || (f.is === 'perhaps' && found.length === 1))) return null;
  const [one, ...more] = found; const s = UNNAMED * Math.min(...found.map((f) => f.s));
  if (!more.length) return { ...one, s };
  const spans = found.map((f) => f.spans).reduce(intersectSpanLists);
  return spans.length || isPhoto(c) ? yes(s, listed(found.map((f) => f.why ?? `its description says ${f.told}`)), { spans, list: found.flatMap((f) => f.list) }) : null;
}
// A piece in a clip, and where it must not be so, the other way round. Words and the camera do that themselves.
function look(p, c, k) {
  const f = described(p, c, k, LOOK[p.is](p, c, k));
  if (!p.not || ['words', 'camera'].includes(p.is) || f.is === 'unknown') return f;
  return f.is === 'no' ? yes(0.8, f.why) : f.spans ? rest(c, f.spans, understood(p), f.why) : no(f.why);
}
// What a measure is asked for, the words it was asked with may stand in a description of the clip: "the camera pans left". Where
// the measure has nothing else to say, that is enough. How loud it is no description hears, and dark is said of a coat as well:
// there it only comes near.
const TOLD_TOO = { camera: true, feel: true, framing: true, looks: true, people: true, length: true, sound: false, light: false };
function described(p, c, k, f) {
  if (p.not || !Object.hasOwn(TOLD_TOO, p.is) || isPhoto(c)) return f;
  const asked = k.saidWith(p);
  const at = asked.length ? (k.footage.told.get(c.asset.id) ?? []).filter((e) => asked.every((r) => e.roots.has(r))) : [];
  if (!at.length) return f;
  const why = `its description says ${listed(asked.map((r) => at[0].roots.get(r)))}`;
  const spans = shotsOf(at);
  if (f.is === 'yes') return { ...f, or: { spans, why } };
  return TOLD_TOO[p.is] || f.is === 'unknown' ? yes(0.6, why, { spans }) : { is: 'perhaps', s: 0.4, has: why, why: f.why, spans };
}
// All of a clip but the stretches where the thing is that must not be there.
function rest(c, spans, why, because) {
  const left = subtractSpanList([[0, Number(c.asset.duration) || 1]], spans).filter(([a, b]) => b - a >= 1);
  return left.length ? yes(0.8, why, { spans: left }) : no(because);
}
const isInside = (p) => !p.not && p.value.split('/').some((w) => waysOf(w).some((x) => x.name === 'indoors'));
const best = (list) => list.reduce((a, b) => (b.s > a.s ? b : a));
const wordWhy = (p, { e }) => (e.kind === 'seen' ? e.label : e.kind === 'heard' ? `${e.label} is heard` : e.kind === 'said' ? `"${plain(p.value)}" is said` : null);

// ---------- the sentence in the whole film ----------

// What a clip lacks of a piece, in a word or two, to stand under its picture; null: as it is said in full.
const BRIEFLY = {
  used: (p) => (p.value ? 'not in the film' : 'already in the film'),
  people: (p, f) => (f.is === 'unknown' ? 'people not counted' : f.why.replace(/ in it$/, '').replace('nobody was counted', 'nobody seen')),
  person: (p, f) => (p.not ? `with ${p.value}` : f.is === 'unknown' ? null : `without ${p.value}`),
  ...Object.fromEntries(['place', 'day', 'time'].map((k) => [k, (p, f) => (f.is === 'unknown' ? `${k} not known` : null)])),
  light: (p, f) => (f.is !== 'unknown' && p.value === 'golden' ? 'no warm light' : null),
  speech: (p, f) => (f.is === 'unknown' ? 'not listened to yet' : p.value ? 'nobody speaks' : 'somebody speaks'),
  said: (p) => `nobody says "${plain(p.value)}"`,
  words: (p) => (p.not ? `with ${plain(p.value)}` : null),
};
const inShort = (p, f) => BRIEFLY[p.is]?.(p, f) ?? String(f.why ?? '').replace(/^it is (?=not )|^it is /, '').replace(/ in it$/, '');

// What a piece weighs next to the others. A rare word says more than a common one, and what the film has or a clock says is only a gate.
const WEIGHT = { used: 0.5, day: 0.5, time: 0.5, place: 0.7, type: 0.5, shape: 0.5, length: 0.6, speech: 1, framing: 0.7, camera: 0.9, person: 1.1, people: 0.9, said: 1.2, sound: 1, feel: 1, light: 0.9, looks: 0.8, most: 2 };
// What one sentence of several says about the clip itself goes for all of them.
const FOR_ALL = ['used', 'people', 'person', 'place', 'day', 'time', 'type', 'shape', 'length'];
const ABOUT = ['words', 'heard', 'said', 'person', 'place'];
const ORDER = ['most', 'people', 'person', 'words', 'heard', 'said', 'speech', 'camera', 'framing', 'sound', 'feel', 'light', 'looks', 'place', 'day', 'time', 'length', 'type', 'shape', 'used'];

// A piece with how its words are meant that name a thing as well (askedAs), where it has any: { as: { falls: '*fall' } }.
const meant = (p, as) => { const own = ['words', 'heard'].includes(p.is) ? String(p.value).split('/').filter((w) => as[w]) : []; return own.length ? { ...p, as: Object.fromEntries(own.map((w) => [w, as[w]])) } : p; };
const meaning = (p) => (p.as ? Object.values(p.as).join(' ') : '');
// ways: the sentences, each one thing said in another way. given: the pieces an agent sends, which go before what is read. skip: the kinds
// the question names elsewhere already. k: { prof, reader facts and helpers, see query.mjs }.
export function askedOf({ ways, given = null, skip = [], ...k }) {
  const footage = footageOf(k.prof, k.head, k.factsOf);
  // The days that have a clip of that part of a day. What is filmed after midnight is of the night before.
  const parts = new Map();
  const daysWith = (part) => { if (!parts.has(part)) parts.set(part, [...new Set([...k.prof.clips.values()].flatMap((c) => { const t = ['video', 'image'].includes(c.asset.type) && c.day && clockOf(c); return t && within(t, hoursOf(part)) ? [part === 'night' && Number(t[1]) < 5 ? before(c.day) : c.day] : []; }))].sort()); return parts.get(part); };
  const known = { daysWith, people: k.prof.people.map((p) => p.name).filter(Boolean), places: k.placeNames, spots: k.spots?.names.map(({ name, also }) => ({ name, as: [name, ...also] })), days: footage.days, words: footage.words };
  const own = piecesGiven(given).map((p) => meant(p, askedAs(p.said)));
  const fixed = [];
  const aside = new Set();
  const typedOf = [];
  const readings = (ways.length ? ways : own.length ? [''] : []).map((w) => {
    const r = readSentence(w, known);
    fixed.push(...r.fixed);
    for (const x of r.aside) aside.add(x);
    const kinds = new Set(own.filter((p) => p.is !== 'words').map((p) => p.is));
    // Handed over with a sentence, the words are looked for beside those of the sentence.
    const as = askedAs(r.fixed.reduce((t, [typed, to]) => t.replace(new RegExp(`(?<![\\p{L}])${typed}(?![\\p{L}])`, 'giu'), to), w)); typedOf.push(r.typed.map((x) => ({ w: x, as: as[x] }))); r.pieces = r.pieces.map((p) => meant(p, as));
    // Of words alone that say little ("across together camera") those are looked for, where a shot is described with all of them.
    if (!r.pieces.length && !own.length && r.typed.length > 1) {
      const t = typedIn(footage, r.typed.map((x) => ({ w: x })));
      if (t?.any) return r.typed.map((x) => ({ is: 'words', value: x, said: x }));
    }
    return [...own, ...r.pieces.filter((p) => !kinds.has(p.is) && !skip.includes(p.is) && !own.some((o) => o.is === p.is && String(o.value) === String(p.value)))];
  });
  for (const kind of FOR_ALL) {
    const from = readings.find((r) => r.some((p) => p.is === kind));
    if (from) for (const r of readings) if (r !== from && !r.some((p) => p.is === kind)) r.push(...from.filter((p) => p.is === kind));
  }
  const pieces = [...new Map(readings.flat().map((p) => [`${p.is} ${p.value} ${!!p.not} ${meaning(p)}`, p])).values()];
  const wordMemo = new Map();
  const memo = (p, make) => { const key = `${p.is} ${p.value} ${meaning(p)}`; if (!wordMemo.has(key)) wordMemo.set(key, make()); return wordMemo.get(key); };
  let outside = null;
  const ctx = {
    ...k, footage, daysWith, night: pieces.some((p) => p.is === 'time' && hoursOf(p.value)[1] > 24),
    wordsOf: (p) => memo(p, () => foundFor(footage, p.value, { only: p.is === 'heard' ? 'heard' : null, as: p.as })),
    saidOf: (p) => memo(p, () => saidIn(footage, p.value)),
    // The words a measure was asked with that say something, as roots.
    saidWith: (p) => memo({ is: 'said with', value: `${p.is} ${p.value} ${p.said}` }, () => (/^[a-z_]+: /.test(p.said ?? '') ? [] : [...new Set(wordsIn(p.said).filter((w) => !saysLittle(w) || w === 'crowded').map(rootOf))])),
    outdoors: (id) => (outside ??= foundFor(footage, 'outdoors')).get(id)?.sure.length > 0,
    // Whether what macOS sees, or hears, would have it if it were there: of this clip, or at all.
    lookable: (p, c = null) => p.value.split('/').map(looksForIt).some((x) => (x.seen && (!c || c.analyzers.vision)) || (x.heard && (!c || c.analyzers.sound))),
  };
  // A word macOS has a name for in a sound and none in a picture, such as rain, in footage of which some is not described: where
  // no clip surely has it, one may show it all the same.
  const onlyHeard = (p) => p.is === 'words' && !p.not && !mishapIn(p) && !doneBy(p) && p.value.split('/').map(looksForIt).every((x) => !x.seen) && ctx.lookable(p) && [...k.prof.clips.values()].some((c) => !k.descriptionsOf(c).some((x) => x.whole));
  const maySound = (p) => [...ctx.wordsOf(p)].map(([id, x]) => [id, Math.max(0, ...x.perhaps.filter(({ e, way }) => e.kind === 'heard' && !way.perhaps).map((y) => y.s))]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => id);
  // A piece nothing in the film could answer. What macOS would have named and did not is not there; of another word nobody can say.
  const useless = new Map();
  const nowhere = new Map();
  // Of those, the clips with a picture that stands out for it.
  const likes = new Map();
  for (const p of pieces) {
    if (p.is === 'said' && !k.speechAllowed) useless.set(p, k.speechBecause ?? 'what people say is not shared with agents');
    else if (p.is === 'person' && !k.prof.facesEnabled) useless.set(p, 'faces are not looked for in this film');
    else if (mishapIn(p) && !p.not) { if (![...ctx.wordsOf(p).values()].some((x) => x.sure.length)) nowhere.set(p, `of no clip here is it written that ${MISHAPS[mishapIn(p)].none}`); }
    // That somebody falls is asked for, and not let go where nobody wrote it: then a clip of anything else in the question would fit. No single picture shows it either.
    else if (doneBy(p) && !p.not) { if (![...ctx.wordsOf(p).values()].some((x) => x.sure.length)) nowhere.set(p, `of no clip here is it written that ${whoDoes(p)}`); }
    else if (['words', 'heard'].includes(p.is) && !p.not && ![...ctx.wordsOf(p).values()].some((x) => x.sure.length)) {
      const near = [...ctx.wordsOf(p).values()].some((x) => x.perhaps.length);
      // The pictures themselves are what is left to go by (picture-words.mjs).
      const at = p.is === 'words' ? k.pictured?.(plain(p.said || p.value)) : null;
      if (at?.size) likes.set(p, at);
      if (p.is === 'heard' || near || ctx.lookable(p)) nowhere.set(p, p.is === 'heard' ? `nothing like ${plain(p.value)} is heard in what was listened to` : `nothing here is recognised or described as ${plain(p.value)}${k.speechAllowed ? ', and nobody is heard to say it' : ''}${onlyHeard(p) ? '; macOS has a name for it in a sound alone and none in a picture, so a clip may show it' : ''}`);
      else useless.set(p, `nothing here is ${k.speechAllowed ? 'described, recognised or said' : 'described or recognised'} with this word${!at ? '' : at.size ? ', so what looks most like it stands first' : ', and no picture stands out for it'}`);
    } else if (p.is === 'said' && !ctx.saidOf(p).size) nowhere.set(p, `nobody is heard to say it`);
  }
  // A question of one word nobody knows is a question about that word.
  for (const r of readings) if (r.length && r.every((p) => useless.has(p)) && r.some((p) => p.is === 'words')) for (const p of r) if (p.is === 'words') { nowhere.set(p, useless.get(p)); useless.delete(p); }
  const total = Math.max(1, k.prof.clips.size);
  const weight = (p) => {
    if (!['words', 'heard'].includes(p.is)) return WEIGHT[p.is] ?? 1;
    if (p.not) return 0.4;
    const n = [...ctx.wordsOf(p).values()].filter((x) => x.sure.length).length;
    return 0.4 + 0.8 * (Math.log(1 + total / Math.max(1, n)) / Math.log(1 + total));
  };
  ctx.likeIt = (p, id) => likes.get(p)?.get(id) ?? null;
  // The words of each reading as they were typed. One a measure took counts half, and none where nothing else is asked for;
  // what the film has, who, where and when no description knows.
  const GATES = ['used', 'person', 'place', 'day', 'time'];
  const typed = readings.map((r, i) => {
    const gone = new Set(r.filter((p) => GATES.includes(p.is) || p.not || (p.is === 'speech' && p.value === false)).flatMap((p) => wordsIn(p.said)));
    const took = new Set(r.filter((p) => !['words', 'heard', 'said'].includes(p.is)).flatMap((p) => wordsIn(p.said)));
    const words = (typedOf[i] ?? []).filter(({ w }) => !gone.has(w)).map((x) => ({ ...x, half: took.has(x.w) }));
    const plainOnes = words.filter((x) => !x.half);
    const t = plainOnes.length ? typedIn(footage, words) : null;
    // All of it in one description is what was looked for, whatever the measures say; not of one word, and not where something must not be so.
    return t && { ...t, whole: words.length > 1 && !gone.size && t.all > 1 };
  });
  const usable = readings.map((r, i) => ({ typed: typed[i], pieces: r.filter((p) => !useless.has(p)), weights: r.filter((p) => !useless.has(p)).map(weight) })).filter((r) => r.pieces.length);
  const top = pieces.find((p) => p.is === 'most') ?? null;
  const several = readings.length > 1;

  // The best of the shots, and a little for each more that is as good.
  const often = (list) => (list.length ? list[0].share + OFTEN * (1 - 0.5 ** (list.filter((x) => x.share >= list[0].share - 0.02).length - 1)) : 0);
  // One clip against one reading: what of it is there, and at which seconds all of that is at once.
  function against1({ pieces: list, weights, typed: t }, c) {
    // The shots with most of the words as typed, and whether one has them all.
    const own = t?.of(c.asset.id) ?? [];
    const literal = t?.whole ? own.filter((x) => x.n === t.all) : [];
    const found = list.map((p) => (p.is === 'most' ? { is: 'yes', s: 1, why: null } : look(p, c, ctx)));
    let spans = [[0, round6(Number(c.asset.duration) > 0 ? Number(c.asset.duration) : 1)]];
    for (const i of list.map((_, n) => n).sort((a, b) => (found[b].is === 'yes') - (found[a].is === 'yes') || weights[b] - weights[a])) {
      const f = found[i];
      if (isPhoto(c) || !f.spans || !(f.is === 'yes' || f.is === 'perhaps')) continue;
      const least = Math.min(0.5, (Number(c.asset.duration) || 1) / 2);
      const meet = (at) => intersectSpanLists(spans, at).filter(([a, b]) => b - a >= least);
      let both = meet(f.spans);
      if (!both.length && f.or) { both = meet(f.or.spans); if (both.length) f.why = f.or.why; }
      if (both.length) spans = both;
      else if (f.is === 'yes') f.apart = true;
    }
    const isWord = (p) => p.is === 'words' && !p.not;
    const sum = (test, get) => list.reduce((n, p, i) => n + (test(p, i) ? get(i) : 0), 0);
    const all = sum(() => true, (i) => weights[i]) || 1;
    const score = sum(() => true, (i) => weights[i] * (found[i].apart ? found[i].s * 0.4 : found[i].s)) / all;
    const missing = sum((p, i) => found[i].is === 'no' || found[i].apart, (i) => weights[i]) / all;
    const lacking = list.map((p, i) => ({ p, f: found[i] })).filter(({ f }) => f.is !== 'yes' || f.apart);
    // Of one thing said in several ways a shot may lack some of the words; of one sentence it may not.
    const words = sum(isWord, (i) => weights[i]);
    const share = words ? sum((p, i) => isWord(p) && found[i].is === 'yes', (i) => weights[i]) / words : 1;
    const fits = several ? lacking.every(({ p }) => isWord(p) && !nowhere.has(p) && !doneBy(p)) && share >= MUCH : !lacking.length;
    if (literal.length) return { fits: true, score: Math.max(score, 1) + CLOSE * often(literal), near: 1 + CLOSE, part: 1, first: [literal[0].e.from_s, literal[0].e.to_s], spans: shotsOf(literal.map((x) => x.e)), list, found, lacking: [], share: 1, literal: literal[0].words };
    // Of the stretches where all of it holds, those of the shots with most of what was typed.
    const within = own.filter((x) => intersectSpanLists(spans, [[x.e.from_s, x.e.to_s]]).length);
    const most = within[0]?.share ?? 0;
    if (most > 0) spans = intersectSpanLists(spans, shotsOf(within.filter((x) => x.share >= most - 1e-9).map((x) => x.e)));
    spans = mergeSpans(spans, 0.6);
    return { fits, score: score + CLOSE * often(within), near: score - missing + 0.02 * most, part: score, first: within.length ? [within[0].e.from_s, within[0].e.to_s] : null, spans, list, found, lacking, share };
  }
  const inOrder = (r, take) => ORDER.flatMap((kind) => r.list.flatMap((p, i) => (p.is === kind && take(r.found[i], p) ? [[p, r.found[i]]] : []))).sort(([a], [b]) => !!a.not - !!b.not);
  function told(r) {
    if (r.literal) return [`its description says ${listed([...new Set(r.literal.map((w) => { const p = r.list.find((x) => x.is === 'words' && !x.not && !x.value.includes('/') && wordsIn(plain(x.value)).includes(w)); return p ? plain(p.value) : w; }))])}`, ...inOrder(r, (f) => f.is === 'yes' && !f.apart && !!f.why && !/^its description/.test(f.why)).filter(([p]) => !['words'].includes(p.is)).map(([, f]) => f.why)];
    const has = inOrder(r, (f) => f.is === 'yes' && !f.apart);
    // Said of a clip once: somebody who is quoted speaks.
    const quoted = has.some(([p]) => p.is === 'said');
    const described = [...new Set(has.filter(([, f]) => f.told && !f.why).map(([, f]) => f.told))];
    const out = [];
    // What it has that is only near what was asked for.
    const only = inOrder(r, (f) => f.is === 'perhaps' && !!f.has).map(([, f]) => f.has);
    for (const [p, f] of has) { if (f.why && !(p.is === 'speech' && p.value === true && quoted) && !out.includes(f.why)) out.push(f.why); else if (f.told && described.length) out.push(`its description says ${listed(described.splice(0))}`); if (f.also && !out.includes(f.also)) out.push(f.also); }
    for (const x of only) if (!out.includes(x)) out.push(x);
    return out;
  }
  // Whom nobody hears says nothing: that is said once.
  const lacked = (r) => inOrder(r, (f, p) => (f.is !== 'yes' || f.apart) && !(p.is === 'said' && r.lacking.some((x) => x.p.is === 'speech')));
  const lacks = (r) => [...new Set(lacked(r).map(([p, f]) => (f.apart ? `${plain(typeof p.value === 'string' ? p.value : p.is)} at another moment of it` : f.why)))];

  // The same in a word or two each, to stand under a picture: ["one person", "filmed at 08:15"]. The things that are not
  // in it are said together.
  function lacksInShort(r) {
    const out = [];
    const none = new Map();
    const noneOf = (how, what) => { if (!none.has(how)) { none.set(how, []); out.push(none.get(how)); } none.get(how).push(what); };
    for (const [p, f] of lacked(r)) {
      const thing = ['words', 'heard'].includes(p.is) && !p.not;
      const by = thing && p.is === 'words' && !mishapIn(p) ? p.value.split('/').map(looksForIt) : [];
      const top = thing && f.is === 'perhaps' && f.list?.length ? best(f.list) : null;
      const own = plain(p.said && !/^[a-z]+: /.test(p.said) && p.is === 'words' ? p.said : p.value);
      if (f.apart) out.push('not at the same moment');
      else if (top?.e.kind === 'said') out.push(`${own} is only said`);
      else if (top?.e.label && !top.way.perhaps) out.push(`${top.e.label} is not sure`);
      else if (p.is === 'heard' && thing) noneOf('heard', own);
      else if (thing && f.is === 'unknown' && by.some((x) => x.seen || x.heard)) out.push('not looked through yet');
      else if (!thing) out.push(inShort(p, f));
      else if (by.some((x) => x.seen)) noneOf('seen', own);
      else if (by.some((x) => x.heard)) noneOf('heard', own);
      else noneOf('says', `"${own}"`);
    }
    const together = new Map([...none].map(([how, list]) => { const any = [...new Set(list)].join(', ').replace(/, (?=[^,]*$)/, ' or '); return [list, how === 'says' ? `nothing says ${any}` : `no ${any} ${how}`]; }));
    return [...new Set(out.map((x) => together.get(x) ?? x))].filter(Boolean);
  }

  // What a clip has of the question: { fits, score, spans, why, without, shots, words, what }, or null where it has none of it.
  const seenOnce = new Map();
  function of(c) {
    c = withRead(c, k);
    const id = c.asset.id;
    if (seenOnce.has(id)) return seenOnce.get(id);
    const all = usable.map((r) => against1(r, c));
    const r = all.reduce((a, b) => (!a || Number(b.fits) - Number(a.fits) || b.near - a.near) > 0 ? b : a, null);
    let out = null;
    if (r) {
      // Said in several ways, what fits more of them stands higher.
      const score = r.score + (several ? 0.15 * all.reduce((n, x) => n + (x === r ? 0 : x.share * x.score), 0) : 0);
      const shots = r.found.flatMap((f) => (f.is === 'yes' && !f.apart ? f.list ?? [] : [])).sort((a, b) => b.s - a.s).map(({ e }) => e);
      const only = r.lacking.length && r.lacking.every(({ f }) => f.is !== 'no' && f.what) ? r.lacking[0].f.what : null;
      const words = r.list.flatMap((p, i) => (['words', 'said', 'heard'].includes(p.is) && !p.not && r.found[i].is === 'yes' ? [mishapIn(p) || doneBy(p) ? asWritten(best(r.found[i].list)) : plain(p.value)] : []));
      // What only has the right day, or is only as quiet, does not come near a question about a lake.
      const things = r.list.filter((p) => ABOUT.includes(p.is) && !p.not);
      const some = r.list.some((p, i) => ['yes', 'perhaps'].includes(r.found[i].is) && !p.not && (things.length ? things.includes(p) || (p.is === 'speech' && things.some((x) => x.is === 'said') && things.some((x) => x.is !== 'said')) : !['used', 'type', 'time', 'day'].includes(p.is)));
      // A word left out, whose picture stands out in this clip: it stands before those as good, at the seconds of that picture.
      const like = [...likes].filter(([, at]) => at.has(id)).map(([p, at]) => ({ p, ...at.get(id) }));
      const more = like.reduce((n, x) => n + (useless.has(x.p) ? x.s : 0), 0) / (likes.size || 1);
      const spans = like.reduce((all, x) => { const both = isPhoto(c) ? [] : intersectSpanLists(all, x.spans); return both.length ? both : all; }, r.spans);
      out = { fits: r.fits, first: r.first, score: score + more, part: r.part + more, near: r.near + score - r.score + more, spans, no: several ? null : r.lacking.map(({ p }) => p), why: [...told(r), ...like.map(({ p }) => `a picture in it looks like ${plain(p.said || p.value)}`)], without: lacks(r), in_short: r.fits || !k.forPage ? [] : lacksInShort(r), lacking: r.lacking.length, some, shots, words, what: only, zone: r.found.some((f) => f.zone), all: r.lacking.every(({ p }) => !['words', 'said', 'heard'].includes(p.is)) };
    }
    seenOnce.set(id, out);
    return out;
  }

  // Small words that descriptions have choose the order of what fits, not what fits; not where a question has nothing else.
  const little = [...new Set(typed.flatMap((t) => t?.little ?? []))].filter((w) => !pieces.some((p) => p.is === 'words' && p.value === w));
  // Where nothing fits all of it: which piece that is of. One that no clip has, or else one without which some would fit.
  function emptied() {
    const all = [...seenOnce.values()].filter((r) => r?.no);
    const list = usable.length === 1 ? usable[0].pieces.filter((p) => p.is !== 'most') : [];
    if (!all.length || list.length < 2) return {};
    // What was said once is one: the last evening is a day and an hour.
    const said = (p) => plain(p.said || p.value);
    const lack = all.map((r) => new Set(r.no.map(said)));
    const without = [...new Set(list.map(said))].map((x) => ({ said: x, clips: lack.filter((s) => s.size === 1 && s.has(x)).length, none: lack.every((s) => s.has(x)), thing: list.some((p) => said(p) === x && ABOUT.includes(p.is) && !p.not) }));
    // For the page, the sentence that is left without it, to ask that instead at one press.
    const again = (x) => { const ask = k.forPage && x.clips && ways.length === 1 && !own.length ? sentenceWithout(ways[0], x.said, known) : null; return ask ? { without_it: x.clips, ask } : {}; };
    const sounds = (x) => { const p = list.find((y) => said(y) === x.said && onlyHeard(y)); return p ? { only_heard: true, may_have_it: maySound(p) } : null; };
    const none = without.filter((x) => x.none).map((x) => ({ said: x.said, ...(sounds(x) ?? { no_clip_has_it: true }), ...again(x) }));
    // When it was and what is not used yet are let go before the thing itself: of a boat at night, a boat.
    const some = without.filter((x) => x.clips).sort((a, b) => a.thing - b.thing || b.clips - a.clips).map((x) => ({ said: x.said, without_it: x.clips, ...again(x) }));
    const out = none.length ? none : some;
    return out.length ? { emptied_by: out } : {};
  }

  // The most of one measure in the film: the first few, each at the seconds where it is so.
  function most(list) {
    if (!top) return list;
    const [kind, side] = mostOf(top.value);
    const of1 = (c, spans) => {
      const facts = k.factsOf(c);
      const at = kind === 'length' ? [[0, Number(c.asset.duration) || 0, Number(c.asset.duration) || null]]
        : kind === 'feel' ? livelyOf(facts, footage.spreads) : facts.filter((f) => f.kind === MEASURES[kind][0] && Number.isFinite(f.raw?.[MEASURES[kind][1]])).map((f) => [f.from_s, f.to_s, f.raw[MEASURES[kind][1]]]);
      const inside = at.flatMap(([a, b, v]) => intersectSpanLists(spans, [[a, b]]).filter(([x, y]) => y - x >= 0.5).map(([x, y]) => [x, y, v]));
      const [first] = [...inside].sort((a, b) => side * (b[2] - a[2]));
      if (!first || kind === 'length') return first ?? null;
      // It goes on for as long as it stays about as much.
      const sp = footage.spreads[kind];
      const share = (v) => (kind === 'feel' ? v : sp.at(v));
      const [a, b] = mergeSpans(inside.filter(([, , v]) => Math.abs(share(v) - share(first[2])) <= 0.1).map(([x, y]) => [x, y]), GAP_S).find(([x, y]) => x <= first[0] && y >= first[1]);
      return [a, b, first[2]];
    };
    const ranked = list.filter(({ c }) => kind !== 'length' || !isPhoto(c)).map((x) => ({ ...x, at: of1(x.c, x.r.spans) })).filter((x) => x.at && x.at[2] !== null).sort((a, b) => side * (b.at[2] - a.at[2])).slice(0, TOP);
    const unit = { sound: (v) => ` (${round2(v)} LUFS)`, length: (v) => ` (${round2(v)} s)` }[kind] ?? (() => '');
    return ranked.map(({ at, ...x }, i) => ({ ...x, spans: [[at[0], at[1]]], r: { ...x.r, spans: [[at[0], at[1]]], score: 2 - i / 10, why: [`the ${i ? `${nth(i + 1)} ` : ''}${top.value} here${unit(at[2])}`, ...x.r.why] } }));
  }

  const relative = { sound: ['sound', 'LUFS'] };
  const line = (p) => { const u = understood(p, known); const m = relative[p.is]; const cut = m && footage.spreads.sound.some ? footage.spreads.sound.value(p.value === 'quiet' ? 1 - MOST : MOST) : null; return cut === null ? u : `${u}, ${p.value === 'quiet' ? 'under' : 'over'} ${Math.round(cut)} ${m[1]}`; };
  const words = pieces.filter((p) => ['words', 'heard'].includes(p.is) && !p.not); const mishaps = words.filter(mishapIn); const done = words.filter(doneBy); const things = words.filter(isThing);
  const why = (map) => [...map].map(([p, because]) => ({ said: plain(p.is === 'said' ? p.value : p.said || p.value), because, ...(likes.get(p)?.size ? { pictures: likes.get(p).size } : {}) }));
  // What of each sentence says what happens, for the lines of those who looked (happenings/search.mjs): without who, where and
  // when, and without what is measured where nothing else is asked for.
  const saying = (() => { const from = own.filter((p) => p.is === 'words' && !p.not); return readings.map((r, i) => {
    const gone = new Set(r.filter((p) => GATES.includes(p.is) || ['type', 'shape', 'length', 'said', 'most'].includes(p.is) || p.not).flatMap((p) => wordsIn(p.said))); const took = new Set(r.filter((p) => !['words', 'heard'].includes(p.is)).flatMap((p) => wordsIn(p.said)));
    const left = (typedOf[i] ?? []).filter(({ w }) => !gone.has(w)); const said = [...left.map(({ w }) => w), ...from.map((p) => plain(p.value))]; if (!said.length || !(left.some(({ w }) => !took.has(w)) || r.some((p) => p.is === 'words' && !p.not))) return null;
    return { text: said.join(' '), as: Object.assign(Object.create(null), ...from.map((p) => p.as), ...left.map((x) => (x.as ? { [x.w]: x.as } : {}))) };
  }).filter(Boolean); })();
  // How far a clip may answer for its line, 0 to 1: nothing where it was filmed on another day, less where it is measured
  // not to be what was asked for beside it. named: whom its line names.
  const allows = (clip, named = []) => {
    const c = withRead(clip, k); return Math.max(0, ...readings.map((r) => r.reduce((left, p) => {
      if (!left || p.is === 'most' || useless.has(p) || (!p.not && ['words', 'heard'].includes(p.is))) return left;
      if (p.is === 'person' && !p.not && named.some((x) => String(x).toLowerCase().split(' ').includes(String(p.value).toLowerCase()) || String(x).toLowerCase() === String(p.value).toLowerCase())) return left;
      const f = look(p, c, ctx); if (f.is === 'yes') return left; if (p.is === 'people' || p.is === 'light') return left * (f.is === 'no' ? 0.92 : 0.97);
      return GATES.includes(p.is) || ['type', 'shape', 'length', 'said'].includes(p.is) || p.not ? 0 : left * (f.is === 'no' ? 0.5 : 0.8);
    }, 1)));
  };
  return {
    pieces, of, most, several, top, emptied, saying, allows, quick: pieces.some(isQuick), as: Object.assign(Object.create(null), ...pieces.map((p) => p.as)),
    asks: pieces.length > 0,
    empty: !usable.length,
    // What the answer says of how the question was read.
    told: {
      read_as: [...pieces.filter((p) => !['words', 'heard'].includes(p.is) && !useless.has(p) && !(p.is === 'speech' && p.value === true && pieces.some((x) => x.is === 'said'))).map(line), ...mishaps.map((p) => `${plain(p.said || p.value)}: ${MISHAPS[mishapIn(p)].read}`), ...(done.length ? [`${done.map((p) => plain(p.value)).join(', ')}: that somebody or something does it, by what is written of the clip`] : []), ...(things.length ? [`${things.map((p) => plain(p.value)).join(', ')}: the thing of that name, by what is seen and described`] : []), ...[[words.filter((p) => p.is === 'words' && !mishapIn(p) && !done.includes(p) && !things.includes(p)), 'by what is seen, heard and described'], [words.filter((p) => p.is === 'heard'), 'by what is heard']].filter(([l]) => l.length).map(([l, how]) => `${l.map((p) => plain(p.value)).join(', ')}, ${how}`), ...pieces.filter((p) => p.not && p.is === 'words').map((p) => `no ${plain(p.value)}`), ...(little.length ? [`${little.join(', ')}, for the order alone`] : [])],
      ...(fixed.length ? { typed: Object.fromEntries(fixed) } : {}),
      ...(nowhere.size ? { not_there: why(nowhere) } : {}),
      ...(useless.size || aside.size ? { could_not_use: [...why(useless), ...[...aside].map((said) => ({ said, because: 'nothing measures what a shot is good for, so that is for you to judge' }))] } : {}),
      ...(little.length ? { order_only: little } : {}),
      pieces: piecesTold(pieces),
    },
    // The words to show in what is given of a clip, by every name they were looked for under.
    own: words.concat(pieces.filter((p) => p.is === 'said')).flatMap((p) => wordsIn(plain(p.value)).map((w) => ({ stem: stem(w) }))),
    stems: words.concat(pieces.filter((p) => p.is === 'said')).flatMap((p) => p.value.split(/[/ ]/).flatMap((w) => waysOf(w).filter((x) => !x.perhaps).flatMap((x) => x.stems))).filter((x, i, all) => all.indexOf(x) === i).map((x) => ({ stem: x })),
    words: words.map((p) => ({ said: plain(p.said || p.value), clips: [...ctx.wordsOf(p).values()].filter((x) => x.sure.length).length })),
    common: () => [...footage.said].filter(([w]) => w.length > 2 && !/^(?:the|and|with|from|for|are|its|his|her|their|that|this|them|who|not)$/.test(w)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 30).map(([w]) => w),
  };
}
// Whether a clip was looked through at all, and whether it is described in words.
function withRead(c, k) {
  if (c.read !== undefined) return c;
  const described = k.descriptionsOf(c).some((x) => x.whole);
  return Object.assign(Object.create(c), { described, read: described || ['vision', 'vlm', 'sound', 'speech'].some((l) => c.analyzers[l]) });
}

// The same in a sentence.
const onlyHeardLine = (said) => `cut0 can only hear "${said}" and not see it in a picture, so a clip may show it all the same.`;
export const emptiedLine = (asked) => { const by = asked?.emptied_by ?? []; const none = by.filter((x) => x.no_clip_has_it).map((x) => `"${x.said}"`); const heard = by.filter((x) => x.only_heard).map((x) => `${onlyHeardLine(x.said)}${x.may_have_it.length ? ` It is perhaps heard in ${x.may_have_it.join(', ')}: look there first.` : ''}`); return none.length || heard.length ? [none.length ? `No clip has ${none.length > 1 ? `${none.slice(0, -1).join(', ')} or ${none.at(-1)}` : none[0]}.` : null, ...heard].filter(Boolean).join(' ') : by.map((x) => `Without "${x.said}" ${x.without_it} would fit.`).join(' '); };

// Where the words of a line are spoken: clip -> { share, spans, words, list }. All of them where a clip has them all, else the most of them.
function saidIn(footage, value) {
  const words = value.split(' ').filter(Boolean);
  const by = new Map();
  // Of small words alone the line itself is looked for, word after word.
  if (allSmall(value)) {
    const line = wordsIn(value);
    for (const e of footage.by.get(rootOf(line[0])) ?? []) if (e.kind === 'said' && ` ${wordsIn(e.fact.value?.text).join(' ')} `.includes(` ${line.join(' ')} `)) by.set(e.id, [...(by.get(e.id) ?? []), e]);
    return new Map([...by].map(([id, list]) => [id, { share: 1, spans: mergeSpans(list.map((e) => [e.from_s, e.to_s]), GAP_S), words, list: list.map((e) => ({ e, s: 1 })) }]));
  }
  words.forEach((w, i) => { for (const { e } of [...foundFor(footage, w, { only: 'said' }).values()].flatMap((x) => x.sure)) { const lines = by.get(e.id) ?? new Map(); const has = lines.get(e) ?? new Set(); has.add(i); lines.set(e, has); by.set(e.id, lines); } });
  const out = new Map();
  for (const [id, lines] of by) {
    const most = Math.max(...[...lines.values()].map((s) => s.size));
    if (most / words.length < 0.5) continue;
    const at = [...lines].filter(([, s]) => s.size === most);
    out.set(id, { share: most / words.length, spans: mergeSpans(at.map(([e]) => [e.from_s, e.to_s]), GAP_S), words: words.filter((_, i) => at[0][1].has(i)), list: at.map(([e]) => ({ e, s: most / words.length })) });
  }
  return out;
}
