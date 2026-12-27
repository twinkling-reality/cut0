// Twice and half a tempo are one tempo counted in two ways: a song of one pace has one, also where it starts with plucked
// eighths, has a verse in half time or drums in double time; and it is at its biggest where the band comes in, not where its
// section begins to be heard. Ten made-up songs with known beats (src/music-eval.mjs SONGS), and a real change of pace.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, BIN_DIR } from './helpers.mjs';
import { createExtractor } from '../src/extract.mjs';
import { CASES, SONGS, makeCase, scoreCase, writeWav } from '../src/music-eval.mjs';
import { biggestOf } from '../src/song-maps.mjs';

let dir;
let ex;
before(() => { dir = tmpDir('song-tempo'); ex = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'work') }); });
async function heard(c) {
  const { truth, channels, rate } = makeCase(c);
  const file = path.join(dir, `${c.name}.wav`);
  writeWav(file, channels, rate);
  const out = await ex.music(file, { key: c.name });
  const big = biggestOf(out.sections.map((s) => ({ from_s: s.t, to_s: s.t_end, level_db: s.level_db })), out.marks);
  return { truth, out, big, score: scoreCase(truth, out) };
}

test('ten songs of one pace have one tempo each, and are at their biggest where they really are', async () => {
  const right = [];
  for (const c of SONGS) {
    const { truth, out, big, score } = await heard(c);
    assert.equal(out.tempo.curve.length, 1, `${c.name}: ${JSON.stringify(out.tempo.curve)}`);
    assert.equal(score.tempo.acc2, 1, `${c.name}: ${out.tempo.bpm}`);
    assert.ok(Math.abs(big.from_s - truth.biggest) < 0.1, `${c.name}: ${big.from_s} for ${truth.biggest}`);
    if (score.tempo.acc1 === 1) right.push(c.name);
  }
  assert.deepEqual(SONGS.map((c) => c.name).filter((n) => !right.includes(n)), ['double-drums-75'], 'a band at 75 with its hats on the eighths is as well one at 150 in half time');
});

test('a song that really changes its pace keeps both', async () => {
  for (const [name, paces] of [['tempo-change', [100, 130]], ['up-3-2', [120, 180]], ['down-4-3', [120, 90]]]) {
    const { out } = await heard(CASES.find((c) => c.name === name));
    assert.ok(out.tempo.curve.length === 2 && out.tempo.curve.every(([, bpm], i) => Math.abs(bpm - paces[i]) <= 1), `${name}: ${JSON.stringify(out.tempo.curve)}`);
  }
});

test('the biggest moment is the step up soon after the edge of the loudest section, else that edge', () => {
  const s = [[0, 45, -27], [45, 55, -22], [55, 90, -16.4], [90, 117, -30]].map(([from_s, to_s, level_db]) => ({ from_s, to_s, level_db }));
  assert.deepEqual(biggestOf(s, [{ t: 20, rise_db: 10.6 }, { t: 60, rise_db: 6.8 }, { t: 85, rise_db: 9 }]), { from_s: 60, to_s: 90, over_quietest_db: 13.6 });
  assert.equal(biggestOf(s, []).from_s, 55);
  assert.equal(biggestOf(s, [{ t: 70, rise_db: 7 }]).from_s, 55, 'much later it is a step inside what is big already');
  assert.equal(biggestOf(s.slice(0, 1), []), null, 'a song that is the same throughout has none');
  assert.equal(biggestOf([], []), null);
});
