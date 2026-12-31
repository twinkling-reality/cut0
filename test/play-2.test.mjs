// A Play one can see on each part's card, and Play film (src/board/chapters.js, app.js, film-player.js), in headless
// Chrome on a made-up film of six parts whose movies are one short made-up clip: Valley has nothing to play, The long
// drive north is made only once asked, and Low tide's version in the film is held. The card plays its part with nothing
// opened; the rest of the card opens it. Play film plays the parts in order, one after the other, the next loaded while
// one plays, and says which and where; the one with nothing and the held one are named, the one to be made is asked for
// at once and waited for; Space, a press on the picture, Left, Right and Esc. Skipped with a reason when Chrome is not
// installed, or with CUT0_TEST_CHROME=0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChrome, CHROME } from './cdp.mjs';
import { tmpDir } from './helpers.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { cardsFilm, painted } from './film-cards-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';

function film() {
  const f = cardsFilm({ n: 6, counts: [1, 1, 1, 1, 1, 1], plays: true });
  const parts = f.story.film.children;
  for (const p of parts) p.preview.url = `/media/fixture/clip.mp4?part=${p.id}`;
  Object.assign(parts[2].preview, { status: 'none', url: null });
  Object.assign(parts[3].preview, { status: 'not made', url: null });
  parts[5].preview = null;
  parts[5].choices[0].options[0].side.withheld = 'held';
  return f;
}
// The long drive north's own clip, which its movie is asked by.
const P4 = 'a0000000000000004';
// Each movie asked for is made once the test says so; what was asked for, what played and ended, and the first picture of
// each, by the time the page took them.
const MAKING = `(() => { const f = window.fetch; window.__asked = []; window.__log = [];
  window.fetch = (u, o = {}) => { if (!String(u).includes('/api/board/preview')) return f(u, o);
    const id = o.method === 'POST' ? JSON.parse(o.body).of.branch ?? JSON.parse(o.body).of.asset : decodeURIComponent(String(u).split('/').pop()); window.__asked.push([o.method ?? 'GET', id]);
    const made = window.__make ? { status: 'ready', url: '/media/fixture/clip.mp4?part=p4' } : { status: 'pending' };
    return Promise.resolve(new Response(JSON.stringify(made), { status: 200, headers: { 'content-type': 'application/json' } })); };
  for (const t of ['playing', 'ended']) document.addEventListener(t, (e) => { const v = e.target; if (!v.matches?.('video.chapter-play')) return; window.__log.push([t, v.dataset.preview, performance.now()]);
    if (t === 'playing') v.requestVideoFrameCallback?.((now) => window.__log.push(['frame', v.dataset.preview, now])); }, true); })();`;
const SEEN = `const t = (s) => document.querySelector(s)?.textContent ?? null; const v = document.querySelector('.film-player video');
  return { plays: [...document.querySelectorAll('.card.part')].map((e) => [e.dataset.key.slice(5), e.querySelector('.picture-play')?.textContent ?? null]),
    film: [...document.querySelectorAll('.chapter-fixed .frame-line .play-button')].map((e) => e.textContent), open: document.querySelector('.card.part.open')?.dataset.key ?? null,
    cardPlays: document.querySelectorAll('.film-cards .picture-play').length, playerPlay: document.querySelector('.film-player .picture-play')?.textContent ?? null,
    marksOut: (() => { const pl = document.querySelector('.film-player')?.getBoundingClientRect(); if (!pl) return null; return [...document.querySelectorAll('.chapter-mark')].filter((m) => { const s = getComputedStyle(m); const r = m.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && (r.left < pl.left || r.top < pl.top || r.right > pl.right || r.bottom > pl.bottom); }).length; })(),
    marked: [...document.querySelectorAll('.chapter-mark')].find((m) => m.style.display !== 'none')?.dataset.key ?? null,
    player: document.querySelector('.film-player') ? { part: t('.player-part'), end: t('.film-player .card-end'), now: t('.player-now'), long: t('.player-long'), plays: v?.dataset.preview ?? null, t: v?.currentTime ?? null, paused: v?.paused ?? null } : null,
    said: t('.film-says') ?? '', cmds: [...document.querySelectorAll('.chapter-fixed .frame-command .frame-label')].map((e) => e.textContent), asked: window.__asked, log: window.__log };`;

// How a button looks, as the page draws it: the Ask button's, a card's Play and Play film.
const LOOK = (...of) => `const keys = ['backgroundColor', 'height', 'borderTopLeftRadius', 'boxShadow', 'fontSize', 'fontWeight', 'paddingLeft', 'paddingRight', 'color', 'letterSpacing'];
  return ${JSON.stringify(of)}.map((s) => { const e = document.querySelector(s); return e && Object.fromEntries(keys.map((k) => [k, getComputedStyle(e)[k]])); });`;
const ASK = { backgroundColor: 'rgb(255, 255, 255)', height: '28px', fontSize: '13px', fontWeight: '500', paddingLeft: '12px', paddingRight: '12px' };

test('a Play on each card, and Play film', { skip, timeout: 300000 }, async (t) => {
  const movie = path.join(tmpDir('play-2-clip'), 'clip.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', movie]);
  const f = film();
  const d = await serveReal(f.story, { answers: f.answers, clip: movie });
  const chrome = await launchChrome();
  const page = async () => {
    const p = await openPage(chrome, d.url, { pictures: false, clock: `${painted(f.paint)};${MAKING}` });
    await p.wait("return document.querySelectorAll('.card.part .item img').length >= 5");
    await pause(500);
    return p;
  };
  try {
    await t.test('the card plays its part with nothing opened; the rest of the card opens it; one to be made says so', async () => {
      const p = await page();
      const seen = () => p.ev(SEEN);
      let s = await seen();
      assert.deepEqual(s.plays, [['p1', 'Play'], ['p2', 'Play'], ['p3', null], ['p4', 'Play'], ['p5', 'Play'], ['p6', null]], 'nothing to play, or held: no Play');
      const [ask, card, whole] = await p.ev(LOOK('.place-button', '.card .picture-play', '.frame-line .play-button'));
      assert.deepEqual(Object.fromEntries(Object.keys(ASK).map((k) => [k, ask[k]])), ASK, 'the Ask button, as it is');
      assert.ok(ask.boxShadow !== 'none', 'with its shadow at rest');
      assert.deepEqual(whole, ask, 'Play film looks as the Ask button does');
      // On a picture it is the same button in smoked glass, so that no white plate covers what was filmed.
      const onPicture = { ...ask, backgroundColor: 'rgba(22, 24, 26, 0.62)', color: 'rgb(255, 255, 255)', boxShadow: 'rgba(255, 255, 255, 0.14) 0px 0px 0px 1px inset' };
      assert.deepEqual(card, onPicture, 'a card\'s Play has the Ask button\'s shape, on the glass of a player\'s signs');
      await p.press('.card[data-key="part:p2"] .picture-play', 300);
      s = await p.wait(`const s = (() => { ${SEEN} })(); return s.player?.t > 0.3 && s;`);
      assert.deepEqual([s.player.part, s.player.plays, s.player.paused, s.open], ['Ferry', 'pv-p2', false, null], 'it plays, and nothing opened');
      assert.deepEqual([s.cardPlays, s.marksOut], [0, 0], 'while it plays no card shows its Play, and no corner mark stands past the player');
      assert.equal(s.playerPlay, 'Pause', 'the player carries its own Pause');
      await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 790 });
      const [inPlayer] = await p.ev(LOOK('.film-player .picture-play'));
      assert.deepEqual(inPlayer, onPicture, 'and it looks as a card\'s Play does');
      await p.press('.film-player .picture-play', 300);
      s = await seen();
      assert.deepEqual([s.player.paused, s.playerPlay], [true, 'Play'], 'its Pause stands it still');
      await p.press('.film-player .picture-play', 300);
      s = await seen();
      assert.deepEqual([s.player.paused, s.playerPlay], [false, 'Pause'], 'its Play goes on');
      await p.key('Esc', 400);
      s = await seen();
      assert.deepEqual([s.player, s.open, s.marked], [null, null, 'part:p2'], 'Esc: the card it played is in hand');
      await p.press('.card[data-key="part:p5"] .card-strip', 900);
      s = await seen();
      assert.deepEqual([s.open, s.player], ['part:p5', null], 'the rest of the card opens it');
      assert.equal(s.plays.find(([k]) => k === 'p5')[1], null, 'open, its Play is the one in its card of what is known');
      await p.key('Esc', 700);
      await p.press('.card[data-key="part:p4"] .picture-play', 1200);
      s = await seen();
      assert.deepEqual([s.plays.find(([k]) => k === 'p4')[1], s.player, s.open], ['Plays once it is made', null, null]);
      assert.ok(s.asked.some(([m, id]) => m === 'POST' && id === P4), JSON.stringify(s.asked));
      await p.ev('window.__make = true;');
      s = await p.wait(`const s = (() => { ${SEEN} })(); return s.player?.t > 0.2 && s;`);
      assert.deepEqual([s.player.part, s.player.plays], ['The long drive north', 'pv-p4']);
      assert.deepEqual(p.errors, []);
      await p.close();
    });

    await t.test('Play Film: in order, the next loaded, named where nothing plays, waits where one is being made, and the keys', async () => {
      const p = await page();
      const seen = () => p.ev(SEEN);
      const until = (js, ms = 20000) => p.wait(`const s = (() => { ${SEEN} })(); return (${js}) && s;`, ms);
      let s = await seen();
      assert.deepEqual(s.film, ['Play Film']);
      await p.press('.chapter-fixed .frame-line .play-button', 300);
      s = await until('s.player?.plays === "pv-p1" && s.player.t > 0.1', 8000);
      assert.ok(s.asked.some(([m, id]) => m === 'POST' && id === P4), `the one to be made is asked for at once: ${JSON.stringify(s.asked)}`);
      assert.deepEqual([s.player.part, s.player.end, s.player.long, s.open], ['Dawn', '1 of 6', '5:01', null]);
      assert.deepEqual([s.cardPlays, s.marksOut, s.playerPlay], [0, 0, 'Pause'], 'while the film plays no card shows its Play, no corner mark stands past the player, and the player has its Pause');
      s = await until('s.player?.plays === "pv-p2" && s.player.t > 0.2');
      assert.deepEqual([s.player.part, s.player.end, s.marked], ['Ferry', '2 of 6', 'part:p2']);
      assert.match(s.player.now, /^0:2[4-9]$/, 'the time in the whole film');
      const at = (what, id) => s.log.find(([k, x]) => k === what && x === id)?.[2];
      const gap = at('playing', 'pv-p2') - at('ended', 'pv-p1');
      const frame = at('frame', 'pv-p2') - at('ended', 'pv-p1');
      t.diagnostic(`from the end of Dawn to Ferry playing: ${gap.toFixed(1)} ms, to its first picture: ${frame.toFixed(1)} ms`);
      assert.ok(gap >= 0 && gap < 250, `${gap} ms`);
      // Valley has nothing: named, passed over; the long drive is not made yet: the film waits there.
      s = await until('s.player?.end === "Plays once it is made"');
      assert.deepEqual([s.player.part, s.player.plays, s.said, s.marked], ['The long drive north', null, 'Valley, nothing to play', 'part:p4']);
      assert.deepEqual([s.cardPlays, s.marksOut, s.playerPlay], [0, 0, null], 'nor while it waits, when there is nothing to stand still');
      assert.ok(s.cmds.includes('Parts'), JSON.stringify(s.cmds));
      await p.key('Right', 300);
      s = await until('s.player?.plays === "pv-p5" && s.player.t > 0.1', 8000);
      assert.deepEqual([s.player.part, s.player.end, s.said], ['Harbour', '5 of 6', '']);
      await p.key('Left', 300);
      s = await until('s.player?.end === "Plays once it is made"', 8000);
      await p.ev('window.__make = true;');
      s = await until('s.player?.plays === "pv-p4" && s.player.t > 0.1', 15000);
      assert.deepEqual([s.player.part, s.player.end], ['The long drive north', '4 of 6'], 'made, it plays in its turn');
      await p.key('Space', 300);
      assert.equal((await seen()).player.paused, true, 'Space stands it still');
      await p.key('Space', 300);
      assert.equal((await seen()).player.paused, false, 'and goes on');
      await p.press('.player-picture', 300);
      assert.equal((await seen()).player.paused, true, 'a press on the picture stands it still');
      await p.press('.player-picture', 300);
      assert.equal((await seen()).player.paused, false, 'and goes on');
      await p.key('Esc', 500);
      s = await seen();
      assert.deepEqual([s.player, s.open, s.marked], [null, null, 'part:p4'], 'Esc ends it on the part that played');
      // Again, and on to the end: the held one is named, and nothing of it is asked for or played.
      await p.press('.chapter-fixed .frame-line .play-button', 300);
      await until('s.player?.plays === "pv-p1"', 8000);
      await p.key('Right', 300);
      await p.key('Right', 300);
      s = await until('s.player?.plays === "pv-p4"', 8000);
      assert.equal(s.said, 'Valley, nothing to play');
      await p.key('Right', 300);
      s = await until('!s.player', 15000);
      assert.deepEqual([s.said, s.marked, s.open], ['Low tide, nothing to play', 'part:p5', null]);
      assert.ok(!s.asked.some(([, id]) => /p6|0006$/.test(id)) && !s.log.some(([, id]) => /p6|0006$/.test(id)), 'the held part is never asked for or played');
      assert.deepEqual([...new Set(s.log.filter(([k]) => k === 'playing').map(([, id]) => id))], ['pv-p1', 'pv-p2', 'pv-p5', 'pv-p4']);
      assert.deepEqual(p.errors, []);
      await p.close();
    });
  } finally { await chrome.close(); await d.close(); }
});
