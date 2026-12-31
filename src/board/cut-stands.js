// What stands against the cut or the version that plays (src/before-laid.mjs), as the agent heard it before it was made: how many shots have no
// cause given, which clip comes back within seconds, how many are of clips never seen in motion, and what of it they said no to or doubted. A press beside its name says how many
// lines there are, and opens them, three at most; a press on a line opens the places it is about, and a press on a place goes there.
import { h } from './view.js';
import { icon } from './icons.js';
import { cutName } from './cut-versions.js';
import { clock } from './film-shape.js';

export const warnings = (before) => (before?.lines?.length ? `${before.lines.length} ${before.lines.length === 1 ? 'Warning' : 'Warnings'}` : null);
// `open`: which line is open; `go`: to a time of what plays; `parts`: whether a place says which part it is in.
export function standsCard(before, { open, turn, go }) {
  const place = (x) => {
    const at = Number.isFinite(x.at_s) ? clock(x.at_s) : null;
    const said = [x.cut ? `${cutName(x.cut)}, ${x.about}` : x.about, x.text && `\u201c${x.text}\u201d`, x.day?.replace(' ', '\u00a0')].filter(Boolean);
    return h('li', {}, h(at ? 'button' : 'div', { class: 'stands-place', ...(at ? { type: 'button', onclick: () => go(x.at_s) } : {}) },
      h('span', { class: 'stands-at', text: at ?? '' }), h('span', { class: 'stands-said', text: said.length ? said.join(' \u00b7 ') : [x.shot && `Shot ${x.shot}`, x.part].filter(Boolean).join(' \u00b7 ') })));
  };
  return before.lines.flatMap((l) => {
    const of = before.places?.find((p) => p.kind === l.kind); const on = !!of && open === l.kind;
    return [h('button', { class: 'cut-more stands-line', type: 'button', 'data-stands': l.kind, disabled: of ? null : '', 'aria-expanded': of ? String(on) : null, onclick: () => turn(on ? null : l.kind) }, h('span', { text: l.text }), of ? icon('down') : null),
      on ? h('ul', { class: 'stands-places', 'aria-label': of.heading }, ...of.list.map(place), of.more ? h('li', { class: 'stands-more', text: `And ${of.more} more` }) : null) : null];
  }).filter(Boolean);
}
