// What a stranger does to see a chat's film in cut0, walked on the real page in headless Chrome: open it,
// one press, say "use cut0" in a chat, and the film is there by itself with what was taken in and Undo
// (src/board/claude-once.js). Presses, typed letters and lines for Terminal are counted. The home folder,
// the film and the chat are made up, and what would open on this Mac opens here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeMedia, ownerPost, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { cut0, freePort, ok } from './loop-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { TOOK } from '../src/board/claude-words.js';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const root = fs.realpathSync(tmpDir('claude-once'));
const at = { dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys') };
const home = path.join(root, 'home');
const opened = path.join(root, 'opened');
const film = path.join(root, 'Harbour film');
const card = path.join(root, 'Card');
let d;
let chrome;
let who = null;

before(async () => {
  if (skip) return;
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  await makeMedia(path.join(film, 'Clips'), ['clip30.mp4', 'clip25.mov']);
  await makeMedia(card, ['clip30.mp4']);
  fs.writeFileSync(path.join(film, 'opening-v1.json'), JSON.stringify({ part: 'Opening', fps: 25, shots: [{ num: '1', rec: [0, 50], media: 'clip30.mp4', in: 0, out: 2 }] }));
  const opener = path.join(root, 'opener');
  fs.writeFileSync(opener, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${opened}'\n`, { mode: 0o755 });
  d = await startTestDaemon('claude-once', { workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, ...at, port: await freePort(), claudeProjects: tmpDir('claude-once-chats'), claude: { home }, setup: { caller: async () => who, forward: [opener] } });
  chrome = await launchChrome();
});
after(async () => { await chrome?.close(); await d?.stop(); });

const shots = process.env.CUT0_SETUP_SHOTS ?? null;
const words = "return [...document.querySelectorAll('.only-title, .only-line, .only-action, .only-more')].map((e) => e.textContent)";
const sheet = "return [...document.querySelectorAll('.once p, .once button')].map((e) => e.textContent)";
const use = (cwd, ...more) => cut0(['use', ...more, '--data', at.dataDir, '--keys', at.keyDir], { cwd, env: { CLAUDECODE: '1' } });

test('a stranger: open it, one press, "use cut0" in a chat, and the film is there', { skip, timeout: 240000 }, async () => {
  const count = { presses: 0, letters: 0, pages: 0 };
  const p = await openPage(chrome, d.bootstrap, { width: 1440, height: 900, hash: '', pictures: false, shots });
  count.pages++;
  await p.wait("return document.querySelector('.only-action')");
  assert.deepEqual(await p.ev(words), ['Connect Claude to cut0', 'One press, for every chat and every film from now on.', 'Connect Claude', 'Add Footage Without Claude']);
  await p.shot('once 1 the first page');
  await p.press('.only-action');
  count.presses++;
  await p.wait("return document.querySelector('.only-title')?.textContent === 'Claude is connected'");
  assert.deepEqual(await p.ev(words), ['Claude is connected', 'Say "use cut0" in a chat of Claude Code. Its film opens here by itself.', 'Add Footage Without Claude']);
  await p.shot('once 2 connected');

  // In the chat: the agent runs the one command its skill names.
  who = { folder: film, pid: 10 };
  const r = await use(film, '--footage', card);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Harbour film is in cut0, which you have open: http/);
  // The page that is open goes to the film by itself, and no other is opened.
  const q = p;
  await q.wait("return document.querySelector('.once-head')", 30000);
  assert.equal(fs.existsSync(opened), false);
  assert.equal(await q.ev("return document.querySelector('.frame-title')?.textContent"), 'Harbour film');
  assert.equal(await q.ev("return document.querySelector('[data-view=setup]')"), null, 'no page of questions');
  await q.shot('once 3 the film, as it opens');
  await q.wait("return document.querySelectorAll('.once p').length === 3", 60000);
  await pause(800);
  await q.shot('once 3 the film');
  assert.deepEqual(await q.ev(sheet), ['Your chat is connected', 'cut0 read 1 version of a part and 2 clips from Harbour film.', '1 more clip is in Card, outside this folder.', 'Add 1 clip from Card', 'Undo', 'Close']);
  await q.wait("return document.querySelector('.place-button')?.textContent === '1 question'", 30000);
  console.log(`# presses ${count.presses}, letters ${count.letters}, pages ${count.pages}, lines for Terminal 0`);
  assert.deepEqual(count, { presses: 1, letters: 0, pages: 1 });

  // With his films open over this one the sheet steps away, and is there again after.
  const there = () => q.ev("return [!!document.querySelector('.films .film-new'), getComputedStyle(document.querySelector('.once')).visibility]");
  await q.press('.tab-all > .tab-go', 500);
  assert.deepEqual(await there(), [true, 'hidden']);
  await q.shot('once 3 his films');
  await q.press('.tab[data-tab="harbour-film"] > .tab-go', 500);
  assert.deepEqual(await there(), [false, 'visible']);

  // The footage outside: one press.
  await q.press('[data-once="more"]');
  await q.wait("return !document.querySelector('[data-once=\"more\"]') && document.querySelector('[data-once=\"undo\"]')");
  assert.ok(d.store.folders('harbour-film').some((f) => f.path === card));
  // All of it back: the page has no film again, and says how to begin.
  await q.press('[data-once="undo"]');
  await q.wait("return document.querySelector('.only-title')?.textContent === 'Claude is connected'", 30000);
  assert.equal(d.store.listProjects().length, 0);
  assert.equal(d.store.allFolders({ ever: false }).length, 0, 'also what they added to it');
  assert.ok(fs.existsSync(path.join(film, 'Clips')) && fs.existsSync(path.join(film, 'opening-v1.json')), 'their files are as they were');
  assert.deepEqual(p.errors, []);
  await p.close();
});

test('what the sheet says while footage is still being read in, and once it is', () => {
  const x = { versions: 12, clips: 263, stills: 0, folder: 'Harbour film', reading: 'Reading in, 40 percent' };
  const says = (more) => { const y = { ...x, ...more }; return [TOOK.line(y), y.reading ? TOOK.reading(y.reading) : null]; };
  assert.deepEqual(says(), ['cut0 read 12 versions of its parts and is reading 263 clips from Harbour film.', '40 percent']);
  assert.deepEqual(says({ versions: 0 }), ['cut0 is reading 263 clips from Harbour film.', '40 percent']);
  assert.deepEqual(says({ versions: 1, stills: 1, reading: 'Waiting to start' }), ['cut0 read 1 version of a part and is reading 263 clips and 1 picture from Harbour film.', 'Waiting to start']);
  assert.deepEqual(says({ reading: undefined }), ['cut0 read 12 versions of its parts and 263 clips from Harbour film.', null]);
  assert.deepEqual(says({ versions: 0, clips: 0, reading: undefined }), ['Versions your chat saves in Harbour film appear here.', null]);
});

test('with films there the one press stands among the chats', { skip, timeout: 120000 }, async () => {
  const { DAEMON } = await import('../src/store.mjs');
  d.store.createProject(DAEMON, { id: 'older', title: 'Older film' });
  const p = await openPage(chrome, d.bootstrap, { width: 1440, height: 900, hash: '', pictures: false, shots });
  await p.ev("const { createApi } = await import('/api.js'); await createApi().act([{ op: 'connect_claude', on: false }]); location.reload();").catch(() => {});
  await p.wait("return document.querySelector('.place-button')?.textContent === 'Connect Chat'", 30000);
  assert.equal(await p.ev("return document.querySelector('.once')"), null);
  await p.press('.place-button');
  await p.wait("return document.querySelector('[data-card=chats] .place-once button')");
  await pause(500);
  await p.shot('once 4 a film and no Claude');
  const chats = "return [...document.querySelectorAll('[data-card=chats] :is(p, button)')].map((e) => e.textContent)";
  assert.deepEqual(await p.ev(chats), ['No chat is connected to this film.', 'One press connects every chat of Claude Code, now and later.', 'Connect Claude']);
  await p.press('[data-card=chats] .place-once button');
  await p.wait("return document.querySelector('[data-card=chats]') && !document.querySelector('.place-once')");
  assert.deepEqual(await p.ev(chats), ['No chat is connected to this film.', 'Say this in your chat:', 'Use cut0 for this film.', 'Copy', 'Its film then opens here by itself.']);
  await p.shot('once 5 after the press');
  await p.wait("return document.querySelector('.place-button')?.textContent === 'Ask'");
  assert.deepEqual(p.errors, []);
  await p.close();
});

test('a chat that is told to use cut0 gets its film on the page that is open; only where none is, one opens', { skip, timeout: 240000 }, async () => {
  ok(await ownerPost(d, 'connect_claude', { on: true }), 201);
  const ferry = path.join(root, 'Ferry film');
  const canal = path.join(root, 'Canal film');
  for (const dir of [ferry, canal]) { await makeMedia(path.join(dir, 'Clips'), ['clip30.mp4']); }
  const said = async (dir, pid) => { who = { folder: dir, pid }; return (await use(dir)).out; };
  const brought = () => { try { return fs.readFileSync(opened, 'utf8').trim().split('\n').length; } catch { return 0; } };
  const pages = async (n) => waitFor(() => d.stream.clients().length === n);
  await pages(0);
  assert.match(await said(ferry, 20), /cut0 opened Ferry film on your screen: http/);
  await waitFor(() => brought() === 1);
  // He looks at that film; a chat of another one shows it there, and nothing new opens.
  const p = await openPage(chrome, d.bootstrap, { width: 1440, height: 900, hash: '', pictures: false, shots });
  const title = (name) => p.wait(`return document.querySelector('.frame-title')?.textContent === ${JSON.stringify(name)}`, 30000);
  await p.ev("location.assign('/?project=ferry-film')");
  await title('Ferry film');
  await pages(1);
  assert.match(await said(canal, 21), /Canal film is in cut0, which you have open: http/);
  await title('Canal film');
  assert.equal(brought(), 1);
  // While he writes, his page stays where it is.
  await pages(1);
  await p.press('.place-button');
  await p.wait("return document.activeElement?.className === 'place-field'");
  await p.type('hold it');
  assert.match(await said(ferry, 22), /Ferry film is in cut0, which you have open: http/);
  await pause(1500);
  assert.deepEqual(await p.ev("return [document.querySelector('.frame-title').textContent, document.querySelector('.place-field').value]"), ['Canal film', 'hold it']);
  assert.deepEqual(p.errors, []);
  // The page closed: the next chat opens one, and the same chat does not again.
  await p.close();
  await pages(0);
  assert.match(await said(canal, 23), /cut0 opened Canal film on your screen: http/);
  await waitFor(() => brought() === 2);
  assert.match(await said(canal, 23), /^cut0 is on in this folder/);
  assert.equal(brought(), 2);
});
