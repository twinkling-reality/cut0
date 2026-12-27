// A piece of a clip beside the shots of that clip: what is told, with which frames, and what is left alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { atItsEnds, endWords, shotAt, shotsOf } from '../src/clip-cuts.mjs';

const at = (rate) => (f) => Math.round((f / rate) * 1e6) / 1e6;
// A clip of 240 frames at 24 with a hard cut on frame 100 and a dissolve on frames 160 to 184.
const change = (kind, from, to, rate = 24, more = {}) => ({ kind, from, to, from_s: at(rate)(from), to_s: at(rate)(to), ...more });
const clip = (changes, { frames = 240, rate = 24, flashes = [] } = {}) => ({ frames, rate, first_s: 0, end_s: at(rate)(frames), changes, flashes });
const two = clip([change('cut', 100, 100), change('dissolve', 160, 184)]);
const piece = (a, b, rate = 24) => ({ in_s: at(rate)(a), out_s: at(rate)(b), film_s: (b - a) / rate, film_rate: rate });

test('the shots of a clip are what lies between its changes', () => {
  assert.deepEqual(shotsOf(two).map((s) => [s.from, s.to]), [[0, 100], [100, 160], [184, 240]]);
  assert.deepEqual(shotsOf(clip([])).map((s) => [s.from, s.to]), [[0, 240]]);
  assert.equal(shotAt(two, at(24)(100), at(24)(160))?.from, 100);
  assert.equal(shotAt(two, at(24)(99), at(24)(160)), null);
});

test('a piece that runs a few frames into the next shot is told with the frame to end it at', () => {
  const x = atItsEnds(two, piece(50, 103));
  assert.deepEqual(x.ends.map((e) => [e.edge, e.into, e.frames, e.from_frame, e.at_frame]), [['end', 'cut', 3, 50, 100]]);
  assert.deepEqual(x.use, { in_s: at(24)(50), out_s: at(24)(100) });
  assert.deepEqual(x.same_length, { in_s: at(24)(47), out_s: at(24)(100) });
  assert.equal(endWords(x), 'has 3 frames of the next shot of its clip at its end: end it at 4.167 s (frame 100), or play 1.958 to 4.167 s to keep its length');
});

test('a piece that begins a few frames too early is told with the frame to start it at', () => {
  const x = atItsEnds(two, piece(98, 140));
  assert.deepEqual(x.ends.map((e) => [e.edge, e.into, e.frames, e.at_frame]), [['start', 'cut', 2, 100]]);
  assert.deepEqual(x.same_length, { in_s: at(24)(100), out_s: at(24)(142) });
  assert.match(endWords(x), /^has 2 frames of the shot before of its clip at its start: start it at 4\.167 s \(frame 100\)/);
});

test('one frame too many is told, and none is not', () => {
  assert.equal(atItsEnds(two, piece(50, 101)).ends[0].frames, 1);
  assert.equal(atItsEnds(two, piece(50, 100)), null);
  assert.equal(atItsEnds(two, piece(100, 160)), null);
});

test('a piece with much on both sides of a cut is meant, and only counted', () => {
  const x = atItsEnds(two, piece(60, 140));
  assert.deepEqual(x, { ends: [], over: 1 });
  // Over the cut on purpose, and yet a stray end.
  const y = atItsEnds(clip([change('cut', 60, 60), change('cut', 120, 120)]), piece(20, 122));
  assert.equal(y.over, 1);
  assert.deepEqual(y.ends.map((e) => [e.edge, e.frames, e.at_frame]), [['end', 2, 120]]);
});

test('a short shot that is played whole after another is meant', () => {
  const quick = clip([change('cut', 60, 60), change('cut', 68, 68), change('cut', 76, 76)]);
  assert.equal(atItsEnds(quick, piece(20, 68)).ends.length, 0);
  assert.equal(atItsEnds(quick, piece(20, 76)).ends.length, 0);
  assert.deepEqual(atItsEnds(quick, piece(20, 70)).ends.map((e) => [e.frames, e.at_frame]), [[2, 68]]);
});

test('a piece that ends in a dissolve is told where the dissolve starts, and one over all of it is meant', () => {
  const x = atItsEnds(two, piece(120, 166));
  assert.deepEqual(x.ends.map((e) => [e.edge, e.into, e.frames, e.at_frame]), [['end', 'dissolve', 6, 160]]);
  assert.match(endWords(x), /^has 6 frames of a dissolve at its end: end it at 6\.667 s \(frame 160\)/);
  assert.match(endWords(atItsEnds(two, piece(100, 188))), /^has 28 frames of a dissolve and the next shot of its clip at its end: end it at 6\.667 s/, 'and past it, into the next shot');
  assert.equal(atItsEnds(two, piece(110, 230)).ends.length, 0);
});

test('black before and after a shot, and a flash at its edge, are told as what they are', () => {
  const dark = clip([change('fade', 0, 8, 24, { plain: [0, 8] }), change('fade', 220, 240, 24, { plain: [228, 240] })]);
  assert.match(endWords(atItsEnds(dark, piece(5, 60))), /^has 3 frames of a fade at its start: start it at 0\.333 s/);
  assert.match(endWords(atItsEnds(dark, piece(150, 226))), /^has 6 frames of a fade at its end: /);
  const lit = clip([], { flashes: [{ edge: 'start', from: 0, to: 2, from_s: 0, to_s: at(24)(2), light: 'bright' }] });
  assert.match(endWords(atItsEnds(lit, piece(0, 50))), /^has 2 frames of a flash at its start: start it at 0\.083 s \(frame 2\), or play 0\.083 to 2\.167 s/);
  assert.equal(atItsEnds(lit, piece(2, 50)), null);
});

test('frames are counted as the film shows them, at another rate and at another speed', () => {
  // A clip of 30 frames a second in a film of 24: 5 of the clip's frames are 4 of the film's.
  const thirty = clip([change('cut', 100, 100, 30)], { rate: 30 });
  const x = atItsEnds(thirty, { in_s: at(30)(50), out_s: at(30)(105), film_s: 55 / 30, film_rate: 24 });
  assert.equal(x.ends[0].frames, 4); assert.equal(x.use.out_s, at(30)(100));
  // At half speed each frame stands twice.
  assert.equal(atItsEnds(two, { in_s: at(24)(80), out_s: at(24)(103), film_s: 46 / 24, film_rate: 24 }).ends[0].frames, 6);
});

test('nothing is said of a clip that is not read, or is one shot', () => {
  assert.equal(atItsEnds(null, piece(0, 50)), null);
  assert.equal(atItsEnds(clip([]), piece(0, 50)), null);
});
