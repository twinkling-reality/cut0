// The first minute: the film screen while the film holds nothing (the design language's last
// paragraph). Its one row with one place, "Your footage", in the corner marks: empty until a clip is
// there, then his own pictures, in the place of the row and under it. The empty place names the act that
// fills it and is pressed for it, and stands for the folder he chose until he adds it (st.chosen); every
// act after that is named in the corner. What cut0 says of a folder stands where a part's words always
// are, and of one he is choosing under its name. Nothing here is a step, a welcome or a sample: each state
// is one the reads tell apart (first-facts.js), and the screen goes on to the next by itself as the facts
// arrive (app.js reads them).
import { h, fill } from './view.js';
import { frameLine, frameBar, viewsRow, commandButton } from './frame.js';
import { chosenOf, readingOf } from './chapters.js';
import { bandOf } from './film-layout.js';
import { renderAskPanel } from './chapters-ask.js';
import { pictureCorner } from './picture.js';
import { MOVE, calmNow } from './motion.js';
import { agoOf } from './chapters-agents.js';
import { nextLabel } from './next.js';
import { firstOf, ACTS, FIELDS, fieldOf } from './first-facts.js';
import { filmName, drawBehind } from './film-about.js';

// A day as "16 Dec", a length as "12 s" or "3 min": what stands under a clip.
const dayWords = (d) => { const t = Date.parse(`${d}T12:00:00`); return Number.isFinite(t) ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(t) : null; };
const lengthWords = (s) => (s <= 0 ? null : s < 60 ? `${Math.max(1, Math.round(s))} s` : `${Math.round(s / 60)} min`);
export const clipWords = (c) => [c.day ? dayWords(c.day) : null, lengthWords(c.length)].filter(Boolean).join(', ');
const several = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The clips' pictures stand at one height, as many as the row holds, so one more never moves those
// that are there.
const CLIP = { tall: 0.14, gap: 14, slot: 96, under: 8, label: 18 };
const NAME = { under: 12, line: 14 };
// The one place: 16% of the window high, or what a quarter of its width gives a 16 by 9 picture; his other
// clips under its name.
const PLACE = { tall: 0.16, wide: 0.25625, under: 112 };
const MARK_OUT = 6;
const WORDS_WIDE = 440;
const PANEL = { w: 400, tall: 176, gap: 16, beside: 48 };
// What his earlier films taught (first-rules.js), right of the footage and the words: at most this wide, and
// none where it would be narrower than the least.
const RULES = { most: 560, least: 280 };

// One picture, kept by its address across drawings. A clip is there before its picture is made: one
// that does not load yet is asked for again a few times, and its clip is not shown until it does.
const pictures = new Map();
const AGAIN = { ms: 2000, times: 15 };
function pictureOf(c, redraw, tries = 0) {
  if (!c?.poster?.startsWith('/media/')) return null;
  const key = c.poster.split('?')[0];
  let p = pictures.get(key);
  if (!p) {
    const img = h('img', { class: 'picture whole', alt: '', decoding: 'async', draggable: 'false' });
    p = { img, ready: false, failed: false };
    img.addEventListener('load', () => { p.ready = true; if (!calmNow()) img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE.picture, easing: 'ease-out' }); redraw(); });
    img.addEventListener('error', () => { p.failed = true; redraw(); if (tries < AGAIN.times) setTimeout(() => { if (pictures.get(key) !== p) return; pictures.delete(key); pictureOf(c, redraw, tries + 1); }, AGAIN.ms); });
    img.src = c.poster;
    pictures.set(key, p);
  }
  return p;
}
// The picture's own shape once it is there, else the clip's.
const shapeOf = (x) => (x?.p?.ready && x.p.img.naturalHeight ? x.p.img.naturalWidth / x.p.img.naturalHeight : x?.c?.shape ?? 16 / 9);

// What cut0 is, said where a film's name stands until there is a film: the words of its website, whole.
const ABOUT = 'The storytelling layer for AI video editing';
// The acts that bring footage into the empty place.
const FILLS = new Set(['add', 'again']);
// What Return, J and the corner do now: what waits for him first, else the act of the state.
export function cornerOf(st, first, waiting, undo = null) {
  if (st.ask.on) return [{ id: 'send', keys: ['Return'], label: FIELDS[st.ask.mode]?.[1] ?? 'Send' }, { id: 'cancel', keys: ['Esc'], label: 'Cancel' }];
  // A folder chosen is added by that. One cut0 could not take leaves nothing to go back from, so the place
  // goes on asking for footage, with why under it.
  if (st.chosen) return st.chosen.busy ? [] : [{ id: 'next', keys: ['J'], label: ACTS.add }];
  const label = waiting ? nextLabel(waiting) : first.act ? ACTS[first.act] : null;
  // With a question or his answer in hand and nothing after it, the way back to the footage.
  const next = label ? [{ id: 'next', keys: ['J'], label }] : st.chap.loose ? [{ id: 'escape', keys: ['Esc'], label: 'Back' }] : [];
  // A new film, not begun yet: the way back to the one he came from.
  if (st.from && !st.first.project) next.push({ id: 'escape', keys: ['Esc'], label: 'Back' });
  // The folder he added a moment ago, taken out again.
  return undo && !waiting ? [...next, { id: 'undo', keys: ['Z'], label: 'Take out' }] : next;
}

export function renderFirst(root, st, on, waiting = null) {
  const W = innerWidth;
  const H = innerHeight;
  const f = st.first;
  const first = firstOf(f);
  const chosen = f.clips.length ? null : st.chosen;
  const part = { id: 'first', node: { id: 'first', name: chosen?.name ?? 'Your footage', versions: [], children: [], choices: [] }, pic: null };
  const band = bandOf(W, H);
  const r = { x: band.left, y: band.top, h: Math.min(PLACE.tall * H, (PLACE.wide * W * 9) / 16) };
  const vt = r.y + r.h + PLACE.under;
  root.classList.add('chapters');
  root.dataset.first = first.state;
  let top = root.querySelector(':scope > .plane.first');
  if (!top) { top = h('div', { class: 'plane first', onclick: (ev) => { if (st.chap.about && ev.target.matches('.plane, .chapter-fixed, .films, .films-box, .films-high')) on.about(); } }); root.replaceChildren(top); }
  const redraw = () => { if (st.first === f && top.isConnected) renderFirst(root, st, on, waiting); };

  // The place: the first clip's picture once there is one. Those after it stand under the row.
  const shown = f.clips.map((c) => ({ c, p: pictureOf(c, redraw) })).filter((x) => x.p?.ready);
  const kids = [];
  const put = (cls, key, x, y, w, hh, p, go) => {
    const el = h('div', { class: `item${p?.ready ? '' : ' empty'}${cls}`, 'data-key': key, onclick: go }, ...(p?.ready ? [p.img] : []));
    Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` });
    el.style.setProperty('--r', `${pictureCorner(w, hh)}px`);
    kids.push(el);
  };
  const lead = shown[0] ?? null;
  const w0 = r.h * shapeOf(lead);
  const library = () => on.library();
  // What a press here is about: the folder chosen, the question in hand, or what the place asks for.
  const ch = chosenOf(st);
  const about = [chosen?.path, ch?.thing?.key, ch?.done?.key, first.act].join(' ');
  put('', 'first', r.x, r.y, w0, r.h, lead?.p ?? null, lead ? library : () => on.first());
  // Footage is added where it will stand: the command as the corner draws it, in the middle of the empty
  // place, and not a second time in the corner. The whole place takes the press.
  const all = cornerOf(st, first, waiting, st.undo?.project === f.project && f.folders.some((x) => x.path === st.undo?.folder));
  const here = lead || st.ask.on ? [] : chosen ? all : !waiting && FILLS.has(first.act) ? all.filter((c) => c.id === 'next') : [];
  for (const c of here) {
    kids[0].append(commandButton(c, () => {}));
  }
  if (!lead) kids[0].dataset.act = chosen ? 'add' : first.act ?? '';
  const mark = h('div', { class: 'chapter-mark' }, ...['tl', 'tr', 'bl', 'br'].map((x) => h('i', { class: x })));
  Object.assign(mark.style, { transform: `translate(${r.x - MARK_OUT}px, ${r.y - MARK_OUT}px)`, width: `${w0 + 2 * MARK_OUT}px`, height: `${r.h + 2 * MARK_OUT}px` });
  kids.push(mark);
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
  const rules = f.project && rulesWide >= RULES.least ? on.firstRules?.({ x: rulesX, y: r.y, w: rulesWide, high: band.lowEnd - (st.ask.on && lead ? PANEL.tall + PANEL.gap : 0) - r.y }) : null;
  if (rules) kids.push(rules);
  const tall = Math.round(CLIP.tall * H);
  const end = rules ? rulesX - PANEL.beside : band.right;
  let x = band.left;
  for (const { c, p } of shown.slice(1)) {
    const w = tall * shapeOf({ c, p });
    if (x + w > end + 0.5) break;
    put(' clip', `clip:${c.id}`, x, vt, w, tall, p, library);
    const words = h('div', { class: 'chapter-count clip-words', text: clipWords(c) });
    Object.assign(words.style, { left: `${x}px`, top: `${vt + tall + CLIP.under}px` });
    kids.push(words);
    x += Math.max(w, CLIP.slot) + CLIP.gap;
  }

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
  const inPanel = st.ask.on && !lead;
  const cmds = st.chap.about ? on.films.commands() : inPanel ? [] : all.filter((c) => !here.includes(c));
  st.chap.shown = new Set(all.map((c) => c.id));
  const count = f.total || f.count;
  kids.push(h('div', { class: 'chapter-fixed' },
    frameLine(h('div', {}), band.fr, f.project ? [filmName(st, [], on), ...(count ? [h('span', { class: 'frame-count', text: several(count, f.total ? 'clip' : 'file') })] : [])]
      : [h('p', { class: 'frame-title own', text: 'cut0' }), h('p', { class: 'frame-about', text: ABOUT })], f.project ? viewsRow(on.over?.() ?? 'film') : null),
    frameBar(h('div', {}), band.fr, cmds, (id) => on.chapter(id), about)));
  // The one panel: for a folder under the empty place, where his eyes are; with his clips there, where
  // it always is, right of the words over the commands. Its foot stays, a refusal grows it up.
  const panel = top.querySelector(':scope > .chapter-ask');
  fill(top, [...kids, panel, top.querySelector(':scope > .films')]);
  drawBehind(top, st, [], on, band);
  const left = lead ? band.left + WORDS_WIDE + PANEL.beside : r.x;
  const place = { x: left, y: lead ? band.lowEnd - PANEL.tall : r.y + r.h + NAME.under + NAME.line + PANEL.gap, w: Math.min(PANEL.w, band.right - left), most: PANEL.tall };
  renderAskPanel(top, st, on, FIELDS[st.ask.mode] ? { first: true } : null, { about: st.ask.mode !== 'add' ? st.title ?? '' : part.node.name, to: null, place, commands: inPanel ? all : [], placeholder: fieldOf(st.ask.mode, st.first), calm: calmNow() });
}
