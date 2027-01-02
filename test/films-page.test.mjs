// His films under All Films (src/board/films.js), in headless Chrome on made-up films: one card each, the
// one he is in in the brackets, the last for a new one; another film opens in the place of this one, with no page
// loaded again and nothing empty in between; the address says which, so back, forward and a reload keep to it;
// and nothing of the film he left is drawn on the one he is in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { severalFilms, paintedFilms } from './films-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SEEN = `const text = (s) => document.querySelector(s)?.textContent ?? null; const cards = [...document.querySelectorAll('.films .card, .films .film-new')]; const strip = (e) => e.querySelector('.card-strip');
  const mark = [...document.querySelectorAll('.films .chapter-mark')].find((x) => x.style.display !== 'none'); const box = document.querySelector('.films-box');
  return { title: text('.frame-title'), parts: [...document.querySelectorAll('.card.part')].map((e) => e.dataset.key.slice(5)), films: cards.map((e) => e.querySelector('.card-name, .frame-label').textContent), ends: cards.map((e) => e.querySelector('.card-end')?.textContent ?? ''),
    asks: cards.filter((e) => strip(e) && getComputedStyle(strip(e), '::after').width === '7px').map((e) => e.dataset.key), held: mark?.dataset.key ?? null, now: document.querySelector('.films [aria-current]')?.dataset.key ?? null,
    rows: new Set(cards.map((e) => e.style.top)).size, scrolls: !!box && box.scrollHeight > box.clientHeight + 1, at: box?.scrollTop ?? null, pics: cards.filter((e) => e.querySelector('img')).length,
    cmds: [...document.querySelectorAll('.frame-commands .frame-command')].map((c) => c.textContent), about: text('.film-about'), first: !!document.querySelector('.plane.first'), where: location.pathname + location.search + location.hash, loads: window.__loads, acts: 0 };`;
// How often the page itself was loaded, kept over a reload.
const LOADS = 'window.__loads = Number(sessionStorage.getItem("loads") ?? 0) + 1; sessionStorage.setItem("loads", window.__loads);';

async function onFilms(chrome, opts, use, { path = '', size = [1440, 900], answers = {}, before = '' } = {}) {
  const made = severalFilms(opts);
  const d = await serveReal(made.story, { answers: { ...made.answers, ...answers } });
  const p = await openPage(chrome, d.url + path, { width: size[0], height: size[1], pictures: false, clock: `${LOADS}${before}${paintedFilms(made)}` });
  const seen = () => p.ev(SEEN);
  const until = async (what, f) => { for (let i = 0; i < 80; i++) { const s = await seen(); if (f(s)) return s; await pause(50); } assert.fail(`${what}: ${JSON.stringify(await seen())}`); };
  try {
    await p.wait("return document.querySelectorAll('.card.part .item img').length >= 2");
    await pause(300);
    await use({ p, d, made, seen, until, open: async () => { await p.press('.tab-all > .tab-go', 100); return until('the cards are there', (s) => s.films.length > 1); } });
    assert.deepEqual(p.errors, []);
  } finally { await p.close(); await d.close(); }
}
const three = { n: 3, more: (i) => ({ working: i === 1 ? 3 : 0, waits: i === 2 }) };

test('his films under All Films, and from one to another', { skip, timeout: 600000 }, async (t) => {
  const chrome = await launchChrome();
  try {
    await t.test('one card each, the newest worked on first, then a new one; who works, how long, and what waits', async () => {
      await onFilms(chrome, three, async ({ p, open, until }) => {
        const s = await open();
        assert.deepEqual(s.films, ['The north coast', 'Harbour in winter', 'Ten years of the bakery', 'New Film']);
        assert.match(s.ends[0], /^\d+:\d\d$/);
        assert.deepEqual([s.ends[1], s.ends[3], s.asks], ['3 working', '', ['film:f3']]);
        assert.deepEqual([s.held, s.now, s.cmds], ['film:f1', 'film:f1', ['ReturnOpen', 'EscClose']]);
        assert.equal(s.about, null, 'nothing is said of one of them alone');
        await until('their pictures', (x) => x.pics === 3);
        await p.key('Esc');
        assert.equal((await until('closed', (x) => !x.films.length)).parts.length, 8);
        // With no part in hand an ask is about the film: the one panel opens on its field.
        await p.ev("dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }))");
        await p.wait("return document.activeElement?.classList.contains('place-field')");
      });
    });

    await t.test('the keys of the parts go from film to film, and Return opens one', async () => {
      await onFilms(chrome, { n: 8 }, async ({ p, open, seen, until }) => {
        await open();
        const held = async (k) => { await p.key(k, 60); return (await seen()).held; };
        // Four in a row: Down from the second row is the one for a new film, which stands first in the third.
        assert.deepEqual([await held('Left'), await held('Right'), await held('Down'), await held('Down'), await held('Up'), await held('Right'), await held('Up'), await held('Right')], ['film:f1', 'film:f2', 'film:f6', 'film:new', 'film:f5', 'film:f6', 'film:f2', 'film:f3']);
        await p.key('Return', 0);
        // Its tab is in front with the press already.
        const s = await until('the third film', (x) => x.title === 'Ten years of the bakery' && !x.films.length);
        assert.deepEqual([s.films, s.loads, s.where], [[], 1, '/?project=f3']);
      });
    });

    await t.test('a press opens it in its place: no page loaded again, no empty moment; back, forward and a reload keep to the film', async () => {
      await onFilms(chrome, three, async ({ p, d, open, until }) => {
        await p.press('.card[data-key="part:p3"]', 400);
        await open();
        const gap = await p.ev(`const name = () => document.querySelector('.tab.on')?.textContent; const was = name(); document.querySelector('[data-key="film:f2"]').click(); let empty = 0; let after = 0; const t = performance.now();
          while (performance.now() - t < 4000) { await new Promise(requestAnimationFrame); const coming = document.querySelector('.coming'); if (!(coming ?? document.querySelector('.card.part')) || !name()) empty++; if (name() === was) after++; else if (!coming) break; } return { empty, after };`);
        // Its tab is in front with the press, and until the film is read the page says that it is opening.
        assert.deepEqual(gap, { empty: 0, after: 0 });
        let s = await until('the second film', (x) => x.title === 'Harbour in winter');
        assert.ok(s.parts.every((id) => /^p1\d\d$/.test(id)) && s.parts.length === 5, s.parts.join(' '));
        assert.deepEqual([s.where, s.loads, s.films], ['/?project=f2', 1, []]);
        await p.ev('history.back()');
        s = await until('back', (x) => x.title === 'The north coast');
        // The part that was open there is open again.
        assert.deepEqual([s.where, s.loads, await p.ev("return document.querySelector('.card.part.open')?.dataset.key")], ['/?project=f1#/part/p3', 1, 'part:p3']);
        await p.ev('history.forward()');
        await until('forward', (x) => x.title === 'Harbour in winter' && x.where === '/?project=f2');
        await p.ev('location.reload()').catch(() => {});
        await p.wait("return window.__loads === 2 && document.querySelectorAll('.card.part').length > 1");
        s = await until('the same film', (x) => x.title === 'Harbour in winter');
        assert.deepEqual([s.loads, d.acts], [2, []]);
      });
    });

    await t.test('a new film: the screen that asks for footage, nothing made, and Esc or the key back leads to the film he was in', async () => {
      await onFilms(chrome, three, async ({ p, d, open, until }) => {
        for (const way of ['esc', 'back']) {
          await open();
          await p.press('[data-key="film:new"]', 100);
          const s = await until('a new film', (x) => x.first);
          assert.deepEqual([s.where, s.title, s.parts, s.cmds], ['/?new=1', 'New Film', [], ['JAdd Footage', 'EscBack'].filter((x) => s.cmds.includes(x))]);
          assert.ok(s.cmds.includes('EscBack'));
          // Another film's work opens nothing here.
          d.say('event', { id: 900, kind: 'version', project: 'f2' });
          await pause(500);
          assert.equal((await until('still there', (x) => x.first)).where, '/?new=1');
          if (way === 'esc') await p.key('Esc', 0); else await p.ev('history.back()');
          assert.deepEqual([(await until('back in the film', (x) => x.title === 'The north coast')).where, d.acts], ['/?project=f1', []]);
        }
      });
    });

    await t.test('nothing of the film he left is drawn on the one he is in, however late it comes', async () => {
      const slow = {};
      await onFilms(chrome, { ...three, slow }, async ({ d, open, until, p }) => {
        await open();
        // The first film is read again, slowly, as he goes to the second.
        slow.f1 = 1500;
        d.say('event', { id: 901, kind: 'version', project: 'f1' });
        await pause(400);
        await p.press('[data-key="film:f2"]', 0);
        await until('the second film', (x) => x.title === 'Harbour in winter');
        await pause(2200);
        let s = await until('still the second', () => true);
        assert.deepEqual([s.title, s.parts.every((id) => /^p1\d\d$/.test(id))], ['Harbour in winter', true]);
        // Of two he asks for, the last opens, and the first does not come after it: the one that is open is there by its tab at once.
        slow.f3 = 1200;
        await open();
        await p.press('[data-key="film:f3"]', 50);
        await p.press('.tab[data-tab="f1"] .tab-go', 0);
        await until('the first film', (x) => x.title === 'The north coast');
        await pause(1800);
        s = await until('still the first', () => true);
        assert.deepEqual([s.title, s.where, s.parts.every((id) => /^p\d{1,2}$/.test(id)), d.acts], ['The north coast', '/?project=f1', true, []]);
      });
    });

    await t.test('a chat at work in one film is asked nothing about a part of the same name in another, and stands in no line of it', async () => {
      const now = () => new Date().toISOString();
      const answers = (name) => ({
        '/api/board/agents': () => ({ time: now(), agents: [{ role: 'film', name: 'Film', state: 'idle', doing: null, title: 'Pacing pass', lane: 'lane-one', works: 1 }] }),
        '/api/board/agents/film': () => ({ role: 'film', name: 'Film', works: [{ event: 1, time: now(), role: 'film', name: 'Film', lane: 'lane-one', title: 'Pacing pass', project: 'f1', class: 'D' }] }),
        '/api/board/lanes': () => ({ lanes: [{ lane: 'lane-one', calls: 3, last_call: now(), first_call: now(), model: null, work: { project: 'f1', scene: 'p1', scene_name: name } }] }),
      });
      const work = (q) => ({ project: q.get('project'), time: now(), since: now(), asked: {},
        chats: q.get('project') === 'f1' ? [{ id: 'lane-one', keys: ['lane-one'], name: 'Pacing pass', working: true, since: now(), last: now(), helpers: 0, doing: 'Reads the footage', made: [], counts: {}, read: 0, notes: 0 }] : [] });
      const name = severalFilms(three).stories.get('f1').film.children[0].name;
      await onFilms(chrome, three, async ({ p, d, open, until }) => {
        const asks = async () => {
          const of = await p.ev(`const c = [...document.querySelectorAll('.card.part')].find((e) => e.querySelector('.card-name').textContent === ${JSON.stringify(name)}); c.click(); return c.dataset.key;`);
          await pause(400);
          await p.ev("dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }))");
          await pause(300);
          const says = await p.ev("return document.querySelector('.chapter-ask-field').placeholder");
          await p.key('Esc', 200);
          return [of, says];
        };
        const first = await asks();
        assert.deepEqual(first, ['part:p1', 'Ask \u201cPacing pass\u201d']);
        // The button at the right counts who works in this film alone, from the first moment of the other.
        await p.wait("return document.querySelector('.place-button')?.textContent === '1 working'");
        await p.ev(`window.__wrong = 0; window.__right = 0; const look = () => { const on = !document.querySelector('.coming') && document.querySelector('.tab.on .frame-title')?.textContent === 'Harbour in winter'; const says = document.querySelector('.place-button')?.textContent;
          if (on && says === '1 working') window.__wrong++; else if (on && says) window.__right++; requestAnimationFrame(look); }; look();`);
        await open();
        await p.press('[data-key="film:f2"]', 0);
        await until('the second film', (x) => x.title === 'Harbour in winter');
        await pause(600);
        const line = await p.ev('return [window.__wrong, window.__right > 5]');
        assert.deepEqual(line, [0, true]);
        const second = await asks();
        assert.match(second[0], /^part:p1\d\d$/);
        assert.doesNotMatch(second[1], /Pacing pass/);
        assert.deepEqual(d.acts, []);
      }, { answers: { ...answers(name), '/api/board/agent-work': work } });
    });

    await t.test('the cut of the film he left is not shown on another, also where that one\u2019s could not be read; and the parts he had open there are not', async () => {
      const cut = { project: 'f1', newest: 'cut-1', cuts: [{ name: 'cut-1', told: 'All of it.', date: null, newest: true, changed: { first: true, shots: 0, parts: [] }, picture: null }],
        cut: { name: 'cut-1', told: 'All of it.', date: null, duration_s: 4, video_url: null, small_url: null, parts: [{ name: 'Coast', start_s: 0, end_s: 4 }], shots: [{ index: 1, part: 'Coast', kind: 'pic', media: 'a', asset: null, in_s: 0, out_s: 4, src_in_s: null, src_out_s: null, picture: null }], said: [], kept: [], lost: [] } };
      await onFilms(chrome, three, async ({ p }) => {
        const shown = () => p.ev("const e = document.querySelector('.cut'); return e && !e.hidden ? e.querySelector('.cut-part-name').textContent : null;");
        const go = async (id, title) => { await p.ev(`history.pushState({}, '', '/?project=${id}'); dispatchEvent(new PopStateEvent('popstate'))`); await p.wait(`return document.querySelector('.tab.on .frame-title')?.textContent === ${JSON.stringify(title)}`); await pause(400); };
        await p.wait("return !!document.querySelector('.cut:not([hidden])')");
        assert.equal(await shown(), 'Coast');
        await go('f2', 'Harbour in winter');
        assert.equal(await shown(), null);
        assert.equal(await p.ev("return document.querySelectorAll('.cut').length"), 0, 'and it is gone from the page');
        // P brings the parts in front of the cut. Another film, and this one again, open on their cut.
        await go('f1', 'The north coast');
        await p.key('p');
        assert.equal(await shown(), null);
        await go('f3', 'Ten years of the bakery');
        await go('f1', 'The north coast');
        assert.equal(await shown(), 'Coast');
      }, { answers: { '/api/board/film-cut': (q) => (q.get('project') === 'f1' ? cut : null) } });
    });

    await t.test('an address with no film opens the one he last looked at here, else the newest worked on', async () => {
      await onFilms(chrome, three, async ({ seen }) => assert.equal((await seen()).title, 'The north coast'));
      await onFilms(chrome, three, async ({ seen }) => assert.equal((await seen()).title, 'Ten years of the bakery'), { before: "localStorage.setItem('cut0.film', 'f3');" });
      await onFilms(chrome, three, async ({ seen }) => assert.equal((await seen()).title, 'Harbour in winter'), { before: "localStorage.setItem('cut0.film', 'f3');", path: '?project=f2' });
      await onFilms(chrome, three, async ({ seen }) => assert.equal((await seen()).title, 'The north coast'), { before: "localStorage.setItem('cut0.film', 'gone');" });
    });

    await t.test('one film, and forty: two rows, the others scroll in their place; a long name ends in dots; one with nothing in it has no card', async () => {
      await onFilms(chrome, { n: 1 }, async ({ open }) => assert.deepEqual((await open()).films, ['The north coast', 'New Film']));
      await onFilms(chrome, { n: 40, more: (i) => ({ holds: i !== 4 }) }, async ({ p, open, seen }) => {
        const s = await open();
        assert.deepEqual([s.films.length, s.scrolls, s.at], [40, true, 0]);
        const box = await p.ev("const b = document.querySelector('.films-box').getBoundingClientRect(); const c = document.querySelector('.films .card').getBoundingClientRect(); const bar = document.querySelector('.frame-commands').getBoundingClientRect(); const n = document.querySelectorAll('.films .card-name')[4]; return { rows: b.height / c.height, foot: bar.top - b.bottom, dots: n.scrollWidth > n.clientWidth && getComputedStyle(n).textOverflow === 'ellipsis' && n.clientHeight < 24 };");
        assert.ok(box.rows > 2 && box.rows < 3 && box.foot >= 0 && box.dots, JSON.stringify(box));
        for (const k of [...Array(8).fill('Down'), ...Array(5).fill('Right')]) await p.key(k, 30);
        const last = await seen();
        assert.ok(last.at > 0 && last.held === 'film:new', JSON.stringify([last.at, last.held]));
        const whole = await p.ev("const b = document.querySelector('.films-box').getBoundingClientRect(); const c = document.querySelector('[data-key=\"film:new\"]').getBoundingClientRect(); return c.top >= b.top && c.bottom <= b.bottom;");
        assert.equal(whole, true);
      });
    });
  } finally { await chrome.close(); }
});
