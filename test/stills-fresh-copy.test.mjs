import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, request, board, boardGet, ownerPost, bearer } from './helpers.mjs';
import { makeLibrary, IDS } from './fcp-library.mjs';
import { mediaAssetId, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor } from '../src/store.mjs';

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true, mode: 0o700 });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const a = path.join(src, e.name);
    const b = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(a, b);
    else if (e.isFile()) fs.copyFileSync(a, b);
  }
}

test('fresh copy of a data folder draws stills and serves media even after views rebuild and legacy backup reads without placement files', async () => {
  const dir = tmpDir('fresh-copy');
  const origMediaDir = path.join(dir, 'orig-footage');
  const media = await makeMedia(origMediaDir, ['clip2398.mov', 'clip30.mp4', 'still.jpg']);
  const files = { m1: media['clip2398.mov'], m2: media['clip30.mp4'], still: media['still.jpg'] };
  const ids = {};
  for (const [k, f] of Object.entries(files)) ids[k] = (await contentId(f)).id;
  const live = makeLibrary(path.join(dir, 'Orig.fcpbundle'), { media: files });

  const origData = path.join(dir, 'orig-data');
  const origKeys = path.join(dir, 'orig-keys');
  const d1 = await startTestDaemon('fresh-copy-1', { dataDir: origData, keyDir: origKeys });
  const seq = sequenceAssetId(IDS.project);
  const libM1 = mediaAssetId(IDS.m1);
  try {
    const imp = await request(`http://127.0.0.1:${d1.port}/api/import/fcp`, {
      method: 'POST', headers: bearer(d1.leadToken), body: { project: 'film', bundle: live },
    });
    assert.equal(imp.status, 201, imp.text);
    await d1.ingest.idle();

    // Confirm proxies were generated under origData/proxies.
    const a1 = d1.store.getAsset(ids.m1);
    assert.equal(a1.media?.status, 'ready');
    assert.ok(String(a1.media?.serve ?? '').startsWith(origData), `expected origData path in log, got ${a1.media?.serve}`);

    // Simulate a legacy database-only backup run already in the log whose placements carry sources
    // only (empty files[] and zero fcp.file observations in that run), just like 16:0x backup reads.
    const env = extractorActor(EXTRACTOR, TOOL, 'legacy-backup-test');
    const backupRun = d1.store.startRun(env, 'film', { params: { library: IDS.library, digest: 'legacy-db-only', files: 0 } });
    d1.store.observe(backupRun, [
      {
        name: 'fcp.sequence', about: { asset: seq, in: null, out: null },
        value: { project: IDS.project, frame_size: [320, 180], fps: 23.976, frame_duration: '1001/24000', duration: 5 },
      },
      {
        name: 'fcp.placement', about: { asset: seq, in: '0', out: '1001/500' },
        value: { item: IDS.c1, kind: 'clip', lane: 0, connected_to: null, sources: [`cut0://range/${libM1}/1001/500-1001/250`], roles: [], enabled: true },
      },
    ]);

    const choose = await ownerPost(d1, 'film', { project: 'film', sequences: [seq] });
    assert.equal(choose.status, 201, choose.text);
  } finally {
    await d1.stop();
  }

  // Make a fresh copy (without previews/stills cache, copying db + proxies + posters + store + keys).
  const copyData = path.join(dir, 'copy-data');
  const copyKeys = path.join(dir, 'copy-keys');
  fs.mkdirSync(copyData, { recursive: true, mode: 0o700 });
  fs.copyFileSync(path.join(origData, 'cut0.db'), path.join(copyData, 'cut0.db'));
  for (const sub of ['proxies', 'posters', 'store']) {
    if (fs.existsSync(path.join(origData, sub))) copyTree(path.join(origData, sub), path.join(copyData, sub));
  }
  copyTree(origKeys, copyKeys);

  // Remove original footage AND original dataDir so the copy must be 100% self-sufficient.
  fs.rmSync(origMediaDir, { recursive: true, force: true });
  fs.rmSync(origData, { recursive: true, force: true });

  const d2 = await startTestDaemon('fresh-copy-2', { dataDir: copyData, keyDir: copyKeys, verifyFull: true });
  try {
    // Request stills for the sequence (whose newest run had NO v.files) and for the asset directly.
    const st = await request(`http://127.0.0.1:${d2.port}/api/board/stills`, {
      method: 'POST',
      headers: board(d2),
      body: {
        stills: [
          { project: 'film', recipe: 'range', of: { asset: seq, in: 0, out: 2 } },
          { project: 'film', recipe: 'range', of: { asset: ids.m1, in: 0, out: 2 } },
        ],
      },
    });
    assert.equal(st.status, 200, st.text);
    for (let i = 0; i < 2; i++) {
      let item = st.json.stills[i];
      if (item.status === 'pending') {
        await d2.previews.idle();
        const again = await request(`http://127.0.0.1:${d2.port}/api/board/stills`, {
          method: 'POST', headers: board(d2),
          body: { stills: [{ project: 'film', recipe: 'range', of: { asset: i === 0 ? seq : ids.m1, in: 0, out: 2 } }] },
        });
        item = again.json.stills[0];
      }
      assert.equal(item.status, 'ready', `still ${i} on fresh copy failed: ${JSON.stringify(item)}`);
      assert.ok(item.url && item.width > 0 && item.height > 0);
      const img = await boardGet(d2, item.url);
      assert.equal(img.status, 200);
      assert.equal(img.body[0], 0xff);
      assert.equal(img.body[1], 0xd8);
    }

    // Asset file and poster serving also work on the fresh copy without --footage.
    assert.equal((await boardGet(d2, `/media/asset/${ids.m1}/file`)).status, 200);
    assert.equal((await boardGet(d2, `/media/asset/${ids.m1}/poster`)).status, 200);

    // Adversarial: holding the library asset id also blocks stills resolved via fcp.file fallback.
    const holdLib = await ownerPost(d2, 'hold', { project: 'film', asset: libM1, hold: true });
    assert.equal(holdLib.status, 201, holdLib.text);
    const heldStill = await request(`http://127.0.0.1:${d2.port}/api/board/stills`, {
      method: 'POST', headers: board(d2),
      body: { stills: [{ project: 'film', recipe: 'range', of: { asset: seq, in: 0, out: 2 } }] },
    });
    assert.equal(heldStill.status, 200);
    assert.equal(heldStill.json.stills[0].status, 'none');
    assert.equal(heldStill.json.stills[0].why, 'held');

    // Release library asset hold, then plant a symlink inside copyData/proxies pointing outside: must be refused.
    assert.equal((await ownerPost(d2, 'release', { project: 'film', asset: libM1 })).status, 201);
    const outside = path.join(dir, 'outside.mp4');
    fs.writeFileSync(outside, 'not a proxy');
    const m1Rec = d2.store.getAsset(ids.m1);
    const proxyName = path.basename(m1Rec.media.serve);
    const copyProxy = path.join(copyData, 'proxies', proxyName);
    fs.rmSync(copyProxy, { force: true });
    fs.symlinkSync(outside, copyProxy);
    const symFile = await boardGet(d2, `/media/asset/${ids.m1}/file`);
    assert.ok(symFile.status === 403 || symFile.status === 404, `symlink proxy must be refused, got ${symFile.status}`);
  } finally {
    await d2.stop();
  }
});
