// A page nobody sees reads nothing again until it is seen. A running cut0 with a made-up film, in headless Chrome.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CHROME, launchChrome } from './cdp.mjs';
import { openPage } from './next-page.mjs';
import { realFilm, PROJECT } from './canvas-real.mjs';
import { agentActor } from '../src/store.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
let f;
let chrome;
before(async () => { if (skip) return; f = await realFilm('unseen', { app: true }); chrome = await launchChrome(); }, { timeout: 240000 });
after(async () => { chrome?.close(); await f?.stop(); });
const AGENT = agentActor('editor', { tool: 'made', version: '1' });
const rest = (ms) => new Promise((go) => { setTimeout(go, ms); });

test('a page nobody sees reads nothing again, and once when it is seen', { skip, timeout: 120000 }, async () => {
  const p = await openPage(chrome, 'about:blank', { hash: '', pictures: false });
  await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: "window.hid = false; Object.defineProperty(document, 'hidden', { get: () => window.hid }); Object.defineProperty(document, 'visibilityState', { get: () => (window.hid ? 'hidden' : 'visible') }); window.asked = 0; const f0 = window.fetch; window.fetch = (...a) => { if (String(a[0]?.url ?? a[0]).includes('/api/board/story?')) window.asked += 1; return f0(...a); };" });
  await p.ev(`location.href = ${JSON.stringify(f.d.bootstrap)}`);
  await p.wait('return window.asked > 0 && document.documentElement.dataset.ready !== "no"');
  await rest(2500);
  let n = 0;
  const post = () => { n += 1; return f.d.store.addPost(AGENT, { project: PROJECT, kind: 'document', title: `Made up ${n}`, body: `made up ${n}` }); };
  const seen = await p.ev('return window.asked');
  post();
  await p.wait(`return window.asked > ${seen}`);
  await rest(2500);
  const n0 = await p.ev('return window.asked');
  await p.ev("window.hid = true; document.dispatchEvent(new Event('visibilitychange'))");
  post();
  await rest(2500);
  assert.equal(await p.ev('return window.asked'), n0, 'unseen');
  await p.ev("window.hid = false; document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))");
  await p.wait(`return window.asked > ${n0}`);
  await p.tab.send('Page.close').catch(() => {});
});

test('a page of an older cut0 opens the new one by itself while nobody sees it, and not over what is typed', { skip, timeout: 120000 }, async () => {
  const p = await openPage(chrome, 'about:blank', { hash: '', pictures: false });
  await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: "window.hid = false; Object.defineProperty(document, 'hidden', { get: () => window.hid });" });
  await p.ev(`location.href = ${JSON.stringify(f.d.origin)}`);
  await p.wait("return document.querySelector('textarea, input') && document.readyState === 'complete'");
  await rest(2500);
  const older = "const { told } = await import('/live.js'); told({ event: 'hello', data: { page: 'one' } }); told({ event: 'hello', data: { page: 'two' } });";
  await p.ev(`window.old = true; const x = document.createElement('textarea'); x.id = 'mine'; x.value = 'half a word'; document.body.append(x); window.hid = true; ${older}`);
  await rest(1500);
  assert.equal(await p.ev('return window.old === true'), true, 'something is typed');
  await p.ev("document.querySelector('#mine').remove(); document.dispatchEvent(new Event('visibilitychange'))").catch(() => {});
  await p.wait('return window.old === undefined');
  await p.tab.send('Page.close').catch(() => {});
});
