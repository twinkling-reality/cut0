// Ingest barrel: composes the multi-worker resource pool scheduler, per-layer handlers, and
// startup backfill/retry helpers while preserving all existing exports.
import fs from 'node:fs';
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
import { problemSaid } from './ingest/why.mjs';
import { createSecondLook } from './ingest/second-look.mjs';
import { countHere } from './ingest/count-here.mjs';
import { createNeeds } from './ingest/needs.mjs';
import { createTryAgain, problemsOf, waitsOnTool } from './ingest/again.mjs';
import { SHARED, createCopyHandlers } from './ingest/handlers/copy.mjs';
import { createMediaHandlers } from './ingest/handlers/media.mjs';
import { createAudioHandlers } from './ingest/handlers/audio.mjs';
import { createVisionHandlers } from './ingest/handlers/vision.mjs';
import { createFollow } from './ingest/handlers/follow.mjs';
import { createShotsHandlers } from './ingest/handlers/shots.mjs';
import { createFaceHandlers } from './ingest/handlers/faces.mjs';
import { createMouths } from './ingest/handlers/mouths.mjs';
import { createVlmHandlers } from './ingest/handlers/vlm.mjs';
import { createLookHere } from './ingest/handlers/look-here.mjs';
import { createMoments } from './ingest/handlers/moments.mjs';
import { createLinks } from './ingest/handlers/links.mjs';
import { createLinkMaker } from './links-kept.mjs';
import { createEmbedHandlers } from './ingest/handlers/embed.mjs';
import { createFcpHandlers } from './ingest/handlers/fcp.mjs';
import { MOVED, createMoved } from './ingest/handlers/moved.mjs';
import { openGate } from './heavy/gate.mjs';
import { holdWithFiles } from './held-copies.mjs';

export {
  HANDLED, mediaType, listMedia, memoryPressure, probeOf, resolveAsset,
  isLivePhotoClip, heardShares, speechSpans, topLabels, moments, holdTag,
};

// How often it is looked whether a step may be tried again that this Mac could not do then.
const AGAIN_EVERY_MS = 60 * 1000;
// How often it is counted how much footage lies in the folders of the films (ingest/count-here.mjs).
const COUNT_EVERY_MS = 15 * 60 * 1000;

export function createIngest({
  store, extractor, dataDir, keyDir = null, log = () => {}, loadLimit, pollMs = 5000, cores, loadOf,
  remuxHevc = false, pressure = memoryPressure, resources = RESOURCES, pools = null, fcpWait, reads = null,
  doctor = {}, agent = null, heavy = openGate, sideBySide, again = {}, copies = null, small = null,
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
  const lookTwice = createSecondLook({ store });
  ctx.explain = (e, job) => lookTwice(e, job, { needs, file: job?.file ?? ctx.fileOf(job) });
  const frames = createFrameLookup({ store, extractor, dataDir, sourceOf: ctx.sourceOf, log, check, heavy });
  const changedWhileMeasured = new Set();

  let scheduler = null;
  const wakeAll = () => scheduler?.wakeAll();

  const copyH = createCopyHandlers(ctx, { sideBySide });
  const { carried, measuredOnce } = copyH;
  // A clip's playback copy is wanted: one that was put away (space.mjs) is made again.
  const here = copies ? (id) => copies.here(id, { brief: true }) : async () => {};
  // A step that reads it, where the clip has one.
  const seen = (step) => async (job) => { await here(job.ref); return step(job); };
  const mediaH = createMediaHandlers(ctx);
  const audioH = createAudioHandlers(ctx);
  const visionH = createVisionHandlers(ctx, frames);
  const shotsH = createShotsHandlers(ctx);
  const faceH = createFaceHandlers(ctx);
  const { mouths, andMouths } = createMouths(ctx, { here });
  const vlmH = createVlmHandlers(ctx, { isStopping: () => scheduler?.isStopping() ?? false });
  const lookH = createLookHere(ctx, { stepBack: (job) => scheduler?.stepBack(job) ?? null });
  const momentsH = createMoments(ctx, { stepBack: (job) => scheduler?.stepBack(job) ?? null });
  ctx.lookMoving = momentsH;
  const linksH = createLinks(ctx, { stepBack: (job) => scheduler?.stepBack(job) ?? null });
  const linkMaker = createLinkMaker({ store, log, onMade: (project) => { if (linksH.made(project).length) wakeAll(); } });
  const embedH = createEmbedHandlers(ctx, { stepBack: (job) => scheduler?.stepBack(job) ?? null });
  const fcpH = createFcpHandlers(ctx, { queueAsset: mediaH.queueAsset, wakeAll });

  const handlers = {
    // Counted at the next minute, when the scan is kept as done.
    scan: async (job) => { const out = await mediaH.scan(job); toCount.add(job.project); return out; },
    twin: copyH.twin,
    proxy: mediaH.proxy,
    loudness: measuredOnce('loudness', audioH.loudness),
    motion: measuredOnce('motion', seen(visionH.motion)),
    sound: carried('sound', measuredOnce('sound', audioH.sound)),
    speech: carried('speech', measuredOnce('speech', andMouths(audioH.speech), mouths)),
    vision: carried('vision', measuredOnce('vision', seen(visionH.vision))),
    faces: carried('faces', measuredOnce('faces', seen(andMouths(faceH.faces)), mouths)),
    'faces-reid': carried('faces-reid', measuredOnce('faces-reid', seen(faceH.facesReid))),
    vlm: carried('vlm', seen(vlmH.vlm)),
    'vlm-batch': vlmH.vlmBatch,
    'look-here': lookH.lookHere,
    moments: momentsH.moments,
    links: linksH.links,
    'link-words': linksH.linkWords,
    'visual-embed': carried('visual-embed', measuredOnce('visual-embed', seen(embedH.visualEmbed))),
    music: carried('music', measuredOnce('music', audioH.music)),
    segment: carried('segment', audioH.segment),
    hash: mediaH.hash,
    meta: mediaH.meta,
    prints: measuredOnce('prints', seen(visionH.prints)),
    shots: measuredOnce('shots', seen(shotsH.shots)),
    marks: measuredOnce('marks', seen(shotsH.marks)),
    follow: carried('follow', measuredOnce('follow', seen(createFollow(ctx)))),
    'post-media': mediaH.postMedia,
    'fcp-read': fcpH.fcpRead,
  };

  const { moved } = createMoved(ctx);
  for (const kind of MOVED) handlers[kind] = moved(kind, handlers[kind]);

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
    known: copyH.known,
    shared: SHARED,
    queueSpeechWithSegment: ctx.queueSpeechWithSegment,
  });

  const backfills = createBackfills(ctx, {
    wakeAll,
    trackLayerRun: scheduler.trackLayerRun,
  });

  // still: files that are being copied into it are left for later.
  // from: the film the folder comes from, whose work on the clips comes with it (moved.mjs).
  const folder = (project, at, { reference = false, skip = [], derived = false, from = null, still = false } = {}) => {
    const job = store.enqueueJob({ project, ref: at, kind: 'scan', data: { folder: at, reference, skip, derived, ...(from ? { from } : {}), ...(still ? { still } : {}) } });
    wakeAll();
    return job;
  };
  // After a hold is added or let go, what was made with the old one is made again; after a release the file is
  // measured again, since nothing was measured inside what was held.
  function holdChanged(asset, { released = false } = {}) {
    small?.changed(asset);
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
      if (ready.length) log(`${p.id}: ${ready.map(problemSaid).join(' ')} Nothing was started: in Settings, Folders, press Return on the folder, or run: node bin/cut0.mjs ingest --project ${p.id} --retry-failed`);
    }
  };

  let lookingAgain = null;
  const takeUpStopped = (opts = {}) => {
    const n = backfills.takeUpStopped({ now: again.now?.() ?? Date.now(), ...opts });
    if (n) log(`queued ${n} step${n === 1 ? '' : 's'} again that this Mac could not do then`);
  };

  // How much footage lies in the folders of the films and how much of it is new: one count at a time, and also while the
  // Mac is loaded: it reads names and sizes, a hundred thousand in less than a second, and nobody would hear of new files on a Mac that is never idle. It goes
  // again after a minute where a file was still being copied.
  let counting = null;
  let countsOver = null;
  let ended = false;
  const toCount = new Set();
  const sizes = new Map();
  const allToCount = () => { for (const { project } of store.db.prepare('SELECT DISTINCT project FROM folders').all()) toCount.add(project); };
  function countFootage() {
    if (!toCount.size) return counting;
    counting ??= (async () => {
      for (const project of [...toCount]) {
        if (ended) break;
        toCount.delete(project);
        await countHere(store, project, { keep: [dataDir, keyDir].filter(Boolean), stop: () => ended, sizes })
          .then((waits) => { if (waits) toCount.add(project); })
          .catch((e) => log(`how much footage lies in the folders could not be counted: ${e.message}`));
      }
    })().finally(() => { counting = null; });
    return counting;
  }

  const api = {
    dirs,
    paused: scheduler.paused,
    pools: scheduler.pools,
    statusLine: scheduler.statusLine,
    waitNote: scheduler.waitNote,
    pictures: scheduler.pictures,
    frames, sourceOf: ctx.sourceOf,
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
      takeUpStopped({ start: true });
      lookingAgain ??= setInterval(() => { try { takeUpStopped(); } catch (e) { log(`what can be tried again could not be looked up: ${e.message}`); } countFootage(); }, again.everyMs ?? AGAIN_EVERY_MS);
      lookingAgain.unref();
      ended = false;
      countsOver ??= setInterval(allToCount, again.countMs ?? COUNT_EVERY_MS);
      countsOver.unref();
      allToCount();
      countFootage();
      const un = backfills.backfillUndecoded();
      if (un) log(`queued a new look at ${un} video${un === 1 ? '' : 's'} of which no picture could be decoded, behind all other work`);
      const rp = backfills.backfillRefusedPrints();
      if (rp) log(`queued the frame prints of ${rp} files again: the neural engine had refused their pictures, behind all other work`);
      const da = backfills.backfillDamage();
      if (da) log(`queued ${da} video${da === 1 ? '' : 's'} again of which many pictures could not be decoded: where they are missing is looked at, behind all other work`);
      const ti = backfills.backfillTiles();
      if (ti) log(`queued ${ti} photo${ti === 1 ? '' : 's'} again of which an older cut0 took one tile for the whole picture, behind all other work`);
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
      const sh = backfills.backfillShots();
      if (sh) log(`queued a look at where the shots end in ${sh} videos ingested before, those that play in a cut first, behind all other work`);
      const ma = backfills.backfillMarks();
      if (ma) log(`queued a look at what was put on ${ma} videos ingested before, those that play in a cut first, behind all other work`);
      const wh = backfills.backfillWhose();
      if (wh) log(`queued the question whether its camera wrote the file itself for ${wh} ${wh === 1 ? 'video' : 'videos'} a cut was found in before, behind all other work`);
      const lk = lookH.queueAll();
      if (lk) log(`${lk === 1 ? 'one film has' : `${lk} films have`} clips the model on this Mac may describe: when nothing else is to be done`);
      const mu = backfills.backfillMusic();
      if (mu) log(`queued the music analysis of ${mu} songs ingested before`);
      const mh = backfills.remeasureHeard();
      if (mh) log(`queued the music analysis of ${mh} songs measured with other ranges silent than are held now`);
      scheduler.startLoops();
      backfills.backfillSaid({ stop: scheduler.isStopping }).then((c) => { if (c) log(`wrote what Claude said of ${c} ${c === 1 ? 'clip' : 'clips'} for another film also for the film ${c === 1 ? 'it is' : 'they are'} in now: nothing was sent for it`); }, (e) => log(`what Claude said of clips for another film could not be looked up: ${e.message}`));
      backfills.backfillWords().then((w) => { if (w) log(`queued the words of ${w} clips again that no speech model was there for`); }, (e) => log(`whether a speech model is there now could not be asked: ${e.message}`));
      sayReady().catch((e) => log(`what can be tried again could not be looked up: ${e.message}`));
    },
    kick() { wakeAll(); },
    running: scheduler.running,
    stopHidden: scheduler.stopHidden,
    idle: scheduler.idle,
    async stop() { ended = true; clearInterval(lookingAgain); clearInterval(countsOver); lookingAgain = countsOver = null; await linkMaker.stop(); await scheduler.stop(); await counting; },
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
      mediaH.queueAsset(project, asset, null, { again: true });
      for (const kind of HEARD_KINDS) {
        if (store.jobFor(kind, id, project)?.status === 'running') changedWhileMeasured.add(`${kind}\u0000${project}\u0000${id}`);
      }
      wakeAll();
    },
    reanalyseLayer: backfills.reanalyseLayer,
    // The pass that has Claude describe clips from stills, as the owner starts and stops it (handlers/vlm.mjs).
    cloudStarts: vlmH.cloudStarts,
    stopCloud: vlmH.stopCloud,
    stopMoments: momentsH.stop,
    // The clips held beside each other for the links between them, where some of them were not yet (link-marks.mjs).
    compareLinks(project) { const jobs = linksH.queue(project); if (jobs.length) wakeAll(); return jobs; },
    backfillFaces: backfills.backfillFaces,
    lookHere(project) { const job = lookH.queue(project); wakeAll(); return job; },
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
