import { PLANE, LINE_COLOURS, clock, nameOfVersion, waitsAt } from './model.js';

const SVG = 'http://www.w3.org/2000/svg';
const BARE = 24;
const NAMED = 80;
export const NEAR = 0.5;

export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}
function s(tag, attrs = {}) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  return e;
}

const letters = new Intl.Segmenter('en', { granularity: 'grapheme' });
function mark(by, busy = false) {
  const two = [...letters.segment(by.monogram ?? '')].length > 1;
  return h('span', { class: `mark${busy ? ' busy' : ''}${two ? ' two' : ''}`, 'aria-hidden': 'true', text: by.monogram ?? '' });
}

const NAME_PX = 6 + 14;
const named = (st, r) => r.w >= NAMED && st.cam.k * PLANE.named >= 14;
const STEP_PX = 17;
const WHY = new Set(['no picture', 'not in cut0', 'held', 'cannot be shown', 'not opened', 'not drawn']);

const length = (t) => { const s = Math.max(0, Math.round(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const box = (cam, b) => ({ x: (b.x - cam.x) * cam.k, y: (b.y - cam.y) * cam.k, w: b.w * cam.k, h: b.h * cam.k });
const placed = (st, it) => it;
const near = (r, W, H) => r.x + r.w > -W * NEAR && r.x < W * (1 + NEAR) && r.y + r.h > -H * NEAR && r.y < H * (1 + NEAR);

function picture(st, key, preview, r, { video = false, label = '' } = {}) {
  const url = preview?.url ?? null;
  const still = preview?.id ? st.stills.get(preview.id)?.url ?? null : null;
  if (video && url) {
    const path = url.split('?')[0];
    let v = st.media.get(`video:${key}`);
    if (!v || v.dataset.path !== path) {
      v = h('video', { class: 'picture', preload: 'auto', playsinline: true, muted: true, 'aria-label': label, 'data-key': key });
      v.muted = true;
      v.dataset.path = path;
      v.src = url;
      st.media.set(`video:${key}`, v);
    }
    if (still && !v.getAttribute('poster')) v.poster = still;
    return v;
  }
  if (still && r.w >= BARE) {
    const path = still.split('?')[0];
    let img = st.media.get(`still:${key}`);
    if (!img || img.dataset.path !== path) {
      const was = img?.isConnected ? img : null;
      img = h('img', { class: 'picture', alt: label, decoding: 'async', draggable: 'false' });
      img.dataset.path = path;
      img.src = still;
      const wait = was ?? h('div', { class: 'picture well' });
      img._wait = wait;
      const ready = () => { if (img._wait?.isConnected && st.media.get(`still:${key}`) === img) img._wait.replaceWith(img); img._wait = null; };
      img.decode().then(ready, ready);
      st.media.set(`still:${key}`, img);
    }
    return img._wait ?? img;
  }
  const asked = preview?.id ? st.stills.get(preview.id) : null;
  const none = !preview || preview.status === 'failed' || (!url && preview.status === 'ready') || (!url && asked && !['ready', 'pending', 'waiting'].includes(asked.status));
  return h('div', { class: `picture ${none ? 'slot' : 'well'}` });
}

function item(st, on, it, r, { alt = false, focus = false, busy = null } = {}) {
  const n = alt ? null : it.node;
  const v = alt ? it.version : null;
  const preview = alt ? v.preview : it.preview ?? n.versions.find((x) => x.id === n.playing)?.preview ?? n.preview;
  const hovered = st.hover === it.key;
  const name = alt ? (v.by.owner ? 'You' : v.by.name) : it.part ? length(it.part.length) : n.name;
  let el = st.media.get(`item:${it.key}`);
  if (!el) {
    el = h('div', {
      'data-key': it.key, role: 'button',
      onpointerenter: () => on.hover(el.dataset.key), onpointerleave: () => on.hover(null), onpointermove: (ev) => on.skim(el.dataset.key, ev),
      onclick: (ev) => { ev.stopPropagation(); on.pick(el.dataset.key); },
    });
    st.media.set(`item:${it.key}`, el);
  }
  el.className = `item${alt ? ' alt' : ''}${v?.state === 'superseded' ? ' superseded' : ''}${focus ? ' focus' : ''}${hovered ? ' hovered' : ''}${st.heardKey === it.key ? ' selected' : ''}`;
  el.dataset.id = it.id;
  el.tabIndex = focus && !alt ? 0 : -1;
  el.setAttribute('aria-label', alt ? `${name}, ${clock(v.duration)}` : n.name);
  Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
  const pic = !preview && v?.standin && v.state !== 'not built' ? h('div', { class: 'picture well' }) : picture(st, it.key, preview, r, { video: focus || hovered, label: name });
  if (el.firstChild !== pic) { if (el.firstChild) el.firstChild.replaceWith(pic); else el.append(pic); }
  while (el.childNodes.length > 1) el.lastChild.remove();
  if (busy) el.append(h('span', { class: 'corner' }, mark(busy, true)));
  if ((alt || n.project) && st.choosing === it.key && r.w >= NAMED && v?.status !== 'rejected' && !v?.standin) {
    el.append(h('button', { type: 'button', class: 'push', 'data-key': `choose:${it.id}`, text: 'Choose', onclick: (ev) => { ev.stopPropagation(); if (alt) on.choose(it.scene, v); else on.adopt(it.id); } }));
  }
  if (it.part?.op && st.choosing === it.key && r.w >= NAMED) {
    el.append(h('button', { type: 'button', class: 'push split', 'data-key': `split:${it.key}`, text: 'Split', onclick: (ev) => { ev.stopPropagation(); on.split(it.key); } }));
  }
  const why = st.stills.get(preview?.id)?.why;
  if (why && WHY.has(why) && el.firstChild?.classList.contains('slot') && r.w >= NAMED) el.firstChild.replaceChildren(h('span', { text: why }));
  const nameTop = (it.nameY != null && !it.loop ? (it.nameY - st.cam.y) * st.cam.k : r.y + r.h) + 6;
  if ((it.current || n?.project?.suggested) && named(st, r)) return [el, h('p', { class: 'name current', style: { left: `${r.x}px`, top: `${nameTop}px`, width: `${r.w}px` } }, h('span', { class: 'tag', text: name }))];
  if (it.loop) return [el, loopWords(st, it.loop, v.by, nameOfVersion(v), v.duration, it.loop.line, null, false, v.state)];
  if (!alt && !it.part && named(st, r)) {
    const cur = n.versions.find((x) => x.id === n.playing);
    const vn = nameOfVersion(cur);
    return [el, h('div', { class: 'station-words', style: { left: `${r.x}px`, top: `${nameTop}px`, width: `${r.w}px` } },
      h('p', { class: 'name' }, h('span', { class: 'own', text: name }), vn ? stateMark(cur.state) : null, vn ? h('span', { class: 'cur', text: `${vn} ${length(cur.duration)}` }) : null, ...waits(n)),
      n.line ? h('p', { class: 'why', title: n.line, text: n.line }) : null)];
  }
  const words = named(st, r) ? h('p', { class: 'name', style: { left: `${r.x}px`, top: `${nameTop}px`, width: `${r.w}px` } },
    alt && !v.by.owner ? mark(v.by) : null, h('span', { text: name })) : null;
  return [el, words];
}

function loopWords(st, loop, by, vname, dur, line, state = null, busy = false, made = null) {
  const { cam } = st;
  const x = (loop.text.x - cam.x) * cam.k;
  const y = (loop.text.y - cam.y) * cam.k;
  const w = loop.text.w * cam.k;
  if (w < 64) return null;
  return h('div', { class: `loop-words${loop.text.below ? ' card' : ''}${made === 'superseded' ? ' superseded' : ''}`, style: { left: `${x}px`, top: `${y}px`, width: `${w}px` } },
    h('p', { class: 'by' }, made ? stateMark(made) : null, vname ? h('span', { class: 'vname', text: vname }) : null, dur ? h('span', { class: 'len', text: length(dur) }) : null,
      by.owner ? null : mark(by, busy), h('span', { text: by.owner ? 'You' : by.name })),
    line ? h('p', { class: 'way', title: line }, h('span', { text: line }), state && state !== 'done' ? h('span', { class: 'state', text: state }) : null) : null);
}

const stateMark = (state) => (state ? h('i', { class: `state-mark ${state}`, title: state }) : null);
const waits = (n) => waitsAt(n).map((c) => h('span', { class: 'waits', title: c.question }, h('i'), h('span', { text: c.question })));

const FAR = 56;
export const lodOf = (k) => [PLANE.w * k >= FAR, k * PLANE.named >= 14, k * PLANE.step >= STEP_PX, k * PLANE.lane >= 8, k * PLANE.w >= 90].join();
const rounded = (pts, r) => {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1];
    const [x, y] = pts[i];
    const [nx, ny] = pts[i + 1];
    const a = Math.min(r, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2);
    const ux = Math.sign(x - px) * (Math.abs(x - px) > 0.01) * a; const uy = Math.sign(y - py) * (Math.abs(y - py) > 0.01) * a;
    const vx = Math.sign(nx - x) * (Math.abs(nx - x) > 0.01) * a; const vy = Math.sign(ny - y) * (Math.abs(ny - y) > 0.01) * a;
    d += ` L${x - ux} ${y - uy} Q${x} ${y} ${x + vx} ${y + vy}`;
  }
  const [lx, ly] = pts.at(-1);
  return `${d} L${lx} ${ly}`;
};
function drawMap(st, on, svg, words, W, H, seen) {
  const { cam, plane } = st;
  const rowIn = (y, x0 = -1e9, x1 = 1e9) => seen({ x: Math.max(x0, -1e7), y: y - 20 / cam.k, w: Math.min(x1, 1e7) - Math.max(x0, -1e7), h: 40 / cam.k });
  const X = (x) => (x - cam.x) * cam.k;
  const Y = (y) => (y - cam.y) * cam.k;
  const r = Math.max(4, 14 * cam.k);
  for (const w of plane.wraps ?? []) {
    svg.append(s('path', { class: 'path', d: rounded([[X(w.x0), Y(w.y0)], [X(w.xm), Y(w.y0)], [X(w.xm), Y(w.ym)], [X(w.x1), Y(w.ym)], [X(w.x1), Y(w.y1)], [X(w.x2), Y(w.y1)]], r) }));
  }
  for (const l of plane.loops ?? []) {
    if (!seen({ x: Math.min(l.x0, l.x1), y: l.y0, w: Math.abs(l.x1 - l.x0), h: l.y1 - l.y0 })) continue;
    svg.append(s('path', { class: `loop${l.live || l.state === 'building' ? ' live' : ''}${l.state ? ` ${l.state}` : ''}`, d: rounded(l.branch ? [[X(l.x0), Y(l.y0)], [X(l.x0), Y(l.y1)], [X(l.x1), Y(l.y1)]] : [[X(l.x0), Y(l.y0)], [X(l.x0), Y(l.y1)], [X(l.x1), Y(l.y1)], [X(l.x1), Y(l.y0)]], r) }));
  }
  const single = st.single;
  const labelled = new Set();
  for (const t of plane.threads ?? []) {
    const y = Y(t.y);
    if (!rowIn(t.y, t.x0, t.x1)) continue;
    const dim = single && single !== t.id;
    const colour = dim ? '#DDDDDD' : t.i < LINE_COLOURS.length ? LINE_COLOURS[t.i] : '#999999';
    const d = `M${X(t.x0)} ${y} H${X(t.x1)}`;
    svg.append(s('path', { class: `thread${t.dashed ? ' dashed' : ''}`, d, stroke: colour }));
    const hit = s('path', { class: 'thread-hit', d, 'data-key': `thread:${t.id}` });
    hit.addEventListener('click', (ev) => { ev.stopPropagation(); on.single(t.id); });
    svg.append(hit);
    for (const x of t.stops) svg.append(s('circle', { class: 'stop', cx: X(x), cy: y, r: 3, stroke: colour }));
    if (!dim && cam.k * PLANE.lane >= 8) {
      const key = `${t.id}:${t.label.y}`;
      if (!labelled.has(key)) {
        labelled.add(key);
        const lx = t.start ? X(t.x0) - 8 : X(t.label.x);
        words.push(h('p', { class: 'line-name', 'data-key': `line-name:${t.id}`, style: { left: `${lx - 160}px`, top: `${y}px` }, onclick: (ev) => { ev.stopPropagation(); on.single(t.id); } },
          h('span', { text: t.name }), h('i', { class: 'stub', style: { background: colour } })));
      }
    }
  }
  for (const e of plane.ends ?? []) {
    const y = Y(e.y);
    if (!rowIn(e.y, e.x0, e.x)) continue;
    svg.append(s('path', { class: 'built', d: `M${X(e.x0)} ${y} H${X(e.x)}` }));
    svg.append(s('circle', { class: `end${e.held ? ' held' : ''}`, cx: X(e.x), cy: y, r: 4 }));
    words.push(h('p', { class: `end-words${e.held ? ' held' : ''}`, style: { left: `${X(e.x) + 8}px`, top: `${y}px` } }, mark(e.by, !e.held), e.row != null ? h('span', { text: `Row ${e.row}` }) : null, e.held ? h('span', { class: 'state', text: 'Held' }) : null));
  }
  const rt = plane.route;
  if (rt) {
    for (const l of rt.lines) {
      const y = Y(l.y);
      if (!rowIn(l.y, l.x0, l.x1)) continue;
      svg.append(s('path', { class: 'route', d: `M${X(l.x0)} ${y} H${X(l.x1)}` }));
      if (l.first && cam.k * PLANE.lane >= 8) words.push(h('p', { class: 'line-name route-name', style: { left: `${X(l.x0) - 8 - 160}px`, top: `${y}px` } }, h('span', { text: [rt.label, rt.duration ? length(rt.duration) : null, rt.state].filter(Boolean).join(' ') })));
    }
    for (const st8 of rt.stops) {
      const y = Y(st8.y);
      if (!rowIn(st8.y, st8.x - 10, st8.x + 10)) continue;
      if (st8.up != null) svg.append(s('path', { class: 'route', d: `M${X(st8.x)} ${y} V${Y(st8.up)}` }));
      svg.append(s('circle', { class: `route-stop${st8.carried ? ' carried' : ''}${st8.gone ? ' gone' : ''}`, cx: X(st8.x), cy: y, r: st8.carried ? 4 : 3 }));
      if (cam.k * PLANE.lane >= 8) words.push(h('p', { class: 'route-words', style: { left: `${X(st8.x) + 6}px`, top: `${y + 3}px` } }, h('span', { text: st8.label }), st8.duration ? h('span', { class: 'len', text: length(st8.duration) }) : null));
    }
  }
  for (const hd of plane.heads ?? []) {
    const b = box(cam, { x: hd.x, y: hd.y, w: hd.w, h: 0 });
    if (b.w < 90 || !rowIn(hd.y, hd.x, hd.x + hd.w)) continue;
    const n = hd.node;
    const cur = n.versions.find((x) => x.id === n.playing);
    const vn = nameOfVersion(cur);
    words.push(h('p', { class: 'part-head', style: { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px` } },
      h('span', { class: 'own', text: n.name }), vn ? stateMark(cur.state) : null, vn ? h('span', { class: 'cur', text: `${vn} ${length(cur.duration)}` }) : null, ...waits(n)));
  }
  for (const it of plane.scenes) {
    const b = box(cam, it);
    if (b.w >= FAR || !seen(it)) continue;
    svg.append(s('circle', { class: 'station', cx: b.x + b.w / 2, cy: b.y + b.h / 2, r: Math.max(2.5, Math.min(5, b.w / 8)) }));
    if (b.w + PLANE.gap * cam.k >= 40) words.push(h('p', { class: 'name far', style: { left: `${b.x}px`, top: `${b.y + b.h / 2 + 8}px`, width: `${b.w + PLANE.gap * cam.k}px` } }, h('span', { text: it.part ? length(it.part.length) : it.node.name })));
  }
}

const IN_MS = 160;
const OUT_MS = 110;
export function render(root, st, on) {
  const W = innerWidth;
  const H = innerHeight;
  const { cam, plane } = st;
  let top = root.querySelector(':scope > .plane');
  if (!top) {
    top = h('div', { class: 'plane', onpointerdown: on.panStart, onwheel: on.wheel, onclick: on.background });
    root.replaceChildren(top);
    st.drawnOnce = false;
  }
  const world = top.querySelector(':scope > .world') ?? top.appendChild(h('div', { class: 'world' }));
  const wordsLayer = top.querySelector(':scope > .words') ?? top.appendChild(h('div', { class: 'words' }));
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fresh = !st.drawnOnce;
  const cams = [cam, st.cover].filter(Boolean);
  const seen = (b) => cams.some((c) => near(box(c, b), W, H));
  const svg = s('svg', { class: 'lines', width: W, height: H, viewBox: `0 0 ${W} ${H}`, overflow: 'visible', 'aria-hidden': 'true' });
  for (const p of plane.path) {
    const a = box(cam, { x: p.x0, y: p.y, w: p.x1 - p.x0, h: 0 });
    if (!seen({ x: p.x0, y: p.y - 1, w: p.x1 - p.x0, h: 2 })) continue;
    svg.append(s('path', { class: `path${p.dashed ? ' dashed' : ''}`, d: `M${a.x} ${a.y} H${a.x + a.w}` }));
  }
  for (const e of plane.elbows) {
    const a = box(cam, { x: e.x0, y: e.y0, w: e.x1 - e.x0, h: (e.comb ? e.ym : e.y1) - e.y0 });
    if (!seen({ x: e.x0, y: e.y0, w: e.x1 - e.x0, h: e.y1 - e.y0 })) continue;
    const r = Math.min(8 * cam.k, a.w / 2, a.h / 2);
    if (e.flat) { svg.append(s('path', { class: 'elbow', d: `M${a.x} ${a.y} H${a.x + a.w}` })); continue; }
    if (!e.comb) { svg.append(s('path', { class: 'elbow', d: `M${a.x} ${a.y} V${a.y + a.h - r} Q${a.x} ${a.y + a.h} ${a.x + r} ${a.y + a.h} H${a.x + a.w}` })); continue; }
    const y1 = (e.y1 - cam.y) * cam.k;
    const clear = named(st, { w: PLANE.w * cam.k }) ? NAME_PX + 4 : 0;
    a.y += clear;
    a.h -= clear;
    const rc = Math.min(8 * cam.k, a.w / 2, Math.max(0, a.h));
    const drops = e.xs.map((x) => `M${(x - cam.x) * cam.k} ${a.y + a.h} V${y1}`).join(' ');
    svg.append(s('path', { class: 'elbow', d: `M${a.x} ${a.y} V${a.y + a.h - rc} Q${a.x} ${a.y + a.h} ${a.x + rc} ${a.y + a.h} H${a.x + a.w} ${drops}` }));
  }
  const items = [];
  const words = [];
  drawMap(st, on, svg, words, W, H, seen);
  const t = box(cam, { x: 0, y: -PLANE.row, w: 0, h: 0 });
  const size = Math.max(11, Math.min(160, 40 * (cam.k / (st.fitK || cam.k))));
  const away = st.focus || !st.atRest;
  const nameIn = t.y - size * 0.3 > 0 && t.y - size * 1.1 < H && t.x >= 0 && t.x < W - size;
  const filmWaits = waits(st.film.root);
  const nameSeen = seen({ x: 0, y: -PLANE.row - (size * 1.1) / cam.k, w: (size * 12) / cam.k, h: (size * 1.2) / cam.k });
  if (filmWaits.length && nameSeen && cam.k * PLANE.lane >= 8) words.push(h('p', { class: 'film-waits', style: { left: `${t.x}px`, top: `${t.y + 2}px` } }, ...filmWaits));
  let filmName = null;
  if (nameSeen) filmName = (h('h1', { class: `film-name${away && nameIn ? ' back' : ''}`, ...(away && nameIn ? { onclick: (ev) => { ev.stopPropagation(); on.fit(); } } : {}), style: { left: `${t.x}px`, top: `${t.y - size * 1.1}px`, fontSize: `${size}px`, lineHeight: `${size * 1.1}px` }, text: st.film.root.name }));
  if (filmName) filmName.dataset.key = 'film-name';
  const busyAt = new Map();
  for (const w of st.film.working) if (w.target.kind === 'scene' && st.live.running(w.lane).length) busyAt.set(w.target.id, w);
  const shown = new Set();
  const add = ([el, word]) => { items.push(el); shown.add(el.dataset.key); if (word) words.push(word); };
  for (const it of plane.scenes) {
    const r = box(cam, placed(st, it));
    if (r.w < FAR) continue;
    if (seen(it)) add(item(st, on, it, r, { focus: st.focus === it.id, busy: busyAt.get(it.id) ?? null }));
  }
  for (const it of plane.alts) {
    const r = box(cam, placed(st, it));
    if (it.loop && r.w < FAR * 0.6) continue;
    if (seen(it)) add(item(st, on, it, r, { alt: true, focus: st.focus === it.scene }));
  }
  const steps = st.cam.k * PLANE.step >= STEP_PX;
  const chips = new Set();
  for (const t of plane.traces) {
    if (t.slot) {
      const r = box(cam, placed(st, { key: t.key, ...t.slot }));
      if (seen(t.slot)) {
        const el = h('div', { class: 'item slot-item', 'data-key': t.key, style: { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` } },
          h('div', { class: 'picture slot' }), h('span', { class: 'corner' }, mark(t.by, true)));
        items.push(el);
        if (t.loop) { const lw = loopWords(st, t.loop, t.by, 'In build', null, t.loop.line, t.loop.state, true); if (lw) words.push(lw); }
        else if (named(st, r)) words.push(h('p', { class: 'name', style: { left: `${r.x}px`, top: `${((t.nameY ?? t.slot.y + t.slot.h) - st.cam.y) * st.cam.k + 6}px`, width: `${r.w}px` } }, mark(t.by, true), h('span', { text: t.by.name })));
      }
    }
    const plan = t.plan && (st.plans?.get(t.plan.run) ?? t.plan);
    if (!t.line) continue;
    const a = box(cam, { x: t.line.x, y: t.line.y0, w: 0, h: t.line.y1 - t.line.y0 });
    if (!seen({ x: t.line.x, y: t.line.y0, w: 1, h: t.line.y1 - t.line.y0 })) continue;
    svg.append(s('path', { class: `trace${t.live ? ' live' : ''}`, d: `M${a.x} ${a.y} V${a.y + a.h}` }));
    if (!steps) continue;
    for (const row of t.steps) {
      const r = box(cam, row);
      if (!seen(row)) continue;
      const open = st.card?.trace === t.key && st.card.i === row.i;
      svg.append(s('circle', { class: `dot${open ? ' open' : ''}`, cx: a.x, cy: r.y + r.h / 2, r: 2.5 }));
      words.push(h('button', { type: 'button', class: `step${open ? ' open' : ''}`, 'data-key': row.key, style: { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` },
        onclick: (ev) => { ev.stopPropagation(); on.step(t.key, row.i); } }, h('span', { class: 'did', text: row.did }), row.state !== 'done' && row.state !== 'planned' ? h('span', { class: 'state', text: row.state }) : null));
      if (row.state === 'planned' && plan?.state !== 'going') words.at(-1).classList.add('faint');
    }
    if (plan && (plan.state === 'counting' || plan.state === 'held')) {
      const r = box(cam, { x: t.plan.x, y: t.plan.y, w: 0, h: 0 });
      const held = plan.state === 'held';
      const k = `plan:${t.plan.run}`;
      let chip = st.media.get(k);
      if (!chip) {
        chip = h('button', { type: 'button', class: 'push plan', onpointerdown: (ev) => ev.stopPropagation(), onclick: (ev) => { ev.stopPropagation(); (chip.dataset.key.startsWith('start:') ? on.start : on.wait)(t.plan.run); } }, h('span'), h('span', { class: 'count' }));
        st.media.set(k, chip);
      }
      chip.dataset.key = `${held ? 'start' : 'wait'}:${t.plan.run}`;
      chip.firstChild.textContent = held ? 'Start' : 'Wait';
      Object.assign(chip.style, { left: `${r.x}px`, top: `${r.y}px` });
      const bar = chip.lastChild;
      bar.hidden = held;
      if (!held && !bar.style.animationDuration) Object.assign(bar.style, { animationDuration: `${t.plan.total}ms`, animationDelay: `${-(Date.now() - t.plan.from)}ms` });
      items.push(chip);
      chips.add(k);
    }
  }
  for (const k of [...st.media.keys()]) if (k.startsWith('plan:') && !chips.has(k)) st.media.delete(k);
  const asked = st.asking && plane.scenes.find((x) => x.key === `scene:${st.asking}`);
  if (asked) {
    const r = box(cam, placed(st, asked));
    const at = box(cam, { x: asked.x, y: asked.y + asked.h + PLANE.named, w: 0, h: 0 });
    const field = st.media.get('ask') ?? h('input', { type: 'text', class: 'ask', 'data-key': 'ask', placeholder: 'Describe your change', 'aria-label': 'Describe your change', autocomplete: 'off', spellcheck: 'false', onpointerdown: (ev) => ev.stopPropagation(), onclick: (ev) => ev.stopPropagation() });
    st.media.set('ask', field);
    Object.assign(field.style, { left: `${r.x}px`, top: `${at.y}px`, width: `${Math.max(160, r.w)}px` });
    items.push(field);
  } else if (st.media.has('ask')) { st.media.get('ask').remove(); st.media.delete('ask'); }
  for (const [k, el] of st.media) {
    if (!k.startsWith('item:') || shown.has(k.slice(5))) continue;
    st.media.delete(k);
    st.media.delete(`video:${k.slice(5)}`);
    fadeOut(el, fresh);
  }
  const layer = world.querySelector(':scope > .items') ?? world.appendChild(h('div', { class: 'items' }));
  const fixed = items.filter((el) => el.classList.contains('ask') || el.classList.contains('plan'));
  const placedItems = items.filter((el) => !fixed.includes(el));
  for (const el of placedItems) if (el.parentNode !== layer) { layer.append(el); if (!fresh) fadeIn(el); }
  const keep = new Set(placedItems);
  for (const el of [...layer.children]) if (!keep.has(el) && !el.classList.contains('ghost')) el.remove();
  if (st.flip && !calm) drawOn(svg, 120);
  const before = new Map();
  for (const el of wordsLayer.children) if (!el.classList.contains('ghost')) before.set(wordKey(el), el);
  const c = card(st, on, W, H);
  const wordsNow = [...words, ...fixed, ...(c ? [c] : [])];
  const oldName = world.querySelector(':scope > .film-name');
  if (oldName && oldName !== filmName) oldName.remove();
  if (filmName) world.append(filmName);
  for (const el of wordsNow) {
    const k = wordKey(el);
    if (!before.has(k) && !fresh) fadeIn(el);
    before.delete(k);
  }
  for (const el of before.values()) { if (wordsNow.includes(el)) continue; fadeOut(el, fresh); }
  for (const el of [...wordsLayer.children]) if (!el.classList.contains('ghost') && !wordsNow.includes(el)) el.remove();
  for (const el of wordsNow) { if (el.parentNode !== wordsLayer) wordsLayer.append(el); el.style.translate = ''; anchor(el); }
  const lod = lodOf(cam.k);
  const oldSvg = world.querySelector(':scope > svg.lines:not(.ghost)');
  if (oldSvg) { if (st.lod !== lod && !fresh) { fadeOut(oldSvg, false); fadeIn(svg); } else oldSvg.remove(); }
  world.prepend(svg);
  st.lod = lod;
  const R = st.camR;
  const changed = R && (R.x !== cam.x || R.y !== cam.y || R.k !== cam.k);
  for (const g of [...world.querySelectorAll(':scope > .ghost, :scope > .items > .ghost'), ...wordsLayer.querySelectorAll(':scope > .ghost')]) {
    if (!g._ghostNew) { if (changed) g.remove(); continue; }
    g._ghostNew = false;
    if (!changed) continue;
    const sc = cam.k / R.k;
    const dx = (parseFloat(g.style.left) || 0) * (sc - 1) + (R.x - cam.x) * cam.k;
    const dy = (parseFloat(g.style.top) || 0) * (sc - 1) + (R.y - cam.y) * cam.k;
    if (g.parentNode === wordsLayer) g.style.translate = `${dx}px ${dy}px`;
    else { g.style.transformOrigin = '0 0'; g.style.transform = `translate(${dx}px, ${dy}px) scale(${sc})`; }
  }
  world.style.transform = '';
  wordsLayer.style.transform = '';
  st.wordsScaled = false;
  st.camR = { ...cam };
  st.drawnOnce = true;
  const extras = [svg];
  if (away && !nameIn) extras.push(h('button', { type: 'button', class: 'tag', 'data-key': 'fit', text: st.film.root.name, title: 'The whole film (Shift-1)', onclick: (ev) => { ev.stopPropagation(); on.fit(); } }));

  extras.push(h('p', { class: 'said', role: 'status', text: st.said }));
  for (const el of [...top.children]) if (el !== world && el !== wordsLayer) el.remove();
  top.append(...extras.slice(1));
}

export function moveCam(root, st) {
  const top = root.querySelector(':scope > .plane');
  const R = st.camR;
  if (!top || !R) return;
  const { x, y, k } = st.cam;
  const sc = k / R.k;
  const tx = (R.x - x) * k;
  const ty = (R.y - y) * k;
  const world = top.querySelector(':scope > .world');
  const words = top.querySelector(':scope > .words');
  if (world) world.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${sc})`;
  if (words) {
    words.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
    const scaled = Math.abs(sc - 1) > 1e-6;
    if (scaled || st.wordsScaled) for (const el of words.children) el.style.translate = scaled ? `${el._ax * (sc - 1)}px ${el._ay * (sc - 1)}px` : '';
    st.wordsScaled = scaled;
  }
}
function anchor(el) {
  const left = parseFloat(el.style.left) || 0;
  el._ax = el.classList.contains('line-name') ? left + (parseFloat(el.style.width) || 160) : left;
  el._ay = parseFloat(el.style.top) || 0;
}
const wordKey = (el) => el.dataset.key || `${el.tagName}.${el.className}|${el.textContent}`;
function fadeIn(el) { el.animate([{ opacity: 0 }, {}], { duration: IN_MS, easing: 'ease-out' }); }
function fadeOut(el, now) {
  if (now || !el.parentNode) { el.remove(); return; }
  el.classList.add('ghost');
  el._ghostNew = true;
  el.animate([{}, { opacity: 0 }], { duration: OUT_MS, easing: 'ease-in', fill: 'forwards' }).finished.then(() => el.remove(), () => el.remove());
}
function drawOn(svg, delay) {
  for (const p of svg.querySelectorAll('path')) {
    if (/dashed|trace|thread-hit|live|planned/.test(p.getAttribute('class') ?? '')) { p.animate([{ opacity: 0 }, { opacity: 1 }], { duration: IN_MS, delay, fill: 'backwards' }); continue; }
    p.setAttribute('pathLength', '1');
    p.animate([{ strokeDasharray: '1 1', strokeDashoffset: 1 }, { strokeDasharray: '1 1', strokeDashoffset: 0 }], { duration: 180, delay, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' })
      .finished.then(() => p.removeAttribute('pathLength'), () => {});
  }
}

function card(st, on, W, H) {
  const t = st.card && st.plane.traces.find((x) => x.key === st.card.trace);
  const row = t?.steps[st.card.i];
  if (!row) return null;
  const r = box(st.cam, row);
  const w = 320;
  const left = Math.min(W - w - 24, r.x + Math.min(r.w, 200) + 16);
  const top = Math.max(24, Math.min(H - 260, r.y - 12));
  const n = t.steps.length;
  const v = t.slot ? null : st.film.byId.get(t.scene)?.versions.find((x) => `trace:${t.scene}:${x.id}` === t.key);
  const out = row.i === n - 1 && v ? picture(st, `card:${v.id}`, v.preview, { w }, { label: v.by.name }) : null;
  return h('div', { class: 'card', role: 'dialog', 'aria-label': row.did, style: { left: `${left}px`, top: `${top}px`, width: `${w}px` }, onclick: (ev) => ev.stopPropagation(), onpointerdown: (ev) => ev.stopPropagation() },
    h('div', { class: 'walk' },
      h('button', { type: 'button', class: 'round', 'data-key': 'card-prev', 'aria-label': 'Previous step', disabled: row.i === 0, onclick: () => on.step(t.key, row.i - 1) }, h('span', { class: 'chev up' })),
      h('button', { type: 'button', class: 'round', 'data-key': 'card-next', 'aria-label': 'Next step', disabled: row.i === n - 1, onclick: () => on.step(t.key, row.i + 1) }, h('span', { class: 'chev down' })),
      h('span', { class: 'count', text: `${row.i + 1} of ${n}` }),
      h('span', { class: 'by' }, mark(t.by, t.live), h('span', { text: t.by.name }))),
    h('p', { class: 'title' }, h('span', { text: row.did }), row.state !== 'done' ? h('span', { class: 'state', text: row.state }) : null),
    row.why ? h('div', { class: 'part' }, h('p', { class: 'label', text: 'In' }), h('p', { text: row.why })) : null,
    row.change && row.change !== row.did ? h('div', { class: 'part' }, h('p', { class: 'label', text: 'Change' }), h('p', { text: row.change })) : null,
    out ? h('div', { class: 'part' }, h('p', { class: 'label', text: 'Out' }), out) : null);
}

export function only(root, line, action = null) {
  if (!action) {
    root.replaceChildren(h('p', { class: 'only', text: line }));
    return;
  }
  const btn = h('button', { type: 'button', class: 'glass-filled only-action', text: action.label, onclick: action.onClick });
  root.replaceChildren(h('div', { class: 'only' }, h('p', { text: line }), btn));
}
