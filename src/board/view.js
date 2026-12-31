import { keepTrying } from './live.js';
import { goesOn } from './answered.js';

// What an element does is kept on it (`hears`), so that one left standing does what the newest drawing says.
function hear(ev) { return this.hears?.[ev.type]?.call(this, ev); }

// The small pieces every module draws with: an element made from its tag, its properties and its
// children (text from the daemon is set as text, never parsed as HTML).
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k.startsWith('on')) { (e.hears ??= {})[k.slice(2)] = v; e.addEventListener(k.slice(2), hear); }
    else if (k === 'style') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  if (tag === 'img') keepTrying(e);
  return e;
}

// Puts `kids` in `el`, as replaceChildren does, and leaves standing what stands there already: a page
// draws itself again at any moment, also while he presses, types, scrolls or has the keys on something. An
// element stands for the new one of its kind, its first class and what it carries in data-*, in their
// order, and takes its words, its looks and what it does. `of` names what the box is about where its things
// act on that (the version in hand, the question asked): about another one nothing of it stays, so that no
// press begun on the one ends on the other, and no words typed for it.
export function fill(el, kids, of = undefined) {
  const next = kids.flat().filter((k) => k != null && k !== false).map((k) => (k instanceof Node ? k : document.createTextNode(String(k))));
  const on = document.activeElement;
  const held = on !== el && el.contains(on) && on.matches('button, a') ? on : null;
  if (el.filled !== of) { el.filled = of; el.replaceChildren(...next); keepKeys(el, held); return el; }
  const same = new Set(next);
  const old = new Map();
  for (const o of el.childNodes) if (!same.has(o)) { const k = called(o); if (old.has(k)) old.get(k).push(o); else old.set(k, [o]); }
  const out = next.map((n) => { const o = n.parentNode === el ? null : old.get(called(n))?.shift(); return o ? become(o, n) : n; });
  const stays = new Set(out);
  for (const o of [...el.childNodes]) if (!stays.has(o)) o.remove();
  // In order, the one he holds the still point: what is taken out and put back loses the press.
  const at = Math.max(0, out.findIndex((n) => n.parentNode === el && n.matches?.(':active, :focus-within')));
  if (out.length && out[at].parentNode !== el) el.prepend(out[at]);
  for (let i = at + 1; i < out.length; i++) if (out[i - 1].nextSibling !== out[i]) out[i - 1].after(out[i]);
  for (let i = at - 1; i >= 0; i--) if (out[i + 1].previousSibling !== out[i]) out[i + 1].before(out[i]);
  keepKeys(el, held);
  return el;
}
// The keys were on a button that was made again: they are on the one that is called as it was.
const labelOf = (b) => b.getAttribute('aria-label') ?? b.textContent;
function keepKeys(el, was) {
  if (!was || was.isConnected || !el.isConnected) return;
  const is = called(was);
  [...el.querySelectorAll(was.tagName)].find((b) => called(b) === is && labelOf(b) === labelOf(was))?.focus({ preventScroll: true });
}
// data-still says how far a picture is, not which one it is, and data-works that it works (answered.js); and an attribute without a value says how a box stands (data-more: there is more below).
const called = (n) => (n.nodeType !== 1 ? n.nodeName : [n.nodeName, n.classList[0], ...Object.entries(n.dataset).filter(([k, v]) => k !== 'still' && k !== 'works' && v !== '').flat()].join(' '));
// What was put on an element beside its attributes. A browser counts the choices of a select among them: those are
// its children.
const ownOf = (n) => (n.nodeName === 'SELECT' ? Object.keys(n).filter((k) => !/^\d+$/.test(k)) : Object.keys(n));
// One that stands takes the place of the new one.
export function become(o, n) {
  if (n.nodeType !== 1) { if (o.data !== n.data) o.data = n.data; return o; }
  for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) o.removeAttribute(name);
  // Where it stands and how it looks go in by its style itself: the page takes none from an attribute
  // (content-security-policy, daemon.mjs), and it would stay where it was.
  for (const { name, value } of n.attributes) if (o.getAttribute(name) !== value) { if (name === 'style') o.style.cssText = n.style.cssText; else o.setAttribute(name, value); }
  fill(o, [...n.childNodes], n.filled);
  const own = ownOf(n);
  for (const k of ownOf(o)) if (!own.includes(k)) delete o[k];
  for (const k of own) o[k] = n[k];
  for (const type of Object.keys(n.hears ?? {})) o.addEventListener(type, hear);
  goesOn(o);
  return o;
}

// Words in `el` longer than `lines` of its lines, cut after the last whole word that leaves room for the three dots.
export function toLines(el, lines) {
  const words = [...el.childNodes].findLast((x) => x.nodeType === 3 && x.data.trim());
  const most = lines * parseFloat(getComputedStyle(el).lineHeight) + 1;
  if (!words || el.scrollHeight <= most) return;
  const all = words.data.split(/(?<=\s)/);
  let [lo, hi] = [0, all.length - 1];
  const at = (k) => { words.data = `${all.slice(0, k).join('').replace(/[\s,;:.]+$/, '')}\u2026`; return el.scrollHeight <= most; };
  while (lo < hi) { const k = Math.ceil((lo + hi) / 2); if (at(k)) lo = k; else hi = k - 1; }
  at(lo);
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
// Who said what happens in a clip, by name alone.
export const sawBy = ({ by, model }) => ({ person: 'You', local: 'This Mac', cloud: modelName(model) ?? 'Cloud Model' }[by] ?? 'Agent');

// A line for Terminal as it is shown to be copied, each word whole: a browser would end a line between the
// two dashes of an option.
export const wordsWhole = (line) => line.split(' ').flatMap((w, i) => [i ? ' ' : '', h('span', { class: 'whole', text: w })]);
