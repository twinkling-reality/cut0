// Which face says what is said (speech-faces.mjs), measured once a clip's speech and its faces are both known: it comes
// after whichever of the two steps ends last. Only where the owner has faces looked for, and only the turns of speech in
// which a face was seen. What it finds has no name: a time and a place in the picture.
import path from 'node:path';
import { overlaps } from '../../holds.mjs';
import { toRange } from '../../records.mjs';
import { speakingFaces } from '../../speech-faces.mjs';
import { ASKED } from '../asked.mjs';
import { AV_READS } from '../common.mjs';

// here(clip): its playback copy is wanted, and made again where it was put away.
export function createMouths(ctx, { here = async () => {} } = {}) {
  const { store, extractor, actor, sourceFile, soundFor, log } = ctx;

  async function look({ project, ref }) {
    if (store.settingOf(project, 'vision.faces') !== true) return;
    const asset = store.getAsset(ref);
    const hold = store.heldOf(ref);
    if (asset?.type !== 'video' || hold === true) return;
    const of = (name) => store.listObservations({ project, asset: ref, name, full: true });
    const free = (a, b) => !Array.isArray(hold) || !overlaps(a, b, hold);
    const [faces] = of('vision.faces');
    const seen = (faces?.value?.frames ?? []).filter((f) => f.faces?.length).map((f) => Number(f.t));
    const turns = of('speech.turn').map((r) => ({ id: r.id, in_s: r.about.in_s, out_s: r.about.out_s, speaker: r.value.speaker })).filter((r) => free(r.in_s, r.out_s) && seen.some((t) => t > r.in_s - 1 && t < r.out_s + 1));
    if (!turns.length) return;
    // Measured already, of these faces and this speech.
    const from = [faces.id, ...turns.map((t) => t.id)];
    if (of('speech.face').some((x) => from.every((id) => (x.derived_from ?? []).includes(id)))) return;
    if ((await ctx.readBefore('speech-face', { project, ref }))?.write()) return;
    await here(ref);
    const src = sourceFile(project, ref);
    const served = asset.media?.serve;
    const file = served && served !== src && asset.media?.proxy && !asset.media?.remux ? served : AV_READS.has(path.extname(src).toLowerCase()) || !served ? src : served;
    const { index: stream } = await soundFor(asset, src);
    if (stream === null) return;
    const found = await speakingFaces(extractor, { file, sound: src, stream, turns: turns.map(({ id: _id, ...t }) => t) });
    if (!found.length) return;
    const { tool, params } = ASKED['speech-face']();
    const run = store.startRun(await actor('speech-face', tool), project, { asset: ref, params });
    store.observe(run, found.map(({ in_s, out_s, ...value }) => {
      const r = toRange(asset, in_s, out_s);
      return { name: 'speech.face', about: { asset: ref, in: r.in.toString(), out: r.out.toString() }, value, class: 'P', derived: from };
    }));
  }
  // After a step. What the step did stands, also where this cannot be measured.
  async function mouths(job) {
    try { await look(job); } catch (e) {
      if (e?.name === 'AbortError') throw e;
      log(`who is speaking in ${job.ref} could not be measured: ${String(e?.message ?? e).split('\n')[0]}`);
    }
  }
  const andMouths = (step) => async (job) => {
    const out = await step(job);
    if (out?.status !== 'skipped') await mouths(job);
    return out;
  };
  return { mouths, andMouths };
}
