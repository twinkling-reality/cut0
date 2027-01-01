// What the cutting of songs and the program that listens to it both need of a sound: its samples, its spectrum in bands,
// its harmony, its loudness. Nothing in here knows of joins.
import { ffmpeg, inputOf } from './media.mjs';

// ---------- a fast Fourier transform of n real numbers (n a power of two) ----------

const plans = new Map();
function planOf(n) {
  let p = plans.get(n); if (p) return p;
  const rev = new Uint32Array(n); const bits = Math.log2(n); for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
  const cos = new Float64Array(n / 2); const sin = new Float64Array(n / 2); for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  p = { rev, cos, sin }; plans.set(n, p); return p;
}
// In place, re and im of length n; inverse: without the division by n.
export function fft(re, im, inverse = false) {
  const n = re.length; const { rev, cos, sin } = planOf(n);
  for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let half = 1; half < n; half <<= 1) {
    const step = n / (half << 1);
    for (let i = 0; i < n; i += half << 1) {
      for (let k = 0, at = 0; k < half; k++, at += step) {
        const c = cos[at]; const s = inverse ? sin[at] : -sin[at]; const a = i + k; const b = a + half;
        const xr = re[b] * c - im[b] * s; const xi = re[b] * s + im[b] * c; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}
export const hann = (n) => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));

// ---------- samples ----------

// A sound file as [left, right] (or one channel) of samples from -1 to 1, at `rate`. stream: which sound of the file. long_s: only so much of
// it, from from_s on.
export async function samplesOf(file, { rate = 44100, channels = 2, stream = 0, from_s = 0, long_s = null } = {}) {
  const got = []; await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...(long_s === null ? [] : ['-ss', from_s.toFixed(3), '-t', long_s.toFixed(3)]), ...inputOf(file), '-map', `0:a:${stream}`, '-ac', String(channels), '-ar', String(rate), '-f', 'f32le', '-'], { onData: (d) => { got.push(d); } });
  const all = Buffer.concat(got); const n = Math.floor(all.length / 4 / channels); const f = new Float32Array(all.buffer.slice(all.byteOffset, all.byteOffset + n * 4 * channels)); if (channels === 1) return [f];
  const out = Array.from({ length: channels }, () => new Float32Array(n)); for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) out[c][i] = f[i * channels + c];
  return out;
}
export function monoOf(ch) { if (ch.length === 1) return ch[0]; const m = new Float32Array(ch[0].length); for (let i = 0; i < m.length; i++) { let s = 0; for (const c of ch) s += c[i]; m[i] = s / ch.length; } return m; }
// Every second sample, what lies too high for it taken away first.
const HALF = (() => { const N = 47; const h = Float64Array.from({ length: N }, (_, i) => { const k = i - (N - 1) / 2; const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (N - 1)); return (k === 0 ? 0.46 : Math.sin(Math.PI * 0.46 * k) / (Math.PI * k)) * w; }); const s = h.reduce((a, b) => a + b, 0); return h.map((v) => v / s); })();
export function halved(x) {
  const n = x.length >> 1; const out = new Float32Array(n); const N = HALF.length; const m = (N - 1) / 2;
  for (let i = 0; i < n; i++) { let s = 0; const at = 2 * i - m; const lo = Math.max(0, -at); const hi = Math.min(N, x.length - at); for (let k = lo; k < hi; k++) s += HALF[k] * x[at + k]; out[i] = s; }
  return out;
}

// ---------- the spectrum in bands ----------

const mel = (f) => 2595 * Math.log10(1 + f / 700); const unmel = (m) => 700 * (10 ** (m / 2595) - 1);
function bandsFor(size, rate, count, low, high) {
  const edges = Array.from({ length: count + 2 }, (_, i) => (unmel(mel(low) + ((mel(high) - mel(low)) * i) / (count + 1)) * size) / rate);
  return Array.from({ length: count }, (_, b) => { const [a, c, e] = [edges[b], edges[b + 1], edges[b + 2]]; const from = Math.max(1, Math.floor(a)); const to = Math.min(size / 2, Math.ceil(e)); const w = []; for (let k = from; k <= to; k++) w.push(Math.max(k === Math.round(c) ? 0.5 : 0, k <= c ? (k - a) / Math.max(1e-9, c - a) : (e - k) / Math.max(1e-9, e - c))); const s = w.reduce((x, y) => x + Math.max(0, y), 0) || 1; return { from, w: w.map((v) => Math.max(0, v) / s) }; });
}
// How loud each of `count` bands is, in dB, `size` samples at a time every `hop`: { n, count, db (n * count), hop_s }. The time of
// a row is the middle of its samples. hop need not be a whole number, so that a row can be a hundredth of a second at any rate. chroma: also how strong each of the twelve notes is (n * 12), each row of length one.
export function bandsOf(x, rate, { size = 1024, hop = 220, count = 36, low = 40, high = 10000, floor = -90, chroma = false } = {}) {
  const n = Math.max(1, Math.ceil(x.length / hop)); const db = new Float32Array(n * count); const bands = bandsFor(size, rate, count, low, Math.min(high, rate * 0.48)); const w = hann(size); const re = new Float64Array(size); const im = new Float64Array(size); const power = new Float64Array(size / 2 + 1);
  const notes = chroma ? new Float32Array(n * 12) : null; const noteOf = chroma ? Array.from({ length: size / 2 + 1 }, (_, k) => { const f = (k * rate) / size; return f < 70 || f > 2200 ? null : 69 + 12 * Math.log2(f / 440); }) : null;
  // Two rows at a time: one in the real numbers and one in the others.
  for (let r = 0; r < n; r += 2) {
    const p0 = Math.round(r * hop) - size / 2; const p1 = Math.round((r + 1) * hop) - size / 2; for (let i = 0; i < size; i++) { const a = p0 + i; const b = p1 + i; re[i] = (a >= 0 && a < x.length ? x[a] : 0) * w[i]; im[i] = (b >= 0 && b < x.length ? x[b] : 0) * w[i]; }
    fft(re, im);
    for (let half = 0; half < 2 && r + half < n; half++) {
      for (let k = 0; k <= size / 2; k++) { const j = (size - k) % size; const ar = half ? im[k] + im[j] : re[k] + re[j]; const ai = half ? re[j] - re[k] : im[k] - im[j]; power[k] = (ar * ar + ai * ai) / (size * size); }
      const row = (r + half) * count; for (let b = 0; b < count; b++) { let s = 0; const { from, w: bw } = bands[b]; for (let k = 0; k < bw.length; k++) s += bw[k] * power[from + k]; db[row + b] = Math.max(floor, 10 * Math.log10(s + 1e-12)); }
      if (notes) { const at = (r + half) * 12; for (let k = 2; k < size / 2; k++) { const m = noteOf[k]; if (m === null || power[k] < power[k - 1] || power[k] < power[k + 1]) continue; const [p0, p1, p2] = [power[k - 1], power[k], power[k + 1]].map((v) => Math.log(v + 1e-15)); const off = (p0 - p2) / (2 * (p0 - 2 * p1 + p2) - 1e-12); const note = m + (12 / Math.LN2) * (off / k); const c = ((Math.round(note) % 12) + 12) % 12; notes[at + c] += Math.sqrt(power[k]) * Math.max(0, 1 - 1.6 * Math.abs(note - Math.round(note))); } let s = 0; for (let c = 0; c < 12; c++) s += notes[at + c] ** 2; s = Math.sqrt(s) || 1; for (let c = 0; c < 12; c++) notes[at + c] /= s; }
    }
  }
  return { n, count, db, hop_s: hop / rate, ...(notes ? { notes } : {}) };
}

// ---------- loudness ----------

// The weighting of ITU-R BS.1770 for any rate: a shelf for the head and a filter under 38 Hz.
function weighted(x, rate) {
  const bi = (b, a) => { let [x1, x2, y1, y2] = [0, 0, 0, 0]; return (v) => { const y = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; return y; }; };
  const one = (() => { const f0 = 1681.974450955533; const Q = 0.7071752369554196; const K = Math.tan((Math.PI * f0) / rate); const Vh = 10 ** (3.999843853973347 / 20); const Vb = Vh ** 0.4996667741545416; const a0 = 1 + K / Q + K * K; return bi([(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0], [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0]); })();
  const two = (() => { const f0 = 38.13547087602444; const Q = 0.5003270373238773; const K = Math.tan((Math.PI * f0) / rate); const a0 = 1 + K / Q + K * K; return bi([1, -2, 1], [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0]); })();
  const out = new Float32Array(x.length); for (let i = 0; i < x.length; i++) out[i] = two(one(x[i])); return out;
}
// The weighted power of each hop, all channels together; levelIn gives the loudness of a stretch of it in LUFS.
export function powerOf(channels, rate, hop_s = 0.01) {
  const hop = Math.round(rate * hop_s); const n = Math.ceil(channels[0].length / hop); const p = new Float64Array(n + 1);
  for (const c of channels) { const y = weighted(c, rate); for (let i = 0; i < n; i++) { let s = 0; const e = Math.min(y.length, (i + 1) * hop); for (let k = i * hop; k < e; k++) s += y[k] * y[k]; p[i + 1] += s / hop; } }
  for (let i = 1; i <= n; i++) p[i] += p[i - 1]; // the sum up to there
  return { n, hop_s: hop / rate, sum: p };
}
export function levelIn({ n, hop_s, sum }, from, to) { const a = Math.max(0, Math.min(n, Math.round(from / hop_s))); const b = Math.max(0, Math.min(n, Math.round(to / hop_s))); return b <= a ? -70 : Math.max(-70, -0.691 + 10 * Math.log10((sum[b] - sum[a]) / (b - a) + 1e-12)); }
