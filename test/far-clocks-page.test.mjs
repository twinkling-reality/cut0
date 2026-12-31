// When a clip was filmed, on Footage in headless Chrome over the real daemon: what was put right is said under the clip with what it rests on, the person
// sets the time of one clip and sees before what it does to the others, and takes it back. CLOCK_SHOTS=<folder> keeps pictures, in light and dark.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { DAY, T0, putSeason, season } from './far-clocks-made.mjs';
import { startTestDaemon } from './helpers.mjs';
import { openPage, pause } from './next-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed'; const SHOTS = process.env.CLOCK_SHOTS ?? null;
let d; let chrome; let p; let mine;
before(async () => {
  if (skip) return; d = await startTestDaemon('far-clocks-page', { workFolders: false, claudeCode: false, fcpWatch: false, loadLimit: 1000 }); await d.ingest.stop();
  const clips = putSeason(d.store, 'film', season(5, [{ cam: 'Phone', clips: 4, zone: true }, { cam: 'GoPro', clips: 2, share: 0.3, off: (t) => 1931 * DAY + 5 * 3600 + (6.4 * (t - T0)) / DAY }], { days: 30 }), { zone: '+02:00' }); mine = clips.filter((c) => c.cam === 'GoPro').sort((a, b) => a.real - b.real); assert.equal(await d.clockWork.look('film'), mine.length);
  chrome = await launchChrome(); p = await openPage(chrome, `${d.origin}/`, { hash: '#code=none', pictures: false }); await p.tab.send('Network.setCookies', { cookies: [{ name: `cut0_session_${d.port}`, value: d.ownerSession, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Strict' }] });
});
after(async () => { await chrome?.close(); await d?.stop(); });
const size = (width, height, phone = false) => p.tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: phone ? 2 : 1, mobile: phone });
async function shot(name) { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); for (const value of ['light', 'dark']) { await p.tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] }); await pause(350); const { data } = await p.tab.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}-${value}.png`), Buffer.from(data, 'base64')); } await p.tab.send('Emulation.setEmulatedMedia', { features: [] }); }
const box = () => p.ev("return [...document.querySelectorAll('.lib-clock p')].map((e) => e.textContent);"); const press = (name) => p.press(`.lib-clock [data-act="${name}"]`, 200); const has = (text) => p.wait(`return document.querySelector('.lib-clock')?.textContent.includes(${JSON.stringify(text)});`, 20000);
const wall = (s) => new Date((s + 7200) * 1000).toISOString().slice(0, 19);

test('under the clip it says what was moved and on what that rests, and the time can be set, seen before it is saved, and taken back', { skip, timeout: 180000 }, async () => {
  await size(1380, 800); const c = mine[2]; await p.tab.navigate(`${d.origin}/?project=film&view=footage`); await p.wait(`return document.querySelector('[data-clip="${c.id}"]') ?? document.querySelector('.lib-cell');`, 30000);
  const cell = `.lib-cell[data-clip="${c.id}"]`; for (let i = 0; i < 20 && !(await p.ev(`return !!document.querySelector('${cell}');`)); i += 1) { await p.ev("document.querySelector('.lib-grid').scrollTop += 400;"); await pause(150); } await p.press(cell); await p.wait(`return document.querySelector('.lib-words').dataset.clip === '${c.id}';`);
  assert.equal((await box()).length, 0, 'the short words have only that it was corrected'); await p.wait("return /\\(Corrected\\)/.test(document.querySelector('.lib-facts')?.textContent);", 10000); await p.key('f'); await has('moved by'); let b = await box(); await shot('found');
  assert.equal(b[0], `GoPro \u00b7 ${mine.length} clips moved by 1,931 days and 5 hours`); assert.match(b[1], /heard the same|less sure/); assert.match(b[2], /^The camera wrote \d+ \w+ 2019, \d\d:\d\d\.$/);
  await press('Set Time'); await p.wait("return document.activeElement?.type === 'datetime-local';"); const now = await p.ev("return document.querySelector('.lib-clock input').value;"); assert.ok(Math.abs(Date.parse(`${now}Z`) - Date.parse(`${wall(c.real)}Z`)) < 5000, `${now} for ${wall(c.real)}`);
  await p.ev(`const f = document.querySelector('.lib-clock input'); f.value = '${wall(c.real + DAY)}'; f.dispatchEvent(new Event('input', { bubbles: true }));`); await has('clips move by 1,932 days'); await shot('typed'); await press('Save'); await has('You said'); b = await box(); assert.match(b[0], /moved by 1,932 days/); await shot('said');
  await p.wait(`return document.querySelector('.lib-words').dataset.clip === '${c.id}';`); await pause(1500); assert.equal(await p.ev("return document.querySelector('.lib-words').dataset.clip;"), c.id, 'the same clip stays in hand while the list is laid by the new times');
  await press('Take Back'); await has('1,931 days'); await press('Keep Camera Time'); await has('You kept the time GoPro wrote.'); await shot('kept'); await press('Take Back'); await has('1,931 days');
  await size(390, 844, true); await pause(500); const wide = await p.ev("return [document.documentElement.scrollWidth, !!document.querySelector('.lib-clock')];"); assert.deepEqual(wide, [390, true]); await shot('phone');
});
