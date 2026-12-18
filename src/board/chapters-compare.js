import { h } from './view.js';
import { still } from './canvas.js';
import { inFilm } from './model.js';

const EMPTY = { node: null, preview: null };
const C = { gap: 32, most: 0.42, side: 0.116, clear: 40, labels: 44, under: 16 };

export function compareList(st, ch) {
  if (!ch?.list.length) return [];
  const node = ch.part.node;
  const rowItem = st.row.items[ch.index];
  return ch.list.map((v, k) => {
    const row = v === ch.row;
    let it = EMPTY;
    if (row && inFilm(node) && rowItem && !rowItem.empty) it = rowItem.it;
    else if (!row && v.preview?.id && v.state !== 'not built') it = { node, preview: v.preview };
    return { v, k, it, empty: it === EMPTY, key: `cmp:${v.id}`, play: row ? `part:${ch.part.id}` : `ver:${v.id}` };
  });
}

function compareLayout(st, ch, W, H, reading, { shapeKnown, titleSize }) {
  const list = compareList(st, ch);
  const size = titleSize(H);
  const top = 0.13 * H + size + C.clear;
  const commands = H - 0.08 * H - 22;
  const hMax = commands - C.under - reading - C.under - C.labels - top;
  const left = C.side * W;
  const avail = W - 2 * left;
  const aOf = (x) => (x.empty ? 16 / 9 : shapeKnown(st, x.it) ?? 16 / 9);
  const five = list.slice(0, 5);
  const sum = five.reduce((s, x) => s + aOf(x), 0);
  const hh = Math.max(40, Math.min(hMax, (avail - C.gap * (five.length - 1)) / sum, ...list.map((x) => (C.most * W) / aOf(x))));
  let x = left;
  const items = list.map((o) => { const w = aOf(o) * hh; const r = { ...o, x, y: top, w, h: hh }; x += w + C.gap; return r; });
  const chosen = items[Math.min(items.length - 1, st.chap.pick)];
  const off = chosen && chosen.x + chosen.w > W - left ? chosen.x + chosen.w - (W - left) : 0;
  for (const r of items) r.x -= off;
  return { items, top, height: hh, bottom: top + hh };
}

export function renderCompare(layer, st, ch, W, H, kit) {
  const { shapeOf, stateOf, readingOf } = kit;
  const block = readingOf(st, ch, { version: true });
  const col = block ? h('div', { class: 'compare-reading' }, block) : null;
  if (col) { Object.assign(col.style, { left: `${C.side * W}px`, top: '0px', visibility: 'hidden' }); layer.append(col); }
  const lay = compareLayout(st, ch, W, H, col ? col.getBoundingClientRect().height : 0, kit);
  const kids = [];
  const pick = Math.min(lay.items.length - 1, st.chap.pick);
  const painted = [];
  for (const r of lay.items) {
    let el = st.media.get(`cmp-el:${r.key}`);
    if (!el) { el = h('div', { class: 'item compare-item', 'data-key': r.key }); st.media.set(`cmp-el:${r.key}`, el); }
    el.classList.toggle('empty', r.empty);
    el.classList.toggle('chosen', r.k === pick);
    Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    el.style.setProperty('--r', `${0.35 * Math.min(r.w, r.h)}px`);
    const img = r.empty ? null : still(st, r);
    if (!r.empty) shapeOf(st.media.get(`still:${r.key}`));
    const video = st.chap.play?.key === r.play && r.k === pick ? st.chap.play.el : null;
    const own = [img, video].filter(Boolean);
    if (own.length !== el.children.length || own.some((k, i) => el.children[i] !== k)) el.replaceChildren(...own);
    if (video && img?.dataset.trim) video.style.setProperty('object-view-box', img.dataset.trim);
    kids.push(el);
    painted.push(r);
    const state = stateOf(r.v, ch.part.node);
    const label = h('div', { class: `compare-label${r.k === pick ? ' chosen' : ''}`, 'data-ver': r.key },
      h('span', { class: 'compare-name', text: r.v.label ?? '' }), ...(state === 'In the film' ? [h('i', { class: 'compare-tick', 'aria-label': '' })] : []));
    const sub = h('div', { class: 'compare-state', text: state });
    Object.assign(label.style, { left: `${r.x}px`, top: `${r.y + r.h + 12}px`, maxWidth: `${Math.max(r.w, 120)}px` });
    Object.assign(sub.style, { left: `${r.x}px`, top: `${r.y + r.h + 12 + 18}px` });
    kids.push(label, sub);
  }
  const mid = lay.top + lay.height / 2;
  const first = painted[0];
  if (first) {
    const into = stateOf(first.v, ch.part.node) === 'In the film';
    const l = h('i', { class: `compare-line${into ? ' film' : ''}`, 'data-to': first.key });
    Object.assign(l.style, { left: '0px', top: `${mid - (into ? 1 : 0.5)}px`, width: `${Math.max(0, first.x)}px` });
    kids.unshift(l);
  }
  for (let k = 0; k + 1 < painted.length; k++) {
    const a = painted[k];
    const z = painted[k + 1];
    const l = h('i', { class: 'compare-line', 'data-from': a.key, 'data-to': z.key });
    Object.assign(l.style, { left: `${a.x + a.w}px`, top: `${mid - 0.5}px`, width: `${Math.max(0, z.x - a.x - a.w)}px` });
    kids.unshift(l);
  }
  const c = painted[pick];
  if (c) {
    const mark = h('div', { class: 'chapter-mark', 'data-key': c.key }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k })));
    mark.style.transform = `translate(${c.x - 6}px, ${c.y - 6}px)`;
    Object.assign(mark.style, { width: `${c.w + 12}px`, height: `${c.h + 12}px` });
    kids.push(mark);
  }
  if (col) {
    Object.assign(col.style, { top: `${lay.bottom + C.labels + C.under}px`, visibility: '' });
    kids.push(col);
  }
  layer.replaceChildren(...kids);
  return lay;
}
