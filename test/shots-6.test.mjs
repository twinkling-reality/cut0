// The storyboard of a version (src/board/shots.js), unit 6, in headless Chrome with made-up data:
// the version page says what the engine gives, one test for each point.
// - The part's name is said once: the engine names a version picked up from a work folder
//   "<part> <version>"; the page writes it by its own name after and under its part's name.
// - A shot with no time is still shown: after the timed ones, in the file's order, a tile like any
//   other with the pale words "No time"; the top line counts every shot and says no length the
//   read does not give; such a shot has no place in the movie.
// - One wording for a value kept back until the owner picks: "Hidden until picked", pale, where a
//   version's line, a version's reasons, a shot's reason or a gone shot's reason is the engine's
//   hidden value; "No reason recorded" only where there is none.
// - Where the movie starts: for a version picked up from a work folder the shot on screen is found
//   from what the engine gives (each shot's place in the movie; else where the version starts in
//   its part and how far into the part the movie begins); the page's guess only without those.
// - The left list's order: a part's versions newest first by the read's `time`, which every
//   version has; a date an agent gave a version is not used for it. The versions not placed too.
// - "By": the role's name of the lane that made the version, else no row; a lane's own name is
//   never on the page, also for a version not placed.
// - Why a version is not placed: the engine's own sentence when the read gives one; the page's
//   "No part named <x>" only when it gives none.
// - The version before: "After" when the version's file named it; "Against" when the file
//   named none and the engine compared it with the one read just before it.
// Set CUT0_SHOTS_SHOTS to a folder for the shots. Nothing here reaches a model or the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { openPage, serveShots, shotsRead, madeFolderStory, madeFolderShots, madeChangesStory, madeChangesShots, madePointsStory, madePointsShots, FOLDER_ID, FOLDER_PART, CAIRN, HIDDEN, PIER, MOVIE_LONG } from './shots-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_SHOTS_SHOTS ?? null;
const open = (chrome, url, size) => openPage(chrome, url, size, SHOTS);
const SIZES = [[1380, 800], [1100, 700]];

const INK = 'rgb(17, 18, 18)';
const INK2 = 'rgb(69, 71, 71)';
const INK3 = 'rgb(106, 107, 107)';
const topJs = "return document.querySelector('.sv-count').textContent;";
// The tiles on the page, in order: which shot, the line under it, its ink and size, whether chosen.
const tilesJs = "return [...document.querySelectorAll('.sv-tile')].map((e) => { const at = e.querySelector('.sv-tile-at'); const cs = getComputedStyle(at); const r = e.getBoundingClientRect(); return { i: e.dataset.i ?? null, gone: e.dataset.gone ?? null, label: at.textContent, ink: cs.color, size: cs.fontSize, chosen: e.classList.contains('chosen'), still: !!e.querySelector('img'), w: Math.round(r.width), h: Math.round(r.height) }; });";
const cmdsJs = "return [...document.querySelectorAll('.shots-view .frame-command')].map((e) => e.dataset.command + ':' + e.querySelector('.frame-label').textContent);";
const largeJs = "const l = document.querySelector('.sv-large'); if (getComputedStyle(l).display === 'none') return 'nothing'; if (l.querySelector('video')) return 'movie'; const img = l.querySelector('img'); if (img) return img.complete && img.naturalWidth ? 'still' : 'coming'; return 'empty';";
const videoJs = "const v = document.querySelector('.sv-large video'); return v ? { t: v.currentTime, paused: v.paused } : null;";
const chosenJs = "const t = document.querySelector('.sv-tile.chosen'); return t ? (t.dataset.gone != null ? 'gone ' + t.dataset.gone : 'shot ' + t.dataset.i) : null;";
// The count beside the chosen version in the left list.
const rowCountJs = "return document.querySelector('.sv-groups .grp-row.chosen-band .grp-count')?.textContent ?? null;";
// The open part's heading and the names of the versions under it, in order.
const listJs = "const open = document.querySelector('.sv-groups .grp-strip.open .grp-heading')?.textContent ?? null; return { open, rows: [...document.querySelectorAll('.sv-groups .grp-row:not(.grp-more)')].map((e) => e.querySelector('.grp-text').textContent), chosen: document.querySelector('.sv-groups .grp-row.chosen-band .grp-text')?.textContent ?? null };";
const wordsJs = "const t = (s) => document.querySelector(s)?.textContent ?? null; const s = document.querySelector('.sv-sentence'); return { name: t('.sv-name'), sub: t('.sv-sub'), sentence: s?.textContent ?? null, ink: s ? getComputedStyle(s).color : null, why: s?.dataset.why ?? null, facts: [...document.querySelectorAll('.sv-rows dd')].map((d) => [d.previousSibling.textContent, d.textContent, getComputedStyle(d).color]) };";
const badJs = "const t = document.querySelector('.shots-view').innerText; return ['null', 'undefined', 'NaN', '[object', 'hidden until'].filter((w) => t.includes(w));";
// Every option of the story read, by its id.
const optionsOf = (read) => new Map(read.film.children.flatMap((p) => p.choices.flatMap((c) => c.options)).map((o) => [o.id, o]));
// A length as the page writes it.
const spanOf = (t) => { if (t < 10) return `${Math.round(t * 10) / 10} s`; const s = Math.round(t); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`; };
// How often a name stands in a line.
const times = (line, name) => line.split(name).length - 1;

test('the part\'s name is said once: a version is written by its own name after and under its part\'s name', { skip, timeout: 600000 }, async () => {
  // The made-up film names a followed version as the engine does: the part's name, then its own.
  const story = madeFolderStory();
  const slow = optionsOf(story).get('ferry-slow');
  assert.deepEqual([slow.label, slow.followed.version, slow.followed.before.version], ['Ferry to the island Slower crossing', 'Slower crossing', 'First crossing'], 'the made-up followed version is named by its part and then its own name; the read gives its own name too');
  // The same film where the read gives no name of the version's own (`followed.version`): the
  // part's name comes off the front of the label only where the front is that name by the
  // engine's key (case, spaces and dashes aside) and something stands after it.
  const bare = madeChangesStory();
  const o = optionsOf(bare);
  const label = (id, to, { keep = false } = {}) => { const x = o.get(id); x.label = to; if (!keep && x.followed) delete x.followed.version; };
  label('ferry-first', 'ferry to the island - First crossing');
  label('ferry-slow', 'FERRY  TO THE ISLAND Slower crossing');
  label('ferry-look', 'Ferry to the islands One more look');
  label('ferry-rebuilt', 'Rebuilt');
  label('night-late', 'Night along the shore');
  // The read's own name wins over a label that says something else.
  label('night-later', 'Another name altogether', { keep: true });
  // A version of cut0's own loses the part's name in front as any other.
  label('arrival-shorter', 'Arrival shorter');
  const shots = madeFolderShots();
  const counts = `14 shots, ${spanOf(shotsRead('ferry-slow', shots['version=ferry-slow']).duration_s)}`;
  const d = await serveShots({ story, shots });
  const e = await serveShots({ story: bare, shots: madeChangesShots() });
  const chrome = await launchChrome();
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      // A followed version in its part.
      const p = await open(chrome, `${d.url}shots-test.html#ferry-slow`, { width: w, height: hgt });
      await p.wait("return document.querySelectorAll('.sv-tile img').length >= 6 && document.fonts.status === 'loaded'");
      await pause(300);
      const top = await p.ev(topJs);
      assert.ok([`Ferry to the island Slower crossing, ${counts}`, `Slower crossing, ${counts}`, counts].includes(top), `${size}: the top line says the part's name once, then the version's own (${top})`);
      if (w === 1380) assert.equal(top, `Ferry to the island Slower crossing, ${counts}`, `${size}: with room, the part and then the version`);
      assert.ok(times(top, 'Ferry to the island') <= 1, `${size}: never the part's name twice`);
      assert.deepEqual(await p.ev(listJs), { open: 'Ferry to the island', rows: ['As it plays', 'Slower crossing'], chosen: 'Slower crossing' }, `${size}: under its part's heading the version stands by its own name`);
      const words = await p.ev(wordsJs);
      assert.deepEqual([words.name, words.facts.find((f) => f[0] === 'After')?.[1]], ['Slower crossing', 'First crossing'], `${size}: its name on the right and the version it came after, each without the part in front`);
      assert.deepEqual(await p.ev(badJs), []);
      if (w === 1380) await p.shot('1380x800-01-part-said-once');
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();

      // A version not placed stands under no part: it keeps its whole name.
      const n = await open(chrome, `${d.url}shots-test.html#${FOLDER_ID}`, { width: w, height: hgt });
      await n.wait("return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelectorAll('.sv-tile').length === 6 && /shots/.test(document.querySelector('.sv-count').textContent)");
      const loose = `${FOLDER_PART} v2`;
      const ntop = await n.ev(topJs);
      assert.ok(ntop.startsWith(`${loose}, `) || !ntop.includes('v2'), `${size}: a version not placed keeps its whole name in the top line (${ntop})`);
      if (w === 1380) assert.ok(ntop.startsWith(`${loose}, `), `${size}: with room it is there (${ntop})`);
      const nl = await n.ev(listJs);
      assert.deepEqual([nl.open, nl.chosen, (await n.ev(wordsJs)).name], ['Not placed', loose, loose], `${size}: and in the left list and on the right`);
      assert.deepEqual(n.errors, []);
      await n.close();

      // No name of its own in the read: the part's name off the front, by the engine's key only.
      const q = await open(chrome, `${e.url}shots-test.html#ferry-slow`, { width: w, height: hgt });
      await q.wait("return document.querySelectorAll('.sv-tile img').length >= 6 && document.fonts.status === 'loaded'");
      const ql = await q.ev(listJs);
      assert.deepEqual([ql.open, [...ql.rows].sort(), ql.chosen], ['Ferry to the island', ['As it plays', 'Ferry to the islands One more look', 'First crossing', 'Rebuilt', 'Recut', 'Slower crossing'], 'Slower crossing'],
        `${size}: the part's name comes off the front whatever its case, spaces and dashes; a front that only looks like it stays; a label without it is as it is`);
      const qw = await q.ev(wordsJs);
      assert.deepEqual([qw.name, qw.facts.find((f) => f[0] === 'After')?.[1]], ['Slower crossing', 'First crossing'], `${size}: on the right too, and After names the version before as its row does`);
      const qtop = await q.ev(topJs);
      assert.ok(times(qtop, 'Ferry to the island') + times(qtop, 'FERRY') <= 1, `${size}: the part's name once in the top line (${qtop})`);
      await q.close();
      const r = await open(chrome, `${e.url}shots-test.html#night-later`, { width: w, height: hgt });
      await r.wait("return document.querySelectorAll('.sv-tile img').length >= 3");
      assert.deepEqual([...(await r.ev(listJs)).rows].sort(), ['As it plays', 'Later still', 'Night along the shore'], `${size}: the read's own name wins over the label; a label that is the part's name and nothing more stays whole`);
      await r.close();
      const a = await open(chrome, `${e.url}shots-test.html#arrival-shorter`, { width: w, height: hgt });
      await a.wait("return document.querySelectorAll('.sv-tile img').length >= 6");
      assert.deepEqual([...(await a.ev(listJs)).rows].sort(), ['First pass', 'Shorter', 'With the song'], `${size}: a version of cut0's own is named without its part too; the followed one beside it stands by its own name`);
      assert.deepEqual([...q.errors, ...r.errors, ...a.errors], [], `${size}: no page errors`);
      await a.close();
    }
  } finally {
    await chrome.close?.();
    await d.close?.();
    await e.close?.();
  }
});

test('a shot with no time is still shown: after the timed ones, in the file\'s order, a tile like any other with the pale words "No time"', { skip, timeout: 600000 }, async () => {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-shots6-clip-')));
  const shots = madePointsShots();
  const cairn = shotsRead('ridge-cairn', shots['version=ridge-cairn']);
  const notes = shotsRead('ridge-notes', shots['version=ridge-notes']);
  // The made-up reads are what the engine gives where a file leaves out a shot's length: film
  // times run up to that shot, which has a start and no end; the ones after it have neither; the
  // version has no length.
  assert.deepEqual([cairn.total_shots, cairn.duration_s, cairn.shots.map((x) => [x.film_in_s, x.film_out_s])], [8, null, [[0, 1.5], [1.5, 3], [3, 4.5], [4.5, 6], [6, null], [null, null], [null, null], [null, null]]], 'the fifth shot has no length in its file: four shots timed, four not');
  assert.deepEqual([cairn.shots[4].duration_s, cairn.shots[5].duration_s], [null, 1.5], 'the read gives a length for the shots after it, from their own range, and none for the one whose file gives none');
  assert.deepEqual([notes.total_shots, notes.duration_s, notes.shots.map((x) => x.film_out_s)], [3, null, [null, null, null]], 'a version whose first shot has no length: no shot is timed');
  const d = await serveShots({ story: madePointsStory(), shots, movie: path.join(clipDir, 'c1.mp4') });
  const chrome = await launchChrome();
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const p = await open(chrome, `${d.url}shots-test.html#ridge-cairn`, { width: w, height: hgt });
      await p.wait("return document.querySelectorAll('.sv-tile img').length === 8 && document.querySelector('.sv-large video')?.readyState >= 2 && document.fonts.status === 'loaded'");
      await pause(300);
      // Every shot is a tile, the timed ones first, then the others in the file's order.
      let tiles = await p.ev(tilesJs);
      assert.deepEqual(tiles.map((t) => [t.i, t.label, t.ink, t.size]), [...['0:00', '0:02', '0:03', '0:05'].map((t, i) => [String(i), t, INK2, '11px']), ...[4, 5, 6, 7].map((i) => [String(i), 'No time', INK3, '11px'])],
        `${size}: eight tiles; where a tile says its time, the four the engine could not time say "No time", pale, at the label size`);
      assert.ok(tiles.every((t) => t.still && t.w === tiles[0].w && t.h === tiles[0].h && t.gone == null), `${size}: each an ordinary tile with its picture, all of one size`);
      // The top line counts all of them, and says no length: the read gives none.
      const top = await p.ev(topJs);
      assert.ok(['The ridge walk over the lake By the cairn, 8 shots', 'By the cairn, 8 shots', '8 shots'].includes(top), `${size}: the top line counts every shot and says no length the read does not give (${top})`);
      if (w === 1380) assert.equal(top, 'The ridge walk over the lake By the cairn, 8 shots', `${size}: with room, the part, the version and the count`);
      assert.equal(await p.ev(rowCountJs), '8', `${size}: the left list counts them all too`);
      let words = await p.ev(wordsJs);
      assert.deepEqual([words.name, words.sub, words.sentence], ['By the cairn', '8 shots', 'Walks up to the cairn before the lake is shown.'], `${size}: the version's words: its count, and no length`);
      assert.deepEqual([await p.ev(badJs), await p.ev(cmdsJs)], [[], ['rows:Versions', 'lines:Shots', 'play:Play', 'film:Film']], `${size}: nothing reads null or NaN; the commands as ever`);
      if (w === 1380) await p.shot('1380x800-02-no-time');
      // The keys walk them in that order: what each is, which of how many.
      const seen = [];
      for (let k = 0; k < 8; k++) {
        await p.key('right');
        const x = await p.ev(wordsJs);
        seen.push([x.name, x.sub, x.sentence, x.facts.find((f) => f[0] === 'Length')?.[1] ?? null]);
      }
      assert.deepEqual(seen, CAIRN.map(([what, why], i) => [what, `${i + 1} of 8`, why, i === 4 ? null : '1.5 s']),
        `${size}: Right walks all eight in the file's order, each read as any shot; a shot with no time says the length the read gives for it, and no length where the read gives none`);
      tiles = await p.ev(tilesJs);
      assert.deepEqual(tiles.filter((t) => t.chosen).map((t) => [t.i, t.label, t.ink]), [['7', 'No time', INK3]], `${size}: "No time" stays pale with its shot in hand`);
      assert.deepEqual(await p.ev(badJs), [], `${size}: nothing reads null or NaN with such a shot in hand`);
      if (w === 1380) await p.shot('1380x800-02-no-time-in-hand');
      // The movie: a timed shot is marked as it plays; a shot with no time has no place in it,
      // so taking one in hand stops the movie, and Space then plays from the start.
      await p.ev("document.querySelector('.sv-tile[data-i=\"1\"]').click();");
      await p.key('space', 400);
      await p.wait("const v = document.querySelector('.sv-large video'); return v && !v.paused && v.currentTime > 1.6");
      let v = await p.ev(videoJs);
      assert.ok(v.t >= 1.5 && v.t < 3 ? (await p.ev(chosenJs)) === 'shot 1' : true, `${size}: the movie from the second shot marks it`);
      assert.deepEqual(await p.ev(cmdsJs), ['rows:Versions', 'lines:Shots', 'play:Pause', 'film:Film']);
      await p.ev("document.querySelector('.sv-tile[data-i=\"6\"]').click();");
      await p.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '6' && !document.querySelector('.sv-large video') && document.querySelector('.sv-large img')?.complete");
      assert.deepEqual([await p.ev(largeJs), (await p.ev(wordsJs)).name, await p.ev(cmdsJs)], ['still', 'Lake below', ['rows:Versions', 'lines:Shots', 'play:Play', 'film:Film']], `${size}: a press on a shot with no time stops the movie and takes the shot in hand, its picture large`);
      await p.key('space', 400);
      await p.wait("const v = document.querySelector('.sv-large video'); return v && !v.paused && v.currentTime > 0.1");
      v = await p.ev(videoJs);
      assert.ok(v.t < 1.4, `${size}: Space with such a shot in hand plays the movie from its start (${v.t} s)`);
      assert.equal(await p.ev(chosenJs), 'shot 0', `${size}: and the shot on screen is marked`);
      // With the movie on, a step from the last timed shot onto the first with no time stops it.
      await p.ev("document.querySelector('.sv-tile[data-i=\"3\"]').click();");
      await p.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '3'");
      await p.key('space');
      await p.key('right');
      await p.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '4' && !document.querySelector('.sv-large video')");
      assert.equal((await p.ev(wordsJs)).name, 'Map against the wind', `${size}: Right from the last timed shot, the movie on, takes the first shot with no time and stops the movie`);
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();

      // A version none of whose shots has a time.
      const n = await open(chrome, `${d.url}shots-test.html#ridge-notes`, { width: w, height: hgt });
      await n.wait("return document.querySelectorAll('.sv-tile img').length === 3 && document.fonts.status === 'loaded'");
      tiles = await n.ev(tilesJs);
      assert.deepEqual(tiles.map((t) => [t.i, t.label, t.ink]), [0, 1, 2].map((i) => [String(i), 'No time', INK3]), `${size}: three shots, none timed: three tiles, each "No time"`);
      const ntop = await n.ev(topJs);
      assert.ok(['The ridge walk over the lake Notes only, 3 shots', 'Notes only, 3 shots', '3 shots'].includes(ntop), `${size}: its top line (${ntop})`);
      words = await n.ev(wordsJs);
      assert.deepEqual([words.name, words.sub, await n.ev(cmdsJs)], ['Notes only', '3 shots', ['rows:Versions', 'lines:Shots', 'film:Film']], `${size}: its words, and no Play without a movie`);
      await n.key('right');
      words = await n.ev(wordsJs);
      assert.deepEqual([words.name, words.sub, words.facts.some((f) => f[0] === 'Length')], ['Fence by the path', '1 of 3', false], `${size}: Right is its first shot, with no length to say`);
      await n.key('right');
      assert.deepEqual([(await n.ev(wordsJs)).name, (await n.ev(wordsJs)).facts.find((f) => f[0] === 'Length')?.[1]], ['Sheep on the slope', '1.5 s'], `${size}: the next, with the length the read gives`);
      assert.deepEqual([await n.ev(badJs), n.errors], [[], []], `${size}: nothing reads null or NaN, no page errors`);
      await n.close();
    }
  } finally {
    await chrome.close?.();
    await d.close?.();
  }
});

test('one wording for a value kept back until he picks: "Hidden until picked", pale; "No reason recorded" only where there is none', { skip, timeout: 600000 }, async () => {
  const story = madePointsStory();
  const shots = madePointsShots();
  const o = optionsOf(story);
  const late = shotsRead('night-late', shots['version=night-late']);
  const later = shotsRead('night-later', shots['version=night-later']);
  const unlit = shotsRead('night-unlit', shots['version=night-unlit']);
  // The made-up reads give the engine's hidden value in place of what is kept back.
  assert.deepEqual([o.get('night-late').followed.line, late.line, late.shots.map((x) => x.why), later.removed_shots[0].why], [HIDDEN, HIDDEN, [HIDDEN, HIDDEN, HIDDEN], HIDDEN], 'a followed version whose line and reasons are kept back, and a gone shot whose reason is');
  assert.deepEqual([unlit.shots.map((x) => [x.why, x.missing === true]), o.get('market-smoke').reasons, o.get('market-fish').direction], [[[HIDDEN, false], [HIDDEN, true]], { withheld: HIDDEN }, 'Open on the fish stall'], 'kept back too: a shot on a clip cut0 does not hold, a piece cut0 has no clip for, the reasons of two versions of cut0\'s own');
  assert.deepEqual([o.get('ferry-first').followed.line, shots['version=ridge-notes'][1].why, o.get('arrival-shorter').reasons.why], [null, null, null], 'and with none at all: a file with no line, a shot with no why, a version of cut0\'s own with no reason');
  const d = await serveShots({ story, shots });
  const chrome = await launchChrome();
  const KEPT = 'Hidden until picked';
  const NONE = 'No reason recorded';
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const at = async (id, ready) => { const p = await open(chrome, `${d.url}shots-test.html#${id}`, { width: w, height: hgt }); await p.wait(`return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelector('.sv-sentence') && ${ready} && document.fonts.status === 'loaded'`); await pause(200); return p; };
      const said = async (p) => { const x = await p.ev(wordsJs); return [x.name, x.sentence, x.ink, x.why]; };

      // A followed version's line kept back, and each of its shots' reasons.
      const p = await at('night-late', "document.querySelectorAll('.sv-tile img').length === 3");
      assert.deepEqual(await said(p), ['Late light', KEPT, INK3, 'hidden'], `${size}: a version's line kept back says so, pale, in the film screen's words`);
      if (w === 1380) await p.shot('1380x800-03-hidden-line');
      await p.key('right');
      assert.deepEqual(await said(p), ['Shore in the dark', KEPT, INK3, 'hidden'], `${size}: a shot's reason kept back says the same`);
      if (w === 1380) await p.shot('1380x800-03-hidden-reason');
      await p.key('right');
      assert.deepEqual(await said(p), ['First lit window', KEPT, INK3, 'hidden'], `${size}: on each of its shots`);
      assert.deepEqual([await p.ev(badJs), p.errors], [[], []], `${size}: the engine's hidden value is printed nowhere; no page errors`);
      await p.close();

      // A gone shot whose reason is kept back.
      const g = await at('night-later', "document.querySelectorAll('.sv-tile.gone').length === 1");
      assert.deepEqual((await said(g)).slice(1), ['Swaps the middle shot for the lamp on the pier.', INK, 'said'], `${size}: a line that is shown is shown`);
      await g.key('left');
      await g.wait("return !!document.querySelector('.sv-tile.gone.chosen')");
      assert.deepEqual(await said(g), ['First lit window', KEPT, INK3, 'hidden'], `${size}: a gone shot's reason kept back says the same`);
      assert.deepEqual([await g.ev(badJs), g.errors], [[], []]);
      await g.close();

      // Kept back on a shot whose clip cut0 does not hold, and on a piece cut0 has no clip for:
      // the words stand where the reason would, and the clip not held is said as its Clip fact,
      // as where the shot has a reason.
      const u = await at('night-unlit', "document.querySelectorAll('.sv-tile').length === 2 && /not in cut0/.test(document.querySelector('.sv-count').textContent)");
      assert.deepEqual(await said(u), ['Unlit', KEPT, INK3, 'hidden']);
      await u.key('right');
      await u.wait("return document.querySelector('.sv-tile.chosen')?.dataset.i === '0' && [...document.querySelectorAll('.sv-rows dt')].some((e) => e.textContent === 'Clip')");
      let words = await u.ev(wordsJs);
      assert.deepEqual([words.name, words.sentence, words.ink, words.why, words.facts.find((f) => f[0] === 'Clip')?.[1]], ['Pier with no lamp', KEPT, INK3, 'hidden', 'Not in cut0'], `${size}: a reason kept back on a clip cut0 does not hold: the words, and the clip said as a fact`);
      await u.key('right');
      assert.deepEqual(await said(u), ['Black, with the sea', KEPT, INK3, 'hidden'], `${size}: and on a piece cut0 has no clip for`);
      assert.deepEqual([await u.ev(badJs), u.errors], [[], []]);
      await u.close();

      // A version of cut0's own whose reasons are kept back: said where nothing else can be; the
      // way it takes the part is still said where the read gives it.
      const m = await at('market-smoke', "document.querySelectorAll('.sv-tile img').length === 4");
      assert.deepEqual(await said(m), ['Smoke and steam', KEPT, INK3, 'hidden'], `${size}: a version of cut0's own with its reasons kept back`);
      await m.close();
      const f = await at('market-fish', "document.querySelectorAll('.sv-tile img').length === 4");
      assert.deepEqual(await said(f), ['Fish first', 'Open on the fish stall.', INK, 'said'], `${size}: the way it takes the part is said; the reason kept back adds nothing to it`);
      await f.close();

      // "No reason recorded" stays where there is none: a file with no line, a shot with no why,
      // a version of cut0's own with no reason.
      const a = await at('ferry-first', "document.querySelectorAll('.sv-tile img').length >= 6");
      assert.deepEqual(await said(a), ['First crossing', NONE, INK3, 'none'], `${size}: a file that gives no line: no reason recorded`);
      await a.close();
      const b = await at('ridge-notes', "document.querySelectorAll('.sv-tile img').length === 3");
      await b.key('right');
      await b.key('right');
      assert.deepEqual(await said(b), ['Sheep on the slope', NONE, INK3, 'none'], `${size}: a shot with no why: no reason recorded`);
      await b.close();
      const c = await at('arrival-shorter', "document.querySelectorAll('.sv-tile img').length >= 6");
      assert.deepEqual(await said(c), ['Shorter', NONE, INK3, 'none'], `${size}: a version of cut0's own with no reason: no reason recorded`);
      assert.deepEqual([...m.errors, ...f.errors, ...a.errors, ...b.errors, ...c.errors], [], `${size}: no page errors`);
      await c.close();
    }
  } finally {
    await chrome.close?.();
    await d.close?.();
  }
});

test('where the movie starts: the shot on screen is found from what the engine gives for a followed version; the guess only without it', { skip, timeout: 600000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-shots6-long-'));
  const long = path.join(dir, 'long.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '12', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', long]);
  const story = madePointsStory();
  const shots = madePointsShots();
  const pier = shotsRead('night-pier', shots['version=night-pier']);
  // The made-up read: three shots of one second, placed by the file's frames; the first stands
  // 7 s into the part and the movie begins 2 s into the part, so the first shot is 5 s into the
  // movie. Each shot's time in the film runs from the version's first shot.
  assert.deepEqual([pier.placed_by, pier.start_s, pier.preview_from_s, pier.shots.map((x) => [x.film_in_s, x.movie_in_s, x.movie_out_s])], ['rec', 7, 2, [[0, 5, 6], [1, 6, 7], [2, 7, 8]]], 'the made-up version: its movie starts 5 s before its first shot');
  // The same read where the shots do not carry their place in the movie: it follows from where
  // the version starts and where the movie begins. And one that says none of it.
  const bare = (keep) => { const x = madePointsShots(); for (const sh of x['version=night-pier']) { sh.movie_in_s = null; sh.movie_out_s = null; } if (!keep) Object.assign(x['version=night-pier'].top, { start_s: null, end_s: null, placed_by: 'in and out' }); return x; };
  const servers = [await serveShots({ story, shots, long }), await serveShots({ story, shots: bare(true), long }), await serveShots({ story, shots: bare(false), long })];
  const chrome = await launchChrome();
  const stateJs = "const v = document.querySelector('.sv-large video'); const t = document.querySelector('.sv-tile.chosen'); return { t: v ? v.currentTime : null, src: v ? new URL(v.src).pathname : null, i: t ? Number(t.dataset.i) : -1, name: document.querySelector('.sv-name')?.textContent ?? null };";
  // The movie moved to a time, and what is marked once the page has seen it.
  const to = async (p, t, i) => { await p.ev(`document.querySelector('.sv-large video').currentTime = ${t};`); await p.wait(`const v = document.querySelector('.sv-large video'); const c = document.querySelector('.sv-tile.chosen'); return !v.seeking && v.currentTime >= ${t} && (c ? Number(c.dataset.i) : -1) === ${i}`, 6000).catch(() => null); return p.ev(stateJs); };
  const start = async (url, w, hgt) => {
    const p = await open(chrome, `${url}shots-test.html#night-pier`, { width: w, height: hgt });
    await p.wait("return document.querySelectorAll('.sv-tile img').length === 3 && document.querySelector('.sv-large video')?.readyState >= 2");
    await p.key('space', 50);
    await p.wait("const v = document.querySelector('.sv-large video'); return v && !v.paused && v.currentTime > 0.4");
    return p;
  };
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const p = await start(servers[0].url, w, hgt);
      let at = await p.ev(stateJs);
      assert.equal(at.src, MOVIE_LONG, `${size}: the version's movie plays`);
      assert.ok(at.t < 4.5, `${size}: the movie is before its first shot (${at.t} s)`);
      assert.deepEqual([at.i, at.name], [-1, 'By the pier'], `${size}: before the first shot nothing is marked and the version is read: the mark does not run ahead`);
      // Each shot marked where the engine says it is in the movie.
      at = await to(p, 5.3, 0);
      assert.deepEqual([at.i, at.name], [0, PIER[0]], `${size}: 5.3 s into the movie is the first shot (${at.t} s)`);
      at = await to(p, 7.2, 2);
      assert.deepEqual([at.i, at.name], [2, PIER[2]], `${size}: 7.2 s is the third (${at.t} s)`);
      at = await to(p, 8.6, -1);
      assert.deepEqual([at.i, at.name], [-1, 'By the pier'], `${size}: after the last shot nothing is marked and the version is read (${at.t} s)`);
      // A press on a shot moves the movie to the shot's own place in it.
      await p.ev("document.querySelector('.sv-tile[data-i=\"1\"]').click();");
      await pause(80);
      at = await p.ev(stateJs);
      assert.ok(at.t >= 6 - 0.01 && at.t < 7, `${size}: the second shot is 6 s into the movie (${at.t})`);
      assert.equal(at.i, 1, `${size}: and marked`);
      // The tiles still say each shot's time from the version's first shot.
      assert.deepEqual((await p.ev(tilesJs)).map((t) => t.label), ['0:00', '0:01', '0:02'], `${size}: the tiles' times are as the read gives them`);
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();
    }
    // Without each shot's own place in the movie: from where the version starts in its part and
    // how far into the part the movie begins.
    const q = await start(servers[1].url, 1380, 800);
    let at = await q.ev(stateJs);
    assert.deepEqual([at.t < 4.5, at.i], [true, -1], `from the version's start and the movie's: nothing marked before the first shot (${at.t} s)`);
    at = await to(q, 5.3, 0);
    assert.deepEqual([at.i, at.name], [0, PIER[0]], `from the version's start and the movie's: 5.3 s is the first shot (${at.t} s)`);
    at = await to(q, 7.2, 2);
    assert.equal(at.i, 2, 'and 7.2 s the third');
    await q.ev("document.querySelector('.sv-tile[data-i=\"1\"]').click();");
    await pause(80);
    at = await q.ev(stateJs);
    assert.ok(at.t >= 6 - 0.01 && at.t < 7 && at.i === 1, `a press on the second shot moves the movie 6 s in (${at.t})`);
    assert.deepEqual(q.errors, []);
    await q.close();
    // With none of it in the read, the page's guess stays: the shots from the movie's start.
    const r = await start(servers[2].url, 1380, 800);
    at = await r.ev(stateJs);
    assert.ok(at.t < 1 ? at.i === 0 : at.i >= 0, `where the read says nothing of the movie, the guess as it was: a shot is marked from the start (${at.t} s, shot ${at.i})`);
    at = await to(r, 5.3, -1);
    assert.equal(at.i, -1, 'and nothing after its three seconds');
    assert.deepEqual(r.errors, []);
    await r.close();
  } finally {
    await chrome.close?.();
    for (const d of servers) await d.close?.();
  }
});

test('the left list\'s order: versions newest first by the time every version has, not by a date only some have', { skip, timeout: 600000 }, async () => {
  const story = madePointsStory();
  const ferry = story.film.children.find((p) => p.id === 'p2').choices[0].options;
  // The made-up part: versions picked up from the folder (no date) and two of cut0's own (dated),
  // listed out of order in the read; the oldest carries the latest date.
  assert.deepEqual(ferry.map((x) => [x.label.replace('Ferry to the island ', ''), x.time.slice(5, 16), x.date ? x.date.slice(5, 10) : null]),
    [['Quick pass', '12-17T08:00', '12-17'], ['First crossing', '12-15T16:00', null], ['One more look', '12-16T15:10', null], ['Slower crossing', '12-16T10:30', null], ['Plan on paper', '12-14T09:00', '12-19'], ['Recut', '12-17T09:00', null], ['Rebuilt', '12-17T18:20', null]],
    'a part with dated and undated versions, each with a time');
  const byTime = ['Rebuilt', 'Recut', 'Quick pass', 'One more look', 'Slower crossing', 'First crossing', 'Plan on paper'];
  // The same part where two versions have one time: they keep the read's order, backwards.
  const tied = madePointsStory();
  const t = tied.film.children.find((p) => p.id === 'p2').choices[0].options;
  t.find((x) => x.id === 'ferry-recut').time = t.find((x) => x.id === 'ferry-rebuilt').time;
  t.find((x) => x.id === 'ferry-first').time = t.find((x) => x.id === 'ferry-quick').time;
  // The versions not placed, the older one listed last in the read.
  const folder = madeFolderStory();
  const loose = folder.unplaced.filter((u) => u.kind === 'followed');
  assert.deepEqual(loose.map((u) => [u.name, u.time]), [[`${FOLDER_PART} v2`, '2026-12-18T07:40:00Z'], ['Boat ride v1', '2026-12-18T07:10:00Z']], 'two versions not placed, the newer listed first in the read');
  const turned = madeFolderStory();
  turned.unplaced.reverse();
  const shots = madePointsShots();
  const servers = [await serveShots({ story, shots }), await serveShots({ story: tied, shots }), await serveShots({ story: folder, shots: madeFolderShots() }), await serveShots({ story: turned, shots: madeFolderShots() })];
  const chrome = await launchChrome();
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const rows = async (url, id) => { const p = await open(chrome, `${url}shots-test.html#${id}`, { width: w, height: hgt }); await p.wait("return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelector('.sv-name')"); const l = await p.ev(listJs); assert.deepEqual(p.errors, [], `${size}: no page errors`); await p.close(); return l; };
      let l = await rows(servers[0].url, 'ferry-slow');
      assert.deepEqual([l.open, l.rows, l.chosen], ['Ferry to the island', ['As it plays', ...byTime], 'Slower crossing'], `${size}: what plays first, then the versions newest first by their time, the dated among the undated; the latest date does not lift the oldest`);
      l = await rows(servers[0].url, 'night-late');
      assert.deepEqual(l.rows, ['As it plays', 'By the pier', 'Unlit', 'Later still', 'Late light'], `${size}: a part whose versions all come from the folder: newest first`);
      l = await rows(servers[0].url, 'market-a');
      assert.deepEqual(l.rows.slice().sort(), ['Early stalls', 'Faces first', 'Fish first', 'Late stalls', 'Smoke and steam', 'Smoke first', 'Stalls only'], `${size}: another part with both kinds has them all`);
      assert.deepEqual(l.rows.filter((x) => x !== 'Faces first'), ['Late stalls', 'Early stalls', 'Fish first', 'Smoke and steam', 'Stalls only', 'Smoke first'], `${size}: and newest first, round the one in the film`);
      l = await rows(servers[1].url, 'ferry-slow');
      assert.deepEqual(l.rows, ['As it plays', 'Rebuilt', 'Recut', 'First crossing', 'Quick pass', 'One more look', 'Slower crossing', 'Plan on paper'], `${size}: two versions of one time stand in the read's order backwards`);
      l = await rows(servers[2].url, FOLDER_ID);
      assert.deepEqual([l.open, l.rows], ['Not placed', [`${FOLDER_PART} v2`, 'Boat ride v1']], `${size}: the versions not placed, newest first`);
      l = await rows(servers[3].url, FOLDER_ID);
      assert.deepEqual(l.rows, [`${FOLDER_PART} v2`, 'Boat ride v1'], `${size}: whatever order the read lists them in`);
    }
  } finally {
    await chrome.close?.();
    for (const d of servers) await d.close?.();
  }
});

test('"By": the role\'s name when the lane has one, else no row at all; a lane\'s own name is never shown', { skip, timeout: 600000 }, async () => {
  const story = madePointsStory();
  const o = optionsOf(story);
  assert.deepEqual([o.get('ferry-slow').by, o.get('ridge-notes').by, o.get('ferry-plan').by].map((b) => [b.lane, b.name]), [['lane-story', 'Story agent'], ['lane-ridge-2', null], [null, null]], 'the made-up versions: by a lane with a role, by a lane with none, by no lane the read names');
  // One the owner made himself.
  o.get('market-fish').by = { owner: true };
  // Versions not placed give the lane alone, or no one (follower.mjs story.unplaced).
  const folder = madeFolderStory();
  const loose = folder.unplaced.filter((u) => u.kind === 'followed');
  loose[0].by = { lane: 'lane-harbour-3' };
  loose[1].by = null;
  const servers = [await serveShots({ story, shots: madePointsShots() }), await serveShots({ story: folder, shots: madeFolderShots() })];
  const chrome = await launchChrome();
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      // The By fact of a version at rest (null: no such row), and that no fact has an empty value.
      const by = async (url, id) => {
        const p = await open(chrome, `${url}shots-test.html#${id}`, { width: w, height: hgt });
        await p.wait("return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelector('.sv-name') && document.querySelector('.sv-rows')");
        await pause(200);
        const x = await p.ev(wordsJs);
        assert.ok(x.facts.every((f) => f[0].trim() && f[1].trim()), `${size}, ${id}: no fact with an empty value (${JSON.stringify(x.facts.map((f) => f.slice(0, 2)))})`);
        assert.deepEqual([await p.ev(badJs), p.errors], [[], []], `${size}, ${id}: nothing reads null, no page errors`);
        // No lane's own name anywhere on the page: every lane of both made-up films is named "lane-...".
        assert.deepEqual((await p.ev("return document.body.innerText")).match(/lane-[\w-]+/g) ?? [], [], `${size}, ${id}: no lane's own name anywhere on the page`);
        await p.close();
        return [x.name, x.facts.find((f) => f[0] === 'By')?.[1] ?? null, x.facts.filter((f) => f[0] === 'By').length];
      };
      assert.deepEqual(await by(servers[0].url, 'ferry-slow'), ['Slower crossing', 'Story agent', 1], `${size}: a version from the folder made by a lane with a role: the role's name`);
      assert.deepEqual(await by(servers[0].url, 'arrival-shorter'), ['Shorter', 'Story agent', 1], `${size}: a version of cut0's own made by a lane with a role: the role's name`);
      assert.deepEqual(await by(servers[0].url, 'ridge-notes'), ['Notes only', null, 0], `${size}: made by a lane with no role: no By row, the lane's own name is not shown`);
      assert.deepEqual(await by(servers[0].url, 'ferry-plan'), ['Plan on paper', null, 0], `${size}: the read names no lane: no By row`);
      assert.deepEqual(await by(servers[0].url, 'market-fish'), ['Fish first', 'You', 1], `${size}: one the owner made: You, as ever`);
      assert.deepEqual(await by(servers[1].url, FOLDER_ID), [`${FOLDER_PART} v2`, null, 0], `${size}: a version not placed, for which the read names a lane alone: no By row`);
      assert.deepEqual(await by(servers[1].url, 'wf1111aaaa2222'), ['Boat ride v1', null, 0], `${size}: a version not placed whose writer is not known: no By row`);
    }
  } finally {
    await chrome.close?.();
    for (const d of servers) await d.close?.();
  }
});

test('why a version is not placed: the engine\'s own sentence when the read gives one, the page\'s words only when it gives none', { skip, timeout: 600000 }, async () => {
  const story = madePointsStory();
  const loose = Object.fromEntries(story.unplaced.map((u) => [u.version, u]));
  const BLUE = `${FOLDER_PART} Blue hour was found in a followed folder, and no part of this film is named "${FOLDER_PART}": it is not placed in any part.`;
  const SECOND = 'Market morning Second look was found in a followed folder, and more than one part of this film is named "Market morning": it is not placed in any part.';
  assert.deepEqual([loose['Blue hour'].line, loose['Second look'].line, 'line' in loose['First try'], loose['First try'].part], [BLUE, SECOND, false, 'Boat ride'], 'three versions not placed: two with the engine\'s sentence, each with its own reason, and one a read lists with none');
  const d = await serveShots({ story, shots: madePointsShots() });
  const chrome = await launchChrome();
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const at = async (u, n) => { const p = await open(chrome, `${d.url}shots-test.html#${u.id}`, { width: w, height: hgt }); await p.wait(`return document.querySelector('.sv-groups .grp-row.chosen-band') && document.querySelectorAll('.sv-tile img').length === ${n} && document.fonts.status === 'loaded'`); await pause(300); return p; };
      const p = await at(loose['Blue hour'], 3);
      let words = await p.ev(wordsJs);
      assert.deepEqual([words.name, words.sentence, words.ink, words.why], [`${FOLDER_PART} Blue hour`, BLUE, INK, 'said'], `${size}: a version not placed says why in the engine's own sentence`);
      assert.deepEqual(words.facts.map((f) => f.slice(0, 2)), [['Saved', '18 Dec'], ['From', 'Folder']], `${size}: its facts; no By row, the read names only a lane for a version not placed`);
      const l = await p.ev(listJs);
      assert.deepEqual([l.open, l.rows, l.chosen], ['Not placed', ['Market morning Second look', `${FOLDER_PART} Blue hour`, 'Boat ride First try'], `${FOLDER_PART} Blue hour`], `${size}: under "Not placed", each by its whole name, newest first`);
      const fits = await p.ev("const w = document.querySelector('.sv-words'); const c = document.querySelector('.sv-commands').getBoundingClientRect(); return { cut: w.scrollHeight > w.clientHeight + 1, lines: Math.round(document.querySelector('.sv-sentence').getBoundingClientRect().height / 18), clear: w.getBoundingClientRect().bottom <= c.top };");
      assert.deepEqual([fits.cut, fits.clear], [false, true], `${size}: the sentence is whole, clear of the commands (${fits.lines} lines)`);
      if (w === 1380) await p.shot('1380x800-07-not-placed');
      assert.deepEqual([await p.ev(badJs), p.errors], [[], []], `${size}: nothing reads null, no page errors`);
      await p.close();
      // Another reason than "no part of that name": the page's own words would be wrong here.
      const q = await at(loose['Second look'], 2);
      words = await q.ev(wordsJs);
      assert.deepEqual([words.name, words.sentence, words.ink, words.facts.map((f) => f[0])], ['Market morning Second look', SECOND, INK, ['Saved', 'From']], `${size}: where more than one part has the name, the engine's sentence says so; the page does not say "No part named"`);
      assert.deepEqual(q.errors, []);
      await q.close();
      // A read that gives no sentence: the page's own words, as before.
      const r = await at(loose['First try'], 1);
      words = await r.ev(wordsJs);
      assert.deepEqual([words.name, words.sentence, words.ink, words.why], ['Boat ride First try', 'No part named Boat ride', INK, 'said'], `${size}: with no sentence in the read, the page's own words`);
      assert.deepEqual(r.errors, []);
      await r.close();
    }
  } finally {
    await chrome.close?.();
    await d.close?.();
  }
});

test('the version before: "After" when the file named it, "Against" when the engine only compared it with the one read before', { skip, timeout: 600000 }, async () => {
  const story = madePointsStory();
  const shots = madePointsShots();
  const o = optionsOf(story);
  const late = shotsRead('market-late', shots['version=market-late']);
  assert.deepEqual([o.get('market-late').followed.before, late.before.by, [late.removed, late.new]], [{ id: 'wf1c1c1c1c1c1c', version: 'Early stalls', branch: 'market-early', by: 'order' }, 'order', [1, 1]], 'the made-up version: its file names no version before, and the engine compared it with the one read just before it');
  assert.equal(o.get('ferry-slow').followed.before.by, 'after', 'and one whose file names the version it comes after');
  const d = await serveShots({ story, shots });
  const chrome = await launchChrome();
  // The first fact: its label, its value, how many lines the label takes, and where the value starts beside the label's column.
  const firstJs = "const dt = document.querySelector('.sv-rows dt'); const dd = dt.nextSibling; const a = dt.getBoundingClientRect(); const b = dd.getBoundingClientRect(); return { label: dt.textContent, value: dd.textContent, ink: getComputedStyle(dt).color, size: getComputedStyle(dt).fontSize, lines: Math.round(a.height / parseFloat(getComputedStyle(dt).lineHeight)), column: Math.round(a.width), clear: a.right <= b.left };";
  const seen = [];
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const p = await open(chrome, `${d.url}shots-test.html#market-late`, { width: w, height: hgt });
      await p.wait("return document.querySelectorAll('.sv-tile.gone').length === 1 && document.querySelectorAll('.sv-tile:not(.gone) img').length === 4 && document.fonts.status === 'loaded'");
      await pause(300);
      const words = await p.ev(wordsJs);
      assert.deepEqual(words.facts.map((f) => f.slice(0, 2)), [['Against', 'Early stalls'], ['Gone', '1'], ['New', '1'], ['By', 'Story agent'], ['Saved', '18 Dec'], ['From', 'Folder']], `${size}: the row is "Against" where the file named no version before; the rest as ever`);
      const first = await p.ev(firstJs);
      assert.deepEqual([first.label, first.value, first.ink, first.size, first.clear, first.lines, first.column], ['Against', 'Early stalls', INK3, '13px', true, 1, 72], `${size}: the label in the labels' ink and size, on one line of the labels' column as it was, clear of its value`);
      seen.push(`${size}: "Against" takes ${first.lines} ${first.lines === 1 ? 'line' : 'lines'} in the labels' column of ${first.column} px`);
      const top = await p.ev(topJs);
      assert.ok(top.endsWith('1 gone, 1 new') || top.endsWith('1 gone'), `${size}: the top line counts against that version as ever (${top})`);
      if (w === 1380) await p.shot('1380x800-09-against');
      // The gone shot says since which version, as ever.
      await p.key('left');
      await p.wait("return !!document.querySelector('.sv-tile.gone.chosen')");
      assert.equal((await p.ev(wordsJs)).sub, 'Gone since Early stalls', `${size}: a gone shot in hand says since which version it is gone`);
      assert.deepEqual([await p.ev(badJs), p.errors], [[], []], `${size}: nothing reads null, no page errors`);
      await p.close();
      // A version whose file names the one before: "After".
      const q = await open(chrome, `${d.url}shots-test.html#ferry-slow`, { width: w, height: hgt });
      await q.wait("return document.querySelectorAll('.sv-tile.gone').length === 3 && document.querySelector('.sv-rows')");
      const after = await q.ev(firstJs);
      assert.deepEqual([after.label, after.value, after.lines], ['After', 'First crossing', 1], `${size}: "After" where the file named the version before`);
      assert.deepEqual(q.errors, []);
      await q.close();
      // The first of its part from the folder: neither.
      const r = await open(chrome, `${d.url}shots-test.html#market-early`, { width: w, height: hgt });
      await r.wait("return document.querySelectorAll('.sv-tile img').length === 4 && document.querySelector('.sv-rows')");
      assert.deepEqual((await r.ev(wordsJs)).facts.map((f) => f[0]), ['By', 'Saved', 'From'], `${size}: a version with none before has neither row`);
      await r.close();
    }
  } finally {
    await chrome.close?.();
    await d.close?.();
    console.log(`shots-6 numbers:\n${seen.join('\n')}`);
  }
});
