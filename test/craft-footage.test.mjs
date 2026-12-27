// The same of a technique under Footage, Techniques (src/board/techniques.js), in headless Chrome on a real test daemon:
// with it and without it where the newest cut has it, one sentence, how it is done and where to try it, each on a press;
// and of one that stands nowhere in the film how it is done. The film, its versions and every word are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CHROME, launchChrome } from './cdp.mjs';
import { waitFor } from './helpers.mjs';
import { craftFilm, P } from './craft-made.mjs';

const WHY = 'The bell rings on while we look for where it comes from.';
const MORNING = { shots: [
  ['boat', 2, 6, { sound: [2, 7] }], ['gull', 5, 9, { why: WHY }], ['net', 3, 7], ['rope', 1, 3], ['lamp', 1, 3], ['boat', 8, 16], ['gull', 1, 3], ['net', 9, 11],
] };
const WHAT = 'The picture moves on but the sound of the shot before stays, so a laugh or a feeling lasts longer.';
const HERE = 'The sound of the shot before goes on for a second under this one.';

test('a technique chosen under Footage plays with it and without it, and says how it is done and where to try it', { timeout: 240000 }, async (t) => {
  if (!fs.existsSync(CHROME) || process.env.CUT0_TEST_CHROME === '0') return;
  const f = await craftFilm('craft-footage', { size: '320x180' });
  t.after(() => f.d.stop());
  await f.send('cut-1', { Morning: MORNING });
  f.says('net', 6.6, 8.2, 'and here it comes again');
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  const size = (width, height, mobile = false) => tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = (js, ms = 30000) => waitFor(() => ev(`return ${js}`).catch(() => null), { timeoutMs: ms });
  const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, code: k === ' ' ? 'Space' : k }); };
  const words = (sel) => ev(`return [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`);
  const press = async (sel) => {
    const at = await wait(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]; return r.width && e.contains(document.elementFromPoint(x, y)) ? { x, y } : null; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  };
  const open = async () => {
    await tab.navigate(`${new URL(f.d.bootstrap).origin}/?project=${P}&view=techniques`);
    await press('.tq-cell[data-id="l-cut"]');
    await wait('document.querySelector(".tq-name")?.textContent === "L-cut" && !!document.querySelector(".craft-more")');
  };
  const pairs = () => f.d.store.db.prepare("SELECT count(*) AS n FROM precedents").get().n;
  await size(1280, 800);
  await tab.navigate(f.d.bootstrap);
  await wait('!!document.querySelector(".frame-views")');
  await open();

  // Chosen, it says what it is; nothing plays and nothing is made before it is asked for.
  assert.deepEqual([await words('.story-is > .on'), await words('.craft-here'), await words('.craft-more')], [[WHAT], [`${HERE} “${WHY}” your agent`], ['How to do it', 'Where to try it']]);
  assert.deepEqual(await words('.tq-rows dd'), ['Shot 2 of Morning v1']);
  assert.equal(await ev('return document.querySelectorAll(".tq-over video").length'), 0);
  assert.equal(fs.readdirSync(f.d.dataDir).includes('without') && fs.readdirSync(`${f.d.dataDir}/without`).some((x) => x.endsWith('.mp4')), false);
  await press('.tq-over [data-side="without"]');
  await wait('document.querySelectorAll(".tq-over video").length === 2', 60000);
  await wait('document.querySelector(".story-is > .on")?.textContent === "Without it, the sound of the shot before stops at the cut."');
  await wait('document.querySelector(".tq-over video.seen")?.currentTime > 0.6');
  assert.deepEqual(await ev('return [...document.querySelectorAll(".tq-over video")].map((v) => [v.src.split("side=")[1], v.classList.contains("seen"), v.muted])'), [['with', false, true], ['without', true, false]]);
  await press('.tq-over [data-side="with"]');
  await wait('document.querySelector(".tq-over video.seen")?.src.endsWith("side=with") && !document.querySelector(".story-is > .on").textContent.startsWith("Without")');
  assert.deepEqual([await words('.story-is > .on'), await words('.craft-here')], [[WHAT], [`${HERE} “${WHY}” your agent`]]);
  // Space and the sign are theirs while they play.
  await key(' ');
  await wait('[...document.querySelectorAll(".tq-over video")].every((v) => v.paused) && document.querySelector(".tq-over .picture-play").getAttribute("aria-label") === "Play"');
  await press('.tq-over .picture-play');
  await wait('!document.querySelector(".tq-over video.seen").paused');

  // One of the two is open at a time; where to try it plays there, and one press asks for it.
  await press('[data-act="how"]');
  await wait('!!document.querySelector(".craft-how")');
  assert.deepEqual([(await words('.craft-how li')).length >= 3, await words('.tq-rows dd')], [true, []]);
  await press('[data-act="next"]');
  await wait('!!document.querySelector(".craft-why") && document.querySelectorAll(".tq-over video").length === 1');
  assert.deepEqual([await words('.craft-how'), await words('.craft-why')], [[], ['Somebody is still speaking when this shot ends: “and here it comes again” Let them finish over the next one.']]);
  await wait('document.querySelector(".tq-over video.seen")?.currentTime > 0.2 && document.querySelector(".craft-switch").hidden');
  const before = pairs();
  await press('[data-act="try"]');
  await wait('!document.querySelector("[data-act=try]") && !!document.querySelector(".craft-asked")');
  assert.equal(pairs(), before + 1);
  // Escape: what is open closes, and the shot stands there again.
  await key('Escape');
  await wait('!document.querySelector(".craft-why") && !document.querySelector(".tq-over video")');
  assert.deepEqual(await words('.tq-rows dd'), ['Shot 2 of Morning v1']);

  // Met, its name is enough: what was measured there stands in the sentence's place.
  await open();
  assert.deepEqual(await words('.story-is > .on'), [HERE]);

  // One that stands nowhere in the film, found by its name: what it is, how it is done, and where the clips have room for it.
  await key('/');
  await tab.send('Input.insertText', { text: 'match cut' });
  await wait('document.querySelector(".tq-name")?.textContent === "Match cut" && !!document.querySelector(".craft-more")');
  assert.deepEqual([await words('.story-is > .on'), await ev('return document.querySelector(".tq-over").hidden')], [['A shape or a movement in one shot goes on in the next, which ties the two moments together.'], true]);
  await press('[data-act="how"]');
  await wait('document.querySelectorAll(".craft-how li").length >= 3');

  // On a phone it has the same, and nothing is wider than it.
  await size(390, 844, true);
  await open();
  await press('.tq-over [data-side="without"]');
  await wait('document.querySelectorAll(".tq-over video").length === 2', 60000);
  assert.deepEqual(await ev('const r = (s) => document.querySelector(s).getBoundingClientRect(); return [document.documentElement.scrollWidth <= innerWidth, r(".craft-switch").right <= innerWidth, r(".craft-acts").bottom < innerHeight]'), [true, true, true]);
  assert.deepEqual(errors, []);
});
