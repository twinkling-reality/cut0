// An address of the app on the real page, in headless Chrome: where the page is, while it opens, and in a browser
// nobody is signed in in, which offers the app first and keeps its own way in. A running cut0 with a made-up film.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { bearer, request, tool, waitFor } from './helpers.mjs';
import { openPage } from './next-page.mjs';
import { realFilm, PROJECT } from './canvas-real.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_SHOTS ?? null;
let f;
let chrome;
before(async () => { if (skip) return; f = await realFilm('app-links', { app: true }); chrome = await launchChrome(); }, { timeout: 240000 });
after(async () => { chrome?.close(); await f?.stop(); });

const ONLY = "const e = document.querySelector('#board > .only'); if (!e || e.hasAttribute('data-opening')) return null; const t = (s) => e.querySelector(s)?.textContent ?? null; return [t('.only-title'), t('.only-line'), t('.only-action'), t('.only-more')];";
const AT = "const e = document.querySelector('.page:not([hidden]) .settings'); return e && document.querySelector('.st-scope') && location.pathname + location.search + location.hash";
const FIRST = ['Open this in cut0', 'This browser is not signed in. The app needs no sign-in.', 'Open In App', 'Sign In'];
const shot = async (p, name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); const { data } = await p.tab.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64')); };

test('what an agent is given to pass on opens in the app: a post, and the switch that only the owner turns', { skip }, async () => {
  const token = f.lanes['lane-music'];
  const post = await tool(f.d, token, 'board_post', { project: PROJECT, kind: 'document', title: 'The song', body: 'It starts on the oven.', made: { how: 'written', basis: 'judged' } });
  assert.match(post.json.url, /^cut0:\/\/p\/p\d+$/, JSON.stringify(post.json));
  const call = (name, args) => request(`http://127.0.0.1:${f.d.port}/mcp`, { method: 'POST', headers: { ...bearer(token), accept: 'application/json, text/event-stream' }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } });
  const r = await call('look_at_frames', { project: PROJECT, asset: f.ids['clip30.mp4'] });
  assert.match(JSON.stringify(r.json), /in cut0: cut0:\/\/at\/film\/settings\/permissions, or Settings, Permissions/);
  const plain = await tool(f.d, token, 'look_at_frames', { project: PROJECT, asset: f.ids['clip30.mp4'] });
  assert.match(plain.json.line, /in cut0: cut0:/);
  assert.ok(!JSON.stringify([post.json, r.json, plain.json]).includes('localhost'));
});

test('a browser nobody is signed in in offers the app first, at the same place, and keeps Sign In', { skip, timeout: 120000 }, async () => {
  const p = await openPage(chrome, `${f.d.origin}/?project=${PROJECT}&view=settings&at=permissions`, { hash: '', pictures: false });
  const asked = [];
  await p.tab.send('Page.enable');
  p.tab.on('Page.frameRequestedNavigation', (x) => asked.push(x.url));
  p.tab.on('Page.frameStartedNavigating', (x) => asked.push(x.url));
  assert.deepEqual(await p.wait(ONLY), FIRST);
  await shot(p, 'open-in-app-desktop');
  await p.press('.only-action');
  await waitFor(() => asked.length > 0, { timeoutMs: 5000 }).catch(() => {});
  assert.deepEqual([...new Set(asked)], [`cut0://at/${PROJECT}/settings/permissions`]);
  assert.deepEqual(await p.ev(ONLY), FIRST);
  // This cut0 may open no window of macOS, so its own way in is the link from Terminal.
  await p.press('.only-more');
  assert.equal((await p.wait(ONLY))[0], 'Sign in with a link');
  await p.tab.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await p.tab.navigate(`${f.d.origin}/?project=${PROJECT}&view=settings&at=permissions`);
  assert.deepEqual(await p.wait(ONLY), FIRST);
  await shot(p, 'open-in-app-phone');
  assert.deepEqual(p.errors, []);
});

test('the page goes where the app says, from where it is and while it still opens, and to nothing it does not know', { skip, timeout: 120000 }, async () => {
  const p = await openPage(chrome, `${f.d.origin}/`, { hash: '#code=none', pictures: false });
  await p.tab.send('Network.setCookies', { cookies: [{ name: `cut0_session_${f.d.port}`, value: f.d.ownerSession, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Strict' }] });
  await p.tab.navigate(`${f.d.origin}/?project=${PROJECT}`);
  await p.wait("return document.querySelector('#board .card.part')");
  await p.ev(`location.hash = '#/at/${PROJECT}/settings/permissions'`);
  assert.equal(await p.wait(AT), `/?project=${PROJECT}`);
  // Of what is no place, nothing is opened, and the page stands where it was.
  await p.ev(`location.hash = '#/at/${PROJECT}/film'`);
  await p.wait("return !document.querySelector('.settings') && document.querySelector('#board .card.part')");
  await p.ev(`location.hash = '#/at/${PROJECT}/settings/permissions/on'`);
  await new Promise((r) => { setTimeout(r, 400); });
  assert.equal(await p.ev("return !!document.querySelector('.settings')"), false);
  // Handed over while the page has nothing yet to show it on: it waits, and is opened then.
  const { identifier } = await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `const f0 = window.fetch; window.fetch = async (u, o) => { if (String(u).includes('/api/board/film-cut')) { if (!window.came) { window.came = true; location.hash = '#/at/${PROJECT}/settings/permissions'; } await new Promise((r) => setTimeout(r, 600)); } return f0(u, o); };` });
  await p.tab.navigate(`${f.d.origin}/`);
  await p.wait(AT);
  assert.equal(await p.ev("return document.querySelector('.st-scope-btn.on').dataset.scope"), 'film');
  await p.tab.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  // A film that is not there is said, and its settings are not another film's.
  await p.ev("location.href = '/?project=no-such-film&view=settings&at=permissions'");
  await p.wait("return !document.querySelector('.settings') && document.querySelector('#board .card.part')");
  await p.wait("return document.body.textContent.includes('The film in that address is not in this cut0.')");
  assert.equal(await p.ev("return !!document.querySelector('.settings')"), false);
  assert.deepEqual(p.errors, []);
});
