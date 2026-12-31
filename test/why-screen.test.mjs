// The way in, and what fails on it, on the screen of a real daemon with made-up data: a film with
// nothing in it has the same top line as every view (its name and the row of views), so a person
// with no footage yet reaches Settings by the keys, adds a folder, reads there that a tool is missing
// and what installs it, and tries again with Return once it is there. The page without a session and
// a cut0 with no film at all have no views to go to, and show none. In headless Chrome at 1380 by 800
// and 1180 by 700. The tools are taken from a PATH made here (made-tools.mjs); nothing is installed,
// nothing leaves this Mac. Set CUT0_WHY_SHOTS to a folder for pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { tmpDir, makeMedia, startTestDaemon } from './helpers.mjs';
import { madeTools } from './made-tools.mjs';
import { DAEMON } from '../src/store.mjs';
import { frameOf } from '../src/board/frame.js';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_WHY_SHOTS ?? null;
const SIZES = [[1380, 800], [1180, 700]];
const VIEWS = ['story', 'film', 'footage', 'settings'];
const KEYS = { e: ['e', 69, 'KeyE'], q: ['q', 81, 'KeyQ'], down: ['ArrowDown', 40], right: ['ArrowRight', 39], enter: ['Enter', 13], esc: ['Escape', 27] };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  for (let port = 4930; port < 4960; port++) {
    const free = await new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true))).listen(port, '127.0.0.1'); });
    if (free) return port;
  }
  throw new Error('no free port from 4930 up');
}

async function open(chrome, url, [width, height]) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Runtime.enable').catch(() => {});
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 20000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${await ev('return document.body.innerText;').catch(() => '')} ${errors.join(' | ')}`);
  };
  const key = async (k, settle = 120) => {
    const [kk, vk, code] = KEYS[k];
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk, ...(kk.length === 1 ? { text: kk } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await pause(400);
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${width}x${height}-${name}.png`), Buffer.from(data, 'base64'));
  };
  return { ev, wait, key, shot, errors, type: (text) => tab.send('Input.insertText', { text }), close: () => tab.send('Page.close').catch(() => {}) };
}

// The top line and the words of the view in front: the last top line in the page.
const FRAME = `const line = [...document.querySelectorAll('.frame-line')].at(-1);
  const at = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((x) => Math.round(x)); };
  const title = line.querySelector('.frame-title');
  const cs = title && getComputedStyle(title);
  return { title: title?.textContent ?? null, titleAt: at(title), titleLook: cs && [cs.fontSize, cs.fontWeight, cs.color, cs.letterSpacing].join(' '), views: [...line.querySelectorAll('.frame-view')].map((e) => e.dataset.view), viewsAt: [...line.querySelectorAll('.frame-view')].map(at),
    here: line.querySelector('.frame-view.here')?.dataset.view ?? null, line: at(line) };`;
const ONLY = `const e = document.querySelector('#board > .only'); if (!e || e.hasAttribute('data-opening') || !e.querySelector('.only-name')?.complete) return null; const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
  return { text: e.textContent, at: [r.left, r.top].map(Math.round), name: !!e.querySelector('.only-name').naturalWidth, look: getComputedStyle(e.querySelector('.only-title')).font.split(' Inter')[0] };`;
// The film with nothing in it: its one place, the name under it and the one command.
const EMPTY = `const e = document.querySelector('#board[data-first="nothing"] .plane.first .item.empty'); if (!e) return null; const r = e.getBoundingClientRect();
  return { at: [r.left, r.top, r.width, r.height].map(Math.round), name: document.querySelector('.plane.first .chapter-name')?.textContent ?? null, words: document.querySelector('.plane.first .chapter-chosen')?.textContent ?? '',
    commands: [...document.querySelectorAll('.plane.first .frame-command .frame-label')].map((x) => x.textContent) };`;
const DETAIL = `const d = document.querySelector('.st-detail'); const on = document.querySelector('.st-row.chosen'); const t = (s) => d.querySelector(s)?.textContent ?? null; const v = d.querySelector('.st-d-value') ?? on?.querySelector('.st-value');
  return { name: t('.st-d-name') ?? on?.querySelector('.st-name').textContent ?? null, value: v?.textContent || null, fault: !!v?.matches('.fault'), said: t('.st-d-said'), facts: [...d.querySelectorAll('.st-facts dt')].map((e) => [e.textContent, e.nextElementSibling.textContent]),
    commands: [...document.querySelectorAll('.page .frame-command .frame-label')].map((e) => e.textContent) };`;

test('a person with no footage reaches Settings, adds a folder, reads what is missing, and tries again once it is there', { skip, timeout: 600000 }, async () => {
  const t = await madeTools('why-screen');
  const dir = tmpDir('why-screen-media');
  const clips = await makeMedia(path.join(dir, 'made'), ['clip30.mp4', 'tone.wav', 'still.jpg']);
  const chrome = await launchChrome();
  try {
    for (const size of SIZES) {
      const data = tmpDir('why-screen');
      const folder = path.join(dir, `Second day ${size[0]}`);
      fs.mkdirSync(folder);
      for (const x of Object.keys(clips)) fs.copyFileSync(clips[x], path.join(folder, x));
      t.take('ffmpeg');
      const d = await startTestDaemon('why-screen', { dataDir: data, binDir: path.join(data, 'bin'), port: await freePort(), doctor: t.doctor, claudeProjects: path.join(dir, 'no-chats'), pressure: async () => 1 });
      try {
        // ---- No session, and then no film at all: nowhere to go, so no row of views ----
        const out = await open(chrome, `${d.origin}/`, size);
        const only = await out.wait(ONLY);
        assert.match(only.text, /^Sign in with a link/);
        assert.deepEqual([only.at, only.name, only.look], [[frameOf(size[0], 800).left, Math.round(0.225 * size[1])], true, '36px / 44px'], `${size}: at its place, with cut0's name`);
        assert.deepEqual(await out.ev("return [document.querySelectorAll('.frame-line').length, document.querySelectorAll('.plane').length]"), [0, 0], 'no session: nothing of a film');
        await out.close();
        const p = await open(chrome, d.bootstrap, size);
        const before = await p.wait(EMPTY);
        assert.deepEqual([before.name, before.words, before.commands], ['Your footage', '', ['Add footage']]);
        assert.deepEqual([(await p.ev(FRAME)).title, (await p.ev(FRAME)).views], ['cut0', []], 'no film at all: the top line says cut0, and there is nowhere to go');

        // ---- A film with nothing in it: its name and the row of views, the empty place where it was ----
        d.store.createProject(DAEMON, { id: 'made-film', title: 'A made-up film' });
        await p.ev('location.reload();');
        await pause(300);
        await p.wait("return document.querySelector('#board .frame-title')?.textContent === 'A made-up film'");
        assert.deepEqual(await p.wait(EMPTY), before, `${size}: the place is as it was, where it was, with its one command`);
        const film = await p.ev(FRAME);
        assert.deepEqual([film.title, film.views, film.here], ['A made-up film', VIEWS, 'film']);
        await p.shot('empty-film');

        // ---- E goes along the row, the top line staying where it is, to Settings and back ----
        for (const v of VIEWS.slice(VIEWS.indexOf('film') + 1)) {
          await p.key('e', 300);
          await p.wait(`return [...document.querySelectorAll('.frame-line')].at(-1)?.querySelector('.frame-view.here')?.dataset.view === '${v}'`);
          const f = await p.ev(FRAME);
          assert.deepEqual([f.title, f.titleAt.slice(0, 2), f.titleLook, f.views, f.viewsAt, f.line], [film.title, film.titleAt.slice(0, 2), film.titleLook, film.views, film.viewsAt, film.line], `${size}, ${v}: the same top line`);
        }

        // ---- Settings, Folders: a folder added by its path ----
        for (let i = 0; i < 3; i++) await p.key('down');
        for (let i = 0; i < 6 && (await p.ev(DETAIL)).name !== 'Add footage'; i++) await p.key('right');
        assert.equal((await p.ev(DETAIL)).name, 'Add footage');
        await p.shot('empty-film-add-footage');
        await p.key('enter');
        await p.type(folder);
        await p.key('enter');
        const row = (v) => p.wait(`return [...document.querySelectorAll('.st-row[data-row^="folder:"] .st-value')].some((e) => e.textContent === ${JSON.stringify(v)})`, 60000);
        await row('ffmpeg is missing');
        for (let i = 0; i < 6 && (await p.ev(DETAIL)).name !== path.basename(folder); i++) await p.key('right');
        for (let i = 0; i < 6 && (await p.ev(DETAIL)).name !== path.basename(folder); i++) { await p.ev("document.querySelector('.st-row[data-row^=\"folder:\"]').click();"); await pause(100); }
        let r = await p.ev(DETAIL);
        assert.deepEqual([r.value, r.fault, r.facts.at(-2), r.facts.at(-1), r.commands], ['ffmpeg is missing', true, ['Fix', 'brew install ffmpeg'], ['Path', folder], ['Groups', 'Settings', 'Try again', 'Take out']]);
        const [, failed, total] = /^(\d+) of (\d+) tasks$/.exec(r.facts[0][1]);
        assert.ok(r.facts[0][0] === 'Failed' && Number(failed) > 0 && Number(failed) < Number(total), r.facts[0][1]);
        await p.shot('ffmpeg-is-missing');

        // ---- Return while it is missing starts nothing; once it is there the same key reads the rest in ----
        const jobs = () => d.store.listJobs({ project: 'made-film', limit: 1000 });
        const count = jobs().length;
        await p.key('enter');
        await p.wait("return document.querySelector('.st-d-said.refused')?.textContent === 'Not tried.'");
        assert.equal(jobs().length, count, 'nothing was queued');
        await p.shot('not-tried');
        const finished = jobs().filter((j) => j.status === 'done' && !['scan', 'segment'].includes(j.kind)).map((j) => `${j.id} ${j.ended}`);
        t.put('ffmpeg');
        await p.key('enter');
        await row('1 clip, 1 still, 1 sound');
        r = await p.ev(DETAIL);
        assert.deepEqual([r.value, r.fault, r.said, r.facts, r.commands], ['1 clip, 1 still, 1 sound', false, null, [['Path', folder]], ['Groups', 'Settings', 'Take out', 'Add footage']]);
        await p.shot('read-in');
        const now = jobs();
        assert.deepEqual(finished.filter((x) => !now.some((j) => `${j.id} ${j.ended}` === x)), [], 'no finished step ran twice');
        assert.ok(!d.store.listJobs({ project: 'made-film', status: 'failed', limit: 1000 }).some((j) => d.store.jobFor(j.kind, j.ref, 'made-film').id === j.id), 'nothing is left failed');
        assert.deepEqual(p.errors, [], `${size}: no page error`);
        await p.close();
      } finally {
        await d.stop();
        for (const x of [data, `${data}-keys`]) fs.rmSync(x, { recursive: true, force: true });
      }
    }
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
    t.end();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
