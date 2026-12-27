// A piece of a clip somebody edited before that runs a few frames into the next shot of that clip, or begins a few
// frames before the shot it plays: a flash of another scene at a cut. One that plays over a cut of its clip on purpose, with
// much of it on both sides, is not said (clip-cuts.mjs says which is which). Of a clip that is not read yet for where its
// shots end nothing is said but that.
import { round6 } from '../records.mjs';
import { overlaps, underHold } from '../holds.mjs';
import { formatClock } from '../clock.mjs';
import { SHOTS, atItsEnds, clipShots, endWords } from '../clip-cuts.mjs';
import { projectFrameRate } from '../frame-rate.mjs';
import { createProjectContext } from '../timeline-expand.mjs';
import { FALLBACK_VIDEO_RATE, rangeEntry } from './context.mjs';

const AGENT = { owner: false, seen: (_, cls) => cls === 'D', shown: () => true };

// What is to be said of one piece, or null. The same length of its shot is left out where it lies in what is held back.
function endsOf(record, piece, hold) {
  const x = atItsEnds(record, piece);
  if (!x?.ends.length) return null;
  const { same_length: same, over: _over, ...told } = x;
  if (same && !(Array.isArray(hold) && overlaps(same.in_s, same.out_s, hold))) told.same_length = same;
  return told;
}

// The clips whose shots are still to be read, asked once for all the versions of one read.
const waitingFor = (store, project) => new Set(store.db.prepare("SELECT ref FROM main.jobs WHERE kind = 'shots' AND project = ? AND status IN ('queued', 'running')").all(project).map((j) => j.ref));

export function checkShotEnds({ uses, isOwner, helpers, ctx, sceneNameOf, timelineRate, store, project }) {
  const shot_ends = []; const unread = new Map(); let usual = null;
  for (const { it, target } of uses) {
    if (!target || !it.asset || it.enabled === false || it.kind === 'gap' || it.kind === 'transition' || !it.sourceIn || !it.sourceOut || (!isOwner && it.held)) continue;
    if (ctx.assetOf(it.asset)?.type !== 'video') continue;
    const hold = isOwner ? null : ctx.mergedHoldOf(it.asset); const row = helpers.latestAssetObs(it.asset, SHOTS)[0];
    const record = row ? underHold({ name: SHOTS, value: row.value }, hold)?.value ?? null : null;
    if (!row) { if (!unread.has(it.asset)) unread.set(it.asset, (helpers.shotsWaiting ??= waitingFor(store, project)).has(it.asset)); continue; }
    // Frames are the film's: those of the project it lies in, else, since a list of ranges says no rate, those most of the
    // film's footage has. A piece that ends a part of one frame late shows nothing of the next shot.
    const rate = (it.sequence && it.rate ? it.rate : (usual ??= projectFrameRate(store, project)?.rate ?? it.rate ?? timelineRate ?? FALLBACK_VIDEO_RATE)).toNumber();
    const told = endsOf(record, { in_s: it.sourceIn.toNumber(), out_s: it.sourceOut.toNumber(), film_s: it.end.sub(it.at).toNumber(), film_rate: rate }, hold);
    if (!told) continue;
    const place = rangeEntry(it, sceneNameOf); const first = told.ends[0]; const at = (from) => (from === null || from === undefined ? null : round6(from + first.from_frame / rate));
    shot_ends.push({
      ...place, film_at_s: at(place.film_in_s), ...(place.part_in_s !== undefined ? { part_at_s: at(place.part_in_s) } : {}),
      frames: told.ends.reduce((n, e) => n + e.frames, 0), detail: told, message: `This shot ${endWords(told)}.`,
    });
  }
  // Of so many of its clips it is not known: waiting, they are being read; and those cut0 cannot read, or was not asked to.
  const waiting = [...unread.values()].filter(Boolean).length;
  return { shot_ends, shots_unread: { waiting, not_read: unread.size - waiting } };
}

// The same of a film made from lists (cut0 kit), whose shots are no version of cut0's (sent-films.mjs readSentFilmTimeline):
// { found: [{ shot, part, film_at_s, ends, use, same_length?, line }], unread: how many of its clips are not read yet, line }.
// It goes to the agent that made the film, so what is held back from agents is not in it.
export function shotEndsInFilm(store, project, tl) {
  const shots = (tl?.shots ?? []).filter((s) => s.asset && s.kind === 'pic' && s.src_out_s > s.src_in_s);
  if (!shots.length) return { found: [], unread: 0, line: null };
  const ctx = createProjectContext(store, project, AGENT); const records = new Map(); const unread = new Set(); const found = [];
  const recordOf = (asset) => {
    if (!records.has(asset)) {
      const own = [asset, ctx.canonicalAsset(asset), ...ctx.aliasesOf(asset)].map((id) => clipShots(store.db, project, id)).find(Boolean) ?? null;
      records.set(asset, { own, hold: ctx.mergedHoldOf(asset) });
    }
    return records.get(asset);
  };
  for (const s of shots) {
    if (ctx.assetOf(s.asset)?.type !== 'video') continue;
    const { own, hold } = recordOf(s.asset);
    if (hold === true || (Array.isArray(hold) && overlaps(s.src_in_s, s.src_out_s, hold))) continue;
    if (!own) { unread.add(s.asset); continue; }
    const x = endsOf(underHold({ name: SHOTS, value: own }, hold)?.value ?? null, { in_s: s.src_in_s, out_s: s.src_out_s, film_s: s.duration_s, film_rate: tl.fps }, hold);
    if (x) found.push({ shot: s.index, part: s.part, film_at_s: round6(s.film_in_s + x.ends[0].from_frame / tl.fps), ...x, line: `shot ${s.index} (${s.part}, ${formatClock(s.film_in_s)}) ${endWords(x, { short: true })}` });
  }
  const line = [
    found.length ? `${found.length === 1 ? 'One piece has' : `${found.length} pieces have`} a few frames of another shot of the same clip (times and frames of the clip): ${found.map((x) => x.line).join('; ')}.` : null,
    unread.size ? `Where the shots end inside ${unread.size === 1 ? 'one clip' : `${unread.size} clips`} of it is not read yet.` : null,
  ].filter(Boolean).join(' ');
  return { found, unread: unread.size, line: line || null };
}
