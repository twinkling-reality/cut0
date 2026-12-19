// What a shot is found by: the words it is described with, and how many people were counted in it. The words
// are those a model wrote on watching the clip and the labels an agent or the person gave; the people are
// counted in single pictures of it, one a second. A clip nobody described, or whose pictures nobody counted
// people in, is said to be that, never to hold nothing.
import { round6 } from '../records.mjs';
import { vlmSearchText } from '../vlm.mjs';
import { mergeSpans } from './common.mjs';

const SMALL = new Set('a an the of with in on at and or is are was were be been being to by for from into onto over under near it its this that these those there their his her they he she as while where which who some any there no not very i me my we us our you your can could will would should have has had do does did just like so but what when how if than then too also really something up out off'.split(' '));
// Words of a question that ask for nobody: they count people, so no description is looked through for them.
const NOBODY = /\b(?:no ?(?:body|one)|(?:no|without|zero)(?: any)? (?:people|persons?|humans?)|unpeopled|deserted|uninhabited)(?: in(?: it| them)?)?\b/gi;

// A word without its ending, so that wave finds waves and walk finds walking.
function stem(w) {
  let x = w;
  if (x.length > 4 && x.endsWith('ies')) x = `${x.slice(0, -3)}y`;
  else if (x.length > 5 && x.endsWith('ing')) x = x.slice(0, -3);
  else if (x.length > 4 && x.endsWith('ed')) x = x.slice(0, -2);
  else if (x.length > 4 && /(?:ss|sh|ch|x|z)es$/.test(x)) x = x.slice(0, -2);
  else if (x.length > 3 && x.endsWith('s') && !x.endsWith('ss')) x = x.slice(0, -1);
  if (x.length > 3 && /([bdfgklmnprt])\1$/.test(x) && x !== w) x = x.slice(0, -1);
  return x.length > 3 && x.endsWith('e') ? x.slice(0, -1) : x;
}
const wordsIn = (text) => String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// What is asked for: each word once, { said, stem }, and whether it asks for nobody.
export function askedWords(q) {
  const asked = new Map();
  const without = String(q ?? '').replace(NOBODY, ' ');
  for (const w of wordsIn(without)) if (!SMALL.has(w) && !asked.has(stem(w))) asked.set(stem(w), { said: w, stem: stem(w) });
  return { words: [...asked.values()], nobody: without !== String(q ?? '') };
}

// Whether a word as it stands in a text is one that was asked for: an { stem } of askedWords, or a piece of
// a word as the other searches look for it.
export const isAsked = (w, a) => (a.stem ? wordsIn(w).some((x) => stem(x) === a.stem) : String(w).toLowerCase().includes(a));

// A description names a person it does not say is absent.
const PERSON = /\b(?:people|persons?|man|men|woman|women|child|children|kids?|boys?|girls?|adults?|crowds?|couple|family|group of|hikers?|walkers?|surfers?|swimmers?|runners?|riders?|cyclists?|drivers?|tourists?|travell?ers?|pedestrians?|figures?|silhouettes?|someone|somebody|faces?|hands?|selfie|he|she|they)\b/i;
const ABSENT = /\b(?:no|without|zero|not any|free of|empty of|devoid of|absence of)(?: \w+){0,2}? (?:people|persons?|humans?|men|women|crowds?|figures?|one|faces?)(?: (?:or|and|nor) (?:\w+ )?(?:people|persons?|humans?|figures?|crowds?|faces?|animals?|vehicles?))*\b|\bnobody\b/gi;
export const namesPeople = (text) => PERSON.test(String(text ?? '').replace(ABSENT, ' '));

const DESCRIBES = new Set(['shot_description', 'description', 'action']);
// One clip's descriptions as { from_s, to_s, text, stems, whole, fact }. whole: it says what the shot shows, not
// one thing in it alone. Kept beside the fact it is of, which stays the same while the film does.
// all: what was recognised, heard and said in it too, each as it stands.
const kept = new WeakMap();
const MEASURED = { vision_label: (f) => f.label, sound_event: (f) => f.label, speech: (f) => f.value?.text };
export function describedIn(facts, backend = null, { all = false } = {}) {
  const out = [];
  for (const f of facts) {
    const model = f.kind === 'vlm_shot';
    // A measured fact's label is a measure's word, not a description.
    const measured = !model && f.source === 'measured';
    if (measured && !(all && MEASURED[f.kind])) continue;
    if (model && backend && f.raw?.backend !== backend) continue;
    let d = kept.get(f);
    if (!d) {
      const text = model ? vlmSearchText(f.raw) : measured ? String(MEASURED[f.kind](f) ?? '').replace(/_/g, ' ') : [f.kind, f.label, f.note].filter(Boolean).join(' ').replace(/_/g, ' ');
      d = { from_s: f.from_s, to_s: f.to_s, text, stems: new Map(wordsIn(text).filter((w) => !SMALL.has(w)).map((w) => [stem(w), w])), whole: model || (!measured && DESCRIBES.has(f.kind)), fact: f };
      kept.set(f, d);
    }
    out.push(d);
  }
  return out;
}

// Which shots are described with the words asked for, over a whole film. clips: [[id, described]], as
// describedIn gives them. Few shots are described with a word that says much, so that word weighs more.
// ways: the stems of each way it was said, when it was said in several. Each way counts as much as any other,
// by how much of it a shot has, and a shot that has much of one fits closely: those stand first. Much is two
// fifths by what the words say: one rare word of two, where the other is nowhere in the film, and not a
// common one.
const MUCH = 0.4;
export function findWords(words, clips, ways = null) {
  const withWord = words.map(() => 0);
  const said = new Map();
  let shots = 0;
  const hits = new Map();
  for (const [id, described] of clips) {
    for (const d of described) {
      shots += 1;
      for (const [s, w] of d.stems) { const e = said.get(s) ?? { word: w, n: 0 }; e.n += 1; said.set(s, e); }
      const has = words.map((w) => d.stems.has(w.stem));
      has.forEach((h, i) => { if (h) withWord[i] += 1; });
      if (has.some(Boolean)) { const list = hits.get(id) ?? []; list.push({ ...d, has }); hits.set(id, list); }
    }
  }
  const weight = withWord.map((n) => Math.log(1 + shots / Math.max(1, n)));
  const at = new Map(words.map((w, i) => [w.stem, i]));
  const sum = (stems, has) => stems.reduce((n, s) => n + (!has || has[at.get(s)] ? weight[at.get(s)] : 0), 0);
  const shares = (h) => ways.map((stems) => sum(stems, h.has) / sum(stems));
  const close = (h) => !!ways && shares(h).some((x) => x >= MUCH);
  // Of each clip the shots that fit best: a clip of one shot about a beach and one about a car is found at the beach.
  const best = new Map();
  for (const [id, list] of hits) {
    const score = ways ? (h) => shares(h).reduce((n, x) => n + x, 0) + (close(h) ? ways.length : 0) : (h) => h.has.reduce((n, x, i) => n + (x ? weight[i] : 0), 0);
    const top = Math.max(...list.map(score));
    best.set(id, { score: round6(top), all: list.some((h) => h.has.every(Boolean)), close: list.some(close), shots: list.filter((h) => score(h) >= top - 1e-9).map((h) => ({ from_s: h.from_s, to_s: h.to_s, fact: h.fact, words: words.filter((_, i) => h.has[i]).map((w) => w.said) })) });
  }
  const common = () => [...said.values()].filter((x) => x.word.length > 2).sort((a, b) => b.n - a.n || a.word.localeCompare(b.word)).slice(0, 30).map((x) => x.word);
  return { best, shots_with: Object.fromEntries(words.map((w, i) => [w.said, withWord[i]])), common };
}

// ---------- how many people ----------

export const PEOPLE_COUNTS = Object.freeze(['none', 'one', 'two', 'more']);
const countOf = (n) => PEOPLE_COUNTS[Math.min(3, n)];

// The stretches of a clip by how many people its pictures hold: { looked, none, one, two, more, faces, at(a, b) }.
// Nobody is said only of what lies between two pictures without anyone, next to each other: somebody may walk
// in right after one. frames: what was counted, faceFrames: faces found by the person's own face search.
export function countedPeople(frames, faceFrames, duration) {
  const seen = new Map();
  for (const f of frames ?? []) if (Number.isFinite(f?.t) && Number.isFinite(f.people)) seen.set(f.t, { t: f.t, n: Math.max(f.people, Number(f.faces) || 0), faces: Number(f.faces) || 0 });
  for (const f of faceFrames ?? []) {
    const n = Array.isArray(f?.faces) ? f.faces.length : 0;
    const at = n && [...seen.keys()].find((t) => Math.abs(t - f.t) < 0.5);
    if (at !== undefined && n) { const x = seen.get(at); x.n = Math.max(x.n, n); x.faces = Math.max(x.faces, n); }
  }
  const list = [...seen.values()].sort((a, b) => a.t - b.t);
  if (!list.length) return { looked: false };
  const gaps = list.slice(1).map((f, i) => f.t - list[i].t).sort((a, b) => a - b);
  const step = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 1;
  const end = duration > 0 ? duration : 1;
  const spans = { none: [], one: [], two: [], more: [], faces: [] };
  const near = step * 1.5 + 1e-6;
  list.forEach((f, i) => {
    const next = list[i + 1];
    const to = Math.min(end, f.t + step);
    if (f.faces) spans.faces.push([f.t, to]);
    if (f.n) { spans[countOf(f.n)].push([f.t, to]); return; }
    if (!i && f.t <= near) spans.none.push([0, f.t]);
    if (next && !next.n && next.t - f.t <= near) spans.none.push([f.t, next.t]);
    if (!next && end - f.t <= near) spans.none.push([f.t, end]);
  });
  const out = Object.fromEntries(Object.entries(spans).map(([k, v]) => [k, mergeSpans(v)]));
  // The most people, and the most faces, in any one picture of a stretch.
  const most = (a, b, key) => list.reduce((n, f) => (f.t < b - 1e-6 && f.t + step > a + 1e-6 ? Math.max(n, f[key]) : n), 0);
  return { looked: true, ...out, at: (a, b) => ({ people: most(a, b, 'n'), faces: most(a, b, 'faces') }) };
}
