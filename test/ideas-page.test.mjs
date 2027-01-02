// The page Ideas (src/board/ideas.js) as a person uses it: every movie they were sent for a part of their film, each under the idea it tries, with
// what they said of it; the one in hand playing; and what they do there: say how they took it, take that back, and write what they want to say of
// it now. A made-up film with movies of its own. CUT0_IDEAS_PAGE_SHOTS names a folder for pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { listFilm } from './list-film.mjs';
import { openPage, pause } from './next-page.mjs';
import { createTries, writeTries } from '../src/tries.mjs';
import { triesOf } from '../src/place-pages.mjs';
import { layOut, layOutWhole } from '../src/board/ideas-layout.js';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const at = (min) => new Date(Date.UTC(2026, 4, 3, 10, 0) + min * 60000).toISOString();

test('an idea stands under the try it came out of, its tries side by side, and no line crosses a card', () => {
  const card = { w: 200, h: 190 };
  const of = (ideas, room = 720) => layOut(ideas, { card, room, still: 112 });
  const r = of([{ id: 'a', tries: [1, 2, 3], from: null }, { id: 'b', tries: [4], from: 1 }, { id: 'c', tries: [5, 6], from: 3 }, { id: 'd', tries: [7], from: null }, { id: 'e', tries: [8, 9, 10, 11], from: null }]);
  const c = (id) => r.cards.get(id);
  assert.deepEqual([c(1).y, c(2).y, c(3).y], [c(1).y, c(1).y, c(1).y], 'one line for the tries of an idea');
  assert.ok(c(4).y > c(1).y + card.h && c(5).y > c(3).y + card.h && c(4).x > c(1).x && c(5).x > c(3).x, 'under the try it came out of, a little to the right');
  assert.ok(c(5).y < c(4).y, 'what came out of the later one first');
  assert.ok(c(11).y > c(8).y && c(11).x === c(8).x, 'more tries than fit beside each other go on in the next line');
  // With something under its last one they still go on in the next line, and with something under an earlier one they cannot: its way down is there.
  const long = (from) => of([{ id: 'a', tries: [1, 2, 3, 4], from: null }, { id: 'b', tries: [5], from }]).cards;
  assert.ok(long(4).get(4).y > long(4).get(1).y && long(4).get(5).y > long(4).get(4).y);
  assert.equal(long(1).get(4).y, long(1).get(1).y);
  // All of it at once stands wider than what is seen, so that each card is as large as it can be.
  const many = [...Array(9).keys()].map((i) => ({ id: `m${i}`, tries: [i * 2 + 20, i * 2 + 21], from: null }));
  const [whole, narrow] = [layOutWhole(many, { card, room: 720, tall: 760, still: 112 }), of(many)];
  assert.ok(whole.w * whole.zoom <= 721 && whole.h * whole.zoom <= 761 && whole.zoom > 1.3 * (760 / narrow.h), `${whole.zoom} against ${760 / narrow.h}`);
  assert.equal(layOutWhole(many.slice(0, 1), { card, room: 720, tall: 760, still: 112 }).zoom, 1, 'little of it is not made larger');
  // Every line as the points it goes through: none of them lies inside a card.
  const points = (d) => { const p = []; let [x, y] = [0, 0]; for (const [, k, a, b] of d.matchAll(/([MHV])(-?[\d.]+)(?: (-?[\d.]+))?/g)) { const was = [x, y]; if (k === 'M') { x = +a; y = +b; continue; } if (k === 'H') x = +a; else y = +a; for (let i = 1; i < 20; i++) p.push([was[0] + ((x - was[0]) * i) / 20, was[1] + ((y - was[1]) * i) / 20]); } return p; };
  for (const d of r.lines) for (const [x, y] of points(d)) for (const [id, k] of r.cards) assert.ok(!(x > k.x + 1 && x < k.x + card.w - 1 && y > k.y + 1 && y < k.y + card.h - 1), `${d} goes through ${id}`);
  for (const [id, k] of r.cards) for (const [other, o] of r.cards) assert.ok(id === other || Math.abs(k.x - o.x) >= card.w || Math.abs(k.y - o.y) >= card.h, `${id} lies on ${other}`);
  // Two that are said to have come out of each other stand side by side.
  const round = of([{ id: 'a', tries: [1], from: 2 }, { id: 'b', tries: [2], from: 1 }]);
  assert.deepEqual([round.cards.size, round.lines], [2, []]);
});

const movie = (to, src, hz, s = 4) => { fs.mkdirSync(path.dirname(to), { recursive: true }); execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-t', String(s), '-i', `${src}=s=320x180:r=24`, '-f', 'lavfi', '-t', String(s), '-i', `sine=${hz}:r=48000`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', to]); };
const SHOWN = `const text = (e) => e?.textContent.replace(/\\s+/g, ' ').trim() ?? null; const all = (s, f = text) => [...document.querySelectorAll('.ideas-page ' + s)].map(f); const row = [...document.querySelectorAll('.frame-views')].filter((e) => e.offsetParent).at(-1);
  return { views: [...(row?.querySelectorAll('.frame-view') ?? [])].map(text), rows: all('[data-row]'), on: all('[data-row][aria-current], [data-row].on'), names: all('.id-name'), cards: all('.id-card', (e) => [text(e.querySelector('.id-when')), text(e.querySelector('.id-words'))].filter(Boolean).join(' | ') + (e.classList.contains('on') ? ' *' : '')),
    lines: all('.id-lines path', (e) => e.getAttribute('d')), title: text(document.querySelector('.ideas-page .ts-title')), said: all('.id-said'), notes: all('.id-note'), told: all('.id-told p'), pressed: all('.ts-opt.on'), by: all('.id-took .ts-by'), cmds: all('.frame-command'), line: text(document.querySelector('.ideas-page .pg-said')), movies: all('.id-movie').length };`;

test('every try of a part under its idea, and what they can do with one', { timeout: 400000, skip }, async (t) => {
  const d = await startTestDaemon('ideas-page', { workFolders: false, claudeCode: false, fcpWatch: false, placesMs: 50, triesMs: 100 });
  t.after(() => d.stop());
  const film = listFilm(t, { name: 'ideas-page', project: 'harbour', title: 'The Harbour', store: d.store });
  const file = (n) => path.join(film.root, 'renders', n);
  for (const [i, [n, src]] of [['lake-1.mp4', 'testsrc'], ['lake-2.mp4', 'testsrc2'], ['song-1.mp4', 'smptehdbars'], ['song-2.mp4', 'rgbtestsrc'], ['lamp-1.mp4', 'pal100bars']].entries()) movie(file(n), src, 300 + 100 * i);
  film.send('cut-1', { Start: { shots: [['a', 0, 2], ['b', 0, 2]] } });
  const token = /Bearer (\S+?)"/.exec((await ownerPost(d, 'connect', { project: 'harbour' })).json.connect.line)[1];

  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const p = await openPage(chrome, d.bootstrap.replace('/#', '/?project=harbour#'), { width: 1440, height: 900, hash: '', pictures: false, shots: process.env.CUT0_IDEAS_PAGE_SHOTS ?? null });
  const shown = () => p.ev(SHOWN);
  const until = async (what, f, ms = 20000) => { const from = Date.now(); for (;;) { const s = await shown().catch(() => null); if (s && f(s)) return s; if (Date.now() - from > ms) { await p.shot('failed'); assert.fail(`${what}: ${JSON.stringify(s)} ${p.errors.join(' | ')}`); } await pause(100); } };
  const press = (what, settle = 150) => p.pressOn(`[...document.querySelectorAll('.ideas-page button')].find((b) => b.offsetParent && !b.matches('.id-card') && (b.textContent.trim() === ${JSON.stringify(what)} || b.textContent.trim().startsWith(${JSON.stringify(what)})))`, settle);
  const card = (n, settle = 150) => p.press(`.id-card[data-card="m${n}"]`, settle);
  const told = () => triesOf(d.store, 'harbour', { sent: createTries({ rootOf: () => film.root, projects: () => ['harbour'] }).of('harbour') }).tries;
  const sent = (n, files, more) => ({ n, at: at(n * 10), files: files.map((f) => ({ file: `renders/${f}`, long_s: 4 })), said: [], ...more });
  const word = (n, text) => ({ at: at(n * 10 + 2), text });
  const tries = [
    sent(1, ['lake-1.mp4'], { part: 'Ending', idea: 'The Empty Lake', answer: 'no', told: 'The lake at dawn.', said: [word(1, 'nobody is in it')] }),
    sent(2, ['lake-2.mp4'], { part: 'Ending', idea: 'The Empty Lake', answer: 'partly', said: [word(2, 'better, and still cold')] }),
    sent(3, ['song-1.mp4', 'song-2.mp4'], { part: 'Opening', idea: 'The Song First', answer: 'liked', said: [word(3, 'the second one, I love it')] }),
    sent(4, ['lamp-1.mp4'], { part: 'Ending', idea: 'One Lamp', after: 2 }),
  ];

  await t.test('a film has the page as soon as something was sent for it, in the place of Story', async () => {
    await until('the film', (s) => s.views.length === 4);
    assert.deepEqual((await shown()).views, ['Story', 'Film', 'Footage', 'Settings']);
    writeTries(film.root, { tries, chats: {} });
    await until('the page is there by itself', (s) => s.views[0] === 'Ideas');
    await p.pressOn("[...document.querySelectorAll('.frame-view')].filter((e) => e.offsetParent).find((e) => e.textContent === 'Ideas')", 0);
    const s = await until('the tries', (x) => x.cards.length === 3);
    assert.deepEqual([s.views, s.rows], [['Ideas', 'Film', 'Footage', 'Settings'], ['Opening1', 'Ending3']]);
    assert.deepEqual(s.names, ['The Empty Lake', 'One Lamp'], 'it opens on the part where something happened last');
    assert.deepEqual(s.cards.map((c) => c.replace(/\d+ May, \d\d:\d\d/, 'when')), ['Turned Down \u00b7 when | \u201cnobody is in it\u201d', 'Partly Liked \u00b7 when | \u201cbetter, and still cold\u201d', 'when | Nothing said yet *']);
    assert.equal(s.lines.length, 2, 'from the first try to the second, and from there to what came out of it');
    assert.deepEqual([s.title, s.notes], ['One Lamp', ['You said nothing about it yet.', 'Came out of The Empty Lake']]);
    await p.wait("return document.querySelectorAll('.id-pic img').length === 3", 60000);
    await p.wait("const v = document.querySelector('.ts-video'); return v && !v.paused && v.muted && v.currentTime > 0");
    await pause(300);
    await p.shot('ideas');
  });

  await t.test('opened again, the row of pages is right from its first moment', async () => {
    await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__rows = []; const look = () => { const r = [...document.querySelectorAll('.frame-view')].map((e) => e.textContent).join(); if (r && window.__rows.at(-1) !== r) window.__rows.push(r); }; new MutationObserver(look).observe(document, { childList: true, subtree: true });` });
    await p.ev('location.reload()').catch(() => {});
    await p.wait("return window.__rows?.length > 0 && document.querySelectorAll('.frame-view').length >= 4");
    await pause(1200);
    assert.deepEqual(await p.ev("return [...new Set(window.__rows.flatMap((r) => r.split(',')))].sort()"), ['Film', 'Footage', 'Ideas', 'Settings'], 'never Story in its place');
    await p.pressOn("[...document.querySelectorAll('.frame-view')].filter((e) => e.offsetParent).find((e) => e.textContent === 'Ideas')", 0);
    await until('the tries again', (x) => x.cards.length === 3);
  });

  await t.test('the one in hand plays, with all they said of it and what it was sent with', async () => {
    await card(1);
    const s = await until('the first', (x) => x.title === 'The Empty Lake');
    assert.ok(s.said[0].startsWith('\u201cnobody is in it\u201d'));
    assert.deepEqual([s.told, s.pressed, s.by], [['The lake at dawn.'], ['Turned Down'], ['As your agent read it']]);
    await p.key('Space');
    await p.wait("const v = document.querySelector('.ts-video'); return !v.paused && !v.muted");
    await p.key('Right');
    await until('the next', (x) => x.cards[1].endsWith('*'));
    // Several movies sent at once are one try, and each of them plays.
    await press('Opening');
    await until('the other part', (x) => x.movies === 2 && x.title === 'The Song First');
    await p.pressOn("document.querySelectorAll('.id-movie')[1]", 300);
    const key = await p.ev("return document.querySelector('.ts-large img').src");
    assert.equal(key, await p.ev("return document.querySelectorAll('.id-movie img')[1].src"));
    await press('Ending');
  });

  await t.test('how they took it they say themselves, and that holds until they take it back', async () => {
    await card(2);
    await until('in hand', (x) => x.by[0] === 'Partly liked, as your agent read it' && !x.pressed.length);
    await press('Turned Down');
    await until('turned down', (x) => x.pressed[0] === 'Turned Down' && !x.by.length);
    assert.deepEqual([told()[1].state, told()[1].liked], ['no', false]);
    await press('Liked');
    await until('liked', (x) => x.pressed[0] === 'Liked' && x.cards[1].startsWith('Liked'));
    assert.deepEqual([told()[1].state, told()[1].liked], ['liked', true]);
    await press('Liked');
    await until('as it was read', (x) => x.by[0] === 'Partly liked, as your agent read it');
    assert.deepEqual([told()[1].state, told()[1].took_by], ['partly', null]);
  });

  await t.test('what they write of one stands with it, and an agent is told of which it is', async () => {
    await p.key('c');
    await p.type('the lake needs one light in it');
    await p.key('Return');
    const s = await until('it stands there', (x) => x.said.length === 2);
    assert.ok(s.said[1].startsWith('\u201cthe lake needs one light in it\u201d'), s.said[1]);
    assert.equal(await p.ev("return document.querySelector('.id-write').value"), '');
    const { said } = told()[1];
    const r = d.store.db.prepare('SELECT author, kind, data FROM precedents WHERE id = ?').get(said.at(-1).id);
    const note = JSON.parse(r.data);
    assert.deepEqual([r.author, r.kind, note.origin], ['owner', 'note', 'try:2']);
    assert.match(note.context, /^Of the try 2, "The Empty Lake", Ending, sent 3 May, \d\d:\d\d: renders\/lake-2\.mp4$/);
    const brief = (await tool(d, token, 'brief', { project: 'harbour' })).text;
    assert.ok(brief.includes('the lake needs one light in it') && brief.includes('renders/lake-2.mp4'), 'the brief tells the words and the movie they are of');
  });

  await t.test('what an agent is about to make stands there before it is made', async () => {
    assert.ok((await tool(d, token, 'taste', { project: 'harbour', idea: 'The film ends on one lamp on the water that goes out.' })).status < 300);
    const s = await until('the next one', (x) => x.names.includes('Next'));
    assert.ok(s.cards.some((c) => c === 'The film ends on one lamp on the water that goes out.'), JSON.stringify(s.cards));
    await p.shot('next');
  });

  await t.test('everything at once, and back to full size', async () => {
    writeTries(film.root, { tries: [...tries, ...[5, 6, 7, 8, 9, 10, 11, 12].map((n) => sent(n, ['lamp-1.mp4'], { part: 'Ending', idea: `Lamp ${n}`, after: n % 3 === 2 ? 4 : n - 1, answer: 'no', said: [word(n, 'no')] }))], chats: {} });
    await until('many of them', (x) => x.cards.length === 12);
    const inside = () => p.ev("const m = document.querySelector('.id-mid'); return [m.scrollHeight <= m.clientHeight + 1 && m.scrollWidth <= m.clientWidth + 1, Number(document.querySelector('.id-plane').style.zoom)];");
    assert.equal((await inside())[0], false);
    await p.key('f', 400);
    const [all, zoom] = await inside();
    assert.ok(all && zoom < 1, `everything is there at ${zoom}`);
    await p.shot('all');
    await p.key('f', 400);
    assert.equal((await inside())[1], 1);
  });

  await t.test('on a phone it is the canvas first, then the one that was pressed', async () => {
    await p.tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pause(500);
    await p.shot('phone-canvas');
    await card(1, 400).catch(() => p.pressOn("document.querySelector('.id-card')", 400));
    await p.wait("const e = document.querySelector('.ideas-page .ts-detail'); return e?.offsetParent && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().right <= innerWidth + 8");
    await p.shot('phone-one');
  });
  await waitFor(() => p.errors.length === 0);
  assert.deepEqual(p.errors, []);
});
