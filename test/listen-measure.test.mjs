// Measurements of a clip's sound from its mix and stems, on synthetic signals whose answers are
// known: a 997 Hz sine of amplitude a has a loudness of 20 log10(a) - 3.01 LUFS (BS.1770).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RATE, createMeter, momentary, integrated, settledLevel, entries, measureClip } from '../src/listen-measure.mjs';

const sine = (seconds, amp, f = 997, from = 0) => {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * f * (i + from)) / RATE);
  return out;
};
const join = (...parts) => {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const metered = (x, chunk = x.length) => {
  const m = createMeter();
  for (let i = 0; i < x.length; i += chunk) m.push(x.subarray(i, i + chunk));
  return m.blocks;
};
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not within ${tol} of ${b}`);
const level = (amp) => 20 * Math.log10(amp) - 3.0103;

test('a 997 Hz sine measures 20 log10(a) - 3.01 LUFS, integrated and momentary', () => {
  const b = metered(sine(10, 0.1));
  near(integrated(b), level(0.1), 0.02, 'integrated');
  const m = momentary(b);
  assert.equal(m.length, 100 - 3);
  near(m.at(-1), level(0.1), 0.02, 'momentary');
});

test('the blocks are the same however the sound arrives in chunks', () => {
  const x = join(sine(3, 0.2), sine(2, 0.01, 440));
  const one = metered(x);
  for (const chunk of [1, 37, 4800, 12345]) {
    const many = metered(x, chunk);
    assert.equal(many.length, one.length);
    for (let i = 0; i < one.length; i++) near(many[i], one[i], 1e-12, `block ${i} with chunks of ${chunk}`);
  }
});

test('integrated loudness gates out silence and what sits 10 LU under the rest', () => {
  const b = metered(join(new Float32Array(5 * RATE), sine(5, 0.1), sine(5, 0.001)));
  // Windows across the two edges pull it down a little; ungated, it would sit near -26 LUFS.
  near(integrated(b), level(0.1), 0.3, 'integrated');
  assert.equal(integrated(metered(new Float32Array(RATE))), null);
});

test('settled level: the median of the music at or above its 95th percentile minus 10 dB; none for silence', () => {
  const m = [...Array(80).fill(-40), ...Array(20).fill(-20)];
  assert.equal(settledLevel(m), -20);
  assert.equal(settledLevel(Array(10).fill(-Infinity)), null);
  assert.equal(settledLevel(Array(10).fill(-80)), null);
});

test('a step of music at 10 s: entry at 10.1 s, rise 0.2 s, and its level under the voices', () => {
  const n = 30;
  const speech = sine(n, 0.1);
  const music = join(new Float32Array(10 * RATE), sine(n - 10, 0.025, 997, 10 * RATE));
  const sfx = sine(n, 0.05);
  const rest = speech.map((v, i) => v + sfx[i]);
  const mix = speech.map((v, i) => v + music[i] + sfx[i]);
  const r = measureClip({ mix: metered(mix), speech: metered(speech), music: metered(music), sfx: metered(sfx), rest: metered(rest) });
  assert.equal(r.seconds, 30);
  assert.equal(r.first_sound_s, 0);
  near(r.music.settled_lufs, level(0.025), 0.02, 'settled');
  assert.equal(r.music.entry_s, 10.1);
  assert.equal(r.music.rise_s, 0.2);
  assert.deepEqual(r.music.entries, [{ entry_s: 10.1, rise_s: 0.2, leaves_s: null }]);
  near(r.music.under_voices_db, 20 * Math.log10(0.1 / 0.025), 0.02, 'under voices');
  near(r.music.under_voices_and_effects_db, 20 * Math.log10(0.15 / 0.025), 0.02, 'under voices and effects');
  assert.equal(r.loudness.t0, 0.4);
  assert.equal(r.loudness.music.length, 297);
  assert.equal(r.loudness.music[0], -120);
  assert.equal(r.seconds_loudness.music.length, 30);
  assert.equal(r.seconds_loudness.music[9], -120);
  near(r.seconds_loudness.music[20], level(0.025), 0.02, 'a second of music');
});

test('a fade in over 4 s: entry and rise follow the fade', () => {
  const quiet = new Float32Array(10 * RATE);
  // -40 dB to 0 dB, linear in dB, from 10 s to 14 s, then held to 30 s.
  const fade = sine(20, 0.1, 997, 10 * RATE).map((v, i) => v * 10 ** (Math.min(0, -40 + (40 * i) / (4 * RATE)) / 20));
  const music = join(quiet, fade);
  const zero = new Float32Array(music.length);
  const r = measureClip({ mix: metered(music), speech: metered(zero), music: metered(music), sfx: metered(zero), rest: metered(zero) });
  // Within 20 dB from 12 s (the window ends 0.2 s later), within 2 dB from 13.8 s.
  near(r.music.entry_s, 12.2, 0.15, 'entry');
  near(r.music.rise_s, 1.8, 0.15, 'rise');
  assert.equal(r.first_sound_s, 10);
  assert.equal(r.music.under_voices_db, null);
});

test('first sound is the first 100 ms block of the mix above -70 LUFS', () => {
  const mix = join(new Float32Array(2.5 * RATE), sine(3, 0.1));
  const b = metered(mix);
  const r = measureClip({ mix: b, speech: b, music: metered(new Float32Array(mix.length)), sfx: b, rest: b });
  assert.equal(r.first_sound_s, 2.5);
  assert.deepEqual(r.music, { settled_lufs: null, entry_s: null, rise_s: null, under_voices_db: null, under_voices_and_effects_db: null, entries: [] });
});

test('every entry of the music: in, out for a while, and in again with a rise', () => {
  const S = -20;
  const m = [...Array(20).fill(-60), ...Array(30).fill(S), ...Array(15).fill(-60), ...Array(5).fill(-30), ...Array(30).fill(S), ...Array(5).fill(-45)];
  assert.deepEqual(entries(m, S), [{ entry: 20, full: 20, leaves: 50 }, { entry: 65, full: 70, leaves: null }]);
  // A dip shorter than 10 values is not a new entry; music that never settles has none.
  assert.deepEqual(entries([...Array(12).fill(S), ...Array(9).fill(-60), ...Array(12).fill(S)], S), [{ entry: 0, full: 0, leaves: null }]);
  assert.deepEqual(entries(m, null), []);
  // Within 20 dB but never within 2: an entry with no rise.
  assert.deepEqual(entries([...Array(10).fill(-60), ...Array(20).fill(-30), ...Array(10).fill(-20)].slice(0, 30), -20), [{ entry: 10, full: null, leaves: null }]);
});
