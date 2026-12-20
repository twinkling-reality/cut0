//
//
import { h } from './view.js';
import { sheet } from './live.js';
import { frameBar, frameLine, viewsRow } from './frame.js';
import { groupsList, groupsReveal, groupsStep } from './groups.js';
import { fadeHead } from './fade.js';
import { setPicture } from './picture.js';
import { layoutOf, linesIn, tileLay, shapeOf, sizeIn, stillsKeeper, GAP, UNDER, LABEL_LINE, FADE } from './grid.js';
import { agoOf } from './chapters-agents.js';
import { shortName } from './version-words.js';
import { calledIn, forOf, recordOf, madeWords, detailOf, madeCounts, readCounts, helpersOf, doingOf } from './agents-words.js';
import { questionBlock, answersOf } from './question.js';

const ACROSS = 3;
const WORDS_W = 112;
const LINE_H = 24;
const FOLD = 8;
const LINES = 6;
const REST_MS = 4000;
const EVERY_MS = 20000;
const UPRIGHT = 0.68;

const GROUPS = [{ key: 'waiting', heading: 'Waiting for you' }, { key: 'working', heading: 'Working' }, { key: 'done', heading: 'Done today' }];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

let A = null;
let sheets = null;
export const agentsViewOpen = () => !!A;

export async function openAgentsView(deps = {}) {
  if (A || !deps.api || !deps.project) return;
  const me = A = { closed: () => {}, ...deps, read: null, failed: false, reading: false, again: 0, group: null, chat: null, key: null, at: 0, unfolded: new Set(), askedFor: new Set(), order: [], rows: [], more: false, why: false, line: null, busy: false, els: new Map() };
  me.k = stillsKeeper(me.api, () => draw());
  await (sheets ??= sheet('agents-view'));
  if (A !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  await readChats();
}

export function closeAgentsView() {
  if (!A) return;
  const was = A;
  clearTimeout(was.again);
  was.k.stop();
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  was.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  A = null;
  was.closed();
}

export function agentsViewChanged() {
  if (!A?.el) return;
  readSoon(A.waiting().every(named) ? REST_MS : 0);
  if (A.read && waitsHere().map((x) => x.key).join() !== A.drawn) draw();
}
const named = (x) => { const id = recordOf(x); return !id || A.askedFor.has(id); };
const waitsHere = () => A.waiting().filter((x) => A.failed || named(x));
function readSoon(ms) {
  const due = Math.max(Date.now() + ms, ms ? (A.readAt ?? 0) + REST_MS : 0);
  if (A.again && A.due <= due) return;
  clearTimeout(A.again);
  A.due = due;
  A.again = setTimeout(() => { if (A) { A.again = 0; readChats(); } }, Math.max(0, due - Date.now()));
}
async function readChats() {
  const me = A;
  if (me.reading) { me.twice = true; return; }
  me.reading = true;
  clearTimeout(me.again);
  me.again = 0;
  const ids = [...new Set(me.waiting().map(recordOf).filter(Boolean))].slice(0, 200);
  const read = await me.api.read(`/api/board/agent-work?${new URLSearchParams({ project: me.project, ...(ids.length ? { asks: ids.join(',') } : {}) })}`).catch(() => null);
  if (A !== me) return;
  me.reading = false;
  me.readAt = Date.now();
  me.failed = !read;
  if (read) Object.assign(me, { read, askedFor: new Set(ids) });
  draw();
  if (me.twice) { me.twice = false; readSoon(0); } else readSoon(EVERY_MS);
}

function build() {
  const el = h('section', { class: 'agents-view', 'aria-label': 'Agents' });
  const list = h('div', { class: 'agv-list scroll-fade' }, h('div', { class: 'agv-space' }));
  list.addEventListener('scroll', () => drawMade(), { passive: true });
  const P = { top: h('header'), groups: h('div', { class: 'agv-groups scroll-fade' }), list, large: h('div', { class: 'agv-large', onclick: () => see() }), words: h('div', { class: 'agv-words' }), commands: h('div'), measure: h('div', { class: 'agv-tile-text agv-measure', 'aria-hidden': 'true' }, h('span', {})) };
  el.append(P.top, P.groups, P.list, P.large, P.words, P.commands, P.measure);
  document.body.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  A.el = el;
  A.parts = P;
}


function groupsNow() {
  const known = new Map((A.read?.chats ?? []).map((c) => [c.id, c]));
  const waits = waitsHere();
  A.drawn = waits.map((x) => x.key).join();
  const asks = waits.map((x) => { const id = A.read?.asked?.[recordOf(x)] ?? `who ${x.who ?? ''}`; const name = known.get(id)?.name ?? x.who ?? null; return { x: { ...x, who: name, of: name && x.kind === 'rule' ? { ...x.of, by: name } : x.of }, chat: id, name: name ?? 'cut0' }; });
  const there = new Set(asks.map((a) => a.chat));
  const order = A.order = [...new Set([...A.order.filter((id) => there.has(id)), ...there])];
  const queue = order.flatMap((id) => asks.filter((a) => a.chat === id));
  const all = A.read?.chats ?? [];
  const fresh = [...all.filter((c) => c.made.length), ...all.filter((c) => !c.made.length)].map((c) => c.id).filter((id) => !A.rows.includes(id));
  A.rows.push(...fresh);
  const chats = A.rows.map((id) => known.get(id)).filter(Boolean);
  const row = (group, c) => ({ key: `${group} ${c.id}`, chat: c.id, text: c.name, node: c.helpers.today ? h('span', { class: 'agv-chat' }, h('span', { class: 'grp-text', text: c.name }), h('span', { class: 'agv-helpers', text: helpersOf(c) })) : null });
  const rows = {
    waiting: order.map((id) => { const of = queue.filter((a) => a.chat === id); return { key: `waiting ${id}`, chat: id, text: of[0].name, count: of.length }; }),
    working: chats.filter((c) => c.working).map((c) => row('working', c)),
    done: chats.filter((c) => !c.working && c.last >= A.read.since).map((c) => row('done', c)),
  };
  return { queue, known, groups: GROUPS.map((g) => ({ ...g, rows: rows[g.key], count: g.key === 'waiting' ? queue.length : rows[g.key].length })).filter((g) => g.rows.length) };
}

function versionsNow() {
  const out = new Map();
  for (const node of A.film()?.byId.values() ?? []) for (const v of node.versions) if (v.branch && !out.has(v.branch)) out.set(v.branch, { v, node });
  return out;
}

function thingsNow(now) {
  if (A.group === 'waiting') {
    const all = now.queue.map((a) => {
      const { x } = a;
      const w = A.words(x);
      const asks = [...(w.pictures ?? []), ...A.pictures(x)];
      return { key: x.key, kind: 'ask', x, w, chat: a.chat, place: x.place, label: x.kind === 'rule' ? `${x.place}: ${w.question}` : w.question, say: `${x.place}: ${w.question}`, asks, time: x.time, to: { key: x.key } };
    });
    return [...all.filter((t) => t.asks.length), ...all.filter((t) => !t.asks.length)];
  }
  const c = now.known.get(A.chat);
  if (!c) return [];
  const versions = versionsNow();
  const all = c.made.map((m) => {
    const has = m.kind === 'version' ? versions.get(m.id) : null;
    const name = has ? calledIn(shortName(has.v, has.node.name), has.node.name) : m.text;
    const said = madeWords(m, name);
    const detail = detailOf(m);
    const asks = has ? stillsOf(has.v.preview) : [];
    return { key: `${m.kind} ${m.id}`, kind: m.kind, v: has?.v ?? null, place: m.place ?? has?.node.name ?? null, name, label: asks.length ? name : [said, detail].filter(Boolean).join(': '), say: said, detail, asks, time: m.time, to: { kind: m.kind, id: m.id, scene: m.scene } };
  });
  return [...all.filter((t) => t.asks.length), ...all.filter((t) => !t.asks.length)];
}
const stillsOf = (p) => [p?.ask, p?.still].filter((a) => a?.of);

function settle(now) {
  const g = now.groups.find((x) => x.key === A.group) ?? now.groups[0] ?? null;
  const moved = g && g.key !== A.group;
  A.group = g?.key ?? null;
  if (!g) { A.chat = A.key = null; return []; }
  if (moved || !g.rows.some((r) => r.chat === A.chat)) {
    const other = A.group !== 'waiting' && !moved ? now.groups.find((x) => x.key !== 'waiting' && x.rows.some((r) => r.chat === A.chat)) : null;
    if (other) A.group = other.key;
    else { A.chat = g.rows[0].chat; if (A.group !== 'waiting') A.key = null; }
  }
  const things = thingsNow(now);
  let i = things.findIndex((t) => t.key === A.key);
  if (A.group === 'waiting') {
    if (i < 0) i = A.key ? clamp(A.at, 0, things.length - 1) : Math.max(0, things.findIndex((t) => t.chat === A.chat));
    if (things[i]?.key !== A.key) { A.why = false; A.line = null; }
    A.key = things[i]?.key ?? null;
    A.chat = things[i]?.chat ?? A.chat;
  } else if (i < 0) A.key = null;
  A.at = i;
  return things;
}

// ---------- drawing ----------

function fill(el, ...kids) {
  const next = h('div', {}, ...kids);
  const same = next.childNodes.length === el.childNodes.length && [...next.childNodes].every((n, i) => n.isEqualNode(el.childNodes[i]));
  if (!same) el.replaceChildren(...next.childNodes);
}

function draw() {
  if (!A?.el) return;
  const lay = A.lay = layoutOf(innerWidth, innerHeight);
  const P = A.parts;
  const ready = !!A.read || A.failed;
  const now = A.now = ready ? groupsNow() : { queue: [], known: new Map(), groups: [] };
  const things = A.things = settle(now);
  A.thing = things[A.at] ?? null;
  frameLine(P.top, lay.fr, [h('span', { class: 'frame-title', text: A.title ?? '' })], viewsRow('agents'));
  const sections = now.groups.map((g) => ({ key: g.key, heading: g.heading, count: g.count, rows: g.rows, fold: FOLD, unfolded: A.unfolded.has(g.key) }));
  A.data = { sections, open: A.group, chosen: A.group ? `${A.group} ${A.chat}` : null };
  const none = ready && !now.groups.length ? (A.failed ? 'The agents could not be read.' : 'No agent has worked on this film today.') : null;
  fill(P.groups, none ? h('p', { class: 'agv-pale agv-none', text: none }) : groupsList(A.data, pressGroups, { label: 'Agents' }));
  Object.assign(P.groups.style, { left: `${lay.fr.left}px`, top: `${lay.top}px`, width: `${none ? lay.right.r - lay.fr.left : lay.groupsW}px`, maxHeight: `${lay.end - lay.top}px` });
  groupsReveal(P.groups);
  fadeHead(P.groups);
  drawMade();
  drawOne(lay);
  drawCommands(lay);
  A.k.askSoon();
}

const lineEl = (t) => h('button', { class: 'agv-line hover-band', type: 'button', 'data-thing': t.key, onmousedown: (ev) => ev.preventDefault(), onclick: () => choose(t.key) },
  h('span', { class: 'agv-line-text' }), h('span', { class: 'agv-line-time' }));
const tileEl = (t) => h('button', { class: 'agv-tile', type: 'button', 'data-thing': t.key, onmousedown: (ev) => ev.preventDefault(), onclick: () => choose(t.key) }, h('span', { class: 'agv-pic' }), h('span', { class: 'agv-tile-text' }));
const markEl = () => h('div', { class: 'agv-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k })));

function drawMade() {
  if (!A?.lay || !A.things) return;
  const lay = A.lay;
  const box = A.parts.list;
  const space = box.firstChild;
  Object.assign(box.style, { left: `${lay.list.x - 8}px`, top: `${lay.list.y - 8}px`, width: `${lay.list.w + 30}px`, height: `${lay.list.h + 8}px` });
  const base = tileLay(lay);
  const cols = clamp(Math.floor((lay.list.w + GAP) / (WORDS_W + GAP)), 2, ACROSS);
  const cw = Math.floor((lay.list.w - (cols - 1) * GAP) / cols);
  const two = A.group === 'waiting';
  const rowH = base.rowH - base.cw + cw + (two ? LABEL_LINE : 0);
  const tiles = A.things.filter((t) => t.asks.length);
  const lines = A.things.slice(tiles.length);
  const shown = A.more || lines.length <= LINES || A.at >= tiles.length + LINES ? lines : lines.slice(0, LINES);
  const below = 8 + Math.ceil(tiles.length / cols) * rowH + (tiles.length && lines.length ? 4 : 0);
  const spot = (i) => (i < tiles.length ? { x: 8 + (i % cols) * (cw + GAP), y: 8 + Math.floor(i / cols) * rowH, h: rowH } : { x: 0, y: below + (i - tiles.length) * LINE_H, h: LINE_H });
  const want = new Set();
  let size = null;
  const add = (key, make) => { let el = A.els.get(key); if (!el) A.els.set(key, el = make()); if (el.parentNode !== space) space.append(el); want.add(key); return el; };
  tiles.forEach((t, i) => {
    const at = spot(i);
    const seen = at.y + at.h > box.scrollTop && at.y < box.scrollTop + box.clientHeight;
    const el = add(`tile ${t.key}`, () => tileEl(t));
    const pic = A.k.pick(t.asks, `tile ${t.key}`, seen);
    const [pw, ph] = sizeIn(cw, pic?.img);
    Object.assign(el.style, { transform: `translate(${at.x}px, ${at.y}px)`, width: `${cw}px`, height: `${rowH - GAP}px` });
    setPicture(el.firstChild, pw, ph, pic?.img ?? null, pic ? 'waiting' : 'none');
    Object.assign(el.firstChild.style, { left: `${(cw - pw) / 2}px`, top: `${cw - ph}px` });
    el.lastChild.style.top = `${cw + UNDER}px`;
    const of = `${t.label}|${cw}`;
    if (el.dataset.of !== of) { el.lastChild.replaceChildren(...(two ? linesIn(t.label, cw, A.parts.measure.firstChild) : [t.label]).map((text) => h('span', { text }))); el.dataset.of = of; }
    el.setAttribute('aria-label', t.say);
    el.classList.toggle('chosen', i === A.at);
    if (i === A.at) size = { x: at.x + (cw - pw) / 2, y: at.y + cw - ph, w: pw, h: ph };
  });
  shown.forEach((t, n) => {
    const i = tiles.length + n;
    const el = add(`line ${t.key}`, () => lineEl(t));
    Object.assign(el.style, { transform: `translate(0, ${spot(i).y}px)`, width: `${lay.list.w + 16}px` });
    el.children[0].textContent = t.label;
    el.children[1].textContent = t.time ? agoOf(t.time) : '';
    el.classList.toggle('chosen-band', i === A.at);
  });
  let y = below + shown.length * LINE_H;
  if (shown.length < lines.length) {
    const el = add('more', () => h('button', { class: 'agv-line agv-rest hover-band', type: 'button', onmousedown: (ev) => ev.preventDefault(), onclick: () => { A.more = true; draw(); } }, h('span', { class: 'agv-line-text' })));
    el.firstChild.textContent = `and ${lines.length - shown.length} more`;
    Object.assign(el.style, { transform: `translate(0, ${y}px)`, width: `${lay.list.w + 16}px` });
    y += LINE_H;
  }
  const c = A.group === 'waiting' ? null : A.now.known.get(A.chat);
  const only = c ? readCounts(c) : '';
  if (only) {
    const el = add('only', () => h('p', { class: 'agv-line agv-pale' }));
    el.textContent = only;
    Object.assign(el.style, { transform: `translate(0, ${y}px)`, width: `${lay.list.w + 16}px` });
    y += LINE_H;
  }
  if (size) {
    const mark = add('mark', markEl);
    Object.assign(mark.style, { transform: `translate(${size.x - 4}px, ${size.y - 4}px)`, width: `${size.w + 8}px`, height: `${size.h + 8}px` });
  }
  for (const [key, el] of A.els) if (!want.has(key)) { el.remove(); A.els.delete(key); }
  space.style.height = `${y + FADE}px`;
  A.spot = A.at >= 0 ? spot(A.at) : null;
  fadeHead(box);
}
function reveal() {
  const box = A?.parts.list;
  if (!A?.spot) { if (box) box.scrollTop = 0; return; }
  const top = A.spot.y <= 8 ? 0 : A.spot.y - FADE;
  const foot = A.spot.y + A.spot.h + FADE;
  if (top < box.scrollTop) box.scrollTop = top;
  else if (foot > box.scrollTop + box.clientHeight) box.scrollTop = foot - box.clientHeight;
}

const facts = (rows) => { const all = rows.filter((r) => r && r[1]); return all.length ? [h('dl', { class: 'agv-rows' }, ...all.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]))] : []; };
function chatWords(c) {
  const t = doingOf(c);
  const helpers = c.helpers.today ? (c.helpers.working ? `${c.helpers.working} now, ${c.helpers.today} today` : `${c.helpers.today} today`) : null;
  return [h('p', { class: 'agv-name', text: c.name }), ...(t ? [h('p', { class: 'agv-sentence', text: t })] : []),
    ...facts([c.working ? ['Working', forOf(c.since ?? c.last)] : ['Stopped', c.last ? agoOf(c.last) : null], ['Helpers', helpers], ['Made', madeCounts(c)]])];
}
const severalOf = (t) => t.w?.pictures?.length > 1;
function thingWords(t) {
  if (t.kind === 'ask') return [h('p', { class: 'agv-sub', text: t.place ?? '' }), h('div', { class: 'agv-asked' }, questionBlock(t.w, { press, open: A.why, busy: A.busy, still: severalOf(t) ? (ask, place) => A.k.pick([ask], place)?.img : null })), ...(A.line ? [h('p', { class: 'agv-fault', role: 'alert', text: A.line })] : [])];
  const when = ['Made', t.time ? agoOf(t.time) : null];
  if (t.kind === 'version') return [h('p', { class: 'agv-name', text: t.name ?? t.say }), ...(t.v?.reason ? [h('p', { class: 'agv-sentence', text: t.v.reason })] : []), ...facts([['Part', t.place], when])];
  return [h('p', { class: 'agv-name', text: t.say }), ...(t.detail ? [h('p', { class: 'agv-sentence', text: t.detail })] : []), ...facts([['Part', t.kind === 'question' || t.kind === 'change' ? null : t.place], [t.kind === 'question' ? 'Asked' : when[0], when[1]]])];
}

function drawOne(lay) {
  const P = A.parts;
  const t = A.thing;
  const c = A.now.known.get(A.chat);
  const rw = lay.right.r - lay.right.x;
  fill(P.words, ...(t ? thingWords(t) : c && A.group !== 'waiting' ? chatWords(c) : []));
  const pic = t?.asks.length && !severalOf(t) ? A.k.pick(t.asks, 'large') : null;
  P.large.style.display = pic ? '' : 'none';
  Object.assign(P.words.style, { width: `${rw}px`, maxHeight: '' });
  if (!pic) { Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, maxHeight: `${lay.bottom - lay.top}px` }); return; }
  const a = pic.img ? shapeOf(pic.img) : 16 / 9;
  const wide = a >= 1;
  const ph = wide ? Math.max(80, Math.min(0.5 * innerHeight, lay.bottom - lay.top - P.words.scrollHeight - 24, rw / a)) : Math.max(120, Math.min(UPRIGHT * innerHeight, lay.bottom - lay.top, (0.5 * rw - 32) / a));
  const at = wide ? { x: lay.right.x, y: lay.top + ph + 24 } : { x: lay.right.x + ph * a + 32, y: lay.top };
  Object.assign(P.words.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${lay.right.r - at.x}px`, maxHeight: `${Math.max(0, lay.bottom - at.y)}px` });
  Object.assign(P.large.style, { left: `${lay.right.x}px`, top: `${lay.top}px` });
  setPicture(P.large, ph * a, ph, pic.img);
}

// ---------- commands and keys ----------

function drawCommands(lay) {
  const t = A.thing;
  const w = t?.w ?? null;
  const long = [...A.parts.words.querySelectorAll('.reading-context')].some((e) => e.classList.contains('open') || e.scrollHeight > e.clientHeight + 1);
  const cmds = [
    A.group && { id: 'groups', keys: ['↑', '↓'], label: 'Groups' },
    A.things.length && (A.things.length > 1 || A.at < 0) && { id: 'step', keys: ['←', '→'], label: A.group === 'waiting' ? 'Questions' : 'What it made' },
    t && { id: 'see', keys: ['Return'], label: 'See it' },
    w?.words ? { id: 'words', keys: ['/'], label: w.words === 'comment' ? 'Comment' : w.answers.length ? 'In your words' : 'Answer' } : w?.other.reasons ? { id: 'reasons', keys: ['R'], label: 'Reasons' } : long ? { id: 'why', keys: ['W'], label: A.why ? 'Close' : 'Why' } : null,
  ].filter(Boolean);
  A.cmds = new Set([...cmds.map((c) => c.id), ...(long ? ['why'] : [])]);
  frameBar(A.parts.commands, lay.fr, cmds, command);
}

function pressGroups(next) {
  if (next.unfold != null) { A.unfolded.add(next.unfold); return draw(); }
  if (next.open == null && !next.row) return;
  goRow(next.row ?? null, next.open);
}
function goRow(key, group) {
  const g = A.now.groups.find((x) => x.key === group);
  const r = key ? g?.rows.find((x) => x.key === key) : g?.rows[0];
  if (!r) return;
  Object.assign(A, { group: g.key, chat: r.chat, key: null, at: -1, more: false, why: false, line: null });
  draw();
  reveal();
}
function choose(key) {
  if (!A || A.key === key) return;
  Object.assign(A, { key, why: false, line: null });
  draw();
  reveal();
}
function step(d) {
  const to = A.at + d;
  if (to < 0 && A.group !== 'waiting') { if (A.key) { A.key = null; draw(); reveal(); } return; }
  const t = A.things[clamp(to, 0, A.things.length - 1)];
  if (t) choose(t.key);
}
function stepRow(d) {
  const next = groupsStep(A.data, d);
  if (next?.row) goRow(next.row, next.open);
}
function see() { if (A?.thing) A.see(A.thing.to); }
async function press(id) {
  const t = A?.thing;
  if (t?.kind !== 'ask' || A.busy) return;
  const a = answersOf(t.w).find((x) => x.id === id) ?? t.w.other[id];
  if (!a?.send) return;
  const me = A;
  me.busy = true;
  me.line = null;
  const line = await me.answer(t.x, t.w.question, a);
  if (A !== me) return;
  me.busy = false;
  if (line) Object.assign(me, { group: 'waiting', chat: t.chat, key: t.key, line });
  draw();
  reveal();
}
function command(id) {
  if (id === 'groups') return stepRow(1);
  if (id === 'step') return step(1);
  if (id === 'see') return see();
  if (id === 'words') return A.write(A.thing.x);
  if (id === 'reasons') return press('reasons');
  if (id === 'why') { A.why = !A.why; draw(); }
}
function answerOn(k) {
  const a = A.thing?.w && answersOf(A.thing.w).find((x) => x.key.toLowerCase() === k);
  return a ? () => press(a.id) : null;
}
function onKey(ev) {
  if (!A) return;
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  const run = { Escape: closeAgentsView, ArrowUp: () => stepRow(-1), ArrowDown: () => stepRow(1), ArrowLeft: () => step(-1), ArrowRight: () => step(1) }[k]
    ?? (k === 'Enter' && A.cmds?.has('see') ? see : k === '/' && A.cmds?.has('words') ? () => command('words') : k === 'w' && A.cmds?.has('why') ? () => command('why')
      : k === 'r' && A.cmds?.has('reasons') ? () => press('reasons') : answerOn(k));
  if (!run) return;
  ev.preventDefault();
  run();
}
