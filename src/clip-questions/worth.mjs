// Whether a question is worth a person's time, told from the words alone. The bar: a friend who edits this film would ask it, and the
// answer changes what goes into the film. What is said every day, and what a model puts where it knows nothing, is below it.
//
//   telling(text)               the roots in it that say something: no everyday word (everyday-words.mjs)
//   unsettled(line, again)      those of a line that were not heard the same way the second time (again: what that heard, or null)
//   particular(know, seen)      why something to know first says more than the pictures do ('a name', 'an earlier event', 'a rule'), or null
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
