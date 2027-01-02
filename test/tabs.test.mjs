// The films that are open, as tabs in the top line (src/board/tabs.js), in headless Chrome on made-up films: one for each film somebody
// opened, in the order they did, there again after a reload; the star puts one first for good; closed, the one at its right takes its place;
// and a film is on the page again that it was left on, in its cut at the second they stood at and with the note they had begun. Where there is little room, what the
// films do gives way, then the words at All Films, then the names, then the star and the cross in front, then the last tabs.
// CUT0_TABS_SHOTS names a folder for pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { paintedFilms, severalFilms } from './films-made.mjs';
import { startTestDaemon } from './helpers.mjs';
import { listFilm } from './list-film.mjs';
import { openPage, pause } from './next-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
// The line in front: each tab as it reads, the one in front with a star before it where it stands first for good.
const LINE = "[...document.querySelectorAll('.frame-line')].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.closest('.leaving')).at(-1)";
const SEEN = `const line = ${LINE}; const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, r: r.right, w: r.width }; };
  const name = (e) => e.querySelector('.tab-name, .frame-title')?.textContent ?? '';
  const tabs = [...line.querySelectorAll('.tab')].filter((e) => !e.hidden);
  return { tabs: tabs.map(name), on: tabs.filter((e) => e.classList.contains('on')).map(name).join(), first: tabs.filter((e) => e.querySelector('[aria-pressed=true]') || e.classList.contains('first')).map(name), closes: tabs.filter((e) => e.querySelector('.tab-close')).map(name),
    states: tabs.map((e) => e.querySelector('.tab-state')?.textContent ?? ''), pics: tabs.filter((e) => e.querySelector('.tab-pic > img')).length, here: line.querySelector('.frame-views')?.dataset.here, where: location.search, opening: document.querySelector('.coming')?.textContent ?? null, views: [...line.querySelectorAll('.frame-view')].map((e) => e.textContent),
    // The room in a tab after the last thing that shows in it.
    spare: tabs.slice(1).map((e) => Math.round(e.getBoundingClientRect().right - Math.max(...[...e.querySelectorAll('.tab-pic, .frame-title, .tab-name, .tab-state, .tab-star, .tab-close')].filter((x) => x.getClientRects().length && getComputedStyle(x).opacity !== '0').map((x) => x.getBoundingClientRect().right)))),
    boxes: tabs.map(box), letters: tabs.slice(1).map((e) => Math.round(e.querySelector('.tab-name')?.getBoundingClientRect().width ?? 99)), named: Math.round(line.querySelector('.tab.on :is(.frame-title, .tab-name)')?.getBoundingClientRect().width ?? 0), cut: tabs.filter((e) => { const s = e.querySelector('.tab-name, .frame-title'); return s && s.scrollWidth > s.clientWidth + 1; }).map(name), plus: line.querySelector('.tab-new') && box(line.querySelector('.tab-new')), play: line.querySelector('.play-button') && box(line.querySelector('.play-button')), row: line.querySelector('.frame-views') && box(line.querySelector('.frame-views')), more: [...line.querySelectorAll('.tab-more:not([hidden])')].map((e) => e.textContent).join(), nothing: !line.querySelector('.tabs') };`;
const TAB = (title) => `[...${LINE}.querySelectorAll('.tab')].find((e) => e.textContent.includes(${JSON.stringify(title)}))`;

async function onTabs(chrome, opts, use, { size = [1440, 900], path = '' } = {}) {
  const made = severalFilms(opts);
  const d = await serveReal(made.story, { answers: made.answers });
  const p = await openPage(chrome, d.url + path, { width: size[0], height: size[1], pictures: false, clock: paintedFilms(made), shots: process.env.CUT0_TABS_SHOTS ?? null });
  const seen = () => p.ev(SEEN);
  const until = async (what, f) => { let s = null; for (let i = 0; i < 160; i++) { s = await seen().catch(() => null); if (s && f(s)) return s; await pause(50); } return assert.fail(`${what}: ${JSON.stringify(s)}`); };
  // Opened as a person does: from All Films.
  const open = async (title) => {
    await p.pressOn(`${TAB('All Films')}.querySelector('.tab-go')`, 100);
    await until('all films', (s) => s.on === 'All Films');
    await p.pressOn(`[...document.querySelectorAll('.films .card')].find((e) => e.textContent.includes(${JSON.stringify(title)}))`, 0);
    return until(title, (s) => s.on === title && !s.opening);
  };
  const press = async (title, what = '.tab-go', settle = 0) => p.pressOn(`${TAB(title)}.querySelector(${JSON.stringify(what)})`, settle);
  try {
    await p.wait("return document.querySelectorAll('.card.part .item img').length >= 2");
    await pause(200);
    await use({ p, d, made, seen, until, open, press });
    assert.deepEqual(p.errors, []);
  } finally { await p.close(); await d.close(); }
}
const [COAST, HARBOUR, BAKERY] = ['The north coast', 'Harbour in winter', 'Ten years of the bakery'];

test('the films that are open stand as tabs in the top line', { skip, timeout: 600000 }, async (t) => {
  const chrome = await launchChrome();
  try {
    await t.test('each film they open has one, in that order, with its picture and what it does meanwhile; they are there after a reload', async () => {
      await onTabs(chrome, { n: 3, more: (i) => ({ working: i === 0 ? 2 : 0, waits: i === 1 }) }, async ({ p, until, open, press, seen }) => {
        let s = await until('the one it began with', (x) => x.tabs.length === 2 && x.pics === 1);
        assert.deepEqual([s.tabs, s.on, s.views.length], [['All Films', COAST], COAST, 4]);
        await open(HARBOUR);
        s = await open(BAKERY);
        assert.deepEqual([s.tabs, s.states, s.where], [['All Films', COAST, HARBOUR, BAKERY], ['', '2 working', 'asks you', ''], '?project=f3']);
        await p.shot('three');
        // Their corners are the same on every page: the picture's, and a key cap's for what is pressed.
        assert.deepEqual(await p.ev("return ['.tab-pic', '.tab-star', '.tab-close', '.tab-new'].map((x) => getComputedStyle(document.querySelector(x)).borderTopLeftRadius)"), ['4px', '5px', '5px', '5px']);
        // A tab ends where what it shows ends, in front with its star and its cross, and nothing else is in it.
        assert.deepEqual(s.spare, [12, 12, 6], 'no room is left over');
        assert.deepEqual(await p.ev(`return [...${TAB(BAKERY)}.children].map((e) => e.className)`), ['tab-pic', 'tab-in', 'tab-star', 'tab-close']);
        const was = s;
        await press(COAST);
        s = await until('the first again', (x) => x.on === COAST);
        assert.deepEqual([s.tabs, s.where], [['All Films', COAST, HARBOUR, BAKERY], '?project=f1'], 'one tab for each film');
        // None moves when what a page says of it comes later.
        const once = (await seen()).boxes;
        await pause(600);
        s = await seen();
        assert.deepEqual([s.spare, s.boxes.map((b, i) => Math.abs(b.x - once[i].x) < 1)], [[6, 12, 12], [true, true, true, true]], JSON.stringify([was.boxes, s.boxes]));
        // Pressed twice at its end, a tab comes to the front and its signs, which are under the pointer by then, are not pressed.
        const [x, y] = await p.ev(`const r = ${TAB(HARBOUR)}.getBoundingClientRect(); return [r.right - 30, r.top + r.height / 2];`);
        for (const clickCount of [1, 2]) { for (const type of ['mousePressed', 'mouseReleased']) await p.tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount }); await pause(60); }
        s = await until('pressed twice', (v) => v.on === HARBOUR);
        await pause(300);
        s = await seen();
        assert.deepEqual([s.tabs, s.first, s.on], [['All Films', COAST, HARBOUR, BAKERY], [], HARBOUR]);
        await press(COAST);
        await until('the first once more', (v) => v.on === COAST);
        await p.ev('location.reload()').catch(() => {});
        await p.wait("return document.querySelectorAll('.card.part .item img').length >= 2");
        s = await until('after a reload', (x) => x.tabs.length === 4);
        assert.deepEqual([s.tabs, s.on], [['All Films', COAST, HARBOUR, BAKERY], COAST]);
        // Under All Films their pages are Films and Taste, and no film is in front.
        await press('All Films');
        s = await until('all films', (x) => x.on === 'All Films');
        assert.deepEqual([s.views, s.here], [['Films', 'Taste'], 'films']);
        await p.shot('all-films');
        await press(COAST);
        assert.deepEqual((await until('the film again', (x) => x.on === COAST)).views.length, 4);
        assert.equal((await seen()).here, 'film');
      });
    });

    await t.test('the star puts a film first for good, and it cannot be closed while it stands there', async () => {
      await onTabs(chrome, { n: 3 }, async ({ p, until, open, press }) => {
        await open(HARBOUR);
        await open(BAKERY);
        await press(BAKERY, '.tab-star');
        let s = await until('it stands first', (x) => x.tabs[1] === BAKERY);
        assert.deepEqual([s.tabs, s.first, s.closes, s.on], [['All Films', BAKERY, COAST, HARBOUR], [BAKERY], [COAST, HARBOUR], BAKERY]);
        await p.shot('first');
        await p.ev('location.reload()').catch(() => {});
        s = await until('after a reload', (x) => x.tabs.length === 4 && x.on === BAKERY);
        assert.deepEqual([s.tabs[1], s.first], [BAKERY, [BAKERY]]);
        await press(BAKERY, '.tab-star');
        s = await until('not any more', (x) => !x.first.length);
        assert.deepEqual(s.closes, [BAKERY, COAST, HARBOUR]);
      });
    });

    await t.test('closed, the one at its right is in front, then the one at its left, then all films; another that is closed changes nothing else', async () => {
      await onTabs(chrome, { n: 3 }, async ({ until, open, press }) => {
        await open(HARBOUR);
        await open(BAKERY);
        await press(COAST, '.tab-close');
        let s = await until('one less', (x) => x.tabs.length === 3);
        assert.deepEqual([s.tabs, s.on], [['All Films', HARBOUR, BAKERY], BAKERY]);
        await press(HARBOUR);
        await until('the harbour', (x) => x.on === HARBOUR);
        await press(HARBOUR, '.tab-close');
        s = await until('its neighbour', (x) => x.on === BAKERY);
        assert.deepEqual(s.tabs, ['All Films', BAKERY]);
        await press(BAKERY, '.tab-close');
        s = await until('all films', (x) => x.on === 'All Films');
        assert.deepEqual(s.tabs, ['All Films']);
      });
    });

    await t.test('a film is on the page it was left on, and a new one has a tab as long as it is begun', async () => {
      await onTabs(chrome, { n: 2 }, async ({ p, until, open, press }) => {
        await open(HARBOUR);
        await p.pressOn("[...document.querySelectorAll('.frame-view')].filter((e) => e.checkVisibility()).find((e) => e.dataset.view === 'settings')", 0);
        await until('its settings', (x) => x.here === 'settings' && x.on === HARBOUR);
        await press(COAST);
        await until('the other', (x) => x.on === COAST && x.here === 'film');
        await press(HARBOUR);
        let s = await until('its settings again', (x) => x.on === HARBOUR && x.here === 'settings');
        // All Films and back is no other.
        await press('All Films');
        await until('all films', (x) => x.on === 'All Films');
        await press(HARBOUR);
        s = await until('its settings once more', (x) => x.on === HARBOUR && x.here === 'settings');
        await p.pressOn(`${LINE}.querySelector('.tab-new')`, 0);
        s = await until('a new film', (x) => x.on === 'New Film');
        assert.deepEqual([s.tabs, s.where], [['All Films', COAST, HARBOUR, 'New Film'], '?new=1']);
        await p.shot('new');
        await press('New Film', '.tab-close');
        s = await until('left', (x) => x.on === HARBOUR);
        assert.deepEqual(s.tabs, ['All Films', COAST, HARBOUR]);
      });
    });

    await t.test('a film that takes long has its tab and its sheet at once, a press on the one before takes that back, and one that was read needs no waiting', async () => {
      await onTabs(chrome, { n: 3, slow: { f2: 2000 } }, async ({ p, until, press, seen }) => {
        await p.ev("localStorage.setItem('cut0.tabs', JSON.stringify([1, 2].map((i) => ({ id: 'f' + i })))); location.reload();").catch(() => {});
        await until('the first', (x) => x.tabs.length === 3 && x.on === COAST && x.views.length === 4);
        await pause(900);
        await press(HARBOUR);
        let s = await seen();
        assert.deepEqual([s.on, s.opening, s.where], [HARBOUR, `Opening ${HARBOUR}`, '']);
        await pause(600);
        await p.shot('opening');
        await press(COAST);
        s = await seen();
        assert.deepEqual([s.on, s.opening, s.tabs], [COAST, null, ['All Films', COAST, HARBOUR]], 'they stay where they were');
        // What was on its way is there by then, and comes in the same moment.
        await pause(2000);
        assert.equal((await seen()).on, COAST, 'and nothing brings them to the other');
        for (const title of [HARBOUR, COAST, HARBOUR]) {
          await press(title);
          s = await seen();
          assert.deepEqual([s.on, s.opening, s.where], [title, null, `?project=${title === COAST ? 'f1' : 'f2'}`]);
        }
        // A press on a page while a film is on its way is a page of that film.
        await press('All Films');
        await until('all films', (x) => x.on === 'All Films');
      });
    });

    await t.test('one that was being read ahead when they went to another opens like any other, with its own name in its tab', async () => {
      await onTabs(chrome, { n: 3, slow: { f3: 1500 } }, async ({ p, d, until, press, seen }) => {
        await p.ev("localStorage.setItem('cut0.tabs', JSON.stringify([1, 2, 3].map((i) => ({ id: 'f' + i })))); location.reload();").catch(() => {});
        await until('the first', (x) => x.tabs.length === 4 && x.on === COAST && x.views.length === 4);
        await pause(900);
        // The pointer on its tab has it read, and before that is there they press the one beside it.
        const [x, y] = await p.ev(`const r = ${TAB(BAKERY)}.getBoundingClientRect(); return [r.left + 60, r.top + r.height / 2];`);
        await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await pause(200);
        await press(HARBOUR);
        await until('the second', (s) => s.on === HARBOUR && !s.opening);
        await press(BAKERY);
        // The one before is drawn anew meanwhile, as it is when something in it changes.
        d.say('waiting', { listens: [] });
        await pause(200);
        let s = await seen();
        assert.deepEqual([s.on, s.opening, s.tabs], [BAKERY, `Opening ${BAKERY}`, ['All Films', COAST, HARBOUR, BAKERY]]);
        s = await until('the third', (is) => is.on === BAKERY && !is.opening);
        assert.equal(s.where, '?project=f3');
      });
    });

    for (const [w, h, more] of [[1440, 900, false], [1280, 800, false], [1180, 760, false], [1024, 720, false], [900, 700, true], [800, 700, true], [740, 700, true]]) {
      await t.test(`with seven films open at ${w} the names give way, and nothing lies on anything else`, async () => {
        await onTabs(chrome, { n: 7 }, async ({ p, until, seen }) => {
          await p.ev("localStorage.setItem('cut0.tabs', JSON.stringify([1, 2, 3, 4, 5, 6, 7].map((i) => ({ id: 'f' + i })))); location.reload();").catch(() => {});
          await until('all there is room for', (x) => x.tabs.length + Number(/^\d+/.exec(x.more)?.[0] ?? 0) === 8 && x.pics >= Math.min(6, x.tabs.length - 1));
          await pause(300);
          const s = await seen();
          await p.shot(`seven-${w}`);
          const all = [...s.boxes, s.plus, s.play, s.row].filter((b) => b.w > 0); assert.equal(s.plus.w > 0, w > 760, 'a new film, where there is room for it');
          for (const [i, b] of all.entries()) if (i) assert.ok(b.x >= all[i - 1].r - 1.5, `${i}: ${JSON.stringify(all)}`);
          assert.ok(s.boxes.slice(1).every((b) => b.w >= 44), 'each can be pressed');
          assert.ok(!s.cut.includes('All Films'), 'whole or not at all');
          assert.deepEqual([s.on, !!s.more], [COAST, more], 'what finds no room is under All Films');
          assert.ok(s.spare.every((n) => n >= 5), `nothing stands out of its tab: ${s.spare}`);
          assert.ok(s.letters.every((n) => n === 0 || n >= 34), `a name is there or not: ${s.letters}`);
          assert.ok(s.named >= 60, `the name of the one in front can be read: ${s.named}`);
        }, { size: [w, h] });
      });
    }

    await t.test('where the name in front was cut for room, its star and its cross come under the pointer, and the cross closes it', async () => {
      await onTabs(chrome, { n: 7 }, async ({ p, until, press }) => {
        await p.ev("localStorage.setItem('cut0.tabs', JSON.stringify([1, 2, 3, 4, 5, 6, 7].map((i) => ({ id: 'f' + i })))); location.reload();").catch(() => {});
        await until('all seven', (x) => x.tabs.length === 8 && x.pics >= 6);
        const own = () => p.ev(`const t = ${TAB(COAST)}; return [...t.querySelectorAll('.tab-star, .tab-close')].map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, r: r.right, shows: Number(getComputedStyle(e).opacity) }; }).concat({ r: t.getBoundingClientRect().right });`);
        assert.deepEqual((await own()).map((e) => e.shows).slice(0, 2), [0, 0]);
        const [x, y] = await p.ev(`const r = ${TAB(COAST)}.querySelector('.tab-in').getBoundingClientRect(); return [r.x + 8, r.y + r.height / 2];`);
        await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await pause(300);
        const [star, close, tab] = await own();
        assert.deepEqual([star.shows, close.shows, star.r <= close.x + 0.5, close.r < tab.r], [1, 1, true, true], JSON.stringify([star, close, tab]));
        await p.shot('tight-pointer');
        await press(COAST, '.tab-close');
        await until('the one at its right is in front', (s) => s.on === HARBOUR && !s.tabs.includes(COAST));
      }, { size: [1024, 720] });
    });

    await t.test('with less and less room what the films do gives way first, then the words at All Films, then names; what waits stays whole', async () => {
      await onTabs(chrome, { n: 3, more: (i) => ({ working: i === 1 ? 2 : 0, waits: i === 2 }) }, async ({ p, until, seen }) => {
        await p.ev("localStorage.setItem('cut0.tabs', JSON.stringify([1, 2, 3].map((i) => ({ id: 'f' + i })))); location.reload();").catch(() => {});
        await until('the three', (x) => x.tabs.length === 4 && x.pics === 3);
        const at = {};
        for (const w of [1728, 1440, 1280, 1024]) {
          await p.tab.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false });
          await pause(600);
          const s = await seen();
          assert.ok(s.spare.every((n) => n >= 5), `nothing stands out of its tab at ${w}: ${s.spare}`);
          at[w] = await p.ev(`const shows = (e) => !!e && e.getClientRects().length > 0; const line = ${LINE}; const of = (i) => line.querySelectorAll('.tab')[i];
            return [shows(of(0).querySelector('.tab-name')), shows(of(2).querySelector('.tab-state')), [2, 3].every((i) => shows(of(i).querySelector('.tab-name'))), shows(of(3).querySelector('.tab-state'))];`);
        }
        // The words at All Films, what the second does, the names behind, what waits at the third.
        assert.deepEqual(at, { 1728: [true, true, true, true], 1440: [true, false, true, true], 1280: [false, false, true, true], 1024: [true, false, false, true] });
      });
    });

    await t.test('on a phone there are none: the name of the film, with all films behind it', async () => {
      await onTabs(chrome, { n: 3 }, async ({ p, seen }) => {
        assert.ok((await seen()).nothing);
        await p.press('.film-name', 300);
        await p.wait("return document.querySelectorAll('.films .card').length === 3");
      }, { size: [390, 844] });
    });
  } finally { await chrome.close(); }
});

test('back in a film they are at the second of the cut they left, with the note they had begun', { skip, timeout: 300000 }, async (t) => {
  const d = await startTestDaemon('tabs-kept', { workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  const [one, two] = [['harbour', 'The Harbour'], ['island', 'The Island']].map(([project, title]) => listFilm(t, { name: `tabs-${project}`, project, title, store: d.store }));
  const movie = path.join(one.root, 'renders/cut-1.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=640x360:r=24:d=60', '-pix_fmt', 'yuv420p', '-g', '24', '-movflags', '+faststart', movie]);
  fs.copyFileSync(movie, path.join(two.root, 'renders/cut-1.mp4'));
  for (const film of [one, two]) film.send('cut-1', { Start: { shots: [['a', 0, 10], ['b', 0, 20]] }, Home: { shots: [['g', 0, 20], ['h', 0, 10]] } });
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const p = await openPage(chrome, d.bootstrap.replace('/#', '/?project=harbour#'), { width: 1440, height: 900, hash: '', pictures: false });
  // The tab of a pressed film is in front at once, and until that film is read the one before it stands under it.
  const at = () => p.ev("const v = document.querySelector('.cut video'); return v && v.readyState >= 2 && !v.seeking && !document.querySelector('.coming') ? { on: document.querySelector('.cut .tab.on').textContent.trim(), t: Math.round(v.currentTime), note: document.querySelector('.cut-field').value } : null");
  const until = async (what, f) => { let s = null; for (let i = 0; i < 300; i++) { s = await at().catch(() => null); if (s && f(s)) return s; await pause(60); } return assert.fail(`${what}: ${JSON.stringify(s)}`); };
  const go = (id) => p.pressOn(`[...document.querySelectorAll('.tab[data-tab="${id}"] .tab-go')].find((e) => e.checkVisibility() && !e.closest('.leaving'))`, 0);
  await p.ev("localStorage.setItem('cut0.tabs', JSON.stringify([{ id: 'harbour' }, { id: 'island' }])); location.reload();").catch(() => {});
  await until('the film', (s) => s.on === 'The Harbour');
  await p.ev("document.querySelector('.cut video').currentTime = 40; return 1");
  await until('its second', (s) => s.t === 40);
  await p.press('.cut-field', 100);
  await p.type('the boat comes too');
  await go('island');
  assert.deepEqual(await until('the other', (s) => s.on === 'The Island'), { on: 'The Island', t: 0, note: '' });
  await go('harbour');
  assert.deepEqual(await until('the first again', (s) => s.on === 'The Harbour' && s.t > 0), { on: 'The Harbour', t: 40, note: 'the boat comes too' });
  assert.deepEqual(p.errors, []);
});
