// The per-asset derived profile cache, with media and footage reads under 30 ms after a write, and
// the sync of several cameras by cross-correlating their sound on this Mac, also when a clock drifts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, boardGet, ownerPost, tool, waitFor } from './helpers.mjs';
import { extractorActor } from '../src/refusal.mjs';
import {
  projectClipProfiles, profileCacheStats, buildAudioEnvelope, correlateAudioEnvelopes, detectTakeGroups,
} from '../src/footage-analysis.mjs';

let d;
let dir;
let clipA;
let clipB;
let scene1;

before(async () => {
  dir = tmpDir('cache-and-sync');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4', 'late.mp4']);
  d = await startTestDaemon('cache-and-sync', { dataDir: path.join(dir, 'data') });
  const ing = await tool(d, d.leadToken, 'ingest', { project: 'proj', folder: path.join(dir, 'footage') });
  assert.equal(ing.status, 200, ing.text);
  await waitFor(() => d.store.listAssets('proj').length === 2);
  await d.ingest.idle();
  const assets = d.store.listAssets('proj');
  clipA = assets.find((x) => Math.round(x.duration ?? 0) === 4).id;
  clipB = assets.find((x) => Math.round(x.duration ?? 0) === 2).id;

  assert.equal((await ownerPost(d, 'scene', { project: 'proj', action: 'add', name: 'Opening' })).status, 201);
  const st = (await boardGet(d, '/api/board/story?project=proj')).json;
  scene1 = st.film.children[0].id;
});

after(async () => { await d?.stop(); });

test('per-asset profile cache survives unrelated writes and rebuilds only dirty assets', async () => {
  // Cold build populates both assets.
  projectClipProfiles(d.store, 'proj');
  const s0 = profileCacheStats(d.store, 'proj');
  assert.equal(s0.full_rebuilds, 1);
  assert.equal(s0.assets_built, 2);

  // Unrelated lane_checkpoint, post, and ask_agent writes trigger ZERO asset rebuilds!
  assert.equal((await tool(d, d.leadToken, 'lane_checkpoint', { project: 'proj', scene: scene1, done: 'step 1' })).status, 201);
  assert.equal((await ownerPost(d, 'ask_agent', { project: 'proj', lane: 'lead', text: 'Check pacing' })).status, 201);
  assert.equal((await tool(d, d.leadToken, 'board_post', {
    project: 'proj', kind: 'document', title: 'Note', body: 'Status ok.', made: { how: 'written', basis: 'judged' },
  })).status, 201);

  const t0 = performance.now();
  projectClipProfiles(d.store, 'proj');
  const postWriteProfileMs = performance.now() - t0;
  const s1 = profileCacheStats(d.store, 'proj');
  assert.equal(s1.full_rebuilds, 1, 'no full rebuild after unrelated writes');
  assert.equal(s1.partial_rebuilds, 0, 'no partial rebuild after unrelated writes');
  assert.equal(s1.assets_built, 2, 'zero assets rebuilt');
  assert.ok(s1.hits >= 1, 'cache hit recorded');
  assert.ok(postWriteProfileMs < 30, `expected <30ms, got ${postWriteProfileMs}ms`);

  // Warm /api/board/media and cut0://footage/proj stay <30ms right after an unrelated write.
  assert.equal((await boardGet(d, '/api/board/media?project=proj')).status, 200);
  assert.equal((await tool(d, d.leadToken, 'lane_checkpoint', { cursor: 2, done: 'step 2' })).status, 201);
  const tm0 = performance.now();
  const medRes = await boardGet(d, '/api/board/media?project=proj');
  const medMs = performance.now() - tm0;
  assert.equal(medRes.status, 200, medRes.text);
  assert.ok(medMs < 30, `/api/board/media after checkpoint took ${medMs}ms`);

  const tf0 = performance.now();
  const ftRes = await tool(d, d.leadToken, 'read', { uri: 'cut0://footage/proj?limit=5' });
  const ftMs = performance.now() - tf0;
  assert.equal(ftRes.status, 200, ftRes.text);
  assert.ok(ftMs < 30, `cut0://footage/proj after checkpoint took ${ftMs}ms`);

  // Adding a branch updates film_uses WITHOUT rebuilding any asset observations!
  const prop = await tool(d, d.leadToken, 'propose', {
    project: 'proj',
    branches: [{ scene: scene1, label: 'v1', rationale: 'test, for the light', ranges: [{ asset: clipA, in: 0, out: 2 }] }],
  });
  assert.equal(prop.status, 201, prop.text);
  projectClipProfiles(d.store, 'proj');
  const s2 = profileCacheStats(d.store, 'proj');
  assert.equal(s2.assets_built, 2, 'branch write overlays filmUses without rebuilding observations');

  // Adding an observation for ONLY clipA triggers a partial rebuild of ONLY 1 asset!
  const ext = extractorActor('vision', 'test', '6');
  const run = d.store.startRun(ext, 'proj', { asset: clipA, params: {} });
  d.store.observe(run, [{
    name: 'vision.frames',
    value: { frames: [{ t: 1.0, labels: [['mountain', 0.92]], aesthetics: 0.4 }] },
  }]);
  const prof = projectClipProfiles(d.store, 'proj');
  const s3 = profileCacheStats(d.store, 'proj');
  assert.equal(s3.full_rebuilds, 1);
  assert.equal(s3.partial_rebuilds, 1);
  assert.equal(s3.assets_built, 3, 'only the 1 dirty asset was rebuilt');
  assert.ok(prof.clips.get(clipA).seen.some((x) => x.label === 'mountain'));
});

test('a clip whose clock was put right is told its other time without reading it anew, and says what a full read says', () => {
  const at = (time) => d.store.observe(d.store.startRun(extractorActor('clock', 'cut0 clock', '1'), 'proj', { params: {} }), [{ name: 'meta.taken', about: { asset: clipA }, value: { time, day: time?.slice(0, 10) ?? null, said: { time: '2019-01-01T10:00:00', from: 'meta.taken' }, moved_s: 5, rests: 'heard' } }]);
  // Another store has nothing kept of it: that is a full read.
  const same = () => { const [now, anew] = [d.store, Object.create(d.store)].map((s) => projectClipProfiles(s, 'proj')); assert.deepEqual([...now.clips], [...anew.clips]); assert.deepEqual(now.measuredFacts, anew.measuredFacts); assert.deepEqual([...now.audioEnvs.keys()], [...anew.audioEnvs.keys()]); return now.clips.get(clipA); };
  projectClipProfiles(d.store, 'proj'); const was = profileCacheStats(d.store, 'proj').assets_built;
  at('2026-02-03T04:05:06'); const c = same(); assert.equal(c.taken_time.slice(0, 16), '2026-02-03T04:05'); assert.equal(c.clock.rests, 'heard'); assert.ok(c.seen.some((x) => x.label === 'mountain'));
  at(null); same(); assert.equal(profileCacheStats(d.store, 'proj').assets_built, was);
  // With anything else that is new of it, all of it is read.
  at('2026-02-04T04:05:06'); d.store.observe(d.store.startRun(extractorActor('vision', 'test', '7'), 'proj', { asset: clipA, params: {} }), [{ name: 'vision.frames', value: { frames: [{ t: 1.0, labels: [['river', 0.9]], aesthetics: 0.4 }] } }]);
  assert.ok(same().seen.some((x) => x.label === 'river')); assert.equal(profileCacheStats(d.store, 'proj').assets_built, was + 1);
});

test('local DSP audio-envelope cross-correlation recovers sub-second sync despite camera clock drift', async () => {
  // Deterministic acoustic event waveform (distinct sharp transient peaks + dynamic contours at 50 ms step).
  const step = 0.05;
  const master = [];
  let seed = 1337;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
  for (let i = 0; i < 600; i++) {
    // 30 s master track with quiet floor and distinct sporadic transient bursts
    const burst = (i % 37 === 5 || i % 53 === 11 || i % 71 === 19 || i % 29 === 3) ? 26 + rand() * 12 : 0;
    master.push(-45 + Math.sin(i * 0.17) * 5 + rand() * 4 + burst);
  }
  // Camera A records [0..20s], Camera B records [3.25s..23.25s] (true offset_s = +3.25 s)
  // with different gain (-6 dB) and minor noise, AND a drifted camera clock claiming +15.0 s (+11.75 s clock drift!).
  const trueShiftSamples = 65; // 65 * 0.05 = 3.25 s
  const valsA = master.slice(0, 400);
  const valsB = master.slice(trueShiftSamples, trueShiftSamples + 400).map((v) => v - 6 + (rand() - 0.5) * 1.5);

  const envA = buildAudioEnvelope({ step, values: valsA }, { id: 'r100', version: 'ffmpeg 8.1.1' });
  const envB = buildAudioEnvelope({ step, values: valsB }, { id: 'r101', version: 'ffmpeg 8.1.1' });
  assert.ok(envA && envB);

  const sync = correlateAudioEnvelopes(envA, envB, { clockOffsetS: 15.0, maxDriftS: 30 });
  assert.ok(sync, 'sync computed');
  assert.equal(sync.verified, true, `expected verified sync: ${JSON.stringify(sync)}`);
  assert.ok(Math.abs(sync.offset_s - 3.25) <= 0.05, `expected offset ~3.25s, got ${sync.offset_s}`);
  assert.ok(Math.abs(sync.clock_drift_s - (-11.75)) <= 0.1, `expected drift ~-11.75s, got ${sync.clock_drift_s}`);
  assert.ok(sync.correlation >= 0.85, `expected high correlation, got ${sync.correlation}`);
  assert.ok(sync.peak_snr >= 6.0, `expected high PSR, got ${sync.peak_snr}`);
  assert.equal(sync.analyzer.name, 'cut0.audio-sync');

  // Uncorrelated clip MUST NOT verify.
  const noiseVals = Array.from({ length: 400 }, () => -42 + rand() * 14);
  const envNoise = buildAudioEnvelope({ step, values: noiseVals });
  const noSync = correlateAudioEnvelopes(envA, envNoise, { clockOffsetS: 0, maxDriftS: 15 });
  assert.equal(noSync.verified, false, `uncorrelated clip must not verify: ${JSON.stringify(noSync)}`);

  // End-to-end through detectTakeGroups on the daemon DB (two different cameras, clocks drifted 8 s apart).
  const extMeta = extractorActor('meta', 'ffprobe', '8.1.1');
  const extLoud = extractorActor('loudness', 'ffmpeg', '8.1.1');
  const rMA = d.store.startRun(extMeta, 'proj', { asset: clipA, params: {} });
  d.store.observe(rMA, [
    { name: 'meta.camera', value: { make: 'Apple', model: 'iPhone 16 Pro' } },
    { name: 'meta.taken', value: { time: '2025-06-12T10:00:00.000Z', day: '2025-06-12' } },
  ]);
  const rMB = d.store.startRun(extMeta, 'proj', { asset: clipB, params: {} });
  d.store.observe(rMB, [
    { name: 'meta.camera', value: { make: 'DJI', model: 'Osmo Pocket 3' } },
    // Clock claims clipB started 10 s later (outside clipA's 4 s duration -> 0 clock overlap),
    // while the true acoustic offset is +1.0 s!
    { name: 'meta.taken', value: { time: '2025-06-12T10:00:10.000Z', day: '2025-06-12' } },
  ]);
  const rLA = d.store.startRun(extLoud, 'proj', { asset: clipA, params: {} });
  d.store.observe(rLA, [{ name: 'loudness.momentary', value: { step, values: master.slice(0, 80) } }]);
  const rLB = d.store.startRun(extLoud, 'proj', { asset: clipB, params: {} });
  d.store.observe(rLB, [{ name: 'loudness.momentary', value: { step, values: master.slice(20, 80).map((v) => v - 4) } }]);

  const takes = detectTakeGroups(d.store, 'proj', { windowS: 60, diffCameraOnly: true });
  assert.equal(takes.audio_synced_pairs, 1);
  assert.equal(takes.pairs.length, 1);
  const p = takes.pairs[0];
  assert.equal(p.audio_sync?.verified, true);
  assert.ok(Math.abs(p.offset_s - 1.0) <= 0.05, `expected synced offset ~1.0s, got ${p.offset_s}`);
  assert.equal(p.kind, 'simultaneous_overlap');
  assert.ok(p.overlap_s >= 2.0);
  assert.equal(p.audio_sync.analyzer.name, 'cut0.audio-sync');
});
