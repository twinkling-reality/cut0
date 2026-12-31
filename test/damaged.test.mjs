// Clips whose file is damaged, through a daemon: one of which nothing can be decoded, one of which the second half is gone, one that is
// no clip at all, and one of a screen that stands still for seconds, which is whole. It is said on each, in Settings and to agents,
// and nothing broken is offered. All of them are made here with ffmpeg.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { boardGet, mint, ownerPost, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { damagedIn, gapsIn } from '../src/damaged.mjs';
import { queryFootage } from '../src/footage-analysis.mjs';
import { createBackfills } from '../src/ingest/backfill.mjs';
import { footageIn } from '../src/kit/footage.mjs';
import { filesIn } from '../src/kit/files-in.mjs';
import { knowledge } from '../src/kit/lay-know.mjs';
import { createGraphDoor } from '../src/door-graph.mjs';

let d; let folder; const id = {};
const ff = (...a) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...a]);
// Nonsense over what the pictures and the sound are kept in, from a share of it on.
function broken(file, from) {
  const b = fs.readFileSync(file);
  for (let o = 0; o < b.length;) {
    const long = b.readUInt32BE(o) || b.length - o;
    if (b.toString('latin1', o + 4, o + 8) === 'mdat') for (let i = o + 16 + Math.floor((long - 16) * from); i < o + long; i++) b[i] = (Math.imul(i, 40503) >>> 7) & 255;
    o += long;
  }
  fs.writeFileSync(file, b);
}
const stored = (name) => d.store.jobFor('scan', folder, 'film') && [...d.store.listAssets('film')].find((a) => path.basename(d.store.assetPaths(a.id, 'film')[0].path) === name)?.id;

before(async () => {
  folder = path.join(tmpDir('damaged'), 'Trip'); fs.mkdirSync(folder);
  const at = (n) => path.join(folder, n); const hevc = ['-c:v', 'libx265', '-x265-params', 'log-level=error', '-tag:v', 'hvc1', '-g', '30', '-pix_fmt', 'yuv420p']; const h264 = ['-c:v', 'libx264', '-g', '30', '-pix_fmt', 'yuv420p'];
  ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=6', ...hevc, at('whole.mov'));
  ff('-f', 'lavfi', '-i', 'mandelbrot=s=640x360:r=30', '-t', '6', ...hevc, at('half.mov'));
  ff('-f', 'lavfi', '-i', 'smptehdbars=s=480x270:r=30:d=4', '-f', 'lavfi', '-i', 'sine=d=4', ...h264, '-c:a', 'aac', at('gone.mov'));
  // Two pictures, three seconds apart, as a recording of a screen has them.
  ff('-f', 'lavfi', '-i', 'rgbtestsrc=s=320x180:r=1:d=5', '-vf', "select='eq(n,0)+eq(n,3)+eq(n,4)'", '-fps_mode', 'vfr', ...h264, at('screen.mov'));
  fs.writeFileSync(at('none.mov'), fs.readFileSync(at('whole.mov')).subarray(0, 20000));
  broken(at('half.mov'), 0.5); broken(at('gone.mov'), 0);
  d = await startTestDaemon('damaged-daemon');
  assert.equal((await ownerPost(d, 'ingest', { project: 'film', folder, title: 'Film' })).status, 201);
  await waitFor(() => d.store.jobFor('scan', folder, 'film')?.status === 'done' && !d.store.listJobs({ project: 'film', limit: 1e4 }).some((j) => ['queued', 'running'].includes(j.status)), { timeoutMs: 150000 }).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(d.store.listJobs({ project: "film", limit: 1e4 }).filter((j) => ["queued", "running"].includes(j.status)).map((j) => [j.kind, j.status, d.ingest.waitNote()]))}`); });
  for (const n of ['whole', 'half', 'gone', 'screen']) id[n] = stored(`${n}.mov`);
});
after(() => d?.stop());

test('where a clip has no picture for long is measured, and what is short is left alone', () => {
  const at = (n, from = 0) => Array.from({ length: n }, (_, i) => from + i / 30);
  assert.deepEqual(gapsIn(at(180), { duration: 6, fps: 30 }), []);
  assert.deepEqual(gapsIn(at(90), { duration: 6, fps: 30 }), [[3, 6]]);
  assert.deepEqual(gapsIn([...at(30), ...at(60, 4)], { duration: 6, fps: 30 }), [[1, 4]]);
  assert.deepEqual(gapsIn([...at(90), ...at(80, 3.3)], { duration: 6, fps: 30 }), []);
});

test('a clip of which nothing can be read and one with seconds missing are told apart from whole ones', () => {
  const all = damagedIn(d.store, 'film');
  assert.deepEqual([...all.keys()].sort(), [id.gone, id.half].sort());
  assert.deepEqual(all.get(id.gone), { all: 'picture' });
  const { spans: [[from, to], ...more], of_s } = all.get(id.half);
  assert.ok(from > 0.9 && from < 5 && to === 6 && !more.length && of_s === 6, JSON.stringify(all.get(id.half)));
});

test('Settings, the list of clips and the record of each say it, and what puts it right', async () => {
  const f = (await boardGet(d, '/api/board/folders?project=film')).json.folders.find((x) => x.path === folder).ingest;
  const p = f.problems.find((x) => x.why === 'damaged');
  assert.deepEqual([f.state, p.row, p.fix, [...p.names].sort()], ['partly', '3 files damaged', 'Fetch them again and put them in their place.', ['gone.mov', 'half.mov', 'none.mov']]);
  const { bits, clips } = (await boardGet(d, '/api/board/media?project=film&index=1')).json;
  const says = (x) => ((clips.find((c) => c[0] === x)[3] >> bits.indexOf('damaged')) & 1) === 1;
  assert.deepEqual(['whole', 'half', 'gone', 'screen'].map((n) => says(id[n])), [false, true, true, false]);
  assert.deepEqual((await boardGet(d, `/api/board/asset/${id.gone}/record?project=film`)).json.damaged, { all: 'picture' });
});

test('an agent is told, and is offered nothing that cannot be read', async () => {
  const found = queryFootage(d.store, 'film', { view: 'ranges' });
  assert.ok(!found.matches.some((m) => m.asset === id.gone));
  const half = found.matches.filter((m) => m.asset === id.half);
  assert.ok(half.length && half.every((m) => m.to_s < 5), JSON.stringify(half.map((m) => [m.from_s, m.to_s])));
  assert.match(found.damaged, /^2 clips are damaged, and what cannot be read of them is not offered: .*no picture can be read.*Ask the person to fetch those files again\.$/);
  // Asked for itself it is there, with what is wrong.
  const token = await mint(d, 'lane-a', ['read']);
  const read = await tool(d, token, 'read', { uri: `cut0://asset/${id.gone}` });
  assert.match(JSON.stringify(read), /The file is damaged: no picture can be read\. Fetch the file again and put it in its place\./);
  const page = await footageIn(d.store, 'film', folder);
  assert.match(page.line, /damaged: The file is damaged: no picture from [\d.]+ to 6 s\. Fetch the file again/);
  assert.match(page.line, /2 clips are damaged.*gone\.mov \(no picture can be read\)/);
  // Laid it is refused with the reason, and of the other no broken second is used.
  const know = knowledge(d.store, 'film', filesIn(d.store, 'film', folder), { reader: createGraphDoor({ store: d.store }).reader() });
  assert.match(know.clip('gone').problem, /^gone\.mov cannot be used\. The file is damaged/);
  assert.ok(know.clip('half').clip.limits.some(([, b]) => b === 6));
  assert.equal(know.clip('whole').problem, undefined);
});

test('a clip that an older cut0 measured without looking where its pictures are missing is measured once more, once', () => {
  const { store } = d; const local = (_, asset) => store.assetPaths(asset, 'film')[0].path;
  const { backfillDamage } = createBackfills({ store, localFile: local }, { wakeAll() {} });
  assert.equal(backfillDamage(), 0);
  store.db.prepare("UPDATE main.observations SET name = 'older' WHERE name = 'picture.damage'").run();
  assert.equal(backfillDamage(), 1);
  const job = store.jobFor('motion', id.half, 'film'); assert.equal(job.data.gaps, true);
  store.finishJob(job.id, 'done', { note: 'as before' });
  assert.equal(backfillDamage(), 0);
});
