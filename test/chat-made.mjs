// A made-up film for the tests and pictures of what a chat shows (chat-view.mjs): twelve short
// clips drawn and sounded here, each with one thing that happens at a known second and is heard
// then. Nothing in it is footage; the pictures are shapes and the voices a hum.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { tool, ownerPost, waitFor } from './helpers.mjs';
import { extractorActor } from '../src/store.mjs';

export const PROJECT = 'harbour-weekend';
export const TITLE = 'Harbour weekend';
const FPS = 24;
const RATE = 48000;

// ---------- pictures ----------

const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (x) => { const k = clamp(x); return k * k * (3 - 2 * k); };
class Frame {
  constructor(w, h) { this.w = w; this.h = h; this.px = Buffer.alloc(w * h * 3); }
  // Colours by height, then anything drawn over them. Places are shares of the height, x from the middle.
  ground(of) { for (let y = 0; y < this.h; y++) { const c = of(y / this.h); for (let x = 0, i = y * this.w * 3; x < this.w; x++, i += 3) { this.px[i] = c[0]; this.px[i + 1] = c[1]; this.px[i + 2] = c[2]; } } }
  put(x, y, c, a) { if (x < 0 || y < 0 || x >= this.w || y >= this.h) return; const i = (y * this.w + x) * 3; for (let k = 0; k < 3; k++) this.px[i + k] = this.px[i + k] * (1 - a) + c[k] * a; }
  shape(x0, y0, x1, y1, inside, c, a = 1) {
    const X = (v) => Math.round(this.w / 2 + v * this.h);
    for (let y = Math.max(0, Math.floor(y0 * this.h)); y < Math.min(this.h, Math.ceil(y1 * this.h)); y++) {
      for (let x = Math.max(0, X(x0)); x < Math.min(this.w, X(x1)); x++) {
        const k = inside((x - this.w / 2) / this.h, y / this.h);
        if (k > 0) this.put(x, y, c, a * Math.min(1, k));
      }
    }
  }
  disc(x, y, r, c, a = 1, soft = 0.004) { this.shape(x - r - soft, y - r - soft, x + r + soft, y + r + soft, (u, v) => (r - Math.hypot(u - x, v - y)) / soft + 0.5, c, a); }
  box(x0, y0, x1, y1, c, a = 1) { this.shape(x0, y0, x1, y1, () => 1, c, a); }
  poly(pts, c, a = 1) {
    const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
    this.shape(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), (u, v) => {
      let on = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i]; const [xj, yj] = pts[j]; if (yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) on = !on; }
      return on ? 1 : 0;
    }, c, a);
  }
  line(x0, y0, x1, y1, r, c, a = 1) {
    const dx = x1 - x0; const dy = y1 - y0; const l = dx * dx + dy * dy || 1e-9;
    this.shape(Math.min(x0, x1) - r, Math.min(y0, y1) - r, Math.max(x0, x1) + r, Math.max(y0, y1) + r, (u, v) => { const k = clamp(((u - x0) * dx + (v - y0) * dy) / l); return (r - Math.hypot(u - x0 - k * dx, v - y0 - k * dy)) / 0.003 + 0.5; }, c, a);
  }
}
const DAY = [[126, 178, 214], [222, 233, 232]];
const DUSK = [[58, 72, 122], [240, 164, 120]];
const NIGHT = [[14, 20, 38], [34, 46, 74]];
const sky = (f, [top, low], sea, t, at = 0.56) => {
  f.ground((y) => (y < at ? mix(top, low, y / at) : mix(sea, mix(sea, [0, 0, 0], 0.45), (y - at) / (1 - at))));
  for (let k = 0; k < 9; k++) { const y = at + 0.025 + k * 0.046; const x = ((k * 0.37 + t * (0.03 + 0.008 * k)) % 1.9) - 0.95; f.line(x, y, x + 0.16 + 0.03 * k, y, 0.0025, [255, 255, 255], 0.28); }
};
const SEA = [54, 110, 134];
const hull = (f, x, y, s, c, deck) => { f.poly([[x - 0.3 * s, y - 0.06 * s], [x + 0.34 * s, y - 0.06 * s], [x + 0.26 * s, y + 0.07 * s], [x - 0.25 * s, y + 0.07 * s]], c); f.box(x - 0.2 * s, y - 0.16 * s, x + 0.18 * s, y - 0.06 * s, deck); for (let k = 0; k < 5; k++) f.box(x + (-0.17 + k * 0.07) * s, y - 0.135 * s, x + (-0.13 + k * 0.07) * s, y - 0.09 * s, [70, 90, 106]); };
const gull = (f, x, y, s, flap) => { f.line(x - 0.06 * s, y - 0.03 * s * flap, x, y, 0.007 * s, [248, 248, 246]); f.line(x, y, x + 0.06 * s, y - 0.03 * s * flap, 0.007 * s, [248, 248, 246]); f.disc(x, y + 0.004, 0.013 * s, [248, 248, 246]); };

// Each clip: its size, its length, the second its one thing happens (`at`), what is heard then, what
// is said, its name, and how a frame at t is drawn.
export const CLIPS = {
  ferry: { s: 9, at: 5.2, sound: 'horn', name: 'Ferry leaves the pier', said: [[1.1, 'That is ours, the white one.'], [6.4, 'There she goes.']], draw: (f, t) => { sky(f, DAY, SEA, t); const x = -0.15 + 0.1 * ease((t - 4.6) / 4) * Math.max(0, t - 4.6); hull(f, x, 0.6, 1.15, [244, 244, 240], [226, 230, 230]); f.box(x - 0.02, 0.29, x + 0.06, 0.42, [196, 70, 52]); if (t > 5.2) for (let k = 0; k < 5; k++) f.disc(x + 0.02 - 0.05 * k * (t - 5.2) * 0.5, 0.26 - 0.022 * k, 0.02 + 0.008 * k, [240, 240, 240], 0.6 * clamp(1.6 - (t - 5.2) * 0.5)); f.box(-0.95, 0.66, -0.42, 1, [92, 74, 58]); for (let k = 0; k < 4; k++) f.box(-0.9 + k * 0.14, 0.6, -0.87 + k * 0.14, 0.7, [66, 52, 42]); } },
  kite: { s: 8, at: 3.4, sound: 'snap', name: 'Kite on the beach', said: [[4.2, 'Pull it, pull it, pull it!']], draw: (f, t) => { f.ground((y) => (y < 0.7 ? mix([112, 170, 214], [214, 230, 236], y / 0.7) : mix([226, 206, 160], [196, 170, 122], (y - 0.7) / 0.3))); const dip = Math.exp(-((t - 3.4) ** 2) / 0.18); const x = 0.3 + 0.12 * Math.sin(t * 1.4); const y = 0.24 + 0.05 * Math.sin(t * 2.1) + 0.36 * dip; f.line(-0.42, 0.72, x, y, 0.0018, [70, 70, 70]); f.poly([[x, y - 0.1], [x + 0.07, y], [x, y + 0.12], [x - 0.07, y]], [214, 62, 58]); f.poly([[x, y - 0.1], [x + 0.07, y], [x, y]], [250, 190, 70]); for (let k = 1; k < 5; k++) f.disc(x - 0.02 * k * Math.sin(t * 3 + k), y + 0.12 + 0.035 * k, 0.01, [250, 190, 70]); f.disc(-0.45, 0.64, 0.025, [60, 44, 38]); f.box(-0.475, 0.665, -0.425, 0.78, [36, 82, 128]); } },
  lamp: { s: 7, at: 3.1, sound: 'click', name: 'Lamp at the end of the pier', said: [], draw: (f, t) => { const on = t > 3.1 ? clamp((t - 3.1) * 5) * (t < 3.35 && Math.floor(t * 24) % 3 === 0 ? 0.4 : 1) : 0; sky(f, NIGHT, [16, 28, 46], t, 0.6); f.poly([[-0.14, 0.7], [0.14, 0.7], [0.5, 1], [-0.5, 1]], mix([40, 32, 30], [120, 92, 60], on * 0.7)); f.box(0.1, 0.2, 0.115, 0.72, [50, 50, 56]); for (let r = 6; r; r--) f.disc(0.107, 0.2, 0.045 * r, [255, 214, 140], 0.13 * on); f.disc(0.107, 0.2, 0.026, mix([66, 66, 72], [255, 240, 200], on)); } },
  gull: { s: 8, at: 4.4, sound: 'cry', name: 'Gull on the mooring post', said: [[1.3, 'Wait, wait, do not move.']], draw: (f, t) => { sky(f, DAY, [70, 126, 140], t, 0.62); f.box(-0.05, 0.52, 0.05, 1, [104, 82, 62]); f.box(-0.06, 0.5, 0.06, 0.53, [128, 102, 78]); const k = ease(t / 4.4); const x = -0.8 + 0.8 * k; const y = 0.14 + 0.32 * k - 0.05 * Math.sin(k * 3.14); if (t < 4.4) gull(f, x, y, 1.7, Math.sin(t * 11)); else { f.disc(0, 0.46, 0.04, [248, 248, 246]); f.disc(0.035, 0.425, 0.02, [248, 248, 246]); f.poly([[0.05, 0.42], [0.08, 0.43], [0.05, 0.437]], [240, 170, 50]); f.poly([[-0.09, 0.455], [0, 0.44], [0, 0.48]], [170, 176, 180]); } } },
  wave: { s: 8, at: 4.9, sound: 'crash', name: 'Wave over the harbour wall', said: [[6.0, 'I told you. I told you!']], draw: (f, t) => { sky(f, [[120, 134, 146], [190, 198, 198]], [62, 88, 98], t, 0.5); const up = Math.exp(-((t - 5.1) ** 2) / 0.35); for (let k = -9; k < 10; k++) { const hgt = up * (0.42 - 0.012 * k * k) * (0.8 + 0.3 * Math.sin(k * 2.3)); if (hgt > 0.01) { f.line(k * 0.06, 0.64, k * 0.066, 0.64 - hgt, 0.02, [236, 242, 242], 0.8); f.disc(k * 0.066, 0.64 - hgt, 0.028, [250, 252, 252], 0.8); } } f.box(-1, 0.64, 1, 1, [96, 92, 88]); for (let y = 0; y < 4; y++) for (let k = -7; k < 8; k++) f.box(k * 0.15 + (y % 2) * 0.07, 0.65 + y * 0.09, k * 0.15 + (y % 2) * 0.07 + 0.14, 0.73 + y * 0.09, [116, 110, 104]); } },
  bike: { s: 7, at: 2.6, sound: 'bell', name: 'Bicycle along the front', said: [[3.6, 'Morning!']], draw: (f, t) => { f.ground((y) => (y < 0.5 ? mix([236, 216, 190], [244, 232, 212], y / 0.5) : y < 0.74 ? [204, 188, 168] : [120, 118, 116])); for (let k = -4; k < 5; k++) { f.box(k * 0.24 - 0.04, 0.16, k * 0.24 + 0.1, 0.5, k % 2 ? [186, 98, 76] : [92, 138, 140]); f.box(k * 0.24, 0.22, k * 0.24 + 0.06, 0.32, [240, 236, 226]); } const x = -1.05 + t * 0.3; for (const w of [-0.1, 0.1]) { f.disc(x + w, 0.8, 0.075, [30, 30, 32]); f.disc(x + w, 0.8, 0.064, [120, 118, 116]); for (let s = 0; s < 3; s++) f.line(x + w - 0.06 * Math.cos(t * 5 + s), 0.8 - 0.06 * Math.sin(t * 5 + s), x + w + 0.06 * Math.cos(t * 5 + s), 0.8 + 0.06 * Math.sin(t * 5 + s), 0.0025, [40, 40, 44]); } f.line(x - 0.1, 0.8, x + 0.02, 0.7, 0.006, [196, 50, 60]); f.line(x + 0.02, 0.7, x + 0.1, 0.8, 0.006, [196, 50, 60]); f.line(x - 0.02, 0.68, x + 0.03, 0.54, 0.03, [40, 62, 98]); f.disc(x + 0.05, 0.48, 0.032, [206, 160, 130]); } },
  kettle: { s: 9, at: 5.6, sound: 'hiss', name: 'Kettle on the small stove', said: [[0.8, 'Is it even on?'], [6.6, 'There. Two sugars.']], draw: (f, t) => { const on = clamp((t - 5.6) * 1.6); const shake = on * 0.004 * Math.sin(t * 40); f.ground((y) => (y < 0.72 ? mix([224, 214, 190], [206, 192, 164], y / 0.72) : [92, 70, 54])); for (let k = -5; k < 6; k++) f.box(k * 0.18 - 0.003, 0, k * 0.18 + 0.003, 0.72, [188, 174, 148]); f.box(-0.34, 0.66, 0.34, 0.74, [52, 54, 58]); for (let k = -3; k < 4; k++) f.disc(k * 0.05, 0.645 + 0.006 * Math.sin(t * 17 + k), 0.016, [86, 150, 226], 0.8); f.line(0.14, 0.5, 0.3, 0.38, 0.022, [156, 52, 44]); f.disc(0, 0.5, 0.17, [178, 62, 52]); f.box(-0.17, 0.5, 0.17, 0.63, [178, 62, 52]); f.box(-0.09, 0.315 + shake, 0.09, 0.345 + shake, [120, 40, 34]); f.disc(0, 0.3 + shake, 0.018, [40, 34, 32]); for (let k = 0; k < 7; k++) { const z = (t * 0.45 + k / 7) % 1; f.disc(0.32 + 0.16 * z + 0.03 * Math.sin(t * 3 + k * 2), 0.36 - 0.3 * z, 0.025 + 0.07 * z, [250, 250, 248], on * 0.55 * (1 - z), 0.04); } } },
  ball: { s: 7, at: 3.7, sound: 'plop', name: 'Ball off the jetty', said: [[4.6, 'Who is going in for it?']], draw: (f, t) => { sky(f, DAY, SEA, t, 0.5); f.box(-1, 0.46, -0.1, 0.54, [134, 104, 76]); for (let k = 0; k < 4; k++) f.box(-0.84 + k * 0.2, 0.54, -0.81 + k * 0.2, 0.9, [100, 78, 58]); const on = t < 2.6; const x = on ? -0.72 + 0.24 * t : -0.1 + 0.14 * (t - 2.6); const y = on ? 0.42 - 0.07 * Math.abs(Math.sin(t * 4)) : 0.42 + 0.29 * (t - 2.6) ** 2; if (t < 3.7) f.disc(x, y, 0.045, [236, 92, 60]); else { const a = t - 3.7; for (let r = 1; r < 4; r++) { const w = 0.1 * a * r; f.shape(0.05 - w - 0.02, 0.7, 0.05 + w + 0.02, 0.86, (u, v) => (0.008 - Math.abs(Math.hypot(u - 0.05, (v - 0.78) * 3) - w)) / 0.004, [240, 248, 250], clamp(1 - a / 3)); } for (let k = -3; k < 4; k++) f.disc(0.05 + k * 0.05 * a * 2, 0.76 - 0.5 * a + 1.1 * a * a + 0.01 * k * k, 0.012, [244, 250, 252], a < 0.7 ? 0.9 : 0); if (a > 0.6) f.disc(0.05 + 0.02 * Math.sin(t * 3), 0.77, 0.04, [236, 92, 60]); } } },
  light: { s: 8, at: 4.0, sound: 'sweep', name: 'Lighthouse from the rocks', size: [360, 640], said: [], draw: (f, t) => { sky(f, DUSK, [44, 62, 92], t, 0.7); const a = (t - 4) * 0.8; f.poly([[0, 0.31], [0.6 * Math.cos(a) + 0.2, 0.31 - 0.6 * Math.abs(Math.sin(a)) - 0.06], [0.6 * Math.cos(a) + 0.2, 0.31 - 0.6 * Math.abs(Math.sin(a)) + 0.08]], [255, 238, 190], 0.5); f.poly([[-0.045, 0.34], [0.045, 0.34], [0.07, 0.74], [-0.07, 0.74]], [242, 238, 232]); for (const y of [0.42, 0.56]) f.poly([[-0.051, y], [0.051, y], [0.058, y + 0.07], [-0.058, y + 0.07]], [186, 54, 50]); f.box(-0.04, 0.28, 0.04, 0.34, [250, 226, 160]); f.poly([[-0.05, 0.28], [0, 0.235], [0.05, 0.28]], [60, 48, 56]); f.poly([[-0.3, 0.8], [-0.12, 0.72], [0.16, 0.73], [0.3, 0.82], [0.3, 1], [-0.3, 1]], [40, 38, 50]); } },
  rocket: { s: 7, at: 3.2, sound: 'bang', name: 'First firework', said: [[3.9, 'Oh, look at that.']], draw: (f, t) => { sky(f, NIGHT, [14, 24, 44], t, 0.72); for (let k = -6; k < 7; k++) { f.box(k * 0.14, 0.6 + 0.03 * Math.sin(k * 5), k * 0.14 + 0.12, 0.73, [24, 26, 40]); f.box(k * 0.14 + 0.04, 0.65, k * 0.14 + 0.06, 0.67, [250, 206, 120]); } if (t < 3.2) { const y = 0.7 - 0.45 * ease((t - 1.6) / 1.6); if (t > 1.6) f.line(0.1, y, 0.1, y + 0.06, 0.004, [255, 220, 160]); } else { const a = t - 3.2; const g = clamp(1 - a / 2.6); for (let k = 0; k < 26; k++) { const q = (k / 26) * 6.283; const r = 0.3 * (1 - Math.exp(-2.2 * a)) * (0.8 + 0.25 * (k % 3)); f.line(0.1 + r * 0.8 * Math.cos(q), 0.25 + r * 0.8 * Math.sin(q) + 0.05 * a * a, 0.1 + r * Math.cos(q), 0.25 + r * Math.sin(q) + 0.05 * a * a, 0.005, k % 2 ? [255, 120, 110] : [255, 226, 130], g); } if (a < 0.12) f.ground(() => [120, 110, 130]); } } },
  nets: { s: 7, at: 3.5, sound: null, name: 'Nets drying, no sound', silent: true, said: [], draw: (f, t) => { f.ground((y) => mix([214, 222, 218], [168, 178, 172], y)); const w = (x) => 0.2 + 0.05 * Math.sin(x * 4 + t * 1.5); f.box(-0.8, 0.1, -0.77, 1, [96, 78, 62]); f.box(0.77, 0.1, 0.8, 1, [96, 78, 62]); for (let k = 0; k < 24; k++) { const x = -0.78 + k * 0.068; f.line(x, w(x), x + 0.3 * Math.sin(t) * 0.1, w(x) + 0.55, 0.003, [38, 110, 106]); } for (let k = 0; k < 9; k++) for (let j = 0; j < 23; j++) { const x = -0.78 + j * 0.068; f.line(x, w(x) + k * 0.066, x + 0.068, w(x + 0.068) + k * 0.066, 0.0025, [38, 110, 106]); } for (let j = 0; j < 8; j++) f.disc(-0.7 + j * 0.2, w(-0.7 + j * 0.2) + 0.56, 0.022, [232, 140, 60]); } },
  door: { s: 7, at: 3.0, sound: 'slam', name: 'Boat shed door', said: [[4.3, 'That will do. Home.']], draw: (f, t) => { f.ground((y) => (y < 0.82 ? [150, 66, 54] : [110, 104, 98])); for (let k = -9; k < 10; k++) f.box(k * 0.1, 0, k * 0.1 + 0.004, 0.82, [124, 52, 44]); f.box(-0.3, 0.18, 0.3, 0.82, [22, 24, 28]); const k = t < 3 ? 0.12 + 0.2 * ease(t / 2.7) + 0.68 * clamp((t - 2.7) / 0.3) : 1; f.poly([[-0.3, 0.18], [-0.3 + 0.6 * k, 0.18 - 0.06 * (1 - k)], [-0.3 + 0.6 * k, 0.82 + 0.05 * (1 - k)], [-0.3, 0.82]], [54, 92, 96]); if (k > 0.2) { f.line(-0.27, 0.22, -0.33 + 0.6 * k, 0.78, 0.012, [74, 116, 120]); f.disc(-0.36 + 0.6 * k, 0.52, 0.014, [220, 200, 140]); } } },
};

// ---------- sounds ----------

const SOUNDS = {
  horn: (a) => (a < 1.5 ? 0.5 * Math.sin(a * 12) ** 0 * (Math.sin(a * 2 * Math.PI * 147) + Math.sin(a * 2 * Math.PI * 185)) * 0.5 * clamp(a * 14) * clamp((1.5 - a) * 6) : 0),
  snap: (a, n) => n * 0.7 * Math.exp(-a * 16), click: (a, n) => n * 0.55 * Math.exp(-a * 34) + 0.08 * Math.sin(a * 2 * Math.PI * 100) * clamp(a * 4) * clamp(2 - a),
  cry: (a) => (a < 0.8 ? 0.4 * Math.sin(2 * Math.PI * (1500 * a - 500 * a * a)) * Math.abs(Math.sin(a * 12)) : 0), crash: (a, n) => n * 0.8 * Math.exp(-a * 1.7) * clamp(a * 20),
  bell: (a) => [0, 0.22].reduce((s, q) => s + (a > q ? 0.3 * Math.sin((a - q) * 2 * Math.PI * 2100) * Math.exp(-(a - q) * 7) : 0), 0), hiss: (a, n) => n * 0.3 * Math.exp(-a * 0.9) + 0.3 * Math.sin(a * 2 * Math.PI * 70) * Math.exp(-a),
  plop: (a) => 0.6 * Math.sin(2 * Math.PI * (260 * a + 300 * a * a)) * Math.exp(-a * 8), sweep: (a, n) => n * 0.12 * Math.sin(Math.min(Math.PI, a * 2)), bang: (a, n) => n * 0.9 * Math.exp(-a * 4) + 0.5 * Math.sin(a * 2 * Math.PI * 55) * Math.exp(-a * 3),
  slam: (a, n) => n * 0.8 * Math.exp(-a * 11) + 0.5 * Math.sin(a * 2 * Math.PI * 82) * Math.exp(-a * 7),
};
const lengthSaid = (text) => 0.28 * text.split(/\s+/).length;
function soundOf(c, seed) {
  const n = Math.round(c.s * RATE);
  const out = Buffer.alloc(n * 2);
  let r = seed * 7919 + 1;
  let low = 0;
  const noise = () => { r = (r * 1103515245 + 12345) % 2147483648; return r / 1073741824 - 1; };
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const w = noise();
    low += (w - low) * 0.02;
    let x = low * 0.12 * (0.8 + 0.3 * Math.sin(t * 1.3));
    if (c.sound && t >= c.at) x += SOUNDS[c.sound](t - c.at, w);
    for (const [a, text] of c.said) { const q = t - a; if (q > 0 && q < lengthSaid(text)) x += 0.02 * Math.sin(2 * Math.PI * 130 * q) * (1 + Math.sin(2 * Math.PI * 520 * q)) * Math.abs(Math.sin(q * 11.2)); }
    out.writeInt16LE(Math.round(clamp(x, -0.98, 0.98) * 32767), i * 2);
  }
  return out;
}
function wav(data) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

// ---------- the files ----------

// Bumped when a clip is drawn otherwise, so a folder made before is not used.
const MADE = 'v1';
export const FOOTAGE = path.join(os.tmpdir(), `cut0-test-chat-film-${MADE}`);
export const fileNameOf = (key) => `${key}-take.mp4`;

async function makeClip(key, dir) {
  const file = path.join(dir, fileNameOf(key));
  if (fs.existsSync(file)) return;
  const c = CLIPS[key];
  const [w, h] = c.size ?? [640, 360];
  const part = path.join(dir, `.${key}-${process.pid}`);
  if (!c.silent) fs.writeFileSync(`${part}.wav`, wav(soundOf(c, Object.keys(CLIPS).indexOf(key) + 1)));
  const p = spawn('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-r', String(FPS), '-i', 'pipe:0',
    ...(c.silent ? [] : ['-i', `${part}.wav`, '-c:a', 'aac', '-b:a', '128k']), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-f', 'mp4', `${part}.mp4`], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((yes, no) => { p.once('error', no); p.once('exit', (code) => (code === 0 ? yes() : no(new Error(`ffmpeg ended with ${code} making ${key}`)))); });
  p.stdin.on('error', () => {});
  for (let i = 0; i < c.s * FPS; i++) {
    const f = new Frame(w, h);
    c.draw(f, i / FPS);
    if (!p.stdin.write(f.px)) await Promise.race([once(p.stdin, 'drain'), done]);
  }
  p.stdin.end();
  await done;
  fs.rmSync(`${part}.wav`, { force: true });
  fs.renameSync(`${part}.mp4`, file);
}
// The clips, made once for every test: the folder they are in.
export async function makeFilm(keys = Object.keys(CLIPS)) {
  fs.mkdirSync(FOOTAGE, { recursive: true, mode: 0o700 });
  for (const k of keys) await makeClip(k, FOOTAGE);
  return FOOTAGE;
}

// The film in a test's cut0: its clips read in, named, with the words said in each as a transcript
// gives them (a time a word). Answers each clip's id by its key.
export async function fillFilm(d, { keys = Object.keys(CLIPS), dir = null, project = PROJECT, title = TITLE, words = true } = {}) {
  await makeFilm(keys);
  const folder = dir ?? path.join(d.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-film-')), '..', `footage-${project}-${process.pid}`);
  fs.mkdirSync(folder, { recursive: true });
  for (const k of keys) fs.copyFileSync(path.join(FOOTAGE, fileNameOf(k)), path.join(folder, fileNameOf(k)));
  const r = await tool(d, d.leadToken, 'ingest', { project, folder, title });
  if (r.status !== 200) throw new Error(`ingest: ${r.text}`);
  await waitFor(() => { const j = d.store.jobSummary(project); return j.total > keys.length && j.idle; }, { timeoutMs: 600000 });
  const ids = {};
  for (const a of d.store.listAssets(project)) {
    const key = keys.find((k) => d.store.assetPaths(a.id).some((p) => path.basename(p.path) === fileNameOf(k)));
    if (key) ids[key] = a.id;
  }
  for (const k of keys) {
    if (!ids[k]) throw new Error(`${k} was not read in`);
    const named = await ownerPost(d, 'asset_label', { project, asset: ids[k], label: CLIPS[k].name });
    if (named.status !== 201) throw new Error(`asset_label: ${named.text}`);
    if (words && CLIPS[k].said.length) {
      const run = d.store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), project, { asset: ids[k], params: {} });
      d.store.observe(run, CLIPS[k].said.map(([a, text]) => ({
        name: 'speech.text', about: { asset: ids[k], in: String(a), out: String(Math.min(CLIPS[k].s, Math.round((a + lengthSaid(text)) * 100) / 100)) }, class: 'P', text,
        value: { text, words: text.split(' ').map((w, i) => [Math.round((a + i * 0.28) * 100) / 100, Math.round((a + i * 0.28 + 0.24) * 100) / 100, w]) },
      })));
    }
  }
  return { ids, folder };
}
