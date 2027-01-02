// The time each clip of a film has by the clock of its camera as it was put right (clock-said.mjs), and how it is written down.
import { extractorActor } from './refusal.mjs';
import { photoTimes } from './clock-photos.mjs';
import { clocksStanding, correctionOf, filesSaid, movedOn } from './clock-said.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { timesOf, timesSteps } from './footage/together.mjs';
import { inSteps } from './kept-over.mjs';
import { turn } from './turns.mjs';

const DAY_S = 86400;
const LOOSE_S = 2; // a line that moved by less is the same
export const ACTOR = extractorActor('clock', 'cut0 clock', '1');
// The record each file should have as its newest, where that is another than it has: [{ about, name, value }]. Of the photos once the films have theirs.
export function timesToWrite(store, project, { photos = false, now = Date.now() } = {}) {
  const standing = clocksStanding(store, project); const out = []; const files = filesSaid(store, project); const list = files.filter((f) => f.own && (f.type === 'image') === photos); if (!list.length) return out;
  const pictures = photos ? photoTimes(files, new Map(timesOf(store, project, projectClipProfiles(store, project, OWNER_READER), OWNER_READER, true).items.flatMap((x) => x.files.map((y) => [y.asset.id, { start: x.start, dur: x.dur }]))), (f) => correctionOf(standing, f)) : null;
  for (const f of list) {
    const c = photos ? pictures.get(f.asset) : correctionOf(standing, f); const time = photos ? c?.time : c && movedOn(f.own.time, c.add_s);
    // A clip that comes from tomorrow was not filmed with the clock as it stood then.
    if (time && (c.rests === 'person' || Date.parse(time) <= now + DAY_S * 1000)) {
      const was = f.now?.said ? f.now : null; if (was && was.rests === c.rests && Math.abs(Date.parse(was.time) - Date.parse(time)) <= LOOSE_S * 1000) continue;
      out.push({ name: 'meta.taken', about: { asset: f.asset }, value: { time, day: time.slice(0, 10), said: f.own, moved_s: Math.round(c.moved_s ?? c.add_s), rests: c.rests } });
    } else if (f.now?.said && f.now.time !== (f.own.from === 'meta.taken' ? f.own.time : null)) out.push({ name: 'meta.taken', about: { asset: f.asset }, value: f.own.from === 'meta.taken' ? { time: f.own.time, day: f.own.day ?? f.own.time.slice(0, 10), said: f.own } : { time: null, day: null, said: f.own } });
  }
  return out;
}
// Writes them down. Gives how many. The photos go by where the clips are then, which takes seconds to work out in a large film: others are answered in between.
export async function writeTimes(store, project) {
  const write = (photos) => { const list = timesToWrite(store, project, { photos }); if (list.length) store.atomic(() => store.observe(store.startRun(ACTOR, project, { params: { clips: list.length } }), list)); return list.length; };
  await turn(); const films = write(false); await turn(); if (!filesSaid(store, project).some((f) => f.own && f.type === 'image')) return films;
  await inSteps(timesSteps(store, project, projectClipProfiles(store, project, OWNER_READER), OWNER_READER, true)); return films + write(true);
}
