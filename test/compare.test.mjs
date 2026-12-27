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
import { recordsOf, sequenceAssetId, refSequenceAssetId, mediaAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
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
    // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
    { const o = store.ownerBegin([{ op: 'setting', project: 'demo', name: 'reasons.before_pick', value: false }]); store.ownerFinish({ challenge: o.challenge, events: o.events }); }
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
      scene: 'S1', label: 'Order 1', rationale: 'order 1, for the light',
      song: { asset: songHeld, song_in: 0, film_in: 0 },
      ranges: [{ asset: H, in: 0, out: 2 }, { asset: B, in: 0, out: 2 }, { asset: H, in: 5, out: 7 }],
    }).id;
    const br2 = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: 'S1', label: 'Order 2', rationale: 'order 2, for the light',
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
  // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
  assert.equal((await ownerPost(d, 'setting', { project: 'p1', name: 'reasons.before_pick', value: false })).status, 201);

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
    branches: [{ scene: sc1Id, label: 'Private Cut', rationale: 'private alt cut, for the light', class: 'P', ranges: [{ asset: clipId, in: 0, out: 1 }] }],
  })).json.records.branches[0];
  bOtherId = (await tool(d, lead, 'propose', {
    project: 'p2',
    branches: [{ scene: 'Other Scene', label: 'Other Cut', rationale: 'other project cut, for the light', ranges: [{ asset: otherClipId, in: 0, out: 1 }] }],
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

// ---------- Hold aliasing, nested ref_sequence, split-edit export, URI parsing, Class P pick, and scope regression tests ----------

test('bidirectional fcp.file alias holds gate file clips, loudness, libSong beats, and partial b.song holds', () => {
  const dir = tmpDir('compare-alias-holds');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    createStory({ store, previews: null });
    createScenePlans({ store });

    const fileClip = 'a6100000000000001';
    const fileOther = 'a6100000000000002';
    const fileSong = 'a6100000000000003';
    const songPath = path.join(dir, 'song.wav');
    seedMediaAsset(store, 'demo', { id: fileClip, filePath: path.join(dir, 'clip.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: fileOther, filePath: path.join(dir, 'other.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: fileSong, filePath: songPath, type: 'audio', duration: 30, rate: null });

    const doc = {
      library: { libraryID: 'LIB-ALIAS' },
      assets: [
        { uid: 'U-CLIP', startR: '0s', durationR: '20s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: 'clip.mov' },
        { uid: 'U-SONG', startR: '0s', durationR: '30s', uttype: 'public.wav', video: false, audio: true, ref: 'song.wav' },
      ],
      projects: [
        {
          id: 'P-ALIAS', name: 'Alias Seq', event: '01', durationR: at(100, F25), duration: 4, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-01T00:00:00Z',
          timeline: [
            {
              kind: 'clip', id: 'c1', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-CLIP'],
              connected: [{ kind: 'clip', id: 's1', lane: -1, startR: at(0, F25), durationR: at(100, F25), sourceStartR: '0s', assetUIDs: ['U-SONG'] }],
            },
            { kind: 'clip', id: 'c2', lane: 0, startR: at(50, F25), durationR: at(50, F25), sourceStartR: '2s', assetUIDs: ['U-CLIP'] },
          ],
        },
      ],
    };
    ingestFcpDoc(store, 'demo', doc, {
      files: {
        'U-CLIP': { content_id: fileClip },
        'U-SONG': { content_id: fileSong },
      },
    });
    const libClip = mediaAssetId('U-CLIP');
    const libSong = mediaAssetId('U-SONG');

    // Loudness on fileClip and music.beats on libSong.
    observeLoudness(store, 'demo', fileClip, makeLoudnessSeries(20, -14));
    observeLoudness(store, 'demo', fileOther, makeLoudnessSeries(20, -24));
    observeBeats(store, 'demo', libSong, { beats: [1, 2, 3, 4, 5, 6, 7, 8], downbeats: [2, 4, 6, 8], muted: [[2, 4]] });

    // Hold libClip (library alias) -> fileClip in branch must be opaque HELD and its loudness withheld!
    store.ownerHold({ asset: libClip, hold: true, project: 'demo' });
    // Path-key hold on fileSong -> music.beats on libSong must be withheld!
    store.hold(OWNER, { path: songPath, hold: true, project: 'demo' });

    const bBase = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: 'S1', label: 'Base', rationale: 'base, for the light', ranges: [{ asset: fileOther, in: 0, out: 2 }],
    }).id;
    const bUsesFile = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: 'S1', label: 'Uses File', rationale: 'uses fileClip',
      song: { asset: libSong, song_in: 0, film_in: 0 },
      ranges: [{ asset: fileOther, in: 0, out: 2 }, { asset: fileClip, in: 0, out: 2 }],
    }).id;

    const diff = compareVersions(store, 'demo', bBase, bUsesFile, { reader: agentReader('lane-a') });
    assert.equal(diff.clips_added.length, 1);
    assert.deepEqual(diff.clips_added[0], HELD, 'holding libClip must withhold fileClip in clips_added');
    assert.ok(!JSON.stringify(diff.clips_added).includes(fileClip), 'fileClip id must not leak');
    assert.equal(diff.beat_alignment.available, false, 'path-key hold on fileSong must withhold beats on libSong');
    assert.ok(diff.loudness_delta_lu.boundaries.b.every((b) => b.withheld === HELD.withheld), 'loudness boundary touching held fileClip must be withheld');

    // Release whole hold on songPath and add partial hold [[2, 4]] on libSong -> b.song overlapping [2, 4] must be withheld!
    store.ownerRelease({ path: songPath });
    store.ownerHold({ asset: libSong, hold: [[2, 4]], project: 'demo' });

    const bSongOverlap = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: 'S1', label: 'Song Overlap', rationale: 'song plays [0, 6] overlapping [2, 4]',
      song: { asset: fileSong, song_in: 0, film_in: 0 },
      ranges: [{ asset: fileOther, in: 0, out: 2 }, { asset: fileOther, in: 4, out: 8 }],
    }).id;
    const bSongDisjoint = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: 'S1', label: 'Song Disjoint', rationale: 'song plays [5, 8] disjoint from [2, 4]',
      song: { asset: fileSong, song_in: 5, film_in: 0 },
      ranges: [{ asset: fileOther, in: 0, out: 1 }, { asset: fileOther, in: 4, out: 6 }],
    }).id;

    const diffOverlap = compareVersions(store, 'demo', bSongOverlap, bSongOverlap, { reader: agentReader('lane-a') });
    assert.equal(diffOverlap.beat_alignment.available, false, 'partial hold on libSong overlapping fileSong b.song span must withhold beats');

    const diffDisjoint = compareVersions(store, 'demo', bSongDisjoint, bSongDisjoint, { reader: agentReader('lane-a') });
    assert.equal(diffDisjoint.beat_alignment.available, true, 'disjoint muted partial hold on song keeps unheld beats');
  } finally {
    store.close();
  }
});

test('partial hold on compound/multicam ref_sequence, nested compound in audio-only multicam angle, and item ceiling', () => {
  const dir = tmpDir('compare-refseq-holds');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    createStory({ store, previews: null });
    createScenePlans({ store });

    const fV1 = 'a6200000000000001';
    const fV2 = 'a6200000000000002';
    const fAudHeld = 'a6200000000000003';
    seedMediaAsset(store, 'demo', { id: fV1, filePath: path.join(dir, 'v1.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: fV2, filePath: path.join(dir, 'v2.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: fAudHeld, filePath: path.join(dir, 'aud-held.wav'), type: 'audio', duration: 20, rate: null });
    store.ownerHold({ asset: fAudHeld, hold: true, project: 'demo' });

    const doc = {
      library: { libraryID: 'LIB-REFSEQ' },
      assets: [
        { uid: 'U-V1', startR: '0s', durationR: '20s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: 'v1.mov' },
        { uid: 'U-V2', startR: '0s', durationR: '20s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: 'v2.mov' },
        { uid: 'U-AUD', startR: '0s', durationR: '20s', uttype: 'public.wav', video: false, audio: true, ref: 'aud-held.wav' },
      ],
      references: [
        {
          id: 'REF-PARTIAL', kind: 'compound', name: 'Compound Partial Hold', durationR: at(100, F25), frameDuration: `${F25}s`, fps: 25, originR: '0s',
          timeline: [
            { kind: 'clip', id: 'ic1', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-V1'] },
            { kind: 'clip', id: 'ic2', lane: 0, startR: at(50, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-V2'] },
          ],
        },
        {
          id: 'REF-UNEXP', kind: 'compound', name: 'Unexpanded Ref', durationR: at(100, F25), frameDuration: `${F25}s`, fps: 25, originR: '0s',
          timeline: [],
        },
        {
          id: 'REF-INNER-AUD', kind: 'compound', name: 'Inner Audio Compound', durationR: at(150, F25), frameDuration: `${F25}s`, fps: 25, originR: '0s',
          timeline: [
            { kind: 'clip', id: 'ia1', lane: 0, startR: at(75, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-AUD'] },
          ],
        },
        {
          id: 'REF-MC-NEST', kind: 'multicam', name: 'Multicam Nested Audio', durationR: at(150, F25), frameDuration: `${F25}s`, fps: 25, originR: '0s',
          angles: [
            {
              id: 'ANG-VID', name: 'Cam A', originR: '0s', enabled: true,
              timeline: [
                { kind: 'clip', id: 'mv1', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-V1'] },
                { kind: 'clip', id: 'mv2', lane: 0, startR: at(50, F25), durationR: at(100, F25), sourceStartR: '0s', assetUIDs: ['U-V2'] },
              ],
            },
            {
              id: 'ANG-AUD', name: 'Nested Boom', originR: '0s', enabled: true,
              timeline: [
                { kind: 'ref-clip', id: 'ma1', lane: 0, startR: at(0, F25), durationR: at(150, F25), sourceStartR: '0s', ref: 'REF-INNER-AUD', refKind: 'compound' },
              ],
            },
          ],
        },
      ],
      projects: [
        {
          id: 'P-EMPTY', name: 'Empty', event: '01', durationR: at(0, F25), duration: 0, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-01T00:00:00Z',
          timeline: [],
        },
        {
          id: 'P-PARTIAL', name: 'Uses Partial', event: '01', durationR: at(100, F25), duration: 4, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-02T00:00:00Z',
          timeline: [
            { kind: 'ref-clip', id: 'rc1', lane: 0, startR: at(0, F25), durationR: at(100, F25), sourceStartR: '0s', ref: 'REF-PARTIAL', refKind: 'compound' },
          ],
        },
        {
          id: 'P-UNEXP', name: 'Uses Unexpanded', event: '01', durationR: at(50, F25), duration: 2, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-03T00:00:00Z',
          timeline: [
            { kind: 'ref-clip', id: 'ru1', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '2s', ref: 'REF-UNEXP', refKind: 'compound' },
          ],
        },
        {
          id: 'P-MC', name: 'Uses Nested MC', event: '01', durationR: at(150, F25), duration: 6, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-04T00:00:00Z',
          timeline: [
            { kind: 'mc-clip', id: 'mc1', lane: 0, startR: at(0, F25), durationR: at(150, F25), sourceStartR: '0s', ref: 'REF-MC-NEST', refKind: 'multicam', videoAngle: 'ANG-VID', audioAngles: ['ANG-AUD'] },
          ],
        },
      ],
    };
    ingestFcpDoc(store, 'demo', doc, {
      files: {
        'U-V1': { content_id: fV1 },
        'U-V2': { content_id: fV2 },
        'U-AUD': { content_id: fAudHeld },
      },
    });

    // Partial hold [[2, 4]] directly on REF-PARTIAL and REF-UNEXP!
    store.ownerHold({ asset: refSequenceAssetId('REF-PARTIAL'), hold: [[2, 4]], project: 'demo' });
    store.ownerHold({ asset: refSequenceAssetId('REF-UNEXP'), hold: [[2, 4]], project: 'demo' });

    const partialDiff = compareVersions(store, 'demo', sequenceAssetId('P-EMPTY'), sequenceAssetId('P-PARTIAL'), { reader: agentReader('lane-a') });
    assert.equal(partialDiff.clips_added.length, 2);
    assert.equal(partialDiff.clips_added[0].asset, fV1, 'inner clip [0, 2] outside partial hold stays visible');
    assert.deepEqual(partialDiff.clips_added[1], HELD, 'inner clip [2, 4] overlapping partial hold on ref_sequence must be HELD');
    assert.ok(!JSON.stringify(partialDiff.clips_added).includes(fV2));

    const unexpDiff = compareVersions(store, 'demo', sequenceAssetId('P-EMPTY'), sequenceAssetId('P-UNEXP'), { reader: agentReader('lane-a') });
    assert.equal(unexpDiff.clips_added.length, 1);
    assert.deepEqual(unexpDiff.clips_added[0], HELD, 'unexpanded ref_sequence with partial hold overlapping innerFrom..innerTo must be HELD');

    const mcDiff = compareVersions(store, 'demo', sequenceAssetId('P-EMPTY'), sequenceAssetId('P-MC'), { reader: agentReader('lane-a') });
    assert.equal(mcDiff.clips_added.length, 2);
    assert.equal(mcDiff.clips_added[0].asset, fV1, 'video clip [0, 2] before nested held audio [3, 5] stays visible');
    assert.deepEqual(mcDiff.clips_added[1], HELD, 'video clip [2, 6] overlapping nested compound held audio [3, 5] in audio-only angle must be HELD');
    assert.ok(!JSON.stringify(mcDiff).includes(fV2));
    assert.ok(!JSON.stringify(mcDiff).includes(fAudHeld));

    // Pathological exponential nesting hits expanded-item ceiling cleanly with 413 instead of OOM.
    const makeFanout = (refID, count) => Array.from({ length: count }, (_, i) => ({
      kind: 'ref-clip', id: `f-${refID}-${i}`, lane: i, startR: at(0, F25), durationR: at(25, F25), sourceStartR: '0s', ref: refID, refKind: 'compound',
    }));
    const bombDoc = {
      library: { libraryID: 'LIB-BOMB' },
      assets: [{ uid: 'U-LEAF', startR: '0s', durationR: '10s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: false, ref: 'v1.mov' }],
      references: [
        { id: 'B-L0', kind: 'compound', name: 'L0', durationR: at(25, F25), frameDuration: `${F25}s`, fps: 25, originR: '0s', timeline: Array.from({ length: 20 }, (_, i) => ({ kind: 'clip', id: `leaf-${i}`, lane: i, startR: at(0, F25), durationR: at(25, F25), sourceStartR: '0s', assetUIDs: ['U-LEAF'] })) },
        { id: 'B-L1', kind: 'compound', name: 'L1', durationR: at(25, F25), frameDuration: `${F25}s`, fps: 25, originR: '0s', timeline: makeFanout('B-L0', 20) },
        { id: 'B-L2', kind: 'compound', name: 'L2', durationR: at(25, F25), frameDuration: `${F25}s`, fps: 25, originR: '0s', timeline: makeFanout('B-L1', 20) },
        { id: 'B-L3', kind: 'compound', name: 'L3', durationR: at(25, F25), frameDuration: `${F25}s`, fps: 25, originR: '0s', timeline: makeFanout('B-L2', 20) },
      ],
      projects: [
        { id: 'P-BOMB', name: 'Bomb', event: '01', durationR: at(25, F25), duration: 1, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-05T00:00:00Z', timeline: makeFanout('B-L3', 2) },
      ],
    };
    ingestFcpDoc(store, 'demo', bombDoc, { files: { 'U-LEAF': { content_id: fV1 } }, n: 2 });
    assert.throws(
      () => compareVersions(store, 'demo', sequenceAssetId('P-EMPTY'), sequenceAssetId('P-BOMB'), { reader: agentReader('lane-a') }),
      (e) => e.status === 413,
      'exponential compound nesting must fail with 413 item ceiling',
    );
  } finally {
    store.close();
  }
});

test('split-edit export c.audio touching post-export partial hold or missing rate is withheld as HELD', () => {
  const dir = tmpDir('compare-split-export-holds');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    createStory({ store, previews: null });
    createScenePlans({ store });

    const A = 'a6300000000000001';
    const B = 'a6300000000000002';
    const C = 'a6300000000000003';
    seedMediaAsset(store, 'demo', { id: A, filePath: path.join(dir, 'a.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: B, filePath: path.join(dir, 'b.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: C, filePath: path.join(dir, 'c.wav'), type: 'audio', duration: 20, rate: null });
    observeLoudness(store, 'demo', A, makeLoudnessSeries(20, -14));
    observeLoudness(store, 'demo', B, makeLoudnessSeries(20, -24));

    const bBase = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: 'S1', label: 'Base', rationale: 'base, for the light', ranges: [{ asset: B, in: 0, out: 2 }],
    }).id;

    // Export with J-cut (audio lead 25 frames = 1s before video [2..4] -> audio [1..4])
    // and L-cut (audio trail 25 frames = 1s after video [2..4] -> audio [2..5]).
    const expSplit = store.recordExport(agentActor('lane-a'), 'demo', {
      name: 'split-cut', file: 'split-cut.fcpxml', sha256: 'c'.repeat(64),
      info: {
        rate: '25', duration: '6s',
        clips: [
          { asset: B, in: '0', offset: '0s', duration: '2s', frames: 50 },
          { asset: A, in: '2', offset: '2s', duration: '2s', frames: 50, audio: { lead: 25, frames: 75 } },
          { asset: A, in: '2', offset: '4s', duration: '2s', frames: 50, audio: { lead: 0, frames: 75 } },
        ],
      },
    }).ref;

    // Post-export partial holds overlapping ONLY the J-cut lead [1, 1.5] and L-cut trail [4.5, 5.0] (video [2, 4] is NOT held!).
    store.ownerHold({ asset: A, hold: [[1.0, 1.5], [4.5, 5.0]], project: 'demo' });

    const diff = compareVersions(store, 'demo', bBase, expSplit, { reader: agentReader('lane-a') });
    assert.equal(diff.clips_added.length, 2);
    assert.deepEqual(diff.clips_added[0], HELD, 'J-cut audio lead overlapping post-export partial hold must be HELD');
    assert.deepEqual(diff.clips_added[1], HELD, 'L-cut audio trail overlapping post-export partial hold must be HELD');
    assert.ok(!JSON.stringify(diff.clips_added).includes(A), 'held split-export asset id must not leak');
    assert.ok(diff.loudness_delta_lu.boundaries.b.every((x) => x.withheld === HELD.withheld));

    // Malformed / missing-rate export with c.audio on a partially held asset must fail closed as HELD.
    store.ownerHold({ asset: C, hold: [[9, 10]], project: 'demo' });
    const expNoRate = store.recordExport(agentActor('lane-a'), 'demo', {
      name: 'no-rate-split', file: 'no-rate-split.fcpxml', sha256: 'd'.repeat(64),
      info: {
        rate: null, duration: '4s',
        clips: [
          { asset: B, in: '0', offset: '0s', duration: '2s', frames: 50 },
          { asset: C, in: '0', offset: '2s', duration: '2s', frames: 50, audio: { lead: 10, frames: 60 } },
        ],
      },
    }).ref;
    const diffNoRate = compareVersions(store, 'demo', bBase, expNoRate, { reader: agentReader('lane-a') });
    assert.equal(diffNoRate.clips_added.length, 1);
    assert.deepEqual(diffNoRate.clips_added[0], HELD, 'missing rate with c.audio on held asset must fail closed');
  } finally {
    store.close();
  }
});

test('decimal, s-suffixed, negative, reversed, and malformed fcp.placement URIs never fail open under holds', () => {
  const dir = tmpDir('compare-placement-uris');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    createStory({ store, previews: null });
    createScenePlans({ store });

    const A = 'a6400000000000001';
    const seqBase = 'a6400000000000010';
    const seqTest = 'a6400000000000011';
    seedMediaAsset(store, 'demo', { id: A, filePath: path.join(dir, 'a.mov'), duration: 20, rate: '25' });

    const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
    store.recordAsset(env, 'demo', { id: seqBase, path: 'fcp://LIB/P0', reference: true, type: 'sequence', probe: { type: 'sequence', rate: '25' } });
    store.recordAsset(env, 'demo', { id: seqTest, path: 'fcp://LIB/P1', reference: true, type: 'sequence', probe: { type: 'sequence', rate: '25' } });
    const run = store.startRun(env, 'demo', { params: { library: 'LIB-URIS', digest: 'd1', names: true } });
    store.observe(run, [
      { name: 'fcp.sequence', about: { asset: seqBase }, value: { project: 'P0', frame_duration: '1/25' } },
      { name: 'fcp.sequence', about: { asset: seqTest }, value: { project: 'P1', frame_duration: '1/25' } },
      // 5 placements with decimal, s-suffixed, negative, reversed, and unparseable URIs.
      { name: 'fcp.placement', about: { asset: seqTest, in: '0', out: '2' }, value: { item: 'p1', kind: 'clip', lane: 0, connected_to: null, sources: [`cut0://range/${A}/1.5-3.5`], files: [`cut0://range/${A}/1.5-3.5`] } },
      { name: 'fcp.placement', about: { asset: seqTest, in: '2', out: '4' }, value: { item: 'p2', kind: 'clip', lane: 0, connected_to: null, sources: [`cut0://range/${A}/1s-4s`], files: [`cut0://range/${A}/1s-4s`] } },
      { name: 'fcp.placement', about: { asset: seqTest, in: '4', out: '6' }, value: { item: 'p3', kind: 'clip', lane: 0, connected_to: null, sources: [`cut0://range/${A}/-1-2`], files: [`cut0://range/${A}/-1-2`] } },
      { name: 'fcp.placement', about: { asset: seqTest, in: '6', out: '8' }, value: { item: 'p4', kind: 'clip', lane: 0, connected_to: null, sources: [`cut0://range/${A}/5-2`], files: [`cut0://range/${A}/5-2`] } },
      { name: 'fcp.placement', about: { asset: seqTest, in: '8', out: '10' }, value: { item: 'p5', kind: 'clip', lane: 0, connected_to: null, sources: [`cut0://range/${A}/bad-range`], files: [`cut0://range/${A}/bad-range`] } },
    ]);

    // Hold overlapping [1.8, 2.2]: ALL 5 placements must be opaque HELD!
    store.ownerHold({ asset: A, hold: [[1.8, 2.2]], project: 'demo' });
    const diff = compareVersions(store, 'demo', seqBase, seqTest, { reader: agentReader('lane-a') });
    assert.equal(diff.clips_added.length, 5);
    for (let i = 0; i < 5; i++) {
      assert.deepEqual(diff.clips_added[i], HELD, `placement ${i + 1} must be HELD`);
    }
    assert.ok(!JSON.stringify(diff.clips_added).includes(A), 'held asset id must never leak');

    // Disjoint hold [[8, 9]]: valid disjoint decimal/s-suffixed/negative ranges are unheld, reversed & malformed fail closed!
    store.ownerRelease({ asset: A });
    store.ownerHold({ asset: A, hold: [[8, 9]], project: 'demo' });
    const diffDisjoint = compareVersions(store, 'demo', seqBase, seqTest, { reader: agentReader('lane-a') });
    assert.equal(diffDisjoint.clips_added[0].withheld, undefined, 'disjoint decimal range is unheld');
    assert.equal(diffDisjoint.clips_added[1].withheld, undefined, 'disjoint s-suffixed range is unheld');
    assert.equal(diffDisjoint.clips_added[2].withheld, undefined, 'disjoint negative range is unheld');
    assert.deepEqual(diffDisjoint.clips_added[3], HELD, 'reversed range on held asset must fail closed');
    assert.deepEqual(diffDisjoint.clips_added[4], HELD, 'malformed range URI on held asset must fail closed');
  } finally {
    store.close();
  }
});

test('retimed held song track marks hasExplicitSong and never falls back to another project song', () => {
  const dir = tmpDir('compare-retimed-song');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    createStory({ store, previews: null });
    createScenePlans({ store });

    const fV = 'a6500000000000001';
    const fSongHeld = 'a6500000000000002';
    const fSongOther = 'a6500000000000003';
    seedMediaAsset(store, 'demo', { id: fV, filePath: path.join(dir, 'v.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: fSongHeld, filePath: path.join(dir, 'song-held.wav'), type: 'audio', duration: 20, rate: null });
    seedMediaAsset(store, 'demo', { id: fSongOther, filePath: path.join(dir, 'song-other.wav'), type: 'audio', duration: 20, rate: null });
    observeBeats(store, 'demo', fSongHeld, { beats: [1, 2, 3, 4], downbeats: [2, 4] });
    observeBeats(store, 'demo', fSongOther, { beats: [1, 2, 3, 4], downbeats: [2, 4] });
    store.ownerHold({ asset: fSongHeld, hold: true, project: 'demo' });

    const doc = {
      library: { libraryID: 'LIB-RETIME' },
      assets: [
        { uid: 'U-V', startR: '0s', durationR: '20s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: 'v.mov' },
        { uid: 'U-SH', startR: '0s', durationR: '20s', uttype: 'public.wav', video: false, audio: true, ref: 'song-held.wav' },
      ],
      projects: [
        {
          id: 'P-RETIME', name: 'Retimed Song Seq', event: '01', durationR: at(100, F25), duration: 4, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-01T00:00:00Z',
          timeline: [
            {
              kind: 'clip', id: 'c1', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-V'],
              connected: [{ kind: 'clip', id: 's1', lane: -1, startR: at(0, F25), durationR: at(100, F25), sourceStartR: '0s', retimed: true, assetUIDs: ['U-SH'] }],
            },
            { kind: 'clip', id: 'c2', lane: 0, startR: at(50, F25), durationR: at(50, F25), sourceStartR: '2s', assetUIDs: ['U-V'] },
          ],
        },
      ],
    };
    ingestFcpDoc(store, 'demo', doc, { files: { 'U-V': { content_id: fV }, 'U-SH': { content_id: fSongHeld } } });

    const diff = compareVersions(store, 'demo', sequenceAssetId('P-RETIME'), sequenceAssetId('P-RETIME'), { reader: agentReader('lane-a') });
    assert.equal(diff.beat_alignment.available, false, 'retimed held song track must suppress fallback to another unheld project song');
  } finally {
    store.close();
  }
});

test('Class P picked branch and Class P pick never expand for agents without Class P access', () => {
  const dir = tmpDir('compare-classp-pick');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    createStory({ store, previews: null });
    createScenePlans({ store });

    const A = 'a6600000000000001';
    const B = 'a6600000000000002';
    const SONG = 'a6600000000000003';
    seedMediaAsset(store, 'demo', { id: A, filePath: path.join(dir, 'a.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: B, filePath: path.join(dir, 'b.mov'), duration: 20, rate: '25' });
    seedMediaAsset(store, 'demo', { id: SONG, filePath: path.join(dir, 's.wav'), type: 'audio', duration: 20, rate: null });
    observeBeats(store, 'demo', SONG, { beats: [2, 4, 6], downbeats: [4] });

    const sP = ownerOp(store, { op: 'scene', project: 'demo', action: 'add', name: 'Scene With Private Branch' });
    const scP = `sc${sP.id}`;
    const sD = ownerOp(store, { op: 'scene', project: 'demo', action: 'add', name: 'Scene With Private Pick' });
    const scD = `sc${sD.id}`;
    const sRef = ownerOp(store, { op: 'scene', project: 'demo', action: 'add', name: 'Baseline Scene' });
    const scRef = `sc${sRef.id}`;

    // Scene scP: Class P branch picked by a Class D pick!
    const bPriv = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: scP, label: 'Private Cut', rationale: 'private', class: 'P',
      song: { asset: SONG, song_in: 0, film_in: 0 },
      ranges: [{ asset: A, in: 0, out: 2 }, { asset: B, in: 0, out: 2 }],
    }).id;
    const bAlt1 = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: scP, label: 'Other Cut', rationale: 'other, for the light', ranges: [{ asset: B, in: 0, out: 1 }],
    }).id;
    ownerOp(store, { op: 'precedent', project: 'demo', kind: 'pick', branches: [bPriv, bAlt1], pick: bPriv, class: 'D', text: 'Pick private branch' });

    // Scene scD: Class D branch picked by a Class P pick!
    const bPub = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: scD, label: 'Public Cut', rationale: 'public', class: 'D',
      song: { asset: SONG, song_in: 0, film_in: 0 },
      ranges: [{ asset: A, in: 0, out: 2 }, { asset: B, in: 0, out: 2 }],
    }).id;
    const bAlt2 = store.addBranch(agentActor('lane-a'), 'demo', {
      scene: scD, label: 'Alt Cut', rationale: 'alt, for the light', ranges: [{ asset: B, in: 0, out: 1 }],
    }).id;
    ownerOp(store, { op: 'precedent', project: 'demo', kind: 'pick', branches: [bPub, bAlt2], pick: bPub, class: 'P', text: 'Private ruling' });

    // Owner sees both picked branches.
    const ownP = compareVersions(store, 'demo', scRef, scP, { reader: OWNER_READER });
    assert.equal(ownP.clips_added.length, 2);
    assert.equal(ownP.beat_alignment.available, true);
    const ownD = compareVersions(store, 'demo', scRef, scD, { reader: OWNER_READER });
    assert.equal(ownD.clips_added.length, 2);

    // Agent without Class P must NOT expand either the Class P branch or the Class P pick!
    const agP = compareVersions(store, 'demo', scRef, scP, { reader: agentReader('lane-b', { privateOk: false }) });
    assert.equal(agP.clips_added.length, 0, 'Class P picked branch clips must not expand for agent without Class P');
    assert.equal(agP.b.duration, '0');
    assert.ok(!JSON.stringify(agP).includes(A));

    const agD = compareVersions(store, 'demo', scRef, scD, { reader: agentReader('lane-b', { privateOk: false }) });
    assert.equal(agD.clips_added.length, 0, 'Class P pick precedent must not expand picked branch for agent without Class P');
    assert.equal(agD.b.duration, '0');
  } finally {
    store.close();
  }
});

test('scene-scoped token fails closed on unscoped/reminted exports, divided sequences, Class P branch sequences, and ended scenes', async () => {
  // 1. Export scope: fail closed for unscoped/lead exports and re-minted lanes; allow exports authored inside scope.
  const sc1Tok = (await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: bearer(lead),
    body: { lane: 'lane-scope-sc1', scopes: ['read', 'export'], project: 'p1', scene: sc1Id },
  })).json.token;

  // Unscoped lead export x1Id -> 403 for sc1-scoped token!
  const leadExp = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${b1Id}/${x1Id}`)}`, { headers: bearer(sc1Tok) });
  assert.equal(leadExp.status, 403, `unscoped lead export must be 403 for scene-scoped token: ${leadExp.text}`);

  // Export made by lane-scope-sc1 while scoped to sc1 -> 200!
  const xSc1 = (await tool(d, sc1Tok, 'export_fcpxml', { project: 'p1', name: 'exp-sc1', ranges: [{ asset: clipId, in: 0, out: 1 }] })).json.id;
  const ownSc1Exp = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${b1Id}/${xSc1}`)}`, { headers: bearer(sc1Tok) });
  assert.equal(ownSc1Exp.status, 200, ownSc1Exp.text);

  // Re-minted lane: lane-scope-remint exports while scoped to sc2, then is re-minted unscoped AND later to sc1!
  const remintSc2 = (await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: bearer(lead),
    body: { lane: 'lane-scope-remint', scopes: ['read', 'export'], project: 'p1', scene: sc2Id },
  })).json.token;
  const xFromSc2 = (await tool(d, remintSc2, 'export_fcpxml', { project: 'p1', name: 'exp-from-sc2', ranges: [{ asset: clipBId, in: 0, out: 1 }] })).json.id;

  // Revoke and re-mint lane-scope-remint without scene (unscoped) -> sc1Tok must STILL get 403 on xFromSc2!
  assert.equal((await request(`${d.api}/api/tokens/revoke`, { method: 'POST', headers: bearer(lead), body: { lane: 'lane-scope-remint' } })).status, 200);
  const remintUnscoped = await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: bearer(lead),
    body: { lane: 'lane-scope-remint', scopes: ['read'], project: 'p1' },
  });
  assert.equal(remintUnscoped.status, 201, remintUnscoped.text);
  const remintUnscopedCheck = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${b1Id}/${xFromSc2}`)}`, { headers: bearer(sc1Tok) });
  assert.equal(remintUnscopedCheck.status, 403, `re-minted unscoped lane export from sc2 must stay 403: ${remintUnscopedCheck.text}`);

  // Revoke and re-mint lane-scope-remint onto sc1 -> even as same lane name, xFromSc2 was authored under sc2 -> 403!
  assert.equal((await request(`${d.api}/api/tokens/revoke`, { method: 'POST', headers: bearer(lead), body: { lane: 'lane-scope-remint' } })).status, 200);
  const remintNowSc1Res = await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: bearer(lead),
    body: { lane: 'lane-scope-remint', scopes: ['read'], project: 'p1', scene: sc1Id },
  });
  assert.equal(remintNowSc1Res.status, 201, remintNowSc1Res.text);
  const remintNowSc1 = remintNowSc1Res.json.token;
  const remintSelfCheck = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${b1Id}/${xFromSc2}`)}`, { headers: bearer(remintNowSc1) });
  assert.equal(remintSelfCheck.status, 403, `re-minted lane must not read its own prior sc2 export after moving to sc1: ${remintSelfCheck.text}`);

  // 2. Shared divided FCP sequence vs exclusive FCP sequence vs Class P branch-only sequence.
  const fcpDoc = {
    library: { libraryID: 'LIB-SCOPE' },
    assets: [
      { uid: 'U-1', startR: '0s', durationR: '20s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true, ref: 'clip30.mp4' },
    ],
    projects: [
      {
        id: 'P-SHARED', name: 'Shared Film', event: '01', durationR: at(100, F25), duration: 4, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-01T00:00:00Z',
        timeline: [
          { kind: 'clip', id: 's1', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-1'] },
          { kind: 'clip', id: 's2', lane: 0, startR: at(50, F25), durationR: at(50, F25), sourceStartR: '2s', assetUIDs: ['U-1'] },
        ],
      },
      {
        id: 'P-SOLO', name: 'Solo Scene Seq', event: '01', durationR: at(50, F25), duration: 2, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-02T00:00:00Z',
        timeline: [
          { kind: 'clip', id: 'o1', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-1'] },
        ],
      },
      {
        id: 'P-PRIV-SEQ', name: 'Private Branch Seq', event: '01', durationR: at(50, F25), duration: 2, frameDuration: `${F25}s`, fps: 25, frameSize: [1920, 1080], modDate: '2026-01-03T00:00:00Z',
        timeline: [
          { kind: 'clip', id: 'p1', lane: 0, startR: at(0, F25), durationR: at(50, F25), sourceStartR: '0s', assetUIDs: ['U-1'] },
        ],
      },
    ],
  };
  ingestFcpDoc(d.store, 'p1', fcpDoc, { files: { 'U-1': { content_id: clipId } } });
  const seqShared = sequenceAssetId('P-SHARED');
  const seqSolo = sequenceAssetId('P-SOLO');
  const seqPriv = sequenceAssetId('P-PRIV-SEQ');

  // Create scenes on P-SHARED and P-SOLO via op: 'film', then split P-SHARED into two live scenes (scDivA, scDivB) + ended scDivOld!
  const filmRes = await ownerPost(d, 'film', { project: 'p1', sequences: [seqShared, seqSolo] });
  assert.equal(filmRes.status, 201, filmRes.text);
  const scDivOld = `sc${filmRes.json.id}`;
  const scSolo = `sc${filmRes.json.id}-2`;
  const splitRes = await ownerPost(d, 'scene', { project: 'p1', action: 'split', scene: scDivOld, at_s: 2, names: ['Part A', 'Part B'] });
  assert.equal(splitRes.status, 201, splitRes.text);
  const scDivA = `sc${splitRes.json.id}`;

  // Attach P-PRIV-SEQ only to a Class P branch on sc1.
  await tool(d, laneA, 'propose', {
    project: 'p1',
    branches: [{ scene: sc1Id, label: 'Private Seq Ref', rationale: 'private seq', class: 'P', sequence: seqPriv, ranges: [{ asset: seqPriv, in: 0, out: 2 }] }],
  });

  const tokDivARes = await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: bearer(lead),
    body: { lane: 'lane-scope-diva', scopes: ['read'], project: 'p1', scene: scDivA },
  });
  assert.equal(tokDivARes.status, 201, tokDivARes.text);
  const tokDivA = tokDivARes.json.token;
  const tokSoloRes = await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: bearer(lead),
    body: { lane: 'lane-scope-solo', scopes: ['read'], project: 'p1', scene: scSolo },
  });
  assert.equal(tokSoloRes.status, 201, tokSoloRes.text);
  const tokSolo = tokSoloRes.json.token;

  // Divided sequence seqShared is used by Part B outside tokDivA's scope -> 403!
  const sharedRes = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${seqShared}/${scDivA}`)}`, { headers: bearer(tokDivA) });
  assert.equal(sharedRes.status, 403, `shared divided sequence must be 403 for single-slice scene token: ${sharedRes.text}`);

  // Exclusive full sequence seqSolo owned wholly by scSolo -> 200!
  const soloRes = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${seqSolo}/${scSolo}`)}`, { headers: bearer(tokSolo) });
  assert.equal(soloRes.status, 200, soloRes.text);

  // Class P branch-only sequence seqPriv while share.private is off -> 403 for sc1Tok!
  const privSeqRes = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${seqPriv}/${b1Id}`)}`, { headers: bearer(sc1Tok) });
  assert.equal(privSeqRes.status, 403, `sequence referenced only by hidden Class P branch must be 403: ${privSeqRes.text}`);

  // 3. Ended scene outside scope (scDivOld was ended by split into Part A / Part B): sc1Tok gets 403, NOT 409 leaking ended.into!
  const endedRes = await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://compare/p1/${b1Id}/${scDivOld}`)}`, { headers: bearer(sc1Tok) });
  assert.equal(endedRes.status, 403, `ended scene outside scope must return 403, not 409: ${endedRes.text}`);
});
