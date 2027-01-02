// A clip that a sentence found on Footage shows the frame of the moment it was found at (src/board/library.js,
// found.js), in headless Chrome. On the stand-in daemon (test/library-made.mjs), whose stills can be held, failed or
// missing: the picture asked is at the moment; the clip's poster stands in while it is made, with
// nothing empty in between, and stays when there is no frame; where in its clip the one in hand was
// found, and why; a search typed over and a list scrolled fast ask only for what is left in view. On the
// real daemon, with made-up clips that turn a new shade each second: the small and the large
// picture's own pixels are the moment's, not the poster's, and playing starts there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { launchChrome, CHROME } from './cdp.mjs';
import { startTestDaemon, tmpDir } from './helpers.mjs';
import { madeLibrary, serveLibrary } from './library-made.mjs';
import { inspect, makePoster } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';

const run = promisify(execFile);
const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const KEYS = { l: ['l', 76, 'KeyL'], slash: ['/', 191, 'Slash'], enter: ['Enter', 13], right: ['ArrowRight', 39], space: [' ', 32, 'Space'] };

// The page open on Footage, with what each clip found shows: the pictures in it, bottom first; and what is said of
// the one in hand.
async function library(chrome, url, { width = 1380, height = 800 } = {}) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end;) { const v = await ev(js).catch(() => null); if (v) return v; await pause(50); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const key = async (k, shift = false) => {
    const [kk, vk, code] = KEYS[k];
    const modifiers = shift ? 8 : 0;
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk, modifiers, ...(kk.length === 1 ? { text: kk } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk, modifiers });
  };
  const search = async (q) => { await key('slash'); await tab.send('Input.insertText', { text: q }); await key('enter'); };
  const rows = () => ev(`return [...document.querySelectorAll('.lib-result')].map((e) => ({ clip: e.dataset.clip, pics: [...e.querySelectorAll('.lib-pic img')].map((i) => new URL(i.src).pathname) }));`);
  const inHand = async (id) => {
    await ev(`document.querySelector('.lib-result[data-clip="${id}"]').click();`);
    await wait(`return document.querySelector('.lib-words').dataset.clip === '${id}'`);
    return ev("const t = (s) => document.querySelector(s)?.textContent ?? null; return [t('.lib-clip-sub'), t('.lib-why')];");
  };
  // A film with no parts yet has nothing to wait for, so L is pressed until Footage opens.
  for (let i = 0; i < 5; i++) {
    await pause(800);
    await key('l');
    if (await wait("return !!document.querySelector('.page')", 3000).catch(() => false)) break;
  }
  await wait("return document.querySelectorAll('.lib-cell img').length >= 3");
  return { tab, errors, ev, wait, key, search, rows, inHand, close: () => tab.send('Page.close').catch(() => {}) };
}
const isStill = (p) => p.startsWith('/media/still/');
const isPoster = (p) => p.endsWith('/poster');

test('a result shows the moment found: the poster stands in until it is made and stays when it cannot be', { skip, timeout: 300000 }, async () => {
  const lib = madeLibrary();
  const found = lib.clips.slice(0, 60);
  const dur = (i) => Number(lib.clips[i].duration);
  for (const c of found) c.duration = Math.max(8, Number(c.duration));
  // The stretch each clip is found at. Clip 1's still is held until let go, clip 2's fails, clip 3
  // has none, clip 8's is named but does not load; clip 4 is found from end to end, clips 5 and 6 short of one end. None is at a
  // moment of the clip's own: of the one in hand before the search those pictures are here already, and are not asked for again.
  const at = (i) => (i === 4 ? { in_s: 0.5, out_s: dur(i) } : i === 5 ? { in_s: 0.5, out_s: dur(i) - 1.5 } : i === 6 ? { in_s: 2, out_s: dur(i) } : i === 7 ? null : { in_s: 2.2 + (i % 5), out_s: 7.5 });
  // Its picture is of half a second on, where the frame was looked at that it was found in.
  const seen = (i) => (at(i) ? at(i).in_s + 0.5 : null);
  // One is found by its name, with no time in it.
  lib.found = () => ({ asked: {}, matches: found.flatMap((c, i) => (at(i) ? [{ asset: c.id, from_s: at(i).in_s, to_s: at(i).out_s, why: 'cloudy, quieter than most' }] : [])) });
  lib.search = () => ({ words: ['cloudy'], groups: [{ asset: { id: found[7].id }, moments: [{ kind: 'name', text: 'cloudy', matched: 1, at: null }] }] });
  // As the page has them: the one with that name first.
  const order = [7, 0, 1, 2, 3, 4, 5, 6, 8];
  let held = true;
  const d = await serveLibrary(lib, { say: ({ i, in: t }) => (seen(i) !== t ? null : i === 1 && held ? 'pending' : i === 2 ? 'failed' : i === 3 ? 'none' : i === 8 ? 'lost' : null) });
  const chrome = await launchChrome();
  try {
    const p = await library(chrome, `${d.url}#code=made-up`);
    d.calls.length = 0;
    // Watched at every frame: what clip 1 shows, from the first picture in it.
    await p.ev(`window.seen = []; const look = () => { const e = document.querySelector('.lib-result[data-clip="${found[1].id}"]'); if (e) { const s = [...e.querySelectorAll('.lib-pic img')].map((i) => (i.complete && i.naturalWidth ? new URL(i.src).pathname.split('/').at(-2) === 'still' ? 'still' : 'poster' : 'loading')).join('+') || 'empty'; if (window.seen.at(-1) !== s) window.seen.push(s); } requestAnimationFrame(look); }; look();`);
    await p.search('cloudy');
    await p.wait("return document.querySelectorAll('.lib-result').length >= 8 && [1, 5, 6, 7].every((i) => { const im = document.querySelectorAll('.lib-result')[i].querySelectorAll('.lib-pic img'); return im.length === 1 && im[0].src.includes('/media/still/'); })");
    await pause(600);
    const sorted = async () => { const r = await p.rows(); return found.slice(0, 9).map((c) => r.find((x) => x.clip === c.id)); };
    assert.deepEqual((await p.rows()).slice(0, 9).map((x) => x.clip), order.map((i) => found[i].id), 'in the order they were found, the one of that name first');
    let rows = await sorted();
    const asks = d.calls.flat().filter((x) => !x.face);
    for (const i of [0, 1, 2, 3, 4, 5, 6]) assert.ok(asks.some((x) => x.i === i && x.in === seen(i)), `clip ${i} asked at the moment found, ${seen(i)} s`);
    assert.ok(asks.filter((x) => x.i < 10 && x.i !== 0 && x.i !== 7).every((x) => x.in === seen(x.i)), `no other second asked for a result (${JSON.stringify(asks)})`);
    for (const i of [1, 2, 3, 7, 8]) assert.ok(rows[i].pics.length === 1 && isPoster(rows[i].pics[0]), `clip ${i} shows its poster (${rows[i].pics})`);
    const clock = (t) => { const s = Math.round(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    const long = (i) => clock(dur(i));
    assert.equal(await p.ev("return document.querySelector('.lib-results-head').textContent;"), '60 clips.');
    // Let go: the moment comes over the poster, then alone; the row was never empty once it had one.
    held = false;
    await p.wait("const im = document.querySelectorAll('.lib-result')[2].querySelectorAll('.lib-pic img'); return im.length === 1 && im[0].src.includes('/media/still/')");
    const shown = await p.wait("return window.seen.at(-1) === 'still' && window.seen;");
    const first = shown.indexOf('poster');
    assert.ok(first >= 0 && shown.slice(first).every((s) => s.includes('poster') || s === 'still'), `the poster, then the moment over it, then the moment: ${shown}`);
    assert.ok(shown.includes('poster+still') && shown.at(-1) === 'still', `${shown}`);
    // The one that failed and the one with none keep the poster.
    rows = await sorted();
    for (const i of [2, 3, 8]) assert.ok(rows[i].pics.length === 1 && isPoster(rows[i].pics[0]), `clip ${i} keeps its poster (${JSON.stringify(rows[i])})`);
    assert.equal(d.calls.flat().filter((x) => x.i === 3 && x.in === seen(3)).length, 1, 'one with no frame is asked for once');
    // The one in hand: large at the moment found, and asked for once for the row and the large one.
    assert.deepEqual(await p.inHand(found[0].id), ['0:02 to 0:08', 'Cloudy, quieter than most'], 'where in it, and why, in a line each');
    await p.wait(`const im = document.querySelectorAll('.lib-large img'); return im.length === 1 && im[0].src === document.querySelector('.lib-result[data-clip="${found[0].id}"] .lib-pic img').src`);
    assert.equal(await p.ev("return document.querySelectorAll('.lib-moment.on').length;"), 0, 'none of its own moments is marked as the one in hand');
    assert.equal(d.calls.flat().filter((x) => x.i === 0 && x.in === seen(0)).length, 1, 'asked for once');
    // The seconds it was found at, also where they are the whole of the clip; one found by its name says so.
    assert.deepEqual([(await p.inHand(found[4].id))[0], (await p.inHand(found[5].id))[0], await p.inHand(found[7].id)], [`0:01 to ${clock(dur(4))}`, `0:01 to ${clock(dur(5) - 1.5)}`, [`${long(7)} \u00b7 Moment 1 of ${lib.records.get(found[7].id).obs.filter((o) => o.name === 'segment.moment').length}`, 'Found by its name']]);
    assert.ok(d.calls.every((c) => c.length <= 24), 'at most 24 in a call');
    assert.deepEqual([p.errors, d.refusedStills], [[], []]);
    await p.close();
  } finally { await chrome.close(); await d.close(); }
});

// The page's clock, held by the test: its time, and the timers set from here on, go only when `tick`
// says so, each timer at its own due time. How far apart two letters or two scrolls are for the rest
// timer is then what the test says, however busy the Mac is; frames, fetches and pictures stay real.
// `told`: once no details of clips are on their way, and what came is drawn.
const HELD = `const realClear = clearTimeout; let now = Date.now(); let id = 1e9; const due = new Map();
  Date.now = () => now;
  window.setTimeout = (f, ms = 0, ...a) => { due.set(++id, { at: now + Math.max(0, Number(ms) || 0), f: () => f(...a) }); return id; };
  window.clearTimeout = (k) => { if (!due.delete(k)) realClear(k); };
  window.tick = (ms) => { const end = now + ms; for (;;) { const [k, t] = [...due].filter(([, x]) => x.at <= end).sort((x, y) => x[1].at - y[1].at)[0] ?? []; if (!t) break; due.delete(k); now = Math.max(now, t.at); t.f(); } now = end; };
  const ask = fetch; let out = 0; window.fetch = (...a) => { const r = ask(...a); if (String(a[0]).includes('/api/board/media')) { out++; r.finally(() => out--).catch(() => {}); } return r; };
  window.told = async () => { for (let still = 0; still < 2;) { await new Promise(requestAnimationFrame); still = out ? 0 : still + 1; } };
  window.rowsInView = () => { const b = document.querySelector('.lib-results').getBoundingClientRect(); return [...document.querySelectorAll('.lib-result')].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > b.top && r.top < b.bottom; }); };`;

test('a search typed over and a list scrolled fast ask only for what is left in view', { skip, timeout: 300000 }, async () => {
  const lib = madeLibrary();
  const found = lib.clips.slice(0, 200);
  for (const c of found) c.duration = Math.max(12, Number(c.duration));
  // Each length of search finds every clip at its own second, so an ask says which search it is of.
  lib.found = (q) => ({ asked: {}, matches: found.map((c) => ({ asset: c.id, from_s: q.length + 0.25, to_s: q.length + 2, why: 'cloudy' })) });
  lib.search = () => ({ words: [], groups: [] });
  const d = await serveLibrary(lib);
  const chrome = await launchChrome();
  try {
    const p = await library(chrome, `${d.url}#code=made-up`);
    const index = new Map(found.map((c, i) => [c.id, i]));
    const sorted = (clips) => clips.map((id) => index.get(id)).sort((a, b) => a - b);
    const moments = () => d.calls.flat().filter((x) => !x.face && x.in % 1 === 0.75);
    // Every row in view has its still; a timer already due may go, and no time passes.
    const settled = "window.tick(0); const r = window.rowsInView(); return r.length >= 8 && r.every((e) => e.querySelector('.lib-pic img:last-child')?.src.includes('/media/still/')) && r.map((e) => e.dataset.clip);";
    await p.ev(HELD);
    // A search per letter, 40 ms apart on the held clock, each answered and drawn before the next.
    d.calls.length = 0;
    await p.ev(`const box = document.querySelector('.pg-field');
      for (const q of ['c', 'cl', 'clo', 'clou', 'cloud', 'cloudy']) {
        window.tick(40); box.focus(); box.value = q; box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        while (document.querySelector('.lib-results-head')?.dataset.of !== q || !window.rowsInView().length) await new Promise(requestAnimationFrame);
      }
      window.tick(120);`);
    const view = sorted(await p.wait(settled));
    assert.deepEqual(moments().filter((x) => x.in !== 6.75), [], 'nothing asked for a search already typed over');
    assert.deepEqual(moments().map((x) => x.i).sort((a, b) => a - b), view, 'the last search: the rows in view, each asked for once');
    // Scrolled from the first to the last, a row every 16 ms of the held clock, with one stop a
    // millisecond short of the rest. What the first scroll brings comes after a quiet moment and is
    // asked for at once; of all the rows after it, only those in view once it rests. No time passes while details of
    // clips are on their way: until it has them a row wants no picture, and is not new to the rest timer.
    d.calls.length = 0;
    const first = sorted(await p.ev(`const b = document.querySelector('.lib-results'); const end = b.scrollHeight - b.clientHeight; const tops = [...new Set(window.rowsInView().map((e) => Math.round(e.getBoundingClientRect().top)))]; const row = tops[1] - tops[0];
      const had = new Set(window.rowsInView().map((e) => e.dataset.clip)); let first = null; let step = 0;
      window.tick(400);
      while (b.scrollTop < end - 1) {
        const told = new Promise((r) => b.addEventListener('scroll', r, { once: true }));
        b.scrollTop = Math.min(end, b.scrollTop + row);
        await told;
        await window.told();
        first ??= window.rowsInView().map((e) => e.dataset.clip).filter((c) => !had.has(c));
        window.tick(++step === 20 ? 119 : 16);
      }
      window.tick(120);
      return first;`));
    const last = sorted(await p.wait(settled));
    const asked = moments().map((x) => x.i);
    assert.ok(first.length >= 1 && first.length <= 8, `the first scroll brings a row or two of four (${first})`);
    assert.deepEqual(asked.filter((i) => !last.includes(i) && !first.includes(i)), [], 'no row scrolled past is asked for');
    assert.deepEqual(asked.filter((i) => last.includes(i)).sort((a, b) => a - b), last, 'every row at rest, each asked for once');
    assert.deepEqual([p.errors, d.refusedStills], [[], []]);
    await p.close();
  } finally { await chrome.close(); await d.close(); }
});

// The grey a second of the made-up clips shows: 30 + 24 a second as video level, as a screen's value.
const shade = (s) => Math.round((30 + 24 * Math.floor(s) - 16) * 255 / 219);

test('the moment\'s own pixels, on the real daemon: in the row, large and playing', { skip, timeout: 300000 }, async () => {
  const dir = tmpDir('library-2');
  const media = path.join(dir, 'media');
  fs.mkdirSync(media);
  fs.mkdirSync(path.join(dir, 'claude'));
  // The system gives the daemon a free port as it starts, so no other test can take it first.
  const d = await startTestDaemon('library-2', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'claude'), claudeCode: false, fcpWatch: false, fcpBases: false, workFolders: false, backup: false, pollMs: 600000 });
  const chrome = await launchChrome();
  try {
    d.store.createProject(DAEMON, { id: 'film', title: 'A made-up reel' });
    d.store.addFolder(DAEMON, 'film', { path: media });
    const env = extractorActor('probe', 'ffprobe', 'test');
    const clips = new Map();
    // Eight seconds each, a new shade each second; clouds in the given seconds, sky all through.
    for (const [name, size, from, to] of [['wide', '320x180', 5, 7], ['upright', '180x320', 3, 8], ['whole', '240x180', 0, 8]]) {
      const file = path.join(media, `${name}.mp4`);
      await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${size}:r=25:d=8,geq=lum='30+24*floor(T)':cb=128:cr=128`, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file]);
      const info = await inspect(file);
      d.store.recordAsset(env, 'film', { id: info.hash, path: file, type: info.type, probe: probeOf(info) });
      const poster = await makePoster({ ...info }, file, { posterDir: d.ingest.dirs.posters });
      d.store.assetMedia(env, info.hash, { status: 'ready', serve: file, proxy: false, poster: poster.out, poster_status: 'ready' });
      const frames = Array.from({ length: 8 }, (_, k) => ({ t: k + 0.5, labels: [['sky', 0.9], ...(k >= from && k < to ? [['cloudy', 0.8]] : [])] }));
      d.store.observe(d.store.startRun(extractorActor('vision', 'vision', 'test'), 'film', { asset: info.hash, params: {} }), [{ name: 'vision.frames', value: { frames } }, { name: 'vision.labels', value: { labels: [['sky', 0.9], ['cloudy', 0.5]] } }]);
      // Its own moments, at 0, 3 and 6 s: none of them where the clouds are found.
      d.store.observe(d.store.startRun(extractorActor('segment', 'segment', 'test'), 'film', { asset: info.hash, params: {} }), [0, 3, 6].map((s) => ({ name: 'segment.moment', about: { asset: info.hash, in: String(s), out: String(Math.min(8, s + 3)) }, value: { why: ['motion'] }, text: 'motion' })));
      clips.set(info.hash, { name, from });
    }
    const p = await library(chrome, d.bootstrap);
    const grey = (of) => p.ev(`const im = [...document.querySelectorAll(${JSON.stringify(of)})].at(-1); if (!im) return null; const c = document.createElement('canvas'); c.width = c.height = 4; const x = c.getContext('2d'); x.drawImage(im, (im.naturalWidth || im.videoWidth) / 2 - 2, (im.naturalHeight || im.videoHeight) / 2 - 2, 4, 4, 0, 0, 4, 4); return x.getImageData(1, 1, 1, 1).data[0];`);
    const close = (a, s) => a != null && Math.abs(a - shade(s)) <= 8;
    await p.search('cloudy');
    await p.wait("const r = [...document.querySelectorAll('.lib-result')]; return r.length === 3 && r.every((e) => { const im = e.querySelectorAll('.lib-pic img'); return im.length === 1 && im[0].complete && im[0].src.includes('/media/still/'); })", 60000);
    const rows = await p.rows();
    for (const r of rows) {
      const c = clips.get(r.clip);
      const g = await grey(`.lib-result[data-clip="${r.clip}"] .lib-pic img`);
      assert.ok(isStill(r.pics[0]) && close(g, c.from), `${c.name}: the shade of second ${c.from} (${shade(c.from)}), not the poster's (${shade(1)}): ${g}`);
    }
    // In hand: large at the moment found, though the clip has moments of its own.
    const wide = [...clips].find(([, c]) => c.name === 'wide')[0];
    assert.deepEqual(await p.inHand(wide), ['Clip 1 \u00b7 0:05 to 0:07', 'Cloudy']);
    await p.wait("const im = document.querySelectorAll('.lib-large img'); return document.querySelectorAll('.lib-moment').length === 3 && im.length === 1 && im[0].complete && im[0].src.includes('/media/still/')", 30000);
    const large = await grey('.lib-large img');
    assert.ok(close(large, 5), `large at second 5 (${shade(5)}): ${large}`);
    // Playing starts there.
    await p.key('space');
    await p.wait("const v = document.querySelector('.lib-large video'); if (!v || v.seeking || !v.currentTime) return false; v.pause(); return true;", 30000);
    const from = await p.ev("return document.querySelector('.lib-large video').currentTime;");
    assert.ok(from >= 4.99 && from < 7.5, `plays from where the moment begins, 5 s: ${from}`);
    // Shift and Right from there: the clip's own next moment, at 6 s.
    await p.key('right', true);
    await p.wait("return document.querySelector('.lib-moment.on')?.dataset.moment === '2' && document.querySelector('.lib-large img')?.complete", 30000);
    await p.wait("return /Moment 3 of 3/.test(document.querySelector('.lib-clip-sub').textContent)");
    await pause(500);
    const own = await grey('.lib-large img');
    assert.ok(close(own, 6), `its own next moment, second 6 (${shade(6)}): ${own}`);
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally {
    await chrome.close();
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('what was seen and heard in a clip is said in plain words, each once', { skip, timeout: 300000 }, async () => {
  const lib = madeLibrary();
  for (const { obs } of lib.records.values()) for (const o of obs) {
    if (o.name === 'vision.labels') o.value.labels = [['sunset_sunrise', 0.9], ['cake', 0.8], ['cake_regular', 0.7], ['dirt_road', 0.6]];
    if (o.name === 'sound.labels') o.value.labels = [['crying_sobbing', 0.8], ['dog_bow_wow', 0.6], ['dog_bark', 0.5]];
  }
  const d = await serveLibrary(lib);
  const chrome = await launchChrome();
  try {
    const p = await library(chrome, `${d.url}#code=made-up`);
    await p.wait("return document.querySelector('.lib-facts [data-row=sound]')"); await p.ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true, cancelable: true }))");
    const said = await p.wait("const of = (r) => document.querySelector(`.lib-facts [data-row=${r}]`)?.textContent; return of('seen') && of('sound') ? [of('seen'), of('sound')] : null;");
    assert.equal(said[0], 'Sunset or sunrise, cake, dirt road');
    assert.match(said[1], /^Crying, dog bark(, (quiet|loud))?$/);
    assert.deepEqual(p.errors, []);
  } finally { await chrome.close(); await d.close(); }
});
