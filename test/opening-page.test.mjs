// The page while it opens: what stands there before its modules are here, that a one-time link leaves the address at once,
// and that the place an address named is still there after signing in. A running cut0 with a made-up film, in headless
// Chrome, with the page's own modules held back where a busy cut0 would hold them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { request } from './helpers.mjs';
import { openPage } from './next-page.mjs';
import { realFilm, PROJECT } from './canvas-real.mjs';
import { aheadIn } from '../src/board-ahead.mjs';
import { PAGES } from '../src/board/page-words.js';
import { SHAPES, logoHtml } from '../src/board/logo.js';
import { linesIn, messagePage, TURN_MS } from '../src/message-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_SHOTS ?? null;
const BOARD = new URL('../src/board/', import.meta.url).pathname;
let f;
let chrome;
before(async () => { if (skip) return; f = await realFilm('opening', { app: true }); chrome = await launchChrome(); }, { timeout: 240000 });
after(async () => { chrome?.close(); await f?.stop(); });
const shot = async (p, name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); const { data } = await p.tab.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64')); };
const link = () => f.d.bootstrap;

test('the page names every module it needs, each once, and only files that are there', () => {
  const file = (rel) => { const at = path.join(BOARD, rel); return fs.existsSync(at) ? at : null; };
  const html = aheadIn(file)(fs.readFileSync(path.join(BOARD, 'index.html'), 'utf8'));
  const named = [...html.matchAll(/<link rel="modulepreload" href="\/([^"]+)">/g)].map((m) => m[1]);
  assert.equal(new Set(named).size, named.length);
  assert.ok(named.length > 40, `${named.length}`);
  for (const x of ['live-sync.js', 'page-words.js', 'at-place.js']) assert.ok(named.includes(x), x);
  assert.ok(named.every(file));
  // What is read later, when a page of it is opened, stays for later.
  assert.ok(!named.includes('settings.js'));
  // The words that stand there before any script are the ones the page has.
  assert.ok(html.includes(`>${PAGES.busy.title}<`) && html.includes(`>${PAGES.openApp.button}<`));
});

test('the name that runs is the one of name.svg, and the first page has it written out', () => {
  const svg = fs.readFileSync(path.join(BOARD, 'name.svg'), 'utf8');
  const whole = (d) => d.replace(/-?\d+\.?\d*/g, (n) => String(Math.floor(Number(n) + 0.5)));
  const [letters, ring, band, ...frames] = [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => whole(m[1]));
  assert.deepEqual([SHAPES.letters, SHAPES.ring, SHAPES.band], [letters, ring, band]);
  assert.deepEqual([...SHAPES.frames].sort(), frames.flatMap((d) => d.split(/(?=M)/)).sort());
  assert.ok(fs.readFileSync(path.join(BOARD, 'index.html'), 'utf8').includes(logoHtml()));
});

test('the lines are on techniques of the list, each its name and one plain sentence, and one of them stands on a page made without a script', () => {
  const has = new Set(JSON.parse(fs.readFileSync(new URL('../src/concepts.json', import.meta.url), 'utf8')).concepts.map((c) => c.id));
  const all = linesIn(fs.readFileSync(path.join(BOARD, 'index.html'), 'utf8'));
  assert.ok(all.length >= 20, `${all.length}`);
  for (const x of all) {
    const [, id, name, words] = /^<p class="only-tip" data-technique="([^"]+)"><b>([^<]+)<\/b> <span>([^<]+)<\/span><\/p>$/.exec(x);
    assert.ok(has.has(id), id);
    // Its name in Title Case, then one whole sentence that says what it is.
    assert.match(name, /^(?:(?:[A-Z][a-z]*|on|the)[- ]?)+:$/); assert.match(words, /^[A-Z][^.:;]+\.$/); assert.ok(words.split(' ').length >= 6 && name.length + words.length < 72, `${name} ${words}`);
  }
  assert.ok(all.some((x) => messagePage({ title: 'cut0 is starting', again: 2 }).includes(x)));
  assert.ok(!messagePage({ title: 'There is no page here' }).includes('only-tip'));
  // The page turns them at the same time.
  assert.ok(fs.readFileSync(path.join(BOARD, 'boot.js'), 'utf8').includes(`TURN_MS = ${TURN_MS};`));
});

test('the place an address named is there after signing in with a link, and the code is in no address', { skip, timeout: 120000 }, async () => {
  const at = `/?project=${PROJECT}&view=settings&at=permissions`;
  // By its number the Mac is sent to the name the page lives at, with all that was asked for.
  const sent = await request(`http://127.0.0.1:${f.d.port}${at}`);
  assert.deepEqual([sent.status, sent.headers.location], [302, `${f.d.origin}${at}`]);
  const p = await openPage(chrome, `${f.d.origin}${at}`, { hash: '', pictures: false });
  await p.wait("return document.querySelector('.only-title')?.textContent === 'Open this in cut0'");
  await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: "window.seen = []; const r0 = history.replaceState.bind(history); history.replaceState = (...a) => { r0(...a); window.seen.push([location.href, !!document.querySelector('[data-opening]')]); };" });
  await p.ev(`location.href = ${JSON.stringify(link())}`);
  await p.wait("return document.querySelector('.st-scope') && location.search.includes('settings')");
  assert.equal(await p.ev("return document.querySelector('.st-scope-btn.on').textContent"), PROJECT);
  assert.deepEqual(await p.ev('return window.seen[0]'), [`${f.d.origin}/`, true]);
  assert.equal(await p.ev("return localStorage.getItem('cut0.place')"), null);
  assert.deepEqual(p.errors, []);
  await p.tab.send('Page.close').catch(() => {});
});

for (const [name, width, height] of [['desktop', 1380, 800], ['phone', 375, 812]]) {
  test(`with no module here yet it says so after 3 s, and offers Reload and the app after 12 s: ${name}`, { skip, timeout: 120000 }, async () => {
    const p = await openPage(chrome, 'about:blank', { hash: '', pictures: false, width, height });
    await p.tab.send('Fetch.enable', { patterns: [{ urlPattern: '*/live-sync.js' }] });
    const asked = [];
    await p.tab.send('Page.enable');
    p.tab.on('Page.frameRequestedNavigation', (x) => asked.push(x.url));
    p.tab.on('Page.frameStartedNavigating', (x) => asked.push(x.url));
    const url = `${f.d.origin}/?project=${PROJECT}&view=settings&at=permissions`;
    await p.tab.send('Page.navigate', { url: url + new URL(link()).hash });
    const says = "return [...document.querySelectorAll('[data-opening] :is(p:not(.only-tip), h1, button)')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.textContent)";
    // Nothing is drawn before the page's look is here.
    await p.wait("return document.querySelector('[data-opening]') && getComputedStyle(document.querySelector('.only-frame')).animationName === 'only-lit'");
    const t = performance.now();
    if (await p.ev('return performance.now() < 2500')) assert.deepEqual(await p.ev(says), []);
    // cut0's name runs from the start, in the middle, one frame of its film lit.
    const name = await p.ev("const r = document.querySelector('[data-opening] .only-runs').getBoundingClientRect(); return { middle: Math.abs(r.left + r.width / 2 - innerWidth / 2) < 1, wide: r.width, lit: [...document.querySelectorAll('.only-frame')].filter((e) => getComputedStyle(e).fill === 'rgb(252, 253, 253)').length };");
    assert.ok(await p.ev("const t = document.querySelector('[data-opening] .only-tip'); return !!t.querySelector('b') && t.querySelector('span').textContent.length > 8;"), 'a technique stands under it');
    assert.ok(name.middle && name.wide >= 200 && name.lit === 1, JSON.stringify(name));
    await p.wait("return !location.hash");
    await p.wait("return document.querySelector('.opening-slow').checkVisibility({ visibilityProperty: true })", 8000);
    assert.ok(performance.now() - t < 7000);
    assert.deepEqual(await p.ev(says), ['cut0 is busy']);
    await shot(p, `opening-3s-${name}`);
    await p.wait("return document.querySelector('.opening-long').checkVisibility({ visibilityProperty: true })", 15000);
    assert.deepEqual(await p.ev(says), ['cut0 is busy', 'Reload', 'Open In App']);
    await shot(p, `opening-12s-${name}`);
    // The one-time link was used already, though the page itself is not here.
    assert.equal(await p.ev('return window.cut0SignsIn'), true);
    asked.length = 0;
    await p.press('[data-way=app]', 300);
    assert.deepEqual([...new Set(asked)], [`cut0://at/${PROJECT}/settings/permissions`]);
    // And it goes on by itself, or after Reload, where the address says.
    await p.tab.send('Fetch.disable');
    await p.press('[data-way=reload]', 100);
    await p.wait("return document.querySelector('.st-scope') && !document.querySelector('[data-opening]')");
    assert.deepEqual(p.errors, []);
    await p.tab.send('Page.close').catch(() => {});
  });
}
