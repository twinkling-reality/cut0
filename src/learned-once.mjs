// What a person says once and means for more than the moment: "never use slow motion in my videos". Said once it comes back in no
// count of theirs (learned-ways.mjs), so it would stay a note of this film, and in the next one they would have to say it again.
// The agent that passes it on is told to ask them once how far it holds, for this film or for every film (learned.mjs, `saidOnce`).
//
// Read from the words alone, in English, and only where they are plain: that they are of all they make or of all time, or what they
// like and hate of a whole kind of thing. Not a question, nothing that was, and nothing with a word for one place: "never cut this" is
// of this shot. One this cannot read is a note as ever, and waits for nobody. No model is asked.
const FILMS = '(?:films?|videos?|movies?|edits?|reels?|vlogs?|projects?)';
// Of all they make, or of all time. With a wish beside it, as without one it may only tell of something.
const WIDE = new RegExp(`\\b(?:(?:all|every|each|any)(?: (?:of|my|our|the|future|new|next|single|other))* ${FILMS}|(?:my|our) (?:films|videos|movies|edits|reels|vlogs|projects)|in general|generally|as a rule|in (?:the )?future)\\b`, 'i');
const WISH = /\b(?:should|must|has to|have to|needs?|wants?|likes?|loves?|hates?|prefers?|always|never|no|not|don't|avoid|stop|keep|use|make|put|start|end|let|show|leave|add|hold|cut|only|please)\b/i;
const EVER = new RegExp([
  '\\b(?:from now on|going forward)\\b',
  // "Always start with a person", "no text on screen ever", "stop using dissolves".
  "^(?:always|never|don't ever|do not ever)\\b", '^no\\b.*\\bever\\b', '^(?:stop [a-z]+ing|avoid)\\b(?! (?:the|my|his|her|their|our|your)\\b)',
  // "Captions should always be white", "I never want to see my face".
  '\\b(?:should|must|can|has to|have to|needs? to|ought to) (?:always|never)\\b', '\\b(?:always|never) (?:should|must|needs?|has to|have to)\\b',
  '\\b(?:i|we)(?: [a-z]+)? (?:always|never)(?: [a-z]+)? (?:want|like|need|love|use|do|put|start|end|prefer|keep|show|cut|have|make|let|go|add|hold)\\b', '\\b(?:i|we) (?:want|like|need|love|prefer)\\b.*\\b(?:always|never|every time)\\b',
].join('|'), 'i');
// What they like and hate of a kind of thing: "I love it when people laugh", "I hate stock music". Of what they like only more than one of
// it, as "I love Oslo" is no wish; and never one thing that is named or pointed at.
const OFTEN = "(?: (?:really|just|absolutely|honestly|usually|also|do|truly|so))*";
const LIKES = new RegExp(`\\b(?:i|we)(?:'m| am| are)?${OFTEN} (?:love|like|prefer|enjoy|a (?:big |huge )?fan of) (.+)$`, 'i');
const HATES = new RegExp(`\\b(?:i|we)(?:'m| am| are)?${OFTEN} (?:hate|dislike|can't stand|cannot stand|(?:don't|do not)(?: really)? (?:like|want|need|enjoy)|not (?:really )?a (?:big |huge )?fan of) (?:to (?:see|hear|have|use|show) )?(.+)$`, 'i');
const WHEN = /^(?:it )?(?:when|if)\b/i;
const NAMED = "(?:the|this|that|these|those|my|your|our|his|her|its|their|an?|one|some|it|him|them|us|me|you|to|how|what|where|why|who|anything|nothing|everything|more|much|any)";
const KIND = new RegExp(`^(?:(?!${NAMED}\\b)[\\p{Ll}\\p{N}][\\p{L}\\p{N}'-]* ){0,3}?(?!(?:${NAMED}|yes|less|always|sometimes|as)\\b)[\\p{Ll}\\p{N}][\\p{L}'-]{2,}(?:(?<![sui])s|ing)\\b`, 'u');
const BARE = new RegExp(`^(?!${NAMED}\\b)[\\p{Ll}\\p{N}][\\p{L}\\p{N}'-]+(?: [\\p{L}\\p{N}'-]+){0,5}[.!]*$`, 'u');
// One place, one thing or one person, by a word that points at it.
const PLACE = /\b(?:this|these|those|here|him|her|he|she|them)\b|\bit\b(?! (?:when|if)\b)|\bthere\b(?! (?:should|must|has|needs?|can|may)\b)|(?<!\p{L}s )(?<!\b(?:so|sure|things?|music|anything|something|everything) )\bthat\b/iu;
const ONE = /\b\d{1,2}:\d{2}\b|\b(?:shot|clip|part|scene|cut|version|take|day|v) ?#?\d+\b|\bthe (?:first|second|third|last|next|previous|other|whole) [\p{L}]+\b|\bthe [\p{L}'-]+ (?:shot|clip|scene|part|bit|moment|one)\b/iu;
const THE_FILM = new RegExp(`\\b(?:the|this) ${FILMS}\\b`, 'i');
// What was, and what they say of the agent: "you always cut too early" would read as a rule to do so. "Watch all my videos" is of the footage.
const TELLS = new RegExp(`\\b(?:was|were|did|didn't|had|used to|said|told|asked|thought|knew|yesterday|last (?:time|week|year)|never ?mind|stop (?:asking|doing))\\b|\\byou(?:'ve| have)? (?:always|never|keep|kept|still)\\b|^(?:watch|look|go through|check|read|scan|use|open)\\b.*\\b(?:all|every|each|my|our)\\b.*\\b${FILMS}\\b`, 'i');
const WONDERS = /\?\s*$|^(?:why|what|which|who|how|where|when|is|are|do|does|did|can|could|would|will|has|have)\b/i;
const WOULD = /\b(?:i|we)(?:'d| would)\b/i;
// What leads up to it: "ok nice, never use slow motion".
const BEFORE = /^(?:(?:(?:no|yes),|(?:and|but|also|so|ok|okay|yes|yeah|well|oh|hey|great|nice|cool|perfect|lovely|thanks|thank you|please|btw|by the way|one more thing|actually|honestly)\b)[\s,.:!-]*)+/i;
// Words that name nothing by themselves.
const SMALL = new Set('always never ever again please really just very much many more less all every each any the and but not don\'t that with for from into when use make want like love hate need should must film films video videos movie movies edit edits now general rule future time'.split(' '));
const MOST = 240;
const LONGEST_RULE = 400;

// As it is read: straight marks, and those that were left out. The first keeps every letter in its place.
const straight = (t) => t.replace(/[\u2018\u2019\u02bc]/g, "'");
const read = (t) => straight(t).replace(/\b(don|can|isn|didn|doesn|won|shouldn)t\b/gi, "$1't");

// The sentence that says it, letter for letter as they wrote it, or null. rule: an agent passed it on as a rule, which is meant for more
// than a moment in any words, but for one of one place or of the film as it is.
export function wideIn(text, { rule = false } = {}) {
  const all = String(text ?? '').trim();
  const names = (s) => (s.toLowerCase().match(/[\p{L}\p{N}']{3,}/gu) ?? []).some((w) => !SMALL.has(w));
  const ofOne = (s) => PLACE.test(s) || ONE.test(s) || WONDERS.test(s) || !names(s);
  if (rule) return all.length <= LONGEST_RULE && !ofOne(read(all)) && !THE_FILM.test(all) ? all : null;
  for (const given of all.split(/(?<=[.!?])\s+|\n+|;\s*/)) {
    const said = given.slice(BEFORE.exec(straight(given))?.[0].length ?? 0).trim();
    const s = read(said);
    if (s.length > MOST || ofOne(s) || TELLS.test(s)) continue;
    const wide = WIDE.test(s) && WISH.test(s);
    if (!wide && THE_FILM.test(s)) continue;
    const [liked, hated] = WOULD.test(s) ? [] : [LIKES.exec(s)?.[1], HATES.exec(s)?.[1]];
    if (wide || EVER.test(s) || [liked, hated].some((x) => x && (WHEN.test(x) || KIND.test(x))) || (hated && BARE.test(hated))) return said;
  }
  return null;
}
