// One card: a thing's name on the strip on top, what is true of it at the strip's end, and its picture set in
// under it. The film's parts, their versions and his films are all drawn here; its sizes are shares of its width
// (film-layout.js CARD, cardAt), its looks `.card` in chapters.css. And the brackets of the one in hand.
import { h, fill } from './view.js';
import { cardAt, cornerOf } from './film-layout.js';
import { MOVE, OUT } from './motion.js';

const f2 = (v) => Math.round(v * 100) / 100;

// The colour a decoded picture gives its card, as glass takes the colour of what is behind it: the hue of what is
// colourful in the picture. Only the hue comes through: the lightness is held near white, so that a dark shot gives
// no grey and the small words keep 4.5 to 1 on every picture, and the colour is at most as strong as can be read on.
const GLASS = { share: 0.45, most: 0.036, light: 0.945, span: 0.03 };
export function colourOf(img) {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 6;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, 8, 6);
  const d = g.getImageData(0, 0, 8, 6).data;
  return glassOf(Array.from({ length: 48 }, (_, i) => [d[4 * i], d[4 * i + 1], d[4 * i + 2]]));
}
// The same from 48 pixels, eight to a row.
export function glassOf(pixels) {
  // The more colour a pixel has, the more it counts.
  let w = 0;
  const sum = [0, 0, 0];
  for (const p of pixels.map(toLab)) { const k = 0.004 + Math.hypot(p[1], p[2]); w += k; p.forEach((v, i) => { sum[i] += v * k; }); }
  const [L, a, b] = sum.map((v) => v / w);
  const c = Math.hypot(a, b);
  const k = c ? Math.min(GLASS.share, GLASS.most / c) : 0;
  return `rgb(${toRgb([GLASS.light + GLASS.span * L, a * k, b * k]).join(' ')})`;
}
// OKLab (Ottosson 2020), in which the same step looks the same in every hue.
const toLab = (rgb) => {
  const [r, g, b] = rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const toRgb = ([L, a, b]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))));
};
const coloured = (el, c) => { if (c) el.style.setProperty('--hue', c); else el.style.removeProperty('--hue'); };

// A card's words: its name, and at the strip's end `end`, in ink where it `waits` for him.
export const cardWords = (name, end = null, { waits = false, film = false } = {}) => [h('span', { class: 'card-name', text: name ?? '' }), end && h('span', { class: `card-end${waits ? ' waits' : film ? ' film' : ''}`, text: end })];

export const newCard = (key) => h('button', { type: 'button', 'data-key': key }, h('div', { class: 'card-strip' }), h('div', { class: 'item' }));

// Draws a card anew, the same element for as long as its thing is there. `r`: where it stands {x, y, w, h,
// folded}; `size`: cardAt's of its width; `fold`: how a folded one stands; `img`: its picture, null while there
// is none, `tint` its colourOf; `over`: what stands on the picture; `under`: its words stand under the picture; `moves`: it
// goes in one movement from where it was.
export function drawCard(el, { r, size, fold = null, cls = '', words, img = null, over = null, tint = null, under = false, press, about = null, moves = false }) {
  // Whole: the name on the strip over the picture. Folded: a small picture, the name beside it.
  const now = r.folded ? { y: r.y, h: r.h, fold: true, px: size.inset, py: size.inset, pw: fold.pw, ph: fold.ph, name: fold.name, mid: r.h / 2 }
    : { y: r.y, h: r.h, fold: false, px: size.inset, py: under ? size.inset : size.strip, pw: size.pw, ph: size.ph, name: 0, mid: size.strip / 2 };
  const round = r.folded ? Math.min(cornerOf(r.w), r.h * 0.4) : cornerOf(r.w);
  el.className = `card ${cls}${r.folded ? ' folded' : ''}`;
  el.onclick = press;
  if (about) el.setAttribute('aria-label', about); else el.removeAttribute('aria-label');
  const [strip, pic] = el.children;
  Object.assign(el.style, { left: `${f2(r.x)}px`, top: `${f2(r.y)}px`, width: `${f2(r.w)}px`, height: `${f2(r.h)}px`, translate: '' });
  for (const [k, v] of [['--strip', r.folded ? r.h : size.strip], ['--name', now.name], ['--px', now.px], ['--py', now.py], ['--pw', now.pw], ['--ph', now.ph], ['--r', round], ['--ri', Math.max(6, round - size.inset)]]) el.style.setProperty(k, `${f2(v)}px`);
  fill(strip, words);
  coloured(el, img ? tint : null);
  pic.classList.toggle('empty', !img);
  const kids = [img, over].filter(Boolean);
  if (kids.length !== pic.children.length || kids.some((k, i) => pic.children[i] !== k)) pic.replaceChildren(...kids);
  // As a part is opened or closed every card goes in one movement from where it was to where it stands, its
  // picture growing or shrinking with it.
  const was = el._at;
  el._at = now;
  if (el.isConnected && was && moves) {
    const go = (e, from, more = [{}, {}]) => e.animate([{ transform: from, ...more[0] }, { transform: 'none', ...more[1] }], { duration: MOVE.open, easing: OUT });
    if (Math.abs(was.y - r.y) > 1 || was.h !== r.h) go(el, `translateY(${was.y - r.y}px)`, [{ height: `${was.h}px` }, { height: `${r.h}px` }]);
    if (was.fold !== now.fold) {
      go(strip, `translate(${was.name - now.name}px, ${was.mid - now.mid}px)`);
      go(pic, `translate(${was.px - now.px}px, ${was.py - now.py}px) scale(${was.pw / now.pw})`);
    }
  }
  return el;
}

// A card by itself, for a thing that is no part of the film: `picture` an img of class "picture" (its tint is
// read once it is decoded), `w` wide, its picture of the shape `shape`. Its height is cardAt(w, shape).h.
export function cardOf({ key, picture = null, name, end = null, waits = false, shape = 16 / 9, x = 0, y = 0, w, cls = '', press }, el = newCard(key)) {
  const size = cardAt(w, shape);
  const tint = picture?.complete && picture.naturalWidth ? (picture._glass ??= colourOf(picture)) : null;
  if (picture && !tint) picture.addEventListener('load', () => coloured(el, picture._glass ??= colourOf(picture)), { once: true });
  return drawCard(el, { r: { x, y, w, h: size.h }, size, cls, words: cardWords(name, end, { waits }), img: picture, tint, press, about: name });
}

// The brackets around the one in hand, in `parent`, around the box `b` there (null: none is).
export const MARK_OUT = 6;
export function brackets(parent, b, key = '') {
  const mark = parent.querySelector(':scope > .chapter-mark') ?? parent.appendChild(h('div', { class: 'chapter-mark' }, ...['tl', 'tr', 'bl', 'br'].map((x) => h('i', { class: x }))));
  if (!b) { mark.style.display = 'none'; return mark; }
  Object.assign(mark.style, { display: '', transform: `translate(${f2(b.x - MARK_OUT)}px, ${f2(b.y - MARK_OUT)}px)`, width: `${f2(b.w + 2 * MARK_OUT)}px`, height: `${f2(b.h + 2 * MARK_OUT)}px` });
  mark.dataset.key = key;
  return mark;
}
