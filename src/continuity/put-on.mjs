// What was put on the footage a version uses, before it came here: subtitles, a title, a logo, bars (clip-marks-told.mjs).
// For the agent that saves the version, once for each clip and each thing on it, with the shots that show it. It is said and
// no fault: whether it should be there is for the person.
import { underHold } from '../holds.mjs';
import { MARKS, marksTold } from '../clip-marks-told.mjs';
import { rangeEntry } from './context.mjs';

export function putOnItsClips({ uses, isOwner, helpers, ctx, sceneNameOf }) {
  const out = new Map(); const records = new Map();
  for (const { it, target } of uses) {
    if (!target || !it.asset || it.enabled === false || it.kind === 'gap' || it.kind === 'transition' || !it.sourceIn || !it.sourceOut || (!isOwner && it.held)) continue;
    if (!records.has(it.asset)) { const row = helpers.latestAssetObs(it.asset, MARKS)[0]; records.set(it.asset, row ? underHold({ name: MARKS, value: row.value }, isOwner ? null : ctx.mergedHoldOf(it.asset))?.value ?? null : null); }
    const place = rangeEntry(it, sceneNameOf);
    for (const x of marksTold(records.get(it.asset), { within: [it.sourceIn.toNumber(), it.sourceOut.toNumber()], put: true }) ?? []) {
      const key = `${it.asset} ${x.what} ${x.where ?? ''} ${x.in_s}`; const was = out.get(key); const shot = { shot: place.shot, scene: place.scene, part_in_s: place.part_in_s, film_in_s: place.film_in_s };
      if (was) was.shots.push(shot); else out.set(key, { asset: it.asset, ...x, shots: [shot] });
    }
  }
  return [...out.values()];
}
