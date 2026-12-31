// A shot in one line, for an agent that did not say how many it wants: where it is, what made it fit, how
// many people were counted in it, and whether the film has it already. Everything measured of it is at
// limit=<n>, or at the shot's own address.
import { isAsked } from './described.mjs';
import { stem, wordsIn } from './common.mjs';

// As many as an agent that makes a section looks at before it takes one or asks for something else.
export const BEST = 12;
// Beside what was asked for: shots beside story records, and story records beside shots.
export const BESIDE = Object.freeze({ shots: 3, records: 5 });
const MOST = 150;

// The lists of the footage read that give an entry a line.
export const IN_LINES = new Set(['matches', 'laughs', 'pairs', 'angles', 'retakes']);

// How many entries the rest of a list goes on with, where the read itself gives so many.
export const pageOf = (uri, path) => (/^cut0:\/\/footage\//.test(uri) && path.length === 1 && IN_LINES.has(path[0]) ? BEST : null);

// The part of a text that has the words asked for, at most 150 characters: the sentence with most of them,
// from just before the first one when the sentence is longer.
export function partWith(text, asked, own = []) {
  const all = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (all.length <= MOST) return all;
  // A word in it that was typed counts, and only where there is none another name for it.
  const typed = own.length && own.some((a) => all.split(' ').some((w) => isAsked(w, a))) ? own : asked;
  const hits = (s) => new Set(s.split(' ').flatMap((w) => typed.filter((a) => isAsked(w, a)))).size;
  const said = all.split(/(?<=[.!?]) /).map((s) => ({ s, n: hits(s) })).sort((a, b) => b.n - a.n)[0].s;
  if (said.length <= MOST) return said;
  const words = said.split(' ');
  let from = Math.max(0, words.findIndex((w) => typed.some((a) => isAsked(w, a))) - 4);
  // What stands at the end of a sentence is given with as much before it as there is room for.
  while (from > 0 && words.slice(from - 1).join(' ').length <= MOST - 8) from -= 1;
  let out = from ? '...' : '';
  for (const w of words.slice(from)) { if (out.length + w.length + 4 > MOST) return `${out}...`; out += `${out && out !== '...' ? ' ' : ''}${w}`; }
  return out;
}

// What was asked for first, then the others.
const first = (list, asked, n) => { const has = (x) => asked.some((a) => isAsked(x, a)); return [...list].sort((a, b) => has(b) - has(a)).slice(0, n); };

// m: the shot as the search made it. text: the description that fits best, or none. said: what is spoken
// there, when the question was about that. unsure: why its words are not sure, where they are not (doubt.mjs). by: the thing recognised or heard that made it fit, when that did.
// asked: the words looked for. typed: those it was found by, as they stand there. who: { by, looked_at }, who says what it shows
// where that was no agent, and that nobody looked at the clip where nobody did (happenings.mjs).
export function shortMatch(m, { opts, asked, own = [], typed = [], text, said, unsure, by = {}, who = {} }) {
  const shows = partWith(text, asked, [...own, ...typed.flatMap((w) => wordsIn(String(w).toLowerCase())).map((w) => ({ stem: stem(w) }))]);
  const named = (key, n) => [...new Set([by[key], ...first(m[key], opts[key] ?? [], n)].filter(Boolean))].slice(0, n);
  return {
    asset: m.asset, from_s: m.from_s, to_s: m.to_s,
    ...(shows ? { shows } : {}), ...who,
    ...(m.seen.length && (opts.seen?.length || by.seen || !shows) ? { seen: named('seen', 4) } : {}),
    ...(m.sound.length && (opts.sound?.length || by.sound || !shows) ? { sound: named('sound', 2) } : {}),
    ...(said ? { said: partWith(said, asked, own), ...(unsure ? { unsure } : {}) } : {}),
    ...(opts.person && m.people.length ? { people: m.people.slice(0, 4) } : {}),
    ...(m.place ? { place: m.place } : {}),
    ...(m.measurements.visual_search ? { peak_s: m.measurements.visual_search.peak_t } : {}),
    ...(m.counted ? { counted: m.counted } : {}),
    ...(m.why ? { why: m.why } : {}),
    ...(m.without ? { without: m.without } : {}),
    ...(m.in_short ? { in_short: m.in_short } : {}),
    ...(m.happening ? { happening: m.happening } : {}),
    in_film: m.clip.in_film === true, ...(m.clip.film_has ? { film_has: m.clip.film_has } : {}),
    ...(m.also ? { also: m.also } : {}),
  };
}
export const SHORT = 'More: limit=<n>, or one shot at cut0://range/<asset>/<from_s>-<to_s>.';
