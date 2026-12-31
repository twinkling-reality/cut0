// The Watch page (src/board/watch.js) where answers come late: what is noted stays on the shot, the time and the
// cut that are on the screen. In headless Chrome, on two made-up cuts with no movie, so that a place is pressed on
// the line; each read named in __slow comes that much later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { severalFilms } from './films-made.mjs';
import { tmpDir } from './helpers.mjs';
import { openPage, pause } from './next-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SLOW = `window.__slow = []; const was = window.fetch; window.fetch = async (u, o) => { const s = window.__slow.find((x) => String(u.url ?? u).includes(x[0])); if (s) await new Promise((r) => setTimeout(r, s[1])); return was(u, o); };`;
// Each cut: two shots of 2 s, by the clip.
const CUTS = { 'cut-1': ['a1', 'a2'], 'cut-2': ['b1', 'b2'] };
const id = (c) => `a${c.padStart(16, '0')}`;
const shotsOf = (name) => CUTS[name].map((c, i) => ({ index: i + 1, part: 'Day', row: String(i + 1), kind: 'pic', media: c, asset: id(c), src_in_s: 0, src_out_s: 2, film_in_s: i * 2, film_out_s: i * 2 + 2, note: '' }));
let movie = null;
const answers = {
  '/api/board/sent-films': () => ({ films: Object.keys(CUTS).map((name) => ({ name, current: name === 'cut-2', video_url: movie && `${movie}?name=${name}` })) }),
  '/api/board/sent-films/timeline': (q) => ({ name: q.get('name'), duration_s: 4, parts: [], shots: shotsOf(q.get('name')), pins: [], keeps: { kept: [], lost: [] } }),
  '/api/board/resolve': (q) => { const s = shotsOf(q.get('sequence').slice(5)).find((x) => q.get('t') < x.film_out_s); return { asset: s.asset, clip: s.asset, source_in_s: 0, source_out_s: 2, source_at_s: 0, clip_in_s: s.film_in_s, clip_out_s: s.film_out_s, scene: s.part, row: s.row, shot: { ...s } }; },
};

test('what is noted on Watch is of what is on the screen, however late the answers come', { skip, timeout: 300000 }, async (t) => {
  const chrome = await launchChrome();
  const made = severalFilms({ n: 1 });
  const clip = path.join(tmpDir('watch-page'), 'clip.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=navy:s=160x90:r=24:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', clip]);
  const d = await serveReal(() => made.stories.get('f1'), { answers, clip });
  t.after(async () => { await chrome.close(); await d.close(); });
  const open = async (slow = []) => {
    const p = await openPage(chrome, `${d.url}?project=film&view=watch`, { pictures: false, clock: SLOW });
    await p.wait("return document.querySelector('[data-testid=resolved-shot]') && document.querySelector('.wp-select')");
    await p.ev(`window.__slow = ${JSON.stringify(slow)}`);
    d.acts.length = 0;
    // A place on the line, in seconds.
    const at = (s, settle = 0) => p.ev(`const e = document.querySelector('.wp-scrubber'); const r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('click', { clientX: r.left + r.width * ${s} / 4, bubbles: true })); await new Promise((go) => setTimeout(go, ${settle}));`);
    const shot = () => p.ev("return document.querySelector('.wp-shot-sub').textContent.split(' ')[0]");
    const save = async (chip) => { await p.ev(`document.querySelector('[data-chip=${chip}]').click(); document.querySelector('[data-testid=watch-save-btn]').click()`); await p.wait("return !!document.querySelector('[data-testid=watch-toast]')"); };
    return { ...p, at, shot, save, done: async () => { assert.deepEqual(p.errors, []); await p.close(); } };
  };

  await t.test('two places pressed one after the other: the shot is that of the second', async () => {
    const p = await open([['t=1', 700]]);
    await p.at(1);
    await p.at(3, 1000);
    assert.equal(await p.shot(), 'b2');
    await p.save('keep');
    assert.deepEqual(d.acts.filter((x) => x.op === 'keep').map((x) => x.asset), [id('b2')]);
    await p.done();
  });

  await t.test('scrolled down, nothing of the page lies over the names of the pages at the top', async () => {
    const p = await open();
    const r = await p.ev(`const s = document.querySelector('.wp-scroll'); s.style.maxHeight = '300px'; s.scrollTop = 200; await new Promise((go) => setTimeout(go, 100)); const row = document.querySelector('.wp-top .frame-title').getBoundingClientRect(); const y = row.top + row.height / 2; const over = [40, innerWidth / 2, innerWidth - 40].map((x) => !!document.elementFromPoint(x, y)?.closest('.wp-scroll')); return [s.scrollTop > 50, s.getBoundingClientRect().top >= row.bottom, ...over];`);
    assert.deepEqual(r, [true, true, false, false, false]);
    await p.done();
  });

  await t.test('two cuts chosen one after the other: the shots are those of the second', async () => {
    const p = await open([['name=cut-1', 700]]);
    const choose = (name) => p.ev(`const e = document.querySelector('.wp-select'); e.value = 'sent:${name}'; e.dispatchEvent(new Event('change'))`);
    await choose('cut-1');
    await choose('cut-2');
    await pause(1000);
    await p.ev("window.__slow = [['/resolve', 5000]]");
    await p.at(1, 100);
    assert.equal(await p.shot(), 'b1');
    await p.done();
  });

  await t.test('what is typed while a note is being saved is there after it', async () => {
    const p = await open([['/api/owner/begin', 500]]);
    const type = (text) => p.ev(`const e = document.querySelector('[data-testid=watch-note-input]'); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input'))`);
    await p.at(1, 100);
    await type('too long');
    await p.ev("document.querySelector('[data-testid=watch-save-btn]').click()");
    await type('and the next one');
    await p.wait("return !!document.querySelector('[data-testid=watch-toast]')");
    assert.deepEqual(d.acts.map((x) => x.text), ['too long']);
    const field = () => p.ev("return document.querySelector('[data-testid=watch-note-input]').value");
    assert.equal(await field(), 'and the next one');
    await p.done();
    // With nothing typed meanwhile the field is empty, and the words are not said again of the next shot.
    const q = await open();
    await q.at(1, 100);
    await q.ev("const e = document.querySelector('[data-testid=watch-note-input]'); e.value = 'too long'; e.dispatchEvent(new Event('input'))");
    await q.save('note');
    await q.at(3, 100);
    await q.save('keep');
    assert.deepEqual(d.acts.filter((x) => x.text === 'too long').map((x) => x.op), ['note']);
    await q.done();
  });

  await t.test('a moment just before a cut is said by the second it is in, and stays on its shot', async () => {
    const p = await open();
    await p.at(1.997, 100);
    assert.match(await p.ev("return document.querySelector('[data-testid=tap-to-note-btn]').textContent"), /0:01$/);
    await p.save('cut');
    assert.equal(d.acts[0].origin, 'watch:cut-2:1.99');
    await p.done();
  });

  await t.test('the line can be pressed again and again', async () => {
    const p = await open();
    for (const [s, clip] of [[1, 'b1'], [3, 'b2'], [1, 'b1']]) { await p.at(s, 100); assert.equal(await p.shot(), clip); }
    await p.done();
  });

  await t.test('the movie of another cut is the one that plays and is noted on', async () => {
    movie = '/media/fixture/clip.mp4';
    const p = await open();
    await p.ev("const e = document.querySelector('.wp-select'); e.value = 'sent:cut-1'; e.dispatchEvent(new Event('change'))");
    await p.wait("return document.querySelector('.wp-select').value === 'sent:cut-1' && document.querySelector('video').readyState > 1");
    await p.ev("document.querySelector('[data-testid=watch-play-btn]').click()");
    await p.wait("return !document.querySelector('video').paused && document.querySelector('video').currentTime > 0.5");
    await p.ev("document.querySelector('[data-testid=tap-to-note-btn]').click()");
    await pause(100);
    const [paused, at] = await p.ev("const v = document.querySelector('video'); return [v.paused, v.currentTime]");
    assert.equal(paused, true);
    await p.save('note');
    assert.ok(Math.abs(d.acts[0].t - at) < 0.05, `${d.acts[0].t} for ${at}`);
    await p.done();
  });

  await t.test('Play pressed before the movie of another cut is there plays it once it is', async () => {
    const p = await open([['name=cut-1', 700]]);
    await p.wait("return document.querySelector('video')?.readyState > 1");
    await p.ev("const e = document.querySelector('.wp-select'); e.value = 'sent:cut-1'; e.dispatchEvent(new Event('change')); document.querySelector('[data-testid=watch-play-btn]').click()");
    assert.equal(await p.ev("return document.querySelector('[data-testid=watch-play-btn]').textContent"), 'Pause');
    await p.wait("const v = document.querySelector('video'); return v.src.endsWith('name=cut-1') && !v.paused && v.currentTime > 0.5");
    movie = null;
    await p.done();
  });
});
