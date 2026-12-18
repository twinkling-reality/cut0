import { h } from './view.js';

const ASK = { most: 4000, answer: 3, line: 20, lines: 4, shown: 3, pad: 14 };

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

// A verdict goes on a version the daemon keeps as a branch ("b12"); a new version is planned on a
export function verdictTarget(ch) {
  if (!ch?.down || !ch.version) return null;
  return [ch.version.branch, ch.version.id].find((x) => typeof x === 'string' && /^b\d+$/.test(x)) ?? null;
}
export function newVersionTarget(ch) {
  if (!ch || ch.down) return null;
  return (ch.part.node.children ?? []).length ? null : ch.part.node.id;
}
export const VERDICTS = [['keep', 'Keep'], ['revise', 'Revise'], ['maybe', 'Maybe'], ['cut', 'Cut']];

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

export const ASK_WIDE = 400;
export const ASK_LEAST = 230;

export function renderAskPanel(top, st, on, target, { about, who, place, calm, partId, titleOf, agoOf }) {
  let panel = top.querySelector(':scope > .chapter-ask');
  if (!panel) {
    const field = h('textarea', { class: 'chapter-ask-field', rows: '1', maxlength: String(ASK.most), autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Your question' });
    field.addEventListener('input', () => {
      st.ask.text = field.value;
      grow(field);
      // A line said about what was missing goes once something is typed.
      if (st.ask.line && st.ask.mode === 'version') { st.ask.line = null; panel.querySelector('.ask-history').replaceChildren(); panel.querySelector('.ask-history').style.display = 'none'; }
    });
    field.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); on.askSend(); } else if (ev.key === 'Escape') { ev.preventDefault(); on.askCancel(); }
      else if (st.ask.mode === 'verdict' && /^[1-4]$/.test(ev.key) && !field.value) { ev.preventDefault(); on.verdictPick(Number(ev.key)); }
    });
    field.addEventListener('blur', () => { if (st.ask.on) on.askCancel(); });
    panel = h('section', { class: 'chapter-ask', 'aria-label': 'Ask the agents', onmousedown: (ev) => { if (ev.target !== field) ev.preventDefault(); } },
      h('div', { class: 'ask-about' }), h('p', { class: 'ask-who' }), field, h('div', { class: 'ask-history' }));
    top.append(panel);
  }
  const [head, field, history] = ['.ask-about', '.chapter-ask-field', '.ask-history'].map((x) => panel.querySelector(x));
  const whoLine = panel.querySelector('.ask-who');
  const open = !!(st.ask.on && target && place);
  if (!open) {
    if (panel.dataset.open === '1' && !calm && panel.style.display !== 'none') {
      panel.dataset.open = '0';
      panel.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.96)' }], { duration: 140, easing: 'cubic-bezier(0.4, 0, 1, 1)' }).finished.then(() => { if (panel.dataset.open !== '1') panel.style.display = 'none'; }, () => {});
    } else if (panel.dataset.open !== '1' || calm) { panel.dataset.open = '0'; panel.style.display = 'none'; }
    if (field.value) field.value = '';
    return panel;
  }
  const wide = place.w;
  head.replaceChildren(
    h('div', { class: `ask-about-pic${about.src ? '' : ' empty'}` }, ...(about.src ? [thumb(about)] : [])),
    h('div', { class: 'ask-about-words' }, h('p', { class: 'ask-about-name', text: about.name }), ...(about.sub ? [h('p', { class: 'ask-about-sub', text: about.sub })] : [])));
  if (about.sub) head.after(whoLine); else head.lastChild.append(whoLine);
  whoLine.replaceChildren(...(who.length
    ? [h('span', { class: 'ask-who-to', text: 'To ' }), h('span', { class: 'ask-who-name', text: who[0] }), ...(who.length > 1 ? [h('span', { class: 'ask-who-to', text: ` and ${who.length - 1} more` })] : []), h('span', { class: 'ask-who-to', text: ', working on this part' })]
    : [h('span', { class: 'ask-who-to', text: 'No agent is working on this part. Your question waits for one.' })]));
  if (field.value !== st.ask.text) field.value = st.ask.text;
  const mode = st.ask.mode ?? 'ask';
  panel.dataset.mode = mode;
  if (mode !== 'ask') {
    panel.setAttribute('aria-label', mode === 'verdict' ? 'Verdict on this version' : 'A new version');
    whoLine.style.display = mode === 'verdict' ? '' : 'none';
    if (mode === 'verdict') {
      whoLine.replaceChildren(h('span', { class: 'ask-choices' }, ...VERDICTS.map(([, label], i) => h('button', { class: `ask-choice${st.ask.pick === i + 1 ? ' on' : ''}`, type: 'button', 'data-pick': String(i + 1), onclick: () => on.verdictPick(i + 1) },
        h('span', { class: 'frame-key', text: String(i + 1) }), h('span', { class: 'frame-label', text: label })))));
      field.placeholder = 'Words with it, if any';
    } else {
      whoLine.replaceChildren();
      field.placeholder = 'What should this version do differently?';
    }
    history.replaceChildren(...(st.ask.line ? [h('p', { class: 'ask-refused', text: st.ask.line })] : []));
    history.style.display = history.children.length ? '' : 'none';
    const was = panel.dataset.open === '1' && panel.style.display !== 'none';
    panel.style.display = '';
    panel.dataset.open = '1';
    Object.assign(panel.style, { left: `${place.x}px`, top: `${place.y}px`, width: `${wide}px`, maxHeight: 'none' });
    grow(field);
    if (!was && !calm) {
      panel.style.transformOrigin = '0 0';
      panel.animate([{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
    }
    return panel;
  }
  panel.setAttribute('aria-label', 'Ask the agents');
  whoLine.style.display = '';
  field.placeholder = target.label;
  const room = wide - 2 * ASK.pad;
  const asks = asksOf(st, partId);
  const refused = st.ask.refused?.part === partId ? st.ask.refused : null;
  const sent = st.ask.sent?.part === partId && !asks.some((x) => x.text === st.ask.sent.text) ? st.ask.sent : null;
  const list = [...(refused ? [{ ...refused, refused: true }] : []), ...(sent ? [{ ...sent, waiting: true }] : []), ...asks];
  const itemOf = (x, qLines = 2, aLines = ASK.answer) => {
    const kids = [h('p', { class: 'ask-q' }, ...wordLines(x.text, room, qLines).map((t) => h('span', { text: t })))];
    if (x.refused) kids.push(h('p', { class: 'ask-refused', text: x.line }));
    else if (x.waiting || x.status !== 'answered') kids.push(h('p', { class: 'ask-waiting', text: 'Waiting for an answer' }));
    else {
      if (x.answer_text) kids.push(h('p', { class: 'ask-a' }, ...wordLines(x.answer_text, room, aLines).map((t) => h('span', { text: t }))));
      const by = titleOf(x.answered_by) ?? 'An agent';
      const model = typeof x.model === 'string' && x.model.trim() ? x.model.trim() : null;
      kids.push(h('p', { class: 'ask-by', text: [by, model, x.answered_time ? agoOf(x.answered_time) : null].filter(Boolean).join(', ') }));
    }
    return h('div', { class: `ask-item${x.refused ? ' refused' : ''}` }, ...kids);
  };
  const items = list.map((x) => itemOf(x));
  const was = panel.dataset.open === '1' && panel.style.display !== 'none';
  panel.style.display = '';
  panel.dataset.open = '1';
  Object.assign(panel.style, { left: `${place.x}px`, top: `${place.y}px`, width: `${wide}px`, maxHeight: 'none' });
  grow(field);
  let shown = Math.min(items.length, ASK.shown);
  const fill = () => {
    const more = list.length - shown;
    history.replaceChildren(...items.slice(0, shown), ...(more > 0 ? [h('p', { class: 'ask-earlier', text: `and ${more} earlier` })] : []));
    history.style.display = history.children.length ? '' : 'none';
  };
  fill();
  const over = () => panel.getBoundingClientRect().height > place.most;
  while (shown > 1 && over()) { shown--; fill(); }
  for (let a = ASK.answer; shown === 1 && over() && a >= 1; a--) { items[0] = itemOf(list[0], 1, a); fill(); }
  panel.dataset.shown = String(shown);
  if (!was && !calm) {
    panel.style.transformOrigin = '0 0';
    panel.animate([{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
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
