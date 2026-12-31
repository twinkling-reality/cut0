// The small copy of a clip whose pictures are over before the clip is: it has every picture there is, so it is kept. Where pictures are missing
// from it there is none, which is noted, and it is made neither again and again nor each time cut0 starts.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ownerPost, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { makeProxy } from '../src/media.mjs';
import { createSmallCopies } from '../src/small-copies.mjs';
import { shortClips } from './short-clips-made.mjs';

let d; let at; const ids = {}; const heavy = { ask: async () => ({ run: (f) => f(), release() {} }) };
before(async () => {
  const folder = path.join(tmpDir('small-short'), 'Trip'); fs.mkdirSync(folder); at = shortClips(folder);
  d = await startTestDaemon('small-short-d', { fcpWatch: false, smallMs: 1e9 }); assert.equal((await ownerPost(d, 'ingest', { project: 'film', folder, title: 'Film' })).status, 201);
  await waitFor(() => d.store.jobFor('scan', folder, 'film')?.status === 'done' && !d.store.listJobs({ project: 'film', limit: 1e4 }).some((j) => ['queued', 'running'].includes(j.status)), { timeoutMs: 90000 });
  for (const a of d.store.listAssets('film')) ids[path.basename(d.store.assetPaths(a.id, 'film')[0].path, '.mp4')] = a.id;
});
after(() => d?.stop());
// One run of cut0 over the clips: how often each was made, and what was said.
const run = async (dataDir, make = makeProxy) => {
  const made = {}; const said = []; const c = createSmallCopies({ store: d.store, dataDir, heavy, log: (l) => said.push(l), everyMs: 20, make: (m, o) => { const n = Object.keys(ids).find((k) => ids[k] === m.hash); made[n] = (made[n] ?? 0) + 1; return make(m, o); } });
  c.start(); await c.idle(); await new Promise((r) => { setTimeout(r, 200); }); await c.stop(); return { made, said, has: (n) => fs.existsSync(path.join(c.dir, `${ids[n]}.mp4`)), length: (n) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=duration', '-of', 'csv=p=0', path.join(c.dir, `${ids[n]}.mp4`)])) };
};

test('a longer sound, a varying rate and a cut-off end have a copy with every picture there is', async () => {
  const dataDir = tmpDir('small-short-a'); const r = await run(dataDir); assert.deepEqual(r.made, { whole: 1, sound: 1, varying: 1, cut: 1 });
  assert.deepEqual(['whole', 'sound', 'varying', 'cut'].map((n) => Math.round(r.length(n))), [10, 4, 3, 6], r.said.join('\n')); assert.ok(!r.said.some((l) => /^no small copy/.test(l)), r.said.join('\n'));
  assert.deepEqual((await run(dataDir)).made, {});
});

test('one that lacks pictures of the clip is not used, and is not made again until the clip is another file', async () => {
  // A maker that ends early: half of what the clip has.
  const early = async (m, o) => { const r = await makeProxy(m, o); const half = `${r.out}.half.mp4`; execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', r.out, '-t', '2', '-c', 'copy', half]); fs.renameSync(half, r.out); return r; };
  const dataDir = tmpDir('small-short-b'); const r = await run(dataDir, early); assert.deepEqual(r.made, { whole: 1, sound: 1, varying: 1, cut: 1 }); assert.ok(!r.has('whole') && !r.has('cut') && !r.has('sound'));
  assert.ok(r.said.some((l) => l.includes(ids.whole) && /over before the pictures of the clip are, and it is not tried again while the clip is the same file$/.test(l)), r.said.join('\n'));
  assert.deepEqual((await run(dataDir)).made, {}, 'nor when cut0 starts again');
  const t = new Date(Date.now() - 5000); fs.utimesSync(at('whole'), t, t); const again = await run(dataDir); assert.deepEqual(again.made, { whole: 1 }); assert.ok(again.has('whole'));
});

test('one that fails is tried once in each run of cut0, three times in all', async () => {
  const dataDir = tmpDir('small-short-c'); let n = 0; const fails = async () => { n++; throw new Error('it did not work'); };
  for (let i = 0; i < 5; i++) await run(dataDir, fails); assert.equal(n, 3 * 4);
});
