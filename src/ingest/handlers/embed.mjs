// Local SigLIP 2 keyframe visual embedding handler.
import fs from 'node:fs';
import { checkInput } from '../../media.mjs';
import { overlaps } from '../../holds.mjs';
import { round6 } from '../../records.mjs';
import {
  embedMediaKeyframes, upsertVisualEmbeddings, letGoOfPictures, defaultSiglipModelsDir, siglipAvailable, SIGLIP2_MODEL,
} from '../../visual-search.mjs';
import { HELD, NO_PICTURE_MODEL, missed } from '../common.mjs';

// Frames are looked at in lots, and each lot is kept before the next: a long clip is stopped without losing
// what was done, goes on where it was, and between two lots makes room for what goes before it. A lot is what
// takes about LOT_S at the pace of the last one, so it stays short when the Mac is busy.
const LOT_S = 30;
const FIRST_LOT = 8;
// While other clips wait for their first look, a new clip has the frame in its middle looked at, and the rest when
// all have had theirs: on a busy Mac a frame takes ten seconds, and a film of hundreds of clips could else be
// searched by picture for its first days alone.
const middleFirst = (list) => { const at = Math.floor(list.length / 2); return [list[at], ...list.slice(0, at), ...list.slice(at + 1)]; };
const lotOf = (pace) => (pace ? Math.max(4, Math.min(32, Math.floor(LOT_S / pace / 4) * 4)) : FIRST_LOT);
const STEPPED_BACK = { late: 'stepped back: the Mac was too busy to get on', memory: 'stepped back until the Mac has more memory free', first: 'stepped back for newer work', turn: 'some of its pictures can be searched, the rest when each new clip has had its turn' };
const milli = (t) => Math.round(Number(t) * 1000);

// stepBack(job): why a job should make room now, or null (ingest/scheduler.mjs).
export function createEmbedHandlers(ctx, { stepBack = async () => null, timeoutMs } = {}) {
  const { store, dataDir, sourceFile, stillFile, progress } = ctx;

  // Local SigLIP 2 keyframe visual embedding job: embeds unheld keyframes aligned to vision.frames
  // timestamps into SQLite visual_embeddings (resumable, 100% local).
  async function visualEmbed(job) {
    const modelsDir = defaultSiglipModelsDir(dataDir);
    if (!siglipAvailable(modelsDir)) {
      return { status: 'skipped', note: `${NO_PICTURE_MODEL}: cut0 doctor says which files go where` };
    }
    const asset = store.getAsset(job.ref);
    if (!asset || (asset.type !== 'video' && asset.type !== 'image')) return { status: 'skipped', note: 'not a video or image' };
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const src = sourceFile(job.project, asset.id);
    if (store.holdOf(asset.id, src) === true) return HELD;
    const served = asset.media?.serve;
    const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
    if (asset.type === 'image') await checkInput(src, 'image');
    const file = asset.type === 'image' ? await stillFile(asset, src) : (proxied && fs.existsSync(served) ? served : src);
    if (asset.type !== 'image' && file === src) await checkInput(src, 'video');

    let timestamps = null;
    if (asset.type === 'video') {
      const [vfObs] = store.listObservations({ project: job.project, asset: asset.id, name: 'vision.frames', full: true });
      const tsList = (vfObs?.value?.frames ?? [])
        .map((fr) => Number(fr?.t))
        .filter((t) => Number.isFinite(t) && t >= 0 && (!Array.isArray(hold) || !overlaps(Math.max(0, t - 0.5), t + 0.5, hold)))
        .map((t) => round6(t));
      if (tsList.length) timestamps = [...new Set(tsList)].sort((a, b) => a - b);
      else if (Array.isArray(hold)) {
        const dur = Number(asset.duration) || 0;
        timestamps = [];
        for (let t = 0; t < dur; t += 1) {
          if (!overlaps(Math.max(0, t - 0.5), t + 0.5, hold)) timestamps.push(t);
        }
        if (!timestamps.length) return HELD;
      }
    }

    const force = job.data?.force === true;
    const there = new Set(store.db.prepare(
      'SELECT t FROM visual_embeddings WHERE project = ? AND asset = ? AND model = ?',
    ).all(job.project, asset.id, SIGLIP2_MODEL).map((r) => milli(r.t)));
    let wanted = timestamps && !force ? timestamps.filter((t) => !there.has(milli(t))) : timestamps;
    if (!force && there.size && !wanted?.length) return { status: 'skipped', note: `already embedded (${there.size} keyframes)` };

    const total = wanted?.length ?? 1;
    const brief = !force && !there.size && total > 1 && store.firstTurnWaits(job);
    if (brief) wanted = middleFirst(wanted);
    const report = progress(job);
    let written = 0;
    let failed = 0;
    let ms = 0;
    let model = SIGLIP2_MODEL;
    for (let at = 0, pace = null; at < total;) {
      const why = at ? await stepBack(job) : null;
      if (why === 'memory') await letGoOfPictures();
      if (why) return { steppedBack: STEPPED_BACK[why] };
      const lot = wanted?.slice(at, at + (brief && !at ? 1 : lotOf(pace))).sort((a, b) => a - b) ?? null;
      let out;
      try {
        out = await embedMediaKeyframes(file, {
          modelsDir,
          timestamps: lot,
          isImage: asset.type === 'image',
          batchSize: Number(job.data?.batch_size) || 8,
          timeoutMs,
          ...(Number(job.data?.threads) ? { threads: Number(job.data.threads) } : {}),
        });
      } catch (e) {
        // It got on before: it goes on from there, as often as it takes.
        if (e?.timedOut && at) return { steppedBack: STEPPED_BACK.late };
        throw e;
      }
      const many = lot?.length ?? 1;
      pace = (Number(out.ms) || 0) / 1000 / many;
      at += many;
      failed += Math.max(0, many - (out.frames ?? []).length);
      // As it is held now: a hold may have come while these frames were looked at.
      const held = store.heldOf(asset.id);
      if (held === true || store.holdOf(asset.id, src) === true) return HELD;
      const free = (out.frames ?? []).filter((fr) => {
        const t = Number(fr?.t ?? 0);
        return !Array.isArray(held) || !overlaps(Math.max(0, t - 0.5), t + 0.5, held);
      });
      model = out.model ?? model;
      written += upsertVisualEmbeddings(store, job.project, asset.id, free, { model, dim: out.dim ?? 1152 });
      ms += Number(out.ms) || 0;
      report(at / total, undefined, { done: at, total });
    }
    if (failed === total && !there.size) throw new Error('no frame of this movie could be decoded for the search by picture');
    return { note: `embedded ${written} keyframes with ${model} (${round6(ms)} ms)${missed({ failed })}`, data: { frames: written, ms } };
  }

  return { visualEmbed };
}
