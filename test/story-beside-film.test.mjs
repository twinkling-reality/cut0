// The story beside the film at its edges (src/board/cut-story.js, cut.js), on a made-up cut in headless Chrome: what
// stays when another cut or version plays, a page drawn again while he reads, films of one name twice or of many parts,
// full screen, a phone and the keys. How it goes from beginning to end is in film-story-page.test.mjs.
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

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
let chrome = null;
let clip = null;
after(() => chrome?.close());

// A film of 12 s in two cuts: three parts, four shots. `lays` are its parts as [name, their shots' lengths].
const LAYS = [['Morning', [2]], ['The lake', [3, 2]], ['Evening', [5]]];
const WHY = { 1: 'Nobody is awake yet.', 2: 'Wide, before anything moves.', 4: 'It ends where it began.' };
const HOLD = { id: 'hold', label: 'Hold', what: 'It stays longer.', effect: 'Time to look.', places: [{ shot: 2, at_s: 2.8, from_s: 2.2, to_s: 3.2, line: null }] };
function made({ lays = LAYS, why = WHY, techniques = [HOLD] }) {
  const parts = [];
  const shots = [];
  let t = 0;
  for (const [name, lengths] of lays) {
    const start_s = t;
    for (const l of lengths) { shots.push({ index: shots.length + 1, part: name, kind: 'pic', media: 'a.mp4', asset: null, in_s: t, out_s: t + l, src_in_s: null, src_out_s: null, picture: null }); t += l; }
    parts.push({ name, start_s, end_s: t });
  }
  const url = '/media/fixture/clip.mp4';
  const cuts = ['cut-2', 'cut-1'].map((name) => ({ name, told: 'All of it.', date: null, newest: name === 'cut-2', changed: { first: false, shots: 0, parts: [] }, picture: null }));
  return {
    '/api/board/film-cut': (q) => ({ project: 'f1', newest: 'cut-2', cuts, cut: { name: q.get('name') ?? 'cut-2', told: 'All of it.', date: null, duration_s: t, video_url: url, small_url: url, parts, shots, said: [], kept: [], lost: [] } }),
    '/api/board/film-cut/shot': () => ({ why: null }),
    // Each part was otherwise in the cut before: that one plays in its place from the same file.
    '/api/board/film-cut/versions': (q) => ({ project: 'f1', name: q.get('name'), parts: parts.map((p) => ({ name: p.name, made: [], cuts: [q.get('name')], others: [{ id: `cut:${p.name} before`, cuts: ['cut-1'], made: [], date: null, duration_s: p.end_s - p.start_s, play: { cut: 'cut-1', from_s: p.start_s, to_s: p.end_s, url, small_url: url }, shots: 1,
      against: { shots: 0, duration_s: 0, new: 1, gone: 1, moved: 0, trimmed: 0, same_pictures: false, music: null, sound: null }, picture: null, wanted: null, said: [] }] })) }),
    // The cut before says nothing of itself.
    '/api/board/film-cut/story': (q) => ({
      project: 'f1', name: q.get('name'), premise: null, parts: parts.map((p) => ({ ...p, role: null, line: q.get('name') === 'cut-2' ? `What ${p.name} is for.` : null })),
      shots: shots.map((s) => ({ index: s.index, part: s.part, in_s: s.in_s, out_s: s.out_s, why: q.get('name') === 'cut-2' ? why[s.index] ?? null : null, techniques: techniques.filter((x) => x.places.some((p) => p.shot === s.index)).map((x) => x.id) })),
      techniques: q.get('name') === 'cut-2' ? techniques.map((x) => ({ ...x, count: x.places.length })) : [],
    }),
  };
}
// `late`: how long the story of a cut takes to be read, in ms, from when the page asks.
async function onCut(film, use, { size = [1280, 800], mobile = false, late = 0 } = {}) {
  chrome ??= await launchChrome();
  if (!clip) {
    clip = path.join(tempDir('cut0-story-edges-'), 'clip.mp4');
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=24:d=30', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '12', '-pix_fmt', 'yuv420p', clip]);
  }
  const films = severalFilms({ n: 1 });
  const d = await serveReal(films.story, { clip, answers: { ...films.answers, ...made(film), ...film.answers } });
  const p = await openPage(chrome, d.url, { width: size[0], height: size[1], pictures: false, clock: `window.late = ${late}; window.asked = []; { const f = window.fetch; window.fetch = async (u, how) => { window.asked.push(String(u)); if (String(u).includes('/film-cut/story')) await new Promise((r) => setTimeout(r, window.late)); return f(u, how); }; }` });
  const q = {
    ...p,
    acts: d.acts, say: d.say,
    at: () => p.ev("return document.querySelector('.cut video').currentTime"),
    words: (sel) => p.ev(`return [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`),
    until: (js) => p.wait(`return ${js}`),
    click: (sel) => p.ev(`document.querySelector(${JSON.stringify(sel)}).click()`),
    full: async () => { await p.tab.send('Runtime.evaluate', { expression: "document.querySelector('.cut-player').requestFullscreen()", userGesture: true, awaitPromise: true }); await q.until("document.querySelector('.cut-player.full')"); },
  };
  try {
    if (mobile) await p.tab.send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile });
    await q.until("document.querySelectorAll('.cut-part').length && document.querySelector('.cut video').readyState >= 2");
    if (!late) await q.until("document.querySelectorAll('.story-part').length && document.querySelector('[data-tab=versions]')");
    await use(q);
    assert.deepEqual(p.errors, []);
  } finally { await p.close(); await d.close(); }
}
const PAUSED = "document.querySelector('.cut video').paused";
const NAMED = "document.querySelector('.cut-named.on')?.dataset.id";

// What an agent does with what is said here is said over the field for as long as it is so, in the same words at both sizes.
test('what became of a sentence and of a choice', { skip, timeout: 120000 }, async (t) => {
  for (const [size, mobile] of [[[1440, 900], false], [[390, 844], true]]) {
    await t.test(`at ${size.join(' by ')}`, async () => {
      const agent = { there: true, heard: [] };
      const lake = { making: [], tries: [], ref: 't9' };
      const base = made({});
      const against = { shots: 0, duration_s: 0, new: 0, gone: 0, moved: 0, trimmed: 0, same_pictures: true, music: null, music_db: -6, sound: true };
      const calmer = { id: 'made:b8', cuts: [], made: ['b8'], called: 'calmer', tried: true, why: 'The song steps back.', asked: 'make it calmer', first: '2026-01-02T00:00:00.000Z', date: null, duration_s: 5, shots: 2, play: { cut: 'cut-1', from_s: 2, to_s: 7, url: '/media/fixture/clip.mp4', small_url: '/media/fixture/clip.mp4' }, from: { id: 'film', against }, against, picture: null, wanted: null, said: [] };
      const answers = {
        '/api/board/film-cut/agent': () => agent,
        '/api/owner/finish': () => ({ ok: true, ref: lake.ref }),
        '/api/board/film-cut/versions': (q) => { const x = base['/api/board/film-cut/versions'](q); x.parts = x.parts.map((p) => (p.name === 'The lake' ? { ...p, own: { duration_s: 5, shots: 2 }, others: [...lake.tries, ...p.others], making: lake.making } : p)); return x; },
      };
      await onCut({ answers }, async (p) => {
        let mark = 0;
        const changed = () => p.say('work_folders', { on: 1, versions: 1, mark: `m${++mark}`, newest: [], problem_list: [] });
        const line = (text) => p.until(`document.querySelector('.cut-chose')?.innerText.trim() === ${JSON.stringify(text)}`);
        const said = async (text) => { await p.ev("document.querySelector('.cut-field').focus()"); await p.tab.send('Input.insertText', { text }); await p.click('.cut-send'); };
        changed(); // as cut0 says it when a page comes: that one is what it has read already
        await p.key('Right');
        await p.click('[data-tab=versions]');
        await said('make it calmer');
        await line('Sent to your agent.');
        assert.equal(await p.ev("return document.querySelector('.cut-field').value"), '');
        agent.heard = ['t9'];
        await line('Your agent has it.');
        lake.making = [{ name: 'calmer', why: calmer.why, asked: 'make it calmer', from: 'film', since: '2026-01-02T00:00:00.000Z' }];
        changed();
        await line('Your agent is making Calmer.');
        assert.deepEqual([(await p.words('.ver-head'))[0], await p.ev("return document.querySelectorAll('.ver.making button').length")], ['Calmer Being made', 0], 'the newest, and nothing to press on it yet');
        Object.assign(lake, { making: [], tries: [calmer] });
        changed();
        await line('Calmer is here');
        await p.click('.cut-chose');
        await p.until("document.querySelector('.cut-name').innerText === 'The lake, Calmer' && !document.querySelector('.cut-chose')");

        lake.ref = 't10';
        lake.tries = [{ ...calmer, wanted: 't10' }];
        await p.click('.ver.now .cut-choose');
        await line('Your agent takes Calmer in the next cut.');
        assert.match(p.acts.at(-1).text, /^Use The lake: calmer\.$/);
        assert.deepEqual((await p.words('.ver-head')).slice(0, 2), ['Calmer In the next cut', 'The second one In the film']);
        agent.heard = ['t9', 't10'];
        await line('Your agent has been told, and takes Calmer in the next cut.');
        lake.tries = [{ ...calmer, wanted: 't10', working: true }];
        changed();
        await line('Your agent is making the next cut, with Calmer.');
        lake.tries = [calmer];
        await p.click('.ver.now .cut-choose');
        await line('Your agent keeps the second one in the next cut.');
        // Nobody is there: that is said in its place.
        Object.assign(agent, { there: false, heard: [] });
        lake.ref = 't11';
        await said('and now quieter');
        await line('No chat is connected to this film, so nobody has heard this yet.');
        lake.tries = [{ ...calmer, wanted: 't12' }];
        await p.click('.ver.now .cut-choose');
        await line('No chat is connected to this film, so nobody takes Calmer yet.');
      }, { size, mobile });
    });
  }
});

test('the story beside the film, at its edges', { skip, timeout: 300000 }, async (t) => {
  await t.test('while the story of another cut is read, that of the cut before it is gone', async () => {
    await onCut({}, async (p) => {
      await p.key('Right');
      await p.key('Space', 0);
      await p.until(`${NAMED} === 'hold'`);
      await p.ev('window.late = 1500');
      await p.click('[data-act=cuts]');
      await p.click('[data-cut=cut-1] .cut-open');
      await p.until("document.querySelector('.cut-name').innerText === 'Cut 1'");
      assert.deepEqual([await p.words('.story-part'), await p.words('.cut-title'), await p.ev(`return ${NAMED}`)], [[], ['Versions Notes'], undefined]);
    });
  });

  await t.test('a version plays to its end, also where a place of a technique was being played before it', async () => {
    await onCut({}, async (p) => {
      await p.key('Right');
      await p.click('.story-named');
      await p.until("!document.querySelector('.cut video').paused && !!document.querySelector('.story-technique')");
      await p.key('Esc', 0);
      await p.key('Down', 0);
      await p.key('Down', 0);
      await p.until("document.querySelector('.cut-name').innerText.startsWith('The lake, the first') && document.querySelector('.cut video').currentTime > 3.6");
      assert.equal(await p.ev(`return ${PAUSED}`), false);
    });
  });

  await t.test('after a technique played over another version, the versions beside it are those of the part it is in', async () => {
    await onCut({ techniques: [{ ...HOLD, places: [{ shot: 1, at_s: 0.6, from_s: 0, to_s: 1, line: null }] }] }, async (p) => {
      await p.key('Space', 0);
      await p.until(`${NAMED} === 'hold'`);
      await p.key('Down', 0);
      await p.key('Down', 0);
      await p.until("document.querySelector('.cut-name').innerText.startsWith('Morning, the first')");
      await p.click('.cut-named');
      await p.until(`${PAUSED} && document.querySelector('.story-technique')`);
      await p.key('Esc');
      await p.key('Space', 0);
      await p.until("document.querySelector('.cut video').currentTime > 2.4");
      await p.click('[data-tab=versions]');
      assert.equal(await p.ev("return document.querySelector('.vers [data-version]:not([data-version=film])').dataset.version"), 'cut:The lake before');
    });
  });

  await t.test('a technique at the very start of the film is named there', async () => {
    await onCut({ techniques: [{ id: 'cold-open', label: 'Cold open', what: 'It starts at once.', effect: null, places: [{ shot: 1, at_s: 0, from_s: 0, to_s: 1.5, line: null }] }] }, async (p) => {
      await p.key('Space', 0);
      await p.until(`${NAMED} === 'cold-open'`);
      assert.ok(await p.at() < 1.5);
    });
  });

  await t.test('a technique that was read is not named again when the film is watched again', async () => {
    await onCut({}, async (p) => {
      await p.key('Space', 0);
      await p.until(`${NAMED} === 'hold'`);
      await p.key('Space', 0);
      await p.click('[data-story=Morning] .story-head');
      await p.until(`!${NAMED}`);
      await p.key('Space', 0);
      await p.until(`document.querySelector('.cut video').currentTime > ${HOLD.places[0].at_s + 0.5}`);
      assert.equal(await p.ev(`return ${NAMED} ?? null`), null);
    });
  });

  await t.test('the sentence of a technique was read only where it could be seen', async () => {
    const met = "window.asked.filter((u) => u === '/api/board/craft').length";
    const seen = "(() => { const r = document.querySelector('.story-what').getBoundingClientRect(); return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.story-named'); })()";
    for (const [size, mobile, there] of [[[1280, 800], false, true], [[390, 560], true, false]]) await onCut({}, async (p) => {
      await p.key('Right');
      await p.until("document.querySelector('.story-shot')?.dataset.shot === '2' && !!document.querySelector('.story-named .story-what')");
      assert.equal(await p.ev(`return ${seen}`), there);
      await new Promise((r) => setTimeout(r, 2700));
      await p.key('Right');
      await p.until("document.querySelector('.story-shot')?.dataset.shot !== '2'");
      assert.equal(await p.ev(`return ${met}`), there ? 1 : 0);
    }, { size, mobile });
  });

  await t.test('a sentence that stood too short to be read is said again at the next shot; read, its name is there only when the film stands still', async () => {
    const places = [1, 2, 3, 4].map((shot) => ({ shot, at_s: (shot - 1) * 1.6 + 0.1, from_s: 0, to_s: 1, line: null }));
    await onCut({ lays: [['Morning', [1.6, 1.6, 1.6, 1.6, 1.6]]], why: { 4: 'Still.' }, techniques: [{ ...HOLD, places }] }, async (p) => {
      await p.ev("window.said = []; window.did = []; const f = window.fetch; window.fetch = (u, how) => { if (String(u) === '/api/board/craft') window.did.push(JSON.parse(how.body).did); return f(u, how); }; setInterval(() => { const x = document.querySelector('.story-named'); const n = x && document.querySelector('.story-shot').dataset.shot + (x.classList.contains('met') ? '' : ' said'); if (n && window.said.at(-1) !== n) window.said.push(n); }, 30)");
      await p.key('Space', 0);
      await p.until("document.querySelector('.story-shot')?.dataset.shot === '4'");
      assert.deepEqual(await p.ev('return [window.said, window.did]'), [['1 said', '2 said'], ['named', 'met']]);
      await p.key('Space', 0);
      await p.until("window.said.at(-1) === '4'");
    });
  });

  await t.test('in full screen the next technique is named also after a press on the one before, whichever of the two is beside the film', async () => {
    const techniques = [HOLD, { id: 'fade', label: 'Fade', what: 'It goes dark.', effect: null, places: [{ shot: 3, at_s: 5.5, from_s: 5.2, to_s: 6, line: null }] }];
    for (const tab of ['story', 'comments']) {
      await onCut({ techniques }, async (p) => {
        await p.click(`[data-tab=${tab}]`);
        await p.full();
        await p.key('Right');
        await p.key('Space', 0);
        await p.until(`${NAMED} === 'hold'`);
        await p.click('.cut-named');
        await p.until(PAUSED);
        await p.key('Space', 0);
        await p.until(`${NAMED} === 'fade'`);
        await p.ev('document.exitFullscreen()');
      });
    }
  });

  await t.test('a reason opened to be read stays open when the page is drawn again, and the next one opens short', async () => {
    await onCut({ why: { ...WHY, 2: 'So that all of it is seen. '.repeat(60).trim() } }, async (p) => {
      const open = () => p.ev("return document.querySelector('.story-why').classList.contains('all')");
      await p.key('Right');
      await p.until("document.querySelector('.story-why')");
      await p.click('.story-why');
      await p.ev("dispatchEvent(new Event('resize'))");
      assert.equal(await open(), true);
      await p.click('.story-why');
      assert.equal(await open(), false);
      await p.click('.story-why');
      await p.key('Left');
      await p.key('Right');
      assert.equal(await open(), false);
    });
  });

  await t.test('a story read after he stopped on a shot opens at that shot', async () => {
    await onCut({}, async (p) => {
      await p.key('Right');
      await p.until("document.querySelectorAll('.story-part').length === 3");
      await pause(100);
      assert.deepEqual([await p.words('.story-part.now .story-name'), await p.words('.story-why')], [['The lake', 'Hold'], [WHY[2]]]);
    }, { late: 1200 });
  });

  await t.test('a press on Story shows every part also while the film plays, until the next part begins', async () => {
    await onCut({}, async (p) => {
      await p.key('Right');
      await p.key('Space', 0);
      await p.click('[data-tab=story]');
      await pause(400);
      assert.equal(await p.ev("return !!document.querySelector('.story.whole')"), true);
      await p.click('[data-tab=story]');
      assert.equal(await p.ev("return !!document.querySelector('.story.whole')"), false);
      await p.click('[data-tab=story]');
      await p.until("document.querySelector('.story-part.now')?.dataset.story === 'Evening'");
      // Stopped, a step to another shot opens the part of that one.
      await p.click('[data-tab=story]');
      await p.key('Space', 0);
      await p.key('Left');
      await p.until("document.querySelector('.story-part.now')?.dataset.story === 'The lake'");
    });
  });

  await t.test('of two parts of one name only the one it is in has begun', async () => {
    await onCut({ lays: [['Road', [2]], ['Lake', [3]], ['Road', [3]]], techniques: [] }, async (p) => {
      const parts = () => p.ev("return [...document.querySelectorAll('.story-part')].map((x) => [x.matches('.now'), x.matches('.begun'), Number(x.style.getPropertyValue('--done')) > 0])");
      await p.key('Right');
      assert.deepEqual(await parts(), [[false, true, true], [true, true, true], [false, false, false]]);
      await p.key('Right');
      assert.deepEqual(await parts(), [[false, true, true], [false, true, true], [true, true, true]]);
    });
  });

  await t.test('of a film of 25 parts the one it is in is in view', async () => {
    await onCut({ lays: Array.from({ length: 25 }, (_, i) => [`Part ${i + 1}`, [1]]), why: { 20: 'Because.' }, techniques: [HOLD] }, async (p) => {
      const inView = () => p.ev("const [a, b] = ['.story', '.story-part.now'].map((s) => document.querySelector(s).getBoundingClientRect()); return b.top >= a.top - 1 && b.bottom <= a.bottom + 1");
      for (const [name, sel] of [['Part 20', '[data-story="Part 20"] .story-head'], ['Part 25', '[data-story="Part 25"] .story-head'], ['Part 1', '[data-story="Part 1"] .story-head']]) {
        await p.click(sel);
        await p.until(`document.querySelector('.story-part.now').dataset.story === ${JSON.stringify(name)}`);
        await pause(700);
        assert.equal(await inView(), true, name);
      }
      // And after all of them were looked through.
      await p.click('[data-story="Part 20"] .story-head');
      await p.click('[data-tab=story]');
      await p.ev("document.querySelector('.story').scrollTop = 0");
      await p.click('[data-tab=story]');
      await pause(700);
      assert.equal(await inView(), true);
    });
  });

  await t.test('Space plays and stops also after a press with the pointer, and is a button\u2019s where the keys brought him to it', async () => {
    await onCut({}, async (p) => {
      await p.press('[data-story="The lake"] .story-head', 200);
      await p.key('Space', 400);
      assert.equal(await p.ev(`return ${PAUSED}`), false);
      await p.key('Space', 200);
      assert.equal(await p.ev(`return ${PAUSED}`), true);
      await p.ev("document.querySelector('[data-story=Morning] .story-head').focus()");
      await p.key('Space', 400);
      assert.deepEqual([await p.ev(`return ${PAUSED}`), await p.at() < 0.2], [true, true]);
    });
  });

  await t.test('a reason the story has is not read a second time', async () => {
    await onCut({}, async (p) => {
      for (let i = 0; i < 3; i++) await p.key('Right');
      assert.deepEqual(await p.ev("return asked.filter((u) => u.includes('/film-cut/shot'))"), []);
    });
  });

  await t.test('on a phone a place that is pressed plays where it is seen', async () => {
    await onCut({}, async (p) => {
      await p.key('Right');
      await p.until("document.querySelector('.story-named')");
      await p.ev("document.querySelector('.cut').scrollTop = 1e4");
      await p.click('.story-named');
      const seen = await p.ev("const r = document.querySelector('.cut-picture').getBoundingClientRect(); return [r.top >= 0, r.bottom <= innerHeight]");
      assert.deepEqual(seen, [true, true]);
    }, { size: [390, 500], mobile: true });
  });

  await t.test('on a phone in full screen the words of a technique stay on their glass', async () => {
    for (const size of [[390, 844], [844, 390]]) await onCut({ techniques: [{ ...HOLD, what: 'The sound of the next shot starts before its picture appears, so you hear the new moment while still seeing the old one.' }] }, async (p) => {
      await p.full();
      await p.key('Right');
      await p.key('Space', 0);
      await p.until(`${NAMED} === 'hold'`);
      const [glass, text, wide] = await p.ev("return [...['.cut-named', '.cut-named > .story-what'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }), innerWidth]");
      assert.ok(text[1] >= glass[1] && text[3] <= glass[3] && text[2] <= glass[2] && glass[2] <= wide - 20, JSON.stringify([glass, text, wide]));
      await p.ev('document.exitFullscreen()');
    }, { size, mobile: true });
  });

  await t.test('of two parts of one name, a version plays in the place of the one it is in', async () => {
    await onCut({ lays: [['Road', [2]], ['Lake', [3]], ['Road', [3]]], techniques: [] }, async (p) => {
      await p.key('Right');
      await p.key('Right');
      await p.key('Down', 0);
      await p.key('Down', 0);
      await p.until("document.querySelector('.cut-name').innerText.startsWith('Road, the first')");
      await p.key('Esc', 200);
      assert.ok(await p.at() >= 5, String(await p.at()));
    });
  });
});
