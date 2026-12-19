import { keepTrying } from './live.js';

// children (text from the daemon is set as text, never parsed as HTML).
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  if (tag === 'img') keepTrying(e);
  return e;
}

// A model as a film person says it: "claude-opus-4-5-20251101" as Opus 4.5; any other as given.
export const modelName = (m) => {
  if (typeof m !== 'string' || !m.trim()) return null;
  const x = /claude-(?:(\d+)-(\d+)-)?(opus|sonnet|haiku|fable)(?:-(\d+)(?:-(\d{1,2}))?)?/i.exec(m);
  if (!x) return m.trim();
  const name = x[3][0].toUpperCase() + x[3].slice(1).toLowerCase();
  const ver = x[4] ? `${x[4]}${x[5] ? `.${x[5]}` : ''}` : x[1] ? `${x[1]}.${x[2]}` : '';
  return ver ? `${name} ${ver}` : name;
};
