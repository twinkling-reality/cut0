// What a shot is found by (asked.mjs): the words it is described with, and how many people were counted in it. The words
// are those a model wrote on watching the clip and the labels an agent or the person gave; the people are
// counted in single pictures of it, one a second. A clip nobody described, or whose pictures nobody counted
// people in, is said to be that, never to hold nothing.
import { vlmSearchText } from '../vlm.mjs';
import { labelWays, mergeSpans, stem, wordsIn } from './common.mjs';

// Whether a word as it stands in a text is one that was asked for: a { stem } of the question, or a piece of
// a word as the other searches look for it.
export const isAsked = (w, a) => (a.stem ? wordsIn(w).some((x) => stem(x) === a.stem) : String(w).toLowerCase().includes(a));

// A description names a person it does not say is absent.
const PERSON = /\b(?:people|persons?|man|men|woman|women|child|children|kids?|boys?|girls?|adults?|crowds?|couple|family|group of|hikers?|walkers?|surfers?|swimmers?|runners?|riders?|cyclists?|drivers?|tourists?|travell?ers?|pedestrians?|figures?|silhouettes?|someone|somebody|faces?|hands?|selfie|he|she|they)\b/i;
const ABSENT = /\b(?:no|without|zero|not any|free of|empty of|devoid of|absence of)(?: \w+){0,2}? (?:people|persons?|humans?|men|women|crowds?|figures?|one|faces?)(?: (?:or|and|nor) (?:\w+ )?(?:people|persons?|humans?|figures?|crowds?|faces?|animals?|vehicles?))*\b|\bnobody\b/gi;
export const namesPeople = (text) => PERSON.test(String(text ?? '').replace(ABSENT, ' '));

const DESCRIBES = new Set(['shot_description', 'description', 'action']);
// One clip's descriptions as { from_s, to_s, text, whole, fact }. whole: it says what the shot shows, not
// one thing in it alone. Kept beside the fact it is of, which stays the same while the film does.
// all: what was recognised, heard and said in it too, each as it stands.
const kept = new WeakMap();
const MEASURED = { vision_label: (f) => labelWays(f).join(' '), sound_event: (f) => labelWays(f).join(' '), speech: (f) => f.value?.text };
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
      d = { from_s: f.from_s, to_s: f.to_s, text, whole: model || (!measured && DESCRIBES.has(f.kind)), fact: f };
      kept.set(f, d);
    }
    out.push(d);
  }
  return out;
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
  return { looked: true, ...out, at: atOf({ list, step }) };
}
// The most people, and the most faces, in any one picture of a stretch.
function atOf(of) {
  const most = (a, b, key) => of.list.reduce((n, f) => (f.t < b - 1e-6 && f.t + of.step > a + 1e-6 ? Math.max(n, f[key]) : n), 0);
  return Object.assign((a, b) => ({ people: most(a, b, 'n'), faces: most(a, b, 'faces') }), { of });
}
// The same in plain fields, as it is kept over a stop, and back.
export const countedPlain = (c) => (c?.at ? { ...c, at: c.at.of } : c);
export const countedAgain = (c) => (c?.at ? { ...c, at: atOf(c.at) } : c);
