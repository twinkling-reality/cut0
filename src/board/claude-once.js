// Claude, connected once (claude-code/every-folder.mjs), and what cut0 did by itself after that
// (setup/offers.mjs). Two places:
//
//   the page with no film   the one press, "Connect Claude"; after it, what to say to a chat
//   the film's page         a small sheet under the top line: what cut0 took in from a chat's folder, with
//                           Undo, and the one button for footage that lies outside it. Closed, it stays away
//
// With films but Claude not connected, the one press stands among his chats (one-place.js, oncePress).
//
// Reads: /api/board/claude and /api/board/setup?project=. Acts: connect_claude, setup_undo, turn_on.
import { h } from './view.js';
import { frameOf, only } from './frame.js';
import { sheet } from './live.js';
import { ONCE, TOOK } from './claude-words.js';

const READING_MS = 3000;
const CLOSED = 'cut0.once';
let O = null;
const closed = () => { try { return JSON.parse(localStorage.getItem(CLOSED)) ?? []; } catch { return []; } };
const close = (id) => { try { localStorage.setItem(CLOSED, JSON.stringify([...closed().filter((x) => x !== id), id].slice(-50))); } catch { /* it comes back with the next opening */ } };

// project(): the film the page is on, null with none. draw(): draws the page again. film(project): opens
// another film, or the one that is left. footage(): the way to add footage by hand. changed(): what
// oncePress says may be another.
export function startOnce(deps) {
  O = { ...deps, claude: null, taken: null, of: null, busy: null, wrong: null, skip: false, timer: 0, el: null };
  addEventListener('resize', bar);
}
export async function readOnce() {
  if (!O) return;
  clearTimeout(O.timer);
  const project = O.project();
  const [claude, setup] = await Promise.all([O.api.read('/api/board/claude').catch(() => null), project ? O.api.read(`/api/board/setup?${new URLSearchParams({ project })}`).catch(() => null) : null]);
  if (project !== O.project()) return;
  if (claude) { O.claude = claude; O.changed(); }
  if (!project || setup) Object.assign(O, { taken: setup?.taken ?? null, of: project });
  if (O.taken?.reading || O.taken?.asks) O.timer = setTimeout(readOnce, READING_MS);
  if (!project) O.draw(); else bar();
}

const can = () => !!O?.claude?.there && O.claude.can === true;
// Whether Claude is connected for every chat, and the one press where it is not: { busy, wrong, run }, or null.
// Who connected a folder before there was one press for all is not asked for it: it stands in Settings.
export const onceOn = () => can() && O.claude.on === true;
export const oncePress = () => (can() && !O.claude.on && !O.claude.folders ? { busy: O.busy === 'yes', wrong: O.wrong, run: connect } : null);

// The page with no film. False where it is not the place for this: Claude is not on this Mac, cut0 is a
// trial, or they would rather add footage themselves.
export function onceFirst(root) {
  if (!can() || O.skip || (!O.claude.on && O.claude.folders)) return false;
  const more = { label: ONCE.other, onClick: () => { O.skip = true; O.draw(); O.footage(); } };
  if (O.claude.on) only(root, { title: ONCE.done, line: ONCE.say, more });
  else only(root, { title: ONCE.title, line: O.wrong ?? ONCE.line, action: { label: O.busy ? ONCE.busy : ONCE.yes, onClick: connect }, more });
  return true;
}
// Closed: with no film on the page the sheet is none of its business.
export function onceGone() { O?.el?.remove(); if (O) O.el = null; }

const act = async (name, body, ok) => {
  if (O.busy) return;
  O.busy = name;
  O.wrong = null;
  show();
  try { await ok(await O.api.act([body])); } catch (e) { O.wrong = e?.line ?? ONCE.failed; }
  O.busy = null;
  show();
};
const show = () => { O.changed(); if (O.project()) bar(); else O.draw(); };
const connect = () => act('yes', { op: 'connect_claude', on: true }, (r) => { O.claude = r.claude ?? O.claude; O.wrong = r.claude?.wrong ?? null; });
const undo = () => act('undo', { op: 'setup_undo', offer: O.taken.id }, async () => { O.taken = null; await O.film(null); });
const readIn = () => act('more', { op: 'turn_on', offer: O.taken.asks.id, seen: O.taken.asks.seen, take: O.taken.asks.take }, () => readOnce());

function bar() {
  if (!O) return;
  const project = O.project();
  const x = project && O.of === project && O.taken && !closed().includes(O.taken.id) ? O.taken : null;
  if (!x) return onceGone();
  const button = (id, text, run, quiet = false) => h('button', { type: 'button', 'data-once': id, class: quiet ? 'quiet' : null, text, onclick: run });
  const p = (cls, text) => (text ? h('p', { class: cls, text }) : null);
  const kids = [
    p('once-head', TOOK.head(x)), p(null, TOOK.line(x)), p(null, x.reading ? TOOK.reading(x.reading) : null), p('once-more', x.asks ? TOOK.outside(x.asks) : null), p('once-fault', O.wrong ?? x.wrong),
    h('div', { class: 'once-acts' }, x.asks ? button('more', O.busy === 'more' ? TOOK.busy : TOOK.readIn(x.asks), readIn) : null, x.undo ? button('undo', O.busy === 'undo' ? TOOK.undoing : TOOK.undo, undo) : null, button('close', TOOK.keep, () => { close(x.id); O.wrong = null; bar(); }, true)),
  ];
  const fr = frameOf();
  if (!O.el) {
    O.el = h('section', { class: 'once', role: 'status', 'aria-label': 'Claude' });
    const el = O.el;
    sheet('claude-once').then(() => { if (O.el === el) document.body.append(el); });
  }
  O.el.classList.toggle('busy', !!O.busy);
  const key = document.activeElement?.dataset?.once;
  O.el.replaceChildren(...kids.filter(Boolean));
  if (key) O.el.querySelector(`[data-once="${key}"]`)?.focus();
  Object.assign(O.el.style, { right: `${fr.W - fr.right}px`, top: `${fr.lineTop + fr.keys + 12}px` });
}
