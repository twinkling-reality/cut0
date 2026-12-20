// What stands in the place of a moment in the next film (src/instead.mjs), on made-up shots: told by the shots
// around it, and not told where they do not say it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insteadOf } from '../src/instead.mjs';
import { lastGone } from '../src/marks.mjs';

// 'sea 2-5' is the clip sea from second 2 to 5; a name alone is something cut0 does not have the clip of.
const shot = (x) => { const [, clip, a, b] = /^(\S+)(?: ([\d.]+)-([\d.]+))?$/.exec(x); return a ? { clip, media: clip, in: Number(a), out: Number(b) } : { clip: null, media: clip }; };
const cut = (...of) => of.map(shot);
const said = (s) => (s ? `${s.clip} ${s.from_s}-${s.to_s}` : null);
const M = { clip: 'car', from_s: 10, to_s: 13 };
const tell = (before, now, m = M, more = {}) => {
  const r = insteadOf(before, now, m, { enough: 0.5, ...more });
  return { left: r.left.map(said), right: r.right?.map(said) ?? null, ...(r.join ? { join: [said(r.join.before), said(r.join.after)] } : {}), ...(r.untold ? { untold: r.untold } : {}) };
};
const WAS = cut('sea 0-4', 'boat 2-5', 'car 10-13', 'town 1-4', 'sea 20-23');

test('one shot put in its place, and two', () => {
  assert.deepEqual(tell(WAS, cut('sea 0-4', 'boat 2-5', 'hill 7-9', 'town 1-4', 'sea 20-23')), { left: ['car 10-13'], right: ['hill 7-9'] });
  assert.deepEqual(tell(WAS, cut('sea 0-4', 'boat 2-5', 'hill 7-9', 'road 0-2', 'town 1-4', 'sea 20-23')), { left: ['car 10-13'], right: ['hill 7-9', 'road 0-2'] });
  // A neighbour cut a little shorter is still that shot.
  assert.deepEqual(tell(WAS, cut('sea 0-4', 'boat 2-4', 'hill 7-9', 'town 1.5-4', 'sea 20-23')).right, ['hill 7-9']);
});

test('only taken out: the end of the shot before it and the start of the one after it', () => {
  assert.deepEqual(tell(WAS, cut('sea 0-4', 'boat 2-5', 'town 1-4', 'sea 20-23')), { left: ['car 10-13'], right: [], join: ['boat 3.5-5', 'town 1-2.5'] });
  assert.deepEqual(tell(cut('sea 0-4', 'boat 2-5', 'car 10-13'), cut('sea 0-4', 'boat 2-5')).join, ['boat 3.5-5', null], 'the part ends there now');
});

test('a shot that was only cut shorter: the moment alone, and what is left of the shot is its neighbour', () => {
  const was = cut('sea 0-4', 'car 5-13', 'town 1-4');
  assert.deepEqual(tell(was, cut('sea 0-4', 'car 5-9', 'town 1-4')), { left: ['car 10-13'], right: [], join: ['car 7.5-9', 'town 1-2.5'] });
  assert.deepEqual(tell(was, cut('sea 0-4', 'car 5-9', 'hill 7-9', 'town 1-4')), { left: ['car 10-13'], right: ['hill 7-9'] });
  // Cut in two around the moment: the second half is no other shot in its place.
  assert.deepEqual(tell(cut('sea 0-4', 'car 5-20', 'town 1-4'), cut('sea 0-4', 'car 5-9.5', 'car 13.5-20', 'town 1-4')), { left: ['car 10-13'], right: [], join: ['car 8-9.5', 'car 13.5-15'] });
});

test('two that went together, side by side, have one thing in their place; next to other shots that went it is not told', () => {
  const was = cut('sea 0-4', 'car 10-13', 'rain 3-6', 'town 1-4', 'sea 20-23');
  const now = cut('sea 0-4', 'hill 7-9', 'town 1-4', 'sea 20-23');
  assert.deepEqual(tell(was, now, M, { others: [{ clip: 'rain', from_s: 4, to_s: 5 }] }), { left: ['car 10-13'], right: ['hill 7-9'] });
  assert.deepEqual(tell(cut('sea 0-4', 'car 10-13', 'rain 0-9', 'town 1-4', 'sea 20-23'), now), { left: ['car 10-13'], right: null, untold: 'crowd' });
  // With nothing there any more it is told all the same.
  assert.deepEqual(tell(cut('sea 0-4', 'car 10-13', 'rain 0-9', 'town 1-4', 'sea 20-23'), cut('sea 0-4', 'town 1-4', 'sea 20-23')).right, []);
});

test('a part built anew, a moment shown twice and a clip cut0 does not have: no right side, and no guess', () => {
  assert.deepEqual(tell(WAS, cut('hill 7-9', 'road 0-2', 'boat 2-5', 'rain 3-6')), { left: ['car 10-13'], right: null, untold: 'anew' });
  assert.deepEqual(tell(WAS, cut('hill 7-9', 'road 0-2')), { left: ['car 10-13'], right: null, untold: 'anew' });
  // The same shots in another order are no neighbours of the place.
  assert.deepEqual(tell(WAS, cut('sea 20-23', 'town 1-4', 'boat 2-5', 'sea 0-4')).untold, 'anew');
  assert.deepEqual(tell(cut('car 10-13', 'sea 0-4', 'car 10-13', 'town 1-4'), cut('sea 0-4', 'town 1-4')).untold, 'twice');
  assert.deepEqual(tell(WAS, cut('sea 0-4', 'boat 2-5', 'title', 'town 1-4', 'sea 20-23')), { left: ['car 10-13'], right: null, untold: 'clip' });
});

test('which two films: the last that had one turned down and the next; the last that lost one liked after it was said', () => {
  const at = (n) => Date.UTC(2026, 0, 1) + n * 3600e3;
  const line = (...has) => has.map((x, i) => ({ id: `f${i + 1}`, film: true, at: at(i), has: new Map(x ? [['m', {}]] : []), unsure: new Set() }));
  const two = (way, points, seen = -1) => { const g = lastGone(way, { id: 'm', seen: at(seen) }, points); return g && [g.had.id, g.next.id, g.films.map((f) => f.id)]; };
  assert.deepEqual(two('turned-down', line(1, 0, 1, 1, 0, 0)), ['f4', 'f5', ['f1', 'f3', 'f4']]);
  assert.equal(two('turned-down', line(1, 0, 1)), null, 'the newest film has it again');
  assert.equal(two('turned-down', line(0, 0, 0)), null, 'in no film');
  assert.deepEqual(two('liked', line(1, 0, 1, 1, 0, 1)), ['f4', 'f5', ['f1', 'f3', 'f4', 'f6']]);
  assert.equal(two('liked', line(1, 0, 1), 1), null, 'gone before it was said');
  // A version of a part alone is no whole film.
  const l = line(1, 0, 0); l[1].film = false;
  assert.deepEqual(two('turned-down', l), ['f1', 'f3', ['f1']]);
});
