// On arrival every clip is read for where its shots end; clips that came in before that are read later, those that play
// in a cut first.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { clipSet, writeClip } from './cut-clips-made.mjs';
import { clipShots } from '../src/clip-cuts.mjs';
import { clipMarks, marksTold } from '../src/clip-marks-told.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

let d; let dir; let truth; const P = 'film';
const idOf = (name) => d.store.db.prepare("SELECT asset FROM asset_paths WHERE path LIKE ?").get(`%/${name}`).asset;
const quiet = () => waitFor(() => { const j = d.store.jobSummary(P); return j.total > 1 && j.idle; }, { timeoutMs: 300000 });

before(async () => {
  dir = tmpDir('ingest-shots'); const folder = path.join(dir, 'footage'); fs.mkdirSync(folder); const set = clipSet(3); const spec = (n) => set.find((x) => x.name === `${n}-3`).spec;
  truth = (await writeClip(path.join(folder, 'edited.mp4'), spec('places'))).truth; await writeClip(path.join(folder, 'one.mp4'), spec('stands'));
  // The same cuts in files that name a camera: as the camera would have written it, and as ffmpeg leaves it.
  const named = ['-movflags', 'use_metadata_tags', '-metadata', 'com.android.manufacturer=Acme', '-metadata', 'com.android.model=Eyes 2']; const from = ['-v', 'error', '-i', path.join(folder, 'edited.mp4'), '-map', '0:v', '-c', 'copy', '-map_metadata', '-1'];
  execFileSync('ffmpeg', [...from, '-fflags', '+bitexact', ...named, path.join(folder, 'camera.mp4')]); execFileSync('ffmpeg', [...from, ...named, path.join(folder, 'camera-cut.mp4')]);
  d = await startTestDaemon('ingest-shots', { dataDir: path.join(dir, 'data') });
  const r = await tool(d, d.leadToken, 'ingest', { project: P, folder, title: 'Film' }); assert.equal(r.status, 200, r.text);
  await quiet();
});
after(async () => { await d?.stop(); });

test('a clip that is edited already has the frames where its shots end, and one that is not says it is one shot', () => {
  const edited = clipShots(d.store.db, P, idOf('edited.mp4')); const one = clipShots(d.store.db, P, idOf('one.mp4'));
  assert.deepEqual(edited.changes.map((c) => [c.kind, c.from]), truth.map((c) => ['cut', c.from]));
  assert.deepEqual(one.changes, []); assert.ok(one.frames > 40);
  const jobs = d.store.listJobs({ project: P, limit: 200 }); const of = (kind) => jobs.filter((j) => j.kind === kind);
  assert.deepEqual(of('shots').map((j) => j.status), ['done', 'done', 'done', 'done']);
  // Nothing that was there before waits for it.
  const ids = new Set(of('shots').map((j) => j.id)); for (const j of jobs) assert.ok(j.kind === 'marks' || !(j.after ?? []).some((x) => ids.has(x)), `${j.kind} waits for it`);
});

test('a clip that its camera wrote is one shot with nothing on it, and is not searched; one that another program wrote after it is', () => {
  const seen = (name) => clipShots(d.store.db, P, idOf(name)); const [own, cut, edited] = ['camera.mp4', 'camera-cut.mp4', 'edited.mp4'].map(seen); const on = (name) => clipMarks(d.store.db, P, idOf(name));
  assert.deepEqual([own.changes, own.flashes, own.frames, own.first_s], [[], [], edited.frames, 0]); assert.ok(Math.abs(own.end_s - edited.end_s) < 0.02 && Math.abs(own.rate - edited.rate) < 0.01, JSON.stringify([own, edited.end_s, edited.rate]));
  assert.deepEqual(cut.changes, edited.changes, 'the name alone is not enough');
  assert.deepEqual(on('camera.mp4'), { every_s: null, looked: null, pictures: [], text: [], logos: [] }); assert.deepEqual(marksTold(on('camera.mp4')), []); assert.ok(on('camera-cut.mp4').looked);
  const notes = Object.fromEntries(d.store.listJobs({ project: P, limit: 200 }).filter((j) => j.ref === idOf('camera.mp4')).map((j) => [j.kind, j.note]));
  assert.deepEqual([notes.shots, notes.marks], ['one shot, as its camera wrote it', 'nothing was put on it, as its camera wrote it']);
});

test('a clip that was searched before cut0 knew that its camera wrote it is asked that once; what was found in any other stays', async () => {
  const { createBackfills } = await import('../src/ingest/backfill.mjs'); const { createIngestContext } = await import('../src/ingest/common.mjs');
  const b = createBackfills(createIngestContext({ store: d.store, dataDir: path.join(dir, 'data'), dirs: {}, log() {}, reads: null }), { wakeAll() {} });
  assert.equal(b.backfillWhose(), 1, 'the one that names a camera and was searched, as another program wrote it'); await quiet(); assert.equal(b.backfillWhose(), 0, 'once');
  const before = clipShots(d.store.db, P, idOf('camera-cut.mp4')); assert.ok(before.changes.length, 'what was found in it stays');
  // An older reading of the file its camera wrote, and of one that names none.
  const searched = (name) => d.store.observe(d.store.startRun(extractorActor('shots', 'ffmpeg, cut0 shots', 'test'), P, { asset: idOf(name), params: { reader: 1 } }), [{ name: 'clip.shots', value: { ...clipShots(d.store.db, P, idOf('edited.mp4')) } }]);
  searched('camera.mp4'); searched('one.mp4'); assert.ok(clipShots(d.store.db, P, idOf('camera.mp4')).changes.length);
  assert.equal(b.backfillWhose(), 1); await quiet();
  assert.deepEqual(clipShots(d.store.db, P, idOf('camera.mp4')).changes, [], 'it is one shot'); assert.ok(clipShots(d.store.db, P, idOf('one.mp4')).changes.length, 'nothing says who wrote this one');
  assert.equal(b.backfillWhose(), 0); d.ingest.remake('shots', P, idOf('one.mp4')); await quiet(); assert.deepEqual(clipShots(d.store.db, P, idOf('one.mp4')).changes, []);
});

test('what is held back is not read of, and an end inside it is told to nobody', async () => {
  const id = idOf('edited.mp4'); const [, second] = truth; const at = second.from / 24;
  d.store.hold(DAEMON, { asset: id, hold: [[at - 0.2, at + 0.2]], project: P });
  const read = d.store.listObservations({ project: P, asset: id, name: 'clip.shots', full: true })[0];
  assert.ok(read, 'the rest of it is still told');
  d.ingest.remake('shots', P, id); await quiet();
  assert.deepEqual(clipShots(d.store.db, P, id).changes.map((c) => c.from), truth.filter((c) => c !== second).map((c) => c.from));
});

test('clips from before are read later, those in a cut first, and none whose file is not here', async () => {
  const data = path.join(dir, 'later'); fs.mkdirSync(data, { recursive: true }); const store = openStore(path.join(data, 'cut0.db')); const E = extractorActor('probe', 'ffprobe', 'test');
  store.createProject(DAEMON, { id: P, title: 'Film' });
  const ids = [1, 2, 3, 4].map((n) => `a${String(n).padStart(16, '0')}`); const file = (n) => path.join(dir, 'footage', n);
  for (const [i, id] of ids.entries()) store.recordAsset(E, P, { id, path: i === 3 ? path.join(dir, 'gone.mp4') : i ? file(`copy-${i}.mp4`) : file('one.mp4'), type: 'video', probe: { type: 'video', duration: 40 - i * 10 } });
  for (const i of [1, 2]) fs.copyFileSync(file('one.mp4'), file(`copy-${i}.mp4`));
  // The first and longest plays in a cut.
  store.observe(store.startRun(extractorActor('fcp', 'made', 'test'), P, {}), [{ name: 'fcp.placement', value: { files: [`cut0://range/${ids[0]}/0-1`] } }]);
  const { createBackfills } = await import('../src/ingest/backfill.mjs'); const { createIngestContext } = await import('../src/ingest/common.mjs');
  const ctx = createIngestContext({ store, dataDir: data, dirs: {}, log() {}, reads: null });
  const b = createBackfills(ctx, { wakeAll() {} });
  // What was put on them is looked at behind that: of the one in a cut first, of the others when all else is done.
  assert.equal(b.backfillMarks(), 3); assert.equal(b.backfillShots(), 3); assert.equal(b.backfillShots(), 0, 'once');
  const order = []; for (let j; (j = store.nextJob());) { order.push(`${j.kind} ${ids.indexOf(j.ref)}`); if (order.length > 8) break; store.db.prepare("UPDATE jobs SET status = 'done' WHERE id = ?").run(j.id); }
  assert.deepEqual([order.slice(0, 2).sort(), order.slice(2)], [['marks 0', 'shots 0'], ['shots 2', 'shots 1', 'marks 2', 'marks 1']], 'the one in a cut, then the shorter ones');
  store.close();
});
