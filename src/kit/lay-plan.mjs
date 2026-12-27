// Where the cuts of a story lie, for `cut0 kit lay`: how long each shot stands, so that every cut is on a beat, what has to
// land lands, no sentence is cut and the whole is as long as was asked. Pure sums over seconds: it knows no clip, no file and
// no frame. Of all the ways to cut on the beats it takes the one that is nearest to what was said, all shots weighed at once.
// What cannot be had is given up for the least harm and never in silence: what is off is in what it gives back.

const EPS = 1e-6;
const FAR = 30; // what it costs to give up a wish that was said, against 1 for a shot of 2.7 times its length
const PAST = [0.05, 0.25]; // and to play more of a clip than was named: for that at all, and for every second of it
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r3 = (x) => Math.round(x * 1000) / 1000;

// ---------- the song under it ----------

// spans: [{ from, to, at }], seconds of the song that are played from second `at` of the film on.
export const songAt = (spans, film) => { const s = spans.find((x) => film >= x.at - EPS && film < x.at + x.to - x.from - EPS) ?? null; return s ? s.from + film - s.at : null; };
export const filmAt = (spans, song) => { const s = spans.find((x) => song >= x.from - EPS && song <= x.to + EPS); return s ? s.at + song - s.from : null; };

// Every place a cut may be at, in order: [{ t, on }], on: bar, beat, free (no beat is heard there) or edge.
export function gridOf(spans, song, { start = 0, end, fine = 0.1, also = [] }) {
  const at = new Map();
  const add = (t, on) => { if (t < start - EPS || t > end + EPS) return; const k = Math.round(t * 1000); const was = at.get(k); if (!was || on === 'bar') at.set(k, { t, on: was && on !== 'bar' ? was.on : on }); };
  for (const s of spans) {
    for (const [list, on] of [[song?.bars ?? [], 'bar'], [song?.beats ?? [], 'beat']]) for (const t of list) if (t >= s.from - EPS && t <= s.to + EPS) add(s.at + t - s.from, on);
  }
  const beats = [...at.values()].sort((a, b) => a.t - b.t);
  // Where no beat is heard for longer than two bars, or there is no song, a cut may be anywhere.
  const open = beats.length ? Math.max(4, (song?.beat_s ?? 0.5) * 9) : 0; let from = start;
  for (const t of [...beats.map((b) => b.t), end]) { if (t - from > open) for (let x = from + fine; x < t - fine / 2; x += fine) add(r3(x), 'free'); from = t; }
  for (const t of [start, end, ...also]) { const near = beats.find((b) => Math.abs(b.t - t) < 0.002); if (!near) add(t, 'edge'); }
  return [...at.values()].sort((a, b) => a.t - b.t);
}

// ---------- the cuts ----------

// How long each shot is to stand: as was said, and the others by their share of what is left. Where no length is given for the
// whole, a share is a length. items: [{ want } or { share }, min, max, most]. most: what there is of it beyond what was named,
// which is only taken where all that was named is too little.
export function wantsOf(items, long) {
  const of = shared(items, long); if (long === null || of.reduce((n, w) => n + w, 0) > long - 0.01 || !items.some((x) => x.most > x.max)) return of;
  return shared(items.map((x) => (x.most > x.max && (x.want ?? null) === null ? { ...x, min: x.max, max: x.most } : x)), long);
}
function shared(items, long) {
  const of = items.map((x) => x.want ?? null); const free = new Set(of.map((_, i) => i).filter((i) => of[i] === null));
  let left = long === null ? null : long - of.reduce((n, w) => n + (w ?? 0), 0);
  // One that cannot be so long or so short takes what it can, and the others share again.
  for (let held = true; held && free.size;) {
    const by = left === null ? 1 : left / [...free].reduce((n, i) => n + items[i].share, 0); held = false;
    const off = [...free].map((i) => { const w = by * items[i].share; return { i, w: clamp(w, items[i].min, items[i].max), d: clamp(w, items[i].min, items[i].max) - w }; }).filter((x) => Math.abs(x.d) > EPS); const side = Math.sign(off.reduce((n, x) => n + x.d, 0)) || 1;
    if (left !== null) for (const x of off) if (Math.sign(x.d) === side) { of[x.i] = x.w; left -= x.w; free.delete(x.i); held = true; }
    if (!held) for (const i of free) of[i] = clamp(by * items[i].share, items[i].min, items[i].max);
  }
  return of.map((w, i) => Math.max(0.2, w ?? items[i].min));
}

// How far a shot from p to q is off where it is to land, before it or after it. land: { in } or { out }, the seconds of the film its first picture
// or its end may be at, or { at, back, fore }: those of which one has to lie in it, with at most so much before and after it.
const offOf = (l, p, q, t) => (l.in !== undefined ? Math.abs(p - t) : l.out !== undefined ? Math.abs(q - t) : Math.max(0, t - l.back - p, p - (t - l.least), t + l.least - q, q - (t + l.fore)));
const landsAt = (l) => [l.in ?? l.out ?? l.at].flat();
const meets = (l, p, q) => landsAt(l).reduce((best, t) => { const off = offOf(l, p, q, t); return best && best.off <= off ? best : { t, off }; }, null);

// What one shot from p to q costs.
function costOf(x, want, p, q, on) {
  const d = q - p; let c = (x.weight ?? 1) * Math.log(d / want) ** 2;
  if (d < x.min - 0.002) c += FAR * (1 + (x.min - d) / x.min);
  const most = Math.max(x.max, x.most ?? 0); if (d > x.max + 0.002) c += PAST[0] + PAST[1] * (d - x.max) + 4 * Math.log(d / x.max) ** 2; if (d > most + 0.002) c += FAR * (1 + (d - most) / most) + 20 * (d - most); // a picture that stands still
  const l = x.land;
  if (l) {
    const { t, off } = meets(l, p, q);
    // A wish that is missed is missed: by how much matters less and less.
    if (off > 0.002) c += 2 * FAR + 20 * Math.min(1, off) + 4 * Math.log1p(off);
    // What lands in the middle of a shot is seen coming, and seen on for longer than that.
    else if (l.at !== undefined) c += 0.5 * ((t - p) / d - 0.35) ** 2;
  }
  return c + on;
}

// items: [{ want, share, weight, min, max, land }]. end: a second, or { near, within } where it may lie on the best beat near it, or
// null where the shots decide. cuts: 'bar' keeps the cuts on bars. limit: what costs that much is not looked for. Gives { at: [start, ..., end], cost } or null.
// All of cut0 stands still while something is worked out for an agent's tool, so what may take seconds gives way to the rest now and then.
let since = 0; const tooLong = () => performance.now() - since > 25; const giveWay = async () => { await new Promise((go) => { setImmediate(go); }); since = performance.now(); };

export async function cutsFor(items, grid, { start = 0, end = null, cuts = null, offBar = 0.06, limit = Infinity, known = new Map() }) {
  if (!items.length) return { at: [start], cost: 0 };
  const long = end === null ? null : (end.near ?? end) - start; const wants = wantsOf(items, long);
  const all = grid.filter((g) => g.t >= start - EPS); const first = all.findIndex((g) => Math.abs(g.t - start) < 0.002); if (first < 0) return null;
  const by = { bar: 0, edge: 0.02, free: 0, beat: cuts === 'bar' ? 1.5 : offBar };
  // A long film without a song has thousands of places for every cut. What a length costs at the least, to a thousandth of a second, is written
  // down once for each shot, so that only what can still be the best is weighed.
  const n = all.length; const at_s = Float64Array.from(all, (g) => g.t); const on = Float64Array.from(all, (g) => by[g.on]); const goal = end === null ? null : end.near ?? end; const within = end === null ? 0 : end.within ?? 0.002;
  const most = items.map((x, i) => Math.max(wants[i] * 4, x.max === Infinity ? 0 : Math.min(x.max * 1.5, wants[i] * 6), 8));
  const least = items.map((x, i) => { const w = x.weight ?? 1; const k = `${w} ${wants[i]} ${x.min} ${most[i]}`; if (!known.has(k)) known.set(k, { w, want: wants[i], min: x.min, of: new Float64Array(Math.ceil(most[i] * 1000) + 2).fill(-1) }); return known.get(k); });
  const atLeast = (x, ms) => { const d = Math.max(ms, 0.5) / 1000; const near = d < x.want ? Math.min(x.want, d + 0.0006) : Math.max(x.want, d - 0.0006); return (x.of[ms] = x.w * Math.log(near / x.want) ** 2 + (d + 0.0006 < x.min - 0.002 ? FAR : 0)); };
  // The least that the shots from one on can cost together.
  const rest = new Float64Array(items.length + 1); for (let i = items.length - 1; i >= 0; i--) { const x = least[i]; rest[i] = rest[i + 1] + (end !== null && i === items.length - 1 || x.want >= x.min - 0.0026 ? 0 : Math.min(FAR, x.w * Math.log((x.min - 0.0026) / x.want) ** 2)); }
  // over: how much more than the best so far a way may cost to be followed; top: what no way may cost.
  const run = async (over, top) => {
    let now = new Float64Array(n).fill(Infinity); now[first] = 0; let [lo, hi] = [first, first]; const from = [];
    for (const [i, x] of items.entries()) {
      const next = new Float64Array(n).fill(Infinity); const back = new Int32Array(n).fill(-1); const ends = end !== null && i === items.length - 1; let [a, b] = [n, -1];
      let low = Infinity; for (let p = lo; p <= hi; p++) if (now[p] < low) low = now[p];
      for (let p = lo; p <= hi; p++) {
        const was = now[p]; if (was > low + over || was + rest[i] >= top) continue; if (tooLong()) await giveWay();
        for (let q = p + 1; q < n; q++) {
          const d = at_s[q] - at_s[p]; if (d > most[i] && !ends) break; if (ends && at_s[q] < goal - within) continue;
          if (!ends) { const ms = Math.round(d * 1000); const by_ms = least[i].of[ms]; if (was + (by_ms < 0 ? atLeast(least[i], ms) : by_ms) + on[q] >= next[q]) continue; }
          let c = was + costOf(x, wants[i], at_s[p], at_s[q], ends ? 0 : on[q]);
          if (ends) { const off = Math.abs(at_s[q] - goal); if (off > within) continue; c += end.within ? 0.6 * (off / within) ** 2 + on[q] : 0; }
          if (c < next[q]) { next[q] = c; back[q] = p; if (q < a) a = q; if (q > b) b = q; }
        }
      }
      if (b < 0) return null; from.push(back); now = next; [lo, hi] = [a, b];
    }
    let best = lo; for (let q = lo; q <= hi; q++) if (now[q] < now[best]) best = q;
    if (!(now[best] < top)) return null;
    const at = []; for (let q = best, i = items.length - 1; i >= 0; q = from[i][q], i--) at.unshift(all[q].t);
    return { at: [start, ...at], cost: now[best], wants };
  };
  // First one good way, then all that could be better than it.
  const good = n > 400 ? await run(2, limit) : null; return run(Infinity, good ? Math.min(limit, good.cost + 1e-9) : limit);
}

// The voices that run on under the shots after theirs: each has to be over before the next begins, or before the end. under: [{ from,
// to, long }]: from the start of shot `from` to the start of shot `to` there have to be so many seconds.
export async function cutsUnder(items, grid, o, under = []) {
  let list = items; let best = null;
  for (let turn = 0; turn < 6; turn++) {
    best = await cutsFor(list, grid, o); if (!best) return null;
    const short = under.map((u) => ({ ...u, has: best.at[u.to] - best.at[u.from] })).filter((u) => u.has < u.long - 0.01);
    if (!short.length) return best;
    list = list.map((x, i) => { const u = short.find((s) => i >= s.from && i < s.to); if (!u) return x; const d = best.at[i + 1] - best.at[i]; const min = Math.min(x.max, (d * u.long) / u.has + 0.02 * (turn + 1)); return min > x.min ? { ...x, min, want: Math.max(x.want ?? 0, min) } : x; });
  }
  return best;
}

// ---------- the song and the cuts at once ----------

const nearest = (list, t) => list.reduce((b, x) => (Math.abs(x - t) < Math.abs(b - t) ? x : b), list[0] ?? t);
// The ways a song can lie under a stretch: [{ spans, long, cost, joins }]. asks: from_s, big_s, own_end, as the story says them; joined: ways to end
// with the song that are joined where its music comes again (song-ways.mjs). Only without one of these is it joined at the bar that gives the length.
export function songWays(song, long, asks = {}) {
  const ways = [...(asks.joined ?? [])]; const end = song.ends_s; const bars = song.bars.length ? song.bars : [song.begins_s]; const big = song.places.big[0] ?? null;
  const starts = asks.from_s !== undefined ? [asks.from_s] : asks.big_s !== undefined && big !== null ? [big - asks.big_s] : null;
  const good = (t, list) => list.some((x) => Math.abs(x - t) < (song.beat_s ?? 0.5) * 0.6);
  const onsets = song.sections.map((s) => s.from_s);
  const begin = (t) => (starts ? 0 : t <= Math.max(song.begins_s, bars[0]) + 0.05 ? 0 : good(t, onsets) ? 0.15 : good(t, song.leave_at) ? 0.25 : bars.some((x) => Math.abs(x - t) < 0.03) ? 0.4 : 0.7);
  // So that it ends with a song of which no bar is known, it begins that much before its end.
  const to_end = asks.own_end && !song.bars.length && !asks.joined?.length && end > long ? [end - long] : [];
  // The beginning of the song itself, before its first bar, is a place to begin too, and so is a beat just before what the first shot has to land on.
  const near = (asks.keep ?? []).flatMap((k) => song.beats.filter((t) => t < k && t > k - 2 * (song.beat_s ?? 0.5) * song.meter));
  for (const from of starts ?? [...new Set([0, ...bars.filter((t) => t < end - 4), ...near, ...to_end])]) {
    if (from < -0.3) { if (asks.joined?.length) continue; ways.push({ spans: [{ from: 0, to: Math.min(end, long + from), at: -from }], long, cost: 3, late: -from }); continue; }
    const s = Math.max(0, from); const rest = end - s;
    if (asks.own_end) {
      if (Math.abs(rest - long) <= 1.3) { ways.push({ spans: [{ from: s, to: end, at: 0 }], long: rest, fixed: true, cost: begin(s) }); continue; }
      if (rest < long) { ways.push({ spans: [{ from: s, to: end, at: 0 }], long: rest, fixed: true, cost: begin(s) + (long - rest) * 0.5, short: long - rest }); continue; }
      if (asks.joined?.length) continue;
      // It is cut out in the middle, a whole number of bars, where it is as loud before as after.
      const bar = (song.beat_s ?? 0.5) * song.meter;
      for (const n of [Math.floor((rest - long) / bar), Math.ceil((rest - long) / bar)]) {
        if (n < 1) continue;
        for (const j of bars) {
          const to = nearest(bars, j + n * bar); if (j < s + 2 * bar || to > end - 2 * bar || Math.abs(to - j - n * bar) > 0.08) continue;
          const holds = asks.keep?.some((t) => t > j - 0.5 && t < to + 0.5); if (holds) continue;
          // Joined before the big moment, that comes as much sooner than the story says; cut out, it does not come.
          const sooner = asks.big_s !== undefined && big !== null && to <= big + 0.02 ? to - j : 0; if (asks.big_s !== undefined && big !== null && big > j - 0.5 && big < to - 0.02) continue;
          const gap = Math.abs((asks.loud?.(j - 2.5, j) ?? 0) - (asks.loud?.(to - 2.5, to) ?? 0)) + Math.abs((asks.loud?.(j, j + 2.5) ?? 0) - (asks.loud?.(to, to + 2.5) ?? 0));
          ways.push({ spans: [{ from: s, to: j, at: 0 }, { from: to, to: end, at: j - s }], long: rest - (to - j), fixed: true, cost: begin(s) + 0.5 + gap * 0.05 + (n % 4 ? 0.15 : 0) + (good(j, song.leave_at) || good(to, onsets) ? 0 : 0.2) + 0.3 * sooner, joins: [{ out_s: j, in_s: to, at: j - s }] });
        }
      }
      continue;
    }
    if (rest < long - 1.3) { if (starts || !s) ways.push({ spans: [{ from: s, to: end, at: 0 }], long, cost: 2 + begin(s), short: long - rest }); continue; }
    ways.push({ spans: [{ from: s, to: Math.min(end, s + long + 2), at: 0 }], long, cost: begin(s) + (Math.abs(rest - long) < 0.7 ? 0 : good(s + long, song.leave_at) ? 0.1 : 0.2) });
  }
  // Not over with it, where nothing else is left: better than no film.
  if (!ways.length && asks.own_end) return songWays(song, long, { ...asks, own_end: false });
  return ways.sort((a, b) => a.cost - b.cost);
}

// One stretch of the film under one song, or under none. items as cutsFor takes them, but that `on` says a place where a film second
// is not known yet: land { on, edge } or { on, back, fore, least }. long: seconds, or null. place(on, spans, long) gives the second of the stretch, or all of them where any will do: two shots on "a stop" are on two of them.
// Gives { at, way, cost, unmet: [index of an item whose place is nowhere] }.
export async function planStretch(items, { song = null, long = null, asks = {}, cuts = null, under = [], place, spans = null }) {
  const guess = long ?? wantsOf(items, null).reduce((a, b) => a + b, 0); const within = long === null ? null : Math.max(1.3, Math.min(2.6, long * 0.03));
  // Joined where its music comes again, where the story ends with it and it is longer than the pictures, or shorter than the length that was said.
  const big = song?.places.big[0]; const begins = asks.from_s ?? (asks.big_s !== undefined && big !== undefined ? big - asks.big_s : 0); const rest = (song?.ends_s ?? 0) - begins;
  if (song?.joined && asks.own_end && !spans && (rest > guess + 1.3 || begins < -0.3 || (long !== null && rest < guess - 1.3))) asks = { ...asks, joined: await song.joined({ long: guess, from_s: asks.from_s, big_s: asks.big_s, big, keep: asks.keep }) };
  // spans: the song lies there already, and only these shots are new.
  const ways = spans ? [{ spans, long: guess, fixed: long !== null, cost: 0 }] : song ? songWays(song, guess, asks) : [{ spans: [], long: guess, cost: 0 }]; let best = null;
  const at = (way) => { const unmet = []; const list = items.map((x, i) => { if (!x.land) return x; const { on, edge, ...l } = x.land; const t = place(on, way.spans, way.long); if (t === null || t.length === 0) { unmet.push(i); return { ...x, land: null }; } return { ...x, land: edge === 'in' ? { in: t } : edge === 'out' ? { out: t } : { at: t, ...l } }; }); return { list, unmet }; };
  const least = items.reduce((n, x) => n + x.min, 0); const known = new Map();
  for (const way of ways.slice(0, 80)) {
    if (best && way.cost >= best.cost) break;
    const { list, unmet } = at(way); const last = way.fixed ? way.long : Math.max(guess * (long === null ? 1.35 : 1) + (within ?? 0), long === null ? least + 1 : 0); const inIt = list.flatMap((x) => (x.land && x.land.at === undefined ? landsAt(x.land) : [])).filter((t) => t > EPS && t < last - EPS);
    // New shots that end after the last beat of the song that lies there are as long as was said.
    const past = spans && long === null && song && guess > Math.max(...way.spans.map((s) => s.at + (song.beats.findLast((b) => b <= s.to + EPS) ?? s.from) - s.from)) + song.beat_s;
    const grid = gridOf(way.spans, song, { end: last, also: [...inIt, ...(long !== null && !way.fixed && !song ? [long] : []), ...(past ? [guess] : [])] });
    const end = way.fixed ? way.long : long === null ? null : song ? { near: long, within } : long;
    const cut = await cutsUnder(list, grid, { end, cuts, known, limit: best && !under.length ? best.cost - way.cost - unmet.length * 3 * FAR : Infinity }, under); if (!cut) continue;
    const cost = way.cost + cut.cost + unmet.length * 3 * FAR; if (!best || cost < best.cost) best = { at: cut.at, wants: cut.wants, way, cost, unmet, list };
  }
  if (best) best.list = best.list.map((x, i) => (x.land ? { ...x, land: { ...x.land, [['in', 'out', 'at'].find((k) => x.land[k] !== undefined)]: meets(x.land, best.at[i], best.at[i + 1]).t } } : x));
  return best;
}
// ---------- which seconds of the clip ----------

// The first second of a clip that a shot of `long` seconds of it plays. x: { lo, hi, from, to, has, land_at, voice: { in, out, early, late } }, p and
// at: when the shot begins in the film and when its second land_at has to be seen.
export function sourceFor(x, long, { p = 0, at = null, speed = 1 } = {}) {
  const fit = (t) => clamp(t, x.lo, Math.max(x.lo, x.hi - long));
  if (x.land_at !== undefined && at !== null) return x.land_at - (at - p) * speed;
  if (x.voice) { const { in: a, out: b, early = 0, late = 0, lead = 0, tail = 0 } = x.voice; if (early) return a + early; if (x.from !== undefined) return fit(x.from); if (late) return clamp(b - late - long, x.lo, Math.max(x.lo, a - lead)); const slack = long - (b - a) - lead - tail; const t = a - lead - clamp(slack * 0.45, 0, 0.6); const at = Math.max(0, t + long > x.hi ? Math.min(t, Math.max(x.lo, x.hi - long)) : t);
    // Rather on the side of the words where somebody is in the picture.
    if (!x.near) return at; const [n0, n1] = [x.near[0], Math.max(x.near[1], b + tail)]; return at < n0 ? Math.max(at, Math.min(n0, a - lead, x.hi - long)) : at + long > n1 ? Math.min(at, Math.max(n0, x.lo, n1 - long)) : at; }
  if (x.has !== undefined) return fit(x.has - long * 0.45);
  if (x.from !== undefined) return fit(x.from);
  if (x.to !== undefined) return fit(x.to - long);
  return fit(x.best === undefined ? (x.lo + x.hi - long) / 2 : x.best - long / 2);
}
