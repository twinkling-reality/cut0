// Where in a film something stands that the person spoke of: its opening, a change from one part to the next, its ending, or any other
// moment. Told by the seconds of a cut where those are known, else by the words for it, also where they are typed in a hurry. Nobody's
// film and nobody's words are in here: only what people call the places of a film.
//
//   whereSaid(text)                      those the words name: a list, mostly of one
//   whereAsked(text)                     the one that somebody asks for who tells what they are about to make, or null
//   whereAt(tl, from_s, until_s)         the one a stretch of a cut is, by its length, its parts and its songs (songs: [{ at_s }])
//   likeWord(word, known)                whether a word is another one, or one of them mistyped
export const WHERE = Object.freeze(['opening', 'change', 'ending', 'moment']);
export const WHERE_WORDS = Object.freeze({ opening: 'an opening', change: 'a change from one part to the next', ending: 'an ending', moment: 'a moment' });

const CALLED = {
  opening: 'opening openings opener intro intros introduction title titles',
  change: 'transition transitions',
  ending: 'ending endings outro credits finale',
};
// Words that are near those and are none of them: what is mistyped is the one it is nearest to, and as near to both it is the one of a film.
const OTHERS = 'editing edits eating evening sending spending enduring opinion opinions open opened option options operating translation translations transportation tradition position little tilted intruder'.split(' ');
const OF = new Map(Object.entries(CALLED).flatMap(([where, words]) => words.split(' ').map((w) => [w, where])));
// Said of the place where no word of its own stands.
const SAID = {
  opening: /\b(?:at|from|in|for) the (?:very )?(?:beginning|start)\b|\bbeginning (?:part|sequence|scene|shot|clip)s?\b|\bfirst (?:scene|shot|clip|few seconds|couple (?:of )?seconds)\b/i,
  change: /\bnext song\b|\bfrom one (?:song|part|scene|place) to (?:the next|another)\b|\bsong (?:just |suddenly |randomly )?(?:changes?|switch(?:es)?)\b|\bjoins?\b(?= (?:from|between|into|to)\b)/i,
  ending: /\bat the (?:very )?end\b(?! of (?!(?:the|this|my|our|a) (?:film|movie|video|edit|cut)\b))|\bthe end of (?:the|this|my|our|a) (?:film|movie|video|edit|cut)\b|\blast (?:scene|shot|clip|part)\b/i,
};
// What is about to be made is told in other words than what was seen.
const ASKED = {
  change: /\bchange(?:s|d|over)?\b(?=.*\b(?:from|to|into|between)\b)|\bfrom\b.{2,80}\b(?:to|into)\b|\b(?:goes|going|go|cuts?|cutting|turns?|leads?|hands?) (?:over |on )?(?:in)?to\b|\bbetween\b.{2,80}\band\b|\b(?:old|previous|first|last|one) (?:song|track)\b.*\b(?:new|next|second|other|another)\b|\b(?:new|next|second|other) (?:song|track)\b.*\b(?:old|previous|first|last) (?:one|song|track)\b/i,
  opening: /\b(?:opens?|starts?|begins?|starting|beginning) (?:with|on|in|at|the film|the video)\b|\b(?:beginning|start) of\b|\b(?:it|film|video|movie) (?:opens|starts|begins)\b/i,
  ending: /\b(?:ends?|closes?|finish(?:es)?) (?:with|on|in|at|the film|the video)\b|\bend of\b|\b(?:it|film|video|movie) (?:ends|closes|finishes)\b/i,
};

// How many letters have to be put in, taken out, changed or swapped to make one word the other, at most `most`.
function apart(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let [before, last] = [[], Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    [before, last] = [last, row];
  }
  return last[b.length];
}
// A longer word may have two letters wrong; one of five letters only two of them the wrong way round, and a shorter one is not guessed at.
const wrongIn = (w) => (w.length < 5 ? 0 : w.length < 7 ? 1 : 2);
const sorted = (w) => [...w].sort().join('');
const canBe = (w, k) => k[0] === w[0] && (w.length > 5 || sorted(w) === sorted(k));
export function likeWord(word, known) { return word === known || (canBe(word, known) && apart(word, known, wrongIn(word)) <= wrongIn(word)); }
const read = new Map();
function whereOfWord(w) {
  if (OF.has(w)) return OF.get(w);
  const most = wrongIn(w);
  if (!most) return null;
  if (!read.has(w)) {
    if (read.size > 20000) read.clear();
    const near = (words) => Math.min(...words.map((k) => (canBe(w, k) ? apart(w, k, most) : most + 1)));
    const [best] = Object.entries(CALLED).map(([where, words]) => [where, near(words.split(' '))]).sort((a, b) => a[1] - b[1]);
    read.set(w, best[1] <= most && best[1] <= near(OTHERS) ? best[0] : null);
  }
  return read.get(w);
}
const wordsOf = (text) => String(text ?? '').toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];

export function whereSaid(text) {
  const out = new Set(wordsOf(text).map(whereOfWord).filter(Boolean));
  for (const [where, re] of Object.entries(SAID)) if (re.test(String(text ?? ''))) out.add(where);
  return WHERE.filter((w) => out.has(w));
}
export function whereAsked(text) {
  const said = whereSaid(text);
  if (said.length) return said.includes('change') ? 'change' : said[0];
  return Object.entries(ASKED).find(([, re]) => re.test(String(text ?? '')))?.[0] ?? null;
}

// So near to the beginning or the end of a cut a stretch is its opening or its ending, in a short one a tenth of it; and so near to where one
// part or one song gives way to the next it is that change.
const ENDS_S = 20;
const JOIN_S = 2.5;
export function whereAt(tl, from_s, until_s = null) {
  const long = Number(tl?.duration_s) || 0;
  const to = until_s ?? from_s;
  const near = Math.min(ENDS_S, long / 10);
  if (!long) return 'moment';
  if (from_s < near / 2 || to <= near) return 'opening';
  const last = (tl.parts ?? []).length > 2 ? tl.parts.at(-1) : null;
  if (to >= long - near || (last && from_s >= last.start_s - 1e-6)) return 'ending';
  const joins = [...(tl.parts ?? []).slice(1).map((p) => p.start_s), ...(tl.songs ?? []).map((s) => s.at_s).filter((t) => t > near)];
  return joins.some((t) => t >= from_s - JOIN_S && t <= to + JOIN_S) ? 'change' : 'moment';
}
