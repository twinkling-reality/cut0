// What really happens in the clips of a made-up trip, second by second, for run.mjs to hold cut0's answers against. The
// film is drawn by a maker of its own, which writes down what it drew: truth.json, and for each clip a plan of who goes
// where and how the camera is led (work/specs) and what can be seen five times a second (work/facts.jsonl).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const mix = (a, b, u) => a + (b - a) * u;
const smooth = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
function along(rows, t, i) {
  if (!rows?.length) return 0;
  if (t <= rows[0][0]) return rows[0][i] ?? 0;
  for (let k = 1; k < rows.length; k++) if (t < rows[k][0]) { const [a, b] = [rows[k - 1], rows[k]]; return mix(a[i] ?? 0, b[i] ?? 0, (t - a[0]) / Math.max(1e-6, b[0] - a[0])); }
  return rows.at(-1)[i] ?? 0;
}
const eased = (rows, t, i) => { const w = 0.22; return (along(rows, t - w, i) + 2 * along(rows, t - w / 2, i) + 3 * along(rows, t, i) + 2 * along(rows, t + w / 2, i) + along(rows, t + w, i)) / 9; };

// Which way the camera looks at a second of the clip, without the hand that is never still: { yaw, pitch, fov, at }.
function cameraAt(c, cam, now) {
  const t = now + c.t0; const people = new Map(c.people.map((p) => [p.who, p]));
  let from = [eased(cam.pos, t, 1), eased(cam.pos, t, 2), eased(cam.pos, t, 3)]; let to;
  const spot = (p, s) => [eased(p.path, s, 1), eased(p.path, s, 3), eased(p.path, s, 2)];
  if (cam.follow) {
    const m = [0, 0, 0]; let n = 0; const lag = Math.max(0, cam.follow.lag ?? 0.35);
    for (const w of cam.follow.who) for (const d of [0, 0.5, 1]) {
      let s = null;
      if (people.has(w)) s = spot(people.get(w), t - lag * d);
      else if (w.startsWith('thing:')) { const x = c.things.find((q) => `thing:${q.id}` === w); if (x?.path) s = [eased(x.path, t - lag * d, 1), eased(x.path, t - lag * d, 2), eased(x.path, t - lag * d, 3)]; }
      if (s) { for (let i = 0; i < 3; i++) m[i] += s[i]; n++; }
    }
    to = m.map((v, i) => v / Math.max(1, n) + [0, cam.follow.up, 0][i] + (cam.follow.lead?.[i] ?? 0));
  } else to = [eased(cam.at, t, 1), eased(cam.at, t, 2), eased(cam.at, t, 3)];
  if (cam.rides && people.has(cam.rides)) { const q = spot(people.get(cam.rides), t); from = from.map((v, i) => v + q[i]); if (!cam.follow) to = to.map((v, i) => v + q[i]); }
  let yaw = 0;
  for (const f of c.faults ?? []) if (f.kind === 'leaves') yaw += (f.side ?? 1) * (f.much ?? 1) * smooth(f.from, f.from + 1.1, now) * (1 - smooth(f.to - 0.6, f.to + 0.4, now));
  const d = to.map((v, i) => v - from[i]); const far = Math.hypot(...d) || 1;
  return { yaw: Math.atan2(-d[0], -d[2]) + yaw, pitch: Math.asin(d[1] / far), fov: eased(cam.fov, t, 1), far, from };
}
// How fast the picture goes by because of it, in widths of the picture a second, ten times a second: { speed, x }.
export function cameraTruth(spec, cam) {
  const n = Math.round(spec.dur * 10); const speed = []; const x = [];
  const wide = spec.w >= spec.h ? 1 : spec.w / spec.h; // `fov` is that of the long side
  for (let k = 0; k < n; k++) {
    const [a, b] = [cameraAt(spec, cam, k / 10), cameraAt(spec, cam, (k + 1) / 10)];
    const f = (a.fov * Math.PI) / 180 * wide; let dy = b.yaw - a.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const grow = Math.log(Math.tan((a.fov * Math.PI) / 360) / Math.tan((b.fov * Math.PI) / 360)) + Math.log(a.far / b.far);
    speed.push((Math.hypot(dy, b.pitch - a.pitch) / f) * 10 + Math.abs(grow) * 5); x.push((-dy / f) * 10);
  }
  return { speed, x };
}

// How far somebody's face is turned away from the camera at a second of the clip, in radians, as the maker turns bodies and heads.
function turnedAway(p, spec, cam, now) {
  const t = now + spec.t0; const spot = (s) => [eased(p.path, s, 1), eased(p.path, s, 2)]; const round = (x) => Math.atan2(Math.sin(x), Math.cos(x));
  const step = (s) => { const [a, b] = [spot(s - 0.15), spot(s + 0.15)]; const [dx, dz] = [b[0] - a[0], b[1] - a[1]]; return Math.hypot(dx, dz) > 0.03 ? Math.atan2(dx, dz) : null; };
  const way = (s) => { for (let i = 0; i < 60; i++) { const w = step(s - i * 0.2); if (w !== null) return w; } for (let i = 1; i < 60; i++) { const w = step(s + i * 0.2); if (w !== null) return w; } return 0; };
  let v; const val = (r) => (r[1] > 90 ? way(t) : r[1]);
  if (!p.face?.length) v = way(t); else { v = val(p.face[0]); for (const r of p.face.slice(1)) if (t > r[0] - 0.25) v += round(val(r) - v) * smooth(r[0] - 0.25, r[0] + 0.25, t); }
  for (const [i, r] of (p.gaze ?? []).entries()) { const e = p.gaze[i + 1]?.[0] ?? 1e9; if (r[1] < 90) v += r[1] * smooth(r[0] - 0.2, r[0] + 0.2, t) * (1 - smooth(e - 0.2, e + 0.2, t)); }
  const { from } = cameraAt(spec, cam, now); const [x, z] = spot(t);
  return Math.abs(round(v - Math.atan2(from[0] - x, from[2] - z)));
}

export function readTruth(folder) {
  const truth = JSON.parse(fs.readFileSync(path.join(folder, 'truth.json'), 'utf8'));
  const rows = new Map();
  for (const l of fs.readFileSync(path.join(folder, 'work/facts.jsonl'), 'utf8').split('\n')) if (l) { const r = JSON.parse(l); rows.set(r.id, r); }
  const plans = new Map();
  for (const f of fs.readdirSync(path.join(folder, 'work/specs'))) { const s = JSON.parse(fs.readFileSync(path.join(folder, 'work/specs', f), 'utf8')); plans.set(s.id, { spec: s, key: f.replace(/\.json$/, '') }); }
  return { truth, rows, plans };
}

// ---------- what happens when ----------

const r2 = (x) => Math.round(x * 100) / 100;
const sha = (x) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 16);
// The row of what can be seen in a clip is kept under the sum of its plan, made before the camera for it was chosen.
// A trip that was drawn again has more than one maker, and the row may be kept under any of them.
export function seenRow(rows, spec, makers) { const { cam: _cam, ...plain } = spec; return makers.map((m) => rows.get(sha([plain, m]))).find(Boolean) ?? null; }

// Where somebody or something in the plan starts to do something else, in seconds of the clip.
function beginsIn(spec) {
  const out = []; const put = (t) => { const s = t - spec.t0; if (s > 0.3 && s < spec.dur - 0.2) out.push(r2(s)); };
  const walks = (path, [x, z]) => { for (let i = 0; i < path.length; i++) { const v = (a, b) => (a && b ? Math.hypot(b[x] - a[x], b[z] - a[z]) / Math.max(1e-6, b[0] - a[0]) : 0); if (Math.abs(v(path[i - 1], path[i]) - v(path[i], path[i + 1])) > 0.4) put(path[i][0]); } };
  for (const p of spec.people) { for (const a of p.acts ?? []) if (a.from > 0) put(a.from); walks(p.path, [1, 2]); }
  for (const t of spec.things) { if (t.path) walks(t.path, [1, 3]); for (const k of t.keys ?? []) { put(k.t); if (k.fly) put(k.t - k.fly); } }
  for (const f of spec.faults ?? []) { put(spec.t0 + f.from); put(spec.t0 + f.to); }
  return out.sort((a, b) => a - b);
}

// { id, file, dur, take, moments, events: { kind: [second] }, also: seconds at which something else really begins, best: the
// three seconds one would take [[from, to]] } of every clip that shows something of its own.
export function truthOf(folder, { ledOf, long = 3 }) {
  const { truth, rows, plans } = readTruth(folder);
  const makers = fs.readdirSync(path.join(folder, 'work/bin')).filter((x) => x.startsWith('maker-'));
  const out = [];
  for (const c of truth.clips) {
    const spec = plans.get(c.id)?.spec; if (!spec || c.edited) continue;
    const ev = { 'camera starts': [], 'camera settles': [], 'comes in': [], 'goes out': [], 'looks at the camera': [], 'movement begins': [], 'movement peaks': [], 'a sound': [], 'speech begins': [], 'speech ends': [] };
    const cam = cameraTruth(spec, spec.cams[spec.cam ?? 0]);
    // While the camera is shaken or left running nobody could say when it is led.
    const wild = (c.faults ?? []).filter((f) => ['shake', 'floor'].includes(f.kind)).map((f) => [f.from - 0.5, f.to + 0.5]);
    const quiet = (t) => !wild.some(([a, b]) => t >= a && t <= b);
    for (const r of ledOf({ n: cam.speed.length, speed: cam.speed, x: cam.x })) {
      if (r.from > 4 && quiet(r.from / 10)) ev['camera starts'].push(r.from / 10);
      if (r.to < cam.speed.length - 6 && quiet(r.to / 10)) ev['camera settles'].push((r.to + 1) / 10);
    }
    for (const s of c.seen) { if (s.from > 0.4 && s.to - s.from >= 0.5) ev['comes in'].push(s.from); if (s.to < c.dur - 0.4 && s.to - s.from >= 0.5) ev['goes out'].push(s.to); }
    const row = seenRow(rows, spec, makers);
    let run = null; const looks = [];
    for (const [t, ...who] of row?.rows ?? []) {
      const near = who.some(([name, , face, , top, , bottom]) => { const p = name.startsWith('who:') && face >= 0.3 && bottom - top >= 0.3 && spec.people.find((q) => q.who === name.slice(4)); return p && turnedAway(p, spec, spec.cams[spec.cam ?? 0], t) < 0.35; });
      if (near) { if (run && t - run.to < 0.5) run.to = t; else looks.push(run = { from: t, to: t }); }
    }
    // Without that row nobody knows who looks where: then nothing is held against it, and it is not that nobody looks.
    if (!row) delete ev['looks at the camera'];
    else for (const l of looks) if (l.from > 0.4 && l.to - l.from >= 0.5) ev['looks at the camera'].push(r2(l.from - 0.1));
    for (const m of c.moments) if (m.whole) { if (m.from > 0.3) ev['movement begins'].push(m.from); ev['movement peaks'].push(m.at); }
    for (const s of c.sounds) if (s.at > 0.5 && s.level > -26) ev['a sound'].push(s.at);
    const says = c.says.filter((s) => s.clear); for (const s of says) { if (s.at > 0.15) ev['speech begins'].push(s.at); if (s.to < c.dur - 0.15) ev['speech ends'].push(s.to); }
    // The three seconds one would take: what they were filming for, whole and free of faults; a line said whole counts too.
    const bad = (c.bad ?? []).concat((c.faults ?? []).filter((f) => !['late', 'early', 'fails'].includes(f.kind))); const free = (a, b) => !bad.some((x) => x.from < b - 0.15 && x.to > a + 0.15);
    const put = (list, a, b) => { const at = Math.max(0, Math.min(c.dur - long, a)); if (c.dur >= long + 1 && free(at, at + long)) list.push([r2(at), r2(at + long)]); void b; };
    const best = []; const lines = [];
    for (const m of c.moments) if (m.whole) { const mid = m.to - m.from <= long ? (m.from + m.to) / 2 : Math.min(m.to - long / 2, Math.max(m.from + long / 2, m.at + 0.2)); put(best, mid - long / 2); }
    for (const s of says) if (s.whole && s.to - s.at <= long) put(lines, (s.at + s.to) / 2 - long / 2);
    out.push({ id: c.id, file: c.file, dur: c.dur, move: c.shot?.move, moments: c.moments, take: c.take, faults: c.faults, events: ev, also: beginsIn(spec), sounds: c.sounds, says: c.says, best, lines, looks: row ? looks.map((l) => [r2(l.from - 0.1), r2(l.to + 0.1)]) : null });
  }
  return out;
}
