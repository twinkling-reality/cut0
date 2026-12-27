// The room cut0 takes: playback copies that nobody plays are put away and made again when their clip is opened, by
// whoever opens it; never the copy of a clip with something held back, or of one whose own file is not here. And what
// Settings says of the room, and frees.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { boardGet, mint, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { contentId, run, inputOf } from '../src/media.mjs';

const DAY = 24 * 3600 * 1000;
let dir;
let d;
const ids = {};
const files = {};
const copy = (k) => path.join(d.dataDir, 'proxies', `${ids[k]}.mp4`);
const there = (k) => fs.existsSync(copy(k));
// As if the copy was last played so many days ago.
const played = (k, days) => { const st = fs.statSync(copy(k)); fs.utimesSync(copy(k), (Date.now() - days * DAY) / 1000, st.mtimeMs / 1000); };
const file = (k, headers = {}) => boardGet(d, `/media/asset/${ids[k]}/file`, headers);
const ok = (r, status = 200) => { assert.equal(r.status, status, r.text); return r.json; };

before(async () => {
  dir = tmpDir('space');
  const folder = path.join(dir, 'Footage');
  fs.mkdirSync(folder, { recursive: true });
  // Clips a browser cannot play as they are, each another picture.
  for (const [i, k] of ['one', 'two', 'three', 'plain'].entries()) {
    files[k] = path.join(folder, `${k}.${k === 'plain' ? 'mp4' : 'mov'}`);
    await promisify(execFile)('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=320x180:rate=30:duration=${2 + i}`, '-f', 'lavfi', '-i', `sine=frequency=${300 + 100 * i}:duration=${2 + i}`,
      ...(k === 'plain' ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-movflags', '+faststart'] : ['-c:v', 'mpeg4', '-c:a', 'pcm_s16le']), '-shortest', files[k]]);
    ids[k] = (await contentId(files[k])).id;
  }
  d = await startTestDaemon('space', { dataDir: path.join(dir, 'data'), backup: false });
  ok(await tool(d, d.leadToken, 'ingest', { project: 'quay', folder, title: 'Quay' }));
  await d.ingest.idle();
  for (const k of ['one', 'two', 'three']) assert.ok(there(k), `${k} has a copy`);
  assert.equal(there('plain'), false);
});
after(async () => { await d?.stop(); });

test('a copy not played for 30 days goes, and opening its clip makes the same one again', async () => {
  const was = (await file('one')).status;
  assert.equal(was, 200);
  const bytes = fs.statSync(copy('one')).size;
  const events = () => d.store.db.prepare('SELECT max(id) AS id FROM events').get().id;
  const before = events();
  played('one', 31);
  played('two', 29);
  assert.equal(d.copies.putAway().copies, 1);
  assert.deepEqual([there('one'), there('two'), there('three')], [false, true, true]);
  // Two at once wait for the one that is made.
  const two = await Promise.all([file('one'), file('one', { range: 'bytes=0-99' })]);
  assert.deepEqual(two.map((r) => r.status), [200, 206]);
  assert.ok(Math.abs(fs.statSync(copy('one')).size - bytes) < bytes / 5);
  assert.equal(d.copies.putAway().copies, 0, 'it counts as played now');
  assert.equal(events(), before, 'nothing of it is in the log');
});

test('playing a clip counts, a step of the analysis only for a week, and the time the copy was made stays', async () => {
  played('two', 29);
  const made = fs.statSync(copy('two')).mtimeMs;
  await file('two');
  const st = fs.statSync(copy('two'));
  assert.ok(Date.now() - st.atimeMs < DAY);
  assert.equal(Math.round(st.mtimeMs), Math.round(made), 'a player goes by it');
  played('three', 40);
  d.copies.putAway();
  await d.copies.here(ids.three, { brief: true });
  assert.ok(there('three'));
  assert.equal(d.copies.old(24 * DAY).length, 0);
  assert.equal(d.copies.old(22 * DAY).length, 1);
  await d.copies.here(ids.three);
  assert.equal(d.copies.old(22 * DAY).length, 0);
});

test('whoever reads a copy that is away has it again: a preview, a still, and a read by its name', async () => {
  played('one', 31);
  d.copies.putAway();
  assert.equal(d.previews.fileFor(ids.one).path, copy('one'), 'it is named as if it were there');
  const { stdout } = await run('ffprobe', ['-v', 'error', ...inputOf(copy('one')), '-show_entries', 'format=duration', '-of', 'csv=p=0']);
  assert.ok(Math.abs(Number(stdout) - 2) < 0.2, stdout);
  played('one', 31);
  d.copies.putAway();
  assert.equal(there('one'), false);
  const lane = await mint(d, 'lane-space');
  const p = ok(await tool(d, lane, 'preview', { project: 'quay', recipe: 'range', of: { asset: ids.one, in: 0, out: 1 } }));
  await d.previews.idle();
  assert.equal(d.previews.request({ id: p.id }, { owner: true, queue: false }).status, 'ready');
  assert.ok(there('one'));
});

test('a copy stays while something in its clip is held back, and while its own file is not here', async () => {
  for (const k of ['one', 'two', 'three']) await d.copies.here(ids[k]);
  ok(await ownerPost(d, 'hold', { project: 'quay', asset: ids.two, hold: [[0.5, 1]] }), 201);
  await d.ingest.idle();
  fs.renameSync(files.three, `${files.three}.away`);
  try {
    for (const k of ['one', 'two', 'three']) if (there(k)) played(k, 60);
    d.copies.putAway();
    assert.deepEqual([there('one'), there('three')], [false, true]);
    assert.equal(d.copies.away(ids.two), false);
    const held = await file('two');
    assert.equal(held.status, 200, 'the copy without what is held still plays');
    // The file of a clip that was put away is gone now too: said, and never waited for without end.
    fs.renameSync(files.one, `${files.one}.away`);
    const gone = await file('one');
    assert.ok(gone.status >= 400, String(gone.status));
    fs.renameSync(`${files.one}.away`, files.one);
    assert.equal((await file('one')).status, 200);
  } finally { fs.renameSync(`${files.three}.away`, files.three); }
});

test('Settings says what takes the room, and frees what was not played today; an agent cannot', async () => {
  for (const k of ['one', 'three']) await d.copies.here(ids[k]);
  played('one', 2);
  const s = ok(await boardGet(d, '/api/board/space'));
  assert.deepEqual(Object.keys(s.bytes), ['copies', 'backups', 'record', 'models', 'old_records', 'rest']);
  assert.equal(s.total, Object.values(s.bytes).reduce((a, b) => a + b, 0));
  assert.ok(s.bytes.copies > 0 && s.bytes.record > 0 && s.free > 0);
  assert.equal(s.can_free.copies, 1);
  assert.equal((await tool(d, await mint(d, 'lane-free'), 'free_space', {})).status, 404);
  ok(await ownerPost(d, 'free_space', {}), 201);
  assert.deepEqual([there('one'), there('three')], [false, true]);
  const now = ok(await boardGet(d, '/api/board/space'));
  assert.equal(now.can_free.copies, 0);
  assert.ok(now.bytes.copies < s.bytes.copies, 'read again after it');
  const e = JSON.parse(d.store.db.prepare("SELECT payload FROM events WHERE kind = 'connector' ORDER BY id DESC LIMIT 1").get().payload);
  assert.deepEqual([e.source, e.copies], ['space', 1]);
});
