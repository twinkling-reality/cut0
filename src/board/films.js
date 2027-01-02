// His films, under what is known of the one he is in, behind its name in the top line (film-about.js): one card
// each, the newest worked on first, and after them the place a new one begins at, as the first screen has it
// (first.js). They are the cards of the Film
// page (film-card.js), smaller, on its own ground, while the film itself is away: two rows of them, and the
// others scroll in their place. The brackets stand on the one he is in and go with the keys. All of them come in
// one read (/api/board/films), each picture as every other still does (grid.js). How another film takes the place
// of the open one is the page's (app.js).
import { h, fill } from './view.js';
import { cardOf, brackets, newCard } from './film-card.js';
import { cardAt, cornerOf } from './film-layout.js';
import { stillsKeeper } from './grid.js';
import { clockWords } from './version-words.js';
import { MOVE, OUT, calmNow } from './motion.js';

const GAP = { x: 24, y: 28 };
const WIDE = 248;
const ROWS = 2;
const HEAD = 14 + 14;
// Where there is room below, the cards are larger, in fewer places across, but never fewer than this.
const FEWEST = 3;
// Room for a card's shadow and the brackets inside the box that scrolls, and how much of a third row shows.
const ROOM = 16;
const MORE = 30;
// How soon after something was written anywhere the cards are read again while they are open, and while only their tabs are seen.
const AGAIN_MS = 1000;
const TABS_MS = 6000;
export const NEW = 'new';

// `api`: that of the whole Mac (app.js), for no answer here is about the open film alone. `open(id)` goes to a
// film, NEW for a new one. `here()`: the film he is in, { id, title }; id null on the screen of a new one.
// `taste()`: what they liked over all of them (taste.js), for a phone.
export function createFilms({ api, draw, open, here, taste = null }) {
  const F = { list: null, fault: false, at: null, cols: 1, asking: false, again: 0, cards: new Map() };
  const k = stillsKeeper(api, draw);
  const begin = h('button', { class: 'item empty film-new', type: 'button', 'data-key': `film:${NEW}` }, h('span', { class: 'frame-label', text: 'New Film' }));
  const shown = () => {
    const me = here();
    const list = (F.list ?? []).filter((f) => f.holds || f.id === me.id).map((f) => (f.id === me.id ? { ...f, title: me.title ?? f.title } : f));
    return [...list, { id: NEW, title: 'New Film' }];
  };
  const inHand = (list) => Math.max(0, list.findIndex((f) => f.id === (F.at ?? here().id ?? NEW)));
  async function load() {
    clearTimeout(F.again);
    F.again = 0;
    if (F.asking) return;
    F.asking = true;
    const r = await api.read('/api/board/films').catch(() => null);
    F.asking = false;
    F.fault = !Array.isArray(r?.films);
    if (!F.fault) F.list = r.films;
    draw();
  }
  // What a card says beside its name: who works there now, else how long the film is.
  const endOf = (f) => (f.working ? `${f.working} working` : f.length_s > 0 ? clockWords(f.length_s) : null);
  const aboutOf = (f) => [f.title, endOf(f), f.waits && 'something waits for you', f.id === here().id && 'open now'].filter(Boolean).join(', ');

  return {
    load,
    // As they are opened: from where he is, with what was read before until the new read is there.
    opened() { F.at = null; load(); },
    // Something was written to one of his films, or somebody began to work. `tabs`: another film has a tab, which says so.
    changed(isOpen, tabs = false) { if ((isOpen || tabs) && !F.again) F.again = setTimeout(load, isOpen ? AGAIN_MS : TABS_MS); },
    // As they were last read, null before that, and the address of a film's picture once it is there (tabs.js).
    known: () => F.list,
    still(f) { const src = f.picture ? k.pick([f.picture.ask], `tab:${f.id}`)?.img?.src ?? null : null; k.askSoon(); return src; },
    // What the corner names while they are open.
    commands() {
      const list = [{ id: 'shots', keys: ['Return'], label: 'Open' }, { id: 'escape', keys: ['Esc'], label: 'Close' }];
      return Object.assign(list, { can: list.map((c) => c.id) });
    },
    // A key while they are open: true where it is theirs.
    key(id) {
      const by = { left: -1, right: 1, up: -F.cols, down: F.cols }[id];
      if (id === 'escape' || id === 'next') return false;
      const list = shown();
      const i = inHand(list);
      if (by) {
        const to = id === 'down' ? Math.min(list.length - 1, i + by) : i + by;
        if (list[to] && (id !== 'down' || Math.floor(to / F.cols) > Math.floor(i / F.cols))) { F.at = list[to].id; draw(); this.see(); }
      } else if (id === 'shots') this.go(list[i].id);
      return true;
    },
    go(id) { F.at = id; draw(); open(id); },
    // The one the keys are on, whole in the window.
    see() {
      const el = F.cards.get(F.at);
      const box = el?.closest('.films-box');
      if (!box) return;
      const up = el.offsetTop - ROOM;
      const down = el.offsetTop + el.offsetHeight + ROOM + (box.classList.contains('more') ? MORE : 0) - box.clientHeight;
      if (box.scrollTop > up) box.scrollTop = up; else if (box.scrollTop < down) box.scrollTop = down;
    },
    // How high they stand, the head over them, so that what is above can leave them their room.
    high(band) { return HEAD + this.lay(band, shown().length).high; },
    // `deep`: how much room there is for them, when that is known: as large as they can be with all of them whole.
    lay(band, n, deep = 0) {
      const wide = band.right - band.left;
      const most = Math.max(2, Math.ceil((wide + GAP.x) / (WIDE + GAP.x)));
      const by = (cols) => {
        const card = cardAt((wide - (cols - 1) * GAP.x) / cols, 16 / 9);
        const rows = Math.ceil(n / cols);
        return { cols, card, rows, tall: (r) => r * card.h + (r - 1) * GAP.y };
      };
      let at = by(most);
      let whole = at.rows <= ROWS;
      for (let cols = Math.min(FEWEST, most); cols < most; cols++) { const t = by(cols); if (t.tall(t.rows) <= deep) { at = t; whole = true; break; } }
      const { cols, card, rows, tall } = at;
      return { cols, card, all: tall(rows), high: whole ? tall(rows) : tall(ROWS) + MORE, more: !whole };
    },
    // On the page, from `y` down; null while they are closed.
    draw(top, isOpen, { band, y }) {
      let el = top.querySelector(':scope > .films');
      top.parentElement?.toggleAttribute('data-films', isOpen);
      if (!isOpen) { el?.remove(); return null; }
      const list = shown();
      const { cols, card, all, high, more } = this.lay(band, list.length, band.lowEnd - y - HEAD);
      F.cols = cols;
      if (!el) {
        el = h('section', { class: 'films', 'aria-label': 'Your Films' }, h('div', { class: 'films-line' }, h('h2', { class: 'films-head', text: 'Your Films' }), taste && h('button', { class: 'films-taste', type: 'button', text: 'Taste', onclick: () => taste() })), h('div', { class: 'films-box' }, h('div', { class: 'films-high' })));
        top.append(el);
        if (!calmNow()) el.animate([{ opacity: 0, transform: `translateY(${-MOVE.rising}px)` }, { opacity: 1, transform: 'none' }], { duration: MOVE.rise, easing: OUT });
      }
      Object.assign(el.style, { left: `${band.left}px`, top: `${y}px`, width: `${band.right - band.left}px` });
      const box = el.querySelector(':scope > .films-box');
      box.classList.toggle('more', more);
      Object.assign(box.style, { height: `${high + 2 * ROOM}px`, margin: `0 ${-ROOM}px` });
      const high2 = box.firstChild;
      high2.style.height = `${all + 2 * ROOM}px`;
      // Nothing stands there until the films are known, so that no card moves as they come.
      const at = F.list || F.fault ? list : [];
      const i = inHand(list);
      const placed = at.map((f, j) => ({ f, x: ROOM + (j % cols) * (card.w + GAP.x), y: ROOM + Math.floor(j / cols) * (card.h + GAP.y), w: card.w, h: card.h }));
      const cards = placed.map(({ f, x, y: cy, w, h: hh }, j) => {
        const key = `film:${f.id}`;
        if (f.id === NEW) {
          begin.onclick = () => this.go(NEW);
          Object.assign(begin.style, { left: `${x}px`, top: `${cy}px`, width: `${w}px`, height: `${hh}px` });
          begin.style.setProperty('--r', `${cornerOf(w)}px`);
          F.cards.set(NEW, begin);
          return begin;
        }
        const e = F.cards.get(f.id) ?? newCard(key);
        F.cards.set(f.id, e);
        cardOf({ key, picture: f.picture ? k.pick([f.picture.ask], key)?.img ?? null : null, name: f.title, end: endOf(f), waits: !!f.working, x, y: cy, w, cls: `film${f.waits ? ' asks' : ''}${j === i ? ' held' : ''}`, press: () => this.go(f.id) }, e);
        e.setAttribute('aria-label', aboutOf(f));
        if (f.id === here().id) e.setAttribute('aria-current', 'true'); else e.removeAttribute('aria-current');
        return e;
      });
      for (const id of [...F.cards.keys()]) if (!at.some((f) => f.id === id)) F.cards.delete(id);
      fill(high2, [...cards, high2.querySelector(':scope > .chapter-mark')]);
      brackets(high2, placed[i] ?? null, placed[i] ? `film:${placed[i].f.id}` : '');
      k.askSoon();
      return el;
    },
  };
}
