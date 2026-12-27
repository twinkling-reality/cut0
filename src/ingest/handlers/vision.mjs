// Visual analysis handlers: Apple Vision frame analysis, ffmpeg motion/YDIF, and frame prints.
import path from 'node:path';
import { checkInput } from '../../media.mjs';
import {
  HELD, AV_READS, VISION_TOLERANCE, VISION_PROXY_ABOVE, isLivePhotoClip, missed, topLabels,
} from '../common.mjs';

export function createVisionHandlers(ctx, frames) {
  const { store, extractor, actor, progress, sourceFile, failedBefore, clip } = ctx;

  async function motion(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const file = sourceFile(job.project, asset.id);
    const out = await extractor.motion(file, { duration: asset.duration, key: `${asset.id}-${job.id}-motion`, interlaced: !!asset.plan?.interlaced, onProgress: progress(job), stream: Number.isInteger(asset.plan?.video) ? asset.plan.video : 0 });
    const env = await actor('motion', 'ffmpeg signalstats YDIF');
    const run = store.startRun(env, job.project, { asset: asset.id, params: { scale: 320, deinterlace: asset.plan?.interlaced ? 'bwdif send_field' : null, held_rule: 'under 15% of the median of 4 frames each side, median 1.0 or more, alone within 2 frames' } });
    const ydif = clip('motion.ydif', { times: out.times, values: out.ydif, unit: 'mean luma change from the frame before, 8-bit' }, hold);
    const stutter = clip('motion.held', { count: out.held.length, frames: out.held }, hold);
    const sorted = [...ydif.values].slice(1).sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    store.observe(run, [
      { name: 'motion.ydif', value: ydif },
      { name: 'motion.held', value: stutter, text: stutter.count ? `held frame stutter ${stutter.count}` : '' },
      ...(hold ? [] : [{ name: 'motion.summary', value: { frames: ydif.values.length, median } }]),
    ]);
    return { note: `${ydif.values.length} frames, ${stutter.count} held` };
  }

  async function vision(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const src = sourceFile(job.project, asset.id);
    const served = asset.media?.serve;
    // A transcoded proxy is read instead of a source over 2560 pixels: Vision looks at 512 anyway.
    const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
    const big = asset.type === 'video' && Math.max(asset.width ?? 0, asset.height ?? 0) > VISION_PROXY_ABOVE;
    const file = asset.type === 'image' ? src : big && proxied ? served : AV_READS.has(path.extname(src).toLowerCase()) || !served ? src : served;
    // A container AVFoundation does not open is read from its proxy: with none made, the proxy's
    // failure is this one's.
    if (file === src && asset.type === 'video' && !AV_READS.has(path.extname(src).toLowerCase())) failedBefore('proxy', job);
    // Vision reads through AVFoundation or ImageIO, not FFmpeg: the file passes the same format check first.
    if (file === src) await checkInput(src, asset.type === 'image' ? 'image' : 'video');
    const livePhoto = isLivePhotoClip(asset, src);
    const every = livePhoto ? 0.2 : 1;
    const tolerance = asset.type === 'video' ? (livePhoto ? 0.05 : VISION_TOLERANCE) : 0;
    const out = await extractor.vision(file, { every, size: 512, tolerance, onProgress: progress(job) });
    out.frames = clip('vision.frames', { frames: out.frames }, hold).frames;
    const env = await actor('vision', 'Vision');
    const run = store.startRun(env, job.project, { asset: asset.id, params: { every_s: every, size: 512, label_floor: 0.3, tolerance_s: tolerance, read: file === src ? 'source' : 'proxy', ...(livePhoto ? { live_photo: true, motion_preserved: true } : {}) } });
    const visFrames = out.frames;
    const labels = topLabels(visFrames.map((f) => ({ top: f.labels ?? [], d: 1 })));
    const people = visFrames.map((f) => f.people ?? 0);
    const items = [
      {
        name: 'vision.frames',
        value: {
          frames: visFrames.map(({
            t, labels: l, people: p, faces, aesthetics, utility, change, moves, grow,
            face_boxes, human_boxes, saliency, quality,
          }) => ({
            t, labels: l, people: p, faces, aesthetics, utility, change, moves, grow,
            ...(Array.isArray(face_boxes) && face_boxes.length ? { face_boxes } : {}),
            ...(Array.isArray(human_boxes) && human_boxes.length ? { human_boxes } : {}),
            ...(Array.isArray(saliency) ? { saliency } : {}),
            ...(quality && typeof quality === 'object' ? { quality } : {}),
          })),
        },
      },
      { name: 'vision.labels', value: { labels }, text: labels.map((l) => l[0].replace(/_/g, ' ')).join(' ') },
      { name: 'vision.people', value: { max: Math.max(0, ...people), frames_with_people: people.filter((p) => p > 0).length, frames: people.length }, text: Math.max(0, ...people) > 0 ? 'people' : '' },
    ];
    store.observe(run, items);
    return { note: `${visFrames.length} frames, ${out.ms_per_frame ?? '?'} ms a frame${missed(out)}` };
  }

  const prints = async (job) => frames.printsJob(job, { actor, progress: progress(job), failedBefore });

  return { motion, vision, prints };
}
