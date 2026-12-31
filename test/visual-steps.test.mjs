// The pictures of a film as the search by pictures has them (src/visual-search.mjs visualSteps): read in steps, and with a new clip only what is
// new. Either says what reading all of it at once says, in the same order.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { picturesByClip, visualSteps } from '../src/visual-search.mjs';

const MODEL = 'made-up'; const DIM = 8; let seed = 7; const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const db = new DatabaseSync(':memory:'); after(() => db.close());
db.exec('CREATE TABLE visual_embeddings (project TEXT, asset TEXT, t REAL, model TEXT, dim INTEGER, vec BLOB, created TEXT, PRIMARY KEY (project, asset, t, model)); CREATE TABLE clips_out (project TEXT, asset TEXT)');
const add = (asset, t, how = 'INSERT') => db.prepare(`${how} INTO visual_embeddings VALUES ('film', ?, ?, ?, ?, ?, '')`).run(asset, t, MODEL, DIM, Buffer.from(Float16Array.from({ length: DIM }, () => rnd() - 0.5).buffer));
const id = () => `a${Math.floor(rnd() * 1e9).toString(16).padStart(8, '0')}`;
const said = (store) => { const p = picturesByClip(store, 'film', { model: MODEL }); return [...p.of].map(([a, l]) => [a, l.map((x) => [x.t, [...p.matrix.subarray(x.at, x.at + p.dim)].map((v) => v.toFixed(5)).join()])]); };
// Another store has nothing kept of it: that is a full read.
const anew = () => said({ db });

test('with new clips, with more of one that was there, and with one made again it says what a full read says', () => {
  const store = { db }; const clips = Array.from({ length: 700 }, id); for (const a of clips) for (let t = 0; t < 5; t++) add(a, t * 2);
  assert.deepEqual(said(store), anew()); assert.equal(said(store).length, 700);
  for (let i = 0; i < 25; i++) {
    const a = i % 3 ? id() : clips[Math.floor(rnd() * 700)]; for (let t = 0; t < 3; t++) add(a, t * 2 + 1 + i * 20);
    if (i % 5 === 4) add(clips[i], 2, 'INSERT OR REPLACE');
    if (i % 7 === 6) { add(clips[i], 4, 'INSERT OR REPLACE'); add(id(), 0); }
    assert.deepEqual(said(store), anew(), `round ${i}`);
  }
  db.prepare("DELETE FROM visual_embeddings WHERE asset = ?").run(clips[3]); assert.deepEqual(said(store), anew());
});
test('what is written while it is read in steps pushes nothing out, and is there with the next', () => {
  const store = { db }; const was = anew(); assert.ok(was.length > 600); const steps = visualSteps(store, 'film', MODEL); let n = 0; let x;
  while (!(x = steps.next()).done) { n++; add('a00000000', n); add(`azzz${n}`, 0); } assert.ok(n >= 2, String(n)); assert.equal(x.value.count, was.reduce((k, [, l]) => k + l.length, 0));
  assert.deepEqual(said(store), anew());
});
