// What stands in the place of a moment in the next film: the moment as it stood in one version of a part, and what
// stands between the same two shots in the version after it. Nothing here knows a film or a list: it reads the two
// versions' shots, [{ clip, media, in, out, what? }] with the seconds of the clip that are seen, and one moment,
// { clip, from_s, to_s }.
//
// The place is told by the shots around it. Which shot of one version is which of the other is what changes.mjs
// says, as everywhere: of those that kept their order, the nearest before the moment and the nearest after it are
// its neighbours, and the start and the end of a part stand for a neighbour where there is none on that side. What
// stands between them in the newer version stands in its place.
//
// Said only where it is so. untold says why there is nothing to show beside it:
//   twice   the version shows the moment in two places
//   anew    no neighbour is left, or less than half of the other shots are still there in their order
//   crowd   most of what stood between the two was something else, and something else stands there now: what took the
//           place of which is not told
//   clip    cut0 does not have a clip of it
import { matchShots, changesOf } from './work-folders/changes.mjs';

// How much is seen before and after a place where nothing stands any more.
export const JOIN_S = 1.5;
const timed = (s) => typeof s.in === 'number' && typeof s.out === 'number' && s.out > s.in;
const round3 = (x) => Math.round(x * 1000) / 1000;
const long = (s) => (timed(s) ? s.out - s.in : 0);
const shared = (s, a, b) => (timed(s) ? Math.max(0, Math.min(s.out, b) - Math.max(s.in, a)) : 0);
const seen = (s, from = s.in, to = s.out) => ({ clip: s.clip, from_s: round3(from), to_s: round3(to) });

// The runs of shots that show a moment, each [first, last]: shots of its clip, one after the other.
function runsOf(shots, m) {
  const runs = [];
  shots.forEach((s, i) => {
    if (s.clip !== m.clip || shared(s, m.from_s, m.to_s) < 1e-3) return;
    if (runs.at(-1)?.[1] === i - 1) runs.at(-1)[1] = i; else runs.push([i, i]);
  });
  return runs;
}

// Which shot of now is which of before, and which of them kept their order: [[index before, index now]].
export function keptShots(before, now) {
  const name = (s) => ({ ...s, asset: s.clip ?? undefined });
  const [a, b] = [before.map(name), now.map(name)];
  const to = matchShots(b, a);
  return changesOf(b, a, to).flatMap((c, i) => (c.change === 'new' || c.change === 'moved' ? [] : [[c.was, i]])).sort((x, y) => x[0] - y[0]);
}

// before shows the moment and now does not. enough: how much of it counts as shown, in seconds. others: the moments
// that went with it. Gives { left, right, join, untold }, left and right the ranges that play one after the other,
// right empty where nothing stands there, and then join: { before, after }, the end of the shot before the place and
// the start of the one after it, null at the edge of the part; right is null where untold says why.
export function insteadOf(before, now, m, { enough = 0, others = [], kept = keptShots(before, now) } = {}) {
  const runs = runsOf(before, m);
  const full = runs.filter(([a, b]) => before.slice(a, b + 1).reduce((n, s) => n + shared(s, m.from_s, m.to_s), 0) >= enough - 1e-6);
  const none = (untold, left = full.length ? shownAs(full.at(-1)) : []) => ({ left, right: null, join: null, untold });
  function shownAs([a, b]) { return before.slice(a, b + 1).map((s) => seen(s)); }
  if (!full.length) return none('clip');
  if (full.length > 1) return none('twice');
  const [first, last] = full[0];
  const mid = (m.from_s + m.to_s) / 2;
  const ahead = (s) => (s.in + s.out) / 2 < mid;
  let [from, to] = [{ was: -1, is: -1 }, { was: before.length, is: now.length }];
  let trimmed = false;
  for (const [was, is] of kept) {
    const own = was >= first && was <= last;
    if (own) trimmed = true;
    // The shot that held it, cut shorter, is a neighbour of the place itself.
    if (own ? ahead(now[is]) : was < first) from = { was, is };
    else if (to.is === now.length) to = { was, is };
  }
  // What is left of that shot on both sides of the place, where it was cut in two.
  const rest = (s) => s && before.slice(first, last + 1).some((o) => s.clip === o.clip && shared(s, o.in, o.out) >= long(s) / 2);
  while (from.is + 1 < to.is && rest(now[from.is + 1]) && ahead(now[from.is + 1])) { from.is++; trimmed = true; }
  while (to.is - 1 > from.is && rest(now[to.is - 1]) && !ahead(now[to.is - 1])) { to.is--; trimmed = true; }
  // As the film had it: the whole shot where it is gone, the moment alone where the rest of the shot still stands.
  const left = trimmed ? before.slice(first, last + 1).map((s) => seen(s, Math.max(s.in, m.from_s), Math.min(s.out, m.to_s))) : shownAs(full[0]);
  const around = before.length - (last - first + 1);
  const still = kept.filter(([was]) => was < first || was > last).length;
  if ((from.is < 0 && to.is === now.length) || still * 2 < around) return none('anew', left);
  const between = now.slice(from.is + 1, to.is);
  if (!between.length) {
    const edge = (s, a, b) => (s && s.clip && timed(s) ? seen(s, a, b) : null);
    const [x, y] = [now[from.is], now[to.is]];
    const join = { before: edge(x, x && Math.max(x.in, x.out - JOIN_S), x?.out), after: edge(y, y?.in, y && Math.min(y.out, y.in + JOIN_S)) };
    return join.before || join.after ? { left, right: [], join, untold: null } : none('clip', left);
  }
  const stood = before.slice(from.was + 1, to.was);
  const its = stood.filter((s, i) => { const at = from.was + 1 + i; return (at >= first && at <= last) || others.some((o) => s.clip === o.clip && shared(s, o.from_s, o.to_s) > 1e-3); });
  const sum = (of) => of.reduce((n, s) => n + long(s), 0);
  if (sum(its) * 2 < sum(stood) - 1e-6) return none('crowd', left);
  if (!between.every((s) => s.clip && timed(s))) return none('clip', left);
  return { left, right: between.map((s) => seen(s)), join: null, untold: null };
}
