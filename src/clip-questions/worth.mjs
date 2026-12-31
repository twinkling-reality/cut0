// Whether a question is worth a person's time, told from the words alone. The bar: a friend who edits this film would ask it, and the
// answer changes what goes into the film. What is said every day, and what a model puts where it knows nothing, is below it.
//
//   telling(text)               the roots in it that say something: no everyday word (everyday-words.mjs)
//   unsettled(line, again)      those of a line that were not heard the same way the second time (again: what that heard, or null)
//   particular(know, seen)      why something to know first says more than the pictures do ('a name', 'an earlier event', 'a rule'), or null
//   happensTo(thing, text)     whether the text tells that something happens to the thing: it is given, lost, passed on, laughed about
//   passesBy(looks)             somebody who by their looks only passes by
import { saysMuch } from '../everyday-words.mjs';
import { CLEAR_ALIKE } from '../footage/doubt.mjs';
import { rootOf } from '../footage/meanings.mjs';

const wordsIn = (t) => String(t ?? '').match(/\p{L}+(?:['’]\p{L}+)?/gu) ?? [];
const roots = (t) => wordsIn(t).filter((w) => !/['’]/.test(w) || /['’]s$/i.test(w)).map((w) => rootOf(w.toLowerCase().replace(/['’]s$/, '')));
export const telling = (text) => [...new Set(roots(text).filter(saysMuch))];

// Two programs heard the line, and it was heard once more with the voice alone. Where the two agree on nearly all of it, or the third says
// the same word, that word is settled.
export function unsettled(line, again = null) {
  const alike = line.clear?.alike; if (Number.isFinite(alike) && alike >= CLEAR_ALIKE) return [];
  const heard = new Set(roots(again)); return telling(line.text).filter((r) => !heard.has(r));
}

// Words a model fills the place with: what sort of thing it is, how it feels, what somebody is to somebody.
const VAGUE = new Set(`playful gesture splash celebration celebrate affection affectionate greet greeting humor humour humorous silly joke joking prank funny amusing tease teasing friendship tradition traditional culture cultural
  custom customary context situation mood atmosphere excitement excited surprise surprised careful caution bond bonding camaraderie connection relationship familiar comfortable intent intention expression emotion emotional reaction
  playfulness mischief mischievous spontaneous casual informal typical common normal popular activity event occasion moment interaction communication meaning symbol symbolize sign signal indicate imply suggest express enthusiasm
  enthusiastic cheerful joy joyful affectionately lighthearted harmless unexpected previously prior`.split(/\s+/).map(rootOf));
const EARLIER = /\b(?:yesterday|earlier|previously|last (?:night|week|month|year|time|spring|summer|autumn|winter)|(?:day|night|week|month|morning|evening|year) before|(?:days?|weeks?|months?|years?|hours?) ago|ever since|used to|had (?:just |already |never |once )?(?:lost|won|promised|bet|sworn|agreed|refused|forgotten|missed|broken|stolen|told|said|fallen|left|been)|lost|won|promised|bet|swore|agreed|refused|forgot|missed|broke|stole)\b/i;
// What happened, in words that are everyday ones and say enough beside a time.
const DEED = /\b(?:lost|won|promised|bet|swore|sworn|forgot|forgotten|missed|broke|broken|stole|stolen|fell|fallen|crashed|sank|fought|refused|dared|burnt|burned|dropped)\b/i;
const WHEN = /\b(?:yesterday|earlier|last (?:night|week|month|year|time|spring|summer|autumn|winter)|(?:day|night|week|month|morning|evening|year) before|(?:days?|weeks?|months?|years?|hours?) ago)\b/i;
const RULE = /\b(?:rules?|whoever|loser|winner|loses|penalty|forfeit|not allowed|forbidden|has to|have to|must)\b/i;
// A capital inside the sentence that no everyday word has. Of a people or a tongue it is nobody's name.
const isName = (w) => /^\p{Lu}\p{Ll}{2,}$/u.test(w) && saysMuch(rootOf(w.toLowerCase())) && !/.{3}(?:ish|ese|ean|ian|ican)$/.test(w);

export function particular(know, seen = '') {
  const text = String(know ?? '').trim(); if (!text) return null; const shown = new Set(roots(seen)); const own = telling(text).filter((r) => !VAGUE.has(r) && !shown.has(r));
  if (text.split(/(?<=[.!?])\s+/).some((s) => wordsIn(s).slice(1).some(isName))) return 'a name';
  if (EARLIER.test(text) && (own.length || (WHEN.test(text) && DEED.test(text)))) return 'an earlier event';
  return RULE.test(text) && own.length > 1 ? 'a rule' : null;
}

const PASSING = /\b(?:pass(?:es|ing|ers?)?(?:[- ]?by)?|passersby|bystanders?|onlookers?|pedestrians?|tourists?|strangers?|crowd|waiters?|waitress(?:es)?|vendors?|cashiers?|walk(?:s|ing) (?:by|past|behind)|in the (?:back|background|distance)|background|behind (?:him|her|them)|other (?:guests?|people|visitors?))\b/i;
export const passesBy = (looks) => PASSING.test(String(looks ?? ''));

// A thing somebody wears or holds all day has no story: one that changes hands, goes missing or is laughed about may have one. The deed has
// to be done to the thing itself, in one clause: "he gives her the lamp", and not "he gives a wave with the lamp in his hand".
const DONE_TO = /^(?:gives?|gave|giving|hands|handed|handing|passes|passed|passing|loses?|lost|losing|finds?|found|finding|steals?|stole|stealing|breaks?|broke|breaking|hides?|hid|hiding|swaps?|swapped|swapping|trades?|traded|trading|returns?|returned|returning|forgets?|forgot|forgetting|borrows?|borrowed|borrowing|wins?|won|winning|inherits?|inherited|mocks?|mocked|teases?)$/;
const DONE = /^(?:given|handed|passed|lost|found|stolen|broken|breaks|broke|hidden|swapped|traded|returned|forgotten|borrowed|missing|gone|vanishes|vanished|disappears|disappeared)$/;
const LAUGHED = /^(?:laugh|laughs|laughed|laughing|joke|jokes|joked|joking|giggle|giggles|giggled|giggling)$/;
const APART = /^(?:with|in|on|near|by|while|and|as|at|from|through|under|over|behind|beside|wearing|holding|carrying|using|wears|holds)$/;
export function happensTo(thing, text) {
  const own = roots(thing).at(-1); if (!own) return false;
  return String(text ?? '').split(/[.,;:!?]+/).some((part) => {
    const words = wordsIn(part.toLowerCase()); const at = words.flatMap((w, i) => (rootOf(w.replace(/['’]s$/, '')) === own ? [i] : []));
    return at.some((i) => {
      const clear = (from, to) => !words.slice(from, to).some((w) => APART.test(w)); const early = words.slice(0, i);
      const j = early.findLastIndex((w) => DONE_TO.test(w)); if (j >= 0 && i - j <= 5 && clear(j + 1, i)) return true;
      const k = early.findLastIndex((w) => LAUGHED.test(w)); if (k >= 0 && i - k <= 5 && /^(?:at|about|over)$/.test(words[k + 1]) && clear(k + 2, i)) return true;
      const m = words.findIndex((w, n) => n > i && DONE.test(w)); return m > 0 && m - i <= 4 && clear(i + 1, m);
    });
  });
}
