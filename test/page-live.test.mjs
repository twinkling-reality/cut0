// What the page says when cut0 is not there, or not the one it was opened on (src/board/live.js), in
// headless Chrome on a real test daemon with a made-up film: cut0 is stopped and started again, with
// what changed meanwhile; started with other page files; started with a key folder that does not know
// him; takes a call and never answers; cannot save; the disk is full; and the Mac sleeps. Each is said
// once, beside the film's name, with what to do; it goes by itself; what he is typing stays; nothing
// covers the page. Set CUT0_LIVE_SHOTS to a folder for a picture of every state at 1380 by 800 and
// 1100 by 700.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { launchChrome, CHROME } from './cdp.mjs';
import { startTestDaemon, boardGet, ownerPost, request, board, ROOT, tmpDir } from './helpers.mjs';
import { realFilm, PROJECT } from './canvas-real.mjs';
import { open, pause } from './settings-look.mjs';
import { markOf } from '../src/board-mark.mjs';
import { startingAnswer } from '../src/starting-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_LIVE_SHOTS ?? null;
const FAULT = 'rgb(194, 65, 12)';
const STOPPED = 'cut0 stopped. This page goes on when it runs again.';
const SILENT = 'cut0 is not answering. Trying again.';
const STARTING = 'cut0 is still starting. Trying again.';
const OTHER = 'cut0 was updated. Reload this page.';
const CLOSED = 'You are signed out. Sign In';
const SAVES = 'cut0 cannot save. Why';
const SLEPT = 'This Mac was asleep. Catching up.';
const FULL = 'This Mac is almost full. Storage';

// The top lines on the page, the one in front last: what each shows, and whether it stands whole
// inside the line and left of the views' names.
const LINES = `return [...document.querySelectorAll('.frame-line-left')].filter((l) => l.getClientRects().length).map((l) => {
  const box = l.getBoundingClientRect();
  const views = l.parentElement.querySelector('.frame-views')?.getBoundingClientRect();
  // The name stands in the film's own tab (tabs.js), and what is said beside it after the tabs.
  const seen = [...l.querySelectorAll(':scope > .tabs > .tab.on > .tab-in > *, :scope > .frame-beside > *, :scope > :not(.tabs, .frame-beside)')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.top >= box.top - 1 && r.bottom <= box.bottom + 1; });
  return { seen: seen.map((e) => e.textContent), whole: seen.every((e) => e.getBoundingClientRect().right <= Math.min(box.right + 1, views ? views.left - 8 : innerWidth)),
    right: Math.round(views?.right ?? 0), said: l.querySelectorAll('.frame-said').length,
    fault: [...l.querySelectorAll('*')].filter((e) => !e.children.length && getComputedStyle(e).color === '${FAULT}').map((e) => e.textContent) };
});`;
const said = (p) => p.ev("return [...document.querySelectorAll('.frame-said')].at(-1)?.textContent ?? null;");
async function says(p, text, ms = 25000) {
  let at = null;
  for (let i = 0; i < ms / 100; i++) { at = await said(p).catch(() => 'no page'); if (at === text) return; await pause(100); }
  throw new Error(`the top line says ${JSON.stringify(at)}, not ${JSON.stringify(text)}; the page: ${p.errors.join(' | ')}`);
}
const line = async (p) => (await p.ev(LINES)).at(-1);
async function tell(p, text, ms) {
  await says(p, text, ms);
  const l = await line(p);
  assert.equal(l.said, 1, 'said once');
  assert.ok(l.seen.includes(text), `it can be read: ${JSON.stringify(l)}`);
  assert.ok(l.whole, `it stands whole: ${JSON.stringify(l)}`);
  assert.ok(l.seen.length <= 2, 'the name and it, nothing more');
  assert.deepEqual(l.fault, [STOPPED, SILENT, SAVES, FULL].includes(text) ? [text.slice(0, text.indexOf('.') + 1)] : [], 'what stands in the fault colour');
  assert.equal(await p.ev("return document.querySelectorAll('dialog, [role=dialog], [role=alert]').length;"), 0);
}
const field = (p) => p.ev("const f = document.querySelector('.chapter-ask-field'); return f && { text: f.value, focused: document.activeElement === f };");
const press = async (p, key, code, vk) => {
  for (const type of ['keyDown', 'keyUp']) await p.tab.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && key.length === 1 ? { text: key } : {}) });
  await pause(150);
};
const enter = (p) => press(p, 'Enter', 'Enter', 13);
const escape = (p) => press(p, 'Escape', 'Escape', 27);
async function shot(p, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const size = (width, height) => p.tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  for (const [width, height] of [[1380, 800], [1100, 700]]) {
    await size(width, height);
    await pause(700);
    const { data } = await p.tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${width}x${height}-${name}.png`), Buffer.from(data, 'base64'));
  }
  await size(p.width, p.height);
  await pause(300);
}
const clean = (p) => assert.deepEqual(p.errors.filter((e) => !/Failed to load resource|ERR_/.test(e)), []);

// The film on a real daemon that can be stopped and started again on its own port, data and keys.
async function film(name) {
  const r = await realFilm(name);
  const dataDir = path.join(r.dir, 'data');
  const f = { d: r.d, r, keys: `${dataDir}-keys`, db: path.join(dataDir, 'cut0.db'), stop: () => f.d.stop(),
    start: async (more = {}) => { f.d = await startTestDaemon(name, { dataDir, port: r.d.port, loadLimit: 1000, fcpWatch: false, ...more }); return f.d; } };
  return f;
}
const ready = (p) => p.wait("return document.querySelector('.frame-title') && document.querySelectorAll('img.picture').length > 0;", 30000);
// At a part: with none open the key opens the panel of the one button (one-place.test.mjs).
async function typing(p, text) {
  if (!(await p.ev("return !!document.querySelector('.card.part.open');"))) await press(p, 'ArrowDown', 'ArrowDown', 40);
  await press(p, '/', 'Slash', 191);
  await p.wait("return document.activeElement?.classList.contains('chapter-ask-field');");
  await p.type(text);
}

test('cut0 stops and starts again: said once beside the name, nothing typed is lost, and the page is brought up to date', { skip, timeout: 400000 }, async () => {
  const f = await film('page-live');
  const chrome = await launchChrome();
  try {
    let asks = 0;
    for (const [width, height] of [[1380, 800], [1100, 700]]) {
      const p = await open(chrome, asks ? `${f.d.origin}/` : f.d.bootstrap, { width, height });
      await ready(p);
      // On the second page the Settings' own sheet did not come, and it is opened for the first time
      // while cut0 is stopped.
      const unsheeted = !!asks;
      if (unsheeted) {
        await p.tab.send('Network.enable');
        await p.tab.send('Network.setBlockedURLs', { urls: ['*settings.css*'] });
        await p.tab.navigate(`${f.d.origin}/`);
        await ready(p);
      }
      await p.wait(`return document.querySelector('link[data-shots]')?.sheet && document.querySelector('link[data-${unsheeted ? 'review' : 'settings'}]')?.sheet;`);
      await pause(800);
      const rest = await line(p);
      assert.deepEqual([rest.said, rest.fault], [0, []], 'nothing is said while nothing is wrong');
      const words = `Hold on the shore a little longer, at ${width}`;
      await typing(p, words);
      if (!asks) await shot(p, '1-cut0-runs');

      await f.stop();
      await tell(p, STOPPED);
      assert.equal((await line(p)).right, rest.right, "the views' names stay where they are");
      assert.deepEqual(await field(p), { text: words, focused: true }, 'what he types stays, with the keys in it');
      if (!asks) await shot(p, '2-cut0-is-not-running');
      // Sent while nothing is there: it says it was not, and the words are his again.
      await enter(p);
      await p.wait("return /Not Sentcut0 could not be reached/.test(document.querySelector('.chapter-ask')?.textContent ?? '');");
      assert.equal((await field(p)).text, words);
      assert.ok(await p.ev("return !document.querySelector('.ask-mine').textContent;"), 'and stand once');
      assert.equal(await p.ev("return getComputedStyle(document.querySelector('.ask-model')).visibility;"), 'hidden', 'how many work now is not known');
      if (!asks) await shot(p, '3-sent-while-it-is-not-running');
      // A picture asked for meanwhile does not load yet.
      await p.ev(`const { h } = await import('/view.js'); window.late = h('img');
        const failed = new Promise((r) => { window.late.addEventListener('error', r, { once: true }); });
        window.late.src = document.querySelector('img.picture').getAttribute('src') + '&late=1'; await failed; return true;`);

      await f.start();
      await says(p, null);
      assert.deepEqual((await line(p)).seen, rest.seen, 'the top line is as it was');
      assert.equal((await field(p)).text, words, 'the words are still there');
      await p.wait('return window.late.complete && window.late.naturalWidth > 0;');
      // The same words, sent now, arrive, once.
      await enter(p);
      asks++;
      await p.wait(`const r = await (await fetch('/api/board/asks?project=${PROJECT}')).json(); return r.asks.filter((a) => a.text === ${JSON.stringify(words)}).length === 1;`);
      await escape(p);

      // A view opened while it is stopped: nothing in it says a read failed, and it fills by itself.
      await f.stop();
      await says(p, STOPPED);
      await press(p, 'l', 'KeyL', 76);
      await p.wait("return document.querySelector('.pg-top .frame-said');");
      await tell(p, STOPPED);
      await pause(1500);
      assert.doesNotMatch(await p.ev('return document.body.innerText;'), /could not be read|did not answer|could not be reached/);
      if (width === 1380) await shot(p, '4-the-library-while-it-is-not-running');
      await f.start();
      await says(p, null);
      await p.wait("return [...document.querySelectorAll('.lib-img')].some((i) => i.naturalWidth > 0);", 30000);
      if (unsheeted) {
        await escape(p);
        await p.tab.send('Network.setBlockedURLs', { urls: [] });
        await f.stop();
        await says(p, STOPPED);
        await p.ev("document.querySelector('.frame-view[data-view=settings]').click(); return true;");
        await pause(2500);
        assert.equal(await p.ev("return document.querySelector('.pg-top');"), null, 'no view stands without its sheet');
        assert.deepEqual((await line(p)).seen.at(-1), STOPPED);
        await f.start();
        await p.wait("return document.querySelector('.settings-page .pg-top') && document.querySelector('link[data-settings]').sheet;");
        await says(p, null);
      }
      clean(p);
      await p.close();
    }
  } finally { await chrome.close(); await f.stop().catch(() => {}); }
});

test('what changed while cut0 was away, or while this Mac slept, is on the page by itself', { skip, timeout: 400000 }, async () => {
  const f = await film('page-live-back');
  const chrome = await launchChrome();
  try {
    const p = await open(chrome, f.d.bootstrap, { width: 1380, height: 800 });
    await ready(p);
    const reads = () => p.ev("return performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/board/story')).length;");
    // Made up: the clock on the wall goes on by `wall` and the page's own by `ran`.
    const jump = (wall, ran) => p.ev(`if (!window.clocks) { const c = window.clocks = { wall: 0, ran: 0 }; const w = Date.now.bind(Date); const r = performance.now.bind(performance); Date.now = () => w() + c.wall; performance.now = () => r() + c.ran; }
      window.clocks.wall += ${wall}; window.clocks.ran += ${ran}; return true;`);
    const heard = "window.heard = []; new MutationObserver(() => { const e = document.querySelector('.frame-said'); if (e) window.heard.push(e.textContent); }).observe(document.body, { childList: true, subtree: true }); return true;";
    // The page did not run while the clock went on: this Mac slept. cut0 is there; the page catches up.
    await pause(2500);
    const before = await reads();
    await jump(2 * 3600000, 0);
    await tell(p, SLEPT);
    await shot(p, '8-this-mac-was-asleep');
    await says(p, null);
    assert.ok(await reads() > before, 'the story was read again');
    // Hours in a tab that was only held back are not a sleep.
    await p.ev(heard);
    await jump(2 * 3600000, 2 * 3600000);
    await pause(5000);
    assert.deepEqual(await p.ev('return window.heard;'), []);
    // Newer streams take this one's place: the page opens its own again, and nothing is wrong.
    const many = Array.from({ length: 4 }, () => request(`http://127.0.0.1:${f.d.port}/api/owner/stream`, { headers: board(f.d) }).catch(() => null));
    await pause(4000);
    assert.deepEqual(await p.ev('return window.heard;'), []);

    // A version picked elsewhere, right as cut0 is back.
    const story = await f.r.read();
    await f.stop();
    await tell(p, STOPPED);
    await Promise.allSettled(many);
    const d = await f.start();
    const middle = story.film.children[1];
    const choice = middle.choices.find((c) => c.kind === 'versions');
    const r = await ownerPost(d, 'story_pick', { project: PROJECT, choice: choice.id, option: choice.options.find((o) => o.label === 'tighter').id });
    assert.equal(r.status, 201, r.text);
    await says(p, null);
    await p.wait("return /8 s/.test(document.querySelector('.frame-line-left')?.textContent ?? '');");
    clean(p);

    // It takes the call and does not answer: that is not the same as not running.
    await f.stop();
    const deaf = new Set();
    const server = net.createServer((s) => { deaf.add(s); s.on('error', () => {}); s.on('close', () => deaf.delete(s)); });
    await new Promise((ok, no) => { server.once('error', no); server.listen(f.r.d.port, '127.0.0.1', ok); });
    try {
      await tell(p, SILENT, 45000);
      await shot(p, '9-cut0-is-not-answering');
    } finally {
      const closed = new Promise((ok) => server.close(ok));
      for (const s of deaf) s.destroy();
      await closed;
    }
    await tell(p, STOPPED);
    await f.start();
    await says(p, null);
  } finally { await chrome.close(); await f.stop().catch(() => {}); }
});

test('a cut0 that still reads its log as it starts is waited for, and what the page wanted to read with it', { skip, timeout: 200000 }, async () => {
  const f = await film('page-live-starting');
  const chrome = await launchChrome();
  let early;
  try {
    const p = await open(chrome, f.d.bootstrap, { width: 1380, height: 800 });
    await ready(p);
    await pause(800);
    const { port } = f.d;
    await f.stop();
    early = http.createServer(startingAnswer({ at: () => ['check', 412000, 1049432], files: path.join(ROOT, 'src', 'board'), headers: {}, port }));
    await new Promise((resolve) => early.listen(port, '127.0.0.1', resolve));
    await tell(p, STARTING);
    await p.ev(`const { createApi } = await import('/api.js'); window.read = null;
      createApi().read('/api/board/state?project=${PROJECT}').then(() => { window.read = 'came'; }, (e) => { window.read = e.line; }); return true;`);
    await pause(3000);
    assert.equal(await p.ev('return window.read;'), null, 'no "could not be read" stands in a view');
    await tell(p, STARTING);
    await new Promise((resolve) => { early.close(resolve); early.closeAllConnections(); });
    await f.start();
    await p.wait("return window.read === 'came';", 30000);
    await says(p, null);
    clean(p);
    await p.close();
  } finally { early?.close(); await chrome.close(); await f.stop().catch(() => {}); }
});

test('started again with other page files, or not knowing him, the page says how to go on and keeps what he typed', { skip, timeout: 400000 }, async () => {
  const f = await film('page-live-other');
  const chrome = await launchChrome();
  try {
    const p = await open(chrome, f.d.bootstrap, { width: 1380, height: 800 });
    await ready(p);
    const words = 'Cut this before the wave breaks';
    await press(p, 'ArrowRight', 'ArrowRight', 39);
    await typing(p, words);
    // The same files in another folder: the same page, and nothing to say.
    const files = path.join(f.r.dir, 'page');
    fs.cpSync(new URL('../src/board', import.meta.url).pathname, files, { recursive: true });
    await f.stop();
    await tell(p, STOPPED);
    await f.start({ boardDir: files });
    await says(p, null);
    await pause(3000);
    assert.equal(await said(p), null);
    // Other files.
    await f.stop();
    await tell(p, STOPPED);
    fs.appendFileSync(path.join(files, 'app.js'), '\n// Changed.\n');
    await f.start({ boardDir: files });
    await tell(p, OTHER);
    assert.equal((await field(p)).text, words);
    await shot(p, '5-cut0-was-updated');
    const about = () => p.ev("return document.querySelector('.chapter-ask .ask-head')?.textContent;");
    const was = await about();
    // He does as it says.
    await p.tab.navigate(`${f.d.origin}/`);
    await p.wait("return document.querySelector('.chapter-ask-field')?.value;");
    assert.deepEqual(await field(p), { text: words, focused: true }, 'the words are back in the field');
    assert.equal(await about(), was, 'about the same part');
    await pause(2500);
    assert.equal(await said(p), null);
    assert.equal(await p.ev("return sessionStorage.getItem('cut0.typed');"), null, 'kept no longer than needed');

    // Its key folder does not know him any more. The film's pictures are there before it goes.
    const pictures = "return document.querySelectorAll('img.picture').length > 0;";
    await p.wait(pictures);
    await f.stop();
    await tell(p, STOPPED);
    fs.rmSync(path.join(f.keys, 'session'));
    const d = await f.start({ boardDir: files });
    await tell(p, CLOSED);
    assert.equal((await field(p)).text, words, 'the page stays, and the words');
    assert.ok(await p.ev(pictures), 'the film stays');
    await enter(p);
    await pause(700);
    assert.equal((await field(p)).text, words, 'what could not be sent is his again');
    await shot(p, '6-it-does-not-know-him');
    // Opened from a fresh link in another tab: this one goes on by itself.
    const q = await open(chrome, d.bootstrap, { width: 1380, height: 800 });
    await ready(q);
    await says(p, null);
    await escape(p);
    await press(p, 'l', 'KeyL', 76);
    await p.wait("return [...document.querySelectorAll('.lib-img')].some((i) => i.naturalWidth > 0);", 30000);
    await q.close();
    clean(p);
  } finally { await chrome.close(); await f.stop().catch(() => {}); }
});

test('that this Mac is almost full is said before it is, and the press on it opens what takes the room', { skip, timeout: 120000 }, async () => {
  const f = await film('page-live-room');
  const chrome = await launchChrome();
  try {
    const free = { n: 9e9 };
    await f.stop(); await f.start({ room: { at: () => ({ free: free.n, total: 500e9 }), second: async () => false } });
    const p = await open(chrome, f.d.bootstrap, { width: 1380, height: 800 });
    await ready(p);
    await tell(p, FULL);
    await shot(p, '8-almost-full');
    await p.ev("[...document.querySelectorAll('.frame-act')].at(-1).click();");
    const row = await p.wait("const r = document.querySelector('.settings-page .st-row.chosen'); return r?.dataset.row === 'space' && [r.querySelector('.st-value').textContent, document.querySelector('.settings-page .st-detail .st-d-name').textContent];");
    assert.deepEqual(row, ['9.0 GB Free', 'Storage']);
    await shot(p, '8b-storage');
    await escape(p);
    // Once there is room again nothing is said of it any more.
    free.n = 400e9;
    await says(p, null, 40000);
    assert.deepEqual(p.errors, []);
  } finally { await chrome.close(); await f.stop(); }
});

test('a log that does not hold together is said before anything else, until it is whole; nothing typed is lost', { skip, timeout: 200000 }, async () => {
  const f = await film('page-live-log');
  const chrome = await launchChrome();
  try {
    const p = await open(chrome, f.d.bootstrap, { width: 1380, height: 800 });
    await ready(p);
    const words = 'Let the long look breathe';
    await typing(p, words);
    // One more event that this cut0 did not write.
    const db = new DatabaseSync(f.db);
    db.exec('PRAGMA busy_timeout = 5000');
    const cols = db.prepare('PRAGMA table_info(events)').all().map((c) => c.name).filter((c) => !['id', 'prev', 'hash'].includes(c)).join(', ');
    db.exec(`INSERT INTO events (id, prev, hash, ${cols}) SELECT id + 3, '${'b'.repeat(64)}', '${'c'.repeat(64)}', ${cols} FROM events ORDER BY id DESC LIMIT 1`);
    const at = db.prepare('SELECT max(id) AS id FROM events').get().id;
    await enter(p);
    await p.wait("return document.querySelector('.ask-by')?.textContent === 'Not Saved';");
    assert.equal(await p.ev("return document.querySelector('.ask-answer').textContent;"), `The event log does not hold together at event ${at}, so cut0 writes nothing more to it. Stop cut0: cut0 doctor then says how to put it right.`);
    assert.equal((await field(p)).text, words, 'the words are his again');
    await tell(p, SAVES);
    await shot(p, '7-cut0-cannot-save');
    // Why, in Settings: the reason, what puts it right, and last the whole line for Terminal.
    await p.ev("[...document.querySelectorAll('.frame-act')].at(-1).click();");
    const why = await p.wait("const t = (s) => document.querySelector('.settings-page .st-detail ' + s)?.textContent ?? null; return t('.st-d-name') === 'Saving' && [document.querySelector('.settings-page .st-row.chosen .st-value')?.textContent ?? null, [...document.querySelectorAll('.settings-page .st-d-sentence')].map((e) => e.textContent)];");
    assert.equal(why[0], 'cut0 cannot save');
    assert.deepEqual(why[1].slice(0, 2), ['cut0\'s record of your films is damaged, so cut0 writes nothing more to it. What is in it stays as it is.', 'Stop cut0, then run this in Terminal. It says how to put it right.']);
    assert.match(why[1][2], /node \S*bin\/cut0\.mjs doctor --data \S+$/);
    await shot(p, '7b-why');
    await escape(p);
    await p.wait("return !document.querySelector('.settings-page')");
    assert.equal((await field(p)).text, words, 'and the words are still his');
    // He stops it, as it says: starting it again would not help, so that is not what it says.
    await f.stop();
    await pause(4000);
    await tell(p, SAVES);
    // Put right, and started: what keeps events from being taken out is set aside for it.
    const kept = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'events'").all();
    for (const t of kept) db.exec(`DROP TRIGGER "${t.name}"`);
    db.prepare('DELETE FROM events WHERE id = ?').run(at);
    for (const t of kept) db.exec(t.sql);
    db.close();
    await f.start();
    await says(p, null);
    await enter(p);
    await p.wait(`const r = await (await fetch('/api/board/asks?project=${PROJECT}')).json(); return r.asks.filter((a) => a.text === ${JSON.stringify(words)}).length === 1;`);
  } finally { await chrome.close(); await f.stop().catch(() => {}); }
});

test('an act refused for a full disk says why, and what he typed is in its field again', { skip, timeout: 200000 }, async () => {
  const f = await film('page-live-full');
  const chrome = await launchChrome();
  try {
    const p = await open(chrome, f.d.bootstrap, { width: 1380, height: 800 });
    await ready(p);
    // The database may not grow: what the disk answers once it is full.
    const { db } = f.d.store;
    const full = (on) => db.exec(`PRAGMA max_page_count = ${on ? db.prepare('PRAGMA page_count').get().page_count : 1073741823}`);
    const FULL = /he disk cut0 keeps its data on is full\. Make room on it, then send this again\.$/;
    const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (await fn(i)) return; await pause(50); } throw new Error(what); };
    const words = `Keep the walk whole. ${'Word '.repeat(60)}`.trim();
    await typing(p, words);
    full(true);
    // What is written may still find room in pages there are, the less of it the longer: until none of these finds
    // any, a long note, an ask as long as his, and a name as short as the one he gives below.
    const clips = (await boardGet(f.d, `/api/board/media?project=${PROJECT}&limit=50&offset=0`)).json.assets.map((a) => a.id);
    const tries = [['words', { text: 'x '.repeat(400) }], ['ask_agent', { text: words }], ['asset_label', { asset: clips.at(-1), label: 'The walk to the quay' }]];
    const refused = async ([op, what]) => (await ownerPost(f.d, op, { project: PROJECT, ...what })).status === 507;
    await until(async () => { for (const x of tries) if (!await refused(x)) return false; return true; }, 'the disk never filled');
    await enter(p);
    await p.wait(`return document.querySelector('.ask-by')?.textContent === 'Not Saved' && ${FULL}.test(document.querySelector('.ask-answer').textContent);`);
    assert.deepEqual(await field(p), { text: words, focused: true });
    assert.equal(await said(p), null, 'cut0 is there: the top line says nothing');
    await shot(p, '10-the-disk-is-full');
    await escape(p);
    // A clip renamed in the Library.
    await press(p, 'l', 'KeyL', 76);
    await p.wait("return document.querySelectorAll('.lib-img').length > 0;", 30000);
    await press(p, 'ArrowRight', 'ArrowRight', 39);
    await press(p, 'r', 'KeyR', 82);
    await p.wait("return document.activeElement?.classList.contains('lib-rename');");
    await p.ev("document.activeElement.select(); return true;");
    await p.type('The walk to the boat');
    await enter(p);
    await p.wait(`return ${FULL}.test(document.querySelector('.pg-said')?.textContent ?? '');`);
    assert.deepEqual(await p.ev("const e = document.querySelector('.lib-rename'); return e && [e.value, document.activeElement === e];"), ['The walk to the boat', true]);
    await shot(p, '11-the-disk-is-full-in-the-library');
    full(false);
    await enter(p);
    await p.wait("return !document.querySelector('.lib-rename') && document.body.innerText.includes('The walk to the boat');");
    clean(p);
  } finally { await chrome.close(); await f.stop().catch(() => {}); }
});

test('the mark of the page is of what its files hold', () => {
  const dir = tmpDir('mark');
  try {
    fs.mkdirSync(path.join(dir, 'fonts'));
    fs.writeFileSync(path.join(dir, 'a.js'), 'one');
    fs.writeFileSync(path.join(dir, 'fonts', 'b.woff2'), 'two');
    const mark = markOf(dir, { '.js': 1, '.woff2': 1 });
    const first = mark();
    assert.match(first, /^[0-9a-f]{16}$/);
    fs.utimesSync(path.join(dir, 'a.js'), new Date(0), new Date(0));
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a page file');
    fs.writeFileSync(path.join(dir, '.hidden.js'), 'nor this');
    assert.equal(mark(), first, 'a date, and what the page is not made of, change nothing');
    fs.writeFileSync(path.join(dir, 'fonts', 'b.woff2'), 'owt');
    assert.notEqual(mark(), first);
    assert.equal(markOf(path.join(dir, 'gone'), { '.js': 1 })(), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
