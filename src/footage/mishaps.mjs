// What somebody wants a clip to be and nothing measures: funny, or a blooper. It is found by what was written of a clip by who saw it
// (happenings/search.mjs, asked.mjs): that something goes wrong for somebody, or that somebody fools about. No number says how funny
// anything is, here or in any answer: each clip is given with the very words it was found by, for whoever asks to look and judge.
//
// Ordinary English, looked up on this Mac, as in meanings.mjs. What falls, breaks or drops by itself is no mishap: night and rain, a wave
// on a rock, a path down to the sea; and the falls are a place, a road trip is no stumble, and slip-on shoes do not slip. Who asks for
// somebody who falls is not given a waterfall, nor who asks for the falls somebody who fell (doneIn, askedAs).

// The two are kept under a name that no text has, beside its words.
export const GOES_WRONG = '*goes wrong'; export const FOOLS = '*fools about';
const LAUGHS = ['laughter', 'laugh', 'giggle', 'giggling', 'chuckle', 'chuckle_chortle', 'belly_laugh', 'baby_laughter', 'snicker'];
const list = (s) => s.trim().split(/\s+/);
// said: what each is asked for by. marks and names: what it is found under, with how near that is to what was asked. read: how the answer says it was read.
// none: what is written of no clip where nothing is found.
export const MISHAPS = Object.freeze({
  funny: {
    said: list('funny funnier funniest hilarious comedy comedic comic comical amusing humorous humour humor silly silliest goofy'), marks: [[FOOLS, 0.95], [GOES_WRONG, 0.9]], names: LAUGHS.map((x) => [x, 0.8]),
    read: 'nothing measures this, so it is looked for by what was seen: somebody fools about, falls, slips, spills or breaks something, or laughs. A laugh that was only heard says nothing of the picture: look at each',
    none: 'somebody fools about, falls, slips, spills or breaks something, or laughs, and no laugh is heard',
  },
  blooper: {
    said: list('blooper outtake mishap accident mistake blunder fail fails wrong slapstick gag clumsy disaster'), marks: [[GOES_WRONG, 1]], names: [],
    read: 'nothing measures this, so it is looked for by what was seen: somebody falls, slips, drops, spills, knocks over or breaks something, gets stuck or gets it wrong. Look at each',
    none: 'somebody falls, slips, drops, spills or breaks something, gets stuck or gets it wrong',
  },
});

// ---------- what was written of a clip ----------

const ITSELF = new Set(list(`rain snow hail sleet night darkness dusk evening day dawn light lights sunlight sun moonlight moon shadow shadows water waterfall waterfalls falls cascade river stream creek wave waves surf tide sea mist fog spray cloud clouds
 leaf leaves petals blossom sand road path trail track cliff cliffs rock rocks mountain mountains hill hills ridge slope valley terrain land ground glacier coast shore shoreline hair temperature fire candle campfire flames silence`));
const NOT = new Set(list('not never without nobody nothing none no neither nor'));
// Between who does it and what is done.
const BETWEEN = /^(?:is|are|was|were|be|been|being|has|have|had|then|also|just|nearly|almost|suddenly|finally|again|soon|that|which|gets?|got|(?!family$|belly$|jelly$|fly$)\w+ly)$/;
const WHO = new Set(list(`he she they it who i we you one both each all everyone everybody somebody someone something and then but or while as to can could may might will would about man men woman women guy guys boy boys girl girls kid kids child children toddler baby
 friend friends person people group couple brother sister mother father mum dad cyclist hiker rider surfer skier climber dog cat bird gull sheep goat horse cow monkey`));
// A road trip and a fist bump are things, and so are the falls, those trips and big drops.
const NAMES_IT = Object.fromEntries(Object.entries({ trip: 'road boat day bus train school camping fishing hiking diving ski bike family shopping business field round return weekend', break: 'coffee lunch tea spring school wind', bump: 'fist speed knee', drop: 'paint rain tear water dew' }).map(([w, before]) => [w, new Set(list(before))]));
const NOUN_BEFORE = new Set(list(`a an the this these those his her their its our my your some any more several many no of at by near with from for big small little high tall steep long short wide deep white lower upper
 great roaring powerful beautiful famous huge sheer sudden quick`));
// A fall is what somebody does all the same: "after a nasty fall", "she takes a tumble".
const ONE_OF = new Set(list('fall tumble spill stumble slip crash')); const ONE = /\b(?:a|another|his|her|their) (?:\w+ ){0,2}$/; const HAS_ONE = /\b(?:has|have|had|having|takes?|took|taken|taking|after|from) (?:a|another|his|her|their) (?:\w+ ){0,2}$/;
const WHERE = /^ (?:over|off|down|in|into|on|onto|out|from|through|apart|against|under|backwards?|forwards?|sideways|flat|up|to the (?:ground|floor))\b/;
const ENDS = /^\s*(?:$|[.,;:!?)]|and\b|while\b|as\b|when\b|because\b)/;
// Night falls by itself; a wave that knocks somebody over does something to them.
const TO_THEM = /^\w* (?:him|them|me|us|p\d{1,3}|her(?= (?:over|down|off|back|in|into|to|onto|under|away|and)\b|\s*$|[.,]))\b/;
const ITS = '(?:a|an|the|his|her|their|its|it|one|both|some\\w*|every\\w*|p\\d{1,3})';
// Each by its forms, "she falls", "they fall" and the rest, with what has to come after it and what may not. The first five are things as often as deeds.
const DONE = [
  ['falls', 'fall', 'fell falling fallen', null, /^ (?:in love|asleep|silent|quiet|behind|short|into (?:place|step|line)|colou?rs?|foliage|trees?|logs?|trunks?|branch(?:es)?|leaves|rocks?|stars?)\b/], ['trips', 'trip', 'tripped tripping', null, /^ (?:to|in|from|through|around|along|by)\b/], ['slips', 'slip', 'slipped slipping', null, /^ (?:(?:on|off|into) (?:\w+ ){0,2}(?:jacket|coat|shoes?|boots?|gloves?|hat|shirt|dress|socks?|sweater|sandals?)|through|past|away|between)\b/],
  ['drops', 'drop', 'dropped dropping', new RegExp(`^ (?:${ITS}|in|into|on|onto|out|from)\\b`), /^ (?:off|by|in (?:at|on)) /], ['breaks', 'break', 'broke breaking', new RegExp(`^ (?:${ITS}|down|apart|off|in|under)\\b|${ENDS.source}`), /^ (?:into|bread|the (?:silence|ice|record|surface))/],
  ['bumps', 'bump', 'bumped bumping', null, /^ (?:fists|elbows)/], ['knocks', 'knock', 'knocked knocking', null, /^ (?:on|at) /], ['spills', 'spill', 'spilled spilt spilling', null, null], ['crashes', 'crash', 'crashed crashing', null, null],
  ['misses', 'miss', 'missed', new RegExp(`^ (?:${ITS}|by)\\b|${ENDS.source}`), null], ['stumbles', 'stumble', 'stumbled stumbling', null, null], ['tumbles', 'tumble', 'tumbled tumbling', null, null], ['topples', 'topple', 'toppled toppling', null, null], ['sinks', 'sink', 'sank sinking', null, /^ (?:his|her|their|into (?:the|a) (?:sofa|couch|chair|sand|pillows?|cushions?))\b/],
  ['burns', 'burn', 'burnt burned burning', new RegExp(`^ ${ITS}\\b`), /^ (?:\w+ )?(?:incense|candles?|wood|logs?)/],
].reduce((m, [does, bare, done, after, never], i) => { const x = { after, never, bare, thing: i < 5 }; m.set(does, { ...x, kind: 'does' }); m.set(bare, { ...x, kind: 'bare' }); for (const w of list(done)) m.set(w, { ...x, kind: 'done' }); return m; }, new Map());
// What needs nobody before it to be meant.
const PLAINLY = [
  [GOES_WRONG, /\b(?:(?:go(?:es|ing)?|went|gone) (?:\w+ )?wrong|wrong|by (?:mistake|accident)|accident(?:ally)?|mishaps?|mistakes?|bloopers?|outtakes?|o+ps|whoops|clums(?:y|ily)|awkward(?:ly)?|fail(?:s|ed|ing|ure)?|struggl(?:es?|ed|ing)|forg(?:ets?|ot|otten)|collid(?:es?|ed|ing)|capsiz(?:es?|ed|ing)|overturn(?:s|ed|ing)?|wip(?:es?|ed|ing) out|wipeouts?|face[- ]?plants?|belly[- ]?flops?|makes? a mess|mess(?:es|ed|ing)? (?:it |\w+ )?up|ruin(?:s|ed|ing)?)\b/gi],
  [GOES_WRONG, /\b(?:stuck|tangled|lands? (?:flat )?on (?:his|her|their|its) (?:back|bottom|backside|butt|face|behind|nose)|landed (?:flat )?on (?:his|her|their|its) (?:back|bottom|backside|butt|face|behind|nose)|(?:tip|flip|keel|topple)(?:s|ped|ed|ping|ing)? over|inside out|(?:blows?|blew|blown|blowing) (?:his|her|their|its|the|an?|it|p\d{1,3}) (?:\w+ ){0,3}(?:away|off|over|out of)|(?<!(?:wind|breeze) )(?:blows?|blew|blown|blowing) (?:away|off|over)|(?:gets?|got|getting|is|are) (?:hit|lost|soaked|drenched|splashed|stung|bitten|chased|startled|scared|frightened)|startl(?:es?|ed|ing)|scar(?:es?|ed|ing)(?! landscape)|jump(?:s|ed)? back(?! (?:in|into|on|onto)\b)|flinch(?:es|ed)?|steal(?:s|ing)?|stole|snatch(?:es|ed)?)\b/gi],
  [GOES_WRONG, /\b(?:los(?:es?|ing)|lost) (?:his|her|their|its|a|the|balance|control|grip)\b(?: (?:balance|hat|shoe|boot|grip|paddle|oar|way|sandal|glove|ball|phone))?|\bhit(?:s|ting)? (?:his|her|their|its|the) (?:head|knee|toe|foot|shin|elbow|face|nose|ground|grass|wall|tree|post|ceiling|floor|water)\b|\b(?:can ?not|can't|couldn't|could not|won't|will not|unable to|doesn't|does not) (?:get|open|start|stand|lift|reach|work|fit|stop|light|find|hold|move|climb)\b/gi],
  [FOOLS, /\b(?:funny|funnily|hilarious(?:ly)?|silly|goof(?:y|s|ing|ily)?|fool(?:s|ing|ed)? (?:about|around)|mess(?:es|ing)? (?:about|around)|clown(?:s|ing)?|jok(?:es?|ed|ing|ingly)|pranks?|teas(?:es?|ed|ing)|photobomb\w*|(?:pull|mak)(?:e|es|s|ing)? (?:\w+ ){0,2}faces?(?! mask)|made (?:\w+ ){0,2}faces?(?! mask)|grimac(?:es?|ed|ing)|st(?:ick(?:s|ing)?|uck) (?:out )?(?:his|her|their) tongues?|mimic(?:s|king|ked)?|imitat(?:es?|ed|ing)|pretend(?:s|ed|ing)?|dress(?:es|ed)? up as|splash(?:es|ed|ing)? (?:each other|him|her|them|p\d{1,3}|water at))\b/gi],
];
const wordsAt = (low) => [...low.matchAll(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu)].map((m) => ({ w: m[0], at: m.index }));
// Who or what does it: the last word before it that is not between the two.
function before(words, i) {
  for (let k = i - 1; k >= Math.max(0, i - 4); k -= 1) { const { w } = words[k]; if (NOT.has(w) || /n't$/.test(w)) return { not: true }; if (!BETWEEN.test(w)) return { w }; } return { w: null };
}
// How each word for what is done stands in a text: [{ at, to, said, bare, is }]. is: deed (somebody or something does it), maybe (it does, in a way that need not go wrong:
// "breaks on the floor", "misses her"), thing (the falls, a day trip, slip-on shoes, a drop of sauce, or what comes about by itself, as night falls), noun (nobody is said to do it: "a
// break"), or not ("nobody falls").
export function doneIn(text) {
  const t = String(text ?? ''); if (!t) return []; const low = t.toLowerCase(); const words = wordsAt(low);
  return words.flatMap(({ w, at }, i) => {
    const x = DONE.get(w); if (!x) return []; const to = at + w.length; const left = low.slice(to); const by = before(words, i); const itself = ITSELF.has(by.w) && !TO_THEM.test(left); const inName = /^\p{Lu}/u.test(t.slice(at)) && at > 0 && !/[.!?:;|"]\s*$/.test(t.slice(0, at));
    const named = NAMES_IT[x.bare]?.has(by.w) ?? false; const one = { at, to, said: w, bare: x.bare };
    // The surfers fall, and so do plates that fall off a shelf.
    const does = WHO.has(by.w) || WHO.has(by.w?.replace(/s$/, '')) || /^p\d{1,3}$/.test(by.w ?? '') || (x.kind === 'bare' && !named && /[^s]s$/.test(by.w ?? '') && !NOUN_BEFORE.has(by.w) && WHERE.test(left));
    if (by.not) return [{ ...one, is: 'not' }];
    // A part of a word with a hyphen in it is no word of its own.
    if (low[at - 1] === '-' || low[to] === '-' || inName || itself || /^ of\b/.test(left) || x.never?.test(left) || (/ing$/.test(w) && ITSELF.has(words[i + 1]?.w))) return [{ ...one, is: 'thing' }];
    // "They fall", "about to fall" and "Fall on the stairs", and not "in the fall"; "she falls", "falls off it" and "the kite falls", and not "the steep falls".
    if (x.kind === 'bare' && !does) { const is = by.w === null && ONE_OF.has(x.bare) && WHERE.test(left) ? 'deed' : by.w === null && ONE_OF.has(x.bare) && ENDS.test(left) ? 'maybe' : named ? 'thing' : !ONE_OF.has(x.bare) ? 'noun' : HAS_ONE.test(low.slice(0, at)) ? 'deed' : ONE.test(low.slice(0, at)) ? 'maybe' : 'noun'; return [{ ...one, is }]; }
    if (x.kind === 'does' && !does && (named || NOUN_BEFORE.has(by.w))) return [{ ...one, is: 'thing' }];
    const plainly = !(x.kind === 'does' && !does && x.thing && !(by.w === null || x.after || WHERE.test(left) || ENDS.test(left))) && !(x.after && !x.after.test(left) && !TO_THEM.test(left));
    return [{ ...one, is: plainly ? 'deed' : 'maybe' }];
  });
}
// Each is found under a name of its own, by which of the two it is: "*fall" for what is done and "=fall" for the rest. doneNames: [{ name, at, said }] of a text.
// askedAs: which of the two a question means, by the word as it stands there; a word that says neither, such as "a crash", is not in it and is looked for as both.
const DOES = /^(?:deed|maybe)$/;
export const doneNames = (text) => doneIn(text).filter((x) => x.is !== 'not').map((x) => ({ name: `${DOES.test(x.is) ? '*' : '='}${x.bare}`, at: x.at, said: x.said }));
export const askedAs = (question) => doneIn(question).reduce((m, x) => { if (!(x.said in m) && (x.is === 'deed' || x.is === 'thing' || (x.is === 'maybe' && DONE.get(x.said).kind !== 'bare'))) m[x.said] = `${x.is === 'thing' ? '=' : '*'}${x.bare}`; return m; }, Object.create(null));
// "falls" for any form of it, as somebody does it; and the words for what is done, in their plain form.
export const doesIt = (word) => [...DONE].find(([, x]) => x.kind === 'does' && x.bare === DONE.get(word)?.bare)?.[0] ?? word;
export const DONE_WORDS = [...DONE].filter(([, x]) => x.kind === 'bare').map(([w]) => w);
// Of those the ones that say the same of somebody.
const LIKE = [['*fall', '*tumble', '*topple'], ['*trip', '*stumble']];
export const likeIt = (name) => LIKE.find((x) => x.includes(name))?.filter((x) => x !== name) ?? [];

// The words of a text that say either: [{ at, to, mark, said }], in the order they stand.
export function mishapsIn(text) {
  const t = String(text ?? ''); if (!t) return []; const low = t.toLowerCase(); const words = wordsAt(low); const out = doneIn(t).filter((x) => x.is === 'deed').map(({ at, to, said }) => ({ at, to, mark: GOES_WRONG, said }));
  for (const [mark, re] of PLAINLY) for (const m of low.matchAll(re)) { const by = before(words, words.findIndex((x) => x.at >= m.index)); if (!by.not && !ITSELF.has(by.w)) out.push({ at: m.index, to: m.index + m[0].length, mark, said: m[0] }); }
  return out.sort((a, b) => a.at - b.at || b.to - a.to).filter((x, i, all) => !all.some((y, k) => k < i && y.mark === x.mark && x.at < y.to));
}
