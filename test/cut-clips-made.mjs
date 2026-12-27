// Clips with known cuts, drawn in code: made-up places with a camera that stands, pans, shakes or whips, light
// that flashes or strobes, people who walk through, and the ways one shot becomes the next. What is true of each
// clip is known to the frame, so what a reader of shots says can be held against it (test/clip-shots.test.mjs,
// scripts/shots-eval.mjs). Nothing here is footage of anybody.
//
//   place(seed, kind)         a picture larger than the frame, that the camera looks at
//   planOf(spec)              how long a clip is, and its truth: [{ kind, from, to }]
//   drawn(spec)               every frame of it, as rgb24
//   writeClip(file, spec)     the same as a file, by ffmpeg
//
// Of a change between two shots, `from` is the first frame that is no longer the shot before alone and `to` the
// first that is the shot after alone. A hard cut has both on the same frame.
import { spawn } from 'node:child_process';
import { once } from 'node:events';

export const mulberry = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;

// Smooth noise of several sizes, one value for each point of w by h, 0 to 1.
function noiseField(w, h, rnd, { cell = 160, octaves = 5, gain = 0.5 } = {}) {
  const out = new Float32Array(w * h);
  let amp = 1; let sum = 0; let size = cell;
  for (let o = 0; o < octaves && size >= 2; o++) {
    const gw = Math.ceil(w / size) + 2; const gh = Math.ceil(h / size) + 2;
    const g = Float32Array.from({ length: gw * gh }, rnd);
    for (let y = 0; y < h; y++) {
      const fy = y / size; const y0 = fy | 0; let ty = fy - y0; ty = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < w; x++) {
        const fx = x / size; const x0 = fx | 0; let tx = fx - x0; tx = tx * tx * (3 - 2 * tx);
        const a = g[y0 * gw + x0]; const b = g[y0 * gw + x0 + 1]; const c = g[(y0 + 1) * gw + x0]; const d = g[(y0 + 1) * gw + x0 + 1];
        out[y * w + x] += amp * mix(mix(a, b, tx), mix(c, d, tx), ty);
      }
    }
    sum += amp; amp *= gain; size /= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

const PALETTES = [
  { sky: [150, 185, 225], far: [95, 115, 130], land: [70, 95, 50], thing: [170, 140, 105] },
  { sky: [235, 190, 140], far: [140, 100, 90], land: [85, 65, 50], thing: [60, 60, 85] },
  { sky: [200, 205, 208], far: [120, 125, 130], land: [105, 108, 112], thing: [55, 58, 62] },
  { sky: [18, 22, 40], far: [28, 32, 50], land: [22, 24, 30], thing: [190, 150, 80] },
  { sky: [120, 190, 200], far: [60, 120, 135], land: [40, 130, 140], thing: [200, 195, 180] },
  { sky: [215, 200, 180], far: [180, 150, 120], land: [150, 115, 80], thing: [90, 50, 35] },
];

// A place: sky, hills, ground and things that stand on it. Kinds: 'land', 'street' (many upright things),
// 'room' (large plain faces), 'water' (little contrast).
export function place(seed, kind = 'land', { w = 1500, h = 860, palette = null } = {}) {
  const rnd = mulberry(seed * 7919 + 13);
  const p = palette === null ? PALETTES[Math.floor(rnd() * PALETTES.length)] : PALETTES[palette % PALETTES.length];
  const rgb = new Uint8ClampedArray(w * h * 3);
  const soft = noiseField(w, h, rnd, { cell: 220, octaves: 6 });
  const fine = noiseField(w, h, rnd, { cell: 24, octaves: 4, gain: 0.65 });
  const ridge = noiseField(w, 1, rnd, { cell: 260, octaves: 6, gain: 0.55 });
  const horizon = h * (0.32 + rnd() * 0.2);
  const rough = kind === 'water' ? 22 : kind === 'room' ? 14 : 46;
  for (let x = 0; x < w; x++) {
    const top = horizon - (kind === 'room' ? 0 : (ridge[x] - 0.35) * h * 0.35);
    for (let y = 0; y < h; y++) {
      const i = y * w + x; const s = soft[i] - 0.5; const f = fine[i] - 0.5;
      let c; let k;
      if (y < top) { c = p.sky; k = s * 50 - (y / h) * 26; } else if (y < top + h * 0.1) { c = p.far; k = s * 60 + f * rough; } else { c = p.land; k = s * 70 + f * rough * 1.6 - ((y - top) / h) * 20; }
      rgb[i * 3] = c[0] + k; rgb[i * 3 + 1] = c[1] + k * 0.95; rgb[i * 3 + 2] = c[2] + k * 0.85;
    }
  }
  const things = kind === 'street' ? 46 : kind === 'room' ? 16 : kind === 'water' ? 7 : 24;
  for (let n = 0; n < things; n++) {
    const tw = (kind === 'room' ? 90 : 24) + rnd() * (kind === 'room' ? 260 : 90);
    const th = (kind === 'room' ? 60 : 40) + rnd() * (kind === 'street' ? 330 : 190);
    const tx = rnd() * w; const ty = horizon + (rnd() - 0.35) * h * 0.4;
    const tone = 0.55 + rnd() * 0.9; const hue = [rnd() * 60 - 30, rnd() * 50 - 25, rnd() * 60 - 30];
    const round = rnd() < 0.35; const bars = kind === 'street' && rnd() < 0.6;
    for (let y = Math.max(0, ty | 0); y < Math.min(h, ty + th); y++) {
      for (let x = Math.max(0, tx | 0); x < Math.min(w, tx + tw); x++) {
        if (round) { const dx = (x - tx - tw / 2) / (tw / 2); const dy = (y - ty - th / 2) / (th / 2); if (dx * dx + dy * dy > 1) continue; }
        const i = (y * w + x) * 3; const k = (fine[y * w + x] - 0.5) * 34 + (bars && ((x - tx) / 11 | 0) % 2 && ((y - ty) / 15 | 0) % 2 ? 46 : 0) - ((x - tx) / tw) * 22;
        for (let q = 0; q < 3; q++) rgb[i + q] = (p.thing[q] + hue[q]) * tone + k;
      }
    }
  }
  return { rgb, w, h, seed };
}

// People, as round shapes with a face of their own that walk through the frame: places are in the frame, 0 to 1.
export const walkers = (seed, n = 2, { speed = 0.25, size = 0.35 } = {}) => {
  const rnd = mulberry(seed + 101);
  return Array.from({ length: n }, () => ({ x: rnd(), y: 0.62 + rnd() * 0.2, vx: (rnd() - 0.5) * 2 * speed, size: size * (0.7 + rnd() * 0.6), colour: [rnd() * 220, rnd() * 200, rnd() * 220], sway: rnd() * 6 }));
};

// The camera: where it looks at time t in seconds, as the middle of its view in the place (0 to 1), how much of
// the place's height it sees, and its turn in radians.
const slowNoise = (seed, hz) => {
  const rnd = mulberry(seed + 977); const a = Array.from({ length: 6 }, (_, i) => ({ f: hz * (0.4 + i * 0.35) * (0.8 + rnd() * 0.4), p: rnd() * 6.283, k: 1 / (1 + i * 0.6) }));
  return (t) => a.reduce((s, w) => s + w.k * Math.sin(6.283 * w.f * t + w.p), 0) / 2.4;
};
export const CAMERA = {
  still: ({ x = 0.5, y = 0.5, sees = 0.6 } = {}) => () => ({ x, y, sees, turn: 0 }),
  pan: ({ x = 0.35, y = 0.5, sees = 0.55, vx = 0.05, vy = 0, zoom = 0 } = {}) => (t) => ({ x: x + vx * t, y: y + vy * t, sees: sees * Math.exp(-zoom * t), turn: 0 }),
  hand: ({ x = 0.5, y = 0.5, sees = 0.55, shake = 0.012, hz = 1.6, seed = 1, vx = 0 } = {}) => {
    const a = slowNoise(seed, hz); const b = slowNoise(seed + 50, hz * 1.2); const c = slowNoise(seed + 90, hz * 0.7);
    return (t) => ({ x: x + vx * t + a(t) * shake, y: y + b(t) * shake * 1.4, sees, turn: c(t) * shake * 0.8 });
  },
  // Stands, then swings to another place within `during` seconds, and stands there.
  whip: ({ x = 0.3, to = 0.7, y = 0.5, sees = 0.45, at = 1, during = 0.25 } = {}) => (t) => {
    const k = clamp((t - at) / during, 0, 1); const e = k * k * (3 - 2 * k);
    return { x: mix(x, to, e), y, sees, turn: 0 };
  },
};
// The light: what every value is multiplied by and what is added, at frame i of the shot (time t).
export const LIGHT = {
  flash: (frames, { add = 150, times = 1.3 } = {}) => (i) => { const at = frames.find(([a, b]) => i >= a && i < b); return at ? [times, add * (1 - 0.35 * ((i - at[0]) / Math.max(1, at[1] - at[0])))] : [1, 0]; },
  strobe: ({ hz = 8, low = 0.18, rate = 24 } = {}) => (i) => (Math.floor((i / rate) * hz * 2) % 2 ? [low, 0] : [1.15, 6]),
  drift: ({ to = 0.4, over = 2 } = {}) => (i, t) => [mix(1, to, clamp(t / over, 0, 1)), 0],
};

function drawShot(shot, i, rate, out, W, H) {
  const { place: pl, light = null, blur = 1 } = shot;
  if (shot.every) i = Math.floor(i / shot.every.length) * shot.every.length + shot.every[i % shot.every.length];
  const t = i / rate; const { rgb, w, h } = pl;
  out.fill(0);
  const steps = Math.max(1, blur);
  for (let s = 0; s < steps; s++) {
    // A shutter open for half of the frame.
    const cam = shot.camera(t + (s / steps) * (0.5 / rate));
    const scale = (cam.sees * h) / H; const cx = cam.x * w; const cy = cam.y * h; const cos = Math.cos(cam.turn) * scale; const sin = Math.sin(cam.turn) * scale;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const dx = x - W / 2; const dy = y - H / 2;
        let fx = cx + dx * cos - dy * sin; let fy = cy + dx * sin + dy * cos;
        fx = clamp(fx, 0, w - 1.001); fy = clamp(fy, 0, h - 1.001);
        const x0 = fx | 0; const y0 = fy | 0; const tx = fx - x0; const ty = fy - y0;
        const a = (y0 * w + x0) * 3; const c = a + w * 3; const o = (y * W + x) * 3;
        const k00 = (1 - tx) * (1 - ty) / steps; const k10 = tx * (1 - ty) / steps; const k01 = (1 - tx) * ty / steps; const k11 = tx * ty / steps;
        for (let q = 0; q < 3; q++) out[o + q] += rgb[a + q] * k00 + rgb[a + 3 + q] * k10 + rgb[c + q] * k01 + rgb[c + 3 + q] * k11;
      }
    }
  }
  for (const m of shot.people ?? []) {
    const px = (m.x + m.vx * t) * W; const py = (m.y + 0.01 * Math.sin(t * 7 + m.sway)) * H; const ry = m.size * H * 0.5; const rx = ry * 0.42;
    for (let y = Math.max(0, py - ry | 0); y < Math.min(H, py + ry); y++) {
      for (let x = Math.max(0, px - rx | 0); x < Math.min(W, px + rx); x++) {
        const dx = (x - px) / rx; const dy = (y - py) / ry; if (dx * dx + dy * dy > 1) continue;
        const o = (y * W + x) * 3; const shade = 1 - 0.35 * dx; const head = dy < -0.55;
        for (let q = 0; q < 3; q++) out[o + q] = clamp((head ? [205, 165, 140][q] : m.colour[q]) * shade + ((x ^ (y >> 1)) & 7) * 2, 0, 255);
      }
    }
  }
  if (shot.fire) burn(out, shot.fire, i, W, H);
  if (shot.soft) soften(out, shot.soft(i), W, H);
  if (light) { const [k, add] = light(i, t); for (let q = 0; q < out.length; q++) out[q] = clamp(out[q] * k + add, 0, 255); }
}

// Flames in the lower middle, new ones every frame.
function burn(out, seed, i, W, H) {
  const rnd = mulberry(seed + (i >> 1) * 97);
  for (let n = 0; n < 26; n++) {
    const x = W * (0.5 + (rnd() - 0.5) * 0.5); const y = H * (0.95 - rnd() * 0.55); const r = H * (0.05 + rnd() * 0.13); const k = rnd();
    for (let q = Math.max(0, y - r | 0); q < Math.min(H, y + r); q++) for (let p = Math.max(0, x - r | 0); p < Math.min(W, x + r); p++) {
      const d = 1 - ((p - x) ** 2 + (q - y) ** 2) / (r * r); if (d <= 0) continue; const o = (q * W + p) * 3;
      out[o] = Math.min(255, out[o] + 230 * d); out[o + 1] = Math.min(255, out[o + 1] + (90 + 90 * k) * d); out[o + 2] = Math.min(255, out[o + 2] + 40 * d * k);
    }
  }
}
// Out of focus by r pixels: two passes of a mean, along and down.
function soften(out, r, W, H) {
  const n = Math.round(r); if (n < 1) return;
  for (let pass = 0; pass < 2; pass++) {
    for (const [len, count, step, line] of [[W, H, 3, W * 3], [H, W, W * 3, 3]]) for (let c = 0; c < count; c++) for (let q = 0; q < 3; q++) {
      const o = c * line + q; const from = new Float32Array(len + 1); for (let x = 0; x < len; x++) from[x + 1] = from[x] + out[o + x * step];
      for (let x = 0; x < len; x++) { const a = Math.max(0, x - n); const b = Math.min(len, x + n + 1); out[o + x * step] = (from[b] - from[a]) / (b - a); }
    }
  }
}

// A clip: { rate, size: [w, h], shots: [{ place, camera, frames, people, light, blur }], joins: [...], noise, over }.
// joins[k] is how shot k becomes shot k + 1: { kind: 'cut' }, { kind: 'dissolve', frames }, { kind: 'fade', out, dark,
// in, colour } (down to a colour, some frames of it, and up again) or { kind: 'white', frames } (a cut under a flash).
// first and last may be fades from and to a colour. over(buffer, frame, W, H) draws on the finished frame.
export function planOf(spec) {
  const shots = spec.shots; const joins = shots.slice(1).map((_, k) => spec.joins?.[k] ?? { kind: 'cut' });
  const spans = []; const truth = []; let at = 0;
  const head = spec.first ?? null; const tail = spec.last ?? null;
  if (head) { at = head.dark ?? 0; truth.push({ kind: 'fade', from: 0, to: at + (head.in ?? 0) }); }
  shots.forEach((s, k) => {
    const start = at; const end = start + s.frames;
    spans.push({ start, end, shot: s });
    const j = joins[k];
    if (!j) { at = end; return; }
    if (j.kind === 'cut') { truth.push({ kind: 'cut', from: end, to: end }); at = end; }
    if (j.kind === 'dissolve') { truth.push({ kind: 'dissolve', from: end - j.frames, to: end }); at = end - j.frames; }
    if (j.kind === 'fade') { const next = end + (j.dark ?? 0); truth.push({ kind: 'fade', from: end - (j.out ?? 0), to: next + (j.in ?? 0) }); at = next; }
    if (j.kind === 'white') { truth.push({ kind: 'cut', from: end - Math.floor(j.frames / 2), to: end + Math.ceil(j.frames / 2) }); at = end; }
  });
  let total = at;
  if (tail) { truth.push({ kind: 'fade', from: total - (tail.out ?? 0), to: total + (tail.dark ?? 0) }); total += tail.dark ?? 0; }
  return { spans, joins, truth, total, head, tail };
}

// Every frame in turn, always in the same buffer.
export function* drawn(spec) {
  const { rate = 24, size: [W, H] = [384, 216], noise = 3 } = spec;
  const { spans, joins, total, head, tail } = planOf(spec);
  const rnd = mulberry(spec.seed ?? 5); const grain = Float32Array.from({ length: 65536 }, () => (rnd() + rnd() + rnd() - 1.5) * noise);
  const a = new Float32Array(W * H * 3); const b = new Float32Array(W * H * 3); const out = Buffer.alloc(W * H * 3);
  for (let f = 0; f < total; f++) {
    const on = spans.map((s, k) => ({ ...s, k })).filter((s) => f >= s.start && f < s.end);
    let gain = 1; let colour = [0, 0, 0];
    if (!on.length) { a.fill(0); gain = 0; const j = joins[spans.findIndex((s) => s.start > f) - 1] ?? tail ?? head; colour = j?.colour ?? colour; } else {
      const s = on[0]; drawShot(s.shot, f - s.start, rate, a, W, H);
      if (on[1]) {
        const j = joins[s.k]; drawShot(on[1].shot, f - on[1].start, rate, b, W, H);
        const k = (f - on[1].start + 1) / (j.frames + 1);
        for (let q = 0; q < a.length; q++) a[q] = mix(a[q], b[q], k);
      }
      const j = joins[s.k]; const before = joins[s.k - 1];
      const down = (out_, c) => { const n = f - (s.end - out_); if (out_ && n >= 0) { gain = 1 - (n + 1) / (out_ + 1); colour = c ?? colour; } };
      const up = (in_, c) => { const n = f - s.start; if (in_ && n < in_) { gain = (n + 1) / (in_ + 1); colour = c ?? colour; } };
      if (j?.kind === 'fade') down(j.out ?? 0, j.colour);
      if (tail && s.k === spans.length - 1) down(tail.out ?? 0, tail.colour);
      if (before?.kind === 'fade') up(before.in ?? 0, before.colour);
      if (head && s.k === 0) up(head.in ?? 0, head.colour);
      const white = [j?.kind === 'white' && f >= s.end - Math.floor(j.frames / 2), before?.kind === 'white' && f < s.start + Math.ceil(before.frames / 2)];
      if (white[0] || white[1]) { gain = 0.12; colour = [255, 255, 255]; }
    }
    const g = (f * 7919) & 65535;
    for (let q = 0; q < a.length; q++) out[q] = clamp(a[q] * gain + colour[q % 3] * (1 - gain) + grain[(q + g) & 65535], 0, 255);
    spec.over?.(out, f, W, H);
    yield out;
  }
}

const RATES = { 23.976: '24000/1001', 29.97: '30000/1001', 59.94: '60000/1001' };
const X264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '48'];
export async function writeClip(file, spec, { codec = X264, also = [] } = {}) {
  const { rate = 24, size: [W, H] = [384, 216] } = spec;
  const p = spawn('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', RATES[rate] ?? String(rate), '-i', '-',
    ...also, ...codec, '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file], { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = ''; p.stderr.on('data', (d) => { err += d; });
  const done = new Promise((resolve, reject) => { p.on('error', reject); p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err || `ffmpeg ${code}`)))); });
  for (const f of drawn(spec)) if (!p.stdin.write(Buffer.from(f))) await Promise.race([once(p.stdin, 'drain'), done]);
  p.stdin.end();
  await done;
  const { truth, total } = planOf(spec);
  return { file, truth, total, rate };
}

// The clips a reader of shots is measured on, in groups named by what makes each hard. round tells one drawing of
// the whole set from another. see(seed, kind) gives the place a shot looks at, so that the set can be made on
// other pictures too.
export function clipSet(round = 0, { see = place, size = [384, 216] } = {}) {
  const at = (n) => round * 1000 + n;
  const rnd = mulberry(at(77)); const pick = (a, b) => a + rnd() * (b - a); const whole = (a, b) => Math.round(pick(a, b));
  const KINDS = ['land', 'street', 'room', 'water'];
  const hand = (seed, o = {}) => CAMERA.hand({ x: pick(0.35, 0.65), y: pick(0.42, 0.58), sees: pick(0.4, 0.65), seed, ...o });
  const shot = (seed, o = {}) => ({ place: see(at(seed), KINDS[seed % 4]), camera: hand(at(seed)), frames: whole(30, 60), people: seed % 3 ? walkers(at(seed), 1 + (seed % 3)) : [], ...o });
  const same = see(at(1), 'land'); const street = see(at(2), 'street'); const room = see(at(3), 'room');
  const set = [];
  const add = (group, name, spec) => set.push({ group, name: `${name}-${round}`, spec: { size, seed: at(set.length + 1), ...spec } });

  add('hard cuts', 'places', { shots: [10, 11, 12, 13, 14, 15].map((n) => shot(n)) });
  add('hard cuts', 'places-30', { rate: 30, shots: [16, 17, 18, 19, 20].map((n) => shot(n)) });
  add('hard cuts', 'places-23976', { rate: 23.976, shots: [21, 22, 23, 24].map((n) => shot(n)) });
  add('hard cuts', 'places-60', { rate: 60, shots: [25, 26, 27].map((n) => shot(n, { frames: whole(70, 110) })) });
  add('quick cuts', 'montage', { shots: Array.from({ length: 12 }, (_, i) => shot(30 + i, { frames: whole(6, 14) })) });

  // One place from other sides, one house after another in the same light, and a cut inside one view.
  add('alike pictures', 'sides', { shots: [[0.3, 0.55], [0.55, 0.5], [0.42, 0.3], [0.68, 0.62], [0.5, 0.42]].map(([x, sees], i) => ({ place: same, camera: CAMERA.hand({ x, sees, y: 0.5, seed: at(i), shake: 0.006 }), frames: whole(30, 50) })) });
  add('alike pictures', 'closer', { shots: [0.62, 0.36, 0.62, 0.3].map((sees, i) => ({ place: street, camera: CAMERA.hand({ sees, seed: at(40 + i), shake: 0.004 }), frames: whole(30, 45), people: walkers(at(4), 2, { speed: 0.05 }) })) });
  add('alike pictures', 'one-light', { shots: [50, 54, 58, 62].map((n) => ({ place: see(at(n), 'land', { palette: 2 }), camera: hand(at(n)), frames: whole(30, 50) })) });
  add('alike pictures', 'jump', { shots: [0, 1, 2, 3].map((i) => ({ place: room, camera: CAMERA.hand({ sees: 0.5, seed: at(3), shake: 0.003 }), frames: whole(36, 50), people: walkers(at(70 + i), 1, { speed: 0.04, size: 0.7 }) })) });

  add('flashes', 'camera-flash', { shots: [shot(80, { frames: 120, light: LIGHT.flash([[20, 22], [50, 51], [80, 84]]) })] });
  add('flashes', 'flash-and-cut', { shots: [shot(81, { frames: 60, light: LIGHT.flash([[30, 33]]) }), shot(82, { frames: 60, light: LIGHT.flash([[12, 14], [40, 42]]) })] });
  add('flashes', 'white-cut', { shots: [shot(83), shot(84), shot(85)], joins: [{ kind: 'white', frames: 4 }, { kind: 'white', frames: 2 }] });
  add('strobe', 'strobe', { shots: [shot(86, { frames: 110, light: LIGHT.strobe({ hz: pick(4, 11) }) })] });
  add('strobe', 'strobe-dark', { shots: [shot(87, { frames: 110, light: LIGHT.strobe({ hz: 6, low: 0.02 }) })] });
  add('strobe', 'strobe-and-cut', { shots: [shot(88, { light: LIGHT.strobe({ hz: 5 }) }), shot(89, { light: LIGHT.strobe({ hz: 5 }) })] });

  add('whip', 'whip', { shots: [{ place: same, camera: CAMERA.whip({ at: 1.5, during: pick(0.2, 0.35) }), blur: 6, frames: 90 }] });
  add('whip', 'whip-street', { shots: [{ place: street, camera: CAMERA.whip({ x: 0.75, to: 0.3, at: 1.2, during: 0.3 }), blur: 6, frames: 84 }] });
  add('whip', 'whip-and-cut', { shots: [{ place: room, camera: CAMERA.whip({ at: 0.8, during: 0.25 }), blur: 6, frames: 60 }, shot(90)] });
  add('shaking', 'shaking', { shots: [{ place: street, camera: CAMERA.hand({ shake: 0.05, hz: 3, seed: at(5) }), blur: 3, frames: 130, people: walkers(at(6), 2) }] });
  add('shaking', 'shaking-and-cut', { shots: [{ place: same, camera: CAMERA.hand({ shake: 0.06, hz: 2.5, seed: at(7) }), blur: 3, frames: 60 }, { place: street, camera: CAMERA.hand({ shake: 0.05, hz: 3, seed: at(8) }), blur: 3, frames: 60 }] });

  add('dissolve of 12', 'dissolve-12', { shots: [91, 92, 93].map((n) => shot(n, { frames: 60 })), joins: [{ kind: 'dissolve', frames: 12 }, { kind: 'dissolve', frames: 12 }] });
  add('dissolve of 12', 'dissolve-12-alike', { shots: [{ place: same, camera: CAMERA.hand({ x: 0.3, seed: at(9) }), frames: 60 }, { place: same, camera: CAMERA.hand({ x: 0.65, sees: 0.4, seed: at(10) }), frames: 60 }], joins: [{ kind: 'dissolve', frames: 12 }] });
  add('dissolve of 48', 'dissolve-48', { shots: [94, 95, 96].map((n) => shot(n, { frames: 110 })), joins: [{ kind: 'dissolve', frames: 48 }, { kind: 'dissolve', frames: 48 }] });
  add('dissolve of 48', 'dissolve-48-alike', { shots: [{ place: street, camera: CAMERA.hand({ x: 0.3, seed: at(11) }), frames: 100 }, { place: street, camera: CAMERA.hand({ x: 0.65, sees: 0.4, seed: at(12) }), frames: 100 }], joins: [{ kind: 'dissolve', frames: 48 }] });

  add('black between', 'fades', { shots: [97, 98, 99].map((n) => shot(n, { frames: 60 })), joins: [{ kind: 'fade', out: 12, dark: 6, in: 12 }, { kind: 'fade', out: 24, dark: 1, in: 24 }], first: { dark: 5, in: 12 }, last: { out: 24, dark: 6 } });
  add('black between', 'black', { shots: [100, 101, 102].map((n) => shot(n)), joins: [{ kind: 'fade', out: 0, dark: 8, in: 0 }, { kind: 'fade', out: 0, dark: 2, in: 0 }] });
  add('black between', 'to-white', { shots: [103, 104].map((n) => shot(n, { frames: 60 })), joins: [{ kind: 'fade', out: 16, dark: 4, in: 16, colour: [255, 255, 255] }] });

  add('one shot', 'stands', { shots: [shot(105, { frames: 120, camera: CAMERA.still() })] });
  add('one shot', 'pans', { shots: [{ place: same, camera: CAMERA.pan({ x: 0.25, vx: 0.09 }), frames: 130 }] });
  add('one shot', 'pans-fast', { shots: [{ place: street, camera: CAMERA.pan({ x: 0.2, vx: 0.3, sees: 0.5 }), blur: 4, frames: 48 }] });
  add('one shot', 'comes-closer', { shots: [{ place: street, camera: CAMERA.pan({ x: 0.5, vx: 0, sees: 0.85, zoom: 0.35 }), frames: 110 }] });
  add('one shot', 'light-goes', { shots: [shot(106, { frames: 110, light: LIGHT.drift({ to: 0.25, over: 2 }) })] });
  add('one shot', 'crowd', { shots: [{ place: street, camera: CAMERA.still(), frames: 120, people: walkers(at(13), 6, { speed: 0.9, size: 1.1 }) }] });
  // What looks like a cut and is none: somebody who passes right before the lens, a lens that finds its focus, a dark
  // place full of grain, fire, frames shown twice; and the same with a cut among them.
  add('busy shots', 'passes-close', { shots: [shot(110, { frames: 90, people: [{ x: -0.5, y: 0.5, vx: 2.6, size: 3.2, colour: [30, 34, 48], sway: 0 }] })] });
  add('busy shots', 'focus', { shots: [shot(111, { frames: 90, soft: (i) => Math.max(0, 9 - i * 0.4) + Math.max(0, i - 60) * 0.5 })] });
  add('busy shots', 'night', { noise: 26, shots: [shot(112, { frames: 70, light: () => [0.22, 6] }), shot(113, { frames: 60, light: () => [0.2, 8] })] });
  add('busy shots', 'fire', { shots: [{ place: see(at(114), 'land', { palette: 3 }), camera: CAMERA.hand({ seed: at(114) }), frames: 80, fire: at(9) }, { place: see(at(115), 'street', { palette: 3 }), camera: CAMERA.hand({ seed: at(115) }), frames: 50, fire: at(10) }] });
  add('busy shots', 'frames-twice', { rate: 30, shots: [shot(116, { frames: 70, every: [0, 0, 1, 2, 3] }), { place: same, camera: CAMERA.pan({ vx: 0.12 }), frames: 70, every: [0, 0, 1, 2, 3] }] });
  // Words laid on the picture that come and go, over one shot and over a cut.
  const lines = [[12, 40, 0.86], [44, 70, 0.86], [78, 100, 0.12]];
  add('words come and go', 'subtitles', { shots: [shot(107, { frames: 110, camera: CAMERA.still(), people: [] })], over: letters(at(1), lines) });
  add('words come and go', 'subtitles-and-cut', { shots: [shot(108, { frames: 55 }), shot(109, { frames: 55 })], over: letters(at(2), lines) });
  return set;
}

// Something like a line of white letters with a dark edge, on frames a to b, its middle at y (0 to 1). It is no
// writing: only the cut reader sees it.
export function letters(seed, lines, { size = 0.05, wide = 0.6 } = {}) {
  return (buf, f, W, H) => {
    for (const [a, b, y] of lines) {
      if (f < a || f >= b) continue;
      const rnd = mulberry(seed * 31 + a); const h = Math.round(size * H); const y0 = Math.round(y * H - h / 2); let x = W * (0.5 - wide / 2);
      const put = (x0, y1, w, z, v) => { for (let q = Math.max(0, y1); q < Math.min(H, y1 + z); q++) for (let p = Math.max(0, x0); p < Math.min(W, x0 + w); p++) buf.fill(v, (q * W + p) * 3, (q * W + p) * 3 + 3); };
      while (x < W * (0.5 + wide / 2)) {
        const w = Math.round(h * (0.35 + rnd() * 0.3)); const t = Math.max(1, Math.round(h * 0.16)); const at = Math.round(x);
        for (const [dx, dy, dw, dh] of [[0, 0, t, h], ...(rnd() < 0.6 ? [[w - t, 0, t, h]] : []), ...(rnd() < 0.6 ? [[0, 0, w, t]] : []), ...(rnd() < 0.6 ? [[0, h >> 1, w, t]] : []), ...(rnd() < 0.5 ? [[0, h - t, w, t]] : [])]) { put(at + dx - 1, y0 + dy - 1, dw + 2, dh + 2, 8); put(at + dx, y0 + dy, dw, dh, 244); }
        x += w + h * (rnd() < 0.18 ? 0.6 : 0.2);
      }
    }
  };
}

// What was found beside what is true: { right, exact, off, missed, wrong }. A change is found when it lies where the
// true one does; off is by how many frames the farther of its two ends is not on it, for those that are not exact.
export function scoreOf(changes, truth) {
  const left = [...changes]; const out = { right: 0, exact: 0, off: [], missed: [], wrong: [] };
  for (const t of truth) {
    const k = left.findIndex((x) => Math.min(x.to, t.to) - Math.max(x.from, t.from) >= -2 && Math.abs(x.from - t.from) <= Math.max(2, (t.to - t.from) / 2));
    if (k < 0) { out.missed.push(t); continue; }
    const [x] = left.splice(k, 1); out.right++; const e = Math.max(Math.abs(x.from - t.from), Math.abs(x.to - t.to));
    if (e) out.off.push(e); else out.exact++;
  }
  out.wrong = left; return out;
}
