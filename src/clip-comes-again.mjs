// A clip that stands three times or more within a few seconds of a cut, with other shots between: whoever watches sees the same picture come back
// before it was away. It is said before a cut is laid (before-laid.mjs) and in the list of what is wrong with it (problems.mjs), and stops nothing.
//
//   comesAgain(shots, one, heard)   shots: [{ asset, in_s, at_s, why, n, placed }], placed false where nobody knows when it plays, one(id): the clip a
//                                   file is of, heard: [{ asset, in_s, at_s, end_s }], where the sound of a clip is laid beside the pictures
//                                   -> [{ clip, at: [{ shot, at_s, name? }], over_s }], the first of them first
//
// Pieces of a clip that follow one another are one stand, wherever they are cut. Once more after another shot is a cutaway and as good as every
// film has them, so it takes three. What comes back later, such as a refrain, is far away, and a return that its own why says is meant counts for none.
// Nor does one where the clip ran on while the others were seen, as a camera does in a talk that two of them film: its source is as much later as the
// film is, or its own sound is heard under the others up to there. What comes back is a clip whose source jumps, stands still or goes back.
export const AGAIN_WITHIN_S = 6; const TIMES = 3;
const RUN_S = 0.5; // so far may the source be from where it would have run on to: a cut is trimmed
const MEANT = /\b(?:split|in (?:two|three|\d+) (?:parts|pieces|halves)|inter-?cut\w*|cross-?cut\w*|parallel|back to|(?:comes?|goes|cut|cuts|cutting) back|returns?|returning|refrain|repeat(?:s|ed)?|on purpose|meant to|deliberate\w*|meanwhile)\b/i;
// was: the last piece of the clip before s, left_s: when the film left it.
const ranOn = (was, s, left_s, heard) => {
  const near = (in_s, at_s) => Number.isFinite(in_s) && Number.isFinite(s.in_s) && Math.abs(s.in_s - in_s - (s.at_s - at_s)) <= RUN_S + 1e-6;
  if (near(was.in_s, was.at_s)) return true;
  // Its sound lies under all that was seen since, whatever was taken out of it there, and is where the picture is as that comes back.
  const under = heard.filter((x) => x.at_s <= s.at_s + RUN_S && x.end_s > left_s).sort((a, b) => a.at_s - b.at_s); let to = left_s;
  for (const x of under) { if (x.at_s > to + RUN_S) return false; to = Math.max(to, x.end_s); }
  return to >= s.at_s - RUN_S && under.some((x) => x.end_s >= s.at_s - RUN_S && near(x.in_s, x.at_s));
};
export function comesAgain(shots, one = (id) => id, heard = []) {
  const list = shots.filter((s) => s.asset && Number.isFinite(s.at_s) && s.placed !== false).sort((a, b) => a.at_s - b.at_s); const sounds = Map.groupBy(heard, (x) => one(x.asset));
  // clip -> { l: its stands, each { first, last }: the pieces it begins with and was last picked up with, piece, left_s }
  const stands = new Map(); let was = null;
  for (const s of list) {
    const clip = one(s.asset); const had = stands.get(clip);
    if (was && was !== clip) stands.get(was).left_s ??= s.at_s;
    if (!had) stands.set(clip, { l: [{ first: s, last: s }], piece: s, left_s: null });
    else {
      if (clip !== was) { if (ranOn(had.piece, s, had.left_s, sounds.get(clip) ?? [])) had.l.at(-1).last = s; else if (!MEANT.test(s.why ?? '')) had.l.push({ first: s, last: s }); }
      Object.assign(had, { piece: s, left_s: null });
    }
    was = clip;
  }
  const out = [];
  for (const [clip, { l }] of stands) {
    let run = null;
    for (let i = TIMES - 1; i < l.length; i++) {
      const from = i - TIMES + 1; if (l[i].first.at_s - l[from].last.at_s > AGAIN_WITHIN_S) continue;
      if (run && from <= run.to) { run.to = i; run.at.push(l[i].first); } else out.push(run = { clip, to: i, at: [l[from].last, ...l.slice(from + 1, i + 1).map((x) => x.first)] });
    }
  }
  return out.map(({ clip, at }) => ({ clip, at: at.map((s) => ({ shot: s.n ?? null, at_s: s.at_s, ...(s.name ? { name: s.name } : {}), ...(s.part ? { part: s.part } : {}) })), over_s: Math.round((at.at(-1).at_s - at[0].at_s) * 10) / 10 })).sort((a, b) => a.at[0].at_s - b.at[0].at_s);
}
const MOST_SAID = 6;
// "at 1:02, 1:04 and 1:07"
export const timesSaid = (at, clock) => { const l = at.slice(0, MOST_SAID).map((x) => clock(x.at_s)); return `at ${at.length > MOST_SAID ? `${l.join(', ')} and ${at.length - MOST_SAID} more times` : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`}`; };
