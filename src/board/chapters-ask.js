import { h } from './view.js';

const ASK = { wide: 440, most: 4000, clear: 24, line: 18, answer: 3 };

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

export function renderAsk(top, st, on, target, { left, bottom, right }) {
  let line = top.querySelector(':scope > .chapter-ask');
  if (!line) {
    const rest = h('button', { type: 'button', class: 'chapter-ask-rest', onclick: () => on.askOpen() });
    const field = h('input', { type: 'text', class: 'chapter-ask-field', maxlength: String(ASK.most), autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Ask the agents' });
    field.addEventListener('input', () => { st.ask.text = field.value; });
    field.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); on.askSend(); } else if (ev.key === 'Escape') { ev.preventDefault(); on.askCancel(); }
    });
    field.addEventListener('blur', () => { if (st.ask.on) on.askCancel(); });
    line = h('div', { class: 'chapter-ask' }, rest, field);
    top.append(line);
  }
  const [rest, field] = line.children;
  if (!target) { line.style.display = 'none'; return line; }
  line.style.display = '';
  const room = Math.max(0, Math.min(ASK.wide, right - ASK.clear - left));
  Object.assign(line.style, { left: `${left}px`, bottom: `${bottom}px`, width: `${room}px` });
  rest.textContent = wordLines(target.label, room, 1).join(' ');
  rest.style.display = st.ask.on ? 'none' : '';
  field.style.display = st.ask.on ? '' : 'none';
  field.placeholder = target.label;
  if (!st.ask.on && field.value) field.value = '';
  return line;
}
