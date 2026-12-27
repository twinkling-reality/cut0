// When each word of a line is said, by the sound itself. The recogniser of this Mac knows the words, and when they are said
// only roughly: the first word of a line takes in the silence before it, often a second of it, the last one what comes
// after, and between words it is a tenth or two off. Held against a cut, that makes of a cut in a pause one inside a
// word, and of many a cut inside a word none.
//
//   wordsBySound(words, samples, { rate, offset, sure })
//                                                    the words with the times the sound gives them: [from_s, to_s, word];
//                                                    with sure, each ends with whether it is the sound that gives them
//   wordsByLoudness(words, loudness, { sure })       the same from the loudness kept of a clip (loudness.momentary), for
//                                                    lines that were written down before cut0 listened for this
//   wordsByEar(words, samples, { rate, offset })     words that a second recogniser gave their times (word-pairs.mjs), which
//                                                    is off by a few hundredths: where a pause is near by, they end and begin at it
//   voiceStretches(alone, { rate, offset, sound })   where a voice sounds at all, [[from_s, to_s, over_db]], whether or not its words
//                                                    were understood: told from the voice alone (AUSoundIsolation). over_db is how
//                                                    far it stands over the rest of the sound, where that is given
//   isNear(stretch)                                  whether that is somebody, and not the murmur of a crowd
//   withVoice(words, stretches)                      where not to cut: the words, each for as long as the voice goes on around it, and
//                                                    the stretches in which no word was understood
//   endsByVoice({ in_s, out_s, before_s, after_s }, stretches)
//                                                    some words that are to be heard whole, with their first and last sound
//
// A pause in wind, traffic or a hall is not quiet: there the edges are told from the voice alone, where this Mac has given it
// (alone), and from the sound itself where the voice stands well over the rest, which has the soft ends of a word too.
//
// Where a voice cannot be told from what is around it (wind, water, music), the times stay as the recogniser has them,
// but that the first and the last word of a line last no longer than such a word can.
import { overOf } from './voice-clear.mjs';

const STEP_S = 0.01;
// What is no louder than the rest of the clip is no voice. A pause is that for as
// long as PAUSE_S: the t in "water" is silent for a moment too. A click is no word.
const OVER_NOISE_DB = 4; const PAUSE_S = 0.03; const CLICK_S = 0.04; const LEAST_WORD_S = 0.06;
// How loud it is around the words is what the quieter part of their stretch is, a little before and after with it. A voice is
// what stands well over that, and begins and ends softer: what is still over the quiet goes with it, for so long.
const AROUND_S = 0.5; const LEAST_DB = 8; const BY_SOUND = { under: 30, quiet: 0.3, part: 0.6, soft: 0.1 };
// Two words part this near to where the recogniser parts them; at a long pause it may be as much farther as the pause is long.
const NEAR_S = 0.24; const LONG_S = 0.5; const NO_PAUSE_S = 0.12;
// Lines with this much between two of their words are looked at apart: one may be of somebody farther away.
const APART_S = 1.5;
const r3 = (x) => Math.round(x * 1000) / 1000;
const share = (list, p) => { const s = Float64Array.from(list).filter(Number.isFinite).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : NaN; };
const dB = (e) => 10 * Math.log10(Math.max(e, 1e-10));

// A word at the end of a line is said in this at the most: the rest of what the recogniser gives it is silence.
const longest = (word) => 0.2 + 0.09 * Math.max(1, String(word ?? '').replace(/[^\p{L}\p{N}]/gu, '').length);
const LINE_GAP_S = 0.03;
// heard(i, end): whether the sound itself said where word i begins (0) or ends (1). Such a word may be drawn out, for so
// many times as long: more of it is somebody else, or the wind.
const DRAWN_OUT = 1.6;
function kept(words, heard = () => false) {
  return words.map(([a, b, ...rest], i) => {
    const most = longest(rest[0]) * (heard(i, 0) && heard(i, 1) ? DRAWN_OUT : 1); const begins = (!i || a - words[i - 1][1] > LINE_GAP_S); const ends = (i + 1 === words.length || words[i + 1][0] - b > LINE_GAP_S);
    return [begins ? r3(Math.max(a, b - most)) : a, ends && !begins ? r3(Math.min(b, a + most)) : b, ...rest];
  });
}

// Words in their order, held against how loud it is (env, in dB, one value for each step from t0 on). Null where that does
// not tell a voice from what is around it.
function parted(words, env, { step, t0, noise, how }) {
  const n = env.length; const at = (t) => Math.max(0, Math.min(n, Math.round((t - t0) / step))); const time = (k) => r3(t0 + k * step); const long = (s) => s / step;
  const [first, last] = [at(words[0][0]), at(words.at(-1)[1])]; if (last - first < 3) return null;
  const loud = share(env.subarray(first, last), 0.85); const around = Math.max(noise, share(env.subarray(Math.max(0, first - long(AROUND_S)), last + long(AROUND_S)), how.quiet)); if (!(loud - around >= LEAST_DB)) return null;
  const level = Math.max(around + OVER_NOISE_DB, loud - how.under, around + how.part * (loud - around)); const voice = Uint8Array.from(env, (v) => (v > level ? 1 : 0)); if (env.subarray(first, last).some(Number.isNaN)) return null;
  // A word begins and ends softer than it is: what is still over the quiet goes with it, so far.
  const soft = Math.max(around + OVER_NOISE_DB, loud - how.under); const strict = [...voice.keys()].filter((k) => k >= first && k < last && voice[k] && (!voice[k - 1] || !voice[k + 1])); const far = Math.round(long(how.soft));
  for (const k of strict) for (const d of [-1, 1]) for (let j = k + d; Math.abs(j - k) <= far && j >= first && j < last && !voice[j] && env[j] > soft; j += d) voice[j] = 2;
  for (let k = first; k < last; k++) if (voice[k]) voice[k] = 1;
  const clear = (s, on) => { for (let k = first; k < last;) { let j = k; while (j < last && voice[j] === voice[k]) j++; if (voice[k] === on && j - k < long(s) - 1e-6 && (on || (k > first && j < last))) voice.fill(1 - on, k, j); k = j; } };
  clear(PAUSE_S, 0); clear(CLICK_S, 1);
  // Where it is said, from its first sound to its last.
  let [from, to] = [first, last]; while (from < last && !voice[from]) from++; while (to > from && !voice[to - 1]) to--;
  if (to - from < long(LEAST_WORD_S)) return null;
  const pauses = []; for (let k = from; k < to;) { if (voice[k]) { k++; continue; } let e = k; while (e < to && !voice[e]) e++; pauses.push([k, e]); k = e; }
  // One word ends and the next begins at a pause, the longer the farther from where the recogniser parts them, or at the
  // quietest moment near by. Of all the ways to part the line, in the order of its words, the one that is nearest.
  let ways = [{ cost: 0, end: from, by: null, edge: null }];
  for (let i = 0; i + 1 < words.length; i++) {
    const mid = (words[i][1] + words[i + 1][0]) / 2; const k0 = (mid - t0) / step; const may = [];
    for (const [s, e] of pauses) { const far = Math.max(0, s - k0, k0 - e) * step; const lasts = Math.min((e - s) * step, LONG_S); if (far <= NEAR_S + lasts) may.push([s, e, far - lasts]); }
    let [q, low] = [null, Infinity]; for (let k = Math.max(from + 1, Math.round(k0 - long(NEAR_S))); k < Math.min(to, k0 + long(NEAR_S)); k++) { const v = env[k] - loud + Math.abs(k - k0) * step * 40; if (v < low) { low = v; q = k; } }
    if (q !== null) may.push([q, q, NO_PAUSE_S + Math.abs(q - k0) * step]);
    may.push([Math.round(k0), Math.round(k0), 2 * NO_PAUSE_S + NEAR_S]);
    const next = [];
    for (const [s, e, cost] of may) { let by = null; for (const w of ways) if (s - w.end >= long(LEAST_WORD_S) - 1e-6 && (!by || w.cost < by.cost)) by = w; if (by) next.push({ cost: by.cost + cost, end: e, by, edge: [s, e] }); }
    if (!next.length) return null;
    ways = next;
  }
  let way = null; for (const w of ways) if (to - w.end >= long(LEAST_WORD_S) - 1e-6 && (!way || w.cost < way.cost)) way = w;
  if (!way) return null;
  const edges = []; for (let w = way; w.edge; w = w.by) edges.unshift(w.edge);
  return words.map(([, , ...rest], i) => [time(i ? edges[i - 1][1] : from), time(i + 1 < words.length ? edges[i][0] : to), ...rest, true]);
}
// Each word as it came, with its times mended, and at its end whether it is the sound that gives them.
function timed(given, env, of) {
  if (!given?.length) return [];
  // The recogniser gives a word it is not sure of no length at all: it gets the least one, and the others are timed as ever.
  const words = given.map(([a, b, ...rest]) => [a, b > a ? b : r3(a + STEP_S), ...rest]);
  const rough = (list) => kept(list).map((w) => [...w, false]);
  if (!env.length) return rough(words);
  const noise = share(env, 0.05); const out = []; let from = 0;
  for (let i = 1; i <= words.length; i++) if (i === words.length || words[i][0] - words[i - 1][1] > APART_S) { const mine = words.slice(from, i); const got = parted(mine, env, { ...of, noise }); out.push(...(got ?? rough(mine))); from = i; }
  return out;
}
const mended = (sure, ...of) => (sure ? timed(...of) : timed(...of).map((w) => (w.at(-1) === true || w.at(-1) === false ? w.slice(0, -1) : w)));

export function wordsBySound(words, samples, { rate, offset = 0, sure = false } = {}) {
  return mended(sure, words, loudnessAlong(samples, rate), { step: STEP_S, t0: offset, how: BY_SOUND });
}

// How loud a piece of sound is, every hundredth of a second, in dB.
function loudnessAlong(samples, rate) {
  const hop = Math.round(rate * STEP_S); const n = Math.floor((samples?.length ?? 0) / hop); const e = new Float64Array(n);
  for (let k = 0; k < n; k++) { let s = 0; for (let j = k * hop; j < (k + 1) * hop; j++) s += samples[j] * samples[j]; e[k] = s / hop; }
  return Float64Array.from(e, (v, k) => dB((v + (e[k + 1] ?? v) + (e[k - 1] ?? v)) / 3));
}

// What the second recogniser gives is right to a few hundredths, the edges of a pause among them: a pause of the sound is taken
// for one of the words when it is this near to where they part. A silence is what is not far over the quiet around the two words.
const EAR = { near: 0.12, most: 0.5, pause: 0.03, over: 5, part: 0.35, least: 0.02, around: 1, word: 0.04 };
// So far over the rest a voice needs no taking out.
const CLEAR_DB = 35;
export function wordsByEar(words, samples, { rate, offset = 0, env: sound = loudnessAlong(samples, rate), own = null } = {}) {
  let env = sound; const n = Math.min(sound.length, own?.length ?? Infinity); const at = (t) => Math.max(0, Math.min(n, Math.round((t - offset) / STEP_S))); const time = (k) => r3(offset + k * STEP_S);
  const out = (words ?? []).map(([a, b, ...rest]) => [a, b, ...rest]); const heard = new Set();
  // Over what a voice is, around some words: null where it does not stand out.
  const quietAt = (from, to) => share(env.subarray(at(from - EAR.around), at(to + EAR.around)), 0.1); const loudAt = (from, to) => share(env.subarray(at(from), at(to)), 0.8);
  const levelAt = (from, to) => { env = sound; if (own && !(loudAt(from, to) - quietAt(from, to) >= CLEAR_DB)) env = own; const [quiet, loud] = [quietAt(from, to), loudAt(from, to)]; return loud - quiet >= LEAST_DB ? Math.max(quiet + EAR.over, quiet + EAR.part * (loud - quiet), loud - BY_SOUND.under) : null; };
  const pauses = (from, to, level) => { const list = []; for (let k = at(from); k < at(to);) { if (env[k] > level) { k++; continue; } let [i, j] = [k, k]; while (i > 0 && env[i - 1] <= level) i--; while (j < n && env[j] <= level) j++; if ((j - i) * STEP_S >= EAR.pause - 1e-6) list.push([time(i), time(j)]); k = j + 1; } return list; };
  for (let i = 0; i <= out.length; i++) {
    const [a, b] = [words[i - 1], words[i]]; if (!a && !b) break;
    const level = levelAt((a ?? b)[0], (b ?? a)[1]); if (level === null) continue;
    const [x, y] = [a ? a[1] : b[0] - EAR.most, b ? b[0] : a[1] + EAR.most]; const list = pauses(x - EAR.near, y + EAR.near, level); if (!list.length) continue;
    // Before the first word, and after the last, is whatever pause is next to it.
    if (!a) { const [, e] = list.at(-1); if (e < b[1] - EAR.word) { out[0][0] = e; heard.add('0 0'); } continue; }
    if (!b) { const [s] = list[0]; if (s > a[0] + EAR.word) { out[i - 1][1] = s; heard.add(`${i - 1} 1`); } continue; }
    let [best, most] = [null, EAR.least]; for (const [s, e] of list) { const v = Math.min(EAR.most, e - s) - Math.max(0, s - y, x - e); if (v > most) [best, most] = [[s, e], v]; }
    if (best && best[0] > out[i - 1][0] + EAR.word && best[1] < b[1] - EAR.word) { out[i - 1][1] = best[0]; out[i][0] = best[1]; heard.add(`${i - 1} 1`).add(`${i} 0`); }
  }
  for (let i = 1; i < out.length; i++) if (out[i][0] < out[i - 1][1]) out[i][0] = out[i - 1][1] = r3((out[i][0] + out[i - 1][1]) / 2);
  return kept(out, (i, end) => heard.has(`${i} ${end}`));
}

// Where the voice alone is no more than so far under what is loud in it near by, somebody speaks, laughs or sings. A gap shorter
// than GAP_S is a closed mouth inside a word, what is shorter than CLICK_S no voice.
const VOICE = { under: 24, floor: -60, near: 6, loud: 0.95 }; const GAP_S = 0.05;
// In a crowd somebody always sounds. Where eight or more talked at once and nobody was near, the voice was 3 dB or more under the rest in
// nine of ten places. Of the words that nobody wrote down in a talk that is so for one of twenty, and three metres away for one of three.
const MURMUR_DB = -3;
export const isNear = ([, , over]) => !(over < MURMUR_DB);
export function voiceStretches(alone, { rate, offset = 0, sound = null }) {
  const env = loudnessAlong(alone, rate); const each = Math.round(1 / STEP_S); const far = VOICE.near * each; const out = [];
  for (let a = 0; a < env.length; a += each) {
    const level = Math.max(VOICE.floor, share(env.subarray(Math.max(0, a - far), a + each + far), VOICE.loud) - VOICE.under);
    for (let k = a; k < Math.min(env.length, a + each); k++) { if (!(env[k] > level)) continue; const last = out.at(-1); if (last && (k - last[1]) * STEP_S < GAP_S - 1e-6) last[1] = k + 1; else out.push([k, k + 1]); }
  }
  const over = ([a, b]) => { const is = sound && overOf(sound, alone, { rate, from: a * STEP_S, to: b * STEP_S }); return Number.isFinite(is) ? [is] : []; };
  return out.filter(([a, b]) => (b - a) * STEP_S >= CLICK_S - 1e-6).map((x) => [r3(offset + x[0] * STEP_S), r3(offset + x[1] * STEP_S), ...over(x)]);
}

export function withVoice(words, stretches) {
  const out = words.map((w) => [...w]); const more = [];
  for (const [a, b] of stretches.filter(isNear)) { const mine = out.filter((w) => w[0] < b && w[1] > a); if (!mine.length) { more.push([a, b]); continue; } const last = mine.reduce((x, w) => (w[1] > x[1] ? w : x)); mine[0][0] = Math.min(mine[0][0], a); last[1] = Math.max(last[1], b); }
  return [...out, ...more].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
}

// Some words that are to be heard whole, from in_s to out_s, with the end of the word before them and the start of the one after
// (null where none is known): the same with their first and last sound as the voice has them (voiceStretches), and with how far
// to both sides nobody speaks. What of a voice lies beside them and was no word is theirs where it is over within ENDS_S, a
// closed mouth in between or not ("O-kay"), and else somebody's of whom nothing was understood: nothing of that goes with them.
// The murmur of a crowd (isNear) is nobody's: it may sound beside them.
const ENDS_S = 0.3; const SHUT_S = 0.12;
export function endsByVoice({ in_s, out_s, before_s = null, after_s = null, ...rest }, voice) {
  if (!voice?.length) return { in_s, out_s, before_s, after_s, ...rest };
  // One end, looked at as if it were the last: where it lies, and where the next voice begins. Every number is turned round for the first.
  const end = (at, next, list) => {
    let [to, free] = [at, next]; for (const [a, b, ...over] of list) {
      if (b <= to) continue; if (a >= next - 0.01) break;
      const near = isNear([a, b, ...over]); if (a > to + SHUT_S) { if (!near) continue; free = Math.min(free, a); break; }
      if (b <= at + ENDS_S && b <= next + 0.01) { to = Math.min(b, next); continue; } if (!near) continue;
      // It runs on into the next word that is known: where in between the one ends is not known.
      if (!(b > next && next - at <= ENDS_S)) free = Math.min(free, Math.max(a, to)); break;
    } return [to, Math.max(free, to)];
  };
  const [to, after] = end(out_s, after_s ?? Infinity, voice); const [from, before] = end(-in_s, before_s === null ? Infinity : -before_s, voice.map(([a, b, ...over]) => [-b, -a, ...over]).reverse()).map((t) => -t);
  return { in_s: from, out_s: to, before_s: Number.isFinite(before) ? before : null, after_s: Number.isFinite(after) ? after : null, ...rest };
}

// Each value kept is how loud the 0.4 s before it are, one every 0.05 s: what came in is the difference of two that follow
// one another and of what went out. How the first 0.4 s share theirs is not known, but each of these eight rows has the
// quiet of the clip in it somewhere, which tells it. What is rounded adds up, so less far under the line is told than
// from the sound itself. A stretch that is held back has no values, and what is on either side of it is taken apart.
const WINDOW_S = 0.4; const BY_LOUDNESS = { under: 11, quiet: 0.2, part: 0.5, soft: 0 };
export function wordsByLoudness(words, loudness, { sure = false } = {}) {
  const { t0, step, values } = loudness ?? {}; const w = Math.round(WINDOW_S / step);
  if (!(step > 0) || !(w > 1) || !Array.isArray(values)) return mended(sure, words, [], {});
  const env = new Float64Array(values.length + w - 1).fill(NaN);
  for (let a = 0; a < values.length;) {
    if (!Number.isFinite(values[a])) { a++; continue; }
    let b = a; while (b < values.length && Number.isFinite(values[b])) b++;
    if (b - a >= 2 * w) {
      const E = values.slice(a, b).map((v) => 10 ** (v / 10)); const e = new Float64Array(E.length + w - 1).fill(E[0]); const least = new Float64Array(w).fill(Infinity);
      for (let k = 1; k < E.length; k++) e[k + w - 1] = w * (E[k] - E[k - 1]) + e[k - 1];
      e.forEach((v, k) => { least[k % w] = Math.min(least[k % w], v); }); const floor = Math.max(1e-7, least.reduce((x, y) => x + y, 0) / w);
      e.forEach((v, k) => { env[a + k] = dB(Math.max(floor, v - least[k % w] + floor)); });
    }
    a = b;
  }
  return mended(sure, words, env, { step, t0: t0 - WINDOW_S, how: BY_LOUDNESS });
}

// What the recogniser wrote down of one piece of sound (native/cut0-extract.swift speech), with its times by the sound:
// each line runs from its first word to its last, heard is where the recogniser had it, and sure whether the sound gave the
// times of all its words. samples and rate: of the piece, which starts at offset in its clip. paired: for each line its words
// as the second recogniser gave them their times (word-pairs.mjs), or null where it did not hear that line: then the sound
// alone gives them. rough: the words of a line, by number, that neither of the two gives a time. alone: the voice alone of the
// same piece, or null.
export function linesBySound(segments, samples, { rate, offset, paired = null, alone = null }) {
  const own = alone ? loudnessAlong(alone, rate) : null; const lines = segments ?? []; const mine = lines.map((s, i) => (paired?.[i]?.length === s.words?.length ? paired[i] : null)); const env = mine.some(Boolean) ? loudnessAlong(samples, rate) : null;
  const words = wordsBySound(lines.flatMap((s, i) => (mine[i] ? [] : s.words ?? [])), alone ?? samples, { rate, offset, sure: true }); let i = 0;
  return lines.map((s, k) => {
    if (!s.words?.length) return s;
    const timed = mine[k] ? wordsByEar(mine[k], samples, { rate, offset, env, own }) : words.slice(i, i += s.words.length); const rough = timed.flatMap((w, n) => (w.at(-1) ? [] : [n]));
    return { ...s, words: timed.map((w, n) => [w[0], w[1], ...s.words[n].slice(2)]), sure: !rough.length, ...(rough.length && mine[k] ? { rough } : {}), t: timed[0][0], t_end: timed.at(-1)[1], heard: [s.t, s.t_end] };
  });
}
// Samples as such a WAV.
export function wavOf(samples, rate) {
  const n = samples.length * 2; const b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return b;
}
// The samples of a WAV of one channel and 16 bits, as ffmpeg writes it.
export function wavSamples(b) {
  let at = 12; let rate = 0;
  while (at + 8 <= b.length) {
    const [name, size] = [b.toString('latin1', at, at + 4), b.readUInt32LE(at + 4)];
    if (name === 'fmt ') rate = b.readUInt32LE(at + 12);
    if (name === 'data') { const n = Math.floor(Math.min(size, b.length - at - 8) / 2); const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = b.readInt16LE(at + 8 + i * 2) / 32768; return { rate, samples: x }; }
    at += 8 + size + (size % 2);
  }
  return { rate, samples: new Float32Array(0) };
}
