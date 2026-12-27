// How much each kind of fit counts (fits-kinds.mjs). Nobody wrote these numbers down: where a person has made films, they
// are worked out from those, by asking at every shot what set the clip that was taken apart from the ones that were not;
// where there are none, every kind counts the same. In between, a few shots move them a little and many shots a lot.
//
// It is the plain choice model (a softmax over what could have been taken, McFadden 1974), so each weight can be read and
// said: what a kind adds to a piece is its weight times how far the piece stands out in it.

// What a kind counts for before anything is known.
const EVEN = 0.6;
// How strongly it is held to that: as much as so many shots that say the opposite.
const HOLD = 6;
const known = Number.isFinite;

// The weights when every kind counts the same: a kind's features share its weight, and one that only films can tell the
// direction of (`open`) counts nothing yet.
export function evenly(features) {
  const many = new Map();
  for (const f of features) if (!f.open) many.set(f.kind, (many.get(f.kind) ?? 0) + 1);
  return Float64Array.from(features, (f) => (f.open ? 0 : EVEN / many.get(f.kind)));
}

// rows: numbers of each piece one after the other, d a piece. How far they lie apart, by which they are held beside each other.
export function spreadOf(rows, d) {
  const n = rows.length / d;
  const mu = new Float64Array(d); const sd = new Float64Array(d); const many = new Float64Array(d);
  for (let i = 0; i < n; i++) for (let k = 0; k < d; k++) { const x = rows[i * d + k]; if (known(x)) { mu[k] += x; many[k]++; } }
  for (let k = 0; k < d; k++) mu[k] = many[k] ? mu[k] / many[k] : 0;
  for (let i = 0; i < n; i++) for (let k = 0; k < d; k++) { const x = rows[i * d + k]; if (known(x)) sd[k] += (x - mu[k]) ** 2; }
  for (let k = 0; k < d; k++) { const s = many[k] > 1 ? Math.sqrt(sd[k] / many[k]) : 0; sd[k] = s > 1e-6 ? 1 / s : 0; }
  return { mu, per: sd };
}

// What a value counts: straight, and bent at two places where the films showed that more is not always better.
function partOf(m, k, x) {
  if (!known(x)) return 0;
  const z = within((x - m.mu[k]) * m.per[k]);
  let s = m.w[k] * z;
  if (m.bend) for (let b = 0; b < BENDS; b++) { const v = m.bend[k * BENDS + b]; if (v) s += v * Math.max(0, z - m.at[k * BENDS + b]); }
  return s;
}
const within = (z) => (z > 6 ? 6 : z < -6 ? -6 : z);
export function scoreOf(model, row, at = 0, only = null) {
  let s = 0;
  if (only) { for (const k of only) s += partOf(model, k, row[at + k]); return s; }
  for (let k = 0; k < model.w.length; k++) s += partOf(model, k, row[at + k]);
  return s;
}
// The same for each kind by itself: { kind: how much it adds }.
export function scoreByKind(model, features, row, at = 0) {
  const of = {};
  features.forEach((f, k) => { if (known(row[at + k])) of[f.kind] = (of[f.kind] ?? 0) + partOf(model, k, row[at + k]); });
  return of;
}
// How much each kind sets the pieces apart, over all of these rows: the one number of a kind that can be read.
export function apartBy(model, features, rows) {
  const d = features.length; const n = rows.length / d;
  const all = {};
  for (let i = 0; i < n; i++) for (const [kind, x] of Object.entries(scoreByKind(model, features, rows, i * d))) { const a = (all[kind] ??= [0, 0]); a[0] += x; a[1] += x * x; }
  return Object.fromEntries(Object.entries(all).map(([kind, [x, xx]]) => [kind, Math.sqrt(Math.max(0, xx / n - (x / n) ** 2))]));
}

const BENDS = 2;
// rows: as spreadOf has them; asks: [{ from, to, took }], which of the rows were to choose from and which one was taken.
// rest: what is waited for between two steps, so that nothing else has to wait for all of it. even: what each feature counts before. out[k]: that feature is left out. plus: for each row what is added because it
// stands for others like it that are not among the rows. bent: how strongly a bend is held to none, 0 for no bends.
export async function learn({ rows, d, asks, even, spread = spreadOf(rows, d), hold = HOLD, bent = 0, out = [], plus = null, rest = async () => {} }) {
  const n = rows.length / d;
  // Where a feature may bend: at the third and at two thirds of what was taken. One of a few values only has no bend.
  const at = new Float64Array(d * BENDS);
  const cols = [];
  for (let k = 0; k < d; k++) if (!out[k] && spread.per[k]) cols.push([k, null]);
  if (bent) for (const [k] of [...cols]) {
    const took = asks.map((a) => (rows[a.took * d + k] - spread.mu[k]) * spread.per[k]).filter(known).map(within).sort((a, b) => a - b);
    if (new Set(took.map((x) => x.toFixed(3))).size < 8) continue;
    for (let b = 0; b < BENDS; b++) { at[k * BENDS + b] = took[Math.floor((took.length * (b + 1)) / (BENDS + 1))]; cols.push([k, b]); }
  }
  const m = cols.length;
  const z = new Float32Array(n * m);
  for (let i = 0; i < n; i++) for (let c = 0; c < m; c++) {
    const [k, b] = cols[c]; const x = rows[i * d + k];
    if (known(x)) { const v = within((x - spread.mu[k]) * spread.per[k]); z[i * m + c] = b === null ? v : Math.max(0, v - at[k * BENDS + b]); }
  }
  const first = Float64Array.from(cols, ([k, b]) => (b === null ? even[k] : 0));
  const holds = Float64Array.from(cols, ([, b]) => (b === null ? hold : bent));
  const s = new Float64Array(Math.max(1, ...asks.map((a) => a.to - a.from)));
  // What it costs, and which way is down.
  const cost = (w, g) => {
    let sum = 0;
    for (let c = 0; c < m; c++) { const x = w[c] - first[c]; sum += (holds[c] / 2) * x * x; g[c] = holds[c] * x; }
    for (const { from, to, took } of asks) {
      let top = -Infinity;
      for (let i = from; i < to; i++) { let v = plus ? plus[i] : 0; for (let c = 0, j = i * m; c < m; c++, j++) v += w[c] * z[j]; s[i - from] = v; if (v > top) top = v; }
      let all = 0;
      for (let i = 0; i < to - from; i++) { s[i] = Math.exp(s[i] - top); all += s[i]; }
      sum -= Math.log(s[took - from] / all);
      for (let i = from; i < to; i++) { const p = s[i - from] / all - (i === took ? 1 : 0); if (Math.abs(p) > 1e-6) for (let c = 0, j = i * m; c < m; c++, j++) g[c] += p * z[j]; }
    }
    return sum;
  };
  const got = await down(cost, Float64Array.from(first), rest);
  const w = Float64Array.from(even, (x, k) => (out[k] ? 0 : x)); const bend = bent ? new Float64Array(d * BENDS) : null;
  cols.forEach(([k, b], c) => { if (b === null) w[k] = got[c]; else bend[k * BENDS + b] = got[c]; });
  return { w, ...spread, bend, at };
}

// Down to the lowest place of a smooth, bowl-shaped cost: limited-memory BFGS (Nocedal 1980).
async function down(at, w, rest, { most = 80, keep = 8 } = {}) {
  const d = w.length;
  const dot = (a, b) => { let s = 0; for (let k = 0; k < d; k++) s += a[k] * b[k]; return s; };
  let g = new Float64Array(d);
  let cost = at(w, g);
  const steps = [];
  for (let turn = 0; turn < most; turn++) {
    await rest();
    if (Math.sqrt(dot(g, g)) < 1e-4 * Math.max(1, Math.sqrt(dot(w, w)))) break;
    const q = Float64Array.from(g, (x) => -x);
    const a = [];
    for (let i = steps.length - 1; i >= 0; i--) { const { s, y, r } = steps[i]; a[i] = r * dot(s, q); for (let k = 0; k < d; k++) q[k] -= a[i] * y[k]; }
    const last = steps.at(-1);
    if (last) { const t = 1 / (last.r * dot(last.y, last.y)); for (let k = 0; k < d; k++) q[k] *= t; }
    for (let i = 0; i < steps.length; i++) { const { s, y, r } = steps[i]; const b = r * dot(y, q); for (let k = 0; k < d; k++) q[k] += (a[i] - b) * s[k]; }
    const slope = dot(g, q);
    let step = last ? 1 : Math.min(1, 1 / Math.sqrt(dot(g, g)));
    let next; let h; let c;
    for (let i = 0; ; i++) {
      next = Float64Array.from(w, (x, k) => x + step * q[k]);
      h = new Float64Array(d);
      c = at(next, h);
      if (c <= cost + 1e-4 * step * slope || i > 30) break;
      step /= 2;
    }
    if (!(c < cost)) break;
    const s = Float64Array.from(next, (x, k) => x - w[k]);
    const y = Float64Array.from(h, (x, k) => x - g[k]);
    const sy = dot(s, y);
    if (sy > 1e-12) { steps.push({ s, y, r: 1 / sy }); if (steps.length > keep) steps.shift(); }
    const less = cost - c;
    [w, g, cost] = [next, h, c];
    if (less < 1e-7 * Math.max(1, Math.abs(cost))) break;
  }
  return w;
}
