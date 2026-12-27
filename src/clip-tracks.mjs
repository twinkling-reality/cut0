// What was measured of a clip laid side by side, ten times a second: how the camera moved, what moved by itself, who was
// in the picture and which way they looked, how loud it was, where somebody spoke, and where the picture is sharp and light.
// clip-events.mjs reads out of it what happens when, clip-seconds.mjs which seconds one would take.
//
// Two readings can stand behind it. Every clip has the one of once a second (vision.frames), with the change from frame to
// frame (motion.ydif) that tells when inside that second something began. A clip that was followed (clip.follow, by
// cut0-extract follow) has the camera's own movement ten times a second, what moves besides, and people five times a
// second: then an edge is known to about a tenth of a second and not to half of one. `fine` says which it was.
import { cameraWay } from './camera-way.mjs';

export const FOLLOW = 'clip.follow';
export const STEP = 0.1;
const EDGE = 0.05;

const num = (x) => typeof x === 'number' && Number.isFinite(x);
export const empty = (n) => new Float32Array(n).fill(NaN);
export const at = (k) => (k + 0.5) * STEP;
export const bin = (t) => Math.floor(t / STEP + 1e-6);

// The mean of a row around each of its places, `far` places to each side, the near ones counted more. What is not known stays so.
export function calm(row, far) {
  const out = empty(row.length);
  for (let k = 0; k < row.length; k++) {
    if (!num(row[k])) continue;
    let s = 0; let w = 0;
    for (let j = Math.max(0, k - far); j <= Math.min(row.length - 1, k + far); j++) if (num(row[j])) { const u = 1 - Math.abs(j - k) / (far + 1); s += u * row[j]; w += u; }
    out[k] = s / w;
  }
  return out;
}
// Short gaps closed by what lies on both sides of them.
function closed(row, most) {
  for (let k = 0; k < row.length; k++) {
    if (num(row[k])) continue;
    let b = k; while (b < row.length && !num(row[b])) b++;
    if (k > 0 && b < row.length && b - k <= most) for (let j = k; j < b; j++) row[j] = row[k - 1] + ((row[b] - row[k - 1]) * (j - k + 1)) / (b - k + 1);
    k = b;
  }
  return row;
}
// Points at any times as a row, straight lines between them, held on for a little at both ends.
function between(points, n, { reach = 1.6 } = {}) {
  const out = empty(n); const list = points.filter(([t, v]) => num(t) && num(v)).sort((a, b) => a[0] - b[0]);
  let j = 0;
  for (let k = 0; k < n && list.length; k++) {
    const t = at(k);
    while (j + 1 < list.length && list[j + 1][0] <= t) j++;
    const [a, b] = [list[j], list[j + 1]];
    if (t < a[0]) out[k] = a[0] - t <= reach ? a[1] : NaN;
    else if (!b) out[k] = t - a[0] <= reach ? a[1] : NaN;
    else out[k] = b[0] - a[0] <= reach * 1.5 ? a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]) : t - a[0] < b[0] - t ? (t - a[0] <= reach / 2 ? a[1] : NaN) : b[0] - t <= reach / 2 ? b[1] : NaN;
  }
  return out;
}
const ordered = (row) => Float32Array.from(row).filter(num).sort();
export const share = (row, q) => { const s = ordered(row); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))] : NaN; };

// How much the picture changes, a tenth of a second at a time. A film of 60 pictures a second changes half as much from one
// to the next as one of 30, so what counts is all the change of the tenth together.
function changeOf(ydif, n) {
  const out = empty(n);
  const { times, values } = ydif ?? {};
  if (!Array.isArray(times) || !Array.isArray(values)) return out;
  const sum = new Float32Array(n); const many = new Uint16Array(n); let step = 0; let steps = 0;
  for (let i = 1; i < values.length; i++) {
    const d = times[i] - times[i - 1]; if (d > 0 && d < 0.2) { step += d; steps++; }
    const k = bin(times[i] - d / 2);
    if (k >= 0 && k < n && num(values[i]) && d > 0 && d < 0.5) { sum[k] += values[i]; many[k]++; }
  }
  const per = steps ? STEP / (step / steps) : 3;
  for (let k = 0; k < n; k++) if (many[k]) out[k] = (sum[k] / many[k]) * per;
  return closed(out, 3);
}

// The camera from once a second: what it did at each second is known, and when in between it changed is told by the picture's
// change from frame to frame, which jumps at the same moment.
function camCoarse(frames, change, n) {
  const pts = frames.filter((f) => Array.isArray(f.moves) && num(f.moves[0])).map((f) => { const way = cameraWay(f); return { t: f.t + EDGE, x: way.x, y: way.y, grow: way.grow || 0 }; });
  const rows = { x: empty(n), y: empty(n), grow: empty(n) };
  if (!pts.length) return rows;
  const speed = (p) => Math.hypot(p.x, p.y) + Math.abs(p.grow) / 2;
  const put = (k, p) => { for (const i of ['x', 'y', 'grow']) rows[i][k] = p[i]; };
  for (let k = 0; k < Math.min(n, bin(pts[0].t) + 1); k++) put(k, pts[0]);
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i], pts[i + 1]]; const [ka, kb] = [bin(a.t), bin(b.t)];
    if (b.t - a.t > 3) continue;
    let cut = (ka + kb) / 2;
    if (Math.abs(speed(a) - speed(b)) > 0.05) {
      // Where the change splits the second into the two that differ most, the one that goes with the faster camera the higher.
      let best = 0;
      for (let k = ka + 1; k <= kb; k++) {
        const mean = (p, q) => { let s = 0; let m = 0; for (let j = p; j < q; j++) if (num(change[j])) { s += change[j]; m++; } return m ? s / m : NaN; };
        const d = (mean(ka, k) - mean(k, kb + 1)) * (speed(a) > speed(b) ? 1 : -1);
        if (d > best) { best = d; cut = k; }
      }
      for (let k = ka; k <= kb && k < n; k++) put(k, k < cut ? a : b);
    } else for (let k = ka; k <= kb && k < n; k++) { const u = (k - ka) / Math.max(1, kb - ka); put(k, { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, grow: a.grow + (b.grow - a.grow) * u }); }
  }
  const z = pts.at(-1); for (let k = Math.max(0, bin(z.t)); k < Math.min(n, bin(z.t) + 15); k++) put(k, z);
  return rows;
}

// Where a sound begins that stands out from what was there just before: [{ at, rise, high }]. A value of the loudness is that of
// the 400 ms that end where it stands, so it jumps with the first of them that has the sound in it.
const RISES = 8;
// A swell: so many decibels within so many twentieths of a second, after as steady a time before it.
const SWELL = 12; const SWELLS = 9;
function onsetsOf(v, t0, step) {
  const per = Math.max(1, Math.round(0.05 / step)); const out = []; const floor = share(Float32Array.from(v), 0.15);
  const one = (i) => (num(v[i]) ? v[i] : NaN);
  for (let i = 3 * per; i + 3 * per < v.length; i += 1) {
    let low = Infinity; for (let j = Math.max(0, i - 7 * per); j < i; j++) if (num(v[j])) low = Math.min(low, v[j]);
    const high = Math.max(one(i), one(i + per), one(i + 2 * per), one(i + 3 * per)); const jump = one(i) - one(i - per);
    if (!(high - low >= RISES) || !(high >= floor + RISES) || !(jump >= 2.5) || !(jump >= one(i + per) - one(i)) || !(jump > one(i - per) - one(i - 2 * per))) continue;
    const at = Math.max(0, t0 + (i - 0.5) * step); const last = out.at(-1);
    if (last && at - last.at < 0.3) { if (high - low > last.rise + 3) Object.assign(last, { rise: high - low, high }); continue; }
    out.push({ at, rise: high - low, high });
  }
  // A sound that swells, as a gust or a cheer, has no such edge: it is told from where it leaves what was heard before it.
  const swells = [];
  for (let i = 4 * per; i + SWELL * per < v.length; i++) {
    const low = one(i); const high = one(i + SWELL * per); if (!(high - low >= SWELLS) || !(high >= floor + SWELLS) || !(one(i + per) - low >= 0.5) || !(Math.abs(low - one(i - 4 * per)) <= 2)) continue;
    let climbs = true; for (let j = i; j < i + SWELL * per; j++) if (one(j + 1) < one(j) - 1) climbs = false;
    const at = Math.max(0, t0 + (i + 0.5) * step); if (!climbs || out.some((o) => o.at > at - 0.5 && o.at < at + SWELL * 0.05 + 0.2) || (swells.length && at - swells.at(-1).at < 1)) continue;
    swells.push({ at, rise: high - low, high, slow: true });
  }
  return [...out, ...swells].sort((p, q) => p.at - q.at);
}
const boxes = (list) => (Array.isArray(list) ? list : []).map((b) => (Array.isArray(b) ? b : b?.box)).filter((b) => Array.isArray(b) && b.length >= 4 && b.slice(0, 4).every(num));

// of: what was measured, by its name, with nothing in it of what is held back:
//   frames (vision.frames), change (motion.ydif), loud (loudness.momentary), sound (sound.windows), shots (clip.shots),
//   follow (clip.follow), said: [{ in_s, out_s, words }].
export function tracksOf(of, { dur, wide = 16 / 9 } = {}) {
  const n = Math.max(1, Math.round(dur / STEP));
  const frames = (of.frames?.frames ?? []).filter((f) => num(f?.t) && f.t >= 0).sort((a, b) => a.t - b.t);
  const follow = of.follow?.moves?.length ? of.follow : null;
  const change = changeOf(of.change, n);
  const out = { n, dur, wide, fine: !!follow, change, limits: [...of.shots?.changes ?? [], ...of.shots?.flashes ?? []].map((x) => [x.from_s, x.to_s]) };

  if (follow) {
    const [x, y, grow, turn, share, own, wideOf, ax, ay] = Array.from({ length: 9 }, () => empty(n));
    for (const m of follow.moves) {
      const k = bin(m[0] - EDGE); if (k < 0 || k >= n) continue;
      if (m.length < 10) continue;
      [x[k], y[k], grow[k], turn[k], share[k], own[k], wideOf[k], ax[k], ay[k]] = m.slice(1);
    }
    for (const r of [x, y, grow, turn, share, own, wideOf, ax, ay]) closed(r, 5);
    Object.assign(out, { x, y, grow, turn, share, own, of: wideOf, ax, ay, until: follow.moves.at(-1)[0] });
    out.people = follow.people.map((p) => ({ t: p.t, p: p.p ?? [], f: p.f ?? [], j: p.j ?? [] }));
    // How long it is from one look to the next: what is held back between two of them is no such time.
    const steps = follow.people.slice(1).map((p, i) => p.t - follow.people[i].t); const usual = [...steps].sort((a, b) => a - b)[steps.length >> 1]; const some = steps.filter((d) => d < 2 * usual);
    out.each = some.length ? some.reduce((a, b) => a + b, 0) / some.length : 0.2;
  } else {
    Object.assign(out, camCoarse(frames, change, n));
    out.own = empty(n);
    out.people = frames.map((f) => ({ t: f.t, p: boxes(f.human_boxes).map((b) => [...b.slice(0, 4), -1]), f: (f.face_boxes ?? []).filter((b) => boxes([b]).length).map((b) => [...(Array.isArray(b) ? b : b.box).slice(0, 4), num(b.yaw) ? b.yaw : 9, num(b.pitch) ? b.pitch : 9]), j: [], many: Math.max(Number(f.people) || 0, Number(f.faces) || 0) }));
    out.each = 1;
  }
  // The camera's speed in widths of the picture a second: how far the picture goes by, or grows from the middle to its edge.
  const speed = empty(n);
  const [sx, sy, sg] = [out.x, out.y, out.grow].map((r) => calm(r, follow ? 2 : 0));
  for (let k = 0; k < n; k++) if (num(sx[k])) speed[k] = Math.hypot(sx[k], sy[k] / wide) + Math.abs(sg[k] || 0) / 2;
  Object.assign(out, { x: sx, y: sy, grow: sg, speed });
  // What moves besides: what near things and a blurred picture leave over while the camera is led is taken off, as much of it
  // as there is for its speed where the least else moves. Without having been followed all the change of the picture stands for it.
  const rest = follow ? out.own : change; const per = [];
  for (let k = 0; k < n; k++) if (num(rest[k]) && speed[k] >= 0.1) per.push(rest[k] / speed[k]);
  const led = per.length > 5 ? share(Float32Array.from(per), 0.25) : 0;
  out.left = led;
  out.own = Float32Array.from(rest, (v, k) => (num(v) && num(speed[k]) ? Math.max(0, v - led * speed[k]) : NaN));

  const q = (name) => between(frames.map((f) => [f.t, f.quality?.[name]]), n);
  out.sharp = q('sharpness'); out.light = q('luma_mean');
  out.worth = between(frames.map((f) => [f.t, f.utility === true ? Math.min(0, f.aesthetics) : f.aesthetics]), n);

  const { t0 = 0, step, values } = of.loud ?? {};
  out.loud = empty(n);
  if (step > 0 && Array.isArray(values)) {
    // A value is that of the 400 ms that end where it stands.
    const best = new Map();
    values.forEach((v, i) => { const k = bin(t0 + i * step - 0.2); if (num(v) && v > -119 && k >= 0 && k < n) best.set(k, Math.max(best.get(k) ?? -Infinity, v)); });
    for (const [k, v] of best) out.loud[k] = v;
    closed(out.loud, 4);
    out.onsets = onsetsOf(values.map((v) => (num(v) ? Math.max(v, -80) : NaN)), t0, step);
  }
  out.voice = new Float32Array(n);
  for (const s of of.said ?? []) for (let k = Math.max(0, bin(s.in_s)); k < Math.min(n, bin(s.out_s) + 1); k++) out.voice[k] = 1;
  out.sounds = (of.sound?.windows ?? []).filter((w) => num(w?.t));
  return out;
}
