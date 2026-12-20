import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, boardGet, ownerPost, tool } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { clusterFaceDetections } from '../src/face-groups.mjs';

function encodeVec(arr) {
  const buf = Buffer.alloc(arr.length * 4);
  for (let i = 0; i < arr.length; i++) buf.writeFloatLE(arr[i], i * 4);
  return buf.toString('base64');
}

test('clusterFaceDetections groups similar unit vectors into unnamed person-1..N clusters', () => {
  const pA1 = [1, 0, 0, 0, 0, 0, 0, 0];
  const pA2 = [0.98, 0.15, 0, 0, 0, 0, 0, 0];
  const pB1 = [0, 1, 0, 0, 0, 0, 0, 0];
  const pC1 = [0, 0, 1, 0, 0, 0, 0, 0];

  const clusters = clusterFaceDetections([
    { asset: 'a0000000000000001', t: 1.0, face_index: 0, print_b64: encodeVec(pA1) },
    { asset: 'a0000000000000002', t: 2.0, face_index: 0, print_b64: encodeVec(pA2) },
    { asset: 'a0000000000000001', t: 3.0, face_index: 0, print: pB1 },
    { asset: 'a0000000000000003', t: 0.5, face_index: 0, print: pC1 },
  ]);
  assert.equal(clusters.length, 3);
  assert.deepEqual(clusters.map((c) => c.id), ['person-1', 'person-2', 'person-3']);
  assert.equal(clusters[0].asset_count, 2);
  assert.equal(clusters[0].appearance_count, 2);
  for (const c of clusters) {
    assert.equal(c.name, undefined, 'strictly unnamed clusters');
  }
});

test('opt-in local unnamed face clusters, holds filtering, everyone-in-it and ending lookups', async () => {
  const dir = tmpDir('sec8-faces');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'still.jpg']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;
  const idStill = (await contentId(media['still.jpg'])).id;

  const d = await startTestDaemon('sec8-faces-d');
  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    d.store.createProject(DAEMON, { id: 'other', title: 'Other' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'reel', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 12, rate: '30', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'reel', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 12, rate: '25', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'reel', { id: idStill, path: media['still.jpg'], type: 'image', probe: { width: 1920, height: 1080 } });

    // Seed local synthetic face prints for 3 distinct unnamed people:
    // - Person X: in idA at 1.0 s and in idB at 2.0 s (appears in 2 assets -> person-1)
    // - Person Y: in idA at 5.0 s and in idA at 9.0 s (held at the end of clip idA -> person-2)
    // - Person Z: only in idStill at 0 s (missing from cuts that omit idStill -> person-3)
    const vecX1 = encodeVec([1, 0, 0, 0, 0, 0, 0, 0]);
    const vecX2 = encodeVec([0.99, 0.1, 0, 0, 0, 0, 0, 0]);
    const vecY1 = encodeVec([0, 1, 0, 0, 0, 0, 0, 0]);
    const vecY2 = encodeVec([0.05, 0.99, 0, 0, 0, 0, 0, 0]);
    const vecZ = encodeVec([0, 0, 1, 0, 0, 0, 0, 0]);
    const vecHeldOnly = encodeVec([0, 0, 0, 1, 0, 0, 0, 0]);

    const fEnv = extractorActor('faces', 'Vision local unnamed faces', 'test');
    const rA = d.store.startRun(fEnv, 'reel', { asset: idA, params: { dims: 8, local_only: true } });
    d.store.observe(rA, [{
      name: 'vision.faces',
      value: {
        dims: 8,
        local_only: true,
        frames: [
          { t: 1.0, faces: [{ box: [0.1, 0.1, 0.2, 0.2], print_b64: vecX1 }] },
          { t: 5.0, faces: [{ box: [0.3, 0.1, 0.2, 0.2], print_b64: vecY1 }] },
          { t: 7.0, faces: [{ box: [0.5, 0.1, 0.2, 0.2], print_b64: vecHeldOnly }] },
          { t: 9.0, faces: [{ box: [0.3, 0.1, 0.2, 0.2], print_b64: vecY2 }] },
        ],
      },
    }]);
    const rB = d.store.startRun(fEnv, 'reel', { asset: idB, params: { dims: 8, local_only: true } });
    d.store.observe(rB, [{
      name: 'vision.faces',
      value: { dims: 8, local_only: true, frames: [{ t: 2.0, faces: [{ box: [0.2, 0.2, 0.2, 0.2], print_b64: vecX2 }] }] },
    }]);
    const rS = d.store.startRun(fEnv, 'reel', { asset: idStill, params: { dims: 8, local_only: true } });
    d.store.observe(rS, [{
      name: 'vision.faces',
      value: { dims: 8, local_only: true, frames: [{ t: 0, faces: [{ box: [0.2, 0.2, 0.2, 0.2], print_b64: vecZ }] }] },
    }]);

    // Hold partial range [6.5, 7.5] on idA so vecHeldOnly is completely excluded!
    assert.equal((await ownerPost(d, 'hold', { asset: idA, hold: [[6.5, 7.5]] })).status, 201);

    // 1) OFF by default: board and door return enabled: false and zero clusters!
    const offBoard = await boardGet(d, '/api/board/faces?project=reel');
    assert.equal(offBoard.status, 200);
    assert.equal(offBoard.json.enabled, false);
    assert.deepEqual(offBoard.json.clusters, []);

    const tokTrip = d.store.mintToken(DAEMON, { lane: 'face-reader', scopes: ['read'], budget: { project: 'reel' } }).token;
    const tokOther = d.store.mintToken(DAEMON, { lane: 'other-reader', scopes: ['read'], budget: { project: 'other' } }).token;
    const offAgent = await tool(d, tokTrip, 'read', { uri: 'cut0://faces/reel' });
    assert.equal(offAgent.status, 200);
    assert.equal(offAgent.json.enabled, false);
    assert.deepEqual(offAgent.json.clusters, []);

    // Bound token in another project gets 404.
    assert.equal((await tool(d, tokOther, 'read', { uri: 'cut0://faces/reel' })).status, 404);

    // 2) Turn ON vision.faces via owner setting!
    assert.equal((await ownerPost(d, 'setting', { project: 'reel', name: 'vision.faces', value: true })).status, 201);

    // Create a scene with two versions:
    // - bPartial: plays idA [0, 3] (person-1) then idA [8, 11] (person-2 held at the end!). Missing person-3 (idStill)!
    // - bFull: plays idB [0, 4] (person-1), idStill (person-3) -> wait: branches take video/audio ranges, so test with idA [0, 3] + idB [0, 4] + idA [8, 11] and check whole hold on idStill too!
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Finale' })).status, 201);
    const scId = (await boardGet(d, '/api/board/story?project=reel')).json.film.children[0].id;
    const bPartialRes = await ownerPost(d, 'version', {
      project: 'reel', scene: scId, label: 'Partial group', direction: 'Ends on person-2',
      ranges: [{ asset: idA, in: 0, out: 3 }, { asset: idA, in: 8, out: 11 }],
    });
    assert.equal(bPartialRes.status, 201, bPartialRes.text);
    const bPartial = bPartialRes.json.ref;

    // The same address asked by a clip: who is in it and where else they are.
    const inClip = await boardGet(d, `/api/board/faces?project=reel&clip=${idB}`);
    assert.deepEqual([inClip.status, inClip.json.asked_by?.clips, inClip.json.people?.length], [200, [idB], 1], inClip.text);

    const onBoard = await boardGet(d, `/api/board/faces?project=reel&version=${bPartial}&end_s=3`);
    assert.equal(onBoard.status, 200, onBoard.text);
    assert.equal(onBoard.json.enabled, true);
    assert.equal(onBoard.json.local_only, true);
    // Only 3 clusters (vecHeldOnly inside [6.5, 7.5] was excluded by partial hold!).
    assert.equal(onBoard.json.total_people, 3, JSON.stringify(onBoard.json.clusters));
    assert.deepEqual(onBoard.json.clusters.map((c) => c.id), ['person-1', 'person-2', 'person-3']);

    // Lookup 1 ("is everyone in it"): person-1 and person-2 are in bPartial, person-3 is missing!
    assert.equal(onBoard.json.everyone.everyone_in_it, false);
    assert.deepEqual(onBoard.json.everyone.present, ['person-1', 'person-2']);
    assert.deepEqual(onBoard.json.everyone.missing, ['person-3']);

    // Lookup 2 ("who is held at the end"): person-2 is on the last shot (at 3..6 s, duration 3 s)!
    assert.deepEqual(onBoard.json.ending.last_shot.people, ['person-2']);
    assert.deepEqual(onBoard.json.ending.people, ['person-2']);
    assert.equal(onBoard.json.ending.held_s['person-2'], 3);

    // Hold idStill whole -> person-3 disappears, so now everyone unheld IS in bPartial!
    assert.equal((await ownerPost(d, 'hold', { asset: idStill, hold: true })).status, 201);
    const afterHold = await tool(d, tokTrip, 'read', { uri: `cut0://faces/reel?version=${bPartial}&end_s=3` });
    assert.equal(afterHold.status, 200, afterHold.text);
    assert.equal(afterHold.json.total_people, 2);
    assert.equal(afterHold.json.everyone.everyone_in_it, true);
    assert.deepEqual(afterHold.json.everyone.missing, []);

    // 3) Turning vision.faces back OFF immediately stops returning face clusters.
    assert.equal((await ownerPost(d, 'setting', { project: 'reel', name: 'vision.faces', value: false })).status, 201);
    const offAgain = await boardGet(d, '/api/board/faces?project=reel');
    assert.equal(offAgain.json.enabled, false);
    assert.deepEqual(offAgain.json.clusters, []);
  } finally {
    await d.stop();
  }
});
