// What cut0 could not make of a file, a still or a small copy, kept in a small file beside those it made: why, how often it was tried, and
// when. It is tried TRIES times, with a longer wait before each, and then left for good. Another file at the same place, by its size or
// its time, begins anew. So nothing is tried over and over, neither in one run of cut0 nor each time it starts.
import fs from 'node:fs';

export const TRIES = 3;
// How long before the next try, in the wait before the second one: 5 minutes and half an hour where that is 5 minutes.
const GROWS = 6;

// from: the file it is made of, or null for what is made of none.
const stamp = (from) => { try { const st = from ? fs.statSync(from) : null; return st ? [st.size, Math.round(st.mtimeMs)] : null; } catch { return null; } };

// { why, tries, at, left } of what could not be made, or null: never tried, or the file is another by now. left: it is not tried again.
export function notMade(file, from) {
  let x; try { x = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  return JSON.stringify(x.of) === JSON.stringify(stamp(from)) ? { why: x.why, tries: x.tries, at: x.at, left: x.tries >= TRIES } : null;
}
// It could not be made: gives the same. forGood: another try would end alike.
export function couldNot(file, from, why, { forGood = false, now = Date.now() } = {}) {
  const tries = forGood ? TRIES : (notMade(file, from)?.tries ?? 0) + 1;
  fs.writeFileSync(file, JSON.stringify({ of: stamp(from), why, tries, at: now }), { mode: 0o600 });
  return { why, tries, at: now, left: tries >= TRIES };
}
// Whether it is to be tried now. waitMs: before the second try.
export const mayTry = (x, waitMs, now = Date.now()) => !x || (!x.left && now - x.at >= waitMs * GROWS ** (x.tries - 1));
export const nextIn = (x, waitMs) => waitMs * GROWS ** (x.tries - 1);
