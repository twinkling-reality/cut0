// The shape of the film over its parts in Story (src/board/film-shape.js, cut-story.js), in headless Chrome: what is drawn and
// said before it plays, whose word each thing is, what a press plays, how low it is as it plays, and a film without one.
// What is read is made up here; how it is measured is in film-shape-read.test.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { severalFilms } from './films-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { tempDir } from './temp-folder.mjs';
import { measuredOf, nameIn, restOf, toldOf, writtenBy } from '../src/board/film-shape.js';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
let chrome = null;
let clip = null;
after(() => chrome?.close());

// A film of 28 s in six parts of real sizes: a sentence of about a hundred and ten letters each, and one of which nobody said
// anything. What stands of each before the film plays is after it.
const LINES = [
  ['A girl who lives alone on a hill finds a red boat in the grass, a whole day away from the sea, with a hole in it.', 'A girl who lives alone on a hill finds a red boat in the grass, a whole day away from the sea'],
  [null],
  ['The boat needs a sail, but the town has none that it would sell her, and the one who could sew it has not spoken to her.', 'The boat needs a sail'],
  ['A day of grass between the town and the sea, until the wind turns round, and with it everything that she had planned to do.', 'A day of grass between the town and the sea'],
  ['She mends it where the water begins and sails it out past the last of the rocks that anybody in the town has a name for.', /^She mends it where .*[a-z]\u2026$/],
  ['Fire on the beach.', 'Fire on the beach.'],
];
const LINE = LINES[2][0];
const LONG_TOLD = 'The first whole cut: she finds it, carries it, mends it and sails it.';
const PARTS = ['The hills', 'The path', 'The market', 'The plain', 'The coast', 'Night'].map((name, i) => ({ name, start_s: i * 4, end_s: i === 5 ? 28 : i * 4 + 4, role: i === 1 ? null : 'What it is', line: LINES[i][0], by: i === 1 ? undefined : i === 4 ? 'owner' : 'agent' }));
const SHOTS = PARTS.flatMap((p) => [0, 1].map((k) => ({ part: p.name, in_s: p.start_s + ((p.end_s - p.start_s) / 2) * k, out_s: p.start_s + ((p.end_s - p.start_s) / 2) * (k + 1) }))).map((s, i) => ({ index: i + 1, ...s }));
const SHAPE = {
  step_s: 0.5, duration_s: 28, line: Array.from({ length: 57 }, (_, i) => Math.round(100 * (i < 24 ? i / 30 : i < 32 ? 0.1 : i < 44 ? (i - 30) / 14 : 0.2)) / 100),
  highest: { at_s: 19, from_s: 18.5, to_s: 19.5, by: ['cuts', 'moves', 'loud'], most: ['cuts', 'loud'], numbers: { shot_s: 1.8, moves_times: 3, over_mid_db: 8 }, said: 'shots of 1.8 s, 8 dB louder than most of it', against: { song: 'Lamps', plays: true, biggest: { from_s: 18, to_s: 23 }, apart_s: 0 } },
  builds: [], rests: [], turns: [], why: null,
  songs: [{ asset: 'a1', name: 'slow-harbour', from_s: 16, to_s: 28, sections: [{ from_s: 16, to_s: 18, level_db: -20 }, { from_s: 18, to_s: 23, level_db: -8 }, { from_s: 23, to_s: 28, level_db: null }], marks: [], biggest: { from_s: 18, to_s: 23 }, under_talk_s: 0 }],
  talk: [], parts: PARTS.map((p) => ({ name: p.name, from_s: p.start_s, to_s: p.end_s })),
  nothing_new: [{ from_s: 12, to_s: 15.5, long_s: 3.5, shots: 11, shot_s: 0.3, said: 'all at one place, nobody in it', same: { place: true, places: [], nobody: true, people: 0, people_named: [], song: false } }], twice: { moments: [], close: [] }, back: [],
  set_ups: [{ text: 'The hole in the boat', how: 'closed', at_s: 3, back_s: 17, state: 'paid', was: {} }, { text: 'The storm behind the hills', at_s: 5, back_s: null, state: 'open', was: {} }, { text: 'The torn map', how: 'whole', at_s: 9, back_s: null, state: 'lost', was: { cut: 'cut-0' } }],
  set_ups_given: 'cut-1',
  said: ['Nothing new for 4 seconds.'],
};
const quiet = { premise: 'What it is about, in one sentence.', shape: SHAPE };
// The songs of a real film: many, short and long, two that play over each other for a moment, one of a moment, with the names
// that their files have. In shares of its length.
const SONGS = [[0, 0.056], [0.049, 0.183], [0.349, 0.414], [0.636, 0.691], [0.702, 0.721], [0.721, 0.739], [0.825, 0.83]].map(([a, b], k) => ({
  asset: `s${k}`, name: ['slow-harbour-in-the-morning-instrumental-final', 'first-light-on-the-water-instrumental-v2-master', 'a-long-way-up-the-hill-with-strings-and-piano-mix'][k % 3], from_s: a * 28, to_s: b * 28,
  sections: [], marks: [], biggest: null, under_talk_s: 0,
}));
async function onFilm(use, { film = quiet, size = [1440, 900], mobile = false } = {}) {
  chrome ??= await launchChrome();
  if (!clip) {
    clip = path.join(tempDir('cut0-film-shape-'), 'clip.mp4');
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=24:d=30', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '12', '-pix_fmt', 'yuv420p', clip]);
  }
  const url = '/media/fixture/clip.mp4';
  const said = film.nothing ? { premise: null, written_with: null, parts: PARTS.map((p) => ({ ...p, role: null, line: null, by: undefined })) } : { premise: film.premise, premise_by: film.premise ? 'agent' : undefined, parts: PARTS };
  const films = severalFilms({ n: 1 });
  const d = await serveReal(films.story, { clip, answers: { ...films.answers,
    '/api/board/film-cut': () => ({ project: 'f1', newest: 'cut-1', cuts: [{ name: 'cut-1', told: LONG_TOLD, date: null, newest: true, changed: { first: true, shots: 0, parts: [] }, picture: null }], cut: { name: 'cut-1', told: LONG_TOLD, date: null, duration_s: 28, video_url: url, small_url: url, parts: PARTS.map(({ name, start_s, end_s }) => ({ name, start_s, end_s })), shots: SHOTS.map((s) => ({ ...s, kind: 'pic', media: 'a.mp4', asset: null, src_in_s: null, src_out_s: null, picture: null })), said: [], kept: [], lost: [] } }),
    '/api/board/film-cut/shot': () => ({ why: null }),
    '/api/board/film-cut/versions': () => ({ project: 'f1', name: 'cut-1', parts: [] }),
    '/api/board/film-cut/story': () => ({ project: 'f1', name: 'cut-1', written_with: 'cut-1', ...said, shots: SHOTS.map((s) => ({ ...s, why: null, techniques: [] })), techniques: [], ...(film.soon ? { shape: film.soon } : {}) }),
    ...(film.shape ? { '/api/board/film-cut/shape': async (q) => { await film.after; return { project: 'f1', name: q.get('name'), ...film.shape }; } } : {}),
  } });
  const p = await openPage(chrome, d.url, { width: size[0], height: size[1], pictures: false });
  const q = {
    ...p,
    at: () => p.ev("return document.querySelector('.cut video').currentTime"),
    plays: () => p.ev("return !document.querySelector('.cut video').paused"),
    words: (sel) => p.ev(`return [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`),
    until: (js) => p.wait(`return ${js}`),
    // A press on the drawing, at so much of its width.
    press: (share) => p.ev(`const el = document.querySelector('.shape'); const b = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: b.left + b.width * ${share}, clientY: b.top + 30 }))`),
  };
  try {
    if (mobile) await p.tab.send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile });
    await q.until("document.querySelectorAll('.cut-part').length && document.querySelector('.cut video').readyState >= 2");
    await use(q);
    assert.deepEqual(p.errors, []);
  } finally { await p.close(); await d.close(); }
}

test('what was measured is said in everyday words, and only as much as was measured', () => {
  const none = (same, more = {}) => measuredOf({ nothing_new: [{ same: { people_named: [], ...same }, shots: 7, shot_s: 4, ...more }] }, 'none');
  assert.equal(none({ place: true, places: [], nobody: true }), 'One place, nobody in it, seven shots of about the same length.');
  assert.equal(none({ place: true, places: ['the harbour'], people: 2, people_named: ['Ana', 'Bo'], song: true }), 'All at the harbour, only Ana and Bo, the song the same, seven shots of about the same length.');
  assert.equal(none({ place: false, people: 1 }, { shot_s: null, twice: 1 }), 'Nobody new, seven shots, two of them nearly alike.');
  const top = (x) => measuredOf({ highest: { by: [], ...x } }, 'top');
  assert.equal(top({ by: ['cuts', 'moves', 'loud'], most: ['cuts', 'moves', 'loud'], against: { biggest: { from_s: 1, to_s: 2 }, apart_s: 0 } }), 'The fastest cutting, the most movement, and the song at its loudest.');
  assert.equal(top({ by: ['cuts', 'loud'], most: ['loud'], against: null }), 'Fast cutting and the loudest sound.', 'not the fastest, where another place is faster');
  assert.equal(top({ by: ['cuts', 'moves'], most: ['cuts'], against: { biggest: { from_s: 1, to_s: 2 }, apart_s: 12.4 } }), 'The fastest cutting, much movement, and the song at its loudest twelve seconds later.');
});

test('a sentence that is too long ends where it still says something whole', () => {
  const upTo = (n) => (t) => t.length <= n;
  assert.equal(restOf('The boat needs a sail; the town, a reason to sew one. So she waits.', upTo(52)), 'The boat needs a sail; the town, a reason to sew one');
  assert.equal(restOf('The boat needs a sail; the town, a reason to sew one. So she waits.', upTo(40)), 'The boat needs a sail; the town');
  for (const turn of ['but', 'unless', 'except', 'until']) assert.equal(restOf(`The boat is ready, ${turn} nobody comes for it, and it rains.`, upTo(50)), 'The boat is ready', turn);
  assert.equal(restOf('But nobody comes for her, and it rains all day.', upTo(30)), null, 'it is where the sentence turns, though it is the first');
  assert.equal(restOf('Then, after a night on the water with nobody else there, morning.', upTo(30)), null, 'a word or two says nothing');
  assert.equal(restOf('It is 1,200 steps from the town to the sea and she counts them.', upTo(30)), null, 'a comma in a number is none');
});

test('the name of a song is as many whole words of it as fit', () => {
  const upTo = (n) => (t) => t.length <= n;
  const long = 'First light on the water instrumental version two final';
  assert.equal(nameIn(long, upTo(60)), long);
  assert.equal(nameIn(long, upTo(22)), 'First light', 'and does not end on a small word');
  assert.equal(nameIn(long, upTo(4)), null);
});

test('what is set up is one line: the thing, then when', () => {
  const r = { parts: [{ from_s: 0, to_s: 10 }, { from_s: 10, to_s: 20 }], set_ups: [{ text: 'The hole in the boat.', how: 'closed', at_s: 2, back_s: 12, state: 'paid' }, { text: 'The lamp', at_s: 3, back_s: 1, state: 'turned' }, { text: 'The letter', how: 'read', at_s: null, back_s: 15, state: 'unset' }, { text: 'The map', at_s: 4, back_s: null, state: 'lost', was: { cut: 'cut-3' } }, { text: 'The storm', at_s: 5, back_s: null, state: 'open' }] };
  const said = (k) => toldOf(r, k).map((x) => `${x.text}${x.when ?? ''}${x.more ?? ''}`.replace(/\u00a0/g, ' '));
  assert.deepEqual(said(0), ['The hole in the boat, closed at 0:12.', 'The lamp, back at 0:01, before it is first there.', 'The map, back in cut 3 and not in this one.', 'The storm never comes back.']);
  assert.deepEqual(said(1), ['The letter, read at 0:15, and not there before it in this cut.']);
  assert.deepEqual(toldOf(r, 0).map((x) => x.news), [false, true, true, true]);
});

test('the foot says whose word the list is, and names a cut only where all of it was written with one', () => {
  const by = (...list) => list.map((b, i) => ({ name: `P${i}`, line: b && 'x', by: b }));
  const sets = { set_ups: [{ was: {} }], set_ups_given: 'cut-4' };
  assert.equal(writtenBy({ parts: by('agent', null), written_with: 'cut-4' }, sets), 'Your agent wrote this with cut 4.');
  assert.equal(writtenBy({ parts: by('agent'), written_with: 'cut-3' }, sets), 'Your agent wrote this.');
  assert.equal(writtenBy({ parts: by('agent'), written_with: null }, null), 'Your agent wrote this.');
  assert.equal(writtenBy({ premise: 'x', premise_by: 'owner', parts: by('owner', 'agent'), written_with: 'cut-3' }, null), 'The first sentence and P0 are yours. Your agent wrote the rest with cut 3.');
  assert.equal(writtenBy({ parts: by('owner', 'owner', 'owner', 'agent'), written_with: 'cut-3' }, null), 'You and your agent wrote this.');
  assert.equal(writtenBy({ parts: by('owner', null) }, null), 'You wrote this.');
  assert.equal(writtenBy({ parts: by(null, null) }, null), null);
});

test('the shape of the film stands over its parts, and the place of a thing says whose word it is', { skip, timeout: 240000 }, async (t) => {
  const told = (p, name) => p.words(`[data-story="${name}"] .story-told`);
  const again = async (p) => { await p.key('Space', 0); await p.ev("document.querySelector('[data-tab=story]').click()"); await p.until("!!document.querySelector('.story.whole')"); };

  await t.test('before it plays: what was measured is drawn, and a part is its name and its sentence', async () => {
    await onFilm(async (p) => {
      await p.until("!!document.querySelector('.shape')");
      assert.deepEqual(await p.words('.shape-word'), ['Nothing new for 0:04', 'Peak']);
      assert.deepEqual(await p.words('.shape-song'), ['Slow harbour'], 'a file name is written as a name');
      assert.equal(await p.ev("return document.querySelectorAll('.shape-back path').length"), 0, 'no arc that nobody can tell the ends of');
      // Of what is set up only what is news: it never comes back, or this cut lost it.
      assert.deepEqual(await Promise.all(PARTS.map((x) => told(p, x.name))), [[], ['The storm behind the hills never comes back.'], ['The torn map, whole in cut-0 and not in this one.'].map((x) => x.replace('cut-0', 'cut 0')), [], [], []]);
      assert.equal(await p.ev("return document.querySelectorAll('.story-role').length"), 0);
      // Two lines at the most, and each says something whole: up to a comma, never to where it turns round, and with dots only
      // where it has no such place.
      const lines = await p.ev("return [...document.querySelectorAll('.story-line')].map((e) => [e.innerText, Math.round(e.clientHeight / 18), e.scrollHeight <= e.clientHeight + 1])");
      const said = LINES.filter(([line]) => line);
      assert.equal(lines.length, said.length);
      lines.forEach(([text, n, fits], i) => { assert.ok(n <= 2 && fits, `${n} lines: ${text}`); if (said[i][1] instanceof RegExp) assert.match(text, said[i][1]); else assert.equal(text, said[i][1]); });
      assert.deepEqual(await p.words('.story-by'), ['The coast is yours. Your agent wrote the rest with cut 1.']);
      // What it is about, the drawing, and one press for each part.
      assert.equal(await p.ev("return document.querySelectorAll('.story button').length"), 8);
      // Three looks in the list, and all of it in view.
      const looks = await p.ev("const seen = new Set(); for (const e of document.querySelectorAll('.story-part *, .story-by')) { if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue; const s = getComputedStyle(e); seen.add([s.fontSize, s.fontWeight, s.color].join(' ')); } return [...seen]");
      assert.ok(looks.length <= 3, looks.join('; '));
      assert.deepEqual(await p.ev("const s = document.querySelector('.story'); return [s.scrollHeight <= s.clientHeight + 1, s.scrollWidth <= s.clientWidth]"), [true, true]);
      const word = await p.ev("const [a, b] = [...document.querySelectorAll('.shape-word')].map((e) => e.getBoundingClientRect()); const s = document.querySelector('.story').getBoundingClientRect(); return [a.right < b.left, a.left >= s.left, b.right <= s.right, a.top === b.top]");
      assert.deepEqual(word, [true, true, true, true], 'the two words stand beside each other');
    });
  });

  await t.test('a press plays from there, and the part it is in says what it sets up', async () => {
    await onFilm(async (p) => {
      await p.until("!!document.querySelector('.shape')");
      await p.press(0.1);
      await p.until("document.querySelector('.cut video').currentTime > 2.8 && !!document.querySelector('.shape.low.begun')");
      assert.deepEqual([await p.words('[data-story="The hills"] .story-line'), await told(p, 'The hills'), await told(p, 'The path')], [[LINES[0][0]], ['The hole in the boat, closed at 0:17.'], []]);
      assert.deepEqual(await p.words('.story-role'), [], 'a part that has its sentence has no second name');
      assert.deepEqual(await p.ev("return [getComputedStyle(document.querySelector('.shape-songs')).display, document.querySelectorAll('.shape-back path').length, document.querySelectorAll('.story-by').length]"), ['none', 1, 0]);
      await p.ev("document.querySelector('.story-when').click()");
      await p.until("document.querySelector('.cut video').currentTime >= 16 && document.querySelector('.cut video').currentTime < 18.5");
      assert.equal(await p.ev("return document.querySelectorAll('.shape-back path').length"), 0, 'only of the part that is open');
      await again(p);
      // On what never comes back it is where it is set up, and on what a part is for it is the part.
      await p.ev("document.querySelector('[data-story=\"The path\"] .story-told').click()");
      await p.until("document.querySelector('.cut video').currentTime >= 4 && document.querySelector('.cut video').currentTime < 7");
      await again(p);
      await p.ev("document.querySelector('[data-story=\"The market\"] .story-line').click()");
      await p.until("document.querySelector('.cut video').currentTime >= 8 && document.querySelector('.cut video').currentTime < 8.2 && !!document.querySelector('.story-part.now')");
      assert.deepEqual([await p.plays(), await p.words('.story-part.now .story-line')], [false, [LINE]], 'it goes there and opens it');
    });
  });

  await t.test('a press on one of the two words plays it and says in a sentence what was measured, until it is past', async () => {
    await onFilm(async (p) => {
      await p.until("!!document.querySelector('.shape')");
      await p.ev("document.querySelector('.shape-none').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 9999 }))");
      await p.until("document.querySelector('.cut video').currentTime >= 12 && document.querySelector('.cut video').currentTime < 14");
      assert.deepEqual(await p.words('.shape-says'), ['One place, nobody in it, eleven shots of about the same length.']);
      await p.until("document.querySelector('.cut video').currentTime > 16.1");
      assert.deepEqual(await p.words('.shape-says'), []);
      await again(p);
      await p.ev("document.querySelector('.shape-top').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 0 }))");
      await p.until("document.querySelector('.cut video').currentTime >= 16 && document.querySelector('.cut video').currentTime < 19");
      assert.deepEqual(await p.words('.shape-says'), ['The fastest cutting, much movement, and the song at its loudest.']);
      // Pressed inside the stretch it is the stretch; anywhere else nothing more is said.
      await p.press(0.5);
      await p.until("document.querySelector('.cut video').currentTime >= 12 && document.querySelector('.cut video').currentTime < 14");
      assert.equal((await p.words('.shape-says')).length, 1);
      await p.press(0.9);
      await p.until("document.querySelector('.cut video').currentTime > 25");
      assert.deepEqual(await p.words('.shape-says'), []);
    });
  });

  await t.test('a film of which nobody said anything has its shape, and one without a shape has its story as it was', async () => {
    await onFilm(async (p) => {
      await p.until("!!document.querySelector('.shape')");
      assert.deepEqual(await p.words('.cut-title'), ['Story Notes']);
      assert.deepEqual([(await p.words('.story-part')).length, await p.words('.story-by')], [6, []]);
    }, { film: { nothing: true, shape: { ...SHAPE, set_ups: [], highest: null, nothing_new: [], songs: [] } } });
    for (const film of [{ premise: null }, { premise: null, shape: { ...SHAPE, line: [], set_ups: [] } }]) {
      await onFilm(async (p) => {
        await p.until("document.querySelectorAll('.story-part').length === 6");
        await pause(400);
        assert.equal(await p.ev("return !!document.querySelector('.shape')"), false);
        assert.equal(await p.ev("return document.querySelectorAll('.story button').length"), 7);
      }, { film });
    }
  });

  await t.test('until it is there the list says what it will say, and nothing moves when it comes', async () => {
    let come = null;
    const { songs, set_ups, set_ups_given } = SHAPE;
    const film = { ...quiet, soon: { duration_s: 28, songs, set_ups, set_ups_given }, after: new Promise((go) => { come = go; }) };
    const where = "return [...document.querySelectorAll('.story-part, .story-line, .story-told, .story-by')].map((e) => [e.className, e.innerText, Math.round(e.getBoundingClientRect().top * 10) / 10])";
    await onFilm(async (p) => {
      await p.until("document.querySelectorAll('.story-part').length === 6 && !!document.querySelector('.shape.wait')");
      await pause(300);
      const before = await p.ev(where);
      assert.deepEqual(await told(p, 'The path'), ['The storm behind the hills never comes back.']);
      assert.equal(await p.ev("return document.querySelectorAll('button.shape').length"), 0);
      come();
      await p.until("!!document.querySelector('button.shape')");
      await pause(300);
      assert.deepEqual(await p.ev(where), before);
    }, { film });
  });

  await t.test('where cut0 knows no shot nothing is drawn, and two minutes of credits make no hill', async () => {
    const line = SHAPE.line.map((v, i) => (i * 0.5 > 25 ? null : v));
    await onFilm(async (p) => {
      await p.until("!!document.querySelector('.shape')");
      const right = await p.ev("const b = document.querySelector('.shape-hill').getBoundingClientRect(); return Math.max(...[...document.querySelectorAll('.shape-part')].map((e) => (e.getBoundingClientRect().right - b.left) / b.width))");
      assert.ok(Math.abs(right - 25 / 28) < 0.01, `the hill ends at ${right}`);
      assert.equal(await p.ev("return document.querySelectorAll('.shape-dull').length"), 0);
    }, { film: { ...quiet, shape: { ...SHAPE, line, nothing_new: [], unseen: [{ from_s: 25, to_s: 28 }] } } });
  });

  await t.test('of many songs each has its bar, and only those a name that have room for one', async () => {
    const rects = (p) => p.ev("const w = document.querySelector('.shape').getBoundingClientRect(); return [...document.querySelectorAll('.shape-titles > .shape-song')].filter((e) => !e.hidden).map((e) => { const r = e.getBoundingClientRect(); return [e.innerText.trim(), r.left - w.left, r.right - w.left, w.width]; })");
    for (const [size, mobile] of [[[1440, 900], false], [[390, 844], true]]) {
      await onFilm(async (p) => {
        await p.until("!!document.querySelector('.shape-titles > .shape-song:not([hidden])')");
        assert.equal(await p.ev("return document.querySelectorAll('.shape-bar').length"), SONGS.length);
        const rest = await rects(p);
        assert.ok(rest.length >= 2 && rest.length < SONGS.length, JSON.stringify(rest));
        rest.forEach(([name, a, b, wide], i) => { assert.ok(a >= 0 && b <= wide + 0.5 && (!i || a >= rest[i - 1][2]), JSON.stringify(rest)); assert.match(name, /^(Slow harbour|First light|A long way)/); assert.doesNotMatch(name, /\u2026| (in|on|the|with|and)$/); });
        // No two bars lie on each other, and a song of a moment is seen.
        const bars = await p.ev("return [...document.querySelectorAll('.shape-bar')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.top]; })");
        bars.forEach(([a, b, top], i) => { assert.ok(b - a >= 2.5 && top === bars[0][2] && (!i || a >= bars[i - 1][1] - 2.1), JSON.stringify(bars)); });
        // A pointer on a bar says its whole name for as long as it is there.
        if (!mobile) {
          const names = () => p.ev("return [...document.querySelectorAll('.shape-titles > .shape-song')].filter((e) => !e.hidden).map((e) => e.innerText.trim())");
          const [x, y] = await p.ev("const r = document.querySelectorAll('.shape-bar')[3].getBoundingClientRect(); return [r.left + r.width / 2, r.top + 2]");
          await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
          await pause(100);
          assert.deepEqual(await names(), ['Slow harbour in the morning instrumental final']);
          await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: y + 200 });
          await pause(100);
          assert.deepEqual(await names(), rest.map(([name]) => name));
        }
        // A press on a bar says its whole name, and plays nothing; a press there again plays.
        const on = (k) => p.ev(`const el = document.querySelectorAll('.shape-bar')[${k}]; const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: r.left + r.width / 2, clientY: r.top + 2 }))`);
        await on(4);
        const [one, ...more] = await rects(p);
        assert.deepEqual([more, one[0]], [[], 'First light on the water instrumental v2 master']);
        assert.ok(one[1] >= 0 && one[2] <= one[3] + 0.5, JSON.stringify(one));
        assert.equal(await p.at(), 0);
        await on(4);
        await p.until("document.querySelector('.cut video').currentTime > 19");
      }, { size, mobile, film: { ...quiet, shape: { ...SHAPE, songs: SONGS } } });
    }
    // Two that play over each other for long are on two lines.
    await onFilm(async (p) => {
      await p.until("!!document.querySelector('.shape')");
      assert.equal(await p.ev("return new Set([...document.querySelectorAll('.shape-bar')].map((e) => e.getBoundingClientRect().top)).size"), 2);
    }, { film: { ...quiet, shape: { ...SHAPE, songs: [{ ...SONGS[0], from_s: 0, to_s: 12 }, { ...SONGS[1], from_s: 8, to_s: 20 }] } } });
  });

  await t.test('on a phone it is as wide as the page and nothing hangs over', async () => {
    await onFilm(async (p) => {
      await p.until("!!document.querySelector('.shape')");
      assert.deepEqual(await p.ev("const b = document.querySelector('.shape').getBoundingClientRect(); return [document.documentElement.scrollWidth <= innerWidth, b.width > 320, [...document.querySelectorAll('.shape-word, .shape-song')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }), [...document.querySelectorAll('.story-line')].every((e) => e.clientHeight <= 37)]"), [true, true, true, true]);
      // What this cut is stands whole on a line of its own under its name, and stays when it plays, so that the picture does.
      const head = () => p.ev("const [a, b, c, v] = ['.cut-name', '.cut-told', '.cut-clock', '.cut video'].map((s) => document.querySelector(s).getBoundingClientRect()); const told = document.querySelector('.cut-told'); return [told.innerText, told.scrollWidth <= told.clientWidth && told.scrollHeight <= told.clientHeight + 1, b.top >= a.bottom - 6, Math.abs(a.top + a.height / 2 - c.top - c.height / 2) < 2, Math.round(v.top)]");
      const before = await head();
      assert.deepEqual(before.slice(0, 4), [LONG_TOLD, true, true, true]);
      await p.ev("const v = document.querySelector('.cut video'); v.muted = true; v.currentTime = 9; await v.play().catch(() => {}); v.pause()");
      await pause(400);
      assert.deepEqual(await head(), before);
    }, { size: [390, 844], mobile: true });
  });
});
