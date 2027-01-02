// The film's name stands at the top left of every page and does the same on each: his films open behind it, over the
// page he is on; Esc brings that page back as he left it, and a film chosen opens on Film. Walked by key and with the
// pointer over every page of the row and over the shots of a part, on a real cut0 with two made-up films.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { startTestDaemon, makeMedia, boardGet, ownerPost, mint, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { openPage, pause } from './next-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_FILMS_SHOTS || null;
const PAGES = ['footage', 'settings'];
// The page in front, its name in the top line, and his films where they are open.
// What cut0 reads out of the clips meanwhile is counted on the page as it comes: those counts are no part of how he left it.
const SEEN = `const pages = [...document.body.children].filter((e) => e.querySelector('.frame-line') && !e.classList.contains('leaving') && getComputedStyle(e).visibility !== 'hidden');
  const front = pages.at(-1); const name = front.querySelector('.frame-title'); const r = name.getBoundingClientRect(); const s = getComputedStyle(name); const i = name.querySelector('i')?.getBoundingClientRect();
  const on = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { front: front.id || 'view', here: front.querySelector('.frame-views').dataset.here, title: name.textContent, pressed: name.contains(on), open: name.getAttribute('aria-expanded'),
    look: [name.tagName, Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), s.fontSize, s.fontWeight, s.color, i && Math.round(i.left)].join(' '),
    films: [...document.querySelectorAll('.films .card-name, .films .film-new .frame-label')].map((e) => e.textContent), held: [...document.querySelectorAll('.films .chapter-mark')].find((x) => x.style.display !== 'none')?.dataset.key ?? null,
    cmds: [...front.querySelectorAll('.frame-commands .frame-label')].map((e) => e.textContent), keys: document.activeElement?.className ?? null, hears: document.getElementById('board').getAttribute('aria-hidden'),
    words: front.textContent.replace(/\\s+/g, ' ').replace(/(People|Things|Places|Said|Sound|Taken|Techniques)\\d+/g, '$1'), behind: document.querySelectorAll('[data-behind]:not(.leaving)').length, same: window.__view === front };`;

test('his films open behind the name on every page, and Esc goes back to the page he came from', { skip, timeout: 400000 }, async () => {
  const dir = tempDir('films-everywhere');
  const d = await startTestDaemon('films-everywhere', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats'), claudeCode: false, fcpWatch: false });
  const chrome = await launchChrome();
  const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };
  try {
    const agent = await mint(d, 'lane-cuts', ['read', 'propose']);
    for (const [id, title, files] of [['harbour', 'Harbour days', ['clip30.mp4', 'late.mp4']], ['canal', 'Canal days', ['clip25.mov']]]) {
      const folder = path.join(dir, title);
      await makeMedia(folder, files);
      ok(await ownerPost(d, 'ingest', { project: id, folder, title }));
      const clips = await waitFor(async () => { const l = ok(await boardGet(d, `/api/board/media?project=${id}&kind=video`)).assets; return l.length === files.length && l; }, { timeoutMs: 60000 });
      ok(await ownerPost(d, 'scene', { project: id, action: 'add', name: 'Opening' }));
      ok(await tool(d, agent, 'propose', { project: id, branches: [{ scene: d.store.sceneRows(id).find((r) => r.name === 'Opening').id, label: 'Boat first', rationale: 'Made up.', ranges: clips.map((c) => ({ asset: c.id, in: 0, out: 1 })) }] }));
    }
    const p = await openPage(chrome, d.bootstrap.replace('/#', '/?project=harbour#'), { width: 1440, height: 900, hash: '', pictures: false, shots: SHOTS });
    const see = () => p.ev(SEEN);
    const until = async (what, f, ms = 20000) => { const t = Date.now(); for (;;) { const s = await see().catch(() => null); if (s && f(s)) return s; if (Date.now() - t > ms) assert.fail(`${what}: ${JSON.stringify(s)}`); await pause(50); } };
    const at = (id) => until(id, (s) => s.here === id && !s.films.length);
    await p.wait("return document.querySelector('.card.part .item img')");
    const film = await see();
    const FILMS = ['Canal days', 'Harbour days', 'New Film'];
    // The name in front: where it is pressed, and where the keys are put on it.
    const name = "[...document.querySelectorAll('.film-name')].filter((e) => getComputedStyle(e).visibility !== 'hidden').at(-1)";
    const press = () => p.pressOn(name, 100);
    // Film's own, and then each page as he would go to it.
    const open = async (id) => {
      if (id === 'shots') { await p.press('.card.part', 600); await p.key('Return', 0); return until('the shots', (s) => s.front === 'view' && s.here === 'film'); }
      await p.press(`.frame-view[data-view=${id}]`, 0);
      return at(id);
    };
    const rest = async (id) => {
      // What is read after it opened is there.
      let was = '';
      await until(`${id} at rest`, (s) => { const still = s.words === was; was = s.words; return still; });
      await pause(700);
      await p.ev("window.__view = [...document.body.children].filter((e) => e.querySelector('.frame-line') && !e.classList.contains('leaving')).at(-1);");
      return see();
    };
    // The newest worked on stands first, and cut0 may be at work on either, also between one look and the next.
    const TITLES = { 'film:canal': 'Canal days', 'film:harbour': 'Harbour days', 'film:new': 'New Film' };
    const toCanal = async (s) => { for (let i = 0; i < 6 && s.held !== 'film:canal'; i++) { await p.key(s.films.indexOf('Canal days') > s.films.indexOf(TITLES[s.held]) ? 'Right' : 'Left', 100); s = await see(); } return s; };
    for (const id of [...PAGES, 'shots']) {
      await open(id);
      const was = await rest(id);
      assert.deepEqual([was.front, was.title, was.look, was.pressed, was.open], ['view', 'Harbour days', film.look, true, 'false'], `${id}: the name stands and looks as on Film`);
      // With the pointer.
      await press();
      let s = await until(`${id}: his films`, (x) => x.films.length === 3);
      assert.deepEqual([s.front, s.here, s.look, s.open, s.behind, s.hears], ['board', was.here, film.look, 'true', 1, null], `${id}: over the page he is on`);
      assert.deepEqual([[...s.films].sort(), s.held, s.cmds], [[...FILMS].sort(), 'film:harbour', ['Open', 'Close']]);
      await p.wait("return document.querySelectorAll('.films .card img').length === 2");
      await p.shot(`everywhere-${id}`);
      await press();
      s = await until(`${id} again`, (x) => !x.films.length);
      assert.deepEqual([s.front, s.same, s.behind, s.hears, s.words], ['view', true, 0, 'true', was.words], `${id}: as he left it`);
      // By key: from the name, to another card, and back.
      await p.ev(`${name}.focus();`);
      await p.key('Return', 50);
      s = await until(`${id}: his films by key`, (x) => x.films.length === 3);
      s = await toCanal(s);
      assert.deepEqual([s.held, s.front], ['film:canal', 'board'], `${id}: the arrows are the cards'`);
      await p.key('Esc', 100);
      s = await until(`${id} by Esc`, (x) => !x.films.length);
      assert.deepEqual([s.front, s.same, s.words, /film-name/.test(s.keys)], ['view', true, was.words, true], `${id}: back, with the keys on the name`);
      // A film chosen opens on Film, by the keys; and back to the first with the pointer.
      await p.key('Space', 50);
      await toCanal(await until(`${id}: his films by Space`, (x) => x.films.length === 3));
      await p.key('Return', 0);
      s = await until(`${id}: the other film`, (x) => x.title === 'Canal days' && !x.films.length);
      assert.deepEqual([s.front, s.here, s.films, s.behind], ['board', 'film', [], 0], `${id}: on Film`);
      await press();
      await until('his films on Film', (x) => x.films.length === 3);
      await p.press('[data-key="film:harbour"]', 0);
      await until('the first film', (x) => x.title === 'Harbour days' && !x.films.length);
      await p.wait("return document.querySelector('.card.part .item img')");
    }
    // The film he is in, chosen over another page, is gone to on Film; E goes on along the row from there; a new film.
    await open('footage');
    await press();
    await until('his films over Footage', (x) => x.films.length === 3);
    await p.press('[data-key="film:harbour"]', 400);
    let s = await until('Film', (x) => !x.films.length);
    assert.deepEqual([s.front, s.here, s.title], ['board', 'film', 'Harbour days']);
    await open('footage');
    await press();
    await until('his films over Footage again', (x) => x.films.length === 3);
    await p.key('e', 100);
    s = await at('settings');
    assert.deepEqual([s.front, s.behind], ['view', 0]);
    await press();
    await until('his films over Settings', (x) => x.films.length === 3);
    await p.press('.film-new', 100);
    await p.wait("return document.querySelector('#board').dataset.first === 'nothing' && location.search === '?new=1'");
    assert.equal(await p.ev("return document.querySelectorAll('body > :not(#board, .leaving) .frame-line').length"), 0, 'no page stands over it');
    await p.key('Esc', 0);
    await until('the film he came from', (x) => x.title === 'Harbour days' && x.here === 'film');
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await d.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
