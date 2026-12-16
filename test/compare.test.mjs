// Version A/B diff (src/compare.mjs): all four ref types (branch, export, scene, sequence),
// exact rational and frame trim deltas, clip adds/removes/reorders, pacing, beat alignment,
// per-cut-boundary loudness deltas, blind-audition why gating, Class P withholding, strict
// held-range opacity (asset-key, path-key, partial, split audio, compound/multicam), bound
// and scene-scoped tokens, board HTTP auth, and MCP resource templates/reads. Synthetic only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, boardGet, board, forged, ownerPost, tool, mint, bearer, waitFor } from './helpers.mjs';
import { openStore, DAEMON, OWNER, agentActor, extractorActor } from '../src/store.mjs';
import { recordsOf, sequenceAssetId, mediaAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { createStory } from '../src/story.mjs';
import { createScenePlans } from '../src/scene-plan.mjs';
import { compareVersions } from '../src/compare.mjs';
import { HELD, PRIVATE } from '../src/graph.mjs';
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

function seedMediaAsset(store, project, { id, filePath, type = 'video', duration = 30, rate = '24000/1001', sound = { rate: 48000, channels: 2 } }) {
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

// ---------- Unit tests: core diff math, all 4 ref types, beat alignment, loudness, holds ----------

test('compareVersions computes exact rational/frame trims, adds, removes, reorders, pacing, beats, and loudness across branches', () => {
  const dir = tmpDir('compare-unit');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    createStory({ store, previews: null });
    createScenePlans({ store });

    const A = 'a1111111111111111';
    const B = 'a2222222222222222';
    const C = 'a3333333333333333';
    const D = 'a4444444444444444';
    const SONG = 'a5555555555555555';
    seedMediaAsset(store, 'demo', { id: A, filePath: path.join(dir, 'a.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: B, filePath: path.join(dir, 'b.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: C, filePath: path.join(dir, 'c.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: D, filePath: path.join(dir, 'd.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: SONG, filePath: path.join(dir, 'song.wav'), type: 'audio', duration: 60, rate: null });

    observeLoudness(store, 'demo', A, makeLoudnessSeries(20, -24));
    observeLoudness(store, 'demo', B, makeLoudnessSeries(20, -12));
    observeLoudness(store, 'demo', C, makeLoudnessSeries(20, -20));
    observeLoudness(store, 'demo', D, makeLoudnessSeries(20, -18));
    // Beats every 2.0 s starting at 2.0 s (downbeats every 4.0 s).
    observeBeats(store, 'demo', SONG, { beats: [2, 4, 6, 8, 10, 12], downbeats: [4, 8, 12] });

    const laneA = agentActor('lane-a');
    const laneB = agentActor('lane-b');
    // Branch A: A[0..2] (2s), B[0..3] (3s), C[0..3] (3s) -> cuts at 2.0 (on beat!), 5.0 (off beat) -> 1/2 aligned. Total 8s.
    const b1 = store.addBranch(laneA, 'demo', {
      scene: 'Opening',
      label: 'Cut A',
      direction: 'Classic order',
      why: 'Opens calm before the lift',
      song: { asset: SONG, song_in: 0, film_in: 0 },
      ranges: [
        { asset: A, in: 0, out: 2 },
        { asset: B, in: 0, out: 3 },
        { asset: C, in: 0, out: 3 },
      ],
    }).id;
    // Branch B: B trimmed head by +2 frames (2/25s) and tail by -3 frames (-3/25s) -> B[2/25..72/25] (2.8s),
    // then A[0..2] (reordered!), then D[1..4.2] (3.2s, added!), C removed.
    // Cuts in B: at 2.8 (off beat), at 4.8 (off beat -> wait let's put B[0..2] trimmed head+1 tail+1 = 2s so cuts land on 2.0 and 4.0!)
    const b2 = store.addBranch(laneB, 'demo', {
      scene: 'Opening',
      label: 'Cut B',
      direction: 'Punchier swap',
      why: 'Hits both beats cleanly',
      song: { asset: SONG, song_in: 0, film_in: 0 },
      ranges: [
        // B trimmed head +2/25 (in=2/25), tail -23/25 (out=52/25): dur = 2s, cut at 2.0s (on beat!)
        { asset: B, in: '2/25', out: '52/25' },
        // A unchanged [0..2]: reordered after B, cut at 4.0s (on downbeat!)
        { asset: A, in: 0, out: 2 },
        // D added [1..4]: 3s, total = 7s
        { asset: D, in: 1, out: 4 },
      ],
    }).id;

    const diff = compareVersions(store, 'demo', b1, b2, { reader: OWNER_READER });
    assert.equal(diff.a.ref, b1);
    assert.equal(diff.a.kind, 'branch');
    assert.equal(diff.a.label, 'Cut A');
    assert.equal(diff.a.direction, 'Classic order');
    assert.equal(diff.a.duration, '8');
    assert.equal(diff.a.duration_s, 8);
    // Blind audition: neither picked nor revealed -> why is null even for owner!
    assert.equal(diff.a.why, null);
    assert.equal(diff.b.why, null);

    assert.equal(diff.b.ref, b2);
    assert.equal(diff.b.duration, '7');
    assert.equal(diff.b.duration_s, 7);
    assert.equal(diff.duration_delta, '-1');
    assert.equal(diff.duration_delta_s, -1);

    assert.deepEqual(diff.shot_count, { a: 3, b: 3, delta: 0 });
    assert.equal(diff.avg_shot_s.a, 2.666667);
    assert.equal(diff.avg_shot_s.b, 2.333333);
    assert.equal(diff.avg_shot_s.delta, -0.333334);

    // Added D, removed C.
    assert.equal(diff.clips_added.length, 1);
    assert.equal(diff.clips_added[0].asset, D);
    assert.equal(diff.clips_added[0].duration, '3');
    assert.equal(diff.clips_removed.length, 1);
    assert.equal(diff.clips_removed[0].asset, C);

    // Reordered: A and B swapped, so 1 clip left out of LCS.
    assert.equal(diff.clips_reordered.length, 1);
    assert.ok([A, B].includes(diff.clips_reordered[0].asset));

    // Trimmed: B trimmed head +2 frames (+2/25s), tail -23 frames (-23/25s), dur -25 frames (-1s).
    assert.equal(diff.clips_trimmed.length, 1);
    const tr = diff.clips_trimmed[0];
    assert.equal(tr.asset, B);
    assert.equal(tr.in_delta, '2/25');
    assert.equal(tr.out_delta, '-23/25');
    assert.equal(tr.duration_delta, '-1');
    assert.equal(tr.in_delta_frames, 2);
    assert.equal(tr.out_delta_frames, -23);
    assert.equal(tr.duration_delta_frames, -25);

    // Beat alignment: A had 1/2 aligned (0.5), B had 2/2 aligned (1.0), delta +0.5.
    assert.equal(diff.beat_alignment.available, true);
    assert.equal(diff.beat_alignment.a.aligned, 1);
    assert.equal(diff.beat_alignment.a.total, 2);
    assert.equal(diff.beat_alignment.a.share, 0.5);
    assert.equal(diff.beat_alignment.b.aligned, 2);
    assert.equal(diff.beat_alignment.b.total, 2);
    assert.equal(diff.beat_alignment.b.share, 1);
    assert.equal(diff.beat_alignment.delta_share, 0.5);

    // Loudness delta: A has boundaries (-24 -> -12 = +12 LU, -12 -> -20 = -8 LU).
    assert.equal(diff.loudness_delta_lu.available, true);
    assert.equal(diff.loudness_delta_lu.boundaries.a.length, 2);
    assert.equal(diff.loudness_delta_lu.boundaries.a[0].delta_lu, 12);
    assert.equal(diff.loudness_delta_lu.boundaries.a[1].delta_lu, -8);
    assert.equal(diff.loudness_delta_lu.a_max_boundary_jump_lu, 12);
    assert.equal(diff.loudness_delta_lu.boundaries.b.length, 2);
    assert.equal(diff.loudness_delta_lu.boundaries.b[0].delta_lu, -12);
    assert.equal(diff.loudness_delta_lu.boundaries.b[1].delta_lu, 6);

    // Blind audition for maker lane-a: sees own why, competitor why stays null.
    const asA = compareVersions(store, 'demo', b1, b2, { reader: agentReader('lane-a') });
    assert.equal(asA.a.why, 'Opens calm before the lift');
    assert.equal(asA.b.why, null);
    // Third-party lane-c sees neither.
    const asC = compareVersions(store, 'demo', b1, b2, { reader: agentReader('lane-c') });
    assert.equal(asC.a.why, null);
    assert.equal(asC.b.why, null);

    // Same ref vs itself -> zero deltas.
    const self = compareVersions(store, 'demo', b1, b1, { reader: OWNER_READER });
    assert.equal(self.duration_delta, '0');
    assert.deepEqual([self.clips_added.length, self.clips_removed.length, self.clips_reordered.length, self.clips_trimmed.length], [0, 0, 0, 0]);
  } finally {
    store.close();
  }
});

test('compareVersions supports scene, sequence, and export refs with exact 23.976 rational frames and compound/multicam hold opacity', () => {
  const dir = tmpDir('compare-fcp');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    createStory({ store, previews: null });
    createScenePlans({ store });

    const fileA = 'a1010101010101010';
    const fileB = 'a2020202020202020';
    const fileHeld = 'a3030303030303030';
    const heldPath = path.join(dir, 'secret-clip.mov');
    seedMediaAsset(store, 'demo', { id: fileA, filePath: path.join(dir, 'a.mov'), duration: 30, rate: '24000/1001' });
    seedMediaAsset(store, 'demo', { id: fileB, filePath: path.join(dir, 'b.mov'), duration: 30, rate: '24000/1001' });
    seedMediaAsset(store, 'demo', { id: fileHeld, filePath: heldPath, duration: 30, rate: '24000/1001' });

    const doc = {
      library: { libraryID: 'LIB-CMP' },
      assets: [
        { uid: 'U-A', startR: '0s', durationR: '30s', uttype: 'public.mpeg-4', fps: 23.976, video: true, audio: true, ref: 'a.mov' },
        { uid: 'U-B', startR: '0s', durationR: '30s', uttype: 'public.mpeg-4', fps: 23.976, video: true, audio: true, ref: 'b.mov' },
        { uid: 'U-H', startR: '0s', durationR: '30s', uttype: 'public.mpeg-4', fps: 23.976, video: true, audio: true, ref: 'secret-clip.mov' },
      ],
      references: [
        {
          id: 'REF-COMP', kind: 'compound', originR: '0s', durationR: at(96, F24), frameDuration: `${F24}s`, fps: 23.976, frameSize: [1920, 1080],
          timeline: [
            { kind: 'clip', id: 'ic1', lane: 0, startR: at(0, F24), durationR: at(48, F24), sourceStartR: '0s', assetUIDs: ['U-A'] },
            { kind: 'clip', id: 'ic2', lane: 0, startR: at(48, F24), durationR: at(48, F24), sourceStartR: '4s', assetUIDs: ['U-H'] },
          ],
        },
        {
          id: 'REF-MC', kind: 'multicam', originR: '0s', durationR: at(48, F24), frameDuration: `${F24}s`, fps: 23.976, frameSize: [1920, 1080],
          angles: [
            {
              id: 'ANG-SAFE', enabled: true, originR: '0s',
              timeline: [{ kind: 'clip', id: 'mc1', lane: 0, startR: at(0, F24), durationR: at(48, F24), sourceStartR: '0s', assetUIDs: ['U-B'] }],
            },
            {
              id: 'ANG-HELD', enabled: true, originR: '0s',
              timeline: [{ kind: 'clip', id: 'mc2', lane: 0, startR: at(0, F24), durationR: at(48, F24), sourceStartR: '5s', assetUIDs: ['U-H'] }],
            },
          ],
        },
      ],
      projects: [
        {
          id: 'P-1', name: 'Private Project One', event: '01', durationR: at(144, F24), duration: 6.006, frameDuration: `${F24}s`, fps: 23.976, frameSize: [1920, 1080], modDate: '2026-01-01T00:00:00Z',
          timeline: [
            { kind: 'clip', id: 'comp1', lane: 0, startR: at(0, F24), durationR: at(96, F24), sourceStartR: '0s', ref: 'REF-COMP', refKind: 'compound', assetUIDs: [] },
            { kind: 'clip', id: 'mc-use', lane: 0, startR: at(96, F24), durationR: at(48, F24), sourceStartR: '0s', ref: 'REF-MC', refKind: 'multicam', videoAngle: 'ANG-SAFE', assetUIDs: [] },
          ],
        },
        {
          id: 'P-2', name: 'Private Project Two', event: '01', durationR: at(141, F24), duration: 5.880875, frameDuration: `${F24}s`, fps: 23.976, frameSize: [1920, 1080], modDate: '2026-01-02T00:00:00Z',
          timeline: [
            // Trimmed ic1 by 3 frames off the head (3003/24000s), and switched multicam to held angle!
            { kind: 'clip', id: 'p2-a', lane: 0, startR: at(0, F24), durationR: at(45, F24), sourceStartR: at(3, F24), assetUIDs: ['U-A'] },
            { kind: 'clip', id: 'p2-h', lane: 0, startR: at(45, F24), durationR: at(48, F24), sourceStartR: '4s', assetUIDs: ['U-H'] },
            { kind: 'clip', id: 'mc-use-2', lane: 0, startR: at(93, F24), durationR: at(48, F24), sourceStartR: '0s', ref: 'REF-MC', refKind: 'multicam', videoAngle: 'ANG-HELD', assetUIDs: [] },
          ],
        },
      ],
    };
    ingestFcpDoc(store, 'demo', doc, { files: { 'U-A': { content_id: fileA }, 'U-B': { content_id: fileB }, 'U-H': { content_id: fileHeld } } });
    const seq1 = sequenceAssetId('P-1');
    const seq2 = sequenceAssetId('P-2');
    const libHeld = mediaAssetId('U-H');

    // Add loudness on all three files so boundaries are computed too.
    observeLoudness(store, 'demo', fileA, makeLoudnessSeries(30, -20));
    observeLoudness(store, 'demo', fileB, makeLoudnessSeries(30, -14));
    observeLoudness(store, 'demo', fileHeld, makeLoudnessSeries(30, -10));

    // Place a PATH-KEY partial hold covering [4, 7] on heldPath (asset: null)!
    store.hold(OWNER, { path: heldPath, hold: [[4, 7]], project: 'demo' });

    // Choose film so sc1 plays seq1 (class P name from FCP).
    const filmEv = ownerOp(store, { op: 'film', project: 'demo', sequences: [seq1] });
    const sc1 = `sc${filmEv.id}`;

    // Compare seq1 vs seq2 as OWNER: sees full details including class P sequence names and held clips.
    const asOwner = compareVersions(store, 'demo', seq1, seq2, { reader: OWNER_READER });
    assert.equal(asOwner.a.label, 'Private Project One');
    assert.equal(asOwner.b.label, 'Private Project Two');
    assert.equal(asOwner.duration_delta, '-1001/8000'); // -3 * 1001/24000
    assert.equal(asOwner.clips_trimmed.length, 1);
    assert.equal(asOwner.clips_trimmed[0].asset, fileA);
    assert.equal(asOwner.clips_trimmed[0].in_delta, '1001/8000');
    assert.equal(asOwner.clips_trimmed[0].in_delta_frames, 3);
    assert.equal(asOwner.clips_added.length, 1);
    assert.equal(asOwner.clips_added[0].asset, fileHeld);
    assert.equal(asOwner.clips_removed.length, 1);
    assert.equal(asOwner.clips_removed[0].asset, fileB);
    assert.equal(asOwner.beat_alignment.available, false);

    // Compare seq1 vs seq2 as AGENT without share.private:
    // - Class P sequence names withheld
    // - Held clip added from multicam ANG-HELD MUST appear ONLY as opaque HELD marker!
    // - Zero trace of fileHeld, libHeld, heldPath, or 'Private Project' anywhere in payload!
    const asAgent = compareVersions(store, 'demo', seq1, seq2, { reader: agentReader('lane-x') });
    assert.deepEqual(asAgent.a.label, PRIVATE);
    assert.deepEqual(asAgent.b.label, PRIVATE);
    assert.equal(asAgent.clips_added.length, 1);
    assert.deepEqual(asAgent.clips_added[0], HELD);
    // Unheld clips (fileA trimmed, fileB removed) remain visible!
    assert.equal(asAgent.clips_trimmed[0].asset, fileA);
    assert.equal(asAgent.clips_removed[0].asset, fileB);
    // Boundaries touching held clips MUST be opaque HELD markers!
    assert.ok(asAgent.loudness_delta_lu.boundaries.a.some((x) => x.withheld === HELD.withheld));
    assert.ok(asAgent.loudness_delta_lu.boundaries.b.some((x) => x.withheld === HELD.withheld));
    const dumped = JSON.stringify(asAgent);
    for (const secret of [fileHeld, libHeld, 'secret-clip', heldPath, 'Private Project One', 'Private Project Two']) {
      assert.ok(!dumped.includes(secret), `agent compare leaked ${secret}: ${dumped}`);
    }

    // Scene ref sc1 vs seq2: sc1 plays seq1, so sc1 vs seq2 gives identical diff deltas to seq1 vs seq2!
    const scDiff = compareVersions(store, 'demo', sc1, seq2, { reader: agentReader('lane-x') });
    assert.equal(scDiff.a.kind, 'scene');
    assert.deepEqual(scDiff.a.label, PRIVATE);
    assert.equal(scDiff.duration_delta, '-1001/8000');
    assert.deepEqual(scDiff.clips_added[0], HELD);

    // Export ref vs branch ref: record an export and compare against a branch.
    const exp = store.recordExport(agentActor('lane-x'), 'demo', {
      name: 'Export 1', file: path.join(dir, 'e1.fcpxml'), sha256: 'abc',
      info: {
        rate: '24000/1001',
        duration: at(48, F24),
        clips: [{ asset: fileA, in: '0', offset: '0s', duration: at(48, F24) }],
      },
    });
    const b1 = store.addBranch(agentActor('lane-x'), 'demo', {
      scene: sc1, label: 'Trimmed export compare', rationale: 'trim one frame off head',
      ranges: [{ asset: fileA, in: '1001/24000', out: '48048/24000' }],
    }).id;
    const expVsBranch = compareVersions(store, 'demo', exp.ref, b1, { reader: OWNER_READER });
    assert.equal(expVsBranch.a.kind, 'export');
    assert.equal(expVsBranch.b.kind, 'branch');
    assert.equal(expVsBranch.clips_trimmed.length, 1);
    assert.equal(expVsBranch.clips_trimmed[0].in_delta, '1001/24000');
    assert.equal(expVsBranch.clips_trimmed[0].in_delta_frames, 1);
    assert.equal(expVsBranch.clips_trimmed[0].out_delta, '0');
    assert.equal(expVsBranch.clips_trimmed[0].out_delta_frames, 0);
  } finally {
    store.close();
  }
});

test('compareVersions withholds paired clip when side B trims into a partial hold and withholds split-audio holds', () => {
  const dir = tmpDir('compare-partial-trim');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    createStory({ store, previews: null });
    createScenePlans({ store });
    const A = 'a5151515151515151';
    seedMediaAsset(store, 'demo', { id: A, filePath: path.join(dir, 'clip.mov'), duration: 20, rate: '25' });
    // Partial hold on [5, 8]: range [0, 4] is safe, range [0, 6] overlaps hold!
    store.ownerHold({ asset: A, hold: [[5, 8]], project: 'demo' });
    const bSafe = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: 'S1', label: 'Safe', rationale: 'stays before hold', ranges: [{ asset: A, in: 0, out: 4 }],
    }).id;
    const bHeld = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: 'S1', label: 'Extends into hold', rationale: 'extends tail', ranges: [{ asset: A, in: 0, out: 6 }],
    }).id;
    const asAgent = compareVersions(store, 'demo', bSafe, bHeld, { reader: agentReader('lane-a') });
    assert.equal(asAgent.clips_trimmed.length, 1);
    assert.deepEqual(asAgent.clips_trimmed[0], HELD);
    assert.ok(!JSON.stringify(asAgent.clips_trimmed).includes(A), 'asset id must not appear in held trim');

    // Also verify split-edit audio touching a partial hold marks the clip held!
    const doc = {
      library: { libraryID: 'LIB-SPLIT' },
      assets: [
        { uid: 'U-V', startR: '0s', durationR: '20s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: 'clip.mov' },
      ],
      projects: [
        {
          id: 'P-SA', name: 'Split A', event: '01', durationR: at(50, F25), duration: 2, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-01T00:00:00Z',
          timeline: [{ kind: 'clip', id: 'c1', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-V'] }],
        },
        {
          id: 'P-SB', name: 'Split B', event: '01', durationR: at(50, F25), duration: 2, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-02T00:00:00Z',
          timeline: [
            // Video plays [0..2] (safe), but split audio L-cut extends to [4..6] overlapping hold [5, 8]!
            { kind: 'clip', id: 'c2', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-V'], audio: { startR: at(0, F25), durationR: at(50, F25), sourceStartR: '4s' } },
            { kind: 'clip', id: 'c3', lane: 0, startR: at(50, F25), durationR: at(25, F25), sourceStartR: '1s', assetUIDs: ['U-V'], audio: { startR: at(50, F25), durationR: at(25, F25), sourceStartR: '5s' } },
          ],
        },
      ],
    };
    ingestFcpDoc(store, 'demo', doc, { files: { 'U-V': { content_id: A } } });
    const splitDiff = compareVersions(store, 'demo', sequenceAssetId('P-SA'), sequenceAssetId('P-SB'), { reader: agentReader('lane-a') });
    assert.equal(splitDiff.clips_added.length, 1);
    assert.deepEqual(splitDiff.clips_added[0], HELD);
    assert.ok(!JSON.stringify(splitDiff.clips_added).includes(A), 'split-audio held clip must be opaque');

    // Held clip in clips_reordered and clips_removed -> opaque HELD marker; held song -> beat_alignment.available false even if another song exists.
    const B = 'a5252525252525252';
    const H = 'a5353535353535353';
    const songHeld = 'a5454545454545454';
    const songOther = 'a5555555555555555';
    seedMediaAsset(store, 'demo', { id: B, filePath: path.join(dir, 'b2.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: H, filePath: path.join(dir, 'h2.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: songHeld, filePath: path.join(dir, 's-held.wav'), type: 'audio', duration: 20, rate: null });
    seedMediaAsset(store, 'demo', { id: songOther, filePath: path.join(dir, 's-other.wav'), type: 'audio', duration: 20, rate: null });
    observeBeats(store, 'demo', songHeld, { beats: [2, 4, 6], downbeats: [4] });
    observeBeats(store, 'demo', songOther, { beats: [1, 2, 3, 4], downbeats: [2, 4] });
    store.ownerHold({ asset: H, hold: true, project: 'demo' });
    store.ownerHold({ asset: songHeld, hold: true, project: 'demo' });

    const br1 = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: 'S1', label: 'Order 1', rationale: 'order 1',
      song: { asset: songHeld, song_in: 0, film_in: 0 },
      ranges: [{ asset: H, in: 0, out: 2 }, { asset: B, in: 0, out: 2 }, { asset: H, in: 5, out: 7 }],
    }).id;
    const br2 = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: 'S1', label: 'Order 2', rationale: 'order 2',
      song: { asset: songHeld, song_in: 0, film_in: 0 },
      ranges: [{ asset: B, in: 0, out: 2 }, { asset: H, in: 0, out: 2 }],
    }).id;
    const heldOrd = compareVersions(store, 'demo', br1, br2, { reader: agentReader('lane-a') });
    assert.equal(heldOrd.clips_removed.length, 1);
    assert.deepEqual(heldOrd.clips_removed[0], HELD);
    assert.equal(heldOrd.clips_reordered.length, 1);
    assert.deepEqual(heldOrd.clips_reordered[0], HELD);
    assert.equal(heldOrd.beat_alignment.available, false, 'held explicit song must not fall back to another project song');
    assert.ok(!JSON.stringify(heldOrd).includes(H), 'held asset H must never leak');
  } finally {
    store.close();
  }
});

// ---------- End-to-end daemon tests: HTTP auth, bound/scene tokens, MCP, Class P pick gating ----------

let d;
let dDir;
let clipId;
let clipBId;
let otherClipId;
let lead;
let laneA;
let laneB;
let sc1Id;
let sc2Id;
let b1Id;
let b2Id;
let bSc2Id;
let bOtherId;
let bPrivateId;
let x1Id;
let x2Id;
let xOtherId;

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
  dDir = tmpDir('compare-daemon');
  await makeMedia(path.join(dDir, 'f1'), ['clip30.mp4', 'clip25.mov']);
  await makeMedia(path.join(dDir, 'f2'), ['late.mp4']);
  d = await startTestDaemon('compare-daemon', { dataDir: path.join(dDir, 'data') });
  lead = d.leadToken;

  assert.equal((await tool(d, lead, 'ingest', { project: 'p1', folder: path.join(dDir, 'f1') })).status, 200);
  assert.equal((await tool(d, lead, 'ingest', { project: 'p2', folder: path.join(dDir, 'f2') })).status, 200);
  await waitFor(() => d.store.listAssets('p1').length === 2 && d.store.listAssets('p2').length === 1);

  const p1Assets = d.store.listAssets('p1');
  clipId = p1Assets.find((a) => a.duration >= 3.5)?.id ?? p1Assets[0].id;
  clipBId = p1Assets.find((a) => a.id !== clipId).id;
  otherClipId = d.store.listAssets('p2')[0].id;

  const s1 = await ownerPost(d, 'scene', { project: 'p1', action: 'add', name: 'Act One' });
  const s2 = await ownerPost(d, 'scene', { project: 'p1', action: 'add', name: 'Act Two Secret', class: 'P' });
  assert.equal(s1.status, 201);
  assert.equal(s2.status, 201);
  sc1Id = `sc${s1.json.id}`;
  sc2Id = `sc${s2.json.id}`;

  laneA = await mint(d, 'lane-a');
  laneB = await mint(d, 'lane-b');

  b1Id = (await tool(d, laneA, 'propose', {
    project: 'p1',
    branches: [{ scene: sc1Id, label: 'Option A', direction: 'Fast open', why: 'Lane A secret reason', ranges: [{ asset: clipId, in: 0, out: 2 }] }],
  })).json.records.branches[0];
  b2Id = (await tool(d, laneB, 'propose', {
    project: 'p1',
    branches: [{ scene: sc1Id, label: 'Option B', direction: 'Slow open', why: 'Lane B secret reason', ranges: [{ asset: clipId, in: 0, out: 3 }] }],
  })).json.records.branches[0];
  bSc2Id = (await tool(d, laneA, 'propose', {
    project: 'p1',
    branches: [{ scene: sc2Id, label: 'Act Two Cut', rationale: 'act two rough cut', ranges: [{ asset: clipBId, in: 0, out: 2 }] }],
  })).json.records.branches[0];
  bPrivateId = (await tool(d, laneA, 'propose', {
    project: 'p1',
    branches: [{ scene: sc1Id, label: 'Private Cut', rationale: 'private alt cut', class: 'P', ranges: [{ asset: clipId, in: 0, out: 1 }] }],
  })).json.records.branches[0];
  bOtherId = (await tool(d, lead, 'propose', {
    project: 'p2',
    branches: [{ scene: 'Other Scene', label: 'Other Cut', rationale: 'other project cut', ranges: [{ asset: otherClipId, in: 0, out: 1 }] }],
  })).json.records.branches[0];

  x1Id = (await tool(d, lead, 'export_fcpxml', { project: 'p1', name: 'exp-a', ranges: [{ asset: clipId, in: 0, out: 2 }] })).json.id;
  x2Id = (await tool(d, lead, 'export_fcpxml', { project: 'p1', name: 'exp-b', ranges: [{ asset: clipId, in: 0, out: 3 }] })).json.id;
  xOtherId = (await tool(d, lead, 'export_fcpxml', { project: 'p2', name: 'exp-p2', ranges: [{ asset: otherClipId, in: 0, out: 1 }] })).json.id;
});

after(async () => { await d?.stop(); });

test('GET /api/board/compare requires board origin + session and refuses agents with 403', async () => {
  const qs = `/api/board/compare?project=p1&a=${b1Id}&b=${b2Id}`;
  // Agent token -> 403
  assert.equal((await request(`${d.api}${qs}`, { headers: bearer(laneA) })).status, 403);
  // Board headers without session -> 401
  assert.equal((await request(`http://127.0.0.1:${d.port}${qs}`, { headers: forged(d) })).status, 401);
  // Valid owner board request -> 200
  const ok = await boardGet(d, qs);
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.duration_delta, '1');
  assert.equal(ok.json.a.why, null, 'blind audition holds why before pick/reveal');
  assert.equal(ok.json.b.why, null);
  // Missing/invalid params -> 422
  assert.equal((await boardGet(d, `/api/board/compare?project=p1&a=${b1Id}`)).status, 422);
  assert.equal((await boardGet(d, `/api/board/compare?project=p1&a=notaref&b=${b2Id}`)).status, 422);
  // Non-sequence video asset id -> 422
  assert.equal((await boardGet(d, `/api/board/compare?project=p1&a=${clipId}&b=${b2Id}`)).status, 422);
  // Unknown ref -> 404
  assert.equal((await boardGet(d, `/api/board/compare?project=p1&a=b999999&b=${b2Id}`)).status, 404);
});

test('bound tokens get identical 404 for missing vs cross-project refs and scene-scoped tokens are refused outside their scene', async () => {
  const runTok = d.store.mintToken(DAEMON, {
    lane: 'run-compare-1', scopes: ['read'], budget: { calls_per_minute: 600, project: 'p1' }, note: 'bound test',
  }).token;

  // Cross-project URI vs missing project URI -> identical 404.
  const crossProj = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p2/${bOtherId}/${bOtherId}`)}`, { headers: bearer(runTok) });
  const missProj = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/nope/${bOtherId}/${bOtherId}`)}`, { headers: bearer(runTok) });
  assert.equal(crossProj.status, 404);
  assert.equal(missProj.status, 404);

  // Cross-project branch/export/asset inside p1 URI vs missing ref -> identical 404 status and message!
  const crossBranch = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${bOtherId}/${b1Id}`)}`, { headers: bearer(runTok) });
  const missBranch = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/b999999/${b1Id}`)}`, { headers: bearer(runTok) });
  assert.equal(crossBranch.status, 404);
  assert.equal(missBranch.status, 404);
  assert.equal(crossBranch.json.problems[0].fix.replace(bOtherId, 'REF'), missBranch.json.problems[0].fix.replace('b999999', 'REF'));

  const crossExp = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${xOtherId}/${x1Id}`)}`, { headers: bearer(runTok) });
  const missExp = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/x999999/${x1Id}`)}`, { headers: bearer(runTok) });
  assert.equal(crossExp.status, 404);
  assert.equal(missExp.status, 404);
  assert.equal(crossExp.json.problems[0].fix.replace(xOtherId, 'REF'), missExp.json.problems[0].fix.replace('x999999', 'REF'));

  // Class P branch returns 404 to agent while share.private is off!
  const privBranch = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${bPrivateId}/${b1Id}`)}`, { headers: bearer(runTok) });
  assert.equal(privBranch.status, 404);

  // Scene-scoped token on sc1: allowed for sc1 branches, refused 403 for sc2 branch, sc2 scene, or film!
  const scoped = (await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: bearer(lead),
    body: { lane: 'lane-sc1', scopes: ['read'], project: 'p1', scene: sc1Id },
  })).json.token;

  const allowed = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${b1Id}/${b2Id}`)}`, { headers: bearer(scoped) });
  assert.equal(allowed.status, 200, allowed.text);

  for (const [aRef, bRef] of [[b1Id, bSc2Id], [sc1Id, sc2Id], [sc1Id, 'film']]) {
    const out = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${aRef}/${bRef}`)}`, { headers: bearer(scoped) });
    assert.equal(out.status, 403, `expected 403 for ${aRef} vs ${bRef}: ${out.text}`);
  }

  // Export made by a sc2-scoped lane is refused (403) to a sc1-scoped lane.
  const scopedSc2 = (await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: bearer(lead),
    body: { lane: 'lane-sc2-exp', scopes: ['read', 'export'], project: 'p1', scene: sc2Id },
  })).json.token;
  const xSc2 = (await tool(d, scopedSc2, 'export_fcpxml', { project: 'p1', name: 'exp-sc2', ranges: [{ asset: clipBId, in: 0, out: 1 }] })).json.id;
  const expCrossScene = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${b1Id}/${xSc2}`)}`, { headers: bearer(scoped) });
  assert.equal(expCrossScene.status, 403, `expected 403 for export by sc2-scoped lane: ${expCrossScene.text}`);
});

test('Class P pick reveals why to owner only while share.private is off, and MCP lists and reads cut0://compare', async () => {
  // MCP resources/templates/list includes compare template.
  const tpls = await mcp(laneA, 'resources/templates/list');
  assert.equal(tpls.status, 200);
  assert.ok(tpls.json.result.resourceTemplates.some((t) => t.uriTemplate === 'cut0://compare/{project}/{a}/{b}'));

  // MCP resources/read works and enforces blind-audition why gating.
  const r1 = await mcp(laneA, 'resources/read', { uri: `cut0://compare/p1/${b1Id}/${b2Id}` });
  assert.equal(r1.status, 200, r1.text);
  const body1 = JSON.parse(r1.json.result.contents[0].text);
  assert.equal(body1.a.why, 'Lane A secret reason');
  assert.equal(body1.b.why, null);

  // Owner picks b1 with a Class P precedent: owner now sees both whys, lane-a STILL does not see lane-b's why!
  const pick = await ownerPost(d, 'precedent', { project: 'p1', kind: 'pick', branches: [b1Id, b2Id], pick: b1Id, class: 'P', text: 'Private pick reason' });
  assert.equal(pick.status, 201, pick.text);

  const ownerView = await boardGet(d, `/api/board/compare?project=p1&a=${b1Id}&b=${b2Id}`);
  assert.equal(ownerView.json.a.why, 'Lane A secret reason');
  assert.equal(ownerView.json.b.why, 'Lane B secret reason');

  const agentBeforeShare = await mcp(laneA, 'resources/read', { uri: `cut0://compare/p1/${b1Id}/${b2Id}` });
  const bodyBefore = JSON.parse(agentBeforeShare.json.result.contents[0].text);
  assert.equal(bodyBefore.b.why, null, 'Class P pick must not reveal competitor why while share.private is off');

  // Once share.private is enabled, agent sees it too.
  assert.equal((await ownerPost(d, 'setting', { project: 'p1', name: 'share.private', value: true })).status, 201);
  const agentAfterShare = await mcp(laneA, 'resources/read', { uri: `cut0://compare/p1/${b1Id}/${b2Id}` });
  const bodyAfter = JSON.parse(agentAfterShare.json.result.contents[0].text);
  assert.equal(bodyAfter.b.why, 'Lane B secret reason');
  assert.equal((await ownerPost(d, 'setting', { project: 'p1', name: 'share.private', value: false })).status, 201);

  // Export vs export over MCP.
  const expRead = await mcp(laneA, 'resources/read', { uri: `cut0://compare/p1/${x1Id}/${x2Id}` });
  assert.equal(expRead.status, 200, expRead.text);
  const expDiff = JSON.parse(expRead.json.result.contents[0].text);
  assert.equal(expDiff.duration_delta, '1');
});
