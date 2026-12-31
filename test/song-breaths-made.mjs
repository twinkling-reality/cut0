// A band with somebody who hardly pauses, made here: words of a voice of this Mac, each held as long as it is sung, strung into phrases with
// nothing between the words, and a short breath between two phrases, at seconds that are known. So an end that is found can be held against
// the words: between two phrases, between two words, or inside one. Used by the test of how a long line of singing is split.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { composeSong, renderSong } from '../src/song-cut-songs.mjs';
import { wavOf, wavSamples } from '../src/word-times.mjs';

const RATE = 44100; const WORDS = ['home', 'along', 'the river', 'tonight', 'and nobody', 'knows', 'where', 'we', 'will', 'go', 'higher', 'the hills', 'now', 'hold on', 'until', 'summer', 'is gone', 'only', 'falling', 'away', 'in the rain', 'running', 'back to', 'the water', 'morning', 'light', 'never', 'alone', 'remember', 'yellow'];
const FULL = ['piano:pulse', 'clean:strum', 'strings:held', 'bass:eights', 'drums:rock'];
const dice = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const spoken = new Map();
// All the words at once, with a silence between them that they are parted by again.
function wordsOf(dir, voice) {
  if (!spoken.has(voice)) spoken.set(voice, (async () => {
    const f = path.join(dir, `_${voice}.wav`); await promisify(execFile)('say', ['-v', voice, '-r', '110', '-o', f, `--data-format=LEI16@${RATE}`, WORDS.join('. [[slnc 600]] ')]); const w = wavSamples(fs.readFileSync(f)).samples; fs.rmSync(f);
    const out = []; let [a, last] = [-1, -1]; for (let i = 0; i <= w.length; i++) { if (i < w.length && Math.abs(w[i]) >= 0.01) { if (a < 0) a = i; last = i; } else if (a >= 0 && (i === w.length || i - last > 0.4 * RATE)) { out.push(w.slice(a, last + 1)); a = -1; } }
    if (out.length !== WORDS.length) throw new Error(`${out.length} words were heard of ${WORDS.length}`); return new Map(WORDS.map((x, k) => [x, out[k]]));
  })()); return spoken.get(voice);
}
const loudAt = (x, a, b) => { let q = 0; for (let i = Math.max(0, a); i < b && i < x.length; i++) q += x[i] * x[i]; return Math.sqrt(q / Math.max(1, b - a)); };
// A word held to n samples: its loudest vowel is gone through more slowly, piece laid over piece where they are most alike, and nothing else of it.
function held(w, n) {
  if (n <= w.length) return w.slice(0, w.length); const [size, hop] = [1536, 768]; const q = 441; const l = Array.from({ length: Math.floor(w.length / q) }, (_, i) => loudAt(w, i * q, (i + 1) * q)); const k = l.indexOf(Math.max(...l)); let [a, b] = [k, k];
  while (a > 0 && l[a - 1] > l[k] * 0.35) a--; while (b < l.length - 1 && l[b + 1] > l[k] * 0.35) b++; const [from, to] = [a * q, Math.min(w.length, (b + 1) * q)]; const long = to - from + n - w.length;
  const out = new Float32Array(n); out.set(w.subarray(0, from + hop)); let at = from;
  while (at < from + long) {
    const near = from + ((at - from) / long) * (to - from); let [top, best] = [-Infinity, from]; const lo = Math.max(0, Math.round(near) - 420); const hi = Math.min(w.length - size, lo + 840); for (let c = lo; c <= hi; c += 2) { let x = 0; let e = 1e-6; for (let i = 0; i < hop; i += 5) { x += out[at + i] * w[c + i]; e += w[c + i] * w[c + i]; } x /= Math.sqrt(e); if (x > top) { top = x; best = c; } }
    for (let i = 0; i < size && at + i < n; i++) { const g = Math.min(1, i / hop); out[at + i] = out[at + i] * (i < hop ? 1 - g : 0) + (w[best + i] ?? 0) * g; } at += hop;
  }
  for (let i = 0; at + i < n; i++) { const c = to + (at - from - long) + i; const g = Math.min(1, i / hop); out[at + i] = out[at + i] * (1 - g) + (w[c] ?? 0) * g; } return out;
}

// The same as it is sung: at a pitch of its own, reached from a little below, and swaying once it is held.
function sing(w, step, phase) {
  const n = w.length; const out = new Float32Array(n); let at = 0; for (let i = 0; i < n; i++) { const t = i / RATE; const k = Math.floor(at); out[i] = k + 1 < n ? w[k] + (w[k + 1] - w[k]) * (at - k) : 0; at += 2 ** ((step - 1.2 * Math.exp(-t / 0.06) + Math.min(1, Math.max(0, t - 0.25) / 0.3) * 0.55 * Math.sin(2 * Math.PI * 5.4 * t + phase)) / 12); } return out;
}

// spec: { seed, bpm, bars, key, voice, db (the voice over the band), breath: [least, most], air (noise of breath, dB under the voice),
// room (how loud its echo is, 0 none), phrase: [bars of a phrase], loose (how far a phrase begins off its bar, s) }. Writes the song and tells { file, seconds, bars, phrases: [[from_s, to_s]], words: [[from_s, to_s, word]] }.
export async function makeBreaths(dir, name, { seed = 1, bpm = 135, bars = 32, key = 45, voice = 'Samantha', db = 0, breath = [0.1, 0.25], air = -26, room = 0, phrase = [2, 2, 4], loose = 0.12 } = {}) {
  const rnd = dice(seed); const song = composeSong({ name, seed, bpm, key, feel: 'live', ends: 'chord', plan: [{ label: 'intro', bars: 4, energy: 0.6, parts: ['piano:arp'] }, { label: 'chorus', bars, energy: 1, parts: FULL }, { label: 'end', bars: 4, energy: 0.8, parts: FULL }] });
  const [l, r] = renderSong({ ...song, words: [] }, { rate: RATE }); const mono = l.map((v, i) => (v + r[i]) / 2); const sung = new Float32Array(mono.length); const { from, to } = song.truth.sections[1]; const bar = (to - from) / bars;
  const said = await wordsOf(dir, voice);
  const phrases = []; const words = []; let b = 0; let begin = from + rnd() * loose;
  while (b < bars) {
    const n = Math.min(phrase[Math.floor(rnd() * phrase.length)], bars - b); b += n; const next = b >= bars ? to : from + b * bar + (rnd() * 2 - 1) * loose; const gap = breath[0] + rnd() * (breath[1] - breath[0]); const stop = next - gap;
    // As many words as fit at 0.3 to 0.9 s each, the last one held.
    const lens = []; let left = stop - begin; while (left > 1.6) { const x = 0.28 + rnd() * 0.6; lens.push(x); left -= x; } lens.push(left); let t = begin;
    for (const len of lens) {
      const step = [-3, -1, 0, 2, 4][Math.floor(rnd() * 5)]; const text = WORDS[Math.floor(rnd() * WORDS.length)]; const w = sing(held(said.get(text), Math.round(len * RATE * 2 ** (step / 12)) + 900), step, rnd() * 6); const at = Math.round(t * RATE); const m = Math.min(w.length, Math.round(len * RATE)); const g = 0.1 / (loudAt(w, 0, m) || 1); const sway = 1 + 0.25 * (rnd() * 2 - 1);
      for (let i = 0; i < m; i++) sung[at + i] += w[i] * g * sway * Math.min(1, i / 200, (m - i) / 900); words.push([t, t + len, text]); t += len;
    }
    if (b < bars) for (let i = 0, q = 0, k = Math.round(gap * RATE); i < k; i++) { q = 0.6 * q + 0.4 * (rnd() * 2 - 1); sung[Math.round(stop * RATE) + i] += q * 0.1 * 1.9 * 10 ** (air / 20) * Math.sin((Math.PI * i) / k); }
    phrases.push([begin, stop]); begin = next;
  }
  if (room) { const dry = sung.slice(); for (const [d, g] of [[0.031, 0.5], [0.047, 0.45], [0.071, 0.4], [0.103, 0.33], [0.149, 0.25], [0.211, 0.17], [0.307, 0.1]]) { const k = Math.round(d * RATE); for (let i = k; i < sung.length; i++) sung[i] += dry[i - k] * g * room; } }
  const g = (loudAt(mono, Math.round(from * RATE), Math.round(to * RATE)) / loudAt(sung, Math.round(from * RATE), Math.round(to * RATE))) * 10 ** (db / 20); for (let i = 0; i < mono.length; i++) mono[i] += sung[i] * g;
  let most = 0; for (const v of mono) most = Math.max(most, Math.abs(v)); for (let i = 0; i < mono.length; i++) mono[i] *= 0.9 / most; const file = path.join(dir, `${name}.wav`); fs.writeFileSync(file, wavOf(mono, RATE));
  return { file, seconds: mono.length / RATE, bars: Array.from({ length: Math.floor(mono.length / RATE / bar) + 1 }, (_, i) => from + (i - Math.floor(from / bar)) * bar).filter((x) => x >= 0), bar, phrases, words };
}
