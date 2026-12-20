// The one place between him and his agents: a button at the top right of every page, whose words are the
// most important true thing, and the panel it opens under itself, over the page:
//
//   Needs you    what waits for him, the first one open in full with its answers as buttons, the others a
//                line each; a connection that waits is one of them and is answered here
//   Your chats   a row each: its name, what it does now in its own words, since when, those that work first;
//                one that does not hear him carries Connect; pressed, a row opens what it made today in itself
//   Done today   one line, opened by a press
//   the field    ask, always at the foot, with who gets it at its right, and the last thing he asked over it
//
// It closes with Escape or a press outside and keeps its place. Reads: /api/board/agent-work, /api/board/chats
// and /api/board/setup. What waits, its words and the sending of an answer are the film's own (app.js).
import { h, fill } from './view.js';
import { frameOf, setCorner } from './frame.js';
import { away, back, sheet } from './live.js';
import { calmNow, MOVE, SPRING } from './motion.js';
import { agoOf } from './chapters-agents.js';
import { nameOfLane } from './chat-words.js';
import { calledIn, doingOf, forOf, madeWords, recordOf } from './agents-words.js';
import { answersOf } from './question.js';
import { onceOn, oncePress } from './claude-once.js';
import { ONCE } from './claude-words.js';
import { setPicture, shapeOf } from './picture.js';
import { stillsKeeper } from './grid.js';
import { fadeHead } from './fade.js';
import { askRows, buttonWords, chatRows } from './place-rows.js';
import { HEADINGS, CONNECTION, QUESTION, CHAT, NOBODY, FIELD, AWAY, countsOf } from './place-words.js';

// A third of the window (frame b4 of the references: 480 px of a window 1440 wide), within what reads well.
const WIDE = [400, 520];
const UNDER = 12;
// How high every picture of the panel stands.
const HIGH = 32;
// Rows before the rest is folded behind one, and what a chat made.
const CHATS = 5;
const WAITS = 4;
const STEPS = 5;
const DONE = 8;
// The reads are made again at most this often while something goes on, and at least this often; a footage
// that is read in since his yes is asked after while the panel is open.
const REST_MS = 4000;
const EVERY_MS = 20000;
const READ_IN_MS = 3000;
// An ask and its answer stand over the field for this long.
const ASKED_MS = 24 * 3600 * 1000;
const OFFER = /^s\d{1,12}$/;

let P = null;
let D = null;
const F = { work: null, chats: null, offers: [], of: null, at: 0, away: false };
export const placeOpen = () => !!P;

// `deps`: api, project(), waiting() what waits for him (next.js), words(x) how one reads (asking.js),
// answer(x, question, a) sends one and gives the line it was refused with or null, see(thing) goes to it on
// the film, pictures(thing) the stills that show what waits or was made, first choice first, nameOf(made) a
// version's name there, receiver() who hears an ask where he is, modelOf(lane), own() whether cut0's own agent
// can be asked, asked() what he asked, the newest first, ask(text, to) sends one and gives the line it was
// refused with or null, about() what is in
// hand on the film, { name }, or null, film(project) opens a film that was not there, settings(lane), opened() once it is open.
export function startPlace(deps) {
  D = { ...deps, timer: 0, at: 0, reading: false };
  setCorner(button);
  addEventListener('keydown', onKey, true);
  addEventListener('resize', () => draw());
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
  D.reading = true;
  D.at = Date.now();
  const q = new URLSearchParams({ project: project ?? '' });
  const ids = D.waiting().map(recordOf).filter(Boolean).slice(0, 200);
  const get = (path) => D.api.read(path).catch(() => null);
  const [work, chats, setup] = await Promise.all([project && get(`/api/board/agent-work?${q}${ids.length ? `&asks=${ids.join(',')}` : ''}`), project && get(`/api/board/chats?${q}`), get('/api/board/setup')]);
  D.reading = false;
  if (project === D.project()) {
    if (F.of !== project) { Object.assign(F, { of: project, work: null, chats: null }); if (P) Object.assign(P, { sent: null, refused: null }); }
    if (work) F.work = work;
    if (chats) F.chats = chats;
    if (Array.isArray(setup?.offers)) F.offers = setup.offers;
    if (work || chats || setup) F.at = Date.now();
  }
  redraw();
  clearTimeout(D.timer);
  D.timer = setTimeout(read, D.again ? 0 : EVERY_MS);
  D.again = false;
}

// ---------- what is true ----------

const offersNow = () => F.offers.filter((o) => o.state === 'waiting' && !P?.left.has(o.id));
// Of the film he is in alone: what was read of the one he left is nobody's.
const ofHere = () => F.of === D.project();
const rowsNow = () => (ofHere() ? chatRows(F) : []);

// ---------- the button ----------

const isThere = () => !!D && D.project() !== undefined && (!!D.project() || !!offersNow().length);
function button() {
  if (!isThere()) return null;
  // A question about footage alone is one that waits: the chat is connected already.
  const rows = rowsNow();
  const toConnect = offersNow().filter((o) => o.items.some((i) => i.key === 'hear')).length;
  const w = buttonWords({ offers: toConnect, rows, waits: asks().length + offersNow().length - toConnect, first: !rows.some((r) => r.connected) && !!oncePress() });
  return h('button', { class: `place-button${w.connect && !P ? ' connect' : ''}`, type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': String(!!P), 'aria-label': w.aloud, text: w.text, onmousedown: (ev) => ev.preventDefault(), onclick: () => (P ? closePlace() : openPlace()) });
}
function redraw() {
  for (const el of document.querySelectorAll('.frame-line')) {
    const was = el.querySelector(':scope > .place-button');
    const now = button();
    if (!was !== !now) { if (was) was.remove(); else el.append(now); continue; }
    if (!now) continue;
    was.className = now.className;
    if (was.textContent !== now.textContent) was.textContent = now.textContent;
    for (const a of ['aria-label', 'aria-expanded']) was.setAttribute(a, now.getAttribute(a));
  }
  draw();
}

// ---------- the panel ----------

let sheets = null;
// `on`: what it opens on, the key of a thing that waits or the id of a connection; 'ask' for the field,
// with the words he had typed there (`text`).
export const placeTyped = () => P?.field?.value.trim() || null;
export async function openPlace(on = null, text = '') {
  if (!D) return;
  if (P) { if (on) { P.open = on; draw(); askedFor(on); } return; }
  P = { open: on, row: null, left: new Map(), off: new Map(), unfolded: new Set(), to: null, about: null, chooses: false, said: new Map(), busy: null, sent: null, refused: null, whole: false, back: document.activeElement, timer: 0 };
  const me = P;
  me.k = stillsKeeper(D.api, () => { if (P === me) draw(); });
  await (sheets ??= sheet('one-place'));
  if (P !== me) return;
  me.field = h('input', { class: 'place-field', type: 'text', autocomplete: 'off', spellcheck: 'true', 'aria-label': FIELD.ask, onkeydown: typed });
  me.field.value = text;
  Object.assign(me, { list: h('div', { class: 'place-list' }), asked: h('div', { class: 'place-asked' }), to_el: h('div', { class: 'place-to' }) });
  me.behind = h('div', { class: 'place-behind', onclick: closePlace });
  me.column = h('div', { class: 'place-column', role: 'dialog', 'aria-label': HEADINGS.chats, tabindex: '-1' }, me.list, h('div', { class: 'place-card place-ask' }, me.asked, h('div', { class: 'place-line' }, me.field, me.to_el)));
  me.el = h('section', { class: 'place' }, me.behind, me.column);
  document.body.append(me.el);
  redraw();
  // With nothing that waits and nobody at work he came to ask.
  if (on === 'ask' || (!needs().length && !rowsNow().some((r) => r.working))) me.field.focus(); else me.column.focus();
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
  fill(P.list, [F.away ? h('p', { class: 'place-away', text: AWAY(F.at ? agoOf(F.at) : 'now') }) : null, needsCard(rows), chatsCard(rows), doneCard(rows)]);
  P.list.classList.add('scroll-fade');
  fadeHead(P.list);
  drawField(rows);
  P.k.askSoon();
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
  m.kind === 'version' ? picture(m, `${who ? 'done' : 'chat'}:${m.id}`) : null, h('span', { class: 'place-what', text: `${who ? `${who}: ` : ''}${called(m)}` }), h('span', { class: 'place-when', text: agoOf(m.time) }));
const rest = (key, text) => h('button', { class: 'place-more', type: 'button', 'data-more': key, text, onclick: () => { P.unfolded.add(key); draw(); } });
const card = (key, ...kids) => h('section', { class: 'place-card', 'data-card': key }, ...kids);
const head = (text) => h('div', { class: 'place-head' }, h('h2', { text }));

// Done today: one line with its counts; pressed, what was made, the newest first.
function doneCard(rows) {
  const counts = countsOf(rows);
  if (!counts) return null;
  const open = P.unfolded.has('done');
  const made = open ? rows.flatMap((r) => r.made.map((m) => ({ r, m }))).sort((a, b) => b.m.time.localeCompare(a.m.time)).slice(0, DONE) : [];
  return card('done', h('button', { class: 'place-fold', type: 'button', 'aria-expanded': String(open), onclick: () => { if (!P.unfolded.delete('done')) P.unfolded.add('done'); draw(); } },
    h('h2', { text: HEADINGS.done }), h('span', { class: 'place-when', text: counts })),
  open ? h('div', { class: 'place-steps' }, ...made.map(({ r, m }) => step(m, r.name))) : null);
}

// ---------- his chats ----------

function chatsCard(rows) {
  if (!rows.length) return (ofHere() && F.chats) || !D.project() ? nobody() : null;
  const shown = P.unfolded.has('chats') || rows.length <= CHATS + 1 ? rows : rows.slice(0, CHATS);
  return card('chats', head(HEADINGS.chats), ...shown.map(chatRow), shown.length < rows.length ? rest('chats', CHAT.chats(rows.length - shown.length)) : null, onceCard(false));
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
  return h('div', { class: 'place-once' }, h('p', { class: 'place-quiet', text: x.wrong ?? ONCE.among }), act(first ? 'first' : '', x.busy ? ONCE.busy : ONCE.yes, x.run, { disabled: x.busy || F.away }));
}
const sayThis = (how) => h('div', { class: 'place-say' }, h('p', { class: 'place-quiet', text: how }), h('div', { class: 'place-words' }, h('p', { text: CHAT.line }), act('', CHAT.copy, copyLine)));
async function copyLine(ev) {
  const b = ev.currentTarget;
  try { await navigator.clipboard.writeText(CHAT.line); b.textContent = CHAT.copied; } catch { getSelection().selectAllChildren(b.previousSibling); }
}
const clock = (t) => (Date.now() - Date.parse(t) < 20 * 3600000 ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }));
const waitsOf = (r) => D.waiting().some((x) => F.work?.asked?.[recordOf(x)] === r.key);
function doingWords(r) {
  if (P.busy === r.key) return CHAT.connecting;
  if (P.said.has(r.key)) return P.said.get(r.key);
  if (!r.connected) return r.since_deaf ? CHAT.since(clock(r.since_deaf)) : CHAT.notConnected;
  if (r.working) return doingOf(r) ?? CHAT.working;
  return waitsOf(r) ? CHAT.waits : r.made[0] ? called(r.made[0]) : r.doing?.text ?? CHAT.none;
}
function chatRow(r) {
  const open = P.row === r.key;
  // One he has just connected again says so, and no longer since when it was quiet.
  const when = r.waits || P.said.has(r.key) ? '' : r.working && r.since ? forOf(r.since) : r.last ? agoOf(r.last) : '';
  // The part it works on is the one it made something in last.
  const pic = picture(r.made.find((m) => m.kind === 'version'), `row:${r.key}`);
  return h('div', { class: `place-chat${open ? ' open' : ''}${r.connected ? '' : ' deaf'}${(r.working && !r.waits) || P.said.has(r.key) ? '' : ' rest'}`, 'data-chat': r.key },
    h('button', { class: 'place-row', type: 'button', 'aria-expanded': String(open), onclick: () => { P.row = open ? null : r.key; draw(); if (!open) P?.list.querySelector('.place-chat.open')?.scrollIntoView({ block: 'nearest' }); } },
      pic, h('span', { class: 'place-words-of' }, h('span', { class: 'place-name', text: r.name }), h('span', { class: 'place-doing', text: doingWords(r) })), r.connected ? h('span', { class: 'place-when', text: when }) : null),
    r.connected ? null : act(r.since_deaf && !offersNow().length ? 'first' : '', P.busy === r.key ? CHAT.connecting : r.lane ? CHAT.reconnect : CHAT.connect, () => connectChat(r), { disabled: !!P.busy || F.away }),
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
      r.connected && (r.lane || r.run) ? act('', CHAT.ask, () => { Object.assign(P, { to: r.key, about: null }); draw(); P.field.focus(); }) : null,
      run ? act('', P.busy === run ? CHAT.stopping : CHAT.stop, () => send(run, () => D.api.post('/api/owner/run/stop', { run }), r.key), { disabled: !!P.busy || F.away }) : null),
    r.lane ? h('button', { class: 'place-more', type: 'button', 'data-act': CHAT.settings, text: CHAT.settings, onclick: leave(() => D.settings(r.lane)) }) : null);
}
// One act on its way: what it was refused with, or what it did, stands at `at` until the panel closes.
async function send(busy, run, at, done = () => null) {
  const me = P;
  me.busy = busy;
  me.said.delete(at);
  draw();
  let out = null;
  try { out = await run(); const line = done(out); if (line) me.said.set(at, line); D.changed(); } catch (e) { me.said.set(at, e?.line ?? FIELD.notSent); }
  me.busy = null;
  await read();
  return out;
}
// Connect, whole, by one press: a connection he said no to before is a yes now; a chat whose folder cut0 knows
// gets its new key there; any other is told the one line that asks for it.
async function connectChat(r) {
  if (r.offer) return connect(r.offer, takeOf(r.offer));
  if (!r.lane || !r.folders.length) { Object.assign(P, { row: r.key, tells: r.key }); return draw(); }
  return send(r.key, () => D.api.act([{ op: 'connect', project: D.project(), lane: r.lane, again: true }]), r.key, (a) => {
    if (a?.connect?.refused) return a.connect.refused;
    if (a?.connect?.kept) return CHAT.again;
    Object.assign(P ?? {}, { row: r.key, tells: r.key });
    return null;
  });
}

// ---------- what waits for him ----------

// The connections first, then the film's own; one he has just answered stays until he goes on.
const needs = () => [...[...offersNow(), ...(P?.left.values() ?? [])].map((o) => ({ key: o.id, offer: o })), ...asks()];
const asks = () => askRows(D.waiting(), (x) => (x.kind === 'rule' ? QUESTION.rule(D.words(x).question) : D.words(x).question));
function needsCard() {
  const things = needs();
  if (!things.length) return null;
  const at = things.find((t) => t.key === P.open) ?? things[0];
  const others = things.filter((t) => t !== at && !P.left.has(t.key));
  const shown = P.unfolded.has('needs') || others.length <= WAITS + 1 ? others : others.slice(0, WAITS);
  return card('needs', head(HEADINGS.needs), at.offer ? connection(at.offer) : question(at),
    ...shown.map((t) => h('button', { class: 'place-row one', type: 'button', 'data-waits': t.key, onclick: () => { Object.assign(P, { open: t.key, whole: false }); if (P.about !== t.key) P.about = null; draw(); } }, h('span', { class: 'place-name', text: t.offer ? askOf(t.offer) : t.row }))),
    shown.length < others.length ? rest('needs', QUESTION.older(others.length - shown.length)) : null);
}
const askOf = (o) => (o.state === 'gone' ? CONNECTION.gone : !o.items.some((x) => x.key === 'hear' || x.key === 'follow') ? CONNECTION.footageOnly(o.film) : o.made ? CONNECTION.question(o.film) : CONNECTION.newFilm(o.film));
// What he leaves out of one; a large place of pictures is left out from the start.
function offOf(o) {
  const had = P.off.get(o.id);
  if (had?.seen === o.seen) return had.keys;
  const keys = new Set(o.items.filter((x) => x.off).map((x) => x.key));
  P.off.set(o.id, { seen: o.seen, keys });
  return keys;
}
const takeOf = (o) => { const off = offOf(o); return o.items.map((x) => x.key).filter((k) => !off.has(k)); };
// What it hears, its versions, and all the footage together; a large place that is left out from the start has
// a line of its own, so that what the line says is read in is.
function linesOf(o) {
  const of = (k) => o.items.filter((x) => x.key === k || x.key.startsWith(`${k}:`));
  const [hear, follow] = [of('hear'), of('follow')];
  const many = (xs) => xs.reduce((s, x) => s + (x.n ?? 0), 0);
  const out = [[hear, CONNECTION.hear], [follow, CONNECTION.follow(follow[0]?.n)],
    ...[false, true].flatMap((stills) => [false, true].map((off) => { const xs = of('footage').filter((x) => !!x.stills === stills && !!x.off === off); return [xs, CONNECTION.footage(many(xs), stills)]; }))];
  return out.filter(([x]) => x.length).map(([x, text]) => ({ keys: x.map((i) => i.key), text }));
}
function connection(o) {
  if (o.state === 'gone') return h('div', { class: 'place-open', 'data-waits': o.id }, h('p', { class: 'place-question', text: CONNECTION.gone }), sayThis(CONNECTION.sayAgain));
  const who = h('p', { class: 'place-who', text: CONNECTION.who(o.program, o.folder, agoOf(o.time)) });
  const asks = h('p', { class: 'place-question', text: askOf(o) });
  const said = P.said.get(o.id);
  if (o.state !== 'waiting' && !o.again) return h('div', { class: 'place-open', 'data-waits': o.id }, who, asks, h('p', { class: 'place-answered', text: o.state === 'no' ? CONNECTION.declined : standsOf(o) }));
  const lines = linesOf(o);
  const off = offOf(o);
  const out = (l) => l.keys.every((k) => off.has(k));
  const take = takeOf(o);
  const busy = P.busy === o.id;
  const takes = o.items.reduce((s, x) => s + (off.has(x.key) ? 0 : x.busy ?? 0), 0);
  const turn = (l) => { const on = out(l); for (const k of l.keys) if (on) off.delete(k); else off.add(k); draw(); };
  return h('div', { class: 'place-open', 'data-waits': o.id }, who, asks,
    h('ul', { class: 'place-lines' }, ...lines.map((l) => h('li', { class: out(l) ? 'out' : '', 'data-line': l.keys[0] }, h('span', { text: l.text }),
      lines.length > 1 ? h('button', { class: 'place-leave', type: 'button', text: out(l) ? CONNECTION.putBack : CONNECTION.leaveOut, onclick: () => turn(l) }) : null))),
    takes >= 60 ? h('p', { class: 'place-quiet place-takes', text: CONNECTION.takes(takes) }) : null,
    said ? h('p', { class: 'place-fault', text: said }) : null,
    h('div', { class: 'place-acts' }, act('first', busy ? CONNECTION.busy : lines.some((l) => /^(?:hear|follow)$/.test(l.keys[0])) ? CONNECTION.yes : CONNECTION.add, () => connect(o, take), { disabled: !!P.busy || !take.length || F.away }),
      act('quiet', CONNECTION.notNow, () => connect(o, []), { disabled: !!P.busy || F.away })));
}
// How a yes stands: what did not go, how far the footage is, or that it is done.
function standsOf(o) {
  const wrong = o.items.find((x) => x.done?.wrong);
  if (wrong) return CONNECTION.failed(wrong.done.wrong);
  const line = o.items.find((x) => x.key.startsWith('footage:') && !x.done?.off)?.done?.value;
  return line ? CONNECTION.read(line) : CONNECTION.done;
}
async function connect(o, take) {
  const me = P;
  me.open = o.id;
  me.busy = o.id;
  me.said.delete(o.id);
  draw();
  try {
    const r = await D.api.act([{ op: 'turn_on', offer: o.id, seen: o.seen, take }]);
    me.left.set(o.id, r?.setup ?? { ...o, state: take.length ? 'yes' : 'no' });
    if (take.length && D.project() !== o.project) D.film(o.project); else D.changed();
  } catch (e) { me.said.set(o.id, e?.status === 409 ? CONNECTION.changed : e?.line ?? FIELD.notSent); }
  me.busy = null;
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
  if (now.state === 'yes' && now.items.some((x) => x.key.startsWith('footage:'))) {
    me.timer = setTimeout(async () => { const r = await D.api.read(`/api/board/setup?${new URLSearchParams({ id })}`).catch(() => null); if (r?.state === 'yes') me.left.set(id, r); stand(me, id); }, READ_IN_MS);
  }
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
function question(t) {
  const { x } = t;
  const w = D.words(x);
  const answers = answersOf(w).filter((a) => a.send);
  const told = answers.some((a) => a.note);
  const said = P.said.get(x.key);
  const press = async (a) => {
    const me = P;
    me.said.delete(x.key);
    me.busy = x.key;
    draw();
    const line = await answerAll(t, (v, y) => (y === x ? a : answersOf(v).find((o) => o.send && o.label === a.label)));
    me.busy = null;
    if (line) me.said.set(x.key, line); else tell(me, x, a.label);
    draw();
  };
  return h('div', { class: 'place-open', 'data-waits': x.key },
    h('div', { class: 'place-about' }, picture(x, `waits:${x.key}`), h('div', {}, h('p', { class: 'place-who', text: w.who }), h('p', { class: 'place-question', text: w.question }))),
    w.said ? h('p', { class: 'place-his', text: w.said }) : null,
    w.lines.length ? h('ul', { class: 'place-lines' }, ...w.lines.map((t) => h('li', { text: t }))) : null,
    ...(w.notes ?? []).map((t) => h('p', { class: 'place-quiet', text: t })),
    w.more ? h('button', { class: `place-context${P.whole ? ' whole' : ''}`, type: 'button', 'aria-expanded': String(P.whole), text: w.more, onclick: () => { P.whole = !P.whole; draw(); } }) : null,
    said ? h('p', { class: 'place-fault', text: said }) : null,
    h('div', { class: `place-acts${told ? ' told' : ''}` },
      ...answers.map((a) => h('button', { class: `place-act${a.on ? ' on' : ''}`, type: 'button', 'data-act': a.label, disabled: P.busy === x.key || F.away, onclick: () => press(a) }, h('span', { text: a.label }), a.note ? h('span', { class: 'place-note', text: a.note }) : null)),
      w.words ? act('quiet', QUESTION.inWords, () => { P.about = x.key; draw(); P.field.focus(); }) : null,
      act('quiet', QUESTION.show, leave(() => D.see({ key: x.key })))));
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
const ownName = () => FIELD.own.replace(/^to /, '');
const calledLane = (rows, lane) => rows.find((r) => r.lane === lane || r.keys?.includes(lane))?.name ?? nameOfLane(lane);
function drawField(rows) {
  const x = P.about ? D.waiting().find((y) => y.key === P.about) : null;
  if (P.about && !x) P.about = null;
  const to = receiver(rows);
  const all = receivers(rows);
  const about = x ? null : D.about();
  P.field.placeholder = x ? FIELD.answer : about ? FIELD.askOf(about.name) : FIELD.ask;
  P.field.disabled = F.away;
  const many = !x && all.some((r) => r.key !== to.key);
  fill(P.to_el, [many ? h('button', { class: 'place-who-gets', type: 'button', 'aria-expanded': String(P.chooses), onclick: () => { P.chooses = !P.chooses; draw(); } }, ...toKids(to))
    : h('span', { class: 'place-who-gets' }, ...toKids(x ? { name: x.who ?? CHAT.notConnected } : to))]);
  if (!many) P.chooses = false;
  const last = P.refused ? null : lastAsked(rows);
  const gets = P.chooses ? h('div', { class: 'place-gets' }, ...all.map((r) => h('button', { class: `place-get${r.key === to.key ? ' on' : ''}`, type: 'button', 'aria-pressed': String(r.key === to.key), 'data-to': r.key, onclick: () => { Object.assign(P, { to: r.key, chooses: false }); draw(); P.field.focus(); } },
    h('span', { class: 'place-what', text: r.own ? ownName() : r.name }), r.model ? h('span', { class: 'place-when', text: r.model }) : null))) : null;
  fill(P.asked, [gets, P.refused ? h('p', { class: 'place-fault', text: P.refused }) : null,
    last && !P.chooses ? h('p', { class: 'place-mine', text: last.text }) : null,
    last && !P.chooses ? h('p', { class: last.answer ? 'place-reply' : 'place-quiet', text: last.answer ?? (last.heard ? QUESTION.sent(last.to) : last.ended ? FIELD.ended : FIELD.waits(last.to)) }) : null,
    last?.answer && !P.chooses ? h('p', { class: 'place-who', text: [last.by, last.when ? agoOf(last.when) : null].filter(Boolean).join(', ') }) : null]);
}
// What he asked last and what came back: the one on its way until the reads have it, else the newest of today.
function lastAsked(rows) {
  const list = D.asked();
  if (P.sent && !list.some((a) => a.text === P.sent.text && Date.parse(a.time) >= P.sent.at - 5000)) return P.sent;
  const a = list[0];
  if (!a || Date.now() - Date.parse(a.time) >= ASKED_MS) return null;
  return { ...a, to: a.own ? ownName() : a.lane ? calledLane(rows, a.lane) : null, by: a.own ? ownName() : a.by ? calledLane(rows, a.by) : null };
}
async function typed(ev) {
  ev.stopPropagation();
  if (ev.key === 'Escape') { ev.preventDefault(); if (P.about || P.chooses) { Object.assign(P, { about: null, chooses: false }); draw(); } else closePlace(); return; }
  const text = P.field.value.trim();
  if (ev.key !== 'Enter' || ev.isComposing || !text) return;
  ev.preventDefault();
  const me = P;
  const x = me.about ? asks().find((t) => t.key === me.about) : null;
  const to = receiver();
  me.field.value = '';
  Object.assign(me, { refused: null, about: null });
  if (!x) me.sent = { text, at: Date.now(), time: new Date().toISOString(), to: to.own ? ownName() : to.name };
  draw();
  const line = x ? await answerAll(x, (w) => ({ send: w.write(text), done: text })) : await D.ask(text, to);
  if (!line) { if (x) { tell(me, x.x, text); draw(); } return; }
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
  if (!P) { if (a && isThere()) { take(); openPlace(); } return; }
  if (ev.target === P.field) return;
  if (ev.key === 'Escape' || a) { take(); closePlace(); return; }
  if (ev.key === '/') { take(); P.field?.focus(); return; }
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    take();
    const all = [...(P.column?.querySelectorAll('button:not(:disabled), input:not(:disabled)') ?? [])];
    const at = all.indexOf(document.activeElement);
    all[Math.min(all.length - 1, Math.max(0, at + (ev.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    return;
  }
  if (!['Tab', 'Enter', ' ', 'Shift'].includes(ev.key)) ev.stopImmediatePropagation();
  else if (P.el?.contains(ev.target)) ev.stopPropagation();
}
