// The shots inside a clip: where one ends and the next begins (clip-read.mjs), for footage that is already edited. A
// clip that is one shot from end to end says so. And what was put on it before: words, a logo, bars (clip-marks-read.mjs).
// Both run behind the first look at a clip and nothing waits for them. A clip that its camera wrote is one shot and has
// nothing on it, so neither looks for anything in it. data.whose: it was searched before, and only that is asked (backfill.mjs).
import { ASKED } from '../asked.mjs';
import { HELD } from '../common.mjs';
import { SHOTS, clipShots } from '../../clip-cuts.mjs';
import { none } from '../../clip-marks-read.mjs';
import { cameraClip } from '../../clip-read.mjs';
import { MARKS, MARK_WORDS, markWords, marksTold } from '../../clip-marks-told.mjs';
import { seconds } from '../../time.mjs';

// How a clip's file is read by both.
const about = (asset) => ({ width: asset.width, height: asset.height, duration: asset.duration, rate: asset.rate ? seconds(asset.rate).toNumber() : null, stream: Number.isInteger(asset.plan?.video) ? asset.plan.video : 0 });

export function createShotsHandlers(ctx) {
  const { store, extractor, actor, progress, sourceFile, clip } = ctx;
  const by = (kind, own) => { const name = own ? 'probe' : kind; return actor(name, ASKED[kind]().tools[name]); };

  async function shots(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    if (asset.type !== 'video') return { status: 'skipped', note: 'not a video' };
    const file = sourceFile(job.project, asset.id);
    const own = await cameraClip(file, about(asset)); if (!own && job.data?.whose) return { status: 'skipped', note: 'another program wrote this file after its camera: what was found in it before stays' };
    const found = own ?? await extractor.shots(file, { ...about(asset), onProgress: progress(job) });
    const value = clip(SHOTS, found, hold);
    const n = value.changes.length;
    store.observe(store.startRun(await by('shots', own), job.project, { asset: asset.id, params: ASKED.shots().params }), [{ name: SHOTS, value }]);
    return { note: n ? `${n} ${n === 1 ? 'place' : 'places'} where one shot ends` : own ? 'one shot, as its camera wrote it' : 'one shot' };
  }

  async function marks(job) {
    const asset = store.getAsset(job.ref);
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    if (asset.type !== 'video') return { status: 'skipped', note: 'not a video' };
    const file = sourceFile(job.project, asset.id);
    const own = await cameraClip(file, about(asset)); const { words, ...found } = own ? none() : await extractor.marks(file, { ...about(asset), shots: clipShots(store.db, job.project, asset.id), onProgress: progress(job) });
    const value = clip(MARKS, found, hold); const lines = clip(MARK_WORDS, { lines: words }, hold);
    // What the words say is private to the owner until they share it; that there are words is not.
    store.observe(store.startRun(await by('marks', own), job.project, { asset: asset.id, params: ASKED.marks().params }), [{ name: MARKS, value }, ...(lines.lines.length ? [{ name: MARK_WORDS, value: lines, class: 'P' }] : [])]);
    return { note: marksTold(value, { put: true }).map(markWords).join(', ') || (own ? 'nothing was put on it, as its camera wrote it' : 'nothing was put on it') };
  }
  return { shots, marks };
}
