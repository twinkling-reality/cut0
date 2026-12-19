// The storyboard of a version (src/board/shots.js), unit 4, in headless Chrome with made-up data at
// 1380 by 800 and 1100 by 700: a newly chosen version opens at its first shot, whatever the version
// before it was scrolled to and however it was scrolled (the keys, the movie playing, the wheel, a
// press on a late shot), and when the wheel's last scroll lands after the version has changed; a
// part that starts later in the film opens at its first shot too, which stands at that time and not
// at 0:00; the wheel and the keys move a newly chosen version at once; Left and Right still follow
// the shot in hand, down the list and back.
// Set CUT0_SHOTS_SHOTS to a folder for the shots. Nothing here reaches a model or the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { openPage, serveShots, madeShots } from './shots-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_SHOTS_SHOTS ?? null;
const open = (chrome, url, size) => openPage(chrome, url, size, SHOTS);
const SIZES = [[1380, 800], [1100, 700]];

const markJs = "const t = document.querySelector('.sv-tile.chosen'); return t ? Number(t.dataset.i) : -1;";
// Where the grid stands: how far it is scrolled, whether its head fades, the shots on the page, and
// where the first and the chosen one sit in the box.
const gridJs = `const box = document.querySelector('.sv-list'); const b = box.getBoundingClientRect();
  const at = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left - b.left, y: r.top - b.top, bottom: r.bottom - b.top, at: e.querySelector('.sv-tile-at').textContent }; };
  const tiles = [...box.querySelectorAll('.sv-tile')].map((e) => Number(e.dataset.i)).sort((x, y) => x - y);
  return { top: box.scrollTop, max: box.scrollHeight - box.clientHeight, scrolled: box.classList.contains('scrolled'), h: b.height, tiles, first: at(box.querySelector('.sv-tile[data-i="0"]')), chosen: at(box.querySelector('.sv-tile.chosen')) };`;

test('a newly chosen version opens at its first shot; Left and Right still follow the shot in hand', { skip, timeout: 600000 }, async () => {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-shots4-clip-')));
  const shots = madeShots();
  const d = await serveShots({ movie: path.join(clipDir, 'c1.mp4') });
  const chrome = await launchChrome();
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const sz = `${w}x${hgt}`;
      const p = await open(chrome, `${d.url}shots-test.html#arrival-shorter`, { width: w, height: hgt });
      // The version named is in hand with its pictures on the page, and the grid has rested.
      const settled = async (row, least = 9) => {
        await p.wait(`return document.querySelector('.sv-groups .grp-row.chosen-band')?.dataset.row === '${row}' && document.querySelectorAll('.sv-tile').length >= ${least}`);
        await pause(350);
      };
      // The grid stands at its head: not scrolled, no fade at its head, the first shot at the first
      // place of the box (8 in and 8 down, where the grid starts), under it the time the read gives.
      const atHead = async (why, first) => {
        const g = await p.ev(gridJs);
        assert.equal(g.top, 0, `${size}, ${why}: the grid is not scrolled (${g.top})`);
        assert.equal(g.scrolled, false, `${size}, ${why}: no fade at its head`);
        assert.equal(g.tiles[0], 0, `${size}, ${why}: the first shot is on the page (${g.tiles.slice(0, 4)})`);
        assert.ok(g.first && Math.abs(g.first.x - 8) <= 0.6 && Math.abs(g.first.y - 8) <= 0.6, `${size}, ${why}: the first shot at the first place of the box (${JSON.stringify(g.first)})`);
        if (first) assert.equal(g.first.at, first, `${size}, ${why}: under it its own time in the film`);
        assert.equal(await p.ev(markJs), -1, `${size}, ${why}: no shot in hand yet`);
      };
      const scrolledDown = async (why) => { const g = await p.ev(gridJs); assert.ok(g.top > 0, `${size}, ${why}: the grid was scrolled (${g.top})`); return g; };

      await settled('arrival-shorter');
      await atHead('opened from a link');

      // The keys to the last of 58 shots, then to the version under it and back.
      for (let k = 0; k < 58; k++) await p.key('right', 20);
      await pause(300);
      assert.equal(await p.ev(markJs), 57, `${size}: the last shot in hand`);
      await scrolledDown('at the last of 58');
      await p.key('down');
      await p.wait("return document.querySelector('.sv-empty')");
      await p.key('up');
      await settled('arrival-shorter');
      await atHead('back on a version that was scrolled to its end');

      // Half way down by the keys, then straight to the version above.
      for (let k = 0; k < 40; k++) await p.key('right', 20);
      await pause(200);
      await scrolledDown('at shot 40');
      await p.key('up');
      await settled('arrival-song');
      await atHead('the version above one that was scrolled', '0:00.0');

      // The movie playing to a late shot, the mark and the grid following it, then the next version.
      await p.wait("return document.querySelector('.sv-large video')?.readyState >= 1");
      await p.ev("document.querySelector('.sv-tile[data-i=\"13\"]')?.click();");
      await p.key('space', 50);
      await p.wait("const v = document.querySelector('.sv-large video'); return v && !v.paused && v.currentTime > 7.2", 20000);
      const playing = await p.ev(gridJs);
      await p.key('down');
      await settled('arrival-shorter');
      await atHead(`the next version while the movie played (the grid was at ${playing.top})`, '0:00.0');

      // The wheel on the grid, then the version above and back.
      const mid = await p.ev("const b = document.querySelector('.sv-list').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2];");
      await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mid[0], y: mid[1], deltaX: 0, deltaY: 900 });
      await pause(400);
      await scrolledDown('by the wheel');
      await p.shot(`${sz}-17-scrolled-by-the-wheel`);
      await p.key('up');
      await settled('arrival-song');
      await atHead('the version above after the wheel', '0:00.0');
      await p.key('down');
      await settled('arrival-shorter');
      await atHead('and back to the one the wheel scrolled', '0:00.0');
      await p.shot(`${sz}-18-newly-chosen`);

      // The wheel turned and the version above chosen at once, before the last turn's scroll has
      // landed: it lands on the new version, which has more shots than fit at 1100 by 700 and not
      // at 1380 by 800. The new version stays at its first shot. Three times over, for the timing.
      for (let n = 0; n < 3; n++) {
        for (let k = 0; k < 6; k++) await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mid[0], y: mid[1], deltaX: 0, deltaY: 240 });
        await p.key('up', 0);
        await settled('arrival-song');
        await atHead(`the version above, chosen while the wheel's scroll was landing (time ${n + 1})`, '0:00.0');
        if (!n) await p.shot(`${sz}-20-chosen-while-the-wheel-landed`);
        await p.key('down');
        await settled('arrival-shorter');
        await atHead(`and back (time ${n + 1})`, '0:00.0');
      }
      // The hand still moves a newly chosen version at once: the wheel turned on it, and the keys
      // to a shot far down it, straight after it is chosen.
      await p.key('up', 0);
      await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mid[0], y: mid[1], deltaX: 0, deltaY: 120 });
      await settled('arrival-song');
      const turned = await p.ev(gridJs);
      if (turned.max > 0) assert.ok(turned.top > 0, `${size}: the wheel turned on a newly chosen version moves it (${turned.top} of ${turned.max})`);
      await p.key('down', 0);
      for (let k = 0; k < 30; k++) await p.key('right', 0);
      await settled('arrival-shorter');
      const stepped = await p.ev(gridJs);
      assert.equal(await p.ev(markJs), 29, `${size}: thirty steps right straight after choosing a version`);
      assert.ok(stepped.top > 0 && stepped.chosen && stepped.chosen.y >= 8 - 0.6 && stepped.chosen.bottom <= stepped.h, `${size}: and the grid followed to shot 30 (${JSON.stringify(stepped.chosen)}, scrolled ${stepped.top})`);
      await p.key('up');
      await settled('arrival-song');
      await p.key('down');
      await settled('arrival-shorter');
      await atHead('back at its head after that', '0:00.0');

      // A real press on a late shot (the shot takes the keys' focus), then a press on another
      // version's row in the left list.
      await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mid[0], y: mid[1], deltaX: 0, deltaY: 700 });
      await pause(400);
      const late = await p.ev("const box = document.querySelector('.sv-list'); const b = box.getBoundingClientRect(); const e = [...box.querySelectorAll('.sv-tile')].filter((t) => { const r = t.getBoundingClientRect(); return r.top > b.top + 40 && r.bottom < b.bottom - 60; }).at(-1); const r = e.getBoundingClientRect(); return { i: Number(e.dataset.i), x: r.left + r.width / 2, y: r.top + r.width / 2 };");
      for (const type of ['mousePressed', 'mouseReleased']) await p.tab.send('Input.dispatchMouseEvent', { type, x: late.x, y: late.y, button: 'left', clickCount: 1 });
      await pause(200);
      assert.equal(await p.ev(markJs), late.i, `${size}: the shot pressed is in hand`);
      await scrolledDown('with a late shot pressed');
      const rowAt = await p.ev("const r = document.querySelector('.sv-groups .grp-row[data-row=\"arrival-song\"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];");
      for (const type of ['mousePressed', 'mouseReleased']) await p.tab.send('Input.dispatchMouseEvent', { type, x: rowAt[0], y: rowAt[1], button: 'left', clickCount: 1 });
      await settled('arrival-song');
      await atHead('a version pressed in the left list', '0:00.0');

      // Into the next part: what Ferry plays starts 8 s into the film, so its first shot stands at
      // 0:08. That is its first shot, at the head of a grid that is not scrolled.
      await p.key('down');
      await settled('arrival-shorter');
      for (let k = 0; k < 30; k++) await p.key('right', 20);
      await pause(200);
      await scrolledDown('at shot 30');
      await p.key('down');
      await p.wait("return document.querySelector('.sv-empty')");
      await p.key('down');
      await settled('p2:now');
      const ferry = shots['part=p2'];
      assert.equal(ferry[0].film_in_s, 8, 'the made-up part starts 8 s into the film');
      await atHead('the next part, which starts 8 s into the film', '0:08');

      // Left and Right follow the shot in hand: down the list until it scrolls, each shot whole in
      // the box and clear of the fade at its foot, then back to the first, the grid at its head again.
      await p.key('up');
      await p.wait("return document.querySelector('.sv-empty')");
      await p.key('up');
      await settled('arrival-shorter');
      await atHead('Shorter again', '0:00.0');
      let moved = false;
      for (let k = 0; k < 36; k++) {
        await p.key('right', 40);
        const g = await p.ev(gridJs);
        assert.equal(await p.ev(markJs), k, `${size}: Right steps to shot ${k + 1}`);
        assert.ok(g.chosen && g.chosen.y >= 8 - 0.6 && g.chosen.bottom <= g.h - 32 + 12 + 0.6, `${size}: shot ${k + 1} in hand is whole in the box, clear of the fade at its foot (${JSON.stringify(g.chosen)} in ${g.h}, scrolled ${g.top})`);
        moved = moved || g.top > 0;
      }
      assert.ok(moved, `${size}: stepping right scrolled the grid to follow the shot in hand`);
      for (let k = 35; k > 0; k--) {
        await p.key('left', 40);
        const g = await p.ev(gridJs);
        assert.equal(await p.ev(markJs), k - 1, `${size}: Left steps back to shot ${k}`);
        assert.ok(g.chosen && g.chosen.y >= 4 - 0.6 && g.chosen.bottom <= g.h, `${size}: shot ${k} in hand is in the box (${JSON.stringify(g.chosen)} in ${g.h}, scrolled ${g.top})`);
      }
      const back = await p.ev(gridJs);
      assert.equal(back.top, 0, `${size}: back at the first shot the grid is at its head (${back.top})`);
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();

      // The steps on which the grid was once read as opening scrolled (test/language-1.test.mjs,
      // "down 3"): With the song with its first shot in hand, then three versions down, which ends
      // on what Ferry plays. Its first picture says 0:08 and the grid is at its head.
      const q = await open(chrome, `${d.url}shots-test.html#arrival-song`, { width: w, height: hgt });
      await q.wait("return document.querySelectorAll('.sv-tile img').length >= 8 && document.querySelector('.sv-large video')");
      await pause(500);
      await q.key('right', 400);
      for (let k = 0; k < 3; k++) await q.key('down', 400);
      await q.wait("return document.querySelector('.sv-groups .grp-row.chosen-band')?.dataset.row === 'p2:now' && document.querySelectorAll('.sv-tile img').length >= 9");
      await pause(350);
      const g = await q.ev(gridJs);
      assert.deepEqual([g.top, g.scrolled, g.tiles[0], g.first?.at, Math.round(g.first?.y ?? -1)], [0, false, 0, '0:08', 8], `${size}: three versions down from a shot in hand, the grid is at its head and its first shot stands at 0:08 in the film`);
      await q.shot(`${sz}-19-next-part-first-shot`);
      assert.deepEqual(q.errors, [], `${size}: no page errors on those steps`);
      await q.close();
    }
  } finally {
    await chrome.close?.();
    await d.close();
  }
});
