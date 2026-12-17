import { h, NEAR } from './view.js';

const box = (cam, b) => ({ x: (b.x - cam.x) * cam.k, y: (b.y - cam.y) * cam.k, w: b.w * cam.k, h: b.h * cam.k });
const near = (r, W, H) => r.x + r.w > -W * NEAR && r.x < W * (1 + NEAR) && r.y + r.h > -H * NEAR && r.y < H * (1 + NEAR);

export function previewOf(it) {
  const n = it.node;
  return it.preview ?? n?.versions.find((x) => x.id === n.playing)?.preview ?? n?.preview ?? null;
}

export function renderPictures(root, st, on) {
  const W = innerWidth;
  const H = innerHeight;
  const { cam } = st;
  let top = root.querySelector(':scope > .plane');
  if (!top) {
    top = h('div', { class: 'plane', onpointerdown: on.panStart, onwheel: on.wheel });
    root.replaceChildren(top);
  }
  const world = top.querySelector(':scope > .world') ?? top.appendChild(h('div', { class: 'world' }));
  const layer = world.querySelector(':scope > .items') ?? world.appendChild(h('div', { class: 'items' }));
  const cams = [cam, st.cover].filter(Boolean);
  const keep = new Set();
  for (const r of st.row.items) {
    const key = `pic:${r.key}`;
    keep.add(key);
    let el = st.media.get(key);
    const seen = cams.some((c) => near(box(c, r), W, H));
    if (!seen) { if (el && el.style.display !== 'none') el.style.display = 'none'; continue; }
    if (!el) {
      el = h('div', { class: 'item', 'data-key': r.key });
      st.media.set(key, el);
    }
    const b = box(cam, r);
    Object.assign(el.style, { display: '', left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    const img = still(st, r);
    if (img && el.firstChild !== img) el.replaceChildren(img);
    else if (!img && el.firstChild) el.replaceChildren();
    if (el.parentNode !== layer) layer.append(el);
  }
  for (const [k, el] of st.media) if (k.startsWith('pic:') && !keep.has(k)) { el.remove(); st.media.delete(k); }
  world.style.transform = '';
  st.camR = { ...cam };
  for (const el of [...top.children]) if (el !== world) el.remove();
}

// Solid black bars inside a still (an upright phone clip in a wide frame), found once per picture on
// a small canvas: columns at the left and right, or rows at the top and bottom, near black on every
// sampled pixel and flat, alike on both sides within a few pixels and at least 4% of the width or
// height, round an inside that is not dark. The picture inside them as fractions cut from each side
// (and as a CSS inset), else null: a picture that is simply dark is left whole.
const trims = new Map();
const SAMPLE = 160;
export function trimOf(img) {
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  if (!iw || !ih) return null;
  const w = Math.min(SAMPLE, iw);
  const hh = Math.max(1, Math.round((w * ih) / iw));
  let d;
  try {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = hh;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, w, hh);
    d = g.getImageData(0, 0, w, hh).data;
  } catch { return null; }
  const at = (x, y) => { const i = (y * w + x) * 4; return Math.max(d[i], d[i + 1], d[i + 2]); };
  const flat = (n, get) => { let lo = 255; let hi = 0; for (let k = 0; k < n; k++) { const v = get(k); if (v < lo) lo = v; if (v > hi) hi = v; } return hi <= 24 && hi - lo <= 8; };
  const colBar = (x) => flat(hh, (y) => at(x, y));
  const rowBar = (y) => flat(w, (x) => at(x, y));
  let l = 0; while (l < w / 2 && colBar(l)) l++;
  let r = 0; while (r < w / 2 && colBar(w - 1 - r)) r++;
  let t = 0; while (t < hh / 2 && rowBar(t)) t++;
  let b = 0; while (b < hh / 2 && rowBar(hh - 1 - b)) b++;
  const pair = (a, z, n) => (Math.min(a, z) >= 0.04 * n && Math.abs(a - z) <= Math.max(2, 0.02 * n) ? [a + 1, z + 1] : [0, 0]);
  [l, r] = pair(l, r, w);
  [t, b] = pair(t, b, hh);
  if ((!l && !t) || l + r >= w || t + b >= hh) return null;
  let hi = 0;
  for (let y = t; y < hh - b; y++) for (let x = l; x < w - r; x++) hi = Math.max(hi, at(x, y));
  if (hi <= 40) return null;
  const pc = (v, n) => `${((100 * v) / n).toFixed(2)}%`;
  return { t: t / hh, r: r / w, b: b / hh, l: l / w, css: `inset(${pc(t, hh)} ${pc(r, w)} ${pc(b, hh)} ${pc(l, w)})` };
}

export function still(st, r) {
  const p = previewOf(r.it);
  const url = p?.id ? st.stills.get(p.id)?.url ?? null : null;
  if (!url) return null;
  const path = url.split('?')[0];
  const key = `still:${r.key}`;
  let img = st.media.get(key);
  if (!img || img.dataset.path !== path) {
    const was = img?._ready ? img : null;
    img = h('img', { class: 'picture whole', alt: '', decoding: 'async', draggable: 'false' });
    img.dataset.path = path;
    img.src = url;
    img._ready = false;
    st.media.set(key, img);
    const mine = img;
    const ready = () => {
      if (st.media.get(key) !== mine) return;
      if (!trims.has(path)) trims.set(path, trimOf(mine));
      const cut = trims.get(path);
      if (cut) {
        mine.style.setProperty('object-view-box', cut.css);
        mine.dataset.trim = cut.css;
        const a = (mine.naturalWidth * (1 - cut.l - cut.r)) / (mine.naturalHeight * (1 - cut.t - cut.b));
        const P = 16 / 9;
        mine.classList.add('shaped');
        const [fw, fh] = a < P ? [a / P, 1] : [1, P / a];
        Object.assign(mine.style, { width: `${100 * fw}%`, height: `${100 * fh}%` });
        mine.style.setProperty('--fw', String(fw));
        mine.style.setProperty('--fh', String(fh));
      }
      mine._ready = true;
      const el = st.media.get(`pic:${r.key}`);
      const now = st.row.byKey.get(r.key);
      if (el && now && el.firstChild !== mine && (!el.firstChild || el.firstChild === was)) el.replaceChildren(mine);
    };
    mine.decode().then(ready, () => {});
    return was;
  }
  return img._ready ? img : null;
}
