// The storyboard of a version (src/board/shots.js), unit 5, in headless Chrome with made-up data at
// 1380 by 800 and 1100 by 700: what changed against the version before, for a version picked up
// from a work folder that has one (the made-up film of test/shots-made.mjs madeChangesStory, its
// changes worked out by the engine's own comparison).
// - The top line: after the length, that a shot he liked is gone, in the fault colour; then each count
//   that is not zero, in the order gone, new, changed (changed: every shot the engine calls trimmed,
//   adjusted or moved), as the rest of the line is.
// - The version's facts: under After, one row for each count that is not zero, Gone, New, Changed;
//   Gone and Changed say how many of them he liked ("3, 1 liked"); in Gone that word is in the
//   fault colour, and no number is. Never more than eight facts at rest, on any made-up version.
// - The grid: the gone shots first, the ones he liked first, each group in the order of the
//   version before; tiles of the same size as the film's, "Gone" or "Gone, liked" where a tile says
//   its time, in the fault colour; one hair line; the film's own shots on a new row. One row of
//   gone shots at most: with more, the row's last place says "N more", pale, never in hand; a
//   press on it, or a step of the keys past the last gone shot shown, takes the next gone shot and
//   unfolds them all until he leaves the version. The film's first row starts at one height
//   whether 3 or 12 are gone.
// - A gone shot in hand: what it was, under it "Gone since" and the version before in the fault
//   colour, why, where it stood and how long; a clip cut0 does not hold and a reason kept back read
//   as they do elsewhere.
// - What he liked about a gone shot, and about a shot of the film that was cut: a second paragraph
//   under the reason, his own words in quotation marks or the reporter's sentence as it is, and a
//   fact, Liked, that says who noted it, only as the engine says.
// - A shot of the film in hand: a Change row (New, Shorter, Longer, Changed, Moved).
// - The keys: with no shot in hand Right takes the film's first shot and Left the first gone
//   shot; Right walks the gone shots and after the last takes the film's first; Left walks back
//   and from the first gone shot, or from the film's first shot, puts no shot in hand; the film
//   is never reached through the gone shots. The movie plays the film's shots only.
// - Nothing of this for a version of cut0's own, for a followed one with no version before, and
//   where nothing changed.
// Set CUT0_SHOTS_SHOTS to a folder for the shots. Nothing here reaches a model or the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { openPage, serveShots, madeStory, madeShots, madeChangesStory, madeChangesShots, madeFolderStory, madeFolderShots, madeLostStory, madeLostShots, shotsRead, LIKED_WAKE, LIKED_GULL, LIKED_SAID, FERRY_LINE } from './shots-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_SHOTS_SHOTS ?? null;
const open = (chrome, url, size) => openPage(chrome, url, size, SHOTS);
const SIZES = [[1380, 800], [1100, 700]];
const INK = 'rgb(17, 18, 18)';
const INK2 = 'rgb(69, 71, 71)';
const INK3 = 'rgb(106, 107, 107)';
const FAULT = 'rgb(194, 65, 12)';
const HAIR = 'rgb(226, 226, 226)';
const NOT_HELD = 'cut0 does not have this clip';

// The top line's count: its words, the words in the fault colour, the colour of the rest, whether
// it stands on the film's name's line and ends before the row of views.
const topJs = "const e = document.querySelector('.sv-count'); const c = e.getBoundingClientRect(); const t = document.querySelector('.shots-view .frame-title').getBoundingClientRect(); const v = document.querySelector('.shots-view .frame-views').getBoundingClientRect(); return { text: e.textContent, fault: [...e.querySelectorAll('*')].filter((x) => getComputedStyle(x).color !== getComputedStyle(e).color).map((x) => [x.textContent, getComputedStyle(x).color]), ink: getComputedStyle(e).color, onLine: Math.abs(c.top - t.top) <= 1.5, clear: c.right <= v.left };";
// The tiles on the page in reading order: a gone one's number or a film shot's, its place in the
// list's box, its size, the line under it and that line's colour, whether it is in hand.
const tilesJs = "const box = document.querySelector('.sv-list').getBoundingClientRect(); return [...document.querySelectorAll('.sv-tile')].map((e) => { const r = e.getBoundingClientRect(); const at = e.querySelector('.sv-tile-at'); const a = at.getBoundingClientRect(); const pic = e.querySelector('.sv-pic').getBoundingClientRect(); return { gone: e.dataset.gone ?? null, i: e.dataset.i ?? null, x: Math.round(r.left - box.left), y: Math.round(r.top - box.top), w: Math.round(r.width), h: Math.round(r.height), foot: Math.round(a.bottom - box.top), head: Math.round(pic.top - box.top), label: at.textContent, ink: getComputedStyle(at).color, size: getComputedStyle(at).fontSize, chosen: e.classList.contains('chosen'), still: !!e.querySelector('img'), name: e.getAttribute('aria-label') }; }).sort((a, b) => a.y - b.y || a.x - b.x);";
// The hair line between the gone shots and the film's: where it is in the list's box, how wide and
// thick, its colour. null when there is none.
const splitJs = "const e = document.querySelector('.sv-split'); if (!e) return null; const box = document.querySelector('.sv-list').getBoundingClientRect(); const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { x: Math.round(r.left - box.left), y: Math.round(r.top - box.top), w: Math.round(r.width), thick: cs.borderTopWidth, ink: cs.borderTopColor, fill: cs.backgroundColor };";
// The words on the right: the name, the small line under it and its colour and size, the
// sentence, its colour and kind, what he liked (its words, colour and kind, and whether it stands
// right under the sentence) and the facts in their order, each with its value's colour.
const wordsJs = "const t = (s) => document.querySelector(s)?.textContent ?? null; const s = document.querySelector('.sv-sentence'); const u = document.querySelector('.sv-sub'); const l = document.querySelector('.sv-liked'); return { name: t('.sv-name'), sub: u?.textContent ?? null, subInk: u ? getComputedStyle(u).color : null, subSize: u ? getComputedStyle(u).fontSize : null, sentence: s?.textContent ?? null, ink: s ? getComputedStyle(s).color : null, why: s?.dataset.why ?? null, liked: l ? [l.textContent, getComputedStyle(l).color, l.dataset.liked, l.previousElementSibling === s, getComputedStyle(l).fontSize] : null, facts: [...document.querySelectorAll('.sv-rows dd')].map((d) => [d.previousSibling.textContent, d.textContent, getComputedStyle(d).color]) };";
// The words in the last place of the gone shots' row when more are gone than it holds: what they
// say, where they stand in the list's box, their ink, size and weight. null when there are none.
const moreJs = "const e = document.querySelector('.sv-rest'); if (!e) return null; const box = document.querySelector('.sv-list').getBoundingClientRect(); const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); const g = document.createRange(); g.selectNodeContents(e); const q = g.getBoundingClientRect(); return { text: e.textContent, x: Math.round(r.left - box.left), y: Math.round(r.top - box.top), w: Math.round(r.width), h: Math.round(r.height), mid: Math.round((q.left + q.right) / 2 - r.left), ink: cs.color, size: cs.fontSize, weight: cs.fontWeight, fill: cs.backgroundColor };";
const factsN = "return document.querySelectorAll('.sv-rows dt').length;";
// Whether anything on the right is cut: the words' box, the name, the sentence, a fact's value.
const cutJs = "return [...document.querySelectorAll('.sv-words, .sv-name:not(.sv-what), .sv-sentence, .sv-rows dd')].some((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1);";
const largeJs = "const l = document.querySelector('.sv-large'); if (getComputedStyle(l).display === 'none') return 'nothing'; if (l.querySelector('video')) return 'movie'; const img = l.querySelector('img'); if (img) return img.complete && img.naturalWidth ? 'still' : 'coming'; return l.classList.contains('empty') && getComputedStyle(l).backgroundColor === 'rgb(234, 235, 235)' ? 'empty' : 'odd';";
const cmdsJs = "return [...document.querySelectorAll('.shots-view .frame-command')].map((e) => e.dataset.command + ':' + e.querySelector('.frame-label').textContent);";
const boxJs = "const b = document.querySelector('.sv-list'); return { h: Math.round(b.getBoundingClientRect().height), scroll: Math.round(b.scrollTop), room: b.scrollHeight - b.clientHeight };";
const badJs = "const t = document.querySelector('.shots-view').innerText; return ['null', 'undefined', 'NaN', '[object', 'hidden until'].filter((w) => t.includes(w));";
// Every colour of letters in the view that is not one of the three inks or the page's.
const faultsJs = "return [...document.querySelectorAll('.shots-view *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && getComputedStyle(e).color === 'rgb(194, 65, 12)').map((e) => e.textContent);";
// The mark's corners around the tile in hand: the tile it stands on, or null.
const markJs = "const m = document.querySelector('.sv-mark'); if (!m) return null; const r = m.getBoundingClientRect(); const t = [...document.querySelectorAll('.sv-tile')].find((e) => { const p = e.querySelector('.sv-pic').getBoundingClientRect(); return Math.abs(p.left - 4 - r.left) <= 1 && Math.abs(p.top - 4 - r.top) <= 1; }); return t ? (t.dataset.gone != null ? 'gone ' + t.dataset.gone : 'shot ' + t.dataset.i) : 'nowhere';";
// The longest run of lines of text alike that start at one x and stand one under another (as
// test/shots-1.test.mjs counts them), the top line and the commands aside: the count, and where.
const RUNS = `const lines = [];
  for (const e of document.querySelectorAll('.shots-view *')) {
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || e.closest('.sv-top, .sv-commands')) continue;
    const g = document.createRange();
    for (const t of e.childNodes) {
      if (t.nodeType !== 3 || !t.textContent.trim()) continue;
      g.selectNodeContents(t);
      for (const q of g.getClientRects()) if (q.width >= 1 && q.bottom > 0 && q.top < innerHeight) lines.push({ x: Math.round(q.left), y: q.top, b: q.bottom, key: cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.color, box: e.closest('.sv-groups') ? 'left' : e.closest('.sv-list') ? 'middle' : 'right' });
    }
  }
  const cols = new Map();
  for (const l of lines) { if (!cols.has(l.x)) cols.set(l.x, []); cols.get(l.x).push(l); }
  const most = { left: 0, middle: 0, right: 0 };
  for (const ls of cols.values()) { ls.sort((a, b) => a.y - b.y); let n = 0; let was = null; for (const l of ls) { n = was && l.key === was.key && l.y - was.b <= 14 ? n + 1 : 1; was = l; most[l.box] = Math.max(most[l.box], n); } }
  return most;`;
// Times and lengths as the page writes them.
const time = (t) => { const s = Math.round(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const tenth = (t) => { const d = Math.floor(t * 10 + 1e-6); return `${time(Math.floor(d / 10))}.${d % 10}`; };
const under = (list) => { const fine = list.some((x, i) => i && time(x.film_in_s) === time(list[i - 1].film_in_s)); return (s) => (fine ? tenth(s.film_in_s) : time(s.film_in_s)); };
const spanOf = (t) => { if (t < 10) return `${Math.round(t * 10) / 10} s`; const s = Math.round(t); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`; };
// The top line as it may stand: with the part's name, with the version's alone; then with fewer of the
// changes, from the last one back, then without the count of shots and of those not in cut0; the
// version's name, its length and what he must look at always stay, the last said in fewer letters
// (`worst`: at its length, and so), the name cut with dots where even that is too long.
const tops = (part, name, [shots, ...missing], length, words, worst = null) => {
  const [long, brief] = worst ? worst.map((x) => [x]) : [[], []];
  const forms = [[`${part} ${name}`, shots, ...missing, length, ...long, ...words], ...[...words.map((_, i) => words.slice(0, words.length - i)), []].map((w) => [name, shots, ...missing, length, ...long, ...w]),
    [name, ...missing, length, ...long], [name, length, ...long], [name, length, ...brief]].map((x) => x.join(', '));
  const end = `\u2026, ${[length, ...brief].join(', ')}`;
  return { includes: (t) => forms.includes(t) || (t.endsWith(end) && t.length > end.length + 3 && name.startsWith(t.slice(0, -end.length))), form: (t) => `form ${forms.indexOf(t) + 1 || 'with dots'} of ${forms.length}` };
};
// What the top line says in the fault colour: that one thing, at its length or in fewer letters.
const LIKED_GONE = ['a liked shot is gone', 'liked shot gone'];
const TWO_GONE = ['2 liked shots are gone', '2 liked gone'];
const numbers = [];


test('what changed against the version before: the counts, the gone shots first in one row, a gone shot in hand, what he liked, a shot\'s change', { skip, timeout: 900000 }, async () => {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-shots5-clip-')));
  const shots = madeChangesShots();
  const read = (k) => shotsRead(k, shots[`version=${k}`]);
  const [v1, v2, v3, look, later, recut] = ['ferry-first', 'ferry-slow', 'ferry-rebuilt', 'ferry-look', 'night-later', 'ferry-recut'].map(read);
  // The made-up versions are what the test takes them for (the engine's comparison made them).
  const lost = (r) => r.lost_liked_shots.map((x) => [x.how, x.now?.shot ?? null, x.quote ? 'his words' : 'reported', x.reported_by]);
  assert.deepEqual([v2.total_shots, v2.duration_s, v2.removed, v2.new, v2.trimmed, v2.adjusted, v2.moved, v2.lost_liked], [14, 21, 3, 2, 2, 0, 1, 2], 'the second version: 3 gone, 2 new, 2 trimmed, 1 moved; two liked shots lost');
  assert.deepEqual(lost(v2), [['trimmed', 2, 'his words', 'agent'], ['removed', null, 'his words', 'agent']], 'of them one was cut (it is shot 2 now) and one is gone; an agent reported both');
  assert.deepEqual([v3.total_shots, v3.duration_s, v3.removed, v3.new, v3.trimmed, v3.adjusted, v3.moved, v3.lost_liked], [11, 17, 12, 9, 0, 1, 0, 2], 'the scene made again: 12 gone, 9 new, 1 adjusted');
  assert.deepEqual(lost(v3), [['removed', null, 'his words', 'agent'], ['removed', null, 'reported', 'agent']], 'two liked shots gone, one with his words and one only reported');
  assert.deepEqual([recut.total_shots, recut.removed, recut.new, recut.trimmed, recut.adjusted, recut.moved, recut.lost_liked], [13, 2, 1, 2, 1, 2, 2], 'the version with every kind of change: gone, new, trimmed, adjusted and moved');
  assert.deepEqual([lost(recut), recut.shots.map((x) => x.change + (x.trimmed ? ' and trimmed' : '')).filter((c) => c !== 'same')], [[['trimmed', 3, 'his words', 'agent'], ['removed', null, 'reported', 'agent']], ['moved', 'trimmed', 'adjusted', 'trimmed', 'moved and trimmed', 'new']], 'a liked shot gone, a liked shot cut, and one shot of each kind of change');
  assert.deepEqual([look.removed, look.new, look.trimmed, look.moved], [0, 1, 1, 0], 'one with changes and nothing gone');
  assert.deepEqual([later.removed, later.removed_shots[0].why], [1, 'hidden until you pick'], 'one whose gone shot has its reason kept back');
  assert.deepEqual([v1.before, v1.removed, v1.shots[0].change], [null, null, null], 'the first version has none before: nothing is counted');
  // The gone shots as the page orders them: the liked ones first, each group as the read lists them.
  const order = (r) => [...r.removed_shots.filter((x) => x.liked), ...r.removed_shots.filter((x) => !x.liked)];
  const [gone2, gone3, goneR] = [order(v2), order(v3), order(recut)];
  assert.deepEqual(gone2.map((x) => x.shot), [4, 8, 12], 'the second version: shot 4 (liked), 8 and 12 of the first are gone');
  assert.deepEqual(gone3.map((x) => x.shot), [2, 10, 3, 4, 5, 7, 8, 9, 11, 12, 13, 14], 'the scene made again: the two liked first, then the others in the order they had');
  assert.deepEqual(goneR.map((x) => x.shot), [10, 5], 'every kind of change: the liked one first');
  assert.ok(gone3.find((x) => x.shot === 13).clip === null && !v1.shots[11].missing && gone2[2].why === null, 'a gone piece with no clip, and a gone shot with no reason on a clip cut0 does not hold');
  const d = await serveShots({ story: madeChangesStory(), shots, movie: path.join(clipDir, 'c1.mp4') });
  const chrome = await launchChrome();
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const sz = `${w}x${hgt}`;
      const cols = w === 1380 ? 4 : 3;

      // ---- The version with 3 gone: Slower crossing.
      const p = await open(chrome, `${d.url}shots-test.html#ferry-slow`, { width: w, height: hgt });
      const good = async (what) => { assert.deepEqual(await p.ev(badJs), [], `${size}, ${what}: nothing reads null, undefined or NaN, and no reason kept back is printed`); assert.deepEqual(p.errors, [], `${size}, ${what}: no page errors`); };
      await p.wait("return document.querySelectorAll('.sv-tile.gone img').length === 2 && document.querySelectorAll('.sv-tile:not(.gone) img').length >= 3 && document.querySelector('.sv-large video')?.readyState >= 2 && document.fonts.status === 'loaded'");
      await pause(400);
      // The top line: after the length the liked shot that is gone, in the fault colour, then the
      // counts in order, as the line is; on the film's name's line, clear of the row of views.
      const words2 = ['3 gone', '2 new', '3 changed'];
      const forms2 = tops('Ferry to the island', 'Slower crossing', ['14 shots'], '21 s', words2, LIKED_GONE);
      let top = await p.ev(topJs);
      assert.ok(forms2.includes(top.text), `${size}: the top line says the counts after the length, three words at most, in order (${top.text})`);
      const red2 = top.fault[0]?.[0];
      assert.ok(LIKED_GONE.includes(red2) && (w !== 1380 || top.text.endsWith('a liked shot is gone, 3 gone, 2 new, 3 changed')), `${size}: what he must look at is never dropped from it (${top.text})`);
      assert.deepEqual([top.fault, top.ink, top.onLine, top.clear], [[[red2, FAULT]], INK3, true, true], `${size}: that in the fault colour and nothing else, on the line, clear of the views`);
      numbers.push(`${size}, 3 gone: top line "${top.text}" (${forms2.form(top.text)})`);
      // The grid: the three gone shots first, the liked one before the others; then the film's.
      let tiles = await p.ev(tilesJs);
      const goneT = tiles.filter((t) => t.gone != null);
      const filmT = tiles.filter((t) => t.i != null);
      assert.deepEqual(tiles.slice(0, 3).map((t) => [t.gone, t.label, t.ink, t.size]), [['0', 'Gone, liked', FAULT, '11px'], ['1', 'Gone', FAULT, '11px'], ['2', 'Gone', FAULT, '11px']], `${size}: the gone shots first, the liked one first, each with its word in the fault colour at the label size`);
      assert.deepEqual([goneT.length, await p.ev(moreJs), new Set(goneT.map((t) => t.y)).size], [3, null, 1], `${size}: three gone shots stand in one row, with no count of more`);
      assert.deepEqual(goneT.map((t) => [t.w, t.h]), goneT.map(() => [filmT[0].w, filmT[0].h]), `${size}: a gone tile is the size of any tile`);
      assert.deepEqual(goneT.map((t) => t.still), [true, true, false], `${size}: the gone shots as pictures; the one on a clip cut0 does not hold is the empty picture`);
      assert.equal(goneT[2].name, `Gone, ${NOT_HELD}`, `${size}: that one's name says so`);
      assert.deepEqual([filmT[0].i, filmT[0].x, filmT[0].y > Math.max(...goneT.map((t) => t.y + t.h))], ['0', goneT[0].x, true], `${size}: the film's own shots start on a new row, at the left`);
      assert.deepEqual(filmT.slice(0, cols).map((t) => t.label), v2.shots.slice(0, cols).map(under(v2.shots)), `${size}: the film's tiles say their time, as they did`);
      assert.ok(filmT.every((t) => t.ink === INK2), `${size}: and in the ink they had`);
      const filmTop3 = filmT[0].y;
      // One hair line between the two groups: across a row of pictures, a gap under the gone
      // shots' words and a gap over the film's row.
      const split = await p.ev(splitJs);
      const rowW = cols * filmT[0].w + (cols - 1) * 12;
      assert.deepEqual([split.x, split.w, split.thick, split.ink], [goneT[0].x, rowW, '1px', HAIR], `${size}: one hair line of the sheet's line colour across the grid`);
      assert.deepEqual([split.y - Math.max(...goneT.map((t) => t.foot)), filmT[0].y - split.y], [12, 12], `${size}: a gap under the gone shots' words and a gap over the film's row`);
      // The version's facts: under After, Gone, New and Changed; how many of the gone and of the
      // changed ones he liked; of a gone one that word is in the fault colour.
      let words = await p.ev(wordsJs);
      assert.deepEqual([words.name, words.sub, words.subInk, words.sentence, words.liked], ['Slower crossing', '14 shots, 21 s', INK3, FERRY_LINE, null], `${size}: the version's own words, as they were`);
      assert.deepEqual(words.facts, [['After', 'First crossing', INK], ['Gone', '3, 1 liked', INK], ['New', '2', INK], ['Changed', '3, 1 liked', INK], ['By', 'Story agent', INK], ['Saved', '16 Dec', INK], ['From', 'Folder', INK]],
        `${size}: After, then Gone, New and Changed; one liked shot is gone and one liked shot was cut, each said beside its count`);
      assert.deepEqual((await p.ev(faultsJs)).sort(), ['liked', red2, 'Gone', 'Gone', 'Gone, liked'].sort(), `${size}: the fault colour on those words and no other`);
      assert.deepEqual(await p.ev(cmdsJs), ['rows:Versions', 'lines:Shots', 'play:Play', 'film:Film'], `${size}: the commands as they were, four`);
      assert.equal(await p.ev(largeJs), 'movie', `${size}: the version's movie in the large place, as before`);
      const runs = await p.ev(RUNS);
      numbers.push(`${size}, 3 gone at rest: ${words.facts.length} facts; longest run of like lines: left ${runs.left}, middle ${runs.middle}, right ${runs.right}`);
      assert.equal(await p.ev(cutJs), false, `${size}: nothing cut on the right`);
      await good('3 gone at rest');
      await p.shot(`${sz}-01-three-gone-at-rest`);

      // With no shot in hand, one press each way: Right is the film's first shot, as it was
      // before there were gone shots to show; Left from it puts no shot in hand again, and does
      // not enter the gone shots.
      await p.key('right');
      await p.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '0'");
      assert.deepEqual([await p.ev(markJs), (await p.ev(wordsJs)).name, (await p.ev(wordsJs)).sub], ['shot 0', 'Ramp goes up', '1 of 14'], `${size}: Right with no shot in hand takes the film's first shot, not a gone one`);
      await p.key('left');
      assert.deepEqual([await p.ev(markJs), (await p.ev(wordsJs)).name, await p.ev(largeJs)], [null, 'Slower crossing', 'movie'], `${size}: Left from the film's first shot puts no shot in hand; it does not enter the gone shots`);
      // Left with no shot in hand takes the first gone shot.
      await p.key('left');
      await p.wait("return document.querySelector('.sv-tile.gone.chosen') && document.querySelector('.sv-large img')?.complete && [...document.querySelectorAll('.sv-rows dt')].some((e) => e.textContent === 'Was at')");
      tiles = await p.ev(tilesJs);
      assert.deepEqual(tiles.filter((t) => t.chosen).map((t) => t.gone), ['0'], `${size}: Left with no shot in hand takes the first gone shot`);
      assert.equal(await p.ev(markJs), 'gone 0', `${size}: the chosen mark stands on it`);
      assert.equal(await p.ev(largeJs), 'still', `${size}: its picture large, not the movie`);
      words = await p.ev(wordsJs);
      const was = (r, n) => under(r.shots)(r.shots[n - 1]);
      assert.deepEqual([words.name, words.sub, words.subInk, words.subSize], ['The wake behind the boat', 'Gone since First crossing', FAULT, '11px'], `${size}: a gone shot in hand says so at once: under what it was, the small line, in the fault colour`);
      assert.deepEqual([words.sentence, words.ink, words.why], ['Shows how far we have come without a map.', INK, 'said'], `${size}: why it was there`);
      assert.deepEqual(words.liked, [`"${LIKED_WAKE}"`, INK2, 'his words', true, '13px'], `${size}: under the why, his own words in quotation marks, in the second ink`);
      assert.deepEqual(words.facts, [['Was at', was(v1, 4), INK], ['Length', '1.5 s', INK], ['Liked', 'Noted by an agent', INK]], `${size}: where it stood, how long, and who noted that he liked it; no "Gone since" row and no "You liked"`);
      assert.deepEqual((await p.ev(faultsJs)).sort(), [red2, 'Gone', 'Gone', 'Gone, liked', 'Gone since First crossing'].sort(), `${size}: the fault colour on the words for what is gone and no other`);
      assert.equal((await p.ev(topJs)).text, top.text, `${size}: the top line stays the version's`);
      assert.equal(await p.ev(cutJs), false, `${size}: nothing cut on the right`);
      const runsG = await p.ev(RUNS);
      numbers.push(`${size}, a gone liked shot in hand: ${words.facts.length} facts; longest run of like lines: left ${runsG.left}, middle ${runsG.middle}, right ${runsG.right}`);
      await good('a gone liked shot in hand');
      await p.shot(`${sz}-04-gone-liked-in-hand`);
      await p.key('right');
      words = await p.ev(wordsJs);
      assert.deepEqual([await p.ev(markJs), words.name, words.sub, words.sentence, words.liked, words.facts.map((f) => f[0])], ['gone 1', 'Lifebuoy on the wall', 'Gone since First crossing', 'Colour against the grey, and a held breath.', null, ['Was at', 'Length']], `${size}: the next gone shot; nothing about liking where he said nothing`);
      await p.key('right');
      await p.wait("return document.querySelector('.sv-tile.gone.chosen')?.dataset.gone === '2' && document.querySelector('.sv-sentence')?.dataset.why === 'not held'");
      words = await p.ev(wordsJs);
      assert.deepEqual([await p.ev(markJs), await p.ev(largeJs), words.name, words.sub, words.sentence, words.ink, words.facts.map((f) => f.slice(0, 2))], ['gone 2', 'empty', 'Rope thrown to the quay', 'Gone since First crossing', NOT_HELD, INK3, [['Was at', was(v1, 12)], ['Length', '1.5 s']]],
        `${size}: a gone shot on a clip cut0 does not hold: the empty picture large, and that said where the reason stands, pale`);
      await good('a gone shot not held');
      await p.key('right');
      await p.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '0'");
      words = await p.ev(wordsJs);
      assert.deepEqual([await p.ev(markJs), words.name, words.sub, words.subInk, words.facts.map((f) => f[0]).includes('Change')], ['shot 0', 'Ramp goes up', '1 of 14', INK3, false], `${size}: Right from the last gone shot takes the film's first shot, counted among the film's shots, its small line pale as ever; a shot that did not change has no Change row`);
      // A shot of the film in hand: its change in the exact word.
      const change = async (i) => { await p.ev(`document.querySelector('.sv-tile[data-i="${i}"]').click();`); await p.wait(`return document.querySelector('.sv-tile.chosen')?.dataset.i === '${i}'`); return (await p.ev(wordsJs)).facts.find((f) => f[0] === 'Change')?.slice(1) ?? null; };
      assert.deepEqual([await change(1), await change(3), await change(5), await change(7), await change(8)], [['Shorter', INK], ['New', INK], ['Longer', INK], ['Moved, shorter', INK], null],
        `${size}: Change says Shorter, New, Longer, and Moved with what else happened to it; nothing for a shot as it was`);
      const usual = ['Technique', 'Join', 'Clip', 'Length', 'Part'];
      const plain = (await p.ev(wordsJs)).facts.map((f) => f[0]);
      assert.deepEqual(plain, usual.filter((k) => plain.includes(k)), `${size}: a shot as it was has the facts a shot always had (${plain.join(', ')})`);
      // A shot of the film he liked that was cut: the same paragraph and the same fact.
      await change(1);
      words = await p.ev(wordsJs);
      assert.deepEqual([words.name, words.sub, words.subInk, words.sentence], ['Gull over the stern', '2 of 14', INK3, 'One living thing to follow across the water.'], `${size}: the liked shot that was cut shorter, in hand`);
      assert.deepEqual(words.liked, [`"${LIKED_GULL}"`, INK2, 'his words', true, '13px'], `${size}: under its why, his own words in quotation marks, in the second ink`);
      const cutFacts = words.facts.map((f) => f[0]);
      assert.deepEqual([words.facts.slice(0, 2), cutFacts], [[['Change', 'Shorter', INK], ['Liked', 'Noted by an agent', INK]], ['Change', 'Liked', ...usual.filter((k) => cutFacts.includes(k))]], `${size}: Change first, then who noted that he liked it, the others as they always were (${cutFacts.join(', ')})`);
      assert.deepEqual((await p.ev(faultsJs)).sort(), [red2, 'Gone', 'Gone', 'Gone, liked'].sort(), `${size}: nothing more in the fault colour for a shot that was only cut`);
      assert.equal(await p.ev(cutJs), false, `${size}: nothing cut on the right`);
      await good('a liked shot that was cut');
      await p.shot(`${sz}-05-liked-cut-in-hand`);
      // A shot he liked that is as it was: nothing is said of it.
      assert.equal(v2.shots[9].liked?.said, LIKED_SAID, 'the tenth shot of the second version is one he liked, and it did not change');
      assert.deepEqual([await change(9), (await p.ev(wordsJs)).liked, (await p.ev(wordsJs)).facts.some((f) => f[0] === 'Liked')], [null, null, false], `${size}: a liked shot that was not cut and is not gone: no paragraph and no row`);
      // Left from the film's first shot: no shot in hand, whatever was in hand before.
      await change(0);
      await p.key('left');
      assert.deepEqual([await p.ev(markJs), (await p.ev(wordsJs)).name], [null, 'Slower crossing'], `${size}: Left from the film's first shot puts no shot in hand`);
      await p.wait("return document.querySelectorAll('.sv-tile.gone').length === 3");
      assert.equal((await p.ev(boxJs)).scroll, 0, `${size}: and the grid is back at its head, the gone shots in view with the version`);
      // Left walks the gone shots back, and from the first one puts no shot in hand again.
      await p.ev("document.querySelector('.sv-tile[data-gone=\"2\"]').click();");
      await p.wait("return document.querySelector('.sv-tile.gone.chosen')?.dataset.gone === '2'");
      await p.key('left');
      assert.equal(await p.ev(markJs), 'gone 1', `${size}: Left among the gone shots walks back`);
      await p.key('left');
      assert.equal(await p.ev(markJs), 'gone 0');
      await p.key('left');
      assert.deepEqual([await p.ev(markJs), (await p.ev(wordsJs)).name, await p.ev(largeJs)], [null, 'Slower crossing', 'movie'], `${size}: and Left from the first gone shot puts no shot in hand again`);
      // A press on a gone tile takes it in hand.
      await p.ev("document.querySelector('.sv-tile[data-gone=\"1\"]').click();");
      await p.wait("return document.querySelector('.sv-tile.gone.chosen')?.dataset.gone === '1'");
      assert.equal((await p.ev(wordsJs)).name, 'Lifebuoy on the wall', `${size}: a press on a gone tile`);
      // The movie plays the film's shots: Space with a gone shot in hand starts it from the
      // version's start; the keys then walk the film's shots only; a press on a gone tile stops it.
      await p.key('space', 500);
      await p.wait("const v = document.querySelector('.sv-large video'); return v && !v.paused && v.currentTime > 0.05");
      assert.ok(!(await p.ev(tilesJs)).some((t) => t.chosen && t.gone != null), `${size}: the movie on: no gone shot in hand`);
      assert.deepEqual(await p.ev(cmdsJs), ['rows:Versions', 'lines:Shots', 'play:Pause', 'film:Film']);
      await p.key('space');
      await p.ev("document.querySelector('.sv-tile[data-i=\"0\"]').click();");
      await p.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '0'");
      await p.key('left');
      assert.equal(await p.ev(markJs), 'shot 0', `${size}: with the movie on, Left from the film's first shot stays there: a gone shot is not in the movie`);
      await p.ev("document.querySelector('.sv-tile[data-gone=\"0\"]').click();");
      await p.wait("return document.querySelector('.sv-tile.gone.chosen') && !document.querySelector('.sv-large video')");
      assert.deepEqual([await p.ev(markJs), await p.ev(cmdsJs)], ['gone 0', ['rows:Versions', 'lines:Shots', 'play:Play', 'film:Film']], `${size}: a press on a gone tile stops the movie and takes the shot in hand`);
      await good('after the movie');
      await p.close();

      // ---- The scene made again: 12 gone, one row of them at rest.
      const q = await open(chrome, `${d.url}shots-test.html#ferry-rebuilt`, { width: w, height: hgt });
      await q.wait(`return document.querySelectorAll('.sv-tile.gone img').length === ${cols - 1} && document.querySelector('.sv-rest') && document.querySelectorAll('.sv-tile:not(.gone) img').length >= ${cols} && document.fonts.status === 'loaded'`);
      await pause(600);
      const forms3 = tops('Ferry to the island', 'Rebuilt', ['11 shots'], '17 s', ['12 gone', '9 new', '1 changed'], TWO_GONE);
      top = await q.ev(topJs);
      assert.ok(forms3.includes(top.text) && (w !== 1380 || top.text.includes('12 gone')), `${size}: the top line of the scene made again (${top.text})`);
      assert.ok(TWO_GONE.includes(top.fault[0]?.[0]));
      assert.deepEqual([top.fault.length, top.fault[0][1], top.onLine, top.clear], [1, FAULT, true, true]);
      tiles = await q.ev(tilesJs);
      let gone = tiles.filter((t) => t.gone != null);
      let film = tiles.filter((t) => t.i != null);
      let box = await q.ev(boxJs);
      const rowH = film[cols].y - film[0].y;
      // One row: a row less one of the gone shots, the liked ones first, and in the last place
      // the count of the rest, in Settings' pale line, centred where a wide picture would stand.
      assert.deepEqual(gone.map((t) => [Number(t.gone), t.label, t.y]), Array.from({ length: cols - 1 }, (_, i) => [i, i < 2 ? 'Gone, liked' : 'Gone', gone[0].y]), `${size}: one row of gone shots, a row less one of them, the two he liked first`);
      let more = await q.ev(moreJs);
      const wide = Math.round((gone[0].w * 9) / 16);
      assert.deepEqual([more.text, more.ink, more.size, more.weight, more.fill], [`${12 - (cols - 1)} more`, INK3, '13px', '400', 'rgba(0, 0, 0, 0)'], `${size}: the row's last place says how many more, pale, at the text size, with no fill`);
      assert.deepEqual([more.x, more.w, Math.abs(more.h - wide) <= 1, Math.abs(more.y + more.h - (gone[0].y + gone[0].w)) <= 1, Math.abs(more.mid - more.w / 2) <= 1], [gone[0].x + (cols - 1) * (gone[0].w + 12), gone[0].w, true, true, true], `${size}: in the place of the row's last tile, its words centred where a wide picture stands`);
      // The film's first row starts where it starts with 3 gone.
      const filmTop = film[0].y;
      assert.deepEqual([film[0].i, film[0].x, filmTop], ['0', gone[0].x, filmTop3], `${size}: the film's first row starts at the same height with 12 gone as with 3 (${filmTop} and ${filmTop3})`);
      const split3 = await q.ev(splitJs);
      assert.deepEqual([split3.y, split3.ink], [filmTop - 12, HAIR], `${size}: the hair line under the one row of gone shots`);
      const filmRows = Math.ceil(11 / cols);
      const whole = (top0) => Math.max(0, Math.min(filmRows, Math.floor((box.h - top0 + 12) / rowH)));
      numbers.push(`${size}, 12 gone at rest: 1 row of gone shots (${cols - 1} and "${more.text}"); the film's first row starts ${filmTop} px down the list's box (with 3 gone: ${filmTop3} px), the box is ${box.h} px high; ${whole(filmTop)} of the film's ${filmRows} rows are whole in view, ${box.room} px to scroll; top line "${top.text}"`);
      words = await q.ev(wordsJs);
      assert.deepEqual(words.facts, [['After', 'Slower crossing', INK], ['Gone', '12, 2 liked', INK], ['New', '9', INK], ['Changed', '1', INK], ['By', 'Story agent', INK], ['Saved', '17 Dec', INK], ['From', 'Folder', INK]], `${size}: the facts of the scene made again`);
      assert.deepEqual(await q.ev(cmdsJs), ['rows:Versions', 'lines:Shots', 'film:Film'], `${size}: the commands as they are without a movie; none for the count of more`);
      const runs3 = await q.ev(RUNS);
      numbers.push(`${size}, 12 gone at rest: ${words.facts.length} facts; longest run of like lines: left ${runs3.left}, middle ${runs3.middle}, right ${runs3.right}`);
      assert.deepEqual(await q.ev(badJs), [], `${size}, 12 gone at rest: nothing reads null`);
      await q.shot(`${sz}-02-twelve-gone-at-rest`);
      // One press to the film with twelve gone: Right with no shot in hand is the film's first
      // shot, and the row stays folded; Left puts no shot in hand again.
      await q.key('right');
      assert.deepEqual([await q.ev(markJs), (await q.ev(moreJs))?.text, (await q.ev(wordsJs)).sub], ['shot 0', more.text, '1 of 11'], `${size}: Right with no shot in hand takes the film's first shot in one press, the gone row still folded`);
      await q.key('left');
      assert.deepEqual([await q.ev(markJs), (await q.ev(moreJs))?.text, (await q.ev(wordsJs)).name], [null, more.text, 'Rebuilt'], `${size}: Left from it puts no shot in hand; the row is still folded`);
      // Left takes the first gone shot; Right then walks the gone shots shown: the row stays
      // folded and the count is never in hand.
      await q.key('left');
      assert.deepEqual([await q.ev(markJs), (await q.ev(moreJs))?.text], ['gone 0', more.text], `${size}: Left with no shot in hand takes the first gone shot, the row still folded`);
      for (let k = 1; k < cols - 1; k++) {
        await q.key('right');
        assert.deepEqual([await q.ev(markJs), (await q.ev(moreJs))?.text], [`gone ${k}`, more.text], `${size}: Right among the gone shots shown: gone shot ${k + 1} in hand, the row still folded`);
      }
      // One step more: the next gone shot, where the count stood, and all twelve unfolded.
      await q.key('right');
      await q.wait(`return document.querySelector('.sv-tile.gone.chosen')?.dataset.gone === '${cols - 1}' && !document.querySelector('.sv-rest') && document.querySelectorAll('.sv-tile.gone').length === 12`);
      tiles = await q.ev(tilesJs);
      gone = tiles.filter((t) => t.gone != null);
      film = tiles.filter((t) => t.i != null);
      box = await q.ev(boxJs);
      const goneRows = Math.ceil(12 / cols);
      assert.deepEqual([await q.ev(markJs), gone.find((t) => t.chosen).x, gone.find((t) => t.chosen).y, box.scroll], [`gone ${cols - 1}`, more.x, gone[0].y, 0], `${size}: Right past the last gone shot shown takes the next one, which stands where the count stood`);
      assert.deepEqual(gone.map((t) => [Number(t.gone), t.label]), Array.from({ length: 12 }, (_, i) => [i, i < 2 ? 'Gone, liked' : 'Gone']), `${size}: all twelve gone shots now, in rows of ${cols}, the two he liked first`);
      const openTop = gone[0].y + goneRows * rowH + 12;
      assert.deepEqual([(await q.ev(splitJs)).y, film[0]?.y ?? openTop], [openTop - 12, openTop], `${size}: the hair line and the film's first row under the last row of gone shots`);
      numbers.push(`${size}, 12 gone unfolded: ${goneRows} rows of gone shots; the film's first row starts ${openTop} px down the list's box of ${box.h} px; ${whole(openTop)} of the film's ${filmRows} rows are whole in view, ${box.room} px to scroll`);
      assert.deepEqual(await q.ev(cmdsJs), ['rows:Versions', 'lines:Shots', 'film:Film'], `${size}: the commands do not change`);
      await q.shot(`${sz}-03-twelve-gone-unfolded`);
      // On through all twelve, in the grid's order: what each was; the liked ones say his words
      // in quotation marks, or the reporter's sentence as it is where the file gives none of his.
      const names = [];
      const liked = [];
      const noted = [];
      for (let k = 0; k < 12; k++) {
        if (k < cols) await q.ev(`document.querySelector('.sv-tile[data-gone="${k}"]').click();`); else await q.key('right');
        await q.wait(`return document.querySelector('.sv-tile.gone.chosen')?.dataset.gone === '${k}'`);
        const x = await q.ev(wordsJs);
        names.push(x.name);
        liked.push(x.liked ? x.liked.slice(0, 3) : null);
        noted.push(x.facts.find((f) => f[0] === 'Liked')?.[1] ?? null);
        assert.equal(x.sub, 'Gone since Slower crossing', `${size}: gone shot ${k + 1} says since which version`);
        if (k === 10) assert.deepEqual([await q.ev(largeJs), x.sentence, x.facts.map((f) => f[0])], ['empty', 'Names the island before we see it.', ['Was at', 'Length']], `${size}: a gone piece with no clip: the empty picture large, its reason, and nothing said of a clip`);
      }
      assert.deepEqual(names, gone3.map((x) => x.what), `${size}: the keys walk the gone shots in the grid's order`);
      assert.deepEqual(liked, [[`"${LIKED_GULL}"`, INK2, 'his words'], [LIKED_SAID, INK2, 'reported'], ...Array(10).fill(null)], `${size}: his own words in quotation marks; the reporter's sentence as it is, without them`);
      assert.deepEqual(noted, ['Noted by an agent', 'Noted by an agent', ...Array(10).fill(null)], `${size}: and who noted it, on those two alone`);
      assert.deepEqual(await q.ev(badJs), []);
      // Right from the last gone shot is the film's first shot; on into the film's shots: the
      // grid follows the shot in hand, and the film's row is whole in view.
      await q.key('right');
      await q.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '0'");
      assert.equal(await q.ev(markJs), 'shot 0', `${size}: Right from the last gone shot takes the film's first shot`);
      for (let k = 0; k < 5; k++) await q.key('right');
      await q.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '5'");
      const here = (await q.ev(tilesJs)).find((t) => t.chosen);
      const boxNow = await q.ev(boxJs);
      assert.ok(here.y >= 0 && here.y + here.h <= boxNow.h, `${size}: the film's shot in hand is whole in view (${here.y} to ${here.y + here.h} of ${boxNow.h})`);
      assert.deepEqual((await q.ev(wordsJs)).facts.find((f) => f[0] === 'Change')?.slice(1), ['Changed', INK], `${size}: a shot shown another way (its speed) says Changed`);
      // Back through the film's shots: Left from the first puts no shot in hand, and does not go
      // up into the gone shots, unfolded or not.
      for (let k = 0; k < 5; k++) await q.key('left');
      assert.equal(await q.ev(markJs), 'shot 0');
      await q.key('left');
      assert.deepEqual([await q.ev(markJs), (await q.ev(wordsJs)).name, await q.ev(moreJs), (await q.ev(boxJs)).scroll], [null, 'Rebuilt', null, 0], `${size}: Left from the film's first shot puts no shot in hand, the gone shots still unfolded, the grid back at its head`);
      // Left then takes the first gone shot, and the grid follows up to it.
      await q.key('left');
      await q.wait("return document.querySelector('.sv-tile.gone.chosen')?.dataset.gone === '0'");
      const back = (await q.ev(tilesJs)).find((t) => t.chosen);
      assert.ok(back.y >= 0 && back.y + back.h <= (await q.ev(boxJs)).h, `${size}: Left with no shot in hand takes the first gone shot, whole in view`);
      // Left walks back among the gone shots; from the first, no shot in hand: the gone shots
      // stay unfolded while this version is in hand.
      await q.ev("document.querySelector('.sv-tile[data-gone=\"2\"]').click();");
      await q.wait("return document.querySelector('.sv-tile.gone.chosen')?.dataset.gone === '2'");
      await q.key('left');
      assert.equal(await q.ev(markJs), 'gone 1', `${size}: Left among the gone shots walks back`);
      for (let k = 0; k < 2; k++) await q.key('left');
      assert.deepEqual([await q.ev(markJs), (await q.ev(wordsJs)).name, await q.ev(moreJs), (await q.ev(boxJs)).scroll, (await q.ev(tilesJs)).filter((t) => t.gone != null).length], [null, 'Rebuilt', null, 0, 12], `${size}: Left from the first gone shot puts no shot in hand; the twelve still stand`);
      // He leaves the version and comes back: one row again.
      await q.key('down');
      await q.wait("return document.querySelector('.sv-name')?.textContent !== 'Rebuilt'");
      await q.key('up');
      await q.wait(`return document.querySelector('.sv-name')?.textContent === 'Rebuilt' && document.querySelectorAll('.sv-tile.gone').length === ${cols - 1} && document.querySelector('.sv-rest')`);
      tiles = await q.ev(tilesJs);
      assert.deepEqual([(await q.ev(moreJs)).text, tiles.find((t) => t.i === '0').y], [more.text, filmTop], `${size}: folded again once he has left the version, the film's first row back where it was`);
      // A press on the count: the first of the folded shots in hand, and all twelve unfolded.
      await q.ev("document.querySelector('.sv-rest').click();");
      await q.wait(`return document.querySelector('.sv-tile.gone.chosen')?.dataset.gone === '${cols - 1}' && !document.querySelector('.sv-rest') && document.querySelectorAll('.sv-tile.gone').length === 12`);
      assert.deepEqual([await q.ev(markJs), (await q.ev(wordsJs)).name], [`gone ${cols - 1}`, gone3[cols - 1].what], `${size}: a press on the count takes the first of the shots that were folded away`);
      // The row folded again, a film shot pressed: Left from the film's first shot puts no shot
      // in hand and leaves the row folded.
      await q.key('down');
      await q.wait("return document.querySelector('.sv-name')?.textContent !== 'Rebuilt'");
      await q.key('up');
      await q.wait("return document.querySelector('.sv-name')?.textContent === 'Rebuilt' && document.querySelector('.sv-rest') && document.querySelector('.sv-tile[data-i=\"0\"]')");
      await q.ev("document.querySelector('.sv-tile[data-i=\"0\"]').click();");
      await q.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '0'");
      assert.equal((await q.ev(moreJs))?.text, more.text, `${size}: a film shot in hand leaves the row folded`);
      await q.key('left');
      assert.deepEqual([await q.ev(markJs), (await q.ev(moreJs))?.text, (await q.ev(tilesJs)).filter((t) => t.gone != null).length], [null, more.text, cols - 1], `${size}: Left from the film's first shot puts no shot in hand and unfolds nothing`);
      assert.deepEqual(q.errors, [], `${size}: no page errors`);
      await q.close();

      // ---- Every kind of change at once.
      const r = await open(chrome, `${d.url}shots-test.html#ferry-recut`, { width: w, height: hgt });
      await r.wait("return document.querySelectorAll('.sv-tile.gone img').length === 2 && document.querySelectorAll('.sv-tile:not(.gone) img').length >= 3 && document.fonts.status === 'loaded'");
      await pause(400);
      top = await r.ev(topJs);
      assert.ok(tops('Ferry to the island', 'Recut', ['13 shots'], spanOf(recut.duration_s), ['2 gone', '1 new', '5 changed'], LIKED_GONE).includes(top.text) && (w !== 1380 || top.text.includes('2 gone')), `${size}: every kind of change is three words in the top line (${top.text})`);
      words = await r.ev(wordsJs);
      assert.deepEqual(words.facts, [['After', 'Slower crossing', INK], ['Gone', '2, 1 liked', INK], ['New', '1', INK], ['Changed', '5, 1 liked', INK], ['By', 'Story agent', INK], ['Saved', '17 Dec', INK], ['From', 'Folder', INK]],
        `${size}: seven facts with every kind of change: the trimmed, the adjusted and the moved shots are one count, each shot once`);
      tiles = await r.ev(tilesJs);
      assert.deepEqual([tiles.filter((t) => t.gone != null).map((t) => t.label), tiles.find((t) => t.i === '0').y, await r.ev(moreJs)], [['Gone, liked', 'Gone'], filmTop3, null], `${size}: two gone shots, the liked one first; the film's first row at the same height again`);
      const runsR = await r.ev(RUNS);
      numbers.push(`${size}, every kind of change at rest: ${words.facts.length} facts; longest run of like lines: left ${runsR.left}, middle ${runsR.middle}, right ${runsR.right}; top line "${top.text}"`);
      assert.equal(await r.ev(cutJs), false);
      await r.shot(`${sz}-06-every-kind-at-rest`);
      // The gone shot he liked, only reported: the reporter's sentence, no quotation marks.
      await r.key('left');
      await r.wait("return document.querySelector('.sv-tile.gone.chosen')?.dataset.gone === '0' && document.querySelector('.sv-liked')");
      words = await r.ev(wordsJs);
      assert.deepEqual([words.name, words.sub, words.liked.slice(0, 4), words.facts.map((f) => f.slice(0, 2)).at(-1)], ['Spray over the bow', 'Gone since Slower crossing', [LIKED_SAID, INK2, 'reported', true], ['Liked', 'Noted by an agent']], `${size}: where the file gives only the reporter's sentence, that sentence as it is`);
      // Each kind of change in its exact word on the shot.
      const changeR = async (i) => { await r.ev(`document.querySelector('.sv-tile[data-i="${i}"]').click();`); await r.wait(`return document.querySelector('.sv-tile.chosen')?.dataset.i === '${i}'`); const x = await r.ev(wordsJs); return [x.facts.find((f) => f[0] === 'Change')?.[1] ?? null, x.liked?.[0] ?? null, x.facts.find((f) => f[0] === 'Liked')?.[1] ?? null]; };
      assert.deepEqual([await changeR(0), await changeR(1), await changeR(2), await changeR(5), await changeR(6), await changeR(9), await changeR(10)],
        [['Moved', null, null], [null, null, null], ['Shorter', `"${LIKED_GULL}"`, 'Noted by an agent'], ['Changed', null, null], ['Longer', null, null], ['Moved, shorter', null, null], ['New', null, null]],
        `${size}: Moved, Shorter (the one he liked, with his words), Changed, Longer, "Moved, shorter" and New, each on its own shot`);
      assert.deepEqual([await r.ev(badJs), r.errors], [[], []], `${size}: nothing reads null, no page errors`);
      await r.close();

      // ---- A gone shot whose reason is kept back until he picks.
      const n = await open(chrome, `${d.url}shots-test.html#night-later`, { width: w, height: hgt });
      await n.wait("return document.querySelectorAll('.sv-tile.gone').length === 1 && document.querySelectorAll('.sv-tile:not(.gone) img').length === 3");
      top = await n.ev(topJs);
      assert.ok(tops('Night along the shore', 'Later still', ['3 shots'], '3 s', ['1 gone', '1 new']).includes(top.text), `${size}: one gone, one new (${top.text})`);
      await n.key('left');
      await n.wait("return document.querySelector('.sv-tile.gone.chosen') && [...document.querySelectorAll('.sv-rows dt')].some((e) => e.textContent === 'Was at')");
      words = await n.ev(wordsJs);
      assert.deepEqual([words.name, words.sub, words.sentence, words.ink, words.why, words.facts.map((f) => f.slice(0, 2))], ['First lit window', 'Gone since Late light', 'Hidden until picked', INK3, 'hidden', [['Was at', '0:01'], ['Length', '1 s']]],
        `${size}: a reason kept back says so, pale, as the version's own line does`);
      assert.deepEqual(await n.ev(badJs), [], `${size}: the engine's hidden value is not printed`);
      assert.deepEqual(n.errors, []);
      await n.close();
    }
  } finally {
    await chrome.close?.();
    await d.close?.();
    if (numbers.length) console.log(`shots-5 numbers:\n${numbers.splice(0).join('\n')}`);
  }
});

test('nothing of it where nothing changed: a version of cut0\'s own, one with no version before, one with changes and nothing gone, one as it was', { skip, timeout: 600000 }, async () => {
  const shots = madeChangesShots();
  const look = shotsRead('ferry-look', shots['version=ferry-look']);
  const d = await serveShots({ story: madeChangesStory(), shots });
  const folder = await serveShots({ story: madeFolderStory(), shots: madeFolderShots() });
  const same = shotsRead('ferry-slow', madeFolderShots()['version=ferry-slow']);
  assert.deepEqual([same.before?.version, same.new, same.same, same.trimmed, same.adjusted, same.moved, same.removed], ['First crossing', 0, 14, 0, 0, 0, 0], 'the made-up version whose shots are all as they were: a version before, and every count zero');
  const chrome = await launchChrome();
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const sz = `${w}x${hgt}`;
      // What the page shows of the changes: nothing.
      const none = async (p, what) => {
        assert.deepEqual([(await p.ev(tilesJs)).filter((t) => t.gone != null).length, await p.ev(splitJs), await p.ev(moreJs), await p.ev(faultsJs)], [0, null, null, []], `${size}, ${what}: no gone shot, no line, no count of more, nothing in the fault colour`);
        const first = (await p.ev(tilesJs))[0];
        assert.deepEqual([first.i, first.y], ['0', 8], `${size}, ${what}: the film's first shot at the head of the grid, where it always was`);
        assert.deepEqual(await p.ev(badJs), [], `${size}, ${what}: nothing reads null`);
      };
      const facts = async (p) => (await p.ev(wordsJs)).facts.map((f) => f.slice(0, 2));

      // A followed version with no version before: the first of its part.
      const a = await open(chrome, `${d.url}shots-test.html#ferry-first`, { width: w, height: hgt });
      await a.wait("return document.querySelectorAll('.sv-tile img').length >= 6 && /not in cut0/.test(document.querySelector('.sv-count').textContent) && document.fonts.status === 'loaded'");
      await none(a, 'no version before');
      let top = await a.ev(topJs);
      assert.ok(tops('Ferry to the island', 'First crossing', ['15 shots', '1 not in cut0'], '22 s', []).includes(top.text), `${size}: its top line ends with its length (${top.text})`);
      let words = await a.ev(wordsJs);
      assert.deepEqual([words.sentence, words.ink, await facts(a)], ['No reason recorded', INK3, [['By', 'Story agent'], ['Saved', '15 Dec'], ['From', 'Folder']]], `${size}: its facts as they were; a file with no line says so, pale, and not in the engine's sentence`);
      await a.key('right');
      words = await a.ev(wordsJs);
      assert.deepEqual([words.name, (await facts(a)).map((f) => f[0]).includes('Change')], ['Ramp goes up', false], `${size}: Right is its first shot; no Change row`);
      // A shot he liked, in a version with none before: nothing is lost, so nothing is said.
      await a.key('right');
      words = await a.ev(wordsJs);
      assert.deepEqual([words.name, words.liked, words.facts.some((f) => f[0] === 'Liked')], ['Gull over the stern', null, false], `${size}: a liked shot that is neither gone nor cut says nothing of it`);
      await a.key('left');
      await a.key('left');
      // With no gone shots, Left with no shot in hand does nothing, as it always did.
      await a.key('left');
      assert.deepEqual([(await a.ev(wordsJs)).name, (await a.ev(tilesJs)).filter((t) => t.chosen).length], ['First crossing', 0], `${size}: with nothing gone, Left with no shot in hand stays on the version`);
      await a.shot(`${sz}-07-nothing-gone`);
      // Down the left list: One more look, changes and nothing gone.
      const b = await open(chrome, `${d.url}shots-test.html#ferry-look`, { width: w, height: hgt });
      await b.wait("return document.querySelectorAll('.sv-tile img').length >= 6 && /not in cut0/.test(document.querySelector('.sv-count').textContent)");
      assert.deepEqual([(await b.ev(tilesJs)).filter((t) => t.gone != null).length, await b.ev(splitJs), await b.ev(faultsJs)], [0, null, []], `${size}, changes and nothing gone: no gone shot, no line, nothing in the fault colour`);
      top = await b.ev(topJs);
      assert.ok(tops('Ferry to the island', 'One more look', ['16 shots', '1 not in cut0'], spanOf(look.duration_s), ['1 new', '1 changed']).includes(top.text), `${size}: the counts that are not zero, after the shots cut0 does not have and the length (${top.text})`);
      assert.deepEqual(await facts(b), [['After', 'First crossing'], ['New', '1'], ['Changed', '1'], ['By', 'Story agent'], ['Saved', '16 Dec'], ['From', 'Folder']], `${size}: no Gone row where nothing is gone`);
      assert.equal((await b.ev(tilesJs))[0].y, 8, `${size}: the film's first shot at the head of the grid`);
      assert.deepEqual([...a.errors, ...b.errors], [], `${size}: no page errors`);
      await a.close();
      await b.close();

      // A version of cut0's own.
      const c = await open(chrome, `${d.url}shots-test.html#arrival-shorter`, { width: w, height: hgt });
      await c.wait("return document.querySelectorAll('.sv-tile img').length >= 6");
      await none(c, "cut0's own");
      assert.deepEqual(await facts(c), [['By', 'Story agent']], `${size}: its facts as they were`);
      await c.key('right');
      assert.ok(!(await facts(c)).some((f) => f[0] === 'Change'), `${size}: no Change row on its shots`);
      assert.deepEqual(c.errors, []);
      await c.close();

      // A followed version with a version before and every shot as it was.
      const e = await open(chrome, `${folder.url}shots-test.html#ferry-slow`, { width: w, height: hgt });
      await e.wait("return document.querySelectorAll('.sv-tile img').length >= 6");
      await none(e, 'every shot as it was');
      top = await e.ev(topJs);
      assert.ok(tops('Ferry to the island', 'Slower crossing', ['14 shots'], spanOf(same.duration_s), []).includes(top.text), `${size}: its top line ends with its length (${top.text})`);
      assert.deepEqual(await facts(e), [['After', 'First crossing'], ['By', 'Story agent'], ['Saved', '16 Dec'], ['From', 'Folder']], `${size}: After, and no count`);
      await e.key('right');
      assert.ok(!(await facts(e)).some((f) => f[0] === 'Change'), `${size}: no Change row`);
      assert.deepEqual(e.errors, []);
      await e.close();
    }
  } finally {
    await chrome.close?.();
    await d.close?.();
    await folder.close?.();
  }
});

test('never more than eight facts at rest, on any made-up version; who noted a liking is said only as the engine says it', { skip, timeout: 600000 }, async () => {
  // Every made-up film: its versions walked from the first to the last, each at rest.
  const films = [['the film', madeStory(), madeShots()], ['the film with a folder', madeFolderStory(), madeFolderShots()], ['the film with changes', madeChangesStory(), madeChangesShots()], ['the film with clips not held', madeLostStory(), madeLostShots()]];
  // The same changes, where the read says someone else recorded the liking, or does not say who.
  const odd = madeChangesShots();
  for (const x of [...odd['version=ferry-slow'].top.removed_shots, ...odd['version=ferry-slow'].top.lost_liked_shots]) {
    if (x.liked) x.liked.reported_by = 'someone';
    if (x.how) delete x.reported_by;
  }
  const chrome = await launchChrome();
  const servers = [];
  try {
    const most = [];
    for (const [name, story, shots] of films) {
      const d = await serveShots({ story, shots });
      servers.push(d);
      const first = story.film.children.flatMap((p) => p.choices.flatMap((c) => c.options))[0].id;
      const p = await open(chrome, `${d.url}shots-test.html#${first}`, { width: 1380, height: 800 });
      await p.wait("return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelector('.sv-name')");
      for (let k = 0; k < 6; k++) await p.key('up', 60);
      const seen = [];
      for (let k = 0; k < 60; k++) {
        await pause(250);
        const at = await p.ev("return (document.querySelector('.sv-groups .grp-strip.open .grp-heading')?.textContent ?? '') + ': ' + (document.querySelector('.sv-groups .grp-row.chosen-band .grp-text')?.textContent ?? '');");
        if (seen.at(-1)?.[0] === at) break;
        const n = await p.ev(factsN);
        seen.push([at, n]);
        assert.ok(n <= 8, `${name}, ${at}: ${n} facts at rest, eight at most`);
        await p.key('down', 60);
      }
      assert.ok(seen.length >= 10, `${name}: every version was walked (${seen.length})`);
      const top = seen.reduce((a, b) => (b[1] > a[1] ? b : a));
      most.push(`${name}: ${seen.length} versions, the most facts at rest ${top[1]} (${top[0]})`);
      assert.deepEqual(p.errors, [], `${name}: no page errors`);
      await p.close();
    }
    assert.ok(most.some((m) => /the most facts at rest 7 \(Ferry to the island: (Slower crossing|Recut|Rebuilt)\)/.test(m)), `the fullest made-up version has seven facts (${most.join('; ')})`);
    numbers.push(...most.map((m) => `facts at rest, ${m}`));

    // Who noted it: the row is there only for a value the engine gives; the words are there all the same.
    const d = await serveShots({ story: madeChangesStory(), shots: odd });
    servers.push(d);
    const p = await open(chrome, `${d.url}shots-test.html#ferry-slow`, { width: 1380, height: 800 });
    await p.wait("return document.querySelectorAll('.sv-tile.gone').length === 3 && document.querySelectorAll('.sv-tile:not(.gone) img').length >= 3");
    await p.key('left');
    await p.wait("return document.querySelector('.sv-tile.gone.chosen') && document.querySelector('.sv-liked')");
    let words = await p.ev(wordsJs);
    assert.deepEqual([words.liked.slice(0, 3), words.facts.map((f) => f[0])], [[`"${LIKED_WAKE}"`, INK2, 'his words'], ['Was at', 'Length']], 'a gone shot whose liking the read says another recorded: his words, and no row that says who noted it');
    await p.ev("document.querySelector('.sv-tile[data-i=\"1\"]').click();");
    await p.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '1' && document.querySelector('.sv-liked')");
    words = await p.ev(wordsJs);
    assert.deepEqual([words.liked.slice(0, 3), words.facts.some((f) => f[0] === 'Liked')], [[`"${LIKED_GULL}"`, INK2, 'his words'], false], 'a cut shot whose read does not say who recorded the liking: his words, and no such row');
    assert.deepEqual([await p.ev(badJs), p.errors], [[], []]);
    await p.close();
  } finally {
    await chrome.close?.();
    for (const d of servers) await d.close?.();
    if (numbers.length) console.log(`shots-5 numbers:\n${numbers.splice(0).join('\n')}`);
  }
});
