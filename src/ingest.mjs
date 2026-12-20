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
import { HANDLED, handledBy, createBackfills } from './ingest/backfill.mjs';
import { explain, problemSaid } from './ingest/why.mjs';
import { createNeeds } from './ingest/needs.mjs';
import { createTryAgain, problemsOf, waitsOnTool } from './ingest/again.mjs';
import { createCopyHandlers } from './ingest/handlers/copy.mjs';
import { createMediaHandlers } from './ingest/handlers/media.mjs';
import { createAudioHandlers } from './ingest/handlers/audio.mjs';
import { createVisionHandlers } from './ingest/handlers/vision.mjs';
import { createFaceHandlers } from './ingest/handlers/faces.mjs';
import { createVlmHandlers } from './ingest/handlers/vlm.mjs';
import { createEmbedHandlers } from './ingest/handlers/embed.mjs';
import { createFcpHandlers } from './ingest/handlers/fcp.mjs';
import { openGate } from './heavy/gate.mjs';
import { holdWithFiles } from './held-copies.mjs';

export {
  HANDLED, mediaType, listMedia, memoryPressure, probeOf, resolveAsset,
  isLivePhotoClip, heardShares, speechSpans, topLabels, moments, holdTag,
};

export function createIngest({
  store, extractor, dataDir, keyDir = null, log = () => {}, loadLimit, pollMs = 5000, cores, loadOf,
  remuxHevc = false, pressure = memoryPressure, resources = RESOURCES, pools = null, fcpWait, reads = null,
  doctor = {}, agent = null, heavy = openGate, sideBySide,
} = {}) {
  const dirs = {
    proxies: path.join(dataDir, 'proxies'), posters: path.join(dataDir, 'posters'), work: path.join(dataDir, 'work'),
  };
  const check = reads ? { pathOf: reads.pathOf, roots: () => [...Object.values(dirs), path.join(dataDir, 'store'), ...reads.roots()] } : null;
  // Whether the tools ingest needs are here, as `cut0 doctor` finds them for the way cut0 was started.
  const needs = createNeeds({ options: doctor.options ?? (() => ({ dataDir, ...(keyDir ? { keyDir } : {}) })), deps: doctor.deps, extractor, log, limits: heavy.limits });
  const ctx = createIngestContext({ store, extractor, dataDir, keyDir, dirs, log, remuxHevc, fcpWait, reads });
  // The agent program cut0 was started with, or why there is none (agent-program.mjs), for a step that asks Claude.
  ctx.agent = agent;
  // Why a step failed, with the file it read looked at.
  ctx.explain = (e, job) => explain(e, { needs, file: job?.file ?? ctx.fileOf(job) });
  const frames = createFrameLookup({ store, extractor, dataDir, sourceOf: ctx.sourceOf, log, check, heavy });
  const changedWhileMeasured = new Set();

  let scheduler = null;
  const wakeAll = () => scheduler?.wakeAll();

  const copyH = createCopyHandlers(ctx, { sideBySide });
  const { carried } = copyH;
  const mediaH = createMediaHandlers(ctx);
  const audioH = createAudioHandlers(ctx);
  const visionH = createVisionHandlers(ctx, frames);
  const faceH = createFaceHandlers(ctx);
  const vlmH = createVlmHandlers(ctx, { isStopping: () => scheduler?.isStopping() ?? false });
  const embedH = createEmbedHandlers(ctx, { stepBack: (job) => scheduler?.stepBack(job) ?? null });
  const fcpH = createFcpHandlers(ctx, { queueAsset: mediaH.queueAsset, wakeAll });

  const handlers = {
    scan: mediaH.scan,
    twin: copyH.twin,
    proxy: mediaH.proxy,
    loudness: audioH.loudness,
    motion: visionH.motion,
    sound: carried('sound', audioH.sound),
    speech: carried('speech', audioH.speech),
    vision: carried('vision', visionH.vision),
    faces: carried('faces', faceH.faces),
    'faces-reid': carried('faces-reid', faceH.facesReid),
    vlm: carried('vlm', vlmH.vlm),
    'vlm-batch': vlmH.vlmBatch,
    'visual-embed': carried('visual-embed', embedH.visualEmbed),
    music: carried('music', audioH.music),
    segment: carried('segment', audioH.segment),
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
    cores,
    loadOf,
    pollMs,
    pressure,
    heavy,
    resources,
    pools,
    changedWhileMeasured,
    explain: ctx.explain,
    queueSpeechWithSegment: ctx.queueSpeechWithSegment,
  });

  const backfills = createBackfills(ctx, {
    wakeAll,
    trackLayerRun: scheduler.trackLayerRun,
  });

  const folder = (project, at, { reference = false, skip = [], derived = false } = {}) => {
    const job = store.enqueueJob({ project, ref: at, kind: 'scan', data: { folder: at, reference, skip, derived } });
    wakeAll();
    return job;
  };
  // After a hold is added or let go, what was made with the old one is made again; after a release the file is
  // measured again, since nothing was measured inside what was held.
  function holdChanged(asset, { released = false } = {}) {
    // A clip that is out of its film too: it is as held when it is back.
    for (const p of store.assetPaths(asset, null, { ever: true })) {
      if (released) { api.reanalyse(p.project, asset); continue; }
      api.remake('proxy', p.project, asset);
      // Frame prints are made again without what is held, or removed.
      if (['video', 'image'].includes(store.getAsset(asset)?.type)) api.remake('prints', p.project, asset);
      // A song or transcript is measured again with the held ranges silent; till then none of the older run is given out.
      if (store.jobFor('music', asset, p.project)) api.remake('music', p.project, asset);
      if (store.jobFor('speech', asset, p.project) || store.db.prepare("SELECT 1 FROM main.runs WHERE project = ? AND asset = ? AND extractor = 'cut0.speech' LIMIT 1").get(p.project, asset)) {
        api.remake('speech', p.project, asset);
      }
    }
    for (const r of store.db.prepare('SELECT post, n FROM media WHERE json_extract(data, \'$.asset\') = ?').all(asset)) {
      api.remake('post-media', store.getPost(r.post)?.project ?? null, r.post, { n: r.n });
    }
  }
  ctx.holdChanged = holdChanged;

  const tryAgain = createTryAgain({ store, needs, extractor, retryFailed: backfills.retryFailed, handledBy, rescan: (project, scan) => folder(project, scan.ref, scan.data) });
  // Looks at the tools when something failed for one, so that what is said of it is true now.
  const look = async (project = null) => { if (waitsOnTool(store, project)) await needs.look(); };
  // At a start: what failed for a tool that is here now is said, not started.
  const sayReady = async () => {
    if (!waitsOnTool(store)) return;
    await needs.look();
    for (const p of store.listProjects()) {
      const ready = problemsOf(store, p.id, { needs }).filter((x) => x.ready);
      if (ready.length) log(`${p.id}: ${ready.map(problemSaid).join(' ')} Nothing was started: in Settings, Footage, press Return on the folder, or run: node bin/cut0.mjs ingest --project ${p.id} --retry-failed`);
    }
  };

  const api = {
    dirs,
    paused: scheduler.paused,
    pools: scheduler.pools,
    statusLine: scheduler.statusLine,
    waitNote: scheduler.waitNote,
    pictures: scheduler.pictures,
    frames,
    // Work of another kind in the same queue, such as a film file (deliver.mjs): named before start().
    handle(kind, handler) { handlers[kind] = handler; },
    wake: wakeAll,
    start() {
      fs.mkdirSync(dirs.work, { recursive: true, mode: 0o700 });
      const n = store.requeueRunning();
      if (n) log(`requeued ${n} jobs that were running when the daemon stopped`);
      const hc = holdWithFiles(store);
      hc.forEach((id) => holdChanged(id));
      if (hc.length) log(`held ${hc.length} more ${hc.length === 1 ? 'file' : 'files'} of clips that are held back`);
      const u = backfills.takeUpUnknown((kind) => Boolean(handlers[kind]));
      if (u) log(`queued ${u} steps again that an older cut0 did not know, behind all other work`);
      const late = backfills.takeUpLate();
      if (late) log(`queued ${late} files again that a busy Mac had no time to look at`);
      const m = backfills.backfillMeta();
      if (m) log(`queued the file details of ${m} files ingested before, behind all other work`);
      const fp = backfills.backfillPrints();
      if (fp) log(`queued the frame prints of ${fp} files ingested before`);
      const ff = backfills.backfillFinerFaces();
      if (ff) log(`queued ${ff} files ingested before for the finer look at who is in them`);
      const co = backfills.backfillCopies();
      if (co) log(`queued a look at ${co} videos ingested before: whether each is another file of one that is here`);
      const pi = backfills.backfillPictures();
      if (pi) log(`queued ${pi} files ingested before to be searched by picture, behind all other work`);
      const mu = backfills.backfillMusic();
      if (mu) log(`queued the music analysis of ${mu} songs ingested before`);
      const mh = backfills.remeasureHeard();
      if (mh) log(`queued the music analysis of ${mh} songs measured with other ranges silent than are held now`);
      scheduler.startLoops();
      sayReady().catch((e) => log(`what can be tried again could not be looked up: ${e.message}`));
    },
    kick() { wakeAll(); },
    running: scheduler.running,
    stopHidden: scheduler.stopHidden,
    idle: scheduler.idle,
    stop: scheduler.stop,
    folder,
    queuePostMedia(post) {
      for (const m of post.media) {
        if (m.status === 'pending' || m.poster_status === 'pending') store.enqueueJob({ project: post.project, ref: post.id, kind: 'post-media', data: { n: m.n } });
      }
      wakeAll();
    },
    retryFailed: backfills.retryFailed,
    // What failed, why and what puts it right (again.mjs): look() first, then problems().
    needs,
    look,
    waitsOnTool: (project) => waitsOnTool(store, project),
    problems: (project, opts = {}) => problemsOf(store, project, { needs, ...opts }),
    tryAgain,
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
    // Writes a new file down, held from then on when it is another file of a held clip (copy.mjs).
    takeIn: ctx.takeIn,
    holdChanged,
  };
  return api;
}
