// The left list, one piece for every view (style.html). It draws what it is given and keeps nothing: the view holds which section is open, which
// rows are chosen and where the keys are, and is told what a press or a key reached.
//
// What it is given:
//   sections: [{ key, heading, count, fault, rows, alone, empty, fold, unfolded, extra }]
//     rows:     [{ key, text, count, fault, lead, node, pale, skip, over }]
//     alone:    nothing is set in under it: the heading itself is what is chosen, by the section's key;
//               `skip` on it is the same as on a row
//     empty:    a pale line shown, when open, in place of rows that cannot be listed; again: reads them once more
//     fold:     past this many rows, the rest folded behind one "and N more" row, unless unfolded
//               or the chosen row or the keys are past the fold
//     more:     { text, count }, what that row says instead where the rest has a name of its own
//     extra:    elements after the rows when open
//   loose:    rows under no heading, above the first section
//   open:     the open section's key (or null)
//   chosen:   the chosen row's key, or a list of keys where a view has one chosen in several sections
//   cur:      where the keys are, when the view keeps that apart from what is chosen (its band is the
//             hover band)
// A row: `lead` an element before its words (a face), `node` an element in place of its words (a
// field), `pale` its words in the third ink, `skip` the keys pass over it, `over` a small label on a
// line of its own above it, for it and the rows after it. `fault`, on a row or a heading, says in a word
// what is wrong in it, where its count stands and in its place: a number beside it would
// read as how many did.
//
// One section open at a time. Pressing a closed strip opens it and closes the other; pressing the
// open strip closes it, unless it holds the chosen row, when nothing happens. A view with one heading
// keeps it open and its strip is not a button. Up and Down walk the rows, stepping over a closed strip
// into it and opening it; a heading with nothing set in is one step.
import { h } from './view.js';

const chosenOf = (data) => new Set([data.chosen ?? []].flat().filter((x) => x != null));
const rowsOf = (s) => (s.alone ? [{ key: s.key, skip: s.skip }] : s.rows ?? []);
const sectionOf = (data, row) => (data.sections ?? []).find((s) => rowsOf(s).some((r) => r.key === row)) ?? null;
const single = (data) => (data.sections ?? []).length === 1;
// The open section's key as drawn: the only section is always open.
const openOf = (data) => (single(data) ? data.sections[0].key : data.open ?? null);
const holds = (data, s) => rowsOf(s).some((r) => chosenOf(data).has(r.key));

// What a press reached: { open } for a strip ({ open, row } for one with nothing set in), { open, row }
// for a row, { unfold } for a folded section's last row; null when it changes nothing.
export function groupsPress(data, what) {
  const open = openOf(data);
  if (what.row != null) {
    const s = sectionOf(data, what.row);
    return { open: s ? s.key : open, row: what.row };
  }
  if (what.unfold != null) return { unfold: what.unfold };
  const s = (data.sections ?? []).find((x) => x.key === what.strip);
  if (!s || single(data)) return null;
  if (open !== s.key) return s.alone ? { open: s.key, row: s.key } : { open: s.key };
  if (holds(data, s)) return null;
  return { open: null };
}

// Where Up (-1) or Down (1) goes from the keys' row (else the chosen row): { open, row }, or null
// at either end. The walk is over every row in the list's order, so a step past a closed strip lands
// on its first row (or, going up, its last) and opens it.
export function groupsStep(data, dir) {
  const order = [...(data.loose ?? []).map((r) => ({ r, section: null })),
    ...(data.sections ?? []).flatMap((s) => rowsOf(s).map((r) => ({ r, section: s.key })))];
  const from = data.cur ?? [data.chosen ?? []].flat()[0] ?? null;
  let at = order.findIndex((x) => x.r.key === from);
  if (at < 0) at = dir > 0 ? -1 : order.length;
  for (let i = at + dir; i >= 0 && i < order.length; i += dir) {
    if (order[i].r.skip) continue;
    return { open: order[i].section ?? openOf(data), row: order[i].r.key };
  }
  return null;
}

// The list as an element; `press(next)` is called with what a press reached (groupsPress).
export function groupsList(data, press, { label = 'Groups' } = {}) {
  const open = openOf(data);
  const chosen = chosenOf(data);
  const go = (what) => { const next = groupsPress(data, what); if (next) press(next); };
  const tail = (x) => (x.fault ? h('span', { class: 'grp-count fault', text: x.fault }) : x.count == null || x.count === '' ? null : h('span', { class: 'grp-count', text: String(x.count) }));
  const row = (r) => h('button', { class: `grp-row hover-band${chosen.has(r.key) ? ' chosen-band' : ''}${r.key === data.cur ? ' cur' : ''}${r.pale ? ' pale' : ''}`, type: 'button', 'data-row': r.key, 'aria-current': chosen.has(r.key) ? 'true' : null, onmousedown: (ev) => ev.preventDefault(), onclick: () => go({ row: r.key }) },
    r.lead ?? null, r.node ?? h('span', { class: 'grp-text', text: r.text ?? '' }), tail(r));
  const pale = (text, attrs = {}) => h('p', { class: 'grp-pale', ...attrs, text });
  const kids = (data.loose ?? []).map(row);
  for (const s of data.sections ?? []) {
    const on = s.key === open;
    const hold = holds(data, s);
    // A strip pressing which changes nothing is not shown as something to press.
    const still = single(data) || (on && hold);
    // Every heading has its bar: where he is when open, the rule's grey when closed.
    const bar = h('span', { class: `grp-bar${on ? ' here' : ''}` });
    const parts = [bar, h('span', { class: 'grp-heading', text: s.heading }), tail(s)];
    kids.push(single(data)
      ? h('div', { class: 'grp-strip open still', 'data-section': s.key }, ...parts)
      : h('button', { class: `grp-strip${on ? ' open' : ''}${still ? ' still' : ''}`, type: 'button', 'data-section': s.key, ...(s.alone ? { 'aria-current': on ? 'true' : null } : { 'aria-expanded': on ? 'true' : 'false' }), onmousedown: (ev) => ev.preventDefault(), onclick: () => go({ strip: s.key }) }, ...parts));
    if (!on || s.alone) continue;
    if (s.empty) { kids.push(pale(s.empty, { 'data-empty': s.key }), ...(s.again ? [h('button', { class: 'said-more grp-again', type: 'button', text: 'Try Again', onclick: () => s.again() })] : [])); continue; }
    const rows = s.rows ?? [];
    const past = (k) => rows.findIndex((r) => r.key === k) >= s.fold;
    const shown = s.fold == null || s.unfolded || rows.length <= s.fold || [...chosen].some(past) || past(data.cur) ? rows.length : s.fold;
    kids.push(...rows.slice(0, shown).flatMap((r) => [...(r.over ? [h('p', { class: 'grp-over', text: r.over })] : []), row(r)]));
    if (rows.length > shown) kids.push(h('button', { class: 'grp-row grp-more hover-band', type: 'button', 'data-more': s.key, onmousedown: (ev) => ev.preventDefault(), onclick: () => go({ unfold: s.key }) }, h('span', { class: 'grp-text', text: s.more?.text ?? `and ${rows.length - shown} more` }), s.more ? tail(s.more) : null));
    kids.push(...(s.extra ?? []));
  }
  return h('nav', { class: 'grp-list', 'aria-label': label }, ...kids);
}

// Bring the chosen row (or the keys' row) into view in `box`, the box that scrolls, with the least
// scroll that shows it whole and clear of the fades at the box's head and foot (32 each, board.css
// .scroll-fade).
export function groupsReveal(box, fade = 32) {
  const r = box?.querySelector('.grp-row.cur') ?? box?.querySelector('.grp-row.chosen-band') ?? box?.querySelector('.grp-strip[aria-current]');
  if (!r) return;
  const b = box.getBoundingClientRect();
  const e = r.getBoundingClientRect();
  const top = e.top - b.top + box.scrollTop;
  const bottom = top + e.height;
  if (top - fade < box.scrollTop) box.scrollTop = Math.max(0, top - fade);
  else if (bottom + fade > box.scrollTop + box.clientHeight) box.scrollTop = bottom + fade - box.clientHeight;
}
