// Where he is, and a section that looks like a section (src/board/style.html),
// on the style page in headless Chrome with made-up data, at 1380 by
// 800 and 1100 by 700. The page bar: the word he is on in the page's colour, 600, on a square bar 22
// high reaching 12 beyond it in the colour of where he is, the chosen mark's four corners 6 outside,
// and no word moving whichever page is current; the bar never over a neighbour. The left list
// (groups.js): strips 24 high on a 1 px rule, the bar of the open section, rows 24 apart starting at
// the heading's letters, the chosen row's band, the hover band, the press and the keys. One meaning
// for the blue. LOOK_SHOTS=<folder> keeps a picture of each state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { ROOT } from './helpers.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SIZES = [[1380, 800], [1100, 700]];
const SHOTS = process.env.LOOK_SHOTS ?? null;
const BLUE = 'rgb(30, 105, 254)';
const TINT = 'rgb(236, 240, 248)';
const PAGE = 'rgb(246, 246, 246)';
const INK = 'rgb(17, 18, 18)';
const INK2 = 'rgb(69, 71, 71)';
const INK3 = 'rgb(106, 107, 107)';
const RULE = 'rgb(198, 198, 199)';
const SIGN = 'rgb(140, 141, 141)';
const EMPTY = 'rgb(234, 235, 235)';
const PAGES = ['film', 'footage', 'settings'];
const KEYS = { q: ['q', 81, 'KeyQ'], e: ['e', 69, 'KeyE'], ArrowDown: ['ArrowDown', 40, 'ArrowDown'], ArrowUp: ['ArrowUp', 38, 'ArrowUp'], Tab: ['Tab', 9, 'Tab'] };

// The page's own files from src/board on a port of its own, nothing else.
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
async function serve() {
  const board = path.join(ROOT, 'src', 'board');
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    const f = path.join(board, path.normalize(p).replace(/^\/+/, ''));
    if (req.method === 'GET' && f.startsWith(board + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) {
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      return res.end(fs.readFileSync(f));
    }
    res.writeHead(404); res.end();
  });
  await new Promise((up, no) => { server.once('error', no).listen(0, '127.0.0.1', up); });
  return { url: `http://localhost:${server.address().port}/style.html`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

async function open(chrome, url, width, height) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  for (let i = 0; i < 50 && !(await ev("return !!document.querySelector('.frame-views') && document.fonts.status === 'loaded';")); i++) await pause(100);
  const key = async (k, settle = 150) => {
    const [kk, vk, code] = KEYS[k];
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code, windowsVirtualKeyCode: vk, ...(kk.length === 1 ? { text: kk } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  const at = async (sel) => ev(`const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
  const mouse = async (sel, type = 'mouseMoved', settle = 300) => {
    const p = await at(sel);
    assert.ok(p, `nothing at ${sel}`);
    if (type === 'click') {
      await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
      await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    } else await tab.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y });
    await pause(settle);
  };
  const away = async () => { await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 }); await pause(300); };
  const shot = async (name, sel = null) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    let clip;
    if (sel) {
      await ev(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' });`);
      const r = await ev(`const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height };`);
      clip = { x: Math.max(0, r.x - 24), y: Math.max(0, r.y - 24), width: r.w + 48, height: r.h + 48, scale: 1 };
    }
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) });
    fs.writeFileSync(path.join(SHOTS, `${width}x${height}-${name}.png`), Buffer.from(data, 'base64'));
  };
  return { tab, errors, ev, key, mouse, away, shot };
}

// The row of pages as drawn: each word's box and letters, the caps, the bar and its mark.
const ROW = `const O = document.querySelector('[data-demo=bar]').getBoundingClientRect();
  const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left - O.left, r: r.right - O.left, t: r.top - O.top, b: r.bottom - O.top, w: r.width, h: r.height }; };
  const row = document.querySelector('[data-demo=bar] .frame-views');
  const words = [...row.querySelectorAll('.frame-view')].map((w) => { const g = document.createRange(); g.selectNodeContents(w); const t = g.getBoundingClientRect(); const s = getComputedStyle(w);
    return { id: w.dataset.view, cut: w.scrollWidth > w.clientWidth + 0.5 || w.scrollHeight > w.clientHeight + 0.5, box: R(w), letters: { l: t.left - O.left, r: t.right - O.left }, colour: s.color, weight: s.fontWeight, size: s.fontSize, here: w.classList.contains('here') }; });
  const bar = row.querySelector('.frame-view-bar'); const mark = row.querySelector('.frame-view-mark');
  const corners = mark ? [...mark.children].map((i) => { const s = getComputedStyle(i); return { c: i.className, w: i.getBoundingClientRect().width, h: i.getBoundingClientRect().height, line: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth].join(' '), colour: s.borderTopColor === 'rgba(0, 0, 0, 0)' ? s.borderBottomColor : s.borderTopColor }; }) : [];
  return { here: row.dataset.here, row: R(row), words, caps: [...row.querySelectorAll('.frame-view-key')].map(R), bar: R(bar), barFill: bar && getComputedStyle(bar).backgroundColor, barRadius: bar && getComputedStyle(bar).borderRadius, mark: R(mark), corners };`;

// One left list as drawn.
const LIST = (name) => `const box = document.querySelector('[data-demo=${name}]'); const B = box.getBoundingClientRect();
  const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left - B.left, r: r.right - B.left, t: r.top - B.top, b: r.bottom - B.top, w: r.width, h: r.height }; };
  const text = (e) => { const g = document.createRange(); g.selectNodeContents(e); const r = g.getBoundingClientRect(); return r.left - B.left; };
  return { w: B.width, scrolled: box.hasAttribute('data-scrolled'), mask: getComputedStyle(box).maskImage || getComputedStyle(box).webkitMaskImage, top: box.scrollTop,
    items: [...box.querySelector('.grp-list').children].map((e) => { const s = getComputedStyle(e); const bar = e.querySelector('.grp-bar'); const bs = bar && getComputedStyle(bar); const c = e.querySelector('.grp-count');
      return { kind: e.classList.contains('grp-strip') ? 'strip' : 'row', key: e.dataset.section ?? e.dataset.row, tag: e.tagName, r: R(e), open: e.classList.contains('open'), chosen: e.classList.contains('chosen-band'),
        textAt: text(e.querySelector('.grp-heading, .grp-text')), fill: s.backgroundColor, colour: s.color, weight: s.fontWeight, size: s.fontSize, caps: s.textTransform, cursor: s.cursor, rule: s.borderBottomWidth + ' ' + s.borderBottomColor,
        bar: bar ? { shown: bs.visibility !== 'hidden' && bs.backgroundColor !== 'rgba(0, 0, 0, 0)', fill: bs.backgroundColor, r: R(bar) } : null,
        count: c ? { text: c.textContent, colour: getComputedStyle(c).color, right: R(c).r } : null }; }) };`;

test('the page bar and the left list, one piece each, on made-up data', { skip, timeout: 300000 }, async () => {
  const site = await serve();
  const chrome = await launchChrome();
  try {
    for (const [W, H] of SIZES) {
      const size = `${W}x${H}`;
      const p = await open(chrome, site.url, W, H);

      // ---- The page bar: every page current in turn, by pressing its word.
      const seen = [];
      for (const id of PAGES) {
        if ((await p.ev("return document.querySelector('[data-demo=bar] .frame-views').dataset.here;")) !== id) await p.mouse(`[data-demo=bar] .frame-view[data-view=${id}]`, 'click', 100);
        await p.away();
        const s = await p.ev(ROW);
        assert.equal(s.here, id, `${size}: pressing ${id} makes it the page he is on`);
        seen.push(s);
        const i = PAGES.indexOf(id);
        const word = s.words[i];
        assert.deepEqual([word.colour, word.weight, word.size], [PAGE, '600', '11px'], `${size}, ${id}: the word on the bar in the page's colour, 600, the label size`);
        for (const o of s.words.filter((w) => !w.here)) assert.deepEqual([o.colour, o.weight], [INK3, '400'], `${size}, ${id}: ${o.id} a plain word`);
        assert.deepEqual(s.words.filter((w) => w.cut).map((w) => w.id), [], `${size}, ${id}: no word overflows its own box`);
        assert.equal(s.barFill, BLUE, `${size}, ${id}: the bar in the colour of where he is`);
        assert.equal(s.barRadius, '0px', `${size}, ${id}: a square bar`);
        assert.deepEqual([Math.round(s.bar.h), Math.round(s.bar.t), Math.round(s.bar.b)], [22, Math.round(s.row.t), Math.round(s.row.b)], `${size}, ${id}: the bar the top line's height`);
        assert.ok(Math.abs(s.bar.l - (word.box.l - 12)) < 0.6 && Math.abs(s.bar.r - (word.box.r + 12)) < 0.6, `${size}, ${id}: the bar reaches 12 beyond the word (${JSON.stringify([s.bar, word.box])})`);
        assert.ok(word.letters.l >= s.bar.l + 11.5 && word.letters.r <= s.bar.r - 11.5, `${size}, ${id}: the letters inside the bar with 12 to spare`);
        assert.ok(Math.abs(s.mark.l - (s.bar.l - 6)) < 0.6 && Math.abs(s.mark.r - (s.bar.r + 6)) < 0.6 && Math.abs(s.mark.t - (s.bar.t - 6)) < 0.6 && Math.abs(s.mark.b - (s.bar.b + 6)) < 0.6, `${size}, ${id}: the mark 6 outside the bar`);
        assert.deepEqual(s.corners.map((c) => [c.c, Math.round(c.w), Math.round(c.h), c.colour]), [['tl', 6, 6, INK], ['tr', 6, 6, INK], ['bl', 6, 6, INK], ['br', 6, 6, INK]], `${size}, ${id}: four corners, arms 6, in ink`);
        assert.deepEqual(s.corners.map((c) => c.line), ['1px 0px 0px 1px', '1px 1px 0px 0px', '0px 0px 1px 1px', '0px 1px 1px 0px'], `${size}, ${id}: each corner a 1 px line`);
        // Never over a neighbour's letters or a key cap.
        const others = [...s.words.filter((w) => !w.here).map((w) => ({ what: w.id, l: w.letters.l, r: w.letters.r })), ...s.caps.map((c, k) => ({ what: k ? 'E' : 'Q', l: c.l, r: c.r }))];
        for (const o of others) assert.ok(o.r <= s.mark.l - 0.5 || o.l >= s.mark.r + 0.5, `${size}, ${id}: the bar and its mark clear of ${o.what} (${JSON.stringify([s.mark.l, s.mark.r, o.l, o.r])})`);
        await p.shot(`row-${id}`, '[data-demo=bar]');
      }
      // No word moves: every word's left edge, the row's ends and the caps the same on every page.
      const first = seen[0];
      for (const s of seen) {
        assert.deepEqual(s.words.map((w) => Math.round(w.box.l * 10) / 10), first.words.map((w) => Math.round(w.box.l * 10) / 10), `${size}: each word's box at the same place with ${s.here} current`);
        assert.deepEqual(s.words.map((w) => Math.round(w.letters.l * 10) / 10), first.words.map((w) => Math.round(w.letters.l * 10) / 10), `${size}: each word's letters start at the same place with ${s.here} current`);
        assert.deepEqual([s.row.l, s.row.r, ...s.caps.map((c) => c.l)].map((x) => Math.round(x * 10) / 10), [first.row.l, first.row.r, ...first.caps.map((c) => c.l)].map((x) => Math.round(x * 10) / 10), `${size}: the row and its caps stay put with ${s.here} current`);
      }
      // Q and E step along the row, stopping at the ends.
      await p.key('e');
      assert.equal(await p.ev("return document.querySelector('[data-demo=bar] .frame-views').dataset.here;"), 'settings', `${size}: E on the last page stays`);
      for (const want of ['footage', 'film']) { await p.key('q'); assert.equal(await p.ev("return document.querySelector('[data-demo=bar] .frame-views').dataset.here;"), want, `${size}: Q steps left to ${want}`); }
      await p.key('e');
      assert.equal(await p.ev("return document.querySelector('[data-demo=bar] .frame-views').dataset.here;"), 'footage', `${size}: E steps right`);
      // Under the pointer another word goes to the second ink; the word on the bar stays.
      await p.mouse('[data-demo=bar] .frame-view[data-view=settings]');
      assert.equal(await p.ev("return getComputedStyle(document.querySelector('[data-demo=bar] .frame-view[data-view=settings]')).color;"), INK2, `${size}: the pointer over a page's word`);
      await p.mouse('[data-demo=bar] .frame-view.here');
      assert.equal(await p.ev("return getComputedStyle(document.querySelector('[data-demo=bar] .frame-view.here')).color;"), PAGE, `${size}: the pointer over the page he is on changes nothing`);
      await p.away();
      // A word takes a visible ring when Tab reaches it.
      const ring = await p.ev("const w = document.querySelector('[data-demo=bar] .frame-view[data-view=settings]'); w.focus({ focusVisible: true }); const s = getComputedStyle(w); const out = [w.matches(':focus-visible'), s.outlineStyle, s.outlineWidth, s.outlineColor]; w.blur(); return out;");
      assert.deepEqual(ring, [true, 'solid', '1px', INK], `${size}: a word's focus ring`);

      // ---- The left list, open and chosen.
      const live = await p.ev(LIST('live'));
      const strips = live.items.filter((x) => x.kind === 'strip');
      const rows = live.items.filter((x) => x.kind === 'row');
      assert.equal(strips.length, 6, `${size}: six headings`);
      assert.deepEqual(live.items.slice(0, 2).map((x) => x.key), ['all', 'used'], `${size}: the loose rows above the first heading`);
      assert.deepEqual(rows.map((x) => x.key), ['all', 'used', 'harbour', 'ridge', 'market', 'ferry'], `${size}: the open section's rows, the others closed`);
      for (const s of strips) {
        assert.equal(s.tag, 'BUTTON', `${size}: the ${s.key} strip is a button`);
        assert.equal(Math.round(s.r.h), s.key === 'road' ? 43 : 25, `${size}: the ${s.key} strip 24 high on a 1 px line (two lines: 42)`);
        assert.equal(s.rule, `1px ${RULE}`, `${size}: the ${s.key} strip's line in the rule's grey`);
        assert.deepEqual([Math.round(s.r.l), Math.round(s.r.w)], [0, Math.round(live.w)], `${size}: the ${s.key} strip across the box`);
        assert.equal(Math.round(s.textAt), 16, `${size}: the ${s.key} heading's letters 16 in`);
        // The heading is the stronger line, the rows the quieter ones.
        assert.deepEqual([s.size, s.weight, s.caps], ['13px', '600', 'uppercase'], `${size}: the ${s.key} heading in the text size, 600, capitals`);
        assert.ok(Math.abs(s.count.right - (live.w - 8)) < 0.6, `${size}: the ${s.key} count at the right`);
        if (s.open) {
          assert.deepEqual([s.colour, s.count.colour, s.bar.shown, s.bar.fill], [INK, INK, true, BLUE], `${size}: the open strip holding the chosen row in ink with the blue bar`);
          assert.deepEqual([Math.round(s.bar.r.l), Math.round(s.bar.r.w), Math.round(s.bar.r.h), Math.round(s.bar.r.b)], [0, 8, 24, Math.round(s.r.b - 1)], `${size}: the bar 8 by 24 at the left, standing on the line`);
          assert.equal(s.cursor, 'default', `${size}: the open strip holding the chosen row is not something to press`);
        } else {
          // Every heading has its bar, so it reads as a thing that opens.
          assert.deepEqual([s.colour, s.count.colour, s.bar.shown, s.bar.fill], [INK2, INK3, true, SIGN], `${size}: a closed strip in the second ink on the sign grey bar`);
          assert.equal(s.cursor, 'pointer', `${size}: a closed strip is a button`);
        }
      }
      for (const r of rows) {
        assert.equal(Math.round(r.r.h), 24, `${size}: the ${r.key} row 24 high`);
        assert.equal(Math.round(r.textAt), 16, `${size}: the ${r.key} row's letters where the heading's start`);
        assert.equal(r.size, '13px', `${size}: the ${r.key} row in the text size`);
        if (r.chosen) assert.deepEqual([r.fill, r.colour, r.weight, r.count.colour, Math.round(r.r.l), Math.round(r.r.w)], [TINT, INK, '600', INK, 0, Math.round(live.w)], `${size}: the chosen row's band across the box, ink 600`);
        else assert.deepEqual([r.fill, r.colour, r.weight, r.count.colour], ['rgba(0, 0, 0, 0)', INK2, '400', INK3], `${size}: the ${r.key} row in the second ink, count in the third`);
      }
      assert.deepEqual(rows.filter((r) => r.chosen).map((r) => r.key), ['ridge'], `${size}: one chosen row`);
      // Rows 24 apart, no space under a strip, 8 above each strip with something above it.
      for (let i = 1; i < live.items.length; i++) {
        const a = live.items[i - 1], b = live.items[i];
        const gap = Math.round(b.r.t - a.r.b);
        assert.equal(gap, b.kind === 'strip' ? 8 : 0, `${size}: ${gap} between ${a.key} and ${b.key}`);
      }
      // Counts up to four digits; a long heading takes two lines, then dots, the strip grown to hold
      // them, its count on the first line.
      const moments = strips.find((s) => s.key === 'moments');
      assert.equal(moments.count.text, '1042', `${size}: a four digit count`);
      const road = await p.ev("const s = document.querySelector('[data-demo=live] [data-section=road]'); const hd = s.querySelector('.grp-heading'); const c = s.querySelector('.grp-count'); const g = document.createRange(); g.selectNodeContents(hd); const lines = new Set([...g.getClientRects()].map((r) => Math.round(r.top))).size; return { lines, cut: hd.scrollHeight > hd.clientHeight + 1, h: s.getBoundingClientRect().height, countTop: c.getBoundingClientRect().top, headTop: hd.getBoundingClientRect().top, gap: c.getBoundingClientRect().left - hd.getBoundingClientRect().right, bar: s.querySelector('.grp-bar').getBoundingClientRect().height };");
      assert.ok(road.lines >= 2 && road.cut && Math.round(road.h) === 43 && Math.abs(road.countTop - road.headTop) < 0.6 && road.gap >= 11.5, `${size}: the long heading on two lines then dots, the strip 42 high on its line, the count on the first line (${JSON.stringify(road)})`);
      await p.shot('list-open-chosen', '[data-demo=live]');

      // Under the pointer: a closed strip and a row take the empty fill; the chosen row keeps its band.
      await p.mouse('[data-demo=live] [data-section=people]');
      assert.equal(await p.ev("return getComputedStyle(document.querySelector('[data-demo=live] [data-section=people]')).backgroundColor;"), EMPTY, `${size}: the hover band on a closed strip`);
      await p.shot('list-pointer-strip', '[data-demo=live]');
      await p.mouse('[data-demo=live] [data-row=market]');
      assert.equal(await p.ev("return getComputedStyle(document.querySelector('[data-demo=live] [data-row=market]')).backgroundColor;"), EMPTY, `${size}: the hover band on a row`);
      await p.shot('list-pointer-row', '[data-demo=live]');
      await p.mouse('[data-demo=live] [data-row=ridge]');
      assert.equal(await p.ev("return getComputedStyle(document.querySelector('[data-demo=live] [data-row=ridge]')).backgroundColor;"), TINT, `${size}: the chosen row keeps its band`);
      await p.mouse('[data-demo=live] [data-section=places]');
      assert.equal(await p.ev("return getComputedStyle(document.querySelector('[data-demo=live] [data-section=places]')).backgroundColor;"), 'rgba(0, 0, 0, 0)', `${size}: no hover band on a strip that pressing would not change`);
      await p.away();

      // The press: a closed strip opens and closes the other; the open strip holding the chosen row
      // stays; open without it, it closes; a row chooses.
      const state = (name = 'live') => p.ev(`const b = document.querySelector('[data-demo=${name}]'); return { open: [...b.querySelectorAll('.grp-strip.open')].map((e) => e.dataset.section), chosen: [...b.querySelectorAll('.grp-row.chosen-band')].map((e) => e.dataset.row), rows: b.querySelectorAll('.grp-row').length };`);
      await p.mouse('[data-demo=live] [data-section=places]', 'click');
      assert.deepEqual(await state(), { open: ['places'], chosen: ['ridge'], rows: 6 }, `${size}: pressing the open strip that holds the chosen row changes nothing`);
      await p.mouse('[data-demo=live] [data-section=people]', 'click');
      assert.deepEqual(await state(), { open: ['people'], chosen: [], rows: 11 }, `${size}: pressing a closed strip opens it and closes the other`);
      const grey = await p.ev(LIST('live'));
      const people = grey.items.find((x) => x.key === 'people');
      assert.deepEqual([people.colour, people.bar.shown, people.bar.fill, people.cursor], [INK, true, BLUE, 'pointer'], `${size}: open without the chosen row, its bar blue as every open one and it can be pressed`);
      await p.mouse('[data-demo=live] [data-section=people]', 'click');
      assert.deepEqual(await state(), { open: [], chosen: [], rows: 2 }, `${size}: pressing the open strip without the chosen row closes it`);
      await p.mouse('[data-demo=live] [data-section=places]', 'click');
      await p.mouse('[data-demo=live] [data-row=harbour]', 'click');
      assert.deepEqual(await state(), { open: ['places'], chosen: ['harbour'], rows: 6 }, `${size}: pressing a row chooses it`);
      await p.away();

      // The keys: Up and Down walk the rows, over a closed strip into it, opening it.
      await p.key('ArrowDown'); await p.key('ArrowDown'); await p.key('ArrowDown');
      assert.deepEqual(await state(), { open: ['places'], chosen: ['ferry'], rows: 6 }, `${size}: Down walks the open section's rows`);
      await p.key('ArrowDown');
      assert.deepEqual(await state(), { open: ['moments'], chosen: ['to-camera'], rows: 5 }, `${size}: Down past the last row steps into the closed section below and opens it`);
      await p.key('ArrowUp');
      assert.deepEqual(await state(), { open: ['places'], chosen: ['ferry'], rows: 6 }, `${size}: Up steps back into the section above, at its last row`);
      for (let i = 0; i < 4; i++) await p.key('ArrowUp');
      assert.deepEqual(await state(), { open: ['people'], chosen: ['bea'], rows: 11 }, `${size}: Up from a section's first row steps over the closed strip above into its last row and opens it`);
      for (let i = 0; i < 9; i++) await p.key('ArrowUp', 60);
      assert.deepEqual(await state(), { open: ['people'], chosen: ['used'], rows: 11 }, `${size}: Up from the first section's first row reaches the loose rows, the section left open`);
      await p.key('ArrowUp'); await p.key('ArrowUp');
      assert.deepEqual(await state(), { open: ['people'], chosen: ['all'], rows: 11 }, `${size}: Up stops at the first row`);

      // A strip's focus ring.
      const sring = await p.ev("const w = document.querySelector('[data-demo=live] [data-section=people]'); w.focus({ focusVisible: true }); const s = getComputedStyle(w); const out = [w.matches(':focus-visible'), s.outlineStyle, s.outlineWidth, s.outlineColor]; w.blur(); return out;");
      assert.deepEqual(sring, [true, 'solid', '1px', INK], `${size}: a strip's focus ring`);

      // Open, the chosen row elsewhere; all closed.
      const opened = await p.ev(LIST("open"));
      const po = opened.items.find((x) => x.key === 'people');
      assert.deepEqual([po.open, po.bar.fill, opened.items.filter((x) => x.chosen).length], [true, BLUE, 0], `${size}: open with the chosen row in another section, the bar blue, no band`);
      await p.shot('list-open-not-chosen', '[data-demo=open]');
      const closed = await p.ev(LIST('closed'));
      assert.deepEqual([closed.items.filter((x) => x.open).length, closed.items.filter((x) => x.kind === 'row').map((x) => x.key), closed.items.filter((x) => x.chosen).map((x) => x.key)], [0, ['all', 'used'], ['used']], `${size}: all closed, the loose rows only, one chosen`);
      assert.ok(closed.items.filter((x) => x.kind === 'strip').every((x) => x.bar.shown && x.bar.fill === SIGN && x.colour === INK2), `${size}: all closed, each on its sign grey bar`);
      await p.shot('list-all-closed', '[data-demo=closed]');

      // One heading only: always open, not a button, no hover band.
      const single = await p.ev(LIST('single'));
      assert.deepEqual([single.items[0].tag, single.items[0].open, single.items[0].bar.fill, single.items[0].cursor], ['DIV', true, BLUE, 'default'], `${size}: one heading only stays open and is not a button`);
      await p.mouse('[data-demo=single] [data-section=songs]');
      assert.equal(await p.ev("return getComputedStyle(document.querySelector('[data-demo=single] [data-section=songs]')).backgroundColor;"), 'rgba(0, 0, 0, 0)', `${size}: one heading only takes no hover band`);
      await p.mouse('[data-demo=single] [data-section=songs]', 'click');
      assert.deepEqual(await state('single'), { open: ['songs'], chosen: ['s2'], rows: 4 }, `${size}: pressing it changes nothing`);
      await p.away();

      // Scrolled: the chosen row in view whole, the head fades as the foot does; back at the top, only the foot.
      const sc = await p.ev(LIST('scrolled'));
      const june = sc.items.find((x) => x.key === 'june');
      assert.ok(sc.top > 0 && sc.scrolled && june.r.t >= 31.5 && june.r.b <= 184.5, `${size}: the scrolled list shows the chosen row whole, clear of both fades (${JSON.stringify([sc.top, june.r])})`);
      assert.match(sc.mask, /^linear-gradient\((rgba\(0, 0, 0, 0\)|transparent)/, `${size}: the scrolled list fades at its head`);
      assert.match(sc.mask, /(rgba\(0, 0, 0, 0\)|transparent)\)$/, `${size}: and at its foot`);
      await p.shot('list-scrolled', '[data-demo=scrolled]');
      const rest = await p.ev("const b = document.querySelector('[data-demo=scrolled]'); b.scrollTop = 0; await new Promise((r) => setTimeout(r, 100)); return [b.hasAttribute('data-scrolled'), getComputedStyle(b).maskImage];");
      assert.equal(rest[0], false, `${size}: at the top it is not marked scrolled`);
      assert.match(rest[1], /^linear-gradient\(rgb\(0, 0, 0\)/, `${size}: at the top only the foot fades`);

      // The chosen row's band on a plain list of words.
      const band = await p.ev("return [...document.querySelectorAll('[data-demo=band] > p')].map((e) => { const s = getComputedStyle(e); return [e.classList.contains('chosen-band'), s.backgroundColor, s.fontWeight, s.color]; });");
      assert.deepEqual(band.filter((x) => x[0]).map((x) => x.slice(1)), [[TINT, '600', INK]], `${size}: the band on any list of words`);

      // One meaning for the blue: on this page nothing but the parts named here carries it or its tint.
      const blue = await p.ev(`const out = []; for (const e of document.querySelectorAll('body *')) { const s = getComputedStyle(e);
        for (const [k, v] of [['fill', s.backgroundColor], ['text', s.color], ['edge', s.borderTopColor], ['edge', s.borderBottomColor], ['outline', s.outlineStyle !== 'none' ? s.outlineColor : '']]) if (v === '${BLUE}' || v === '${TINT}') out.push(k + ' ' + v + ' on ' + e.className); }
        return [...new Set(out)];`);
      assert.deepEqual(blue.sort(), [`fill ${BLUE} on frame-view-bar`, `fill ${BLUE} on grp-bar here`, `fill ${TINT} on hover-band chosen-band`, `fill ${TINT} on grp-row hover-band chosen-band`].sort(), `${size}: the blue and its tint only on the page bar, the open section's bar and the chosen row's band`);

      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.tab.send('Page.close').catch(() => {});
    }
  } finally {
    await chrome.close();
    await site.close();
  }
});

// The same, in the style sheets themselves: --here and --here-tint are used by those parts only, and
// no sheet names the blue or its tint by value but board.css's own tokens.
test('the blue and its tint are named only on the parts that mark where he is', () => {
  const dir = path.join(ROOT, 'src', 'board');
  const uses = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.css'))) {
    const css = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, ' ');
      if (/var\(--here(-tint)?\)/.test(m[2])) uses.push(`${f}: ${sel} uses ${[...m[2].matchAll(/var\((--here(?:-tint)?)\)/g)].map((x) => x[1]).join(' ')}`);
      if (sel !== ':root') assert.doesNotMatch(m[2], /#1e69fe|#ecf0f8/i, `${f}: ${sel} names the blue by value`);
    }
  }
  assert.deepEqual(uses.sort(), [
    // What is chosen out of several, and what is on: one colour for both, on every page.
    'board.css: .reading-choice.on .frame-key uses --here',
    'board.css: :is([aria-checked=true] > .switch-sign, .switch-sign.on) uses --here',
    'cut.css: .cut-minute-says.on uses --here',
    'chapters.css: .chapters .ask-choice.on .frame-key uses --here',
    'clip-questions.css: .asks-answer.on > .asks-key uses --here',
    'clip-questions.css: .asks.small .asks-answer.on uses --here',
    'library.css: button.lib-looked.on uses --here',
    'settings.css: .settings .st-scope-btn.on uses --here',
    'settings.css: .settings .st-seg-btn.on uses --here',
    'settings.css: .settings .st-choice.on .frame-key uses --here',
    'settings.css: .page.small .st-choice.on uses --here',
    'shown.css: .cut.small.shown .reading-choice.on uses --here',
    'techniques.css: .techniques .tq-choice.on .frame-key uses --here',
    'board.css: :is(#chosen-band, .chosen-band) uses --here-tint', 'board.css: .frame-view-bar uses --here', 'board.css: .grp-strip.open .grp-bar.here uses --here',
    // On a phone, the heading that is open, over what it holds.
    'page.css: .page.small .pg-at > .grp-bar uses --here',
    // On a phone, the page he is on; on a cut, where it plays, and the version in hand.
    'board.css: .phone-dock-btn.on > span uses --here', 'cut.css: .cut-now uses --here', 'cut.css: .cut-comment.now > .cut-at uses --here', 'cut.css: .ver-lines > circle.now uses --here --here', 'cut.css: .ver.held.now::before uses --here',
    // Beside the film: the heading that is open, how far the story has played, and the place of a technique that plays.
    'film-shape.css: .shape-now uses --here',
    'cut.css: .cut-tab[aria-selected="true"]::before uses --here', 'cut.css: .story-part::before uses --here', 'cut.css: .story-part.begun .story-dot uses --here --here', 'cut.css: .cut-place.on::before uses --here',
    // And of a technique, how it is done or where to try it, the one that is open.
    'craft.css: .craft-more[aria-expanded="true"]::before uses --here',
    // On Story: the one in hand, where it plays, and what an agent looks at now.
    'story-page.css: .sp-story.on > .grp-bar uses --here', 'story-page.css: .sp-now uses --here --here', 'story-page.css: .sp-cell.looks .sp-pic uses --here',
    // On Footage: what an agent looks at now.
    'library.css: .library .lib-cell.lib-looking .lib-pic uses --here', 'library.css: .library .lib-look-pip uses --here', 'library.css: .library .lib-looking-now uses --here',
    // On Taste, the step of a place that plays; on Ideas, the movie of a try that plays.
    'taste.css: .taste .ts-step.now > .ts-frame uses --here', 'ideas.css: .ideas .id-movie.on uses --here'].sort());
});
