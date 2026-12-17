
const NS = 'http://www.w3.org/2000/svg';
const PATHS = {
  chevron: 'M4 6l4 4 4-4',
  close: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  up: 'M8 13V3.5M4 7.5l4-4 4 4',
  stop: 'M5 5h6v6H5z',
  play: 'M5.5 3.8v8.4L12 8z',
  pause: 'M5.5 4v8M10.5 4v8',
  check: 'M3.5 8.5l3 3 6-7',
  search: 'M7 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10zM10.6 10.6L14 14',
  plus: 'M8 3v10M3 8h10',
};
export function icon(name) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'glass-icon');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', PATHS[name] ?? '');
  svg.append(p);
  return svg;
}

export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(typeof c === 'string' ? document.createTextNode(c) : c);
  return e;
}

export const textButton = (words, onclick, ico = null) => h('button', { class: 'glass-text', type: 'button', onclick }, ico ? icon(ico) : null, h('span', { text: words }));
export const filledButton = (words, onclick) => h('button', { class: 'glass-filled', type: 'button', onclick }, words);

export function dropdown(chip, menu, { up = false } = {}) {
  const wrap = h('div', { class: 'glass-drop' }, chip, menu);
  menu.classList.add('glass-menu');
  menu.hidden = true;
  if (up) menu.classList.add('up');
  chip.classList.add('glass-chip');
  chip.setAttribute('aria-haspopup', 'menu');
  chip.setAttribute('aria-expanded', 'false');
  const set = (open) => { menu.hidden = !open; chip.setAttribute('aria-expanded', String(open)); };
  chip.addEventListener('click', (ev) => { ev.stopPropagation(); set(menu.hidden); });
  menu.addEventListener('click', () => set(false));
  document.addEventListener('pointerdown', (ev) => { if (!wrap.contains(ev.target)) set(false); }, true);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !menu.hidden) { ev.stopPropagation(); set(false); chip.focus(); } }, true);
  return { el: wrap, open: () => set(true), close: () => set(false) };
}

export function slab(word, { count = null, folded = false, onfold = null } = {}, ...kids) {
  const body = h('div', { class: 'glass-slab' }, ...kids);
  body.hidden = folded;
  const head = h('button', { class: 'glass-slab-head', type: 'button', 'aria-expanded': String(!folded), onclick: () => { body.hidden = !body.hidden; head.setAttribute('aria-expanded', String(!body.hidden)); onfold?.(body.hidden); } },
    h('span', { class: 'glass-section', text: word }), count != null ? h('span', { class: 'glass-label', text: String(count) }) : null, icon('chevron'));
  return h('section', { class: 'glass-group' }, head, body);
}

export const figure = (label, value) => h('div', { class: 'glass-figure' }, h('span', { class: 'glass-label', text: label }), h('span', { class: 'glass-value', text: value }));

const RIM = 14;
const BEND = 36;
export function liquidEdge(el, id) {
  const chromium = !!window.chrome && CSS.supports('backdrop-filter', 'url(#a)');
  if (!chromium) return;
  let svg = document.getElementById('glass-edges');
  if (!svg) {
    svg = document.createElementNS(NS, 'svg');
    svg.id = 'glass-edges';
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden');
    svg.append(document.createElementNS(NS, 'defs'));
    document.body.append(svg);
  }
  const f = document.createElementNS(NS, 'filter');
  f.id = id;
  for (const [k, v] of Object.entries({ filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB', x: 0, y: 0 })) f.setAttribute(k, v);
  const img = document.createElementNS(NS, 'feImage');
  img.setAttribute('result', 'map');
  img.setAttribute('preserveAspectRatio', 'none');
  const move = document.createElementNS(NS, 'feDisplacementMap');
  for (const [k, v] of Object.entries({ in: 'SourceGraphic', in2: 'map', scale: BEND, xChannelSelector: 'R', yChannelSelector: 'G' })) move.setAttribute(k, v);
  f.append(img, move);
  svg.firstChild.append(f);
  let size = '';
  const make = () => {
    const r = el.getBoundingClientRect();
    const w = Math.round(r.width); const hgt = Math.round(r.height);
    if (!w || !hgt || `${w}x${hgt}` === size) return;
    size = `${w}x${hgt}`;
    const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, hgt / 2, w / 2);
    const c = document.createElement('canvas');
    c.width = w; c.height = hgt;
    const g = c.getContext('2d');
    const data = g.createImageData(w, hgt);
    const sd = (x, y) => {
      const qx = Math.abs(x - w / 2) - (w / 2 - radius); const qy = Math.abs(y - hgt / 2) - (hgt / 2 - radius);
      return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - radius;
    };
    for (let y = 0; y < hgt; y++) {
      for (let x = 0; x < w; x++) {
        const px = x + 0.5; const py = y + 0.5;
        const d = -sd(px, py);
        let dx = 0; let dy = 0;
        if (d < RIM) {
          const nx = sd(px + 1, py) - sd(px - 1, py); const ny = sd(px, py + 1) - sd(px, py - 1);
          const n = Math.hypot(nx, ny) || 1;
          const m = (1 - Math.max(d, 0) / RIM) ** 2;
          dx = (-nx / n) * m; dy = (-ny / n) * m;
        }
        const o = (y * w + x) * 4;
        data.data[o] = Math.round(128 + dx * 127); data.data[o + 1] = Math.round(128 + dy * 127); data.data[o + 2] = 128; data.data[o + 3] = 255;
      }
    }
    g.putImageData(data, 0, 0);
    for (const [k, v] of [['width', w], ['height', hgt]]) { f.setAttribute(k, v); img.setAttribute(k, v); }
    img.setAttribute('href', c.toDataURL());
  };
  el.classList.add('glass-liquid');
  el.style.setProperty('--edge', `url(#${id})`);
  new ResizeObserver(make).observe(el);
  make();
}
