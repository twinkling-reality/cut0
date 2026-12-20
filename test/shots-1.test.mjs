// The storyboard of one version (src/board/shots.js), in headless Chrome on a stand-in daemon with a
// made-up film (test/shots-made.mjs), beside Review on its own made-up film (test/review-made.mjs).
// At 1380 by 800 and 1100 by 700: the grid of shots has Review's measures (its box, its columns, its
// pictures' places, the line under each); the top line names the version in hand with its count and
// length; the left box lists the parts in film order, the open part's versions newest first with
// their counts, the one in the film marked; the right box reads the version (its movie, its line,
// its facts) and then the shot in hand (what, which of how many, why, its facts); Left and Right step
// the shots, Up and Down the versions; Space plays the movie from the shot in hand, the mark follows
// the shot on screen and what and why change with it; pressing a shot moves the movie there; Play is
// offered for a version whose movie is not made yet too; a version with no whys, one with no shots and
// one whose read is refused each look right; 58 shots scroll to the end with nothing cut at the head; no
// column holds more than ten like lines; nothing reads null, undefined or NaN; Esc closes it. Then
// the app: the view opens by its id and a version from a link, and is not in the row of views.
// Set CUT0_SHOTS_SHOTS to a folder for the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { mediaPart } from './stand-in-reads.mjs';
import { madeReview, madeMorning, serveReview } from './review-made.mjs';
import { openPage, serveShots, madeShots, madeStory, shotsRead, madeMedia, TITLE, MOVIE, MOVIE_LONG, SONG_LINE, LONG_WHY, LONG_LABEL, LONG_WHAT, PARTS } from './shots-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_SHOTS_SHOTS ?? null;
const open = (chrome, url, size) => openPage(chrome, url, size, SHOTS);
const near = (a, b, why, by = 0.6) => assert.ok(Math.abs(a - b) <= by, `${why}: ${a} against ${b}`);
const spanOf = (t) => { const s = Math.round(t); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`; };
const tenth = (t) => { const d = Math.floor(t * 10 + 1e-6); return `${time(Math.floor(d / 10))}.${d % 10}`; };
const time = (t) => { const s = Math.round(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };


const rectJs = 'const rect = (e) => { const r = (typeof e === "string" ? document.querySelector(e) : e).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };';
// A grid's measures: its box, and each picture's place and line relative to it.
const gridJs = (box, tile, at) => `${rectJs} const box = document.querySelector('${box}'); const b = rect(box);
  const tiles = [...box.querySelectorAll('${tile}')].map((e) => { const r = rect(e); const l = e.querySelector('${at}'); const cs = getComputedStyle(l); return { i: Number(e.dataset.i), x: r.x - b.x, y: r.y - b.y + box.scrollTop, w: r.w, h: r.h, at: l.textContent, atTop: rect(l).y - r.y, atCss: [cs.fontSize, cs.lineHeight, cs.color, cs.textAlign] }; }).sort((a, c) => a.i - c.i);
  return { box: b, tiles };`;
const SV_GRID = gridJs('.sv-list', '.sv-tile', '.sv-tile-at');
const RV_GRID = gridJs('.rv-list', '.rv-tile', '.rv-tile-at');
const topJs = "return document.querySelector('.sv-count').textContent;";
const headsJs = "return [...document.querySelectorAll('.sv-groups .grp-strip')].map((g) => [g.querySelector('.grp-heading').textContent, g.querySelector('.grp-count')?.textContent ?? null, g.classList.contains('open')]);";
const rowsJs = "return [...document.querySelectorAll('.sv-groups .grp-row:not(.grp-more)')].map((e) => [e.querySelector('.grp-text').textContent, e.querySelector('.grp-count')?.textContent ?? '', !!e.querySelector('.sv-film'), e.classList.contains('chosen-band')]);";
const wordsJs = "const t = (s) => document.querySelector(s)?.textContent ?? null; const s = document.querySelector('.sv-sentence'); return { name: t('.sv-name'), sub: t('.sv-sub'), sentence: s?.textContent ?? null, pale: s ? getComputedStyle(s).color : null, facts: Object.fromEntries([...document.querySelectorAll('.sv-rows dd')].map((d) => [d.previousSibling.textContent, d.textContent])), lines: s ? Math.round(s.getBoundingClientRect().height / 18) : 0, cut: [...document.querySelectorAll('.sv-words, .sv-name:not(.sv-what), .sv-sentence, .sv-rows dd')].some((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) };";
const cmdsJs = "return [...document.querySelectorAll('.shots-view .frame-command')].map((e) => e.dataset.command + ':' + e.querySelector('.frame-label').textContent);";
const markJs = "const t = document.querySelector('.sv-tile.chosen'); return t ? Number(t.dataset.i) : -1;";
const videoJs = "const v = document.querySelector('.sv-large video'); return v ? { src: new URL(v.src).pathname, t: v.currentTime, paused: v.paused, ready: v.readyState, w: v.videoWidth } : null;";
const largeJs = "const l = document.querySelector('.sv-large'); if (getComputedStyle(l).display === 'none') return { none: true }; const img = l.querySelector('img'); return { video: !!l.querySelector('video'), file: img && img.complete && img.naturalWidth ? new URL(img.src).pathname : null, empty: l.classList.contains('empty') };";
// No word of a program on screen.
const badJs = "const t = document.querySelector('.shots-view').innerText; return ['null', 'undefined', 'NaN', '[object'].filter((w) => t.includes(w));";
// The longest run of lines of text alike (one weight, size and ink) that start at one x and stand
// one under another, nothing between, the top line and the commands aside.
const RUNS = `const lines = [];
  for (const e of document.querySelectorAll('.shots-view *')) {
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || e.closest('.sv-top, .sv-commands')) continue;
    const g = document.createRange();
    for (const t of e.childNodes) {
      if (t.nodeType !== 3 || !t.textContent.trim()) continue;
      g.selectNodeContents(t);
      for (const q of g.getClientRects()) if (q.width >= 1 && q.bottom > 0 && q.top < innerHeight) lines.push({ x: Math.round(q.left), y: q.top, b: q.bottom, key: cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.color });
    }
  }
  const cols = new Map();
  for (const l of lines) { if (!cols.has(l.x)) cols.set(l.x, []); cols.get(l.x).push(l); }
  let most = 0;
  for (const ls of cols.values()) { ls.sort((a, b) => a.y - b.y); let n = 0; let was = null; for (const l of ls) { n = was && l.key === was.key && l.y - was.b <= 14 ? n + 1 : 1; was = l; most = Math.max(most, n); } }
  return most;`;
const INK3 = 'rgb(106, 107, 107)';

test('the storyboard of a version: its shots in Review\'s grid, its movie, what and why for the shot on screen', { skip, timeout: 900000 }, async () => {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-shots-clip-')));
  const movie = path.join(clipDir, 'c1.mp4');
  const shots = madeShots();
  const song = shots['version=arrival-song'];
  const d = await serveShots({ movie });
  const rv = await serveReview({ ...madeReview(), morning: madeMorning() });
  const chrome = await launchChrome();
  try {
    for (const [w, hgt] of [[1380, 800], [1100, 700]]) {
      const size = `${w} by ${hgt}`;
      const sz = `${w}x${hgt}`;
      // Review's grid at this size: TASTE's long holds, drawn as pictures.
      const r = await open(chrome, `${rv.url}review-test.html`, { width: w, height: hgt });
      await r.wait("return document.querySelector('.rv-groups .grp-strip[data-section=taste]')");
      await r.ev("document.querySelector('.rv-groups .grp-strip[data-section=taste]').click();");
      await r.wait("return document.querySelector('.rv-groups .grp-row[data-row=\"taste:long_hold_no_payoff\"]')");
      await r.ev("document.querySelector('.rv-groups .grp-row[data-row=\"taste:long_hold_no_payoff\"]').click();");
      await r.wait("return document.querySelectorAll('.rv-list.tiles .rv-tile').length >= 8");
      await pause(400);
      const rg = await r.ev(RV_GRID);
      await r.close();

      const p = await open(chrome, `${d.url}shots-test.html#arrival-song`, { width: w, height: hgt });
      const good = async (why) => {
        assert.deepEqual(await p.ev(badJs), [], `${size}, ${why}: no null, undefined or NaN on screen`);
        const run = await p.ev(RUNS);
        assert.ok(run <= 10, `${size}, ${why}: no column of more than ten like lines (${run})`);
        const cmds = await p.ev(cmdsJs);
        assert.ok(cmds.length <= 4 && cmds.at(-1) === 'film:Film', `${size}, ${why}: at most four commands, Esc the way back among them (${cmds})`);
        assert.deepEqual(p.errors, [], `${size}, ${why}: no page errors`);
      };
      await p.wait("return document.querySelectorAll('.sv-tile img').length >= 8 && document.querySelector('.sv-large video')");
      await p.wait("return document.querySelector('.sv-large video').readyState >= 1");
      await pause(300);

      // The top line: the film, then the version in hand, its count and its length.
      // Where the whole line has no room the part's name is left out (shots.js draw).
      const topIs = async (part, rest, why) => assert.ok([`${part} ${rest}`, rest].includes(await p.ev(topJs)), `${size}: ${why} (${await p.ev(topJs)})`);
      await topIs('Arrival', 'With the song, 16 shots, 8 s', 'the version in hand on the top line');
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.frame-view.here')].map((e) => e.dataset.view)"), ['film'], `${size}: not in the row of views; FILM is the current page, the storyboard a place in it`);
      // The left box: the six parts in film order, Arrival open, its versions newest first with
      // their counts, With the song in the film and in hand.
      assert.deepEqual((await p.ev(headsJs)).map((x) => x[0]), PARTS.map((x) => x.name), `${size}: the parts in film order`);
      assert.deepEqual((await p.ev(headsJs)).filter((x) => x[2]).map((x) => x[0]), ['Arrival'], `${size}: one part open`);
      await p.wait("return [...document.querySelectorAll('.sv-groups .grp-row:not(.grp-more)')].every((e) => e.querySelector('.grp-count')?.textContent)");
      assert.deepEqual(await p.ev(rowsJs), [['With the song', '16', true, true], ['Shorter', '58', false, false], ['First pass', '0', false, false]], `${size}: Arrival's versions newest first with their counts, With the song in the film and in hand`);
      const filmLine = await p.ev("const s = getComputedStyle(document.querySelector('.sv-groups .sv-film')); return [s.borderLeftColor, s.borderLeftWidth];");
      assert.deepEqual(filmLine, ['rgb(30, 105, 254)', '2px'], `${size}: the version in the film marked in the film's colour`);

      // The grid is Review's: the same box, columns, places, and the line under each picture.
      const g = await p.ev(SV_GRID);
      assert.ok(g.tiles.length >= 12, `${size}: the shots in view drawn (${g.tiles.length})`);
      for (const k of ['x', 'y', 'w', 'h']) near(g.box[k], rg.box[k], `${size}: the box's ${k} is Review's`);
      const across = (t) => t.filter((x) => Math.abs(x.y - t[0].y) < 1).length;
      assert.equal(across(g.tiles), across(rg.tiles), `${size}: as many across as Review`);
      assert.equal(across(g.tiles), w === 1380 ? 4 : 3, `${size}: four across at 1380, three at 1100`);
      for (let k = 0; k < across(rg.tiles) + 1; k++) {
        for (const m of ['x', 'y', 'w', 'h', 'atTop']) near(g.tiles[k][m], rg.tiles[k][m], `${size}: picture ${k}'s ${m} is Review's`);
        assert.deepEqual(g.tiles[k].atCss.slice(0, 2), rg.tiles[k].atCss.slice(0, 2), `${size}: the line under a picture is Review's`);
      }
      assert.deepEqual(g.tiles.map((x) => x.at), song.slice(0, g.tiles.length).map((s) => tenth(s.film_in_s)), `${size}: under each picture its time in the film to a tenth (its shots are half a second), in film order`);
      assert.equal(await p.ev(markJs), -1, `${size}: no shot in hand while the version is`);

      // The right box with the version in hand: its movie, its name, count and length, and what the
      // story read gives of a version picked up from a work folder, under its `followed`: its file's
      // line as it is now (not the first one, which cut0 keeps as the version's reason) and when its
      // file last changed; then By and From. It is the first of its part there: no After.
      let v = await p.ev(videoJs);
      assert.equal(v.src, MOVIE, `${size}: the version's movie in the large place`);
      let words = await p.ev(wordsJs);
      assert.deepEqual([words.name, words.sub, words.sentence], ['With the song', '16 shots, 8 s', SONG_LINE], `${size}: the version's name, count and length, and its own line`);
      assert.deepEqual(words.facts, { By: 'Story agent', Saved: '16 Dec', From: 'Folder' }, `${size}: the version's facts; no After on a version with none before it`);
      assert.ok(!words.cut, `${size}: nothing cut on the right`);
      assert.deepEqual(await p.ev(cmdsJs), ['rows:Versions', 'lines:Shots', 'play:Play', 'film:Film'], `${size}: the commands with a movie ready`);
      await good('a version with a movie');
      await p.shot(`${sz}-01-version-movie`);

      // Right: the first shot in hand, large, with what it is and why; Right again steps on.
      await p.key('right');
      await p.wait("return document.querySelector('.sv-large img')");
      words = await p.ev(wordsJs);
      assert.equal(await p.ev(markJs), 0, `${size}: the first shot marked`);
      assert.deepEqual([words.name, words.sub, words.sentence], [song[0].what, '1 of 16', song[0].why], `${size}: what, which of how many, why`);
      await p.wait("return document.querySelector('.sv-rows dd[data-row=clip]')");
      words = await p.ev(wordsJs);
      assert.deepEqual(words.facts, { Technique: `${song[0].method}, its agent says`, Join: song[0].join, Clip: 'Clip 0 on the road', Length: '0.5 s', Part: 'Arrival' }, `${size}: the shot's facts, the clip by its label`);
      assert.equal(await p.ev(videoJs), null, `${size}: the still, not the movie, for a shot in hand`);
      for (let k = 1; k <= 3; k++) {
        await p.key('right');
        assert.equal(await p.ev(markJs), k, `${size}: Right steps to shot ${k + 1}`);
        assert.equal((await p.ev(wordsJs)).name, song[k].what, `${size}: its what`);
      }
      await p.key('left');
      assert.equal(await p.ev(markJs), 2, `${size}: Left steps back`);
      await good('a shot with what and why');
      await p.shot(`${sz}-02-shot-what-why`);

      // Space plays from the shot in hand: the mark follows the shot on screen, and what and why
      // with it.
      await p.key('space', 50);
      await p.wait("const v = document.querySelector('.sv-large video'); return v && !v.paused && v.currentTime > 1.2");
      assert.deepEqual((await p.ev(cmdsJs))[2], 'play:Pause', `${size}: Pause while it plays`);
      for (let k = 0; k < 6; k++) {
        const at = await p.ev("const v = document.querySelector('.sv-large video'); const t = document.querySelector('.sv-tile.chosen'); return { t: v.currentTime, i: t ? Number(t.dataset.i) : -1, name: document.querySelector('.sv-name').textContent, why: document.querySelector('.sv-sentence').textContent };");
        const on = song.findIndex((s) => at.t >= s.film_in_s && at.t < s.film_out_s);
        assert.ok(Math.abs(at.i - on) <= 1 && (at.i === on || Math.abs(at.t - song[on].film_in_s) < 0.12 || Math.abs(at.t - song[on].film_out_s) < 0.12), `${size}: the mark on the shot on screen (${at.i} at ${at.t} s, ${on} on screen)`);
        assert.deepEqual([at.name, at.why], [song[at.i].what, song[at.i].why], `${size}: what and why of the marked shot`);
        if (k === 2) await p.shot(`${sz}-03-playing`);
        await pause(330);
      }
      // Pressing a shot moves the movie to it.
      await p.ev("document.querySelector('.sv-tile[data-i=\"13\"]').click();");
      await pause(60);
      v = await p.ev(videoJs);
      assert.ok(v.t >= song[13].film_in_s - 0.01 && v.t < song[13].film_out_s, `${size}: the movie moved to the shot pressed (${v.t})`);
      assert.equal((await p.ev(wordsJs)).name, song[13].what, `${size}: and its what is read`);
      await p.key('space');
      v = await p.ev(videoJs);
      assert.ok(v.paused, `${size}: Space pauses`);
      assert.deepEqual((await p.ev(cmdsJs))[2], 'play:Play', `${size}: Play once paused`);
      await good('paused');

      // Down: Shorter, 58 shots with no what or why, its movie not made yet: Play all the same, the first shot large.
      await p.key('down');
      await p.wait("return document.querySelectorAll('.sv-tile').length >= 12 && document.querySelector('.sv-large img')");
      await topIs('Arrival', `Shorter, 58 shots, ${spanOf(shots['version=arrival-shorter'].at(-1).film_out_s)}`, 'Shorter on the top line');
      assert.equal(await p.ev(videoJs), null, `${size}: no movie for a version whose preview is not ready`);
      assert.deepEqual(await p.ev(cmdsJs), ['rows:Versions', 'lines:Shots', 'play:Play', 'film:Film'], `${size}: Play, which has its movie made first (versions-told-apart.test.mjs presses it)`);
      words = await p.ev(wordsJs);
      assert.deepEqual([words.sentence, words.pale], ['No reason recorded', INK3], `${size}: a version with no reason recorded says so, pale`);
      assert.deepEqual(words.facts, { By: 'Story agent' }, `${size}: a version of cut0's own with no date: who made it, and nothing of a folder`);
      assert.ok((await p.ev(largeJs)).file, `${size}: its first shot large`);
      await good('no preview');
      await p.shot(`${sz}-04-no-preview`);
      await p.key('right');
      await p.wait("return document.querySelector('.sv-large img')");
      words = await p.ev(wordsJs);
      assert.deepEqual([words.name, words.sentence, words.pale], ['Shot 1', 'No reason recorded', INK3], `${size}: a shot with no what and no why`);
      await good('no whys');
      await p.shot(`${sz}-05-no-whys`);
      // To the end of 58: the list scrolls; nothing cut at its head, which fades.
      for (let k = 1; k < 58; k++) await p.key('right', 25);
      await pause(400);
      assert.equal(await p.ev(markJs), 57, `${size}: the last shot in hand`);
      const end = await p.ev(`${rectJs} const box = document.querySelector('.sv-list'); const b = rect(box); const last = rect('.sv-tile[data-i="57"]');
        const seen = [...box.querySelectorAll('.sv-tile')].map((e) => rect(e)).filter((r) => r.y + r.h > b.y + 0.5 && r.y < b.y + b.h);
        return { scrolled: box.classList.contains('scrolled'), top: box.scrollTop, inView: last.y >= b.y && last.y + last.h <= b.y + b.h, cutAtHead: seen.filter((r) => r.y < b.y + 8 - 0.5).length, mask: getComputedStyle(box).maskImage };`);
      assert.equal(end.cutAtHead, 0, `${size}: no picture or line cut by the box's top edge`);
      assert.ok(end.top > 0 && end.scrolled && /^linear-gradient\((transparent|rgba\(0, 0, 0, 0\)),.*(transparent|rgba\(0, 0, 0, 0\))\)$/.test(end.mask), `${size}: scrolled, the head fades (${end.mask})`);
      assert.ok(end.inView, `${size}: the last shot in view`);
      await good('58 shots at the end');
      await p.shot(`${sz}-06-58-end`);

      // Down: First pass, no shots: said in the middle, no Shots command.
      await p.key('down');
      await p.wait("return document.querySelector('.sv-empty')");
      assert.equal(await p.ev("return document.querySelector('.sv-empty').textContent;"), 'No shots recorded for this version', `${size}: no shots, said plainly`);
      assert.equal(await p.ev("return getComputedStyle(document.querySelector('.sv-empty')).color;"), INK3, `${size}: pale`);
      assert.equal(await p.ev("return document.querySelectorAll('.sv-tile').length;"), 0);
      assert.equal(await p.ev(topJs), 'Arrival First pass', `${size}: no count on the top line`);
      assert.deepEqual(await p.ev(cmdsJs), ['rows:Versions', 'film:Film'], `${size}: no Shots and no Play`);
      words = await p.ev(wordsJs);
      assert.equal(words.sentence, 'Open on the map and the route drawn north.', `${size}: what the version does, from the read's direction`);
      await good('no shots');
      await p.shot(`${sz}-07-no-shots`);

      // Down into the next part: Ferry opens, Arrival closes; what it plays first.
      await p.key('down');
      await p.wait("return document.querySelectorAll('.sv-tile').length >= 8");
      assert.deepEqual((await p.ev(headsJs)).filter((x) => x[2]).map((x) => x[0]), ['Ferry to the island'], `${size}: one part open at a time`);
      assert.deepEqual((await p.ev(rowsJs)).map((x) => [x[0], x[2], x[3]]), [['As it plays', true, true], ['Slower crossing', false, false]], `${size}: what plays, in the film, first`);
      await good('a part as it plays');

      // Market morning's third version: its read refused. No count, nothing in the middle, no words
      // about it.
      for (let k = 0; k < 3; k++) await p.key('down', 200);
      await p.wait("return document.querySelector('.sv-groups .grp-row.chosen-band')?.dataset.row === 'market-c'");
      await pause(300);
      assert.equal(await p.ev("return document.querySelector('.sv-groups .chosen-band .grp-count')?.textContent ?? '';"), '', `${size}: a refused read gives no count`);
      assert.equal(await p.ev("return document.querySelectorAll('.sv-tile, .sv-empty').length;"), 0, `${size}: and nothing in the middle`);
      assert.equal(await p.ev(topJs), 'Market morning Stalls only', `${size}: the top line names the version alone`);
      assert.ok(d.refused.some((x) => x.includes('version=market-c')), 'the read was refused');
      await good('a refused read');

      // Faces first: two shots the daemon has no clip for (a title, black) are the empty picture with
      // their time under them, large too when in hand; never a broken picture.
      await p.key('down');
      await p.wait("return document.querySelector('.sv-groups .grp-row.chosen-band')?.dataset.row === 'market-b' && document.querySelectorAll('.sv-tile img').length >= 7");
      await pause(300);
      const faces = shots['version=market-b'];
      const holes = await p.ev("return [...document.querySelectorAll('.sv-tile')].filter((e) => !e.querySelector('img')).map((e) => { const pic = e.querySelector('.sv-pic'); return { i: Number(e.dataset.i), empty: pic.classList.contains('empty'), still: pic.dataset.still, fill: getComputedStyle(pic).backgroundColor, at: e.querySelector('.sv-tile-at').textContent }; });");
      assert.deepEqual(holes, [1, 6].map((i) => ({ i, empty: true, still: 'none', fill: 'rgb(234, 235, 235)', at: tenth(faces[i].film_in_s) })), `${size}: the shots with no clip are the empty picture, their time under each`);
      await p.key('right');
      await p.key('right');
      assert.deepEqual(await p.ev("const l = document.querySelector('.sv-large'); return [getComputedStyle(l).display, l.classList.contains('empty'), !!l.querySelector('img, video')];"), ['block', true, false], `${size}: in hand, the empty picture large`);
      assert.equal((await p.ev(wordsJs)).name, 'Title over the square', `${size}: its what`);
      await good('shots with no clip');
      await p.shot(`${sz}-09-no-picture`);

      // Smoke first: every what a sentence or two, no why and no join: what wraps to three lines at
      // most, the reason's place says none is recorded.
      await p.key('down');
      await p.wait("return document.querySelector('.sv-groups .grp-row.chosen-band')?.dataset.row === 'market-a' && document.querySelectorAll('.sv-tile img').length >= 8");
      for (let k = 0; k < 5; k++) {
        await p.key('right');
        const n = await p.ev("const e = document.querySelector('.sv-name'); return { text: e.textContent, h: e.getBoundingClientRect().height, clamp: getComputedStyle(e).webkitLineClamp };");
        assert.equal(n.text, LONG_WHAT[k], `${size}: the what whole in the page`);
        assert.ok(n.h > 19 && n.h <= 3 * 18 + 1 && n.clamp === '3', `${size}: on two or three lines, never more (${n.h})`);
        words = await p.ev(wordsJs);
        assert.deepEqual([words.sentence, words.pale, 'Join' in words.facts, words.cut], ['No reason recorded', INK3, false, false], `${size}: no why recorded, pale; no join`);
        if (k === 3) await p.shot(`${sz}-10-long-what`);
      }
      await good('long whats');

      // Esc closes the view.
      await p.key('esc');
      assert.ok(await p.ev('return window.shotsClosed === true && !document.querySelector(\'.shots-view\');'), `${size}: Esc closes it`);
      await p.close();

      // The slower crossing: the long why (three lines here at 1100), a shot with no why, the long
      // clip name whole.
      const q = await open(chrome, `${d.url}shots-test.html#ferry-slow`, { width: w, height: hgt });
      await q.wait("return document.querySelectorAll('.sv-tile img').length >= 8");
      const slow = shots['version=ferry-slow'];
      for (let k = 0; k < 3; k++) await q.key('right');
      await q.wait("return document.querySelector('.sv-large img')");
      words = await q.ev(wordsJs);
      assert.deepEqual([words.name, words.sentence], ['The wake behind the ferry', LONG_WHY], `${size}: the long why, whole`);
      assert.ok(!words.cut, `${size}: nothing cut`);
      if (w === 1100) assert.equal(words.lines, 3, `${size}: the long why on three lines`);
      const wb = await q.ev(`${rectJs} return { words: rect('.sv-words'), bar: rect('.sv-commands') };`);
      assert.ok(wb.words.y + wb.words.h <= wb.bar.y, `${size}: the words clear of the commands`);
      assert.ok((await q.ev(RUNS)) <= 10, `${size}: the long why: no column of more than ten like lines`);
      assert.deepEqual(await q.ev(badJs), [], `${size}: the long why: nothing reads null`);
      await q.shot(`${sz}-08-long-why`);
      await q.key('right');
      await q.key('right');
      words = await q.ev(wordsJs);
      assert.ok(!slow[4].why && slow[4].what && words.name === slow[4].what && words.sentence === 'No reason recorded', `${size}: a mixed version: a shot with a what and no why`);
      await q.wait(`return document.querySelector('.sv-rows dd[data-row=clip]')?.textContent === ${JSON.stringify(LONG_LABEL)}`);
      words = await q.ev(wordsJs);
      assert.ok(!words.cut, `${size}: the long clip name whole`);
      assert.deepEqual(q.errors, [], `${size}: no page errors`);
      await q.close();
    }
    assert.deepEqual(d.refusedStills, [], 'every still asked as the daemon takes it');
  } finally {
    await chrome.close?.();
    await d.close();
    await rv.close();
  }
});

// A version's movie starts at its part's start and may run before its first shot and after its
// last: there no shot is marked and the version is read, as when its row is in hand.
test('the movie before the first shot and after the last: no shot marked, the version read', { skip, timeout: 300000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-shots-long-'));
  const long = path.join(dir, 'long.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '12', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', long]);
  const late = madeShots()['version=night-late'];
  const base = PARTS.find((x) => x.id === 'p5').from;
  assert.deepEqual([late[0].film_in_s - base, base + 12 - late.at(-1).film_out_s], [5, 4], 'the made-up version starts 5 s in and ends 4 s before its movie');
  const d = await serveShots({ long });
  const chrome = await launchChrome();
  const stateJs = "const v = document.querySelector('.sv-large video'); const t = document.querySelector('.sv-tile.chosen'); return { t: v ? v.currentTime : null, src: v ? new URL(v.src).pathname : null, i: t ? Number(t.dataset.i) : -1, name: document.querySelector('.sv-name')?.textContent ?? null, sub: document.querySelector('.sv-sub')?.textContent ?? null };";
  try {
    for (const [w, hgt] of [[1380, 800], [1100, 700]]) {
      const size = `${w} by ${hgt}`;
      const p = await open(chrome, `${d.url}shots-test.html#night-late`, { width: w, height: hgt });
      await p.wait("return document.querySelectorAll('.shots-view .sv-tile').length === 3 && document.querySelector('.sv-large video')");
      await p.key('space', 50);
      await p.wait("const v = document.querySelector('.sv-large video'); return v && !v.paused && v.currentTime > 0.5");
      let at = await p.ev(stateJs);
      assert.equal(at.src, MOVIE_LONG, `${size}: the version's movie plays`);
      assert.ok(at.t < 5, `${size}: before the first shot (${at.t} s)`);
      assert.deepEqual([at.i, at.name, at.sub], [-1, 'Late light', '3 shots, 3 s'], `${size}: before the first shot nothing is marked and the version is read`);
      // Into the shots: each marked as it plays.
      await p.wait("const v = document.querySelector('.sv-large video'); return v.currentTime > 5.3 && v.currentTime < 7.8");
      at = await p.ev(stateJs);
      const on = late.findIndex((x) => base + at.t >= x.film_in_s && base + at.t < x.film_out_s);
      assert.ok(on >= 0 && Math.abs(at.i - on) <= 1, `${size}: the shot on screen marked (${at.i} at ${at.t} s, ${on})`);
      assert.equal(at.name, late[at.i].what, `${size}: and read`);
      // After the last shot: nothing marked again, the version read.
      await p.wait("const v = document.querySelector('.sv-large video'); return v.currentTime > 8.4", 15000);
      at = await p.ev(stateJs);
      assert.ok(at.t < 12, `${size}: still playing after the last shot (${at.t} s)`);
      assert.deepEqual([at.i, at.name], [-1, 'Late light'], `${size}: after the last shot nothing is marked and the version is read`);
      await p.shot(`${w}x${hgt}-11-after-last-shot`);
      // Pressing a shot moves the movie to its own place, 5 s in for the first.
      await p.ev("document.querySelector('.sv-tile[data-i=\"0\"]').click();");
      await pause(80);
      at = await p.ev(stateJs);
      assert.ok(at.t >= 5 - 0.01 && at.t < 6, `${size}: the first shot is 5 s into the movie (${at.t})`);
      assert.equal(at.i, 0, `${size}: and marked`);
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();
    }
  } finally {
    await chrome.close?.();
    await d.close();
  }
});

test('the app opens the storyboard by its id and a version from a link, outside the row of views', { skip, timeout: 300000 }, async () => {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-shots-clip-')));
  const shots = madeShots();
  const media = madeMedia(shots);
  const answers = {
    '/api/board/shots': (q) => { const ref = q.has('version') ? `version=${q.get('version')}` : `part=${q.get('part')}`; return Array.isArray(shots[ref]) ? shotsRead(ref.slice(ref.indexOf('=') + 1), shots[ref]) : { shots: [] }; },
    '/api/board/media': (q) => mediaPart(q, 'film', media) ?? ({ total: media.length, matching: media.length, assets: media }),
  };
  const real = await serveReal(madeStory(), { title: TITLE, clip: path.join(clipDir, 'c1.mp4'), answers });
  const chrome = await launchChrome();
  try {
    const p = await open(chrome, `${real.url}?view=shots&version=ferry-slow#code=made-up`, { width: 1380, height: 800 });
    await p.wait("return document.querySelectorAll('.shots-view .sv-tile').length >= 8");
    assert.equal(await p.ev("return document.querySelector('.sv-groups .grp-row.chosen-band')?.dataset.row;"), 'ferry-slow', 'the version the link names is in hand');
    assert.deepEqual(await p.ev("return [...document.querySelectorAll('.shots-view .frame-view')].map((e) => e.dataset.view);"), ['film', 'library', 'breakdown', 'review', 'techniques', 'agents', 'settings'], 'the row of views as it was, without Shots');
    await p.key('esc');
    await p.wait("return !document.querySelector('.shots-view') && document.querySelector('.chapters')");
    assert.deepEqual(p.errors, [], 'no page errors');
    await p.close();
  } finally {
    await chrome.close?.();
    await real.close?.();
  }
});
