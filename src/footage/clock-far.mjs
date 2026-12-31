// A camera whose clock is off by any amount: it stood in another year for months, was set again on the way, or runs a few
// seconds a day too slow. clocks.mjs holds clocks against each other that are within a day; this finds the others, and it is
// slow, so it is done in the background (clock-worker.mjs) and what it found is kept (clock-said.mjs).
//
// Which moments two cameras both recorded is not known, so it begins with candidates: the same longer line heard in two clips,
// and where there are too few of those the clips whose loudness is most alike of all. Words alone settle nothing, as people say
// the same thing twice: each candidate is held against the loudness of both clips, in several slices of the clip apart, and
// counts only where they lie at the same place. What was said is compared here and goes nowhere.
//
// Then a line is laid through the pairs: how far the clock is off, and how much that grows in a day. A pair that lies off it is
// no pair, however well it fits. Where there are only a handful, one sure pair says where to look for the others (anchored). Where the clock was set again there is a line for each setting, and one pair never makes one.
// A camera nothing agrees on stays as it is: a wrong correction is worse than none. What one strong pair alone says is a question for
// the person and moves nothing, as the same song on two evenings fits as well.
import { envelopeUnit } from './derived-audio.mjs';
import { ALONE, FAR_S, alikeAnywhere, alikeNear, clocksOf, comparisons, differenceOf, heardTheSame, isClear, meet } from './clocks.mjs';

export const DAY_S = 86400;
// No clock of a camera runs further off in a day than this.
const PER_DAY_S = 20;
// How far a pair may lie off the line: cameras write whole seconds, and a clock runs a little unevenly.
const OFF_S = 12;
// A line of drift needs pairs this far apart: three of them, or two that are further.
const APART_D = 3; const FAR_APART_D = 14;
// A camera that is right as far as its days go is moved only for a drift that comes to this much.
const DRIFT_S = 30;
const MOST_COMPARED = 3e6; const MOST_CANDIDATES = 6000; const MOST_PAIRS = 240; const ROUNDS = 4;
const SLICE_S = 5; const SLICES = 6;

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const endOf = (c) => c.start + c.env.len * c.env.step;

// ---------- two clips ----------

// Whether two clips recorded the same moment where the first is moved by about add: { a, b, add, z, slices } or null. The whole
// of what they share has to fit, and most of its slices, each by itself, at the very same place: one bang fits anywhere.
export function pairAt(a, b, add, within = 2.5) {
  const m = meet({ start: a.start + add, env: a.env }, b, { within }); if (!heardTheSame(m)) return null;
  const [x, y] = [envelopeUnit(a.env), envelopeUnit(b.env)]; const { step } = a.env; const at = add + m.add; const k = Math.round((a.start + at - b.start) / step);
  const [lo, hi] = [Math.max(0, -k), Math.min(x.length, y.length - k)]; const many = Math.min(SLICES, Math.floor(((hi - lo) * step) / SLICE_S)); if (many < 2) return null;
  const reach = Math.round(5 / step); let same = 0;
  for (let s = 0; s < many; s += 1) {
    const [from, to] = [lo + Math.round(((hi - lo) * s) / many), lo + Math.round(((hi - lo) * (s + 1)) / many)]; let best = 0; let where = null;
    for (let d = -reach; d <= reach; d += 1) {
      let r = 0; let xx = 0; let yy = 0; let n = 0; for (let i = Math.max(from, -k - d); i < to && i + k + d < y.length; i += 1) { const [u, v] = [x[i], y[i + k + d]]; r += u * v; xx += u * u; yy += v * v; n += 1; }
      if (n * step < SLICE_S / 2 || !(xx > 0 && yy > 0)) continue; r /= Math.sqrt(xx * yy); if (r > best) { best = r; where = d; }
    }
    if (where !== null && Math.abs(where * step) <= 0.15) same += 1;
  }
  return same >= Math.max(2, many * 0.6) ? { a, b, add: at, z: m.z, slices: same, a_s: lo * step, b_s: (lo + k) * step } : null;
}
// Every pair of clips that lies side by side where the clips of a camera are moved by at(clip).
function pairsNear(mine, others, at, within = 2.5, fit = pairAt) {
  const out = []; const beside = []; const longest = Math.max(0, ...others.map((b) => endOf(b) - b.start));
  for (const a of mine) {
    const add = at(a); const [from, to] = [a.start + add, endOf(a) + add]; let i = 0;
    for (let hi = others.length; i < hi;) { const mid = (i + hi) >> 1; if (others[mid].start < from - longest) i = mid + 1; else hi = mid; }
    for (; i < others.length && others[i].start < to; i += 1) { const b = others[i]; if (Math.min(to, endOf(b)) - Math.max(from, b.start) < SLICE_S * 2) continue; beside.push({ a }); const p = fit(a, b, add, within); if (p) out.push(p); }
  }
  return { pairs: out, of: beside.length, beside };
}

// ---------- the same line in two clips ----------

const RUN = 4; const LONG_LINE = 6; const COMMON = 4;
// { a, b, add, words }, the most words first. A line that many clips have is a saying and tells nothing. Heard by two microphones
// a line is seldom written the same to its end, so runs of four words are looked for and added up where they lie at one place.
export function sameLines(mine, others) {
  const runsOf = (c) => c.said.slice(0, Math.max(0, c.said.length - RUN + 1)).map((_, i) => [i, c.said.slice(i, i + RUN).map((w) => w[1]).join(' ')]);
  const index = (clips) => { const by = new Map(); for (const c of clips) for (const [i, run] of runsOf(c)) { if (!by.has(run)) by.set(run, []); by.get(run).push([c, i]); } return by; };
  const usual = (list) => new Set(list.map(([c]) => c)).size > COMMON; const theirs = index(others); const ours = index(mine); const df = new Map(); const all = [...mine, ...others];
  for (const c of all) for (const w of new Set(c.said.map((x) => x[1]))) df.set(w, (df.get(w) ?? 0) + 1);
  const rare = Math.max(3, Math.ceil(all.filter((c) => c.said.length).length * 0.01)); const met = new Map();
  for (const [run, list] of ours) {
    const there = theirs.get(run); if (!there || usual(list) || usual(there)) continue;
    for (const [a, i] of list) for (const [b, j] of there) { const key = `${a.asset} ${b.asset}`; if (!met.has(key)) met.set(key, { a, b, hits: [] }); met.get(key).hits.push([b.start + b.said[j][0] - a.start - a.said[i][0], i]); }
  }
  const out = [];
  for (const { a, b, hits } of met.values()) {
    hits.sort((p, q) => p[0] - q[0]);
    for (let i = 0; i < hits.length;) {
      let j = i; while (j < hits.length && hits[j][0] - hits[i][0] <= 1.5) j += 1;
      const own = new Set(hits.slice(i, j).flatMap(([, k]) => Array.from({ length: RUN }, (_, x) => a.said[k + x][1]))); const few = [...own].filter((w) => df.get(w) <= rare).length;
      if (own.size >= LONG_LINE || (own.size >= RUN && few >= 2)) out.push({ a, b, add: median(hits.slice(i, j).map((h) => h[0])), words: own.size + few }); i = j;
    }
  }
  return out.sort((p, q) => q.words - p.words);
}

// ---------- a line through the pairs ----------

const dayOf = (s) => s / DAY_S;
// What the clock is off by at a time of its own, in seconds: what stands at t0, and what it grows by a day. A drift is known the
// better the further the pairs lie apart, so it is carried on beyond them for CARRY times as long as they reach.
const CARRY = 20;
export function offAt(line, t) {
  const carry = CARRY * (line.last_s - line.first_s); const at = Math.min(line.last_s + carry, Math.max(line.first_s - carry, t));
  return line.add_s + line.per_day_s * dayOf(at - line.t0);
}
// One pair for each clip of the camera: the strongest.
const eachOnce = (list) => { const by = new Map(); for (const p of list) if (!(by.get(p.a)?.z >= p.z)) by.set(p.a, p); return [...by.values()]; };
const weigh = (l) => eachOnce(l).reduce((s, p) => s + Math.min(p.z, 12), 0);
function lay(list, steady) {
  const t = list.map((p) => p.a.start); const [first_s, last_s] = [Math.min(...t), Math.max(...t)]; const days = dayOf(last_s - first_s); const t0 = (first_s + last_s) / 2; let per_day_s = 0; let own = false;
  if ((list.length >= 3 && days >= APART_D) || (list.length === 2 && days >= FAR_APART_D)) {
    const x = list.map((p) => dayOf(p.a.start - t0)); const mx = x.reduce((s, v) => s + v, 0) / x.length; const my = list.reduce((s, p) => s + p.add, 0) / list.length; let xy = 0; let xx = 0;
    list.forEach((p, i) => { xy += (x[i] - mx) * (p.add - my); xx += (x[i] - mx) ** 2; }); per_day_s = xy / xx; own = true;
  } else if (steady !== null) per_day_s = steady;
  const add_s = median(list.map((p) => p.add - per_day_s * dayOf(p.a.start - t0))); return { t0, first_s, last_s, add_s, per_day_s, own };
}
const offOf = (l, p) => Math.abs(p.add - l.add_s - l.per_day_s * dayOf(p.a.start - l.t0));
// The line most pairs lie on. steady: the drift the camera has in another setting, for pairs too close together to tell. { t0, first_s, last_s, add_s, per_day_s, pairs, off_s, weight } or null.
export function lineThrough(pairs, steady = null) {
  let best = null; const list = [...pairs].sort((p, q) => q.z - p.z).slice(0, MOST_PAIRS);
  for (let i = 0; i < list.length; i += 1) for (let j = i; j < list.length; j += 1) {
    const [p, q] = [list[i], list[j]]; const days = dayOf(q.a.start - p.a.start); if (j > i && Math.abs(days) < APART_D) continue; const k = j > i ? (q.add - p.add) / days : steady ?? 0; if (Math.abs(k) > PER_DAY_S) continue;
    const on = list.filter((x) => Math.abs(x.add - p.add - k * dayOf(x.a.start - p.a.start)) <= OFF_S); const weight = weigh(on); if (!best || weight > best.weight) best = { on, weight };
  }
  if (!best) return null; let { on } = best; let line = null;
  for (let i = 0; i < 4; i += 1) { line = lay(eachOnce(on), steady); const now = list.filter((p) => offOf(line, p) <= OFF_S); if (!now.length || (now.length === on.length && now.every((p) => on.includes(p)))) break; on = now; }
  // A false pair near the line lies further off it than the others do.
  const usual = Math.max(3, 4 * median(on.map((p) => offOf(line, p)))); const close = on.filter((p) => offOf(line, p) <= usual); if (close.length >= 2 && close.length < on.length) { on = close; line = lay(eachOnce(on), steady); }
  on = eachOnce(on); return { ...line, pairs: on, off_s: Math.max(...on.map((p) => offOf(line, p))), weight: weigh(on) };
}

// How many lines with so many pairs on them chance would lay through this many pairs, spread over so many seconds: two make a line of any drift
// a clock can have, and each further one has to lie on it. The same song on many evenings gives many pairs that all fit, each somewhere else.
function byChance(line, many, over) {
  const m = line.pairs.length; const any = Math.min(1, (2 * PER_DAY_S * dayOf(line.last_s - line.first_s) + 2 * OFF_S) / over); let lines = ((many * (many - 1)) / 2) * any; for (let i = 1; i <= m - 2; i += 1) lines *= (many * Math.min(1, (2 * OFF_S) / over)) / i; return lines;
}
const CHANCE = 0.001;

// ---------- one sure pair, and what lies around it ----------

// A second camera is in the bag most of the time: a handful of moments in four months are all it shares with the others. Then one pair has to
// be sure by itself, and the others are looked for within what a clock can have run since, on one line with it. How often chance gives
// such a pair in this film is counted, not assumed: the same is looked for some days beside the truth, where nothing can be.
const HOLDS_S = 2.5; const SHORT_S = 6; const LIKE_WORDS = 12; const MOST_ANCHORS = 4; const BESIDE_D = [-8, -5, -3, 3, 5, 8];
// As pairAt, and where two clips have too little in common for slices to vote the whole of it, held more strictly and clearly better than any place near.
const FEW_SLICES_S = 15;
function pairOrShort(a, b, add, within = 0.6) {
  const p = pairAt(a, b, add); if (p) return p; const m = meet({ start: a.start + add, env: a.env }, b, { within: 2.5 }); if (!m || Math.abs(m.add) > within || m.common_s < SHORT_S || m.common_s >= FEW_SLICES_S || m.r < 0.45 || m.z < 5 || m.r < 2 * m.next) return null;
  const at = add + m.add; const from = Math.max(0, b.start - a.start - at); return { a, b, add: at, z: m.z, slices: 1, short: true, a_s: from, b_s: a.start + at + from - b.start };
}
const windowOf = (anchor, a) => 4 + PER_DAY_S * Math.abs(dayOf(a.start - anchor.a.start));
function around(anchor, mine, others, off = 0) {
  const out = []; const longest = Math.max(0, ...others.map((b) => endOf(b) - b.start));
  for (const a of mine) {
    if (a === anchor.a) continue; const half = windowOf(anchor, a); const add = anchor.add + off; const [from, to] = [a.start + add - half, endOf(a) + add + half]; let i = 0;
    for (let hi = others.length; i < hi;) { const mid = (i + hi) >> 1; if (others[mid].start < from - longest) i = mid + 1; else hi = mid; }
    const near = []; for (; i < others.length && others[i].start < to; i += 1) if (endOf(others[i]) > from) near.push(others[i]); if (!near.length) continue;
    const fits = alikeNear(a, near, add, half, 4).map((x) => pairOrShort(a, x.b, x.add)).filter(Boolean).sort((p, q) => q.z - p.z); const each = []; for (const p of fits) if (each.length < 3 && each.every((q) => Math.abs(q.add - p.add) > HOLDS_S)) each.push(p); out.push(...each);
  }
  return out;
}
// The pairs by evening, as those of one evening are no news to each other: the same songs in the same order fit twice, all by the same difference.
function evenings(pairs) { const out = []; for (const p of pairs.toSorted((x, y) => x.a.start - y.a.start)) { const last = out.at(-1); if (last && p.a.start - last.at(-1).a.start < DAY_S / 2) last.push(p); else out.push([p]); } return out; }

// What a clip has of talk and of music, by the records cut0 keeps of it (sound.speech, sound.windows): { talk: the spans in which somebody speaks and no
// music is louder, tuned: whether there is music in it here and there }. A clip without them has neither.
const MUSIC = /music|song|singing/i;
export function heardIn(spans, windows = []) {
  if (!Array.isArray(spans)) return {}; const tune = (w) => Math.max(0, ...(w.top ?? []).filter(([l]) => MUSIC.test(l)).map(([, x]) => x)); let talk = spans.map(([a, b]) => [a, b]);
  for (const w of windows) if (tune(w) > (w.speech ?? 0)) { const [a, b] = [w.t, w.t + (w.d ?? 1)]; talk = talk.flatMap(([x, y]) => (y <= a || x >= b ? [[x, y]] : [[x, a], [b, y]].filter(([u, v]) => v - u > 0.2))); }
  return { talk, tuned: !windows.length || windows.filter((w) => tune(w) >= 0.1).length > windows.length * 0.1 };
}
// What the stretch that two clips share is made of. A song is the same on another evening, what people say over it is not. So it is talk only where somebody
// speaks for most of it in both, the loudness fits in those very seconds, and the words, where both have some, are not others: { kind, share, r, words }, kind being
//   said   talk, and the same words at the same place in both     talk   talk, as far as the loudness tells
//   plain  no music in either     other  music may be in it, or nobody listened for it     sung   music is in it, and it is no talk
const TALK_R = 0.5; const FEW_WORDS = 8;
export function madeOf(p) {
  if (p.made) return p.made; const { a, b, add } = p; const flag = a.music || b.music; if (!a.talk || !b.talk) return (p.made = { kind: flag ? 'sung' : 'other' });
  const lag = a.start + add - b.start; const [from, to] = [Math.max(0, -lag), Math.min(a.env.len * a.env.step, b.env.len * b.env.step - lag)]; const long = to - from; const { step } = a.env; const [x, y] = [envelopeUnit(a.env), envelopeUnit(b.env)]; const k = Math.round(lag / step);
  const on = (spans, t) => spans.some(([u, v]) => t >= u && t < v); let [n, na, nb, both, xy, xx, yy] = [0, 0, 0, 0, 0, 0, 0];
  for (let i = Math.ceil(from / step); i < Math.min(x.length, y.length - k, to / step); i += 1) { const t = i * step; const [p1, p2] = [on(a.talk, t), on(b.talk, t + lag)]; n += 1; na += p1; nb += p2; if (p1 && p2 && i + k >= 0) { both += 1; xy += x[i] * y[i + k]; xx += x[i] ** 2; yy += y[i + k] ** 2; } }
  const share = n ? Math.min(na, nb) / n : 0; const r = xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : 0; const [wa, wb] = [a.said.filter(([t]) => t >= from && t < to), b.said.filter(([t]) => t >= from + lag && t < to + lag)];
  const alike = (by) => wa.filter(([t, w]) => wb.some(([u, v]) => v === w && Math.abs(u - t - lag - by) <= 0.6)).length / Math.min(wa.length, wb.length); let words = null; let chance = 0;
  if (Math.min(wa.length, wb.length) >= FEW_WORDS) { words = alike(0); chance = Math.max(...[-9, -6, -3, 3, 6, 9].map(alike)); }
  const same = words !== null && words >= 0.25 && words >= 2 * chance; const others = words !== null && words < 0.15; const talk = share >= 0.5 && both * step >= Math.min(3, long / 2) && r >= TALK_R && !others;
  return (p.made = { kind: talk ? (same ? 'said' : 'talk') : flag ? 'sung' : a.tuned || b.tuned ? 'other' : 'plain', share, r, words, long });
}
const is = (p, ...kinds) => kinds.includes(madeOf(p).kind); const sung = (p) => is(p, 'sung'); const spoken = (p) => is(p, 'said', 'talk', 'plain');
// No music in either: as cut0 heard it, or by the flag where it did not listen.
const firm = (p) => is(p, 'plain') || (is(p, 'said', 'talk') && !(p.a.music || p.b.music || p.a.tuned || p.b.tuned)) || (is(p, 'other') && !(p.a.talk && p.b.talk));
// Whether pairs say it by more than music: three evenings, two where none of the pairs has any, or one where none was heard at all. A loud song has words too, and people
// who talk over it on two evenings share those: with the same songs on many evenings two by two they come to lie on one line, three never did.
// Weak pairs come by chance now and then, so all of them together are one evening at most.
// beside: that another setting stands already, as one evening is too little to say that the clock was set anew.
const weak = (p) => p.short || p.z < 6;
function tells(line, beside = false) { const many = Math.min(evenings(line.pairs).length, evenings(line.pairs.filter((p) => !weak(p))).length + 1); return many >= 3 || (many === 2 ? line.pairs.every(firm) && !line.pairs.every(weak) : !beside && line.pairs.some((p) => is(p, 'plain')) && line.pairs.every(spoken)); }
// Whether what lies side by side by a line bears it out: a third of it, and where the line rests on two evenings
// half of all evenings on which something does, if there is music in it or one of the two is not sure by itself.
function borneOut(line, mine, others) { const { pairs, of, beside } = pairsNear(mine, others, (c) => offAt(line, c.start)); return pairs.length * 3 >= of && (evenings(line.pairs).length > 2 || (line.pairs.every(firm) && evenings(line.pairs.filter((p) => p.z >= ALONE)).length > 1) || evenings([...pairs, ...line.pairs]).length * 2 >= evenings([...beside, ...line.pairs]).length); }
// certain: a pair the person said is one, which needs no other to bear it out.
function anchored(pairs, mine, others, certain = null) {
  // Beside music another pair of two other clips has to say the same on that evening.
  const seconded = (p) => { const says = (q) => q.a !== p.a && q.b !== p.b && q.z >= ALONE && Math.abs(q.add - p.add) <= HOLDS_S && Math.abs(q.a.start - p.a.start) < DAY_S / 2; return pairs.some(says) || around(p, mine.filter((c) => Math.abs(c.start - p.a.start) < DAY_S / 2), others).some(says); };
  const sure = certain ? [certain] : []; if (!certain) for (const p of pairs.toSorted((x, y) => (y.words ?? 0) - (x.words ?? 0) || y.z - x.z)) if (sure.length < MOST_ANCHORS && p.z >= ALONE && p.slices >= 3 && ((p.words ?? 0) >= LIKE_WORDS || p.z >= ALONE * 1.2) && sure.every((s) => Math.abs(s.add - p.add) > windowOf(s, p.a)) && (!sung(p) || seconded(p))) sure.push(p);
  const lines = []; const least = 2;
  for (const anchor of sure) {
    const found = around(anchor, mine, others); if (found.length < least - 1) continue; let chance = null; const same = (x) => Math.abs(x.a.start - anchor.a.start) < DAY_S / 2;
    const often = (z) => { chance ??= BESIDE_D.map((d) => around(anchor, mine, others, d * DAY_S).map((p) => p.z)); return (chance.flat().filter((x) => x >= z * 0.9).length + 0.5) / BESIDE_D.length; };
    for (const p of found) {
      if (Math.abs(dayOf(p.a.start - anchor.a.start)) < APART_D) continue; let on = [anchor, p]; let line = lay(on, (p.add - anchor.add) / dayOf(p.a.start - anchor.a.start));
      for (const within of [HOLDS_S * 1.6, HOLDS_S, HOLDS_S]) { on = [anchor, ...found.filter((x) => offOf(line, x) <= within)]; if (on.length < least) break; line = lay(on, line.per_day_s); }
      if (on.length < least || Math.abs(line.per_day_s) > PER_DAY_S || offOf(line, anchor) > HOLDS_S) continue;
      // A short pair is lost among all that lies in a window of many minutes, and is plain where the line says the second.
      const more = pairsNear(mine, others, (c) => offAt(line, c.start), HOLDS_S, pairOrShort).pairs.filter((x) => offOf(line, x) <= HOLDS_S && !on.some((q) => q.a === x.a)); if (more.length) { on = [...on, ...more]; line = lay(on, line.per_day_s); on = on.filter((x) => offOf(line, x) <= HOLDS_S); if (!on.includes(anchor)) continue; }
      const rest = evenings(on.filter((x) => !same(x))).flatMap((l) => { const [top, ...more] = l.toSorted((x, y) => y.z - x.z); return [top, ...more.filter((x) => firm(x) || spoken(x))]; }).sort((x, y) => y.z - x.z); let by = Infinity;
      // How many lines through the sure pair chance lays with the first so many of these on it: the first of them makes the line, each other has to meet it.
      for (let m = 1, meets = [], many = 1; m <= rest.length; m += 1) { meets.push(Math.min(1, HOLDS_S / windowOf(anchor, rest[m - 1].a))); many *= 1 / m; if (m >= 2) by = Math.min(by, sure.length * 2 * many * often(rest[m - 1].z) ** m * meets.toSorted((x, y) => x - y).slice(1).reduce((x, y) => x * y, 1)); }
      if ((by > CHANCE && !standsOut(line, rest, found.filter((x) => !same(x)), anchor, certain ? 1.5 : 2)) || !borneOut({ ...line, pairs: on }, mine, others)) continue;
      lines.push({ ...line, own: true, pairs: eachOnce(on), off_s: Math.max(...on.map((x) => offOf(line, x))), weight: weigh(on), anchor });
    }
  }
  const [best] = lines.sort((p, q) => q.weight - p.weight); return best ? inDoubt(best, around(best.anchor, mine, others), mine, best.anchor) : null;
}
// Whether a drift stands out among all the others through the sure pair: it carries so many times what the best of those does, twice
// or half as much again where the person said that the pair is one, by talk or on two evenings.
const APART_S = 0.3;
function standsOut(line, rest, found, anchor, times) {
  const says = (list) => evenings(list).reduce((n, l) => n + Math.min(12, Math.max(...l.map((p) => p.z))), 0); const own = says(rest); if (own < ALONE || !(spoken(rest[0]) || firm(rest[0]) || evenings(rest).length >= 2)) return false;
  const k = (p) => (p.add - anchor.add) / dayOf(p.a.start - anchor.a.start); return found.every((p) => Math.abs(k(p) - line.per_day_s) <= APART_S || says(found.filter((q) => Math.abs(q.add - anchor.add - k(p) * dayOf(q.a.start - anchor.a.start)) <= HOLDS_S)) * times <= own);
}
// Whether another line through the surest pair is about as good and puts some clips a minute elsewhere. Then only what the evening of that pair says
// is known, and not how fast the clock runs: the line without a drift, or null where one pair is all that is left.
function inDoubt(line, pairs, mine, anchor = line.pairs.toSorted((p, q) => q.z - p.z)[0]) {
  if (!line.own) return line; const that = (p) => Math.abs(p.a.start - anchor.a.start) < DAY_S / 2; const says = (list) => evenings(list.filter((p) => !that(p))).reduce((n, l) => n + Math.min(12, Math.max(...l.map((p) => p.z))), 0);
  const mark = says(line.pairs) * NEARLY; const t = mine.map((c) => c.start).sort((x, y) => x - y); let [from, to] = [t.indexOf(anchor.a.start), t.lastIndexOf(anchor.a.start)]; while (from > 0 && t[from] - t[from - 1] <= ROOM_S) from -= 1; while (to < t.length - 1 && t[to + 1] - t[to] <= ROOM_S) to += 1; const ends = [t[from], t[to]]; // of the months it filmed then
  const near = pairs.filter((p) => !that(p) && Math.abs(p.add - anchor.add) <= windowOf(anchor, p.a));
  const other = near.some((p) => { const k = (p.add - anchor.add) / dayOf(p.a.start - anchor.a.start); const at = (t) => anchor.add + k * dayOf(t - anchor.a.start); return ends.some((t) => Math.abs(at(t) - offAt(line, t)) > 60) && says(near.filter((q) => Math.abs(q.add - at(q.a.start)) <= HOLDS_S)) >= mark; });
  if (!other) return line; const on = line.pairs.filter(that); if (on.length < 2) return null; const plain = lay(on, null); return { ...plain, pairs: on, off_s: Math.max(...on.map((x) => offOf(plain, x))), weight: weigh(on) };
}
const NEARLY = 0.75;

// ---------- one camera ----------

const sorted = (list) => list.toSorted((a, b) => a.start - b.start);
const spanOf = (list) => { const s = list.map((c) => c.start).sort((a, b) => a - b); return [s[Math.floor(s.length * 0.02)], s[Math.ceil(s.length * 0.98) - 1]]; };
const ROOM_S = 45 * DAY_S;
const inside = ([from, to], t) => t >= from - ROOM_S && t <= to + ROOM_S;

// The pairs a camera has with the others, however far its clock is off: by the lines, which takes no time, and with `loud` by the loudness of
// all of them, which takes most of a minute in a large film. far(clip): whether no other camera filmed when it says.
function candidates(mine, others, far, loud) {
  const seen = new Set(); const pairs = []; const put = (list) => { for (const c of list) { const key = `${c.a.asset} ${c.b.asset} ${Math.round(c.add / 3)}`; if (seen.has(key)) continue; seen.add(key); const p = pairAt(c.a, c.b, c.add); if (p) pairs.push(c.words ? { ...p, words: c.words } : p); } };
  put(sameLines(mine, others).slice(0, MOST_CANDIDATES)); if (!loud) return pairs;
  for (const part of [mine.filter((c) => far(c)), mine.filter((c) => !far(c) && !c.known)]) {
    if (!part.length || new Set(pairs.filter((p) => part.includes(p.a)).map((p) => p.a)).size >= 6) continue;
    let few = part.toSorted((a, b) => b.env.len - a.env.len); while (few.length > 1 && comparisons(few, others) > (far(few[0]) ? MOST_COMPARED : MOST_COMPARED / 3)) few = few.slice(0, Math.floor(few.length * 0.8));
    put(alikeAnywhere(few, others, 5.5).sort((p, q) => q.z - p.z).slice(0, MOST_CANDIDATES));
  }
  return pairs;
}
// More pairs near a line that stands: day by day, in a window as wide as the clock can have run since the nearest pair.
function further(line, mine, others, pairs) {
  const days = [...Map.groupBy(mine, (c) => Math.floor(c.start / DAY_S)).values()]; let added = 0; const done = new Set(pairs.map((p) => p.a));
  for (let round = 0; round < ROUNDS; round += 1) {
    const at = [...pairs]; let more = 0;
    for (const day of days) {
      const left = day.filter((c) => !done.has(c)); if (!left.length) continue; const t = left[0].start; const far = Math.min(...at.map((p) => Math.abs(dayOf(p.a.start - t)))); const half = Math.min(900, 4 + (line.own ? 2 : PER_DAY_S) * far);
      const around = offAt(line, t); const d = half <= 6 ? { add: around } : differenceOf(left, others, { around, half }); if (!d || (half > 6 && !isClear(d))) continue;
      for (const p of pairsNear(left, others, () => d.add, half <= 6 ? half : 2.5).pairs) { pairs.push(p); done.add(p.a); more += 1; }
    }
    added += more; const now = more && lineThrough(pairs, line.own ? null : line.per_day_s || null); if (!now) break; line = now;
  }
  return added;
}

// In which order the clips of a camera were made: by its clock, or by the numbers it gives its files, which go on where its clock
// was set back and two of its settings lie over each other. Those are held first where they show that it was, a few times at most: numbers
// that began anew on every card go back and forth.
function orders(mine) {
  const by = [{ by: 'time', list: sorted(mine) }]; if (!mine.every((c) => c.n !== null && c.n !== undefined) || new Set(mine.map((c) => c.count)).size !== 1) return by;
  const list = mine.toSorted((a, b) => a.n - b.n || a.start - b.start); const backs = list.filter((c, i) => i && c.start < list[i - 1].start - DAY_S).length; return backs > 0 && backs <= MOST_BACKS ? [{ by: 'count', list }, ...by] : [...by, { by: 'count', list }];
}
const MOST_BACKS = 6;
// The clips each line stands for: from its pairs outward, up to where the clock was set again.
function reaches(order, lines, span) {
  const { list } = order; const at = new Map(list.map((c, i) => [c, i])); const runs = lines.map((line) => { const i = line.pairs.map((p) => at.get(p.a)); return { line, from: Math.min(...i), to: Math.max(...i) }; }).sort((p, q) => p.from - q.from);
  for (let i = 1; i < runs.length; i += 1) if (runs[i].from <= runs[i - 1].to) return null;
  const back = (i, by = 3600) => order.by === 'count' && list[i + 1].start < list[i].start - by; const gap = (i) => list[i + 1].start - list[i].start;
  for (const r of runs) for (let i = r.from; i < r.to; i += 1) if (back(i)) return null;
  // The clips past its pairs belong to the line for as long as it puts them where the film was filmed, and up to where the clock went back by days.
  // One that is off by minutes only goes on as far as its days do: what it wrote months away from them was written by another setting.
  const own = (r, i, beside) => { const t = list[i].start; const add = offAt(r.line, t); return inside(span, t + add) || (Math.abs(add) <= FAR_S && Math.abs(t - list[beside].start) <= ROOM_S); };
  runs.forEach((r, k) => {
    const [before, after] = [runs[k - 1], runs[k + 1]];
    while (r.from > 0 && !back(r.from - 1, DAY_S) && (!before || r.from - 1 > before.end) && own(r, r.from - 1, r.from)) r.from -= 1;
    let last = list.length - 1;
    if (after) { let cut = null; for (let i = r.to; i < after.from; i += 1) if (back(i)) { cut = i; break; } else if (cut === null || gap(i) > gap(cut)) cut = i; last = cut; }
    while (r.to < last && !back(r.to, DAY_S) && own(r, r.to + 1, r.to)) r.to += 1; r.end = after ? last : r.to;
  });
  return runs.map((r) => ({ line: r.line, clips: list.slice(r.from, r.to + 1) }));
}

// mine: all clips of the camera. others: those of cameras whose times are settled. span: when the film was filmed, as those say.
// A clip with known lies right already. Returns the settings that were found, [{ ...line, clips }].
export function settingsOf(mine, others, span, loud = false) {
  const heard = mine.filter((c) => c.env); const all = sorted(others.filter((c) => c.env)); if (!heard.length || !all.length) return [];
  const far = (c) => c.start < span[0] - DAY_S || c.start > span[1] + DAY_S; const isFar = (l) => l.pairs.filter((p) => far(p.a)).length * 2 > l.pairs.length;
  const read = (end) => {
    const list = end ? heard.map((c) => ({ ...c, start: c.start - c.dur, of: c })) : heard; const pairs = candidates(list, all, far, loud); const lines = []; let left = pairs; let steady = null; let aside = [];
    for (let tried = 0; tried < 12; tried += 1) {
      let line = lineThrough(left, steady); if (!line) break;
      if (line.pairs.length > 1) { const more = [...line.pairs]; if (further(line, list.filter((c) => far(c) === isFar(line)), all, more)) { left.push(...more.filter((p) => !left.includes(p))); line = lineThrough(left, steady); } }
      const near = left.filter((p) => !line.pairs.includes(p) && offOf(line, p) > OFF_S);
      // Near a line that stands every clip was held against what lies there, so chance finds more: of a setting minutes off another as well.
      const beside = lines.find((l) => Math.abs(offAt(l, line.t0) - line.add_s) < 3600); const strong = 0.8 * Math.min(...line.pairs.map((p) => p.z)); const rivals = new Set([...left, ...aside].filter((p) => p.z >= strong && (!beside || offOf(beside, p) < 3600)).map((p) => `${p.a.asset} ${Math.round(p.add / OFF_S)}`)).size;
      if (line.pairs.length > 1 ? byChance(line, rivals, beside ? 3600 : Math.max(20 * DAY_S, span[1] - span[0])) > CHANCE : lines.length) {
        // As many others are as good. Once some of those are told by a line of their own it is held against those that are left.
        if (line.pairs.length < 2) break; aside.push(...line.pairs); left = left.filter((p) => !line.pairs.includes(p)); continue;
      }
      if (line.pairs.length < 2 && !(!aside.length && isFar(line) && good(line, near, list, all))) break;
      if (line.own) steady ??= line.per_day_s; lines.push(line); left = [...near, ...aside.filter((p) => offOf(line, p) > OFF_S)]; aside = [];
    }
    // Where too few pairs were found to say it by themselves, or on too few evenings, the surest of them says where to look for others.
    const some = lines.some((l) => l.own && l.pairs.length > 2);
    if (!some || !lines.some((l) => l.own && l.pairs.length > 2 && tells(l))) {
      const line = anchored(pairs, list, all); if (line && (!some || tells(line))) { const others_ = lines.filter((l) => l.pairs.length > 1 && Math.abs(offAt(line, l.t0) - l.add_s) > 3600); lines.splice(0, lines.length, line, ...others_); left = pairs.filter((p) => lines.every((l) => !l.pairs.includes(p) && offOf(l, p) > OFF_S)); aside = []; }
    }
    // A line of few pairs is held against the others that could be laid through the surest of them.
    lines.forEach((l, i) => { if (l.pairs.length < 2 || l.anchor || evenings(l.pairs).length > 4) return; const [p] = l.pairs.toSorted((x, y) => y.z - x.z); lines[i] = inDoubt(l, pairs, list, p) ?? { ...lay([p], null), pairs: [p], off_s: 0, weight: weigh([p]), asks: isFar(l) }; });
    for (const l of lines.filter((x) => x.own && !x.anchor && x.pairs.length > 1 && evenings(x.pairs).length === 2 && !borneOut(x, list, all))) { const [p] = l.pairs.toSorted((x, y) => y.z - x.z); lines[lines.indexOf(l)] = { ...lay([p], null), pairs: [p], off_s: 0, weight: weigh([p]), asks: isFar(l) }; }
    // What music alone says of one evening or two is a question, however many pairs say it, and so is a second setting that one evening tells of.
    const first = lines.filter((l) => l.pairs.length > 1).sort((p, q) => q.weight - p.weight).find((l) => tells(l)); let unsaid = null;
    for (const l of lines.filter((x) => x.pairs.length > 1 && x !== first && !tells(x, !!first))) { const p = l.pairs.toSorted((x, y) => y.z - x.z)[0]; lines.splice(lines.indexOf(l), 1); if (!(unsaid?.weight >= l.weight)) unsaid = { ...lay([p], null), pairs: [p], off_s: 0, weight: l.weight, asks: true, ...(firm(p) || spoken(p) ? {} : { music: true }) }; }
    if (unsaid && isFar(unsaid)) lines.push(unsaid);
    // Beside settings that stand, one pair alone may tell of another one, which is for the person to say.
    left = [...left, ...aside]; const one = lines.length && !lines.some((l) => l.asks) ? lineThrough(left, steady) : null; if (one?.pairs.length === 1 && isFar(one) && good(one, left.filter((p) => !one.pairs.includes(p)), list, all)) lines.push({ ...one, asks: true });
    return !lines.length ? null : { lines, pairs: lines.reduce((s, l) => s + l.pairs.length, 0), off: Math.max(...lines.map((l) => median(l.pairs.map((p) => offOf(l, p))))) };
  };
  // One pair alone: as alike as no two clips of other moments were, in three slices at least, no music, nothing else as good, and
  // nothing beside it that speaks against it. That is worth asking about.
  function good(line, rest, list, others_) {
    const [p] = line.pairs; if (p.z < ALONE || p.slices < 3 || sung(p) || rest.some((x) => x.z >= p.z * 0.7)) return false;
    const { pairs, of } = pairsNear(list.filter((c) => Math.abs(c.start - p.a.start) < DAY_S), others_, () => line.add_s, 3); return of - pairs.length <= 2;
  }
  const plain = read(false); let told = plain; let ends = false;
  if (!loud && (!plain || plain.pairs === 1)) { const other = read(true); if (other?.pairs >= 3) { told = other; ends = true; } }
  if (plain && plain.off > 3) { const other = read(true); if (other && other.pairs >= Math.max(3, plain.pairs) && other.off < plain.off / 2) { told = other; ends = true; } }
  if (!told) return []; let lines = told.lines.map((l) => ({ ...l, pairs: l.pairs.map((p) => (ends ? { ...p, a: p.a.of } : p)) }));
  // Within the days of the others a far difference has to be said by three pairs, on two days.
  lines = lines.filter((l) => isFar(l) || Math.abs(l.add_s) <= FAR_S || (l.pairs.length >= 3 && new Set(l.pairs.map((p) => Math.floor(p.a.start / DAY_S))).size >= 2));
  const asks = lines.filter((l) => l.asks || (lines.length === 1 && l.pairs.length === 1)); const out = laidOut(lines.filter((l) => !asks.includes(l)), mine, span).map((s) => heldTo({ ...s, ends }, all));
  return [...out, ...asks.filter((l) => !out.some((s) => s.clips.includes(l.pairs[0].a))).map((l) => ({ ...l, clips: [l.pairs[0].a], by: 'time', ends, asks: true }))];
}
// Past the first and the last of its pairs a setting stands only while what it says bears out as often as between them: where as many clips lie beside
// others as would have given EXPECTED pairs, and not one did, the clock was another there.
const EXPECTED = 5;
function heldTo(s, others) {
  const near = (list) => pairsNear(list.filter((c) => c.env).map((c) => (s.ends ? { ...c, start: c.start - c.dur } : c)), others, (c) => offAt(s, c.start)); const at = new Set(s.pairs.map((p) => p.a)); const i = s.clips.map((c, k) => (at.has(c) ? k : -1)).filter((k) => k >= 0); const [lo, hi] = [Math.min(...i), Math.max(...i)];
  const core = near(s.clips.slice(lo, hi + 1)); const share = core.pairs.length / Math.max(1, core.of); const fails = (list) => { const n = near(list); return n.of * share >= EXPECTED && !n.pairs.length; };
  return { ...s, clips: s.clips.slice(lo && fails(s.clips.slice(0, lo)) ? lo : 0, hi < s.clips.length - 1 && fails(s.clips.slice(hi + 1)) ? hi + 1 : s.clips.length) };
}
// Settings that lie over each other in every order are not both true: the weaker goes.
function laidOut(lines, mine, span) {
  for (let left = lines; left.length; left = left.toSorted((p, q) => q.weight - p.weight).slice(0, -1)) for (const order of orders(mine)) { const got = reaches(order, left, span); if (got) return got.map((r) => ({ ...r.line, clips: r.clips, by: order.by })); }
  return [];
}
// The settings of a camera of which somebody said what its clock lacked at some of its clips, one of which is enough: points
// [{ a: clip, add, z }]. steady: the drift it is known to have.
export function settingsBy(points, mine, span, steady = null) {
  if (!(span[0] <= span[1])) span = [-Infinity, Infinity];
  const lines = []; let left = points; while (left.length) { const line = lineThrough(left, steady); if (!line) break; lines.push(line); left = left.filter((p) => !line.pairs.includes(p) && offOf(line, p) > OFF_S); } return laidOut(lines, mine, span);
}

// From what the person said of a clip on to how fast the clock runs: near it the very second is looked for in what another camera heard, and from there the
// others. point: { a: the clip, add }. Returns the settings, none where nothing else was heard.
const SAID_S = 60;
export function settingsFrom(points, mine, others, span) {
  const heard = mine.filter((c) => c.env); const all = sorted(others.filter((c) => c.env)); const lines = [];
  for (const { a, add } of points) {
    if (!a.env || lines.some((l) => Math.abs(offAt(l, a.start) - add) <= SAID_S)) continue; const near = all.filter((b) => b.start < endOf(a) + add + SAID_S && endOf(b) > a.start + add - SAID_S);
    const [pair] = alikeNear(a, near, add, SAID_S, 4).map((x) => pairOrShort(a, x.b, x.add)).filter(Boolean).sort((p, q) => q.z - p.z || Math.abs(p.add - add) - Math.abs(q.add - add)); const line = pair && anchored([], heard, all, pair); if (line) lines.push(line);
  }
  return laidOut(lines, mine, span).map((s) => heldTo(s, all));
}

// ---------- all cameras ----------

const worth = (s) => Math.abs(offAt(s, s.t0)) > FAR_S || (s.own && s.pairs.length >= 3 && Math.max(...s.clips.map((c) => Math.abs(offAt(s, c.start) - s.add_s))) > DRIFT_S);
// When the film was filmed: where cameras stand that name their zone, else where most of them agree on when, else the later. A camera
// whose clock was set right on the way stands in both. { home: its clips, span, zoned: the cameras that name their zone }.
export function homeOf(clips) {
  if (!clips.length) return { home: [], span: [Infinity, -Infinity], zoned: new Set() }; const zoned = new Set([...Map.groupBy(clips, (c) => c.cam)].filter(([, list]) => list.filter((c) => c.zone).length * 2 > list.length).map(([cam]) => cam));
  const groups = []; for (const c of sorted(clips)) { const g = groups.at(-1); if (g && c.start - g.at(-1).start <= ROOM_S) g.push(c); else groups.push([c]); }
  const camsIn = (g) => new Set(g.map((c) => c.cam)); const names = (g) => Number(g.some((c) => zoned.has(c.cam))); const [home] = groups.toSorted((p, q) => names(q) - names(p) || camsIn(q).size - camsIn(p).size || q[0].start - p[0].start); return { home, span: spanOf(home), zoned };
}
// clips: as clocksOf has them, start as the camera wrote it, each with said ([[second, word]]), n and count (the number in its name and
// what that counts), music, talk and tuned (heardIn), and named (a camera is named in it). done: cameras somebody set by hand, whose clips have the times
// that gives them, and raw as it was written. said: what they said, Map camera -> [{ asset, add }]. Returns [{ camera, clips, settings, maybe }], maybe
// being the setting that one pair alone says.
export function farClocks(clips, { done = new Set(), said = new Map() } = {}) {
  const by = Map.groupBy(clips.filter((c) => c.named && !c.loose), (c) => c.cam); const out = []; if (by.size < 2) return out; const known = clips.filter((c) => c.named && !c.loose);
  const { home, span, zoned } = homeOf(known); const here = new Set(home); const { cameras, timeOf } = clocksOf(home); const first = cameras[0].camera; const placed = new Set(cameras.filter((c) => c.against === first).map((c) => c.camera)); const settled = new Map();
  for (const c of home) { const at = placed.has(c.cam) ? timeOf(c) : zoned.has(c.cam) ? c.start : null; if (at !== null) settled.set(c.asset, { ...c, start: at }); }
  // Those nothing is known of yet, and those of which days are left that nobody could place.
  const unsure = home.filter((c) => !settled.has(c.asset)); // their own clock is all there is
  for (const [cam, list] of [...by].toSorted((p, q) => q[1].length - p[1].length)) {
    if (done.has(cam) || (placed.has(cam) && list.every((c) => settled.has(c.asset)))) continue; const mine = list.some((c) => here.has(c));
    const held = (all) => {
      const others = all.filter((c) => c.cam !== cam); const those = list.map((c) => (settled.has(c.asset) ? { ...c, known: true } : c)); const tell = (part) => { const by = settingsOf(part, others, span); const says = (list) => Math.max(0, ...list.map((s) => (s.asks ? 1 : s.own ? 3 : 2))); if (says(by) === 3) return by; const more = settingsOf(part, others, span, true); return says(more) > says(by) ? more : by; }; // the longer search also where it is not known how fast the clock runs, and nothing that was found is lost by it
      const got = tell(those);
      // What was not reached is looked at by itself, as the clock may have been set to something else, of which less is heard.
      const has = new Set(got.flatMap((s) => s.clips.map((c) => c.asset))); const rest = those.filter((c) => !c.known && !has.has(c.asset) && !(c.start >= span[0] - DAY_S && c.start <= span[1] + DAY_S)); const real = got.filter((s) => !s.asks); if (!real.length || !rest.length) return got.filter(worth);
      const more = tell(rest); return [...real, ...(more.length ? more : got.filter((s) => s.asks))].filter(worth);
    };
    // A phone that names no zone and shares nothing with the others is one of them all the same, but what rests on such alone is less sure.
    let told = held(mine ? [...settled.values()] : [...settled.values(), ...unsure.filter((c) => !settled.has(c.asset)).map((c) => ({ ...c, guess: true }))]).map((s) => (s.pairs.every((p) => p.b.guess) ? { ...s, unsure: true } : s)); if (told.some((s) => !s.unsure && !s.asks)) told = told.filter((s) => !s.unsure); if (!told.length) continue;
    const maybe = told.find((s) => s.asks); told = told.filter((s) => !s.asks); out.push({ camera: cam, clips: list.length, settings: told, ...(maybe ? { maybe } : {}) });
    for (const s of told) for (const c of s.clips) settled.set(c.asset, { ...c, start: c.start + offAt(s, c.start) - (s.ends ? c.dur : 0) });
  }
  for (const [cam, list] of by) {
    const points = said.get(cam); if (!points?.length) continue; const mine = list.map((c) => ({ ...c, start: c.raw ?? c.start })); const others = [...settled.values(), ...unsure.filter((c) => !settled.has(c.asset))].filter((c) => c.cam !== cam);
    const settings = settingsFrom(points.map((p) => ({ a: mine.find((c) => c.asset === p.asset), add: p.add })).filter((p) => p.a), mine, others, span); if (settings.length) out.push({ camera: cam, clips: list.length, settings });
  }
  return out;
}
