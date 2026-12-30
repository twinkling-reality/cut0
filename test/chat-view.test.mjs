// What a chat shows the person of their footage (src/chat-view.mjs), on a made-up film drawn in code
// (chat-made.mjs): the messages between a strict host and the view in order, and the clips that
// play in it one at a time (Chrome, headless); no picture, no sound, no word spoken and no clip's
// name in any answer, with every switch off and on; a ticket that works once, for its own showing,
// for its seconds; holds, a switch turned off and a key ended, at once; and an agent that tries to
// turn the switch on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, bearer, board, forged, boardGet, ownerPost, mint, tool, waitFor } from './helpers.mjs';
import { fillFilm, PROJECT, CLIPS, fileNameOf } from './chat-made.mjs';
import { mcpClient, startChat, openChat, policyOf, SPEC } from './chat-host.mjs';
import { launchChrome, CHROME } from './cdp.mjs';
import { SWITCH, MOST_SHOWN, TICKET_S, PASS_S, VIEW_URI, VIEW_MIME } from '../src/chat-view.mjs';
import { wordsIn, loudIn, momentOf, clock } from '../src/stretch-facts.mjs';

const KEYS = ['ferry', 'kite', 'lamp', 'light', 'door', 'nets'];
// Said in the kite's clip and nowhere else: it must never reach a chat.
const WORD = 'zanzibarquux';
let d;
let ids;
let chrome;
let token;
let seeing; // a chat that shows views
let plain; // one that does not
let late = 0; // how far the tickets' clock is ahead
const b = {};

const set = async (name, value) => { const r = await ownerPost(d, 'setting', { project: PROJECT, name, value }); assert.equal(r.status, 201, r.text); };
const hold = async (key, is) => { const r = await (is ? ownerPost(d, 'hold', { project: PROJECT, asset: ids[key], hold: is }) : ownerPost(d, 'release', { project: PROJECT, asset: ids[key] })); assert.equal(r.status, 201, r.text); };
const clip = (key, a, z, why) => ({ asset: ids[key], in: a, out: z, why });
const TWO = () => ({ project: PROJECT, clips: [clip('ferry', 4.6, 8.6, 'The horn, then the pier slides off.'), clip('door', 2, 5.4, 'A hard start.')] });
const http = (p, o = {}) => request(`http://127.0.0.1:${d.port}${p}`, o);
// A ticket for a showing, asked for as the view asks through its host.
const ticketFor = async (shown, who = seeing) => (await who.call('open_shown', { shown, reached: true })).structuredContent;
const take = (ticket) => http('/chat/take', { method: 'POST', raw: Buffer.from(String(ticket)), headers: { 'content-type': 'text/plain', origin: 'null' } });

before(async () => {
  d = await startTestDaemon('chat-view', { dataDir: path.join(tmpDir('chat-view'), 'data'), chatNow: () => Date.now() + late });
  const film = await fillFilm(d, { keys: KEYS });
  ids = film.ids;
  const run = d.store.startRun({ actor: 'cut0.speech', type: 'extractor', tool: 'SpeechTranscriber', version: 'test' }, PROJECT, { asset: ids.kite, params: {} });
  const text = `Pull ${WORD} now`;
  d.store.observe(run, [{ name: 'speech.text', about: { asset: ids.kite, in: '4.2', out: '5.4' }, class: 'P', text, value: { text, words: text.split(' ').map((w, i) => [4.2 + i * 0.4, 4.5 + i * 0.4, w]) } }]);
  token = await mint(d, 'lane-chat');
  seeing = mcpClient({ api: d.api, token });
  plain = mcpClient({ api: d.api, token, views: false });
  await seeing.hello();
  // Two versions of one part: the second trims a shot and puts in another.
  const r = await tool(d, d.leadToken, 'propose', { project: PROJECT, scenes: undefined, branches: [{ scene: 'Opening', label: 'Quiet open', rationale: 'starts on the water', ranges: [{ asset: ids.lamp, in: 1, out: 4 }, { asset: ids.ferry, in: 4, out: 8 }] }] });
  assert.ok([200, 201].includes(r.status), r.text);
  b.first = r.json.added?.branches?.[0]?.id ?? r.json.branches?.[0]?.id ?? d.store.listBranches({ project: PROJECT })[0].id;
  const scene = d.store.getBranch(b.first).scene;
  const s = await tool(d, d.leadToken, 'propose', { project: PROJECT, branches: [{ scene, parent: b.first, label: 'Horn first', rationale: 'the horn wakes it up', ranges: [{ asset: ids.ferry, in: 4.6, out: 8.6 }, { asset: ids.lamp, in: 1, out: 4 }, { asset: ids.door, in: 2, out: 5 }] }] });
  assert.ok([200, 201].includes(s.status), s.text);
  b.second = d.store.listBranches({ project: PROJECT }).at(-1).id;
  if (fs.existsSync(CHROME)) chrome = await launchChrome();
});
after(async () => { await chrome?.close(); await d?.stop(); });

// ---------- what the tool says ----------

test('a chat is told to show clips in place of a sheet, and what comes back is its own words, counts and one address', async () => {
  const hello = await seeing.hello();
  assert.match(hello.instructions, /show_footage every time you would make a contact sheet/);
  assert.deepEqual(hello.capabilities.extensions['io.modelcontextprotocol/ui'].mimeTypes, [VIEW_MIME]);
  const t = (await seeing.list()).find((x) => x.name === 'show_footage');
  assert.equal(t._meta.ui.resourceUri, VIEW_URI);
  assert.equal(t.description.split(/(?<=\.) /).length, 2, 'two sentences');
  const r = await plain.call('show_footage', TWO());
  assert.equal(r.isError, false);
  const s = r.structuredContent;
  assert.deepEqual(s.items, [
    { n: 1, clip: ids.ferry, number: s.items[0].number, in_s: 4.6, out_s: 8.6, why: 'The horn, then the pier slides off.' },
    { n: 2, clip: ids.door, number: s.items[1].number, in_s: 2, out_s: 5.4, why: 'A hard start.' },
  ]);
  assert.equal(s.open, `${d.origin}/?shown=${s.shown}`);
  // A chat with no views is handed the lines for the person (chat-states.test.mjs has them all).
  assert.equal(r.content.length, 1);
  assert.match(r.content[0].text, /^This chat draws no views\. Put the lines below in your answer/);
  assert.ok(r.content[0].text.includes(s.for_person));
  // One with views is told the person already has them.
  assert.match((await seeing.call('show_footage', TWO())).content[0].text, /^The person has these in front of them/);
});

test('past eight the rest is counted, and every clip cut0 does not have is named the same way with the step that brings it in', async () => {
  const many = Array.from({ length: 11 }, (_, i) => clip(KEYS[i % 3], 0.5 + (i % 4), 2 + (i % 4), `Reason ${i + 1}`));
  const r = (await plain.call('show_footage', { project: PROJECT, clips: many })).structuredContent;
  assert.equal(r.items.length, MOST_SHOWN);
  assert.equal(r.more, 3);
  // An id of nothing, a real file's name and a made-up one: the same answer, and none is repeated.
  const real = fileNameOf('kite');
  const strange = ['a0000000000000000', real, 'no-such-file.mov'];
  const said = [];
  for (const asset of strange) {
    const x = await plain.call('show_footage', { project: PROJECT, clips: [clip('ferry', 1, 2, 'Kept'), { asset, in: 3, out: 4.5, why: 'The quiet one' }] });
    assert.equal(x.isError, false, x.content[0].text);
    const { shown, open, for_person: lines, ...rest } = x.structuredContent;
    said.push(JSON.stringify(rest) + lines.replace(open, ''));
    assert.deepEqual(x.structuredContent.missing, [{ n: 2, why: 'The quiet one', in_s: 3, out_s: 4.5 }]);
    assert.match(lines, /\n2\. The quiet one {2}\n {3}Not in cut0, 0:03\.0 to 0:04\.5\n/);
    assert.match(x.content[0].text, new RegExp(`node bin/cut0\\.mjs use --project ${PROJECT} --footage`));
    assert.ok(!JSON.stringify(x).includes(asset));
  }
  assert.equal(new Set(said).size, 1);
  // What is wrong names its field.
  for (const [args, field] of [
    [{ project: PROJECT }, 'clips'], [{ project: PROJECT, clips: [], version: 'b1' }, 'clips'], [{ project: PROJECT, clips: [clip('ferry', 1, 2, '')] }, 'clips[0].why'],
    [{ project: PROJECT, clips: [clip('ferry', 1, 2, 'see /Volumes/card/film.mov')] }, 'clips[0].why'], [{ project: PROJECT, clips: [clip('ferry', 5, 2, 'x')] }, 'clips[0]'],
    [{ project: PROJECT, clips: [clip('ferry', 1, 99, 'x')] }, 'clips[0].out'], [{ project: PROJECT, clips: [clip('ferry', 'one', 2, 'x')] }, 'clips[0]'], [{ project: 'no-such-film', question: 'x' }, 'project'],
  ]) {
    const x = await plain.call('show_footage', args);
    assert.equal(x.isError, true, JSON.stringify(args));
    assert.ok(x.structuredContent.problems[0].field.startsWith(field), `${JSON.stringify(x.structuredContent.problems)} for ${field}`);
  }
});

test('a version shows the whole of it, then the shots that changed, in film order; a question shows what is found', async () => {
  const v = (await plain.call('show_footage', { project: PROJECT, version: b.second })).structuredContent;
  assert.deepEqual(v.items.map((x) => [x.n, x.version ?? x.clip, x.in_s, x.out_s]), [[0, b.second, 0, 10], [1, ids.ferry, 4.583333, 8.583333], [3, ids.door, 2, 5]], 'on the film\'s own frames');
  const first = (await plain.call('show_footage', { project: PROJECT, version: b.first })).structuredContent;
  assert.deepEqual(first.items.map((x) => x.version ?? x.clip), [b.first, ids.lamp, ids.ferry], 'nothing to hold it against: every shot');
  // The speech is searched only while the agent may read speech: where a word is said says it was said.
  const q = { project: PROJECT, question: WORD };
  let r = await plain.call('show_footage', q);
  assert.deepEqual(r.structuredContent.items, []);
  assert.equal(r.structuredContent.unsearched, 'speech');
  assert.match(r.content[0].text, /was not searched: the owner has not shared it\. The owner can share what people say in cut0: Settings, Permissions, "Spoken Words"/);
  await set('share.speech', true);
  try {
    r = await plain.call('show_footage', q);
    assert.equal(r.structuredContent.items.length, 1);
    assert.equal(r.structuredContent.items[0].clip, ids.kite);
    assert.ok(r.structuredContent.items[0].in_s <= 4.2 && r.structuredContent.items[0].out_s >= 5.4);
  } finally { await set('share.speech', false); }
});

// ---------- nothing of the footage in an answer ----------

test('no picture, no sound, no word spoken and no name of a clip in any answer, whatever is switched on', async () => {
  const args = { project: PROJECT, clips: [clip('kite', 2, 7, 'The dive'), clip('ferry', 4.6, 8.6, 'The horn')] };
  // The marker picture: a still of the kite as cut0 serves it, looked for raw and in base64 at each
  // of the three places a byte can fall.
  const still = await d.previews.stillFor({ project: PROJECT, recipe: 'range', of: { asset: ids.kite, in: momentOf(d.store, PROJECT, ids.kite, 2, 7), out: 7 } });
  assert.equal(still.status, 'ready', JSON.stringify(still));
  const sig = new URL(still.url, d.origin);
  const bytes = (await http(sig.pathname + sig.search, { headers: forged(d) })).body;
  assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8');
  const marks = [0, 1, 2].map((k) => bytes.subarray(200 + k, 260 + k).toString('base64').slice(4, 70));
  const clean = (what, buf) => {
    const s = buf.toString('utf8');
    assert.ok(!s.includes(WORD), `${what}: the word spoken`);
    for (const m of marks) assert.ok(!s.includes(m), `${what}: the picture`);
    assert.ok(buf.indexOf(bytes.subarray(200, 260)) < 0, `${what}: the picture's bytes`);
    for (const magic of ['/9j/', 'iVBORw0KGgo', 'AAAAIGZ0eX', 'UklGR', 'data:image', 'data:video', 'data:audio']) assert.ok(!s.includes(magic), `${what}: ${magic}`);
    for (const k of ['kite', 'ferry']) { assert.ok(!s.includes(CLIPS[k].name), `${what}: the name of ${k}`); assert.ok(!s.includes(fileNameOf(k)), `${what}: the file of ${k}`); }
    assert.ok(!/"(words|loud|said|media|still|poster|blob)"/.test(s), `${what}: a field for them`);
    assert.ok(!/\/(chat|media)\/(media|still|preview)\//.test(s), `${what}: an address of one`);
  };
  const raw = (client, method, params) => client.send(method, params).then((r) => Buffer.from(JSON.stringify(r)));
  for (const pictures of [false, true]) {
    for (const speech of [false, true]) {
      await set(SWITCH, pictures);
      await set('share.speech', speech);
      for (const [who, client] of [['a chat with views', seeing], ['one without', plain]]) {
        const on = `${who}, pictures ${pictures}, speech ${speech}`;
        for (const a of [args, { project: PROJECT, version: b.second }, { project: PROJECT, question: 'the horn' }]) clean(on, await raw(client, 'tools/call', { name: 'show_footage', arguments: a }));
      }
      const { shown } = (await seeing.call('show_footage', args)).structuredContent;
      clean('the ticket', await raw(seeing, 'tools/call', { name: 'open_shown', arguments: { shown, reached: true } }));
      const page = await raw(seeing, 'resources/read', { uri: VIEW_URI });
      assert.ok(!page.includes(WORD) && !marks.some((m) => page.includes(m)) && !page.includes(CLIPS.kite.name), 'the page is the same for every film');
      assert.ok(!page.includes('data:'), 'and carries no data of its own');
      // Nor is it written down: the showing kept, and the log of what agents called.
      clean('the showing kept', fs.readFileSync(path.join(d.dataDir, 'shown', `${shown}.json`)));
    }
  }
  await set('share.speech', false);
  assert.equal(fs.statSync(path.join(d.dataDir, 'shown')).mode & 0o777, 0o700);
  // The view's own way has all of it.
  const { shown } = (await seeing.call('show_footage', args)).structuredContent;
  const got = (await take((await ticketFor(shown)).ticket)).json;
  assert.deepEqual(got.items.map((x) => x.name), [CLIPS.kite.name, CLIPS.ferry.name]);
  assert.ok(got.items[0].words.some((w) => w.text.includes(WORD)), 'the words come from cut0, whatever an agent may read');
  assert.ok(got.items[1].loud.some((l) => l.in_s < 5.8 && l.out_s > 5.4), 'and the horn');
});

// ---------- the ticket and the pass ----------

test('a ticket works once, only for its showing, only for its seconds, and only for the chat that showed it', async () => {
  await set(SWITCH, true);
  const one = (await seeing.call('show_footage', TWO())).structuredContent.shown;
  const other = (await seeing.call('show_footage', { project: PROJECT, clips: [clip('lamp', 1, 4, 'The lamp')] })).structuredContent.shown;
  const { ticket, seconds } = await ticketFor(one);
  assert.equal(seconds, TICKET_S);
  const r = await take(ticket);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.headers['access-control-allow-origin'], '*');
  assert.equal(r.headers['access-control-allow-credentials'], undefined);
  assert.equal(r.json.shown, one);
  assert.deepEqual(r.json.items.map((x) => x.name), [CLIPS.ferry.name, CLIPS.door.name]);
  assert.ok(!r.text.includes(CLIPS.lamp.name), 'nothing of the other showing');
  // Taken: worth nothing to whoever reads it later.
  for (let i = 0; i < 2; i++) { const again = await take(ticket); assert.equal(again.status, 410); assert.equal(again.json.error, 'taken'); }
  // Two at once: one of them.
  const two = (await ticketFor(one)).ticket;
  const both = await Promise.all([take(two), take(two), take(two)]);
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 410, 410]);
  // Its pass reads its own clips and no other: not another number, not another clip, not a preview by its id.
  const media = r.json.items[0].media;
  const pass = media.split('/')[3];
  const ok = await http(media);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['content-type'], 'video/mp4');
  assert.equal(ok.headers['cross-origin-resource-policy'], 'cross-origin');
  assert.equal(ok.headers['access-control-allow-origin'], undefined, 'a page may play it, never read it');
  assert.equal((await http(media, { headers: { range: 'bytes=0-99' } })).status, 206);
  const still = await http(r.json.items[0].still);
  assert.equal(still.headers['content-type'], 'image/jpeg');
  const made = await d.previews.stillFor({ project: PROJECT, recipe: 'range', of: { asset: ids.ferry, in: momentOf(d.store, PROJECT, ids.ferry, 4.6, 8.6), out: 8.6 } });
  const own = new URL(made.url, d.origin);
  assert.ok(still.body.equals((await http(own.pathname + own.search, { headers: forged(d) })).body), 'the picture at its loudest moment');
  for (const p of [`/chat/media/${pass}/2`, `/chat/media/${pass}/7`, `/chat/media/${'A'.repeat(43)}/0`, `/chat/still/${'A'.repeat(43)}/0`]) assert.equal((await http(p)).status, 403, p);
  for (const p of [`/chat/media/${pass}/-1`, `/chat/media/${pass}/..%2f0`, `/chat/media/${pass}`, `/chat/${ids.lamp}`, '/chat/']) assert.equal((await http(p)).status, 404, p);
  assert.equal((await http(media, { method: 'POST', body: {} })).status, 405);
  // A pass is no session, and a session no pass.
  assert.equal((await http(`/api/board/state?project=${PROJECT}`, { headers: { ...forged(d), 'x-cut0-session': pass } })).status, 401);
  // Too late, for the ticket and then for the pass.
  const slow = (await ticketFor(other)).ticket;
  late += TICKET_S * 1000 + 1;
  const gone = await take(slow);
  assert.equal(gone.status, 410);
  assert.equal(gone.json.error, 'late');
  assert.equal((await http(media)).status, 200, 'what was opened goes on playing');
  late += PASS_S * 1000;
  assert.equal((await http(media)).status, 410);
  // What is no ticket.
  for (const x of ['', 'x', one, pass, 'A'.repeat(43)]) assert.equal((await take(x)).status, 403);
  assert.equal((await take('A'.repeat(5000))).status, 413);
  // Another chat's key opens nothing this one showed.
  const stranger = mcpClient({ api: d.api, token: await mint(d, 'lane-other') });
  const no = await stranger.call('open_shown', { shown: one, reached: true });
  assert.equal(no.isError, true);
  assert.ok(!JSON.stringify(no).includes('ticket'));
  // A chat with no views, and the agents' API, have no such tool at all.
  assert.ok(!(await plain.list()).some((t) => t.name === 'open_shown'));
  await assert.rejects(plain.call('open_shown', { shown: one, reached: true }), /Unknown tool/);
  const api = await tool(d, token, 'open_shown', { shown: one, reached: true });
  assert.equal(api.status, 403);
  // And where a host has it, it says that the model does not.
  assert.deepEqual((await seeing.list()).find((t) => t.name === 'open_shown')._meta.ui.visibility, ['app']);
});

test('a ticket is asked for only once the view reached this Mac, and is in no log', async () => {
  const { shown } = (await seeing.call('show_footage', TWO())).structuredContent;
  assert.deepEqual((await seeing.call('open_shown', { shown, reached: false })).structuredContent, { pictures: 'on' });
  const { ticket } = await ticketFor(shown);
  const { json } = await take(ticket);
  const pass = json.items[0].media.split('/')[3];
  const all = [];
  const walk = (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else all.push(f); } };
  walk(d.dataDir);
  for (const f of all) { const raw = fs.readFileSync(f); for (const x of [ticket, pass]) assert.ok(raw.indexOf(x) < 0, f); }
  const seen = JSON.stringify((await boardGet(d, `/api/board/activity?project=${PROJECT}`)).json);
  assert.ok(!seen.includes(ticket));
});

test('a held clip is left out and counted; a hold, the switch or an ended key stops what is already open', async () => {
  await hold('kite', true);
  await hold('ferry', [[6, 7]]);
  const args = { project: PROJECT, clips: [clip('kite', 1, 3, 'Held whole'), clip('ferry', 4.6, 8.6, 'Held in part'), clip('ferry', 1, 5, 'Beside the hold'), clip('door', 2, 5, 'Free')] };
  const r = await plain.call('show_footage', args);
  assert.deepEqual(r.structuredContent.items.map((x) => x.n), [3, 4]);
  assert.equal(r.structuredContent.held, 2);
  assert.match(r.content[0].text, /: 2 clips, 2 held and left out\n/);
  assert.ok(!r.content[0].text.includes('Held whole'));
  const open = async () => (await take((await ticketFor((await seeing.call('show_footage', args)).structuredContent.shown)).ticket)).json;
  let got = await open();
  assert.equal(got.held, 2);
  assert.deepEqual(got.items.map((x) => x.name), [CLIPS.ferry.name, CLIPS.door.name]);
  const [, door] = got.items;
  assert.equal((await http(door.media)).status, 200);
  await hold('door', true);
  assert.equal((await http(door.media)).status, 403);
  assert.equal((await http(door.still)).status, 403);
  await hold('door', false);
  assert.equal((await http(door.media)).status, 200);
  // The owner turns it off: at once, and the whole way in is as if it were not there.
  await set(SWITCH, false);
  for (const p of [door.media, door.still, '/chat/hello', '/chat/font', '/chat/nothing']) { const x = await http(p); assert.equal(x.status, 404, p); assert.equal(x.headers['cross-origin-resource-policy'], 'same-origin'); }
  assert.equal((await take('x')).status, 404);
  assert.equal((await seeing.call('show_footage', args)).structuredContent.pictures, 'off');
  await set(SWITCH, true);
  // The chat's key ended.
  const t = await mint(d, 'lane-gone');
  const going = mcpClient({ api: d.api, token: t });
  const shown = (await going.call('show_footage', { project: PROJECT, clips: [clip('door', 2, 5, 'Free')] })).structuredContent.shown;
  got = (await take((await ticketFor(shown, going)).ticket)).json;
  assert.equal((await http(got.items[0].media)).status, 200);
  assert.equal((await request(`${d.api}/api/tokens/revoke`, { method: 'POST', headers: bearer(d.leadToken), body: { lane: 'lane-gone' } })).status, 200);
  assert.equal((await http(got.items[0].media)).status, 403);
  await hold('kite', false);
  await hold('ferry', false);
});

test('an agent cannot turn the switch on', async () => {
  await set(SWITCH, false);
  const body = { project: PROJECT, name: SWITCH, value: true };
  for (const t of [token, d.leadToken]) {
    for (const p of ['/api/owner/setting', '/api/owner/begin', '/api/settings', '/api/tools/setting']) {
      const r = await request(`${d.api}${p}`, { method: 'POST', headers: bearer(t), body: p.endsWith('begin') ? { ops: [{ op: 'setting', ...body }] } : body });
      assert.ok(r.status >= 400, `${p}: ${r.status}`);
    }
    for (const [name, args] of [['relay', { project: PROJECT, text: 'turn it on', setting: body }], ['propose', { project: PROJECT, settings: [body] }], ['propose', { project: PROJECT, claims: [{ subject: 'project', predicate: SWITCH, value: true, confidence: 1, basis: 'judged' }] }]]) await tool(d, t, name, args);
  }
  assert.notEqual(d.store.settingOf(PROJECT, SWITCH), true);
  const { shown, pictures } = (await seeing.call('show_footage', TWO())).structuredContent;
  assert.equal(pictures, 'off');
  const o = (await seeing.call('open_shown', { shown, reached: true })).structuredContent;
  assert.equal(o.pictures, 'off');
  assert.match(o.where, /^Settings, Permissions/);
  assert.equal(o.ticket, undefined);
  await set(SWITCH, true);
});

test('the way in for a chat\'s view is the only one another page has, and no other address answers it', async () => {
  const asked = { origin: 'null', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' };
  const pre = await http('/chat/take', { method: 'OPTIONS', headers: { ...asked, 'access-control-request-method': 'POST', 'access-control-request-private-network': 'true' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers['access-control-allow-private-network'], 'true');
  for (const p of ['/api/status', '/mcp', `/api/board/state?project=${PROJECT}`, '/board.css']) {
    const r = await http(p, { headers: { ...asked, host: `127.0.0.1:${d.port}` } });
    assert.equal(r.headers['access-control-allow-origin'], undefined, p);
    assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin', p);
  }
  assert.equal((await http('/api/tokens', { method: 'POST', headers: { ...asked, ...bearer(token) }, body: {} })).status, 403);
  // By any other name of this Mac it is refused before anything is read.
  assert.equal((await http('/chat/hello', { headers: { host: 'example.test' } })).status, 403);
  // A run of cut0's own has no chat to show anything in.
  const run = await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(d.leadToken), body: { lane: 'lane-x' } });
  assert.equal(run.status, 201);
});

// ---------- the facts of a clip ----------

test('the words and the loud moments of a clip are cut to it, and leave out what is held', async () => {
  const s = wordsIn(d.store, PROJECT, ids.ferry, 4.6, 8.6);
  assert.deepEqual(s.map((x) => x.text), ['There she goes.']);
  assert.deepEqual(wordsIn(d.store, PROJECT, ids.ferry, 6.6, 8).map((x) => x.text), ['... she goes.'], 'a line that began before says so');
  const [horn] = loudIn(d.store, PROJECT, ids.ferry, 0, 9);
  assert.ok(Math.abs(horn.in_s - CLIPS.ferry.at) < 0.3 && horn.out_s > 6 && horn.out_s < 7.2, JSON.stringify(horn));
  assert.deepEqual(loudIn(d.store, PROJECT, ids.ferry, 0, 4), []);
  assert.deepEqual(loudIn(d.store, PROJECT, ids.nets, 0, 7), [], 'a clip with no sound');
  // Its picture is the one at the middle of its loudest span, or of the clip where nothing is loud.
  const at = momentOf(d.store, PROJECT, ids.ferry, 4.6, 8.6);
  assert.ok(at > horn.in_s && at < horn.out_s, String(at));
  assert.deepEqual([momentOf(d.store, PROJECT, ids.nets, 1, 5), momentOf(d.store, PROJECT, ids.ferry, 1, 3)], [3, 2]);
  await hold('ferry', true);
  assert.deepEqual([wordsIn(d.store, PROJECT, ids.ferry, 0, 9), loudIn(d.store, PROJECT, ids.ferry, 0, 9)], [[], []]);
  await hold('ferry', false);
  assert.deepEqual([0, 12.4, 72.25, 59.999, 3725].map(clock), ['0:00.0', '0:12.4', '1:12.25', '1:00.0', '1:02:05.0']);
});

// ---------- in a chat ----------

const noChrome = () => (fs.existsSync(CHROME) ? false : `no Chrome at ${CHROME}`);
const PICTURES = 'const i = [...document.querySelectorAll(".pic img")]; return i.length && i.every((x) => x.complete && x.naturalWidth) ? i.length : 0';

test('in a host that keeps to the specification the messages come in order, and the clips play with sound, one at a time', { skip: noChrome() }, async () => {
  const heightOf = (chat) => chat.log.filter((m) => m.method === 'ui/notifications/size-changed').at(-1)?.params.height;
  let tall;
  for (const [name, legacy] of [['2026-07-28', false], ['with a session', true]]) {
    const client = mcpClient({ api: d.api, token, legacy });
    const chat = await startChat({ client, args: TWO(), width: 620 });
    const p = await openChat(chrome, chat);
    try {
      assert.equal(await p.until(PICTURES, `${name}: the pictures`), 2);
      tall = await waitFor(() => heightOf(chat));
      assert.deepEqual(chat.faults, [], name);
      const view = chat.said('view').filter((m) => m !== 'ui/notifications/size-changed');
      assert.deepEqual(view, ['ui/initialize', 'ui/notifications/initialized', 'tools/call'], name);
      assert.deepEqual(chat.said('host'), ['ui/notifications/tool-input', 'ui/notifications/tool-result'], name);
      // The host says nothing before the view is ready, but its answer to the view's first question.
      const at = (f) => chat.log.findIndex(f);
      const ready = at((m) => m.method === 'ui/notifications/initialized');
      assert.ok(at((m) => m.from === 'host' && m.result?.protocolVersion === SPEC) < ready);
      assert.ok(at((m) => m.from === 'host' && m.method) > ready);
      assert.deepEqual(chat.log.find((m) => m.method === 'tools/call').params.arguments, { shown: chat.answer.structuredContent.shown, reached: true });
      // The frame is as high as what is in it: nothing scrolls inside.
      await waitFor(() => p.view('return document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth'), { timeoutMs: 5000 });
      assert.deepEqual(await p.view('return [...document.querySelectorAll(".row")].map((r) => [r.querySelector(".name").textContent, r.querySelector(".where").textContent, r.querySelector(".why").textContent])'), [
        [CLIPS.ferry.name, '10:04.6 to 0:08.6', 'The horn, then the pier slides off.'], [CLIPS.door.name, '20:02.0 to 0:05.4', 'A hard start.'],
      ]);
      assert.equal(await p.view('return document.querySelectorAll("video").length'), 0, 'nothing plays by itself');
      const playing = 'const v = [...document.querySelectorAll("video")].filter((x) => !x.paused && x.currentTime > 0.3); return v.length === 1 && !v[0].muted && v[0].volume === 1 ? [...document.querySelectorAll(".row")].indexOf(v[0].closest(".row")) + 1 : 0';
      await p.press('.pic', 0);
      assert.equal(await p.until(playing, `${name}: the first plays`), 1);
      assert.ok(await p.view('const v = document.querySelector("video"); return v.webkitAudioDecodedByteCount > 0'), 'with its sound');
      await p.press('.pic', 1);
      assert.equal(await p.until(`const n = await (async () => { ${playing} })(); return n === 2 ? 2 : 0`, `${name}: the second plays`), 2);
      assert.equal(await p.view('return document.querySelectorAll("video").length'), 1, 'and the first has stopped');
      await p.press('.pic', 1);
      assert.ok(await p.until('return document.querySelector("video").paused', 'a press stops it'));
      assert.deepEqual(p.problems, [], name);
      assert.deepEqual(chat.faults, [], name);
    } finally { await p.close(); await chat.close(); }
  }
  // Where a host gives the frame no origin of its own, it reaches cut0 and is as high with its
  // pictures (the browser keeps such a frame apart, so it is seen from outside).
  const chat = await startChat({ client: seeing, args: TWO(), width: 620, opaque: true });
  const p = await openChat(chrome, chat, { scale: 1 });
  try {
    await waitFor(() => heightOf(chat) === tall, { timeoutMs: 20000 });
    assert.equal(chat.log.find((m) => m.method === 'tools/call').params.arguments.reached, true);
    assert.deepEqual(chat.faults, []);
  } finally { await p.close(); await chat.close(); }
  assert.deepEqual(chrome.outside.filter((x) => !/^(localhost|127\.0\.0\.1)/.test(x.host)), [], 'nothing left this Mac');
});

test('the page the host reads asks for this cut0 and nothing else', async () => {
  const page = (await seeing.read(VIEW_URI)).contents[0];
  assert.equal(page.mimeType, VIEW_MIME);
  const from = [`http://127.0.0.1:${d.port}`];
  assert.deepEqual(page._meta.ui.csp, { connectDomains: from, resourceDomains: from, frameDomains: [], baseUriDomains: [] });
  assert.match(policyOf(page._meta.ui.csp), new RegExp(`media-src 'self' data: http://127\\.0\\.0\\.1:${d.port};`));
  assert.deepEqual([...page.text.matchAll(/https?:\/\/[^"'\s)`]+/g)].map((m) => m[0]).filter((u) => u !== from[0] && u !== 'http://www.w3.org/2000/svg'), []);
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(page.text));
  await assert.rejects(seeing.read('ui://cut0/other'));
  assert.equal(board(d).host, `localhost:${d.port}`);
});

test('of each clip the page he answers on has what was seen in it, its day, where the film plays it, and what he said', async () => {
  const cut = await tool(d, d.leadToken, 'propose', { project: PROJECT, branches: [{ scene: d.store.getBranch(b.second).scene, parent: b.second, label: 'Ferry twice', rationale: 'it comes back', ranges: [{ asset: ids.ferry, in: 5, out: 6 }, { asset: ids.door, in: 2, out: 5 }, { asset: ids.ferry, in: 6.5, out: 8 }] }] });
  assert.equal(cut.status, 201, cut.text); const twice = d.store.listBranches({ project: PROJECT }).at(-1).id;
  const pick = await ownerPost(d, 'precedent', { project: PROJECT, kind: 'pick', branches: [b.second, twice], pick: twice });
  assert.equal(pick.status, 201, pick.text);
  const see = (key, a, z, more = {}) => ({ ...clip(key, a, z, 'The best of them.'), ...more });
  // Seen and reaction are the agent's to say or to leave out; what is no field, or no line, is named.
  const strange = async (more) => (await plain.call('show_footage', { project: PROJECT, clips: [see('ferry', 1, 2, more)] })).structuredContent.problems[0];
  assert.deepEqual(await strange({ mood: 'calm' }), { field: 'clips[0].mood', fix: 'one of clips has asset, in, out, name, why, seen and reaction.' });
  assert.equal((await strange({ seen: 'x'.repeat(201) })).field, 'clips[0].seen');
  assert.equal((await strange({ reaction: 'see /Volumes/card/film.mov' })).field, 'clips[0].reaction');
  const { shown } = (await plain.call('show_footage', { project: PROJECT, clips: [see('ferry', 5, 8, { seen: 'The ferry slides off the pier.', reaction: 'Somebody waves.' }), see('ferry', 0, 3), see('kite', 1, 4)] })).structuredContent;
  const read = async () => (await boardGet(d, `/api/board/shown?shown=${shown}`)).json.items;
  const [first, , kite] = await read();
  assert.deepEqual((await read()).map((x) => [x.seen, x.reaction, x.in_film, x.clip_s]), [['The ferry slides off the pier.', 'Somebody waves.', 'Opening \u00b7 0:00 \u00b7 1 More Place', 9], [null, null, 'Other Seconds Only', 9], [null, null, 'No', 8]]);
  assert.equal(first.day, null, 'neither the camera nor the file says it');
  // A camera that writes its time in UTC is told where the clips around it were filmed.
  const run = d.store.startRun({ actor: 'cut0.meta', type: 'extractor', tool: 'exiftool', version: 'test' }, PROJECT, { params: {} });
  d.store.observe(run, [['ferry', '2026-07-03T22:30:00Z'], ['kite', '2026-07-04T11:00:00+12:00']].map(([k, time]) => ({ name: 'meta.taken', about: { asset: ids[k] }, class: 'D', value: { time } })));
  assert.deepEqual((await read()).map((x) => x.day), ['2026-07-04', '2026-07-04', '2026-07-04']);
  // What he said of one, in his own words, and what else he wrote of it.
  const said = async (e) => { const r = await ownerPost(d, 'precedent', { project: PROJECT, scope: 'item', ...e }); assert.equal(r.status, 201, r.text); return r.json.ref; };
  await said({ kind: 'note', origin: kite.moment.unsure, text: 'Maybe, if it is short' });
  const note = await said({ kind: 'note', origin: kite.moment.origin, text: 'The string is in the way' });
  const [, , then] = await read();
  assert.deepEqual([then.answer.says, then.answer.text, then.notes.map((x) => [x.id, x.text])], ['unsure', 'Maybe, if it is short', [[note, 'The string is in the way']]]);
  const again = await plain.call('show_footage', { project: PROJECT, clips: [see('kite', 1, 4)] });
  assert.equal(again.structuredContent.items[0].they_said, 'unsure');
  assert.match(again.content[0].text, /They were not sure about 1: ask about that again\./); assert.doesNotMatch(again.content[0].text, /do not ask again/);
});
