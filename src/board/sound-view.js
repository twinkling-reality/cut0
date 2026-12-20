// The picture of a sound (sound-picture.mjs), drawn: time left to right, pitch low to high, brighter is louder.
// Under it the words where they are said. A cut through a word is an upright line, with the length of the
// word over it: whole up to the cut, dotted where the rest of it is missing.

// A word's name stands at most this far from its place.
const NEAR_PX = 14;
// The levels shown: from this far under the loudest of what is compared, up to it.
const RANGE_DB = 62;
// Quiet to loud: near black, through the colour of the film's line, to the white of a card.
const RAMP = [[0, 13, 17, 26], [0.3, 18, 34, 78], [0.62, 30, 105, 254], [0.84, 150, 190, 255], [1, 255, 255, 255]];
const COLOURS = Array.from({ length: 256 }, (_, i) => {
  const t = i / 255;
  const k = Math.max(1, RAMP.findIndex(([at]) => at >= t));
  const [a, b] = [RAMP[k - 1], RAMP[k]];
  return [1, 2, 3].map((c) => Math.round(a[c] + ((b[c] - a[c]) * (t - a[0])) / (b[0] - a[0])));
});
// Its cells as bytes, and the loudest of them but for the top thousandth: worked out once a picture.
const known = new WeakMap();
function cellsOf(p) {
  if (known.has(p)) return known.get(p);
  const cells = Uint8Array.from(atob(p.levels), (c) => c.charCodeAt(0));
  const count = new Uint32Array(256);
  for (const c of cells) count[c]++;
  let top = 255;
  for (let left = cells.length / 1000; top > 0 && left > 0; top--) left -= count[top];
  const got = { cells, top_db: p.floor_db * (1 - top / 255) };
  known.set(p, got);
  return got;
}

// Draws one into `el`, which holds a canvas and the line that moves. both: the two that are compared, so that
// the same loudness is the same brightness in both; gain: how loud this one is played; word: the word the
// other one is cut in, shown whole here.
export function drawSound(el, got, { w, h, from, to, at, both = [], gain = 1, word = null, asked = false }) {
  const canvas = el.querySelector('canvas');
  const p = got?.picture ?? null;
  const top = Math.max(-90, ...both.map((x) => x?.picture).filter(Boolean).map((x) => cellsOf(x).top_db));
  Object.assign(canvas.style, { width: `${w}px`, height: `${h}px` });
  el.style.setProperty('--high', `${h}px`);
  const key = JSON.stringify([w, h, top, gain, word, asked]);
  if (el.drawn === key && el.of === got) return;
  Object.assign(el, { drawn: key, of: got });
  canvas.width = p?.cols ?? 1;
  canvas.height = p?.rows ?? 1;
  canvas.classList.toggle('there', !!p);
  if (p) paint(canvas.getContext('2d'), p, top, 20 * Math.log10(gain));
  marks(el, got, { w, h, from, to, at, word, asked });
}

function paint(ctx, p, top, gain_db) {
  const { cells } = cellsOf(p);
  const img = ctx.createImageData(p.cols, p.rows);
  const colour = Array.from({ length: 256 }, (_, c) => {
    const db = p.floor_db * (1 - c / 255) + gain_db;
    const t = Math.min(1, Math.max(0, (db - (top - RANGE_DB)) / RANGE_DB));
    return COLOURS[Math.round(255 * t ** 1.35)];
  });
  for (let c = 0; c < p.cols; c++) {
    for (let r = 0; r < p.rows; r++) {
      const i = 4 * ((p.rows - 1 - r) * p.cols + c);
      img.data.set(colour[cells[c * p.rows + r]], i);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function make(cls, text, style) {
  const e = document.createElement('span');
  e.className = cls;
  if (text != null) e.textContent = text;
  Object.assign(e.style, style);
  return e;
}
const bare = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
function marks(el, got, { w, h, from, to, at, word, asked }) {
  for (const old of el.querySelectorAll(':scope > span')) old.remove();
  if (!got) return;
  const x = (t) => ((t - from) / (to - from)) * w;
  const nearest = (xs, time) => [...xs].sort((a, b) => Math.abs(time(a) - at) - Math.abs(time(b) - at))[0] ?? null;
  const cuts = got.cuts ?? [];
  const words = got.words ?? [];
  // The word itself: cut through here, or whole in the other.
  const cut = nearest(cuts.filter((c) => c.word), (c) => c.at_s);
  const span = cut?.word ?? nearest(words.filter((o) => !o.cut && word && bare(o.text) === bare(word)), (o) => o.in_s);
  // The cut it is about: through a word, or the one he was asked of.
  const main = cut ?? (asked ? nearest(cuts, (c) => c.at_s) : null);
  const named = [];
  for (const c of [...cuts].sort((a, b) => (b === main) - (a === main))) {
    el.append(make(`snd-cut${c.word || c === main ? ' through' : ''}`, null, { left: `${x(c.at_s)}px`, height: `${h}px` }));
    // What the line is, beside it: at its right, at the end of the picture at its left, not on another's name.
    const name = el.appendChild(make(`snd-name${c === main ? ' main' : ''}`, 'Cut', { top: '18px' }));
    const wide = name.offsetWidth;
    const left = x(c.at_s) + (x(c.at_s) + 7 + wide > w ? -7 - wide : 7);
    if (left < 0 || named.some((a) => Math.abs(a - left) < wide + 6)) { name.remove(); continue; }
    named.push(left);
    name.style.left = `${left}px`;
  }
  const taken = [];
  const label = (o, cls) => {
    const l = el.appendChild(make(`snd-word${cls}`, o.text, { top: `${h + 4}px` }));
    const wide = l.offsetWidth;
    const left = Math.min(w - wide, Math.max(0, (x(Math.max(from, o.in_s)) + x(Math.min(to, o.out_s))) / 2 - wide / 2));
    // Beside the word that has its place already where that is near enough, else left out.
    const free = (x0) => x0 >= 0 && x0 + wide <= w && !taken.some(([a, b]) => x0 < b + 4 && x0 + wide > a - 4);
    const put = [left, ...taken.flatMap(([a, b]) => [a - 4 - wide, b + 4])].filter((x0) => free(x0) && Math.abs(x0 - left) <= NEAR_PX).sort((a, b) => Math.abs(a - left) - Math.abs(b - left))[0];
    if (put === undefined) { l.remove(); return; }
    taken.push([put, put + wide]);
    l.style.left = `${put}px`;
  };
  if (span) {
    const [a, end] = [x(span.in_s), Math.min(w, x(span.out_s))];
    const said = cut ? x(cut.at_s) : end;
    el.append(make('snd-said', null, { left: `${a}px`, width: `${Math.max(0, said - a)}px` }));
    if (end > said) el.append(make('snd-missing', null, { left: `${said}px`, width: `${end - said}px` }));
    label(span, ' of');
  }
  for (const o of words) if (!span || Math.abs(o.in_s - span.in_s) > 0.03) label(o, '');
  // What else was heard.
  const lines = cuts.map((c) => x(c.at_s));
  // Clear of every line: after the last one it would lie on, or not at all where it has no room there.
  const clear = (left, wide, most) => { for (const l of [...lines].sort((a, b) => a - b)) if (l > left - 3 && l < left + wide + 3) left = l + 7; return left + wide <= most ? left : null; };
  for (const k of got.heard ?? []) {
    const l = el.appendChild(make('snd-heard', k.kind === 'music' ? 'Music' : 'Laughing', { top: `${h - 18}px` }));
    const left = clear(Math.max(0, x(k.in_s)) + 6, l.offsetWidth, Math.min(w, Math.max(x(k.out_s), x(k.in_s) + l.offsetWidth + 20)));
    if (left === null) l.remove(); else l.style.left = `${left}px`;
  }
  const called = el.querySelector('.ln-called');
  if (called) called.style.left = `${clear(10, called.offsetWidth, w) ?? 10}px`;
}
