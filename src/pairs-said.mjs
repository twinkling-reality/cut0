// What is said aloud that something can come of: a rule of a count, a warning, a vow, a boast, a bet, a claim, a plan, a question. English
// as it is spoken, told by whole words in their order and by where a clause begins and ends, never by a piece of a word: "on two" is a
// rule in "jump on two" and none in "on two occasions". What none of these forms fits is not guessed at.
import { rootOf } from './footage/meanings.mjs';

const list = (s) => s.trim().split(/\s+/);
const SHORT = [[/^can't$/, 'can not'], [/^cannot$/, 'can not'], [/^won't$/, 'will not'], [/^shan't$/, 'shall not'], [/^ain't$/, 'is not'], [/^(\w+)n't$/, '$1 not'], [/^i'm$/, 'i am'], [/^(\w+)'re$/, '$1 are'], [/^(\w+)'ll$/, '$1 will'], [/^(\w+)'ve$/, '$1 have'], [/^let's$/, 'let us'],
  [/^(it|that|this|what|there|he|she|who|here|how|where|everything|nothing)'s$/, '$1 is'], [/^gonna$/, 'going to'], [/^gotta$/, 'got to'], [/^wanna$/, 'want to'], [/^ok$/, 'okay'], [/^dunno$/, 'do not know']];
export const NUMBERS = list('zero one two three four five six seven eight nine ten');
// Words of [from_s, to_s, word] as plain ones, a short form taken apart, a figure as its word. end: 1 after a comma, 2 after the end of a sentence.
export function plainWords(words) {
  return words.flatMap(([a, b, raw]) => {
    const w = String(raw).toLowerCase().replace(/[‘’]/g, "'"); const end = /[.?!…]["')]*$/.test(w) ? 2 : /[,;:]$/.test(w) ? 1 : 0; const asked = /\?/.test(w);
    const bare = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''); if (!bare) return [];
    const plain = /^\d+$/.test(bare) ? NUMBERS[Number(bare)] ?? bare : SHORT.reduce((x, [re, to]) => x.replace(re, to), bare); const all = plain.split(' ');
    return all.map((x, i) => ({ a, b, w: x, end: i === all.length - 1 ? end : 0, asked: i === all.length - 1 && asked }));
  });
}
const PAUSE = 1.1; const REST = 0.4;
// The lines of a clip as sentences: what one voice says without a stop. Each { from_s, to_s, speaker, words, text, asked }, text with | where a
// comma stands or the voice rests, so that a rule can ask for the beginning or the end of a clause.
export function sentencesOf(segments) {
  const out = []; let now = null;
  const close = () => { if (now?.words.length) { now.text = now.words.map((x, i) => x.w + (i < now.words.length - 1 && (x.end === 1 || now.words[i + 1].a - x.b > REST) ? ' |' : '')).join(' '); now.asked = !!now.words.at(-1).asked && !/\| (?:yeah|okay|right|alright|all right)$/.test(now.text); now.from_s = now.words[0].a; now.to_s = now.words.at(-1).b; out.push(now); } now = null; };
  for (const s of segments) {
    let words = s.words; if (!words.length) { const all = s.text.split(/\s+/); const each = (s.segment_out_s - s.segment_in_s) / all.length; words = all.map((w, i) => [s.segment_in_s + i * each, s.segment_in_s + (i + 1) * each, w]); }
    if (now && now.speaker !== s.speaker) close();
    for (const x of plainWords(words)) { if (now && x.a - now.words.at(-1).b > PAUSE) close(); now ??= { speaker: s.speaker, words: [] }; now.words.push(x); if (x.end === 2) close(); }
  }
  close(); return out;
}

const FILL = '(?:(?:okay|hey|no|yes|yeah|please|and|but|so|then|just|well|oh|um|uh|right|now|listen|look|guys|everybody|everyone|seriously|alright|like|remember|whatever you do) )*';
const S = `(?:^|\\| )${FILL}`;
// A recogniser leaves many a comma out: a clause also ends where a new one begins with who does it.
const E = `(?= \\||$| (?:i|you|he|she|we|they|it|this|that|there|and|but|so|or|look|give|come|yeah|okay|mate|guys|everybody|everyone|do|leave|just)\\b)`; const N = `(${NUMBERS.slice(1).join('|')}|go)`;
const ADJ = 'cold|hot|deep|far|heavy|hard|difficult|slippery|dangerous|scary|high|spicy|steep|sharp|loud|sour|bad|wet|windy|broken|full';
const GOOD = 'safe|fine|friendly|tame|lovely|clean|comfortable|solid|stable|strong|shallow|warm|easy|sturdy|dry|harmless|waterproof|foolproof|tight|secure';
const HOLDS = 'hold|take (?:me|us|you|them|both of us|all of us|it|(?:my|your|our) weight)|work|fit|fly|float|be fine|be okay|be easy|be all right|be alright|stay up|stay dry|last';
const BREAKS = 'break|fall|fall over|fall down|tip|tip over|sink|rain|spill|burn|hurt|bite|leak|collapse|flip|slip|get wet|get lost|go wrong|notice|move|snap|happen';
const A = '(?:it|this|that|he|she|they|(?:the|this|that|these|those) \\w+)'; const VERY = '(?:(?:that|so|very|even|really|actually|perfectly|totally|completely|quite|definitely|absolutely|super|pretty|all|too|at all) )*';
// What is asked not to be done and is no act anybody could then be seen to do.
const NO_ACT = list('worry know think want care mind have be love like understand forget remember get let say tell really see need believe bother ask you we i they wait even feel hear thank stop lie make look agree expect do ever');
const act = (w) => (NO_ACT.includes(w) ? null : w);
const V = '(\\w+)';
// kind; re over the text of a sentence; deed: what is done in it, a word of the match; needs: it is a set-up only with such an act; asked: only as a
// question, or never as one.
const RULES = [
  ['count', new RegExp(`\\b(\\w+)(?: (?!on\\b)\\w+){0,3} (?:on|after) (?:the (?:word|count of) )?${N}(?=$| \\|| (?:and|then|not|but|okay|yeah|right|please|all|we|you|everybody|everyone|guys|ready|after)\\b| \\w+(?: \\w+){0,3} on (?:the (?:word|count of) )?${N})`), { asked: false }],
  ['warning', new RegExp(`${S}(?:you )?(?:do not|never|must not|should not|can not) ${V}`), { deed: 1, needs: true, asked: false }],
  ['warning', new RegExp(`${S}(?:nobody|no one|none of you) (?:is (?:allowed )?(?:to )?|gets? to |may |can )?${V}`), { deed: 1, needs: true, asked: false }],
  ['warning', new RegExp(`${S}(?:be |you have to be )?(?:very |really )?careful(?: (?:with|of|on|not)\\b.*|${E})`), { asked: false }],
  ['warning', new RegExp(`${S}(?:watch out|look out|watch your \\w+|mind (?:the|your|that) \\w+|(?:stay|keep) (?:away|off|back)\\b)`), { asked: false }],
  ['never', new RegExp(`\\bi (?:will|would) (?:absolutely |definitely |really )?(?:never|not)(?: ever)? ${V}`), { deed: 1, needs: true, asked: false }],
  ['never', new RegExp(`\\bi am (?:absolutely |definitely |really )?(?:never|not)(?: ever)? (?:going to )?${V}`), { deed: 1, needs: true, asked: false, act: /\bgoing to \w+$|ing$/ }],
  ['never', new RegExp(`\\b(?:no way (?:that )?i am|you will (?:never|not) (?:get|catch|see) me)(?: to| going to)? ${V}`), { deed: 1, needs: true }],
  ['boast', /\bhow (?:hard|difficult|bad) (?:can|could) (?:it|this|that) (?:possibly |really )?be\b/],
  ['boast', /\bwhat (?:can|could) (?:possibly )?go wrong\b|\bwhat is the worst (?:thing )?that (?:can|could) happen\b|\bnothing (?:can|could|will) (?:possibly )?go wrong\b/],
  ['boast', new RegExp(`${S}(?:you )?watch (?:this|me|and learn)${E}`), { asked: false }],
  ['boast', new RegExp(`\\b(?:i|we) (?:have )?(?:totally |so )?got this${E}|\\bi can (?:totally |easily |so )?do (?:this|that|it)(?: (?:easily|myself|blindfolded|in my sleep))?${E}|\\bi (?:know what i am doing|am (?:really |very |so )?(?:good|great|brilliant|the best) at)\\b`), { asked: false }],
  ['boast', new RegExp(`${S}(?:it is |that is |this is |this will be )?(?:too |so |super )?(?:easy(?: peasy)?|a piece of cake|piece of cake|no problem|child's play)${E}`), { asked: false }],
  ['boast', new RegExp(`${S}(?:trust me|hold my (?:beer|drink))\\b`), { asked: false }],
  ['boast', /\bi (?:have )?(?:never|always) (?:ever )?(?:fall|fell|fallen|miss|missed|lose|lost|slip|slipped|drop|dropped|spill|spilled|win|catch|land|hit)\b/, { asked: false }],
  ['boast', /\bi have (?:done|made|built|put up|driven|cooked|climbed|carried) (?:\w+ ){0,3}(?:hundreds?|thousands?|millions?|dozens?|loads)\b/, { asked: false }],
  ['boast', new RegExp(`\\bthe easiest thing\\b|${S}easiest thing\\b|\\blook no hands\\b|\\bstand back and\\b|\\b(?:in my sleep|with my eyes (?:closed|shut)|with one hand)\\b`), { asked: false }],
  ['bet', /\bbet (?:you|he|she|they|i|we)(?: \w+){0,3}? (?:can|could|will|would|do)(?: not)? \w+/, { asked: false }],
  ['bet', /\bbet you (?:a |an |five|ten|twenty|fifty|\d+)|\b(?:quid|dollars?|euros?|pounds?|bucks?|fiver|tenner) says\b/, { asked: false }], ['bet', /\bi dare you\b|\bi double dare\b|(?:^|\| )dare you to (\w+)/, { deed: 1 }],
  ['bet', /\b(?:whoever|the one who|the first one to|the last one to) \w+|\b(?:the )?loser (?:has to|have to|must|gets to|will|buys|pays|cooks|cleans|makes|does)\b|\blast one (?:in|to)\b/, { asked: false, deedAfter: /\b(?:has to|have to|must)\s+(\w+)/ }],
  ['bet', /\bif (?:i|you|he|she|we|they) (?:lose|miss|fall|drop)s?\b.*\b(?:has to|have to|will|must) (\w+)/, { asked: false, deed: 1 }],
  ['claim', new RegExp(`\\b${A} is (?:honestly |really |actually |definitely |totally )?not ${VERY}(${ADJ})(?: at all| enough)?${E}`), { asked: false, is: 1 }],
  ['claim', new RegExp(`\\b${A} is ${VERY}(${GOOD})${E}`), { asked: false }],
  ['claim', new RegExp(`\\b${A} will (?:definitely |totally |easily |just )?(?:${HOLDS})(?: \\w+){0,3}?${E}`), { asked: false }],
  ['claim', new RegExp(`\\b${A} (?:will|can|is|does) (?:not|never) (?:ever |going to |actually |even )?(${BREAKS})\\b`), { asked: false, is: 1 }],
  ['claim', new RegExp(`\\b${A} will (?:not|never) (?:ever |even )?${V}`), { asked: false, deed: 1, needs: true, onlyDone: true }],
  ['question', new RegExp(`(?:^|\\| )${FILL}(?:is|was) ${A} (?:really |actually |very |that |too )?(?:${ADJ}|safe|solid|stable|strong|shallow|warm)${E}`)],
  ['question', new RegExp(`(?:^|\\| )${FILL}(?:will|does|can|would) ${A} (?:really |actually )?(?:${HOLDS}|${BREAKS})(?: (?:me|us|you|both of us|all of us))?${E}`)],
  ['question', /\bare you sure\b|\bis (?:this|that|it) (?:really )?a good idea\b/],
  ['plan', new RegExp(`\\b(?:we|i) are going to ${V}|\\bi am going to ${V}|${S}let us ${V}|\\b(?:the|my|our) plan is(?: to| that we)? ${V}|\\bwe will ${V}|\\bi will just ${V}`), { asked: false, plan: true }],
];
// Somebody says what another said, or speaks of what would be.
const TOLD = /\b(?:said|says|told|tells|asked|telling|saying)(?: \w+){0,2}$|\bif(?: \w+){0,4}$/;
const EMPTY = new Set(list(`a an the this that these those it its i me my we us our you your he him his she her they them their is are was were be been being am do does did done have has had will would can could shall should may might must not no never nobody one ones none and or but so if then
 than as at by for from in into of off on onto out over to up down with without about after before again all any some every each both more most very really just only also too there here where when what who how why which now today tonight tomorrow yes okay oh well going go goes get gets got getting let
 everybody everyone somebody someone something anything nothing thing things way time lot bit little big good great nice put take make see look come time us two three four five six seven eight nine ten sure bet dare careful watch mind easy hard again ever around back away through while`));
// The words of a text that carry what it is about, by their roots.
export const aboutOf = (text) => [...new Set((String(text).toLowerCase().match(/[\p{L}]+(?:'[\p{L}]+)?/gu) ?? []).filter((w) => w.length > 2 && !EMPTY.has(w)).map(rootOf))];

// The set-ups of a sentence: [{ kind, from_s, to_s, words, ... }]. rules: of a count, each [what, number].
export function setUpsIn(s) {
  const out = [];
  for (const [kind, re, o = {}] of RULES) {
    const m = re.exec(s.text); if (!m || out.some((x) => x.kind === kind)) continue;
    if (o.asked === false && s.asked) continue;
    if (TOLD.test(s.text.slice(0, m.index).trim())) continue;
    const word = o.deed ? m[o.deed] : o.deedAfter ? o.deedAfter.exec(s.text)?.[1] : null; const deed = word && act(word);
    if (o.needs && !deed) continue; if (o.act && !o.act.test(m[0])) continue;
    if (o.plan) { const about = aboutOf(s.text.slice(m.index)); if (!about.length) continue; }
    if (kind === 'count') {
      const rules = [...s.text.matchAll(new RegExp(`(?:^| )(\\w+(?: (?!on\\b)\\w+){0,3}) (?:on|after) (?:the (?:word|count of) )?${N}\\b`, 'g'))].map((x) => ({ what: x[1].replace(/^(?:(?:and|then|okay|so|we|you|all|everybody|everyone) )+/, ''), n: x[2] })); if (!rules.length) continue;
      out.push({ kind, ...stretch(s), rules }); continue;
    }
    out.push({ kind, ...stretch(s), about: aboutOf(s.text.slice(m.index)), ...(deed ? { deed: rootOf(deed) } : {}), ...(o.onlyDone ? { only_done: true } : {}), ...(kind === 'warning' && !o.deed ? { care: true } : {}), ...(o.is ? { denied: rootOf(m[o.is].split(' ')[0]) } : {}) });
  }
  // A bet or a vow says more than the plan or the claim that stands in the same sentence.
  return out.length > 1 ? out.filter((x) => x.kind !== 'plan') : out;
}
const stretch = (s) => ({ from_s: s.from_s, to_s: s.to_s, speaker: s.speaker });

// Said by who was right: that it came as they said it would, or that a bet is over.
const RIGHT = /\b(?:i )?told (?:you|him|her|them)(?: so)?(?= \||$)|\bwhat did i (?:say|tell you)\b|\bi (?:warned you|knew it)\b|\bpay up\b|\byou (?:lose|lost|owe me)\b|\bi (?:win|won)\b|\bso much for\b/;
export const wasRight = (s) => !s.asked && !/\b(?:if|when|as) i\b/.test(s.text) && RIGHT.test(s.text);

// Counting aloud: [{ from_s, to_s, beats: [[word, at_s]] }], up or down by one, or ready, steady, go. Two numbers and more, not four seconds apart.
export function countsIn(sentences) {
  const words = sentences.flatMap((s) => s.words).sort((x, y) => x.a - y.a); const out = []; let run = [];
  const close = () => { if (run.length >= 2) out.push({ from_s: run[0].a, to_s: run.at(-1).b, beats: run.map((x) => [x.w, x.a]) }); run = []; };
  const READY = [['ready', 'steady'], ['steady', 'go'], ['ready', 'set'], ['set', 'go'], ['ready', 'go'], ['three', 'go'], ['one', 'go']];
  for (const x of words) {
    const last = run.at(-1); const n = NUMBERS.indexOf(x.w); const m = last ? NUMBERS.indexOf(last.w) : -1; const word = n > 0 || ['ready', 'steady', 'set', 'go'].includes(x.w); if (!word) { if (last && x.a - last.b > 0.05 && !['and', 'a'].includes(x.w)) close(); continue; }
    const step = last && n > 0 && m > 0 ? n - m : 0; const way = run.length > 1 ? NUMBERS.indexOf(run[1].w) - NUMBERS.indexOf(run[0].w) : step;
    if (last && x.a - last.a <= 4 && ((Math.abs(step) === 1 && step === way) || READY.some(([p, q]) => p === last.w && q === x.w))) run.push(x); else { close(); run = [x]; }
  }
  close(); return out;
}

const CRY = /^(?:ow+|ouch|oops|whoops|woah|whoa|argh|aah+|help)$/;
// What is said when something just went wrong: "ow", "oh no": [{ at_s, to_s, words }].
export const criesIn = (sentences) => sentences.flatMap((s) => s.words.flatMap((x, i) => (CRY.test(x.w) ? [{ at_s: x.a, to_s: x.b, words: x.w }] : x.w === 'oh' && ['no', 'god', 'shit'].includes(s.words[i + 1]?.w) ? [{ at_s: x.a, to_s: s.words[i + 1].b, words: `oh ${s.words[i + 1].w}` }] : [])));

const LIKE = { cold: 'cold freezing icy ice', hot: 'hot burning boiling', deep: 'deep', far: 'far', heavy: 'heavy', hard: 'hard difficult impossible', difficult: 'hard difficult impossible', scary: 'scary terrifying scared', spicy: 'spicy hot', wet: 'wet soaked soaking', get: 'wet lost' };
// Whether a sentence says of a thing what was denied of it: "it is so cold" after "it is not cold". Neither a question nor a denial does.
export function saysAfterAll(s, denied) {
  if (s.asked || /^(?:is|are|was|does|will|can|how|why|what)\b/.test(s.text)) return false;
  const like = new Set(list(LIKE[denied] ?? denied).map(rootOf));
  return s.words.some((x, i) => like.has(rootOf(x.w)) && !s.words.slice(Math.max(0, i - 4), i).some((y) => ['not', 'never', 'no', 'if', 'bit'].includes(y.w)) && s.words.slice(Math.max(0, i - 4), i).some((y) => ['is', 'was', 'are', 'am', 'so', 'really', 'very', 'absolutely', 'it', 'going'].includes(y.w)));
}
const NOT = new Set(list('not never no without nobody cannot refuses instead nearly almost'));
// Where a text that was written of what is seen says that this is done: the word, or null. "They do not swim" does not.
const BY = { eat: 'eat chew bite swallow mouth', touch: 'touch poke grab finger', swim: 'swim wade', drink: 'drink sip gulp', sing: 'sing song' };
export function doneIn(text, root) {
  const words = String(text ?? '').toLowerCase().match(/[\p{L}]+(?:'[\p{L}]+)?/gu) ?? [];
  const like = new Set(list(BY[root] ?? '').map(rootOf)); const i = words.findIndex((w, k) => (rootOf(w) === root || like.has(rootOf(w))) && !words.slice(Math.max(0, k - 4), k).some((x, j, l) => (NOT.has(x) && (x !== 'no' || j >= l.length - 2)) || /n't$/.test(x))); return i < 0 ? null : words[i];
}
// "I am never getting in there": to go into something, by the word for it. Whether a line says that somebody goes into it.
const WATER = /\b(?:water|sea|lake|pool|river|ocean|pond|waves?)\b/; export const inWater = (a, b) => WATER.test(a.toLowerCase()) && WATER.test(b.toLowerCase());
const INTO = /\b(?:getting|get|going|go|stepping|step|setting foot) (?:in|into|in to|on|onto)\b/;
export const goesInto = (text) => INTO.test(text);
export const isIn = (what) => /\b(?:jump|run|dive|wade|go|goe|step|climb|swim|walk|leap|fall)(?:s|es|ing)? (?:\w+ ){0,2}(?:in|into|onto|on)\b/i.test(what);
// What goes wrong with a thing, beyond what mishaps.mjs has of what goes wrong for somebody.
const WRONG = /\b(?:slid(?:es?|ing) off|smash(?:es|ed|ing)?|nose[- ]?dives?|shatters?|flips|goes under|bounces? off|folds? (?:flat|over|up)|falls? apart|gives? way|snaps|soaked|collapses?|comes? off|will not (?:start|open|light|go))\b/i;
export const wrongWith = (what) => WRONG.exec(String(what ?? ''))?.[0] ?? null;
