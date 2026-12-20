// The Breakdown (src/board/breakdown.js), in headless Chrome on a stand-in daemon with made-up reads
// (test/breakdown-made.mjs): it opens on its own test page; the top line gives
// the film's length; the six lists show the read's counts; the open list's members are pictures at
// their own shape, most time first, each with its name and time, only those in view in the page and
// asked for in one ask of at most 24; a person whose face the read places is a square picture of
// the face (the face in its middle, the square 2.4 face heights across, never past the frame), and
// large on the right the whole frame with the chosen mark round the face; the list, the pictures and the large picture sit in the
// Library's boxes, the frame's top line and command row where the Library's are; the chosen one's
// rows and its time in every part match the read; upright, wide, square and very wide pictures
// follow the Library's rule; a thing no clip shows has no picture, and a list with no picture at
// all is rows of words; no text is cut and no two texts overlap at two window sizes in every state;
// every key and every command does what it says; R NAME sends exactly one name_person and the name
// then shows everywhere; the empty states say so in plain words; in every state nothing drawn is
// outside the design sheet's sizes, weights, inks, fills, edges and corners; no page error, no
// refused answer, nothing sent outside this Mac. Shots go to CUT0_BREAKDOWN_SHOTS.
//
// That first test runs on a daemon that answers none of the newer reads (404, as an
// older daemon), so it is also the proof that the view is as it was without them. The tests after it
// turn them on: a person's best moments from people-moments, eight at a time in the Library's row
// of moments, with the counts of moments alone and speaking; a place's clips and where they have
// the place from, a picture for a place that had none, and the places only the places read names;
// the songs the film plays, in film order under the part each first plays in, with their length,
// tempo and where each gives way to the next.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { madePresence, madeClips, barePresence, serveBreakdown, shapeName, madeFaces, madeMoments, madePlaces, madeSongs, keyOf, ADDED, HARBOUR, SONGS, COUNTS, PARTS, TITLE, NO_PICTURE, GONE, NOT_JOINED } from './breakdown-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_BREAKDOWN_SHOTS ?? null;
const KEYS = { left: ['ArrowLeft', 37], right: ['ArrowRight', 39], up: ['ArrowUp', 38], down: ['ArrowDown', 40], enter: ['Enter', 13], esc: ['Escape', 27], r: ['r', 82, 'KeyR'] };
const SIZES = [[1380, 800], [1100, 700]];
// A length and a share as breakdown.js says them (the module needs a page, so it is not imported).
const span = (t) => {
  const x = Math.max(0, Number(t) || 0);
  if (x > 0 && x < 0.5) return 'under 1 s';
  const s = Math.round(x);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
  const m = Math.round(s / 60);
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
const inClips = (n) => `${n} clip${Number(n) === 1 ? '' : 's'}`;
const percent = (share) => { const p = Math.round(share * 100); return p < 1 && share > 0 ? 'under 1 percent' : `${p} percent`; };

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
  const key = async (k, { settle = 120 } = {}) => {
    const [kk, vk, code] = KEYS[k];
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk, ...(kk.length === 1 ? { text: kk } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  const type = async (text) => { await tab.send('Input.insertText', { text }); await pause(100); };
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await pause(400);
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${width}x${height}-${name}.png`), Buffer.from(data, 'base64'));
  };
  return { tab, errors, ev, wait, key, type, shot, close: () => tab.send('Page.close').catch(() => {}) };
}

const rectJs = 'const rect = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };';
const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
// The view has read and drawn, and every picture in view that can have one has loaded.
const READY = `const g = document.querySelector('.bd-grid'); const large = document.querySelector('.bd-large');
  if (!g || !document.querySelector('.bd-groups .grp-row') || !document.querySelector('.bd-cell, .bd-line, .bd-empty')) return false;
  const gb = g.getBoundingClientRect();
  const ok = (pic) => pic.dataset.still === 'none' || (pic.dataset.still === 'ready' && pic.querySelector('img').complete && pic.querySelector('img').naturalWidth > 0);
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.bottom > gb.top && r.top < gb.bottom; };
  return [...document.querySelectorAll('.bd-pic')].filter(seen).every(ok) && (large.style.display === 'none' || ok(large));`;
// Every visible text on the Breakdown as the box of its own words, cut to the box that scrolls it;
// every text that is cut; each picture's words inside its own place; the chosen mark inside the box.
const TEXTS = `${rectJs}
  const sel = '.bd-top .frame-title, .bd-count, .breakdown .frame-view, .bd-groups .grp-heading, .bd-groups .grp-text, .bd-groups .grp-count, .bd-head, .bd-row-text, .bd-row-count, .bd-cell-name, .bd-cell-time, .bd-empty, .bd-said, .bd-name, .bd-rows dt, .bd-rows dd, .bd-parts-title, .bd-parts dt, .bd-parts dd, .bd-words > .bd-pale, .breakdown .frame-key, .breakdown .frame-label';
  const grid = document.querySelector('.bd-grid');
  const s = rect(grid);
  const all = [...document.querySelectorAll(sel)].filter((e) => !e.closest('.bd-measure') && e.textContent.trim());
  const boxes = [];
  for (const e of all) {
    const range = document.createRange(); range.selectNodeContents(e);
    for (const r0 of range.getClientRects()) {
      let r = { x: r0.left, y: r0.top, w: r0.width, h: r0.height };
      if (grid.contains(e)) { if (r.y + r.h <= s.y + 0.5 || r.y >= s.y + s.h - 0.5) continue; const y = Math.max(r.y, s.y); r = { ...r, y, h: Math.min(r.y + r.h, s.y + s.h) - y }; }
      if (r.w > 0 && r.h > 0) boxes.push({ e: e.className + ':' + e.textContent.trim().slice(0, 24), r });
    }
  }
  const cut = all.filter((e) => (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) && getComputedStyle(e).overflow !== 'visible').map((e) => e.className + ':' + e.textContent.trim());
  const spilt = [...document.querySelectorAll('.bd-cell')].filter((c) => { const a = rect(c); const b = rect(c.querySelector('.bd-cell-words')); const p = rect(c.querySelector('.bd-pic')); return b.y + b.h > a.y + a.h + 0.5 || p.y + p.h > b.y + 0.5 || p.x < a.x - 0.5 || p.x + p.w > a.x + a.w + 0.5; }).map((c) => c.dataset.id);
  const m = document.querySelector('.bd-space > .bd-mark');
  const mark = !m || (rect(m).x >= s.x - 0.5 && rect(m).x + rect(m).w <= s.x + grid.clientWidth + 0.5 && rect(m).y >= s.y - 0.5);
  // The chosen one, when it is in the page: whole, its words above the 32 px over which the box fades out.
  const c = document.querySelector('.bd-cell.chosen, .bd-line.chosen');
  const faded = !!c && (rect(c).y < s.y - 0.5 || rect(c).y + rect(c).h > s.y + s.h - 32 + 0.5);
  return { boxes, cut, spilt, mark, faded };`;

// The design sheet (src/board/style.html) on everything the Breakdown draws: what is
// outside its two text sizes, three weights, three inks, fills and edges; any gradient fill or
// shadow; a picture whose corner is not 0.35 of its shorter side up to 28; a key cap not at 5; a
// field not 24 high with a corner of half its height (8 where the browser draws no squircle).
const SHEET = `const root = document.querySelector('.breakdown');
  const INKS = ['17,18,18', '69,71,71', '106,107,107', '246,246,246'];
  const FILLS = ['246,246,246', '237,237,237', '234,235,235', '226,226,226', '17,18,18'];
  const EDGES = ['226,226,226', '198,198,199', '211,213,214', '17,18,18'];
  const rgb = (c) => { const m = (c || '').match(/[\\d.]+/g) || []; if (m.length < 3 || (m.length === 4 && Number(m[3]) < 0.05)) return null; return m.slice(0, 3).map((x) => Math.round(Number(x))).join(','); };
  const out = [];
  for (const e of [root, ...root.querySelectorAll('*')]) {
    const cs = getComputedStyle(e); const r = e.getBoundingClientRect();
    if (e.closest('.bd-measure') || r.width < 1 || r.height < 0.5 || cs.visibility === 'hidden') continue;
    const c = e.className && typeof e.className === 'string' ? e.className : e.tagName.toLowerCase();
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || e.tagName === 'INPUT') {
      if (![11, 13].includes(parseFloat(cs.fontSize))) out.push('size ' + cs.fontSize + ' on ' + c);
      if (!['400', '500', '600'].includes(cs.fontWeight)) out.push('weight ' + cs.fontWeight + ' on ' + c);
      if (!INKS.includes(rgb(cs.color))) out.push('text colour ' + cs.color + ' on ' + c);
    }
    const f = rgb(cs.backgroundColor); if (f && !FILLS.includes(f) && !(e.matches('.frame-view-bar, .grp-bar.here') && f === '30,105,254') && !(e.matches('.chosen-band') && f === '236,240,248') && !(e.matches('.grp-bar') && f === '140,141,141')) out.push('fill ' + cs.backgroundColor + ' on ' + c);
    if (/gradient/.test(cs.backgroundImage)) out.push('gradient on ' + c);
    if (cs.boxShadow !== 'none') out.push('shadow on ' + c);
    if (parseFloat(cs.borderTopWidth) + parseFloat(cs.borderLeftWidth) > 0) { const b = rgb(parseFloat(cs.borderTopWidth) > 0 ? cs.borderTopColor : cs.borderLeftColor); if (b && !EDGES.includes(b)) out.push('edge ' + b + ' on ' + c); }
    const corner = parseFloat(cs.borderTopLeftRadius) || 0;
    if (e.matches('.bd-pic, .bd-large, .pic-crop, .bd-moment') && Math.abs(corner - Math.min(0.35 * Math.min(r.width, r.height), 28)) > 0.6) out.push('picture corner ' + corner + ' at ' + r.width + ' by ' + r.height);
    else if (e.matches('.frame-key') && corner !== 5) out.push('key cap corner ' + corner);
    else if (e.matches('.bd-rename') && (r.height !== 24 || corner !== (CSS.supports('corner-shape: squircle') ? 12 : 8))) out.push('field ' + r.height + ' high, corner ' + corner);
    else if (corner && !e.matches('.bd-pic, .bd-large, .pic-crop, .bd-moment, .bd-img, .frame-key, .bd-rename')) out.push('corner ' + corner + ' on ' + c);
  }
  return out;`;

async function clean(p, size) {
  assert.deepEqual(await p.ev(SHEET), [], `${size}: nothing outside the design sheet`);
  const { boxes, cut, spilt, mark, faded } = await p.ev(TEXTS);
  assert.ok(!faded, `${size}: the chosen one is whole and clear of the fade`);
  assert.deepEqual(cut, [], `${size}: no text cut`);
  assert.deepEqual(spilt, [], `${size}: each picture and its words inside its own place`);
  assert.ok(mark, `${size}: the chosen mark's corners are not cut`);
  const [W, H] = await p.ev('return [innerWidth, innerHeight];');
  for (const b of boxes) assert.ok(b.r.x >= -0.5 && b.r.y >= -0.5 && b.r.x + b.r.w <= W + 0.5 && b.r.y + b.r.h <= H + 0.5, `${size}: ${b.e} inside the window`);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    assert.ok(!overlap(boxes[i].r, boxes[j].r), `${size}: ${boxes[i].e} ${JSON.stringify(boxes[i].r)} overlaps ${boxes[j].e} ${JSON.stringify(boxes[j].r)}`);
  }
  // The words on the right end above the commands, none of them hidden under the box's end.
  const [words, cmds, hidden] = await p.ev(`${rectJs} const w = document.querySelector('.bd-words'); return [rect(w), rect(document.querySelector('.breakdown .frame-commands')), w.scrollHeight - w.clientHeight];`);
  assert.ok(words.y + words.h <= cmds.y, `${size}: the words end above the commands`);
  assert.ok(hidden <= 1, `${size}: none of the words on the right is hidden`);
  // The mark round a face is on the large picture, at most its own 4 px past an edge.
  const f = await p.ev(FACE);
  if (f.mark) assert.ok(f.mark.x >= f.large.x - 4.5 && f.mark.y >= f.large.y - 4.5 && f.mark.x + f.mark.w <= f.large.x + f.large.w + 4.5 && f.mark.y + f.mark.h <= f.large.y + f.large.h + 4.5, `${size}: the mark round the face is on the large picture`);
}

// The pictures in the page (or, for a list of words, the lines), in order.
const CELLS = `${rectJs} return [...document.querySelectorAll('.bd-cell, .bd-line')].map((e) => { const pic = e.querySelector('.bd-pic'); return {
  id: e.dataset.id, tile: !!pic, name: e.querySelector('.bd-cell-name, .bd-row-text').textContent, pale: e.querySelector('.bd-cell-name, .bd-row-text').classList.contains('bd-pale'),
  time: e.querySelector('.bd-cell-time, .bd-row-count').textContent, still: pic?.dataset.still ?? null, pic: pic ? rect(pic) : null, at: rect(e), chosen: e.classList.contains('chosen'),
  crop: !!pic?.querySelector('.pic-crop'), frame: pic?.querySelector('img') ? rect(pic.querySelector('img')) : null }; }).sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x);`;
// The mark round the chosen person's face on the large picture (none when it is not shown), and the large picture.
const FACE = `${rectJs} const m = document.querySelector('.breakdown > .bd-mark'); return { mark: m && m.style.display !== 'none' ? rect(m) : null, large: rect(document.querySelector('.bd-large')) };`;
const chosen = "return document.querySelector('.bd-words').dataset.id ?? null;";
// A list in the left list pressed, its side's strip pressed first when the side is closed.
const pickList = (list) => `const row = () => document.querySelector('.bd-groups .grp-row[data-row="${list}"]'); if (!row()) document.querySelector('.bd-groups .grp-strip[data-section="${list.split(':')[0]}"]').click(); row().click(); for (let i = 0; i < 200 && !row()?.classList.contains('chosen-band'); i++) await new Promise((r) => setTimeout(r, 10));`;
// A side opened in the left list, when it is closed.
const openSide = (side) => `const s = document.querySelector('.bd-groups .grp-strip[data-section="${side}"]'); if (!s.classList.contains('open')) s.click();`;
const ddOf = (id) => `return document.querySelector('.bd-rows dd[data-row=${id}]')?.textContent ?? null;`;
const openList = "return document.querySelector('.bd-groups .grp-row.chosen-band')?.dataset.row ?? null;";
// A list opens once it is read, however busy the machine is.
const opens = (list) => `return document.querySelector('.bd-groups .grp-row.chosen-band')?.dataset.row === '${list}';`;
const commands = "return [...document.querySelectorAll('.breakdown .frame-command')].map((e) => e.dataset.command + ':' + e.querySelector('.frame-label').textContent);";
// The right side: the large picture (none when it has none), the words, the name.
const RIGHT = `${rectJs} const l = document.querySelector('.bd-large'); const w = document.querySelector('.bd-words'); const im = l.querySelector('img');
  return { large: l.style.display === 'none' ? null : rect(l), still: l.dataset.still, loaded: !!im && im.complete && im.naturalWidth > 0, words: rect(w), content: w.scrollHeight, name: w.querySelector('.bd-name')?.textContent ?? null, pale: !!w.querySelector('.bd-name.bd-pale') };`;
const PARTS_SHOWN = "return [...document.querySelectorAll('.bd-parts dt')].map((e) => [e.textContent, e.nextElementSibling.textContent, e.classList.contains('in')]);";

// The chosen one moved to place `i` of `items` with the keys.
const stepTo = async (p, items, i) => {
  const id = await p.ev(chosen);
  const from = items.findIndex((x) => x.id === id);
  assert.ok(from >= 0, `the chosen one is in the list (${id})`);
  for (let k = 0; k < Math.abs(i - from); k++) await p.key(i > from ? 'right' : 'left', { settle: 15 });
  await pause(150);
  assert.equal(await p.ev(chosen), items[i].id, 'the keys reach it');
  await p.wait(READY);
};
// On the large picture the chosen mark goes round the face's box, 4 px outside it; none for one
// with no box, or whose picture is not there.
const faceMarked = async (p, box, size) => {
  const { mark, large } = await p.ev(FACE);
  if (!box) return assert.equal(mark, null, `${size}: no mark on the large picture`);
  assert.ok(mark, `${size}: the mark round the face`);
  const b = { x: large.x + box[0] * large.w, y: large.y + box[1] * large.h, w: box[2] * large.w, h: box[3] * large.h };
  assert.ok(mark.x <= b.x && mark.y <= b.y && mark.x + mark.w >= b.x + b.w && mark.y + mark.h >= b.y + b.h, `${size}: the mark encloses the face's box`);
  assert.ok(Math.abs(mark.x - (b.x - 4)) < 0.6 && Math.abs(mark.y - (b.y - 4)) < 0.6 && Math.abs(mark.w - (b.w + 8)) < 0.6 && Math.abs(mark.h - (b.h + 8)) < 0.6, `${size}: 4 px outside it, as round a chosen picture`);
  assert.equal(await p.ev("return [...document.querySelectorAll('.breakdown > .bd-mark > i')].map((i) => getComputedStyle(i).borderTopColor + getComputedStyle(i).borderLeftColor).every((c) => c.includes('rgb(17, 18, 18)'));"), true, `${size}: the same ink corner marks`);
};
test('the Breakdown: who, what and where is in the film, and how much', { skip, timeout: 900000 }, async () => {
  const clips = madeClips();
  // Two things seen in one clip, both longest there and at once: the same picture twice.
  const both = madePresence().film.objects.filter((x) => !NO_PICTURE.has(x.label)).slice(2, 4).map((x) => x.label);
  const one = clips.find((c) => c.film && c.seen.some((s) => s.label === both[0] && s.ranges[0][0] === 0.5));
  one.seen = [...one.seen.filter((s) => !both.includes(s.label)), ...both.map((label) => ({ label, category: 'object', score: 0.7, max_score: 0.9, frames: 4, ranges: [[0, 4]] }))];
  const byId = new Map(clips.map((c) => [c.id, c]));
  const d = await serveBreakdown(madePresence(), clips);
  const chrome = await launchChrome();
  const shapeOf = (person) => { const c = byId.get(person.sample_still.of.asset); return c ? shapeName(c) : null; };
  // A person's picture in the list. With a face box: a square, the whole frame placed in it so the
  // square is 2.4 face heights across (at most the frame's shorter side) and never leaves the frame,
  // the face's middle at the square's middle within 2 px unless an edge of the frame holds it back.
  // With none: the whole frame at the clip's shape. Returns which of these it was.
  const faceTile = (t, person, size) => {
    const c = byId.get(person.sample_still.of.asset);
    const a = c.width / c.height;
    const box = person.sample_box ?? null;
    if (!box) {
      assert.ok(!t.crop && Math.abs(t.pic.w / t.pic.h - a) < 0.02, `${size}: ${t.id} has no face box: the whole frame at its clip's shape`);
      return 'none';
    }
    const [x, y, w, hh] = box;
    assert.ok(t.crop && Math.abs(t.pic.w - t.at.w) < 0.5 && Math.abs(t.pic.h - t.at.w) < 0.5, `${size}: ${t.id} is a square of the place's side`);
    assert.ok(Math.abs(t.frame.w / t.frame.h - a) < 0.01, `${size}: ${t.id}: the frame keeps its shape`);
    const side = Math.min(2.4 * hh, a, 1);
    assert.ok(Math.abs(t.pic.h / t.frame.h - side) < 0.005, `${size}: ${t.id}: the square is 2.4 face heights across, at most the frame's shorter side (${t.pic.h / t.frame.h}, ${side})`);
    assert.ok(t.frame.x <= t.pic.x + 0.5 && t.frame.y <= t.pic.y + 0.5 && t.frame.x + t.frame.w >= t.pic.x + t.pic.w - 0.5 && t.frame.y + t.frame.h >= t.pic.y + t.pic.h - 0.5, `${size}: ${t.id}: the square never leaves the frame`);
    const fx = t.frame.x + (x + w / 2) * t.frame.w - (t.pic.x + t.pic.w / 2);
    const fy = t.frame.y + (y + hh / 2) * t.frame.h - (t.pic.y + t.pic.h / 2);
    const cx = (x + w / 2) * a;
    const cy = y + hh / 2;
    const free = cx - side / 2 >= 0 && cx + side / 2 <= a && cy - side / 2 >= 0 && cy + side / 2 <= 1;
    if (free) assert.ok(Math.abs(fx) <= 2 && Math.abs(fy) <= 2, `${size}: ${t.id}: the face's middle at the picture's middle (${fx}, ${fy})`);
    else assert.ok(Math.abs(fx) <= t.pic.w / 2 && Math.abs(fy) <= t.pic.h / 2 && Math.abs(fx) + Math.abs(fy) > 2, `${size}: ${t.id}: held back by the frame's edge, the face still in the picture (${fx}, ${fy})`);
    return `${free ? 'free' : 'held'}${a < 1 ? ' upright' : ''}`;
  };
  // A still was asked at the middle of the stretch where `label` is seen: inside what the film plays
  // (seen 0.5 to 3.5, played 1 to 4), or in a clip the film leaves out (seen 1 to 3.5).
  const momentAsked = (label, inFilm) => d.stillAsks.map((a) => a.split('@')).some(([id, t]) => {
    const c = byId.get(id);
    return c && !!c.film === inFilm && Number(t) === 2.25 && c.seen.some((s) => s.label === label && s.ranges[0][0] === (inFilm ? 0.5 : 1) && s.ranges[0][1] === 3.5);
  });
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const presence = madePresence();
      d.set(presence);
      const posts0 = d.stillPosts.length;
      const asks0 = d.stillAsks.length;
      const p = await open(chrome, d.url, { width: w, height: h });
      await p.wait(READY);
      await pause(300);
      await p.shot('01-rest-people');
      const people = presence.film.people;

      // The top line: the film's name, then its length. The lists: the read's counts.
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.bd-top .frame-line-left > span')].map((e) => e.textContent);"), [TITLE, '10 min 58 s'], `${size}: the top line`);
      const lists = await p.ev("return [...document.querySelector('.bd-groups .grp-list').children].map((e) => (e.classList.contains('grp-strip') ? e.querySelector('.grp-heading').textContent : [e.dataset.row, e.querySelector('.grp-text').textContent, e.querySelector('.grp-count').textContent]));");
      assert.deepEqual(lists, ['In the film', ['film:people', 'People', String(COUNTS.people)], ['film:objects', 'Things', String(COUNTS.things)], ['film:places', 'Places', String(COUNTS.places)],
        'Not used'], `${size}: the lists and their counts, the side not open closed`);
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.bd-groups .grp-strip')].map((e) => [e.dataset.section, e.querySelector('.grp-count').textContent, e.classList.contains('open'), getComputedStyle(e.querySelector('.grp-bar')).backgroundColor]);"),
        [['film', String(COUNTS.people + COUNTS.things + COUNTS.places), true, 'rgb(30, 105, 254)'], ['unused', String(COUNTS.unusedPeople + COUNTS.unusedThings + COUNTS.unusedPlaces), false, 'rgb(140, 141, 141)']], `${size}: each side a strip with what its lists hold together, the open one on the blue bar, the closed one on the sign grey bar`);
      // Pressing the closed side opens it and closes the other; the open list stays chosen.
      await p.ev("document.querySelector('.bd-groups .grp-strip[data-section=unused]').click();");
      assert.deepEqual(await p.ev(LISTS), ['In the film', 'Not used', `People ${COUNTS.unusedPeople}`, `Things ${COUNTS.unusedThings}`, `Places ${COUNTS.unusedPlaces}`], `${size}: the other side open`);
      assert.equal(await p.ev("return getComputedStyle(document.querySelector('.bd-groups .grp-strip[data-section=unused] .grp-bar')).backgroundColor;"), 'rgb(30, 105, 254)', `${size}: open, its bar blue as every open one`);
      await p.ev("document.querySelector('.bd-groups .grp-strip[data-section=film]').click();");
      assert.deepEqual([presence.film.people.length, presence.film.objects.length, presence.film.places.length, presence.unused.people.length, presence.unused.objects.length, presence.unused.places.length],
        [COUNTS.people, COUNTS.things, COUNTS.places, COUNTS.unusedPeople, COUNTS.unusedThings, COUNTS.unusedPlaces], 'the made-up read has the counts it says');
      assert.equal(await p.ev(openList), 'film:people', `${size}: PEOPLE open at rest`);

      // At rest: the people most on screen first, as pictures at their own shape, each with its time
      // under it; only the rows in view (and one more) in the page.
      const tiles = await p.ev(CELLS);
      const across = tiles.filter((t) => t.at.y === tiles[0].at.y).length;
      assert.equal(across, w === 1380 ? 4 : 3, `${size}: pictures across`);
      assert.ok(tiles.length >= 3 * across && tiles.length <= 24, `${size}: only what is in view is in the page (${tiles.length})`);
      assert.deepEqual(tiles.map((t) => t.id), people.slice(0, tiles.length).map((x) => x.id), `${size}: people by time in the film`);
      const kinds = new Set();
      for (const [i, t] of tiles.entries()) {
        assert.ok(t.tile && t.still === 'ready', `${size}: ${t.id} is a picture`);
        assert.deepEqual([t.name, t.pale, t.time], [t.id.replace('person-', 'Person '), false, span(people[i].seconds)], `${size}: ${t.id}: a face with no name has its number, as an agent says it, and its time under it`);
        kinds.add(faceTile(t, people[i], size));
        assert.ok(Math.abs(Math.max(t.pic.w, t.pic.h) - t.at.w) < 0.5, `${size}: ${t.id} fills its place one way`);
      }
      for (const k of ['free', 'free upright', 'held', 'none']) assert.ok(kinds.has(k), `${size}: a face ${k} among the pictures in view (${[...kinds]})`);
      assert.equal(tiles.filter((t) => t.chosen).length, 1, `${size}: one chosen`);
      // One ask of pictures for what is in view, at most 24, each of the clip the read names.
      assert.deepEqual(d.stillPosts.slice(posts0), [tiles.length], `${size}: one ask of pictures at rest`);
      assert.deepEqual(d.stillAsks.slice(asks0).map((a) => a.split('@')[0]), tiles.map((t, i) => people[i].sample_still.of.asset), `${size}: only the pictures in the page are asked`);

      // The chosen one at rest: the first person, large, its name, its rows, its time in each part.
      const first = people[0];
      assert.equal(await p.ev(chosen), first.id);
      const right = await p.ev(RIGHT);
      assert.ok(right.large && right.loaded, `${size}: the chosen one's picture is large on the right`);
      assert.ok(first.sample_box && Math.abs(right.large.w / right.large.h - byId.get(first.sample_still.of.asset).width / byId.get(first.sample_still.of.asset).height) < 0.01, `${size}: large, the whole frame at the clip's shape`);
      await faceMarked(p, first.sample_box, `${size} at rest`);
      assert.deepEqual([right.name, right.pale], [first.id.replace('person-', 'Person '), false]);
      assert.equal(await p.ev(ddOf('film')), `${span(first.seconds)}, ${percent(first.share)}`);
      assert.equal(await p.ev(ddOf('clips')), inClips(first.assets));
      assert.equal(await p.ev(ddOf('unused')), span(presence.unused.people.find((x) => x.id === first.id).seconds));
      const partsOf = (kind, id) => presence.parts.map((pt) => { const o = pt[kind].find((x) => x.id === id); return [pt.name, o ? span(o.seconds) : '', !!o]; });
      assert.deepEqual(await p.ev(PARTS_SHOWN), partsOf('people', first.id), `${size}: every part in film order, its time in each`);
      assert.deepEqual(presence.parts.map((pt) => pt.name), PARTS.map(([n]) => n));
      assert.equal(partsOf('people', first.id).filter((x) => x[2]).length, 2, 'the first person is in two parts');
      assert.deepEqual(await p.ev(commands), ['lists:Groups', 'step:People', 'name:Name'], `${size}: the commands at rest`);
      await clean(p, `${size} at rest`);

      // The boxes are the Library's: the list, the pictures, the large picture; and the frame.
      const frame = `${rectJs} const l = document.querySelector('.frame-line'); const c = document.querySelector('.frame-commands'); return { line: rect(l), right: rect(c).x + rect(c).w, top: rect(c).y, h: rect(c).h };`;
      const boxes = (v) => `${rectJs} const g = rect(document.querySelector('.${v}-groups')); const s = rect(document.querySelector('.${v}-grid')); const l = rect(document.querySelector('.${v}-large')); return { list: [g.x, g.w], pictures: [s.x, s.w, s.y + s.h], large: l };`;
      const mine = await p.ev(frame);
      const lib = await open(chrome, `${d.url}#library`, { width: w, height: h });
      await lib.wait("return document.querySelector('.library .lib-large img') && document.querySelector('.library .lib-cell') && document.querySelector('.library .lib-rows dt')");
      await pause(300);
      assert.deepEqual(mine, await lib.ev(frame), `${size}: the frame is the Library's`);
      const theirs = await lib.ev(boxes('lib'));
      await lib.close();
      const ours = await p.ev(boxes('bd'));
      assert.deepEqual(ours.list, theirs.list, `${size}: the list in the Library's box`);
      assert.deepEqual(ours.pictures, theirs.pictures, `${size}: the pictures in the Library's box`);
      assert.deepEqual([ours.large.x, ours.large.y], [theirs.large.x, theirs.large.y], `${size}: the large picture where the Library's is`);
      assert.equal(await p.ev(`${rectJs} return rect(document.querySelector('.bd-cell .bd-pic')).x + rect(document.querySelector('.bd-cell .bd-pic')).w <= ${theirs.pictures[0] + theirs.pictures[1]};`), true);

      // Upright, wide, square and very wide: each large at its own shape by the Library's rule. The
      // Library's own first clip is upright, so an upright one here has its very box.
      const cmdTop = mine.top;
      for (const [n, shape] of [['02-upright', 'up'], ['03-wide', 'wide'], ['04-square', 'square'], ['05-very-wide', 'long']]) {
        const i = people.findIndex((x) => shapeOf(x) === shape);
        assert.ok(i >= 0, `a person in a ${shape} clip`);
        await stepTo(p, people, i);
        const c = byId.get(people[i].sample_still.of.asset);
        const a = c.width / c.height;
        const r = await p.ev(RIGHT);
        assert.ok(r.large && r.loaded, `${size}: ${shape} large and loaded`);
        assert.ok(Math.abs(r.large.w / r.large.h - a) < 0.01, `${size}: ${shape} at its own shape`);
        assert.deepEqual([r.large.x, r.large.y], [theirs.large.x, theirs.large.y]);
        const rw = mine.right - theirs.large.x;
        const bottom = cmdTop - 20;
        if (shape === 'up') {
          for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(r.large[k] - theirs.large[k]) < 0.5, `${size}: an upright picture in the Library's own box (${JSON.stringify(r.large)}, ${JSON.stringify(theirs.large)})`);
          assert.ok(Math.abs(r.words.x - (r.large.x + r.large.w + 32)) < 0.5 && r.words.y === r.large.y, `${size}: its words beside it`);
        } else {
          assert.ok(Math.abs(r.words.y - (r.large.y + r.large.h + 24)) < 0.5 && r.words.x === r.large.x, `${size}: its words under it`);
          assert.ok(r.large.w <= rw + 0.5, `${size}: ${shape} inside the right box`);
          assert.ok(Math.abs(r.large.w - rw) < 1 || Math.abs(r.large.h - 0.5 * h) < 1 || Math.abs(r.words.y + r.content - bottom) < 1.5, `${size}: ${shape} as large as it can be (${JSON.stringify(r)})`);
        }
        await faceMarked(p, people[i].sample_box ?? null, `${size} ${shape}`);
        await p.shot(n);
        await clean(p, `${size} ${shape}`);
      }
      // One with no face box: the whole frame in the list and large, no mark.
      const plain = people.findIndex((x) => !x.sample_box);
      await stepTo(p, people, plain);
      assert.equal(faceTile((await p.ev(CELLS)).find((t) => t.id === people[plain].id), people[plain], size), 'none');
      await faceMarked(p, null, `${size} no face box`);
      await p.shot('05b-no-face-box');
      await clean(p, `${size} no face box`);

      // Keys: Right and Left move the choice, and the right side follows; a click chooses.
      await stepTo(p, people, 0);
      await p.key('left');
      assert.equal(await p.ev(chosen), first.id, `${size}: Left at the first stays`);
      await p.key('right');
      assert.equal(await p.ev(chosen), people[1].id, `${size}: Right chooses the next`);
      const third = people[2].id;
      await p.ev(`document.querySelector('.bd-cell[data-id="${third}"]').click();`);
      await pause(150);
      assert.equal(await p.ev(chosen), third, `${size}: a click chooses`);
      // The command row's own step: the next one.
      await p.ev("document.querySelector('.frame-command[data-command=step]').click();");
      await pause(150);
      assert.equal(await p.ev(chosen), people[3].id, `${size}: the command steps on`);

      // To the last: the pictures scroll, those in view load. The last was found in a clip that is
      // no longer in cut0: its place is an outline, and on the right its words start at the top.
      await stepTo(p, people, people.length - 1);
      assert.ok(await p.ev("return document.querySelector('.bd-grid').scrollTop > 0;"), `${size}: the pictures scrolled`);
      assert.equal(people.at(-1).sample_still.of.asset, GONE);
      const end = await p.ev(CELLS);
      assert.deepEqual([end.at(-1).id, end.at(-1).still, end.at(-1).chosen], [people.at(-1).id, 'none', true], `${size}: no picture for a clip that is gone`);
      const gone = await p.ev(RIGHT);
      assert.ok(gone.large && gone.still === 'none' && !gone.loaded, `${size}: its large place says there is none`);
      assert.ok(people.at(-1).sample_box && !end.at(-1).crop, `${size}: a face box is not used without its clip`);
      await faceMarked(p, null, `${size} a clip that is gone`);
      assert.ok(d.stillPosts.slice(posts0).every((n) => n <= 24), `${size}: never more than 24 pictures in one ask`);
      await p.shot('06-people-end');
      await clean(p, `${size} people, the end`);

      // R NAME: one name_person, then the name under the picture and on the right.
      const others = presence.unused.people;
      const who = people.findIndex((x, i) => i > 3 && others.some((y) => y.id === x.id));
      const named = people[who].id;
      await stepTo(p, people, who);
      const before = d.acts.length;
      await p.key('r');
      await p.wait("return document.activeElement?.classList.contains('bd-rename')");
      assert.deepEqual(await p.ev(commands), ['save:Save', 'back:Cancel'], `${size}: the commands while naming`);
      await p.shot('07-naming');
      await clean(p, `${size} naming`);
      await p.type('Mia');
      await p.key('enter', { settle: 600 });
      assert.deepEqual(d.acts.slice(before), [{ op: 'name_person', project: 'film', person: named, name: 'Mia' }], `${size}: exactly one name_person`);
      await p.wait(`return document.querySelector('.bd-cell[data-id="${named}"] .bd-cell-name').textContent === 'Mia' && document.querySelector('.bd-name')?.textContent === 'Mia'`);
      assert.equal(await p.ev("return document.querySelectorAll('.bd-name.bd-pale').length;"), 0, `${size}: a given name is in ink`);
      await p.wait(READY);
      await p.shot('08-named');
      await clean(p, `${size} named`);
      // Escape while naming leaves it and sends nothing; so does choosing another.
      await p.ev("document.querySelector('.frame-command[data-command=name]').click();");
      await p.wait("return document.activeElement?.classList.contains('bd-rename')");
      assert.equal(await p.ev("return document.querySelector('.bd-rename').value;"), 'Mia');
      await p.key('esc');
      assert.equal(await p.ev("return document.querySelectorAll('.bd-rename').length;"), 0);
      assert.equal(d.acts.length, before + 1, `${size}: Escape sends nothing`);
      assert.ok(await p.ev('return window.made.breakdownOpen();'), `${size}: Escape while naming keeps the view`);

      // Down: THINGS. Pictures of the clips that show each; a thing no clip shows has none.
      await p.key('down', { settle: 200 });
      await p.wait(opens('film:objects'));
      assert.equal(await p.ev(openList), 'film:objects', `${size}: Down opens the next list`);
      await p.wait(READY);
      const objects = presence.film.objects;
      const things = await p.ev(CELLS);
      assert.deepEqual(things.map((t) => [t.id, t.name, t.time]), objects.slice(0, things.length).map((x) => [x.id, x.label, span(x.seconds)]), `${size}: things by time in the film`);
      for (const [i, t] of things.entries()) assert.equal(t.still, NO_PICTURE.has(objects[i].label) ? 'none' : 'ready', `${size}: ${t.id} ${NO_PICTURE.has(objects[i].label) ? 'has no picture' : 'has its picture'}`);
      assert.deepEqual(things.filter((t) => t.still === 'ready' && !t.frame).map((t) => t.name), [], `${size}: each of two things seen in one clip has its picture`);
      assert.equal(await p.ev(chosen), objects[0].id, `${size}: the first thing chosen`);
      const thing = await p.ev(RIGHT);
      assert.deepEqual([thing.name, thing.pale, !!thing.large, thing.loaded], [objects[0].label, false, true, true], `${size}: a thing's word and its picture`);
      assert.ok(things.every((t) => !t.crop), `${size}: a thing's picture is its whole frame`);
      await faceMarked(p, null, `${size} a thing`);
      assert.deepEqual(await p.ev(PARTS_SHOWN), partsOf('objects', objects[0].id));
      assert.deepEqual(await p.ev(commands), ['lists:Groups', 'step:Things'], `${size}: no R NAME for a thing`);
      await p.key('r');
      assert.equal(await p.ev("return document.querySelectorAll('.bd-rename').length;"), 0, `${size}: R does nothing on a thing`);
      await p.shot('09-things');
      await clean(p, `${size} things`);
      // A picture of a thing in the film is a moment the film plays: inside the range the film uses.
      assert.ok(momentAsked(objects[0].label, true), `${size}: the first thing's picture is from what the film plays`);
      const bare = objects.findIndex((x) => NO_PICTURE.has(x.label));
      await stepTo(p, objects, bare);
      const none = await p.ev(RIGHT);
      assert.deepEqual([none.large, none.name, none.words.x, none.words.y], [null, objects[bare].label, theirs.large.x, theirs.large.y], `${size}: with no picture the words start at the top`);
      await p.shot('10-thing-no-picture');
      await clean(p, `${size} a thing with no picture`);

      // The command row's GROUPS: the next list, PLACES, all seven.
      await p.ev("document.querySelector('.frame-command[data-command=lists]').click();");
      await p.wait(opens('film:places'));
      await p.wait(READY);
      assert.equal(await p.ev(openList), 'film:places', `${size}: GROUPS goes on`);
      const places = await p.ev(CELLS);
      assert.deepEqual(places.map((t) => [t.id, t.name, t.time, t.still]), presence.film.places.map((x) => [x.id, x.label, span(x.seconds), 'ready']), `${size}: all seven places`);
      await p.shot('11-places');
      await clean(p, `${size} places`);

      // NOT IN THE FILM. People: one only there has no parts; one also in the film has them.
      await p.key('down', { settle: 200 });
      await p.wait(opens('unused:people'));
      await p.wait(READY);
      assert.equal(await p.ev(openList), 'unused:people');
      const out = await p.ev(CELLS);
      assert.deepEqual(out.map((t) => [t.id, t.time]), others.slice(0, out.length).map((x) => [x.id, span(x.seconds)]), `${size}: people by time in the footage not used`);
      for (const [i, t] of out.entries()) faceTile(t, others[i], `${size} not in the film`);
      await faceMarked(p, others[0].sample_box ?? null, `${size} not in the film`);
      const only = others.findIndex((x) => !people.some((y) => y.id === x.id));
      await stepTo(p, others, only);
      assert.equal(await p.ev(ddOf('film')), null, `${size}: no In the film fact for one not in the film`);
      assert.equal(await p.ev(ddOf('unused')), span(others[only].seconds));
      assert.equal(await p.ev("return document.querySelectorAll('.bd-parts, .bd-parts-title').length;"), 0, `${size}: no parts for one not in the film`);
      // The one named in the film is here too, with the name, its time in the film and its parts.
      await stepTo(p, others, others.findIndex((x) => x.id === named));
      const inFilm = people[who];
      assert.deepEqual(await p.ev(`return [document.querySelector('.bd-name').textContent, document.querySelector('.bd-cell[data-id="${named}"] .bd-cell-name').textContent];`), ['Mia', 'Mia'], `${size}: the name shows in every list`);
      assert.equal(await p.ev(ddOf('film')), `${span(inFilm.seconds)}, ${percent(inFilm.share)}`);
      assert.deepEqual(await p.ev(PARTS_SHOWN), partsOf('people', inFilm.id));
      assert.deepEqual(await p.ev(commands), ['lists:Groups', 'step:People', 'name:Name'], `${size}: R NAME for a person not in the film too`);
      await p.shot('12-not-in-the-film-people');
      await clean(p, `${size} not in the film, people`);

      // Things not in the film: 220, only those in view in the page; the last one reached by scrolling.
      await p.key('down', { settle: 200 });
      await p.wait(opens('unused:objects'));
      await p.wait(READY);
      assert.equal(await p.ev(openList), 'unused:objects');
      const spare = presence.unused.objects;
      const some = await p.ev(CELLS);
      assert.ok(some.length <= 24, `${size}: of 220 only those in view are in the page (${some.length})`);
      assert.deepEqual(some.map((t) => [t.id, t.name, t.time, t.still]), spare.slice(0, some.length).map((x) => [x.id, x.label, span(x.seconds), NO_PICTURE.has(x.label) ? 'none' : 'ready']), `${size}: things by time in the footage not used`);
      assert.ok(momentAsked(spare[0].label, false), `${size}: a thing not in the film is pictured in a clip the film leaves out`);
      await p.shot('13-not-in-the-film-things');
      await clean(p, `${size} not in the film, things`);
      await p.ev("const g = document.querySelector('.bd-grid'); g.scrollTop = g.scrollHeight;");
      await p.wait(`return document.querySelector('.bd-cell[data-id="${spare.at(-1).id}"]')`);
      await p.wait(READY);
      await p.ev(`document.querySelector('.bd-cell[data-id="${spare.at(-1).id}"]').click();`);
      await pause(150);
      assert.equal(await p.ev(chosen), spare.at(-1).id, `${size}: the last of 220 reached`);
      await p.wait(READY);
      await clean(p, `${size} not in the film, the last thing`);

      // Places not in the film; Down at the last list stays; Up goes back; a click on a list opens it.
      await p.key('down', { settle: 200 });
      await p.wait(opens('unused:places'));
      await p.wait(READY);
      assert.equal(await p.ev(openList), 'unused:places');
      assert.equal(await p.ev(chosen), presence.unused.places[0].id, `${size}: a list opens on its first`);
      await p.shot('14-not-in-the-film-places');
      await clean(p, `${size} not in the film, places`);
      await p.key('down', { settle: 200 });
      assert.equal(await p.ev(openList), 'unused:places', `${size}: Down at the last list stays`);
      await p.key('up', { settle: 200 });
      await p.wait(opens('unused:objects'));
      assert.equal(await p.ev(openList), 'unused:objects', `${size}: Up goes back`);
      await p.ev(pickList('film:people'));
      await p.wait(READY);
      assert.equal(await p.ev(openList), 'film:people', `${size}: a click on a list opens it`);
      await p.key('up', { settle: 200 });
      assert.equal(await p.ev(openList), 'film:people', `${size}: Up at the first list stays`);

      // Escape: the Breakdown closes, nothing of it left, the page told once.
      await p.key('esc', { settle: 200 });
      assert.equal(await p.ev("return document.querySelectorAll('.breakdown, [class^=bd-], [class*=\" bd-\"]').length;"), 0, `${size}: nothing left`);
      assert.equal(await p.ev('return window.made.closed;'), 1);
      // Opened again: no Esc FILM is shown in the corner row, and Escape still closes it.
      await p.ev('window.made.open();');
      await p.wait("return document.querySelector('.breakdown .frame-view[data-view=film]') && document.querySelector('.bd-cell')");
      assert.equal(await p.ev("return [...document.querySelectorAll('.breakdown .frame-command')].some((e) => e.textContent.startsWith('Esc'));"), false, `${size}: no Esc in the corner row`);
      await p.key('esc', { settle: 200 });
      assert.equal(await p.ev('return window.made.closed;'), 2, `${size}: Escape closes, unshown`);
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();
    }

    // Pictures the daemon is still making: each place waits in the tone, asks again, then loads.
    {
      d.set(madePresence());
      d.late(1);
      const posts0 = d.stillPosts.length;
      const p = await open(chrome, d.url, { width: 1380, height: 800 });
      await p.wait("return document.querySelectorAll('.bd-pic[data-still=waiting]').length >= 12 && document.querySelector('.bd-large').dataset.still === 'waiting'");
      await p.wait(READY);
      assert.ok(d.stillPosts.length - posts0 >= 2, 'a picture still being made is asked again');
      assert.deepEqual(p.errors, []);
      await p.close();
      d.late(0);
    }

    // Face boxes that are not as promised. One reaching past the frame is kept to the part inside
    // it; one that is not four numbers, or has no size, is not used: the whole frame, no mark.
    {
      const presence = madePresence();
      const [past, short, flat] = presence.film.people.filter((x) => x.sample_box && shapeOf(x) === 'wide');
      const odd = new Map([[past.id, [0.85, -0.05, 0.3, 0.3]], [short.id, [0.2, 0.2, 0.1]], [flat.id, [0.5, 0.5, 0, 0.2]]]);
      for (const list of [presence.film, presence.unused, ...presence.parts]) for (const x of list.people) if (odd.has(x.id)) x.sample_box = odd.get(x.id);
      d.set(presence);
      const p = await open(chrome, d.url, { width: 1380, height: 800 });
      await p.wait(READY);
      const people = presence.film.people;
      for (const who of [past, short, flat]) {
        await stepTo(p, people, people.findIndex((x) => x.id === who.id));
        const t = (await p.ev(CELLS)).find((c) => c.id === who.id);
        if (who === past) {
          assert.equal(faceTile(t, { ...who, sample_box: [0.85, 0, 0.15, 0.25] }, 'a box past the frame'), 'held');
          await faceMarked(p, [0.85, 0, 0.15, 0.25], 'a box past the frame');
        } else {
          assert.equal(faceTile(t, { ...who, sample_box: null }, 'a box that is not one'), 'none');
          await faceMarked(p, null, 'a box that is not one');
        }
        await clean(p, 'odd face boxes');
      }
      assert.deepEqual(p.errors, []);
      await p.close();
    }

    // A name cut0 could not save: said in plain words over the lists, the act sent once, no name given,
    // and what he typed still in its field until he leaves it.
    for (const [w, h] of SIZES) {
      const presence = madePresence();
      d.set(presence);
      d.failActs(true);
      const before = d.acts.length;
      const p = await open(chrome, d.url, { width: w, height: h });
      await p.wait(READY);
      await p.key('r');
      await p.wait("return document.activeElement?.classList.contains('bd-rename')");
      await p.type('Mia');
      await p.key('enter', { settle: 600 });
      await p.wait("return document.querySelector('.bd-said')");
      assert.equal(await p.ev("return document.querySelector('.bd-said').textContent;"), 'Nothing was changed. cut0 could not change it.');
      assert.deepEqual(d.acts.slice(before), [{ op: 'name_person', project: 'film', person: presence.film.people[0].id, name: 'Mia' }], `${w} by ${h}: the act sent once`);
      assert.deepEqual(await p.ev("const e = document.querySelector('.bd-rename'); return [e?.value, document.activeElement === e];"), ['Mia', true], `${w} by ${h}: what he typed is still in its field`);
      await p.shot('22-name-not-saved');
      await p.key('esc');
      assert.deepEqual(await p.ev("return [document.querySelector('.bd-name').textContent, document.querySelectorAll('.bd-rename').length];"), [presence.film.people[0].id.replace('person-', 'Person '), 0], `${w} by ${h}: no name given`);
      await p.wait(READY);
      await clean(p, `${w} by ${h} a name not saved`);
      assert.deepEqual(p.errors.filter((e) => !/500/.test(e)), []);
      await p.close();
      d.failActs(false);
    }

    // The states with something missing, in plain words.
    const bareClips = clips.map((c) => ({ ...c, seen: [] }));
    const states = [
      ['15-words-only', { clips: bareClips }, 'film:objects'],
      ['16-clips-not-read', { failClips: true }, 'film:objects'],
      ['17-nothing-analysed', { presence: barePresence(madePresence()) }, null],
      ['18-no-faces', { presence: { ...madePresence(), vision_faces_enabled: false, film: { ...madePresence().film, people: [] } } }, null],
      ['19-no-places', { presence: { ...madePresence(), film: { ...madePresence().film, places: [] } } }, 'film:places'],
      ['20-no-parts', { presence: { ...madePresence(), parts: [] } }, null],
      ['21-not-read', { fail: true }, null],
    ];
    for (const [name, st, list] of states) {
      const presence = st.presence ?? madePresence();
      d.set(presence);
      d.setClips(st.clips ?? clips);
      d.fail(!!st.fail);
      d.failClips(!!st.failClips);
      for (const [w, h] of SIZES) {
        const size = `${w} by ${h} ${name}`;
        const p = await open(chrome, d.url, { width: w, height: h });
        await p.wait(st.fail ? "return document.querySelector('.bd-said')" : READY);
        if (list) { await p.ev(pickList(list)); await p.wait(READY); }
        const empty = "return document.querySelector('.bd-empty')?.textContent ?? null;";
        if (name === '15-words-only' || name === '16-clips-not-read') {
          // No clip says what is seen in it: things are lines of words, name left and time right.
          const lines = await p.ev(CELLS);
          assert.ok(lines.length && lines.every((l) => !l.tile), `${size}: lines of words`);
          assert.deepEqual(lines.map((l) => [l.id, l.name, l.time]), presence.film.objects.slice(0, lines.length).map((x) => [x.id, x.label, span(x.seconds)]));
          assert.deepEqual(lines.filter((l) => l.chosen).map((l) => l.id), [presence.film.objects[0].id], `${size}: the first line chosen`);
          const r = await p.ev(RIGHT);
          assert.deepEqual([r.large, r.name], [null, presence.film.objects[0].label], `${size}: no picture, the words from the top`);
          await p.key('right');
          assert.equal(await p.ev(chosen), presence.film.objects[1].id, `${size}: Right steps down the lines`);
          await p.ev(`document.querySelector('.bd-line[data-id="${presence.film.objects[4].id}"]').click();`);
          await pause(150);
          assert.equal(await p.ev(chosen), presence.film.objects[4].id, `${size}: a click chooses a line`);
          // People still have their pictures (16 by 9 when the clips could not be read).
          await p.shot(name);
          await clean(p, size);
          await p.key('up', { settle: 200 });
          await p.wait(READY);
          const faces = await p.ev(CELLS);
          assert.ok(faces.length && faces.every((t) => t.tile && t.still === 'ready'), `${size}: people keep their pictures`);
          if (st.failClips) {
            assert.ok(faces.every((t) => !t.crop && Math.abs(t.pic.w / t.pic.h - 16 / 9) < 0.02), `${size}: 16 by 9 without the clips, no face cut out of a frame of unknown shape`);
            await faceMarked(p, null, `${size} without the clips`);
          }
        } else if (name === '17-nothing-analysed') {
          assert.equal(await p.ev(empty), 'Nothing in this film has been analysed yet');
          assert.deepEqual(await p.ev("return [...document.querySelectorAll('.bd-groups .grp-row .grp-count')].map((e) => e.textContent);"), ['0', '0', '0'], `${size}: the lists stay, each with none`);
          assert.deepEqual(await p.ev(commands), ['lists:Groups']);
          await p.shot(name);
        } else if (name === '18-no-faces') {
          assert.equal(await p.ev(empty), 'Find faces is off: Settings, Permissions');
          await p.shot(name);
        } else if (name === '19-no-places') {
          assert.equal(await p.ev(empty), 'No places found in the film');
          await p.shot(name);
        } else if (name === '20-no-parts') {
          assert.equal(await p.ev("return document.querySelector('.bd-words [data-empty=parts]')?.textContent;"), 'The film has no parts yet');
          await p.shot(name);
        } else {
          assert.equal(await p.ev("return document.querySelector('.bd-said').textContent;"), 'The breakdown could not be read. cut0 could not read it.');
          assert.deepEqual(await p.ev(commands), []);
          await p.shot(name);
        }
        await clean(p, size);
        assert.deepEqual(p.errors.filter((e) => !/500/.test(e)), [], `${size}: no page errors`);
        await p.close();
      }
    }
    assert.deepEqual(d.refused, [], 'no answer of 400 or more');
    assert.deepEqual(d.refusedStills, [], 'no still ask the daemon would refuse');
    assert.ok(d.stillPosts.every((n) => n <= 24), 'never more than 24 pictures in one ask');
    assert.ok(d.reads.every((q) => new URL(q, 'http://x').searchParams.get('project') === 'film'), 'every read with its project');
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
    await d.close();
  }
});

// The chosen person's row of moments (none when there is none), and whether each picture has loaded.
const STRIP = `${rectJs} const s = document.querySelector('.bd-moments'); if (!s) return null;
  return { count: s.dataset.count, box: rect(s), words: rect(document.querySelector('.bd-words')), large: document.querySelector('.bd-large').dataset.moment,
    pics: [...s.querySelectorAll('.bd-moment')].map((e) => ({ i: Number(e.dataset.moment), at: e.dataset.at, on: e.classList.contains('on'), still: e.dataset.still, loaded: !!e.querySelector('img')?.complete && e.querySelector('img').naturalWidth > 0, r: rect(e) })) };`;
const STRIP_READY = `${READY.replace('return [...', 'const base = [...').replace('(large.style.display === \'none\' || ok(large));', '(large.style.display === \'none\' || ok(large)); return base && [...document.querySelectorAll(\'.bd-moment\')].every(ok);')}`;

test("the Breakdown: a person's best moments, eight at a time", { skip, timeout: 600000 }, async () => {
  const clips = madeClips();
  const byId = new Map(clips.map((c) => [c.id, c]));
  const d = await serveBreakdown(madePresence(), clips);
  const chrome = await launchChrome();
  const shift = async (p, k) => {
    const [kk, vk] = KEYS[k];
    for (const type of ['keyDown', 'keyUp']) await p.tab.send('Input.dispatchKeyEvent', { type, key: kk, code: kk, windowsVirtualKeyCode: vk, modifiers: 8 });
    await pause(60);
  };
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const presence = madePresence();
      const made = madeMoments(presence);
      d.set(presence);
      d.morning({ faces: madeFaces(presence), moments: made });
      const reads0 = d.reads.length;
      // A person's moments as the view orders them: the highest score first, then as the read has them.
      const best = (person) => { const k = keyOf(person.id); return made.moments.filter((m) => m.in_frame.includes(k)).map((m, i) => [m, i]).sort((a, b) => b[0].score_5 - a[0].score_5 || a[1] - b[1]).map(([m]) => m); };
      const name = (m) => `${m.asset}@${m.peak_s}`;
      const people = presence.film.people;
      assert.ok(made.moments.length > 200 && made.moments.every((m) => byId.has(m.asset) && m.peak_s + 0.5 <= byId.get(m.asset).duration), 'the made-up read holds more than one read gives, each moment inside its clip');
      const p = await open(chrome, d.url, { width: w, height: h });
      await p.wait("return document.querySelector('.bd-moments')");
      await p.wait(STRIP_READY);

      // At rest: the first person's eight best, none in hand; the large picture is still the
      // person's own frame with the mark round the face; the facts are as they were.
      const first = people[0];
      const list = best(first);
      assert.equal(list.length, 23, 'the first person has 23 moments');
      const row = async (pics, from, on, sz) => {
        const st = await p.ev(STRIP);
        assert.equal(st.count, String(list.length));
        assert.deepEqual(st.pics.map((x) => [x.i, x.at]), pics.map((m, k) => [from + k, name(m)]), `${sz}: the moments shown, best first`);
        assert.deepEqual(st.pics.filter((x) => x.on).map((x) => x.i), on < 0 ? [] : [on], `${sz}: the one in hand`);
        assert.ok(st.pics.every((x) => x.still === 'ready' && x.loaded), `${sz}: each a picture`);
        const top = pics.every((m) => byId.get(m.asset).height > byId.get(m.asset).width) ? 56 : 40;
        for (const [k, x] of st.pics.entries()) {
          const c = byId.get(pics[k].asset);
          assert.ok(Math.abs(x.r.w / x.r.h - c.width / c.height) < 0.02, `${sz}: moment ${x.i} at its clip's shape`);
          assert.ok(Math.abs(x.r.h - st.pics[0].r.h) < 0.5 && x.r.h <= top + 0.5, `${sz}: one height, at most ${top} (${x.r.h})`);
          if (k) assert.ok(Math.abs(x.r.x - (st.pics[k - 1].r.x + st.pics[k - 1].r.w + 6)) < 0.5, `${sz}: 6 between two moments`);
        }
        assert.ok(st.pics.at(-1).r.x + st.pics.at(-1).r.w <= st.words.x + st.words.w + 0.5 && st.pics[0].r.x >= st.words.x - 0.5, `${sz}: the row inside the words' box`);
        assert.equal(st.large, String(on), `${sz}: the large picture is the one in hand`);
        return st;
      };
      await row(list.slice(0, 8), 0, -1, `${size} at rest`);
      for (const m of list.slice(0, 8)) assert.ok(d.stillAsks.includes(`${m.asset}@${m.peak_s}`), `${size}: the still at the moment's peak is asked (${name(m)})`);
      // Every fact has its unit: a time, or how many clips. No count that says of what only to who made it.
      const facts = await p.ev("return [...document.querySelectorAll('.bd-rows dd')].map((e) => e.textContent);");
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.bd-rows dt')].map((e) => e.textContent);"), ['In the film', 'Seen in', 'Not used'], `${size}: the facts in order`);
      assert.ok(facts.every((x) => /(\d (s|min|h|clips?|percent)|under 1 s)$/.test(x)), `${size}: each with its unit (${facts.join(' | ')})`);
      const { mark } = await p.ev(FACE);
      assert.ok(mark, `${size}: at rest the mark is round the face`);
      assert.deepEqual(await p.ev(commands), ['lists:Groups', 'step:People', 'name:Name'], `${size}: the commands are as they were`);
      await p.shot('30-moments-rest');
      await clean(p, `${size} moments at rest`);

      // Shift and Right: through all 23, eight at a time; each in hand is the large picture, at its
      // clip's shape, with no mark (the read does not say where the face is in it).
      const shapes = new Set();
      for (let i = 0; i < list.length; i++) {
        await shift(p, 'right');
        await p.wait(STRIP_READY);
        const from = Math.floor(i / 8) * 8;
        await row(list.slice(from, from + 8), from, i, `${size} moment ${i + 1}`);
        assert.equal(await p.ev(ddOf('moments')), `${i + 1} of 23`, `${size}: which one is in hand`);
        const c = byId.get(list[i].asset);
        const r = await p.ev(RIGHT);
        assert.ok(r.large && r.loaded && Math.abs(r.large.w / r.large.h - c.width / c.height) < 0.01, `${size}: moment ${i + 1} large at its clip's shape`);
        assert.equal((await p.ev(FACE)).mark, null, `${size}: no mark on a moment`);
        shapes.add(shapeName(c));
        if (i === 0 || i === 8) await p.shot(i ? '32-moments-second-eight' : '31-moment-in-hand');
        await clean(p, `${size} moment ${i + 1}`);
      }
      assert.ok(shapes.has('up') && shapes.has('wide'), `${size}: upright and wide moments among them (${[...shapes]})`);
      await shift(p, 'right');
      assert.equal(await p.ev(ddOf('moments')), '23 of 23', `${size}: Shift Right at the last stays`);
      // Shift and Left: back through them, and from the first to the person's own frame.
      for (let i = 0; i < list.length; i++) await shift(p, 'left');
      await p.wait(STRIP_READY);
      await row(list.slice(0, 8), 0, -1, `${size} back at rest`);
      await p.wait("return document.querySelector('.breakdown > .bd-mark').style.display !== 'none'");
      await faceMarked(p, first.sample_box, `${size} back at rest`);
      await shift(p, 'left');
      assert.equal(await p.ev(ddOf('moments')), null, `${size}: Shift Left at rest stays`);
      // A click takes one in hand; a click on it again lets it go.
      await p.ev("document.querySelector('.bd-moment[data-moment=\"2\"]').click();");
      await p.wait(STRIP_READY);
      await row(list.slice(0, 8), 0, 2, `${size} clicked`);
      await p.ev("document.querySelector('.bd-moment[data-moment=\"2\"]').click();");
      await p.wait(STRIP_READY);
      await row(list.slice(0, 8), 0, -1, `${size} clicked again`);

      // The next person is the owner: alone as the read says it. One in hand is let go by choosing another person.
      await p.ev("document.querySelector('.bd-moment[data-moment=\"1\"]').click();");
      await p.key('right');
      await p.wait(`return document.querySelector('.bd-moments')?.dataset.count === '${best(people[1]).length}'`);
      await p.wait(STRIP_READY);
      const mine = best(people[1]);
      assert.equal(keyOf(people[1].id), made.me);
      assert.equal(mine.length, 9);
      assert.deepEqual((await p.ev(STRIP)).pics.map((x) => [x.at, x.on]), mine.slice(0, 8).map((m) => [name(m), false]), `${size}: eight of nine, none in hand`);
      await clean(p, `${size} the owner`);
      // Three moments: three pictures.
      await p.key('right');
      await p.wait("return document.querySelector('.bd-moments')?.dataset.count === '3'");
      await p.wait(STRIP_READY);
      const three = best(people[2]);
      assert.deepEqual((await p.ev(STRIP)).pics.map((x) => x.at), three.map(name), `${size}: all three`);
      await p.shot('33-three-moments');
      await clean(p, `${size} three moments`);
      // One the faces read does not have, and one with no moments: as before, no row and no fact.
      for (const i of [NOT_JOINED, 4]) {
        await p.key('right');
        await pause(400);
        assert.equal(await p.ev(chosen), people[i].id);
        assert.equal(await p.ev(STRIP), null, `${size}: no row of moments for person ${i + 1}`);
        assert.deepEqual(await p.ev("return [...document.querySelectorAll('.bd-rows dd')].map((e) => e.dataset.row).filter((x) => !['film', 'clips', 'unused'].includes(x));"), [], `${size}: the facts as before`);
        await clean(p, `${size} person ${i + 1}`);
      }
      // Back at the first: nothing is read twice. One faces read; one people-moments read a person
      // the faces read knows, by the person's key, for up to 1000.
      for (let k = 0; k < 4; k++) await p.key('left', { settle: 30 });
      await p.wait(STRIP_READY);
      await row(list.slice(0, 8), 0, -1, `${size} back at the first`);
      const reads = d.reads.slice(reads0).map((q) => new URL(q, 'http://x').searchParams.get('person')).filter(Boolean);
      const shown = (x) => `${x.sample_still.of.asset}@${Number(x.sample_still.of.in)}@${(x.sample_box ?? []).join(',')}`;
      assert.deepEqual(reads.sort(), [0, 1, 2, 3, 4].map((i) => shown(people[i])).sort(), `${size}: each person's moments read once`);

      // A name being typed stays through a new drawing.
      await p.key('r');
      await p.wait("return document.activeElement?.classList.contains('bd-rename')");
      await p.type('Mi');
      await p.ev("dispatchEvent(new Event('resize'));");
      await pause(150);
      assert.deepEqual(await p.ev("return [document.querySelector('.bd-rename').value, document.activeElement === document.querySelector('.bd-rename')];"), ['Mi', true], `${size}: what is typed stays`);
      await p.key('esc');
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();
    }

    // people-moments or faces refused: the view is as before, and says nothing about it.
    for (const off of [{ moments: 'fail' }, { faces: 'fail' }, { faces: null, moments: null }]) {
      const presence = madePresence();
      d.set(presence);
      d.morning({ faces: madeFaces(presence), moments: madeMoments(presence), ...off });
      const p = await open(chrome, d.url, { width: 1380, height: 800 });
      await p.wait(READY);
      await pause(500);
      assert.equal(await p.ev(STRIP), null, 'no row of moments');
      assert.deepEqual(await p.ev("return [[...document.querySelectorAll('.bd-rows dt')].map((e) => e.textContent), document.querySelectorAll('.bd-said').length];"), [['In the film', 'Seen in', 'Not used'], 0], 'the facts as before, nothing said');
      await faceMarked(p, presence.film.people[0].sample_box, 'a read refused');
      await clean(p, 'a newer read refused');
      assert.deepEqual(p.errors.filter((e) => !/500|404/.test(e)), []);
      await p.close();
    }
    assert.deepEqual(d.refused, [], 'no answer of 400 or more but those meant');
    assert.deepEqual(d.refusedStills, [], 'no still ask the daemon would refuse');
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
    await d.close();
  }
});

test('the Breakdown: a place by the places read', { skip, timeout: 600000 }, async () => {
  const clips = madeClips();
  const byId = new Map(clips.map((c) => [c.id, c]));
  const d = await serveBreakdown(madePresence(), clips);
  const chrome = await launchChrome();
  // The clips the read puts at a place of the lists: the same name, or the same GPS cell (the
  // presence read's to a tenth of a degree, the places read's to a hundredth).
  const tenth = (cell) => cell.split(',').map((x) => Number(x).toFixed(1)).join(',');
  const at = (read, item) => read.places.filter((e) => e.place && (e.place.replace(/^geo:/, '').toLowerCase() === item.label.toLowerCase() || (!!item.cell && !!e.cell && tenth(e.cell) === item.cell)));
  const from = (es) => {
    const gps = es.filter((e) => e.has_gps).length;
    const near = es.filter((e) => e.inferred).length;
    return [gps && (gps === es.length ? 'GPS' : `GPS ${gps}`), near && (near === es.length ? 'nearby clips' : `nearby clips ${near}`)].filter(Boolean).join(', ') || null;
  };
  const labels = "return [...document.querySelectorAll('.bd-rows dt')].map((e) => e.textContent);";
  const count = (list) => `${openSide(list.split(':')[0])} return document.querySelector('.bd-groups .grp-row[data-row="${list}"] .grp-count')?.textContent ?? null;`;
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const presence = madePresence();
      const read = madePlaces(clips);
      assert.deepEqual([read.places.length, read.total], [880, 880], 'one entry a clip');
      d.set(presence);
      d.morning({ faces: null, moments: null, places: read });
      const reads0 = d.reads.length;
      const asks0 = d.stillAsks.length;
      const p = await open(chrome, d.url, { width: w, height: h });
      await p.wait(READY);
      // The places not in the film gain the two the read adds; the film's stay eight.
      await p.wait(`${openSide('unused')} return document.querySelector('.bd-groups .grp-row[data-row="unused:places"] .grp-count')?.textContent === '36';`);
      assert.deepEqual([await p.ev(count('film:places')), await p.ev(count('unused:places'))], ['8', '36'], `${size}: the counts`);

      // The film's places: each one's clips as the read counts them, and where they have the place from.
      await p.ev(pickList('film:places'));
      await p.wait(READY);
      const places = presence.film.places;
      const want = { lake: ['158', 'GPS'], harbour: ['160', 'GPS 106, nearby clips 54'], meadow: ['107', 'GPS'], mountain: ['54', 'GPS'], forest: ['53', 'nearby clips'], road: ['53', null], ...Object.fromEntries(['beach', 'orchard'].map((l) => [l, [String(places.find((x) => x.label === l).assets), null]])) };
      for (const [i, x] of places.entries()) {
        await stepTo(p, places, i);
        const es = at(read, x);
        assert.deepEqual([es.length ? String(es.length) : String(x.assets), from(es)], want[x.label], `the made-up read puts ${want[x.label][0]} clips at ${x.label}`);
        assert.deepEqual([await p.ev(ddOf('clips')), await p.ev(ddOf('from'))], [inClips(want[x.label][0]), want[x.label][1]], `${size}: ${x.label}: its clips, and where from`);
        const notUsed = presence.unused.places.some((y) => y.id === x.id);
        assert.deepEqual(await p.ev(labels), ['In the film', 'Seen in', want[x.label][1] && 'From', notUsed && 'Not used'].filter(Boolean), `${size}: ${x.label}: a fact only when it has something to say`);
        if (x.label === HARBOUR.label) await p.shot('40-place-gps-and-nearby');
        await clean(p, `${size} ${x.label}`);
      }
      assert.equal(places.find((x) => x.label === HARBOUR.label).cell, HARBOUR.cell, 'the harbour is joined by its GPS cell alone');

      // Not in the film: the read's own places among the others, most time first. Boat shed is not
      // one of them: the film uses one of its clips.
      await p.ev(pickList('unused:places'));
      await p.wait(READY);
      const added = ADDED.filter(([, , inFilm]) => !inFilm).map(([label]) => {
        const es = read.places.filter((e) => e.place === label);
        return { id: `place:${label.toLowerCase()}`, label, es, seconds: es.reduce((sum, e) => sum + byId.get(e.asset).duration, 0) };
      });
      assert.deepEqual(added.map((x) => [x.label, x.es.length, x.es.every((e) => !byId.get(e.asset).film)]), [['Old jetty', 3, true], ['Ice rink', 5, true]]);
      assert.ok(read.places.filter((e) => e.place === 'Boat shed').some((e) => byId.get(e.asset).film), 'the film uses a clip of Boat shed');
      const all = [...presence.unused.places, ...added].map((x, i) => [x, i]).sort((x, y) => y[0].seconds - x[0].seconds || x[1] - y[1]).map(([x]) => x);
      const shown = await p.ev(CELLS);
      assert.deepEqual(shown.map((t) => [t.id, t.name, t.time]), all.slice(0, shown.length).map((x) => [x.id, x.label, span(x.seconds)]), `${size}: places by time in the footage not used`);
      const first = (es) => { const c = byId.get(es[0].asset); return `${c.id}@${Math.min(1, c.duration / 2)}`; };
      for (const [label, clipsWant, fromWant, pictured] of [['Old jetty', '3', 'nearby clips 2', true], ['Ice rink', '5', null, true], ['island', '53', null, true], ['tunnel', '53', 'nearby clips', true], ['car park', null, null, false]]) {
        const i = all.findIndex((x) => x.label === label);
        await stepTo(p, all, i);
        const x = all[i];
        const es = x.es ?? at(read, x);
        const tile = (await p.ev(CELLS)).find((t) => t.id === x.id);
        const r = await p.ev(RIGHT);
        assert.equal(r.name, label);
        assert.deepEqual([await p.ev(ddOf('film')), await p.ev(ddOf('clips')), await p.ev(ddOf('from')), await p.ev(ddOf('unused'))], [null, inClips(clipsWant ?? x.assets), fromWant, span(x.seconds)], `${size}: ${label}: its facts`);
        if (pictured) {
          // A place no clip's own list shows takes the still of its first clip in the read.
          assert.ok(NO_PICTURE.has(label) || x.es, `${label} had no picture before`);
          assert.ok(tile.still === 'ready' && r.large && r.loaded, `${size}: ${label} has a picture now`);
          assert.ok(d.stillAsks.slice(asks0).includes(first(es)), `${size}: ${label}: the still of its first clip in the read (${first(es)})`);
        } else {
          assert.ok(NO_PICTURE.has(label) && !es.length && tile.still === 'none' && r.large === null, `${size}: ${label} is not in the read: no picture, as before`);
        }
        assert.equal(await p.ev("return document.querySelectorAll('.bd-parts, .bd-parts-title').length;"), 0, `${size}: no parts for a place not in the film`);
        if (label === 'Old jetty') await p.shot('41-place-the-read-adds');
        if (label === 'island') await p.shot('42-place-pictured-by-its-first-clip');
        await clean(p, `${size} ${label}`);
      }
      assert.ok(!all.some((x) => x.label === 'Boat shed') && all.length === 36);
      const lists = d.reads.slice(reads0).map((q) => new URL(q, 'http://x').searchParams.get('list')).filter(Boolean);
      assert.ok(lists.length && new Set(lists).size === lists.length, `${size}: each list read once, when it is opened`);
      assert.deepEqual(p.errors.filter((e) => !/404/.test(e)), [], `${size}: no page errors`);
      await p.close();
    }

    // The places read refused: the view is as before, and says nothing about it.
    {
      const presence = madePresence();
      d.set(presence);
      d.morning({ places: 'fail' });
      const p = await open(chrome, d.url, { width: 1380, height: 800 });
      await p.wait(READY);
      await p.ev(pickList('film:places'));
      await p.wait(READY);
      await pause(400);
      assert.deepEqual([await p.ev(count('unused:places')), await p.ev(ddOf('clips')), await p.ev(ddOf('from')), await p.ev("return document.querySelectorAll('.bd-said').length;")], ['34', inClips(presence.film.places[0].assets), null, 0]);
      await clean(p, 'the places read refused');
      assert.deepEqual(p.errors.filter((e) => !/500|404/.test(e)), []);
      await p.close();
    }
    assert.deepEqual(d.refused, [], 'no answer of 400 or more but those meant');
    assert.deepEqual(d.refusedStills, [], 'no still ask the daemon would refuse');
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
    await d.close();
  }
});

// The middle box as headings and lines of words, top to bottom.
const MIDDLE = `${rectJs} // A line's box from where its words start (its band reaches 8 before them).
  const words = (e) => { const r = rect(e); if (e.classList.contains('bd-head')) return r; const x = rect(e.querySelector('.bd-row-text')).x; return { ...r, x, w: r.x + r.w - x }; };
  return [...document.querySelectorAll('.bd-space > .bd-head, .bd-space > .bd-line')].map((e) => ({ head: e.classList.contains('bd-head'), open: e.classList.contains('open'), chosen: e.classList.contains('chosen'),
  text: e.classList.contains('bd-head') ? e.textContent : e.querySelector('.bd-row-text').textContent, value: e.querySelector('.bd-row-count')?.textContent ?? null, r: words(e) })).sort((a, b) => a.r.y - b.r.y);`;
const FACTS = "return [...document.querySelectorAll('.bd-rows dt')].map((e) => [e.textContent, e.nextElementSibling.textContent]);";
const LISTS = "return [...document.querySelector('.bd-groups .grp-list').children].map((e) => (e.classList.contains('grp-strip') ? e.querySelector('.grp-heading').textContent : e.querySelector('.grp-text').textContent + ' ' + e.querySelector('.grp-count').textContent));";

test('the Breakdown: the songs the film plays', { skip, timeout: 600000 }, async () => {
  const clips = madeClips();
  const d = await serveBreakdown(madePresence(), clips);
  const chrome = await launchChrome();
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const presence = madePresence();
      const read = madeSongs(presence);
      assert.deepEqual([read.songs.length, read.joins.length, presence.parts.length], [40, 5, 6], 'the made-up read has the counts it says');
      d.set(presence);
      d.morning({ faces: null, moments: null, places: null, songs: read });
      const reads0 = d.reads.length;
      const p = await open(chrome, d.url, { width: w, height: h });
      await p.wait(READY);
      await p.wait(`return document.querySelector('.bd-groups .grp-row[data-row="film:songs"]')`);
      // A new group after the film's places, with the songs the joins name; nothing opens by itself.
      assert.deepEqual(await p.ev(LISTS), ['In the film', 'People 35', 'Things 50', 'Places 8', 'Songs 5', 'Not used'], `${size}: the lists`);
      assert.equal(await p.ev(openList), 'film:people', `${size}: PEOPLE still open`);
      for (const want of ['film:objects', 'film:places', 'film:songs']) { await p.key('down', { settle: 200 }); await p.wait(opens(want)); assert.equal(await p.ev(openList), want, `${size}: Down reaches ${want}`); }
      await pause(300);

      // The songs in film order, no pictures: lines under the name of the part each first plays in.
      const want = [['Plans'], ['Harbour theme', '3 min 32 s'], ['Wet paint'], ['Low Tide', '3 min 4 s'], ['Varnish all day'], ['Long Way Round', '4 min 12 s'], ['Song 4', '2 min 24 s'], ['Rope class'], ['Evening Song', '3 min 18 s']];
      const mid = await p.ev(MIDDLE);
      assert.deepEqual(mid.map((x) => (x.head ? [x.text] : [x.text, x.value])), want, `${size}: the songs under their parts`);
      assert.deepEqual(SONGS.map(([name]) => name), ['Harbour theme', 'Low Tide', 'Long Way Round', null, 'Evening Song'], 'the fourth song has no sound file in the media read, so it is named by its number');
      assert.equal(await p.ev("return document.querySelectorAll('.bd-pic, .bd-cell, .bd-space > .bd-mark').length;"), 0, `${size}: no pictures`);
      for (const [k, x] of mid.entries()) {
        assert.ok(Math.abs(x.r.x - mid[0].r.x) < 0.5 && x.r.h === 24, `${size}: one left edge, lines of 24`);
        if (k) assert.equal(x.r.y - mid[k - 1].r.y, x.head ? 34 : 24, `${size}: lines 24 apart, 10 more before a heading`);
      }
      const box = await p.ev(`${rectJs} return rect(document.querySelector('.bd-grid'));`);
      assert.ok(mid.every((x) => x.r.x + x.r.w <= box.x + box.w + 0.5), `${size}: the lines inside the middle box`);
      let run = 0;
      for (const x of mid) { run = x.head ? 0 : run + 1; assert.ok(run <= 10, `${size}: no more than ten lines under one heading`); }
      // The first is chosen: its heading open, no picture, its facts from the top of the right box.
      const facts = [
        [['Length', '3 min 32 s'], ['Tempo', '96 bpm'], ['Next song', 'Low Tide'], ['Joins at', '4:54']],
        [['Length', '3 min 4 s'], ['Tempo', '120 bpm'], ['Next song', 'Long Way Round'], ['Joins at', '6:51']],
        [['Length', '4 min 12 s']],
        [['Length', '2 min 24 s'], ['Tempo', '128 bpm'], ['Next song', 'Evening Song'], ['Joins at', '8:29']],
        [['Length', '3 min 18 s'], ['Tempo', '85 bpm']],
      ];
      const names = want.filter((x) => x.length === 2).map((x) => x[0]);
      const heads = ['Plans', 'Wet paint', 'Varnish all day', 'Varnish all day', 'Rope class'];
      assert.deepEqual(presence.parts.map((x) => x.film_in_s), [0, 138, 294, 411, 509, 606], 'the parts begin at 2:18, 4:54, 6:51, 8:29 and 10:06');
      for (let i = 0; i < names.length; i++) {
        if (i) await p.key('right');
        const now = await p.ev(MIDDLE);
        assert.deepEqual(now.filter((x) => x.chosen).map((x) => x.text), [names[i]], `${size}: Right reaches ${names[i]}`);
        assert.deepEqual(now.filter((x) => x.open).map((x) => x.text), [heads[i]], `${size}: its part's heading is the open one`);
        const r = await p.ev(RIGHT);
        assert.deepEqual([r.large, r.name, r.pale], [null, names[i], false], `${size}: ${names[i]}: no picture, its name`);
        assert.deepEqual(await p.ev(FACTS), facts[i], `${size}: ${names[i]}: its facts`);
        assert.equal(await p.ev("return document.querySelectorAll('.bd-parts, .bd-parts-title, .bd-moments').length;"), 0);
        assert.deepEqual(await p.ev(commands), ['lists:Groups', 'step:Songs'], `${size}: the commands`);
        if (i === 0 || i === 3) await p.shot(i ? '51-song-named-by-number' : '50-songs');
        await clean(p, `${size} ${names[i]}`);
      }
      await p.key('right');
      assert.deepEqual((await p.ev(MIDDLE)).filter((x) => x.chosen).map((x) => x.text), ['Evening Song'], `${size}: Right at the last stays`);
      await p.key('r');
      assert.equal(await p.ev("return document.querySelectorAll('.bd-rename').length;"), 0, `${size}: R does nothing on a song`);
      await p.ev("document.querySelectorAll('.bd-space > .bd-line')[1].click();");
      await pause(150);
      assert.deepEqual((await p.ev(MIDDLE)).filter((x) => x.chosen).map((x) => x.text), ['Low Tide'], `${size}: a click chooses`);
      // Down goes on to the people not in the film, Up comes back.
      await p.key('down', { settle: 200 });
      await p.wait(opens('unused:people'));
      assert.equal(await p.ev(openList), 'unused:people');
      await p.wait(READY);
      await p.key('up', { settle: 200 });
      await p.wait(opens('film:songs'));
      assert.equal(await p.ev(openList), 'film:songs');
      assert.deepEqual(d.reads.slice(reads0).filter((q) => /song-maps|kind=audio/.test(q)), ['/api/board/song-maps?project=film'], `${size}: one song-maps read, not every sound file`);
      assert.equal(d.reads.slice(reads0).filter((q) => q.includes('/media?') && q.includes('ids=')).length, 1, `${size}: then the names of the songs the film plays`);
      assert.deepEqual(p.errors.filter((e) => !/404/.test(e)), [], `${size}: no page errors`);
      await p.close();
    }

    // No sound file named: the songs by their numbers.
    {
      const presence = madePresence();
      d.set(presence);
      d.morning({ songs: { ...madeSongs(presence), audio: [] } });
      const p = await open(chrome, d.url, { width: 1380, height: 800 });
      await p.wait(`return document.querySelector('.bd-groups .grp-row[data-row="film:songs"]')`);
      await p.ev(pickList('film:songs'));
      await pause(300);
      assert.deepEqual((await p.ev(MIDDLE)).filter((x) => !x.head).map((x) => x.text), ['Song 1', 'Song 2', 'Song 3', 'Song 4', 'Song 5']);
      assert.deepEqual((await p.ev(FACTS))[2], ['Next song', 'Song 2']);
      await clean(p, 'songs by their numbers');
      await p.close();
    }
    // No join names a song, or the read is refused: no Songs group, nothing said, no sound files asked.
    for (const songs of [{ ...madeSongs(), joins: [] }, { ...madeSongs(), joins: madeSongs().joins.map((j) => ({ ...j, from_song: null, to_song: null })) }, 'fail']) {
      d.set(madePresence());
      d.morning({ songs });
      const reads0 = d.reads.length;
      const p = await open(chrome, d.url, { width: 1380, height: 800 });
      await p.wait(READY);
      await pause(500);
      assert.deepEqual(await p.ev(LISTS), ['In the film', 'People 35', 'Things 50', 'Places 8', 'Not used'], 'the lists as before');
      assert.equal(await p.ev("return document.querySelectorAll('.bd-said').length;"), 0);
      assert.ok(!d.reads.slice(reads0).some((q) => q.includes('/media?')), 'no sound files asked');
      await clean(p, 'no songs');
      assert.deepEqual(p.errors.filter((e) => !/500|404/.test(e)), []);
      await p.close();
    }
    assert.deepEqual(d.refused, [], 'no answer of 400 or more but those meant');
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
    await d.close();
  }
});
