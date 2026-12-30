// The story of a film as an agent writes it for `cut0 kit lay`, one line for each shot, read into what is asked of each:
//
//   song Old Street, 90 s, big at 52 s
//   # Before it opens
//   MVI_0412, 2-7 | she lights the oven
//   MVI_0431, "My father" ... "in the morning" | what she says of him
//   MVI_0440, 5 on big | the door opens as the song gets big
//
// The clip comes first, by its file or the end of its name; then, in any order and with commas between, what of it is
// played, how long, on what it lands, what is heard; after | why it is there. This file knows words only: whether a clip
// is there, and what fits, is found out later (lay-know.mjs, lay-plan.mjs). What it cannot read it names, line by line,
// and it guesses nothing.

const T = String.raw`(?:\d+:\d{1,2}(?:\.\d+)?|\d+(?:\.\d+)?)`;
const END = String.raw`(?=$|[\s,;|])`;
const OPEN = '["\u201c\u201e]'; const CLOSE = '["\u201d\u201c]'; const IN = '[^"\u201c\u201d\u201e]';
export const seconds = (t) => String(t).split(':').reduce((n, x) => n * 60 + Number(x), 0);

// The places of a song, and what they are called.
const PLACES = [
  [/^(?:the\s+)?(?:song'?s?\s+)?(?:big(?:gest)?|chorus|climax|gets? big)(?:\s+(?:moment|place))?/i, 'big'],
  [/^(?:the\s+)?(?:(first|second|third|last)\s+)?stop/i, 'stop'], [/^(?:the\s+)?(?:(first|second|third|last)\s+)?drop/i, 'drop'], [/^(?:the\s+)?(?:(first|second|third|last)\s+)?lift/i, 'lift'], [/^(?:the\s+)?(?:(first|second|third|last)\s+)?quiet(?:\s+(?:moment|place))?/i, 'quiet'],
  [/^(?:the\s+)?(?:last chord|end)/i, 'end'], [/^(?:the\s+)?bar/i, 'bar'], [/^(?:the\s+)?beat/i, 'beat'],
];
const NTH = { first: 0, second: 1, third: 2, last: -1 };
// "big", "the second stop", "song 61.5", "0:52": { place, nth } | { song_s } | { film_s }, with what is left of the text.
function placeAt(text) {
  for (const [re, place] of PLACES) { const m = re.exec(text); if (m && new RegExp(`^${END}`).test(text.slice(m[0].length))) return { on: { place, ...(m[1] ? { nth: NTH[m[1].toLowerCase()] } : {}) }, rest: text.slice(m[0].length) }; }
  const m = new RegExp(`^(?:(film|song)\\s+)?(?:at\\s+)?(${T})(?:\\s*s(?:ec(?:onds?)?)?)?${END}`, 'i').exec(text);
  return m ? { on: m[1]?.toLowerCase() === 'song' ? { song_s: seconds(m[2]) } : { film_s: seconds(m[2]) }, rest: text.slice(m[0].length) } : null;
}

const COUNTED = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']; const LASTS = '(?:(?:about|for|holds?|lasts?|stands?)\\s+(?:for\\s+)?)?';
const SAID = [
  // What of it is played.
  [new RegExp(`^(?:says?\\s+|words?\\s+)?${OPEN}(${IN}+)${CLOSE}\\s*(?:\\.\\.\\.|\u2026|to|-)\\s*${OPEN}(${IN}+)${CLOSE}`, 'i'), (m) => ({ words: { first: m[1].trim(), last: m[2].trim() } })],
  [new RegExp(`^(?:says?\\s+|words?\\s+)?${OPEN}(${IN}+)${CLOSE}`, 'i'), (m) => { const [a, b, ...more] = m[1].split(/\s*(?:\.\.\.|\u2026)\s*/).filter(Boolean); return more.length || !a ? null : { words: b ? { first: a, last: b } : /(?:\.\.\.|\u2026)\s*$/.test(m[1]) ? { first: a } : { all: a } }; }],
  [new RegExp(`^(?:from\\s+|seconds?\\s+)?(${T})\\s*(?:s\\s*)?(?:-|\u2013|to|until)\\s*(${T})(?:\\s*s(?:ec(?:onds?)?)?)?${END}`, 'i'), (m) => (seconds(m[2]) > seconds(m[1]) ? { from_s: seconds(m[1]), to_s: seconds(m[2]) } : null)],
  [new RegExp(`^from\\s+(${T})(?:\\s*s)?${END}`, 'i'), (m) => ({ from_s: seconds(m[1]) })],
  [new RegExp(`^(?:to|until)\\s+(${T})(?:\\s*s)?${END}`, 'i'), (m) => ({ to_s: seconds(m[1]) })],
  [new RegExp(`^(?:has|with|at|around)\\s+(${T})(?:\\s*s)?${END}`, 'i'), (m) => ({ has_s: seconds(m[1]) })],
  // Before how long, or "1 s early" would be a length.
  [new RegExp(`^(?:(?:voice|sound|heard)\\s+)?(?:begins?\\s+|starts?\\s+)?(${T})\\s*s\\s+(?:early|earlier|before)${END}`, 'i'), (m) => ({ early_s: seconds(m[1]) })],
  [new RegExp(`^(?:(?:voice|sound|heard)\\s+)?early(?:\\s+by)?\\s+(${T})(?:\\s*s)?${END}`, 'i'), (m) => ({ early_s: seconds(m[1]) })],
  [new RegExp(`^([jl])[ -]?cut(?:\\s+(?:of\\s+)?(${T})\\s*s)?${END}`, 'i'), (m) => ({ [/j/i.test(m[1]) ? 'early_s' : 'late_s']: m[2] === undefined ? 0.5 : seconds(m[2]) })],
  // How long.
  [new RegExp(`^${LASTS}(${T})\\s*s(?:ec(?:onds?)?)?(?:\\s+long)?${END}`, 'i'), (m) => ({ long: { s: seconds(m[1]) } })],
  [new RegExp(`^${LASTS}(\\d+(?:\\.\\d+)?|half an?|an?|${COUNTED.join('|')})\\s+(beat|bar)s?(?:\\s+long)?${END}`, 'i'), (m) => { const w = m[1].toLowerCase(); const n = /^half/.test(w) ? 0.5 : /^an?$/.test(w) ? 1 : COUNTED.includes(w) ? COUNTED.indexOf(w) + 1 : Number(w); return n > 0 ? { long: { [`${m[2].toLowerCase()}s`]: n } } : null; }],
  [/^(longer|long|shorter|short)(?=$|[\s,;|])/i, (m) => ({ long: { share: /^long/i.test(m[1]) ? 1.7 : 0.6 } })],
  // What is heard.
  [/^(?:hear|heard|(?:with\s+)?(?:its|the|own|natural)(?:\s+(?:own|natural))? sound)(?:\s+(?:it|this|him|her|them|its (?:own )?sound))?(?:\s+(?:at\s+)?([-+]?\d+(?:\.\d+)?)\s*dB(?!\s+(?:over|above)))?(?=$|[\s,;|])/i, (m) => ({ hear: true, ...(m[1] ? { hear_db: Number(m[1]) } : {}) })],
  [/^(?:silent|muted?|no sound|without (?:its )?sound)(?=$|[\s,;|])/i, () => ({ hear: false })],
  [/^(\d+(?:\.\d+)?)\s*dB\s+(?:over|above)(?:\s+(?:the\s+)?(?:song|music|rest))?(?=$|[\s,;|])/i, (m) => ({ over_db: Number(m[1]) })],
  [new RegExp(`^(?:(?:voice|sound|heard)\\s+)?(?:(?:runs?|goes|carries)\\s+on|continues)(?:\\s+for)?\\s+(${T})\\s*s(?:\\s+(?:over|under|into)\\s+(?:the\\s+)?next(?:\\s+(?:shot|one))?)?${END}`, 'i'), (m) => ({ late_s: seconds(m[1]) })],
  // How it hands over, how fast it is, what is seen of it.
  [new RegExp(`^(?:then\\s+)?(?:cross[ -]?)?dissolves?(?:\\s+(?:in)?to\\s+(?:the\\s+)?next(?:\\s+(?:shot|one))?)?(?:\\s+(?:of\\s+|over\\s+)?(${T})\\s*(s|frames?|beats?))?${END}`, 'i'), (m) => ({ into: { kind: 'dissolve', ...(m[1] ? { [/^s/i.test(m[2]) ? 's' : /^b/i.test(m[2]) ? 'beats' : 'frames']: seconds(m[1]) } : {}) } })],
  [new RegExp(`^(?:then\\s+)?fades?(?:\\s+out)?(?:\\s+to black)?(?:\\s+(?:of\\s+|over\\s+|for\\s+)?(${T})\\s*(s|frames?))?${END}`, 'i'), (m) => ({ into: { kind: 'fade', ...(m[1] ? { [/^s/i.test(m[2]) ? 's' : 'frames']: seconds(m[1]) } : {}) } })],
  [/^(?:at\s+|in\s+)?(?:half speed|slow motion|slow[ -]?mo|slow(?:ly|ed)?)(?=$|[\s,;|])/i, () => ({ speed: 50 })],
  [/^(?:at\s+)?(?:speed\s+(\d+(?:\.\d+)?)(?:\s*(?:%|percent))?|(\d+(?:\.\d+)?)\s*(?:%|percent)\s+speed)(?=$|[\s,;|])/i, (m) => { const n = Number(m[1] ?? m[2]); return n >= 5 && n <= 800 ? { speed: n } : null; }],
  [/^(?:closer|zoom|scale)(?:\s+to)?(?:\s+(\d+(?:\.\d+)?)(?:\s*(?:%|percent))?)?(?=$|[\s,;|])/i, (m) => { const n = Number(m[1] ?? 120); return n > 100 && n <= 400 ? { scale: n } : null; }],
  [/^(?:fit|the )?\s*whole picture(?=$|[\s,;|])|^fit(?=$|[\s,;|])/i, () => ({ framing: 'fit' })],
  [/^(?:(?:crop|frame|keep)\s+(?:to|on)?\s*(?:the\s+)?faces?|(?:the\s+)?(?:first|last) shot|first|last)(?=$|[\s,;|])/i, () => ({})], // so it is anyway
  [/^keep\s+(?:the\s+)?(left|right|top|bottom|middle)(?=$|[\s,;|])/i, (m) => ({ keep: m[1].toLowerCase() })],
  [/^crop\s+(?:the\s+)?(left|right|top|bottom)\s+(\d+(?:\.\d+)?)(?:\s*(?:%|percent))?(?=$|[\s,;|])/i, (m) => (Number(m[2]) <= 45 ? { crop: { [m[1][0].toLowerCase()]: Number(m[2]) } } : null)],
];
// "8.0 on big": a second of the clip on a place of the song or the film; without one, its first picture.
const LANDS = new RegExp(`^(?:(?:(?:its|at|has|with)\\s+)?(?:second\\s+)?(${T})(?:\\s*s)?\\s+)?(?:(starts?|begins?|cuts?|ends?)\\s+)?(?:lands?\\s+)?(on|at)\\s+`, 'i');

const OF_SONG = [
  [new RegExp(`^(?:gets?\\s+|is\\s+)?big\\s+(?:(?:moment|part|place)\\s+)?(?:is\\s+)?(?:at|on)\\s+(${T})(?:\\s*s)?${END}`, 'i'), (m) => ({ big_s: seconds(m[1]) })],
  [new RegExp(`^(?:from|(?:starts?|begins?|comes in)\\s+(?:at|from))\\s+(${T})(?:\\s*s)?(?:\\s+of it)?${END}`, 'i'), (m) => ({ from_s: seconds(m[1]) })],
  [/^(?:the )?whole song(?=$|[\s,;|])|^all of it(?=$|[\s,;|])/i, () => ({ from_s: 0, own_end: true })],
  [/^(?:to|until) (?:its|the) (?:end|last chord)(?=$|[\s,;|])|^ends? (?:on|with) (?:its|the) (?:end|song|last chord)(?=$|[\s,;|])|^whole ending(?=$|[\s,;|])/i, () => ({ own_end: true })],
  [new RegExp(`^(?:(?:length|long|about|for)\\s*:?\\s+)*(${T})\\s*(?:s(?:ec(?:onds?)?)?|min(?:utes?)?)?(?:\\s+long)?${END}`, 'i'), (m) => ({ long_s: /min/i.test(m[0]) ? seconds(m[1]) * 60 : seconds(m[1]) })],
  [/^(?:at\s+|level\s+)?([-+]?\d+(?:\.\d+)?)\s*dB(?=$|[\s,;|])/i, (m) => ({ level_db: Number(m[1]) })],
  [/^voices?\s+(\d+(?:\.\d+)?)\s*dB(?:\s+(?:over|above)(?:\s+(?:it|the song|the music))?)?(?=$|[\s,;|])/i, (m) => ({ over_db: Number(m[1]) })],
  [/^cuts?\s+on\s+(?:the\s+)?(bar|beat)s?(?=$|[\s,;|])/i, (m) => ({ cuts: m[1].toLowerCase() })],
  [new RegExp(`^fades?(?:\\s+out)?\\s+(${T})\\s*s${END}`, 'i'), (m) => ({ fade_s: seconds(m[1]) })],
];
const OF_FILM = [
  [/^(\d+(?:\.\d+)?|\d+\/\d+)\s*(?:fps|pictures a second)(?=$|[\s,;|])/i, (m) => ({ fps: m[1] })],
  [/^(\d{3,5})\s*x\s*(\d{3,5})(?=$|[\s,;|])/i, (m) => ({ width: Number(m[1]), height: Number(m[2]) })],
  [/^(upright|wide)(?=$|[\s,;|])/i, (m) => (m[1].toLowerCase() === 'upright' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 })],
  [/^(?:title\s+|called\s+)?["\u201c]([^"\u201d]+)["\u201d]/i, (m) => ({ title: m[1] })],
  [new RegExp(`^(?:(?:length|long|about|for)\\s*:?\\s+)*(${T})\\s*(?:s(?:ec(?:onds?)?)?|min(?:utes?)?)?(?:\\s+long)?${END}`, 'i'), (m) => ({ long_s: /min/i.test(m[0]) ? seconds(m[1]) * 60 : seconds(m[1]) })],
];

const BETWEEN = /^(?:[\s,;:+&]+|(?:and|then|with)\s+(?=(?:hear|silent|fade|dissolve|its|the|own|starts?|ends?|runs?|voices?|big|cuts?)\b))+/i;
// What a stretch of text says, by a table of [pattern, what it means]: { asks, unread }.
function readBy(table, text, extra = null) {
  const asks = {}; const unread = []; let rest = text;
  for (;;) {
    rest = rest.replace(BETWEEN, '').replace(/^[[(]([^\])]*)[\])]/, '$1,').replace(BETWEEN, '');
    if (!rest) break;
    const more = extra?.(rest);
    if (more) { Object.assign(asks, more.asks); rest = more.rest; continue; }
    let hit = null;
    for (const [re, of] of table) { const m = re.exec(rest); const said = m && of(m); if (said) { hit = { said, rest: rest.slice(m[0].length) }; break; } }
    if (!hit) { const upTo = /^[^,;]+/.exec(rest)?.[0] ?? rest; unread.push(upTo.trim()); rest = rest.slice(upTo.length); continue; }
    if (hit.said.crop) asks.crop = { ...asks.crop, ...hit.said.crop }; else Object.assign(asks, hit.said);
    rest = hit.rest;
  }
  return { asks, unread };
}
function landing(rest) {
  const end = /^(?:ends?|stops?|goes out)\s+with\s+(?:the\s+|its\s+)?(?:song|music|last chord)(?=$|[\s,;|])/i.exec(rest); if (end) return { asks: { land: { edge: 'out', on: { place: 'end' } } }, rest: rest.slice(end[0].length) };
  const m = LANDS.exec(rest);
  if (!m) return null;
  const at = placeAt(rest.slice(m[0].length));
  // "starts at 8" may be a second of the clip: only a second of the clip is "at" one of the film.
  if (!at || (/^at$/i.test(m[3]) && m[1] === undefined)) return null;
  const edge = /^end/i.test(m[2] ?? '') ? 'out' : 'in';
  return { asks: { land: { ...(m[1] === undefined ? { edge } : { at_s: seconds(m[1]) }), on: at.on } }, rest: at.rest };
}

// The clip a line begins with, and what is left of the line. names: a Map of every name a file goes by to the file, or to a
// list of files where the name is of several (namesOf in lay-know.mjs).
const LONGEST_NAME = new WeakMap(); // names -> letters of the longest
// A name as it is looked up: a Mac writes the accents in the names of files as letters of their own, and who types them does not.
export const nameKey = (name) => String(name).normalize('NFC').trim().toLowerCase();
function clipAt(text, names) {
  const quoted = /^["\u201c]([^"\u201d]+)["\u201d]\s*(?=[,;]|$)/.exec(text);
  if (quoted && names.has(nameKey(quoted[1]))) return { name: quoted[1].trim(), rest: text.slice(quoted[0].length) };
  // The longest name it begins with, so that the comma after it may be left out, and one may be in it.
  const words = text.split(/(\s+|[,;])/); if (!LONGEST_NAME.has(names)) { let most = 0; for (const k of names.keys()) most = Math.max(most, k.normalize('NFD').length); LONGEST_NAME.set(names, most); }
  let most = 1; for (let long = words[0].length; most < words.length && long <= LONGEST_NAME.get(names) + 1; most++) long += words[most].length; // no name is longer: a line of a thousand words is not tried a thousand times
  for (let n = most; n > 0; n--) { const name = words.slice(0, n).join('').trim().replace(/^(?![VAM]\d+[a-z]?:$)(.+):$/i, '$1'); if (name && names.has(nameKey(name))) return { name, rest: text.slice(words.slice(0, n).join('').length) }; }
  return { name: words[0], rest: text.slice(words[0].length), unknown: true };
}

export const LINE_IS = 'A line is: the clip (its name, or its number as #358), what of it, how | why. Of it: 3-9, from 3, has 5.5, "first words" ... "last words". Length: 2 bars, 4 beats, 3 s, long, short. Landing: 5 on big, starts on stop, ends on 0:52. Sound: hear, silent, 12 dB over, 1 s early, runs on 1 s. Also: dissolve, fade 2 s, speed 50, closer 120, fit, keep left, crop bottom 12.';
export const CHANGE_IS = 'A change is: V5: what is new in it | why; after V5: a new line; before V5: a new line; drop V5; move V5 after V8.';
export const WISH_IS = 'Of a cut they have seen: a shot is V5, Monday V5, 0:26 or 0:26 of cut-1. Then: half as long, 1.5 s shorter, a bit longer, longer again, as in cut-1, no music. Also: back 0:26 of cut-1; keep 0:40-1:10; Monday on the beat; film at most 4:20, Monday 5 s shorter; last words "..."; by its time: a new line.';
const SHOT_ID = String.raw`[A-Za-z]{1,3}\d+[a-z]?`;

// text: { lines, parts, problems }. Each line { n, kind, text, part, clip, asks, why }, kind one of film, song, shot, hear, fits,
// gap, change, after, before, drop, move. parts: the headings in order. problems: [{ line, text }].
const LONGEST = 2000; // letters of one line
const LEAD = new RegExp(String.raw`^(?:(?:song|music|hear)\s*[:,]?\s+|(?:(?:after|before)\s+)?${SHOT_ID}\s*:\s*)?`, 'i'); // what may stand before the name of a file
export function readStory(text, names) {
  const lines = []; const parts = []; const problems = []; let part = null;
  const wrong = (n, say) => problems.push({ line: n, text: say });
  String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
    const n = i + 1; const line = raw.replace(/\s+/g, ' ').trim().replace(/^(?:\d+[.)]|[-*\u2022]) (?=\S)/, '');
    if (!line || /^(?:\/\/|```)/.test(line)) return;
    // A line of a hundred thousand letters takes minutes to read, and all of cut0 would wait for it.
    if (line.length > LONGEST) { wrong(n, `It is ${line.length} letters long, and a line is at most ${LONGEST}: one shot on each line.`); return; }
    // "#358 3-9" is the clip with that number. A name of a part has a space after its #.
    const head = /^#\d+(?=$|[\s,;|])/.test(line) ? null : /^#+\s*(.+?)\s*:?$/.exec(line) ?? /^(?:part|chapter)(?:\s*\d+)?\s*[:.\u2013-]\s*([^,|]+?)\s*:?$/i.exec(line) ?? /^\[([^\],|]+)\]$/.exec(line) ?? /^\*\*([^*]+?):?\*\*:?$/.exec(line) ?? /^([^,|"]+):$/.exec(line);
    if (head) { part = head[1].trim(); if (!parts.includes(part)) parts.push(part); return; }
    // Without a bar, a dash before words may stand for it; one in the name of the file ("Artist - Title.mp3") does not.
    const lead = LEAD.exec(line)[0].length; const own = clipAt(line.slice(lead), names); const past = own.unknown ? 0 : line.slice(0, line.length - own.rest.length).trimEnd().length;
    const cut = line.includes('|') ? null : /^((?:[^"\u201c\u201e]|["\u201c\u201e][^"\u201d]*["\u201d])*?) (?:-|\u2013|\u2014|\/\/) (?=\p{L})(.+)$/u.exec(line.slice(past)); const dash = cut && [cut[0], line.slice(0, past) + cut[1], cut[2]];
    const bar = line.indexOf('|'); const [said, why] = dash ? [dash[1].trim(), dash[2].trim()] : bar < 0 ? [line, null] : [line.slice(0, bar).trim(), line.slice(bar + 1).trim() || null];
    const add = (x) => lines.push({ n, text: line, part, why, ...x });
    // The song under what comes next, or what is true of the whole film.
    const song = /^(?:song|music)\s*[:,]?\s+/i.exec(said); const film = /^film\s*[:,]?\s+/i.exec(said);
    if (/^no (?:song|music)$/i.test(said)) { add({ kind: 'song', clip: null, asks: {} }); return; }
    if (film) { const r = readBy(OF_FILM, said.slice(film[0].length)); r.unread.forEach((x) => wrong(n, `cut0 does not know what "${x}" says of the film. It reads: 90 s, 25 fps, 1920x1080, upright, title "...".`)); add({ kind: 'film', asks: r.asks }); return; }
    if (song) {
      const of = said.slice(song[0].length); const bare = readBy(OF_SONG, of); // "song at -3 dB" is of the song that is there
      const at = bare.unread.length ? clipAt(of, names) : { name: null, rest: of }; if (at.unknown) { wrong(n, `There is no song "${/^[^,;]+/.exec(of)?.[0].trim()}".`); return; }
      const r = at.name ? readBy(OF_SONG, at.rest) : bare; r.unread.forEach((x) => wrong(n, `cut0 does not know what "${x}" says of the song. It reads: 90 s, big at 52 s, from 12 s, ends with the song, fade 3 s, at -3 dB, voices 12 dB over it, cuts on bars.`));
      add({ kind: 'song', clip: at.name, asks: r.asks }); return;
    }
    const drop = new RegExp(`^(?:drop|remove|take out|delete)\\s+(${SHOT_ID}(?:\\s*,\\s*${SHOT_ID})*)$`, 'i').exec(said);
    if (drop) { drop[1].split(/\s*,\s*/).forEach((id) => add({ kind: 'drop', id })); return; }
    const move = new RegExp(`^move\\s+(${SHOT_ID})\\s+(after|before)\\s+(${SHOT_ID})$`, 'i').exec(said);
    if (move) { add({ kind: 'move', id: move[1], where: move[2].toLowerCase(), by: move[3] }); return; }
    const named = new RegExp(`^(?:(after|before)\\s+)?(${SHOT_ID})\\s*:\\s*`, 'i').exec(said);
    const change = named && !names.has(nameKey(named[2])) ? named : null; // MVI_0431: is a clip
    let of = change ? said.slice(change[0].length) : said; let kind = 'shot';
    const extra = change ? { to: change[1] ? change[1].toLowerCase() : 'it', id: change[2] } : {};
    const hear = /^(?:hear|voice)\s*[:,]?\s+(?=\S)/i.exec(of);
    // "V5: hear" asks it of the shot; "hear MVI_0431, ..." is a sound of its own over the shots that come.
    if (hear && !clipAt(of.slice(hear[0].length), names).unknown) { kind = 'hear'; of = of.slice(hear[0].length); }
    if (/^(?:\?|what fits)/i.test(of)) { const r = readBy(SAID, of.replace(/^(?:\?|what fits(?: here)?)/i, ''), landing); add({ kind: 'fits', asks: r.asks, ...(r.unread.length ? { why: [...r.unread, why].filter(Boolean).join(', ') } : {}), ...extra }); return; } // what is wanted there may be said in words
    if (/^(?:titles?|text|captions?)(?=$|[\s,;:])/i.test(of) && !names.has(nameKey(/^[^\s,;:]+/.exec(of)[0]))) { wrong(n, 'Words on the picture are not made here: make them as a movie and name it in PIECES.tsv. "black, 3 s" holds the place for it.'); return; }
    if (/^black(?=$|[\s,;])/i.test(of)) { const r = readBy(SAID, of.slice(5), landing); r.unread.forEach((x) => wrong(n, `cut0 does not understand "${x}".`)); add({ kind: 'gap', asks: r.asks, ...extra }); return; }
    let at = clipAt(of, names);
    if (at.unknown) {
      // Of a shot that is there only what is new is said, so no clip is named.
      if (change && !change[1]) at = { name: null, rest: of };
      else { wrong(n, `There is no clip "${at.name}".`); return; }
    }
    const r = readBy(SAID, at.rest, landing);
    // A line of a change with one word that is neither a clip nor a wish: the clip is what is meant.
    r.unread.forEach((x) => wrong(n, change && !at.name && x === r.unread[0] ? `cut0 knows no clip and no wish "${x}".` : `cut0 does not understand "${x}".`));
    if (kind === 'hear' && !r.asks.words && r.asks.from_s === undefined && r.asks.has_s === undefined) wrong(n, 'Say which words of it are heard, or which seconds.');
    add({ kind, clip: at.name, asks: r.asks, ...extra });
  });
  return { lines, parts, problems };
}

// ---------- and back into words ----------

const t2 = (x) => String(Math.round(x * 100) / 100); const q = (t) => `"${String(t).replace(/["\u201c\u201d\u201e]/g, "'")}"`;
const tellOn = (on) => (on.film_s !== undefined ? `film ${t2(on.film_s)}` : on.song_s !== undefined ? `song ${t2(on.song_s)}` : `${on.nth === undefined ? '' : `the ${['first', 'second', 'third'][on.nth] ?? 'last'} `}${on.place}`);
export function tellSong(clip, a = {}) {
  return [clip, a.long_s !== undefined && `${t2(a.long_s)} s`, a.big_s !== undefined && `big at ${t2(a.big_s)} s`, a.from_s !== undefined && `from ${t2(a.from_s)}`, a.own_end && 'ends with the song', a.level_db !== undefined && `at ${a.level_db} dB`, a.over_db !== undefined && `voices ${a.over_db} dB`, a.cuts && `cuts on ${a.cuts}s`, a.fade_s !== undefined && `fade ${t2(a.fade_s)} s`].filter(Boolean).join(', ');
}
// A line that says these asks: what readStory reads from it is the same again. For a row that was changed by hand, and for one
// of which a part was said anew.
export function tellLine({ kind = 'shot', clip = null, asks: a = {}, why = null }) {
  const w = a.words; const on = a.land && tellOn(a.land.on); const of = [
    w && (w.last ? `${q(w.first)} ... ${q(w.last)}` : w.first ? q(`${w.first} ...`) : q(w.all)),
    a.from_s !== undefined && a.to_s !== undefined ? `${t2(a.from_s)}-${t2(a.to_s)}` : a.from_s !== undefined ? `from ${t2(a.from_s)}` : a.to_s !== undefined ? `to ${t2(a.to_s)}` : null,
    a.has_s !== undefined && `has ${t2(a.has_s)}`, a.long && (a.long.share ? (a.long.share > 1 ? 'long' : 'short') : a.long.s ? `${t2(a.long.s)} s` : a.long.bars ? `${a.long.bars} bars` : `${a.long.beats} beats`),
    a.land && (a.land.at_s !== undefined ? `${t2(a.land.at_s)} on ${on}` : `${a.land.edge === 'out' ? 'ends' : 'starts'} on ${on}`),
    a.hear === true && (a.hear_db === undefined ? 'hear' : `hear at ${a.hear_db} dB`), a.hear === false && 'silent', a.over_db !== undefined && `${a.over_db} dB over`, a.early_s && `${t2(a.early_s)} s early`, a.late_s && `runs on ${t2(a.late_s)} s`,
    a.speed && a.speed !== 100 && `speed ${a.speed}`, a.scale && a.scale > 100 && `closer ${a.scale}`, a.framing === 'fit' && 'fit', a.keep && `keep ${a.keep}`, ...Object.entries(a.crop ?? {}).map(([k, v]) => `crop ${{ l: 'left', r: 'right', t: 'top', b: 'bottom' }[k]} ${v}`),
    a.into && [a.into.kind, a.into.frames ? `${a.into.frames} frames` : a.into.s ? `${t2(a.into.s)} s` : a.into.beats ? `${a.into.beats} beats` : null].filter(Boolean).join(' '),
  ].filter(Boolean);
  return `${[...(kind === 'gap' ? ['black'] : kind === 'fits' ? ['?'] : [`${kind === 'hear' ? 'hear ' : ''}${clip}`]), ...of].join(', ')}${why ? ` | ${why}` : ''}`;
}
