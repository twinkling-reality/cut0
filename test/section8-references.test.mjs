import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, boardGet, ownerPost, tool } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { detectShotCuts, measureBeatCutShare } from '../src/reference-metrics.mjs';

test('detectShotCuts and measureBeatCutShare compute exact shot lengths and beat alignment', () => {
  // 10 s clip at 10 fps = 100 samples, baseline motion ~1.5, sharp visual cuts at 2.0 s, 5.0 s, 8.0 s.
  const times = [];
  const values = [];
  for (let i = 0; i < 100; i++) {
    const t = i * 0.1;
    times.push(t);
    values.push((i === 20 || i === 50 || i === 80) ? 45 : 1.5);
  }
  const shots = detectShotCuts({ times, values }, 10);
  assert.deepEqual(shots.cuts, [2, 5, 8]);
  assert.equal(shots.shot_count, 4);
  assert.deepEqual(shots.shot_lengths_s, [2, 3, 3, 2]);
  assert.equal(shots.avg_shot_s, 2.5);
  assert.equal(shots.median_shot_s, 2.5);

  // Beats every 1.0 s -> all 3 cuts land on a beat -> beat_cut_share === 1.
  const b1 = measureBeatCutShare(shots.cuts, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(b1.beat_cut_share, 1);
  assert.equal(b1.beat_aligned_cuts, 3);

  // Beats at [2.05, 5.5, 8.02] -> 2 of 3 cuts within 120 ms.
  const b2 = measureBeatCutShare(shots.cuts, [2.05, 5.5, 8.02]);
  assert.equal(b2.beat_aligned_cuts, 2);
  assert.equal(b2.beat_cut_share, 0.667);
});

test('measured reference video metrics, version comparison, and hold/bound enforcement', async () => {
  const dir = tmpDir('sec8-refs');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov']);
  const idRef = (await contentId(media['clip30.mp4'])).id;
  const idClip = (await contentId(media['clip25.mov'])).id;

  const d = await startTestDaemon('sec8-refs-d');
  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    d.store.createProject(DAEMON, { id: 'other', title: 'Other' });

    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'reel', { id: idRef, path: media['clip30.mp4'], reference: true, type: 'video', probe: { duration: 12, rate: '30' } });
    d.store.recordAsset(probe, 'reel', { id: idClip, path: media['clip25.mov'], reference: false, type: 'video', probe: { duration: 12, rate: '25' } });

    // Seed synthetic observations on the reference video:
    // - 12 s video with sharp cuts at 2.0 s, 4.0 s, 6.0 s, 8.0 s, 10.0 s (6 shots of 2.0 s each)
    // - Beats every 1.0 s -> 5/5 interior cuts on beat (beat_cut_share = 1.0)
    // - Song sections [0, 6] and [6, 12] with a clean hard cut at 6.0 s (constant -14 LUFS) and fade out over last 1.5 s
    const times = [];
    const ydif = [];
    for (let i = 0; i < 120; i++) {
      const t = i * 0.1;
      times.push(t);
      ydif.push([20, 40, 60, 80, 100].includes(i) ? 42 : 1.2);
    }
    const loudVals = [];
    for (let i = 0; i < 240; i++) {
      const t = i * 0.05;
      // Steady -14 LUFS until 10.5 s, then fades down to -30 LUFS at the end.
      loudVals.push(t >= 10.5 ? -30 : -14);
    }

    const rMotion = d.store.startRun(extractorActor('motion', 'test', '1'), 'reel', { asset: idRef });
    d.store.observe(rMotion, [{ name: 'motion.ydif', value: { times, values: ydif } }]);

    const rLoud = d.store.startRun(extractorActor('loudness', 'test', '1'), 'reel', { asset: idRef });
    d.store.observe(rLoud, [{ name: 'loudness.momentary', value: { t0: 0, step: 0.05, values: loudVals, unit: 'LUFS' } }]);

    const rMusic = d.store.startRun(extractorActor('music', 'test', '1'), 'reel', { asset: idRef });
    d.store.observe(rMusic, [
      { name: 'music.tempo', value: { bpm: 120, confidence: 0.9 } },
      { name: 'music.beats', value: { beats: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], downbeats: [0, 4, 8], meter: 4, unit: 's' } },
      { name: 'music.section', about: { asset: idRef, in: '0', out: '6' }, value: { n: 1, confidence: 0.8, level_db: -14 } },
      { name: 'music.section', about: { asset: idRef, in: '6', out: '12' }, value: { n: 2, confidence: 0.85, level_db: -14 } },
      { name: 'music.mark', about: { asset: idRef, in: '6', out: '6.2' }, value: { kind: 'drop', strength: 0.9 } },
    ]);

    // Build an owner version b1 with slower 6 s shots (2 shots of 6 s each = 12 s total -> 3x slower than reference's 2 s avg shot).
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Montage' })).status, 201);
    const scId = (await boardGet(d, '/api/board/story?project=reel')).json.film.children[0].id;
    const vRes = await ownerPost(d, 'version', {
      project: 'reel', scene: scId, label: 'Slow montage', direction: 'Two 6 s shots',
      ranges: [
        { asset: idClip, in: 0, out: 6 },
        { asset: idClip, in: 6, out: 12 },
      ],
    });
    assert.equal(vRes.status, 201, vRes.text);
    const b1 = vRes.json.ref;

    // Board read with version comparison.
    const refBoard = await boardGet(d, `/api/board/references?project=reel&version=${b1}`);
    assert.equal(refBoard.status, 200, refBoard.text);
    assert.equal(refBoard.json.references.length, 1);
    const ref = refBoard.json.references[0];
    assert.equal(ref.asset, idRef);
    assert.equal(ref.bpm, 120);
    assert.equal(ref.shots.shot_count, 6);
    assert.equal(ref.shots.avg_shot_s, 2);
    assert.equal(ref.beats.beat_cut_share, 1);
    assert.equal(ref.song_change_summary.hard_cuts, 1);
    assert.equal(ref.song_change_summary.drops, 1);
    assert.equal(ref.song_change_summary.dominant_style, 'hard_cut');
    assert.equal(ref.open.first_shot_s, 2);
    assert.equal(ref.open.lufs, -14);
    assert.equal(ref.end.last_shot_s, 2);
    assert.equal(ref.end.fade_out, true);

    assert.ok(ref.comparison, 'numeric comparison present');
    assert.equal(ref.comparison.avg_shot_delta_s, 4);
    assert.equal(ref.comparison.avg_shot_ratio, 3);
    assert.ok(ref.comparison.notes.some((n) => n.includes('3x, slower')), JSON.stringify(ref.comparison.notes));

    // Agent door read cut0://references/reel?version=b1 works for reel token and hides held reference.
    const tokTrip = d.store.mintToken(DAEMON, { lane: 'ref-reader', scopes: ['read'], budget: { project: 'reel' } }).token;
    const tokOther = d.store.mintToken(DAEMON, { lane: 'other-reader', scopes: ['read'], budget: { project: 'other' } }).token;

    const agentRead = await tool(d, tokTrip, 'read', { uri: `cut0://references/reel?version=${b1}` });
    assert.equal(agentRead.status, 200, agentRead.text);
    assert.equal(agentRead.json.references.length, 1);
    assert.equal(agentRead.json.references[0].name, undefined, 'file name is owner-only');

    // Bound token in another project gets 404.
    const otherRead = await tool(d, tokOther, 'read', { uri: 'cut0://references/reel' });
    assert.equal(otherRead.status, 404, otherRead.text);

    // Hold the reference asset -> agent read sees 0 references while owner board still sees it.
    assert.equal((await ownerPost(d, 'hold', { asset: idRef, hold: true })).status, 201);
    const heldAgent = await tool(d, tokTrip, 'read', { uri: 'cut0://references/reel' });
    assert.equal(heldAgent.status, 200, heldAgent.text);
    assert.equal(heldAgent.json.references.length, 0, 'held reference hidden from agent');
    const heldBoard = await boardGet(d, '/api/board/references?project=reel');
    assert.equal(heldBoard.json.references.length, 1, 'owner still sees held reference');
  } finally {
    await d.stop();
  }
});
