// Space and the card say the same: wherever Space plays, the card has Play, and what he plays a
// question for stays beside the movie, with its answers. Read off the page in headless Chrome on made-up
// films; skipped with a reason when Chrome is not installed, or with CUT0_TEST_CHROME=0.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { waitingFilm, THINGS } from './next-made.mjs';
import { openPage, pause } from './next-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
// Every movie of the film made: there is something to play at each part and version that has a picture.
const ready = (x) => {
  if (!x || typeof x !== 'object') return;
  if (x.preview) Object.assign(x.preview, { status: 'ready', url: '/media/fixture/made.mp4' });
  for (const v of Object.values(x)) if (v !== x.preview) ready(v);
};
// What plays, what the corner offers, and the question beside the movie.
const NOW = `const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
  const v = document.querySelector('.film-player video'); const shown = (e) => !!e && getComputedStyle(e).visibility !== 'hidden' && e.getClientRects().length > 0;
  return { plays: !!v, play: document.querySelector('.film-known [data-command="play"]')?.textContent ?? null, space: [...document.querySelectorAll('.chapter-fixed .frame-command')].filter((e) => e.querySelector('.frame-key').textContent === 'Space').map((e) => e.querySelector('.frame-label').textContent)[0] ?? null,
    cmds: document.querySelectorAll('.chapter-fixed .frame-command').length, movie: v && box(v.parentNode), question: shown(document.querySelector('.reading-question')) ? { text: document.querySelector('.reading-question').textContent, at: box(document.querySelector('.reading-question').parentNode) } : null,
    answers: [...document.querySelectorAll('.reading-choice')].filter(shown).length, bar: box(document.querySelector('.chapter-fixed .frame-commands')).y };`;

for (const [width, height] of [[1380, 800], [1100, 700]]) {
  test(`at whatever waits its card offers Play when Space plays, and the question stays beside the movie, ${width} by ${height}`, { skip, timeout: 400000 }, async (t) => {
    const chrome = await launchChrome();
    const f = waitingFilm(THINGS.length);
    f.breaks('p7', 'b401');
    ready(f.story);
    f.answers['/api/board/said'] = { project: 'film', said: [1, 2, 3, 4, 5].map((n) => ({ id: `k${n}`, how: 'ask', text: `Made-up line ${n}.`, time: `2026-01-0${n}T10:00:00Z`, part: 'p1' })) };
    const d = await serveReal(f.story, { answers: f.answers, refuse: f.take });
    t.after(async () => { await chrome.close(); await d.close(); });
    const p = await openPage(chrome, d.url, { width, height });
    await p.ready();
    let played = 0;
    const same = async (at) => {
      const still = await p.ev(NOW);
      assert.ok(still.cmds <= 2, `${at}: at most two in the corner`);
      await p.key('Space', 450);
      const on = await p.ev(NOW);
      assert.equal(still.play, on.plays ? 'Play' : null, `${at}: its card says ${still.play}, Space ${on.plays ? 'plays' : 'does nothing'}`);
      if (!on.plays) return;
      played++;
      assert.equal(on.space, 'Pause', `${at}: while it plays`);
      if (still.question) {
        assert.equal(on.question?.text, still.question.text, `${at}: the question is seen while it plays`);
        assert.equal(on.answers, still.answers, `${at}: with its answers`);
        assert.ok(on.question.at.x >= on.movie.r && on.question.at.b <= on.bar, `${at}: beside the movie, over the corner (${JSON.stringify([on.question.at, on.movie, on.bar])})`);
      }
      await p.key('Esc', 450);
      assert.equal((await p.ev(NOW)).plays, false, `${at}: Escape ends it`);
    };
    const seen = new Set();
    for (let k = 0; k < THINGS.length + 3; k++) {
      await p.key('j', 500);
      const q = (await p.seen()).question;
      if (seen.has(q)) continue;
      seen.add(q);
      await same(String(q).slice(0, 50));
    }
    assert.ok(seen.size >= 12 && played >= 8, `${seen.size} waiting, ${played} played`);
    // A part and a version with nothing waiting.
    await p.ev("document.querySelector('.card.part').click();"); await p.key('Esc', 500); await p.press('.card.part', 700);
    await same('a part');
    await p.key('Down', 500);
    await same('a version');
    assert.deepEqual(p.errors, []);
  });
}
