// Made-up recordings, and files made from them: a camera held by hand or on a stand looks at a scene of
// its own, with people who walk through it and a room that sounds. Everything comes from a seed, so two
// takes of one scene are two recordings of the same place, as they are on a real day.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const W = 320, H = 180, MARGIN = 24, HZ = 24000;
const random = (seed) => { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
const normal = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

// The place: soft light and shade in a few sizes, and some plain shapes.
function placeOf(seed) {
  const r = random(seed);
  const w = W + 2 * MARGIN, h = H + 2 * MARGIN;
  const out = new Float32Array(w * h).fill(90 + r() * 50);
  for (const [size, amount] of [[90, 30], [40, 18], [16, 9], [6, 4]]) {
    const gw = Math.ceil(w / size) + 2, gh = Math.ceil(h / size) + 2;
    const grid = Float32Array.from({ length: gw * gh }, () => (r() - 0.5) * 2 * amount);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const gx = x / size, gy = y / size, i = Math.floor(gx), j = Math.floor(gy);
      const u = gx - i, v = gy - j;
      out[y * w + x] += (grid[j * gw + i] * (1 - u) + grid[j * gw + i + 1] * u) * (1 - v) + (grid[(j + 1) * gw + i] * (1 - u) + grid[(j + 1) * gw + i + 1] * u) * v;
    }
  }
  for (let k = 0; k < 6; k++) {
    const x0 = Math.floor(r() * w * 0.8), y0 = Math.floor(r() * h * 0.8), x1 = x0 + 10 + Math.floor(r() * 90), y1 = y0 + 10 + Math.floor(r() * 60), level = 20 + r() * 200;
    for (let y = y0; y < Math.min(h, y1); y++) for (let x = x0; x < Math.min(w, x1); x++) out[y * w + x] = out[y * w + x] * 0.3 + level * 0.7;
  }
  return out;
}

// One recording. scene: the seed of the place. take: the seed of everything that happens in it. camera:
// 'hand' or 'stand'. people: how many walk through. rate, seconds.
export function record({ scene, take, camera = 'hand', people = 2, seconds = 8, rate = 30, noise = 3, sound = 'room', words = take, tempo = 1 }) {
  const place = placeOf(scene);
  const r = random(take * 7919 + 13);
  const pw = W + 2 * MARGIN;
  const shake = camera === 'hand' ? Array.from({ length: 5 }, () => ({ f: 0.15 + r() * 2.2, a: 1 + r() * 4, b: 1 + r() * 4, p: r() * 6.28, q: r() * 6.28 })) : [];
  const walkers = Array.from({ length: people }, () => ({ x: r() * W, y: H * (0.4 + r() * 0.4), vx: (r() - 0.5) * 60, size: 8 + r() * 16, level: r() * 255, f: 0.3 + r(), p: r() * 6.28 }));
  const frames = Math.round(seconds * rate);
  const grain = Float32Array.from({ length: 65536 }, () => normal(r) * noise);
  const video = Buffer.alloc(frames * W * H);
  for (let n = 0; n < frames; n++) {
    const t = n / rate;
    let dx = 0, dy = 0;
    for (const s of shake) { dx += s.a * Math.sin(6.28 * s.f * t + s.p); dy += s.b * Math.sin(6.28 * s.f * t + s.q); }
    dx = Math.max(-MARGIN, Math.min(MARGIN - 1, dx)); dy = Math.max(-MARGIN, Math.min(MARGIN - 1, dy));
    const ix = Math.floor(dx), iy = Math.floor(dy), u = dx - ix, v = dy - iy;
    const at = n * W * H;
    const g = Math.floor(r() * 65536);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y + MARGIN + iy) * pw + x + MARGIN + ix;
      const a = (place[p] * (1 - u) + place[p + 1] * u) * (1 - v) + (place[p + pw] * (1 - u) + place[p + pw + 1] * u) * v;
      const c = a + grain[(g + y * W + x) & 65535];
      video[at + y * W + x] = c < 0 ? 0 : c > 255 ? 255 : c;
    }
    for (const k of walkers) {
      const cx = (((k.x + k.vx * t) % W) + W) % W, cy = k.y + 4 * Math.sin(6.28 * k.f * t + k.p), hh = k.size * 2;
      for (let y = Math.max(0, Math.floor(cy - hh)); y < Math.min(H, cy + hh); y++) for (let x = Math.max(0, Math.floor(cx - k.size)); x < Math.min(W, cx + k.size); x++) {
        if (((x - cx) / k.size) ** 2 + ((y - cy) / hh) ** 2 < 1) video[at + y * W + x] = (video[at + y * W + x] + 3 * k.level) / 4;
      }
    }
  }
  return { video, rate, seconds, wave: sound === null ? null : roomOf({ take, words, seconds, sound, tempo }) };
}

// What the room sounds like: 'room' (its own noise, and talk in it), 'music' (a song, the same wherever it
// is played: words is its seed), 'hum' (one even tone), 'still' (nothing but a faint noise).
export function roomOf({ take, words, seconds, sound, tempo }) {
  const n = Math.round(seconds * HZ);
  const out = new Float32Array(n);
  const r = random(take * 104729 + 7);
  if (sound === 'hum') { for (let i = 0; i < n; i++) out[i] = 0.1 * Math.sin(6.28318 * 220 * i / HZ); return out; }
  let low = 0;
  for (let i = 0; i < n; i++) { low += 0.06 * ((r() - 0.5) - low); out[i] = low * (sound === 'still' ? 0.004 : sound === 'music' ? 0.01 : 0.08); }
  if (sound === 'still') return out;
  const w = random(words * 31337 + 3);
  if (sound === 'music') {
    const beat = 60 / (84 + w() * 60) / tempo;
    for (let b = 0; b * beat < seconds; b++) {
      const notes = [0, 1, 2].map(() => 110 * 2 ** (Math.floor(w() * 24) / 12));
      const from = Math.floor(b * beat * HZ);
      for (let i = from; i < Math.min(n, from + beat * HZ); i++) { const t = (i - from) / HZ; for (const f of notes) out[i] += 0.07 * Math.sin(6.28318 * f * t) * Math.exp(-3 * t); }
    }
    return out;
  }
  // Talk: the words give how long and how high each sound is, the take when it is said and its breath.
  for (let t = 0.2 + r() * 0.3; t < seconds - 0.3;) {
    const long = 0.08 + w() * 0.2, pitch = 110 + w() * 90, formant = 400 + w() * 1600;
    const from = Math.floor(t * HZ);
    for (let i = from; i < Math.min(n, from + long * HZ); i++) {
      const s = (i - from) / HZ;
      out[i] += 0.14 * Math.sin(Math.PI * s / long) * (Math.sin(6.28318 * pitch * (1 + 0.03 * r()) * s) + 0.6 * Math.sin(6.28318 * formant * s) + 0.5 * (r() - 0.5));
    }
    t += long + 0.03 + r() * 0.12 + (w() < 0.15 ? 0.5 : 0);
  }
  return out;
}

const ff = (args, inputs = []) => new Promise((resolve, reject) => {
  const child = spawn('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.on('close', (code) => { for (const f of inputs) fs.rmSync(f, { force: true }); if (code === 0) resolve(); else reject(new Error(err.slice(-600))); });
});

// A recording as a file of a camera.
export async function write(file, { video, wave, rate }, encode = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-b:a', '160k']) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const v = `${file}.gray`, a = `${file}.f32`;
  fs.writeFileSync(v, video);
  if (wave) fs.writeFileSync(a, Buffer.from(wave.buffer, wave.byteOffset, wave.byteLength));
  await ff(['-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', String(rate), '-i', v, ...(wave ? ['-f', 'f32le', '-ar', String(HZ), '-ac', '1', '-i', a] : []), '-pix_fmt', 'yuv420p', ...encode, ...(wave ? [] : ['-an']), file], [v, ...(wave ? [a] : [])]);
  return file;
}
// A file made from another with ffmpeg: args between the input and the output.
export const remake = async (from, file, args, before = []) => { await ff([...before, '-i', from, ...args, file]); return file; };
