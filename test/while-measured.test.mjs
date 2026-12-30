// A slow answer about a film is kept while only measurements of clips come in, and for no longer than so many times as it took.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { createWhileMeasured } from '../src/while-measured.mjs';
import { tmpDir } from './helpers.mjs';

test('a slow answer is kept while only measurements come, and made anew for anything else', async (t) => {
  const store = openStore(path.join(tmpDir('while-measured'), 'cut0.db')); t.after(() => store.close());
  store.createProject(DAEMON, { id: 'p', title: 'P' });
  let clock = 0; let mark = 'a'; let made = 0; let takes = 1000; let more = {};
  const ask = createWhileMeasured({ store, mark: () => mark, now: () => clock });
  const read = (at = 'explain', q = 'project=p') => ask(`/api/board/${at}`, new URLSearchParams(q), () => { made += 1; clock += takes; return { n: made, ...more }; });
  const measured = () => store.observe(store.startRun(extractorActor('motion', 'made up', '1'), 'p', { params: {} }), []);
  assert.equal((await read()).n, 1);
  measured();
  assert.equal((await read()).n, 1, 'a measurement alone');
  clock += 16000; assert.equal((await read()).n, 2, 'so many times as long as it took is over');
  mark = 'b'; assert.equal((await read()).n, 3, 'a followed file moved');
  store.setProjectTitle?.(DAEMON, { project: 'p', title: 'Q' }) ?? store.createProject(DAEMON, { id: 'q', title: 'Q' });
  assert.equal((await read()).n, 4, 'something else in the log');
  assert.equal((await read('explain', 'project=p&version=x')).n, 5, 'another question');
  assert.equal((await read('state')).n, 6); assert.equal((await read('state')).n, 7, 'an address that is not slow is never kept');
  takes = 5; mark = 'c'; await read(); assert.equal((await read()).n, 9, 'a quick answer is not kept');
  takes = 1000; more = { looking: true }; mark = 'd'; await read(); assert.equal((await read()).n, 11, 'one that is still looked for is not kept');
  more = {}; mark = 'e'; await read(); assert.equal((await read()).n, 12); ask.forget(); assert.equal((await read()).n, 13, 'he pressed something');
  assert.equal((await read('agents/chat-1', '')).n, 14); measured(); assert.equal((await read('agents/chat-1', '')).n, 14, 'the history of a chat, of no film'); assert.equal((await read('agents', '')).n, 15); assert.equal((await read('agents', '')).n, 16, 'the list of them is never kept');
});
