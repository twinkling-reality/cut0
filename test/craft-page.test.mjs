// A technique beside the film (src/board/craft.js), in headless Chrome on a real test daemon: their own shot plays, one
// switch between with it and without it, one sentence, how it is done and where next each on a press. Pressed as a person
// presses, so that a clip may sound. The film, its versions and every word are made up.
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

test('a technique pressed plays its place with it and without it at one moment, tells one sentence at a time, and is remembered', { timeout: 240000 }, async (t) => {
  if (!fs.existsSync(CHROME) || process.env.CUT0_TEST_CHROME === '0') return;
  const f = await craftFilm('craft-page', { size: '320x180' });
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
    const at = await wait(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]; return r.width && e.contains(document.elementFromPoint(x, y)) ? { x, y } : null; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  };
  const clips = () => ev('return [...document.querySelectorAll(".craft-stage video")].map((v) => ({ side: v.src.split("side=")[1], seen: v.classList.contains("seen"), muted: v.muted, at: v.currentTime, paused: v.paused, volume: v.volume }))');
  const base = new URL(f.d.bootstrap).origin;
  const open = async () => { await tab.navigate(`${base}/?project=${P}`); await wait('!!document.querySelector(".story-part") && document.querySelector(".cut video")?.readyState > 1'); };
  await size(1280, 800);
  await tab.navigate(f.d.bootstrap);
  await wait('!!document.querySelector(".frame-views")');
  await open();
  await key('ArrowRight');
  await wait('document.querySelector(".story-named")?.dataset.technique === "l-cut"');
  assert.match((await words('.story-named'))[0], /^L-cut The picture moves on/, 'met for the first time it says what it is');

  // The switch stands in the middle of the picture, moves nothing beside it, and while the film plays it stays, with the
  // button that says whether it plays.
  const stands = () => ev(`const r = (s) => document.querySelector(s).getBoundingClientRect(); const [p, s] = [r('.cut-picture'), r('.craft-switch')]; return Math.round(Math.abs((p.left + p.right) / 2 - (s.left + s.right) / 2))`);
  const sound = () => ev('return Math.round(document.querySelector(".cut-sound").getBoundingClientRect().left)');
  const stays = () => wait(`(() => { const of = (s) => getComputedStyle(document.querySelector(s)).opacity; const v = document.querySelector('.cut-picture > video'); return !v.paused && of('.cut-sound') === '0' && of('.craft-switch') === '1' && of('.cut-glass:has(> [data-control="play"])') === '1'; })()`);
  const alone = await sound();

  // Pressed, this place of it plays; what it is stands there, and why this shot is there, each with whose word it is.
  await press('[data-technique="l-cut"]');
  await wait('document.querySelectorAll(".craft-side").length === 2 && !document.querySelector(".craft-switch").hidden');
  await stays();
  assert.deepEqual([await stands(), await sound()], [0, alone]);
  assert.deepEqual(await words('.story-is > .on'), [WHAT]);
  assert.deepEqual(await words('.craft-here'), [`${HERE} “${WHY}” your agent`], 'and why it is there, each with whose word it is');
  assert.deepEqual([await words('.story-place'), await words('.craft-more')], [[], ['How to do it', 'Where to try it']]);

  // Without it: the clip lies over the picture, heard, and the other goes along silent at the same moment.
  await press('[data-side="without"]');
  await wait('document.querySelectorAll(".craft-stage:not([hidden]) video").length === 2', 60000);
  assert.deepEqual(await words('.story-is > .on'), ['Without it, the sound of the shot before stops at the cut.']);
  await wait('document.querySelector(".craft-stage video.seen")?.currentTime > 0.6');
  let two = await clips();
  assert.deepEqual(two.map((v) => [v.side, v.seen, v.muted]), [['with', false, true], ['without', true, false]]);
  assert.ok(Math.abs(two[0].at - two[1].at) < 0.2, `both at one moment: ${two.map((v) => v.at)}`);
  assert.equal(await ev('return document.querySelector(".cut-picture > video").paused'), true, 'the film stands still under them');
  const was = two[1].at;
  await press('[data-side="with"]');
  await wait('document.querySelector(".craft-stage video.seen")?.src.endsWith("side=with")');
  two = await clips();
  assert.deepEqual(two.map((v) => [v.seen, v.muted]), [[true, false], [false, true]]);
  // The two may be apart by as much as above, and a press can be quicker than that.
  assert.ok(two[0].at > was - 0.2 && two[0].at < was + 1.5, `it goes on where it was: ${was} to ${two[0].at}`);
  assert.deepEqual([await words('.story-is > .on'), await words('.craft-here')], [[WHAT], [`${HERE} “${WHY}” your agent`]], 'the same again');
  const line = await ev('return new DOMMatrix(getComputedStyle(document.querySelector(".cut-now")).transform).m41');
  assert.ok(line > 40, `the line on the strip is where they are, not at ${line}`);

  // Space is theirs while they are there, and what the player is set to holds for them.
  await key(' ');
  await wait('[...document.querySelectorAll(".craft-stage video")].every((v) => v.paused)');
  await ev('document.querySelector(".cut-picture > video").volume = 0.4');
  await wait('[...document.querySelectorAll(".craft-stage video")].every((v) => v.volume === 0.4)');
  await key(' ');
  await wait('document.querySelector(".craft-stage video.seen").ended', 20000);
  await key(' ');
  await wait('!document.querySelector(".craft-stage video.seen").paused && document.querySelector(".craft-stage video.seen").currentTime < 1');

  // How it is done, on a press, and where next on another; one of them at a time.
  await press('[data-act="how"]');
  assert.deepEqual([(await words('.craft-how li')).length, await words('.craft-how > p')], [5, []], 'what stands in the sentence is not said again');
  assert.match((await words('.craft-how li'))[0], /^In Final Cut Pro, select the two shots/);
  await press('[data-act="next"]');
  assert.deepEqual([await words('.craft-how'), await words('.craft-why')], [[], ['Somebody is still speaking when this shot ends: “and here it comes again” Let them finish over the next one.']]);
  assert.equal(await ev('return document.querySelectorAll(".craft-stage video").length'), 0, 'it is the film again');
  await wait('!document.querySelector(".cut-picture > video").paused && document.querySelector(".craft-switch").hidden');
  assert.deepEqual(await words('[data-act="try"]'), ['Make a version']);
  const before = f.d.store.db.prepare("SELECT count(*) AS n FROM precedents").get().n;
  await press('[data-act="try"]');
  await wait('!document.querySelector("[data-act=try]") && !!document.querySelector(".craft-next .craft-asked")');
  assert.deepEqual(await words('.craft-asked'), ['Waits for the next chat. The new version comes under Versions, the film stays as it is.']);
  const asked = f.d.store.db.prepare('SELECT data FROM precedents ORDER BY rowid DESC LIMIT 1').get();
  assert.equal(f.d.store.db.prepare('SELECT count(*) AS n FROM precedents').get().n, before + 1);
  assert.match(JSON.stringify(JSON.parse(asked.data)), /shot 3.*shot 4.*another version beside this one/i);

  // It is met now: its name is enough, at the shot and on the picture, and what was measured stands in the sentence's place.
  await key('Escape');
  await open();
  await key('ArrowRight');
  await wait('!!document.querySelector(".story-named")');
  assert.deepEqual(await words('.story-named'), ['L-cut']);
  await press('[data-technique="l-cut"]');
  await wait('!!document.querySelector(".craft-more")');
  assert.deepEqual(await words('.story-is > .on'), ['The sound of the shot before goes on for a second under this one.']);
  await press('[data-act="how"]');
  assert.deepEqual(await words('.craft-how > p'), [WHAT], 'what it is and is for can still be read');

  // On a phone it has the same, and nothing is wider than it.
  await size(390, 844, true);
  await open();
  await key('ArrowRight');
  await press('[data-technique="l-cut"]');
  await stays();
  await press('[data-side="without"]');
  await wait('document.querySelectorAll(".craft-stage:not([hidden]) video").length === 2');
  assert.equal(await stands(), 0);
  assert.deepEqual(await ev('const r = (s) => document.querySelector(s).getBoundingClientRect(); return [document.documentElement.scrollWidth <= innerWidth, r(".craft-switch").right <= innerWidth, r(".story-is").bottom < innerHeight, r(".craft-side").height]'), [true, true, true, 40]);
  assert.deepEqual(errors, []);
});
