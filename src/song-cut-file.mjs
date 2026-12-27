// The sound file of a song as src/song-cut.mjs hears it, with nothing in it that is held back: those seconds are silent before
// anything listens, and no way may play them.
import { withQos } from './media.mjs';
import { heardOf, waysTo } from './song-cut.mjs';
import { samplesOf } from './song-cut-signal.mjs';

export const RATE = 48000; const FADES_S = 0.03; // of a hold: how much of what is beside it is not heard either
// Somebody waits for it, and a thread does not know the level its caller runs at: so it says its own.
// hold: [[from_s, to_s]]. known: what cut0 has measured of it, as heardOf takes it.
export async function hearFile(file, { hold = [], known = {} } = {}) {
  const channels = await withQos('nice', () => samplesOf(file, { rate: RATE })); const without = hold.map(([a, b]) => [a - FADES_S, b + FADES_S]);
  for (const [a, b] of without) for (const c of channels) c.fill(0, Math.max(0, Math.floor(a * RATE)), Math.ceil(b * RATE));
  const song = heardOf(channels, RATE, known); song.silenced = without; return { channels, song, without };
}
// The ways to the first of several asks that can be had with joins that should not be heard; where none can, to the one that is least likely heard; [] where
// nothing can. late: by how much it comes in later, told again with each way. keep: seconds of the song that have to be heard, not stretches.
const SURE = 0.2;
export function firstWays(song, asks, without = []) {
  const [from, to] = [Math.max(0, song.first_s), song.over_s]; let best = []; let least = Infinity;
  for (const ask of asks) {
    const keep = (ask.keep ?? []).map((t) => [Math.max(from, t - 0.3), Math.min(to, t + 0.3)]).filter(([a, b]) => b > a);
    const { ways, none } = waysTo(song, { ...ask, keep, without }); if (none || !ways.length) continue;
    const heard = Math.min(...ways.map((w) => w.heard)); if (heard < least - 0.05) { least = heard; best = ask.late ? ways.map((w) => ({ ...w, late: ask.late })) : ways; } if (least <= SURE) break;
  }
  return best;
}
