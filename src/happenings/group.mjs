// Which clips were filmed in one go: the clips of a film in the order they were filmed, parted where a long rest,
// another place or wholly other pictures say that something new began. Nothing here reads the store.
//
// How long a rest is long is worked out from the film itself: one person films every few seconds and another every
// few minutes. The rests of a film fall into two kinds, those between two takes and those between two things, and
// a rest counts as the second where that is likelier (the film first, then each day by itself, leaning on the film
// where the day says little). How alike the pictures on both sides are moves that line, as far as they tell
// anything in this film: it is held against how alike neighbours are in it, and any two clips.

const N = (x, m, s) => Math.exp(-((x - m) ** 2) / (2 * s * s)) / s;
const HOUR = 3600;
const TOUCH_S = 4; // a rest under this says that the camera was only stopped and started
const LEAST_REST = 90; const MOST_REST = 1800;
export const FAR_S = 3 * HOUR; // nothing goes on over a rest like this
const LARGE = 32; const PART = 5;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const mid = (l, q = 0.5) => (l.length ? [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(q * l.length))] : null);

// The two kinds of rest, as { m1, s1, m2, s2, p } of their logarithms. What is known before any clip counts as so
// many rests: [the middle, how wide, how many].
const FILM = { near: [Math.log(25), 1, 8], far: [Math.log(2700), 1.5, 6], share: [3, 2] };
// Worked out once for the same rests: they stay as they are while more and more is found in the clips.
const KINDS_KEPT = 64; const kindsOf = new Map();
export function twoKinds(gaps, known = FILM) {
  const key = JSON.stringify([known, gaps]);
  if (!kindsOf.has(key)) { if (kindsOf.size >= KINDS_KEPT) kindsOf.delete(kindsOf.keys().next().value); kindsOf.set(key, Object.freeze(fitted(gaps, known))); }
  return kindsOf.get(key);
}
function fitted(gaps, { near, far, share }) {
  const x = gaps.filter((g) => g >= TOUCH_S).map(Math.log);
  let best = null;
  for (const start of [-1, 0, 1, 2]) {
    let [m1, s1, m2, s2, p] = [near[0] + start, near[1], far[0], far[1], share[0] / (share[0] + share[1])];
    for (let turn = 0; turn < 60; turn += 1) {
      const r = x.map((v) => { const a = p * N(v, m1, s1); return a / (a + (1 - p) * N(v, m2, s2) || 1e-12); });
      const w1 = r.reduce((a, b) => a + b, 0); const w2 = x.length - w1;
      m1 = (near[2] * near[0] + x.reduce((a, v, i) => a + r[i] * v, 0)) / (near[2] + w1);
      m2 = (far[2] * far[0] + x.reduce((a, v, i) => a + (1 - r[i]) * v, 0)) / (far[2] + w2);
      s1 = Math.max(0.4, Math.sqrt((near[2] * near[1] ** 2 + x.reduce((a, v, i) => a + r[i] * (v - m1) ** 2, 0)) / (near[2] + w1)));
      s2 = Math.max(1, Math.sqrt((far[2] * far[1] ** 2 + x.reduce((a, v, i) => a + (1 - r[i]) * (v - m2) ** 2, 0)) / (far[2] + w2)));
      p = (w1 + share[0]) / (x.length + share[0] + share[1]);
    }
    const held = (m, s, [m0, s0, k]) => -k * (Math.log(s) + (s0 * s0 + (m - m0) ** 2) / (2 * s * s));
    const fits = x.reduce((a, v) => a + Math.log(p * N(v, m1, s1) + (1 - p) * N(v, m2, s2) + 1e-12), 0) + held(m1, s1, near) + held(m2, s2, far);
    if (!best || fits > best.fits) best = { fits, m1, s1, m2, s2, p };
  }
  return best;
}
const saysNew = (k, gap) => { const v = Math.max(Math.log(Math.max(gap, 1)), k.m1); return clamp(Math.log(((1 - k.p) * N(v, k.m2, k.s2) + 1e-12) / (k.p * N(v, k.m1, k.s1) + 1e-12)), -4, 4); };
export function longRest(k) { let g = Math.max(k.m1, Math.log(LEAST_REST)); while (g < Math.log(MOST_REST) && saysNew(k, Math.exp(g)) < 0) g += 0.02; return Math.exp(g); }

// ---------- how alike ----------

const dot = (a, b) => { let s = 0; for (let k = 0; k < a.length; k += 1) s += a[k] * b[k]; return s; };
export function middleOf(list) {
  const known = list.filter(Boolean); if (!known.length) return null;
  const m = new Float64Array(known[0].length); for (const v of known) for (let k = 0; k < m.length; k += 1) m[k] += v[k];
  const long = Math.sqrt(dot(m, m)); if (!long) return null; for (let k = 0; k < m.length; k += 1) m[k] /= long; return m;
}
export const alike = (a, b) => (a && b ? dot(a, b) : null);
// What likeness means in this film: { same, other, tells }. same is how alike two neighbours are that were filmed a
// moment apart, other how alike two clips of different days or hours, and tells (0 to 1) how far the two are apart.
export function scaleOf(items) {
  const near = []; const far = []; const has = items.filter((x) => x.look);
  for (let i = 1; i < has.length; i += 1) { const g = (has[i].start ?? NaN) - (has[i - 1].end ?? NaN); if (g < 60) near.push(alike(has[i - 1].look, has[i].look)); }
  const step = Math.max(1, Math.floor(has.length / 3)); for (let i = 0; i < has.length; i += 1) { const y = has[(i + step + (i % 7)) % has.length]; if (y !== has[i] && !(Math.abs((y.start ?? 0) - (has[i].start ?? 1e12)) < HOUR)) far.push(alike(has[i].look, y.look)); }
  if (near.length < 6 || far.length < 6) return null;
  const same = mid(near); const other = mid(far); const wide = Math.max(0.05, (mid(near, 0.84) - mid(near, 0.16) + mid(far, 0.84) - mid(far, 0.16)) / 4);
  const tells = clamp((same - other) / wide / 2, 0, 1);
  return tells < 0.2 ? null : { same, other, tells };
}
// Whether two looks are of one thing: about -1 (the same) to 1 (wholly different), 0 where nothing is known.
const otherLook = (scale, a, b) => { const s = scale ? alike(a, b) : null; if (s === null) return 0; const half = (scale.same + scale.other) / 2; return clamp((half - s) / ((scale.same - scale.other) / 2), -1.2, 1.2) * scale.tells; };

const metres = (a, b) => { const r = Math.PI / 180; const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r); const y = (b.lat - a.lat) * r; return Math.hypot(x, y) * 6371000; };
const lastPlace = (l) => l.findLast((x) => x.at)?.at ?? null; const firstPlace = (l) => l.find((x) => x.at)?.at ?? null;
const elsewhere = (a, b) => { const [p, q] = [lastPlace(a), firstPlace(b)]; if (!p || !q) return 0; const m = metres(p, q); return m > 2000 ? 3 : m > 400 ? 1.5 : m < 120 ? -0.7 : 0; };

// ---------- the parting ----------

const endOf = (l) => l.reduce((m, x) => Math.max(m, x.end), -Infinity);
const restBetween = (a, b) => b[0].start - endOf(a);

// items: [{ id, start, end (seconds), look (its middle picture as numbers of length 1, or null), at ({ lat, lon } or null) }],
// all with a time. -> { groups: [[item]], rest (how long a rest parts, in seconds, over the film), kinds, scale }.
export function partInto(items) { const steps = partSteps(items); let x; do x = steps.next(); while (!x.done); return x.value; }
// The same a day at a time.
export function* partSteps(items) {
  const all = [...items].sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
  if (!all.length) return { groups: [], rest: null, scale: null };
  const gaps = []; let end = all[0].end;
  for (const x of all.slice(1)) { gaps.push(x.start - end); end = Math.max(end, x.end); }
  const film = twoKinds(gaps.filter((g) => g < FAR_S * 4)); const scale = scaleOf(all);
  // A day is what lies between two rests of hours; it is measured by itself, leaning on the film.
  const days = [[0]]; gaps.forEach((g, i) => { if (g > FAR_S) days.push([]); days.at(-1).push(i + 1); });
  const groups = [];
  for (const day of days) {
    const inside = day.slice(1).map((i) => gaps[i - 1]);
    const own = inside.length >= 12 ? twoKinds(inside, { near: [film.m1, film.s1, 12], far: [film.m2, film.s2, 8], share: [film.p * 10, (1 - film.p) * 10] }) : film;
    let now = [all[day[0]]]; const made = [now];
    for (const i of day.slice(1)) {
      const gap = gaps[i - 1]; const next = all.slice(i, Math.min(i + 3, day.at(-1) + 1)).filter((x, k) => k === 0 || x.start - all[i].end < LEAST_REST);
      const look = otherLook(scale, middleOf(now.slice(-3).map((x) => x.look)), middleOf(next.map((x) => x.look)));
      const place = elsewhere(now, next);
      if (gap > TOUCH_S * 5 && saysNew(own, gap) + look * 2 + place > 0) made.push(now = [all[i]]); else now.push(all[i]);
    }
    groups.push(...joinAlike(joinLone(made, longRest(own), scale), scale).flatMap((g) => partLarge(g, scale))); yield;
  }
  return { groups, rest: longRest(film), kinds: film, scale };
}

// A clip or two alone go to the nearer neighbour, unless they are far off, elsewhere, or look wholly different.
function joinLone(groups, rest, scale) {
  const out = groups.map((g) => [...g]); const most = clamp(rest * 5, 900, 2700);
  for (;;) {
    let best = null;
    for (let i = 0; i < out.length; i += 1) {
      if (out[i].length > 2) continue;
      for (const j of [i - 1, i + 1]) {
        if (!out[j]) continue;
        const [a, b] = j < i ? [out[j], out[i]] : [out[i], out[j]]; const gap = Math.max(1, restBetween(a, b));
        const look = otherLook(scale, middleOf(a.slice(-3).map((x) => x.look)), middleOf(b.slice(0, 3).map((x) => x.look)));
        if (gap > most * (look < -0.3 ? 1.5 : 1) || look > 0.6 || elsewhere(a, b) > 1) continue;
        const far = Math.log(gap) + look; if (!best || far < best.far) best = { far, i: Math.min(i, j) };
      }
    }
    if (!best) return out;
    out.splice(best.i, 2, [...out[best.i], ...out[best.i + 1]].sort((a, b) => a.start - b.start));
  }
}

// Many takes, some minutes of waiting, many takes again: of one thing where the pictures on both sides are as alike as
// those of neighbours are, since people remember of a day what they did and not when they paused.
const PAUSE_S = 900; const SAME = -0.5;
function joinAlike(groups, scale) {
  const out = []; for (const g of groups) {
    const a = out.at(-1); const gap = a ? restBetween(a, g) : null;
    if (a && gap <= PAUSE_S && elsewhere(a, g) < 1 && otherLook(scale, middleOf(a.slice(-PART).map((x) => x.look)), middleOf(g.slice(0, PART).map((x) => x.look))) < SAME) a.push(...g); else out.push([...g]);
  }
  return out;
}

// One of very many clips falls apart where its pictures or its place change for good: where the clips on both sides
// are clearly less alike than those of one side are among themselves.
const among = (l) => { let s = 0; let k = 0; for (let i = 0; i < l.length; i += 1) for (let j = i + 1; j < l.length; j += 1) { const x = alike(l[i].look, l[j].look); if (x !== null) { s += x; k += 1; } } return k ? s / k : null; };
const across = (a, b) => { let s = 0; let k = 0; for (const x of a) for (const y of b) { const v = alike(x.look, y.look); if (v !== null) { s += v; k += 1; } } return k ? s / k : null; };
const AROUND = 12; const CHANGED = 0.22;
function partLarge(group, scale) {
  if (group.length <= LARGE) return [group];
  let best = null; const usual = Math.log(Math.max(TOUCH_S, mid(group.slice(1).map((x, i) => x.start - group[i].end)) ?? 0));
  for (let i = PART; i <= group.length - PART; i += 1) {
    const [a, b] = [group.slice(Math.max(0, i - AROUND), i), group.slice(i, i + AROUND)]; const place = elsewhere(a, b);
    const [in1, in2, out] = scale ? [among(a), among(b), across(a, b)] : [null, null, null];
    const look = in1 === null || in2 === null || out === null ? 0 : ((in1 + in2) / 2 - out) / (scale.same - scale.other);
    const rest = clamp((Math.log(Math.max(TOUCH_S, group[i].start - endOf(group.slice(0, i)))) - usual) / 3, 0, 1);
    const says = look + rest * 0.15 + place / 3;
    if ((look > CHANGED || place > 1) && (!best || says > best.says)) best = { says, i };
  }
  return best ? [...partLarge(group.slice(0, best.i), scale), ...partLarge(group.slice(best.i), scale)] : [group];
}

// ---------- clips that say no time ----------

// lists: the clips of one camera each, in the order their names count up. Each list is parted where its pictures
// change, and a part goes to the happening it looks like, never back in time: the names count up, so what comes
// later in the list was filmed later. -> [{ clips, to (the number of the group, or null) }].
export function placeUntimed(lists, groups, scale) {
  const middles = groups.map((g) => middleOf(g.map((x) => x.look))); const out = [];
  // How alike two halves of one happening are, and how alike two different ones: a part has to be nearer the first.
  const halves = groups.filter((g) => g.length >= 4).map((g) => alike(middleOf(g.filter((_, i) => i % 2).map((x) => x.look)), middleOf(g.filter((_, i) => !(i % 2)).map((x) => x.look)))).filter((x) => x !== null);
  const others = []; for (let i = 0; i < middles.length; i += 1) for (let j = i + 1; j < Math.min(middles.length, i + 12); j += 1) { const s = alike(middles[i], middles[j]); if (s !== null) others.push(s); }
  const least = halves.length && others.length ? Math.max((mid(halves) + mid(others, 0.99)) / 2, mid(others, 0.99)) : 2;
  for (const list of lists) {
    const parts = [];
    for (const x of list) {
      const now = parts.at(-1);
      if (now && otherLook(scale, middleOf(now.slice(-3).map((y) => y.look)), x.look) <= 0.15 && (now.length < LARGE || !scale)) now.push(x); else parts.push([x]);
    }
    if (!scale || !groups.length) { out.push(...parts.map((clips) => ({ clips, to: null }))); continue; }
    // The best way through: each part to a group at or after that of the part before, or to none.
    const worth = parts.map((p) => { const m = middleOf(p.map((y) => y.look)); return middles.map((g) => { const s = alike(m, g); return s === null ? -1 : (s - least) * p.length; }); });
    let upTo = new Float64Array(groups.length + 1); const steps = [];
    for (const w of worth) {
      const next = new Float64Array(groups.length + 1); const step = new Int32Array(groups.length + 1).fill(-1);
      for (let g = 0; g <= groups.length; g += 1) {
        next[g] = upTo[g]; // to none
        if (g && next[g - 1] > next[g]) { next[g] = next[g - 1]; step[g] = -2; }
        if (g && w[g - 1] > 0 && upTo[g] + w[g - 1] > next[g]) { next[g] = upTo[g] + w[g - 1]; step[g] = g - 1; }
      }
      steps.push(step); upTo = next;
    }
    const to = Array(parts.length).fill(null); let g = groups.length;
    for (let i = parts.length - 1; i >= 0; i -= 1) { while (steps[i][g] === -2) g -= 1; if (steps[i][g] >= 0) to[i] = steps[i][g]; }
    out.push(...parts.map((clips, i) => ({ clips, to: to[i] })));
  }
  return out;
}
