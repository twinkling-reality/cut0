// Local SigLIP 2 keyframe visual embedding handler.
import fs from 'node:fs';
import { checkInput } from '../../media.mjs';
import { overlaps } from '../../holds.mjs';
import { round6 } from '../../records.mjs';
import {
  embedMediaKeyframes, upsertVisualEmbeddings, defaultSiglipModelsDir, siglipAvailable, SIGLIP2_MODEL,
} from '../../visual-search.mjs';
import { HELD, NO_PICTURE_MODEL } from '../common.mjs';

const FRAMES_AT_ONCE = 32;
const milli = (t) => Math.round(Number(t) * 1000);

export function createEmbedHandlers(ctx) {
  const { store, dataDir, sourceFile, progress } = ctx;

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
    const file = asset.type === 'image' ? src : (proxied && fs.existsSync(served) ? served : src);
    if (file === src) await checkInput(src, asset.type === 'image' ? 'image' : 'video');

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
    const wanted = timestamps && !force ? timestamps.filter((t) => !there.has(milli(t))) : timestamps;
    if (!force && there.size && !wanted?.length) return { status: 'skipped', note: `already embedded (${there.size} keyframes)` };

    const lots = [];
    for (let i = 0; i < (wanted?.length ?? 1); i += FRAMES_AT_ONCE) lots.push(wanted ? wanted.slice(i, i + FRAMES_AT_ONCE) : null);
    const report = progress(job);
    let written = 0;
    let ms = 0;
    let model = SIGLIP2_MODEL;
    for (const [i, lot] of lots.entries()) {
      const out = await embedMediaKeyframes(file, {
        modelsDir,
        timestamps: lot,
        isImage: asset.type === 'image',
        batchSize: Number(job.data?.batch_size) || 8,
        ...(Number(job.data?.threads) ? { threads: Number(job.data.threads) } : {}),
      });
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
      report((i + 1) / lots.length, undefined, { done: Math.min((i + 1) * FRAMES_AT_ONCE, wanted?.length ?? 1), total: wanted?.length ?? 1 });
    }
    return { note: `embedded ${written} keyframes with ${model} (${round6(ms)} ms)`, data: { frames: written, ms } };
  }

  return { visualEmbed };
}
