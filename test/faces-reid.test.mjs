// Faces told apart on this Mac by 512 numbers each (AuraFace/ArcFace, cut0.faces-reid): clustering,
// Apple Vision preservation, side-by-side extractor comparison, presence parity, and holds.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, boardGet, ownerPost, tool, waitFor } from './helpers.mjs';
import { extractorActor } from '../src/refusal.mjs';

let d;
let dir;
let clipA;
let clipB;

function makeVec512(seed, noise = 0, base = null) {
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 0x100000000) * 2 - 1; };
  const arr = new Float32Array(512);
  let n2 = 0;
  for (let i = 0; i < 512; i++) {
    const v = base ? base[i] + rnd() * noise : rnd();
    arr[i] = v;
    n2 += v * v;
  }
  const inv = 1 / Math.sqrt(n2);
  for (let i = 0; i < 512; i++) arr[i] *= inv;
  return arr;
}

function toB64(f32) {
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength).toString('base64');
}

before(async () => {
  dir = tmpDir('faces-reid');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4', 'late.mp4']);
  d = await startTestDaemon('faces-reid', { dataDir: path.join(dir, 'data') });
  const ing = await tool(d, d.leadToken, 'ingest', { project: 'proj', folder: path.join(dir, 'footage') });
  assert.equal(ing.status, 200, ing.text);
  await waitFor(() => d.store.listAssets('proj').length === 2);
  const assets = d.store.listAssets('proj');
  clipA = assets.find((x) => Math.round(x.duration ?? 0) === 4).id;
  clipB = assets.find((x) => Math.round(x.duration ?? 0) === 2).id;

  assert.equal((await ownerPost(d, 'setting', { project: 'proj', name: 'vision.faces', value: true })).status, 201);
});

after(async () => { await d?.stop(); });

test('512-d AuraFace faces-reid clusters cleanly while preserving Apple Vision faces for comparison', async () => {
  // Seed legacy Apple Vision faces where one person splits into 2 clusters across clips due to pose shift.
  const extVis = extractorActor('faces', 'Vision local unnamed faces', 'cut0-extract 6');
  const rVA = d.store.startRun(extVis, 'proj', { asset: clipA, params: {} });
  d.store.observe(rVA, [{
    name: 'vision.faces',
    value: { frames: [{ t: 1.0, faces: [{ box: [0.1, 0.1, 0.2, 0.3], print: [1, 0, 0, 0, 0, 0, 0, 0] }] }] },
  }]);
  const rVB = d.store.startRun(extVis, 'proj', { asset: clipB, params: {} });
  d.store.observe(rVB, [{
    name: 'vision.faces',
    value: { frames: [{ t: 1.0, faces: [{ box: [0.2, 0.2, 0.2, 0.3], print: [0, 1, 0, 0, 0, 0, 0, 0] }] }] },
  }]);

  const beforeRes = await boardGet(d, '/api/board/faces?project=proj');
  assert.equal(beforeRes.status, 200, beforeRes.text);
  assert.equal(beforeRes.json.clustering.embedding_source, 'cut0.faces');
  assert.equal(beforeRes.json.total_people, 2);

  // Now add non-destructive 512-d AuraFace re-ID runs where clipA & clipB share Person 1 (cosine ~0.72, L2 ~0.75)
  // and clipA also has distinct Person 2 in the same frame (cannot-link, cosine ~0.0, L2 ~1.41).
  const p1Base = makeVec512(42);
  const p1Pose2 = makeVec512(43, 0.035, p1Base); // cosine ~0.75 with p1Base
  const p2Base = makeVec512(999);

  const extReid = extractorActor('faces-reid', 'AuraFace-v1 ONNX 512-d', 'auraface-v1; onnxruntime 1.20.1 (CoreMLExecutionProvider)');
  const rRA = d.store.startRun(extReid, 'proj', { asset: clipA, params: { model: 'auraface-v1', dim: 512 } });
  d.store.observe(rRA, [{
    name: 'vision.faces_reid',
    value: {
      model: 'auraface-v1',
      dim: 512,
      frames: [
        {
          t: 1.0,
          faces: [
            { box: [0.1, 0.1, 0.2, 0.3], det_score: 0.96, capture_quality: 0.91, print_b64: toB64(p1Base) },
            { box: [0.6, 0.1, 0.2, 0.3], det_score: 0.92, capture_quality: 0.85, print_b64: toB64(p2Base) },
          ],
        },
      ],
    },
  }]);
  const rRB = d.store.startRun(extReid, 'proj', { asset: clipB, params: { model: 'auraface-v1', dim: 512 } });
  d.store.observe(rRB, [{
    name: 'vision.faces_reid',
    value: {
      model: 'auraface-v1',
      dim: 512,
      frames: [
        {
          t: 1.0,
          faces: [
            { box: [0.2, 0.2, 0.2, 0.3], det_score: 0.95, capture_quality: 0.89, print_b64: toB64(p1Pose2) },
          ],
        },
      ],
    },
  }]);

  // Default faces read upgrades automatically to 512-d AuraFace clustering (strictly unnamed person-1, person-2).
  const afterRes = await boardGet(d, '/api/board/faces?project=proj');
  assert.equal(afterRes.status, 200, afterRes.text);
  assert.equal(afterRes.json.clustering.algorithm, 'track-first-v2-auraface-512d');
  assert.equal(afterRes.json.clustering.embedding_source, 'cut0.faces-reid');
  assert.equal(afterRes.json.clustering.embedding_dim, 512);
  assert.equal(afterRes.json.total_people, 2);
  assert.equal(afterRes.json.clustering.recurring_people, 1, 'person-1 recurs across both clips');
  const recurring = afterRes.json.clusters.find((c) => c.recurring);
  assert.ok(recurring);
  assert.equal(recurring.id, 'person-1');
  assert.equal(recurring.clips.length, 2);
  assert.equal(recurring.name, undefined, 'strictly unnamed unless owner names');

  // Legacy Apple Vision faces remain intact and readable side-by-side via ?extractor=cut0.faces!
  const legacyRes = await boardGet(d, '/api/board/faces?project=proj&extractor=cut0.faces');
  assert.equal(legacyRes.status, 200, legacyRes.text);
  assert.equal(legacyRes.json.clustering.embedding_source, 'cut0.faces');
  assert.equal(legacyRes.json.clustering.recurring_people, 0);

  // Presence read matches faces-reid clusters identically!
  const presRes = await boardGet(d, '/api/board/presence?project=proj');
  assert.equal(presRes.status, 200, presRes.text);
  assert.equal(presRes.json.unused.people.length, 2);
  assert.equal(presRes.json.unused.people[0].id, 'person-1');
  assert.equal(presRes.json.unused.people[0].clips, 2);

  // Analyzers inventory exposes BOTH cut0.faces and cut0.faces-reid side-by-side!
  const anRes = await boardGet(d, '/api/board/analyzers?project=proj');
  assert.equal(anRes.status, 200, anRes.text);
  const exts = anRes.json.analyzers.map((a) => a.extractor);
  assert.ok(exts.includes('cut0.faces'), 'Apple Vision faces preserved');
  assert.ok(exts.includes('cut0.faces-reid'), 'AuraFace faces-reid recorded');

  // Media read surfaces analyzers.faces_reid and updated face_clustering!
  const medRes = await boardGet(d, '/api/board/media?project=proj');
  assert.equal(medRes.status, 200, medRes.text);
  assert.equal(medRes.json.face_clustering.algorithm, 'track-first-v2-auraface-512d');
  const assetA = medRes.json.assets.find((x) => x.id === clipA);
  assert.ok(assetA.analyzers.faces, 'legacy faces analyzer preserved on media');
  assert.ok(assetA.analyzers.faces_reid, 'faces_reid analyzer exposed on media');
});
