import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, request, board, boardGet, ownerPost, bearer, mint } from './helpers.mjs';
import { makeLibrary, IDS } from './fcp-library.mjs';
import { mediaAssetId, sequenceAssetId } from '../src/fcp/connector.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';

test('library import auto-ingests played clips not yet in cut0, ties existing ones, and exposes file across reads', async () => {
  const dir = tmpDir('fcp-auto-ingest');
  const media = await makeMedia(path.join(dir, 'media'), ['clip2398.mov', 'clip30.mp4', 'still.jpg']);
  const files = { m1: media['clip2398.mov'], m2: media['clip30.mp4'], still: media['still.jpg'] };
  const ids = {};
  for (const [k, f] of Object.entries(files)) ids[k] = (await contentId(f)).id;

  const live = makeLibrary(path.join(dir, 'Live', 'Reel.fcpbundle'), { media: files });
  const d = await startTestDaemon('fcp-auto-ingest-d');
  try {
    // Pre-ingest m1 only; m2 is played by the project but not ingested yet; still is unplayed.
    d.store.createProject(DAEMON, { id: 'reel' });
    d.store.addFolder(DAEMON, 'reel', { path: path.join(dir, 'media') });
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'reel', { id: ids.m1, path: files.m1, type: 'video', probe: { duration: 3 } });

    const imp = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, {
      method: 'POST', headers: bearer(d.leadToken), body: { project: 'reel', bundle: live },
    });
    assert.equal(imp.status, 201, imp.text);
    assert.deepEqual(imp.json.files, { found: 3, missing: 0, read: 3, ingested: 3 });
    await d.ingest.idle();

    // m2 is now in sources=files, has a full asset record, and serves its file and poster.
    const rec2 = await boardGet(d, `/api/board/asset/${ids.m2}/record?project=reel`);
    assert.equal(rec2.status, 200, rec2.text);
    assert.equal(rec2.json.file, ids.m2);
    assert.equal(rec2.json.asset.status, 'ready');
    const fileRes = await boardGet(d, `/media/asset/${ids.m2}/file`);
    assert.equal(fileRes.status, 200);
    const posterRes = await boardGet(d, `/media/asset/${ids.m2}/poster`);
    assert.equal(posterRes.status, 200);

    // Media read reports file: <asset id> | null for both files and library sources.
    const mFiles = await boardGet(d, '/api/board/media?project=reel&sources=files');
    assert.equal(mFiles.status, 200);
    const byFileId = new Map(mFiles.json.assets.map((a) => [a.id, a]));
    assert.equal(byFileId.get(ids.m1)?.file, ids.m1);
    assert.equal(byFileId.get(ids.m2)?.file, ids.m2);

    const mLib = await boardGet(d, '/api/board/media?project=reel&sources=library');
    assert.equal(mLib.status, 200);
    const byLibId = new Map(mLib.json.assets.map((a) => [a.id, a]));
    assert.equal(byLibId.get(mediaAssetId(IDS.m1))?.file, ids.m1);
    assert.equal(byLibId.get(mediaAssetId(IDS.m2))?.file, ids.m2);
    assert.equal(byLibId.get(mediaAssetId(IDS.still))?.file, ids.still, 'library still is auto-ingested and linked to its file');

    const libRec = await boardGet(d, `/api/board/asset/${mediaAssetId(IDS.m2)}/record?project=reel`);
    assert.equal(libRec.status, 200);
    assert.equal(libRec.json.file, ids.m2);

    // Choose film and inspect GET /api/board/scene and agent cut0://scene for file and hold isolation.
    const seq = sequenceAssetId(IDS.project);
    const choose = await ownerPost(d, 'film', { project: 'reel', sequences: [seq] });
    assert.equal(choose.status, 201, choose.text);
    const scOwner = await boardGet(d, '/api/board/scene?project=reel');
    assert.equal(scOwner.status, 200, scOwner.text);
    const clipRanges = scOwner.json.ranges.filter((r) => r.kind === 'clip');
    assert.ok(clipRanges.length >= 2);
    assert.ok(clipRanges.some((r) => r.file === ids.m1));
    assert.ok(clipRanges.some((r) => r.file === ids.m2));

    // Hold m2: agent scene read must withhold the range and never leak file id.
    const holdRes = await ownerPost(d, 'hold', { project: 'reel', asset: ids.m2, hold: true });
    assert.equal(holdRes.status, 201, holdRes.text);
    const lane = await mint(d, 'lane-s', ['read']);
    const scAgent = await request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent('cut0://scene/reel/film')}`, { headers: bearer(lane) });
    assert.equal(scAgent.status, 200, scAgent.text);
    assert.ok(!scAgent.text.includes(ids.m2), 'held file id must not leak in agent scene read');
    assert.ok(scAgent.json.ranges.some((r) => r.withheld));
  } finally {
    await d.stop();
  }
});

test('database-only backup reads preserve prior fcp.file links and leaf symlinks only resolve inside approved roots', async () => {
  const dir = tmpDir('fcp-backup-links');
  const media = await makeMedia(path.join(dir, 'approved'), ['clip2398.mov', 'clip30.mp4', 'still.jpg']);
  const secretDir = path.join(dir, 'outside-secret');
  fs.mkdirSync(secretDir, { recursive: true });
  const secretCopy = path.join(secretDir, 'clip30.mp4');
  fs.copyFileSync(media['clip30.mp4'], secretCopy);

  const id1 = (await contentId(media['clip2398.mov'])).id;
  const id2 = (await contentId(media['clip30.mp4'])).id;

  // Live bundle with m1 as a leaf symlink to approved/ and m2 as a leaf symlink to outside-secret/.
  const live = makeLibrary(path.join(dir, 'SymLib.fcpbundle'), { media: { m1: media['clip2398.mov'], m2: media['clip30.mp4'], still: media['still.jpg'] } });
  const om = path.join(live, 'Event 1', 'Original Media');
  fs.rmSync(path.join(om, 'm1.mov'), { force: true });
  fs.rmSync(path.join(om, 'm2.mp4'), { force: true });
  fs.symlinkSync(media['clip2398.mov'], path.join(om, 'm1.mov'));
  fs.symlinkSync(secretCopy, path.join(om, 'm2.mp4'));

  // Database-only automatic backup (FFMediaRep rows present in DB, no Original Media folder on disk).
  const backupsRoot = path.join(dir, 'Backups');
  const backupDir = makeLibrary(path.join(backupsRoot, 'Lib', '20261216_1600_EST.fcpbundle'), {
    backupDate: '2026-12-16T21:00:00Z',
    media: { m1: media['clip2398.mov'], m2: media['clip30.mp4'], still: media['still.jpg'] },
    v2: true,
  });
  fs.rmSync(path.join(backupDir, 'Event 1', 'Original Media'), { recursive: true, force: true });

  const d = await startTestDaemon('fcp-backup-links-d', { footage: [path.join(dir, 'approved')], fcpWait: { quiet: 0, settle: 0 } });
  try {
    const imp1 = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, {
      method: 'POST', headers: bearer(d.leadToken), body: { project: 'links', bundle: live },
    });
    assert.equal(imp1.status, 201, imp1.text);
    // m1 (symlink inside approved footage) and still (regular file inside bundle) are found; m2 (symlink outside approved roots) is refused.
    assert.equal(imp1.json.files.found, 2);
    assert.equal(imp1.json.files.missing, 1);
    assert.equal(d.store.inProject('links', id1), true, 'approved symlink target ingested');
    assert.equal(d.store.inProject('links', id2), false, 'unapproved symlink target must never be resolved or ingested');

    // Now read a database-only backup (no Original Media directory): prior fcp.file links carry forward!
    const imp2 = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, {
      method: 'POST', headers: bearer(d.leadToken), body: { project: 'links', backups: { root: backupsRoot, library: 'Lib' } },
    });
    assert.equal(imp2.status, 201, imp2.text);
    assert.ok(imp2.json.files.found >= 2, `expected carried fcp.file links on db-only backup, got ${JSON.stringify(imp2.json.files)}`);
    await d.ingest.idle();
    const seq = sequenceAssetId(IDS.project);
    const choose = await ownerPost(d, 'film', { project: 'links', sequences: [seq] });
    assert.equal(choose.status, 201, choose.text);
    const sc = await boardGet(d, '/api/board/scene?project=links');
    assert.equal(sc.status, 200);
    assert.ok(sc.json.ranges.some((r) => r.file === id1), 'carried link survives database-only backup read');
  } finally {
    await d.stop();
  }
});

test('upgraded unchanged library still ingests played clips that were previously missing from cut0', async () => {
  const dir = tmpDir('fcp-unchanged-ingest');
  const media = await makeMedia(path.join(dir, 'media'), ['clip2398.mov', 'clip30.mp4', 'still.jpg']);
  const files = { m1: media['clip2398.mov'], m2: media['clip30.mp4'], still: media['still.jpg'] };
  const ids = {};
  for (const [k, f] of Object.entries(files)) ids[k] = (await contentId(f)).id;
  const live = makeLibrary(path.join(dir, 'Upgraded.fcpbundle'), { media: files });

  const d = await startTestDaemon('fcp-unchanged-d');
  try {
    // First import ingests m1 and m2.
    const first = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, {
      method: 'POST', headers: bearer(d.leadToken), body: { project: 'up', bundle: live },
    });
    assert.equal(first.status, 201, first.text);
    assert.equal(first.json.files.ingested, 3);

    // Simulate a legacy DB where m2 had fcp.file from an older run but was never in asset_paths of 'up'.
    d.store.db.prepare('DELETE FROM asset_paths WHERE project = ? AND asset = ?').run('up', ids.m2);
    assert.equal(d.store.inProject('up', ids.m2), false);

    // Re-importing the unchanged library ingests missing m2 without rewriting FCP observations.
    const second = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, {
      method: 'POST', headers: bearer(d.leadToken), body: { project: 'up', bundle: live },
    });
    assert.equal(second.status, 201, second.text);
    assert.equal(second.json.unchanged, true);
    assert.equal(d.store.inProject('up', ids.m2), true, 'missing played clip ingested even on unchanged library');
    await d.ingest.idle();
  } finally {
    await d.stop();
  }
});
