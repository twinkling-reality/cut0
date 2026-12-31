// A damaged clip on Footage (src/board/library.js), in headless Chrome on a made-up library: its picture says so before what it is called,
// and its facts say what cannot be read of it and what puts it right. Skipped with a reason when Chrome is not installed, or with CUT0_TEST_CHROME=0.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { madeLibrary, serveLibrary } from './library-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
let chrome = null; let d = null;
after(async () => { await chrome?.close(); await d?.close(); });

test('a damaged clip says so on its picture, and what of it is gone in its facts', { skip, timeout: 120000 }, async () => {
  chrome = await launchChrome(); const lib = madeLibrary(); d = await serveLibrary(lib);
  lib.clips[1].damaged = { all: 'picture' }; lib.clips[2].damaged = { spans: [[2.8, 6]], lost_s: 3.2, of_s: 6 };
  for (const [w, h] of [[1380, 900], [390, 844]]) {
    const tab = await chrome.tab(); const errors = []; tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description));
    await tab.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 }); await tab.navigate(`${d.url}?view=footage`);
    const wait = async (js) => { for (const t = Date.now(); Date.now() - t < 20000;) { const v = await tab.evaluate(js).catch(() => null); if (v) return v; await new Promise((r) => setTimeout(r, 60)); } throw new Error(`timed out: ${js}; ${errors.join(' | ')}`); };
    const cell = (i) => `document.querySelector('.lib-cell[data-clip="${lib.clips[i].id}"]')`;
    for (const [i, says] of [[1, 'The file is damaged: no picture can be read. Fetch the file again and put it in its place.'], [2, 'The file is damaged: no picture from 0:03 to 0:06. Fetch the file again and put it in its place.']]) {
      await wait(`${cell(i)}?.textContent.includes('File Damaged')`);
      await wait(`(${cell(i)}.click(), true)`);
      assert.equal(await wait(`document.querySelector('.lib-facts [data-row=damaged]')?.textContent.replaceAll('\\u00a0', ' ').includes(${JSON.stringify(says.slice(0, 45))}) && document.querySelector('.lib-facts [data-row=damaged]').textContent.replaceAll('\\u00a0', ' ')`), says);
      if (process.env.SHOT) fs.writeFileSync(`${process.env.SHOT}-${w}-${i}.png`, Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      if (w < 600) break;
    }
    assert.ok(!(await wait(`${cell(3)}.textContent || 'none'`)).includes('Damaged')); assert.deepEqual(errors, []);
  }
});
