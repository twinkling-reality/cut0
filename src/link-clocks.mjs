// What a link may not rest on. A camera whose clock is off says nothing of what came first, and one moment that two cameras filmed is
// no thing that came back. For the links between clips (story-links.mjs).
//
//   doubtfulClocks(items)                       { off: Map(clip -> which clock) }: clips of a camera that lies far from all others
//   sameMomentsIn(segments, { clipOf, camOf })  { same(a, b), root(clip), pairs: [{ a, b, said, rests }] }: clips of one moment
import { bare, saidAgain } from './said-again.mjs';

const DAY = 86400; const FAR_S = 180 * DAY;
const num = (x) => typeof x === 'number' && Number.isFinite(x);

// Each stretch in which a camera was used, and which of them lie near one another. The clips of those that are far from the largest
// group are each of a clock of their own: within one, what came first still holds. With one camera there is nothing to hold it against.
export function doubtfulClocks(items) {
  const off = new Map(); const cams = Map.groupBy(items.filter((x) => num(x.start)), (x) => x.cam ?? 'unknown'); if (cams.size < 2) return { off };
  const runs = []; for (const l of cams.values()) { let run = null; for (const x of [...l].sort((a, b) => a.start - b.start)) { if (run && x.start - run.to <= FAR_S) { run.to = x.start; run.clips.push(x.id); } else runs.push(run = { from: x.start, to: x.start, clips: [x.id] }); } }
  runs.sort((a, b) => a.from - b.from); const groups = []; for (const r of runs) { const g = groups.at(-1); if (g && r.from - g.to <= FAR_S) { g.to = Math.max(g.to, r.to); g.clips.push(...r.clips); } else groups.push({ to: r.to, clips: [...r.clips] }); }
  const main = groups.reduce((a, b) => (b.clips.length > a.clips.length ? b : a)); groups.forEach((g, i) => { if (g !== main) for (const c of g.clips) off.set(c, i + 1); });
  return { off };
}

const LONG_LINE = 7; const LINE = 5; const TOGETHER_S = 1.5;
// One long line, or two shorter ones as far from one another, heard in clips of two cameras. One camera is not in two places: there it was said twice.
export function sameMomentsIn(segments, { clipOf, camOf }) {
  const up = new Map(); const root = (c) => { while (up.has(c)) c = up.get(c); return c; }; const both = new Map();
  for (const g of saidAgain(segments, { sameClip: (x) => clipOf.get(x) ?? x })) {
    const takes = g.takes.map((t) => ({ clip: clipOf.get(t.asset), from: t.in_s, to: t.out_s, text: t.text, many: t.text.split(/\s+/).filter(bare).length })).filter((t) => t.clip && t.many >= LINE);
    for (let i = 0; i < takes.length; i++) for (let j = i + 1; j < takes.length; j++) {
      const [x, y] = [takes[i], takes[j]].sort((p, q) => (p.clip < q.clip ? -1 : 1)); const [p, q] = [camOf(x.clip), camOf(y.clip)]; if (x.clip === y.clip || (p === q && p && p !== 'unknown')) continue;
      const k = `${x.clip} ${y.clip}`; if (!both.has(k)) both.set(k, []); both.get(k).push({ x, y, many: Math.min(x.many, y.many), off: y.from - x.from });
    }
  }
  // Two clips of one camera are never one moment, also where a third has the line of both.
  const pairs = []; const direct = new Set(); const cams = new Map(); const camsOf = (r) => cams.get(r) ?? cams.set(r, new Set([camOf(r) ?? 'unknown'])).get(r);
  for (const l of both.values()) {
    const best = l.reduce((a, b) => (b.many > a.many ? b : a)); if (best.many < LONG_LINE && !l.some((a, i) => l.some((b, j) => j > i && Math.abs(a.off - b.off) <= TOGETHER_S && Math.abs(a.x.from - b.x.from) > TOGETHER_S))) continue;
    const { x, y } = best; pairs.push({ a: { clip: x.clip, in_s: x.from, out_s: x.to }, b: { clip: y.clip, in_s: y.from, out_s: y.to }, said: x.text, rests: [[x.clip, x.from, x.to], [y.clip, y.from, y.to]] }); direct.add(`${x.clip} ${y.clip}`); const [p, q] = [root(x.clip), root(y.clip)]; if (p === q || [...camsOf(p)].some((c) => c !== 'unknown' && camsOf(q).has(c))) continue; for (const c of camsOf(p)) camsOf(q).add(c); up.set(p, q);
  }
  return { root, same: (a, b) => a !== b && (root(a) === root(b) || direct.has(a < b ? `${a} ${b}` : `${b} ${a}`)), pairs };
}
