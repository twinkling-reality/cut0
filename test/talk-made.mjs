// Talk made of numbers alone, for tests that need no voice of this Mac: a throat that hums at a pitch, a mouth that goes from one
// vowel to the next, and a pause after each word. Two throats of other sizes are two people.
export const RATE = 16000;
export const PEOPLE = { low: { pitch: 105, size: 1 }, high: { pitch: 205, size: 1.2 }, child: { pitch: 290, size: 1.42 } };
const VOWELS = [[730, 1090, 2440], [270, 2290, 3010], [300, 870, 2240], [530, 1840, 2480], [660, 1720, 2410], [490, 1350, 1690], [570, 840, 2410], [440, 1020, 2240]];
export function dice(seed) { let s = (seed >>> 0) || 1; const r = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 2 ** 32; }; for (let i = 0; i < 5; i++) r(); return r; }

// One word of so many seconds, as loud as 1 at the most.
export function wordOf(person, seconds, r) {
  const { pitch, size } = PEOPLE[person]; const n = Math.round(seconds * RATE); const x = new Float32Array(n); const vowels = Array.from({ length: Math.max(1, Math.round(seconds / 0.13)) }, () => VOWELS[Math.floor(r() * VOWELS.length)]);
  let at = 0; const f0 = pitch * (0.92 + 0.16 * r()); for (let i = 0; i < n; i++) { at += f0 * (1 + 0.05 * Math.sin(i / 1600)) / RATE; if (at >= 1) { at -= 1; x[i] = 1; } x[i] += (r() - 0.5) * 0.04; }
  for (let k = 0; k < 3; k++) { let [a, b] = [0, 0]; for (let i = 0; i < n; i++) { const f = vowels[Math.min(vowels.length - 1, Math.floor(i / n * vowels.length))][k] * size; const w = 90 + 40 * k; const q = Math.exp(-Math.PI * w / RATE); const y = x[i] * (1 - q) + 2 * q * Math.cos(2 * Math.PI * f / RATE) * a - q * q * b; b = a; a = y; x[i] = y; } }
  let top = 1e-9; for (const v of x) top = Math.max(top, Math.abs(v)); return x.map((v, i) => v / top * Math.min(1, i / 160, (n - i) / 160));
}
// lines: [{ who, words: how many, pause: seconds before it }] -> { samples, lines: [[[in_s, out_s, word]]], who, seconds }.
export function talkOf(lines, { seed = 3, noise = 0.001, before = 0.6 } = {}) {
  const r = dice(seed); const parts = []; let at = 0; const push = (x) => { parts.push(x); at += x.length; }; const quiet = (s) => push(new Float32Array(Math.round(s * RATE))); quiet(before);
  const out = lines.map((l, k) => { if (k) quiet(l.pause ?? 0.7); return Array.from({ length: l.words ?? 6 }, (_, i) => { if (i) quiet(0.05 + 0.05 * r()); const x = wordOf(l.who, 0.22 + 0.3 * r(), r); const from = at / RATE; push(x.map((v) => v * 0.4)); return [from, at / RATE, l.text?.[i] ?? `word${k}${i}`]; }); }); quiet(0.8);
  const samples = new Float32Array(at); let o = 0; for (const p of parts) { samples.set(p, o); o += p.length; } for (let i = 0; i < at; i++) samples[i] += (r() - 0.5) * 2 * noise;
  return { samples, lines: out, who: lines.map((l) => l.who), seconds: at / RATE };
}
