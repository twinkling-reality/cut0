import { h, NEAR } from './view.js';
import { renderPictures, previewOf } from './canvas.js';
import { STORY, HOUSE, lengthClock, monogram } from './model.js';
import { agentsOf } from './panel.js';

const SVG = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  return e;
}
let ctx = null;
export function measure(text, px, weight = HOUSE.name) {
  ctx ??= document.createElement('canvas').getContext('2d');
  ctx.font = `${weight} ${px}px Inter, system-ui, sans-serif`;
  return ctx.measureText(text).width;
}

export function renderStory(root, st, on) {
  renderPictures(root, st, on);
  const top = root.querySelector(':scope > .plane');
  const world = top?.querySelector(':scope > .world');
  const lay = st.story?.lay;
  if (!world || !lay) return;
  const W = innerWidth;
  const H = innerHeight;
  const { cam } = st;
  const X = (x) => (x - cam.x) * cam.k;
  const Y = (y) => (y - cam.y) * cam.k;
  const cams = [cam, st.cover].filter(Boolean);
  const near = (b) => cams.some((c) => { const x = (b.x - c.x) * c.k; const y = (b.y - c.y) * c.k; return x + b.w * c.k > -W * NEAR && x < W * (1 + NEAR) && y + b.h * c.k > -H * NEAR && y < H * (1 + NEAR); });
  const layer = h('div', { class: 'story' });
  const under = h('div', { class: 'story-under' });
  const svg = s('svg', { class: 'story-lines', width: W, height: H, 'aria-hidden': 'true' });
  const width = HOUSE.line;
  const lit = st.story.lit;
  const now = performance.now();
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const e = still ? 1 : Math.min(1, (now - (lit?.at ?? 0)) / 200);
  const namedIn = (set, q) => {
    if (!set) return true;
    if (q.version && set.versions.has(q.version)) return true;
    if (q.part == null) return false;
    const p = lay.parts[q.part];
    if (!p) return false;
    return set.parts.has(p.id) || p.beats.some((b) => set.parts.has(b.it.node.id)) || (!q.version && p.node.versions.some((v) => set.versions.has(v.id)));
  };
  const fade = (el, q) => {
    if (!lit) return;
    const a = namedIn(lit.was, q) ? 1 : 0.35;
    const b = namedIn(lit.now, q) ? 1 : 0.35;
    const o = a + (b - a) * e;
    el.style.opacity = o === 1 ? '' : String(o);
  };
  const pulse = (el) => {
    if (still) return;
    const a = el.animate([{ opacity: 1 }, { opacity: 0.3 }, { opacity: 1 }], { id: 'pulse', duration: 2400, iterations: Infinity, easing: 'ease-in-out' });
    a.currentTime = now % 2400;
  };
  for (const l of lay.lines) {
    const el = s('polyline', { points: l.pts.map(([x, y]) => `${X(x)},${Y(y)}`).join(' '), class: l.cls ?? l.kind, 'stroke-width': width });
    fade(el, {});
    if (l.building) pulse(el);
    svg.append(el);
  }
  for (const c of lay.curves) {
    const d = c.d.map(([m, ...n]) => m + n.map((v, i) => (i % 2 ? `,${Y(v)}` : `${i ? ' ' : ''}${X(v)}`)).join('')).join(' ');
    const el = s('path', { d, class: c.pale ? 'fork pale' : 'fork', 'stroke-width': width });
    el.style.setProperty('--fork', `var(--fork-${c.fork})`);
    fade(el, {});
    if (c.building) pulse(el);
    svg.append(el);
  }
  under.append(svg);
  const box = (el, q) => Object.assign(el.style, { left: `${X(q.x)}px`, top: `${Y(q.y)}px`, width: `${q.w * cam.k}px`, height: `${q.h * cam.k}px` }, q.r != null ? { borderRadius: `${q.r * cam.k}px` } : {});
  const change = st.story.change;
  const since = change ? performance.now() - change.at : Infinity;
  const moving = since < 400 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const grow = (el, q, part) => {
    const g = q.grow;
    if (!g) return;
    el.style.transformOrigin = `${X(g.cx) - X(q.x)}px ${Y(g.cy) - Y(q.y)}px`;
    el.style.scale = g.on ? String(STORY.grow) : '';
    for (const a of el.getAnimations()) if (a.id === 'grow') a.cancel();
    if (!moving || (!g.on && part !== change.from)) return;
    const a = el.animate([{ scale: g.on ? '1' : String(STORY.grow) }, { scale: g.on ? String(STORY.grow) : '1' }], { id: 'grow', duration: 400, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    a.currentTime = since;
  };
  for (const q of lay.shapes) {
    if (!near(q)) continue;
    const el = h('div', { class: `${q.cls}${q.pale ? ' pale' : ''}`, ...(q.key ? { 'data-key': q.key } : {}) });
    box(el, q);
    if (q.fork) el.dataset.fork = q.fork;
    if (q.version) el.dataset.version = q.version;
    grow(el, q, q.part);
    fade(el, q);
    under.append(el);
  }
  for (const q of lay.places) {
    if (!near(q)) continue;
    const s8 = q.it ? st.stills.get(previewOf(q.it)?.id)?.status : null;
    const none = !q.it || ['none', 'refused', 'failed'].includes(s8);
    if (!none) {
      const well = h('div', { class: 'slot under-pic', ...(q.version ? { 'data-version': q.version } : {}) });
      box(well, q);
      grow(well, q);
      fade(well, q);
      under.append(well);
      if (!q.veil) continue;
    }
    const el = h('div', { class: `${none ? 'slot' : 'veil'}${q.pale ? ' pale' : ''}${q.cls ? ` ${q.cls}` : ''}`, ...(q.version ? { 'data-version': q.version } : {}) });
    box(el, q);
    grow(el, q);
    fade(el, q);
    if (none && q.word) el.append(h('span', { class: 'slot-word', text: q.word }));
    if (q.cls?.includes('building')) pulse(el);
    (none ? under : layer).append(el);
  }
  for (const q of lay.pics) {
    const el = st.media.get(`pic:${q.key}`);
    if (!el || el.style.display === 'none') continue;
    el.classList.toggle('square', !!q.square);
    el.style.borderRadius = q.r != null ? `${q.r * cam.k}px` : '';
    el.style.setProperty('--place-r', el.style.borderRadius || '0px');
    if (q.grow) grow(el, q, q.part); else { el.style.scale = ''; }
    el.style.opacity = q.dim ? '0.55' : '';
    fade(el, q);
  }
  const asks = [];
  for (const w of lay.words) {
    const el = h(w.cls === 'part-title' ? 'h1' : 'p', { class: `${w.cls}${w.pale ? ' pale' : ''}`, ...(w.version ? { 'data-version': w.version } : {}) }, h('span', { text: w.text }));
    Object.assign(el.style, { left: `${X(w.x)}px`, top: `${Y(w.y)}px`, fontSize: `${w.size * cam.k}px` }, w.w ? { width: `${w.w * cam.k}px` } : {}, w.middle ? { height: `${w.middle * cam.k}px` } : {});
    if (w.lines) el.style.setProperty('--lines', w.lines);
    if (/\bneeds\b/.test(w.cls)) {
      asks.push({ el, w, what: null, above: layer.lastElementChild });
    } else if (w.cls === 'what' && asks.length && asks.at(-1).what == null && asks.at(-1).w.version === w.version && asks.at(-1).w.part === w.part) asks.at(-1).what = el;
    grow(el, w);
    fade(el, w);
    layer.append(el);
  }
  if (lay.level === 1) agentsOn(layer, st, lay, { X, Y, k: cam.k });
  const play = st.story.play;
  const big = play && lay.pics.find((q) => q.key === play.key);
  if (big) {
    box(play.el, big);
    play.el.style.borderRadius = `${big.r * cam.k}px`;
    layer.append(play.el);
  }
  world.querySelector(':scope > .story')?.remove();
  world.querySelector(':scope > .story-under')?.remove();
  world.insertBefore(under, world.querySelector(':scope > .items'));
  world.append(layer);
  for (const a of asks) {
    const part = lay.parts[a.w.part ?? lay.chosen]?.id ?? null;
    if (!part) continue;
    if (a.what && (parseFloat(a.what.style.width) || a.what.offsetWidth) < 180) { a.what.style.display = 'none'; a.what = null; }
    const els = [a.el, a.what].filter(Boolean);
    const fs = parseFloat(a.el.style.fontSize);
    const pad = fs * (12 / 13);
    const padX = fs * (10 / 13);
    const tileL = Math.min(...els.map((e) => e.offsetLeft));
    const tileW = Math.max(...els.map((e) => parseFloat(e.style.width) || e.offsetWidth));
    const nameBottom = a.above && a.above !== a.el ? a.above.offsetTop + a.above.offsetHeight : -Infinity;
    const down = Math.max(0, nameBottom + HOUSE.row * Math.min(1, cam.k) - (a.el.offsetTop - pad / 2));
    for (const e of els) Object.assign(e.style, { left: `${tileL + padX}px`, width: `${Math.max(0, tileW - 2 * padX)}px`, top: `${e.offsetTop + down}px` });
    const top = a.el.offsetTop;
    const right = Math.max(...els.map((e) => e.offsetLeft + Math.min(e.offsetWidth, e.firstChild.offsetWidth + 1)));
    const bottom = Math.max(...els.map((e) => e.offsetTop + e.offsetHeight));
    const field = h('button', { class: 'needs-press', type: 'button', 'data-question': part, ...(a.w.version ? { 'data-version': a.w.version } : {}), 'aria-label': ['Needs you', a.what?.textContent].filter(Boolean).join(': ') });
    Object.assign(field.style, { left: `${tileL}px`, top: `${top - pad / 2}px`, width: `${Math.min(tileW, right - tileL + padX)}px`, height: `${bottom - top + pad}px`, borderRadius: `${padX}px` });
    const over = () => document.documentElement.dataset.span === 'over' && document.querySelector('.shell-side:not([hidden]), .shell-drawer:not([hidden])');
    let live = !over();
    field.addEventListener('pointermove', () => { live = !over(); });
    field.addEventListener('pointerdown', (ev) => { if (live) ev.stopPropagation(); });
    field.addEventListener('pointerup', (ev) => { if (live) ev.stopPropagation(); });
    field.addEventListener('click', (ev) => { if (!live) return; ev.stopPropagation(); on?.question?.({ part, version: a.w.version ?? null }); });
    layer.insertBefore(field, layer.firstChild);
  }
  top.querySelector(':scope > .story-head')?.remove();
  if (lay.head) {
    const head = h('h1', { class: 'story-head', text: st.title || st.film.root.name });
    Object.assign(head.style, { left: `${lay.head.left}px`, top: `${lay.head.top}px`, fontSize: `${lay.head.size}px` });
    top.append(head);
    top.querySelector(':scope > .story-facts')?.remove();
    const len = lay.parts.reduce((t, p) => t + (p.length > 0 ? p.length : 0), 0);
    const fact = (label, value) => h('div', { class: 'story-fact' }, h('span', { class: 'story-fact-label', text: label }), h('span', { class: 'story-fact-value', text: value }));
    const n = lay.unplaced?.length ?? 0;
    const waits = n ? h('button', { class: 'story-fact needs-title', type: 'button', 'data-question': '', onclick: () => on?.question?.({ part: null }) }, h('span', { class: 'story-fact-label', text: n > 1 ? `Needs you ${n}` : 'Needs you' }), lay.unplacedAsk ? h('span', { class: 'story-fact-value needs-title-ask', text: lay.unplacedAsk }) : null) : null;
    const facts = h('div', { class: 'story-facts' }, fact('Length', clock(len)), fact('Parts', String(lay.parts.length)), waits);
    Object.assign(facts.style, { left: `${Math.round(lay.head.left + measure(head.textContent, lay.head.size, HOUSE.light) + 2 * HOUSE.block)}px`, top: `${lay.head.top + (HOUSE.titleLine - HOUSE.labelLine - HOUSE.textLine) / 2}px` });
    top.append(facts);
    const pills = document.querySelector('.shell-pills')?.getBoundingClientRect();
    const box = pills && pills.width ? pills : { left: innerWidth - 24 - 240, right: innerWidth - 24, top: 24, bottom: 56 };
    const f = facts.getBoundingClientRect();
    if (f.right > box.left - HOUSE.gap && f.top < box.bottom + HOUSE.gap) {
      Object.assign(facts.style, { left: `${lay.head.left}px`, top: `${lay.head.top + HOUSE.titleLine + HOUSE.row}px` });
    }
  }
}
const clock = lengthClock;

const msOf = (t) => { const v = Date.parse(t ?? ''); return Number.isFinite(v) ? v : 0; };
export function agentsAt(st, lay) {
  const live = st.live;
  if (!live?.followed || !st.read) return new Map();
  const roster = live.roster();
  const sessions = live.followed().filter((x) => !x.project || !st.project || x.project === st.project);
  const lastOf = new Map();
  for (const x of sessions) for (const l of x.lanes ?? []) if (l?.lane) lastOf.set(l.lane, Math.max(msOf(l.last), ...(l.in_flight ?? []).map((c) => msOf(c?.since ?? c?.time)), 0));
  const rows = agentsOf({ sessions, roster, read: st.read, project: st.project }).filter((r) => r.working && !r.sub && r.part?.id);
  const at = new Map();
  for (const r of rows) {
    const i = lay.parts.findIndex((p) => p.id === r.part.id || p.beats.some((b) => b.it.node.id === r.part.id));
    if (i < 0) continue;
    const a = roster.get(r.lane);
    const mark = a?.mark && r.name ? { name: r.name, colour: Number.isInteger(a.mark.colour) ? ((a.mark.colour % 6) + 6) % 6 : null } : null;
    const last = lastOf.get(r.lane) || msOf(a?.last_seen);
    (at.get(i) ?? at.set(i, []).get(i)).push({ lane: r.lane, name: r.name, mark, step: r.step, last });
  }
  for (const list of at.values()) list.sort((x, y) => y.last - x.last);
  return at;
}
function agentsOn(layer, st, lay, { X, Y, k }) {
  const at = agentsAt(st, lay);
  if (!at.size) return;
  const px = (HOUSE.label / lay.k1) * k;
  const line = (HOUSE.labelLine / lay.k1) * k;
  for (const [i, list] of at) {
    const p = lay.parts[i];
    const hold = lay.shapes.find((q) => q.key === `part:${p.id}`);
    if (!hold) continue;
    const w = hold.w * k;
    const row = h('div', { class: 'story-agents', 'data-part': p.id });
    const marks = list.filter((a) => a.mark);
    const size = 1.4 * px;
    for (const a of marks) {
      const m = monogram(a.mark.name);
      const e = h('span', { class: `story-mark${[...m].length > 1 ? ' two' : ''}`, 'aria-hidden': 'true', text: m });
      if (a.mark.colour != null) e.dataset.colour = String(a.mark.colour);
      row.append(e);
    }
    const step = list[0].step;
    if (step) {
      const room = w - marks.length * (size + 0.3 * px) - (marks.length ? 0.3 * px : 0);
      const words = step.split(/\s+/);
      let text = '';
      for (const word of words) { const next = text ? `${text} ${word}` : word; if (measure(next, px, HOUSE.body) > room) break; text = next; }
      if (text) row.append(h('span', { class: 'story-step', text }));
    }
    Object.assign(row.style, { left: `${X(hold.x)}px`, top: `${Y(0) - line - (HOUSE.row / lay.k1) * k}px`, width: `${w}px`, height: `${line}px`, fontSize: `${px}px` });
    layer.append(row);
  }
}
