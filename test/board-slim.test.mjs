// A view that shows a part of a read asks for that part (src/board-slim.mjs): the same answer, less of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { slimOf } from '../src/board-slim.mjs';
import { getJsonBuf } from '../src/media.mjs';
import { startTestDaemon, boardGet } from './helpers.mjs';

const read = (slim, body) => JSON.parse(getJsonBuf(slim(body)));

test('without leaves a field out wherever it stands, with a dot only at the top, and fields keeps a list to what is named', () => {
  const body = { id: 'x', assets: [{ id: 'a', big: 1, seen: [{ big: 2, at: 3 }] }, { id: 'b' }], film: { assets: 7, big: { more: 1 } } };
  const q = new URLSearchParams('project=p&without=big');
  const slim = slimOf(q);
  assert.equal(q.toString(), 'project=p', 'the read itself never sees the words');
  assert.deepEqual(read(slim, body), { id: 'x', assets: [{ id: 'a', seen: [{ at: 3 }] }, { id: 'b' }], film: { assets: 7 } });
  assert.deepEqual(read(slimOf(new URLSearchParams('without=.assets')), body), { id: 'x', film: { assets: 7, big: { more: 1 } } });
  assert.deepEqual(read(slimOf(new URLSearchParams('fields=id')), body), { id: 'x', assets: [{ id: 'a' }, { id: 'b' }], film: { assets: 7, big: { more: 1 } } });
  assert.deepEqual(body.film.big, { more: 1 }, 'what the read keeps is not touched');
  assert.equal(slimOf(new URLSearchParams('project=p')), null);
  assert.equal(slim(body), slim(body), 'made once for as long as the read keeps its answer');
  for (const bad of ['fields=', 'fields=a,,b', 'without=a%20b', 'fields=.a', `fields=${'a,'.repeat(60)}a`]) assert.throws(() => slimOf(new URLSearchParams(bad)), /field names/, bad);
});

test('every read of the board takes the two words', async (t) => {
  const d = await startTestDaemon('slim');
  t.after(() => d.stop());
  d.store.createProject({ actor: 'cut0.daemon', type: 'daemon' }, { id: 'film', title: 'A film' });
  const get = async (p) => { const r = await boardGet(d, p); return { status: r.status, body: JSON.parse(r.body) }; };
  const whole = await get('/api/board/state?project=film');
  const less = await get('/api/board/state?project=film&without=.assets,.claims&fields=id,title');
  assert.equal(less.status, 200);
  assert.deepEqual(Object.keys(less.body), Object.keys(whole.body).filter((k) => !['assets', 'claims'].includes(k)));
  assert.deepEqual(less.body.projects, [{ id: 'film', title: 'A film' }]);
  // One that refuses a word it does not know, and one that works its answer out beside the others.
  for (const p of ['/api/board/presence?project=film', '/api/board/media?project=film', '/api/board/story?project=film']) {
    const r = await get(`${p}&without=project`);
    assert.equal(r.status, 200, p);
    assert.equal('project' in r.body, false, p);
  }
  assert.equal((await get('/api/board/state?fields=')).status, 422);
});
