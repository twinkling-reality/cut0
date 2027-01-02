// What a press is answered with before cut0 has answered it, the same on every page. Whatever is sent to cut0
// goes through here (api.js), so a control needs nothing of its own to be answered at once:
//
//   - What was pressed says on itself that it works: in its own place and size, three small frames lit one after the
//     other in the place of its words (board.css .works). Pressed again meanwhile it does nothing, so nothing goes twice.
//     It works until what is read again because of it is there too, so the page never shows the old state as if it were free.
//     So does what only has something read, as long as nothing on the page has changed since the press.
//   - A switch or a choice shows the new state itself, and what a page shows as done at once says so (`shown`): there no
//     sign stands, and a second press counts. The last choice wins (lastWins).
//   - After LONG_MS the top line says what is waited for. Nothing here says how far it is, as nobody knows that.
//   - Who listens to the page hears that it works, that it is done, and why it was not (one polite line). The keys stay
//     on what was pressed, or on what the page drew in its place.
//
// The page draws itself anew at any moment. A control that stands goes on working (view.js become), and one that was
// made again is found by what it is called.
import { lost, waitsFor } from './live.js';

// Later than that a sign would be late, sooner it would flash at every press cut0 answers at once.
const SIGN_MS = 60;
const SAY_MS = 600;
const LONG_MS = 10000;
const UNREACHED = 'cut0 could not be reached.';
// What shows its own new state.
const CHOICE = '[role=switch], [role=radio], [role=tab], [role=option], [role=checkbox], [aria-pressed], select, input, textarea';
// What is typed in: `Return` in it sends that, and the sign stands at its end.
const FIELD = 'textarea, input:not([type=checkbox], [type=radio], [type=range])';
const PRESSED = 'button, a[href], summary, select, input, textarea, [role=button], [role=switch]';
// Wider than that its words stay, pale, with the sign at its end; higher too, with the sign in the middle.
const WIDE = 200;
const HIGH = 60;

const all = new Set();
const on = new WeakMap();
// The press this task is about, and the work an answer that came in this task belongs to.
let press = null;
let after = null;

const elementOf = (ev) => {
  if (ev.type !== 'keydown') { for (let e = ev.target; e instanceof Element; e = e.parentElement) if (e.hears?.[ev.type] || e.matches(PRESSED)) return e; return null; }
  const at = document.activeElement;
  if (at?.matches('input, textarea, select, [contenteditable]')) return at;
  const cap = { ' ': 'Space', Enter: 'Return', Escape: 'Esc', ArrowLeft: '\u2190', ArrowRight: '\u2192', ArrowUp: '\u2191', ArrowDown: '\u2193' }[ev.key] ?? ev.key.toUpperCase();
  return [...document.querySelectorAll('.frame-command, [data-answer]')].findLast((c) => [...c.querySelectorAll('.frame-key')].some((k) => k.textContent === cap) && c.checkVisibility()) ?? null;
};
if (typeof addEventListener === 'function') for (const type of ['click', 'change', 'keydown', 'pointerup', 'drop', 'submit']) addEventListener(type, (ev) => {
  const el = elementOf(ev);
  const w = el && on.get(el);
  const typed = type === 'keydown' && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && !!el?.matches(FIELD);
  // Only what is sent is kept from going twice: what is read never holds up the next press.
  if (w?.sign && !w.asks && (type === 'click' || typed || (type === 'keydown' && !el.matches(FIELD)))) { ev.preventDefault(); ev.stopImmediatePropagation(); return; }
  // Whoever leaves a control, or presses another, has taken the keys from it: they are not put back.
  if (type === 'click' || type === 'pointerup' || ['Escape', 'Tab'].includes(ev.key)) for (const x of all) x.keys = false;
  // So has who presses it with the pointer: Space is the page's again after that.
  const mine = press = { el, keys: !!el && el === document.activeElement && !(type === 'click' && ev.detail > 0), changed: () => false, w: null, typed };
  if (el) watch(mine);
  setTimeout(() => { if (press === mine) press = null; }, 0);
}, true);

// Whether the page changed by a press: seen until it was drawn once more, each thing as it was before the press beside what
// it is after it. A page that draws itself again as it was has answered nothing, nor has one where nobody sees it.
const same = (gone, come) => { const now = [...come]; return gone.size === now.length && [...gone].every((n, i) => n.isEqualNode(now[i])); };
function differs(seen) {
  const was = new Map();
  const boxes = new Map();
  for (const r of seen) {
    if (r.type === 'childList') {
      const b = boxes.get(r.target) ?? boxes.set(r.target, { gone: new Set(), come: new Set() }).get(r.target);
      for (const n of r.removedNodes) if (!b.come.delete(n)) b.gone.add(n);
      for (const n of r.addedNodes) if (!b.gone.delete(n)) b.come.add(n);
    } else if (!/^(data-|aria-busy$)/.test(r.attributeName ?? '')) {
      const of = was.get(r.target) ?? was.set(r.target, new Map()).get(r.target);
      if (!of.has(r.attributeName)) of.set(r.attributeName, r.oldValue);
    }
  }
  const seenNow = (n) => (n instanceof Element ? n : n.parentElement)?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  for (const [n, of] of was) if (n.isConnected && seenNow(n)) for (const [name, old] of of) if (old !== (name ? n.getAttribute(name) : n.data)) return true;
  for (const [el, { gone, come }] of boxes) if (el.isConnected && seenNow(el) && !same(gone, come)) return true;
  return false;
}
function watch(mine) {
  const seen = [];
  const eyes = new MutationObserver((list) => { seen.push(...list); });
  eyes.observe(document.body, { childList: true, subtree: true, characterData: true, characterDataOldValue: true, attributes: true, attributeOldValue: true });
  requestAnimationFrame(() => requestAnimationFrame(() => eyes.disconnect()));
  mine.changed = () => differs(seen);
}

// ---------- what works ----------

const called = (e) => (e.getAttribute('aria-label') ?? e.querySelector('.frame-label')?.textContent ?? (e.matches('input, textarea') ? e.placeholder : e.textContent)).trim().replace(/\s+/g, ' ');
const kindOf = (e) => `${e.tagName}.${e.classList[0] ?? ''} ${Object.entries(e.dataset).filter(([k, v]) => k !== 'works' && v !== '').flat().join(' ')}`;
const alike = (w) => [...document.getElementsByTagName(w.el.tagName)].filter((e) => kindOf(e) === w.kind);

function mark(w) {
  const { el } = w;
  on.set(el, w);
  el.setAttribute('aria-busy', 'true');
  if (!w.sign) return;
  const { width, height } = el.getBoundingClientRect();
  if (width) w.way = el.matches(FIELD) ? 'end' : height > HIGH ? 'over' : width > WIDE ? 'end' : 'in';
  if (w.way && w.seen) el.dataset.works = w.way;
}
function unmark(w) {
  if (on.get(w.el) !== w) return;
  on.delete(w.el);
  w.el.removeAttribute('aria-busy');
  delete w.el.dataset.works;
}
// A drawing of the page took the place of what stood there (view.js become): it goes on working, and it is never
// disabled meanwhile, which would take the keys from it.
export const worksOn = (el) => on.has(el);
export function goesOn(el) { const w = on.get(el); if (w) { mark(w); el.disabled &&= false; } }
// Its element was made again: found by its kind and its words, else by its place among those of its kind.
function again(w) {
  const list = alike(w);
  const el = list.find((e) => called(e) === w.name) ?? (list.length === w.of ? list[w.i] : null);
  if (!el || (on.has(el) && on.get(el) !== w)) return;
  w.el = el;
  mark(w);
  if (el.disabled) el.disabled = false;
  if (w.keys && [null, document.body].includes(document.activeElement)) el.focus({ preventScroll: true });
}
let frame = 0;
function follow() {
  frame = 0;
  for (const w of all) {
    if (!w.el) continue;
    if (!w.el.isConnected) again(w);
    if (!w.sign || !w.seen) continue;
    const there = w.el.isConnected && w.el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    w.seen.hidden = !there;
    if (!there) continue;
    if (!w.way) mark(w);
    // Beside a key cap, which stays, in the place of the word.
    const r = ((w.way === 'in' && w.el.querySelector(':scope > .frame-key ~ .frame-label')) || w.el).getBoundingClientRect();
    const x = w.way === 'end' ? r.right - 32 : r.left + r.width / 2 - 9;
    w.seen.style.color = getComputedStyle(w.el).color;
    w.seen.style.translate = `${Math.round(x)}px ${Math.round(r.top + r.height / 2 - 2)}px`;
  }
  if ([...all].some((w) => w.el)) frame = requestAnimationFrame(follow);
}

// asks: something is read only, and it works on the control when nothing else has answered the press.
function begin({ shown = false, waits = null, asks = false, sign = false } = {}) {
  const { el = null, keys = false } = press ?? {};
  const mine = press;
  const w = { el, keys, waits, asks, n: 0, name: el ? called(el) : '', sign: !!el && (sign || (!shown && (mine.typed || !el.matches(CHOICE)))), way: null, seen: null, long: false, wrong: null };
  if (el) {
    w.kind = kindOf(el);
    const list = alike(w);
    Object.assign(w, { i: list.indexOf(el), of: list.length });
    if (!asks) mark(w);
  }
  all.add(w);
  if (w.sign) w.soon = setTimeout(() => {
    if (asks && mine.changed()) { w.sign = false; return; }
    w.seen = document.createElement('i');
    w.seen.className = 'works';
    w.seen.setAttribute('aria-hidden', 'true');
    w.seen.append(...[0, 1, 2].map(() => document.createElement('i')));
    document.body.append(w.seen);
    if (w.el.isConnected) mark(w); else again(w);
    follow();
  }, SIGN_MS);
  w.says = setTimeout(() => { w.said = !asks || w.sign; if (w.said && !shown && w.name) say(`${w.name}: working`); }, SAY_MS);
  w.late = setTimeout(() => { w.long = !asks || w.sign; tell(); }, LONG_MS);
  if (el && !frame) frame = requestAnimationFrame(follow);
  return w;
}
function end(w) {
  if (!all.delete(w)) return;
  for (const t of [w.soon, w.says, w.late]) clearTimeout(t);
  w.seen?.remove();
  if (w.el && !w.el.isConnected) again(w);
  if (w.el) unmark(w);
  if (w.long) tell();
  if (w.wrong) heard(w.wrong); else if (w.said && w.sign && w.name) say(`${w.name}: done`);
  // The keys were on it and it is gone with what it did: they go on from what stands nearest to where it was.
  if (w.keys && !w.el.isConnected) requestAnimationFrame(() => { if ([null, document.body].includes(document.activeElement)) w.near?.isConnected && w.near.querySelector(PRESSED)?.focus({ preventScroll: true }); });
}

// `ask` is on its way to cut0 (a promise), because of what was pressed just now, or of an answer that came just now.
// shown: what it does stands on the page already. waits: what it waits for besides cut0, said once it takes long.
// sign: a choice that takes long to be made says that it works too.
export function sends(ask, { shown = false, waits = null, sign = false } = {}) {
  let w = after ?? (press?.el && on.get(press.el)) ?? null;
  if (press?.w) { end(Object.assign(press.w, { wrong: null, said: false })); press.w = null; }
  if (!w || !all.has(w)) w = begin({ shown, waits, sign });
  if (w.el) w.near = w.el.parentElement?.closest('section, article, dialog, [role=dialog], li, .page') ?? w.near;
  w.waits = waits ?? w.waits;
  w.asks = false;
  until(w, ask);
  return ask;
}
// What is read again because of an answer: what was pressed works until that is there.
// Read because of a press: that works, where nothing else on the page has answered it. made: it is made when it is asked for, so
// only the press that asks for it waits for it.
export function reads(ask, { made = false } = {}) {
  if (after && all.has(after)) { if (made) return ask; if (after.sign) until(after, ask, true); }
  else if (press?.el && (press.typed || !press.el.matches(CHOICE))) { if (!all.has(press.w)) press.w = begin({ asks: true }); until(press.w, ask, true); }
  return ask;
}
// read: that it could not be read is said by the page in its place, or by the top line, and what was sent went through all the same.
function until(w, ask, read = false) {
  w.n++;
  const over = (wrong) => {
    if (wrong) w.wrong = wrong;
    const mine = after = w;
    setTimeout(() => { if (after === mine) after = null; if (!--w.n) end(w); }, 0);
  };
  ask.then(() => over(null), (e) => over(read ? null : e?.line ?? UNREACHED));
}
// Nothing of a film that was left works any more.
export function letGo() { for (const w of [...all]) end(Object.assign(w, { wrong: null, said: false })); after = null; }

// ---------- what is said ----------

let line = null;
function say(text) {
  if (!line) { line = document.createElement('p'); line.className = 'works-said'; line.setAttribute('role', 'status'); line.setAttribute('aria-live', 'polite'); }
  if (!line.isConnected) document.body.append(line);
  // The same words again are heard again.
  line.textContent = '';
  setTimeout(() => { line.textContent = text; }, 30);
}
// Why it was not done, where the page does not say so aloud by itself.
const heard = (why) => setTimeout(async () => {
  // That cut0 is not there at all is said in the top line.
  if (why === UNREACHED && await lost()) return;
  const bare = why.replace(/^Refused: /, '');
  if (![...document.querySelectorAll('[role=alert], [role=status], [aria-live]:not([aria-live=off])')].some((e) => e !== line && e.textContent.includes(bare))) say(bare);
}, 60);
function tell() {
  const w = [...all].find((x) => x.long);
  waitsFor(w ? (typeof w.waits === 'function' ? w.waits() : w.waits) ?? (w.name ? `Waiting for cut0 to answer \u201c${w.name.length > 28 ? `${w.name.slice(0, 27).trim()}\u2026` : w.name}\u201d.` : 'Waiting for cut0 to answer.') : null);
}

// ---------- the last choice wins ----------

// What he sets, by a name for it (`id`): the page shows `at(id, what is saved)`, which is his choice from the press until
// cut0 has it and the page has read it again. One goes after another, never two at once for one thing: what he chose
// meanwhile goes next, and what lies between is not sent.
export function lastWins(draw = () => {}) {
  const going = new Map();
  return {
    at: (id, saved) => (going.has(id) ? going.get(id).value : saved),
    going: (id) => going.has(id),
    // send(): sends it. then(): what is read again once cut0 has it. Gives { ok, value, answer } or { ok: false, line, error }.
    set(id, value, send, then = null) {
      const had = going.get(id);
      if (had) { Object.assign(had, { value, send, then }); draw(); return had.over; }
      const me = { value, send, then };
      going.set(id, me);
      me.over = (async () => {
        let out = null;
        for (let sent = null; sent !== me.send;) {
          sent = me.send;
          try { out = { ok: true, answer: await sent(), value: me.value }; } catch (error) { out = { ok: false, error, line: error?.line ?? 'cut0 could not be reached. Nothing was changed.' }; }
          if (sent === me.send && out.ok) await me.then?.()?.catch?.(() => {});
        }
        going.delete(id);
        draw();
        return out;
      })();
      draw();
      return me.over;
    },
  };
}
