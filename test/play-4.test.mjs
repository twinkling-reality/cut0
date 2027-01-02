// Play film in the top line never gives way (src/board/frame.js frameLine, chapters.js, board.css): when the line runs
// out of room the film's length goes first, then the film's name is cut with its three dots, and Play film stays whole
// in the line. In headless Chrome at 1024, 1100 and 1280 wide, with a made-up name of 12 letters and a long one, on the Film
// page and on Breakdown, where the line has no Play film and is as it was. Skipped with a reason when Chrome is not
// installed, or with CUT0_TEST_CHROME=0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { cardsFilm, painted } from './film-cards-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';

const SHORT = 'Harbour days';
const LONG = 'Imported from the earlier board, with everything the summer left in it';
// Where each thing of the top line stands, and whether it is seen in the line (its top inside the line's 22 px, give
// or take the 3 px a button reaches past it).
const LINE = (scope) => `const at = (e) => { if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
  const line = document.querySelector('${scope} .frame-line'); const L = at(line);
  const seen = (e) => { const b = at(e); return !!b && b.top >= L.top - 4 && b.bottom <= L.bottom + 4; };
  const name = line.querySelector('.frame-title'); const count = line.querySelector('.frame-count, .pg-count'); const play = line.querySelector('.play-button'); const views = line.querySelector('.frame-views');
  return { text: name.textContent, whole: name.scrollWidth <= name.clientWidth + 1, dots: getComputedStyle(name).textOverflow, name: at(name), count: count && seen(count), play: play && { seen: seen(play), ...at(play) }, views: at(views) };`;

test('Play film stays in the top line; the length and then the name give way', { skip, timeout: 240000 }, async (t) => {
  const f = cardsFilm({ n: 6, plays: true });
  const chrome = await launchChrome();
  try {
    for (const title of [SHORT, LONG]) {
      const d = await serveReal(f.story, { answers: f.answers, title });
      try {
        for (const [w, h] of [[1024, 768], [1100, 700], [1280, 800]]) {
          await t.test(`${title.length} letters at ${w}`, async () => {
            const p = await openPage(chrome, d.url, { width: w, height: h, pictures: false, clock: painted(f.paint) });
            try {
              await p.wait("return document.querySelectorAll('.card.part .item img').length >= 5");
              await pause(400);
              const s = await p.ev(LINE('.chapter-fixed'));
              assert.equal(s.text, title);
              assert.ok(s.play?.seen, `Play film is in the line: ${JSON.stringify(s.play)}`);
              const row = await p.ev("const m = document.querySelector('.chapter-fixed .frame-view-mark'); return Math.min(document.querySelector('.chapter-fixed .frame-views').getBoundingClientRect().left, m ? m.getBoundingClientRect().left : Infinity);");
              assert.ok(s.play.right <= row - 12, `and stands 12 clear of the row of views and the current page's marks: ${s.play.right} ${row}`);
              assert.ok(s.name.right <= s.play.left - 11.5, `the name ends before it: ${s.name.right} ${s.play.left}`);
              if (title === SHORT) assert.deepEqual([s.whole, s.count], [true, true], 'a short name stands whole, with the length');
              // A long name takes 280 px of its tab at the most, and 180 where there is less room; where that is too much beside the length, the length gives way first.
              if (title === LONG) assert.deepEqual([Math.round(s.name.right - s.name.left), s.count], [w === 1280 ? 280 : 180, w !== 1100]);
              if (!s.whole) assert.equal(s.dots, 'ellipsis', 'a name cut ends in its dots');
              t.diagnostic(`${w} ${title.length}: name ${s.whole ? 'whole' : 'cut'} ${Math.round(s.name.left)} to ${Math.round(s.name.right)}, length ${s.count ? 'shown' : 'gone'}, Play Film ${Math.round(s.play.left)} to ${Math.round(s.play.right)} top ${Math.round(s.play.top)}, views from ${Math.round(s.views.left)}`);
              // Another view's line has no Play film and is as it was.
              await p.ev("[...document.querySelectorAll('.frame-view')].find((v) => v.dataset.view === 'footage').click();");
              await p.wait("return !!document.querySelector('body > .page .frame-line .frame-title')");
              await pause(300);
              const b = await p.ev(LINE('body > .page'));
              assert.equal(b.play, null, 'no Play film on Footage');
              assert.equal(b.text, title);
              assert.ok(b.name.right <= b.views.left, 'the name ends before the row of views');
              if (title === SHORT) assert.equal(b.whole, true);
              assert.deepEqual(p.errors, []);
            } finally { await p.close(); }
          });
        }
      } finally { await d.close(); }
    }
  } finally { await chrome.close(); }
});
