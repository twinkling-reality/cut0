// The clocks of the cameras are worked out once, not again with every finding in a clip (src/footage/together.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settledSteps } from '../src/footage/together.mjs';

const settled = (...given) => { const steps = settledSteps(...given); let x; do x = steps.next(); while (!x.done); return x.value; };
const curve = (run) => ({ run, step: 0.1, len: 100, env: new Float32Array(100), diff: new Float32Array(100) });
const clips = (more = {}) => ['one', 'two'].map((cam, i) => ({ asset: `a${i}`, cam, start: 1000 + i, dur: 10, day: '2026-01-02', zone: true, env: curve(`r${i}`), ...more }));

test('the same clips with their curves made anew are not worked out again, and another sound, time or zone is', () => {
  const store = {};
  const first = settled(store, 'film', clips());
  assert.equal(settled(store, 'film', clips()), first);
  assert.notEqual(settled(store, 'film', clips({ env: curve('r9') })), first, 'another measurement of the sound');
  assert.notEqual(settled(store, 'film', clips({ start: 5000 })), first, 'another time');
  assert.notEqual(settled(store, 'film', clips({ zone: false })), first, 'a time whose zone is not its own');
  assert.equal(settled(store, 'film', clips()), first, 'and the first is still known');
});
