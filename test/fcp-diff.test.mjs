// Changes between two versions of a Final Cut project: synthetic cases for each rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects } from '../src/fcp/diff.mjs';

const clip = (id, start, duration, extra = {}) => ({ kind: 'clip', id, lane: 0, start, tc: `t${start}`, duration, sourceStart: 0,
  startR: `${Math.round(start * 1000)}/1000s`, durationR: `${Math.round(duration * 1000)}/1000s`, sourceStartR: '0s', ...extra });
const project = (timeline, extra = {}) => ({ id: 'P', name: 'project-1', modDate: 'x', durationTC: 'x', timeline, markers: [], ...extra });

test('a trim with a ripple is one trim step; the rippled clip is only shifted', () => {
  const a = project([clip('a', 0, 2), clip('b', 2, 3)]);
  const b = project([clip('a', 0, 1, { durationR: '1s' }), clip('b', 1, 3)]);
  const d = diffProjects(a, b);
  assert.deepEqual(d.steps.map((s) => [s.step, s.action, s.id]), [['clip.trimmed', 'c2pa.trimmed', 'a']]);
  assert.equal(d.shifted, 1);
});

test('a reorder is a move, not a delete and add', () => {
  const a = project([clip('a', 0, 1), clip('b', 1, 1), clip('c', 2, 1)]);
  const b = project([clip('b', 0, 1), clip('c', 1, 1), clip('a', 2, 1)]);
  const d = diffProjects(a, b);
  assert.deepEqual(d.steps.map((s) => [s.step, s.id, s.why]), [['item.moved', 'a', 'new place in its storyline']]);
});

test('same length, new in-point is a slip; a new id in the same place is a replacement', () => {
  const a = project([clip('a', 0, 1, { sourceStart: 5, sourceStartR: '5s' })]);
  const b = project([clip('z', 0, 1, { sourceStart: 9, sourceStartR: '9s' })]);
  const d = diffProjects(a, b);
  assert.deepEqual(d.steps.map((s) => s.step), ['clip.replaced', 'clip.slipped']);
  assert.equal(d.steps[0].replaces, 'a');
});

test('Position X shows inspector pixels from the stored frame size', () => {
  const fx = (x) => [{ effect: 'Transform', params: [{ param: 'Transform/Position/X', value: x }] }];
  const a = project([clip('a', 0, 1, { adjusted: fx(-22.3148) })], { frameSize: [1440, 1080] });
  const b = project([clip('a', 0, 1, { adjusted: fx(11.875) })], { frameSize: [1440, 1080] });
  const [s] = diffProjects(a, b).steps;
  assert.equal(s.step, 'parameter.changed');
  assert.equal(s.action, 'c2pa.orientation');
  assert.deepEqual(s.display, { from: -241, to: 128.25 });
  const unknown = diffProjects({ ...a, frameSize: null }, { ...b, frameSize: null }).steps[0];
  assert.equal(unknown.display, undefined, 'no pixels when the frame height is unknown');
});
