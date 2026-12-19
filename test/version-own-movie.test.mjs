// A version that comes with its own finished movie has a picture before anything is played, in headless
// Chrome on a stand-in daemon with a made-up film: its preview has no request, for cut0 did not make it,
// and the board asks for the still the story read names (docs/reference/story.md). So has one whose movie
// cannot be played, and a part that plays such a movie on the film itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { realFilm, PICS } from './canvas-clean-real.mjs';
import { serveReal, stillsFrom } from './canvas-clean-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const RIGHT = ['ArrowRight', 'ArrowRight', 39];
// The first shot of each movie, and the made-up picture it has.
const CLIPS = { plays: ['a00000000000000b1', 2], fails: ['a00000000000000b2', 4], film: ['a00000000000000b3', 6] };
for (const [clip, pic] of Object.values(CLIPS)) PICS[clip] = pic;
const movie = (id, status, [asset]) => ({ id, status, ...(status === 'ready' ? { url: '/media/fixture/clip.mp4' } : {}), still: { project: 'film', recipe: 'range', of: { asset, in: 3, out: 3.5 } } });

test('a version with its own movie shows its first picture before it is played', { skip, timeout: 120000 }, async () => {
  const story = realFilm();
  const part = story.film.children.find((c) => c.id === 'p5');
  const made = part.choices[0].options;
  for (const [id, preview] of [['own-1', movie('mv-1', 'ready', CLIPS.plays)], ['own-2', movie('mv-2', 'failed', CLIPS.fails)]]) {
    made.push({ ...made.at(-1), id, branch: id, label: id, state: 'done', side: { branch: id }, preview });
  }
  story.film.children.find((c) => c.id === 'p4').preview = movie('mv-film', 'ready', CLIPS.film);
  const d = await serveReal(story);
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab();
    const errors = [];
    tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: stillsFrom(PICS) });
    await tab.navigate(`${d.url}#code=made-up`);
    const ev = (js) => tab.evaluate(`(() => { ${js} })()`);
    const until = async (js) => { for (let i = 0; i < 150; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); } return null; };
    const picture = (sel) => `const i = [...document.querySelectorAll('${sel} img')].find((x) => x.naturalWidth > 0); return i ? i.src.split('/').pop().split('?')[0] : null;`;
    assert.equal(await until(picture('.chapters .item[data-key="part:p4"]')), 'clean-6.png', 'on the film');
    const at = (await ev("return document.querySelector('main').dataset.parts;")).split(' ').indexOf('p5');
    for (let k = 0; k < 20 && await ev("return document.querySelector('main').dataset.chosen;") !== String(at); k++) {
      for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: RIGHT[0], code: RIGHT[1], windowsVirtualKeyCode: RIGHT[2] });
      await pause(150);
    }
    assert.equal(await until(picture('.chapter-versions .item.vrow[data-key$="own-1"]')), 'clean-2.png', 'one that plays');
    assert.equal(await until(picture('.chapter-versions .item.vrow[data-key$="own-2"]')), 'clean-4.png', 'one whose movie cannot be played');
    assert.equal(await ev("return document.querySelectorAll('video').length;"), 0, 'nothing was played for it');
    assert.deepEqual(errors, []);
  } finally {
    await chrome.close();
    await d.close?.();
  }
});
