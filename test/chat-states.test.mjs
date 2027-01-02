// What a chat shows when it cannot all be shown, on the made-up film of chat-made.mjs: a chat that
// draws no views at all, a terminal's say, and the page its address opens (src/board/shown.js), with
// what he answers there, to one clip and to several; a chat that lets no pictures through; a film whose owner has not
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
import { keptShots, momentsTurnedDown, momentsUnsure } from '../src/kept-in-film.mjs';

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
    assert.deepEqual([lines.slice(0, 2), lines.slice(-3)], [[`${TITLE}: 2 clips, 1 not in cut0`, ''], ['', 'To bring the missing clip in: cut0, Settings, Add Footage.', `Play them, with sound and what is said: ${s.open}`]]);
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

// The board in a tab of its own, with what is read and done on the page of a showing. mod: the modifier keys held, 4 for Command.
async function pageOn() {
  const tab = await chrome.tab(); const problems = [];
  tab.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => problems.push(e.exception?.description ?? e.text));
  await tab.send('Network.enable');
  const size = (width, height) => tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await size(1380, 800);
  const ev = (code) => tab.evaluate(`(() => { ${code} })()`);
  const until = (code) => waitFor(() => ev(code).catch(() => null), { timeoutMs: 30000 });
  const key = async (k, mod = 0) => { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, modifiers: mod, code: k === ' ' ? 'Space' : /^[a-z]$/.test(k) ? `Key${k.toUpperCase()}` : k }); };
  return {
    tab, problems, size, ev, until, key,
    signIn: () => tab.send('Network.setExtraHTTPHeaders', { headers: { 'x-cut0-session': d.ownerSession } }),
    async open(url, pictures) { await tab.navigate('about:blank'); await tab.navigate(url); await until(`return document.querySelectorAll("[data-view=shown] .shown-clip img").length === ${pictures}`); },
    all: (sel) => ev(`return [...document.querySelectorAll("[data-view=shown] ${sel}")].map((x) => x.textContent)`),
    press: (sel, n) => ev(`document.querySelectorAll("[data-view=shown] ${sel}")[${n}].click()`),
    async write(text) { await key('/'); await tab.send('Input.insertText', { text }); },
    close: () => tab.send('Page.close').catch(() => {}),
  };
}

test('its address opens the same clips on the board, in order, and plays the chosen seconds of one or all of it', { skip }, async () => {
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

  const p = await pageOn();
  const [name, facts, rows, ways] = ['.shown-name', '.shown-facts', '.shown-rows', '.shown-ways > *'];
  const plays = (from, to) => p.until(`const v = document.querySelector("[data-view=shown] video"); return !v.hidden && v.currentTime >= ${from} && v.currentTime <= ${to} && v.getAttribute("src")`);
  try {
    // Without the owner's session it shows nothing of the film, and says the way in.
    await p.tab.navigate(open);
    assert.match(await p.until('return document.querySelector("#board .only:not([data-opening])")?.textContent'), /^Sign in with a linkThis browser is not signed in\. Run a command in Terminal, then open the link it prints\..* board-link /);
    await p.signIn();
    await p.open(open, 2);
    assert.equal(await p.ev('return document.querySelector("[data-view=shown] .frame-line-left").textContent'), `All Films${TITLE}2 clips, 1 not in cut0`, 'the tab of its film, and what was shown');
    // Its name first, then one line of facts, then what is known of it.
    assert.deepEqual([await p.all(name), await p.all(facts), await p.all('.shown-clip')], [[CLIPS.kite.name], ['Clip 1 \u00b7 0:01.0 to 0:05.0'], ['1', '2', '3']]);
    assert.match((await p.all(rows))[0], /^In FilmNo.*ReasonThe dive, right before it catches\.$/);
    // Its chosen seconds play and stop at their end; Whole Clip plays all that was filmed around them, and pressed again it does not.
    await p.until('return document.querySelector("[data-view=shown] .cut-clock").textContent === "0.0 / 4.0 s"');
    await p.key(' '); assert.match(await plays(0.2, 4), /^\/media\/preview\//);
    await p.key('w'); assert.equal(await plays(0.2, 8), `/media/asset/${ids.kite}/file`);
    assert.match((await p.all(ways))[1], /^\d\.\d \/ 8\.0 s$/); assert.equal(await p.ev('return document.querySelector("[data-command=whole]").getAttribute("aria-pressed")'), 'true');
    await p.key('w'); assert.match(await plays(0, 4), /^\/media\/preview\//);
    await p.key('ArrowRight');
    assert.deepEqual([await p.all(name), await p.all(facts), await p.all(rows), await p.all(ways), await p.all('.reading-choice')], [['Clip 2'], ['0:03.0 to 0:08.0'], ['ReasonThe wide of the bay you asked for.'], ['Not in cut0'], []], 'one cut0 does not have is not played, and not answered');
    await p.key('ArrowRight');
    assert.match(await plays(0.2, 3.5), /^\/media\/preview\//, 'he had pressed Play, so the next one plays by itself');
    assert.deepEqual(await p.all(name), [CLIPS.door.name]);
    await p.key('Escape');
    assert.deepEqual(await p.ev('return [document.querySelectorAll("[data-view=shown]").length, [...document.querySelectorAll("video")].filter((v) => !v.paused).length, document.getElementById("board").inert]'), [0, 0, false], 'gone, and nothing plays on under it');
    // One cut0 no longer has says so, and the board is still there.
    await p.tab.navigate(open.replace(shown, 'show-0000000000000000'));
    await p.until('return document.querySelector("[data-view=shown] .only")?.textContent === "This is no longer hereAsk your agent to show it again."');
    assert.deepEqual(p.problems, []);
  } finally { await p.close(); }
});

const [KITE, LIGHT, BAY, DOOR] = [() => clip('kite', 1, 5, 'The dive.'), () => clip('light', 1, 4, 'The lamp turns.'), () => clip('a0000000000000001', 3, 8, 'The bay.'), () => clip('door', 2, 5.4, 'A hard start.')];
const yes = () => keptShots(d.store, PROJECT).map((k) => [k.asset, k.in_s, k.out_s, k.least_s]);
const words = (list) => list.map((k) => [k.asset, k.in_s, k.out_s, k.text]);
const no = () => words(momentsTurnedDown(d.store, PROJECT));
const unsure = () => words(momentsUnsure(d.store, PROJECT));

test('there he says yes, no or not sure to a clip, in his own words where he has some, takes it back, and the chat that showed them hears it', { skip }, async () => {
  const show = async () => (await terminal.call('show_footage', { project: PROJECT, clips: [KITE(), LIGHT(), BAY(), DOOR()] }));
  const { open, items } = (await show()).structuredContent; assert.ok(items.every((x) => x.they_said === undefined));
  const p = await pageOn(); await p.signIn();
  // Under each picture, and what stands beside the one in hand.
  const under = (...said) => p.until(`return [...document.querySelectorAll("[data-view=shown] .shown-clip")].map((x) => x.textContent).join() === ${JSON.stringify(said.join())}`);
  const rows = async () => (await p.all('.shown-rows'))[0] ?? '';
  try {
    await p.open(open, 3); await under('1', '2', '3', '4');
    assert.deepEqual([await p.all('.reading-choice'), await p.all('.frame-commands .frame-command')], [['YYes', 'NNo', 'UNot Sure'], ['\u2190\u2192Clips', 'SSelect', 'EscFilm']]);
    // Yes by key; a no with the reason that stands in the field as he answers, which is empty after it.
    await p.key('y'); await waitFor(() => yes().length === 1); assert.deepEqual(yes(), [[ids.kite, 1, 5, 0.5]], 'a moment he likes may be trimmed');
    await under('1 \u00b7 Yes', '2', '3', '4'); assert.match((await p.all('.cut-title'))[0], /By you, \d\d:\d\d$/);
    await p.key('ArrowRight'); await p.write('The lamp is in the way.'); await p.key('Escape'); await p.key('n'); await waitFor(() => no().length === 1);
    assert.deepEqual(no(), [[ids.light, 1, 4, 'The lamp is in the way.']]); await under('1 \u00b7 Yes', '2 \u00b7 No', '3', '4');
    assert.match(await rows(), /NoteThe lamp is in the way\.$/); assert.equal(await p.ev('return document.querySelector("[data-view=shown] .cut-field").value'), '');
    assert.match(await p.ev('return document.querySelectorAll("[data-view=shown] .shown-clip")[1].getAttribute("aria-label")'), /^Clip 2, .*, No$/);
    // Of a clip cut0 does not have there is nothing to answer.
    await p.key('ArrowRight'); await p.key('y'); await p.key('n'); await p.key('u');
    // Not sure is an answer of its own, and words sent after it are a note beside it, which changes no answer.
    await p.key('ArrowRight'); await p.press('.reading-choice', 2); await waitFor(() => unsure().length === 1); assert.deepEqual(unsure(), [[ids.door, 2, 5.4, null]]);
    await under('1 \u00b7 Yes', '2 \u00b7 No', '3', '4 \u00b7 Not Sure'); await p.write('It could be shorter.'); await p.key('Enter');
    await p.until('return document.querySelector("[data-view=shown] .shown-rows").textContent.endsWith("NoteIt could be shorter.")'); assert.deepEqual([yes().length, no().length, unsure().length], [1, 1, 1]);
    // The same press takes an answer back; another one ends the one before it, and none is left standing beside it.
    await p.key('Escape'); await p.key('u'); await waitFor(() => !unsure().length); await under('1 \u00b7 Yes', '2 \u00b7 No', '3', '4');
    await p.key('ArrowLeft'); await p.key('ArrowLeft'); await p.press('.reading-choice', 0); await waitFor(() => yes().length === 2 && !no().length);
    assert.equal(d.store.listPrecedents({ project: PROJECT, classes: ['D', 'P'], kind: 'rejection', status: 'standing' }).length, 0);
    await under('1 \u00b7 Yes', '2 \u00b7 Yes', '3', '4'); await p.key('n'); await waitFor(() => yes().length === 1 && no().length === 1);
    // It is all there as the page is opened again.
    await p.open(open, 3); await under('1 \u00b7 Yes', '2 \u00b7 No', '3', '4');
    // Refused, it says why, shows what there is, and his words are still in the field: another window kept the same one meanwhile.
    for (let i = 0; i < 3; i++) await p.key('ArrowRight');
    const at = await ownerPost(d, 'keep', { project: PROJECT, asset: ids.door, in: 2, out: 5.4, moment: true }); assert.equal(at.status, 201, at.text);
    await p.write('For the start.'); await p.key('Escape'); await p.key('y');
    assert.equal(await p.until('return document.querySelector("[data-view=shown] .cut-foot > [data-said=refused]")?.textContent'), 'This shot is kept already.', 'beside what he pressed');
    await under('1 \u00b7 Yes', '2 \u00b7 No', '3', '4 \u00b7 Yes'); assert.equal(await p.ev('return document.querySelector("[data-view=shown] .cut-field").value'), 'For the start.');
    assert.deepEqual(p.problems, []);
  } finally { await p.close(); }
  // The chat that shows them again is told what was answered, and how to pass an answer on.
  const again = await show();
  assert.deepEqual(again.structuredContent.items.map((x) => x.they_said), ['yes', 'no', 'yes']);
  assert.match(again.content[0].text, /They answered already, so do not ask again: yes to 1, 4; no to 2\./); assert.match(again.content[0].text, /relay, \{verdict: yes, no or unsure, clip, in, out, text: their words\}/);
  assert.ok(!again.structuredContent.for_person.includes('relay'), 'and none of it is for the person');
});

test('several of them get one answer there with the same words, and on a phone it all stands in the window', { skip }, async () => {
  const asks = [clip('ferry', 0, 2, 'One.'), BAY(), clip('ferry', 3, 5, 'Two.'), clip('ferry', 5.5, 7.5, 'Three.')];
  const { open } = (await terminal.call('show_footage', { project: PROJECT, clips: asks })).structuredContent;
  const ferry = (list) => list.filter(([asset]) => asset === ids.ferry); const p = await pageOn(); await p.signIn();
  const picked = () => p.ev('return [...document.querySelectorAll("[data-view=shown] .shown-clip")].map((x) => x.getAttribute("aria-pressed")).join()');
  try {
    await p.open(open, 3); await p.key('s');
    assert.deepEqual([await p.all('.shown-name'), await p.all('.shown-facts'), await picked()], [['1 Clip'], ['1'], 'true,false,false,false']);
    // All of them but the one cut0 does not have; none; then two by hand, by key and by press.
    await p.key('a', 4); assert.deepEqual([await p.all('.shown-name'), await p.all('.shown-facts'), await picked()], [['3 Clips'], ['1, 3, 4'], 'true,false,true,true']);
    await p.key('a', 4); assert.deepEqual([await p.all('.shown-name'), await p.ev('return [...document.querySelectorAll("[data-view=shown] .reading-choice")].every((x) => x.disabled)')], [['No Clips'], true]);
    await p.key('Enter'); await p.press('.shown-clip', 3); assert.deepEqual([await p.all('.shown-facts'), await picked()], [['1, 4'], 'true,false,false,true']);
    await p.write('Those are all good.'); await p.key('Escape'); await p.key('y'); await waitFor(() => ferry(yes()).length === 2);
    assert.deepEqual(ferry(keptShots(d.store, PROJECT).map((k) => [k.asset, k.in_s, k.out_s, k.text])).sort((a, b) => a[1] - b[1]), [[ids.ferry, 0, 2, 'Those are all good.'], [ids.ferry, 5.5, 7.5, 'Those are all good.']]);
    // Saved, one clip is in hand again, with what he said of it.
    await p.until('return !document.querySelector("[data-view=shown] .cut-choose") && document.querySelector("[data-view=shown] .shown-rows")?.textContent.endsWith("NoteThose are all good.")');
    assert.deepEqual(await p.all('.shown-clip'), ['1 \u00b7 Yes', '2', '3', '4 \u00b7 Yes']);
    await p.size(390, 844); await p.until('return document.querySelector("[data-view=shown]").classList.contains("small")');
    const out = await p.ev(`return [document.documentElement.scrollWidth <= innerWidth, [...document.querySelectorAll("[data-view=shown] :is(.cut-picture, .shown-track, .shown-name, .reading-choice, .cut-field)")].filter((x) => { const r = x.getBoundingClientRect(); return !(r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight); }).map((x) => x.className)]`);
    assert.deepEqual([out, p.problems], [[true, []], []]);
  } finally { await p.close(); }
});

test('one whose seconds are not prepared yet says so there, never that they could not be, and plays once they are', { skip }, async () => {
  // The first few of a showing are prepared with it. These are the last of twelve.
  const asks = Array.from({ length: 12 }, (_, i) => clip(KEYS[i % 4], 1 + Math.floor(i / 4) * 1.1, 2 + Math.floor(i / 4) * 1.1, `Number ${i + 1}.`));
  const { open } = (await terminal.call('show_footage', { project: PROJECT, clips: asks })).structuredContent;
  const p = await pageOn(); await p.signIn();
  try {
    await p.open(open, 12);
    await p.ev('window.__said = []; new MutationObserver(() => window.__said.push(document.querySelector("[data-view=shown] .cut-clock")?.textContent ?? "")).observe(document.body, { subtree: true, childList: true, characterData: true })');
    await p.press('.shown-clip', 10); await p.key(' '); await p.press('.shown-clip', 11);
    await p.until('const v = document.querySelector("[data-view=shown] video"); return !v.hidden && v.currentTime > 0.2 && document.querySelector("[data-view=shown] .cut-clock").textContent.endsWith(" / 1.0 s")');
    const said = [...new Set((await p.ev('return window.__said')).filter((x) => !/^\d/.test(x)))];
    assert.deepEqual([said.filter((x) => x && x !== 'Preparing'), said.includes('Preparing'), p.problems], [[], true, []]);
  } finally { await p.close(); }
});

test('seconds that could not be prepared are said to be so, with the way that is left, and a length nobody read is never a 0', { skip }, async () => {
  const { open } = (await terminal.call('show_footage', { project: PROJECT, clips: [KITE()] })).structuredContent;
  const p = await pageOn(); await p.signIn();
  // As where the small copy fails, and the length of the clip was never read.
  await p.tab.send('Page.enable');
  await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `const real = window.fetch; window.fetch = async (...a) => { const r = await real(...a); const to = String(a[0]?.url ?? a[0]);
    const other = to.includes('/api/board/preview') ? () => ({ status: 'failed' }) : to.includes('/api/board/shown') ? (j) => ({ ...j, items: j.items.map((x) => ({ ...x, clip_s: null })) }) : null;
    return other ? new Response(JSON.stringify(other(await r.json())), { status: 200, headers: { 'content-type': 'application/json' } }) : r; };` });
  try {
    await p.open(open, 1);
    await p.until('return document.querySelector("[data-view=shown] .shown-ways").textContent === "These seconds could not be prepared. Try Whole Clip.WWhole Clip"');
    await p.ev('window.__said = []; new MutationObserver(() => window.__said.push(document.querySelector("[data-view=shown] .cut-clock")?.textContent ?? "")).observe(document.body, { subtree: true, childList: true, characterData: true })');
    await p.key('w');
    await p.until('return document.querySelector("[data-view=shown] .cut-clock").textContent.endsWith(" / 8.0 s")');
    assert.deepEqual([(await p.ev('return window.__said')).filter((x) => x.includes('/ 0')), p.problems], [[], []]);
    // A clip that does not play says so where it is played, not among his answers.
    await p.open(open, 1); await p.tab.send('Network.setBlockedURLs', { urls: ['*/media/asset/*/file'] });
    await p.key('w');
    await p.until('return document.querySelector("[data-view=shown] .shown-ways").textContent === "This clip does not play here.WWhole Clip"');
    assert.equal(await p.ev('return document.querySelector("[data-view=shown] [data-said=refused]")'), null);
  } finally { await p.close(); }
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
    assert.deepEqual(await p.view(LINES), ['To bring the missing clip in: cut0, Settings, Add Footage.']);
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
