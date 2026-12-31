// A made-up film as large as a long trip leaves one: 3,500 clips in about 1,000 happenings over 150 days, with the planted links of the
// made-up year (story-links-made.mjs) in it. How often a word is said follows real talk: a few are in nearly every sentence, and most of
// the others once or twice in all of it (Zipf). The names and places of the trip are in dozens of clips, in the days they are of, and what
// is said within a happening comes back to its few subjects. Nothing in it is of anybody.
import { EVERYDAY } from '../src/everyday-words.mjs';
import { rng } from './helpers.mjs';
import { madeClip } from './moments-made.mjs';
import { dayAt, follow, madeYear } from './story-links-made.mjs';

const SMALL = 'the a to and it is i you that of in we on was for this so have they with at but not are what there do be all can no go up one'.split(' ');
const PARTS = ['bra', 'dol', 'fen', 'gri', 'hus', 'kel', 'lom', 'mir', 'nop', 'pra', 'quil', 'ros', 'sten', 'tur', 'vel', 'wim', 'yar', 'zeb', 'clo', 'dru']; const ENDS = ['k', 'nt', 'm', 'rd', 'p', 'sh', 'lt', 'g', 'n', 'b'];
// Words nobody knows, as rare ones are to whoever counts: the n-th of 40,000.
const rareWord = (n) => PARTS[n % 20] + PARTS[Math.floor(n / 20) % 20].slice(0, 2) + PARTS[Math.floor(n / 400) % 20].slice(0, 2) + ENDS[Math.floor(n / 8000) % 10];
const DAYS = 150; const NAMES = 24; const PLACES = 40;
export function madeLarge(store, project, { clips = 3500, happenings = 1000, seed = 11 } = {}) {
  const { next: r } = rng(seed); const at = (n) => Math.floor(r() * n); const everyday = [...EVERYDAY].filter((w) => w.length > 2); const words = [...everyday, ...Array.from({ length: 40000 }, (_, i) => rareWord(i))]; const names = Array.from({ length: NAMES }, (_, i) => `${rareWord(39000 + i * 37)}o`); const places = Array.from({ length: PLACES }, (_, i) => `${rareWord(38000 + i * 41)}ia`);
  // The word at a rank is said 1/rank as often as the first.
  const sums = []; let sum = 0; for (let i = 0; i < words.length; i++) sums.push(sum += 1 / (i + 4)); const zipf = () => { const x = r() * sum; let [a, b] = [0, sums.length - 1]; while (a < b) { const m = (a + b) >> 1; if (sums[m] < x) a = m + 1; else b = m; } return words[a]; };
  const made = madeYear(store, project, { noise: 0 }); let n = 20000; const each = (clips - (made.next - 1)) / happenings; let left = 0;
  store.atomic(() => {
    for (let h = 0; h < happenings; h++) {
      const day = Math.floor((h * DAYS) / happenings); const hour = 5 + ((h * 2) % 15); const start = at(50); const subjects = [...Array.from({ length: 4 }, zipf), names[at(NAMES)], places[Math.floor((day / DAYS) * PLACES)]]; const word = () => { const x = r(); return x < 0.45 ? SMALL[at(SMALL.length)] : x < 0.6 ? subjects[at(subjects.length)] : zipf(); }; const line = (k) => Array.from({ length: k }, word).join(' ');
      left += each; for (let k = 0; left >= 1; k++, left -= 1) {
        const talks = r() < 0.55; const said = talks ? Array.from({ length: 1 + at(4) }, (_, i) => [0.5 + i * 5, `speaker-${1 + at(3)}`, `${line(4 + at(9))}${r() < 0.15 ? '?' : '.'}`]) : [];
        const id = madeClip(store, project, { n: n++, at: dayAt(day, hour, start + k), long: 22 + Math.round(r() * 900) / 10, said, seen: r() < 0.8 ? [line(8 + at(6)), 2 + at(15)] : null, heard: r() < 0.12 ? [[6, 8, 'laughter', 0.8]] : [], people: at(3) });
        if (r() < 0.4) { const [x, y, g, f, l] = [r() - 0.5, (r() - 0.5) * 0.3, r() < 0.2 ? 0.4 : 0, 1 + r() * 5, 1 + r() * 4]; follow(store, project, id, { cam: (t) => (t >= f && t < f + l ? [x, y, g] : [0, 0, 0]), boxes: Array.from({ length: at(4) }, () => [r() * 0.8, r() * 0.5, 0.1 + r() * 0.15, 0.3 + r() * 0.3]) }); }
      }
    }
  });
  return made;
}
