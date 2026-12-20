// What stands in a view's places while its first read is on its way (src/board/waiting.js), in headless Chrome on
// the stand-in daemon of techniques-made.mjs, its reads answered late:
//   - Techniques shows nothing in its places for its first 300 ms, then the empty picture fill where its pictures
//     will stand and bars of it where its lines will, under its field and top line; still, with no words
//   - when the reads come the real pictures, names and headings take the places the stand-ins had, and they go
//   - opened again with its reads there at once, it shows no stand-in at all
//   - a moment card names what its picture shows (the what of the shot it stands in, else its clip's name), in two
//     lines at most cut after a whole word, and holds none of his own words.
// Set CUT0_WAITING_SHOTS to a folder for the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { madeTechniques, serveTechniques } from './techniques-made.mjs';
import { page } from './learned-open.mjs';
import { madeMarks } from './marks-page-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const SHOTS = process.env.CUT0_WAITING_SHOTS ?? null;
const HOLD = 2000;
const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1, `${what}: ${a} is ${b}`);

// When the view's section was put on the page, and when its stand-ins first stood; reset by `window.look()`.
const WATCH = `window.look = () => { window.seen = { opened: null, shown: null }; };
  window.look();
  const append = Element.prototype.append;
  Element.prototype.append = function (...kids) {
    if (window.seen.opened === null && kids.some((k) => k?.matches?.('.techniques, .library, .breakdown'))) window.seen.opened = performance.now();
    return append.apply(this, kids);
  };
  new MutationObserver(() => {
    if (window.seen.shown === null && document.querySelector('.wait > i')) window.seen.shown = performance.now();
  }).observe(document, { childList: true, subtree: true });`;
const STANDS = `return [...document.querySelectorAll('.wait > i')].map((e) => ({ pic: e.classList.contains('wait-pic'), label: e.classList.contains('label'), x: parseFloat(e.style.left), y: parseFloat(e.style.top), w: parseFloat(e.style.width), h: e.getBoundingClientRect().height }));`;
const LOOK = `const probe = document.createElement('i'); document.body.append(probe); probe.style.color = 'var(--chapter-empty)'; const empty = getComputedStyle(probe).color; probe.remove();
  const all = [...document.querySelectorAll('.wait > i')];
  return { words: document.querySelector('.wait').textContent, fills: [...new Set(all.map((e) => getComputedStyle(e).backgroundColor))], empty,
    moving: document.getAnimations().length + all.filter((e) => { const s = getComputedStyle(e); return s.animationName !== 'none' || parseFloat(s.transitionDuration) > 0; }).length,
    field: (() => { const r = document.querySelector('.tq-search-field').getBoundingClientRect(); return r.width > 0 && r.height > 0; })() };`;

async function opened(chrome, url, { width, height }) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 20000) => {
    for (let i = 0; i < ms / 50; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(50); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  return { tab, errors, ev, wait, shot };
}

for (const [width, height] of [[1440, 900], [1024, 768]]) {
  test(`Techniques at ${width} by ${height}: stand-ins from 300 ms in its own places, still, then the real things in those places; none when opened again`, { skip, timeout: 120000 }, async () => {
    const d = await serveTechniques(madeTechniques(), { hold: HOLD });
    const chrome = await launchChrome();
    try {
      const { errors, ev, wait, shot } = await opened(chrome, d.url, { width, height });
      const seen = await wait('return window.seen.shown !== null && window.seen;');
      const after = seen.shown - seen.opened;
      assert.ok(after >= 299, `not before 300 ms: ${after}`);
      assert.ok(after < HOLD - 300, `long before the reads come: ${after}`);
      const stands = await ev(STANDS);
      const look = await ev(LOOK);
      assert.equal(look.words, '', 'no words');
      assert.deepEqual(look.fills, [look.empty], 'the empty picture fill only');
      assert.equal(look.moving, 0, 'nothing moves');
      assert.ok(look.field, 'the field stands with them');
      const pics = stands.filter((s) => s.pic);
      const lines = stands.filter((s) => !s.pic);
      assert.ok(pics.length >= 5 && lines.length >= 6, JSON.stringify(stands));
      for (const l of lines) near(l.h, l.label ? 11 : 13, 'a bar is as high as its letters');
      await shot(`wait-techniques-${width}`);
      // The real ones, in the stand-ins' places.
      await wait("return !document.querySelector('.wait') && document.querySelector('.tq-cell .tq-pic') && document.querySelector('.tq-large').style.display !== 'none';");
      const real = await ev(`const r = (s) => { const e = document.querySelector(s); const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width }; };
        return { cell: r('.tq-cell'), words: r('.tq-cell-words'), large: r('.tq-large'), heading: r('.tq-groups .grp-heading') };`);
      const [first] = pics;
      near(real.cell.x, first.x, 'the first picture place, x');
      near(real.cell.w, first.w, 'the first picture place, width');
      near(real.cell.y + real.cell.w, first.y + first.h, 'the first row\'s line, where a picture stands');
      const name = lines.find((l) => l.label);
      near(real.words.y, name.y, 'the name under it');
      const large = pics.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
      near(real.large.x, large.x, 'the large picture, x');
      near(real.large.y, large.y, 'the large picture, y');
      near(real.heading.x, lines[0].x, 'the first heading, x');
      near(real.heading.y, lines[0].y, 'the first heading, y');
      await pause(400);
      await shot(`wait-techniques-${width}-loaded`);
      // A later visit: its reads are there at once, and nothing stands in.
      await ev("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));");
      await wait('return window.closedView === true && !document.querySelector(".techniques");');
      d.hold(0);
      await ev("window.look(); const { createApi } = await import('/api.js'); const { openTechniques } = await import('/techniques.js'); openTechniques({ api: createApi(), project: 'film', title: 'A made-up trip' }); return true;");
      await wait("return document.querySelector('.tq-cell .tq-pic');");
      await pause(500);
      assert.equal(await ev('return window.seen.shown;'), null, 'no stand-in on a later visit');
      assert.deepEqual(errors, []);
      assert.deepEqual(d.refused, []);
    } finally { await chrome.close(); await d.close(); }
  });
}

test('the Library stands in the same way: from 300 ms, its clips\' places, then its clips in them', { skip, timeout: 120000 }, async () => {
  const d = await serveTechniques(madeTechniques(), { hold: HOLD });
  const chrome = await launchChrome();
  try {
    const { errors, ev, wait } = await opened(chrome, `${d.url}?view=library`, { width: 1440, height: 900 });
    const seen = await wait('return window.seen.shown !== null && window.seen;');
    assert.ok(seen.shown - seen.opened >= 299 && seen.shown - seen.opened < HOLD - 300, `from 300 ms: ${seen.shown - seen.opened}`);
    const look = await ev(LOOK.replace('.tq-search-field', '.lib-search'));
    assert.deepEqual([look.words, look.fills, look.moving, look.field], ['', [look.empty], 0, true]);
    const first = (await ev(STANDS)).find((s) => s.pic);
    await wait("return !document.querySelector('.wait') && document.querySelector('.lib-cell .lib-pic');");
    const cell = await ev("const b = document.querySelector('.lib-cell').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width };");
    near(cell.x, first.x, 'the first clip\'s place, x');
    near(cell.w, first.w, 'the first clip\'s place, width');
    near(cell.y + cell.w, first.y + first.h, 'the first row\'s line');
    assert.deepEqual(errors, []);
  } finally { await chrome.close(); await d.close(); }
});

test('the Breakdown, which had only its top line while it waited, stands in from 300 ms, still, and they go when its reads come', { skip, timeout: 120000 }, async () => {
  const d = await serveTechniques(madeTechniques(), { hold: HOLD });
  const chrome = await launchChrome();
  try {
    const { errors, ev, wait } = await opened(chrome, `${d.url}?view=breakdown`, { width: 1440, height: 900 });
    const seen = await wait('return window.seen.shown !== null && window.seen;');
    assert.ok(seen.shown - seen.opened >= 299 && seen.shown - seen.opened < HOLD - 300, `from 300 ms: ${seen.shown - seen.opened}`);
    const look = await ev(LOOK.replace("document.querySelector('.tq-search-field')", "document.querySelector('.breakdown .grp-list') ?? document.querySelector('.breakdown')"));
    assert.deepEqual([look.words, look.fills, look.moving], ['', [look.empty], 0]);
    const stands = await ev(STANDS);
    assert.ok(stands.filter((s) => s.pic).length >= 4 && stands.filter((s) => !s.pic).length >= 6, JSON.stringify(stands));
    await wait("return !document.querySelector('.wait') && document.querySelector('.breakdown .grp-strip');");
    const heading = await ev("const b = document.querySelector('.breakdown .grp-heading').getBoundingClientRect(); return { x: b.left, y: b.top };");
    near(heading.x, stands[0].x, 'the first heading, x');
    near(heading.y, stands[0].y, 'the first heading, y');
    assert.deepEqual(errors, []);
  } finally { await chrome.close(); await d.close(); }
});

for (const [width, height] of [[1440, 900], [1024, 768]]) test(`at ${width} by ${height} a moment card names what its picture shows, in two lines at most cut after a whole word, and holds none of his words`, { skip, timeout: 240000 }, async () => {
  const marks = madeMarks();
  const LONG = 'The boat comes in late past the harbour wall while the light goes and everyone on the quay turns to look at it';
  // The liked ones stand in b90 now, at shots 1 to 12; the read has nine shots, the last three of them with no what.
  const what = (version, n) => (version !== 'b90' || n > 6 ? '' : n === 1 ? LONG : `The rope, shot ${n}`);
  const clips = new Map(madeTechniques().clips.map((c) => [c.id, c]));
  const said = marks.lists.flatMap((l) => l.moments.map((m) => m.words));
  await page({ entries: [], marks, what }, '?rule=learned', async ({ ev, wait, shot }) => {
    await wait("return document.querySelectorAll('.mk-moment').length === 12 && [...document.querySelectorAll('.mk-what')].every((e) => e.textContent) && document.querySelector('.mk-moment[data-id=l2] .mk-what').textContent.startsWith('The rope');");
    const names = await ev("return [...document.querySelectorAll('.mk-moment')].map((e) => { const w = e.querySelector('.mk-what'); return { id: e.dataset.id, text: w.textContent, h: w.getBoundingClientRect().height, over: w.scrollHeight > w.clientHeight + 1 }; });");
    const liked = marks.lists[0].moments;
    names.forEach((n, i) => {
      const m = liked[i];
      const want = i === 0 ? null : i < 6 ? `The rope, shot ${i + 1}` : clips.get(m.clip).file_name;
      if (want) assert.equal(n.text, want, m.id);
      assert.equal(n.h, 36, `two lines kept for it: ${m.id}`);
      assert.ok(!n.over, `nothing past two lines: ${m.id}`);
    });
    const cut = names[0].text;
    assert.ok(cut.endsWith('\u2026') && cut.length < LONG.length, cut);
    const kept = cut.slice(0, -1);
    assert.ok(LONG.startsWith(kept) && /[\s,]/.test(LONG[kept.length]), `cut after a whole word: ${cut}`);
    const row = await ev("return document.querySelector('.mk-row').innerText;");
    for (const w of said) assert.ok(!row.includes(w), `not his words: ${w}`);
    assert.equal(await ev("return document.querySelectorAll('.mk-row .mk-said').length;"), 0);
    await shot(`moments-liked-${width}`);
    await ev("document.querySelector('.mk-card[data-id=turned-down]').click();");
    await wait("return document.querySelector('.mk-open')?.dataset.way === 'turned-down' && [...document.querySelectorAll('.mk-moment:not([hidden]) .mk-what')].every((e) => e.textContent);");
    const turned = await ev("return [...document.querySelectorAll('.mk-moment:not([hidden])')].map((e) => [e.dataset.id, e.querySelector('.mk-what').textContent]);");
    assert.deepEqual(turned, marks.lists[1].moments.map((m) => [m.id, clips.get(m.clip).file_name]), 'turned down: the clip\'s name');
    const row2 = await ev("return document.querySelector('.mk-row').innerText;");
    for (const w of said) assert.ok(!row2.includes(w), `not his words: ${w}`);
    await shot(`moments-turned-down-${width}`);
  }, { width, height });
});
