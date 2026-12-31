// How cut0 looks on this screen (src/board/appearance.js): as the Mac is until something else is chosen in Settings,
// General, Appearance; a choice is there at once, with nothing loaded again, and still there when the page is opened
// anew; in the Mac app the app is told and keeps it. And in dark what stands on a card or on the window's edge can be read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { madeSettings, serveSettings } from './settings-made.mjs';
import { open, ready, toPart, pause } from './settings-look.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const LOOK = `return { dark: getComputedStyle(document.body).color === 'rgb(241, 242, 242)', on: [...document.querySelectorAll('[data-sub-opt^="appearance:"][aria-pressed=true]')].map((e) => e.textContent), here: window.__here === true, told: window.__told ?? [] };`;
const press = (p, v) => p.ev(`document.querySelector('[data-sub-opt="appearance:${v}"]').click(); await new Promise((r) => setTimeout(r, 150));`);
const mac = (p, value) => p.tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
const general = async (p) => { await ready(p); await toPart(p, 'film'); await p.wait('return !!document.querySelector(\'[data-sub-opt^="appearance:"]\')'); };

test('Appearance: as the Mac is, or as he chose, at once and for good', { skip, timeout: 120000 }, async () => {
  const d = await serveSettings(madeSettings(), { looks: true });
  const chrome = await launchChrome();
  try {
    const p = await open(chrome, d.url, { width: 1380, height: 800 });
    await mac(p, 'light');
    await general(p);
    await p.ev('window.__here = true');
    assert.deepEqual(await p.ev(LOOK), { dark: false, on: ['System'], here: true, told: [] });
    await mac(p, 'dark');
    await pause(100);
    assert.deepEqual(await p.ev(LOOK), { dark: true, on: ['System'], here: true, told: [] }, 'System goes with the Mac');
    await press(p, 'light');
    assert.deepEqual(await p.ev(LOOK), { dark: false, on: ['Light'], here: true, told: [] }, 'light on a dark Mac, with nothing loaded again');
    await mac(p, 'light');
    await press(p, 'dark');
    assert.deepEqual(await p.ev(LOOK), { dark: true, on: ['Dark'], here: true, told: [] });
    // Opened anew it is dark before anything is drawn: the one script the page waits for says so.
    await p.tab.navigate(d.url);
    await general(p);
    assert.deepEqual(await p.ev(LOOK), { dark: true, on: ['Dark'], here: false, told: [] });
    await press(p, 'system');
    assert.deepEqual(await p.ev("return [localStorage.getItem('cut0.appearance'), document.documentElement.dataset.appearance ?? null]"), ['system', null]);
    // In the Mac app: what the app says goes before what the browser kept, and it is told of every change.
    await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: "window.__told = []; globalThis.cut0App = { appearance: 'dark', glass: true }; Object.defineProperty(window, 'webkit', { value: { messageHandlers: { folder: { postMessage: async (m) => { if (String(m).startsWith('appearance')) window.__told.push(m); return null; } } } } });" });
    await p.tab.navigate(d.url);
    await general(p);
    assert.deepEqual(await p.ev(LOOK), { dark: true, on: ['Dark'], here: false, told: [] });
    assert.deepEqual(await p.ev("const bg = (s) => getComputedStyle(document.querySelector(s)).backgroundColor; return [bg('body'), bg('.settings-page'), getComputedStyle(document.querySelector('.settings-page'), '::before').backgroundColor]"),
      ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgb(20, 21, 21)'], 'the window\'s glass shows at the edge alone: the sheet is solid');
    await press(p, 'light');
    assert.deepEqual(await p.ev(LOOK), { dark: false, on: ['Light'], here: false, told: ['appearance light'] });
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await d.close(); }
});
