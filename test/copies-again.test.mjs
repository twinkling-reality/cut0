// Which clips are copies of one another is asked again after each clip that comes in. Of those that were held
// against each other before, nothing is read again, and the answer is that of a full comparison.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import { copyIndexOf } from '../src/copies.mjs';
import { compareKept, forgetAll } from '../src/newest.mjs';
import { upsertVisualEmbeddings } from '../src/visual-search.mjs';

const numbers = (n) => () => { n = (n * 1103515245 + 12345) % 2147483648; return n / 2147483648; };
const wave = (n, seed, base, size) => Array.from({ length: n }, (_, i) => base + size * (Math.sin(i * (0.21 + seed * 0.07) + seed) + Math.sin(i * (0.05 + seed * 0.013) + 2 * seed)));
const picture = (seed) => { const rnd = numbers(seed + 1); return Float32Array.from({ length: 1152 }, () => rnd() - 0.5); };

function film() {
  const store = openStore(path.join(tmpDir('copies-again'), 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  const actor = extractorActor('made', 'made', 'test');
  const idOf = (n) => `a${n.toString(16).padStart(16, '0')}`;
  const put = (id, name, value) => store.observe(store.startRun(actor, 'film', { asset: id }), [{ name, value }]);
  return {
    store,
    clip(n, { seconds, width = 1920 }) { store.recordAsset(extractorActor('probe', 'made', 'test'), 'film', { id: idOf(n), path: `/made/${n}.mp4`, type: 'video', probe: { duration: seconds, width, height: width * 9 / 16, rate: '30', bytes: width * 1000 } }); return idOf(n); },
    sound: (id, seed) => put(id, 'loudness.momentary', { t0: 0.4, step: 0.05, values: wave(160, seed, -22, 5) }),
    moves: (id, seed) => put(id, 'motion.ydif', { times: wave(240, 0, 0, 0).map((_, i) => i / 30), values: wave(240, seed, 6, 2) }),
    pictures: (id, seed) => upsertVisualEmbeddings(store, 'film', id, [0, 2, 4].map((t) => ({ t, vec: picture(seed + t) }))),
    looked: (id, of, other) => put(id, 'copy.of', { of, looked: [{ asset: of ?? other, same: !!of }] }),
  };
}
// The clips whose sound, movement or pictures a read asks for, and how often.
function readOf(store, read) {
  const { prepare } = store.db;
  let asked = 0;
  store.db.prepare = function (sql) {
    const s = prepare.call(this, sql);
    if (!/\bSELECT asset, (t, (?:dim, )?vec|value) FROM main\.(visual_embeddings|observations)[^]*asset IN \(/.test(sql)) return s;
    return { all: (...a) => { asked += a.length - 1; return s.all(...a); } };
  };
  try { read(); } finally { store.db.prepare = prepare; }
  return asked;
}
const say = (x) => JSON.stringify(x, (k, v) => (v instanceof Map ? [...v] : v));

test('a clip that comes in is held against those of its length, and nothing else is read again', () => {
  const m = film();
  for (let n = 1; n <= 60; n++) {
    const id = m.clip(n, { seconds: n <= 50 ? 8 : 20 });
    m.sound(id, n); m.moves(id, n); m.pictures(id, n);
  }
  assert.ok(readOf(m.store, () => copyIndexOf(m.store, 'film')) >= 100, 'the first time all of them are');
  const id = m.clip(61, { seconds: 20, width: 1280 });
  m.sound(id, 55); m.moves(id, 55); m.pictures(id, 55);
  const asked = readOf(m.store, () => copyIndexOf(m.store, 'film'));
  assert.ok(asked > 0 && asked <= 11 * 4, `${asked} were read`);
  assert.deepEqual(copyIndexOf(m.store, 'film').siblingsOf.get(id)?.toSorted(), [id, `a${(55).toString(16).padStart(16, '0')}`].toSorted());
  m.store.close();
});

test('a clip of which only some pictures were looked at is not told apart by them, and is when all of them were', () => {
  const m = film();
  const [whole, part] = [m.clip(1, { seconds: 8 }), m.clip(2, { seconds: 8, width: 1280 })];
  for (const id of [whole, part]) { m.sound(id, 1); m.moves(id, 1); }
  m.pictures(whole, 10);
  const job = m.store.startJob(m.store.enqueueJob({ project: 'film', ref: part, kind: 'visual-embed' }).id);
  // Of another moment than the three of the other clip.
  upsertVisualEmbeddings(m.store, 'film', part, [{ t: 1, vec: picture(70) }]);
  m.store.putBack(job.id, 'its turn is over');
  const link = () => copyIndexOf(m.store, 'film').siblingsOf.get(part)?.toSorted() ?? null;
  assert.deepEqual(link(), [whole, part].toSorted());
  m.store.db.prepare('DELETE FROM visual_embeddings WHERE asset = ?').run(part);
  m.pictures(part, 10);
  m.store.finishJob(m.store.startJob(job.id).id, 'done', {});
  assert.deepEqual(link(), [whole, part].toSorted());
  m.pictures(part, 90);
  assert.equal(link(), null, 'other pictures, all of them looked at: no copy');
  m.store.close();
});

test('after anything that is said of a clip the answer is that of a full comparison', async () => {
  for (const seed of [1, 2, 3, 4]) {
    const m = film();
    const rnd = numbers(seed);
    const below = (n) => Math.floor(rnd() * n);
    const ids = [];
    let linked = 0;
    for (let step = 0; step < 120; step++) {
      const [id, other] = [ids[below(ids.length)], ids[below(ids.length)]];
      const does = [
        () => { const n = m.clip(ids.length + 1, { seconds: 8 + below(2) * 4, width: [1920, 1280][below(2)] }); ids.push(n); const s = below(4); m.sound(n, s); m.moves(n, s); if (rnd() < 0.7) m.pictures(n, s * 10); },
        () => m.sound(id, below(4)), () => m.moves(id, below(4)), () => m.pictures(id, below(4) * 10),
        () => m.looked(id, other, other), () => m.looked(id, null, other),
        () => m.clip(1 + below(ids.length), { seconds: 8 + below(3) * 4 }),
      ];
      does[ids.length < 4 || rnd() < 0.3 ? 0 : 1 + below(does.length - 1)]();
      if (rnd() < 0.4) continue;
      const now = say(copyIndexOf(m.store, 'film'));
      linked += now.includes('similarity') ? 1 : 0;
      const { differed } = await compareKept(m.store);
      assert.deepEqual(differed, [], `seed ${seed}, step ${step}`);
      if (step % 10 === 0) { forgetAll(m.store.db); assert.equal(say(copyIndexOf(m.store, 'film')), now, `seed ${seed}, step ${step}, made anew`); }
    }
    assert.ok(linked > 5, 'some were copies');
    m.store.close();
  }
});
