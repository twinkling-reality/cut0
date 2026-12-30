// What a chat shows when it cannot all be shown, on the made-up film of chat-made.mjs: a chat that
// draws no views at all, a terminal's say, and the page its address opens (src/board/shown.js), with
// his yes and his no to a clip there; a chat that lets no pictures through; a film whose owner has not
// turned it on; a ticket somebody else took; a clip cut0 does not have; one clip alone and more than
// eight; a dark chat; and a chat that opens no links.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, forged, boardGet, ownerPost, mint, waitFor } from './helpers.mjs';
import { fillFilm, PROJECT, TITLE, CLIPS } from './chat-made.mjs';
import { mcpClient, startChat, openChat } from './chat-host.mjs';
import { launchChrome, CHROME } from './cdp.mjs';
import { SWITCH, SWITCH_AT } from '../src/chat-view.mjs';
import { keptShots, momentsTurnedDown } from '../src/kept-in-film.mjs';

const KEYS = ['ferry', 'kite', 'light', 'door'];
let d;
let ids;
let chrome;
let client;
let terminal; // a chat that draws no views
const set = async (value, name = SWITCH) => { const r = await ownerPost(d, 'setting', { project: PROJECT, name, value }); assert.equal(r.status, 201, r.text); };
const clip = (key, a, z, why) => ({ asset: ids[key] ?? key, in: a, out: z, why });
const THREE = () => [clip('kite', 1, 5, 'The dive, right before it catches.'), clip('a0000000000000001', 3, 8, 'The wide of the bay you asked for.'), clip('door', 2, 5.4, 'A hard start.')];
const skip = fs.existsSync(CHROME) ? false : `${CHROME} is not installed`;

before(async () => {
  d = await startTestDaemon('chat-states', { dataDir: path.join(tmpDir('chat-states'), 'data') });
  ids = (await fillFilm(d, { keys: KEYS })).ids;
  const token = await mint(d, 'lane-chat');
  client = mcpClient({ api: d.api, token });
  terminal = mcpClient({ api: d.api, token, views: false });
  await client.hello();
  await set(true);
  if (!skip) chrome = await launchChrome();
});
after(async () => { await chrome?.close(); await d?.stop(); });

// ---------- a chat that draws no views ----------

test('a chat that draws no views is handed the whole of it in plain lines, with one short address, and is told to pass them on', async () => {
  const show = async (a) => (await terminal.call('show_footage', { project: PROJECT, ...a }));
  await set(true, 'share.private');
  try {
    const r = await show({ clips: THREE() });
    const s = r.structuredContent;
    assert.match(s.open, new RegExp(`^${d.origin}/\\?shown=show-[0-9a-f]{16}$`));
    assert.ok(s.open.length <= 60, 'it stays on one line of a terminal');
    const lines = s.for_person.split('\n');
    assert.deepEqual([lines.slice(0, 2), lines.slice(-3)], [[`${TITLE}: 2 clips, 1 not in cut0`, ''], ['', 'To bring the missing clip in: cut0, Settings, Add footage.', `Play them, with sound and what is said: ${s.open}`]]);
    // The reason first, then which clip and where: two spaces at the end keep the lines apart in Markdown.
    assert.equal(lines[2], '1. The dive, right before it catches.  ');
    assert.match(lines[3], new RegExp(`^   ${CLIPS.kite.name}, 0:01\\.0 to 0:05\\.0, loud at 0:0[1-5]\\.\\d`));
    assert.deepEqual(lines.slice(4, 6), ['2. The wide of the bay you asked for.  ', '   Not in cut0, 0:03.0 to 0:08.0  ']);
    assert.ok(lines.every((l) => l.length <= 100), 'no line is a paragraph');
    // What is the agent's own stands apart from what is the person's.
    const [head, rest] = r.content[0].text.split(s.for_person);
    assert.match(head, /Put the lines below in your answer to the person as they stand.*Make no sheet or picture in their place\.\n\n$/s);
    assert.match(rest, new RegExp(`^\\n\\nFor you, not the person:\\nGive each clip a name, .*\nThe clips, in order: ${ids.kite}, ${ids.door}\\.\\n`));
    assert.ok(!s.for_person.includes(ids.kite), 'no id in what the person reads');
  } finally { await set(false, 'share.private'); }
  // The owner's own name for a clip goes only where the owner shares such words; and whether footage
  // plays in chats is nothing to a chat that plays none.
  await set(false);
  try {
    const r = await show({ clips: THREE() });
    assert.ok(!r.content[0].text.includes(CLIPS.kite.name));
    assert.ok(!r.content[0].text.includes(SWITCH_AT));
    // A name the agent gives stands there in its place, for one cut0 does not have too, and what cut0
    // itself made of the pictures never stands beside a reason.
    const [kite, bay, door] = THREE();
    const named = await show({ clips: [{ ...kite, name: 'The red kite' }, { ...bay, name: 'The bay' }, door] });
    assert.match(named.structuredContent.for_person, /\n1\. The dive, right before it catches\. {2}\n {3}The red kite, 0:01\.0 to 0:05\.0, .*\n2\. .*\n {3}The bay, not in cut0, 0:03\.0 to 0:08\.0 {2}\n3\. A hard start\. {2}\n {3}0:02\.0 to 0:05\.4/);
    assert.ok(!(await show({ clips: [{ ...kite, name: 'a'.repeat(61) }] })).content[0].text.includes('aaaa'));
    const none = await show({ question: 'zeppelin' });
    assert.equal(none.structuredContent.for_person, `${TITLE}: 0 clips found for "zeppelin"`);
  } finally { await set(true); }
});

test('its address opens the same clips on the board, in order, and they play there', { skip }, async () => {
  const { shown, open } = (await terminal.call('show_footage', { project: PROJECT, clips: THREE() })).structuredContent;
  // The owner's read says every word itself; nobody else has it.
  const r = await boardGet(d, `/api/board/shown?shown=${shown}`);
  assert.deepEqual([r.json.project, r.json.line], [PROJECT, '2 clips, 1 not in cut0']);
  assert.deepEqual(r.json.items.map((x) => [x.number, x.at, x.name, x.why, !!x.ask]), [
    ['Clip 1', '0:01.0 to 0:05.0', CLIPS.kite.name, 'The dive, right before it catches.', true],
    ['Clip 2', '0:03.0 to 0:08.0', null, 'The wide of the bay you asked for.', false],
    ['Clip 3', '0:02.0 to 0:05.4', CLIPS.door.name, 'A hard start.', true],
  ]);
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/shown?shown=${shown}`, { headers: forged(d) })).status, 401);
  assert.equal((await boardGet(d, '/api/board/shown?shown=show-0000000000000000')).status, 404);

  const tab = await chrome.tab();
  const problems = [];
  tab.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => problems.push(e.exception?.description ?? e.text));
  await tab.send('Network.enable');
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 800, deviceScaleFactor: 1, mobile: false });
  const ev = (code) => tab.evaluate(`(() => { ${code} })()`);
  const until = (code) => waitFor(() => ev(code).catch(() => null), { timeoutMs: 30000 });
  const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, code: k === ' ' ? 'Space' : k }); };
  const words = 'return [".sv-name", ".sv-sub", ".sv-sentence", ".sv-rows"].map((s) => document.querySelector("[data-view=shown] " + s)?.textContent ?? null)';
  try {
    // Without the owner's session it shows nothing of the film, and says the way in.
    await tab.navigate(open);
    assert.match(await until('return document.querySelector("#board .only:not([data-opening])")?.textContent'), /^Sign in with a linkRun this in Terminal and open the link it prints\..* board-link /);
    await tab.send('Network.setExtraHTTPHeaders', { headers: { 'x-cut0-session': d.ownerSession } });
    await tab.navigate('about:blank');
    await tab.navigate(open);
    await until('return document.querySelectorAll("[data-view=shown] .sv-tile img").length === 2');
    assert.equal(await ev('return document.querySelector("[data-view=shown] .frame-line-left").textContent'), `${TITLE}2 clips, 1 not in cut0`);
    assert.deepEqual((await ev(words)).slice(0, 3), [CLIPS.kite.name, 'Clip 1, 0:01.0 to 0:05.0', 'The dive, right before it catches.']);
    await key('ArrowRight');
    assert.deepEqual(await ev(words), ['Clip 2', '0:03.0 to 0:08.0', 'The wide of the bay you asked for.', 'ClipNot in cut0']);
    await key('ArrowRight');
    await key(' ');
    await until('const v = document.querySelector("[data-view=shown] video"); return v && !v.paused && v.currentTime > 0.2');
    assert.equal((await ev(words))[0], CLIPS.door.name);
    await key('Escape');
    assert.deepEqual(await ev('return [document.querySelectorAll("[data-view=shown]").length, [...document.querySelectorAll("video")].filter((v) => !v.paused).length]'), [0, 0], 'gone, and nothing plays on under it');
    // One cut0 no longer has says so, and the board is still there.
    await tab.navigate(open.replace(shown, 'show-0000000000000000'));
    await until('return document.querySelector("[data-view=shown] .only")?.textContent === "This is no longer hereAsk your agent to show it again."');
    assert.deepEqual(problems, []);
  } finally { await tab.send('Page.close').catch(() => {}); }
});

test('there he keeps one or leaves it out, by key or by press, takes it back, and the chat that showed them hears it', { skip }, async () => {
  const asks = [clip('kite', 1, 5, 'The dive.'), clip('light', 1, 4, 'The lamp turns.'), clip('a0000000000000001', 3, 8, 'The bay.'), clip('door', 2, 5.4, 'A hard start.')];
  const show = async () => (await terminal.call('show_footage', { project: PROJECT, clips: asks }));
  const { open, items } = (await show()).structuredContent; assert.ok(items.every((x) => x.they_said === undefined));
  const [kite, light, door] = ['kite', 'light', 'door'].map((k) => ids[k]);
  const yes = () => keptShots(d.store, PROJECT).map((k) => [k.asset, k.in_s, k.out_s, k.least_s]); const no = () => momentsTurnedDown(d.store, PROJECT).map((k) => [k.asset, k.in_s, k.out_s]);
  const tab = await chrome.tab(); const problems = [];
  tab.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => problems.push(e.exception?.description ?? e.text));
  await tab.send('Network.enable');
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 800, deviceScaleFactor: 1, mobile: false });
  await tab.send('Network.setExtraHTTPHeaders', { headers: { 'x-cut0-session': d.ownerSession } });
  const ev = (code) => tab.evaluate(`(() => { ${code} })()`);
  const until = (code) => waitFor(() => ev(code).catch(() => null), { timeoutMs: 30000 });
  const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, code: /^[a-z]$/.test(k) ? `Key${k.toUpperCase()}` : k }); };
  const press = (label) => ev(`const b = [...document.querySelectorAll("[data-view=shown] .frame-command")].find((x) => x.querySelector(".frame-label").textContent === ${JSON.stringify(label)}); b?.click(); return !!b`);
  // Under each picture, the commands, and what is said of the one in hand.
  const says = () => ev('return [...document.querySelectorAll("[data-view=shown] .sv-tile-at")].map((x) => x.textContent)');
  const named = () => ev('return [...document.querySelectorAll("[data-view=shown] .sv-tile")].map((x) => x.getAttribute("aria-label"))');
  const commands = () => ev('return [...document.querySelectorAll("[data-view=shown] .frame-label")].map((x) => x.textContent)');
  const facts = () => ev('return document.querySelector("[data-view=shown] .sv-rows")?.textContent ?? ""');
  const [K, L, B, D] = ['0:01.0 to 0:05.0', '0:01.0 to 0:04.0', '0:03.0 to 0:08.0', '0:02.0 to 0:05.4'];
  try {
    await tab.navigate(open);
    await until('return document.querySelectorAll("[data-view=shown] .sv-tile img").length === 3');
    assert.deepEqual([await says(), await commands()], [[K, L, B, D], ['Clips', 'Play', 'Keep', 'Leave Out', 'Film']]);
    // By key: one is kept, the next left out.
    await key('k'); await waitFor(() => yes().length === 1);
    assert.deepEqual(yes(), [[kite, 1, 5, 0.5]], 'a moment he likes may be trimmed');
    await until('return document.querySelector("[data-view=shown] .sv-rows")?.textContent.includes("KeptBy you, ")');
    assert.deepEqual(await commands(), ['Clips', 'Play', 'Stop Keeping', 'Leave Out', 'Film']);
    await key('ArrowRight'); await key('x'); await waitFor(() => no().length === 1);
    assert.deepEqual(no(), [[light, 1, 4]]);
    assert.deepEqual([await says(), await commands()], [[`${K} Kept`, `${L} Left Out`, B, D], ['Clips', 'Play', 'Keep', 'Put Back', 'Film']]);
    assert.match(await facts(), /Left OutBy you, /); assert.match((await named())[0], /, Kept$/); assert.match((await named())[1], /, Left Out$/);
    // Of a clip cut0 does not have there is nothing to say, by key or by press.
    await key('ArrowRight'); assert.deepEqual(await commands(), ['Clips', 'Play', 'Film']); await key('k'); await key('x');
    // By press: the last one left out, then put back; the one that was left out kept.
    await key('ArrowRight'); assert.ok(await press('Leave Out')); await waitFor(() => no().length === 2);
    await until('return [...document.querySelectorAll("[data-view=shown] .frame-label")].some((x) => x.textContent === "Put Back")'); assert.ok(await press('Put Back')); await waitFor(() => no().length === 1);
    await key('ArrowLeft'); await key('ArrowLeft'); assert.ok(await press('Keep')); await waitFor(() => yes().length === 2 && !no().length);
    assert.deepEqual(d.store.listPrecedents({ project: PROJECT, classes: ['D', 'P'], kind: 'rejection', status: 'standing' }).length, 0, 'and no no is left standing beside it');
    await until(`return [...document.querySelectorAll("[data-view=shown] .sv-tile-at")].map((x) => x.textContent).join() === ${JSON.stringify([`${K} Kept`, `${L} Kept`, B, D].join())}`);
    // Left out after all, it is kept no more; and the same is there after the page is opened again.
    await key('x'); await waitFor(() => yes().length === 1 && no().length === 1);
    await tab.navigate('about:blank'); await tab.navigate(open);
    await until('return document.querySelectorAll("[data-view=shown] .sv-tile").length === 4'); assert.deepEqual(await says(), [`${K} Kept`, `${L} Left Out`, B, D]);
    // Refused, it says why, and shows what there is: somebody kept the same one meanwhile, in another window.
    await key('ArrowRight'); await key('ArrowRight'); await key('ArrowRight');
    const at = (await ownerPost(d, 'keep', { project: PROJECT, asset: door, in: 2, out: 5.4, moment: true })); assert.equal(at.status, 201, at.text);
    await key('k');
    assert.match(await until('return document.querySelector("[data-view=shown] [data-said=refused]")?.textContent'), /^This shot is kept already\.$/);
    assert.equal((await says())[3], `${D} Kept`); assert.deepEqual(problems, []);
  } finally { await tab.send('Page.close').catch(() => {}); }
  // The chat that shows them again is told what was answered, and how to pass an answer on.
  const again = await show();
  assert.deepEqual(again.structuredContent.items.map((x) => x.they_said), ['yes', 'no', 'yes']);
  assert.match(again.content[0].text, /They answered already, so do not ask again: yes to 1, 4; no to 2\./); assert.match(again.content[0].text, /relay, \{verdict: yes or no, clip, in, out, text\}/);
  assert.ok(!again.structuredContent.for_person.includes('relay'), 'and none of it is for the person');
});

// ---------- the states of the view ----------

// One chat with one showing in it, its view drawn, then `look` at it.
async function inChat(clips, o, look) {
  const chat = await startChat({ client: o.client ?? client, args: { project: PROJECT, clips }, ...o });
  const p = await openChat(chrome, chat, { scale: 1, width: (o.width ?? 620) + 40, height: 2000 });
  try {
    await p.until('return !document.querySelector(".sheet").hidden && document.querySelectorAll(".row, .notes").length > 0', 'the view');
    await look(p, chat);
    assert.deepEqual([chat.faults, p.problems], [[], []]);
    assert.ok(await p.until('return document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth', 'nothing scrolls inside'));
  } finally { await p.close(); await chat.close(); }
}
const LINES = 'return [...document.querySelectorAll(".notes p")].map((e) => e.textContent)';
const ROWS = 'return [...document.querySelectorAll(".row")].map((r) => [...r.querySelectorAll(".where span, .why")].map((e) => e.textContent))';
const opened = (chat) => chat.log.filter((m) => m.method === 'ui/open-link').map((m) => m.params.url);

test('a chat that lets no pictures through says so in one line, with the clips, their times and reasons, and the address', { skip }, async () => {
  for (const width of [340, 620]) {
    await inChat([THREE()[0], THREE()[2]], { block: ['127.0.0.1'], width }, async (p, chat) => {
      const { open } = chat.answer.structuredContent;
      await p.until('return !!document.querySelector(".address")', 'the address');
      assert.deepEqual(await p.view(LINES), ['This chat does not let cut0 play here.', open]);
      assert.deepEqual(await p.view(ROWS), [['1', '0:01.0 to 0:05.0', 'The dive, right before it catches.'], ['2', '0:02.0 to 0:05.4', 'A hard start.']]);
      assert.equal(await p.view('return document.querySelectorAll("img, video, .pic").length'), 0, 'no empty places where pictures would stand');
      // Nothing on this Mac was reached, so no ticket was made at all.
      assert.equal(chat.log.find((m) => m.method === 'tools/call').params.arguments.reached, false);
      assert.ok(!JSON.stringify(chat.log).includes('"ticket"'));
      await p.press('.command', 0);
      await waitFor(() => opened(chat).length);
      assert.deepEqual(opened(chat), [open]);
    });
  }
});

test('with the switch off the view says what turns it on and where, and one whose ticket was taken says that', { skip }, async () => {
  await set(false);
  try {
    await inChat([THREE()[0]], {}, async (p, chat) => {
      await p.until('return !!document.querySelector(".address")', 'the address');
      assert.deepEqual(await p.view(LINES), [`Nothing plays in chats for this film yet. Turn it on in cut0: ${SWITCH_AT}.`, chat.answer.structuredContent.open]);
    });
  } finally { await set(true); }
  // Another program reads the chat's record and is first with the ticket.
  const thief = { ...client, call: async (name, args) => {
    const r = await client.call(name, args);
    const { ticket } = r.structuredContent ?? {};
    if (ticket) assert.equal((await request(`http://127.0.0.1:${d.port}/chat/take`, { method: 'POST', raw: Buffer.from(ticket), headers: { 'content-type': 'text/plain' } })).status, 200);
    return r;
  } };
  await inChat([THREE()[0]], { client: thief }, async (p) => {
    await p.until('return !!document.querySelector(".address")', 'the address');
    assert.equal((await p.view(LINES))[0], 'Something else on this Mac opened this first. Open it in cut0.');
  });
});

test('a clip cut0 does not have keeps its place, its times and its reason, and the way to bring it in', { skip }, async () => {
  await inChat(THREE(), {}, async (p) => {
    await p.until('return document.querySelectorAll(".pic img").length === 2', 'two pictures');
    assert.deepEqual((await p.view(ROWS))[1], ['2', '0:03.0 to 0:08.0', 'The wide of the bay you asked for.']);
    assert.deepEqual(await p.view('const r = document.querySelectorAll(".row")[1]; return [r.querySelector(".pic").disabled, r.querySelector(".facts").textContent]'), [true, 'ClipNot in cut0']);
    assert.deepEqual(await p.view(LINES), ['To bring the missing clip in: cut0, Settings, Add footage.']);
    assert.equal(await p.view('return document.querySelector(".top .small").textContent'), '2 clips, 1 not in cut0');
  });
});

test('one clip alone stands large, more than eight show eight and a count, and two commands at most', { skip }, async () => {
  await inChat([THREE()[0]], {}, async (p) => {
    await p.until('return document.querySelector(".row.open .pic img")?.naturalWidth > 0', 'the one picture');
    assert.ok(await p.view('return document.querySelector(".pic").getBoundingClientRect().width') > 500);
  });
  const many = Array.from({ length: 11 }, (_, i) => clip(KEYS[i % 4], i % 3, 2 + (i % 3), `Reason ${i + 1}`));
  await inChat(many, { width: 900 }, async (p) => {
    await p.until('return document.querySelectorAll(".pic img").length === 8', 'eight pictures');
    assert.deepEqual(await p.view(LINES), ['3 more in cut0']);
    assert.deepEqual(await p.view('return [...document.querySelectorAll(".command .label")].map((e) => e.textContent)'), ['Play', 'Open in cut0']);
    // PLAY goes through them in order, one at a time.
    await p.press('.command', 0);
    await p.until('return document.querySelector(".row:nth-child(2) video")?.currentTime > 0', 'the second after the first');
    assert.equal(await p.view('return document.querySelectorAll("video").length'), 1);
  });
});

test('in a dark chat the same light sheet stands on the chat\'s own ground, and a chat that opens no links gets the address', { skip }, async () => {
  await inChat([THREE()[0], THREE()[2]], { theme: 'dark', links: false }, async (p, chat) => {
    await p.until('return document.querySelectorAll(".pic img").length === 2', 'two pictures');
    assert.deepEqual(await p.view('const c = (e) => getComputedStyle(e); return [c(document.documentElement).colorScheme, c(document.body).backgroundColor, c(document.querySelector(".sheet")).backgroundColor, c(document.querySelector(".sheet")).colorScheme]'),
      ['dark', 'rgba(0, 0, 0, 0)', 'rgb(252, 253, 253)', 'light']);
    await p.press('.command', 1);
    await p.until('return !!document.querySelector(".address")', 'the address');
    assert.deepEqual(await p.view(LINES), ['This chat does not open links. The address:', chat.answer.structuredContent.open]);
  });
});
