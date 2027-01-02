// The signs on buttons, each drawn here on a square of 20: only the ones everybody knows from a player, a list or a chat.
// A button that is a sign alone says what it is in its aria-label.
import { h } from './view.js';

const NS = 'http://www.w3.org/2000/svg';
const HORN = { d: 'M3.6 8.1v3.8c0 .4.3.7.7.7h2.1l3.3 2.8c.5.4 1.2.1 1.2-.5V5.1c0-.6-.7-.9-1.2-.5L6.4 7.4H4.3c-.4 0-.7.3-.7.7Z', solid: true };
const SIGNS = {
  play: [{ d: 'M6.6 4.7v10.6c0 .8.9 1.3 1.5.8l8-5.3c.6-.4.6-1.2 0-1.6l-8-5.3c-.6-.5-1.5 0-1.5.8Z', solid: true }],
  pause: [{ d: 'M6.6 4h1.3c.5 0 .8.4.8.8v10.4c0 .4-.3.8-.8.8H6.6c-.5 0-.8-.4-.8-.8V4.8c0-.4.3-.8.8-.8Zm5.5 0h1.3c.5 0 .8.4.8.8v10.4c0 .4-.3.8-.8.8h-1.3c-.5 0-.8-.4-.8-.8V4.8c0-.4.3-.8.8-.8Z', solid: true }],
  sound: [HORN, { d: 'M13.1 7.7a3.3 3.3 0 0 1 0 4.6M15.2 5.6a6.2 6.2 0 0 1 0 8.8' }],
  soundLow: [HORN, { d: 'M13.1 7.7a3.3 3.3 0 0 1 0 4.6' }],
  soundOff: [HORN, { d: 'm13.4 8 4 4m0-4-4 4' }],
  full: [{ d: 'M4 7.4V5c0-.6.4-1 1-1h2.4M12.6 4H15c.6 0 1 .4 1 1v2.4M16 12.6V15c0 .6-.4 1-1 1h-2.4M7.4 16H5c-.6 0-1-.4-1-1v-2.4' }],
  fullOff: [{ d: 'M7.6 4v2.6c0 .6-.4 1-1 1H4M16 7.6h-2.6c-.6 0-1-.4-1-1V4M12.4 16v-2.6c0-.6.4-1 1-1H16M4 12.4h2.6c.6 0 1 .4 1 1V16' }],
  back: [{ d: 'm11.6 6.4-3.6 3.6 3.6 3.6' }],
  down: [{ d: 'm6.4 8.4 3.6 3.6 3.6-3.6' }],
  swap: [{ d: 'M4.6 7.4h10.2M12 4.6l2.8 2.8L12 10.2M15.4 12.6H5.2M8 9.8l-2.8 2.8L8 15.4' }],
  yes: [{ d: 'm5.6 10.4 3 3 5.8-6.4' }],
  comment: [{ d: 'M5.4 4.6h9.2c.9 0 1.6.7 1.6 1.6v5.6c0 .9-.7 1.6-1.6 1.6H9.4l-3 2.6v-2.6h-1c-.9 0-1.6-.7-1.6-1.6V6.2c0-.9.7-1.6 1.6-1.6Z' }],
  like: [{ d: 'M10 16.2C6.6 13.6 3.6 11 3.6 7.9c0-2 1.5-3.5 3.4-3.5 1.2 0 2.3.6 3 1.7.7-1.1 1.8-1.7 3-1.7 1.9 0 3.4 1.5 3.4 3.5 0 3.1-3 5.7-6.4 8.3Z' }],
  liked: [{ d: 'M10 16.2C6.6 13.6 3.6 11 3.6 7.9c0-2 1.5-3.5 3.4-3.5 1.2 0 2.3.6 3 1.7.7-1.1 1.8-1.7 3-1.7 1.9 0 3.4 1.5 3.4 3.5 0 3.1-3 5.7-6.4 8.3Z', solid: true }],
  remove: [{ d: 'm6.4 6.4 7.2 7.2m0-7.2-7.2 7.2' }],
  grip: [{ d: 'M6.3999999999999995 5.6a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0ZM6.3999999999999995 10a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0ZM6.3999999999999995 14.4a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0ZM11.200000000000001 5.6a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0ZM11.200000000000001 10a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0ZM11.200000000000001 14.4a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0Z', solid: true }],
  song: [{ d: 'M8 14.6V5.2l7-1.4v9.4' }, { d: 'M8 14.6a2 1.7 0 1 1-4 0 2 1.7 0 0 1 4 0Zm7-1.4a2 1.7 0 1 1-4 0 2 1.7 0 0 1 4 0Z', solid: true }],
  stop: [{ d: 'M6.8 5.4h6.4c.8 0 1.4.6 1.4 1.4v6.4c0 .8-.6 1.4-1.4 1.4H6.8c-.8 0-1.4-.6-1.4-1.4V6.8c0-.8.6-1.4 1.4-1.4Z', solid: true }],
  send: [{ d: 'M10 15.4V4.9M5.4 9.3 10 4.7l4.6 4.6' }],
  films: [{ d: 'M4.4 3.9h3.4c.5 0 .9.4.9.9v3c0 .5-.4.9-.9.9H4.4c-.5 0-.9-.4-.9-.9v-3c0-.5.4-.9.9-.9Zm7.8 0h3.4c.5 0 .9.4.9.9v3c0 .5-.4.9-.9.9h-3.4c-.5 0-.9-.4-.9-.9v-3c0-.5.4-.9.9-.9Zm-7.8 7.4h3.4c.5 0 .9.4.9.9v3c0 .5-.4.9-.9.9H4.4c-.5 0-.9-.4-.9-.9v-3c0-.5.4-.9.9-.9Zm7.8 0h3.4c.5 0 .9.4.9.9v3c0 .5-.4.9-.9.9h-3.4c-.5 0-.9-.4-.9-.9v-3c0-.5.4-.9.9-.9Z' }],
  star: [{ d: 'm10 3.5 2 4.1 4.5.6-3.3 3.2.8 4.5-4-2.1-4 2.1.8-4.5-3.3-3.2 4.5-.6Z' }],
  add: [{ d: 'M10 4.6v10.8M4.6 10h10.8' }],
};
export function icon(name) {
  const el = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ class: 'icon', viewBox: '0 0 20 20', 'aria-hidden': 'true', 'data-icon': name })) el.setAttribute(k, v);
  for (const { d, solid } of SIGNS[name]) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    if (solid) p.setAttribute('class', 'solid');
    el.append(p);
  }
  return el;
}
// Puts the sign on a button that stands, where it is another one than before, with its name and key over it when it
// is pointed at.
export function sign(button, name, label, key = '') {
  if (button.querySelector('.icon')?.dataset.icon === name && button.getAttribute('aria-label') === label) return;
  button.replaceChildren(icon(name), h('span', { class: 'cut-tip', 'aria-hidden': 'true' }, label, key ? h('kbd', { text: key }) : null));
  button.setAttribute('aria-label', label);
}
// The sign of a player on the picture of what can be played: Play, and while it plays `ends`, Pause or Stop. `was` is
// the one that stands there already. Where the picture is a button itself it is a sign alone (`tag`).
export function playSign(was, plays, run, { tag = 'button', ends = 'Pause' } = {}) {
  const el = was ?? h(tag, { class: 'cut-glass picture-play', ...(tag === 'button' ? { type: 'button' } : { 'aria-hidden': 'true' }), onmousedown: (ev) => ev.preventDefault(), onclick: (ev) => { ev.stopPropagation(); run(); } });
  const label = plays ? ends : 'Play';
  if (el.dataset.sign !== label) { el.dataset.sign = label; el.replaceChildren(icon(label.toLowerCase())); }
  if (tag === 'button') el.setAttribute('aria-label', label);
  return el;
}
