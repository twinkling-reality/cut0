// The storyboard of a version (src/board/shots.js), unit 2, in headless Chrome with made-up data at
// 1380 by 800 and 1100 by 700:
// - the way in from the film screen: Return SHOTS in the corner row only where it works, the row
//   never past four; Return on a part opens what it plays, on a version that version, a press on
//   the version already in hand the same; FILM is the current page while it is open; Esc comes back
//   with the same part and version in hand;
// - the versions the daemon picks up from a work folder (its work-folders reads, made up here): a
//   "Not placed" heading at the end of the left list, one row each by the name the file gave, in hand
//   the engine's sentence on why it is not placed; a piece cut0 does not have is the empty picture with the daemon's sentence;
//   "From Folder" on a version picked up from a folder, and on no other;
// - what the story read gives of such a version, under its `followed` and never on the version
//   itself: its file's line as it is now, the version it came after (by that version's name here
//   when the film has it, else by the name its file gave it), when its file last changed; a line
//   kept back until the owner picks is not shown as the version's words: the page says "Hidden
//   until picked";
// - a daemon that follows no folder: no "Not placed", no After, no From; a version says which way
//   it takes the part and why it was made.
// Set CUT0_SHOTS_SHOTS to a folder for the shots. Nothing here reaches a model or the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { mediaPart } from './stand-in-reads.mjs';
import { openPage, serveShots, madeShots, madeStory, madePlainStory, madeFolderStory, madeFolderShots, shotsRead, madeMedia, TITLE, FOLDER_ID, FOLDER_PART, MISSING_LINE, SONG_LINE, FERRY_LINE, FERRY_BEFORE } from './shots-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_SHOTS_SHOTS ?? null;
const open = (chrome, url, size) => openPage(chrome, url, size, SHOTS);
const SIZES = [[1380, 800], [1100, 700]];

const cmdsJs = "const bar = document.querySelector('.shots-view') ? document.querySelector('.shots-view .frame-commands') : document.querySelector('.frame-commands'); return [...(bar?.querySelectorAll('.frame-command') ?? [])].map((e) => [e.dataset.command, [...e.querySelectorAll('.frame-key, kbd')].map((k) => k.textContent).join(' '), e.querySelector('.frame-label')?.textContent ?? '']);";
const markJs = "return document.querySelector('.chapter-mark:not([style*=none])')?.dataset.key ?? null;";
const hereJs = "return [...(document.querySelector('.shots-view') ?? document).querySelectorAll('.frame-view.here')].map((e) => e.dataset.view);";
const onJs = "return document.querySelector('.sv-groups .grp-row.chosen-band')?.dataset.row ?? null;";
const wordsJs = "const t = (s) => document.querySelector(s)?.textContent ?? null; const s = document.querySelector('.sv-sentence'); return { name: t('.sv-name'), sentence: s?.textContent ?? null, pale: !!s?.classList.contains('pale'), facts: Object.fromEntries([...document.querySelectorAll('.sv-rows dd')].map((d) => [d.previousSibling.textContent, d.textContent])) };";
const headsJs = "return [...document.querySelectorAll('.sv-groups .grp-strip')].map((g) => [g.querySelector('.grp-heading').textContent, g.querySelector('.grp-count')?.textContent ?? null]);";
const rowsJs = "return [...document.querySelectorAll('.sv-groups .grp-row:not(.grp-more)')].map((e) => [e.querySelector('.grp-text').textContent, e.querySelector('.grp-count')?.textContent ?? '']);";
const badJs = "const t = (document.querySelector('.shots-view') ?? document.body).innerText; return ['null', 'undefined', 'NaN', '[object'].filter((w) => t.includes(w));";

test('the film screen: Return SHOTS opens the storyboard of the part or version in hand, Esc comes back to it', { skip, timeout: 600000 }, async () => {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-shots2-clip-')));
  const shots = madeFolderShots();
  const media = madeMedia(shots);
  const answers = {
    '/api/board/shots': (q) => { const ref = q.has('version') ? `version=${q.get('version')}` : `part=${q.get('part')}`; return Array.isArray(shots[ref]) ? shotsRead(ref.slice(ref.indexOf('=') + 1), shots[ref]) : { shots: [] }; },
    '/api/board/media': (q) => mediaPart(q, 'film', media) ?? ({ total: media.length, matching: media.length, assets: media }),
  };
  const real = await serveReal(madeFolderStory(), { title: TITLE, clip: path.join(clipDir, 'c1.mp4'), answers });
  const chrome = await launchChrome();
  const seen = [];
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const sz = `${w}x${hgt}`;
      const p = await open(chrome, `${real.url}#code=made-up`, { width: w, height: hgt });
      // The corner row in every state: two at most. Shots is a button on the card of what is in hand, only
      // where the read can name it; Return does the same.
      const cap = async (why) => {
        const c = await p.ev(cmdsJs);
        assert.ok(c.length <= 2, `${size}, ${why}: two commands at most (${c.map((x) => x[0])})`);
        const acts = await p.ev("return [...document.querySelectorAll('.film-known .act')].map((e) => e.dataset.command);");
        seen.push(`${size}, ${why}: ${[...c.map((x) => x[0]), ...acts].join(' ')}`);
        return acts;
      };
      await p.wait("return document.querySelector('.chapters .card.part')");
      await p.key('left', 80);
      await p.wait("return document.querySelector('.chapter-mark:not([style*=none])')?.dataset.key === 'part:p1'");
      await p.key('enter');
      await pause(700);
      let c = await cap('Arrival on the film');
      assert.ok(c.includes('shots'), `${size}: SHOTS on a part that plays a version`);
      assert.deepEqual(await p.ev(hereJs), ['film'], `${size}: FILM is the current page`);
      await p.shot(`${sz}-01-film-part`);

      // Return on the part: the storyboard of what it plays, FILM still the current page.
      await p.key('enter');
      await p.wait("return document.querySelector('.shots-view .sv-groups .grp-row.chosen-band')");
      assert.equal(await p.ev(onJs), 'arrival-song', `${size}: what the part plays is in hand`);
      assert.deepEqual(await p.ev(hereJs), ['film'], `${size}: FILM is the current page while the storyboard is open`);
      await p.wait("return document.querySelectorAll('.sv-tile').length >= 8");
      await p.shot(`${sz}-02-from-film`);
      assert.deepEqual(await p.ev(badJs), [], `${size}: nothing reads null`);
      await p.key('esc');
      await p.wait("return !document.querySelector('.shots-view') && document.querySelector('.chapters')");
      assert.equal(await p.ev(markJs), 'part:p1', `${size}: Esc comes back with the same part in hand`);

      // Into the versions, one along: Return opens that version.
      await p.key('down');
      await p.key('right');
      await pause(300);
      const k = await p.ev(markJs);
      assert.ok(k?.startsWith('vrow:') && k !== 'vrow:arrival-song', `${size}: a version along in hand (${k})`);
      c = await cap('a version of Arrival');
      assert.ok(c.includes('shots'), `${size}: SHOTS on a version`);
      await p.shot(`${sz}-03-film-version`);
      await p.key('enter');
      await p.wait("return document.querySelector('.shots-view .sv-groups .grp-row.chosen-band')");
      assert.equal(await p.ev(onJs), k.slice(5), `${size}: that version is in hand`);
      await p.key('esc');
      await p.wait("return !document.querySelector('.shots-view') && document.querySelector('.chapters')");
      await pause(200);
      assert.equal(await p.ev(markJs), k, `${size}: Esc comes back with the same version in hand`);
      await cap('back on the version');
      assert.equal(await p.ev("return document.querySelector('main').dataset.focus;"), 'versions', `${size}: still in the versions`);

      // A press on the version already in hand does what Return does.
      const pressed = await p.ev(`const it = document.querySelector('.card.version[data-key="${k}"]'); const r = it.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
      await p.tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pressed[0], y: pressed[1], button: 'left', clickCount: 1 });
      await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pressed[0], y: pressed[1], button: 'left', clickCount: 1 });
      await p.wait("return document.querySelector('.shots-view .sv-groups .grp-row.chosen-band')");
      assert.equal(await p.ev(onJs), k.slice(5), `${size}: a press on the version in hand opens it`);
      await p.key('esc');
      await p.wait("return !document.querySelector('.shots-view') && document.querySelector('.chapters')");

      // Every part along the film: SHOTS only where something plays, Return does nothing elsewhere.
      await p.key('up');
      for (let i = 0; i < 6; i++) {
        await pause(250);
        const key = await p.ev(markJs);
        c = await cap(`on ${key}`);
        if (key === 'part:p3') {
          assert.ok(c.includes('shots'), `${size}: SHOTS on a part that plays its cut and has no versions`);
          await p.key('enter');
          await p.wait("return document.querySelector('.shots-view .sv-groups .grp-row.chosen-band')");
          assert.equal(await p.ev(onJs), 'p3:now', `${size}: Return opens what it plays`);
          await p.key('esc');
          await p.wait("return !document.querySelector('.shots-view') && document.querySelector('.chapter-mark:not([style*=none])')?.dataset.key === 'part:p3'");
        }
        if (key === 'part:p6') {
          assert.ok(!c.includes('shots'), `${size}: no SHOTS on a part that plays nothing`);
          await p.key('enter');
          await pause(300);
          assert.equal(await p.ev("return !!document.querySelector('.shots-view')"), false, `${size}: Return does nothing there`);
        }
        await p.key('right');
      }
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();
    }
    console.log(seen.join('\n'));
  } finally {
    await chrome.close?.();
    await real.close?.();
  }
});

test('versions picked up from a work folder: Not placed, a missing piece, From Folder; none of it without those reads', { skip, timeout: 600000 }, async () => {
  const d = await serveShots({ story: madeFolderStory(), shots: madeFolderShots() });
  const old = await serveShots({ story: madePlainStory() });
  const chrome = await launchChrome();
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const sz = `${w}x${hgt}`;
      const p = await open(chrome, `${d.url}shots-test.html#${FOLDER_ID}`, { width: w, height: hgt });
      await p.wait("return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelectorAll('.sv-tile').length === 6");
      const heads = await p.ev(headsJs);
      assert.deepEqual(heads.at(-1), ['Not placed', '2'], `${size}: "Not placed" last, with its two versions`);
      assert.deepEqual(await p.ev(rowsJs), [[`${FOLDER_PART} v2`, '6'], ['Boat ride v1', '0']], `${size}: one row each, by the name the file gave`);
      let words = await p.ev(wordsJs);
      assert.deepEqual(words, { name: `${FOLDER_PART} v2`, sentence: `${FOLDER_PART} v2 was found in a followed folder, and no part of this film is named "${FOLDER_PART}": it is not placed in any part.`, pale: false, facts: { Saved: '18 Dec', From: 'Folder' } }, `${size}: the version not placed in hand; the read names only a lane for it, so no By row`);
      assert.equal(await p.ev("return document.querySelector('.sv-count').textContent"), `${FOLDER_PART} v2, 6 shots, 9 s`, `${size}: the top line by its own name`);
      assert.deepEqual(await p.ev(badJs), [], `${size}: nothing reads null`);
      await pause(300);
      await p.shot(`${sz}-04-not-placed`);

      // The third shot: a piece cut0 does not have.
      for (let i = 0; i < 3; i++) await p.key('right');
      await pause(300);
      words = await p.ev(wordsJs);
      assert.deepEqual([words.name, words.sentence, words.pale], ['Shot 3', MISSING_LINE, true], `${size}: the missing piece says so, pale, in the daemon's words`);
      const hole = await p.ev("const e = document.querySelector('.sv-tile[data-i=\"2\"]'); const pic = e.querySelector('.sv-pic'); return { img: !!e.querySelector('img'), empty: pic.classList.contains('empty'), at: e.querySelector('.sv-tile-at').textContent, large: document.querySelector('.sv-large').classList.contains('empty') };");
      assert.deepEqual(hole, { img: false, empty: true, at: '0:03', large: true }, `${size}: the empty picture, its time under it, large too`);
      await p.shot(`${sz}-05-missing`);
      await p.key('right');
      await p.key('right');
      words = await p.ev(wordsJs);
      assert.deepEqual([words.name, words.sentence], ['Boats in the last light', 'The day ends on the water it started on.'], `${size}: a shot of it with a why`);

      // The other: no shots read for it.
      await p.key('down');
      await p.wait("return document.querySelector('.sv-groups .grp-row.chosen-band')?.dataset.row === 'wf1111aaaa2222'");
      assert.equal(await p.ev("return document.querySelector('.sv-empty')?.textContent ?? document.querySelector('.sv-list')?.textContent"), 'No shots recorded for this version', `${size}: no shots`);
      assert.equal((await p.ev(wordsJs)).sentence, 'Boat ride v1 was found in a followed folder, and no part of this film is named "Boat ride": it is not placed in any part.', `${size}: why it is not placed, in the engine's sentence`);

      // A version picked up from a folder and placed: its file's line, From Folder, when its file
      // last changed, and the version it came after. The film read does not list that one among the
      // part's versions, so it is named as its file named it. One cut0 keeps: no From.
      const q = await open(chrome, `${d.url}shots-test.html#ferry-slow`, { width: w, height: hgt });
      await q.wait("return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelectorAll('.sv-tile').length >= 9");
      words = await q.ev(wordsJs);
      assert.deepEqual(words, { name: 'Slower crossing', sentence: FERRY_LINE, pale: false, facts: { After: FERRY_BEFORE, By: 'Story agent', Saved: '16 Dec', From: 'Folder' } }, `${size}: a followed version in hand, as the story read gives it under followed`);
      assert.deepEqual(await q.ev(badJs), [], `${size}: nothing reads null`);
      await q.shot(`${sz}-21-followed-line-and-after`);
      await q.key('up');
      await q.wait("return document.querySelector('.sv-groups .grp-row.chosen-band')?.dataset.row !== 'ferry-slow'");
      assert.equal((await q.ev(wordsJs)).facts.From, undefined, `${size}: no From on any other`);
      await q.close();

      // A followed version whose line is kept back until the owner picks: the engine's hidden value
      // is not shown as its words. The page says it is kept back, in the film screen's words.
      const hid = await open(chrome, `${d.url}shots-test.html#night-late`, { width: w, height: hgt });
      await hid.wait("return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelectorAll('.sv-tile').length === 3");
      words = await hid.ev(wordsJs);
      assert.deepEqual(words, { name: 'Late light', sentence: 'Hidden until picked', pale: true, facts: { By: 'Story agent', Saved: '17 Dec', From: 'Folder' } }, `${size}: a line kept back is not shown: the page says it is kept back`);
      assert.ok(!(await hid.ev("return document.querySelector('.sv-words').innerText")).includes('hidden until'), `${size}: the engine's hidden value is nowhere in the version's words`);
      await hid.shot(`${sz}-22-followed-line-kept-back`);
      await hid.close();

      // The version in the film, picked up from the folder too, the first of its part there: no
      // After (a version before by its name here is in test/shots-5.test.mjs).
      const song = await open(chrome, `${d.url}shots-test.html#arrival-song`, { width: w, height: hgt });
      await song.wait("return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelectorAll('.sv-tile').length >= 9");
      words = await song.ev(wordsJs);
      assert.deepEqual([words.sentence, words.facts], [SONG_LINE, { By: 'Story agent', Saved: '16 Dec', From: 'Folder' }], `${size}: its file's line as it is now, when its file last changed, and no After`);
      await song.close();

      // A daemon that follows no folder: every version is cut0's own. It says which way it takes
      // the part and why it was made; no After, no From.
      const r = await open(chrome, `${old.url}shots-test.html#ferry-slow`, { width: w, height: hgt });
      await r.wait("return document.querySelector('.sv-groups .grp-row.chosen-band')");
      assert.ok(!(await r.ev(headsJs)).some((x) => x[0] === 'Not placed'), `${size}: no Not placed without the reads`);
      words = await r.ev(wordsJs);
      assert.deepEqual(words, { name: 'Slower crossing', sentence: 'Let the crossing take its time. The island should feel far away before we reach it.', pale: false, facts: { By: 'Story agent', Saved: '16 Dec' } }, `${size}: a version of cut0's own: its direction and its reason, no After and no From`);
      const own = await open(chrome, `${old.url}shots-test.html#arrival-song`, { width: w, height: hgt });
      await own.wait("return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelectorAll('.sv-tile').length >= 9");
      words = await own.ev(wordsJs);
      assert.deepEqual([words.sentence, words.facts], [SONG_LINE, { By: 'Story agent', Saved: '16 Dec' }], `${size}: the same version as cut0's own: its maker's reason, no After and no From`);
      assert.deepEqual([...p.errors, ...r.errors, ...own.errors], [], `${size}: no page errors`);
      await own.close();
      await r.close();
      await p.close();
    }
    assert.deepEqual([...d.refusedStills, ...old.refusedStills], [], 'every still asked as the daemon takes it');
  } finally {
    await chrome.close?.();
    await d.close();
    await old.close();
  }
});
