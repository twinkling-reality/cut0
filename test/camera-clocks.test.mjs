// The clocks of made-up cameras alone, as curves: no film, no files. What the film's answers do with them is in
// same-moment.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { clocksOf, clocksSteps, differenceOf } from '../src/footage/clocks.mjs';
import { buildAudioEnvelope } from '../src/footage/derived-audio.mjs';
import { curveOf, dice, heardBy, place } from './two-cameras-made.mjs';

// Five days and two cameras. What each writes of a moment is made here for every way they may mean it: when a
// clip began or when it ended, for either of them; one half a time zone off, and a second and a half more of
// it every day, as a cheap clock runs.
test('a clock hours off, that drifts, of a camera that writes when a clip ended: one difference a day, however either means its times', () => {
  const r = dice(21); const days = 5; const OFF = 5.5 * 3600 + 71; const DRIFT = 1.5; const DAY = 86400; const t0 = Date.parse('2026-06-01T08:00:00Z') / 1000;
  const env = (x) => ({ ...curveOf(x), t0: 0.4 });
  const filmed = [];
  for (let day = 0; day < days; day += 1) {
    for (let m = 0, at = r() * 3000; m < 4; m += 1, at += 300 + r() * 4000) {
      const scene = place(46, 300 + 10 * day + m, {}); const from = 1 + r() * 8; const [x, y] = [14 + r() * 30, 8 + r() * 28];
      filmed.push({ cam: 'A', day, at, dur: x, curve: env(heardBy(scene, { seconds: x, at: 2, mic: 'phone', hum: 0.01, seed: 2 * filmed.length + 1 })) });
      // On the fourth day the two were never at one place.
      const apart = day === 3 ? place(40, 900 + m, {}) : null;
      filmed.push({ cam: 'B', day, at: at + from, dur: Math.min(y, 46 - from), curve: env(heardBy(apart ?? scene, { from: apart ? 0 : from, seconds: Math.min(y, apart ? 40 : 46 - from), at: 5, mic: 'pocket', hum: 0.01, seed: 2 * filmed.length + 2 })) });
    }
  }
  // Two that were somewhere else together, one of them 400 s ahead of the other, and one that was alone.
  for (let m = 0; m < 5; m += 1) {
    const scene = place(24, 1200 + m, {}); const hear = (from, mic, k) => env(heardBy(scene, { from, seconds: 18, at: 3 + k, mic, hum: 0.01, seed: 500 + 2 * m + k }));
    filmed.push({ cam: 'C', day: m, at: 5000, dur: 18, curve: hear(0, 'shotgun', 0) }, { cam: 'D', day: m, at: 5004, dur: 18, curve: hear(4, 'phone', 1) });
    filmed.push({ cam: 'E', day: m, at: 5002, dur: 20, curve: env(heardBy(place(20, 1400 + m, {}), { seconds: 20, mic: 'shotgun', hum: 0.01, seed: 600 + m })) });
  }
  const envOf = new Map(filmed.map((f) => { const { values, step, t0: first } = f.curve; return [f, buildAudioEnvelope({ values, step, t0: first }, null)]; }));
  for (const [aEnds, bEnds] of [[false, false], [false, true], [true, false], [true, true]]) {
    const off = (f) => (f.cam === 'B' ? -(OFF + DRIFT * f.day) : f.cam === 'D' ? 400 : 0);
    const ends = (f) => (f.cam === 'A' && aEnds) || (f.cam === 'B' && bEnds);
    const clips = filmed.map((f, i) => { const start = Math.floor(t0 + f.day * DAY + f.at + (ends(f) ? f.dur : 0) + off(f)); return { asset: String(i), cam: f.cam, day: new Date(start * 1000).toISOString().slice(0, 10), start, dur: f.dur, env: envOf.get(f), zone: false, f }; });
    const { cameras, timeOf } = clocksOf(clips);
    const said = JSON.stringify(cameras); const of = Object.fromEntries(cameras.map((c) => [c.camera, c]));
    assert.deepEqual([of.A.state, of.A.writes, of.B.state, of.B.writes], ['reference', aEnds ? 'the end of a clip' : undefined, 'set', bEnds ? 'the end of a clip' : undefined], said);
    assert.ok(of.B.pairs >= 13 && of.B.pairs <= of.B.of, said);
    for (const c of clips.filter((x) => x.cam !== 'E')) assert.ok(Math.abs(timeOf(c) - (t0 + c.f.day * DAY + c.f.at)) <= 1.6, `${c.cam} on day ${c.f.day}: ${timeOf(c) - (t0 + c.f.day * DAY + c.f.at)} s off, ${said}`);
    // Two that shared nothing with the first are held against each other, and the one that shared nothing with
    // anybody is given no difference at all.
    assert.deepEqual([of.A.against, of.B.against, of.C.against, of.D.against], ['A', 'A', 'C', 'C'], said);
    assert.ok(Math.abs(of.D.settings[0].add_s + 400) <= 1.6 && of.D.pairs >= 4, said);
    assert.deepEqual([of.E.state, of.E.why, timeOf(clips.at(-1))], ['unplaced', 'nothing_shared', null], said);
    // In steps, with others going on in between, it is the same.
    const two = [clocksSteps(clips), clocksSteps(clips.slice(0, 20))]; const got = [null, null]; let steps = 0; while (got.some((x) => !x)) two.forEach((g, i) => { if (got[i]) return; const x = g.next(); steps += 1; if (x.done) got[i] = x.value; });
    assert.ok(steps > clips.length, String(steps)); assert.equal(JSON.stringify(got[0].cameras), said); assert.deepEqual(got[1].cameras, clocksOf(clips.slice(0, 20)).cameras);
  }
});

// Two days in half seconds are 374,400 places. Going through all of them at every asking took a film of 31 cameras and 22 days 46 s.
test('asking which difference two clocks have costs what there is to hear, not how far it is looked for', () => {
  const curve = (seed) => buildAudioEnvelope(curveOf(heardBy(place(20, seed, {}), { seconds: 18, mic: 'phone', hum: 0.01, seed })));
  const mine = [{ start: 1000, env: curve(1) }]; const others = [{ start: 1003, env: curve(1) }, { start: 9000, env: curve(2) }];
  const first = differenceOf(mine, others); const began = process.cpuUsage();
  for (let i = 0; i < 1500; i += 1) assert.deepEqual(differenceOf(mine, others), first);
  const { user, system } = process.cpuUsage(began); assert.ok((user + system) / 1e6 < 3, `${(user + system) / 1e6} s of the processor`);
  assert.ok(Math.abs(first.add - 3) < 1 && first.score > first.next, JSON.stringify(first));
});
