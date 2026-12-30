// A cut that ends while they still laugh or before the answer, and one that begins inside a laugh: counted on made-up clips, of
// which all that is heard is known (laughs-cut-made.mjs), and as an agent reads it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { laughCutSays, laughsCutIn, laughsCutLine } from '../src/continuity/laughs-cut.mjs';
import { clipOfEvents, round, shot } from './laughs-cut-made.mjs';

export const count = (from, rounds) => {
  const by = new Map(); const off = [];
  for (let k = from; k < from + rounds; k++) for (const c of round(k)) {
    const got = laughsCutIn(c.sounds, { clipOf: (id) => c.clips[id], over: c.over }).filter((x) => x.sound.asset === 'a'); const s = by.get(c.name) ?? { kind: c.kind, n: 0, told: 0 }; by.set(c.name, s); s.n++;
    const hit = got.find((x) => x.edge === c.edge && (c.kind === 'clean' || x.what === c.what)); if (hit) s.told++; if (hit && c.kind === 'planted' && c.edge === 'out') off.push([hit.fine_s, Math.abs(hit.to_s - c.dies_s)]);
  }
  return { by, off };
};

test('planted cut-off laughs and answers are found, and clean cuts are left alone', (t) => {
  const { by, off } = count(100, 50); const sum = (kind) => [...by.values()].filter((s) => s.kind === kind).reduce(([a, b], s) => [a + s.told, b + s.n], [0, 0]); const [hits, planted] = sum('planted'); const [wrong, clean] = sum('clean');
  for (const [name, s] of by) t.diagnostic(`${name}: ${s.kind}, told ${s.told} of ${s.n}`);
  for (const fine of [0.05, 0.5]) { const l = off.filter(([f]) => f === fine).map(([, x]) => x).sort((a, b) => a - b); t.diagnostic(`where it is over, known to ${fine} s: off by ${l[Math.floor(l.length / 2)]?.toFixed(2)} s in the middle, ${l[Math.floor(l.length * 0.95)]?.toFixed(2)} s in 19 of 20, ${l.length} told`); }
  t.diagnostic(`found ${hits} of ${planted}, wrong ${wrong} of ${clean}`); assert.ok(hits / planted > 0.95, `${hits} of ${planted}`); assert.ok(wrong / clean < 0.02, `${wrong} of ${clean}`);
});

test('it is said in few words, with where to end and how fine that is known', () => {
  const joke = [{ kind: 'line', from: 2, to: 3.5, by: 'speaker-1' }, { kind: 'laugh', from: 3.6, to: 5.75 }]; const told = (sounds, stored) => { const clip = clipOfEvents(joke, { seed: 3, ...stored }); return laughsCutIn(sounds, { clipOf: () => clip }); };
  assert.equal(laughCutSays(told([shot('a', 1.5, 3.55)])[0], 'Shot 1'), 'Shot 1 ends while they still laugh: it dies down at 5.8 s of the clip, 2.2 s later');
  assert.match(laughCutSays(told([shot('a', 1.5, 3.55)], { voice: false })[0], 'Shot 1'), /^Shot 1 ends while they still laugh: it dies down at (?:5\.5|6) s of the clip, 2(?:\.\d)? s later, to about half a second$/);
  assert.equal(laughCutSays(told([shot('a', 4.2, 7)])[0], 'Shot 2'), 'Shot 2 begins inside a laugh: what they laugh at begins at 2 s of the clip, 2.2 s before');
  assert.equal(laughsCutLine([]), null); assert.equal(laughsCutLine(told([shot('a', 1.5, 3.55)]).map((x) => ({ ...x, part: 'Boat', clip: 'a.mov' }))), 'To look at, and no fault where it is meant: Boat, 0:02, a.mov ends while they still laugh: it dies down at 5.8 s of the clip, 2.2 s later.');
});

test('a sound that fades out slowly, a cut nobody told of and a held stretch are left alone', () => {
  const clip = clipOfEvents([{ kind: 'line', from: 2, to: 3.5 }, { kind: 'laugh', from: 3.6, to: 6 }], { seed: 4 }); const s = shot('a', 1.5, 3.55); const n = (x, c = clip) => laughsCutIn([x], { clipOf: () => c }).length;
  assert.deepEqual([n(s), n({ ...s, to: { ...s.to, hard: false } }), n({ ...s, to: null }), n(s, { ...clip, hold: [[4, 5]] }), n(s, null)], [1, 0, 0, 0, 0]);
});
