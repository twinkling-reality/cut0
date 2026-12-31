// The owner's rules inside Techniques (techniques.js): what the left list's sections hold, what the
// chosen rule says about itself, and the one panel where a suggestion is answered, a rule written,
// and one that stands changed or dropped. techniques.js draws the list, the pictures of the shots
// that break a rule and the commands; this module keeps what was read and what is being written.
//
// Reads, from this daemon only: /api/board/rules (his rules and what waits for his answer),
// /api/board/rules/one (one of them with the shots that break it), /api/board/rules/reading (how
// the words he is typing would be measured, and what they would catch now). It writes with one owner
// action, `rule`: the reach he presses is the answer (src/owner-rules.mjs).
//
// A rule or a suggestion he drops keeps its row and its place while the page is open, and the key
// that dropped it takes it back, as a kept shot is let go on the version page (shots.js).
//
// What breaks a rule is said of the film he is working on (`in_film`); what only other versions break
// stands under it, and in the facts. The film plays the shots of a version as he picked it, so when
// its file was saved again since, the file as it is now is one of those others, and its name says that
// it changed (`changed_since`). Rules nothing checks stand last in their section under one label, so
// none of them reads as kept. A rule that clashes with another says so in its facts, and a suggestion
// that does says so before he takes it.
//
// The page follows the log (follow): what an agent suggests comes into the list as it is said. What
// he stands on is as he read it until he goes elsewhere.
import { h, fill } from './view.js';
import { offFront } from './version-words.js';
import { questionBlock } from './question.js';

// A row of the list: "s:" a suggestion, "r:" a rule that stands, "new" the row that writes one.
export const NEW = 'new';
export const isRule = (key) => key === NEW || /^[rs]:/.test(key ?? '');
// Up to this many rows stand whole; a longer section shows a window of SHOWN, and a line at each
// end it was cut at with how many are past it.
const WHOLE = 8;
const SHOWN = 6;
// The owner action's own limit on a rule's words (owner-rules.mjs TEXT_MAX).
const MOST = 500;
const READ_MS = 180;
// After one answer the next is taken only this much later, so a quick second press answers nothing.
export const QUIET_MS = 500;
// Told of a change, the rules are read again this much later, once for all told in between.
const FOLLOW_MS = 400;
const FACTS = 8;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function day(t, year = false) {
  const d = new Date(t ?? NaN);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year ? ` ${d.getFullYear()}` : ''}`;
}
const plain = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
// How far a rule reaches, as a fact of it; and the heading its section has in the left list.
const REACH = { work: 'This Film', person: 'All Films' };
const reachName = (r) => REACH[r?.level] ?? r?.name ?? (r?.level === 'outlet' ? 'This Channel' : 'This Identity');
const HEADINGS = { suggested: 'Suggested', person: 'My Rules', work: 'Film Rules' };
const headingOf = (r) => HEADINGS[r?.level] ?? `${r?.name ?? (r?.level === 'outlet' ? 'Channel' : 'Identity')} rules`;
// The answer that keeps a rule there.
const keepFor = (r) => `Keep for ${reachName(r)}`;

// What he did that a suggestion rests on, counted (owner-rules.mjs acts): after "You", and after how
// many. An option is a pick that was not among versions.
const DID = { kept_shot: ['kept', 'shot'], asked_back: ['asked back', 'shot'], locked_part: ['locked', 'part'], picked: ['picked', 'version'], gave_verdict: ['judged', 'version'], dropped_suggestion: ['dropped', 'suggestion'], corrected_label: ['named', 'clip'] };
const listed = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0] ?? '');
const wordFor = (a) => (a.of === 'option' ? 'option' : DID[a.act][1]);
const known = (acts) => (Array.isArray(acts) ? acts : []).filter((a) => DID[a.act]);
// How long the shots among them are, for a rule about a shot's length.
const lasting = (l) => (l ? `${l.shortest_s === l.longest_s ? '' : `${l.shortest_s} to `}${l.longest_s}\u00a0s` : null);
const withLengths = (said, acts, l) => (!said || !l ? said : `${said}, ${known(acts).every((a) => ['kept_shot', 'asked_back'].includes(a.act)) ? '' : 'the shots '}${lasting(l)}`);
export const youDid = (acts, lengths) => withLengths(known(acts).length ? `You ${listed(known(acts).map((a) => `${DID[a.act][0]} ${count(a.count, wordFor(a))}`))} like this` : null, acts, lengths);
const restsOn = (acts, lengths) => withLengths(known(acts).length ? known(acts).map((a) => `${count(a.count, wordFor(a))} you ${DID[a.act][0]}`).join(', ') : null, acts, lengths);
// Over the shots he acted on, what he did with them.
const ACTED = { kept_shot: 'Shots you kept', asked_back: 'Shots you asked back', locked_part: 'In parts you locked', picked: 'In versions you picked', gave_verdict: 'In versions you judged' };

// A version's name with its part's, which a label of his often says already: then a comma keeps the two
// apart where the label has only a space ("Ferry v5" stays). And, of the file of one he picked, that it
// changed since, in the read's own words.
function labelWords({ label, part }) {
  const own = offFront(label ?? '', part);
  const front = own && label.slice(0, -own.length);
  return own && /[^\s,:\-\u2010-\u2015]\s+$/.test(front) && !/^v\d/i.test(own) ? `${front.trimEnd()}, ${own}` : label;
}
export const versionName = (v) => [v.part && !plain(v.label).includes(plain(v.part)) ? v.part : null, labelWords(v), v.changed_since?.line].filter(Boolean).join(', ');

// Where a rule is checked, and how when its own words do not say it: never more than the engine
// does. Null for one that nothing checks.
function checkedOn(checked, text) {
  if (!checked.length) return null;
  const own = checked.length === 1 && plain(checked[0].says) === plain(text);
  const on = (where) => checked.every((c) => c.on === where);
  const where = on('exports') ? 'every export' : on('film') ? 'the whole film, in Review' : 'every version';
  return own ? where : `${where}: ${checked.map((c) => c.says.charAt(0).toLowerCase() + c.says.slice(1)).join(', ')}`;
}
const checkedFact = (checked, text, can) => { const on = checkedOn(checked, text); return on ? `On ${on}` : can?.length ? ['Not yet', ...can.map((c) => c.says).filter((x) => plain(x) !== plain(text))].join(' \u00b7 ') : 'No, agents are told it'; };
// The same in the panel, of words not taken yet, or of a rule that already stands.
const checkedLine = (checked, text, stands = false) => {
  const on = checkedOn(checked, text);
  return on ? `${stands ? 'Checked' : 'Will be checked'} on ${on}` : `Agents ${stands ? 'are' : 'will be'} told it. Nothing checks it.`;
};
// The measures a shot's own length decides: its length then stands with its name.
export const byLength = (checked) => checked.some((c) => ['shot.length', 'hold.payoff'].includes(c.measure));

// His words a suggestion rests on, one saying or a few, as they stand inside one pair of quotation marks.
export function hisWords(s) {
  const all = (s.quote ? [s.quote] : s.quotes ?? []).map(tidy);
  return all.length ? `${all.slice(0, -1).join('\u201d, \u201c')}${all.length > 1 ? '\u201d and \u201c' : ''}${all.at(-1)}` : null;
}

// A suggestion in the words of the one question block (question.js), with what each answer sends: who
// suggests it and when, the rule, what it rests on (what he did, what he said), what will check it and
// what it clashes with, the answers, and the agent's own reason last. An agent that asks to widen a rule
// he has is not answered with a drop: it stays in this film, or goes as far as it asks.
export function ruleWords(s, { project = null } = {}) {
  const did = youDid(s.acts, s.lengths);
  const his = hisWords(s), said = his ? `\u201c${his}\u201d` : null;
  const when = day(s.time);
  const who = s.from === 'seen' ? tidy(s.line).replace(/\.$/, '')
    : s.from === 'said' ? (s.times === 1 ? `Said Once \u00b7 ${day(s.last)}` : `You said it ${s.times} times, last on ${day(s.last)}`)
    : s.from === 'lift' && s.asked ? `Wanted for All Films \u00b7 ${day(s.time)}`
    : s.from === 'lift' && s.works?.length >= 2 ? `Seen in ${s.works.join(' and ')}: apply to ${reachName(s.reach)}?`
    : s.from === 'lift' && s.told ? `${s.by ?? 'An agent'} says you asked for it in ${s.reach?.level === 'person' ? 'all your work' : reachName(s.reach)}, ${when}`
    : s.from === 'lift' ? `${s.by ?? 'An agent'} asks for it in ${s.reach?.level === 'person' ? 'all your work' : reachName(s.reach)}, ${when}`
      : s.from === 'film' ? [`From ${s.film?.title ?? 'an earlier film'}`, when].filter(Boolean).join(', ')
      : [`Suggested${s.by ? ` by ${s.by}` : ''}`, when].filter(Boolean).join(', ');
  const to = s.from === 'lift' ? s.reach : { level: 'person' };
  const send = { op: 'rule', project, suggestion: s.id };
  const answers = [
    { label: keepFor({ level: 'work' }), send: { ...send, level: 'work' } },
    { label: keepFor(to), send: { ...send, level: to.level } },
    ...(s.from === 'lift' ? [] : [{ label: 'Drop', send: { ...send, drop: true } }]),
  ].map((a) => ({ note: null, on: false, done: a.label, ...a }));
  return {
    who, question: tidy(s.text), said: did && said ? `${did}${s.lengths ? ',' : ''} and said ${said}` : did ?? (said ? `You said ${said}` : null),
    lines: [], notes: [s.checked ? checkedLine(s.checked, s.text, s.from === 'lift' && !s.not_yet) : null, clashLine(s.clashes)].filter(Boolean),
    answers, more: s.why ? tidy(s.why).replace(/^\p{Ll}/u, (c) => c.toUpperCase()) : null,
  };
}
// The rules a rule clashes with, in one line.
function clashLine(list) {
  if (!list?.length) return null;
  const said = list.slice(0, 2).map((c) => `\u201c${c.text}\u201d`);
  return `Clashes with ${said.join(list.length > 2 ? ', ' : ' and ')}${list.length > 2 ? ` and ${count(list.length - 2, 'more rule')}` : ''}`;
}

// `changed` draws the page again; `went(key)` goes to a row after something was written.
export function createRules({ api, project, changed, went }) {
  const q = (o) => new URLSearchParams({ project, ...o }).toString();
  const R = {
    data: null, failed: false, one: new Map(), start: {}, panel: null,
    // `chosen` the row he stands on; `read` what it was when he came to it, where the log has moved on
    // since. `stays` the rows that are no longer there and keep their place: those he dropped, until
    // the page is closed, and one answered somewhere else, until he goes elsewhere. `late` nothing
    // waited when the list was last read, so a suggestion comes in under his rules and moves none.
    chosen: null, read: null, stays: new Map(), late: false,
    // When what an answer led to was shown (QUIET_MS).
    shown: -Infinity,
    load, follow, find, sections, window: windowed, page, choose, evidence, facts, draw: drawPanel, drawAsked, close, write, edit, done, answer, choices,
    busy: () => !!R.panel?.busy, typing: () => !!R.panel?.typing,
  };
  let gone = false;
  let told = 0;
  let turn = 0;
  R.end = () => { gone = true; clearTimeout(reader); clearTimeout(told); };

  const readRules = () => api.read(`/api/board/rules?${q()}`).catch(() => null);
  const partsOf = (r) => ({ rules: r.rules, suggested: Array.isArray(r.suggested) ? r.suggested : [], film: Array.isArray(r.broken_in_film) ? r.broken_in_film : [] });
  function take(r) {
    const there = R.data?.suggested.length || [...R.stays.values()].some((x) => x.section === 'suggested');
    R.late = !!R.data && (there ? R.late : true);
    R.data = partsOf(r);
    // Dropped here and taken back in another window: it is there again.
    for (const key of [...R.stays.keys()]) if (inData(key)) R.stays.delete(key);
  }
  async function load() {
    const mine = ++turn;
    const r = await readRules();
    if (mine !== turn) return;
    R.failed = !Array.isArray(r?.rules);
    if (R.failed) R.data = null; else take(r);
    R.read = null;
    R.one.clear();
  }
  // The page is told that the log moved on.
  function follow() { if (!gone && !told) told = setTimeout(look, FOLLOW_MS); }
  async function look() {
    told = 0;
    if (gone) return;
    if (R.busy()) { follow(); return; }
    // Not read when the page opened: read now.
    if (!R.data) { if (R.failed) { await load(); if (!gone) changed(); } return; }
    const mine = turn;
    const r = await readRules();
    if (gone || mine !== turn || R.busy() || !Array.isArray(r?.rules)) return;
    if (JSON.stringify(partsOf(r)) === JSON.stringify(R.data)) return;
    const key = R.chosen;
    const on = find(key);
    const at = placeOf(key);
    take(r);
    if (on && !R.stays.has(key)) {
      const fresh = inData(key);
      if (!fresh) R.stays.set(key, { ...at, item: on.item });
      else if (JSON.stringify(fresh) !== JSON.stringify(on.item)) R.read = { key, item: on.item };
    }
    for (const id of [...R.one.keys()]) if (id !== on?.item.id) R.one.delete(id);
    changed();
  }
  const listOf = (key) => (key?.startsWith('s:') ? R.data?.suggested : key?.startsWith('r:') ? R.data?.rules : null) ?? [];
  const inData = (key) => listOf(key).find((x) => x.id === key.slice(2)) ?? null;
  // What a row is: { kind, item }, `kind` suggestion, rule or dropped.
  function find(key) {
    const stays = R.stays.get(key);
    const item = stays?.item ?? (R.read?.key === key ? R.read.item : inData(key));
    return item ? { kind: stays?.dropped ? 'dropped' : key.startsWith('s:') ? 'suggestion' : 'rule', item } : null;
  }
  // Where a row stands: its section, and how many rows are over it there.
  function placeOf(key) {
    for (const s of sections()) {
      const at = s.rows.findIndex((r) => r.key === key && key !== NEW);
      if (at >= 0) return { section: s.key, heading: s.heading, at };
    }
    return null;
  }

  // ---------- the left list ----------

  // SUGGESTED while something waits; MY RULES, and an identity's or an outlet's, when a rule reaches
  // that far; FILM RULES always, for it holds the row that writes a rule. In each, the rules that are
  // checked and then those nothing checks.
  const sectionOf = (reach) => (HEADINGS[reach.level] ? reach.level : `${reach.level}:${reachName(reach)}`);
  const unchecked = (key) => key.startsWith('r:') && !find(key).item.checked.length;
  function sections() {
    if (R.failed) return [{ key: 'work', heading: HEADINGS.work, rows: [], empty: 'Your rules could not be read.', again: () => load().then(() => { if (!gone) changed(); }) }];
    if (!R.data) return [];
    const add = { key: NEW, skip: true, node: h('span', { class: 'tq-new' }, h('span', { text: 'New Rule' }), h('span', { class: 'frame-key', text: 'N' })) };
    // A number and its unit stay on one line of the row.
    const said = (t) => t.replace(/(\d) (?=\p{L})/gu, '$1\u00a0');
    const row = (key) => {
      const { kind, item } = find(key);
      return { key, text: said(item.text), ...(kind === 'dropped' ? { pale: true, word: 'Dropped' } : kind === 'rule' ? { broken: brokenNow(item) } : {}) };
    };
    // Each section's rows in order, those that only keep their place among them.
    const all = new Map([['suggested', { heading: HEADINGS.suggested, keys: [] }], ['person', { heading: HEADINGS.person, keys: [] }]]);
    const put = (key, heading, k) => { if (!all.has(key)) all.set(key, { heading, keys: [] }); all.get(key).keys.push(k); };
    for (const s of R.data.suggested) put('suggested', null, `s:${s.id}`);
    for (const { id } of R.data.rules) {
      const { reach } = find(`r:${id}`).item;
      put(sectionOf(reach), headingOf(reach), `r:${id}`);
    }
    const last = (s) => { s.keys = [...s.keys.filter((k) => !unchecked(k)), ...s.keys.filter(unchecked)]; };
    all.forEach(last);
    for (const [key, x] of [...R.stays].sort((a, b) => a[1].at - b[1].at)) {
      if (!all.has(x.section)) all.set(x.section, { heading: x.heading, keys: [] });
      all.get(x.section).keys.splice(x.at, 0, key);
    }
    all.forEach(last);
    const inFilm = new Map(R.data.film.map((f) => [sectionOf(f.reach), broken(f.shots, f.versions)]));
    const here = all.get('work') ?? { heading: HEADINGS.work, keys: [] };
    all.delete('work');
    const out = [...all, ['work', here]].filter(([key, s]) => key === 'work' || s.keys.length)
      .map(([key, s]) => ({ key, heading: s.heading, count: s.keys.filter(inData).length || null, broken: inFilm.get(key) ?? null, rows: [...s.keys.map(row), ...(key === 'suggested' ? [] : [add])] }));
    return R.late && out[0].key === 'suggested' ? [...out.slice(1), out[0]] : out;
  }
  // How much of the film breaks a rule: its shots, or its versions where no one shot does. Null when
  // nothing in the film does, whatever other versions do.
  const broken = (shots, versions) => (versions ? (shots ? count(shots, 'shot') : count(versions, 'version')).replace(' ', '\u00a0') : null);
  function brokenNow(r) {
    const now = r.broken.filter((b) => b.in_film);
    return broken(now.reduce((n, b) => n + b.shots, 0), now.length);
  }
  // What of a long section stands in the list: the window the chosen row is in, else where it was
  // left; at each end it was cut, one line with the count of the rest, which moves it on. Over the
  // first in sight of those nothing checks, the label that says so.
  function windowed(s, chosen) {
    const rows = s.rows.filter((r) => r.key !== NEW);
    const said = (list) => { const i = list.findIndex((r) => unchecked(r.key)); return list.map((r, k) => (k === i ? { ...r, over: 'Not checked' } : r)); };
    if (rows.length <= WHOLE) return { ...s, rows: [...said(rows), ...s.rows.filter((r) => r.key === NEW)] };
    const last = rows.length - SHOWN;
    const at = rows.findIndex((r) => r.key === chosen);
    let from = Math.min(last, R.start[s.key] ?? 0);
    if (at >= 0 && R.seen !== chosen) {
      if (at < from) from = at;
      else if (at >= from + SHOWN) from = at - SHOWN + 1;
    }
    if (at >= 0) R.seen = chosen;
    R.start[s.key] = from;
    const line = (key, text) => ({ key, text, pale: true });
    return { ...s, rows: [
      ...(from ? [line(`up:${s.key}`, `${from} before`)] : []), ...said(rows.slice(from, from + SHOWN)),
      ...(from < last ? [line(`on:${s.key}`, `and ${last - from} more`)] : []), ...s.rows.filter((r) => r.key === NEW)] };
  }
  // One of those two lines pressed: the window a page on or back, the chosen rule left as it is.
  function page(key) {
    const m = /^(up|on):(.+)$/.exec(key ?? '');
    if (!m) return false;
    R.start[m[2]] = Math.max(0, (R.start[m[2]] ?? 0) + (m[1] === 'on' ? SHOWN : -SHOWN));
    return true;
  }

  // ---------- the chosen one ----------

  // A row chosen: what it holds is read, and a suggestion opens the panel, for the press that
  // answers it.
  function choose(key) {
    if (key !== R.chosen) {
      // Left behind, what was kept as he read it goes the way of the log.
      const was = R.stays.get(R.chosen);
      if (was && !was.dropped) R.stays.delete(R.chosen);
      if (R.read) { R.one.delete(R.read.item.id); R.read = null; }
      R.chosen = key;
    }
    const x = find(key);
    R.panel = x?.kind === 'suggestion' ? panel('take', x.item) : x?.kind === 'dropped' ? panel('dropped', x.item) : key === NEW ? panel('new', null) : null;
    if (x && x.kind !== 'dropped' && !R.one.has(x.item.id)) {
      const { id } = x.item;
      api.read(`/api/board/rules/one?${q({ rule: id })}`).then((r) => { R.one.set(id, r); }, () => { R.one.set(id, { shots: [] }); }).then(() => { if (!gone) changed(); });
    }
  }
  const panel = (mode, item) => ({ mode, item, text: null, typing: mode === 'new', value: '', reading: null, line: null, busy: false });
  // The shots to show for a row: those that break the rule, or, while nothing is taken yet, those
  // its words would catch as the film stands. Null while they are being read. `acted`: the shots he
  // acted on that a suggestion rests on, each `under` what he did; they come first.
  function evidence(key) {
    const p = R.panel;
    const x = find(key);
    const acted = x?.kind === 'suggestion' ? (R.one.get(x.item.id)?.acted ?? []).filter((s) => ACTED[s.act]).map((s) => ({ ...s, under: ACTED[s.act] })) : [];
    if (p?.text) return { acted, would: true, shots: p.reading?.shots ?? (p.was ?? null), read: !!p.reading, lengths: byLength(p.reading?.checked ?? p.item?.checked ?? []) };
    if (!x) return { acted, would: true, shots: [], read: false };
    if (x.kind === 'dropped') return { acted, would: false, shots: [], read: true };
    const one = R.one.get(x.item.id);
    return { acted, would: x.kind === 'suggestion' || !!x.item.can_check, shots: one ? one.shots ?? [] : null, read: !!one, lengths: byLength(x.item.can_check ?? x.item.checked) };
  }
  // The rules a rule clashes with: each in its own words, and the section it is in; what a platform
  // refuses as it is on record.
  function clashFact(r) {
    const list = r.clashes ?? [];
    const here = headingOf(r.reach);
    const said = list.slice(0, 2).map((c) => (!c.reach || headingOf(c.reach) === here ? c.text : `${c.text}, in ${headingOf(c.reach)}`));
    return said.length ? [...said, ...(list.length > 2 ? [`${list.length - 2} more`] : [])].join('; ') : null;
  }
  // What a standing rule says of itself, at most eight lines: [label, value, name, long].
  function facts(r) {
    const out = [];
    const put = (k, v, id, long = false) => { if (v && out.length < FACTS) out.push([k, v, id, long]); };
    put('You Said', r.said ? `\u201c${r.said}\u201d` : null, 'said', true);
    put('Rests on', restsOn(r.acts, r.lengths), 'acts');
    put('Suggested By', r.suggested ? r.suggested.by ?? 'An agent' : null, 'suggested');
    put('Passed On', r.passed_on ? (r.passed_on.by ? `By ${r.passed_on.by}` : 'By an agent') : null, 'passed');
    put('Since', day(r.time, true), 'since');
    put('Reaches', `${reachName(r.reach)}${r.made_in ? `, from ${r.made_in}` : ''}`, 'reach');
    put('Checked', checkedFact(r.checked, r.text, r.can_check), 'checked');
    put('Clashes With', clashFact(r), 'clash', true);
    // What they said since that goes the other way, twice and more with nothing for it after.
    put('Since Then', r.against, 'against', true);
    // The film first, with the number its row says; then what other versions have.
    const [now, others] = [r.broken.filter((b) => b.in_film), r.broken.filter((b) => !b.in_film)];
    const by = (list, what) => {
      const shots = list.reduce((n, b) => n + b.shots, 0);
      const where = list.length === 1 && !what ? versionName(list[0]) : count(list.length, what ?? 'version');
      return shots ? `${count(shots, 'shot')} in ${where}` : where;
    };
    put('Broken By', [now.length && by(now), others.length && by(others, 'other version')].filter(Boolean).join(', and ') || null, 'broken');
    // Of the parts that have had enough versions, in the read's own words: Broken by is of the whole film.
    // That there are too few to say is the last of the facts, where there is room for it.
    const over = r.over_versions;
    put('Then and Now', over?.then || over?.now ? over.line : null, 'then');
    // How much of them was read, where that is not all; and of the film by itself, where it breaks it nowhere.
    put('Not broken in', r.kept ? `${count(r.kept, 'version')}${r.read ? `: ${r.read}` : ''}` : null, 'kept');
    put('In the Film', r.film_read ? `Kept in ${r.film_read}` : null, 'film');
    put('Not read in', r.unread ? count(r.unread, 'version') : null, 'unread');
    put('Set Aside', r.aside, 'aside');
    r.before.slice(0, 2).forEach((b, i) => put(i ? 'Earlier' : 'Before', `${b.text ?? reachName({ level: b.level })}, until ${day(b.until)}`, `before${i || ''}`));
    put('Then and Now', over?.too_few ? over.line : null, 'then');
    return out;
  }

  // ---------- the panel ----------

  // The answers as numbered: kept for this film, kept for all his work, dropped. A rule an agent asks
  // to widen stays in this film or goes as far as it asks; it is not dropped from here. The key that
  // dropped one takes it back.
  function choices() {
    const p = R.panel;
    if (!p || (p.mode === 'new' && !p.text)) return [];
    if (p.mode === 'dropped') return [{ n: 3, label: 'Take Back', back: true }];
    // One passed on from a chat is not measured before he keeps it himself, so its own reach is an answer too.
    const now = p.mode === 'change' && !p.text && !p.item.can_check ? p.item.reach.level : null;
    const to = p.mode === 'take' && p.item.from === 'lift' ? p.item.reach : { level: 'person' };
    return [
      { n: 1, label: keepFor({ level: 'work' }), level: 'work', on: now === 'work' },
      { n: 2, label: keepFor(to), level: to.level, on: now === to.level },
      ...(p.mode === 'new' || p.item?.from === 'lift' ? [] : [{ n: 3, label: 'Drop', drop: true }]),
    ];
  }
  // The panel for a rule that stands (change) or for a new one; `at` the field takes the keys.
  function write(key) {
    const x = find(key);
    R.panel = x ? panel('change', x.item) : panel('new', null);
  }
  function close() { R.panel = null; clearTimeout(reader); }
  // The field takes the keys, holding the rule's words, chosen whole: typing replaces them.
  function edit() {
    const p = R.panel;
    if (!p || p.busy) return;
    if (!p.typing) { p.typing = true; p.value = p.text ?? p.item?.text ?? ''; p.whole = true; }
    changed();
  }
  // Return, or the keys gone elsewhere: the words stand over the answers and the field is empty.
  function done() {
    const p = R.panel;
    if (!p?.typing) return;
    p.typing = false;
    p.value = '';
    changed();
  }
  let reader = 0;
  function typed(value) {
    const p = R.panel;
    const was = p.text;
    const text = tidy(value);
    p.value = value;
    p.line = null;
    p.text = text && text !== p.item?.text ? text : null;
    if (p.text === was) return;
    clearTimeout(reader);
    p.was = p.reading?.shots ?? p.was ?? R.one.get(p.item?.id)?.shots;
    p.reading = null;
    if (p.text) reader = setTimeout(async () => {
      const r = await api.read(`/api/board/rules/reading?${q({ text: p.text, ...(p.item ? { rule: p.item.id } : {}) })}`).catch(() => null);
      if (gone || R.panel !== p || p.text !== text) return;
      p.reading = { checked: r?.checked ?? [], clashes: r?.clashes ?? [], shots: r?.shots ?? [], failed: !r };
      changed();
    }, READ_MS);
    changed();
  }
  // One press: the suggestion taken at that reach, in his words when he gave them; the rule changed,
  // written or dropped; a drop taken back. What was written is read again, and the page goes to what
  // it became, or to the next one waiting. After a drop it stays: the same key takes it back.
  async function answer(n) {
    const p = R.panel;
    const c = choices().find((x) => x.n === n);
    if (!p || p.busy || !c || performance.now() - R.shown < QUIET_MS) return;
    if (c.on) { close(); changed(); return; }
    const lead = (to) => { R.shown = performance.now(); went(to); };
    const { item } = p;
    const key = R.chosen;
    const op = { op: 'rule', project };
    if (c.back) op.take_back = item.id;
    else if (p.mode === 'take') op.suggestion = item.id;
    else if (p.mode === 'change') op.rule = item.id;
    if (c.drop) op.drop = true;
    else if (!c.back) { op.level = c.level; if (p.text) op.text = p.text; }
    Object.assign(p, { busy: true, typing: false, value: '', line: null });
    const next = p.mode === 'take' && !c.drop ? nextWaiting(item.id) : null;
    const at = item ? placeOf(key) : null;
    changed();
    let wrote;
    try { wrote = await api.act([op]); } catch (e) {
      if (gone) return;
      p.busy = false;
      if (e?.status === 404) await load();
      if (gone) return;
      // Taken back in another window: it stands again, and the page shows it.
      if (c.back && find(key)?.kind !== 'dropped') { R.panel = null; lead(key); return; }
      p.line = e?.status === 404 ? 'It was answered somewhere else.' : e?.line ?? 'Nothing was changed.';
      // Answered there, it keeps its place until he goes elsewhere.
      if (item && !find(key)) R.stays.set(key, { ...at, item });
      changed();
      return;
    }
    if (c.drop) R.stays.set(key, { ...at, item, dropped: true });
    await load();
    if (gone) return;
    if (!c.drop) R.stays.delete(key);
    R.panel = null;
    if (c.drop || c.back) { lead(key); return; }
    const refs = new Set((wrote?.events ?? []).map((e) => e.ref));
    const made = R.data?.rules.find((r) => refs.has(r.id)) ?? R.data?.rules.find((r) => r.id === item?.id) ?? R.data?.rules.find((r) => r.text === (op.text ?? item?.text));
    lead(next && find(next) ? next : made ? `r:${made.id}` : null);
  }
  function nextWaiting(id) {
    const list = R.data?.suggested ?? [];
    const i = list.findIndex((s) => s.id === id);
    const s = list[i + 1] ?? list[i - 1];
    return s ? `s:${s.id}` : null;
  }

  // His line: what he did, what he said, or both. Of his words two lines, cut between two words;
  // pressed, the whole of it.
  function quote(e, text, did, p) {
    if (!text) { e.textContent = did; e.classList.remove('more'); e.onclick = null; return; }
    const said = (t) => { e.textContent = `${did ? `${did}${p.item.lengths ? ',' : ''} and said` : 'You Said'} \u201c${t}\u201d`; };
    const most = 2 * parseFloat(getComputedStyle(e).lineHeight) + 1;
    said(text);
    const long = e.scrollHeight > most;
    e.classList.toggle('more', long);
    e.onclick = long ? () => { p.all = !p.all; changed(); } : null;
    if (!long || p.all) return;
    const words = text.split(' ');
    let [lo, hi] = [1, words.length - 1];
    while (lo < hi) {
      const n = Math.ceil((lo + hi) / 2);
      said(`${words.slice(0, n).join(' ').replace(/[.,;:]+$/, '')}\u2026`);
      if (e.scrollHeight > most) hi = n - 1; else lo = n;
    }
    said(`${words.slice(0, lo).join(' ').replace(/[.,;:]+$/, '')}\u2026`);
  }

  // The field he types a rule's words in, kept across drawings with its focus and its words.
  function fieldOf(p) {
    const field = h('input', { class: 'field tq-field', type: 'text', maxlength: String(MOST), autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Your Words' });
    field.addEventListener('input', () => typed(field.value));
    field.addEventListener('focus', () => { if (R.panel === p && !p.typing) edit(); });
    field.addEventListener('blur', () => { if (R.panel === p && document.hasFocus()) done(); });
    return field;
  }
  function fillField(field, p) {
    field.disabled = p.busy;
    if (field.value !== p.value) field.value = p.value;
    if (p.typing && document.activeElement !== field) field.focus({ preventScroll: true });
    else if (!p.typing && document.activeElement === field) field.blur();
    if (p.whole) { p.whole = false; field.select(); }
  }
  // What is known of the words he typed, or of the rule as it was suggested: what will check it, and what
  // it clashes with. Where shots would break it: taking it tells and checks, and leaves every cut as it is.
  function notesOf(p) {
    const s = p.mode === 'take' ? p.item : null;
    // While typed words are being read nothing is said of them.
    const how = p.text ? p.reading && (p.reading.failed ? 'It could not be read whether this can be checked.' : checkedLine(p.reading.checked, p.text)) : s ? checkedLine(s.checked, s.text, s.from === 'lift' && !s.not_yet) : p.item?.can_check ? checkedLine(p.item.can_check, p.item.text) : null;
    const hits = evidence(R.chosen);
    return { how: how && /^Will be checked/.test(how) && hits.would && hits.shots?.length ? `${how}. Nothing is cut.` : how, clash: p.text ? clashLine(p.reading?.clashes) : s ? clashLine(s.clashes) : null };
  }

  // A suggestion to answer, or one he dropped: the one question block (question.js), where a rule's own
  // words stand; under it the field, while he answers in words of his. Returns its height.
  const asks = (p) => p?.mode === 'take' || p?.mode === 'dropped';
  function drawAsked(box, { x, w, top, bottom, calm }) {
    let el = box.querySelector(':scope > .tq-asked');
    const p = asks(R.panel) ? R.panel : null;
    if (!p) { el?.remove(); return 0; }
    if (el && el.owner !== p) { el.remove(); el = null; }
    const opened = !el;
    if (!el) {
      const field = fieldOf(p);
      el = h('div', { class: 'tq-asked pg-one', onmousedown: (ev) => { if (ev.target !== field) ev.preventDefault(); } }, h('div', {}), field);
      el.owner = p;
      box.append(el);
    }
    const s = p.mode === 'take' ? p.item : null;
    const said = ruleWords(p.item, { project });
    const { how, clash } = notesOf(p);
    const words = {
      ...said, who: !s ? 'You dropped it' : p.text ? 'Your Own Words' : said.who, question: p.text ?? said.question, said: s ? said.said : null,
      notes: s ? [how || (p.text ? '\u00a0' : null), clash].filter(Boolean) : [], more: s && !p.text ? said.more : null,
      answers: choices().map((c) => ({ key: String(c.n), label: c.label, note: null, on: !!c.on })),
    };
    const block = questionBlock(words, { press: (id) => answer(Number(id.slice(7))), busy: p.busy, quiet: p.typing });
    if (p.line) block.prepend(h('p', { class: 'reading-said', text: p.line }));
    const field = el.lastChild;
    fill(el, [block, field]);
    field.hidden = !p.typing;
    field.placeholder = 'Your rule, in your own words';
    fillField(field, p);
    Object.assign(el.style, { left: `${x}px`, top: `${top}px`, width: `${w}px`, maxHeight: `${bottom - top}px` });
    const his = el.querySelector('.reading-his');
    if (his) quote(his, hisWords(s), youDid(s.acts, s.lengths), p);
    if (opened && !calm) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
    return el.offsetHeight;
  }

  // The panel in `box`, for a rule he writes or changes: kept across drawings so the field keeps its
  // focus and its words. Its bottom edge is fixed at `bottom`; it grows upward, never past `top`.
  // Returns its height.
  function drawPanel(box, { x, w, top, bottom, calm }) {
    let el = box.querySelector(':scope > .tq-panel');
    const p = asks(R.panel) ? null : R.panel;
    if (!p) { el?.remove(); return 0; }
    if (el && el.owner !== p) { el.remove(); el = null; }
    const opened = !el;
    if (!el) {
      const field = fieldOf(p);
      el = h('section', { class: 'tq-panel pg-one', onmousedown: (ev) => { if (ev.target !== field) ev.preventDefault(); } },
        h('div', { class: 'tq-panel-head' }, h('span', { class: 'tq-panel-name' })), h('p', { class: 'tq-panel-by' }), h('p', { class: 'tq-panel-rule' }), h('p', { class: 'tq-panel-checked' }), h('p', { class: 'tq-panel-clash' }),
        h('div', { class: 'tq-choices' }), field);
      el.owner = p;
      box.append(el);
    }
    const [name, by, rule, checked, clash, row, field] = ['.tq-panel-name', '.tq-panel-by', '.tq-panel-rule', '.tq-panel-checked', '.tq-panel-clash', '.tq-choices', '.tq-field'].map((k) => el.querySelector(k));
    const set = (e, text) => { e.textContent = text ?? ''; e.hidden = !text; };
    el.dataset.mode = p.mode;
    name.textContent = p.mode === 'new' ? 'New Rule' : 'Change Rule';
    el.setAttribute('aria-label', name.textContent);
    set(by, p.line);
    by.classList.toggle('said', !!p.line);
    set(rule, p.text);
    const notes = notesOf(p);
    checked.textContent = notes.how || '\u00a0';
    checked.hidden = !p.text && !notes.how;
    set(clash, notes.clash);
    fill(row, choices().map((c) => h('button', { class: `tq-choice${c.on ? ' on' : ''}`, type: 'button', 'data-choice': String(c.n), disabled: p.busy, onmousedown: (ev) => ev.preventDefault(), onclick: () => answer(c.n) },
      h('span', { class: 'frame-key', text: String(c.n) }), h('span', { class: 'frame-label', text: c.label }))), `${p.mode} ${p.text}`);
    row.hidden = !row.childElementCount;
    row.classList.toggle('typing', p.typing);
    field.placeholder = p.mode === 'new' ? 'Your rule, in your own words' : 'Other words';
    fillField(field, p);
    Object.assign(el.style, { left: `${x}px`, width: `${w}px`, maxHeight: `${bottom - top}px`, top: '0px' });
    // The answers on one line when they fit it, else one under another.
    row.classList.remove('stood');
    if (!row.hidden) row.classList.toggle('stood', row.scrollHeight > row.firstElementChild.offsetHeight + 1);
    // Its height as laid out, whatever the opening has it at.
    const tall = el.offsetHeight;
    el.style.top = `${bottom - tall}px`;
    if (opened && !calm) {
      el.style.transformOrigin = '0 100%';
      el.animate([{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
    }
    return tall;
  }
  return R;
}
