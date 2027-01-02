// Songs, talk and films as waves, made up here for the tests that hold one sound against another: every second in them is known. Nothing here is a test.
import { RATE } from '../src/inside-sound.mjs';

const chance = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
// A song that never plays the same again: every quarter of a second a few new tones and a stroke, each dying away. quiet: seconds of silence its file begins with.
export function song(seed, long, quiet = 0) {
  const next = chance(seed); const wave = new Float32Array(long * RATE);
  for (let t = quiet; t < long - 0.01; t += 0.25) {
    const tones = Array.from({ length: 4 }, () => [200 * 2 ** (next() * 4), next() * 6.28]); const a = Math.round(t * RATE); const n = Math.min(wave.length - a, RATE);
    for (let i = 0; i < n; i++) { const s = i / RATE; wave[a + i] += 0.07 * Math.exp(-3 * s) * tones.reduce((x, [f, p]) => x + Math.sin(6.2832 * f * s + p), 0) + 0.12 * Math.exp(-30 * s) * (next() - 0.5); }
  }
  return wave;
}
// A roar that covers what plays under it.
export function noise(seed, long, loud) { const next = chance(seed); return Float32Array.from({ length: Math.round(long * RATE) }, () => loud * (next() - 0.5)); }
// Something like talk: noise that comes and goes four times a second.
export function talk(seed, long, loud) { const next = chance(seed); let last = 0; return Float32Array.from({ length: Math.round(long * RATE) }, (_, i) => { last = 0.75 * last + 0.25 * (next() - 0.5); return loud * last * 4 * Math.max(0, Math.sin((i / RATE) * 25)); }); }
// A film of so many seconds: its talk, and at some of its seconds a stretch of a wave.
export function film(long, loud, ...plays) { const wave = talk(9, long, loud); for (const [at, from, to, of, gain = 1] of plays) { const [a, b] = [Math.round(at * RATE), Math.round(from * RATE)]; for (let i = 0; i < Math.round((to - from) * RATE); i++) wave[a + i] += gain * of[b + i]; } return wave; }
