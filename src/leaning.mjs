// Which way a note asks for a thing to go: longer or shorter, louder or quieter, faster or slower, in or out, more or
// less of it. Read from the words alone, in English, and only where they are plain: a note this cannot read has no
// leaning, and nothing is made of it. No model is asked.
//
// A leaning is { axis, dir, of, name?, when? }: dir 1 for more of the axis and -1 for less, of what it is said of
// ('here' for the shot or the stretch the note is on, 'song', 'voice', 'film', else the word they used), name the word
// they used for it, when a phrase that ties it to a moment ("while he talks").

const AXIS = {
  long: ['long', 1], short: ['long', -1], brief: ['long', -1],
  loud: ['loud', 1], quiet: ['loud', -1], silent: ['loud', -1],
  fast: ['fast', 1], quick: ['fast', 1], rushed: ['fast', 1], hectic: ['fast', 1], slow: ['fast', -1],
  bright: ['bright', 1], light: ['bright', 1], dark: ['bright', -1],
  warm: ['warm', 1], cold: ['warm', -1],
  close: ['close', 1], wide: ['close', -1],
  early: ['late', -1], late: ['late', 1],
  big: ['big', 1], small: ['big', -1], tiny: ['big', -1], huge: ['big', 1], tight: ['close', 1],
  sluggish: ['fast', -1], frantic: ['fast', 1], cool: ['warm', -1], zoomed: ['close', 1],
};
// Words that say too much of it by themselves, with no "too".
const EXCESS = { rushed: 'rushed', hectic: 'hectic', frantic: 'frantic', sluggish: 'sluggish', tiny: 'tiny', huge: 'huge', deafening: 'loud', blasting: 'loud', blasts: 'loud', blaring: 'loud', inaudible: 'quiet' };
const COMPARED = {
  longer: 'long', shorter: 'short', louder: 'loud', quieter: 'quiet', faster: 'fast', quicker: 'fast', slower: 'slow', brighter: 'bright', lighter: 'light', darker: 'dark', warmer: 'warm', colder: 'cold',
  closer: 'close', tighter: 'tight', wider: 'wide', snappier: 'short', calmer: 'slow', cooler: 'cool', earlier: 'early', sooner: 'early', later: 'late', bigger: 'big', larger: 'big', smaller: 'small', slowly: 'slow', quickly: 'fast', quietly: 'quiet', loudly: 'loud',
};
const ADJ = Object.keys(AXIS).join('|');
const ADV = Object.keys(COMPARED).join('|');

const SONG = new Set(['song', 'music', 'track', 'tune', 'soundtrack', 'score', 'beat']);
const VOICE = new Set(['voice', 'speech', 'talking', 'dialogue', 'dialog', 'word', 'voiceover', 'narration']);
const SOUND = new Set(['sound', 'audio', 'volume']);
const HERE = new Set(['it', 'this', 'that', 'one', 'shot', 'clip', 'bit', 'moment', 'take', 'them', 'these', 'those', 'picture', 'image', 'here', 'there', 'stuff', 'thing', 'footage', 'pace', 'pacing', 'framing', 'crop']);
const FILM = new Set(['film', 'movie', 'video', 'cut', 'everything', 'edit']);
const PART = new Set(['scene', 'part', 'section', 'sequence', 'chapter']);
const PEOPLE = new Set(['he', 'she', 'they', 'him', 'her', 'his', 'their', 'who']);
// Words that name nothing.
const SMALL = new Set(['the', 'a', 'an', 'some', 'any', 'all', 'my', 'our', 'your', 'its', 'of', 'is', 'are', 'be', 'been', "it's", "that's", 'should', 'could', 'can', 'would', 'will', 'must', 'may', 'might', 'has', 'have', 'to', 'feel', 'feels', 'look', 'looks', 'seem', 'seems', 'sound', 'sounds', 'little', 'way', 'much', 'far', 'slightly', 'somewhat', 'just', 'now', 'still', 'even', 'again', 'please', 'maybe', 'perhaps', 'i', 'we', 'you', 'think', 'want', 'wanted', 'like', "i'd", "i'll", "i'm", 'make', 'making', 'made', 'need', 'needs', 'get', 'gets', 'go', 'goes', 'going', 'come', 'comes', 'coming', 'in', 'out', 'up', 'start', 'starts', 'end', 'ends', 'enter', 'enters', 'stay', 'stays', 'hold', 'let', 'play', 'plays', 'run', 'runs', 'begin', 'begins', 'stop', 'stops', 'leave', 'leaves', 'appear', 'appears', 'cut', 'cuts', 'turn', 'bring', 'put', 'so', 'really', 'very', 'quite', 'rather', 'pretty', 'hmm', 'ok', 'okay', 'yes', 'no', 'and', 'then', 'also', 'actually', 'on', 'at', 'with', 'for', 'too', 'more', 'less', 'whole', 'first', 'last', 'same', 'other', 'both', 'as', 'if', 'keep', 'lot', "let's", 'lets', 'kind', 'was', 'only', 'overall', 'general', 'here', 'there', 'when', 'what', 'say', 'says', 'said', 'hear', 'see', 'not', 'half', 'kick', 'kicks', 'arrive', 'arrives', 'pop', 'pops', 'crop', 'back', 'few', 'bit', 'time', 'side', 'us', 'me', 'secs', 'seconds', 'second', 'sec', 'frames', 'bring', 'give', 'gives', 'show', 'shows', 'honestly', 'definitely', 'super', 'bring', 'long', 'short', 'staring', 'hang', 'hangs', 'around', 'down', 'off', 'anymore', 'whoa', 'wait', 'love', 'loved', 'nice', 'good', 'great', 'better', 'perfect', 'fine', 'hit', 'hits', 'land', 'lands']);

const single = (given) => { const w = given.replace(/'s?$/, ''); return (/(?:ss|us|is)$/.test(w) || w.length < 4 ? w : /ies$/.test(w) ? `${w.slice(0, -3)}y` : /(?:ches|shes|xes|sses)$/.test(w) ? w.slice(0, -2) : w.replace(/s$/, '')); };
// What words name: { of, name }. sound: they are said of how loud something is, where a person is their voice.
function named(text, { sound = false } = {}) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const nouns = words.filter((w) => !SMALL.has(w) && !HERE.has(single(w)) && !PEOPLE.has(w)).map(single);
  const noun = nouns.at(-1);
  if (noun) {
    if (SONG.has(noun)) return { of: 'song' };
    if (VOICE.has(noun)) return { of: 'voice' };
    if (SOUND.has(noun)) return { of: 'sound' };
    if (FILM.has(noun)) return { of: 'film' };
    if (PART.has(noun)) return { of: 'part' };
    return { of: noun, name: noun };
  }
  if (words.includes('whole') && !words.some((w) => HERE.has(w))) return { of: 'film' };
  if (sound && words.some((w) => PEOPLE.has(w))) return { of: 'voice' };
  if (words.includes('sound') && sound) return { of: 'sound' };
  // Said of this one, and not of all of it.
  return { of: 'here', ...(words.some((w) => /^(?:this|that|these|those|here|there)$/.test(w)) ? { this: true } : {}) };
}

const WHEN = /\b(?:while|when|whenever|after|until|till|during|before|as soon as|once|at the (?:end|start|beginning|very \w+)|in the (?:end|beginning|middle)|the (?:first|second|last) time|between|where)\b.*$/;
// Words that may follow a leaning without being what it is said of.
const AFTER = new Set(['here', 'there', 'please', 'now', 'again', 'too', 'then', 'on', 'at', 'in', 'by', 'for', 'of', 'with', 'so', 'or', 'and', 'than', 'overall', 'though', 'thanks', 'still', 'i', 'if', 'maybe', 'to', 'over', 'under', 'inside', 'as', 'is', 'would', 'way', 'just', 'really', 'like', 'altogether', 'everywhere', 'throughout']);

// "The summer went by so fast" is said of the summer, and of no shot. "The last day goes by too fast" can be a part of the film.
const LIFE = 'time|years?|months?|summer|winter|childhood|life';
const OF_LIFE = { too: new RegExp(`\\b(?:${LIFE})\\b`), so: new RegExp(`\\b(?:${LIFE}|days?|weeks?|weekend|trip|holidays?|vacation|evening|night)\\b`) };

const LIKED = /\b(?:love|loved|loving|like|liked|enjoy|glad|happy|great|perfect|nice|good|better|best|beautiful|lovely|right|fine|works?|working|awesome|cool)\b/;
const WISHED = /\b(?:would|could|should|if|needs?|wants?|make|i'd|we'd|wish|can|please)\b/;
const NOT = /\b(?:don'?t|do not|not|never|isn'?t|aren'?t|wasn'?t|doesn'?t|wouldn'?t|shouldn'?t|won'?t|couldn'?t|no need|without|neither|nor|stop)\b/;
const ASKS = /^(?:(?:hmm|ok|okay|and|so|or)\s+)*(?:is|are|am|was|were|do|does|did|has|have|had|isn'?t|aren'?t|don'?t|doesn'?t|why|what|which|who|how|when)\b/;

// They leave it as it is after all, or say what another wants and not they: nothing is asked for then.
const AFTER_ALL = /\b(?:(?:but|just) leave (?:it|this|that)(?! out\b)|leave (?:it|this|that) (?:as|like|how|the way)\b|no need\b|never ?mind|i (?:do not|don't) agree|i disagree|ignore (?:him|her|them|that|this)|better (?:so|that way|this way|like this|like that)\s*(?:$|[.,;!]))/;
const DONE = new RegExp(`^ (?:(?:and|but|so|hey|oh|ok|okay|hm+) )*why (?:did|have) you\\b(?! (?:not|leave))|\\byou(?:'ve| have)? (?:just |now )?(?:made|turned|shortened|lengthened|removed|took|taken) |\\b(?:it|this|that) (?:is|got) (?:${ADV}) now $|\\bnow (?:it|this|that) (?:is|got) (?:${ADV}) $`);
// A shot beside the one the note is on.
const BESIDE = /\b(?:next|previous|following|preceding|other) (?:one|shot|clip|bit|part|scene|take)\b/;

const lean = (axis, dir, on, when = null) => ({ axis, dir, ...on, ...(when ? { when } : {}) });
const turned = (word, by) => { const [axis, dir] = AXIS[word]; return [axis, dir * by]; };
// Which end of a thing "earlier" and "later" are about.
const edgeOf = (text) => (/\b(?:end|ends|ending|stop|stops|leave|leaves|cut|cuts|out|goes|disappears?)\b/.test(text) ? 'end' : /\b(?:start|starts|starting|begin|begins|enter|enters|come|comes|arrives?|kicks?|hits?|lands?|appear|appears|in)\b/.test(text) ? 'start' : 'any');

// They like it so: said by itself, beside what they say of it.
const LIKES_IT = /^(?:(?:i|we) (?:really |just |quite )?(?:love|like) (?:it|that|this)|(?:so |just |very |really )?(?:love (?:it|that|this)|lovely|nice|perfect|beautiful|great))$/;

// One clause to its leaning, or null. liked: a clause beside it says that they like it so.
function ofClause(text, question, likedSo = false) {
  let s = ` ${text} `.replace(/\s+/g, ' ');
  if (question && ASKS.test(s.trim()) && !/\b(?:gone|missing|go)\b/.test(s)) return null;
  if (/\b(?:was|were|used to|previously|last time|had been)\b/.test(s)) return null;
  if (BESIDE.test(s)) return null;
  // "It can be up to a minute longer": they allow it, and wish for nothing.
  if (/\b(?:can|could|may|might) be up to\b/.test(s)) return null;
  // What was done to it, and not what is to be done: "why did you take it out", "you made it shorter", "it is longer now".
  if (DONE.test(s) && !/\b(?:too|enough)\b/.test(s) && !(WISHED.test(s.replace(/\b(?:please|make)\b/g, ' ')))) return null;
  // "Hold on, who is that?": they stop to look, and ask for nothing.
  if (/^ (?:(?:oh|ok|okay|no|hey|please) )*(?:hold on|hang on|wait)(?: (?:(?:a|one) )?(?:sec|second|moment|minute))?(?: please)? $/.test(s)) return null;
  // "Shorter?" by itself: they wonder.
  if (question && new RegExp(`^ (?:(?:a (?:bit|little)|much|maybe|even|slightly|too|or) )*(?:${ADV}|${ADJ})(?: (?:maybe|here|perhaps))? $`).test(s)) return null;
  const at = WHEN.exec(s);
  const when = at ? at[0].trim() : null;
  if (at) s = `${s.slice(0, at.index)} `;
  let m;

  // In or out.
  const it = '(?:it|this|that|them|these|those)(?: (?:one|shot|clip|bit|part))?';
  const thing = `(?:${it}|(?:the |his |her |their |my |our |a |some )?[a-z'-]+(?: [a-z'-]+)?)`;
  const io = (dir, what) => { const on = named(what); return on.of === 'here' ? lean('in', dir, on, when) : lean('some', dir, on, when); };
  // "Keep the music quiet": how it is to be, most of all in a rule.
  if (!NOT.test(s) && (m = new RegExp(`\\b(?:keep|make) (${thing}) (${ADJ})(?: (?:please|here|throughout|everywhere))? $`).exec(s))) return onto(...turned(m[2], 1), m[1], '', when);
  // "Keep it a bit dark", "cut it a bit short": so it is to be, and not that it is too much so.
  if (!NOT.test(s) && (m = new RegExp(`\\b(?:(?:keep|leave|cut) (${thing})|let (${thing}) (?:be|stay)) (?:a (?:bit|little|touch|tad)|rather|slightly|kind of|kinda) (${ADJ})(?: (?:please|here|throughout|everywhere))* $`).exec(s))) return onto(...turned(m[3], 1), m[1] ?? m[2], '', when);
  // "You do not need to cut it" and "we do not need more clips" take nothing out.
  if ((m = new RegExp(`\\b(?:don'?t|do not) (?:really )?need (?!(?:to|more|extra|another)\\b)(${thing})`).exec(s))) return io(-1, m[1]);
  if ((m = new RegExp(`^ (?:(?:better|maybe|and|just|try it) )*without (${it})(?: (?:please|here|now))? $`).exec(s))) return io(-1, m[1]);
  if ((m = new RegExp(`\\b(?:put|bring|want|need|get) (${thing}?) back\\b(?! to)`).exec(s)) || (m = new RegExp(`\\b(?:put|bring) back (${thing})`).exec(s)) || (m = new RegExp(`\\bi miss (${thing})`).exec(s))) return NOT.test(s) ? null : io(1, m[1]);
  if ((m = new RegExp(`\\brestore (${thing})`).exec(s))) return NOT.test(s) ? null : io(1, m[1]);
  if (question && (m = new RegExp(`\\b(?:where(?:'s| is| are| did)?|why(?:'s| is| are| did)?) (${thing}) (?:go|gone|missing)\\b(?! (?:by|past|over|(?:so|too) (?:fast|quick|quickly|soon))\\b)`).exec(s))) return io(1, m[1]);
  if (!NOT.test(s)) {
    if ((m = new RegExp(`\\b(?:keep|leave) (${thing}) out\\b`).exec(s))) return io(-1, m[1]);
    if (/\b(?:drop|remove|lose|cut|delete|kill) (?:off )?the (?:first|last) (?:(?:few|two|three|half|couple of) )?(?:secs?|seconds?|frames?|beats?|bit)\b/.test(s)) return lean('long', -1, { of: 'here' }, when);
    if ((m = new RegExp(`\\b(?:remove|delete|drop|lose|kill|ditch|scrap|get rid of|take out|leave out) (${thing})`).exec(s)) || (m = new RegExp(`\\b(?:take|leave|cut|throw) (${thing}) out\\b`).exec(s))) return io(-1, m[1]);
    // "Take the man with the red hat out": what comes after his name is which man.
    if ((m = /\b(?:take|leave|cut|throw) ((?:the|that|this|those|these) [a-z' -]+?) out(?: (?:please|again|now))? $/.exec(s))) return io(-1, m[1].replace(/ (?:who|that|which|with|from|in|on|at|by)\b.*$/, ''));
    if ((m = new RegExp(`(?:^| )(${thing}) (?:can|should|has to|needs to|must) go(?: (?:now|please|completely|entirely|too|away))? $`).exec(s))) return io(-1, m[1]);
    if ((m = new RegExp(`(?:^ |\\b(?:please|just|can you|could you|let's|lets|should|would|to|we|i'd|and|then) )cut (${it})(?: (?:please|completely|entirely|here|now|again))? $`).exec(s))) return io(-1, m[1]);
    if ((m = new RegExp(`\\bkeep (${thing})(?: (?:please|here|in|now|again|too))? $`).exec(s)) && !/^(?:it|this|that) (?:short|tight|going|moving|up|down|simple|slow|fast|quiet|low|clean)/.test(m[1])) return io(1, m[1]);
    if ((m = new RegExp(`^ (?:(?:please|can you|could you|maybe|and|let's) )*add (${thing})`).exec(s))) return io(1, m[1]);
  }

  if ((m = /^ (.*?)\b(?:is|are) (?:a bit |a little |just )?(?:overkill|distracting|unnecessary|not needed)\b/.exec(s))) { const on = named(m[1]); return on.of === 'here' ? null : lean('some', -1, on, when); }

  // How much of a thing.
  const some = (dir, what) => (new RegExp(`^(?:${ADJ}|${ADV}|than|or|time|room|space)(?![\\w-])`).test(what) ? null : lean('some', dir, named(what.replace(/ (?:on|in|at|with|for|here|there|please|overall|now)\\b.*$/, '')), when));
  if ((m = /\bnot (?:nearly |quite )?enough ([a-z' -]+)/.exec(s))) return known(some(1, m[1]));
  if ((m = /\btoo (many|much|few|little) ([a-z' -]+)/.exec(s)) && !/\bnot too\b/.test(s)) return known(some(/many|much/.test(m[1]) ? -1 : 1, m[2]));
  if ((m = new RegExp(`\\bnot (${ADJ}) enough\\b`).exec(s))) return onto(...turned(m[1], 1), s.slice(0, m.index), '', when);
  if ((m = new RegExp(`\\b(?:not (?:so|as|that|quite so)|(?:a (?:bit|little|lot) )?less) (${ADJ})(?![\\w-])`).exec(s))) return onto(...turned(m[1], -1), s.slice(0, m.index), '', when);
  if ((m = new RegExp(`\\b(?:a (?:bit|little|lot) )?more (${ADJ}|${ADV})(?![\\w-])`).exec(s)) && !NOT.test(s)) return onto(...turned(COMPARED[m[1]] ?? m[1], 1), s.slice(0, m.index), '', when);
  if (/\b(?:not|never) (?:be |get |go )?too\b/.test(s)) return null;

  // What is hard to hear.
  if ((m = /\b(?:can'?t|cannot|can not|hard to|barely|hardly|could ?n'?t) (?:really |even )?hear ?([a-z' -]*)/.exec(s))) return hush(lean('loud', 1, /^(?:what )?(?:he|she|they|him|her|them)\b/.test(m[1]) ? { of: 'voice' } : named(m[1].replace(/ (?:under|over|in|on|at|with|any ?more|now|here)\b.*$/, ''), { sound: true }), when));
  if ((m = /^ (.*?)\b(?:don'?t|do not) cut (?:it |this |away |off )?(?:so|too|that) (?:soon|early|quick|quickly|fast)\b/.exec(s))) return onto('long', 1, m[1], '', when);
  if (NOT.test(s)) return null;
  if ((m = /\bcool (?:it|this|that|the [a-z]+) (?:off|down)\b/.exec(s))) return lean('warm', -1, { of: 'here' }, when);
  // They say that they like it as it is, and wish for nothing.
  const liked = LIKED.test(s.replace(/\b(?:i'd|would|we'd) (?:really )?(?:like|love)\b/g, ' ')) && !WISHED.test(s);

  // How long it is there, by how soon it is over.
  if ((m = /^ (.*?)\b(?:(?:go|goes|went|gone|going|fly|flies|flew|is|are|was|it's|that's) (?:(?:still|again|now|all|just|already) )*(?:by|past|over|gone)|over|gone) (?:again )?(?:way |much |far |a bit |a little )?(too|so) (?:fast|quick|quickly|soon)\b/.exec(s))) return OF_LIFE[m[2]].test(m[1]) || (question && /^(?:do|does|did|is|are|has|have)\b/.test(s.trim())) ? null : onto('long', 1, m[1].replace(/^(?:but |and |so )?(?:why|how come) (?:(?:do|does|did|is|are|has|have)\b)?/, ''), '', when);

  if ((m = /^ (?:(?:please|maybe|just|and|a bit|a little|some) )*more time(?: (?:here|please|on (?:it|this|that|him|her|them)))* $/.exec(s))) return onto('long', 1, '', '', when);

  // Too much of it.
  if ((m = new RegExp(`\\b(?:way |a bit |a little |far |much )?too (${ADJ})\\b(.*)$`).exec(s)) && !/\bif\b/.test(s)) {
    if (m[1] === 'close' && /^ to\b/.test(m[2])) return null;
    // "Too big a jump": it is said of the jump.
    if (/^ an? /.test(m[2]) && named(m[2]).of !== 'here') return null;
    if (m[1] === 'light' && !/\b(?:picture|image|colou?rs?|shot|it|this)\b/.test(s) && s.trim() !== 'too light') return null;
    return onto(...turned(m[1], -1), s.slice(0, m.index), m[2], when);
  }
  if (liked) return null;
  // "The song is a bit loud": too loud, said kindly. Not "a bit loud would be good", and not "a little dark lake".
  if (!WISHED.test(s) && !likedSo && (m = new RegExp(`\\b(?:a (?:bit|little|touch|tad|bit too)|rather|slightly|kind of|kinda) (${ADJ})(?: (.*))? $`).exec(s)) && (!m[2] || AFTER.has(m[2].split(' ')[0]) || HERE.has(m[2].split(' ')[0])) && m[1] !== 'light') return onto(...turned(m[1], -1), s.slice(0, m.index), m[2] ? ` ${m[2]}` : '', when);

  if ((m = new RegExp(`\\b(${Object.keys(EXCESS).join('|')})\\b`).exec(s))) return onto(...turned(EXCESS[m[1]], -1), s.slice(0, m.index), '', when);
  if ((m = /^ (.*?)\bdrown(?:s|ing)\b/.exec(s))) return hush(lean('loud', -1, named(m[1], { sound: true }), when));

  // What is done to it.
  const does = (axis, dir, what, sound = axis === 'loud') => lean(axis, dir, named(what, { sound }), when);
  if ((m = new RegExp(`\\b(?:turn|bring|push) (?:up (${thing})|(${thing}) up|up)\\b`).exec(s))) return hush(does('loud', 1, m[1] ?? m[2]));
  if ((m = new RegExp(`\\b(?:turn|bring|pull|take) (?:down (${thing})|(${thing}) down|down)\\b`).exec(s))) return hush(does('loud', -1, m[1] ?? m[2]));
  if ((m = /\blower the ([a-z' -]+)/.exec(s)) && named(m[1], { sound: true }).of !== 'here') { const x = does('loud', -1, m[1]); return SONG.has(x.of) || ['song', 'voice', 'sound'].includes(x.of) ? x : null; }
  if ((m = new RegExp(`\\bspeed (?:up (${thing})|(${thing}) up|up)\\b`).exec(s))) return onto('fast', 1, m[1] ?? m[2] ?? '', '', when);
  if ((m = new RegExp(`\\bslow (?:down (${thing})|(${thing}) down|down)\\b`).exec(s))) return onto('fast', -1, m[1] ?? m[2] ?? '', '', when);
  if ((m = new RegExp(`\\b(?:cut|bring|keep) (?:(${thing}) )?(?:down|short|shorter|back)\\b`).exec(s)) && !/\bback to\b/.test(s)) return onto('long', -1, m[1] ?? '', '', when);
  if ((m = new RegExp(`\\b(?:trim|shorten|tighten)(?: (?:up|down))?(?: (${thing}))?`).exec(s))) return onto('long', -1, m[1] ?? '', '', when);
  if ((m = /^ (.*?)\b(?:drags|dragging|goes on (?:forever|for ages|too long|and on)|takes forever|overstays|hangs around too (?:long|much)|lingers too (?:long|much))\b/.exec(s))) return onto('long', -1, m[1], '', when);
  if ((m = new RegExp(`\\b(?:extend|lengthen|linger(?: on)?|stretch)\\b(?: (${thing}))?`).exec(s))) return onto('long', 1, m[1] ?? '', '', when);
  if ((m = new RegExp(`^ (?:(?:please|can we|could we|can you|could you|maybe|just|and|then|let's|i want to|i'd like to|we should|we could) )*(?:stay|remain|wait) (?:(?:on|with|in|at) (${thing}) |here )?(?:(?:a|for a|just a|for) )?(?:(?:tiny |little |good )?(?:little|bit|moment|while|second|beat|touch|more|longer))\\b`).exec(s))) return onto('long', 1, m[1] ?? '', '', when);
  if ((m = /^ (.*?)\b(?:half (?:of (?:it|this|that) (?:is|would be|will be|should be) (?:enough|plenty|fine)|(?:as long|the (?:length|time(?! [a-z]))))|(?:in|by) half)\b/.exec(s))) return onto('long', -1, m[1], '', when);
  if ((m = new RegExp(`\\b(?:let|give) (${thing}?) ?(?:(?:a )?(?:bit|little|lot|touch) )?(?:breathe|linger|sit|run|play|(?:some |more )?(?:time|room|air|space))\\b`).exec(s))) return onto('long', 1, m[1], '', when);
  if ((m = /^ (.*?)\b(?:needs|need|wants) (?:(?:a )?(?:bit|little|lot|touch) )?(?:more|extra) (?:time|room|air|space)\b/.exec(s))) return onto('long', 1, m[1], '', when);
  if ((m = /^ (.*?)\b(?:a )?(?:few|couple(?: of)?|two|three|half a|one|another) (?:more )?(?:secs?|seconds?|frames|beats?)(?: (?:more|longer))\b/.exec(s)) || (m = /^ (.*?)\b(?:few|couple(?: of)?|two|three|one) more (?:secs?|seconds?|frames|beats?)\b/.exec(s))
    || (m = /^ (.*?)(?<!\b(?:use|find|pick|take|try|choose|show) )\b(?:(?:another|an extra) (?:half )?(?:sec|second|moment|beat)(?: (?:here|please|on (?:it|this|that|him|her|them)))?|a (?:sec|second|moment|beat) (?:more|longer)(?: (?:here|please))?) $/.exec(s))) return onto('long', 1, m[1], '', when);
  if ((m = /^ (.*?)(?<!(?:\b(?:is|are)|'s) (?:(?:still|about|just|now) )?(?:half )?(?:a )?)\b(?:a|one|two|three|a few|few|a couple(?: of)?|half a) (?:secs?|seconds?|frames|beats?) (?:less|off(?= (?:please|here|it|this|that) $| $))\b/.exec(s))) return onto('long', -1, m[1], '', when);
  if ((m = /^ (.*?)\bcuts? (?:away |off |out )?(?:way )?(?:too|so) (?:soon|early|quick|quickly|fast)\b/.exec(s))) return onto('long', 1, m[1], '', when);
  if ((m = /^ (.*?\b(?:music|song|track|sound|sounds|audio|voice|voices|volume)\b.*?) (up|down)(?: (?:a (?:bit|little|touch|lot)|slightly|please|more|here|there))* $/.exec(s))) return hush(lean('loud', m[2] === 'up' ? 1 : -1, named(m[1], { sound: true }), when));
  if ((m = /\b(?:shrink|enlarge)(?: ([a-z' -]+))?/.exec(s))) return onto('big', m[0].startsWith('shrink') ? -1 : 1, m[1] ?? '', '', when);
  if ((m = /\bzoom (in|out)\b/.exec(s))) return lean('close', m[1] === 'in' ? 1 : -1, { of: 'here' }, when);

  // "Softer music": of a sound alone, as light and a cut can be softer too.
  if ((m = /\bsofter\b ?(.*)$/.exec(s))) { const on = [named(m[1].split(/\b(?:on|in|at|with|for|of)\b/)[0]), named(s.slice(0, m.index))].find((x) => ['song', 'voice', 'sound'].includes(x.of)); return on ? lean('loud', -1, on, when) : null; }

  // Compared with how it is.
  if ((m = new RegExp(`\\b(${ADV})\\b ?(.*)$`).exec(s)) && !new RegExp(`\\b(?:no|any) (?:${ADV})\\b|\\bthe (?:longer|later|sooner|earlier)\\b`).test(s)) {
    const next = m[2].trim().split(' ')[0];
    if (/^than\b/.test(m[2]) && !/^than (?:this|that|it|now|it is|before)\b/.test(m[2])) return null;
    // Nearer to a place in the film, which is no framing. And how it goes on by itself: "it gets louder here".
    if (COMPARED[m[1]] === 'close' && /^to (?:the|a|its) (?:end|start|beginning|middle|front)\b/.test(m[2])) return null;
    if (new RegExp(`\\b(?:gets|got|getting|grows|becomes) (?:(?:a (?:bit|little)|much|even) )?${m[1]}\\b`).test(s) && !WISHED.test(s)) return null;
    if (/^(?:than (?:this|that|it|now) )?(?:would|is|could|might) (?:be )?(?:boring|bad|wrong|worse|ugly|strange|weird)/.test(m[2])) return null;
    // "Too quickly" is said of what is too much of it already, and "less quickly" asks for less of it.
    const [axis, dir] = turned(COMPARED[m[1]], /ly$/.test(m[1]) && /\b(?:too|so|less) $/.test(s.slice(0, m.index)) ? -1 : 1);
    if (next && !AFTER.has(next) && !AFTER.has(m[1])) {
      // "a longer shot", "longer song": what comes after it is what it is said of, where that is a thing cut0 knows.
      const on = named(m[2].split(/\b(?:on|in|at|with|for|of)\b/)[0]);
      return on.name ? null : check(lean(axis, dir, on, when), s);
    }
    return onto(axis, dir, s.slice(0, m.index), m[2], when);
  }
  if ((m = /\b(more|less|fewer) ([a-z' -]+)/.exec(s)) && !/\b(?:one|once|any|no|or|a few|two|three|even|much|is) (?:more|less)\b/.test(s)) return known(some(m[1] === 'more' ? 1 : -1, m[2]));
  if ((m = new RegExp(`\\bhold (?:on |onto |on to )?(${thing})`).exec(s))) return onto('long', 1, m[1], '', when);
  return null;
}
// "too much", with no word for what: nothing is known. A leaning on how loud a thing is, only where it is a sound.
const known = (x) => (x && x.of !== 'here' ? x : null);
const hush = (x) => (x.of === 'here' ? { ...x, of: 'sound' } : x);
function check(x, s) {
  if ((x.axis === 'bright' || x.axis === 'warm') && LOOK.has(x.of)) return { axis: x.axis, dir: x.dir, of: 'here', ...(x.when ? { when: x.when } : {}) };
  if (x.axis === 'loud' && (LOOK.has(x.of) || ['title', 'text', 'shirt', 'pattern'].includes(x.of))) return null;
  if (x.axis === 'loud' && x.of === 'here') return { ...x, of: 'sound' };
  if (x.axis === 'late') return { ...x, axis: `late ${edgeOf(s)}` };
  return x;
}
// A leaning on what stands before it in the clause, else on what is named after it ("longer on the lake").
function onto(axis, dir, before, after, when) {
  let on = named(before, { sound: axis === 'loud' });
  const next = /^ ?(?:on|of|for|with|in) ((?:the|this|that|his|her|their) [a-z'-]+)/.exec(after ?? '');
  if (on.of === 'here' && next) on = named(next[1], { sound: axis === 'loud' });
  // What is seen in a shot stands for the shot where its length, its pace or its framing is meant.
  if (['long', 'fast', 'close'].includes(axis) && on.name && !APART.has(on.of)) on = { of: 'here', name: on.name };
  return check(lean(axis, dir, on, when), before);
}
// The picture, by what is seen of it.
const LOOK = new Set(['color', 'colour', 'light', 'tone', 'exposure', 'grade', 'grading']);
// Things that have a length of their own beside the shot they are in.
const APART = new Set(['pause', 'silence', 'gap', 'black', 'title', 'text', 'caption', 'subtitle', 'credit', 'fade', 'dissolve', 'transition', 'intro', 'ending', 'opening', 'end', 'beginning', 'joke', 'interview', 'story', 'line', 'sentence']);

export function leaningsOf(text) {
  const s = String(text ?? '').toLowerCase().replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d"()]/g, ' ')
    // The times they give are where it is, and not what is asked.
    .replace(/\b(?:at|from|around|near) (?=\d{1,2}:\d\d)/g, ' ').replace(/\b\d{1,2}(?::\d\d){1,2}(?:\.\d+)?\b(?: ?(?:-|\u2013|to) ?(?=\s))?:?/g, ' ')
    .replace(/\b(?:pls|plz)\b/g, 'please').replace(/\bafter all\b/g, ' ').replace(/\b(don|can|isn|doesn|didn|won|wasn|aren|couldn|wouldn|shouldn)t\b/g, "$1't").replace(/ 'em\b| em\b/g, ' them').replace(/\.\s+(?=too\b|much\b)/g, ' ');
  if (AFTER_ALL.test(s)) return [];
  const out = [];
  let before = null; // what a clause before this one names, which "it" in this one then is
  for (const [, sentence, end] of s.matchAll(/([^.!?;\n]+)([.!?;\n]*)/g)) {
    const clauses = sentence.split(/,|:| - |\u2013|\bbut\b|\bthough\b|\bbecause\b|\bhowever\b|\band\b|\bso that\b/);
    const likedSo = clauses.some((c) => LIKES_IT.test(c.trim()));
    for (const clause of clauses) {
      if (!clause.trim()) continue;
      let x = ofClause(clause.trim(), end.includes('?'), likedSo);
      const implicitSound = x && x.axis === 'loud' && x.of === 'sound' && !/\b(?:sound|audio|volume)\b/.test(clause);
      if (x && before && ((IT.test(clause) && (x.of === 'here' || implicitSound)) || (implicitSound && ['song', 'voice'].includes(before.of)))) x = carried(x, before);
      const names = named(clause.replace(/^\s*where(?:'s| is| are| did)?\b/, ' ').replace(WHEN, ' ').replace(NOUNLESS, ' '));
      if (x?.axis === 'loud' && x.of === 'song') before = { of: 'song' };
      else if (names.of !== 'here') before = names;
      if (x && !out.some((y) => y.axis === x.axis && y.of === x.of && y.dir === x.dir)) out.push(x);
    }
  }
  // One note that asks for both ways of a thing says neither for sure.
  return out.filter((x) => !out.some((y) => y !== x && y.axis === x.axis && y.of === x.of));
}

const IT = /\b(?:it|them|that|they)\b/;
// Words of a leaning, which name nothing.
const NOUNLESS = new RegExp(`\\b(?:${ADJ}|${ADV}|${Object.keys(EXCESS).join('|')}|drown\\w*|drags|covers|overpowers?|overwhelms?|dominates?|buries|forever|ages|louder|\\w+ly|\\w+ing|\\w+ed|everything|anything|nothing)\\b`, 'g');
function carried(x, on) {
  if (x.axis === 'in') return { ...x, axis: 'some', of: on.of, ...(on.name ? { name: on.name } : {}) };
  if (['long', 'fast', 'close'].includes(x.axis) && on.name && !APART.has(on.of)) return { ...x, name: on.name };
  if ((x.axis === 'bright' || x.axis === 'warm') && LOOK.has(on.of)) return x;
  return { ...x, of: on.of, ...(on.name ? { name: on.name } : {}) };
}

// What of two notes goes against each other: [the leaning of the first, that of the second], or null. film: neither names a
// time, so that what is said of no thing is said of the film.
export function pullOf(a, b, { film = false } = {}) {
  const of = (x) => (film && x.of === 'here' && !x.name && !x.this ? 'film' : x.of);
  // Two things in one shot: its length is one all the same, what else is done to each is not.
  const apart = (x, y) => x.axis !== 'long' && x.name && y.name && x.name !== y.name;
  for (const x of a) for (const y of b) if (x.axis === y.axis && x.dir === -y.dir && of(x) === of(y) && (x.when ?? null) === (y.when ?? null) && !apart(x, y)) return [x, y];
  return null;
}
