// A clip that stands three times or more within a few seconds of a cut, with other shots between: whoever watches sees the same picture come back
// before it was away. It is said before a cut is laid (before-laid.mjs) and in the list of what is wrong with it (problems.mjs), and stops nothing.
//
//   comesAgain(shots, one)   shots: [{ asset, at_s, why, n, placed }], placed false where nobody knows when it plays, one(id): the clip a file is of
//                            -> [{ clip, at: [{ shot, at_s, name? }], over_s }], the first of them first
//
// Pieces of a clip that follow one another are one stand, wherever they are cut. Once more after another shot is a cutaway and as good as every
// film has them, so it takes three. What comes back later, such as a refrain, is far away, and a return that its own why says is meant counts for none.
export const AGAIN_WITHIN_S = 6; const TIMES = 3;
const MEANT = /\b(?:split|in (?:two|three|\d+) (?:parts|pieces|halves)|inter-?cut\w*|cross-?cut\w*|parallel|back to|(?:comes?|goes|cut|cuts|cutting) back|returns?|returning|refrain|repeat(?:s|ed)?|on purpose|meant to|deliberate\w*|meanwhile)\b/i;
export function comesAgain(shots, one = (id) => id) {
  const list = shots.filter((s) => s.asset && Number.isFinite(s.at_s) && s.placed !== false).sort((a, b) => a.at_s - b.at_s); const stands = new Map(); let was = null;
  for (const s of list) { const clip = one(s.asset); if (clip !== was && (!stands.has(clip) || !MEANT.test(s.why ?? ''))) stands.set(clip, [...(stands.get(clip) ?? []), s]); was = clip; }
  const out = [];
  for (const [clip, l] of stands) {
    let run = null;
    for (let i = TIMES - 1; i < l.length; i++) {
      if (l[i].at_s - l[i - TIMES + 1].at_s > AGAIN_WITHIN_S) continue;
      if (run && i - TIMES + 1 <= run.to) { run.to = i; run.at.push(l[i]); } else out.push(run = { clip, to: i, at: l.slice(i - TIMES + 1, i + 1) });
    }
  }
  return out.map(({ clip, at }) => ({ clip, at: at.map((s) => ({ shot: s.n ?? null, at_s: s.at_s, ...(s.name ? { name: s.name } : {}), ...(s.part ? { part: s.part } : {}) })), over_s: Math.round((at.at(-1).at_s - at[0].at_s) * 10) / 10 })).sort((a, b) => a.at[0].at_s - b.at[0].at_s);
}
const MOST_SAID = 6;
// "at 1:02, 1:04 and 1:07"
export const timesSaid = (at, clock) => { const l = at.slice(0, MOST_SAID).map((x) => clock(x.at_s)); return `at ${at.length > MOST_SAID ? `${l.join(', ')} and ${at.length - MOST_SAID} more times` : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`}`; };
