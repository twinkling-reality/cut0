// Which sign of which seconds one would take (clip-seconds.mjs) says anything of the seconds somebody did take. Of one shot: how what they
// took stands by each sign alone among all stretches of its length in the clip, 0 the least of them, 1 the most, a half where the sign
// says nothing. Asked of the clip alone, with nothing told of the cut.
const STEP = 0.2; const MOST = 150;

export const ALL = 'all together';
// Gives [{ sign, rank, differs }]: differs is false where a sign is alike all through the clip, so that it can say nothing there.
export function signRanks({ signsOf, worthOf }, clip, from, to) {
  const long = to - from; const last = clip.dur - long; if (!(long > 0) || !(last > 0)) return [];
  const n = Math.min(MOST, Math.max(2, Math.floor(last / STEP) + 1)); const with_ = (s) => ({ ...s, [ALL]: worthOf(s) });
  const own = with_(signsOf(clip, from, to).signs); const all = Array.from({ length: n }, (_, i) => { const a = (last * i) / (n - 1); return with_(signsOf(clip, a, a + long).signs); });
  return Object.keys(own).filter((k) => typeof own[k] === 'number').map((sign) => {
    let less = 0; let alike = 0; let [low, high] = [Infinity, -Infinity];
    for (const s of all) { const v = s[sign] ?? 0; if (v < own[sign] - 1e-9) less++; else if (v <= own[sign] + 1e-9) alike++; low = Math.min(low, v); high = Math.max(high, v); }
    return { sign, rank: (less + alike / 2) / n, differs: high - low > 0.02 };
  });
}
