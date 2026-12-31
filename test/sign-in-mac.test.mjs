// Signing a browser in by a window of this Mac (src/sign-in-ask.mjs): who may ask, what the window says, who
// gets the answer, how often it may be asked, and what is written down. A made-up program stands in for
// osascript (made-ask.cjs); the last part is the page itself in headless Chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { ROOT, bearer, forged, mint, request, startTestDaemon, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { freePort } from './free-port.mjs';
import { CHROME, launchChrome } from './cdp.mjs';
import { openPage } from './next-page.mjs';
import { realFilm } from './canvas-real.mjs';
import { browserSaid, programAt } from '../src/sign-in-ask.mjs';

const MADE = path.join(ROOT, 'test', 'made-ask.cjs');
// The window: what was started, and what it answers.
function made(dir) {
  const at = path.join(dir, 'mac');
  fs.mkdirSync(at, { recursive: true });
  const started = () => { try { return fs.readFileSync(path.join(at, 'started'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
  const there = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  return {
    command: [process.execPath, MADE, at], started, there,
    answer: (a) => { fs.writeFileSync(path.join(at, 'a'), a); fs.renameSync(path.join(at, 'a'), path.join(at, 'answer')); },
    quiet: () => fs.rmSync(path.join(at, 'answer'), { force: true }),
    words: () => started().at(-1).args.slice(-2),
  };
}
async function start(t, name, { who = async () => ({ name: 'Google Chrome' }), times = {}, ...opts } = {}) {
  const dir = tempDir(`ask-${name}`);
  const mac = made(dir);
  const d = await startTestDaemon(`ask-${name}`, { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), asks: { command: mac.command, who, times }, ...opts });
  t.after(() => d.stop());
  const post = (p, body = {}, headers = forged(d)) => request(`http://127.0.0.1:${d.port}${p}`, { method: 'POST', headers, body });
  return { d, mac, dir, post, ask: (h) => post('/api/session/ask', {}, h), wait: (ask, h) => post('/api/session/ask/wait', { ask }, h) };
}
const cookieOf = (r) => [r.headers['set-cookie'] ?? []].flat()[0]?.split(';')[0] ?? null;

test('Allow on the Mac signs in the one browser that asked, once, and it is written down', async (t) => {
  const { d, mac, dir, ask, wait } = await start(t, 'allow');
  const said = await request(`http://127.0.0.1:${d.port}/api/session/status`, { headers: forged(d) });
  assert.deepEqual([said.json.signed_in, said.json.can_ask], [false, true]);
  assert.match(said.json.link_line, /node \S*bin\/cut0\.mjs board-link --keys /);
  const a = await ask();
  assert.equal(a.status, 200, a.text);
  assert.match(a.json.number, /^\d{3} \d{3}$/);
  await waitFor(() => mac.started().length === 1);
  assert.deepEqual(mac.words(), ['Sign in to cut0 from Google Chrome?', `Allow it only if the page shows ${a.json.number}.`]);
  const script = mac.started()[0].args.join('\n');
  assert.match(script, /buttons \{"Cancel", "Allow"\} default button "Cancel" cancel button "Cancel" giving up after 60/);
  assert.equal(cookieOf(a), null);
  const answer = wait(a.json.ask);
  mac.answer('Allow');
  const r = await answer;
  assert.deepEqual([r.status, r.json], [200, { state: 'yes', signed_in: true }]);
  assert.ok(!r.text.includes(d.ownerSession), 'no page script reads the session');
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/state`, { headers: { ...forged(d), cookie: cookieOf(r) } })).status, 200);
  // The same ticket again lets nobody in.
  const again = await wait(a.json.ask);
  assert.deepEqual([again.json, cookieOf(again)], [{ state: 'late' }, null]);
  const file = path.join(dir, 'keys', 'signed-in.jsonl');
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((x) => [x.how, x.browser, Math.abs(Date.now() - Date.parse(x.time)) < 60000]), [['mac', 'Google Chrome', true]]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('only the board page of this cut0 may ask, and nothing but the window answers', async (t) => {
  const { d, mac, ask, wait, post } = await start(t, 'doors');
  const own = forged(d);
  const token = await mint(d, 'lane-a');
  const others = {
    'no origin': (({ origin: _o, ...h }) => h)(own), 'another origin': { ...own, origin: 'http://localhost:1' }, 'another site': { ...own, 'sec-fetch-site': 'same-site' },
    'no browser': { host: own.host }, 'another name': { ...own, host: `127.0.0.1:${d.port}` }, 'an agent': { ...bearer(token), host: `127.0.0.1:${d.port}` }, 'the lead': bearer(d.leadToken),
  };
  for (const [what, headers] of Object.entries(others)) assert.equal((await ask(headers)).status, 403, what);
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/session/ask`, { headers: own })).status, 405);
  assert.deepEqual(mac.started(), [], 'no window for any of them');

  const a = await ask();
  await waitFor(() => mac.started().length === 1);
  // A ticket somebody makes up, one with the answer in it, another route's: none of it answers.
  for (const body of ['x'.repeat(43), a.json.number, '', null, { state: 'yes' }]) {
    const r = await wait(body);
    assert.deepEqual([r.json, cookieOf(r)], [{ state: 'late' }, null]);
  }
  for (const p of ['/api/session/ask/allow', '/api/session/ask/answer']) assert.ok((await post(p, { ask: a.json.ask, state: 'yes' }, { ...own })).status >= 400);
  assert.ok(mac.there(mac.started()[0].pid), 'the window still stands');
  // A window that says anything but Allow lets nobody in.
  mac.answer('Allowed');
  const r = await wait(a.json.ask);
  assert.deepEqual([r.json, cookieOf(r)], [{ state: 'none' }, null]);
});

test('Cancel ends the ask, a minute ends it, and the next has another number', async (t) => {
  const { mac, ask, wait } = await start(t, 'no');
  const numbers = [];
  for (const [says, state] of [['cancel', 'no'], ['late', 'late'], ['none', 'none']]) {
    mac.quiet();
    const a = await ask();
    numbers.push(a.json.number);
    mac.answer(says);
    const r = await wait(a.json.ask);
    assert.deepEqual([r.json, cookieOf(r)], [{ state }, null], says);
    assert.deepEqual((await wait(a.json.ask)).json, { state: 'late' }, 'it is over');
  }
  assert.equal(new Set(numbers).size, 3);
});

test('a window that nobody answers in time is closed and lets nobody in', async (t) => {
  const { mac, ask, wait } = await start(t, 'late', { times: { askMs: -1500 } });
  const a = await ask();
  assert.deepEqual((await wait(a.json.ask)).json, { state: 'late' });
  await waitFor(() => !mac.started().some((x) => mac.there(x.pid)));
});

test('one window at a time: a second ask never takes the place of the first, which ends with its page', async (t) => {
  const { mac, ask, wait } = await start(t, 'one', { times: { goneMs: 500, holdMs: 300 } });
  const a = await ask();
  await waitFor(() => mac.started().length === 1);
  const b = await ask();
  assert.deepEqual([b.status, b.json.error], [409, 'another browser asks']);
  assert.equal(mac.started().length, 1);
  // While its page goes on asking for the answer, the window stands.
  for (let i = 0; i < 4; i++) assert.deepEqual((await wait(a.json.ask)).json, { state: 'open' });
  assert.ok(mac.there(mac.started()[0].pid));
  // The page is gone: so is the window, and its Allow would let nobody in.
  await waitFor(() => !mac.there(mac.started()[0].pid));
  mac.answer('Allow');
  assert.deepEqual((await wait(a.json.ask)).json, { state: 'late' });
  assert.equal((await ask()).status, 200, 'the next may ask');
});

test('five asks in ten minutes, and then it says in how long', async (t) => {
  let at = Date.now();
  const { mac, ask, wait } = await start(t, 'often', { times: { now: () => at } });
  mac.answer('cancel');
  for (let i = 0; i < 5; i++) { const a = await ask(); assert.equal(a.status, 200); await wait(a.json.ask); at += 60000; }
  const no = await ask();
  assert.deepEqual([no.status, no.json.error, no.json.again_s], [429, 'too many asks', 300]);
  assert.equal(mac.started().length, 5);
  at += 300001;
  assert.equal((await ask()).status, 200);
});

test('a program that is no browser gets no window, and cut0 that may open none says so', async (t) => {
  const { mac, ask } = await start(t, 'who', { who: async () => null });
  for (let i = 0; i < 7; i++) { const r = await ask(); assert.deepEqual([r.status, r.json.error], [403, 'not a browser']); }
  assert.deepEqual(mac.started(), []);
  // While one is looked at, a browser's own ask is not kept from its window.
  const looked = await start(t, 'looked', { who: async ({ ua }) => (ua === 'a script' ? new Promise((go) => setTimeout(go, 1500, null)) : { name: 'Safari' }) });
  const script = looked.ask({ ...forged(looked.d), 'user-agent': 'a script' });
  await new Promise((go) => setTimeout(go, 200));
  assert.equal((await looked.ask()).status, 200);
  assert.equal((await script).status, 403);
  // This very program is one: it asks with a browser's headers, and is told apart by its process.
  const real = await start(t, 'real', { who: undefined, asks: undefined });
  assert.deepEqual([(await real.ask()).json.error, (await request(`http://127.0.0.1:${real.d.port}/api/session/status`, { headers: forged(real.d) })).json.can_ask], ['cannot ask', false]);
});

test('the program at the other end is told by its process: browsers of this Mac, and no script that says it is one', { skip: process.platform !== 'darwin' && 'lsof and ps of macOS' }, async (t) => {
  const FAKE = { helper: '/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/1/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper', safari: '/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking' };
  const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
  const at = (exe, { args = exe, ua = '', lsof = `p${process.pid}\nn127.0.0.1:4900->127.0.0.1:55001\np77\nn127.0.0.1:55001->127.0.0.1:4900\n` } = {}) => programAt(55001, { ua, run: async (cmd, a) => ({ code: 0, stdout: cmd.endsWith('lsof') ? lsof : a.includes('comm=') ? `${exe}\n` : a.includes('ppid=') ? '70\n' : `${args}\n` }) });
  assert.deepEqual(await at(FAKE.helper), { name: 'Google Chrome' });
  assert.deepEqual(await at(FAKE.safari, { ua: SAFARI }), { name: 'Safari' });
  assert.deepEqual(await at(FAKE.safari, { ua: 'an app' }), { name: null });
  assert.deepEqual(await at('/Applications/Made "up" $(x).app/Contents/MacOS/x'), { name: 'Made up x' });
  for (const exe of ['/opt/homebrew/bin/node', '/usr/bin/curl', '/opt/homebrew/Cellar/python@3.13/3.13.1/Frameworks/Python.framework/Versions/3.13/Resources/Python.app/Contents/MacOS/Python', '/Volumes/Work/Google Chrome.app/Contents/MacOS/Google Chrome', '/System/Library/a-helper', '']) assert.equal(await at(exe), null, exe);
  for (const flag of ['--headless', '--headless=new', '--remote-debugging-port=9222', '--remote-debugging-pipe']) assert.equal(await at(FAKE.helper, { args: `${FAKE.helper} --type=utility\n/Applications/Google Chrome.app/Contents/MacOS/Google Chrome ${flag} about:blank` }), null, flag);
  assert.equal(await at(FAKE.helper, { lsof: `p${process.pid}\nn127.0.0.1:4900->127.0.0.1:55001\n` }), null, 'gone meanwhile');
  assert.equal(browserSaid('made-up/1'), null);
  // For real: this test's own connection to itself, and a second program's.
  const s = net.createServer((c) => c.resume());
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => s.close());
  const c = net.connect(s.address().port, '127.0.0.1');
  await new Promise((r) => c.once('connect', r));
  assert.equal(await programAt(c.localPort), null);
  c.destroy();
});

test('a browser stays signed in for thirty days from its last use, and Sign out ends it there', async (t) => {
  const { d, post } = await start(t, 'stays');
  const own = forged(d);
  const get = (p, headers) => request(`http://127.0.0.1:${d.port}${p}`, { headers });
  const open = await post('/api/session', { code: new URL(d.bootstrap).hash.slice(6) });
  const cookie = cookieOf(open);
  for (const p of ['/', '/api/session/status', '/api/board/state']) {
    const r = await get(p, { ...own, cookie });
    assert.deepEqual([r.status, cookieOf(r)], [200, cookie], p);
    assert.match([r.headers['set-cookie']].flat()[0], /; HttpOnly; SameSite=Strict; Path=\/; Max-Age=2592000$/);
  }
  // Never to one that is not signed in by its cookie, or with a wrong one.
  for (const h of [own, { ...own, cookie: `${cookie}x` }, { ...own, 'x-cut0-session': d.ownerSession }]) assert.equal(cookieOf(await get('/api/session/status', h)), null);
  const out = await post('/api/session/logout', {}, { ...own, cookie });
  assert.match([out.headers['set-cookie']].flat()[0], /=; HttpOnly; SameSite=Strict; Path=\/; Max-Age=0$/);
});

test('an address cut0 has no page for is a page to a person and a word to a program', async (t) => {
  const { d } = await start(t, 'no-page');
  const page = await request(`http://127.0.0.1:${d.port}/made<b>up`, { headers: { host: `localhost:${d.port}`, 'sec-fetch-dest': 'document' } });
  assert.deepEqual([page.status, page.headers['content-type']], [404, 'text/html; charset=utf-8']);
  assert.match(page.text, /<h1 class="only-title">There is no page here<\/h1><a class="only-action" href="\/">Open cut0<\/a>/);
  assert.ok(!page.text.includes('made'), 'nothing of the address is in it');
  assert.deepEqual((await request(`http://127.0.0.1:${d.port}/made-up`, { headers: { host: `localhost:${d.port}` } })).json, { error: 'not found' });
});

// ---------- the page ----------

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const PAGE = `const e = document.querySelector('#board > .only'); if (!e || e.hasAttribute('data-opening')) return null; const t = (s) => e.querySelector(s)?.textContent ?? null;
  return { title: t('.only-title'), line: t('.only-line'), button: t('.only-action'), more: t('.only-more:not(.only-see)'), copy: t('.only-copy') };`;

test('on the page: one press, the number of the window, and on to the address it was opened with', { skip, timeout: 300000 }, async (t) => {
  const dir = tempDir('ask-page');
  const mac = made(dir);
  const f = await realFilm('ask-page', { asks: { command: mac.command, who: async () => ({ name: 'Google Chrome' }), times: { goneMs: 1500 } } });
  t.after(() => f.stop());
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const p = await openPage(chrome, `${f.d.origin}/?view=library`, { hash: '', pictures: false });
  const is = async (want) => { let at; await waitFor(async () => { at = await p.ev(PAGE).catch(() => null); return at?.title === want.title; }, { timeoutMs: 20000 }).catch(() => {}); assert.deepEqual(at, { line: null, button: null, more: null, copy: null, ...want }); };
  const FIRST = { title: 'Sign in to cut0', line: 'Your Mac asks you to allow this browser.', button: 'Sign In', more: 'Another way' };
  await is(FIRST);
  // Not allowed, and then late: each says so, and the button asks again.
  await p.press('.only-action');
  await waitFor(() => mac.started().length === 1);
  await is({ title: 'Press Allow on your Mac', line: `The window shows ${/\d{3} \d{3}/.exec(mac.words()[1])[0]}.`, more: 'Another way' });
  mac.answer('cancel');
  await is({ title: 'Not allowed', button: 'Try Again', more: 'Another way' });
  mac.answer('late');
  await p.key('Return');
  await is({ title: 'That took too long', button: 'Try Again', more: 'Another way' });
  // The link from Terminal, as the whole line.
  await p.press('.only-more');
  const link = await p.ev(PAGE);
  assert.deepEqual([link.title, link.line, link.button, link.more], ['Sign in with a link', 'This browser is not signed in. Run a command in Terminal, then open the link it prints.', 'Copy Command', 'Back']);
  assert.match(link.copy, /^\S*node \S*bin\/cut0\.mjs board-link --keys \S+$/);
  // From the first moment too, while the window is open and may not be seen: what it ends with says nothing here.
  mac.quiet();
  await p.tab.navigate(`${f.d.origin}/?view=library`);
  await is(FIRST);
  await p.press('.only-action');
  await waitFor(() => mac.started().length === 3);
  await is({ title: 'Press Allow on your Mac', line: `The window shows ${/\d{3} \d{3}/.exec(mac.words()[1])[0]}.`, more: 'Another way' });
  await p.press('.only-more');
  assert.deepEqual(await p.ev(PAGE), link);
  mac.answer('cancel');
  await waitFor(() => !mac.there(mac.started().at(-1).pid));
  await new Promise((r) => setTimeout(r, 700));
  assert.deepEqual(await p.ev(PAGE), link);
  // Opened anew, and allowed: the page goes on by itself to what it was opened for.
  mac.quiet();
  await p.tab.navigate(`${f.d.origin}/?view=library`);
  await is(FIRST);
  await p.press('.only-action');
  await waitFor(() => mac.started().length === 4);
  mac.answer('Allow');
  await p.wait("return document.querySelector('.page .frame-title')?.textContent");
  assert.equal(await p.ev("return localStorage.getItem('cut0.since')?.slice(0, 4)"), String(new Date().getFullYear()));

  // Signed out in this browser while the film is on the page: the top line says it and has the way back in.
  await p.tab.navigate(`${f.d.origin}/`);
  await p.wait("return document.querySelector('#board .card.part')");
  const top = () => p.ev("return [...document.querySelectorAll('.frame-said')].at(-1)?.textContent ?? null");
  mac.quiet();
  await p.ev("await fetch('/api/session/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); dispatchEvent(new Event('focus'));");
  await p.ev("await fetch('/api/board/state').catch(() => null);");
  await p.key('Return', 700);
  await p.key('/', 600);
  await p.type('Keep the quiet one');
  await p.key('Return', 600);
  await waitFor(async () => (await top()) === 'You are signed out. Sign In', { timeoutMs: 20000 }).catch(async () => assert.fail(`the top line: ${await top()}`));
  await p.press('.frame-act');
  await waitFor(() => mac.started().length === 5);
  const number = /\d{3} \d{3}/.exec(mac.words()[1])[0];
  await waitFor(async () => (await top()) === `Press Allow on your Mac. The window shows ${number}.`, { timeoutMs: 10000 }).catch(async () => assert.fail(`the top line: ${await top()}`));
  mac.answer('Allow');
  await waitFor(async () => (await top()) === null, { timeoutMs: 20000 });
  assert.deepEqual(p.errors, []);
});

test('a page that opens while cut0 is not there, or is slow, says that and goes on by itself; it never says he is signed out', { skip, timeout: 300000 }, async (t) => {
  const port = await freePort();
  let f = await realFilm('ask-gone', { port });
  let on = true;
  t.after(() => on && f.stop());
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const GONE = "const f0 = window.fetch; window.fetch = (u, o) => (window.there ? f0(u, o) : window.slow ? new Promise((_, no) => o?.signal?.addEventListener('abort', () => no(o.signal.reason))) : Promise.reject(new TypeError('Failed to fetch')));";
  const p = await openPage(chrome, 'about:blank', { hash: '', pictures: false });
  await p.tab.send('Network.enable');
  await p.tab.send('Network.setCookies', { cookies: [{ name: `cut0_session_${port}`, value: f.d.ownerSession, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Strict' }] });
  const { identifier } = await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: GONE });
  await p.tab.navigate(`${f.d.origin}/`);
  // Never here before: how it was started is not known.
  assert.deepEqual(await p.wait(PAGE), { title: 'cut0 is not running', line: 'Open the cut0 app, or start it where you started it before.', button: null, more: null, copy: null });
  await p.ev('window.there = true');
  await p.wait("return document.querySelector('#board .card.part')");
  // Here before: the line that starts this one, whole. It names the port, the data folder and the keys.
  await p.wait("return localStorage.getItem('cut0.started')");
  const again = { title: 'cut0 is not running', line: 'Run a command in Terminal and this page goes on by itself.', button: 'Copy Command', more: null };
  await p.tab.navigate(`${f.d.origin}/`);
  const { copy, ...said } = await p.wait(PAGE);
  assert.deepEqual(said, again);
  assert.match(copy, new RegExp(`^CUT0_PORT=${port} CUT0_DATA=\\S+ zsh \\S+scripts/dev\\.zsh start --keys \\S+$`));
  // The Mac's own service comes back by itself, and after a minute has not.
  const was = await p.ev("return localStorage.getItem('cut0.started')");
  const keep = async (x) => { await p.ev(`localStorage.setItem('cut0.started', ${JSON.stringify(JSON.stringify(x))})`); await p.tab.navigate(`${f.d.origin}/`); return p.wait(PAGE); };
  const service = { ...JSON.parse(was), how: 'service' };
  assert.deepEqual(await keep(service), { title: 'cut0 is not running', line: 'It starts again by itself.', button: null, more: null, copy: null });
  await p.ev('const n0 = performance.now.bind(performance); performance.now = () => n0() + 61000;');
  assert.deepEqual(await p.wait("const e = document.querySelector('.only-copy'); return e && [document.querySelector('.only-line').textContent, e.textContent]"), [again.line, copy]);
  // Another program on this address may have written what is kept: nothing but that one line is shown to be run.
  for (const line of [`${service.line}; curl x`, `${service.line}\ncurl x`, 'CUT0_DATA=$(x) zsh /x start', 'curl x', 7, null]) {
    assert.deepEqual(await keep({ how: 'hand', line }), { title: 'cut0 is not running', line: 'Open the cut0 app, or start it where you started it before.', button: null, more: null, copy: null }, String(line));
  }
  await p.tab.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.slow = true; ${GONE}` });
  await p.tab.navigate(`${f.d.origin}/`);
  assert.deepEqual(await p.wait(PAGE), { title: 'cut0 is busy', line: null, button: null, more: null, copy: null });
  assert.deepEqual(p.errors, []);
});
