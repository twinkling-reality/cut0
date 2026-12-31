// Beside the playing part, the shot on screen now (src/board/chapters.js nowOf, app.js, shot-at.js, film-player.js), in
// headless Chrome on a made-up film of six parts whose movies are one made-up clip of 4 s. Ferry's shots read gives three
// shots: one with what it is, why and a technique cut0 found; one with only what it is; one with nothing but its clip,
// which the agent names a method for. While Ferry plays from its card the place beside the player says the shot on
// screen and goes to the next after its cut, only with the rows the shot has; the player takes the room for it as it
// does for a question; Shots beside Pause opens the Shots page at that shot. Nothing of it at rest, and a question in
// hand keeps its place. A standing rule of his that a shot breaks says so in its own words, in the fault colour; what is
// only suggested never does. Play film carries the place across the switch to the next part. Skipped with a reason when Chrome is not installed, or with CUT0_TEST_CHROME=0.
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

const MATCH = { concept: 'match-cut', label: 'Match cut', line: 'The rail lines up with the horizon of the shot before.' };
// Made-up words, exactly `n` letters long, ending in a whole word.
const WORDS = 'the ferry turns slowly past the harbour wall while gulls follow the wake and the light goes from grey to gold'.split(' ');
const long = (n) => { let s = ''; for (let i = 0; s.length < n; i++) s += `${s ? ' ' : ''}${WORDS[i % WORDS.length]}`; s = s.slice(0, n); return s.replace(/.$/, 'x'); };
const LONG = { what: long(929), why: long(1829), line: long(84) };
function film({ question = false, rules = false, wordy = false } = {}) {
  const f = cardsFilm({ n: 6, counts: [1, 1, 1, 1, 1, 1], plays: true });
  const parts = f.story.film.children;
  for (const p of parts) p.preview.url = `/media/fixture/clip.mp4?part=${p.id}`;
  if (question) parts[1].choices.push({ id: 'd-1', kind: 'decision', choice: 'd-1', question: 'Should the gulls hold a beat longer?', context: null, by: parts[1].choices[0].options[0].by, status: 'open', ruling: null, time: '2026-12-16T14:10:00Z',
    options: [{ id: 'd-1-1', label: 'Hold it', status: 'open' }, { id: 'd-1-2', label: 'Move on', status: 'open' }] });
  // Ferry's shots, placed in the film from where Ferry starts, as the engine gives them.
  const at = parts[1].film_in_s;
  const shot = (index, a, b, more) => ({ index, row: String(index), clip: `a00000000000000c${index}`, source_in_s: 0, source_out_s: b - a, duration_s: b - a, film_in_s: at + a, film_out_s: at + b, fps: 24, ...more });
  const ferry = { project: 'film', version: 'sc2', fps: 24, duration_s: 4, total_shots: 3, shots: [
    shot(1, 0, 1.5, wordy ? { what: LONG.what, why: LONG.why, techniques: [{ ...MATCH, line: LONG.line }] } : { what: 'The ferry leaves the pier', why: 'It opens on the move.', techniques: [MATCH] }),
    shot(2, 1.5, 2.8, { what: 'Gulls over the wake' }),
    shot(3, 2.8, 4, { method: 'Hold' }),
  ] };
  const dawn = { project: 'film', version: 'sc1', fps: 24, total_shots: 1, shots: [{ ...shot(1, 0, 4, { what: 'First light on the water' }), film_in_s: parts[0].film_in_s, film_out_s: parts[0].film_in_s + 4 }] };
  const asked = [];
  const of = (q, id) => q.get('part') === id || (q.get('version') ?? '').startsWith(`${id}-`);
  f.answers['/api/board/shots'] = (q) => { if (!q.get('without')) asked.push(Object.fromEntries(q)); return of(q, 'p2') ? ferry : of(q, 'p1') ? dawn : { project: 'film', shots: [] }; };
  // His rules: one Ferry's second shot breaks (and a shot of another version), one nothing breaks, one only suggested.
  const ruled = [];
  if (rules) {
    const in2 = parts[1].choices[0].options[0].id;
    f.answers['/api/board/rules'] = { project: 'film', rules: [
      { id: 'r1', text: 'No shot shorter than two seconds', reach: { level: 'work' }, broken: [{ version: in2, label: 'Ferry v1', part: 'p2', in_film: true, breaks: 1, shots: 1 }] },
      { id: 'r2', text: 'Hold on a face before a cut', reach: { level: 'work' }, broken: [] },
    ], suggested: [{ id: 's1', text: 'Cut on the beat of the song', reach: { level: 'work' } }], broken_in_film: [] };
    f.answers['/api/board/rules/one'] = (q) => { ruled.push(q.get('rule')); return q.get('rule') === 'r1' ? { project: 'film', shots: [{ version: in2, label: 'Ferry v1', part: 'p2', in_film: true, shot: 2 }, { version: 'p5-v1', shot: 1 }] } : { project: 'film', shots: [] }; };
  }
  return { ...f, asked, ruled };
}
const SEEN = `const now = document.querySelector('.film-now'); const pl = document.querySelector('.film-player'); const v = pl?.querySelector('video'); const r = (e) => e && e.getBoundingClientRect();
  return { now: now && getComputedStyle(now).display !== 'none' ? { head: now.querySelector('.facts-name')?.textContent ?? null, small: now.querySelector('.facts-small')?.textContent ?? null,
      rows: [...now.querySelectorAll('.facts-rows > div')].map((d) => [d.dataset.row, d.querySelector('dt').textContent, d.querySelector('dd').textContent, d.querySelector('dd .named')?.textContent ?? null]), left: r(now).left, right: r(now).right } : null,
    player: pl ? { t: v?.currentTime ?? null, paused: v?.paused ?? null, right: r(pl).right, w: r(pl).width, buttons: [...pl.querySelectorAll('.picture-play')].filter((b) => b.getClientRects().length).map((b) => b.textContent) } : null,
    picture: (() => { const b = r(pl?.querySelector('.player-picture')); return b ? Math.round(b.width) + ' by ' + Math.round(b.height) : null; })(),
    question: !!document.querySelector('.film-known.beside'), shots: document.querySelector('.shots-view') ? { what: document.querySelector('.shots-view .sv-words .sv-what')?.textContent ?? null, sub: document.querySelector('.shots-view .sv-words .sv-sub')?.textContent ?? null } : null };`;
const LOOK = (...of) => `const keys = ['backgroundColor', 'height', 'borderTopLeftRadius', 'boxShadow', 'fontSize', 'fontWeight', 'paddingLeft', 'paddingRight', 'color', 'letterSpacing'];
  return ${JSON.stringify(of)}.map((s) => { const e = document.querySelector(s); return e && Object.fromEntries(keys.map((k) => [k, getComputedStyle(e)[k]])); });`;

test('beside the playing part, the shot on screen now', { skip, timeout: 300000 }, async (t) => {
  const movie = path.join(tmpDir('play-5-clip'), 'clip.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', movie]);
  const chrome = await launchChrome();
  const page = async (d, f, size = {}) => {
    const p = await openPage(chrome, d.url, { pictures: false, clock: painted(f.paint), ...size });
    await p.wait("return document.querySelectorAll('.card.part .item img').length >= 5");
    await pause(400);
    return p;
  };
  try {
    await t.test('it follows the movie, with only the rows each shot has; Shots opens the Shots page at it; nothing at rest', async () => {
      const f = film();
      const d = await serveReal(f.story, { answers: f.answers, clip: movie });
      const p = await page(d, f);
      try {
        const seen = () => p.ev(SEEN);
        let s = await seen();
        assert.deepEqual([s.now, s.player], [null, null], 'at rest nothing of it');
        assert.equal(f.asked.length, 0, 'and nothing is read for it');
        const wide = await p.ev("return innerWidth;");
        await p.press('.card[data-key="part:p2"] .picture-play', 200);
        s = await p.wait(`const s = (() => { ${SEEN} })(); return s.now?.head === 'The ferry leaves the pier' && s.player.t > 0.2 && s;`);
        assert.equal(s.now.small, 'Shot 1 of 3, 0:00');
        assert.deepEqual(s.now.rows, [['technique', 'Technique', `Match cut ${MATCH.line}`, 'Match cut'], ['why', 'Why', 'It opens on the move.', null]], 'its technique by name with its line, then why');
        assert.ok(s.player.right <= s.now.left - 23.5, `the player gives the place its room: ${s.player.right} ${s.now.left}`);
        assert.ok(s.now.right <= wide, 'inside the window');
        assert.deepEqual(s.player.buttons, ['Pause', 'Shots'], 'two buttons on the picture: Pause, then Shots');
        await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 790 });
        await pause(300);
        const [pauseLook, shotsLook] = await p.ev(LOOK('.film-player [data-command="play"]', '.film-player [data-command="shots"]'));
        assert.deepEqual(shotsLook, pauseLook, 'Shots looks as Pause does');
        assert.equal(f.asked.length, 1, `read once when it starts: ${JSON.stringify(f.asked)}`);
        // After its cut, the next shot: only what it is, so no rows.
        s = await p.wait(`const s = (() => { ${SEEN} })(); return s.player.t >= 1.55 && s.player.t < 2.7 && s;`, 8000);
        assert.deepEqual([s.now.head, s.now.small, s.now.rows], ['Gulls over the wake', 'Shot 2 of 3, 0:01', []], 'the next shot after its cut, no row where it has nothing');
        await p.press('.film-player [data-command="play"]', 300);
        s = await seen();
        assert.deepEqual([s.player.paused, s.now.head, s.player.buttons], [true, 'Gulls over the wake', ['Play', 'Shots']], 'stood still, it stays at that shot');
        // The third: no what, so its number; the agent's method as its word.
        await p.ev("document.querySelector('.film-player video').currentTime = 3.2;");
        s = await p.wait(`const s = (() => { ${SEEN} })(); return s.now?.small?.startsWith('Shot 3') && s;`);
        assert.deepEqual([s.now.head, s.now.rows], ['Shot 3', [['agent-technique', 'Technique', 'Hold, its agent says', null]]]);
        assert.equal(f.asked.length, 1, 'still read once');
        await p.press('.film-player [data-command="shots"]', 300);
        s = await p.wait(`const s = (() => { ${SEEN} })(); return s.shots?.sub && s;`, 8000);
        assert.deepEqual([s.player?.t ?? null, s.shots], [null, { what: 'Shot 3', sub: '3 of 3' }], 'Shots: what played stops, and the Shots page opens at the shot that was on screen');
        await p.key('Esc', 500);
        s = await seen();
        assert.deepEqual([s.shots, s.player, s.now], [null, null, null], 'Esc there: back to the film at rest');
        assert.deepEqual(p.errors, []);
      } finally { await p.close(); await d.close(); }
    });

    await t.test('Return does what Shots does; Esc closes it all', async () => {
      const f = film();
      const d = await serveReal(f.story, { answers: f.answers, clip: movie });
      const p = await page(d, f);
      try {
        await p.press('.card[data-key="part:p2"] .picture-play', 200);
        await p.wait(`const s = (() => { ${SEEN} })(); return s.now?.small?.startsWith('Shot 2') && s;`, 8000);
        await p.key('Return', 300);
        const s = await p.wait(`const s = (() => { ${SEEN} })(); return s.shots?.sub && s;`, 8000);
        assert.deepEqual(s.shots, { what: 'Gulls over the wake', sub: '2 of 3' });
      } finally { await p.close(); await d.close(); }
    });

    await t.test('a standing rule of his the shot breaks, in its own words in the fault colour; never a suggestion', async () => {
      const f = film({ rules: true });
      const d = await serveReal(f.story, { answers: f.answers, clip: movie });
      const p = await page(d, f);
      try {
        await p.press('.card[data-key="part:p2"] .picture-play', 200);
        let s = await p.wait(`const s = (() => { ${SEEN} })(); return s.now?.small?.startsWith('Shot 1') && s;`);
        assert.deepEqual(s.now.rows.map((r) => r[0]), ['technique', 'why'], 'the first shot breaks none');
        s = await p.wait(`const s = (() => { ${SEEN} })(); return s.now?.small?.startsWith('Shot 2') && s.now.rows.length && s;`, 8000);
        assert.deepEqual(s.now.rows, [['breaks', 'Breaks', 'No shot shorter than two seconds', null]], 'the second breaks the rule, in its own words');
        const [colour, fault] = await p.ev("return [getComputedStyle(document.querySelector('.film-now [data-row=breaks] dd .fault')).color, getComputedStyle(document.documentElement).getPropertyValue('--fault').trim()];");
        assert.equal(fault, 'light-dark(#c2410c, #fb923c)');
        assert.equal(colour, 'rgb(194, 65, 12)', 'in the fault colour');
        assert.deepEqual(f.ruled, ['r1'], 'only the standing rule that version breaks is read, once; never the suggestion');
      } finally { await p.close(); await d.close(); }
    });

    await t.test('Play Film: the place follows across the switch to the next part', async () => {
      const f = film();
      const d = await serveReal(f.story, { answers: f.answers, clip: movie });
      const p = await page(d, f);
      try {
        await p.press('.chapter-fixed .frame-line .play-button', 300);
        let s = await p.wait(`const s = (() => { ${SEEN} })(); return s.now?.head && s;`);
        assert.deepEqual([s.now.head, s.now.small], ['First light on the water', 'Shot 1 of 1, 0:00'], 'Dawn first');
        s = await p.wait(`const s = (() => { ${SEEN} })(); return s.now?.head === 'The ferry leaves the pier' && s;`, 12000);
        assert.equal(await p.ev("return document.querySelector('.player-part').textContent;"), 'Ferry', 'then Ferry, its own first shot');
        assert.deepEqual(s.player.buttons, ['Pause', 'Shots']);
        // In the film's clock, as the player's foot: Ferry starts at 0:24 in the film.
        const at = f.story.film.children[1].film_in_s;
        assert.equal(s.now.small, `Shot 1 of 3, 0:${Math.floor(at)}`, 'the film\'s time, not the part\'s');
        s = await p.wait(`const s = (() => { ${SEEN} })(); return s.now?.small?.startsWith('Shot 2') && s;`, 8000);
        assert.equal(s.now.small, `Shot 2 of 3, 0:${Math.floor(at + 1.5)}`);
        assert.equal(await p.ev("return document.querySelector('.player-now').textContent;"), `0:${Math.floor(at + 1.5)}`, 'the same as the player\'s foot as the shot comes');
        await p.key('Esc', 400);
        s = await p.ev(SEEN);
        assert.deepEqual([s.player, s.now], [null, null], 'Esc: nothing of it stays');
        assert.deepEqual(p.errors, []);
      } finally { await p.close(); await d.close(); }
    });

    for (const [w, h] of [[1440, 900], [1024, 768]]) {
      await t.test(`long words at ${w}: cut after a whole word by lines, whole on the Shots page, never past the commands`, async () => {
        const f = film({ wordy: true });
        const d = await serveReal(f.story, { answers: f.answers, clip: movie });
        const p = await page(d, f, { width: w, height: h });
        try {
          await p.press('.card[data-key="part:p2"] .picture-play', 200);
          await p.wait("return document.querySelector('.film-now [data-row=why]') && document.querySelector('.film-player video').currentTime > 0.3");
          await p.ev("document.querySelector('.film-player [data-command=play]').click();");
          await pause(300);
          const s = await p.ev(`const now = document.querySelector('.film-now'); const lines = (e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight));
            const of = (e) => ({ text: e.textContent, lines: lines(e) });
            return { head: of(now.querySelector('.facts-name')), why: of(now.querySelector('[data-row=why] dd')), line: of(now.querySelector('[data-row=technique] dd')),
              bottom: now.getBoundingClientRect().bottom, keys: document.querySelector('.chapter-fixed .frame-commands').getBoundingClientRect().top };`);
          // Cut after a whole word of the whole: what stands is how the whole begins, and a space or a stop came next.
          const cutOf = (shown, whole) => { const kept = shown.replace(/\u2026$/, ''); return shown.endsWith('\u2026') && whole.startsWith(kept) && /[\s,;:.]/.test(whole[kept.length]); };
          assert.ok(s.head.lines <= 3 && cutOf(s.head.text, LONG.what), `the heading at three lines, cut after a word: ${JSON.stringify(s.head)}`);
          assert.ok(s.why.lines <= 4 && cutOf(s.why.text, LONG.why), `why at four lines: ${JSON.stringify(s.why)}`);
          assert.ok(s.line.lines <= 2, `the technique's line at two: ${JSON.stringify(s.line)}`);
          assert.ok(s.line.text === `Match cut ${LONG.line}` || cutOf(s.line.text, `Match cut ${LONG.line}`), 'whole where it fits, else cut after a word');
          assert.ok(s.head.lines === 3 && s.why.lines === 4, 'each uses the lines it has');
          assert.ok(s.bottom <= s.keys - 15.5, `the place stays above the commands: ${s.bottom} ${s.keys}`);
          t.diagnostic(`${w}: the heading ${s.head.text.length} of ${LONG.what.length} letters, why ${s.why.text.length} of ${LONG.why.length}, the technique's line ${s.line.text.length - 10} of ${LONG.line.length} in ${s.line.lines} lines`);
          await p.press('.film-player [data-command="shots"]', 300);
          const whole = await p.wait("const e = document.querySelector('.shots-view .sv-words .sv-what'); return e && [e.textContent, document.querySelector('.shots-view .sv-words [data-why=said]')?.textContent ?? null];", 8000);
          assert.deepEqual(whole, [LONG.what, LONG.why], 'the whole words on the Shots page');
          assert.deepEqual(p.errors, []);
        } finally { await p.close(); await d.close(); }
      });
    }

    for (const how of ['fail', 'empty']) {
      await t.test(`a shots read that ${how === 'fail' ? 'is refused' : 'has no shots'}: the player at its full width, nothing beside it, no Shots`, async () => {
        const f = film();
        f.answers['/api/board/shots'] = how === 'fail' ? 'fail' : () => ({ project: 'film', total_shots: 0, shots: [] });
        const d = await serveReal(f.story, { answers: f.answers, clip: movie });
        const p = await page(d, f);
        try {
          await p.press('.card[data-key="part:p2"] .picture-play', 200);
          let s = await p.wait(`const s = (() => { ${SEEN} })(); return s.player?.t > 0.7 && s;`);
          assert.deepEqual(p.errors.map((e) => String(e).split('\n')[0]), [], 'nothing on the page throws while it plays');
          assert.ok(s.player.w > 900, `the player at its full width: ${s.player.w}`);
          assert.deepEqual([s.now, s.player.buttons], [null, ['Pause']], 'nothing beside it, and only Pause on the picture');
          await p.press('.film-player [data-command="play"]', 300);
          s = await p.ev(SEEN);
          assert.deepEqual([s.player.paused, s.player.buttons], [true, ['Play']], 'Pause stands it still and turns to Play');
          assert.deepEqual(p.errors, [], 'and nothing on the page throws');
        } finally { await p.close(); await d.close(); }
      });
    }

    await t.test('a question in hand keeps its place beside the player', async () => {
      const f = film({ question: true });
      const d = await serveReal(f.story, { answers: f.answers, clip: movie });
      const p = await page(d, f, { width: 1024, height: 768 });
      try {
        await p.press('.card[data-key="part:p2"] .card-name, .card[data-key="part:p2"]', 400);
        await p.wait("return !!document.querySelector('.film-known')");
        await p.key('Space', 400);
        const s = await p.wait(`const s = (() => { ${SEEN} })(); return s.player?.t > 0.2 && s;`);
        assert.deepEqual([s.question, s.now], [true, null], 'the question beside it, not the shot');
        assert.deepEqual(s.player.buttons, ['Pause'], 'and no Shots on the picture');
        assert.equal(await p.ev("return document.querySelector('.film-known.beside').getBoundingClientRect().width;"), 400, 'at 1024 the question keeps its 400');
      } finally { await p.close(); await d.close(); }
    });

    for (const [w, h] of [[1024, 768], [1100, 700], [1280, 800], [1440, 900]]) {
      await t.test(`the player and the place at ${w}`, async () => {
        const f = film();
        const d = await serveReal(f.story, { answers: f.answers, clip: movie });
        const p = await page(d, f, { width: w, height: h });
        try {
          await p.press('.card[data-key="part:p2"] .picture-play', 200);
          const s = await p.wait(`const s = (() => { ${SEEN} })(); return s.now?.head && s.player.t > 0.7 && s;`);
          assert.ok(s.player.right <= s.now.left - 23.5 && s.now.right <= w, JSON.stringify([s.player, s.now.left, s.now.right]));
          assert.equal(s.now.right - s.now.left, w >= 1200 ? 400 : 320, 'the place is 400 wide in a window of 1200 or more, 320 under it');
          t.diagnostic(`${w}: player ${Math.round(s.player.w)} wide, its picture ${s.picture}, the place ${Math.round(s.now.right - s.now.left)}`);
        } finally { await p.close(); await d.close(); }
      });
    }
  } finally { await chrome.close(); }
});
