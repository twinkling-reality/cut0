// When the words of a line are said: the recogniser gives it roughly, the first word with the silence before it, and the
// sound says it. Held against made speech of which every word is known (said-made.mjs), with the times this Mac's recogniser
// gave for it (fixtures/said-heard.json), so that no speech is made or heard here. Every line is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { linesBySound, wavSamples, wordsByLoudness, wordsBySound } from '../src/word-times.mjs';
import { cutsFound, cutsOf, layClip, loudnessOf, RATE } from './said-made.mjs';

const HEARD = JSON.parse(fs.readFileSync(new URL('./fixtures/said-heard.json', import.meta.url), 'utf8'));
// A word as long as it was said, as a noise that comes up and goes down as a voice does.
function voices() {
  let seed = 5; const r = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 1073741824 - 1; };
  return (lasts) => { let n = 0; return () => { const x = new Float32Array(Math.round(lasts[n++] * RATE)); for (let i = 0; i < x.length; i++) { const p = i / x.length; x[i] = r() * 0.5 * Math.sqrt(Math.sin(Math.PI * (0.04 + 0.92 * p))) * (0.75 + 0.25 * Math.cos(p * 2 * Math.PI * Math.max(1, Math.round(x.length / RATE / 0.2)))); } return x; }; };
}
const voice = voices();
const clips = HEARD.map(({ lasts }, i) => layClip(i, voice(lasts)));
const cuts = clips.map((c, i) => cutsOf(c, i));
const lengths = clips.map((c) => c.seconds);
const flat = HEARD.map((h) => h.heard.flat());
const score = (words) => { const { found, words: of, wrong, pauses } = cutsFound(words, cuts, lengths); return { found, of, wrong, pauses }; };

test('40 cuts through words and 40 in the pauses: by the sound nearly all are told apart, by the recogniser alone they are not', () => {
  const [alone, loud, sound] = [flat, flat.map((w, i) => wordsByLoudness(w, loudnessOf(clips[i].samples), { sure: true })), flat.map((w, i) => wordsBySound(w, clips[i].samples, { rate: RATE, sure: true }))].map(score);
  assert.deepEqual(alone, { found: 23, of: 40, wrong: 35, pauses: 40 });
  assert.ok(sound.found >= 34 && sound.wrong === 0, `by the sound: ${JSON.stringify(sound)}`);
  assert.ok(loud.found > alone.found && loud.wrong <= 1, `by the loudness kept: ${JSON.stringify(loud)}`);
});

test('the words stay as they are and in their order, and a line runs from its first to its last', () => {
  const lines = linesBySound(HEARD[0].heard.map((words) => ({ t: words[0][0], t_end: words.at(-1)[1], text: words.map((w) => w[2]).join(' '), words })), clips[0].samples, { rate: RATE, offset: 0 });
  assert.deepEqual(lines.map((l) => l.words.map((w) => w[2])), HEARD[0].heard.map((l) => l.map((w) => w[2])));
  for (const l of lines) {
    assert.deepEqual([l.t, l.t_end], [l.words[0][0], l.words.at(-1)[1]]);
    assert.ok(l.words.every(([a, b], i) => b > a && (!i || a >= l.words[i - 1][1])), JSON.stringify(l.words));
  }
  assert.deepEqual(lines[0].heard, [HEARD[0].heard[0][0][0], HEARD[0].heard[0].at(-1)[1]], 'where the recogniser had it is kept, for what is held back by it');
  // The same piece further on in its clip.
  const on = wordsBySound(HEARD[0].heard[0].map(([a, b, w]) => [a + 60, b + 60, w]), clips[0].samples, { rate: RATE, offset: 60 });
  assert.ok(on.every(([a], i) => Math.abs(a - 60 - lines[0].words[i][0]) < 0.011), JSON.stringify([on, lines[0].words]));
});

test('a word the recogniser gives no length takes nothing from the others: what was said stays, and when', () => {
  const heard = HEARD[0].heard.map((words) => ({ t: words[0][0], t_end: words.at(-1)[1], text: words.map((w) => w[2]).join(' '), words })); const o = { rate: RATE, offset: 0 }; const was = linesBySound(heard, clips[0].samples, o);
  const end = heard.at(-1).words.at(-1)[1]; const lines = linesBySound([...heard, { t: end + 3, t_end: end + 3, text: 'Ha.', words: [[end + 3, end + 3, 'Ha.']] }], clips[0].samples, o);
  assert.deepEqual(lines.slice(0, -1), was); assert.deepEqual(lines.at(-1).words.map((w) => w[2]), ['Ha.']); assert.equal(lines.at(-1).sure, false); assert.ok(lines.at(-1).t_end > lines.at(-1).t);
});

test('where the sound says nothing the times stay, but no word at the end of a line lasts longer than it can', () => {
  const words = [[0.2, 2.4, 'Run,'], [2.4, 3, 'Otis'], [3, 5.5, 'run']];
  const loud = Float32Array.from({ length: RATE * 6 }, (_, i) => Math.sin(i / 3) * 0.3);
  const mended = [[1.93, 2.4, 'Run,'], [2.4, 3, 'Otis'], [3, 3.47, 'run']];
  assert.deepEqual(wordsBySound(words, loud, { rate: RATE }), mended, 'one steady noise');
  assert.deepEqual(wordsByLoudness(words, null), mended, 'no loudness was kept');
  assert.deepEqual(wordsByLoudness(words, { t0: 0.4, step: 0.05, values: Array(120).fill(null) }), mended, 'it is held back');
  assert.deepEqual([wordsBySound([], loud, { rate: RATE }), wordsBySound(null, loud, { rate: RATE }), wordsBySound([[1, 1, 'x']], loud, { rate: RATE })], [[], [], [[1, 1.01, 'x']]]);
});

test('a WAV with more in its head than it needs is read', () => {
  const b = Buffer.alloc(12 + 24 + 8 + 4 + 8 + 4); b.write('RIFF', 0); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt32LE(16000, 24); b.write('LIST', 36); b.writeUInt32LE(4, 40); b.write('data', 48); b.writeUInt32LE(4, 52); b.writeInt16LE(16384, 56); b.writeInt16LE(-32768, 58);
  const { rate, samples } = wavSamples(b);
  assert.deepEqual([rate, [...samples]], [16000, [0.5, -1]]);
});
