//
//
import { h } from './view.js';
import { still, previewOf } from './canvas.js';
import { currentOf, inFilm } from './model.js';
import { renderCompare } from './chapters-compare.js';
import { agentsTag, agentsList, agoOf } from './chapters-agents.js';
import { renderAsk, askedBlock, askTarget } from './chapters-ask.js';

const PICK = { w: 492 / 1920, step: 690 / 1920, tall: 0.4 };
const EDGE = { left: 0.12, right: 0.07 };
const EMPTY = { node: null, preview: null };
const LARGE = { tall: 360, clear: 24, beside: 32, words: 320, column: 440, swap: 150, round: 28 };

const shapes = new Map();
let told = null;
// Told too once the face has loaded: the names are measured in it.
export const onShape = (f) => { told = f; if (typeof document !== 'undefined') document.fonts?.ready.then(() => told?.()); };
// A picture's shape when known, else null (not loaded yet, or no picture).
export function shapeKnown(st, it) {
  const p = previewOf(it);
  const url = p?.id ? st.stills.get(p.id)?.url : null;
  return url ? shapes.get(url.split('?')[0]) ?? null : null;
}

function versionsOf(node) {
  const row = currentOf(node);
  const others = node.versions.filter((v) => v !== row && !v.now);
  return { row, others, list: row ? [row, ...others] : others };
}
const questionOf = (node) => node.choices.find((c) => c.kind === 'decision' && c.status === 'open' && c.question) ?? null;

const MARK = { out: 6 };
const TITLE = { top: 0.13, clear: 40 };
const NAME = { under: 12, line: 14, lines: 2, count: 4, dot: 12 };

let ctx = null;
function nameWidth(text, weight) {
  if (typeof document === 'undefined') return text.length * 8;
  ctx ??= document.createElement('canvas').getContext('2d');
  ctx.font = `${weight} 11px Inter, system-ui, sans-serif`;
  ctx.letterSpacing = '0.66px';
  return ctx.measureText(text.toUpperCase()).width;
}
function nameLines(text, room, weight = 400, measure = nameWidth) {
  const lines = [];
  let line = '';
  for (const w of String(text ?? '').split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${w}` : w;
    if (measure(next, weight) <= room) { line = next; continue; }
    if (!line || lines.length === NAME.lines - 1) break;
    lines.push(line);
    line = measure(w, weight) <= room ? w : '';
    if (!line) break;
  }
  if (line) lines.push(line);
  return lines;
}

export function chaptersRow(parts, W, H, shape = () => null) {
  const left = EDGE.left * W;
  const room = W - EDGE.right * W - left;
  const most = Math.min((PICK.w * W * 9) / 16, PICK.tall * H);
  const gapOf = (ph) => (ph * 16 / 9) * ((PICK.step - PICK.w) / PICK.w);
  const shaped = parts.map((p) => { const pic = inFilm(p.node) ? p.pic : null; return { p, pic, a: pic ? shape(pic) ?? 16 / 9 : 16 / 9 }; });
  const sum = shaped.reduce((s, x) => s + x.a, 0) + Math.max(0, parts.length - 1) * gapOf(1);
  const ph = sum > 0 ? Math.min(most, room / sum) : most;
  const gap = gapOf(ph);
  const top = TITLE.top * H + titleSize(H) + TITLE.clear;
  let x = left;
  const items = shaped.map(({ p, pic, a }, i) => {
    const r = { key: `part:${p.id}`, it: pic ?? EMPTY, empty: !pic, part: i, x, y: top, w: ph * a, h: ph };
    x += r.w + gap;
    return r;
  });
  return { items, parts, height: ph, gap, top, left, right: left + room, byKey: new Map(items.map((r) => [r.key, r])) };
}

export function largeOf(st, ch, W, H, a) {
  const rowBottom = st.row.top + st.row.height;
  const top = rowBottom + NAME.under + (NAME.lines + 1) * NAME.line + NAME.count + LARGE.clear;
  const bottom = H - 0.08 * H - 22 - LARGE.clear;
  const left = st.row.left;
  const item = st.row.items[ch.index];
  if (ch.question && item?.empty) return { top, bottom, left, pic: null, words: { x: left, w: Math.min(LARGE.column, st.row.right - left) } };
  const hh = Math.max(0, Math.min(LARGE.tall, bottom - top, (st.row.right - left - LARGE.beside - LARGE.words) / a));
  const pic = { x: left, y: top, w: hh * a, h: hh };
  const x = left + pic.w + LARGE.beside;
  return { top, bottom, left, pic, words: { x, w: Math.min(LARGE.column, st.row.right - x) } };
}

// A still's shape, read once it is decoded: its inside after any black bars are trimmed (canvas.js
// sets --fw and --fh, the inside's share of a 16 by 9 box, on a trimmed still), else the file's.
export function shapeOf(img) {
  if (!img || img._shapeAsked) return;
  img._shapeAsked = true;
  const mark = () => {
    const fw = parseFloat(img.style.getPropertyValue('--fw'));
    const fh = parseFloat(img.style.getPropertyValue('--fh'));
    const a = img.classList.contains('shaped') && fw && fh ? (fw / fh) * (16 / 9) : img.naturalWidth / Math.max(1, img.naturalHeight);
    if (!(a > 0)) return;
    img.dataset.shape = a.toFixed(4);
    shapes.set(img.dataset.path, a);
    // Told for every still decoded: another part may show the same still and wait on its shape.
    told?.();
  };
  img.decode().then(mark, () => {});
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const time = (t) => { const s = Math.max(0, Math.round(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function chosenOf(st) {
  const c = st.chap;
  const p = st.row.parts?.[c.chosen];
  if (!p) return null;
  const node = p.node;
  const { row, others, list } = versionsOf(node);
  const open = !!c.compare && list.length > 0;
  const pick = open ? clamp(c.pick, 0, list.length - 1) : 0;
  const version = open ? list[pick] : row;
  const inRow = !!row && version === row;
  const question = open ? null : questionOf(node);
  // What plays: the part as it plays in the film, else a version's own preview once built.
  const preview = inRow ? (inFilm(node) ? node.preview ?? row.preview ?? null : null) : version && version.state !== 'not built' ? version.preview ?? null : null;
  const playable = !!preview?.id && preview.status !== 'failed' && preview.status !== 'none' && (!!preview.ask || preview.status === 'ready');
  const versionsChoice = node.choices.find((c2) => c2.kind === 'versions');
  const canUse = open && !inRow && versionsChoice?.status === 'open' && version.state !== 'superseded' && version.state !== 'not built' && !version.waits && version.id !== node.playing;
  return { part: p, index: c.chosen, row, others, list, pick, version, inRow, question, preview, playable, canUse, key: inRow || !version ? `part:${p.id}` : `ver:${version.id}` };
}

export const openOffered = (ch) => !!ch && ch.list.length > 0;
const ORDER = ['parts', 'versions', 'open', 'answer', 'why', 'play', 'use', 'back', 'agents', 'send', 'cancel'];
function commandsOf(st, ch, long) {
  if (!ch) return [];
  if (st.ask?.on) return [{ id: 'send', keys: ['Return'], label: 'Send' }, { id: 'cancel', keys: ['Esc'], label: 'Cancel' }];
  const playing = !!st.chap.play && !st.chap.play.paused;
  const play = ch.playable && { id: 'play', keys: ['Space'], label: playing ? 'Pause' : 'Play' };
  const agents = !!st.agentsToday && { id: 'agents', keys: ['A'], label: st.chap.agents ? 'Close' : 'Agents' };
  const open = openOffered(ch) && { id: 'open', keys: ['Return'], label: 'Open' };
  let want;
  if (st.chap.compare) {
    want = [{ id: 'versions', keys: ['←', '→'], label: 'Versions' }, play, ch.canUse && { id: 'use', keys: ['U'], label: 'Use this version' }, { id: 'back', keys: ['Esc'], label: 'Back' }, agents];
  } else if (ch.question) {
    const answer = { id: 'answer', keys: ch.question.versions.slice(0, 3).map((_, i) => String(i + 1)), label: 'Answer' };
    want = [{ id: 'parts', keys: ['←', '→'], label: 'Parts' }, answer, long && { id: 'why', keys: ['W'], label: st.chap.why ? 'Close' : 'Why' }, agents, open, play];
  } else want = [{ id: 'parts', keys: ['←', '→'], label: 'Parts' }, open, play, agents];
  return want.filter(Boolean).slice(0, 4).sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
}

export function renderChapters(root, st, on) {
  const W = innerWidth;
  const H = innerHeight;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.classList.add('chapters');
  root.dataset.parts = (st.row.parts ?? []).map((x) => x.id).join(' ');
  let top = root.querySelector(':scope > .plane');
  if (!top) {
    top = h('div', { class: 'plane' });
    root.replaceChildren(top);
  }
  const world = top.querySelector(':scope > .world') ?? top.appendChild(h('div', { class: 'world' }));
  const joins = world.querySelector(':scope > .joins') ?? world.appendChild(h('div', { class: 'joins' }));
  const layer = world.querySelector(':scope > .items') ?? world.appendChild(h('div', { class: 'items' }));
  const labels = world.querySelector(':scope > .labels') ?? world.appendChild(h('div', { class: 'labels' }));
  const cmpLayer = top.querySelector(':scope > .chapter-compare') ?? top.appendChild(h('div', { class: 'chapter-compare' }));
  const ch = chosenOf(st);
  const compare = !!st.chap.compare && !!ch;
  const level = compare ? '2' : '1';
  const was = root.dataset.level;
  const turn = !!was && was !== level && !calm;
  const fromEl = turn ? (level === '2' ? world.querySelector(':scope > .chapter-large') : cmpLayer.querySelector('.compare-item.chosen')) : null;
  const from = fromEl?.getBoundingClientRect() ?? null;
  root.dataset.level = level;
  const keep = new Set();
  for (const r of st.row.items) {
    const key = `pic:${r.key}`;
    keep.add(key);
    let el = st.media.get(key);
    if (!el) {
      el = h('div', { class: 'item', 'data-key': r.key });
      st.media.set(key, el);
    }
    el.classList.toggle('empty', r.empty);
    Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    el.style.setProperty('--r', `${0.35 * Math.min(r.w, r.h)}px`);
    const img = r.empty ? null : still(st, r);
    if (!r.empty) shapeOf(st.media.get(`still:${r.key}`));
    if (img ? el.firstChild !== img || el.children.length !== 1 : el.firstChild) el.replaceChildren(...(img ? [img] : []));
    if (el.parentNode !== layer) layer.append(el);
  }
  for (const [k, el] of st.media) if (k.startsWith('pic:') && !keep.has(k)) { el.remove(); st.media.delete(k); }
  const o = world.getBoundingClientRect();
  const painted = (r) => {
    const el = st.media.get(`pic:${r.key}`);
    if (!el?.isConnected) return r;
    const q = (el.querySelector(':scope > img') ?? el).getBoundingClientRect();
    return { x: q.left - o.left, y: q.top - o.top, w: q.width, h: q.height };
  };
  const lines = [];
  for (let i = 0; i + 1 < st.row.items.length; i++) {
    const a = painted(st.row.items[i]);
    const z = painted(st.row.items[i + 1]);
    const x = a.x + a.w;
    const film = inFilm(st.row.parts[i].node) && inFilm(st.row.parts[i + 1].node);
    const el = h('i', { class: film ? 'join film' : 'join', 'data-from': String(i) });
    Object.assign(el.style, { left: `${x}px`, top: `${a.y + a.h / 2 - (film ? 1 : 0.5)}px`, width: `${Math.max(0, z.x - x)}px`, height: `${film ? 2 : 1}px` });
    lines.push(el);
  }
  joins.replaceChildren(...lines);
  let mark = world.querySelector(':scope > .chapter-mark');
  if (!mark) { mark = h('div', { class: 'chapter-mark' }, ...['tl', 'tr', 'bl', 'br'].map((k) => h('i', { class: k }))); world.append(mark); }
  const held = ch ? st.row.items[ch.index] : null;
  if (held) {
    const q = painted(held);
    mark.style.display = '';
    mark.style.transform = `translate(${q.x - MARK.out}px, ${q.y - MARK.out}px)`;
    Object.assign(mark.style, { width: `${q.w + 2 * MARK.out}px`, height: `${q.h + 2 * MARK.out}px` });
    mark.dataset.key = held.key;
  } else mark.style.display = 'none';
  const words = [];
  const gap = st.row.gap;
  const rowBottom = st.row.top + st.row.height;
  st.row.items.forEach((r, i) => {
    const node = st.row.parts[i].node;
    const chosen = !!ch && ch.index === i;
    const dot = questionOf(node);
    const room = Math.max(0, Math.min(r.w + gap - 8, st.row.right - r.x) - (dot ? NAME.dot : 0));
    const lines = nameLines(node.name, room, chosen ? 600 : 400);
    const n = versionsOf(node).list.length;
    const name = h('div', { class: `chapter-name${inFilm(node) ? '' : ' out'}${chosen ? ' chosen' : ''}`, 'data-part': String(i) },
      ...(dot ? [h('span', { class: 'chapter-dot', 'aria-label': '' })] : []),
      h('span', { class: 'chapter-name-text' }, ...lines.map((t) => h('span', { class: 'chapter-name-line', text: t }))));
    Object.assign(name.style, { left: `${r.x}px`, top: `${rowBottom + NAME.under}px`, width: `${room + (dot ? NAME.dot : 0)}px` });
    words.push(name);
    if (n >= 2) {
      const count = h('div', { class: 'chapter-count', 'data-part': String(i), text: `${n} versions` });
      Object.assign(count.style, { left: `${r.x}px`, top: `${rowBottom + NAME.under + NAME.lines * NAME.line + NAME.count}px`, maxWidth: `${room}px` });
      words.push(count);
    }
  });
  labels.replaceChildren(...words);
  let large = world.querySelector(':scope > .chapter-large');
  let column = world.querySelector(':scope > .chapter-chosen');
  const held0 = ch ? st.row.items[ch.index] : null;
  const place = held0 ? largeOf(st, ch, W, H, held0.empty ? 16 / 9 : shapeKnown(st, held0.it) ?? 16 / 9) : null;
  if (place?.pic) {
    if (!large) { large = h('div', { class: 'chapter-large' }); world.append(large); }
    const p = place.pic;
    large.classList.toggle('empty', held0.empty);
    large.dataset.part = String(ch.index);
    large.dataset.key = held0.key;
    Object.assign(large.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` });
    large.style.setProperty('--r', `${Math.min(0.35 * Math.min(p.w, p.h), LARGE.round)}px`);
    const lr = { key: `large:${held0.key}`, it: held0.it };
    const img = held0.empty ? null : still(st, lr);
    if (!held0.empty) shapeOf(st.media.get(`still:${lr.key}`));
    const video = !compare && st.chap.play?.key === ch.key ? st.chap.play.el : null;
    if (video && img?.dataset.trim) video.style.setProperty('object-view-box', img.dataset.trim);
    const kids = [img, video].filter(Boolean);
    if (kids.length !== large.children.length || kids.some((k, i) => large.children[i] !== k)) large.replaceChildren(...kids);
  } else if (large) { large.remove(); large = null; }
  if (ch) {
    const node = ch.part.node;
    const sub = inFilm(node)
      ? [h('span', { text: `Starts ${time(node.in)}` }), h('span', { text: `${time(node.out - node.in)} long` })]
      : [h('span', { text: currentOf(node)?.state === 'not built' ? 'Not built yet' : 'Planned' })];
    const n = versionsOf(node).list.length;
    const block = readingOf(st, ch);
    const kids = [h('p', { class: 'chapter-part-name', text: node.name }), h('div', { class: 'chapter-sub' }, ...sub),
      ...(n >= 2 ? [h('p', { class: 'chapter-versions', text: `${n} versions` })] : []), ...(block ? [block] : []),
      askedBlock(st, node.id, place.words.w, { titleOf: (lane) => st.agents?.titleOf(lane) ?? null, agoOf })].filter(Boolean);
    if (!column) { column = h('div', { class: 'chapter-chosen' }); world.append(column); }
    column.replaceChildren(...kids);
    column.dataset.part = String(ch.index);
    Object.assign(column.style, { left: `${place.words.x}px`, top: `${place.top}px`, width: `${place.words.w}px`, maxHeight: `${Math.max(0, place.bottom - place.top)}px` });
  } else if (column) { column.remove(); column = null; }
  const swapped = !!ch && st.chap.shownPart !== ch.index && st.chap.shownPart != null && !compare && !turn && !calm;
  st.chap.shownPart = ch ? ch.index : null;
  if (swapped) for (const x of [large, column]) x?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: LARGE.swap, easing: 'ease-out' });
  const fixed = top.querySelector(':scope > .chapter-fixed') ?? top.appendChild(h('div', { class: 'chapter-fixed' }));
  const title = h('h1', { class: 'chapter-title', text: compare ? ch.part.node.name ?? '' : st.title ?? '' });
  title.style.setProperty('--cap', `${0.049 * H}px`);
  const size = titleSize(H);
  const tTop = TITLE.top * H;
  Object.assign(title.style, { left: `${EDGE.left * W}px`, top: `${tTop}px`, maxWidth: `${(1 - EDGE.left - EDGE.right) * W - 180}px` });
  const filmName = compare ? h('p', { class: 'chapter-film-name', text: st.title ?? '' }) : null;
  if (filmName) Object.assign(filmName.style, { left: `${EDGE.left * W}px`, top: `${tTop - 0.12 * size - 22}px` });
  if (compare) renderCompare(cmpLayer, st, ch, W, H, { shapeKnown, stateOf, readingOf, shapeOf, titleSize }); else cmpLayer.replaceChildren();
  const context = compare ? null : column?.querySelector('.reading-context') ?? null;
  if (context && st.chap.why) {
    context.style.maxHeight = `${Math.max(3 * 20, place.bottom - context.getBoundingClientRect().top)}px`;
    let t = 0;
    context.addEventListener('scroll', () => { context.classList.add('scrolling'); clearTimeout(t); t = setTimeout(() => context.classList.remove('scrolling'), 700); }, { passive: true });
  }
  const long = !!context && (st.chap.why || context.scrollHeight > context.clientHeight + 1);
  const cmds = commandsOf(st, ch, long);
  st.chap.shown = new Set(cmds.map((c) => c.id));
  const bar = h('div', { class: 'chapter-commands' }, ...cmds.map((c) => h('button', { class: 'chapter-command', type: 'button', 'data-command': c.id, onmousedown: (ev) => ev.preventDefault(), onclick: () => on.chapter?.(c.id) },
    ...c.keys.map((k) => h('span', { class: 'chapter-key', text: k })), h('span', { class: 'chapter-command-label', text: c.label }))));
  Object.assign(bar.style, { right: `${EDGE.right * W}px`, bottom: `${0.08 * H}px` });
  const view = st.agents?.view() ?? null;
  st.agentsToday = view?.today ?? 0;
  const tag = view?.loaded ? agentsTag(view, { right: EDGE.right * W, top: tTop }) : null;
  let list = null;
  if (tag && st.chap.agents) {
    const made = agentsList(view, { right: EDGE.right * W, top: tTop + 58, bottom: H - 0.08 * H - 22 - 24 });
    list = made.card;
    const fresh = made.lanes.filter((l) => !st.agentsAsked?.has(l));
    if (fresh.length) st.agents.lines(fresh);
    st.agentsAsked = new Set([...(st.agentsAsked ?? []), ...made.lanes]);
  }
  if (column) column.style.visibility = list ? 'hidden' : '';
  fixed.replaceChildren(...[filmName, title, tag, list, bar].filter(Boolean));
  if (title.scrollWidth > title.clientWidth + 1) title.style.setProperty('--cap', `${0.049 * H * (title.clientWidth / title.scrollWidth) * 0.98}px`);
  const ask = renderAsk(top, st, on, askTarget(st, ch), { left: EDGE.left * W, bottom: 0.08 * H - 3, right: bar.getBoundingClientRect().left });
  for (const el of [...top.children]) if (el !== world && el !== fixed && el !== cmpLayer && el !== ask) el.remove();
  world.getAnimations().forEach((a) => a.cancel());
  world.style.visibility = compare && !turn ? 'hidden' : '';
  if (turn) {
    const toEl = level === '2' ? cmpLayer.querySelector('.compare-item.chosen') : large;
    const to = toEl?.getBoundingClientRect();
    const ease = { duration: 260, easing: 'cubic-bezier(0.2, 0, 0, 1)' };
    if (from && to?.width && to.height) {
      toEl.animate([{ transformOrigin: '0 0', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` }, { transformOrigin: '0 0', transform: 'none' }], ease);
    }
    const coming = level === '2' ? [...cmpLayer.children] : [...layer.children, joins, labels, mark, column].filter(Boolean);
    for (const el of coming) if (el !== toEl) el.animate([{ opacity: 0 }, { opacity: 1 }], ease);
    if (level === '2') world.animate([{ opacity: 1 }, { opacity: 0 }], ease).finished.then(() => { if (root.dataset.level === '2') world.style.visibility = 'hidden'; }, () => {});
  }
}

export function stateOf(v, node) {
  if (!v) return '';
  return v.state === 'superseded' ? 'Replaced' : v.state === 'not built' ? 'Not built yet' : v === currentOf(node) && inFilm(node) ? 'In the film' : 'Not in the film';
}
export const titleSize = (H) => (0.049 * H) / 0.727;

export function readingOf(st, ch, { version = false } = {}) {
  const lines = [];
  if (st.said) lines.push(h('p', { class: 'reading-said', text: st.said }));
  const want = st.chap.want;
  if (want && ch.preview?.id === want && ch.preview.status !== 'ready') lines.push(h('p', { class: 'reading-status', text: `Preview ${ch.preview.status}` }));
  if (ch.question && !version) {
    const q = ch.question;
    lines.push(h('p', { class: 'reading-question', text: q.question }));
    lines.push(h('ol', { class: 'reading-answers' }, ...q.versions.map((v, i) => h('li', {}, h('span', { class: 'reading-n', text: String(i + 1) }), h('span', { class: 'reading-answer', text: v.label })))));
    if (q.context) lines.push(h('p', { class: `reading-context${st.chap.why ? ' open' : ''}`, text: q.context }));
    if (q.asker || q.time) lines.push(h('p', { class: 'reading-who', text: [q.asker, q.time].filter(Boolean).join(', ') }));
  } else if (ch.version) {
    const v = ch.version;
    const state = stateOf(v, ch.part.node);
    const exPart = Array.isArray(st.explain?.film?.arc) ? st.explain.film.arc.find((p) => p?.id === ch.part.id) ?? null : null;
    const whyText = v.reason || (exPart?.reason_status === 'hidden' ? 'Hidden until picked' : 'No reason given');
    const methods = Array.isArray(exPart?.methods) ? exPart.methods.map((m) => m?.label || m?.concept).filter(Boolean) : [];
    const openNotes = Array.isArray(exPart?.open_notes) ? exPart.open_notes.length : 0;
    const rows = [
      ['Version', v.label, 'version'],
      ['State', state, 'state'],
      ...(v.direction ? [['What it does', v.direction, 'direction']] : []),
      ...(methods.length ? [['Method', methods.join(', '), 'method']] : []),
      ['Why', whyText, v.reason ? 'reason' : 'none'],
      ...(openNotes ? [['Open notes', String(openNotes), 'notes']] : []),
      ...(v.writer ? [['Agent', v.writer, 'who']] : []),
    ];
    lines.push(h('dl', { class: 'reading-list' }, ...rows.flatMap(([k, t, c]) => [h('dt', { text: k }), h('dd', { class: `reading-${c}`, text: t })])));
  }
  return lines.length ? h('div', { class: 'chapter-reading' }, ...lines) : null;
}
