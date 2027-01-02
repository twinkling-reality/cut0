// A press in Settings while cut0 is slow (src/board/settings.js turn): it shows at once, says that it is on its way
// and then what was saved and for which film, goes back with the reason when cut0 does not take it, and none is
// lost. Which film the switches are for is said beside each, and what is turned on for all of them is asked first.
// A running cut0 with two made-up films, every call of the page answered after 5 s, in headless Chrome.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { waitFor } from './helpers.mjs';
import { openPage } from './next-page.mjs';
import { realFilm, PROJECT } from './canvas-real.mjs';
import { DAEMON } from '../src/store.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_SHOTS ?? null;
const SLOW = 5000;
const OTHER = 'winter';
let f;
let chrome;
before(async () => {
  if (skip) return;
  f = await realFilm('settings-press');
  f.d.store.createProject(DAEMON, { id: OTHER, title: 'Winter' });
  chrome = await launchChrome();
}, { timeout: 240000 });
after(async () => { chrome?.close(); await f?.stop(); });

const shot = async (p, name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); const { data } = await p.tab.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64')); };
const sw = (name) => `document.querySelector('.st-row[data-row="${name}"] > .st-switch')`;
const at = (p, name) => p.ev(`const e = ${sw(name)}; const r = e.closest('.st-row'); return { on: e.getAttribute('aria-checked') === 'true', going: e.getAttribute('aria-busy') === 'true', says: r.querySelector('.st-own')?.textContent ?? null, y: r.getBoundingClientRect().top };`);
const held = (name, project = PROJECT) => f.d.store.settingOf(project, name) === true;
// The page on the permissions of a film, by its address; then each of its calls is answered `slow` ms late, and
// those of `no` with a refusal.
async function permissions({ project = PROJECT, width = 1380, height = 800, slow = SLOW } = {}) {
  const p = await openPage(chrome, 'about:blank', { hash: '', pictures: false, width, height });
  await p.tab.send('Network.setCookies', { cookies: [{ name: `cut0_session_${f.d.port}`, value: f.d.ownerSession, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Strict' }] });
  await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `const f0 = window.fetch; window.slow = 0; window.no = null; window.fetch = async (u, o) => {
    if (!String(u).startsWith('/api/') || !window.slow || String(u).includes('/stream')) return f0(u, o);
    if (window.no && String(u) === '/api/owner/begin' && o.body.includes(window.no)) { await new Promise((r) => setTimeout(r, window.slow)); return new Response(JSON.stringify({ error: 'refused', line: 'Refused: made up for a test.' }), { status: 422 }); }
    const r = await f0(u, o); await new Promise((go) => setTimeout(go, window.slow)); return r; };` });
  await p.tab.navigate(`${f.d.origin}/?project=${project}&view=settings&at=permissions`);
  await p.wait(`return document.querySelector('.st-scope') && ${sw('share.speech')}?.disabled === false`);
  await p.wait("return document.querySelector('.st-detail')?.textContent.length > 0");
  await new Promise((r) => { setTimeout(r, 1200); });
  await p.ev(`window.slow = ${slow}`);
  return p;
}

test('three quick presses on three rows: each shows at once, no row moves, all three are saved, and it says for which film', { skip, timeout: 120000 }, async () => {
  const p = await permissions();
  const names = ['share.speech', 'share.frames', 'vlm.cloud'];
  assert.deepEqual([(await at(p, 'share.speech')).says, await p.ev("return document.querySelector('.st-scope-note').textContent")], [null, 'A choice made here replaces All Films for this film.']);
  const ys = await Promise.all(names.map(async (n) => (await at(p, n)).y));
  // How long after the press the switch stands turned: measured in the page.
  const ms = await p.ev(`const out = []; for (const n of ${JSON.stringify(names)}) { const t = performance.now(); document.querySelector('.st-row[data-row="' + n + '"] > .st-switch').click(); while (document.querySelector('.st-row[data-row="' + n + '"] > .st-switch').getAttribute('aria-checked') !== 'true') await new Promise(requestAnimationFrame); out.push(performance.now() - t); } return out;`);
  assert.ok(ms.every((x) => x < 100), `shown after ${ms.map(Math.round).join(', ')} ms`);
  await p.tab.send('Page.bringToFront');
  assert.equal(await p.wait("await new Promise((r) => setTimeout(r, 250)); const v = getComputedStyle(document.querySelector('.st-row[data-row=\"share.frames\"] .switch-sign'), '::after').translate; return v === '12px' && v", 3000), '12px', 'and its knob has gone over');
  for (const n of names) assert.deepEqual([(await at(p, n)).on, (await at(p, n)).going], [true, true]);
  assert.ok(!names.some((n) => held(n)), 'cut0 has none of them yet');
  assert.ok(!(await p.ev("return document.body.textContent.includes('Saved')")), 'and none is said to be saved');
  await new Promise((r) => { setTimeout(r, 700); });
  for (const n of names) assert.equal((await at(p, n)).says, 'Saving');
  await shot(p, 'permissions-saving');
  await waitFor(() => names.every((n) => held(n)), { timeoutMs: 30000 });
  await p.wait(`return [...document.querySelectorAll('.st-own.mark')].filter((e) => e.textContent === 'Saved').length === 3`);
  assert.deepEqual(await p.ev("const e = document.querySelector('.st-saved'); return [e.querySelector('.st-saved-text').textContent, e.querySelector('button').textContent]"), ['On for film', 'Undo']);
  await shot(p, 'permissions-saved');
  assert.deepEqual(await Promise.all(names.map(async (n) => (await at(p, n)).y)), ys, 'no row moved');
  assert.ok(!names.some((n) => held(n, OTHER)), 'the other film has none of them');
  // Undo, for the one in hand.
  await p.press('[data-undo]', 50);
  assert.equal((await at(p, 'vlm.cloud')).on, false);
  await waitFor(() => !held('vlm.cloud'), { timeoutMs: 30000 });
  assert.deepEqual([held('share.speech'), held('share.frames')], [true, true]);
  await p.wait("return document.querySelector('.st-saved-text')?.textContent === 'Undone. Off for film, as for All Films'");
  assert.deepEqual(p.errors, []);
  await p.tab.send('Page.close').catch(() => {});
});

test('a refusal goes back and says why; a second press while the first is on its way is about what stands there', { skip, timeout: 120000 }, async () => {
  const p = await permissions({ slow: 1500 });
  await p.ev("window.no = 'chat.pictures'");
  await p.ev(`${sw('chat.pictures')}.click(); ${sw('vision.faces')}.click();`);
  assert.deepEqual([(await at(p, 'chat.pictures')).on, (await at(p, 'vision.faces')).on], [true, true]);
  // The second row is pressed again: off is what he wants.
  await p.ev(`${sw('vision.faces')}.click()`);
  assert.equal((await at(p, 'vision.faces')).on, false);
  await p.wait(`return document.querySelector('.st-row[data-row="chat.pictures"] .st-own').textContent === 'Not Saved'`);
  assert.equal((await at(p, 'chat.pictures')).on, false);
  await p.ev("document.querySelector('.st-row[data-row=\"chat.pictures\"]').click()");
  assert.equal(await p.wait("return document.querySelector('.st-d-said')?.textContent"), 'Not changed. Made up for a test.');
  await shot(p, 'permissions-refused');
  await p.wait(`const e = ${sw('vision.faces')}; return e.getAttribute('aria-busy') !== 'true'`);
  assert.deepEqual([(await at(p, 'vision.faces')).on, held('vision.faces'), held('chat.pictures')], [false, false, false]);
  assert.deepEqual(p.errors, []);
  await p.tab.send('Page.close').catch(() => {});
});

test('for All Films it asks first where words, names or pictures leave, and only the tabs lead to another film', { skip, timeout: 120000 }, async () => {
  const p = await permissions({ slow: 1000 });
  await p.press('[data-scope=all]', 100);
  assert.equal((await at(p, 'share.private')).says, null);
  const y = (await at(p, 'chat.pictures')).y;
  await p.press('.st-row[data-row="share.private"] > .st-switch', 150);
  assert.deepEqual(await p.ev("return [...document.querySelectorAll('.st-ask p, .st-ask button')].map((e) => e.textContent)"), ['Turn on "Names and Notes" for All Films?', 'Agents can then read private words, names and notes. They leave this Mac. Opens 2 films.', 'Cancel', 'Turn On']);
  assert.deepEqual([(await at(p, 'share.private')).on, (await at(p, 'chat.pictures')).y], [false, y]);
  await shot(p, 'permissions-all-films');
  await p.key('Escape');
  assert.equal(await p.ev("return document.querySelector('.st-ask').hidden"), true);
  // What stays on this Mac is not asked.
  await p.press('.st-row[data-row="chat.pictures"] > .st-switch', 50);
  assert.equal((await at(p, 'chat.pictures')).on, true);
  // The scope is changed while that is on its way, and the switch of the film is its own.
  await p.press('[data-scope=film]', 50);
  assert.equal(await p.ev("return document.querySelector('.st-scope-btn.on').dataset.scope"), 'film');
  await waitFor(() => held('chat.pictures', OTHER), { timeoutMs: 20000 });
  assert.equal(held('share.private', OTHER), false);
  await p.press('[data-scope=all]', 100);
  await p.press('.st-row[data-row="share.private"] > .st-switch', 150);
  await p.press('[data-ask=yes]', 50);
  await waitFor(() => held('share.private', OTHER), { timeoutMs: 20000 });
  await p.wait("return document.querySelector('.st-saved-text')?.textContent === 'On for All Films'");
  // The tabs are the way to another film, and nothing beside them is.
  assert.deepEqual(await p.ev("return [document.querySelectorAll('.settings-page .tabs').length, document.querySelectorAll('.st-film-pick').length]"), [1, 0]);
  assert.deepEqual(p.errors, []);
  await p.tab.send('Page.close').catch(() => {});
});

test('until cut0 says what is set, a switch is neither on nor off and takes no press; on a phone nothing moves either, and the film is another one with one choice', { skip, timeout: 120000 }, async () => {
  const p = await permissions({ width: 375, height: 812, slow: 1200 });
  const y = (await at(p, 'presence.say')).y;
  await p.press('.st-row[data-row="agent.film_parts"] > .st-switch', 100);
  await waitFor(() => held('agent.film_parts'), { timeoutMs: 20000 });
  await p.wait("return document.querySelector('.st-done .st-saved-text')?.textContent === 'On for film'");
  assert.equal((await at(p, 'presence.say')).y, y);
  await shot(p, 'permissions-phone-saved');
  await p.ev("window.f1 = window.fetch; window.fetch = (u, o) => (String(u).startsWith('/api/board/state') && !window.came ? new Promise((go) => { (window.held ??= []).push(() => go(window.f1(u, o))); }) : window.f1(u, o)); window.come = () => { window.came = true; for (const go of window.held) go(); }; location.hash = '#/at/film/settings/permissions';");
  await p.wait(`return ${sw('share.speech')}?.disabled === true`);
  assert.equal((await at(p, 'share.speech')).says, 'Reading');
  await p.ev(`${sw('share.speech')}.click(); window.come();`);
  await p.wait(`return ${sw('share.speech')}?.disabled === false`);
  assert.equal((await at(p, 'share.speech')).on, held('share.speech'));
  // No tabs here: another film's settings, from beside the name at the top. Nothing of this one can be pressed meanwhile.
  await p.ev("const e = document.querySelector('.st-film-pick'); e.value = 'winter'; e.dispatchEvent(new Event('change'));");
  assert.deepEqual(await p.ev("return [document.querySelector('.st-rows').textContent, document.querySelectorAll('.st-switch').length]"), ['Opening Winter', 0]);
  await p.wait(`return document.querySelector('.st-scope-btn.on')?.textContent === 'Winter' && ${sw('share.speech')}?.disabled === false`, 40000);
  assert.equal((await at(p, 'share.speech')).says, null);
  assert.deepEqual(p.errors, []);
});
