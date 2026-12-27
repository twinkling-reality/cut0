// Local craft & continuity analyzer (src/continuity.mjs): duplicate footage reuse (cross-scene
// and intra-scene), flash frames (< 4 frames), primary-storyline gaps, audio loudness jumps
// across cut and scene boundaries (configurable loudness_lu), beat-sync summary, strict hold
// and Class P enforcement, bound & scene-scoped tokens, MCP resources, compact counts in brief
// and markdown.brief, and 60-scene performance (< 30 ms). Synthetic fixtures only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, boardGet, forged, ownerPost, tool, mint, bearer, waitFor } from './helpers.mjs';
import { openStore, DAEMON, OWNER, agentActor, extractorActor } from '../src/store.mjs';
import { recordsOf, sequenceAssetId, mediaAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { createStory } from '../src/story.mjs';
import { createScenePlans } from '../src/scene-plan.mjs';
import { continuityOf, checkLoudnessThreshold } from '../src/continuity.mjs';
import { PRIVATE } from '../src/graph.mjs';
import { MODERN } from '../src/mcp.mjs';

const OWNER_READER = { owner: true, seen: () => true, shown: () => true };
const agentReader = (lane = 'lane-a', { privateOk = false } = {}) => ({
  owner: false,
  lane,
  seen: (_p, c) => c === 'D' || (c === 'P' && privateOk),
  shown: () => true,
});

const at = (n, frame) => { const [a, b] = frame.split('/'); return `${n * Number(a)}/${b}s`; };
const F24 = '1001/24000';
const F25 = '1/25';

function makeLoudnessSeries(durationS, lufsVal, step = 0.05) {
  const count = Math.max(1, Math.floor((durationS - 0.4) / step) + 1);
  return { t0: 0.4, step, values: Array.from({ length: count }, () => lufsVal), unit: 'LUFS' };
}

function ingestFcpDoc(store, project, doc, { files = {}, keepNames = true, n = 1 } = {}) {
  const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const { assets, items } = recordsOf(doc, { keepNames, files });
  const run = store.startRun(env, project, { params: { library: doc.library.libraryID, digest: `d${n}`, names: keepNames } });
  for (const a of assets) store.recordAsset(env, project, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  store.observe(run, items);
  return run;
}

function seedMediaAsset(store, project, { id, filePath, type = 'video', duration = 30, rate = '25', sound = { rate: 48000, channels: 2 } }) {
  const env = extractorActor('probe', 'ffprobe', 'test');
  store.recordAsset(env, project, {
    id, path: filePath, reference: false, type,
    probe: { type, duration, duration_exact: String(duration), ...(type === 'video' ? { rate, width: 1920, height: 1080 } : {}), sound },
  });
}

function observeLoudness(store, project, asset, series) {
  const env = extractorActor('loudness', 'ffmpeg', 'test');
  const run = store.startRun(env, project, { asset, params: { block_s: 0.05, window_s: 0.4 } });
  store.observe(run, [{ name: 'loudness.momentary', about: { asset }, value: series }]);
  return run;
}

function observeBeats(store, project, asset, { beats, downbeats, muted = [] }) {
  const env = extractorActor('music', 'cut0-music', 'test');
  const run = store.startRun(env, project, { asset, params: { muted, held: [] } });
  store.observe(run, [{ name: 'music.beats', about: { asset }, value: { beats, downbeats, meter: 4, unit: 's' } }]);
  return run;
}

const ownerOp = (store, op) => {
  const b = store.ownerBegin([op]);
  return store.ownerFinish({ challenge: b.challenge, events: b.events })[0];
};

// ---------- Unit tests: all 4 craft checks, threshold validation, hold/Class P filtering, 60-scene perf ----------

test('continuityOf detects duplicate footage (cross-scene and intra-scene), flash frames (< 4 frames), gaps, loudness jumps, and beat sync', () => {
  const dir = tmpDir('cont-unit');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    createStory({ store, previews: null });
    createScenePlans({ store });

    const fA = 'a1111111111111111';
    const fB = 'a2222222222222222';
    const fC = 'a3333333333333333';
    const fSong = 'a4444444444444444';
    seedMediaAsset(store, 'demo', { id: fA, filePath: path.join(dir, 'a.mov'), duration: 40, rate: '25' });
    seedMediaAsset(store, 'demo', { id: fB, filePath: path.join(dir, 'b.mov'), duration: 40, rate: '25' });
    seedMediaAsset(store, 'demo', { id: fC, filePath: path.join(dir, 'c.mov'), duration: 40, rate: '25' });
    seedMediaAsset(store, 'demo', { id: fSong, filePath: path.join(dir, 'song.wav'), type: 'audio', duration: 60, rate: null });

    observeLoudness(store, 'demo', fA, makeLoudnessSeries(40, -24));
    observeLoudness(store, 'demo', fB, makeLoudnessSeries(40, -14)); // +10 LU jump from A (> 8 LU)
    observeLoudness(store, 'demo', fC, makeLoudnessSeries(40, -20)); // -6 LU drop from B (<= 8 LU, > 5 LU)
    observeBeats(store, 'demo', fSong, { beats: [2, 4, 6, 8, 10, 12], downbeats: [4, 8, 12] });

    // Scene 1 (25fps, 6s total):
    //   c1: fA [0..2] (50 frames = 2.0s), cut at 2.0 (on beat!), connected song starting at 0
    //   c2: fB [0..3/25] (3 frames = 0.12s -> FLASH FRAME!), cut at 2.12 (off beat)
    //   g1: gap [2.12..3.0] (22 frames = 0.88s -> GAP!)
    //   c3: fB [5..8] (75 frames = 3.0s) -> ends at 6.0 (on beat!)
    //   Note: intra-scene duplicate test? Let's make c4 in Scene 1 reuse fA [1..3] (overlaps c1 [0..2] on [1..2]!)
    // Scene 2 (25fps, 4s total, starts at film 6.0s):
    //   d1: fC [0..4/25] (EXACT 4 frames = 0.16s -> NOT a flash frame!), film 6.0 -> 6.16 (scene boundary B[-14] -> C[-20] = -6 LU)
    //   d2: fA [0.5..4.34] (cross-scene duplicate with Scene 1's c1 [0..2]!) -> jump C[-20] -> A[-24] = -4 LU
    const doc = {
      library: { libraryID: 'LIB-CONT' },
      assets: [
        { uid: 'U-A', startR: '0s', durationR: '40s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: 'a.mov' },
        { uid: 'U-B', startR: '0s', durationR: '40s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: 'b.mov' },
        { uid: 'U-C', startR: '0s', durationR: '40s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: 'c.mov' },
        { uid: 'U-S', startR: '0s', durationR: '60s', uttype: 'public.wav', audio: true, audioRate: 48000, ref: 'song.wav' },
      ],
      projects: [
        {
          id: 'P-S1', name: 'Private Scene One', event: '01', durationR: at(150, F25), duration: 6, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-01T00:00:00Z',
          timeline: [
            {
              kind: 'clip', id: 'c1', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-A'],
              connected: [{ kind: 'clip', id: 'song1', lane: -1, startR: at(0, F25), durationR: at(150, F25), sourceStartR: '0s', assetUIDs: ['U-S'] }],
            },
            { kind: 'clip', id: 'c2', lane: 0, startR: at(50, F25), durationR: at(3, F25), sourceStartR: '0s', assetUIDs: ['U-B'] },
            { kind: 'gap', id: 'g1', lane: 0, startR: at(53, F25), durationR: at(22, F25) },
            { kind: 'clip', id: 'c3', lane: 0, startR: at(75, F25), durationR: at(50, F25), sourceStartR: '1s', assetUIDs: ['U-A'] },
            { kind: 'clip', id: 'c4', lane: 0, startR: at(125, F25), durationR: at(25, F25), sourceStartR: '5s', assetUIDs: ['U-B'] },
          ],
        },
        {
          id: 'P-S2', name: 'Private Scene Two', event: '02', durationR: at(100, F25), duration: 4, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-01T00:00:00Z',
          timeline: [
            {
              kind: 'clip', id: 'd1', lane: 0, startR: at(0, F25), durationR: at(4, F25), sourceStartR: '0s', assetUIDs: ['U-C'],
              connected: [{ kind: 'clip', id: 'song2', lane: -1, startR: at(0, F25), durationR: at(100, F25), sourceStartR: '6s', assetUIDs: ['U-S'] }],
            },
            { kind: 'clip', id: 'd2', lane: 0, startR: at(4, F25), durationR: at(96, F25), sourceStartR: '1/2s', assetUIDs: ['U-A'] },
          ],
        },
      ],
    };
    ingestFcpDoc(store, 'demo', doc, {
      files: { 'U-A': { content_id: fA }, 'U-B': { content_id: fB }, 'U-C': { content_id: fC }, 'U-S': { content_id: fSong } },
    });
    const seq1 = sequenceAssetId('P-S1');
    const seq2 = sequenceAssetId('P-S2');
    const filmEv = ownerOp(store, { op: 'film', project: 'demo', sequences: [seq1, seq2] });
    const sc1 = `sc${filmEv.id}`;
    const sc2 = `sc${filmEv.id}-2`;

    const res = continuityOf(store, 'demo', { reader: OWNER_READER });

    // 1. Duplicate footage: fA appears in c1 [0..2], c3 [1..3] (intra-scene!), and d2 [0.5..4.34] (cross-scene!).
    // One finding, over all that any two of them share.
    assert.deepEqual(res.duplicate_footage.map((x) => [x.asset, x.times, x.same_scene, x.scenes, x.overlap.in_s, x.overlap.out_s]), [[fA, 3, false, [sc1, sc1, sc2], 0.5, 3]]);
    // fB uses [0..0.12] and [5..6] -> non-overlapping -> NOT flagged!
    assert.ok(!res.duplicate_footage.some((x) => x.asset === fB), 'non-overlapping uses of same asset must not be flagged');

    // 2. Flash frames: c2 (3 frames) flagged; d1 (4 frames) NOT flagged!
    assert.equal(res.flash_frames.length, 1);
    assert.equal(res.flash_frames[0].scene, sc1);
    assert.equal(res.flash_frames[0].frames, 3);
    assert.equal(res.flash_frames[0].duration, '3/25');
    assert.equal(res.flash_frames[0].duration_s, 0.12);
    assert.equal(res.flash_frames[0].film_in, '2');

    // 3. Gaps: g1 (22 frames = 0.88s) flagged!
    assert.equal(res.gaps.length, 1);
    assert.equal(res.gaps[0].scene, sc1);
    assert.equal(res.gaps[0].frames, 22);
    assert.equal(res.gaps[0].duration, '22/25');
    assert.equal(res.gaps[0].film_in, '53/25');

    // 4. Loudness jumps at default > 8 LU:
    //   c1(-24) -> c2(-14) = +10 LU (cut jump!)
    //   c3(-24) -> c4(-14) = +10 LU (cut jump!)
    //   c4(-14) -> d1(-20) = -6 LU (scene boundary: NOT > 8 LU)
    assert.equal(res.loudness_jumps.length, 2, JSON.stringify(res.loudness_jumps));
    assert.ok(res.loudness_jumps.every((j) => j.abs_delta_lu === 10 && j.boundary === 'cut'));

    // With threshold 5 LU: scene boundary c4 -> d1 (-6 LU) IS flagged too!
    const lowThresh = continuityOf(store, 'demo', { loudnessLu: 5, reader: OWNER_READER });
    assert.equal(lowThresh.loudness_jumps.length, 3);
    const sceneJump = lowThresh.loudness_jumps.find((j) => j.boundary === 'scene');
    assert.ok(sceneJump, JSON.stringify(lowThresh.loudness_jumps));
    assert.equal(sceneJump.from_scene, sc1);
    assert.equal(sceneJump.to_scene, sc2);
    assert.equal(sceneJump.delta_lu, -6);

    // 5. Beat sync summary: beats at 2, 4, 6, 8, 10, 12.
    // Cuts at: 2.0 (aligned), 2.12 (off), 3.0 (off), 5.0 (off), 6.0 (aligned), 6.16 (off).
    assert.equal(res.beat_sync.available, true);
    assert.equal(res.beat_sync.aligned, 2);
    assert.equal(res.beat_sync.total, 6);
    assert.equal(res.beat_sync.off_beat, 4);
    assert.equal(res.beat_sync.off_beat_cuts.length, 4);

    // 6. Threshold validation rejects invalid values.
    for (const bad of [0, -1, NaN, Infinity, -Infinity, '', 'abc', '0', '-5', null, true]) {
      assert.throws(() => checkLoudnessThreshold(bad), (e) => e.name === 'Refusal' && e.status === 422, `should reject ${String(bad)}`);
    }

    // 7. Agent read without share.private withholds Class P scene names!
    const asAgent = continuityOf(store, 'demo', { reader: agentReader('lane-a') });
    assert.deepEqual(asAgent.flash_frames[0].scene_name, PRIVATE);
    assert.deepEqual(asAgent.gaps[0].scene_name, PRIVATE);
    assert.ok(!JSON.stringify(asAgent).includes('Private Scene One'));
    assert.ok(!JSON.stringify(asAgent).includes('Private Scene Two'));

    // 8. Strict hold enforcement: place a partial hold on fA [0, 3] and whole hold on fB!
    store.ownerHold({ asset: fA, hold: [[0, 3]], project: 'demo' });
    store.ownerHold({ asset: fB, hold: true, project: 'demo' });
    const afterHold = continuityOf(store, 'demo', { reader: agentReader('lane-a') });
    assert.equal(afterHold.duplicate_footage.length, 0, 'held duplicate footage must be completely filtered out for agents');
    assert.equal(afterHold.flash_frames.length, 0, 'held flash frame must be filtered out for agents');
    assert.equal(afterHold.loudness_jumps.length, 0, 'held loudness jumps must be filtered out for agents');
    assert.equal(afterHold.counts.duplicate_footage, 0);
    assert.equal(afterHold.counts.flash_frames, 0);
    assert.equal(afterHold.counts.loudness_jumps, 0);
    const dumped = JSON.stringify(afterHold);
    assert.ok(!dumped.includes(fA), 'held asset fA must not appear in agent continuity');
    assert.ok(!dumped.includes(fB), 'held asset fB must not appear in agent continuity');
    assert.ok(!dumped.includes(mediaAssetId('U-A')));
    assert.ok(!dumped.includes(mediaAssetId('U-B')));
  } finally {
    store.close();
  }
});

test('continuityOf runs in under 30 ms on a real-size 60-scene project', () => {
  const dir = tmpDir('cont-perf-60');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'big', title: 'Big Film' });
    createStory({ store, previews: null });
    createScenePlans({ store });

    const N_SCENES = 60;
    const assets = [];
    const mediaIds = [];
    for (let i = 0; i < 20; i++) {
      const id = `a${String(i + 1).padStart(16, '0')}`;
      mediaIds.push(id);
      seedMediaAsset(store, 'big', { id, filePath: path.join(dir, `m${i}.mov`), duration: 120, rate: '24000/1001' });
      observeLoudness(store, 'big', id, makeLoudnessSeries(120, i % 2 === 0 ? -24 : -14));
      assets.push({ uid: `U-${i}`, startR: '0s', durationR: '120s', uttype: 'public.mpeg-4', fps: 23.976, video: true, audio: true, ref: `m${i}.mov` });
    }
    const songId = 'a9999999999999999';
    seedMediaAsset(store, 'big', { id: songId, filePath: path.join(dir, 'song.wav'), type: 'audio', duration: 600, rate: null });
    observeBeats(store, 'big', songId, {
      beats: Array.from({ length: 600 }, (_, i) => i * 0.5),
      downbeats: Array.from({ length: 150 }, (_, i) => i * 2.0),
    });
    assets.push({ uid: 'U-SONG', startR: '0s', durationR: '600s', uttype: 'public.wav', audio: true, audioRate: 48000, ref: 'song.wav' });

    // One 60-scene film built across 60 Final Cut projects (5 clips per scene = 300 clips total).
    const projects = [];
    const files = { 'U-SONG': { content_id: songId } };
    for (let i = 0; i < 20; i++) files[`U-${i}`] = { content_id: mediaIds[i] };

    for (let s = 0; s < N_SCENES; s++) {
      const timeline = [];
      let f = 0;
      for (let k = 0; k < 5; k++) {
        const durF = (s % 10 === 0 && k === 2) ? 2 : 48; // 6 flash frames across the film
        const uid = `U-${(s * 5 + k) % 20}`;
        const srcS = (s % 15 === 0 && k === 0) ? 1 : (s * 2 + k); // intentional duplicate reuse every 15 scenes
        timeline.push({
          kind: 'clip', id: `s${s}c${k}`, lane: 0, startR: at(f, F24), durationR: at(durF, F24), sourceStartR: `${srcS}s`, assetUIDs: [uid],
          ...(k === 0 ? { connected: [{ kind: 'clip', id: `s${s}song`, lane: -1, startR: at(0, F24), durationR: at(240, F24), sourceStartR: `${s * 5}s`, assetUIDs: ['U-SONG'] }] } : {}),
        });
        f += durF;
      }
      if (s % 20 === 0) {
        timeline.push({ kind: 'gap', id: `s${s}gap`, lane: 0, startR: at(f, F24), durationR: at(12, F24) });
        f += 12;
      }
      projects.push({
        id: `P-${s}`, name: `Scene ${s + 1}`, event: 'Film', durationR: at(f, F24), duration: f * 1001 / 24000,
        frameDuration: `${F24}s`, fps: 23.976, frameSize: [1920, 1080], modDate: '2026-01-01T00:00:00Z', timeline,
      });
    }
    ingestFcpDoc(store, 'big', { library: { libraryID: 'LIB-BIG' }, assets, projects }, { files });
    // Note: film op caps at MAX_SECTIONS = 50, so create 60 scenes via scene add + cut pieces directly!
    for (let s = 0; s < N_SCENES; s++) {
      const seqId = sequenceAssetId(`P-${s}`);
      const addEv = ownerOp(store, { op: 'scene', project: 'big', action: 'add', name: `Scene ${s + 1}` });
      const sid = `sc${addEv.id}`;
      // Attach two branches and pick v1 so all 60 scenes play their sequences.
      const b1 = store.addBranch(agentActor('lane-perf'), 'big', {
        scene: sid, label: 'v1', rationale: 'scene cut, for the light', ranges: [{ asset: seqId, in: '0', out: store.getAsset(seqId).duration_exact }],
      }).id;
      const b2 = store.addBranch(agentActor('lane-perf'), 'big', {
        scene: sid, label: 'v2', rationale: 'alt cut, for the light', ranges: [{ asset: mediaIds[0], in: '0', out: '1' }],
      }).id;
      ownerOp(store, { op: 'precedent', project: 'big', kind: 'pick', branches: [b1, b2], pick: b1 });
    }

    // Warm up JIT once, then take the best of 5 runs to avoid single-quantum parallel-suite preemption spikes.
    const warm = continuityOf(store, 'big', { reader: OWNER_READER });
    assert.ok(warm.flash_frames.length === 6);
    assert.ok(warm.gaps.length === 3);
    assert.ok(warm.duplicate_footage.length > 0);
    assert.ok(warm.loudness_jumps.length > 0);
    assert.equal(warm.beat_sync.available, true);

    let bestMs = Infinity;
    let measured;
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      measured = continuityOf(store, 'big', { reader: OWNER_READER });
      const elapsed = performance.now() - t0;
      if (elapsed < bestMs) bestMs = elapsed;
    }
    assert.equal(measured.counts.total_issues, 0, 'zero owner rules means zero broken-rule issues');
    assert.ok(measured.counts.measured_total > 0, 'measurements are still computed in full');
    assert.ok(bestMs < 30, `60-scene continuity best of 5 took ${bestMs.toFixed(2)} ms (limit 30 ms)`);
  } finally {
    store.close();
  }
});

// ---------- End-to-end daemon tests: HTTP, bound/scene tokens, MCP, brief & markdown.brief ----------

let d;
let dDir;
let lead;
let lane;
let clipA;
let clipB;
let sc1Id;
let sc2Id;
let scPrivId;
let otherScId;

const P = 'io.modelcontextprotocol/';
const META = { [`${P}protocolVersion`]: MODERN, [`${P}clientCapabilities`]: {}, [`${P}clientInfo`]: { name: 'test', version: '1.0' } };
let rpcId = 1;
const mcp = (token, method, params = {}) => request(`${d.api}/mcp`, {
  method: 'POST',
  body: { jsonrpc: '2.0', id: rpcId++, method, params: { ...params, _meta: META } },
  headers: {
    ...bearer(token),
    accept: 'application/json',
    'mcp-protocol-version': MODERN,
    'mcp-method': method,
    ...(method === 'resources/read' ? { 'mcp-name': params.uri } : {}),
  },
});

before(async () => {
  dDir = tmpDir('cont-daemon');
  await makeMedia(path.join(dDir, 'f1'), ['clip25.mov', 'clip30.mp4']);
  await makeMedia(path.join(dDir, 'f2'), ['late.mp4']);
  d = await startTestDaemon('cont-daemon', { dataDir: path.join(dDir, 'data') });
  lead = d.leadToken;
  lane = await mint(d, 'lane-c');

  assert.equal((await tool(d, lead, 'ingest', { project: 'p1', folder: path.join(dDir, 'f1') })).status, 200);
  assert.equal((await tool(d, lead, 'ingest', { project: 'p2', folder: path.join(dDir, 'f2') })).status, 200);
  await waitFor(() => d.store.listAssets('p1').length === 2 && d.store.listAssets('p2').length === 1);

  const p1Assets = d.store.listAssets('p1');
  clipA = p1Assets.find((a) => a.rate === '25')?.id ?? p1Assets[0].id;
  clipB = p1Assets.find((a) => a.id !== clipA).id;
  const clipOther = d.store.listAssets('p2')[0].id;

  observeLoudness(d.store, 'p1', clipA, makeLoudnessSeries(5, -26));
  observeLoudness(d.store, 'p1', clipB, makeLoudnessSeries(5, -12)); // +14 LU jump!

  // Create 3 scenes in p1: sc1 (public), sc2 (public), scPriv (Class P name).
  const s1 = await ownerPost(d, 'scene', { project: 'p1', action: 'add', name: 'Intro' });
  const s2 = await ownerPost(d, 'scene', { project: 'p1', action: 'add', name: 'Climax' });
  const sp = await ownerPost(d, 'scene', { project: 'p1', action: 'add', name: 'Secret Wedding Toast', class: 'P' });
  sc1Id = `sc${s1.json.id}`;
  sc2Id = `sc${s2.json.id}`;
  scPrivId = `sc${sp.json.id}`;

  const so = await ownerPost(d, 'scene', { project: 'p2', action: 'add', name: 'Other Film' });
  otherScId = `sc${so.json.id}`;

  // Pick versions on sc1 (flash frame 2/25s on clipA + normal clipA [0..2]), sc2 (clipB [0..2] -> +14 LU scene jump + clipA [1..2] duplicate!),
  // and scPriv (clipB [0..1] duplicate with sc2).
  const b1 = (await tool(d, lane, 'propose', {
    project: 'p1',
    branches: [
      { scene: sc1Id, label: 'Intro v1', rationale: 'intro cut, for the light', ranges: [{ asset: clipA, in: '0', out: '2/25' }, { asset: clipA, in: '0', out: '2' }] },
      { scene: sc1Id, label: 'Intro alt', rationale: 'alt, for the light', ranges: [{ asset: clipA, in: '0', out: '1' }] },
    ],
  })).json.records.branches;
  const b2 = (await tool(d, lane, 'propose', {
    project: 'p1',
    branches: [
      { scene: sc2Id, label: 'Climax v1', rationale: 'climax cut, for the light', ranges: [{ asset: clipB, in: '0', out: '2' }, { asset: clipA, in: '1', out: '2' }] },
      { scene: sc2Id, label: 'Climax alt', rationale: 'alt, for the light', ranges: [{ asset: clipB, in: '0', out: '1' }] },
    ],
  })).json.records.branches;
  const bp = (await tool(d, lane, 'propose', {
    project: 'p1',
    branches: [
      { scene: scPrivId, label: 'Toast v1', rationale: 'toast cut, for the light', ranges: [{ asset: clipB, in: '0', out: '1' }] },
      { scene: scPrivId, label: 'Toast alt', rationale: 'alt, for the light', ranges: [{ asset: clipB, in: '1', out: '2' }] },
    ],
  })).json.records.branches;
  const bo = (await tool(d, lead, 'propose', {
    project: 'p2',
    branches: [
      { scene: otherScId, label: 'Other v1', rationale: 'other cut, for the light', ranges: [{ asset: clipOther, in: '0', out: '1' }] },
      { scene: otherScId, label: 'Other alt', rationale: 'alt, for the light', ranges: [{ asset: clipOther, in: '0', out: '1' }] },
    ],
  })).json.records.branches;

  assert.equal((await ownerPost(d, 'precedent', { project: 'p1', kind: 'pick', branches: b1, pick: b1[0] })).status, 201);
  assert.equal((await ownerPost(d, 'precedent', { project: 'p1', kind: 'pick', branches: b2, pick: b2[0] })).status, 201);
  assert.equal((await ownerPost(d, 'precedent', { project: 'p1', kind: 'pick', branches: bp, pick: bp[0] })).status, 201);
  assert.equal((await ownerPost(d, 'precedent', { project: 'p2', kind: 'pick', branches: bo, pick: bo[0] })).status, 201);
});

after(async () => { await d?.stop(); });

test('GET /api/board/continuity enforces board auth, validates loudness_lu, and supports scene filtering', async () => {
  assert.equal((await request(`${d.api}/api/board/continuity?project=p1`, { headers: bearer(lane) })).status, 403);
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/continuity?project=p1`, { headers: forged(d) })).status, 401);

  const whole = await boardGet(d, '/api/board/continuity?project=p1');
  assert.equal(whole.status, 200, whole.text);
  assert.ok(whole.json.counts.duplicate_footage >= 2);
  assert.equal(whole.json.counts.flash_frames, 1);
  assert.ok(whole.json.counts.loudness_jumps >= 2);
  assert.ok(JSON.stringify(whole.json).includes('Secret Wedding Toast'), 'owner sees Class P scene name');

  // Filter by scene=sc1: only sc1's issues (1 flash frame, 1 intra-scene dup [0..2/25] overlap [0..2], 0 loudness jumps).
  const one = await boardGet(d, `/api/board/continuity?project=p1&scene=${sc1Id}`);
  assert.equal(one.status, 200, one.text);
  assert.equal(one.json.scene, sc1Id);
  assert.equal(one.json.counts.flash_frames, 1);
  assert.equal(one.json.counts.loudness_jumps, 0);

  // High loudness_lu=20 filters out 14 LU jumps!
  const high = await boardGet(d, '/api/board/continuity?project=p1&loudness_lu=20');
  assert.equal(high.status, 200);
  assert.equal(high.json.counts.loudness_jumps, 0);

  // Invalid loudness_lu -> 422.
  assert.equal((await boardGet(d, '/api/board/continuity?project=p1&loudness_lu=0')).status, 422);
  assert.equal((await boardGet(d, '/api/board/continuity?project=p1&loudness_lu=-4')).status, 422);
  assert.equal((await boardGet(d, '/api/board/continuity?project=p1&loudness_lu=NaN')).status, 422);
});

test('cut0://continuity, brief, markdown.brief, MCP, bound tokens, scene-scoped tokens, and holds all enforce privacy', async () => {
  // MCP resources/templates/list includes both continuity templates.
  const tpls = await mcp(lane, 'resources/templates/list');
  assert.ok(tpls.json.result.resourceTemplates.some((t) => t.uriTemplate === 'cut0://continuity/{project}'));
  assert.ok(tpls.json.result.resourceTemplates.some((t) => t.uriTemplate === 'cut0://continuity/{project}/{scene}'));

  // Agent read via MCP withholds Class P scene name.
  const r = await mcp(lane, 'resources/read', { uri: 'cut0://continuity/p1' });
  assert.equal(r.status, 200, r.text);
  assert.ok(!r.text.includes('Secret Wedding Toast'), 'Class P scene name leaked in continuity');
  const parsed = JSON.parse(r.json.result.contents[0].text);
  assert.ok(parsed.counts.duplicate_footage >= 2);
  assert.equal(parsed.counts.flash_frames, 1);

  // Agent brief includes compact continuity counts, and markdown.brief includes ## Continuity.
  const br = await tool(d, lane, 'brief', { project: 'p1' });
  assert.equal(br.status, 200, br.text);
  assert.equal(br.json.continuity.flash_frames, 1);
  assert.equal(br.json.continuity.duplicate_footage, parsed.counts.duplicate_footage);
  assert.equal(br.json.continuity.loudness_jumps, parsed.counts.loudness_jumps);
  assert.ok(!br.text.includes('Secret Wedding Toast'));

  const md = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://md/p1/brief')}`, { headers: bearer(lane) });
  assert.equal(md.status, 200, md.text);
  assert.match(md.json.markdown, /## Continuity/);
  assert.match(md.json.markdown, /flash frames: 1/i);
  assert.ok(!md.json.markdown.includes('Secret Wedding Toast'));

  // Bound run token gets identical 404 for cross-project vs missing project/scene.
  const runTok = d.store.mintToken(DAEMON, {
    lane: 'run-cont-1', scopes: ['read'], budget: { calls_per_minute: 600, project: 'p1' }, note: 'bound cont test',
  }).token;
  assert.equal((await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://continuity/p2')}`, { headers: bearer(runTok) })).status, 404);
  assert.equal((await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://continuity/nope')}`, { headers: bearer(runTok) })).status, 404);
  const crossSc = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://continuity/p1/${otherScId}`)}`, { headers: bearer(runTok) });
  const missSc = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://continuity/p1/sc999999')}`, { headers: bearer(runTok) });
  assert.equal(crossSc.status, 404);
  assert.equal(missSc.status, 404);
  assert.equal(crossSc.json.problems[0].fix.replace(otherScId, 'SC'), missSc.json.problems[0].fix.replace('sc999999', 'SC'));

  // Scene-scoped token on sc1: allowed for sc1, refused 403 for sc2 and whole project!
  const scoped = (await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: bearer(lead),
    body: { lane: 'lane-cont-sc1', scopes: ['read'], project: 'p1', scene: sc1Id },
  })).json.token;
  const sc1Ok = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://continuity/p1/${sc1Id}`)}`, { headers: bearer(scoped) });
  assert.equal(sc1Ok.status, 200, sc1Ok.text);
  assert.equal(sc1Ok.json.counts.flash_frames, 1);
  assert.equal((await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://continuity/p1/${sc2Id}`)}`, { headers: bearer(scoped) })).status, 403);
  assert.equal((await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://continuity/p1')}`, { headers: bearer(scoped) })).status, 403);

  // Hold clipA -> agent continuity AND brief drop every issue touching clipA!
  assert.equal((await ownerPost(d, 'hold', { asset: clipA, hold: true, project: 'p1' })).status, 201);
  const afterHold = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://continuity/p1')}`, { headers: bearer(lane) });
  assert.equal(afterHold.status, 200, afterHold.text);
  assert.equal(afterHold.json.counts.flash_frames, 0, 'held flash frame must disappear from agent continuity');
  assert.equal(afterHold.json.counts.loudness_jumps, 0, 'loudness jumps touching held clipA must disappear');
  assert.ok(!afterHold.text.includes(clipA), 'held asset id must never appear in agent continuity');

  const brHeld = await tool(d, lane, 'brief', { project: 'p1' });
  assert.equal(brHeld.json.continuity.flash_frames, 0, 'held flash frame must disappear from brief counts');
  assert.equal(brHeld.json.continuity.loudness_jumps, 0, 'held loudness jump must disappear from brief counts');

  const mdHeld = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://md/p1/brief')}`, { headers: bearer(lane) });
  assert.match(mdHeld.json.markdown, /flash frames: 0/i);

  // Release hold so daemon state ends clean.
  assert.equal((await ownerPost(d, 'release', { asset: clipA })).status, 201);

  // Thread-scoped token spanning sc1 alone can read cut0://continuity/p1 (filtered to sc1) and sc1, but not sc2!
  const th = await ownerPost(d, 'thread', { project: 'p1', action: 'add', name: 'Intro arc', spans: [{ scene: sc1Id, line: 'open' }] });
  assert.equal(th.status, 201, th.text);
  const thTok = (await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: bearer(lead),
    body: { lane: 'lane-cont-th', scopes: ['read'], project: 'p1', thread: th.json.ref },
  })).json.token;
  const thAll = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://continuity/p1')}`, { headers: bearer(thTok) });
  assert.equal(thAll.status, 200, thAll.text);
  assert.equal(thAll.json.counts.flash_frames, 1);
  assert.equal(thAll.json.counts.loudness_jumps, 0, 'thread token must not include sc2 loudness jumps');
  assert.equal((await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://continuity/p1/${sc2Id}`)}`, { headers: bearer(thTok) })).status, 403);

  // Optional loudness_lu query parameter on cut0://continuity and refusal on unknown query params.
  const customLu = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://continuity/p1?loudness_lu=20')}`, { headers: bearer(lane) });
  assert.equal(customLu.status, 200, customLu.text);
  assert.equal(customLu.json.counts.loudness_jumps, 0);
  const badParam = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://continuity/p1?bogus=1')}`, { headers: bearer(lane) });
  assert.equal(badParam.status, 422);

  // Cross-project brief called by a lane scoped to p1/sc1 must NOT append /sc1 to p2 continuity URI! It hears of
  // p2 since it was connected to that.
  const two = (await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(lead), body: { lane: 'lane-cont-two', scopes: ['read'], project: 'p2' } })).json.token;
  assert.equal((await ownerPost(d, 'assign_work', { project: 'p1', lane: 'lane-cont-two', scene: sc1Id })).status, 201);
  assert.equal((await tool(d, scoped, 'brief', { project: 'p2' })).status, 404);
  const crossBrief = await tool(d, two, 'brief', { project: 'p2' });
  assert.equal(crossBrief.status, 200, crossBrief.text);
  assert.equal(crossBrief.json.continuity.uri, 'cut0://continuity/p2', 'cross-project brief must not append p1 scene id to p2 continuity URI');

  // Ended scene outside scope returns 403 (not 409 leaking ended.into) on cut0://continuity.
  const toEnd = await ownerPost(d, 'scene', { project: 'p1', action: 'add', name: 'Ephemeral Scene' });
  assert.equal(toEnd.status, 201, toEnd.text);
  const endedId = `sc${toEnd.json.id}`;
  const rmRes = await ownerPost(d, 'scene', { project: 'p1', action: 'remove', scene: endedId });
  assert.equal(rmRes.status, 201, rmRes.text);
  const endedCont = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://continuity/p1/${endedId}`)}`, { headers: bearer(scoped) });
  assert.equal(endedCont.status, 403, `ended scene outside scope must return 403 on continuity: ${endedCont.text}`);
});

test('Class P picked branch never leaks continuity issues or beats via continuity, brief, or markdown.brief (and respects token classes)', async () => {
  // Create a clean third project p3 where the ONLY issues live in a Class P picked branch on a live scene.
  const dirP3 = tmpDir('cont-classp-p3');
  await makeMedia(path.join(dirP3, 'm'), ['clip25.mov']);
  assert.equal((await tool(d, lead, 'ingest', { project: 'p3', folder: path.join(dirP3, 'm') })).status, 200);
  await waitFor(() => d.store.listAssets('p3').length === 1);
  const p3Clip = d.store.listAssets('p3')[0].id;
  const p3Song = 'a6700000000000001';
  seedMediaAsset(d.store, 'p3', { id: p3Song, filePath: path.join(dirP3, 'song.wav'), type: 'audio', duration: 30, rate: null });
  observeBeats(d.store, 'p3', p3Song, { beats: [1, 2, 3, 4], downbeats: [2, 4] });
  observeLoudness(d.store, 'p3', p3Clip, makeLoudnessSeries(10, -14));

  const sRes = await ownerPost(d, 'scene', { project: 'p3', action: 'add', name: 'Act Private' });
  assert.equal(sRes.status, 201, sRes.text);
  const scP3 = `sc${sRes.json.id}`;

  // Propose Class P branch with flash frame (2/25s) + duplicate footage ([0, 1] twice) + song beats, and Class D alt.
  const bPriv = (await tool(d, lead, 'propose', {
    project: 'p3',
    branches: [{
      scene: scP3, label: 'Private Picked Cut', rationale: 'private issues', class: 'P',
      song: { asset: p3Song, song_in: 0, film_in: 0 },
      ranges: [
        { asset: p3Clip, in: 0, out: 1 },
        { asset: p3Clip, in: '0', out: '2/25' },
        { asset: p3Clip, in: 0, out: 1 },
      ],
    }],
  })).json.records.branches[0];
  const bAlt = (await tool(d, lead, 'propose', {
    project: 'p3',
    branches: [{ scene: scP3, label: 'Clean Alt', rationale: 'clean, for the light', class: 'D', ranges: [{ asset: p3Clip, in: 0, out: 1 }] }],
  })).json.records.branches[0];

  // Owner picks bPriv with a Class D pick precedent!
  const pickRes = await ownerPost(d, 'precedent', { project: 'p3', kind: 'pick', branches: [bPriv, bAlt], pick: bPriv, class: 'D', text: 'Pick private branch' });
  assert.equal(pickRes.status, 201, pickRes.text);

  // Owner sees flash frame, duplicate footage, and beat sync from bPriv!
  const ownCont = await boardGet(d, '/api/board/continuity?project=p3');
  assert.equal(ownCont.status, 200, ownCont.text);
  assert.equal(ownCont.json.counts.flash_frames, 1);
  assert.ok(ownCont.json.counts.duplicate_footage >= 1);
  assert.equal(ownCont.json.beat_sync.available, true);

  // Agent while share.private is OFF: ZERO issues and NO beats on continuity, brief, and md/brief!
  const agCont = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://continuity/p3')}`, { headers: bearer(lane) });
  assert.equal(agCont.status, 200, agCont.text);
  assert.equal(agCont.json.counts.total_issues, 0, 'Class P picked branch issues must not leak on cut0://continuity');
  assert.equal(agCont.json.counts.flash_frames, 0);
  assert.equal(agCont.json.counts.duplicate_footage, 0);

  const agBrief = await tool(d, lane, 'brief', { project: 'p3' });
  assert.equal(agBrief.status, 200, agBrief.text);
  assert.equal(agBrief.json.continuity.total_issues, 0, 'Class P picked branch issues must not leak in brief');
  assert.equal(agBrief.json.continuity.flash_frames, 0);
  assert.equal(agBrief.json.continuity.beat_sync.available, false);

  const agMd = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://md/p3/brief')}`, { headers: bearer(lane) });
  assert.equal(agMd.status, 200, agMd.text);
  assert.match(agMd.json.markdown, /Duplicate footage: 0, flash frames: 0, gaps: 0, loudness jumps: 0\./);
  assert.match(agMd.json.markdown, /Beat sync: unavailable\./);

  // Even when share.private is ON, a token restricted to classes: ['D'] still sees ZERO Class P picked branch issues!
  assert.equal((await ownerPost(d, 'setting', { project: 'p3', name: 'share.private', value: true })).status, 201);
  const dOnlyTok = d.store.mintToken(DAEMON, {
    lane: 'lane-d-only', scopes: ['read'], classes: ['D'], budget: { calls_per_minute: 600 }, note: 'D-only cap',
  }).token;
  const dOnlyCont = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://continuity/p3')}`, { headers: bearer(dOnlyTok) });
  assert.equal(dOnlyCont.status, 200, dOnlyCont.text);
  assert.equal(dOnlyCont.json.counts.total_issues, 0, 'token classes:[D] must not see Class P picked branch even with share.private on');

  // Uncapped lane WITH share.private ON DOES see them.
  const privOnCont = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://continuity/p3')}`, { headers: bearer(lane) });
  assert.equal(privOnCont.status, 200, privOnCont.text);
  assert.equal(privOnCont.json.counts.flash_frames, 1);

  assert.equal((await ownerPost(d, 'setting', { project: 'p3', name: 'share.private', value: false })).status, 201);
});

test('continuityOf enforces bidirectional alias holds, nested multicam audio holds, and retimed held song gating', () => {
  const dir = tmpDir('cont-alias-nested-retimed');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    createStory({ store, previews: null });
    createScenePlans({ store });

    const fClip = 'a6800000000000001';
    const fAudHeld = 'a6800000000000002';
    const fSongHeld = 'a6800000000000003';
    const fSongOther = 'a6800000000000004';
    const songPath = path.join(dir, 'song-held.wav');
    seedMediaAsset(store, 'demo', { id: fClip, filePath: path.join(dir, 'clip.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: fAudHeld, filePath: path.join(dir, 'aud.wav'), type: 'audio', duration: 20, rate: null });
    seedMediaAsset(store, 'demo', { id: fSongHeld, filePath: songPath, type: 'audio', duration: 20, rate: null });
    seedMediaAsset(store, 'demo', { id: fSongOther, filePath: path.join(dir, 'song-other.wav'), type: 'audio', duration: 20, rate: null });

    const doc = {
      library: { libraryID: 'LIB-CONT-NEST' },
      assets: [
        { uid: 'U-C', startR: '0s', durationR: '20s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: 'clip.mov' },
        { uid: 'U-A', startR: '0s', durationR: '20s', uttype: 'public.wav', video: false, audio: true, ref: 'aud.wav' },
        { uid: 'U-SH', startR: '0s', durationR: '20s', uttype: 'public.wav', video: false, audio: true, ref: 'song-held.wav' },
      ],
      references: [
        {
          id: 'R-INNER', kind: 'compound', name: 'Inner Held Audio', durationR: at(50, F25), frameDuration: `${F25}s`, fps: 25, originR: '0s',
          timeline: [{ kind: 'clip', id: 'ia', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-A'] }],
        },
        {
          id: 'R-MC', kind: 'multicam', name: 'MC Nested Flash', durationR: at(50, F25), frameDuration: `${F25}s`, fps: 25, originR: '0s',
          angles: [
            {
              id: 'AV', name: 'Video', originR: '0s', enabled: true,
              timeline: [{ kind: 'clip', id: 'fv', lane: 0, startR: at(0, F25), durationR: at(2, F25), sourceStartR: '0s', assetUIDs: ['U-C'] }],
            },
            {
              id: 'AA', name: 'Nested Audio', originR: '0s', enabled: true,
              timeline: [{ kind: 'ref-clip', id: 'fa', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', ref: 'R-INNER', refKind: 'compound' }],
            },
          ],
        },
      ],
      projects: [
        {
          id: 'P-C', name: 'Seq C', event: '01', durationR: at(100, F25), duration: 4, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-01T00:00:00Z',
          timeline: [
            {
              kind: 'mc-clip', id: 'mc1', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', ref: 'R-MC', refKind: 'multicam', videoAngle: 'AV', audioAngles: ['AA'],
              connected: [{ kind: 'clip', id: 'sh', lane: -1, startR: at(0, F25), durationR: at(100, F25), sourceStartR: '0s', retimed: true, assetUIDs: ['U-SH'] }],
            },
            { kind: 'clip', id: 'c2', lane: 0, startR: at(50, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-C'] },
          ],
        },
      ],
    };
    ingestFcpDoc(store, 'demo', doc, {
      files: { 'U-C': { content_id: fClip }, 'U-A': { content_id: fAudHeld }, 'U-SH': { content_id: fSongHeld } },
    });
    const libSong = mediaAssetId('U-SH');
    observeBeats(store, 'demo', libSong, { beats: [1, 2, 3, 4], downbeats: [2, 4] });
    observeBeats(store, 'demo', fSongOther, { beats: [1, 2, 3, 4], downbeats: [2, 4] });
    store.ownerHold({ asset: fAudHeld, hold: true, project: 'demo' });
    store.hold(OWNER, { path: songPath, hold: true, project: 'demo' });
    ownerOp(store, { op: 'film', project: 'demo', sequences: [sequenceAssetId('P-C')] });

    // Owner DOES see the flash frame and duplicate footage!
    const own = continuityOf(store, 'demo', { reader: OWNER_READER });
    assert.equal(own.counts.flash_frames, 1, 'owner must see the 2-frame flash clip in R-MC');
    assert.equal(own.counts.duplicate_footage, 1, 'owner must see duplicate footage reuse');

    const ag = continuityOf(store, 'demo', { reader: agentReader('lane-a') });
    assert.equal(ag.counts.flash_frames, 0, 'flash frame overlapping nested compound held audio in multicam angle must be filtered');
    assert.equal(ag.counts.duplicate_footage, 0, 'duplicate touching held multicam clip must be filtered');
    assert.equal(ag.beat_sync.available, false, 'retimed held song track (with path-key hold on fileSong and beats on libSong) must suppress fallback to fSongOther');
  } finally {
    store.close();
  }
});
