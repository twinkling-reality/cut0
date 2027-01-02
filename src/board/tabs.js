// The films that are open, as tabs at the left of every top line: first All Films, then each open film with a small
// picture and its name, and at the end the way to a new one. The one in front is one piece with the sheet under it
// (tabs.css). A film is open in one tab only. Which are open, and which of them stand first for good (the star), is kept
// in this browser, so they are there after a restart. Which page of a film they were on is kept while the page is there:
// they are on it again when they come back. On a phone there is no room for them: the film's name stands alone, with all
// films behind it.
import { h, fill } from './view.js';
import { icon } from './icons.js';

const KEPT = 'cut0.tabs';
export const PHONE = 720;
export const hasTabs = () => innerWidth > PHONE;

// What gives way where there is no room for all of it, one after the other, each with how much of a name behind has to be left so that it does:
// what the films do, and what the name in front has over the length of the others, the words at All Films, all names behind, the star and the
// cross in front with the end of its name. After that the last tabs stand in one press that leads to All Films, never the one in front, and
// where even that has no room, the way to a new film goes, which is in All Films too.
const WAYS = [[[], Infinity], [['calm'], 50], [['calm', 'small'], 34], [['calm', 'bare'], 0], [['calm', 'small', 'bare'], 0], [['calm', 'small', 'bare', 'tight'], 0]];
const MOST_NAME = 180; // as in tabs.css
function fit(nav) {
  const more = nav.querySelector(':scope > .tab-more');
  const behind = [...nav.querySelectorAll(':scope > .tab:not(.on, .tab-all)')];
  for (const t of behind) t.hidden = false;
  more.hidden = true;
  const over = () => nav.lastElementChild.getBoundingClientRect().right > nav.getBoundingClientRect().right + 1;
  const cut = (t, least) => { const n = t.querySelector('.tab-name'); return n.clientWidth < Math.min(n.scrollWidth, MOST_NAME, least) - 1; };
  for (const [way, least] of WAYS) {
    for (const c of ['calm', 'small', 'bare', 'tight', 'least']) nav.classList.toggle(c, way.includes(c));
    if (!over() && !behind.some((t) => cut(t, least))) return;
  }
  for (let n = 1; over() && behind.length; n++) { behind.pop().hidden = true; more.hidden = false; more.textContent = `${n} More`; }
  nav.classList.toggle('least', over());
}
// As soon as what is drawn now stands on the page, before it is seen.
let fits = false;
export function fitTabs() {
  if (fits) return;
  fits = true;
  queueMicrotask(() => { fits = false; for (const nav of document.querySelectorAll('.tabs')) fit(nav); });
}

const read = () => {
  try { return (JSON.parse(localStorage.getItem(KEPT)) ?? []).filter((t) => typeof t?.id === 'string').map(({ id, first }) => ({ id, ...(first ? { first: true } : {}) })); } catch { return []; }
};

// `list()`: their films as last read (films.js), `still(film)` the address of its picture, null while there is none. `here()`: what is
// in front, { id, title, all, fresh, coming }: the film that is open, whether All Films is in front of it, whether a new film is. coming: it is
// on its way, and what is drawn meanwhile is still the one before it.
// What a press does: `go(id)`, null for the new film that was begun, `all()`, `begin()` a new film, `leave()` the one begun.
// `soon(id)`: the pointer is on a tab, so its film is likely next. `name(title)`: the film's name as it stands in the tab in front.
export function createTabs({ list, still, here, go, all, begin, leave, name: nameOf, soon = () => {} }) {
  let open = read();
  const pages = new Map();
  const keep = () => { try { localStorage.setItem(KEPT, JSON.stringify(open)); } catch { /* they are there until the page is closed */ } };
  // Those that stand first, then the others, each as they were opened.
  const order = () => { open = [...open.filter((t) => t.first), ...open.filter((t) => !t.first)]; };
  const quiet = (ev) => ev.preventDefault();

  function opened(id) {
    if (!id || open.some((t) => t.id === id)) return;
    open.push({ id });
    keep();
  }
  function first(id) {
    open = open.map((t) => (t.id !== id ? t : t.first ? { id } : { id, first: true }));
    order();
    keep();
    refresh();
  }
  // The one at its right takes its place, else the one at its left, else All Films.
  function close(id) {
    const i = open.findIndex((t) => t.id === id);
    if (i < 0) return;
    open.splice(i, 1);
    pages.delete(id);
    keep();
    const me = here();
    const next = open[i] ?? open[i - 1];
    if (me.id === id && !me.all && !me.fresh) { if (next) go(next.id); else all(); }
    refresh();
  }

  // A tab that comes to the front changes its width, and the tabs beside it move: the second press of a double one is not meant for what is under
  // the pointer by then, be it its star, its cross or another tab.
  let came = -Infinity;
  const meant = (ev, does) => { ev.stopPropagation(); if (ev.detail < 2 || performance.now() - came > 600) does(); };
  const goTo = (ev, id) => meant(ev, () => { came = performance.now(); go(id); });
  const closes = (title, does) => h('button', { class: 'tab-close', type: 'button', tabindex: '-1', 'aria-label': `Close ${title}`, title: 'Close', onmousedown: quiet, onclick: (ev) => meant(ev, does) }, icon('remove'));
  const pictureOf = (src) => h('span', { class: `tab-pic${src ? '' : ' none'}` }, src ? h('img', { src, alt: '', draggable: 'false' }) : null);
  // What a film does while they are in another: an agent works in it, or something in it waits for them.
  const stateOf = (f) => h('span', { class: `tab-state${f?.waits ? ' waits' : ''}`, text: f?.waits ? 'asks you' : f?.working ? `${f.working} working` : '' });
  const nameOn = (title) => h('span', { class: 'tab-name', 'data-name': title, text: title });

  function kids(name, me = here()) {
    const known = new Map(list().map((f) => [f.id, f]));
    const tabs = open.map((t) => {
      const f = known.get(t.id);
      const title = (t.id === me.id ? me.title : null) ?? f?.title ?? '';
      const pic = pictureOf(f ? still(f) : null);
      if (t.id === me.id && !me.all && !me.fresh) {
        return h('div', { class: 'tab on', 'data-tab': t.id, 'aria-current': 'page' }, pic, h('div', { class: 'tab-in' }, name),
          h('button', { class: 'tab-star', type: 'button', 'aria-pressed': String(!!t.first), 'aria-label': 'Keep First', title: 'Keep First', onmousedown: quiet, onclick: (ev) => meant(ev, () => first(t.id)) }, icon('star')),
          t.first ? null : closes(title, () => close(t.id)));
      }
      const says = [title, f?.working && `${f.working} working`, f?.waits && 'something waits for you'].filter(Boolean).join(', ');
      return h('div', { class: `tab${t.first ? ' first' : ''}`, 'data-tab': t.id }, h('button', { class: 'tab-go', type: 'button', 'aria-label': says, title, onmousedown: quiet, onpointerenter: () => soon(t.id), onclick: (ev) => goTo(ev, t.id), onauxclick: (ev) => { if (ev.button === 1) close(t.id); } },
        pic, nameOn(title), stateOf(f)), t.first ? null : closes(title, () => close(t.id)));
    });
    return [
      h('div', { class: `tab tab-all${me.all ? ' on' : ''}`, 'data-tab': 'all', 'aria-current': me.all ? 'page' : null }, h('button', { class: `tab-go${me.all ? ' frame-title' : ''}`, type: 'button', 'aria-label': 'All Films', title: 'All Films', onmousedown: quiet, onclick: () => { if (!here().all) all(); } }, icon('films'), nameOn('All Films'))),
      ...tabs,
      !me.fresh ? null : me.all ? h('div', { class: 'tab', 'data-tab': 'new' }, h('button', { class: 'tab-go', type: 'button', onmousedown: quiet, onclick: () => go(null) }, pictureOf(null), nameOn('New Film')))
        : h('div', { class: 'tab on', 'data-tab': 'new', 'aria-current': 'page' }, pictureOf(null), h('div', { class: 'tab-in' }, h('p', { class: 'frame-title', text: 'New Film' })), closes('New Film', leave)),
      h('button', { class: 'tab-more', type: 'button', hidden: true, title: 'All Films', onmousedown: quiet, onclick: () => all() }),
      h('button', { class: 'tab-new', type: 'button', 'aria-label': 'New Film', title: 'New Film', onmousedown: quiet, onclick: () => { if (!here().fresh) begin(); } }, icon('add')),
    ];
  }

  // For a top line: the tabs, `name` being that of the film in front; on a phone that name alone.
  const draw = (name) => { const me = here(); return hasTabs() ? fill(h('nav', { class: 'tabs', 'aria-label': 'Open Films' }), kids(me.coming ? nameOf(me.title) : name, me)) : name; };
  // Something is known anew of a film: every top line on the page has it. What the page put beside the name stays, and the keys on it. A page
  // that waits behind All Films (app.js) has its film in front still.
  function refresh() {
    for (const nav of document.querySelectorAll('.tabs')) {
      const me = nav.closest('[data-behind]') ? { ...here(), all: false, fresh: false } : here();
      const was = nav.querySelector(`:scope > .tab.on[data-tab="${CSS.escape(me.id ?? '')}"]`);
      const own = was?.querySelector(':scope > .tab-in');
      fill(nav, kids(nameOf(me.title ?? ''), me).map((k) => {
        if (!own || k?.dataset?.tab !== me.id || !k.classList.contains('on')) return k;
        fill(was, [...k.children].map((x) => (x.classList.contains('tab-in') ? own : x)));
        return was;
      }));
    }
    fitTabs();
  }
  return {
    draw, refresh, opened, close,
    has: (id) => open.some((t) => t.id === id),
    ids: () => open.map((t) => t.id),
    // The page of a film they left it on.
    left(id, page) { if (id) pages.set(id, page); },
    page: (id) => pages.get(id) ?? null,
    // Films that are not in cut0 any more have no tab.
    only(ids) { const was = open.length; open = open.filter((t) => ids.includes(t.id)); if (open.length !== was) keep(); },
  };
}
