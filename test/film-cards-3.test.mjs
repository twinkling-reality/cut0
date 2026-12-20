// What waits for a person on the Film page, and what they can do with a version, in headless Chrome on a
// made-up film: a held version, a change to a part, a run's plan and a question, each in the card of what is
// known with its answers; a verdict and a new version in the ask panel; a version playing large and what is
// asked beside it; and how the page moves, or does not when the Mac asks for less motion. And, without a
// browser, which version the page takes to be in the film (src/board/model.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { realFilm } from './canvas-clean-real.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { openPage, pause } from './next-page.mjs';
import { cardsFilm, painted } from './film-cards-made.mjs';

globalThis.addEventListener ??= () => {};
const { normalize, currentOf, inFilm } = await import('../src/board/model.js');
const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';

test('which version is in the film: cut0 says it, and the page follows whatever else the read holds', () => {
  const option = (id, more = {}) => ({ id, branch: id, label: `Arc ${id}`, duration_s: 40, state: 'done', preview: { id: `pv-${id}`, status: 'ready', url: null, request: { of: { branch: id } } }, ...more });
  const film = (in_film, plays = { from: 'nothing' }, more = {}) => normalize({ project: 'f', film: { id: 'film', children: [{ id: 'p1', name: 'Arc', plays, film_in_s: 0, film_out_s: plays.from === 'nothing' ? 0 : 30, in_film,
    choices: [{ id: 'versions:p1', kind: 'versions', status: 'open', options: [option('a'), option('b', { current: true }), option('c', { films: [{ id: 'm2', name: 'v7b', at: '2026-01-03T10:00:00Z' }, { id: 'm1', name: 'v7', at: null }], ...more })] }] }] } }).byId.get('p1');
  // Without it, as before: the one the read calls current, in a part that plays nothing.
  let p = film(undefined);
  assert.deepEqual([currentOf(p).id, inFilm(p), p.preview], ['b', false, null]);
  // In the newest whole film: in the film, with that version's picture and length.
  p = film({ version: 'c', by: 'film', film: { id: 'm2', name: 'v7b' } });
  assert.deepEqual([currentOf(p).id, inFilm(p), p.preview.id, p.out - p.in], ['c', true, 'pv-c', 40]);
  assert.deepEqual(currentOf(p).films.map((x) => x.name), ['v7b', 'v7']);
  // Only the newest made: shown, and not called in the film.
  p = film({ version: 'c', by: 'newest', film: null });
  assert.deepEqual([currentOf(p).id, inFilm(p), p.preview.id], ['c', false, 'pv-c']);
  // Where the film itself has something, the newest says nothing; a pick does, and the film's own length stands.
  p = film({ version: 'c', by: 'newest', film: null }, { from: 'cut' });
  assert.deepEqual([currentOf(p).id, inFilm(p), p.out - p.in], ['b', true, 30]);
  p = film({ version: 'a', by: 'pick', film: null }, { from: 'cut' });
  assert.deepEqual([currentOf(p).id, inFilm(p), p.out - p.in], ['a', true, 30]);
  // One that is not built yet plays nothing, and one the read does not hold is nobody's.
  assert.equal(inFilm(film({ version: 'c', by: 'newest', film: null }, { from: 'nothing' }, { state: 'not built' })), false);
  assert.equal(currentOf(film({ version: 'gone', by: 'film', film: null })).id, 'b');
});

const PANEL = `const e = document.querySelector('.chapter-ask[data-open="1"]'); if (!e) return null; const t = (s) => { const x = e.querySelector(s); return x && getComputedStyle(x).display !== 'none' ? x.textContent : null; };
  return { mode: e.dataset.mode, head: t('.ask-head-name'), on: e.querySelector('.ask-choice.on')?.dataset.pick ?? null, choices: [...e.querySelectorAll('.ask-choice')].map((c) => c.textContent), line: t('.ask-by') };`;
const ROWS = "return Object.fromEntries([...document.querySelectorAll('.film-known .facts-rows > div')].map((e) => [e.dataset.row, e.querySelector('dd').textContent]));";
// Nothing may lie on the words or under the commands.
const CLEAR = `const r = (e) => e.getBoundingClientRect(); const k = document.querySelector('.film-known'); if (!k || getComputedStyle(k).visibility === 'hidden') return true;
  const b = r(k); return b.bottom <= r(document.querySelector('.chapter-fixed .frame-commands')).top && [...document.querySelectorAll('.card')].every((c) => { const a = r(c); return a.right <= b.left + 0.5 || a.left >= b.right - 0.5 || a.bottom <= b.top + 0.5 || a.top >= b.bottom - 0.5; });`;

test('what waits for him at the film\'s parts, and what he says of a version', { skip, timeout: 600000 }, async (t) => {
  const story = realFilm();
  const p5 = story.film.children.find((c) => c.id === 'p5');
  const [light, dark, third] = p5.choices[0].options;
  third.branch = 'b503';
  Object.assign(light, { branch: 'b501', verdict: { status: 'keep', text: 'Tighter opening', by: { owner: true }, verified: true, at: '2026-12-17T10:00:00Z' }, export: { id: 'x7', export_name: 'Harbour light v3.mov', url: '/api/board/export/x7' } });
  Object.assign(dark, { branch: 'b502', state: 'done', held: 'Keep the engine sound under the boats, or the music?', held_by: { lane: 'lane-sound', name: 'Sound' }, held_time: new Date(Date.now() - 2 * 3600e3).toISOString(), held_options: [{ id: 'o1', label: 'Engine sound' }, { id: 'o2', label: 'Music' }] });
  const ago = new Date(Date.now() - 3600e3).toISOString();
  story.proposals = [
    { id: 'sp1', action: 'split', by: { lane: 'lane-music', name: 'Music' }, time: ago, status: 'open', scene: 'p2', at_s: 12, names: ['Ferry out', 'Ferry in'], class: 'D', reasons: { withheld: 'hidden' } },
    { id: 'sp3', action: 'film', by: { lane: 'lane-pacing', name: 'Pacing' }, time: ago, status: 'open', parts: [{}, {}, {}, {}], class: 'D', reasons: { reason: 'Four acts read better' } },
  ];
  const run = { run: 'run-9', mode: 'agent', project: 'film', scene: 'p6', request: 'Make the low tide shorter', title: 'Shorter low tide', status: 'planned', state: 'plan', needs: 'plan', by: { lane: 'run-9', name: 'Edit agent' }, time: ago };
  const answers = { '/api/board/runs': { runs: [run] }, '/api/board/runs/run-9': { ...run, plan: { lines: ['Cut the second wave', 'End on the gull'], versions: 1, estimate: 'It usually takes about 4 min.' } } };
  const d = await serveReal(story, { answers, refuse: (ops) => (ops.some((o) => o.op === 'hold_decline' || /refuse/.test(o.note ?? '')) ? { status: 409, line: 'Refused: made up for the test.' } : null) });
  const chrome = await launchChrome();
  try {
    const p = await openPage(chrome, d.url);
    await p.ready();
    const since = (n) => d.acts.slice(n);
    const part = async (id) => { if (await p.ev("return !!document.querySelector('.card.part.open');")) await p.key('Esc', 500); await p.press(`.card[data-key="part:${id}"]`, 800); };
    const clear = async (what) => assert.ok(await p.ev(CLEAR), `${what}: the words lie on nothing and end over the commands`);

    await t.test('a change to a part: what it does, who and when, and one press answers it', async () => {
      await part('p2');
      let s = await p.seen();
      assert.equal(s.question, 'Split Ferry at 0:12 into Ferry out and Ferry in');
      assert.match(s.who, /^Music, \S+ \S+ ago$/);
      assert.deepEqual(s.answers, ['1 Accept', '2 Decline']);
      await clear('a change');
      const n = d.acts.length;
      await p.press('.reading-choice', 700);
      assert.deepEqual(since(n), [{ op: 'scene_answer', project: 'film', proposal: 'sp1', answer: 'accept' }]);
      s = await p.seen();
      assert.equal(s.who, 'You, now', 'his answer stands where the question was');
    });

    await t.test('a run\'s plan: its lines, and go or no, once', async () => {
      await part('p6');
      const s = await p.seen();
      assert.equal(s.question, 'Shorter low tide');
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.film-known .reading-plan li, .film-known .reading-plan p')].map((e) => e.textContent);"), ['Cut the second wave', 'End on the gull', 'It usually takes about 4 min.']);
      await clear('a plan');
      const n = d.acts.length;
      await p.key('1', 500);
      await p.key('2', 500);
      assert.deepEqual(since(n), [{ op: 'run_go', run: 'run-9' }]);
    });

    await t.test('a thing about no part stands under the film, with no part open', async () => {
      for (let k = 0; k < 12 && !/^Lay out/.test((await p.seen()).question ?? ''); k++) await p.key('j', 500);
      const s = await p.seen();
      assert.deepEqual([s.question, s.said, s.marked], ['Lay out the film in 4 parts', null, null]);
      assert.equal(await p.ev("return document.querySelectorAll('.card.part.open').length;"), 0);
      await clear('a thing about no part');
    });

    await t.test('a held version says so where it hangs; its question, its answers, a refusal in cut0\'s words', async () => {
      await part('p5');
      await p.press('.card.version[data-key="vrow:v5-2"]', 700);
      let s = await p.seen();
      assert.equal(s.question, 'Keep the engine sound under the boats, or the music?');
      assert.deepEqual(s.answers, ['1 Engine sound', '2 Music', 'G Go ahead without an answer', 'X Drop this version']);
      assert.match(s.who, /^Sound, stopped for this .+ ago$/);
      await clear('a held version');
      const n = d.acts.length;
      await p.key('x', 600);
      assert.equal(await p.ev("return document.querySelector('.film-known .reading-said')?.textContent;"), 'Refused: made up for the test.');
      assert.equal((await p.seen()).answers.length, 4, 'and the question stays');
      await p.key('2', 600);
      assert.deepEqual(since(n), [{ op: 'hold_decline', project: 'film', branch: 'b502' }, { op: 'hold_answer', project: 'film', branch: 'b502', option: 'o2' }]);
    });

    await t.test('a verdict and a new version, each from one key and sent once; a version\'s file is among its buttons', async () => {
      await part('p5');
      assert.ok(await p.ev("return document.querySelector('.film-known a.act')?.getAttribute('href') === '/api/board/export/x7';"), 'its file to download');
      await p.press('.card.version[data-key="vrow:v5-3"]', 600);
      await p.key('v', 400);
      let s = await p.ev(PANEL);
      assert.equal(s.mode, 'verdict');
      assert.deepEqual(s.choices, ['1Keep', '2Revise', '3Maybe', '4Drop']);
      await p.key('Return', 400);
      assert.equal((await p.ev(PANEL)).line, 'Choose 1 to 4 first.');
      await p.key('2');
      await p.type('Shorter by a beat');
      const n = d.acts.length;
      await p.key('Return', 700);
      assert.deepEqual(since(n).map((x) => [x.op, x.verdict, x.note]), [['verdict', 'revise', 'Shorter by a beat']]);
      assert.equal(await p.ev(PANEL), null, 'the panel closes when it is taken');
      await part('p5');
      await p.key('n', 400);
      s = await p.ev(PANEL);
      assert.deepEqual([s.mode, s.head], ['version', 'Harbour']);
      await p.type('Start on the rope, not the boats');
      const m = d.acts.length;
      await p.key('Return', 700);
      assert.deepEqual(since(m)[0], { op: 'version', project: 'film', scene: 'p5', direction: 'Start on the rope, not the boats' });
    });

    await t.test('what is known of a version is a card of at most five rows', async () => {
      await part('p3');
      const rows = await p.ev(ROWS);
      assert.ok(Object.keys(rows).length <= 5 && !('State' in rows), JSON.stringify(rows));
      await clear('what is known');
    });
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await d.close(); }
});

test('a version plays large over the film, and goes back; what moves, and nothing with less motion', { skip, timeout: 600000 }, async (t) => {
  const clip = path.join(await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-cards-'))), 'c1.mp4');
  const film = cardsFilm({ plays: true });
  const d = await serveReal(film.story, { answers: film.answers, clip });
  const chrome = await launchChrome();
  // Each movement begun from now on: what moved, and what of it.
  const WATCH = "window.__moves = []; const was = Element.prototype.animate; Element.prototype.animate = function (k, o) { window.__moves.push([this.className.baseVal ?? this.className, o?.duration, [].concat(k).flatMap((x) => Object.keys(x))]); return was.call(this, k, o); };";
  const page = async (calm) => {
    const p = await openPage(chrome, d.url, { pictures: false, clock: `${painted(film.paint)}\n${WATCH}` });
    if (calm) { await p.tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); await p.tab.send('Page.reload'); }
    await p.wait("return document.querySelectorAll('.card.part .item img').length >= 10");
    await pause(900);
    await p.ev('window.__moves.length = 0;');
    return p;
  };
  const moves = (p) => p.ev('return window.__moves.splice(0);');
  try {
    await t.test('Play, stand still, go to a place in it, close', async () => {
      const p = await page(false);
      await p.press('.card[data-key="part:p3"]', 700);
      await p.press('.film-known [data-command="play"]', 300);
      await p.wait("return document.querySelector('.film-player video')?.currentTime > 0.1");
      const at = await p.ev("const r = document.querySelector('.film-player').getBoundingClientRect(); return { w: r.width, inside: r.left >= 0 && r.right <= innerWidth && r.bottom <= document.querySelector('.chapter-fixed .frame-commands').getBoundingClientRect().top, part: document.querySelector('.player-part').textContent, end: document.querySelector('.film-player .card-end').textContent };");
      assert.ok(at.w > 900 && at.inside, JSON.stringify(at));
      assert.deepEqual([at.part, at.end], ['Valley', 'In the film now, v3']);
      await p.key('Space');
      assert.equal(await p.ev("return document.querySelector('.film-player video').paused;"), true);
      await p.press('.player-line', 400);
      const [now, long] = await p.ev("const v = document.querySelector('.film-player video'); return [v.currentTime, v.duration];");
      assert.ok(Math.abs(now - long / 2) < 0.2, `a press in the middle of the line goes to the middle (${now} of ${long})`);
      await p.key('Esc', 500);
      assert.deepEqual(await p.ev("return [!!document.querySelector('.film-player'), document.querySelector('.card.part.open')?.dataset.key];"), [false, 'part:p3'], 'closed, the part is still open');
      // The ground closes it too, before it closes the part.
      await p.press('.film-known [data-command="play"]', 500);
      await p.ev("document.querySelector('.plane').click();");
      await pause(400);
      assert.deepEqual(await p.ev("return [!!document.querySelector('.film-player'), document.querySelector('.card.part.open')?.dataset.key];"), [false, 'part:p3']);
      assert.deepEqual(p.errors, []);
      await p.close();
    });

    await t.test('a part opens in one movement under 300 ms; from version to version nothing else moves', async () => {
      const p = await page(false);
      await p.press('.card[data-key="part:p3"]', 900);
      const opened = await moves(p);
      const cards = opened.filter(([c]) => /\bcard\b.*\bpart\b/.test(c));
      assert.ok(cards.length >= 6 && cards.every(([, ms]) => ms < 300), JSON.stringify(cards.slice(0, 3)));
      assert.ok(opened.every(([c, ms]) => ms < 300 || /\bjoin\b/.test(c)), JSON.stringify(opened.filter(([, ms]) => ms >= 300).slice(0, 3)));
      assert.ok(opened.some(([c]) => /\broute\b/.test(c)), 'its lines are drawn down');
      await p.press('.card.version[data-key$="p3-v4"]', 600);
      assert.ok((await moves(p)).every(([c]) => !/\bpart\b|\broute\b/.test(c)));
      await p.close();
    });

    await t.test('with less motion asked for nothing moves', async () => {
      const p = await page(true);
      await p.press('.card[data-key="part:p3"]', 600);
      await p.press('.card.version[data-key$="p3-v4"]', 400);
      await p.key('Esc', 400);
      assert.deepEqual((await moves(p)).map(([c]) => c), []);
      await p.close();
    });
  } finally { await chrome.close(); await d.close(); }
});
