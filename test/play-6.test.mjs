// Pressing and dragging the player's line (src/board/film-player.js, app.js on.scrub), in headless Chrome on a made-up
// film of six parts, each 4 s in the film and in its movie. A press goes to its place; a drag holds the movie still and
// the picture follows the pointer, also past the player's edge; let go it plays on if it played and stays still if it
// stood still. The line is 5 high with its handle under the pointer and while dragged, and the clock says the place
// dragged to. In Play film the line is the whole film: a drag from Dawn into Ferry puts Ferry's movie in once, at the
// place, the place beside the player says Ferry's shot there, and let go the film plays on in Ferry. Skipped with a
// reason when Chrome is not installed, or with CUT0_TEST_CHROME=0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChrome, CHROME } from './cdp.mjs';
import { tmpDir } from './helpers.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { cardsFilm, painted } from './film-cards-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';

const PART = 4;
function film() {
  const f = cardsFilm({ n: 6, counts: [1, 1, 1, 1, 1, 1], plays: true });
  const parts = f.story.film.children;
  parts.forEach((p, i) => {
    Object.assign(p, { film_in_s: i * PART, film_out_s: (i + 1) * PART, duration_s: PART });
    Object.assign(p.cut, { duration_s: PART });
    p.cut.pieces[0].out_s = PART;
    p.preview.url = `/media/fixture/clip.mp4?part=${p.id}`;
  });
  Object.assign(f.story.film, { film_out_s: parts.length * PART, duration_s: parts.length * PART });
  const shot = (at, index, a, b, what) => ({ index, row: String(index), clip: `a00000000000000c${index}`, source_in_s: 0, source_out_s: b - a, duration_s: b - a, film_in_s: at + a, film_out_s: at + b, fps: 24, what });
  const reads = {
    p1: { project: 'film', total_shots: 1, shots: [shot(0, 1, 0, PART, 'First light on the water')] },
    p2: { project: 'film', total_shots: 3, shots: [shot(PART, 1, 0, 1.5, 'The ferry leaves the pier'), shot(PART, 2, 1.5, 2.8, 'Gulls over the wake'), shot(PART, 3, 2.8, PART, 'The far shore')] },
  };
  const of = (q) => q.get('part') ?? (q.get('version') ?? '').split('-')[0];
  f.answers['/api/board/shots'] = (q) => reads[of(q)] ?? { project: 'film', shots: [] };
  return f;
}
// Each movie the page begins to load, by the time it did.
const LOADS = "window.__loads = []; document.addEventListener('loadstart', (e) => { if (e.target.matches?.('video.chapter-play')) window.__loads.push([e.target.dataset.preview, performance.now()]); }, true);";
const SEEN = `const pl = document.querySelector('.film-player'); const v = pl?.querySelector('video'); const line = pl?.querySelector('.player-line');
  const now = document.querySelector('.film-now');
  return pl ? { part: pl.querySelector('.player-part').textContent, plays: v?.dataset.preview ?? null, t: v ? v.currentTime : null, paused: v ? v.paused : null, clock: pl.querySelector('.player-now').textContent,
    button: pl.querySelector('[data-command=play]')?.textContent ?? null, dragging: line.classList.contains('dragging'), high: line.firstChild.getBoundingClientRect().height,
    knob: { opacity: getComputedStyle(line.lastChild).opacity, x: line.lastChild.getBoundingClientRect().left + line.lastChild.getBoundingClientRect().width / 2 },
    shot: now && getComputedStyle(now).display !== 'none' ? now.querySelector('.facts-name')?.textContent ?? null : null, loads: window.__loads.length } : null;`;
const clock = (t) => { const s = Math.max(0, Math.floor(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

test('pressing and dragging the player\'s line', { skip, timeout: 300000 }, async (t) => {
  const movie = path.join(tmpDir('play-6-clip'), 'clip.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=320x180:r=24:d=${PART}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '12', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', movie]);
  const f = film();
  const d = await serveReal(f.story, { answers: f.answers, clip: movie });
  const chrome = await launchChrome();
  const open = async () => {
    const p = await openPage(chrome, d.url, { pictures: false, clock: `${painted(f.paint)};${LOADS}` });
    await p.wait("return document.querySelectorAll('.card.part .item img').length >= 5");
    await pause(400);
    const line = async () => p.ev("const r = document.querySelector('.film-player .player-line').getBoundingClientRect(); return { x: r.left, w: r.width, y: r.top + r.height / 2, bottom: r.bottom };");
    const mouse = (type, x, y, held = type !== 'mouseReleased') => p.tab.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !held ? 'none' : 'left', buttons: held ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
    return { p, line, mouse, seen: () => p.ev(SEEN) };
  };
  try {
    await t.test('a part from its card: a press goes there; a drag follows the pointer, also past the player; let go it plays on, or stays still', async () => {
      const { p, line, mouse, seen } = await open();
      try {
        await p.press('.card[data-key="part:p2"] .picture-play', 200);
        await p.wait(`const s = (() => { ${SEEN} })(); return s?.t > 0.3 && s;`);
        let L = await line();
        // A press at a quarter.
        await mouse('mousePressed', L.x + 0.25 * L.w, L.y);
        await mouse('mouseReleased', L.x + 0.25 * L.w, L.y);
        let s = await seen();
        assert.ok(Math.abs(s.t - 0.25 * PART) < 0.08, `a press at a quarter goes there: ${s.t}`);
        await pause(400);
        s = await seen();
        assert.ok(!s.paused && s.t > 0.25 * PART + 0.15, `and it plays on: ${JSON.stringify(s)}`);
        // A drag from a fifth to seven tenths, in steps.
        await mouse('mousePressed', L.x + 0.2 * L.w, L.y);
        const steps = [];
        for (const share of [0.3, 0.4, 0.5, 0.6, 0.7]) {
          await mouse('mouseMoved', L.x + share * L.w, L.y);
          await pause(150);
          s = await seen();
          steps.push([share, +s.t.toFixed(3), s.clock]);
          assert.ok(Math.abs(s.t - share * PART) < 0.08, `the picture follows the pointer: ${JSON.stringify(steps)}`);
          assert.equal(s.clock, clock(share * PART), 'and the clock says where the pointer is');
          assert.deepEqual([s.paused, s.dragging, s.button], [true, true, 'Pause'], 'held still while it lasts; still Pause, as it plays on after');
          assert.ok(Math.abs(s.knob.x - (L.x + share * L.w)) < 1.5, `the handle at the pointer: ${s.knob.x}`);
          assert.equal(s.high, 5, 'the line 5 high while dragged');
          assert.equal(s.knob.opacity, '1');
        }
        await mouse('mouseReleased', L.x + 0.7 * L.w, L.y);
        await pause(400);
        s = await seen();
        assert.ok(!s.paused && s.t > 0.7 * PART + 0.15 && !s.dragging, `let go it plays on from there: ${JSON.stringify(s)}`);
        t.diagnostic(`steps (share, time, clock): ${JSON.stringify(steps)}`);
        // Out past the player's foot and edge, and let go there.
        L = await line();
        await mouse('mousePressed', L.x + 0.3 * L.w, L.y);
        await mouse('mouseMoved', L.x + 0.5 * L.w, L.bottom + 300);
        await pause(150);
        s = await seen();
        assert.ok(Math.abs(s.t - 0.5 * PART) < 0.08, `a drag far under the player goes on: ${s.t}`);
        await mouse('mouseMoved', L.x + L.w + 200, L.bottom + 300);
        await pause(150);
        s = await seen();
        assert.ok(s.t > PART - 0.1, `past its end, the end: ${s.t}`);
        await mouse('mouseMoved', L.x + 0.15 * L.w, L.bottom + 300);
        await mouse('mouseReleased', L.x + 0.15 * L.w, L.bottom + 300);
        await pause(300);
        s = await seen();
        assert.ok(!s.paused && Math.abs(s.t - 0.15 * PART - 0.3) < 0.25, `let go out there, it plays on from where the pointer was: ${s.t}`);
        // Stood still first: a press there leaves it still.
        await p.press('.film-player [data-command="play"]', 200);
        L = await line();
        await mouse('mousePressed', L.x + 0.5 * L.w, L.y);
        await mouse('mouseMoved', L.x + 0.6 * L.w, L.y);
        await mouse('mouseReleased', L.x + 0.6 * L.w, L.y);
        await pause(400);
        s = await seen();
        assert.ok(s.paused && Math.abs(s.t - 0.6 * PART) < 0.08 && s.button === 'Play', `stood still, it stays still there: ${JSON.stringify(s)}`);
        assert.ok(s.shot === 'The far shore' || s.t < 2.8, 'the place beside says the shot there');
        // Under the pointer the line grows and shows its handle; away from it, as before.
        await mouse('mouseMoved', L.x + 0.4 * L.w, L.y, false);
        await pause(250);
        s = await seen();
        assert.deepEqual([s.high, s.knob.opacity], [5, '1'], 'under the pointer: 5 high, the handle');
        await mouse('mouseMoved', 4, 4, false);
        await pause(250);
        s = await seen();
        assert.deepEqual([s.high, s.knob.opacity], [3, '0'], 'away: 3 high, no handle');
        assert.deepEqual(p.errors, []);
      } finally { await p.close(); }
    });

    await t.test('Play Film: a drag from Dawn into Ferry puts Ferry in at that place, the shot beside follows, and the film plays on there', async () => {
      const { p, line, mouse, seen } = await open();
      try {
        await p.press('.chapter-fixed .frame-line .play-button', 300);
        let s = await p.wait(`const s = (() => { ${SEEN} })(); return s?.part === 'Dawn' && s.t > 0.3 && s;`);
        const long = 6 * PART;
        const L = await line();
        const x = (film) => L.x + (film / long) * L.w;
        await mouse('mousePressed', x(2), L.y);
        await pause(100);
        const before = (await seen()).loads;
        const steps = [];
        for (const at of [3, 3.8, 4.6, 5.2, 5.6]) {
          await mouse('mouseMoved', x(at), L.y);
          await pause(200);
          s = await seen();
          steps.push([at, s.part, +s.t.toFixed(3), s.clock, s.shot]);
          const [part, from] = at < PART ? ['Dawn', 0] : ['Ferry', PART];
          assert.equal(s.part, part, `the part at that place: ${JSON.stringify(steps)}`);
          assert.ok(Math.abs(s.t - (at - from)) < 0.1, `at its place in that part: ${JSON.stringify(steps)}`);
          assert.equal(s.clock, clock(at), 'the clock, the film\'s');
          assert.equal(s.paused, true, 'held still');
        }
        assert.equal(s.plays, 'pv-p2');
        assert.equal(s.shot, 'Gulls over the wake', 'the place beside says Ferry\'s shot at 1.6 s');
        assert.ok(s.loads - before <= 2, `one load into Ferry at most, and the next part's: ${s.loads - before}`);
        await mouse('mouseReleased', x(5.6), L.y);
        await pause(500);
        s = await seen();
        assert.ok(s.part === 'Ferry' && !s.paused && s.t > 1.6 + 0.2, `let go, the film plays on in Ferry from there: ${JSON.stringify(s)}`);
        assert.equal(await p.ev("return document.querySelector('.film-player .card-end').textContent;"), '2 of 6');
        t.diagnostic(`steps (film s, part, time, clock, shot): ${JSON.stringify(steps)}`);
        await p.key('Right', 400);
        assert.equal((await seen()).part, 'Valley', 'Right as before');
        assert.deepEqual(p.errors, []);
      } finally { await p.close(); }
    });
  } finally { await chrome.close(); await d.close(); }
});
