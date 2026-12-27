// Where everything of the Film page stands, in window pixels: the film's parts as cards of one size, in
// order, in as many rows as make them largest; under the row of the part he opened, its other versions and
// the card of what is known, while the other rows fold to a small picture beside the name, so that the
// whole film stays in view. Nothing here draws.
import { frameOf } from './frame.js';

// A card: the name's strip on top, the picture set in under it. Shares of its width: the strip, how far
// the picture is set in, its corner (a squircle's corner cuts as deep as a round one 0.54 times its size, so 4.3% is 7.9%).
export const CARD = { strip: 0.1, stripLeast: 26, stripMost: 40, inset: 0.016, insetLeast: 3, corner: 0.079, cornerLeast: 10, line: 18 };
// Between cards across, and between their rows; folded rows stand closer. Under a narrow card the name
// takes two lines.
const GAP = { share: 0.125, least: 16, most: 56, rows: 28, folded: 12, narrow: 170 };
// A folded card: how high, for its width.
const FOLD = { share: 0.155, least: 36, most: 48 };
// One more row where it makes the cards wider by as much as can be seen.
const ROWS = { gain: 1.1 };
// Under the open row: the lines, then at least this much for the versions and what is known, then a gap
// to the row after it.
const OPEN = { lines: 36, content: 260, most: 340 };
// The versions: `gap` apart, the card of what is known `beside` them; a step smaller than the parts, as
// long as two lines of words stand under a picture. `known`: what that card needs to be read under them.
const VERS = { gap: 14, beside: 28, facts: 400, factsLeast: 320, share: 0.35, least: 112, reads: 176, step: 0.75, known: 170 };

export const cornerOf = (w) => Math.max(CARD.cornerLeast, CARD.corner * w);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// A card `w` wide whose picture has the shape `a`; `lines` of words in its strip, or their height.
export function cardAt(w, a, words = 0) {
  const inset = Math.max(CARD.insetLeast, CARD.inset * w);
  const strip = Math.max(clamp(CARD.strip * w, CARD.stripLeast, CARD.stripMost), words);
  return { w, inset, strip, pw: w - 2 * inset, ph: (w - 2 * inset) / a, h: strip + (w - 2 * inset) / a + inset };
}
const foldAt = (w) => clamp(FOLD.share * w, FOLD.least, FOLD.most);
// The widest card of shape `a` at most `h` high.
function wideAt(h, a, words) {
  let w = h * a;
  for (let i = 0; i < 8; i++) { const c = cardAt(w, a, words); w = Math.max(1, w + (h - c.h) * a); }
  return w;
}

export function bandOf(W, H) {
  const fr = frameOf(W, H);
  return { fr, line: fr.line, left: fr.left, right: fr.right, top: fr.top, keysTop: fr.barTop, lowEnd: fr.barTop - 16 };
}

// The film at a window W by H, nothing open: `shape` gives a picture's file shape, so that an upright film
// has upright cards; `long` says whether a name needs a second line at a card's width.
export function filmMap(parts, W, H, shape = () => null, long = () => false) {
  const band = bandOf(W, H);
  const room = band.right - band.left;
  const tally = new Map();
  for (const p of parts) { const s = p.pic ? shape(p.pic) : null; if (s > 0) { const k = Math.round(s * 100); tally.set(k, [(tally.get(k)?.[0] ?? 0) + 1, s]); } }
  const a = [...tally.values()].sort((x, y) => y[0] - x[0])[0]?.[1] ?? 16 / 9;
  const n = Math.max(1, parts.length);
  const gapAt = (w) => clamp(GAP.share * w, GAP.least, GAP.most);
  const wordsAt = (w) => (w < GAP.narrow && long(w) ? 2 * CARD.line + 8 : 0);
  const deep = band.lowEnd - band.top;
  // The widest that `rows` of them can be: all of them whole in the window, and with one part open its row
  // whole, the place under it, and the names of the others.
  const tryRows = (rows) => {
    const cols = Math.ceil(n / rows);
    let w = room / cols;
    for (let i = 0; i < 8; i++) w = (room - (cols - 1) * gapAt(w)) / cols;
    const folded = (rows - 1) * foldAt(w) + (rows > 1 ? GAP.rows + (rows - 2) * GAP.folded : 0);
    const high = Math.min((deep - (rows - 1) * GAP.rows) / rows, deep - OPEN.lines - OPEN.content - folded);
    return { rows, cols, w: Math.min(w, wideAt(high, a, wordsAt(w))) };
  };
  let grid = tryRows(1);
  for (let rows = 2; rows <= n; rows++) { const t = tryRows(rows); if (t.w > grid.w * ROWS.gain) grid = t; }
  const c = cardAt(grid.w, a, wordsAt(grid.w));
  // What the cards leave of the width goes between them, as far as a gap may grow.
  const gap = grid.cols > 1 ? clamp((room - grid.cols * c.w) / (grid.cols - 1), GAP.least, GAP.most) : 0;
  const items = parts.map((p, i) => {
    return { key: `part:${p.id}`, it: p.pic ?? { node: null, preview: null }, empty: !p.pic, part: i, row: Math.floor(i / grid.cols), x: band.left + (i % grid.cols) * (c.w + gap), y: 0, w: c.w, h: c.h, folded: false };
  });
  // Folded, its picture is small at the left, as far from the edges as whole, and the name stands beside it.
  const fh = foldAt(c.w);
  const ph = fh - 2 * c.inset;
  const fold = { h: fh, pw: ph * a, ph, name: c.inset + ph * a };
  const map = { items, parts, card: c, fold, gap, rows: grid.rows, cols: grid.cols, band, byKey: new Map(items.map((r) => [r.key, r])) };
  openRow(map, -1);
  return map;
}

// Opens the place under the row of part `i` (-1: none). Of the other rows as few fold as must for that place
// to fit, those after it first and then those before it, the nearest last, so that the opened part stays
// where it was pressed if it can. `low`: that place, its lines over it. `under`: no part is opened, and the
// place is under all of them, for a thing that belongs to none. `need`: how high what stands there is, once it
// is known, so that the rows after it follow at the rows' own distance.
export function openRow(map, i, { under = false, need = Infinity } = {}) {
  const { band, card, rows } = map;
  const at = under ? rows : map.items[i]?.row ?? -1;
  const deep = band.lowEnd - band.top;
  const folded = new Set();
  const high = (k) => (folded.has(k) ? map.fold.h : card.h);
  const gap = (k) => (folded.has(k) && folded.has(k + 1) ? GAP.folded : GAP.rows);
  const filmHigh = () => { let sum = 0; for (let k = 0; k < rows; k++) sum += high(k) + (k < rows - 1 ? gap(k) : 0); return sum; };
  if (at >= 0) for (const k of [...Array.from({ length: Math.max(0, rows - 1 - at) }, (_, j) => rows - 1 - j), ...Array.from({ length: at }, (_, j) => j)]) { if (filmHigh() + OPEN.lines + OPEN.content <= deep) break; folded.add(k); }
  const film = filmHigh();
  const place = at < 0 ? 0 : Math.min(need, OPEN.most, deep - film - OPEN.lines);
  const tops = [];
  let y = band.top;
  for (let k = 0; k < rows; k++) { tops.push(y); y += high(k) + gap(k) + (k === at ? OPEN.lines + place : 0); }
  for (const r of map.items) Object.assign(r, { y: tops[r.row], h: high(r.row), folded: folded.has(r.row) });
  const foot = at < 0 ? null : under ? y - GAP.rows : tops[at] + card.h;
  map.open = at < 0 || under ? -1 : i;
  map.low = at < 0 ? null : { foot, top: foot + OPEN.lines, high: place, end: foot + OPEN.lines + place };
  return map;
}

// All the others of a part that has many, four to a row in the place of the first four: where they scroll,
// and each one's place in that. `at`: what lowAt gave for those of the first row. Where the card of what is known stands under
// them, one row and a piece of the next are seen, so that it is seen too.
export function olderAt(map, at, n) {
  const { places } = at;
  const [first] = places;
  const step = first.h + VERS.gap;
  return { box: { x: first.x, y: map.low.top, w: places[places.length - 1].x + first.w - first.x, h: at.under ? at.over : map.low.high }, high: Math.ceil(n / places.length) * step - VERS.gap,
    places: Array.from({ length: n }, (_, i) => ({ x: places[i % places.length].x - first.x, y: Math.floor(i / places.length) * step, w: first.w, h: first.h })) };
}

// The open part's versions and the card of what is known of the one in hand: the versions stand under
// their part, as near as the margins let them, that card on the side with more room, and on a phone, where there
// is room for one of the two alone, under them. `n` places, of the pictures' shape `a`; `words`: the height of a
// version's words under its picture; `more`: whether rows of others stand under these.
export const firstOf = (map) => (map.band.right - map.band.left < VERS.least + VERS.beside + VERS.factsLeast ? 2 : 4);
export function lowAt(map, n, a, words, { more = false } = {}) {
  const { band, low, card } = map;
  const room = band.right - band.left;
  const facts = clamp(VERS.share * room, VERS.factsLeast, VERS.facts);
  if (n && n * VERS.least + (n - 1) * VERS.gap + VERS.beside + VERS.factsLeast > room) {
    const wide = Math.min((room - (n - 1) * VERS.gap) / n, VERS.reads, card.w, Math.max(VERS.least, wideAt(low.high - VERS.gap - VERS.known, a, words)));
    const c = cardAt(wide, a, words);
    const over = c.h * (more ? 1.4 : 1);
    const y = low.top + over + VERS.gap;
    return { places: Array.from({ length: n }, (_, i) => ({ x: band.left + i * (wide + VERS.gap), y: low.top, w: wide, h: c.h })), card: c, under: true, over,
      facts: { x: band.left, y, w: Math.min(room, VERS.facts), most: Math.max(96, map.band.lowEnd - y) } };
  }
  const free = room - facts - VERS.beside;
  const w = n ? Math.max(VERS.least, Math.min(card.w, Math.max(VERS.reads, VERS.step * card.w), (free - (n - 1) * VERS.gap) / n, wideAt(low.high, a, words))) : 0;
  const c = n ? cardAt(w, a, words) : null;
  const all = n ? n * w + (n - 1) * VERS.gap : 0;
  const p = map.items[map.open];
  const mid = p.x + p.w / 2;
  const left = mid > (band.left + band.right) / 2 && n > 0;
  const x0 = left ? band.left + facts + VERS.beside : band.left;
  const x = n ? clamp(mid - all / 2, x0, Math.max(x0, x0 + free - all)) : 0;
  // With no other version the card of what is known stands under its part itself.
  const known = !n ? clamp(mid - facts / 2, band.left, band.right - facts) : left ? x - VERS.beside - facts : x + all + VERS.beside;
  return { places: Array.from({ length: n }, (_, i) => ({ x: x + i * (w + VERS.gap), y: low.top, w, h: c.h })), card: c, facts: { x: known, y: low.top, w: facts, most: low.high } };
}
