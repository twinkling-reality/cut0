// Several clips read in at once: multi-slot resource pools (encode, decode, cpu, gpu, cloud, light),
// persistent cut0-extract --batch Swift workers with fallback, auto-managed llama-server fallback,
// and live non-chain progress streaming for multi-clip layer runs and vlm-batch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { openStore, DAEMON, RESOURCES, JOB_PLAN, extractorActor } from '../src/store.mjs';
import { createExtractor, SWIFT_SOURCE } from '../src/extract.mjs';
import { withQos } from '../src/media.mjs';
import { createIngest } from '../src/ingest.mjs';
import { startLocalVlmServer, parseVlmJson } from '../src/vlm.mjs';
import { tmpDir, makeMedia, BIN_DIR } from './helpers.mjs';

test('RESOURCES splits gpu and cloud out of cpu and planOf routes cloud VLM to cloud pool', () => {
  for (const r of ['encode', 'decode', 'cpu', 'gpu', 'cloud', 'light']) {
    assert.ok(RESOURCES.includes(r), `RESOURCES should include ${r}`);
  }
  assert.equal(JOB_PLAN['faces-reid'][0], 'gpu');
  assert.equal(JOB_PLAN['visual-embed'][0], 'gpu');
  assert.equal(JOB_PLAN.vlm[0], 'gpu');

  const dir = tmpDir('pool-plan');
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    const localVlm = store.enqueueJob({ project: 'demo', ref: 'a0000000000000001', kind: 'vlm', data: { backend: 'local' } });
    const cloudVlm = store.enqueueJob({ project: 'demo', ref: 'a0000000000000002', kind: 'vlm', data: { backend: 'cloud' } });
    const cloudBatch = store.enqueueJob({ project: 'demo', ref: 'vb1', kind: 'vlm-batch', data: { backend: 'cloud' } });
    assert.equal(localVlm.resource, 'gpu');
    assert.equal(cloudVlm.resource, 'cloud');
    assert.equal(cloudBatch.resource, 'cloud');
  } finally {
    store.close();
  }
});

test('multi-slot pools execute multiple jobs concurrently within a pool and emit live layer progress', async () => {
  const dir = tmpDir('multi-slot-pools');
  const store = openStore(path.join(dir, 'cut0.db'), { key: crypto.randomBytes(32) });
  const mediaDir = path.join(dir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  const assetIds = [];
  for (let i = 0; i < 6; i++) {
    const file = path.join(mediaDir, `c${i}.wav`);
    fs.writeFileSync(file, Buffer.alloc(64));
    const id = `a000000000000000${i}`;
    assetIds.push(id);
    if (i === 0) store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', {
      id, path: file, type: 'audio', probe: { type: 'audio', duration: 5, sound: { codec: 'pcm_s16le', rate: 48000, stream: 0 } },
    });
  }

  let activeLoud = 0;
  let maxActiveLoud = 0;
  const progressSnaps = [];
  store.watchProgress((p) => progressSnaps.push(p));

  const stubExtractor = {
    async info() { return { ffmpeg: 'test', extract: 'cut0-extract 6', os: 'macOS', speech_available: false }; },
    async loudness() {
      activeLoud++;
      maxActiveLoud = Math.max(maxActiveLoud, activeLoud);
      await new Promise((r) => setTimeout(r, 80));
      activeLoud--;
      return { integrated: -23, lra: 1, true_peak: -1, integrated_blocks: -23, momentary: { t0: 0.4, step: 0.05, values: [-23] } };
    },
    async dropWav() {},
  };

  const ingest = createIngest({
    store,
    extractor: stubExtractor,
    dataDir: dir,
    pollMs: 15,
    loadLimit: Infinity,
    pressure: async () => 1,
    pools: { encode: 1, decode: 2, cpu: 3, gpu: 1, cloud: 4, light: 2 },
  });
  ingest.start();
  try {
    const queued = ingest.reanalyseLayer('demo', 'loudness');
    assert.equal(queued.queued, 6);
    assert.ok(queued.progress_key, 'multi-clip layer run creates a live progress tracker');
    await ingest.idle();
    assert.ok(maxActiveLoud >= 2 && maxActiveLoud <= 3, `expected 2-3 concurrent cpu jobs, got ${maxActiveLoud}`);
    const finalProg = store.getProgress('job', queued.progress_key);
    assert.equal(finalProg.done, 6);
    assert.equal(finalProg.total, 6);
    assert.equal(finalProg.failed, 0);
    assert.equal(finalProg.active, 0);
    assert.ok(progressSnaps.some((p) => p.key === queued.progress_key && p.active >= 2));
    assert.equal(store.verifyChain().ok, true);
  } finally {
    await ingest.stop();
    store.close();
  }
});

test('persistent cut0-extract --batch workers reuse warm processes, recover from errors, and support single-shot fallback', async () => {
  const dir = tmpDir('swift-batch');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'still.jpg', 'tone.wav']);
  const extractor = createExtractor({
    binDir: BIN_DIR,
    workDir: path.join(dir, 'work'),
    batchWorkers: 2,
    workerIdleMs: 5000,
  });
  try {
    await extractor.info();
    // Run multiple calls in parallel across the persistent Swift worker pool.
    const [v1, v2, s1] = await Promise.all([
      extractor.vision(media['clip30.mp4'], { every: 1, size: 512, tolerance: 0.5 }),
      extractor.vision(media['still.jpg'], { every: 1, size: 512, tolerance: 0 }),
      extractor.sound(media['tone.wav']),
    ]);
    assert.ok(v1.frames.length >= 2);
    assert.equal(v2.frames.length, 1);
    assert.ok(s1.windows.length >= 1);

    // Command error on bad input rejects cleanly without crashing or killing the persistent worker.
    await assert.rejects(() => extractor.meta(media['clip30.mp4']), /meta reads stills/);

    // Subsequent call on the same warm worker still succeeds.
    const v3 = await extractor.vision(media['still.jpg'], { every: 1, size: 512, tolerance: 0 });
    assert.equal(v3.frames.length, 1);

    const stats = extractor.workerStats();
    assert.equal(stats.batch_supported, true);
    assert.ok(stats.batch_calls >= 5, JSON.stringify(stats));
    assert.equal(stats.fallback_calls, 0, JSON.stringify(stats));
    assert.ok(stats.swift_workers >= 1 && stats.swift_workers <= 2, JSON.stringify(stats));
  } finally {
    extractor.closeWorkers();
  }

  // Clean fallback when persistent batchWorkers is disabled (0).
  const singleShot = createExtractor({
    binDir: BIN_DIR,
    workDir: path.join(dir, 'work2'),
    batchWorkers: 0,
  });
  try {
    const v = await singleShot.vision(media['still.jpg'], { every: 1, size: 512, tolerance: 0 });
    assert.equal(v.frames.length, 1);
    assert.equal(singleShot.workerStats().fallback_calls, 1);
    assert.equal(singleShot.workerStats().swift_workers, 0);
  } finally {
    singleShot.closeWorkers();
  }
});

test('auto-managed llama-server falls back cleanly when binary/models unavailable and parseVlmJson recovers malformed output', async () => {
  const dir = tmpDir('vlm-server-fallback');
  // Missing models dir -> returns null cleanly (fallback to llama-mtmd-cli).
  const missing = await startLocalVlmServer({ modelsDir: dir, bin: 'nonexistent-llama-server-bin' });
  assert.equal(missing, null);

  // Present stub model files + unavailable binary -> returns null cleanly without throwing.
  fs.writeFileSync(path.join(dir, 'Qwen3-VL-8B-Instruct-Q4_K_M.gguf'), 'stub');
  fs.writeFileSync(path.join(dir, 'mmproj-F16.gguf'), 'stub');
  const badBin = await startLocalVlmServer({ modelsDir: dir, bin: 'nonexistent-llama-server-bin', startupTimeoutMs: 1000 });
  assert.equal(badBin, null);

  // parseVlmJson handles unclosed <think>, trailing commas, and truncated single-segment JSON.
  const trailing = parseVlmJson('<think>considering shot\n{"segments":[{"from_s":0,"to_s":3,"shot_description":"Harbor at dusk","action":"boat glides","framing":"wide","camera_motion":"locked","place_setting":"harbor","ocr_signs":[],"lighting":"dusk","expression":"none","wardrobe":"none","quality_notes":"sharp",},]}');
  assert.equal(trailing.segments.length, 1);
  assert.equal(trailing.segments[0].shot_description, 'Harbor at dusk');

  const truncatedSingle = parseVlmJson('{"segments":[{"from_s":0,"to_s":4,"shot_description":"Waves crash on basalt rocks","action":"waves crashing","framing":"wide","camera_motion":"handheld","place_setting":"coastline","ocr_signs":[');
  assert.equal(truncatedSingle.segments.length, 1);
  assert.equal(truncatedSingle.segments[0].shot_description, 'Waves crash on basalt rocks');
});

test('what someone waits for is not worked on by a tool that runs behind everything else, nor the other way round', async (t) => {
  const dir = tmpDir('worker-levels'); const binDir = path.join(dir, 'bin'); fs.mkdirSync(binDir, { recursive: true });
  // A made-up tool that says how it was started: at nice 10, as what is read of footage, or as the owner's own work.
  const tag = crypto.createHash('sha256').update(fs.readFileSync(SWIFT_SOURCE)).digest('hex').slice(0, 12);
  const says = String.raw`#!/bin/zsh
nice=$(ps -o nice= -p $$)
print '{"ready":true}'
while read -r line; do
  [[ $line =~ '"id":([0-9]+)' ]] && printf '{"_id":%d,"done":true,"nice":%d,"pid":%d}\n' $match[1] $nice $$
done
`;
  fs.writeFileSync(path.join(binDir, `cut0-extract-${tag}`), says, { mode: 0o755 });
  const file = path.join(dir, 'a.mov'); fs.writeFileSync(file, 'made up');
  const ex = createExtractor({ binDir, workDir: path.join(dir, 'work'), cacheDir: null, batchWorkers: 1 }); t.after(() => ex.closeWorkers());
  const at = (level) => withQos(level, () => ex.meta(file));
  const behind = await at('background'); const waited = await at('owner'); const again = await at('owner');
  assert.equal(behind.nice - waited.nice, 10, JSON.stringify([behind, waited]));
  assert.equal(again.pid, waited.pid, 'the same tool goes on for work of the same kind');
  assert.equal(ex.workerStats().swift_workers, 1, 'and there are no more of them than may be');
  // One that waits for its turn is not handed to another's tool at the end of that one's work either.
  const both = await Promise.all([at('background'), at('owner'), at('background')]);
  assert.deepEqual(both.map((x) => x.nice), [behind.nice, waited.nice, behind.nice]);
});
