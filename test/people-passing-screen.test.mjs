// Who counts, on the screen: PEOPLE in Footage shows those who come back, and under words of their own those who
// are only seen in passing; while clips are still to be read for who is in them, how many stands beside the
// film's name. Made-up people, in a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { madePresence, madeClips, serveBreakdown } from './breakdown-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_BREAKDOWN_SHOTS ?? null;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('six people are the people, who is seen in passing stands apart from them, and a name brings them up', { skip, timeout: 300000 }, async () => {
  const presence = madePresence();
  // Six who come back, the four first in the film among them; all the others are strangers.
  const six = new Set([...presence.film.people.slice(0, 4), ...presence.unused.people.filter((x) => !presence.film.people.some((y) => y.id === x.id)).slice(0, 2)].map((x) => x.id));
  for (const side of [presence.film, presence.unused, ...presence.parts]) {
    for (const x of side.people) if (!six.has(x.id)) x.passing = true;
    side.people.sort((a, b) => !!a.passing - !!b.passing || b.seconds - a.seconds);
  }
  const inFilm = presence.film.people.filter((x) => x.passing).length;
  presence.clips_to_read = 12;
  const d = await serveBreakdown(presence, madeClips());
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab();
    const errors = [];
    tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 800, deviceScaleFactor: 1, mobile: false });
    const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
    const wait = async (js) => { for (let i = 0; i < 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); } throw new Error(`timed out: ${js} ${errors}`); };
    const key = async (k, code, vk) => { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk }); };
    const shot = async (name) => {
      if (!SHOTS) return;
      fs.mkdirSync(SHOTS, { recursive: true });
      await pause(500);
      fs.writeFileSync(path.join(SHOTS, `passing-${name}.png`), Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    };

    await tab.navigate(d.url.replace(/#.*$/, '').replace(/(\?.*)?$/, '?b'));
    await wait("return document.querySelector('.pg-groups .grp-row')");
    assert.equal(await ev("return document.querySelector('.pg-groups .grp-strip[data-section=people] .grp-count').textContent;"), '6', 'the six, and nobody else');
    assert.equal(await ev("return document.querySelector('.pg-count').textContent;"), '12 clips still to be read');
    const lists = "return [...document.querySelectorAll('.pg-groups .grp-row')].map((e) => [e.dataset.row, ...[...e.children].map((x) => x.textContent)]);";
    const notUsed = (yes) => presence.unused.people.filter((x) => !!x.passing === yes).length;
    assert.deepEqual(await ev(lists), [['film:people', 'In the Film', '4'], ['unused:people', 'Not Used', String(notUsed(false))], ['film:passing', 'In the Film', String(inFilm)], ['unused:passing', 'Not Used', String(notUsed(true))]]);
    assert.deepEqual(await ev("const o = [...document.querySelectorAll('.pg-groups .grp-over')]; return [o.length, o[0].textContent, o[0].previousElementSibling.dataset.row, o[0].nextElementSibling.dataset.row];"), [1, 'Seen In Passing', 'unused:people', 'film:passing'], 'those seen in passing stand under their own words');
    await shot('1-people');
    await ev("document.querySelector('.pg-groups .grp-row[data-row=\"film:passing\"]').click();");
    const cells = "return [...document.querySelectorAll('.bd-grid [data-id]')].map((e) => e.dataset.id);";
    const first = presence.film.people.find((x) => x.passing).id;
    await wait(`${cells.replace('return ', 'const c = ')} return c.includes('${first}')`);
    assert.ok((await ev(cells)).every((x) => !six.has(x)));
    await shot('2-passing');
    // One of them gets a name: they are one of the people then.
    await key('r', 'KeyR', 82);
    await wait("return document.activeElement?.classList.contains('bd-rename')");
    await tab.send('Input.insertText', { text: 'Ida' });
    await key('Enter', 'Enter', 13);
    await wait(`${lists.replace('return ', 'const l = ')} return l[0][2] === '5' && l[2][2] === '${inFilm - 1}'`);
    assert.equal(await ev("return document.querySelector('.pg-groups .grp-strip[data-section=people] .grp-count').textContent;"), '1 of 7 named');
    assert.deepEqual(errors, []);
  } finally {
    await chrome.close();
    await d.close();
  }
});
