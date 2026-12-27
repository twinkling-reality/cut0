// Priority 7 tests:
// - Dual cluster labeling: letters A..H visible to agents, private names withheld from agents when share.private is off
// - Multi-person filtered search (people_has=E,F) + unused=true + dedupe_near=true
// - Still-photo near-copy grouping via visual_embeddings cosine similarity + meta.taken burst proximity
// - Local outside_group_face precision sampler and precision calculator
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, ownerPost, boardGet, tool, waitFor } from './helpers.mjs';
import { extractorActor } from '../src/store.mjs';
import { saveProjectFormat, readProjectFormat } from '../src/work-folders/project-format.mjs';
import { facesOfProject } from '../src/faces.mjs';
import { copyIndexOf } from '../src/copies.mjs';
import { queryFootage } from '../src/footage/query.mjs';
import { sampleOutsideGroupFaces, computeFacePrecision } from '../src/face-precision.mjs';

function makeUnitVec(dim, seed) {
  const arr = new Float32Array(dim);
  for (let i = 0; i < dim; i++) arr[i] = Math.sin((seed + 1) * (i + 1) * 1.37) + Math.cos((seed + 3) * (i + 2) * 0.73);
  let n = 0;
  for (let i = 0; i < dim; i++) n += arr[i] * arr[i];
  const inv = 1 / Math.sqrt(n);
  for (let i = 0; i < dim; i++) arr[i] *= inv;
  return arr;
}

function perturbVec(base, noise = 0.02, seed = 1) {
  const out = new Float32Array(base.length);
  let n = 0;
  for (let i = 0; i < base.length; i++) {
    out[i] = base[i] + noise * Math.sin((i + 1) * (seed + 7));
    n += out[i] * out[i];
  }
  const inv = 1 / Math.sqrt(n);
  for (let i = 0; i < out.length; i++) out[i] *= inv;
  return out;
}

function encodeVecBase64(vec) {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength).toString('base64');
}

function encodeVecBlob(vec) {
  const buf = Buffer.alloc(vec.length * 4);
  for (let i = 0; i < vec.length; i++) buf.writeFloatLE(vec[i], i * 4);
  return buf;
}

test('people letter labels (A..H), private name withholding, multi-person search (people_has=E,F&unused=true&dedupe_near=true), photo near-copy grouping, and precision sampler', async () => {
  const dir = tmpDir('p7-people-photos');
  const mediaDir = path.join(dir, 'photos');
  await makeMedia(mediaDir, ['still.jpg']);
  const d = await startTestDaemon('p7-people-photos', { dataDir: path.join(dir, 'data') });
  try {
    const ing = await tool(d, d.leadToken, 'ingest', { project: 'trip', folder: mediaDir });
    assert.equal(ing.status, 200, ing.text);
    await waitFor(() => d.store.listAssets('trip').length === 1);

    // Enable vision.faces on this project via owner op.
    const en = await ownerPost(d, 'setting', { project: 'trip', name: 'vision.faces', value: true });
    assert.equal(en.status, 201, en.text);

    // Record 5 distinct still photos in project 'trip':
    //   p1: E + F together, ALREADY used in film/credits
    //   p2: E + F together, NEAR COPY of p1 (burst shot taken 5s later, cos > 0.99) -> should be excluded by unused=true&dedupe_near=true!
    //   p3: E + F together, UNUSED and DISTINCT -> SHOULD MATCH!
    //   p4: E + F together, NEAR COPY of p3 (cos > 0.99) -> should collapse to 1 with p3 under dedupe_near=true!
    //   p5: E alone + Stranger (passing cluster) -> must NOT match people_has=E,F, and Stranger shows up in outside_group precision sample!
    const probe = extractorActor('probe', 'ffprobe');
    const photoIds = ['a1000000000000001', 'a1000000000000002', 'a1000000000000003', 'a1000000000000004', 'a1000000000000005'];
    for (let i = 0; i < photoIds.length; i++) {
      d.store.recordAsset(probe, 'trip', {
        id: photoIds[i],
        path: path.join(mediaDir, `photo-${i + 1}.jpg`),
        type: 'image',
        probe: { width: 1600, height: 1200, bytes: 200000 + i * 1000 },
      });
    }

    // Seed face detections across 128-d face prints (consistent embeddings for E, F, and a 1-clip stranger).
    const vecE = makeUnitVec(128, 10);
    const vecF = makeUnitVec(128, 42);
    const vecStranger = makeUnitVec(128, 99);
    const faceActor = extractorActor('faces', 'apple-vision');
    const faceRun = d.store.startRun(faceActor, 'trip', { params: { model: 'test-faces' } });

    const faceObs = [
      { asset: photoIds[0], faces: [{ box: [0.1, 0.2, 0.2, 0.25], vec: perturbVec(vecE, 0.01, 1) }, { box: [0.5, 0.2, 0.2, 0.25], vec: perturbVec(vecF, 0.01, 2) }] },
      { asset: photoIds[1], faces: [{ box: [0.1, 0.2, 0.2, 0.25], vec: perturbVec(vecE, 0.01, 3) }, { box: [0.5, 0.2, 0.2, 0.25], vec: perturbVec(vecF, 0.01, 4) }] },
      { asset: photoIds[2], faces: [{ box: [0.1, 0.2, 0.2, 0.25], vec: perturbVec(vecE, 0.01, 5) }, { box: [0.5, 0.2, 0.2, 0.25], vec: perturbVec(vecF, 0.01, 6) }] },
      { asset: photoIds[3], faces: [{ box: [0.1, 0.2, 0.2, 0.25], vec: perturbVec(vecE, 0.01, 7) }, { box: [0.5, 0.2, 0.2, 0.25], vec: perturbVec(vecF, 0.01, 8) }] },
      { asset: photoIds[4], faces: [{ box: [0.1, 0.2, 0.2, 0.25], vec: perturbVec(vecE, 0.01, 9) }, { box: [0.7, 0.3, 0.15, 0.2], vec: vecStranger }] },
    ];
    d.store.observe(faceRun, faceObs.map((item) => ({
      about: { asset: item.asset },
      name: 'vision.faces',
      value: {
        dims: 128,
        frames: [{
          t: 0,
          faces: item.faces.map((f) => ({
            box: f.box,
            capture_quality: 0.9,
            print_b64: encodeVecBase64(f.vec),
          })),
        }],
      },
    })));

    // Seed visual embeddings for still-photo near-copy grouping:
    // (p1, p2) near copies of moment 1; (p3, p4) near copies of moment 2; p5 distinct moment 3.
    const embMoment1 = makeUnitVec(64, 5);
    const embMoment2 = makeUnitVec(64, 25);
    const embMoment3 = makeUnitVec(64, 75);
    const embStmt = d.store.db.prepare('INSERT INTO visual_embeddings (project, asset, t, model, dim, vec, created) VALUES (?, ?, 0, ?, 64, ?, ?)');
    const nowIso = new Date().toISOString();
    embStmt.run('trip', photoIds[0], 'siglip2', encodeVecBlob(embMoment1), nowIso);
    embStmt.run('trip', photoIds[1], 'siglip2', encodeVecBlob(perturbVec(embMoment1, 0.01, 1)), nowIso);
    embStmt.run('trip', photoIds[2], 'siglip2', encodeVecBlob(embMoment2), nowIso);
    embStmt.run('trip', photoIds[3], 'siglip2', encodeVecBlob(perturbVec(embMoment2, 0.01, 2)), nowIso);
    embStmt.run('trip', photoIds[4], 'siglip2', encodeVecBlob(embMoment3), nowIso);

    // Seed capture timestamps so (p1, p2) and (p3, p4) are burst shots.
    const metaActor = extractorActor('meta', 'imageio');
    const metaRun = d.store.startRun(metaActor, 'trip', { params: {} });
    d.store.observe(metaRun, [
      { about: { asset: photoIds[0] }, name: 'meta.taken', value: { time: '2026-11-26T14:00:00Z' } },
      { about: { asset: photoIds[1] }, name: 'meta.taken', value: { time: '2026-11-26T14:00:04Z' } },
      { about: { asset: photoIds[2] }, name: 'meta.taken', value: { time: '2026-11-28T16:10:00Z' } },
      { about: { asset: photoIds[3] }, name: 'meta.taken', value: { time: '2026-11-28T16:10:03Z' } },
      { about: { asset: photoIds[4] }, name: 'meta.taken', value: { time: '2026-11-29T09:00:00Z' } },
    ]);

    // Verify still-photo near-copy grouping found exactly 2 photo copy groups: {p1, p2} and {p3, p4}.
    const copies = copyIndexOf(d.store, 'trip');
    const photoGroups = copies.groups.filter((g) => g.kind === 'photo');
    assert.equal(photoGroups.length, 2, `expected 2 photo near-copy groups, got ${photoGroups.length}`);
    assert.equal(copies.groupOf.get(photoIds[0]), copies.groupOf.get(photoIds[1]));
    assert.equal(copies.groupOf.get(photoIds[2]), copies.groupOf.get(photoIds[3]));
    assert.notEqual(copies.groupOf.get(photoIds[0]), copies.groupOf.get(photoIds[2]));

    // Inspect initial face clusters and assign letters E and F + private names (owner-only).
    const initialFaces = facesOfProject(d.store, 'trip');
    const clusterE = initialFaces.clusters.find((c) => c.asset_count === 5);
    const clusterF = initialFaces.clusters.find((c) => c.asset_count === 4);
    assert.ok(clusterE && clusterF, 'expected clusters for E (5 clips) and F (4 clips)');

    const nE = await ownerPost(d, 'name_person', { project: 'trip', person: clusterE.id, letter: 'E', name: 'PrivateLabelE', class: 'P' });
    assert.equal(nE.status, 201, nE.text);
    const nF = await ownerPost(d, 'name_person', { project: 'trip', person: clusterF.id, letter: 'F', name: 'PrivateLabelF', class: 'P' });
    assert.equal(nF.status, 201, nF.text);

    // Agent reader (share.private is OFF!) MUST see letters E and F, and MUST NOT see private names!
    const agentReader = { owner: false, lane: 'lead', seen: (_p, cls) => cls === 'D', speechSeen: () => false, shown: () => true };
    const agentFaces = facesOfProject(d.store, 'trip', { reader: agentReader });
    const aE = agentFaces.clusters.find((c) => c.id === clusterE.id);
    const aF = agentFaces.clusters.find((c) => c.id === clusterF.id);
    assert.equal(aE.letter, 'E', 'agent must see letter E');
    assert.equal(aF.letter, 'F', 'agent must see letter F');
    assert.equal(aE.name, undefined, 'agent must NOT see private name when share.private is off');
    assert.equal(aF.name, undefined, 'agent must NOT see private name when share.private is off');

    // Owner reader sees BOTH letter and private name.
    const ownerFaces = facesOfProject(d.store, 'trip');
    assert.equal(ownerFaces.clusters.find((c) => c.id === clusterE.id).letter, 'E');
    assert.equal(ownerFaces.clusters.find((c) => c.id === clusterE.id).name, 'PrivateLabelE');

    // Put photo-1.jpg in cache/nz/photos + credits-wall/table-prints-v1.json so p1 is on the credits table
    // (and p2 is its near-copy!).
    const photosSub = path.join(dir, 'cache', 'nz', 'photos');
    const creditsWall = path.join(dir, 'film', 'renders', 'credits-wall');
    const v5Dir = path.join(dir, 'film', 'v5');
    fs.mkdirSync(photosSub, { recursive: true });
    fs.mkdirSync(creditsWall, { recursive: true });
    fs.mkdirSync(v5Dir, { recursive: true });
    const srcStill = path.join(mediaDir, 'still.jpg');
    for (let i = 0; i < photoIds.length; i++) {
      const dest = path.join(photosSub, `photo-${i + 1}.jpg`);
      fs.copyFileSync(srcStill, dest);
      d.store.recordAsset(probe, 'trip', {
        id: photoIds[i],
        path: dest,
        type: 'image',
        probe: { width: 1600, height: 1200, bytes: 200000 + i * 1000 },
      });
    }
    fs.writeFileSync(path.join(v5Dir, 'FILM.tsv'), 'part\tfile\tframes\tstarts\nCredits\tfilm/renders/credits.mp4\t100\t0\n');
    fs.writeFileSync(path.join(creditsWall, 'table-prints-v1.json'), JSON.stringify([{ id: 'photo-1.jpg', who: 'EF' }]));
    const fmt = readProjectFormat(dir);
    saveProjectFormat(d.store, extractorActor('project-format', '1'), 'trip', fmt);

    // Query as agent: "E and F together, not already in the film, not a near copy of a photo already used"
    const res = queryFootage(d.store, 'trip', {
      view: 'clips',
      people_has: ['e', 'f'],
      unused: true,
      dedupe_near: true,
    }, agentReader);

    // p1 is excluded (used); p2 is excluded (near copy of used p1); p5 is excluded (missing F);
    // p3 & p4 collapse to 1 match under dedupe_near=true!
    assert.equal(res.count, 1, `expected 1 unused non-duplicate photo of E+F, got ${res.count}: ${JSON.stringify(res.matches.map((m) => m.asset))}`);
    assert.ok([photoIds[2], photoIds[3]].includes(res.matches[0].asset), 'the single match must be from the unused {p3, p4} group');
    assert.ok(!JSON.stringify(res).includes('PrivateLabel'), 'private names must never leak into agent footage search');

    // Verify outside_group_face precision sampler endpoint & precision math.
    const sampleResp = await boardGet(d, '/api/board/faces/precision-sample?project=trip&limit=20');
    assert.equal(sampleResp.status, 200, sampleResp.text);
    const sampleData = sampleResp.json;
    assert.equal(sampleData.enabled, true);

    // Also test computeFacePrecision math (low precision -> do not recommend rule; high precision -> recommend rule).
    const noisy = computeFacePrecision([
      ...Array.from({ length: 6 }, () => ({ actual: 'stranger' })),
      ...Array.from({ length: 14 }, () => ({ actual: 'group_member' })),
    ]);
    assert.equal(noisy.precision, 0.3);
    assert.equal(noisy.recommend_rule, false);

    const clean = computeFacePrecision([
      ...Array.from({ length: 18 }, () => ({ actual: 'stranger' })),
      ...Array.from({ length: 2 }, () => ({ actual: 'false_face' })),
    ]);
    assert.equal(clean.precision, 0.9);
    assert.equal(clean.recommend_rule, true);
  } finally {
    await d.stop();
  }
});
