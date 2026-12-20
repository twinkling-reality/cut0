// Motion and hover (src/board/motion.js) in headless Chrome on stand-in daemons with a made-up film
// and a made-up Library. Every move the page starts is recorded (Element.animate and CSS
// transitions). At load only the film line draws on. An arrow press starts nothing. A part chosen
// with the pointer: the brackets travel (260 ms), the fork draws on and the versions row comes in
// (180 ms); a version chosen with the pointer: the brackets travel. The pointer over a part, a
// version, a clip or a moment shows the brackets (or the moment's underline) at low strength; a
// pressed picture or command scales to 0.97; a command's key cap changes fill in 200 ms. Play grows
// out of the chosen picture and goes back into it. L and Escape cross-fade the Library over the
// film (180 ms), the frame still; a Library picture fades in (140 ms). Only transform, opacity and a
// line's stroke move; nothing done often takes 300 ms or more; nothing transitions width, height,
// top or left. With Reduce motion none of it moves at all. Nothing here reaches a model or the
// network. Set CUT0_CLEAN_SHOTS to a folder for the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { realFilm, PICS } from './canvas-clean-real.mjs';
import { serveReal, stillsFrom } from './canvas-clean-made.mjs';
import { madeLibrary, serveLibrary } from './library-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_CLEAN_SHOTS ?? null;
const KEYS = { ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39], ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ' ': [' ', 32, 'Space'], Escape: ['Escape', 27], l: ['l', 76, 'KeyL'] };

// Every move the page starts, kept in window.__moves: what moved, which properties, how long.
const RECORD = `(() => {
  window.__moves = [];
  const was = Element.prototype.animate;
  Element.prototype.animate = function (frames, opts) {
    const keys = new Set();
    for (const f of [].concat(frames)) for (const k of Object.keys(f)) if (!['offset', 'easing', 'composite'].includes(k)) keys.add(k);
    const o = typeof opts === 'number' ? { duration: opts } : opts ?? {};
    window.__moves.push({ cls: this.getAttribute('class') ?? this.tagName, keys: [...keys], duration: o.duration ?? 0, delay: o.delay ?? 0 });
    return was.call(this, frames, opts);
  };
  addEventListener('transitionstart', (e) => {
    const cs = getComputedStyle(e.target);
    const props = cs.transitionProperty.split(',').map((s) => s.trim());
    const durs = cs.transitionDuration.split(',').map((s) => parseFloat(s) * 1000);
    const i = Math.max(0, props.indexOf(e.propertyName));
    window.__moves.push({ cls: e.target.getAttribute?.('class') ?? '', keys: [e.propertyName], duration: durs[i] ?? durs[0], css: true });
  }, true);
})();`;
// Moves running now, the drawing-on of a line being built (its own loop, at rest) aside.
const RUNNING = "return document.getAnimations().filter((a) => !a.effect?.target?.classList?.contains('building')).length";
// Any element with a transition on width, height, top or left (or on everything).
const SIZED = `return [...document.querySelectorAll('*')].flatMap((e) => {
  const cs = getComputedStyle(e);
  const durs = cs.transitionDuration.split(',').map((s) => parseFloat(s));
  return cs.transitionProperty.split(',').map((s) => s.trim()).filter((p, i) => (durs[i] ?? durs[0]) > 0 && ['width', 'height', 'top', 'left', 'all'].includes(p)).map((p) => (e.getAttribute('class') ?? e.tagName) + ' ' + p);
});`;

async function open(chrome, url, { width, height, calm = false, pics = true }) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  if (calm) await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORD });
  if (pics) await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: stillsFrom(PICS) });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 15000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const key = async (k, settle = 150) => {
    const [kk, vk, code] = KEYS[k];
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk, ...(kk.length === 1 ? { text: kk } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  const move = (x, y) => tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
  const down = (x, y) => tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  const up = (x, y) => tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  const click = async (x, y) => { await move(x, y); await down(x, y); await up(x, y); };
  const centre = async (sel) => ev(`const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
  const moves = () => ev('const m = window.__moves; window.__moves = []; return m;');
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  return { tab, errors, ev, wait, key, move, down, up, click, centre, moves, shot, close: () => tab.send('Page.close').catch(() => {}) };
}

const ALLOWED = new Set(['transform', 'opacity', 'strokeDashoffset', 'strokeDasharray', 'background-color', 'color']);
const has = (ms, re, key) => ms.filter((m) => re.test(m.cls) && (!key || m.keys.includes(key)));
// Each move: only transform, opacity, a line's stroke, or a fill or colour; under 300 ms unless it
// is the film line at load.
function fair(ms, label) {
  for (const m of ms) {
    assert.ok(m.keys.every((k) => ALLOWED.has(k)), `${label}: ${m.cls} moves only transform, opacity or a stroke (${m.keys})`);
    if (!/\bjoin\b/.test(m.cls)) assert.ok(m.duration < 300, `${label}: ${m.cls} takes under 300 ms (${m.duration})`);
  }
}

test('motion and hover: the pointer moves things, the arrows do not, Reduce motion stops all of it', { skip, timeout: 900000 }, async () => {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-motion-clip-')));
  const film = await serveReal(realFilm({ six: true }), { clip: path.join(clipDir, 'c1.mp4') });
  const library = await serveLibrary(madeLibrary(), { clipDir });
  const chrome = await launchChrome();
  const report = [];
  try {
    for (const [w, h] of [[1380, 800], [1100, 700]]) {
      const size = `${w} by ${h}`;
      const sz = `${w}x${h}`;
      // ---- The film ----
      const p = await open(chrome, `${film.url}#code=made-up`, { width: w, height: h });
      await p.wait("return document.querySelectorAll('.chapters .card .item img').length >= 3");
      await p.wait(RUNNING.replace('return ', 'return !'), 5000);
      const order = (await p.ev("return document.querySelector('main').dataset.parts;")).split(' ');
      const atLoad = await p.moves();
      assert.deepEqual(atLoad.map((m) => m.cls), [], `${size}: the film stands there at once, nothing moves on load`);
      assert.deepEqual(await p.ev(SIZED), [], `${size}: nothing transitions width, height, top or left`);

      // An arrow press starts no move.
      await p.key('ArrowRight', 400);
      assert.equal(await p.ev("return document.querySelector('main').dataset.chosen;"), '1', `${size}: the arrow chose the next part`);
      assert.deepEqual((await p.moves()).map((m) => m.cls), [], `${size}: an arrow press starts no move`);
      // What opens and plays, and what moves with it, is in film-cards-3. A command under the pointer: its key cap
      // changes fill in 200 ms.
      const [cx, cy] = await p.centre('.chapter-fixed .frame-commands .frame-command');
      await p.move(cx, cy);
      await pause(300);
      const cap = has(await p.moves(), /frame-key/, 'background-color');
      assert.ok(cap.length && cap[0].duration === 200, `${size}: a key cap changes fill in 200 ms`);
      if (w === 1380) report.push(`key cap fill and word colour under the pointer: ${cap[0].duration} ms`);
      await p.move(5, h / 2);
      await pause(250);
      assert.deepEqual(await p.ev(SIZED), [], `${size}: nothing transitions width, height, top or left, after all that`);
      assert.deepEqual(p.errors, [], `${size}: no page errors on the film`);
      await p.close();

      // ---- The Library ----
      const q = await open(chrome, `${library.url}#code=made-up`, { width: w, height: h, pics: false });
      await q.wait("return document.querySelectorAll('.chapters .item').length >= 1");
      await pause(900);
      await q.moves();
      const frameAt = () => q.ev("const s = document.querySelector('body > .library:not(.leaving)') ?? document.getElementById('board'); const r = s.querySelector('.frame-line').getBoundingClientRect(); const c = s.querySelector('.frame-commands').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.left), Math.round(c.top), Math.round(c.right)];");
      const frameFilm = await frameAt();
      await q.key('l', 60);
      await q.shot(`${sz}-6-library-crossfade`);
      await q.wait("return document.querySelectorAll('.lib-cell img').length >= 6");
      await pause(500);
      const opened = await q.moves();
      const fadeIn = has(opened, /^library$/, 'opacity');
      assert.ok(fadeIn.length === 1 && fadeIn[0].duration === 180, `${size}: the Library cross-fades in over the film in 180 ms`);
      assert.deepEqual(await frameAt(), frameFilm, `${size}: the frame stays still`);
      const pics = has(opened, /lib-img/, 'opacity');
      assert.ok(pics.length >= 6 && pics.every((m) => m.duration === 140), `${size}: the clips' pictures fade in as they arrive (${pics.length})`);
      fair(opened, `${size}, the Library`);
      if (w === 1380) report.push(`film and Library cross-fade (L, Esc): ${fadeIn[0].duration} ms`, `Library picture fades in when it arrives: ${pics[0].duration} ms`);
      // The pointer over a clip not in hand, and over a moment not chosen.
      const [lx, ly] = await q.centre('.lib-cell:not(.chosen) .lib-pic');
      await q.move(lx, ly);
      await pause(100);
      assert.equal(await q.ev("const e = [...document.querySelectorAll('.lib-cell:not(.chosen)')].find((c) => c.matches(':hover')); return e ? getComputedStyle(e.querySelector('.lib-pic'), '::after').opacity : null;"), '0.3', `${size}: the brackets at low strength over a clip`);
      assert.equal(await q.ev("return getComputedStyle(document.querySelector('.lib-cell:hover')).cursor;"), 'pointer', `${size}: the pointer cursor over a clip`);
      await q.shot(`${sz}-7-hover-clip`);
      await q.down(lx, ly);
      await pause(200);
      assert.match(await q.ev("return getComputedStyle(document.querySelector('.lib-cell:hover .lib-pic')).transform;"), /^matrix\(0\.97,/, `${size}: a pressed clip gives a little`);
      await q.up(lx, ly);
      await q.wait("const m = [...document.querySelectorAll('.lib-moment')]; return m.length > 1 && m.every((e) => e.querySelector('img'));", 20000).catch(() => null);
      const moment = await q.centre('.lib-moment:not(.on)');
      if (moment) {
        await q.move(...moment);
        await pause(100);
        assert.equal(await q.ev("const e = document.querySelector('.lib-moment:not(.on):hover'); return e ? getComputedStyle(e, '::after').opacity : null;"), '0.3', `${size}: the underline at low strength over a moment`);
      }
      assert.deepEqual(await q.ev(SIZED), [], `${size}: nothing in the Library transitions width, height, top or left`);
      await q.moves();
      await q.key('ArrowRight', 300);
      assert.deepEqual((await q.moves()).filter((m) => !/lib-img/.test(m.cls)).map((m) => m.cls), [], `${size}: an arrow in the Library starts no move (a picture arriving aside)`);
      await q.key('Escape', 60);
      await q.shot(`${sz}-8-film-crossfade`);
      await q.wait("return !document.querySelector('body > .library')", 3000);
      const closed = has(await q.moves(), /library/, 'opacity');
      assert.ok(closed.length === 1 && closed[0].duration === 180, `${size}: the Library cross-fades off the film in 180 ms`);
      assert.deepEqual(await frameAt(), frameFilm, `${size}: the frame still after`);
      assert.deepEqual(q.errors, [], `${size}: no page errors in the Library`);
      await q.close();

      // ---- Reduce motion: none of it ----
      const c = await open(chrome, `${film.url}#code=made-up`, { width: w, height: h, calm: true });
      await c.wait("return document.querySelectorAll('.chapters .card .item img').length >= 3");
      await pause(400);
      await c.key('ArrowRight', 200);
      const [kx, ky] = await c.centre('.chapter-fixed .frame-commands .frame-command');
      await c.move(kx, ky);
      await pause(200);
      assert.deepEqual(await c.moves(), [], `${size}, calm: nothing moved, from load to here`);
      assert.equal(await c.ev(RUNNING), 0, `${size}, calm: nothing running`);
      await c.close();
      const cl = await open(chrome, `${library.url}#code=made-up`, { width: w, height: h, calm: true, pics: false });
      await cl.wait("return document.querySelectorAll('.chapters .item').length >= 1");
      await pause(400);
      await cl.key('l', 200);
      await cl.wait("return document.querySelectorAll('.lib-cell img').length >= 6");
      const [mx, my] = await cl.centre('.lib-cell:not(.chosen) .lib-pic');
      await cl.move(mx, my);
      await cl.down(mx, my);
      await pause(150);
      assert.equal(await cl.ev("return getComputedStyle(document.querySelector('.lib-cell:hover .lib-pic')).transform;"), 'none', `${size}, calm: no press scale in the Library`);
      await cl.up(mx, my);
      await cl.key('Escape', 0);
      assert.ok(!(await cl.ev("return document.querySelector('body > .library');")), `${size}, calm: the Library goes at once`);
      assert.deepEqual(await cl.moves(), [], `${size}, calm: nothing moved in the Library`);
      await cl.close();
    }
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'moves.txt'), `${report.join('\n')}\n`);
  } finally {
    await chrome.close();
    await film.close();
    await library.close();
  }
});
