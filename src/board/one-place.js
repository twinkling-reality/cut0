// The one place between him and his agents: a button at the top right of every page, whose words are the
// most important true thing, and the panel it opens under itself, over the page. The panel holds one thing at a time:
//
//   a question   what waits for him, one in full with its answers as buttons and the field for his own words; Later
//                goes on to the next. A connection that waits is one of them and is answered here
//   ask          who works now, a row each, what it does in its own words; pressed, a row opens what it made
//                today. Under them the field, with who gets it at its right and the last thing he asked over it
//   his chats    every one, those that work first; one that does not hear him carries Connect; and what was made
//                today, one line. Settings opens it, and the button does while no chat hears him
//
// It closes with Escape or a press outside and keeps its place. Reads: /api/board/agent-work, /api/board/chats
// and /api/board/setup. What waits, its words and the sending of an answer are the film's own (app.js).
import { askQuestions, countWords } from './clip-questions-read.js';
import { h, fill } from './view.js';
import { frameOf, setCorner } from './frame.js';
import { away, back, sheet } from './live.js';
import { calmNow, MOVE, SPRING } from './motion.js';
import { agoOf } from './chapters-agents.js';
import { nameOfLane } from './chat-words.js';
import { calledIn, doingOf, forOf, madeWords, recordOf } from './agents-words.js';
import { icon } from './icons.js';
import { opensLonger } from './more.js';
import { SMALL } from './page.js';
import { answersOf } from './question.js';
import { onceOn, oncePress } from './claude-once.js';
import { ONCE } from './claude-words.js';
import { setPicture, shapeOf } from './picture.js';
import { stillsKeeper } from './grid.js';
import { fadeHead } from './fade.js';
import { upper } from './kept.js';
import { askRows, buttonWords, chatRows, works } from './place-rows.js';
import { BUTTON, HEADINGS, CONNECTION, FILMS, QUESTION, CHAT, NOBODY, FIELD, AWAY, countsOf, whom } from './place-words.js';
import { lastWins } from './answered.js';

// A third of the window (frame b4 of the references: 480 px of a window 1440 wide), within what reads well.
const WIDE = [400, 520];
const UNDER = 12;
// How high every picture of the panel stands.
const HIGH = 32;
// Rows before the rest is folded behind one, and what a chat made.
const CHATS = 5;
const STEPS = 5;
const DONE = 8;
// The reads are made again at most this often while something goes on, and at least this often; a footage
// that is read in since his yes is asked after while the panel is open.
const REST_MS = 4000;
const EVERY_MS = 20000;
const READ_IN_MS = 3000;
// How long it says that a chat is connected before it goes, and the film stands there.
const GOES_MS = 2500;
// An ask and its answer stand over the field for this long.
const ASKED_MS = 24 * 3600 * 1000;
const OFFER = /^s\d{1,12}$/;

let P = null;
let D = null;
const F = { work: null, chats: null, state: null, offers: [], of: null, at: 0, away: false };
export const placeOpen = () => !!P;

// `deps`: api, project(), waiting() what waits for him (next.js), words(x) how one reads (asking.js),
// answer(x, question, a) sends one and gives the line it was refused with or null, see(thing) goes to it on
// the film, pictures(thing) the stills that show what waits or was made, first choice first, nameOf(made) a
// version's name there, receiver() who hears an ask where he is, modelOf(lane), own() whether cut0's own agent
// can be asked, typesHere() whether the page under it has the field to tell them on it, asked() what he asked, the newest first, ask(text, to) sends one and gives the line it was
// refused with or null, about() what is in
// hand, { name } on the film, or null; of a moment found in Footage (ask-moment.js) also { alone } that the
// panel is its card alone, { at } its seconds, { asks } the question that goes at one press or null, { field } the words in the field and tell(text) what is sent: what came of it stands there and not here. film(project) opens a film that was not there, settings(lane), opened() once it is open,
// came() once who works was read again.
export function startPlace(deps) {
  D = { ...deps, timer: 0, at: 0, reading: false };
  setCorner(button);
  addEventListener('keydown', onKey, true);
  addEventListener('resize', () => redraw());
  away(() => { F.away = true; redraw(); });
  back(() => { F.away = false; read(); });
  read();
}
// What waits or who works may have changed.
export function placeChanged() {
  if (!D) return;
  redraw();
  clearTimeout(D.timer);
  // Another film than the one that was read is read at once.
  D.timer = setTimeout(read, F.of === D.project() ? Math.max(0, REST_MS - (Date.now() - D.at)) : 0);
}
async function read() {
  clearTimeout(D.timer);
  if (D.reading) { D.again = true; return; }
  const project = D.project();
  // Nothing is asked before the page is let in and knows its film.
  if (project === undefined) return;
  readClipQuestions(project);
  D.reading = true;
  D.at = Date.now();
  const q = new URLSearchParams({ project: project ?? '' });
  const ids = D.waiting().map(recordOf).filter(Boolean).slice(0, 200);
  const get = (path) => D.api.read(path).catch(() => null);
  const [work, chats, setup, state] = await Promise.all([
    project && get(`/api/board/agent-work?${q}${ids.length ? `&asks=${ids.join(',')}` : ''}`),
    project && get(`/api/board/chats?${q}`),
    get('/api/board/setup'),
    project && get(`/api/board/state?${q}&without=.assets,.claims,.posts,.queue`),
  ]);
  D.reading = false;
  if (project === D.project()) {
    if (F.of !== project) { Object.assign(F, { of: project, work: null, chats: null, state: null }); if (P) Object.assign(P, { sent: null, refused: null, speechSaved: null }); }
    if (work) F.work = work;
    if (chats) F.chats = chats;
    if (state) F.state = state;
    if (Array.isArray(setup?.offers)) F.offers = setup.offers;
    if (work || chats || setup || state) F.at = Date.now();
  }
  redraw();
  D.came?.();
  clearTimeout(D.timer);
  D.timer = setTimeout(read, D.again ? 0 : EVERY_MS);
  D.again = false;
}

// How many questions about clips are put to him now (clip-questions.js), read while the panel is open. Nothing waits for it.
async function readClipQuestions(project) {
  if (!P || !project) return;
  const r = await askQuestions(D.api, project).catch(() => null);
  if (!r || project !== D.project()) return;
  F.clipQuestions = { of: project, n: r.questions.length };
  if (P) draw();
}

// ---------- what is true ----------

const offersNow = () => F.offers.filter((o) => o.state === 'waiting' && !P?.left.has(o.id));
// Of the film he is in alone: what was read of the one he left is nobody's.
const ofHere = () => F.of === D.project();
const rowsNow = () => (ofHere() ? chatRows(F) : []);
// What a chat is called in the panel, by its lane, for a page that names it.
export const nameNow = (lane) => (D && lane ? rowsNow().find((r) => r.lane === lane || r.keys?.includes(lane))?.name : null) ?? null;
// What is worked on now, in the words of the chat that does it, for a page that says it in a line. That one works, the
// button says.
export const workNow = () => (D ? rowsNow().filter((x) => works(x) && !x.waits).map(doingOf).find(Boolean) ?? null : null);

// ---------- the button ----------

const isThere = () => !!D && D.project() !== undefined && (!!D.project() || !!offersNow().length);
function button() {
  if (!isThere()) return null;
  // A question about footage alone is one that waits: the chat is connected already.
  const rows = rowsNow();
  const toConnect = offersNow().filter((o) => o.items.some((i) => i.key === 'hear')).length;
  const w = buttonWords({ offers: toConnect, rows, waits: asks().length + offersNow().length - toConnect, first: !rows.some((r) => r.connected) && !!oncePress() });
  // The film's own page has the field: with nothing else to say, it stands there alone.
  if (!P && w.text === BUTTON.rest && D.typesHere()) return null;
  // On a phone nothing else says how the panel closes: the button that opened it is then the sign for that.
  const closes = !!P && innerWidth <= SMALL;
  return h('button', { class: `place-button${w.connect && !P ? ' connect' : ''}${closes ? ' closes' : ''}`, type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': String(!!P), 'aria-label': closes ? 'Close' : w.aloud, onmousedown: (ev) => ev.preventDefault(), onclick: () => (P ? closePlace() : openPlace()) }, closes ? icon('remove') : w.text);
}
function redraw() {
  for (const el of document.querySelectorAll('.frame-line')) {
    const was = el.querySelector(':scope > .place-button');
    const now = button();
    if (!was !== !now) { if (was) was.remove(); else el.append(now); continue; }
    if (!now) continue;
    if (was.className !== now.className || was.textContent !== now.textContent) was.replaceChildren(...now.childNodes);
    was.className = now.className;
    for (const a of ['aria-label', 'aria-expanded']) if (now.hasAttribute(a)) was.setAttribute(a, now.getAttribute(a)); else was.removeAttribute(a);
  }
  draw();
}

// ---------- the panel ----------

let sheets = null;
// `on`: what it opens on, the key of a thing that waits or the id of a connection; 'ask' for the field, with the
// words he had typed there (`text`); 'chats' for all his chats; else what matters now.
export const placeTyped = () => P?.field?.value.trim() || null;
export async function openPlace(on = null, text = '') {
  if (!D) return;
  const mode = ['ask', 'chats'].includes(on) ? on : null;
  if (P) { if (on) { Object.assign(P, { open: mode ? null : on, mode }); draw(); askedFor(on); } return; }
  P = { open: mode ? null : on, mode, passed: new Set(), row: null, left: new Map(), off: new Map(), unfolded: new Set(), to: null, chooses: false, said: new Map(), busy: new Set(), wins: lastWins(() => draw()), sent: null, refused: null, speechSaved: null, whole: false, back: document.activeElement, timer: 0 };
  const me = P;
  me.k = stillsKeeper(D.api, () => { if (P === me) draw(); });
  await (sheets ??= sheet('one-place'));
  if (P !== me) return;
  me.field = h('input', { class: 'place-field', type: 'text', autocomplete: 'off', spellcheck: 'true', 'aria-label': FIELD.ask });
  me.field.value = text;
  Object.assign(me, { list: h('div', { class: 'place-list' }), asked: h('div', { class: 'place-asked' }), to_el: h('div', { class: 'place-to' }) });
  me.behind = h('div', { class: 'place-behind', onclick: closePlace });
  me.column = h('div', { class: 'place-column', role: 'dialog', tabindex: '-1' }, me.list, me.foot = h('div', { class: 'place-card place-ask' }, me.asked, h('div', { class: 'place-line' }, me.field, me.to_el)));
  me.el = h('section', { class: 'place' }, me.behind, me.column);
  document.body.append(me.el);
  redraw();
  // With nothing that waits and nobody at work he came to ask. cut0 that reads in new footage is no chat at work.
  if (!me.foot.hidden && modeNow() !== 'needs' && (mode || !rowsNow().some((r) => r.working && !r.own))) me.field.focus(); else me.column.focus();
  if (!calmNow()) {
    me.behind.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.picture, easing: 'ease-out' });
    me.column.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: MOVE.picture, easing: SPRING });
  }
  await Promise.all([read(), D.opened?.()]);
  if (P === me) await askedFor(on);
}
// A connection an address names and that does not wait any more: one he answered yes stands as it does now,
// one he said no to is asked again, and one that is gone says how to have it again.
async function askedFor(id) {
  if (!OFFER.test(id ?? '') || F.offers.some((o) => o.id === id && o.state === 'waiting')) return;
  const me = P;
  const o = await D.api.read(`/api/board/setup?${new URLSearchParams({ id })}`).catch(() => null);
  if (!o || P !== me) return;
  if (o.state === 'waiting') { F.offers = [o, ...F.offers.filter((x) => x.id !== id)]; return draw(); }
  me.left.set(id, o.state === 'no' ? { ...o, again: true } : o);
  stand(me, id);
}
export function closePlace() {
  if (!P) return;
  const was = P;
  P = null;
  clearTimeout(was.timer);
  clearTimeout(was.goes);
  was.k?.stop();
  was.el?.remove();
  if (was.back?.isConnected) was.back.focus({ preventScroll: true });
  redraw();
}

const act = (cls, text, run, more = {}) => h('button', { class: `place-act ${cls}`.trim(), type: 'button', text, 'data-act': text, onclick: run, ...more });
const leave = (go) => () => { closePlace(); go(); };

function draw() {
  if (!P?.el) return;
  const fr = frameOf();
  const wide = Math.min(WIDE[1], Math.max(WIDE[0], Math.round(fr.W / 3)), fr.right - fr.left);
  const top = fr.line + UNDER - 4;
  P.behind.style.top = `${fr.line}px`;
  Object.assign(P.column.style, { top: `${top}px`, left: `${fr.right - wide}px`, width: `${wide}px`, maxHeight: `${fr.barTop + fr.keys - top}px` });
  P.el.classList.toggle('away', F.away);
  const rows = rowsNow();
  const mode = modeNow();
  P.column.setAttribute('aria-label', HEADINGS[mode]);
  fill(P.list, [F.away ? h('p', { class: 'place-away', text: AWAY(F.at ? agoOf(F.at) : 'now') }) : null,
    ...(aboutHere()?.alone ? [] : mode === 'needs' ? [needsCard()] : mode === 'chats' ? [chatsCard(rows), clipsCard(), doneCard(rows), filmsDone()] : [rows.some((r) => r.connected || works(r)) ? workingCard(rows) : chatsCard(rows), clipsCard(), filmsDone()])]);
  P.list.classList.add('scroll-fade');
  fadeHead(P.list);
  drawField(rows);
  P.k.askSoon();
}

// Which of the three it holds: what he asked to see, else a question while one waits, else his chats while none hears him
// or works, or one went quiet, else who works and the field.
function modeNow() {
  if (P.mode) return P.mode;
  if (needs().some((t) => !P.passed.has(t.key))) return 'needs';
  const rows = rowsNow();
  return !rows.some((r) => r.connected || works(r)) || rows.some((r) => r.since_deaf) ? 'chats' : 'ask';
}

// The picture of a thing, its place kept while it is on its way; none where the film has none for it.
function picture(thing, at) {
  const asks = thing ? D.pictures(thing) : [];
  if (!asks.length) return null;
  const pic = P.k.pick(asks, at);
  if (!pic) return null;
  const el = h('span', { class: 'place-picture', 'data-of': at });
  const img = pic.img;
  setPicture(el, img ? Math.min(HIGH * shapeOf(img), HIGH * 16 / 9) : HIGH * 16 / 9, HIGH, img);
  return el;
}
const called = (m) => madeWords(m, calledIn(D.nameOf(m) ?? m.text, m.place));
const step = (m, who = null) => h('button', { class: 'place-step', type: 'button', 'data-step': `${m.kind}:${m.id}`, onclick: leave(() => D.see(m)) },
  m.kind === 'version' ? picture(m, `${who ? 'done' : 'chat'}:${m.id}`) : null, h('span', { class: 'place-what', text: `${who ? `${who}: ` : ''}${called(m)}` }), h('span', { class: 'place-when', text: agoOf(m.time) }), icon('down'));
const rest = (key, text) => h('div', { class: 'place-acts rest' }, h('button', { class: 'place-act place-more', type: 'button', 'data-more': key, text, onclick: () => { P.unfolded.add(key); draw(); } }));
const card = (key, ...kids) => h('section', { class: 'place-card', 'data-card': key }, ...kids);
const head = (text) => h('div', { class: 'place-head' }, h('h2', { text }));

// The questions about his clips: how many, and the way to them.
function clipsCard() {
  const n = F.clipQuestions?.of === D.project() ? F.clipQuestions.n : 0;
  return n ? card('clip-questions', h('button', { class: 'place-fold', type: 'button', 'data-act': 'clip-questions', onclick: leave(D.questions) }, h('h2', { text: countWords(n) }), h('span', { class: 'place-when', text: 'About Your Clips' }), icon('down'))) : null;
}

// Done today: one line with its counts; pressed, what was made, the newest first.
function doneCard(rows) {
  const counts = countsOf(rows);
  if (!counts) return null;
  const open = P.unfolded.has('done');
  const made = open ? rows.flatMap((r) => r.made.map((m) => ({ r, m }))).sort((a, b) => b.m.time.localeCompare(a.m.time)).slice(0, DONE) : [];
  return card('done', h('button', { class: 'place-fold', type: 'button', 'aria-expanded': String(open), onclick: () => { if (!P.unfolded.delete('done')) P.unfolded.add('done'); draw(); } },
    h('h2', { text: HEADINGS.done }), h('span', { class: 'place-when', text: counts }), icon('down')),
  open ? h('div', { class: 'place-steps' }, ...made.map(({ r, m }) => step(m, r.name))) : null);
}

// ---------- his chats ----------

// Those that work now, and nothing of the rest.
function workingCard(rows) {
  const at = rows.filter(works);
  return at.length ? card('working', ...at.map(chatRow)) : null;
}
const SPEECH_UNSEARCHED_RE = /what people say.*not searched|spoken words.*not searched|not shared what (?:people say|is said)/i;
function speechState() {
  const project = D?.project?.();
  const list = Array.isArray(F.state?.projects) ? F.state.projects : null;
  const proj = project && list ? list.find((p) => p.id === project) : null;
  if (!proj) return null;
  const own = proj.own_settings;
  const hasOwn = !!own && Object.hasOwn(own, 'share.speech');
  return {
    project,
    on: proj.settings?.['share.speech'] === true,
    hasOwn,
    ownValue: hasOwn ? own['share.speech'] : undefined,
  };
}
async function flipSpeech(next, { isUndo = false, undoOp = null } = {}) {
  const me = P;
  const sp = speechState();
  if (!me || !sp) return;
  const prevUndo = sp.hasOwn
    ? { op: 'setting', project: sp.project, name: 'share.speech', value: sp.ownValue }
    : { op: 'setting', project: sp.project, name: 'share.speech', inherit: true };
  const op = undoOp ?? { op: 'setting', project: sp.project, name: 'share.speech', value: next };
  me.said.delete('speech');
  me.speechSaved = null;
  const going = me.wins.going('speech');
  const over = me.wins.set('speech', next, () => D.api.act([op], { shown: true }), read);
  if (going) return;
  const out = await over;
  if (P !== me) return;
  if (out.ok) {
    me.speechSaved = isUndo ? { line: 'Undone', undoOp: null } : out.value === sp.on ? null : { line: 'Saved', undoOp: prevUndo };
    D.changed?.();
  } else me.said.set('speech', out.error?.line ?? FIELD.notSent);
  draw();
}
function speechSwitchRow(at) {
  const sp = speechState();
  if (!sp) return null;
  const on = P.wins.at('speech', sp.on);
  const err = P.said.get('speech');
  const saved = P.speechSaved;
  return h('div', { class: 'place-speech', 'data-speech-place': at },
    h('button', { class: 'place-turn', type: 'button', role: 'switch', 'aria-checked': String(on), 'data-speech-switch': at, disabled: F.away, onclick: () => flipSpeech(!on) },
      h('span', { class: 'place-choice' }, h('span', { text: CONNECTION.speech }), h('span', { class: 'place-how', text: CONNECTION.speechHow })),
      h('span', { class: `switch-sign${on ? ' on' : ''}` })),
    saved ? h('div', { class: 'place-speech-saved', role: 'status', 'aria-live': 'polite' },
      h('span', { class: 'place-quiet', text: saved.line }),
      saved.undoOp ? h('button', { type: 'button', class: 'place-undo', 'data-undo': `speech-${at}`, disabled: F.away, text: 'Undo', onclick: () => flipSpeech(!sp.on, { isUndo: true, undoOp: saved.undoOp }) }) : null) : null,
    err ? h('p', { class: 'place-fault', text: err }) : null);
}
function chatsCard(rows) {
  if (!rows.length) return (ofHere() && F.chats) || !D.project() ? nobody() : null;
  const shown = P.unfolded.has('chats') || rows.length <= CHATS + 1 ? rows : rows.slice(0, CHATS);
  return card('chats', head(HEADINGS.chats), ...shown.map(chatRow), shown.length < rows.length ? rest('chats', CHAT.chats(rows.length - shown.length)) : null, speechSwitchRow('chats'), onceCard(false));
}
// No chat at all: what he says to his to bring it here. While a connection waits, that is the way.
function nobody() {
  if (offersNow().length) return null;
  const once = onceCard(true);
  return card('chats', head(HEADINGS.chats), h('div', { class: 'place-open' }, h('p', { class: 'place-question', text: NOBODY.line }), ...(once ? [once] : [sayThis(NOBODY.how), h('p', { class: 'place-quiet', text: onceOn() ? ONCE.then : NOBODY.then })])));
}
// Claude, connected for every chat by one press (claude-once.js): at the foot of his chats until it is.
function onceCard(first) {
  const x = oncePress();
  if (!x) return null;
  return h('div', { class: 'place-once' }, h('p', { class: 'place-quiet', text: x.wrong ?? ONCE.among }), act(first ? 'first' : '', ONCE.yes, x.run, { disabled: F.away }));
}
const sayThis = (how) => h('div', { class: 'place-say' }, h('p', { class: 'place-quiet', text: how }), h('div', { class: 'place-words' }, h('p', { text: CHAT.line }), act('', CHAT.copy, copyLine)));
async function copyLine(ev) {
  const b = ev.currentTarget;
  try { await navigator.clipboard.writeText(CHAT.line); b.textContent = CHAT.copied; } catch { getSelection().selectAllChildren(b.previousSibling); }
}
const clock = (t) => (Date.now() - Date.parse(t) < 20 * 3600000 ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }));
const waitsOf = (r) => D.waiting().some((x) => F.work?.asked?.[recordOf(x)] === r.key);
function doingWords(r) {
  if (P.said.has(r.key)) return P.said.get(r.key);
  if (works(r)) return doingOf(r) ?? CHAT.working;
  if (!r.connected) return r.since_deaf ? CHAT.since(clock(r.since_deaf)) : CHAT.notConnected;
  return waitsOf(r) ? CHAT.waits : r.made[0] ? called(r.made[0]) : r.doing?.text ?? CHAT.none;
}
function chatRow(r) {
  const open = P.row === r.key;
  // One he has just connected again says so, and no longer since when it was quiet.
  const when = r.waits || P.said.has(r.key) ? '' : works(r) && r.since ? forOf(r.since) : r.last ? agoOf(r.last) : '';
  // The part it works on is the one it made something in last.
  const pic = picture(r.made.find((m) => m.kind === 'version'), `row:${r.key}`);
  const bar = works(r) && r.progress?.total > 0 ? h('span', { class: 'place-progress', 'aria-hidden': 'true' }, h('i', { class: 'place-progress-fill', style: { width: `${Math.max(0, Math.min(100, (r.progress.done / r.progress.total) * 100))}%` } })) : null;
  return h('div', { class: `place-chat${open ? ' open' : ''}${r.connected ? '' : ' deaf'}${(works(r) && !r.waits) || P.said.has(r.key) ? '' : ' rest'}`, 'data-chat': r.key },
    h('button', { class: 'place-row', type: 'button', 'aria-expanded': String(open), onclick: () => { P.row = open ? null : r.key; draw(); if (!open) P?.list.querySelector('.place-chat.open')?.scrollIntoView({ block: 'nearest' }); } },
      pic, h('span', { class: 'place-words-of' }, h('span', { class: 'place-name', text: r.name }), h('span', { class: 'place-doing', text: doingWords(r) }), bar), r.connected ? h('span', { class: 'place-when', text: when }) : null, r.own ? null : icon('down')),
    r.connected ? null : act(r.since_deaf && !offersNow().length ? 'first' : '', r.lane ? CHAT.reconnect : CHAT.connect, () => connectChat(r), { disabled: F.away }),
    open && !r.own ? opened(r, pic) : null);
}
// What an open row holds stands under its words, so that what a chat made is not read as more chats.
function opened(r, pic) {
  const made = r.made.slice(0, STEPS);
  const more = Object.values(r.counts).reduce((s, n) => s + n, 0) - made.length;
  const run = r.run && r.working ? r.run : null;
  return h('div', { class: 'place-inside', style: pic ? { paddingLeft: `calc(${pic.style.width} + var(--gap))` } : null },
    P.tells === r.key ? sayThis(CHAT.say) : null,
    h('div', { class: 'place-steps' }, ...made.map((m) => step(m)), made.length ? null : h('p', { class: 'place-quiet', text: CHAT.none }), more > 0 ? h('p', { class: 'place-quiet', text: CHAT.more(more) }) : null),
    h('div', { class: 'place-acts' },
      made.length ? act('', CHAT.show, leave(() => D.see(made[0]))) : null,
      r.connected && (r.lane || r.run) ? act('', CHAT.ask, () => { Object.assign(P, { to: r.key, mode: 'ask' }); draw(); P.field.focus(); }) : null,
      run ? act('', CHAT.stop, () => send(() => D.api.post('/api/owner/run/stop', { run }), r.key), { disabled: F.away }) : null,
      r.lane ? act('', CHAT.settings, leave(() => D.settings(r.lane))) : null));
}
// One act on its way: what it was refused with, or what it did, stands at `at` until the panel closes.
async function send(run, at, done = () => null) {
  const me = P;
  me.said.delete(at);
  draw();
  let out = null;
  try { out = await run(); const line = done(out); if (line) me.said.set(at, line); D.changed(); } catch (e) { me.said.set(at, e?.line ?? FIELD.notSent); }
  await read();
  return out;
}
// Connect, whole, by one press: a connection he said no to before is a yes now; a chat whose folder cut0 knows
// gets its new key there; any other is told the one line that asks for it.
async function connectChat(r) {
  if (r.offer) return connect(r.offer, takeOf(r.offer));
  if (!r.lane || !r.folders.length) { Object.assign(P, { row: r.key, tells: r.key }); return draw(); }
  return send(() => D.api.act([{ op: 'connect', project: D.project(), lane: r.lane, again: true }]), r.key, (a) => {
    if (a?.connect?.refused) return a.connect.refused;
    if (a?.connect?.kept) return CHAT.again;
    Object.assign(P ?? {}, { row: r.key, tells: r.key });
    return null;
  });
}

// ---------- what waits for him ----------

// The connections first, then the film's own; one he has just answered stays until he goes on.
const needs = () => [...[...offersNow(), ...(P?.left.values() ?? [])].map((o) => ({ key: o.id, offer: o })), ...asks()];
const asks = () => askRows(D.waiting(), (x) => D.words(x).question);
// The one in hand: the one he came to, else the first he did not put off.
const atHand = (things = needs()) => things.find((t) => t.key === P.open && !P.passed.has(t.key)) ?? things.find((t) => !P.passed.has(t.key) && !P.left.has(t.key)) ?? things.find((t) => !P.passed.has(t.key)) ?? null;
function needsCard() {
  const things = needs();
  if (!things.length) return null;
  const at = atHand(things);
  if (!at) return null;
  return card('needs', at.offer ? connection(at.offer) : question(at, things.length > 1 ? QUESTION.at(things.indexOf(at) + 1, things.length) : null));
}
// Put off: the next one stands there, and after the last the field.
function later(key) { P.passed.add(key); Object.assign(P, { open: null, whole: false }); draw(); }
const connects = (o) => o.items.some((x) => x.key === 'hear' || x.key === 'follow');
const askOf = (o) => (o.state === 'gone' ? CONNECTION.gone : o.films ? o.question : connects(o) ? CONNECTION.question(o.program, o.film) : CONNECTION.footageOnly(o.film));
// What he leaves out of one; a large place of pictures is left out from the start.
function offOf(o) {
  const had = P.off.get(o.id);
  if (had?.seen === o.seen) return had.keys;
  // A change to the films he had left out stays out when something else changed since.
  const keys = new Set(o.items.filter((x) => x.off || (o.films && had?.keys.has(x.key))).map((x) => x.key));
  P.off.set(o.id, { seen: o.seen, keys });
  return keys;
}
const takeOf = (o) => { const off = offOf(o); return o.items.map((x) => x.key).filter((k) => !off.has(k)); };
// What he can turn on and off: all the footage together, where a large place that is left out from the start has a
// line of its own, and last the words said in it, which are off at first.
const sum = (xs, k) => xs.reduce((s, x) => s + (x[k] ?? 0), 0);
const kindsOf = (x) => x.both ?? { [x.stills ? 'stills' : 'clips']: x.n ?? 0 };
function choicesOf(o) {
  const all = o.items.filter((x) => x.key.startsWith('footage:'));
  const footage = [false, true].flatMap((stills) => [false, true].map((off) => all.filter((x) => !!x.stills === stills && !!x.off === off))).filter((xs) => xs.length)
    .map((xs) => ({ keys: xs.map((x) => x.key), name: CONNECTION.footage({ clips: sum(xs.map(kindsOf), 'clips'), stills: sum(xs.map(kindsOf), 'stills') }), how: CONNECTION.footageHow(sum(xs, 'busy'), sum(xs, 'out')) }));
  return [...footage, ...(o.items.some((x) => x.key === 'speech') ? [{ keys: ['speech'], name: CONNECTION.speech, how: CONNECTION.speechHow }] : [])];
}
function connection(o) {
  if (o.state === 'gone') return h('div', { class: 'place-open', 'data-waits': o.id }, h('p', { class: 'place-question', text: CONNECTION.gone }), sayThis(CONNECTION.sayAgain));
  if (o.films) return filmsChange(o);
  const asks = [h('p', { class: 'place-question', text: askOf(o) }), h('p', { class: 'place-from', text: CONNECTION.from(o.folder, agoOf(o.time), connects(o) && !o.made) })];
  const said = P.said.get(o.id);
  if (o.state !== 'waiting' && !o.again) return h('div', { class: 'place-open', 'data-waits': o.id }, ...asks, h('p', { class: 'place-answered', text: o.state === 'no' ? CONNECTION.declined : standsOf(o) }));
  const off = offOf(o);
  const isOff = (c) => c.keys.every((k) => off.has(k));
  const take = takeOf(o);
  const busy = P.busy.has(o.id);
  const has = (key) => o.items.some((x) => x.key === key);
  const does = CONNECTION.does(has('hear'), has('follow'));
  const turn = (c) => { const on = isOff(c); for (const k of c.keys) if (on) off.delete(k); else off.add(k); draw(); };
  const choices = choicesOf(o);
  // One lone thing to say yes to is the question itself: there is nothing to turn off.
  const one = choices.length === 1 && !does;
  const words = (c) => h('span', { class: 'place-choice' }, h('span', { text: c.name }), h('span', { class: 'place-how', text: c.how }));
  return h('div', { class: 'place-open', 'data-waits': o.id }, ...asks,
    does ? h('p', { class: 'place-does', text: does }) : null,
    choices.length ? h('ul', { class: 'place-choices' }, ...choices.map((c) => h('li', { 'data-line': c.keys[0] }, one ? words(c)
      : h('button', { class: 'place-turn', type: 'button', role: 'switch', 'aria-checked': String(!isOff(c)), disabled: busy, onclick: () => turn(c) }, words(c), h('span', { class: 'switch-sign' }))))) : null,
    // The settings of another program than Claude Code, by their files: the yes is for these.
    ...o.items.filter((x) => x.writes && !off.has(x.key)).map((x) => h('p', { class: 'place-quiet place-takes', text: CONNECTION.writes(x.writes) })),
    said ? h('p', { class: 'place-fault', text: said }) : null,
    h('div', { class: 'place-acts ends' }, act('', CONNECTION.notNow, () => connect(o, []), { disabled: busy || F.away }),
      act('first', connects(o) ? CONNECTION.yes : CONNECTION.add, () => connect(o, take), { disabled: busy || !take.length || F.away })));
}
// Changes to the films themselves: each with a switch and what it does, and one press for those left on. What cannot be done
// as the films are now says why and has none. Answered, each says how it went, and one press puts it all back.
function filmsChange(o) {
  const said = P.said.get(o.id);
  const busy = P.busy.has(o.id);
  const still = { disabled: busy || F.away };
  const done = o.state === 'yes';
  const head = !done ? askOf(o) : o.items.some((x) => !x.done.off && !x.done.wrong) ? FILMS.row : FILMS.none;
  const asks = [h('p', { class: 'place-question', role: done ? 'status' : null, text: head }), h('p', { class: 'place-from', text: FILMS.from(o.folder, agoOf(o.time)) })];
  const words = (x, ...lines) => h('span', { class: 'place-choice' }, h('span', { text: x.name }), ...lines.filter(Boolean).map((text) => h('span', { class: 'place-how', text })));
  const says = (x) => words(x, x.facts && FILMS.facts(x.facts), x.how);
  const fault = said ? h('p', { class: 'place-fault', text: said }) : null;
  const list = (row) => h('ul', { class: 'place-choices' }, ...o.items.map((x) => h('li', { 'data-line': x.key }, row(x))));
  if (done) {
    return h('div', { class: 'place-open', 'data-waits': o.id }, ...asks, list((x) => words(x, x.done.wrong ? FILMS.wrong(x.done.value, x.done.wrong) : x.done.value)), fault,
      h('div', { class: 'place-acts ends' }, o.undo ? act('', FILMS.undo, () => changeFilms(o, { op: 'films_undo', offer: o.id }), still) : null, act('first', FILMS.close, closePlace)));
  }
  if (o.state === 'no' && !o.again) return h('div', { class: 'place-open', 'data-waits': o.id }, ...asks, h('p', { class: 'place-answered', role: 'status', text: FILMS.declined }));
  const off = offOf(o);
  const take = takeOf(o);
  const turn = (k) => { if (!off.delete(k)) off.add(k); draw(); };
  const before = o.state === 'no' && o.line ? h('p', { class: 'place-quiet', text: o.line }) : null;
  const answer = (keys) => changeFilms(o, { op: 'films_change', offer: o.id, seen: o.seen, take: keys });
  return h('div', { class: 'place-open', 'data-waits': o.id }, ...asks, before,
    list((x) => (x.cannot || o.items.length === 1 ? says(x)
      : h('button', { class: 'place-turn', type: 'button', role: 'switch', 'aria-checked': String(!off.has(x.key)), disabled: busy, onclick: () => turn(x.key) }, says(x), h('span', { class: 'switch-sign' })))),
    fault, h('div', { class: 'place-acts ends' }, act('', FILMS.notNow, () => (o.again ? closePlace() : answer([])), still), act('first', FILMS.yes, () => answer(take), { disabled: still.disabled || !take.length })));
}
async function changeFilms(o, op) {
  const me = P;
  me.open = o.id;
  me.busy.add(o.id);
  me.said.delete(o.id);
  draw();
  try {
    const r = await D.api.act([op]);
    // Taken back, it can be a yes again there.
    me.left.set(o.id, op.op === 'films_undo' ? { ...r.setup, again: true } : r.setup);
    me.off.delete(o.id);
    D.changed();
  } catch (e) {
    me.said.set(o.id, e?.status === 409 ? FILMS.changed : e?.line ?? FIELD.notSent);
    // As it is now, in the place of what was on the page.
    const now = await D.api.read(`/api/board/setup?${new URLSearchParams({ id: o.id })}`).catch(() => null);
    if (now?.state === 'waiting') { me.left.delete(o.id); F.offers = [now, ...F.offers.filter((x) => x.id !== o.id)]; } else if (now) me.left.set(o.id, now);
  }
  me.busy.delete(o.id);
  await read();
  // The film he was in is off the list: another one stands there.
  const list = F.state?.projects;
  if (Array.isArray(list) && D.project() && !list.some((p) => p.id === D.project())) D.film();
}
// What was done to the films today, a row that opens it with its undo.
function filmsDone() {
  const o = F.offers.find((x) => x.films && x.state === 'yes' && x.undo && !P.left.has(x.id));
  return o ? card('films', h('button', { class: 'place-fold', type: 'button', onclick: () => openPlace(o.id) }, h('h2', { text: FILMS.row }), h('span', { class: 'place-when', text: agoOf(o.time) }), icon('down'))) : null;
}
// How a yes stands: what did not go, or that it is done. How far the footage is, the film says.
const wrongIn = (o) => o.items.find((x) => x.done?.wrong)?.done.wrong ?? null;
const leftIn = (o) => o.items.filter((x) => x.key.startsWith('footage:') && x.done?.off).map(kindsOf);
const standsOf = (o) => (wrongIn(o) ? CONNECTION.failed(wrongIn(o)) : leftIn(o).length ? CONNECTION.without({ clips: sum(leftIn(o), 'clips'), stills: sum(leftIn(o), 'stills') }) : CONNECTION.done);
async function connect(o, take) {
  const me = P;
  me.open = o.id;
  me.busy.add(o.id);
  me.said.delete(o.id);
  draw();
  try {
    const r = await D.api.act([{ op: 'turn_on', offer: o.id, seen: o.seen, take }]);
    me.left.set(o.id, r?.setup ?? { ...o, state: take.length ? 'yes' : 'no', items: o.items.map((x) => (take.includes(x.key) ? x : { ...x, done: { off: true } })) });
    if (take.length && D.project() !== o.project) D.film(o.project); else D.changed();
  } catch (e) { me.said.set(o.id, e?.status === 409 ? CONNECTION.changed : e?.line ?? FIELD.notSent); }
  me.busy.delete(o.id);
  stand(me, o.id);
  await read();
}
// One he said yes to is not among those that stand any more: it is asked after by its id while its footage is
// read in.
function stand(me, id) {
  if (P !== me) return;
  const now = me.left.get(id);
  if (!now) return;
  draw();
  clearTimeout(me.timer);
  if (now.films) return;
  if (now.state === 'yes' && !wrongIn(now) && !leftIn(now).length) me.goes ??= setTimeout(() => goOn(me, id), GOES_MS);
  if (now.state === 'yes' && now.items.some((x) => x.key.startsWith('footage:'))) {
    me.timer = setTimeout(async () => { const r = await D.api.read(`/api/board/setup?${new URLSearchParams({ id })}`).catch(() => null); if (r?.state === 'yes') me.left.set(id, r); stand(me, id); }, READ_IN_MS);
  }
}

// Connected, there is nothing left to press: the next thing that waits stands there, or the film does.
function goOn(me, id) {
  me.goes = null;
  if (P !== me || me.field.value || wrongIn(me.left.get(id) ?? { items: [] })) return;
  me.left.delete(id);
  if (needs().some((t) => !me.passed.has(t.key))) later(id); else closePlace();
}

// What he answered stands over the field as what he asks does, with who has it: the chat, or that it waits for it.
function tell(me, x, text) {
  const row = rowsNow().find((r) => r.key === F.work?.asked?.[recordOf(x)]);
  if (row) me.sent = { text, at: Date.now(), time: new Date().toISOString(), to: row.name, heard: row.connected };
}
// One answer, to every chat that asked the same: `of` gives it from the words of each.
async function answerAll(t, of) {
  let line = null;
  for (const [x, w] of [t.x, ...t.also].map((y) => [y, D.words(y)])) { const a = of(w, x); if (a) line = (await D.answer(x, w.question, a)) ?? line; }
  return line;
}
function question(t, at) {
  const { x } = t;
  const w = D.words(x);
  const answers = answersOf(w).filter((a) => a.send);
  const said = P.said.get(x.key);
  const press = async (a) => {
    const me = P;
    me.said.delete(x.key);
    me.busy.add(x.key);
    draw();
    const line = await answerAll(t, (v, y) => (y === x ? a : answersOf(v).find((o) => o.send && o.label === a.label)));
    me.busy.delete(x.key);
    if (line) me.said.set(x.key, line); else tell(me, x, a.label);
    draw();
  };
  if (w.permission === 'share.speech') {
    return h('div', { class: 'place-open', 'data-waits': x.key, 'data-permission': 'share.speech' },
      h('div', { class: 'place-about' }, h('div', {}, h('p', { class: 'place-question', text: w.question }), h('p', { class: 'place-who' }, h('span', { text: w.who }), at ? h('span', { class: 'place-at', text: at }) : null))),
      ...(w.notes ?? []).map((n) => h('p', { class: 'place-quiet place-takes', text: n })),
      said ? h('p', { class: 'place-fault', text: said }) : null,
      h('div', { class: 'place-acts ends' }, ...answers.map((a, i) => h('button', { class: `place-act${i === 0 ? ' first' : ''}`, type: 'button', 'data-act': a.label, disabled: P.busy.has(x.key) || F.away, onclick: () => press(a) }, a.label))));
  }
  return h('div', { class: 'place-open', 'data-waits': x.key },
    h('div', { class: 'place-about' }, picture(x, `waits:${x.key}`), h('div', {}, h('p', { class: 'place-question', text: w.question }), h('p', { class: 'place-who' }, h('span', { text: w.who }), at ? h('span', { class: 'place-at', text: at }) : null))),
    w.said ? h('p', { class: 'place-his', text: w.said }) : null,
    w.lines.length ? h('ul', { class: 'place-lines' }, ...w.lines.map((t) => h('li', { text: t }))) : null,
    ...(w.notes ?? []).map((t) => h('p', { class: 'place-quiet', text: t })),
    w.more ? opensLonger(h('button', { class: `place-context${P.whole ? ' whole' : ''}`, type: 'button', 'aria-expanded': String(P.whole), text: w.more, onclick: () => { P.whole = !P.whole; draw(); } }), 'whole') : null,
    said ? h('p', { class: 'place-fault', text: said }) : null,
    // Every answer is a button as wide as the card, one under the other. What only moves on stands apart, at the card's foot.
    answers.length ? h('div', { class: 'place-acts told' }, ...answers.map((a) => h('button', { class: `place-act${a.on ? ' on' : ''}`, type: 'button', 'data-act': a.label, disabled: P.busy.has(x.key) || F.away, onclick: () => press(a) }, h('span', { text: a.label }), a.note ? h('span', { class: 'place-note', text: a.note }) : null))) : null,
    h('div', { class: 'place-acts ends' }, act('', QUESTION.show, leave(() => D.see({ key: x.key }))), act('', QUESTION.later, () => later(x.key))));
}

// ---------- the field ----------

// Who can get what he asks: each of his chats that hears him, and cut0's own agent where it can start.
function receivers(rows) {
  const list = rows.filter((r) => r.connected && r.lane).map((r) => ({ key: r.key, name: r.name, lane: r.lane, model: D.modelOf(r.lane) }));
  if (D.own()) list.push({ key: 'own', own: true, name: null });
  return list;
}
// The one he chose, else the one that works where he is on the film, else the first; with nobody there the
// next chat that connects hears it.
function receiver(rows = rowsNow()) {
  const all = receivers(rows);
  const here = D.receiver();
  return all.find((r) => r.key === P.to) ?? all.find((r) => here?.lane && r.lane === here.lane) ?? all.find((r) => !r.own) ?? { key: 'next', name: null, next: true };
}
const toWords = (r) => (r.own ? FIELD.own : r.name ? FIELD.to(r.name) : FIELD.next);
// Who gets it, and the model beside it, which stays whole when the name is long.
const toKids = (r) => [h('span', { class: 'place-to-name', text: toWords(r) }), r.model ? h('span', { class: 'place-to-model', text: r.model }) : null];
// The question his typing answers: the one in hand, where it takes his own words.
function answering() {
  if (modeNow() !== 'needs') return null;
  const t = atHand();
  return t?.x && D.words(t.x).words ? t : null;
}
const answered = () => answering()?.x ?? null;
const ownName = () => FIELD.own.replace(/^to /, '');
const calledLane = (rows, lane) => rows.find((r) => r.lane === lane || r.keys?.includes(lane))?.name ?? nameOfLane(lane);
function drawField(rows) {
  const mode = modeNow();
  const x = answered();
  // It is there where it can be typed in: under a question that takes his own words, and to ask; among his chats only
  // while there is none.
  P.foot.hidden = mode === 'needs' ? !x : mode === 'chats' ? rows.length > 0 : D.typesHere();
  const to = receiver(rows);
  const all = receivers(rows);
  const about = x ? null : aboutHere();
  P.field.placeholder = x ? FIELD.answer : about ? about.field ?? FIELD.askOf(about.name) : FIELD.ask;
  P.field.disabled = F.away;
  const many = !x && all.some((r) => r.key !== to.key);
  fill(P.to_el, [many ? h('button', { class: 'place-who-gets', type: 'button', 'aria-expanded': String(P.chooses), onclick: () => { P.chooses = !P.chooses; draw(); } }, ...toKids(to), icon('down'))
    : about?.alone && to.name ? null : h('span', { class: 'place-who-gets' }, ...toKids(x ? { name: x.who ?? CHAT.notConnected } : to))]);
  if (!many) P.chooses = false;
  const last = P.refused || x || about?.alone ? null : lastAsked(rows);
  const offered = !P.chooses && !(P.refused && P.field.value) && offer();
  const gets = P.chooses ? h('div', { class: 'place-gets' }, ...all.map((r) => h('button', { class: `place-get${r.key === to.key ? ' on' : ''}`, type: 'button', 'aria-pressed': String(r.key === to.key), 'data-to': r.key, onclick: () => { Object.assign(P, { to: r.key, chooses: false }); draw(); P.field.focus(); } },
    h('span', { class: 'place-what', text: r.own ? ownName() : r.name }), r.model ? h('span', { class: 'place-when', text: r.model }) : null))) : null;
  const unsearchedSpeech = !!(last?.answer && !P.chooses && SPEECH_UNSEARCHED_RE.test(last.answer));
  fill(P.asked, [gets, about?.alone && !P.chooses ? h('p', { class: 'place-of', text: about.name }) : null, about?.at && !P.chooses ? h('p', { class: 'place-who', text: about.at }) : null, P.refused ? h('p', { class: 'place-fault', text: P.refused }) : null,
    last && !P.chooses ? h('p', { class: 'place-mine', text: last.text.replace(/\s*cut0:\/\/\S+$/, '') }) : null,
    // On its way it waits for nobody yet: the field says that it works.
    last && !last.going && !P.chooses ? h('p', { class: last.answer ? 'place-reply' : 'place-quiet', text: last.answer ?? (last.heard ? QUESTION.sent(last.to) : last.ended ? FIELD.ended : FIELD.waits(last.to)) }) : null,
    unsearchedSpeech ? speechSwitchRow('answer') : null,
    last?.answer && !P.chooses ? h('p', { class: 'place-who', text: [last.by && upper(whom(last.by)), last.when ? agoOf(last.when) : null].filter(Boolean).join(', ') }) : null,
    offered ? h('div', { class: 'place-acts' }, act('first', offered, () => sendAsk(offered), { disabled: F.away })) : null]);
}
// What the field is about. A moment found in Footage is that only where he asked to ask about it: the panel is then its
// card alone, and the one he opens at the button is of all his chats, as on every page.
function aboutHere() { const about = D.about(); return about?.alone && P.mode !== 'ask' ? null : about; }
// The question that goes at one press, while nothing was asked of what is in hand.
const offer = () => (answered() || P.sent ? null : aboutHere()?.asks) ?? null;
// What he asked last and what came back: the one on its way until the reads have it, else the newest of today.
function lastAsked(rows) {
  const list = D.asked();
  if (P.sent && !list.some((a) => a.text === P.sent.text && Date.parse(a.time) >= P.sent.at - 5000)) return P.sent;
  const a = list[0];
  if (!a || Date.now() - Date.parse(a.time) >= ASKED_MS) return null;
  return { ...a, to: a.own ? ownName() : a.lane ? calledLane(rows, a.lane) : null, by: a.own ? ownName() : a.by ? calledLane(rows, a.by) : null };
}
async function typed(ev) {
  if (ev.key === 'Escape') { ev.preventDefault(); if (P.chooses) { P.chooses = false; draw(); } else closePlace(); return; }
  if (ev.key !== 'Enter' || ev.isComposing) return;
  const text = P.field.value.trim() || offer();
  if (!text) return;
  ev.preventDefault();
  await sendAsk(text);
}
async function sendAsk(text) {
  const me = P;
  const x = answering();
  const to = receiver();
  const about = x ? null : aboutHere();
  me.field.value = '';
  me.refused = null;
  const told = about?.tell?.(text) ?? text;
  if (!x) me.sent = { text: told, at: Date.now(), time: new Date().toISOString(), to: to.own ? ownName() : to.name, going: true };
  const sent = me.sent;
  draw();
  const line = x ? await answerAll(x, (w) => ({ send: w.write(text), done: text })) : await D.ask(told, to);
  // What came of one of a moment stands under its clip.
  if (!line) {
    if (sent) sent.going = false;
    if (x) tell(me, x.x, text);
    if (!x && about?.alone && P === me) closePlace(); else if (P === me) draw();
    return;
  }
  // What was refused is back in the field, to send again once that is put right.
  Object.assign(me, { refused: line, sent: null });
  if (!me.field.value) me.field.value = text;
  draw();
}

// ---------- the keys ----------

const typing = (t) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t?.isContentEditable;
// A opens it from every page and closes it again, as Escape does; / gives the keys to its field; the arrows go
// from one thing to press to the next. While it is open the page behind it hears no key.
function onKey(ev) {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const a = ev.key.toLowerCase() === 'a' && !typing(ev.target);
  const take = () => { ev.preventDefault(); ev.stopImmediatePropagation(); };
  if (!P) { if (a && isThere()) { take(); openPlace(D.about()?.alone ? 'ask' : null); } return; }
  // Every page over the film hears the window's keys too, after this: what is typed here is not for it.
  ev.stopImmediatePropagation();
  if (ev.target === P.field) { typed(ev); return; }
  if (ev.key === 'Escape' || a) { take(); closePlace(); return; }
  if (ev.key === '/') { take(); P.field?.focus(); return; }
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    take();
    const all = [...(P.column?.querySelectorAll('button:not(:disabled), input:not(:disabled)') ?? [])];
    const at = all.indexOf(document.activeElement);
    all[Math.min(all.length - 1, Math.max(0, at + (ev.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  }
}
