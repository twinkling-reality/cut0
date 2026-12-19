// The style page: writes each token's value, read from board.css, under the element that uses it,
// so the page shows the tokens without holding a copy of them. Below the tokens, the shared parts
// that mark where he is, drawn by their own modules on made-up data.
import { h } from './view.js';
import { frameLine, frameOf, setViews, viewsRow } from './frame.js';
import { groupsList, groupsStep, groupsReveal } from './groups.js';
import { fadeHead } from './fade.js';

const css = getComputedStyle(document.documentElement);
for (const e of document.querySelectorAll('[data-token]')) {
  e.textContent = e.dataset.token.split(' ').map((name) => css.getPropertyValue(name).trim()).join('; ');
}

// The row of pages, as the top line draws it; Q, E and a press move the bar.
const PAGES = ['Film', 'Library', 'Breakdown', 'Review', 'Techniques', 'Agents', 'Settings'].map((label) => ({ id: label.toLowerCase(), label }));
const barBox = document.querySelector('[data-demo=bar]');
let page = 'breakdown';
function drawBar() {
  if (!barBox) return;
  const line = frameLine(h('div', {}), frameOf(), [h('span', { class: 'frame-title', text: 'A made-up trip' })], viewsRow(page));
  Object.assign(line.style, { left: '0px', width: `${barBox.clientWidth}px` });
  barBox.replaceChildren(line);
}
setViews(PAGES, (id) => { page = id; drawBar(); });
drawBar();
addEventListener('resize', drawBar);

// The left list, made up: rows under no heading, six headings, one long, one of nine rows, counts
// up to four digits.
const row = (key, text, count) => ({ key, text, count });
const LIST = {
  loose: [row('all', 'All clips', 1284), row('used', 'Used in the film', 212)],
  sections: [
    { key: 'people', heading: 'People', count: 9, rows: [row('mara', 'Mara', 412), row('theo', 'Theo', 388), row('ines', 'Ines', 240), row('kofi', 'Kofi', 133), row('ana', 'Ana', 97), row('ravi', 'Ravi', 61), row('june', 'June', 40), row('sol', 'Sol', 12), row('bea', 'Bea', 3)] },
    { key: 'places', heading: 'Places', count: 4, rows: [row('harbour', 'Harbour', 310), row('ridge', 'Ridge path', 144), row('market', 'Night market', 96), row('ferry', 'Ferry', 48)] },
    { key: 'moments', heading: 'Moments', count: 1042, rows: [row('to-camera', 'To camera', 618), row('speech', 'Background speech', 301), row('quiet', 'Quiet', 123)] },
    { key: 'road', heading: 'Seen from the road between the two towns on the second and the third day', count: 3, rows: [row('pass', 'The pass', 28), row('lake', 'Lake shore', 19), row('bridge', 'Old bridge', 7)] },
    { key: 'light', heading: 'Light', count: 4, rows: [row('morning', 'Morning', 220), row('midday', 'Midday', 180), row('golden', 'Golden hour', 140), row('night', 'Night', 66)] },
    { key: 'shots', heading: 'Kind of shot', count: 3, rows: [row('wide', 'Wide', 480), row('close', 'Close', 350), row('detail', 'Detail', 90)] },
  ],
};
const ONE = { sections: [{ key: 'songs', heading: 'Songs', count: 4, rows: [row('s1', 'Harbour lights', 3), row('s2', 'Slow walk', 2), row('s3', 'Ferry horn', 1), row('s4', 'Night market', 1)] }] };

const STATES = {
  live: { ...LIST, open: 'places', chosen: 'ridge' },
  open: { ...LIST, open: 'people', chosen: 'golden' },
  closed: { ...LIST, open: null, chosen: 'used' },
  scrolled: { ...LIST, open: 'people', chosen: 'june' },
  single: { ...ONE, chosen: 's2' },
};
// What a press or a key reached, taken as these lists take it: a row is chosen, a strip opens or
// closes, a fold unfolds.
const take = (data, next) => ({ ...data, ...(next.open !== undefined ? { open: next.open } : {}), ...(next.row != null ? { chosen: next.row } : {}),
  ...(next.unfold ? { sections: data.sections.map((s) => (s.key === next.unfold ? { ...s, unfolded: true } : s)) } : {}) });
function drawList(name) {
  const box = document.querySelector(`[data-demo=${name}]`);
  if (!box) return;
  const data = STATES[name];
  box.replaceChildren(groupsList(data, (next) => { STATES[name] = take(data, next); drawList(name); }, { label: `Made-up groups, ${name}` }));
  return box;
}
for (const name of Object.keys(STATES)) drawList(name);
const scrolled = document.querySelector('[data-demo=scrolled]');
if (scrolled) { groupsReveal(scrolled); fadeHead(scrolled); }

// Up and Down walk the first list.
addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
  const next = groupsStep(STATES.live, ev.key === 'ArrowUp' ? -1 : 1);
  ev.preventDefault();
  if (!next) return;
  STATES.live = take(STATES.live, next);
  drawList('live');
  groupsReveal(document.querySelector('[data-demo=live]'));
});

// The chosen row's band on a plain list of words, as the middle box's rows will take it.
const band = document.querySelector('[data-demo=band]');
const WORDS = [['A shot holds on the harbour', '0:12'], ['Two people talk over the music', '1:40'], ['The ferry horn cuts a line', '2:05'], ['Night market, no one to camera', '3:31']];
let bandAt = 1;
function drawBand() {
  if (!band) return;
  band.replaceChildren(...WORDS.map(([t, v], i) => h('p', { class: `hover-band${i === bandAt ? ' chosen-band' : ''}`, 'data-row': String(i), onclick: () => { bandAt = i; drawBand(); } }, h('span', { text: t }), h('span', { text: v }))));
}
drawBand();
