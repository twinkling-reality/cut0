// The Film screen's versions told apart in one look, in headless Chrome on a stand-in daemon with a
// made-up film. Under each version its own name, and what it does differently: the words
// of its maker, or what cut0 measures against the version in the film, never both and never "Not in the
// film". Its picture: the shot the read says differs (/api/board/shots/against); a version that comes with
// its own finished movie has a picture as every other, on the line of parts too. Facts without a value
// are left out. A part with nothing chosen stands as its newest version, pale. The pictures of versions as high at 1100 as at 1380. While a version plays its question,
// or its why, stays beside the movie. Set CUT0_CLEAN_SHOTS to a folder for the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { realFilm, PICS } from './canvas-clean-real.mjs';
import { serveReal, stillsFrom } from './canvas-clean-made.mjs';
import { shotsRead } from './shots-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_CLEAN_SHOTS ?? null;
const KEYS = { L: ['ArrowLeft', 'ArrowLeft', 37], R: ['ArrowRight', 'ArrowRight', 39], U: ['ArrowUp', 'ArrowUp', 38], D: ['ArrowDown', 'ArrowDown', 40], S: [' ', 'Space', 32], X: ['Escape', 'Escape', 27] };

// The clips the read names, and the made-up picture each has (canvas-clean-made.mjs).
const [FIRST, OTHER, LATER, MOVIE, LINE] = ['b1', 'b2', 'b3', 'b4', 'b5'].map((x) => `a${x.padStart(16, '0')}`);
Object.assign(PICS, { [FIRST]: 0, [OTHER]: 2, [LATER]: 1, [MOVIE]: 6, [LINE]: 6 });
const still = (asset) => ({ project: 'film', recipe: 'range', of: { asset, in: 3, out: 3.5 } });
const movie = (id, asset) => ({ request: null, id, status: 'ready', url: '/media/fixture/clip.mp4', still: still(asset) });
const WORDS = 'Holds the empty water until the first engine is heard';

// Harbour (p5): the one in the film, one with its maker's words, one with none and no reason, and one with
// its own finished movie whose first shot alone is known.
function madeStory() {
  const story = realFilm();
  const p5 = story.film.children.find((c) => c.id === 'p5');
  const [inFilm, slower, plain] = p5.choices[0].options;
  Object.assign(inFilm, { label: 'Harbour v1', direction: null, reasons: {}, state: 'done' });
  Object.assign(slower, { label: 'Harbour v2', direction: null, state: 'done', reasons: { why: 'The crossing needs its weight before anybody speaks.' }, followed: { id: 'f2', version: 'v2 slower', line: WORDS, changed: '2026-12-16T09:00:00Z' } });
  Object.assign(plain, { label: 'Harbour v3', direction: null, state: 'done', reasons: {} });
  p5.choices[0].options.push({ ...plain, id: 'v5-4', branch: 'v5-4', label: 'Harbour v4', side: { branch: 'v5-4' }, preview: movie('mv-4', MOVIE), followed: { id: 'f4', version: 'v4', line: 'hidden until you pick' } });
  const drive = story.film.children.find((c) => c.id === 'p4');
  drive.preview = movie('mv-drive', LINE);
  return story;
}
const row = (version, shots, duration_s, clip, against) => ({ version, label: version, shots, duration_s, picture: clip ? { shot: 3, clip, at_s: 3, out_s: 9 } : null, against });
const same = { new: 0, gone: 0, moved: 0, trimmed: 0, same_pictures: false, sound: null, music: null };
const AGAINST = { p5: { project: 'film', part: 'p5', in_film: 'v5-1', film: { shots: 12, duration_s: 46 }, versions: [
  row('v5-1', 12, 46, FIRST, null), row('v5-2', 11, 52, OTHER, { ...same, shots: -1, duration_s: 6, gone: 1 }),
  row('v5-3', 8, 34, LATER, { ...same, shots: -4, duration_s: -12, gone: 4, music: { at_s: 0 } }), row('v5-4', 12, 46, null, { ...same, shots: 0, duration_s: 0, same_pictures: true, sound: true })] } };
const EXPLAIN = { project: { id: 'film' }, film: { premise: null, arc: [{ id: 'p5', methods: [], open_notes: [] }] } };
const SAID = { project: 'film', said: [{ id: 't2', how: 'note', text: 'Less of the gulls.', time: '2026-12-16T08:00:00Z', part: 'p5' }, { id: 't1', how: 'note', text: 'The rope is in two shots.', time: '2026-12-15T08:00:00Z', part: 'p5' }] };

async function open(chrome, url, { width, height }) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: stillsFrom(PICS) });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 30000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const key = async (k, settle = 200) => {
    const [kk, code, vk] = KEYS[k];
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code, windowsVirtualKeyCode: vk, ...(kk === ' ' ? { text: ' ' } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${width}x${height}-${name}.png`), Buffer.from(data, 'base64'));
  };
  const toPart = async (id) => {
    const i = (await ev("return document.querySelector('main').dataset.parts;")).split(' ').indexOf(id);
    const now = Number(await ev("return document.querySelector('main').dataset.chosen ?? 0;"));
    for (let k = 0; k < Math.abs(i - now); k++) await key(i > now ? 'R' : 'L', 120);
    await wait(`return document.querySelector('main').dataset.chosen === '${i}' && document.querySelector('main').dataset.focus === 'rest'`);
    await pause(300);
  };
  return { errors, ev, wait, key, shot, toPart, close: () => tab.send('Page.close').catch(() => {}) };
}

// Each version under its part: its short name, its words with their lines, its picture's file and its box.
const ROW = `return [...document.querySelectorAll('.card.version')].map((e) => {
  const r = e.getBoundingClientRect(); const does = e.querySelector('.card-does'); const img = [...e.querySelectorAll('img')].find((x) => x.naturalWidth > 0);
  return { name: [...e.querySelectorAll('.card-end:not(.waits)')].at(-1)?.textContent ?? null, does: does.textContent, lines: Math.round(does.getBoundingClientRect().height / parseFloat(getComputedStyle(does).lineHeight)), cut: does.scrollHeight > does.clientHeight + 1, pic: img?.src.split('/').pop() ?? null, x: r.left, r: r.right, b: r.bottom }; });`;
const KNOWN = `const k = document.querySelector('.film-known'); const r = k.getBoundingClientRect(); return { name: k.querySelector('.facts-name').textContent, small: k.querySelector('.facts-small').textContent, text: k.innerText, x: r.left, r: r.right, b: r.bottom, cmd: document.querySelector('.chapter-fixed .frame-commands').getBoundingClientRect().top,
  rows: Object.fromEntries([...k.querySelectorAll('.facts-rows > div')].map((e) => [e.dataset.row, e.querySelector('dd').textContent])) };`;
const PICTURED = (n) => `return [...document.querySelectorAll('.card.version img')].filter((x) => x.naturalWidth > 0).length >= ${n} && document.querySelector('.film-known .facts-name')`;

test('versions told apart: each its own name, its words, its picture, and the room they need', { skip, timeout: 600000 }, async () => {
  const media = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-apart-clip-')));
  const d = await serveReal(madeStory(), { clip: path.join(media, 'c1.mp4'), answers: { '/api/board/shots/against': (q) => AGAINST[q.get('part')] ?? { versions: [] }, '/api/board/explain': EXPLAIN, '/api/board/said': SAID } });
  const chrome = await launchChrome();
  try {
    for (const [w, h] of [[1380, 800], [1180, 700], [1728, 1000]]) {
      const size = `${w} by ${h}`;
      const p = await open(chrome, `${d.url}#code=made-up`, { width: w, height: h });
      await p.wait("return document.querySelectorAll('.card .item img').length >= 3");
      // A finished movie among the parts has a picture (the drive's has no request, only its still).
      await p.wait("return [...document.querySelectorAll('.card[data-key=\"part:p4\"] img')].some((x) => /clean-6/.test(x.src) && x.naturalWidth > 0)");
      // A part in which nothing is chosen stands as its newest version; one with nothing made yet stays empty.
      await p.wait("return document.querySelector('.card[data-key=\"part:p1\"] img')?.naturalWidth > 0", 8000);
      assert.equal(await p.ev("return !!document.querySelector('.card[data-key=\"part:p6\"] img');"), false, size);
      await p.toPart('p5');
      await p.key('D', 700);
      await p.key('U', 400);
      await p.wait(PICTURED(3));
      const row = await p.ev(ROW);
      await p.shot('1-versions');
      const film = await p.ev(KNOWN);
      // 1. The one in the film on the card, each other by its maker's words, or by what is measured.
      assert.deepEqual([film.name, film.small], ['v1', 'In the film now'], `${size}: ${film.small}`);
      assert.deepEqual(row.map((r) => r.name).sort(), ['v2', 'v3', 'v4'], `${size}: each version's own number`);
      const does = Object.fromEntries(row.map((r) => [r.name, r.does]));
      assert.deepEqual(does, { v2: WORDS, v3: '4 shots fewer, 12 s shorter, music from the start', v4: 'Same shots, other sound' }, `${size}: its maker's words, or what is measured`);
      assert.ok(row.every((r) => r.lines <= 2), `${size}: two lines at most (${row.map((r) => r.lines)})`);
      assert.equal(await p.ev("return /Not in the film|Not given|None yet|No reason given/.test([...document.querySelectorAll('.card.version, .film-known')].map((e) => e.innerText).join(' '));"), false, `${size}: nothing is said to be missing`);
      // 2. The first shot where each differs.
      assert.deepEqual(Object.fromEntries(row.map((r) => [r.name, r.pic])), { v2: 'clean-2.png', v3: 'clean-1.png', v4: 'clean-6.png' }, `${size}: each its own shot, the finished movie its first`);
      const across = [...row].sort((a, b) => a.x - b.x);
      assert.ok(across.every((r, i) => r.r <= (across[i + 1]?.x ?? w) && r.b <= film.cmd), `${size}: none runs into the next or out of the window`);
      // 3. What he said of the part, at the one in the film; at another version only what is that one's.
      assert.match(film.rows['You said'], /^Less of the gulls\./, size);
      await p.ev("[...document.querySelectorAll('.card.version')].find((e) => /v2/.test(e.textContent)).click();");
      await pause(400);
      const slower = await p.ev(KNOWN);
      assert.deepEqual([slower.name, slower.rows.Why, slower.rows['You said']], [WORDS, 'The crossing needs its weight before anybody speaks.', undefined], size);
      assert.ok(slower.b <= slower.cmd - 8, `${size}: over the commands`);
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();
    }
  } finally {
    await chrome.close();
    await d.close();
  }
});

test('a question stays with its answers while a version plays', { skip, timeout: 300000 }, async () => {
  const media = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-apart-clip-')));
  const story = madeStory();
  const p5 = story.film.children.find((c) => c.id === 'p5');
  const asked = { id: 'q5', kind: 'decision', choice: 'q5', question: 'Does the harbour open on the rope or on the empty water?', context: 'Both are cut.', by: { lane: 'lane-story', role: 'story', name: 'Story', mark: null }, time: new Date(Date.now() - 3600e3).toISOString(), status: 'open', ruling: null,
    options: [{ id: 'q5-a', label: 'On the rope', status: 'open' }, { id: 'q5-b', label: 'On the empty water', status: 'open' }] };
  p5.choices.push(asked);
  const d = await serveReal(story, { clip: path.join(media, 'c1.mp4'), answers: { '/api/board/shots/against': (q) => AGAINST[q.get('part')] ?? { versions: [] } } });
  const chrome = await launchChrome();
  try {
    for (const [w, h] of [[1380, 800], [1180, 700]]) {
      const size = `${w} by ${h}`;
      const p = await open(chrome, `${d.url}#code=made-up`, { width: w, height: h });
      await p.wait("return document.querySelectorAll('.chapters .item img').length >= 3");
      await p.toPart('p5');
      await p.key('D', 700);
      await p.wait("return /Does the harbour open/.test(document.querySelector('.film-known')?.innerText ?? '')");
      assert.ok(await p.ev("return !!document.querySelector('.film-known [data-command=\"play\"]');"), `${size}: Play stands under the question`);
      await p.shot('3-question');
      await p.key('S', 300);
      await p.wait("return document.querySelector('.film-player video')?.currentTime > 0");
      await pause(300);
      await p.shot('4-question-plays');
      const on = await p.ev("const v = document.querySelector('.film-player').getBoundingClientRect(); return { t: document.querySelector('.chapters').innerText, v: v.right, els: [...document.querySelectorAll('.film-known')].filter((e) => e.innerText.trim() && getComputedStyle(e).visibility === 'visible').map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right]) };");
      for (const t of ['Does the harbour open on the rope or on the empty water?', 'On the rope', 'On the empty water']) assert.ok(on.t.includes(t), `${size}: "${t}" stays while it plays`);
      assert.ok(on.els.length && on.els.every(([a, b]) => a >= on.v + 16 && b <= w), `${size}: beside the movie (${JSON.stringify(on.els)}, ${on.v})`);
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();
    }
  } finally {
    await chrome.close();
    await d.close();
  }
});

test('in Shots Space plays a version with no movie yet: Being made, then the movie', { skip, timeout: 300000 }, async () => {
  const media = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-apart-clip-')));
  // Two shots of a version from a folder; its file places them 5 s into a movie saved beside it, which is
  // not there, so cut0 makes one of its shots end to end.
  const shot = (i) => ({ position: i + 1, clip: OTHER, in_s: i, out_s: i + 1, duration_s: 1, film_in_s: i, film_out_s: i + 1, movie_in_s: 5 + i, movie_out_s: 6 + i, what: `Shot ${i + 1}`, why: 'Made up' });
  const d = await serveReal(madeStory(), { clip: path.join(media, 'c1.mp4'), answers: { '/api/board/shots': (q) => shotsRead(q.get('version') ?? 'part', [shot(0), shot(1)]), '/api/board/media': { total: 0, matching: 0, assets: [] } } });
  const chrome = await launchChrome();
  try {
    const p = await open(chrome, `${d.url}?view=shots&version=v5-3#code=made-up`, { width: 1380, height: 800 });
    await p.wait("return document.querySelectorAll('.shots-view .sv-tile').length >= 2");
    assert.ok((await p.ev("return [...document.querySelectorAll('.shots-view .frame-command')].map((e) => e.dataset.command);")).includes('play'), 'Play is offered though nothing is made');
    assert.equal(await p.ev("return (window.__previewAsks ?? []).length;"), 0, 'and nothing is asked for until he presses it');
    await p.key('R', 100);
    await p.key('R', 100);
    await p.key('S', 100);
    await p.wait("return document.querySelector('.shots-view [data-said=movie]')?.textContent === 'Being made'");
    await p.shot('5-shots-being-made');
    await p.wait("const v = document.querySelector('.sv-large video'); return v && !v.paused && v.currentTime > 0");
    assert.equal(await p.ev("return document.querySelector('.shots-view [data-said=movie]');"), null, 'the words go once it plays');
    assert.ok(await p.ev("return document.querySelector('.sv-large video').currentTime < 3;"), 'from the second shot of the movie cut0 made, not the place in the one beside the file');
    const asks = await p.ev('return window.__previewAsks;');
    assert.ok(asks.length >= 2 && asks.every(([m, , b]) => m === 'POST' && JSON.parse(b).of.branch === 'v5-3'), `asked by the version's own request (${JSON.stringify(asks)})`);
    assert.deepEqual(p.errors, [], 'no page errors');
    await p.close();
  } finally {
    await chrome.close();
    await d.close();
  }
});
