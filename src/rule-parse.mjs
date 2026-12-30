// Pure rule text parser and condition contradiction check, shared by owner-rules and taste-rank.
import { MEASURES, conditionOf, cutsAWord } from './learning.mjs';

const plainWords = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Whether two conditions of one measure leave open which holds: another value for the same thing, or
// no value between the two. "At least 1 s" and "at most 4 s" hold side by side.
export function atOdds(a, b) {
  if (Object.keys(a).some((k) => k in b && JSON.stringify(a[k]) !== JSON.stringify(b[k]))) return true;
  return Math.max(a.min ?? -Infinity, b.min ?? -Infinity) > Math.min(a.max ?? Infinity, b.max ?? Infinity);
}

const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const N = `(\\d+(?:\\.\\d+)?|${NUMBERS.join('|')})`;
const S = '\\s*(?:s|secs?|seconds?)\\b';
const value = (t) => { const i = NUMBERS.indexOf(String(t).toLowerCase()); return i < 0 ? Number(t) : i + 1; };
// A rule with a condition on it ("except at the end") says more than a detector can hold.
const EXCEPT = /\b(?:unless|except|without|but|only if|other than|apart from|instead)\b/i;
const OVER = '(?:longer|more|over|above)(?:\\s+than)?';
const UNDER = '(?:shorter|less|under|below)(?:\\s+than)?';
const VERB = '(?:(?:is|are|be|goes|runs?|lasts?|stays?|held|for)\\s+)*';
// Something seen twice, said of a moment, a shot or footage. Of a clip it says more than the detector holds: a clip may
// have two moments in the film. Said of neighbours, or of a part of the film alone, it is another rule.
const SEEN = '(?:moments?|shots?|footage)';
const ANY = '(?:(?:the|a|an|any|one|single|exact|very|same)\\s+)*';
const NOT = "\\b(?:no|never|not|don't|do not|avoid|stop)\\s+";
const SHOW = '(?:(?:ever|want|to|show|showing|use|using|play|playing|see|seeing|have|having|put|include)\\s+)*';
const THERE = '(?:(?:of|is|are|be|being|shown|used|seen|played|appears?|comes?|in|across|the|a|any|same|clip|film|video|cut|whole)\\s+)*';
const TWICE = [
  `${NOT}${SHOW}${ANY}${SEEN}\\s+${THERE}(?:twice|more than once|two times)\\b(?!\\s+(?:as|the)\\b)`,
  `${NOT}(?:any\\s+)?(?:repeat(?:ed|ing)?|duplicated?|reus(?:e|ed|ing))\\s+(?:of\\s+)?${ANY}${SEEN}\\b`,
  `\\b(?:every|each)\\s+(?:moment|shot)\\s+${THERE}(?:only\\s+|just\\s+|at most\\s+)?once\\b`,
].map((re) => new RegExp(re, 'i'));
const LESS = /\b(?:in a row|back to back|next to|nearby|close together|within|outside|aside|(?:one|the same|each|a) (?:part|scene|song))\b/i;

// What words say that a detector here can measure, as [{ measure, condition }]; none when they say
// nothing of the kind, or only part of what their measure needs. `base`: the checks the words stand
// in for, whose other numbers are kept when the words name the same measure.
export function readRule(text, base = []) {
  const t = String(text ?? '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
  const of = (measure) => base.find((b) => b.measure === measure)?.condition ?? null;
  // The words cut0 itself says a check in are read back as that check.
  const own = base.find((b) => plainWords(MEASURES[b.measure]?.says(b.condition)) === plainWords(t));
  if (own) return [{ measure: own.measure, condition: own.condition }];
  const out = [];
  const add = (measure, input) => {
    let bad = false;
    const condition = conditionOf(measure, input, () => { bad = true; });
    if (bad || (['shot.length', 'export.duration'].includes(measure) && condition.min === undefined && condition.max === undefined)) return;
    if (condition.min !== undefined && condition.max !== undefined && condition.min > condition.max) return;
    out.push({ measure, condition });
  };
  const at = (re) => { const m = new RegExp(re, 'i').exec(t); return m ? value(m[1]) : undefined; };
  const span = (thing) => {
    const max = at(`\\b(?:no|never(?: an?| any)?|not an?)\\s+(?:single\\s+)?${thing}\\s+${VERB}${OVER}\\s+${N}${S}`)
      ?? at(`\\b(?:every|each|all)\\s+${thing}\\s+${VERB}(?:at most|${UNDER})\\s+${N}${S}`) ?? at(`\\b${thing}\\s+${N}${S}\\s+or\\s+(?:shorter|less)`);
    const min = at(`\\b(?:no|never(?: an?| any)?|not an?)\\s+(?:single\\s+)?${thing}\\s+${VERB}${UNDER}\\s+${N}${S}`)
      ?? at(`\\b(?:every|each|all)\\s+${thing}\\s+${VERB}(?:at least|${OVER})\\s+${N}${S}`) ?? at(`\\b${thing}\\s+${N}${S}\\s+or\\s+(?:longer|more)`);
    return min === undefined && max === undefined ? null : { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
  };
  const paid = at(`\\b(?:no|never|nothing)\\b.*?\\bh[eo]ld\\b.*?\\b${OVER}\\s+${N}${S}.*\\bwithout\\b.*\\bpay-?off\\b`);
  if (paid !== undefined) { if (of('hold.payoff')) add('hold.payoff', { ...of('hold.payoff'), max: paid }); return out; }
  if (EXCEPT.test(t)) return out;
  const shot = span('shots?');
  if (shot) add('shot.length', shot);
  const whole = span('(?:exports?|films?|videos?)');
  if (whole) add('export.duration', whole);
  const loud = /(?<!\b(?:not|never|no)\s)(-\d{1,2}(?:\.\d)?)\s*LUFS\b/i.exec(t);
  if (loud) add('loudness.integrated', { ...(of('loudness.integrated') ?? {}), target: Number(loud[1]) });
  if (/\b(?:no|never(?: an?| any)?)\s+(?:held|frozen) frames?\b|\bno\s+(?:frame )?stutter/i.test(t)) add('motion.held', { max: 0 });
  const held = at(`\\bat most\\s+${N}\\s+held frames?`);
  if (held !== undefined) add('motion.held', { max: held });
  if (/\b(?:one|nobody|person|people|face|someone|anyone|anybody|friend)\b/i.test(t)) {
    const run = at(`\\b(?:more than|over|at most|no more than|up to)\\s+${N}\\s+shots?\\s+(?:in a row|running|back to back)`);
    if (run !== undefined) add('person.run', { max: run });
  }
  const views = '(?:empty\\s+|scenic\\s+|scenery\\s+)*(?:reveals?|views?)';
  const seen = at(`\\b(?:more than|over|at most|no more than|only)\\s+${N}\\s+${views}\\s+(?:of|per|for)\\s+(?:(?:one|the same|each|every|a)\\s+)?place`) ?? at(`^${N}\\s+${views}\\s+(?:per|for each|of each)\\s+place`);
  if (seen !== undefined) add('scenery.reveal', { max: seen });
  const met = at(`\\bevery\\s+(?:recurring\\s+)?(?:person|friend)\\b.*\\bonce\\b.*?${N}\\s+shots?`);
  if (met !== undefined) add('person.introduced', { min_shots: met });
  if (cutsAWord(t)) add('word.cut', {});
  if (!LESS.test(t) && TWICE.some((re) => re.test(t))) add('footage.repeat', of('footage.repeat') ?? {});
  return out;
}
