// What a card of the Film page names is what it shows, plays, opens under Shots and is as long as: also where the
// film itself still plays an older cut of Final Cut Pro than the version that is in it now. On a running cut0
// with real little movies, each clip one colour, by the mouse and by the keys; then on a made-up film whose
// version is still being made, is the person's own pick, or never replaced. Everything is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChrome, CHROME } from './cdp.mjs';
import { boardGet, tmpDir } from './helpers.mjs';
import { COLOURS, P, replaced } from './film-replaced-made.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { cardsFilm, painted } from './film-cards-made.mjs';

globalThis.addEventListener ??= () => {};
const { frameAsk, normalize } = await import('../src/board/model.js');

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
// The clip a picture or what plays is of, by the colour in its middle; and what the page says.
const PAGE = `const COLOURS = ${JSON.stringify(COLOURS)};
  const clipIn = (el) => { if (!el) return null; const c = document.createElement('canvas'); c.width = c.height = 4; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(el, 0, 0, 4, 4); const d = g.getImageData(1, 1, 1, 1).data;
    const far = (h) => [1, 3, 5].reduce((n, i, k) => n + Math.abs(parseInt(h.slice(i, i + 2), 16) - d[k]), 0); const [name, hex] = Object.entries(COLOURS).sort((a, b) => far(a[1]) - far(b[1]))[0]; return far(hex) < 60 ? name : 'rgb ' + [...d].slice(0, 3).join(' '); };
  const t = (s) => document.querySelector(s)?.textContent ?? null;
  const video = document.querySelector('video.chapter-play');
  return { cards: [...document.querySelectorAll('.card.part')].map((e) => [e.querySelector('.card-name').textContent, e.querySelector('.card-end')?.textContent ?? null, clipIn(e.querySelector('.item img'))]),
    long: t('.frame-count'), small: t('.film-known .facts-small'), rows: [...document.querySelectorAll('.film-known [data-row]')].map((e) => [e.dataset.row, e.querySelector('dd').textContent]), acts: [...document.querySelectorAll('.film-known .act')].map((e) => e.textContent),
    others: [...document.querySelectorAll('.card.version')].map((e) => [...e.querySelectorAll('.card-does, .card-end')].map((x) => x.textContent)),
    plays: video && video.readyState > 1 && video.currentTime > 0 ? [clipIn(video), Math.round(video.duration)] : null, shots: document.querySelector('.shots-view') ? [t('.sv-groups .grp-strip.open .grp-heading'), t('.sv-groups .grp-row.chosen-band .grp-text'), t('.sv-groups .grp-row.chosen-band .grp-count') ?? null] : null };`;

test('where Final Cut still plays an older cut, a part is the version in the film now: its picture, what plays, its shots, its length', { skip, timeout: 420000 }, async () => {
  const f = await replaced('film-cards-4');
  const chrome = await launchChrome();
  try {
    const p = await openPage(chrome, f.d.bootstrap, { hash: '', pictures: false });
    const see = () => p.ev(PAGE);
    const until = async (what, is, ms = 60000) => { let s; for (const end = Date.now() + ms; Date.now() < end; await pause(150)) { s = await see(); if (is(s)) return s; } return assert.fail(`${what}: ${JSON.stringify(s)}`); };
    const pictures = (s) => s.cards.map((c) => c[2]);
    // Closed: the pictures and the lengths of the versions in the film, and the film as long as they are.
    let s = await until('three pictures', (x) => x.cards.length === 3 && x.cards.every((c) => c[2]));
    assert.deepEqual([s.cards, s.long], [[['Opening', '0:10', 'net'], ['Market', '0:08', 'boat'], ['Evening', '0:03', 'rope']], '21 s']);
    assert.equal((await boardGet(f.d, '/api/board/films')).json.films.find((x) => x.id === P).length_s, 21);

    // By the mouse. Open: that version, what it plays, and what is asked while it plays is about it.
    await p.press('.card.part[data-key$="' + f.S.Opening + '"]', 900);
    s = await see();
    assert.match(s.small, /^In the film now, v2, .*5 shots$/);
    assert.deepEqual([s.cards[0][1], pictures(s)], ['In the film now, v2', ['net', 'boat', 'rope']]);
    // The technique cut0 found in it, not one of the older cut.
    s = await until('its technique', (x) => x.rows.some(([k]) => k === 'Technique'), 15000);
    assert.match(s.rows.find(([k]) => k === 'Technique')[1], /\bHold\b/i);
    await p.press('.film-known .act[data-command="play"]');
    s = await until('it plays', (x) => x.plays);
    assert.deepEqual(s.plays, ['net', 10]);
    await pause(500);
    await p.key('/');
    await p.type('Shorter here');
    await p.key('Return', 600);
    const [ask] = (await boardGet(f.d, `/api/board/asks?project=${P}`)).json.asks;
    const { at } = JSON.parse(f.d.store.db.prepare('SELECT payload FROM events WHERE id = ?').get(ask.event).payload);
    const v2 = f.option(await f.story(), 'Opening', 'v2');
    assert.deepEqual([ask.text, at?.version, at?.preview, at?.s > 0], ['Shorter here', v2.branch, v2.preview.id, true]);
    await p.key('Esc', 600);
    await p.press('.film-known .act[data-command="shots"]', 900);
    s = await until('its shots', (y) => y.shots?.[1], 15000);
    assert.deepEqual(s.shots.slice(0, 2), ['Opening', 'v2']);
    await p.key('Esc', 700);
    await p.key('Esc', 700);

    // By the keys: along to the next, open, play, stop, its shots.
    await p.key('Right');
    await p.key('Return', 900);
    s = await see();
    assert.match(s.small, /^In the film now, v2, /);
    await p.key('Space');
    assert.deepEqual((await until('the next plays', (y) => y.plays)).plays, ['boat', 8]);
    await p.key('Esc', 500);
    await p.key('Return', 900);
    assert.deepEqual((await until('its shots', (y) => y.shots?.[1])).shots.slice(0, 2), ['Market', 'v2']);
    await p.key('Esc', 700);
    await p.key('Esc', 700);

    // A cut of Final Cut nobody replaced is what it was.
    await p.key('Right');
    await p.key('Return', 900);
    await p.key('Space');
    assert.deepEqual((await until('the cut plays', (y) => y.plays)).plays, ['rope', 3]);
    await p.key('Esc', 500);
    await p.key('Esc', 700);

    // What he picks wins over both.
    await p.press(`.card.part[data-key="part:${f.S.Market}"]`, 900);
    await p.press(`.card.version[data-key="vrow:${f.option(await f.story(), 'Market', 'v1').id}"]`, 700);
    await p.press('.film-known .act[data-command="use"]', 900);
    s = await until('his pick', (y) => y.cards[1][2] === 'gull' && /^In the film now, v1, /.test(y.small));
    await p.key('Esc', 700);
    await p.key('Esc', 700);
    s = await see();
    assert.deepEqual([s.cards[1], s.long], [['Market', '0:05', 'gull'], '18 s']);
    await p.key('Return', 900);
    await p.key('Space');
    assert.deepEqual((await until('his pick plays', (y) => y.plays)).plays, ['gull', 5]);
    assert.deepEqual(p.errors, []);
  } finally { await chrome.close(); await f.d.stop(); }
});

// ---------- on a made-up film ----------

// Six parts. Dawn: the version in the film was made after the old cut, and the cut has places in it cut0 would cut
// it at. Ferry: the same, known only as the newest made. Valley: the same, its movie still being made. The long
// drive: the person's own pick. Harbour: Final Cut's cut, which nobody replaced. Low tide: as Dawn, with two scenes
// in the old cut.
function film() {
  const f = cardsFilm({ n: 6, counts: [3, 3, 3, 3, 1, 2], plays: true });
  const parts = f.story.film.children;
  const old = (p) => { p.preview = { ...p.preview, status: 'not made', url: null }; for (const o of p.choices[0].options) o.current = false; };
  const by = (p, version, how, more = {}) => { p.in_film = { version: `${p.id}-${version}`, by: how, film: how === 'film' ? { id: 'm1', name: 'v7' } : null, ...more }; };
  const option = (p, version) => p.choices[0].options.find((o) => o.id === `${p.id}-${version}`);
  for (const [i, version, how, long] of [[0, 'v3', 'film', 38], [1, 'v3', 'newest', 139], [2, 'v3', 'film', 49], [5, 'v2', 'film', 92]]) {
    old(parts[i]);
    by(parts[i], version, how, { later: true });
    Object.assign(option(parts[i], version), { duration_s: long });
  }
  parts[0].suggested = [{ at_s: 6 }, { at_s: 15 }];
  Object.assign(option(parts[2], 'v3').preview, { status: 'not made', url: null });
  by(parts[3], 'v2', 'pick');
  parts[3].plays = { from: 'pick', version: { branch: 'p4-v2' } };
  parts[3].preview = { ...option(parts[3], 'v2').preview };
  by(parts[4], 'v1', 'newest');
  const tide = parts[5];
  tide.plays = { from: 'scenes' };
  tide.children = [0, 1].map((k) => {
    const asset = `a${String(90 + k).padStart(16, '0')}`;
    f.paint[asset] = ['market', 70 + k, 480, 270];
    return { ...structuredClone(parts[4]), id: `s${k}`, key: `s${k}`, name: `Scene ${k + 1}`, parent: 'p6', depth: 2, in_film: undefined, choices: [], film_in_s: tide.film_in_s + k * 15, film_out_s: tide.film_in_s + (k ? tide.duration_s : 15),
      preview: { request: { project: 'film', recipe: 'range', of: { asset, in: '0', out: '8' } }, id: `pv-s${k}`, status: 'ready', url: '/media/fixture/clip.mp4' } };
  });
  return f;
}
// The movies that are asked for are made at the second time of asking, and what was asked for is kept.
const MAKING = `(() => { const f = window.fetch; const asked = {}; window.__asked = [];
  window.fetch = (u, o = {}) => { if (!String(u).includes('/api/board/preview')) return f(u, o);
    const id = o.method === 'POST' ? 'pv-' + (JSON.parse(o.body).of.branch ?? JSON.parse(o.body).of.asset) : decodeURIComponent(String(u).split('/').pop()); window.__asked.push(id); asked[id] = (asked[id] ?? 0) + 1;
    return Promise.resolve(new Response(JSON.stringify(asked[id] < 3 ? { status: 'pending' } : { status: 'ready', url: '/media/fixture/clip.mp4' }), { status: 200, headers: { 'content-type': 'application/json' } })); }; })();`;
// What each card shows, by what its picture is of.
const LOOK = (names) => `const is = new Map(); for (const k of ${JSON.stringify(names)}) { const i = new Image(); i.src = '/media/still/painted-' + k; is.set(i.src, k); }
  const t = (s) => document.querySelector(s)?.textContent ?? null; const v = document.querySelector('video.chapter-play');
  return { cards: [...document.querySelectorAll('.card.part')].map((e) => [e.querySelector('.card-name').textContent, e.querySelector('.card-end')?.textContent ?? null, is.get(e.querySelector('.item img')?.src) ?? null]),
    long: t('.frame-count'), small: t('.film-known .facts-small'), acts: [...document.querySelectorAll('.film-known .act')].map((e) => e.textContent), plays: v?.dataset.preview ?? null, asked: window.__asked,
    shots: document.querySelector('.shots-view') ? { part: t('.sv-groups .grp-strip.open .grp-heading'), chosen: t('.sv-groups .grp-row.chosen-band .grp-text'), rows: [...document.querySelectorAll('.sv-groups .grp-row .grp-text')].map((e) => e.textContent) } : null };`;

test('a part whose version came after its old cut, one that is being made, a pick, and a cut nobody replaced', { skip, timeout: 240000 }, async () => {
  const f = film();
  const movie = path.join(tmpDir('film-cards-4-clip'), 'clip.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', movie]);
  const d = await serveReal(f.story, { answers: f.answers, clip: movie });
  const chrome = await launchChrome();
  try {
    const p = await openPage(chrome, d.url, { pictures: false, clock: `${painted(f.paint)};${MAKING}` });
    const look = () => p.ev(LOOK(Object.keys(f.paint)));
    await p.wait("return document.querySelectorAll('.card.part .item img').length === 6");
    await pause(500);
    // Each is the version it names, and as long as it; the part that plays what he picked, or a cut nobody replaced, that.
    const pictures = ['p1-v3', 'p2-v3', 'p3-v3', 'p4-v2', 'p5-v1', 'p6-v2'];
    let s = await look();
    assert.deepEqual([s.cards, s.long], [[['Dawn', '0:38'], ['Ferry', '2:19'], ['Valley', '0:49'], ['The long drive north', '1:12'], ['Harbour', '0:46'], ['Low tide', '1:32']].map((c, i) => [...c, pictures[i]]), '7 min 16 s']);
    const plays = async (what, is) => { await p.wait("return document.querySelector('video.chapter-play')"); s = await look(); assert.deepEqual([s.plays, s.cards.map((c) => c[2])], [is, pictures], what); await p.key('Esc', 400); };
    // By the mouse: open, Play, Shots; the older cut stands last among the versions there.
    for (const [id, small, is] of [['p1', /^In the film now, v3, /, 'pv-p1-v3'], ['p4', /^In the film now, v2, /, 'pv-p4-v2'], ['p5', /^In the film now, v1, /, 'pv-p5'], ['p6', /^In the film now, v2, /, 'pv-p6-v2']]) {
      await p.press(`.card.part[data-key="part:${id}"]`, 800);
      s = await look();
      assert.match(s.small, small);
      assert.deepEqual(s.acts, ['Play', 'Shots']);
      await p.press('.film-known .act[data-command="play"]');
      await plays(id, is);
    }
    await p.press('.film-known .act[data-command="shots"]', 900);
    assert.deepEqual((await look()).shots, { part: 'Low tide', chosen: 'v2', rows: ['v2', 'v1', 'In Final Cut Pro'] });
    await p.key('Esc', 600);
    // One that is still being made says so, plays when it is, and nothing plays in its place.
    await p.press('.card.part[data-key="part:p3"]', 800);
    await p.press('.film-known .act[data-command="play"]', 300);
    s = await look();
    assert.deepEqual([s.acts, s.plays], [['Plays once it is made', 'Shots'], null]);
    await plays('once it is made', 'pv-p3-v3');
    assert.deepEqual([...new Set((await look()).asked)], ['pv-p3-v3']);
    // By the keys, where cut0 knows only that it is the newest.
    await p.key('Esc', 600);
    await p.key('Left');
    await p.key('Return', 800);
    assert.match((await look()).small, /^Newest, v3, /);
    await p.key('Space');
    await plays('the newest', 'pv-p2-v3');
    await p.key('Return', 900);
    assert.deepEqual((await look()).shots, { part: 'Ferry', chosen: 'v3', rows: ['v3', 'v2', 'v1', 'In Final Cut Pro'] });
    assert.deepEqual(p.errors, []);
    // A time in the film is one in what the film itself plays: of the older cut, not of the version.
    assert.deepEqual(frameAsk(normalize(f.story), 5).of, { asset: 'a0000000000000001', in: 5, out: 5.1 });
    // One that lacks a clip stands for the part all the same, with nothing of the older cut in its place.
    const lacks = film().story;
    Object.assign(lacks.film.children[0].choices[0].options.find((o) => o.id === 'p1-v3'), { state: 'not built', preview: null });
    const part = normalize(lacks).root.children[0];
    assert.deepEqual([part.preview, part.length, part.playing], [null, 38, 'p1-v3']);
  } finally { await chrome.close(); await d.close(); }
});
