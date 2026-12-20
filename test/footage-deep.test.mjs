// What cut0 knows of the footage, layer by layer.
// Covers:
// 1. Time-ranged facts with raw numeric measurements + analyzer/version provenance across all layers.
// 2. Non-destructive single-layer re-run (POST /api/owner/reanalyse, lead ingest tool layer option)
//    and run-to-run diff via cut0://analyzers/<project>?run_a=...&run_b=... + historical cut0://facts reads.
// 3. Single-query compound search via cut0://footage/<project> (handheld + laughing + outdoor +
//    same person + no speech; multi-camera takes; best openings; beat-aligned/off-beat cuts;
//    measured concept links; track-first people clusters with clips & times).
// 4. Enriched screen clip list (/api/board/media per-clip + per-moment + top-level people + new facets),
//    /api/board/asset/<id>/record (analysis + analyzer_history), and /api/board/concepts?project=.
// 5. Security: whole/partial holds, Class N path stripping, Class P speech gating, D-only token cap,
//    bound-token 404 isolation, verifyChain() and rebuildViews() parity.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, boardGet, board, ownerPost, tool, mint, request, bearer } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { continuityOf } from '../src/continuity.mjs';
import { recordsOf, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';

const readUri = (d, token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });
const boardPost = (d, p, body) => request(`http://127.0.0.1:${d.port}${p}`, { method: 'POST', body, headers: board(d) });

function makeUnitVec(seedIdx, dim = 128) {
  const arr = new Float32Array(dim);
  for (let i = 0; i < dim; i++) {
    arr[i] = Math.sin((i + 1) * (seedIdx + 1) * 0.73) + (i === seedIdx ? 5.0 : 0);
  }
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += arr[i] * arr[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < dim; i++) arr[i] /= norm;
  return Buffer.from(arr.buffer).toString('base64');
}

function seedDeepProject(store, project, { idA, idB, idC, idSong, media }) {
  store.createProject(DAEMON, { id: project, title: 'Deep Audit Project' });
  const probe = extractorActor('probe', 'ffprobe', 'ffprobe 8.1');
  store.recordAsset(probe, project, { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30', width: 1920, height: 1080, sound: true } });
  store.recordAsset(probe, project, { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 10, rate: '25', width: 1920, height: 1080, sound: true } });
  store.recordAsset(probe, project, { id: idC, path: media['held.mp4'], type: 'video', probe: { duration: 6, rate: '30', width: 1920, height: 1080, sound: true } });
  store.recordAsset(probe, project, { id: idSong, path: media['tone.wav'], type: 'audio', probe: { duration: 12, sound: true } });

  // Meta (camera + creation time within 20s so idA and idB are a two-camera take group!).
  const metaEnv = extractorActor('meta', 'ffprobe', 'ffprobe 8.1');
  const metaRun = store.startRun(metaEnv, project, { params: { tool: 'meta' } });
  store.observe(metaRun, [
    { name: 'meta.camera', about: { asset: idA, in: null, out: null }, value: { make: 'Apple', model: 'iPhone 17 Pro', label: 'Apple iPhone 17 Pro' } },
    { name: 'meta.taken', about: { asset: idA, in: null, out: null }, value: { time: '2025-06-10T10:15:00Z', day: '2025-06-10' } },
    { name: 'meta.camera', about: { asset: idB, in: null, out: null }, value: { make: 'DJI', model: 'Osmo Pocket 3', label: 'DJI Osmo Pocket 3' } },
    { name: 'meta.taken', about: { asset: idB, in: null, out: null }, value: { time: '2025-06-10T10:15:18Z', day: '2025-06-10' } },
    { name: 'meta.camera', about: { asset: idC, in: null, out: null }, value: { make: 'Apple', model: 'iPhone 17 Pro', label: 'Apple iPhone 17 Pro' } },
    { name: 'meta.taken', about: { asset: idC, in: null, out: null }, value: { time: '2025-06-10T12:00:00Z', day: '2025-06-10' } },
  ]);

  // Vision Run 1 (cut0-extract 5):
  // Clip A: handheld jitter + outdoor/mountain labels + close-up face + medium aesthetics + shot change at t=5.
  // Clip B: locked/smooth camera + outdoor/mountain/lake labels + wide framing (no face) + high aesthetics (great opening!).
  // Clip C: outdoor secret clip (will be held!).
  const visEnv1 = extractorActor('vision', 'Apple Vision', 'cut0-extract 5; macOS 26.7');
  const visRun1 = store.startRun(visEnv1, project, { params: { every: 1, size: 512 } });
  const framesA1 = [
    { t: 0.5, labels: [['outdoor', 0.92], ['mountain', 0.85]], faces: 1, people: 1, face_boxes: [{ box: [0.35, 0.2, 0.22, 0.30] }], moves: [0.06, -0.05], grow: 0.01, aesthetics: 0.45, utility: false, quality: { luma_mean: 0.52, luma_std: 0.18, clip_high: 0.01, clip_low: 0.01, saturation: 0.44, warmth: 0.08, sharpness: 140 } },
    { t: 1.5, labels: [['outdoor', 0.94], ['mountain', 0.84]], faces: 1, people: 1, face_boxes: [{ box: [0.36, 0.21, 0.22, 0.30] }], moves: [-0.07, 0.06], grow: -0.01, aesthetics: 0.50, utility: false, quality: { luma_mean: 0.53, luma_std: 0.19, clip_high: 0.01, clip_low: 0.01, saturation: 0.46, warmth: 0.09, sharpness: 145 } },
    { t: 2.5, labels: [['outdoor', 0.91], ['sky', 0.80]], faces: 1, people: 1, face_boxes: [{ box: [0.34, 0.19, 0.22, 0.31] }], moves: [0.08, -0.04], grow: 0.02, aesthetics: 0.48, utility: false, quality: { luma_mean: 0.51, luma_std: 0.18, clip_high: 0.01, clip_low: 0.01, saturation: 0.45, warmth: 0.08, sharpness: 138 } },
    { t: 3.5, labels: [['outdoor', 0.93], ['mountain', 0.82]], faces: 1, people: 1, face_boxes: [{ box: [0.35, 0.20, 0.22, 0.30] }], moves: [-0.06, 0.05], grow: -0.01, aesthetics: 0.49, utility: false, quality: { luma_mean: 0.52, luma_std: 0.18, clip_high: 0.01, clip_low: 0.01, saturation: 0.45, warmth: 0.08, sharpness: 142 } },
    { t: 5.5, change: 1.05, labels: [['indoor', 0.88], ['table', 0.72]], faces: 1, people: 1, face_boxes: [{ box: [0.35, 0.22, 0.20, 0.28] }], moves: [0.01, 0.0], grow: 0.0, aesthetics: 0.25, utility: false, quality: { luma_mean: 0.35, luma_std: 0.12, clip_high: 0.0, clip_low: 0.05, saturation: 0.28, warmth: 0.03, sharpness: 95 } },
    { t: 6.5, labels: [['indoor', 0.87]], faces: 1, people: 1, face_boxes: [{ box: [0.35, 0.22, 0.20, 0.28] }], moves: [0.005, 0.0], grow: 0.0, aesthetics: 0.24, utility: false, quality: { luma_mean: 0.35, luma_std: 0.12, clip_high: 0.0, clip_low: 0.05, saturation: 0.28, warmth: 0.03, sharpness: 92 } },
    { t: 7.5, labels: [['indoor', 0.86]], faces: 1, people: 1, face_boxes: [{ box: [0.35, 0.22, 0.20, 0.28] }], moves: [0.005, 0.0], grow: 0.0, aesthetics: 0.22, utility: false, quality: { luma_mean: 0.34, luma_std: 0.12, clip_high: 0.0, clip_low: 0.05, saturation: 0.28, warmth: 0.03, sharpness: 90 } },
  ];
  const framesB = [
    { t: 0.5, labels: [['outdoor', 0.96], ['mountain', 0.94], ['lake', 0.91]], faces: 0, people: 0, moves: [0.002, 0.001], grow: 0.0, aesthetics: 0.88, utility: false, quality: { luma_mean: 0.58, luma_std: 0.22, clip_high: 0.005, clip_low: 0.005, saturation: 0.55, warmth: 0.12, sharpness: 210 } },
    { t: 1.5, labels: [['outdoor', 0.96], ['mountain', 0.93], ['lake', 0.90]], faces: 0, people: 0, moves: [0.002, 0.001], grow: 0.0, aesthetics: 0.90, utility: false, quality: { luma_mean: 0.59, luma_std: 0.22, clip_high: 0.005, clip_low: 0.005, saturation: 0.56, warmth: 0.12, sharpness: 215 } },
    { t: 2.5, labels: [['outdoor', 0.97], ['mountain', 0.95], ['lake', 0.92]], faces: 0, people: 0, moves: [0.001, 0.001], grow: 0.0, aesthetics: 0.91, utility: false, quality: { luma_mean: 0.59, luma_std: 0.22, clip_high: 0.005, clip_low: 0.005, saturation: 0.56, warmth: 0.12, sharpness: 220 } },
    { t: 3.5, labels: [['outdoor', 0.95], ['mountain', 0.93], ['lake', 0.89]], faces: 0, people: 0, moves: [0.002, 0.0], grow: 0.0, aesthetics: 0.89, utility: false, quality: { luma_mean: 0.58, luma_std: 0.22, clip_high: 0.005, clip_low: 0.005, saturation: 0.55, warmth: 0.12, sharpness: 212 } },
    { t: 4.5, labels: [['outdoor', 0.95], ['mountain', 0.92], ['lake', 0.89]], faces: 0, people: 0, moves: [0.002, 0.0], grow: 0.0, aesthetics: 0.89, utility: false, quality: { luma_mean: 0.58, luma_std: 0.22, clip_high: 0.005, clip_low: 0.005, saturation: 0.55, warmth: 0.12, sharpness: 210 } },
    { t: 5.5, labels: [['outdoor', 0.94], ['mountain', 0.91]], faces: 2, people: 2, face_boxes: [{ box: [0.2, 0.4, 0.07, 0.07] }, { box: [0.6, 0.4, 0.07, 0.07] }], moves: [0.002, 0.0], grow: 0.0, aesthetics: 0.82, utility: false, quality: { luma_mean: 0.56, luma_std: 0.21, clip_high: 0.005, clip_low: 0.005, saturation: 0.52, warmth: 0.10, sharpness: 195 } },
  ];
  const framesC = [
    { t: 0.5, labels: [['outdoor', 0.95], ['secret_park', 0.9]], faces: 1, people: 1, moves: [0.06, -0.05], grow: 0, aesthetics: 0.6, utility: false },
    { t: 1.5, labels: [['outdoor', 0.95], ['secret_park', 0.9]], faces: 1, people: 1, moves: [-0.06, 0.05], grow: 0, aesthetics: 0.6, utility: false },
  ];
  store.observe(visRun1, [
    { name: 'vision.frames', about: { asset: idA, in: '0', out: '10' }, value: { frames: framesA1, top: [['outdoor', 4], ['mountain', 3], ['indoor', 3]] } },
    { name: 'vision.frames', about: { asset: idB, in: '0', out: '10' }, value: { frames: framesB, top: [['outdoor', 6], ['mountain', 6], ['lake', 5]] } },
    { name: 'vision.frames', about: { asset: idC, in: '0', out: '6' }, value: { frames: framesC, top: [['outdoor', 2]] } },
  ]);

  // Motion observations (ydif + motion.held stutter on Clip A).
  const motEnv = extractorActor('motion', 'ffmpeg', 'ffmpeg 8.1');
  const motRun = store.startRun(motEnv, project, { params: { filter: 'signalstats' } });
  const motTimesA = Array.from({ length: 100 }, (_, i) => i * 0.1);
  const motValsA = motTimesA.map((t) => (t < 4.5 ? 7.5 : 1.2));
  store.observe(motRun, [
    { name: 'motion.ydif', about: { asset: idA, in: '0', out: '10' }, value: { times: motTimesA, values: motValsA, median: 5.4, p95: 8.2 } },
    { name: 'motion.held', about: { asset: idA, in: '0', out: '10' }, value: { count: 1, frames: [{ frame: 90, t: 3.0, ydif: 0.05, around: 7.5 }] } },
    { name: 'motion.ydif', about: { asset: idB, in: '0', out: '10' }, value: { times: motTimesA, values: motTimesA.map(() => 1.1), median: 1.1, p95: 1.5 } },
  ]);

  // Loudness observations (loudness.summary + loudness.momentary with clipping peak on Clip A).
  const loudEnv = extractorActor('loudness', 'ffmpeg', 'ffmpeg 8.1');
  const loudRun = store.startRun(loudEnv, project, { params: { filter: 'ebur128' } });
  const momA = Array.from({ length: 100 }, (_, i) => (i < 45 ? -13.5 : -24.0));
  const momB = Array.from({ length: 100 }, () => -28.0);
  store.observe(loudRun, [
    { name: 'loudness.summary', about: { asset: idA, in: '0', out: '10' }, value: { integrated: -16.2, lra: 9.5, true_peak: -0.2 } },
    { name: 'loudness.momentary', about: { asset: idA, in: '0', out: '10' }, value: { step: 0.1, values: momA } },
    { name: 'loudness.summary', about: { asset: idB, in: '0', out: '10' }, value: { integrated: -28.0, lra: 2.1, true_peak: -12.0 } },
    { name: 'loudness.momentary', about: { asset: idB, in: '0', out: '10' }, value: { step: 0.1, values: momB } },
  ]);

  // Sound windows:
  // Clip A: [0..4] laughter + wind, NO speech (speech < 0.05); [5..8] speech (0.92).
  // Clip B: [0..10] wind/water, NO speech.
  // Clip C: [0..4] laughter, NO speech (held!).
  const sndEnv = extractorActor('sound', 'Apple SoundAnalysis', 'cut0-extract 6; macOS 26.7');
  const sndRun = store.startRun(sndEnv, project, { params: { window_s: 1 } });
  const winA = [
    { t: 0, d: 1, speech: 0.02, top: [['laughter', 0.88], ['wind', 0.45]] },
    { t: 1, d: 1, speech: 0.03, top: [['laughter', 0.91], ['wind', 0.40]] },
    { t: 2, d: 1, speech: 0.01, top: [['laughter', 0.86], ['giggle', 0.62]] },
    { t: 3, d: 1, speech: 0.04, top: [['laughter', 0.82]] },
    { t: 4, d: 1, speech: 0.15, top: [['wind', 0.50]] },
    { t: 5, d: 1, speech: 0.92, top: [['speech', 0.92]] },
    { t: 6, d: 1, speech: 0.95, top: [['speech', 0.95]] },
    { t: 7, d: 1, speech: 0.90, top: [['speech', 0.90]] },
    { t: 8, d: 1, speech: 0.05, top: [['silence', 0.80]] },
    { t: 9, d: 1, speech: 0.05, top: [['silence', 0.80]] },
  ];
  const winB = Array.from({ length: 10 }, (_, i) => ({ t: i, d: 1, speech: 0.01, top: [['water', 0.72], ['wind', 0.51]] }));
  const winC = [
    { t: 0, d: 1, speech: 0.01, top: [['laughter', 0.95]] },
    { t: 1, d: 1, speech: 0.01, top: [['laughter', 0.94]] },
  ];
  store.observe(sndRun, [
    { name: 'sound.windows', about: { asset: idA, in: '0', out: '10' }, value: { windows: winA, top: [['laughter', 4], ['speech', 3]] } },
    { name: 'sound.windows', about: { asset: idB, in: '0', out: '10' }, value: { windows: winB, top: [['water', 10], ['wind', 10]] } },
    { name: 'sound.windows', about: { asset: idC, in: '0', out: '6' }, value: { windows: winC, top: [['laughter', 2]] } },
  ]);

  // Speech transcript (Class P) on Clip A [5..8].
  const spEnv = extractorActor('speech', 'Apple Speech', 'cut0-extract 6; macOS 26.7');
  const spRun = store.startRun(spEnv, project, { params: { locale: 'en-US' } });
  store.observe(spRun, [
    {
      name: 'speech.text',
      about: { asset: idA, in: '5', out: '8' },
      class: 'P',
      text: 'Look at that view over the summit',
      value: {
        text: 'Look at that view over the summit',
        speaker: 'speaker-1',
        words: [
          { w: 'Look', t: 5.1, d: 0.3 },
          { w: 'at', t: 5.5, d: 0.2 },
          { w: 'that', t: 5.8, d: 0.2 },
          { w: 'summit', t: 7.2, d: 0.5 },
        ],
      },
    },
  ]);

  // Moments on Clip A and Clip B.
  const segEnv = extractorActor('segment', 'cut0.segment', 'cut0.segment 1');
  const segRun = store.startRun(segEnv, project, { params: {} });
  store.observe(segRun, [
    { name: 'segment.moment', about: { asset: idA, in: '0', out: '4' }, value: { why: ['laughter burst'] } },
    { name: 'segment.moment', about: { asset: idA, in: '4', out: '10' }, value: { why: ['speech starts'] } },
    { name: 'segment.moment', about: { asset: idB, in: '0', out: '10' }, value: { why: ['wide opening'] } },
  ]);

  // Face detections (track-first clustering):
  // Person 1 appears in Clip A [0.5..3.5] AND Clip B [5.5], while Person 2 appears in Clip B [5.5] in the SAME frame (cannot-link!).
  const vecP1 = makeUnitVec(1);
  const vecP2 = makeUnitVec(7);
  const faceEnv = extractorActor('faces', 'Apple Vision', 'cut0-extract 6; macOS 26.7');
  const faceRun = store.startRun(faceEnv, project, { params: { every: 1, size: 768 } });
  store.observe(faceRun, [
    {
      name: 'vision.faces',
      about: { asset: idA, in: '0', out: '10' },
      value: {
        dims: 128,
        frames: [
          { t: 0.5, faces: [{ box: [0.35, 0.20, 0.22, 0.30], print_b64: vecP1, capture_quality: 0.85 }] },
          { t: 1.5, faces: [{ box: [0.36, 0.21, 0.22, 0.30], print_b64: vecP1, capture_quality: 0.88 }] },
          { t: 2.5, faces: [{ box: [0.34, 0.19, 0.22, 0.31], print_b64: vecP1, capture_quality: 0.86 }] },
          { t: 3.5, faces: [{ box: [0.35, 0.20, 0.22, 0.30], print_b64: vecP1, capture_quality: 0.84 }] },
        ],
      },
    },
    {
      name: 'vision.faces',
      about: { asset: idB, in: '0', out: '10' },
      value: {
        dims: 128,
        frames: [
          {
            t: 5.5,
            faces: [
              { box: [0.20, 0.40, 0.15, 0.25], print_b64: vecP1, capture_quality: 0.80 },
              { box: [0.60, 0.40, 0.15, 0.25], print_b64: vecP2, capture_quality: 0.78 },
            ],
          },
        ],
      },
    },
    {
      name: 'vision.faces',
      about: { asset: idC, in: '0', out: '6' },
      value: {
        dims: 128,
        frames: [{ t: 0.5, faces: [{ box: [0.3, 0.2, 0.2, 0.3], print_b64: vecP1, capture_quality: 0.8 }] }],
      },
    },
  ]);

  // Music observations on idSong: 120 BPM (beat every 0.5s, downbeat every 2.0s).
  const musEnv = extractorActor('music', 'cut0-extract', 'cut0-extract 6; macOS 26.7');
  const musRun = store.startRun(musEnv, project, { params: {} });
  const beats = Array.from({ length: 24 }, (_, i) => i * 0.5);
  const downbeats = [0, 2, 4, 6, 8, 10];
  store.observe(musRun, [
    { name: 'music.tempo', about: { asset: idSong, in: '0', out: '12' }, value: { bpm: 120, confidence: 0.96, meter: 4 } },
    { name: 'music.beats', about: { asset: idSong, in: '0', out: '12' }, value: { beats, downbeats, meter: 4 } },
    { name: 'music.section', about: { asset: idSong, in: '0', out: '4' }, value: { label: 'A', level: -18 } },
    { name: 'music.section', about: { asset: idSong, in: '4', out: '12' }, value: { label: 'B', level: -11 } },
    { name: 'music.mark', about: { asset: idSong, in: '4', out: '4' }, value: { kind: 'drop', confidence: 0.93, lift_db: 7.2 } },
    { name: 'music.phrase', about: { asset: idSong, in: '0', out: '4' }, value: { bars: 2, confidence: 0.9 } },
  ]);

  return { visRun1, motRun, loudRun, sndRun, faceRun, musRun, framesA1 };
}

test('time-ranged facts with raw measurements, analyzer provenance, non-destructive re-run + compare, single-query footage door, screen media enrichment, and privacy isolation', async () => {
  const dir = tmpDir('footage-deep');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'held.mp4', 'tone.wav']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;
  const idC = (await contentId(media['held.mp4'])).id;
  const idSong = (await contentId(media['tone.wav'])).id;

  const d = await startTestDaemon('footage-deep-d', { dataDir: path.join(dir, 'data'), fcpWatch: false });
  try {
    const seeded = seedDeepProject(d.store, 'deep', { idA, idB, idC, idSong, media });
    d.store.createProject(DAEMON, { id: 'other', title: 'Isolated Other Project' });

    // Enable vision.faces on 'deep', name person-1 -> "Alex", and hold Clip C completely.
    assert.equal((await ownerPost(d, 'setting', { project: 'deep', name: 'vision.faces', value: true })).status, 201);
    assert.equal((await ownerPost(d, 'name_person', { project: 'deep', person: 'person-1', name: 'Alex' })).status, 201);
    assert.equal((await ownerPost(d, 'hold', { project: 'deep', asset: idC, hold: true })).status, 201);

    const lane = await mint(d, 'editor-lead', ['read', 'propose', 'post', 'export']);
    const boundOther = d.store.mintToken(DAEMON, { lane: 'other-only', scopes: ['read'], budget: { project: 'other' } }).token;
    const dOnlyTok = d.store.mintToken(DAEMON, { lane: 'd-only', scopes: ['read'], classes: ['D'] }).token;

    // 1. Add a second, newer vision run on Clip A WITHOUT throwing away visRun1 (non-destructive re-run!).
    const visEnv2 = extractorActor('vision', 'Apple Vision', 'cut0-extract 6; macOS 26.7');
    const visRun2 = d.store.startRun(visEnv2, 'deep', { params: { every: 1, size: 512 } });
    const framesA2 = seeded.framesA1.map((f) => ({
      ...f,
      labels: f.t < 4 ? [...f.labels, ['ridge', 0.81]] : f.labels,
      aesthetics: Number((f.aesthetics + 0.15).toFixed(3)),
    }));
    d.store.observe(visRun2, [
      { name: 'vision.frames', about: { asset: idA, in: '0', out: '10' }, value: { frames: framesA2, top: [['outdoor', 4], ['ridge', 4], ['mountain', 3]] } },
    ]);

    // 2. Verify cut0://analyzers/deep lists every analyzer + version and compares visRun1 vs visRun2!
    const anList = await readUri(d, lane, 'cut0://analyzers/deep');
    assert.equal(anList.status, 200, anList.text);
    const visEntries = anList.json.analyzers.filter((a) => a.extractor === 'cut0.vision');
    assert.ok(visEntries.length >= 2, `both v5 and v6 vision versions recorded: ${JSON.stringify(visEntries)}`);

    const anDiff = await readUri(d, lane, `cut0://analyzers/deep?asset=${idA}&run_a=${seeded.visRun1}&run_b=${visRun2}`);
    assert.equal(anDiff.status, 200, anDiff.text);
    assert.ok(anDiff.json.comparison?.diff, 'run comparison returned');
    assert.ok(anDiff.json.comparison.diff.added_count > 0, `new "ridge" label appears in added: ${JSON.stringify(anDiff.json.comparison.diff)}`);
    assert.ok(anDiff.json.comparison.diff.changed_count > 0, 'aesthetics delta appears in changed');
    const aesChange = anDiff.json.comparison.diff.changed.find((c) => c.kind === 'visual_quality');
    assert.ok(aesChange && aesChange.numeric_deltas.aesthetics_mean > 0.1, `numeric delta reported: ${JSON.stringify(aesChange)}`);

    // Verify historical run query via cut0://facts/deep?include_history=true&run=<visRun1> returns v5 (no 'ridge'),
    // while default cut0://facts/deep returns latest v6 ('ridge' present!).
    const histFacts = await readUri(d, lane, `cut0://facts/deep?asset=${idA}&kind=vision_label&include_history=true&run=${seeded.visRun1}`);
    assert.equal(histFacts.status, 200, histFacts.text);
    assert.ok(!histFacts.json.facts.some((f) => f.label === 'ridge'), 'old run does not have ridge');
    assert.ok(histFacts.json.facts.every((f) => f.analyzer?.run === seeded.visRun1 && f.raw && typeof f.from_s === 'number'));

    const latestFacts = await readUri(d, lane, `cut0://facts/deep?asset=${idA}&kind=vision_label`);
    assert.equal(latestFacts.status, 200, latestFacts.text);
    assert.ok(latestFacts.json.facts.some((f) => f.label === 'ridge'), 'latest run has ridge');

    // 3. Verify EVERY derived fact kind carries [from_s, to_s], raw numeric measurements, and analyzer provenance!
    const allFactsRes = await readUri(d, lane, `cut0://facts/deep?asset=${idA}&limit=200`);
    assert.equal(allFactsRes.status, 200, allFactsRes.text);
    const kinds = new Set(allFactsRes.json.facts.map((f) => f.kind));
    for (const k of ['vision_label', 'camera_motion', 'motion_level', 'motion_stutter', 'loudness_level', 'audio_clipping', 'visual_quality', 'shot_change', 'shot_framing', 'speech_silence', 'sound_event', 'face_appearance', 'moment']) {
      assert.ok(kinds.has(k), `missing derived time-ranged fact kind: ${k} (have: ${[...kinds].join(', ')})`);
    }
    for (const f of allFactsRes.json.facts) {
      assert.equal(typeof f.from_s, 'number', `${f.kind} has from_s`);
      assert.equal(typeof f.to_s, 'number', `${f.kind} has to_s`);
      assert.ok(f.raw && typeof f.raw === 'object', `${f.kind} keeps raw numeric measurement`);
      assert.ok(f.analyzer && typeof f.analyzer.name === 'string' && typeof f.analyzer.version === 'string', `${f.kind} records analyzer + version`);
    }

    // Stored agent range fact with raw + analyzer provenance survives rebuildViews()!
    const propFact = await tool(d, lane, 'propose', {
      project: 'deep',
      facts: [{
        asset: idA, from_s: 0.5, to_s: 3.5, kind: 'action', label: 'laughing on ridge',
        raw: { smile_score: 0.91 }, analyzer: 'local-vlm', analyzer_version: 'vlm-1.0',
      }],
    });
    assert.equal(propFact.status, 201, propFact.text);
    const rfId = propFact.json.records.facts[0];
    const rfRead = await readUri(d, lane, `cut0://fact/${rfId}`);
    assert.equal(rfRead.status, 200, rfRead.text);
    assert.deepEqual(rfRead.json.fact.raw, { smile_score: 0.91 });
    assert.equal(rfRead.json.fact.analyzer.name, 'local-vlm');
    assert.equal(rfRead.json.fact.analyzer.version, 'vlm-1.0');

    // 4. Single-query agent door (cut0://footage/deep):
    // Q1: "every handheld shot of the same person laughing, outdoors, with no speech" in ONE query!
    // Private person name "Alex" is Class P until share.private is on, while unnamed person-1 works in Class D.
    const q1PrivateBlocked = await readUri(d, lane, 'cut0://footage/deep?camera_motion=handheld&person=Alex&sound=laughter&seen=outdoor&no_speech=true');
    assert.equal(q1PrivateBlocked.status, 200, q1PrivateBlocked.text);
    assert.equal(q1PrivateBlocked.json.count, 0, 'Class P person name withheld before share.private');

    const q1Unnamed = await readUri(d, lane, 'cut0://footage/deep?camera_motion=handheld&person=person-1&sound=laughter&seen=outdoor&no_speech=true');
    assert.equal(q1Unnamed.status, 200, q1Unnamed.text);
    assert.equal(q1Unnamed.json.count, 1, `Q1 unnamed person-1 matches handheld laughing outdoor no-speech span on Clip A: ${q1Unnamed.text}`);

    assert.equal((await ownerPost(d, 'setting', { project: 'deep', name: 'share.private', value: true })).status, 201);
    const q1 = await readUri(d, lane, 'cut0://footage/deep?camera_motion=handheld&person=Alex&sound=laughter&seen=outdoor&no_speech=true&limit=10');
    assert.equal(q1.status, 200, q1.text);
    assert.equal(q1.json.count, 1, `Q1 matches exact handheld laughing outdoor no-speech span on Clip A (and excludes held Clip C): ${q1.text}`);
    assert.equal(q1.json.matches[0].asset, idA);
    assert.ok(q1.json.matches[0].from_s >= 0 && q1.json.matches[0].to_s <= 4.1, `Q1 excludes speech span [5..8]: [${q1.json.matches[0].from_s}, ${q1.json.matches[0].to_s}]`);
    assert.equal(q1.json.matches[0].measurements.camera_motion.label, 'handheld');
    assert.equal(typeof q1.json.matches[0].measurements.camera_motion.speed_mean, 'number');
    assert.equal(q1.json.matches[0].measurements.no_speech, true);
    // The whole of Clip A has quiet stretches and speech from 5 to 8 s: it is not a clip with no speech.
    const whole = (await readUri(d, lane, `cut0://footage/deep?asset=${idA}&limit=10`)).json.matches.find((m) => m.from_s < 5 && m.to_s > 8);
    assert.ok(whole, 'the plain read gives the whole clip');
    assert.ok(whole.sound.includes('speech'));
    assert.equal(whole.measurements.no_speech, false);
    assert.equal(whole.measurements.speech_silence, undefined);
    const quiet = (await readUri(d, lane, `cut0://footage/deep?asset=${idB}&limit=10`)).json.matches.find((m) => m.from_s < 1 && m.to_s > 9);
    assert.equal(quiet.measurements.no_speech, true, 'nobody speaks in Clip B');

    // Q2: "all takes of the same moment from two cameras"
    const q2 = await readUri(d, lane, 'cut0://footage/deep?view=takes&window_s=60');
    assert.equal(q2.status, 200, q2.text);
    assert.equal(q2.json.pairs.length, 1, `two-camera take pair detected: ${q2.text}`);
    const takeAssets = q2.json.pairs[0].takes.map((c) => c.asset).sort();
    assert.deepEqual(takeAssets, [idA, idB].sort());

    // Q3: "the best three openings of a place"
    const q3 = await readUri(d, lane, 'cut0://footage/deep?view=clips&seen=outdoor&sort=opening&limit=3');
    assert.equal(q3.status, 200, q3.text);
    assert.equal(q3.json.matches[0].asset, idB, 'smooth wide high-aesthetics Clip B ranks #1 opening over shaky handheld Clip A');
    assert.ok(typeof q3.json.matches[0].opening_score === 'number');

    // Q4: "where a cut point lands on the music's beat" (including both aligned_cuts AND off_beat_cuts!)
    // Seed a real FCP sequence placing idA [0..4] (cut at 4.0s = ON downbeat!) and idB [0..3.3] (cut at 7.3s = OFF beat!),
    // with idSong underneath at 0..10s!
    const seqEnv = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
    const fcpDoc = {
      library: { libraryID: 'LIB-DEEP' },
      assets: [
        { uid: 'M-A', startR: '0s', durationR: '10s', uttype: 'public.mpeg-4', fps: 30, video: true, audio: true },
        { uid: 'M-B', startR: '0s', durationR: '10s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true },
        { uid: 'M-S', startR: '0s', durationR: '12s', uttype: 'public.mpeg-4-audio', video: false, audio: true },
      ],
      projects: [{
        id: 'DEEP-P1', name: 'Main Cut', event: 'Day 1', durationR: '10s', duration: 10, frameDuration: '1/30s', fps: 30, frameSize: [1920, 1080],
        timeline: [
          {
            kind: 'clip', id: 'c1', lane: 0, startR: '0s', durationR: '4s', sourceStartR: '0s', assetUIDs: ['M-A'], tc: '00:00:00:00',
            connected: [{ kind: 'clip', id: 's1', lane: -1, startR: '0s', durationR: '10s', sourceStartR: '0s', assetUIDs: ['M-S'], tc: '00:00:00:00' }],
          },
          { kind: 'clip', id: 'c2', lane: 0, startR: '4s', durationR: '33/10s', sourceStartR: '0s', assetUIDs: ['M-B'], tc: '00:00:04:00' },
          { kind: 'clip', id: 'c3', lane: 0, startR: '73/10s', durationR: '27/10s', sourceStartR: '5s', assetUIDs: ['M-A'], tc: '00:00:07:09' },
        ],
      }],
    };
    const { assets: fcpAssets, items: fcpItems } = recordsOf(fcpDoc, {
      keepNames: true,
      files: { 'M-A': { content_id: idA }, 'M-B': { content_id: idB }, 'M-S': { content_id: idSong } },
    });
    const seqRun = d.store.startRun(seqEnv, 'deep', { params: { library: 'LIB-DEEP', digest: 'seq-beat-1', names: true } });
    for (const a of fcpAssets) d.store.recordAsset(seqEnv, 'deep', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
    d.store.observe(seqRun, fcpItems);
    const seqId = sequenceAssetId('DEEP-P1');
    assert.equal((await ownerPost(d, 'film', { project: 'deep', imported: true, parts: [{ name: 'Main', current: seqId, versions: [seqId] }] })).status, 201);

    const q4 = await readUri(d, lane, 'cut0://footage/deep?view=beats');
    assert.equal(q4.status, 200, q4.text);
    assert.equal(q4.json.songs.length, 1);
    assert.equal(q4.json.songs[0].bpm, 120);
    assert.equal(q4.json.beat_sync.available, true);
    assert.ok(Array.isArray(q4.json.beat_sync.aligned_cuts) && q4.json.beat_sync.aligned_cuts.length >= 1, `aligned_cuts exposed: ${JSON.stringify(q4.json.beat_sync)}`);
    assert.ok(Array.isArray(q4.json.beat_sync.off_beat_cuts) && q4.json.beat_sync.off_beat_cuts.length >= 1, `off_beat_cuts exposed: ${JSON.stringify(q4.json.beat_sync)}`);
    assert.ok(q4.json.beat_sync.aligned_cuts.some((c) => Math.abs(c.film_at_s - 4.0) < 0.05 && c.is_downbeat === true), '4.0s downbeat cut reported as aligned');

    // Also verify continuityOf directly exposes aligned_cuts.
    const cont = continuityOf(d.store, 'deep', { reader: { owner: true, seen: () => true, shown: () => true } });
    assert.ok(cont.beat_sync.aligned_cuts.length >= 1);

    // People view & track-first clustering (same-frame cannot-link keeps person-1 and person-2 separate,
    // while matching person-1 across Clip A and Clip B!).
    const peopleView = await readUri(d, lane, 'cut0://footage/deep?view=people');
    assert.equal(peopleView.status, 200, peopleView.text);
    assert.equal(peopleView.json.clustering.algorithm, 'track-first-v2');
    assert.equal(peopleView.json.people.length, 2, 'two distinct people (cannot-link respected)');
    const alex = peopleView.json.people.find((p) => p.name === 'Alex');
    assert.ok(alex && alex.recurring === true && alex.clips.length === 2, `Alex recurs across Clip A and Clip B (not held Clip C): ${JSON.stringify(alex)}`);

    // Measurable concepts view!
    const conceptsView = await readUri(d, lane, 'cut0://footage/deep?view=concepts');
    assert.equal(conceptsView.status, 200, conceptsView.text);
    assert.ok(conceptsView.json.linked_concepts >= 1, `concepts linked to real measured ranges: ${conceptsView.text}`);

    // cut0://range enrichment!
    const rng = await readUri(d, lane, `cut0://range/${idA}/0-4`);
    assert.equal(rng.status, 200, rng.text);
    assert.ok(Array.isArray(rng.json.camera_motion) && rng.json.camera_motion.length >= 1);
    assert.ok(Array.isArray(rng.json.framing) && rng.json.framing.length >= 1);
    assert.ok(Array.isArray(rng.json.visual_quality) && rng.json.visual_quality.length >= 1);
    assert.ok(rng.json.analyzers && Object.keys(rng.json.analyzers).length >= 3);

    // 5. Enriched screen clip list: /api/board/media, /api/board/asset/<id>/record, /api/board/concepts?project=
    const mediaRes = await boardGet(d, '/api/board/media?project=deep');
    assert.equal(mediaRes.status, 200, mediaRes.text);
    const clipA = mediaRes.json.assets.find((i) => i.id === idA);
    assert.ok(clipA, 'Clip A in board media');
    assert.ok(Array.isArray(clipA.seen) && clipA.seen.some((s) => s.label === 'outdoor'), 'per-clip seen');
    assert.ok(clipA.people && Array.isArray(clipA.people.clusters) && clipA.people.clusters.some((p) => p.name === 'Alex'), 'per-clip people clusters');
    assert.ok(clipA.motion && clipA.motion.camera_dominant === 'handheld' && typeof clipA.motion.median_ydif === 'number', 'per-clip motion');
    assert.ok(clipA.loudness && typeof clipA.loudness.integrated_lufs === 'number' && clipA.loudness.clipping === true, 'per-clip loudness');
    assert.ok(clipA.sound && Array.isArray(clipA.sound.top) && clipA.sound.top.some((s) => s.label === 'laughter') && clipA.sound.has_laughter === true, 'per-clip sound');
    assert.ok(clipA.quality && typeof clipA.quality.aesthetics_mean === 'number' && clipA.quality.framing_dominant === 'closeup', 'per-clip quality & framing');
    assert.ok(Array.isArray(clipA.moments) && clipA.moments.length >= 2 && Array.isArray(clipA.moments[0].seen), 'per-moment facts carried for screen');
    assert.ok(clipA.analyzers && clipA.analyzers.vision, 'per-clip analyzers provenance');
    assert.ok(Array.isArray(mediaRes.json.people) && mediaRes.json.people.some((p) => p.name === 'Alex' && p.clips.length >= 2), 'top-level people with clips & times');
    assert.ok(mediaRes.json.facets.seen.length > 0 && mediaRes.json.facets.camera_motion.length > 0 && mediaRes.json.facets.framing.length > 0 && mediaRes.json.facets.person.length > 0, 'new media facets populated');

    // Filter /api/board/media by new facets (supporting both person name and person id)!
    const filteredMedia = await boardGet(d, '/api/board/media?project=deep&camera_motion=handheld&seen=outdoor&person=Alex');
    assert.equal(filteredMedia.status, 200, filteredMedia.text);
    assert.deepEqual(filteredMedia.json.assets.map((i) => i.id), [idA]);

    // /api/board/asset/<id>/record includes analysis & analyzer_history!
    const recRes = await boardGet(d, `/api/board/asset/${idA}/record`);
    assert.equal(recRes.status, 200, recRes.text);
    assert.ok(recRes.json.analysis && recRes.json.analysis.motion.camera_dominant === 'handheld');
    assert.ok(Array.isArray(recRes.json.analyzer_history) && recRes.json.analyzer_history.filter((a) => a.extractor === 'cut0.vision').length >= 2);

    // /api/board/concepts?project=deep carries measured_count!
    const boardConcepts = await boardGet(d, '/api/board/concepts?project=deep');
    assert.equal(boardConcepts.status, 200, boardConcepts.text);
    assert.ok(boardConcepts.json.concepts.some((c) => c.measured_count > 0), 'concepts enriched with measured_count');

    // 6. Security & privacy isolation:
    // Class N paths never appear in footage/analyzers/facts/range!
    const mediaDir = path.dirname(media['clip30.mp4']);
    for (const res of [q1, q2, q3, q4, anList, anDiff, allFactsRes, rng]) {
      assert.ok(!res.text.includes(mediaDir) && !res.text.includes('clip30.mp4') && !res.text.includes('held.mp4'), 'no Class N path/filename leak');
    }
    // Held Clip C never appears in agent footage or facts!
    assert.ok(!q1.text.includes(idC) && !peopleView.text.includes(idC));
    const heldFacts = await readUri(d, lane, `cut0://facts/deep?asset=${idC}`);
    assert.equal(heldFacts.status, 200, heldFacts.text);
    assert.equal(heldFacts.json.facts.length, 0, 'held asset facts withheld from agent');

    // Class P speech_q withheld until share.speech: true, and still withheld from D-only token!
    const spBefore = await readUri(d, lane, 'cut0://footage/deep?speech_q=summit');
    assert.equal(spBefore.status, 200, spBefore.text);
    assert.equal(spBefore.json.count, 0);
    assert.ok(spBefore.json.withheld, 'speech_q withheld when share.speech is off');

    assert.equal((await ownerPost(d, 'setting', { project: 'deep', name: 'share.speech', value: true })).status, 201);
    const spAfter = await readUri(d, lane, 'cut0://footage/deep?speech_q=summit');
    assert.equal(spAfter.status, 200, spAfter.text);
    assert.equal(spAfter.json.count, 1);
    assert.equal(spAfter.json.matches[0].asset, idA);

    const spDOnly = await readUri(d, dOnlyTok, 'cut0://footage/deep?speech_q=summit');
    assert.equal(spDOnly.status, 200, spDOnly.text);
    assert.equal(spDOnly.json.count, 0, 'D-only token cannot read Class P speech');

    // Bound-token 404 isolation!
    assert.equal((await readUri(d, boundOther, 'cut0://footage/deep')).status, 404);
    assert.equal((await readUri(d, boundOther, 'cut0://analyzers/deep')).status, 404);

    // Non-destructive single-layer re-run APIs (POST /api/owner/reanalyse and lead ingest { layer }):
    const reOwner = await boardPost(d, '/api/owner/reanalyse', { project: 'deep', layer: 'motion', assets: [idA], downstream: false });
    assert.equal(reOwner.status, 201, reOwner.text);
    assert.equal(reOwner.json.layer, 'motion');
    assert.equal(reOwner.json.preserves_history, true);
    assert.ok(reOwner.json.queued >= 1);

    const reLead = await tool(d, d.leadToken, 'ingest', { project: 'deep', layer: 'loudness', assets: [idA], downstream: false });
    assert.equal(reLead.status, 200, reLead.text);
    assert.equal(reLead.json.layer, 'loudness');
    assert.equal(reLead.json.preserves_history, true);

    // verifyChain() and rebuildViews() parity!
    assert.equal(d.store.verifyChain().ok, true);
    const beforeRf = d.store.getRangeFact(rfId);
    d.store.rebuildViews();
    const afterRf = d.store.getRangeFact(rfId);
    assert.deepEqual(afterRf, beforeRf, 'range fact with raw + analyzer provenance survives rebuildViews');
  } finally {
    await d.stop();
  }
});
