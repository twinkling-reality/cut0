// What the owner said in words stands where he said it (src/board/said.js), read off the page in headless
// Chrome on made-up films: in the facts of a part, with the film, and at a shot in Shots. Skipped with a
// reason when Chrome is not installed, or with CUT0_TEST_CHROME=0.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { waitingFilm } from './next-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { openPage as openShotsPage, serveShots, madeStory, madeShots } from './shots-made.mjs';
import { saidOfFilm, saidOfShot } from '../src/board/said.js';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const day = (n) => `2026-01-${String(n).padStart(2, '0')}T10:00:00Z`;
const LONG = 'The valley opens three times now. Keep the one where the cloud moves and let the other two go, even if the song gets shorter for it, because by the third time nobody looks up any more.';
const OF_PART = [
  { id: 'k9', how: 'ask', text: 'Her laugh, not mine.', time: day(9), part: 'p1' },
  { id: 'e8', how: 'answer', text: 'Nobody. We hear the wipers.', time: day(8), part: 'p1', question: 'Who tells the story of the rain?' },
  { id: 'k7', how: 'ask', text: 'No music yet.', time: day(7), part: 'p1' },
  { id: 't6', how: 'note', text: LONG, time: day(7), part: 'p1' },
  { id: 'k5', how: 'ask', text: 'Can it end before the rain starts?', time: day(5), part: 'p1' },
];
const OF_FILM = [{ id: 'w4', how: 'words', text: 'Nobody explains the plot.', time: day(4), part: 'film' }, { id: 'w3', how: 'words', text: 'The sea is heard before it is seen.', time: day(3), part: 'film' }];
const PAGE = `const lines = (e) => [...e.querySelectorAll('.said-before, .said-of, .said-words, .said-more')].map((x) => x.textContent);
  const open = document.querySelector('.chapter-said');
  return { facts: Object.fromEntries([...document.querySelectorAll('.chapter-reading .reading-list dd')].filter((e) => !e.closest('.chapter-said')).map((e) => [e.previousElementSibling.textContent, e.matches('.reading-yours') ? lines(e) : e.textContent])),
    open: open && { name: open.querySelector('.said-name').textContent, lines: lines(open), days: [...open.querySelectorAll('dt')].map((e) => e.textContent), cut: [...open.querySelectorAll('.said-words')].some((e) => e.scrollHeight > e.clientHeight + 1) },
    esc: [...document.querySelectorAll('.chapter-fixed .frame-command')].filter((e) => e.querySelector('.frame-key').textContent === 'Esc').map((e) => e.querySelector('.frame-label').textContent) };`;

test('what he said about a shot is found by its clip and where the two ranges share any of it', () => {
  const at = (id, clip, a, b) => ({ id, text: id, shot: { clip, in_s: a, out_s: b } });
  const list = [at('here', 'a1', 2, 5), at('next to it', 'a1', 5, 7), at('a copy', 'a2', 3, 4), at('another', 'a9', 2, 5), { id: 'no shot', text: 'x' }, at('all of the clip', 'a1', 0, null)];
  assert.deepEqual(saidOfShot(list, { clips: ['a1', 'a2'], in_s: 1, out_s: 5 }).map((x) => x.id), ['here', 'a copy', 'all of the clip']);
});

test('an ask to an agent that names no part is not told as his word on the film', () => {
  const list = [{ id: 'k1', how: 'ask', text: 'Please start again.', part: 'film' }, { id: 'k2', how: 'ask', text: 'Shorter.', part: 'p1' }, { id: 'w1', how: 'words', text: 'No narrator.', part: 'film' }];
  assert.deepEqual(saidOfFilm(list, { placed: (x) => x.part }).map((x) => x.id), ['w1']);
});

test('what he said of a part stands in its facts, three of them and how many more, and what he said of the film with the film', { skip, timeout: 240000 }, async (t) => {
  const chrome = await launchChrome();
  const f = waitingFilm([]);
  f.answers['/api/board/said'] = { project: 'film', said: [...OF_PART, ...OF_FILM] };
  const d = await serveReal(f.story, { answers: f.answers });
  t.after(async () => { await chrome.close(); await d.close(); });
  const p = await openPage(chrome, d.url, { width: 1380, height: 1000 });
  await p.ready();
  let s = await p.ev(PAGE);
  assert.deepEqual(s.facts['You said'], ['Her laugh, not mine.', 'Who tells the story of the rain?', 'Nobody. We hear the wipers.', 'No music yet.', 'and 2 more'], 'the newest three, an answer under its question');
  assert.ok(s.facts.Film.includes('You said \u201cNobody explains the plot.\u201d') && s.facts.Film.at(-1) === 'and 1 more', `with the film: ${s.facts.Film}`);
  assert.equal(s.open, null);
  await p.press('.reading-yours[data-of="part"] .said-more');
  s = await p.ev(PAGE);
  assert.match(s.open.name, /^You said of /);
  assert.deepEqual(s.open.lines, ['Her laugh, not mine.', 'Who tells the story of the rain?', 'Nobody. We hear the wipers.', 'No music yet.', LONG, 'Can it end before the rain starts?']);
  assert.deepEqual(s.open.days, ['9 Jan', '8 Jan', '7 Jan', '', '5 Jan']);
  assert.equal(s.open.cut, false);
  assert.equal(s.facts['You said'], undefined);
  assert.deepEqual(s.esc, ['Close']);
  await p.key('Esc');
  s = await p.ev(PAGE);
  assert.equal(s.open, null);
  assert.equal(s.facts['You said'].length, 5);
  await p.press('.reading-yours[data-of="film"] .said-more');
  s = await p.ev(PAGE);
  assert.deepEqual([s.open.name, s.open.lines], ['You said of the film', OF_FILM.map((x) => x.text)]);
  await p.key('Right', 900);
  s = await p.ev(PAGE);
  assert.deepEqual([s.open, s.facts['You said']], [null, undefined]);
  assert.deepEqual(p.errors, []);
});

test('in a low window his words give way before they reach the corner, and say how many are left out', { skip, timeout: 240000 }, async (t) => {
  const chrome = await launchChrome();
  const f = waitingFilm([]);
  f.answers['/api/board/said'] = { project: 'film', said: [...OF_PART, ...OF_FILM] };
  const d = await serveReal(f.story, { answers: f.answers });
  t.after(async () => { await chrome.close(); await d.close(); });
  for (const [width, height] of [[1380, 800], [1100, 700]]) {
    const p = await openPage(chrome, d.url, { width, height });
    await p.ready();
    const at = await p.ev(`const c = document.querySelector('.chapter-reading').getBoundingClientRect(); const bar = document.querySelector('.chapter-fixed .frame-commands').getBoundingClientRect();
      const rows = [...document.querySelectorAll('.chapter-reading dd')]; return { foot: Math.max(...rows.map((e) => e.getBoundingClientRect().bottom)), bar: bar.top, more: document.querySelector('.reading-yours[data-of="part"] .said-more')?.textContent ?? null, said: document.querySelectorAll('.reading-yours[data-of="part"] .said-one').length };`);
    assert.ok(at.foot <= at.bar, `${width}: the facts end at ${at.foot}, the corner starts at ${at.bar}`);
    assert.ok(at.said >= 1, `${width}: ${at.said}`);
    assert.equal(at.more, `and ${5 - at.said} more`, `${width}`);
    await p.close();
  }
});

test('what he said of one shot stands at that shot in Shots', { skip, timeout: 240000 }, async (t) => {
  const chrome = await launchChrome();
  const shots = madeShots();
  const ref = Object.keys(shots).find((k) => k.startsWith('version=') && Array.isArray(shots[k]) && shots[k].length > 3 && shots[k][1].clip);
  const [first, at] = shots[ref];
  const of = (id, text, n, s = at) => ({ id, how: 'ask', text, time: day(n), part: 'film', shot: { clip: s.clip, in_s: s.source_in_s, out_s: s.source_out_s } });
  const said = [of('k9', 'Her laugh, not mine.', 9), of('k8', 'Hold it until she looks away.', 8), of('k7', LONG, 7), of('k6', 'No music yet.', 6), of('k5', 'The first one is enough here.', 5, first)];
  const d = await serveShots({ story: madeStory(), shots, said });
  t.after(async () => { await chrome.close(); await d.close(); });
  const p = await openShotsPage(chrome, `${d.url}shots-test.html#${ref.slice(8)}`, { width: 1380, height: 800 });
  await p.wait("return document.querySelectorAll('.sv-tile img').length > 2");
  const FACT = "const e = document.querySelector('.sv-rows dd[data-row=said]'); return e && [...e.querySelectorAll('.said-words, .said-more')].map((x) => x.textContent);";
  assert.equal(await p.ev(FACT), null, 'nothing at the version itself');
  await p.key('right', 400);
  assert.deepEqual(await p.ev(FACT), ['The first one is enough here.']);
  await p.key('right', 400);
  assert.deepEqual(await p.ev(FACT), ['Her laugh, not mine.', 'Hold it until she looks away.', LONG, 'and 1 more']);
  await p.ev("document.querySelector('.sv-rows .said-more').click();");
  await pause(300);
  assert.deepEqual(await p.ev(FACT), ['Her laugh, not mine.', 'Hold it until she looks away.', LONG, 'No music yet.']);
  assert.deepEqual(d.refused.filter((x) => !x.includes('/media/fixture/')), []);
});
