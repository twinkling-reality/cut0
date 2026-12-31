// How far each camera's clock is off, worked out from what the cameras heard. Two cameras beside each other
// hear the same door, the same shout, the same laugh: where the loudness of one clip rises and falls as that
// of another, the two were there at the same moment, and the difference between what their clocks say is how
// far one of them is off. One pair of clips says little, as two recordings of other moments may look alike;
// many pairs that say the same difference say a lot. So all pairs a camera has with the others are asked at
// once which difference most of them agree on, day by day, since a clock may be set again on the way.
//
// What is compared is the curve cut0 keeps of every clip (loudness.momentary, a value every 50 ms, each over
// 400 ms): nothing is read from the files. How good it is for this stands in docs/reference/mcp.md, "Several cameras".
import { envelopeUnit } from './derived-audio.mjs';

const STEP_S = 0.1;
// A piece of a clip that is compared as one, and the power of two it is transformed in.
const PIECE = 512;
const SIZE = 1024;
// Less sound in common than this tells nothing.
const LEAST = Math.round(4 / STEP_S);
const BIN_S = 0.5;
// A camera writes the second a clip began in, so the pairs of two cameras agree to about a second.
const SPREAD = 4;
// A clock may be in another time zone, or set by hand: it is looked for within a day and a little. One that is
// further off is found in the background (clock-far.mjs), and its clips come here with that put right.
export const FAR_S = 26 * 3600;
// Under this a likeness is what chance gives (in spreads of the likeness over all places of the two pieces).
const BY_CHANCE = 2.5;
// What the agreement of the pairs has to come to, and how far it has to stand out from the next best place;
// and beside a day that is known, where little is left to choose from. Two pairs at least have to say it (three
// where it does not stand out), or one that is as alike as no two clips of different moments were (7.1 at
// most, in 240 made-up days).
const ENOUGH = 14;
const ENOUGH_NEAR = 4;
const CLEARER = 1.6;
export const ALONE = 8.5;
// Two clocks within this agree; days within this of each other are one setting of the clock.
export const AGREES_S = 2;
const ENDED = 'the end of a clip';
const SAME_SETTING_S = 4;
// A clock may run this much further off in a day and was not set for that.
const RUNS_S = 8;

// ---------- the sums ----------

const COS = Float64Array.from({ length: SIZE / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / SIZE));
const SIN = Float64Array.from({ length: SIZE / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / SIZE));
const BACK = Uint16Array.from({ length: SIZE }, (_, i) => { let r = 0; for (let b = 1; b < SIZE; b *= 2) r = r * 2 + (i & b ? 1 : 0); return r; });
// The discrete Fourier transform of SIZE complex numbers, in place (Cooley and Tukey).
function transform(re, im) {
  for (let i = 0; i < SIZE; i += 1) { const j = BACK[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let half = 1; half < SIZE; half *= 2) {
    const by = SIZE / (2 * half);
    for (let a = 0; a < SIZE; a += 2 * half) {
      for (let p = a, w = 0; p < a + half; p += 1, w += by) {
        const q = p + half; const c = COS[w]; const s = SIN[w];
        const x = re[q] * c - im[q] * s; const y = re[q] * s + im[q] * c;
        re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
      }
    }
  }
}

// The pieces of a clip's curve, ten values a second, each with its transform: kept with the curve, so a clip
// is prepared once for as long as it is not measured again.
const prepared = new WeakMap();
function piecesOf(env) {
  if (prepared.has(env)) return prepared.get(env);
  const unit = envelopeUnit(env);
  const every = Math.max(1, Math.round(STEP_S / env.step));
  const length = Math.floor(unit.length / every);
  const out = [];
  for (let from = 0; length - from >= LEAST; from += PIECE) {
    const n = Math.min(PIECE, length - from);
    const re = new Float64Array(SIZE); const im = new Float64Array(SIZE);
    for (let i = 0; i < n; i += 1) for (let k = 0; k < every; k += 1) re[i] += unit[(from + i) * every + k];
    if (!re.some((v) => v)) continue;
    transform(re, im);
    out.push({ at: from * STEP_S, n, re: Float32Array.from(re), im: Float32Array.from(im) });
  }
  prepared.set(env, out);
  return out;
}

// Where a piece is alike to another above chance: [k, z, k, z, ...], a began k steps after the other did, z in
// spreads of their likeness over all places of one against the other, so that a steady beat, which is like
// itself everywhere, says little. Null where the two have too little to compare. What two pieces are to each
// other does not change with what their clocks say, so it is kept, up to a number of pairs.
const KEPT_PAIRS = 300000;
let kept = new WeakMap(); let pairsKept = 0;
function keptOf(a) {
  if (pairsKept > KEPT_PAIRS) { kept = new WeakMap(); pairsKept = 0; }
  if (!kept.has(a)) kept.set(a, new WeakMap());
  return kept.get(a);
}
const RE = new Float64Array(SIZE); const IM = new Float64Array(SIZE);
// One or two others at once, the second carried as the imaginary part.
function compare(a, b, c, into) {
  for (let i = 0; i < SIZE; i += 1) {
    const x = b.re[i] - (c ? c.im[i] : 0); const y = b.im[i] + (c ? c.re[i] : 0);
    RE[i] = a.re[i] * x + a.im[i] * y; IM[i] = a.im[i] * x - a.re[i] * y;
  }
  // The inverse, by the transform of the conjugate.
  transform(RE, IM);
  for (let which = 0; which < (c ? 2 : 1); which += 1) {
    const other = which ? c : b; const v = which ? IM : RE;
    const lo = LEAST - a.n; const hi = other.n - LEAST;
    const common = (k) => Math.min(a.n, other.n - k) - Math.max(0, -k);
    let sq = 0; let n = 0;
    for (let k = lo; k <= hi; k += 1) { const m = common(k); if (m < LEAST) continue; const r = v[k < 0 ? k + SIZE : k]; sq += (r * r) / m; n += 1; }
    pairsKept += 1;
    if (n < LEAST || !(sq > 0)) { into.set(other, null); continue; }
    const g = (which ? -1 : 1) / Math.sqrt(sq / n);
    const peaks = [];
    for (let k = lo; k <= hi; k += 1) { const m = common(k); const z = m < LEAST ? 0 : (v[k < 0 ? k + SIZE : k] * g) / Math.sqrt(m); if (z > BY_CHANCE) peaks.push(k, z); }
    into.set(other, Float32Array.from(peaks));
  }
}

const inOne = (steps) => { let x; do x = steps.next(); while (!x.done); return x.value; };

// ---------- one difference that many pairs agree on ----------

// The half seconds of a difference, all at nothing: one list goes round, and whoever has it gives it back at nothing again. Another that asks meanwhile,
// between two steps, gets one of its own.
let halves = new Float32Array(0);
const halfSeconds = (n) => { const mine = halves.length < n ? new Float32Array(n) : halves; halves = new Float32Array(0); return mine; };
// mine: clips of one camera, { start, env }, start in seconds as its clock says. others: clips whose time is
// settled. What to add to the clock of mine, looked for within `half` seconds of `around`: { add, score,
// next }, with the agreement there and at the next best place, or null where there is nothing to compare.
export function differenceOf(...given) { return inOne(differenceSteps(...given)); }
function* differenceSteps(mine, others, { around = 0, half = FAR_S } = {}) {
  const long = Math.ceil((2 * half) / BIN_S) + 1; const sum = halfSeconds(long); const heard = [];
  const far = half + PIECE * STEP_S;
  for (const o of others) if (!prepared.has(o.env)) { piecesOf(o.env); yield; }
  const pieces = others.flatMap((o) => piecesOf(o.env).map((p) => ({ p, start: o.start + p.at }))).sort((a, b) => a.start - b.start);
  let compared = 0;
  for (const m of mine) {
    yield;
    for (const a of piecesOf(m.env)) {
      const t = m.start + a.at;
      let from = 0;
      for (let hi = pieces.length; from < hi;) { const mid = (from + hi) >> 1; if (pieces[mid].start < t + around - far) from = mid + 1; else hi = mid; }
      let to = from; while (to < pieces.length && pieces[to].start <= t + around + far) to += 1;
      const known = keptOf(a);
      const todo = []; for (let i = from; i < to; i += 1) if (!known.has(pieces[i].p)) todo.push(pieces[i].p);
      for (let i = 0; i < todo.length; i += 2) compare(a, todo[i], todo[i + 1] ?? null, known);
      for (let i = from; i < to; i += 1) {
        const peaks = known.get(pieces[i].p);
        if (!peaks) continue;
        compared += 1;
        // Each pair of pieces is heard once in each half second: its best likeness there, above chance.
        const d = pieces[i].start - t - around + half; let bin = -1; let top = 0;
        for (let x = 0; x <= peaks.length; x += 2) {
          const at = x < peaks.length ? Math.round((d + peaks[x] * STEP_S) / BIN_S) : -1;
          if (at !== bin) { if (bin >= 0 && bin < long) { if (!sum[bin]) heard.push(bin); sum[bin] += (top - BY_CHANCE) ** 2; } bin = at; top = 0; }
          if (x < peaks.length && peaks[x + 1] > top) top = peaks[x + 1];
        }
      }
    }
  }
  if (!compared) { halves = sum; return null; }
  // Only where a pair said something, and just before it: of two days in half seconds that is next to nothing.
  const run = (i) => { let v = 0; for (let k = 0; k < SPREAD; k += 1) v += i + k < long ? sum[i + k] : 0; return v; };
  const places = [...new Set(heard.flatMap((b) => Array.from({ length: SPREAD }, (_, k) => b - k)))].filter((i) => i >= 0).sort((a, b) => a - b); const runs = places.map(run);
  let best = -1; let score = 0; places.forEach((i, n) => { if (runs[n] > score) { score = runs[n]; best = i; } });
  let next = 0; places.forEach((i, n) => { if (Math.abs(i - best) > SPREAD + 1) next = Math.max(next, runs[n]); });
  let at = 0; for (let k = 0; k < SPREAD; k += 1) at += (best + k) * (best + k < long ? sum[best + k] : 0);
  for (const b of heard) sum[b] = 0; halves = sum;
  if (best < 0) return { add: around, score: 0, next: 0, compared };
  return { add: around - half + (at / score) * BIN_S, score, next, compared };
}
export const isClear = (d) => !!d && d.score >= ENOUGH && d.score >= CLEARER * d.next;

// Where two clips of any times are most alike, for every pair of them that is this far above chance: [{ a, b, add, z }],
// add being what the start of a lacks to lie there beside b. It goes through all of them, so it is work for a thread of its own.
export function alikeAnywhere(mine, others, least) {
  const pieces = others.flatMap((b) => piecesOf(b.env).map((p) => ({ b, p }))); const out = [];
  for (const a of mine) for (const p of piecesOf(a.env)) for (let i = 0; i < pieces.length; i += 2) {
    const two = pieces.slice(i, i + 2); let n = 0;
    compare(p, two[0].p, two[1]?.p ?? null, { set: (_piece, peaks) => {
      const { b, p: q } = two[n]; n += 1; if (!peaks) return; let top = least; let k = null; for (let x = 0; x < peaks.length; x += 2) if (peaks[x + 1] > top) { top = peaks[x + 1]; k = peaks[x]; }
      if (k !== null) out.push({ a, b, add: b.start + q.at + k * STEP_S - a.start - p.at, z: top });
    } });
  }
  return out;
}
// Where one clip is alike to any of these when it is moved by within `half` seconds of add: the three best places beside each, [{ b, add, z }].
export function alikeNear(a, others, add, half, least) {
  const by = new Map(); const reach = half + PIECE * STEP_S;
  for (const p of piecesOf(a.env)) {
    const known = keptOf(p); const near = []; for (const b of others) for (const q of piecesOf(b.env)) { const d = b.start + q.at - a.start - p.at; if (Math.abs(d - add) <= reach) near.push({ b, q, d }); }
    const todo = near.filter((x) => !known.has(x.q)); for (let i = 0; i < todo.length; i += 2) compare(p, todo[i].q, todo[i + 1]?.q ?? null, known);
    for (const { b, q, d } of near) { const peaks = known.get(q); if (!peaks) continue; for (let x = 0; x < peaks.length; x += 2) { const at = d + peaks[x] * STEP_S; if (peaks[x + 1] >= least && Math.abs(at - add) <= half) { if (!by.has(b)) by.set(b, []); by.get(b).push({ b, add: at, z: peaks[x + 1] }); } } }
  }
  return [...by.values()].flatMap((list) => { const best = []; for (const x of list.sort((p, q) => q.z - p.z)) { if (best.length === 3) break; if (best.every((y) => Math.abs(y.add - x.add) > 1)) best.push(x); } return best; });
}
// How many comparisons that is.
export const comparisons = (mine, others) => mine.reduce((s, a) => s + piecesOf(a.env).length, 0) * others.reduce((s, b) => s + piecesOf(b.env).length, 0);

// Where two clips meet to a twentieth of a second, near where their settled times say: { add, r, z, next }, add
// being what is left to add to the start of a. r: how alike they are there, of 1; z: how far above chance.
export function meet(a, b, { within = 1.5 } = {}) {
  const [x, y] = [envelopeUnit(a.env), envelopeUnit(b.env)];
  const step = a.env.step;
  if (Math.abs(step - b.env.step) > 1e-6) return null;
  const mid = Math.round((a.start - b.start) / step); const reach = Math.round(within / step); const least = Math.round(3 / step);
  const at = [];
  for (let k = mid - reach; k <= mid + reach; k += 1) {
    const lo = Math.max(0, -k); const hi = Math.min(x.length, y.length - k);
    if (hi - lo < least) { at.push(null); continue; }
    let s = 0; let xx = 0; let yy = 0;
    for (let i = lo; i < hi; i += 1) { const u = x[i]; const v = y[i + k]; s += u * v; xx += u * u; yy += v * v; }
    at.push({ k, r: xx > 0 && yy > 0 ? s / Math.sqrt(xx * yy) : 0, n: hi - lo });
  }
  let best = null;
  at.forEach((p, i) => { if (p && (!best || p.r > at[best].r)) best = i; });
  if (best === null) return null;
  const p = at[best];
  const next = Math.max(0, ...at.filter((q, i) => q && Math.abs(i - best) > 4).map((q) => q.r));
  const [l, c, h] = [at[best - 1]?.r, p.r, at[best + 1]?.r];
  const fine = Number.isFinite(l) && Number.isFinite(h) && l - 2 * c + h < -1e-9 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - h)) / (l - 2 * c + h))) : 0;
  return { add: (p.k + fine) * step - (a.start - b.start), r: p.r, z: p.r * Math.sqrt(p.n / 1.5), next, common_s: p.n * step };
}
// A pair is taken to have heard the same when it is this far above chance and no other place near is as good.
export const heardTheSame = (m) => !!m && m.z >= 4.5 && m.r >= 0.2 && m.r >= 1.2 * m.next;

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

// ---------- a camera, day by day ----------

// The clips of a camera laid on the settled ones with a difference: how many lie beside one for long enough to
// hear the same, how many of those did, and the difference those give in the middle.
function checked(mine, others, add) {
  let of = 0; const agree = []; let best = 0;
  for (const m of mine) {
    const a = { start: m.start + add, env: m.env };
    const end = a.start + m.env.len * m.env.step;
    for (const b of others) {
      if (b.start >= end) break;
      if (Math.min(end, b.start + b.env.len * b.env.step) - Math.max(a.start, b.start) < 5) continue;
      of += 1;
      const at = meet(a, b, { within: 2.5 });
      if (heardTheSame(at)) { agree.push(add + at.add); best = Math.max(best, at.z); }
    }
  }
  if (!agree.length) return { add, pairs: 0, of, best: 0 };
  const mid = median(agree);
  const same = agree.filter((x) => Math.abs(x - mid) <= 1.5);
  return { add: median(same), pairs: same.length, of, best };
}

const isSure = (c, least) => (c.pairs >= least && c.pairs * 4 >= c.of) || c.best >= ALONE;

// mine, others as above, others in the order of their times; order: every day the camera filmed on. Returns Map of a day to { add, pairs, of,
// from }, from being 'sound', or 'near' for a day that has the difference of the days beside it; or null.
function* dayByDay(mine, others, order) {
  const byDay = new Map(order.map((d) => [d, []]));
  for (const m of mine) byDay.get(m.day).push(m);
  const found = new Map();
  const take = (day, d, least) => { const c = checked(byDay.get(day), others, d.add); if (isSure(c, least)) found.set(day, { ...c, from: 'sound' }); };
  for (const day of order) { const d = yield* differenceSteps(byDay.get(day), others); if (d?.score >= ENOUGH / 2) take(day, d, isClear(d) ? 2 : 3); }
  if (!found.size && order.length > 1) {
    const d = yield* differenceSteps(mine, others); const c = isClear(d) ? checked(mine, others, d.add) : null;
    if (c && isSure(c, 2)) for (const day of order) take(day, { add: c.add }, 1);
  }
  if (!found.size) return null;
  // The other days: near the difference of the days beside them, where little is left to choose from.
  for (const [i, day] of order.entries()) {
    if (found.has(day)) continue;
    const heard = (x) => found.get(x)?.from === 'sound';
    const side = [order.slice(0, i).reverse().find(heard), order.slice(i + 1).find(heard)].filter(Boolean).map((x) => found.get(x).add);
    const near = []; for (const around of side) near.push(yield* differenceSteps(byDay.get(day), others, { around, half: 30 }));
    const tried = near.filter((d) => d && d.score >= ENOUGH_NEAR && d.score >= CLEARER * d.next).sort((a, b) => b.score - a.score)[0];
    if (tried) take(day, tried, 1);
    if (!found.has(day) && (side.length === 1 || Math.abs(side[0] - side[1]) <= SAME_SETTING_S * 3)) {
      const add = side.reduce((x, y) => x + y, 0) / side.length;
      found.set(day, { add, pairs: 0, of: checked(byDay.get(day), others, add).of, from: 'near' });
    }
  }
  return found;
}
// The days of a camera as the settings of its clock: each { from_day, to_day, adds, pairs, of }.
function settingsOf(days) {
  const out = [];
  for (const day of [...days.keys()].sort()) {
    const d = days.get(day); const last = out.at(-1);
    if (last && Math.abs(last.adds.at(-1) - d.add) <= Math.max(SAME_SETTING_S, RUNS_S * ((Date.parse(day) - Date.parse(last.to_day)) / 86400000))) { last.to_day = day; last.adds.push(d.add); last.pairs += d.pairs; last.of += d.of; } else out.push({ from_day: day, to_day: day, adds: [d.add], pairs: d.pairs, of: d.of });
  }
  return out;
}

// Most cameras write when a clip began, some when its file was closed, and nothing says which. So a camera is
// read both ways, and beside one that nothing is known of yet all four ways: refs, each { others, end }. A
// wrong reading is off by the length of each clip, so it fits only a few pairs, and other ones every day: the
// one that fits most pairs with the fewest settings of the clock stands. When a clip began stands unless
// another says clearly more, as two clips of about one length fit every way.
function* daysOf(cam, refs) {
  const order = [...new Set(cam.list.map((c) => c.day))].sort();
  const ended = cam.heard.map((c) => ({ ...c, start: c.start - c.dur }));
  let plain = null; let other = null;
  for (const ref of refs) for (const end of [false, true]) {
    const days = yield* dayByDay(end ? ended : cam.heard, ref.others, order);
    if (!days) continue;
    const settings = settingsOf(days); const pairs = settings.reduce((x, s) => x + s.pairs, 0);
    const it = { days, settings, end, refEnd: ref.end, pairs, worth: pairs - settings.length + 1 };
    if (!end && !ref.end) plain = it;
    else if (pairs >= 3 && (!other || it.worth > other.worth)) other = it;
  }
  return other && (!plain || other.worth > plain.worth * 1.25) ? other : plain;
}

const FEW = 3;
// The other cameras held against one, each in turn, and against those that were settled before it. settled gets
// the start of every clip that could be placed; returns what there is to say of each camera by name, the first
// of them the one the others are held against.
function* heldAgainst(first, rest, settled) {
  const out = new Map([[first.cam, { camera: first.cam, clips: first.list.length, state: 'reference' }]]);
  for (const c of first.list) settled.set(c.asset, c.start);
  const firsts = (end) => first.heard.map((c) => ({ start: c.start - (end ? c.dur : 0), env: c.env })).sort((a, b) => a.start - b.start);
  let refs = [{ others: firsts(false), end: false }, { others: firsts(true), end: true }];
  let left = rest.filter((c) => c.heard.length);
  for (let more = first.heard.length > 0; more && left.length;) {
    more = false;
    for (const cam of left) {
      const told = yield* daysOf(cam, refs);
      if (!told) continue;
      const { days, settings, end, refEnd } = told;
      if (refEnd) {
        out.get(first.cam).writes = ENDED;
        for (const c of first.list) settled.set(c.asset, c.start - c.dur);
      }
      for (const c of cam.list) if (days.has(c.day)) settled.set(c.asset, c.start + days.get(c.day).add - (end ? c.dur : 0));
      refs = [{ others: [...refs.find((x) => x.end === refEnd).others, ...cam.heard.filter((c) => settled.has(c.asset)).map((c) => ({ start: settled.get(c.asset), env: c.env }))].sort((a, b) => a.start - b.start), end: false }];
      const agrees = settings.every((s) => s.adds.every((x) => Math.abs(x) <= AGREES_S));
      out.set(cam.cam, { camera: cam.cam, clips: cam.list.length, state: agrees ? 'agrees' : 'set', ...(end ? { writes: ENDED } : {}), pairs: told.pairs, of: settings.reduce((x, s) => x + s.of, 0), settings: settings.map(({ adds, ...s }) => ({ ...s, add_s: median(adds), least_s: Math.min(...adds), most_s: Math.max(...adds) })) });
      left = left.filter((x) => x !== cam);
      more = true;
    }
  }
  return out;
}

// clips: { asset, cam, day, start, dur, env (or null), zone, loose }, start in seconds as the camera wrote it,
// zone true where that time names its time zone, loose true where it is only the time its file was last
// written. Returns { cameras, timeOf }: cameras in the order they were settled, each { camera, clips, state,
// writes, against, ... }, writes being there where it writes when a clip ended, with state one of
//   reference  the clock the others are held against: one that wrote its times into its clips, whose times name
//              their zone, or with most clips
//   agrees     within two seconds of it
//   set        put right; settings: one entry for each time the clock was set, { from_day, to_day, add_s, pairs, of }
//   unplaced   why: no_sound (no curve to compare) or nothing_shared (no difference its pairs agree on)
// against is the reference its clock is held against: cameras that shared nothing with the first one may
// have shared something with each other, and then there is a reference for those as well.
// timeOf(clip) is the settled start of a clip, or null where its camera could not be placed, or a day of it
// that lies between two settings of its clock and has no pair to tell which.
// In steps, a clip at a time, as thousands of clips take many seconds.
export function clocksOf(clips) { return inOne(clocksSteps(clips)); }
export function* clocksSteps(clips) {
  const by = new Map();
  for (const c of clips) { if (!by.has(c.cam)) by.set(c.cam, []); by.get(c.cam).push(c); }
  const cams = [...by].map(([cam, list]) => ({ cam, list: list.sort((a, b) => a.start - b.start || (a.asset < b.asset ? -1 : 1)), heard: list.filter((c) => c.env), zoned: list.filter((c) => c.zone).length * 2 > list.length, loose: list.filter((c) => c.loose).length * 2 > list.length }));
  cams.sort((a, b) => Number(b.heard.length > 0) - Number(a.heard.length > 0) || Number(a.loose) - Number(b.loose) || Number(b.zoned) - Number(a.zoned) || b.list.length - a.list.length || (a.cam < b.cam ? -1 : 1));
  const settled = new Map();
  const cameras = [];
  const none = [];
  for (let left = cams; left.length;) {
    const [first, ...rest] = left;
    const own = new Map();
    const main = !cameras.length;
    const out = main || first.heard.length >= FEW ? yield* heldAgainst(first, rest, own) : new Map();
    if (main || out.size > 1) {
      for (const [asset, at] of own) settled.set(asset, at);
      cameras.push(...[...out.values()].map((c) => ({ ...c, against: first.cam })));
      left = rest.filter((c) => !out.has(c.cam));
    } else { none.push({ camera: first.cam, clips: first.list.length, state: 'unplaced', why: first.heard.length ? 'nothing_shared' : 'no_sound' }); left = rest; }
  }
  return clocksFrom({ cameras: [...cameras, ...none], at: settled });
}
// The same from what was kept of it: at, the settled start of each clip by its name.
export const clocksFrom = ({ cameras, at }) => ({ cameras, at, timeOf: (c) => at.get(c.asset) ?? null });
