// What moves in a clip, ten times a second, and where people and faces are, five times a second: what clip-events.mjs
// tells from it is right to about a tenth of a second, where the look of once a second is right to half of one. It runs
// once behind the first look at a new clip, and nothing waits for it. A clip that came in before is followed when somebody
// asks for it (reanalyseLayer 'follow'), never by itself. No picture is kept, and who anybody is is not told.
import path from 'node:path';
import { checkInput } from '../../media.mjs';
import { FOLLOW } from '../../clip-tracks.mjs';
import { AV_READS, HELD, VISION_PROXY_ABOVE } from '../common.mjs';

export function createFollow(ctx) {
  const { store, extractor, actor, progress, sourceFile, failedBefore, clip } = ctx;
  return async function follow(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    if (asset.type !== 'video') return { status: 'skipped', note: 'not a video' };
    const src = sourceFile(job.project, asset.id);
    const served = asset.media?.serve;
    // As the look of once a second (vision.mjs): a big picture is read from its small copy, where that is one of its own.
    const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
    const big = Math.max(asset.width ?? 0, asset.height ?? 0) > VISION_PROXY_ABOVE;
    const opens = AV_READS.has(path.extname(src).toLowerCase());
    const file = big && proxied ? served : opens || !served ? src : served;
    if (file === src && !opens) failedBefore('proxy', job);
    if (file === src) await checkInput(src, 'video');
    const { looked, wall_s: took, ...found } = await extractor.follow(file, { skip: Array.isArray(hold) ? hold : [], onProgress: progress(job) });
    const run = store.startRun(await actor('follow', 'cut0 follow, Vision'), job.project, { asset: asset.id, params: { step_s: found.step, size: 640, read: file === src ? 'source' : 'proxy' } });
    store.observe(run, [{ name: FOLLOW, value: clip(FOLLOW, found, hold) }]);
    // A movie that breaks off is followed as far as it can be read, and that is said.
    const until = found.moves?.at(-1)?.[0] ?? 0; const long = Number(asset.duration) || 0; const held = Array.isArray(hold) && hold.some(([a, b]) => a <= until + 1 && b >= long - 1);
    return { note: `${looked} looks in ${took ?? '?'} s${long - until > 1 && !held ? `; its pictures could be read up to ${until} of ${long} s` : ''}` };
  };
}
