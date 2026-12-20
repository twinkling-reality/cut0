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
// What he said as the card of what is known has it: its row, or all of it.
const PAGE = `const k = document.querySelector('.film-known'); const row = k.querySelector('[data-row="You said"] dd'); const t = (e) => [...e.querySelectorAll('p, button')].map((x) => x.textContent);
  return { row: row && t(row), all: [...k.querySelectorAll('[data-said]')].map((e) => [e.querySelector('dt').textContent, ...t(e)]), name: k.querySelector('.facts-name').textContent, cut: [...k.querySelectorAll('[data-said] dd')].some((e) => e.scrollHeight > e.clientHeight + 1),
    inside: k.getBoundingClientRect().bottom <= document.querySelector('.chapter-fixed .frame-commands').getBoundingClientRect().top };`;

test('what he said about a shot is found by its clip and where the two ranges share any of it', () => {
  const at = (id, clip, a, b) => ({ id, text: id, shot: { clip, in_s: a, out_s: b } });
  const list = [at('here', 'a1', 2, 5), at('next to it', 'a1', 5, 7), at('a copy', 'a2', 3, 4), at('another', 'a9', 2, 5), { id: 'no shot', text: 'x' }, at('all of the clip', 'a1', 0, null)];
  assert.deepEqual(saidOfShot(list, { clips: ['a1', 'a2'], in_s: 1, out_s: 5 }).map((x) => x.id), ['here', 'a copy', 'all of the clip']);
});

test('an ask to an agent that names no part is not told as his word on the film', () => {
  const list = [{ id: 'k1', how: 'ask', text: 'Please start again.', part: 'film' }, { id: 'k2', how: 'ask', text: 'Shorter.', part: 'p1' }, { id: 'w1', how: 'words', text: 'No narrator.', part: 'film' }];
  assert.deepEqual(saidOfFilm(list, { placed: (x) => x.part }).map((x) => x.id), ['w1']);
});

test('what he said of a part stands with its version in the film, the newest, and all of it one press away', { skip, timeout: 240000 }, async (t) => {
  const chrome = await launchChrome();
  const f = waitingFilm([]);
  f.answers['/api/board/said'] = { project: 'film', said: [...OF_PART, ...OF_FILM] };
  const d = await serveReal(f.story, { answers: f.answers });
  t.after(async () => { await chrome.close(); await d.close(); });
  for (const [width, height] of [[1380, 800], [1180, 700]]) {
    const p = await openPage(chrome, d.url, { width, height });
    await p.ready();
    await p.press('.card[data-key="part:p1"]', 800);
    let s = await p.ev(PAGE);
    assert.deepEqual([s.row, s.all, s.inside], [['Her laugh, not mine.', 'and 4 more'], [], true], `${width}`);
    await p.press('.film-known .said-more', 500);
    s = await p.ev(PAGE);
    assert.match(s.name, /^You said of /);
    assert.deepEqual(s.all, [['9 Jan', 'Her laugh, not mine.'], ['8 Jan', 'Who tells the story of the rain?', 'Nobody. We hear the wipers.'], ['7 Jan', 'No music yet.'], ['7 Jan', LONG], ['5 Jan', 'Can it end before the rain starts?']], `${width}: an answer under its question`);
    assert.ok(!s.cut && s.inside, `${width}: whole, and over the commands`);
    await p.key('Esc', 500);
    s = await p.ev(PAGE);
    assert.deepEqual([s.row?.length, s.all], [2, []], `${width}: Escape goes back to what is known`);
    // The next part has nothing of the first one's.
    await p.press('.card[data-key="part:p2"]', 800);
    assert.equal((await p.ev(PAGE)).row, null);
    assert.deepEqual(p.errors, []);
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
