// A made-up film of drawn faces whose lips move: nobody is in it, and Apple's Vision takes them for faces all the same. The
// voice is a made-up one too, a hum in syllables. open: how far the lips are apart, 0 to 1.
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const RATE = 16000;
export function drawFaces(w, h, faces) {
  const buf = Buffer.alloc(w * h * 3);
  const s = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const el = (x, y, cx, cy, rx, ry) => Math.hypot((x - cx) / rx, (y - cy) / ry);
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    let c = [96 + 40 * (py / h), 120 + 20 * (px / w), 140];
    const mix = (d, a) => { c = c.map((v, i) => v + (d[i] - v) * a); };
    for (const f of faces) {
      const x = (px - f.x) / f.r; const y = (py - f.y) / f.r; // face about 1 wide, 1.3 high each way
      if (Math.abs(x) > 2.2 || y < -2 || y > 2.6) continue;
      const skin = f.skin ?? [224, 180, 152]; const hair = f.hair ?? [60, 40, 28];
      mix([70, 80, 120], 1 - s(0.97, 1.03, el(x, y, 0, 2.7, 1.9, 1.15))); // shoulders
      mix(skin.map((v) => v * 0.78), (1 - s(0.96, 1.04, Math.abs(x) / 0.42)) * s(0.6, 0.7, y) * (1 - s(1.75, 1.85, y))); // neck
      mix(hair, 1 - s(0.96, 1.04, el(x, y, 0, -0.28, 1.12, 1.25)));
      const chin = y > 0 ? 1 - 0.18 * y * y : 1;
      const e = el(x, y, 0, 0.05, 0.93 * chin, 1.28);
      const light = 1.06 - 0.32 * e * e - 0.12 * x;
      mix(skin.map((v) => Math.min(255, v * light)), 1 - s(0.97, 1.03, e));
      if (e > 1.03) continue;
      const hairline = s(-0.62, -0.78, y + 0.16 * x * x * -1);
      mix(hair, hairline * (1 - s(0.97, 1.03, e)));
      for (const k of [-1, 1]) {
        const ex = 0.38 * k; const ey = -0.14;
        mix(skin.map((v) => v * 0.72), 0.55 * (1 - s(0.5, 1.3, el(x, y, ex, ey, 0.27, 0.18)))); // socket
        mix(hair, 0.9 * (1 - s(0.8, 1.2, el(x, y + 0.10 * (1 - ((x - ex) / 0.24) ** 2) , ex, -0.32, 0.25, 0.05)))); // brow
        const lid = el(x, y, ex, ey, 0.185, 0.088);
        mix([40, 28, 24], 1 - s(1.0, 1.25, lid));
        mix([244, 242, 238], 1 - s(0.88, 1.0, lid));
        const inside = 1 - s(0.9, 1.0, lid);
        mix([88, 62, 40], inside * (1 - s(0.9, 1.05, Math.hypot(x - ex, y - ey) / 0.088)));
        mix([12, 10, 10], inside * (1 - s(0.85, 1.05, Math.hypot(x - ex, y - ey) / 0.042)));
        mix([255, 255, 255], inside * 0.9 * (1 - s(0.6, 1.1, Math.hypot(x - ex + 0.03, y - ey + 0.03) / 0.018)));
        mix(skin.map((v) => v * 0.45), 0.8 * (1 - s(0.5, 1.2, el(x, y, 0.075 * k, 0.36, 0.045, 0.028)))); // nostril
        mix([214, 130, 116], 0.22 * (1 - s(0.2, 1.1, el(x, y, 0.5 * k, 0.3, 0.26, 0.2)))); // cheek
      }
      mix(skin.map((v) => Math.min(255, v * 1.12)), 0.5 * (1 - s(0.2, 1.1, el(x, y, -0.015, 0.1, 0.06, 0.32)))); // bridge
      mix(skin.map((v) => v * 0.68), 0.6 * (1 - s(0.3, 1.1, el(x, y, 0, 0.385, 0.17, 0.05)))); // under the nose
      const o = 0.17 * f.open; const my = 0.66 + o * 0.5;
      const lips = el(x, y, 0, my, 0.33 - 0.05 * f.open, 0.085 + o);
      mix([176, 86, 84], 1 - s(0.92, 1.08, lips));
      mix(f.open > 0.05 ? [46, 14, 16] : [110, 44, 46], 1 - s(0.85, 1.1, el(x, y, 0, my, 0.27 - 0.05 * f.open, 0.012 + o * 0.95)));
      if (f.open > 0.3) mix([236, 232, 224], 0.9 * (1 - s(0.85, 1.1, el(x, y, 0, my - o * 0.72, 0.19, 0.035))));
      mix(skin.map((v) => v * 0.8), 0.4 * (1 - s(0.3, 1.1, el(x, y, 0, my + 0.17 + o, 0.2, 0.05))));
    }
    const i = (py * w + px) * 3;
    buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2];
  }
  return buf;
}

// The same numbers each time.
export function dice(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
// How loud a made-up voice is at a time, 0 to 1: syllables of 0.12 to 0.3 s, and a pause now and then.
export function syllables(seed, long) {
  const roll = dice(seed);
  const all = [];
  for (let t = 0; t < long;) { const l = 0.12 + 0.18 * roll(); all.push({ at: t, l, a: 0.45 + 0.55 * roll() }); t += l + (roll() < 0.18 ? 0.25 + 0.35 * roll() : 0.02 + 0.05 * roll()); }
  return (t) => { const s = all.find((x) => t >= x.at && t < x.at + x.l); return s ? s.a * Math.sin((Math.PI * (t - s.at)) / s.l) : 0; };
}
// says: [{ from, to, seed, hz }], the voices one after another. faces: [{ x, y, r, open(t), ...looks }].
export async function drawFilm(file, { long, fps = 15, w = 384, h = 216, says, faces }) {
  const wav = `${file}.wav`;
  const voices = says.map((s) => ({ ...s, loud: syllables(s.seed, s.to - s.from) }));
  const pcm = Buffer.alloc(44 + Math.round(long * RATE) * 2);
  pcm.write('RIFF', 0); pcm.writeUInt32LE(pcm.length - 8, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22); pcm.writeUInt32LE(RATE, 24); pcm.writeUInt32LE(RATE * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(pcm.length - 44, 40);
  for (let i = 0; i < long * RATE; i++) {
    const t = i / RATE;
    const v = voices.find((s) => t >= s.from && t < s.to);
    const tone = v ? [1, 2, 3, 4, 5, 6, 7, 8].reduce((n, k) => n + Math.sin(2 * Math.PI * v.hz * k * t) / k, 0) * v.loud(t - v.from) : 0;
    pcm.writeInt16LE(Math.round(7000 * tone), 44 + i * 2);
  }
  fs.writeFileSync(wav, pcm);
  const child = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0', '-i', wav, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file], { stdio: ['pipe', 'ignore', 'inherit'] });
  const ended = new Promise((resolve, reject) => { child.on('error', reject); child.on('close', (c) => (c ? reject(new Error(`ffmpeg ${c}`)) : resolve())); });
  for (let i = 0; i < long * fps; i++) if (!child.stdin.write(drawFaces(w, h, faces.map((f) => ({ ...f, open: Math.min(1, Math.max(0, f.open(i / fps))) }))))) await new Promise((r) => child.stdin.once('drain', r));
  child.stdin.end();
  await ended;
  return voices.map((v) => (t) => (t >= v.from && t < v.to ? v.loud(t - v.from) : 0));
}
