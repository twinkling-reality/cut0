// What he said in words, where it belongs (/api/board/said, src/said.mjs): in the facts of a part, at a shot
// in Shots, and with the film. Each thing once on the screen: the ask that stands beside the facts with
// Nothing here reads or sends: the view gives the list, and is told what was pressed.
import { h, become } from './view.js';

// The newest shown; what is past them opens beside the facts.
export const SAID_MOST = 3;
// One of cut0's own runs asked something is his line too (chapters-ask.js exchangesOf), in no read of what he said.
const asLine = (x) => ({ id: x.key, how: 'ask', text: x.text, time: x.time });
const newest = (a, b) => String(b.time ?? '').localeCompare(String(a.time ?? ''));

// About a part, the whole of it or one version: `placed(x)` is the part a saying falls in, `exchanges` those
// about the part. `beside`: the key of the one that stands beside the facts. What he said as he picked a version
// stands with that version alone.
export function saidOfPart(list, { part, version = null, placed, exchanges = [], beside = null }) {
  const own = list.filter((x) => placed(x) === part);
  const has = new Set(own.map((x) => x.id));
  const runs = version ? [] : exchanges.filter((x) => x.run && x.text && !has.has(x.key)).map(asLine);
  return [...own, ...runs].filter((x) => x.id !== beside && (version ? x.version === version : x.how !== 'pick')).sort(newest);
}
// About the whole film. What he sent to an agent and names no part stands where he asks: it can be about the
// work as well as the film, and is not told as his word on the film.
export const saidOfFilm = (list, { placed, beside = null }) => list.filter((x) => x.id !== beside && x.how !== 'ask' && placed(x) === 'film');
// About a shot: what he said of the same clip where the two ranges share any of it. `clip`: the ids the clip
// goes by (a copy of one is the same footage).
export const saidOfShot = (list, { clips, in_s, out_s }) => list.filter((x) => x.shot && clips.includes(x.shot.clip) && (out_s == null || x.shot.in_s < out_s) && (x.shot.out_s == null || x.shot.out_s > in_s));

// One of them: his words, under the question they answer, which opens what it was asked on.
function oneOf(x, press, quote = false) {
  const question = !x.question ? null : x.post && press ? h('button', { class: 'said-of', type: 'button', onmousedown: (ev) => ev.preventDefault(), onclick: () => press(`post:${x.post}`), text: x.question }) : h('p', { class: 'said-of', text: x.question });
  return h('div', { class: 'said-one', 'data-said': x.id }, question, h('p', { class: 'said-words', text: quote ? `You said \u201c${x.text}\u201d` : x.text }));
}
export function saidCell(list, { press, of = 'part', most = SAID_MOST, before = null }) {
  const n = Math.min(most, list.length);
  const rest = list.length - n;
  const cell = h('dd', { class: 'reading-yours', 'data-of': of }, before ? h('p', { class: 'said-before', text: before }) : null, ...list.slice(0, n).map((x) => oneOf(x, press, of === 'film')),
    rest > 0 ? h('button', { class: 'said-more', type: 'button', onmousedown: (ev) => ev.preventDefault(), onclick: () => press(of === 'film' ? 'film-said' : 'said'), text: `and ${rest} more` }) : null);
  const as = (more) => function less() { become(this, saidCell(list, { press, of, most: n, before, ...more })); };
  cell.fewer = n > 1 ? as({ most: n - 1 }) : null;
  cell.bare = before ? as({ before: null }) : null;
  return cell;
}
export function saidAll(list, name, { press, dayOf }) {
  let was = null;
  return h('section', { class: 'chapter-said' }, h('p', { class: 'said-name', text: name }),
    h('dl', { class: 'reading-list' }, ...list.flatMap((x) => {
      const day = dayOf(x.time);
      const dt = h('dt', { text: day && day !== was ? day : '' });
      was = day;
      return [dt, h('dd', { class: 'reading-yours' }, oneOf(x, press))];
    })));
}
