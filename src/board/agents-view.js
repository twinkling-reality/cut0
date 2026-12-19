//
//
import { h, modelName } from './view.js';
import { frameOf, frameBar, frameLine, viewsRow } from './frame.js';
import { createAgents, doingNow } from './chapters-agents.js';
import { fadeHead } from './fade.js';

const ROW = 24;
const UNDER_LEAD = 12;
const TEAM_GAP = 24;
const TOGETHER = 8;
const WAITING = 8;
const TEXT_LINE = 18;
const FORK = { x: 6, under: 13, elbow: 6, end: 20, indent: 28 };
const NAME_SHARE = 0.5;
const NEWEST = 6;
const STRETCH = { minutes: 5, lines: 8 };
const FOOT = 32;
const BAND = 8;
const MIN = 60000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WAITS = { plan: 'Waiting for you to agree to the plan', pick: 'Waiting for you to pick a version' };
const waits = (a) => WAITS[a.run?.needs] ?? null;

let V = null;
export const agentsViewOpen = () => !!V;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const two = (n) => String(n).padStart(2, '0');
const midnight = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const clock = (t) => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
const day = (t) => { const d = new Date(t); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const when = (t, now) => (midnight(t) === midnight(now) ? clock(t) : `${day(t)}, ${clock(t)}`);
const lasted = (ms) => (ms < MIN ? 'now' : ms < 60 * MIN ? `${Math.floor(ms / MIN)}m` : ms < 1440 * MIN ? `${Math.floor(ms / (60 * MIN))}h` : `${Math.floor(ms / (1440 * MIN))}d`);
const wide = (e) => Math.ceil(e.getBoundingClientRect().width);
const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) e.setAttribute(k, v); return e; };

const CLIENTS = { 'claude-code': 'Claude Code' };
function servedBy(a) {
  const r = a.run;
  const cut = r?.served ? r.served.indexOf(', ') : -1;
  const to = r?.served ? (cut < 0 ? r.served : r.served.slice(0, cut)) : r?.route === 'fireworks' ? 'Fireworks' : r?.anthropic ? 'Anthropic' : null;
  const id = (cut < 0 ? null : r.served.slice(cut + 2).replace(/^model /, '')) ?? a.model ?? r?.model ?? null;
  return { model: id === 'auto' && to === 'Fireworks' ? 'Nexus Auto' : modelName(id), route: to ?? (a.client ? CLIENTS[a.client] ?? a.client : null) };
}

export async function openAgentsView({ api, title, agents = null, waiting = () => [], go = () => {}, closed = () => {} }) {
  if (V || !api) return;
  V = { title, closed, agents, waiting, go, unfolded: false, own: !agents, stream: null, chosen: null, inside: null, steps: false, shown: null, more: false, scrolls: false, listed: null, hover: null, reveal: false, timer: 0, soon: 0, widths: new Map() };
  const me = V;
  if (me.own) {
    me.agents = createAgents(api, agentsViewChanged);
    me.agents.start();
    me.stream = api.stream((msg) => { if (V === me) me.agents.message(msg); });
  }
  await styled();
  if (V !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  me.timer = setInterval(draw, 15000);
  document.fonts?.ready?.then(() => { if (V === me) { me.widths.clear(); draw(); } });
  draw();
}

export function closeAgentsView() {
  if (!V) return;
  const was = V;
  clearInterval(was.timer);
  cancelAnimationFrame(was.soon);
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  if (was.own) { was.agents.stop(); was.stream?.(); }
  was.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  V = null;
  was.closed();
}

export function agentsViewChanged() {
  if (!V?.el || V.soon) return;
  const me = V;
  me.soon = requestAnimationFrame(() => { me.soon = 0; if (V === me) draw(); });
}

function styled() {
  if (document.querySelector('link[data-agents-view]')) return Promise.resolve();
  const link = h('link', { rel: 'stylesheet', href: '/agents-view.css', 'data-agents-view': '' });
  const done = new Promise((r) => { link.onload = r; link.onerror = r; });
  document.head.append(link);
  return done;
}

function build() {
  const el = h('section', { class: 'agents-view', 'aria-label': 'Agents' });
  const list = h('div', { class: 'agv-list' }, h('div', { class: 'agv-space' }));
  const chosen = h('div', { class: 'agv-chosen' });
  const measure = h('span', { class: 'agv-measure', 'aria-hidden': 'true' });
  el.append(h('header', { class: 'agv-top' }), list, chosen, h('p', { class: 'agv-empty' }), h('div', { class: 'agv-commands' }), measure);
  const under = (ev, sel) => (ev.target instanceof Element ? ev.target.closest(sel) : null);
  list.addEventListener('click', (ev) => { const id = under(ev, '[data-row]')?.dataset.row; if (!id) return; if (id === V.chosen && /^#wait:/.test(id)) open(); else if (id === MORE) unfold(); else choose(id); });
  list.addEventListener('pointerover', (ev) => hover(under(ev, '[data-row]')?.dataset.row ?? null));
  list.addEventListener('pointerleave', () => hover(null));
  chosen.addEventListener('click', (ev) => {
    const lane = under(ev, '.agv-done')?.dataset.lane;
    if (lane) stepIn(lane); else if (under(ev, '.agv-earlier.more')) stepIn();
  });
  document.body.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  V.el = el;
  V.parts = { top: el.querySelector('.agv-top'), list, space: list.firstChild, chosen, empty: el.querySelector('.agv-empty'), commands: el.querySelector('.agv-commands'), measure };
}


const MORE = '#more';
function listOf(data, waiting = []) {
  const began = (a) => Date.parse(a.first) || 0;
  const by = new Map();
  for (const a of data.agents) { const k = a.team ?? ''; if (!by.has(k)) by.set(k, []); by.get(k).push(a); }
  const groups = [...by].map(([id, all]) => {
    const team = data.teams.find((t) => t.id === id) ?? null;
    const lead = team?.title ? team.lead : null;
    return {
      id, lead, title: team?.title ?? null,
      rows: all.filter((a) => a.working || waits(a)).sort((p, q) => !waits(p) - !waits(q) || began(p) - began(q) || p.lane.localeCompare(q.lane)),
      done: all.filter((a) => !a.working && !waits(a)).sort((p, q) => String(q.last).localeCompare(String(p.last))),
      began: Math.min(...all.map(began), lead ? began(lead) : Infinity),
    };
  }).sort((p, q) => !p.id - !q.id || p.began - q.began || p.id.localeCompare(q.id));
  const rows = [];
  const asked = { id: '#wait', title: null, lead: null, rows: [], done: [] };
  const shown = V.unfolded || waiting.length <= WAITING + 1 ? waiting : waiting.slice(0, WAITING);
  if (waiting.length) rows.push({ id: null, kind: 'team', group: asked, agent: null, words: 'Waiting for you' });
  for (const x of shown) rows.push({ id: `#wait:${x.key}`, kind: 'wait', group: asked, agent: null, wait: x });
  if (shown.length < waiting.length) rows.push({ id: MORE, kind: 'done', group: asked, agent: null, words: 'and more' });
  for (const g of groups) {
    const forked = !!g.title;
    if (g.title) rows.push({ id: g.lead?.lane ?? null, kind: g.lead ? 'lead' : 'team', group: g, agent: g.lead ?? null });
    g.rows.forEach((a, nth) => rows.push({ id: a.lane, kind: 'agent', group: g, agent: a, forked, nth }));
    if (g.done.length) rows.push({ id: `#done:${g.id}`, kind: 'done', group: g, forked });
  }
  return { groups, rows };
}

function settle(list, data) {
  const row = (id) => list.rows.find((r) => r.id && r.id === id) ?? null;
  const cur = row(V.chosen);
  if (cur && (!V.inside || (cur.kind === 'done' && cur.group.done.some((a) => a.lane === V.inside)))) return;
  const lane = V.inside ?? V.chosen;
  const g = list.groups.find((x) => x.done.some((a) => a.lane === lane));
  V.inside = g ? lane : null;
  V.chosen = g ? `#done:${g.id}` : row(lane)?.id ?? cur?.id ?? list.rows.find((r) => r.wait)?.id ?? data.agents.find((a) => row(a.lane))?.lane ?? list.rows.find((r) => r.id)?.id ?? null;
}

// ---------- drawing ----------

function layoutOf(W, H) {
  const fr = frameOf(W, H);
  const mid = Math.round(W / 2);
  return { fr, top: fr.top, end: fr.barTop - 24, list: { x: fr.left, r: mid - 20 }, right: { x: mid + 20, r: fr.right } };
}

function draw() {
  if (!V?.el) return;
  const now = Date.now();
  const lay = layoutOf(innerWidth, innerHeight);
  const P = V.parts;
  const data = V.agents.runs(now);
  const waiting = V.waiting();
  const list = listOf(data, waiting);
  settle(list, data);
  V.order = list.rows.filter((r) => r.id).map((r) => r.id);
  const row = list.rows.find((r) => r.id && r.id === V.chosen) ?? null;
  V.done = row?.kind === 'done' ? row.group.done.map((a) => a.lane) : [];
  V.wait = row?.wait ?? null;
  const agent = row?.kind === 'done' ? row.group.done.find((a) => a.lane === V.inside) ?? null : row?.agent ?? null;
  if ((agent?.lane ?? null) !== V.shown) { V.shown = agent?.lane ?? null; V.steps = false; }
  V.more = false;
  V.scrolls = false;
  const today = data.agents.length;
  frameLine(P.top, lay.fr, [h('span', { class: 'frame-title', text: V.title ?? '' })], viewsRow('agents'));
  const none = data.loaded && !today && !waiting.length;
  P.empty.textContent = !none ? '' : data.failed ? 'The agents could not be read.' : 'No agent has worked on this film today.';
  Object.assign(P.empty.style, { left: `${lay.list.x}px`, top: `${lay.top}px`, display: none ? '' : 'none' });
  P.list.style.display = row ? '' : 'none';
  P.chosen.style.display = row ? '' : 'none';
  if (row) {
    const room = lay.end - lay.top;
    Object.assign(P.chosen.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${lay.right.r - lay.right.x}px`, height: `${room}px` });
    P.chosen.dataset.lane = agent?.lane ?? '';
    drawList(lay, list, now);
    if (row.wait) drawWait(row.wait, now); else if (row.id === MORE) P.chosen.replaceChildren(); else if (!agent) drawDone(room, row.group, now); else if (V.steps) drawSteps(room, agent, now); else drawAgent(room, agent, now);
  }
  const many = V.inside ? V.done.length > 1 : V.order.length > 1;
  const inTo = V.steps ? null : !V.inside && V.done.length ? 'Finished' : V.more ? 'Steps' : null;
  frameBar(P.commands, lay.fr, [
    ...(V.steps ? (V.scrolls ? [{ id: 'agent', keys: ['↑', '↓'], label: 'Steps' }] : []) : many ? [{ id: 'agent', keys: ['↑', '↓'], label: V.wait ? 'Waiting' : 'Agent' }] : []),
    ...(V.chosen === MORE ? [{ id: 'more', keys: ['Return'], label: 'Show them' }] : []),
    ...(inTo ? [{ id: 'in', keys: ['→'], label: inTo }] : []),
    ...(V.steps || V.inside ? [{ id: 'out', keys: ['←'], label: 'Back' }] : []),
    ...(V.wait ? [{ id: 'next', keys: ['Return'], label: V.wait.label }] : []),
  ], command);
  if (agent) V.agents.steps(agent.lane);
  V.agents.latest();
}

function nameWidth(text) {
  if (!V.widths.has(text)) { const m = V.parts.measure; m.textContent = text; V.widths.set(text, Math.ceil(m.getBoundingClientRect().width)); }
  return V.widths.get(text);
}

function drawList(lay, list, now) {
  const P = V.parts;
  const box = { w: lay.list.r - lay.list.x, h: lay.end - lay.top };
  const rows = list.rows;
  let y = TEXT_LINE / 2;
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    if (prev) y += ROW + (r.group !== prev.group ? TEAM_GAP : prev.kind === 'lead' || prev.kind === 'team' ? UNDER_LEAD : 0);
    r.y = y;
  });
  const height = y + TEXT_LINE / 2;
  const long = height > box.h;
  P.list.classList.toggle('agv-long', long);
  P.list.classList.toggle('scroll-fade', long);
  Object.assign(P.list.style, { left: `${lay.list.x - BAND}px`, top: `${lay.top}px`, width: `${box.w + 2 * BAND}px`, height: `${box.h}px` });
  P.space.style.height = `${height + (long ? FOOT : 0)}px`;
  const marked = (r) => (!r.id ? '' : `${r.id === V.chosen ? ' chosen' : ''}${r.id === V.hover ? ' hover' : ''}`);

  const svg = s('svg', { class: 'agv-fork', width: box.w, height, viewBox: `0 0 ${box.w} ${height}`, style: `left: ${BAND}px` });
  const turn = (r) => `A${FORK.elbow} ${FORK.elbow} 0 0 0 ${FORK.x + FORK.elbow} ${r.y}H${FORK.end}`;
  const reaches = [];
  for (const g of list.groups) {
    const kids = rows.filter((r) => r.group === g && r.forked);
    if (!kids.length) continue;
    const head = rows.find((r) => r.group === g);
    const top = head.y + FORK.under;
    if (head.id) reaches.push(s('path', { class: `agv-reach${marked(head)}`, 'data-row': head.id, d: `M${FORK.x} ${top}V${kids.at(-1).y - FORK.elbow}` }));
    svg.append(s('path', { d: `M${FORK.x} ${top}V${kids.at(-1).y - FORK.elbow}${turn(kids.at(-1))}` }));
    for (const r of kids.slice(0, -1)) svg.append(s('path', { d: `M${FORK.x} ${r.y - FORK.elbow}${turn(r)}` }));
    for (const r of kids) reaches.push(s('path', { class: `agv-reach${marked(r)}`, 'data-row': r.id, d: `M${FORK.x} ${top}V${r.y - FORK.elbow}${turn(r)}` }));
  }
  svg.append(...reaches);

  const indent = (r) => (r.forked ? FORK.indent : 0);
  const named = rows.filter((r) => r.agent || r.wait);
  const nameEnd = Math.min(Math.round(NAME_SHARE * box.w), Math.max(0, ...named.map((r) => indent(r) + nameWidth(r.wait ? r.wait.place : r.agent.title))));
  const cell = (cls, text) => h('span', { class: cls, text });
  const els = rows.map((r) => {
    const a = r.agent;
    const kids = [];
    if (r.wait) kids.push(h('span', { class: 'agv-row-title', text: r.wait.place, style: { width: `${nameEnd}px` } }), cell('agv-row-doing', r.wait.question), cell('agv-row-time', lasted(now - Date.parse(r.wait.time))));
    else if (!a) kids.push(cell('agv-row-title', r.words ? r.words : r.kind === 'done' ? `${r.group.done.length} finished today` : r.group.title));
    else {
      const first = Date.parse(a.first);
      const time = r.kind === 'agent' && waits(a) ? 'waiting for you' : !Number.isFinite(first) ? null : r.kind === 'agent' || a.working || r.group.rows.length ? lasted(now - first) : null;
      kids.push(h('span', { class: 'agv-row-title', text: a.title, style: { width: `${nameEnd - indent(r)}px` } }), cell('agv-row-doing', (r.kind === 'agent' || a.working ? doingNow(a) : null) ?? ''));
      if (time) kids.push(cell('agv-row-time', time));
    }
    const band = !r.id ? '' : ` hover-band${r.id === V.chosen ? ' chosen-band' : ''}`;
    return h('div', { class: `agv-row ${r.kind}${marked(r)}${band}`, 'data-row': r.id, style: { top: `${r.y - ROW / 2}px`, height: `${ROW}px`, paddingLeft: `${BAND + indent(r)}px` } }, ...kids);
  });
  P.space.replaceChildren(...els, svg);

  const mine = V.reveal && long ? rows.find((r) => r.id === V.chosen) : null;
  if (mine) P.list.scrollTop = clamp(P.list.scrollTop, mine.y + ROW / 2 + FOOT - box.h, Math.max(0, mine.y - ROW / 2 - FOOT));
  fadeHead(P.list);
}

function drawWait(x, now) {
  V.parts.chosen.replaceChildren(h('p', { class: 'agv-name', text: x.place }), h('p', { class: 'agv-doing', text: x.question }),
    h('dl', { class: 'agv-facts' }, ...[['From', x.who], ['Since', when(Date.parse(x.time), now)]].filter(([, v]) => v).map(([k, v]) => h('div', {}, h('dt', { text: k }), h('dd', { text: v })))));
}
function stepsFor(a) {
  const got = V.agents.stepsOf(a.lane);
  const steps = got ? [...got.items.map((x) => ({ line: x.line, t: Date.parse(x.time ?? '') })), ...(a.running?.line ? [{ line: a.running.line, t: NaN, going: true }] : [])] : [];
  const kept = steps.filter((x) => !x.going).length;
  return { got, steps, kept, total: Math.max(a.calls ?? 0, kept) };
}
const stepAt = (x, now) => (x.going ? 'Now' : Number.isFinite(x.t) ? when(x.t, now) : '');

function drawAgent(room, a, now) {
  const P = V.parts;
  const t = (v) => (v && Number.isFinite(Date.parse(v)) ? when(Date.parse(v), now) : null);
  const by = servedBy(a);
  const facts = [['Part', a.part, 'part'], ['Model', by.model, 'model'], ['Route', by.route, 'route'], ['Started', t(a.first), 'started'], ['Last step', a.running ? 'Now' : t(a.last), 'last'],
    ['Steps', a.calls === null ? null : a.calls.toLocaleString('en-US'), 'steps']].filter(([, v]) => v);
  const doing = waits(a) ?? (a.working ? doingNow(a) : null);
  const kids = [
    h('p', { class: 'agv-name', text: a.title }),
    ...(doing ? [h('p', { class: 'agv-doing', text: doing })] : []),
    h('dl', { class: 'agv-facts' }, ...facts.map(([k, v, id]) => h('div', { 'data-fact': id }, h('dt', { text: k }), h('dd', { text: v })))),
  ];
  const { got, steps, total } = stepsFor(a);
  const newest = steps.slice(-NEWEST);
  const calls = (xs) => xs.filter((x) => !x.going).length;
  let list = null;
  let earlier = null;
  if (got?.failed && !steps.length) kids.push(h('p', { class: 'agv-none', text: 'Its steps could not be read.' }));
  else if (got && !steps.length) kids.push(h('p', { class: 'agv-none', text: 'No steps recorded.' }));
  else if (steps.length) {
    earlier = h('li', { class: 'agv-earlier', text: 'earlier' });
    list = h('ol', { class: 'agv-steps' }, earlier, ...newest.map((x, i) => h('li', { class: `agv-step${i === newest.length - 1 ? ' newest' : ''}` }, h('span', { class: 'agv-step-line', text: x.line }), h('span', { class: 'agv-step-time', text: stepAt(x, now) }))));
    kids.push(list);
  }
  P.chosen.replaceChildren(...kids);
  if (!list) return;
  const items = [...list.querySelectorAll('.agv-step')];
  const tops = items.map((e) => e.offsetTop);
  const end = list.offsetTop + list.offsetHeight;
  const allFit = total <= calls(newest) && end - (tops[0] - earlier.offsetTop) <= room;
  let from = 0;
  if (!allFit) while (from < items.length - 1 && end - (tops[from] - tops[0]) > room) from++;
  for (const e of items.slice(0, from)) e.remove();
  const shown = newest.slice(from);
  const before = total - calls(shown);
  V.more = steps.length > shown.length;
  if (before > 0) { earlier.textContent = `${before.toLocaleString('en-US')} earlier`; earlier.classList.toggle('more', V.more); } else earlier.remove();
}

function drawSteps(room, a, now) {
  const P = V.parts;
  const was = P.chosen.querySelector('.agv-steps.agv-long');
  const at = was ? { top: was.scrollTop, end: was.scrollTop + was.clientHeight >= was.scrollHeight - 1 } : null;
  const { steps, kept, total } = stepsFor(a);
  const els = steps.map((x, i) => h('li', { class: `agv-step${i === steps.length - 1 ? ' newest' : ''}` }, h('span', { class: 'agv-step-line', text: x.line })));
  const list = h('ol', { class: 'agv-steps agv-long scroll-fade' }, ...(total > kept ? [h('li', { class: 'agv-earlier', text: `${(total - kept).toLocaleString('en-US')} earlier` })] : []), ...els);
  P.chosen.replaceChildren(h('p', { class: 'agv-name', text: a.title }), list);
  list.style.height = `${room - list.offsetTop}px`;
  const stretches = () => {
    for (const e of list.querySelectorAll('.agv-when')) e.remove();
    let head = null;
    let lines = 0;
    steps.forEach((x, i) => {
      const tall = Math.max(1, Math.round(els[i].offsetHeight / TEXT_LINE));
      if (head === null || x.going || lines + tall > STRETCH.lines || (Number.isFinite(x.t) && Number.isFinite(head) && x.t - head >= STRETCH.minutes * MIN)) {
        head = x.going ? NaN : x.t;
        lines = 0;
        const label = stepAt(x, now);
        if (label) els[i].before(h('li', { class: 'agv-when', text: label }));
      }
      lines += tall;
    });
  };
  const scrolls = () => list.scrollHeight > list.clientHeight + 1;
  const before = scrolls();
  stretches();
  if (scrolls() !== before) stretches();
  const over = list.scrollHeight - list.clientHeight;
  const first = over > 0 ? [...list.children].find((e) => e.offsetTop >= over) : null;
  if (first) list.style.paddingBottom = `${FOOT + first.offsetTop - over}px`;
  list.scrollTop = !at || at.end ? list.scrollHeight : at.top;
  fadeHead(list);
  V.scrolls = over > 1;
}

function drawDone(room, g, now) {
  const P = V.parts;
  const at = (cls, text) => h('span', { class: cls, text });
  const was = P.chosen.querySelector('.agv-done-list');
  const top = was && V.listed === g.id ? was.scrollTop : 0;
  V.listed = g.id;
  const kids = [];
  let hour = null;
  let together = 0;
  for (const a of g.done) {
    const t = Date.parse(a.last);
    const of = Number.isFinite(t) ? new Date(t).setMinutes(0, 0, 0) : NaN;
    if (!Object.is(of, hour)) {
      hour = of;
      together = 0;
      if (Number.isFinite(of)) kids.push(h('li', { class: 'agv-when', text: when(of, now) }));
    }
    kids.push(h('li', { class: `agv-done${together && together % TOGETHER === 0 ? ' apart' : ''}`, 'data-lane': a.lane }, at('agv-done-title', a.title),
      at('agv-done-at', Number.isFinite(t) ? `:${two(new Date(t).getMinutes())}` : ''), at('agv-done-steps', a.calls === null ? '' : a.calls.toLocaleString('en-US'))));
    together++;
  }
  const head = h('div', { class: 'agv-done-head' }, h('p', { class: 'agv-name', text: `${g.done.length} finished today` }), at('agv-done-at', 'Finished'), at('agv-done-steps', 'Steps'));
  const list = h('ol', { class: 'agv-done-list agv-long scroll-fade' }, ...kids);
  P.chosen.replaceChildren(head, list);
  for (const sel of ['.agv-done-at', '.agv-done-steps']) {
    const cells = [...P.chosen.querySelectorAll(sel)];
    const w = Math.max(0, ...cells.map(wide));
    for (const e of cells) e.style.width = `${w}px`;
  }
  list.style.height = `${room - list.offsetTop}px`;
  list.scrollTop = top;
  fadeHead(list);
  head.style.paddingRight = `${list.offsetWidth - list.clientWidth}px`;
}

// ---------- choosing ----------

function choose(id) {
  if (!V || !V.order?.includes(id) || (id === V.chosen && !V.inside && !V.steps)) return;
  V.chosen = id;
  V.inside = null;
  V.steps = false;
  draw();
}
function move(d) {
  if (V.steps) return stretch(d);
  const all = V.inside ? V.done : V.order ?? [];
  const to = all[clamp(all.indexOf(V.inside ?? V.chosen) + d, 0, all.length - 1)];
  if (!to) return;
  if (V.inside) return stepIn(to);
  V.reveal = true;
  choose(to);
  V.reveal = false;
}
function stretch(d) {
  const list = V.parts.chosen.querySelector('.agv-steps.agv-long');
  if (!list) return;
  const heads = [...list.querySelectorAll('.agv-when')].map((e) => e.offsetTop);
  const top = list.scrollTop;
  list.scrollTop = d < 0 ? heads.filter((y) => y < top - 1).at(-1) ?? 0 : heads.find((y) => y > top + 1) ?? list.scrollHeight;
}
function open() { if (V.wait) V.go(V.wait.key); }
function unfold() { V.unfolded = true; const first = V.waiting()[WAITING]; V.chosen = first ? `#wait:${first.key}` : V.chosen; V.reveal = true; draw(); V.reveal = false; }
function stepIn(lane) {
  if (!lane) {
    if (V.steps) return;
    if (V.inside || !V.done.length) {
      if (!V.more) return;
      V.steps = true;
      return draw();
    }
  }
  const to = lane ?? V.done[0];
  if (to === V.inside || !V.done.includes(to)) return;
  V.inside = to;
  draw();
}
function stepOut() {
  if (V.steps) V.steps = false; else if (V.inside) V.inside = null; else return;
  draw();
}
function hover(id) {
  if (!V || id === V.hover) return;
  V.hover = id;
  for (const e of V.parts.space.querySelectorAll('.hover')) e.classList.remove('hover');
  if (id) for (const e of V.parts.space.querySelectorAll('[data-row]')) if (e.dataset.row === id) e.classList.add('hover');
}
function command(id) {
  if (id === 'agent') return move(1);
  if (id === 'next') return open();
  if (id === 'more') return unfold();
  if (id === 'in') return stepIn();
  if (id === 'out') stepOut();
}
function onKey(ev) {
  if (!V) return;
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const act = { Escape: closeAgentsView, ArrowUp: () => move(-1), ArrowDown: () => move(1), ArrowRight: () => stepIn(), ArrowLeft: stepOut, Enter: V.wait ? open : V.chosen === MORE ? unfold : null }[ev.key];
  if (!act) return;
  ev.preventDefault();
  act();
}
