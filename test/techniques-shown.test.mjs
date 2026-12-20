// The techniques of a version where the screen already has a place for them, in headless Chrome on a
// stand-in daemon with made-up films: among the facts of a shot in the storyboard (src/board/shots.js),
// among the facts of a part on the film (chapters.js), where what only an agent says is marked as that;
// and an ask made while a version plays or is paused, which keeps where it stood (app.js).
// Set CUT0_TECHNIQUES_SHOTS to a folder for the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { realFilm, PICS } from './canvas-clean-real.mjs';
import { serveReal, stillsFrom } from './canvas-clean-made.mjs';
import { openPage, serveShots, madeShots } from './shots-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_TECHNIQUES_SHOTS ?? null;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const found = (concept, label, shot, line, more = {}) => ({ concept, label, measured: true, shot, at_s: 0, numbers: {}, line, ...more });
const FACTS = "return Object.fromEntries([...document.querySelectorAll('.sv-rows dd')].map((d) => [d.previousSibling.textContent, d.textContent]));";
const CUT = "return [...document.querySelectorAll('.sv-words, .sv-rows dd')].filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.textContent);";

test('a shot says the technique cut0 found on it, what it does there, and how the version before had it', { skip, timeout: 600000 }, async () => {
  const shots = madeShots();
  const song = shots['version=arrival-song'];
  song[0].techniques = [found('j-cut', 'J-cut', 1, 'The sound comes in 12 frames before the picture.'), found('hold', 'Hold', 1, 'It stays 6 s; the longest of the 4 shots around it stays 2.1 s.'), found('slow-motion', 'Slow motion', 1, 'It plays at 50 percent of its speed.')];
  song[3].techniques = [found('hold', 'Hold', 4, 'It stays 6 s; the longest of the 4 shots around it stays 2.1 s.')];
  song[5].techniques = [found('l-cut', 'L-cut', 6, 'The sound of the shot before goes on for 14 frames under this one.', { play_from_s: 1 })];
  song.top.techniques_changed = { against: 'b900', changes: [
    { concept: 'j-cut', label: 'J-cut', shot: 1, was: 1, before: false, now: true, line: 'The sound comes in 12 frames before the picture. The version before had them together.' },
    { concept: 'dissolve', label: 'Dissolve', shot: 2, was: 2, before: true, now: false, line: 'A plain cut. The version before had a dissolve of 12 frames.' },
  ] };
  const clips = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-techniques-clip-')));
  const d = await serveShots({ shots, movie: path.join(clips, 'c1.mp4') });
  const chrome = await launchChrome();
  try {
    for (const [width, height] of [[1380, 800], [1100, 700]]) {
      const size = `${width} by ${height}`;
      const p = await openPage(chrome, `${d.url}shots-test.html#arrival-song`, { width, height }, SHOTS);
      await p.wait("return document.querySelectorAll('.sv-tile img').length >= 4");
      await p.key('right');
      await p.wait("return document.querySelector('.sv-rows dd[data-row=technique]')");
      let facts = await p.ev(FACTS);
      assert.equal(facts.Technique, 'J-cut The sound comes in 12 frames before the picture. The version before had them together.', size);
      // Its name stands under its picture, found with no press; one on a shot he has not in hand too.
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.sv-tile')].slice(0, 4).map((e) => e.querySelector('.sv-tile-at').textContent);"), ['0:00.0 J-cut', '0:00.5', '0:01.0', '0:01.5 Hold'], size);
      // Then what else it found, where eight facts leave room, and last what only its agent says, as its word.
      const also = await p.ev("return [...document.querySelectorAll('.sv-rows dt')].filter((e) => e.textContent === 'Also').map((e) => [e.nextElementSibling.dataset.row, e.nextElementSibling.textContent]);");
      assert.deepEqual(also.filter(([row]) => row !== 'also'), [['agent-technique', `${song[0].method}, its agent says`]], size);
      assert.ok(Object.keys(facts).length <= 8, `${size}: eight facts at most (${Object.keys(facts)})`);
      for (const [row, words] of also) if (row === 'also') assert.equal(words, 'Hold It stays 6 s; the longest of the 4 shots around it stays 2.1 s.');
      assert.deepEqual(await p.ev(CUT), [], `${size}: nothing is cut off`);
      await p.shot(`${width}-shot-technique`);
      // One the version before had, and this one has not.
      await p.key('right');
      await p.wait("return document.querySelector('.sv-rows dd[data-row=technique]')?.textContent.startsWith('No')");
      facts = await p.ev(FACTS);
      assert.equal(facts.Technique, 'No Dissolve now A plain cut. The version before had a dissolve of 12 frames.', size);
      await p.shot(`${width}-shot-technique-gone`);
      // A shot cut0 found none on has its agent's word alone, as that, and the rest of its facts as before.
      await p.key('right');
      await pause(300);
      facts = await p.ev(FACTS);
      assert.deepEqual([facts.Technique, 'Also' in facts], [`${song[2].method}, its agent says`, false], size);
      // Played, a shot whose technique is at its cut starts where the engine says, inside the shot before,
      // and stays the one in hand until its own picture comes; the next one takes over after it.
      for (let i = 0; i < 3; i++) await p.key('right');
      await p.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '5'");
      await p.ev("window.seen = []; const look = () => { const v = document.querySelector('.sv-large video'); if (v && !v.paused) window.seen.push([v.currentTime, Number(document.querySelector('.sv-tile.chosen').dataset.i)]); window.looks = requestAnimationFrame(look); }; look();");
      await p.key('space');
      await p.wait("return window.seen.some(([t]) => t > 3.1)", 15000);
      await p.key('space');
      const seen = await p.ev('cancelAnimationFrame(window.looks); return window.seen;');
      assert.ok(seen[0][0] >= 0.99 && seen[0][0] < 1.6, `${size}: starts at ${seen[0][0]}`);
      assert.deepEqual([...new Set(seen.filter(([t]) => t < 2.45).map(([, i]) => i))], [5], `${size}: the shot in hand stays in hand`);
      assert.ok(seen.some(([t, i]) => t > 2.55 && t < 2.95 && i === 5), size);
      assert.ok(seen.some(([t, i]) => t > 3.05 && i === 6), `${size}: then the next one`);
      // Standing still, a shot is shown at its own start, and played from before its cut.
      await p.key('left');
      await p.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '5'");
      await pause(200);
      const still = await p.ev("const v = document.querySelector('.sv-large video'); return [v.paused, v.currentTime];");
      assert.ok(still[0] && Math.abs(still[1] - 2.501) < 0.01, `${size}: stands at ${still}`);
      await p.key('space');
      await p.wait("const v = document.querySelector('.sv-large video'); return !v.paused && v.currentTime > 1 && v.currentTime < 2.4");
      assert.equal(await p.ev("return document.querySelector('.sv-tile.chosen').dataset.i;"), '5', size);
      assert.deepEqual(p.errors, [], size);
      await p.close();
    }
  } finally { await chrome.close(); await d.close(); }
});

const KEYS = { R: ['ArrowRight', 'ArrowRight', 39], L: ['ArrowLeft', 'ArrowLeft', 37], S: [' ', 'Space', 32], '/': ['/', 'Slash', 191], Enter: ['Enter', 'Enter', 13], Escape: ['Escape', 'Escape', 27] };
async function film(chrome, url, width, height) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: stillsFrom(PICS) });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 20000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const key = async (k, settle = 200) => {
    const [kk, code, vk] = KEYS[k];
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code, windowsVirtualKeyCode: vk, ...(kk.length === 1 ? { text: kk } : kk === 'Enter' ? { text: '\r' } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${width}-${name}.png`), Buffer.from(data, 'base64'));
  };
  await wait("return document.querySelectorAll('.chapters .item img').length >= 3");
  const toPart = async (id) => {
    const i = (await ev("return document.querySelector('main').dataset.parts;")).split(' ').indexOf(id);
    const now = Number(await ev("return document.querySelector('main').dataset.chosen ?? 0;"));
    for (let k = 0; k < Math.abs(i - now); k++) await key(i > now ? 'R' : 'L', 120);
    await wait(`return document.querySelector('main').dataset.chosen === '${i}'`);
    await pause(400);
  };
  return { tab, errors, ev, wait, key, shot, toPart };
}

test('the film: a part\'s techniques, found ones first; and an ask made on a paused version says where it stood', { skip, timeout: 600000 }, async () => {
  const media = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-techniques-clip-')));
  const methods = [{ concept: 'reaction-shot', label: 'Reaction shot', measured: false }, { concept: 'j-cut', label: 'J-cut', measured: true, count: 2, first: { shot: 3, line: 'The sound comes in 12 frames before the picture.' } }, { concept: 'hold', label: 'Hold', measured: true, source: 'measured', count: 1, first: { shot: 5, line: 'It stays 6 s.' } }];
  const d = await serveReal(realFilm(), { clip: path.join(media, 'c1.mp4'), answers: { '/api/board/explain': { project: { id: 'film' }, film: { arc: [{ id: 'p5', methods }] } } } });
  const chrome = await launchChrome();
  try {
    for (const [w, h] of [[1380, 800], [1100, 700]]) {
      const size = `${w} by ${h}`;
      const p = await film(chrome, `${d.url}#code=made-up`, w, h);
      await p.toPart('p5');
      await p.key('Enter', 900);
      await p.wait("return document.querySelector('.film-known [data-row=\"Technique\"]')");
      assert.equal(await p.ev("return document.querySelector('.film-known [data-row=\"Technique\"] dd').textContent;"), 'J-cut, Hold', `${size}: those cut0 found`);
      await p.shot('film-method');

      // It plays, stands still, and he asks: the panel says the place, and the ask carries it.
      await p.key('S', 300);
      await p.wait("const v = document.querySelector('.film-player video'); return v && v.currentTime > 1.1");
      await p.key('S', 300);
      const t = await p.ev("return document.querySelector('.film-player video').currentTime;");
      const before = d.acts.length;
      await p.key('/', 500);
      const place = await p.ev("return document.querySelector('.ask-head-name').textContent;");
      assert.match(place, / at 0:0\d$/, size);
      assert.ok(place.endsWith(`0:0${Math.floor(t)}`), `${size}: ${place} for ${t}`);
      await p.tab.send('Input.insertText', { text: 'J-cut here' });
      await p.shot('film-ask-at');
      await p.key('Enter', 500);
      // No chat is there to answer, so cut0's own agent is asked.
      const asked = (from) => d.acts.slice(from).map((o) => o.run).find((o) => o?.mode === 'ask');
      const ask = asked(before);
      assert.equal(ask.text, 'J-cut here', size);
      assert.ok(Math.abs(ask.at.s - t) < 0.2, `${size}: ${ask.at.s} for ${t}`);
      await p.key('Escape', 300);

      // With nothing playing, an ask is about the part, as before.
      const then = d.acts.length;
      await p.key('/', 500);
      assert.doesNotMatch(await p.ev("return document.querySelector('.ask-head-name').textContent;"), / at \d/, size);
      await p.tab.send('Input.insertText', { text: 'Is there a wider one?' });
      await p.key('Enter', 500);
      assert.equal('at' in asked(then), false, size);
      assert.deepEqual(p.errors, [], size);
      await p.tab.send('Page.close').catch(() => {});
    }
  } finally { await chrome.close(); await d.close(); }
});
