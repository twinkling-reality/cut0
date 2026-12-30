// Opt-in local unnamed face handlers: Apple Vision 128-d face prints and AuraFace-v1 512-d re-ID.
import fs from 'node:fs';
import path from 'node:path';
import { checkInput } from '../../media.mjs';
import { overlaps } from '../../holds.mjs';
import { extractorActor } from '../../store.mjs';
import { round6 } from '../../records.mjs';
import { HELD, AV_READS, VISION_TOLERANCE, VISION_PROXY_ABOVE, missed } from '../common.mjs';

// The finer face reader's files, as the owner puts them in the data folder (cut0 doctor says which).
export const finerFacesDir = (dataDir) => path.join(dataDir, 'models', 'auraface-v1');
export const finerFacesHere = (dataDir) => !!dataDir && ['glintr100.onnx', 'scrfd_10g_bnkps.onnx'].every((f) => fs.existsSync(path.join(finerFacesDir(dataDir), f)));
export const NO_FINER_FACES = 'no AuraFace v1 models in the data folder';

export function createFaceHandlers(ctx) {
  const { store, extractor, dataDir, actor, progress, sourceFile, stillFile } = ctx;
  let reidMeta = null;

  // Opt-in local unnamed face prints: only runs when the owner turned on vision.faces for this
  // project. Strictly local Apple Vision on this Mac, no names, never reads held media or ranges.
  async function faces(job) {
    if (store.settingOf(job.project, 'vision.faces') !== true) {
      return { status: 'skipped', note: 'vision.faces is off for this project' };
    }
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const src = sourceFile(job.project, asset.id);
    const served = asset.media?.serve;
    const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
    const big = asset.type === 'video' && Math.max(asset.width ?? 0, asset.height ?? 0) > VISION_PROXY_ABOVE;
    const file = asset.type === 'image' ? src : big && proxied ? served : AV_READS.has(path.extname(src).toLowerCase()) || !served ? src : served;
    if (file === src) await checkInput(src, asset.type === 'image' ? 'image' : 'video');
    const tolerance = asset.type === 'video' ? VISION_TOLERANCE : 0;
    const out = await extractor.faces(file, { every: 1, size: 768, tolerance, onProgress: progress(job) });
    const kept = (out.frames ?? []).filter((fr) => {
      if (!Array.isArray(hold)) return true;
      const t = Number(fr?.t ?? 0);
      return !overlaps(Math.max(0, t - 0.5), t + 0.5, hold);
    });
    const env = await actor('faces', 'Vision local unnamed faces');
    const run = store.startRun(env, job.project, { asset: asset.id, params: { every_s: 1, size: 768, dims: out.dims ?? 128, local_only: true } });
    const count = kept.reduce((acc, fr) => acc + (Array.isArray(fr.faces) ? fr.faces.length : 0), 0);
    store.observe(run, [{
      name: 'vision.faces',
      value: { frames: kept, count, dims: out.dims ?? 128, local_only: true },
      text: count > 0 ? `${count} unnamed faces` : '',
    }]);
    return { note: `${count} unnamed face detections across ${kept.length} frames${missed(out)}` };
  }

  // Opt-in local 512-d AuraFace/ArcFace face re-ID via onnxruntime CoreML EP (strictly local,
  // strictly unnamed, preserves earlier Apple Vision vision.faces runs for side-by-side comparison).
  async function facesReid(job) {
    if (store.settingOf(job.project, 'vision.faces') !== true) {
      return { status: 'skipped', note: 'vision.faces is off for this project' };
    }
    const modelsDir = finerFacesDir(dataDir);
    if (!finerFacesHere(dataDir)) return { status: 'skipped', note: `${NO_FINER_FACES}: cut0 doctor says which files go where` };
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const src = sourceFile(job.project, asset.id);
    const served = asset.media?.serve;
    const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
    if (asset.type === 'image') await checkInput(src, 'image');
    const file = asset.type === 'image' ? await stillFile(asset, src) : (proxied && fs.existsSync(served) ? served : src);
    if (asset.type !== 'image' && file === src) await checkInput(src, 'video');

    let timestamps = null;
    if (asset.type === 'video') {
      const tsSet = new Set();
      const [vfObs] = store.listObservations({ project: job.project, asset: asset.id, name: 'vision.frames', full: true });
      const [fObs] = store.listObservations({ project: job.project, asset: asset.id, name: 'vision.faces', full: true });
      for (const fr of vfObs?.value?.frames ?? []) {
        const t = Number(fr?.t);
        if (Number.isFinite(t) && t >= 0) tsSet.add(round6(t));
      }
      for (const fr of fObs?.value?.frames ?? []) {
        const t = Number(fr?.t);
        if (Number.isFinite(t) && t >= 0) tsSet.add(round6(t));
      }
      if (tsSet.size) {
        timestamps = [...tsSet].sort((a, b) => a - b).filter((t) => {
          if (!Array.isArray(hold)) return true;
          return !overlaps(Math.max(0, t - 0.5), t + 0.5, hold);
        });
      }
    }

    const out = await extractor.facesReid(file, {
      timestamps,
      step: 1.0,
      maxFrames: 90,
      isImage: asset.type === 'image',
      modelsDir,
    });
    const kept = (out.frames ?? []).filter((fr) => {
      if (!Array.isArray(hold)) return true;
      const t = Number(fr?.t ?? 0);
      return !overlaps(Math.max(0, t - 0.5), t + 0.5, hold);
    });
    if (!reidMeta) {
      try { reidMeta = await extractor.facesReidInfo(modelsDir); } catch { reidMeta = { model: 'auraface-v1', onnxruntime: 'unknown', providers: [] }; }
    }
    const ver = `auraface-v1; onnxruntime ${reidMeta?.onnxruntime ?? 'local'} (${(reidMeta?.providers ?? ['CPU'])[0]})`;
    const env = extractorActor('faces-reid', 'AuraFace-v1 ONNX 512-d', ver);
    const run = store.startRun(env, job.project, {
      asset: asset.id,
      params: { model: 'auraface-v1', dim: 512, detector: 'scrfd_10g_bnkps', local_only: true, sampled: out.sampled ?? kept.length },
    });
    const count = kept.reduce((acc, fr) => acc + (Array.isArray(fr.faces) ? fr.faces.length : 0), 0);
    store.observe(run, [{
      name: 'vision.faces_reid',
      value: { model: 'auraface-v1', dim: 512, frames: kept, count, local_only: true },
      text: count > 0 ? `${count} unnamed faces` : '',
    }]);
    return { note: `${count} unnamed 512-d face detections across ${kept.length} frames (${out.ms ?? '?'} ms)` };
  }

  return { faces, facesReid };
}
