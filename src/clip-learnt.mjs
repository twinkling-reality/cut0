// Which seconds of a clip somebody takes, learned from those they took in the same film: by which of the signs of clip-seconds.mjs what they
// took stands apart from the rest of its own clip. Nobody's taste is in the code: where nothing was taken yet nothing is learned, and of
// somebody who takes by nothing that is measured nothing comes out that would send another way.
//
//   lessonOf(clip, from, to)   what one shot teaches: the signs of all stretches of its length in its clip, and of the one that was taken
//   learnFrom(lessons)         { shots, weights: { sign: number }, even, tells: [{ sign, more, of, in }] }, or null where there are none
//
// Everything is asked of the rank inside one clip, -0.5 to 0.5: a clip with somebody near all through it does not say whether
// somebody who takes seconds of it takes those with a face.
import { signsOf, worthOf } from './clip-seconds.mjs';
import { COUNTS, EVEN, bare, ranksOf } from './clip-ranks.mjs';

const STEP = 0.2; const MOST = 60;
// How hard each sign is held at nothing (a pull towards 0 in the choice below): chosen on made-up persons (scripts/seconds-eval/persons.mjs).
const HELD = 2;
// What the signs say all together by default (clip-seconds.mjs DEFAULTS) is right for so much of what is taken and the rest is even: that much is
// taken for granted as if so many shots had shown it, and learned from there on.
const SHOWN = 15;

export function lessonOf(clip, from, to, { beside = null } = {}) {
  const long = to - from; const last = clip.dur - long; if (!(long > 0) || !(last > 0.3)) return null;
  // Of the stretches that could have been taken: none over a cut inside the clip or seconds that are held back.
  const shut = [...clip.closed, ...clip.tracks.limits]; const many = Math.min(MOST, Math.max(3, Math.floor(last / STEP) + 1));
  const starts = Array.from({ length: many }, (_, i) => (last * i) / (many - 1)).filter((a) => !shut.some(([q, z]) => q < a + long - 0.02 && z > a + 0.02)); const n = starts.length; if (n < 3) return null;
  const all = starts.map((a) => signsOf(clip, a, a + long, { beside }).signs); const r = ranksOf(all);
  // spoken: how many times likelier than at any start those signs all together make the one that was taken.
  const own = signsOf(clip, from, to, { beside }).signs; const worth = all.map((s) => worthOf(bare(s))); const top = Math.max(...worth);
  return { signs: r.signs, starts, rows: all.map(r.of), took: r.of(own), spoken: (Math.exp(COUNTS * (Math.min(top, worthOf(bare(own))) - top)) * n) / worth.reduce((v, x) => v + Math.exp(COUNTS * (x - top)), 0) };
}

// A choice among the stretches of each clip (softmax): the weights under which what was taken was most likely, each held at nothing by HELD.
export function learnFrom(lessons, { held = HELD } = {}) {
  const list = lessons.filter(Boolean); const signs = list[0]?.signs; const K = signs?.length ?? 0; if (!K) return null;
  const w = new Float64Array(K); let wide = null;
  for (let round = 0; round < 25; round++) {
    const g = new Float64Array(K); const H = Array.from({ length: K }, () => new Float64Array(K));
    for (const l of list) {
      const e = l.rows.map((x) => { let v = 0; for (let k = 0; k < K; k++) v += w[k] * x[k]; return v; }); const top = Math.max(...e); const p = e.map((v) => Math.exp(v - top)); const all = p.reduce((a, b) => a + b, 0);
      const mean = new Float64Array(K); p.forEach((_, i) => { p[i] /= all; for (let k = 0; k < K; k++) mean[k] += p[i] * l.rows[i][k]; });
      for (let k = 0; k < K; k++) g[k] += l.took[k] - mean[k];
      p.forEach((q, i) => { for (let k = 0; k < K; k++) { const d = q * (l.rows[i][k] - mean[k]); if (d) for (let j = 0; j <= k; j++) H[k][j] += d * (l.rows[i][j] - mean[j]); } });
    }
    for (let k = 0; k < K; k++) { g[k] -= held * w[k]; H[k][k] += held; for (let j = 0; j < k; j++) H[j][k] = H[k][j]; }
    wide = inverse(H); let moved = 0;
    for (let k = 0; k < K; k++) { let d = 0; for (let j = 0; j < K; j++) d += wide[k][j] * g[j]; d = Math.max(-2, Math.min(2, d)); w[k] += d; moved = Math.max(moved, Math.abs(d)); }
    if (moved < 1e-3) break;
  }
  let even = EVEN; for (let i = 0; i < 40; i++) even = (SHOWN * EVEN + list.reduce((v, l) => v + even / (even + (1 - even) * l.spoken), 0)) / (SHOWN + list.length);
  return { shots: list.length, even, weights: Object.fromEntries(signs.map((k, i) => [k, w[i]])), tells: tellsOf(list, signs) };
}
// What can be said of it in words: each sign by itself of which what was taken has more, or less, than the rest of its clip, further from even
// than luck would bring one of so many signs. of: the shots in whose clip it differs at all, in: how many of them were taken so.
function tellsOf(list, signs) {
  const out = [];
  signs.forEach((sign, k) => {
    const v = list.map((l) => l.took[k]).filter((x) => Math.abs(x) > 1e-9); const n = v.length; if (n < 8) return;
    const mean = v.reduce((a, b) => a + b, 0) / n; const z = mean / Math.sqrt(1 / 12 / n); if (Math.abs(z) < 3) return;
    out.push({ sign, more: mean > 0, of: n, in: v.filter((x) => (mean > 0 ? x > 0 : x < 0)).length, z: Math.abs(z) });
  });
  return out.sort((a, b) => b.z - a.z).map(({ z, ...x }) => x);
}
function inverse(m) {
  const n = m.length; const a = m.map((r, i) => { const x = new Float64Array(2 * n); x.set(r); x[n + i] = 1; return x; });
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
    [a[i], a[p]] = [a[p], a[i]]; const d = a[i][i]; for (let c = 0; c < 2 * n; c++) a[i][c] /= d;
    for (let r = 0; r < n; r++) if (r !== i && a[r][i]) { const f = a[r][i]; for (let c = 0; c < 2 * n; c++) a[r][c] -= f * a[i][c]; }
  }
  return a.map((r) => r.slice(n));
}
