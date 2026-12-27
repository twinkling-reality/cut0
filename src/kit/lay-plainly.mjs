// The ordinary ways to say what is new in a cut, turned into the one that lay-wishes.mjs reads: "cut V5 in half" is "V5: half as long",
// "replace 0:26 with IMG_2133, 4-7" is "0:26: IMG_2133, 4-7", "make the film no longer than 4:20" is "film at most 4:20". It knows words and
// no film: whether something is the name of a shot, a clip or a part it asks. What it does not know it leaves as it is, and it never
// adds anything that was not said.

const N = String.raw`(?:\d+(?:\.\d+)?|half an?|an?|one|two|three|four|five|six)`;
const UNIT = String.raw`(?:s(?:ec(?:ond)?s?)?|beats?|bars?|%|percent)`;
const LONG = String.raw`(?:about\s+|around\s+)?${N}\s*${UNIT}`;
const FILM_S = String.raw`\d+:\d{2}(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:s(?:ec(?:ond)?s?)?|min(?:utes?)?)`;
const FILM = String.raw`(?:(?:limit\s+(?=the\s+(?:film|movie|length)))?(?:the\s+)?(?:whole\s+|entire\s+|total\s+)?(?:film|movie|video|thing|running time|runtime|total(?: length)?|length(?:\s+of\s+the\s+(?:film|movie))?)(?:\s+length)?)`;
const LITTLE = String.raw`(?:just\s+)?(?:a\s+(?:tiny\s+|little\s+)?(?:bit|little|touch)|slightly|a\s+little)`;
const SHORTER = 'shorten|trim(?: down)?|tighten|cut(?: down)?|reduce';
const LONGER = 'lengthen|extend|stretch|prolong|hold';
const SET = 'make|set|change|turn|let|have|give|get';
const AS_WAS = String.raw`(?:cut|version)[ -]?\d+|(?:the\s+)?(?:first|last)\s+(?:cut|version)`;
const OUT = 'drop|remove|delete|take out|cut out|leave out|throw out|get rid of|lose|kill|skip|omit|without';
const PUT = 'have|put in|bring in|bring|put|add|insert|place|include|use|show|play|get|slip|fit|squeeze|slot';
const MOVE = 'move|shift|put|place|bring';
const INSTEAD = 'replace|swap|exchange|switch|substitute|change';
const BACK = 'restore|bring back|put back|give back|revert|reset|undo';
const SHARE = String.raw`(?:${LONG}|a\s+(?:third|quarter|half)|half)`;
const verb = (words) => new RegExp(`^(?:${words})\\s+`, 'i'); const ALL = [OUT, BACK, SHORTER, LONGER, PUT, INSTEAD, SET, MOVE].join('|');
const ON_ITS_DAY = /[\s,]*\b(?:(?:where|when)\s+it\s+(?:belongs|goes|was\s+(?:filmed|shot|taken))(?:\s+(?:by|in)\s+(?:its\s+|the\s+)?(?:date|time|day|order))?|(?:in\s+)?(?:on|by|at|in)\s+(?:its|the)\s+(?:own\s+|right\s+)?(?:day|date|time(?:\s+of\s+(?:the\s+)?day)?)(?:\s+and\s+time)?|in\s+(?:the\s+)?order\s+of\s+time)\b/i;

const AND_ALSO = /\s+and\s+(?:with\s+)?(?=(?:no|without)\s+(?:music|song)\b|(?:half|twice|closer|louder|softer|quieter|longer|shorter|as\s+in|slow\s+motion|silent)\b|a\s+(?:bit|little|third|quarter)\b|\d)/i;

// said: the line without what comes after its bar. shot(text): { say, rest } of the shot a text begins with; clip(text): { name, rest, there } of the clip, there where the film has it
// in one place; part(text): the name of the part it is; alone: no line of the text is one of a first cut. The line as lay-wishes.mjs reads it, or the same back.
export function plainly(said, { shot, clip, part, alone }) {
  // What stands in quotation marks is no wish.
  const kept = [];
  const t = said.replace(/["\u201c\u201e][^"\u201c\u201d\u201e]*["\u201d\u201c]/g, (x) => `\u0001${kept.push(x) - 1}\u0002`);
  const full = (x) => x.replace(/\u0001(\d+)\u0002/g, (_, i) => kept[i]);
  const hide = (x) => x.replace(/["\u201c\u201e][^"\u201c\u201d\u201e]*["\u201d\u201c]/g, (q) => (kept.includes(q) ? `\u0001${kept.indexOf(q)}\u0002` : q));
  const ahead = (x) => { const a = shot(full(x)); return a ? { say: hide(a.say), rest: hide(a.rest).replace(/^\s*[:,]?\s*/, '') } : null; };
  const isShot = (x) => { const a = ahead(x); return !!a && !a.rest; };
  const clipAt = (x) => { const c = clip(full(x)); return c ? { ...c, rest: hide(c.rest) } : null; };
  const isClip = (x) => { const c = clipAt(x); return !!c && /^\s*(?:$|[,;:|])/.test(c.rest); };
  // "V5 and V6", "V3, V5 and Monday": each a shot, a stretch or a part.
  const some = (y) => { const x = y.replace(/^(?:everything|all(?:\s+(?:the\s+)?(?:shots|pictures))?)\s+(?=from\s)/i, '').replace(/^from\s+(?=.*\s(?:to|until)\s)/i, '').replace(/^(?:the\s+)?(?:shots|pictures)\s+(?:from\s+)?/i, ''); const list = x.split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s*[&+]\s*/).filter(Boolean); return list.length && list.every((y) => part(full(y)) || y.split(/\s+to\s+|\s*[\u2013-]\s*/).every((z) => isShot(z) || /^\d+:\d{2}(?:\.\d+)?(?:\s+(?:of|in)\s+\S+)?$/.test(z))) ? list.join(', ') : null; };
  const place = (x) => {
    const m = /^(?:goes\s+|comes\s+|stands\s+)?(?:to\s+|at\s+|as\s+)?(?:be\s+)?(?:the\s+)?(?:very\s+)?(first|last|end|start|beginning|front)(?:\s+(?:one|shot|picture))?(?:\s+(?:of|in)\s+(.+))?$/i.exec(x);
    if (m) { const of = m[2] && !/^(?:the\s+)?(?:film|movie|cut)$/i.test(m[2]) ? part(full(m[2])) : ''; return of === null || of === undefined ? null : `${/^(?:last|end)$/i.test(m[1]) ? 'after' : 'before'} ${of ? `${of} ` : ''}${/^(?:last|end)$/i.test(m[1]) ? 'last' : 'first'} shot`; }
    const by = /^(?:goes\s+|comes\s+|to\s+)?(?:right\s+|just\s+|directly\s+|straight\s+)?(after|before|behind|in front of)\s+(.+)$/i.exec(x);
    if (!by) return null;
    const a = ahead(by[2]);
    return a && !a.rest ? `${/^(?:after|behind)$/i.test(by[1]) ? 'after' : 'before'} ${a.say}` : null;
  };
  // A clip that is new, and where it goes: "IMG_2133 after V5, 3 s" is "after V5: IMG_2133, 3 s".
  const fresh = (x, adds, whole = false) => {
    const of = new RegExp(`^(?:(${LONG})\\s+of|(?:a|the|one)\\s+(?:new\\s+)?(?:shot|clip|picture|bit|piece)(?:\\s+(?:of|from))?)\\s+(.+)$`, 'i').exec(x);
    if (of && clipAt(of[2])) { const c = clipAt(of[2]); return fresh(`${c.name}${of[1] ? `, ${of[1]}` : ''}${c.rest.replace(/^(?=[^\s,])/, ' ')}`, adds, whole); }
    const c = clipAt(x);
    if (!c) return null;
    const rest = c.rest.replace(/^\s*[:,]?\s*/, '').replace(/^(?:there|here|(?:should\s+|must\s+)?(?:comes?|stands?|goes?|go))\s+(?=(?:right |just |directly )?(?:instead|in (?:the )?place|after|before|between|behind|where)\b)/i, '').replace(/^in\s+(?=(?:right |just |directly |straight )?(?:after|before|between|behind|on|at|by|where)\b)/i, '');
    const name = c.name;
    const line = (more) => [name, more.replace(/^[\s,;]+|[\s,;]+$/g, '').replace(/^(?:for\s+)/i, '')].filter(Boolean).join(', ');
    const day = ON_ITS_DAY.exec(rest);
    if (day) return `by its time: ${line(`${rest.slice(0, day.index).replace(/\s*[:,]?\s*\b(?:and\s+)?(?:it\s+)?(?:put|place|add|insert|sort|goes|belongs)(?:\s+(?:it|that))?(?:\s+in)?\s*$/i, '')}, ${rest.slice(day.index + day[0].length).replace(/^\s*[:,]?\s*/, '')}`.replace(/^in\s*,/i, ','))}`;
    const into = /^(.*?)[\s,]*\b(?:somewhere\s+|anywhere\s+)?(?:in|into|to|on)\s+([^,]+?)(?:\s+somewhere)?\s*(?:,\s*(.*))?$/i.exec(rest);
    if (into && part(full(into[2]))) return `in ${part(full(into[2]))}: ${line(`${into[1]}, ${into[3] ?? ''}`)}`;
    const instead = /^(.*?)[\s,]*\b(?:instead of|in (?:the )?place of|over(?=\s))\s+(.+)$/i.exec(rest);
    if (instead) { const a = ahead(instead[2].replace(/^(?:what(?:\s+is|'s)|the\s+(?:one|shot|picture))\s+(?:seen\s+|there\s+)?(?=at\s)/i, '').replace(/^at\s+(?=\d+:\d)/i, '')); if (a) return `${a.say}: ${line(`${instead[1]}, ${a.rest}`)}`; }
    const next = /^(.*?)[\s,]*\bbetween\s+(.+?)\s+and\s+(?:the\s+(?:next|one after(?:\s+it)?)(?:\s+(?:one|shot|picture))?|what\s+(?:follows|comes\s+(?:next|after(?:\s+it)?)))\s*(?:,\s*(.*))?$/i.exec(rest);
    if (next && isShot(next[2])) return `after ${ahead(next[2]).say}: ${line(`${next[1]}, ${next[3] ?? ''}`)}`;
    const amid = /^(.*?)[\s,]*\bbetween\s+(.+?)\s+and\s+(.+)$/i.exec(rest);
    if (amid && isShot(amid[2])) { const b = ahead(amid[3]); if (b) return `between ${ahead(amid[2]).say} and ${b.say}: ${line(`${amid[1]}, ${b.rest}`)}`; }
    const where = /^(.*?)[\s,]*\bwhere\s+(.+?)\s+(?:is|stands|was)(?:\s+now)?\s*(?:,\s*(.*))?$/i.exec(rest);
    if (where && isShot(where[2])) return `${ahead(where[2]).say}: ${line(`${where[1]}, ${where[3] ?? ''}`)}`;
    const forIt = /^(.*?)[\s,]*\bfor\s+(.+)$/i.exec(rest);
    if (forIt && !new RegExp(`^${LONG}\\b`, 'i').test(forIt[2]) && isShot(forIt[2])) return `${ahead(forIt[2]).say}: ${line(forIt[1])}`;
    const there = /^(.*?)[\s,]*\bat\s+(.+?)\s+instead$/i.exec(rest); if (there && isShot(there[2])) return `${ahead(there[2]).say}: ${line(there[1])}`;
    // The place may come first or last, with what of the clip is played on the other side of it.
    const by = /^(.*?)[\s,]*\b(?:right\s+|just\s+|directly\s+|straight\s+)?(after|before|behind|in front of)\s+(.+)$/i.exec(rest);
    if (by) { const a = ahead(by[3]); if (a) { if (!adds && c.there && !by[1] && !a.rest) return `move ${name} ${/^(?:after|behind)$/i.test(by[2]) ? 'after' : 'before'} ${a.say}`; return `${/^(?:after|behind)$/i.test(by[2]) ? 'after' : 'before'} ${a.say}: ${line(`${by[1]}, ${a.rest}`)}`; } }
    // In a line of a first cut "8 at the end" is a place of the song.
    const end = !whole && /^(.*?)[\s,]*\b(?:at|to)\s+(?:the\s+)?(?:very\s+)?(end|start|beginning)(?:\s+of\s+([^,]+?))?\s*(?:,\s*(.*))?$/i.exec(rest);
    if (end) { const at = place(`${end[2]}${end[3] ? ` of ${end[3]}` : ''}`); if (at) return !adds && c.there && !end[1] && !end[4] ? `move ${name} ${at}` : `${at}: ${line(`${end[1]}, ${end[4] ?? ''}`)}`; }
    return null;
  };
  // What is said after a shot: "should be 1 s longer", "to 2 s", "like in cut-1", "first".
  const what = (say, given, done = false) => {
    let r = given.replace(/^\s*(?:->|=>|\u2192|=|[\u2013-](?=\s))\s*/, '').replace(new RegExp(`^(${N})\\s+(more|less)\\s+(${UNIT})$`, 'i'), (_, n, m, u) => `${n} ${u} ${/^m/i.test(m) ? 'longer' : 'shorter'}`).replace(/^(?:should|must|shall|has to|needs to|have to|need to|is to|could|may|can|ought to|wants? to)\s+/i, '').replace(/^(?:only\s+)?(?:be|is|stand|stands|run|runs|last(?!\s+(?:in|of|one|shot|picture)\b)|lasts|play|plays)\s+(?:for\s+|on for\s+|at\s+)?/i, '');
    if (!r) return null;
    let m;
    r = r.replace(new RegExp(`^(?:over|gone|done|finished)\\s+(?:after|in)\\s+(?=${LONG}$)`, 'i'), '').replace(/^with\s+(.+?)\s+instead(?=$|\s*,)/i, 'with $1').replace(/^(?:begins?|starts?)\s+(earlier|later|sooner)\s+by\s+(.+)$/i, 'start $2 $1');
    if ((m = /^from\s+(\d+(?:\.\d+)?)\s*(?:s(?:ec(?:onds?)?)?)?\s+on(?:wards?)?\s*,\s*(?:for\s+)?(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?(?:\s+(?:long|of it))?$/i.exec(r))) return `${say}: ${m[1]}-${Math.round((Number(m[1]) + Number(m[2])) * 1000) / 1000}`;
    if ((m = new RegExp(`^(${LONG})\\s*,\\s*(?:from\\s+)?(?:the|its)\\s+(start|beginning|end)(?:\\s+of\\s+it)?$|^keep\\s+(?:only\\s+)?(?:the|its)\\s+(start|beginning|end)\\s*,\\s*(${LONG})$`, 'i').exec(r))) return /^end$/i.test(m[2] ?? m[3]) ? `${say}: the last ${m[1] ?? m[4]}` : `${say}: ${m[1] ?? m[4]}`;
    if ((m = /^(?:(?:goes|go|moves?|moved|belongs?)\s+(?:over\s+)?(?:to|in|into)|to|into|in)\s+(.+)$/i.exec(r)) && part(full(m[1]))) return `move ${say} to ${part(full(m[1]))}`;
    r = r.replace(/^too\s+(?:long|short)\s*[,;:]\s*(?=\S)/i, '').replace(/^at\s+(half|twice)\s+(?:its\s+|the\s+)?length$/i, '$1 as long').replace(/^(longer|shorter)\s*,\s*by\s+/i, '$1 by ').replace(/^(.+?)\s+(?:is|are|would be|will be)\s+(?:enough|plenty|fine)$/i, '$1').replace(/^breathe?s?\s*[,;:]\s*(?=\S)/i, '').replace(/^breathe?s?$/i, 'a bit longer').replace(new RegExp(`^breathe\\s+(?:${LITTLE}(?:\\s+(?:more|longer))?|more|longer)$`, 'i'), 'a bit longer');
    if (/^too\s+(?:long|short)$/i.test(r)) return `${say}: ${/long$/i.test(r) ? 'shorter' : 'longer'}`;
    if (/^(?:out|away|gone|off|go|goes(?:\s+out)?|not needed|unnecessary|dropped|removed|deleted|cut|drop|remove|delete|cut out|taken? out|leave out)$/i.test(r)) return `drop ${say}`;
    r = r.replace(/^(?:length|duration)\s*[:=]?\s*(?:of\s+|is\s+)?(?=\d)/i, '').replace(/^(?:swap|put|bring)\s+in\s+/i, 'with ').replace(/^(?:(?:change\s+(?:the\s+|its\s+)?)?(?:clip|source|footage|picture)\s*(?:[:=]|to|is)?|change\s+to)\s+/i, (all) => (clipAt(r) ? all : 'with ')).replace(/^(?:make|have|let)\s+it\s+/i, '').replace(new RegExp(`^keep\\s+(?:only\\s+)?(?:the\\s+first\\s+)?(?=${LONG}$)`, 'i'), '');
    if (/^(?:restored?|reverted?|undo|undone)$/i.test(r)) return `back ${say}`;
    if (/^(?:mute|silence|kill|drop)\s+(?:the\s+)?(?:music|song)$|^(?:the\s+)?(?:music|song)\s+(?:is\s+)?(?:off|out|silent|muted?|away)$/i.test(r)) return `${say}: no music`;
    if ((m = new RegExp(`^(?:the\\s+)?(?:same|original)\\s+length(?:\\s+(?:as\\s+)?(?:(?:it\\s+was\\s+)?in\\s+)?(${AS_WAS}))?$`, 'i').exec(r))) return `${say}: as long as in ${m[1] ?? 'the first cut'}`;
    // Its end, or its beginning: of the clip the one or the other is not played.
    if ((m = new RegExp(`^ends?\\s+(${LONG})\\s+(earlier|sooner|later)$`, 'i').exec(r))) return `${say}: ${m[1]} ${/^l/i.test(m[2]) ? 'longer' : 'shorter'}`;
    if ((m = new RegExp(`^(?:(?:cut|trim|take|shave)\\s+)?(${LONG})\\s+(?:off|from|at)\\s+(?:the\\s+|its\\s+)?(end|start|beginning)$|^(?:cut|trim)\\s+(?:the\\s+|its\\s+)?(end|start|beginning)\\s+by\\s+(${LONG})$`, 'i').exec(r)) && !/beat|bar|%|percent/i.test(r)) { const by = m[1] ?? m[4]; return /^end$/i.test(m[2] ?? m[3]) ? `${say}: ${by} shorter` : `${say}: ${by.replace(/^half an?\s/i, '0.5 ').replace(/^(?:an?|one)\s/i, '1 ')} later in its clip, ${by} shorter`; }
    // "is boring, make it shorter": what is said of it is why, and what is to be done comes after it.
    if ((m = /^(?:(?:looks?|feels?|seems?)\s+)?(?:(?:a\s+(?:bit|little)|too|very|quite|so|rather)\s+)?([a-z]+)\s*[,;:]\s*(?:so\s+)?(?:please\s+)?(?:make|let|have|get|put)\s+it\s+(.+)$/i.exec(r)) && !clipAt(r) && !/^(?:black|silent|closer|longer|shorter|louder|softer|slower|faster|hear)$/i.test(m[1])) return what(say, m[2], true) ?? `${say}: ${m[2]}`;
    if ((m = new RegExp(`^((?:[a-z']+\\s+){0,5}[a-z']+)\\s*[,;:]\\s*(?:so\\s+)?(?:please\\s+)?(?:(${OUT}|take|throw|cut|leave|give|trim|hold|${SHORTER}|${LONGER})\\s+it(?:\\s+(.+))?)$`, 'i').exec(r)) && !clipAt(r) && !/^(?:black|silent|closer|longer|shorter|louder|softer|slower|faster|hear|half as long|twice as long|no music)$/i.test(m[1])) { const one = doing(m[2], `${say}${m[3] ? ` ${m[3]}` : ''}`); if (one) return one; }
    if (/^without\s+(?:its|the|any)\s+(?:own\s+)?sounds?$|^(?:its|the)\s+(?:own\s+)?sound\s+(?:off|out|away|muted?)$/i.test(r)) return `${say}: silent`;
    if (/^(?:and\s+)?(?:fades?|goes|go)\s+(?:out\s+)?to\s+black\s+at\s+(?:the|its)\s+end$/i.test(r)) return `${say}: fade to black`;
    if ((m = new RegExp(`^(?:was|is|looked)\\s+(?:much\\s+)?(?:better|nicer|good|right|fine)\\s+in\\s+(${AS_WAS})$`, 'i').exec(r))) return `${say}: as in ${m[1]}`;
    if ((m = /^(?:goes?\s+|comes?\s+|(?:move|push|shift)d?\s+(?:it\s+)?)?(one|two|three|four|five|six|\d+)?\s*(?:shots?\s+|pictures?\s+|places?\s+)?(later|earlier|sooner|further\s+(?:on|back|down|up))(?:\s+by\s+(one|two|three|four|five|six|\d+)(?:\s+(?:shots?|pictures?|places?))?)?$/i.exec(r)) && (m[1] || m[3]) && !(m[1] && m[3])) return `move ${say} ${(m[1] ?? m[3]).toLowerCase()} ${/^(?:later|further\s+(?:on|down))$/i.test(m[2]) ? 'later' : 'earlier'}`;
    if ((m = /^(?:a\s+(?:bit|little)\s+)?(?:slower|faster)\s*[,:]?\s*(?:at\s+|to\s+|by\s+)?(\d+)\s*(?:%|percent)(?:\s+speed)?$/i.exec(r)) && Number(m[1]) >= 10) { const slow = /slower/i.test(r); if (slow === Number(m[1]) < 100 && !/\bby\b/i.test(r)) return `${say}: speed ${m[1]}`; }
    const at = place(r.replace(/^(?:move|moved|put)\s+(?:it\s+)?/i, '').replace(/^(?:earlier|later|sooner|further (?:up|down|back|on))\s*,?\s+(?=(?:right |just )?(?:after|before|behind|in front)\b)/i, ''));
    if (at) return `move ${say} ${at}`;
    if (/^(?:(?:back\s+)?where it was(?:\s+before)?|(?:back\s+)?(?:to\s+)?(?:like|as|how|what)\s+(?:it\s+was\s+)?before)$/i.test(r)) return `back ${say}`;
    if ((m = /^(?:restored?|reverted?|reset|back)?\s*(?:from|to|as in|like in|like|as it was in|as (?:it was )?before in|as|to how it was in|the way it was in|to what it was in)?\s*(?:the\s+)?((?:first|last)\s+(?:cut|version)|(?:cut|version)[ -]?\d+)(?:\s+version)?$/i.exec(r.replace(/^(?:revert(?:ed)?|restored?|reset|go|goes)\s+(?:back\s+)?(?:to|from)\s+/i, 'back to ').replace(/^(?:exactly\s+|just\s+)?the\s+same\s+(?=as\s)|^same\s+(?=as\s)|^(?:exactly|just)\s+(?=(?:as|like)\s)/i, '')))) return `${say}: as in ${m[1]}`;
    if ((m = new RegExp(`^([+\u2212\u2013-]|plus|minus)\\s*(${N})\\s*(${UNIT})$`, 'i').exec(r))) return `${say}: ${m[2]} ${m[3]} ${/^(?:\+|plus)$/i.test(m[1]) ? 'longer' : 'shorter'}`;
    if ((m = new RegExp(`^(?:by|for)\\s+(${LONG})\\s+(longer|shorter)$|^(longer|shorter)\\s+by\\s+(${LONG})$`, 'i').exec(r))) return `${say}: ${m[1] ?? m[4]} ${m[2] ?? m[3]}`;
    // "V5: to 9 s" is a second of its clip.
    if (done && (m = new RegExp(`^(?:down\\s+|up\\s+)?to\\s+(${LONG})(?:\\s+long)?$`, 'i').exec(r))) return `${say}: ${m[1]}`;
    if ((m = /^(?:down\s+)?to\s+(half.*|a\s+(?:third|quarter).*)$/i.exec(r))) return `${say}: ${m[1]}`;
    if ((m = new RegExp(`^${LITTLE}\\s+(longer|shorter|closer)$`, 'i').exec(r))) return `${say}: a bit ${m[1]}`;
    if (/^(?:zoom(?:ed)?\s+in|in\s+closer|a\s+closer\s+(?:look|shot|crop))$/i.test(r)) return `${say}: closer`;
    if (new RegExp(`^zoom(?:ed)?\\s+in\\s+${LITTLE}$`, 'i').test(r)) return `${say}: a bit closer`;
    if ((m = /^(?:(?:with\s+)?(?:another|a different|a new|a better|other|new|different|better)\s+(?:picture|clip|shot|take)\s*[:,(]?\s*(?:from\s+)?|replaced?\s+(?:it\s+)?(?:with|by)\s+|(?:use|show|put|play|with|now)\s+|becomes?\s+|swap(?:ped)?\s+(?:it\s+)?for\s+)(.+)$/i.exec(r)) && clipAt(m[1])) return `${say}: ${m[1].replace(/\)$/, '')}`;
    if ((m = new RegExp(`^(${SHORTER}|${LONGER})(?:\\s+it)?(?=\\s|$)\\s*(.*)$`, 'i').exec(r))) return doing(m[1], `${say}${m[2] ? ` ${m[2]}` : ''}`);
    // Two wishes in one breath.
    const two = r.split(AND_ALSO); if (two.length > 1) return `${say}: ${two.join(', ')}`;
    return r !== given && r !== given.replace(/^\s+/, '') ? `${say}: ${r}` : null;
  };
  // A line that begins with what is to be done.
  const doing = (v, x) => {
    let m; const is = (words) => new RegExp(`^(?:${words})$`, 'i').test(v);
    if (is(OUT) || (is('cut') && some(x))) { if ((m = /^(?:the\s+|any\s+)?(?:music|song)\s+(?:under|at|in|from|with|behind|over|during)\s+(.+)$/i.exec(x)) && isShot(m[1])) return `${m[1]}: no music`; const s = some(x); return s ? `drop ${s}` : null; }
    if ((m = /^(.+?)\s+(?:out|away|off)(?:\s+of\s+(?:the\s+)?(?:film|cut))?$/i.exec(x)) && /^(?:take|leave|throw|cut|keep)$/i.test(v)) { const s = some(m[1]); return s ? `drop ${s}` : null; }
    if ((m = new RegExp(`^${FILM}\\s+(?:down\\s+)?(?:to\\s+|by\\s+)?(?:be\\s+)?(.+)$`, 'i').exec(x)) && is(`${SHORTER}|${SET}|bring|keep`)) return most(m[1], true);
    if ((m = /^(.+?)\s+(?:back\s+)(?:to\s+|as\s+|like\s+)?(?:how\s+|what\s+)?(?:it was\s+)?(?:in\s+|to\s+|from\s+)?((?:cut|version)[ -]?\d+|(?:the\s+)?(?:first|last)\s+(?:cut|version))$/i.exec(x)) && is('bring|put|get|take|give|set|change|turn') && isShot(m[1])) return `back ${m[1]} of ${m[2]}`;
    const a = ahead(x);
    if (is(INSTEAD) && a && (m = /^(?:with|by|for|and|to)\s+(.+)$/i.exec(a.rest))) { if (is('swap|switch|exchange') && /^(?:and|with)\s/i.test(a.rest) && isShot(m[1])) return `swap ${a.say} with ${ahead(m[1]).say}`; if (isClip(m[1]) || (clipAt(m[1]) && !ahead(m[1]))) return `${a.say}: ${m[1]}`; const b = ahead(m[1]); if (b && !b.rest) return `swap ${a.say} with ${b.say}`; if (clipAt(m[1])) return `${a.say}: ${m[1]}`; if (/^(?:with|by|for)\s/i.test(a.rest)) return `${a.say}: ${m[1]}`; }
    if (is(BACK) && a) { m = /^(?:from|of|to|in|as in|as it was in|like in|as it was|to how it was in)\s+(.+)$/i.exec(a.rest); return m ? (is('revert|reset') ? `${a.say}: as in ${m[1]}` : `back ${a.say} of ${m[1]}`) : a.rest ? null : `back ${a.say}`; }
    if (is(PUT)) { const on = /^(.+?)\s+(?:cuts?\s+)?(?:on|to|onto)\s+(?:the\s+)?beats?$/i.exec(x); if (on && (part(full(on[1])) || some(on[1]))) return `${on[1]} on the beat`; const f = fresh(x, is('add|insert|include|use|put in|bring in')); if (f) return f; }
    if (!a) return null;
    if (is(MOVE)) { const at = place(a.rest); if (at) return `move ${a.say} ${at}`; const on = what(a.say, a.rest); if (on?.startsWith('move ')) return on; }
    if (is(SHORTER) || is(LONGER)) {
      const [first, ...more] = a.rest.split(AND_ALSO);
      if (first && more.length) { const one = doing(v, `${a.say} ${first}`); return one ? `${one}, ${more.join(', ')}` : null; }
      const less = is(SHORTER);
      const way = less ? 'shorter' : 'longer';
      if (!a.rest) return `${a.say}: ${way}`;
      if (less && /^(?:by|in|to)?\s*(?:a\s+)?half(?:\s+(?:its|the|of its|of the)?\s*length)?$/i.test(a.rest)) return `${a.say}: half as long`;
      if ((m = new RegExp(`^by\\s+(${LONG}|a\\s+(?:third|quarter))$`, 'i').exec(a.rest))) return `${a.say}: ${m[1]} ${way}`;
      if (new RegExp(`^${LITTLE}$`, 'i').test(a.rest)) return `${a.say}: a bit ${way}`;
      if ((m = new RegExp(`^(?:for\\s+)?(${LONG})(?:\\s+(?:long|more))?$`, 'i').exec(a.rest)) && !less) return `${a.say}: ${m[1]}${/more$/i.test(a.rest) ? ' longer' : ''}`;
      return what(a.say, a.rest, true) ?? `${a.say}: ${a.rest}`;
    }
    if (is(SET)) return a.rest ? what(a.say, a.rest, true) ?? `${a.say}: ${a.rest}` : null;
    return null;
  };
  const most = (y, sure) => { const x = y.replace(/^(?:(?:must|should|may|can|shall|is to|has to|is)\s*)(?:not|never)\s+(?:to\s+)?(?:be\s+|get\s+|run\s+|last\s+)?(?:any\s+)?(?:longer than|more than|over)\s+/i, 'at most '); const m = new RegExp(`^(?:should\\s+be\\s+|must\\s+be\\s+|has\\s+to\\s+be\\s+|is\\s+to\\s+be\\s+|may\\s+be\\s+|can\\s+be\\s+|must\\s+)?(?:(?:is|be|stay|run|last|to)\\s+)?(at most|(?:be\\s+)?(?:no|not) (?:longer|more) than|not over|under|below|max(?:imum)?(?:\\s+of)?|up to|<=?|shorter than|within|down to)?\\s*(${FILM_S})\\s*(at most|or less|or shorter|max(?:imum)?|tops|long)?(?:\\s+(?:in\\s+(?:total|all)|altogether|overall))?$`, 'i').exec(x.replace(/^[:,]\s*/, '')); return m && (sure || m[1] || (m[3] && !/^long$/i.test(m[3]))) ? `film at most ${m[2]}` : null; };

  const line = t.replace(/\b(?:starting|beginning)\s+(?:at|from|with)\s+(?=\d)/i, 'from ').replace(/^(add|insert|append|prepend)\s*:\s*/i, '$1 ').replace(/^(?:(?:please|now|then|also|and|ok(?:ay)?|let'?s|can you|could you|(?:i|we)(?:'d| would) like(?:\s+you)?(?:\s+to)?|i (?:want|need)(?:\s+you)?(?:\s+to)?|can(?=\s.+\sbe\s)|they want(?:\s+to)?|just|(?:i|we|you)(?:'d|\s+would|\s+can|\s+could)(?:\s+(?:rather|just|probably|maybe))?|maybe|perhaps)\s*,?\s+)+/i, '').replace(/^(drop|remove|delete|cut|lose|take)\s+(.+?)\s+(?:entirely|completely|altogether)$/i, '$1 $2').replace(/^(?:don't|do not|never)\s+(?:show|use|play)\s+/i, 'drop ').replace(/^(?:(?:get|bring|put)\s+)?back\s+(?:what|the\s+(?:shot|picture|one)(?:\s+(?:that|which))?)\s+(?:was|stood|is)\s+(?:seen\s+|there\s+)?(?:at\s+)?(?=\d+:\d)/i, 'back ').replace(/(?:\s*,?\s+please)?\s*[.!]?$/i, '').trim();
  let m;
  let out = null;
  const lead = clipAt(line);
  const own = lead && (/^\s*(?:$|[,;|])/.test(lead.rest) || (/^\s*:/.test(lead.rest) && !lead.there)); // a clip, and what of it: a line of its own
  if (own || /^(?:#|song\b|music\b|hear\b|voice\b|black\b|\?|back\b|by its\b|keep\b)/i.test(line)) out = (own && fresh(line, true, true)) || null;
  else if ((m = new RegExp(`^${FILM}\\b\\s*[:,]?\\s*(.+)$`, 'i').exec(line))) out = most(m[1], alone);
  else if (/^(?:at most|no longer than|not longer than|no more than|under|max(?:imum)?|up to|not over)\s/i.test(line)) out = most(line, false);
  if (!out && (m = /^(?:the\s+)?max(?:imum)?\s+(?:length|running time|runtime|duration)\s*(?:is|of|:)?\s*(.+)$/i.exec(line))) out = most(`at most ${m[1]}`, true);
  if (!out && (m = /^(?:end|finish|close|stop)\s+(?:the\s+(?:film|movie)\s+)?(?:with|on)\s+(?:the\s+(?:last\s+)?words?\s+|him saying\s+|her saying\s+)?(\u0001\d+\u0002)$/i.exec(line) ?? /^(?:the\s+)?(?:last|final)\s+(?:(?:spoken|said)\s+)?(?:words?|line|thing(?:\s+(?:said|heard|anybody says|(?:we|they|you|people)\s+hear))?)\s*(?:are|is|should be|must be|have to be|has to be|to be|:|,)?\s*(\u0001\d+\u0002)$/i.exec(line) ?? /^(?:the\s+words?\s+)?(\u0001\d+\u0002)\s*[:,]?\s+(?:(?:comes?|goes|go|is|are|should be|must be|to be|said)\s+)?(?:last|at the (?:very )?end|(?:as )?the (?:last|final) (?:(?:spoken|said) )?(?:words?|line|thing))$/i.exec(line))) out = `last words ${m[1]}`;
  if (!out && (m = new RegExp(`^(?:at most|no longer than|not longer than|no more than|under|max(?:imum)?|up to|not over)\\s+(${FILM_S})\\s+(?:for|in)\\s+(?:the\\s+)?(?:whole\\s+|entire\\s+)?(?:film|movie|video|thing)$`, 'i').exec(line))) out = `film at most ${m[1]}`;
  if (!out && (m = new RegExp(`^(?:(?:i|we|they)\\s+)?(?:liked|preferred|loved)\\s+(.+?)\\s+(?:better\\s+|more\\s+)?(?:as\\s+it\\s+was\\s+)?in\\s+(${AS_WAS})$`, 'i').exec(line)) && isShot(m[1])) out = `${m[1]}: as in ${m[2]}`;
  if (!out && (m = /^(?:bring|put|get|set|take)\s+(.+?)\s+back\s+(?:to\s+)?(?:(?:to\s+)?(?:the\s+way|how|what|as|like)\s+it\s+was)(?:\s+before)?$/i.exec(line)) && isShot(m[1])) out = `back ${m[1]}`;
  if (!out && (m = /^(?:put|set|get|bring|keep|sync(?:hroni[sz]e)?|time|match|align)?\s*(?:(?:all\s+)?(?:the\s+)?cuts?\s+(?:in|of|on)\s+)?(.+?)\s+(?:(?:is\s+|goes\s+)?in\s+time\s+with|(?:cuts?\s+)?(?:to|with|on|onto)(?:\s+(?:the\s+)?beats?\s+of)?)\s+(?:the\s+)?(?:music|song|beats?(?:\s+of\s+the\s+(?:song|music))?|rhythm)$/i.exec(line)) && /^(?:sync|time|match|align)|in\s+time\s+with|\bbeats?\b|rhythm/i.test(line) && (part(full(m[1])) || new RegExp(`^${FILM}$`, 'i').test(m[1]) || some(m[1]))) out = `${new RegExp(`^${FILM}$`, 'i').test(m[1]) ? 'film' : m[1]} on the beat`;
  if (!out && (m = /^(?:let|make|have)\s+(\u0001\d+\u0002)\s+(?:be\s+)?(?:the\s+)?last(?:\s+words?|\s+line|\s+thing(?:\s+said)?)?$/i.exec(line))) out = `last words ${m[1]}`;
  if (!out && (m = /^(?:nobody|no ?one|nothing)\s+(?:(?:talks|speaks|says anything|is said|said|is heard|more)\s+)?after\s+(\u0001\d+\u0002)$/i.exec(line))) out = `last words ${m[1]}`;
  if (!out && (m = /^(end|finish|close|begin|start|open)\s+(?:the\s+(?:film|movie)\s+)?(?:with|on)\s+(.+)$/i.exec(line)) && isShot(m[2])) out = `move ${m[2]} ${/^[efc]/i.test(m[1]) ? 'after last shot' : 'before first shot'}`;
  if (!out && (m = /^(.+?)\s+(begins?|starts?|opens?|ends?|closes?|finishes|stops?)\s+(?:with|on)\s+(.+)$/i.exec(line)) && part(full(m[1]))) { const at = `${/^[bso]/i.test(m[2]) && !/^stop/i.test(m[2]) ? 'before' : 'after'} ${part(full(m[1]))} ${/^[bso]/i.test(m[2]) && !/^stop/i.test(m[2]) ? 'first' : 'last'} shot`; if (isShot(m[3])) out = `move ${m[3]} ${at}`; else if (clipAt(m[3])) out = `${at}: ${m[3]}`; }
  if (!out && (m = /^(?:the\s+)?(?:music|song)\s+(?:(?:down|quieter|softer|lower)\s+)?(?:under|behind|during)\s+(.+?)(?:\s+(?:is\s+|should be\s+)?(?:down|quieter|softer|lower))?$/i.exec(line)) && /(?:down|quieter|softer|lower)/i.test(line) && isShot(m[1])) out = `music down under ${m[1]}`;
  if (!out && (m = /^(?:(?:no|without(?:\s+any)?|silence|mute|turn off|stop|cut)\s+(?:the\s+)?(?:music|song)|(?:turn|take|cut|leave)\s+(?:the\s+)?(?:music|song)\s+(?:off|out|away)|(?:the\s+)?(?:music|song)\s+(?:is\s+|goes\s+)?(?:off|out|away|silent))\s+(?:under|at|in|with|behind|during|from)\s+(.+)$/i.exec(line)) && isShot(m[1])) out = `${m[1]}: no music`;
  if (!out && (m = /^(?:the\s+)?(?:music|song)\s+(?:should\s+|must\s+|has\s+to\s+|is\s+to\s+)?(?:stops?|pauses?|goes\s+silent|be\s+(?:off|silent))\s+(?:under|at|during|behind|while|when)\s+(.+)$/i.exec(line) ?? /^(?:(?:no|silence|stop|mute|pause)\s+(?:the\s+)?(?:music|song))\s+(?:while|when|where|as\s+long\s+as)\s+(.+)$/i.exec(line))) { const x = m[1].replace(/\s+(?:is|are)\s+(?:on|seen|shown|there|playing|said|spoken|heard)$|\s+plays$/i, '').replace(/^(?:they|he|she|we|you|somebody|someone|i)\s+says?\s+/i, ''); if (isShot(x)) out = `${x}: no music`; }
  if (!out && (m = /^(?:mute|silence)\s+(.+)$/i.exec(line)) && isShot(m[1])) out = `${m[1]}: silent`;
  if (!out && (m = /^(?:crop|zoom(?:\s+in)?(?:\s+on)?|go)\s+(?:in\s+)?(?:on\s+)?(.+?)(?:\s+(?:in|closer))?$/i.exec(line)) && isShot(m[1])) out = `${m[1]}: closer`;
  if (!out && (m = new RegExp(`^(?:shave|take|trim|cut|knock|lose|drop)\\s+(${LONG}|half)\\s+(?:off|from|out of)\\s+(.+)$`, 'i').exec(line)) && isShot(m[2])) out = /half$/i.test(m[1]) ? `${m[2]}: half as long` : `${m[2]}: ${m[1]} shorter`;
  if (!out && (m = new RegExp(`^(?:add|give)\\s+(${LONG})\\s+(?:more\\s+)?to\\s+(.+)$`, 'i').exec(line)) && isShot(m[2])) out = `${m[2]}: ${m[1]} longer`;
  if (!out && (m = /^(halve|double)\s+(?:the\s+length\s+of\s+)?(.+)$/i.exec(line)) && isShot(m[2])) out = `${m[2]}: ${/^h/i.test(m[1]) ? 'half' : 'twice'} as long`;
  if (!out && (m = /^(?:go\s+)?back\s+to\s+(.+?)\s+(?:for|at|with)\s+(.+)$/i.exec(line)) && isShot(m[2])) out = `${m[2]}: as in ${m[1]}`;
  if (!out && (m = /^(?:(?:quiet(?:en)?|lower|soften|turn down|duck)\s+(?:down\s+)?|less\s+(?:of\s+)?)(?:the\s+)?(?:music|song)\s+(?:under|at|in|behind|during)\s+(.+)$/i.exec(line)) && isShot(m[1])) out = `music down under ${m[1]}`;
  if (!out && (m = /^(?:the\s+)?(?:music|song)\s+(?:is\s+|goes\s+)?(?:off|out|away|silent)\s+(?:while|when|where)\s+(.+)$/i.exec(line)) && isShot(m[1])) out = `${m[1]}: no music`;
  if (!out && (m = /^(?:we|i|you|they)\s+(?:don't|do not|no longer)\s+(?:need|want|like)\s+(.+?)(?:\s+any\s?more)?$/i.exec(line))) { const s = some(m[1]); if (s) out = `drop ${s}`; }
  if (!out && (m = /^(.+?)\s+and\s+(.+?)\s+(?:(?:should\s+|must\s+)?(?:swap|change|switch|trade)(?:\s+(?:places|places with each other|over|round|around))?|the other way (?:round|around))$/i.exec(line)) && isShot(m[1]) && isShot(m[2])) out = `swap ${m[1]} with ${m[2]}`;
  if (!out && (m = new RegExp(`^(${N})\\s+(?:more\\s+)?(${UNIT})\\s+(?:(more|less)\\s+)?(?:for|of|on)\\s+(.+)$`, 'i').exec(line)) && (m[3] || /\bmore\s/i.test(line)) && isShot(m[4])) out = `${m[4]}: ${m[1]} ${m[2]} ${/^less$/i.test(m[3] ?? '') ? 'shorter' : 'longer'}`;
  if (!out && (m = /^crop\s+(.+?)\s+(?:tighter|in)$/i.exec(line)) && isShot(m[1])) out = `${m[1]}: closer`;
  if (!out && (m = /^(?:(?:slow|speed)\s+(?:(?:down|up)\s+)?|play\s+|run\s+)(.+?)\s+(?:(?:down|up)\s+)?(?:to|at)\s+(\d+)\s*(?:%|percent)(?:\s+speed)?$/i.exec(line)) && isShot(m[1])) out = `${m[1]}: speed ${m[2]}`;
  if (!out && (m = /^(append|prepend)\s+(.+?)(?:\s+(?:to|at)\s+(.+))?$/i.exec(line)) && clipAt(m[2])) { const at = place(`${/^a/i.test(m[1]) ? 'last' : 'first'}${m[3] ? ` of ${m[3]}` : ''}`); if (at) out = `${at}: ${m[2]}`; }
  if (!out && (m = /^(?:swap|switch|exchange)\s+(.+?)\s*(?:<->|<=>|\/|\u2194|<>)\s*(.+)$/i.exec(line)) && isShot(m[1]) && isShot(m[2])) out = `swap ${m[1]} with ${m[2]}`;
  if (!out && (m = /^(?:(?:keep\s+it\s+)?quiet|silence|nothing\s+but\s+the\s+words)\s+(?:under|at|behind|during)\s+(.+)$/i.exec(line)) && isShot(m[1])) out = `${m[1]}: no music`;
  if (!out && (m = /^(?:put\s+|set\s+|cut\s+)?(?:all|every|each)\s+(?:the\s+)?cuts?(?:\s+of\s+the\s+film)?\s+(?:on|to|onto)\s+(?:the\s+|a\s+)?beats?$/i.exec(line))) out = 'film on the beat';
  if (!out && (m = /^(?:(?:insert|add|put|new|a\s+new|place)\s+)(?:(?:shot|clip|picture|one)\s+)?((?:after|before)\s+(.+?))\s*:\s+(.+)$/i.exec(line)) && isShot(m[2]) && clipAt(m[3])) out = `${m[1]}: ${m[3]}`;
  if (!out && (m = /^(?:(?:insert|add|put|new|a\s+new|place)\s+)(?:(?:shot|clip|picture|one)\s+)?(?:(?:at|by|on|in)\s+(?:its|the)\s+(?:own\s+|right\s+)?(?:time|day|date|place)|where\s+it\s+belongs)\s*:\s+(.+)$/i.exec(line)) && clipAt(m[1])) out = `by its time: ${m[1]}`;
  if (!out && !own && (m = new RegExp(`^(.+?)\\s*:\\s*(?:${OUT}|out)$`, 'i').exec(line))) { const s = some(m[1]); if (s) out = `drop ${s}`; }
  // The words in which a shot is said, and one that is out, heard, undone, or goes over into the next.
  if (!out && (m = /^(?:where|when)\s+(?:they|he|she|we|you|somebody|someone|i)\s+says?\s+(\u0001\d+\u0002)(.+)$/i.exec(line)) && isShot(m[1])) out = `${m[1]}${m[2]}`;
  if (!out && (m = /^no(?:\s+more)?\s+(?!(?:music|song)\b)(.+)$/i.exec(line)) && isShot(m[1])) out = `drop ${m[1]}`;
  if (!out && (m = /^hear\s+(.+)$/i.exec(line)) && isShot(m[1]) && !clipAt(m[1])) out = `${m[1]}: hear`;
  if (!out && (m = /^undo\s+(?:the\s+)?(?:last\s+)?(?:change|changes)\s+(?:of|to|in|at)\s+(.+)$/i.exec(line)) && isShot(m[1])) out = `back ${m[1]}`;
  if (!out && (m = /^(dissolve|fade)\s+(?:from\s+|out of\s+)?(.+?)(?:\s+(?:in)?to\s+(?:the\s+next(?:\s+(?:one|shot|picture))?))?$/i.exec(line)) && isShot(m[2])) out = `${m[2]}: ${m[1].toLowerCase()}`;
  if (!out && (m = new RegExp(`^black\\s*,?\\s+(?:for\\s+)?(${LONG})\\s+(after|before)\\s+(.+)$`, 'i').exec(line)) && isShot(m[3])) out = `${m[2].toLowerCase()} ${m[3]}: black, ${m[1]}`;
  if (!out && (m = /^between\s+(.+?)\s+and\s+the\s+(?:next|one after it)(?:\s+(?:one|shot|picture))?\s*:\s*(.+)$/i.exec(line)) && isShot(m[1])) out = `after ${m[1]}: ${m[2]}`;
  // Of the song all through.
  if (!out && (m = /^(?:(?:make|turn|set|let|have|get|play|bring|put)\s+)?(?:the\s+)?(?:music|song)(?:\s*:)?\s+(?:is\s+|be\s+|to be\s+)?(?:(\d+(?:\.\d+)?\s*dB|a\s+(?:little|bit))\s+)?(louder|softer|quieter|up|down)(?:\s+(?:by\s+)?(\d+(?:\.\d+)?\s*dB|a\s+(?:little|bit)))?$/i.exec(line) ?? /^()(raise|lower|turn up|turn down)\s+(?:the\s+)?(?:music|song)(?:\s+(?:by\s+)?(\d+(?:\.\d+)?\s*dB|a\s+(?:little|bit)))?$/i.exec(line)) && !(m[1] && m[3])) out = `song ${[m[1] || m[3], /^(?:louder|up|raise|turn up)$/i.test(m[2]) ? 'louder' : 'softer'].filter(Boolean).join(' ')}`;
  // Of the whole film, or of a whole part: "make Friday 5 s shorter", "trim 5 s off Friday", "Friday at most 45 s".
  const whole = (x) => { const y = x.replace(/^the\s+part\s+/i, '').replace(/^(?:everything\s+(?:in|of|on)|all(?:\s+(?:of|in))?|the\s+(?:whole|part)(?:\s+of)?|the\s+length\s+of)\s+/i, ''); return new RegExp(`^${FILM}$`, 'i').test(y) ? 'film' : part(full(y)) ?? part(full(x)); };
  if (!out && !own && (m = new RegExp(`^(?:(?:make|set|get|have|let|cut|bring|keep|trim|shorten|tighten|reduce)\\s+)?(.+?)\\s*[:,]?\\s+(?:(?:should|must|has to|needs to|is to|can)\\s+)?(?:(?:be|is|run|last)\\s+)?(?:too\\s+long\\s*[,;:]\\s*)?(?:[\u2212\u2013-]\\s*(${LONG})|(${SHARE})\\s+(shorter|longer|less)|(shorter|longer)\\s+by\\s+(${SHARE})|(?:at most|no(?:t)? (?:longer|more) than|under|below|max(?:imum)?|up to|down to)\\s+(${FILM_S}))$`, 'i').exec(line)) && whole(m[1])) out = `${whole(m[1])} ${m[7] ? `at most ${m[7]}` : m[2] ? `${m[2]} shorter` : `${m[3] ?? m[6]} ${(m[4] ?? m[5]).replace(/^less$/i, 'shorter')}`}`;
  if (!out && !own && (m = new RegExp(`^(?:${SHORTER})\\s+(.+?)\\s+(?:(by)|(?:down\\s+)?to)\\s+(${SHARE}|${FILM_S})$`, 'i').exec(line)) && whole(m[1]) && (m[2] || new RegExp(`^(?:${FILM_S})$`, 'i').test(m[3]))) out = `${whole(m[1])} ${m[2] ? `${m[3]} shorter` : `at most ${m[3]}`}`;
  if (!out && !own && (m = new RegExp(`^(.+?)\\s+(?:is|feels|runs|seems)\\s+(?:(?:a\\s+(?:bit|little)|too|very|quite|rather)\\s+)?[a-z]+\\s*[,;:]\\s*(?:shave|take|trim|cut|lose)\\s+(${SHARE})\\s+(?:off|from|out of)\\s+it$`, 'i').exec(line)) && (whole(m[1]) || isShot(m[1]))) out = whole(m[1]) ? `${whole(m[1])} ${m[2]} shorter` : `${m[1]}: ${m[2]} shorter`;
  if (!out && (m = new RegExp(`^(?:shave|take|trim|cut|knock|lose|drop)\\s+(${SHARE})\\s+(?:off|from|out of)\\s+(.+)$`, 'i').exec(line)) && whole(m[2])) out = `${whole(m[2])} ${m[1]} shorter`;
  if (!out && !own && (m = new RegExp(`^(?:(?:bring|put|take|get|restore|revert|reset|make|set|have|give|turn|change)\\s+)?(.+?)\\s*[:,]?\\s+(?:(?:is|should be|must be|goes|to be)\\s+)?(?:back\\s+)?(?:exactly\\s+|just\\s+)?(?:the\\s+same\\s+)?(?:to|from|of|(?:as|like|how)\\s+(?:it\\s+was\\s+)?(?:in\\s+)?|the\\s+way\\s+it\\s+was\\s+in)\\s*(${AS_WAS})$`, 'i').exec(line)) && (whole(m[1]) || /^everything$/i.test(m[1]))) out = `${/^everything$/i.test(m[1]) ? 'film' : whole(m[1])} as in ${m[2]}`;
  if (!out && !own && (m = new RegExp(`^(?:${SHORTER})\\s+(.+)$`, 'i').exec(line)) && whole(m[1])) out = `${whole(m[1])} shorter`;
  if (!out && !own && (m = new RegExp(`^(.+?)\\s+(?:can|could|should|may)\\s+(?:lose|spare|do without)\\s+(${SHARE})$`, 'i').exec(line)) && whole(m[1])) out = `${whole(m[1])} ${m[2]} shorter`;
  // The same of several shots: "V5 and V6: half as long", "shorten V5, V6 by 1 s".
  if (!out && !own && ((m = new RegExp(`^(?:(?:make|set|get|have|let|cut)\\s+)?(.+?)\\s*[:,]?\\s+(?:(?:should|must|has to|needs to)\\s+)?(?:(?:be|is|are|each|both|all)\\s+)*((?:${SHARE}|${LITTLE})\\s+(?:shorter|longer)|half as long|twice as long|half (?:the|their) length|no (?:music|song)|without (?:music|song)|${LONG}(?:\\s+each)?)$`, 'i').exec(line)))) { const s = some(m[1]); if (s && /,|\sto\s|[\u2013-]/.test(s)) out = `${s}: ${m[2].replace(/\s+each$/i, '').replace(/^half (?:the|their) length$/i, 'half as long').replace(new RegExp(`^${LITTLE}`, 'i'), 'a bit')}`; }
  if (!out && !own && (m = new RegExp(`^(${SHORTER}|${LONGER})\\s+(.+?)\\s+by\\s+(${SHARE})(?:\\s+each)?$`, 'i').exec(line))) { const s = some(m[2]); if (s && /,|\sto\s|[\u2013-]/.test(s)) out = `${s}: ${/^(?:a\s+)?half$/i.test(m[3]) ? 'half as long' : `${m[3]} ${new RegExp(`^(?:${SHORTER})$`, 'i').test(m[1]) ? 'shorter' : 'longer'}`}`; }
  // What is to stay.
  if (!out && (m = /^(?:(?:do not|don't|never)\s+(?:touch|change|move)|lock)\s+(.+)$/i.exec(line) ?? /^(.+?)\s+(?:stays?|is to stay|must stay|should stay)(?:\s+(?:as (?:it|they) (?:is|are)|untouched|the same))?$/i.exec(line))) { const s = some(m[1]); if (s) out = `keep ${s}`; }
  if (!out && (m = /^(?:(?:cut|put|set|get|make|lay|bring|have|let|line up|line|align|snap|sync|match|time)\s+)?(.+?)\s*[:,]?\s+(?:(?:should|must|have to|has to|need to)\s+)?(?:(?:be|go)\s+)?(?:cuts?\s+|land\s+|fall\s+|sit\s+|snap\s+|sync\s+|up\s+)?(?:on|to|onto|with)\s+(?:(?:the|a)\s+)?beats?$/i.exec(line))) { const x = m[1].replace(/^(?:(?:all|every|each)\s+)?(?:of\s+)?(?:the\s+)?(?:cuts?|pictures?|shots?)\s+(?:of|in|from)\s+/i, ''); if (part(full(x)) || some(x)) out = `${x} on the beat`; }
  if (!out && !own && (m = verb(ALL).exec(`${line} `)) && !/^\s*(?:shots?\s*(?:[:,|]|$)|:)/i.test(line.slice(m[0].length))) { const all = m[0].trim(); const [one, two] = all.split(/\s+/); /* a part can be called Out */ for (const v of [...new Set(two && part(two) ? [one, all] : [all, one])]) { out = doing(v, line.slice(v.length).trim()); if (out) break; } }
  if (!out && !own && (m = /^(take|leave|throw|keep)\s+(.+)$/i.exec(line))) out = doing(m[1], m[2]);
  if (!out && lead && !own) out = fresh(line, true);
  if (!out && !own) { const a = ahead(line); if (a?.rest) out = what(a.say, a.rest); }
  return full(out ?? (line === t.trim() || own ? t : line));
}
