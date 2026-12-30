// What somebody wants a clip to be and nothing measures: funny, or a blooper. It is found by what was written of a clip by who saw it
// (happenings/search.mjs, asked.mjs): that something goes wrong for somebody, or that somebody fools about. No number says how funny
// anything is, here or in any answer: each clip is given with the very words it was found by, for whoever asks to look and judge.
//
// Ordinary English, looked up on this Mac, as in meanings.mjs. What falls, breaks or drops by itself is no mishap: night and rain, a wave
// on a rock, a path down to the sea; and the falls are a place, a road trip is no stumble.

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
const BETWEEN = /^(?:is|are|was|were|be|been|being|has|have|had|then|also|just|nearly|almost|suddenly|finally|again|soon|that|which|gets?|got|\w+ly)$/;
const WHO = new Set(list(`he she they it who i we you one both each all everyone everybody somebody someone something and then but or while as to can could may might will would about man men woman women guy guys boy boys girl girls kid kids child children toddler baby
 friend friends person people group couple brother sister mother father mum dad cyclist hiker rider surfer skier climber dog cat bird gull sheep goat horse cow monkey`));
const NOUN_BEFORE = new Set(list(`a an the this these those his her their its our my your some any more several many no of at by near with from for big small little high tall steep long short wide deep white lower upper great roaring powerful beautiful famous huge sheer sudden quick
 road boat day bus train school camping fishing business field round return coffee lunch tea spring wind paint fist speed knee`));
const WHERE = /^ (?:over|off|down|in|into|on|onto|out|from|through|apart|against|under|backwards?|forwards?|sideways|flat|up|to the (?:ground|floor))\b/;
const ENDS = /^\s*(?:$|[.,;:!?)]|and\b|while\b|as\b|when\b|because\b)/;
// Night falls by itself; a wave that knocks somebody over does something to them.
const TO_THEM = /^\w* (?:him|them|me|us|p\d{1,3}|her(?= (?:over|down|off|back|in|into|to|onto|under|away|and)\b|\s*$|[.,]))\b/;
const ITS = '(?:a|an|the|his|her|their|its|it|one|both|some\\w*|every\\w*|p\\d{1,3})';
// Each by its forms, "she falls", "they fall" and the rest, with what has to come after it and what may not. The first five are things as often as deeds.
const DONE = [
  ['falls', 'fall', 'fell falling fallen', null, /^ (?:in love|asleep|colou?rs?|foliage|trees?|logs?|trunks?|branch(?:es)?|leaves|rocks?)\b/], ['trips', 'trip', 'tripped tripping', null, /^ (?:to|in|from|through|around|along|by)\b/], ['slips', 'slip', 'slipped slipping', null, /^ (?:on|off|into) (?:\w+ ){0,2}(?:jacket|coat|shoes?|boots?|gloves?|hat|shirt|dress|socks?|sweater|sandals?)\b/],
  ['drops', 'drop', 'dropped dropping', new RegExp(`^ (?:${ITS}|in|into|on|onto|out|from)\\b`), /^ (?:off|by|in (?:at|on)) /], ['breaks', 'break', 'broke breaking', new RegExp(`^ (?:${ITS}|down|apart|off|in|under)\\b|${ENDS.source}`), /^ (?:into|bread|the (?:silence|ice|record|surface))/],
  ['bumps', 'bump', 'bumped bumping', null, /^ (?:fists|elbows)/], ['knocks', 'knock', 'knocked knocking', null, /^ (?:on|at) /], ['spills', 'spill', 'spilled spilt spilling', null, null], ['crashes', 'crash', 'crashed crashing', null, null],
  ['misses', 'miss', 'missed', new RegExp(`^ (?:${ITS}|by)\\b|${ENDS.source}`), null], ['stumbles', 'stumble', 'stumbled stumbling', null, null], ['tumbles', 'tumble', 'tumbled tumbling', null, null], ['topples', 'topple', 'toppled toppling', null, null], ['sinks', 'sink', 'sank sinking', null, /^ (?:his|her|their|into (?:the|a) (?:sofa|couch|chair|sand|pillows?|cushions?))\b/],
  ['burns', 'burn', 'burnt burned burning', new RegExp(`^ ${ITS}\\b`), /^ (?:\w+ )?(?:incense|candles?|wood|logs?)/],
].reduce((m, [does, bare, done, after, never], i) => { const x = { after, never, thing: i < 5 }; m.set(does, { ...x, kind: 'does' }); m.set(bare, { ...x, kind: 'bare' }); for (const w of list(done)) m.set(w, { ...x, kind: 'done' }); return m; }, new Map());
// What needs nobody before it to be meant.
const PLAINLY = [
  [GOES_WRONG, /\b(?:(?:go(?:es|ing)?|went|gone) (?:\w+ )?wrong|wrong|by (?:mistake|accident)|accident(?:ally)?|mishaps?|mistakes?|bloopers?|outtakes?|o+ps|whoops|clums(?:y|ily)|awkward(?:ly)?|fail(?:s|ed|ing|ure)?|struggl(?:es?|ed|ing)|forg(?:ets?|ot|otten)|collid(?:es?|ed|ing)|capsiz(?:es?|ed|ing)|overturn(?:s|ed|ing)?|wip(?:es?|ed|ing) out|wipeouts?|face[- ]?plants?|belly[- ]?flops?|makes? a mess|mess(?:es|ed|ing)? (?:it |\w+ )?up|ruin(?:s|ed|ing)?)\b/gi],
  [GOES_WRONG, /\b(?:stuck|tangled|lands? (?:flat )?on (?:his|her|their|its) (?:back|bottom|backside|butt|face|behind|nose)|landed (?:flat )?on (?:his|her|their|its) (?:back|bottom|backside|butt|face|behind|nose)|(?:tip|flip|keel|topple)(?:s|ped|ed|ping|ing)? over|inside out|(?:blows?|blew|blown|blowing) (?:his|her|their|its|the|an?|it|p\d{1,3}) (?:\w+ ){0,3}(?:away|off|over|out of)|(?<!(?:wind|breeze) )(?:blows?|blew|blown|blowing) (?:away|off|over)|(?:gets?|got|getting|is|are) (?:hit|lost|soaked|drenched|splashed|stung|bitten|chased|startled|scared|frightened)|startl(?:es?|ed|ing)|scar(?:es?|ed|ing)(?! landscape)|jump(?:s|ed)? back(?! (?:in|into|on|onto)\b)|flinch(?:es|ed)?|steal(?:s|ing)?|stole|snatch(?:es|ed)?)\b/gi],
  [GOES_WRONG, /\b(?:los(?:es?|ing)|lost) (?:his|her|their|its|a|the|balance|control|grip)\b(?: (?:balance|hat|shoe|boot|grip|paddle|oar|way|sandal|glove|ball|phone))?|\bhit(?:s|ting)? (?:his|her|their|its|the) (?:head|knee|toe|foot|shin|elbow|face|nose|ground|grass|wall|tree|post|ceiling|floor|water)\b|\b(?:can ?not|can't|couldn't|could not|won't|will not|unable to|doesn't|does not) (?:get|open|start|stand|lift|reach|work|fit|stop|light|find|hold|move|climb)\b/gi],
  [FOOLS, /\b(?:funny|funnily|hilarious(?:ly)?|silly|goof(?:y|s|ing|ily)?|fool(?:s|ing|ed)? (?:about|around)|mess(?:es|ing)? (?:about|around)|clown(?:s|ing)?|jok(?:es?|ed|ing|ingly)|pranks?|teas(?:es?|ed|ing)|photobomb\w*|(?:pull|mak)(?:e|es|s|ing)? (?:\w+ ){0,2}faces?(?! mask)|made (?:\w+ ){0,2}faces?(?! mask)|grimac(?:es?|ed|ing)|st(?:ick(?:s|ing)?|uck) (?:out )?(?:his|her|their) tongues?|mimic(?:s|king|ked)?|imitat(?:es?|ed|ing)|pretend(?:s|ed|ing)?|dress(?:es|ed)? up as|splash(?:es|ed|ing)? (?:each other|him|her|them|p\d{1,3}|water at))\b/gi],
];
// The words of a text that say either: [{ at, to, mark, said }], in the order they stand.
export function mishapsIn(text) {
  const t = String(text ?? ''); if (!t) return []; const low = t.toLowerCase(); const out = []; const words = [...low.matchAll(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu)].map((m) => ({ w: m[0], at: m.index }));
  // Who or what does it: the last word before it that is not between the two.
  const before = (i) => { for (let k = i - 1; k >= Math.max(0, i - 4); k -= 1) { const { w } = words[k]; if (NOT.has(w) || /n't$/.test(w)) return { not: true }; if (!BETWEEN.test(w)) return { w, two: words[k - 1]?.w ?? null }; } return { w: null }; };
  words.forEach(({ w, at }, i) => {
    const x = DONE.get(w); if (!x) return; const left = low.slice(at + w.length); const by = before(i); const inName = /^\p{Lu}/u.test(t.slice(at)) && at > 0 && !/[.!?:;|"]\s*$/.test(t.slice(0, at));
    if (by.not || inName || (ITSELF.has(by.w) && !TO_THEM.test(left)) || /^ of\b/.test(left) || (/ing$/.test(w) && ITSELF.has(words[i + 1]?.w)) || x.never?.test(left) || (x.after && !x.after.test(left) && !TO_THEM.test(left))) return;
    const does = WHO.has(by.w) || /^p\d{1,3}$/.test(by.w ?? '');
    // "They fall" and "about to fall", and not "in the fall"; "she falls", "falls off it" and "the kite falls", and not "the steep falls".
    if (x.kind === 'bare' ? !does : x.kind === 'does' && !does && (NOUN_BEFORE.has(by.w) || (x.thing && !(by.w === null || x.after || WHERE.test(left) || ENDS.test(left))))) return;
    out.push({ at, to: at + w.length, mark: GOES_WRONG, said: w });
  });
  for (const [mark, re] of PLAINLY) for (const m of low.matchAll(re)) { const by = before(words.findIndex((x) => x.at >= m.index)); if (!by.not && !ITSELF.has(by.w)) out.push({ at: m.index, to: m.index + m[0].length, mark, said: m[0] }); }
  return out.sort((a, b) => a.at - b.at || b.to - a.to).filter((x, i, all) => !all.some((y, k) => k < i && y.mark === x.mark && x.at < y.to));
}
