// Ingest barrel: composes the multi-worker resource pool scheduler, per-layer handlers, and
// startup backfill/retry helpers while preserving all existing exports.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RESOURCES } from './store.mjs';
import { createFrameLookup } from './frame-lookup.mjs';
import {
  HEARD_KINDS, createIngestContext,
  mediaType, listMedia, isLivePhotoClip, heardShares, speechSpans, topLabels, moments,
  probeOf, resolveAsset, holdTag,
} from './ingest/common.mjs';
import { memoryPressure, createScheduler } from './ingest/scheduler.mjs';
import { HANDLED, createBackfills } from './ingest/backfill.mjs';
import { createMediaHandlers } from './ingest/handlers/media.mjs';
import { createAudioHandlers } from './ingest/handlers/audio.mjs';
import { createVisionHandlers } from './ingest/handlers/vision.mjs';
import { createFaceHandlers } from './ingest/handlers/faces.mjs';
import { createVlmHandlers } from './ingest/handlers/vlm.mjs';
import { createEmbedHandlers } from './ingest/handlers/embed.mjs';
import { createFcpHandlers } from './ingest/handlers/fcp.mjs';

export {
  HANDLED, mediaType, listMedia, memoryPressure, probeOf, resolveAsset,
  isLivePhotoClip, heardShares, speechSpans, topLabels, moments, holdTag,
};

export function createIngest({
  store, extractor, dataDir, keyDir = null, log = () => {}, loadLimit = Math.min(20, os.availableParallelism()), pollMs = 5000,
  remuxHevc = false, pressure = memoryPressure, resources = RESOURCES, pools = null, fcpWait, reads = null,
} = {}) {
  const dirs = {
    proxies: path.join(dataDir, 'proxies'), posters: path.join(dataDir, 'posters'), work: path.join(dataDir, 'work'),
  };
  const check = reads ? { pathOf: reads.pathOf, roots: () => [...Object.values(dirs), path.join(dataDir, 'store'), ...reads.roots()] } : null;
  const ctx = createIngestContext({ store, extractor, dataDir, keyDir, dirs, log, remuxHevc, fcpWait, reads });
  const frames = createFrameLookup({ store, extractor, dataDir, sourceOf: ctx.sourceOf, log, check });
  const changedWhileMeasured = new Set();

  let scheduler = null;
  const wakeAll = () => scheduler?.wakeAll();

  const mediaH = createMediaHandlers(ctx);
  const audioH = createAudioHandlers(ctx);
  const visionH = createVisionHandlers(ctx, frames);
  const faceH = createFaceHandlers(ctx);
  const vlmH = createVlmHandlers(ctx, { isStopping: () => scheduler?.isStopping() ?? false });
  const embedH = createEmbedHandlers(ctx);
  const fcpH = createFcpHandlers(ctx, { queueAsset: mediaH.queueAsset, wakeAll });

  const handlers = {
    scan: mediaH.scan,
    proxy: mediaH.proxy,
    loudness: audioH.loudness,
    motion: visionH.motion,
    sound: audioH.sound,
    speech: audioH.speech,
    vision: visionH.vision,
    faces: faceH.faces,
    'faces-reid': faceH.facesReid,
    vlm: vlmH.vlm,
    'vlm-batch': vlmH.vlmBatch,
    'visual-embed': embedH.visualEmbed,
    music: audioH.music,
    segment: audioH.segment,
    hash: mediaH.hash,
    meta: mediaH.meta,
    prints: visionH.prints,
    'post-media': mediaH.postMedia,
    'fcp-read': fcpH.fcpRead,
  };

  scheduler = createScheduler({
    store,
    handlers,
    check,
    log,
    loadLimit,
    pollMs,
    pressure,
    resources,
    pools,
    changedWhileMeasured,
    queueSpeechWithSegment: ctx.queueSpeechWithSegment,
  });

  const backfills = createBackfills(ctx, {
    wakeAll,
    trackLayerRun: scheduler.trackLayerRun,
  });

  return {
    dirs,
    paused: scheduler.paused,
    pools: scheduler.pools,
    statusLine: scheduler.statusLine,
    waitNote: scheduler.waitNote,
    frames,
    start() {
      fs.mkdirSync(dirs.work, { recursive: true, mode: 0o700 });
      const n = store.requeueRunning();
      if (n) log(`requeued ${n} jobs that were running when the daemon stopped`);
      const m = backfills.backfillMeta();
      if (m) log(`queued the file details of ${m} files ingested before`);
      const fp = backfills.backfillPrints();
      if (fp) log(`queued the frame prints of ${fp} files ingested before`);
      const mu = backfills.backfillMusic();
      if (mu) log(`queued the music analysis of ${mu} songs ingested before`);
      const mh = backfills.remeasureHeard();
      if (mh) log(`queued the music analysis of ${mh} songs measured with other ranges silent than are held now`);
      scheduler.startLoops();
    },
    kick() { wakeAll(); },
    running: scheduler.running,
    idle: scheduler.idle,
    stop: scheduler.stop,
    folder(project, folder, { reference = false, skip = [], derived = false } = {}) {
      const job = store.enqueueJob({ project, ref: folder, kind: 'scan', data: { folder, reference, skip, derived } });
      wakeAll();
      return job;
    },
    queuePostMedia(post) {
      for (const m of post.media) {
        if (m.status === 'pending' || m.poster_status === 'pending') store.enqueueJob({ project: post.project, ref: post.id, kind: 'post-media', data: { n: m.n } });
      }
      wakeAll();
    },
    retryFailed: backfills.retryFailed,
    remake(kind, project, ref, data = {}) {
      if (kind === 'meta' && !ctx.canMeta(project, store.getAsset(ref))) return;
      const job = kind === 'speech' ? ctx.queueSpeechWithSegment(project, ref) : store.enqueueJob({ project, ref, kind, data });
      if (HEARD_KINDS.has(kind) && job.status === 'running') changedWhileMeasured.add(`${kind}\u0000${project}\u0000${ref}`);
      wakeAll();
    },
    reanalyse(project, id) {
      const asset = store.getAsset(id);
      if (!asset) return;
      mediaH.queueAsset(project, asset, null);
      for (const kind of HEARD_KINDS) {
        if (store.jobFor(kind, id, project)?.status === 'running') changedWhileMeasured.add(`${kind}\u0000${project}\u0000${id}`);
      }
      wakeAll();
    },
    reanalyseLayer: backfills.reanalyseLayer,
    backfillFaces: backfills.backfillFaces,
    queueAsset(project, asset, after = null) {
      if (!asset) return;
      mediaH.queueAsset(project, asset, after);
      wakeAll();
    },
    servedRoots: ctx.servedRoots,
  };
}
