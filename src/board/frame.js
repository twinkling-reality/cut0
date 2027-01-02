// One frame for every view: the film, its versions, playing, the agents, the ask, the Library and the
// page without a session. The side margins, the top line and the command row come from here only, so
// changing view changes what is inside the frame and never the frame itself.
import { h, fill, wordsWhole } from './view.js';
import { sayOn } from './live.js';
import { logoEl } from './logo.js';
import { fitTabs } from './tabs.js';

// `side`: the margin's share of the width, never less than `sideLeast` nor more than `sideMost`, for what is wide is there
// to be used; `foot`: from the command row to the window's lower edge.
export const FRAME = { side: 0.025, sideLeast: 16, sideMost: 40, line: 0.05, lineLeast: 44, under: 16, foot: 20, keys: 22 };

// The frame at a window W by H, in window pixels: `left` and `right` are the side margins' inner
// edges, the top line is `keys` tall at `lineTop` inside the `line` band, and the command row is
// `keys` tall at `barTop`, ending at `right`. Content starts at `top`.
export function frameOf(W = innerWidth, H = innerHeight) {
  const side = Math.round(Math.min(FRAME.sideMost, Math.max(FRAME.sideLeast, FRAME.side * W)));
  const line = Math.round(Math.max(FRAME.lineLeast, FRAME.line * H));
  const barTop = H - FRAME.foot - FRAME.keys;
  return { W, H, left: side, right: W - side, line, lineTop: Math.round((line - FRAME.keys) / 2), top: line + FRAME.under, barTop, keys: FRAME.keys };
}

// One command: its key caps, then its word.
export function commandButton(c, run) {
  return h('button', { class: 'frame-command', type: 'button', 'data-command': c.id, onmousedown: (ev) => ev.preventDefault(), onclick: () => run(c.id) },
    ...c.keys.map((k) => h('span', { class: 'frame-key', text: k })), h('span', { class: 'frame-label', text: c.label }));
}

// The command row on `el`, its right end on the frame's right edge. The way out (Esc), when there
// is one, always takes the last slot. `of`: what they act on, where a view has one thing in hand after
// another (view.js fill).
export function frameBar(el, fr, cmds, run, of) {
  const out = (c) => c.keys.includes('Esc');
  el.classList.add('frame-commands');
  fill(el, [...cmds.filter((c) => !out(c)), ...cmds.filter(out)].map((c) => commandButton(c, run)), of);
  Object.assign(el.style, { left: '', bottom: '', right: `${fr.W - fr.right}px`, top: `${fr.barTop}px`, height: `${fr.keys}px` });
  return el;
}

// The views, in the row's order: only those that are in and open (app.js sets them), and what opens
// one: the names in
// one row on the top line's right, the one he is in on a filled bar in the colour that marks where he
// is, the chosen mark's four corners outside the bar; the others plain words; one key cap at each end
// stepping to the neighbour (Q left, E right). Each word keeps the room it needs in the strong weight
// whichever page is current, and the bar and its marks are drawn round it, so no word ever moves. `under`: what
// is in front belongs to that page and is not the page itself, so that its word goes back to it.
// `all`: the pages of All Films, a row of their own while one of them is in front.
// `list` may be a function, where what a film has decides which pages it has.
let rows = () => [[]];
let goView = () => {};
export function setViews(list, go, all = []) { rows = () => [typeof list === 'function' ? list() : list, all]; goView = go; }
export function viewsRow(here, under = false) {
  const both = rows(); const views = both.find((r) => r.some((v) => v.id === here)) ?? both[0];
  if (views.length < 2) return null;
  const at = views.findIndex((v) => v.id === here);
  const step = (d) => { const v = views[at + d]; if (v) goView(v.id); };
  const cap = (k, d) => h('button', { class: 'frame-view-key frame-key', type: 'button', 'data-step': String(d), text: k, onmousedown: (ev) => ev.preventDefault(), onclick: () => step(d) });
  return h('nav', { class: 'frame-views', 'data-here': here, 'aria-label': 'Views' }, cap('Q', -1),
    ...views.map((v) => h('button', { class: `frame-view${v.id === here ? ' here' : ''}`, type: 'button', 'data-view': v.id, 'data-label': v.label, 'aria-current': v.id !== here ? null : under ? 'true' : 'page', onmousedown: (ev) => ev.preventDefault(), onclick: () => { if (v.id !== here || under) goView(v.id); }, text: v.label })),
    cap('E', 1),
    // The bar and its mark, out of the row's flow, placed on the word he is on (board.css).
    at < 0 ? null : h('i', { class: 'frame-view-bar', 'aria-hidden': 'true' }),
    at < 0 ? null : h('i', { class: 'frame-view-mark', 'aria-hidden': 'true' }, h('i', { class: 'tl' }), h('i', { class: 'tr' }), h('i', { class: 'bl' }), h('i', { class: 'br' })));
}
// What a film has decides which pages it has, so a row that stands is drawn again once that changed, on every page that is open.
export function viewsChanged() {
  for (const was of document.querySelectorAll('.frame-views')) {
    const now = viewsRow(was.dataset.here, was.querySelector('.frame-view.here')?.getAttribute('aria-current') === 'true');
    if (now) was.replaceWith(now);
  }
}
// Q and E step along the row from the view in front (the last row in the page that is not going),
// whatever view takes the other keys; not while typing.
if (typeof addEventListener === 'function') addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
  const k = ev.key.toLowerCase();
  if ((k !== 'q' && k !== 'e') || ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement || ev.target?.isContentEditable) return;
  const row = [...document.querySelectorAll('.frame-views')].filter((r) => !r.closest('.leaving')).at(-1);
  if (!row) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  row.querySelector(`.frame-view-key[data-step="${k === 'q' ? -1 : 1}"]`)?.click();
}, true);

// What stands at the right end of every top line, after the views: the one button (one-place.js).
let corner = () => null;
export function setCorner(f) { corner = f; }

// The film's name, the first thing on every top line: the same button everywhere, with what is known of the film behind it
// (film-about.js), in its tab beside the other films that are open (tabs.js), once the page has said so (app.js).
let named = (title) => h('span', { class: 'frame-title', text: title });
export function setName(f) { named = f; }
export const filmTitle = (title) => named(title ?? '');

// The top line on `el`: on the left what is shown, the film's name first; on the right the row of
// views (none on the page without a session) and the one button. `stays`: a button after what is shown
// that never gives way to the room the line runs out of.
export function frameLine(el, fr, left, door = null, stays = null) {
  el.classList.add('frame-line');
  const [name, ...more] = left;
  const tabs = name?.classList?.contains('tabs') ? name : null;
  // What a page says beside the name stands after the tabs, so that no tab grows or moves when it comes.
  fill(el, [sayBeside(h('div', { class: 'frame-line-left' }, ...(tabs ? [tabs, h('div', { class: 'frame-beside' }, ...more)] : left))), stays, door, corner()]);
  Object.assign(el.style, { left: `${fr.left}px`, top: `${fr.lineTop}px`, width: `${fr.right - fr.left}px`, height: `${fr.keys}px` });
  if (tabs) fitTabs();
  // From the line to the sheet: the tab in front reaches down to it (tabs.css).
  el.style.setProperty('--to-sheet', `${fr.line - fr.lineTop - fr.keys}px`);
  return el;
}

// What is wrong with cut0 itself (live.js): a few words beside the film's name, in place of the count
// that stands there, on every top line of the page for as long as it is so. `parts`: each the words,
// { text, fault } for what is in the fault colour, or { text, run } for a button; null when nothing is.
let beside = null;
sayOn((parts) => {
  beside = parts;
  for (const left of document.querySelectorAll('.frame-line-left')) sayBeside(left);
});
function sayBeside(left) {
  const at = left.querySelector(':scope > .frame-beside') ?? left;
  at.querySelector(':scope > .frame-said')?.remove();
  const on = !!beside && !!left.querySelector('.frame-title');
  at.classList.toggle('says', on);
  if (on) at.append(h('span', { class: 'frame-said' }, ...beside.flatMap((x, i) => [i ? ' ' : '', x.fault ? h('span', { class: 'frame-fault', text: x.text }) : x.run ? h('button', { class: 'frame-act', type: 'button', text: x.text, onmousedown: (ev) => ev.preventDefault(), onclick: () => x.run() }) : x])));
  return left;
}

// A page that only holds a message, the same each time (board.css .only; starting-page.mjs and the page
// for an address cut0 does not have draw the same one without a script): cut0's name, one line large, at
// most one quiet line under it (`strong`: the word in it to look at), and one button where there is
// something to press. `more` is a second way, said quietly under the button. `copy` is a line for Terminal:
// the button copies it, and it is shown only to who asks to see it, since it is long and says nothing to most. `runs`: cut0 goes on by itself from here, so its name stands large in the middle and runs.
export function message({ title, line = null, strong = null, copy = null, action = null, more = null, runs = false }) {
  const way = (cls, a) => a && h('button', { class: cls, type: 'button', text: a.label, onclick: () => a.onClick() });
  const [before, after] = strong ? line.split(strong) : [line];
  const copies = async (ev) => {
    const b = ev.currentTarget;
    try { await navigator.clipboard.writeText(copy); b.textContent = 'Copied'; } catch { shows(true); getSelection().selectAllChildren(command); }
  };
  const command = copy && h('p', { class: 'only-copy', id: 'only-command', hidden: true }, ...wordsWhole(copy));
  const seen = copy && h('button', { class: 'only-more only-see', type: 'button', 'aria-controls': 'only-command', onclick: () => shows(command.hidden) });
  const shows = (on) => { command.hidden = !on; seen.textContent = on ? 'Hide Command' : 'Show Command'; seen.setAttribute('aria-expanded', String(on)); };
  if (copy) shows(false);
  return h('section', { class: `only${runs ? ' waits' : ''}` }, ...(runs ? [logoEl(), h('p', { class: 'only-tip' })] : [h('img', { class: 'only-name', src: '/name.svg', alt: 'cut0' })]), h('h1', { class: 'only-title', text: title }),
    line ? h('p', { class: 'only-line' }, before, strong && h('b', { text: strong }), after) : null,
    copy ? h('button', { class: 'only-action', type: 'button', text: 'Copy Command', onclick: copies }) : way('only-action', action), way('only-more', more), seen, command);
}
// It alone on the page. Where the film is known (`film`, its name) the top line is the film's, with the
// row of views, as in every view: they are the way on. The same page again stays as it is, with what its
// button says of the press.
export function only(root, { film = null, action = null, more = null, ...said }) {
  const is = JSON.stringify([said, action?.label, more?.label, film, film === null ? null : [innerWidth, innerHeight]]);
  if (root.querySelector(':scope > .only')?.is === is) return;
  const el = message({ ...said, action, more });
  el.is = is;
  fill(root, [...(film === null ? [] : [frameLine(h('div', {}), frameOf(), [h('p', { class: 'frame-title', text: film })], viewsRow('film'))]), el], said.title);
}
if (typeof addEventListener === 'function') addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' || ev.metaKey || ev.ctrlKey || ev.altKey || ev.target instanceof HTMLInputElement || ev.target instanceof HTMLButtonElement) return;
  const b = [...document.querySelectorAll('.only-action')].at(-1);
  if (b) { ev.preventDefault(); b.click(); }
});
