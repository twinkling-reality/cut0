// Two versions of one part, side by side: which shots of the newer one are shots of the one
// before, and what happened to each. Nothing here knows a film, a folder or a name: it reads two
// lists of shots as the follower holds them ({ asset?, media?, in?, out?, what? }).
//
// A shot is the same shot as one in the version before when both name the same piece (the clip
// cut0 resolved, else the same text) and
//   - their source ranges overlap by at least SAME_RANGE of the shorter one, or
//   - one of them has no source range (a rendered piece, black) and both say the same what.
// Each shot matches one shot at most: the best overlap is taken first.
import { goesOver } from './extras.mjs';

// How much of the shorter source range two shots must share to be one shot. Half: a trim keeps
// most of a shot, while two moments of one clip that share less than half of the shorter one are
// more likely two different shots. Above a half, a shot trimmed hard would read as removed and
// new; below it, two neighbouring moments of one long clip would read as one shot.
export const SAME_RANGE = 0.5;

const ranged = (s) => typeof s.in === 'number' && typeof s.out === 'number' && s.out > s.in;
// The piece a shot names: the clip cut0 resolved, else the text the file gives, else none.
const pieceOf = (s) => s.asset ?? (typeof s.media === 'string' && s.media.trim() ? `text:${s.media.trim().toLowerCase()}` : null);

// How much of one range two shots play for them to be the same with nothing done to them.
const ALL_OF_IT = 0.98;

// How near an end of a shot has to lie to be where it was, in seconds: less than a frame.
const SAME_END = 0.02;

// For each shot of now, the index of its shot in before, or null. Another shot of the same clip can lie nearer once both were
// cut: so one of its own part comes first, where the shots carry their part, and then one that begins or ends where it did.
export function matchShots(now, before) {
  const pairs = [];
  now.forEach((a, i) => {
    const piece = pieceOf(a);
    if (!piece) return;
    before.forEach((b, j) => {
      if (pieceOf(b) !== piece) return;
      if (ranged(a) && ranged(b)) {
        const shared = Math.min(a.out, b.out) - Math.max(a.in, b.in);
        const shorter = Math.min(a.out - a.in, b.out - b.in);
        if (shared < SAME_RANGE * shorter - 1e-9) return;
        // The share of the two ranges together that both cover: 1 when they are the same range.
        const share = shared / (Math.max(a.out, b.out) - Math.min(a.in, b.in));
        pairs.push({ i, j, ranged: 0, away: share < ALL_OF_IT && (a.part ?? null) !== (b.part ?? null) ? 1 : 0, whole: share < ALL_OF_IT ? 1 : 0, end: Math.min(Math.abs(a.in - b.in), Math.abs(a.out - b.out)) > SAME_END ? 1 : 0, share });
      } else if ((a.what ?? null) === (b.what ?? null)) pairs.push({ i, j, ranged: 1, away: 0, whole: 0, end: 0, share: 0 });
    });
  });
  // The same shot first, then one of its own part, then one with an end where it was, then the best overlap; then the pair nearest in the order; then the earliest.
  pairs.sort((x, y) => x.ranged - y.ranged || x.whole - y.whole || x.away - y.away || x.end - y.end || y.share - x.share || Math.abs(x.i - x.j) - Math.abs(y.i - y.j) || x.i - y.i || x.j - y.j);
  const to = new Array(now.length).fill(null);
  const taken = new Set();
  for (const p of pairs) {
    if (to[p.i] !== null || taken.has(p.j)) continue;
    to[p.i] = p.j;
    taken.add(p.j);
  }
  return to;
}

// The matched shots that keep their order: the longest run of them whose shots come in the same
// order in both versions. The rest moved.
function inOrder(to) {
  const idx = to.map((j, i) => ({ i, j })).filter((x) => x.j !== null);
  const tails = [];
  const prev = new Array(idx.length).fill(-1);
  idx.forEach((x, k) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (idx[tails[mid]].j < x.j) lo = mid + 1; else hi = mid; }
    prev[k] = lo ? tails[lo - 1] : -1;
    tails[lo] = k;
  });
  const kept = new Set();
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) kept.add(idx[k].i);
  return kept;
}

// How a shot is shown beyond its range, as the follower holds it.
export const SHOWN = ['transition_out', 'scale', 'speed', 'reframe'];
// Which of those differ between a shot and the shot it was. One that only one of the two files
// gives is not compared: a file that leaves it out says nothing about it.
export const adjustedOf = (a, b) => SHOWN.filter((k) => a[k] !== undefined && b[k] !== undefined && JSON.stringify(a[k]) !== JSON.stringify(b[k]) && !(k === 'transition_out' && !goesOver(a[k]) && !goesOver(b[k])));

// What happened to each shot of now: { change: 'new' } or { change: 'same' | 'adjusted' | 'trimmed'
// | 'moved', was: index in before, trimmed?: true (a moved shot whose range changed too),
// adjusted?: [which of SHOWN differ] }. adjusted as the change says the range is the same and how
// the shot is shown is not. frame is one frame in seconds (0 when no frame rate is known): a
// range that differs by no more than that is the same.
export function changesOf(now, before, to, frame = 0) {
  const within = (frame > 0 ? frame : 0) + 1e-6;
  const kept = inOrder(to);
  return now.map((a, i) => {
    const j = to[i];
    if (j === null) return { change: 'new' };
    const b = before[j];
    const trimmed = ranged(a) !== ranged(b) || (ranged(a) && (Math.abs(a.in - b.in) > within || Math.abs(a.out - b.out) > within));
    const adjusted = adjustedOf(a, b);
    const more = adjusted.length ? { adjusted } : {};
    if (!kept.has(i)) return { change: 'moved', was: j, ...(trimmed ? { trimmed: true } : {}), ...more };
    return { change: trimmed ? 'trimmed' : adjusted.length ? 'adjusted' : 'same', was: j, ...more };
  });
}

// The shots of before that no shot of now is: their indexes, in order.
export function removedOf(before, to) {
  const taken = new Set(to.filter((j) => j !== null));
  return before.map((_, j) => j).filter((j) => !taken.has(j));
}

// Whether a matched shot and its two neighbours are as they were: the shot is the same, and the
// shot before it and the shot after it are the same shots, unchanged, that stood there before (or
// the edge of the version on both sides). What a file says about how a shot is cut or joined can
// only be taken over when this holds.
export function steady(now, before, to, changes, i) {
  if (changes[i]?.change !== 'same') return false;
  const j = to[i];
  return [-1, 1].every((d) => {
    const ni = i + d;
    const nj = j + d;
    const here = ni >= 0 && ni < now.length;
    const there = nj >= 0 && nj < before.length;
    if (!here && !there) return true;
    return here && there && to[ni] === nj && changes[ni].change === 'same';
  });
}
