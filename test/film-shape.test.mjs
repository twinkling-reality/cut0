// The shape of a film (src/film-shape.mjs) read off made-up films whose shape is known by how they were made
// (film-shape-made.mjs), and how often it is right. These films are not the ones its numbers were set on.
import assert from 'node:assert/strict';
import test from 'node:test';
import { shapeOf, soundEnd } from '../src/film-shape.mjs';
import { madeUp, rate, KINDS } from './film-shape-made.mjs';

const FILMS = 20;
const rows = Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, rate(kind, FILMS, shapeOf, { first: 20001 })]));
const total = (k) => Object.values(rows).reduce((n, r) => n + r[k], 0);
const rightly = (what) => total(`${what}_right`) / Math.max(1, total(`${what}_right`) + total(`${what}_wrong`));

test('what it says of a film is so about nine times in ten or more often, whatever is said', () => {
  assert.ok(rightly('highest') >= 0.95, `highest ${rightly('highest')}`);
  for (const what of ['builds', 'rests', 'turns']) assert.ok(rightly(what) >= 0.88, `${what} ${rightly(what)}`);
});

test('a slow start and one build: where it builds and where it is at its highest are found', () => {
  const r = rows['a slow start and one build'];
  assert.ok(r.builds_right >= FILMS * 0.9, `${r.builds_right} of ${FILMS}`);
  assert.ok(r.highest_right >= FILMS * 0.8, `${r.highest_right} of ${FILMS}`);
});

test('a false peak is not taken for the highest place', () => {
  const r = rows['a false peak'];
  assert.equal(r.highest_wrong, 0);
  assert.ok(r.highest_right >= FILMS * 0.8, `${r.highest_right} of ${FILMS}`);
});

test('two places as high as each other: neither is said to be the highest, or one of the two is', () => {
  assert.equal(rows['two peaks as high as each other'].highest_wrong, 0);
});

test('a film with no shape has none said of it', () => {
  for (const what of ['highest', 'builds', 'rests', 'turns']) assert.equal(rows.flat[`${what}_wrong`], 0, what);
  const flat = shapeOf(madeUp('flat', 20001));
  assert.match(flat.why, /^No place in the film|^Only how/);
  assert.ok(flat.line.length > 100, 'it is still drawn');
  assert.ok(Math.max(...flat.line) - Math.min(...flat.line) < 0.75, 'and comes out level');
});

test('a song that swells over pictures that stay as they are makes no shape by itself', () => {
  const r = rows['only the song swells'];
  assert.ok(r.highest_wrong + r.builds_wrong + r.rests_wrong + r.turns_wrong <= 1, JSON.stringify(r));
});

test('each thing it says carries what it rests on, and at least two of the three agree', () => {
  const s = shapeOf(madeUp('a slow start and one build', 20002));
  assert.ok(s.highest.by.length >= 2);
  assert.ok(s.highest.numbers.shot_s < s.measured.cuts.mid_shot_s);
  assert.ok(s.highest.numbers.over_mid_db > 0);
  assert.ok(s.builds[0].from.shot_s > s.builds[0].to.shot_s);
  assert.deepEqual(shapeOf(madeUp('a slow start and one build', 20002)), s, 'the same film reads the same twice');
});

test('too short a film is not asked for a shape', () => {
  const s = shapeOf({ duration_s: 20, shots: [{ in_s: 0, out_s: 20, moves: 1 }] });
  assert.equal(s.highest, null);
  assert.match(s.why, /40 seconds and 12 shots/);
});

test('with no sound and no movement known nothing is said from the cuts alone', () => {
  const f = madeUp('a slow start and one build', 20003);
  const s = shapeOf({ ...f, loud: null, shots: f.shots.map(({ moves, ...x }) => x) });
  assert.equal(s.highest, null);
  assert.deepEqual(s.builds, []);
  assert.match(s.why, /^Only how fast it is cut/);
});

test('a film whose sound stops at the end says so, and one whose sound goes out does not', () => {
  const step = 0.1;
  const heard = (tail) => ({ t0: 0, step, values: Array.from({ length: 600 }, (_, i) => tail(60 - (i + 1) * step) ?? -20) });
  assert.deepEqual(soundEnd(heard(() => null), 60), { at_s: 60, db: -20, fell_db: 0 });
  assert.deepEqual(soundEnd(heard((left) => (left < 2 ? -26 : null)), 60), { at_s: 60, db: -26, fell_db: 6 });
  // A fade of a second, a last chord that dies away, and a quiet end that has been quiet for long.
  assert.equal(soundEnd(heard((left) => (left < 1 ? -20 - 40 * (1 - left) : null)), 60), null);
  assert.equal(soundEnd(heard((left) => (left < 2 ? -20 - 6 * (2 - left) : null)), 60), null);
  assert.equal(soundEnd(heard((left) => (left < 8 ? -55 : null)), 60), null);
  assert.equal(soundEnd(null, 60), null);
  assert.equal(soundEnd({ t0: 0, step, values: Array.from({ length: 300 }, () => -20) }, 60), null, 'an end that was not heard');
});
