// What the page knows of cut0 itself: whether it answers, whether it still knows him, whether its
// page is the one open here, whether it can save, and whether this Mac slept. It is said once, in the
// top line beside the film's name (frame.js gives the place: sayOn), with what to do, and goes by
// itself when it is no longer so. Only what is known is said: each state below is one cut0 gave or
// one measured here.
//
//   stopped   cut0 was asked whether it is there and nothing took the call
//   silent    it took the call and did not answer in ANSWER_MS
//   starting  it answers that it still reads its log (starting-page.mjs), and nothing else yet
//   closed    it answers and does not know him any more (keys of its own, or signed out elsewhere)
//   other     it answers with another page than the one open here (the mark in the stream's hello). One nobody sees, in which
//             nothing plays and nothing was typed, opens the new page by itself
//   full      the disk it keeps its records on is full, so it saves nothing (the stream's `log`)
//   broken    its log does not hold together, so it saves nothing (the stream's `log`). It comes before
//             all the others: started again as it is, cut0 would not save either
//   asleep    the clock moved on and the time the page ran did not: this Mac slept
//
// A request that nothing answers is why cut0 is asked (lost), never by itself a reason to say so.
// While it does not answer it is asked again each AGAIN_MS, and what the page wanted to read waits
// for it (api.js); once it answers again every `back` is run, so the page is brought up to date.
import { canChoose, signIn } from './mac-bridge.js';

const AGAIN_MS = 2000;
export const ANSWER_MS = 10000;
// The stream says something at least each 15 s (stream.mjs heartbeatMs): three of them missed.
const SILENT_MS = 45000;
const WATCH_MS = 2000;
// A clock put right by hand or by the network moves by less.
const SLEPT_MS = 30000;
// A catching up stands long enough to be read.
const READ_MS = 2000;

const fault = (text) => ({ text, fault: true });
const K = { open: false, down: null, closed: false, other: false, log: null, asleep: false, page: null, way: null, notice: null, waits: null, says: null };
// What a page that cut0 does not know any more says in its top line and of a refused ask.
export const SIGNED_OUT = 'You are signed out.';
// What the buttons here do, given by the page (app.js): signing in from the top line, and, in Settings, why cut0
// cannot save and what fills this Mac.
let signs = () => {};
export const signsIn = (f) => { signs = f; };
let why = () => {};
export const whyNot = (f) => { why = f; };
// How signing in stands, in place of SIGNED_OUT; null once it is over.
export function wayIn(parts) { K.way = parts; tell(); }
// A transient page-level notice (e.g. a view that failed to load, with a Retry button); null clears it.
export function notice(parts) { K.notice = parts; tell(); }
// What a press waits for, once that takes long (answered.js); null when it does not wait any more.
export function waitsFor(text) { K.waits = text; tell(); }
// Why cut0 cannot save: { full } or { doctor }, the line for Terminal; null while it can.
export const notSaving = () => K.log && (K.log.full ? K.log : { doctor: K.says?.doctor_line ?? null });
// Short enough to stand at the narrowest window (about 310 pixels).
function words() {
  if (K.log) return [fault('cut0 cannot save.'), K.log.full ? 'The disk is full.' : { text: 'Why', run: () => why() }];
  if (K.down === 'stopped') return [fault('cut0 stopped.'), 'This page goes on when it runs again.'];
  if (K.down === 'starting') return ['cut0 is still starting.', 'Trying again.'];
  if (K.down) return [fault('cut0 is not answering.'), 'Trying again.'];
  if (K.closed) return (K.way ?? [SIGNED_OUT, { text: 'Sign In', run: () => signs(K.says) }]).filter(Boolean);
  if (K.other) return ['cut0 was updated.', 'Reload this page.'];
  if (K.asleep) return ['This Mac was asleep.', 'Catching up.'];
  return K.notice ?? (K.waits ? [K.waits] : K.little ? [fault('This Mac is almost full.'), { text: 'Storage', run: () => why('storage') }] : undefined);
}
let said = null;
let line = () => {};
export const sayOn = (f) => { line = f; };
function tell() {
  const next = words();
  if (JSON.stringify(next) === JSON.stringify(said)) return;
  said = next;
  line(next);
}

const backs = new Set();
const aways = new Set();
const streams = new Set();
let waits = [];
let going = null;
let timer = 0;
let leaving = 0;
const settled = () => { const list = waits; waits = list.filter((w) => !w.when()); for (const w of list) if (w.when()) w.go(); };
const until = (when) => (when() ? Promise.resolve() : new Promise((go) => waits.push({ when, go })));
const again = () => { clearTimeout(timer); timer = setTimeout(look, AGAIN_MS); };

// cut0 is asked whether it is there, and whether it knows him: whether it does not answer.
export function look() { going ??= asked().finally(() => { going = null; }); return going; }
async function asked() {
  clearTimeout(timer);
  let s = null;
  let down = null;
  try {
    const r = await fetch('/api/session/status', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(ANSWER_MS) });
    s = await r.json().catch(() => null);
    if (r.status === 503 && s?.error === 'starting') down = 'starting';
  } catch (e) { down = e?.name === 'TimeoutError' ? 'silent' : 'stopped'; }
  // The page is going: its own requests were cut short, and that says nothing of cut0.
  if (leaving) return false;
  const was = K.down !== null || K.closed;
  // What the page says of this moment (who works, what runs) is not known while cut0 is away.
  if (down && !K.down) for (const f of aways) f();
  K.down = down;
  document.documentElement.toggleAttribute('data-away', !!down);
  if (!down) {
    let signedOut = K.open && s?.signed_in === false;
    if (signedOut && canChoose() && (await signIn())) {
      signedOut = false;
      if (s) s.signed_in = true;
    }
    K.closed = signedOut;
    K.says = s;
    if (!K.closed) K.way = null;
  }
  if (down || K.closed) again();
  tell();
  settled();
  if (!down && !K.closed && (was || K.asleep)) catchUp();
  return down !== null;
}
async function catchUp() {
  const read = K.asleep ? new Promise((go) => setTimeout(go, READ_MS)) : null;
  await Promise.allSettled([read, ...[...backs].map((f) => f())]);
  // It went again meanwhile: what comes after that catches up.
  if (K.down || K.closed) return;
  K.asleep = false;
  tell();
}

// Whether this Mac slept: the clock on the wall against the page's own, which stands still with the
// Mac; and whether the stream says anything, where one is open.
const now = () => ({ wall: Date.now(), page: performance.now() });
let last = null;
let heardAt = 0;
// How long the stream may say nothing: shorter until it is open.
let quiet = SILENT_MS;
function watch() {
  const t = now();
  const slept = last && (t.wall - last.wall) - (t.page - last.page) > SLEPT_MS;
  last = t;
  if (slept) {
    K.asleep = true;
    look();
  } else if (streams.size && !K.down && t.page - heardAt > quiet) {
    heardAt = t.page;
    // It answers, so the stream alone is dead: it is opened again.
    look().then((down) => { if (!down) for (const f of streams) f(); });
  }
}

// ---------- what api.js tells ----------

// The page is in use: something cut0 keeps for him was read. Before that nothing is said here: a page
// that never opened says so itself (app.js).
export function opened() {
  if (K.open) return;
  K.open = true;
  last = now();
  setInterval(watch, WATCH_MS);
  document.addEventListener('visibilitychange', () => { if (document.hidden) renew(); else watch(); });
  // A download leaves as a page does and stays: the page is taken to be here again soon after.
  const leave = () => { clearTimeout(leaving); leaving = setTimeout(() => { leaving = 0; }, 3000); };
  addEventListener('beforeunload', leave);
  addEventListener('pagehide', leave);
}
// A request was not answered: whether cut0 does not answer now.
export function lost() {
  if (leaving || !K.open) return Promise.resolve(false);
  return K.down ? Promise.resolve(true) : look();
}
// It answered that it does not know him: whether that is so. It is asked before anything is said, as
// what there is to sign in with comes with it.
export async function refused() {
  if (!K.open) return false;
  if (!K.closed) await look();
  return K.closed;
}
const typed = () => [...document.querySelectorAll('input:not([type=checkbox], [type=radio], [type=hidden], [type=range]), textarea')].some((e) => e.value) || [...document.querySelectorAll('[contenteditable=true], [contenteditable=""]')].some((e) => e.textContent.trim());
const playing = () => [...document.querySelectorAll('video, audio')].some((e) => !e.paused);
function renew() { if (K.other && !K.down && !K.closed && !K.log && document.hidden && !typed() && !playing()) location.reload(); }
// The stream: asked for (`dead` ends it, and it is asked for again), what it said, and the two
// messages about cut0 itself.
export const streaming = (dead) => { streams.add(dead); heardAt = performance.now(); quiet = ANSWER_MS; return () => streams.delete(dead); };
export const heard = () => { heardAt = performance.now(); quiet = SILENT_MS; };
const MENDED_MS = 500;
let mended = 0;
export function told(msg) {
  if (msg?.event === 'hello') {
    if (typeof msg.data?.page === 'string') { K.page ??= msg.data.page; K.other = msg.data.page !== K.page; renew(); }
    // A cut0 that cannot save says so right after each hello; one that does not can.
    clearTimeout(mended);
    if (K.log || K.little) mended = setTimeout(() => { K.log = null; K.little = false; tell(); }, MENDED_MS);
  } else if (msg?.event === 'log') {
    clearTimeout(mended);
    const d = msg.data;
    K.log = d?.whole === false && d.saves !== true ? { full: false } : d?.full === true ? { full: true } : null;
    K.little = d?.little === true;
    // What puts it right is in the answer to this.
    if (K.log && !K.log.full) look();
  }
  tell();
}

// ---------- what the page asks ----------

export const opens = () => K.open;
// Once cut0 answers and knows him.
export const whole = () => until(() => !K.down && !K.closed);
// Run each time cut0 answers again, or this Mac woke: bring what it shows up to date.
export const back = (f) => { backs.add(f); return () => backs.delete(f); };
// Run when cut0 does not answer any more.
export const away = (f) => { aways.add(f); return () => aways.delete(f); };
// Whether he may open the page again for what is said here: what he is typing is then kept (app.js).
export const reloads = () => !!K.down || K.closed || K.other;
// A picture that did not load because cut0 was not there loads once it is.
export function keepTrying(img) {
  img.addEventListener('error', async () => {
    const { src } = img;
    if (!src || !(await lost())) return;
    await whole();
    if (img.src === src) img.src = src;
  });
}
// A view's own sheet, `/<name>.css`, once: here before the view draws. One that did not come because
// cut0 was not there comes once it is, and the view opens then; one that cannot be had at all is asked
// for again with the next opening.
const sheets = new Map();
export function sheet(name) {
  if (!sheets.has(name)) sheets.set(name, come(name));
  return sheets.get(name);
}
async function come(name) {
  for (;;) {
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `/${name}.css` });
    link.setAttribute(`data-${name}`, '');
    const came = await new Promise((r) => { link.onload = () => r(true); link.onerror = () => r(false); document.head.append(link); });
    if (came) return;
    link.remove();
    if (!(await lost())) { sheets.delete(name); return; }
    await whole();
  }
}
