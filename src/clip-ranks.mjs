// The stretches of one clip held against each other, sign by sign: how far each stands apart from the rest of its own clip. By this seconds are
// chosen (clip-seconds.mjs) and learned from (clip-learnt.mjs).
//
// COUNTS: how much the signs say all together. EVEN: how much of what is taken they are not right for.
export const COUNTS = 5; export const EVEN = 0.7;
// What is said of the film and not of the seconds is no taste: what it has already and where it goes on. Light is the other side of dark.
const NOT = new Set(['used', 'goes_on', 'light']);

export const ranker = (values) => {
  const s = Float64Array.from(values).sort(); const n = s.length; const low = (v) => { let [a, b] = [0, n]; while (a < b) { const m = (a + b) >> 1; if (s[m] < v) a = m + 1; else b = m; } return a; };
  return s[n - 1] - s[0] > 0.02 ? (v) => (low(v - 1e-9) + low(v + 1e-9)) / 2 / n - 0.5 : () => 0;
};
// Of what is known of many stretches of one clip: { signs: [name], of(signs) -> [rank] }.
export function ranksOf(all) {
  const signs = Object.keys(all[0] ?? {}).filter((k) => typeof all[0][k] === 'number' && !NOT.has(k)); const rank = signs.map((k) => ranker(all.map((s) => s[k] ?? 0)));
  return { signs, of: (s) => signs.map((k, i) => rank[i](s[k] ?? 0)) };
}
export const bare = (s) => ({ ...s, used: 0, goes_on: 0 });
