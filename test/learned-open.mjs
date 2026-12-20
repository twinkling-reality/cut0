// Learned open in headless Chrome on the stand-in daemon of techniques-made.mjs, for the tests of its page.
// CUT0_LEARNED_SHOTS names a folder for the shots; CUT0_LEARNED_SCALE is how sharp they are.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { madeTechniques, serveTechniques } from './techniques-made.mjs';

export const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
export const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const SHOTS = process.env.CUT0_LEARNED_SHOTS ?? null;
const KEYS = { 1: ['1', 49, 'Digit1'], 2: ['2', 50, 'Digit2'], enter: ['Enter', 13, 'Enter'], space: [' ', 32, 'Space'], esc: ['Escape', 27, 'Escape'], right: ['ArrowRight', 39, 'ArrowRight'], left: ['ArrowLeft', 37, 'ArrowLeft'] };

// The page on `learned` (techniques-made.mjs), at a path; what `run` is given of it.
export async function page(learned, query, run, { width = 1440, height = 900 } = {}) {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-learned-clip-')));
  const d = await serveTechniques(madeTechniques(), { clipDir, learned });
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab();
    const errors = [];
    tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    tab.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
    await tab.send('Runtime.enable');
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: Number(process.env.CUT0_LEARNED_SCALE ?? 1), mobile: false });
    // What played: [which side, from and to a second of the movie], each time one ran.
    await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.ran = []; (function look() { const all = [...document.querySelectorAll('.ln-side')]; const i = all.findIndex((s) => s.classList.contains('plays')); const v = all[i]?.querySelector('video');
      const last = window.ran.at(-1); if (v && !v.paused && !v.seeking) { if (last && last.open && last.i === i) Object.assign(last, { to: v.currentTime, end: performance.now() }); else { if (last) last.open = false; window.ran.push({ i, from: v.currentTime, to: v.currentTime, at: performance.now(), end: performance.now(), open: true }); } } else if (last) last.open = false; requestAnimationFrame(look); })();` });
    await tab.navigate(`${d.url}${query}`);
    const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
    const wait = async (js, ms = 20000) => {
      for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
      throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}; ${await ev("return document.querySelector('.learned')?.innerText;")}`);
    };
    const key = async (k) => { const [kk, vk, code] = KEYS[k]; for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: kk, code, windowsVirtualKeyCode: vk, ...(kk.length === 1 && type === 'keyDown' ? { text: kk } : {}) }); await pause(150); };
    const press = async (sel) => {
      const at = await ev(`const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2];`);
      for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
      await pause(150);
    };
    const shot = async (name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); const { data } = await tab.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64')); };
    await run({ d, ev, wait, key, press, shot, errors, ran: () => ev('return window.ran;'), words: () => ev("return document.querySelector('.learned').innerText;") });
    assert.deepEqual(errors, [], 'nothing on the console');
    assert.deepEqual(d.refused, [], 'no read is refused');
  } finally { await chrome.close(); await d.close(); fs.rmSync(clipDir, { recursive: true, force: true }); }
}
export const READY = "return [...document.querySelectorAll('.ln-video')].length && [...document.querySelectorAll('.ln-video')].every((v) => v.readyState >= 2);";
