// Visual analysis handlers: Apple Vision frame analysis, ffmpeg motion/YDIF, and frame prints.
import path from 'node:path';
import { DAMAGE, damageOf, damageShort, damagedIn } from '../../damaged.mjs';
import { checkInput } from '../../media.mjs';
import { ASKED, seenFile } from '../asked.mjs';
import { HELD, AV_READS, missed, topLabels } from '../common.mjs';

export function createVisionHandlers(ctx, frames) {
  const { store, extractor, actor, progress, sourceFile, failedBefore, clip } = ctx;

  async function motion(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const file = sourceFile(job.project, asset.id);
    const out = await extractor.motion(file, { duration: asset.duration, key: `${asset.id}-${job.id}-motion`, interlaced: !!asset.plan?.interlaced, onProgress: progress(job), stream: Number.isInteger(asset.plan?.video) ? asset.plan.video : 0 });
    const damage = await damageOf(file, asset, out.times);
    const { tool, params } = ASKED.motion(asset);
    const run = store.startRun(await actor('motion', tool), job.project, { asset: asset.id, params });
    const ydif = clip('motion.ydif', { times: out.times, values: out.ydif, unit: 'mean luma change from the frame before, 8-bit' }, hold);
    const stutter = clip('motion.held', { count: out.held.length, frames: out.held }, hold);
    const sorted = [...ydif.values].slice(1).sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    store.observe(run, [
      { name: 'motion.ydif', value: ydif },
      { name: 'motion.held', value: stutter, text: stutter.count ? `held frame stutter ${stutter.count}` : '' },
      ...(hold ? [] : [{ name: 'motion.summary', value: { frames: ydif.values.length, median } }]),
      // Seconds without a picture, or that there are none any more (damaged.mjs).
      ...(damage || damagedIn(store, job.project).get(asset.id)?.spans ? [{ name: DAMAGE, value: damage ?? { spans: [] } }] : []),
    ]);
    return { note: `${ydif.values.length} frames, ${stutter.count} held${damage ? `; ${damageShort(damage)}` : ''}` };
  }

  async function vision(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const src = sourceFile(job.project, asset.id);
    // A transcoded proxy is read instead of a source over 2560 pixels: Vision looks at 512 anyway.
    const file = seenFile(asset, src);
    // A container AVFoundation does not open is read from its proxy: with none made, the proxy's
    // failure is this one's.
    if (file === src && asset.type === 'video' && !AV_READS.has(path.extname(src).toLowerCase())) failedBefore('proxy', job);
    // Vision reads through AVFoundation or ImageIO, not FFmpeg: the file passes the same format check first.
    if (file === src) await checkInput(src, asset.type === 'image' ? 'image' : 'video');
    const { tool, params } = ASKED.vision(asset, src);
    const out = await extractor.vision(file, { every: params.every_s, size: params.size, tolerance: params.tolerance_s, onProgress: progress(job) });
    out.frames = clip('vision.frames', { frames: out.frames }, hold).frames;
    const run = store.startRun(await actor('vision', tool), job.project, { asset: asset.id, params });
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
