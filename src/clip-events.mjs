// What happens in a clip, each thing with its own second: the camera starts and settles, a movement begins, is at its
// strongest and is over, somebody comes in, goes out, looks at the camera, a sound falls, a line begins and ends, a laugh
// comes. Made from what was measured alone (clip-tracks.mjs); no model is asked. Every one says how sure it is and what it
// was measured from. A look into a clip never says more than that: who it was, and what the movement was, others say.
//
//   { kind, at_s, from_s?, to_s?, what, sure, by: ['camera' | 'picture' | 'people' | 'faces' | 'sound' | 'words'] }
import { STEP, at, bin, calm, empty, share } from './clip-tracks.mjs';

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const r2 = (x) => Math.round(x * 100) / 100;
const sure = (x) => r2(Math.max(0.05, Math.min(0.98, x)));
// `sure` is how often such a thing is right to half a second. It is held against made clips of which every second is known
// (scripts/seconds-eval), by kind (of a look at the camera it is how sure the look is, not its beginning): what a measure says plainly can still not be what somebody would call it. So much less it is then.
const LESS = { camera: 0.2, moves: 0.1, side: 0.12, found: 0.42 };
// Where a clip begins and ends nothing begins or ends: it is only not seen any more.
const RIM = 0.35;

// ---------- the camera ----------

// Widths of the picture a second from which a camera is led, and under which it stands again: a hand is never quite still.
const LED = 0.07; const STILL = 0.045;
// How far it has to have come, in widths: a hand that sways comes back to where it was.
const WAY = 0.09;

// The stretches in which the camera is led: [{ from, to, way }] in tenths. speed, x, y, grow: rows of clip-tracks.mjs.
export function ledOf({ n, speed, x, y, grow, wide = 16 / 9 }) {
  const runs = [];
  for (let k = 0; k < n; k++) {
    if (!(speed[k] >= LED)) continue;
    let a = k; while (a > 0 && speed[a - 1] >= STILL) a--;
    let b = k; let low = 0;
    while (b + 1 < n && low < 4) { b++; low = speed[b] >= STILL ? 0 : low + 1; }
    b -= low;
    const last = runs.at(-1);
    if (last && a <= last.to + 1) last.to = Math.max(last.to, b); else runs.push({ from: a, to: b });
    k = Math.max(k, b);
  }
  return runs.map((r) => {
    let [dx, dy, dg, s] = [0, 0, 0, 0];
    for (let k = r.from; k <= r.to; k++) { dx += (x?.[k] || 0) * STEP; dy += ((y?.[k] || 0) * STEP) / wide; dg += (grow?.[k] || 0) * STEP; s = Math.max(s, speed[k]); }
    return { ...r, dx, dy, grow: dg, far: Math.hypot(dx, dy) + Math.abs(dg) / 2, most: s };
  }).filter((r) => r.far >= WAY && r.to - r.from >= 3);
}
const TURN = (r) => {
  const [x, y, g] = [Math.abs(r.dx), Math.abs(r.dy), Math.abs(r.grow) / 2];
  if (g > x && g > y) return r.grow > 0 ? 'goes closer' : 'goes back';
  return x >= y ? (r.dx > 0 ? 'turns right' : 'turns left') : r.dy > 0 ? 'turns down' : 'turns up';
};
function camera(tr, out) {
  for (const r of ledOf(tr)) {
    const [from, to] = [r.from * STEP, (r.to + 1) * STEP]; const way = TURN(r);
    const s = 0.55 + Math.min(0.25, (r.far - WAY) * 0.8) + (tr.fine ? 0.15 : 0);
    if (r.from > RIM / STEP) out.push({ kind: 'camera starts', at_s: from, to_s: to, what: `the camera ${way}`, way, sure: sure(s - LESS.camera), by: ['camera'] });
    if (r.to < tr.n - 1 - RIM / STEP) out.push({ kind: 'camera settles', at_s: to, from_s: from, what: `the camera stands after it ${way}`, way, sure: sure(s - LESS.camera), by: ['camera'] });
  }
}

// ---------- what moves by itself ----------

// How far, in doublings of what lies around it, a small movement has to stand out where a bigger one is elsewhere in the clip.
const STANDS = 1.6;
// And how much of the strongest of the clip one is that counts anyhow.
const PART = 0.12;
// How much around a place counts as what always moves there, waves, leaves, a crowd: tenths to each side.
const AROUND = 20;
// The bursts of what moves by itself: where one begins, is strongest and is over, in tenths, and how high it goes. Measured in
// what is left over anyhow, by the grain and by a camera that is led. One counts that is a good part of the strongest of the clip,
// or stands far out of what is around it: somebody who raises an arm far away moves little, and nothing else moves then.
export function burstsOf(tr) {
  const { n } = tr; const row = tr.own; if (!row) return [];
  const less = tr.fine ? 1 : 1.7; const z = empty(n); const soft = calm(row, 2);
  for (let k = 0; k < n; k++) if (num(soft[k])) z[k] = soft[k] / (less + 0.5 * (tr.left || 0) * (tr.speed[k] || 0));
  const floor = share(z, 0.2) || 0; const top = share(z, 0.98); const need = Math.max(1.2, floor * 1.8, (top - floor) * PART + floor);
  const usual = (k) => share(z.subarray(Math.max(0, k - AROUND), k + AROUND + 1), 0.3) || 0;
  const out = []; const peaks = [];
  for (let k = 0; k < n; k++) {
    if (!(z[k] >= 0.6) || (z[k - 1] ?? -1) > z[k] || (z[k + 1] ?? -1) >= z[k]) continue;
    if (z[k] >= need || Math.log2((0.3 + z[k]) / (0.3 + usual(k))) >= STANDS) peaks.push(k);
  }
  // A dip between two peaks that goes under half of the smaller one parts them.
  for (const k of peaks) {
    const last = out.at(-1);
    if (last) {
      let low = Infinity; for (let j = last.peak; j <= k; j++) if (num(z[j])) low = Math.min(low, z[j]);
      if (low > floor + (Math.min(z[last.peak], z[k]) - floor) * 0.45) { if (z[k] > z[last.peak]) last.peak = k; continue; }
    }
    out.push({ peak: k });
  }
  for (const [i, b] of out.entries()) {
    const edge = floor + (z[b.peak] - floor) * 0.25;
    const lo = i ? out[i - 1].peak : 0; const hi = i + 1 < out.length ? out[i + 1].peak : n - 1;
    let a = b.peak; while (a > lo && z[a - 1] > edge) a--;
    let e = b.peak; while (e < hi && z[e + 1] > edge) e++;
    Object.assign(b, { from: a, to: e, high: z[b.peak], floor });
  }
  return out;
}
function movement(tr, out) {
  for (const b of burstsOf(tr)) {
    const [from, peak, to] = [b.from * STEP, at(b.peak), (b.to + 1) * STEP];
    const s = 0.35 + Math.min(0.35, Math.log2((b.high + 0.3) / (b.floor + 0.3)) * 0.09) + (tr.fine ? 0.1 : 0); const by = ['picture'];
    const spot = tr.ax && num(tr.ax[b.peak]) ? ` ${whereIn(tr.ax[b.peak])}` : '';
    if (b.from > RIM / STEP) out.push({ kind: 'movement begins', at_s: from, to_s: to, what: `something begins to move${spot}`, sure: sure(s - LESS.moves), by });
    out.push({ kind: 'movement peaks', at_s: peak, from_s: from, to_s: to, what: `the movement is at its strongest${spot}`, high: r2(b.high), sure: sure(s - LESS.moves), by });
    if (b.to < tr.n - 1 - RIM / STEP) out.push({ kind: 'movement ends', at_s: to, from_s: from, what: `the movement${spot} is over`, sure: sure(s - LESS.moves), by });
  }
}
const whereIn = (x) => (x < 0.36 ? 'on the left' : x > 0.64 ? 'on the right' : 'in the middle');

// ---------- people ----------

const overlap = (a, b) => { const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]); const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]); return w > 0 && h > 0 ? (w * h) / (a[2] * a[3] + b[2] * b[3] - w * h) : 0; };
const holds = (b, p) => !!p && p[0] >= b[0] - 0.02 && p[0] <= b[0] + b[2] + 0.02 && p[1] >= b[1] - 0.02 && p[1] <= b[1] + b[3] + 0.02;
// Who is there at one look: [x, y, w, h, own]. A body with its arms up is often not found as one, while its joints are, or only
// the face: whoever is found in one of the three ways is there.
export function bodiesOf(look) {
  const out = look.p.map((b) => b.slice(0, 5));
  for (const [nose, neck, root] of look.j ?? []) {
    const top = neck ?? nose; if (!top || !root || root[1] - top[1] < 0.02) continue;
    if (out.some((b) => holds(b, root) || holds(b, neck))) continue;
    const long = (root[1] - top[1]) * 3.1; const x = (top[0] + root[0]) / 2; const y = Math.max(0, top[1] - long * 0.2);
    out.push([Math.max(0, x - long * 0.17), y, long * 0.34, Math.min(1 - y, long), -1]);
  }
  for (const f of look.f ?? []) {
    const mid = [f[0] + f[2] / 2, f[1] + f[3] / 2]; if (out.some((b) => holds(b, mid))) continue;
    const y = Math.max(0, f[1] - f[3] * 0.3); out.push([Math.max(0, f[0] - f[2]), y, f[2] * 3, Math.min(1 - y, f[3] * 7.5), -1]);
  }
  return out;
}
// Who is who from look to look: a figure goes on as the one it lies on, or is nearest to, once the camera's own way is
// taken off. One that is not seen for a moment is the same when it is there again.
export function figuresOf(tr, { lost = tr.fine ? 0.9 : 1.6 } = {}) {
  const live = []; const out = [];
  // Who walks comes three of their own widths further in the second between two looks, and hardly one in a fifth of it.
  const reach = tr.fine ? 1.6 : 4.5;
  for (const look of tr.people) {
    for (const f of live) {
      let [dx, dy] = [0, 0];
      for (let k = Math.max(0, bin(f.t)); k < Math.min(tr.n, bin(look.t)); k++) { dx -= (tr.x[k] || 0) * STEP; dy -= (tr.y[k] || 0) * STEP; }
      f.t = look.t;
      f.now = [f.now[0] + dx, f.now[1] + dy, f.now[2], f.now[3]];
    }
    const pairs = []; const there = bodiesOf(look);
    there.forEach((b, i) => live.forEach((f) => {
      const o = overlap(b, f.now); const away = Math.hypot(b[0] + b[2] / 2 - f.now[0] - f.now[2] / 2, (b[1] + b[3] / 2 - f.now[1] - f.now[3] / 2) / 2) / Math.max(0.04, Math.max(b[2], f.now[2]));
      const alike = Math.min(b[3], f.now[3]) / Math.max(b[3], f.now[3]);
      const s = o + Math.max(0, 1 - away / reach) * 0.7 * alike;
      if (s > 0.2) pairs.push({ i, f, s });
    }));
    pairs.sort((a, b) => b.s - a.s);
    const met = new Set(); const taken = new Set();
    for (const { i, f } of pairs) {
      if (met.has(i) || taken.has(f)) continue;
      met.add(i); taken.add(f);
      const b = there[i]; f.now = b.slice(0, 4); f.seen.push([look.t, ...b.slice(0, 5)]); f.last = look.t;
    }
    there.forEach((b, i) => { if (!met.has(i)) live.push({ now: b.slice(0, 4), t: look.t, last: look.t, seen: [[look.t, ...b.slice(0, 5)]] }); });
    // One that is lost in the middle of the picture is mostly still there, turned or with its arms up; at the edge it is gone.
    for (let i = live.length - 1; i >= 0; i--) { const b = live[i].now; if (look.t - live[i].last > (tr.fine && b[0] > 0.04 && b[0] + b[2] < 0.96 ? 2.4 : lost)) out.push(...live.splice(i, 1)); }
  }
  out.push(...live);
  return out.map(({ seen }) => {
    const mid = Math.floor(seen.length / 2);
    return { from: seen[0][0], to: seen.at(-1)[0], looks: seen.length, high: [...seen].map((s) => s[4]).sort((a, b) => a - b)[mid], seen };
  }).filter((f) => f.looks >= (tr.fine ? 3 : 1)).sort((a, b) => a.from - b.from);
}
// Where a figure touches the edge of the picture: 'left', 'right', or null.
const rim = (b) => (b[1] < 0.03 ? 'from the left' : b[1] + b[3] > 0.97 ? 'from the right' : null);
function people(tr, out) {
  const figures = figuresOf(tr);
  const looks = tr.people.map((p) => p.t); if (!looks.length) return figures;
  const [first, last] = [looks[0], looks.at(-1)];
  for (const f of figures) {
    const long = f.to - f.from;
    // One who was there a moment ago under another count is not coming in.
    const other = figures.some((g) => g !== f && g.from < f.from - tr.each && g.to >= f.from - tr.each * 2 && g.to < f.from + tr.each && overlap(g.seen.at(-1).slice(1, 5), f.seen[0].slice(1, 5)) > 0.1);
    const after = figures.some((g) => g !== f && g.to > f.to + tr.each && g.from <= f.to + tr.each * 2 && g.from > f.to - tr.each && overlap(f.seen.at(-1).slice(1, 5), g.seen[0].slice(1, 5)) > 0.1);
    if (long < 0.5 && f.looks < 3 && tr.fine) continue;
    const s = 0.35 + Math.min(0.25, f.looks * 0.02) + Math.min(0.2, f.high * 0.5) + (tr.fine ? 0.1 : -0.1);
    const half = tr.each / 2;
    // In the middle of the picture nobody comes from nowhere: it is a door, a car, somebody in front, or a figure that was only
    // not found for a while. It has to be there for longer to be told, is much less sure, and is told as what it is: seen from then on.
    const brief = tr.fine && long < 1.2;
    if (f.from > first + tr.each * 0.6 && f.from > RIM && !other && !(brief && !rim(f.seen[0]))) {
      const side = rim(f.seen[0]);
      out.push({ kind: 'comes in', at_s: f.from - half, to_s: f.to, what: side ? `somebody comes in ${side}` : 'somebody is seen from here on', high: r2(f.high), sure: sure(s - (side ? LESS.side : LESS.found)), by: ['people'] });
    }
    if (f.to < last - tr.each * 0.6 && f.to < tr.dur - RIM && !after && !(brief && !rim(f.seen.at(-1)))) {
      const side = rim(f.seen.at(-1));
      out.push({ kind: 'goes out', at_s: f.to + half, from_s: f.from, what: side ? `somebody goes out ${side.replace('from', 'to')}` : 'somebody is not seen any more', high: r2(f.high), sure: sure(s - (side ? LESS.side : LESS.found)), by: ['people'] });
    }
  }
  return figures;
}

// ---------- what a body does ----------

// What the joints of a body tell by themselves, whoever it is: an arm goes up, it jumps, it goes down or gets up. Lengths are
// in torsos, from the neck to the hips, so that near and far bodies are held to the same. Only of a clip that was followed.
const RAISED = 0.35; const LEAPS = 0.45; const DROPS = 1.1;
function bodyOf(tr, f) {
  const out = []; let [dy, k0] = [0, null];
  for (const look of tr.people) {
    if (look.t < f.from - 1e-6 || look.t > f.to + 1e-6) continue;
    const b = f.seen.find((s) => Math.abs(s[0] - look.t) < 1e-6)?.slice(1, 5); const j = b && (look.j ?? []).find((x) => holds(b, x[1]) && holds(b, x[2]));
    const k = Math.min(tr.n, bin(look.t)); for (let i = k0 ?? k; i < k; i++) dy += (tr.y[i] || 0) * STEP; k0 = k;
    if (!j) continue;
    const long = Math.hypot((j[2][0] - j[1][0]) * tr.wide, j[2][1] - j[1][1]); if (long < 0.05) continue;
    // How high its neck is where the camera has not moved, and how far each hand is over it.
    out.push({ t: look.t, long, neck: j[1][1] + dy, hands: [j[3], j[4]].map((w) => (w ? (j[1][1] - w[1]) / long : null)) });
  }
  return out;
}
const middle = (list) => { const s = [...list].sort((a, b) => a - b); return s[s.length >> 1]; };
function bodies(tr, figures, out) {
  if (!tr.fine) return;
  const each = tr.each;
  for (const f of figures) {
    const rows = bodyOf(tr, f); if (rows.length < 4) continue;
    let run = null; const raised = [];
    for (const r of rows) {
      const up = r.hands.filter((h) => h !== null && h > RAISED).length; if (!up) continue;
      if (run && r.t - run.to <= each * 2.6) { run.to = r.t; run.n++; run.both += up === 2; } else { run = { from: r.t, to: r.t, n: 1, both: up === 2 ? 1 : 0 }; raised.push(run); }
    }
    for (const r of raised) {
      if (r.n < 2 || r.from < RIM || r.from <= rows[0].t + 1e-6) continue;
      const both = r.both >= r.n / 2; out.push({ kind: 'arms up', at_s: r.from - each / 2, to_s: r.to + each / 2, what: both ? 'somebody throws both arms up' : 'somebody raises an arm', sure: sure(0.5 + Math.min(0.25, r.n * 0.04) + (both ? 0.1 : 0)), by: ['people'] });
    }
    const long = middle(rows.map((r) => r.long));
    for (let i = 1; i + 1 < rows.length; i++) {
      const [a, b] = [rows.filter((r) => r.t < rows[i].t && r.t >= rows[i].t - 0.9), rows.filter((r) => r.t > rows[i].t && r.t <= rows[i].t + 0.9)]; if (!a.length || !b.length) continue;
      const top = rows[i].neck; if ([...a, ...b].some((r) => r.neck < top)) continue;
      const [low, back] = [Math.max(...a.map((r) => r.neck)), Math.max(...b.map((r) => r.neck))];
      if (Math.min(low, back) - top >= LEAPS * long) { const from = a.findLast((r) => r.neck >= low - long * 0.1)?.t ?? a[0].t; out.push({ kind: 'jumps', at_s: rows[i].t, from_s: from, to_s: b.find((r) => r.neck >= back - long * 0.1)?.t ?? b.at(-1).t, what: 'somebody jumps', sure: sure(0.45 + Math.min(0.35, (Math.min(low, back) - top) / long * 0.25)), by: ['people'] }); i += 2; }
    }
    for (let i = 0; i < rows.length; i++) {
      const later = rows.filter((r) => r.t > rows[i].t && r.t <= rows[i].t + 1.1); const after = rows.filter((r) => r.t > rows[i].t + 1.1 && r.t <= rows[i].t + 2); if (!later.length || after.length < 2) continue;
      const d = middle(after.map((r) => r.neck)) - rows[i].neck; if (Math.abs(d) < DROPS * long) continue;
      out.push({ kind: d > 0 ? 'goes down' : 'gets up', at_s: rows[i].t, to_s: later.at(-1).t, what: d > 0 ? 'somebody goes down' : 'somebody gets up', sure: sure(0.45 + Math.min(0.25, (Math.abs(d) / long - DROPS) * 0.2)), by: ['people'] }); while (i + 1 < rows.length && rows[i + 1].t < later.at(-1).t) i++;
    }
  }
}

// ---------- faces ----------

// A face that begins to look at the camera is turned no further than this, in radians, and one that does so already looks away when
// it is turned twice as far: the angle of a face is only known to about a fifth of a radian.
const STRAIGHT = 0.35; const AWAY = 0.65; const TILTED = 0.45;
export function looksOf(tr) {
  // Of each look the face that is turned to the camera most, in the middle of it and the two beside it on each side.
  const one = tr.people.map((p) => { const on = p.f.filter((b) => b[3] >= 0.045 && Math.abs(b[5]) <= TILTED && Math.abs(b[4]) < 3).sort((a, b) => Math.abs(a[4]) - Math.abs(b[4]))[0]; return { t: p.t, off: on ? Math.abs(on[4]) : NaN, high: on?.[3] ?? 0 }; });
  const near = tr.fine ? 2 : 0; const out = []; let run = null;
  one.forEach((p, i) => {
    const list = one.slice(Math.max(0, i - near), i + near + 1).map((x) => x.off).filter(num); const off = list.length > near ? middle(list) : NaN;
    if (run && !(off <= AWAY) && (num(off) || p.t - run.to > tr.each * 4.1)) run = null;
    if (!(off <= (run ? AWAY : STRAIGHT))) return;
    if (run) { run.to = p.t; run.n++; run.high = Math.max(run.high, p.high); } else { run = { from: p.t, to: p.t, n: 1, high: p.high }; out.push(run); }
  });
  return out.filter((r) => r.n >= (tr.fine ? 3 : 1));
}
// That somebody looks is right for nearly all of the time it is told for; when it began is not: a face is found once it is near enough, and
// its angle comes and goes. So it is told as what is so from then on, and `sure` is of that.
function faces(tr, out) {
  const looks = looksOf(tr); const [first, last] = [tr.people[0]?.t ?? 0, tr.people.at(-1)?.t ?? 0];
  for (const r of looks) {
    const s = 0.45 + Math.min(0.3, r.high * 1.5) + (tr.fine ? 0.1 : -0.1);
    if (r.from > first + tr.each * 0.6 && r.from > RIM) out.push({ kind: 'looks at the camera', at_s: r.from - tr.each / 2, to_s: r.to + tr.each / 2, what: 'somebody looks at the camera, perhaps since before', sure: sure(s), by: ['faces'] });
    if (r.to < last - tr.each * 0.6 && r.to < tr.dur - RIM) out.push({ kind: 'looks away', at_s: r.to + tr.each / 2, from_s: r.from - tr.each / 2, what: 'nobody is seen looking at the camera any more', sure: sure(s - 0.35), by: ['faces'] });
  }
  return looks;
}

// ---------- sound ----------

const LAUGH = /laugh|giggl|chuckl|snicker|cackle/i;
const DULL = /^(silence|noise|speech|white_noise|background|static)$/i;
const plain = (label) => String(label).replace(/_/g, ' ');
function heard(tr, t) {
  let best = null;
  for (const w of tr.sounds) {
    if (w.t > t + 0.35 || w.t + (w.d || 1) < t) continue;
    for (const [label, conf] of w.top ?? []) if (!DULL.test(label) && conf >= 0.3 && (!best || conf > best[1])) best = [label, conf];
  }
  return best;
}
function sound(tr, out) {
  const { loud, n } = tr;
  for (const o of tr.onsets ?? []) {
    const [a, b] = [bin(o.at - 0.25), bin(o.at + 0.25)];
    // A line that begins is told with the words.
    if ((tr.voice[Math.min(n - 1, b)] || tr.voice[Math.min(n - 1, a)]) && o.rise < 20) continue;
    const name = heard(tr, o.at);
    out.push({ kind: 'a sound', at_s: o.at, what: name ? `${plain(name[0])} is heard` : o.slow ? 'a sound swells' : 'a loud sound', high: r2(o.rise), sure: sure((o.slow ? 0.35 : 0.45) + Math.min(0.35, (o.rise - 8) * 0.025) + (name ? 0.05 : 0)), by: ['sound'] });
  }
  // A laugh is heard in windows of a second, one every half: it begins in the first of them, about where the loudness rises.
  let run = null; const laughs = [];
  for (const w of tr.sounds) {
    const c = (w.top ?? []).filter(([l, conf]) => LAUGH.test(l) && conf >= 0.3).sort((a, b) => b[1] - a[1])[0];
    if (!c) continue;
    if (run && w.t <= run.to + 0.6) { run.to = w.t + (w.d || 1); run.sure = Math.max(run.sure, c[1]); } else { run = { from: w.t, to: w.t + (w.d || 1), sure: c[1] }; laughs.push(run); }
  }
  for (const l of laughs) {
    let [k0, best] = [bin(l.from + 0.4), 0];
    for (let k = Math.max(1, bin(l.from)); k <= Math.min(n - 1, bin(l.from + 1)); k++) { const d = loud[k] - (loud[k - 1] ?? loud[k]); if (d > best) { best = d; k0 = k; } }
    l.at = Math.min(l.to, (k0 + 1) * STEP);
    out.push({ kind: 'a laugh', at_s: l.at, to_s: l.to, what: 'somebody laughs', sure: sure(l.sure), by: ['sound'] });
  }
  tr.laughs = laughs;
  return laughs;
}

// ---------- words ----------

// A pause that parts one thing said from the next.
const PAUSE = 0.6;
// What is said, sentence by sentence: [{ from, to, text, whole }]. said: rows of speech.text with their words.
export function linesOf(said, dur) {
  const out = [];
  for (const s of [...said ?? []].sort((a, b) => a.in_s - b.in_s)) {
    const words = (Array.isArray(s.words) ? s.words : []).filter((w) => num(w?.[0]) && num(w?.[1]) && w[1] >= w[0]);
    const list = words.length ? words : [[s.in_s, s.out_s, s.text ?? '']];
    let line = null;
    for (const [a, b, w] of list) {
      const last = line?.words.at(-1);
      if (line && a - line.to < PAUSE && !/[.!?…。！？]["'”’)]*$/.test(last)) { line.words.push(String(w ?? '')); line.to = Math.max(line.to, b); } else { line = { from: a, to: b, words: [String(w ?? '')], by: s.speaker ?? null }; out.push(line); }
    }
  }
  return out.map((l) => ({ from: l.from, to: l.to, by: l.by, text: l.words.join(' ').replace(/\s+/g, ' ').trim(), many: l.words.length, whole: l.from > 0.12 && l.to < dur - 0.12 }));
}
function words(tr, lines, out) {
  for (const [i, l] of lines.entries()) {
    const before = lines[i - 1]; const after = lines[i + 1];
    if (l.from > 0.12 && (!before || l.from - before.to >= PAUSE)) out.push({ kind: 'speech begins', at_s: l.from, what: 'somebody begins to speak', sure: 0.85, by: ['words'] });
    if (l.to < tr.dur - 0.12 && (!after || after.from - l.to >= PAUSE)) out.push({ kind: 'speech ends', at_s: l.to, what: 'nobody speaks any more', sure: 0.85, by: ['words'] });
  }
}

// What was laughed at is what was there just before: the last thing that was said, or else the last sound or movement.
const JUST = 4;
function before(laughs, lines, out) {
  for (const l of laughs) {
    const line = lines.filter((x) => x.from < l.at - 0.2 && x.to > l.at - JUST).at(-1);
    const other = out.filter((e) => ['movement peaks', 'a sound'].includes(e.kind) && e.at_s < l.at - 0.3 && e.at_s > l.at - JUST).sort((a, b) => a.at_s - b.at_s).at(-1);
    const from = line ? line.from : other ? other.from_s ?? other.at_s : null; if (from === null) continue;
    out.push({ kind: 'before a laugh', at_s: from, to_s: l.at, what: `what ${line ? 'was said' : other.kind === 'a sound' ? 'was heard' : 'happened'} just before somebody laughs`, sure: sure(l.sure * (line ? 0.85 : 0.65)), by: [line ? 'words' : other.by[0], 'sound'] });
    l.from_before = from;
  }
}

// ---------- all of it ----------

// { events, lines, led, looks, figures, laughs } of one clip, the events in the order of time. said: rows of speech.text
// ({ in_s, out_s, text, words }) of what the asker may have the times of. closed: [[a, b]] of what is held back, of which nothing is in tr.
export function eventsOf(tr, said = [], closed = []) {
  const out = [];
  camera(tr, out);
  movement(tr, out);
  const figures = people(tr, out);
  bodies(tr, figures, out);
  const looks = faces(tr, out);
  const laughs = sound(tr, out);
  const lines = linesOf(said, tr.dur);
  words(tr, lines, out);
  before(laughs, lines, out);
  // Over a cut nothing goes on: what seems to begin or end there is only the next shot. Nor does it at the edge of what is held back: it is only
  // not known any more, until something is measured again, which is up to three tenths later of a clip that was followed, and up to `each` for who is there.
  const near = (t) => tr.limits.some(([a, b]) => t > a - 0.25 && t < b + 0.25);
  // Nor where the pictures of a movie break off before its end.
  const unseen = tr.until < tr.dur - 1 ? [...closed, [tr.until, tr.dur]] : closed;
  const shut = (t, most, of = unseen) => of.some(([a, b]) => t > a - most && t < b + most + (tr.fine ? 0.35 : 0));
  const gone = (e) => (['a laugh', 'before a laugh', 'a sound'].includes(e.kind) ? false : e.kind.startsWith('speech') ? shut(e.at_s, PAUSE, closed) : near(e.at_s) || shut(e.at_s, e.by.includes('picture') ? 0.25 : Math.max(0.25, tr.each * 0.6)));
  const events = out.filter((e) => e.at_s >= 0 && e.at_s <= tr.dur && !gone(e))
    .map((e) => ({ ...e, at_s: r2(e.at_s), ...(num(e.from_s) ? { from_s: r2(Math.max(0, e.from_s)) } : {}), ...(num(e.to_s) ? { to_s: r2(Math.min(tr.dur, e.to_s)) } : {}) }))
    .sort((a, b) => a.at_s - b.at_s || (a.kind < b.kind ? -1 : 1));
  return { events, lines, led: ledOf(tr), looks, figures, laughs };
}
