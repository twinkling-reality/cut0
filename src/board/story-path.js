// One story as a line through its pictures (story-page.js): in the order they are told, higher where it goes well for
// the people in it, lower where it goes wrong, each picture with its job under it. Going to another story, or changing
// this one, every picture travels to its new place and the line with it, so that what another order does is seen. A
// dotted line joins the one in hand to the one it sets up or answers.
//
// The places are worked out (layPath), the pictures go there on springs, and the line is drawn through them wherever
// they are, so that they never part. One that is dragged is wherever the pointer has it, and the line goes through it.
import { h } from './view.js';
import { calmNow } from './motion.js';
import { happeningOf } from './story-moves.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// Around the pictures: the sides, what stands over them, the job under each.
export const EDGE = { side: 28, top: 70, foot: 26, job: 20, tie: 48 };
// On a phone what it costs stands over the card's line, not in it.
const PHONE = { ...EDGE, side: 16, top: 44, tie: 16 };
const PICTURE = { most: 124, least: 26, gap: 18, close: 5, high: 38, apart: 230 };
// How stiff: a picture is where it goes after about 0.4 s.
const SPRING = 15;

// How well it goes at each place: what was said, and on the way between the two beside it where nobody said (one just put
// in). Before the first and after the last that was said it goes back to neither, so that one that is lowered lowers itself
// and not the whole story.
export function feelsOf(moments) {
  const said = moments.map((m) => (Number.isFinite(m.feel) ? clamp(m.feel, -1, 1) : null));
  return said.map((f, i) => {
    if (f !== null) return f;
    const a = said.findLastIndex((x, k) => k < i && x !== null);
    const b = said.findIndex((x, k) => k > i && x !== null);
    const [from, to] = [a, b < 0 ? said.length : b];
    return ((said[from] ?? 0) * (to - i) + (said[to] ?? 0) * (i - from)) / (to - from);
  });
}
// What a place does for a story by where it stands, with the word for it: { word, line }, or null where it stands on the way.
const OPENING = { word: 'Opening', line: 'What is seen first is a promise: from here on one waits for it.' };
const TURN = { word: 'Turning Point', line: 'It goes the other way here, and one wants to know how it ends.' };
const LOW = { word: 'Low Point', line: 'The worst it gets. The longer it lasts, the more what comes after counts.' };
const CLIMAX = { word: 'Climax', line: 'What everything before it was for. Little needs to come after it.' };
const LAST = { word: 'Last Image', line: 'What is seen last is what stays with one.' };
export function doesAt(moments, i) {
  const n = moments.length;
  if (i < 0 || i >= n) return null;
  if (!i) return OPENING;
  if (i === n - 1) return LAST;
  const feels = feelsOf(moments);
  const inner = feels.slice(1, -1);
  const low = inner.indexOf(Math.min(...inner)) + 1;
  if (feels[low] < 0 && i === low) return LOW;
  const after = feels[low] < 0 ? inner.slice(low) : inner;
  const best = after.length ? inner.length - after.length + after.indexOf(Math.max(...after)) + 1 : -1;
  if (i === best && feels[i] > 0) return CLIMAX;
  return feels[i] < 0 && feels[i - 1] >= 0 ? TURN : null;
}
// Where each picture stands in a card w by hh: { pw, ph, at: [{ x, y }] (its middle), zero (the height of neither well nor
// wrong) }. Many of them become narrow and stay as high as can be seen; few begin at the left and leave the rest free.
// `most`: how far it goes well or wrong at the very top and foot of the card.
export function layPath(moments, w, hh, most = 1, edge = EDGE) {
  const n = Math.max(1, moments.length);
  const wide = w - 2 * edge.side;
  const each = wide / n;
  const pw = Math.round(clamp(each - (each > 70 ? PICTURE.gap : PICTURE.close), PICTURE.least, Math.min(PICTURE.most, (hh - edge.top - edge.foot) * 0.52)));
  const ph = Math.round(Math.max(pw * 9 / 16, Math.min(PICTURE.high, pw * 1.3)));
  const top = edge.top + ph / 2;
  const low = hh - edge.foot - edge.job - ph / 2;
  const y = (f) => top + ((1 - clamp(f / most, -1, 1)) / 2) * (low - top);
  const x = (i) => edge.side + pw / 2 + i * (n === 1 ? 0 : Math.min(PICTURE.apart, (wide - pw) / (n - 1)));
  // How well it goes at a height: what a picture put there says.
  const feel = (at) => Math.round(clamp(1 - (2 * (at - top)) / (low - top || 1), -1, 1) * most * 20) / 20;
  return { pw, ph, zero: y(0), y, x, feel, at: feelsOf(moments).map((f, i) => ({ x: x(i), y: y(f) })) };
}
// The line through points: level where it leaves one and where it comes to the next.
export const pathOf = (pts) => pts.map(({ x, y }, i) => {
  if (!i) return `M${x.toFixed(1)} ${y.toFixed(1)}`;
  const a = pts[i - 1];
  const m = (x - a.x) / 2;
  return `C${(a.x + m).toFixed(1)} ${a.y.toFixed(1)} ${(x - m).toFixed(1)} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
}).join('');
// Where the line is a share of the way from one to the next.
export function between(a, b, t) {
  const m = (b.x - a.x) / 2;
  const [p, q, r, s] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
  return { x: p * a.x + q * (a.x + m) + r * (b.x - m) + s * b.x, y: p * a.y + q * a.y + r * b.y + s * b.y };
}
// The middle of a job: under its picture, and whole at the card's two sides.
export const jobAt = (x, wide, w) => clamp(x, 8 + wide / 2, Math.max(8 + wide / 2, w - 8 - wide / 2));
// Which of the jobs can be read: { [i]: true }. Each stands under its picture, `wide[i]` px wide; one that would lie over
// another job or another picture is left out, and the one in hand never is, then those where most is said: the highest,
// the lowest and the ends.
export function jobsShown({ at, pw, ph }, wide, hand = -1, w = Infinity) {
  const n = at.length;
  const mean = at.reduce((s, p) => s + p.y, 0) / (n || 1);
  const order = at.map((p, i) => ({ i, weight: i === hand ? 1e9 : (i === 0 || i === n - 1 ? 1e6 : 0) + Math.abs(p.y - mean) })).sort((a, b) => b.weight - a.weight);
  const box = (i) => ({ l: jobAt(at[i].x, wide[i], w) - wide[i] / 2, r: jobAt(at[i].x, wide[i], w) + wide[i] / 2, t: at[i].y + ph / 2 + 3, b: at[i].y + ph / 2 + 3 + EDGE.job });
  const pic = (i) => ({ l: at[i].x - pw / 2 - 3, r: at[i].x + pw / 2 + 3, t: at[i].y - ph / 2 - 3, b: at[i].y + ph / 2 + 2 });
  const over = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  const taken = [];
  const out = {};
  for (const { i } of order) {
    const b = box(i);
    if (i !== hand && (taken.some((x) => over(b, x)) || at.some((_, k) => k !== i && over(b, pic(k))))) continue;
    out[i] = true;
    taken.push(b);
  }
  return out;
}
// Which of the places along the card a pointer at x is nearest to. They are those of a story that has the dragged one in
// it, so that it is the same place whichever side the pointer came from. Right between two it is the later one: it goes
// between the two that stand there.
export const placeAt = (x, places) => places.reduce((best, p, i) => (Math.abs(p - x) <= Math.abs(places[best] - x) + 0.5 ? i : best), 0);

let ruler = null;
export function wideOf(text, font) {
  ruler ??= document.createElement('canvas').getContext('2d');
  ruler.font = font;
  return ruler.measureText(text).width;
}

// Each place is known by its key: its happening, or that with ~2 where it stands in the story again (story-moves.js, keyed).
// `picture(id, el, w, hh)` puts a happening's picture in its box; `press(id)` one is pressed; `from(id)` where one that comes
// in comes from, as a box on the screen, or null; `grab(ev, id)` a press on one that may become a drag; `write(id, words)`
// what a place is for was written under it; `mark(id)` what stands on its picture, or null.
export function createPath({ picture, press, from = () => null, grab = () => {}, write = null, word = () => null, mark = () => null }) {
  const lines = svg('svg', { class: 'sp-lines', 'aria-hidden': 'true' });
  const zero = lines.appendChild(svg('line', { class: 'sp-zero' }));
  const line = lines.appendChild(svg('path', { class: 'sp-line' }));
  const gone = lines.appendChild(svg('path', { class: 'sp-line sp-gone' }));
  const tie = lines.appendChild(svg('path', { class: 'sp-tie' }));
  const now = h('i', { class: 'sp-now', 'aria-hidden': 'true', hidden: true });
  const well = h('span', { class: 'sp-axis', text: 'Goes Well' });
  const wrong = h('span', { class: 'sp-axis', text: 'Goes Wrong' });
  const list = h('div', { class: 'sp-moments', role: 'list', 'aria-label': 'The story, in its order' });
  const el = h('div', { class: 'sp-path' }, lines, well, wrong, list, now);
  const bodies = new Map(); // by its key: { el, x, y, w, h, to: { x, y }, speed: { x, y } }
  let order = []; // their keys in the story's order, the dragged one among them
  let lay = null;
  let box = [0, 0]; // what it was laid out in
  let edge = EDGE;
  let hand = null;
  let answers = null; // the one the dotted line goes to
  let drag = null; // { id, x, y } in this card
  let plays = null; // { i, share }
  let turning = 0;
  let last = 0;
  let writes = null; // the happening whose place is being named

  // What a place is for is written where it stands, under the picture in hand.
  const field = h('input', { class: 'field sp-job-field', type: 'text', maxlength: '16', placeholder: 'What is it for?', 'aria-label': 'What it is for here', spellcheck: 'false', autocomplete: 'off', enterkeyhint: 'done', hidden: true,
    onkeydown: (ev) => { if (ev.isComposing || !['Enter', 'Escape'].includes(ev.key)) return; ev.preventDefault(); ev.stopImmediatePropagation(); written(ev.key === 'Enter'); },
    onblur: () => written(true) });
  function written(keeps) {
    const id = writes;
    if (!id) return;
    writes = null;
    const words = field.value.trim();
    const was = field.dataset.was;
    field.hidden = true;
    bodies.get(id)?.el.firstChild.focus({ preventScroll: true });
    if (keeps && words !== was) write(id, words || null); else again?.();
  }
  if (write) el.append(field);
  let again = null;
  function name(id) {
    const job = bodies.get(id)?.el.querySelector('.sp-job');
    if (!write || !job) return;
    writes = id;
    field.value = field.dataset.was = job.classList.contains('unsaid') ? '' : job.textContent;
    // The word for such a place, as a help to name it.
    const is = word(id);
    field.placeholder = is ? `${is}?` : 'What is it for?';
    again?.();
    field.focus();
    field.select();
  }

  const make = (id) => {
    const pic = h('span', { class: 'sp-pic' });
    const b = h('button', { class: 'sp-moment', type: 'button', 'data-happening': happeningOf(id), 'data-place': id, onclick: (ev) => { if (id === hand && ev.target.closest('.sp-job')) name(id); else press(id); }, onpointerdown: (ev) => { if (!(id === hand && ev.target.closest('.sp-job'))) grab(ev, id); }, ondragstart: (ev) => ev.preventDefault() }, h('span', { class: 'sp-mark' }, pic, h('span', { class: 'sp-is', 'aria-hidden': 'true' })), h('span', { class: 'sp-job' }));
    return h('div', { class: 'sp-item', role: 'listitem' }, b);
  };

  // `moments` with `title` where nobody gave it a job; `dragged`: { id, x, y, at } or null.
  function draw(as) {
    again = () => draw(as);
    const { moments: given, w, hh, most = 1, phone = false, hand: h1, quick = false, dragged = null, titleOf, dark = null, playing = null } = as;
    const moments = given.map((m) => (m.key ? m : { ...m, key: m.happening }));
    drag = dragged;
    plays = playing;
    hand = h1;
    const rest = dragged ? moments.filter((m) => m.key !== dragged.id) : moments;
    const shown = dragged?.at != null ? [...rest.slice(0, dragged.at), { ...(moments.find((m) => m.key === dragged.id) ?? { happening: dragged.id, key: dragged.id, job: null, feel: null }) }, ...rest.slice(dragged.at)] : rest;
    edge = phone ? PHONE : EDGE;
    box = [w, hh, most, edge];
    lay = layPath(shown, ...box);
    order = shown.map((m) => m.key);
    el.style.width = `${w}px`;
    el.style.height = `${hh}px`;
    for (const [k, v] of Object.entries({ x1: 0, x2: w, y1: lay.zero, y2: lay.zero })) zero.setAttribute(k, String(v));
    well.style.top = `${edge.top - 20}px`;
    wrong.style.top = `${hh - edge.foot + 2}px`;
    el.classList.toggle('none', !shown.length);
    el.classList.toggle('thin', lay.pw < 60);
    const font = getComputedStyle(el).getPropertyValue('--sp-job-font');
    const own = shown.map((m) => m.job ?? titleOf(m.happening));
    // A job is whole; a title in its place gives way to the room there is.
    const room = Math.max(90, (lay.x(1) - lay.x(0) || w) - 8);
    const words = own.map((t, i) => (shown[i].job ? t : write && shown[i].key === hand && !dragged && !playing ? 'What is it for?' : cutTo(t, room, font)));
    const wides = words.map((t) => wideOf(t, font) + 12);
    const jobs = jobsShown(lay, wides, shown.findIndex((m) => m.key === hand), w);
    const there = new Set(order);
    for (const [id, b] of bodies) if (!there.has(id)) leave(id, b);
    shown.forEach((m, i) => {
      const id = m.key;
      let b = bodies.get(id);
      const to = lay.at[i];
      if (!b) {
        const at = quick || calmNow() ? null : from(id);
        const here = at && el.getBoundingClientRect();
        b = { el: make(id), x: at ? at.x + at.width / 2 - here.x : to.x, y: at ? at.y + at.height / 2 - here.y : to.y, speed: { x: 0, y: 0 }, came: !at };
        bodies.set(id, b);
        if (b.came && !quick && !calmNow()) b.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      }
      b.to = to;
      // In the list as in the story, for who hears it read.
      if (list.children[i] !== b.el) list.insertBefore(b.el, list.children[i] ?? null);
      const button = b.el.firstChild;
      const on = id === hand;
      button.classList.toggle('on', on);
      button.classList.toggle('dragged', dragged?.id === id);
      button.classList.toggle('pale', !!dark && !dark.has(id));
      if (on) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
      const is = mark(m.happening);
      button.setAttribute('aria-label', [[m.job, titleOf(m.happening)].filter(Boolean).join(': '), is?.words].filter(Boolean).join('. '));
      const sign = button.firstChild.lastChild;
      if (sign.dataset.is !== (is?.name ?? '')) { sign.dataset.is = is?.name ?? ''; sign.replaceChildren(...(is ? [is.icon()] : [])); }
      const job = button.lastChild;
      if (job.textContent !== words[i]) job.textContent = words[i];
      job.hidden = !jobs[i];
      job.style.left = `${(lay.pw / 2 + jobAt(to.x, wides[i], w) - to.x).toFixed(1)}px`;
      job.classList.toggle('unsaid', !m.job);
      job.style.visibility = writes === id ? 'hidden' : '';
      if (writes === id) { field.hidden = false; field.style.left = `${clamp(to.x, 84, Math.max(84, w - 84))}px`; field.style.top = `${to.y + lay.ph / 2 + 2}px`; }
      const pic = button.firstChild.firstChild;
      Object.assign(pic.style, { width: `${lay.pw}px`, height: `${lay.ph}px` });
      picture(id, pic, lay.pw, lay.ph);
    });
    if (writes && !there.has(writes)) { writes = null; field.hidden = true; }
    const m = shown.find((x) => x.key === hand);
    // What answers it may say so only at its own end.
    answers = (m?.to && there.has(m.to) ? m.to : shown.find((x) => m && x.to === m.happening)?.key) ?? null;
    if (quick || calmNow()) for (const b of bodies.values()) Object.assign(b, { x: b.to.x, y: b.to.y, speed: { x: 0, y: 0 } });
    turn();
  }
  function leave(id, b) {
    bodies.delete(id);
    if (calmNow() || drag?.id === id) { b.el.remove(); return; }
    b.el.firstChild.disabled = true;
    // A press goes to the one that comes to its place.
    b.el.style.pointerEvents = 'none';
    b.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out', fill: 'forwards' }).finished.then(() => b.el.remove(), () => b.el.remove());
  }

  // One step of the springs, and the line through where they are now.
  function turn() {
    if (turning) return;
    last = performance.now();
    const step = (t) => {
      turning = 0;
      const dt = Math.min(0.032, Math.max(0.001, (t - last) / 1000));
      last = t;
      let moves = false;
      for (const [id, b] of bodies) {
        if (drag?.id === id && drag.x != null) { Object.assign(b, { x: drag.x, y: drag.y, speed: { x: 0, y: 0 } }); continue; }
        for (const k of ['x', 'y']) {
          const off = b[k] - b.to[k];
          b.speed[k] += (-SPRING * SPRING * off - 2 * SPRING * b.speed[k]) * dt;
          b[k] += b.speed[k] * dt;
          if (Math.abs(b[k] - b.to[k]) > 0.2 || Math.abs(b.speed[k]) > 4) moves = true; else { b[k] = b.to[k]; b.speed[k] = 0; }
        }
      }
      stand();
      if (moves) turning = requestAnimationFrame(step);
    };
    step(last + 1);
  }
  function stand() {
    if (!lay) return;
    // One that stands does so on whole pixels: between two of them its picture and its words are not sharp.
    for (const b of bodies.values()) { const n = b.x === b.to.x && b.y === b.to.y ? 0 : 1; b.el.style.transform = `translate(${(b.x - lay.pw / 2).toFixed(n)}px, ${(b.y - lay.ph / 2).toFixed(n)}px)`; }
    const pts = order.map((id) => bodies.get(id)).filter(Boolean);
    line.setAttribute('d', pathOf(pts));
    // While it plays what has been told is in the colour, and what is to come is not.
    el.classList.toggle('plays', !!plays);
    const a = plays && pts[plays.i];
    const b = plays && pts[plays.i + 1];
    gone.setAttribute('d', a ? pathOf(pts.slice(0, plays.i + 1)) : '');
    now.hidden = !a;
    if (a) { const p = b ? between(a, b, clamp(plays.share, 0, 1)) : a; now.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`; }
    const [p, q] = [bodies.get(hand), bodies.get(answers)];
    if (!p || !q || drag) return tie.setAttribute('d', '');
    const [s, e] = p.x < q.x ? [p, q] : [q, p];
    const [sy, ey] = [s.y - lay.ph / 2 - 9, e.y - lay.ph / 2 - 9];
    // Over whatever stands between them, as far as the card goes.
    const over = pts.filter((x) => x.x > s.x && x.x < e.x).map((x) => x.y - lay.ph / 2 - 16);
    // The curve goes three quarters of the way to where it is drawn towards.
    const high = Math.max((edge.tie - Math.min(sy, ey) / 4) / 0.75, Math.min(sy, ey, ...over) - 26);
    tie.setAttribute('d', `M${s.x.toFixed(1)} ${sy.toFixed(1)}C${s.x.toFixed(1)} ${high.toFixed(1)} ${e.x.toFixed(1)} ${high.toFixed(1)} ${e.x.toFixed(1)} ${ey.toFixed(1)}`);
  }

  return {
    el, draw,
    name,
    get writes() { return writes; },
    // How well it goes at a height of this card, and the heights a picture can have in it.
    feelAt: (y) => lay?.feel(y) ?? null,
    heights: () => [lay?.y(1e9) ?? 0, lay?.y(-1e9) ?? 0],
    // The places there are for a pointer that carries this one: their middles, in this card.
    places: (id) => layPath([...order.filter((x) => x !== id), id].map(() => ({})), ...box).at.map((p) => p.x),
    // The one nearest to a place along the card.
    nearest: (x) => order.map((id) => [id, Math.abs((bodies.get(id)?.to.x ?? 1e9) - x)]).sort((a, b) => a[1] - b[1])[0]?.[0] ?? null,
    placeOf: (id) => bodies.get(id)?.el.firstChild.getBoundingClientRect() ?? null,
    button: (id) => bodies.get(id)?.el.firstChild ?? null,
    // How far it has played, between two drawings.
    at(playing) { plays = playing; if (!turning) stand(); },
    // One lifted out of the page's own hand: it goes to its place from where the pointer left it.
    drop() { drag = null; turn(); },
    stop() { cancelAnimationFrame(turning); turning = 0; },
  };
}

// As many whole words as fit.
export function cutTo(text, room, font) {
  if (wideOf(text, font) <= room) return text;
  const words = text.split(' ');
  for (let n = words.length - 1; n > 0; n--) { const t = `${words.slice(0, n).join(' ').replace(/[\s,;:.]+$/, '')}\u2026`; if (wideOf(t, font) <= room) return t; }
  return `${text.slice(0, 8)}\u2026`;
}
