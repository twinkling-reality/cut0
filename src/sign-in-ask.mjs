// Signing a browser in by asking the person at this Mac. The board's page in a browser nobody is signed in
// in asks (POST /api/session/ask); cut0 opens a window of macOS (osascript, `display alert`) that names the
// browser and shows a number; the page shows the same number; and Allow there signs that one browser in.
//
// What keeps somebody else out:
//   who asks     this Mac only, the board's own page only (daemon.mjs: host, origin, Sec-Fetch-Site), and a
//                program in an Applications folder only, by the process at the other end of the connection:
//                a script can send a browser's headers, and gets no window. Nor does a browser that another
//                program drives (headless, remote debugging).
//   what is seen the window's words are fixed but for the browser's name and the number, and go to osascript
//                as arguments, never as a script. The number is for the person's eyes: the window is for this
//                page when both show the same one.
//   the answer   comes from the window alone: no route, tool or key answers it. Return and Esc are Cancel,
//                Cancel ends the ask, and the next one has another number. It goes once, to whoever holds
//                the ticket the ask was given, as the session's cookie.
//   how often    one window at a time, which another ask never replaces; it ends after a minute, and when
//                its page goes; five in ten minutes.
// Who was let in and when is written down (signedIn below). A program that may control this Mac's screen
// (Accessibility) can press Allow like a person: that, macOS asks the person about.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProgram } from './doctor-probes.mjs';

const ASK_MS = 60000;
const HOLD_MS = 20000;
// How long the page may be away between two waits before its window closes.
const GONE_MS = 5000;
const MOST = 5;
const PER_MS = 10 * 60000;

const SCRIPT = Object.freeze([
  'on run argv', 'try', 'tell current application to activate', 'end try',
  `set r to display alert (item 1 of argv) message (item 2 of argv) buttons {"Cancel", "Allow"} default button "Cancel" cancel button "Cancel" giving up after ${ASK_MS / 1000}`,
  'if gave up of r then return "late"', 'return button returned of r', 'end run',
].flatMap((x) => ['-e', x]));
const CANCELLED = /\(-128\)\s*$/;
export const windowWords = (browser, number) => [`Sign in to cut0 from ${browser ?? 'a browser'}?`, `Allow it only if the page shows ${number}.`];

// Six digits in two groups, as Apple shows the codes of its own devices.
const newNumber = () => String(crypto.randomInt(1000000)).padStart(6, '0').replace(/^(...)/, '$1 ');

// What a browser says of itself in its requests; null for what is none of the known ones.
export function browserSaid(ua = '') {
  const known = [[/\bEdg\//, 'Microsoft Edge'], [/\bOPR\//, 'Opera'], [/\bFirefox\//, 'Firefox'], [/\bChrome\//, 'Google Chrome'], [/\bVersion\/\S+ .*Safari\//, 'Safari']];
  return known.find(([re]) => re.test(ua))?.[1] ?? null;
}

// The program at the other end of a connection to this process, by the port it has there: { name }, with
// null for a page inside an app of macOS's own web view that does not name itself; or null for what may
// not ask. lsof and ps are macOS's own.
const APPS = ['/Applications/', '/System/', `${os.homedir()}/Applications/`];
const DRIVEN = /\s--(headless|remote-debugging-(port|pipe))\b/;
export async function programAt(port, { ua = '', run = runProgram } = {}) {
  const out = async (cmd, args) => { const r = await run(cmd, args, { timeoutMs: 5000 }); return r.code === 0 || r.stdout ? r.stdout ?? '' : ''; };
  let pid = null;
  let at = null;
  for (const l of (await out('/usr/sbin/lsof', ['-nP', '-a', `-iTCP:${port}`, '-sTCP:ESTABLISHED', '-Fpn'])).split('\n')) {
    if (l[0] === 'p') at = Number(l.slice(1));
    else if (l[0] === 'n' && at !== process.pid && new RegExp(`:${port}->`).test(l)) pid = at;
  }
  if (!pid) return null;
  const exe = (await out('/bin/ps', ['-ww', '-o', 'comm=', '-p', String(pid)])).trim();
  if (!APPS.some((x) => exe.startsWith(x))) return null;
  if (/\/com\.apple\.WebKit\.Networking$/.test(exe)) return { name: browserSaid(ua) === 'Safari' ? 'Safari' : null };
  const app = /\/([^/]+)\.app\//.exec(exe)?.[1];
  if (!app) return null;
  const parent = (await out('/bin/ps', ['-o', 'ppid=', '-p', String(pid)])).trim();
  if (DRIVEN.test(await out('/bin/ps', ['-ww', '-o', 'args=', '-p', [pid, Number(parent)].filter((x) => x > 1).join(',')]))) return null;
  return { name: app.replace(/[^\p{L}\p{N} .+&'-]/gu, '').slice(0, 40).trim() || null };
}

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// program: what opens the window and its first arguments, or null where none may open (ingest/choose.mjs
// chooserProgram). who({ port, ua }) is programAt.
export function createSignInAsk({ program = null, who = (x) => programAt(x.port, x), log = () => {}, askMs = ASK_MS, holdMs = HOLD_MS, goneMs = GONE_MS, now = Date.now } = {}) {
  let open = null;
  let stopped = false;
  let times = [];
  const no = (status, error, line, more = {}) => ({ status, body: { error, line, ...more } });
  const end = (it) => { clearTimeout(it.gone); it.shut.abort(); if (open === it) open = null; };
  // Its page has to ask for the answer again soon, or the window goes.
  const leave = (it) => { clearTimeout(it.gone); it.gone = setTimeout(end, goneMs, it); it.gone.unref?.(); };
  async function ask(it) {
    const r = await runProgram(program[0], [...program.slice(1), ...SCRIPT, ...windowWords(it.browser, it.number)], { timeoutMs: askMs + 2000, signal: it.shut.signal });
    const said = String(r.stdout ?? '').trim();
    if (r.timedOut || said === 'late') return 'late';
    if (r.code === 0 && said === 'Allow') return 'yes';
    if (r.code && CANCELLED.test(r.stderr ?? '')) return 'no';
    log(`no window to sign a browser in could be opened (${r.missing ? 'no osascript' : /\((-?\d+)\)\s*$/.exec(r.stderr ?? '')?.[1] ?? `code ${r.code}`})`);
    return 'none';
  }
  return {
    can: !!program,
    // Answers { status, body }: the ticket, the number and the seconds there are, or why there is no window.
    async begin({ port, ua }) {
      if (!program) return no(409, 'cannot ask', 'This cut0 opens no window on this Mac: sign in with the link cut0 board-link prints.');
      const taken = () => (open ? no(409, 'another browser asks', 'A window is open on this Mac for another browser: answer that one first.') : null);
      if (taken()) return taken();
      const t = now();
      times = times.filter((x) => t - x < PER_MS);
      if (times.length >= MOST) return no(429, 'too many asks', 'This Mac was asked too often: wait, or sign in with the link cut0 board-link prints.', { again_s: Math.ceil((PER_MS - (t - times[0])) / 1000) });
      // Before the one place is taken: what gets no window keeps nobody else from one.
      const from = await who({ port, ua }).catch(() => null);
      if (!from || stopped) {
        log('a program that is no browser of this Mac\'s asked to sign in: no window was opened');
        return no(403, 'not a browser', 'cut0 asks on this Mac only for a browser in its Applications folder: sign in with the link cut0 board-link prints.');
      }
      if (taken()) return taken();
      const it = { ticket: crypto.randomBytes(32).toString('base64url'), number: newNumber(), shut: new AbortController(), browser: from.name, gone: 0 };
      open = it;
      times.push(t);
      it.answer = ask(it);
      leave(it);
      return { status: 200, body: { ask: it.ticket, number: it.number, ends_s: askMs / 1000 } };
    },
    // The person's answer, or 'open' when there is none after holdMs. 'yes' is given once.
    async wait(ticket, res) {
      const it = open;
      if (!it?.answer || !same(ticket, it.ticket)) return { state: 'late' };
      clearTimeout(it.gone);
      let late;
      const state = await Promise.race([it.answer, new Promise((go) => { late = setTimeout(go, holdMs, 'open'); res.once('close', () => go('left')); })]);
      clearTimeout(late);
      if (open !== it) return { state: 'late' };
      if (state === 'open' || state === 'left') { leave(it); return { state: 'open' }; }
      end(it);
      return { state, browser: it.browser };
    },
    async stop() { stopped = true; const it = open; if (it) end(it); await it?.answer; },
  };
}

// Who was let in: a line for each in the key folder, beside the session it gave. It is no event of the log: a
// cut0 from before this would refuse a log with a kind it does not know (log-check.mjs).
export function createSignedIn({ file, log = () => {}, now = () => new Date() }) {
  return (how, browser) => {
    const line = `${JSON.stringify({ time: now().toISOString(), how, browser: browser ?? null })}\n`;
    try { fs.appendFileSync(file, line, { mode: 0o600 }); } catch (e) { log(`who signed in could not be written down: ${e.code ?? e.message}`); }
    log(`signed in: ${browser ?? 'a browser'}, ${{ mac: 'allowed on this Mac', link: 'with the one-time link', passkey: 'with a passkey' }[how]}`);
  };
}
export const signedInFile = (keyDir) => path.join(keyDir, 'signed-in.jsonl');
