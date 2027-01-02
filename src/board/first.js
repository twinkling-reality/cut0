// The first minute: the film screen while there is no footage. Its one place, "Your footage", in the corner marks,
// names the act that fills it and is pressed for it, and stands for the folder he chose until he adds it (st.chosen).
// What cut0 says of a folder stands where a part's words always are, and of one he is choosing under its name.
// Nothing here is a step, a welcome or a sample: each state is one the reads tell apart (first-facts.js), and the
// screen goes on by itself as the facts arrive (app.js reads them). With the first footage in it is the page before a
// cut (before-cut.js); behind his films, opened from there, nothing of it is drawn.
import { h, fill } from './view.js';
import { frameLine, frameBar, viewsRow, commandButton } from './frame.js';
import { chosenOf, readingOf } from './chapters.js';
import { bandOf } from './film-layout.js';
import { renderAskPanel } from './chapters-ask.js';
import { pictureCorner } from './picture.js';
import { calmNow } from './motion.js';
import { agoOf } from './chapters-agents.js';
import { nextLabel } from './next.js';
import { firstOf, ACTS, FIELDS, fieldOf } from './first-facts.js';
import { filmName, filmsOver, drawBehind } from './film-about.js';
import { ALLOW } from './mac-app.js';

const NAME = { under: 12, line: 14 };
// The one place: 16% of the window high, or what a quarter of its width gives a 16 by 9 picture.
const PLACE = { tall: 0.16, wide: 0.25625 };
const MARK_OUT = 6;
const WORDS_WIDE = 440;
const PANEL = { w: 400, tall: 176, gap: 16, beside: 48 };
// What his earlier films taught (first-rules.js), right of the footage and the words: at most this wide, and
// none where it would be narrower than the least.
const RULES = { most: 560, least: 280 };

// What cut0 is, said where a film's name stands until there is a film: the words of its website, whole.
const ABOUT = 'The storytelling layer for AI video editing';
// The acts that bring footage into the empty place.
const FILLS = new Set(['add', 'again']);
// What Return, J and the corner do now: what waits for him first, else the act of the state.
export function cornerOf(st, first, waiting, undo = null) {
  if (st.ask.on) return [{ id: 'send', keys: ['Return'], label: FIELDS[st.ask.mode]?.[1] ?? 'Send' }, { id: 'cancel', keys: ['Esc'], label: 'Cancel' }];
  // A folder chosen is added by that. One cut0 could not take leaves nothing to go back from, so the place
  // goes on asking for footage, with why under it; one macOS kept shut opens System Settings in one press.
  if (st.chosen) return st.chosen.busy ? [] : [{ id: 'next', keys: ['J'], label: st.chosen.shut ? ALLOW : ACTS.add }];
  const label = waiting ? nextLabel(waiting) : first.act ? ACTS[first.act] : null;
  // With a question or his answer in hand and nothing after it, the way back to the footage.
  const next = label ? [{ id: 'next', keys: ['J'], label }] : st.chap.loose ? [{ id: 'escape', keys: ['Esc'], label: 'Back' }] : [];
  // A new film, not begun yet: the way back to the one he came from.
  if (st.from && !st.first.project) next.push({ id: 'escape', keys: ['Esc'], label: 'Back' });
  // The folder he added a moment ago, taken out again.
  return undo && !waiting ? [...next, { id: 'undo', keys: ['Z'], label: 'Take Out' }] : next;
}

export function renderFirst(root, st, on, waiting = null) {
  const W = innerWidth;
  const H = innerHeight;
  const f = st.first;
  const first = firstOf(f);
  const { chosen } = st;
  const part = { id: 'first', node: { id: 'first', name: chosen?.name ?? 'Your Footage', versions: [], children: [], choices: [] }, pic: null };
  const band = bandOf(W, H);
  const r = { x: band.left, y: band.top, h: Math.min(PLACE.tall * H, (PLACE.wide * W * 9) / 16) };
  root.classList.add('chapters');
  root.dataset.first = first.state;
  let top = root.querySelector(':scope > .plane.first');
  if (!top) { top = h('div', { class: 'plane first', onclick: (ev) => { if (st.chap.about && ev.target.matches('.plane, .chapter-fixed, .films, .films-box, .films-high')) on.about(); } }); root.replaceChildren(top); }

  const kids = [];
  // What a press here is about: the folder chosen, the question in hand, or what the place asks for.
  const ch = chosenOf(st);
  const about = [chosen?.path, ch?.thing?.key, ch?.done?.key, first.act].join(' ');
  const w0 = (r.h * 16) / 9;
  const place = h('div', { class: 'item empty', 'data-key': 'first', 'data-act': chosen ? 'add' : first.act ?? '', onclick: () => on.first() });
  Object.assign(place.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${w0}px`, height: `${r.h}px` });
  place.style.setProperty('--r', `${pictureCorner(w0, r.h)}px`);
  // Footage is added where it will stand: the command as the corner draws it, in the middle of the empty
  // place, and not a second time in the corner. The whole place takes the press.
  const all = cornerOf(st, first, waiting, st.undo?.project === f.project && f.folders.some((x) => x.path === st.undo?.folder));
  const here = st.ask.on ? [] : chosen ? all : !waiting && FILLS.has(first.act) ? all.filter((c) => c.id === 'next') : [];
  for (const c of here) place.append(commandButton(c, () => {}));
  const mark = h('div', { class: 'chapter-mark' }, ...['tl', 'tr', 'bl', 'br'].map((x) => h('i', { class: x })));
  Object.assign(mark.style, { transform: `translate(${r.x - MARK_OUT}px, ${r.y - MARK_OUT}px)`, width: `${w0 + 2 * MARK_OUT}px`, height: `${r.h + 2 * MARK_OUT}px` });
  kids.push(place, mark);
  const name = h('div', { class: 'chapter-name chosen' }, h('span', { class: 'chapter-name-line', text: part.node.name }));
  Object.assign(name.style, { left: `${r.x}px`, top: `${r.y + r.h + NAME.under}px` });
  kids.push(name);
  const under = chosen ? chosen.line : first.line;
  if (under) {
    const line = chosen?.fault ? h('p', { class: 'first-said first-no fault', text: under }) : h('div', { class: 'chapter-count', text: under });
    Object.assign(line.style, { left: `${r.x}px`, top: `${r.y + r.h + NAME.under + NAME.line + (chosen?.fault ? 8 : 4)}px` });
    kids.push(line);
  }
  const rulesX = Math.max(band.left + WORDS_WIDE, r.x + w0) + PANEL.beside;
  const rulesWide = Math.min(RULES.most, band.right - rulesX);
  const rules = f.project && rulesWide >= RULES.least ? on.firstRules?.({ x: rulesX, y: r.y, w: rulesWide, high: band.lowEnd - r.y }) : null;
  if (rules) kids.push(rules);
  // The words, bottom left: what waits for him, else what cut0 says of the folder and who is there.
  const words = h('div', { class: 'chapter-chosen' });
  if (ch && (ch.thing || ch.done)) fill(words, [readingOf(st, ch, on)], about);
  else {
    // What came of the last press, then what cut0 says of the folder.
    const said = [...(st.said ? [[st.said, true]] : []), ...(first.note && (!st.said || first.act === 'again') ? [[first.note, first.fault]] : [])];
    const rows = [
      ...(f.chats.length ? [[f.chats.length > 1 ? 'Chats' : 'Chat', f.chats.slice(0, 3).map((c) => `${c.name}, ${c.heard ? `heard from ${agoOf(c.heard).replace(/^now$/, 'just now')}` : 'not heard from yet'}`).join('; ')]] : []),
      ...(f.premise ? [['Film', f.premise]] : []),
      ...(f.ask ? [['Asked', f.ask.text], ['Answer', f.ask.answer ?? (f.ask.open ? 'Not yet' : 'Answered')]] : []),
    ];
    words.append(h('div', { class: 'reading' }, ...said.map(([text, fault]) => h('p', { class: `first-said${fault ? ' fault' : ''}`, text })),
      ...(rows.length ? [h('dl', { class: 'reading-list' }, ...rows.flatMap(([k, t]) => [h('dt', { text: k }), h('dd', { text: t })]))] : [])));
  }
  Object.assign(words.style, { left: `${band.left}px`, width: `${WORDS_WIDE}px`, bottom: `${H - band.lowEnd}px` });
  kids.push(words);

  // With the panel under the empty place its commands stand in the panel, beside the field.
  const cmds = filmsOver(st) ? on.films.commands() : st.ask.on ? [] : all.filter((c) => !here.includes(c));
  st.chap.shown = new Set(all.map((c) => c.id));
  kids.push(h('div', { class: 'chapter-fixed' },
    frameLine(h('div', {}), band.fr, f.project ? [on.tabs.draw(filmName(st, [], on))] : st.from ? [on.tabs.draw(h('p', { class: 'frame-title', text: 'New Film' }))]
      : [h('p', { class: 'frame-title own', text: 'cut0' }), h('p', { class: 'frame-about', text: ABOUT })], st.chap.about === 'films' ? viewsRow('films') : f.project ? viewsRow(on.over?.() ?? 'film') : null),
    frameBar(h('div', {}), band.fr, cmds, (id) => on.chapter(id), about)));
  // The one panel, under the empty place, where his eyes are. A refusal grows it.
  const panel = top.querySelector(':scope > .chapter-ask');
  // With footage there, only his films over it.
  fill(top, [...(f.count ? kids.slice(-1) : kids), panel, top.querySelector(':scope > .films')]);
  drawBehind(top, st, [], on, band);
  const at = { x: r.x, y: r.y + r.h + NAME.under + NAME.line + PANEL.gap, w: Math.min(PANEL.w, band.right - r.x), most: PANEL.tall };
  renderAskPanel(top, st, on, FIELDS[st.ask.mode] ? { first: true } : null, { about: st.ask.mode !== 'add' ? st.title ?? '' : part.node.name, to: null, place: at, commands: st.ask.on ? all : [], placeholder: fieldOf(st.ask.mode, st.first), calm: calmNow() });
}
