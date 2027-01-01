// How well the footage is known, on Footage (src/board/library.js), in headless Chrome on a made-up library: one count on the top line, how many
// clips anybody saw move, and for the clip in hand whether it was watched or only described from stills; beside a line whose words are not sure,
// that. How all of it is counted (src/known.mjs) is for an agent and stands nowhere here. At the width of a desk, a small window and a phone.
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

test('Footage says in one place how many clips anybody saw move, and the clip in hand whether it was watched', { skip, timeout: 120000 }, async () => {
  chrome = await launchChrome();
  const lib = madeLibrary(); const d = await serveLibrary(lib); closing.push(() => d.close());
  const talking = lib.clips.slice(0, 24).filter((c) => c.has.includes('speech.text') && lib.records.get(c.id).obs.filter((o) => o.name === 'speech.text').length > 2);
  const rec = lib.records.get(talking[0].id);
  const said = rec.obs.filter((o) => o.name === 'speech.text').sort((a, b) => (a.about?.in_s ?? 0) - (b.about?.in_s ?? 0)); said[0].unsure = 'both recognisers agree on 40 of 100 words'; said[1].unsure = 'not measured';
  // One clip each way it can be known.
  const WAYS = [[{ stills: true, motion: 'not_looked', person: false }, 'Not yet, described from stills'], [{ stills: false, motion: 'not_looked', person: false }, 'Not yet'], [{ stills: true, motion: 'nothing_measured', person: false }, 'Not yet, described from stills'],
    [{ stills: true, motion: 'partly', person: false }, 'In part'], [{ stills: true, motion: 'seen', person: false }, 'Yes'], [{ stills: true, motion: 'not_looked', person: true }, 'By you']];
  const ways = lib.clips.slice(0, 16).filter((c) => c !== talking[0]).slice(0, WAYS.length);
  for (const [i, c] of ways.entries()) lib.records.get(c.id).known = { words: 'unsure', lines: 3, unsure: 2, ...WAYS[i][0] };
  let known = { clips: 5000, photos: 12, seen_in_stills: 4876, seen_in_motion: 1204, talk: 3033, lines: 9120, heard_clearly: 1197, words_not_measured: 230, not_listened: 1014, confirmed_by_person: 12 };
  lib.happenings = async () => ({ happenings: [], looked: 0, total: 0, looking: 0, known });
  for (const [w, h] of [[1380, 900], [1100, 760], [390, 844]]) {
    const p = await footage(d.url, w, h); await p.wait("return document.querySelector('.lib-watched') && document.querySelectorAll('.lib-cell').length > 6"); await pause(200);
    assert.equal(await p.ev("return document.querySelector('.lib-watched').textContent"), '1,204 watched', `${w}`);
    const b = await p.ev(`const b = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }; };
      return { it: b(document.querySelector('.lib-watched')), search: b(document.querySelector('.pg-search')), cell: b(document.querySelector('.lib-cell .lib-pic')), wide: document.documentElement.scrollWidth }`);
    assert.ok(w < 600 ? b.it.y >= b.search.b && b.it.b <= b.cell.y : b.it.b <= b.search.y, `${w}: on the top line, or on a phone between the field and the clips ${JSON.stringify(b)}`);
    assert.ok(b.it.x >= 0 && b.it.r <= w && b.wide <= w, `${w}: ${JSON.stringify(b)}`);
    // None of the ways it is counted stands on the page.
    assert.doesNotMatch(await p.ev("return document.body.textContent"), /Seen in|Heard Clearly|Confirmed|Not Listened|Described/, `${w}`);
    assert.deepEqual(p.errors, []);
  }
  const p = await footage(d.url, 1380, 900);
  for (const [i, c] of ways.entries()) {
    await p.wait(`const c = document.querySelector('.lib-cell[data-clip="${c.id}"]'); c?.click(); return !!c`);
    assert.equal(await p.wait(`return document.querySelector('.lib-words').dataset.clip === '${c.id}' && document.querySelector('.lib-facts [data-row=known]')?.textContent`), WAYS[i][1]);
  }
  await p.wait(`const c = document.querySelector('.lib-cell[data-clip="${talking[0].id}"]'); c?.click(); return !!c`);
  const marks = () => p.ev("return [...document.querySelectorAll('.lib-facts [data-row=said] .lib-said-unsure')].map((e) => [e.textContent.trim(), e.title])");
  await p.wait(`return document.querySelector('.lib-words').dataset.clip === '${talking[0].id}' && document.querySelector('.lib-facts [data-row=said]')`);
  assert.deepEqual((await marks())[0], ['Unsure', 'both recognisers agree on 40 of 100 words']);
  await p.ev("document.querySelector('.lib-facts [data-row=said]').click()"); await pause(200); assert.deepEqual((await marks())[1], ['Not Measured', 'not measured']);
  // The count follows what goes on, and nothing is a zero.
  for (const [n, says] of [[0, 'None watched yet'], [3, 'All watched']]) { known = { clips: 3, seen_in_stills: 1, seen_in_motion: n }; d.tell({ event: 'call', data: { project: 'film', tool: 'look_at_happenings', lane: 'looker', ok: true } }); await p.wait(`return document.querySelector('.lib-watched')?.textContent === ${JSON.stringify(says)}`); }
  assert.deepEqual(p.errors, []);
});
