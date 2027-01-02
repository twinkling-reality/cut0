// What belongs to the whole film and to none of its parts, behind the film's own name in the top line: what
// the film is, what he said of it, and its movie file. One card, opened by a press on the name, and under it
// all his films (films.js).
import { h, fill } from './view.js';
import { movieCell, movieWords } from './movie.js';
import { saidOfFilm } from './said.js';

const SAID = 3;
const premiseOf = (p) => (typeof p === 'string' ? p : typeof p?.text === 'string' ? p.text : null);

export const fileName = (f) => (/\.[a-z]\w{1,5}$/i.test(f.name) ? f.name : `${f.name}.fcpxml`);

// Its rows, only those with something to say: [label, the cell].
export function aboutRows(st, placed, on) {
  const premise = premiseOf(st.explain?.film?.premise);
  const said = saidOfFilm(st.sayings ?? [], { placed }).slice(0, SAID);
  return [
    ['Film', premise && h('dd', { text: premise })],
    ['You Said', said.length > 0 && h('dd', { class: 'about-said' }, ...said.map((x) => h('p', { 'data-said': x.id, text: x.text })))],
    // A file an address named that belongs to no version (app.js goFile).
    ['File', st.chap.file && h('dd', {}, st.chap.file.url ? h('a', { class: 'reading-download', href: st.chap.file.url, download: '', text: fileName(st.chap.file) }) : h('span', { text: fileName(st.chap.file) }))],
    ['Movie File', movieWords(st.movie) && movieCell(st.movie, on)],
  ].filter(([, cell]) => cell);
}
// The name in the top line: a button while there is something behind it. Pressed, it takes no keys, as every other
// button of the top line: Return goes on being the film's once what is behind it is closed.
export function filmName(st, rows, on) {
  if (!rows.length && !on.films) return h('p', { class: 'frame-title', text: st.title ?? '' });
  return h('button', { class: `frame-title film-name${st.chap.about ? ' on' : ''}`, type: 'button', 'aria-expanded': String(!!st.chap.about), onmousedown: (ev) => ev.preventDefault(), onclick: () => on.about() }, h('span', { text: st.title ?? '' }), h('i', {}));
}
export function drawAbout(top, st, rows, { x, y, w, most = null }) {
  let el = top.querySelector(':scope > .film-about');
  if (!st.chap.about || !rows.length) { el?.remove(); return null; }
  const list = h('dl', { class: 'facts-rows' }, ...rows.map(([label, cell]) => h('div', { 'data-row': label }, h('dt', { text: label }), cell)));
  if (!el) { el = h('section', { class: 'film-facts film-about' }); top.append(el); }
  fill(el, [list]);
  Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, maxHeight: most == null ? '' : `${Math.round(most)}px` });
  el.classList.toggle('scrolls', most != null && el.scrollHeight > el.clientHeight + 1);
  return el;
}
// That card, and under it his films, which keep the room they need.
const BETWEEN = 20;
export function drawBehind(top, st, rows, on, band) {
  const open = !!st.chap.about;
  const room = band.lowEnd - band.top;
  // Under All Films (tabs.js) nothing is said of one of them.
  const about = drawAbout(top, st, st.chap.about === 'films' ? [] : rows, { x: band.left, y: band.top, w: Math.min(432, band.right - band.left), most: on.films ? Math.max(96, room - on.films.high(band) - BETWEEN) : null });
  return [about, on.films?.draw(top, open, { band, y: band.top + (about ? about.offsetHeight + BETWEEN : 0) })];
}
