// Brand & Identity management in Settings and quiet brand context on Story (src/board/identity-settings.js,
// src/board/settings.js, src/board/story-page.js, src/stories.mjs, src/daemon.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { CHROME, launchChrome } from './cdp.mjs';
import { boardGet, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { DAEMON, OWNER } from '../src/store.mjs';
import { madeTrip } from './happenings-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('identity_ready is exposed by the daemon, Story shows brand context, and Settings manages identity', { skip, timeout: 120000 }, async (t) => {
  const d = await startTestDaemon('identity-board', { workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  const made = madeTrip(d.store, 'harbor', [{ name: 'dock', at: '2025-05-01T09:00:00Z', clips: 2 }]);
  const st = (await boardGet(d, '/api/board/state?project=harbor')).json;
  assert.equal(st.identity_ready, true);

  // Set up an identity, outlet, arc, and open setup through real owner actions.
  const ok = (r) => { assert.equal(r.status, 201, r.text); return r; };
  ok(await ownerPost(d, 'identity', { id: 'harbor-log', title: 'Harbor Log', about: 'Calm coastal stories.' }));
  ok(await ownerPost(d, 'outlet', { id: 'harbor-yt', identity: 'harbor-log', platform: 'youtube', title: 'Harbor YT' }));
  ok(await ownerPost(d, 'place', { project: 'harbor', identity: 'harbor-log', outlet: 'harbor-yt' }));
  ok(await ownerPost(d, 'arc', { identity: 'harbor-log', destination: 'Restore the wooden ferry', words_kind: 'verbatim' }));
  ok(await ownerPost(d, 'setup', { project: 'harbor', range: { asset: made.clips[0].id, in: 0, out: 2 }, promise: 'The rusted rudder hinge' }));

  const stories = (await boardGet(d, '/api/board/story/stories?project=harbor')).json;
  assert.deepEqual(stories.brand, {
    identity: { id: 'harbor-log', title: 'Harbor Log' },
    outlet: { id: 'harbor-yt', title: 'Harbor YT', platform: 'youtube' },
    open_setups: 1,
  });

  // Verify the story how-to prompt includes the brand, outlet, arc, and setup.
  const how = (await tool(d, d.leadToken, 'read', { uri: 'cut0://stories/harbor/how' })).json;
  assert.match(how.how, /Identity: Harbor Log/);
  assert.match(how.how, /Restore the wooden ferry/);
  assert.match(how.how, /The rusted rudder hinge/);

  // Open the board in headless Chrome and verify both Settings -> Identity and Story brand badge.
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab();
    const errors = [];
    tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 860, deviceScaleFactor: 1, mobile: false });
    const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
    const wait = async (js, ms = 15000) => {
      for (const end = Date.now() + ms; Date.now() < end;) {
        const v = await ev(js).catch(() => null);
        if (v) return v;
        await pause(60);
      }
      throw new Error(`timed out waiting for: ${js}; errors: ${errors.join(' | ')}`);
    };

    const link = fs.readFileSync(`${d.keyDir}/board-link`, 'utf8').trim();
    await tab.navigate(link);
    await wait('return !!document.querySelector(".frame-views")');

    // Check Story view shows the brand badge.
    await ev('[...document.querySelectorAll(".frame-view")].find(b => /story/i.test(b.textContent))?.click()');
    await wait('return !!document.querySelector(".sp-brand")');
    const brandText = await ev('return document.querySelector(".sp-brand")?.textContent?.trim()');
    assert.equal(brandText, 'Harbor Log \u00b7 youtube \u00b7 1 open setup');

    // Check Settings view shows Identity group and its rows.
    await ev('[...document.querySelectorAll(".frame-view")].find(b => /settings/i.test(b.textContent))?.click()');
    await wait('return [...document.querySelectorAll(".grp-heading")].some(e => /identity/i.test(e.textContent))');
    await ev('[...document.querySelectorAll(".grp-strip")].find(e => /identity/i.test(e.textContent))?.querySelector("button, .grp-heading")?.click()');
    await wait('return [...document.querySelectorAll(".st-row .st-name")].some(e => e.textContent.trim() === "Brand arc")');
    const rows = await ev('return [...document.querySelectorAll(".st-row")].map(e => [e.querySelector(".st-name")?.textContent?.trim(), e.querySelector(".st-value")?.textContent?.trim()])');
    assert.ok(rows.some(([n, v]) => n === 'Brand' && v === 'Harbor Log'), JSON.stringify(rows));
    assert.ok(rows.some(([n, v]) => n === 'Channel' && v === 'Harbor YT (youtube)'), JSON.stringify(rows));
    assert.ok(rows.some(([n, v]) => n === 'Brand arc' && v === 'Restore the wooden ferry'), JSON.stringify(rows));
    const hasMore = await ev('return document.body.innerText.includes("3 more")');
    assert.equal(hasMore, true, 'remaining identity rows fold cleanly under 3 more');
    const lv = (await boardGet(d, '/api/board/levels?project=harbor')).json;
    assert.equal(lv.open_setups.length, 1);
    assert.equal(lv.open_setups[0].promise, 'The rusted rudder hinge');

    assert.deepEqual(errors, []);
    await tab.send('Page.close').catch(() => {});
  } finally {
    await chrome.close();
  }
});
