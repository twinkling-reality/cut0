// The newcomer's path on the screen, in headless Chrome on a real test daemon, with no reload and no
// asks of a version reaches it; a pick can be changed; a version's file is on the version. Every folder,
// clip and chat is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { tmpDir, startTestDaemon, makeMedia, tool, request, bearer, boardGet, BIN_DIR } from './helpers.mjs';
import { openPage, pause } from './next-page.mjs';
import { createDemo } from '../src/demo.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const PROJECT = 'made-up-trip';
const KEY = /Bearer (cut0_[A-Za-z0-9_-]+)"/;
const SEEN = `const all = (s) => [...document.querySelectorAll(s)].map((e) => e.textContent);
  const pn = document.querySelector('.chapter-ask');
  return { rows: all('.chapter-chosen dt, .chapter-chosen dd, .film-known dt, .film-known dd'), known: all('.film-known .facts-name, .film-known .facts-small').join(', '), versions: all('.card.version'), line: all('.reading-said, .facts-said').join(' '),
    uses: !!document.querySelector('.film-known [data-command="use"]'),
    cmds: [...document.querySelectorAll('.frame-command')].map((c) => [...c.querySelectorAll('.frame-key')].map((k) => k.textContent).join('') + ' ' + c.querySelector('.frame-label').textContent),
    ask: pn?.dataset.open === '1' ? pn.innerText : null, all: document.body.innerText };`;

// What a test left open when it failed: stopped, so the run ends and says so.
const left = new Set();
const stopAll = async () => { for (const d of left) await d.stop().catch(() => {}); left.clear(); };

// A cut0 with two clips in a film and nothing cut, its page open and never loaded again.
async function film(chrome, name) {
  const dir = tmpDir(name);
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') });
  left.add(d);
  const p = await openPage(chrome, d.bootstrap, { hash: '', pictures: false });
  await p.wait("return document.querySelector('#board')?.dataset.first === 'nothing'");
  await p.ev('window.same = true; return true;');
  const media = path.join(dir, 'Made-up trip');
  await makeMedia(media, ['clip30.mp4', 'late.mp4']);
  await p.key('j');
  await p.type(media);
  await p.key('Return');
  await p.wait("return document.querySelector('#board')?.dataset.first === 'ready'", 60000);
  // Right after the footage was added the act that takes it out again stands beside it.
  const corner = (label) => p.wait(`return [...document.querySelectorAll('.frame-command .frame-label')].some((e) => e.textContent === ${JSON.stringify(label)})`);
  const seen = () => p.ev(SEEN);
  const connect = async ({ byHand = false } = {}) => {
    if (byHand) await p.press('.frame-view[data-view="settings"]');
    else { await corner('Connect a chat'); await p.key('j', 600); }
    await p.wait("return !!document.querySelector('.st-row')");
    if (byHand) {
      const row = "[...document.querySelectorAll('.st-row')].find((e) => /Connect a chat/.test(e.textContent))";
      await p.ev(`if (!${row}) [...document.querySelectorAll('*')].find((e) => !e.children.length && /^Connections$/.test(e.textContent.trim()))?.click(); return true;`);
      await p.wait(`const e = ${row}; e?.click(); return !!e;`);
    }
    await p.key('Return', 600);
    const text = await p.wait("return document.querySelector('.st-detail .st-line')?.textContent");
    await p.key('Esc');
    await p.press('.frame-view[data-view="film"]');
    return KEY.exec(text)[1];
  };
  const clips = async () => (await boardGet(d, `/api/board/media?project=${PROJECT}&kind=video&limit=10&offset=0`)).json.assets.map((a) => a.id);
  return { dir, d, p, corner, seen, connect, clips, async close() { assert.equal(await p.ev('return window.same'), true, 'the page was never loaded again'); assert.deepEqual(p.errors, []); await p.close(); left.delete(d); await d.stop(); } };
}

test('a chat connected in Settings moves the film on by itself: it is there at once, and heard from at its first call', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const f = await film(chrome, 'newcomer-connect');
    const key = await f.connect();
    await f.corner('Say what the film is');
    assert.match((await f.seen()).all, /not heard from yet/);
    assert.equal((await tool(f.d, key, 'lane_resume')).status, 200);
    await f.p.wait("return /heard from just now/.test(document.querySelector('.chapter-chosen')?.textContent ?? '')");
    await f.close();
    // One connected from a terminal, with no title and no role, says nothing until it calls.
    const g = await film(chrome, 'newcomer-terminal');
    await g.corner('Connect a chat');
    const { token } = (await request(`${g.d.api}/api/tokens`, { method: 'POST', headers: bearer(g.d.leadToken), body: { lane: 'editor', project: PROJECT } })).json;
    assert.equal((await tool(g.d, token, 'lane_resume')).status, 200);
    await g.corner('Say what the film is');
    await g.close();
  } finally { await chrome.close(); await stopAll(); }
});

// The chat's two versions of a first part, from the two clips.
async function twoVersions(f, key) {
  const [a, b] = await f.clips();
  for (const [label, why, asset] of [['First light', 'It opens quietly.', a], ['Straight in', 'It starts on the move.', b]]) {
    const r = await tool(f.d, key, 'propose', { project: PROJECT, branches: [{ scene: 'Opening', label, why, ranges: [{ asset, in: 0, out: 1.5 }] }] });
    assert.equal(r.status, 201, r.text);
  }
  await f.p.wait("return document.querySelector('.card.part .item')");
  if (!(await f.p.ev("return !!document.querySelector('.card.part.open')"))) await f.p.press('.card.part', 800);
  await f.p.wait("return document.querySelector('.film-known .facts-name') && document.querySelectorAll('.card.version').length === 1");
}
// Takes the version that says this into his hand: its card under the part, else the part itself, whose own it is.
async function take(f, words) {
  const at = await f.p.ev(`const e = [...document.querySelectorAll('.card.version')].find((x) => x.textContent.includes(${JSON.stringify(words)})); return e?.dataset.key ?? null;`);
  if (at) return f.p.press(`.card.version[data-key="${at}"]`, 500);
  if (!(await f.seen()).known.includes(words)) { await f.p.key('Up', 400); await f.p.key('Up', 400); }
  assert.ok((await f.seen()).known.includes(words), `${words}: ${JSON.stringify(await f.seen())}`);
}

test('a connected chat has one name on the film, in Agents and in the ask, the one Settings gives it', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const f = await film(chrome, 'newcomer-name');
    const key = await f.connect();
    await twoVersions(f, key);
    await f.p.key('/', 600);
    assert.deepEqual(await f.p.ev("return [document.querySelector('.chapter-ask-field').placeholder, document.querySelector('.ask-model').textContent]"), ['Ask \u201cChat 1\u201d', 'no model named']);
    // And it reaches that chat: an ask that names nobody is in no chat's inbox.
    await f.p.type('Is the second clip sharp?');
    await f.p.key('Return', 600);
    const got = async () => (await tool(f.d, key, 'board_inbox')).json.items.filter((x) => x.type === 'agent_ask').map((x) => x.text);
    for (let i = 0; i < 20 && !(await got()).length; i++) await pause(100);
    assert.deepEqual(await got(), ['Is the second clip sharp?']);
    await f.p.key('Esc');
    await f.p.press('.frame-view[data-view="agents"]');
    await f.p.wait("return document.querySelector('.agents-view .grp-text')?.textContent === 'Chat 1'");
    assert.doesNotMatch((await f.seen()).all, /No agent has worked/);
    await f.close();
  } finally { await chrome.close(); await stopAll(); }
});

test('a new version goes to the chat that made the one in hand, else to the one heard from last, and with none connected that is said', { skip, timeout: 300000 }, async () => {
  const chrome = await launchChrome();
  try {
    const f = await film(chrome, 'newcomer-new-version');
    const asked = async (key) => (await tool(f.d, key, 'board_inbox')).json.items.filter((x) => x.type === 'agent_ask').map((x) => x.text);
    const say = async (text) => { await f.p.key('n', 500); await f.p.type(text); await f.p.key('Return'); await f.p.wait("return !!document.querySelector('.reading-said, .facts-said')"); return (await f.seen()).line; };
    // None is connected: the versions came another way.
    await twoVersions(f, f.d.leadToken);
    assert.equal(await say('Shorter'), 'New version planned. No chat is connected: Settings, Connections.');
    const one = await f.connect({ byHand: true });
    assert.equal((await tool(f.d, one, 'propose', { project: PROJECT, branches: [{ scene: 'Opening', label: 'By the first chat', why: 'It asks less.', ranges: [{ asset: (await f.clips())[0], in: 0, out: 1 }] }] })).status, 201);
    const two = await f.connect({ byHand: true });
    assert.equal((await tool(f.d, two, 'lane_resume')).status, 200);
    await f.p.wait("return [...document.querySelectorAll('.card.version, .film-known')].some((e) => /By the first/.test(e.textContent))");
    // On the first chat's version, to the first chat, though the second was heard from last.
    await take(f, 'By the first chat');
    assert.equal(await say('Start on the boats'), 'New version sent to Chat 1.');
    assert.deepEqual([await asked(one), await asked(two)], [['Start on the boats'], []]);
    // Once the chat has made it, the plan is replaced by it.
    const [ask] = (await tool(f.d, one, 'board_inbox')).json.items.filter((x) => x.type === 'agent_ask');
    assert.equal((await tool(f.d, one, 'propose', { project: PROJECT, answers_asks: [ask.ask], branches: [{ scene: 'Opening', label: 'On the boats', why: 'As you asked.', ranges: [{ asset: (await f.clips())[1], in: 0, out: 1 }] }] })).status, 201);
    await f.p.wait("return [...document.querySelectorAll('.card.version, .film-known')].some((e) => /On the boats/.test(e.textContent))");
    // On one no chat made, to the one heard from last.
    await take(f, 'Shorter');
    assert.equal((await tool(f.d, two, 'board_inbox')).status, 200);
    await pause(1500);
    const last = await say('Only the sea');
    const got = [await asked(one), await asked(two)];
    assert.deepEqual([last, got], ['New version sent to Chat 2.', [['Start on the boats'], ['Only the sea']]]);
    await f.close();
  } finally { await chrome.close(); await stopAll(); }
});

test('a pick can be changed: the other version can still be used, in one press, and takes its place in the film', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const f = await film(chrome, 'newcomer-change');
    await twoVersions(f, await f.connect());
    // The one the page says is in the film.
    const plays = async () => /^.*In the film now, ([^,]+)/.exec((await f.seen()).known)?.[1] ?? null;
    for (const [label, count] of [['First light', 1], ['Straight in', 2], ['First light', 3]]) {
      await take(f, label);
      assert.ok((await f.seen()).uses, `${label}: ${JSON.stringify(await f.seen())}`);
      await f.p.key('u');
      await f.p.wait(`return /In the film now, ${label}/.test(document.querySelector('.film-known .facts-small')?.textContent ?? '')`);
      for (let i = 0; i < 50 && f.d.store.listPrecedents({ project: PROJECT }).filter((x) => x.kind === 'pick').length < count; i++) await pause(100);
      assert.equal(await plays(), label);
    }
    await pause(1000);
    const all = f.d.store.listPrecedents({ project: PROJECT });
    assert.deepEqual([all.map((x) => x.kind), all.map((x) => x.status).sort()], [['pick', 'pick', 'pick'], ['standing', 'superseded', 'superseded']]);
    assert.equal(await plays(), 'First light', 'and it stays after the film is read again');
    await f.close();
  } finally { await chrome.close(); await stopAll(); }
});

test('a no with the reason typed first goes on: the number asked for is taken as the choice, and the version reads as dropped', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const f = await film(chrome, 'newcomer-no');
    await twoVersions(f, await f.connect());
    const panel = () => f.p.ev("const x = document.querySelector('.chapter-ask'); return { asks: /Choose 1 to 4 first\\./.test(x.textContent), on: [...x.querySelectorAll('.ask-choice.on')].map((e) => e.textContent), text: x.querySelector('.chapter-ask-field').value };");
    await f.p.key('Down', 400);
    await f.p.key('v', 400);
    await f.p.type('In the air.');
    await f.p.key('Return', 400);
    assert.deepEqual(await panel(), { asks: true, on: [], text: 'In the air.' });
    await f.p.key('4', 300);
    assert.deepEqual(await panel(), { asks: false, on: ['4Drop'], text: 'In the air.' }, 'the choice, and no word of his reason');
    await f.p.key('Return', 600);
    // His reason stands with the version, as what he said of it.
    await f.p.wait("return /In the air/.test(document.querySelector('.film-known [data-row=\"You said\"] dd')?.textContent ?? '')");
    await f.close();
  } finally { await chrome.close(); await stopAll(); }
});

test('the version he picks in the example stays, with its file and how it gets into the film, and nothing made for the stand-in agent is read', { skip, timeout: 300000 }, async () => {
  const chrome = await launchChrome();
  const demo = await createDemo({ port: 0, dataDir: path.join(tmpDir('newcomer-example'), 'data'), binDir: BIN_DIR, quiet: true });
  left.add(demo);
  try {
    const p = await openPage(chrome, demo.boardLink, { hash: '', pictures: false });
    const seen = () => p.ev(SEEN);
    await p.wait("return [...document.querySelectorAll('.frame-command .frame-label')].at(-1)?.textContent === 'Look at Turn'");
    await p.key('j', 800);
    assert.match((await seen()).all, /Compare two split-edit cuts on the turn\s/);
    await p.key('1', 500);
    await p.wait("return /J-cut lead/.test(document.querySelector('.film-known .facts-head')?.textContent ?? '')");
    assert.equal((await seen()).versions.some((v) => /L-cut carry/.test(v)), false, 'the one he did not pick is gone, as before');
    const { uses, all } = await seen();
    assert.equal(uses, false);
    const file = await p.ev("const a = document.querySelector('.film-known a.act'); const r = await fetch(a.href); return [r.status, (await r.text()).slice(0, 400)];");
    assert.equal(file[0], 200);
    assert.match(file[1], /fcpxml/);
    assert.doesNotMatch(all, /\[demo/);
    await p.press('.frame-view[data-view="agents"]');
    await p.wait("return /Audition tighter L-cut pacing across the middle/.test(document.body.innerText)").catch(async (e) => { console.error(await p.ev('return document.body.innerText')); throw e; });
    assert.doesNotMatch((await seen()).all, /\[demo/);
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await stopAll(); }
});
