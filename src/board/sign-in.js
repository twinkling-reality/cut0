// The way in for a browser nobody is signed in in. The first is his passkey, where one is enrolled; then
// this Mac: cut0 opens a window of macOS that names the browser and shows a number, the page shows the
// same one, and Allow signs this browser in (sign-in-ask.mjs); then the one-time link from Terminal.
// "Another way" goes on to the next. Where the Mac app is, which signs itself in, that is offered before all of these. What he did decides what is said, never what went wrong elsewhere:
// whether cut0 is there at all is asked first, by whoever draws this (app.js, live.js).
import { PAGES } from './page-words.js';

// What a cut0 from before it said the whole line is asked with, in its folder.
const LINE = 'node bin/cut0.mjs board-link';

// show(page): draws one of PAGES: { name, title, line, strong, copy, action, more }. came(): he is signed in.
// lost(): a call got no answer; whether cut0 is away, which is then said in place of this. passkey(), ask() and wait(ticket) are the page's calls (api.js). app(): opens this same address in the Mac app, or null where there is none.
export function createSignIn({ passkey, ask, wait, show, came, lost, app = null, now = Date.now }) {
  const can = { passkey: false, ask: false, line: LINE };
  let at = null;
  let number = null;
  let free = 0;
  let busy = false;
  let here = false; // he signs in in this browser, though the app is there
  const mac = () => (can.ask ? 'signIn' : 'link');
  const way = () => (can.passkey ? 'passkey' : mac());
  const first = () => (app && !here ? 'openApp' : way());
  const to = (name) => { at = name; draw(); };
  const onward = () => to(['passkey', 'passkeyFailed'].includes(at ?? way()) || (at === 'usedLink' && can.passkey) ? mac() : 'link');
  // From the link, the last way: to the app where it is, else to the first way where there is another.
  const out = () => (app ? { label: PAGES.openApp.button, onClick: () => app() } : way() === 'link' ? null : { label: PAGES.link.back, onClick: () => to(null) });
  const signHere = () => { here = true; at = null; return (pressed[way()] ?? askMac)(); };
  async function once(f) {
    if (busy) return;
    busy = true;
    try { await f(); } finally { busy = false; }
  }
  const usePasskey = () => once(async () => {
    try { await passkey(); } catch (e) {
      if (e?.status === undefined && (await lost())) return;
      return to('passkeyFailed');
    }
    at = null;
    markSince();
    await came();
  });
  const askMac = () => once(async () => {
    number = null;
    try {
      const it = await ask();
      number = it.number;
      to('asking');
      for (;;) {
        const { state } = await wait(it.ask);
        if (state === 'open') continue;
        // He went another way meanwhile: only a yes still counts.
        if (state !== 'yes' && at !== 'asking') return;
        if (state !== 'yes') return to({ no: 'refused', late: 'late' }[state] ?? 'noWindow');
        at = null;
        markSince();
        return await came();
      }
    } catch (e) {
      if (e?.status === undefined && (await lost())) { at = null; return; }
      if (number !== null && at !== 'asking') return;
      free = now() + (e.answer?.again_s ?? 0) * 1000;
      return to({ 'too many asks': 'tooMany', 'another browser asks': 'elsewhere', 'no window': 'noWindow' }[e.error] ?? (at === 'asking' ? 'late' : 'link'));
    }
  });
  const pressed = { openApp: () => app(), passkey: usePasskey, passkeyFailed: usePasskey, usedLink: () => (can.passkey ? usePasskey() : can.ask ? askMac() : to('link')), tooMany: onward, noWindow: onward, link: () => draw() };
  function draw() {
    if (at === 'tooMany' && free <= now()) at = null;
    const name = at ?? first();
    // A link that was used already is said first; where to go from it is the same.
    const p = app && name === 'usedLink' ? { ...PAGES.usedLink, button: PAGES.openApp.button, more: PAGES.openApp.more } : PAGES[name];
    const inApp = app && ['openApp', 'usedLink'].includes(name);
    show({
      name, title: p.title, more: name === 'link' ? out() : p.more && { label: p.more, onClick: inApp ? signHere : onward },
      ...(name === 'asking' ? { line: p.number(number), strong: number } : { line: name === 'tooMany' ? p.again(Math.ceil((free - now()) / 60000)) : p.line ?? null }),
      ...(name === 'link' ? { copy: can.line } : { action: p.button && { label: p.button, onClick: inApp ? () => app() : pressed[name] ?? askMac } }),
    });
  }
  return {
    // What cut0 says there is (GET /api/session/status).
    knows(s) { Object.assign(can, { passkey: s?.can_passkey_signin === true, ask: s?.can_ask === true, line: typeof s?.link_line === 'string' ? s.link_line : LINE }); },
    usedLink() { at = 'usedLink'; },
    again() { at = null; },
    get asking() { return busy; },
    press() { return (pressed[at ?? way()] ?? askMac)(); },
    draw,
  };
}

// Since when this browser is signed in, as it keeps it for itself; null where it was before it did.
const SINCE = 'cut0.since';
const kept = (f) => { try { return f(localStorage); } catch { return null; } };
export const signedSince = () => kept((s) => s.getItem(SINCE));
export const markSince = () => kept((s) => s.setItem(SINCE, new Date().toISOString()));
export const forgetSince = () => kept((s) => s.removeItem(SINCE));
