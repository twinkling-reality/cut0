// The shape of a film, measured: how fast it is cut, how much moves in the pictures and how loud it is, all along it,
// and what those three together say of it: where it is at its highest, where it builds, where it rests and where it
// turns. Nothing here opens a file or asks the log: it is given numbers (film-shape-read.mjs reads them of a cut).
//
// Every claim is about this film only: high is high against the rest of it. A difference counts from a size that is
// seen or heard, and, for the cutting and the movement, only when the same shots in another order would hardly ever
// give as large a one. Where fewer than two of the three agree, or where two places are as high as each other, nothing
// is said: a film may have no such place, and that is not a fault. How often it is right about made-up films whose
// shape is known is in test/film-shape.test.mjs, and test/film-shape-made.mjs makes them.
//
// Where no shot is known (credits, a card, black) nothing is measured: the line has a hole there, a film that ends so ends
// for the measuring before it, and nothing is said of it.
//
// The three together are the curve of Hanjalic and Xu (2005), who draw how stirring a video is from its movement, its
// rate of cuts and its sound; the test against other orders is ours.
const round = (x, n = 2) => (Number.isFinite(x) ? Math.round(x * 10 ** n) / 10 ** n : null);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const sorted = (xs) => [...xs].sort((a, b) => a - b);
const at = (xs, p) => (xs.length ? xs[Math.round((xs.length - 1) * p)] : null);
export const median = (xs) => at(sorted(xs), 0.5);

export const SHAPE = Object.freeze({
  // A film is looked at every half second, over a stretch that holds nine of its shots: fewer say more of the one shot than
  // of the place. Never less or more than this, nor more than an eighth of the film.
  STEP_S: 0.5, WINDOW_SHOTS: 9, WINDOW_S: [8, 40], WINDOW_OF: 1 / 8,
  // The least a film needs for a shape to be asked of it.
  LEAST_S: 40, LEAST_SHOTS: 12,
  // The least difference between the low and the high places of a film that counts: 1.6 times as many cuts, 1.6 times
  // as much movement, 4 dB.
  LEAST: { cuts: Math.log2(1.6), moves: Math.log2(1.6), loud: 4 },
  ORDERS: 200, CHANCE: 0.98,
  HIGH: 0.7, CLEAR: 0.1, PEAK_OF: 0.3,
  BUILD: 0.4, BUILD_WINDOWS: 2, STEEP: 0.58, BACK: 0.3,
  REST: 0.3, TURN: 0.42,
  // Each of these is asked to be this many times what the line wanders for no reason (restless), where that is more.
  SURE: { CLEAR: 1.5, BUILD: 5, REST: 5, TURN: 5 },
  // How much better a change at one cut has to fit the shots around it than a slow one (as a logarithm of the odds).
  // Less is asked where something else changes at that cut too: the song, the place, the part.
  AT_ONCE: 5, AT_ONCE_WITH: 3, WITH_S: 1.5,
  // Quieter than this is as good as silent.
  SILENT: -50,
  // So long with no shot is a hole in the film and no pause between two of them; and no more than this much of a build or a rest.
  HOLE_S: 5, HOLE_OF: 0.25,
});
const NAMES = ['cuts', 'moves', 'loud'];

// The same numbers in the same order each time, so that a film reads the same twice.
export function seeded(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled(xs, random) {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

// ---------- along the film ----------

// What is counted along the film stands on a fine line of its own and is read off as means over a stretch: sums from the
// start make each mean cost the same, however long the stretch.
function sums(n, valueAt) {
  const total = new Float64Array(n + 1);
  const known = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const v = valueAt(i);
    const has = Number.isFinite(v);
    total[i + 1] = total[i] + (has ? v : 0);
    known[i + 1] = known[i] + (has ? 1 : 0);
  }
  return (a, b) => {
    const i = clamp(Math.round(a), 0, n); const j = clamp(Math.round(b), 0, n);
    const count = known[j] - known[i];
    return count > 0 ? (total[j] - total[i]) / count : NaN;
  };
}
// The shots of a film as one line, each share of a second belonging to the shot that shows there.
function line(shots, n, step, of) {
  const out = new Float64Array(n).fill(NaN);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) * step;
    while (k < shots.length - 1 && t >= shots[k].out_s) k++;
    if (t >= shots[k].in_s && t < shots[k].out_s) out[i] = of(shots[k], t);
  }
  return out;
}
// A shot of 2 seconds is half a cut a second.
const cutsLine = (shots, n, step) => line(shots, n, step, (s) => 1 / Math.max(0.04, s.out_s - s.in_s));

// The film along its length: { window_s, times, cuts, moves, loud }, the first two as how many times two (so that
// twice as fast is as far from the middle as half as fast), loud in dB.
//   shots: [{ in_s, out_s, moves }] in order; moves: how much the picture moves, one number or one for each second
//   loud:  { t0, step, values } of the whole film, or null
//   holes: [{ from_s, to_s }] where no shot is known, in order; what stands there as a shot is none
//   changes: [{ at_s, what }], what else changes and when, for where it turns
const movesAt = (s, t) => (Array.isArray(s.moves) ? s.moves[clamp(Math.floor(t - s.in_s), 0, s.moves.length - 1)] : s.moves);
const inHole = (holes, t) => holes.some((x) => t > x.from_s && t < x.to_s);
// What is not known between two places that are lies on the line from one to the other.
function joined(xs) {
  if (xs.every(Number.isFinite) || !xs.some(Number.isFinite)) return xs;
  const known = xs.flatMap((x, i) => (Number.isFinite(x) ? [i] : []));
  let k = 0;
  return xs.map((x, i) => {
    if (Number.isFinite(x)) return x;
    while (k < known.length - 1 && known[k + 1] < i) k++;
    const [a, b] = [known[k], known[k + 1] ?? known[k]];
    return i < a || a === b ? xs[a] : xs[a] + ((xs[b] - xs[a]) * (i - a)) / (b - a);
  });
}
function along({ duration_s, shots, loud, holes }, window, [from, to], step = 0.1) {
  const n = Math.max(1, Math.round(duration_s / step));
  const times = Array.from({ length: Math.floor((to - from) / SHAPE.STEP_S) + 1 }, (_, i) => Math.min(to, from + i * SHAPE.STEP_S));
  const over = (mean) => joined(times.map((t) => mean((t - window / 2) / step, (t + window / 2) / step)));
  const log = (xs) => xs.map((x) => (x > 0 ? Math.log2(x) : NaN));
  const known = shots.some((s) => Number.isFinite(movesAt(s, s.in_s)));
  const cuts = sums(n, ((l) => (i) => l[i])(cutsLine(shots, n, step)));
  const moves = known ? sums(n, ((l) => (i) => l[i])(line(shots, n, step, movesAt))) : null;
  const every = loud?.values?.length ? loud.step : null;
  const heard = every ? sums(n, (i) => { const t = (i + 0.5) * step; const v = holes.length && inHole(holes, t) ? NaN : loud.values[Math.floor((t - (loud.t0 ?? 0)) / every)]; return Number.isFinite(v) ? Math.max(SHAPE.SILENT, v) : NaN; }) : null;
  return { times, step, cuts: log(over(cuts)), moves: moves ? log(over(moves)) : null, loud: heard ? over(heard) : null, raw: { cuts, moves, loud: heard } };
}
// How the sound of a film ends, where it does not go out: how loud it still is at the end, and how much quieter that is than
// the loudest of the seconds before it. Null where it goes out, where it is too quiet at the end to be missed, or where
// the end was not heard. By what is measured alone: a sound may be meant to stop.
export const SOUND_END = Object.freeze({ OVER_S: 3.2, FELL_DB: 10, HEARD_DB: 30 });
export function soundEnd(loud, duration_s) {
  if (!loud?.values?.length) return null;
  const level = (from, to) => loud.values.filter((v, i) => { const t = (loud.t0 ?? 0) + i * loud.step; return t > from && t <= to && Number.isFinite(v); });
  // Each is measured over 0.4 s and stands at the middle of it, so the last one is up to 0.3 s before the end.
  const last = level(duration_s - 0.45, duration_s + 0.05);
  const before = level(duration_s - SOUND_END.OVER_S, duration_s + 0.05);
  const mid = spread(level(-1, duration_s + 1))?.mid;
  if (!last.length || before.length < 10) return null;
  const db = last.at(-1);
  const fell_db = Math.max(...before) - db;
  return fell_db >= SOUND_END.FELL_DB || db < mid - SOUND_END.HEARD_DB || db <= SHAPE.SILENT ? null : { at_s: duration_s, db: Math.round(db), fell_db: Math.round(fell_db) };
}
const spread = (xs) => { const s = sorted(xs.filter(Number.isFinite)); return s.length ? { low: at(s, 0.05), mid: at(s, 0.5), high: at(s, 0.95) } : null; };

// Whether the shots of a film, in another order, would give as large a difference: how many of the orders tried do.
function* byChance({ duration_s, shots }, window, name, size) {
  const random = seeded(shots.length);
  const step = SHAPE.STEP_S / 2;
  const n = Math.max(1, Math.round(duration_s / step));
  const lengths = shots.map((s) => ({ length: s.out_s - s.in_s, moves: Array.isArray(s.moves) ? mean(s.moves.filter(Number.isFinite)) : s.moves }));
  let as = 0;
  for (let k = 0; k < SHAPE.ORDERS; k++) {
    if (k % 10 === 9) yield;
    let t = 0;
    const other = shuffled(lengths, random).map(({ length, moves }) => ({ in_s: t, out_s: (t += length), moves }));
    const l = name === 'cuts' ? cutsLine(other, n, step) : line(other, n, step, movesAt);
    const over = sums(n, (i) => l[i]);
    const s = spread(Array.from({ length: Math.ceil(duration_s) }, (_, x) => { const v = over((x - window / 2) / step, (x + window / 2) / step); return v > 0 ? Math.log2(v) : NaN; }));
    if (s && s.high - s.low >= size) as++;
  }
  return as / SHAPE.ORDERS;
}
// How far the line of a film goes up and down for no reason but that no two shots are alike: by how much each shot differs
// from the one before it, over as many as a stretch holds there (a slow place holds few, and wanders more). In shares of
// how far that line goes in this film: { shot: of one shot, at: (i) => of the line at that place }.
const movesOf = (s) => { const m = Array.isArray(s.moves) ? mean(s.moves.filter(Number.isFinite)) : s.moves; return m > 0 ? Math.log2(m) : NaN; };
const lengthOf = (s) => -Math.log2(Math.max(0.04, s.out_s - s.in_s));
function restless(shots, window, sizes, cuts) {
  const step = (of) => { const xs = shots.map(of).filter(Number.isFinite); return Math.sqrt(mean(xs.slice(1).map((x, i) => (x - xs[i]) ** 2)) / 2); };
  const one = { cuts: () => step(lengthOf), moves: () => step(movesOf), loud: () => 1.5 };
  const names = Object.keys(sizes);
  const shot = Math.sqrt(names.reduce((sum, n) => sum + (one[n]() / sizes[n]) ** 2, 0)) / names.length;
  return { shot, at: (i) => shot / Math.sqrt(Math.max(1, window * 2 ** cuts[i])) };
}

// ---------- what it says ----------

// In steps, for whoever has others to answer meanwhile: it stops after each of them, and gives the shape at its end.
export const shapeOf = (film) => { const steps = shapeSteps(film); for (;;) { const { done, value } = steps.next(); if (done) return value; } };
export function* shapeSteps({ duration_s, shots: all, loud = null, changes = [], holes: every = [] }) {
  const holes = every.filter((x) => x.to_s - x.from_s >= SHAPE.HOLE_S);
  const shots = holes.length ? all.filter((s) => !inHole(holes, (s.in_s + s.out_s) / 2)) : all;
  // From its first shot to its last: what comes before and after them is no part of what is measured.
  const [head, tail] = [holes.find((x) => x.from_s < SHAPE.STEP_S), holes.find((x) => x.to_s > duration_s - SHAPE.STEP_S)];
  const span = [head ? Math.ceil(head.to_s / SHAPE.STEP_S) * SHAPE.STEP_S : 0, tail?.from_s ?? duration_s];
  const film = { duration_s, shots, loud, holes };
  const seen_s = span[1] - span[0] - holes.reduce((sum, x) => sum + Math.max(0, Math.min(x.to_s, span[1]) - Math.max(x.from_s, span[0])), 0);
  const window = Math.min(clamp((SHAPE.WINDOW_SHOTS * seen_s) / Math.max(1, shots.length), ...SHAPE.WINDOW_S), seen_s * SHAPE.WINDOW_OF);
  const none = (why) => ({ window_s: round(window, 1), step_s: SHAPE.STEP_S, line: [], measured: {}, highest: null, builds: [], rests: [], turns: [], why });
  if (!(seen_s >= SHAPE.LEAST_S) || shots.length < SHAPE.LEAST_SHOTS) return none(`A shape is measured of a film of ${SHAPE.LEAST_S} seconds and ${SHAPE.LEAST_SHOTS} shots or more.`);
  const film_ = along(film, window, span);
  const { times } = film_;
  const measured = {};
  const counts = {};
  for (const name of NAMES) {
    const s = film_[name] && spread(film_[name]);
    if (!s) continue;
    const size = s.high - s.low;
    const chance = name === 'loud' || size < SHAPE.LEAST[name] ? null : yield* byChance({ duration_s: seen_s, shots }, window, name, size);
    const differs = size >= SHAPE.LEAST[name] && (chance === null || chance <= 1 - SHAPE.CHANCE);
    measured[name] = { low: s.low, mid: s.mid, high: s.high, differs, chance };
    if (differs) counts[name] = film_[name].map((v) => (Number.isFinite(v) ? clamp((v - s.low) / size, -0.15, 1.15) : 0.5));
  }
  const which = Object.keys(counts);
  // The line that is drawn. What differs too little to count is not in it, unless nothing counts: then it is drawn by
  // what a real difference would be, and comes out as level as the film is.
  const drawn = which.length ? counts : Object.fromEntries(Object.entries(measured).map(([name, m]) => [name, film_[name].map((v) => 0.5 + clamp((v - m.mid) / (3 * SHAPE.LEAST[name]), -0.5, 0.5))]));
  const names = Object.keys(drawn);
  const line = times.map((_, i) => mean(names.map((n) => drawn[n][i])));
  const first = Math.round(span[0] / SHAPE.STEP_S);
  const whole = Array.from({ length: Math.floor(duration_s / SHAPE.STEP_S) + 1 }, (_, i) => { const v = line[i - first]; return v === undefined || inHole(holes, i * SHAPE.STEP_S) ? null : round(clamp(v, 0, 1), 3); });
  const told = { window_s: round(window, 1), step_s: SHAPE.STEP_S, line: whole, measured: said(measured), highest: null, builds: [], rests: [], turns: [], why: null };
  if (which.length < 2) {
    told.why = which.length ? `Only ${THING[which[0]]} differs from one place in the film to another by more than chance.` : 'No place in the film is cut faster, moves more or is louder than the others by enough to count.';
    return told;
  }
  const sure = restless(shots, window, Object.fromEntries(which.map((n) => [n, measured[n].high - measured[n].low])), film_.cuts);
  const of = { times, line, counts, which, window, span, film: film_, shots, sure, changes };
  const seen = (x) => holes.reduce((sum, h) => sum + Math.max(0, Math.min(h.to_s, x.to_s) - Math.max(h.from_s, x.from_s)), 0) <= (x.to_s - x.from_s) * SHAPE.HOLE_OF;
  yield;
  told.highest = highestOf(of);
  yield;
  told.builds = buildsOf(of).filter(seen);
  told.rests = restsOf(of).filter(seen);
  yield;
  told.turns = turnsOf(of);
  return told;
}
const THING = { cuts: 'how fast it is cut', moves: 'how much moves', loud: 'how loud it is' };
const said = (measured) => Object.fromEntries(Object.entries(measured).map(([name, m]) => [name, name === 'loud'
  ? { quiet_db: round(m.low, 1), mid_db: round(m.mid, 1), loud_db: round(m.high, 1), differs: m.differs }
  : { ...(name === 'cuts' ? { slow_shot_s: round(2 ** -m.low), mid_shot_s: round(2 ** -m.mid), fast_shot_s: round(2 ** -m.high) } : { times: round(2 ** (m.high - m.low), 1) }), differs: m.differs, ...(m.chance === null ? {} : { as_much_by_chance: round(m.chance) }) }]));

// The numbers of a stretch, against the middle of the film.
function numbers(of, a, b) {
  const { film, times } = of;
  const inside = (name) => mean(times.flatMap((t, i) => (t >= a && t <= b && Number.isFinite(film[name][i]) ? [film[name][i]] : [])));
  const mid = (name) => spread(film[name]).mid;
  const out = {};
  out.shot_s = round(2 ** -inside('cuts'), 1);
  if (film.moves) out.moves_times = round(2 ** (inside('moves') - mid('moves')), 1);
  if (film.loud) { out.db = round(inside('loud'), 1); out.over_mid_db = round(inside('loud') - mid('loud'), 1); }
  return out;
}
const stretch = (of, i, j) => ({ from_s: round(of.times[i], 1), to_s: round(of.times[j], 1) });

// Where all of it is at its highest: one place, and clearly higher than any other. It holds when any one of the three is
// left out, so that no single loud bang makes a peak of a slow stretch.
const least = (of, name, i) => Math.max(SHAPE[name], SHAPE.SURE[name] * of.sure.at(i));
function highestOf(of) {
  const { line, counts, which, window, span } = of;

  const peak = (xs) => xs.reduce((best, v, i) => (v > xs[best] ? i : best), 0);
  const far = Math.round((window * 1.5) / SHAPE.STEP_S);
  const top = peak(line);
  const clear = least(of, 'CLEAR', top);
  let [i, j] = [top, top];
  while (i > 0 && line[i - 1] >= line[top] - clear) i--;
  while (j < line.length - 1 && line[j + 1] >= line[top] - clear) j++;
  if ((j - i) * SHAPE.STEP_S > (span[1] - span[0]) * SHAPE.PEAK_OF) return null;
  // Another place as high, once the line has come down from this one.
  let [a, b] = [i, j];
  while (a > 0 && line[a - 1] >= line[top] - clear * 2) a--;
  while (b < line.length - 1 && line[b + 1] >= line[top] - clear * 2) b++;
  if (line.some((v, k) => (k < a || k > b) && v > line[top] - clear)) return null;
  const agree = which.filter((n) => counts[n][top] >= SHAPE.HIGH);
  if (agree.length < 2) return null;
  if (which.length > 2 && which.some((left) => { const rest = which.filter((n) => n !== left); const p = peak(line.map((_, k) => mean(rest.map((n) => counts[n][k])))); return p < i - far || p > j + far; })) return null;
  // Of those, which are at their own highest there too.
  const half = Math.round(far / 3);
  const most = agree.filter((n) => { const p = peak(counts[n]); return p >= i - half && p <= j + half; });
  return { at_s: round(of.times[top], 1), ...stretch(of, i, j), by: agree, most, numbers: numbers(of, of.times[i], of.times[j]) };
}

// Where it rises over a long way: from a low place to a high one, seldom going back, and not all in one jump.
function buildsOf(of) {
  const { line, counts, which, window, times } = of;
  const by = Math.max(1, Math.round(window / 4 / SHAPE.STEP_S));
  const spots = [];
  for (let i = 0; i < line.length; i += by) spots.push(i);
  if (spots.at(-1) !== line.length - 1) spots.push(line.length - 1);
  const long = Math.ceil((window * SHAPE.BUILD_WINDOWS) / (by * SHAPE.STEP_S));
  const jump = Math.max(1, Math.round((window * 1.25) / (by * SHAPE.STEP_S)));
  const best = (a, b) => {
    let found = null;
    for (let i = a; i <= b; i++) {
      let top = line[spots[i]]; let back = 0;
      for (let j = i + 1; j <= b; j++) {
        const v = line[spots[j]];
        back = Math.max(back, top - v); top = Math.max(top, v);
        const rise = v - line[spots[i]];
        if (v < top || rise < least(of, 'BUILD', spots[i]) || j - i < long || back > rise * SHAPE.BACK) continue;
        // A long way up counts for more than a short one of nearly the same height, but no flat start is added to it.
        const worth = rise - 0.005 * (j - i);
        if (!found || worth > found.worth) found = { i, j, rise, worth };
      }
    }
    return found;
  };
  const out = [];
  const look = (a, b) => {
    if (b - a < long) return;
    const f = best(a, b);
    if (!f) return;
    let steepest = 0;
    for (let k = f.i; k + 1 <= f.j; k++) steepest = Math.max(steepest, line[spots[Math.min(f.j, k + jump)]] - line[spots[k]]);
    // It starts where the line leaves the low place and ends where it comes to the high one.
    let [p, q] = [spots[f.i], spots[f.j]];
    const [low, high] = [line[p], line[q]];
    while (p < q && Math.min(...line.slice(p + 1, Math.min(q, p + 1 + (by * 4)))) <= low + f.rise * 0.1) p++;
    while (q > p && Math.max(...line.slice(Math.max(p, q - by * 4), q)) >= high - f.rise * 0.1) q--;
    const agree = which.filter((n) => counts[n][q] - counts[n][p] >= 0.3);
    if (steepest <= f.rise * SHAPE.STEEP && agree.length >= 2) {
      const edge = Math.min(window, (times[q] - times[p]) / 3);
      out.push({ ...stretch(of, p, q), by: agree, from: numbers(of, times[p], times[p] + edge), to: numbers(of, times[q] - edge, times[q]) });
    }
    look(a, f.i); look(f.j, b);
  };
  look(0, spots.length - 1);
  return out.sort((x, y) => x.from_s - y.from_s);
}

// Where it comes down between two higher places: a rest is one only when something came before it and goes on after it.
function restsOf(of) {
  const { line, counts, which, window, times } = of;
  const n = line.length;
  const before = new Float64Array(n); const after = new Float64Array(n);
  for (let i = 0, m = -1; i < n; i++) { m = Math.max(m, line[i]); before[i] = m; }
  for (let i = n - 1, m = -1; i >= 0; i--) { m = Math.max(m, line[i]); after[i] = m; }
  const deep = (i) => Math.min(before[i], after[i]) - line[i];
  const out = [];
  const taken = new Uint8Array(n);
  for (;;) {
    let low = -1;
    for (let i = 0; i < n; i++) if (!taken[i] && deep(i) >= least(of, 'REST', i) && (low < 0 || line[i] < line[low])) low = i;
    if (low < 0) break;
    const edge = line[low] + Math.max(0.1, deep(low) * 0.25);
    let [i, j] = [low, low];
    while (i > 0 && line[i - 1] <= edge) i--;
    while (j < n - 1 && line[j + 1] <= edge) j++;
    // What lies in the same dip is one rest, and is not found again.
    let [a, b] = [i, j];
    while (a > 0 && line[a - 1] <= line[low] + deep(low) * 0.8) a--;
    while (b < n - 1 && line[b + 1] <= line[low] + deep(low) * 0.8) b++;
    for (let k = a; k <= b; k++) taken[k] = 1;
    const agree = which.filter((m) => {
      const lows = mean(counts[m].slice(i, j + 1));
      return Math.max(...counts[m].slice(0, i + 1)) - lows >= 0.3 && Math.max(...counts[m].slice(j)) - lows >= 0.3 && lows <= 0.45;
    });
    if ((j - i) * SHAPE.STEP_S >= window * 0.6 && i > 0 && j < n - 1 && agree.length >= 2) out.push({ ...stretch(of, i, j), by: agree, depth: round(deep(low)), numbers: numbers(of, times[i], times[j]) });
  }
  return out.sort((x, y) => y.depth - x.depth).slice(0, 3).sort((x, y) => x.from_s - y.from_s);
}

// Where it changes at once and for long: at a cut, from one level to another that both hold for two stretches or more. A
// slow change over the same time has to fit the shots there clearly worse than a change at that cut does.
function turnsOf(of) {
  const { which, window, span, times, shots, film, sure, changes } = of;
  const long = window * 2;
  const step = film.step;
  const range = Object.fromEntries(which.map((n) => [n, spread(film[n])]));
  const value = { cuts: lengthOf, moves: movesOf, loud: (s) => film.raw.loud(s.in_s / step, s.out_s / step) };
  const strong = shots.map((s) => { const xs = which.map((n) => (value[n](s) - range[n].low) / (range[n].high - range[n].low)).filter(Number.isFinite); return xs.length ? mean(xs) : NaN; });
  const level = (n, a, b) => { const v = film.raw[n](a / step, b / step); return n === 'loud' ? v : v > 0 ? Math.log2(v) : NaN; };
  const change = (n, t) => (level(n, t, t + long) - level(n, t - long, t)) / (range[n].high - range[n].low);
  // How badly a change that takes `over` seconds around t fits the shots: what is left of them, squared.
  const left = (near, t, over) => {
    const xs = near.map(({ s }) => (over ? clamp(((s.in_s + s.out_s) / 2 - t) / over + 0.5, 0, 1) : s.in_s >= t - 0.001 ? 1 : 0));
    const ys = near.map(({ y }) => y);
    const [mx, my] = [mean(xs), mean(ys)];
    const sxx = xs.reduce((sum, x) => sum + (x - mx) ** 2, 0);
    const slope = sxx ? xs.reduce((sum, x, i) => sum + (x - mx) * (ys[i] - my), 0) / sxx : 0;
    return ys.reduce((sum, y, i) => sum + (y - my - slope * (xs[i] - mx)) ** 2, 0);
  };
  const found = [];
  for (const s of shots) {
    const t = s.in_s;
    if (t - span[0] < long || span[1] - t < long) continue;
    const by = which.map((n) => [n, change(n, t)]).filter(([, d]) => Number.isFinite(d));
    const all = mean(by.map(([, d]) => d));
    const place = Math.min(times.length - 1, Math.round((t - span[0]) / SHAPE.STEP_S));
    if (Math.abs(all) < least(of, 'TURN', place)) continue;
    const agree = by.filter(([, d]) => d * Math.sign(all) >= 0.3).map(([n]) => n);
    if (agree.length < 2) continue;
    const near = shots.flatMap((x, k) => (x.in_s >= t - long && x.out_s <= t + long && Number.isFinite(strong[k]) ? [{ s: x, y: strong[k] }] : []));
    if (near.length < 6) continue;
    const noise = 2 * Math.max(sure.shot, 0.05) ** 2;
    const slow = Math.min(...[1, 1.5, 2, 3, 4].map((k) => left(near, t, window * k)));
    const clearly = (slow - left(near, t, 0)) / noise;
    const beside = [...new Set(changes.filter((c) => Math.abs(c.at_s - t) <= SHAPE.WITH_S).map((c) => c.what))];
    if (clearly >= (beside.length ? SHAPE.AT_ONCE_WITH : SHAPE.AT_ONCE)) found.push({ at_s: t, all, clearly, by: agree, with: beside });
  }
  const out = [];
  for (const f of found.sort((a, b) => b.clearly - a.clearly)) {
    if (out.some((o) => Math.abs(o.at_s - f.at_s) < long)) continue;
    out.push({ at_s: round(f.at_s, 1), way: f.all > 0 ? 'up' : 'down', by: f.by, with: f.with, before: numbers(of, f.at_s - long, f.at_s - window / 2), after: numbers(of, f.at_s + window / 2, f.at_s + long) });
  }
  return out.slice(0, 3).sort((a, b) => a.at_s - b.at_s);
}
