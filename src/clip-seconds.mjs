// Which seconds of a clip would one take, who has a place of so many seconds for it? Not one strongest moment but a few
// pieces, each for a reason of its own that somebody who cuts would give: a movement begins, is at its strongest and is
// over in it, a sentence is whole, the camera has settled, somebody looks at the camera or comes in. Their edges lie where
// something begins or ends, never in the middle of a word or of a turn of the camera where that can be helped.
//
// Made from what was measured of the clip (clip-tracks.mjs) and what happens in it (clip-events.mjs), and from what was written
// of single seconds of it: where somebody looked and said when it happens, that is where a piece is looked for first. No clip is read
// and no model is asked for it, so it is told in a few thousandths of a second.
//
//   candidates(clip, seconds, place?) -> [{ from_s, to_s, for, why, at_s, sure, by, signs, worth }], the best first
//
//   clip    what readClip gives, or clipFrom(measured) of anything measured
//   seconds how long the place is
//   place   all of it may be missing: { used: [[from_s, to_s]] the film has of this clip already, goes_on: the second at which
//           the same clip ends right before this place, leads_to: the second at which it goes on right after it, most: 5, learnt: what
//           clip-learnt.mjs learned from the seconds that were taken in this film, may(from, to): whether a piece may lie there,
//           shows(from, to): how much of what is asked for is seen there, of which only the pieces with the most are given,
//           beside(from, to): how it stands beside the shots around the place, as more signs { name: 0 to 1 } }
//
// signs says of a piece, each from 0 to 1, what speaks for it and against it. What they count for by default is DEFAULTS;
// who has learned from a person's own cuts what they count for there (fits.mjs) gives weights of its own.
import { OWNER_READER as OWNER } from './footage/common.mjs';
import { STEP, FOLLOW, bin, calm, share, tracksOf } from './clip-tracks.mjs';
import { burstsOf, eventsOf } from './clip-events.mjs';
import { COUNTS, EVEN, bare, ranksOf } from './clip-ranks.mjs';
import { SHOTS } from './clip-cuts.mjs';
import { lookedBy, saidBy } from './happenings/store.mjs';
import { heardHeld, mutedBy, overlaps, underHold } from './holds.mjs';
import { newestRuns } from './newest.mjs';
import { createProjectContext } from './timeline-expand.mjs';

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const r2 = (x) => Math.round(x * 100) / 100;
const unit = (x) => Math.max(0, Math.min(1, x));
const mean = (row, a, b) => { let s = 0; let m = 0; for (let k = Math.max(0, a); k < Math.min(row.length, b); k++) if (num(row[k])) { s += row[k]; m++; } return m ? s / m : NaN; };
const inside = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));

// Before and after what happens one wants to see a little: how much, in seconds, and where in a piece its strongest instant is
// best, as a share of it.
const LEAD = 0.35; const TAIL = 0.5; const BEST_AT = 0.45;
// A camera that was just started or is about to be stopped is moved by the hand that does it.
const HAND = 0.4;

export const DEFAULTS = Object.freeze({
  act: 1.6, sound: 0.5, said: 1.1, laugh: 0.9, comes: 0.45, goes: 0.15, looks: 0.7, near: 0.35, settled: 0.45, turn: 0.35,
  people: 0.3, steady: 0.5, pretty: 0.4, light: 0.2, goes_on: 0.8,
  // How it stands beside the shots around the place, where whoever asks has a place (fits.mjs).
  runs_on: 0.6, same_spot: 0.6, other_size: 0.6, same_light: 0.6, same_person: 0.6, with_song: 0.6, follows: 0.6,
  cut_word: -1.4, cut_turn: -0.7, shakes: -1.2, soft: -0.6, dark: -0.5, idle: -0.5, rim: -0.3, used: -4,
});

// ---------- one clip ----------

// clip of what was measured: { dur, wide, measured: { frames, change, loud, sound, shots, follow }, said, closed: [[a, b]] that no
// piece may touch }.
export function clipFrom({ id = null, dur, wide = 16 / 9, measured = {}, said = [], named = [], closed = [] }) {
  const tr = tracksOf({ ...measured, said }, { dur, wide });
  const found = eventsOf(tr, said, closed);
  return { id, dur, wide, tracks: tr, ...found, named, closed, ...ready(tr) };
}
// What the signs of every piece are worked out from, once for a clip.
function ready(tr) {
  const { n } = tr;
  const shake = new Float32Array(n).fill(NaN);
  if (tr.fine) {
    const [x, y] = [calm(tr.x, 4), calm(tr.y, 4)];
    for (let k = 0; k < n; k++) if (num(x[k])) shake[k] = Math.hypot(tr.x[k] - x[k], (tr.y[k] - y[k]) / tr.wide) + 0.1 * Math.abs((tr.turn[k] || 0) - (tr.turn[k - 1] || 0));
  }
  const bursts = burstsOf(tr);
  const top = Math.max(0, ...bursts.map((b) => b.high));
  const face = new Float32Array(n); const straight = new Float32Array(n); const body = new Float32Array(n);
  for (const p of tr.people) {
    const k0 = Math.max(0, bin(p.t - tr.each / 2)); const k1 = Math.min(n, bin(p.t + tr.each / 2) + 1);
    const f = Math.max(0, ...p.f.map((b) => b[3])); const s = Math.max(0, ...p.f.filter((b) => Math.abs(b[4]) < 0.35 && Math.abs(b[5]) < 0.45).map((b) => b[3])); const h = Math.max(0, ...p.p.map((b) => b[3]), f * 3);
    for (let k = k0; k < k1; k++) { face[k] = f; straight[k] = s; body[k] = Math.min(1, h); }
  }
  return { shake: calm(shake, 3), bursts, top, face, straight, body, usual: { worth: share(tr.worth, 0.5), sharp: share(tr.sharp, 0.8), light: share(tr.light, 0.5) } };
}

// ---------- the signs of one piece ----------

export function signsOf(c, from, to, place = {}) {
  const tr = c.tracks; const L = to - from; const [a, b] = [bin(from), Math.max(bin(from) + 1, bin(to))];
  const s = {};
  // A movement of its own that is whole in it, its strongest instant neither at the start nor at the end.
  s.act = 0; let act = null;
  for (const x of c.bursts) {
    const [p, q, w] = [(x.peak + 0.5) * STEP, x.from * STEP, (x.to + 1) * STEP];
    if (p < from + Math.min(0.25, L * 0.12) || p > to - Math.min(0.35, L * 0.15)) continue;
    const whole = inside(from, to, q - LEAD, w + TAIL) / Math.min(L, w + TAIL - q + LEAD);
    const sits = 1 - Math.min(1, Math.abs((p - from) / L - BEST_AT) / 0.55) ** 2;
    const strong = c.top > 0 ? 0.35 + 0.65 * (x.high / c.top) : 0;
    const v = strong * (0.55 * whole + 0.45 * sits);
    if (v > s.act) { s.act = v; act = x; }
  }
  const evs = c.events.filter((e) => e.at_s >= from && e.at_s <= to);
  const mid = (t) => t > from + Math.min(0.3, L * 0.12) && t < to - Math.min(0.4, L * 0.2);
  s.sound = Math.max(0, ...evs.filter((e) => e.kind === 'a sound' && mid(e.at_s)).map((e) => e.sure));
  // A laugh with what was laughed at whole in it; without that it is half as good.
  s.laugh = Math.max(0, ...c.laughs.filter((l) => l.at > from + Math.min(0.8, L * 0.3) && l.at < to - Math.min(0.6, L * 0.25)).map((l) => l.sure * (num(l.from_before) && l.from_before >= from - 0.05 ? 1 : 0.5)));
  s.comes = Math.max(0, ...evs.filter((e) => e.kind === 'comes in' && e.at_s < from + L * 0.6).map((e) => e.sure));
  s.goes = Math.max(0, ...evs.filter((e) => e.kind === 'goes out' && e.at_s > from + L * 0.5).map((e) => e.sure));
  // What is said: a sentence whole in it, and none that it cuts off.
  s.said = 0; s.cut_word = 0; let line = null;
  for (const l of c.lines) {
    if (l.to <= from + 0.05 || l.from >= to - 0.05) continue;
    if (l.from >= from - 0.02 && l.to <= to + 0.02) { const v = unit(0.45 + (l.to - l.from) / Math.max(1.5, L) * 0.7) * (l.whole ? 1 : 0.5); if (v > s.said) { s.said = v; line = l; } } else s.cut_word = 1;
  }
  // The camera: it has just settled, it is led from its start to its end, or it is cut into while it is led.
  const led = c.led.map((r) => [r.from * STEP, (r.to + 1) * STEP, r]);
  // Up to a cut or to what is held back it was only seen to be led, and not to settle.
  s.settled = Math.max(0, ...led.map(([, z]) => (from >= z - 0.15 && from <= z + 1.2 && !crosses(c.closed, z - 0.35, from) && !crosses(tr.limits, z - 0.1, from) ? 1 - Math.max(0, from - z) / 2.4 : 0)));
  s.turn = Math.max(0, ...led.map(([q, z]) => (q >= from - 0.05 && z <= to + 0.05 ? unit((z - q) / (L * 0.6)) : 0)));
  const through = led.reduce((n, [q, z]) => n + inside(from, to, q, z), 0) / L;
  s.cut_turn = through > 0.85 ? 0.25 : unit(led.filter(([q, z]) => (q < from - 0.15 && z > from + 0.2) || (q < to - 0.2 && z > to + 0.15)).length);
  // Who is seen.
  s.looks = unit(mean(c.straight, a, b) * 6 || 0); s.near = unit(mean(c.face, a, b) * 5 || 0); s.people = unit(mean(c.body, a, b) * 1.6 || 0);
  // How it looks.
  const sh = mean(c.shake, a, b);
  s.shakes = num(sh) ? unit((sh - 0.035) / 0.1) : 0; const still = num(mean(tr.speed, a, b)) ? unit(1.3 - mean(tr.speed, a, b) / 0.07) : 0; s.steady = still * (num(sh) ? unit(1 - sh / 0.03) : 1);
  const w = mean(tr.worth, a, b); s.pretty = num(w) && num(c.usual.worth) ? unit(0.5 + (w - c.usual.worth) * 2.2) : 0.5;
  const sharp = mean(tr.sharp, a, b); s.soft = num(sharp) && c.usual.sharp > 0 ? unit((0.72 - sharp / c.usual.sharp) / 0.4) : 0;
  const li = mean(tr.light, a, b); s.dark = num(li) && num(c.usual.light) ? unit((Math.abs(li - c.usual.light) - 25) / 60) : 0; s.light = 1 - s.dark;
  // The camera that is left running, pointed at the ground or into a pocket: it swings, and nobody is in it any more.
  s.idle = !evs.some((e) => e.kind !== 'movement ends') && !s.said && !s.act ? 1 : 0;
  s.rim = c.dur > L + 1 ? unit((from < HAND ? 1 - from / HAND : 0) + (to > c.dur - HAND ? 1 - (c.dur - to) / HAND : 0)) : 0;
  s.used = Math.min(1, (place.used ?? []).reduce((n, [q, z]) => n + inside(from, to, q, z), 0) / L);
  // The clip can stand on both sides of the place: then it is the nearer of the two it joins.
  const on = num(place.goes_on) && from >= place.goes_on - 0.05 ? unit(1 - (from - place.goes_on) / 3) : 0; const leads = num(place.leads_to) && to <= place.leads_to + 0.05 ? unit(1 - (place.leads_to - to) / 3) : 0;
  s.goes_on = Math.max(on, leads);
  if (place.beside) Object.assign(s, place.beside(from, to));
  return { signs: s, act, line, leads: leads > on };
}
export const worthOf = (signs, weights = DEFAULTS) => { let v = 0; for (const k in weights) v += weights[k] * (signs[k] || 0); return v; };

// ---------- where a piece could begin ----------

// The starts that something in the clip gives, and between them one every fifth of a second.
function startsOf(c, L) {
  const last = c.dur - L; const out = new Set(); const put = (t) => { if (num(t) && t >= -0.35 && t <= last + 0.35) out.add(Math.round(Math.max(0, Math.min(last, t)) * 20) / 20); };
  for (let t = 0; t <= last + 1e-6; t += Math.max(0.2, c.dur / 400)) put(t);
  put(last);
  for (const x of c.bursts) { const [p, q, w] = [(x.peak + 0.5) * STEP, x.from * STEP, (x.to + 1) * STEP]; put(q - LEAD); put(p - L * BEST_AT); put(w + TAIL - L); put((q - LEAD + w + TAIL - L) / 2); }
  for (const l of c.lines) { put(l.from - 0.2); put(l.to + 0.3 - L); put((l.from + l.to - L) / 2); }
  for (const r of c.led) { put((r.to + 1) * STEP + 0.1); put(r.from * STEP - LEAD); put((r.to + 1) * STEP + TAIL - L); put(r.from * STEP - 0.1 - L); }
  for (const e of c.events) { if (e.kind === 'comes in' || e.kind === 'looks at the camera') put(e.at_s - LEAD); if (e.kind === 'goes out') put(e.at_s + LEAD - L); if (e.kind === 'a laugh') { put(e.at_s - L * 0.55); put(e.at_s + 0.9 - L); } if (e.kind === 'before a laugh') put(e.at_s - 0.2); if (e.kind === 'a sound') put(e.at_s - L * BEST_AT); }
  return [...out].sort((a, b) => a - b);
}
const crosses = (list, a, b) => list.some(([q, z]) => q < b - 0.02 && z > a + 0.02);

// ---------- the pieces ----------

// What the signs together say of where one would take a piece is right now and then and no more: EVEN of it goes to all starts alike, the rest
// to those they speak for, the more the better they stand (COUNTS). NEARLY: of the starts around which nearly as much of what is likely
// lies as around the best, the one that cuts best is taken, and it is moved by up to MOVES of its length where that makes something whole that
// it would cut (WHOLE, in what the signs count). Chosen on made trips (scripts/seconds-eval), never on somebody's film.
const NEARLY = 0.95; const MOVES = 0.3; const WHOLE = 0.5; const GOES_ON = 3; const SAW = 3;
// The pieces are chosen together, for somebody who will look at each of them: every start in the clip is more or less likely to be the one that
// is wanted, and a piece is right where it lies over the wanted one by half. The first is the one around which most of what is likely
// lies, the next the one around which most of what is left lies. Three starts side by side on one good second are worth one.
export function candidates(clip, seconds, place = {}) {
  const c = clip; if (!c || !(seconds > 0) || !(c.dur > 0)) return [];
  const L = Math.min(seconds, c.dur); const most = place.most ?? 5; const weights = place.weights ?? DEFAULTS;
  let free = startsOf(c, L).filter((t) => !crosses(c.closed, t, t + L) && !crosses(c.tracks.limits, t, t + L) && (!place.may || place.may(t, t + L)));
  if (place.shows) { const n = free.map((t) => place.shows(t, t + L)); const top = Math.max(...n); free = free.filter((_, i) => n[i] === top); }
  const all = free.map((t) => { const x = signsOf(c, t, t + L, place); return { from: t, to: t + L, ...x, saw: sawIn(c, t, t + L), worth: worthOf(x.signs, weights) }; });
  if (!all.length) return [];
  const likely = likelyOf(all, place, weights); const out = []; const half = L / 2 + 1e-6;
  const around = (x) => { let v = 0; for (let j = x.a; j < x.b; j++) v += likely[j]; return v; };
  for (let i = 0, a = 0, b = 0; i < all.length; i++) { while (all[i].from - all[a].from > half) a++; while (b < all.length && all[b].from - all[i].from <= half) b++; all[i].a = a; all[i].b = b; }
  // One that holds hardly anything any more is not told; in a long recording no piece holds much, and there one counts that holds as much as a guess.
  const few = Math.min(0.02, L / c.dur);
  while (out.length < most) {
    let high = 0; for (const [i, x] of all.entries()) { x.holds = likely[i] > 0 ? around(x) : 0; high = Math.max(high, x.holds); }
    if (high < (out.length ? few : 1e-12)) break;
    const better = (p, q) => ((q.saw - p.saw || q.worth - p.worth) > 1e-9 ? q : p); const best = all.filter((x) => x.holds >= high * NEARLY).reduce(better);
    const next = all.filter((x, i) => likely[i] > 0 && x.saw >= best.saw && x.worth > best.worth + WHOLE && Math.abs(x.from - best.from) <= L * MOVES).reduce(better, best); // likely is 0 around a piece that was taken: no other begins there
    out.push(next); for (let j = next.a; j < next.b; j++) likely[j] = 0;
  }
  return out.map((x) => told(c, x, { L, weights }));
}
// How likely each start is the wanted one, all of them together 1. Each counts for the time it stands for, since where something happens
// there are more of them. What the film has already, where it goes on and what somebody saw who looked is no matter of rank: it counts as it is.
function likelyOf(all, { learnt }, weights) {
  const own = all.map((x) => bare(x.signs)); const alike = learnt?.even ?? EVEN; const stands = all.map((x, i) => Math.max(0.01, ((all[i + 1]?.from ?? x.from) - (all[i - 1]?.from ?? x.from)) / 2));
  const shares = (e) => { const top = Math.max(...e); const p = e.map((v, i) => Math.exp(v - top) * stands[i]); const sum = p.reduce((a, b) => a + b, 0); return p.map((v) => v / sum); };
  const spoken = shares(own.map((s) => COUNTS * worthOf(s, weights))); const even = shares(own.map(() => 0)); const r = learnt ? ranksOf(own) : null; const w = r?.signs.map((k) => learnt.weights[k] ?? 0);
  const p = all.map((x, i) => ((1 - alike) * spoken[i] + alike * even[i]) * Math.exp((r ? r.of(own[i]).reduce((v, q, k) => v + q * w[k], 0) : 0) + (weights.used ?? 0) * x.signs.used + GOES_ON * (weights.goes_on ?? 0) * x.signs.goes_on + SAW * x.saw));
  const sum = p.reduce((a, b) => a + b, 0); return p.map((v) => v / sum);
}

// ---------- the stretches somebody else is asked to name ----------

// The stretches of a clip in which something happens by what was measured, and that say nothing yet of what it is: [{ from_s, to_s,
// at_s }], the ones that stand out most first taken, told in the order of time. What names them (vlm.mjs, the pass 'moment') is given
// their pictures and never asked for a second: a model of this size is wrong about those, and the edges are known already.
export function stretchesOf(c, { most = Math.max(1, Math.min(6, Math.ceil(c.dur / 6))) } = {}) {
  const want = []; const put = (from, to, at, high) => want.push({ from, to, at, high });
  for (const x of c.bursts) { const p = (x.peak + 0.5) * STEP; put(Math.max(x.from * STEP - LEAD, p - 2.8), Math.min((x.to + 1) * STEP + TAIL, p + 3.2), p, c.top > 0 ? x.high / c.top : 0); }
  for (const e of c.events) {
    if (['arms up', 'jumps', 'goes down', 'gets up'].includes(e.kind)) put(e.at_s - 0.8, e.at_s + 1.2, e.at_s, 0.9 * e.sure);
    if (e.kind === 'a laugh') put(Math.max(e.at_s - 3, c.laughs.find((l) => Math.abs(l.at - e.at_s) < 0.01)?.from_before ?? e.at_s - 1), e.at_s + 1, e.at_s, 0.8 * e.sure);
    if (e.kind === 'comes in') put(e.at_s, e.at_s + 2.4, e.at_s + 1.2, 0.4 * e.sure);
  }
  const out = []; const rooms = roomsOf(c);
  for (const w of want.sort((a, b) => b.high - a.high)) {
    if (out.length === most) break;
    const room = rooms.find(([a, b]) => w.at >= a && w.at < b); if (!room) continue;
    const wide = Math.max(0, 1.2 - (w.to - w.from)) / 2; const [from, to] = [Math.max(room[0], w.from - wide), Math.min(room[1], w.to + wide)];
    if (to - from < 0.5 || out.some((o) => inside(from, to, o.from_s, o.to_s) > 0.5 * Math.min(to - from, o.to_s - o.from_s))) continue;
    out.push({ from_s: r2(from), to_s: r2(to), at_s: r2(w.at) });
  }
  if (!out.length) for (const p of candidates(c, Math.min(3, c.dur), { most: 1 })) out.push({ from_s: p.from_s, to_s: p.to_s, at_s: r2(p.at_s ?? (p.from_s + p.to_s) / 2) });
  return out.sort((a, b) => a.from_s - b.from_s);
}
// The parts of a clip between its cuts and what is held back.
function roomsOf(c) {
  const shut = [...c.closed, ...c.tracks.limits].sort((a, b) => a[0] - b[0]); const out = []; let t = 0;
  for (const [a, b] of shut) { if (a > t) out.push([t, a]); t = Math.max(t, b); }
  if (t < c.dur) out.push([t, c.dur]);
  return out;
}

const surest = (c, kind, x) => c.events.filter((v) => v.kind === kind && v.at_s >= x.from && v.at_s <= x.to).sort((p, q) => q.sure - p.sure)[0];
const SAY = {
  act: (c, x) => `a movement ${x.act.from * STEP >= x.from - 0.05 && (x.act.to + 1) * STEP <= x.to + 0.05 ? 'begins, peaks and is over' : x.act.from * STEP >= x.from - 0.05 ? 'begins and peaks' : 'is at its strongest'} in it, at ${r2((x.act.peak + 0.5) * STEP)} s`,
  said: (c, x) => (x.line.whole ? 'what is said is whole in it' : 'somebody speaks in it'),
  laugh: () => 'somebody laughs in it, with what came before',
  sound: (c, x) => { const e = surest(c, 'a sound', x); return e ? `${e.what} at ${e.at_s} s` : null; },
  comes: (c, x) => surest(c, 'comes in', x)?.what, goes: (c, x) => surest(c, 'goes out', x)?.what,
  looks: () => 'somebody looks at the camera', near: () => 'a face is near',
  settled: () => 'the camera has just settled', turn: () => 'the camera is led from start to end in it',
  steady: () => 'the camera stands', goes_on: (c, x) => (x.leads ? 'it ends where the film goes on with this clip' : 'it goes on where the film left this clip'),
  pretty: () => 'the picture is at its best there', seen: () => 'somebody who looked saw it happen here',
};
// What was written of these seconds, { text, by, model }: by who looked before a cloud model and that before the one on this Mac, and of
// several stretches the one that lies in them most. ok: which of what was written counts.
const FIRST = { person: 3, agent: 3, cloud: 2 };
const lies = (n, from, to) => (num(n.at_s) ? Number(n.at_s >= from && n.at_s <= to) : inside(from, to, n.from_s, n.to_s) / Math.min(to - from, n.to_s - n.from_s));
export function namedIn(c, from, to, ok = () => true) {
  let best = null; let most = 0;
  for (const n of c.named) { const v = lies(n, from, to); if (v < 0.6 || !ok(n)) continue; const first = v + (FIRST[n.by] ?? 0); if (first > most) { most = first; best = n; } }
  return best;
}
// Whether what somebody saw happen who looked lies in these seconds: 1 where it does, with a little before and after its second or with most of
// the stretch it was written of, one half where it only just does.
const sawIn = (c, from, to) => Math.max(0, ...c.named.map((n) => {
  if (!lookedBy(n.by)) return 0; const v = lies(n, from, to); const well = num(n.at_s) ? n.at_s - from >= Math.min(0.25, (to - from) * 0.12) && to - n.at_s >= Math.min(0.35, (to - from) * 0.15) : v >= 0.8;
  return v < 0.5 ? 0 : well ? 1 : 0.5;
}));
const AGAINST = { cut_word: 'it cuts into what is said', cut_turn: 'it begins or ends while the camera is led', shakes: 'the camera shakes', soft: 'the picture is soft', dark: 'the light is off', idle: 'nothing that was measured begins in it', used: 'the film has some of these seconds already' };
const BY = { act: 'picture', said: 'words', laugh: 'sound', sound: 'sound', comes: 'people', goes: 'people', looks: 'faces', near: 'faces', settled: 'camera', turn: 'camera', steady: 'camera', goes_on: 'film', pretty: 'picture' };
// How sure it is that what speaks most for a piece is there: that of the thing itself. Which piece somebody would take is not known by it.
function sureOf(c, x, k) {
  if (k === 'act') { const at = (x.act.peak + 0.5) * STEP; return c.events.find((e) => e.kind === 'movement peaks' && Math.abs(e.at_s - at) < 0.06)?.sure ?? 0.4; }
  if (k === 'said') return x.line.whole ? 0.8 : 0.6;
  if (k === 'comes' || k === 'goes' || k === 'sound' || k === 'laugh') return x.signs[k];
  if (k === 'settled' || k === 'turn') return c.tracks.fine ? 0.7 : 0.5;
  return { looks: 0.8, near: 0.8, steady: 0.7, goes_on: 0.9, pretty: 0.4, seen: 0.9 }[k] ?? 0.2;
}
function told(c, x, { L, weights }) {
  const parts = Object.keys(SAY).map((k) => [k, (weights[k] ?? 0) * (x.signs[k] || 0)]).filter(([k, v]) => v > 0.12 && (k !== 'pretty' || x.signs.pretty > 0.6)).sort((p, q) => q[1] - p[1]);
  if (x.saw >= 0.5) parts.unshift(['seen', 1]);
  const why = parts.map(([k]) => SAY[k](c, x)).filter(Boolean).slice(0, 4);
  const but = Object.keys(AGAINST).filter((k) => (x.signs[k] || 0) > 0.4 && !(k === 'idle' && x.saw)).map((k) => AGAINST[k]);
  if (!why.length) why.push('nothing that was measured speaks for it more than for the rest');
  const named = namedIn(c, x.from, x.from + L);
  return {
    from_s: r2(x.from), to_s: r2(x.from + L), for: parts[0]?.[0] ?? 'none', why, ...(named ? { shows: named.text, said_by: saidBy(named) } : {}), ...(but.length ? { but } : {}),
    // The instant one would put on a beat.
    ...(x.act ? { at_s: r2((x.act.peak + 0.5) * STEP) } : {}),
    sure: r2(Math.max(0.05, Math.min(0.95, sureOf(c, x, parts[0]?.[0])))), by: [...new Set(parts.slice(0, 4).map(([k]) => BY[k]).filter(Boolean))],
    worth: r2(x.worth), signs: Object.fromEntries(Object.entries(x.signs).filter(([, v]) => v > 0.005).map(([k, v]) => [k, r2(v)])),
  };
}

// ---------- a clip of a film, as somebody may have it ----------

const maySee = (reader, project, cls) => !!reader.owner || cls === 'D' || !!reader.seen?.(project, cls);
const NO_ACT = /^(the )?(camera|lights?|blur)\b/i; const WHOLE_CLIP = 0.8;
const NAMES = { frames: 'vision.frames', change: 'motion.ydif', loud: 'loudness.momentary', sound: 'sound.windows', shots: SHOTS, follow: FOLLOW };

// What is measured of a clip, for who asks: nothing of a part that is held back, and for anybody but the owner none of what was
// heard with a held part in it and no sentence that is for the owner only. What is said is here for its times: no answer tells its
// words (hear: false leaves the times out too). Null where the clip is held or not known.
// hold: what is held back of it, where who asks has it at hand; else it is looked up, with what is held of the same file under another id.
// written: what is seen in it by who looked, as seenByClip (happenings.mjs) has it for this reader, where who asks has that at hand.
export function measuredOf(store, project, id, { reader = OWNER, hear = true, hold = createProjectContext(store, project, reader).mergedHoldOf(id), written = null } = {}) {
  const asset = store.getAsset(id);
  if (!asset || asset.type !== 'video' || !(Number(asset.duration) > 0)) return null;
  if (hold === true) return null;
  const newest = newestRuns(store.db);
  const one = store.db.prepare('SELECT value, class FROM observations WHERE project = ? AND asset = ? AND name = ? AND run = ? ORDER BY event DESC LIMIT 1');
  const measured = {};
  for (const [key, name] of Object.entries(NAMES)) {
    const run = newest(project, id, name); if (!run) continue;
    const row = one.get(project, id, name, run);
    if (!row || !maySee(reader, project, row.class)) continue;
    let value; try { value = JSON.parse(row.value); } catch { continue; }
    const v = underHold({ name, value }, hold)?.value; if (v) measured[key] = v;
  }
  const said = [];
  const run = hear ? newest(project, id, 'speech.text') : null;
  if (run && (reader.owner || !heardHeld(hold, mutedBy(store)(run)))) {
    for (const r of store.db.prepare("SELECT in_s, out_s, class, value FROM observations WHERE project = ? AND asset = ? AND name = 'speech.text' AND run = ? AND in_s IS NOT NULL AND out_s IS NOT NULL ORDER BY in_s").all(project, id, run)) {
      if ((!reader.owner && r.class === 'N') || (Array.isArray(hold) && overlaps(r.in_s, r.out_s, hold))) continue;
      let v = {}; try { v = JSON.parse(r.value) ?? {}; } catch { /* its times stand */ }
      said.push({ in_s: r.in_s, out_s: r.out_s, text: v.text ?? '', words: v.words ?? null, speaker: v.speaker ?? null });
    }
  }
  // What a model said of a stretch it was shown for itself (vlm.mjs, the pass 'moment'), the newest of each stretch, and what a cloud model said that
  // was shown stills of the whole clip and told its stretches, the last time it was asked. One stretch that is the whole clip says nothing of when.
  const named = []; let last = null; const shut = (a, b) => Array.isArray(hold) && overlaps(a, b, hold); const dur = Number(asset.duration);
  for (const r of store.db.prepare("SELECT run, in_s, out_s, class, value FROM observations WHERE project = ? AND asset = ? AND name = 'vlm.shot' AND in_s IS NOT NULL AND out_s IS NOT NULL ORDER BY event DESC").all(project, id)) {
    if (!maySee(reader, project, r.class)) continue;
    let v; try { v = JSON.parse(r.value); } catch { continue; }
    const by = v?.backend === 'cloud' ? { by: 'cloud', ...(v.model ? { model: v.model } : {}) } : { by: 'local' };
    if (by.by === 'cloud' && v.pass !== 'moment') {
      const text = v.shot_description || v.action; last ??= r.run;
      if (text && r.run === last && !v.seconds_shared && r.out_s - r.in_s < dur * WHOLE_CLIP && !shut(r.in_s, r.out_s)) named.push({ from_s: r.in_s, to_s: r.out_s, text, ...by });
      continue;
    }
    // Asked about a measured stretch it leaves the act empty where nobody does anything: what is seen there is no act. What it says of
    // the camera or the light is not taken for one either: both are measured, and better.
    const text = v?.pass === 'moment' ? num(v.at_s) ? (NO_ACT.test(v.action ?? '') ? '' : v.action) : v.action || v.shot_description : ''; if (!text || shut(r.in_s, r.out_s)) continue;
    if (named.some((n) => n.moment && Math.abs(n.from_s - r.in_s) < 0.25 && Math.abs(n.to_s - r.out_s) < 0.25)) continue;
    named.push({ from_s: r.in_s, to_s: r.out_s, text, moment: true, ...by });
  }
  // What was written by who looked: of one second, or of a stretch.
  if (lookedBy(written?.by) && num(written.at_s) && !shut(written.at_s, written.at_s + STEP)) named.push({ at_s: written.at_s, text: written.what, by: written.by });
  for (const p of written?.parts ?? []) if (lookedBy(p.by) && p.to_s > p.from_s && !shut(p.from_s, p.to_s)) named.push({ from_s: p.from_s, to_s: p.to_s, text: p.what, by: p.by });
  const [w, h] = [Number(asset.width) || 16, Number(asset.height) || 9];
  return { id, dur, wide: w / h, measured, said, named, closed: Array.isArray(hold) ? hold.map(([a, b]) => [a, b]) : [] };
}
export function readClip(store, project, id, opts) { const m = measuredOf(store, project, id, opts); return m && Object.keys(m.measured).length ? clipFrom(m) : null; }
