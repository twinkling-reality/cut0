// The Film page before there is a cut to watch: what there is to make it from, and the story it is to tell. It has the
// boxes of the page with a cut (cut.js boxesOf), so that nothing moves as the first one is sent.
//
//   the player      where the film will be: the clips themselves, as many as fit; one pressed plays there. On its strip
//                   how much footage there is, how far it is read in, and what an agent does with it now, in its words
//                   Once an agent has made a part, the parts there are stand there, each by its name
//   beside it       the story, every line of it typed where it stands (story-lines.js), and under it the one thing to
//                   do next: a question to answer, a proposal to take, a chat to connect, or what the chat is to make
//   the commands    bottom right
//
// The phone has the same, one under another, the story first. The page draws nothing it is not told: app.js reads the
// film's footage and its chats and gives them with `look`.
import { h, fill } from './view.js';
import { frameBar, frameLine, filmTitle, viewsRow } from './frame.js';
import { sheet } from './live.js';
import { boxesOf } from './cut-layout.js';
import { createControls } from './cut-controls.js';
import { createStoryLines } from './story-lines.js';
import { firstOf, ACTS } from './first-facts.js';
import { nextLabel as labelOf } from './next.js';
import { agoOf } from './chapters-agents.js';
import { UNTITLED } from './chat-words.js';
import { icon } from './icons.js';
import { opensLonger } from './more.js';
import { MOVE, OUT, calmNow } from './motion.js';

let B = null;
export const beforeStanding = (project) => B?.project === project;
// Whether he types in it now, so that it does not become the page with a cut under his hands.
export const beforeTyping = () => !!B && (B.lines.typing || Date.now() - B.at < TYPING_MS);
// Whether what his earlier films taught is in his hand, and takes the keys.
export const inRules = () => !!B?.rules;
export const readBefore = () => B?.lines.read();
// Closed, it gives what was typed to the chat and not sent: kept for the next time, or `taken` by the page after it.
export function closeBefore(taken = false) {
  const me = B;
  if (!me) return null;
  me.lines.commit();
  B = null;
  me.video.pause();
  me.controls.stop();
  clearTimeout(me.over);
  removeEventListener('resize', drawBefore);
  removeEventListener('keydown', onKey, true);
  me.el.remove();
  const { draft } = me;
  if (taken) keep(me, '');
  return draft;
}

const TYPING_MS = 3000;
// One clip's picture is at least this large, a finger's on a phone.
const LEAST = { w: 120, h: 66 };
const several = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t) % 60).padStart(2, '0')}`;
// A day as "16 Dec", a length as "12 s" or "3 min": what is said of a clip that has no name.
const dayWords = (d) => { const t = Date.parse(`${d}T12:00:00`); return Number.isFinite(t) ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(t) : null; };
const lengthWords = (s) => (s <= 0 ? null : s < 60 ? `${Math.max(1, Math.round(s))} s` : `${Math.round(s / 60)} min`);
export const clipWords = (c) => c.name ?? ([c.day ? dayWords(c.day) : null, lengthWords(c.length)].filter(Boolean).join(', ') || 'Clip');
// What waits, on its button. Of the whole film it needs no name: this is its page.
const nextLabel = (x) => (x.act === 'answer' && !x.part ? 'Answer a question' : labelOf(x));
// What is typed to the chat, kept till it is sent.
const keyOf = (me) => `cut0.toChat.${me.project}`;
const keep = (me, text) => { me.draft = text; try { if (text) localStorage.setItem(keyOf(me), text); else localStorage.removeItem(keyOf(me)); } catch { /* it is there for as long as the page is open */ } };
const kept = (me) => { try { return localStorage.getItem(keyOf(me)) ?? ''; } catch { return ''; } };

// One picture, kept by its address across drawings. A clip is there before its picture is made: one that does not load
// yet is asked for again a few times, and its clip is not shown until it does.
const pictures = new Map();
const AGAIN = { ms: 2000, times: 15 };
function pictureOf(c, tries = 0) {
  if (!c.poster?.startsWith('/media/')) return null;
  const key = c.poster.split('?')[0];
  let p = pictures.get(key);
  if (!p) {
    const img = h('img', { alt: '', decoding: 'async', draggable: 'false' });
    p = { img, ready: false };
    img.addEventListener('load', () => { p.ready = true; if (!calmNow()) img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.picture, easing: 'ease-out' }); drawBefore(); });
    img.addEventListener('error', () => { if (tries < AGAIN.times) setTimeout(() => { if (pictures.get(key) !== p) return; pictures.delete(key); pictureOf(c, tries + 1); }, AGAIN.ms); });
    img.src = c.poster;
    pictures.set(key, p);
  }
  return p;
}

// Pictures of these shapes in a box, in their order and with nothing left over: in as many rows as leaves each nearest
// to its own shape. Each { x, y, w, h }; those that would be smaller than `least` are left out, the last first.
export function wallOf(shapes, W, H, least = LEAST) {
  const most = Math.max(1, Math.floor(W / least.w) * Math.max(1, Math.floor(H / least.h)));
  const list = shapes.slice(0, most);
  let best = null;
  for (let n = 1; n <= list.length; n++) {
    const rows = [];
    for (let i = 0, at = 0; i < n; i++) { const k = Math.floor((i + 1) * list.length / n) - Math.floor(i * list.length / n); rows.push(list.slice(at, at + k)); at += k; }
    const high = rows.map((r) => W / r.reduce((a, b) => a + b, 0));
    const all = high.reduce((a, b) => a + b, 0);
    const off = Math.abs(Math.log(H / all));
    if (!best || off < best.off - 1e-9) best = { off, rows, high: high.map((x) => (x * H) / all) };
  }
  const out = [];
  let y = 0;
  for (const [i, r] of (best?.rows ?? []).entries()) {
    const sum = r.reduce((a, b) => a + b, 0);
    let x = 0;
    for (const a of r) { const w = (W * a) / sum; out.push({ x, y, w, h: best.high[i] }); x += w; }
    y += best.high[i];
  }
  return out;
}

// `look()`: what there is now: { first (first-facts.js), said (what came of the last act, where it did not go), to (what the chat that hears him is called), work (what is done now, in the words of the chat that does it) or null, waits (next.js) or null, asked
// (what stands while a question is in hand), answer { text, hint, wrong } while he
// answers it in his own words, or null, rules { name, count, node(box) } or null, undo, parts, back, made (the parts an agent made so far: { id, name, url, poster, length, where: what a word to the chat is about while it plays }) }.
// `act(id)` does one of the page's commands, `send(text, lane, where)` gives the line it was refused with or null.
export async function openBefore({ api, project, title, look, act, send, front, premise, film }) {
  closeBefore();
  const video = h('video', { playsinline: '', preload: 'auto' });
  const me = B = {
    api, project, title, look, act, send, front, video,
    lines: null, draft: '', at: -Infinity, wrong: null, sending: false,
    clip: null, // the one that plays
    rules: false, // what his earlier films taught is there in the place of the story
  };
  me.draft = kept(me);
  me.lines = createStoryLines({ api, project, premise, film, box: () => me.side, changed: () => { if (B === me) drawBefore(); }, rested: () => { if (B === me) me.act('left'); } });
  me.top = h('div', {});
  me.keys = h('div', {});
  me.wall = h('div', { class: 'before-wall' });
  me.player = h('section', { class: 'cut-player' }, h('header', { class: 'cut-head' }), h('div', { class: 'cut-picture', onclick: () => { if (me.clip) play(); } }, me.wall, video));
  me.controls = createControls({ box: me.player, video, play, seek: (share) => { video.currentTime = share * long(); me.controls.place(); }, share: () => video.currentTime / (long() || 1), time: clockText });
  me.side = h('aside', { class: 'cut-side telling' });
  me.el = h('section', { class: 'cut before', 'aria-label': title || project }, me.top, h('div', { class: 'cut-page' }, me.player, me.side), me.keys);
  await Promise.all([sheet('cut'), sheet('before-cut')]);
  if (B !== me) return;
  const board = document.getElementById('board');
  if (board) board.after(me.el); else document.body.append(me.el);
  const place = () => { if (B !== me || !me.clip) return; const at = me.player.querySelector('.cut-clock'); if (at) at.textContent = clockText(); me.controls.place(); };
  video.addEventListener('timeupdate', place);
  for (const on of ['play', 'pause', 'ended', 'loadedmetadata']) video.addEventListener(on, () => { if (B === me) drawBefore(); });
  // The address of a clip holds for a while only: one that ended is asked for again, once.
  video.addEventListener('error', async () => { const { clip } = me; if (!clip || clip.again || !video.getAttribute('src')) return; clip.again = true; await me.act('read'); const c = things(me.look()).find((x) => x.id === clip.id); if (B === me && me.clip === clip && c?.url) { video.src = c.url; video.play().catch(() => {}); } });
  addEventListener('resize', drawBefore);
  addEventListener('keydown', onKey, true);
  drawBefore();
  me.lines.read();
}
const long = () => (Number.isFinite(B.video.duration) ? B.video.duration : B.clip?.length ?? 0);
const clockText = () => `${clock(B.video.currentTime)} / ${clock(long())}`;

// ---------- the clips ----------

// What there is to play: the parts made so far, once one has its picture, else the clips.
const madeOf = (at) => (at.made ?? []).filter((c) => pictureOf(c)?.ready);
const things = (at = B.look()) => ((made) => (made.length ? made : at.first.clips))(madeOf(at));
const shown = () => things().map((c) => ({ c, p: pictureOf(c) })).filter((x) => x.p?.ready);
// One thing that a link names, played there at once (app.js toVersions).
export const playBefore = (it) => { if (B) playClip(it); };
function playClip(c) {
  const me = B;
  if (!c?.url) return;
  const from = me.wall.querySelector(`[data-clip="${c.id}"]`)?.getBoundingClientRect();
  const grows = !me.clip;
  me.clip = { ...c };
  me.video.src = c.url;
  me.video.play().catch(() => {});
  drawBefore();
  // It grows out of its place among the others.
  const to = me.player.querySelector('.cut-picture').getBoundingClientRect();
  if (grows && from?.width && !calmNow()) me.video.animate([{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})`, transformOrigin: '0 0', opacity: 0.4 }, { transform: 'none', transformOrigin: '0 0', opacity: 1 }], { duration: MOVE.open, easing: OUT });
}
function toClips() {
  const me = B;
  me.clip = null;
  me.video.pause();
  me.video.removeAttribute('src');
  me.video.load();
  drawBefore();
}
function play() {
  const me = B;
  if (!me.clip) return playClip(shown()[0]?.c);
  if (!me.video.paused) return me.video.pause();
  if (me.video.ended) me.video.currentTime = 0;
  me.video.play().catch(() => {});
}
function step(d) {
  const list = shown().map((x) => x.c);
  const to = list[list.findIndex((c) => c.id === B.clip?.id) + d];
  if (to) playClip(to);
}

// ---------- commands ----------

function commands(at = B.look()) {
  const me = B;
  const next = at.waits && !nextOne(at) ? [{ id: 'next', keys: ['J'], label: nextLabel(at.waits) }] : firstOf(at.first).act === 'again' ? [{ id: 'next', keys: ['J'], label: ACTS.again }] : [];
  if (at.asked || me.rules) return [...next, { id: 'back', keys: ['Esc'], label: 'Back' }];
  const go = { id: 'play', keys: ['Space'], label: me.clip && !me.video.paused ? 'Pause' : 'Play' };
  if (me.clip) return [things(at).length > 1 && { id: 'clips', keys: ['\u2190', '\u2192'], label: madeOf(at).length ? 'Parts' : 'Clips' }, go, { id: 'back', keys: ['Esc'], label: 'Back' }].filter(Boolean);
  // Space plays the first of them also before one is chosen: it is said once one is.
  return [...next, at.undo && { id: 'undo', keys: ['Z'], label: 'Take out' }, at.parts && { id: 'parts', keys: ['P'], label: 'Parts' }, at.back && { id: 'back', keys: ['Esc'], label: 'Back' }].filter(Boolean);
}
function run(id) {
  const me = B;
  if (id === 'play') return play();
  if (id === 'clips') return step(1);
  if (id === 'back') { if (me.rules) { me.rules = false; return drawBefore(); } if (me.look().asked) return me.act('back'); if (me.clip) return toClips(); return me.act('close'); }
  return me.act(id);
}
function onKey(ev) {
  const me = B;
  if (!me || me.el.hidden || !me.front() || ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (ev.target.matches?.('textarea, input, select')) {
    if (!ev.target.matches('.cut-field')) return;
    const send = ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing;
    if (!send && ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (send) say(); else if (me.look().answer) me.act('cancel'); else ev.target.blur();
    return;
  }
  const own = { ' ': 'play', Escape: 'back', ArrowLeft: 'left', ArrowRight: 'right', m: 'sound', f: 'full', p: 'parts', z: 'undo', Enter: 'on', '/': 'say' }[ev.key.length === 1 ? ev.key.toLowerCase() : ev.key];
  if (!own) return;
  // Return and Space on a button in hand are that button's.
  if (['Enter', ' '].includes(ev.key) && ev.target.closest?.('button')) return;
  // In a question Return is its own.
  if (own === 'on' && (me.rules || me.look().asked)) return;
  const can = commands();
  const side = own === 'left' || own === 'right';
  if (own === 'on' ? false : own === 'say' ? !me.side.querySelector('.cut-field') : ['sound', 'full'].includes(own) ? !me.clip : side ? !me.clip : !can.some((c) => c.id === own)) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  if (own === 'say') me.side.querySelector('.cut-field').focus();
  else if (own === 'on') nextBefore();
  else if (side) step(own === 'left' ? -1 : 1);
  else if (own === 'sound' || own === 'full') me.controls[own]();
  else run(own);
}
// The next thing, whatever it is: what stands at the foot, or the line he has not written.
export function nextBefore() {
  const me = B;
  const at = me.look();
  const go = commands(at).find((c) => c.id === 'next') ?? nextOne(at);
  if (go) return go.id === 'agree' ? me.lines.agree() : me.act(go.id);
  return me.lines.empty ? me.lines.goTo('premise') : askBefore();
}
// He is put in the field that tells his chat what to make; whether it is there.
export function askBefore() {
  const field = B.side.querySelector('.cut-field');
  field?.focus();
  return !!field;
}

// ---------- drawn ----------

export function drawBefore() {
  const me = B;
  if (!me?.el.isConnected || me.el.hidden) return;
  // While a part is dragged nothing moves but by his hand.
  if (me.lines.moving) return;
  const at = me.look();
  const lay = boxesOf(16 / 9);
  me.el.classList.toggle('small', !!lay.phone);
  me.el.classList.toggle('made', madeOf(at).length > 0);
  frameLine(me.top, lay.fr, [filmTitle(me.title || me.project)], viewsRow('film'));
  const box = (el, b) => Object.assign(el.style, lay.phone ? { left: '', top: '', width: '', height: '' } : { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, ...(b.h ? { height: `${b.h}px` } : {}) });
  box(me.player, lay.player);
  Object.assign(me.player.querySelector('.cut-picture').style, { width: `${lay.player.pw}px`, height: `${lay.player.ph}px` });
  drawHead(at);
  drawWall(lay.player);
  me.video.hidden = !me.clip;
  me.controls.draw({ there: !!me.clip });
  box(me.side, lay.side ?? {});
  drawSide(at);
  me.keys.hidden = !!lay.phone;
  if (!lay.phone) frameBar(me.keys, lay.fr, commands(at), run);
}
// How much there is, how far it is read in, and what is done with it now; of a clip that plays its name and the time.
function drawHead(at) {
  const { first: f, work, said } = at;
  const me = B;
  const { line, note, fault: bad } = firstOf(f);
  const { clip } = me;
  const fault = !!said || bad;
  // What went wrong stands before what goes on: it is his to put right.
  const told = clip ? '' : [said, note].filter(Boolean).join(' ') || work || '';
  fill(me.player.firstChild, [
    clip ? h('button', { class: 'cut-name', type: 'button', 'data-act': 'back', title: madeOf(at).length ? 'All parts (Esc)' : 'All clips (Esc)', onclick: () => run('back') }, icon('back'), h('span', { text: clipWords(clip) }))
      : h('button', { class: 'cut-name', type: 'button', 'data-act': 'footage', title: 'Footage (L)', onclick: () => me.act('footage'), text: several(f.total || f.count, f.total ? 'clip' : 'file') }),
    opensLonger(h('button', { class: `cut-told${fault ? ' fault' : ''}`, type: 'button', text: told, onclick: (ev) => ev.currentTarget.classList.toggle('all') }), 'all'),
    h('span', { class: 'cut-clock', text: clip ? clockText() : line ?? '' })], clip?.id ?? '');
}
function drawWall({ pw, ph }) {
  const me = B;
  const list = shown();
  const boxes = wallOf(list.map(({ c, p }) => (p.img.naturalHeight ? p.img.naturalWidth / p.img.naturalHeight : c.shape ?? 16 / 9)), pw, ph);
  fill(me.wall, boxes.map((b, i) => {
    const { c, p } = list[i];
    const el = h('button', { class: 'before-clip', type: 'button', 'data-clip': c.id, 'aria-label': `Play ${clipWords(c)}`, title: clipWords(c), onclick: (ev) => { ev.stopPropagation(); playClip(c); } }, p.img, c.where ? h('span', { class: 'cut-glass before-named', text: c.name }) : null);
    Object.assign(el.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    return el;
  }));
  me.wall.hidden = !!me.clip;
}

// The one thing to do next, that is a press: what waits for him first, then a proposal, then a chat to hear him.
function nextOne({ waits, first, asked }) {
  if (asked) return null;
  if (waits && waits.kind !== 'rule') return { id: 'next', label: nextLabel(waits) };
  if (B.lines.proposed) return { id: 'agree', label: 'Use this story' };
  if (!first.chats.length) return { id: 'connect', label: ACTS.connect };
  return null;
}
function drawSide(at) {
  const me = B;
  const rules = me.rules && at.rules ? at.rules : null;
  const { proposed } = me.lines;
  const go = nextOne(at);
  const f = at.first;
  const ask = madeOf(at).length ? f.newest : f.ask;
  const back = (text) => h('button', { class: 'cut-name story-back', type: 'button', 'data-act': 'story', onclick: () => run('back') }, icon('back'), h('span', { text }));
  const title = at.asked ? h('div', { class: 'cut-title' }, back('Story')) : rules ? h('div', { class: 'cut-title' }, back(rules.name))
    : h('h2', { class: 'cut-title' }, 'Story', proposed ? h('span', { class: 'story-role before-by', text: proposed.by ? `Proposed by ${proposed.by}` : 'Proposed' }) : null);
  const body = at.asked ? h('div', { class: 'cut-comments before-asked' }, at.asked)
    : rules ? h('div', { class: 'cut-comments before-rules' }, rules.node(me.side.clientWidth - 36))
    : me.lines.there ? me.lines.node() : h('div', { class: 'story' });
  // Under the songs, one row to what his earlier films taught.
  if (!at.asked && !rules && at.rules) body.append(h('button', { class: 'story-head before-taught', type: 'button', 'data-act': 'rules', onclick: () => { me.rules = true; drawBefore(); } }, h('span', { class: 'story-name', text: at.rules.name }), h('span', { class: 'story-role', text: String(at.rules.count) })));
  const to = [undefined, null, UNTITLED, 'A chat'].includes(at.to) ? 'your agent' : at.to;
  const wrong = at.answer ? at.answer.wrong : me.wrong ?? me.lines.wrong;
  const hint = at.answer?.hint ?? (me.clip?.where ? `Tell ${to} about ${me.clip.name}` : madeOf(at).length ? `Tell ${to}` : `Tell ${to} what to make`);
  fill(me.side, [title, body,
    ask && !at.asked && !rules ? h('div', { class: 'before-ask' }, opensLonger(h('button', { class: 'cut-told', type: 'button', text: ask.answer ?? ask.text, onclick: (ev) => ev.currentTarget.classList.toggle('all') }), 'all'),
      h('span', { class: 'cut-under', text: [ask.answer ? ask.by ?? 'Your agent' : `To ${ask.to ?? 'your agent'}`, ask.time ? agoOf(ask.time).replace(/^now$/, 'just now') : null].filter(Boolean).join(', ') })) : null,
    go ? h('div', { class: 'before-next' }, h('button', { class: 'before-go', type: 'button', 'data-act': go.id, text: go.label, onclick: () => (go.id === 'agree' ? me.lines.agree() : me.act(go.id)) }))
      : at.answer || (!at.asked && f.chats.length) ? h('div', { class: 'cut-say', 'data-for': at.answer ? 'answer' : 'chat' },
        h('textarea', { class: 'cut-field', rows: '1', enterkeyhint: 'send', placeholder: hint, 'aria-label': hint, oninput: (ev) => { if (at.answer) { me.act('answer', ev.currentTarget.value); return drawBefore(); } me.at = Date.now(); clearTimeout(me.over); me.over = setTimeout(() => { if (B === me) me.act('left'); }, TYPING_MS + 50); keep(me, ev.currentTarget.value); drawBefore(); } }),
        h('button', { class: 'cut-send', type: 'button', 'data-act': 'say', 'aria-label': 'Send', title: 'Send (Return)', onclick: () => say() }, icon('send'))) : null,
    wrong ? h('p', { class: 'cut-wrong', text: wrong }) : null,
  ]);
  me.lines.put(me.side);
  // In a low window its lines stand closer, as those of a cut's story do.
  const story = me.side.querySelector('.lines');
  if (story) { story.classList.remove('close'); story.classList.toggle('close', !me.el.classList.contains('small') && story.scrollHeight > story.clientHeight + 1); }
  const field = me.side.querySelector('.cut-field');
  if (!field) { me.answers = false; return; }
  const text = at.answer ? at.answer.text : me.draft;
  if (field.value !== text) field.value = text;
  field.style.height = '';
  field.style.height = `${Math.min(140, field.scrollHeight)}px`;
  me.side.querySelector('.cut-send').hidden = !text.trim();
  // Asked for his own words, he is in the field at once.
  if (at.answer && !me.answers) field.focus();
  me.answers = !!at.answer;
}
async function say() {
  const me = B;
  if (me.look().answer) return me.act('send');
  const text = me.draft.trim();
  if (!text || me.sending) return;
  me.sending = true;
  // The story as it stands goes before it.
  me.lines.commit();
  const wrong = await me.send(text, me.look().first.chats[0]?.lane ?? null, me.clip?.where);
  me.sending = false;
  me.wrong = wrong;
  if (!wrong && me.draft.trim() === text) keep(me, '');
  if (B === me) drawBefore();
}
