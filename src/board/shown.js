// Shown: what an agent put in front of the person in their chat (chat-view.mjs), the same stretches
// in the same order, opened here from the chat's OPEN IN CUT0 or from the address its answer gives.
//
// It is the version page (shots.js) with a chat's selection in place of a version's shots, and it is
// drawn with that page's own parts and its sheet (shots.css): the pictures in Review's grid (grid.js)
// with one line under each, the chosen mark, and on the right the one in hand, large and playing,
// with its name, where it is, why it is there and its facts. There is no left list: the grid has
// that room. Left and Right take a stretch, Space plays from it to the last, Esc goes to the film.
//
// Of a clip he can say yes or no before any cut: K keeps those seconds for the film, X leaves them out,
// and the same key takes it back. It stands under the picture and in the facts, as on the version page,
// and what he told his agent in the chat stands there too (moments-said.mjs).
//
// Read: /api/board/shown (the stretches, every word on them said by cut0), /api/board/stills and
// /api/board/preview (the picture of each, and a small copy of the one in hand).
import { h, fill } from './view.js';
import { filmTitle, frameLine, frameBar, viewsRow, message } from './frame.js';
import { PAGES } from './page-words.js';
import { setPicture } from './picture.js';
import { layoutOf, tileLay, shapeOf, sizeIn, stillsKeeper, clipAsk, GAP, UNDER, FADE } from './grid.js';
import { styled, markEl } from './shots.js';
import { byYou, refusalLine } from './kept.js';
import { unlike } from './cut-said.js';

const AGAIN_MS = 1000;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
let S = null;
export const shownOpen = () => !!S;

export async function openShown({ api, project, title, shown, closed = () => {} } = {}) {
  if (S || !api || !project) return;
  S = { api, project, title, closed, read: null, again: () => api.read(`/api/board/shown?${new URLSearchParams({ shown: shown ?? '' })}`), acts: Promise.resolve(), refusal: null, line: null, list: [], at: 0, copies: new Map(), playing: false, video: null, later: 0, tiles: [], k: stillsKeeper(api, () => draw()), speechBusy: false, speechSaved: null, speechError: null };
  const me = S;
  await styled();
  if (S !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  try { me.read = await me.again(); } catch (e) { me.gone = e?.status === 404; me.line = e?.line ?? 'cut0 could not be reached.'; }
  if (S !== me) return;
  me.list = me.read?.items ?? [];
  if (me.read && !me.list.length) me.line = me.read.held ? 'Everything asked for is held.' : 'Nothing was found.';
  draw();
}

export function closeShown() {
  if (!S) return;
  const was = S;
  drop();
  was.k.stop();
  clearTimeout(was.later);
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  was.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  S = null;
  was.closed();
}

function build() {
  const list = h('div', { class: 'sv-list' }, h('div', { class: 'sv-space' }));
  list.addEventListener('scroll', () => list.classList.toggle('scrolled', list.scrollTop > 0), { passive: true });
  const P = { top: h('header', { class: 'sv-top' }), banner: h('div', { class: 'sv-unsearched', hidden: true }), list, large: h('div', { class: 'sv-large', onclick: () => play() }), words: h('div', { class: 'sv-words' }), commands: h('div', { class: 'sv-commands' }) };
  S.el = h('section', { class: 'shots-view', 'data-view': 'shown', 'aria-label': 'Shown in a chat' }, P.top, P.banner, P.list, P.large, P.words, P.commands);
  S.parts = P;
  document.body.append(S.el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
}

async function toggleSpeech(next, { isUndo = false } = {}) {
  const me = S;
  if (!me || me.speechBusy || !me.read) return;
  const prev = me.read.speech_shared === true;
  me.speechBusy = true;
  me.speechError = null;
  draw();
  try {
    await me.api.act([{ op: 'setting', project: me.project, name: 'share.speech', value: next }]);
    if (S !== me) return;
    me.read.speech_shared = next;
    me.speechSaved = isUndo ? { line: 'Undone', undoValue: null } : { line: 'Saved', undoValue: prev };
  } catch (e) {
    if (S !== me) return;
    me.speechError = e?.line ?? 'cut0 could not be reached. Nothing was changed.';
  }
  me.speechBusy = false;
  draw();
}

// ---------- his yes and his no ----------

const SAYS = { yes: 'Kept', no: 'Left Out' };
// What he said of a clip: as he pressed just now, else as cut0 has it.
const saysOf = (x) => (x.doing ? x.doing.says : x.answer?.says ?? null);
const answers = (x) => (!x?.moment ? [] : [
  { id: 'keep', keys: ['K'], ...(saysOf(x) === 'yes' ? { label: 'Stop Keeping', says: null } : { label: 'Keep', says: 'yes' }) },
  { id: 'out', keys: ['X'], ...(saysOf(x) === 'no' ? { label: 'Put Back', says: null } : { label: 'Leave Out', says: 'no' }) },
]);
const PUT = {
  yes: (m) => ({ op: 'keep', asset: m.asset, in: m.in, out: m.out, moment: true }),
  no: (m) => ({ op: 'precedent', kind: 'rejection', scope: 'item', origin: m.origin, rejected: [{ option: m.words }] }),
};
// Shown as done at once and sent after the one before it: what he said before is taken back, and the new word put in its place.
// Refused, cut0's line says why, and the page shows what there is.
function say(x, says) {
  const me = S;
  if (x.doing) return;
  me.refusal = null;
  x.doing = { says, time: new Date().toISOString() };
  draw();
  me.acts = me.acts.then(async () => {
    try {
      await me.api.act([...unlike(me.project, x.answer?.of ?? [], x.answer?.says === 'no' ? 'Not left out any more.' : undefined), ...(says ? [{ project: me.project, ...PUT[says](x.moment) }] : [])]);
    } catch (e) { me.refusal = { of: x, line: refusalLine(e) }; }
    const now = await me.again().catch(() => null);
    for (const y of now?.items ?? []) Object.assign(me.list.find((z) => z.i === y.i) ?? {}, { answer: y.answer });
    x.doing = null;
    if (S === me) draw();
  });
}

// ---------- the copy that plays ----------

const here = () => S.list[S.at] ?? null;
const copyOf = (x) => S.copies.get(x?.i) ?? null;
// The small copy of the stretch in hand, asked for once and read again until it is made.
async function want(x, again = false) {
  if (!x?.ask || (copyOf(x) && !again)) return;
  const me = S;
  S.copies.set(x.i, { status: 'asked' });
  const r = await me.api.post('/api/board/preview', x.ask).catch(() => ({ status: 'failed' }));
  if (S !== me) return;
  S.copies.set(x.i, r);
  if (r.status === 'pending' || r.status === 'waiting') me.later = setTimeout(() => { if (S === me && here() === x) want(x, true); else S?.copies.delete(x.i); }, AGAIN_MS);
  draw();
}
function drop() {
  const v = S.video;
  if (!v) return;
  S.video = null;
  v.el.pause();
  v.el.removeAttribute('src');
  v.el.load();
  v.el.remove();
}
function videoOf(x) {
  const c = copyOf(x);
  if (S.video?.x === x) return S.video.el;
  drop();
  if (c?.status !== 'ready' || !c.url) return null;
  const el = h('video', { class: 'picture sv-video', playsinline: '', preload: 'auto' });
  const mine = () => S?.video?.el === el;
  el.addEventListener('loadeddata', () => { if (mine()) draw(); });
  el.addEventListener('ended', () => {
    if (!mine()) return;
    const then = S.list.findIndex((y, i) => i > S.at && y.ask);
    if (then < 0) { S.playing = false; draw(); } else take(then);
  });
  el.addEventListener('error', () => { if (mine()) { drop(); S.copies.set(x.i, { status: 'failed' }); draw(); } });
  el.src = c.url;
  S.video = { x, el };
  return el;
}
function run() {
  const el = S.video?.el;
  if (!el || !S.playing || !el.paused || el.ended) return;
  el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });
}
function play() {
  if (!here()?.ask) return;
  S.playing = !S.playing;
  if (S.playing && S.video?.el.ended) S.video.el.currentTime = 0;
  if (!S.playing) S.video?.el.pause();
  draw();
}
function take(i) {
  S.at = clamp(i, 0, S.list.length - 1);
  if (!here()?.ask) S.playing = false;
  draw();
  const t = S.tiles[S.at];
  t?.scrollIntoView({ block: 'nearest' });
}

// ---------- drawing ----------

const stillOf = (x) => (x?.still ? (x.still.asset ? clipAsk(S.project, x.still.asset, x.still.in_s, x.still.out_s) : x.ask) : null);
const pictureOf = (x, place) => { const ask = stillOf(x); return ask ? S.k.pick([ask], place) : null; };

function draw() {
  if (!S?.el) return;
  const lay = layoutOf(innerWidth, innerHeight);
  lay.list = { ...lay.list, x: lay.left.x, w: lay.left.r - lay.left.x - 14 };
  frameLine(S.parts.top, lay.fr, [filmTitle(S.title), S.read ? h('span', { class: 'sv-count', text: S.read.line }) : null].filter(Boolean), viewsRow('film', true));
  const showSpeechBar = S.read?.unsearched === 'speech';
  S.parts.banner.hidden = !showSpeechBar;
  if (showSpeechBar) {
    const on = S.read.speech_shared === true;
    fill(S.parts.banner, [
      h('div', { class: 'sv-unsearched-copy' },
        h('span', { class: 'sv-unsearched-title', text: 'Spoken Words' }),
        h('span', { class: 'sv-unsearched-line', text: 'What people say was not searched. Agents can search what is said in your footage. The words leave this Mac.' }),
        S.speechError ? h('span', { class: 'sv-unsearched-err', text: S.speechError }) : null),
      h('div', { class: 'sv-unsearched-acts' },
        S.speechSaved ? h('span', { class: 'sv-unsearched-saved', role: 'status', 'aria-live': 'polite', text: S.speechSaved.line }) : null,
        S.speechSaved?.undoValue !== null && S.speechSaved?.undoValue !== undefined ? h('button', { type: 'button', class: 'sv-unsearched-undo', 'data-undo': 'shown-speech', disabled: S.speechBusy, text: 'Undo', onclick: () => toggleSpeech(S.speechSaved.undoValue, { isUndo: true }) }) : null,
        h('button', { type: 'button', class: 'st-switch', role: 'switch', 'aria-checked': String(on), 'aria-label': 'Spoken Words', 'data-speech-switch': 'shown', disabled: S.speechBusy, onclick: () => toggleSpeech(!on) },
          h('span', { class: `switch-sign${on ? ' on' : ''}` }))),
    ]);
    Object.assign(S.parts.banner.style, { left: `${lay.left.x}px`, top: `${lay.top}px`, width: `${lay.right.r - lay.left.x}px` });
    const barH = Math.ceil(S.parts.banner.getBoundingClientRect().height) + 12;
    lay.top += barH;
    lay.list = { ...lay.list, y: lay.list.y + barH, h: Math.max(80, lay.list.h - barH) };
  }
  if (S.gone && !S.el.querySelector('.only')) S.el.append(message(PAGES.shownGone));
  S.k.wants.clear();
  want(here());
  drawChosen(lay);
  drawTiles(lay);
  const plays = S.list.some((x) => x.ask);
  const own = answers(here());
  // In a window too narrow for all of them the arrows give way, and keep working.
  frameBar(S.parts.commands, lay.fr, [
    S.list.length > 1 && !(own.length && innerWidth < 580) && { id: 'lines', keys: ['←', '→'], label: 'Clips' },
    plays && { id: 'play', keys: ['Space'], label: S.playing ? 'Pause' : 'Play' },
    ...own,
    { id: 'film', keys: ['Esc'], label: 'Film' },
  ].filter(Boolean), (id) => (id === 'lines' ? take(S.at + 1) : id === 'play' ? play() : id === 'film' ? closeShown() : say(here(), own.find((c) => c.id === id).says)), S.at);
  run();
  S.k.askSoon();
}

function drawTiles(lay) {
  const box = S.parts.list;
  const space = box.firstChild;
  Object.assign(box.style, { left: `${lay.list.x - 8}px`, top: `${lay.list.y - 8}px`, width: `${lay.list.w + 30}px`, height: `${lay.list.h + 8}px` });
  if (!S.list.length) { space.replaceChildren(...(S.line && !S.gone ? [h('p', { class: 'sv-pale sv-empty', text: S.line })] : [])); return; }
  const { cols, cw, rowH } = tileLay(lay);
  if (S.tiles.length !== S.list.length) {
    S.tiles = S.list.map((_, i) => h('button', { class: 'sv-tile', type: 'button', onclick: () => take(i) }, h('span', { class: 'sv-pic' }), h('span', { class: 'sv-tile-at' })));
    S.mark = markEl();
    space.replaceChildren(...S.tiles, S.mark);
  }
  S.list.forEach((x, i) => {
    const el = S.tiles[i];
    const [left, top] = [8 + (i % cols) * (cw + GAP), 8 + Math.floor(i / cols) * rowH];
    Object.assign(el.style, { transform: `translate(${left}px, ${top}px)`, width: `${cw}px`, height: `${rowH - GAP}px` });
    const pic = pictureOf(x, `tile ${i}`);
    const [pw, ph] = sizeIn(cw, pic?.img);
    setPicture(el.firstChild, pw, ph, pic?.img ?? null, pic ? 'waiting' : 'none');
    Object.assign(el.firstChild.style, { left: `${(cw - pw) / 2}px`, top: `${cw - ph}px` });
    const said = SAYS[saysOf(x)];
    el.setAttribute('aria-label', [x.name, x.at, x.ask ? null : 'Not in cut0', said].filter(Boolean).join(', '));
    fill(el.lastChild, said ? [h('span', { class: 'sv-when', text: x.at }), ' ', h('span', { class: 'sv-kept', text: said })] : [x.at]);
    el.classList.toggle('out', saysOf(x) === 'no');
    el.lastChild.style.top = `${cw + UNDER}px`;
    el.classList.toggle('chosen', i === S.at);
    if (i === S.at) Object.assign(S.mark.style, { transform: `translate(${left + (cw - pw) / 2 - 4}px, ${top + cw - ph - 4}px)`, width: `${pw + 8}px`, height: `${ph + 8}px` });
  });
  space.style.height = `${8 + Math.ceil(S.list.length / cols) * rowH + FADE}px`;
}

// The one in hand, as the version page has it: the picture with the words under it, or beside it
// where it is upright.
function drawChosen(lay) {
  const P = S.parts;
  const x = here();
  const rw = lay.right.r - lay.right.x;
  P.large.style.display = x ? '' : 'none';
  if (!x) { P.words.replaceChildren(); return; }
  const says = saysOf(x);
  const facts = [says && [SAYS[says], byYou((x.doing ?? x.answer).time)], ['Said', x.said], ['Loud', x.loud], x.sound === false && ['Sound', 'None'], !x.ask && ['Clip', 'Not in cut0'], copyOf(x)?.status === 'failed' && ['Copy', 'Could not be made']].filter((f) => f && f[1]);
  fill(P.words, [
    h('p', { class: 'sv-name', text: x.name ?? x.number ?? '' }),
    h('p', { class: 'sv-sub', text: [x.name ? x.number : null, x.at].filter(Boolean).join(', ') }),
    ...(S.refusal?.of === x ? [h('p', { class: 'sv-sentence', 'data-said': 'refused', role: 'alert', text: S.refusal.line })] : []),
    ...(x.why ? [h('p', { class: 'sv-sentence', text: x.why })] : []),
    ...(facts.length ? [h('dl', { class: 'sv-rows' }, ...facts.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]))] : []),
  ]);
  const el = x.ask ? videoOf(x) : null;
  // The still until the copy can be seen.
  const img = el?.readyState >= 2 ? el : pictureOf(x, 'large')?.img ?? null;
  const a = img ? shapeOf(img) : 16 / 9;
  Object.assign(P.words.style, { width: `${rw}px`, maxHeight: '' });
  const wide = a >= 1;
  const ph = wide ? Math.max(80, Math.min(0.5 * innerHeight, lay.bottom - lay.top - P.words.scrollHeight - 24, rw / a)) : Math.max(120, Math.min(0.68 * innerHeight, lay.bottom - lay.top, (0.5 * rw - 32) / a));
  const at = wide ? { x: lay.right.x, y: lay.top + ph + 24 } : { x: lay.right.x + ph * a + 32, y: lay.top };
  Object.assign(P.words.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${lay.right.r - at.x}px`, maxHeight: `${Math.max(0, lay.bottom - at.y)}px` });
  Object.assign(P.large.style, { left: `${lay.right.x}px`, top: `${lay.top}px` });
  setPicture(P.large, ph * a, ph, img);
}

function onKey(ev) {
  if (!S || ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const own = answers(here()).find((c) => c.keys[0] === ev.key.toUpperCase());
  const run = own ? () => { if (!ev.repeat) say(here(), own.says); } : { ArrowLeft: () => take(S.at - 1), ArrowUp: () => take(S.at - 1), ArrowRight: () => take(S.at + 1), ArrowDown: () => take(S.at + 1), ' ': play, Escape: closeShown }[ev.key];
  if (!run) return;
  ev.preventDefault();
  run();
}
