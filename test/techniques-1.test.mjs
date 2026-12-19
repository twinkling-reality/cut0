// Techniques (src/board/techniques.js), in headless Chrome on a stand-in daemon with made-up data
// (test/techniques-made.mjs), at 1380 by 800 and 1100 by 700:
//   - its frame, its one field and its three boxes are the Library's, measured on the Library opened on
//     the same daemon
//   - left: In your film and In other versions, each with its count, then the rules' headings; never a
//     technique's name, and nothing of what is not found. With no version made yet: In your footage
//   - middle: the open group's techniques as the pictures of the shots they stand on, the name whole under
//     each and under it in how many places it stands
//   - right: the shot in hand large, the name, what was measured there (or what its agent calls it), what
//     the technique does, its places as a strip (eight at a time, the film's first), where it is; Return
//     steps into the strip; Space plays the shot in its version, from where its sound comes in: in the movie
//     saved beside it, else in the piece cut0 makes, else the clip alone
//   - "/" asks an agent for the technique somewhere else; what is sent is read before it is sent, and what
//     was asked stands among its facts
//   - the field is the one way to what stands nowhere: names, whole, with nothing made up about them
//   - a middle longer than its box rests with the chosen one clear of the fade and a whole row at its top
//   - nothing is cut, overlaps or leaves its box; the sizes, weights, inks and fills are the design
//     sheet's (src/board/style.html) and every picture corner follows its one rule; a
//     column of the middle and the facts are never more than ten lines
//   - each read is sent once; no still twice; no answer of 400 or more, no console error, nothing off
//     this Mac.
// Set CUT0_TECHNIQUES_SHOTS to a folder for the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { madeTechniques, serveTechniques, STAND, STOOD } from './techniques-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_TECHNIQUES_SHOTS ?? null;
const KEYS = { left: ['ArrowLeft', 37], right: ['ArrowRight', 39], up: ['ArrowUp', 38], down: ['ArrowDown', 40], space: [' ', 32, 'Space'], enter: ['Enter', 13], esc: ['Escape', 27], slash: ['/', 191, 'Slash'], s: ['s', 83, 'KeyS'] };
const SIZES = [[1380, 800], [1100, 700]];
const near = (a, b, what, by = 0.6) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is ${b}`);

async function open(chrome, url, { width, height }) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  tab.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
  await tab.send('Runtime.enable').catch(() => {});
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 15000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const key = async (k, { settle = 120 } = {}) => {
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
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  return { tab, errors, ev, wait, key, shot, close: () => tab.send('Page.close').catch(() => {}) };
}

const rectJs = 'const rect = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };';
const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
// Every visible text and picture on the view as its own box, clipped to the box that scrolls it.
const BOXES = `${rectJs}
  const sel = '.tq-top .frame-title, .tq-top .tq-count, .tq-top .frame-view, .tq-top .frame-view-key, .tq-groups .grp-heading, .tq-groups .grp-text, .tq-groups .grp-count, .tq-line-name, .tq-more, .techniques p, .tq-rows dt, .tq-rows dd, .techniques .frame-command, .tq-cell-name, .tq-cell-count, .tq-line-count, .tq-new, .tq-cell .tq-pic, .tq-large, .tq-moment';
  const view = (e) => { let p = e; while (p) { const s = getComputedStyle(p); if (s.visibility === 'hidden' || s.display === 'none') return false; p = p.parentElement; } return true; };
  const box = (e) => { const r = rect(e); const scroller = e.closest('.tq-centre, .tq-groups, .tq-words'); if (scroller) { const s = rect(scroller); if (r.y + r.h <= s.y + 0.5 || r.y >= s.y + s.h - 0.5) return null; const y = Math.max(r.y, s.y); const b = Math.min(r.y + r.h, s.y + s.h); return { ...r, y, h: b - y }; } return r; };
  const all = [...document.querySelectorAll(sel)].filter((e) => view(e) && (e.matches('.tq-pic, .tq-large, .tq-moment') || e.textContent.trim()));
  return all.map((e) => ({ e: (e.className || e.tagName) + ':' + e.textContent.trim().slice(0, 24), r: box(e), kids: all.filter((k) => k !== e && e.contains(k)).length })).filter((x) => x.r && x.r.w > 0 && x.r.h > 0);`;
// Every text that is cut: wider or taller than its box. A technique's name in a column and a
// fact's value are one line that may end in an ellipsis, and a name under a picture has two lines
// before it may; those are held to their own rules (ONE_LINE, UNDER).
const CUT = `return [...document.querySelectorAll('.tq-groups .grp-text, .tq-groups .grp-heading, .tq-kind, .tq-more, .tq-name, .tq-def, .tq-plain, .tq-top .frame-title, .tq-top .tq-count, .tq-words, .tq-strip')].filter((e) => e.offsetParent && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)).map((e) => e.className + ':' + e.textContent.slice(0, 30));`;
// Every technique's name in a column and every fact's value that breaks its rule: one line,
// inside its place, and where it is longer than its place cut with an ellipsis and nothing else.
const ONE_LINE = `${rectJs} return [...document.querySelectorAll('.tq-line-name, .tq-rows dd:not(.tq-long)')].map((e) => { const s = getComputedStyle(e); const r = rect(e); const p = rect(e.closest('.tq-line, .tq-rows'));
    return { t: e.textContent, lines: r.h / parseFloat(s.lineHeight), inside: r.x >= p.x - 0.5 && r.x + r.w <= p.x + p.w + 0.5, how: [s.whiteSpace, s.overflowX, s.textOverflow].join(' ') }; })
  .filter((x) => x.lines > 1.01 || !x.inside || x.how !== 'nowrap hidden ellipsis');`;
// Every technique's name under a picture that breaks its rule: inside its place, in at most two
// lines, cut (with an ellipsis) only past two.
const UNDER = `${rectJs} return [...document.querySelectorAll('.tq-cell .tq-cell-name')].map((e) => { const s = getComputedStyle(e); const r = rect(e); const p = rect(e.closest('.tq-cell'));
    return { t: e.textContent, lines: r.h / parseFloat(s.lineHeight), inside: r.x >= p.x - 0.5 && r.x + r.w <= p.x + p.w + 0.5 && r.y + r.h <= p.y + p.h + 0.5, clamp: s.webkitLineClamp }; })
  .filter((x) => x.lines > 2.01 || !x.inside || x.clamp !== '2');`;
// The longest stretch of lines of one kind with nothing between them: the groups on the left, the
// names in a column of the middle, the facts on the right.
const WALLS = `const run = (els, line) => { let best = 0; let n = 0; for (const e of els) { n = e.matches(line) ? n + 1 : 0; best = Math.max(best, n); } return best; };
  return { left: run([...document.querySelector('.tq-groups .grp-list').children], '.grp-row'), middle: Math.max(0, ...[...document.querySelectorAll('.tq-col')].map((c) => run([...c.children], '.tq-line'))), facts: document.querySelectorAll('.tq-rows dt').length };`;
// What is not on the design sheet: a text size other than 11 and 13, a weight other than 400, 500
// and 600, a text colour that is not one of the three inks, a fill that is not the page, the button,
// the empty picture or ink, an edge that is not one of its lines or ink, a shadow, a gradient; and a
// picture whose corner is not 0.35 of its shorter side, at most 28.
const SHEET = `const probe = document.createElement('i'); document.body.append(probe);
  const tone = (v) => { probe.style.color = 'var(' + v + ')'; return getComputedStyle(probe).color; };
  const inks = [tone('--ink'), tone('--ink-2'), tone('--ink-3')];
  const fills = ['rgba(0, 0, 0, 0)', tone('--page'), tone('--button'), tone('--chapter-empty'), tone('--ink')];
  const edges = [tone('--hair'), tone('--rule'), tone('--chapter-line'), tone('--ink')];
  const out = [];
  for (const e of document.querySelectorAll('.techniques, .techniques *')) {
    if (e.closest('.frame-views, .frame-commands')) continue;
    const s = getComputedStyle(e);
    if (s.display === 'none') continue;
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
      if (!['11px', '13px'].includes(s.fontSize)) out.push('size ' + s.fontSize + ' ' + e.className);
      if (!['400', '500', '600'].includes(s.fontWeight)) out.push('weight ' + s.fontWeight + ' ' + e.className);
      if (!inks.includes(s.color)) out.push('ink ' + s.color + ' ' + e.className);
    }
    // Where he is (style.html): the open section's bar in the blue or the rule's grey, the chosen row's band in the tint.
    const here = (e.matches('.grp-bar.here') && s.backgroundColor === tone('--here')) || (e.matches('.grp-bar') && s.backgroundColor === tone('--sign')) || (e.matches('.chosen-band') && s.backgroundColor === tone('--here-tint'));
    // The field while he is in it, as every field of the house.
    const typing = e.matches('input.field:focus') && s.backgroundColor === tone('--hair');
    if (!fills.includes(s.backgroundColor) && !here && !typing) out.push('fill ' + s.backgroundColor + ' ' + e.className);
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) if (parseFloat(s['border' + side + 'Width']) > 0 && s['border' + side + 'Style'] !== 'none' && !edges.includes(s['border' + side + 'Color'])) out.push('edge ' + s['border' + side + 'Color'] + ' ' + e.className);
    if (s.boxShadow !== 'none') out.push('shadow ' + e.className);
    if (/gradient/.test(s.backgroundImage)) out.push('gradient ' + e.className);
    if (e.matches('.tq-pic, .tq-large, .tq-moment')) {
      const w = parseFloat(e.style.width); const hh = parseFloat(e.style.height);
      const want = Math.min(0.35 * Math.min(w, hh), 28);
      if (Math.abs(parseFloat(e.style.getPropertyValue('--r')) - want) > 0.01 || Math.abs(parseFloat(s.borderTopLeftRadius) - want) > 0.01) out.push('corner ' + s.borderTopLeftRadius + ' on ' + w + ' by ' + hh);
    }
  }
  probe.remove(); return out;`;
// The pictures in view: how many places there are, how many hold a loaded picture and how many are
// the outlined place of one that has none; the same for the strip; and the large one when shown.
const PICTURES = `const box = document.querySelector('.tq-centre').getBoundingClientRect();
  const ok = (e) => { const i = e.querySelector('img'); return !!(i && i.complete && i.naturalWidth > 0); };
  const none = (e) => e.dataset.still === 'none';
  const pics = [...document.querySelectorAll('.tq-cell .tq-pic')].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; });
  const strip = [...document.querySelectorAll('.tq-moment')];
  const big = document.querySelector('.tq-large');
  return { tiles: pics.length, loaded: pics.filter(ok).length, none: pics.filter(none).length, strip: strip.length, stripLoaded: strip.filter(ok).length, stripNone: strip.filter(none).length, large: getComputedStyle(big).display === 'none' ? null : ok(big) };`;
// The left list: its headings, and its rows with their counts and which is open.
const LEFT = `const s = (e) => { const c = getComputedStyle(e); return [c.fontSize, c.fontWeight, c.color, c.textTransform].join(' '); };
  return { headings: [...document.querySelectorAll('.tq-groups .grp-strip')].map((e) => [e.querySelector('.grp-heading').textContent, e.classList.contains('open'), s(e)]),
    rows: [...document.querySelectorAll('.tq-groups .grp-row')].map((e) => [e.dataset.row, e.querySelector('.grp-text, .tq-new > span').textContent, e.querySelector('.grp-count')?.textContent ?? '', e.classList.contains('chosen-band'), s(e.querySelector('.grp-text, .tq-new > span'))]),
    text: document.querySelector('.tq-groups').textContent };`;
// The techniques in the middle as pictures, in the order they stand.
const TILES = `${rectJs} const probe = document.body.appendChild(document.createElement('span'));
  const out = [...document.querySelectorAll('.tq-cell')].map((e) => { const pic = e.querySelector('.tq-pic'); const name = e.querySelector('.tq-cell-name'); const s = getComputedStyle(name); const ps = getComputedStyle(pic);
    probe.style.cssText = 'position: absolute; visibility: hidden; white-space: pre; font: ' + s.font + '; letter-spacing: ' + s.letterSpacing; probe.textContent = name.textContent;
    return { id: e.dataset.id, name: name.textContent, r: rect(e), pic: rect(pic), still: pic.dataset.still, edge: ps.borderTopWidth, fill: ps.backgroundColor, chosen: e.classList.contains('chosen'), nameR: rect(name), style: [s.fontSize, s.lineHeight, s.fontWeight, s.color].join(' '),
      lines: Math.round(rect(name).h / parseFloat(s.lineHeight)), wide: probe.getBoundingClientRect().width, cut: name.scrollHeight > name.clientHeight + 1 || name.scrollWidth > name.clientWidth + 1 }; })
  .sort((a, b) => a.r.y - b.r.y || a.r.x - b.r.x);
  probe.remove(); return out;`;
// How a scrolled middle rests: how far it is scrolled, how many rows of pictures (or lines of the
// chosen one's column) stand through the top edge of what shows, which is the frame's top line, and
// how far the chosen one's foot is above the box's.
const RESTS = `${rectJs} const el = document.querySelector('.tq-centre'); const box = rect(el); const c = document.querySelector('.tq-cell.chosen, .tq-line.chosen'); const r = rect(c);
  const peers = c.matches('.tq-line') ? [...c.parentNode.children] : [...document.querySelectorAll('.tq-cell')];
  return { scrolled: el.scrollTop, cut: peers.map(rect).filter((x) => x.y < box.y + 7.5 && x.y + x.h > box.y + 8.5).length, under: box.y + box.h - (r.y + r.h) };`;
function noOverlap(boxes, W, H, size) {
  for (const b of boxes) assert.ok(b.r.x >= -0.5 && b.r.y >= -0.5 && b.r.x + b.r.w <= W + 0.5 && b.r.y + b.r.h <= H + 0.5, `${size}: ${b.e} inside the window (${JSON.stringify(b.r)})`);
  const leaves = boxes.filter((b) => !b.kids);
  for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
    assert.ok(!overlap(leaves[i].r, leaves[j].r), `${size}: ${leaves[i].e} ${JSON.stringify(leaves[i].r)} overlaps ${leaves[j].e} ${JSON.stringify(leaves[j].r)}`);
  }
}
// The frame's numbers at a window (frame.js), the Library's three boxes in it (library.js), and
// the Breakdown's pictures across in the middle one (breakdown.js: four, three in a narrow window).
function boxesAt(W, H) {
  const left = Math.round(0.05 * W);
  const line = Math.round(Math.max(44, 0.05 * H));
  const barTop = H - Math.round(0.08 * H) - 22;
  const mid = Math.round(W / 2);
  const groupsW = Math.round(Math.min(200, Math.max(176, 0.12 * W)));
  const gx = left + groupsW + 28;
  const gw = mid - 20 - gx - 14;
  const cols = Math.min(4, Math.max(3, Math.floor((gw + 12) / 76)));
  return { left, right: W - left, top: line + 16, barTop, bottom: barTop - 20, below: line + 16 + 52, listR: left + groupsW, gx, gw, midR: mid - 20, rightX: mid + 20, rw: W - left - mid - 20, cols, cw: Math.floor((gw - (cols - 1) * 12) / cols) };
}
// Nothing cut, nothing overlapping, nothing off the sheet, no wall of text; the three boxes keep to
// their places. `wall` is the longest stretch of names the middle may hold in one column: ten, but
// where the test has unfolded the names of a read that gives no kinds.
async function clean(p, W, H, size, wall = 10) {
  const B = boxesAt(W, H);
  const boxes = await p.ev(BOXES);
  noOverlap(boxes, W, H, size);
  assert.deepEqual(await p.ev(CUT), [], `${size}: no text cut`);
  assert.deepEqual(await p.ev(ONE_LINE), [], `${size}: every name in a column and every fact's value on one line inside its place`);
  assert.deepEqual(await p.ev(UNDER), [], `${size}: every name under a picture inside its place, in at most two lines`);
  assert.deepEqual(await p.ev(SHEET), [], `${size}: nothing that is not on the design sheet`);
  const walls = await p.ev(WALLS);
  assert.ok(walls.left <= 8 && walls.facts <= 8 && walls.middle <= wall, `${size}: no wall of text (${JSON.stringify(walls)})`);
  const [words, cmds, groups, big] = await p.ev(`${rectJs} const b = document.querySelector('.tq-large'); return [rect(document.querySelector('.tq-words')), rect(document.querySelector('.techniques .frame-commands')), rect(document.querySelector('.tq-groups')), getComputedStyle(b).display === 'none' ? null : rect(b)];`);
  assert.ok(words.y + words.h <= cmds.y, `${size}: the words end above the commands`);
  assert.ok(words.x >= B.rightX - 0.5 && words.x + words.w <= B.right + 0.5, `${size}: the words inside the right box`);
  assert.deepEqual([groups.x, groups.x + groups.w], [B.left, B.listR], `${size}: the list in its box`);
  if (big) {
    assert.deepEqual([big.x, big.y], [B.rightX, B.top], `${size}: the large picture at the top of the right box`);
    assert.ok(big.x + big.w <= B.right + 0.5 && big.y + big.h <= B.bottom + 0.5, `${size}: the large picture inside the right box`);
  } else assert.deepEqual([words.x, words.y], [B.rightX, B.top], `${size}: with no picture the words start at the top of the right box`);
  for (const b of boxes.filter((x) => /tq-pic|tq-cell|tq-line|tq-kind|tq-more|tq-plain/.test(x.e))) assert.ok(b.r.x >= B.gx - 0.5 && b.r.x + b.r.w <= B.midR + 0.5, `${size}: ${b.e} inside the middle box (${JSON.stringify(b.r)})`);
  for (const b of boxes.filter((x) => /tq-moment|tq-name|tq-def/.test(x.e))) assert.ok(b.r.x >= B.rightX - 0.5 && b.r.x + b.r.w <= B.right + 0.5, `${size}: ${b.e} inside the right box (${JSON.stringify(b.r)})`);
  assert.equal(await p.ev("return document.querySelectorAll('.techniques .frame-command:not([data-command=back])').length;") <= 4, true, `${size}: at most four commands and the way back`);
  assert.equal(await p.ev("return [...document.querySelectorAll('.techniques .frame-command')].some((e) => e.textContent === 'EscFilm');"), false, `${size}: no Esc FILM`);
}

const LABEL = (data, id) => data.concepts.find((c) => c.id === id).prefLabel;
const DOES = (data, id) => data.concepts.find((c) => c.id === id).scopeNote;
const NAME = (data, id) => data.clips.find((c) => c.id === id).name;
const places = (n) => `${n} place${n === 1 ? '' : 's'}`;
const left = (p) => p.ev("return [...document.querySelectorAll('.tq-groups .grp-strip')].map((e) => [e.querySelector('.grp-heading').textContent, e.querySelector('.grp-count')?.textContent ?? '', e.classList.contains('open')]);");
const tiles = (p) => p.ev("return [...document.querySelectorAll('.tq-cell')].map((e) => [e.dataset.id, e.querySelector('.tq-cell-name').textContent, e.querySelector('.tq-cell-count')?.textContent ?? null, e.classList.contains('chosen')]);");
const told = (p) => p.ev("return [...document.querySelectorAll('.tq-words > p')].map((e) => e.textContent);");
const rows = (p) => p.ev("return Object.fromEntries([...document.querySelectorAll('.tq-rows dd')].map((e) => [e.dataset.row, e.previousElementSibling.textContent + ': ' + e.textContent]));");
const strip = (p) => p.ev("return [...document.querySelectorAll('.tq-moment')].map((e) => [Number(e.dataset.example), e.dataset.asset, e.classList.contains('on')]);");
const lines = (p) => p.ev("return [...document.querySelectorAll('.tq-line')].map((e) => [...e.children].filter((x) => x.offsetParent).map((x) => x.textContent));");
const labels = (p) => p.ev("return [...document.querySelectorAll('.techniques .frame-command')].map((e) => e.querySelector('.frame-label').textContent);");
const large = (p) => p.ev("const e = document.querySelector('.tq-large'); return getComputedStyle(e).display === 'none' ? null : e.dataset.asset;");
const video = (p) => p.ev("const v = document.querySelector('.tq-video'); return v && { src: new URL(v.src).pathname, at: v.currentTime, paused: v.paused };");
const type = (p, text) => p.ev(`const f = document.activeElement; f.value = ${JSON.stringify(text)}; f.dispatchEvent(new Event('input', { bubbles: true }));`);
const ready = (p) => p.wait("return !!document.querySelector('.tq-groups .grp-strip') && !!document.querySelector('.tq-name, .tq-plain')");
// Every picture in view loaded or shown as having none, the strip's and the large one too.
const filled = (p) => p.wait(`const s = (() => { ${PICTURES} })(); return s.tiles > 0 && s.loaded + s.none === s.tiles && s.stripLoaded + s.stripNone === s.strip;`);

async function served(t, opts, more, run) {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-techniques-clip-')));
  const data = madeTechniques(opts);
  const d = await serveTechniques(data, { clipDir, ...more });
  const chrome = await launchChrome();
  try { await run({ data, d, chrome }); } finally { await chrome.close(); await d.close(); fs.rmSync(clipDir, { recursive: true, force: true }); }
}
// Nothing refused, asked twice or said on the console, and nothing asked of another place.
async function quiet(p, d, allowed = []) {
  assert.deepEqual(p.errors, [], 'nothing on the console');
  assert.deepEqual(d.refused.filter((x) => !allowed.includes(x)), [], 'no read is refused');
  assert.deepEqual(d.refusedStills, [], 'every still is asked inside its clip');
  for (const [k, n] of d.asked) assert.equal(n, 1, `asked once: ${k}`);
  assert.deepEqual(await p.ev("return performance.getEntriesByType('resource').map((r) => new URL(r.name)).filter((u) => u.origin !== location.origin).map(String);"), [], 'nothing off this Mac');
}

test('where the techniques of his film stand: groups left, the shots they stand on, the one in hand on the right', { skip, timeout: 600000 }, async (t) => {
  await served(t, {}, { lanes: [{ lane: 'lane-maker', scopes: ['read', 'propose'], tokens: { live: 1, minted: new Date().toISOString() }, last_call: new Date().toISOString() }] }, async ({ data, d, chrome }) => {
    for (const [W, H] of SIZES) {
      const size = `${W}x${H}`;
      const B = boxesAt(W, H);
      const lib = await open(chrome, `${d.url}?view=library`, { width: W, height: H });
      await lib.wait("return !!document.querySelector('.lib-top .frame-views') && !!document.querySelector('.lib-cell')");
      const at = `${rectJs} return ['search', 'groups'].map((k) => rect(document.querySelector('.KIND-' + k)));`;
      const boxes = await lib.ev(at.replace('KIND', 'lib'));
      await lib.close();
      d.reads.length = 0;
      const p = await open(chrome, d.url, { width: W, height: H });
      await ready(p);
      await filled(p);
      const mine = await p.ev(at.replace('KIND', 'tq'));
      for (const [k, what] of ['the field', 'the list'].entries()) for (const side of ['x', 'y', 'w']) near(mine[k][side], boxes[k][side], `${size}: ${what} stands where the Library's does, ${side}`);

      // Left: where they stand, never what does not; the rules' headings under them.
      const groups = await left(p);
      assert.deepEqual(groups.slice(0, 2), [['In your film', String(STAND.film.length), true], ['In other versions', '2', false]], size);
      assert.equal(groups.some(([h]) => /Met|Not found/.test(h)), false);
      // Middle: each by the shot it stands on, what was measured as it comes; the J-cut of another version is the film's already.
      assert.deepEqual(await tiles(p), STAND.film.map(([id, n], i) => [id, LABEL(data, id), places(n), i === 0]), size);
      const [j] = data.places.film;
      assert.equal(await large(p), j.places[0].clip);
      // Right: measured there, what it does, and where.
      assert.deepEqual(await told(p), ['J-cut', STOOD.line('j-cut', 0), DOES(data, 'j-cut')]);
      assert.deepEqual(await rows(p), { where: 'In your film: Shot 1 of Ferry, Third try', place: 'Place: 1 of 10', clip: `Clip: ${NAME(data, j.places[0].clip)}`, also: 'Also called: audio lead, split edit (sound first), pre-lap' });
      assert.deepEqual((await strip(p)).map(([i, , on]) => [i, on]), Array.from({ length: 8 }, (_, i) => [i, i === 0]));
      assert.deepEqual(await labels(p), ['Techniques', 'Places', 'Play', 'Ask for it']);
      await clean(p, W, H, size);
      await p.shot(`film-${W}`);

      // Through its places: the film's, then those of the other versions.
      await p.key('enter');
      assert.deepEqual(await labels(p), ['Places', 'Play', 'Ask for it', 'Back']);
      for (let i = 0; i < 10; i++) await p.key('right', { settle: 40 });
      const other = data.places.other[0].places;
      assert.deepEqual([(await rows(p)).where, (await rows(p)).place], [`Other version: Shot 1 of ${other[0].part}, First try`, 'Place: 1 of 4']);
      assert.deepEqual((await strip(p)).map(([i]) => i), [8, 9, 10, 11, 12, 13]);
      await filled(p);
      await clean(p, W, H, `${size} in the strip`);
      await p.key('esc');
      assert.equal((await labels(p)).at(-1), 'Ask for it');

      // What only its agent says is said to be that, in the agent's words, or once where they are the same.
      for (const _ of [1, 2, 3, 4]) await p.key('right', { settle: 60 });
      assert.deepEqual((await told(p)).slice(0, 2), ['Match cut', 'Match cut on the round shape, its agent says.']);
      await p.key('right');
      assert.deepEqual((await told(p)).slice(0, 2), [LABEL(data, 'cut-on-beat'), 'Its agent says so.']);
      await p.key('right');
      assert.deepEqual(await strip(p), [], 'one place needs no strip');
      assert.equal('place' in await rows(p), false);
      await p.key('right');
      assert.equal((await tiles(p)).findIndex((x) => x[3]), 6, 'the last is the last');

      // In other versions: what the film has not.
      await p.key('down');
      await filled(p);
      assert.deepEqual((await tiles(p)).map(([id, , n]) => [id, n]), [['smash-cut', '2 places'], ['push-in', '1 place']]);
      assert.match((await rows(p)).where, /^Other version: Shot 1 of /);
      await clean(p, W, H, `${size} other versions`);
      await p.shot(`other-${W}`);
      await p.key('esc');
      await p.wait('return window.closedView === true');
      for (const r of ['/api/board/techniques', '/api/board/concepts', '/api/board/rules?', '/api/board/asks']) assert.equal(d.reads.filter((x) => x.includes(r)).length, 1, `${size}: ${r} is read once`);
      await quiet(p, d);
      await p.close();
      d.asked.clear();
    }
  });
});

test('Space plays the shot in its version with the sound that comes in early, as saved beside it or as cut0 makes it', { skip, timeout: 300000 }, async (t) => {
  await served(t, {}, {}, async ({ data, d, chrome }) => {
    const p = await open(chrome, d.url, { width: 1380, height: 800 });
    await ready(p);
    await filled(p);
    const [, second] = data.places.film[0].places;
    // The first place's version was saved with its movie, which begins a second before its first shot.
    await p.key('space');
    await p.wait("return document.querySelector('.tq-video')?.currentTime > 1.1");
    assert.equal(d.pieces.length, 0);
    assert.deepEqual(await labels(p), ['Techniques', 'Places', 'Stop', 'Ask for it', 'Back']);
    await p.key('esc');
    assert.equal(await video(p), null);
    // The second place's was not: cut0 makes the piece, from where its sound is heard.
    await p.key('enter');
    await p.key('right');
    await p.key('space', { settle: 60 });
    assert.equal((await told(p)).at(-1), 'Being made');
    await p.wait("return document.querySelector('.tq-video')?.currentTime > 0.1", 8000);
    assert.deepEqual(d.pieces, [{ project: 'film', recipe: 'range', of: { branch: second.version, in: second.play_from_s, out: second.to_s } }]);
    assert.equal((await told(p)).includes('Being made'), false);
    // Another place stops it; the same again is not made again.
    await p.key('left');
    assert.equal(await video(p), null);
    await p.key('right');
    await p.key('space');
    await p.wait("return document.querySelector('.tq-video')?.currentTime > 0.1");
    assert.equal(d.pieces.length, 1);
    await quiet(p, d);
  });
  await served(t, {}, { pieceFails: true }, async ({ data, d, chrome }) => {
    const p = await open(chrome, d.url, { width: 1380, height: 800 });
    await ready(p);
    await p.key('enter');
    await p.key('right');
    await p.key('space');
    await p.wait("return document.querySelector('.tq-video')?.currentTime > 1");
    assert.equal(d.pieces.length, 1, 'where no piece can be made, the shot alone');
    assert.equal(data.places.film[0].places[1].in_s, 1);
    await quiet(p, d);
  });
});

test('"/" asks an agent for it somewhere else, and the page says that it was asked', { skip, timeout: 300000 }, async (t) => {
  for (const there of [true, false]) {
    const now = new Date().toISOString();
    await served(t, {}, { lanes: there ? [{ lane: 'lane-maker', scopes: ['read', 'propose'], tokens: { live: 1, minted: now }, last_call: now }] : [] }, async ({ d, chrome }) => {
      const p = await open(chrome, d.url, { width: 1100, height: 700 });
      await ready(p);
      await filled(p);
      await p.key('slash');
      await p.wait("return document.querySelector('.tq-ask .chapter-ask-field')?.placeholder.length > 10");
      const panel = await p.ev(`${rectJs} const e = document.querySelector('.tq-ask .chapter-ask'); return { head: e.querySelector('.ask-head-name').textContent, says: e.querySelector('.ask-answer').textContent, field: e.querySelector('.chapter-ask-field').placeholder, r: rect(e), words: rect(document.querySelector('.tq-words')) };`);
      assert.deepEqual([panel.head, panel.says, panel.field], ['J-cut', 'Use this technique in another place too: J-cut.', there ? 'Add words for the agent that made it' : 'No chat is connected to this film']);
      await p.shot(`ask-${there ? 'heard' : 'nobody'}`);
      assert.ok(panel.words.y + panel.words.h <= panel.r.y + 0.5, `no word under the panel (${JSON.stringify(panel)})`);
      assert.ok(panel.r.y + panel.r.h <= boxesAt(1100, 700).bottom + 0.5);
      assert.deepEqual(await labels(p), ['Send', 'Close']);
      // Nothing is sent by opening and closing it.
      await p.key('esc');
      assert.deepEqual(d.acts, []);
      assert.deepEqual(await labels(p), ['Techniques', 'Places', 'Play', 'Ask for it']);
      await p.key('slash');
      await p.wait("return document.activeElement?.matches('.chapter-ask-field')");
      await type(p, 'Where she gets on the boat.');
      await p.key('enter');
      await p.wait("return !!document.querySelector('.tq-rows dd[data-row=asked]')");
      assert.deepEqual(d.acts, [{ op: 'ask_agent', project: 'film', text: 'Use this technique in another place too: J-cut. Where she gets on the boat.', ...(there ? { lane: 'lane-maker' } : {}) }]);
      await p.wait("return !!document.querySelector('.tq-rows dd[data-row=waits]')");
      assert.equal((await rows(p)).waits, there ? 'Waits for: The agent it was sent to' : 'Waits for: No chat is connected');
      await p.key('right');
      assert.equal('asked' in await rows(p), false, 'only the technique he asked for');
      await quiet(p, d);
    });
  }
});

test('what stands nowhere is never listed: the field finds it, says what it is and does, and it can be asked for', { skip, timeout: 300000 }, async (t) => {
  await served(t, {}, {}, async ({ data, d, chrome }) => {
    for (const [W, H] of SIZES) {
      const p = await open(chrome, d.url, { width: W, height: H });
      await ready(p);
      await filled(p);
      const all = await p.ev("return document.querySelector('.techniques').textContent;");
      for (const id of ['fade', 'smash-cut', 'bookend', 'voice-over']) assert.equal(all.includes(LABEL(data, id)), false, `${id} is not on the page`);
      await p.key('s');
      await type(p, 'cut');
      await p.wait("return !!document.querySelector('.tq-line')");
      // By name first, and of those the ones that stand somewhere, with how often; names whole.
      const found = await lines(p);
      assert.ok(found.length > 6 && found.length <= 20, `${found.length} found`);
      assert.equal(found.some(([n]) => n === 'J-cut') && found.some(([n]) => n === 'Smash cut'), true);
      if (W === 1380) assert.deepEqual(found.find(([n]) => n === 'J-cut'), ['J-cut', '10 places']);
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.tq-line-name')].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent);"), [], 'no name is cut');
      assert.deepEqual(await left(p).then((l) => l.filter((x) => x[2])), [], 'no group is open meanwhile');
      await clean(p, W, H, `${W} search`);
      await p.shot(`search-${W}`);
      await type(p, 'fade to black');
      await p.key('enter');
      assert.deepEqual(await told(p), [LABEL(data, 'fade'), data.concepts.find((c) => c.id === 'fade').definition, DOES(data, 'fade')]);
      assert.equal(await large(p), null);
      assert.deepEqual(Object.keys(await rows(p)), ['also'], 'nothing is said of a place it has not');
      assert.deepEqual(await labels(p), ['Groups', 'Ask for it', 'Back'], 'the arrows have nowhere to go from the only one');
      await p.key('slash');
      assert.equal(await p.ev("return document.querySelector('.tq-ask .ask-answer').textContent;"), 'Use this technique in the film: Fade in and fade out.');
      await p.key('esc');
      await type(p, '');
      await p.key('s');
      await type(p, 'no such thing');
      assert.equal(await p.ev("return document.querySelector('.tq-plain')?.textContent;"), 'No technique is called that.');
      await p.key('esc');
      await p.wait("return !!document.querySelector('.tq-cell[data-id=j-cut].chosen')");
      assert.equal(await p.ev("return document.querySelector('.tq-search-field').value;"), '');
      await quiet(p, d);
      await p.close();
      d.asked.clear();
    }
  });
});

test('a middle longer than its box rests on a whole row with the chosen one clear of the fade', { skip, timeout: 300000 }, async (t) => {
  await served(t, { many: true }, {}, async ({ data, chrome, d }) => {
    const p = await open(chrome, d.url, { width: 1100, height: 700 });
    await ready(p);
    assert.equal((await left(p))[0][1], String(data.places.film.length));
    const n = data.places.film.length;
    for (let i = 1; i < n; i++) {
      await p.key('right', { settle: 40 });
      const s = await p.ev(RESTS);
      assert.ok(s.cut === 0 && s.under >= 31.5, `technique ${i + 1}: ${JSON.stringify(s)}`);
    }
    assert.equal((await tiles(p)).at(-1)[3], true);
    for (let i = 1; i < n; i++) await p.key('left', { settle: 20 });
    assert.equal((await p.ev(RESTS)).scrolled, 0);
    await clean(p, 1100, 700, 'many');
  });
});

test('with no version made yet: what was measured in the footage; before it was read, one line; and a read that fails says so', { skip, timeout: 300000 }, async (t) => {
  await served(t, { stands: false }, {}, async ({ data, d, chrome }) => {
    const p = await open(chrome, d.url, { width: 1380, height: 800 });
    await ready(p);
    await filled(p);
    const found = data.concepts.filter((c) => c.measured_count).sort((a, b) => b.measured_count - a.measured_count);
    assert.deepEqual((await left(p))[0], ['In your footage', String(found.length), true]);
    assert.deepEqual((await tiles(p)).slice(0, 2).map((x) => [x[0], x[2]]), found.slice(0, 2).map((c) => [c.id, `${c.measured_count.toLocaleString('en-US')} moments`]));
    const first = found[0];
    assert.deepEqual((await told(p)).slice(0, 2), [first.prefLabel, first.definition]);
    assert.equal((await rows(p)).place, 'Moment: 1 of 8');
    await p.key('space');
    await p.wait(`return document.querySelector('.tq-video')?.currentTime > ${first.measured_examples[0].from_s}`);
    await clean(p, 1380, 800, 'footage');
    await quiet(p, d);
  });
  await served(t, { stands: false, measured: false }, {}, async ({ d, chrome }) => {
    const p = await open(chrome, d.url, { width: 1380, height: 800 });
    await ready(p);
    assert.equal(await p.ev("return document.querySelector('.tq-plain')?.textContent ?? document.querySelector('.tq-said')?.textContent ?? null;"), 'Nothing analysed yet');
    await quiet(p, d);
  });
  await served(t, {}, { broken: true }, async ({ d, chrome }) => {
    const p = await open(chrome, d.url, { width: 1380, height: 800 });
    await p.wait("return !!document.querySelector('.tq-said')");
    assert.match(await p.ev("return document.querySelector('.tq-said').textContent;"), /^The techniques could not be read\./);
    assert.deepEqual(await tiles(p), []);
    assert.equal(d.failed.length, 1);
  });
});
