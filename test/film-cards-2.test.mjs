// The Film page as a person uses it (src/board/chapters.js), in headless Chrome on a made-up film: the parts
// as cards in the film's order; a press on one opens its other versions and what is known of the one in the
// film; the blue line says which version that is, and moves as another is put in the film; a note he gave on a
// version opens its entry in Learned; what plays, the older versions, the film's own facts, the address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { cardsFilm, painted } from './film-cards-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SEEN = `const shown = (e) => !!e && getComputedStyle(e).visibility !== 'hidden'; const text = (s) => document.querySelector(s)?.textContent ?? null;
  const blue = getComputedStyle(document.documentElement).getPropertyValue('--film-line').trim();
  const rgb = (c) => { const d = document.createElement('i'); d.style.color = c; document.body.append(d); const v = getComputedStyle(d).color; d.remove(); return v; };
  return { parts: [...document.querySelectorAll('.card.part')].map((e) => e.querySelector('.card-name').textContent), open: document.querySelector('.card.part.open')?.dataset.key ?? null,
    versions: [...document.querySelectorAll('.card.version')].map((e) => ({ does: e.querySelector('.card-does').textContent, end: [...e.querySelectorAll('.card-end')].map((x) => x.textContent).join(' '), key: e.dataset.key })),
    older: text('.card.older'), known: shown(document.querySelector('.film-known')) ? { name: text('.film-known .facts-name'), small: text('.film-known .facts-small'), rows: [...document.querySelectorAll('.film-known .facts-rows > div')].map((e) => [e.dataset.row, e.querySelector('dd').textContent]),
      acts: [...document.querySelectorAll('.film-known .act')].map((e) => e.textContent) } : null,
    routes: [...document.querySelectorAll('.film-routes path')].map((e) => ({ to: e.dataset.to ?? null, blue: getComputedStyle(e).stroke === rgb(blue) })),
    marked: [...document.querySelectorAll('.chapter-mark')].find((m) => m.style.display !== 'none')?.dataset.key ?? null, cmds: [...document.querySelectorAll('.frame-commands .frame-command')].map((c) => c.dataset.command),
    hash: location.hash, player: document.querySelector('.film-player') ? { part: text('.player-part'), does: text('.player-does'), end: text('.film-player .card-end') } : null,
    about: document.querySelector('.film-about') ? [...document.querySelectorAll('.film-about [data-row]')].map((e) => [e.dataset.row, e.querySelector('dd').textContent]) : null, scrolls: document.scrollingElement.scrollHeight > innerHeight || document.scrollingElement.scrollWidth > innerWidth };`;

async function onFilm(chrome, film, use, { more = {}, size = [1380, 800], clip = null } = {}) {
  const d = await serveReal(film.story, { answers: { ...film.answers, ...more }, clip });
  const p = await openPage(chrome, d.url, { width: size[0], height: size[1], pictures: false, clock: painted(film.paint, film.late) });
  try {
    await p.wait(`return document.querySelectorAll('.card.part .item img').length >= ${film.story.film.children.length}`);
    await pause(500);
    await use(p, () => p.ev(SEEN), d);
    assert.deepEqual(p.errors, []);
  } finally { await p.close(); await d.close(); }
}

test('the Film page: the film as cards, a part opened by a press, its versions and which of them is in the film', { skip, timeout: 600000 }, async (t) => {
  const chrome = await launchChrome();
  try {
    await t.test('at rest only the film, in order; nothing else is open and nothing scrolls', async () => {
      await onFilm(chrome, cardsFilm(), async (p, seen) => {
        const s = await seen();
        assert.deepEqual(s.parts, ['Dawn', 'Ferry', 'Valley', 'The long drive north', 'Harbour', 'Low tide', 'Market', 'Rain', 'Ridge', 'Home']);
        assert.deepEqual([s.open, s.known, s.versions, s.routes, s.marked, s.about, s.player, s.scrolls, s.hash], [null, null, [], [], null, null, null, false, '']);
      });
    });

    await t.test('a press opens a part: the version in the film on the blue line, each other on a grey one; the ground closes it', async () => {
      await onFilm(chrome, cardsFilm(), async (p, seen) => {
        await p.press('.card[data-key="part:p3"]', 900);
        let s = await seen();
        assert.equal(s.open, 'part:p3');
        assert.equal(s.marked, 'part:p3');
        assert.deepEqual(s.known, { name: 'Walk down into the valley in the rain', small: s.known.small, rows: [['Why', 'The rain makes the green read as earned.'], ['Technique', 'Cutting on the beat, Jump cut']], acts: ['Play', 'Shots'] });
        assert.match(s.known.small, /^In the film now, v3, \d+ \w+, 12 shots$/);
        assert.deepEqual(s.versions.map((v) => v.end), ['v5', 'v4', 'v2', 'v1']);
        assert.ok(s.versions.every((v) => v.does && !/^v\d/.test(v.does)), 'a version is named for what it does');
        assert.deepEqual(s.routes, [...s.versions.map((v) => ({ to: v.key, blue: false })), { to: 'known', blue: true }]);
        assert.equal(s.hash, '#/part/p3');
        // Another one looked at: the blue stays with the one in the film, so no line of the others is blue.
        await p.press('.card.version:nth-of-type(n)[data-key$="p3-v4"]', 700);
        s = await seen();
        assert.equal(s.marked, 'vrow:p3-v4');
        assert.match(s.known.small, /^Not in the film, v4, /);
        assert.deepEqual(s.known.acts, ['Use this version', 'Play', 'Shots']);
        assert.ok(s.routes.length === 5 && s.routes.every((r) => !r.blue), JSON.stringify(s.routes));
        // A part in another row opens in its place; the ground closes it.
        await p.press('.card[data-key="part:p9"]', 900);
        s = await seen();
        assert.deepEqual([s.open, s.versions.length], ['part:p9', 2]);
        await p.ev("document.querySelector('.plane').click();");
        await pause(500);
        s = await seen();
        assert.deepEqual([s.open, s.known, s.versions, s.routes, s.hash], [null, null, [], [], '']);
      });
    });

    await t.test('the blue line moves to the version he puts in the film', async () => {
      const film = cardsFilm();
      await onFilm(chrome, film, async (p, seen, d) => {
        await p.press('.card[data-key="part:p3"]', 900);
        await p.press('.card.version[data-key$="p3-v4"]', 600);
        // What cut0 says once it has taken the pick.
        film.story.film.children[2].choices[0].options.forEach((v) => { v.current = v.id === 'p3-v4'; });
        await p.press('.film-known [data-command="use"]', 1800);
        assert.equal(d.acts.length, 1);
        const s = await seen();
        assert.match(s.known.small, /^In the film now, v4, /);
        assert.deepEqual(s.routes.filter((r) => r.blue).map((r) => r.to), ['known']);
        assert.deepEqual(s.versions.map((v) => v.end), ['v5', 'v3', 'v2', 'v1'], 'the one it takes the place of hangs with the others');
      });
    });

    await t.test('his words about a version stand on it, and open what he learned from them; a guess stands on none', async () => {
      const film = cardsFilm();
      await onFilm(chrome, film, async (p, seen) => {
        await p.press('.card[data-key="part:p3"]', 900);
        assert.ok(!(await seen()).known.rows.some(([k]) => k === 'You said'));
        await p.press('.card.version[data-key$="p3-v5"]', 600);
        assert.deepEqual((await seen()).known.rows.filter(([k]) => k === 'You said'), [['You said', 'You cut him off in the middle of a wordLearned']]);
        await p.press('.facts-note', 900);
        assert.equal(await p.ev("return [...document.querySelectorAll('.frame-views')].at(-1)?.dataset.here ?? null;"), 'techniques');
      });
      const guess = structuredClone(film.answers['/api/board/learned']);
      guess.entries[0].note.guess = true;
      await onFilm(chrome, cardsFilm(), async (p, seen) => {
        await p.press('.card[data-key="part:p3"]', 900);
        await p.press('.card.version[data-key$="p3-v5"]', 600);
        assert.ok(!(await seen()).known.rows.some(([k]) => k === 'You said'));
      }, { more: { '/api/board/learned': guess } });
    });

    await t.test('1, 2, 5, 12 and 40 versions: each has its line, and the older ones open in the same place', async () => {
      await onFilm(chrome, cardsFilm({ n: 5, counts: [1, 2, 5, 12, 40] }), async (p, seen) => {
        for (const [part, others, older] of [['p1', 0, null], ['p2', 1, null], ['p3', 4, null], ['p4', 4, '7 older'], ['p5', 4, '35 older']]) {
          await p.press(`.card[data-key="part:${part}"]`, 900);
          const s = await seen();
          assert.deepEqual([s.open, s.versions.length, s.older], [`part:${part}`, others, older], part);
          assert.equal(s.routes.length, others + (older ? 1 : 0) + 1, `${part}: a line to each, and the blue one`);
        }
        await p.press('.card.older', 700);
        let s = await seen();
        assert.deepEqual([s.versions.length, s.older], [39, null]);
        await p.ev("document.querySelector('.film-older').scrollTop = 99999;");
        await p.press('.card.version:last-of-type', 600);
        s = await seen();
        assert.match(s.known.small, /^Not in the film, v1, /);
        assert.ok(await p.ev("return document.querySelector('.film-older').scrollTop > 100;"), 'the place stays where he scrolled it');
        await p.key('Esc', 500);
        s = await seen();
        assert.deepEqual([s.open, s.versions.length, s.older], ['part:p5', 4, '35 older']);
      });
    });

    await t.test('with the keys alone: along the cards, Return opens, Down to a version, Escape closes', async () => {
      await onFilm(chrome, cardsFilm(), async (p, seen) => {
        await p.key('Right');
        await p.key('Right');
        let s = await seen();
        assert.deepEqual([s.open, s.marked], [null, 'part:p3'], 'the keys open nothing by themselves');
        await p.key('Return', 800);
        assert.equal((await seen()).open, 'part:p3');
        await p.key('Down');
        await p.key('Right');
        assert.equal((await seen()).marked, 'vrow:p3-v4');
        assert.ok((await seen()).cmds.length <= 2);
        await p.key('Esc', 800);
        s = await seen();
        assert.deepEqual([s.open, s.marked], [null, 'part:p3']);
      });
    });

    await t.test('the address opens the part that was open', async () => {
      await onFilm(chrome, cardsFilm(), async (p, seen) => {
        await p.ev("history.replaceState(null, '', '#/part/p7'); location.reload();");
        await p.wait("return document.querySelector('.card.part.open .item img')");
        assert.deepEqual([(await seen()).open, (await seen()).hash], ['part:p7', '#/part/p7']);
      });
    });

    await t.test('behind the film\'s name what is known of all of it; an errand to an agent is not among what he said', async () => {
      const said = { said: [{ id: 'a1', how: 'ask', text: 'Tell me when the next one is there', time: '2026-01-03T10:00:00Z', part: 'film' }, { id: 'n1', how: 'note', text: 'Nobody explains the place, we see it', time: '2026-01-02T10:00:00Z', part: 'film' }] };
      await onFilm(chrome, cardsFilm(), async (p, seen) => {
        await p.press('.film-name', 500);
        const rows = Object.fromEntries((await seen()).about);
        assert.deepEqual([rows['The film'], rows['You said']], ['Four friends go up the coast and come back quieter.', 'Nobody explains the place, we see it']);
        await p.key('Esc');
        assert.equal((await seen()).about, null);
      }, { more: { '/api/board/said': said } });
    });

    await t.test('versions called by words, with and without something that waits: each says in its first line what it does', async () => {
      const gone = { keeps: { broken: [{ check: 'k1', state: 'gone' }] } };
      const also = { 'p3-v4': { label: 'Over the top in the rain and down again' }, 'p3-v6': { label: 'No words until the radio is on' }, 'p3-v5': { label: 'Boats first', ...gone }, 'p3-v3': gone,
        'p3-v2': { label: 'Slow walk', direction: 'Slow walk down to the water, and nobody speaks' } };
      for (const upright of [true, false]) for (const size of [[1440, 900], [1280, 720], [1728, 1000]]) {
        await onFilm(chrome, cardsFilm({ upright, counts: [3, 1, 6, 2], also }), async (p) => {
          await p.press('.card[data-key="part:p3"]', 900);
          const cards = await p.ev(`return [...document.querySelectorAll('.card.version, .card.part.open')].map((e) => { const c = e.getBoundingClientRect(); const strip = e.querySelector('.card-strip').getBoundingClientRect(); const name = e.querySelector('.card-does, .card-name');
            return { key: e.dataset.key, w: Math.round(c.width), says: name.textContent, share: name.getBoundingClientRect().width / strip.width, rest: [...e.querySelectorAll('.card-end, .card-since')].map((x) => x.textContent),
              out: [...e.querySelectorAll('.card-strip *')].some((x) => x.getBoundingClientRect().right > strip.right + 1 || x.getBoundingClientRect().bottom > c.bottom + 1), whole: name.scrollWidth <= name.clientWidth + 1, stub: [...e.querySelectorAll('.card-since')].some((x) => x.getBoundingClientRect().width < 36) }; });`);
          const why = `${upright ? 'upright, ' : ''}${size.join(' by ')}: ${JSON.stringify(cards)}`;
          const at = (v) => cards.find((c) => c.key.endsWith(v));
          assert.equal(cards.length, 6, why);
          assert.deepEqual(cards.filter((c) => c.out || c.stub || (c.key !== 'part:p3' && c.share < 0.45)).map((c) => c.key), [], why);
          // What waits is said, and the name in words, if what it does does not begin with it and some of it can be read.
          assert.deepEqual([at('p3-v6').rest, at('p3-v5').rest.filter((x) => x !== 'Boats first'), at('p3-v3').rest.toSorted(), at('p3-v2').rest], [['No words until the radio is on'], ['Kept shot gone'], ['Kept shot gone', 'v3'], []], why);
          if (size[0] === 1440) assert.equal(at('p3-v5').rest.includes('Boats first'), !upright, why);
          // A part's own card too small for any of it says how long the part is, as at rest.
          const part = at('part:p3');
          assert.ok(part.whole && part.says === 'Valley' && (part.w < 140 ? part.rest[0] === '1:20' : /^In the film(?: now)?, Over the top in the rain and down again$/.test(part.rest[0])), why);
        }, { size });
      }
    });

    await t.test('the open part says which version is in the film while he looks at another', async () => {
      await onFilm(chrome, cardsFilm(), async (p) => {
        const end = "return document.querySelector('.card.part[data-key=\"part:p3\"] .card-end').textContent;";
        await p.press('.card[data-key="part:p3"]', 900);
        assert.equal(await p.ev(end), 'In the film now, v3');
        await p.press('.card.version[data-key$="p3-v5"]', 600);
        assert.equal(await p.ev(end), 'In the film now, v3');
        await p.key('Esc', 700);
        assert.equal(await p.ev(end), '1:20');
      });
    });

    await t.test('six parts with up to 26 versions of 60 shots, long names, none and the same twice, pictures late or never', async () => {
      for (const size of [[1440, 900], [1280, 720], [1728, 1000]]) {
        const film = cardsFilm({ n: 6, counts: [10, 21, 26, 21, 3, 8], long: true, late: true, shots: 60 });
        await onFilm(chrome, film, async (p) => {
          const LOOK = `const on = [...document.querySelectorAll('.card.part, .card.version, .card.older, .film-known')].map((e) => ({ k: e.dataset.key ?? e.className, r: e.getBoundingClientRect(), in: !!e.closest('.film-older') }));
            const hit = []; for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) { const a = on[i].r, b = on[j].r; if (!on[i].in && !on[j].in && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) hit.push([on[i].k, on[j].k]); }
            return { hit, out: on.filter((x) => !x.in && (x.r.left < 0 || x.r.top < 0 || x.r.right > innerWidth || x.r.bottom > innerHeight)).map((x) => x.k), scrolls: document.scrollingElement.scrollHeight > innerHeight,
              rows: [...new Set([...document.querySelectorAll('.card.part')].map((e) => Math.round(e.getBoundingClientRect().top)))].length, words: [...document.querySelectorAll('.card.version')].map((e) => [...e.querySelectorAll('.card-does, .card-since')].map((x) => x.textContent).join(' / ')) };`;
          let s = await p.ev(LOOK);
          assert.deepEqual([s.hit, s.out, s.scrolls, s.rows], [[], [], false, 2], `${size}: at rest, three and three`);
          for (const [part, others] of [['p1', 9], ['p2', 20], ['p3', 25], ['p4', 20], ['p5', 2], ['p6', 7]]) {
            await p.press(`.card[data-key="part:${part}"]`, 900);
            s = await p.ev(LOOK);
            assert.deepEqual([s.hit, s.out, s.scrolls], [[], [], false], `${size}, ${part} open`);
            if (others > 4) await p.press('.card.older', 900);
            s = await p.ev(LOOK);
            assert.deepEqual([s.hit, s.out, s.words.length], [[], [], others], `${size}, all of ${part}`);
            s.words.forEach((w, i) => assert.ok(w && w !== s.words[i + 1], `${part}: two that follow one another never read the same: ${w}`));
          }
        }, { size });
      }
    });

    await t.test('a film of 24 parts is whole in the window, and so it stays with one open', async () => {
      await onFilm(chrome, cardsFilm({ n: 24 }), async (p, seen) => {
        const inside = () => p.ev("return [...document.querySelectorAll('.card.part')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; });");
        assert.ok(await inside());
        await p.press('.card[data-key="part:p20"]', 900);
        assert.ok(await inside());
        assert.equal((await seen()).open, 'part:p20');
      });
    });
  } finally { await chrome.close(); }
});
