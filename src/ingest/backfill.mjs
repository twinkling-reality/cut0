// Startup backfills, failed-job retries, and non-destructive layer re-analysis queuing.
import { NO_DECODER_RE } from '../media.mjs';
import { heardHeld } from '../holds.mjs';
import { LATER_TIER } from '../store-schema.mjs';
import { stillsLimits } from '../stills-sent.mjs';
import { addressHere } from '../this-mac.mjs';
import { Refusal } from '../refusal.mjs';
import { defaultSiglipModelsDir, siglipLooks } from '../visual-search.mjs';
import { META_READER, META_TYPES, NO_PICTURE_MODEL } from './common.mjs';
import { NO_FINER_FACES, finerFacesHere } from './handlers/faces.mjs';

// Failures whose cause cut0 now handles: retryFailed queues these again unless asked for all.
export const HANDLED = [
  { re: NO_DECODER_RE, why: 'a sound stream ffmpeg cannot decode is no longer mapped' },
  { re: /meta reads stills/, kinds: ['meta'], why: 'file details choose the reader by the file type' },
  { re: /not on whitelist/, kinds: ['meta'], why: 'file details skip assets with no file on this Mac' },
];

export const handledBy = (j) => HANDLED.find((h) => (!h.kinds || h.kinds.includes(j.kind)) && h.re.test(j.error ?? ''));

// What each kind's result feeds. After a retry these run again when they did not finish well;
// segment always runs again, as its inputs changed.
export const DOWNSTREAM = {
  proxy: ['vision', 'prints', 'segment'],
  loudness: ['segment'],
  sound: ['speech', 'segment'],
  speech: ['segment'],
  motion: ['segment'],
  vision: ['segment', 'visual-embed'],
};

export const LAYER_TYPES = {
  vision: ['video', 'image'],
  faces: ['video', 'image'],
  'faces-reid': ['video', 'image'],
  vlm: ['video'],
  'visual-embed': ['video', 'image'],
  motion: ['video'],
  loudness: ['video', 'audio'],
  sound: ['video', 'audio'],
  speech: ['video', 'audio'],
  music: ['audio', 'video'],
  meta: ['video', 'image', 'audio'],
  segment: ['video', 'audio'],
  prints: ['video', 'image'],
};

export function createBackfills(ctx, { wakeAll, trackLayerRun }) {
  const { store, dataDir, ownFile, localFile, canMeta, queueSpeechWithSegment } = ctx;

  // Files ingested before the meta job existed, or read by an older reader that named no camera:
  // read what they say about themselves (again), behind all other work. Only local, unheld media files are queued, and none
  // whose reading failed for a reason cut0 kept: the owner tries those again, cut0 does not alone.
  function backfillMeta() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, p.asset, a.type FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type IN ('video', 'image', 'audio')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'meta' AND j.ref = p.asset AND j.project = p.project AND (j.status IN ('queued', 'running')
        OR (j.status = 'failed' AND json_extract(j.data, '$.why') IS NOT NULL)))
      AND NOT EXISTS (SELECT 1 FROM observations o JOIN runs r ON r.id = o.run WHERE o.project = p.project AND o.asset = p.asset AND o.name = 'meta.camera'
        AND (json_extract(o.value, '$.make') IS NOT NULL OR json_extract(o.value, '$.model') IS NOT NULL OR coalesce(json_extract(r.params, '$.reader'), 1) >= ?))`).all(META_READER);
    if (!rows.length) return 0;
    const byAsset = new Map();
    for (const ap of store.db.prepare("SELECT asset, project, path FROM asset_paths WHERE path LIKE '/%' ORDER BY event").all()) {
      let arr = byAsset.get(ap.asset);
      if (!arr) { arr = []; byAsset.set(ap.asset, arr); }
      arr.push(ap);
    }
    const seen = new Map();
    const toQueue = [];
    for (const r of rows) {
      if (!META_TYPES.has(r.type)) continue;
      const paths = byAsset.get(r.asset) ?? [];
      let file = null;
      for (const ap of paths) if (ap.project === r.project && ownFile(ap.path, seen)) { file = ap.path; break; }
      if (!file) for (const ap of paths) if (ap.project !== r.project && ownFile(ap.path, seen)) { file = ap.path; break; }
      if (!file || store.holdOf(r.asset, file) === true) continue;
      toQueue.push(r);
    }
    if (!toQueue.length) return 0;
    store.atomic(() => {
      for (const r of toQueue) store.enqueueJob({ project: r.project, ref: r.asset, kind: 'meta', later: true });
    });
    return toQueue.length;
  }

  // Videos and stills ingested before frame prints existed: print them too, once.
  function backfillPrints() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type IN ('video', 'image')
      AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.project = p.project AND o.asset = p.asset AND o.name = 'frame.prints')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'prints' AND j.ref = p.asset AND j.project = p.project)`).all();
    for (const r of rows) {
      const proxy = store.jobFor('proxy', r.asset, r.project);
      store.enqueueJob({ project: r.project, ref: r.asset, kind: 'prints', after: proxy ? [proxy.id] : [] });
    }
    return rows.length;
  }

  // Videos and stills nobody made searchable by what is in the picture, when the model for it is here: the newest
  // first, behind all other work (LATER_TIER), once. One that was asked for before the model was here counts as
  // not asked for; one that is held, or whose file is not here, waits for a later start.
  function backfillPictures() {
    if (!siglipLooks(defaultSiglipModelsDir(dataDir))) return 0;
    const rows = store.db.prepare(`SELECT p.project, p.asset, max(p.event) AS came FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type IN ('video', 'image')
      AND NOT EXISTS (SELECT 1 FROM visual_embeddings v WHERE v.project = p.project AND v.asset = p.asset)
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'visual-embed' AND j.ref = p.asset AND j.project = p.project
        AND NOT (j.status = 'skipped' AND coalesce(j.note, '') LIKE ?))
      GROUP BY p.project, p.asset ORDER BY came DESC`).all(`${NO_PICTURE_MODEL}%`);
    const seen = new Map();
    const here = rows.filter((r) => {
      const file = localFile(r.project, r.asset, seen);
      return file && store.heldOf(r.asset) !== true && store.holdOf(r.asset, file) !== true;
    });
    if (!here.length) return 0;
    store.atomic(() => {
      for (const r of here) {
        const before = ['proxy', 'vision'].map((kind) => store.jobFor(kind, r.asset, r.project)?.id);
        store.enqueueJob({ project: r.project, ref: r.asset, kind: 'visual-embed', after: before, later: true });
      }
    });
    return here.length;
  }

  // Songs ingested before music analysis existed: measure them too, once.
  function backfillMusic() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type = 'audio'
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'music' AND j.ref = p.asset AND j.project = p.project)`).all();
    for (const r of rows) {
      const sound = store.jobFor('sound', r.asset, r.project);
      store.enqueueJob({ project: r.project, ref: r.asset, kind: 'music', after: sound ? [sound.id] : [] });
    }
    return rows.length;
  }

  // Videos ingested before a new clip was looked at beside the ones of its length: look at those that have
  // one, once, behind all other work (LATER_TIER). Their analysis is there, so nothing is carried over: what is
  // won is that both count as one.
  function backfillCopies() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type = 'video'
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'twin' AND j.ref = p.asset AND j.project = p.project)`).all();
    let n = 0;
    for (const project of new Set(rows.map((r) => r.project))) {
      const clips = store.listAssets(project, { type: 'video' }).map((a) => ({ id: a.id, duration: Number(a.duration) || 0 })).sort((x, y) => x.duration - y.duration);
      const near = new Set(clips.filter((c, i) => [clips[i - 1], clips[i + 1]].some((x) => x && Math.abs(x.duration - c.duration) <= 0.25)).map((c) => c.id));
      for (const r of rows) if (r.project === project && near.has(r.asset)) { store.enqueueJob({ project, ref: r.asset, kind: 'twin', later: true }); n++; }
    }
    return n;
  }

  // A look at the pictures that an older cut0 left as failed because a busy Mac took longer than it waited
  // (the program was closed on it): taken up again, once, in the place it had.
  function takeUpLate() {
    const rows = store.db.prepare("SELECT id, project, ref, kind, tier FROM jobs WHERE kind = 'visual-embed' AND status = 'failed' AND error = 'siglip2 worker closed' ORDER BY id").all();
    let n = 0;
    store.atomic(() => {
      for (const r of rows) if (store.jobFor(r.kind, r.ref, r.project)?.id === r.id && store.retryJob(r.id, 'queued again: the Mac was too busy for it', { later: r.tier >= LATER_TIER })) n++;
    });
    return n;
  }
  // Steps that failed only because an older cut0 ran on this data for a while and has no such step: taken up
  // again by the cut0 that has it, behind all other work (LATER_TIER).
  function takeUpUnknown(has) {
    const rows = store.db.prepare("SELECT id, project, ref, kind FROM jobs WHERE status = 'failed' AND error = 'unknown job kind ' || kind ORDER BY id").all();
    let n = 0;
    store.atomic(() => {
      for (const r of rows) if (has(r.kind) && store.jobFor(r.kind, r.ref, r.project)?.id === r.id && store.retryJob(r.id, 'queued again: an older cut0 did not know this step', { later: true })) n++;
    });
    return n;
  }

  // Songs and transcripts whose newest run had other ranges silent than are held now: measure again.
  function remeasureHeard() {
    let n = 0;
    for (const r of store.db.prepare("SELECT DISTINCT project, ref FROM jobs WHERE kind = 'music'").all()) {
      const hold = store.heldOf(r.ref);
      const [beats] = store.listObservations({ project: r.project, asset: r.ref, name: 'music.beats' });
      if (hold === true || !beats) continue;
      const { muted = [], held = muted } = store.getRun(beats.run)?.params ?? {};
      if (!heardHeld(hold, muted) && !heardHeld(hold, held) && !heardHeld(held, hold)) continue;
      store.enqueueJob({ project: r.project, ref: r.ref, kind: 'music' });
      n++;
    }
    const seenSpeech = new Set();
    for (const r of store.db.prepare("SELECT project, asset, params FROM runs WHERE extractor = 'cut0.speech' AND asset IS NOT NULL ORDER BY event DESC").all()) {
      const key = `${r.project}\u0000${r.asset}`;
      if (seenSpeech.has(key)) continue;
      seenSpeech.add(key);
      const hold = store.heldOf(r.asset);
      if (hold === true) continue;
      const { muted = [], held = muted } = JSON.parse(r.params || '{}');
      if (!heardHeld(hold, muted) && !heardHeld(hold, held) && !heardHeld(held, hold)) continue;
      queueSpeechWithSegment(r.project, r.asset);
      n++;
    }
    return n;
  }

  // Who is who is told by the finer face reader, and clips it has not read show nobody: those that came in
  // before cut0 asked for it by itself, or before its model was here, or that were looked at while it was not, the
  // newest first, once. project: one, or all where faces are looked for.
  function backfillFinerFaces(only = null) {
    if (!finerFacesHere(dataDir)) return 0;
    const rows = store.db.prepare(`SELECT p.project, p.asset, max(p.event) AS came FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type IN ('video', 'image') AND (?1 IS NULL OR p.project = ?1)
      AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.project = p.project AND o.asset = p.asset AND o.name = 'vision.faces_reid')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'faces-reid' AND j.ref = p.asset AND j.project = p.project
        AND NOT (j.status = 'skipped' AND coalesce(j.note, '') LIKE ?2))
      GROUP BY p.project, p.asset ORDER BY came DESC`).all(only, `${NO_FINER_FACES}%`);
    const seen = new Map();
    const here = rows.filter((r) => {
      if (store.settingOf(r.project, 'vision.faces') !== true) return false;
      const file = localFile(r.project, r.asset, seen);
      return file && store.heldOf(r.asset) !== true && store.holdOf(r.asset, file) !== true;
    });
    store.atomic(() => {
      for (const r of here) {
        const before = ['proxy', 'vision', 'faces'].map((kind) => store.jobFor(kind, r.asset, r.project)?.id);
        store.enqueueJob({ project: r.project, ref: r.asset, kind: 'faces-reid', after: before, later: true });
        ctx.waitForSource?.(r.project, r.asset, 'faces-reid');
      }
    });
    return here.length;
  }

  function backfillFaces(project) {
    if (store.settingOf(project, 'vision.faces') !== true) return 0;
    const rows = store.db.prepare(`SELECT DISTINCT p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.project = ? AND p.path LIKE '/%' AND a.type IN ('video', 'image')
      AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.project = p.project AND o.asset = p.asset AND o.name = 'vision.faces')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'faces' AND j.ref = p.asset AND j.project = p.project AND j.status IN ('queued', 'running'))`).all(project);
    let n = 0;
    for (const r of rows) {
      if (store.heldOf(r.asset) === true) continue;
      const proxy = store.jobFor('proxy', r.asset, project);
      store.enqueueJob({ project, ref: r.asset, kind: 'faces', after: proxy ? [proxy.id] : [] });
      n++;
    }
    for (const r of rows) ctx.waitForSource?.(project, r.asset, 'faces');
    if (backfillFinerFaces(project) || n) wakeAll();
    return n;
  }

  // Queue a project's failed jobs again: those whose cause is now handled, all of them, or those
  // `pick` gives a reason for (again.mjs: what was put right since). Only the newest run of a step is
  // queued: one that has finished since is never run again.
  function retryFailed(project, { all = false, pick = null } = {}) {
    const failed = store.listJobs({ project, status: 'failed', limit: 1e6 });
    const out = { project, all, requeued: 0, by_kind: {}, then: 0, left: {}, causes: {} };
    const picked = [];
    const metaSeen = new Map();
    for (const j of failed) {
      const why = all ? 'retried with every failed job' : pick ? pick(j) : handledBy(j)?.why;
      if (!why || store.jobFor(j.kind, j.ref, j.project)?.id !== j.id) { out.left[j.kind] = (out.left[j.kind] ?? 0) + 1; continue; }
      if (j.kind === 'meta' && !canMeta(j.project, store.getAsset(j.ref), metaSeen)) { out.left[j.kind] = (out.left[j.kind] ?? 0) + 1; continue; }
      picked.push({ job: j, why });
    }
    store.atomic(() => {
      const queued = new Set();
      for (const { job, why } of picked) {
        if (!store.retryJob(job.id, `queued again: ${why}`)) continue;
        queued.add(job.id);
        out.requeued++;
        out.by_kind[job.kind] = (out.by_kind[job.kind] ?? 0) + 1;
        out.causes[why] = (out.causes[why] ?? 0) + 1;
      }
      const todo = picked.filter((p) => queued.has(p.job.id)).map((p) => p.job);
      const seen = new Set(todo.map((j) => j.id));
      while (todo.length) {
        const j = todo.shift();
        for (const kind of DOWNSTREAM[j.kind] ?? []) {
          const last = store.jobFor(kind, j.ref, j.project);
          if (!last || last.status === 'running') continue;
          let next = last;
          if (last.status !== 'queued') {
            if (kind !== 'segment' && last.status === 'done') continue;
            next = store.enqueueJob({ project: j.project, ref: j.ref, kind, data: last.data });
            if (next.id !== last.id) out.then++;
          }
          store.waitOn(next.id, j.id);
          if (!seen.has(next.id)) { seen.add(next.id); todo.push(next); }
        }
      }
    });
    wakeAll();
    return out;
  }

  // Measure one specific analysis layer again across a project or chosen assets.
  // Nothing is thrown away: each run appends a new run record and observations to the event log.
  function reanalyseLayer(project, layer, {
    assets = null, downstream = false, backend = 'local', pass = 'clip',
    cap_usd = null, local_server_url = null, max_frames = null,
    force = false, concurrency = 1, items = null, auto_server = undefined,
  } = {}) {
    const allowedTypes = LAYER_TYPES[layer];
    if (!allowedTypes) {
      throw new Refusal({ field: 'layer', fix: `unknown analysis layer ${JSON.stringify(layer)}; use one of ${Object.keys(LAYER_TYPES).join(', ')}` });
    }
    store.needProject(project);
    if ((layer === 'faces' || layer === 'faces-reid') && store.settingOf(project, 'vision.faces') !== true) {
      return { project, layer, queued: 0, skipped: 0, jobs: [], note: 'vision.faces is off for this project' };
    }
    if (layer === 'vlm') {
      if (backend !== 'local' && backend !== 'cloud') {
        throw new Refusal({ field: 'backend', fix: 'backend is "local" or "cloud".' }, 422);
      }
      if (backend === 'cloud' && store.settingOf(project, 'vlm.cloud') !== true) {
        throw new Refusal({ field: 'vlm.cloud', fix: `cloud VLM is off for project ${project}. Enable owner setting vlm.cloud to allow downscaled unheld keyframes.` }, 403);
      }
      if (backend === 'cloud') {
        // The owner's two numbers are the most there is: less may be asked for, never more.
        const mine = stillsLimits(store, project);
        const bad = [];
        if (cap_usd !== null && !(typeof cap_usd === 'number' && cap_usd >= 0 && cap_usd <= mine.cap_usd)) bad.push({ field: 'cap_usd', fix: `cap_usd is a number of dollars up to ${mine.cap_usd}, where the owner set this film's stop: ask for less, or leave it out.` });
        if (max_frames !== null && !(Number.isInteger(max_frames) && max_frames >= 1 && max_frames <= mine.stills_max)) bad.push({ field: 'max_frames', fix: `max_frames is a whole number from 1 to ${mine.stills_max}, the most stills of a clip the owner lets go: ask for fewer, or leave it out.` });
        if (bad.length) throw new Refusal(bad, 422);
      }
      if (local_server_url && !addressHere(local_server_url)) {
        throw new Refusal({ field: 'local_server_url', fix: 'local_server_url is the address of a program on this Mac: http://127.0.0.1:<port>.' }, 422);
      }
    }
    const filterSet = Array.isArray(assets) && assets.length ? new Set(assets) : null;
    const seen = new Map();
    const all = store.listAssets(project).filter((a) => allowedTypes.includes(a.type) && (!filterSet || filterSet.has(a.id)));

    if (layer === 'vlm' && ((Number(concurrency) || 1) > 1 || (Array.isArray(items) && items.length))) {
      const assetMap = new Map(all.map((a) => [a.id, a]));
      const rawTargets = Array.isArray(items) && items.length
        ? items
        : all.map((a) => ({ asset: a.id }));
      const validItems = [];
      let skipped = 0;
      for (const it of rawTargets) {
        const aid = typeof it === 'string' ? it : it?.asset;
        const a = assetMap.get(aid) ?? store.getAsset(aid);
        if (!a || a.type !== 'video' || !store.inProject(project, a.id)) { skipped++; continue; }
        const file = localFile(project, a.id, seen);
        if (!file || store.holdOf(a.id, file) === true || store.heldOf(a.id) === true) { skipped++; continue; }
        validItems.push(Array.isArray(it?.moment_range) ? { asset: a.id, moment_range: it.moment_range } : { asset: a.id });
      }
      const job = validItems.length
        ? store.enqueueJob({
          project,
          ref: `vlm-${backend}-${pass}-${Date.now()}`,
          kind: 'vlm-batch',
          data: {
            backend,
            pass,
            ...(cap_usd != null ? { cap_usd } : {}),
            local_server_url,
            ...(auto_server !== undefined ? { auto_server: auto_server !== false } : {}),
            ...(max_frames != null ? { max_frames } : {}),
            force: force === true,
            concurrency: Number(concurrency) || 1,
            items: validItems,
          },
        })
        : null;
      if (job) wakeAll();
      return {
        project,
        layer: 'vlm',
        backend,
        pass,
        queued: validItems.length,
        skipped,
        jobs: job ? [job.id] : [],
        preserves_history: true,
        line: `Queued ${backend} ${pass} VLM batch for ${validItems.length} target${validItems.length === 1 ? '' : 's'} in ${project} (${skipped} skipped; previous runs kept).`,
      };
    }

    const jobs = [];
    let skipped = 0;
    store.atomic(() => {
      for (const a of all) {
        const file = localFile(project, a.id, seen);
        if (!file || store.holdOf(a.id, file) === true) { skipped++; continue; }
        if (layer === 'music' && a.type === 'video' && !store.assetPaths(a.id, project).some((p) => p.reference)) { skipped++; continue; }
        const proxy = store.jobFor('proxy', a.id, project);
        const after = ['vision', 'faces', 'faces-reid', 'visual-embed', 'prints'].includes(layer) && proxy && ['queued', 'running'].includes(proxy.status) ? [proxy.id] : [];
        const data = layer === 'vlm'
          ? { backend, pass, ...(cap_usd != null ? { cap_usd } : {}), local_server_url, ...(max_frames != null ? { max_frames } : {}), force: force === true }
          : layer === 'visual-embed'
            ? { force: force === true }
            : undefined;
        const job = store.enqueueJob({ project, ref: a.id, kind: layer, after, ...(data ? { data } : {}) });
        jobs.push(job.id);
        if (downstream && DOWNSTREAM[layer]?.includes('segment') && a.type !== 'image') {
          store.enqueueJob({ project, ref: a.id, kind: 'segment', after: [job.id] });
        }
      }
      // A copy waits for the clip it is a copy of, and takes over what is found there.
      for (const a of all) ctx.waitForSource?.(project, a.id, layer);
    });
    const progressKey = jobs.length >= 2 && trackLayerRun ? trackLayerRun({ project, layer, jobIds: jobs, skipped }) : null;
    if (jobs.length) wakeAll();
    return {
      project,
      layer,
      ...(layer === 'vlm' ? { backend, pass } : {}),
      queued: jobs.length,
      skipped,
      jobs,
      ...(progressKey ? { progress_key: progressKey } : {}),
      preserves_history: true,
      line: `Queued ${jobs.length} ${layer} re-analysis job${jobs.length === 1 ? '' : 's'} in ${project} (${skipped} skipped; previous runs kept).`,
    };
  }

  return {
    backfillMeta,
    backfillPrints,
    backfillPictures,
    backfillMusic,
    remeasureHeard,
    backfillCopies,
    takeUpUnknown,
    takeUpLate,
    backfillFaces,
    backfillFinerFaces,
    retryFailed,
    reanalyseLayer,
  };
}
