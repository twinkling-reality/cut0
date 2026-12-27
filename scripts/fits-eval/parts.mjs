// The measure in several processes side by side (fits-eval.mjs --parts): which of them asks what, and one answer made of theirs. The
// rows stand in it in the order in which one process alone would have asked, so that how many there were changes no number.

// Whole worlds go to one part, since the first question in a world takes longest. The shots of the second run are dealt out one by one.
export const isMine = (n, { part, parts }) => n % parts === part;

// list: of each part { film, lost, rows: [[way, rows]], seconds: [[way, rows]], signs: [rows], kinds, has_fits }, each row with its turn (`at`), and those
// of a question with the processor's time it took (`ms`, `fresh` where it was the first of its world) and where it broke. Null where the
// parts did not read the same film.
export function together(list) {
  const film = JSON.stringify(list[0].film); if (list.some((x) => JSON.stringify(x.film) !== film)) return null;
  const of = (key) => { const all = new Map(); for (const x of list) for (const [way, rows] of x[key]) all.set(way, [...(all.get(way) ?? []), ...rows]); for (const rows of all.values()) rows.sort((a, b) => a.at - b.at); return [...all]; };
  const rows = of('rows'); const seconds = of('seconds'); const last = ([way]) => (way === 'a guess' ? 1 : 0);
  const asked = rows.map(([way, all]) => { const timed = all.filter((r) => typeof r.ms === 'number'); return [way, { cpu: timed.filter((r) => !r.fresh).map((r) => r.ms), first: timed.filter((r) => r.fresh).map((r) => r.ms), where: all.find((r) => r.where)?.where ?? null }]; });
  return { film: list[0].film, lost: Math.max(...list.map((x) => x.lost)), rows, asked, seconds: seconds.sort((a, b) => last(a) - last(b)), signs: list.flatMap((x) => x.signs ?? []).sort((a, b) => a.at - b.at), kinds: list[0].kinds, has_fits: list[0].has_fits };
}
