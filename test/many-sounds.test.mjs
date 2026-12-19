// The check of a jump from one camera to another asks of each sound of the film whether it is music:
// once for the film, not once for every cut.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCameraClash } from '../src/continuity/transitions.mjs';
import { seconds } from '../src/time.mjs';

const CUTS = 40;
const item = (i) => ({ kind: 'clip', asset: `a${i}`, scene: null, at: seconds(String(i)), end: seconds(String(i + 1)), from: seconds('0'), to: seconds('1'), sourceIn: seconds('0'), sourceOut: seconds('1'), duration: seconds('1') });
const run = (allAudio) => {
  let asked = 0;
  const findings = [];
  const out = checkCameraClash({
    activeItems: Array.from({ length: CUTS + 1 }, (_, i) => item(i)), allAudio, isOwner: true, exportTransitionAts: [], songMarkTimes: [], sceneNameOf: () => '', targetVersion: null, findings,
    helpers: { cameraOf: (id) => `camera ${Number(id.slice(1)) % 2}`, isMusicTrack: (tr) => { asked += 1; return tr.role === 'music'; }, seqObs: () => [] },
  });
  return { asked, at: out.map((x) => x.film_at_s), findings: findings.length };
};
const track = (role, from, to) => ({ role, at: seconds(String(from)), end: seconds(String(to)) });

test('each sound is asked about once, however many cuts there are', () => {
  const music = Array.from({ length: 30 }, () => track('music', 0, CUTS + 1));
  const r = run(music);
  assert.equal(r.findings, CUTS, 'music is no bridge over a cut');
  assert.ok(r.asked <= music.length, `${r.asked} questions about ${music.length} sounds`);
});

test('a sound that is not music bridges the cuts it runs over', () => {
  const r = run([track('music', 0, CUTS + 1), track('dialogue', 4.5, 7.5)]);
  assert.deepEqual(r.at, Array.from({ length: CUTS }, (_, i) => i + 1).filter((t) => t < 5 || t > 7));
  assert.equal(run([]).findings, CUTS);
});
