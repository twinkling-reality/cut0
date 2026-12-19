// What cut0 saw when it looked at two files side by side stands over what is kept of their sound and movement
// (src/copies.mjs), and a moment of a recording it holds twice is told once (src/moments.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import { copyIndexOf, projectCopies } from '../src/copies.mjs';
import { rankMoments } from '../src/moments.mjs';

const wave = (n, seed, base, size) => Array.from({ length: n }, (_, i) => base + size * (Math.sin(i * (0.21 + seed * 0.07) + seed) + Math.sin(i * (0.05 + seed * 0.013) + 2 * seed)));
const song = wave(160, 1, -22, 5);
const hum = Array.from({ length: 160 }, (_, i) => -24 + 0.1 * Math.sin(i * 0.3));

function film() {
  const store = openStore(path.join(tmpDir('copies-looked'), 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  let n = 0;
  const clip = ({ loud, motion, width = 1920, height = 1080, looked = null }) => {
    const id = `a${(++n).toString(16).padStart(16, '0')}`;
    store.recordAsset(extractorActor('probe', 'made', 'test'), 'film', { id, path: `/made/${n}.mp4`, type: 'video', probe: { duration: 8, width, height, rate: '30', bytes: width * 1000 } });
    const run = store.startRun(extractorActor('made', 'made', 'test'), 'film', { asset: id });
    store.observe(run, [
      ...(loud ? [{ name: 'loudness.momentary', value: { t0: 0.4, step: 0.05, values: loud } }] : []),
      ...(motion ? [{ name: 'motion.ydif', value: { times: motion.map((_, i) => i / 30), values: motion } }, { name: 'vision.frames', value: { frames: [0, 1, 2, 3, 4, 5, 6, 7].map((t) => ({ t, faces: 1, people: 1, aesthetics: 0.6 })) } }] : []),
      { name: 'segment.moment', about: { asset: id, in: '1', out: '5' }, value: { why: ['moving'], motion: 4, loudness: -20 } },
      ...(looked ? [{ name: 'copy.of', value: looked(id) }] : []),
    ]);
    return id;
  };
  return { store, clip };
}

test('what the look at two files said stands over what their sound says, and a moment of both is told once', () => {
  const { store, clip } = film();
  const a = clip({ loud: song, motion: wave(240, 3, 6, 2), width: 1280, height: 720 });
  const no = clip({ loud: song, motion: wave(240, 3, 6, 2), looked: () => ({ of: null, looked: [{ asset: a, same: false }] }) });
  const yes = clip({ loud: hum, motion: wave(240, 5, 6, 2), looked: () => ({ of: a, offset_s: 0, by: ['sound', 'pictures'], numbers: { looks: 0.99 }, looked: [{ asset: no, same: false }, { asset: a, same: true }] }) });
  const index = copyIndexOf(store, 'film');
  assert.deepEqual(index.siblingsOf.get(a)?.toSorted(), [a, yes].toSorted());
  assert.equal(index.siblingsOf.get(no), undefined);
  // A look that could not say leaves it to what is kept of both: alike here, so they are one.
  const open = clip({ loud: song, motion: wave(240, 3, 6, 2), looked: () => ({ of: null, looked: [{ asset: no, same: false, pictures: 'nothing', sound: 'nothing' }, { asset: a, same: false, pictures: 'other', sound: 'same' }] }) });
  assert.deepEqual(copyIndexOf(store, 'film').siblingsOf.get(no)?.toSorted(), [no, open].toSorted());
  assert.equal(projectCopies(store, 'film', { asset: a }).groups[0].copies.find((c) => c.asset === a).method, 'sound+pictures');
  const { moments } = rankMoments(store, 'film', { limit: 50 });
  assert.deepEqual(moments.filter((m) => [a, yes].includes(m.asset)).map((m) => [m.asset, m.also_in]), [[yes, [a]]], 'said of the bigger file, with the other named');
  assert.equal(moments.filter((m) => [no, open].includes(m.asset)).length, 1);
  store.close();
});
