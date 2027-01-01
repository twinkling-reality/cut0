// Whether something real counts a song in: where sounds begin in a made sound, and which of them lie on the beat of a song that has not begun.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RATE, beforeIt, beginsIn, beginsOf, countedIn } from '../src/counted-in.mjs';
import { ffmpeg } from '../src/media.mjs';

// The same noise each time.
const noise = (seed = 7) => { let s = seed; return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 2 ** 31 - 1; }; };
// So many seconds of a sea at -46 dB, with a click (high), a step (low) or a word (in the middle) at the seconds named.
function made(seconds, at, { sea = 0.005 } = {}) {
  const r = noise(); const x = Float32Array.from({ length: Math.round(seconds * RATE) }, () => r() * sea);
  for (const [t, what, loud = 0.3] of at) {
    const from = Math.round(t * RATE); const long = Math.round({ click: 0.012, step: 0.09, word: 0.15 }[what] * RATE); const q = noise(Math.round(t * 1000) + 3); let was = 0;
    for (let i = 0; i < long && from + i < x.length; i++) { const down = Math.exp((-4 * i) / long); const v = q(); x[from + i] += loud * down * (what === 'click' ? (v - was) / 2 : what === 'step' ? Math.sin((2 * Math.PI * 110 * i) / RATE) : Math.sin((2 * Math.PI * 700 * i) / RATE) + 0.6 * Math.sin((2 * Math.PI * 1500 * i) / RATE)); was = v; }
  }
  return x;
}
const near = (found, want) => { assert.equal(found.length, want.length, `found ${found.map((t) => t.toFixed(3)).join(' ')}`); want.forEach((t, i) => assert.ok(Math.abs(found[i] - t) <= 0.02, `${found[i]} is not ${t}`)); };

test('where sounds begin: a click, a step and a word each in their own part of the sound, over a sea that only goes on, and nothing that is too soft to hear', () => {
  near(beginsIn(made(4, [[0.8, 'click'], [1.5, 'step'], [2.2, 'word'], [3.1, 'click', 0.1]])), [0.8, 1.5, 2.2, 3.1]);
  assert.deepEqual(beginsIn(made(3, [])), []); assert.deepEqual(beginsIn(made(3, [[1, 'click', 0.0008]], { sea: 0 })), []); assert.deepEqual(beginsIn(new Float32Array(0)), []);
});

test('four clicks on the beats before the first note are found to lie there, and the same clicks a little off are not', () => {
  const beats = Array.from({ length: 30 }, (_, i) => 10 + i * 0.44); const back = [6, 5, 4, 2].map((k) => 10 - k * 0.44);
  const on = countedIn({ beats, left_s: 3, first_s: 10, begins: [7.1, ...back] }); assert.deepEqual([on.beat_s, on.of, on.on.map((o) => o.beats), on.on.every((o) => o.off_s <= 0.01), on.chance], [0.44, 5, [6, 5, 4, 2], true, 0.7]);
  assert.deepEqual(countedIn({ beats, left_s: 3, first_s: 10, begins: back.map((t) => t + 0.12) }).on, []);
  // A list says to the picture where a song lies, so its beat is taken from what the film plays: here all of it is 0.03 s later than the list says.
  const late = countedIn({ beats, left_s: 3, first_s: 10, begins: [...back, ...beats.slice(0, 8)].map((t) => t + 0.03) }); assert.deepEqual([late.on.map((o) => o.beats), late.on.every((o) => o.off_s === 0)], [[6, 5, 4, 2], true]);
  // Only from where the song before is over, and nothing of its own first note.
  assert.deepEqual(countedIn({ beats, left_s: 8.5, first_s: 10, begins: [...back, 9.99] }).on.map((o) => o.beats), [2]);
});

test('nothing is told where the beat is not known, is not even, or no beat of it fits before the song', () => {
  const beats = Array.from({ length: 30 }, (_, i) => 10 + i * 0.5); const ask = (more) => countedIn({ beats, left_s: 3, first_s: 10, begins: [9], ...more });
  assert.deepEqual(ask({ beats: beats.slice(0, 5) }), { not: 'the beat of the song is not known' }); assert.deepEqual(ask({ beats: beats.map((b, i) => b + (i % 3) * 0.12) }), { not: 'the beat of the song is not even enough to be run backwards' });
  assert.deepEqual(ask({ left_s: 9.7 }), { not: 'less than a beat of it lies between the two songs' }); assert.deepEqual(ask({ begins: null }), { not: 'the film was not listened to there' });
  assert.deepEqual(beforeIt({ beats, left_s: 3, first_s: 10 }), { from_s: 5.97, to_s: 14 }); assert.ok(beforeIt({ beats, left_s: 9.9, first_s: 10 }).not);
});

test('the seconds of a film are heard by themselves and told in the time of the film', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-counted-'));
  try {
    const raw = path.join(dir, 'sea.f32'); const film = path.join(dir, 'sea.m4a'); fs.writeFileSync(raw, Buffer.from(made(12, [[2, 'click'], [7.4, 'click'], [8.2, 'step'], [11, 'click']]).buffer));
    await ffmpeg(['-nostdin', '-loglevel', 'error', '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', raw, '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', film]); const [one] = await beginsOf(film, [{ first_s: 9, from_s: 6, to_s: 10 }]);
    assert.deepEqual([one.first_s, one.from_s, one.to_s], [9, 6, 10]); near(one.at, [7.4, 8.2]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
