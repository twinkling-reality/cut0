import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openStore } from '../src/store.mjs';
import { queryFootageAsync, parseFootageQuery, analyzersOfProject, parseAnalyzersQuery } from '../src/footage-analysis.mjs';
import {
  SIGLIP2_DIM,
  SIGLIP2_MODEL,
  encodeFloat32ToFloat16Buf,
  decodeFloat16BufInto,
  upsertVisualEmbeddings,
  visualEmbeddingStats,
  searchVisualEmbeddings,
  embedMediaKeyframes,
  encodeVisualQuery,
  siglipAvailable,
  closeVisualWorkers,
} from '../src/visual-search.mjs';

function makeTempDir(prefix = 'cut0-vis-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function unitVec(seed, dim = SIGLIP2_DIM) {
  const v = new Float32Array(dim);
  let s = seed >>> 0;
  let norm2 = 0;
  for (let i = 0; i < dim; i++) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    const x = (s / 0xffffffff) * 2 - 1;
    v[i] = x;
    norm2 += x * x;
  }
  const inv = 1 / Math.sqrt(norm2);
  for (let i = 0; i < dim; i++) v[i] *= inv;
  return v;
}

const AGENT_READER = Object.freeze({ owner: false, seen: (_p, cls) => cls === 'D', speechSeen: () => false, shown: () => true });
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });

test('float16 roundtrip preserves unit vectors within 1e-3', () => {
  const v = unitVec(42);
  const buf = encodeFloat32ToFloat16Buf(v);
  assert.equal(buf.length, SIGLIP2_DIM * 2);
  const dec = new Float32Array(SIGLIP2_DIM);
  decodeFloat16BufInto(buf, dec, 0, SIGLIP2_DIM);
  let dot = 0;
  for (let i = 0; i < SIGLIP2_DIM; i++) dot += v[i] * dec[i];
  assert.ok(dot > 0.9999, `expected cosine > 0.9999, got ${dot}`);
});

test('visual_embeddings storage, cosine ranking, hold filtering, and compound queryFootageAsync', async () => {
  const dir = makeTempDir();
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    const actor = { actor: 'lead', type: 'agent' };
    const ext = { actor: 'cut0.probe', type: 'extractor', tool: 'ffprobe', version: 'test' };
    store.createProject(actor, { id: 'proj', title: 'Visual Search Test' });

    const aBlue = 'a0000000000000011';
    const aGreen = 'a0000000000000022';
    const aHeld = 'a0000000000000033';
    for (const [id, name] of [[aBlue, 'blue.mp4'], [aGreen, 'green.mp4'], [aHeld, 'held.mp4']]) {
      store.recordAsset(ext, 'proj', { id, path: path.join(dir, name), type: 'video', probe: { duration: 6, width: 1280, height: 720, rate: '24/1' } });
    }

    // Whole hold on aHeld, partial hold [0, 2.5] on aBlue.
    const hb = store.ownerBegin([
      { op: 'hold', asset: aHeld, hold: true },
      { op: 'hold', asset: aBlue, hold: [[0, 2.5]] },
    ]);
    store.ownerFinish(hb);

    const vBlue = unitVec(101);
    const vGreen = unitVec(202);
    const vOther = unitVec(303);

    upsertVisualEmbeddings(store, 'proj', aBlue, [
      { t: 1.0, vec: vBlue }, // inside partial hold [0, 2.5]
      { t: 4.5, vec: vBlue }, // unheld!
    ]);
    upsertVisualEmbeddings(store, 'proj', aGreen, [
      { t: 2.0, vec: vGreen },
      { t: 4.0, vec: vOther },
    ]);
    upsertVisualEmbeddings(store, 'proj', aHeld, [
      { t: 1.0, vec: vBlue }, // whole held asset!
    ]);

    const stats = visualEmbeddingStats(store, 'proj');
    assert.equal(stats.frames, 5);
    assert.equal(stats.assets, 3);
    assert.equal(stats.model, SIGLIP2_MODEL);

    // Search for vBlue as agent: aHeld MUST be excluded, aBlue@1.0 MUST be excluded, aBlue@4.5 MUST rank #1!
    const hits = searchVisualEmbeddings(store, 'proj', vBlue, { reader: AGENT_READER });
    assert.equal(hits.hitsByAsset.has(aHeld), false, 'whole held asset must be filtered out');
    const blueHit = hits.hitsByAsset.get(aBlue);
    assert.ok(blueHit, 'unheld range of aBlue must match');
    assert.equal(blueHit.frames.length, 1, 'held frame at 1.0s must be excluded');
    assert.equal(blueHit.peakT, 4.5);
    assert.ok(blueHit.bestScore > 0.99);

    // End-to-end queryFootageAsync with visual_q + synthetic queryVec
    const res = await queryFootageAsync(
      store,
      'proj',
      parseFootageQuery(new URLSearchParams('visual_q=blue+sky&limit=5')),
      AGENT_READER,
      { queryVec: vBlue },
    );
    assert.ok(res.count >= 1);
    assert.equal(res.matches[0].asset, aBlue);
    assert.ok(res.matches[0].visual_score > 0.99);
    assert.equal(res.matches[0].measurements.visual_search.peak_t, 4.5);
    assert.ok(res.matches[0].from_s >= 2.5, 'matched range respects partial hold');
    assert.ok(res.matches.every((m) => m.asset !== aHeld), 'held asset never returned');
    assert.equal(res.looked, 'Looked through the pictures of 2 clips.', 'a search of the pictures says of how many');

    // Analyzers view exposes visual_embeddings count
    const an = analyzersOfProject(store, 'proj', parseAnalyzersQuery(new URLSearchParams('')), OWNER_READER);
    assert.equal(an.visual_embeddings.frames, 5);

    // Chain + view rebuild integrity
    assert.equal(store.verifyChain().ok, true);
    assert.deepEqual(store.rebuildViews().changed, []);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('end-to-end local SigLIP 2 ONNX vision + text search ranks matching synthetic videos', async (t) => {
  const modelsDir = process.env.CUT0_TEST_SIGLIP;
  if (!modelsDir) {
    t.skip('CUT0_TEST_SIGLIP names no folder with the SigLIP 2 ONNX models');
    return;
  }
  assert.equal(siglipAvailable(modelsDir), true, 'the folder CUT0_TEST_SIGLIP names holds the models');
  const dir = makeTempDir('cut0-siglip2-e2e-');
  const blueVid = path.join(dir, 'blue.mp4');
  const redVid = path.join(dir, 'red.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x4696F0:s=384x384:d=2:r=12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', blueVid]);
  execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xDC2323:s=384x384:d=2:r=12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', redVid]);

  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    const actor = { actor: 'lead', type: 'agent' };
    const ext = { actor: 'cut0.probe', type: 'extractor', tool: 'ffprobe', version: 'test' };
    store.createProject(actor, { id: 'vis', title: 'SigLIP2 E2E' });
    const aBlue = 'a1111111111111111';
    const aRed = 'a2222222222222222';
    store.recordAsset(ext, 'vis', { id: aBlue, path: blueVid, type: 'video', probe: { duration: 2, width: 384, height: 384, rate: '12/1' } });
    store.recordAsset(ext, 'vis', { id: aRed, path: redVid, type: 'video', probe: { duration: 2, width: 384, height: 384, rate: '12/1' } });

    const eb = await embedMediaKeyframes(blueVid, { modelsDir, timestamps: [0.5], batchSize: 1, threads: 8 });
    const er = await embedMediaKeyframes(redVid, { modelsDir, timestamps: [0.5], batchSize: 1, threads: 8 });
    upsertVisualEmbeddings(store, 'vis', aBlue, eb.frames, { model: eb.model, dim: eb.dim });
    upsertVisualEmbeddings(store, 'vis', aRed, er.frames, { model: er.model, dim: er.dim });

    // Warm text encoder & run semantic queries
    const qBlue = await queryFootageAsync(store, 'vis', parseFootageQuery(new URLSearchParams('visual_q=a+solid+blue+sky&view=clips')), OWNER_READER, { modelsDir });
    assert.equal(qBlue.matches[0].asset, aBlue, 'blue sky query ranks blue video #1');

    const qRed = await queryFootageAsync(store, 'vis', parseFootageQuery(new URLSearchParams('visual_q=bright+red+color&view=clips')), OWNER_READER, { modelsDir });
    assert.equal(qRed.matches[0].asset, aRed, 'bright red query ranks red video #1');
    assert.ok(qRed.visual_search.search_ms < 25, `expected millisecond search, got ${qRed.visual_search.search_ms}ms`);
  } finally {
    closeVisualWorkers();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
