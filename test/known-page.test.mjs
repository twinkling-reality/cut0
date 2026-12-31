// How well the footage is known, on Footage (src/board/library.js), in headless Chrome on a made-up library: the four counts under the field,
// each with its name and what it is out of, and never one for all; how many clips nobody listened to beside them; for the clip in hand its own
// four marks and, beside a line whose words are not sure, that. At the width of a desk, a small window and a phone, over nothing else.
// Skipped with a reason when Chrome is not installed, or with CUT0_TEST_CHROME=0.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { madeLibrary, serveLibrary } from './library-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let chrome = null; const closing = [];
after(async () => { await chrome?.close(); for (const c of closing) await c(); });

async function footage(url, width, height) {
  const tab = await chrome.tab(); const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await tab.navigate(`${url}?view=footage`);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await ev(js).catch(() => null); if (v) return v; await pause(60); } throw new Error(`timed out: ${js}; ${errors.join(' | ')}`); };
  return { tab, ev, wait, errors };
}

test('Footage has the four counts under the field, and the clip in hand its own four', { skip, timeout: 120000 }, async () => {
  chrome = await launchChrome();
  const lib = madeLibrary(); const d = await serveLibrary(lib); closing.push(() => d.close());
  const talks = lib.clips.slice(0, 24).find((c) => c.has.includes('speech.text') && lib.records.get(c.id).obs.filter((o) => o.name === 'speech.text').length > 2); const rec = lib.records.get(talks.id);
  rec.known = { stills: true, motion: 'partly', words: 'unsure', lines: 3, unsure: 2, person: false };
  const said = rec.obs.filter((o) => o.name === 'speech.text').sort((a, b) => (a.about?.in_s ?? 0) - (b.about?.in_s ?? 0)); said[0].unsure = 'both recognisers agree on 40 of 100 words'; said[1].unsure = 'not measured';
  let known = { clips: 5000, photos: 12, seen_in_stills: 4876, seen_in_motion: 0, talk: 3033, lines: 9120, heard_clearly: 1197, words_not_measured: 230, not_listened: 1014, confirmed_by_person: 12 };
  lib.happenings = async () => ({ happenings: [], looked: 0, total: 0, looking: 0, known });
  const counts = (p) => p.ev("return [...document.querySelectorAll('.lib-known > li')].map((e) => e.textContent)");
  const ALL = ['Seen in Stills 4,876 of 5,000', 'Seen in Motion 0 of 4,988', 'Heard Clearly 1,197 of 9,120 Lines', 'Confirmed by You 12 of 5,000', 'Not Listened To 1,014 of 4,988'];
  for (const [w, h] of [[1380, 900], [1100, 760], [390, 844]]) {
    const p = await footage(d.url, w, h); await p.wait("return document.querySelectorAll('.lib-known > li').length === 5 && document.querySelectorAll('.lib-cell').length > 6");
    assert.deepEqual(await counts(p), ALL); await pause(200);
    const b = await p.ev(`const b = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }; }; return { li: [...document.querySelectorAll('.lib-known > li')].map(b), search: b(document.querySelector('.pg-search')),
      under: Math.min(...[...document.querySelectorAll('.lib-cell .lib-pic, .pg-groups > *, .pg-at')].map(b).filter((r) => r.b > r.y && r.r > b(document.querySelector('.lib-known')).x).map((r) => r.y)), wide: document.documentElement.scrollWidth }`);
    const right = w < 600 ? w : w / 2;
    for (const r of b.li) assert.ok(r.x >= 0 && r.r <= right && r.y >= b.search.b && r.b <= b.under + 1, `${w}: ${JSON.stringify(b)}`);
    for (const [i, r] of b.li.entries()) for (const o of b.li.slice(i + 1)) assert.ok(r.r <= o.x || o.r <= r.x || r.b <= o.y || o.b <= r.y, `${w}: two counts over each other ${JSON.stringify(b.li)}`);
    assert.ok(b.wide <= w, `${w}: ${b.wide} wide`);
    // What a screen reader has: a named list, each count with its name and number together.
    const ax = (await p.tab.send('Accessibility.getFullAXTree')).nodes; const list = ax.find((n) => n.role?.value === 'list' && n.name?.value === 'Footage Known'); assert.ok(list, 'a list with a name'); assert.equal(list.childIds.length, 5);
    assert.deepEqual(p.errors, []);
  }
  const p = await footage(d.url, 1380, 900); await p.wait("return document.querySelectorAll('.lib-known > li').length === 5");
  await p.wait(`const c = document.querySelector('.lib-cell[data-clip="${talks.id}"]'); c?.click(); return !!c`);
  const own = await p.wait("return document.querySelector('.lib-facts [data-row=known]')?.textContent.replaceAll('\\u00a0', ' ')");
  assert.equal(own, 'Seen in Stills \u00b7 Partly Seen in Motion \u00b7 Words Unsure \u00b7 Not Confirmed');
  const marks = () => p.ev("return [...document.querySelectorAll('.lib-facts [data-row=said] .lib-said-unsure')].map((e) => [e.textContent.trim(), e.title])");
  assert.deepEqual((await marks())[0], ['Unsure', 'both recognisers agree on 40 of 100 words']);
  await p.ev("document.querySelector('.lib-facts [data-row=said]').click()"); await pause(200); assert.deepEqual((await marks())[1], ['Not Measured', 'not measured']);
  // Nothing is a zero that was not counted, and the counts follow what goes on.
  const next = async (k, first) => { known = k; d.tell({ event: 'call', data: { project: 'film', tool: 'look_at_happenings', lane: 'looker', ok: true } }); await p.wait(`return document.querySelector('.lib-known')?.textContent.includes(${JSON.stringify(first)})`); return counts(p); };
  assert.equal((await next({ clips: 3, seen_in_stills: 1, seen_in_motion: 0, talk: 0, heard_clearly: 0, not_listened: 3, confirmed_by_person: 0 }, '1 of 3'))[2], 'Heard Clearly Not Known Yet');
  assert.equal((await next({ clips: 3, seen_in_stills: 2, seen_in_motion: 0, talk: 2, heard_clearly: 0, words_not_measured: 2, confirmed_by_person: 0 }, '2 of 3'))[2], 'Heard Clearly Not Measured');
  assert.equal((await next({ clips: 3, seen_in_stills: 3, seen_in_motion: 0, talk: 0, heard_clearly: 0, confirmed_by_person: 0 }, '3 of 3'))[2], 'Heard Clearly No Speech');
  assert.deepEqual(p.errors, []);
});
