// Shown: what an agent put in front of the person in their chat (chat-view.mjs), the same clips in the same order, opened here from the
// chat's Open in cut0 or from the address its answer gives. It is where he answers them, before there is any cut.
//
// It has the boxes of the Film page (cut-layout.js) and its looks (cut.css), with its own few in shown.css:
//
//   the player     the clip in hand, large, and under it the two ways to play it: its chosen seconds alone, or with Whole Clip all that was
//                  filmed around them. The line beside them is the whole clip with those seconds marked on it
//   beside it      its name, one line with its number, its seconds and its day, what is known of it in short rows, and at the foot his
//                  answer (Yes, No, Not Sure) and a note. Words that stand in the field as he answers are his reason, and go with the answer
//   under both     all of them, small, each with what he said
//
// Several of them (S) are answered at once: one answer, with its words, is saved for each. An answer is saved as it is pressed, and the same
// press takes it back; moments-said.mjs reads it together with what he told his agent in the chat. A version that was shown is only played
// here: he answers it on its own page.
//
// Read: /api/board/shown (every word on a clip is said by cut0), /api/board/stills and /api/board/preview (the pictures, and a small copy of
// the seconds in hand), /media/asset/<id>/file (the whole clip, once it is asked for).
import { h, fill } from './view.js';
import { filmTitle, frameOf, frameLine, frameBar, commandButton, viewsRow, message } from './frame.js';
import { boxesOf, phone } from './cut-layout.js';
import { PAGES } from './page-words.js';
import { sheet } from './live.js';
import { lastWins } from './answered.js';
import { notRead, readingLines } from './waiting.js';
import { stillsKeeper, clipAsk } from './grid.js';
import { icon } from './icons.js';
import { clock } from './film-shape.js';
import { dayWords } from './story-days.js';
import { byYou, refusalLine } from './kept.js';
import { unlike } from './cut-said.js';

const AGAIN_MS = 1000;
const MOST = 50; // so many steps go in one act (claims.mjs)
// What he typed and did not send, by the clip it is of, for as long as the page is open.
const drafts = new Map();
let S = null;
export const shownOpen = () => !!S;

export async function openShown({ api, project, title, shown, closed = () => {} } = {}) {
  if (S || !api || !project) return;
  const me = S = {
    api, project, title, closed, shown: shown ?? '', read: null, line: null, list: [], at: 0,
    again: () => api.read(`/api/board/shown?${new URLSearchParams({ shown: shown ?? '' })}`),
    several: null, // the clips that are answered together, by their i, or null
    acts: Promise.resolve(), wrong: null, unplayed: null, copies: new Map(), later: 0, // wrong: of an answer; unplayed: of the whole clip
    whole: false, wants: false, url: null, from: null, // what the video plays, whether he wants it to, and where it begins
    k: stillsKeeper(api, () => draw()), speech: lastWins(() => draw()), speechSaved: null, speechError: null,
  };
  await Promise.all([sheet('cut'), sheet('shown')]);
  if (S !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  await first(me);
}
async function first(me) {
  try { me.read = await me.again(); me.line = null; } catch (e) { me.gone = e?.status === 404; me.line = e?.line ?? 'cut0 could not be reached.'; }
  if (S !== me) return;
  me.list = me.read?.items ?? [];
  if (me.read && !me.list.length) me.line = me.read.held ? 'Everything asked for is held.' : 'Nothing was found.';
  draw();
}

export function closeShown() {
  if (!S) return;
  const was = S;
  S = null;
  if (was.video) { was.video.pause(); was.video.removeAttribute('src'); was.video.load(); }
  was.k.stop();
  clearTimeout(was.later);
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  was.el?.remove();
  document.getElementById('board')?.removeAttribute('inert');
  was.closed();
}

function build() {
  const me = S;
  const video = me.video = h('video', { playsinline: '', preload: 'auto' });
  const line = h('input', { type: 'range', min: '0', step: '0.1', 'aria-label': 'Position', oninput: (ev) => seek(Number(ev.currentTarget.value)), onpointerup: (ev) => ev.currentTarget.blur() });
  me.parts = {
    top: h('header'), speech: h('div', { class: 'shown-speech', hidden: true }), none: h('div', { class: 'cut-none' }), still: h('span', { class: 'shown-still' }), ways: h('div', { class: 'shown-ways' }),
    line, track: h('div', { class: 'shown-track' }, h('i', { class: 'shown-part' }), h('i', { class: 'cut-now' }), line), side: h('aside', { class: 'cut-side' }), strip: h('div', { class: 'shown-strip' }), few: h('div', { class: 'shown-few' }), commands: h('div'),
  };
  const P = me.parts;
  me.player = h('section', { class: 'cut-player' }, h('div', { class: 'cut-picture', onclick: play }, P.still, video), h('div', { class: 'shown-play' }, P.ways, P.track));
  me.el = h('section', { class: 'cut shown', 'data-view': 'shown', 'aria-label': 'Shown in Chat' }, P.top, h('div', { class: 'cut-page' }, P.speech, P.none, me.player, P.side, P.few, P.strip), P.commands);
  const mine = (f) => () => { if (S === me && me.url) f(); };
  video.addEventListener('loadedmetadata', mine(() => { if (me.from !== null) { video.currentTime = me.from; me.from = null; } draw(); }));
  for (const on of ['loadeddata', 'play', 'pause', 'ended']) video.addEventListener(on, mine(draw));
  video.addEventListener('timeupdate', mine(place));
  video.addEventListener('error', mine(failed));
  document.body.append(me.el);
  // The page under it is out of reach, for the keys too.
  document.getElementById('board')?.setAttribute('inert', '');
}

async function toggleSpeech(next, { isUndo = false } = {}) {
  const me = S;
  if (!me?.read) return;
  const prev = me.read.speech_shared === true;
  Object.assign(me, { speechError: null, speechSaved: null });
  const out = await me.speech.set('speech', next, () => me.api.act([{ op: 'setting', project: me.project, name: 'share.speech', value: next }], { shown: true }));
  if (S !== me) return;
  if (out.ok) {
    me.read.speech_shared = out.value;
    me.speechSaved = isUndo ? { line: 'Undone', undoValue: null } : prev === out.value ? null : { line: 'Saved', undoValue: prev };
  } else me.speechError = out.line;
  draw();
}

// ---------- his answers ----------

const ANSWERS = [{ says: 'yes', key: 'Y', label: 'Yes' }, { says: 'no', key: 'N', label: 'No' }, { says: 'unsure', key: 'U', label: 'Not Sure' }];
const labelOf = (says) => ANSWERS.find((a) => a.says === says)?.label ?? null;
const here = () => S.list[S.at] ?? null;
// What he said of a clip: as he pressed just now, else as cut0 has it.
const saysOf = (x) => (x.doing ? x.doing.says : x.answer?.says ?? null);
// Those an answer goes to now, and the words that stand in the field for them.
const inHand = () => (S.several ? S.list.filter((x) => S.several.has(x.i)) : [here()].filter((x) => x?.moment));
const keyNow = () => `${S.shown} ${S.several ? 'several' : here()?.i}`;
const typed = () => (drafts.get(keyNow()) ?? '').trim();

const STEPS = {
  yes: (m, text) => ({ op: 'keep', asset: m.asset, in: m.in, out: m.out, moment: true, ...text }),
  no: (m, text) => ({ op: 'precedent', kind: 'rejection', scope: 'item', origin: m.origin, rejected: [{ option: m.words }], ...text }),
  unsure: (m, text) => ({ op: 'precedent', kind: 'note', scope: 'item', origin: m.unsure, ...text }),
  note: (m, text) => ({ op: 'precedent', kind: 'note', scope: 'item', origin: m.origin, ...text }),
};
const TAKEN_BACK = { yes: 'Not kept any more.', no: 'Not left out any more.', unsure: 'Not open any more.' };
const takeBack = (x) => (x.answer ? unlike(S.project, x.answer.of, TAKEN_BACK[x.answer.says]) : []);

function say(says) {
  const list = inHand();
  const words = typed();
  if (!list.length || list.some((x) => x.doing)) return;
  if (!words && list.every((x) => saysOf(x) === says)) return save(list, null, takeBack);
  save(list, says, (x) => (x.answer?.says !== says ? [...takeBack(x), step(says, x, words)] : words ? [step('note', x, words)] : []));
}
// Words of his with no answer to them, or after it: a note, which settles nothing.
function note() {
  const list = inHand();
  const words = typed();
  if (words && list.length && !list.some((x) => x.doing)) save(list, undefined, (x) => [step('note', x, words)]);
}
const step = (what, x, text) => ({ project: S.project, ...STEPS[what](x.moment, text ? { text } : {}) });

// Shown as done at once, and sent after what was sent before. The steps of one clip stay in one act. Refused, the page shows what there is and
// cut0's own line, and his words stay in the field.
function save(list, says, stepsOf) {
  const me = S;
  const key = keyNow();
  const words = drafts.get(key);
  me.wrong = null;
  for (const x of list) x.doing = { says: says === undefined ? x.answer?.says ?? null : says, time: says === undefined ? x.answer?.time : new Date().toISOString() };
  draw();
  me.acts = me.acts.then(async () => {
    const acts = [[]];
    for (const steps of list.map(stepsOf)) { if (acts.at(-1).length + steps.length > MOST) acts.push([]); acts.at(-1).push(...steps); }
    let line = null;
    try { for (const ops of acts) if (ops.length) await me.api.act(ops, { shown: true }); } catch (e) { line = refusalLine(e); }
    const now = await me.again().catch(() => null);
    for (const { i, answer, notes, in_film } of now?.items ?? []) Object.assign(me.list.find((x) => x.i === i) ?? {}, { answer, notes, in_film });
    for (const x of list) x.doing = null;
    if (!line && drafts.get(key) === words) drafts.delete(key);
    if (S !== me) return;
    if (line) me.wrong = { key, line }; else if (me.several && keyNow() === key) me.several = null;
    draw();
  });
}

// ---------- several at once ----------

const several = () => { S.several = S.several ? null : new Set(inHand().map((x) => x.i)); S.wrong = null; draw(); };
function pick(x) {
  if (!x?.moment) return;
  if (!S.several.delete(x.i)) S.several.add(x.i);
  draw();
}
const allIn = () => S.list.every((x) => !x.moment || S.several.has(x.i));
const all = () => { S.several = new Set(allIn() ? [] : S.list.filter((x) => x.moment).map((x) => x.i)); draw(); };

// ---------- what plays ----------

const long = (x) => (S.whole ? x.clip_s ?? (S.video.duration || 0) : x.out_s - x.in_s);
const playing = () => !!S.url && !S.video.paused && !S.video.ended;
const canPlay = (x) => !!x?.ask && S.copies.get(x.i)?.status !== 'failed';
// The small copy of the seconds in hand, asked for once and read again until it is made.
async function want(x, again = false) {
  const me = S;
  if (!x?.ask || (me.copies.has(x.i) && !again)) return;
  me.copies.set(x.i, { status: 'asked' });
  const r = await me.api.post('/api/board/preview', x.ask).catch((e) => ({ status: e?.status === 429 ? 'waiting' : 'failed' }));
  if (S !== me) return;
  const comes = r?.status === 'pending' || r?.status === 'waiting';
  me.copies.set(x.i, comes || r?.status === 'ready' ? r : { status: 'failed' });
  if (comes) me.later = setTimeout(() => { if (S === me && here() === x) want(x, true); else me.copies.delete(x.i); }, AGAIN_MS);
  draw();
}
// The one video has what is in hand, and plays it where he wants it to.
function load() {
  const me = S;
  const x = here();
  const copy = me.copies.get(x?.i);
  const url = (me.whole ? x?.moment && `/media/asset/${x.moment.asset}/file` : copy?.status === 'ready' && copy.url) || null;
  if (url !== me.url) {
    me.url = url;
    if (url) me.video.src = url; else { me.video.removeAttribute('src'); me.video.load(); }
  }
  if (me.wants && url && me.video.paused && !me.video.ended) me.video.play().catch((e) => { if (S === me && e.name === 'NotAllowedError') { me.wants = false; draw(); } });
}
function play() {
  const me = S;
  if (!me.whole && !canPlay(here())) return;
  me.unplayed = null;
  me.wants = !(me.wants && (playing() || me.video.readyState < 3));
  if (!me.wants) me.video.pause(); else if (me.video.ended) me.video.currentTime = 0;
  draw();
}
// All of the clip from its start, or from a place on its line, and back to the chosen seconds.
function whole(from = 0) {
  const me = S;
  if (!here()?.moment) return;
  Object.assign(me, { whole: !me.whole, from: me.whole ? null : from, unplayed: null });
  if (me.whole) me.wants = true;
  draw();
}
function seek(t) {
  const me = S;
  const x = here();
  if (me.whole && me.from !== null) me.from = t; else if (me.whole) me.video.currentTime = t;
  else if (t >= x.in_s && t <= x.out_s && me.url) me.video.currentTime = t - x.in_s;
  else return whole(t);
  place();
}
// Of a clip that does not play, cut0 says why. Its chosen seconds are a file of their own, and may play still.
async function failed() {
  const me = S;
  const x = here();
  const { url } = me;
  if (!me.whole) { me.copies.set(x.i, { status: 'failed' }); return draw(); }
  const r = await fetch(url, { credentials: 'same-origin', headers: { range: 'bytes=0-0' } }).catch(() => null);
  const said = r && !r.ok ? await r.json().catch(() => null) : null;
  if (S !== me || me.url !== url) return;
  Object.assign(me, { whole: false, wants: false, unplayed: said?.line ?? 'This clip does not play here.' });
  draw();
}
function take(i) {
  const me = S;
  const to = Math.min(me.list.length - 1, Math.max(0, i));
  if (to === me.at || to < 0) return;
  Object.assign(me, { at: to, whole: false, from: null, wrong: null, unplayed: null });
  draw();
  me.parts.strip.children[to]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// ---------- drawing ----------

const stillOf = (x) => (x?.still ? (x.still.asset ? clipAsk(S.project, x.still.asset, x.still.in_s, x.still.out_s) : x.ask) : null);
const pictureOf = (x, place) => { const ask = stillOf(x); return ask ? S.k.pick([ask], place)?.img ?? null : null; };

function draw() {
  const me = S;
  if (!me?.el) return;
  const small = phone();
  const P = me.parts;
  const fr = frameOf();
  me.el.classList.toggle('small', small);
  const box = (el, b) => Object.assign(el.style, small ? { left: '', top: '', width: '', height: '' } : { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: b.h ? `${b.h}px` : '' });
  frameLine(P.top, fr, [filmTitle(me.title), me.read ? h('span', { class: 'frame-count', text: me.read.line }) : null].filter(Boolean), viewsRow('film', true));
  if (me.gone && !me.el.querySelector('.only')) me.el.append(message(PAGES.shownGone));
  drawSpeech();
  box(P.speech, { x: fr.left, y: fr.top, w: fr.right - fr.left });
  const under = P.speech.hidden ? 0 : Math.ceil(P.speech.getBoundingClientRect().height) + 12;
  // As the Film page, without the names over its strip.
  const lay = boxesOf(16 / 9, under - 20);
  if (!small) {
    for (const b of [lay.player, lay.side, lay.strip]) b.y += under;
    // In a narrow window the picture is low, and what is known of the clip has the room under it.
    const free = lay.strip.y - 20 - lay.side.y - lay.side.h;
    if (free > 60) lay.side.h += free;
  }
  const x = here();
  P.none.hidden = !!x || !!me.gone;
  fill(P.none, [me.line && !me.read ? notRead(me.line, () => first(me)) : me.line ?? readingLines()]);
  box(P.none, { x: fr.left, y: fr.top + under, w: fr.right - fr.left });
  for (const el of [me.player, P.side, P.few, P.strip]) el.hidden = !x;
  me.k.wants.clear();
  if (x) {
    want(x);
    load();
    box(me.player, lay.player);
    Object.assign(me.player.firstChild.style, { width: `${lay.player.pw}px`, height: `${lay.player.ph}px` });
    P.ways.classList.toggle('short', !small && lay.player.pw < 460);
    drawPlayer(x);
    box(P.side, lay.side ?? {});
    drawSide(x);
    box(P.strip, lay.strip);
    drawStrip(small);
  }
  P.commands.hidden = small;
  if (!small) frameBar(P.commands, fr, commands(), run, me.at);
  me.k.askSoon();
}

function drawSpeech() {
  const me = S;
  const { speech } = me.parts;
  speech.hidden = me.read?.unsearched !== 'speech';
  if (speech.hidden) return;
  const on = me.speech.at('speech', me.read.speech_shared === true);
  const undo = me.speechSaved?.undoValue ?? null;
  fill(speech, [
    h('div', { class: 'shown-speech-words' }, h('b', { text: 'Spoken Words' }), h('span', { text: 'What people say was not searched. Agents can search what is said in your footage. The words leave this Mac.' }), me.speechError ? h('span', { class: 'shown-speech-wrong', role: 'alert', text: me.speechError }) : null),
    me.speechSaved ? h('span', { class: 'shown-speech-saved', role: 'status', text: me.speechSaved.line }) : null,
    undo !== null ? h('button', { type: 'button', class: 'shown-speech-undo', 'data-undo': 'shown-speech', text: 'Undo', onclick: () => toggleSpeech(undo, { isUndo: true }) }) : null,
    h('button', { type: 'button', class: 'st-switch', role: 'switch', 'aria-checked': String(on), 'aria-label': 'Spoken Words', 'data-speech-switch': 'shown', onclick: () => toggleSpeech(!on) }, h('span', { class: `switch-sign${on ? ' on' : ''}` })),
  ]);
}

// The still until the film of it can be seen, and what plays it. Of a clip cut0 does not have there is neither.
function drawPlayer(x) {
  const me = S;
  const { still, ways, track } = me.parts;
  const img = pictureOf(x, 'large');
  fill(still, img ? [img] : [], me.at);
  me.video.hidden = !me.url || me.video.readyState < 2;
  const status = me.copies.get(x.i)?.status;
  const waits = me.wants && !me.whole && ['asked', 'pending', 'waiting'].includes(status);
  const wrong = me.whole ? null : me.unplayed ?? (status === 'failed' ? 'These seconds could not be prepared. Try Whole Clip.' : null);
  const way = (id, key, label, more = {}) => { const b = commandButton({ id, keys: [key], label }, run); for (const [k, v] of Object.entries(more)) b.setAttribute(k, v); return b; };
  fill(ways, !x.ask ? [h('span', { class: 'cut-under', text: 'Not in cut0' })] : [
    canPlay(x) || me.whole ? way('play', 'Space', playing() || waits ? 'Pause' : 'Play') : null,
    wrong ? h('span', { class: 'cut-under shown-failed', role: 'status', text: wrong }) : h('span', { class: 'cut-clock', text: waits ? 'Preparing' : '' }),
    x.moment ? way('whole', 'W', 'Whole Clip', { 'aria-pressed': String(me.whole) }) : null,
  ], me.at);
  track.hidden = !x.moment || !(x.clip_s > 0);
  if (!track.hidden) Object.assign(track.querySelector('.shown-part').style, { left: `${100 * x.in_s / x.clip_s}%`, width: `${100 * (x.out_s - x.in_s) / x.clip_s}%` });
  place();
}
// How far in it is: in words, and on the line. Until the length is known there is none to say.
function place() {
  const { video, parts: { ways, track, line }, whole: all, from } = S;
  const x = here();
  const t = S.url && from === null ? video.currentTime : from ?? 0;
  const of = long(x);
  const said = !(of > 0) ? '' : of < 60 ? `${(Math.floor(Math.min(t, of) * 10 + 1e-6) / 10).toFixed(1)} / ${of.toFixed(1)} s` : `${clock(t)} / ${clock(of)}`;
  const el = ways.querySelector('.cut-clock');
  if (el && (!el.textContent || /\d/.test(el.textContent))) el.textContent = said;
  if (track.hidden) return;
  const at = Math.min(x.clip_s, all ? t : x.in_s + t);
  track.querySelector('.cut-now').style.left = `calc(${100 * at / x.clip_s}% - 1px)`;
  Object.assign(line, { max: String(x.clip_s), value: String(at) });
  line.setAttribute('aria-valuetext', `${clock(at)} of ${clock(x.clip_s)}`);
}

function drawSide(x) {
  const me = S;
  const of = inHand();
  const key = keyNow();
  const says = of.length && of.every((y) => saysOf(y) === saysOf(of[0])) ? saysOf(of[0]) : null;
  const many = !!me.several;
  const n = me.several?.size ?? 0;
  const rows = many ? [] : [['Seen', x.seen], ['Reaction', x.reaction], ['In Film', x.in_film], ['Said', x.said], ['Loud', x.loud], ['Sound', x.sound === false ? 'None' : null], ['Reason', x.why],
    ...[x.answer?.text, ...(x.notes ?? []).map((y) => y.text)].map((text) => ['Note', text])].filter(([, text]) => text);
  const time = many ? null : x.doing ? x.doing.time : x.answer?.time;
  const words = drafts.get(key) ?? '';
  fill(me.parts.side, [
    h('h2', { class: 'cut-title' }, h('span', { class: 'shown-name', text: many ? `${n || 'No'} ${n === 1 ? 'Clip' : 'Clips'}` : x.name ?? x.number ?? '' }), says && time ? h('span', { class: 'story-role', text: byYou(time) }) : null),
    h('p', { class: 'shown-facts', text: many ? of.map((y) => y.n).join(', ') : [x.name ? x.number : null, x.at, x.day ? dayWords(x.day) : null].filter(Boolean).join(' \u00b7 ') }),
    h('div', { class: 'cut-comments' }, rows.length ? h('dl', { class: 'shown-rows' }, ...rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])) : null),
    many || x.moment ? h('div', { class: 'cut-foot' },
      me.wrong?.key === key ? h('p', { class: 'cut-wrong', 'data-said': 'refused', role: 'alert', text: me.wrong.line }) : null,
      h('ol', { class: 'reading-answers' }, ...ANSWERS.map((a) => h('li', {}, h('button', { class: `reading-choice${says === a.says ? ' on' : ''}`, type: 'button', 'data-answer': a.key, disabled: !of.length, 'aria-pressed': String(says === a.says), onmousedown: (ev) => ev.preventDefault(), onclick: () => say(a.says) }, h('span', { class: 'frame-key', text: a.key }), h('span', { class: 'reading-answer', text: a.label }))))),
      h('div', { class: 'cut-say' },
        h('textarea', { class: 'cut-field', rows: '1', enterkeyhint: 'done', placeholder: 'Note', 'aria-label': 'Note', disabled: !of.length, oninput: (ev) => { drafts.set(key, ev.currentTarget.value); draw(); } }),
        words.trim() ? h('button', { class: 'cut-send', type: 'button', 'data-act': 'note', 'aria-label': 'Save Note', title: 'Save Note (Return)', onmousedown: (ev) => ev.preventDefault(), onclick: note }, icon('send')) : h('span', { class: 'frame-key', 'aria-hidden': 'true', text: '/' }))) : null,
  ], key);
  const field = me.parts.side.querySelector('.cut-field');
  if (!field) return;
  if (field.value !== words) field.value = words;
  field.style.height = '';
  field.style.height = `${Math.min(140, field.scrollHeight)}px`;
}

function drawStrip(small) {
  const me = S;
  const many = !!me.several;
  fill(me.parts.few, small ? commands().filter((c) => ['several', 'all', 'back'].includes(c.id)).map((c) => commandButton(c, run)) : []);
  fill(me.parts.strip, me.list.map((x, i) => {
    const says = labelOf(saysOf(x));
    const picked = many && me.several.has(x.i);
    return h('button', {
      class: `shown-clip${i === me.at ? ' now' : ''}${saysOf(x) === 'no' ? ' out' : ''}`, type: 'button', 'data-clip': String(i), disabled: many && !x.moment,
      'aria-label': [x.number, x.name, x.at, x.ask ? null : 'Not in cut0', says].filter(Boolean).join(', '), ...(many ? { 'aria-pressed': String(picked) } : { 'aria-current': i === me.at ? 'true' : null }),
      onmousedown: (ev) => ev.preventDefault(), onclick: () => { take(i); if (S.several) pick(x); },
    }, h('span', { class: 'cut-still' }, pictureOf(x, `clip ${i}`)), many && x.moment ? h('span', { class: 'cut-choose', 'aria-hidden': 'true' }, icon('yes')) : null,
    h('span', { class: 'cut-under' }, x.n ? String(x.n) : x.at, says ? [' \u00b7 ', h('b', { text: says })] : null));
  }));
}

// ---------- commands and keys ----------

function commands() {
  const me = S;
  const step_ = me.list.length > 1 && { id: 'step', keys: ['\u2190', '\u2192'], label: 'Clips' };
  if (me.several) return [step_, { id: 'pick', keys: ['Return'], label: me.several.has(here()?.i) ? 'Deselect' : 'Select' }, { id: 'all', keys: ['\u2318', 'A'], label: allIn() ? 'None' : 'All' }, { id: 'back', keys: ['Esc'], label: 'Back' }].filter(Boolean);
  return [step_, me.list.filter((x) => x.moment).length > 1 && { id: 'several', keys: ['S'], label: 'Select' }, { id: 'film', keys: ['Esc'], label: 'Film' }].filter(Boolean);
}
const RUN = { play, whole: () => whole(), several, back: several, all, pick: () => pick(here()), step: () => take(S.at + 1), film: closeShown };
const run = (id) => RUN[id]();

function onKey(ev) {
  const me = S;
  if (!me || ev.defaultPrevented) return;
  const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  const at = ev.target;
  if (at.matches?.('.shown .cut-field')) {
    ev.stopPropagation();
    if (key !== 'Escape' && (key !== 'Enter' || ev.shiftKey || ev.isComposing)) return;
    ev.preventDefault();
    if (key === 'Escape') at.blur(); else note();
    return;
  }
  if (at.matches?.('textarea, input:not([type=range])')) return;
  ev.stopPropagation();
  // A by itself opens the chats, on every page (one-place.js).
  if (me.several && key === 'a' && (ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey) { ev.preventDefault(); return all(); }
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  // Return and Space on a button are that button's, and the arrows on the line are the line's.
  if ((['Enter', ' '].includes(key) && at.closest?.('button')) || (at === me.parts.line && /^(Arrow|Home|End|Page)/.test(key))) return;
  const answer = ANSWERS.find((a) => a.key.toLowerCase() === key);
  const does = answer ? () => { if (!ev.repeat) say(answer.says); }
    : { ArrowLeft: () => take(me.at - 1), ArrowUp: () => take(me.at - 1), ArrowRight: () => take(me.at + 1), ArrowDown: () => take(me.at + 1), ' ': play, w: () => whole(), '/': () => me.parts.side.querySelector('.cut-field')?.focus(), Escape: me.several ? several : closeShown,
      ...(me.several ? { s: several, Enter: () => pick(here()) } : commands().some((c) => c.id === 'several') ? { s: several } : {}) }[key];
  if (!does) return;
  ev.preventDefault();
  does();
}
