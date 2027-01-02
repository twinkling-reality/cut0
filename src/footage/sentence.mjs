// Reads one plain sentence about footage: "quiet moments by the water with two people, not used yet". It takes
// out what cut0 measures (how many people, how loud, how it moves, when, where, whether the film has it) and
// leaves the rest for words. It says how it understood every piece. No model and no network: what a sentence
// can hold is written down here, and what a word means in meanings.mjs. asked.mjs looks for the pieces.
//
// A piece: { is, value, said, as, not }. is: what it is about (PIECES below). said: the words of the sentence. as: how they
// were understood, for a person to read. not: it must not be so.
import fs from 'node:fs';
import { Refusal } from '../refusal.mjs';
import { wordsIn } from './common.mjs';
import { LONG_NAMES, MEANT_WORDS, asOne, rootOf } from './meanings.mjs';
import { doesIt } from './mishaps.mjs';

// What an agent may hand over itself, by the same names the answer gives them back under, and what each takes.
export const PIECES = Object.freeze({
  used: 'true or false: whether the film has it', people: 'none, one, two, more or some', person: 'names, all of them in it, or "not" and a name', place: 'the name of a place', day: '1 for the first day of filming, -1 for the last, "-1 evening" for the last that has an evening, a date, a weekday or a month',
  time: 'morning, afternoon, evening or night', sound: 'quiet or loud', feel: 'calm or wild', light: 'golden, bright or dark', camera: 'pan, pan_left, pan_right, tilt, tilt_up, tilt_down, push_in, pull_out, handheld, shaky, whip_pan, locked, moving or drone',
  framing: 'close, medium or wide', speech: 'true or false: whether somebody speaks', said: 'words that are spoken', heard: 'things that are heard', words: 'things that are seen, heard or described', without: 'things that must not be there',
  length: 'short, long, or seconds as "under 5" or "over 10"', type: 'photo or video', shape: 'upright, sideways or square', most: 'loudest, quietest, wildest, calmest, longest, shortest, brightest, darkest or best looking', looks: 'good, or bad',
});

const SMALL = new Set(`a an the of with in on at and or is are was were be been being to by for from into onto over under near it its this that these those there their his her him they them he she as while where which who whose some
 any not very i me my we us our you your can could will would should have has had do does did just like so but what when how if than then too also really quite something anything everything somebody someone anybody anyone up out off
 moment moments clip clips shot shots footage video videos scene scenes film films filmed filming movie recording recorded record picture pictures image images frame frames camera cameras view part parts bit bits piece pieces thing things stuff kind kinds sort type
 show shows showing find search give want wants wanted need needs please look looks looking see sees seen get gets getting got go goes going gone come comes coming came take takes taking took taken make makes making made put puts pass passes passing passed happen happens happening
 place places time times day days more most much many lot lots few several all whole entire each every other another both together again still yet ever never already use used using during across along through behind between around next against towards toward beside inside
 top bottom side front back middle background foreground first last little small big nice good great great lovely shot people person persons human humans one ones about only alone us having have let lets start starts starting end ends ending keep say says without no nor except here now ago once maybe perhaps after before round else away closer nothing full far early late second third fourth beyond somewhere anywhere sometime b-roll broll able`.trim().split(/\s+/));
SMALL.delete('inside');
// Of the small ones these say nothing at all; the others (behind, background, camera) tell shots apart where a description has them.
const MUTE = new Set(`a an the of with in on at and or is are was were be been being to by for from as it its this that these those there their his her him they them he she while where which who whose some any not very i me my we me us our you your
 can could will would should have has had do does did just like so but what when how if than then too also really quite only about us having let lets say says no nor except now ago once maybe perhaps else able please want wants wanted need needs`.trim().split(/\s+/));
// "Show me all the clips of" is said to who looks, not of what is looked for.
const PLEASE = /^\s*(?:(?:please|can you|could you|i want to|i'd like to|let me|are there|is there|do we have|have we got) )*(?:show|find|give|get|see|bring|search|look)?(?: (?:me|us|for|up))*(?: (?:all|any|some|every|the|a|an|of|my|our))*(?: (?:clips?|shots?|footage|videos?|moments?|scenes?|parts?))?(?: (?:of|with|where|when|in which|that))?(?= )/;
// Whether a word says little by itself: it chooses the order of what fits, and not what fits.
export const saysLittle = (w) => SMALL.has(w);
const PERSON = '(?:people|persons?|humans?|men|man|women|woman|guys?|friends?|kids?|children|child|boys?|girls?|adults?|strangers?|hikers?|walkers?|swimmers?|dancers?|cyclists?|surfers?|tourists?|travell?ers?|musicians?|family members|of us|of them|faces?|figures?|lovers|brothers|sisters|siblings|parents|grandparents)';
const ANYTHING = /^(?:some|any|every|no)thing|^(?:it|this|that|them|a lot|much|what|why|how)$/;
// Of these nothing is left to look for once they are counted.
const ANYBODY = /\b(?:people|persons?|humans?|friends?|guys?|strangers?|of us|of them|figures?|family members|adults?|faces?)\b/g;
const NUMBER = { one: 1, single: 1, two: 2, couple: 2, pair: 2, both: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const ORDER = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
export const nth = (n) => (n < 0 ? (n === -1 ? 'last' : `${ORDER[-n - 1] ?? `${-n}th`} to last`) : ORDER[n - 1] ?? `${n}th`);
export const spokenDay = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return MONTHS[m - 1] ? `${d} ${MONTHS[m - 1][0].toUpperCase()}${MONTHS[m - 1].slice(1)} ${y}` : String(iso); };
// Hours of the clock where it was filmed. Morning, afternoon, evening and night are cut0's own (local-time.mjs).
const HOURS = { morning: [5, 12], afternoon: [12, 17], evening: [17, 21], night: [21, 29], 'early morning': [4, 8], 'late morning': [10, 12], 'early afternoon': [12, 14], 'late afternoon': [15, 17], 'early evening': [17, 19], 'late evening': [19, 22], 'late night': [23, 29], dawn: [4, 8], dusk: [18, 22], noon: [11, 14], midnight: [23, 25] };
// Whether every word of a line is one of those no search looks for by itself: "let's go".
export const allSmall = (line) => wordsIn(line).every((w) => w.length < 2 || SMALL.has(w));
export const hoursOf = (time) => HOURS[time] ?? null;
const WHEN = { night: 'at night', 'late night': 'late at night', dawn: 'around dawn', dusk: 'around dusk', noon: 'around noon', midnight: 'around midnight' };
const clock = ([a, b]) => `${a % 24} to ${b % 24} o'clock`;

const CAMERA = {
  pan: 'the camera turns to a side', pan_left: 'the camera turns left', pan_right: 'the camera turns right', tilt: 'the camera tilts', tilt_up: 'the camera tilts up', tilt_down: 'the camera tilts down', push_in: 'the camera goes closer', pull_out: 'the camera goes back',
  handheld: 'filmed by hand', shaky: 'filmed by hand and shaking', whip_pan: 'the camera turns fast', locked: 'the camera stands still', moving: 'the camera moves', drone: 'filmed from the air',
};
// What the camera does in one stretch of a clip, by the state it was measured to be in: "turns left".
export const cameraDoes = (state) => (CAMERA[state] ?? state).replace(/^the camera /, '');
const stands = (v) => (v === 'shaky' ? 'the camera does not shake' : CAMERA[v].startsWith('filmed') ? `not ${CAMERA[v]}` : CAMERA[v].replace(/^the camera (turn|tilt|go|stand|move)(?:e?s)/, 'the camera does not $1'));
const CLOSE = { close: 'a close shot', medium: 'a medium shot', wide: 'a wide shot' };
const MOST = {
  loudest: ['sound', 1, 'the loudest there is'], quietest: ['sound', -1, 'the quietest there is'], wildest: ['feel', 1, 'where most moves and is heard'], calmest: ['feel', -1, 'where least moves and is heard'], longest: ['length', 1, 'the longest clips'], shortest: ['length', -1, 'the shortest clips'],
  brightest: ['light', 1, 'the brightest pictures'], darkest: ['light', -1, 'the darkest pictures'], 'best looking': ['looks', 1, 'the pictures macOS rates highest'],
};
export const mostOf = (value) => MOST[value] ?? null;
const FEEL = { calm: 'calmer than most of this footage: little moves and little is heard', wild: 'livelier than most of this footage: more moves and more is heard' };
const SOUND = { quiet: 'quieter than most of this footage', loud: 'louder than most of this footage' };
const LIGHT = { golden: 'a warm light, or a low sun in the picture', dark: 'darker than most of this footage', bright: 'brighter than most of this footage' };
const PEOPLE = { none: 'nobody in the picture', one: 'one person', two: 'two people', more: 'three people or more', some: 'somebody in the picture' };
const SHAPE = { upright: 'upright', sideways: 'wider than high', square: 'square' };
const LOOKS = { good: 'pictures macOS rates higher than most here', bad: 'pictures macOS rates lower than most here' };
const lengthSaid = (v) => { const m = /^(under|over) (\d+(?:\.\d+)?)$/.exec(v); return m ? `${m[1] === 'under' ? 'no longer' : 'no shorter'} than ${m[2]} s` : v === 'short' ? 'shorter than most clips here' : 'longer than most clips here'; };
// How a piece was understood, for a person to read.
export function understood(p, known = {}) {
  const no = p.not ? 'not ' : '';
  switch (p.is) {
    case 'used': return p.value ? 'in the film' : 'not in the film';
    case 'people': return `${no}${PEOPLE[p.value]}`;
    case 'person': return `${p.not ? 'without ' : ''}${p.value}`;
    case 'place': return `${no}at ${p.value}`;
    case 'day': return `${no}filmed ${p.of ? ofDays(p, known.daysWith?.(p.of) ?? []) : dayAs(p.value, known.days ?? [])}`;
    case 'time': return `${no}filmed ${WHEN[p.value] ?? `in the ${p.value}`}, ${clock(HOURS[p.value])} there`;
    case 'sound': return `${no}${SOUND[p.value]}`;
    case 'feel': return `${no}${FEEL[p.value]}`;
    case 'light': return `${no}${LIGHT[p.value]}`;
    case 'camera': return p.not ? stands(p.value) : CAMERA[p.value];
    case 'framing': return `${no}${CLOSE[p.value]}`;
    case 'speech': return p.value ? 'somebody speaks' : 'nobody speaks';
    case 'said': return `"${p.value}" is said`;
    case 'heard': return `${p.not ? 'no ' : ''}${p.value}, by what is heard`;
    case 'length': return lengthSaid(p.value);
    case 'type': return p.value === 'photo' ? 'a photo' : 'a video';
    case 'shape': return SHAPE[p.value];
    case 'most': return MOST[p.value][2];
    case 'looks': return LOOKS[p.value];
    default: return `${p.not ? 'no ' : ''}${p.value}, by what is seen, heard and described`;
  }
}
const ofDays = ({ value: v, of }, days) => { const d = days.at(v > 0 ? v - 1 : v); return `on the ${nth(v)} day with something of the ${of}${d ? `, ${spokenDay(d)}` : `: there ${days.length === 1 ? 'is one' : days.length ? `are ${days.length}` : 'is none'}`}`; };
const dayAs = (v, days) => {
  if (typeof v === 'number') { const d = days.at(v > 0 ? v - 1 : v); return `on the ${nth(v)} day${d ? `, ${spokenDay(d)}` : `: there ${days.length === 1 ? 'is one day' : `are ${days.length} days`} of filming`}`; }
  return /^\d{4}-\d\d-\d\d$/.test(v) ? `on ${spokenDay(v)}` : WEEK.includes(v) ? `on a ${v[0].toUpperCase()}${v.slice(1)}` : `in ${v}`;
};

const NOT = "(?:(?:is |are |was |were |it's )?(?:not|never|n't) (?:too |very |so |at all )?|without (?:any )?|no )";
const VERB_NOT = "(?:not|never|(?:have|has|did|do|does|is|are|was|were)n't|haven't|hasn't|didn't|isn't|aren't|wasn't|weren't)";
const FILM = '(?:the |my |our |this )?(?:film|movie|cut|edit|timeline|final cut|video)';
const LEAD = "(?:,? ?(?:and|but|which|that|what|still|so far|we|i|they|you|have|has|had|did|do|is|are|was|were|it|it's|been|currently|i've|we've) )*";
const word = (list) => `(?:${list.join('|')})`;
const TALK = '(?:talk(?:s|ing|ed)?|speak(?:s|ing)?|spoke|chat(?:s|ting)?|tell(?:s|ing)?|told|convers(?:ation|ing)|say(?:s|ing)?|said)';

// What it is for: how a shot would do as an opening is for whoever makes the film to judge, and no measure of it.
const FOR = /\b(?:(?:to (?:use|put|have|place)|(?:i|we|you) (?:can|could) (?:use|put)|good|great|perfect|nice|ideal|right|made) )?(?:for|as|at|in) (?:the |an? |my |our )(?:very |nice |good )?(?:opening|opener|intro(?:duction)?|start|beginning|ending|end|outro|finale|closing|transition|cutaway|title|titles|credits|thumbnail|trailer|teaser|montage|chorus|verse|bridge of the song|drop|hook|cold open)(?: (?:shot|scene|clip|sequence|of the (?:film|movie|video|song)))?\b/g;
// The rules, in the order they are tried: what one takes is gone for the next. Each gives { is, value } or a list.
const RULES = [
  [new RegExp(`${LEAD}${VERB_NOT} (?:yet |been |already |currently |ever )*(?:used?|using|in ${FILM}|part of ${FILM})(?: (?:yet|so far|anywhere|before|at all|it|them|in ${FILM}))*|\\bunused\\b(?: (?:yet|so far))?|\\bleft out(?: of ${FILM})?|\\bstill free\\b|\\bnot yet used\\b`, 'g'), () => ({ is: 'used', value: false })],
  [new RegExp(`\\b(?:(?:that|which) )?(?:we |i |we've |i've |is |are |was |were |have |has )*(?:already |currently )?used (?:already|in ${FILM})|\\balready used\\b|\\b(?:(?:that|which) )?(?:is |are )?(?:already |currently )?in (?:the|my|our) (?:film|movie|cut|edit|timeline)(?: already)?\\b|\\bthat (?:we|i) (?:already )?used\\b`, 'g'), () => ({ is: 'used', value: true })],
  // Nobody speaks.
  [new RegExp(`\\b(?:(?:with )?(?:nobody|no one|no body)(?: is| are)? ${TALK}(?: anything)?|without (?:any(?:one|body)? )?(?:${TALK}|speech|voices?|words|dialogue)|no (?:one )?(?:talking|speech|voices?|dialogue|speaking|words|conversation)|(?:not|nobody) speaking|where (?:nobody|no one) (?:${TALK}))\\b`, 'g'), () => ({ is: 'speech', value: false })],
  [/\b(?:the )?(?:very )?(loudest|noisiest|quietest|calmest|most peaceful|wildest|liveliest|most energetic|fastest|slowest|longest|shortest|brightest|darkest|best[- ]looking|most beautiful|prettiest|best)\b(?: (?:moments?|clips?|shots?|parts?|pictures?|scenes?|one))?(?: (?:of|in) (?:all|them all|everything|the footage|the film|all the footage))?/g,
    (m) => ({ is: 'most', value: { noisiest: 'loudest', 'most peaceful': 'calmest', slowest: 'calmest', liveliest: 'wildest', 'most energetic': 'wildest', fastest: 'wildest', 'best-looking': 'best looking', 'most beautiful': 'best looking', prettiest: 'best looking', best: 'best looking' }[m[1]] ?? m[1] })],
  // How many people.
  [/\b(?:with )?(?:nobody|no one|no-one|no body)\b(?: (?:is |are )?(?:in (?:it|them|sight|view|the (?:picture|frame|shot|scene|image)s?)|there|around|visible|at all))*|\b(?:without|no|zero|free of|empty of) (?:any )?(?:people|persons?|humans?|anyone|anybody|a soul)\b(?: (?:in (?:it|sight|view|the (?:picture|frame|shot|scene|image))|there|around|visible))?|\b(?:unpeopled|deserted|uninhabited|empty)\b/g, () => ({ is: 'people', value: 'none' })],
  // At least five and more than two are three or more; at least two is no count there is, and is read as two.
  [new RegExp(`\\b(at least|more than|over) (one|two|three|four|five|six|seven|eight|nine|ten|\\d{1,2}) (${PERSON})\\b`, 'g'), (m) => {
    const n = (NUMBER[m[2]] ?? Number(m[2])) + (m[1] === 'at least' ? 0 : 1);
    return n === 1 || n >= 3 ? { is: 'people', value: n === 1 ? 'some' : 'more', rest: m[3].replace(ANYBODY, '') } : null;
  }],
  [new RegExp(`\\b(two|a couple of|a pair of|both|three|four|five|six|seven|eight|nine|ten|a single|one|\\d{1,2})( (?!and\\b|or\\b)[a-z]+)?( (?!and\\b|or\\b)[a-z]+)? (${PERSON})\\b`, 'g'), (m) => {
    const n = NUMBER[m[1].replace(/^a | of$/g, '')] ?? Number(m[1]);
    return n > 0 ? { is: 'people', value: n === 1 ? 'one' : n === 2 ? 'two' : 'more', rest: [m[2], m[3], m[4].replace(ANYBODY, '')].filter(Boolean).join(' ') } : null;
  }],
  [/\b(?:just )?(?:the two of (?:us|them)|a couple|the couple|a pair|just us two|both of (?:us|them))\b/g, () => ({ is: 'people', value: 'two' })],
  [new RegExp(`\\b(?:(?:a )?(?:lots?|bunch|group|crowd|circle) of|many|several|so many|the whole|a few|all) (?:(?!and\\b|or\\b)[a-z]+ )?(${PERSON}|group|gang|team|crew)\\b|\\b(?:everyone|everybody|all of us|crowded|(?:a|the) (?:big |large |huge )?(?:crowd|group)|crowds)\\b`, 'g'), (m) => ({ is: 'people', value: 'more', rest: m[1] ? m[1].replace(ANYBODY, '').replace(/\b(?:group|gang|team|crew)\b/, '') : '' })],
  [/\b(?:people|persons?|humans?)\b(?! (?:talk|speak|say|chat))/g, () => ({ is: 'people', value: 'some' })],
  [/\b(?:all )?alone\b|\bon (?:his|her|my|their|your) own\b|\bby (?:him|her|my|your)self\b|\bsolo\b/g, () => ({ is: 'people', value: 'one' })],
  // When.
  [new RegExp(`\\b(?:(?:on|in|from|during|of) )?(?:the )?(?:very )?(${ORDER.join('|')}|last|final|\\d{1,2}(?:st|nd|rd|th))( to last)?(?: (?:filming|shooting))? (day|morning|afternoon|evening|night)(?: of (?:filming|shooting|the trip|the holiday))?\\b`, 'g'), (m) => {
    const n = /^(last|final)$/.test(m[1]) ? -1 : ORDER.indexOf(m[1]) + 1 || parseInt(m[1], 10);
    // The last evening is the last there is one of: the last day may have ended at noon.
    return m[3] === 'day' ? { is: 'day', value: m[2] ? -n : n } : [{ is: 'day', value: m[2] ? -n : n, of: m[3] }, { is: 'time', value: m[3] }];
  }],
  [new RegExp(`\\b(?:on )?day (one|two|three|four|five|six|seven|eight|nine|ten|\\d{1,2})\\b`, 'g'), (m) => ({ is: 'day', value: NUMBER[m[1]] ?? Number(m[1]) })],
  [/\b(?:on )?(\d{4}-\d{2}-\d{2})\b/g, (m) => ({ is: 'day', value: m[1] })],
  [new RegExp(`\\b(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${word(MONTHS)}\\b|\\b(?:on )?${word(MONTHS)} (?:the )?(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'g'), (m) => { const month = MONTHS.findIndex((x) => m[0].includes(x)); return { is: 'day', value: `${String(month + 1).padStart(2, '0')}-${String(Number(m[1] ?? m[2])).padStart(2, '0')}` }; }],
  [new RegExp(`\\b(?:on |last |that )?(?:a )?${word(WEEK)}s?\\b`, 'g'), (m) => ({ is: 'day', value: WEEK.find((x) => m[0].includes(x)) })],
  [new RegExp(`\\bin ${word(MONTHS)}\\b`, 'g'), (m) => ({ is: 'day', value: MONTHS.find((x) => m[0].includes(x)) })],
  [/\b(?:(?:in|during|at|from) )?(?:the )?(early|late)?(?: in the| at)? ?(morning|afternoon|evening|night)(?:time)?s?\b(?! sky)(?!(?<=evening) (?:light|sun|glow))(?: light(?!s))?/g, (m) => ({ is: 'time', value: `${m[1] && HOURS[`${m[1]} ${m[2]}`] ? `${m[1]} ` : ''}${m[2]}` })],
  [/\b(?:at|around|before|after) (dawn|dusk|noon|midday|midnight|lunchtime|first light|daybreak|sunrise|nightfall|twilight)\b|\b(tonight|midday|twilight|first light|early light)\b/g, (m) => ({ is: 'time', value: { dawn: 'dawn', 'first light': 'dawn', 'early light': 'dawn', daybreak: 'dawn', sunrise: 'dawn', dusk: 'dusk', twilight: 'dusk', nightfall: 'dusk', noon: 'noon', midday: 'noon', lunchtime: 'noon', midnight: 'midnight', tonight: 'night' }[m[1] ?? m[2]] })],
  // What is said. The words after it, to the next comma or piece, are looked for in what is spoken.
  [/\b(?:(?:where|when|what|which|how|who) )?(?:(?:did|does|do|is|are|can|some(?:body|one)|he|she|they|we|you|i|people|one of (?:them|us)) )*(?:say(?:s|ing)?|said|mention(?:s|ed|ing)?|talk(?:s|ing|ed)? (?:about|of)|speak(?:s|ing)? (?:about|of)|spoke (?:about|of)|tell(?:s|ing)? (?:us |me |them )?(?:about|of)|told (?:us |me |them )?(?:about|of)|asks?|asking|asked|the words?) (?:the word |about |something about |that |for )?([^|,.;]+)/g, (m) => ({ is: 'said', value: m[1] })],
  [/\b(?:tell(?:s|ing)?|told) (?:a |the |his |her |their |an? \w+ )?(?:story|stories|tale|joke)s?(?: about ([^|,.;]+))?/g, (m) => [{ is: 'speech', value: true }, ...(m[1] ? [{ is: 'said', value: m[1] }] : [])]],
  [/\b(?:is |are )?(?:talk(?:s|ing)?|speak(?:s|ing)?|chat(?:s|ting)?|conversations?|speech|dialogue|interview(?:s|ed)?|discuss(?:es|ing|ion)?|voices?)\b(?: (?:to|with) (?:each other|one another))?/g, () => ({ is: 'speech', value: true })],
  // How the camera moves and how near it is.
  [new RegExp(`(${NOT})?\\b(?:(?:slow(?:ly)?|smooth(?:ly)?|quick(?:ly)?|the|a|with) )*(?:camera |shot )?(?:(?:is|that|which) )?(?:slowly )?(whip[- ]?pan|swish pan)\\w*`, 'g'), (m) => ({ is: 'camera', value: 'whip_pan', not: !!m[1] })],
  [new RegExp(`(${NOT})?\\b(?:the )?camera (?:is )?(?:slowly |gently |quickly )?(?:goes|going|moves?|moving|looks?|looking|ris(?:es|ing)|climb(?:s|ing)?) (up|down)(?:wards?)?\\b`, 'g'), (m) => ({ is: 'camera', value: `tilt_${m[2]}`, not: !!m[1] })],
  [new RegExp(`(${NOT})?\\b(?:(?:slow|smooth|the|a|camera|slowly) )*tilt(?:s|ing|ed)?\\b(?: (up|down)(?:wards?)?)?`, 'g'), (m) => ({ is: 'camera', value: m[2] ? `tilt_${m[2]}` : 'tilt', not: !!m[1] })],
  [new RegExp(`(${NOT})?\\b(?:(?:slow|smooth|the|a|camera|slowly) )*(?:zoom(?:s|ing|ed)? out|pull(?:s|ing|ed)? (?:back|out|away)|dolly out|camera (?:is )?(?:slowly |gently |quickly )?(?:moves?|moving|goes|going) (?:back|away|backwards?))\\b`, 'g'), (m) => ({ is: 'camera', value: 'pull_out', not: !!m[1] })],
  [new RegExp(`(${NOT})?\\b(?:(?:slow|smooth|the|a|camera|slowly) )*(?:zoom(?:s|ing|ed)?(?: in)?|push(?:es|ing)?[- ]in|dolly(?: in)?|clos(?:es|ing) in|(?:moves?|moving|goes|going|gets?|getting) (?:closer|forwards?)|camera (?:is )?(?:slowly |gently |quickly )?(?:moves?|moving|goes|going) in)\\b(?: (?:on|to|towards?))?`, 'g'), (m) => ({ is: 'camera', value: 'push_in', not: !!m[1] })],
  [new RegExp(`(${NOT})?(?<!frying )(?<!cooking )\\b(?:(?:slow|smooth|the|a|camera|slowly) )*(?:pan(?:s|ning|ned)?|camera (?:turns?|moves?|goes|swings?|follows?))\\b(?: (?:slowly|gently))?(?: (?:to|towards?) the)?(?: (left|right))?`, 'g'), (m) => ({ is: 'camera', value: m[2] ? `pan_${m[2]}` : /pan/.test(m[0]) ? 'pan' : 'moving', not: !!m[1] })],
  [new RegExp(`(${NOT})?\\b(?:shak(?:y|ing|es|ey)|wobbly|jerky|shaken|camera shake)\\b(?: camera| footage)?`, 'g'), (m) => ({ is: 'camera', value: 'shaky', not: !!m[1] })],
  [new RegExp(`(${NOT})?\\b(?:hand[- ]?held|filmed by hand)\\b`, 'g'), (m) => ({ is: 'camera', value: 'handheld', not: !!m[1] })],
  [new RegExp(`(${NOT})?\\b(?:locked(?:[- ]?off)?|static|(?:on a |with a )?tripod|(?:steady|fixed|still|unmoving) (?:camera|shot|frame)|(?:the )?camera (?:is |stays |stands |does not |doesn't )?(?:still|steady|fixed|move))\\b`, 'g'), (m) => ({ is: 'camera', value: 'locked', not: !!m[1] })],
  [new RegExp(`(${NOT})?\\b(?:(?:shot |filmed |seen )?(?:by |from |with )?(?:a |the )?(?:drones?|aerials?|bird'?s[- ]eye)(?: view| shot| footage)?|from the air|(?:the )?moving camera|camera movement)\\b`, 'g'), (m) => ({ is: 'camera', value: /camera/.test(m[0]) ? 'moving' : 'drone', not: !!m[1] })],
  [/\b(?:an? |the )?(?:(?:extreme|very|really) )?(?:close[- ]?ups?|closeups?|close shots?|tight shots?|macro)(?: (?:shots?|view))?(?: of| on)?\b|\b(?:filmed |shot |from )?(?:very )?up close\b|(?<=[|,] ?)close(?= *(?:$|[|,]))/g, () => ({ is: 'framing', value: 'close' })],
  [/\b(?:an? |the )?(?:(?:extreme|very|really) )?(?:wide(?:[- ]angle)?|long|establishing|panoramic) (?:shots?|views?|angles?|pictures?|frames?)(?: of)?\b|\b(?:a )?(?:panorama|wides?)(?= of\b| over\b|$| \|)/g, () => ({ is: 'framing', value: 'wide' })],
  [/\b(?:an? |the )?(?:medium|mid)[- ]?(?:shots?|close[- ]?ups?)(?: of)?\b|\bwaist up\b/g, () => ({ is: 'framing', value: 'medium' })],
  // How it sounds, feels and looks.
  [new RegExp(`(${NOT})?\\b(?:quiet(?:er|ly)?|silent(?:ly)?|silence|hushed|soundless|noiseless|(?:little|low|soft) (?:sound|noise))\\b|\\b(?:no|without(?: any)?) (?:sounds?|noises?|audio)\\b`, 'g'), (m) => ({ is: 'sound', value: m[1] ? 'loud' : 'quiet' })],
  [new RegExp(`(${NOT})?\\b(?:loud(?:er|ly)?|noisy|deafening|noise)\\b`, 'g'), (m) => ({ is: 'sound', value: m[1] ? 'quiet' : 'loud' })],
  [new RegExp(`(${NOT})?\\b(?:calm(?:er|ly)?|peaceful(?:ly)?|serene|tranquil|gentle|gently|relax(?:ed|ing)|soothing|restful|slow(?:er|ly)?|still(?= (?:moments?|water|lake|air|life|image|scene))|motionless|barely moving|stillness|meditative)\\b`, 'g'), (m) => ({ is: 'feel', value: m[1] ? 'wild' : 'calm' })],
  [new RegExp(`(${NOT})?\\b(?:wild(?:er|ly)?(?! ?life| ?flowers?| animals?| horses?| birds?)|hectic|chaotic|chaos|frantic|energetic|energy|lively|crazy|rowdy|intense|action(?:[- ]packed)?|fast(?:[- ]paced|[- ]moving|er)?|dynamic|exciting|excited|turbulent|full of (?:energy|life|movement))\\b`, 'g'), (m) => ({ is: 'feel', value: m[1] ? 'calm' : 'wild' })],
  [new RegExp(`(${NOT})?\\b(?:(?:in )?(?:the )?(?:golden|warm|orange|evening) (?:light|glow|sunlight|sun)|golden hour|sunlit glow)\\b`, 'g'), (m) => ({ is: 'light', value: 'golden', not: !!m[1] })],
  [new RegExp(`(${NOT})?\\b(?:(?:in )?the dark|dark(?:er|ness)?|dim(?:ly lit)?|gloomy|low light|shadowy)\\b`, 'g'), (m) => ({ is: 'light', value: m[1] ? 'bright' : 'dark' })],
  [new RegExp(`(${NOT})?\\b(?:bright(?=(?: and [a-z]+)?(?: *$| *[|,]| (?:light|day|sun|sky|scene|room|street|beach|water|snow|picture|and)))|brighter|brightly lit|well lit|sunny|sunlit|(?:broad|full) daylight)\\b`, 'g'), (m) => ({ is: 'light', value: m[1] ? 'dark' : 'bright' })],
  [new RegExp(`(${NOT})?\\b(?:beautiful(?:ly)?|pretty|gorgeous|stunning|good[- ]looking|aesthetic|breathtaking)\\b`, 'g'), (m) => ({ is: 'looks', value: m[1] ? 'bad' : 'good' })],
  [/\b(?:ugly|badly (?:shot|filmed)|unusable|throwaway)\b/g, () => ({ is: 'looks', value: 'bad' })],
  // How long, and whether it moves at all.
  [/\bbetween (\d+(?:\.\d+)?) and (\d+(?:\.\d+)?) ?s(?:ec(?:ond)?s?)?(?: of)?\b/g, (m) => [{ is: 'length', value: `over ${m[1]}` }, { is: 'length', value: `under ${m[2]}` }]],
  [/\b(?:shorter|less|no longer|no more) than (\d+(?:\.\d+)?) ?s(?:ec(?:ond)?s?)?\b|\bunder (\d+(?:\.\d+)?) ?s(?:ec(?:ond)?s?)?\b/g, (m) => ({ is: 'length', value: `under ${m[1] ?? m[2]}` })],
  [/\b(?:longer|more|no shorter|no less) than (\d+(?:\.\d+)?) ?s(?:ec(?:ond)?s?)?\b|\b(?:over|at least) (\d+(?:\.\d+)?) ?s(?:ec(?:ond)?s?)?\b/g, (m) => ({ is: 'length', value: `over ${m[1] ?? m[2]}` })],
  [/\b(?:short|brief)\b(?! hair| story| sleeves?| skirt| dress)/g, () => ({ is: 'length', value: 'short' })],
  [/\blong (?=clips?|takes?|moments?|recordings?|videos?)/g, () => ({ is: 'length', value: 'long' })],
  // How it stands.
  [/\b(?:(?:filmed |shot )?in )?(?:upright(?! (?:piano|bass|chair))|vertical(?:ly)?|portrait (?:format|mode|orientation))\b/g, () => ({ is: 'shape', value: 'upright' })],
  [/\b(?:(?:filmed |shot )?in )?(?:horizontal(?:ly)?|landscape (?:format|mode|orientation))\b/g, () => ({ is: 'shape', value: 'sideways' })],
  [/\bsquare (?:format|(?=clips?\b|videos?\b|photos?\b|pictures?\b))/g, () => ({ is: 'shape', value: 'square' })],
  [/\b(?:an? |the )?(?:photo(?:graph)?s?|snapshots?|still (?:pictures?|images?|photos?))(?: of)?\b/g, () => ({ is: 'type', value: 'photo' })],
  // What must not be there, and what is only to be heard.
  [/\b(?:but |and |with )?(?:no|without(?: any)?|not any|except(?: for)?|excluding|not(?: (?:at|in|on|by|near|with|of|the|an?))+) (?:the |an? )?((?!(?:one|longer|more|less)\b)[a-z_]+(?: (?:or|nor) [a-z_]+)*)/g, (m) => m[1].split(/ (?:or|nor) /).map((value) => ({ is: 'words', value, not: true }))],
  [/\b(?:the )?(?:sounds?|noises?) of (?:the |a |an |some )?([^|,.;]+)|\b(?:(?:we|you|one|i) )?(?:can )?hear(?:s|ing)? (?:the |a |an |some )?([^|,.;]+)/g, (m) => ({ is: 'heard', value: m[1] ?? m[2] })],
];
// What the rules know, so that a typing mistake in one of these is seen too.
const RULE_WORDS = `nobody people person two three four five six seven eight nine ten first second third fourth fifth last final morning afternoon evening night tonight midday midnight twilight daylight monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december
 used unused already without talking speaking saying says said mention conversation speech voices telling story quiet quietly silent silence loud noisy calm peaceful serene gentle still wild hectic chaotic energetic lively crazy intense golden light dark bright sunny beautiful gorgeous stunning camera panning tilting zoom handheld shaky static tripod drone aerial close closeup wide medium shot
 short long longest shortest loudest quietest calmest wildest brightest darkest photo photograph seconds slow slowly fast alone couple group everybody everyone together moments something somebody someone nothing water footage film sound hear hearing deserted empty crowded`.trim().split(/\s+/);

const clean = (text) => String(text ?? '').replace(/[\u2018\u2019\u02bc]/g, "'").replace(/["\u201c\u201d]/g, ' ').toLowerCase().replace(/[!?()[\]{}:]/g, ' ').replace(/\s*[;,]\s*/g, ' , ').replace(/\s+/g, ' ').trim();

// ---------- a typing mistake ----------

// How many letters are wrong, missing, too many or changed about, up to most.
export function lettersOff(a, b, most = 2) {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let [before, last] = [null, Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const now = [i];
    for (let j = 1; j <= b.length; j++) {
      now[j] = Math.min(last[j] + 1, now[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (before && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) now[j] = Math.min(now[j], before[j - 2] + 1);
    }
    if (Math.min(...now) > most) return most + 1;
    [before, last] = [last, now];
  }
  return last[b.length];
}
// Whether English has the word: macOS keeps a list of them. Where that is missing every word is taken for one.
const ENGLISH = '/usr/share/dict/words';
function isEnglish(w) {
  let text;
  try { text = fs.readFileSync(ENGLISH, 'latin1'); } catch { return true; }
  const has = (x) => text.includes(`\n${x}\n`) || text.includes(`\n${x[0].toUpperCase()}${x.slice(1)}\n`);
  return [w, w.replace(/s$/, ''), w.replace(/es$/, ''), w.replace(/ies$/, 'y'), w.replace(/ed$/, ''), w.replace(/ed$/, 'e'), w.replace(/ing$/, ''), w.replace(/ing$/, 'e'), w.replace(/(.)\1(?:ing|ed)$/, '$1'), w.replace(/er$/, '')].some((x) => x.length > 1 && has(x));
}
const LISTED = new Set([...RULE_WORDS, ...MEANT_WORDS]);
const LISTED_STEMS = new Set([...LISTED].map(rootOf));
// The word that was meant, or null where it stands as it is.
function meant(w, here) {
  if (w.length < 4 || /\d/.test(w) || SMALL.has(w) || LISTED.has(w) || LISTED_STEMS.has(rootOf(w)) || here.has(rootOf(w)) || here.has(w) || isEnglish(w)) return null;
  const most = w.length >= 8 ? 2 : 1;
  let best = null;
  const look = (list, extra) => { for (const x of list) { if (x.length < 4) continue; const off = lettersOff(w, x, most); if (off > most) continue; const by = off + extra + (x[0] === w[0] ? 0 : 0.5); if (!best || by < best.by - 1e-9) best = { x, by, tie: false }; else if (Math.abs(by - best.by) < 1e-9 && rootOf(x) !== rootOf(best.x)) best.tie = true; } };
  look(here.words ?? [], 0);
  look(LISTED, 0.1);
  return best && !best.tie ? best.x : null;
}

// ---------- the sentence ----------

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The words of a name with whatever somebody types between them: Salt-House, salt house.
const asName = (s) => wordsIn(clean(s)).map(esc).join('[^\\p{L}\\p{N}|]+');
// known: what this film has names for: { people: [name], places: [name], spots: [{ name, as: [each name it goes by] }], days: [iso] in order, words: a Set of stems, with every
// word itself in words.words }. Gives { pieces, fixed: [[typed, meant]], aside: [what it is for] }.
export function readSentence(text, known = {}) {
  const pieces = [];
  const here = known.words ?? Object.assign(new Set(), { words: [] });
  const named = [...(known.people ?? []), ...(known.places ?? []), ...(known.spots ?? []).flatMap((x) => x.as)].flatMap((x) => wordsIn(x));
  const all = Object.assign(new Set([...here, ...named]), { words: [...(here.words ?? []), ...named] });
  const fixed = [];
  let rest = ` ${clean(text).split(' ').map((typed) => { const w = typed.replace(/'s?$/, (x) => (typed.length > 3 && !/^(?:it|he|she|that|what|who|there|let)'s$/.test(typed) ? '' : x)); const to = /^[a-z]+$/.test(w) ? meant(w, all) : null; if (to) fixed.push([w, to]); return to ?? w; }).join(' ')} `;
  const typed = [...new Set(wordsIn(rest.replace(PLEASE, ' ')))].filter((w) => !MUTE.has(w));
  const put = (p, said) => {
    const { rest: left = '', ...one } = p;
    if (one.not === false) delete one.not;
    if (!pieces.some((x) => x.is === one.is && x.value === one.value && !!x.not === !!one.not)) pieces.push({ ...one, said: said.replace(/[|,]/g, ' ').replace(/\s+/g, ' ').trim() });
    return left;
  };
  const take = (re, make) => { rest = rest.replace(re, (...m) => { const got = make(m); if (!got) return m[0]; const left = [].concat(got).map((p) => put(p, m[0])).join(' '); return ` | ${left} `; }); };

  // Names of the film first: of a place, and of a person, by the whole name or by a word no other thing has. A name that is a
  // word of its own (May, Will) counts where it is written as a name.
  const byName = (name, is) => {
    const own = clean(name);
    const ws = wordsIn(own);
    const odd = ws.filter((w) => w.length > 2 && !SMALL.has(w) && !LISTED.has(w) && !LISTED_STEMS.has(rootOf(w)));
    const plain = !odd.length && !new RegExp(`(?<![\\p{L}])${esc(name)}(?![\\p{L}])`, 'u').test(String(text));
    if (!own || plain) return;
    const way = [esc(own), ...(is === 'person' ? odd.slice(0, 1) : odd)].join('|');
    const before = is === 'person' ? '(without |no |not )?' : '(not (?:at|in) )?';
    take(new RegExp(`${before}(?<![\\p{L}])(?:at |in |near |by |with )?(?:the )?(?:${way})(?:'s)?(?![\\p{L}])`, 'gu'), (m) => ({ is, value: name, not: !!m[1] }));
  };
  // A place somebody named (places-named.mjs) by one of its whole names, the longest first, and never by a word of one: a house by the sea is no Salt House.
  for (const [own, name] of (known.spots ?? []).flatMap((x) => x.as.map((as) => [asName(as), x.name])).filter(([own]) => own).sort((a, b) => b[0].length - a[0].length)) take(new RegExp(`(not (?:at|in) )?(?<![\\p{L}\\p{N}])(?:(?:at|in|of|near|by|inside|outside) )?(?:the )?${own}(?:'s)?(?![\\p{L}\\p{N}])`, 'gu'), (m) => ({ is: 'place', value: name, not: !!m[1] }));
  for (const p of known.places ?? []) byName(p, 'place');
  for (const p of known.people ?? []) byName(p, 'person');
  const aside = [];
  rest = asOne(rest.replace(FOR, (m) => { aside.push(m.replace(/[|,]/g, ' ').replace(/\s+/g, ' ').trim()); return ' | '; }));
  for (const [re, make] of RULES) take(re, make);

  // What is left is words: of what is said, of what is heard, and of everything one sees, hears or reads of it.
  const out = [];
  for (const p of pieces) {
    if (p.is !== 'said' && p.is !== 'heard') { if (p.is === 'words') { const [w] = contentOf(p.value); if (w) out.push({ ...p, value: w }); } else out.push(p); continue; }
    const words = contentOf(p.value);
    if (words.length) out.push(...(p.is === 'said' ? [{ is: 'speech', value: true, said: p.said }, { ...p, value: words.join(' ') }] : words.map((w) => ({ ...p, value: w }))));
    else if (p.is === 'said') { const line = p.value.replace(/\s+/g, ' ').trim(); out.push({ is: 'speech', value: true, said: p.said }, ...(line && !ANYTHING.test(line) ? [{ ...p, value: line }] : [])); }
  }
  for (const w of contentOf(rest)) out.push({ is: 'words', value: w, said: w.replace(/_/g, ' ') });
  return { pieces: settled(out), fixed, aside, typed };
}
// The same sentence with one of its pieces left out, as somebody would have typed it: "an old man at the harbour" without
// "harbour" is "an old man". Null where what is left would be read as anything else than its other pieces.
const LEADS = 'by|at|in|on|near|with|and|but|or|the|a|an|of|to|from|some|any';
export function sentenceWithout(text, said, known = {}) {
  const words = String(said).split(/[^\p{L}\p{N}']+/u).filter(Boolean).map(esc).join("[^\\p{L}\\p{N}']+");
  if (!words) return null;
  const left = String(text).replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:${LEADS})[\\s,]+)*${words}(?![\\p{L}\\p{N}])`, 'iu'), ' ')
    .replace(/\s+/g, ' ').replace(/(?: ?[,;])+/g, (x) => x.trim()[0]).replace(/^(?:[\s,;]|(?:and|but|or)\b)+|[\s,;]+$/gi, '').replace(/[,;] ?(and|but|or)$/i, '');
  const keys = (list) => list.map((p) => `${p.is} ${p.value} ${!!p.not}`).sort().join('\n');
  const before = readSentence(text, known).pieces;
  const after = before.filter((p) => String(p.said || p.value).replace(/_/g, ' ').replace(/\//g, ' or ') !== said);
  return left && after.length && after.length < before.length && keys(readSentence(left, known).pieces) === keys(after) ? left : null;
}
// The words of a stretch that say something: a name of two words as one, "dog or cat" as either, each once.
export function contentOf(text) {
  const list = [];
  for (const part of text.replace(/ or (?:an? |the |some )?/g, '/').split(/[|,.;]/)) {
    const ws = part.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/'s$/, '')).filter(Boolean);
    for (let i = 0; i < ws.length; i++) {
      const pair = `${ws[i]} ${ws[i + 1] ?? ''}`;
      const long = [pair, `${ws[i]} ${rootOf(ws[i + 1] ?? '')}`, pair.replace(/s$/, '')].find((x) => LONG_NAMES.has(x));
      if (long) { list.push(long.replace(' ', '_')); i++; continue; }
      const either = ws[i].split('/').filter((w) => w.length > 1 && !SMALL.has(w) && !/^\d+$/.test(w));
      if (either.length) list.push(either.join('/'));
    }
  }
  return [...new Map(list.map((w) => [w.split('/').map(rootOf).join('/'), w])).values()];
}
// Said twice counts once, and what a wider piece says is not asked again: nobody in the picture and nobody speaking stay two.
function settled(list) {
  const out = [];
  for (const p of list) {
    const same = out.find((x) => x.is === p.is && !!x.not === !!p.not && (['words', 'heard', 'person', 'length'].includes(p.is) ? String(x.value) === String(p.value) : p.is !== 'place'));
    if (!same) { out.push(p); continue; }
    // Two of one kind, as "early in the morning at dawn": the later and narrower one stays out.
    if (p.is === 'people' && same.value === 'some') Object.assign(same, p);
  }
  return out;
}

// ---------- pieces handed over ----------

const VALUES = {
  people: Object.keys(PEOPLE), time: Object.keys(HOURS), sound: ['quiet', 'loud'], feel: ['calm', 'wild'], light: ['golden', 'bright', 'dark'], camera: Object.keys(CAMERA), framing: Object.keys(CLOSE), type: ['photo', 'video'], shape: Object.keys(SHAPE), most: Object.keys(MOST), looks: ['good', 'bad'],
};
// Of these a question can also say that it must not be so.
const TURNS = new Set(['person', 'place', 'light', 'camera']);
// The pieces as an agent or a page sends them, { people: 'two', used: false, words: ['water'] }, as readSentence gives them.
export function piecesGiven(given, field = 'pieces') {
  if (given === undefined || given === null) return [];
  if (typeof given !== 'object' || Array.isArray(given)) throw new Refusal({ field, fix: `${field} is an object of what you look for: ${Object.keys(PIECES).join(', ')}.` });
  const out = [];
  for (const [is, v] of Object.entries(given)) {
    if (v === null || v === undefined || v === '') continue;
    const at = `${field}.${is}`;
    if (!Object.hasOwn(PIECES, is)) throw new Refusal({ field: at, fix: `${is} is not a piece of a question. It has ${Object.keys(PIECES).join(', ')}.` });
    const bad = () => { throw new Refusal({ field: at, fix: `${is} is ${PIECES[is]}.` }); };
    const add = (value, more = {}) => out.push({ is, value, said: `${is}: ${value}`, ...more });
    if (is === 'used' || is === 'speech') { if (typeof v !== 'boolean' && v !== 'true' && v !== 'false') bad(); add(v === true || v === 'true'); continue; }
    // "not shaky", "not Mia": it must not be so.
    const turned = (x) => { const m = /^not (.+)$/i.exec(x); return m ? [m[1], { not: true }] : [x, {}]; };
    if (VALUES[is]) { const [x, more] = turned(String(v).trim().toLowerCase()); if (!VALUES[is].includes(x) || (more.not && !TURNS.has(is))) bad(); add(x, more); continue; }
    if (is === 'day') { const x = String(v).trim().toLowerCase(); const m = /^(-?\d{1,3})(?: (morning|afternoon|evening|night))?$/.exec(x); if (m && Number(m[1])) { add(Number(m[1]), m[2] ? { of: m[2] } : {}); if (m[2] && given.time === undefined) out.push({ is: 'time', value: m[2], said: `day: ${x}` }); } else if (/^(?:\d{4}-)?\d\d-\d\d$/.test(x) || WEEK.includes(x) || MONTHS.includes(x)) add(x); else bad(); continue; }
    if (is === 'length') { const x = String(v).trim().toLowerCase(); if (!/^(?:short|long|(?:under|over) \d+(?:\.\d+)?)$/.test(x)) bad(); add(x); continue; }
    const list = (Array.isArray(v) ? v : [v]).map((x) => String(x ?? '').trim()).filter(Boolean);
    if (!list.length || list.length > 12 || list.some((x) => x.length > 100)) bad();
    if (is === 'said') { out.push({ is: 'speech', value: true, said: 'said' }); add(list.join(' ').toLowerCase()); continue; }
    for (const x of list) {
      if (is === 'words' || is === 'heard') for (const w of contentOf(` ${asOne(clean(x))} `)) add(w, { said: x });
      else if (is === 'without') for (const w of contentOf(` ${asOne(clean(x))} `)) out.push({ is: 'words', value: w, not: true, said: `without: ${x}` });
      else add(...(TURNS.has(is) ? turned(x) : [x]));
    }
  }
  return out;
}
// And the other way round: how a sentence was read, as pieces that can be changed and handed back. A word that names a thing as well is told so that it means the same
// when it comes back: "falls" for what somebody does and "the falls" for the place.
const again = (w, all, as) => (as?.[w]?.[0] === '*' ? doesIt(w) : as?.[w] && doesIt(w) === w && all.length === 1 ? `the ${w}` : w);
export function piecesTold(pieces) {
  const out = {};
  for (const p of pieces) {
    const is = p.not && p.is === 'words' ? 'without' : p.is;
    const v = typeof p.value !== 'string' ? p.value : p.not && is !== 'without' ? `not ${p.value}` : ['words', 'heard'].includes(p.is) ? p.value.split('/').map((w, i, all) => again(w, all, p.as)).join('/').replace(/_/g, ' ') : p.value;
    if (['words', 'heard', 'person', 'without'].includes(is)) (out[is] ??= []).push(v);
    else if (!(is === 'speech' && v === true && pieces.some((x) => x.is === 'said'))) out[is] = p.of ? `${v} ${p.of}` : v;
  }
  return out;
}
