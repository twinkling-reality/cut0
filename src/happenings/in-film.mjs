// Which happenings are in the film as it plays now: how many of their clips, and the name of the newest cut they were
// sent as this reader may know it. So one sees what of the days has no place in the film yet.
import { groupsOf } from '../happenings.mjs';
import { filmUsesByAsset } from '../moments.mjs';
import { readSentLedger } from '../sent-films.mjs';

export function inFilm(store, project, reader, happenings) {
  const uses = filmUsesByAsset(store, project, reader); if (!uses.size) return happenings;
  const files = new Map(groupsOf(store, project).items.map((x) => [x.id, x.files])); let cut = 'the film';
  try { cut = readSentLedger(store, project, { reader, words: false }).current ?? cut; } catch { /* no cut was sent */ }
  return happenings.map((h) => { const n = h.clips.filter((c) => (files.get(c.asset) ?? [c.asset]).some((f) => uses.has(f))).length; return n ? Object.defineProperty({ ...h, used: [cut], in_film: n }, 'raw', { value: h.raw }) : h; });
}
