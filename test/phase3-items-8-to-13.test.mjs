import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestDaemon, boardGet, ownerPost, mint, tool } from './helpers.mjs';
import { DAEMON, OWNER, extractorActor } from '../src/store.mjs';
import { isLivePhotoClip } from '../src/ingest.mjs';
import { detectNameMentionLocal, placeWordsOf } from '../src/speech-meta.mjs';

function makeUnitVec(seed, dim = 128) {
  const arr = new Float32Array(dim);
  let sum = 0;
  for (let i = 0; i < dim; i++) {
    arr[i] = Math.sin((seed + 1) * (i + 1) * 0.37) + Math.cos((seed + 3) * (i + 2) * 0.19);
    sum += arr[i] * arr[i];
  }
  const n = Math.sqrt(sum);
  for (let i = 0; i < dim; i++) arr[i] /= n;
  return Buffer.from(arr.buffer).toString('base64');
}

test('people-moments, word-free speech-meta, flag proposals, and GPS-free place inference', async () => {
  const d = await startTestDaemon('p3-8-to-11');
  try {
    const store = d.store;
    store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    assert.equal((await ownerPost(d, 'setting', { project: 'reel', name: 'vision.faces', value: true })).status, 201);

    const probe = extractorActor('probe', 'ffprobe', 'test');
    const a1 = 'a0000000000000081';
    const a2 = 'a0000000000000082';
    const a3 = 'a0000000000000083';
    store.recordAsset(probe, 'reel', { id: a1, path: '/media/c1.mov', type: 'video', probe: { duration: 10, width: 1920, height: 1080, fps: 30, rate: '30', audio: 'aac' } });
    store.recordAsset(probe, 'reel', { id: a2, path: '/media/c2.mov', type: 'video', probe: { duration: 10, width: 1920, height: 1080, fps: 30, rate: '30', audio: 'aac' } });
    store.recordAsset(probe, 'reel', { id: a3, path: '/media/c3.mov', type: 'video', probe: { duration: 10, width: 1920, height: 1080, fps: 30, rate: '30', audio: 'aac' } });

    const vecMe = makeUnitVec(1);
    const vecFriend = makeUnitVec(2);
    const vecStranger = makeUnitVec(9);

    // Clip 1: Me + Friend recurring, GPS anchor, to-camera speech mentioning name + private talk + plate + food
    const r1 = store.startRun(extractorActor('ex', 'test', '6'), 'reel', { asset: a1 });
    store.observe(r1, [
      { name: 'meta.taken', about: { asset: a1 }, value: { time: '2025-06-12T10:00:00Z', day: '2025-06-12' } },
      { name: 'meta.place', about: { asset: a1 }, value: { lat: 12.34, lon: 56.78, cell: '12.34,56.78' }, class: 'N' },
      { name: 'vision.faces', about: { asset: a1 }, value: { dims: 128, frames: [{ t: 2, faces: [{ box: [0.3, 0.2, 0.2, 0.28], print_b64: vecMe, capture_quality: 0.9 }, { box: [0.6, 0.3, 0.12, 0.16], print_b64: vecFriend, capture_quality: 0.8 }] }] } },
      { name: 'vision.frames', about: { asset: a1 }, value: { frames: [{ t: 2, faces: 2, people: 2, labels: [['food', 0.85]], face_boxes: [{ box: [0.3, 0.22, 0.2, 0.28], yaw: 0.05 }] }] } },
      { name: 'loudness.momentary', about: { asset: a1 }, value: { t0: 0, step: 0.1, values: Array.from({ length: 100 }, () => -14) } },
      { name: 'sound.windows', about: { asset: a1 }, value: { windows: [{ t: 1, d: 3, speech: 0.9, top: [['speech', 0.9]] }] } },
      { name: 'segment.moment', about: { asset: a1, in: '1', out: '5' }, value: { why: ['moving'], motion: 6, loudness: -14 } },
      { name: 'speech.text', about: { asset: a1, in: '1.2', out: '3.8' }, value: { text: 'Hey Alice the test results come back on Friday', speaker: 'speaker-1' }, text: 'Hey Alice the test results come back on Friday', class: 'P' },
      { name: 'vlm.shot', about: { asset: a1, in: '0', out: '6' }, value: { shot_description: 'Friends eating pizza near car with license plate ABC123', action: 'eating', place_setting: 'Brindle Bay cafe', ocr_signs: ['ABC123', 'OPEN'] } },
    ]);

    // Clip 2: Me ALONE (no GPS, 10 minutes after Clip 1 -> inferred place!), background speech with no name
    const r2 = store.startRun(extractorActor('ex', 'test', '6'), 'reel', { asset: a2 });
    store.observe(r2, [
      { name: 'meta.taken', about: { asset: a2 }, value: { time: '2025-06-12T10:10:00Z', day: '2025-06-12' } },
      { name: 'vision.faces', about: { asset: a2 }, value: { dims: 128, frames: [{ t: 3, faces: [{ box: [0.35, 0.2, 0.22, 0.3], print_b64: vecMe, capture_quality: 0.92 }] }] } },
      { name: 'vision.frames', about: { asset: a2 }, value: { frames: [{ t: 3, faces: 1, people: 1, labels: [] }] } },
      { name: 'loudness.momentary', about: { asset: a2 }, value: { t0: 0, step: 0.1, values: Array.from({ length: 100 }, () => -32) } },
      { name: 'sound.windows', about: { asset: a2 }, value: { windows: [{ t: 2, d: 2, speech: 0.3, top: [['wind', 0.6]] }] } },
      { name: 'segment.moment', about: { asset: a2, in: '2', out: '6' }, value: { why: ['moving'], motion: 5, loudness: -32 } },
      { name: 'speech.text', about: { asset: a2, in: '2.5', out: '4.0' }, value: { text: 'the wind is really strong today', speaker: 'speaker-2' }, text: 'the wind is really strong today', class: 'P' },
    ]);

    // Clip 3: Stranger ONLY (singleton face, never appears elsewhere)
    const r3 = store.startRun(extractorActor('ex', 'test', '6'), 'reel', { asset: a3 });
    store.observe(r3, [
      { name: 'meta.taken', about: { asset: a3 }, value: { time: '2025-06-12T10:20:00Z', day: '2025-06-12' } },
      { name: 'vision.faces', about: { asset: a3 }, value: { dims: 128, frames: [{ t: 2, faces: [{ box: [0.4, 0.25, 0.18, 0.24], print_b64: vecStranger, capture_quality: 0.85 }] }] } },
      { name: 'vision.frames', about: { asset: a3 }, value: { frames: [{ t: 2, faces: 1, people: 1, labels: [] }] } },
      { name: 'segment.moment', about: { asset: a3, in: '1', out: '5' }, value: { why: ['moving'], motion: 4, loudness: -20 } },
    ]);

    // Faces return stable person_key; mark me via faces.me setting!
    const faces0 = (await boardGet(d, '/api/board/faces?project=reel')).json;
    assert.ok(faces0.clusters.length >= 2);
    const meCluster = faces0.clusters.find((c) => (c.clip_count ?? c.appearances?.length) === 2);
    assert.ok(meCluster && meCluster.person_key.startsWith('pk_'));

    const pmBefore = (await boardGet(d, '/api/board/people-moments?project=reel')).json;
    assert.equal(pmBefore.me_marked, false);
    assert.equal(pmBefore.me_alone_count, 0);
    assert.ok(pmBefore.moments.some((m) => m.asset === a3 && m.strangers === true), 'clip 3 flagged as strangers');

    assert.equal((await ownerPost(d, 'setting', { project: 'reel', name: 'faces.me', value: meCluster.person_key })).status, 201);
    const pmAfter = (await boardGet(d, '/api/board/people-moments?project=reel')).json;
    assert.equal(pmAfter.me_marked, true);
    assert.ok(pmAfter.moments.some((m) => m.asset === a2 && m.me_alone === true), 'clip 2 flagged as me_alone once faces.me is set');
    assert.ok(!JSON.stringify(pmAfter).includes('Alice'), 'people-moments must never leak private names');

    // Speech timings & flags with share.speech still OFF (agent token!)
    const laneTok = await mint(d, 'editor', ['read', 'propose']);
    const spDoor = await tool(d, laneTok, 'read', { uri: 'cut0://speech-meta/reel' });
    assert.equal(spDoor.status, 200, spDoor.text);
    assert.equal(spDoor.json.words_withheld, true);
    assert.equal(spDoor.json.total_lines, 2);
    const l1 = spDoor.json.lines.find((l) => l.asset === a1);
    const l2 = spDoor.json.lines.find((l) => l.asset === a2);
    assert.equal(l1.delivery, 'to_camera');
    assert.equal(l1.mentions_person_name, true);
    assert.equal(l2.delivery, 'background');
    assert.equal(l2.mentions_person_name, false);
    assert.ok(!spDoor.text.includes('Alice') && !spDoor.text.includes('test results') && !spDoor.text.includes('wind is really'), 'ZERO transcript words may leak while share.speech is off');
    assert.equal(detectNameMentionLocal('Hey Bob look at the lake', new Set()), true);

    // Proposed flags (proposals only, never auto-holds!)
    const flDoor = await tool(d, laneTok, 'read', { uri: 'cut0://flags/reel' });
    assert.equal(flDoor.status, 200, flDoor.text);
    assert.equal(flDoor.json.proposals_only, true);
    assert.ok(flDoor.json.counts.number_plate >= 1);
    assert.ok(flDoor.json.counts.readable_sign >= 1);
    assert.ok(flDoor.json.counts.private_talk >= 1);
    assert.ok(flDoor.json.counts.food >= 1);
    assert.ok(flDoor.json.counts.strangers >= 1);
    assert.ok(flDoor.json.flags.every((f) => f.proposal === true && f.held === false));
    assert.ok(!flDoor.text.includes('test results') && !flDoor.text.includes('Alice'), 'private_talk proposal must never leak transcript words');

    // Place without GPS inferred chronologically from Clip 1!
    const plBoard = (await boardGet(d, '/api/board/places?project=reel')).json;
    const p1 = plBoard.places.find((x) => x.asset === a1);
    const p2 = plBoard.places.find((x) => x.asset === a2);
    assert.equal(p1.has_gps, true);
    assert.equal(p1.inferred, false);
    assert.equal(p2.has_gps, false);
    assert.equal(p2.inferred, true);
    assert.equal(p2.inferred_from.asset, a1);
    assert.equal(p2.inferred_from.delta_s, 600);
    assert.equal(p2.inferred_from.direction, 'before');
  } finally {
    await d.stop();
  }
});

test('Live Photo motion detection and >300 picks + overlapping ranges on one clip', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-lp-'));
  const d = await startTestDaemon('p3-12-13');
  try {
    // Live Photo detection (paired .HEIC + .MOV and short <= 3.6 s video)
    const mov = path.join(tmp, 'IMG_1001.MOV');
    const heic = path.join(tmp, 'IMG_1001.HEIC');
    fs.writeFileSync(mov, '');
    fs.writeFileSync(heic, '');
    assert.equal(isLivePhotoClip({ type: 'video', duration: 3.9 }, mov), true, 'paired HEIC+MOV detected as Live Photo');
    assert.equal(isLivePhotoClip({ type: 'video', duration: 2.8 }, path.join(tmp, 'short.mov')), true, 'short <= 3.6s clip preserves full motion');
    assert.equal(isLivePhotoClip({ type: 'video', duration: 12.0 }, path.join(tmp, 'long.mov')), false);

    // Cut0 accepts > 300 ranges (320 picks) AND two overlapping ranges on one clip in a branch!
    const store = d.store;
    store.createProject(DAEMON, { id: 'big', title: 'Big' });
    const clipId = 'a0000000000000099';
    store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'big', {
      id: clipId, path: '/media/long.mov', type: 'video',
      probe: { duration: 400, width: 1920, height: 1080, fps: 30, rate: '30', audio: 'aac' },
    });
    assert.equal((await ownerPost(d, 'scene', { project: 'big', action: 'add', name: 'Selects' })).status, 201);
    const scId = (await boardGet(d, '/api/board/story?project=big')).json.film.children[0].id;
    const laneTok = await mint(d, 'editor', ['read', 'propose']);

    const ranges = [];
    // Include 2 explicitly overlapping ranges on the same clip (0..4 and 2..6) + 318 more = 320 picks (> 300)!
    ranges.push({ asset: clipId, in: 0, out: 4 });
    ranges.push({ asset: clipId, in: 2, out: 6 });
    for (let i = 2; i < 320; i++) {
      ranges.push({ asset: clipId, in: i, out: i + 1 });
    }
    const br = await tool(d, laneTok, 'propose', {
      project: 'big',
      branches: [{ scene: scId, label: '320 picks with overlap', rationale: 'test >300 picks and overlapping ranges', ranges }],
    });
    assert.equal(br.status, 201, br.text);
    assert.equal(br.json.records.branches.length, 1);
  } finally {
    await d.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// No place of one trip is written into the stop list: the words that name places come from the
// project's own places, and every month is a month.
test('speech-meta: a project\'s own places are not names; months are not names; nothing about one trip', async () => {
  // A made-up place: without it among the project's places it reads as a name, with it it does not.
  assert.equal(detectNameMentionLocal('we walked to Larkmere today', new Set()), true);
  assert.equal(detectNameMentionLocal('we walked to Larkmere today', new Set(), placeWordsOf(['Larkmere harbour'])), false);
  for (const month of ['February', 'March', 'April', 'June', 'July', 'August', 'September', 'October']) {
    assert.equal(detectNameMentionLocal(`see you in ${month} then`, new Set()), false, month);
  }
  // A known person is still a name, a place word or not.
  assert.equal(detectNameMentionLocal('where is Robin going', new Set(['robin']), placeWordsOf(['Larkmere'])), true);

  const d = await startTestDaemon('speech-places');
  try {
    const store = d.store;
    store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const a1 = 'a0000000000000091';
    const a2 = 'a0000000000000092';
    store.recordAsset(probe, 'reel', { id: a1, path: '/media/p1.mov', type: 'video', probe: { duration: 10, width: 1920, height: 1080, fps: 30, rate: '30', audio: 'aac' } });
    store.recordAsset(probe, 'reel', { id: a2, path: '/media/p2.mov', type: 'video', probe: { duration: 10, width: 1920, height: 1080, fps: 30, rate: '30', audio: 'aac' } });
    const r = store.startRun(extractorActor('ex', 'test', '6'), 'reel', { asset: a1 });
    store.observe(r, [
      { name: 'speech.text', about: { asset: a1, in: '1', out: '3' }, value: { text: 'we finally made it to Brackwater', speaker: 'speaker-1' }, text: 'we finally made it to Brackwater', class: 'P' },
      { name: 'speech.text', about: { asset: a2, in: '1', out: '3' }, value: { text: 'we finally made it to Brackwater', speaker: 'speaker-1' }, text: 'we finally made it to Brackwater', class: 'P' },
    ]);
    const before = (await boardGet(d, '/api/board/speech-meta?project=reel')).json;
    assert.ok(before.lines.every((l) => l.mentions_person_name === true), 'an unknown capitalised word reads as a name');
    // The project's own place, read from the frames: now the same line names no person.
    const rv = store.startRun(extractorActor('vlm', 'test', '6'), 'reel', { asset: a2 });
    store.observe(rv, [{ name: 'vlm.shot', about: { asset: a2, in: '0', out: '6' }, value: { shot_description: 'A pier', place_setting: 'Brackwater pier' } }]);
    const after = (await boardGet(d, '/api/board/speech-meta?project=reel')).json;
    assert.equal(after.mentions_person_name_count, 0);
    assert.ok(!JSON.stringify(after).includes('Brackwater'), 'no word of the place leaves the read');
  } finally {
    await d.stop();
  }
});
