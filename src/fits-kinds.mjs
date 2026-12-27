// The kinds of fit: what can be held between a place in a film and a stretch of a clip (fits.mjs). Each is measured and
// none is a taste: how much each one counts is another matter (fits-weights.mjs). A kind is made of one or more features,
// each a number from 0 to 1, or NaN where it is not known, which counts neither for nor against. What it says of a
// piece is said in plain words, only where it stands out.
//
// place: { long, a, b, others, part, used, before, song, need }
//   a, b    the shots beside it: { clip, c, in, out, look, all, like, t, talks }, or null at an end of the film; look is of
//           the second at the cut
//   others  the other shots of its part, part: { like, times }
//   need    { part, words, like }: the words said of its part, those of what is wanted there, and what these look like
//   elsewhere(c)  where the film shows that clip already: { last, next, away }, or null
//   turn    how early a clip comes among those not in the film, by how near the shots beside the place it was filmed, 1 to 0
//   used    Map of a clip to the seconds of it the film plays; before: what was seen in the film up to here
// piece: { c, in, out, first, last, all, pic }: its clip (fits-footage.mjs), its seconds, and what is seen in them
import { plainLabel } from './board/label-words.js';
import { cosine, looksIn, shared, wordsOf } from './fits-footage.mjs';

const known = Number.isFinite;
const clamp = (x) => Math.max(0, Math.min(1, x));
const mean = (...xs) => { const l = xs.filter(known); return l.length ? l.reduce((a, b) => a + b, 0) / l.length : NaN; };
const is = (x) => (x ? 1 : 0);

// ---------- time ----------

// From 1 at the same second to 0 a month apart, each ten times as far a step of the same size.
const SOON_S = 20;
const MONTH = Math.log(1 + (30 * 86400) / SOON_S);
const nearIn = (gap) => (known(gap) ? clamp(1 - Math.log(1 + Math.abs(gap) / SOON_S) / MONTH) : NaN);
// The same by the names of two files, where one of them does not say when it was filmed. MANY: so many files on is far away.
const MANY = 1000;
const inARow = (x, y) => (x && y && x.day === y.day && x.series !== null && x.series === y.series ? y.n - x.n : null);
function nearByName(x, y) {
  if (!x?.c || (x.c.at !== null && y.at !== null) || !x.c.named || !y.named) return NaN;
  const [a, b] = [x.c.named, y.named];
  if (a.second !== null && b.second !== null) return nearIn(b.second - a.second);
  if (a.day !== null && b.day !== null && a.day !== b.day) return nearIn((b.day - a.day) * 86400);
  const gap = inARow(a, b);
  return gap === null ? NaN : clamp(1 - Math.log(1 + Math.abs(gap)) / Math.log(MANY));
}
const orderByName = (p, w) => { const [a, b] = [p.a?.c ? inARow(p.a.c.named, w.c.named) : null, p.b?.c ? inARow(w.c.named, p.b.c.named) : null]; return a === null && b === null ? NaN : is((a ?? 0) >= 0 && (b ?? 0) >= 0); };
const when = (w) => (w.c.at === null ? NaN : w.c.at + w.in);
const span = (s) => {
  const [m, h, d] = [Math.round(s / 60), Math.round(s / 3600), Math.round(s / 86400)];
  const n = (x, one) => `${x} ${one}${x === 1 ? '' : 's'}`;
  return s < 45 ? 'less than a minute' : m < 90 ? n(Math.max(1, m), 'minute') : h < 36 ? n(h, 'hour') : n(d, 'day');
};
function timeSaid(p, w) {
  const t = when(w);
  const [a, b] = [p.a?.t ?? NaN, p.b?.t ?? NaN];
  if (!known(t) || (!known(a) && !known(b))) {
    const near = [[p.a, 'before'], [p.b, 'after']].map(([s, which]) => [s?.c && s.c !== w.c ? inARow(s.c.named, w.c.named) : null, which]).filter(([gap]) => gap && Math.abs(gap) <= 20).sort((x, y) => Math.abs(x[0]) - Math.abs(y[0]))[0];
    return near ? `filmed ${Math.abs(near[0]) === 1 ? 'one file' : `${Math.abs(near[0])} files`} ${near[0] > 0 ? 'after' : 'before'} the shot ${near[1]} it, by the numbers of the files` : null;
  }
  if (known(a) && known(b) && a <= b && t >= a && t <= b && b - a < 86400) return b - a < 3600 ? 'filmed between the two shots beside it' : `filmed between the two shots beside it, ${span(Math.min(t - a, b - t))} from the nearer one`;
  const [gap, which] = [[t - a, 'before'], [t - b, 'after']].filter(([g]) => known(g)).sort((x, y) => Math.abs(x[0]) - Math.abs(y[0]))[0] ?? [];
  if (!known(gap) || Math.abs(gap) > 86400) return null;
  return `filmed ${span(Math.abs(gap))} ${gap < 0 ? 'before' : 'after'} the shot ${which} it`;
}

// ---------- movement, eyes, size, light ----------

const STILL = 0.03;
// Whether the picture goes on moving as it did: 1 the same way and as fast, or both at rest; 0 the other way.
function runsOn(x, y) {
  if (!x || !y || !known(x.dx) || !known(y.dx)) return NaN;
  const [g, h] = [known(x.grow) ? x.grow / 2 : 0, known(y.grow) ? y.grow / 2 : 0];
  const [m, n] = [Math.hypot(x.dx, x.dy, g), Math.hypot(y.dx, y.dy, h)];
  if (m < STILL && n < STILL) return 0.75;
  return clamp((1 + (x.dx * y.dx + x.dy * y.dy + g * h) / (Math.max(m, STILL) * Math.max(n, STILL)) * (Math.min(m, n) + STILL) / (Math.max(m, n) + STILL)) / 2);
}
const WAY = (l) => (l.dx > 0.05 && Math.abs(l.dx) > Math.abs(l.dy) ? 'to the right' : l.dx < -0.05 && Math.abs(l.dx) > Math.abs(l.dy) ? 'to the left' : l.dy > 0.05 ? 'down' : l.dy < -0.05 ? 'up' : l.grow > 0.08 ? 'closer' : l.grow < -0.08 ? 'away' : null);
function movesSaid(p, w) {
  const a = p.a?.look; const b = p.b?.look;
  const say = (x, y, other) => { const [q, r] = [x && WAY(x), y && WAY(y)]; return q && q === r ? `goes on ${q} as the shot ${other} it` : null; };
  const on = say(a, w.first, 'before') ?? say(b, w.last, 'after');
  if (on) return on;
  const calm = (l) => l && known(l.dx) && Math.hypot(l.dx, l.dy) < STILL;
  return calm(a) && calm(w.first) ? 'the camera is as still as in the shot before it' : null;
}
const spot = (x, y) => (x && y && known(x.x) && known(y.x) ? clamp(1 - Math.hypot(x.x - y.x, x.y - y.y) / 0.8) : NaN);
// How large somebody is in the picture, in steps: 0 nobody or far away, 1 as a whole, 2 to the chest, 3 the face.
export const sizeOf = (l) => (!l || !known(l.face) ? NaN : l.face >= 0.25 ? 3 : l.face >= 0.14 ? 2 : l.face >= 0.08 || l.human >= 0.45 ? 1 : 0);
const step = (x, y) => { const d = Math.abs(sizeOf(x) - sizeOf(y)); return known(d) ? clamp(d / 2) : NaN; };
const SIZES = ['wide', 'a whole figure', 'somebody to the chest', 'a face close up'];
function sizeSaid(p, w) {
  const [s, a, b] = [sizeOf(w.all), sizeOf(p.a?.all), sizeOf(p.b?.all)];
  if (!known(s) || (!known(a) && !known(b))) return null;
  if (known(a) && known(b) && a === b && s !== a) return `${SIZES[s]}, between two shots that are ${a === 0 ? 'wide' : a === 3 ? 'close' : 'of one size'}`;
  if (known(a) && s !== a) return `${s > a ? 'closer' : 'wider'} than the shot before it (${SIZES[s]})`;
  return null;
}
const alike = (x, y, of, scale) => (x && y && known(x[of]) && known(y[of]) ? clamp(1 - Math.abs(x[of] - y[of]) / scale) : NaN);
function lightSaid(p, w) {
  const by = [[p.a?.look, w.first, 'before'], [p.b?.look, w.last, 'after']].filter(([x, y]) => x && y && known(x.luma) && known(y.luma));
  const same = by.filter(([x, y]) => Math.abs(x.luma - y.luma) < 18 && !(Math.abs(x.warm - y.warm) > 0.06)).map((x) => x[2]);
  return same.length === 2 ? 'as light and as warm as both shots beside it' : same.length ? `as light and as warm as the shot ${same[0]} it` : null;
}

// ---------- who and what ----------

const inIt = (c, a, b) => c.people.filter((p) => p.ranges.some(([x, y]) => x < b && y > a));
const whoIn = (s) => (s?.c ? inIt(s.c, s.in, s.out) : []);
const sameIn = (p, w) => inIt(w.c, w.in, w.out).find((x) => [p.a, p.b].some((s) => whoIn(s).some((y) => y.id === x.id)));
const crowd = (l) => (l && known(l.many) ? Math.min(3, l.many) : NaN);
// What is surely seen in a piece, and in no shot of the film up to there.
const SURELY = 0.6;
const ALWAYS = new Set(['outdoor', 'indoor', 'sky', 'blue sky', 'people', 'person', 'adult', 'structure', 'material', 'daytime', 'land', 'plant', 'liquid', 'machine', 'conveyance', 'wood processed', 'textile', 'clothing']);
export function thingsIn(c, a, b) {
  if (!c?.s) return new Map();
  const out = new Map();
  for (let i = 0; i < c.s.n; i++) if (c.s.t[i] >= a - 0.3 && c.s.t[i] <= b + 0.3) for (const [word, sure] of c.s.labels[i]) if (sure >= SURELY && !(out.get(word) >= sure)) out.set(word, sure);
  return out;
}
const firstSeen = (p, w) => { if (!p.before) return null; let best = null; for (const [word, sure] of (w.things ??= thingsIn(w.c, w.in, w.out))) { const said = plainLabel(word); if (!ALWAYS.has(said) && !p.before.has(word) && !(best?.sure >= sure)) best = { said, sure }; } return best; };

// ---------- the clip itself ----------

const usedBy = (p, w) => p.used.get(w.c.id) ?? null;
const steady = (l) => (l && known(l.dx) ? clamp(1 - Math.hypot(l.dx, l.dy) / 0.5) : NaN);
const runOn = (gap) => (gap < -0.05 ? 0 : 1 - clamp(gap / 10));
const cutsWord = (c, t) => c.talk.some(([a, b]) => t > a + 0.12 && t < b - 0.12);

// kind: { id, words: what it holds against what, features: { name: (place, piece, footage) => number }, say, seconds }
// seconds: the features that also tell one stretch of a clip from another, by their names; the ones under `only` tell that alone.
// ties: without it a piece does not fit at all, however good it is: it is of what stands beside the place, and not there already.
// open: those that nobody can say the direction of beforehand (whether somebody is in the picture, whether it is quiet): they
// count only once films of the person show it.
export const KINDS = Object.freeze([
  { id: 'time', ties: true, words: 'filmed near the shots around it, in their order',
    features: {
      before: (p, w) => nearIn(when(w) - (p.a?.t ?? NaN)),
      after: (p, w) => nearIn((p.b?.t ?? NaN) - when(w)),
      part: (p, w) => { const t = when(w); if (!known(t) || !p.part.times.length) return NaN; let g = Infinity; for (const x of p.part.times) g = Math.min(g, Math.abs(x - t)); return nearIn(g); },
      // How many clips the film does not play lie nearer in time than this one: a stop of an hour with ten clips and one with a hundred are each their own.
      next: (p, w) => (p.turn ? p.turn(w.c) : NaN),
      // Where one of the two does not say when: by the names of their files.
      named: (p, w) => mean(nearByName(p.a, w.c), nearByName(p.b, w.c)),
      order: (p, w) => { const t = when(w); const [a, b] = [p.a?.t ?? NaN, p.b?.t ?? NaN]; if (!known(t) || (!known(a) && !known(b))) return orderByName(p, w); if (known(a) && known(b)) return a <= b ? is(t >= a && t <= b) : is(t <= a && t >= b); return known(a) ? is(t >= a) : is(t <= b); },
    }, say: timeSaid },
  { id: 'place', ties: true, words: 'filmed at the same place',
    features: { beside: (p, w) => (w.c.place && (p.a?.c?.place || p.b?.c?.place) ? mean(p.a?.c?.place ? is(p.a.c.place === w.c.place) : NaN, p.b?.c?.place ? is(p.b.c.place === w.c.place) : NaN) : NaN) },
    say: (p, w) => (p.a?.c?.place === w.c.place && p.b?.c?.place === w.c.place ? 'at the same place as both shots beside it' : null) },
  { id: 'looks', ties: true, words: 'its pictures look like those around it',
    features: {
      before: (p, w, f) => f.alike(w.pic, p.a?.like), after: (p, w, f) => f.alike(w.pic, p.b?.like), part: (p, w, f) => f.alike(w.pic, p.part.like),
      told: (p, w, f) => mean(p.a?.c ? cosine(f.idf, p.a.c.told, w.c.told) : NaN, p.b?.c ? cosine(f.idf, p.b.c.told, w.c.told) : NaN),
    },
    say: (p, w, f) => { const x = f.alike(w.pic, p.part.like); return x > 0.5 ? 'looks as the rest of this part does' : Math.max(f.alike(w.pic, p.a?.like) || 0, f.alike(w.pic, p.b?.like) || 0) > 0.5 ? 'looks as the shots beside it do' : null; } },
  { id: 'new', ties: true, words: 'not in the film yet, and not nearly the same as what is',
    features: {
      unused: (p, w) => is(!usedBy(p, w)),
      apart: (p, w) => { const u = usedBy(p, w); return u ? 1 - clamp(shared(u, w.in, w.out) / (w.out - w.in)) : 1; },
      beside: (p, w) => is(p.a?.clip !== w.c.id && p.b?.clip !== w.c.id),
      // A clip that comes back: how few shots after or before it was seen, not counting the shots beside.
      back: (p, w) => { const x = p.elsewhere?.(w.c); return x && x.away > 1 ? 1 / (x.away - 1) : 0; },
      other: (p, w, f) => { const x = p.nearest?.(w.c.i); return known(x) ? clamp((1 - x) / (1 - Math.min(0.8, f.usual) || 1)) : NaN; },
      first: (p, w) => (p.before && w.c.s ? is(firstSeen(p, w)) : NaN),
    },
    open: ['back'], seconds: ['apart'],
    say: (p, w) => { const x = firstSeen(p, w); const u = usedBy(p, w); return u ? null : x ? `not in the film yet; the first time ${/^[aeiou]/.test(x.said) ? 'an' : 'a'} ${x.said} is seen`.replace(/\ban? (\S+s|water|snow|grass|sand|food|ice|rain|fire) is seen/, (_, s) => `${s} ${s.endsWith('s') && !/ss$|grass$/.test(s) ? 'are' : 'is'} seen`) : 'not in the film yet'; } },
  { id: 'movement', words: 'movement that runs on over the cut',
    features: { before: (p, w) => runsOn(p.a?.look, w.first), after: (p, w) => runsOn(w.last, p.b?.look), wild: (p, w) => { const [x, a, b] = [w.level, p.a?.level, p.b?.level]; const m = mean(a, b); return known(x) && known(m) ? 1 - Math.abs(x - m) : NaN; } },
    seconds: ['before', 'after', 'wild'], say: movesSaid },
  { id: 'eyes', words: 'one looks at the same spot of the picture over the cut',
    features: { before: (p, w) => spot(p.a?.look, w.first), after: (p, w) => spot(w.last, p.b?.look) },
    seconds: ['before', 'after'], say: (p, w) => (spot(p.a?.look, w.first) > 0.85 && p.a.look.face > 0 && w.first.face > 0 ? 'a face where the face of the shot before it was' : spot(p.a?.look, w.first) > 0.85 ? 'one looks at the same spot as at the end of the shot before it' : null) },
  { id: 'size', words: 'another size of shot than beside it',
    features: { before: (p, w) => step(p.a?.all, w.all), after: (p, w) => step(w.all, p.b?.all) }, seconds: ['before', 'after'], say: sizeSaid },
  { id: 'light', ties: true, words: 'light and colour as beside it',
    features: {
      light: (p, w) => mean(alike(p.a?.look, w.first, 'luma', 120), alike(p.b?.look, w.last, 'luma', 120)), warm: (p, w) => mean(alike(p.a?.look, w.first, 'warm', 0.4), alike(p.b?.look, w.last, 'warm', 0.4)),
      colour: (p, w) => mean(alike(p.a?.look, w.first, 'sat', 0.5), alike(p.b?.look, w.last, 'sat', 0.5)),
    }, seconds: ['light'], say: lightSaid },
  { id: 'who', ties: true, words: 'the same people, or as many',
    features: { same: (p, w) => (w.c.people.length || whoIn(p.a).length || whoIn(p.b).length ? is(sameIn(p, w)) : NaN), some: (p, w) => { const x = crowd(w.all); return known(x) ? is(x > 0) : NaN; }, many: (p, w) => { const [x, a, b] = [crowd(w.all), crowd(p.a?.all), crowd(p.b?.all)]; const m = mean(a, b); return known(x) && known(m) ? 1 - Math.abs(x - m) / 3 : NaN; } },
    open: ['some'], seconds: ['same', 'some'], say: (p, w) => { const x = sameIn(p, w); return x ? `${x.name ?? 'the same person'} is in it, as beside it` : null; } },
  { id: 'sound', words: 'what is heard in it',
    features: {
      quiet: (p, w) => (w.c.heard ? 1 - clamp(shared(w.c.talk, w.in, w.out) / (w.out - w.in)) : NaN),
      laughs: (p, w) => (w.c.heard ? is(shared(w.c.laughs, w.in, w.out) > 0.3) : NaN),
      loud: (p, w) => { const [x, m] = [w.loudness, mean(p.a?.loudness, p.b?.loudness)]; return known(x) && known(m) ? 1 - Math.abs(x - m) : NaN; },
    }, open: ['quiet', 'laughs'], seconds: ['quiet', 'laughs'],
    say: (p, w) => (!w.c.heard ? null : shared(w.c.laughs, w.in, w.out) > 0.3 ? 'somebody laughs or cheers in it' : w.c.talk.length && !shared(w.c.talk, w.in, w.out) ? 'nobody speaks in these seconds' : null) },
  { id: 'song', words: 'as lively as the song is at that second',
    features: { lively: (p, w) => (p.song && known(p.song.level) && known(w.level) ? 1 - Math.abs(w.level - p.song.level) : NaN) },
    seconds: ['lively'], say: (p, w) => (p.song && Math.abs(w.level - p.song.level) < 0.15 ? (p.song.level > 0.66 ? 'as lively as the song is there' : p.song.level < 0.34 ? 'as calm as the song is there' : null) : null) },
  { id: 'strong', words: 'what happens in it, and how well it is filmed',
    features: {
      moment: (p, w) => w.strong, picture: (p, w, f) => f.levels.aes(w.all?.aes), steady: (p, w) => steady(w.all), sharp: (p, w, f) => f.levels.sharp(w.all?.sharp), shown: (p, w) => (known(w.all?.plain) ? 1 - w.all.plain : NaN),
    }, seconds: ['moment', 'picture', 'steady', 'sharp'],
    say: (p, w, f) => (w.strong > 0.85 ? 'one of the strongest moments of this footage' : f.levels.aes(w.all?.aes) > 0.85 ? 'one of the best pictures of this footage' : null) },
  { id: 'story', ties: true, words: 'what the part, and whoever asks, says is needed there',
    features: {
      part: (p, w, f) => (p.need?.part ? cosine(f.idf, p.need.part, toldBy(w.c)) : NaN), asked: (p, w, f) => (p.need?.words ? cosine(f.idf, p.need.words, toldBy(w.c)) : NaN),
      picture: (p, w, f) => (p.need?.like ? f.alike(w.pic, p.need.like) : NaN),
    },
    say: (p, w) => {
      const what = p.need?.words ? 'asked for there' : 'said of this part';
      const has = [...(p.need?.words ?? p.need?.part ?? [])].filter((x) => toldBy(w.c).has(x)); const here = seenIn(w.c, w.in, w.out);
      const [seen, told] = [has.filter((x) => here.has(x)), has.filter((x) => !here.has(x) && w.c.told.has(x))].map((l) => l.slice(0, 4).join(', '));
      return [seen && `shows what is ${what}: ${seen}`, told && `its description has what is ${what}: ${told}`].filter(Boolean).join('; ') || null;
    } },
  { id: 'camera', words: 'filmed with the same camera as beside it',
    features: { beside: (p, w) => (w.c.cam && (p.a?.c?.cam || p.b?.c?.cam) ? mean(p.a?.c?.cam ? is(p.a.c.cam === w.c.cam) : NaN, p.b?.c?.cam ? is(p.b.c.cam === w.c.cam) : NaN) : NaN) }, say: () => null },
  { id: 'room', words: 'how much longer the clip is than the place, and whether it is a photo', open: ['long', 'photo'],
    features: { long: (p, w) => (w.c.still ? NaN : clamp(Math.log2(Math.max(1, w.c.long / (w.out - w.in))) / 6)), photo: (p, w) => is(w.c.still) }, say: () => null },
  // These tell only one stretch of a clip from another.
  { id: 'edges', words: 'where in the clip it begins and ends', open: ['start', 'middle', 'on'], only: {
    // In a clip the film shows elsewhere: how soon after the seconds that were seen last, or before those that come next, 0 where it goes back.
    on: (p, w) => { const x = p.elsewhere?.(w.c); return x ? mean(x.last ? runOn(w.in - x.last.out) : NaN, x.next ? runOn(x.next.in - w.out) : NaN) : NaN; },
    word: (p, w) => (w.c.heard ? 1 - (is(cutsWord(w.c, w.in)) + is(cutsWord(w.c, w.out))) / 2 : NaN),
    start: (p, w) => (w.c.long > w.out - w.in + 0.5 ? 1 - clamp(w.in / (w.c.long - (w.out - w.in))) : NaN),
    middle: (p, w) => (w.c.long > w.out - w.in + 0.5 ? 1 - Math.abs(2 * clamp(w.in / (w.c.long - (w.out - w.in))) - 1) : NaN),
    peak: (p, w) => { const best = w.c.strong.reduce((x, m) => (!x || m[2] > x[2] ? m : x), null); return best ? is(best[3] >= w.in && best[3] <= w.out) : NaN; },
    edge: (p, w) => clamp(Math.min(w.in, w.c.long - w.out) / 1),
  }, features: {}, say: (p, w) => (w.c.talk.length && !cutsWord(w.c, w.in) && !cutsWord(w.c, w.out) && shared(w.c.talk, w.in, w.out) > 0.5 ? 'no word is cut off at its ends' : null) },
]);

// The words of what is surely seen at each look at a clip, as the words of a question are read, and of all of them with its description.
const LOOKS = 0.5;
const wordsOfLabel = new Map();
const labelWords = (label) => { if (!wordsOfLabel.has(label)) wordsOfLabel.set(label, plainLabel(label).toLowerCase().split(' ').map((x) => [...wordsOf(x)][0] ?? x)); return wordsOfLabel.get(label); };
const seenAt = (c) => (c.seenAt ??= c.s ? c.s.labels.map((l) => new Set(l.filter(([, sure]) => sure >= LOOKS).flatMap(([word]) => labelWords(word)))) : []);
const toldBy = (c) => (c.toldAll ??= new Set([...c.told, ...seenAt(c).flatMap((l) => [...l])]));
export function seenIn(c, a, b) { if (!c.s) return new Set(); const [i, j] = looksIn(c.s, a, b); return new Set(seenAt(c).slice(i, j).flatMap((l) => [...l])); }
// The moments of a clip at which most of these words are seen, one for each run of them: [{ from, to, words }]; none where no word is seen.
export function momentsOf(c, words) {
  const at = seenAt(c).map((l) => [...words].filter((x) => l.has(x))); const most = Math.max(0, ...at.map((l) => l.length)); const out = [];
  if (most) at.forEach((l, i) => { if (l.length < most) return; if (i && at[i - 1].length === most) out.at(-1).to = c.s.t[i]; else out.push({ from: c.s.t[i], to: c.s.t[i], words: l }); });
  return out;
}

// The features in one row, for whoever weighs them: { kind, name, of, open }.
const row = (k, names, from) => names.map((name) => ({ kind: k.id, name, of: from[name], open: !!k.open?.includes(name) }));
export const FEATURES = Object.freeze(KINDS.flatMap((k) => row(k, Object.keys(k.features), k.features)));
export const SECONDS = Object.freeze(KINDS.flatMap((k) => [...row(k, k.seconds ?? [], k.features), ...row(k, Object.keys(k.only ?? {}), k.only)]));
