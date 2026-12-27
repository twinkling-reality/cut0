// What a person says of a cut they have seen, for `cut0 kit lay`: "0:26 half as long", "that one back as it was in cut-1", "the film
// at most 4:20", "the pictures of Monday on the beat", "nothing after those words". Here such a line is turned into changes of single
// shots that lay-change.mjs can make. It is worked out from the lists alone, whoever wrote them, and from those of the cuts that were
// sent: no story has to be there. What a line was taken to mean is said in the answer, so that nobody has to look it up.
//
// A shot is named by its row (V5), by its part and its row (Monday V5), or by where it was seen (0:26): in the cut that was sent
// last, as that is the one somebody watched, or in another ("0:26 of cut-1").
import fs from 'node:fs';
import path from 'node:path';
import { filmOf } from './lay-change.mjs';
import { readList } from './lay-lists.mjs';
import { plainly } from './lay-plainly.mjs';
import { readStory, seconds } from './lay-read.mjs';
import { clock } from './lay-shots.mjs';
import { retimed, wordsHeard } from './lay-retime.mjs';
import { cutOf, otherIn, otherUnder, pairsOf } from './two-cuts.mjs';
import { listIn } from './versions.mjs';

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const s2 = (x) => String(Math.round(x * 100) / 100);
const plain = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const only = (t) => plain(t).replace(/[^\p{L}\p{N}]+/gu, '');
const escaped = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, String.raw`\s+`);
const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const CLOCK = String.raw`\d+:\d{2}(?:\.\d+)?`; const ROW = String.raw`[A-Za-z]{1,3}\d+[a-z]?`;
const LEAST_S = 0.8; // of a shot that is made shorter so that the film is as long as was asked

// ---------- the cuts there are ----------

// The film as it is being worked on and as it was sent: { now, last, cut(name), pairs(cut) }, each { name, two (two-cuts.mjs), film (lay-change.mjs) }.
function cutsOf(lists, know) {
  const { fps } = lists; const root = lists.root ?? know.root; const sent = lists.film?.sent?.films ?? []; const made = new Map();
  const of = (name, parts, pieces) => {
    const cut = { name, two: cutOf(parts.map((p) => ({ name: p.name, table: p.file ?? path.join(root ?? '/', `${p.name}.tsv`), text: p.text })), { root: root ?? '/', pieces, fps }), film: filmOf({ parts, fps }, know), parts };
    // A place that is held open is black with a name.
    for (const g of cut.film.shots) if (g.row.kind !== 'pic') { const s = cut.two.shots.find((x) => x.black && x.from <= g.from && x.to >= g.to); if (s) Object.assign(s, { row: g.id, id: cut.film.shots.filter((x) => x.id === g.id).length > 1 ? `${g.part} ${g.id}` : g.id, part: g.part }); }
    return cut;
  };
  const now = of('now', lists.parts.filter((p) => p.list.rows.length), []);
  const load = (f) => {
    if (made.has(f.name)) return made.get(f.name); const names = f.note?.parts?.map((p) => p.name) ?? lists.parts.map((p) => p.name);
    const parts = names.flatMap((name) => { const file = listIn(f.full_dir, name); if (!file) return []; const text = fs.readFileSync(file, 'utf8'); return [{ name, file, text, list: readList(text) }]; });
    const cut = parts.length ? of(f.name, parts, []) : null; if (cut) cut.pairs = pairsOf(cut.two, now.two, fps); made.set(f.name, cut); return cut;
  };
  const named = (t) => { const k = only(t); return /^(?:the)?(?:very)?first(?:cut|version|one)?$/.test(k) ? sent[0] : /^(?:the)?last(?:cut|version|one)?$/.test(k) ? last() : sent.find((f) => only(f.name) === k) ?? sent.find((f) => /^(?:cut)?\d+$/.test(k) && only(f.name) === `cut${k.replace(/\D/g, '')}`); };
  const last = () => sent.find((f) => f.name === lists.film?.sent?.last_sent) ?? sent.at(-1);
  const heard = new Map();
  const said = (cut) => { if (!heard.has(cut)) heard.set(cut, know.shared ? wordsHeard(cut.film, know, fps) : null); return heard.get(cut); };
  return { now, fps, said, all: () => sent.map(load).filter(Boolean), last: () => (last() ? load(last()) : null), cut: (t) => { const f = named(t); return f ? load(f) : null; }, names: sent.map((f) => f.name) };
}
// What was in the film at a second of it: the shot most of that second is of, where only the second was said.
function shotAt(cut, t, fps) {
  const s = seconds(t); const [a, b] = /\./.test(t) ? [s * fps, s * fps + 1] : [s * fps, (s + 1) * fps]; let best = null;
  for (const x of cut.two.shots) { const n = Math.min(b, x.to) - Math.max(a, x.from); if (n > 0 && !(best && best.n >= n)) best = { x, n }; }
  return best?.x ?? null;
}

// ---------- which shot is meant ----------

// Reads the name of a shot a text begins with: { say, rest, was: the shot in an earlier cut, of: that cut, shot: the one in the film now } or { problem }; null where it begins with none.
// names: those of the clips, where a shot may be named by the one it plays as well.
function addressOf(text, cuts, part, taken, names = null) {
  const parts = cuts.now.parts.map((p) => p.name).sort((a, b) => b.length - a.length);
  const IN = parts.length ? `(?:(${parts.map(escaped).join('|')})\\s*[ /:.,]\\s*)?` : '()';
  const WHEN = String.raw`(?:\s+(?:of|in|from)\s+((?:the\s+)?(?:very\s+)?(?:first|last)\s+(?:cut|version)|(?:cut|version)[ -]?\d+|v\d+(?=\s*(?:$|[,:|])))|\s+(?:of|in|from)\s+(now|the lists))?`;
  let m = new RegExp(`^(?:the\\s+(?:shot|one|picture)\\s+(?:at\\s+|with\\s+|of\\s+)?(?=[\\d"\u201c\u201e]|[A-Z]+\\d)|(?:the\\s+)?shot\\s+(?=[A-Z]{1,3}\\d)|at\\s+(?=\\d+:))?${IN}(?:(${CLOCK})|(${ROW})(?![\\w.])|(?:the\\s+)?(first|last)\\s+shot|["\u201c\u201e]([^"\u201c\u201d\u201e]{3,})["\u201d\u201c])${WHEN}`, 'i').exec(text);
  const file = names && (!m || (m[3] && !m[1] && !cuts.now.two.shots.some((s) => plain(s.row) === plain(m[3])))) ? clipName(text, names) ?? clipName(text.replace(/^(?:the\s+)?(?:shot|one|picture)\s+(?:with|of|from)\s+/i, ''), names) : null;
  if (file) { const w = new RegExp(`^${WHEN}`, 'i').exec(file.rest); m = [text.slice(0, text.length - file.rest.length + w[0].length), , , , , , w[1], w[2]]; } if (!m) return null;
  const [all, inPart, at, row, end, words, of] = m;
  if (row && !inPart && !of && taken?.has(plain(row))) return null;
  const say = all.trim();
  const rest = text.slice(all.length);
  const fps = cuts.fps;
  const cut = of ? cuts.cut(of) : at && !m[8] ? cuts.last() ?? cuts.now : cuts.now;
  if (!cut) return { say, rest, problem: cuts.names.length ? `There is no ${of} here. Sent were ${listed(cuts.names)}.` : `No cut was sent yet, so there is no ${of}.` };
  let hit = null;
  if (file) {
    const its = playing(cut, file.files);
    if (its.length !== 1) { const was = its.length ? null : cuts.all().findLast((c) => playing(c, file.files).length); return { say, rest, file: true, problem: its.length ? `${file.name} is seen ${its.length} times${cut === cuts.now ? '' : ` in ${cut.name}`}: ${listed(its.map((s) => `${s.id} at ${clock(s.from / fps)}`))}. Say which: ${its[0].id}.` : `${file.name} is not in ${cut === cuts.now ? 'the film' : cut.name}${was ? `. It was in ${was.name}: back ${file.name} of ${was.name}` : ''}.` }; } [hit] = its;
  } else if (at) { hit = shotAt(cut, at, fps); if (!hit) return { say, rest, problem: `${cut === cuts.now ? 'The film' : cut.name} is over at ${clock(cut.two.frames / fps)}, so nothing is seen at ${at}.` }; if (inPart && only(hit.part) !== only(inPart)) return { say, rest, problem: `At ${at} of ${cut === cuts.now ? 'the film' : cut.name} stands ${hit.id}, which is of ${hit.part} and not of ${inPart}.` }; } else if (end) { const of_ = cut.two.shots.filter((s) => !s.black && (!inPart || only(s.part) === only(inPart))); hit = /first/i.test(end) ? of_[0] : of_.at(-1); } else if (words) {
    // The shot in which somebody says it.
    const heard = cuts.said(cut);
    if (!heard) return { say, rest, problem: 'What people say is not shared with you, so no shot can be named by its words. Name it by when it is seen, like 0:26.' };
    const its = [...new Set(heard.filter((x) => x.shot && only(x.text).includes(only(words)) && (!inPart || only(x.shot.part) === only(inPart))).map((x) => cut.two.shots.find((s) => s.part === x.shot.part && s.row === x.shot.id)).filter(Boolean))];
    if (its.length !== 1) return { say, rest, problem: its.length ? `${say} is said in ${listed(its.map((s) => `${s.id} at ${clock(s.from / fps)}`))}. Say which: ${its[0].id}.` : `Nobody says ${say} in ${cut === cuts.now ? 'the film' : cut.name}.` };
    [hit] = its;
  } else {
    const in_ = inPart ?? part;
    const same = cut.two.shots.filter((s) => s.row && plain(s.row) === plain(row));
    const mine = same.length > 1 && in_ ? same.filter((s) => only(s.part) === only(in_)) : inPart ? same.filter((s) => only(s.part) === only(inPart)) : same;
    // The row of a voice is the shot it is heard under, most of it.
    if (!mine.length) { const v = cut.two.sounds.filter((x) => !x.music && !x.own && x.row && plain(x.row) === plain(row) && (!in_ || only(x.part) === only(in_))); if (v.length === 1) { const over = (s) => Math.min(s.to, v[0].to) - Math.max(s.from, v[0].from); mine.push(cut.two.shots.filter((s) => s.row).sort((a, b) => over(b) - over(a))[0]); } }
    if (mine.length !== 1) return { say, rest, row, problem: mine.length ? `${row} is a shot of ${listed([...new Set(mine.map((s) => s.part))])}. Say which: ${mine[0].part} ${mine[0].row}, or when it is seen, like ${clock(mine[0].from / fps).replace(/\.\d$/, '')}.` : `There is no shot ${inPart ? `${inPart} ` : ''}${row}${cut === cuts.now ? '' : ` in ${cut.name}`}. ${cut === cuts.now ? 'The film' : 'It'} has ${cut.two.shots.filter((s) => s.row).map((s) => s.id).slice(0, 3).join(', ')} to ${cut.two.shots.findLast((s) => s.row)?.id}.` };
    [hit] = mine;
  }
  const by = words || file || (row && plain(hit.row) !== plain(row));
  if (cut === cuts.now) return { say, rest, file: !!file, shot: hit, was: null, of: null, at, by };
  const pair = cut.pairs.find((p) => p.was === hit);
  return { say, rest, file: !!file, was: hit, of: cut, shot: pair?.now ?? null, at, by };
}
// The clip a text begins with, by the longest of its names: { name, files, rest }; and the shots of a cut that play it.
function clipName(text, names) {
  const quoted = /^["\u201c]([^"\u201d]+)["\u201d]/.exec(text);
  if (quoted && names.has(plain(quoted[1]))) return { name: quoted[1].trim(), files: names.get(plain(quoted[1])), rest: text.slice(quoted[0].length) };
  const words = (/^[^,;|]+/.exec(text)?.[0] ?? '').split(/(\s+)/);
  for (let n = words.length; n > 0; n--) { const all = words.slice(0, n).join(''); const name = all.trim().replace(/:$/, ''); if (name && /[^\d:.]|^\d{3,}$/.test(name) && names.has(plain(name))) return { name, files: names.get(plain(name)), rest: text.slice(all.trimEnd().length - (all.trimEnd().endsWith(':') ? 1 : 0)) }; }
  return null;
}
const playing = (cut, files) => cut.two.shots.filter((s) => s.row && files.some((f) => (s.media && s.media === f.clip.media) || plain(s.clip) === plain(path.basename(f.clip.file ?? ''))));
const seenAt = (s, fps) => `${clock(s.from / fps)} to ${clock(s.to / fps)}`;

// ---------- the lines ----------

const COUNT = { half: 0.5, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const count = (w) => COUNT[w.toLowerCase().split(' ')[0]] ?? Number(w);
const LENGTHS = [
  [/^(?:only\s+)?half(?:\s+(?:as long|of it|the length|its length|the time))?$/i, () => ({ share: 0.5 })], [/^(?:twice|double)(?:\s+(?:as long|the length|its length))?$/i, () => ({ share: 2 })], [/^(\d+(?:\.\d+)?)\s*(?:x|times)\s+as\s+long$/i, (m) => ({ share: Number(m[1]) })], [/^(\d+)\s*(?:%|percent)(?:\s+(?:as long|of (?:it|its length)|shorter|longer))$/i, (m) => ({ share: /shorter/i.test(m[0]) ? 1 - m[1] / 100 : /longer/i.test(m[0]) ? 1 + m[1] / 100 : m[1] / 100 })],
  [/^(?:about\s+)?(\d+(?:\.\d+)?|half an?|an?|one|two|three|four|five|six)\s*s(?:ec(?:ond)?s?)?\s+(longer|shorter|more|less)$/i, (m) => ({ more_s: count(m[1]) * (/^[lm]o/i.test(m[2]) ? 1 : -1) })], [/^(?:a|one)\s+(third|quarter|half)\s+(longer|shorter)$/i, (m) => ({ share: 1 + { third: 1 / 3, quarter: 0.25, half: 0.5 }[m[1].toLowerCase()] * (/^l/i.test(m[2]) ? 1 : -1) })], [/^(\d+|an?|one|two|three)\s+(beat|bar)s?\s+(longer|shorter)$/i, (m) => ({ beats: ({ a: 1, an: 1, one: 1, two: 2, three: 3 }[m[1].toLowerCase()] ?? Number(m[1])) * (/bar/i.test(m[2]) ? 4 : 1) * (/^l/i.test(m[3]) ? 1 : -1) })],
  [/^(?:a\s+(?:little|bit|little bit)\s+)?longer\s+again$|^a\s+(?:little|bit)\s+of\s+it\s+back$/i, () => ({ again: true })], [/^a\s+(?:little|bit|little bit)\s+(longer|shorter)$/i, (m) => ({ share: /^l/i.test(m[1]) ? 1.25 : 0.8, some: true })], [/^(?:much\s+|a lot\s+)?(longer|shorter)$/i, (m) => ({ share: /^l/i.test(m[1]) ? 1.5 : 0.65, some: true })],
  [/^as\s+long\s+as\s+(?:it\s+was\s+)?(?:in|on)\s+(.+)$/i, (m) => ({ as_long: m[1].trim() })],
];
const AS_IN = /^(?:back\s+)?(?:(?:just\s+)?(?:as|like)\s+(?:it\s+was\s+)?(?:in\s+)?|back\s+to\s+)(?:it\s+was\s+in\s+)?((?:the\s+)?(?:very\s+)?(?:first|last)\s+(?:cut|version)|(?:cut|version)[ -]?\d+)$/i;
const NO_MUSIC = /^(?:no|without(?:\s+any)?)\s+(?:the\s+)?(?:music|song)(?:\s+(?:at all\s+)?(?:under\s+it|there|at all))?$/i;
const CLOSER = /^(a bit )?closer$/i;
const SLIP = /^(?:(?:starts?|begins?|from)\s+)?(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?\s+(later|further(?:\s+on)?|earlier|before)\s+in\s+(?:the|its)\s+(?:clip|footage|source)$/i;
const LOUDER = /^(?:(?:the\s+|its\s+|his\s+|her\s+)?(?:voice|voices|sound|words?)\s+)?(?:(\d+(?:\.\d+)?)\s*dB\s+|(a (?:little|bit) ))?(louder|softer|quieter)$/i;
const byDb = (m) => (m[1] ? Number(m[1]) : m[2] ? 2 : 4) * (/^l/i.test(m[3]) ? 1 : -1);
// What could be meant in two ways, and how to say either.
const EITHER = [
  [/^(?:x\s*(\d*\.?\d+)|(\d*\.?\d+)\s*x)$/i, (m) => { const k = Number(m[1] ?? m[2]); return `${k === 0.5 ? 'half' : k === 2 ? 'twice' : `${k} times`} as long, or speed ${Math.round(k * 100)}`; }],   [/^(\d+)\s*(?:%|percent)$/i, (m) => `${m[1]}% as long, or speed ${m[1]}`], [/^(?:a (?:little|bit) |much )?(slower|faster)$/i, (m) => `half speed, or speed ${/^s/i.test(m[1]) ? 70 : 150}`], [/^(?:starts?|begins?)\s+(.+?)\s+(later|earlier|sooner)$/i, (m) => `${m[1]} ${/^l/i.test(m[2]) ? 'later' : 'earlier'} in its clip, or ${m[1]} ${/^l/i.test(m[2]) ? 'shorter' : 'longer'}`],
  [/^((?:\d+(?:\.\d+)?|half an?|an?|one|two|three)\s*s(?:ec(?:onds?)?)?)\s+(later|earlier|sooner)$/i, (m) => `${m[1]} ${/^l/i.test(m[2]) ? 'later' : 'earlier'} in its clip, or one shot ${/^l/i.test(m[2]) ? 'later' : 'earlier'}`],
  [/^(?:starts?|begins?)\s+(later|earlier|sooner)$/i, (m) => `1 s ${/^l/i.test(m[1]) ? 'later' : 'earlier'} in its clip, or 1 s ${/^l/i.test(m[1]) ? 'shorter' : 'longer'}`],
];
const quietOrLong = (xs) => xs.some((x) => NO_MUSIC.test(x) || LENGTHS.some(([re]) => re.test(x)));
const pieces = (t) => { const out = []; let [q, at] = [false, 0]; for (let i = 0; i < t.length; i++) { if (/["\u201c\u201d\u201e]/.test(t[i])) q = !q; if (!q && (t[i] === ',' || t[i] === ';')) { out.push(t.slice(at, i)); at = i + 1; } } out.push(t.slice(at)); return out.map((x) => x.trim()).filter(Boolean); };

// "V3 1 s shorter, V8 no music" is two wishes. Only where each piece begins with a shot and all the rest of it is what can be said of one.
function apart(line, cuts, taken) {
  const [said, ...why] = line.split('|');
  const all = said.trim().split(/\s*[,;]\s*(?:and\s+)?|\s+and\s+/);
  if (all.length < 2 || line.length > 2000 || /["\u201c\u201d\u201e#]/.test(said)) return [line];
  const wish = (x) => LENGTHS.some(([re]) => re.test(x)) || [NO_MUSIC, CLOSER, LOUDER, AS_IN, SLIP, /^(?:out|away|gone|silent|hear|\d+(?:\.\d+)?\s*s(?:ec(?:onds?)?)?|\d+(?:\.\d+)?-\d+(?:\.\d+)?)$/i].some((re) => re.test(x));
  const out = [];
  let part = null;
  for (const x of all) { const a = addressOf(x, cuts, null, null, taken); const rest = a?.rest.replace(/^\s*:?\s*/, ''); if (!a || !rest || !wish(rest)) return [line]; const bare = new RegExp(`^${ROW}$`).test(a.say); out.push(bare && part && cuts.now.two.shots.some((s) => s.part === part && plain(s.row) === plain(a.say)) ? `${part} ${x}` : x); part = a.shot?.part ?? part; }
  return out.map((x) => [x, ...why].join(' |'));
}

// The text with every line that only this file understands taken out of it, and what each of them asks. Null where there is none. note.read
// gets what the names of shots were taken to mean. Gives { text, lines, kept, later } for laidOut (lay.mjs): text to be read by readStory, whose lines
// go through lines(story), later(lists) being the changes that need the film as the others leave it.
export function wishesIn(text, { lists, know, note }) {
  if (!lists.parts.some((p) => p.list.rows.length) || lists.parts.some((p) => p.list.bad.length)) return null;
  const cuts = cutsOf(lists, know);
  const { fps } = cuts;
  const problems = [];
  const made = [];
  const film = [];
  const held = new Map();
  const names = new Map();
  let part = null;
  let any = false;
  const read = (note.read = []);
  const taken = know.names;
  const wrong = (n, say) => problems.push({ line: n, text: say, change: true });
  const inFilm = (s) => cuts.now.film.shots.find((x) => x.part === s.part && x.id === (s.row ?? x.id) && x.from === s.from) ?? cuts.now.film.shots.find((x) => x.part === s.part && x.id === s.row);
  const say = (a) => { if (a.at || a.of || a.by) read.push(`${a.say}${a.of && !/ (?:of|in|from) /i.test(a.say) ? ` of ${a.of.name}` : ''} is ${(a.was ?? a.shot).id} (${seenAt(a.was ?? a.shot, fps)}, ${(a.was ?? a.shot).clip ?? 'black'})${a.shot && a.was && a.shot.id !== a.was.id ? `, now ${a.shot.id}` : ''}`); return a; };
  // The one in the film as it is now, or why there is none.
  const here = (n, a) => { if (a.problem) { wrong(n, a.problem); return null; } if (!a.shot) { wrong(n, `${a.say}${a.at ? ` was ${a.was.id} (${a.was.clip ?? 'black'}), which` : ''} is not in the film any more. "back ${a.at ? `${a.at} of ${a.of.name}` : `${a.was.id} of ${a.of.name}`}" puts it where it was.`); return null; } if (!a.shot.row) { wrong(n, `At ${a.at ?? a.say} the film is black, and no row stands for it.`); return null; } return say(a); };
  const nameFor = (s) => { const k = `${s.part}\n${s.row}`; for (const [token, x] of names) if (x.key === k) return token; const token = `zq${names.size + 1}`; names.set(token, { key: k, id: s.row, part: s.part }); return token; };
  // "V3 to V6", "0:40-1:10", "Monday", "Monday V3, V5": shots of the film as it is now, or null.
  const rangeOf = (n, t) => {
    const whole = cuts.now.parts.find((p) => only(p.name) === only(t));
    if (whole) return cuts.now.two.shots.filter((s) => s.part === whole.name);
    if (/^(?:the\s+)?(?:whole\s+)?film$|^everything$/i.test(t)) return cuts.now.two.shots;
    const span = new RegExp(`^(${CLOCK})\\s*(?:-|\u2013|to|until)\\s*(${CLOCK})(?:\\s+(?:of|in)\\s+(.+))?$`, 'i').exec(t);
    if (span) { const cut = span[3] ? cuts.cut(span[3]) : cuts.last() ?? cuts.now; if (!cut) { wrong(n, `There is no ${span[3]} here.`); return null; } const [a, b] = [seconds(span[1]) * fps, seconds(span[2]) * fps]; const old = cut.two.shots.filter((s) => Math.min(b, s.to) - Math.max(a, s.from) > Math.min(0.5 * (s.to - s.from), 0.4 * fps) && !s.black); const mine = cut === cuts.now ? old : old.map((s) => cut.pairs.find((p) => p.was === s)?.now).filter(Boolean); if (!mine.length) { wrong(n, `No shot of the film is seen from ${span[1]} to ${span[2]}.`); return null; } read.push(`${span[1]} to ${span[2]}${cut === cuts.now ? '' : ` of ${cut.name}`} is ${mine[0].id}${mine.length > 1 ? ` to ${mine.at(-1).id}` : ''}`); return mine; }
    const out = []; let last = null;
    for (const x of pieces(t)) {
      const [a, b] = x.split(/\s+(?:to|until)\s+|\s*(?:\u2013|-)\s*(?=[A-Za-z])/i).slice(0, 2);
      const one = addressOf(a, cuts, last ?? part, null, taken);
      if (!one || one.rest.trim()) return null;
      const s = here(n, one);
      if (!s) return out;
      last = s.shot.part;
      if (!b) { out.push(s.shot); continue; } const two = addressOf(b, cuts, last, null, taken);
      if (!two || two.rest.trim()) return null;
      const e = here(n, two);
      if (!e) return out;
      const all = cuts.now.two.shots;
      const [i, j] = [all.indexOf(s.shot), all.indexOf(e.shot)];
      if (j < i) { wrong(n, `${e.say} comes before ${s.say}.`); return out; } out.push(...all.slice(i, j + 1));
    }
    return out.length ? out : null;
  };
  const lengthNow = (s) => (s.to - s.from) / fps;
  const longBefore = (s) => cuts.all().map((c) => { const p = c.pairs.find((x) => x.now === s && x.was && x.was.name === s.name); return p ? { name: c.name, s: lengthNow(p.was) } : null; }).filter(Boolean);
  // How long a shot is to be, out of what was said of its length: { frames, over, under }.
  const lengthOf = (n, s, w) => {
    const now = lengthNow(s); const was = longBefore(s); const told = (to, more = {}) => ({ want: Math.max(1, Math.round(to * fps)), was, ...more });
    if (w.share) return told(now * w.share, { side: w.share < 1 ? -1 : 1 });
    if (w.more_s) return told(now + w.more_s, { side: Math.sign(w.more_s), exact: true });
    if (w.beats) return told(now, { beats: w.beats, side: Math.sign(w.beats) });
    if (w.again) { const longer = was.findLast((x) => x.s > now + 1.5 / fps); if (!longer) { wrong(n, `${s.id} is ${s2(now)} s long and was never longer${was.length ? ` (${was.map((x) => `${x.name} ${s2(x.s)} s`).join(', ')})` : ''}. Say how long: ${s.id}: ${s2(now * 1.25)} s.`); return null; } return told((now + longer.s) / 2, { side: 1, under: Math.round(longer.s * fps) }); }
    const cut = cuts.cut(w.as_long);
    const p = cut?.pairs.find((x) => x.now === s && x.was);
    if (!p) { wrong(n, cut ? `${s.id} is not in ${cut.name}.` : `There is no ${w.as_long} here.`); return null; } if (Math.abs(lengthNow(p.was) - now) < 0.5 / fps) { wrong(n, `${s.id} is ${s2(now)} s long, as it was in ${cut.name}.`); return null; } return told(lengthNow(p.was), { side: Math.sign(lengthNow(p.was) - now) || 1, exact: true });
  };
  // A line that begins with neither a clip nor a shot, and yet names one: what is wrong is not that a clip is missing.
  const notRead = (n, said) => {
    const p = cuts.now.parts.find((x) => new RegExp(`^${escaped(x.name)}\\s*[:,]?\\s+(?!${ROW}\\b)\\S`, 'i').test(said));
    if (p && !clipName(said, taken)) { wrong(n, `cut0 does not understand what is new in ${p.name}: "${said}". Of a whole part can be said: ${p.name} at most 1:10, ${p.name} 5 s shorter, ${p.name} on the beat, keep ${p.name}, drop ${p.name}.`); return true; }
    if (clipName(said, taken) || /^(?:song|music|film|black|hear|voice|titles?|text|captions?|after|before|part|chapter)\b|^[#?[*]|:$/i.test(said)) return false;
    const words = said.split(' ');
    for (let i = 1; i < words.length; i++) { const a = addressOf(words.slice(i).join(' '), cuts, part, null, taken); if (a && !(a.row && a.problem)) { const c = a.file && a.problem ? clipName(words.slice(i).join(' '), taken).name : null; if (c) { const by = cuts.now.two.shots.find((s) => s.row)?.id ?? 'V5'; wrong(n, `cut0 does not read "${said}". Say where ${c} goes: "after ${by}: ${c}, 2-6", "by its time: ${c}, 2-6", or "${by}: ${c}, 2-6" in the place of that one.`); return true; } wrong(n, `cut0 does not read "${said}". Begin with the shot, then say what is new in it: ${a.shot?.id ?? a.say}: half as long.`); return true; } } return false;
  };
  const goes = (n, s, where, by, text) => made.push({ n, kind: 'move', id: s.row, part: s.part, where, by: by.row, by_part: by.part, text, asks: {} });
  const same = (s, was, cut) => !otherIn(was, s, fps).length && !otherUnder(cut.two, cuts.now.two, was, s, fps).some((x) => !(x.music && x.what === 'place'));
  const asIn = (n, s, was, cut, why, more = null) => { const old = cut.film.shots.find((x) => x.part === was.part && x.id === was.row); if (!old) { wrong(n, `${was.id} of ${cut.name} cannot be read.`); return; }
    // Where in itself the song is there is no matter of the shot.
    if (same(s, was, cut)) { if (!more) read.push(`${s.id} is as it was in ${cut.name} already`); return; } more?.push(s.id);
    made.push({ n, kind: 'change', to: 'it', id: s.row, part: s.part, asks: {}, clip: null, why, as: old, as_of: cut, text: `${s.row}: as in ${cut.name}` }); };
  // A whole part as it was in a cut: its shots, their order and what belongs to each. The moves first, then what comes back, so that each has a
  // neighbour that is there; what was not in it goes last.
  const partAsIn = (n, name, cut, why) => {
    const old = cut.two.shots.filter((s) => s.part && only(s.part) === only(name) && s.row);
    const here_ = cuts.now.two.shots.filter((s) => s.part === name && s.row);
    if (!old.length || !here_.length) { wrong(n, `There is nothing of ${name} in ${old.length ? 'the film' : cut.name}.`); return; }
    const nowOf = (was) => cut.pairs.find((p) => p.was === was && p.now?.row)?.now ?? null;
    const strays = here_.filter((s) => { const p = cut.pairs.find((x) => x.now === s && x.was); return p && p.was.part && only(p.was.part) !== only(name); });
    if (strays.length) { wrong(n, `${listed(strays.map((s) => s.id))} stood in another part in ${cut.name}, so ${name} cannot be as it was there while ${strays.length === 1 ? 'it is' : 'they are'} in it. Say first where ${strays.length === 1 ? 'it goes' : 'they go'}: move ${strays[0].part} ${strays[0].id.replace(/^.* /, '')} to ${cut.pairs.find((x) => x.now === strays[0]).was.part}.`); return; }
    const text = `${name}: as in ${cut.name}`;
    const stay = old.map((was) => ({ was, now: nowOf(was) })).filter((x) => x.now);
    const did = { changed: [], moved: [], back: [], out: [] };
    // Those that stand in the order they had there, as many as there are, stay where they are.
    const at = stay.map((x) => here_.indexOf(x.now));
    const best = at.map(() => [1, -1]);
    at.forEach((v, i) => { for (let j = 0; j < i; j++) if (v >= 0 && at[j] >= 0 && at[j] < v && best[j][0] + 1 > best[i][0]) best[i] = [best[j][0] + 1, j]; });
    let i = at.reduce((m, v, k) => (v >= 0 && (m < 0 || best[k][0] > best[m][0]) ? k : m), -1);
    const still = new Set();
    for (; i >= 0; i = best[i][1]) still.add(stay[i]);
    const first = [...still][still.size - 1];
    stay.forEach((x, k) => { if (still.has(x)) return; const before = stay[k - 1]; did.moved.push(x.now.id); if (before) goes(n, x.now, 'after', before.now, text); else goes(n, x.now, 'before', first?.now ?? here_[0], text); });
    old.forEach((was, k) => { if (nowOf(was)) return; const row = cut.film.shots.find((x) => x.part === was.part && x.id === was.row); if (!row) { wrong(n, `${was.id} of ${cut.name} cannot be read.`); return; } const before = old.slice(0, k).map(nowOf).findLast(Boolean); const by = before ?? stay[0]?.now ?? here_[0]; did.back.push(was.row); const to = before ? 'after' : 'before'; made.push({ n, kind: to, to, id: by.row, part: by.part, clip: null, asks: {}, why, as: row, as_of: cut, text }); });
    for (const x of stay) asIn(n, x.now, x.was, cut, why, did.changed);
    for (const s of here_) if (!cut.pairs.some((p) => p.now === s && p.was)) { did.out.push(s.id); made.push({ n, kind: 'drop', id: s.row, part: s.part, text, asks: {}, why }); }
    const said = [['as it was there', did.changed], ['back', did.back], ['out', did.out], ['moved', did.moved]].filter(([, x]) => x.length).map(([w, x]) => `${x.length > 8 ? `${x.length} shots` : listed(x)} ${w}`);
    read.push(said.length ? `${name} is made as in ${cut.name}: ${said.join(', ')}` : `${name} is as it was in ${cut.name} already`);
  };
  const back = (n, a, why) => {
    if (a.problem) { wrong(n, a.problem); return; } if (!a.was) {
      // One that stands in the film goes back to the last cut in which it was another.
      const c = cuts.all().findLast((x) => { const p = x.pairs.find((q) => q.now === a.shot && q.was); return p && otherIn(p.was, p.now, fps).length; });
      if (!c) { wrong(n, `${a.shot.id} is as it was in every cut that was sent.`); return; }
      const { was } = c.pairs.find((q) => q.now === a.shot);
      read.push(`${a.shot.id} was another in ${c.name} (${seenAt(was, fps)}, ${was.clip}), and is as it was there`);
      asIn(n, a.shot, was, c, why);
      return;
    } say(a); const cut = a.of; if (a.shot) { asIn(n, a.shot, a.was, cut, why); return; }
    // Between those it stood between; and where something new stands there and nothing else, in its place.
    const order = cut.two.shots;
    const i = order.indexOf(a.was);
    const to = (s) => cut.pairs.find((p) => p.was === s && p.now && p.now.row)?.now ?? null;
    const before = order.slice(0, i).reverse().map(to).find(Boolean) ?? null;
    const after = order.slice(i + 1).map(to).find(Boolean) ?? null;
    const all = cuts.now.two.shots;
    const fresh = all.slice(before ? all.indexOf(before) + 1 : 0, after ? all.indexOf(after) : all.length).filter((s) => s.row && !cut.pairs.some((p) => p.now === s && p.was));
    if (fresh.length === 1 && (!after || all.indexOf(after) - (before ? all.indexOf(before) : -1) === 2)) { read.push(`it goes in the place of ${fresh[0].id}`); asIn(n, fresh[0], a.was, cut, why); return; }
    const by = before && only(before.part) === only(a.was.part) ? before : after ?? before;
    const old = cut.film.shots.find((x) => x.part === a.was.part && x.id === a.was.row);
    if (!by || !old) { wrong(n, `Nothing that stood beside ${a.was.id} is in the film any more: say where it goes, as "after V5: ${a.was.clip}, ${s2(old?.src_in ?? 0)}-${s2(old?.src_out ?? 1)}".`); return; }
    read.push(`it goes ${by === before ? 'after' : 'before'} ${by.id}, where it was`);
    made.push({ n, kind: by === before ? 'after' : 'before', to: by === before ? 'after' : 'before', id: by.row, part: by.part, clip: null, asks: {}, why, as: old, as_of: cut, text: a.say });
  };
  const lines = String(text ?? '').split(/\r?\n/).flatMap((l) => apart(l, cuts, taken));
  const ask = { shot: (x) => { const a = addressOf(x, cuts, part, null, taken); return a && !(a.file && a.problem && /is not in/.test(a.problem) && !a.of) ? a : null; }, clip: (x) => { const c = clipName(x, taken); return c && { ...c, there: playing(cuts.now, c.files).length === 1 }; }, part: (x) => cuts.now.parts.find((p) => only(p.name) === only(x))?.name ?? null };
  ask.alone = !lines.some((l) => /^\s*(?:song|music)\b/i.test(l) || /^\s*(?:$|[,;|])/.test(clipName(l.trim(), taken)?.rest ?? '-'));
  const out = lines.map((given, i) => {
    let raw = given;
    const n = i + 1;
    let line = raw.replace(/\s+/g, ' ').trim().replace(/^(?:\d+[.)]|[-*\u2022]) (?=\S)/, '');
    if (!line || line.length > 2000) return raw;
    const bar = line.indexOf('|');
    let why = bar < 0 ? null : line.slice(bar + 1).trim() || null;
    let said = bar < 0 ? line : line.slice(0, bar).trim();
    const mine = () => { any = true; return ''; };
    // That all else stays is so whatever is said. "drop V5 (too dark)" says why.
    if (/^(?:(?:please\s+)?(?:keep|leave)\s+(?:everything\s+else|all\s+(?:the\s+)?(?:rest|others?)|the\s+(?:rest|others?))(?:\s+(?:as\s+(?:it|they)\s+(?:is|are|was|were)|untouched|the\s+same|alone))?|(?:everything\s+else|all\s+(?:the\s+)?(?:rest|others?)|the\s+(?:rest|others?))\s+(?:stays?|remains?|is\s+to\s+stay|must\s+stay|should\s+stay)(?:\s+(?:as\s+(?:it|they)\s+(?:is|are|was|were)|untouched|the\s+same))?|(?:nothing\s+else|no\s+other\s+(?:shot|picture))\s+(?:changes|is\s+(?:to\s+)?(?:change|be\s+changed)|may\s+change|should\s+change|must\s+change|is\s+changed))\.?$/i.test(said)) return mine();
    const because = bar < 0 ? /^((?:drop|remove|delete|cut|take|lose|skip|get rid of)\s.+?)\s+\(([^()]*[a-z]{2}[^()]*)\)$/i.exec(said) : null;
    const all = because && clipName(said.replace(/^\S+\s+/, ''), taken);
    if (because && !(all && !all.rest.trim())) { [said, why] = [because[1], because[2].trim()]; line = raw = `${said} | ${why}`; }
    // "cut V5 in half" is "V5: half as long" (lay-plainly.mjs).
    const in_plain = plainly(said, ask); if (in_plain !== said) { any = true; said = in_plain; line = raw = `${said}${why ? ` | ${why}` : ''}`; }
    // "IMG_2133, 4-7 at 0:26": in the place of what is seen there, or a new one behind it.
    const where = part ? null : new RegExp(`^(.+?)[\\s,]+at\\s+(${CLOCK})$`, 'i').exec(said);
    if (where && clipName(where[1], taken)) { wrong(n, `"at ${where[2]}" can mean two things. Say ${where[2]}: ${where[1]}, in the place of what is seen there, or after ${where[2]}: ${where[1]}.`); return mine(); }
    const head = /^#+\s*(.+?)\s*:?$/.exec(line) ?? /^\[([^\],|]+)\]$/.exec(line);
    if (head) { part = cuts.now.parts.find((p) => only(p.name) === only(head[1]))?.name ?? part; return raw; }
    const most = new RegExp(`^(?:the\\s+)?(?:whole\\s+)?film\\s*[:,]?\\s*(?:is\\s+|may be\\s+)?(?:(?:at most|no longer than|not longer than|under|max(?:imum)?)\\s+(${CLOCK}|\\d+(?:\\.\\d+)?)\\s*(s(?:ec(?:onds?)?)?|min(?:utes?)?)?|(${CLOCK}|\\d+(?:\\.\\d+)?)\\s*(s|min(?:utes?)?)?\\s+(?:at most|or shorter|or less))$`, 'i').exec(said);
    if (most) { const t = most[1] ?? most[3]; film.push({ kind: 'most', n, s: seconds(t) * (/^min/i.test(most[2] ?? most[4] ?? '') ? 60 : 1) }); return mine(); }
    // A part at most so long, and a part or the film shorter by so much than in the cut they saw.
    const whole = new RegExp(`^(film${cuts.now.parts.map((p) => `|${escaped(p.name)}`).sort((a, b) => b.length - a.length).join('')})\\s*[:,]?\\s+(.+)$`, 'i').exec(said);
    if (whole && (/^film$/i.test(whole[1]) || !clipName(said, taken))) {
      const p = cuts.now.parts.find((x) => only(x.name) === only(whole[1]))?.name ?? null;
      const name = p ?? 'the film';
      const limit = new RegExp(`^at most\\s+(${CLOCK}|\\d+(?:\\.\\d+)?)\\s*(s(?:ec(?:onds?)?)?|min(?:utes?)?)?$`, 'i').exec(whole[2]);
      let w = null;
      for (const [re, of] of LENGTHS) { const m = re.exec(whole[2]); if (m) { w = of(m); break; } } if (/^(?:half|a half)\s+shorter$/i.test(whole[2])) w = { share: 0.5 };
      const whole_as = AS_IN.exec(whole[2]);
      if (whole_as) { const cut = cuts.cut(whole_as[1]); if (!cut) wrong(n, cuts.names.length ? `There is no ${whole_as[1]} here. Sent were ${listed(cuts.names)}.` : `No cut was sent yet, so there is no ${whole_as[1]}.`); else for (const x of p ? [p] : cuts.now.parts.map((y) => y.name)) partAsIn(n, x, cut, why); return mine(); }
      if (p && limit) { film.push({ kind: 'most', n, part: p, s: seconds(limit[1]) * (/^min/i.test(limit[2] ?? '') ? 60 : 1) }); return mine(); }
      if (w && !w.beats && !w.as_long) {
        const seen = cuts.last() ?? cuts.now;
        const of = seen.two.shots.filter((s) => !p || s.part === p);
        if (w.some || w.again || !of.length) { wrong(n, `Say by how much, or how long at most: ${p ?? 'film'} 5 s shorter, ${p ?? 'film'} at most 0:45.`); return mine(); }
        const long = (of.at(-1).to - of[0].from) / fps;
        const s = w.share ? long * w.share : long + w.more_s;
        if (s >= long) { wrong(n, `cut0 makes ${name} shorter by itself, and not longer: it does not know of what more is to be seen. Say which shots: ${of.find((x) => x.row)?.id ?? 'V5'}: 2 s longer. Or what is new: by its time: IMG_2133, 3-9.`); return mine(); }
        if (s < 1) { wrong(n, `${name} is ${clock(long)} long in ${seen === cuts.now ? 'the lists' : seen.name}, so it cannot be so much shorter.`); return mine(); } read.push(`${name} is ${clock(long)} in ${seen === cuts.now ? 'the lists' : seen.name}, so ${clock(s)} at most`);
        film.push({ kind: 'most', n, part: p, s, once: true });
        return mine();
      }
    }
    const ofSong = /^(.+?)\s*[:,]\s*(?:the\s+)?(?:music|song)\b/i.exec(said)?.[1] ?? /^(?:the\s+)?(?:music|song)\b.*?\s(?:in|of|during|under|over)\s+(.+?)(?:\s+(?:by\s+)?(?:\d+(?:\.\d+)?\s*dB\s+)?(?:louder|softer|quieter|down|up))?$/i.exec(said)?.[1];
    if (ofSong && ask.part(ofSong)) { wrong(n, `Of the song can be said, all through: song 2 dB softer. Under one shot: V5: no music. Where somebody talks: V5: 15 dB over. How loud it is in ${ask.part(ofSong)} alone is its level_db there, in the list of ${ask.part(ofSong)}.`); return mine(); }
    const level = /^(?:the\s+)?(?:song|music)\s*[:,]?\s+([+\u2212\u2013-])\s*(\d+(?:\.\d+)?)\s*dB$/i.exec(said);
    if (level) { wrong(n, `"${level[1]}${level[2]} dB" can mean two things. Say song at ${level[1] === '+' ? '' : '-'}${level[2]} dB, or song ${level[2]} dB ${level[1] === '+' ? 'louder' : 'softer'}.`); return mine(); }
    const song = /^(?:the\s+)?(?:song|music)\s*[:,]?\s+(.+)$/i.exec(said); const louder = song && LOUDER.exec(song[1]);
    if (louder) { const rows = cuts.now.film.music; const all = [...new Set(rows.map((m) => Number(m.level_db) || 0))]; if (all.length !== 1) { wrong(n, all.length ? `The song is at ${listed(all.map((x) => `${s2(x)} dB`))} in different places. Say how loud it is to be: song at ${s2(Math.min(...all) + byDb(louder))} dB.` : 'There is no song in the film.'); return mine(); } any = true; read.push(`the song goes from ${s2(all[0])} to ${s2(all[0] + byDb(louder))} dB`); return `song at ${s2(all[0] + byDb(louder))} dB`; }
    if (song && /\s+(?:under|during|behind)\s+/i.test(song[1])) { const w = /\s+(?:under|during|behind)\s+(.+)$/i.exec(song[1])[1]; const s = addressOf(w, cuts, part, null, taken); if (s && !s.rest.trim()) { wrong(n, `Of the song under one shot can be said: ${s.say}: no music. Or, where somebody talks in it: ${s.say}: 15 dB over.`); return mine(); } }
    const last = /^(?:the\s+)?last words?\s*[:,]?\s*["\u201c\u201e]([^"\u201c\u201d\u201e]+)["\u201d\u201c]$/i.exec(said);
    if (last) { film.push({ kind: 'last', n, words: last[1] }); return mine(); }
    const beat = /^(.+?)\s*[:,]?\s+(?:cuts?\s+)?on\s+(?:the\s+)?beats?$/i.exec(said) ?? /^on\s+(?:the\s+)?beats?\s*[:,]?\s+(.+)$/i.exec(said);
    if (beat && !/^(?:song|music)\b/i.test(beat[1]) && !know.names.has(plain(beat[1]))) { const t = beat[1].replace(/^(?:the\s+)?(?:cuts?|pictures?|shots?)\s+(?:of|in|from)\s+/i, ''); const r = new RegExp(`^${ROW}$`).test(t) ? null : rangeOf(n, t); if (r) { film.push({ kind: 'beat', n, shots: r, say: t }); return mine(); } }
    const keep = /^(?:keep|leave)\s+(.+?)(?:\s+(?:as (?:it|they) (?:is|are)|untouched|alone))?$/i.exec(said);
    if (keep) { const r = rangeOf(n, keep[1]); if (r) { r.forEach((s) => held.set(s, n)); return mine(); } }
    const timed = /^(?:by its (?:time|date|day)|on its day|where it belongs)\s*[:,]\s*(.+)$/i.exec(said);
    if (timed) { const at = placeInTime(timed[1], cuts, know); if (at.problem) { wrong(n, at.problem); return mine(); } any = true; read.push(at.say); return `${at.where} ${nameFor(at.by)}: ${timed[1]}${why ? ` | ${why}` : ''}`; }
    // A new one in a part, among what is there by when it was taken.
    const inside = /^in\s+(.+?)\s*:\s*(.+)$/i.exec(said);
    if (inside && ask.part(inside[1])) { const at = placeInTime(inside[2], cuts, know, ask.part(inside[1])); if (at.problem) { wrong(n, at.problem); return mine(); } any = true; read.push(at.say); return `${at.where} ${nameFor(at.by)}: ${inside[2]}${why ? ` | ${why}` : ''}`; }
    // Between two that stand side by side.
    const amid = /^between\s+(.+?)\s+and\s+(.+?)\s*:\s*(.+)$/i.exec(said);
    if (amid) { const [a, b] = [amid[1], amid[2]].map((x) => addressOf(x, cuts, part, null, taken)); if (a && b && !a.rest.trim() && !b.rest.trim()) { const [x, y] = [here(n, a), here(n, b)]; if (!x || !y) return mine(); const all = cuts.now.two.shots; const [i, j] = [all.indexOf(x.shot), all.indexOf(y.shot)].sort((c, d) => c - d); if (j !== i + 1) { wrong(n, i === j ? `${x.shot.id} is one shot, so nothing goes between it.` : `Between ${all[i].id} and ${all[j].id} stand ${j - i - 1} others. Say after which: after ${all[i].id}: ${amid[3]}.`); return mine(); } any = true; return `after ${nameFor(all[i])}: ${amid[3]}${why ? ` | ${why}` : ''}`; } }
    const part_back = /^back\s+(.+?)(?:\s+(?:of|from|to|in)\s+(.+))?$/i.exec(said);
    if (part_back && ask.part(part_back[1])) { const cut = part_back[2] ? cuts.cut(part_back[2]) : cuts.last(); if (!cut) wrong(n, part_back[2] ? `There is no ${part_back[2]} here.` : 'No cut was sent yet.'); else partAsIn(n, ask.part(part_back[1]), cut, why); return mine(); }
    const again = /^(?:put\s+|bring\s+)?back\s+(?!to\b|as\b)(.+)$/i.exec(said) ?? /^(.+?)\s*[:,]?\s+back(?:\s+(?:in|where it was))?$/i.exec(said);
    if (again) { const a = addressOf(again[1], cuts, part, null, taken); if (a && !a.rest.trim()) { back(n, a, why); return mine(); } }
    const drop = /^(drop|remove|take out|delete)\s+(.+)$/i.exec(said);
    if (drop) { if (new RegExp(`^${ROW}(?:\\s*,\\s*${ROW})*$`).test(drop[2]) && !part) { const one = pieces(drop[2]).map((x) => addressOf(x, cuts, part)); if (one.every((a) => a && !a.problem)) return raw; } const r = rangeOf(n, drop[2]); if (r) { r.filter((s) => s.row).forEach((s) => made.push({ n, kind: 'drop', id: s.row, part: s.part, text: line, asks: {}, why })); return mine(); } return problems.some((p) => p.line === n) || notRead(n, said) ? mine() : raw; }
    const move = /^move\s+(.+?)\s+(after|before)\s+(.+)$/i.exec(said);
    if (move) { const [a, b] = [move[1], move[3]].map((x) => addressOf(x, cuts, part, null, taken)); if (a && b && !a.rest.trim() && !b.rest.trim()) { const [x, y] = [here(n, a), here(n, b)]; if (x && y && x.shot === y.shot) { if (/\b(?:first|last)\s+shot$/i.test(b.say)) read.push(`${x.shot.id} stands there already`); else wrong(n, `${x.shot.id} cannot go ${move[2].toLowerCase()} itself.`); } else if (x && y) goes(n, x.shot, move[2].toLowerCase(), y.shot, line); return mine(); } return raw; }
    const steps = /^move\s+(.+?)\s+(one|two|three|four|five|six|\d+)\s+(later|earlier)$/i.exec(said);
    if (steps) { const a = addressOf(steps[1], cuts, part, null, taken); if (a && !a.rest.trim()) { const x = here(n, a); if (!x) return mine(); const all = cuts.now.two.shots.filter((q) => q.row); const later = /^l/i.test(steps[3]); const to = all[all.indexOf(x.shot) + count(steps[2]) * (later ? 1 : -1)]; if (!to || !count(steps[2])) { wrong(n, `So many shots do not come ${later ? 'after' : 'before'} ${x.shot.id}.`); return mine(); } read.push(`${x.shot.id} goes ${later ? 'after' : 'before'} ${to.id}`); goes(n, x.shot, later ? 'after' : 'before', to, line); return mine(); } }
    const over = /^move\s+(.+?)\s+(?:to|into)\s+(.+)$/i.exec(said);
    const other = over && ask.part(over[2]);
    if (other) { const a = addressOf(over[1], cuts, part, null, taken); if (a && !a.rest.trim()) { const x = here(n, a); if (!x) return mine(); if (x.shot.part === other) { wrong(n, `${x.shot.id} is in ${other} already. Say where in it: move ${a.say} before ${other} first shot.`); return mine(); } const at = placeInPart(x.shot, other, cuts, know); if (!at) { wrong(n, `Nothing is in ${other}, so nothing says where in it.`); return mine(); } read.push(at.say); goes(n, x.shot, at.where, at.by, line); return mine(); } }
    const swap = /^swap\s+(.+?)\s+with\s+(.+)$/i.exec(said);
    if (swap) { const [a, b] = [swap[1], swap[2]].map((x) => addressOf(x, cuts, part, null, taken)); if (a && b && !a.rest.trim() && !b.rest.trim()) { const [x, y] = [here(n, a), here(n, b)]; if (x && y && x.shot !== y.shot) { const all = cuts.now.two.shots.filter((q) => q.row); const [f, g] = [x.shot, y.shot].sort((c, d) => all.indexOf(c) - all.indexOf(d)); const mid = all[all.indexOf(g) - 1]; if (mid === f) goes(n, f, 'after', g, line); else { goes(n, g, 'before', f, line); goes(n, f, 'after', mid, line); } } return mine(); } return raw; }
    // The same of several: "V5, V6: half as long".
    const many = /^(?!(?:after|before|between)\s)([^:|]*(?:\d:\d\d[^:|]*)*(?:,|\sto\s|\sand\s|\u2013|-)[^:|]*(?:\d:\d\d[^:|]*)*)\s*:\s+(.+)$/i.exec(said);
    const each = many ? pieces(many[1]) : [];
    if (many && (!clipName(said, taken) || (each.length > 1 && each.slice(1).every((x) => addressOf(x.split(/\s+to\s+/i)[0], cuts, part, null, taken))))) {
      const asks = pieces(many[2]);
      const wish = (x) => { for (const [re, of] of LENGTHS) { const m = re.exec(x); if (m) return of(m); } const m = /^(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?$/i.exec(x); return m ? { s: Number(m[1]) } : null; };
      const w = asks.map((x) => (NO_MUSIC.test(x) ? 'quiet' : wish(x))); if (w.every(Boolean) && w.filter((x) => x !== 'quiet').length < 2) {
        const before = problems.length; const r = rangeOf(n, many[1].trim()); if (problems.length > before) return mine();
        if (r) { const long = w.find((x) => x !== 'quiet'); for (const s of r.filter((x) => x.row)) { const to = !long ? null : lengthOf(n, s, long.s ? { more_s: long.s - lengthNow(s) } : long); if (long && !to) return mine(); made.push({ n, kind: 'change', to: 'it', id: s.row, part: s.part, clip: null, asks: {}, why, ...(to ? { retime: to } : {}), ...(w.includes('quiet') ? { quiet: true } : {}), text: `${s.row}: ${many[2]}` }); } return mine(); }
      }
    }
    // "V5: ...", "after 0:26: ...", "0:26 half as long".
    const at = /^(after|before)\s+/i.exec(said); let a = addressOf(at ? said.slice(at[0].length) : said, cuts, part, taken, at ? taken : null);
    // "IMG_2133 half as long" is said of the shot it is in; "IMG_2133, 4-7" is a new one.
    if (!a) { const c = addressOf(said, cuts, part, null, taken); if (c?.file && (/^\s*:\s*\S/.test(c.rest) || (pieces(c.rest.replace(/^\s*[:,]?/, '')).length && pieces(c.rest.replace(/^\s*[:,]?/, '')).every((x) => LENGTHS.some(([re]) => re.test(x)) || NO_MUSIC.test(x) || AS_IN.test(x) || SLIP.test(x))))) a = c; }
    if (!a) return notRead(n, said) ? mine() : raw;
    const rest = /^\s*(?::|,|(?=\s))\s*(.*)$/.exec(a.rest);
    const plainRow = new RegExp(`^${ROW}$`).test(a.say);
    if (!rest || (!rest[1] && !a.rest.includes(':')) || (at && !/^\s*:/.test(a.rest))) return raw;
    if (a.problem) { if (plainRow && !a.row) return raw; wrong(n, a.problem); return mine(); } let asks = pieces(rest[1]);
    const as = asks.length === 1 && !at ? AS_IN.exec(asks[0]) : null;
    if (as) { if (!a.shot && a.was) { back(n, a, why); return mine(); } const x = here(n, a); const cut = x && cuts.cut(as[1]); if (!x) return mine(); if (!cut) { wrong(n, cuts.names.length ? `There is no ${as[1]} here. Sent were ${listed(cuts.names)}.` : `No cut was sent yet, so there is no ${as[1]}.`); return mine(); } const p = cut.pairs.find((q) => q.now === x.shot && q.was); if (!p) { wrong(n, `${x.shot.id} is not in ${cut.name}, nor does another stand there in its place. Say what of ${cut.name} is meant: back 0:26 of ${cut.name}.`); return mine(); } if (!a.at) read.push(`it was ${p.was.id} in ${cut.name} (${seenAt(p.was, fps)}, ${p.was.clip})`); asIn(n, x.shot, p.was, cut, why); return mine(); }
    // Closer is closer than it is, and later in its clip as far from where it begins now.
    const its = !at && a.shot?.row && asks.some((x) => CLOSER.test(x) || SLIP.test(x) || LOUDER.test(x)) ? inFilm(a.shot) : null;
    if (its) { asks = asks.map((x) => { const c = CLOSER.exec(x); if (c) { const now = Number(its.row.scale) || 100; return c[1] || now > 100 ? `closer ${Math.min(400, now + (c[1] ? 10 : 20))}` : x; } const v = LOUDER.exec(x); if (v) { const now = its.voices?.length ? Number(its.voices[0].row?.level_db ?? its.voices[0].level_db) || 0 : its.level ? Number(its.row.level_db) || 0 : null; if (now === null) { wrong(n, `Nothing that ${a.shot.id} has of its own is heard, so it cannot be ${v[3]}. ${a.shot.id}: hear lets it be heard.`); return x; } return `hear at ${s2(now + byDb(v))} dB`; } const m = SLIP.exec(x); if (!m) return x; const to = (its.src_in || 0) + Number(m[1]) * (/^e|^b/i.test(m[2]) ? -1 : 1); if (to < 0) { wrong(n, `${a.shot.id} begins ${s2(its.src_in || 0)} s into its clip, so it cannot begin ${m[1]} s earlier.`); return x; } return `from ${r4(to)}`; }); if (problems.some((p) => p.line === n)) return mine(); rest[1] = asks.join(', '); if (plainRow && !quietOrLong(asks)) { any = true; return `${a.say}: ${rest[1]}${why ? ` | ${why}` : ''}`; } }
    for (const x of at ? [] : asks) for (const [re, of] of EITHER) { const m = re.exec(x); if (m && !problems.some((p) => p.line === n)) { wrong(n, `"${x}" can mean two things. Say ${a.say}: ${of(m)}.`); return mine(); } }
    if (!at && asks.length === 1 && /^(?:another|a different|a new|other|a better)\s+(?:picture|clip|shot|take)$/i.test(asks[0])) { wrong(n, `cut0 picks no clip. Say which, and what of it: ${a.say}: IMG_2133, 4-7.`); return mine(); }
    const tail = !at && asks.length === 1 && a.shot?.row ? /^(?:keep\s+)?(?:only\s+)?(?:the|its)\s+last\s+(?:(?:(\d+(?:\.\d+)?|an?|one|two|three|four|five|six)\s*)?s(?:ec(?:onds?)?)?|(half))(?:\s+of\s+it)?$/i.exec(asks[0]) : null;
    if (tail) { const x = here(n, a); if (!x) return mine(); const now = lengthNow(x.shot); const keeps = tail[2] ? now / 2 : count(tail[1] ?? 'a'); const row = inFilm(x.shot); if (!row || keeps > now - 0.5 / fps) { wrong(n, `${x.shot.id} is only ${s2(now)} s long.`); return mine(); } const by = Math.round((now - keeps) * fps) / fps; any = true; asks = [`from ${r4((row.src_in || 0) + by * ((Number(row.row.speed) || 100) / 100))}`, `${r4(now - by)} s`]; read.push(`the last ${s2(now - by)} s of ${x.shot.id} begin at ${s2(Number(asks[0].slice(5)))} s of its clip`); return `${nameFor(x.shot)}: ${asks.join(', ')}${why ? ` | ${why}` : ''}`; }
    const quiet = asks.filter((x) => NO_MUSIC.test(x));
    const long = asks.flatMap((x) => { for (const [re, of] of LENGTHS) { const m = re.exec(x); if (m) return [{ x, w: of(m) }]; } return []; });
    const others = asks.filter((x) => !quiet.includes(x) && !long.some((l) => l.x === x));
    if (at && (quiet.length || long.length)) { wrong(n, `"${(quiet[0] ?? long[0].x)}" is said of a shot that is there: V5: ${quiet[0] ?? long[0].x}.`); return mine(); }
    if (!quiet.length && !long.length) { if (plainRow && !a.of) return raw; const x = here(n, a); if (!x) return mine(); any = true; return `${at ? at[0] : ''}${nameFor(x.shot)}: ${rest[1]}${why ? ` | ${why}` : ''}`; }
    const x = here(n, a);
    if (!x) return mine();
    const s = x.shot;
    const w = long.length ? lengthOf(n, s, long[0].w) : null;
    if (long.length && !w) return mine();
    if (long.length > 1) { wrong(n, 'It says two lengths.'); return mine(); }
    // With something else beside it the line is one like any other, and the length one in seconds.
    if (others.length) { any = true; const secs = w ? `, ${s2(w.beats ? lengthNow(s) + w.beats * 0.5 : w.want / fps)} s` : ''; const token = nameFor(s); names.get(token).quiet = quiet.length > 0; return `${token}: ${others.join(', ')}${secs}${why ? ` | ${why}` : ''}`; }
    made.push({ n, kind: 'change', to: 'it', id: s.row, part: s.part, clip: null, asks: {}, why, ...(w ? { retime: w } : {}), ...(quiet.length ? { quiet: true } : {}), text: line });
    return mine();
  });
  const lengths = new Map();
  for (const l of made) if (l.retime) { const k = `${l.part}\n${l.id}`; if (lengths.has(k)) wrong(l.n, `Line ${lengths.get(k)} says already how long ${l.id} is to be.`); else lengths.set(k, l.n); }
  if (!any && !problems.length && !names.size) return null;
  for (const l of made) { const s = cuts.now.two.shots.find((x) => x.part === l.part && x.row === l.id); if (s && held.has(s) && (l.kind === 'drop' || l.to === 'it')) wrong(l.n, `Line ${held.get(s)} says that ${s.id} stays as it is.`); }
  return {
    text: out.join('\n'), problems, made, film, cuts, inFilm, held: new Set([...held.keys()].map((s) => `${s.part}\n${s.row}`)),
    // The lines readStory made of the rest, with the shots under their own names again, and those made here among them, in the order they were said.
    lines: (story) => { for (const l of story) for (const [k, p] of [['id', 'part'], ['by', 'by_part']]) { const x = names.get(plain(l[k])); if (x) { Object.assign(l, { [k]: x.id, [p]: x.part, text: l.text.replace(new RegExp(plain(`${l[k]}`), 'i'), x.id) }); if (x.quiet) l.quiet = true; } } return [...story, ...made].sort((a, b) => a.n - b.n); },
  };
}

// Where a new picture belongs by the day and the time it was taken: { where, by, say } or { problem }.
function placeInTime(line, cuts, know, name = null) {
  const read = readStory(line, know.names);
  const l = read.lines[0];
  if (!l?.clip) return { problem: read.problems[0]?.text ?? 'Say which clip: by its time: IMG_2133, 3-9.' };
  const when = (name) => { const t = name ? know.taken(name) : null; return t && { t: t.time, day: t.day }; };
  if (name) {
    const its = cuts.now.two.shots.filter((s) => s.part === name && s.row);
    if (!its.length) return { problem: `Nothing is in ${name}, so nothing says where in it.` };
    const at = when(l.clip);
    const taken = (s) => { const x = cuts.now.film.shots.find((q) => q.part === s.part && q.id === s.row); return x ? when(x.row.file) ?? when(x.row.media) : null; };
    const timed = at ? its.filter((s) => taken(s)) : [];
    if (!timed.length) return { where: 'after', by: its.at(-1), say: `${l.clip} goes to the end of ${name}` };
    const before = timed.findLast((s) => taken(s).t <= at.t);
    return { where: before ? 'after' : 'before', by: before ?? its[0], say: `${l.clip} goes ${before ? 'after' : 'before'} ${(before ?? its[0]).id} in ${name}, by when it was taken` };
  }
  const own = when(l.clip);
  if (!own) return { problem: `Nothing says when ${l.clip} was taken. Say where it goes: after V5: ...` };
  const shots = cuts.now.film.shots.filter((s) => s.row.kind === 'pic').map((s) => ({ s, w: when(s.row.file) ?? when(s.row.media) })).filter((x) => x.w);
  if (!shots.length) return { problem: 'Nothing says when the pictures of the film were taken. Say where it goes: after V5: ...' };
  const day = shots.filter((x) => x.w.day === own.day);
  const two = (s) => cuts.now.two.shots.find((x) => x.part === s.part && x.row === s.id);
  const at = own.t.slice(0, 16).replace('T', ' ');
  if (day.length) { const before = day.findLast((x) => x.w.t <= own.t); const by = before ?? day[0]; return { where: before ? 'after' : 'before', by: two(by.s), say: `${l.clip} was taken ${at}: it goes ${before ? 'after' : 'before'} ${two(by.s).id}, among the pictures of that day` }; }
  const before = shots.findLast((x) => x.w.t < own.t);
  const by = before ?? shots[0];
  return { where: before ? 'after' : 'before', by: two(by.s), say: `${l.clip} was taken ${at}, a day of which nothing is in the film: it goes ${before ? 'after' : 'before'} ${two(by.s).id}` };
}

// Where a shot that is in the film goes in another part: by when it was taken among those there, else at the end of it.
function placeInPart(shot, name, cuts, know) {
  const when = (s) => { const x = cuts.now.film.shots.find((q) => q.part === s.part && q.id === s.row && q.from === s.from); return x ? (know.taken(x.row.file) ?? know.taken(x.row.media))?.time ?? null : null; };
  const there = cuts.now.two.shots.filter((s) => s.part === name && s.row && s !== shot);
  if (!there.length) return null;
  const own = when(shot);
  const timed = own ? there.filter((s) => when(s)) : [];
  if (!timed.length) return { where: 'after', by: there.at(-1), say: `${shot.id} goes to the end of ${name}` };
  const before = timed.findLast((s) => when(s) <= own);
  return { where: before ? 'after' : 'before', by: before ?? there[0], say: `${shot.id} goes ${before ? 'after' : 'before'} ${(before ?? there[0]).id} in ${name}, by when it was taken` };
}

// ---------- what needs the film as the other lines leave it ----------

// The changes that make the film as long as was asked, put cuts on the beat and certain words last: lines for layAgain. lists: as they are by
// then; held: shots that stay, and those another line was about, by part and row; more: frames to take beyond what "at most" needs, where a song between two parts takes some back.
export function filmWide(wish, { lists, know, note, held, changed, more = 0 }) {
  const film = filmOf(lists, know); const { fps } = lists; const key = (s) => `${s.part}\n${s.id}`; const lines = [];
  const chains = film.music.map((m) => ({ m, song: know.song(m.row.media).song ?? know.song(m.row.file).song ?? null }));
  const songAt = (f) => chains.find((c) => c.song && f >= c.m.from && f < c.m.to) ?? null;
  const change = (s, frames, n, more = {}) => lines.push({ n, kind: 'change', to: 'it', id: s.id, part: s.part, clip: null, asks: {}, why: null, retime: { want: frames, exact: true, wide: true, ...more }, text: '' });
  if (wish.kind === 'last') {
    // A shot of that clip is in the film, and ends in the middle of the line: how much longer it has to be.
    const cutOff = (f) => {
      const { words } = know.clip(f.clip.media).clip;
      const upTo = words.findIndex((_, i) => only(words.slice(0, i + 1).map((w) => w[2]).join(' ')).includes(only(wish.words)));
      const begins = words.find((w) => w[3] === words[upTo][3])[0];
      const ends = (x) => x.src_in + (x.to - x.from) / fps;
      const s = film.shots.find((x) => x.clip?.media === f.clip.media && x.src_in < words[upTo][0] && ends(x) > begins && ends(x) < words[upTo][1] + 0.05);
      if (!s) return null;
      const lacks = words[upTo][1] - ends(s);
      return `${s.part} ${s.id} shows that clip and ends ${s2(Math.max(0.04, lacks))} s before they are said: "${s.part} ${s.id}: ${s2(Math.ceil((lacks + 0.4) * 2) / 2)} s longer" has them in it.`;
    };
    const want = only(wish.words);
    const said = wordsHeard(film, know, fps);
    if (!know.shared) return { problem: { line: wish.n, text: 'What people say is not shared with you, so cut0 cannot tell which words come last.' } };
    const at = said.findLast((x) => only(x.text).includes(want));
    if (!at) { const f = know.files.find((x) => only(know.clip(x.clip.media).clip?.words?.map((w) => w[2]).join(' ')).includes(want)); return { problem: { line: wish.n, text: f ? `Nobody says "${wish.words}" in the film yet. ${cutOff(f) ?? `It is in ${know.by_id ? f.clip.media : path.basename(f.clip.file)}: say where it goes, as "after ${film.shots.at(-1).id}: ${know.by_id ? f.clip.media : path.basename(f.clip.file)}, "${wish.words}"".`}` : `cut0 finds nobody who says "${wish.words}".` } }; }
    const after = said.filter((x) => x.from >= at.to - 1 && x.shot !== at.shot);
    if (!after.length) { note.read.push(`"${wish.words}" is the last thing anybody says, at ${clock(at.from / fps)} in ${at.shot.part} ${at.shot.id}`); return { lines }; }
    if (held.has(key(at.shot))) return { problem: { line: wish.n, text: `"${wish.words}" is in ${at.shot.part} ${at.shot.id}, which is to stay where it is, and after it is still said: "${after.at(-1).text}".` } };
    const by = after.at(-1).shot;
    note.read.push(`${at.shot.part} ${at.shot.id}, with "${wish.words}", goes after ${by.part} ${by.id}, the last in which anybody else talks`);
    return { lines: [{ n: wish.n, kind: 'move', id: at.shot.id, part: at.shot.part, where: 'after', by: by.id, by_part: by.part, asks: {}, text: '' }] };
  }
  if (wish.kind === 'beat') {
    const mine = film.shots.filter((s) => wish.shots.some((x) => x.part === s.part && x.row === s.id));
    const cuts = mine.slice(1).filter((s) => film.shots[film.shots.indexOf(s) - 1] === mine[mine.indexOf(s) - 1]);
    if (!cuts.length) return { problem: { line: wish.n, text: `There is no cut between shots of ${wish.say}.` } };
    const beatsNear = (f) => { const c = songAt(f); return c?.song.beats?.length ? { c, all: c.song.beats.map((t) => c.m.from + (t - c.m.src_in) * fps).filter((x) => x >= c.m.from && x <= c.m.to) } : null; };
    if (!cuts.some((s) => beatsNear(s.from))) return { problem: { line: wish.n, text: `cut0 knows no beats under ${wish.say}: ${chains.length ? 'the song there has not been heard yet, or has none' : 'there is no song'}.` } };
    // Every cut goes to the beat next to it, and the last picture ends where it did: what comes after stays where it is.
    let [on, stuck] = [0, []]; const to = new Map(mine.map((s) => [s, s.from])); const ends = new Map(mine.map((s) => [s, s.to]));
    for (const s of cuts) {
      const was = mine[mine.indexOf(s) - 1];
      const b = beatsNear(s.from);
      if (!b) continue;
      const near = b.all.filter((x) => x > to.get(was) + 0.35 * fps && x < ends.get(s) - 0.35 * fps).sort((x, y) => Math.abs(x - s.from) - Math.abs(y - s.from)).slice(0, 3).map(Math.round);
      if (near.length && Math.abs(near[0] - s.from) <= 1) { on++; continue; } if (held.has(key(s)) || held.has(key(was))) { stuck.push(s); continue; }
      const can = near.find((x) => { const [p, q] = [retimed(was, x - to.get(was), fps, { by_end: true }), retimed(s, ends.get(s) - x, fps, { by_start: true })]; return p.frames === x - to.get(was) && q.frames === ends.get(s) - x && !p.cuts && !q.cuts; });
      if (can === undefined) { stuck.push(s); continue; } ends.set(was, can);
      to.set(s, can);
      on++;
    }
    for (const s of mine) { const long = ends.get(s) - to.get(s); if (long !== s.to - s.from) change(s, long, wish.n, { start: to.get(s) !== s.from && ends.get(s) === s.to, slide: to.get(s) - s.from }); }
    note.read.push(`${on} of ${cuts.length} cuts of ${wish.say} are on a beat now${stuck.length ? `, and not those into ${listed(stuck.slice(0, 8).map((s) => s.id))}${stuck.length > 8 ? ` and ${stuck.length - 8} more` : ''}: their clips have no more there, somebody talks, or they are to stay` : ''}`);
    return { lines };
  }
  // At most so long, the film or a part of it: beat by beat from the shot that stands longest, of those in which nobody talks, nothing lands and which no line speaks of.
  const its = film.shots.filter((s) => !wish.part || s.part === wish.part);
  const name = wish.part ?? 'the film';
  const has = !wish.part ? film.frames : its.length ? its.at(-1).to - its[0].from + its[0].hole : 0;
  const most = Math.floor(wish.s * fps + 0.001);
  const over = has - most + more;
  if (has <= most) { note.read.push(`${name} is ${clock(has / fps)}, and may be ${clock(wish.s)}`); return { lines }; }
  const talk = new Set(wordsHeard(film, know, fps, { any: true }).flatMap((x) => film.shots.filter((s) => x.from < s.to && x.to > s.from)));
  const free = its.filter((s) => s.row.kind === 'pic' && !talk.has(s) && !s.voices.length && !held.has(key(s)) && !changed.has(key(s)) && !s.line?.asks?.land);
  const long = new Map(free.map((s) => [s, s.to - s.from]));
  let left = over;
  const beatOf = (s) => { const c = songAt(s.from); return c?.song.beat_s ? c.song.beat_s * fps : fps * 0.4; }; const took = new Map();
  while (left > 0) { const best = free.filter((s) => long.get(s) - beatOf(s) >= Math.max(LEAST_S * fps, (s.to - s.from) * 0.5)).sort((a, b) => long.get(b) - long.get(a))[0]; if (!best) break; const n = (took.get(best) ?? 0) + 1; took.set(best, n); const now = best.to - best.from - Math.round(n * beatOf(best)); left -= long.get(best) - now; long.set(best, now); }
  if (left > 0) return { problem: { line: wish.n, text: `${wish.part ?? 'The film'} is ${clock(has / fps)}, ${s2((has - most) / fps)} s more than ${clock(wish.s)}. Only ${s2((over - left) / fps)} s of that can be taken from shots in which nobody talks without making one of them less than half as long. Take some out first: drop V5. The shortest way: ${free.sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, 5).map((s) => `${s.part} ${s.id} (${s2((s.to - s.from) / fps)} s)`).join(', ')}.` } };
  for (const s of film.shots) if (took.has(s)) change(s, long.get(s), wish.n);
  note.read.push(`${name} was ${clock(has / fps)}: ${s2((over - left) / fps)} s are taken from the ends of its ${took.size} longest shots in which nobody talks, ${s2(Math.min(...[...took.keys()].map((s) => s.to - s.from - long.get(s))) / fps)} to ${s2(Math.max(...[...took.keys()].map((s) => s.to - s.from - long.get(s))) / fps)} s of each. "keep Monday V5" in the same call holds one back`);
  return { lines };
}
