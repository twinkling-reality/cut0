// Review (src/board/review.js), in headless Chrome on a stand-in daemon with a made-up film of
// 120 findings (test/review-made.mjs), beside the real Library on its own made-up library
// (test/library-made.mjs). The top line is the film's name; the three boxes are the
// Library's (the list, the middle, the large picture, for a wide and an upright picture) and so are
// the styles of the name and the facts; the chosen finding or note shows the film's picture there,
// the most exact the reads give (the clip at the time inside it, else the frame of the film at that
// time), never one of another time: with none the place keeps its size, empty; each still asked once and loaded; the middle list is a row a finding under its
// part's name, in film order: a small picture of the film there in the measures of the Library's
// search results, its time, then what was found on two lines at most; stills are asked for the rows in view alone, one call at a time, at most 24 in it; no
// more than ten lines of one weight stand together in a column; a note's who and when sit on one
// line over its whole words; no state has more than four commands and Esc; the keys move, Return
// gives the place in the film, each note action sends exactly one op; no text box overlaps another;
// the empty film says so. A daemon that does not answer the reads about the cut and the footage
// leaves the view without them. The second test is on a daemon that answers them: under CHECKS stand EXPORT, TASTE and FLAGS
// (stretches of the footage, counted by the read and read a page at a time) and FINAL CUT (a row
// for each list that holds something, "Matches" when none does), each built as CHECKS is, and
// what says a time in the film and no clip shows the clip of the shot there, at that moment (rows by
// kind with counts, its count on the heading, the middle box, the right box), never opened by
// itself, nothing cut, no more than ten lines alike in a column. A kind of FLAGS, and a kind of
// TASTE or EXPORT whose sentences are one shape but for their numbers, is drawn as pictures in the
// Breakdown's measures with one line under each, its sentence once on the right (and for FLAGS no
// sentence); a kind whose sentences differ stays rows under part headings. A fault of the cut list
// names its shot, or no piece at all; nothing says row or table. A row keeps its two lines whether
// it is chosen or not.
// Set CUT0_REVIEW_SHOTS to a folder for the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChrome, CHROME } from './cdp.mjs';
import { madeReview, madeMorning, serveReview, COUNTS, MORNING, PARTS, SHAPES, shapeOf, lengthOf, fileOf, flagClip, labelOf, LONG_LABEL, FILM } from './review-made.mjs';
import { madeLibrary, serveLibrary } from './library-made.mjs';
import { tmpDir } from './helpers.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_REVIEW_SHOTS ?? null;
const KEYS = { left: ['ArrowLeft', 37], right: ['ArrowRight', 39], up: ['ArrowUp', 38], down: ['ArrowDown', 40], enter: ['Enter', 13], esc: ['Escape', 27], a: ['a', 65, 'KeyA'], v: ['v', 86, 'KeyV'], o: ['o', 79, 'KeyO'], l: ['l', 76, 'KeyL'], f: ['f', 70, 'KeyF'], space: [' ', 32, 'Space'] };
const time = (t) => { const s = Math.round(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const INKS = ['rgb(17, 18, 18)', 'rgb(69, 71, 71)', 'rgb(106, 107, 107)'];
const near = (a, b, why, by = 0.6) => assert.ok(Math.abs(a - b) <= by, `${why}: ${a} against ${b}`);
const sameBox = (a, b, why) => { for (const k of ['x', 'y', 'w', 'h']) near(a[k], b[k], `${why} (${k})`); };

async function open(chrome, url, { width, height }) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  tab.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 15000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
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
    await pause(300);
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  return { tab, errors, ev, wait, key, shot, close: () => tab.send('Page.close').catch(() => {}) };
}

const rectJs = 'const rect = (e) => { const r = (typeof e === "string" ? document.querySelector(e) : e).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };';
const cssJs = 'const css = (sel, props) => { const s = getComputedStyle(document.querySelector(sel)); return Object.fromEntries(props.map((k) => [k, s[k]])); };';
const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
// Every visible text on Review as its own box, clipped to the list it scrolls in (a text held to
// two lines, to its own box), and every picture, small and large.
const TEXTS = `${rectJs}
  const sel = '.pg-top span, .page .frame-view, .pg-groups .grp-heading, .pg-groups .grp-text, .pg-groups .grp-count, .review p, .rv-at, .rv-text, .rv-tile-at, .rv-place-line, .rv-rows dt, .rv-rows dd, .review .frame-key, .page .frame-label';
  const clip = (r, e) => { const sc = e.closest('.rv-list'); if (!sc) return r; const s = rect(sc); if (r.y + r.h <= s.y + 0.5 || r.y >= s.y + s.h - 0.5) return null; const y = Math.max(r.y, s.y); const b = Math.min(r.y + r.h, s.y + s.h); return { ...r, y, h: b - y }; };
  const box = (e) => { const g = document.createRange(); g.selectNodeContents(e); let r = g.getBoundingClientRect(); r = { x: r.left, y: r.top, w: r.width, h: r.height }; const own = rect(e); r.w = Math.min(r.w, own.w); if (getComputedStyle(e).overflowY === 'hidden') r.h = Math.min(r.h, own.y + own.h - r.y); return clip(r, e); };
  const out = [...document.querySelectorAll(sel)].filter((e) => e.textContent.trim() && getComputedStyle(e).display !== 'none').map((e) => ({ e: e.className + ':' + e.textContent.trim().slice(0, 24), r: box(e), kids: [...document.querySelectorAll(sel)].filter((k) => k !== e && e.contains(k)).length })).filter((x) => x.r && x.r.w > 0 && x.r.h > 0);
  const large = document.querySelector('.rv-large');
  if (large && getComputedStyle(large).display !== 'none') out.push({ e: 'the picture', r: rect(large), kids: 0 });
  for (const e of document.querySelectorAll('.rv-pic')) { const r = clip(rect(e), e); if (r) out.push({ e: 'the picture of ' + (e.closest('.rv-place') ? 'place ' : '') + e.closest('.rv-line, .rv-tile, .rv-place').dataset.i, r, kids: 0 }); }
  return out;`;
function noOverlap(boxes, W, H, size) {
  for (const b of boxes) assert.ok(b.r.x >= -0.5 && b.r.y >= -0.5 && b.r.x + b.r.w <= W + 0.5 && b.r.y + b.r.h <= H + 0.5, `${size}: ${b.e} inside the window (${JSON.stringify(b.r)})`);
  const leaves = boxes.filter((b) => !b.kids);
  for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
    assert.ok(!overlap(leaves[i].r, leaves[j].r), `${size}: ${leaves[i].e} ${JSON.stringify(leaves[i].r)} overlaps ${leaves[j].e} ${JSON.stringify(leaves[j].r)}`);
  }
}
// Nothing is cut: every text fits its own box (a note's words in its row, and the own sentence of a
// finding under a heading of those reads, are held to two lines on purpose: they are whole on the right),
// the words fit their box, and no label of a fact wraps.
const UNCUT = `const cut = (e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1;
  const notes = !!document.querySelector('.rv-by') || !['note', 'check'].includes((document.querySelector('.pg-groups .grp-row.chosen-band')?.dataset.row ?? 'note:').split(':')[0]);
  const out = [...document.querySelectorAll('.rv-name, .rv-sub, .rv-by, .rv-sentence, .rv-can, .rv-place-line, .rv-rows dd, .rv-rows dt, .pg-groups .grp-text, .pg-groups .grp-count, .pg-groups .grp-heading, .pg-top span, .page .frame-label, .rv-none, .rv-pale, .rv-part, .rv-words' + (notes ? '' : ', .rv-text'))].filter(cut).map((e) => e.className + ':' + e.textContent.slice(0, 30));
  for (const e of document.querySelectorAll('.rv-rows dt')) { const g = document.createRange(); g.selectNodeContents(e); if (g.getBoundingClientRect().height > 19) out.push('a label on two lines: ' + e.textContent); }
  return out;`;
// The middle list as drawn now: the parts' names and the rows on the page (in list order), each by
// its place down the list, with what a row holds and where.
const SEEN = `${rectJs} const box = document.querySelector('.rv-list'); const b = rect(box); const y = (e) => Math.round(rect(e).y - b.y + box.scrollTop);
  const row = (e) => { const sl = e.querySelector('.rv-slot'); const p = e.querySelector('.rv-pic'); const img = p?.querySelector('img'); const w = e.querySelector('.rv-line-words'); const t = e.querySelector('.rv-text'); const r = rect(e);
    return { i: Number(e.dataset.i), y: y(e), x: r.x, w: r.w, h: r.h, inView: r.y + r.h > b.y && r.y < b.y + b.h, at: e.querySelector('.rv-at')?.textContent ?? null, text: t.dataset.text, lines: [...t.children].map((c) => c.textContent.trim()), textH: rect(t).h, cut: 'cut' in t.dataset,
      order: [...e.children].map((c) => c.className), words: [...w.children].map((c) => c.className), wordsX: rect(w).x, slot: sl ? rect(sl) : null,
      pic: p ? { ...rect(p), still: p.dataset.still, r: parseFloat(p.style.getPropertyValue('--r')), file: img && img.complete && img.naturalWidth && p.childElementCount === 1 ? new URL(img.src).pathname : null, img: img ? rect(img) : null } : null }; };
  return { top: box.scrollTop, h: box.clientHeight, full: box.scrollHeight, parts: [...box.querySelectorAll('.rv-part')].map((e) => ({ y: y(e), text: e.textContent })), rows: [...box.querySelectorAll('.rv-line')].map(row).sort((a, c) => a.i - c.i) };`;
// The longest run of lines of text alike (one weight, size and ink) that start at one x and stand
// one under another, none further under the last than half its own height again (so with no
// picture, row or other text between them), the top line and the command row aside.
const RUNS = `${rectJs} const list = rect('.rv-list'); const lines = [];
  for (const e of document.querySelectorAll('.review-page *')) {
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || e.closest('.pg-top, .pg-commands')) continue;
    const own = rect(e); const inList = !!e.closest('.rv-list'); const g = document.createRange();
    for (const t of e.childNodes) {
      if (t.nodeType !== 3 || !t.textContent.trim()) continue;
      g.selectNodeContents(t);
      const tops = new Set();
      for (const q of g.getClientRects()) {
        // A line cut short with an ellipsis has two boxes at one height: it is one line.
        if (tops.has(Math.round(q.top))) continue;
        tops.add(Math.round(q.top));
        if (q.width < 1 || q.top < own.y - 1 || q.bottom > own.y + own.h + 1 || (inList && (q.bottom <= list.y || q.top >= list.y + list.h))) continue;
        lines.push({ x: Math.round(q.left), y: q.top, b: q.bottom, key: cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.color, text: t.textContent.trim().slice(0, 24) });
      }
    }
  }
  const cols = new Map();
  for (const l of lines) { if (!cols.has(l.x)) cols.set(l.x, []); cols.get(l.x).push(l); }
  const out = [];
  for (const [x, ls] of cols) { ls.sort((a, b) => a.y - b.y); let n = 0; let was = null; let most = { n: 0 }; for (const l of ls) { n = was && l.key === was.key && l.y - was.b <= 0.5 * (was.b - was.y) ? n + 1 : 1; was = l; if (n > most.n) most = { n, x, last: l.text }; } out.push(most); }
  return out;`;
const rowsJs = "return [...document.querySelectorAll('.pg-groups .grp-row:not(.grp-more)')].map((e) => [e.querySelector('.grp-text').textContent, Number(e.querySelector('.grp-count').textContent)]);";
const chosenJs = "const t = (s) => document.querySelector(s)?.textContent ?? null; return { name: t('.rv-name'), sub: t('.rv-sub'), by: t('.rv-by'), sentence: t('.rv-sentence'), rows: Object.fromEntries([...document.querySelectorAll('.rv-rows dd')].map((d) => [d.previousSibling.textContent, d.textContent])), i: document.querySelector('.rv-line.chosen')?.dataset.i, order: [...document.querySelector('.rv-words').children].map((e) => e.className) };";
const cmdsJs = "return [...document.querySelectorAll('.page .frame-command')].map((e) => e.dataset.command);";
// The picture once it is there and loaded; `none` when the chosen one has no picture.
const picJs = `${rectJs} const el = document.querySelector('.rv-large'); if (getComputedStyle(el).display === 'none') return { none: true, words: rect('.rv-words') };
  const img = el.querySelector('img'); if (!img || !img.complete || !img.naturalWidth || el.dataset.still !== 'ready' || el.querySelectorAll('img, video').length !== 1) return null;
  return { box: rect(el), img: rect(img), file: new URL(img.src).pathname, trim: img.dataset.trim ?? null, r: el.style.getPropertyValue('--r'), words: rect('.rv-words') };`;
const noPicJs = `${rectJs} return getComputedStyle(document.querySelector('.rv-large')).display === 'none' && document.querySelector('.rv-rows') ? { words: rect('.rv-words') } : null;`;
// The place of the large picture when no picture is of the chosen one's moment: empty, its words under it.
const emptyJs = `${rectJs} const el = document.querySelector('.rv-large'); return getComputedStyle(el).display !== 'none' && el.dataset.still === 'none' && !el.querySelector('img, video') ? { box: rect(el), fill: getComputedStyle(el).backgroundColor, words: rect('.rv-words') } : null;`;
const half = (t) => Math.round(t * 1000) / 1000;
// The reads about the cut and the footage that Review asks for.
const MORNING_READS = ['/api/board/edit-table', '/api/board/export-checks', '/api/board/flags', '/api/board/readback', '/api/board/shots', '/api/board/taste'];
const headsJs = "return [...document.querySelectorAll('.pg-groups .grp-strip')].map((g) => [g.querySelector('.grp-heading').textContent, g.querySelector('.grp-count')?.textContent ?? null]);";
// The rows' lines as drawn, by row; and whether the chosen row's lines each fit, in the strong weight.
const linesJs = "return { by: Object.fromEntries([...document.querySelectorAll('.rv-line')].map((e) => [e.dataset.i, [...e.querySelector('.rv-text').children].map((s) => s.textContent)])), fit: [...document.querySelectorAll('.rv-line.chosen .rv-text > span')].every((s) => s.scrollWidth <= s.clientWidth + 1 && getComputedStyle(s).fontWeight === '600') };";
// A row is drawn on the same lines whether it is the chosen one or not: the lines before and after
// Right moves the choice, row by row, and back with Left; each chosen row's lines fit in the strong
// weight, so it is never cut earlier than when it is not chosen.
async function keepsLines(p, why) {
  const a = await p.ev(linesJs);
  await p.key('right');
  const b = await p.ev(linesJs);
  await p.key('left');
  const shared = Object.keys(a.by).filter((i) => i in b.by);
  assert.ok(shared.length >= 2, `${why}: rows to compare`);
  for (const i of shared) assert.deepEqual(b.by[i], a.by[i], `${why}: row ${i} keeps its lines, chosen or not`);
  assert.ok(a.fit && b.fit, `${why}: the chosen row's lines fit in the strong weight`);
}

// The middle box as pictures: each picture's place, its one line, its picture, and the chosen mark.
const TILES = `${rectJs} const box = document.querySelector('.rv-list'); const b = rect(box);
  const tile = (e) => { const p = e.querySelector('.rv-pic'); const img = p.querySelector('img'); const r = rect(e); const at = e.querySelector('.rv-tile-at');
    return { i: Number(e.dataset.i), x: r.x - b.x, y: r.y - b.y + box.scrollTop, abs: r, w: r.w, inView: r.y < b.y + b.h && r.y + r.h > b.y, at: at.textContent, atBox: rect(at), atCss: [getComputedStyle(at).fontSize, getComputedStyle(at).color], lines: e.querySelectorAll('.rv-tile-at').length + e.querySelectorAll('.rv-text, .rv-at, p').length,
      pic: { ...rect(p), still: p.dataset.still, r: parseFloat(p.style.getPropertyValue('--r')), file: img && img.complete && img.naturalWidth && p.childElementCount === 1 ? new URL(img.src).pathname : null }, chosen: e.classList.contains('chosen') }; };
  const m = document.querySelector('.rv-list .rv-mark');
  return { grid: !!box.querySelector('.rv-tile'), box: rect(box), top: box.scrollTop, h: box.clientHeight, full: box.scrollHeight, rows: box.querySelectorAll('.rv-line').length, tiles: [...box.querySelectorAll('.rv-tile')].map(tile).sort((a, c) => a.i - c.i), mark: m ? rect(m) : null };`;
// The Breakdown's measures for its pictures (breakdown.js layoutOf and drawGrid), from the box's
// width: as many across as fit 64 wide and 12 apart, three to four; the picture's square side; a
// row: as high as its highest picture, 6, one line of 14, 12 to the next; one not seen yet is taken for a wide one.
const tileMeasures = (boxW) => { const w = boxW - 30; const cols = Math.min(4, Math.max(3, Math.floor((w + 12) / 76))); const cw = Math.floor((w - (cols - 1) * 12) / cols); return { cols, cw, wide: (cw * 9) / 16, under: 6 + 14 + 12 }; };
// The most pictures the box has room for before any has come, while each is taken for a wide one.
const mostIn = (tl) => { const { cols, wide, under } = tileMeasures(tl.box.w); return cols * (Math.ceil(tl.h / (wide + under)) + 1); };
// Room for n pictures: from the last row drawn on, those under it each between a wide one's height (not seen yet) and a square's.
const roomFor = (tl, n, why) => {
  const { cols, cw, wide, under } = tileMeasures(tl.box.w);
  const last = tl.tiles.at(-1);
  const more = Math.ceil(n / cols) - 1 - Math.floor(last.i / cols);
  const at = (high) => Math.max(tl.box.h, last.y + last.abs.h + 12 + more * (high + under) + 32 - 12);
  assert.ok(tl.full >= at(wide) - 1 && tl.full <= at(cw) + 1, `${why}: ${tl.full}, between ${at(wide)} and ${at(cw)}`);
};

// Pictures in the Breakdown's measures: each in its place, at its own shape inside its square
// with its foot on the row's line, ONE line under it in the label size, the chosen mark round
// the chosen one; no row beside them.
const tilesAre = (tl, w, size, why) => {
  const { cols, cw, under } = tileMeasures(tl.box.w);
  const rowOf = (x) => Math.floor(x.i / cols);
  // Where each row begins and how high its highest picture is; the first begins at the top, each next one under the last.
  const rows = new Map();
  for (const x of tl.tiles) { const r = rows.get(rowOf(x)) ?? { y: x.y, tall: 0 }; r.tall = Math.max(r.tall, x.pic.h); rows.set(rowOf(x), r); }
  for (const [r, { y }] of rows) if (!r) near(y, 8, `${size}: the first row at the top (${why})`, 0.6); else if (rows.has(r - 1)) near(y, rows.get(r - 1).y + rows.get(r - 1).tall + under, `${size}: row ${r} under the one before it (${why})`, 0.6);
  assert.deepEqual([cols, cw], w === 1380 ? [4, 95] : [3, 86], `${size}: as many across and as large as the Breakdown's (${why})`);
  assert.equal(tl.rows, 0, `${size}: no rows beside the pictures (${why})`);
  for (const x of tl.tiles) {
    near(x.x, 8 + (x.i % cols) * (cw + 12), `${size}: picture ${x.i} across (${why})`, 0.6);
    const { y, tall } = rows.get(rowOf(x));
    near(x.y, y, `${size}: picture ${x.i} down (${why})`, 0.6);
    near(x.w, cw, `${size}: picture ${x.i}'s place (${why})`, 0.6);
    assert.equal(x.lines, 1, `${size}: one line under picture ${x.i} (${why})`);
    assert.deepEqual(x.atCss, ['11px', x.chosen ? INKS[0] : INKS[1]], `${size}: its line in the label size (${why})`);
    assert.ok(x.atBox.h <= 15, `${size}: its line is one line (${why})`);
    near(x.atBox.y, x.abs.y + tall + 6, `${size}: its line 6 under the pictures (${why})`, 0.6);
    near(x.pic.y + x.pic.h, x.abs.y + tall, `${size}: picture ${x.i}'s foot on the row's line (${why})`, 0.6);
    near(x.pic.x + x.pic.w / 2, x.abs.x + cw / 2, `${size}: picture ${x.i} in the middle of its place (${why})`, 0.6);
    assert.ok(x.pic.w <= cw + 0.5 && x.pic.h <= cw + 0.5 && (Math.abs(x.pic.w - cw) < 0.6 || Math.abs(x.pic.h - cw) < 0.6), `${size}: picture ${x.i} as large as its square lets it (${why})`);
    near(x.pic.r, Math.min(0.35 * Math.min(x.pic.w, x.pic.h), 28), `${size}: picture ${x.i}'s corner (${why})`, 0.1);
  }
  const on = tl.tiles.find((x) => x.chosen);
  if (on) sameBox(tl.mark, { x: on.pic.x - 4, y: on.pic.y - 4, w: on.pic.w + 8, h: on.pic.h + 8 }, `${size}: the chosen mark round the chosen picture (${why})`);
};
// The pictures once every one in view has its still, or has none.
const tilesIn = async (p, size) => {
  let tl = null;
  for (let k = 0; k < 150; k++) {
    tl = await p.ev(TILES);
    if (tl.tiles.filter((x) => x.inView).every((x) => x.pic.still === 'none' || (x.pic.still === 'ready' && x.pic.file))) return tl;
    await pause(100);
  }
  throw new Error(`${size}: the pictures in view did not all load: ${JSON.stringify(tl.tiles.map((x) => [x.i, x.pic.still]))}`);
};

test('Review: what the checks found in the cut, the notes, and the film\'s picture at each', { skip, timeout: 600000 }, async (t) => {
  const chrome = await launchChrome();
  const servers = [];
  try {
    const L = await serveLibrary(madeLibrary());
    servers.push(L);
    for (const [w, hgt] of [[1380, 800], [1100, 700]]) {
      const size = `${w} by ${hgt}`;
      const sz = `${w}x${hgt}`;
      const m = madeReview();
      const d = await serveReview(m);
      servers.push(d);
      const expected = m.continuity;
      const partAsk = (id) => m.story.film.children.find((c) => c.id === id).preview.request.of;

      // The Library at this size, on its own made-up library: its frame, its three boxes with a wide
      // clip chosen and with an upright one, and its styles.
      const lib = await open(chrome, L.url, { width: w, height: hgt });
      await lib.wait("return document.querySelectorAll('.chapters .item').length >= 1");
      await lib.key('l');
      await lib.wait("return document.querySelector('.lib-large img') && document.querySelector('.lib-facts [data-row]')");
      const pickLib = async (upright) => {
        await lib.ev(`const up = (c) => { const r = c.querySelector('.lib-pic').getBoundingClientRect(); return r.height > r.width; }; [...document.querySelectorAll('.lib-cell')].find((c) => up(c) === ${upright}).click();`);
        await lib.wait(`const r = document.querySelector('.lib-large').getBoundingClientRect(); return (r.height > r.width) === ${upright} && document.querySelector('.lib-large img');`);
        return lib.ev(`${rectJs} return { large: rect('.lib-large'), words: rect('.lib-words') };`);
      };
      const libUp = await pickLib(true);
      const libWide = await pickLib(false);
      const libBox = await lib.ev(`${rectJs} ${cssJs} return { top: rect('.pg-top'), bar: rect('.page .frame-commands'), name: rect('.pg-top .frame-title'), views: rect('.pg-top .frame-views'), groups: rect('.pg-groups'), grid: rect('.lib-grid'),
        nameCss: css('.lib-clip-name', ['fontSize', 'fontWeight', 'lineHeight', 'color']), subCss: css('.lib-clip-sub', ['fontSize', 'lineHeight', 'color', 'marginTop']),
        groupCss: css('.pg-groups .grp-strip', ['fontSize', 'letterSpacing', 'textTransform', 'height']), rowCss: css('.pg-groups .grp-row', ['fontSize', 'lineHeight', 'height']) };`);
      await lib.close();

      const p = await open(chrome, `${d.url}review-test.html`, { width: w, height: hgt });
      await p.wait("return document.querySelectorAll('.rv-line').length >= 1");
      // No state shows more than four commands and the way out.
      const commands = async (want, why) => {
        const got = await p.ev(cmdsJs);
        assert.deepEqual(got, want, `${size}: ${why}`);
        assert.ok(!got.includes('back') && got.length <= 4, `${size}: at most four commands, no Esc FILM (${why})`);
      };
      // The picture of the chosen one, loaded: the still of the clip it should be of, and where it sits.
      const picture = async (clip, why) => {
        const pic = await p.wait(picJs);
        const shape = shapeOf(clip);
        assert.ok(!pic.none, `${size}: a picture (${why})`);
        assert.equal(pic.file, fileOf(clip), `${size}: the picture of the clip it should be (${why})`);
        const [, , iw, ih] = SHAPES[shape];
        near(pic.box.w / pic.box.h, iw / ih, `${size}: the picture at its own shape (${why})`, 0.01);
        sameBox(pic.img, pic.box, `${size}: the picture fills its squircle (${why})`);
        assert.equal(pic.r, `${Math.min(0.35 * Math.min(pic.box.w, pic.box.h), 28)}px`, `${size}: the corner of a picture, 0.35 of its shorter side and at most 28 (${why})`);
        near(pic.box.x, libWide.large.x, `${size}: the picture starts at the right box's left (${why})`);
        near(pic.box.y, libWide.large.y, `${size}: the picture at the top of the right box (${why})`);
        assert.ok(pic.box.x + pic.box.w <= libWide.large.x + libWide.large.w + 0.6, `${size}: the picture inside the right box (${why})`);
        if (iw < ih) {
          assert.ok(pic.box.w <= 0.5 * libWide.large.w - 32 + 0.6, `${size}: an upright picture at most half the right box (${why})`);
          near(pic.words.x, pic.box.x + pic.box.w + 32, `${size}: its words beside it (${why})`);
          near(pic.words.y, pic.box.y, `${size}: its words from the top (${why})`);
        } else {
          near(pic.words.x, pic.box.x, `${size}: the words under the picture's left edge (${why})`);
          near(pic.words.y, pic.box.y + pic.box.h + 24, `${size}: the words 24 under the picture (${why})`);
        }
        assert.equal(shape === 'barred', !!pic.trim, `${size}: black bars cut off, and only where there are bars (${why})`);
        return pic;
      };
      // The stills the daemon answered, each as its ask; how often one was; the clip a part shows.
      const asks = () => d.stillAsks.map((x) => JSON.stringify(x));
      const sent = (of) => asks().filter((k) => k === JSON.stringify(of)).length;
      // The film at a time in it, two or three frames long, and the clip it shows there.
      const r6 = (x) => Math.round(x * 1e6) / 1e6;
      const filmFrame = (s) => ({ asset: FILM, in: s, out: r6(s + 0.1) });
      // Half a second of the clip a pin names, from the time inside it, never past what the film uses.
      const clipAt = (pin) => { const b = Math.min(half(half(pin.source_s) + 0.5), pin.clip.out_s); return { asset: pin.clip.asset, in: Math.min(half(pin.source_s), half(b - 0.5)), out: b }; };
      // The middle list once every row in view has its picture loaded, or has none.
      const rowsReady = async (page = p) => {
        let s = null;
        for (let k = 0; k < 150; k++) {
          s = await page.ev(SEEN);
          if (s.rows.filter((r) => r.inView).every((r) => !r.pic || r.pic.still === 'none' || (r.pic.still === 'ready' && r.pic.file))) return s;
          await pause(100);
        }
        throw new Error(`${size}: the pictures of the rows in view did not all load: ${JSON.stringify(s.rows.filter((r) => r.inView).map((r) => [r.i, r.pic?.still, r.pic?.file]))}`);
      };
      // A row: 56 high; a small picture in its slot at the row's left, then its time over what was
      // found, two lines at most; a slot with no picture stays, empty.
      const rowGood = (r, why) => {
        assert.equal(r.h, 56, `${size}: a row as high as the Library's row of a search result (${why}, row ${r.i})`);
        assert.deepEqual(r.words, ['rv-at', 'rv-text'], `${size}: the time, then what was found (${why}, row ${r.i})`);
        assert.ok(r.textH <= 36.5, `${size}: two lines at most (${why}, row ${r.i}: ${r.textH})`);
        assert.deepEqual(r.order, ['rv-slot', 'rv-line-words'], `${size}: the picture, then the words (${why}, row ${r.i})`);
        // The row reaches 8 before its slot for its band.
        assert.deepEqual([r.slot.x, r.slot.w, r.slot.h], [r.x + 8, 64, 48], `${size}: the picture's slot at the row's left, 64 by 48 (${why}, row ${r.i})`);
        near(r.wordsX, r.x + 8 + 64 + 12, `${size}: the words 12 after the slot (${why}, row ${r.i})`);
        assert.ok(r.pic.x >= r.slot.x - 0.1 && r.pic.x + r.pic.w <= r.slot.x + 64.1 && r.pic.y >= r.slot.y - 0.1 && r.pic.y + r.pic.h <= r.slot.y + 48.1, `${size}: the picture inside its slot (${why}, row ${r.i})`);
      };
      // A row's small picture, loaded: the still of the clip it should be of, at that clip's shape as
      // the Library sizes a result's picture (48 high, at most the slot wide), in a squircle.
      const small = (r, clip, why) => {
        assert.equal(r.pic?.file, fileOf(clip), `${size}: the row's picture of the clip it should be (${why}, row ${r.i})`);
        const [, , iw, ih] = SHAPES[shapeOf(clip)];
        // Wide or square, as wide as it may be (the slot, or 48 high); upright, 48 high. Where bars
        // were cut off a still, its shape is the one found in the picture, near the clip's own.
        if (iw >= ih) near(r.pic.w, Math.min(64, (48 * iw) / ih), `${size}: a small picture's width (${why}, row ${r.i})`, 0.2);
        else near(r.pic.h, 48, `${size}: an upright small picture's height (${why}, row ${r.i})`, 0.2);
        near(r.pic.w / r.pic.h, iw / ih, `${size}: a small picture at its clip's shape (${why}, row ${r.i})`, 0.02);
        near(r.pic.r, 0.35 * Math.min(r.pic.w, r.pic.h), `${size}: a small picture's corner, 0.35 of its shorter side (${why}, row ${r.i})`, 0.1);
        sameBox(r.pic.img, r.pic, `${size}: the small picture fills its squircle (${why}, row ${r.i})`);
      };
      // A row whose moment no picture is of: its slot empty, the room of a wide one.
      const none = (r, why) => assert.deepEqual([r.pic?.still, r.pic?.file, Math.round(r.pic?.w), Math.round(r.pic?.h)], ['none', null, 64, 36], `${size}: an empty place of a wide picture (${why}, row ${r.i})`);
      // Every row and part's name of the list, by scrolling through it, each row under its part.
      const allLines = async () => {
        const parts = new Map();
        const rows = new Map();
        const to = async (y) => { await p.ev(`document.querySelector('.rv-list').scrollTop = ${y};`); await pause(80); };
        await to(0);
        for (;;) {
          const s = await p.ev(SEEN);
          for (const x of s.parts) parts.set(x.y, x.text);
          for (const x of s.rows) rows.set(x.i, x);
          if (s.top + s.h >= s.full - 1) break;
          await to(s.top + s.h - 64);
        }
        await to(0);
        const heads = [...parts].sort((a, b) => a[0] - b[0]);
        return { parts: heads.map((x) => x[1]), rows: [...rows.values()].sort((a, b) => a.i - b.i).map((r) => ({ ...r, part: heads.filter(([y]) => y < r.y).at(-1)?.[1] ?? null })) };
      };
      // The longest run of like lines in one column, for the left, the middle and the right box.
      const runs = { left: { n: 0 }, middle: { n: 0 }, right: { n: 0 } };
      const good = async (why) => {
        await rowsReady();
        noOverlap(await p.ev(TEXTS), w, hgt, `${size} ${why}`);
        assert.deepEqual(await p.ev(UNCUT), [], `${size}: nothing cut (${why})`);
        assert.ok((await p.ev("return document.querySelectorAll('.rv-rows dd').length;")) <= 8, `${size}: at most eight facts (${why})`);
        for (const r of await p.ev(RUNS)) {
          const box = r.x < libBox.grid.x ? 'left' : r.x < libWide.large.x ? 'middle' : 'right';
          if (r.n > runs[box].n) runs[box] = { ...r, why };
          assert.ok(r.n <= 10, `${size}: no more than ten lines alike stand together in a column (${why}: ${r.n} at x ${r.x}, the last "${r.last}")`);
        }
      };

      // At rest: his own open note, on a clip, so the picture is that clip at the time inside it.
      const openNotes = m.notes.filter((n) => n.status === 'open').sort((a, b) => a.pin.film_s - b.pin.film_s);
      let pic = await picture(openNotes[0].pin.clip.asset, 'the note on a clip');
      let seen = await rowsReady();
      await p.shot(`${sz}-01-rest-notes`);
      assert.deepEqual(asks().sort(), [clipAt(openNotes[0].pin), filmFrame(openNotes[1].pin.film_s)].map((x) => JSON.stringify(x)).sort(), `${size}: the stills asked at rest: the clip at the chosen note's own time, and the film at the other note's`);
      // The two rows: each a small picture, its time, its words; the second shows the film there.
      assert.equal(seen.rows.length, 2);
      seen.rows.forEach((r) => rowGood(r, 'the open notes'));
      small(seen.rows[0], openNotes[0].pin.clip.asset, 'the note on a clip');
      small(seen.rows[1], m.filmAt(openNotes[1].pin.film_s), 'the note on a part');
      assert.equal(seen.rows[1].y - seen.rows[0].y, 56 + 8 + 10 + 22, `${size}: a part's name between two rows: 22 high, 10 clear above it`);
      const rowCss = await p.ev(`${cssJs} return { line: css('.rv-line', ['height', 'columnGap']), slot: css('.rv-slot', ['height']), at: css('.rv-line .rv-at', ['fontSize', 'color']), text: css('.rv-line:not(.chosen) .rv-text', ['fontSize', 'color', 'fontWeight']), on: css('.rv-line.chosen .rv-text', ['fontSize', 'color', 'fontWeight']), part: css('.rv-part', ['fontSize', 'color', 'textTransform']) };`);
      assert.deepEqual({ height: rowCss.line.height, gap: rowCss.line.columnGap, slot: rowCss.slot.height }, { height: '56px', gap: '12px', slot: '48px' }, `${size}: a row's measures`);
      assert.deepEqual(rowCss.at, { fontSize: '11px', color: INKS[2] }, `${size}: a row's time in the label size, grey`);
      assert.deepEqual(rowCss.text, { fontSize: '13px', color: INKS[0], fontWeight: '400' }, `${size}: what was found in the text size, ink`);
      assert.deepEqual(rowCss.on, { fontSize: '13px', color: INKS[0], fontWeight: '600' }, `${size}: the chosen row in the strong weight`);
      assert.deepEqual(rowCss.part, { fontSize: '11px', color: INKS[2], textTransform: 'uppercase' }, `${size}: a part's name as a heading: label, capitals, grey`);

      // The frame and the three boxes: exactly where the Library has them.
      const mine = await p.ev(`${rectJs} return { top: rect('.pg-top'), bar: rect('.page .frame-commands'), name: rect('.pg-top .frame-title'), views: rect('.pg-top .frame-views'), groups: rect('.pg-groups'), list: rect('.rv-list'), line: rect('.rv-line') };`);
      assert.deepEqual(mine.top, libBox.top, `${size}: the top line where the Library's is`);
      assert.deepEqual(mine.views, libBox.views, `${size}: the row of views where the Library's is`);
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.pg-top .frame-view')].map((e) => e.textContent + (e.classList.contains('here') ? ' (here)' : ''));"), ['Story', 'Film (here)', 'Footage', 'Settings'], `${size}: the row of views, FILM the one he is in`);
      assert.equal(mine.bar.x + mine.bar.w, libBox.bar.x + libBox.bar.w, `${size}: the command row ends where the Library's does`);
      assert.equal(mine.bar.y, libBox.bar.y, `${size}: the command row at the Library's height`);
      assert.equal(mine.bar.h, libBox.bar.h);
      assert.equal(mine.name.y, libBox.name.y, `${size}: the film's name on the line the Library's is on`);
      assert.equal(mine.groups.x, libBox.groups.x, `${size}: the left list where the Library's is`);
      assert.equal(mine.groups.w, libBox.groups.w, `${size}: the left list as wide as the Library's`);
      assert.equal(mine.list.x, libBox.grid.x, `${size}: the middle box where the Library's is`);
      assert.equal(mine.list.w, libBox.grid.w, `${size}: the middle box as wide as the Library's`);
      // A line reaches 8 before and after its words for the chosen row's band.
      assert.equal(mine.line.x + 8, libBox.grid.x + 8, `${size}: the lines' words start 8 inside it, as the Library's pictures do`);
      assert.equal(mine.line.w - 16, libBox.grid.w - 30, `${size}: the lines leave the scroll bar's room`);
      sameBox(pic.box, libWide.large, `${size}: a wide picture in the Library's own box`);
      near(pic.words.x, libWide.words.x, `${size}: the words where the Library's are`);
      near(pic.words.y, libWide.words.y, `${size}: the words at the Library's height`);
      near(pic.words.w, libWide.words.w, `${size}: the words as wide as the Library's`);
      if (w === 1380) assert.deepEqual([mine.groups.x, mine.groups.x + mine.groups.w, mine.line.x + 8, Math.round(pic.box.x), Math.round(pic.box.x + pic.box.w), pic.box.y], [35, 223, 239, 710, 1345, 60], 'the boxes at 1380 by 800, 12 beside the list for its scroll bar');

      // The top line: the film's name alone. What was found is counted under its headings on the left.
      const total = expected.findings.length + expected.gaps.length + expected.beat_sync.off_beat_cuts.length;
      assert.equal(total, COUNTS.findings);
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.pg-top span')].map((e) => e.textContent);"), ['A made-up trip', ''], `${size}: the top line, the film's name`);
      // This daemon is older than the newer reads: each was asked once and is not there, so
      // the view is as it was, with no heading but NOTES and CHECKS and nothing said about it.
      assert.deepEqual([...d.missing].sort(), MORNING_READS, `${size}: each of those reads asked once`);
      assert.deepEqual((await p.ev(headsJs)).map((x) => x[0]), ['Notes', 'Checks'], `${size}: no heading for a read the daemon does not have`);

      // NOTES open, its rows and counts; the open notes listed, each a row under its part's name.
      assert.deepEqual(await p.ev(rowsJs), [['Open', COUNTS.openNotes], ['Answered', COUNTS.answeredNotes], ['Verified', COUNTS.verifiedNotes]], `${size}: the notes rows`);
      let ls = (await allLines()).rows;
      assert.deepEqual(ls.map((l) => [l.at, l.part]), openNotes.map((n) => [time(n.pin.film_s), n.pin.part.name]), `${size}: the open notes in film order, each under its part`);
      assert.deepEqual(ls.map((l) => l.text), openNotes.map((n) => n.text), `${size}: each note's own words in its row`);
      // A note: who and when on one line, its whole words under that, then its facts.
      let c = await p.ev(chosenJs);
      assert.deepEqual(c.order, ['rv-by', 'rv-sentence', 'rv-rows'], `${size}: who and when, the words, the facts`);
      assert.match(c.by, /^You, 1[67] Dec, \d\d:\d\d$/, `${size}: the owner's note said as his, with when`);
      assert.equal(c.sentence, openNotes[0].text, `${size}: the note's whole words`);
      assert.deepEqual(c.rows, { Where: time(openNotes[0].pin.film_s), Part: openNotes[0].pin.part.name, State: 'Open' });
      const note = await p.ev(`${rectJs} ${cssJs} return { by: rect('.rv-by'), words: rect('.rv-sentence'), byCss: css('.rv-by', ['fontSize', 'color']), wordsCss: css('.rv-sentence', ['fontSize', 'color']) };`);
      assert.ok(note.by.h <= 15 && note.by.y + note.by.h <= note.words.y, `${size}: who and when on one line above the words`);
      assert.deepEqual(note.byCss, { fontSize: '11px', color: INKS[2] }, `${size}: who and when in the label size, grey`);
      assert.deepEqual(note.wordsCss, { fontSize: '13px', color: INKS[0] }, `${size}: the words in the text size, ink`);
      await commands(['groups', 'goto', 'answered', 'verify'], 'an open note');
      await good('at rest');
      // No lane names, ids or tool names anywhere.
      assert.doesNotMatch(await p.ev("return document.querySelector('.review-page').textContent;"), /film-v4|\bt1\d\b|\bsc\d\b|a[0-9a-f]{16}|LUFS|note_status|continuity/, `${size}: no ids or tool words`);

      await keepsLines(p, `${size}: the open notes`);
      // Right, though not listed for a note: the critic's note of 240 characters, on a part alone, so
      // the picture is the frame of the film at its time, and never the part's first.
      await p.key('right');
      pic = await picture(m.filmAt(openNotes[1].pin.film_s), 'the note on a part');
      assert.equal(sent(filmFrame(openNotes[1].pin.film_s)), 1, `${size}: the film at the note's time, asked once for its row and its large picture`);
      assert.equal(sent(partAsk(openNotes[1].pin.part.id)), 0, `${size}: the part's first picture is not asked for beside another time`);
      c = await p.ev(chosenJs);
      assert.equal(c.sentence.length, COUNTS.longestNote);
      assert.equal(c.sentence, openNotes[1].text, `${size}: the longest note whole`);
      assert.match(c.by, /^cut0 critic, 1[78] Dec, \d\d:\d\d$/);
      assert.ok(await p.ev("const e = document.querySelector('.rv-line.chosen .rv-text'); return 'cut' in e.dataset && e.children.length === 2 && e.lastChild.textContent.endsWith('\u2026') && e.getBoundingClientRect().height <= 36.5;"), `${size}: in its row its words are held to two lines`);
      await p.shot(`${sz}-02-note-240-film-frame`);
      await good('the longest note');
      await p.key('left');

      // CHECKS: one row per check with findings, its count as the read has it; the rest one line.
      await p.ev("document.querySelector('.pg-groups .grp-strip[data-section=checks]').click();");
      await pause(150);
      const want = [['Cuts off the beat', expected.beat_sync.off_beat_cuts.length], ['Level jumps', expected.counts.join_level_jump], ['Cut mid-word', expected.counts.mid_word_cut], ['Music over speech', expected.counts.unducked_music], ['Gaps', expected.gaps.length],
        ['Music cut mid-phrase', expected.counts.song_mid_phrase_cut], ['Cut before the payoff', expected.counts.clipped_before_payoff], ['Footage used twice', expected.counts.duplicate_footage], ['Same moment twice', expected.counts.adjacent_same_moment], ['Camera jump', expected.counts.camera_clash]];
      assert.deepEqual(await p.ev(rowsJs), want.slice(0, 8), `${size}: the check rows at rest, the eight that found the most`);
      { const heads = await p.ev("return [...document.querySelectorAll('.pg-groups .grp-strip')].map((g) => { const c = g.querySelector('.grp-count'); return [g.dataset.section, c?.textContent ?? null, c ? getComputedStyle(c).fontSize : null, c ? Math.round(g.getBoundingClientRect().right - c.getBoundingClientRect().right) : null]; });");
        assert.deepEqual(heads.map((x) => [x[0], /^\d+$/.test(x[1] ?? ''), x[2], x[3]]), [['notes', true, '11px', 8], ['checks', true, '11px', 8]], `${size}: NOTES folded and CHECKS open, each with its count at its right, 8 in as a row's`);
        assert.deepEqual(heads.map((x) => x[1]), [String(COUNTS.notes), String(COUNTS.findings)], `${size}: each the sum of its rows`); }
      assert.equal(await p.ev("return document.querySelector('.pg-groups .grp-more:not(.rv-nothing)').textContent;"), `and ${want.length - 8} more`, `${size}: the rest folded into one row with their count`);
      assert.deepEqual(want.map((x) => x[1]), [COUNTS.offBeat, COUNTS.levelJumps, COUNTS.midWord, COUNTS.overSpeech, COUNTS.gaps, COUNTS.midPhrase, COUNTS.payoff, COUNTS.usedTwice, COUNTS.sameMoment, COUNTS.camera]);
      assert.equal(await p.ev("return document.querySelector('.rv-nothing').textContent;"), `${COUNTS.nothing} checks found nothing`, `${size}: the checks that found nothing, counted`);
      await p.ev("document.querySelector('.rv-nothing').click();");
      await pause(150);
      assert.equal(await p.ev("return document.querySelectorAll('.rv-none').length;"), COUNTS.nothing, `${size}: unfolded, each named`);
      assert.ok(await p.ev("return [...document.querySelectorAll('.rv-none')].every((e) => !/_/.test(e.textContent));"), `${size}: in film words`);
      await p.shot(`${sz}-03-checks-unfolded`);
      await good('the checks unfolded');
      await p.ev("document.querySelector('.rv-nothing').click();");

      // Cuts off the beat: what each says is the same but for a number, so they are pictures, the time
      // under each, and the sentence is said once, on the right. A cut names the clips it joins and no
      // time inside them, so its picture is the frame of the film there; where the film's own preview
      // ends before that time, none. Stills are asked for the pictures in view and no other.
      const pickCheck = async (kind) => { await p.ev(`document.querySelector('.pg-groups .grp-row[data-row="check:${kind}"]').click();`); await pause(200); };
      const tile = (x, clip, why) => assert.equal(x.pic.file, clip ? fileOf(clip) : null, `${size}: the picture of the clip it should be (${why}, ${x.i})`);
      const tiles = async (why, n) => {
        const tl = await tilesIn(p, size);
        assert.ok(tl.grid, `${size}: pictures, for a row would say the same of each (${why})`);
        tilesAre(tl, w, size, why);
        roomFor(tl, n, `${size}: room for all ${n} (${why})`);
        return tl.tiles;
      };
      await pickCheck('off_beat_cuts');
      const offs = expected.beat_sync.off_beat_cuts.slice().sort((a, b) => a.film_at_s - b.film_at_s);
      const offAsk = (x) => (x.scene === 'sc2' ? { ...partAsk('sc2'), in: r6(x.film_at_s - 150), out: r6(r6(x.film_at_s - 150) + 0.1) } : filmFrame(x.film_at_s));
      const offAsked = () => offs.map((x, i) => (sent(offAsk(x)) ? i : -1)).filter((i) => i >= 0);
      pic = await picture(m.filmAt(offs[0].film_at_s), 'a cut off the beat');
      assert.equal(sent(offAsk(offs[0])), 1, `${size}: the film where the cut is`);
      let tl = await tiles('off beat', COUNTS.offBeat);
      assert.ok(tl.length >= 12, `${size}: the pictures in view (${tl.length})`);
      assert.deepEqual(offAsked().slice(0, tl.length), tl.map((x) => x.i), `${size}: stills asked for the pictures in view`);
      assert.ok(offAsked().length <= mostIn(await p.ev(TILES)), `${size}: and for no more than the box has room for (${offAsked().length})`);
      for (const x of tl) { assert.equal(x.at, time(offs[x.i].film_at_s)); tile(x, m.shows(offAsk(offs[x.i])), 'a cut off the beat'); }
      c = await p.ev(chosenJs);
      assert.deepEqual(c.order, ['rv-name', 'rv-sub', 'rv-sentence', 'rv-can', 'rv-rows'], `${size}: the name, which of how many, what it is, what can be done, the facts`);
      assert.equal(c.name, 'Cuts off the beat');
      assert.equal(c.sub, `1 of ${COUNTS.offBeat}`);
      { const n = Math.abs(offs[0].offset_frames); const early = offs[0].offset_frames < 0;
        assert.equal(c.sentence, `This cut comes ${n} frames ${early ? 'before' : 'after'} the beat.`, `${size}: what was found, in one sentence`);
        assert.equal(await p.ev("return document.querySelector('.rv-can').textContent;"), `Move the cut ${n} frames ${early ? 'later' : 'earlier'}.`, `${size}: and what can be done`); }
      assert.deepEqual(c.rows, { Where: time(offs[0].film_at_s), Part: offs[0].scene_name, 'In the film': `${expected.beat_sync.aligned} of ${COUNTS.cuts} cuts on the beat` });
      await commands(['groups', 'play', 'goto', 'fine'], 'a finding');
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.page .frame-command')].map((e) => e.textContent);"), ['↑↓Groups', 'SpacePlay', 'ReturnGo to', 'FFine as it is'], `${size}: the commands in the order of every view: the groups, the chosen one's own`);
      await p.shot(`${sz}-04-off-beat`);
      await good('off beat');
      // The name and the facts in the Library's own styles, and the two lists in its row styles.
      const styles = await p.ev(`${cssJs} return { nameCss: css('.rv-name', ['fontSize', 'fontWeight', 'lineHeight', 'color']), subCss: css('.rv-sub', ['fontSize', 'lineHeight', 'color', 'marginTop']),
        groupCss: css('.pg-groups .grp-strip', ['fontSize', 'letterSpacing', 'textTransform', 'height']), rowCss: css('.pg-groups .grp-row', ['fontSize', 'lineHeight', 'height']) };`);
      for (const k of ['nameCss', 'subCss', 'groupCss', 'rowCss']) assert.deepEqual(styles[k], libBox[k], `${size}: ${k} as the Library's`);
      // One type scale: the two sizes, the three weights and the three inks of the sheet, no other.
      const scale = await p.ev("const own = [...document.querySelectorAll('.review-page *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())); const set = (list, k) => [...new Set(list.map((e) => getComputedStyle(e)[k]))].sort(); return { sizes: set(own, 'fontSize'), weights: set(own, 'fontWeight'), colours: set(own.filter((e) => /(^| )rv-/.test(e.className)), 'color') };");
      assert.deepEqual(scale.sizes, ['11px', '13px'], `${size}: the two text sizes`);
      assert.ok(scale.weights.every((x) => ['400', '500', '600'].includes(x)), `${size}: the weights of the sheet (${scale.weights})`);
      assert.ok(scale.colours.every((x) => INKS.includes(x)), `${size}: the three inks (${scale.colours})`);

      // Right walks the pictures and the box scrolls; Left comes back. Stills are asked for those that come
      // into view, never for one further down, one call at a time and at most 24 in it.
      for (let k = 0; k < 40; k++) await p.key('right', 15);
      await pause(200);
      assert.equal((await p.ev(chosenJs)).sub, `41 of ${COUNTS.offBeat}`, `${size}: Right moves through the findings`);
      assert.ok(await p.ev("return document.querySelector('.rv-list').scrollTop > 0;"), `${size}: the box scrolled`);
      assert.ok(await p.ev(`${rectJs} const l = rect('.rv-tile.chosen'); const b = rect('.rv-list'); return l.y >= b.y && l.y + l.h <= b.y + b.h;`), `${size}: the chosen picture in view`);
      await picture(m.filmAt(offs[40].film_at_s), 'the fortieth cut');
      assert.equal(sent(offAsk(offs[40])), 1);
      tl = await tiles('off beat, scrolled', COUNTS.offBeat);
      for (const x of tl) tile(x, m.shows(offAsk(offs[x.i])), 'a cut off the beat, scrolled to');
      assert.ok(Math.max(...offAsked()) < Math.max(...tl.map((x) => x.i)) + mostIn(await p.ev(TILES)) / 2, `${size}: no still asked for a picture further down than there is room for`);
      assert.ok(offAsked().length < COUNTS.offBeat, `${size}: not every still asked (${offAsked().length} of ${COUNTS.offBeat})`);
      assert.ok(d.stillCalls.every((k) => k >= 1 && k <= 24), `${size}: at most 24 stills in a call (${d.stillCalls})`);
      assert.equal(d.most(), 1, `${size}: one call for stills at a time`);
      await p.shot(`${sz}-05-off-beat-scrolled`);
      await good('off beat, scrolled');
      await p.key('left');
      assert.equal((await p.ev(chosenJs)).sub, `40 of ${COUNTS.offBeat}`, `${size}: Left moves back`);
      // Return: the place in the film, for the player.
      await p.key('enter');
      assert.deepEqual(await p.ev('return window.gotos.at(-1);'), { part: { id: offs[39].scene, name: offs[39].scene_name }, film_s: offs[39].film_at_s }, `${size}: Return gives the part and the place`);

      // Down: the next check. A level jump is pinned to the clip that ends at the join, on its last
      // frame, so the picture is the last half second the film uses of it; this one is upright, and
      // sits exactly as the Library's upright picture does.
      const firstOf = (check) => expected.findings.filter((f) => f.check === check).sort((a, b) => a.pin.film_s - b.pin.film_s);
      const can = () => p.ev("return document.querySelector('.rv-can').textContent;");
      await p.key('down', 200);
      let fs1 = firstOf('join_level_jump');
      assert.equal(shapeOf(fs1[0].pin.clip.asset), 'upright');
      pic = await picture(fs1[0].pin.clip.asset, 'a level jump');
      assert.equal(sent({ asset: fs1[0].pin.clip.asset, in: fs1[0].pin.clip.out_s - 0.5, out: fs1[0].pin.clip.out_s }), 1, `${size}: the last half second the film uses of the clip`);
      for (const x of await tiles('level jumps', COUNTS.levelJumps)) { tile(x, fs1[x.i].pin.clip.asset, 'a level jump'); assert.equal(sent(clipAt(fs1[x.i].pin)), 1, `${size}: picture ${x.i}'s clip at its own time, asked once`); }
      sameBox(pic.box, libUp.large, `${size}: an upright picture in the Library's own box`);
      near(pic.words.x, libUp.words.x, `${size}: its words where the Library's are`);
      near(pic.words.y, libUp.words.y, `${size}: its words at the Library's height`);
      c = await p.ev(chosenJs);
      assert.equal(c.name, 'Level jumps', `${size}: Down moves to the next check`);
      assert.match(c.sentence, /^The sound (drops|rises) by \d+ dB from one clip to the next\.$/);
      assert.deepEqual([Object.keys(c.rows), await can()], [['Where', 'Part'], 'Bring the two closer in level, or let the sound of one fade into the other.'], `${size}: nothing said twice`);
      await p.shot(`${sz}-06-level-jump-upright`);
      await good('a level jump');
      // A song that meets another, and a part that meets the next, each in its own words.
      const told = [];
      for (let k = 0; k < COUNTS.levelJumps; k++) { told.push((await p.ev(chosenJs)).sentence); await p.key('right', 30); }
      assert.ok(told.some((x) => / one part to the next\.$/.test(x)) && told.filter((x) => / one song to the next\.$/.test(x)).length === 1, `${size}: the kind of join in the sentence`);

      // A cut mid-word, on an upright clip that comes inside black bars: the bars are cut off.
      await p.key('down', 200);
      fs1 = firstOf('mid_word_cut');
      assert.equal(shapeOf(fs1[0].pin.clip.asset), 'barred');
      pic = await picture(fs1[0].pin.clip.asset, 'a cut mid-word');
      assert.equal(sent(clipAt(fs1[0].pin)), 1, `${size}: the clip at the time inside it`);
      tile((await tiles('cuts mid-word', COUNTS.midWord))[0], fs1[0].pin.clip.asset, 'a cut mid-word');
      assert.deepEqual([(await p.ev(chosenJs)).sentence, await can()], ['The sound starts in the middle of a word.', 'Start the shot earlier, before the word.']);
      await p.shot(`${sz}-07-mid-word-barred`);
      await good('a cut mid-word');
      // The next ends on the last frame of its whole clip: its last half second is asked, not past it.
      await p.key('right');
      await picture(fs1[1].pin.clip.asset, 'a cut on a clip\'s last frame');
      const len = lengthOf(fs1[1].pin.clip.asset);
      assert.equal(fs1[1].pin.source_s, len);
      assert.equal(sent({ asset: fs1[1].pin.clip.asset, in: len - 0.5, out: len }), 1, `${size}: never past the clip's end`);
      assert.equal((await p.ev(chosenJs)).sentence, 'The sound ends in the middle of a word.');

      const says = async (name, sentence, what) => {
        await p.key('down', 200);
        await p.wait(picJs);
        c = await p.ev(chosenJs);
        assert.deepEqual([c.name, c.sentence, await can()], [name, sentence, what], `${size}: ${name}`);
        await good(name);
      };
      await says('Music over speech', 'The music stays loud over 2.5 s of speech.', 'Turn the music down while someone speaks.');

      // Gaps. The first is pinned to the square clip that ends where it starts.
      const gaps = expected.gaps;
      assert.deepEqual([0, 2, 3].map((k) => shapeOf(gaps[k].pin.clip.asset)), ['square', 'verywide', 'barred']);
      await says('Gaps', 'Nothing plays here for 0.2 s, and the picture is black.', 'Let the shot before it run on, or take the gap out.');
      pic = await picture(gaps[0].pin.clip.asset, 'a gap after a square clip');
      // The five, all in view: a square clip, an empty place for the gap that names no clip (the film
      // shows nothing there), a very wide clip, an upright one out of its bars, and an empty place for
      // the last.
      tl = await tiles('gaps', 5);
      [0, 1, 2, 3, 4].forEach((i) => tile(tl[i], [1, 4].includes(i) ? null : gaps[i].pin.clip.asset, 'a gap'));
      assert.equal(sent(filmFrame(gaps[4].film_in_s)), 1, `${size}: the film was asked for at the last gap, and shows nothing there`);
      await p.shot(`${sz}-08-gap-square`);
      // The second names no clip and the film shows nothing there: an empty place in the Library's
      // own box for a wide picture, the words under it, where they stand while one is on its way.
      const bareBox = async (why) => {
        const e = await p.wait(emptyJs);
        sameBox(e.box, libWide.large, `${size}: the empty place in the Library's box (${why})`);
        assert.equal(e.fill, 'rgb(234, 235, 235)', `${size}: in the tone of a picture not there (${why})`);
        near(e.words.y, e.box.y + e.box.h + 24, `${size}: the words 24 under it (${why})`);
      };
      await p.key('right');
      await bareBox('a gap with no clip');
      assert.equal(sent(partAsk(gaps[1].pin.part.id)), 0, `${size}: the part's first picture is not asked for`);
      await p.shot(`${sz}-09-gap-nothing-there`);
      // The third, after a very wide clip.
      await p.key('right');
      pic = await picture(gaps[2].pin.clip.asset, 'a gap after a very wide clip');
      near(pic.box.w, libWide.large.w, `${size}: a very wide picture as wide as the right box`);
      await p.shot(`${sz}-10-gap-very-wide`);
      await good('a gap, very wide');
      await p.key('right');
      await picture(gaps[3].pin.clip.asset, 'a gap after an upright clip in bars');
      // The last names no clip either.
      await p.key('right');
      await bareBox('the last gap');
      assert.equal((await p.ev(chosenJs)).rows.Part, 'Going home');
      await p.shot(`${sz}-11-gap-no-picture`);
      await good('a gap, no picture');

      await says('Music cut mid-phrase', 'The music starts in the middle of a phrase.', 'Start it at the beginning of a phrase, or fade it in.');
      await says('Cut before the payoff', 'The shot ends 1.5 s before its moment is over.', 'Let it run 1.5 s longer.');
      assert.equal(c.rows.Moment, 'The jump into the water');
      // Footage used twice: what differs is where it comes back, so a row each, that first; the part's
      // name over it says where it is now. On the right both places as pictures, the same moment of the
      // clip in each, the time and the part under them.
      await p.key('down', 200);
      fs1 = firstOf('duplicate_footage');
      const inPart = (r) => `${time(r.film_in_s)} in ${r.scene_name}`;
      seen = await rowsReady();
      assert.deepEqual(seen.rows.map((r) => [r.at, r.text]), fs1.map((f) => [time(f.pin.film_s), `Again at ${inPart(f.ranges[1])}`]), `${size}: where, and where again`);
      rowGood(seen.rows[0], 'footage used twice');
      small(seen.rows[0], fs1[0].ranges[0].asset, 'footage used twice');
      none(seen.rows[1], 'a clip the daemon will not show');
      const atMoment = (f) => ({ asset: f.ranges[0].asset, in: f.detail.overlap.in_s, out: f.detail.overlap.in_s + 0.5 });
      assert.equal(sent(atMoment(fs1[0])), 1, `${size}: one still for its row and both its places`);
      // The second row is on a clip the daemon will not show, and it refuses the call that holds it:
      // each still of that call is then asked alone, so the first row keeps its picture, and the
      // second, whose clip the film cannot show either, has an empty place.
      assert.deepEqual(d.refused, ['400 /api/board/stills', '400 /api/board/stills'], `${size}: the call that held the clip was refused, then the clip asked alone`);
      assert.equal(sent(filmFrame(fs1[1].pin.film_s)), 1, `${size}: the film at its time asked in its place`);
      const places = () => p.ev(`${rectJs} return [...document.querySelectorAll('.rv-place')].map((e) => { const q = e.querySelector('.rv-pic'); const i = q.querySelector('img'); const l = e.querySelector('.rv-place-line'); return { line: l.textContent, at: rect(l), pic: rect(q), still: q.dataset.still, file: i && i.complete && i.naturalWidth ? new URL(i.src).pathname : null, r: q.style.getPropertyValue('--r'), css: [getComputedStyle(l).fontSize, getComputedStyle(l).color] }; });`);
      await p.wait("return [...document.querySelectorAll('.rv-place .rv-pic')].every((e) => e.dataset.still === 'ready' && e.querySelector('img')?.naturalWidth)");
      const side = (two, why) => {
        assert.equal(two.length, 2, `${size}: two places (${why})`);
        near(two[0].pic.x, libWide.large.x, `${size}: the first at the right box's left (${why})`);
        near(Math.min(two[0].pic.y, two[1].pic.y), libWide.large.y, `${size}: from the top of the right box (${why})`);
        near(two[1].pic.x - two[0].pic.x - two[0].pic.w, 12, `${size}: 12 apart (${why})`);
        near(two[0].pic.h, two[1].pic.h, `${size}: of one height (${why})`);
        assert.ok(two[1].pic.x + two[1].pic.w <= libWide.large.x + libWide.large.w + 0.6, `${size}: both inside the right box (${why})`);
        for (const x of two) {
          near(x.pic.y + x.pic.h, two[0].pic.y + two[0].pic.h, `${size}: on one foot (${why})`);
          near(x.at.y, x.pic.y + x.pic.h + 6, `${size}: one line 6 under each (${why})`);
          assert.ok(x.at.h <= 15 && x.css[0] === '11px', `${size}: in the label size, one line (${why})`);
        }
      };
      let two = await places();
      side(two, 'footage used twice');
      assert.deepEqual(two.map((x) => [x.line, x.file]), fs1[0].ranges.map((r) => [inPart(r), fileOf(r.asset)]), `${size}: both places, as pictures, with where`);
      c = await p.ev(chosenJs);
      assert.deepEqual([c.name, c.sub, c.sentence, await can(), c.rows], ['Footage used twice', '1 of 2', 'The same 2.5 s of one clip is in the film twice.', 'Keep one, and use another stretch of the clip for the other.', {}], `${size}: what it is, what can be done, and nothing the pictures say already`);
      await commands(['groups', 'play', 'goto', 'fine'], 'footage used twice');
      await p.shot(`${sz}-12-used-twice`);
      await good('footage used twice');
      // Chosen, each place of the second is the film's own picture there, where it has one; asked for once.
      await p.key('right');
      await p.wait("return [...document.querySelectorAll('.rv-place .rv-pic')].every((e) => e.dataset.still === 'none' || e.querySelector('img')?.naturalWidth)");
      assert.deepEqual((await places()).map((x) => x.file), [null, fileOf(m.filmAt(fs1[1].ranges[1].film_in_s))]);
      assert.equal(sent(filmFrame(fs1[1].ranges[1].film_in_s)), 1);
      await pause(300);
      assert.deepEqual(d.refused, ['400 /api/board/stills', '400 /api/board/stills'], `${size}: no call more for a clip refused once`);
      await good('a clip the daemon will not show');
      // The same moment twice: the two shots of the cut, with the time of each; the picture in the box is
      // of the second.
      await p.key('down', 200);
      fs1 = firstOf('adjacent_same_moment');
      await p.wait("return [...document.querySelectorAll('.rv-place .rv-pic')].every((e) => e.dataset.still === 'ready' && e.querySelector('img')?.naturalWidth)");
      two = await places();
      side(two, 'the same moment twice');
      assert.deepEqual(two.map((x) => x.line), fs1[0].ranges.map((r) => time(r.film_in_s)));
      { const [a1, b1] = fs1[0].ranges; assert.deepEqual([sent({ asset: a1.asset, in: half(a1.source_out_s - 0.5), out: a1.source_out_s }), sent({ asset: b1.asset, in: b1.source_in_s, out: half(b1.source_in_s + 0.5) })], [1, 1], `${size}: the end of the one, the start of the other`); }
      // It is the ninth check: moving onto it unfolded the rest.
      assert.deepEqual(await p.ev(rowsJs), want, `${size}: past the eighth, every check row, most findings first`);
      assert.ok(await p.ev("return !document.querySelector('.pg-groups .grp-more:not(.rv-nothing)');"), `${size}: nothing left folded`);
      c = await p.ev(chosenJs);
      assert.deepEqual([c.name, c.sentence, await can()], ['Same moment twice', 'These two shots show the same stretch of one clip, one after the other.', 'Keep one of the two, or put another shot between them.']);
      await commands(['groups', 'play', 'goto', 'fine'], 'the only finding of its check');
      await good('the same moment twice');
      // The camera jump is on a clip no picture can be made of, and its read names no two shots: an empty
      // place, the cameras as facts.
      const before1 = d.stillAsks.length;
      await p.key('down', 200);
      fs1 = firstOf('camera_clash');
      await bareBox('a clip with no picture');
      assert.deepEqual(d.stillAsks.slice(before1), [clipAt(fs1[0].pin), filmFrame(704.1)], `${size}: the clip asked first, then the film there`);
      c = await p.ev(chosenJs);
      assert.deepEqual([c.name, c.rows.From, c.rows.To], ['Camera jump', 'Apple iPhone 15 Pro', 'DJI Osmo Action 4']);
      await p.shot(`${sz}-13-camera-jump-no-picture`);
      await good('a camera jump');
      await p.key('down', 200);
      assert.equal((await p.ev(chosenJs)).name, 'Camera jump', `${size}: Down stops at the last check`);
      // Up back across the checks into NOTES.
      for (let k = 0; k < 10; k++) await p.key('up', 120);
      assert.equal(await p.ev("return document.querySelector('.pg-groups .grp-row.chosen-band')?.dataset.row;"), 'note:answered', `${size}: Up crosses into the notes`);
      // The agent's answered note, on the part with the longest name, where the film shows an upright
      // clip: who wrote it by role, never its lane; what answered it.
      await picture(m.filmAt(455), 'the answered note');
      c = await p.ev(chosenJs);
      assert.match(c.by, /^Film lead, 1[78] Dec, \d\d:\d\d$/);
      assert.deepEqual(c.rows, { Where: '7:35', Part: 'The ridge walk over the lake', State: 'Answered', Answer: 'v4, by Film lead' });
      await commands(['groups', 'goto', 'verify', 'reopen'], 'an answered note');
      await p.shot(`${sz}-14-note-answered-upright`);
      await good('the answered note');
      await p.key('up', 150);
      assert.equal(await p.ev("return document.querySelector('.pg-groups .grp-row.chosen-band')?.dataset.row;"), 'note:open');

      // The note actions: each sends exactly one op, and the note moves.
      const first = openNotes[0].id;
      let before = d.acts.length;
      await p.key('a', 600);
      assert.deepEqual(d.acts.slice(before), [{ op: 'note_status', project: 'film', note: first, status: 'answered', verified: false }], `${size}: A sends one note_status`);
      await p.wait(`return document.querySelector('.pg-groups .grp-row[data-row="note:answered"] .grp-count').textContent === '2'`);
      assert.deepEqual(await p.ev(rowsJs), [['Open', 1], ['Answered', 2], ['Verified', 0]], `${size}: the note moved to Answered`);
      await p.ev("document.querySelector('.pg-groups .grp-row[data-row=\"note:answered\"]').click();");
      await pause(150);
      const ans = await p.ev(`return [...document.querySelectorAll('.rv-line')].findIndex((e) => e.querySelector('.rv-text').textContent.startsWith(${JSON.stringify(openNotes[0].text.slice(0, 20))}));`);
      await p.ev(`document.querySelectorAll('.rv-line')[${ans}].click();`);
      await pause(150);
      await commands(['groups', 'goto', 'verify', 'reopen'], 'his note, answered');
      before = d.acts.length;
      await p.key('v', 600);
      assert.deepEqual(d.acts.slice(before), [{ op: 'note_verify', project: 'film', note: first }], `${size}: V sends one note_verify`);
      await p.wait(`return document.querySelector('.pg-groups .grp-row[data-row="note:verified"] .grp-count').textContent === '1'`);
      await p.ev("document.querySelector('.pg-groups .grp-row[data-row=\"note:verified\"]').click();");
      await pause(150);
      await picture(openNotes[0].pin.clip.asset, 'the verified note');
      c = await p.ev(chosenJs);
      assert.equal(c.rows.State, 'Answered, and you checked it');
      await commands(['groups', 'goto', 'reopen'], 'a verified note');
      await p.shot(`${sz}-15-note-verified`);
      await good('the verified note');
      before = d.acts.length;
      await p.key('o', 600);
      assert.deepEqual(d.acts.slice(before), [{ op: 'note_reopen', project: 'film', note: first }], `${size}: O sends one note_reopen`);
      await p.wait(`return document.querySelector('.pg-groups .grp-row[data-row="note:open"] .grp-count').textContent === '2'`);
      assert.equal(await p.ev("return document.querySelector('[data-empty=list]')?.textContent;"), 'No verified notes.', `${size}: an empty row says so`);
      assert.ok(await p.ev("return getComputedStyle(document.querySelector('.rv-large')).display === 'none' && !document.querySelector('.rv-words').childElementCount;"), `${size}: nothing chosen, no picture and no words`);
      await commands(['groups'], 'an empty row');
      // A key that does not apply sends nothing.
      before = d.acts.length;
      await p.key('o', 300);
      assert.equal(d.acts.length, before, `${size}: nothing sent with no note chosen`);

      // Every command in the row does what it says, by click.
      await p.ev("document.querySelector('.pg-groups .grp-strip[data-section=checks]').click();");
      await pause(100);
      // Closed and opened again, the checks are folded again; the row with their count unfolds them.
      assert.equal((await p.ev(rowsJs)).length, 8, `${size}: folded again`);
      await p.ev("document.querySelector('.pg-groups .grp-more:not(.rv-nothing)').click();");
      await pause(100);
      assert.equal((await p.ev(rowsJs)).length, want.length, `${size}: a click on the row unfolds the rest`);
      await p.ev("document.querySelector('.pg-groups .grp-row[data-row=\"check:gaps\"]').click();");
      await pause(150);
      await p.key('right');
      assert.equal((await p.ev(chosenJs)).sub, '2 of 5', `${size}: Right moves to the next finding, though not listed`);
      await p.ev("document.querySelector('.page .frame-command[data-command=groups]').click();");
      await pause(150);
      assert.equal((await p.ev(chosenJs)).name, 'Music cut mid-phrase', `${size}: the Checks command moves to the next row`);
      const n = await p.ev('return window.gotos.length;');
      await p.ev("document.querySelector('.page .frame-command[data-command=goto]').click();");
      assert.equal(await p.ev('return window.gotos.length;'), n + 1, `${size}: Go to calls back`);
      assert.equal(await p.ev("return [...document.querySelectorAll('.page .frame-command')].some((e) => e.textContent.startsWith('Esc'));"), false, `${size}: no Esc FILM shown; Escape still closes`);
      await p.key('esc', 200);
      assert.equal(await p.ev("return document.querySelectorAll('.review-page, [class^=rv-]').length;"), 0, `${size}: Escape closes Review, nothing left`);
      assert.equal(await p.ev('return window.reviewClosed === true;'), true);
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      assert.deepEqual(d.refused, ['400 /api/board/stills', '400 /api/board/stills'], `${size}: no answer of 400 or more but for the one clip the daemon refused, never asked again`);
      assert.deepEqual(d.refusedStills, [], `${size}: no still the daemon would refuse`);
      assert.equal(new Set(asks()).size, asks().length, `${size}: each still asked once`);
      assert.ok(d.stillCalls.every((k) => k >= 1 && k <= 24), `${size}: at most 24 stills in a call (${d.stillCalls})`);
      assert.equal(d.most(), 1, `${size}: one call for stills at a time`);
      t.diagnostic(`${size}: the most lines alike standing together in one column: ${['left', 'middle', 'right'].map((k) => `${runs[k].n} in the ${k} box (${runs[k].why}, down to "${runs[k].last}")`).join(', ')}`);
      await p.close();

      // A still the daemon is making: the picture's place waits in the tone just off the ground,
      // and the picture comes when it is asked again.
      const slow = await serveReview(madeReview(), { late: 1 });
      servers.push(slow);
      const s = await open(chrome, `${slow.url}review-test.html`, { width: w, height: hgt });
      await s.wait("return document.querySelector('.rv-large.empty[data-still=waiting]') && document.querySelectorAll('.rv-pic.empty[data-still=waiting]').length === 2");
      const waiting = await s.ev(`${rectJs} return { box: rect('.rv-large'), fill: getComputedStyle(document.querySelector('.rv-large')).backgroundColor, row: rect('.rv-pic'), rowFill: getComputedStyle(document.querySelector('.rv-pic')).backgroundColor };`);
      sameBox(waiting.box, libWide.large, `${size}: a picture on its way holds the Library's box`);
      assert.equal(waiting.fill, 'rgb(234, 235, 235)', `${size}: in the tone of a picture not there yet`);
      assert.deepEqual([waiting.row.w, waiting.row.h, waiting.rowFill], [64, 36, 'rgb(234, 235, 235)'], `${size}: a row's picture on its way holds a wide one's room, in the same tone`);
      await s.shot(`${sz}-16-picture-on-its-way`);
      await s.wait(picJs);
      await rowsReady(s);
      const times = new Map();
      for (const x of slow.stillAsks) times.set(JSON.stringify(x), (times.get(JSON.stringify(x)) ?? 0) + 1);
      assert.deepEqual([...times.values()], [2, 2], `${size}: each of the two stills asked again once, then there`);
      assert.deepEqual(s.errors, []);
      await s.close();

      // The film's parts cannot be read: a note on a clip still shows its clip, a note on a part
      // alone has an empty place, and nothing else is lost.
      const bare = await serveReview({ ...madeReview(), story: null });
      servers.push(bare);
      const b = await open(chrome, `${bare.url}review-test.html`, { width: w, height: hgt });
      await b.wait("return document.querySelectorAll('.rv-line').length >= 1");
      assert.ok(!(await b.wait(picJs)).none, `${size}: the clip's picture without the parts`);
      const bareRows = (await rowsReady(b)).rows;
      none(bareRows[1], 'the note on a part alone, without the parts');
      near(bareRows[1].wordsX, bareRows[0].wordsX, `${size}: its words start where the other's do`);
      await b.key('right');
      await b.wait(emptyJs);
      assert.equal((await b.ev(chosenJs)).sentence.length, COUNTS.longestNote);
      assert.equal(bare.stillAsks.length, 1, `${size}: no picture asked for a part that could not be read`);
      assert.deepEqual(b.errors, []);
      await b.close();

      // A note on a part and no time in the film: the part's own first picture, which claims no time.
      const loose = madeReview();
      loose.notes = [{ ...loose.notes[1], pin: { ...loose.notes[1].pin, film_s: null } }];
      const l = await serveReview(loose);
      servers.push(l);
      const n1 = await open(chrome, `${l.url}review-test.html`, { width: w, height: hgt });
      assert.equal((await n1.wait(picJs)).file, fileOf(loose.partStills.get(JSON.stringify(partAsk('sc4')))), `${size}: a note on a part alone has the part's picture`);
      assert.equal((await n1.ev(chosenJs)).rows.Where, undefined, `${size}: and says no time`);
      assert.deepEqual(n1.errors, []);
      await n1.close();

      // What he said of a version that plays something else since: beside his words who, when and that
      // it changed, beside the answer he checked that it changed, in the words and the inks of both.
      const since = { at: '2026-12-18T09:30:00Z', line: 'changed since you said this' };
      const late = madeReview();
      late.notes = late.notes.slice(0, 2).map((x, i) => (i === 0 ? { ...x, changed_since: since } : { ...x, by: { kind: 'owner' }, status: 'answered', verified: true, latest_answer: { id: 'b12', kind: 'branch', label: 'Slower crossing', scene: 'sc4', by: { kind: 'agent', role: 'film lead' }, at: '2026-12-17T10:00:00Z' }, owner_state: { status: 'answered', verified: true, by: { kind: 'owner' }, at: '2026-12-17T11:00:00Z', changed_since: since } }));
      const cs = await serveReview(late);
      servers.push(cs);
      const c1 = await open(chrome, `${cs.url}review-test.html`, { width: w, height: hgt });
      await c1.wait(picJs);
      await c1.wait("return document.querySelector('.rv-by')?.textContent");
      const inks = "const g = (s) => { const c = getComputedStyle(document.querySelector(s)); return [c.fontSize, c.color]; };";
      assert.match((await c1.ev(chosenJs)).by, /^You, 1[5-8] Dec, \d\d:\d\d, changed since you said this$/, `${size}: his note on a version that changed since`);
      assert.deepEqual(await c1.ev(`${inks} return g('.rv-by');`), ['11px', INKS[2]], `${size}: in the line's own grey`);
      await c1.shot(`${sz}-15b-note-changed-since`);
      await c1.ev("document.querySelector('.pg-groups .grp-row[data-row=\"note:verified\"]').click();");
      await pause(200);
      assert.deepEqual((({ State, Answer }) => [State, Answer])((await c1.ev(chosenJs)).rows), ['Answered, and you checked it, changed since you said this', 'Slower crossing, by Film lead'], `${size}: the answer he checked changed since`);
      assert.deepEqual(await c1.ev(`${inks} return g('.rv-rows [data-row=state]');`), ['13px', INKS[0]], `${size}: in ink, as every fact`);
      noOverlap(await c1.ev(TEXTS), w, hgt, `${size} changed since`);
      assert.deepEqual(await c1.ev(UNCUT), [], `${size}: nothing cut (changed since)`);
      await c1.shot(`${sz}-15c-checked-changed-since`);
      assert.deepEqual(c1.errors, []);
      await c1.close();

      // The empty film: no checks have run, no notes.
      const e = await serveReview(madeReview({ checks: 'none', notes: 'none' }));
      servers.push(e);
      const q = await open(chrome, `${e.url}review-test.html`, { width: w, height: hgt });
      await q.wait("return document.querySelector('[data-empty=notes]')");
      assert.equal(await q.ev("return document.querySelector('[data-empty=notes]').textContent;"), 'No notes.');
      assert.equal(await q.ev("return document.querySelectorAll('[data-empty=list]').length;"), 0, 'said once');
      assert.deepEqual(await q.ev("return [...document.querySelectorAll('.pg-top span')].map((x) => x.textContent);"), ['A made-up trip', '']);
      await q.shot(`${sz}-17-empty-notes`);
      await q.ev("document.querySelector('.pg-groups .grp-strip[data-section=checks]').click();");
      await pause(150);
      assert.equal(await q.ev("return document.querySelector('[data-empty=checks]').textContent;"), 'No owner rules have run on this film yet.');
      await q.shot(`${sz}-18-empty-checks`);
      noOverlap(await q.ev(TEXTS), w, hgt, `${size} empty`);
      assert.deepEqual(await q.ev(cmdsJs), [], `${size}: no command on an empty film`);
      assert.deepEqual(e.stillAsks, [], `${size}: no still asked on an empty film`);
      assert.deepEqual(q.errors, []);
      await q.close();
    }
    assert.ok(PARTS.every((x) => x.name.length >= 5 && x.name.length <= 28) && PARTS.some((x) => x.name.length === 28), 'part names of many lengths, one of 28 characters');
    assert.ok(madeReview().notes.some((x) => x.text.length === COUNTS.longestNote), 'a note of 240 characters');
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
    for (const s of servers) await s.close();
  }
});

test('Review opens at the heading the Film page names, and what he presses while it is read stays', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  const d = await serveReview({ ...madeReview(), morning: madeMorning() });
  try {
    const holds = [];
    for (const at of ['notes', 'checks', 'export', 'cut', null]) {
      const p = await open(chrome, `${d.url}review-test.html${at ? `?at=${at}` : ''}`, { width: 1380, height: 800 });
      await p.wait("return document.querySelectorAll('.pg-groups .grp-strip').length === 6 && document.querySelector('.rv-line, .rv-tile')");
      if (at) await p.wait(`return document.querySelector('.pg-groups .grp-strip.open')?.dataset.section === '${at}'`);
      const heads = await p.ev("return [...document.querySelectorAll('.pg-groups .grp-strip')].map((e) => e.dataset.section);");
      // What the Film page is told is there is what stands here, each by the same key.
      if (!at) holds.push(...await p.ev("const { reviewHolds } = await import('/review.js'); const { createApi } = await import('/api.js'); return (await reviewHolds({ api: createApi(), project: 'film' })).map((x) => x.key);"), heads);
      assert.deepEqual(p.errors, []);
      await p.close();
    }
    const heads = holds.pop();
    assert.ok(holds.length > 2 && holds.every((k) => heads.includes(k)), `${holds} in ${heads}`);
  } finally { await chrome.close(); await d.close(); }
});

// He said it of seconds of a clip, of no part and no time of the film: it says the clip and its seconds, as a
// stretch of the footage does, and stands under no word of the whole film.
test('Review: a note on seconds of a clip says the clip and its seconds, not the whole film', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  const m = madeReview();
  const clip = flagClip(1);
  m.notes.push({ ...m.notes[0], id: 't40', uri: 'cut0://precedent/t40', scene: null, scene_name: null, text: 'It waits, and that is the joke.', time_anchored: false, pin: { film_s: null, part: null, clip: { asset: clip, item: null, in_s: 2, out_s: 5 }, source_s: 2, song: null } },
    { ...m.notes[0], id: 't41', uri: 'cut0://precedent/t41', scene: null, scene_name: null, text: 'It could be shorter.', time_anchored: false, pin: { film_s: null, part: null, clip: null, source_s: null, song: null } },
    { ...m.notes[0], id: 't42', uri: 'cut0://precedent/t42', scene: null, scene_name: null, text: 'The bell is enough.', time_anchored: false, pin: { film_s: null, part: null, clip: { asset: flagClip(2), item: null, in_s: 1, out_s: 3 }, source_s: 1, song: null } });
  const d = await serveReview({ ...m, morning: madeMorning() });
  try {
    const p = await open(chrome, `${d.url}review-test.html?at=notes`, { width: 1380, height: 800 });
    const said = (words) => p.wait(`const l = [...document.querySelectorAll('.rv-line')].find((e) => e.textContent.includes(${JSON.stringify(words)})); if (!l) return false; if (!l.classList.contains('chosen')) { l.click(); return false; } return document.querySelector('.rv-sentence')?.textContent === ${JSON.stringify(words)};`);
    await said('It waits, and that is the joke.');
    await p.wait("return document.querySelector('.rv-rows [data-row=clip]')");
    assert.deepEqual((await p.ev(chosenJs)).rows, { Clip: labelOf(clip), Stretch: '0:02 to 0:05', State: 'Open' });
    const heads = await p.ev("return [...document.querySelectorAll('.rv-part')].map((e) => e.textContent);");
    assert.deepEqual(heads.slice(-2), ['Whole film', 'Footage'], 'each once, the footage last');
    await said('It could be shorter.');
    assert.deepEqual((await p.ev(chosenJs)).rows, { Part: 'Whole film', State: 'Open' }, 'what he said of the whole film says so');
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await d.close(); }
});

// On a phone one box stands at a time: the findings, over them the one he pressed, and the list in their place.
test('Review on a phone: the findings, the one he pressed over them, and the list, each as wide as the screen', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  const m = { ...madeReview(), morning: madeMorning() };
  const d = await serveReview(m);
  try {
    const p = await open(chrome, `${d.url}review-test.html`, { width: 390, height: 844 });
    await p.wait("return document.querySelector('.rv-line .rv-pic[data-still=ready]')");
    const press = async (sel, settle = 250) => { await p.ev(`document.querySelector(${JSON.stringify(sel)}).click();`); await pause(settle); };
    // What is in sight and can be pressed, with its place; and the words of the one in hand.
    const seen = () => p.ev(`${rectJs} const on = (e) => { const r = rect(e); return r.w && r.h && getComputedStyle(e).visibility !== 'hidden'; };
      return { at: document.querySelector('.pg-at').hidden ? null : document.querySelector('.pg-at').innerText.replace(/\\s*\\n\\s*/g, ' '), press: [...document.querySelectorAll('.review-page button')].filter(on).filter((e) => !e.closest('.pg-top')).map((e) => ({ e: e.className, text: e.innerText, ...rect(e) })),
        words: on(document.querySelector('.rv-words')) ? rect('.rv-words') : null, large: on(document.querySelector('.rv-large')) ? rect('.rv-large') : null, places: [...document.querySelectorAll('.rv-place')].filter(on).map(rect), said: [...document.querySelectorAll('.pg-commands .frame-label')].filter(on).map((e) => e.textContent), list: on(document.querySelector('.pg-groups')), lines: [...document.querySelectorAll('.rv-line')].filter(on).length };`);
    const fits = (x, why) => { for (const b of x.press.filter((e) => !/picture-play/.test(e.e))) assert.ok(b.h >= 43.5 && b.x >= 0 && b.x + b.w <= 390.5, `${why}: ${JSON.stringify(b)}`); };
    let x = await seen();
    fits(x, 'the open notes');
    assert.deepEqual([x.at, x.lines, x.words, x.list], ['NOTES Open', COUNTS.openNotes, null, false]);
    assert.ok(x.press.filter((b) => /rv-line/.test(b.e)).every((b) => b.w >= 370), 'a row as wide as the screen');
    // A note, over them: its picture, its words under it as wide as the screen, and what can be done.
    await press('.rv-line');
    x = await seen();
    fits(x, 'a note');
    assert.deepEqual([x.at, x.lines, x.said], ['NOTES', 0, ['Go to', 'Answered', 'Verify']]);
    assert.ok(x.words.w >= 350 && x.large.w >= 350 && x.words.y >= x.large.y + x.large.h + 20, JSON.stringify(x));
    await press('[data-command=answered]', 500);
    assert.deepEqual(d.acts.map((a) => [a.op, a.status]), [['note_status', 'answered']]);
    // The last one answered, the list is there again, with nothing over it.
    await press('[data-command=answered]', 500);
    x = await seen();
    assert.deepEqual([x.at, x.lines, x.words], ['NOTES Open', 0, null]);
    // The list, its rows as high as a finger; a kind pressed shows its findings, one of them its places.
    await press('.pg-at');
    x = await seen();
    fits(x, 'the list');
    assert.ok(x.list && x.at === null);
    await press('.grp-strip[data-section=checks]');
    await press('.pg-at');
    fits(await seen(), 'the checks');
    await press('.grp-row[data-row="check:duplicate_footage"]', 600);
    assert.equal((await seen()).at, 'CHECKS Footage used twice');
    await press('.rv-line', 600);
    x = await seen();
    fits(x, 'footage used twice');
    assert.deepEqual([x.places.length, x.large, x.said], [2, null, ['Go to', 'Fine as it is']]);
    assert.ok(x.places.every((r) => r.y + r.h <= x.words.y) && x.places[1].x + x.places[1].w <= 390, JSON.stringify(x));
    // It plays by the sign on its picture, not by a word along the foot; the same where it has one picture.
    const signs = () => p.ev(`${rectJs} return [...document.querySelectorAll('.review .picture-play')].filter((e) => rect(e).w).map((e) => { const a = rect(e); const b = rect(e.parentNode); return [e.closest('.rv-place, .rv-large').className, e.getAttribute('aria-label'), a.x - b.x, b.y + b.h - a.y - a.h]; });`);
    assert.deepEqual(await signs(), [['rv-place', null, 8, 8]]);
    // Back to them, and to the film at one.
    await press('[data-command=goto]');
    assert.equal((await p.ev('return window.gotos;')).length, 1);
    await p.key('esc', 200);
    assert.deepEqual([(await seen()).at, (await seen()).words], ['CHECKS Footage used twice', null]);
    await press('.pg-at');
    await press('.grp-row[data-row="check:join_level_jump"]', 600);
    await press('.rv-tile', 600);
    assert.deepEqual((await signs()).map((x) => x.slice(1)), [['Play', 12, 12]]);
    await p.key('esc', 200);
    await p.key('esc', 600);
    assert.equal(await p.ev("return document.querySelector('.review-page') === null && window.reviewClosed;"), true);
    assert.deepEqual(p.errors, []);
    // On a low screen the words scroll under the picture, and fade there.
    const low = await open(chrome, `${d.url}review-test.html`, { width: 390, height: 440 });
    await low.wait("return document.querySelector('.pg-at')");
    for (const sel of ['.pg-at', '.grp-strip[data-section=checks]', '.pg-at', '.grp-row[data-row="check:duplicate_footage"]', '.rv-line']) { await low.wait(`return document.querySelector(${JSON.stringify(sel)})`); await low.ev(`document.querySelector(${JSON.stringify(sel)}).click();`); await pause(300); }
    await low.ev("document.querySelector('.rv-words').scrollTop = 40;");
    await pause(200);
    assert.deepEqual(await low.ev("const w = document.querySelector('.rv-words'); return [w.scrollTop > 0, w.hasAttribute('data-scrolled'), getComputedStyle(w).maskImage.startsWith('linear-gradient')];"), [true, true, true]);
    assert.deepEqual(low.errors, []);
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally { await chrome.close(); await d.close(); }
});

// Space plays a finding's places one after the other; F says it is fine as it is, and brings it back.
test('Review: the places of a finding play one after the other, and what is fine as it is leaves until it is brought back', { skip, timeout: 300000 }, async () => {
  const dir = tmpDir('review');
  const movie = path.join(dir, 'movie.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-t', '2', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', movie]);
  const chrome = await launchChrome();
  const m = madeReview();
  // One clip that comes back in seven more places, the film long over some of them.
  const often = m.continuity.findings.filter((f) => f.check === 'duplicate_footage').sort((a, b) => a.pin.film_s - b.pin.film_s)[1];
  const [from] = often.ranges;
  often.ranges = [from, ...Array.from({ length: 7 }, (_, i) => ({ ...often.ranges[1], film_in_s: 940 + 10 * i, film_out_s: 942 + 10 * i }))];
  const d = await serveReview(m, { movie });
  try {
    const p = await open(chrome, `${d.url}review-test.html`, { width: 1380, height: 800 });
    await p.wait("return document.querySelectorAll('.rv-line').length >= 1");
    const pickCheck = (kind) => p.ev(`if (!document.querySelector('.pg-groups .grp-row[data-row^="check:"]')) document.querySelector('.pg-groups .grp-strip[data-section=checks]').click(); await new Promise((r) => setTimeout(r, 200));
      document.querySelector('.pg-groups .grp-more:not(.rv-nothing)')?.click(); await new Promise((r) => setTimeout(r, 200)); document.querySelector('.pg-groups .grp-row[data-row="check:${kind}"]').click();`);
    const playing = "const v = document.querySelector('.review video'); return { at: document.querySelector('.rv-place.playing')?.dataset.i ?? null, in: v?.closest('.rv-place')?.dataset.i ?? null, paused: v?.paused ?? null, label: document.querySelector('.page .frame-command[data-command=play]').textContent, t: v?.currentTime ?? null };";
    const twice = m.continuity.findings.filter((f) => f.check === 'duplicate_footage').sort((a, b) => a.pin.film_s - b.pin.film_s)[0];

    await pickCheck('duplicate_footage');
    await p.wait("return document.querySelectorAll('.rv-place').length === 2");
    assert.deepEqual(d.plays, [], 'nothing is made until it is asked for');
    await p.key('space', 0);
    // The one, then the other, each in its own place, then neither.
    const first = await p.wait(`const x = await (async () => { ${playing} })(); return x.in === '0' && x.paused === false && x.t > 0 && x;`);
    assert.deepEqual([first.at, first.label], ['0', 'SpacePause']);
    await p.key('space', 150);
    const held = await p.ev(playing);
    assert.deepEqual([held.in, held.paused, held.label], ['0', true, 'SpacePlay'], 'Space again holds it where it is');
    // The sign on the picture does as Space does, and stands on the one that plays.
    const sign = () => p.ev("return [...document.querySelectorAll('.rv-place .picture-play')].map((e) => [e.closest('.rv-place').dataset.i, String(e.dataset.sign !== 'Play')]);");
    assert.deepEqual(await sign(), [['0', 'false']]);
    await p.ev("document.querySelector('.rv-place .picture-play').click();");
    assert.deepEqual(await sign(), [['0', 'true']]);
    const second = await p.wait(`const x = await (async () => { ${playing} })(); return x.in === '1' && x.paused === false && x.t > 0 && x;`);
    assert.equal(second.at, '1');
    const after = await p.wait(`const x = await (async () => { ${playing} })(); return x.at === null && x;`);
    assert.deepEqual([after.in, after.label], [null, 'SpacePlay'], 'at the end both pictures are back');
    assert.equal(await p.ev("return [...document.querySelectorAll('.rv-place .rv-pic img')].length;"), 2);
    assert.equal(new Set(d.plays.map((x) => JSON.stringify(x))).size, 2, 'one stretch for each place');
    // A press on the second plays that one, and no more.
    await p.ev("document.querySelectorAll('.rv-place')[1].click();");
    await p.wait(`const x = await (async () => { ${playing} })(); return x.in === '1' && x.paused === false;`);
    // Going to another finding stops what plays.
    await p.key('right', 200);
    assert.equal(await p.ev("return document.querySelectorAll('video').length;"), 0, 'nothing plays on behind');
    // That one is a clip in eight places: its row says the times, six are pictures, all inside the box, and
    // the other two are said; nothing of it is cut.
    assert.equal(await p.ev("return document.querySelector('.rv-line.chosen .rv-text').dataset.text;"), 'Again at 15:40, 15:50, 16:00, 16:10, 16:20 and in 2 more places');
    const eight = await p.ev(`${rectJs} return { places: [...document.querySelectorAll('.rv-place')].map(rect), lines: [...document.querySelectorAll('.rv-place-line')].map((e) => [e.textContent, e.scrollWidth <= e.clientWidth]), words: rect('.rv-words'), bar: rect('.page .frame-commands'), rows: Object.fromEntries([...document.querySelectorAll('.rv-rows dt')].map((e) => [e.textContent, e.nextElementSibling.textContent])) };`);
    assert.equal(eight.places.length, 6);
    assert.ok(eight.lines.every((x) => x[1]), JSON.stringify(eight.lines));
    assert.match(eight.rows['Also at'], /^16:30 in .+ and 16:40 in .+$/);
    for (const r of eight.places) assert.ok(r.x >= eight.words.x - 0.6 && r.x + r.w <= eight.words.x + eight.words.w + 0.6 && r.y + r.h <= eight.words.y, JSON.stringify(eight));
    assert.ok(eight.words.y + eight.words.h <= eight.bar.y, 'the words end above the commands');
    assert.equal((await p.ev(chosenJs)).sentence, 'The same stretch of one clip is in the film 8 times.');
    await p.key('left', 200);

    // Fine as it is: it leaves at once, with one word to the daemon, and stands under a heading of its own.
    const headsOf = async () => Object.fromEntries(await p.ev(headsJs));
    const was = await headsOf();
    await p.key('f', 0);
    await p.wait("return document.querySelector('.rv-sub')?.textContent === '1 of 1'");
    await p.wait("return document.querySelector('.pg-groups .grp-strip[data-section=fine]')");
    assert.deepEqual(d.acts.filter((x) => x.op === 'finding_fine'), [{ op: 'finding_fine', project: 'film', check: 'duplicate_footage', mark: twice.mark }]);
    const now = await headsOf();
    assert.equal(now['Fine as it is'], '1');
    assert.equal(Number(now.Checks), Number(was.Checks) - 1);
    await p.ev("document.querySelector('.pg-groups .grp-strip[data-section=fine]').click();");
    await p.wait("const r = document.querySelector('.pg-groups .grp-row[data-row=\"fine:duplicate_footage\"]'); r?.click(); return r;");
    await p.wait("return document.querySelector('.page .frame-command[data-command=fine]')?.textContent === 'FBring back'");
    assert.equal((await p.ev(chosenJs)).name, 'Footage used twice');
    await p.key('f', 0);
    await p.wait("return !document.querySelector('.pg-groups .grp-strip[data-section=fine]')");
    assert.deepEqual(await headsOf(), was, 'brought back, all stands as it stood');
    assert.equal(d.acts.at(-1).fine, false);
    // Refused: it is there again, with the daemon's own line.
    m.deaf = true;
    await pickCheck('duplicate_footage');
    await p.wait("return document.querySelectorAll('.rv-place').length === 2");
    await p.key('f', 0);
    await p.wait("return /^Nothing was changed\\./.test(document.querySelector('.review-page').innerText.match(/Nothing was changed[^\\n]*/)?.[0] ?? '') && document.querySelector('.rv-sub')?.textContent === '1 of 2'");
    assert.deepEqual(await headsOf(), was);
    assert.deepEqual(p.errors.filter((x) => !/409/.test(x)), []);
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
    await d.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// On a daemon that answers the reads about the cut and the footage (madeMorning).
test("Review: what the reads about the cut and the footage found, each under its own heading built as CHECKS is", { skip, timeout: 600000 }, async (t) => {
  const chrome = await launchChrome();
  const servers = [];
  try {
    for (const [w, hgt] of [[1380, 800], [1100, 700]]) {
      const size = `${w} by ${hgt}`;
      const sz = `${w}x${hgt}`;
      const m = { ...madeReview(), morning: madeMorning() };
      const d = await serveReview(m);
      servers.push(d);
      const p = await open(chrome, `${d.url}review-test.html`, { width: w, height: hgt });
      await p.wait("return document.querySelectorAll('.pg-groups .grp-strip').length === 6 && document.querySelector('.rv-line')");
      const columns = [];
      // Every state: nothing overlaps or is cut, at most eight facts and four commands plus Esc, no
      // more than ten lines alike standing together in a column, and the word advisory nowhere.
      const good = async (why) => {
        await pause(250);
        noOverlap(await p.ev(TEXTS), w, hgt, `${size} ${why}`);
        assert.deepEqual(await p.ev(UNCUT), [], `${size}: nothing cut (${why})`);
        assert.ok((await p.ev("return document.querySelectorAll('.rv-rows dd').length;")) <= 8, `${size}: at most eight facts (${why})`);
        const cmds = await p.ev(cmdsJs);
        assert.ok(cmds.length <= 4 && !cmds.includes('back'), `${size}: at most four commands, no Esc FILM (${why}: ${cmds})`);
        assert.ok(!/advisory/i.test(await p.ev("return document.querySelector('.review-page').textContent;")), `${size}: nothing says advisory (${why})`);
        assert.doesNotMatch(await p.ev("return document.querySelector('.review-page').textContent;"), /\bnull\b|\bundefined\b|NaN/, `${size}: no empty value said as a word (${why})`);
        const edge = await p.ev(`${rectJs} return [rect('.rv-list').x, Math.round(innerWidth / 2) + 20];`);
        const per = { left: 0, middle: 0, right: 0 };
        for (const r of await p.ev(RUNS)) {
          const box = r.x < edge[0] - 1 ? 'left' : r.x < edge[1] - 1 ? 'middle' : 'right';
          per[box] = Math.max(per[box], r.n);
          assert.ok(r.n <= 10, `${size}: no more than ten lines alike stand together in a column (${why}: ${r.n} at x ${r.x}, the last "${r.last}")`);
        }
        columns.push(`${why} ${per.left}/${per.middle}/${per.right}`);
        assert.deepEqual(p.errors, [], `${size}: no error on the page (${why})`);
        const tl = await p.ev(TILES);
        if (tl.grid) tilesGood(tl, why);
      };
      const tilesGood = (tl, why) => tilesAre(tl, w, size, why);
      const tilesReady = () => tilesIn(p, size);
      // Nothing on the screen says row or table.
      const noRowWords = async (why) => assert.doesNotMatch(await p.ev("return document.querySelector('.review-page').innerText;"), /\brows?\b|\btable\b/i, `${size}: no row or table on the screen (${why})`);
      const pick = async (row) => { await p.ev(`document.querySelector('.pg-groups .grp-row[data-row="${row}"]').click();`); await pause(200); };
      // The rows once every one in view has its small picture, or has none.
      const rowsReadyM = async () => {
        let v = null;
        for (let k = 0; k < 150; k++) {
          v = await p.ev(SEEN);
          if (v.rows.filter((r) => r.inView).every((r) => !r.pic || (r.pic.still === 'ready' && r.pic.file))) return v;
          await pause(100);
        }
        throw new Error(`${size}: the rows' pictures did not load`);
      };
      const head = async (g) => { await p.ev(`document.querySelector('.pg-groups .grp-strip[data-section=${g}]').click();`); await pause(150); };
      const parts = () => p.ev("return [...document.querySelectorAll('.rv-part')].map((e) => e.textContent);");
      const partAt = (t0) => PARTS.find((x) => t0 >= x.from && t0 < x.to) ?? PARTS.at(-1);
      // The exact picture of a time in the film: the clip of the shot that holds it, as far into
      // what the shot uses of the clip as the time is into the shot, at the shot's own speed.
      const shots = m.morning.shots.shots;
      const shotAt = (t0) => shots.find((s) => t0 >= s.film_in_s && t0 < s.film_out_s);
      const speedOf = (s) => (s.source_out_s - s.source_in_s) / (s.film_out_s - s.film_in_s);
      const exactAsk = (t0, s = shotAt(t0)) => {
        let a = half(s.source_in_s + Math.max(0, t0 - s.film_in_s) * speedOf(s));
        let b = half(a + 0.5);
        if (b > s.source_out_s) { b = half(s.source_out_s); a = Math.min(a, half(Math.max(0, b - 0.5))); }
        return { asset: s.clip, in: a, out: b };
      };
      const sentTo = (ask) => d.stillAsks.filter((x) => JSON.stringify(x) === JSON.stringify(ask)).length;
      const exactly = async (t0, why, s = shotAt(t0)) => {
        const pic = await p.wait(`${picJs.replace(/return \{ box/, `if (new URL(img.src).pathname !== ${JSON.stringify(fileOf(s.clip))}) return null; return { box`)}`);
        assert.equal(pic.file, fileOf(s.clip), `${size}: the picture of the clip of the shot there (${why})`);
        assert.equal(sentTo(exactAsk(t0, s)), 1, `${size}: asked once, at that moment inside the clip (${why}: ${JSON.stringify(exactAsk(t0, s))})`);
      };
      const shapes = (list) => new Set(list.map((x) => x.sentence.replace(/\d+(?:[.,:]\d+)*/g, '#'))).size;
      const said = (x) => { const v = x.replace(/^At \d+:\d\d(?: in [^,]+)?, /, '').replace(/\d+\.\d{2,}/g, (q) => String(Math.round(Number(q) * 10) / 10)); return v[0].toUpperCase() + v.slice(1); };

      // At rest nothing new opens by itself: the open notes as before, and each new heading folded
      // under CHECKS with its count.
      assert.deepEqual(await p.ev(headsJs), [['Notes', '3'], ['Checks', String(COUNTS.findings)], ['Export', '21'], ['Taste', '90'], ['Flags', '460'], ['Final Cut', '1']], `${size}: the headings, each with the sum of its rows`);
      assert.deepEqual(await p.ev(rowsJs), [['Open', COUNTS.openNotes], ['Answered', COUNTS.answeredNotes], ['Verified', COUNTS.verifiedNotes]], `${size}: at rest only the notes' rows`);
      assert.deepEqual(d.missing, [], `${size}: each of those reads answered`);
      assert.deepEqual([...d.reads].sort(), ['edit-table', 'export-checks', 'flags?limit=1', 'readback', 'shots', 'taste'], `${size}: each read asked once at rest; of the flags only their counts`);
      await good('at rest, the new headings folded');
      await p.shot(`${sz}-19-morning-rest`);

      // EXPORT: a row a kind of finding with its count, the most first; each finding its time and
      // the read's own sentence, under the part that holds its time.
      const exported = m.morning.exported.findings;
      assert.equal(exported.length, Object.values(MORNING.exported).reduce((a, b) => a + b, 0));
      await head('export');
      assert.deepEqual(await p.ev(rowsJs), [['Fade inside a line', 9], ['Black frames', 5], ['Music stops early', 4], ['Silent stretches', 3]], `${size}: the export checks in film words, each with its count`);
      await pick('export:black_frames');
      const blacks = exported.filter((x) => x.kind === 'black_frames');
      let c = await p.ev(chosenJs);
      assert.equal(c.name, 'Black frames');
      assert.equal(c.sub, '1 of 5');
      assert.equal(c.sentence, said(blacks[0].sentence));
      assert.deepEqual(c.rows, { Where: time(blacks[0].at_s), Part: partAt(blacks[0].at_s).name, ...(time(blacks[0].to_s) !== time(blacks[0].at_s) ? { Until: time(blacks[0].to_s) } : {}) }, `${size}: a finding's facts: where, its part, and until when only where that is later`);
      const lasting = blacks.findIndex((x) => time(x.to_s) !== time(x.at_s));
      for (let k = 0; k < lasting; k++) await p.key('right');
      assert.equal((await p.ev(chosenJs)).rows.Until, time(blacks[lasting].to_s), `${size}: a gap that lasts says until when`);
      // Its sentences are one shape but for their numbers: pictures in film order, the time in the
      // film under each, no part's name over them; the sentence once, on the right.
      assert.equal(new Set(blacks.map((x) => x.sentence.replace(/\d+(?:[.,:]\d+)*/g, '#'))).size, 1);
      let tl = await p.ev(TILES);
      assert.ok(tl.grid, `${size}: black frames as pictures`);
      assert.deepEqual(tl.tiles.map((x) => x.at), blacks.map((x) => time(x.at_s)), `${size}: in film order, the time in the film under each`);
      assert.deepEqual(await parts(), [], `${size}: no part's name over pictures`);
      assert.deepEqual(await p.ev(cmdsJs), ['groups', 'lines', 'play', 'goto']);
      await exactly(blacks[lasting].at_s, 'export, black frames');
      tl = await tilesReady();
      assert.deepEqual(tl.tiles.map((x) => x.pic.file), blacks.map((x) => fileOf(shotAt(x.at_s).clip)), `${size}: each picture of the clip of its own shot`);
      await good('export, black frames as pictures');
      await p.shot(`${sz}-21-export-grid-black-frames`);
      let seen;
      // A fade inside a line is some way into its shot: the picture is that far into what the shot
      // uses of its clip, and half as far in a shot that plays at half speed.
      await pick('export:fade_in_speech');
      const fades = exported.filter((x) => x.kind === 'fade_in_speech');
      // Nine findings in two sentences (at most half as many shapes as findings): pictures.
      assert.equal(shapes(fades), 2);
      tl = await p.ev(TILES);
      assert.ok(tl.grid, `${size}: a kind of few sentences is pictures`);
      assert.deepEqual(tl.tiles.map((x) => x.at), fades.map((x) => time(x.at_s)).slice(0, tl.tiles.length), `${size}: the time in the film under each`);
      assert.deepEqual(await parts(), [], `${size}: no part's name over pictures`);
      assert.ok(fades[0].at_s - shotAt(fades[0].at_s).film_in_s > 1);
      await exactly(fades[0].at_s, 'export, a fade some way into its shot');
      await tilesReady();
      await good('export, fades as pictures');
      await p.shot(`${sz}-21b-export-grid-fades`);
      const slowed = fades.findIndex((x) => speedOf(shotAt(x.at_s)) < 0.6);
      assert.ok(slowed > 0, `${size}: a made-up fade inside a slowed shot`);
      for (let k = 0; k < slowed; k++) await p.key('right');
      assert.equal((await p.ev(chosenJs)).sub, `${slowed + 1} of 9`);
      await exactly(fades[slowed].at_s, 'export, inside a slowed shot');
      near(exactAsk(fades[slowed].at_s).in - shotAt(fades[slowed].at_s).source_in_s, (fades[slowed].at_s - shotAt(fades[slowed].at_s).film_in_s) / 2, `${size}: half as far in`, 0.002);
      await good('export, a fade inside a slowed shot');
      // Four findings in two sentences, exactly half: pictures.
      await pick('export:music_stops_early');
      const stops = exported.filter((x) => x.kind === 'music_stops_early');
      assert.deepEqual([stops.length, shapes(stops)], [4, 2]);
      assert.ok((await p.ev(TILES)).grid, `${size}: two shapes in four findings is pictures`);
      // Three findings, each its own sentence: rows under their parts' names.
      await pick('export:silent_stretch');
      const quiet = exported.filter((x) => x.kind === 'silent_stretch');
      assert.deepEqual([quiet.length, shapes(quiet)], [3, 3]);
      assert.equal((await p.ev(TILES)).grid, false, `${size}: sentences that really differ stay rows`);
      seen = await rowsReadyM();
      assert.deepEqual(seen.rows.map((x) => [x.at, x.text]), quiet.map((x) => [time(x.at_s), said(x.sentence)]), `${size}: the rows in film order, each its time and sentence`);
      assert.deepEqual(await parts(), [...new Set(quiet.map((x) => partAt(x.at_s).name))], `${size}: each under its part's name, said once`);
      await good('export, silences as rows');
      await p.shot(`${sz}-21c-export-rows-silences`);
      await keepsLines(p, `${size}: export rows`);
      // What the checks of the film say too stands under CHECKS alone.
      assert.equal(exported.filter((x) => x.of).length, MORNING.exported.off_beat_cut + MORNING.exported.loudness_jump);
      await pick('export:fade_in_speech');
      c = await p.ev(chosenJs);
      assert.equal(c.rows.Until, undefined, `${size}: no until where the read gives none`);
      await p.key('enter');
      assert.deepEqual((await p.ev('return window.gotos;')).at(-1), { part: { id: partAt(fades[0].at_s).id, name: partAt(fades[0].at_s).name }, film_s: fades[0].at_s }, `${size}: Return gives the finding's place and part`);
      await p.key('up', 200);
      assert.equal(await p.ev("return document.querySelector('.pg-groups .grp-row.chosen-band')?.dataset.row;"), 'check:camera_clash', `${size}: Up from the first export row goes to the last check`);

      // TASTE: a row a rule with its count from the read, the most first.
      const taste = m.morning.taste.warnings;
      await head('taste');
      assert.deepEqual(await p.ev(rowsJs), [['Hold with no payoff', 40], ['Same person in a row', 25], ['Action cut short', 14], ['Posed smile on a drop', 7], ['Same view twice', 3], ['Not introduced yet', 1]], `${size}: the taste rules in film words, each with the read's count`);
      assert.deepEqual(Object.values(MORNING.taste).reduce((a, b) => a + b, 0), taste.length);
      await good('taste open');
      await pick('taste:long_hold_no_payoff');
      const holds = taste.filter((x) => x.rule === 'long_hold_no_payoff').sort((a, b) => a.at_s - b.at_s);
      c = await p.ev(chosenJs);
      assert.equal(c.name, 'Hold with no payoff');
      assert.equal(c.sub, `1 of ${holds.length}`);
      assert.equal(c.sentence, said(holds[0].sentence), `${size}: the right box says the warning's own sentence, whole`);
      assert.ok(/^A shot holds for \d+(\.\d)? seconds without a clear payoff or spoken line\.$/.test(c.sentence), `${size}: seconds to one place (${c.sentence})`);
      assert.deepEqual(c.rows, { Where: time(holds[0].at_s), Part: partAt(holds[0].at_s).name }, `${size}: a warning's facts: where and its part, no severity when it is the common one`);
      // One sentence but for its numbers: pictures, the time in the film under each, the sentence
      // said once on the right and nowhere in the middle.
      tl = await p.ev(TILES);
      assert.ok(tl.grid, `${size}: long holds as pictures`);
      assert.deepEqual(tl.tiles.slice(0, 8).map((x) => x.at), holds.slice(0, 8).map((x) => time(x.at_s)), `${size}: the time in the film under each, in film order`);
      assert.deepEqual(await parts(), [], `${size}: no part's name over pictures`);
      assert.ok(!(await p.ev("return document.querySelector('.rv-list').innerText;")).includes('without a clear payoff'), `${size}: the sentence is not in the middle`);
      assert.deepEqual(await p.ev(cmdsJs), ['groups', 'lines', 'play', 'goto'], `${size}: a warning's commands`);
      await exactly(holds[0].at_s, 'taste, a long hold');
      await tilesReady();
      await good('taste, long holds as pictures');
      await p.shot(`${sz}-20-taste-grid-hold`);
      // Right moves through them in film order; Return gives the place and the part.
      await p.key('right');
      assert.equal((await p.ev(chosenJs)).sub, `2 of ${holds.length}`);
      await p.key('enter');
      assert.deepEqual((await p.ev('return window.gotos;')).at(-1), { part: { id: partAt(holds[1].at_s).id, name: partAt(holds[1].at_s).name }, film_s: holds[1].at_s }, `${size}: Return gives the warning's place in the film and its part`);
      // The one warning said more strongly than the rest shows it; no other does.
      await pick('taste:posed_smile_on_drop');
      const smiles = taste.filter((x) => x.rule === 'posed_smile_on_drop').sort((a, b) => a.at_s - b.at_s);
      const strong = smiles.findIndex((x) => x.severity !== 'advisory');
      for (let k = 0; k < strong; k++) await p.key('right');
      c = await p.ev(chosenJs);
      assert.equal(c.sub, `${strong + 1} of ${smiles.length}`);
      assert.equal(c.rows.Severity, 'Strong', `${size}: a severity that is not the common one is a fact`);
      await good('taste, a posed smile said strongly');
      await p.key('left');
      assert.equal((await p.ev(chosenJs)).rows.Severity, undefined, `${size}: the common severity is not said`);
      // Fourteen warnings in two sentences: pictures, each chosen one's own
      // sentence on the right.
      await pick('taste:action_missing_setup_or_payoff');
      const cuts1 = taste.filter((x) => x.rule === 'action_missing_setup_or_payoff').sort((a, b) => a.at_s - b.at_s);
      assert.deepEqual([cuts1.length, shapes(cuts1)], [14, 2]);
      tl = await p.ev(TILES);
      assert.ok(tl.grid, `${size}: action cut short is pictures`);
      assert.deepEqual(tl.tiles.map((x) => x.at), cuts1.map((x) => time(x.at_s)).slice(0, tl.tiles.length), `${size}: the time in the film under each`);
      assert.ok(!/action peak|set-up/.test(await p.ev("return document.querySelector('.rv-list').innerText;")), `${size}: no sentence in the middle`);
      const told2 = [];
      for (let k = 0; k < 3; k++) { told2.push((await p.ev(chosenJs)).sentence); await p.key('right'); }
      assert.deepEqual(told2, cuts1.slice(0, 3).map((x) => said(x.sentence)), `${size}: the chosen one's own sentence on the right`);
      for (let k = 0; k < 3; k++) await p.key('left');
      await tilesReady();
      await good('taste, action cut short as pictures');
      await p.shot(`${sz}-20b-taste-grid-action`);
      // Three warnings in two sentences: more shapes than half, rows under their parts' names.
      await pick('taste:duplicate_scenery_reveal');
      const views = taste.filter((x) => x.rule === 'duplicate_scenery_reveal').sort((a, b) => a.at_s - b.at_s);
      assert.deepEqual([views.length, shapes(views)], [3, 2]);
      assert.equal((await p.ev(TILES)).grid, false, `${size}: same view twice stays rows`);
      seen = await rowsReadyM();
      assert.deepEqual(seen.rows.map((x) => [x.at, x.text]), views.map((x) => [time(x.at_s), said(x.sentence)]), `${size}: each row its time and the read's own sentence`);
      assert.equal((await parts())[0], partAt(views[0].at_s).name, `${size}: under the name of the part that holds its time`);
      await good('taste, same view twice as rows');
      await p.shot(`${sz}-20c-taste-rows-same-view`);
      await keepsLines(p, `${size}: taste rows`);
      // A rule of one warning: one picture, its sentence on the right.
      await pick('taste:missing_group_introduction');
      c = await p.ev(chosenJs);
      assert.equal(c.name, 'Not introduced yet');
      assert.equal(c.sentence, '2 recurring group members do not appear yet in this cut.');
      tl = await p.ev(TILES);
      assert.deepEqual([tl.grid, tl.tiles.map((x) => x.at)], [true, ['0:00']], `${size}: one warning, one picture`);
      assert.deepEqual(await p.ev(cmdsJs), ['groups', 'play', 'goto'], `${size}: the only warning of its rule`);
      await good('taste, not introduced yet');
      // Up and Down cross from CHECKS into TASTE and back, as between NOTES and CHECKS.
      await pick('taste:long_hold_no_payoff');
      await p.key('up', 200);
      assert.equal(await p.ev("return document.querySelector('.pg-groups .grp-row.chosen-band')?.dataset.row;"), 'export:silent_stretch', `${size}: Up from the first taste rule goes to the last export row`);
      await p.key('down', 200);
      assert.equal(await p.ev("return document.querySelector('.pg-groups .grp-row.chosen-band')?.dataset.row;"), 'taste:long_hold_no_payoff', `${size}: Down comes back into TASTE`);
      await good('taste, back from the checks');
      // A cut off the beat among the checks names the clips it joins and no time inside them:
      // with the shots read its picture is the shot the cut goes to, where that shot starts.
      await head('checks');
      await pick('check:off_beat_cuts');
      const cuts = m.continuity.beat_sync.off_beat_cuts.slice().sort((a, b) => a.film_at_s - b.film_at_s);
      assert.notEqual(shotAt(cuts[0].film_at_s).clip, cuts[0].to_asset);
      await exactly(cuts[0].film_at_s, 'a cut off the beat among the checks');
      assert.equal(sentTo({ asset: cuts[0].to_asset, in: 0, out: 0.5 }), 0, `${size}: the clip from its start is not asked for when the shot gives the moment`);
      await p.key('enter');
      assert.deepEqual((await p.ev('return window.gotos;')).at(-1).part.id, cuts[0].scene, `${size}: Return still goes to the part`);
      await good('checks, a cut off the beat through the shots');

      // FLAGS: stretches of his footage proposed for a hold. A row a kind, its count the read's own.
      const flags = m.morning.proposals;
      const clock = (a, b) => (time(a) === time(b) ? time(a) : `${time(a)} to ${time(b)}`);
      const flagReads = () => d.reads.filter((x) => x.startsWith('flags') && x !== 'flags?limit=1');
      await head('flags');
      assert.deepEqual(await p.ev(rowsJs), [['Strangers', 260], ['Food', 120], ['Readable signs', 60], ['Number plates', 14], ['Private talk', 6]], `${size}: the kinds of flag, each with the read's count`);
      // The heading pressed shows its first kind, and only that one is read, with the clips of its stretches.
      assert.deepEqual(flagReads(), ['flags?kind=strangers&limit=200'], `${size}: the first kind's first page, and no other`);
      const clipReads = () => d.reads.filter((x) => x.startsWith('media'));
      for (let k = 0; k < 100 && !clipReads().length; k++) await pause(100);
      await pause(200);
      const others = clipReads().length;
      await pick('flags:number_plate');
      await p.wait("return document.querySelectorAll('.rv-tile').length > 3 && document.querySelector('.rv-rows dd[data-row=stretch]')");
      const plates = flags.filter((x) => x.kind === 'number_plate');
      assert.deepEqual(flagReads().slice(1), ['flags?kind=number_plate&limit=200'], `${size}: the chosen kind's first page`);
      await pause(400);
      const idsOf = (list) => list.flatMap((x) => x.split('ids=')[1].split(','));
      const [before, asked] = [idsOf(clipReads().slice(0, others)), idsOf(clipReads().slice(others))];
      assert.deepEqual(asked.sort(), [...new Set(plates.map((x) => x.asset))].filter((x) => !before.includes(x)).sort(), `${size}: only the clips of the stretches shown, each read once`);
      c = await p.ev(chosenJs);
      assert.equal(c.name, 'Number plates');
      assert.equal(c.sub, '1 of 14');
      assert.deepEqual(c.order, ['rv-name', 'rv-sub', 'rv-rows'], `${size}: the name, which of how many, the facts: no reason sentence`);
      assert.equal(labelOf(plates[0].asset), null);
      assert.deepEqual(c.rows, { Stretch: clock(plates[0].in_s, plates[0].out_s) }, `${size}: a stretch of a clip with no label but its file name: from when to when alone, no place or part in the film`);
      // Pictures of the clips, the stretch under each; no sentence anywhere.
      tl = await p.ev(TILES);
      assert.ok(tl.grid, `${size}: flags as pictures`);
      assert.deepEqual(tl.tiles.map((x) => x.at), plates.slice(0, tl.tiles.length).map((x) => clock(x.in_s, x.out_s)), `${size}: under each picture its stretch, in the read's order`);
      assert.deepEqual(await parts(), [], `${size}: no part's name over the footage`);
      assert.doesNotMatch(await p.ev("return document.querySelector('.review-page').innerText;"), /number plate visible|detected|group person key|in frame/i, `${size}: no reason of the read on the screen`);
      assert.deepEqual(await p.ev(cmdsJs), ['groups', 'lines', 'play'], `${size}: a stretch of the footage has no place in the film to go to`);
      let pic = await p.wait(picJs);
      assert.equal(pic.file, fileOf(plates[0].asset), `${size}: the clip's own picture`);
      assert.equal(sentTo({ asset: plates[0].asset, in: plates[0].in_s, out: plates[0].in_s + 0.5 }), 1, `${size}: the clip's still where the stretch starts`);
      tl = await tilesReady();
      assert.deepEqual(tl.tiles.filter((x) => x.inView).map((x) => x.pic.file), plates.slice(0, tl.tiles.filter((x) => x.inView).length).map((x) => fileOf(x.asset)), `${size}: each picture its own clip's`);
      await good('flags, number plates, a clip with no label');
      await p.shot(`${sz}-22-flags-number-plates-no-label`);
      // The second is held already and has a label; the third has the long label, whole on the right.
      await p.key('right');
      c = await p.ev(chosenJs);
      assert.deepEqual(c.rows, { Clip: labelOf(plates[1].asset), Stretch: clock(plates[1].in_s, plates[1].out_s), Hold: 'Already held' }, `${size}: a labelled clip, held already`);
      assert.ok((await p.ev(TILES)).tiles[1].chosen, `${size}: Right moves to the next picture`);
      await p.key('right');
      c = await p.ev(chosenJs);
      assert.equal(c.rows.Clip, LONG_LABEL);
      assert.equal(c.rows.Hold, undefined);
      await good('flags, a long label');
      await p.shot(`${sz}-22b-flags-long-label`);
      await p.key('enter');
      assert.equal((await p.ev('return window.gotos;')).length, 3, `${size}: Return does nothing on a stretch of the footage`);
      // A kind longer than one page: 200 in hand, counted in full; the next page only once the
      // last row in hand comes into view.
      await pick('flags:strangers');
      await p.wait("return document.querySelectorAll('.rv-tile').length > 3");
      assert.equal(flagReads().length, 2, `${size}: what was read of it stands`);
      assert.equal((await p.ev(chosenJs)).sub, '1 of 260', `${size}: which of all the read counts, not of those in hand`);
      tl = await p.ev(TILES);
      roomFor(tl, 200, `${size}: 200 pictures in hand`);
      await pause(400);
      const strangers = flags.filter((x) => x.kind === 'strangers');
      const inView = tl.tiles.filter((x) => x.inView).length;
      const sentOf = strangers.filter((x) => sentTo({ asset: x.asset, in: x.in_s, out: x.in_s + 0.5 })).length;
      assert.ok(inView <= mostIn(tl) && sentOf >= 1 && sentOf <= mostIn(tl), `${size}: stills only for the pictures in view (${sentOf} asked, ${inView} in view)`);
      await p.ev("document.querySelector('.rv-list').scrollTop = 1e6;");
      await p.wait(`return document.querySelector('.rv-list').scrollHeight > ${tl.full + 400}`);
      assert.deepEqual(flagReads().slice(2), ['flags?kind=strangers&limit=400'], `${size}: the next page when the end comes into view`);
      roomFor(await p.ev(TILES), 260, `${size}: all 260 in hand`);
      await p.ev("document.querySelector('.rv-list').scrollTop = 1e6;");
      await pause(400);
      assert.equal(flagReads().length, 3, `${size}: no read past the last page`);
      tl = await tilesReady();
      assert.equal(Math.max(...tl.tiles.map((x) => x.i)), 259, `${size}: the last picture drawn`);
      await good('flags, strangers, the end of the list');
      await p.shot(`${sz}-23-flags-strangers-end`);
      await p.ev("document.querySelector('.rv-list').scrollTop = 0;");
      await pause(200);
      await p.key('up', 250);
      assert.equal(await p.ev("return document.querySelector('.pg-groups .grp-row.chosen-band')?.dataset.row;"), 'taste:missing_group_introduction', `${size}: Up from the first kind of flag goes to the last taste rule`);

      // FINAL CUT: Final Cut stored what the cut holds, and the edit table
      // has one fault. A row only for the list that holds something.
      await head('cut');
      assert.deepEqual(await p.ev(rowsJs), [['Cut list faults', 1]], `${size}: a row only for what holds something`);
      await pick('cut:faults');
      c = await p.ev(chosenJs);
      assert.equal(c.name, 'Cut list faults');
      assert.equal(c.sub, '1 of 1');
      assert.equal(c.sentence, 'Shot 45 leaves a hole before it that is not written as a gap.', `${size}: a fault in plain words naming its shot, not the checker's own`);
      await noRowWords('final cut, the one fault');
      // It names its row and no time: its shot gives where it is in the film, its part and its picture.
      const s45 = shots[44];
      assert.deepEqual(c.rows, { Where: time(s45.film_in_s), Part: partAt(s45.film_in_s).name }, `${size}: where its shot starts, and that part`);
      seen = await p.ev(SEEN);
      assert.deepEqual([seen.rows[0].at, seen.rows[0].text], [time(s45.film_in_s), c.sentence]);
      assert.deepEqual(await parts(), [partAt(s45.film_in_s).name]);
      await exactly(s45.film_in_s, 'final cut, the fault on row 45', s45);
      assert.deepEqual(await p.ev(cmdsJs), ['groups', 'play', 'goto']);
      await p.key('enter');
      assert.deepEqual((await p.ev('return window.gotos;')).at(-1), { part: { id: partAt(s45.film_in_s).id, name: partAt(s45.film_in_s).name }, film_s: s45.film_in_s }, `${size}: Return goes to the part of its shot`);
      await good('final cut, the one fault');
      await p.shot(`${sz}-24-final-cut-fault`);
      await p.key('up', 250);
      assert.equal(await p.ev("return document.querySelector('.pg-groups .grp-row.chosen-band')?.dataset.row;"), 'flags:private_talk', `${size}: Up from Final Cut goes to the last kind of flag`);

      assert.deepEqual(d.refused.filter((x) => !x.endsWith('/api/board/stills')), [], `${size}: no read refused`);
      assert.deepEqual(d.refusedStills, [], `${size}: no still the daemon would refuse`);
      assert.equal(d.most(), 1, `${size}: one stills call at a time`);
      assert.ok(d.stillCalls.every((k) => k >= 1 && k <= 24), `${size}: at most 24 stills a call`);
      await p.close();

      // Final Cut stored some shots otherwise: a row for each list that holds something, the most
      // first, each difference a sentence from its numbers and those as facts.
      const dd = await serveReview({ ...madeReview(), morning: madeMorning({ cut: 'differs' }) });
      servers.push(dd);
      const q = await open(chrome, `${dd.url}review-test.html`, { width: w, height: hgt });
      await q.wait("return document.querySelector('.pg-groups .grp-strip[data-section=cut] .grp-count')?.textContent === '10' && document.querySelector('.rv-line')");
      await q.ev("document.querySelector('.pg-groups .grp-strip[data-section=cut]').click();");
      await pause(150);
      assert.deepEqual(await q.ev(rowsJs), [['Frame drifts', 3], ['Level mismatches', 2], ['Cut list faults', 2], ['Missing in Final Cut', 1], ['Extra in Final Cut', 1], ['Speed mismatches', 1]], `${size}: Final Cut's rows, the most first`);
      // Pressed on a slow Mac, before the checks and the notes are read: it stays open when they come.
      let come;
      const ds = await serveReview({ ...madeReview(), morning: madeMorning({ cut: 'differs' }), held: new Promise((r) => { come = r; }) });
      servers.push(ds);
      const s = await open(chrome, `${ds.url}review-test.html`, { width: w, height: hgt });
      await s.wait("return document.querySelector('.pg-groups .grp-strip[data-section=cut] .grp-count')?.textContent === '10'");
      assert.equal(await s.ev("return document.querySelectorAll('.rv-line').length;"), 0, `${size}: the notes are not read yet`);
      await s.ev("document.querySelector('.pg-groups .grp-strip[data-section=cut]').click();");
      come();
      await s.wait("return document.querySelector('.rv-line')");
      assert.deepEqual((await s.ev(rowsJs)).map((x) => x[0]), ['Frame drifts', 'Level mismatches', 'Cut list faults', 'Missing in Final Cut', 'Extra in Final Cut', 'Speed mismatches'], `${size}: what he opened stays open when the rest is read`);
      assert.deepEqual(s.errors, []);
      await s.close();
      const told = {};
      for (const kind of ['frame_drifts', 'level_mismatches', 'faults', 'missing_in_fcp', 'speed_mismatches', 'extra_in_fcp']) {
        await q.ev(`document.querySelector('.pg-groups .grp-row[data-row="cut:${kind}"]').click();`);
        await pause(200);
        const x = await q.ev(chosenJs);
        const texts = (await q.ev(SEEN)).rows.map((r) => r.text);
        assert.equal(x.sentence, texts[0], `${size}: the chosen row's sentence whole on the right (${kind})`);
        told[kind] = { texts, rows: Object.fromEntries(Object.entries(x.rows).filter(([k]) => !['Where', 'Part'].includes(k))), where: x.rows.Where ?? null };
        noOverlap(await q.ev(TEXTS), w, hgt, `${size} final cut differs, ${kind}`);
        assert.deepEqual(await q.ev(UNCUT), [], `${size}: nothing cut (final cut differs, ${kind})`);
      }
      assert.deepEqual(told.frame_drifts, { texts: ['Shot 12 starts 1 frame late in Final Cut.', 'Shot 58 starts 2 frames early in Final Cut.', 'Shot 101 is 3 frames longer in Final Cut.'], rows: { Starts: '1 frame late' }, where: time(shots[11].film_in_s) }, `${size}: frame drifts, in the order of the film; the chosen one's numbers as facts, and where its shot starts`);
      assert.deepEqual(told.level_mismatches, { texts: ['Shot 30 plays at -3 dB in Final Cut, not -6 dB.', 'Shot 131 plays at -12.5 dB in Final Cut, not 0 dB.'], rows: { 'In the cut': '-6 dB', 'In Final Cut': '-3 dB' }, where: time(shots[29].film_in_s) });
      assert.deepEqual(told.faults.texts, ['Shot 45 leaves a hole before it that is not written as a gap.', 'The piece here overlaps the piece before it.'], `${size}: each fault names its shot, or no piece where it is no shot; footage used twice stands under CHECKS alone`);
      assert.deepEqual(told.missing_in_fcp, { texts: ['Shot 150 is in the cut and not in Final Cut.'], rows: {}, where: time(shots[149].film_in_s) });
      assert.deepEqual(told.speed_mismatches, { texts: ['Shot 77 runs at 50 percent of its speed in Final Cut, not 100 percent.'], rows: { 'In the cut': '100 percent', 'In Final Cut': '50 percent' }, where: time(shots[76].film_in_s) });
      // What is only in Final Cut is no shot of the cut: no place in the film, no picture made
      // up, nowhere to go to.
      assert.deepEqual(told.extra_in_fcp, { texts: ['Shot 151 is in Final Cut and not in the cut.'], rows: {}, where: null });
      assert.ok(await q.wait(noPicJs), `${size}: no picture for what is no shot of the cut`);
      assert.deepEqual(await q.ev(cmdsJs), ['groups']);
      assert.deepEqual(dd.stillAsks.filter((x) => x.asset === shots[149].clip), [{ asset: shots[149].clip, in: shots[149].source_in_s, out: half(shots[149].source_in_s + 0.5) }], `${size}: the missing shot's own clip where the shot starts`);
      // The fault on a piece that is no shot: its time says where, from the cut list itself.
      await q.ev("document.querySelector('.pg-groups .grp-row[data-row=\"cut:faults\"]').click();");
      await pause(200);
      await q.key('right');
      const g1 = await q.ev(chosenJs);
      assert.deepEqual([g1.sentence, g1.rows.Where, g1.rows.Part], ['The piece here overlaps the piece before it.', '8:20', 'The ridge walk over the lake'], `${size}: a fault on no shot, placed by its own time`);
      assert.doesNotMatch(await q.ev("return document.querySelector('.review-page').innerText;"), /\brows?\b|\btable\b/i, `${size}: no row or table on the screen (final cut differs)`);
      await keepsLines(q, `${size}: final cut rows`);
      await q.shot(`${sz}-25b-final-cut-fault-on-no-shot`);
      await q.ev("document.querySelector('.pg-groups .grp-row[data-row=\"cut:frame_drifts\"]').click();");
      await pause(250);
      await q.shot(`${sz}-25-final-cut-differs`);
      assert.deepEqual(q.errors, []);
      await q.close();

      // Nothing differs and no fault: the heading says so where its count would be, with no row;
      // the keys pass over it.
      const dm = await serveReview({ ...madeReview(), morning: madeMorning({ cut: 'matches' }) });
      servers.push(dm);
      const u = await open(chrome, `${dm.url}review-test.html`, { width: w, height: hgt });
      await u.wait("return document.querySelector('.pg-groups .grp-strip[data-section=cut]') && document.querySelector('.rv-line')");
      assert.deepEqual((await u.ev(headsJs)).at(-1), ['Final Cut', 'Matches'], `${size}: Final Cut matches`);
      assert.deepEqual(await u.ev("const c = document.querySelector('.pg-groups .grp-strip[data-section=cut] .grp-count'); const s = getComputedStyle(c); return [s.fontSize, s.color, s.textTransform];"), ['11px', INKS[2], 'none'], `${size}: said as a count is: label size, grey, not in capitals`);
      await u.ev("document.querySelector('.pg-groups .grp-strip[data-section=cut]').click();");
      await pause(150);
      assert.deepEqual((await u.ev(rowsJs)).filter((x) => /Final Cut|drift|mismatch|fault/i.test(x[0])), [], `${size}: no row under it`);
      noOverlap(await u.ev(TEXTS), w, hgt, `${size} final cut matches`);
      assert.deepEqual(await u.ev(UNCUT), [], `${size}: nothing cut (final cut matches)`);
      await u.shot(`${sz}-26-final-cut-matches`);
      await u.ev("document.querySelector('.pg-groups .grp-strip[data-section=flags]').click();");
      await pause(150);
      await u.ev("document.querySelector('.pg-groups .grp-row[data-row=\"flags:private_talk\"]').click();");
      await pause(250);
      await u.key('down', 250);
      assert.equal(await u.ev("return document.querySelector('.pg-groups .grp-row.chosen-band')?.dataset.row;"), 'flags:private_talk', `${size}: Down stops at the last row: a heading with no row is not moved onto`);
      assert.deepEqual(u.errors, []);
      await u.close();

      // No readback at all and an edit table with no fault: nothing to say, so no heading.
      const dt = await serveReview({ ...madeReview(), morning: madeMorning({ cut: 'table' }) });
      servers.push(dt);
      const v = await open(chrome, `${dt.url}review-test.html`, { width: w, height: hgt });
      await v.wait("return document.querySelector('.pg-groups .grp-strip[data-section=flags]') && document.querySelector('.pg-groups .grp-strip[data-section=taste]') && document.querySelector('.pg-groups .grp-strip[data-section=export]') && document.querySelector('.rv-line')");
      await pause(400);
      assert.deepEqual(dt.missing, ['/api/board/readback']);
      assert.ok(dt.reads.includes('edit-table'));
      assert.deepEqual((await v.ev(headsJs)).map((x) => x[0]), ['Notes', 'Checks', 'Export', 'Taste', 'Flags'], `${size}: no Final Cut heading when the readback is not there and the table has no fault`);
      assert.deepEqual(v.errors, []);
      await v.close();
      t.diagnostic(`${size}: the most lines alike in one column, left/middle/right: ${columns.join('; ')}`);
    }
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
    for (const x of servers) await x.close();
  }
});
