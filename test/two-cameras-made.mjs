// Made-up recordings of one place by several cameras: somebody talks, somebody laughs, things fall, music
// may play, and each camera hears it from where it stands, with its own microphone, its own wind and its own
// level control. Samples alone, at 16000 a second; nothing here is ever played. curveOf measures the loudness
// curve as cut0 does (K-weighted, 400 ms every 50 ms), bandsOf the same in eight bands beside it.
export const RATE = 16000;
export function dice(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  next.bell = () => Math.sqrt(-2 * Math.log(next() + 1e-12)) * Math.cos(2 * Math.PI * next());
  return next;
}
function biquad(x, [b0, b1, b2, a1, a2]) {
  const y = new Float32Array(x.length);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < x.length; i += 1) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
// The usual second-order filters (R. Bristow-Johnson's audio cookbook).
function cook(kind, f, q = 0.707, db = 0) {
  const w = (2 * Math.PI * f) / RATE; const c = Math.cos(w); const al = Math.sin(w) / (2 * q); const A = 10 ** (db / 40);
  const of = { low: [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al], high: [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al], band: [al, 0, -al, 1 + al, -2 * c, 1 - al],
    peak: [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A],
    shelf: [A * (A + 1 + (A - 1) * c + 2 * Math.sqrt(A) * al), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - 2 * Math.sqrt(A) * al), A + 1 - (A - 1) * c + 2 * Math.sqrt(A) * al, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - 2 * Math.sqrt(A) * al] }[kind];
  return [of[0] / of[3], of[1] / of[3], of[2] / of[3], of[4] / of[3], of[5] / of[3]];
}
const pass = (x, ...a) => biquad(x, cook(...a));

// What sounds in a place for `seconds`: each source by itself, with where it stands (metres, on a line).
export function place(seconds, seed, { music = 0, laughs = true } = {}) {
  const r = dice(seed);
  const n = Math.round(seconds * RATE);
  const voice = (pitch, at, loud) => {
    const x = new Float32Array(n);
    let t = r() * 3; let phase = 0;
    while (t < seconds) {
      for (const end = t + 0.8 + r() * 3.5; t < end && t < seconds;) {
        const long = 0.09 + r() * 0.16; const f0 = pitch * (0.85 + r() * 0.4); const level = loud * (0.35 + r() * 0.65); const hiss = r() < 0.3 ? 0.5 : 0.04;
        const a = Math.floor(t * RATE); const m = Math.floor(long * RATE);
        for (let i = 0; i < m && a + i < n; i += 1) { phase += f0 / RATE; const w = Math.sin((Math.PI * i) / m) ** 0.6; x[a + i] += level * w * ((1 - hiss) * (2 * (phase % 1) - 1) + hiss * r.bell()); }
        t += long + 0.02 + r() * 0.06;
      }
      t += 0.3 + r() * 4;
    }
    const f = [500 + r() * 300, 1200 + r() * 700, 2500 + r() * 500];
    const out = new Float32Array(n);
    f.forEach((c, k) => pass(x, 'band', c, 4).forEach((v, i) => { out[i] += v * [1, 0.7, 0.4][k] * 3; }));
    return { at, x: out };
  };
  const sources = [voice(115, 0, 0.5), voice(205, 1.2, 0.45)];
  const bits = new Float32Array(n);
  if (laughs) for (let t = 4 + r() * 12; t < seconds; t += 8 + r() * 18) for (let k = 0; k < 5 + r() * 5; k += 1) { const a = Math.floor((t + k * 0.21) * RATE); for (let i = 0; i < 0.12 * RATE && a + i < n; i += 1) bits[a + i] += 0.5 * Math.sin((Math.PI * i) / (0.12 * RATE)) * (0.5 * (2 * (((a + i) * 260) / RATE % 1) - 1) + 0.5 * r.bell()); }
  for (let t = r() * 9; t < seconds; t += 3 + r() * 14) { const a = Math.floor(t * RATE); const c = 300 + r() * 2500; const level = 0.2 + r() * 0.8; for (let i = 0; i < 0.3 * RATE && a + i < n; i += 1) bits[a + i] += level * Math.exp(-i / (0.03 * RATE)) * (Math.sin((2 * Math.PI * c * i) / RATE) + 0.5 * r.bell()); }
  sources.push({ at: 0.6, x: bits });
  if (music) {
    const x = new Float32Array(n); const beat = 60 / (96 + Math.floor(r() * 40)); const notes = [0, 3, 5, 7, 10, 12];
    for (let t = 0, k = 0; t < seconds; t += beat / 2, k += 1) {
      const a = Math.floor(t * RATE); const f = 110 * 2 ** (notes[Math.floor(r() * notes.length)] / 12); const drum = k % 4 === 0 ? 0.9 : k % 4 === 2 ? 0.6 : 0.2;
      for (let i = 0; i < beat * 0.9 * RATE && a + i < n; i += 1) { const e = Math.exp(-i / (0.25 * RATE)); x[a + i] += music * (0.35 * e * (Math.sin((2 * Math.PI * f * i) / RATE) + 0.5 * Math.sin((4 * Math.PI * f * i) / RATE)) + drum * 0.5 * Math.exp(-i / (0.04 * RATE)) * (k % 4 === 0 ? Math.sin((2 * Math.PI * 60 * i) / RATE) : r.bell())); }
    }
    sources.push({ at: 4, x });
  }
  return { seconds, sources };
}

export const MICS = {
  phone: { low: 90, high: 7500, peak: [3000, 6], level: 0.5 },
  pocket: { low: 180, high: 6000, peak: [1200, 4], level: 0.7 },
  shotgun: { low: 70, high: 7800, peak: [5000, 3], level: 0 },
};
// What one camera records of a place from `from` for `seconds`. at: where it stands; wind: how hard it blows
// into its microphone, of 1; hum: the quiet noise of the place, its own in each spot.
export function heardBy(scene, { from = 0, seconds = scene.seconds, at = 2, mic = 'phone', wind = 0, hum = 0.004, seed = 1 }) {
  const r = dice(seed * 7919 + 3);
  const n = Math.round(seconds * RATE); const start = Math.round(from * RATE);
  const { low, high, peak, level } = MICS[mic];
  let x = new Float32Array(n);
  for (const s of scene.sources) {
    const far = Math.max(0.5, Math.abs(at - s.at)); const late = Math.round((far / 343) * RATE); const g = 1 / far;
    // The walls: twelve echoes within a third of a second, louder against the voice the farther it is.
    const echoes = Array.from({ length: 12 }, () => { const d = 0.008 + r() ** 1.5 * 0.3; return [late + Math.round(d * RATE), 0.22 * Math.exp(-d / 0.12) * (r() < 0.5 ? -1 : 1)]; });
    for (const [d, k] of [[late, g], ...echoes]) for (let i = 0, j = start - d; i < n; i += 1, j += 1) if (j >= 0 && j < s.x.length) x[i] += k * s.x[j];
  }
  let pink = 0; let gust = 0; let blow = 0; let b1 = 0;
  for (let i = 0; i < n; i += 1) {
    pink = 0.97 * pink + 0.03 * r.bell(); x[i] += hum * (r.bell() * 0.3 + pink * 4);
    if (wind) { if (i % 160 === 0) gust = Math.max(0, 0.985 * gust + 0.17 * r.bell() * 0.17 + 0.006); blow = 0.9 * blow + 0.1 * r.bell(); b1 = 0.96 * b1 + 0.04 * blow; x[i] += wind * gust * (b1 * 6 + blow * 0.5); }
  }
  x = pass(pass(pass(x, 'high', low), 'low', high), 'peak', peak[0], 1, peak[1]);
  if (level) { let e = 0; for (let i = 0; i < n; i += 1) { const a = Math.abs(x[i]); e = a > e ? e + (a - e) * 0.01 : e * 0.9998; x[i] *= (0.05 + e) ** -level * 0.25; } }
  for (let i = 0; i < n; i += 1) x[i] = Math.max(-1, Math.min(1, x[i]));
  return x;
}

const BLOCK = 800;
const round2 = (v) => Math.round(v * 100) / 100;
export function blocksOf(x) { const out = []; for (let a = 0; a + BLOCK <= x.length; a += BLOCK) { let s = 0; for (let i = a; i < a + BLOCK; i += 1) s += x[i] * x[i]; out.push(s / BLOCK); } return out; }
const momentary = (b) => { const out = []; for (let i = 7; i < b.length; i += 1) { let s = 0; for (let j = i - 7; j <= i; j += 1) s += b[j]; out.push(Math.max(-120, round2(-0.691 + 10 * Math.log10(s / 8 + 1e-12)))); } return out; };
export const weighted = (x) => pass(pass(x, 'shelf', 1500, 0.707, 4), 'high', 38, 0.5);
export const curveOf = (x) => ({ t0: 0.4, step: 0.05, unit: 'LUFS', values: momentary(blocksOf(weighted(x))) });
export const bandsOf = (x) => [150, 300, 600, 1000, 1700, 2700, 4000, 6000].map((f) => blocksOf(pass(x, 'band', f, 2)));
