// Ideas: the canvas of a film. Every movie they were sent for one part of it, each under the idea it tries, with what they said of it.
//
//   left     the parts of the film, each with how many tries it has
//   middle   the canvas: what they liked before in such a place of any of their films, then one idea after the other, its tries in the order
//            they were sent. An idea that came out of a try stands under it, with a line from the one to the other. What an agent is about to
//            make stands last, as an empty frame. It is moved with two fingers or by dragging, and made smaller and larger by pinching
//   right    the one in hand, playing; all they said of it, how they took it, and one field for what they want to say of it now
//
// What belongs to which idea, and how an answer was meant, an agent wrote down (tries.mjs). How they took it they can say themselves here, and
// that holds. Reads /api/board/film-places?project= (place-pages.mjs); writes `precedent` at `try:<n>`.
import { h, fill } from './view.js';
import { sheet } from './live.js';
import { openPage } from './page.js';
import { clipsById } from './clips.js';
import { clipAsk, stillsKeeper } from './grid.js';
import { notRead, waiting } from './waiting.js';
import { fadeHead } from './fade.js';
import { playSign } from './icons.js';
import { layOut, layOutWhole } from './ideas-layout.js';
import { playerOf } from './place-play.js';
import { placeFile } from './taste.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const KIND = { opening: 'Opening', change: 'Changes', ending: 'Ending', moment: 'Other' };
// Praised or let pass, to a person it is the same word.
const TOOK = { liked: 'Liked', yes: 'Liked', partly: 'Partly Liked', no: 'Turned Down' };
// A card: its picture, one line on when and how they took it, and three lines of what they said.
// A card, and how high the picture on it is. On a phone two of them stand beside each other, and the ideas under one another: there is no room
// for the way from one to the next, which is told with the one in hand.
const CARD = { w: 200, h: 198, still: 112 };
const onPhone = (room) => { const w = Math.floor((room - 20) / 2); const still = Math.round((w * 9) / 16); return { w, h: still + 86, still }; };
const LEAST = 0.3;
const MOST = 1.6;
// The large picture takes at most this share of the height.
const LARGE = 0.44;
const GAP = 12;
const SPLIT = 0.67;

const list = (x) => (Array.isArray(x) ? x : []);
const pad = (n) => String(n).padStart(2, '0');
const when = (at, { clock = true } = {}) => { const d = new Date(at ?? NaN); return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${MONTHS[d.getMonth()]}${clock ? `, ${pad(d.getHours())}:${pad(d.getMinutes())}` : ''}`; };
const quoted = (t) => `\u201c${t.trim()}\u201d`;
const quiet = (ev) => ev.preventDefault();
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const same = (t) => String(t).trim().toLowerCase();

let I = null;
export const ideasOpen = () => !!I;
export function closeIdeas() { const was = I; I = null; was?.page?.close(); }
// Something changed in cut0 (app.js, from the live stream).
export const ideasChanged = () => I?.room?.changed();

// film(id, place): goes to a film, at a place of it.
export async function openIdeas({ api, project, title, film = () => {}, closed = () => {} }) {
  if (I) return;
  const me = I = { page: null, room: null };
  await Promise.all(['page', 'taste', 'ideas'].map(sheet));
  if (I !== me) return;
  const page = me.page = openPage({ name: 'ideas-page', label: 'Ideas', here: 'ideas', title, order: ['parts'], field: false, split: SPLIT, closed: () => { I = null; closed(); } });
  me.room = page.add(canvasRoom(page, { api, project, film }));
  page.show(me.room, 'parts', null);
  await me.room.load();
}

function canvasRoom(page, { api, project, film: goFilm }) {
  const R = { read: null, wrong: null, part: null, hand: null, movie: 0, zoom: 1, all: null, busy: false, line: null, draft: new Map(), plane: null, drag: null, ended: false, soon: 0, goes: null };
  const urls = new Map(); // a clip -> where its file is, where a place they liked has no copy of its own
  const keeper = stillsKeeper(api, () => page.drawSoon());
  const plane = h('div', { class: 'id-plane' });
  const mid = h('div', { class: 'id-mid pg-mid' }, plane);
  const large = h('div', { class: 'ts-large pg-one' });
  const detail = h('div', { class: 'ts-detail pg-one scroll-fade' });
  const write = h('textarea', { class: 'field id-write pg-one', rows: '1', maxlength: '2000', spellcheck: 'true' });
  const el = h('div', { class: 'taste ideas' }, mid, large, detail, write);
  const player = playerOf({ large, draw: () => page.drawSoon() });
  const wait = waiting(page.el, () => { const { grid: g, right: r, top } = page.lay ?? { grid: { x: 240, y: 60, w: 600 }, right: { x: 960, r: innerWidth - 36 }, top: 60 }; const c = page.small ? onPhone(g.w - 16) : CARD;
    const on = [...Array(6).keys()].map((i) => [g.x + 8 + (i % 3) * (c.w + 20), g.y + 34 + Math.floor(i / 3) * (c.h + 66), c.w, c.still]).filter(([x, , w]) => x + w <= g.x + g.w);
    return [...on, ...(page.small ? [] : [[r.x, top, r.r - r.x, Math.round(((r.r - r.x) * 9) / 16)]])].map((pic) => ({ pic }));
  });

  // ---------- what there is ----------

  const partOf = (t) => t.part ?? KIND[t.where];
  const tries = (part = R.part) => list(R.read?.tries).filter((t) => part === null || same(partOf(t)) === same(part));
  // The parts of the film: its opening first, its ending last, and between them as they came up.
  function parts() {
    const by = new Map();
    for (const t of list(R.read?.tries)) { const k = same(partOf(t)); by.set(k, { key: k, text: by.get(k)?.text ?? partOf(t), where: by.get(k)?.where ?? t.where, n: (by.get(k)?.n ?? 0) + 1 }); }
    for (const x of list(R.read?.ideas)) { const k = same(KIND[x.where]); if (!by.has(k)) by.set(k, { key: k, text: KIND[x.where], where: x.where, n: 0 }); }
    const at = (p) => (p.where === 'opening' ? 0 : p.where === 'ending' ? 2 : p.key === same(KIND.moment) ? 3 : 1);
    return [...by.values()].sort((a, b) => at(a) - at(b));
  }
  const whereNow = () => parts().find((p) => p.key === same(R.part ?? ''))?.where ?? null;
  // What they liked in such a place before, over all their films; of what is no such place there is too much to stand here.
  const liked = () => { const w = whereNow(); const here = new Set(tries().map((t) => t.id)); return !w || w === 'moment' ? [] : list(R.read?.liked).filter((p) => p.where === w && p.state === 'liked' && !here.has(p.id)); };
  const next = () => { const w = whereNow(); return list(R.read?.ideas).filter((x) => x.where === w && same(KIND[w]) === same(R.part ?? '')); };
  // One after the other: { id, name, tries: [card], from, moved }, moved: the part it came from, where that is another one.
  function ideas() {
    const out = []; const by = new Map(); const all = new Map(list(R.read?.tries).map((t) => [t.id, t]));
    const was = liked();
    if (was.length) out.push({ id: 'liked', name: 'What You Liked', cards: was, from: null });
    for (const t of tries()) {
      const name = t.idea ?? t.name ?? KIND[t.where]; const k = t.idea ? same(name) : t.id;
      const had = by.get(k);
      if (had) { had.cards.push(t); continue; }
      const up = t.after ? all.get(t.after) ?? null : null;
      const here = up && same(partOf(up)) === same(partOf(t));
      const one = { id: `i:${k}`, name, cards: [t], from: here ? up.id : null, moved: up && !here ? partOf(up) : null };
      by.set(k, one); out.push(one);
    }
    for (const x of next()) out.push({ id: `n:${x.id}`, name: 'Next', cards: [{ ...x, next: true }], from: null });
    return out;
  }
  const cards = () => ideas().flatMap((i) => i.cards.map((c) => ({ i, c })));
  const inHand = () => cards().find(({ c }) => c.id === R.hand) ?? null;
  const movies = (c) => (c?.movies ?? (c && !c.next ? [c] : []));
  const movieOf = (c) => movies(c)[R.movie] ?? movies(c)[0] ?? null;

  async function load() {
    const first = !R.read;
    try {
      const r = await api.read(`/api/board/film-places?${new URLSearchParams({ project })}`);
      if (R.ended) return;
      Object.assign(R, { read: r, wrong: null });
    } catch (e) { if (R.ended) return; R.wrong = e?.line ?? 'The ideas of this film could not be read.'; }
    wait.done();
    const all = parts();
    // It opens where something happened last.
    if (!all.some((p) => p.key === same(R.part ?? ''))) { const last = list(R.read?.tries).at(-1); R.part = (last ? all.find((p) => p.key === same(partOf(last))) : all[0])?.text ?? null; }
    if (!inHand()) hold(tries().at(-1) ?? cards()[0]?.c ?? null, first ? 'start' : 'nearest');
    const ids = [...new Set(liked().filter((p) => !p.copy && p.clip).map((p) => `${p.film} ${p.clip.asset}`))].map((x) => x.split(' ')).filter(([, id]) => !urls.has(id));
    for (const film of new Set(ids.map(([f]) => f))) { const ask = ids.filter(([f]) => f === film).map(([, id]) => id); for (const id of ask) urls.set(id, null); clipsById(api, film, ask, 'url').then((found) => { for (const id of ask) urls.set(id, found.get(id)?.url ?? null); if (!R.ended) page.drawSoon(); }, () => {}); }
    page.draw();
  }
  function hold(c, goes = 'nearest') {
    if (R.hand !== (c?.id ?? null)) { player.stop(); R.movie = 0; }
    Object.assign(R, { hand: c?.id ?? null, line: null, goes });
  }

  // ---------- pictures ----------

  const shapeOf = (m) => (m?.copy ? m.copy.width / m.copy.height : 16 / 9);
  function pictureOf(c, m, where) {
    if (m?.copy) return h('img', { class: 'ts-img', src: placeFile(m.copy, 'picture'), alt: '', draggable: 'false' });
    return c.clip ? keeper.pick([clipAsk(c.film, c.clip.asset, (c.clip.from_s + c.clip.to_s) / 2, c.clip.to_s)], `${where}:${c.id}`)?.img ?? null : null;
  }
  const fileOf = (c, m) => (m?.copy ? { url: placeFile(m.copy, 'movie'), from: 0, to: m.copy.long_s } : c?.clip && urls.get(c.clip.asset) ? { url: urls.get(c.clip.asset), from: c.clip.from_s, to: c.clip.to_s } : null);
  const handFile = () => { const c = inHand()?.c; return fileOf(c, movieOf(c)); };

  // ---------- what they do ----------

  function press() { const f = handFile(); if (!f) return; player.press(f); page.draw(); }
  function take(c, pressed = false) { hold(c); if (pressed) page.chose(); page.draw(); }
  function step(d) { const all = cards(); const i = all.findIndex(({ c }) => c.id === R.hand); if (all[i + d]) take(all[i + d].c); }
  async function send(op) {
    if (R.busy) return false;
    Object.assign(R, { busy: true, line: null });
    page.draw();
    let ok = true;
    try { await api.act([{ op: 'precedent', project, scope: 'item', ...op }]); } catch (e) { ok = false; R.line = e?.line ?? 'Nothing was changed.'; }
    if (R.ended) return ok;
    R.busy = false;
    if (ok) await load();
    page.draw();
    return ok;
  }
  // What it is that they speak of, for the agent that reads it.
  const about = (i, c) => (c.next ? `Of what is about to be made: ${c.text}` : `Of the try ${c.n}, "${i.name}", ${partOf(c)}, sent ${when(c.time)}: ${movieOf(c)?.file ?? c.file}`).slice(0, 2000);
  const at = (c) => (c.next ? {} : { origin: `try:${c.n}` });
  const canSay = (c) => !!c && (c.next || Number.isInteger(c.n));
  async function say() {
    const it = inHand(); const text = write.value.trim();
    if (!canSay(it?.c) || !text) return;
    if (await send({ kind: 'note', text, context: about(it.i, it.c), ...at(it.c) })) { R.draft.delete(it.c.id); if (R.hand === it.c.id) write.value = ''; write.blur(); page.draw(); }
  }
  // How they took it, said by themselves: what an agent read in their words holds no more.
  const took = (i, c, yes) => send({ ...(yes ? { kind: 'pick', pick: i.name } : { kind: 'rejection', question: i.name }), context: about(i, c), ...at(c), ...(c.took_by ? { supersedes: [c.took_by] } : {}) });
  const untook = (c) => send({ kind: 'reversal', supersedes: [c.took_by], ...at(c) });
  write.addEventListener('input', () => { if (R.hand) R.draft.set(R.hand, write.value); });
  write.addEventListener('focus', () => page.drawSoon());
  write.addEventListener('blur', () => page.drawSoon());

  // ---------- the canvas ----------

  function zoomTo(z, x = mid.clientWidth / 2, y = mid.clientHeight / 2) {
    const to = clamp(z, Math.min(LEAST, whole()), MOST);
    if (to === R.zoom) return;
    const k = to / R.zoom; const [l, t] = [(mid.scrollLeft + x) * k - x, (mid.scrollTop + y) * k - y];
    R.zoom = to;
    plane.style.zoom = String(to);
    Object.assign(mid, { scrollLeft: l, scrollTop: t });
    page.drawSoon();
  }
  const whole = () => (R.plane ? clamp(Math.min((mid.clientWidth - 16) / R.plane.w, (mid.clientHeight - 16) / R.plane.h), 0.1, 1) : 1);
  // all: everything of the part at once, laid out as wide as that takes, and what it was laid out for. A press more and it is at full size again.
  function fit() { if (R.all === null) R.all = ''; else { R.all = null; R.zoom = 1; hold(inHand()?.c, 'center'); } page.draw(); }
  mid.addEventListener('wheel', (ev) => {
    if (!ev.ctrlKey) return;
    ev.preventDefault();
    const b = mid.getBoundingClientRect();
    zoomTo(R.zoom * Math.exp(-ev.deltaY * 0.01), ev.clientX - b.left, ev.clientY - b.top);
  }, { passive: false });
  // Dragged by its ground, and by a card too: a press that moved is no press.
  mid.addEventListener('pointerdown', (ev) => { if (ev.button === 0 && ev.pointerType === 'mouse') R.drag = { x: ev.clientX, y: ev.clientY, l: mid.scrollLeft, t: mid.scrollTop, on: false }; });
  const move = (ev) => {
    const d = R.drag;
    if (!d) return;
    if (!d.on && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 5) return;
    if (!d.on) { d.on = true; mid.classList.add('drags'); }
    Object.assign(mid, { scrollLeft: d.l - (ev.clientX - d.x), scrollTop: d.t - (ev.clientY - d.y) });
  };
  const drop = () => { const was = R.drag; R.drag = null; mid.classList.remove('drags'); if (!was?.on) return; const none = (ev) => { ev.stopPropagation(); ev.preventDefault(); }; addEventListener('click', none, { capture: true, once: true }); setTimeout(() => removeEventListener('click', none, { capture: true }), 0); };
  addEventListener('pointermove', move);
  addEventListener('pointerup', drop);

  const filmOf = (c) => list(R.read?.liked).find((p) => p.id === c.id)?.film_title ?? c.film_title ?? null;
  const headOf = (i, c) => (c.next ? null : i.id === 'liked' ? [filmOf(c)] : [TOOK[c.state] ?? null, when(c.time)]).filter(Boolean).join(' \u00b7 ');
  function wordsOf(i, c) {
    if (c.next) return c.text;
    if (i.id === 'liked') return c.name ?? c.why ?? (c.said[0] ? quoted(c.said[0].text) : '');
    const w = c.said.find((x) => x.text);
    return w ? (w.by === 'agent' ? w.text : quoted(w.text)) : 'Nothing said yet';
  }
  function cardEl(i, c, pos, size) {
    const on = R.hand === c.id; const img = c.next ? null : pictureOf(c, movies(c)[0], 'mid'); const n = movies(c).length;
    return h('button', { class: `id-card${on ? ' on' : ''}${c.state === 'no' ? ' no' : ''}${c.liked ? ' liked' : ''}${c.next ? ' next' : ''}`, type: 'button', 'data-card': c.id, 'aria-pressed': String(on), 'aria-label': [i.name, c.next ? 'Next' : headOf(i, c)].filter(Boolean).join(', '),
      style: { left: `${pos.x}px`, top: `${pos.y}px`, width: `${size.w}px`, height: `${size.h}px` }, onmousedown: quiet, onclick: () => (on && !page.small ? press() : take(c, true)) },
      c.next ? null : h('span', { class: `id-pic${img ? '' : ' none'}`, style: { height: `${size.still}px` } }, img, n > 1 ? h('span', { class: 'id-many', text: `${n} Movies` }) : null),
      c.next ? null : h('span', { class: 'id-when', text: headOf(i, c) }), h('span', { class: `id-words${!c.next && !c.said?.length ? ' none' : ''}`, text: wordsOf(i, c) }));
  }
  const NS = 'http://www.w3.org/2000/svg';
  function linesEl(lines, w, hh) {
    const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({ class: 'id-lines', width: w, height: hh, viewBox: `0 0 ${w} ${hh}`, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
    for (const d of lines) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
    return svg;
  }
  function middle(lay) {
    Object.assign(mid.style, lay.box);
    const all = ideas();
    const none = R.wrong && !R.read ? notRead(R.wrong, () => load()) : R.read && !all.length ? h('p', { class: 'ts-none', text: 'No ideas yet. Each movie your agent sends you stands here, with what you say about it.' }) : null;
    if (none || !all.length) { fill(plane, [none].filter(Boolean)); Object.assign(plane.style, { width: '', height: '' }); R.plane = null; return; }
    const they = all.map((i) => ({ id: i.id, tries: i.cards.map((c) => c.id), from: page.small ? null : i.from })); const room = lay.grid.w; const card = page.small ? onPhone(room - 16) : CARD; const { still } = card;
    if (page.small && R.all !== null) Object.assign(R, { all: null, zoom: 1 });
    R.plane = R.all === null ? layOut(they, { card, room: room - 16, still }) : layOutWhole(they, { card, room: room - 16, tall: mid.clientHeight - 32, still });
    const of = R.all === null ? null : JSON.stringify([they, room, mid.clientHeight]);
    const fitted = of !== R.all;
    if (fitted) { R.all = of; R.zoom = R.plane.zoom; }
    const P = R.plane; const by = new Map(P.ideas.map((x) => [x.id, x]));
    const kept = fitted ? [0, 0] : [mid.scrollLeft, mid.scrollTop];
    Object.assign(plane.style, { width: `${P.w}px`, height: `${P.h}px`, zoom: String(R.zoom) });
    fill(plane, [linesEl(P.lines, P.w, P.h), ...all.flatMap((i) => { const at = by.get(i.id); return [
      h('h3', { class: 'id-name', 'data-idea': i.id, style: { left: `${at.x}px`, top: `${at.y}px`, width: `${Math.max(card.w, at.w)}px` } }, h('span', { text: i.name }), i.moved ? h('span', { class: 'id-from', text: `from ${i.moved}` }) : null),
      ...i.cards.map((c) => cardEl(i, c, P.cards.get(c.id), card))]; })]);
    [mid.scrollLeft, mid.scrollTop] = kept;
    if (R.goes) { const goes = R.goes; R.goes = null; plane.querySelector('.id-card.on')?.scrollIntoView({ block: goes === 'start' ? 'end' : goes, inline: goes === 'start' ? 'nearest' : goes }); }
  }

  // ---------- the one in hand ----------

  // Pressed by themselves it holds, and pressed again it is taken back; before that it is how an agent read their words.
  const two = (c, i) => h('div', { class: 'id-took' },
    h('div', { class: `ts-two${['liked', 'yes', 'no'].includes(c.state) ? '' : ' open'}`, role: 'group', 'aria-label': 'Your Answer', 'aria-busy': R.busy ? 'true' : null }, ...[[true, 'Liked', c.liked], [false, 'Turned Down', c.state === 'no']].map(([yes, label, on]) => h('button', { class: `ts-opt${on ? ' on' : ''}`, type: 'button', text: label, 'aria-pressed': String(on), onmousedown: quiet, onclick: () => (!on ? took(i, c, yes) : c.took_by ? untook(c) : null) }))),
    c.state && !c.took_by ? h('span', { class: 'ts-by', text: `${c.state === 'partly' ? 'Partly liked, as' : 'As'} your agent read it` }) : null);
  function told({ i, c }) {
    if (c.next) return [h('div', { class: 'ts-head' }, h('h2', { class: 'ts-title', text: 'Next' })), h('p', { class: 'ts-why', text: c.text }), h('p', { class: 'id-note', text: 'Your agent is about to make this. Say so now if it should be something else.' })];
    const before = i.id === 'liked';
    const up = c.after ? list(R.read?.tries).find((t) => t.id === c.after) : null;
    const all = movies(c);
    const said = c.said.filter((w) => w.text);
    return [
      all.length > 1 ? h('div', { class: 'id-movies' }, ...all.map((m, k) => h('button', { class: `id-movie${k === R.movie ? ' on' : ''}`, type: 'button', 'aria-label': `Movie ${k + 1}`, 'aria-pressed': String(k === R.movie), onmousedown: quiet, onclick: () => { player.stop(); R.movie = k; page.draw(); } }, pictureOf(c, m, `movie${k}`), h('span', { text: String(k + 1) })))) : null,
      h('div', { class: 'ts-head' }, h('h2', { class: 'ts-title', text: before ? c.name ?? KIND[c.where] : i.name }), before ? h('button', { class: 'ts-film', type: 'button', text: filmOf(c) ?? 'Film', onclick: () => goFilm(c.film, c) }) : h('span', { class: 'id-sent', text: when(c.time) })),
      before || !Number.isInteger(c.n) ? c.why ? h('p', { class: 'ts-why' }, c.why, h('span', { class: 'ts-by', text: c.by === 'them' ? 'Your words' : 'Read by an agent' })) : null : two(c, i),
      ...said.map((w) => h('blockquote', { class: 'ts-said id-said', 'data-word': w.id }, ...(w.by === 'agent' ? [w.text, h('span', { class: 'ts-by', text: 'Worded by an agent' })] : [quoted(w.text)]), h('time', { text: when(w.time) }))),
      said.length ? null : h('p', { class: 'id-note', text: 'You said nothing about it yet.' }),
      c.also?.length ? h('p', { class: 'id-note', text: `The same answer as to ${c.also.length === 1 ? 'the one' : `the ${c.also.length}`} sent with it.` }) : null,
      up ? h('p', { class: 'id-note' }, 'Came out of ', h('button', { class: 'ts-link', type: 'button', text: up.idea ?? KIND[up.where], onmousedown: quiet, onclick: () => { R.part = partOf(up); take(up); } })) : null,
      c.told ? h('div', { class: 'id-told' }, h('h3', { text: 'Sent With' }), h('p', { text: c.told })) : null,
    ].filter(Boolean);
  }
  function right(lay) {
    const it = inHand();
    for (const x of [large, detail]) x.hidden = !it;
    write.hidden = !canSay(it?.c);
    if (!it) { player.stop(); return; }
    const { x, r } = lay.right; const H = lay.bottom - lay.top; const m = movieOf(it.c);
    large.hidden = !m;
    const shape = shapeOf(m); const w = Math.round(Math.min(r - x, (lay.small ? 0.4 : LARGE) * H * shape)); const hh = m ? Math.round(w / shape) : 0;
    if (m) {
      Object.assign(large.style, { left: `${x}px`, top: `${lay.top}px`, width: `${w}px`, height: `${hh}px` });
      const img = pictureOf(it.c, m, 'large'); const file = fileOf(it.c, m);
      large.classList.toggle('none', !img);
      large.classList.toggle('sound', player.sound);
      large.onclick = file ? press : null;
      fill(large, [img, file ? player.el : null, file ? h('i', { class: 'ts-line' }) : null, file ? playSign(large.querySelector('.picture-play'), player.plays(), press) : null].filter(Boolean));
      player.show(file, { still: page.small });
    } else player.stop();
    const foot = write.hidden ? 0 : 44; const top = lay.top + (hh ? hh + GAP : 0);
    Object.assign(detail.style, { left: `${x - 8}px`, top: `${top}px`, width: `${r - x + 16}px`, maxHeight: `${lay.bottom - top - foot}px` });
    fill(detail, told(it), it.c.id);
    fadeHead(detail);
    if (!write.hidden) {
      Object.assign(write.style, { left: `${x}px`, top: `${lay.bottom - 32}px`, width: `${r - x}px`, height: '32px' });
      const words = it.c.next ? 'Say what it should be instead' : 'Say something about this one';
      if (write.placeholder !== words) { write.placeholder = words; write.setAttribute('aria-label', words); }
      const draft = R.draft.get(it.c.id) ?? '';
      if (document.activeElement !== write && write.value !== draft) write.value = draft;
    }
    player.follow();
  }

  const typing = () => document.activeElement === write;
  const room = {
    el, shows: true, load,
    sections: () => [{ key: 'parts', heading: 'Parts', count: R.read ? parts().length : null, rows: parts().map((p) => ({ key: `part:${p.key}`, text: p.text, count: p.n || null })) }],
    chosen: () => [`part:${same(R.part ?? '')}`],
    take(row) { const p = parts().find((x) => `part:${x.key}` === row); if (!p) return; R.part = p.text; if (!inHand()) hold(tries().at(-1) ?? cards()[0]?.c ?? null, 'start'); },
    draw(lay) { wait.draw(); middle(lay); right(lay); keeper.askSoon(); },
    said: () => R.line ?? (R.read ? R.wrong : null),
    again: () => (!R.line && R.wrong ? () => load() : null),
    hand: () => R.hand,
    commands: () => (typing() ? [{ id: 'send', keys: ['Return'], label: 'Send' }, { id: 'out', keys: ['Esc'], label: 'Back' }] : [
      { id: 'groups', keys: ['\u2191', '\u2193'], label: 'Parts' }, cards().length > 1 ? { id: 'step', keys: ['\u2190', '\u2192'], label: 'Tries' } : null, handFile() ? { id: 'play', keys: ['Space'], label: player.plays() ? 'Pause' : 'Play' } : null,
      R.plane && !page.small && (R.all === null ? R.zoom !== 1 || whole() < 0.99 : R.zoom < 0.99) ? { id: 'fit', keys: ['F'], label: R.all === null ? 'Show All' : 'Full Size' } : null, canSay(inHand()?.c) ? { id: 'write', keys: ['C'], label: 'Comment' } : null].filter(Boolean)),
    command(id) { if (id === 'play') press(); else if (id === 'step') step(1); else if (id === 'fit') fit(); else if (id === 'write') write.focus(); else if (id === 'send') say(); else if (id === 'out') write.blur(); },
    typing,
    key(ev) {
      if (typing()) {
        if (ev.key === 'Escape') { write.blur(); return true; }
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); say(); return true; }
        return false;
      }
      const k = ev.key.toLowerCase();
      if (k === ' ') { press(); return true; }
      if (k === 'arrowleft' || k === 'arrowright') { step(k === 'arrowleft' ? -1 : 1); return true; }
      if (k === 'f' && R.plane) { fit(); return true; }
      if (k === 'c' && canSay(inHand()?.c)) { write.focus(); return true; }
      return false;
    },
    back() { if (!typing()) return false; write.blur(); return true; },
    leave: player.stop,
    changed() { clearTimeout(R.soon); R.soon = setTimeout(() => { if (!R.ended && !R.busy) load(); }, 400); },
    end() {
      R.ended = true;
      clearTimeout(R.soon);
      removeEventListener('pointermove', move); removeEventListener('pointerup', drop);
      wait.done(); player.end(); keeper.stop();
    },
  };
  return room;
}
