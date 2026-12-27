// Two programs of this Mac hear the same sound. SpeechTranscriber knows better which words are said, and gives only roughly
// when; the recogniser of dictation mishears more of them, and has the time of each nearly to the frame, with the pauses between
// them left open. Here the words of the one get the times of the other.
//
//   pairWords(words, fine)     words and fine: [[in_s, out_s, word]], in their order. The words as they came, each as
//                              [in_s, out_s, word, paired, alike]: paired where the other one heard a word there, which gave the
//                              times, alike where it was the same word.
//
// A word the other one did not hear lies between those beside it that it did, as the first recogniser spread them there.
const r3 = (x) => Math.round(x * 1000) / 1000;
// Nothing pairs two words farther apart than this: the first recogniser is a few tenths off, and seldom more.
const FAR_S = 0.7;
const LEAST_S = 0.03;
// What a word costs that has none beside it, and a pair of which neither text looks like the other.
const ALONE = 1; const OTHER = 1.3;
// As unlike as this, in its letters, a word is still the same one: boat and boats, color and colour.
const SAME = 0.25;

const NUMBERS = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', okay: 'ok' };
const plain = (w) => { const t = String(w ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, ''); return NUMBERS[t] ?? t; };
// How unlike two words are, 0 to 1: the letters that have to be changed, of the longer one.
function unlike(a, b) {
  if (a === b) return 0;
  if (!a || !b) return 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))); row = next; }
  return row[b.length] / Math.max(a.length, b.length);
}
// What came as one with a space in it ("have to") is two words, as long as their letters are many.
export function single(list) {
  return (list ?? []).flatMap(([a, b, text, ...rest]) => {
    const parts = String(text ?? '').split(/\s+/).filter((w) => plain(w)); if (parts.length < 2) return [[a, b, text, ...rest]];
    const all = parts.reduce((n, w) => n + plain(w).length, 0); let at = a; return parts.map((w, i) => { const to = i + 1 === parts.length ? b : at + (b - a) * plain(w).length / all; const one = [r3(at), r3(to), w, ...rest]; at = to; return one; });
  });
}

export function pairWords(words, fineAsHeard) {
  const fine = single(fineAsHeard).filter((w) => w[1] > w[0]); const [n, m] = [words.length, fine.length]; if (!n) return [];
  const [A, B] = [words.map((w) => plain(w[2])), fine.map((w) => plain(w[2]))];
  const apart = (i, j) => Math.max(0, words[i][0] - fine[j][1], fine[j][0] - words[i][1]);
  // The cheapest way through both, in order: a word beside a word, one beside two that make it up, or a word alone. Only near
  // the same second, so a long recording takes no longer than its words.
  const cost = [new Map([[0, 0]])]; const from = [new Map()]; let low = 0;
  const get = (i, j) => cost[i]?.get(j) ?? Infinity;
  for (let i = 0; i <= n; i++) {
    cost[i] ??= new Map(); from[i] ??= new Map();
    while (low < m && i < n && fine[low][1] < words[i][0] - 2 * FAR_S) low++;
    let high = low; while (high < m && (i >= n || fine[high][0] < words[Math.min(i, n - 1)][1] + 2 * FAR_S)) high++;
    for (let j = Math.max(0, low - 2); j <= high; j++) {
      if (!i && !j) continue;
      let best = Infinity; let by = null; const may = (c, how) => { if (c < best) { best = c; by = how; } };
      if (i) may(get(i - 1, j) + ALONE, 'word'); if (j) may(get(i, j - 1) + ALONE, 'fine');
      if (i && j) { const far = apart(i - 1, j - 1); if (far <= FAR_S) { const u = unlike(A[i - 1], B[j - 1]); may(get(i - 1, j - 1) + (u > 0.6 ? OTHER + far : u + far * 0.3), 'both'); } }
      if (i && j > 1 && A[i - 1] === B[j - 2] + B[j - 1] && apart(i - 1, j - 1) <= FAR_S) may(get(i - 1, j - 2) + 0.05, 'two fine');
      if (i > 1 && j && B[j - 1] && A[i - 2] + A[i - 1] === B[j - 1] && apart(i - 1, j - 1) <= FAR_S) may(get(i - 2, j - 1) + 0.05, 'two words');
      if (best < Infinity) { cost[i].set(j, best); from[i].set(j, by); }
    }
    // What lies before the first of these that can be reached is one word after another alone.
    if (i && !cost[i].size) { const j = [...cost[i - 1].keys()].at(-1); cost[i].set(j, get(i - 1, j) + ALONE); from[i].set(j, 'word'); }
  }
  const at = new Array(n).fill(null); const alike = (x, y) => unlike(A[x], B[y]) <= SAME; let [i, j] = [n, m]; while (j > 0 && !from[n].has(j)) j--;
  while (i > 0) {
    const by = from[i].get(j); if (by === undefined && !(i || j)) break;
    if (by === 'both') { at[i - 1] = [fine[j - 1][0], fine[j - 1][1], alike(i - 1, j - 1)]; i--; j--; } else if (by === 'two fine') { at[i - 1] = [fine[j - 2][0], fine[j - 1][1], true]; i--; j -= 2; } else if (by === 'two words') {
      const [a, b] = fine[j - 1]; const mid = a + (b - a) * A[i - 2].length / (A[i - 2].length + A[i - 1].length); at[i - 2] = [a, mid, true]; at[i - 1] = [mid, b, true]; i -= 2; j--;
    } else if (by === 'fine') j--; else i--;
  }
  // The words between: spread as the first recogniser has them, in what is left open there.
  const out = words.map((w, k) => (at[k] ? [r3(at[k][0]), r3(at[k][1]), w[2], true, at[k][2]] : null));
  for (let k = 0; k < n;) {
    if (out[k]) { k++; continue; } let e = k; while (e < n && !out[e]) e++;
    const [a, b] = [words[k][0], words[e - 1][1]]; const lo = k ? out[k - 1][1] : -Infinity; const hi = e < n ? out[e][0] : Infinity; let [x, y] = [Math.max(a, lo), Math.min(b, hi)];
    if (y - x < LEAST_S * (e - k)) { [x, y] = Number.isFinite(lo) && Number.isFinite(hi) && hi > lo ? [lo, hi] : [Math.max(x, lo), Math.max(x, lo) + LEAST_S * (e - k)]; }
    const to = (t) => r3(x + (y - x) * (t - a) / Math.max(1e-6, b - a)); for (let q = k; q < e; q++) out[q] = [to(words[q][0]), to(words[q][1]), words[q][2], false, false]; k = e;
  }
  // Never one before the one in front of it.
  for (let k = 1; k < n; k++) { if (out[k][0] < out[k - 1][0]) out[k][0] = out[k - 1][0]; if (out[k - 1][1] > out[k][0]) out[k - 1][1] = out[k][0]; if (!(out[k][1] > out[k][0])) out[k][1] = r3(out[k][0] + LEAST_S); if (!(out[k - 1][1] > out[k - 1][0])) out[k - 1][1] = r3(out[k - 1][0] + 0.001); }
  return out;
}
