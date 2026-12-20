// The storyboard of a version (src/board/shots.js), unit 3, in headless Chrome with made-up data at
// 1380 by 800 and 1100 by 700: a shot whose clip cut0 does not hold (the media read does not list
// it; its still answers none, "not in cut0"). It is the empty picture in the grid with its time
// under it and the empty picture large when in hand; it is said in plain words where the reason
// stands (as its Clip fact where the shot has a reason), its place and its length kept; the top line
// says how many shots of the whole version are not in cut0, those out of view too, and no still of a
// clip cut0 holds is asked for before its row is in view; there is no Play without the version's
// movie, and with one the movie plays through such a shot; a title and black are not counted, and
// nothing of the kind is said of them.
// Set CUT0_SHOTS_SHOTS to a folder for the shots. Nothing here reaches a model or the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { openPage, serveShots, madeLostStory, madeLostShots, lostAsset, asset, LOST_FAR, LOST_NEAR, PARTS } from './shots-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_SHOTS_SHOTS ?? null;
const open = (chrome, url, size) => openPage(chrome, url, size, SHOTS);
const SIZES = [[1380, 800], [1100, 700]];

const markJs = "const t = document.querySelector('.sv-tile.chosen'); return t ? Number(t.dataset.i) : -1;";
// The top line's count: its words, whether it stands on the film's name's line and ends before the
// row of views.
const topJs = "const c = document.querySelector('.sv-count').getBoundingClientRect(); const t = document.querySelector('.shots-view .frame-title').getBoundingClientRect(); const v = document.querySelector('.shots-view .frame-views').getBoundingClientRect(); return { text: document.querySelector('.sv-count').textContent, onLine: Math.abs(c.top - t.top) <= 1.5, clear: c.right <= v.left };";
const cmdsJs = "return [...document.querySelectorAll('.shots-view .frame-command')].map((e) => e.dataset.command + ':' + e.querySelector('.frame-label').textContent);";
const wordsJs = "const t = (s) => document.querySelector(s)?.textContent ?? null; const s = document.querySelector('.sv-sentence'); return { name: t('.sv-name'), sub: t('.sv-sub'), sentence: s?.textContent ?? null, ink: s ? getComputedStyle(s).color : null, why: s?.dataset.why ?? null, facts: Object.fromEntries([...document.querySelectorAll('.sv-rows dd')].map((d) => [d.previousSibling.textContent, d.textContent])), cut: [...document.querySelectorAll('.sv-words, .sv-name:not(.sv-what), .sv-sentence, .sv-rows dd')].some((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) };";
// The large place: nothing, the movie, a still, or the empty picture.
const largeJs = "const l = document.querySelector('.sv-large'); if (getComputedStyle(l).display === 'none') return 'nothing'; if (l.querySelector('video')) return 'movie'; const img = l.querySelector('img'); if (img) return img.complete && img.naturalWidth ? 'still' : 'coming'; return l.classList.contains('empty') && getComputedStyle(l).backgroundColor === 'rgb(234, 235, 235)' ? 'empty' : 'odd';";
// The shots on the page with no picture: each one's number, look, time under it and name.
const holesJs = "return [...document.querySelectorAll('.sv-tile')].filter((e) => !e.querySelector('img')).map((e) => { const pic = e.querySelector('.sv-pic'); return { i: Number(e.dataset.i), empty: pic.classList.contains('empty'), still: pic.dataset.still, fill: getComputedStyle(pic).backgroundColor, at: e.querySelector('.sv-tile-at').textContent, name: e.getAttribute('aria-label') }; }).sort((a, b) => a.i - b.i);";
const onPageJs = "return [...document.querySelectorAll('.sv-tile')].map((e) => Number(e.dataset.i)).sort((a, b) => a - b);";
const badJs = "const t = document.querySelector('.shots-view').innerText; return ['null', 'undefined', 'NaN', '[object'].filter((w) => t.includes(w));";
// The longest run of lines of text alike that start at one x and stand one under another (as
// test/shots-1.test.mjs counts them), the top line and the commands aside.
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
const INK = 'rgb(17, 18, 18)';
const INK3 = 'rgb(106, 107, 107)';
const NOT_HELD = 'cut0 does not have this clip';
// Times and lengths as the page writes them.
const time = (t) => { const s = Math.round(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const tenth = (t) => { const d = Math.floor(t * 10 + 1e-6); return `${time(Math.floor(d / 10))}.${d % 10}`; };
const under = (list) => { const fine = list.some((x, i) => i && time(x.film_in_s) === time(list[i - 1].film_in_s)); return (s) => (fine ? tenth(s.film_in_s) : time(s.film_in_s)); };
const spanOf = (t) => { if (t < 10) return `${Math.round(t * 10) / 10} s`; const s = Math.round(t); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`; };
const lengthOf = (list) => spanOf(Math.round((list.at(-1).film_out_s - list[0].film_in_s) * 1000) / 1000);

test('a shot whose clip cut0 does not hold: the empty picture, said in plain words, counted on the top line, played only by the version\'s movie', { skip, timeout: 600000 }, async () => {
  const clipDir = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-shots3-clip-')));
  const shots = madeLostShots();
  const near = shots['version=ridge-near'];
  const far = shots['version=ridge-far'];
  const part = PARTS.find((x) => x.id === 'p3');
  for (const [list, lost] of [[near, LOST_NEAR], [far, LOST_FAR]]) {
    assert.deepEqual(list.map((s, i) => (s.clip === lostAsset(i) ? i : null)).filter((i) => i != null), lost, 'the made-up version names clips cut0 does not hold where the list says');
  }
  assert.ok(LOST_NEAR.some((i) => !near[i].why && !near[i].what) && LOST_NEAR.some((i) => near[i].why), 'some such shots say why and some say nothing');
  const d = await serveShots({ story: madeLostStory(), shots, movie: path.join(clipDir, 'c1.mp4') });
  const chrome = await launchChrome();
  try {
    for (const [w, hgt] of SIZES) {
      const size = `${w} by ${hgt}`;
      const sz = `${w}x${hgt}`;
      const asked = d.askedStills.length;
      const p = await open(chrome, `${d.url}shots-test.html#ridge-near`, { width: w, height: hgt });
      const good = async (why) => {
        assert.deepEqual(await p.ev(badJs), [], `${size}, ${why}: no null, undefined or NaN on screen`);
        const run = await p.ev(RUNS);
        assert.ok(run <= 10, `${size}, ${why}: no column of more than ten like lines (${run})`);
        const cmds = await p.ev(cmdsJs);
        assert.ok(cmds.length <= 4 && cmds.at(-1) === 'film:Film', `${size}, ${why}: at most four commands, Esc the way back among them (${cmds})`);
        assert.deepEqual(p.errors, [], `${size}, ${why}: no page errors`);
      };
      // The top line's count: its shots, how many are not in cut0, its length, and before them the
      // part and the version's name; with no room the part's name leaves, then the counts, and the
      // version's name and length stay; never off the line or under the views.
      const topIs = async (names, counts, why) => {
        const t = await p.ev(topJs);
        const forms = [...names.map((n) => `${n}, ${counts.join(', ')}`), ...[1, 2].map((k) => `${names.at(-1)}, ${counts.slice(k).join(', ')}`)];
        assert.ok(forms.includes(t.text), `${size}, ${why}: the top line says ${counts.join(', ')} (${t.text})`);
        if (w === 1380) assert.equal(t.text, forms[0], `${size}, ${why}: with room, the part and the version's name before them`);
        assert.ok(t.onLine && t.clear, `${size}, ${why}: on the film's name's line, clear of the row of views (${JSON.stringify(t)})`);
        return t.text;
      };

      // Close in: 30 shots and no movie; 11 name a clip cut0 does not hold, the first shot among
      // them, two in the last rows.
      await p.wait("return document.querySelectorAll('.sv-tile').length >= 12 && document.querySelector('.sv-count').textContent.includes('11 not in cut0')");
      const onPage = await p.ev(onPageJs);
      const held = onPage.filter((i) => !LOST_NEAR.includes(i));
      await p.wait(`return document.querySelectorAll('.sv-tile img').length >= ${held.length}`);
      await pause(400);
      const nearCounts = ['30 shots', '11 not in cut0', lengthOf(near)];
      const atRest = await topIs([`${part.name} Close in`, 'Close in'], nearCounts, 'at rest');
      // Counted for the whole version before anything is scrolled: every clip the media read does
      // not list was asked for, and no clip cut0 holds outside the rows in view.
      assert.ok(LOST_NEAR.some((i) => !onPage.includes(i)), `${size}: some of those shots are out of view (${onPage.at(-1) + 1} shots on the page)`);
      const now = d.askedStills.slice(asked);
      assert.deepEqual(LOST_NEAR.filter((i) => !now.includes(lostAsset(i))), [], `${size}: every clip the media read does not list was asked for its still`);
      assert.deepEqual(near.map((s, i) => i).filter((i) => !LOST_NEAR.includes(i) && !onPage.includes(i) && now.includes(asset(820 + i))), [], `${size}: no still of a clip cut0 holds is asked for before its row is in view`);
      // In the grid: the empty picture, its time under it, its name saying so.
      const at = under(near);
      const holes = await p.ev(holesJs);
      assert.deepEqual(holes, LOST_NEAR.filter((i) => onPage.includes(i)).map((i) => ({ i, empty: true, still: 'none', fill: 'rgb(234, 235, 235)', at: at(near[i]), name: `${at(near[i])}, ${NOT_HELD}` })), `${size}: the shots whose clip cut0 does not hold are the empty picture, their time under each`);
      assert.equal(await p.ev("return document.querySelector('.sv-tile img').closest('.sv-tile').getAttribute('aria-label');"), null, `${size}: a shot with a picture is named by its time alone`);
      assert.deepEqual(await p.ev(cmdsJs), ['rows:Versions', 'lines:Shots', 'film:Film'], `${size}: no Play: the version has no movie`);
      let words = await p.ev(wordsJs);
      assert.deepEqual([words.name, words.sub], ['Close in', `30 shots, ${lengthOf(near)}`], `${size}: the version in hand, its count and length`);
      await good('a version with clips cut0 does not hold, at rest');
      await p.shot(`${sz}-12-not-held-at-rest`);

      // In hand. Shot 1 says why: the reason stays, the Clip fact says where the clip is not.
      const to = async (i) => { for (let k = await p.ev(markJs); k < i; k++) await p.key('right', 60); await pause(250); assert.equal(await p.ev(markJs), i, `${size}: shot ${i + 1} in hand`); };
      const lengthFact = (s) => spanOf(s.film_out_s - s.film_in_s);
      await to(0);
      words = await p.ev(wordsJs);
      assert.equal(await p.ev(largeJs), 'empty', `${size}: in hand, the empty picture large`);
      assert.deepEqual([words.name, words.sub, words.sentence, words.ink, words.why], [near[0].what, '1 of 30', near[0].why, INK, 'said'], `${size}: what it is, which of how many, and its reason, kept`);
      assert.deepEqual(words.facts, { Join: near[0].join, Clip: 'Not in cut0', Length: lengthFact(near[0]), Part: part.name }, `${size}: its Clip fact says it is not in cut0; its length and part kept`);
      assert.ok(!words.cut, `${size}: nothing cut on the right`);
      await good('such a shot with a reason');
      await p.shot(`${sz}-13-not-held-with-a-reason`);
      // Shot 5 says what it is and no why: said where the reason stands, pale.
      await to(4);
      words = await p.ev(wordsJs);
      assert.equal(await p.ev(largeJs), 'empty', `${size}: the empty picture large`);
      assert.deepEqual([words.name, words.sub, words.sentence, words.ink, words.why], [near[4].what, '5 of 30', NOT_HELD, INK3, 'not held'], `${size}: said in plain words where the reason stands, pale`);
      assert.deepEqual(words.facts, { Length: lengthFact(near[4]), Part: part.name }, `${size}: its length and part kept, and no Clip named`);
      // Shot 6 is a clip cut0 holds: its picture, and nothing said of it.
      await to(5);
      await p.wait(`return (() => { ${largeJs} })() === 'still'`);
      words = await p.ev(wordsJs);
      assert.deepEqual([words.sentence, words.facts.Clip === 'Not in cut0'], ['No reason recorded', false], `${size}: a clip cut0 holds says nothing of the kind`);
      // Shot 12 says nothing at all, as a version read from Final Cut does.
      await to(11);
      words = await p.ev(wordsJs);
      assert.equal(await p.ev(largeJs), 'empty', `${size}: the empty picture large`);
      assert.deepEqual([words.name, words.sub, words.sentence, words.ink], ['Shot 12', '12 of 30', NOT_HELD, INK3], `${size}: a shot with no words of its own: its number, and that cut0 does not have its clip`);
      assert.deepEqual(words.facts, { Length: lengthFact(near[11]), Part: part.name }, `${size}: its length and part`);
      assert.deepEqual(await p.ev(cmdsJs), ['rows:Versions', 'lines:Shots', 'film:Film'], `${size}: no Play with such a shot in hand`);
      await p.key('space');
      assert.ok(!(await p.ev("return !!document.querySelector('.sv-large video')")), `${size}: Space plays nothing`);
      assert.equal((await p.ev(topJs)).text, atRest, `${size}: the top line as it was at rest`);
      await good('such a shot in hand');
      await p.shot(`${sz}-14-not-held-in-hand`);
      // To the last of them, in the last rows: the count has not moved.
      await to(28);
      assert.equal(await p.ev(largeJs), 'empty', `${size}: shot 29, the empty picture large`);
      assert.equal((await p.ev(wordsJs)).sentence, NOT_HELD, `${size}: and said`);
      assert.ok((await p.ev(holesJs)).some((x) => x.i === 28 && x.empty && x.name === `${at(near[28])}, ${NOT_HELD}`), `${size}: its place in the grid the empty picture`);
      assert.equal((await p.ev(topJs)).text, atRest, `${size}: the count is of the whole version: scrolled to the end it has not moved`);
      await good('at the last of them');

      // From far off: 16 shots of half a second with a ready movie, 7 of them such. Play is offered,
      // and the movie plays through them.
      await p.key('down');
      await p.wait("return document.querySelector('.sv-groups .grp-row.chosen-band')?.dataset.row === 'ridge-far' && document.querySelectorAll('.sv-tile').length >= 9 && document.querySelector('.sv-large video')?.readyState >= 1 && document.querySelector('.sv-count').textContent.includes('7 not in cut0')");
      await pause(400);
      await topIs([`${part.name} From far off`, 'From far off'], ['16 shots', '7 not in cut0', '8 s'], 'a version with a movie');
      assert.deepEqual(await p.ev(cmdsJs), ['rows:Versions', 'lines:Shots', 'play:Play', 'film:Film'], `${size}: Play, of the version's own movie`);
      assert.equal(await p.ev(largeJs), 'movie', `${size}: its movie in the large place`);
      await good('a version with a movie and clips cut0 does not hold');
      await p.shot(`${sz}-15-not-held-with-a-movie`);
      await to(1);
      assert.equal(await p.ev(largeJs), 'empty', `${size}: shot 2 in hand, the empty picture large`);
      assert.equal((await p.ev(wordsJs)).sentence, NOT_HELD, `${size}: and said`);
      await p.key('space', 50);
      await p.wait("const v = document.querySelector('.sv-large video'); return v && !v.paused && v.currentTime > 0.55");
      const start = await p.ev("return document.querySelector('.sv-large video').currentTime;");
      assert.ok(start >= 0.5 - 0.01 && start < 2, `${size}: the movie plays from the shot in hand (${start} s)`);
      const seen = new Set();
      for (let k = 0; k < 11; k++) {
        const now2 = await p.ev("const v = document.querySelector('.sv-large video'); const t = document.querySelector('.sv-tile.chosen'); return { t: v.currentTime, paused: v.paused, i: t ? Number(t.dataset.i) : -1, name: document.querySelector('.sv-name').textContent, sentence: document.querySelector('.sv-sentence').textContent };");
        const on = far.findIndex((s) => part.from + now2.t >= s.film_in_s && part.from + now2.t < s.film_out_s);
        assert.ok(!now2.paused && Math.abs(now2.i - on) <= 1, `${size}: the movie plays on and the mark is on the shot on screen (${now2.i} at ${now2.t} s, ${on} on screen)`);
        const s = far[now2.i];
        assert.deepEqual([now2.name, now2.sentence], [s.what ?? `Shot ${now2.i + 1}`, s.why ?? (LOST_FAR.includes(now2.i) ? NOT_HELD : 'No reason recorded')], `${size}: shot ${now2.i + 1} read as the movie passes it`);
        if (LOST_FAR.includes(now2.i)) seen.add(now2.i);
        if (k === 3) await p.shot(`${sz}-16-not-held-playing`);
        await pause(300);
      }
      assert.ok(seen.size >= 2, `${size}: the movie played through shots whose clip cut0 does not hold (${[...seen].map((i) => i + 1)})`);
      assert.equal(await p.ev(largeJs), 'movie', `${size}: the movie in the large place all the while`);
      await p.key('space');
      await good('the movie through such shots');
      await p.close();

      // Faces first, of the first film: a title and black have no picture either, and no clip that
      // could be in cut0 or not: they are not counted and nothing of the kind is said of them.
      const q = await open(chrome, `${d.url}shots-test.html#market-b`, { width: w, height: hgt });
      await q.wait("return document.querySelectorAll('.sv-tile img').length >= 8");
      await pause(600);
      const faces = shots['version=market-b'];
      const top = (await q.ev(topJs)).text;
      assert.ok([`Market morning Faces first, 10 shots, ${lengthOf(faces)}`, `Faces first, 10 shots, ${lengthOf(faces)}`].includes(top), `${size}: a title and black are not counted as not in cut0 (${top})`);
      assert.deepEqual((await q.ev(holesJs)).map((x) => [x.i, x.empty, x.name]), [[1, true, null], [6, true, null]], `${size}: they are the empty picture, named by their time alone`);
      for (let k = 0; k < 2; k++) await q.key('right');
      const title = await q.ev(wordsJs);
      assert.deepEqual([title.name, title.sentence, title.facts.Clip ?? null], ['Title over the square', 'No reason recorded', null], `${size}: a title in hand says nothing of cut0`);
      assert.deepEqual(q.errors, [], `${size}: no page errors`);
      await q.close();
    }
    assert.deepEqual(d.refusedStills, [], 'every still asked as the daemon takes it');
  } finally {
    await chrome.close?.();
    await d.close();
  }
});
