// What is said more than once in a film's footage, each time as a take: where it is, how clear it is said, and whether it begins
// and ends in a pause. Measured, and no choice: the clearest is not always the best one.
//
//   saidAgain(segments, { tokens, sameClip }) -> [{ said, times, clearest, takes: [{ asset, subject, in_s, out_s, ... }] }]
//
// segments: the lines of speech-search.mjs, which a reader may have already. Two lines are takes of one sentence where they
// share SAME_WORDS words in a row or nearly so (as continuity/duplicates.mjs has it), or are the same from end to end.
import { rangeUri, round6 } from './records.mjs';

const SEED = 4; const SAME_WORDS = 5;
// A saying that comes this often is no sentence said again.
const TOO_OFTEN = 40;
// So much clearer is heard, and right in more than nine of ten; less is as good as the same (voice-clear.mjs).
const CLEARER_DB = 6; const LESS_ALIKE = 0.15; const FULL_MS = 5;
const PAUSE_S = 0.2;
export const bare = (w) => String(w).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// From one place that is the same in both, as far as it goes to both sides, over one word more, less or another, where the two
// after it are the same again or the line ends.
function along(a, b, i, j) {
  const go = (d) => { let [x, y, n, lastX, lastY] = [i, j, 0, i, j]; for (;;) {
    const [p, q] = [x + d, y + d]; if (a[p] !== undefined && a[p] === b[q]) { [x, y] = [p, q]; [lastX, lastY] = [x, y]; n++; continue; }
    const skip = [[1, 1], [1, 0], [0, 1]].find(([u, v]) => { const [r, s] = [x + d * (u + 1), y + d * (v + 1)]; return a[r] !== undefined && a[r] === b[s] && a[r + d] === b[s + d]; }); if (!skip) break;
    x += d * skip[0]; y += d * skip[1];
  } return { x: lastX, y: lastY, n }; };
  const [l, r] = [go(-1), go(1)]; return { a: [l.x, r.x], b: [l.y, r.y], same: l.n + r.n + 1 };
}
export function saidAgain(segments, { tokens = [], sameClip = (x) => x } = {}) {
  // The clip itself before its other files, so that what is said in it too is told of it.
  const itself = (x) => sameClip(x.asset) === x.asset;
  const lines = [...segments.filter(itself), ...segments.filter((s) => !itself(s))].map((s) => ({ s, words: s.words.map((w) => ({ in: w[0], out: w[1], w: bare(w[2]) })).filter((w) => w.w) })).filter((l) => l.words.length >= SEED); const text = lines.map((l) => l.words.map((w) => w.w));
  const first = new Map(); const often = new Map(); const each = (f) => { for (let n = 0; n < text.length; n++) for (let i = 0; i + SEED <= text[n].length; i++) { const run = text[n].slice(i, i + SEED); if (new Set(run).size >= SEED - 1) f(run.join(' '), n, i); } }; each((k) => often.set(k, (often.get(k) ?? 0) + 1));
  // The places in each line that are said again, and which of them belong together.
  const places = []; const of = text.map(() => []); const up = []; const root = (x) => { while (up[x] !== x) { up[x] = up[up[x]]; x = up[x]; } return x; };
  const place = (n, [from, to]) => { let p = of[n].find((q) => Math.min(places[q].to, to) - Math.max(places[q].from, from) + 1 >= 0.5 * Math.min(places[q].to - places[q].from + 1, to - from + 1)); if (p === undefined) { p = places.length; places.push({ n, from, to }); up.push(p); of[n].push(p); } else { places[p].from = Math.min(places[p].from, from); places[p].to = Math.max(places[p].to, to); } return p; };
  each((k, n, i) => {
    if (often.get(k) < 2 || often.get(k) > TOO_OFTEN) return; const f = first.get(k); if (!f) { first.set(k, [n, i]); return; } const [m, j] = f;
    if (of[n].some((p) => places[p].from <= i && places[p].to >= i + SEED - 1 && of[m].some((q) => places[q].from <= j && places[q].to >= j + SEED - 1 && root(p) === root(q)))) return;
    const [x, y] = [lines[m], lines[n]]; if (m === n || (x.s.asset !== y.s.asset && sameClip(x.s.asset) === sameClip(y.s.asset))) return;
    const got = along(text[m], text[n], j, i); const whole = got.a[0] === 0 && got.b[0] === 0 && got.a[1] === text[m].length - 1 && got.b[1] === text[n].length - 1;
    if (got.same < SAME_WORDS && !(whole && got.same >= SEED)) return; const [p, q] = [place(m, got.a), place(n, got.b)]; up[root(q)] = root(p);
  });
  // A third clip can bring the same second of a clip and of its other file together: that is one take, the one of the clip itself.
  const groups = new Map(); places.forEach((p, i) => { const r = root(i); groups.set(r, [...groups.get(r) ?? [], p]); });
  return [...groups.values()].flatMap((g) => {
    const takes = g.map(({ n, from, to }) => {
      const { s, words } = lines[n]; const [a, b] = [words[from], words[to]]; const before = from ? a.in - words[from - 1].out : Infinity; const after = to + 1 < words.length ? words[to + 1].in - b.out : Infinity;
      return { asset: s.asset, subject: rangeUri(s.asset, String(round6(a.in)), String(round6(b.out))), in_s: round6(a.in), out_s: round6(b.out), speaker: s.speaker, text: s.words.filter((w) => w[0] >= a.in && w[1] <= b.out).map((w) => w[2]).join(' '), ...(before < PAUSE_S || after < PAUSE_S ? { runs_on: [before < PAUSE_S ? 'before' : null, after < PAUSE_S ? 'after' : null].filter(Boolean) } : {}), ...(s.clear ?? {}) };
    }).filter((t, i, all) => !all.some((o, j) => o.asset !== t.asset && sameClip(o.asset) === sameClip(t.asset) && o.in_s < t.out_s && o.out_s > t.in_s && (itself(o) === itself(t) ? j < i : itself(o)))).sort((x, y) => x.asset.localeCompare(y.asset) || x.in_s - y.in_s);
    if (takes.length < 2 || !tokens.every((t) => takes.some((x) => x.text.toLowerCase().includes(t)))) return [];
    return [{ said: takes.reduce((x, y) => (y.text.length > x.text.length ? y : x)).text, times: takes.length, clearest: clearest(takes), takes }];
  }).sort((x, y) => y.times - x.times || y.said.length - x.said.length || x.takes[0].asset.localeCompare(y.takes[0].asset));
}
// The take that is heard clearer than every other, where one is: its number among them, from 0.
function clearest(takes) {
  const known = takes.every((t) => Number.isFinite(t.over_db)); if (!known) return null; const best = takes.reduce((b, t, i) => (t.over_db > takes[b].over_db ? i : b), 0); const x = takes[best];
  return takes.every((t, i) => i === best || (x.over_db - t.over_db >= CLEARER_DB && (x.alike ?? 1) >= (t.alike ?? 1) - LESS_ALIKE)) && !(x.full_ms > FULL_MS) ? best : null;
}
