// Local SigLIP 2 keyframe visual embedding handler.
import fs from 'node:fs';
import { checkInput } from '../../media.mjs';
import { overlaps } from '../../holds.mjs';
import { round6 } from '../../records.mjs';
import {
  embedMediaKeyframes, upsertVisualEmbeddings, defaultSiglipModelsDir, siglipAvailable, SIGLIP2_MODEL,
} from '../../visual-search.mjs';
import { HELD } from '../common.mjs';

export function createEmbedHandlers(ctx) {
  const { store, dataDir, sourceFile } = ctx;

  // Local SigLIP 2 keyframe visual embedding job: embeds unheld keyframes aligned to vision.frames
  // timestamps into SQLite visual_embeddings (resumable, 100% local).
  async function visualEmbed(job) {
    const modelsDir = defaultSiglipModelsDir(dataDir);
    if (!siglipAvailable(modelsDir)) {
      return { status: 'skipped', note: 'no SigLIP 2 models in the data folder: cut0 doctor says which files go where' };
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
    const existing = store.db.prepare(
      'SELECT COUNT(*) AS c FROM visual_embeddings WHERE project = ? AND asset = ? AND model = ?',
    ).get(job.project, asset.id, SIGLIP2_MODEL)?.c ?? 0;
    const expected = timestamps ? timestamps.length : 1;
    if (!force && existing >= expected && existing > 0) {
      return { status: 'skipped', note: `already embedded (${existing} keyframes)` };
    }

    const out = await embedMediaKeyframes(file, {
      modelsDir,
      timestamps,
      isImage: asset.type === 'image',
      batchSize: Number(job.data?.batch_size) || 8,
      threads: Number(job.data?.threads) || 12,
    });
    const safeFrames = (out.frames ?? []).filter((fr) => {
      if (!Array.isArray(hold)) return true;
      const t = Number(fr?.t ?? 0);
      return !overlaps(Math.max(0, t - 0.5), t + 0.5, hold);
    });
    const written = upsertVisualEmbeddings(store, job.project, asset.id, safeFrames, {
      model: out.model ?? SIGLIP2_MODEL,
      dim: out.dim ?? 1152,
    });
    return { note: `embedded ${written} keyframes with ${out.model ?? SIGLIP2_MODEL} (${out.ms ?? '?'} ms)`, data: { frames: written, ms: out.ms ?? null } };
  }

  return { visualEmbed };
}
