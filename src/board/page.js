// One page made of parts that share its boxes (footage.js, settings-page.js, review.js): one top line, one field, one
// left list, one row of commands and one set of keys. A part draws what its headings hold, in the middle and
// at the right, and only the part in front is in the page.
//
//   left     the left list (groups.js): the headings of every part, in one order; one is open
//   middle   what the open heading holds, or what he looks for in the field
//   right    the one in hand
//
// On a phone the boxes stand one at a time, each as wide as the screen: the middle, under one line that says
// which heading it is and opens the list, and the one he pressed, over both, with the way back over it.
//
// A part (`add`):
//   el              its element
//   sections(whole) its headings, as groups.js takes them; one with `narrowed` says that while it is closed.
//                   Two parts can give rows to one heading. A long one may be a window of its rows, unless
//                   `whole`; `pages(row)` moves it on
//   mark(list)      what it adds to the list as drawn
//   shows           its rows are each something to show, so one reached by the keys shows at once; else the
//                   keys pass over them and Return takes one
//   chosen()        the rows that are chosen, while it is in front
//   take(row, press, was)  a row reached, or pressed; 'one' when what it shows stands at the right alone
//   draw(lay)       the middle and the right
//   count()         what stands beside the film's name
//   marks()         more counts, in a quiet line under the field, or null
//   said()          what went wrong, in a line; again() reads it once more where it could not be read, else null
//   commands(), command(id), key(ev), back()   what can be done with what is in hand; key and back say whether
//                   they did anything
//   typing(ev)      a field of its own has the keys: every key is its own
//   field           { words, look(text), enter(text), done } what the one field does while it is in front
//   beside(), solo()  on a phone, whether the middle stands under the right, not behind it, and whether what is
//                   in hand came from the list, and goes back to it
//   pick()          what stands beside the film's name while the page is open, whichever part is in front
//   ready(), leave(), end()
import { h, fill } from './view.js';
import { frameOf, frameBar, filmTitle, frameLine, viewsRow } from './frame.js';
import { groupsList, groupsReveal, groupsStep } from './groups.js';
import { fadeHead } from './fade.js';
import { MOVE, calmNow } from './motion.js';

// As wide as this or less it is a phone, as the sheets have it (board.css).
export const SMALL = 720;
// The pictures of the middle: how many stand across, how far apart, and the least one is wide: under it one
// fewer stands across.
const ACROSS = 4;
export const GAP = 12;
const LEAST = 64;
const LEAST_SMALL = 100;
// The names along the foot of a phone (board.css .phone-dock), and a line that takes a finger.
const DOCK = 48;
// The scroll bar beside the list.
const BAR = 12;
const TOUCH = 44;

// The words of the one in hand, in each part.
const WORDS = '.lib-words, .bd-words, .tq-words, .rv-words, .st-detail';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// A line of the counts under the field. All of them stand on one where that is as wide as they are, else in columns: three where there are
// more than four of them and that has room, or two, or one where two are wider than that. marks: { w: how wide they are on one line, n: how many, two: how wide in two columns }.
const MARKS = 18;
const marksIn = (x, y, w, marks) => { const cols = w >= marks.w ? 0 : marks.n > 4 && w >= marks.w * 0.72 ? 3 : w >= (marks.two ?? 0) ? 2 : 1; return { x, y, w, cols, h: MARKS * (cols ? Math.ceil(marks.n / cols) : 1) }; };

// Where everything sits at a window W by H, in window pixels. `grid` is the middle, `box` the element that
// scrolls it (8 wider all round for the corner marks, and the scroll bar); `right` runs from x to r.
export function layoutOf(W, H, { field = true, phase = 'middle', beside = false, status = false, marks = null } = {}) {
  const fr = frameOf(W, H);
  const at = (o) => ({ ...o, fr, box: { left: `${o.grid.x - 8}px`, top: `${o.grid.y - 8}px`, width: `${o.wide}px`, height: `${o.grid.h + 8}px` }, across: () => {
    const cols = clamp(Math.floor((o.grid.w + GAP) / ((o.small ? LEAST_SMALL : LEAST) + GAP)), 3, ACROSS);
    return { cols, cw: Math.floor((o.grid.w - (cols - 1) * GAP) / cols) };
  } });
  if (W <= SMALL) {
    const line = fr.line + 4;
    const search = { x: 10, y: line, w: W - 20 };
    const one = phase === 'one';
    const hasStatus = status && !one && phase === 'middle';
    const statusBox = hasStatus ? { x: 10, y: field ? line + TOUCH : line, w: W - 20, h: 36 } : null;
    const under = (field && !one ? line + TOUCH : line) + (hasStatus ? 40 : 0);
    const marksBox = marks && !one ? marksIn(18, under + 2, W - 36, marks) : null;
    const over = under + (marksBox ? marksBox.h + 8 : 0);
    const top = over + TOUCH + 12;
    const bottom = H - DOCK - (one ? TOUCH + 16 : 8);
    const y = beside && one ? Math.round(top + 0.62 * (bottom - top)) : top;
    return at({ small: true, search, status: statusBox, marks: marksBox, over: { y: over, h: TOUCH }, top, end: bottom, bottom: beside && one ? y - 20 : bottom, list: { x: 10, y: over, w: W - 20, h: bottom - over }, grid: { x: 18, y, w: W - 36, h: bottom - y }, wide: W - 20, right: { x: 18, r: W - 18 } });
  }
  const mid = Math.round(W / 2);
  const w = Math.round(clamp(0.12 * W, 176, 200));
  const x = fr.left + w + 28;
  // The lists end one clear gap above the command row: the bottom band is the commands' alone.
  const end = fr.barTop - 24;
  // The field and the counts belong to the middle: the list has the window's edge to itself, from the top (page.css --sheet-left).
  const from = field ? fr.top + 32 + 20 : fr.top;
  const marksBox = marks ? marksIn(x, from - 10, mid - 20 - x, marks) : null;
  const y = from + (marksBox ? marksBox.h + 4 : 0);
  // Room at the right for the scroll bar, so the marks round the last column are never cut.
  const wide = mid - 20 - x - 14;
  return at({ small: false, marks: marksBox, search: { x, y: fr.top, w: mid - 20 - x }, top: fr.top, end, bottom: fr.barTop - 20, list: { x: fr.left, y: fr.top, w, h: end - fr.top }, grid: { x, y, w: wide, h: end - y }, wide: wide + 30, right: { x: mid + 20, r: fr.right } });
}

// The page over the board; whoever opens it has its sheet loaded. `order` the headings' keys as they stand (any other
// after them), `field` whether it has the one field, `round` whether Down from the last row comes to the first,
// `here` its name in the row of views, or, `under`, that of the page it belongs to.
export function openPage({ name, label, here, title, order = [], field = true, round = false, under = false, closed = () => {} }) {
  const P = { rooms: [], front: null, open: null, cur: null, keys: 'middle', unfolded: null, from: null, phase: 'middle', lay: null, small: false, rowAt: new Map(), gone: false };
  const search = h('input', { class: 'field pg-field', type: 'text', spellcheck: 'false', autocomplete: 'off', enterkeyhint: 'search' });
  const el = h('section', { class: `page ${name}`, 'aria-label': label }, h('header', { class: 'pg-top' }), field ? h('div', { class: 'pg-search' }, h('span', { class: 'pg-whole', 'aria-hidden': 'true' }), search, h('span', { class: 'frame-key', text: '/' })) : null,
    h('div', { class: 'pg-status', hidden: true }), h('div', { class: 'pg-marks', hidden: true }), h('button', { class: 'pg-at', type: 'button', onclick: () => atPressed() }), h('div', { class: 'pg-groups scroll-fade' }), h('p', { class: 'pg-said', role: 'status', hidden: true }), h('div', { class: 'pg-commands' }));
  const part = (c) => el.querySelector(`:scope > .pg-${c}`);
  const parts = { top: part('top'), box: part('search'), search, status: part('status'), marks: part('marks'), at: part('at'), groups: part('groups'), said: part('said'), commands: part('commands') };
  search.addEventListener('focus', () => { P.keys = 'field'; drawSoon(); });
  search.addEventListener('blur', () => { if (P.keys === 'field') P.keys = 'middle'; drawSoon(); });
  search.addEventListener('input', () => P.front.field?.look?.(search.value));

  // ---------- the left list ----------

  // `whole` is for the keys, which walk every row; as drawn a part may show a window of a long heading.
  function sections(whole) {
    const by = new Map();
    for (const room of P.rooms) {
      for (const s of room.sections(whole)) {
        const was = by.get(s.key);
        const rows = s.alone ? [{ key: s.key }] : s.rows ?? [];
        for (const r of rows) P.rowAt.set(r.key, room);
        if (was) Object.assign(was, { rows: [...was.rows, ...rows], empty: was.rows.length || rows.length ? null : was.empty ?? s.empty });
        else by.set(s.key, { ...s, room });
      }
    }
    const at = (s) => { const i = order.indexOf(s.key); return i < 0 ? order.length : i; };
    return [...by.values()].sort((a, b) => at(a) - at(b)).map((s) => ({ ...s, count: s.key !== P.open && s.narrowed ? s.narrowed : s.count, unfolded: P.unfolded === s.key }));
  }
  const chosen = () => P.front.chosen().filter((k) => k != null);
  function data(whole = false) {
    const all = sections(whole);
    if (P.cur !== null && !P.rowAt.has(P.cur)) P.cur = null;
    return { sections: all, open: P.open, chosen: chosen(), cur: P.keys === 'list' && !P.front.shows ? P.cur : null };
  }
  // Where the keys stand: on the row that is shown, or where they were left among those Return takes.
  function step(d, again = true) {
    const now = data(true);
    const from = P.front.shows ? now.chosen[0] : P.cur ?? now.chosen.find((k) => now.sections.find((s) => s.key === P.open)?.rows?.some((r) => r.key === k));
    const first = now.sections.find((s) => s.key === P.open)?.rows?.find((r) => !r.skip)?.key;
    const to = from == null && first != null ? { open: P.open, row: first } : groupsStep({ ...now, cur: from }, d) ?? (round && again ? groupsStep({ ...now, cur: null, chosen: [] }, d) : null);
    if (to) return reach(to.row, to.open, false);
    // At either end the keys are in the list all the same.
    if (P.keys === 'list' || from == null) return;
    Object.assign(P, { keys: 'list', cur: from });
    draw();
  }
  function bring(room) {
    if (P.front === room) return;
    P.front?.leave?.();
    P.front = room;
  }
  // Goes to a row: `press` when he pressed it, else the keys came to it.
  function reach(row, open, press = true) {
    const room = P.rowAt.get(row);
    if (!room) return;
    if (room.pages?.(row)) { draw(); return; }
    clear();
    const was = { front: P.front, open: P.open, cur: P.cur, phase: P.phase };
    Object.assign(P, { open: open ?? P.open, cur: row, keys: 'list', from: null });
    if (P.unfolded !== P.open) P.unfolded = null;
    bring(room);
    const at = room.take(row, press, was);
    if (press) P.phase = at === 'one' ? 'one' : 'middle';
    draw();
  }
  function pressed(next) {
    if (next.unfold) { P.unfolded = next.unfold; return draw(); }
    if (next.row != null) return reach(next.row, next.open);
    P.open = next.open;
    const s = next.open == null ? null : data().sections.find((x) => x.key === next.open);
    if (!s) return draw();
    // A heading pressed shows what it holds: its first row where that is something to show, else the clips.
    const row = s.rows?.find((r) => !r.skip)?.key;
    const room = P.rowAt.get(row) ?? s.room;
    if (room.shows && row != null) { const phase = P.phase; reach(room.first?.(s.key) ?? row, s.key); P.phase = phase; return draw(); }
    clear();
    Object.assign(P, { cur: null, keys: 'list', from: null });
    bring(room);
    room.show?.(s.key);
    draw();
  }
  function drawGroups(lay) {
    const box = parts.groups;
    P.rowAt = new Map();
    const list = groupsList(data(), pressed, { label: 'Groups' });
    for (const r of P.rooms) r.mark?.(list);
    // The scroll bar stands beside the list, so that no heading is broken in two when it comes.
    list.style.width = `${lay.list.w}px`;
    const at = box.scrollTop;
    fill(box, [list]);
    box.scrollTop = at;
    Object.assign(box.style, { left: `${lay.list.x}px`, top: `${lay.list.y}px`, width: `${lay.list.w + (lay.small ? 0 : BAR)}px`, maxHeight: `${lay.list.h}px` });
    groupsReveal(box);
    fadeHead(box);
  }
  // On a phone: the line over the middle, which heading it is, or the way back from the one in hand. Pressed, the
  // list opens in its place.
  function drawAt(lay) {
    parts.at.hidden = !lay.small || P.phase === 'list';
    if (parts.at.hidden) return;
    const all = data();
    const s = all.sections.find((x) => x.key === P.open) ?? all.sections[0];
    const row = s?.rows?.find((r) => all.chosen.includes(r.key));
    Object.assign(parts.at.style, { top: `${lay.over.y}px` });
    const one = P.phase === 'one';
    fill(parts.at, [one ? h('i', { class: 'pg-back' }) : h('span', { class: 'grp-bar here' }), h('span', { class: 'pg-heading', text: s?.heading ?? '' }), !one && row?.text ? h('span', { class: 'pg-row', text: row.text }) : null, one ? null : h('i', { class: 'pg-open' })]);
  }
  function atPressed() {
    if (P.phase === 'one') return back();
    P.phase = 'list';
    draw();
  }

  // ---------- drawn ----------

  // How wide the counts are where all of them stand on one line, measured once for each text of them.
  function marksWide(marks) {
    if (P.marksWide?.text === marks.textContent) return P.marksWide;
    parts.marks.hidden = false; delete parts.marks.dataset.cols; parts.marks.style.width = 'max-content'; fill(parts.marks, [marks]);
    // Each but the first has its dot before it, which columns do not show: a little too wide is not cut.
    const each = [...marks.children].map((e) => e.offsetWidth); const most = (n) => Math.max(0, ...each.filter((_, i) => i % 2 === n));
    return P.marksWide = { text: marks.textContent, w: Math.ceil(parts.marks.offsetWidth), two: most(0) + most(1) + 8 };
  }

  let soon = 0;
  function drawSoon() { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); }
  function draw() {
    if (P.gone || !P.front) return;
    P.small = innerWidth <= SMALL;
    const beside = P.small && !!P.front.beside?.();
    const statusEl = P.front.status?.() ?? null;
    const marksEl = P.front.marks?.() ?? null;
    const lay = P.lay = layoutOf(innerWidth, innerHeight, { field, phase: P.phase, beside, status: !!statusEl, marks: marksEl && { ...marksWide(marksEl), n: marksEl.children.length } });
    el.classList.toggle('small', P.small);
    el.dataset.phase = P.small ? (beside && P.phase === 'one' ? 'both' : P.phase) : 'all';
    for (const r of P.rooms) r.el.hidden = r !== P.front;
    P.front.ready?.(lay);
    drawGroups(lay);
    drawAt(lay);
    if (lay.small && statusEl && P.phase === 'middle') {
      parts.status.hidden = false;
      Object.assign(parts.status.style, { left: `${lay.status.x}px`, top: `${lay.status.y}px`, width: `${lay.status.w}px`, height: `${lay.status.h}px` });
      fill(parts.status, [statusEl]);
    } else {
      parts.status.hidden = true;
      parts.status.replaceChildren();
    }
    parts.marks.hidden = !marksEl || !lay.marks || (lay.small && P.phase !== 'middle');
    if (!parts.marks.hidden) { Object.assign(parts.marks.style, { left: `${lay.marks.x}px`, top: `${lay.marks.y}px`, width: `${lay.marks.w}px`, height: `${lay.marks.h}px` }); parts.marks.dataset.cols = String(lay.marks.cols); fill(parts.marks, [marksEl]); } else parts.marks.replaceChildren();
    const left = [filmTitle(P.title ?? title), P.rooms.map((r) => r.pick?.()).find(Boolean) ?? null, h('span', { class: 'pg-count', text: P.front.count?.() ?? '' }), ...(lay.small || !statusEl ? [] : [statusEl])];
    frameLine(parts.top, lay.fr, left, viewsRow(here, under));
    if (field) {
      const words = P.front.field?.words ?? 'Describe what you look for';
      Object.assign(parts.box.style, { left: `${lay.search.x}px`, top: `${lay.search.y}px`, width: `${lay.search.w}px` });
      // On a phone the field is short: until he is in it what he typed stands whole, on two lines where it must.
      const whole = lay.small && P.keys !== 'field' ? search.value : '';
      parts.box.classList.toggle('whole', !!whole);
      parts.box.querySelector('.pg-whole').textContent = whole;
      if (search.placeholder !== words) { search.placeholder = words; search.setAttribute('aria-label', words); }
    }
    P.front.draw(lay);
    // On a phone the words of the one in hand scroll under its picture, and fade there as a list does.
    for (const w of el.querySelectorAll(WORDS)) { w.classList.toggle('scroll-fade', P.small); if (P.small) fadeHead(w); }
    const said = P.front.said?.() || '';
    parts.said.hidden = !said;
    const again = said && P.front.again?.();
    fill(parts.said, [said, again && ' ', again && h('button', { class: 'said-more', type: 'button', text: 'Try Again', onclick: () => again() })]);
    // On the commands' line, at the left, where nothing stands; on a phone over them.
    Object.assign(parts.said.style, lay.small ? { left: '18px', bottom: `${DOCK + TOUCH + 20}px`, width: `${lay.fr.W - 36}px` } : { left: `${lay.fr.left}px`, bottom: `${lay.fr.H - lay.fr.barTop - lay.fr.keys + 2}px`, width: `${lay.right.x - lay.fr.left - 40}px` });
    drawCommands(lay);
  }
  // On a phone a command is a press on its word; what only moves the keys has no place there.
  const forKeys = (c) => ['examples', 'take', 'pick'].includes(c.id) || c.keys.some((k) => ['↑', '↓', '←', '→', '/'].includes(k));
  function drawCommands(lay) {
    let cmds = (P.keys === 'field' ? [P.front.field ? P.front.field.done : { id: 'search', keys: ['Return'], label: 'Search' }, { id: 'back', keys: ['Esc'], label: 'Back' }] : P.front.commands()).filter(Boolean);
    if (lay.small) {
      const own = P.front.typing?.() || cmds.some((c) => c.id === 'send');
      cmds = P.phase !== 'one' && !own ? [] : cmds.filter((c) => !forKeys(c) && (own || !c.keys.includes('Esc')));
    } else for (const id of ['groups', 'step']) if (cmds.filter((c) => !c.keys.includes('Esc')).length > 4) cmds = cmds.filter((c) => c.id !== id);
    frameBar(parts.commands, lay.fr, cmds, command, P.front.hand?.());
  }

  // ---------- keys ----------

  function command(id) {
    if (id === 'groups') return step(1);
    if (id === 'back') return back();
    if (id === 'search') return enter();
    P.front.command(id);
  }
  // What stands in the field, looked for: by the part in front where it has a way of its own, else among the clips.
  function enter() {
    const to = P.front.field ? P.front : P.rooms.find((r) => r.look);
    const text = search.value;
    P.keys = 'middle';
    search.blur();
    if (P.front.field) return P.front.field.enter(text);
    if (!text.trim() && !to.looking()) return draw();
    if (P.front !== to) P.from = { front: P.front, open: P.open, cur: P.cur };
    bring(to);
    P.phase = 'middle';
    to.look(text);
  }
  function clear() {
    if (document.activeElement === search) search.blur();
    if (!search.value) return;
    search.value = '';
    P.front.field?.look?.('');
  }
  function back() {
    if (P.keys === 'field') {
      const { value } = search;
      P.keys = 'middle';
      search.blur();
      if (value && P.front.field?.look) clear();
      return draw();
    }
    if (P.front.back?.()) return draw();
    if (P.small && P.phase !== 'middle') { P.phase = P.phase === 'list' || !P.front.solo?.() ? 'middle' : 'list'; return draw(); }
    close();
  }
  function onKey(ev) {
    // While the page is open every key is its own; nothing reaches the film under it.
    if (P.front.passes?.(ev)) return;
    ev.stopPropagation();
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const k = ev.key;
    if (P.front.typing?.(ev)) { P.front.key(ev); return; }
    if (field && ev.target === search) {
      if (ev.isComposing || !['Enter', 'Escape', 'ArrowDown'].includes(k)) return;
      ev.preventDefault();
      if (k === 'Enter') enter(); else if (k === 'Escape') back(); else { search.blur(); draw(); }
      return;
    }
    if (P.keys === 'list' && k === 'Enter' && !P.front.shows && P.cur !== null) { ev.preventDefault(); return reach(P.cur, P.open); }
    if (P.front.key(ev)) { ev.preventDefault(); return; }
    if (k === '/' && field) { ev.preventDefault(); search.focus(); search.select(); } else if (k === 'Escape') { ev.preventDefault(); back(); } else if (k === 'ArrowUp' || k === 'ArrowDown') { ev.preventDefault(); step(k === 'ArrowUp' ? -1 : 1, !ev.repeat); }
  }

  function close() {
    if (P.gone) return;
    P.gone = true;
    removeEventListener('keydown', onKey, true);
    removeEventListener('resize', draw);
    for (const r of P.rooms) r.end?.();
    document.getElementById('board')?.removeAttribute('aria-hidden');
    // The film and the page cross-fade, the frame still: the page fades off the film under it.
    if (calmNow()) el.remove();
    else {
      el.classList.add('leaving');
      for (const a of el.getAnimations()) a.cancel();
      el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOVE.view, easing: 'ease-out', fill: 'forwards' }).finished.then(() => el.remove(), () => el.remove());
    }
    closed();
  }

  return Object.assign(P, {
    el, parts, draw, drawSoon, close, back, reach, step,
    add(room) { P.rooms.push(room); el.append(room.el); if (!P.front) P.front = room; return room; },
    // In the page, with what it opens on in front.
    show(room, open, row = null) {
      P.front = room;
      document.body.append(el);
      document.getElementById('board')?.setAttribute('aria-hidden', 'true');
      if (!calmNow()) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.view, easing: 'ease-out' });
      addEventListener('keydown', onKey, true);
      addEventListener('resize', draw);
      Object.assign(P, { open, cur: row });
      draw();
    },
    // One of the middle taken with a press: on a phone it stands over the page.
    chose() { if (P.small) P.phase = 'one'; P.keys = 'middle'; },
    clear,
    // A sentence of the page's own, asked as if it had been typed.
    ask(text) { search.value = text; enter(); },
    // Another row chosen by the part that holds it, or `was`, what stood before, brought back.
    stand(row, open, room) { bring(room); Object.assign(P, { open, cur: row, keys: 'list', from: null }); },
    restore({ front: room, ...was }) { if (room) bring(room); Object.assign(P, was); draw(); },
    // Shown from another part for a while; Escape goes back to where he was (`returned`).
    lend(room, open) { const was = { front: P.front, open: P.open, cur: P.cur, phase: P.phase }; bring(room); P.from = was; Object.assign(P, { open, cur: null, keys: 'middle', phase: 'middle' }); },
    returned() {
      if (!P.from) return false;
      const { front: room, ...was } = P.from;
      P.from = null;
      bring(room);
      Object.assign(P, was, { keys: 'middle' });
      return true;
    },
  });
}
