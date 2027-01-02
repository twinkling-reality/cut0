// One frame for every view (src/board/frame.js) in headless Chrome on stand-in daemons with made-up
// films and a made-up library (test/canvas-clean-made.mjs, test/library-made.mjs). In every view and
// state (the film at rest, its versions, the ask, playing, the agents open, Footage at rest, its
// search, its results, a clip playing in it, and the page without a session) the top line and the
// command row have the same box: the same left margin, y, height and right edge, at 1380 by 800 and
// 1100 by 700. The way out (Esc) is the last command wherever there is one, and Footage shows it
// once. The row of views (Q FILM LIBRARY BREAKDOWN REVIEW TECHNIQUES AGENTS SETTINGS E) sits at the top line's right end, at the same box in every view; L does nothing while the ask line has the keys;
// "/" on the main screen reaches the ask line and "/" on Footage its search. No answer of 400 or
// more. Set CUT0_CLEAN_SHOTS to a folder for one shot of each view at 1380 by 800.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { realFilm, PICS } from './canvas-clean-real.mjs';
import { serveReal, stillsFrom } from './canvas-clean-made.mjs';
import { madeLibrary, serveLibrary } from './library-made.mjs';
import { tmpDir } from './helpers.mjs';
import { frameOf } from '../src/board/frame.js';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, d = 1) => Math.abs(a - b) <= d;
const SHOTS = process.env.CUT0_CLEAN_SHOTS ?? null;
const KEYS = { q: ['q', 81, 'KeyQ'], e: ['e', 69, 'KeyE'], l: ['l', 76, 'KeyL'], '/': ['/', 191, 'Slash'], Escape: ['Escape', 27, 'Escape'], Enter: ['Enter', 13, 'Enter'], ' ': [' ', 32, 'Space'], a: ['a', 65, 'KeyA'], ArrowDown: ['ArrowDown', 40, 'ArrowDown'], ArrowUp: ['ArrowUp', 38, 'ArrowUp'], ArrowRight: ['ArrowRight', 39, 'ArrowRight'] };

// One made-up agent working on the film, as the daemon answers its reads.
function oneAgent() {
  const time = new Date().toISOString();
  const lane = 'claude-code:00000001.00000002';
  return {
    '/api/board/agents': { time, agents: [{ role: 'film', name: 'Film', state: 'running', doing: 'Placed 4 shots in the harbour', title: 'Pacing pass on the harbour', lane, works: 1, last_seen: time, recent: [] }] },
    '/api/board/agents/film': { role: 'film', name: 'Film', works: [{ event: 1, time, role: 'film', name: 'Film', lane, title: 'Pacing pass on the harbour', project: 'film', class: 'D' }] },
    '/api/board/lanes': { lanes: [{ lane, calls: 4, last_call: time, first_call: time }] },
    '/api/board/asks': { project: 'film', asks: [] },
    '/api/board/explain': { project: 'film', film: { arc: [] } },
    '/api/board/activity': () => ({ items: [{ id: 1, time, lane, tool: 'story_propose', line: 'Placed 4 shots in the harbour', result: { line: 'Placed 4 shots (cut0://scene/sc12).' } }], more: false, before: null }),
  };
}

async function open(chrome, url, { width, height, pics = true }) {
  const tab = await chrome.tab();
  const errors = [];
  const refused = [];
  await tab.send('Network.enable').catch(() => {});
  tab.on('Network.responseReceived', (p) => { if (p.response.status >= 400 && !/\/favicon\.ico$/.test(p.response.url)) refused.push(`${p.response.status} ${new URL(p.response.url).pathname}`); });
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  // The film's made-up pictures; that of Footage makes its own, so they are left to it.
  if (pics) await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: stillsFrom(PICS) });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 15000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const key = async (k, settle = 250) => {
    const [kk, vk, code] = KEYS[k];
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code, windowsVirtualKeyCode: vk, ...(kk.length === 1 ? { text: kk } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  const type = async (text) => { await tab.send('Input.insertText', { text }); await pause(100); };
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await pause(400);
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  // The frame in sight: the page's when one is open, else the board's.
  const frame = () => ev(`
    const rect = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), h: Math.round(r.height), r: Math.round(r.right) }; };
    const scope = document.querySelector('body > .page:not(.leaving)') ?? document.getElementById('board');
    const cmds = [...scope.querySelectorAll('.frame-commands .frame-command')].map((b) => b.textContent);
    const line = scope.querySelector('.frame-line');
    const row = scope.querySelector('.frame-views');
    return { line: rect(line), bar: rect(scope.querySelector('.frame-commands')), row: rect(row), views: row ? [...row.querySelectorAll('.frame-view')].map((v) => v.textContent) : [], here: row?.dataset.here ?? null, cmds, escs: [...scope.querySelectorAll('.frame-key')].filter((k) => k.textContent === 'Esc').length, lineKeys: line ? [...line.querySelectorAll('.frame-key')].map((k) => k.textContent) : [] };`);
  return { tab, errors, refused, ev, wait, key, type, shot, frame, close: () => tab.send('Page.close').catch(() => {}) };
}

// The side margin at a window w wide (frame.js FRAME).
const sideAt = (w) => frameOf(w, 800).left;
test('one frame for every view: the top line and the command row never move', { skip, timeout: 900000 }, async () => {
  const clipDir = await makeCanvasMedia(tmpDir('frame-clip'));
  const lib = madeLibrary();
  const film = await serveReal(realFilm({ six: true }), { clip: path.join(clipDir, 'c1.mp4'), answers: oneAgent() });
  const library = await serveLibrary(lib, { clipDir });
  const signedOut = await serveReal(realFilm({ agent: false }), { answers: { '/api/session/status': { signed_in: false, can_passkey_signin: true } } });
  const chrome = await launchChrome();
  try {
    for (const [w, h] of [[1380, 800], [1100, 700]]) {
      const size = `${w} by ${h}`;
      const big = w === 1380;
      const seen = [];
      const look = async (p, name) => {
        const f = await p.frame();
        assert.ok(f.line && f.bar, `${size}, ${name}: a top line and a command row (${JSON.stringify(f)})`);
        // The way out, when there is one, is the last command, and shown once.
        const esc = f.cmds.findIndex((c) => c.startsWith('Esc'));
        if (esc >= 0) assert.equal(esc, f.cmds.length - 1, `${size}, ${name}: Esc is the last command (${f.cmds})`);
        assert.ok(f.escs <= 1, `${size}, ${name}: Esc shown once`);
        seen.push({ name, ...f });
        if (big) await p.shot(name);
        return f;
      };

      // The film: at rest, the versions, the ask, playing, the agents open.
      const p = await open(chrome, `${film.url}#code=made-up`, { width: w, height: h });
      await p.wait("return document.querySelectorAll('.chapters .item img').length >= 4 && Number(document.querySelector('main').dataset.agents) > 0");
      await pause(600);
      const rest = await look(p, 'film-rest');
      assert.deepEqual(rest.lineKeys, ['Q', 'E'], `${size}: Q and E at the ends of the row of views`);
      assert.deepEqual(rest.views, ['Story', 'Film', 'Footage', 'Settings'], `${size}: the views' names in the row`);
      assert.equal(rest.here, 'film', `${size}: FILM is where he is`);
      assert.ok(await p.ev("const l = document.querySelector('.frame-line').getBoundingClientRect(); const b = document.querySelector('.frame-line .place-button').getBoundingClientRect(); const d = document.querySelector('.frame-line .frame-views').getBoundingClientRect(); return Math.abs(l.right - b.right) < 1 && d.right < b.left;"), `${size}: the one button at the right end, the row before it`);
      await p.key('ArrowDown');
      await look(p, 'film-versions');
      await p.key('ArrowUp');
      await p.key('/');
      assert.ok(await p.ev("return document.activeElement?.classList.contains('chapter-ask-field');"), `${size}: "/" reaches the ask line`);
      await p.key('l');
      assert.ok(!(await p.ev("return !!document.querySelector('body > .page');")), `${size}: L in the ask line opens nothing`);
      assert.equal(await p.ev("return document.querySelector('.chapter-ask-field').value;"), 'l', `${size}: L is typed`);
      await look(p, 'film-asking');
      await p.key('Escape');
      // Part 5 plays.
      for (let k = 0; k < 4; k++) await p.key('ArrowRight', 150);
      await p.wait("return document.querySelector('main').dataset.chosen === '4'");
      await p.key(' ', 300);
      await p.wait("const l = document.querySelector('.film-player'); return l?.querySelector('video') && !l.getAnimations().length", 20000);
      await look(p, 'film-playing');
      await p.key('Escape');
      await p.key('a', 400);
      await p.wait("return !!document.querySelector('body > .place')");
      await pause(600);
      await p.key('Escape', 600);
      assert.deepEqual(p.errors, [], `${size}: no page errors on the film`);
      assert.deepEqual(p.refused, [], `${size}: no answer of 400 or more on the film`);
      await p.close();

      // Footage: at rest, its search, its results, a clip playing.
      const q = await open(chrome, `${library.url}#code=made-up`, { width: w, height: h, pics: false });
      await q.wait("return document.querySelectorAll('.chapters .item').length >= 1");
      await pause(400);
      const main = await look(q, 'footage-film');
      await q.key('l');
      await q.wait("return document.querySelector('body > .page') && document.querySelectorAll('.lib-cell img').length >= 6");
      // The clip in hand has its picture and its moments theirs, where it is long enough to show them.
      await q.wait("const m = [...document.querySelectorAll('.lib-moment')]; return document.querySelector('.lib-large img') && m.every((e) => e.querySelector('img'));", 20000);
      await pause(300);
      const at = await look(q, 'footage-rest');
      assert.ok(!at.cmds.some((c) => c.startsWith('Esc')), `${size}: no Esc FILM in the corner row; FILM in the row of pages is the way out`);
      assert.deepEqual(at.lineKeys, ['Q', 'E'], `${size}: only Q and E in its top line`);
      assert.equal(at.here, 'footage', `${size}: FOOTAGE is where he is`);
      assert.deepEqual(at.row, rest.row, `${size}: the row of views at the same box on Footage`);
      await q.key('/');
      assert.ok(await q.ev("return document.activeElement === document.querySelector('.page .pg-field');"), `${size}: "/" on Footage reaches its search`);
      assert.equal(await q.ev("return document.querySelector('.chapter-ask-field')?.value ?? '';"), '', `${size}: nothing typed in the ask line`);
      await look(q, 'footage-search');
      await q.type('sky');
      await q.key('Enter', 600);
      await q.wait("return document.querySelector('.lib-results .lib-result')", 10000).catch(() => null);
      await look(q, 'footage-results');
      await q.key('Escape', 300);
      await q.key(' ', 600);
      await look(q, 'footage-playing');
      await q.key('Escape', 300);
      // A click on FILM in the row of pages closes it; FOOTAGE opens it again; Escape closes it.
      await q.ev("document.querySelector('.page .frame-view[data-view=film]').click(); return true;");
      await q.wait("return !document.querySelector('body > .page')");
      await q.ev("document.querySelector('.frame-line .frame-view[data-view=footage]').click(); return true;");
      await q.wait("return document.querySelector('body > .page')");
      await q.key('Escape');
      await q.wait("return !document.querySelector('body > .page')");
      assert.deepEqual((await q.frame()).line, main.line, `${size}: the film's top line back in place`);
      // E steps right to Footage, Q steps back left to the film; Q on the film's end does nothing.
      await q.key('e');
      await q.wait("return document.querySelector('body > .page:not(.leaving) .frame-views')?.dataset.here === 'footage'");
      await q.key('q');
      await q.wait("return !document.querySelector('body > .page')");
      await q.key('q', 300);
      assert.equal(await q.ev("return document.querySelector('#board .frame-views').dataset.here;"), 'film', `${size}: Q on the first view stays on the film`);
      // FOOTAGE and SETTINGS open from the row, one page at a time, the row at the same box in each;
      // Escape goes back to FILM.
      const rowIn = (of, sel) => of.ev(`const r = document.querySelector('${sel} .frame-views'); if (!r) return null; const b = r.getBoundingClientRect(); return { here: r.dataset.here, x: Math.round(b.left), y: Math.round(b.top), h: Math.round(b.height), r: Math.round(b.right) };`);
      const inPlace = (here) => ({ here, x: rest.row.x, y: rest.row.y, h: rest.row.h, r: rest.row.r });
      await q.ev("document.querySelector('#board .frame-view[data-view=footage]').click(); return true;");
      await q.wait("return document.querySelector('body > .footage-page .frame-views')");
      await q.key('e');
      await q.wait("return document.querySelector('body > .settings-page .frame-views') && !document.querySelector('body > .footage-page')");
      assert.deepEqual(await rowIn(q, 'body > .settings-page'), inPlace('settings'), `${size}: SETTINGS, the row in place`);
      await look(q, 'settings');
      await q.key('e', 300);
      assert.equal(await q.ev("return document.querySelectorAll('body > .settings-page').length;"), 1, `${size}: E on the last page stays`);
      await q.key('Escape');
      await q.wait("return !document.querySelector('body > .settings-page')");
      assert.equal(await q.ev("return document.querySelector('#board .frame-views').dataset.here;"), 'film', `${size}: Escape goes back to FILM`);
      // What belongs to the film is reached by its address, with FILM where he is; pressed, FILM goes back to it.
      const v = await open(chrome, `${library.url}?view=review#code=made-up`, { width: w, height: h, pics: false });
      await v.wait("return document.querySelector('body > .page .frame-views')");
      assert.deepEqual(await rowIn(v, 'body > .review-page'), inPlace('film'), `${size}: the checks, the row in place`);
      await look(v, 'review');
      await v.ev("document.querySelector('body > .page .frame-view[data-view=film]').click(); return true;");
      await v.wait("return !document.querySelector('body > .review-page')");
      assert.deepEqual([v.errors, v.refused], [[], []], size);
      await v.close();
      // Where the pages that were one each are now: an address kept from before opens there.
      for (const [was, page, heading] of [['library', 'footage', 'clips'], ['breakdown', 'footage', 'people'], ['techniques', 'footage', 'techniques'], ['settings', 'settings', 'film']]) {
        const o = await open(chrome, `${library.url}?view=${was}#code=made-up`, { width: w, height: h, pics: false });
        await o.wait(`return document.querySelector('body > .${page}-page .grp-strip.open')?.dataset.section === '${heading}'`);
        assert.equal((await rowIn(o, `body > .${page}-page`)).here, page, `${size}: ?view=${was}`);
        await o.close();
      }
      assert.deepEqual(q.errors, [], `${size}: no page errors on the pages`);
      assert.deepEqual(q.refused, [], `${size}: no answer of 400 or more on the pages`);
      await q.close();

      // The page without a session: the same side margin, its name and its button on it.
      const r = await open(chrome, signedOut.url, { width: w, height: h });
      await r.wait("return document.querySelector('.only-action')");
      const out = await r.ev("return ['.only-name', '.only-title', '.only-action', '.only-more'].map((s) => document.querySelector(s).getBoundingClientRect().left);");
      assert.ok(out.every((x) => near(x, sideAt(w))), `${size}: all of it on the left margin (${out})`);
      // With a passkey enrolled that is the first way in.
      assert.deepEqual(await r.ev("return ['.only-title', '.only-action', '.only-more'].map((s) => document.querySelector(s).textContent);"), ['Sign in to cut0', 'Use Passkey', 'Another way'], size);
      await r.close();

      // Every view: the same top line box, and the same command row y, height and right edge.
      const first = seen[0];
      for (const v of seen) {
        assert.deepEqual(v.line, first.line, `${size}: the top line of ${v.name} (${JSON.stringify(v.line)}) is ${first.name}'s (${JSON.stringify(first.line)})`);
        assert.deepEqual([v.bar.y, v.bar.h, v.bar.r], [first.bar.y, first.bar.h, first.bar.r], `${size}: the command row of ${v.name} (${JSON.stringify(v.bar)}) is ${first.name}'s (${JSON.stringify(first.bar)})`);
      }
      assert.ok(near(first.line.x, sideAt(w)) && near(first.bar.r, w - sideAt(w)), `${size}: the same margin on both sides`);
    }
  } finally {
    await chrome.close();
    for (const d of [film, library, signedOut]) await d.close();
  }
});

