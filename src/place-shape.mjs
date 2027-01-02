// What happens at a place of a film, second by second, as it is measured off a small movie of that place (place-copies.mjs): where the camera
// comes closer or goes back, where one picture turns into another, where it is dark, and where the sound comes in, stops, grows or falls away,
// with what of that falls together. So a place they liked can be built again by what it does, and not by how it looks. No model is asked. What
// was not clear is left out: no mark says that nothing was seen there, and not that nothing happens.
//
//   readPlace(file, { width, height, long_s })    { marks: [{ t, until?, what }], show_s, long_s }, t in seconds of that movie. show_s: the picture
//                                                 that shows it best
//   movesIn(frames, w, h, { changes })            where the camera comes closer or goes back in pictures of grey, ten a second: [{ t, until, by, closer }]
//   marksOf({ looks, moves, changes, loud, long_s })    the marks, from what was read
import { setImmediate as breathe } from 'node:timers/promises';
import { readShots, stampOf } from './clip-read.mjs';
import { loudOf } from './film-sound.mjs';
import { ffmpeg, inputOf } from './media.mjs';

const RATE = 10; // pictures a second
const APART = 3; // pictures between two that are held against each other for how near the camera is
const MOST_MARKS = 8;
const MOST_CUTS = 8; // told each by its time
const EDGE_S = 0.2;
const r1 = (x) => Math.round(x * 10) / 10;
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };

// ---------- how near the camera is ----------

// How alike picture B is to picture A made s times as large about the middle and moved by dx, dy: 1 is the same, 0 has nothing to do with it.
const alike = (A, B, w, h) => (s, dx, dy) => {
  let n = 0; let a = 0; let b = 0; let aa = 0; let bb = 0; let ab = 0;
  const [cx, cy, mx, my] = [w / 2, h / 2, w >> 3, h >> 3];
  for (let y = my; y < h - my; y += 2) {
    const fy = cy + (y - cy) / s - dy; const y0 = Math.floor(fy);
    if (y0 < 0 || y0 + 1 >= h) continue;
    for (let x = mx; x < w - mx; x += 2) {
      const fx = cx + (x - cx) / s - dx; const x0 = Math.floor(fx);
      if (x0 < 0 || x0 + 1 >= w) continue;
      const [u, v, o] = [fx - x0, fy - y0, y0 * w + x0];
      const p = (A[o] * (1 - u) + A[o + 1] * u) * (1 - v) + (A[o + w] * (1 - u) + A[o + w + 1] * u) * v; const q = B[y * w + x];
      n++; a += p; b += q; aa += p * p; bb += q * q; ab += p * q;
    }
  }
  return n < (w * h) / 20 ? -1 : (ab / n - (a / n) * (b / n)) / (Math.sqrt(Math.max(0, aa / n - (a / n) ** 2) * Math.max(0, bb / n - (b / n) ** 2)) + 2);
};
// How much larger what was in picture A is in picture B: { s, like }. Looked for in steps of 3 percent from about three quarters of the size to
// four thirds, and a little to each side.
const LARGER = 1.03; const STEPS = 9;
function largerBy(A, B, w, h) {
  const at = alike(A, B, w, h);
  let best = { s: 1, k: -2, like: -2, dx: 0, dy: 0 };
  const take = (s, dx, dy, less) => { const like = at(s, dx, dy); const k = like - less; if (k > best.k) best = { s, k, like, dx, dy }; };
  for (let e = -STEPS; e <= STEPS; e++) for (let dy = -4; dy <= 4; dy += 2) for (let dx = -6; dx <= 6; dx += 2) take(LARGER ** e, dx, dy, Math.abs(e) * 0.001 + (Math.abs(dx) + Math.abs(dy)) * 0.0005);
  const { s, dx, dy } = best;
  for (const near of [0.985, 1.015]) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) take(s * near, dx + x, dy + y, 0.0005);
  return { s: best.s, like: best.like };
}
// The camera comes closer, or goes back, where the picture does so for a second and by a third and more in all, and is still the same picture.
const CLOSER = Object.freeze({ LIKE: 0.55, ALL_LIKE: 0.7, IN_ALL: Math.log(1.35), LONG_S: 0.8, STILL: 0.008, RESTS: 2, SLOW: 0.25, FAST: Math.log(1.2) });
function closer(zooms, changes) {
  const out = [];
  let run = null;
  const end = () => {
    if (run) {
      // It begins and ends where it moves, and not where the camera only shook a little that way.
      const all = run.steps.slice(0, run.steps.length - run.rest); const by = (z) => Math.log(z.s) * run.way;
      const slow = median(all.map(by)) * CLOSER.SLOW;
      while (all.length > 1 && by(all[0]) < slow) all.shift();
      while (all.length > 1 && by(all.at(-1)) < slow) all.pop();
      const sum = all.reduce((n, z) => n + Math.log(z.s), 0);
      const [from, until] = [all[0].t0, all.at(-1).t1];
      if (Math.abs(sum) >= CLOSER.IN_ALL && until - from >= CLOSER.LONG_S && mean(all.map((z) => z.like)) >= CLOSER.ALL_LIKE) out.push({ t: from, until, by: Math.exp(Math.abs(sum)), closer: sum > 0, steps: all });
    }
    run = null;
  };
  for (const z of zooms) {
    if (z.like < CLOSER.LIKE || changes.some((c) => c.from_s < z.t1 && c.to_s >= z.t0)) { end(); continue; }
    const d = Math.log(z.s);
    const way = Math.abs(d) < CLOSER.STILL ? 0 : Math.sign(d);
    if (run && way && way !== run.way) end();
    if (!run) { if (way) run = { way, steps: [z], rest: 0 }; continue; }
    run.steps.push(z);
    run.rest = way ? 0 : run.rest + 1;
    if (run.rest > CLOSER.RESTS) end();
  }
  end();
  return out;
}
// Somebody who walks by, or a light that changes, can look like it from one picture to the next. So each stretch in which the picture grew by two
// fifths is held against the picture it began with: made so much larger that one has to be like it, and in all of them more so than as it was.
const HOLDS = Object.freeze({ BY: Math.log(1.4), LIKE: 0.4, MORE: 0.1 });
function holds(frames, w, h, move) {
  const best = (at, scales) => { let most = -1; for (const s of scales) for (let dy = -6; dy <= 6; dy += 2) for (let dx = -10; dx <= 10; dx += 2) most = Math.max(most, at(s, dx, dy)); return most; };
  const [likes, more] = [[], []];
  let [from, sum] = [move.steps[0].t0, 0];
  for (const [i, z] of move.steps.entries()) {
    sum += Math.log(z.s);
    if (Math.abs(sum) < HOLDS.BY && !(i === move.steps.length - 1 && !likes.length)) continue;
    const at = alike(frames[Math.round(from * RATE)], frames[Math.round(z.t1 * RATE)], w, h);
    const s = Math.exp(sum); const like = best(at, [s * 0.9, s * 0.95, s, s * 1.05, s * 1.1]);
    likes.push(like); more.push(like - best(at, [1]));
    from = z.t1; sum = 0;
  }
  return mean(likes) >= HOLDS.LIKE && mean(more) >= HOLDS.MORE;
}
export async function movesIn(frames, w, h, { changes = [] } = {}) {
  const step = (a, b) => largerBy(frames[a], frames[b], w, h);
  const zooms = [];
  for (let i = APART; i < frames.length; i += APART) {
    let z = step(i - APART, i);
    // Fast, or not much alike: picture by picture, between which less moves. One that is like nothing before it is a cut.
    if (z.like < CLOSER.ALL_LIKE || Math.abs(Math.log(z.s)) > CLOSER.FAST) {
      const fine = Array.from({ length: APART }, (_, k) => step(i - APART + k, i - APART + k + 1));
      const like = Math.min(...fine.map((x) => x.like));
      if (like > z.like) z = { s: fine.reduce((n, x) => n * x.s, 1), like };
    }
    zooms.push({ t0: (i - APART) / RATE, t1: i / RATE, ...z });
    await breathe();
  }
  return closer(zooms, changes).filter((m) => holds(frames, w, h, m)).map(({ steps: _, ...m }) => m);
}
const timesAs = (by) => (by >= 10 ? 'more than 10 times' : by >= 2.25 ? `${Math.round(by * 2) / 2} times` : by >= 1.9 ? 'twice' : 'half again');

// ---------- the sound ----------

const SOUND = Object.freeze({ NONE: -50, NONE_S: 0.5, STEP: 9, HOLDS_S: 0.8, GROWS: 7, GROWS_S: 1.5, MOST: 3 });
const BEGINS = 0.1; const ENDS = 0.2;
// Where it is silent, where it comes in or falls away at once, and where it grows or fades over a while: [{ t, until?, is, db? }].
function sounds({ t0: first, step, values }, long_s) {
  // Each value is of 0.4 seconds, 0.2 to each side of it: the first ones are of less than that and say nothing, the first that has any of a
  // sound in it lies 0.1 before that begins, and the first that has none of it any more 0.2 after its end.
  const skip = Math.round(0.4 / step); const t0 = first + skip * step;
  const at = (i) => t0 + i * step;
  const v = values.slice(skip).map((x) => (Number.isFinite(x) ? Math.max(-70, x) : -70));
  const n = Math.round(SOUND.HOLDS_S / step);
  const out = [];
  let from = null;
  for (let i = 0; i <= v.length; i++) {
    if (i < v.length && v[i] < SOUND.NONE) { from ??= i; continue; }
    if (from !== null && (i - from) * step >= SOUND.NONE_S) out.push({ is: 'none', t: from ? at(from) - ENDS : 0, until: i < v.length ? at(i) + BEGINS : long_s });
    from = null;
  }
  const steps = [];
  for (let i = n; i + n < v.length; i++) {
    const db = median(v.slice(i + 2, i + 2 + n)) - median(v.slice(i - n, i));
    if (Math.abs(db) >= SOUND.STEP) steps.push({ i, db });
  }
  const taken = [];
  for (const s of steps.sort((a, b) => Math.abs(b.db) - Math.abs(a.db))) {
    if (taken.length === SOUND.MOST || taken.some((x) => Math.abs(x.i - s.i) * step < 1)) continue;
    taken.push(s);
    // At the edge of a silence it is the silence.
    if (out.some((x) => x.is === 'none' && Math.min(Math.abs(x.t - at(s.i)), Math.abs(x.until - at(s.i))) <= 0.5)) continue;
    // The very moment: where it moves most.
    let most = s.i;
    for (let k = Math.max(1, s.i - 4); k <= Math.min(v.length - 1, s.i + 6); k++) if ((v[k] - v[k - 1]) * Math.sign(s.db) > (v[most] - v[Math.max(0, most - 1)]) * Math.sign(s.db)) most = k;
    out.push({ is: s.db > 0 ? 'in' : 'away', t: Math.max(0, at(most) + (s.db > 0 ? BEGINS : -ENDS)), db: Math.round(Math.abs(s.db)) });
  }
  // A slow rise or fall, by the middle of each second.
  const secs = []; for (let i = 0; i + 1 / step <= v.length; i += Math.round(0.5 / step)) secs.push({ t: at(i) + 0.5, db: median(v.slice(i, i + Math.round(1 / step))) });
  const slow = (way) => {
    let best = null;
    for (let i = 0; i < secs.length; i++) {
      if (secs[i].db <= SOUND.NONE) continue;
      let top = i;
      for (let k = i + 1; k < secs.length; k++) {
        if ((secs[k].db - secs[top].db) * way > 0) top = k;
        // It may rest and dip a little on its way, and no more.
        else if ((secs[top].db - secs[k].db) * way > 3) break;
      }
      // From where it begins to move, to where it is there.
      const db = (secs[top].db - secs[i].db) * way;
      let [a, b] = [i, top];
      for (let k = i; k < top; k++) if ((secs[k].db - secs[i].db) * way <= db * 0.2) a = k;
      for (let k = top; k > a; k--) if ((secs[top].db - secs[k].db) * way <= db * 0.1) b = k;
      if (db >= SOUND.GROWS && secs[b].t - secs[a].t >= SOUND.GROWS_S && (!best || db > best.db + 1)) best = { t: secs[a].t, until: secs[b].t, db };
    }
    return best;
  };
  for (const [way, is] of [[1, 'grows'], [-1, 'fades']]) {
    const s = slow(way);
    // One step at once is no slow way up.
    if (s && !out.some((x) => x.is === (way > 0 ? 'in' : 'away') && x.t > s.t - 0.5 && x.t < s.until + 0.5 && x.db >= s.db - 4)) out.push({ is, t: Math.max(0, s.t), until: Math.min(long_s, s.until), db: Math.round(s.db) });
  }
  return out;
}

// ---------- in words ----------

const LIGHT = Object.freeze({ DARK: 24, LIT: 45, LONG_S: 0.4 });
const TOGETHER_S = 0.25; // as near to each other they are one moment
const sec = (t) => `${r1(t)} s`;
function darkness(looks) {
  const usual = median(looks.map((l) => l.light));
  const out = [];
  let from = null;
  for (let i = 0; i <= looks.length; i++) {
    if (i < looks.length && looks[i].light < LIGHT.DARK && usual >= LIGHT.LIT) { from ??= i; continue; }
    if (from !== null && (i - from) / RATE >= LIGHT.LONG_S) out.push({ t: from / RATE, until: i / RATE });
    from = null;
  }
  return out;
}

export function marksOf({ looks = [], moves = [], changes: all = [], loud = null, long_s }) {
  // A cut right at its edge is the edge.
  const changes = all.filter((c) => c.kind !== 'cut' || (c.to_s >= EDGE_S && c.to_s <= long_s - EDGE_S));
  const lightAt = (t) => looks[Math.min(looks.length - 1, Math.max(0, Math.round(t * RATE)))]?.light ?? 128;
  const heard = loud ? sounds(loud, long_s) : [];
  const at = (t) => heard.find((s) => ['in', 'away', 'none'].includes(s.is) && Math.min(Math.abs(s.t - t), s.is === 'none' ? Math.abs(s.until - t) : 9) <= TOGETHER_S);
  const used = new Set();
  // The sound that moves in the same moment as the picture is told with it.
  const withSound = (t) => {
    const s = at(t);
    if (!s || used.has(s)) return '';
    used.add(s);
    const ends = s.is === 'none' && Math.abs(s.until - t) <= TOGETHER_S;
    return s.is === 'in' || ends ? ', and the sound comes in with it' : s.is === 'away' ? ', and the sound falls away with it' : ', and the sound stops with it';
  };
  const marks = [];
  const put = (rank, t, what, until) => marks.push({ rank, t: r1(t), ...(until !== undefined && until - t >= 0.15 ? { until: r1(until) } : {}), what });
  const through = (c) => (c.plain_s ? lightAt((Math.max(c.plain_s[0], 0) + c.plain_s[1]) / 2) : null);
  for (const c of changes.filter((x) => x.kind !== 'cut')) {
    const light = through(c);
    const colour = light === null ? null : light < 40 ? 'black' : light > 215 ? 'white' : 'one plain colour';
    if (c.from_s <= 0.05 && colour) put(1, c.from_s, `It begins in ${colour}${withSound(c.to_s)}`, c.to_s);
    else if (colour) put(4, c.from_s, `The picture goes through ${colour} into the next${withSound(c.to_s)}`, c.to_s);
    else put(4, c.from_s, `One picture turns into the next${withSound(c.to_s)}`, c.to_s);
  }
  for (const z of moves) put(5, z.t, `The camera ${z.closer ? 'comes closer' : 'goes back'}, ${z.closer ? `${timesAs(z.by)} as near` : `${timesAs(z.by)} as far`} at the end${withSound(z.until)}`, z.until);
  for (const d of darkness(looks)) if (!changes.some((c) => c.kind !== 'cut' && c.from_s < d.until && c.to_s > d.t)) put(3, d.t, `It is nearly dark${withSound(d.until)}`, d.until);
  const cuts = changes.filter((c) => c.kind === 'cut');
  for (const c of cuts) { const s = withSound(c.to_s); if (s || cuts.length <= 2) put(s ? 4 : 2, c.to_s, `Cut${s}`); }
  const times = cuts.map((c) => r1(c.to_s));
  if (cuts.length > 2) put(2, cuts[0].to_s, cuts.length <= MOST_CUTS ? `Cuts at ${times.slice(0, -1).join(', ')} and ${sec(times.at(-1))}` : `${cuts.length} cuts, one each ${r1((cuts.at(-1).to_s - cuts[0].to_s) / (cuts.length - 1))} s`, cuts.at(-1).to_s);
  for (const s of heard) {
    if (used.has(s)) continue;
    if (s.is === 'none') put(s.t <= 0.05 ? 1 : 4, s.t, s.t <= 0.05 ? 'Nothing is heard yet' : 'Nothing is heard', s.until);
    else if (s.is === 'in' || s.is === 'away') put(3, s.t, s.is === 'in' ? `The sound comes in, ${s.db} dB louder` : `The sound falls away, ${s.db} dB quieter`);
    else put(3, s.t, s.is === 'grows' ? `The sound grows, ${s.db} dB louder at the end` : `The sound fades, ${s.db} dB quieter at the end`, s.until);
  }
  return marks.sort((a, b) => b.rank - a.rank || a.t - b.t).slice(0, MOST_MARKS).sort((a, b) => a.t - b.t || b.rank - a.rank).map(({ rank: _, ...m }) => m);
}
// One of them as a line: "3.6 to 9.9 s: The camera comes closer".
export const markLine = (m) => `${m.until === undefined ? sec(m.t) : `${r1(m.t)} to ${sec(m.until)}`}: ${m.what}`;

// The picture that shows a place best: halfway to what the camera goes into, else of its middle part the one with the most fine detail that
// stands still. One that the camera wipes over, or that is half a picture on its way into the next, shows nobody what is there.
const INTO = 1.9; const MIDDLE = [0.2, 0.8]; const STILL = 0.6;
export function shownAt({ looks = [], moves = [], long_s }) {
  const all = looks.map((l, i) => ({ t: i / RATE, n: (l.fine ?? 0) - STILL * (l.moved ?? 0) }));
  const [move] = moves.filter((z) => z.by >= INTO).sort((a, b) => b.by - a.by);
  const half = move ? r1((move.t + move.until) / 2) : null;
  if (move && (all[Math.round(half * RATE)]?.n ?? 0) >= 0) return half;
  const some = all.filter((x) => x.t >= long_s * MIDDLE[0] && x.t <= long_s * MIDDLE[1]);
  return some.length ? r1(some.reduce((a, b) => (b.n > a.n + 0.2 ? b : a)).t) : r1(long_s / 2);
}
// What is seen in each picture: how light it is, how much fine detail it has, and how much of it is another one in the picture before and after.
function looksOf(frames, w, h) {
  const apart = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) n += Math.abs(a[i] - b[i]); return n / a.length; };
  const steps = frames.map((f, i) => (i ? apart(frames[i - 1], f) : 0));
  return frames.map((f, i) => {
    let n = 0; let fine = 0;
    for (const v of f) n += v;
    for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) { const o = y * w + x; fine += Math.abs(f[o + 1] - f[o]) + Math.abs(f[o + w] - f[o]); }
    return { light: n / f.length, fine: fine / f.length, moved: (steps[i] + (steps[i + 1] ?? 0)) / 2 };
  });
}

// ---------- read ----------

async function pictures(file, w, h) {
  const parts = [];
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...inputOf(file), '-map', '0:v:0', '-vf', `fps=${RATE}:round=up,scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'], { onData: (d) => { parts.push(Buffer.from(d)); return null; } });
  const all = Buffer.concat(parts); const size = w * h;
  return Array.from({ length: Math.floor(all.length / size) }, (_, i) => all.subarray(i * size, (i + 1) * size));
}
export async function readPlace(file, { width, height, long_s }) {
  const [w, h] = stampOf(width, height);
  const frames = await pictures(file, w, h);
  const looks = looksOf(frames, w, h);
  const { changes } = await readShots(file, { width, height, duration: long_s });
  const moves = await movesIn(frames, w, h, { changes });
  const loud = await loudOf(file);
  return { long_s, marks: marksOf({ looks, moves, changes, loud, long_s }), show_s: shownAt({ looks, moves, long_s }) };
}
