// Targeted Multimodal Signal Fusion tests (src/signal-fusion.mjs):
// verifies deterministic on-camera vs off-camera speaker windows, reaction-shot candidates,
// J/L-cut split edits with exact rational frame math across camera rates, hold/privacy/share.speech
// gating, and agent door + board route integration on synthetic multi-track fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fuseClipSignals } from '../src/signal-fusion.mjs';
import { RATES, isOnGrid, readTv, ratSeconds, onGrid } from '../src/time.mjs';
import { DAEMON, OWNER, extractorActor } from '../src/store.mjs';
import { startTestDaemon, tmpDir, makeMedia, tool, boardGet, ownerPost } from './helpers.mjs';

const makeLoud = (durS, fn, step = 0.05) => ({
  t0: 0,
  step,
  values: Array.from({ length: Math.ceil(durS / step) + 1 }, (_, i) => fn(i * step)),
});

test('fuseClipSignals: classifies on-camera speaker vs off-camera voiceover, reactions, and J/L-cuts deterministically with exact frame math', () => {
  // Synthetic 16-second clip at 23.976 fps (24000/1001):
  //   0.0 - 5.0 s: Shot 0 - frontal speaker-1 on camera (lip-sync confirmed), speaks 1.0..4.5 s
  //   5.0 - 9.0 s: Shot 1 - listener person-2 nodding quietly (reaction cutaway) while speaker-1 continues off-camera VO 5.5..8.5 s
  //   9.0 - 13.0 s: Shot 2 - B-roll scenery (no face), off-camera voiceover 9.5..12.2 s
  //  13.0 - 16.0 s: Shot 3 - post-line smiling face of person-1 (post_line_reaction, laughter in sound.windows)
  const frames = [];
  for (let t = 0; t <= 15.75; t += 0.25) {
    if (t < 5.0) {
      frames.push({ t, face_boxes: [{ box: [0.35, 0.2, 0.22, 0.28], yaw: 0.08 }], faces: 1 });
    } else if (t < 9.0) {
      frames.push({ t, face_boxes: [{ box: [0.4, 0.22, 0.2, 0.26], yaw: 0.12 }], faces: 1 });
    } else if (t < 13.0) {
      frames.push({ t, face_boxes: [], faces: 0 });
    } else {
      frames.push({ t, face_boxes: [{ box: [0.38, 0.2, 0.24, 0.3], yaw: 0.05 }], faces: 1 });
    }
  }

  const input = {
    asset: 'a0123456789abcdef',
    duration_s: 16.0,
    rate: '24000/1001',
    speechLines: [
      { in_s: 1.0, out_s: 2.6, speaker: 'speaker-1', text: 'First synthetic line.' },
      { in_s: 2.9, out_s: 4.5, speaker: 'speaker-1', text: 'Continues after short breath.' },
      { in_s: 5.5, out_s: 8.5, speaker: 'speaker-1', text: 'Off camera over listener shot.' },
      { in_s: 9.5, out_s: 12.2, speaker: 'speaker-2', text: 'Voiceover over empty scenery.' },
    ],
    speechFaces: [
      { in_s: 1.0, out_s: 4.5, speaker: 'speaker-1', face: { t: 2.0, box: [0.35, 0.2, 0.22, 0.28] }, moves_with: 0.82, by_chance: 0.005 },
      { in_s: 5.5, out_s: 8.5, speaker: 'speaker-1', face: null, why: 'the mouth that is seen does not move with the words' },
      { in_s: 9.5, out_s: 12.2, speaker: 'speaker-2', face: null, why: 'no face is seen' },
    ],
    visionFrames: frames,
    faceAppearances: [
      { t: 2.0, box: [0.35, 0.2, 0.22, 0.28], person_key: 'person-1' },
      { t: 6.5, box: [0.4, 0.22, 0.2, 0.26], person_key: 'person-2' },
      { t: 14.0, box: [0.38, 0.2, 0.24, 0.3], person_key: 'person-1' },
    ],
    clipShotsRecord: {
      rate: 24000 / 1001,
      frames: 384,
      first_s: 0,
      end_s: 16.0,
      changes: [
        { from: 120, to: 120, from_s: 5.005, to_s: 5.005, kind: 'cut' },
        { from: 216, to: 216, from_s: 9.009, to_s: 9.009, kind: 'cut' },
        { from: 312, to: 312, from_s: 13.013, to_s: 13.013, kind: 'cut' },
      ],
    },
    clipMarksRecord: {
      every_s: 0.5,
      looked: [0, 16],
      pictures: [],
      text: [{ n: 1, kind: 'put on', what: 'subtitles', box: [0.1, 0.85, 0.8, 0.1], in_s: 9.5, out_s: 12.5 }],
      logos: [],
    },
    loudness: makeLoud(16, (t) => ((t >= 1 && t <= 4.5) || (t >= 5.5 && t <= 8.5) || (t >= 9.5 && t <= 12.2) ? -16 : -44)),
    soundWindows: [
      { t: 1, d: 3.5, speech: 0.92, laugh: 0.02 },
      { t: 5.5, d: 3.0, speech: 0.88, laugh: 0.05 },
      { t: 9.5, d: 2.7, speech: 0.85, laugh: 0.01 },
      { t: 13.0, d: 2.5, speech: 0.05, laugh: 0.78 },
    ],
    motion: { t0: 0, step: 0.25, values: Array.from({ length: 65 }, () => 0.09) },
    beats: [1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 5.0, 6.0, 7.0, 8.0, 10.0, 11.0, 12.0, 13.0],
    downbeats: [2.0, 4.0, 6.0, 8.0, 10.0, 12.0],
  };

  const outA = fuseClipSignals(input);
  const outB = fuseClipSignals(input);
  assert.deepEqual(outA, outB, 'fusion output is 100% deterministic');

  const rate = RATES['23.976'];
  assert.equal(outA.rate, '24000/1001');
  assert.equal(outA.speaker_windows.length, 3, 'adjacent lines 1.0..2.6 and 2.9..4.5 merge across 0.3s gap, never across shot cuts');

  // Window 0: on-camera speaker-1 (person-1), merged 1.0..4.5 s
  const w0 = outA.speaker_windows[0];
  assert.equal(w0.kind, 'on_camera_speaker');
  assert.equal(w0.person_key, 'person-1');
  assert.ok(w0.confidence >= 0.85);
  assert.equal(w0.words, undefined, 'words omitted when includeWords is false');
  assert.equal(w0.has_overlay_mark, false);
  assert.ok(isOnGrid(readTv(w0.in_rat), rate) && isOnGrid(readTv(w0.out_rat), rate));

  // Window 1: off-camera voiceover over silent listener (mouth does not move)
  const w1 = outA.speaker_windows[1];
  assert.equal(w1.kind, 'off_camera_voiceover');
  assert.equal(w1.person_key, null);
  assert.match(w1.evidence.reason, /does not move/);

  // Window 2: off-camera voiceover over scenery + burned-in subtitle overlay flagged
  const w2 = outA.speaker_windows[2];
  assert.equal(w2.kind, 'off_camera_voiceover');
  assert.equal(w2.has_overlay_mark, true);

  // Reactions: Shot 1 (person-2 listening during off-camera VO) + Shot 3 (person-1 post-line laugh reaction)
  const listener = outA.reaction_candidates.find((r) => r.kind === 'listener_reaction');
  assert.ok(listener, 'detects listener_reaction during off-camera VO');
  assert.equal(listener.person_key, 'person-2');
  assert.ok(listener.in_s >= 4.8 && listener.out_s <= 9.2);
  assert.equal(listener.aligned_to.speech_index, 1);

  const postLine = outA.reaction_candidates.find((r) => r.kind === 'post_line_reaction');
  assert.ok(postLine, 'detects post_line_reaction after voiceover ends');
  assert.equal(postLine.person_key, 'person-1');
  assert.ok(postLine.evidence.laugh_conf >= 0.7);
  assert.ok(postLine.score >= 0.7);

  // J-cuts and L-cuts: exact rational frame math verified!
  const jCuts = outA.split_edits.filter((e) => e.kind === 'j_cut');
  const lCuts = outA.split_edits.filter((e) => e.kind === 'l_cut');
  assert.ok(jCuts.length >= 2, 'produces J-cut entry candidates');
  assert.ok(lCuts.length >= 2, 'produces L-cut exit candidates');
  for (const e of outA.split_edits) {
    assert.equal(e.split_frames, e.audio_cut_frame - e.video_cut_frame, 'exact integer frame delta');
    assert.ok(e.kind === 'j_cut' ? e.split_frames < 0 : e.split_frames > 0);
    assert.ok(isOnGrid(readTv(e.video_cut_rat), rate));
    assert.ok(isOnGrid(readTv(e.audio_cut_rat), rate));
    assert.ok(ratSeconds(e.split_rat).eq(onGrid(e.split_frames, rate)), 'exact rational split_rat');
  }
  // J-cut for window 0 snapped to downbeat at 2.0s!
  assert.equal(jCuts[0].snapped_to, 'downbeat');
});

test('fuseClipSignals: exact rational frame math across 23.976, 24, 25, 29.97, and 30 fps plus partial-hold exclusion', () => {
  for (const rateName of ['23.976', '24', '25', '29.97', '30']) {
    const rate = RATES[rateName];
    const out = fuseClipSignals({
      asset: 'a1111111111111111',
      duration_s: 10,
      rate: rateName,
      speechLines: [
        { in_s: 1.0, out_s: 4.0, speaker: 'speaker-1', text: 'Allowed window.' },
        { in_s: 5.0, out_s: 7.5, speaker: 'speaker-1', text: 'Overlaps held range.' },
      ],
      visionFrames: Array.from({ length: 20 }, (_, i) => ({ t: i * 0.5, face_boxes: [{ box: [0.3, 0.2, 0.2, 0.28], yaw: 0.1 }], faces: 1 })),
      loudness: makeLoud(10, () => -18),
      holds: [[5.2, 7.2]],
    });
    assert.equal(out.rate, rate.toString(), rateName);
    assert.equal(out.speaker_windows.length, 1, `${rateName}: held speech window excluded`);
    for (const w of out.speaker_windows) {
      assert.ok(isOnGrid(readTv(w.in_rat), rate) && isOnGrid(readTv(w.out_rat), rate), `${rateName} speaker on grid`);
    }
    for (const r of out.reaction_candidates) {
      assert.ok(r.out_s <= 5.2 || r.in_s >= 7.2, `${rateName}: reaction never overlaps held range`);
    }
    for (const e of out.split_edits) {
      assert.ok(isOnGrid(readTv(e.video_cut_rat), rate) && isOnGrid(readTv(e.audio_cut_rat), rate), `${rateName} split on grid`);
      assert.ok(ratSeconds(e.split_rat).eq(onGrid(e.split_frames, rate)), `${rateName} split_rat exact`);
    }
  }
});

test('cut0://fusion and /api/board/fusion enforce share.speech, holds, Class P isolation, and project bounds', async () => {
  const dir = tmpDir('signal-fusion');
  const media = await makeMedia(path.join(dir, 'footage'), ['clip30.mp4', 'held.mp4', 'tone.wav']);
  const d = await startTestDaemon('signal-fusion', { dataDir: path.join(dir, 'data'), workFolders: false, claudeCode: false, fcpWatch: false });
  try {
    d.store.createProject(DAEMON, { id: 'proj-a', title: 'Alpha Film' });
    d.store.createProject(DAEMON, { id: 'proj-b', title: 'Beta Film' });
    const a1 = 'a0000000000000001';
    const aHeld = 'a0000000000000002';
    const aSong = 'a0000000000000003';
    const probe = extractorActor('cut0.probe', '1');
    d.store.recordAsset(probe, 'proj-a', { id: a1, type: 'video', path: media['clip30.mp4'], probe: { duration: 12, rate: 25, width: 1280, height: 720 } });
    d.store.recordAsset(probe, 'proj-a', { id: aHeld, type: 'video', path: media['held.mp4'], probe: { duration: 10, rate: 25, width: 1280, height: 720 } });
    d.store.recordAsset(probe, 'proj-a', { id: aSong, type: 'audio', path: media['tone.wav'], probe: { duration: 15 } });

    const ext = extractorActor('cut0.test', 'test', '1');
    const runId = d.store.startRun(ext, 'proj-a', { tool: 'test', version: '1', params: {} });
    const obs = (asset, name, value, { in_s = null, out_s = null, cls = 'D' } = {}) => d.store.observe(runId, [
      { about: in_s !== null ? { asset, in: String(in_s), out: String(out_s) } : { asset }, name, class: cls, value },
    ]);
    obs(a1, 'speech.text', { text: 'SECRET_SPOKEN_PHRASE', speaker: 'speaker-1' }, { in_s: 1.0, out_s: 4.5, cls: 'P' });
    obs(a1, 'vision.frames', { frames: Array.from({ length: 24 }, (_, i) => ({ t: i * 0.5, face_boxes: i < 10 ? [{ box: [0.35, 0.2, 0.2, 0.28], yaw: 0.05 }] : [{ box: [0.4, 0.2, 0.22, 0.28], yaw: 0.1 }], faces: 1 })) });
    obs(a1, 'loudness.momentary', makeLoud(12, (t) => (t >= 1 && t <= 4.5 ? -17 : -45)));
    obs(a1, 'sound.windows', { windows: [{ t: 1, d: 3.5, speech: 0.9 }, { t: 5, d: 2, speech: 0.05, laugh: 0.7 }] });
    obs(a1, 'speech.face', { speaker: 'speaker-1', face: { t: 2.0, box: [0.35, 0.2, 0.2, 0.28] }, moves_with: 0.8, by_chance: 0.005 }, { in_s: 1.0, out_s: 4.5 });
    obs(aHeld, 'speech.text', { text: 'HELD_CLIP_LINE', speaker: 'speaker-1' }, { in_s: 1.0, out_s: 4.0, cls: 'P' });
    obs(aHeld, 'vision.frames', { frames: [{ t: 2.0, face_boxes: [{ box: [0.35, 0.2, 0.2, 0.28], yaw: 0.05 }], faces: 1 }] });
    obs(aSong, 'music.beats', { beats: [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0], downbeats: [1.0, 3.0] });

    // Hold aHeld completely + store a private person name to verify zero Class P name leakage.
    assert.equal((await ownerPost(d, 'hold', { project: 'proj-a', asset: aHeld, hold: true })).status, 201);
    assert.equal((await ownerPost(d, 'name_person', { project: 'proj-a', person: 'person-1', name: 'PRIVATE_ALICE_NAME' })).status, 201);

    const tokA = d.store.mintToken(DAEMON, { lane: 'editor-a', scopes: ['read'], budget: { project: 'proj-a' } }).token;
    const tokB = d.store.mintToken(DAEMON, { lane: 'editor-b', scopes: ['read'], budget: { project: 'proj-b' } }).token;

    // 1. With share.speech OFF, cut0://fusion returns speaker windows, reactions, and J/L-cuts with ZERO transcript words and ZERO held clips or private names.
    const rOff = await tool(d, tokA, 'read', { uri: 'cut0://fusion/proj-a?include_words=true' });
    assert.equal(rOff.status, 200, rOff.text);
    assert.equal(rOff.json.words_included, false);
    assert.equal(rOff.json.song_beat_grid, aSong);
    assert.equal(rOff.json.clips.length, 1);
    assert.equal(rOff.json.clips[0].asset, a1);
    assert.equal(rOff.json.clips[0].speaker_windows[0].kind, 'on_camera_speaker');
    assert.ok(!rOff.text.includes('SECRET_SPOKEN_PHRASE'), 'no spoken words when share.speech is off');
    assert.ok(!rOff.text.includes('HELD_CLIP_LINE'), 'held clip omitted');
    assert.ok(!rOff.text.includes(aHeld), 'held asset id omitted');
    assert.ok(!rOff.text.includes('PRIVATE_ALICE_NAME'), 'private person name never emitted');

    // 2. Bound token for proj-b cannot read proj-a fusion (404).
    const rOther = await tool(d, tokB, 'read', { uri: 'cut0://fusion/proj-a' });
    assert.equal(rOther.status, 404);

    // 3. Turn share.speech ON for proj-a: now include_words=true includes words, while held clip and private names stay excluded!
    assert.equal((await ownerPost(d, 'setting', { project: 'proj-a', name: 'share.speech', value: true })).status, 201);
    const rOn = await tool(d, tokA, 'read', { uri: `cut0://fusion/proj-a/${a1}?include_words=true` });
    assert.equal(rOn.status, 200, rOn.text);
    assert.equal(rOn.json.words_included, true);
    assert.equal(rOn.json.clips[0].speaker_windows[0].words, 'SECRET_SPOKEN_PHRASE');
    assert.ok(!rOn.text.includes('PRIVATE_ALICE_NAME'));

    // 4. Owner board route /api/board/fusion works identically.
    const rBoard = await boardGet(d, '/api/board/fusion?project=proj-a');
    assert.equal(rBoard.status, 200, rBoard.text);
    assert.equal(rBoard.json.clips.length, 1);
    assert.ok(rBoard.json.counts.j_cuts >= 1 && rBoard.json.counts.l_cuts >= 1);
  } finally {
    await d.stop();
  }
});
