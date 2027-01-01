// How far an agent has looked through the scenes, on Footage (src/board/library.js), in headless Chrome on a
// made-up library (library-made.mjs): the clips stand there before the scenes are read; then the count and its bar;
// a clip in work is marked, one an agent or a person wrote has a quiet mark, one only a model described has none and is still left;
// the words stand beside the chosen clip with who wrote them; a press on the count leaves only what is left, and a
// second one brings all back; once all is looked through it is said in words, with no button and no mark. The same on a phone.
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
  return { ev, wait, errors };
}

test('Footage says how far the scenes are looked through, and leaves what is left', { skip, timeout: 120000 }, async () => {
  chrome = await launchChrome();
  const lib = madeLibrary(); const d = await serveLibrary(lib); closing.push(() => d.close());
  // The clips as the page has them, eight to a scene: one written, one in work, one this Mac described, one a cloud model did in part.
  const probe = await footage(d.url, 1380, 900);
  const ids = await probe.wait("const c = [...document.querySelectorAll('.lib-cell')].map((e) => e.dataset.clip); return c.length >= 16 ? c : null");
  assert.equal(await probe.ev("return document.querySelector('.lib-looked')"), null, 'no scenes, no count');
  const clip = (asset, what, by) => ({ asset, what, by });
  const scenes = [
    { id: 'h1', by: { what: 'agent' }, clips: ids.slice(0, 4).map((a) => clip(a, 'Two people row across a lake.', 'agent')) },
    { id: 'h2', by: null, clips: ids.slice(4, 8).map((a) => clip(a, null, null)) },
    { id: 'h3', by: null, clips: ids.slice(8, 12).map((a) => clip(a, 'A boat.', 'local')) },
    { id: 'h4', by: { what: 'cloud' }, clips: ids.slice(12, 16).map((a, i) => (i ? clip(a, null, null) : { ...clip(a, 'A boat leaves the pier.', 'cloud'), model: 'claude-sonnet-4-6' })) },
  ];
  let working = true; let watched = 9; let let_go = null; let held = new Promise((r) => { let_go = r; });
  lib.happenings = async () => { await held; const list = scenes.map((s) => (s.id === 'h2' && working ? { ...s, working: { name: 'looker', until: new Date(Date.now() + 600000).toISOString() } } : s)); return { happenings: list, looked: list.filter((s) => s.by?.what === 'agent').length, total: list.length, looking: working ? 1 : 0, known: { clips: 1016, photos: 16, seen_in_stills: 1016, seen_in_motion: watched } }; };

  const p = await footage(d.url, 1380, 900);
  await p.wait("return document.querySelectorAll('.lib-cell').length >= 16");
  assert.equal(await p.ev("return document.querySelector('.lib-looked')"), null, 'the clips do not wait for the scenes');
  // A first read this slow must not keep the page from following an agent later.
  await pause(1500); let_go();
  assert.equal(await p.wait("return document.querySelector('.lib-looked')?.textContent"), '1 of 4 scenes described');
  const marks = () => p.ev("const of = (s) => [...document.querySelectorAll('.lib-cell')].filter((e) => e.querySelector(s)).map((e) => e.dataset.clip).sort(); return { wrote: of('.lib-written-mark'), work: of('.lib-look-pip') }");
  await p.wait("return document.querySelector('.lib-look-pip')");
  assert.deepEqual(await marks(), { wrote: ids.slice(0, 4).sort(), work: ids.slice(4, 8).sort() });
  const bar = await p.ev("const w = (s) => parseFloat(document.querySelector(s)?.style.width); return [w('.lib-looked-fill'), w('.lib-looked-work')]");
  assert.deepEqual(bar, [25, 25]);
  // What happens in it is what it is called, where nobody gave it a name.
  const choose = async (id) => { await p.ev(`document.querySelector('.lib-cell[data-clip="${id}"]').click()`); await pause(200); return p.ev("return ['.lib-clip-name', '.lib-clip-says', '.lib-looking-now'].map((s) => document.querySelector(s)?.textContent ?? null)"); };
  assert.deepEqual(await choose(ids[1]), ['Two people row across a lake.', null, null]);
  assert.deepEqual(await choose(ids[9]), ['A boat.', null, null]);
  assert.deepEqual(await choose(ids[5]), [lib.clips.find((c) => c.id === ids[5]).file_name, null, 'Being looked at now']);
  Object.assign(lib.clips.find((c) => c.id === ids[12]), { label: 'The pier', label_source: 'owner' });
  // Only what is left, and all again.
  const shown = () => p.ev("return [...document.querySelectorAll('.lib-cell')].map((e) => e.dataset.clip).sort()");
  await p.ev("document.querySelector('.lib-looked').click()"); await p.wait("return document.querySelector('.lib-looked').getAttribute('aria-pressed') === 'true'"); await pause(200);
  assert.deepEqual(await shown(), ids.slice(4, 16).sort());
  await p.ev("document.querySelector('.lib-looked').click()"); await p.wait("return document.querySelector('.lib-looked').getAttribute('aria-pressed') === 'false'"); await pause(200);
  assert.ok((await shown()).includes(ids[0]));
  // The agent writes the rest: the page follows without being opened anew.
  working = false; for (const s of scenes) { s.by = { what: 'agent' }; for (const c of s.clips) { c.what = 'It is told.'; c.by = 'agent'; } }
  const told = Date.now(); d.tell({ event: 'call', data: { project: 'film', tool: 'look_at_happenings', lane: 'looker', ok: true } });
  assert.equal(await p.wait("return document.querySelector('.lib-looked.done')?.textContent"), '9 watched', 'all of them described: how many anybody saw move');
  assert.ok(Date.now() - told < 4500, `the page followed after ${Date.now() - told} ms`);
  await pause(200);
  assert.deepEqual(await marks(), { wrote: [], work: [] });
  assert.equal(await p.ev("return document.querySelector('.lib-looked').tagName"), 'SPAN');
  for (const [n, says] of [[0, 'None watched yet'], [1000, 'All watched']]) { watched = n; d.tell({ event: 'call', data: { project: 'film', tool: 'look_at_happenings', lane: 'looker', ok: true } }); await p.wait(`return document.querySelector('.lib-watched')?.textContent === ${JSON.stringify(says)}`); }
  assert.deepEqual(p.errors, []);

  // On a phone it stands in a line of its own, over nothing else.
  scenes[3].by = null; for (const c of scenes[3].clips) { c.what = null; c.by = null; }
  const f = await footage(d.url, 390, 844);
  assert.equal(await f.wait("return document.querySelector('.lib-looked')?.textContent"), '3 of 4 scenes described');
  const boxes = await f.ev("const b = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }; }; return { it: b('.lib-looked'), search: b('.pg-search'), cell: b('.lib-cell .lib-pic') }");
  assert.ok(boxes.it.y >= boxes.search.b && boxes.it.b <= boxes.cell.y && boxes.it.x >= 0 && boxes.it.r <= 390, JSON.stringify(boxes));
  assert.deepEqual(f.errors, []);
});
