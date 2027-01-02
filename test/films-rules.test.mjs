// His films (src/board/films.js) over the screen a film opens on that holds nothing yet, where the rules of his
// earlier films stand (src/board/first-rules.js): the keys go to the cards while those are open, and nothing of the
// rules is left on the film he opens. On a real test daemon in headless Chrome; films, clips and words are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { openPage, pause } from './next-page.mjs';
import { madeActs, FILM } from './acts-made.mjs';
import { eightVersions, learned } from './over-time-made.mjs';
import { DAEMON } from '../src/store.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';

test('the rules of his earlier films step away for his films, and stay with the film that holds nothing', { skip, timeout: 240000 }, async () => {
  const m = await madeActs('films-rules');
  const chrome = await launchChrome();
  try {
    await eightVersions(m);
    await learned(m);
    m.d.store.createProject(DAEMON, { id: 'harbour', title: 'The harbour wall' });
    const p = await openPage(chrome, m.d.bootstrap.replace('/#', '/?project=harbour#'), { width: 1440, height: 900, hash: '', pictures: false });
    const see = () => p.ev(`const e = document.querySelector('.first-rules'); const mark = [...document.querySelectorAll('.films .chapter-mark')].find((x) => x.style.display !== 'none');
      return { rules: e ? getComputedStyle(e.closest('.plane > *') ?? e).opacity : null, open: e?.querySelector('.first-rule.open .first-rules-text')?.textContent ?? null, films: [...document.querySelectorAll('.films .card-name, .films .frame-label')].map((x) => x.textContent), held: mark?.dataset.key ?? null, title: document.querySelector('.frame-title')?.textContent }`);
    const until = async (what, f) => { let s; for (let i = 0; i < 100; i++) { s = await see(); if (f(s)) return s; await pause(60); } assert.fail(`${what}: ${JSON.stringify(s)}`); };
    await p.wait("return !!document.querySelector('.first-rules.shut')");
    await p.press('.first-rules.shut .first-rules-row', 200);
    const was = await until('the rules', (s) => s.open);
    await p.press('.tab-all > .tab-go', 500);
    // The newest worked on stands first; this one is there for he is in it.
    let s = await until('his films', (x) => x.films.length === 4 && x.rules === '0');
    assert.ok(s.films.includes('The harbour wall') && s.films.includes('The lantern boat') && s.films.at(-1) === 'New Film', s.films.join());
    assert.equal(s.held, 'film:harbour');
    const at = s.films.indexOf('The lantern boat') - s.films.indexOf('The harbour wall');
    // Down goes to the row below, where a new film is, and up again; the rules under them stay as they are.
    await p.key('Down', 100); await p.key('Up', 100);
    s = await p.key(at > 0 ? 'Right' : 'Left', 100).then(see);
    assert.deepEqual([s.held, s.open], [`film:${FILM}`, was.open], 'the arrows are the cards\' while they are open');
    await p.key('Return', 0);
    s = await until('the first film', (x) => x.title === 'The lantern boat');
    await pause(800);
    s = await see();
    assert.deepEqual([s.rules, s.films], [null, []]);
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await m.stop(); }
});
