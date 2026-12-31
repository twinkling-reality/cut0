// Photos in tiles that an older cut0 took in with the size of one tile, as an iPhone's HEIC and one sent on as .jpg: put right by
// themselves when the daemon starts, once, and no other photo is touched. The pictures are made here.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ownerPost, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { createBackfills } from '../src/ingest/backfill.mjs';

let d; after(() => d?.stop());

test('a photo of which one tile was taken for the whole gets its size and its pictures again, once', async () => {
  const folder = path.join(tmpDir('still-again'), 'Trip'); fs.mkdirSync(folder); const at = (n) => path.join(folder, n);
  const ff = (...a) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...a]); const png = path.join(path.dirname(folder), 'big.png');
  ff('-f', 'lavfi', '-i', 'testsrc2=s=2000x1500', '-frames:v', '1', '-update', '1', png);
  execFileSync('sips', ['-s', 'format', 'heic', png, '--out', at('one.heic')], { stdio: 'ignore' });
  ff('-f', 'lavfi', '-i', 'testsrc=s=1600x1200', '-frames:v', '1', '-update', '1', png); execFileSync('sips', ['-s', 'format', 'heic', png, '--out', at('two.heic')], { stdio: 'ignore' }); fs.renameSync(at('two.heic'), at('sent.jpg'));
  ff('-f', 'lavfi', '-i', 'smptehdbars=s=800x600', '-frames:v', '1', '-update', '1', at('plain.jpg'));
  d = await startTestDaemon('still-again-daemon'); const { store } = d;
  assert.equal((await ownerPost(d, 'ingest', { project: 'film', folder, title: 'Film' })).status, 201);
  const rest = () => waitFor(() => store.jobFor('scan', folder, 'film')?.status === 'done' && !store.listJobs({ project: 'film', limit: 1e4 }).some((j) => ['queued', 'running'].includes(j.status)), { timeoutMs: 90000 });
  await rest();
  const named = (n) => store.listAssets('film').find((a) => store.assetPaths(a.id, 'film')[0].path.endsWith(n)); const ids = Object.fromEntries(['one.heic', 'sent.jpg', 'plain.jpg'].map((n) => [n, named(n).id]));
  const size = (n) => { const a = store.getAsset(ids[n]); return [a.width, a.height, !!a.proxy]; };
  const right = { 'one.heic': [2000, 1500, true], 'sent.jpg': [1600, 1200, true], 'plain.jpg': [800, 600, false] };
  for (const n of Object.keys(right)) assert.deepEqual(size(n), right[n], n);
  const back = () => createBackfills({ store, localFile: (_, a) => store.assetPaths(a, 'film')[0].path, defaultSiglipModelsDir: () => '' }, { wakeAll() {} }).backfillTiles();
  assert.equal(back(), 0, 'what is taken in now is right');
  // As they stood before: the size of a tile, and of the one sent on as .jpg the tile as its picture.
  for (const n of ['one.heic', 'sent.jpg']) {
    const { width, height, whole, ...data } = JSON.parse(store.db.prepare('SELECT data FROM assets WHERE id = ?').get(ids[n]).data);
    store.db.prepare('UPDATE main.assets SET data = ? WHERE id = ?').run(JSON.stringify({ ...data, width: 512, height: 512, ...(n === 'sent.jpg' ? { proxy: false, reasons: [] } : {}) }), ids[n]);
    ff('-f', 'lavfi', '-i', 'color=red:s=512x512', '-frames:v', '1', '-update', '1', store.getAsset(ids[n]).media.poster);
  }
  const looks = () => store.listJobs({ project: 'film', limit: 1e4 }).filter((j) => ['vision', 'prints', 'faces'].includes(j.kind)).length; const was = looks();
  assert.deepEqual(size('one.heic'), [512, 512, true]);
  assert.equal(back(), 2); await rest();
  for (const n of Object.keys(right)) assert.deepEqual(size(n), right[n], n);
  for (const n of ['one.heic', 'sent.jpg']) {
    const { media } = store.getAsset(ids[n]); const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', media.poster]).toString().trim().split(',').map(Number);
    assert.deepEqual([w, h, media.status, /\.jpg$/.test(media.serve)], [640, 480, 'ready', true], n); assert.equal(media.probe, undefined);
  }
  assert.equal(looks(), was, 'nothing was looked at again'); assert.equal(back(), 0, 'once');
  // The log says it too, so it stays when what is known is made out of it anew.
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'asset-media' AND json_extract(payload, '$.probe.width') IN (2000, 1600)").get().n, 2);
});
