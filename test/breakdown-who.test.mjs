// The Breakdown asks who somebody is (src/board/breakdown.js): once, of the few in the most footage, at
// their large picture; a name somebody has already is asked back; and a moment that shows somebody else
// is taken from a person in one press. Made-up people, in a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { madePresence, madeClips, madeFaces, madeMoments, serveBreakdown } from './breakdown-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_BREAKDOWN_SHOTS ?? null;
const KEYS = { left: ['ArrowLeft', 37], right: ['ArrowRight', 39], enter: ['Enter', 13], esc: ['Escape', 27], n: ['n', 78, 'KeyN'], r: ['r', 82, 'KeyR'], x: ['x', 88, 'KeyX'] };

test('who somebody is: asked at their picture, of the few seen most, until there is a name or a not now', { skip, timeout: 300000 }, async () => {
  const presence = madePresence();
  const [a, b, c, d4, e5] = presence.film.people;
  const face = (p) => ({ asset: p.sample_still.of.asset, t: Number(p.sample_still.of.in) + 0.5, ...(p.sample_box ? { box: p.sample_box } : {}) });
  for (const side of [presence.film, presence.unused, ...presence.parts]) for (const p of side.people) p.face = face(p);
  a.assets = 3;
  Object.assign(presence, { who_is: [a.id, b.id, c.id, e5.id] });
  presence.names_open = ['Leo', 'Ann'];
  presence.film.spoken = [{ id: a.id, kind: 'person', label: 'Mia', times: 6, first_s: 2 }, { id: 'boat', kind: 'thing', label: 'boat', times: 1, first_s: 9 }];
  const d = await serveBreakdown(presence, madeClips());
  d.morning({ faces: madeFaces(presence), moments: madeMoments(presence) });
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab();
    const errors = [];
    tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 800, deviceScaleFactor: 1, mobile: false });
    await tab.navigate(d.url);
    const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
    const wait = async (js) => { for (let i = 0; i < 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); } throw new Error(`timed out: ${js} ${errors}`); };
    const key = async (k, shift = false) => {
      const [kk, vk, code] = KEYS[k];
      for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: kk, code: code ?? kk, windowsVirtualKeyCode: vk, modifiers: shift ? 8 : 0, ...(type === 'keyDown' && kk.length === 1 ? { text: kk } : {}) });
      await pause(200);
    };
    const shot = async (name) => {
      if (!SHOTS) return;
      fs.mkdirSync(SHOTS, { recursive: true });
      await pause(400);
      fs.writeFileSync(path.join(SHOTS, `who-${name}.png`), Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    };
    const who = "return document.querySelector('.bd-words .bd-who')?.textContent ?? null;";
    const chosen = "return document.querySelector('.bd-words').dataset.id ?? null;";
    const commands = "return [...document.querySelectorAll('.breakdown .frame-command')].map((e) => e.dataset.command + ':' + e.querySelector('.frame-label').textContent);";
    const offers = "return [...document.querySelectorAll('.bd-offers button')].map((e) => e.textContent);";
    const last = () => d.acts.at(-1);
    const title = "return document.querySelector('.bd-words .bd-name')?.textContent ?? null;";
    const numbered = (p) => p.id.replace('person-', 'Person ');

    await wait(`return document.querySelector('.bd-words')?.dataset.id === '${a.id}'`);
    assert.deepEqual([await ev(title), await ev(who)], [numbered(a), 'Who is this?'], 'asked where the picture is, under the number, and nowhere else');
    assert.equal(await ev("return document.querySelector('.bd-groups, .bd-grid').textContent.includes('Who is this');"), false, 'never a list to work through');
    assert.ok((await ev(commands)).includes('later:Not now'));
    assert.equal(await ev("return document.querySelector('.bd-rows dd[data-row=said]')?.textContent ?? null;"), '6 times in the film', 'how often they are spoken of');
    await shot('1-asked');

    // Its top edge is there too: the words it stands over do not cut it.
    const whole = (cls) => `const f = document.querySelector('.${cls}'); const r = f.getBoundingClientRect(); return document.elementFromPoint(r.left + 40, r.top + 1) === f;`;
    assert.equal(await ev(whole('bd-who')), true);

    // A press on the question is where the name is typed. The name goes with the face that was shown.
    await ev("document.querySelector('.bd-who').click();");
    await wait("return document.activeElement?.classList.contains('bd-rename')");
    assert.deepEqual(await ev("return [document.activeElement.placeholder, document.activeElement.value];"), ['Who is this?', ''], 'the number is not a name to change');
    assert.equal(await ev(whole('bd-rename')), true);
    await shot('2-typing');
    await tab.send('Input.insertText', { text: 'Mia' });
    await key('enter');
    assert.deepEqual(last(), { op: 'name_person', project: 'film', person: a.id, face: a.face, name: 'Mia' });
    await wait("return document.querySelector('.bd-words .bd-name')?.textContent === 'Mia'");
    assert.deepEqual([await ev(who), (await ev(commands)).includes('later:Not now')], [null, false], 'a name given is not asked for');

    // Not now: one press, and they are not asked for again.
    await key('right');
    assert.deepEqual([await ev(chosen), await ev(who)], [b.id, 'Who is this?']);
    await key('n');
    assert.deepEqual(last(), { op: 'name_person', project: 'film', person: b.id, face: b.face, later: true });
    await wait("return document.querySelector('.bd-words') && !document.querySelector('.bd-words .bd-who')");
    assert.equal(await ev(title), numbered(b));

    // A name somebody has already: the same person, or another of that name.
    await key('right');
    assert.deepEqual([await ev(chosen), await ev(who)], [c.id, 'Who is this?']);
    await key('r');
    await tab.send('Input.insertText', { text: 'Mia' });
    await key('enter');
    await wait(`${commands.replace('return ', 'const c = ')} return c.join() === 'same:The same Mia,other:Another Mia,back:Cancel'`);
    assert.equal(await ev("return document.querySelector('.bd-said')?.textContent ?? null;"), 'Mia is somebody in this film already.');
    await shot('3-the-same');
    await key('enter', true);
    assert.deepEqual(last(), { op: 'name_person', project: 'film', person: c.id, face: c.face, name: 'Mia', same: false });

    // The fourth is nobody to ask of: there is no name, and a name can be given as before.
    await key('right');
    assert.deepEqual([await ev(chosen), await ev(who), await ev(title)], [d4.id, null, numbered(d4)]);

    // Names he gave that are on nobody yet stand under the question: one press says it is them.
    await key('right');
    assert.deepEqual([await ev(chosen), await ev(who), await ev(offers)], [e5.id, 'Who is this?', ['Leo', 'Ann']]);
    await shot('4-names-given-before');
    await ev("document.querySelector('.bd-offers button').click();");
    await wait("return document.querySelector('.bd-words .bd-name')?.textContent === 'Leo'");
    assert.deepEqual([last(), await ev(offers)], [{ op: 'name_person', project: 'film', person: e5.id, face: e5.face, name: 'Leo' }, []]);

    // A moment in hand that shows somebody else.
    for (let i = 0; i < 4; i++) await key('left');
    assert.equal((await ev(commands)).some((x) => x.startsWith('part:')), false, 'only with a moment in hand');
    await wait("return document.querySelector('.bd-moment')");
    await key('right', true);
    const at = await ev("return document.querySelector('.bd-moment.on').dataset.at.split('@')[0];");
    assert.ok((await ev(commands)).includes('part:Not Mia'));
    await shot('5-not-mia');
    await key('x');
    assert.deepEqual(last(), { op: 'part_person', project: 'film', person: a.id, face: a.face, asset: at });
    assert.deepEqual(errors, []);
  } finally {
    await chrome.close();
    await d.close();
  }
});
