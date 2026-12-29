// What he sets once for a chat, in Settings under Chats (src/board/chats.js), in headless Chrome on a stand-in
// daemon: one row for each chat, its switches on the right, in the words for one chat; no way to connect one
// there but the panel of the one button (one-place.js), which its last row and one that does not hear him open;
// the folders of no chat stand under Footage. Then on a real daemon: Settings opens at the section it is asked
// for. Set CUT0_SETTINGS_SHOTS to a folder for a picture of every state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { tmpDir, startTestDaemon } from './helpers.mjs';
import { WORK, madeSettings, serveSettings, day } from './settings-made.mjs';
import { pause, open, ready, lines, right, commands, groups, parts, openPart, toPart, toRow, chosen, switches, look } from './settings-look.mjs';
import { DAEMON } from '../src/store.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SIZES = [[1380, 800], [1180, 700]];
const WAKE = 'Your answers start its next turn';
const [HEARS, VERSIONS, READS, TYPED] = ['Hears of', 'Shows its versions here', 'cut0 reads this chat', 'Keeps what you type there'];

// The chats, in the middle box: each row's key, name and value, and the count of the rest.
const chats = async (p) => { assert.equal(await openPart(p), 'chats'); return (await lines(p)).map((l) => (l.row ? [l.row, l.name, l.value] : l.rest ?? l.none)); };
const until = (p, js) => p.wait(js, 12000);

// One, six and fourteen chats of a made-up film, with the states a chat can be in.
const TITLES = ['The crossing at dawn', 'Sound under the engine room', null, 'Titles and the last card', 'Every shot with the harbour master in it, in the order he is met on the two days', 'Colour of the fog'];
function made(n) {
  const list = Array.from({ length: n }, (_, i) => ({
    lane: `chat-${n - i}`, title: TITLES[i % TITLES.length], connected_s: 600 + i * 40000, ...(i % 4 === 2 ? {} : { heard_s: 20 + i * 500 }),
    ...(n > 1 && i === 3 ? { live: false, heard_s: undefined, refused: { times: 1, last_s: 240 } } : {}),
    ...(n > 1 && i === 4 ? { refused: { times: 1000, last_s: 5 }, agents: 2 } : {}),
  }));
  const m = madeSettings({ chats: list });
  // Each chat that has called is in the lanes read too, with its model and client, and there it is no
  // row of its own; the made-up film's Claude Code chats are only read, by no key.
  for (const l of m.lanes) if (l.lane.startsWith('claude-code:')) l.tokens = { live: 0, revoked: 0, minted: null };
  m.lanes.push(...list.filter((c) => c.heard_s !== undefined).map((c, i) => ({ ago_s: c.heard_s, lane: c.lane, scopes: ['read'], budget: null, tokens: { live: 1, revoked: 0, minted: day(14) }, model: ['Opus 5.5', 'Sonnet 4.5'][i % 2], client: { name: 'claude-code', version: '2.1.4' }, calls: 9, refused: 0, records_created: 1, first_call: day(14), work: null })));
  return { m, list };
}

test('Settings, Chats: a row for each chat, newest first, its five switches in its own words, the way to end it, and no way to connect but the panel', { skip, timeout: 600000 }, async () => {
  const chrome = await launchChrome();
  const served = [];
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const { m, list } = made(14);
      // The newest works in the folder that is followed for versions and read; its answers start its turns.
      Object.assign(list[0], { folders: [WORK.own] });
      m.told = { 'chat-14': { hooks: true, wakes: true, most_a_day: 5, woken_today: 2, last_told_s: 240 } };
      const d = await serveSettings(m);
      served.push(d);
      const p = await open(chrome, d.url, { width: w, height: h });
      await ready(p);
      assert.deepEqual((await groups(p)).map((g) => g[1]), ['General', 'Permissions', 'Runs', 'Folders', 'Analysed', 'Chats', 'This Mac', 'Film rules'], size);
      await toPart(p, 'chats');
      const rows = await chats(p);
      assert.deepEqual([rows.length, rows[0], rows[1], rows.at(-2), rows.at(-1)], [9, ['chats:share.speech', 'Spoken Words', 'Off'], ['chat:chat-14', 'The crossing at dawn', 'Heard now'], '8 more', ['chat-add', 'Connect a chat', '']], size);
      await toRow(p, 'chat:chat-14');
      assert.deepEqual(await switches(p), [
        [WAKE, 'On', 'When you pick, say no, set a rule or ask it something, it starts a turn by itself. Each turn costs, like one you start.'],
        ['At most', 'Change', null],
        [HEARS, 'This film *, All films', 'With This film, cut0 tells it nothing of your other films, not even that there are any.'],
        [VERSIONS, 'On', 'Reads the version files agents save in this folder. cut0 never writes there.'],
        [READS, 'On', null],
        [TYPED, 'On', "Keeps the words you type in this folder's chats, as your own words. Nothing is sent anywhere."],
        ['Connected', 'Disconnect', 'Once disconnected, it cannot reach cut0 until you connect it again.'],
      ], size);
      assert.deepEqual((await right(p)).facts[0], ['At most', '5 turns a day'], size);
      assert.equal((await right(p)).sentence, 'cut0 cannot stop this chat. Stop it where it runs.', size);
      assert.ok((await commands(p)).length <= 4);
      await look(p, 'chats-first');
      const before = d.acts.length;
      await p.ev("document.querySelector('[data-sub-opt=\"Hears of:This film\"]').click()");
      await pause(150);
      assert.deepEqual(d.acts.slice(before), [], `${size}: the one it is on already sends nothing`);
      await p.ev("document.querySelector('[data-sub-opt=\"Hears of:All films\"]').click()");
      await pause(400);
      assert.deepEqual(d.acts.slice(before), [{ op: 'chat_hears', project: m.project ?? 'film', lane: 'chat-14', all: true }], size);
      // One that does not hear him, and the row that adds one: both go to the panel.
      const deaf = rows.find((r) => r[2] === 'Not connected');
      assert.ok(deaf, JSON.stringify(rows));
      await toRow(p, deaf[0]);
      assert.deepEqual((await commands(p)).filter((c) => /^Return/.test(c)), ['Return Reconnect']);
      await look(p, 'chats-not-connected');
      // Its folder is said of the chat; the others stand with the footage.
      await toPart(p, 'claude-code');
      assert.ok(!(await lines(p)).some((l) => l.row === 'cc:-Users-someone-dev-ferry-film'), `${size}: the chat's folder is not there twice`);
      assert.equal((await parts(p)).map((x) => x[0]).join(), 'folders,versions,claude-code', size);
      // Ended by its own live Disconnect button, and nowhere else; its folder stands with the footage then.
      await toPart(p, 'chats');
      await toRow(p, 'chat:chat-14');
      await p.ev("document.querySelector('[data-sub-opt=\"Connected:Disconnect\"]').click()");
      await pause(400);
      assert.deepEqual(d.acts.at(-1), { op: 'disconnect', lane: 'chat-14' }, size);
      await toPart(p, 'claude-code');
      assert.ok((await lines(p)).some((l) => l.row === 'cc:-Users-someone-dev-ferry-film'), `${size}: no chat says it any more`);
      assert.deepEqual(p.errors, [], `${size}: no console error`);
      await p.close();
    }
    for (const d of served) assert.deepEqual(d.refused, []);
    assert.deepEqual(chrome.outside, [], 'nothing sent outside this Mac');
  } finally { for (const d of served) await d.close(); await chrome.close(); }
});

test('Settings opens at the section it is asked for, on the row that adds the first one, and only a new Return starts it', { skip, timeout: 300000 }, async () => {
  const dir = tmpDir('settings-open-at');
  fs.mkdirSync(path.join(dir, 'sessions'));
  const d = await startTestDaemon('settings-open-at', { dataDir: path.join(dir, 'data'), claudeProjects: path.join(dir, 'sessions') });
  d.store.createProject(DAEMON, { id: 'ferry', title: 'A made-up ferry film' });
  const chrome = await launchChrome();
  const acts = () => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE actor = 'owner'").get().n;
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const p = await open(chrome, w === SIZES[0][0] ? d.bootstrap : `${d.origin}/`, { width: w, height: h });
      await p.wait('return (await (await fetch("/api/session/status")).json()).signed_in;');
      await p.tab.navigate(`${d.origin}/?project=ferry&view=film`);
      // The reads answer late, so that what happens before they are in is seen, and those still out are counted.
      await p.ev(`const real = window.fetch; window.late = 0; window.out = 0;
        window.fetch = async (u, o) => {
          if (!String(u).includes('/api/board/')) return real(u, o);
          window.out++;
          try { if (window.late) await new Promise((r) => setTimeout(r, window.late)); const a = await real(u, o); await a.clone().text(); return a; } finally { window.out--; }
        };`);
      const openAt = async (at, late = 0) => {
        await p.ev(`const s = await import('/settings-page.js'); const { createApi } = await import('/api.js'); s.closeSettings(); window.late = ${late};
          s.openSettings({ api: createApi(), project: 'ferry', title: 'A made-up ferry film', connect: () => { window.connects = (window.connects ?? 0) + 1; }, open: ${JSON.stringify(at) ?? 'undefined'} });`);
        await p.wait("return !document.querySelector('.page.leaving') && !!document.querySelector('.page .pg-groups .grp-strip.open');");
      };
      const settled = () => p.wait("return window.out === 0 && !!document.querySelector('.st-detail').dataset.row && new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(window.out === 0))));");
      const group = () => p.ev("return document.querySelector('.pg-groups .grp-strip.open').dataset.section;");
      const press = (repeat) => p.tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, autoRepeat: repeat });
      const lift = () => p.tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      // The Return that opened Settings is still down: it goes on coming, before and after the reads are in.
      const held = async () => { for (let i = 0; i < 12; i++) { await press(true); await pause(60); } await lift(); };

      const was = acts();
      for (const [at, row] of [['chats', 'chat-add'], ['footage', 'folder-add']]) {
        await openAt(at, 300);
        assert.equal(await group(), at, `${size}: at ${at} from the first`);
        // A new Return before the reads are in does nothing, and neither does one that is held.
        await press(false); await lift();
        await held();
        await settled();
        await until(p, `return document.querySelector('.st-detail').dataset.row === '${row}';`);
        assert.deepEqual([await group(), await chosen(p), (await right(p)).field, acts()], [at, row, null, was], `${size}: ${row} is chosen and nothing has started`);
        await held();
        assert.deepEqual([(await right(p)).field, acts()], [null, was], `${size}: still nothing`);
        await look(p, `open-at-${at}`);
      }
      // The first Return does what the row says: the field for the folder; the panel of the one button for a chat,
      // which Settings does not connect itself.
      await p.key('enter');
      assert.deepEqual([(await right(p)).field, acts()], ['', was]);
      await openAt('chats');
      await settled();
      await until(p, "return document.querySelector('.st-detail').dataset.row === 'chat-add';");
      await p.key('enter');
      assert.deepEqual([await p.ev('return window.connects;'), acts()], [1, was], `${size}: the panel is opened once, and nothing is done`);
      // The owner moves before the reads are in: where he went is kept.
      await openAt('footage', 400);
      await p.key('up', { settle: 30 });
      await pause(900);
      assert.equal(await group(), 'runs', `${size}: where the owner went`);
      // No such section, one that is not drawn, no word at all, and no text: the film, as before.
      for (const at of ['nowhere', 'other', undefined, null, 7, '__proto__']) {
        await openAt(at);
        await settled();
        assert.deepEqual([await group(), await chosen(p)], ['film', 'title'], `${size}: ${String(at)}`);
      }
      await p.key('enter');
      assert.equal((await right(p)).field, 'A made-up ferry film', `${size}: and Return changes the title`);
      await p.key('esc');
      for (const at of ['permissions', 'runs', 'film']) { await openAt(at); await settled(); assert.equal(await group(), at); }
      assert.equal(acts(), was);
      assert.deepEqual(p.errors, [], `${size}: no console error`);
      await p.close();
    }
  } finally { await chrome.close(); await d.stop(); }
});
