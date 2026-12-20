// The Library's large picture plays and pauses on a press, and its Play, always there, says Pause while it plays
// (src/board/library.js), in headless Chrome on the Library's stand-in with made-up clips and one short made-up movie.
// Skipped with a reason when Chrome is not installed, or with CUT0_TEST_CHROME=0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChrome, CHROME } from './cdp.mjs';
import { tmpDir } from './helpers.mjs';
import { madeLibrary, serveLibrary } from './library-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SEEN = `const v = document.querySelector('.lib-large video'); const b = document.querySelector('.lib-large .picture-play'); const r = (e) => e && e.getBoundingClientRect();
  const [pic, at] = [r(document.querySelector('.lib-large')), r(b)];
  return { play: b?.textContent ?? null, video: !!v, t: v?.currentTime ?? null, paused: v?.paused ?? null, corner: at && pic ? [Math.round(at.left - pic.left), Math.round(pic.bottom - at.bottom)] : null };`;
// How the Ask button and the Play look, as the page draws them.
const LOOK = `const keys = ['backgroundColor', 'height', 'borderTopLeftRadius', 'boxShadow', 'fontSize', 'fontWeight', 'paddingLeft', 'paddingRight', 'color', 'letterSpacing'];
  return ['.library .place-button', '.lib-large .picture-play'].map((s) => { const e = document.querySelector(s); return e && Object.fromEntries(keys.map((k) => [k, getComputedStyle(e)[k]])); });`;

test('a press on the Library\'s large picture plays and pauses it; its Play is always there and says Pause while it plays', { skip, timeout: 120000 }, async () => {
  const clipDir = tmpDir('play-3-clip');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(clipDir, 'c1.mp4')]);
  const d = await serveLibrary(madeLibrary(), { clipDir });
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab();
    const errors = [];
    tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 800, deviceScaleFactor: 1, mobile: false });
    await tab.navigate(`${d.url}#code=made-up`);
    const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
    const wait = async (js, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { const v = await ev(js).catch(() => null); if (v) return v; } throw new Error(`timed out waiting for: ${js}; ${errors.join(' | ')}`); };
    const seen = () => ev(SEEN);
    // A press at a share of the width and height of what a selector names.
    const press = async (selector, fx = 0.5, fy = 0.5) => {
      const [x, y] = await ev(`const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.left + r.width * ${fx}, r.top + r.height * ${fy}];`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      await pause(400);
    };
    for (let i = 0; i < 5; i++) {
      await pause(800);
      await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'l', code: 'KeyL', windowsVirtualKeyCode: 76, text: 'l' });
      await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'l', code: 'KeyL', windowsVirtualKeyCode: 76 });
      if (await wait("return !!document.querySelector('.library')", 3000).catch(() => false)) break;
    }
    await wait("return document.querySelector('.lib-large img') && document.querySelector('.lib-rows dd')");
    let s = await seen();
    assert.deepEqual([s.play, s.video, s.corner], ['Play', false, [12, 12]], 'at rest: Play at the picture\'s lower left, inside it');
    const [ask, play] = await ev(LOOK);
    assert.ok(ask && ask.height === '28px' && ask.backgroundColor === 'rgb(255, 255, 255)' && ask.boxShadow !== 'none', `the Ask button, as it is: ${JSON.stringify(ask)}`);
    assert.deepEqual(play, ask, 'the Play looks as the Ask button does');
    // The picture itself, away from its Play.
    await press('.lib-large', 0.75, 0.3);
    s = await wait(`const s = (() => { ${SEEN} })(); return s.t > 0.3 && s;`);
    assert.deepEqual([s.play, s.paused], ['Pause', false], 'a press on the picture plays it');
    await press('.lib-large', 0.75, 0.3);
    s = await seen();
    assert.deepEqual([s.play, s.paused], ['Play', true], 'and again stands it still');
    const t = s.t;
    await press('.lib-large .picture-play');
    s = await wait(`const s = (() => { ${SEEN} })(); return s.t > ${t + 0.3} && s;`);
    assert.deepEqual([s.play, s.paused], ['Pause', false], 'its Play goes on from there');
    await press('.lib-large .picture-play');
    s = await seen();
    assert.deepEqual([s.play, s.paused], ['Play', true], 'its Pause stands it still');
    assert.deepEqual(errors, []);
  } finally { await chrome.close(); await d.close(); }
});
