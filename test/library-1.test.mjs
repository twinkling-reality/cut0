// The Library (src/board/library.js), in headless Chrome on a stand-in daemon with a large made-up
// library (test/library-made.mjs): opened with L and closed with Escape with
// nothing left; 900 clips scroll with under 80 pictures in the page; each group shows at most six
// rows; an empty group says so; a search says why each clip matched; a chosen clip shows every row it
// has data for and none it has not; rename sends exactly one asset_label; no text box overlaps
// another at four window sizes; no answer of 400 or more. Set CUT0_LIBRARY_SHOTS to a folder for
// the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { madeLibrary, serveLibrary, COUNTS } from './library-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_LIBRARY_SHOTS ?? null;
const KEYS = { left: ['ArrowLeft', 37], right: ['ArrowRight', 39], up: ['ArrowUp', 38], down: ['ArrowDown', 40], space: [' ', 32, 'Space'], enter: ['Enter', 13], esc: ['Escape', 27], l: ['l', 76, 'KeyL'], r: ['r', 82, 'KeyR'], slash: ['/', 191, 'Slash'], f: ['f', 70, 'KeyF'], h: ['h', 72, 'KeyH'], o: ['o', 79, 'KeyO'] };

async function open(chrome, url, { width, height }) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 15000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const key = async (k, { shift = false, settle = 120 } = {}) => {
    const [kk, vk, code] = KEYS[k];
    const mods = shift ? 8 : 0;
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk, modifiers: mods, ...(kk.length === 1 ? { text: kk } : {}) });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code: code ?? kk, windowsVirtualKeyCode: vk, modifiers: mods });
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
  // Open the Library from the main screen and wait for its clips and the chosen clip's words.
  const library = async () => {
    await wait("return document.querySelectorAll('.chapters .item').length >= 1");
    await key('l');
    await wait("return document.querySelectorAll('.lib-cell img').length >= 12 && document.querySelector('.lib-rows dd') && document.querySelector('.lib-large img')");
    await wait("return [...document.querySelectorAll('.lib-groups .grp-row')].length || document.querySelectorAll('.lib-groups .grp-strip').length === 7");
    await pause(300);
  };
  return { tab, errors, ev, wait, key, type, shot, library, close: () => tab.send('Page.close').catch(() => {}) };
}

const secs = (t) => `${Math.floor(Math.round(t) / 60)}:${String(Math.round(t) % 60).padStart(2, '0')}`;
const rectJs = 'const rect = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };';
const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
// Every visible text box on the Library, as its own box (a text's own lines, not its whole block).
const TEXTS = `${rectJs}
  const sel = '.lib-top span, .lib-search, .lib-groups .grp-heading, .lib-groups .grp-text, .lib-groups .grp-count, .library p, .lib-clip-name, .lib-clip-sub, .lib-rows dt, .lib-rows dd, .library .frame-command, .lib-cell-name, .lib-result-name, .lib-why, .lib-result-at';
  const view = (e) => { const s = getComputedStyle(e); if (s.visibility === 'hidden' || s.display === 'none') return false; let p = e; while (p) { if (getComputedStyle(p).visibility === 'hidden') return false; p = p.parentElement; } return true; };
  const box = (e) => { const r = rect(e); const scroller = e.closest('.lib-grid, .lib-results, .lib-groups, .lib-words'); if (scroller) { const s = rect(scroller); if (r.y + r.h <= s.y + 0.5 || r.y >= s.y + s.h - 0.5) return null; const y = Math.max(r.y, s.y); const b = Math.min(r.y + r.h, s.y + s.h); return { ...r, y, h: b - y }; } return r; };
  return [...document.querySelectorAll(sel)].filter((e) => view(e) && (e.textContent.trim() || e.tagName === 'INPUT')).map((e) => ({ e: (e.className || e.tagName) + ':' + e.textContent.trim().slice(0, 24), r: box(e), kids: [...document.querySelectorAll(sel)].filter((k) => k !== e && e.contains(k)).length })).filter((x) => x.r && x.r.w > 0 && x.r.h > 0);`;

function noOverlap(boxes, W, H, size) {
  for (const b of boxes) {
    assert.ok(b.r.x >= -0.5 && b.r.y >= -0.5 && b.r.x + b.r.w <= W + 0.5 && b.r.y + b.r.h <= H + 0.5, `${size}: ${b.e} inside the window (${JSON.stringify(b.r)})`);
  }
  const leaves = boxes.filter((b) => !b.kids);
  for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
    assert.ok(!overlap(leaves[i].r, leaves[j].r), `${size}: ${leaves[i].e} ${JSON.stringify(leaves[i].r)} overlaps ${leaves[j].e} ${JSON.stringify(leaves[j].r)}`);
  }
}

// The rows a clip's record should give, from the made-up record itself.
function expectedRows(lib, id, open = false) {
  const { obs } = lib.records.get(id);
  const c = lib.clips.find((x) => x.id === id);
  const has = (n) => obs.some((o) => o.name === n);
  const copied = !!lib.morning?.copies[id];
  // One he holds back says so, with its copy, and what tells its file apart, and nothing of what is in it.
  if (c.held === 'held') return ['held', ...(c.like ? ['like'] : []), ...(copied ? ['copies'] : []), ...(c.label_source === 'owner' ? ['file'] : []), 'folder', 'length', ...(has('meta.taken') ? ['taken'] : []), 'size'];
  const rows = [];
  if (has('vision.labels')) rows.push('seen');
  if (has('vision.people') || has('vision.faces')) rows.push('people');
  if (has('speech.text')) rows.push('said');
  if (has('sound.labels') || has('loudness.summary')) rows.push('sound');
  if (has('motion.summary')) rows.push('motion');
  rows.push('camera');
  if (has('meta.taken')) rows.push('taken');
  if (c.film) rows.push('used');
  if (copied) rows.push('copies');
  // Eight at rest; the rest fold under one row that F opens.
  return open || rows.length <= 8 ? rows : [...rows.slice(0, 8), 'more'];
}

// The bracketed cell, the cell marked chosen and the clip large on the right are the same clip, and
// the brackets sit round that cell's picture.
async function sameClip(p, size) {
  const r = await p.ev(`${rectJs} const cell = document.querySelector('.lib-cell.chosen'); const mark = document.querySelector('.lib-mark'); return { cell: cell?.dataset.clip, words: document.querySelector('.lib-words').dataset.clip, large: document.querySelector('.lib-large').dataset.clip, pic: cell && rect(cell.querySelector('.lib-pic')), mark: mark && rect(mark) };`);
  assert.ok(r.cell && r.cell === r.words && r.cell === r.large, `${size}: one clip chosen (${JSON.stringify(r)})`);
  const room = await p.ev(`${rectJs} const g = document.querySelector('.lib-grid'); return rect(g).x + g.clientWidth;`);
  assert.ok(r.mark.x + r.mark.w <= room, `${size}: the brackets are not cut at the grid's right edge`);
  assert.ok(Math.abs(r.mark.x + 4 - r.pic.x) < 1 && Math.abs(r.mark.y + 4 - r.pic.y) < 1 && Math.abs(r.mark.w - 8 - r.pic.w) < 1 && Math.abs(r.mark.h - 8 - r.pic.h) < 1, `${size}: the brackets on the chosen picture`);
}

test('the Library: every clip and what was found in it', { skip, timeout: 900000 }, async () => {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-library-clip-')));
  const lib = madeLibrary();
  const full = madeLibrary({ filled: true });
  const d = await serveLibrary(lib, { clipDir });
  const f = await serveLibrary(full, { clipDir });
  const chrome = await launchChrome();
  try {
    for (const [w, h] of [[1380, 800], [1440, 900]]) {
      const size = `${w} by ${h}`;
      const sz = `${w}x${h}`;
      const p = await open(chrome, `${d.url}#code=made-up`, { width: w, height: h });
      await p.library();
      await p.shot(`${sz}-1-rest`);
      await sameClip(p, `${size} at rest`);
      // At rest the grid shows each clip's poster; stills are asked only for the clip in hand.
      if (w === 1380) {
        assert.ok(d.posterAsks.length >= 20, `${size}: posters in the grid (${d.posterAsks.length})`);
        assert.ok(new Set(d.stillAsks).size <= 1, `${size}: stills asked only for the clip in hand (${new Set(d.stillAsks).size} clips)`);
      }
      // SEEN times read as lengths, not clock times.
      const seenTimes = await p.ev("return [...document.querySelectorAll('.lib-groups .grp-row[data-row^=\"seen:\"] .grp-count')].map((e) => e.textContent);");
      assert.equal(seenTimes[0], '18 min', `${size}: ${seenTimes}`);
      assert.ok(seenTimes.every((t) => /^(\d+ s|\d+ min|\d+ h( \d+ min)?)$/.test(t)), `${size}: ${seenTimes}`);
      // The fifth column: its brackets whole.
      await p.ev("document.querySelectorAll('.lib-cell')[4].click();");
      await pause(300);
      await sameClip(p, `${size} fifth column`);
      await p.shot(`${sz}-1c-fifth-column`);
      await p.ev("document.querySelector('.lib-cell').click();");
      await pause(200);
      // Down the grid with the keys: the brackets stay on the chosen clip after scrolling.
      await p.ev("document.querySelector('.lib-cell').click();");
      for (let k = 0; k < 60; k++) await p.key('right', { settle: 20 });
      await pause(400);
      assert.ok(await p.ev("return document.querySelector('.lib-grid').scrollTop > 0;"), `${size}: the grid scrolled`);
      await sameClip(p, `${size} after scrolling`);
      await p.shot(`${sz}-1b-scrolled`);
      await p.ev("document.querySelector('.lib-grid').scrollTop = 0; document.querySelector('.lib-cell').click();");
      await pause(300);

      // The top line: the film's name, a button on every page, and the count; LIBRARY is said once, in the row of views.
      const top = await p.ev("return [...document.querySelectorAll('.lib-top .frame-line-left > *')].map((e) => e.textContent);");
      assert.deepEqual(top.slice(1), [`${COUNTS.clips} clips`], `${size}: the top line`);
      assert.equal(await p.ev("return document.querySelector('.lib-top .frame-view.here')?.textContent;"), 'Library', `${size}: LIBRARY is where he is, in the row`);

      // 900 clips: never 80 pictures in the page, at the top, in the middle and at the end; the last
      // clip is reachable.
      const pics = "return document.querySelectorAll('.library img').length;";
      // Six across at these sizes.
      const firstRow = await p.ev("const ys = [...document.querySelectorAll('.lib-cell')].map((e) => e.getBoundingClientRect().top); return ys.filter((y) => y === Math.min(...ys)).length;");
      assert.equal(firstRow, 5, `${size}: five clips across`);
      // SEEN is open at rest; no file names under the pictures; no search asked at rest yet.
      assert.equal(await p.ev("return document.querySelectorAll('.lib-groups .grp-row[data-row^=\"seen:\"]').length;"), 6, `${size}: SEEN open at rest`);
      assert.equal(await p.ev("return [...document.querySelectorAll('.lib-cell-name')].filter((e) => e.textContent).length;"), 0, `${size}: no file names in the grid`);
      assert.equal(await p.ev("return document.querySelectorAll('.lib-groups .grp-strip[data-section=motion]').length;"), 0, `${size}: MOTION is not a way to narrow`);
      assert.ok(!(await p.ev("return document.querySelector('.library').textContent;")).includes('Per clip only'));
      const atRest = await p.ev(pics);
      assert.ok(atRest < 80, `${size}: ${atRest} picture nodes at rest`);
      for (const at of [0.5, 1]) {
        await p.ev(`const g = document.querySelector('.lib-grid'); g.scrollTop = (g.scrollHeight - g.clientHeight) * ${at};`);
        await pause(300);
        const now = await p.ev(pics);
        assert.ok(now < 80, `${size}: ${now} picture nodes scrolled to ${at}`);
      }
      const last = lib.clips.at(-1).id;
      assert.ok(await p.ev(`return !!document.querySelector('.lib-cell[data-clip="${last}"]');`), `${size}: the last clip is in the page at the end`);
      await p.ev("document.querySelector('.lib-grid').scrollTop = 0;");
      await pause(200);

      // Each group: at most six rows, then "and N more"; PEOPLE opened for the shot.
      for (const g of ['seen', 'people', 'said', 'sound', 'taken', 'film']) {
        await p.ev(`document.querySelector('.lib-groups .grp-strip[data-section=${g}]')?.click();`);
        await pause(150);
        const rows = await p.ev(`return document.querySelectorAll('.lib-groups .grp-row[data-row^="${g}:"]').length;`);
        assert.ok(rows <= 6, `${size}: ${g} shows ${rows} rows`);
      }
      const more = await p.ev("return [...document.querySelectorAll('.lib-groups .grp-more')].map((e) => e.textContent);");
      assert.ok(more.every((t) => /^and \d+ more$/.test(t)), `${size}: "and N more" (${more})`);
      await p.ev("document.querySelector('.lib-groups .grp-strip[data-section=people]').click();");
      await p.wait("return document.querySelectorAll('.lib-groups .grp-row[data-row^=\"people:\"] .lib-face img').length >= 6");
      const people = await p.ev("return [...document.querySelectorAll('.lib-groups .grp-row[data-row^=\"people:\"] .grp-text')].map((e) => e.textContent);");
      assert.deepEqual(people, [1, 2, 3, 4, 5, 6].map((n) => `Person ${n}`), `${size}: a face with no name has its number, as an agent says it`);
      assert.equal(await p.ev("return document.querySelector('[data-head=people]')?.textContent;"), 'None named yet', `${size}: said once under the title`);
      // No heading has a number but how many people there are: a clip is in several of its rows, so they have no sum.
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.lib-groups .grp-strip .grp-count')].map((e) => `${e.closest('.grp-strip').dataset.section} ${e.textContent}`);"), ['people 40'], `${size}: no other heading carries a number`);
      assert.ok(await p.ev("return [...document.querySelectorAll('.lib-groups .grp-more')].some((e) => e.textContent === 'and 34 more');"), `${size}: 40 faces, 6 shown, and 34 more`);
      await p.shot(`${sz}-2-group-open`);
      if (w === 1380) {
        // Narrowing: Used shows the used clips, each with the film's colour at its left.
        await p.ev("document.querySelector('.lib-groups .grp-strip[data-section=film]').click();");
        await pause(150);
        await p.ev("document.querySelector('.lib-groups .grp-row[data-row=\"film:used\"]').click();");
        await pause(300);
        assert.equal(await p.ev("return document.querySelector('.lib-count').textContent;"), `${COUNTS.used} of ${COUNTS.clips} clips`, `${size}: narrowed to the used clips`);
        const shownIds = await p.ev("return [...document.querySelectorAll('.lib-cell')].map((e) => e.dataset.clip);");
        assert.ok(shownIds.every((id) => lib.clips.find((c) => c.id === id).film), `${size}: every clip shown is used`);
        await p.ev("document.querySelector('.lib-groups .grp-row[data-row=\"film:used\"]').click();");
        await pause(300);
        assert.equal(await p.ev("return document.querySelector('.lib-count').textContent;"), `${COUNTS.clips} clips`);
      }
      await p.ev("document.querySelector('.lib-groups .grp-strip[data-section=people]').click();");

      // A clip with speech, chosen with the arrows: every row it has data for and none it has not.
      const withSpeech = await p.ev(`return [...document.querySelectorAll('.lib-cell')].map((e) => e.dataset.clip);`);
      const target = withSpeech.find((id) => lib.records.get(id).obs.some((o) => o.name === 'speech.text') && lib.clips.find((c) => c.id === id).width > lib.clips.find((c) => c.id === id).height);
      const order = lib.clips.map((c) => c.id);
      // The keys go where the last click was: the first clip.
      await p.ev(`document.querySelector('.lib-cell[data-clip="${order[0]}"]').click();`);
      await pause(100);
      for (let i = 0; i < order.indexOf(target); i++) await p.key('right', { settle: 30 });
      await p.wait(`return document.querySelector('.lib-words').dataset.clip === '${target}' && document.querySelector('.lib-rows dd[data-row=said]')`);
      await pause(300);
      const rows = await p.ev("return [...document.querySelectorAll('.lib-rows dd')].map((e) => e.dataset.row);");
      assert.deepEqual(rows, expectedRows(lib, target), `${size}: the rows of a clip with speech`);
      assert.equal(await p.ev("return document.querySelector('.lib-words .lib-clip-name').textContent;"), lib.clips.find((c) => c.id === target).file_name, `${size}: its name once, over its facts`);
      const said = await p.ev("return [...document.querySelectorAll('.lib-rows dd[data-row=said] .lib-said-line')].length;");
      assert.equal(said, 1, `${size}: the first line said, on one line`);
      { const hs = await p.ev("return [...document.querySelectorAll('.lib-rows dd')].map((e) => e.dataset.row + ' ' + e.scrollHeight);"); assert.ok(hs.every((x) => Number(x.split(' ')[1]) <= 20), `${size}: every fact on one line at rest (${hs})`); }
      await p.key('f');
      assert.equal(await p.ev("return [...document.querySelectorAll('.lib-rows dd[data-row=said] .lib-said-line')].length;"), 2, `${size}: F opens the first two lines`);
      assert.match(await p.ev("return document.querySelector('.lib-rows dd[data-row=said] .lib-pale').textContent;"), /^and \d+ more lines$/);
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.lib-rows dd')].map((e) => e.dataset.row);"), expectedRows(lib, target, true), `${size}: F opens every fact`);
      await p.key('f');
      const moments = lib.records.get(target).obs.filter((o) => o.name === 'segment.moment').length;
      assert.equal(await p.ev("return document.querySelectorAll('.lib-moment').length;"), moments, `${size}: its moments in one row`);
      await p.key('right', { shift: true });
      assert.equal(await p.ev("return document.querySelector('.lib-moment.on').dataset.moment;"), '1', `${size}: Shift and Right walk the moments`);
      await p.shot(`${sz}-4-speech-clip`);
      await sameClip(p, size);
      assert.doesNotMatch(await p.ev("return document.querySelector('.lib-rows dd[data-row=sound]')?.textContent ?? '';"), /LUFS/);
      assert.match(await p.ev("return document.querySelector('.lib-clip-sub').textContent;"), /^\d+:\d{2}, moment 2 of \d+$/, `${size}: length and moment only`);
      // Space plays it in its place.
      await p.key('space');
      await p.wait("return document.querySelector('.lib-large video')?.src.includes('/media/fixture/')");
      assert.equal(await p.ev("return document.querySelector('.library .frame-command[data-command=play]')?.textContent;"), 'SpacePause', `${size}: Pause while it plays`);
      // Text boxes at this size, with a clip in hand.
      noOverlap(await p.ev(TEXTS), w, h, size);

      // An upright clip, chosen with a click: its rows too, none it has no data for.
      const upright = withSpeech.find((id) => { const c = lib.clips.find((x) => x.id === id); return c.height > c.width && !lib.records.get(id).obs.some((o) => o.name === 'speech.text'); });
      await p.ev(`document.querySelector('.lib-cell[data-clip="${upright}"]').click();`);
      await p.wait(`return document.querySelector('.lib-words').dataset.clip === '${upright}' && document.querySelector('.lib-rows dd[data-row=camera]')`);
      await pause(300);
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.lib-rows dd')].map((e) => e.dataset.row);"), expectedRows(lib, upright), `${size}: the rows of an upright clip`);
      const large = await p.ev(`${rectJs} return rect(document.querySelector('.lib-large'));`);
      assert.ok(Math.abs(large.w / large.h - 9 / 16) < 0.01, `${size}: the upright clip large at its own shape`);
      await p.shot(`${sz}-5-upright-clip`);
      noOverlap(await p.ev(TEXTS), w, h, size);

      // Who is in a clip, by the same words; the one cut0 is not sure of is said to be likely.
      const met = withSpeech.find((id) => lib.records.get(id).who.length === 3);
      await p.ev(`document.querySelector('.lib-cell[data-clip="${met}"]').click();`);
      await p.wait(`return document.querySelector('.lib-words').dataset.clip === '${met}' && document.querySelector('.lib-rows dd[data-row=people]')`);
      const [one, two, maybe] = lib.records.get(met).who.map((x) => x.id.replace('person-', 'Person '));
      assert.equal(await p.ev("return document.querySelector('.lib-rows dd[data-row=people]').textContent;"), `${one}, ${two}, likely ${maybe}; up to 2 at once`, size);
      await p.shot(`${sz}-5-who-is-in-it`);
      noOverlap(await p.ev(TEXTS), w, h, size);
      await p.ev(`document.querySelector('.lib-cell[data-clip="${upright}"]').click();`);
      await p.wait(`return document.querySelector('.lib-words').dataset.clip === '${upright}'`);
      await pause(300);

      // Rename: R, a name, Return: exactly one asset_label.
      const before = d.acts.length;
      await p.key('r');
      await p.wait("return document.activeElement?.classList.contains('lib-rename')");
      await p.type('Dog on the beach');
      await p.key('enter', { settle: 600 });
      assert.deepEqual(d.acts.slice(before), [{ op: 'asset_label', project: 'film', asset: upright, label: 'Dog on the beach' }], `${size}: one asset_label`);
      await p.wait("return document.querySelector('.lib-words .lib-clip-name')?.textContent === 'Dog on the beach'");
      // Put back for the next size.
      Object.assign(lib.clips.find((c) => c.id === upright), { label: lib.clips.find((c) => c.id === upright).file_name, label_source: 'filename' });

      // Search: why each clip matched, its words marked, the time in the clip; no percent, no score.
      await p.key('slash');
      await p.type('ferry');
      await p.key('enter');
      await p.wait("return document.querySelectorAll('.lib-result').length >= 5");
      await pause(500);
      const found = await p.ev("return [...document.querySelectorAll('.lib-result')].map((e) => ({ why: e.querySelector('.lib-why').textContent, b: [...e.querySelectorAll('.lib-why b')].map((x) => x.textContent.toLowerCase()), at: e.querySelector('.lib-result-at').textContent, pics: e.querySelectorAll('.lib-pic').length }));");
      for (const r of found) {
        assert.ok(r.b.includes('ferry'), `${size}: the matched word marked in "${r.why}"`);
        assert.match(r.at, /^\d+:\d{2}$/, `${size}: the time in the clip`);
        assert.equal(r.pics, 1);
        assert.doesNotMatch(r.why, /%|score/i);
      }
      await p.shot(`${sz}-3-search`);
      noOverlap(await p.ev(TEXTS), w, h, size);
      await p.key('right');
      await pause(300);

      // Closing: Escape leaves the results, then the Library; nothing of it is left, and the main
      // screen's keys work again.
      await p.key('esc');
      assert.equal(await p.ev("return document.querySelectorAll('.lib-result').length;"), 0, `${size}: Escape leaves the results`);
      await p.key('esc');
      // It fades off the film over 180 ms, then is gone.
      await p.wait("return !document.querySelector('.library')", 3000).catch(() => {});
      assert.equal(await p.ev("return document.querySelectorAll('.library, [class^=lib-], [class*=\" lib-\"]').length;"), 0, `${size}: nothing of the Library left`);
      const chosen = await p.ev("return document.querySelector('main').dataset.chosen;");
      await p.key('right', { settle: 300 });
      assert.notEqual(await p.ev("return document.querySelector('main').dataset.chosen;"), chosen, `${size}: the main screen's keys work after closing`);
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();

      // No text box overlaps another, at rest with a group open, at four sizes (here, at this one).
      // The filled library: labels under the pictures and names for people.
      const q = await open(chrome, `${f.url}#code=made-up`, { width: w, height: h });
      await q.library();
      await q.ev("document.querySelector('.lib-groups .grp-strip[data-section=people]').click();");
      await q.wait("return document.querySelectorAll('.lib-groups .grp-row[data-row^=\"people:\"] .lib-face img').length >= 6");
      const names = await q.ev("return [...document.querySelectorAll('.lib-groups .grp-row[data-row^=\"people:\"] .grp-text')].map((e) => e.textContent);");
      assert.ok(names.every((n) => n.length > 1), `${size}: named people show their names`);
      assert.ok(await q.ev("return [...document.querySelectorAll('.lib-cell-name')].every((e) => e.textContent.length > 3);"), `${size}: labels under the pictures`);
      assert.ok(await q.ev("return [...document.querySelectorAll('.lib-cell-name')].every((e) => e.getBoundingClientRect().height <= 29);"), `${size}: two lines at most`);
      // Every line as drawn (its text's own box) inside its cell, at 1 px: long camera
      // file names in capitals, digits and underscores, and long analysed labels.
      const words = await q.ev("return [...document.querySelectorAll('.lib-cell .lib-cell-name > span')].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return [e.textContent, Math.round(r.getBoundingClientRect().width * 10) / 10, e.closest('.lib-cell').getBoundingClientRect().width]; });");
      assert.ok(words.some(([t]) => t.startsWith('Ferry_')) && words.some(([t]) => /^DJI_2024/.test(t)), `${size}: long camera names are in the grid`);
      assert.deepEqual(words.filter(([, tw, cw]) => tw > cw), [], `${size}: every line inside its cell`);
      assert.ok(words.length >= 20, `${size}: lines measured (${words.length})`);
      assert.match(await q.ev("return document.querySelector('.lib-words .lib-clip-name').textContent;"), /\S/);
      await q.shot(`${sz}-6-filled`);
      await q.close();
    }

    // The empty set: Find faces is off (Settings), so PEOPLE says so plainly.
    const bare = madeLibrary();
    bare.presence = { ...bare.presence, vision_faces_enabled: false, film: { ...bare.presence.film, people: [] }, unused: { ...bare.presence.unused, people: [] } };
    for (const c of bare.clips) {
      c.has = c.has.filter((x) => !x.startsWith('motion.'));
      const r = bare.records.get(c.id);
      r.obs = r.obs.filter((o) => !o.name.startsWith('motion.'));
    }
    const e = await serveLibrary(bare, { clipDir });
    try {
      for (const [w, h] of [[1380, 800], [1440, 900]]) {
        const p = await open(chrome, `${e.url}#code=made-up`, { width: w, height: h });
        await p.library();
        // Folded, an empty group carries no count; open, it says why (the shared left list, groups.js).
        assert.equal(await p.ev("return document.querySelector('.lib-groups .grp-strip[data-section=people] .grp-count');"), null, 'an empty group carries no count');
        await p.ev("document.querySelector('.lib-groups .grp-strip[data-section=people]').click();");
        assert.equal(await p.ev("return document.querySelector('[data-empty=people]')?.textContent;"), 'Find faces is off', 'an empty group says why');
        assert.equal(await p.ev("return document.querySelector('.lib-rows dd[data-row=motion]');"), null, 'no motion row where none was found');
        await p.shot(`${w}x${h}-7-empty`);
        await p.close();
      }
    } finally { await e.close(); }

    // Stills late: every still answered pending twice before it is made; clip 1 never has a picture.
    // Clip 0 also has a moment of no length at its very end and one in its middle; every still of
    // clip 3 is refused.
    const lateLib = madeLibrary({ edge: [0] });
    const l2 = await serveLibrary(lateLib, { clipDir, late: 2, none: [1], refuse: [3] });
    try {
      const p = await open(chrome, `${l2.url}#code=made-up`, { width: 1380, height: 800 });
      await p.wait("return document.querySelectorAll('.chapters .item').length >= 1");
      await p.key('l');
      await p.wait("return document.querySelectorAll('.lib-cell').length >= 20");
      const waiting = await p.ev("return document.querySelectorAll('.lib-cell .lib-pic[data-still=waiting]').length;");
      assert.ok(waiting >= 20, `cells wait for their pictures on purpose (${waiting})`);
      await p.shot('1380x800-9-stills-late-waiting');
      await p.wait("const cells = [...document.querySelectorAll('.lib-cell')]; return cells.filter((e) => e.querySelector('img')).length === cells.length - 2;", 20000);
      const none = lateLib.clips[1].id;
      assert.equal(await p.ev(`return document.querySelector('.lib-cell[data-clip="${none}"] .lib-pic').dataset.still;`), 'none', 'a clip with no picture looks unlike one waiting');
      const asks = l2.stillAsks.filter((id) => id === lateLib.clips[2].id).length;
      assert.ok(asks >= 3, `a still not ready is asked again (${asks} asks)`);
      await p.shot('1380x800-9-stills-late-filled');
      assert.deepEqual(l2.refusedStills, [], 'no still ask the daemon would refuse, at the clip end or with no length');
      await p.wait("const m = [...document.querySelectorAll('.lib-moment')]; return m.length >= 9 && m.every((e) => e.querySelector('img'));", 20000);
      const refusedClip = lateLib.clips[3].id;
      assert.equal(await p.ev(`return document.querySelector('.lib-cell[data-clip="${refusedClip}"] .lib-pic').dataset.still;`), 'none', 'a refused still shows it cannot have a picture');
      await pause(2500);
      assert.equal(l2.stillAsks.filter((id) => id === refusedClip).length, 1, 'a refused still is never asked again');
      await p.close();
    } finally { await l2.close(); }

    // Far more than a list shows: 500 unnamed faces and 250 things seen.
    const big = madeLibrary({ people: 500, things: 250, topSeconds: 8000 });
    const b2 = await serveLibrary(big, { clipDir });
    try {
      for (const [w, h] of [[1380, 800], [1440, 900]]) {
        const p = await open(chrome, `${b2.url}#code=made-up`, { width: w, height: h });
        await p.library();
        assert.ok(await p.ev("return [...document.querySelectorAll('.lib-groups .grp-more')].some((e) => e.textContent === 'and 244 more');"), 'SEEN: 6 of 250');
        assert.equal(await p.ev("return document.querySelector('.lib-groups .grp-row[data-row^=\"seen:\"] .grp-count').textContent;"), '2 h 40 min');
        await p.ev("document.querySelector('.lib-groups .grp-strip[data-section=people]').click();");
        await p.wait("return document.querySelectorAll('.lib-groups .grp-row[data-row^=\"people:\"] .lib-face img').length >= 6");
        assert.equal(await p.ev("return document.querySelector('[data-head=people]').textContent;"), 'None named yet');
        assert.ok(await p.ev("return [...document.querySelectorAll('.lib-groups .grp-more')].some((e) => e.textContent === 'and 494 more');"), 'PEOPLE: 6 of 500');
        assert.ok(!(await p.ev("return document.querySelector('.lib-groups').textContent;")).includes('Unnamed'));
        noOverlap(await p.ev(TEXTS), w, h, `${w} by ${h} at 500 faces`);
        await p.shot(`${w}x${h}-10-many-people`);
        await p.close();
      }
    } finally { await b2.close(); }

    // No text box overlaps another at four window sizes, at rest with SEEN open and a clip in hand.
    for (const [w, h] of [[1100, 700], [1380, 800], [1440, 900], [1920, 1080]]) {
      const p = await open(chrome, `${d.url}#code=made-up`, { width: w, height: h });
      await p.library();
      // Four commands at most: with a clip in hand the groups' arrows give way to its own, and still work.
      // Space plays the clip with the groups in hand too, and the corner says so.
      const corner = () => p.ev("return [...document.querySelectorAll('.library .frame-command')].map((e) => e.textContent);");
      assert.deepEqual(await corner(), ['←→Clips', 'SpacePlay', 'RRename', 'HHold back'], `${w} by ${h}: Play stands in the corner as the Library opens`);
      await p.key('up');
      assert.deepEqual(await corner(), ['↑↓Groups', '←→Clips', 'SpacePlay', '/Search'], `${w} by ${h}: the groups in hand`);
      await p.key('space');
      await p.wait("return document.querySelector('.lib-large video')?.src.includes('/media/fixture/')");
      assert.ok((await corner()).length <= 4 && (await corner()).at(-1) === 'EscBack', `${w} by ${h}: the way out among the four`);
      await p.key('esc');
      assert.equal(await p.ev("return document.querySelector('.lib-large video');"), null, `${w} by ${h}: Escape ends it`);
      await p.key('right');
      assert.equal((await corner()).at(-1), 'HHold back', `${w} by ${h}: the clip in hand again`);
      await p.wait("return document.querySelectorAll('.lib-groups .grp-row[data-row^=\"seen:\"]').length === 6 && [...document.querySelectorAll('.lib-groups .grp-row[data-row^=\"seen:\"] .grp-count')].every((e) => e.textContent)");
      await pause(300);
      noOverlap(await p.ev(TEXTS), w, h, `${w} by ${h}`);
      // The words of the chosen clip end above the commands.
      const [words, cmds] = await p.ev(`${rectJs} return [rect(document.querySelector('.lib-words')), rect(document.querySelector('.library .frame-commands'))];`);
      assert.ok(words.y + words.h <= cmds.y, `${w} by ${h}: the words end above the commands`);
      if (w === 1100) await p.shot('1100x700-8-seen-open');
      if (w === 1920) await p.shot('1920x1080-8-seen-open');
      await p.close();
    }
    assert.deepEqual([...d.refused, ...f.refused], [], 'no answer of 400 or more');
    assert.deepEqual([...d.refusedStills, ...f.refusedStills], [], 'no still ask the daemon would refuse');
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally {
    await chrome.close();
    await d.close();
    await f.close();
  }
});

// The reads of what is unused and what is said: Best unused, the last row of IN THE FILM (ledger view unused), its clips at their peak;
// SAID's To camera and Background (speech-meta, timings only); a clip that is there in two files is one card,
// which says so, and says when he holds it back. A daemon
// that answers none of them shows the Library as before.
test('the Library with the reads of what is unused and what is said: best unused, to camera and background, one card for a clip and its copy', { skip, timeout: 600000 }, async () => {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-library-morning-')));
  const lib = madeLibrary({ held: true });
  const old = madeLibrary();
  old.morning = null;
  const d = await serveLibrary(lib, { clipDir });
  const o = await serveLibrary(old, { clipDir });
  const chrome = await launchChrome();
  const m = lib.morning;
  // What he holds back is in none of them.
  const free = (x) => lib.clips.find((c) => c.id === x.asset).held !== 'held';
  const bestIds = [...new Set(m.best.filter(free).map((x) => x.asset))];
  const peakOf = new Map();
  for (const x of m.best) if (!peakOf.has(x.asset)) peakOf.set(x.asset, x.peak_s);
  const clipsSaying = (dl) => new Set(m.speech.filter((x) => x.delivery === dl && free(x)).map((x) => x.asset)).size;
  try {
    for (const [w, h] of [[1100, 700], [1380, 800]]) {
      const size = `${w} by ${h}`;
      const p = await open(chrome, `${d.url}#code=made-up`, { width: w, height: h });
      await p.library();
      await p.ev("document.querySelector('.lib-groups .grp-strip[data-section=film]').click();");
      await p.wait("return document.querySelectorAll('.lib-groups .grp-row[data-row^=\"film:\"]').length === 3");
      assert.equal(await p.ev("return [...document.querySelectorAll('.lib-groups .grp-strip')].at(-1).dataset.section;"), 'film', `${size}: IN THE FILM is the last heading; no heading of its own for the best unused`);
      assert.equal(await p.ev("return document.body.textContent.includes('Scored');"), false, `${size}: no work word`);
      // SAID: two more rows with clip counts.
      await p.ev("document.querySelector('.lib-groups .grp-strip[data-section=said]').click();");
      await pause(200);
      const said = await p.ev("return [...document.querySelectorAll('.lib-groups .grp-row[data-row^=\"said:\"]')].map((r) => [r.dataset.row.split(':')[1], r.querySelector('.grp-text').textContent, r.querySelector('.grp-count').textContent]);");
      assert.deepEqual(said.slice(2), [['camera', 'To camera', `${clipsSaying('to_camera')} clips`], ['background', 'Background', `${clipsSaying('background')} clips`]], `${size}: SAID gains To camera and Background`);
      await p.ev("document.querySelector('.lib-groups .grp-row[data-row=\"said:camera\"]').click();");
      await p.wait(`return document.querySelectorAll('.lib-cell').length && document.querySelector('.lib-top').textContent.includes('${clipsSaying('to_camera')} of')`);
      await p.ev("document.querySelector('.lib-groups .grp-row[data-row=\"said:camera\"]').click();");
      await pause(200);
      // Best unused: the last row of IN THE FILM, its clips; each at its peak.
      await p.ev("document.querySelector('.lib-groups .grp-strip[data-section=film]').click();");
      await pause(200);
      const rows = await p.ev("return [...document.querySelectorAll('.lib-groups .grp-row[data-row^=\"film:\"]')].map((r) => [r.dataset.row.split(':')[1], r.querySelector('.grp-text').textContent]);");
      assert.deepEqual(rows.map((x) => x[1]), ['Used', 'Not used', 'Best unused'], `${size}: Best unused is the last row under IN THE FILM`);
      const row = await p.ev("const r = document.querySelector('.lib-groups .grp-row[data-row=\"film:best\"]'); return [r.querySelector('.grp-text').textContent, r.querySelector('.grp-count').textContent];");
      assert.deepEqual(row, ['Best unused', `${bestIds.length} clips`], `${size}: one row, the clips of the best unused moments`);
      const asked0 = d.asked.size;
      await p.ev("document.querySelector('.lib-groups .grp-row[data-row=\"film:best\"]').click();");
      await p.wait(`return document.querySelector('.lib-top').textContent.includes('${bestIds.length} of')`);
      await p.wait(`return document.querySelectorAll('.lib-cell .lib-img').length >= 6`);
      const atPeak = [...d.asked.keys()].slice(asked0).map((k) => JSON.parse(k).of).filter((x) => peakOf.has(x.asset));
      assert.ok(atPeak.length >= 6 && atPeak.every((x) => Math.abs(Number(x.in) - peakOf.get(x.asset)) < 0.01), `${size}: each clip's picture at its peak (${JSON.stringify(atPeak.slice(0, 3))})`);
      await p.shot(`${w}x${h}-m1-best-unused`);
      // One card for a clip that is there in two files: its last fact says so, and one he holds back says both
      // right under its name.
      const [held, copied] = Object.keys(m.copies);
      await p.ev(`document.querySelector('.lib-groups .grp-row[data-row="film:best"]').click(); return true;`);
      await pause(200);
      for (const id of [held, copied]) {
        await p.ev(`const c = document.querySelector('.lib-cell[data-clip="${id}"]'); c?.scrollIntoView(); c?.click(); return true;`);
        await p.wait(`return document.querySelector('.lib-words').dataset.clip === '${id}'`);
        if (id === copied && !(await p.ev("return !!document.querySelector('.lib-rows dd[data-row=copies]');"))) await p.key('f');
        await p.wait("return !!document.querySelector('.lib-rows dd[data-row=copies]')");
        const facts = await p.ev("return [...document.querySelectorAll('.lib-rows dd')].map((x) => [x.previousElementSibling.textContent, x.textContent]);");
        const also = ['Also', '1 copy'];
        if (id === held) assert.deepEqual(facts.slice(0, 2), [['Held back', 'No agent is told about it'], also], `${size}: what he holds back`);
        else assert.deepEqual([facts.filter((x) => x[0] === 'Also'), facts.some((x) => x[0] === 'Held back')], [[also], false], `${size}: a clip with a copy`);
        await p.shot(`${w}x${h}-m2-${id === held ? 'held' : 'copy'}`);
      }
      assert.equal(await p.ev(`return document.querySelector('.lib-cell[data-clip="${m.copies[held][0]}"]') === null && document.querySelector('.lib-top').textContent.includes('${lib.clips.length} clips');`), true, `${size}: no card of its own for the copy`);
      assert.deepEqual(p.errors, []);
      await p.close();
      // A daemon that answers none of these reads: no new group, no new row, no fact.
      const q = await open(chrome, `${o.url}#code=made-up`, { width: w, height: h });
      await q.library();
      await pause(600);
      assert.deepEqual(await q.ev("document.querySelector('.lib-groups .grp-strip[data-section=film]').click(); await new Promise((r) => setTimeout(r, 200)); return [document.querySelectorAll('.lib-groups .grp-row[data-row^=\"film:\"]').length, document.querySelectorAll('.lib-groups .grp-row[data-row^=\"said:\"]').length, !!document.querySelector('.lib-rows dd[data-row=copies]')];"), [2, 0, false], `${size}: without the reads, the Library as before: no Best unused row`);
      assert.deepEqual(q.errors, []);
      await q.close();
    }
  } finally {
    await chrome.close();
    await d.close();
    await o.close();
  }
});

// H on the chosen clip holds it back, by the owner's own act, and lets a held one go: its card, its fact and the key's
// own word say so at once, and what is held only for looking like it goes with it and says what it looks like.
test('H holds a clip back and lets it go again, and the card says which', { skip, timeout: 600000 }, async () => {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-library-hold-')));
  const chrome = await launchChrome();
  const open_ = [];
  try {
    for (const filled of [true, false]) {
      for (const [w, h] of [[1100, 700], [1380, 800]]) {
        const size = `${w} by ${h}${filled ? ', with names' : ''}`;
        const lib = madeLibrary({ held: true, filled });
        const d = await serveLibrary(lib, { clipDir });
        open_.push(d);
        const p = await open(chrome, `${d.url}#code=made-up`, { width: w, height: h });
        await p.library();
        const [free, , , held, like] = lib.clips;
        const card = (c) => p.ev(`const e = document.querySelector('.lib-cell[data-clip="${c.id}"]'); return [...e.querySelectorAll('.lib-cell-name > span')].map((x) => x.textContent).join(' / ');`);
        const word = () => p.ev("return document.querySelector('.library .frame-command[data-command=hold]')?.textContent ?? null;");
        const fact = () => p.ev("const e = document.querySelector('.lib-rows dd[data-row=held]'); return e ? [e.previousElementSibling.textContent, e.textContent] : null;");
        const choose = async (c) => { await p.ev(`document.querySelector('.lib-cell[data-clip="${c.id}"]').click();`); await p.wait(`return document.querySelector('.lib-words').dataset.clip === '${c.id}' && document.querySelector('.lib-rows dd')`); };
        const corner = () => p.ev("return [...document.querySelectorAll('.library .frame-command')].map((e) => e.dataset.command);");
        const play = async () => (await corner()).filter((x) => x === 'play' || x === 'finder');
        // No picture and no empty place for one: in the grid, large on the right or of a moment.
        const pictures = (c) => p.ev(`const on = (e) => !!e && e.getClientRects().length > 0; return [on(document.querySelector('.lib-cell[data-clip="${c.id}"] .lib-pic')), on(document.querySelector('.lib-large')), document.querySelectorAll('.lib-moment').length > 0];`);
        const shown = (c) => p.wait(`const a = document.querySelector('.lib-cell[data-clip="${c.id}"] .lib-pic img'); const b = document.querySelector('.lib-large img'); return !!a?.naturalWidth && !!b?.naturalWidth;`);
        const words = () => p.ev("const s = document.querySelector('.lib-clip-sub'); return { name: document.querySelector('.lib-clip-name').textContent, sub: s ? s.textContent : null, moments: document.querySelectorAll('.lib-moment').length, rows: [...document.querySelectorAll('.lib-rows dd')].map((e) => e.dataset.row) };");
        // How many clips each row of Said and of In the film counts, and how long a mountain is seen.
        const groups = async () => {
          const out = {};
          for (const g of ['said', 'film', 'seen']) {
            await p.ev(`const s = document.querySelector('.lib-groups .grp-strip[data-section=${g}]'); if (s.getAttribute('aria-expanded') !== 'true') s.click();`);
            await pause(100);
            Object.assign(out, await p.ev(`return Object.fromEntries([...document.querySelectorAll('.lib-groups .grp-row[data-row^="${g}:"]')].map((e) => [e.dataset.row.split(':')[1], e.querySelector('.grp-count').textContent]));`));
          }
          return out;
        };
        const results = async (q) => {
          await p.ev(`const s = document.querySelector('.lib-search'); s.focus(); s.value = ${JSON.stringify(q)};`);
          await p.key('enter', { settle: 100 });
          await p.wait(`const t = document.querySelector('.lib-results-head')?.textContent ?? ''; return t.includes('"${q}"');`);
          await pause(300);
          return p.ev("return [...document.querySelectorAll('.lib-result')].map((e) => ({ clip: e.dataset.clip, why: e.querySelector('.lib-why').textContent, at: e.querySelector('.lib-result-at').textContent }));");
        };
        const rowsNow = () => p.ev("return [...document.querySelectorAll('.lib-rows dd')].map((e) => [e.previousElementSibling.textContent, e.textContent]);");
        // What is held says so; what only looks like it says what.
        assert.match(await card(held), /^Held back \/ \S/, `${size}: the card of a held clip`);
        assert.match(await card(like), /^Held back \/ Looks like \/ IMG_4103$/, `${size}: the card of one that looks like it`);
        await choose(like);
        assert.deepEqual([await word(), await fact()], ['HLet go', ['Held back', 'No agent is told about it']], size);
        assert.deepEqual(await p.ev("const e = document.querySelector('.lib-rows dd[data-row=like]'); return [e.previousElementSibling.textContent, e.textContent];"), ['Looks like', held.file_name], size);
        // Its words are where its picture would be, and say what tells its file apart; O in the place of Space.
        assert.deepEqual([await pictures(like), await pictures(held), await play()], [[false, false, false], [false, false, false], ['finder']], `${size}: no picture of a held clip`);
        const told = await rowsNow();
        assert.deepEqual(told.map((x) => x[0]).slice(0, 2), ['Held back', 'Looks like'], size);
        assert.deepEqual(told.slice(2).filter((x) => x[0] !== 'Taken'), [['Folder', 'Second day/card 2'], ['Length', secs(like.duration)], ['Size', '48.2 MB']], size);
        assert.ok(await p.ev(`${rectJs} const a = rect(document.querySelector('.lib-words')); const b = rect(document.querySelector('.lib-search')); return Math.abs(a.y - b.y) < 1;`), `${size}: the words stand at the top`);
        await p.shot(`${w}x${h}-${filled ? 'names' : 'plain'}-1-like`);
        noOverlap(await p.ev(TEXTS), w, h, size);
        await p.key('o', { settle: 200 });
        await p.key('space', { settle: 200 });
        assert.deepEqual([d.found, await p.ev("return [document.querySelector('.lib-finder'), document.querySelector('.library video')];")], [[{ project: 'film', asset: like.id }], [null, null]], `${size}: cut0 is told which clip, nothing plays`);
        // A clip nothing holds: H, and all three say it before cut0 has answered.
        await choose(free);
        await shown(free);
        assert.deepEqual([await word(), await fact(), /Held back/.test(await card(free)), await play()], ['HHold back', null, false, ['play']], size);
        await p.key('o', { settle: 200 });
        assert.equal(d.found.length, 1, `${size}: O is for a held clip only`);
        // Four commands at most, H always among them.
        assert.deepEqual(await corner(), ['clips', 'play', 'rename', 'hold'], size);
        await p.key('space', { settle: 200 });
        assert.deepEqual(await corner(), ['play', 'rename', 'hold', 'back'], `${size}: while it plays`);
        await p.key('esc', { settle: 200 });
        await p.shot(`${w}x${h}-${filled ? 'names' : 'plain'}-2-free`);
        const was = d.acts.length;
        await p.key('h', { settle: 60 });
        assert.deepEqual([await word(), await fact()], ['HLet go', ['Held back', 'No agent is told about it']], `${size}: held`);
        assert.match(await card(free), /^Held back/, `${size}: at once on its card`);
        assert.deepEqual([await pictures(free), await play()], [[false, false, false], ['finder']], `${size}: its pictures go with it`);
        await pause(500);
        assert.deepEqual(d.acts.slice(was), [{ op: 'hold', project: 'film', asset: free.id, hold: true }], `${size}: one act of his own`);
        assert.deepEqual([await word(), await fact()], ['HLet go', ['Held back', 'No agent is told about it']], `${size}: and so when it is read again`);
        await p.shot(`${w}x${h}-${filled ? 'names' : 'plain'}-3-held`);
        noOverlap(await p.ev(TEXTS), w, h, size);
        await p.key('h', { settle: 500 });
        assert.deepEqual([d.acts.slice(was + 1), await word(), await fact(), /Held back/.test(await card(free))], [[{ op: 'release', project: 'film', asset: free.id }], 'HHold back', null, false], `${size}: the same key undoes it`);
        await shown(free);
        // A clip with words in it, held: its name is its file's, its facts say which it is and no more, and no group
        // and no search by what is in it has it. Let go, all of it is there again.
        const spoken = lib.clips[2];
        await choose(spoken);
        const whole = [await words(), await groups()];
        assert.deepEqual([whole[0].name, whole[0].rows], [filled ? spoken.label : spoken.file_name, expectedRows(lib, spoken.id)], size);
        assert.ok(whole[0].moments > 0, size);
        await choose(spoken);
        await p.key('h', { settle: 60 });
        assert.deepEqual([(await words()).name, (await words()).moments, (await words()).rows.includes('seen')], [spoken.file_name, 0, false], `${size}: at once`);
        await pause(1200);
        assert.deepEqual(await words(), { name: spoken.file_name, sub: null, moments: 0, rows: ['held', 'folder', 'length', 'taken', 'size'] }, `${size}: which clip it is and no more`);
        const less = await groups();
        assert.notEqual(less.mountain, whole[1].mountain, `${size}: the mountain in it is not counted`);
        assert.equal(parseInt(whole[1].with, 10) - parseInt(less.with, 10), 1, `${size}: one clip fewer with speech`);
        assert.deepEqual([less.without, less.used, less.unused], [whole[1].without, whole[1].used, whole[1].unused], `${size}: and none more without`);
        await choose(spoken);
        await p.shot(`${w}x${h}-${filled ? 'names' : 'plain'}-4-which`);
        noOverlap(await p.ev(TEXTS), w, h, size);
        const line = lib.records.get(spoken.id).obs.find((o) => o.name === 'speech.text').value.text;
        assert.equal((await results(line)).some((x) => x.clip === spoken.id), false, `${size}: not found by what is said in it`);
        assert.deepEqual((await results('4102')).map((x) => [x.clip, x.why, x.at]), [[spoken.id, 'NameIMG_4102', '']], `${size}: found by its file's name`);
        await p.shot(`${w}x${h}-${filled ? 'names' : 'plain'}-5-found`);
        noOverlap(await p.ev(TEXTS), w, h, size);
        await p.key('h', { settle: 1200 });
        assert.ok((await results(line)).some((x) => x.clip === spoken.id), `${size}: found again`);
        await p.key('esc', { settle: 200 });
        await choose(spoken);
        assert.deepEqual([await words(), await groups()], whole, `${size}: all of it is back`);
        // Letting the held clip go lets go what was held for looking like it.
        await choose(held);
        await p.key('h', { settle: 600 });
        assert.deepEqual([/Held back/.test(await card(held)), /Held back|Looks like/.test(await card(like)), await fact()], [false, false, null], `${size}: both are free`);
        // In the groups the key is nobody's, as R is there for a person.
        await p.key('up');
        const now = d.acts.length;
        await p.key('h', { settle: 300 });
        assert.deepEqual([d.acts.length, await word()], [now, null], `${size}: not while the keys are in the groups`);
        assert.deepEqual(p.errors, []);
        await p.close();
      }
    }
    // A file that is gone, and a Mac whose Finder cannot be opened: one line each, with the clip it is about.
    for (const [finder, line] of [['gone', 'The file is not there any more.'], ['none', 'cut0 cannot open Finder on this Mac.']]) {
      const made = madeLibrary({ held: true });
      const s = await serveLibrary(made, { clipDir, finder });
      open_.push(s);
      const q = await open(chrome, `${s.url}#code=made-up`, { width: 1100, height: 700 });
      await q.library();
      const choose = (c) => q.ev(`document.querySelector('.lib-cell[data-clip="${c.id}"]').click();`);
      const said = () => q.ev("return document.querySelector('.lib-finder')?.textContent ?? null;");
      await choose(made.clips[3]);
      await q.wait("return document.querySelector('.lib-rows dd[data-row=size]')");
      await q.key('o', { settle: 300 });
      assert.equal(await said(), line);
      noOverlap(await q.ev(TEXTS), 1100, 700, finder);
      await q.shot(`1100x700-finder-${finder}`);
      await choose(made.clips[4]);
      await pause(200);
      assert.equal(await said(), null, 'not under another clip');
      await q.close();
    }
    // One that cut0 refuses is as it was, and the Library says so.
    const lib = madeLibrary();
    const d = await serveLibrary(lib, { clipDir, refuseActs: true });
    open_.push(d);
    const p = await open(chrome, `${d.url}#code=made-up`, { width: 1380, height: 800 });
    await p.library();
    await p.key('h', { settle: 500 });
    assert.deepEqual(await p.ev("return [document.querySelector('.library .frame-command[data-command=hold]').textContent, document.querySelector('.lib-rows dd[data-row=held]'), document.querySelector('.lib-said').textContent];"), ['HHold back', null, 'Nothing was changed. made up: not now.']);
    await p.close();
  } finally {
    await chrome.close();
    for (const d of open_) await d.close();
  }
});
