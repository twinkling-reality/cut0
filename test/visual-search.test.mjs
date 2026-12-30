import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openStore } from '../src/store.mjs';
import { findOnnxPython } from '../src/extract.mjs';
import { visionThreads } from '../src/visual-search.mjs';
import { queryFootageAsync, parseFootageQuery, analyzersOfProject, parseAnalyzersQuery } from '../src/footage-analysis.mjs';
import {
  SIGLIP2_DIM,
  SIGLIP2_MODEL,
  encodeFloat32ToFloat16Buf,
  decodeFloat16BufInto,
  encodeFloat32ToInt8Buf,
  decodeInt8BufInto,
  decodeEmbeddingBufInto,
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

// How well the clips are known is in every such answer (known.mjs), and has tests of its own (known.test.mjs).
const KNOWN = / Known of [^.]*\./;

test('on a Mac with more to do than cores the look at pictures takes few of them, and does not go back and forth', () => {
  const all = visionThreads(0, 10); const few = visionThreads(11, 10); assert.ok(few <= 2 && few <= all);
  assert.equal(visionThreads(8, 10), few, 'not yet room again'); assert.equal(visionThreads(5, 10), all); assert.equal(visionThreads(8, 10), all, 'not yet too much');
});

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

test('int8 roundtrip, mixed float16 + int8 search, and 4 KB page size on new DBs', () => {
  const v = unitVec(77);
  const buf = encodeFloat32ToInt8Buf(v);
  assert.equal(buf.length, SIGLIP2_DIM + 4);
  const dec = new Float32Array(SIGLIP2_DIM);
  decodeInt8BufInto(buf, dec, 0, SIGLIP2_DIM);
  let dot = 0;
  let mae = 0;
  for (let i = 0; i < SIGLIP2_DIM; i++) { dot += v[i] * dec[i]; mae += Math.abs(v[i] - dec[i]); }
  mae /= SIGLIP2_DIM;
  assert.ok(dot > 0.999, `expected cosine > 0.999, got ${dot}`);
  assert.ok(mae < 0.002, `expected MAE < 0.002, got ${mae}`);

  // decodeEmbeddingBufInto handles both int8 and legacy float16 buffers cleanly.
  const f16 = encodeFloat32ToFloat16Buf(v);
  const decF16 = new Float32Array(SIGLIP2_DIM);
  assert.equal(decodeEmbeddingBufInto(buf, dec, 0, SIGLIP2_DIM), true);
  assert.equal(decodeEmbeddingBufInto(f16, decF16, 0, SIGLIP2_DIM), true);

  // Mixed int8 and legacy float16 rows coexist and rank accurately in the same table.
  const dir = makeTempDir('cut0-int8-mix-');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    assert.equal(store.db.prepare('PRAGMA page_size').get().page_size, 4096);
    const actor = { actor: 'lead', type: 'agent' };
    const ext = { actor: 'cut0.probe', type: 'extractor', tool: 'ffprobe', version: 'test' };
    store.createProject(actor, { id: 'mix', title: 'Mixed' });
    const a1 = 'a1000000000000001';
    const a2 = 'a1000000000000002';
    for (const id of [a1, a2]) store.recordAsset(ext, 'mix', { id, path: path.join(dir, `${id}.mp4`), type: 'video', probe: { duration: 4, width: 640, height: 360, rate: '24/1' } });
    const v1 = unitVec(11);
    const v2 = unitVec(22);
    upsertVisualEmbeddings(store, 'mix', a1, [{ t: 1.0, vec: v1 }]);
    upsertVisualEmbeddings(store, 'mix', a2, [{ t: 1.0, vec: encodeFloat32ToFloat16Buf(v2) }]);
    const stats = visualEmbeddingStats(store, 'mix');
    assert.equal(stats.frames, 2);
    assert.equal(stats.bytes, (SIGLIP2_DIM + 4) + (SIGLIP2_DIM * 2));
    assert.equal(searchVisualEmbeddings(store, 'mix', v1, { reader: OWNER_READER }).topFrames[0].asset, a1);
    assert.equal(searchVisualEmbeddings(store, 'mix', v2, { reader: OWNER_READER }).topFrames[0].asset, a2);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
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
    assert.equal(res.looked, 'Searched the pictures of 2 clips. Known of 2 clips: seen in stills 0, seen in motion 0, words not listened to yet, confirmed by a person 0.', 'a search of the pictures says of how many');
    const scan = store.enqueueJob({ project: 'proj', ref: '/made-up/more', kind: 'scan' });
    const early = await queryFootageAsync(store, 'proj', parseFootageQuery(new URLSearchParams('visual_q=blue+sky&limit=5')), AGENT_READER, { queryVec: vBlue });
    assert.equal(early.looked.replace(KNOWN, ''), 'Searched the pictures of 2 clips. cut0 is still finding clips in a folder of this film, so more may come.');
    store.finishJob(store.startJob(scan.id).id, 'done', {});
    // Clips whose pictures were not looked at yet, or in part: said also where much is found, for the shots do not tell.
    const [aLate, aPart] = ['a0000000000000044', 'a0000000000000055'];
    for (const id of [aLate, aPart]) {
      fs.writeFileSync(path.join(dir, `${id}.mp4`), id);
      store.recordAsset(ext, 'proj', { id, path: path.join(dir, `${id}.mp4`), type: 'video', probe: { duration: 6, width: 1280, height: 720, rate: '24/1' } });
    }
    const looks = [aLate, aPart].map((ref) => store.enqueueJob({ project: 'proj', ref, kind: 'visual-embed' }));
    upsertVisualEmbeddings(store, 'proj', aPart, [{ t: 1.5, vec: vBlue }]);
    store.startJob(looks[1].id);
    store.putBack(looks[1].id, 'its turn is over');
    const ask = async (more = '') => (await queryFootageAsync(store, 'proj', parseFootageQuery(new URLSearchParams(`visual_q=blue+sky&limit=5${more}`)), AGENT_READER, { queryVec: vBlue })).looked.replace(KNOWN, '');
    const MORE = 'cut0 goes on looking at them: what is not here now may be found later, or in words (q).';
    assert.equal(await ask(), `Searched the pictures of 3 clips, of 1 the first ones alone. 1 clip cannot be searched by picture: not done yet. ${MORE}`);
    assert.equal(await ask(`&asset=${aPart}`), `Searched the pictures of 1 clip, the first ones of each alone. ${MORE}`);
    assert.equal(await ask(`&asset=${aBlue}`), 'Searched the pictures of 1 clip.', 'nothing of the others where one clip was asked for');
    for (const j of looks) store.finishJob(store.startJob(j.id).id, 'done', {});
    assert.equal(await ask(), 'Searched the pictures of 3 clips. 1 clip cannot be searched by picture: not done yet.', 'and none is said to come where none waits');
    store.db.prepare('DELETE FROM visual_embeddings WHERE asset = ?').run(aPart);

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

test('native/siglip2.py compiles and selects CoreML provider with CPU fallback', () => {
  const script = path.resolve('native/siglip2.py');
  execFileSync('python3', ['-m', 'py_compile', script]);
  const py = findOnnxPython();
  if (!py) return;
  const dir = makeTempDir('cut0-siglip2-prov-');
  try {
    const out = execFileSync(py, ['-c', [
      'import importlib.util, json, sys',
      'spec = importlib.util.spec_from_file_location("siglip2", sys.argv[1])',
      'mod = importlib.util.module_from_spec(spec)',
      'spec.loader.exec_module(mod)',
      'print(json.dumps({',
      '  "text": mod.select_providers(use_coreml=False, device="auto"),',
      '  "cpu": mod.select_providers(use_coreml=True, device="cpu"),',
      '  "auto": mod.select_providers(use_coreml=True, device="auto", cache_dir=sys.argv[2]),',
      '  "avail": list(mod.ort.get_available_providers()),',
      '}))',
    ].join('\n'), script, dir], { encoding: 'utf8' });
    const res = JSON.parse(out.trim());
    assert.deepEqual(res.text, ['CPUExecutionProvider']);
    assert.deepEqual(res.cpu, ['CPUExecutionProvider']);
    if (res.avail.includes('CoreMLExecutionProvider')) {
      assert.equal(Array.isArray(res.auto[0]), true);
      assert.equal(res.auto[0][0], 'CoreMLExecutionProvider');
      assert.equal(res.auto[0][1].MLComputeUnits, 'ALL');
      assert.equal(res.auto[0][1].ModelFormat, 'MLProgram');
      assert.equal(res.auto[0][1].ModelCacheDirectory, dir);
      assert.equal(res.auto[1], 'CPUExecutionProvider');
    } else {
      assert.deepEqual(res.auto, ['CPUExecutionProvider']);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
