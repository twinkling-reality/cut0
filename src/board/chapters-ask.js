import { h } from './view.js';

const ASK = { most: 4000, answer: 3, wide: 400, least: 300, third: 1 / 3, line: 20, lines: 4, shown: 3, gap: 16, pad: 16 };

let ctx = null;
function textWidth(text) {
  if (typeof document === 'undefined') return text.length * 7;
  ctx ??= document.createElement('canvas').getContext('2d');
  ctx.font = '400 13px Inter, system-ui, sans-serif';
  ctx.letterSpacing = '-0.13px';
  return ctx.measureText(text).width;
}
function wordLines(text, room, most) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  let k = 0;
  for (; k < words.length; k++) {
    const next = line ? `${line} ${words[k]}` : words[k];
    if (textWidth(next) <= room) { line = next; continue; }
    if (!line || lines.length === most - 1) break;
    lines.push(line);
    line = '';
    k--;
  }
  if (k >= words.length) { if (line) lines.push(line); return lines; }
  let last = line || words[k];
  while (last && textWidth(`${last}…`) > room) last = last.includes(' ') ? last.slice(0, last.lastIndexOf(' ')) : last.slice(0, -1);
  if (last || !lines.length) lines.push(`${last}…`);
  else lines[lines.length - 1] = `${lines.at(-1)}…`;
  return lines;
}

export function askTarget(st, ch) {
  if (!ch) return null;
  const part = ch.part.node;
  if (ch.down && ch.version) {
    const v = ch.version;
    const branch = [v.branch, v.id].find((x) => typeof x === 'string' && /^b\d+$/.test(x)) ?? null;
    return { label: `Ask about ${v.label}`, part: part.id, ...(branch ? { branch } : { scene: part.id }) };
  }
  if (ch.question) return { label: 'Ask about this question', part: part.id, scene: part.id };
  return { label: `Ask the agents about ${part.name}`, part: part.id, scene: part.id };
}

// The asks about a part: on it or anything inside it, or on one of its versions; newest first.
export function asksOf(st, partId) {
  const film = st.film;
  const node = film.byId.get(partId);
  if (!node) return [];
  const inside = (id) => { for (let n = film.byId.get(id), i = 0; n && i < 50; n = film.byId.get(n.parent), i++) if (n.id === partId) return true; return false; };
  const versions = new Set(node.versions.flatMap((v) => [v.id, v.branch]));
  return (st.asks ?? []).filter((a) => (a.scene && inside(a.scene)) || (a.branch && versions.has(a.branch)));
}

export function askedBlock(st, partId, room, { titleOf, agoOf }) {
  const asks = asksOf(st, partId);
  const refused = st.ask.refused?.part === partId ? st.ask.refused : null;
  const sent = st.ask.sent?.part === partId && !asks.some((a) => a.text === st.ask.sent.text) ? st.ask.sent : null;
  const latest = refused ?? sent ?? asks[0] ?? null;
  if (!latest) return null;
  const kids = [h('p', { class: 'asked-label', text: 'Asked' }), h('p', { class: 'asked-question' }, ...wordLines(latest.text, room, ASK.answer).map((t) => h('span', { class: 'asked-question-line', text: t })))];
  if (refused) kids.push(h('p', { class: 'asked-refused', text: refused.line }));
  else if (sent || latest.status !== 'answered') kids.push(h('p', { class: 'asked-waiting', text: 'Waiting for an answer' }));
  else {
    if (latest.answer_text) kids.push(h('p', { class: 'asked-answer' }, ...wordLines(latest.answer_text, room, ASK.answer).map((t) => h('span', { class: 'asked-answer-line', text: t }))));
    const who = titleOf(latest.answered_by) ?? 'An agent';
    kids.push(h('p', { class: 'asked-who', text: latest.answered_time ? `${who}, ${agoOf(latest.answered_time)}` : who }));
  }
  const earlier = asks.length - (refused || sent ? 0 : 1);
  if (earlier > 0) kids.push(h('p', { class: 'asked-earlier', text: `and ${earlier} earlier` }));
  return h('div', { class: 'chapter-asked' }, ...kids);
}

export function askWidth(W) { return Math.round(Math.max(Math.min(ASK.least, W - 2 * ASK.gap), Math.min(ASK.wide, ASK.third * W))); }

export function renderAskPanel(top, st, on, target, { about, who, place, origin, calm, partId, titleOf, agoOf }) {
  let panel = top.querySelector(':scope > .chapter-ask');
  if (!panel) {
    const field = h('textarea', { class: 'chapter-ask-field', rows: '1', maxlength: String(ASK.most), autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Your question' });
    field.addEventListener('input', () => { st.ask.text = field.value; grow(field); });
    field.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); on.askSend(); } else if (ev.key === 'Escape') { ev.preventDefault(); on.askCancel(); }
    });
    field.addEventListener('blur', () => { if (st.ask.on) on.askCancel(); });
    panel = h('section', { class: 'chapter-ask', 'aria-label': 'Ask the agents', onmousedown: (ev) => { if (ev.target !== field) ev.preventDefault(); } },
      h('div', { class: 'ask-about' }), h('p', { class: 'ask-who' }), field, h('div', { class: 'ask-history' }));
    top.append(panel);
  }
  const [head, whoLine, field, history] = panel.children;
  const open = !!(st.ask.on && target && place);
  if (!open) {
    if (panel.dataset.open === '1' && !calm && panel.style.display !== 'none') {
      panel.dataset.open = '0';
      panel.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.9)' }], { duration: 140, easing: 'cubic-bezier(0.4, 0, 1, 1)' }).finished.then(() => { if (panel.dataset.open !== '1') panel.style.display = 'none'; }, () => {});
    } else if (panel.dataset.open !== '1' || calm) { panel.dataset.open = '0'; panel.style.display = 'none'; }
    if (field.value) field.value = '';
    return panel;
  }
  const wide = askWidth(innerWidth);
  head.replaceChildren(
    h('div', { class: `ask-about-pic${about.src ? '' : ' empty'}` }, ...(about.src ? [thumb(about)] : [])),
    h('div', { class: 'ask-about-words' }, h('p', { class: 'ask-about-name', text: about.name }), ...(about.sub ? [h('p', { class: 'ask-about-sub', text: about.sub })] : [])));
  whoLine.replaceChildren(...(who.length
    ? [h('span', { class: 'ask-who-to', text: 'To ' }), h('span', { class: 'ask-who-name', text: who[0] }), ...(who.length > 1 ? [h('span', { class: 'ask-who-to', text: ` and ${who.length - 1} more` })] : []), h('span', { class: 'ask-who-to', text: ', working on this part' })]
    : [h('span', { class: 'ask-who-to', text: 'No agent is working on this part. Your question waits for one.' })]));
  field.placeholder = target.label;
  if (field.value !== st.ask.text) field.value = st.ask.text;
  const room = wide - 2 * ASK.pad;
  const asks = asksOf(st, partId);
  const refused = st.ask.refused?.part === partId ? st.ask.refused : null;
  const sent = st.ask.sent?.part === partId && !asks.some((x) => x.text === st.ask.sent.text) ? st.ask.sent : null;
  const list = [...(refused ? [{ ...refused, refused: true }] : []), ...(sent ? [{ ...sent, waiting: true }] : []), ...asks];
  const items = list.slice(0, ASK.shown).map((x) => {
    const kids = [h('p', { class: 'ask-q' }, ...wordLines(x.text, room, 2).map((t) => h('span', { text: t })))];
    if (x.refused) kids.push(h('p', { class: 'ask-refused', text: x.line }));
    else if (x.waiting || x.status !== 'answered') kids.push(h('p', { class: 'ask-waiting', text: 'Waiting for an answer' }));
    else {
      if (x.answer_text) kids.push(h('p', { class: 'ask-a' }, ...wordLines(x.answer_text, room, ASK.answer).map((t) => h('span', { text: t }))));
      const by = titleOf(x.answered_by) ?? 'An agent';
      kids.push(h('p', { class: 'ask-by', text: x.answered_time ? `${by}, ${agoOf(x.answered_time)}` : by }));
    }
    return h('div', { class: `ask-item${x.refused ? ' refused' : ''}` }, ...kids);
  });
  if (list.length > ASK.shown) items.push(h('p', { class: 'ask-earlier', text: `and ${list.length - ASK.shown} earlier` }));
  history.replaceChildren(...items);
  history.style.display = items.length ? '' : 'none';
  const was = panel.dataset.open === '1' && panel.style.display !== 'none';
  panel.style.display = '';
  panel.dataset.open = '1';
  Object.assign(panel.style, { left: `${place.x}px`, top: `${place.y}px`, width: `${wide}px`, maxHeight: `${place.most}px` });
  grow(field);
  const ph = panel.getBoundingClientRect().height;
  const y = place.fit ? Math.max(place.top, Math.min(place.y, place.bottom - ph)) : place.y;
  panel.style.top = `${y}px`;
  panel.dataset.side = place.side;
  if (!was && !calm && origin) {
    panel.style.transformOrigin = `${origin.x + origin.w / 2 - place.x}px ${origin.y + origin.h / 2 - y}px`;
    panel.animate([{ opacity: 0, transform: 'scale(0.9)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
  }
  return panel;
}
function thumb(about) {
  const img = h('img', { src: about.src, alt: '', draggable: 'false' });
  if (about.trim) img.style.setProperty('object-view-box', about.trim);
  return img;
}
function grow(field) {
  field.style.height = '0px';
  const pad = 16;
  field.style.height = `${Math.min(ASK.lines * ASK.line, Math.max(ASK.line, field.scrollHeight - pad)) + pad}px`;
}
