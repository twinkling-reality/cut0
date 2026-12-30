// The line and the places of This Mac, as files: so many at once, first come first served, what the
// owner waits for first, nothing new while memory is short (the reading is handed in, no memory is
// taken), and what a process that ended left behind is taken away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { waitFor } from './helpers.mjs';
import { createPlaces } from '../src/heavy/places.mjs';

const at = (name, opts = {}) => { const dir = path.join(tempDir(name), 'this-mac'); return { dir, p: createPlaces({ dir, every: 20, ...opts }) }; };
const soon = () => new Promise((r) => { setTimeout(r, 120); });

test('so many places and no more; the next one in the line takes the one that comes free', async () => {
  const { p } = at('places');
  const order = [];
  const take = (n, opts = {}) => p.take({ kind: 'test', most: () => 2, ...opts }).then((x) => { order.push(n); return x; });
  const a = await take('a');
  const b = await take('b');
  const c = take('c');
  await soon();
  const d = take('d');
  await soon();
  const now = take('e', { first: true });
  await soon();
  assert.deepEqual(order, ['a', 'b']);
  assert.equal(p.taken(), 2);
  assert.equal(p.waiting(), 3);
  a.release();
  const e = await now;
  assert.deepEqual(order, ['a', 'b', 'e'], 'what the owner waits for goes first');
  b.release();
  const cc = await c;
  e.release();
  cc.release();
  (await d).release();
  assert.deepEqual(order, ['a', 'b', 'e', 'c', 'd']);
  assert.deepEqual([p.taken(), p.waiting()], [0, 0]);
});

test('two processes share one line: a place taken by one is not given by the other', async () => {
  const { dir, p } = at('places-two');
  const other = createPlaces({ dir, every: 20 });
  const a = await p.take({ kind: 'one', most: () => 1 });
  let got = null;
  const b = other.take({ kind: 'two', most: () => 1 }).then((x) => { got = x; return x; });
  await soon();
  assert.equal(got, null);
  a.release();
  (await b).release();
});

test('while memory is short nobody starts, whoever it is; a wait that is stopped leaves the line', async () => {
  const { p } = at('places-memory');
  let short = 'memory';
  const said = [];
  const a = p.take({ kind: 'test', most: () => 4, why: async () => short, onWait: (w) => said.push(w) });
  await soon();
  assert.deepEqual([p.taken(), p.waiting()], [0, 1]);
  const stop = new AbortController();
  const b = p.take({ kind: 'test', most: () => 4, why: async () => short, signal: stop.signal });
  await soon();
  stop.abort();
  await assert.rejects(b, { name: 'AbortError' });
  assert.equal(p.waiting(), 1);
  short = null;
  (await a).release();
  assert.deepEqual(said, ['memory']);
});

test('a place and a spot in the line of a process that ended, or whose number is another program\'s now, are nobody\'s', async () => {
  const { dir, p } = at('places-stale', { alive: (pid) => pid !== 4000001, started: () => Date.now() });
  await p.take({ kind: 'test', most: () => 1 }).then((x) => x.release());
  const put = (file, o) => fs.writeFileSync(path.join(dir, file), JSON.stringify(o));
  put('places/1', { pid: 4000001, at: Date.now(), kind: 'gone' });
  put('line/0000000000000001-4000001-1', { pid: 4000001, at: 1, kind: 'gone' });
  (await p.take({ kind: 'test', most: () => 1 })).release();
  // The number is in use, by a program that started long after the place was taken.
  put('places/1', { pid: 4000002, at: Date.now() - 60000, kind: 'gone' });
  (await p.take({ kind: 'test', most: () => 1 })).release();
  assert.equal(p.taken(), 0);
});

test('with fewer places than are taken nothing new starts until enough came free', async () => {
  const { p } = at('places-fewer');
  let most = 3;
  const all = [];
  for (let i = 0; i < 3; i++) all.push(await p.take({ kind: 'test', most: () => most }));
  most = 1;
  let got = null;
  const next = p.take({ kind: 'test', most: () => most }).then((x) => { got = x; return x; });
  all[0].release();
  all[1].release();
  await soon();
  assert.equal(got, null);
  all[2].release();
  (await next).release();
});

test('what the owner pressed play on waits for no place, and fills one', async () => {
  const { p } = at('places-now');
  const a = await p.take({ kind: 'test', most: () => 1 });
  const b = p.now('a preview');
  assert.equal(p.taken(), 2);
  a.release();
  let got = null;
  const c = p.take({ kind: 'test', most: () => 1 }).then((x) => { got = x; return x; });
  await soon();
  assert.equal(got, null);
  b.release();
  (await c).release();
});

test('where the folder cannot be written the work goes on, counted in this process alone', async () => {
  const dir = path.join(tempDir('places-closed'), 'shut');
  fs.mkdirSync(dir, { mode: 0o500 });
  const p = createPlaces({ dir: path.join(dir, 'this-mac'), every: 20 });
  const a = await p.take({ kind: 'test', most: () => 1 });
  assert.equal(p.broken().code, 'EACCES');
  let got = null;
  const b = p.take({ kind: 'test', most: () => 1 }).then((x) => { got = x; return x; });
  await soon();
  assert.equal(got, null);
  a.release();
  await waitFor(() => got, { timeoutMs: 2000, everyMs: 10 });
  (await b).release();
});

test('work that stands in no line gets a place only where one stays free beyond it and all who wait', async () => {
  const { p } = at('places-spare'); let short = null;
  const spare = (n) => p.spare({ kind: 'slow', most: () => n, why: async () => short });
  assert.equal(await spare(1), null, 'never the only place');
  const a = await spare(3); const b = await spare(3);
  assert.deepEqual([!!a, !!b, await spare(3), p.taken(), p.waiting()], [true, true, null, 2, 0], 'the last is left free');
  b.release(); short = 'memory'; assert.equal(await spare(3), null); short = null;
  const c = await p.take({ kind: 'x', most: () => 2 }); const stop = new AbortController(); const waits = p.take({ kind: 'y', most: () => 2, signal: stop.signal }).catch(() => null);
  await soon(); assert.equal(await spare(4), null, 'one waits, and two are free');
  assert.ok(await spare(5)); stop.abort(); await waits; c.release(); a.release();
});
