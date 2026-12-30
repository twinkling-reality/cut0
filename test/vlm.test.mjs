import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openStore } from '../src/store.mjs';
import { createOwnerViews } from '../src/owner-views.mjs';
import { queryRangeFacts, parseFactsQuery } from '../src/range-facts.mjs';
import { queryFootage, parseFootageQuery, analyzersOfProject, parseAnalyzersQuery } from '../src/footage-analysis.mjs';
import http from 'node:http';
import {
  analyseAssetVlm,
  callAnthropicVision,
  selectUnheldTimestamps,
  parseVlmJson,
  VLM_MAX_PX,
  VLM_SYSTEM_CLIP,
} from '../src/vlm.mjs';
import { CLOUD_MODEL, STILLS_A_CLIP, STILLS_CALL_MAX_USD, STILLS_CAP_USD, createStillsSentViews, stillsSpentUsd } from '../src/stills-sent.mjs';
import { startTestDaemon, request, forged, boardGet } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';

function makeTempDir(prefix = 'cut0-vlm-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeTestVideo(filePath, durationS = 6, width = 1280, height = 720) {
  execFileSync('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc=duration=${durationS}:size=${width}x${height}:rate=24`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    filePath,
  ]);
}

function jpegDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  for (let i = 0; i < buf.length - 9; i++) {
    if (buf[i] === 0xff && (buf[i + 1] === 0xc0 || buf[i + 1] === 0xc2)) {
      const h = buf.readUInt16BE(i + 5);
      const w = buf.readUInt16BE(i + 7);
      return { w, h };
    }
  }
  return null;
}

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
const AGENT_READER = Object.freeze({ owner: false, seen: (_p, cls) => cls === 'D', speechSeen: () => false, shown: () => true });

test('parseVlmJson handles fenced JSON, thinking blocks, and truncated segment arrays', () => {
  const parsed = parseVlmJson('<think>considering framing</think>\n```json\n{"shot_description":"Coastal cliffs","ocr_signs":["TRAIL"]}\n```');
  assert.equal(parsed.shot_description, 'Coastal cliffs');
  assert.deepEqual(parsed.ocr_signs, ['TRAIL']);
  const rec = parseVlmJson('{"segments":[{"from_s":0,"to_s":4,"shot_description":"First shot"},{"from_s":4,"to_s":8,"shot_desc');
  assert.equal(rec.segments.length, 1);
  assert.equal(rec.segments[0].shot_description, 'First shot');
});

test('selectUnheldTimestamps strictly excludes whole and partial holds', () => {
  assert.deepEqual(selectUnheldTimestamps({ durationS: 10, hold: true }), []);
  const ts = selectUnheldTimestamps({ durationS: 10, hold: [[0, 4.5]], minFrames: 4, maxFrames: 6 });
  assert.ok(ts.length >= 1, 'should select timestamps in the unheld tail');
  for (const t of ts) {
    assert.ok(t >= 5.0, `timestamp ${t} must stay outside held range [0, 4.5] + 0.5s buffer`);
  }
});

test('vlm.cloud gate, hold filtering, downscaling, budget cap, resumability, search, board, and Cloud vs Local diff', async () => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'cut0.db');
  const vidOpen = path.join(dir, 'open-clip.mp4');
  const vidHeld = path.join(dir, 'held-clip.mp4');
  const vidPartial = path.join(dir, 'partial-clip.mp4');
  makeTestVideo(vidOpen, 6, 1280, 720);
  makeTestVideo(vidHeld, 4, 1280, 720);
  makeTestVideo(vidPartial, 8, 1280, 720);

  const store = openStore(dbPath);
  try {
    const actor = { actor: 'lead', type: 'agent' };
    const ext = { actor: 'cut0.probe', type: 'extractor', tool: 'ffprobe', version: 'test' };
    store.createProject(actor, { id: 'film', title: 'Test Film' });
    store.createProject(actor, { id: 'other', title: 'Other Project' });

    const aOpen = 'a0000000000000001';
    const aHeld = 'a0000000000000002';
    const aPart = 'a0000000000000003';
    store.recordAsset(ext, 'film', { id: aOpen, path: vidOpen, type: 'video', probe: { duration: 6, width: 1280, height: 720, rate: '24/1' } });
    store.recordAsset(ext, 'film', { id: aHeld, path: vidHeld, type: 'video', probe: { duration: 4, width: 1280, height: 720, rate: '24/1' } });
    store.recordAsset(ext, 'film', { id: aPart, path: vidPartial, type: 'video', probe: { duration: 8, width: 1280, height: 720, rate: '24/1' } });

    // Owner places whole hold on aHeld and partial hold [0, 3.5] on aPart.
    const holdBeg = store.ownerBegin([
      { op: 'hold', asset: aHeld, hold: true },
      { op: 'hold', asset: aPart, hold: [[0, 3.5]] },
    ]);
    store.ownerFinish(holdBeg);

    // 1. Cloud VLM MUST be refused (403) while vlm.cloud is off.
    let cloudCalls = 0;
    await assert.rejects(
      () => analyseAssetVlm({
        store, project: 'film', assetId: aOpen, file: vidOpen, backend: 'cloud', workDir: dir,
        callCloud: async () => { cloudCalls++; throw new Error('must not be called'); },
      }),
      (err) => err.status === 403 && /vlm\.cloud/i.test(JSON.stringify(err.problems ?? err.message)),
    );
    assert.equal(cloudCalls, 0);
    const sent = createStillsSentViews({ store });
    // (Which model, who pays and what a start would do are in stills-start.test.mjs.)
    const said = (project) => { const { model, models, ...went } = sent.route('/api/board/stills-sent', new URLSearchParams(project ? { project } : {})); return went; };
    const NONE = { stills: 0, clips: 0, cost_usd: 0, unknown_costs: 0, last: null, max_px: VLM_MAX_PX, cap_usd: STILLS_CAP_USD, stills_max: STILLS_A_CLIP };
    assert.deepEqual(said('film'), { project: 'film', on: false, ...NONE }, 'off, and nothing went');
    assert.equal(sent.route('/api/board/story', new URLSearchParams()), undefined);
    for (const bad of [null, 'Not A Film', 'no-such-film']) assert.throws(() => said(bad), (e) => e.status === 400 || e.status === 404 || e.status === 422);

    // Enable vlm.cloud on project `film` ONLY via normal owner begin/finish.
    const setBeg = store.ownerBegin([{ op: 'setting', project: 'film', name: 'vlm.cloud', value: true }]);
    store.ownerFinish(setBeg);
    assert.equal(store.settingOf('film', 'vlm.cloud'), true);
    assert.equal(store.settingOf('other', 'vlm.cloud'), undefined);

    // 2. Whole-held asset MUST skip BEFORE decoding or calling cloud API.
    const heldRes = await analyseAssetVlm({
      store, project: 'film', assetId: aHeld, file: vidHeld, backend: 'cloud', workDir: dir,
      callCloud: async () => { cloudCalls++; throw new Error('must not send held asset'); },
    });
    assert.equal(heldRes.status, 'skipped');
    assert.equal(heldRes.reason, 'held');
    assert.equal(cloudCalls, 0);

    // 3. Partial-held asset MUST only extract frames outside [0, 3.5] + 0.5s buffer, and drop held segments.
    let seenPartialTs = [];
    const partRes = await analyseAssetVlm({
      store, project: 'film', assetId: aPart, file: vidPartial, backend: 'cloud', workDir: dir,
      callCloud: async ({ frames }) => {
        cloudCalls++;
        seenPartialTs = frames.map((f) => f.t);
        for (const fr of frames) {
          const dim = jpegDimensions(fr.path);
          assert.ok(dim && dim.w <= VLM_MAX_PX && dim.h <= VLM_MAX_PX, `frame must be <= ${VLM_MAX_PX}px`);
        }
        return {
          model: 'claude-sonnet-4-6',
          cost_usd: 0.012,
          input_tokens: 1800,
          output_tokens: 200,
          served_by_anthropic: true,
          text: JSON.stringify({
            segments: [
              { from_s: 0.5, to_s: 2.5, shot_description: 'SHOULD BE DROPPED HELD', action: 'held', framing: 'wide', camera_motion: 'locked', place_setting: 'indoor', ocr_signs: [], lighting: 'soft', expression: 'none', wardrobe: 'none', quality_notes: 'clean' },
              { from_s: 4.5, to_s: 7.5, shot_description: 'Sunlight across turquoise lake and wooden dock', action: 'gentle ripples on water', framing: 'wide', camera_motion: 'pan', place_setting: 'lakeside dock', ocr_signs: ['JETTY 3'], lighting: 'golden hour sunlight', expression: 'none', wardrobe: 'none', quality_notes: 'crisp focus' },
            ],
          }),
        };
      },
    });
    assert.equal(partRes.status, 'done');
    assert.equal(partRes.segments, 1, 'held segment must be dropped before storage');
    assert.ok(seenPartialTs.length >= 1 && seenPartialTs.every((t) => t >= 4.0), `partial hold frames ${seenPartialTs} must all be >= 4.0s`);

    // 4. Pass 1 (Cloud) on open clip: verify downscaling, cost recording, and resumability.
    const cloudOpen = await analyseAssetVlm({
      store, project: 'film', assetId: aOpen, file: vidOpen, backend: 'cloud', workDir: dir,
      callCloud: async ({ frames }) => {
        cloudCalls++;
        assert.ok(frames.length >= 3 && frames.length <= 6);
        for (const fr of frames) {
          const dim = jpegDimensions(fr.path);
          assert.ok(dim && dim.w <= VLM_MAX_PX && dim.h <= VLM_MAX_PX);
        }
        return {
          model: 'claude-sonnet-4-6',
          cost_usd: 0.018,
          input_tokens: 2400,
          output_tokens: 260,
          served_by_anthropic: true,
          text: JSON.stringify({
            segments: [
              {
                from_s: 0, to_s: 6,
                shot_description: 'Hiker in red rain jacket laughing along a misty ridge trail',
                action: 'walking briskly along mountain ridge',
                framing: 'medium_wide',
                camera_motion: 'handheld',
                place_setting: 'alpine mountain ridge trail',
                ocr_signs: ['SUMMIT 2KM'],
                lighting: 'overcast diffused daylight',
                expression: 'smiling and laughing',
                wardrobe: 'red rain jacket and grey backpack',
                quality_notes: 'sharp subject, slight handheld sway',
              },
            ],
          }),
        };
      },
    });
    assert.equal(cloudOpen.status, 'done');
    assert.equal(stillsSpentUsd(store, 'film'), 0.03);

    // What went, for the owner's Settings: the stills of both answered calls, and of one that failed with
    // the most it could have cost (stills-out.test.mjs); this film's alone.
    const went = said('film');
    assert.deepEqual(went, { project: 'film', on: true, ...NONE, stills: partRes.keyframes + cloudOpen.keyframes, clips: 2, cost_usd: 0.03, last: went.last });
    assert.ok(Math.abs(Date.parse(went.last) - Date.now()) < 120000);
    await assert.rejects(() => analyseAssetVlm({ store, project: 'film', assetId: aOpen, file: vidOpen, backend: 'cloud', force: true, workDir: dir, callCloud: async () => { throw new Error('made up'); } }), /made up/);
    const all = said('film');
    assert.deepEqual([all, said('other').stills], [{ ...went, stills: went.stills + cloudOpen.keyframes, cost_usd: 0.03 + STILLS_CALL_MAX_USD, unknown_costs: 1, last: all.last }, 0]);

    // Resumable skip: running again without force does NOT call cloud again.
    const callsBeforeSkip = cloudCalls;
    const skippedRes = await analyseAssetVlm({
      store, project: 'film', assetId: aOpen, file: vidOpen, backend: 'cloud', workDir: dir,
      callCloud: async () => { cloudCalls++; throw new Error('should have resumed/skipped'); },
    });
    assert.equal(skippedRes.status, 'skipped');
    assert.equal(skippedRes.reason, 'already_done');
    assert.equal(cloudCalls, callsBeforeSkip);

    // 5. Hard spend cap stops BEFORE making any cloud call.
    const capRes = await analyseAssetVlm({
      store, project: 'film', assetId: aOpen, file: vidOpen, backend: 'cloud', force: true, capUsd: 0.52, workDir: dir,
      callCloud: async () => { cloudCalls++; throw new Error('should have stopped at budget cap'); },
    });
    assert.equal(capRes.status, 'budget_stopped');
    assert.equal(cloudCalls, callsBeforeSkip);

    // 6. Pass 2 (Local Qwen3-VL-8B) runs non-destructively alongside Pass 1 on the exact same clip!
    let localCalls = 0;
    const localOpen = await analyseAssetVlm({
      store, project: 'film', assetId: aOpen, file: vidOpen, backend: 'local', workDir: dir,
      callLocal: async ({ frames }) => {
        localCalls++;
        assert.ok(frames.length >= 3);
        return {
          model: 'Qwen3-VL-8B-Instruct-Q4_K_M',
          cost_usd: 0,
          input_tokens: 1500,
          output_tokens: 180,
          text: JSON.stringify({
            segments: [
              {
                from_s: 0, to_s: 6,
                shot_description: 'Person in bright crimson jacket hiking up foggy mountain path',
                action: 'hiking uphill',
                framing: 'medium_wide',
                camera_motion: 'handheld',
                place_setting: 'mountain ridge',
                ocr_signs: ['SUMMIT 2KM'],
                lighting: 'cloudy daylight',
                expression: 'smiling',
                wardrobe: 'crimson waterproof shell',
                quality_notes: 'clear image, minor shake',
              },
            ],
          }),
        };
      },
    });
    assert.equal(localOpen.status, 'done');
    assert.equal(localCalls, 1);
    assert.deepEqual(said('film'), all, 'a pass on this Mac sends nothing');

    // 7. Searchable via cut0://footage/film (both cloud & local preserved & queryable!)
    const fCloud = queryFootage(store, 'film', parseFootageQuery(new URLSearchParams('vlm_q=red+jacket+SUMMIT&framing=medium_wide&camera_motion=handheld')), AGENT_READER);
    assert.equal(fCloud.count, 1);
    assert.equal(fCloud.matches[0].asset, aOpen);
    assert.equal(fCloud.matches[0].measurements.vlm.backend, 'cloud');
    assert.deepEqual(fCloud.matches[0].measurements.vlm.ocr_signs, ['SUMMIT 2KM']);

    const fLocal = queryFootage(store, 'film', parseFootageQuery(new URLSearchParams('vlm_q=crimson+shell&vlm_backend=local')), AGENT_READER);
    assert.equal(fLocal.count, 1);
    assert.equal(fLocal.matches[0].asset, aOpen);
    assert.equal(fLocal.matches[0].measurements.vlm.backend, 'local');

    // Searchable via cut0://facts/film
    const factsRes = queryRangeFacts(store, 'film', parseFactsQuery(new URLSearchParams('kind=vlm_shot&q=JETTY')), AGENT_READER);
    assert.equal(factsRes.count, 1);
    assert.equal(factsRes.facts[0].asset, aPart);
    assert.equal(factsRes.facts[0].from_s, 4.5);

    // Held clip MUST NOT leak in agent footage/facts queries!
    const allVlmFacts = queryRangeFacts(store, 'film', parseFactsQuery(new URLSearchParams('kind=vlm_shot')), AGENT_READER);
    assert.ok(allVlmFacts.facts.every((f) => f.asset !== aHeld));
    assert.ok(allVlmFacts.facts.every((f) => !/DROPPED HELD/.test(JSON.stringify(f))));

    // 8. Board views (/api/board/media & /api/board/asset/<id>/record) expose vlm cleanly.
    const views = createOwnerViews({ store });
    const media = views.route('/api/board/media', new URLSearchParams('project=film'));
    const openRow = media.assets.find((x) => x.id === aOpen);
    assert.ok(openRow?.vlm, 'media row exposes vlm summary');
    assert.deepEqual([...openRow.vlm.backends].sort(), ['cloud', 'local']);
    assert.equal(openRow.vlm.primary_backend, 'cloud');
    assert.ok(openRow.vlm.shot_description.includes('red rain jacket'));
    assert.equal(openRow.vlm.segments.length, 2, 'both cloud and local segments preserved');

    const rec = views.route(`/api/board/asset/${aOpen}/record`, new URLSearchParams('project=film'));
    assert.ok(rec.analysis?.vlm, 'asset record exposes analysis.vlm');
    assert.deepEqual([...rec.analysis.vlm.backends].sort(), ['cloud', 'local']);
    assert.ok(rec.analysis.analyzers.vlm?.backends?.cloud);
    assert.ok(rec.analysis.analyzers.vlm?.backends?.local);

    // 9. Side-by-side Cloud vs Local comparison in cut0://analyzers/film!
    const anSummary = analyzersOfProject(store, 'film', parseAnalyzersQuery(new URLSearchParams('layer=vlm')), OWNER_READER);
    assert.ok(anSummary.vlm_comparison, 'analyzers view exposes vlm_comparison stats');
    assert.equal(anSummary.vlm_comparison.cloud_runs, 2);
    assert.equal(anSummary.vlm_comparison.local_runs, 1);
    assert.equal(anSummary.vlm_comparison.both_clips, 1);
    assert.equal(anSummary.vlm_comparison.framing_agreement_pct, 100);
    assert.equal(anSummary.vlm_comparison.camera_motion_agreement_pct, 100);
    assert.equal(anSummary.vlm_comparison.cloud_cost_usd, 0.03);

    const anDiff = analyzersOfProject(store, 'film', parseAnalyzersQuery(new URLSearchParams(`layer=vlm&asset=${aOpen}`)), OWNER_READER);
    assert.ok(anDiff.comparison, 'asset-level layer=vlm auto-diffs Cloud vs Local runs');
    assert.equal(anDiff.comparison.diff.changed_count, 1);
    assert.equal(anDiff.comparison.diff.changed[0].before.backend, 'cloud');
    assert.equal(anDiff.comparison.diff.changed[0].after.backend, 'local');

    // 10. Event log hash chain & view rebuild integrity.
    assert.equal(store.verifyChain().ok, true);
    assert.deepEqual(store.rebuildViews().changed, []);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the stills that went are read by the owner alone', async () => {
  const dir = makeTempDir();
  const d = await startTestDaemon('stills-sent', { claudeProjects: path.join(dir, 'no-chats') });
  try {
    d.store.createProject(DAEMON, { id: 'ferry', title: 'A made-up ferry film' });
    const r = await boardGet(d, '/api/board/stills-sent?project=ferry');
    const { model, models, route, pays, going, plan, last_start: lastStart, ...went } = r.json;
    assert.deepEqual([r.status, went], [200, { project: 'ferry', on: false, stills: 0, clips: 0, cost_usd: 0, unknown_costs: 0, last: null, max_px: VLM_MAX_PX, cap_usd: STILLS_CAP_USD, stills_max: STILLS_A_CLIP }]);
    assert.deepEqual([model, models.some((m) => m.id === model), going, plan.only_new.clips, plan.all.clips, lastStart], [CLOUD_MODEL, true, null, 0, 0, null]);
    assert.ok('by' in pays && (route === null || route === 'claude'), 'a test has no key of its own');
    assert.equal((await request(`${d.api}/api/board/stills-sent?project=ferry`, { headers: forged(d) })).status, 401, 'no session');
    assert.deepEqual([(await boardGet(d, '/api/board/stills-sent')).status, (await boardGet(d, '/api/board/stills-sent?project=no-such')).status].map((x) => x >= 400 && x < 500), [true, true]);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cloud VLM uses ephemeral prompt caching, respects vlm.cloud_model pricing, and falls back locally when requested', async () => {
  const dir = makeTempDir('cut0-vlm-cache-');
  const dbPath = path.join(dir, 'cut0.db');
  const vid = path.join(dir, 'clip.mp4');
  makeTestVideo(vid, 4, 640, 360);
  const store = openStore(dbPath);
  const received = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      received.push(body);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: body.model,
        content: [{ type: 'text', text: JSON.stringify({ segments: [{ from_s: 0, to_s: 4, shot_description: 'Test bars', action: 'static', framing: 'wide', camera_motion: 'locked' }] }) }],
        usage: { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 800 },
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const apiUrl = `http://127.0.0.1:${server.address().port}/v1/messages`;
  try {
    const actor = { actor: 'lead', type: 'agent' };
    const ext = { actor: 'cut0.probe', type: 'extractor', tool: 'ffprobe', version: 'test' };
    store.createProject(actor, { id: 'film', title: 'Cache Film' });
    const aid = 'a0000000000000099';
    store.recordAsset(ext, 'film', { id: aid, path: vid, type: 'video', probe: { duration: 4, width: 640, height: 360, rate: '24/1' } });

    // Local-first fallback when vlm.cloud is off and fallbackToLocal is true.
    let localRan = 0;
    const fb = await analyseAssetVlm({
      store, project: 'film', assetId: aid, file: vid, backend: 'cloud', fallbackToLocal: true, workDir: dir,
      callLocal: async () => { localRan += 1; return { model: 'Qwen3-VL-8B-Instruct-Q4_K_M', cost_usd: 0, text: JSON.stringify({ segments: [{ from_s: 0, to_s: 4, shot_description: 'Local fallback' }] }) }; },
    });
    assert.equal(fb.status, 'done');
    assert.equal(fb.backend, 'local');
    assert.equal(localRan, 1);

    // Enable cloud VLM and select cheaper Haiku model via owner settings.
    const beg = store.ownerBegin([
      { op: 'setting', project: 'film', name: 'vlm.cloud', value: true },
      { op: 'setting', project: 'film', name: 'vlm.cloud_model', value: 'claude-haiku-4-5' },
    ]);
    store.ownerFinish(beg);

    const out = await analyseAssetVlm({
      store, project: 'film', assetId: aid, file: vid, backend: 'cloud', force: true, workDir: dir,
      callCloud: (o) => callAnthropicVision({ ...o, apiKey: 'sk-ant-test-key-12345', apiUrl }),
    });
    assert.equal(out.status, 'done');
    assert.equal(out.model, 'claude-haiku-4-5');
    assert.equal(out.cache_read_input_tokens, 800);
    assert.equal(received.length, 1);
    assert.equal(received[0].model, 'claude-haiku-4-5');
    assert.deepEqual(received[0].system, [{ type: 'text', text: VLM_SYSTEM_CLIP, cache_control: { type: 'ephemeral' } }]);
    assert.equal(out.cost_usd, 0.00158, '1,000 in at $1, 100 out at $5 and 800 from the cache at $0.10 for a million');
  } finally {
    server.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
