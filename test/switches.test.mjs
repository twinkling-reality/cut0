// The switches: real one-click switches with Saved + Undo, visible Save on value editors,
// This Film vs All Films permissions scope, Spoken Words across all surfaces, agent request card,
// dark/light + wide/narrow + keyboard-only checks, and strict privacy/hold/agent-authority invariants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, startTestDaemon, makeMedia, tool, ownerPost, request, bearer, board } from './helpers.mjs';
import { launchChrome, CHROME } from './cdp.mjs';
import { madeSettings, serveSettings, PROJECT } from './settings-made.mjs';
import { pause, open, ready, toPart, toRow } from './settings-look.mjs';
import { OWNER, DAEMON, extractorActor } from '../src/store.mjs';
import { validatePost } from '../src/posts.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';

async function ownerOps(d, ops) {
  const headers = board(d);
  const begin = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops }, headers });
  if (begin.status !== 200) return begin;
  return request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', body: { challenge: begin.json.challenge, events: begin.json.events }, headers });
}

test('All Films defaults, per-film override precedence, new-film inheritance, and inherit reset', async () => {
  const d = await startTestDaemon('switches-all-films');
  try {
    d.store.createProject(DAEMON, { id: 'alpha', title: 'Alpha Film' });
    d.store.createProject(DAEMON, { id: 'beta', title: 'Beta Film' });

    // Default off for both films before any setting.
    assert.equal(d.store.settingOf('alpha', 'share.speech'), undefined);
    assert.equal(d.store.settingOf('beta', 'share.speech'), undefined);

    // Owner turns share.speech ON for All Films.
    const r1 = await ownerPost(d, 'setting', { scope: 'all', name: 'share.speech', value: true });
    assert.equal(r1.status, 201);
    assert.equal(d.store.settingOf('alpha', 'share.speech'), true);
    assert.equal(d.store.settingOf('beta', 'share.speech'), true);
    assert.equal(d.store.globalSettings()['share.speech'], true);
    assert.deepEqual(d.store.ownSettingsOf('alpha'), {});

    // Brand-new film inherits All Films automatically!
    d.store.createProject(DAEMON, { id: 'gamma', title: 'Gamma Film' });
    assert.equal(d.store.settingOf('gamma', 'share.speech'), true);
    assert.equal(d.store.settingsOf('gamma')['share.speech'], true);

    // A film's own choice (false) wins over All Films (true).
    const r2 = await ownerPost(d, 'setting', { project: 'beta', name: 'share.speech', value: false });
    assert.equal(r2.status, 201);
    assert.equal(d.store.settingOf('beta', 'share.speech'), false);
    assert.equal(d.store.settingOf('alpha', 'share.speech'), true);
    assert.equal(d.store.settingOf('gamma', 'share.speech'), true);
    assert.equal(d.store.ownSettingsOf('beta')['share.speech'], false);

    // One-click reset back to All Films (inherit: true) restores global value.
    const r3 = await ownerPost(d, 'setting', { project: 'beta', name: 'share.speech', inherit: true });
    assert.equal(r3.status, 201);
    assert.equal(d.store.settingOf('beta', 'share.speech'), true);
    assert.deepEqual(d.store.ownSettingsOf('beta'), {});

    // share.private stays untouched when share.speech is turned on for All Films or This Film.
    assert.equal(d.store.settingOf('alpha', 'share.private'), undefined);
    assert.equal(d.store.settingOf('beta', 'share.private'), undefined);
    assert.equal(d.store.settingOf('gamma', 'share.private'), undefined);

    // Log rebuild preserves All Films + per-film overrides identically.
    await ownerPost(d, 'setting', { project: 'alpha', name: 'share.speech', value: false });
    assert.deepEqual(d.store.rebuildViews().changed, []);
    d.store.rebuild();
    assert.equal(d.store.settingOf('alpha', 'share.speech'), false);
    assert.equal(d.store.settingOf('beta', 'share.speech'), true);
    assert.equal(d.store.settingOf('gamma', 'share.speech'), true);
    assert.equal(d.store.verifyChain().ok, true);

    // Every setting event (including scope: 'all' and inherit: true) replays cleanly against
    // legacy cut0's NOT NULL settings table without throwing constraint errors.
    const settingRows = d.store.db.prepare("SELECT id, project, payload FROM events WHERE kind = 'setting' ORDER BY id").all();
    assert.ok(settingRows.length >= 4);
    assert.equal(settingRows[0].project, '*');
    const inheritRow = settingRows.find((r) => JSON.parse(r.payload).inherit === true);
    assert.ok(inheritRow, 'expected an inherit setting event');
    assert.equal(JSON.parse(inheritRow.payload).value, null);
    const legacyDb = new DatabaseSync(':memory:');
    legacyDb.exec('CREATE TABLE settings (project TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, event INTEGER NOT NULL, PRIMARY KEY (project, name))');
    const legacyRun = legacyDb.prepare('INSERT OR REPLACE INTO settings (project, name, value, event) VALUES (?, ?, ?, ?)');
    for (const ev of settingRows) {
      const p = JSON.parse(ev.payload);
      legacyRun.run(ev.project, p.name, JSON.stringify(p.value), ev.id);
    }
    legacyDb.close();
  } finally {
    await d.stop();
  }
});

test('agent cannot switch settings, cannot ask for share.private, and private/held clips stay closed', async () => {
  const mediaDir = tmpDir('switches-media');
  await makeMedia(mediaDir, ['clip30.mp4', 'held.mp4', 'late.mp4']);
  const openClipPath = path.join(mediaDir, 'clip30.mp4');
  const heldClipPath = path.join(mediaDir, 'held.mp4');
  const rangeClipPath = path.join(mediaDir, 'late.mp4');

  const d = await startTestDaemon('switches-security');
  try {
    d.store.createProject(DAEMON, { id: 'film1', title: 'First Film' });
    d.store.createProject(DAEMON, { id: 'film2', title: 'Second Film' });
    const { token } = d.store.mintToken(DAEMON, { lane: 'editor-1', scopes: ['read', 'propose', 'post'] });

    // Record three clips + speech transcripts + a private owner note.
    const probeEnv = extractorActor('cut0.probe', 'ffprobe', '1');
    const aOpen = d.store.recordAsset(probeEnv, 'film1', { id: 'a0000000000000001', path: openClipPath, type: 'video', probe: { duration: 4, fps: '24' } }).asset.id;
    const aHeld = d.store.recordAsset(probeEnv, 'film1', { id: 'a0000000000000002', path: heldClipPath, type: 'video', probe: { duration: 4, fps: '24' } }).asset.id;
    const aRange = d.store.recordAsset(probeEnv, 'film1', { id: 'a0000000000000003', path: rangeClipPath, type: 'video', probe: { duration: 6, fps: '24' } }).asset.id;
    const runId = d.store.startRun(extractorActor('cut0.speech', 'test', '1'), 'film1');
    d.store.observe(runId, [
      { about: { asset: aOpen, in: '0', out: '3' }, name: 'speech.text', class: 'P', value: { text: 'ferry leaves at dawn' }, text: 'ferry leaves at dawn' },
      { about: { asset: aHeld, in: '0', out: '3' }, name: 'speech.text', class: 'P', value: { text: 'secret held phrase' }, text: 'secret held phrase' },
    ]);
    const mutedRunId = d.store.startRun(extractorActor('cut0.speech', 'test', '1'), 'film1', { asset: aRange, params: { muted: [[0.5, 2.5]] } });
    d.store.observe(mutedRunId, [
      { about: { asset: aRange, in: '1', out: '2' }, name: 'speech.text', class: 'P', value: { text: 'secret range phrase' }, text: 'secret range phrase' },
      { about: { asset: aRange, in: '5', out: '5.8' }, name: 'speech.text', class: 'P', value: { text: 'visible second line' }, text: 'visible second line' },
    ]);
    const setupRes = await ownerOps(d, [
      { op: 'words', project: 'film1', text: 'strictly private director note', class: 'P' },
      { op: 'hold', project: 'film1', asset: aHeld, hold: true },
      { op: 'hold', project: 'film1', asset: aRange, hold: [[0.5, 2.5]] },
    ]);
    assert.equal(setupRes.status, 201, setupRes.text);

    // 1. Agent asks for share.speech via board_post: succeeds as a decision post and NEVER flips setting!
    const askRes = await tool(d, token, 'board_post', {
      project: 'film1', kind: 'decision', title: 'Allow Spoken Words',
      made: { how: 'written', basis: 'judged' },
      detail: { type: 'logistics', permission: 'share.speech', question: 'May I search what people say in First Film?' },
    });
    assert.equal(askRes.status, 201, askRes.text);
    assert.equal(d.store.settingOf('film1', 'share.speech'), undefined, 'agent post must never flip share.speech');
    const post = d.store.getPost(askRes.json.id);
    assert.equal(post.detail.permission, 'share.speech');
    assert.deepEqual(post.detail.options.map((o) => o.label), ['This Film', 'All Films', 'Not Now']);

    // 2. Agent trying to ask for share.private (or any other setting) is REFUSED.
    const badPriv = await tool(d, token, 'board_post', {
      project: 'film1', kind: 'decision', title: 'Allow Private',
      made: { how: 'written', basis: 'judged' },
      detail: { type: 'logistics', permission: 'share.private', question: 'Share private notes?' },
    });
    assert.equal(badPriv.status, 422);
    assert.throws(() => validatePost({
      project: 'film1', lane: 'editor-1', kind: 'decision', title: 'Bad',
      made: { how: 'written', basis: 'judged' },
      detail: { type: 'logistics', permission: 'share.private', question: 'Private?' },
    }));

    // 3. Agent cannot call /api/owner/begin to flip a setting.
    const forged = await request(`${d.api}/api/owner/begin`, {
      method: 'POST',
      headers: bearer(token),
      body: { ops: [{ op: 'setting', scope: 'all', name: 'share.speech', value: true }] },
    });
    assert.ok(forged.status === 401 || forged.status === 403, `forged owner/begin rejected (${forged.status})`);
    assert.equal(d.store.settingOf('film1', 'share.speech'), undefined);

    // 4. SQLite trigger blocks non-owner setting inserts directly.
    assert.throws(() => {
      d.store.db.prepare(`INSERT INTO events (id, time, schema, kind, project, actor, actor_type, derived_from, class, payload, prev, hash)
        VALUES (999999, '2026-12-29T00:00:00Z', 1, 'setting', 'film1', 'editor-1', 'agent', '[]', 'D', '{"name":"share.speech","value":true}', '0', '1')`).run();
    }, /owner/i);

    // 5. Turning share.speech ON for All Films exposes unheld speech, keeps private notes CLOSED, and keeps held clip & held range CLOSED!
    await ownerPost(d, 'setting', { scope: 'all', name: 'share.speech', value: true });
    assert.equal(d.store.settingOf('film1', 'share.private'), undefined, 'share.private stays off');

    const openRead = await tool(d, token, 'read', { uri: `cut0://asset/${aOpen}` });
    assert.match(openRead.text, /ferry leaves at dawn/);

    const heldRead = await tool(d, token, 'read', { uri: `cut0://asset/${aHeld}` });
    assert.doesNotMatch(heldRead.text, /secret held phrase/);

    const rangeRead = await tool(d, token, 'read', { uri: `cut0://asset/${aRange}` });
    assert.doesNotMatch(rangeRead.text, /secret range phrase/);
    assert.match(rangeRead.text, /visible second line/);

    const searchPrivate = await tool(d, token, 'find', { project: 'film1', text: 'strictly private director note' });
    assert.doesNotMatch(searchPrivate.text, /strictly private director note/);

    // Even if BOTH share.speech AND share.private are ON for All Films, held clips and held ranges stay closed!
    await ownerPost(d, 'setting', { scope: 'all', name: 'share.private', value: true });
    const heldStillClosed = await tool(d, token, 'read', { uri: `cut0://asset/${aHeld}` });
    assert.doesNotMatch(heldStillClosed.text, /secret held phrase/);
    const rangeStillClosed = await tool(d, token, 'read', { uri: `cut0://asset/${aRange}` });
    assert.doesNotMatch(rangeStillClosed.text, /secret range phrase/);
    const findHeld = await tool(d, token, 'find', { project: 'film1', text: 'secret held phrase' });
    assert.doesNotMatch(findHeld.text, /secret held phrase/);
  } finally {
    await d.stop();
  }
});

test('UI: real switches, one-click save + Undo, visible Save button, This Film vs All Films, Chats, wide/narrow, light/dark, keyboard', { skip, timeout: 240000 }, async () => {
  const m = madeSettings({
    settings: { 'vision.faces': true },
    chats: [{ lane: 'chat-1', title: 'Cut the ferry chase', connected_s: 1200, heard_s: 60 }],
    told: { 'chat-1': { hooks: true, wakes: false, most_a_day: 5 } },
  });
  const d = await serveSettings(m);
  const chrome = await launchChrome();
  try {
    // 1. Wide Light (1380x800): one-click switch saves + Undo reverts cleanly; no hover-only controls.
    const p = await open(chrome, d.url, { width: 1380, height: 800 });
    await ready(p);
    await toPart(p, 'permissions');

    // Every permission is a real <button role="switch">, always visible without hover.
    const swInfo = await p.ev(`const sws = [...document.querySelectorAll('.st-rows .st-switch[role="switch"]')];
      return {
        count: sws.length,
        allButtons: sws.every((e) => e.tagName === 'BUTTON' && e.getAttribute('role') === 'switch'),
        allVisible: sws.every((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })),
        speechOver: document.querySelector('.st-row[data-row="share.speech"]')?.previousElementSibling?.textContent,
        scopeButtons: [...document.querySelectorAll('.st-scope-btn')].map((e) => [e.dataset.scope, e.textContent, e.getAttribute('aria-pressed')]),
      };`);
    assert.equal(swInfo.count, 10);
    assert.equal(swInfo.allButtons, true);
    assert.equal(swInfo.allVisible, true);
    assert.equal(swInfo.speechOver, 'Shared with Agents · Leaves This Mac', 'said over it before it is pressed');
    assert.deepEqual(swInfo.scopeButtons, [['film', 'A made-up reel', 'true'], ['all', 'All Films', 'false']]);

    // One click on Spoken Words switch saves immediately, shows Saved + Undo, and never touches share.private.
    await p.ev("document.querySelector('.st-switch[data-turn=\"share.speech\"]').click()");
    await p.wait("return document.querySelector('.st-switch[data-turn=\"share.speech\"]')?.getAttribute('aria-checked') === 'true' && !!document.querySelector('[data-undo=\"share.speech\"]')");
    assert.deepEqual(d.acts.at(-1), { op: 'setting', project: PROJECT, name: 'share.speech', value: true });
    assert.equal(m.settings['share.private'] ?? false, false);
    assert.equal(await p.ev("return document.querySelector('.st-switch[data-turn=\"share.private\"]').getAttribute('aria-checked')"), 'false');
    assert.match(await p.wait("return document.querySelector('.st-own-bar')?.textContent"), /Set for A made-up reel\./);

    // Click Undo: takes it right back via inherit: true (since it had no prior own override!).
    await p.ev("document.querySelector('[data-undo=\"share.speech\"]').click()");
    await p.wait("return document.querySelector('.st-switch[data-turn=\"share.speech\"]')?.getAttribute('aria-checked') === 'false' && document.querySelector('.st-saved-text')?.textContent.startsWith('Undone')");
    assert.deepEqual(d.acts.at(-1), { op: 'setting', project: PROJECT, name: 'share.speech', inherit: true });

    // Keyboard: focus switch directly (as Tab lands on it) and press Space to toggle!
    await p.ev("document.querySelector('.st-switch[data-turn=\"share.speech\"]').focus()");
    await p.tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
    await p.tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await p.wait("return document.querySelector('.st-switch[data-turn=\"share.speech\"]')?.getAttribute('aria-checked') === 'true' && !!document.querySelector('[data-inherit=\"share.speech\"]')");
    // One-click "Use All Films" clears the film override back to All Films (Off).
    await p.ev("document.querySelector('[data-inherit=\"share.speech\"]').click()");
    await p.wait("return document.querySelector('.st-switch[data-turn=\"share.speech\"]')?.getAttribute('aria-checked') === 'false' && !document.querySelector('[data-inherit=\"share.speech\"]')");

    // Switch to All Films scope and turn Spoken Words ON -> reports film count in one line!
    await p.ev("document.querySelector('.st-scope-btn[data-scope=\"all\"]').click()");
    await p.wait("return document.querySelector('.st-scope-btn[data-scope=\"all\"]')?.getAttribute('aria-pressed') === 'true'");
    // What lets words leave for all of them is asked first, with how many films it opens.
    const before = d.acts.length;
    await p.ev("document.querySelector('.st-switch[data-turn=\"share.speech\"]').click()");
    assert.match(await p.wait("return document.querySelector('.st-ask:not([hidden])')?.textContent"), /for All Films\?.*The words leave this Mac\. Opens 2 films\./);
    assert.equal(d.acts.length, before);
    await p.ev("document.querySelector('[data-ask=yes]').click()");
    await p.wait("return document.querySelector('.st-saved-text')?.textContent === 'On for All Films'");
    assert.deepEqual(d.acts.at(-1), { op: 'setting', scope: 'all', name: 'share.speech', value: true });

    // Back to This Film: inherits true from All Films, then local override OFF wins over All Films!
    await p.ev("document.querySelector('.st-scope-btn[data-scope=\"film\"]').click()");
    await p.wait("return document.querySelector('.st-switch[data-turn=\"share.speech\"]')?.getAttribute('aria-checked') === 'true'");
    await p.ev("document.querySelector('.st-switch[data-turn=\"share.speech\"]').click()");
    await p.wait("return document.querySelector('.st-switch[data-turn=\"share.speech\"]')?.getAttribute('aria-checked') === 'false' && !!document.querySelector('[data-inherit=\"share.speech\"]')");
    assert.equal(m.allSettings['share.speech'], true);
    assert.equal(m.settings['share.speech'], false);

    // Value editor: visible Save button in Runs!
    await toPart(p, 'runs');
    await toRow(p, 'run.cost_max_usd');
    await p.ev("document.querySelector('.st-do').click()");
    await p.wait("return !!document.querySelector('.st-field') && !!document.querySelector('.st-save')");
    assert.equal(await p.ev("return document.querySelector('.st-save').checkVisibility({ opacityProperty: true, visibilityProperty: true })"), true);
    await p.ev("document.querySelector('.st-field').select()");
    await p.type('15');
    await p.ev("document.querySelector('.st-save').click()");
    await p.wait("return document.querySelector('.st-row[data-row=\"run.cost_max_usd\"] .st-value')?.textContent === '$15'");
    assert.deepEqual(d.acts.at(-1), { op: 'setting', project: PROJECT, name: 'run.cost_max_usd', value: 15 });

    // Chats page: Spoken Words real switch right at top + live switch on chat detail!
    await toPart(p, 'chats');
    await p.wait("return !!document.querySelector('.st-switch[data-turn=\"chats:share.speech\"]')");
    assert.match(await p.ev("return document.querySelector('.st-row[data-row=\"chats:share.speech\"]')?.previousElementSibling?.textContent ?? ''"), /Leaves This Mac$/);
    await p.ev("document.querySelector('.st-row[data-row=\"chat:chat-1\"]').click()");
    await p.wait("return !!document.querySelector('.st-detail .st-switch[role=\"switch\"]')");
    await p.ev("document.querySelector('.st-detail .st-switch[role=\"switch\"]').click()");
    await p.wait("return document.querySelector('.st-detail .st-switch[role=\"switch\"]')?.getAttribute('aria-checked') === 'true'");

    // Dark mode renders genuine dark ground and legible ink (not stuck in light mode).
    await p.tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await pause(150);
    const darkBg = await p.ev("return [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color]");
    assert.deepEqual(darkBg, ['rgb(31, 33, 34)', 'rgb(241, 242, 242)'], 'the window\'s edge (--ground); the sheet on it is darker');

    // Narrow viewport (680x840) keeps Spoken Words switch and line visible without horizontal overflow.
    await p.tab.send('Emulation.setDeviceMetricsOverride', { width: 680, height: 840, deviceScaleFactor: 1, mobile: false });
    await pause(150);
    await toPart(p, 'permissions');
    const narrow = await p.ev("const sw = document.querySelector('.st-switch[data-turn=\"share.speech\"]'); const r = sw?.getBoundingClientRect(); return { vis: !!sw?.checkVisibility({ opacityProperty: true, visibilityProperty: true }), right: r?.right ?? 9999, scrollW: document.documentElement.scrollWidth };");
    assert.equal(narrow.vis, true);
    assert.ok(narrow.right <= 680);
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally {
    await chrome.close();
    await d.close();
  }
});

test('UI: Shown view unsearched speech bar and agent Spoken Words permission card (This Film / All Films / Not Now)', { skip, timeout: 240000 }, async () => {
  const mediaDir = tmpDir('switches-shown-media');
  await makeMedia(mediaDir, ['clip30.mp4']);
  const clipPath = path.join(mediaDir, 'clip30.mp4');
  const d = await startTestDaemon('switches-shown-card');
  const chrome = await launchChrome();
  try {
    d.store.createProject(DAEMON, { id: 'film1', title: 'Harbour Trip' });
    d.store.createProject(DAEMON, { id: 'film2', title: 'Winter Notes' });
    d.store.addFolder(DAEMON, 'film1', { path: mediaDir });
    const a1 = d.store.recordAsset(extractorActor('cut0.probe', 'ffprobe', '1'), 'film1', { id: 'a0000000000000011', path: clipPath, type: 'video', probe: { duration: 4, fps: '24' } }).asset.id;
    const runId = d.store.startRun(extractorActor('cut0.speech', 'test', '1'), 'film1');
    d.store.observe(runId, [{ about: { asset: a1, in: '0', out: '3' }, name: 'speech.text', class: 'P', value: { text: 'look at the harbour ferry' }, text: 'look at the harbour ferry' }]);
    const { token } = d.store.mintToken(DAEMON, { lane: 'editor-card', scopes: ['read', 'propose', 'post'] });

    // 1. Agent calls show_footage with a question while share.speech is off -> unsearched: 'speech'.
    const shownRes = await tool(d, token, 'show_footage', { project: 'film1', question: 'harbour ferry' });
    assert.equal(shownRes.status, 200, shownRes.text);
    assert.equal(shownRes.json.unsearched, 'speech');

    // 2. Agent posts a Spoken Words permission card.
    const cardRes = await tool(d, token, 'board_post', {
      project: 'film1', kind: 'decision', title: 'Allow Spoken Words',
      made: { how: 'written', basis: 'judged' },
      detail: { type: 'logistics', permission: 'share.speech', question: 'Allow Spoken Words for Harbour Trip?' },
    });
    assert.equal(cardRes.status, 201, cardRes.text);

    // Open board as owner, sign in with bootstrap code.
    const tab = await chrome.tab();
    const errors = [];
    tab.on('Runtime.exceptionThrown', (ev) => errors.push(ev.exceptionDetails?.exception?.description ?? ev.exceptionDetails?.text));
    await tab.send('Runtime.enable').catch(() => {});
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 800, deviceScaleFactor: 1, mobile: false });
    await tab.navigate(`${d.origin}/`);
    const code = new URL(d.bootstrap).hash.slice(6);
    await tab.evaluate(`fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: ${JSON.stringify(code)} }) }).then((r) => r.status)`);

    // A. Open ?shown=<id>: verify unsearched Spoken Words switch bar appears and flips share.speech in one click + Undo!
    await tab.navigate(`${d.origin}/?shown=${shownRes.json.shown}`);
    for (let i = 0; i < 80; i++) {
      if (await tab.evaluate("!!document.querySelector('[data-speech-switch=\"shown\"]')")) break;
      await pause(100);
    }
    const barText = await tab.evaluate("document.querySelector('.shown-speech')?.textContent ?? ''");
    assert.match(barText, /Spoken Words/);
    assert.match(barText, /The words leave this Mac\./);
    await tab.evaluate("document.querySelector('[data-speech-switch=\"shown\"]').click()");
    for (let i = 0; i < 60; i++) {
      if (await tab.evaluate("document.querySelector('[data-speech-switch=\"shown\"]')?.getAttribute('aria-checked') === 'true'")) break;
      await pause(100);
    }
    assert.equal(d.store.settingOf('film1', 'share.speech'), true);
    assert.equal(d.store.settingOf('film1', 'share.private'), undefined);
    // Click Undo on the Shown bar -> back to false.
    await tab.evaluate("document.querySelector('[data-undo=\"shown-speech\"]').click()");
    for (let i = 0; i < 60; i++) {
      if (await tab.evaluate("document.querySelector('[data-speech-switch=\"shown\"]')?.getAttribute('aria-checked') === 'false'")) break;
      await pause(100);
    }
    assert.equal(d.store.settingOf('film1', 'share.speech'), false);

    // B. Open board at film1, open the top-right panel -> verify agent short permission card (This Film, All Films, Not Now)!
    await tab.navigate(`${d.origin}/?project=film1`);
    for (let i = 0; i < 80; i++) {
      if (await tab.evaluate("!!document.querySelector('.place-button')")) break;
      await pause(100);
    }
    await tab.evaluate("document.querySelector('.place-button').click()");
    for (let i = 0; i < 80; i++) {
      if (await tab.evaluate("!!document.querySelector('[data-permission=\"share.speech\"]')")) break;
      await pause(100);
    }
    const cardInfo = await tab.evaluate(`(() => { const el = document.querySelector('[data-permission="share.speech"]');
      return { text: el?.textContent ?? '', acts: [...(el?.querySelectorAll('.place-act') ?? [])].map((b) => b.textContent) }; })()`);
    assert.deepEqual(cardInfo.acts, ['This Film', 'All Films', 'Not Now']);
    assert.match(cardInfo.text, /The words leave this Mac\./);
    // Click "All Films" -> sets share.speech = true globally!
    await tab.evaluate("document.querySelector('[data-permission=\"share.speech\"] [data-act=\"All Films\"]').click()");
    for (let i = 0; i < 60; i++) {
      if (d.store.globalSettings()['share.speech'] === true) break;
      await pause(100);
    }
    assert.equal(d.store.globalSettings()['share.speech'], true);
    assert.equal(d.store.settingOf('film2', 'share.speech'), true);
    assert.equal(d.store.settingOf('film1', 'share.private'), undefined);

    // C. Phone viewport (390x844): reloading ?project=film1&view=settings keeps Settings active in phone dock!
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await tab.navigate(`${d.origin}/?project=film1&view=settings`);
    for (let i = 0; i < 80; i++) {
      if (await tab.evaluate("!!document.querySelector('.st') && !!document.querySelector('.phone-dock-btn.on')")) break;
      await pause(100);
    }
    const dock = await tab.evaluate("[...document.querySelectorAll('.phone-dock-btn')].map((b) => ({ view: b.dataset.dockView, on: b.classList.contains('on'), current: b.getAttribute('aria-current') }))");
    assert.deepEqual(dock.filter((x) => x.on).map((x) => x.view), ['settings']);
    assert.equal(dock.find((x) => x.view === 'settings')?.current, 'page');

    assert.deepEqual(errors, []);
    await tab.send('Page.close').catch(() => {});
  } finally {
    await chrome.close();
    await d.stop();
  }
});
