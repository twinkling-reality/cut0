// Everything that happened, a row a day (story-page.js): what is in the story in hand full, the rest pale. As large as the
// box lets the pictures be with all of them there; more than fit, and each day shows its strongest, in their order, and
// says how many more there are, which opens it. The ones an agent looks at now stand out, and get their title on them as it
// is written. The same box shows the clips of one happening once those are asked for.
import { h, fill } from './view.js';

const LABEL = 84;
const CELL = { most: 124, least: 52, across: 6, down: 8 };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// Upright enough that many stand beside each other, and one still sees what is in them.
const high = (w) => Math.round(w * 0.72);

// A day as it is said: "Sun 20 Sep", with its year in place of the weekday where there is more than one.
export function dayWords(day, years = false) {
  const t = day ? Date.parse(`${day}T12:00:00Z`) : NaN;
  if (!Number.isFinite(t)) return 'No Date';
  const d = new Date(t);
  const at = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return years ? `${at} ${String(d.getUTCFullYear()).slice(2)}` : `${WEEK[d.getUTCDay()]} ${at}`;
}
// The happenings by their day, the days and what is in each in their order; what has no date comes last.
export function byDay(happenings) {
  const days = new Map();
  for (const x of happenings) { const d = x.day ?? ''; if (days.has(d)) days.get(d).push(x); else days.set(d, [x]); }
  for (const list of days.values()) list.sort((a, b) => String(a.from ?? '').localeCompare(String(b.from ?? '')));
  return [...days].sort(([a], [b]) => (a === '') - (b === '') || a.localeCompare(b)).map(([day, list]) => ({ day, list }));
}
// What stands of a day where not all of it fits: the `n` that weigh most, in their own order.
export function strongest(list, n, weight) {
  if (list.length <= n) return list;
  const keep = new Set([...list].map((x, i) => ({ x, i, w: weight(x) })).sort((a, b) => b.w - a.w || a.i - b.i).slice(0, n).map((y) => y.x));
  return list.filter((x) => keep.has(x));
}
// How the days lie in a box w by hh: { cw, ch, cols, folded }. All of them open and as large as that can be, else a row for
// each day, else small ones in a box that scrolls.
// `phone`: four beside each other under their day, and the page scrolls.
export function layDays(counts, w, hh, phone = false) {
  if (phone) { const cw = Math.floor((w - 3 * CELL.across) / 4); return { cw, ch: high(cw), cols: 4, folded: true }; }
  const wide = w - LABEL;
  const at = (cw) => ({ cw, ch: high(cw), cols: Math.max(1, Math.floor((wide + CELL.across) / (cw + CELL.across))) });
  const rows = (n, cols) => Math.max(1, Math.ceil(n / cols));
  const tall = (lay, folded) => counts.reduce((s, n) => s + (folded ? 1 : rows(n, lay.cols)) * (lay.ch + CELL.down), 0) - CELL.down;
  for (let cw = CELL.most; cw >= CELL.least; cw -= 2) if (tall(at(cw), false) <= hh) return { ...at(cw), folded: false };
  // A row for each: as many as can be there, and each as large as that lets it be.
  const seen = (lay) => counts.reduce((s, n) => s + (n > lay.cols ? lay.cols - 1 : n), 0) * lay.cw ** 1.5;
  let best = null;
  for (let cw = 76; cw >= CELL.least; cw -= 2) if (tall(at(cw), true) <= hh && (!best || seen(at(cw)) > seen(best))) best = at(cw);
  return { ...(best ?? at(CELL.least + 6)), folded: true };
}

// `picture(key, el, w, hh, x)` puts one in its box, `press(id)` one is pressed, `grab(ev, id)` a press that may become a drag,
// `over(id)` the pointer is on one or on none.
export function createDays({ picture, press, grab = () => {}, over = () => {} }) {
  const el = h('div', { class: 'sp-days scroll-fade' });
  const opened = new Set();
  const marks = () => { el.toggleAttribute('data-scrolled', el.scrollTop > 2); el.toggleAttribute('data-more', el.scrollHeight - el.clientHeight - el.scrollTop > 2); };
  let again = () => {};
  el.addEventListener('scroll', () => { marks(); again(); }, { passive: true });
  el.addEventListener('pointerover', (ev) => over(ev.target.closest?.('[data-happening]')?.dataset.happening ?? null));
  el.addEventListener('pointerleave', () => over(null));
  const inView = (cell) => { const [a, b] = [cell.getBoundingClientRect(), el.getBoundingClientRect()]; return a.bottom > b.top - 60 && a.top < b.bottom + 60; };
  // Pictures only for what is in the box or near it.
  const pictures = (of) => { for (const cell of el.querySelectorAll('.sp-cell')) { const x = of.get(cell.dataset.happening ?? cell.dataset.clip); if (x && inView(cell)) { const pic = cell.querySelector('.sp-pic'); picture(cell.dataset.happening ?? cell.dataset.clip, pic, Number(cell.dataset.w), Number(cell.dataset.h), x); } } };
  // Each picture, and each day, stays the one element through every drawing: none comes in twice, and a press goes on while
  // the page is drawn again.
  const cells = new Map();
  const rows = new Map();
  let used = new Set();
  const attr = (e, name, value) => { if (value == null) e.removeAttribute(name); else if (e.getAttribute(name) !== value) e.setAttribute(name, value); };
  const cellOf = (kind, key, name, size, { on, pale, held, looks = false, is = null, title = null, run }) => {
    const own = `${kind}:${key}`;
    used.add(own);
    let cell = cells.get(own);
    if (!cell) {
      const b = h('button', { type: 'button', [`data-${kind}`]: key, onclick: () => cell.run(key), ...(kind === 'happening' ? { onpointerdown: (ev) => grab(ev, key), ondragstart: (ev) => ev.preventDefault() } : {}) }, h('span', { class: 'sp-mark' }, h('span', { class: 'sp-pic' })));
      cell = { b, mark: b.firstChild, pic: b.firstChild.firstChild };
      cells.set(own, cell);
    }
    cell.run = run;
    const { b, mark, pic } = cell;
    b.className = `sp-cell${on ? ' on' : ''}${pale ? ' pale' : ''}${held ? ' held' : ''}${looks ? ' looks' : ''}`;
    attr(b, 'data-w', String(size.cw));
    attr(b, 'data-h', String(size.ch));
    attr(b, 'aria-label', [name, is?.words, looks ? 'an agent looks at it now' : null].filter(Boolean).join('. '));
    attr(b, 'aria-current', on ? 'true' : null);
    Object.assign(pic.style, { width: `${size.cw}px`, height: `${size.ch}px` });
    fill(mark, [pic, is ? h('span', { class: 'sp-is', 'data-is': is.name, 'aria-hidden': 'true' }, is.icon()) : null, title && size.cw >= 88 ? h('span', { class: 'sp-fresh', 'aria-hidden': 'true', text: title }) : null]);
    return b;
  };
  const drop = (days = new Set()) => { for (const k of cells.keys()) if (!used.has(k)) cells.delete(k); for (const k of rows.keys()) if (!days.has(k)) rows.delete(k); used = new Set(); };
  const rowOf = (day) => {
    if (!rows.has(day)) { const [date, row] = [h('span', { class: 'sp-date' }), h('div', { class: 'sp-row' })]; rows.set(day, { el: h('div', { class: 'sp-day', 'data-day': day, role: 'group' }, date, row), date, row }); }
    return rows.get(day);
  };

  // `full` what is in the story, `fits` what a search found or null, `weight` how much one counts where not all fit, `looks`
  // what an agent looks at now, `fresh` what has just got its title, `mark(id)` what stands on one, or null.
  function draw({ happenings, w, hh, full, hand, fits, weight, titleOf, looks = new Set(), fresh = new Set(), mark = () => null, whole = false }) {
    el.classList.toggle('finds', !!fits);
    const days = byDay(happenings);
    const lay = layDays(days.map((d) => d.list.length), w, hh, whole);
    const years = new Set(days.map((d) => d.day.slice(0, 4)).filter(Boolean)).size > 1;
    Object.assign(el.style, { width: `${w}px`, height: whole ? '' : `${hh}px` });
    el.style.setProperty('--sp-cols', String(lay.cols));
    el.style.setProperty('--sp-cw', `${lay.cw}px`);
    const of = new Map(happenings.map((x) => [x.id, x]));
    fill(el, days.map(({ day, list }) => {
      const tight = lay.folded && list.length > lay.cols;
      const open = !tight || opened.has(day);
      const shown = open ? list : strongest(list, lay.cols - 1, (x) => (x.id === hand ? 1e6 : 0) + (fits?.has(x.id) ? 1e5 : 0) + (looks.has(x.id) || fresh.has(x.id) ? 5e4 : 0) + (full.has(x.id) ? 1e4 : 0) + weight(x));
      const more = (text) => h('button', { class: 'sp-more', type: 'button', 'data-more': day, 'aria-expanded': String(open), style: { height: `${lay.ch}px` }, text, onclick: () => { if (opened.has(day)) opened.delete(day); else opened.add(day); again(); } });
      const line = rowOf(day);
      const words = dayWords(day || null, years);
      attr(line.el, 'aria-label', words);
      line.date.textContent = words;
      line.date.style.height = `${lay.ch}px`;
      fill(line.row, [...shown.map((x) => cellOf('happening', x.id, titleOf(x.id), lay, { on: x.id === hand, pale: fits ? !fits.has(x.id) : !full.has(x.id) && !looks.has(x.id) && !fresh.has(x.id), held: x.held === 'held', looks: looks.has(x.id), is: mark(x.id), title: fresh.has(x.id) ? titleOf(x.id) : null, run: press })),
        tight ? more(open ? 'Fewer' : `${list.length - shown.length} more`) : null]);
      return line.el;
    }), 'days');
    drop(new Set(days.map((d) => d.day)));
    again = () => { pictures(of); if (dirty()) draw(...arguments); };
    pictures(of);
    marks();
    return lay;
  }
  // Which days are open changed since it was drawn.
  let drawnOpen = '';
  const dirty = () => { const now = [...opened].join(); const was = drawnOpen; drawnOpen = now; return now !== was; };

  // The clips of one happening in the same box, `now` the one that stands for it.
  function drawClips({ clips, w, hh, now, hand, run, nameOf, whole = false }) {
    el.classList.remove('finds');
    let cw = 176;
    const cols = () => Math.max(1, Math.floor((w + CELL.across) / (cw + CELL.across)));
    while (cw > 72 && Math.ceil(clips.length / cols()) * (high(cw) + CELL.down) > hh && !whole) cw -= 4;
    if (whole) cw = Math.floor((w - 2 * CELL.across) / 3);
    const lay = { cw, ch: high(cw) };
    Object.assign(el.style, { width: `${w}px`, height: whole ? '' : `${hh}px` });
    const of = new Map(clips.map((c) => [c.asset, c]));
    fill(el, [h('div', { class: 'sp-row sp-clips' }, ...clips.map((c) => cellOf('clip', c.asset, nameOf(c), lay, { on: c.asset === hand, pale: !!c.wrong, now: c.asset === now, run })))], 'clips');
    drop();
    again = () => pictures(of);
    pictures(of);
    marks();
  }
  // The row a happening is in comes into the box.
  function bring(id, calm) {
    const cell = el.querySelector(`[data-happening="${CSS.escape(id ?? '')}"]`);
    if (!cell || el.scrollHeight <= el.clientHeight) return;
    const [a, b] = [cell.getBoundingClientRect(), el.getBoundingClientRect()];
    if (a.top >= b.top + 4 && a.bottom <= b.bottom - 4) return;
    el.scrollBy({ top: a.top - b.top - (b.height - a.height) / 2, behavior: calm ? 'auto' : 'smooth' });
  }
  return { el, draw, drawClips, bring, opened, placeOf: (id) => el.querySelector(`[data-happening="${CSS.escape(id)}"] .sp-pic`)?.getBoundingClientRect() ?? null };
}
