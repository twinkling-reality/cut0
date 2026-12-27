// The loudness on the way through a row of a shot list, its column keys: `frame:dB;frame:dB`. The frames are those of the
// part the row is in, not of the row, which is how `cut0 kit` mixes them (kit/render-part.mjs) and how a list is written.
// Between two marks it goes evenly from the one to the other; before the first and after the last it stays.

const MARK = /^\s*(-?\d+(?:\.\d+)?)\s*:\s*(-?\d+(?:\.\d+)?)\s*$/;
// The marks in order, [[frame, dB]]; what cannot be read is left out, as in the mix.
export const marksOf = (keys) => String(keys ?? '').split(';').flatMap((k) => { const m = MARK.exec(k); return m ? [[Number(m[1]), Number(m[2])]] : []; }).sort((a, b) => a[0] - b[0]);
// What they add to the level at a frame, in dB: 0 where there are none.
export function markAt(marks, f) {
  if (!marks.length) return 0;
  const i = marks.findIndex(([at]) => at > f);
  if (i === 0) return marks[0][1];
  if (i < 0) return marks.at(-1)[1];
  const [[a, x], [b, y]] = [marks[i - 1], marks[i]];
  return x + ((y - x) * (f - a)) / (b - a);
}
// The same loudness when all of it is `by` frames later, or earlier where that is under 0: what would lie before frame 0 is
// one mark at 0.
export function marksMoved(keys, by) {
  const marks = marksOf(keys);
  if (!marks.length || !by) return keys ?? null;
  const moved = marks.map(([f, db]) => [f + by, db]);
  const from0 = by > 0 && moved[0][0] >= 0 ? moved : [[0, markAt(marks, -by)], ...moved.filter(([f]) => f > 0)];
  return from0.map(([f, db]) => `${f}:${Math.round(db * 100) / 100}`).join(';');
}
