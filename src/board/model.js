// The board's model: the story read (docs/reference/story.md) made into the film the chapters draw,
// the owner's pick shown before the daemon answers with the owner op it sends, what in the live
// stream means the story should be read again, and a parser for the stream. Pure: no DOM and no
// network; the page draws what these return. This is the only module that knows the read's shape
// and the ops' fields.

import { brokeWords } from './kept.js';
import { calledBy, onlyNumber } from './chat-words.js';
import { HIDDEN } from './version-words.js';
const MAX_DEPTH = 5; // the film and four levels under it

export class CanvasRefusal extends Error {
  constructor(line) {
    super(line);
    this.name = 'CanvasRefusal';
    this.line = line;
  }
}
const refuse = (line) => { throw new CanvasRefusal(line); };

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v) => (typeof v === 'string' && v ? v : null);
const list = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const r6 = (x) => Math.round(x * 1e6) / 1e6;
// Media the page loads comes from the daemon itself: a path on this origin, never another host. A
// backslash or a control character (which URL parsing turns into a slash or drops) is refused, and
// the path must stay on the origin it is resolved against.
const HERE = 'http://cut0.invalid';
const local = (u) => {
  if (typeof u !== 'string' || !u.startsWith('/') || /[\\\p{Cc}]/u.test(u)) return null;
  try { return new URL(u, HERE).origin === HERE ? u : null; } catch { return null; }
};
const nameOf = (raw) => str(raw?.name) ?? 'Untitled';
const names = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// Words from an agent as the owner reads them, on one line: breaks and tabs as spaces, and every
// control, direction and zero-width character gone, so nothing reorders, hides or rings.
const UNSEEN = /[​-‏‪-‮⁠-⁤⁦-⁩﻿؜]/g;
export function plain(s) {
  if (typeof s !== 'string') return null;
  const t = s.replace(/[\t\n\v\f\r\u0085\u2028\u2029]+/g, ' ').replace(UNSEEN, '').replace(/\p{Cc}/gu, '').replace(/ {2,}/g, ' ').trim();
  return t || null;
}

// Who asked for something or did it, from a read's `by`: "You" for the owner, an agent by its role's
// name (a chat that has only a number, "Chat 1", chat-words.js), "An agent" where the read knows the agent and its role has no name; null when no one is on
// record, and then what it is about is never shown as waiting.
function askerOf(by) {
  const o = obj(by);
  if (!o) return null;
  return o.owner === true ? 'You' : calledBy(plain(o.name), str(o.lane)) ?? (str(o.lane) ? 'An agent' : null);
}

// A URL's expiry (`exp`, in seconds since 1970), or null for none known: never taken as expired.
function expOf(url) {
  const e = url ? new URL(url, HERE).searchParams.get('exp') : null;
  const exp = e ? Number(e) : NaN;
  return Number.isFinite(exp) && exp > 0 ? exp : null;
}

// A preview: its status, its URL once ready (signed, until `exp`), and the request that asks for
// it. One the page asked for since the read (`made`, by id) stands in for the read's until the read
// has caught up with it; of two ready URLs, the one that expires later is used.
function previewOf(p, made) {
  const o = obj(p);
  if (!o) return null;
  const id = str(o.id);
  const m = id && made?.get(id);
  const read = str(o.status) ?? 'not made';
  const status = m && read !== 'ready' ? m.status : read;
  let url = null;
  if (status === 'ready') {
    const ours = read === 'ready' ? local(o.url) : null;
    const fresh = m?.status === 'ready' ? local(m.url) : null;
    url = ours && fresh ? ((expOf(fresh) ?? Infinity) > (expOf(ours) ?? Infinity) ? fresh : ours) : ours ?? fresh;
  }
  // A finished movie cut0 did not make has no request; its still is asked by its first shot.
  return { id, status, url, exp: expOf(url), ask: obj(o.request), still: obj(o.still) };
}

function versionOf(o, made) {
  const held = o.status === 'withheld' || obj(o.side)?.withheld != null || obj(o.preview)?.withheld != null;
  const preview = held ? null : previewOf(o.preview, made);
  return {
    id: o.id, label: plain(o.label) ?? o.id, branch: str(o.branch) ?? o.id, owner: obj(o.by)?.owner === true,
    duration: num(o.duration_s), status: str(o.status) ?? 'open', held, preview, song: songOf(o.song),
    // Which way it takes the part, in a few words, when the read gives them.
    direction: plain(o.direction) ?? null,
    // The name and the line its own file gives a version read from a folder; no line while its words are
    // kept back until he picks.
    own: plain(obj(o.followed)?.version),
    line: ((t) => (t === HIDDEN ? null : t))(plain(obj(o.followed)?.line)),
    // Whether it is the version in the film now (on a part's Final Cut versions).
    current: o.current === true,
    // The whole films it stood in, the newest first.
    films: list(o.films).map(obj).filter((x) => str(x?.id)).map((x) => ({ id: x.id, name: plain(x.name) ?? null, at: str(x.at) })),
    // Where it stands: done, building, not built or superseded.
    state: str(o.state),
    // What it waits on from the owner, in the agent's words, when the read says.
    waits: plain(o.held) ?? null,
    // Who held it and when, and the answers the hold offers (story.mjs held_by, held_time, held_options).
    waitsBy: askerOf(o.held_by),
    waitsTime: str(o.held_time),
    // When it was made, as the read's exact time (its day is `date`).
    time: str(o.time),
    waitsOptions: Array.isArray(o.held_options) ? o.held_options.map(obj).filter((x) => x && str(x.id) && plain(x.label)).map((x) => ({ id: x.id, label: plain(x.label), recommended: x.recommended === true, held: obj(x.side)?.withheld != null, preview: previewOf(x.preview, made), duration: num(x.duration_s), song: songOf(x.song) })) : [],
    waitsShot: shotOf(o.held_about, made),
    // Why it was made, in its maker's words, when the read says (its reasons' why, else rationale,
    // else note), and who wrote that by name when the read names them.
    reason: plain(obj(o.reasons)?.why) ?? plain(obj(o.reasons)?.rationale) ?? plain(obj(o.reasons)?.note) ?? null,
    writer: obj(o.by)?.owner === true ? null : calledBy(plain(obj(o.by)?.name), str(obj(o.by)?.lane)) ?? null,
    // Which chat made it here; none for a version read from a folder.
    lane: o.followed ? null : str(obj(o.by)?.lane),
    // When it was made, the verdict on it (status, words, who, when; withheld ones left out) and the
    // file it was exported as (its id and name, and the owner's download address when the read gives one).
    // One read from a folder is of the moment its file was saved, its time: the day of it is made here, in the time of
    // this Mac.
    date: o.followed ? null : str(o.date),
    saved: o.followed ? str(o.time) : null,
    verdict: verdictOf(o.verdict),
    file: exportOf(o.export),
    // What it broke of what he keeps and locked, in one line, long and short (kept.js), when it did.
    broke: brokeWords(o.keeps, str(o.branch) ?? o.id),
    // What stands against it (before-laid.mjs), three lines at most.
    stands: (Array.isArray(obj(o.before)?.lines) ? o.before.lines : []).map((l) => str(obj(l)?.text)).filter(Boolean).slice(0, 3),
  };
}
// The shot a question is about, or the few, as one thing to play (question-media.mjs).
function shotOf(x, made) {
  const o = obj(x);
  const preview = o && obj(o.side)?.withheld == null ? previewOf(o.preview, made) : null;
  return preview ? { preview, duration: num(o.duration_s), several: list(obj(o.side)?.ranges).length > 1 } : null;
}
// The song an answer plays: where it starts under its pictures, in seconds, null for a song by itself.
const songOf = (x) => { const o = obj(x); return o && str(o.asset) ? { at: num(o.at_s), silent: str(o.silent) } : null; };
function verdictOf(v) {
  const o = obj(v);
  if (!o || o.withheld != null || !str(o.status)) return null;
  return { status: o.status, text: plain(o.text), by: obj(o.by)?.owner === true ? 'you' : plain(obj(o.by)?.name) ?? null, at: str(o.at) };
}
function exportOf(v) {
  const o = obj(v);
  if (!o || o.withheld != null) return null;
  const name = plain(o.export_name) ?? plain(o.name);
  const url = local(o.url);
  return name || url ? { id: str(o.id), name: name ?? 'Exported file', url } : null;
}

// Seconds as the daemon writes them in a range: a number, a decimal string or an exact fraction ("7007/2000").
function seconds(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const m = /^\s*(-?\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*$/.exec(String(v ?? ''));
  if (!m) return 0;
  const t = m[2] ? Number(m[1]) / Number(m[2]) : Number(m[1]);
  return Number.isFinite(t) ? t : 0;
}

// A choice: a decision, a scene's versions, or a run's versions (kind run), which are picked with
// the run: each of those keeps its run, and its id is the file it is.
function choiceOf(c, made) {
  const o = obj(c);
  const id = str(o?.id);
  if (!id) return null;
  const kind = str(o.kind) ?? (id.startsWith('versions:') ? 'versions' : 'decision');
  if (kind !== 'versions' && kind !== 'decision' && kind !== 'run') return null;
  const run = kind === 'run' ? str(o.run) : null;
  if (kind === 'run' && !run) return null;
  const seen = new Set();
  const versions = [];
  for (const x of list(o.options)) {
    const v = obj(x);
    if (!str(v?.id) || seen.has(v.id)) continue;
    if (run && !str(v.version)) continue;
    seen.add(v.id);
    // A run's options are named by their key (A, B): as versions of the scene they are the files it made.
    versions.push(run ? { ...versionOf({ ...v, id: v.version }, made), run } : versionOf(v, made));
  }
  const passed = obj(o.relayed);
  return { id, kind, ...(run ? { run } : {}), question: str(o.question), status: str(o.status) ?? 'open', ruling: str(o.ruling), versions,
    // The question's background, and who asked when, as the read gives them (null when it does not);
    // the version it is about, when it names one; and, when an agent passed on his ruling from a chat,
    // who, when and his words: it waits for his own.
    context: str(o.context), asker: askerOf(o.by), time: str(o.time), about: str(o.branch), shot: shotOf(o.about, made),
    relayed: str(o.status) === 'relayed' && passed ? { by: askerOf(passed.by), time: str(passed.time), text: plain(passed.text) } : null };
}

// The tree, walked once. A scene without an id, a repeated id, or one past the deepest level is
// left out with everything inside it.
function sceneOf(raw, parent, depth, ctx) {
  const id = str(raw?.id);
  if (!id || ctx.byId.has(id) || depth >= MAX_DEPTH) return null;
  const inS = num(raw.film_in_s);
  let plays = str(obj(raw.plays)?.from) ?? 'nothing';
  const choices = list(raw.choices).map((c) => choiceOf(c, ctx.made)).filter(Boolean);
  let preview = plays === 'nothing' ? null : previewOf(raw.preview, ctx.made);
  // The scene's versions, with those a run made on it waiting for the owner's pick, and the one he
  // picked of a run: a file, which is in the film only once it is put there in Final Cut Pro, so it stays
  // until what the film plays here is newer.
  const own = choices.find((c) => c.kind === 'versions')?.versions ?? [];
  const since = own.find((v) => v.current || v.status === 'picked')?.time ?? '';
  const versions = [...own, ...choices.filter((c) => c.kind === 'run').flatMap((c) => (c.status === 'open' ? c.versions : c.versions.filter((v) => v.status === 'picked' && !(since > (v.time ?? '')))))];
  // Which version cut0 says is in the film here: the one he picked, else the one in the newest whole film an
  // agent saved ('film'), else the newest made ('newest'), which nobody has said is in the film. Where the film
  // itself has nothing here, or plays an older cut than it (later), the part is that version: its picture, what
  // plays, its shots and its length. `cut`: the older one, which still has its place in what the film plays.
  const told = obj(raw.in_film);
  const inIt = told && (told.by !== 'newest' || plays === 'nothing' || told.later === true) ? versions.find((v) => !v.run && (v.id === told.version || v.branch === told.version)) ?? null : null;
  const alone = !!inIt && plays === 'nothing' && inIt.state !== 'not built';
  const cut = !!inIt && told.later === true && plays !== 'nothing' ? { preview } : null;
  // What the scene plays now, its cut or the scenes inside it, is the owner's own version beside
  // the agents' when no option is the owner's: it plays until one is chosen, and is never chosen.
  // Who made a version comes from the read's `by` alone.
  if (versions.length && (plays === 'cut' || plays === 'scenes') && !versions.some((v) => v.owner)) {
    versions.unshift({ id: `${id}:now`, label: cut ? 'In Final Cut Pro' : 'As it plays', branch: `${id}:now`, owner: true, duration: Math.max(0, num(raw.film_out_s) - inS), status: 'playing', held: false, preview, now: true });
  }
  // What a pick plays, as the daemon names it: {branch} or {decision, option} (a bare id, from an
  // older read, as it is).
  const pick = plays === 'pick' ? raw.plays.version : null;
  const picked = pick == null ? null : typeof pick === 'string' ? pick
    : versions.find((v) => (str(pick.branch) && v.branch === pick.branch) || (str(pick.option) && v.id === pick.option))?.id ?? null;
  if (alone || cut) { plays = 'film'; preview = inIt.preview; }
  const node = {
    id, name: depth === 0 ? (str(raw.name) ?? 'Film') : nameOf(raw), parent, depth, index: 0,
    in: inS, out: Math.max(inS, alone ? inS + inIt.duration : num(raw.film_out_s)), plays, told: inIt ? str(told.by) : null,
    playing: inIt?.id ?? picked ?? versions.find((v) => v.current)?.id ?? versions.find((v) => v.owner)?.id ?? null,
    choices, versions, preview, cut,
    suggested: cut ? [] : list(raw.suggested).map(obj).filter(Boolean).map((s) => ({ at: num(s.at_s) })),
    children: [],
    // The threads this scene is in, as the read lists them.
    threads: list(raw.threads).map(str).filter(Boolean),
  };
  ctx.byId.set(id, node);
  for (const c of list(raw.children)) {
    const kid = sceneOf(obj(c), id, depth + 1, ctx);
    if (kid) { kid.index = node.children.length; node.children.push(kid); }
  }
  // How long it is in the film as it is now: in and out are its places in what plays.
  node.length = alone || (inIt && told.later === true) ? inIt.duration
    : node.children.length && plays !== 'pick' ? node.children.reduce((sum, kid) => sum + kid.length, 0) : node.out - node.in;
  return node;
}

// A refusal of the owner's act, in the page's own words: what the owner did (named from the page's
// own read) and why cut0 refused, from the answer's status and the reason codes it names. The
// daemon's line is never shown or rewritten: it is written for agents.
const REFUSED_WHY = {
  secret: 'A key cut0 keeps secret was in the text. Take it out and send it again.',
  own_key: 'A chat\'s key was in the text. Take it out and send it again. If anyone saw it, disconnect that chat and connect it again.',
  own_link: 'A link that opens cut0 as you was in the text. Take it out and send it again.',
};
const REFUSED_STATUS = {
  409: 'It does not fit the story as it is now.',
  404: 'What it names is no longer there; the story is shown as it is now.',
  410: 'What it names is no longer there; the story is shown as it is now.',
  403: 'That is not open to change here.',
  429: 'cut0 is busy. Try again in a moment.',
};
export function refusalWords(op, refused, film, plain = false) {
  const o = obj(op) ?? {};
  const n = (id) => (film?.byId?.has(id) ? `"${film.byId.get(id).name}"` : 'a scene');
  let what = 'do that';
  if (o.op === 'scene') {
    what = o.action === 'merge' ? `merge ${names(list(o.scenes).map(n))}` : o.action === 'split' ? `split ${n(o.scene)}`
      : o.action === 'order' ? 'move the scene' : `change ${n(o.scene)}`;
  } else if (o.op === 'precedent') what = 'keep your note';
  else if (o.op === 'story_pick') what = plain ? 'take your answer' : 'play that version';
  else if (o.op === 'scene_answer') what = o.answer === 'accept' ? 'take the change' : 'decline the change';
  const codes = list(obj(refused)?.problems).map((p) => str(obj(p)?.why)).filter((w) => w && Object.hasOwn(REFUSED_WHY, w));
  const status = obj(refused)?.status;
  const reason = codes.length ? REFUSED_WHY[codes[0]] : Object.hasOwn(REFUSED_STATUS, status) ? REFUSED_STATUS[status] : 'cut0 cannot do that as it stands.';
  return `cut0 did not ${what}. ${reason}`;
}

export function normalize(read, made = null) {
  const r = obj(read) ?? {};
  const ctx = { byId: new Map(), made };
  const rawFilm = obj(r.film) ?? {};
  const root = sceneOf({ ...rawFilm, id: str(rawFilm.id) ?? 'film' }, null, 0, ctx);
  return { project: str(r.project), root, byId: ctx.byId, unplaced: list(r.unplaced).map((c) => choiceOf(c, made)).filter(Boolean), proposals: list(r.proposals).map(obj).filter((p) => p && str(p.id) && (str(p.status) ?? 'open') === 'open').map(proposalOf) };
}
// A change to the film's parts an agent proposes, waiting for the owner (story.mjs proposalOut):
// what it does, the part it names, who and when, and its reason once revealed.
function proposalOf(p) {
  const by = obj(p.by);
  const reasons = obj(p.reasons);
  return {
    id: p.id, action: str(p.action) ?? 'change',
    at: str(p.scene) ?? str(p.parent) ?? list(p.scenes).map(str).find(Boolean) ?? null,
    by: askerOf(by), time: str(p.time),
    name: plain(p.name), names: list(p.names).map(plain).filter(Boolean), scenes: list(p.scenes).map(str).filter(Boolean),
    children: list(p.children).map(str).filter(Boolean), at_s: p.at_s, role: plain(p.role), line: plain(p.line),
    after: str(p.planned_after) ?? str(p.after), parts: list(p.parts).length || list(p.sequences).length,
    hidden: !reasons || reasons.withheld != null, reason: plain(reasons?.reason) ?? null,
  };
}

// The frame of the film at a time in it, in seconds: the ask for the smallest scene that plays there,
// from as far into what it plays as the time is into the scene. FRAME_S long, two or three frames, so
// the first picture of a wider stretch never stands in for a moment where the film shows none. Null
// where nothing plays, or before the parts are read. These are times in what the film itself plays: where a part
// is a version made after its cut there, they are that cut's.
const FRAME_S = 0.1;
const laid = (n) => (n.cut ? n.cut.preview : n.preview);
export function frameAsk(film, t) {
  if (!film || typeof t !== 'number' || !Number.isFinite(t)) return null;
  let at = null;
  for (let n = film.root; n; n = n.children.find((c) => t >= c.in && t < c.out)) if (laid(n)?.ask?.of && t >= n.in && t < n.out) at = n;
  if (!at) return null;
  const { ask } = laid(at);
  const from = r6(seconds(ask.of.in) + t - at.in);
  return { ...ask, of: { ...ask.of, in: from, out: r6(from + FRAME_S) } };
}

// A stretch of the film, to play: the ask for the smallest scene that plays in the middle of it, with as much
// of the stretch as lies in that scene. Null where nothing plays.
export function stretchAsk(film, from, to) {
  if (!film || !(to > from)) return null;
  const mid = (from + to) / 2;
  let at = null;
  for (let n = film.root; n; n = n.children.find((c) => mid >= c.in && mid < c.out)) if (laid(n)?.ask?.of && mid >= n.in && mid < n.out) at = n;
  if (!at) return null;
  const { ask } = laid(at);
  const a = r6(seconds(ask.of.in) + Math.max(from, at.in) - at.in);
  return { ...ask, of: { ...ask.of, in: a, out: r6(a + Math.min(to, at.out) - Math.max(from, at.in)) } };
}

// Words an agent wrote as markdown, as the owner reads them: each line plain, its marks gone, a blank
// line between two kept as one.
const MARKS = /^\s*(?:#{1,6}\s+|[-*+]\s+|>\s?)/;
export function proseOf(md) {
  if (typeof md !== 'string') return null;
  const lines = md.split(/\r?\n/).map((l) => plain(l.replace(MARKS, '').replace(/(\*\*|__|`)/g, '')) ?? '');
  return lines.join('\n').replace(/\n{2,}/g, '\n').trim() || null;
}
// What a post of each kind holds besides its words, one line each, in the agent's own words.
const POST_LINES = {
  critique: (d) => list(d.issues).map((x) => plain(obj(x)?.text)),
  recipe: (d) => list(d.steps).map((x) => plain(obj(x)?.do)),
  design: (d) => list(d.sections).map((x) => [plain(obj(x)?.name), plain(obj(x)?.job)].filter(Boolean).join(': ')),
  measurement: (d) => list(d.marks).map((x) => plain(obj(x)?.label)),
};
// A post an agent put on the board (the state read's posts and /api/board/post/<id>): what it says or
// asks, the answers it takes (a pick, yes or no, or words), its media, the part it names, where it
// stands: `relayed` the newest answer an agent passed on from his chat, `mine` his own newest answer,
// `said` his newest comment.
export function postOf(p) {
  const o = obj(p);
  if (!o || !/^p\d+$/.test(o.id ?? '')) return null;
  const d = obj(o.detail) ?? {};
  const asks = o.kind === 'decision';
  const how = !asks ? null : d.answer === 'yes-no' || d.answer === 'text' ? d.answer : 'pick';
  const options = how === 'pick' ? list(d.options).map(obj).filter((x) => x && str(x.id) && plain(x.label)).map((x) => ({ id: x.id, label: plain(x.label), media: list(x.media).filter(Number.isInteger) })) : [];
  const labelOf = (a) => (a.option != null ? options.find((x) => x.id === a.option)?.label ?? null : a.yes === true ? 'Yes' : a.yes === false ? 'No' : null);
  const said = (a) => (a ? { event: a.id, time: str(a.time), by: a.relayed_by ? askerOf(a.by ?? { lane: a.relayed_by }) : 'You', option: a.option ?? null, yes: typeof a.yes === 'boolean' ? a.yes : null, label: labelOf(a), text: plain(a.text) } : null);
  const answers = list(o.answers).map(obj).filter(Boolean);
  const where = obj(o.where);
  return {
    id: o.id, kind: str(o.kind), project: str(o.project), scene: str(o.scene), section: plain(where?.section), film_t: typeof where?.film_t === 'number' ? where.film_t : null,
    by: askerOf(o.by), time: str(o.time), title: plain(o.title), asks, how, question: asks ? plain(d.question) ?? plain(o.title) : null, options,
    permission: asks && d.permission === 'share.speech' ? 'share.speech' : null,
    body: proseOf(o.body), lines: (POST_LINES[o.kind]?.(d) ?? []).filter(Boolean), unseen: plain(obj(o.made)?.unseen),
    media: list(o.media).map(obj).filter(Boolean).map((m) => ({ n: m.n, label: plain(m.label), type: str(m.type), duration: num(m.duration), status: str(m.status), url: local(m.url), poster: local(m.poster) })),
    // One its asker took back (status withdrawn) is gone from his page as one that was asked again is.
    status: str(o.status) ?? 'open', replaced: str(o.superseded_by) ?? (o.status === 'withdrawn' ? o.id : null),
    relayed: said(answers.filter((a) => a.author === 'relayed').at(-1)), mine: said(answers.filter((a) => a.author === 'owner').at(-1)),
    said: plain(obj(list(o.comments).at(-1))?.text),
  };
}

// A version he planned and sent to a chat in one act (its ask is the next event in the log): once a chat
// has answered that ask with a version, the plan is done, and reads as replaced by it.
export function plansMade(film, asks) {
  const made = new Map(list(asks).filter((a) => /^b\d+$/.test(a?.answered_ref ?? '')).map((a) => [`b${a.event - 1}`, plain(a.text)]));
  for (const n of film.byId.values()) for (const v of n.versions) if (v.owner && v.state === 'not built' && made.has(v.branch) && made.get(v.branch) === v.direction) v.state = 'superseded';
}

// Whether a version in the story as read names a clip cut0 does not have.
export const lacksClips = (n) => list(obj(n)?.choices).some((c) => list(c?.options).some((o) => o?.followed?.missing > 0)) || list(obj(n)?.children).some(lacksClips);
// Whether a part plays in the film now; not where cut0 only knows its newest version.
export const inFilm = (node) => node.told === 'pick' || node.told === 'film' || (!node.told && node.plays !== 'nothing' && node.out - node.in > 0);

// Each chat's name as the read says it, by its lane, from the versions it made; one that is only a
// number is left to the chats' own titles (titleOf, chapters-agents.js), which may say more.
export const makersOf = (film) => new Map([...(film?.byId.values() ?? [])].flatMap((n) => n.versions).filter((v) => v.lane && v.writer && !onlyNumber(v.writer)).map((v) => [v.lane, v.writer]));

// The version in the film: the one cut0 says is, else the one the owner picked when the scene plays a pick, else the one the
// film's parts name current; in a part that plays nothing, its plan not built yet; else what plays.
export const currentOf = (n) => ((n?.told || n?.plays === 'pick') && n.playing ? n.versions.find((v) => v.id === n.playing) : null) ?? n?.versions?.find((v) => v.current) ?? (n?.plays === 'nothing' ? n.versions.findLast((v) => v.state === 'not built') : null) ?? n?.versions?.find((v) => v.id === n.playing) ?? null;

// How long the film is as it is now: its parts together, each by the version that is in it; 0 while nothing is.
export const filmLength = (film) => r6(film.root.length);
// What the whole film looks like, in one picture: the newest version anywhere in it that has one to show, by
// the id and the request its still is asked for with.
export function newestPicture(film) {
  const all = [...film.byId.values()].flatMap((n) => n.versions).filter((v) => !v.now && !v.held && v.state !== 'not built' && v.preview?.id && (v.preview.ask ?? v.preview.still));
  const last = all.reduce((a, b) => (a && (a.time ?? '') >= (b.time ?? '') ? a : b), null);
  return last && { id: last.preview.id, ask: last.preview.ask ?? last.preview.still };
}

// The film's beats in film order: each scene of a part (or the part itself when it has none), a
// scene cut0 suggests boundaries in as its would-be parts, one picture each; scenes that play
// nothing and come after the last that plays go last.
export function beatsOf(film) {
  const beats = [];
  const empty = [];
  const order = film.root.children.flatMap((sec) => (sec.children.length && !sec.cut ? sec.children : [sec]));
  const lastPlaying = order.findLastIndex((n) => !(n.plays === 'nothing' && n.out - n.in <= 0));
  for (const n of order) {
    if (n.plays === 'nothing' && n.out - n.in <= 0 && !n.threads.length && order.indexOf(n) > lastPlaying) { empty.push({ key: `scene:${n.id}`, id: n.id, node: n }); continue; }
    if (n.plays === 'nothing' && n.out - n.in <= 0) { beats.push({ key: `scene:${n.id}`, id: n.id, node: n, unbuilt: true }); continue; }
    if (!n.suggested?.length || !n.preview?.ask?.of) { beats.push({ key: `scene:${n.id}`, id: n.id, node: n }); continue; }
    const at = [...new Set(n.suggested.map((x) => x.at).filter((t) => t > 0 && t < n.out - n.in))].sort((a, b) => a - b);
    const edges = [0, ...at, n.out - n.in];
    const of = n.preview.ask.of;
    const base = seconds(of.in);
    // Where to look further into a part whose first minute has no picture (a filmstrip shows a
    // frame that stands for the clip, not strictly its first). The daemon's still of a range is
    // already the first picture anywhere in it, so further in means the next minutes, four at most.
    const range = (t, end) => ({ ...n.preview.ask, of: { ...of, in: base + t, out: base + Math.min(end, t + 60) } });
    const later = (a, end) => [1, 2, 3, 4].map((k) => a + 60 * k).filter((t) => t < end).map((t) => range(t, end));
    edges.slice(0, -1).forEach((a, i) => {
      const preview = i ? { id: `part:${n.id}:${a}`, status: 'not made', url: null, exp: null, ask: range(a, edges[i + 1]), later: later(a, edges[i + 1]) } : { ...n.preview, later: later(0, edges[1]) };
      beats.push({ key: i ? `part:${n.id}:${i}` : `scene:${n.id}`, id: n.id, node: n, part: { i }, preview });
    });
  }
  return [...beats, ...empty];
}
// A beat not built yet: it plays nothing, or the version in the film there is not built.
const unbuiltBeat = (n, part) => (n.plays === 'nothing' && n.out - n.in <= 0) || currentOf(n)?.state === 'not built' || currentOf(part)?.state === 'not built';
// The top-level part a scene is, or is inside.
const topOf = (film, n) => { let id = n.id; for (let i = 0; i < 50; i++) { const up = film.byId.get(id)?.parent; if (!up || up === film.root.id) break; id = up; } return film.byId.get(id) ?? n; };
// The parts something waits at: a scene change naming a scene in it, or a run's plan (runner.mjs
// needs "plan") on a scene in it.
export function waitingParts(film, runs = []) {
  const at = new Set();
  const mark = (id) => { const n = id && film.byId.get(id); if (n) at.add(topOf(film, n).id); };
  for (const p of film.proposals ?? []) { mark(p.at); for (const s of p.scenes ?? []) mark(s); }
  for (const r of runs ?? []) if (r?.needs === 'plan') mark(r.scene);
  return at;
}
// The parts in film order from the beats (beatsOf): each with whether anything in it is built and
// the first beat with a picture to come (`pic(it)`). A part is drawn only when it plays in the
// film, or has a version (built, or planned and not built), or a plan or a scene change waits at it
// (`waiting`, from waitingParts); a part with none of those is left out, its stored question with
// it. Drawn parts that play nothing come after those that play, in the read's order. A part with
// nothing built shows the picture of its newest version that has one and is not held, else none.
export function storyParts(film, beats, pic = () => false, waiting = new Set()) {
  const top = (n) => topOf(film, n);
  const parts = [];
  for (const it of beats) {
    const node = top(it.node);
    let p = parts.at(-1);
    if (p?.id !== node.id) { p = { id: node.id, node, built: false, pic: null, length: node.length }; parts.push(p); }
    if (!unbuiltBeat(it.node, node)) p.built = true;
    if (!p.pic && pic(it)) p.pic = it;
  }
  const drawn = (n, length) => (n.plays !== 'nothing' && length > 0) || n.versions.some((v) => !v.now) || waiting.has(n.id);
  const kept = parts.filter((p) => drawn(p.node, p.length));
  for (const n of film.root.children ?? []) {
    if (kept.some((p) => p.id === n.id) || !drawn(n, 0)) continue;
    kept.push({ id: n.id, node: n, built: false, pic: null, length: 0 });
  }
  for (const p of kept) {
    if (p.built) continue;
    const cur = currentOf(p.node);
    p.pic = p.node.versions.filter((v) => v !== cur && !v.now && !v.held && v.state !== 'not built' && v.preview?.id).reverse()
      .map((v) => ({ key: `veil:${p.id}`, node: p.node, preview: v.preview })).find(pic) ?? null;
  }
  return kept;
}

// The owner's pick, made on a copy of the read as the daemon would make it, so the page shows it at
// once; it returns that copy and the owner op to send. The next read replaces the copy.
// Film times from the leaves' lengths, as the read derives them: a scene that plays a pick takes
// the pick's length, the scenes inside it keep their places under it.
function retime(n, t) {
  n.film_in_s = r6(t);
  const kids = list(n.children);
  let c = t;
  for (const k of kids) c = retime(k, c);
  if (n.plays?.from === 'pick' || !kids.length) n.film_out_s = r6(t + num(n.duration_s));
  else { n.duration_s = r6(c - t); n.film_out_s = r6(c); }
  return n.film_out_s;
}
export function pickRead(read, choiceId, optionId) {
  const copy = structuredClone(read);
  const stack = obj(copy.film) ? [copy.film] : [];
  let owner = null;
  let choice = null;
  while (stack.length && !choice) {
    const n = stack.pop();
    choice = list(n.choices).find((c) => c?.id === choiceId) ?? null;
    if (choice) owner = n;
    stack.push(...list(n.children));
  }
  if (!choice) refuse('That question is gone. Read the story again.');
  const isVersions = (choice.kind ?? 'versions') === 'versions';
  // Another version in the place of the one picked: one act, which names the pick it is instead of.
  const instead = isVersions && choice.status === 'picked' ? str(choice.ruling) : null;
  if ((choice.status ?? 'open') !== 'open' && !instead) refuse(isVersions ? `${nameOf(owner)} has a chosen version already.` : 'This question is answered already.');
  const option = list(choice.options).find((o) => o?.id === optionId) ?? refuse('That version is gone. Read the story again.');
  choice.status = 'picked';
  choice.ruling = null;
  for (const o of choice.options) o.status = o === option ? 'picked' : 'not picked';
  if (isVersions) {
    owner.plays = { from: 'pick', version: { branch: str(option.branch) ?? optionId } };
    if (obj(owner.in_film)) owner.in_film = { version: option.id, by: 'pick', film: null };
    if (num(option.duration_s) > 0) owner.duration_s = option.duration_s;
  }
  if (obj(copy.film)) retime(copy.film, num(copy.film.film_in_s));
  return { read: copy, op: { op: 'story_pick', project: copy.project ?? null, choice: choiceId, option: optionId, ...(instead ? { instead } : {}) } };
}

// The live stream: `apply` says whether a message means the story should be read again. A call is
// counted once, with the pair of a linked call; what only shows work does not change the story.
const WORK_ONLY = new Set(['claim', 'role', 'role_join', 'role_merge']);
const changesStory = (records) => list(obj(records)?.list).some((r) => (r?.change === 'created' || r?.change === 'changed') && !WORK_ONLY.has(r.kind));
const SEEN = 4000;
export function createLive() {
  const seen = new Set();
  let hellos = 0;
  let folders = null;
  const remember = (id) => { seen.add(id); if (seen.size > SEEN) seen.delete(seen.values().next().value); };
  return {
    apply(msg) {
      const d = obj(msg?.data);
      if (!d) return { reread: false };
      switch (msg.event) {
        case 'call': {
          if (d.id == null || seen.has(d.id) || (d.link?.id != null && seen.has(d.link.id))) return { reread: false };
          remember(d.id);
          return { reread: changesStory(d.records) };
        }
        case 'event': return { reread: !!str(d.kind) && !WORK_ONLY.has(d.kind) };
        case 'resync': return { reread: true };
        // A version saved in a followed folder, or its movie being ready: `mark` changes with it, and comes with no
        // event of its own. The first one is what the page has read already.
        case 'work_folders': {
          const was = folders;
          folders = str(d.mark) ?? folders;
          return { reread: was !== null && folders !== was };
        }
        case 'hello': hellos += 1; return { reread: hellos > 1 && d.resumed !== true };
        default: return { reread: false };
      }
    },
  };
}

// Server-Sent Events, parsed as the WHATWG event-stream parser does: lines end in CR, LF or CRLF
// (also across chunks), a leading BOM is dropped, comments are skipped, data lines join with LF, an
// id with a NULL is ignored, retry takes digits only, and a block with no data dispatches nothing.
export function sseParser(onMessage) {
  let buf = '';
  let started = false;
  let cr = false;
  let data = [];
  let event = '';
  let lastId = '';
  let retry = null;
  const line = (l) => {
    if (l === '') {
      if (data.length) onMessage({ event: event || 'message', data: data.join('\n'), id: lastId });
      data = [];
      event = '';
      return;
    }
    if (l[0] === ':') return;
    const i = l.indexOf(':');
    const field = i < 0 ? l : l.slice(0, i);
    let value = i < 0 ? '' : l.slice(i + 1);
    if (value[0] === ' ') value = value.slice(1);
    if (field === 'data') data.push(value);
    else if (field === 'event') event = value;
    else if (field === 'id') { if (!value.includes('\u0000')) lastId = value; } else if (field === 'retry' && /^\d+$/.test(value)) retry = Number(value);
  };
  return {
    push(chunk) {
      let s = String(chunk ?? '');
      if (!s) return;
      if (!started) { started = true; if (s[0] === '﻿') s = s.slice(1); }
      if (cr && s[0] === '\n') s = s.slice(1);
      cr = false;
      buf += s;
      let start = 0;
      for (let k = 0; k < buf.length; k++) {
        const ch = buf[k];
        if (ch !== '\n' && ch !== '\r') continue;
        line(buf.slice(start, k));
        if (ch === '\r') { if (buf[k + 1] === '\n') k += 1; else if (k + 1 === buf.length) cr = true; }
        start = k + 1;
      }
      buf = buf.slice(start);
    },
    lastId: () => lastId,
    retry: () => retry,
  };
}
