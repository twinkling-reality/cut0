// Clip Questions: what only the person can tell about their clips, asked one after another while the clip plays beside it. It is opened
// from the panel of the one button or from Footage, and never by itself.
//
//   the player     the seconds the question is about, a second more on both sides, with sound; a press on it plays them again
//   the question   what was heard there, one line on why it is asked, the likely answers, and a field for their own words
//   under it       Skip (not asked again unless something new is known), Previous, and Not Now, which leaves everything as it is
//
// An answer is saved as it is given and the next question comes. Previous shows what was said, to change it or to take it back.
//
// Read: /api/board/clip-questions (a handful at a time, and how many stand behind them), /api/board/stills and /api/board/preview. Said:
// the owner act clip_answer (src/clip-questions/page.mjs).
import { h, fill } from './view.js';
import { filmTitle, frameOf, frameLine, viewsRow } from './frame.js';
import { phone } from './cut-layout.js';
import { sheet } from './live.js';
import { lastWins } from './answered.js';
import { readingLines } from './waiting.js';
import { stillsKeeper, clipAsk } from './grid.js';
import { playSign } from './icons.js';
import { refusalLine } from './kept.js';
import { askQuestions, countWords, sayAnswer } from './clip-questions-read.js';

const AGAIN_MS = 1000;
// What was typed and not saved, by its question, for as long as the page is open.
const drafts = new Map();
let Q = null;
export const clipQuestionsOpen = () => !!Q;

export async function openClipQuestions({ api, project, title, nameOf = () => null, closed = () => {}, back = () => {} } = {}) {
  if (Q || !api || !project) return;
  const me = Q = {
    api, project, title, nameOf, closed, back, list: null, waiting: 0, at: 0, clip: 0, said: new Map(), line: null, wrong: null, wins: lastWins(() => draw()),
    copies: new Map(), later: 0, wants: true, url: null, drawn: null, // drawn: what the video has a picture of
     k: stillsKeeper(api, () => draw()),
  };
  await sheet('clip-questions');
  if (Q !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  await more(false);
}
export function closeClipQuestions() {
  if (!Q) return;
  const was = Q;
  Q = null;
  was.video.pause(); was.video.removeAttribute('src'); was.video.load();
  was.k.stop();
  clearTimeout(was.later);
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  was.el.remove();
  document.getElementById('board')?.removeAttribute('inert');
  was.closed();
}
// Pressed away, the page they came from is there again.
const leave = () => { const { back } = Q; closeClipQuestions(); back(); };
async function more(on = true) {
  const me = Q;
  let r = null;
  try { r = await askQuestions(me.api, me.project, on); } catch (e) { me.line = e?.line ?? 'cut0 could not be reached.'; }
  if (Q !== me) return;
  if (r) Object.assign(me, { list: r.questions, waiting: r.waiting, at: 0, clip: 0, wants: true, line: null, wrong: null, said: new Map() });
  draw();
  me.el.focus();
}

function build() {
  const me = Q;
  const video = me.video = h('video', { playsinline: '', preload: 'auto' });
  me.parts = { top: h('header'), still: h('span', { class: 'asks-still' }), sign: null, side: h('div', { class: 'asks-side' }), foot: h('p', { class: 'asks-under' }) };
  me.picture = h('div', { class: 'asks-picture', onclick: play }, me.parts.still, video);
  me.player = h('div', { class: 'asks-player' }, me.picture, me.parts.foot);
  me.page = h('div', { class: 'asks-page' }, me.player, me.parts.side);
  me.el = h('section', { class: 'asks', 'data-view': 'clip-questions', 'aria-label': 'Clip Questions', tabindex: '-1' }, me.parts.top, me.page);
  const mine = (f) => () => { if (Q === me && me.url) f(); };
  video.addEventListener('loadeddata', mine(() => { me.drawn = me.url; draw(); }));
  for (const on of ['play', 'pause']) video.addEventListener(on, mine(draw));
  video.addEventListener('ended', mine(() => { me.wants = false; draw(); }));
  video.addEventListener('error', mine(() => { me.copies.set(placeOf(clipNow()), { status: 'failed' }); draw(); }));
  document.body.append(me.el);
  // The page under it is out of reach, for the keys too.
  document.getElementById('board')?.setAttribute('inert', '');
}

// ---------- what plays ----------

const here = () => Q.list?.[Q.at] ?? null;
const clipNow = () => here()?.clips[Q.clip] ?? null;
const placeOf = (c) => (c ? `${c.asset} ${c.play.join(' ')}` : '');
const playing = () => !!Q.url && !Q.video.paused && !Q.video.ended;
// The small copy of those seconds, asked for once and read again until it is made.
async function want(c, again = false) {
  const me = Q;
  const key = placeOf(c);
  if (!c || c.photo || (me.copies.has(key) && !again)) return;
  me.copies.set(key, { status: 'asked' });
  const r = await me.api.post('/api/board/preview', { project: me.project, recipe: 'range', of: { asset: c.asset, in: c.play[0], out: c.play[1] } }).catch((e) => ({ status: e?.status === 429 ? 'waiting' : 'failed' }));
  if (Q !== me) return;
  const comes = r?.status === 'pending' || r?.status === 'waiting' || r?.status === 'not made';
  // One that would be black, as cut0 does not have the file, is none.
  const none = r?.not_shown?.some((t) => /no playable file/.test(t));
  me.copies.set(key, none ? { status: 'failed', line: 'cut0 cannot reach the file of this clip now.' } : comes || r?.status === 'ready' ? r : { status: 'failed' });
  if (comes && !none) me.later = setTimeout(() => { if (Q === me && placeOf(clipNow()) === key) want(c, true); else me.copies.delete(key); }, AGAIN_MS);
  draw();
}
function load(c) {
  const me = Q;
  const copy = me.copies.get(placeOf(c));
  const url = copy?.status === 'ready' ? copy.url : null;
  if (url !== me.url) {
    me.url = url;
    if (url) me.video.src = url; else { me.video.removeAttribute('src'); me.video.load(); }
  }
  if (me.wants && url && me.video.paused && !me.video.ended) start();
}
// A browser that plays nothing with sound before a press shows Play, and waits for it.
const start = () => { const me = Q; me.video.play().catch((e) => { if (Q === me && e.name === 'NotAllowedError') { me.wants = false; draw(); } }); };
function play() {
  const me = Q;
  const c = clipNow();
  if (!c || c.photo || me.copies.get(placeOf(c))?.status === 'failed') return;
  me.wants = !(me.wants && playing());
  if (!me.wants) me.video.pause(); else if (me.url) { if (me.video.ended) me.video.currentTime = 0; start(); }
  draw();
}

// ---------- what is said ----------

const go = (at) => { Object.assign(Q, { at, clip: 0, wants: true, wrong: null }); draw(); Q.parts.side.scrollTop = 0; };
// Saved as it is given; refused, the question stays with cut0's own line and the words in the field.
async function say(what) {
  const me = Q;
  const q = here();
  if (!q) return;
  me.wrong = null;
  const going = me.wins.going(q.key);
  const over = me.wins.set(q.key, what, () => sayAnswer(me.api, me.project, q.key, what));
  // Another answer while one is on its way: the last one is what is saved, and the page goes on once.
  if (going) return;
  const out = await over;
  what = out.value ?? what;
  const line = out.ok ? null : refusalLine(out.error) ?? 'cut0 could not be reached. Nothing was saved.';
  if (what.text && !line) drafts.delete(q.key);
  if (Q !== me) return;
  if (line) { me.wrong = line; return draw(); }
  if (what.take_back) { me.said.delete(q.key); return draw(); }
  me.said.set(q.key, what);
  go(me.at + 1);
}
const typed = () => (drafts.get(here()?.key) ?? '').replace(/\s+/g, ' ').trim();
const send = () => { const text = typed(); if (text) say({ text }); };

function onKey(ev) {
  if (ev.metaKey || ev.ctrlKey || ev.altKey || document.querySelector('.place')) return;
  const field = ev.target instanceof HTMLTextAreaElement;
  const took = () => { ev.preventDefault(); ev.stopImmediatePropagation(); };
  if (ev.key === 'Escape') { took(); if (field) Q.el.focus(); else leave(); return; }
  if (field) { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { took(); send(); } ev.stopPropagation(); return; }
  if (ev.target instanceof HTMLButtonElement && (ev.key === ' ' || ev.key === 'Enter')) { ev.stopPropagation(); return; }
  const a = here()?.answers[Number(ev.key) - 1];
  if (ev.key === ' ') { took(); play(); } else if (a && !ev.repeat) { took(); say({ text: a.text }); } else if (ev.key !== 'Tab' && ev.key !== 'Shift') ev.stopPropagation();
}

// ---------- drawing ----------

const button = (text, run, more = {}) => h('button', { class: `asks-act${more.first ? ' first' : ''}`, type: 'button', 'data-act': text, disabled: more.off, onclick: run, text });
// What an offered answer is, where it is not simply one: made up by cut0 or an agent, the words as they were heard, or theirs from before.
const noteOf = (a) => (a.before ? 'Your Answer Before' : a.guess ? 'A Guess' : null);

function draw() {
  const me = Q;
  if (!me?.el) return;
  const fr = frameOf();
  const small = phone();
  me.el.classList.toggle('small', small);
  frameLine(me.parts.top, fr, [filmTitle(me.title)], viewsRow('footage', true));
  Object.assign(me.page.style, { left: `${small ? 0 : fr.left}px`, right: `${small ? 0 : fr.W - fr.right}px`, top: `${fr.top - (small ? 12 : 0)}px` });
  const q = here();
  const c = clipNow();
  me.k.wants.clear();
  me.player.hidden = !q;
  me.page.classList.toggle('alone', !q);
  if (q) { want(c); load(c); drawPlayer(q, c, small, fr); drawQuestion(q); } else { load(null); drawEnd(); }
  me.k.askSoon();
}

function drawPlayer(q, c, small, fr) {
  const me = Q;
  const [w, high] = c.size ?? [16, 9];
  const a = w / high;
  // As large as it can be at its own shape, and the words under or beside it always in reach.
  const room = small ? { w: fr.W - 20, h: Math.round(fr.H * 0.36) } : { w: Math.min((fr.right - fr.left) * 0.62, fr.right - fr.left - 400), h: fr.H - fr.top - 88 };
  const pw = Math.round(Math.min(room.w, room.h * a));
  Object.assign(me.picture.style, { width: `${pw}px`, height: `${Math.round(pw / a)}px` });
  const ask = clipAsk(me.project, c.asset, c.photo ? 0 : c.in_s, c.photo ? 0 : c.out_s);
  const img = me.k.pick([ask], 'large')?.img ?? null;
  fill(me.parts.still, img ? [img] : [], placeOf(c));
  me.video.hidden = !me.url || me.drawn !== me.url;
  const status = me.copies.get(placeOf(c))?.status;
  const failed = status === 'failed';
  if (c.photo || failed) { me.parts.sign?.remove(); me.parts.sign = null; } else { me.parts.sign = playSign(me.parts.sign, playing(), play); if (!me.parts.sign.isConnected) me.picture.append(me.parts.sign); }
  const many = q.clips.length;
  const line = failed ? me.copies.get(placeOf(c)).line ?? 'These seconds could not be prepared.' : !c.photo && status !== 'ready' ? 'Preparing' : many > 1 ? `Clip ${me.clip + 1} of ${many}. Your answer goes to all of them.` : null;
  fill(me.parts.foot, [line ? h('span', { role: 'status', text: line }) : null, many > 1 ? h('button', { class: 'asks-next', type: 'button', text: 'Next Clip', onclick: () => { Object.assign(me, { clip: (me.clip + 1) % many, wants: true }); draw(); } }) : null]);
}

function drawQuestion(q) {
  const me = Q;
  const said = me.said.get(q.key);
  const now = me.wins.at(q.key, said);
  const words = drafts.get(q.key) ?? '';
  const own = said?.text && !q.answers.some((a) => a.text === said.text) ? said.text : null;
  const whose = q.asked_by ? `Asked by ${me.nameOf(q.asked_by) ?? 'an agent'}.` : null;
  fill(me.parts.side, [
    h('div', { class: 'asks-words' },
      h('p', { class: 'asks-count', text: `Question ${me.at + 1} of ${me.list.length}` }),
      h('h1', { class: 'asks-question', text: q.question }),
      q.quote ? h('blockquote', { class: 'asks-quote', text: `\u201c${q.quote}\u201d` }) : null,
      q.about || whose ? h('p', { class: 'asks-about', text: [q.about, whose].filter(Boolean).join(' ') }) : null),
    h('div', { class: 'asks-foot' },
      said ? h('p', { class: 'asks-said', role: 'status', text: said.skip ? 'You skipped this one.' : own ? `You said: ${own}` : 'You answered this one.' }) : null,
      me.wrong ? h('p', { class: 'asks-wrong', role: 'alert', text: me.wrong }) : null,
      q.answers.length ? h('ol', { class: 'asks-answers' }, ...q.answers.map((a, i) => h('li', {}, h('button', { class: `asks-answer${now?.text === a.text ? ' on' : ''}`, type: 'button', 'data-answer': String(i + 1), 'aria-pressed': String(now?.text === a.text), disabled: me.busy, onclick: () => say({ text: a.text }) },
        h('span', { class: 'asks-key', 'aria-hidden': 'true', text: String(i + 1) }), h('span', { class: 'asks-answer-text', text: a.right ? 'Right as Written' : a.text }), noteOf(a) ? h('span', { class: 'asks-note', text: noteOf(a) }) : null)))) : null,
      h('div', { class: 'asks-say' },
        h('textarea', { class: 'asks-field', rows: '1', maxlength: '400', enterkeyhint: 'send', placeholder: q.answers.length ? 'Other Words' : 'Your Answer', 'aria-label': 'Your Answer', oninput: (ev) => { drafts.set(q.key, ev.currentTarget.value); draw(); } }),
        button('Save', send, { first: true, off: !words.trim() })),
      h('div', { class: 'asks-acts' },
        said ? button('Take Back', () => say({ take_back: true })) : button('Skip', () => say({ skip: true })),
        me.at ? button('Previous', () => go(me.at - 1)) : null,
        said ? button('Next', () => go(me.at + 1)) : null,
        h('span', { class: 'asks-gap' }), button('Not Now', leave))),
  ], q.key);
  const field = me.parts.side.querySelector('.asks-field');
  if (field.value !== words) field.value = words;
  field.style.height = '';
  field.style.height = `${Math.min(140, field.scrollHeight)}px`;
}

// Before they are read, and once the last of them is answered.
function drawEnd() {
  const me = Q;
  const n = [...me.said.values()].filter((x) => x.text).length;
  fill(me.parts.side, me.line ? [h('p', { class: 'asks-about', role: 'alert', text: me.line }), h('div', { class: 'asks-acts' }, button('Try Again', () => more(false), { first: true }), button('Close', leave))]
    : !me.list ? [readingLines()]
      : [h('div', { class: 'asks-words' },
        h('h1', { class: 'asks-question', text: me.waiting ? 'That is enough for now.' : 'No question is open.' }),
        h('p', { class: 'asks-about', text: [n ? `${n} ${n === 1 ? 'answer was' : 'answers were'} saved with your clips.` : null, me.waiting ? `${countWords(me.waiting).toLowerCase()} more can wait.` : null].filter(Boolean).join(' ') })),
      h('div', { class: 'asks-acts' }, button('Done', leave, { first: true }), me.waiting ? button('More Questions', () => more(true)) : null, me.list.length ? button('Previous', () => go(me.list.length - 1)) : null)], 'end');
}
