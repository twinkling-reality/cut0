// What cut0 learned of the person from what they say, keep, throw out and change over the cuts of a film (learned-seen.mjs,
// learned-ways.mjs), in words, and to whom it is told:
//
//   an agent, before it acts   the few ways that are about what it does (agent-loop/brief.mjs, kit/lay.mjs): how the person wants it,
//                              with their own words, and the shots of the film that are as they did not want them. A leaning and
//                              no rule: never a fault, and nothing is stopped by it.
//   the person, as a question  one that came back often enough is offered as a rule, with what they said and where (owner-rules.mjs).
//                              What they said once and meant for more than the moment (learned-once.mjs) they are asked about once
//                              too: whether it holds for this film, or for every film
//   both                       a rule they have gone against twice since is said, and nothing is done about it
//
// Who may make a rule of it: the person, in cut0; or by saying so in the chat, which an agent passes on (relay, a verdict with
// `suggestion`). Such a rule stands as passed on, for this film alone, and never as a check. Where they say that it is for every
// film, that waits for their own press in cut0: nobody else widens a rule. Where cut0 hears the chats of the film
// (claude-code/heard.mjs) the words have to be among what the person typed since. An agent is told of nothing that rests on
// what it may not see, and what it cannot be told of it cannot take either: to it there is no such suggestion.
import { formatClock } from './clock.mjs';
import { leaningsOf } from './leaning.mjs';
import { OWNER, occasionsOf, partKeys, signsOf, wordsNamed } from './learned-seen.mjs';
import { FEWEST, hasSign, isOf, offered, shotsFor, waysOf } from './learned-ways.mjs';
import { reaches } from './levels.mjs';
import { forgettable } from './newest.mjs';
import { readerKey } from './reader-key.mjs';
import { readSwitches } from './claude-code/settings.mjs';
import { wideIn } from './learned-once.mjs';
import { ORIGIN, ruleAsked } from './learned-yes.mjs';
import { Refusal } from './refusal.mjs';
import { FILM } from './scenes.mjs';
import { inferProjectRoot, partsKept, sentMark } from './sent-films.mjs';

const MOST_TOLD = 4;
const MOST_QUOTES = 3;
const MOST_SHOTS = 6;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${COUNT[n] ?? n} times`);
const listed = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] ?? '');
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const secs = (n) => String(Math.round(n * 10) / 10);
const clock = (s) => formatClock(s, { hours: true, floor: true });

// ---------- in words ----------

// The shots a way holds for: "with a face in them". It says what was measured, and no more.
const WITH = {
  face: ['with a face in them', 'with no face in them'], people: ['with somebody in them', 'with nobody in them'], speech: ['in which somebody speaks', 'in which nobody speaks'],
  photo: ['that are photos', 'that are no photos'], opening: ['at the start of the film', 'after the start'], ending: ['at the end of the film', 'before the end'], begins: ['that begin a part', ''], ends: ['that end a part', ''],
};
// part: how a part is called, where that is another than how any word is told.
function which(way, plain = String, part = plain) {
  const s = way.sign;
  if (!s) return '';
  if (s.word) return ` with \u201c${plain(s.key)}\u201d`;
  if (s.key.startsWith('in ')) return ` in ${part(way.on.at(-1)?.part ?? s.key.slice(3))}`;
  if (s.key.startsWith('seen ')) return ` with \u201c${plain(s.key.slice(5).replace(/_/g, ' '))}\u201d in them`;
  return ` ${WITH[s.key][s.is ? 0 : 1]}`;
}
// For more and for less of an axis: what is asked for, and the same as a rule.
const AXIS = { long: ['longer', 'shorter'], loud: ['louder', 'quieter'], fast: ['faster', 'slower'], bright: ['brighter', 'darker'], warm: ['warmer', 'colder'], close: ['closer', 'wider'], big: ['bigger', 'smaller'], 'late start': ['later', 'earlier'], 'late end': ['later', 'earlier'], 'late any': ['later', 'earlier'] };
const THING = { song: 'music', voice: 'voices', sound: 'sound', film: 'film', part: 'parts' };
// "Later music" says not whether it is to begin later or to go on for longer.
const EDGE_OF = { 'late start': 'start', 'late end': 'end' };
const edge = (way) => EDGE_OF[way.axis] && `${EDGE_OF[way.axis]}${['here', 'voice', 'part'].includes(way.of) ? '' : 's'}`;
export function wantOf(way, plain = String, part = plain) {
  const at = which(way, plain, part);
  const word = AXIS[way.axis]?.[way.dir > 0 ? 0 : 1];
  if (way.axis === 'in') return way.dir > 0 ? `shots${at} to stay` : `shots${at} out of the film`;
  if (way.axis === 'some') return `${way.dir > 0 ? 'more' : 'less'} ${THING[way.of] ?? plain(way.of)}`;
  if (edge(way)) return way.of === 'here' ? `shots${at} that ${edge(way)} ${word}` : `${way.of === 'film' ? 'a ' : ''}${THING[way.of] ?? plain(way.of)} that ${edge(way)} ${word}${at ? ` under shots${at}` : ''}`;
  if (way.of === 'here') return `${word} shots${at}`;
  return `${way.of === 'film' ? 'a ' : ''}${word} ${THING[way.of] ?? plain(way.of)}${at ? ` under shots${at}` : ''}`;
}
export function ruleOf(way, plain = String, part = plain) {
  const at = which(way, plain, part);
  const word = AXIS[way.axis]?.[way.dir > 0 ? 0 : 1];
  if (way.axis === 'in') return way.dir > 0 ? `Shots${at} stay in` : `No shots${at}`;
  if (way.axis === 'some') return cap(wantOf(way, plain));
  if (edge(way)) return `${way.of === 'here' ? `Shots${at}` : cap(THING[way.of] ?? plain(way.of))} ${edge(way)} ${word}${way.of !== 'here' && at ? ` under shots${at}` : ''}`;
  if (way.of === 'here') return way.axis === 'long' ? (way.dir > 0 ? `Hold shots${at} longer` : `Keep shots${at} shorter`) : `Shots${at} ${word}`;
  return `${cap(THING[way.of] ?? plain(way.of))} ${word}${at ? ` under shots${at}` : ''}`;
}
// Where it was, as they would know it: the parts, or the times where all of it was in one.
function placesOf(on, plain, part) {
  const parts = [...new Set(on.map((o) => o.part).filter(Boolean))];
  if (parts.length > 1) return listed((parts.length > 4 ? parts.slice(-4) : parts).map((p) => `in ${part(p)}`));
  const at = on.filter((o) => o.clock).slice(-4).map((o) => `${o.clock} of ${plain(o.cut)}`);
  return at.length ? `at ${listed(at)}` : '';
}
// What they said, each once, the newest of them: a way that rests on what they did has none.
const quotesOf = (on, most = MOST_QUOTES) => { const out = []; for (const o of [...on].reverse()) if (o.text && !out.some((q) => q.toLowerCase() === o.text.toLowerCase())) out.push(o.text); return out.slice(0, most); };
// "You asked three times for longer shots with a face in them: in Lake, in Car and in Last day."
export function youSaid(way, { plain = String, part = plain, who = 'You' } = {}) {
  const [said, did, made] = [way.on.filter((o) => o.how === 'said'), way.on.filter((o) => o.how === 'did'), way.on.filter((o) => o.how === 'changed')];
  const at = placesOf(way.on, plain, part);
  const shots = `shots${which(way, plain, part)}`;
  const word = AXIS[way.axis]?.[way.dir > 0 ? 0 : 1];
  const all = said.length + (way.axis === 'in' && way.dir < 0 ? did.length : 0);
  const what = [
    all ? `asked ${times(all)} for ${wantOf(way, plain, part)}` : null,
    way.axis === 'in' && way.dir > 0 && did.length ? `kept ${COUNT[did.length] ?? did.length} ${shots}` : null,
    made.length ? (way.axis === 'in' ? `${way.dir > 0 ? 'put back' : 'took out'} ${COUNT[made.length] ?? made.length} ${all ? 'yourself' : shots}` : `made ${COUNT[made.length] ?? made.length} ${all ? `${word} yourself` : `${shots} ${word}`}`) : null,
  ].filter(Boolean);
  const text = `${who} ${listed(what)}${at ? `: ${at}` : ''}.${way.against ? ` ${cap(times(way.against))} it was the other way.` : ''}${way.before ? ' Before that it was the other way.' : ''}`;
  return who === 'You' ? text : text.replaceAll('yourself', 'themselves');
}

// ---------- read once ----------

const memo = forgettable();
// A film whose folder cannot be read just now, as on a disk that is locked, has said nothing: the rules of the person are there without it.
const NOTHING = Object.freeze({ ways: [], offers: [], seen: { list: [], cuts: [], answered: new Set() } });
// { ways, offers, seen }: the ways of a film as a reader may know them; those that may be offered to the person as a rule; and all they rest on.
export function learnedIn(store, project, reader = OWNER, given = {}) {
  try { return readOnce(store, project, reader, given); } catch (e) { if (e?.syscall) return NOTHING; throw e; }
}
function readOnce(store, project, reader, { root = null }) {
  const at = root ?? inferProjectRoot(store, project);
  const key = `${store.head().hash}\0${sentMark(store, project, at)}\0${at}\0${partsKept(store, project) ? 1 : 0}`;
  let held = memo.get(store);
  if (held?.key !== key) memo.set(store, held = { key, of: new Map() });
  // What is held back from an agent hangs on the clip and not on who asks alone: only a reader that is the same is answered the same.
  const k = `${project}\0${readerKey(reader, project)}`;
  if (!held.of.has(k)) {
    const seen = occasionsOf(store, project, { reader, root: at, agents: false });
    const ways = waysOf(seen);
    held.of.set(k, { seen, ways, offers: ways.filter(offered) });
  }
  return held.of.get(k);
}

// What they answered already, a rule that was made of it, whatever became of it since, or a no: { ids, since }, since: for each thing a way is of, the
// newest answer, as after a yes or a no it takes as many new ones again before they are asked about the same thing in other shots. A no that
// an agent passed on and cut0 did not hear itself keeps it from the agents alone: the person still finds it in cut0.
function answeredIn(store, project, reader) {
  const had = new Map();
  for (const r of store.db.prepare("SELECT event, kind, author, json_extract(data, '$.origin') AS origin, json_extract(data, '$.quote_verified') AS heard FROM precedents WHERE project = ? AND json_extract(data, '$.origin') LIKE 'suggestion:%'").all(project)) if (r.kind === 'rule' || r.author === 'owner' || r.heard || !reader.owner) had.set(r.origin.slice(ORIGIN.length), r.event);
  for (const e of store.db.prepare("SELECT id, payload FROM events WHERE project = ? AND kind = 'check' AND actor_type = 'owner' AND COALESCE(json_extract(payload, '$.decline'), json_extract(payload, '$.take_back')) LIKE '%:%' ORDER BY id").all(project)) {
    const p = parse(e.payload) ?? {};
    if (p.take_back) had.delete(p.take_back); else had.set(p.decline, e.id);
  }
  const since = new Map();
  for (const [id, event] of had) for (const l of leansOf(ORIGIN + id, '')) { const k = `${l.axis} ${l.of} ${l.dir}`; since.set(k, Math.max(event, since.get(k) ?? 0)); }
  return { ids: had, since };
}
const ID = /^t\d+$/;
// The ways to ask the person about, the surest first: { id, text, line, quotes, times, last, cites, private, way }.
// newly: ids of what was only now said, for those alone that it took these to be sure of, so that nobody is asked at each word; and after
// them for what was said once among these (saidOnce).
export function suggestionsIn(store, project, reader = OWNER, { plain = String, newly = null } = {}) {
  const now = learnedIn(store, project, reader);
  const were = newly && now.offers.length ? new Set(waysOf({ ...now.seen, list: now.seen.list.filter((o) => !newly.has(o.id)) }).filter(offered).map((w) => w.key)) : null;
  const offers = were ? now.offers.filter((w) => !were.has(w.key)) : now.offers;
  const once = newly ? saidOnce(store, project, reader, { plain, newly }) : [];
  if (!offers.length) return once;
  const had = answeredIn(store, project, reader);
  // A rule of theirs that says the same already.
  const kept = keptAs(store, project);
  const rules = rulesOf(store, project);
  const asked = (w) => { const at = had.since.get(`${w.axis} ${w.of} ${w.dir}`); return had.ids.has(w.key) || (at !== undefined && w.on.filter((o) => (o.event ?? 0) > at).length < FEWEST); };
  return [...offers.filter((w) => !asked(w) && !rules.some((r) => saysIt(r, w))).map((way) => ({
    id: way.key, text: ruleOf(way, plain), kept: ruleOf(way, plain, (s) => plain(kept(s))), line: youSaid(way, { plain }), quotes: quotesOf(way.on), times: way.seen, last: way.last,
    cites: [...new Set([...way.on, ...way.not].map((o) => o.id).filter((id) => ID.test(id)))].slice(-50), private: [...way.on, ...way.not].some((o) => o.private), way,
  })), ...once];
}
// Said at a time of a cut, of a clip, or as the answer to a suggestion.
const OF_ONE = /^(?:watch|clip|suggestion):/;
// What they said of no one place and meant for more than the moment, and gave no answer about yet, the newest first: as the suggestions above, with
// `once`: { rule }, the rule of this film an agent passed it on as, or null where it is a note. The same words said again are one, by the first of them.
// newly: ids of what was only now said, for those alone that were never said before.
export function saidOnce(store, project, reader = OWNER, { plain = String, newly = null } = {}) {
  const by = new Map();
  for (const r of store.db.prepare(`SELECT id, event, time, kind, scope, scene, class, data FROM precedents WHERE project = ? AND author = 'relayed' AND kind IN ('note', 'rule', 'rejection', 'correction')
    AND status IN ('standing', 'open') AND superseded_by IS NULL AND decision IS NULL ORDER BY event`).all(project)) {
    if ((r.scene && r.scene !== FILM) || !reader.seen(project, r.class)) continue;
    const d = parse(r.data) ?? {};
    if (typeof d.text !== 'string' || d.words_kind === 'paraphrase' || d.question || d.thread || OF_ONE.test(d.origin ?? '')) continue;
    const rule = r.kind === 'rule' || r.scope !== 'item';
    const text = wideIn(d.text, { rule });
    if (!text) continue;
    const had = by.get(bare(text)) ?? { ids: [], first: r.time, rule: null, private: false };
    by.set(bare(text), { ...had, ids: [...had.ids, r.id], text, event: r.event, last: r.time, rule: rule ? r.id : had.rule, private: had.private || r.class !== 'D' });
  }
  if (!by.size || (newly && ![...by.values()].some((x) => x.ids.every((id) => newly.has(id))))) return [];
  const { ids: had } = answeredIn(store, project, reader);
  const rules = rulesOf(store, project, reader, { all: true });
  // Said by a rule already: one of theirs in any words, and for what is a rule of this film itself one that reaches further.
  const ruled = (words, x) => { const leans = leansOf(null, x.text); return rules.some((r) => !x.ids.includes(r.id) && (r.wide || !x.rule) && (bare(r.text) === words || (leans.length > 0 && leans.every((l) => saysIt(r, l))))); };
  return [...by].filter(([words, x]) => (!newly || x.ids.every((id) => newly.has(id))) && !x.ids.some((id) => had.has(`said:${id}`)) && !rules.some((r) => r.wide && r.id === x.rule) && !ruled(words, x))
    .map(([, x]) => x).sort((a, b) => b.event - a.event)
    .map((x) => ({ id: `said:${x.ids[0]}`, text: plain(x.text), kept: x.text, line: `You said \u201c${plain(x.text.length > 300 ? `${x.text.slice(0, 297)}...` : x.text)}\u201d.`, quotes: [], times: x.ids.length, first: x.first, last: x.last, cites: x.ids.slice(-50), private: x.private, once: { rule: x.rule } }));
}
// What cut0 writes down is read by agents: a part whose name the person keeps to themselves stands in it by its id.
const keptAs = (store, project) => {
  const of = partKeys(store, project);
  return (name) => { const r = store.sceneRow(project, of(name)); return r && r.class !== 'D' ? r.id : name; };
};
// Whether a rule says already what a way says. Brighter shots have a brighter sky; longer shots have no longer titles, and no longer music.
const saysIt = (r, w) => r.leans.some((l) => l.axis === w.axis && l.dir === w.dir && (l.of === w.of || (l.of === 'here' && (l.axis === 'bright' || l.axis === 'warm'))) && (!l.sign || (w.sign && l.sign.key === w.sign.key && l.sign.is === w.sign.is)));

// ---------- to an agent, before it acts ----------

const spanOf = ({ least, most }) => (secs(least) === secs(most) ? secs(least) : `${secs(least)} to ${secs(most)}`);
// How many of those they did themselves, without a word: ", two of them by their own hand".
function byHand(on, whose) {
  const n = on.filter((o) => o.how === 'changed').length;
  return n ? `, ${n === on.length ? '' : `${COUNT[n] ?? n} of them `}by ${whose} own hand` : '';
}
// One way as a line. shots: those of the film as it is now.
// short: on the page a chat starts with, where the ids are one ask away.
function lineOf(way, { plain, quoted, shots = [], name = null, short = false }) {
  const on = way.on.filter((o) => o.text);
  const said = quotesOf(on, short ? 1 : 2).map((q) => quoted(q, short ? 40 : 60));
  // What they changed themselves has no words and no address of its own.
  const ids = [...new Set(way.on.filter((o) => o.how !== 'changed').map((o) => o.id))].slice(-3);
  const often = `${times(way.seen)}${byHand(way.on, 'their')}`;
  const was = way.axis === 'long' && way.of === 'here' && way.from ? ` Those were ${spanOf(way.from)} s long.` : '';
  const now = shotsFor(way, shots);
  if (short) {
    const which = now.slice(0, MOST_SHOTS).map((s) => s.index);
    return `- ${cap(wantOf(way, plain))}: ${often}${way.against ? `, ${times(way.against)} the other way` : ''}${way.before ? ', the other way before' : ''}${said.length ? `, ${said[0]}` : ''}.${now.length && name ? ` Still so in ${plain(name)}: shot${now.length > 1 ? 's' : ''} ${listed(which)}${now.length > which.length ? ` and ${now.length - which.length} more` : ''}.` : was}`;
  }
  const like = now.length && name ? ` ${now.length} in ${plain(name)} ${now.length === 1 ? 'is' : 'are'} like that${now.length <= MOST_SHOTS ? `: ${now.map((s) => `shot ${s.index} (${clock(s.at_s)})`).join(', ')}` : ''}.` : '';
  return `- ${cap(wantOf(way, plain))}: ${often}, ${way.against ? `and ${times(way.against)} the other way` : way.before ? 'and the other way before that' : 'and never the other way'}${said.length ? `, as in ${said.join(' and ')}` : ''}${ids.length ? ` (${ids.join(', ')})` : ''}.${was}${like}`;
}
// The ways an agent is told as it starts, of the film or of the parts it works on: { head, lines, ask }. ask: the one to ask the person about, where what they
// said of the newest cut is among what it rests on, so that nobody is asked the same at every start.
export function toldBefore(store, project, reader, { plain = String, quoted = (s) => `"${s}"`, parts = null, most = MOST_TOLD, short = false } = {}) {
  const { ways, seen } = learnedIn(store, project, reader);
  const rules = rulesOf(store, project, reader);
  // What a rule says already is told with the rules.
  const open = ways.filter((w) => !rules.some((r) => saysIt(r, w)));
  const now = seen.cuts.at(-1);
  const shots = (now?.shots ?? []).filter((s) => !parts || parts(s.part));
  const lines = open.slice(0, most).map((w) => ({ text: lineOf(w, { plain, quoted, shots, name: now?.name ?? null, short }), id: null, key: w.key }));
  const late = seen.cuts.length ? Date.parse(seen.cuts.at(-1).time) || 0 : 0;
  const ask = suggestionsIn(store, project, reader, { plain }).find((s) => (Date.parse(s.last) || 0) >= late) ?? null;
  return { head: short ? 'Asked for again and again, and no rule:' : 'What they ask for again and again over the cuts. No rule of theirs: go by it where they said nothing else.', lines, ask: ask && askLine(ask, { quoted, short }) };
}
const questionOf = (s, line = s.line) => `${line} Shall that hold for this film${s.once ? ', or for every film' : ''}?`;
export const askLine = (s, { quoted = (t) => `"${t}"`, short = false } = {}) => `Ask them once, as you next write to them: ${quoted(questionOf(s), 400)} ${s.once ? `Pass on what they answer with relay, letter for letter: {"verdict": "rule", "suggestion": "${s.id}", "text": "<what they said>"}, or with "verdict": "no" where it is to hold for neither. Never answer it for them.` : short ? `What they say to it goes to relay, with "suggestion": "${s.id}". Never answer it for them.` : `If they say yes, pass their words on with relay: {"verdict": "rule", "suggestion": "${s.id}", "text": "<what they said>"}. A no the same way, with "verdict": "no". Never answer it for them.`}`;

// The shots of lists that are being made, against the ways: a line for each way that some of them are not as they wanted it. list: the shots
// in the order of the film, [{ clip, in_s, out_s, long, name, part, fresh }], fresh: false for one that was there before and is not told. No way is told that nearly all of them go against.
export function shotsAgainst(store, project, reader, list, { plain = String, quoted = (s) => `"${s}"` } = {}) {
  const ways = learnedIn(store, project, reader).ways.filter((w) => w.axis === 'long' && w.of === 'here');
  if (!ways.length || !list.length) return [];
  const has = signsOf(store, project, reader); const rules = rulesOf(store, project, reader); const partKey = partKeys(store, project);
  const long = list.reduce((n, s) => n + s.long, 0);
  let at = 0;
  const shots = list.map((s, i) => {
    const middle = at + s.long / 2; at += s.long;
    const shown = reader.owner || !s.clip || reader.shown({ asset: s.clip, in_s: s.in_s, out_s: s.out_s });
    return { ...s, shown, signs: shown ? { ...has(s.clip, s.in_s, s.out_s), opening: middle < 0.1 * long, ending: middle > 0.9 * long, begins: list[i - 1]?.part !== s.part, ends: list[i + 1]?.part !== s.part, [`in ${partKey(s.part)}`]: true } : {} };
  });
  const out = [];
  for (const w of ways) {
    const all = shotsFor(w, shots); const like = all.filter((s) => s.fresh !== false);
    if (!like.length || all.length > Math.max(3, 0.6 * list.length)) continue;
    const said = quotesOf(w.on, 1).map((q) => `, as in ${quoted(q, 60)}`).join(''); const rule = rules.find((r) => saysIt(r, w));
    out.push({ key: w.key, shots: like.map((s) => s.name), text: `${like.slice(0, MOST_SHOTS).map((s) => `${s.name} (${secs(s.long)} s)`).join(', ')}${like.length > MOST_SHOTS ? ` and ${like.length - MOST_SHOTS} more` : ''}: ${rule ? `their rule ${rule.id} is ${quoted(rule.text, 120)}` : w.on.every((o) => o.how === 'changed') ? `${youSaid(w, { plain, who: 'they' }).replace(/\.$/, '')}, by their own hand` : `they asked ${times(w.seen)} for ${wantOf(w, plain)}${byHand(w.on, 'their')}${said}`}. Those ${w.on.some((o) => o.text) ? 'they said it of ' : ''}were ${spanOf(w.from)} s long.` });
  }
  return out.slice(0, 2);
}

// ---------- the rules, and what they did since ----------

// The way a rule goes, by where it came from or by its own words: [{ axis, dir, of, sign }]. The same words are read once: every start of a
// chat holds all the rules against what they said.
const texts = new Map();
const MOST_TEXTS = 2000;
export function leansOf(origin, text) {
  const key = typeof origin === 'string' && origin.startsWith(ORIGIN) ? /^([^:]+):([^:]+):(more|less)(?::(.+?))?(:not)?$/.exec(origin.slice(ORIGIN.length)) : null;
  if (key) {
    const [, axis, of, way, sign, not] = key;
    const word = sign?.startsWith('word-'); const k = sign && (word ? sign.slice(5) : sign.replace(/^(seen|in)-/, '$1 '));
    return [{ axis: axis.replace(/-/g, ' '), of, dir: way === 'more' ? 1 : -1, sign: sign ? { key: k, is: !not, ...(word ? { word: true } : {}) } : null }];
  }
  if (!texts.has(text)) { if (texts.size >= MOST_TEXTS) texts.clear(); texts.set(text, leaningsOf(text).map((l) => { const [w, more] = [...wordsNamed(text, l)]; const sign = w && w !== l.of ? { key: w, is: true, word: true } : null; return { axis: l.axis, of: l.of, dir: l.dir, sign, ...(l.when || more || (!sign && BOUND.test(text)) ? { bound: true } : {}) }; })); }
  return texts.get(text);
}
// A rule in their own words that holds only for something: "if nobody speaks", "in the car". For what, cut0 cannot tell, so it says of none that it was gone against.
const BOUND = /\b(?:if|when|whenever|while|where|wherever|unless|until|till|during|before|after|once|as (?:long|soon) as|without|except|but|only|in|at|on|under|over|behind|for|with|between|from)\b/i;
// Of a rule in their own words: the way those go. One they made of a suggestion says what that said too, and whether it was gone against only their words tell.
const ownLeans = (origin, text) => [...leansOf(null, text), ...(typeof origin === 'string' && origin.startsWith(ORIGIN) ? leansOf(origin, '').map((l) => ({ ...l, bound: true })) : [])];
// Every rule of theirs that reaches the film, also one they gave in another for all of them (wide), with the way it goes. all: those that go no way, too.
function rulesOf(store, project, reader = OWNER, { all = false } = {}) {
  const rows = store.db.prepare(`SELECT p.id, p.project, p.event, p.time, p.class, p.data, l.level, l.identity, l.outlet FROM precedents p LEFT JOIN precedent_levels l ON l.precedent = p.id
    WHERE p.kind = 'rule' AND p.status = 'standing' AND p.author IN ('owner', 'relayed') AND (p.project = ? OR COALESCE(l.level, 'work') <> 'work') ORDER BY p.event`).all(project)
    .filter((r) => reaches(store.db, project, r) && (reader.owner || (reader.ruleSeen ?? reader.seen)(r.project, r.class ?? 'D')));
  const partKey = partKeys(store, project);
  // A part that was no part of the story when the rule was made is known by its id since.
  const now = (l) => (l.sign?.key.startsWith('in ') ? { ...l, sign: { ...l.sign, key: `in ${partKey(l.sign.key.slice(3))}` } } : l);
  return rows.map((r) => { const d = parse(r.data) ?? {}; const asked = ruleAsked(d); const text = asked?.text ?? d.text ?? ''; return { id: r.id, event: r.event, time: r.time, class: r.class, wide: (r.level ?? 'work') !== 'work', text, leans: (asked ? leansOf(d.origin, text) : ownLeans(d.origin, text)).map(now) }; }).filter((r) => all || r.leans.length);
}
// The rules they went against since they gave them, two times and more with nothing the rule's way after it:
// [{ rule, text, times, on: [{ id, text, cut, clock }], line }]. Nothing is done about it: the person says whether it still holds.
export function outgrown(store, project, reader = OWNER, { plain = String, quoted = (s) => `"${s}"`, who = 'you' } = {}) {
  const rules = rulesOf(store, project, reader);
  if (!rules.length) return [];
  const { seen } = learnedIn(store, project, reader); const aside = store.overridesIn(project);
  const out = [];
  for (const r of rules) {
    if (aside.has(r.id)) continue;
    for (const l of r.leans.filter((x) => !x.bound)) {
      const of = seen.list.filter((o) => o.by === 'person' && (o.event ?? 0) > r.event && isOf({ group: `${l.axis} ${l.of}`, sign: null }, o) && (!l.sign || hasSign(o.signs, l.sign) === l.sign.is || (l.sign.word && o.words.has(l.sign.key))));
      const last = of.findLastIndex((o) => o.dir === l.dir);
      const not = of.slice(last + 1);
      if (new Set(not.map((o) => o.key ?? o.id)).size < 2) continue;
      const on = not.slice(-3).map((o) => ({ id: o.id, text: o.text ?? null, cut: o.cut, clock: o.clock }));
      const words = on.slice(-2).map((o) => [o.text ? quoted(o.text, 60) : '', o.clock ? `at ${o.clock} of ${plain(o.cut)}` : ''].filter(Boolean).join(' ')).filter(Boolean);
      const hand = byHand(not, who === 'you' ? 'your' : 'their');
      out.push({ rule: r.id, text: r.text, times: not.length, on, line: `Since then ${who} ${hand ? 'wanted the opposite' : 'asked'} ${times(not.length)}${hand || ' for the opposite'}${words.length ? `: ${words.join(', ')}` : ''}.` });
      break;
    }
  }
  return out;
}

// ---------- their yes, in the chat ----------

// No letter beside it, and not \b, which does not know the last letter of s\u00ed as one.
const YES = /(?<![\p{L}\p{N}])(?:yes|yeah|yea|yep|yup|yess+|ya|ja|jawohl|oui|si|s\u00ed|sure|ok|okay|okey|k|absolutely|definitely|of course|certainly|right|correct|true|exactly|indeed|agreed|always|please do|do (?:that|it|so)|go (?:for it|ahead)|sounds (?:good|right|great|fine)|make (?:it|that) (?:a|the) rule|fine by me|good idea|works for me|that(?:'s| is) (?:right|it|good|fine))(?![\p{L}\p{N}])/iu;
// "Hold on, let me think", and not "hold on faces longer", which is what they are asked about.
const PAUSE = '(?:hold|hang) on(?=\\W*$|\\s*[^\\w\\s]|\\s+(?:(?:a|one) (?:sec|second|moment|minute)|let|wait|i)\\b)';
const NO = new RegExp(`\\b(?:${PAUSE}|no|nope|nah|not|never|don'?t|do not|isn'?t|won'?t|rather|only|just|but|except|unless|if|when|maybe|perhaps|depends|sometimes|nein|non)\\b|\\?\\s*$`, 'i');
// Said to the film they were asked of.
const HERE_ONLY = /\b(?:only|just) (?:for |in )?(?:this|the) (?:film|movie|video|one)\b|\b(?:for |in )?(?:this|the) (?:film|movie|video|one) only\b/gi;
// How far it is to hold. "Make the film longer" is of the film itself, and answers something else.
const HOW_FAR = /\b(?:for|in) (?:(?:all|every|each|any|of|the|this|my|our|whole|entire) ){0,3}(?:film|movie|video)s?\b|\bfor this one\b|\b(?:all|every|this) (?:(?:the|my|our) )?(?:film|movie|video)s?(?=\W*$)/gi;
// What may stand beside a yes without its saying something else.
const BESIDE = new Set(`please thanks thank you that this it the a an to in for of and so i we my me us is be do does make made rule rules hold holds keep all every always from now on good great
 should shall let lets s works thing fine perfect nice lovely love would like want oh ah well hey then as said asked bitte gerne danke gern immer`.split(/\s+/));
// A yes and nothing else, but for words of the rule itself: "yes, the first one" is an answer to another question.
export const plainYes = (text, rule = '') => {
  const t = straight(text).replace(HERE_ONLY, ' ').replace(HOW_FAR, ' ').replace(/\bthey (?=should\b)/gi, ' ');
  return YES.test(t) && saysNoMore(t, rule);
};
const straight = (t) => String(t ?? '').replace(/[\u2018\u2019]/g, "'");
// Nothing beside a yes that says something else.
function saysNoMore(t, rule) {
  if (NO.test(t)) return false;
  const one = (w) => w.replace(/s$/, ''); const own = new Set(bare(rule).trim().split(' ').map(one));
  return bare(t.replace(new RegExp(YES.source, 'giu'), ' ')).trim().split(' ').every((w) => !w || BESIDE.has(w) || own.has(one(w)));
}
// "For this film, or for every film?": 'every', 'film', or null where they say neither plainly. A yes by itself is for this film, as nothing
// reaches further than they say.
const A_FILM = '(?:film|movie|video|edit|reel|vlog|project|one)';
const EVERY = new RegExp(`\\b(?:(?:for|in|on|of) )?(?:(?:every|all|each|any)(?: (?:of|the|my|our|them|these|those|single|future|new|next|other))*(?: ${A_FILM}s?)?(?: of them)?|(?:my|our) ${A_FILM}s|both)\\b|\\b(?:everywhere|always|from now on|in general)\\b`, 'gi');
const THIS_FILM = new RegExp(`\\b(?:(?:only|just) )?(?:(?:for|in|on) )?(?:this|the) (?:(?:current|whole|entire) )?${A_FILM}(?: (?:only|alone))?(?: for now)?\\b|\\b(?:just|only) here\\b|\\bhere only\\b|^\\W*(?:just |only )?this\\W*$`, 'gi');
export function farOf(text, rule = '') {
  const t = straight(text).replace(/\bnot (?:(?:for|in) )?(?:every|all|each|any)\b[^,.;]*/gi, ' ');
  const [a, every] = [t.replace(EVERY, ' '), t.search(EVERY) >= 0];
  const [rest, film] = [a.replace(THIS_FILM, ' '), a.search(THIS_FILM) >= 0];
  if (!every && !film) return plainYes(t, rule) ? 'film' : null;
  return saysNoMore(every ? rest.replace(/\bjust\b/gi, ' ') : rest, rule) ? (every ? 'every' : 'film') : null;
}
const bare = (t) => ` ${String(t ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
// Said beside a yes it takes it back, or half of it: "yes. But not in the car."
const TURNS = new RegExp(`^\\W*(?:(?:oh|ah|hm+|well|and|sorry|ok|okay) )*(?:but|except|only|not|no|nope|nah|nein|non|wait|${PAUSE}|on second thoughts?|actually|unless|though|although|never ?mind|forget it|scratch that|don'?t|do not)\\b`, 'i');
// How long after it a message still belongs to the one before.
const SAME_BREATH_MS = 5 * 60 * 1000;
// Whether cut0 is to hear what they type about this film, and the sentence these words are from, where they typed it since `since`: { hears, heard, whole, turned }, turned: whether
// what they typed beside it, or right after it, takes it back.
// What they typed answers one question: what was passed on as the answer to another suggestion is none to this one.
export function typedSince(store, project, text, since) {
  const hears = [...readSwitches(store.db).folders.values()].some((f) => f.heard && f.project === project);
  const used = new Set(store.db.prepare("SELECT json_extract(data, '$.heard') AS id FROM precedents WHERE project = ? AND json_extract(data, '$.origin') LIKE 'suggestion:%'").all(project).map((r) => r.id));
  let next = null;
  try {
    for (const r of store.db.prepare('SELECT n, time, text FROM heard WHERE project = ? AND dropped IS NULL AND text IS NOT NULL ORDER BY n DESC LIMIT 400').all(project)) {
      const after = next; next = r;
      if (used.has(`hd${r.n}`) || (Date.parse(r.time) || 0) < since || !bare(r.text).includes(bare(text))) continue;
      const said = r.text.split(/(?<=[.!?])\s+|\n+/); const whole = said.find((x) => bare(x).includes(bare(text)));
      const beside = [...said.filter((x) => x !== whole), ...(after && Date.parse(after.time) - Date.parse(r.time) < SAME_BREATH_MS ? [after.text] : [])];
      return { hears, heard: `hd${r.n}`, whole: whole ?? text, turned: beside.some((x) => TURNS.test(x.replace(/[\u2018\u2019]/g, "'"))) };
    }
  } catch { /* nothing was ever heard */ }
  return { hears, heard: null };
}
// From when on they can have been asked: the first time that it was one to ask about, by when cut0 was told, as when a thing was said is what an agent says.
const toldAt = (o) => Date.parse(o.kept ?? o.time) || 0;
function askedFrom(seen, way) {
  const at = [...new Set(way.on.map(toldAt))].sort((a, b) => a - b);
  return at.find((x) => waysOf({ ...seen, list: seen.list.filter((o) => toldAt(o) <= x) }).filter(offered).some((w) => w.key === way.key)) ?? at.at(-1) ?? 0;
}
// What a relayed yes or no to a suggestion becomes: the precedent it is kept as, and what is said back. field: where the id stood.
// reader: the agent's own. mayHear: whether it may read what the person types.
export function takenBySaying(store, project, { id, text, no = false, words_kind = 'verbatim', said_at = null }, { reader, mayHear = false, field = 'suggestion', plain = String } = {}) {
  const s = typeof id === 'string' ? (id.startsWith('said:') ? saidOnce : suggestionsIn)(store, project, reader, { plain }).find((x) => x.id === id) : null;
  if (!s) throw new Refusal({ field, fix: 'there is no such suggestion waiting in this film: session_brief names the one to ask the person about, with its id.' }, 404);
  const at = field.replace(/suggestion$/, 'text');
  if (typeof text !== 'string' || !bare(text).trim() || words_kind !== 'verbatim') throw new Refusal({ field: at, fix: 'text is what the person said to it, letter for letter. Ask them first.' });
  const { hears, heard, whole, turned } = typedSince(store, project, text, s.once ? Date.parse(s.first) || 0 : askedFrom(learnedIn(store, project, reader).seen, s.way));
  const far = farOf(text, s.text);
  if (no && far) throw new Refusal({ field: at, fix: 'these words are a yes, and the verdict says no: nothing was kept. With verdict "rule" it is their yes.' });
  if (!no && !(far && (!whole || !mayHear || (farOf(whole, s.text) && !turned)))) throw new Refusal({ field: at, fix: 'these words are no plain yes, so no rule was made. Pass them on whole and without suggestion: as a rule in their own words where they gave one, else as a note.' });
  // The same answer whether the words are there or not, for an agent that may not read them.
  if (hears && (!mayHear || !heard)) throw new Refusal({ field: at, fix: mayHear ? 'cut0 hears what they type about this film, and these words are not in it since this came up. Ask them, and pass on what they type. They can also take it in cut0, under Rules.' : 'only they can take this one, in cut0, under Rules.' }, 403);
  const kept = keptAs(store, project);
  const asked = questionOf(s, s.once ? s.line : youSaid(s.way, { plain, part: (x) => plain(kept(x)) }));
  // What is a rule of this film already stays the rule it is, and the answer is kept as an answer that names it.
  const rule = s.once?.rule ?? null;
  const precedent = { text: text.trim(), words_kind: 'verbatim', question: rule || (no && s.once) ? asked : s.kept, context: asked.slice(0, 4000), origin: `${ORIGIN}${s.id}`, ...(no || rule ? { kind: 'note', scope: 'item', ...(rule ? { cites: [rule] } : {}) } : { kind: 'rule', scope: 'rule', cites: s.cites }) };
  if (heard && mayHear) precedent.heard = heard;
  if (s.private) precedent.class = 'P';
  if (said_at) precedent.said_at = said_at;
  const wide = far === 'every' ? 'They want it for every film, and only they can do that: one press in cut0, under Settings, Suggested. Tell them so.' : 'For all their films only they can set it, in cut0, under Rules.';
  return { precedent, taken: !no, line: no ? `It ${rule ? 'stays a rule of this film alone' : 'is no rule'}, and they are not asked again.` : `It ${rule ? 'stays a rule of this film' : 'is a rule of this film now, as they said so in the chat'}: ${s.text.replace(/[.!\s]+$/, '')}. ${wide}` };
}
// The rules of a film, passed on by an agent, of which they said in the chat that they are for every film: [{ rule, text, time }], the newest answer of each.
export function wantedWide(store, project) {
  const out = new Map();
  for (const r of store.db.prepare(`SELECT id, kind, time, data FROM precedents WHERE project = ? AND author = 'relayed' AND status IN ('standing', 'open') AND superseded_by IS NULL AND json_extract(data, '$.origin') LIKE 'suggestion:%' ORDER BY event`).all(project)) {
    const d = parse(r.data) ?? {};
    const rule = r.kind === 'rule' ? r.id : d.cites?.[0];
    if (rule && farOf(d.text, d.question) === 'every') out.set(rule, { rule, text: d.text, time: r.time });
  }
  return [...out.values()];
}
