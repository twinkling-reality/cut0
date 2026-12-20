// What belongs to the whole film and to none of its parts, behind the film's own name in the top line: what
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
    ['The film', premise && h('dd', { text: premise })],
    ['You said', said.length > 0 && h('dd', { class: 'about-said' }, ...said.map((x) => h('p', { 'data-said': x.id, text: x.text })))],
    // A file an address named that belongs to no version (app.js goFile).
    ['File', st.chap.file && h('dd', {}, st.chap.file.url ? h('a', { class: 'reading-download', href: st.chap.file.url, download: '', text: fileName(st.chap.file) }) : h('span', { text: fileName(st.chap.file) }))],
    ['Movie file', movieWords(st.movie) && movieCell(st.movie, on)],
  ].filter(([, cell]) => cell);
}
export function filmName(st, rows, on) {
  if (!rows.length) return h('p', { class: 'frame-title', text: st.title ?? '' });
  return h('button', { class: `frame-title film-name${st.chap.about ? ' on' : ''}`, type: 'button', 'aria-expanded': String(!!st.chap.about), onclick: () => on.about() }, h('span', { text: st.title ?? '' }), h('i', {}));
}
export function drawAbout(top, st, rows, { x, y, w }) {
  let el = top.querySelector(':scope > .film-about');
  if (!st.chap.about || !rows.length) { el?.remove(); return null; }
  const list = h('dl', { class: 'facts-rows' }, ...rows.map(([label, cell]) => h('div', { 'data-row': label }, h('dt', { text: label }), cell)));
  if (!el) { el = h('section', { class: 'film-facts film-about' }); top.append(el); }
  fill(el, [list]);
  Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px` });
  return el;
}
