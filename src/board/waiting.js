// What stands in a view's places while its first read is on its way: from WAIT_MS after it opened, while
// its content is not there, the pictures it will show as the empty picture fill in their squircles and
// its lines of words as bars of the same fill, as high as their letters, at the sizes and places the
// real ones take. Nothing moves and nothing is said. Under WAIT_MS nothing stands in: a later visit,
// whose reads come at once, shows its content as it did. Every view draws them through here.
//
// A view gives where its things stand at a window W by H (`places`): [{ pic: [x, y, w, h] }, { line:
// [x, y, w], label }], in window pixels, a line's y the top of its line of text; `label` for a line in
// the label size.
import { h } from './view.js';
import { pictureCorner } from './picture.js';

export const WAIT_MS = 200;

// In a panel or a page of words: bars where its lines will stand, from WAIT_MS on (board.css), for who listens too.
export const readingLines = (shares = [0.7, 0.45, 0.6]) => h('div', { class: 'wait-lines', role: 'status', 'aria-label': 'Loading' }, ...shares.map((s) => h('i', { style: { width: `${s * 100}%` } })));
// What could not be read says so where it would stand, with the way to try again.
export const notRead = (line, again) => h('div', { class: 'not-read' }, h('p', { role: 'alert', text: line }), again && h('button', { class: 'only-action', type: 'button', text: 'Try Again', onclick: () => again() }));

// A grid of pictures as the views draw theirs: in places `cw` wide and `high` high (square unless said), `gap` apart,
// `rows` rows `pitch` apart from (x, y), each picture wide (16 by 9; `tall` its height over its width) standing on its row's line
// in the middle of its place, with a line in the label size under it `under` lower for each of `names` (their
// widths, shares of the place).
export function picturesIn({ x, y, cols, cw, gap, pitch, rows, under = 6, names = [0.6], tall = 9 / 16, high = cw }) {
  const out = [];
  const ph = Math.round(cw * tall);
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      const px = x + k * (cw + gap);
      const py = y + r * pitch;
      out.push({ pic: [px, py + high - ph, cw, ph] }, ...names.map((s, i) => ({ line: [px + (cw * (1 - s)) / 2, py + high + under + i * 14, cw * s], label: true })));
    }
  }
  return out;
}

export function waiting(host, places, ms = WAIT_MS) {
  const layer = h('div', { class: 'wait', 'aria-hidden': 'true' });
  let shown = false;
  let over = false;
  const draw = () => {
    if (!shown || over) return;
    layer.replaceChildren(...places(innerWidth, innerHeight).map((p) => {
      if (p.pic) {
        const [x, y, w, hh] = p.pic;
        const pic = h('i', { class: 'wait-pic', style: { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` } });
        pic.style.setProperty('--r', `${pictureCorner(w, hh)}px`);
        return pic;
      }
      const [x, y, w] = p.line;
      return h('i', { class: `wait-line${p.label ? ' label' : ''}`, style: { left: `${x}px`, top: `${y}px`, width: `${w}px` } });
    }));
    if (layer.parentNode !== host) host.append(layer);
  };
  const timer = setTimeout(() => { shown = true; draw(); }, ms);
  return {
    // Drawn again at the window's new size.
    draw,
    // The content is there: the stand-ins go, and never come back for this opening.
    done() { over = true; clearTimeout(timer); layer.remove(); },
    shown: () => shown && !over,
  };
}
