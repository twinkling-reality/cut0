// The chats connected to a film as the engine keeps them (src/chats.mjs, src/connect.mjs): calls
// refused because a chat's key has ended, told by chat and never with the key; keys cut0 never made,
// only counted; a chat connected again as it was; and the owner's connect and disconnect kept as the
// owner's. Made-up films and chats only, and no key in anything the daemon keeps, says or reads out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, bearer, ownerPost, boardGet, forged, waitFor } from './helpers.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { createChats, FILE } from '../src/chats.mjs';
import { keepFolders, readKey } from '../src/agent-loop/connection.mjs';

const REMOVE = 'claude mcp remove --scope local cut0';
const KEY = /Bearer (cut0_[A-Za-z0-9_-]+)"/;
let d;
let dir;
const said = [];
const keys = []; // every key this file was given, to look for wherever none may be
const print = console.log;
// The daemon says what it does on the console: kept here, to look through.
const options = () => ({ dataDir: path.join(dir, 'data'), claudeProjects: path.join(dir, 'sessions'), quiet: false });
const film = (project) => boardGet(d, `/api/board/chats?project=${project}`);
const chatsOf = async (project = 'reel') => { const r = await film(project); assert.equal(r.status, 200, r.text); return r.json; };
const chat = async (lane, project) => (await chatsOf(project)).chats.find((c) => c.lane === lane) ?? null;
const mcp = (key, body = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'made-up', version: '1' } } }) => request(`${d.api}/mcp`, {
  method: 'POST', headers: { ...(key ? bearer(key) : {}), accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, body,
});
const call = (key, name, args = {}) => mcp(key, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } });
async function connect(input) {
  const r = await ownerPost(d, 'connect', { project: 'reel', ...input });
  assert.equal(r.status, 201, r.text);
  const key = KEY.exec(r.json.connect.line)?.[1];
  if (key) keys.push(key);
  return { ...r.json.connect, key };
}
const disconnect = (lane, more = {}) => ownerPost(d, 'disconnect', { lane, ...more });
const refusedIs = (lane, times) => waitFor(async () => (await chat(lane))?.refused?.times === times, { timeoutMs: 10000, everyMs: 10 });
// Every byte kept in the data and key folders, and everything the daemon said.
function kept() {
  const out = [...said];
  const walk = (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else out.push(fs.readFileSync(f).toString('latin1')); } };
  for (const p of [options().dataDir, `${options().dataDir}-keys`]) walk(p);
  return out.join('\n');
}
// No key, and no piece of one: its secret part is looked for in eight-letter pieces.
const noKeyIn = (text, what) => { for (const k of keys) for (let i = 5; i + 8 <= k.length; i += 8) assert.ok(!text.includes(k.slice(i, i + 8)), `${what} holds part of a key`); };

before(async () => {
  dir = tmpDir('chats');
  fs.mkdirSync(path.join(dir, 'sessions'));
  console.log = (...a) => { said.push(a.map(String).join(' ')); };
  d = await startTestDaemon('chats', options());
  d.store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
  d.store.createProject(DAEMON, { id: 'elsewhere', title: 'Elsewhere' });
});
after(async () => { await d?.stop(); console.log = print; });

test('a chat is not heard from until it calls with its key, and then at a time', async () => {
  assert.deepEqual(await chatsOf(), { project: 'reel', chats: [], everywhere: [], elsewhere: [], unknown_keys: { times: 0, last: null } });
  const c = await connect();
  const fresh = await chat(c.lane);
  assert.deepEqual([fresh.live, fresh.heard, fresh.refused, fresh.title, fresh.role, fresh.agents], [true, null, null, null, null, 0]);
  assert.ok(Math.abs(Date.parse(fresh.connected) - Date.now()) < 20000);
  // The first thing a chat sends is no tool call, and counts.
  assert.equal((await mcp(c.key)).status, 200);
  const heard = await chat(c.lane);
  assert.ok(heard.heard >= fresh.connected, JSON.stringify(heard));
  // In its own film alone; another film says where it is.
  const away = await chatsOf('elsewhere');
  assert.deepEqual([away.chats, away.elsewhere], [[], [{ lane: c.lane, title: null, role: null, film: 'Reel' }]]);
  // Read by the owner's page alone.
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/chats?project=reel`, { headers: { ...forged(d), ...bearer(c.key) } })).status, 401);
  assert.equal((await film('nope')).status, 404);
});

test('a call with a key that has ended is told by its chat, and every refusal reads the same', async () => {
  const c = await connect();
  await mcp(c.key);
  assert.equal((await disconnect(c.lane)).status, 201);
  assert.equal(await chat(c.lane), null, 'a chat that is gone and silent is no row');
  const unknownWas = (await chatsOf()).unknown_keys.times;

  const made = `cut0_${'m'.repeat(32)}`; // a key cut0 never made
  const answers = [await mcp(c.key), await mcp(made), await mcp(null), await mcp('not-a-key'), await request(`${d.api}/api/tools/find`, { method: 'POST', headers: bearer(c.key), body: {} })];
  for (const a of answers) {
    assert.equal(a.status, 401);
    assert.equal(a.text, answers[0].text);
    assert.deepEqual(Object.keys(a.headers).filter((k) => k !== 'date'), Object.keys(answers[0].headers).filter((k) => k !== 'date'));
  }
  await refusedIs(c.lane, 2);
  const row = await chat(c.lane);
  assert.deepEqual([row.live, row.refused.times], [false, 2]);
  assert.ok(row.refused.first <= row.refused.last);
  // A key cut0 never made is counted and nothing more; a call with no key is not.
  const view = await chatsOf();
  assert.equal(view.unknown_keys.times, unknownWas + 2);
  assert.deepEqual(Object.keys(view.unknown_keys), ['times', 'last']);
  assert.ok(!JSON.stringify(view).includes('mmmm') && !JSON.stringify(view).includes('not-a-key'));
});

test('a chat that calls a thousand times changes two numbers, and the file stays one line a chat', async () => {
  const c = await connect();
  await disconnect(c.lane);
  for (let i = 0; i < 20; i++) await Promise.all(Array.from({ length: 50 }, () => mcp(c.key)));
  await refusedIs(c.lane, 1000);
  const file = path.join(options().dataDir, FILE);
  await waitFor(() => fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).chats[c.lane]?.refused?.times === 1000, { timeoutMs: 15000 });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(fs.statSync(file).size < 2000, fs.readFileSync(file, 'utf8'));
  noKeyIn(kept(), 'what the daemon keeps or says');
});

test('connected again: a new key with what the chat had, an end to the old one, and the refusals start over', async () => {
  const c = await connect({ role: 'Sound', title: 'The song', scene: undefined });
  const was = d.store.tokens().filter((t) => t.lane === c.lane).pop();
  await disconnect(c.lane);
  await mcp(c.key);
  await refusedIs(c.lane, 1);
  const again = await connect({ lane: c.lane, again: true });
  assert.equal(again.lane, c.lane);
  assert.ok(again.line.startsWith(`${REMOVE}; claude mcp add `), 'the old entry goes first');
  assert.notEqual(again.key, c.key);
  const row = await chat(c.lane);
  assert.deepEqual([row.live, row.heard, row.refused, row.title, row.role], [true, null, null, 'The song', 'Sound']);
  const now = d.store.tokens().filter((t) => t.lane === c.lane).pop();
  assert.deepEqual([now.scopes, now.budget], [was.scopes, was.budget]);
  const resumed = (await call(again.key, 'lane_resume')).json.result.structuredContent;
  assert.deepEqual([resumed.lane, resumed.work.title, resumed.work.project], [c.lane, 'The song', 'reel']);
  assert.match(resumed.line, /You write only in project reel/);

  // While its key still works: that key ends, and the agents it connected keep theirs.
  const boss = await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(d.leadToken), body: { lane: 'made-up-chat', project: 'reel', scopes: ['read', 'tokens'], budget: { posts_per_hour: 3 } } });
  const helper = await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(boss.json.token), body: { lane: 'made-up-helper', project: 'reel', scopes: ['read'] } });
  keys.push(boss.json.token, helper.json.token);
  assert.equal((await chat('made-up-chat')).agents, 1);
  assert.equal(await chat('made-up-helper'), null, 'told of with the chat that connected it');
  const newer = await connect({ lane: 'made-up-chat', again: true });
  assert.equal((await mcp(boss.json.token)).status, 401);
  assert.equal((await mcp(helper.json.token)).status, 200);
  assert.equal((await mcp(newer.key)).status, 200);
  const token = d.store.tokens().filter((t) => t.lane === 'made-up-chat').pop();
  assert.deepEqual([token.scopes, token.budget.posts_per_hour], [['read', 'tokens'], 3]);
  // Its old key is refused on a chat that is heard from: both are said.
  await refusedIs('made-up-chat', 1);
  const both = await chat('made-up-chat');
  assert.ok(both.live && both.heard, JSON.stringify(both));
});

test('only a chat of the film is connected again, and as it was', async () => {
  const c = await connect();
  for (const [input, status] of [
    [{ project: 'elsewhere', lane: c.lane }, 404], [{ lane: 'chat-999' }, 404], [{ lane: 'lead' }, 404], [{ lane: 'run-1' }, 404], [{ lane: 'made-up-helper' }, 404],
    [{ lane: c.lane, title: 'Another' }, 422], [{ lane: c.lane, scene: 'opening' }, 422],
  ]) {
    const r = await ownerPost(d, 'connect', { project: 'reel', again: true, ...input });
    assert.equal(r.status, status, `${JSON.stringify(input)}: ${r.text}`);
  }
  assert.equal((await mcp(c.key)).status, 200, 'nothing was ended');
  // Without `again` a name of cut0's own is still no name to ask for.
  assert.equal((await ownerPost(d, 'connect', { project: 'reel', lane: c.lane })).status, 403);
});

test('which films a chat hears of is said, and the owner changes it with the key it has', async () => {
  const c = await connect({ title: 'One film' });
  const minted = await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(d.leadToken), body: { lane: 'helper-of-all', title: 'Every film', scopes: ['read', 'propose', 'post', 'export', 'tokens'] } });
  assert.equal(minted.status, 201, minted.text);
  keys.push(minted.json.token);
  const its = (await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(minted.json.token), body: { lane: 'helper-of-helper' } })).json.token;
  keys.push(its);
  const all = async (project) => (await chatsOf(project)).everywhere.map((x) => [x.lane, x.title, x.hears]);
  const other = async (key) => { const r = await call(key, 'read', { uri: 'cut0://project/elsewhere' }); return !r.json.result.isError; };
  const hears = (lane, project, a) => ownerPost(d, 'chat_hears', { lane, project, all: a });
  assert.deepEqual([(await chat(c.lane)).hears, await all('reel'), await all('elsewhere')], [['Reel'], [['helper-of-all', 'Every film', null]], [['helper-of-all', 'Every film', null]]]);
  assert.deepEqual([await other(c.key), await other(minted.json.token)], [false, true]);

  // Each the other way round: the key goes on working, and where it may write goes with it.
  for (const [lane, a] of [[c.lane, true], ['helper-of-all', false]]) assert.equal((await hears(lane, 'reel', a)).status, 201);
  assert.deepEqual([(await chat('helper-of-all')).hears, (await chat('helper-of-all')).title, await all('elsewhere')], [['Reel'], 'Every film', [[c.lane, 'One film', null]]]);
  assert.deepEqual([await other(c.key), await other(minted.json.token)], [true, false]);
  assert.equal(await other(its), false, 'nor does an agent it connected hear of the others');
  const writes = async (key) => !(await call(key, 'propose', { project: 'elsewhere', claims: [{ subject: 'project', predicate: 'mood', value: 'calm', confidence: 0.5 }] })).json.result.isError;
  assert.deepEqual([await writes(c.key), await writes(minted.json.token)], [true, false]);

  // Connected again, it stays as it was; a chat of one film is changed from that film alone, and only by the owner.
  const again = await connect({ lane: c.lane, again: true });
  assert.deepEqual([await other(again.key), (await all('reel')).map(([lane]) => lane)], [true, [c.lane]]);
  assert.equal((await hears(c.lane, 'elsewhere', false)).status, 201);
  for (const [lane, project, a, status] of [[c.lane, 'reel', true, 404], ['lead', 'reel', false, 404], ['nobody', 'reel', false, 404], [c.lane, 'elsewhere', 'yes', 422]]) assert.equal((await hears(lane, project, a)).status, status, `${lane} ${project}`);
  assert.deepEqual([await other(again.key), (await chatsOf('elsewhere')).chats.map((x) => [x.lane, x.hears])], [true, [[c.lane, ['Elsewhere']]]]);
  for (const lane of [c.lane, 'helper-of-all']) assert.equal((await disconnect(lane)).status, 201);
});

test('a chat whose key has ended is disconnected once more, and its refusals are told no more', async () => {
  const c = await connect();
  await disconnect(c.lane);
  assert.equal((await disconnect(c.lane, { refused: true })).status, 404, 'nothing refused yet');
  await mcp(c.key);
  await refusedIs(c.lane, 1);
  assert.equal((await disconnect(c.lane)).status, 404, 'no key to end');
  const r = await disconnect(c.lane, { refused: true });
  assert.equal(r.status, 201, r.text);
  assert.deepEqual(r.json.disconnect, { lane: c.lane, ended: 0, line: REMOVE });
  assert.equal(await chat(c.lane), null);
  // It calls on: told again.
  await mcp(c.key);
  await refusedIs(c.lane, 1);
});

test('a chat whose folder cut0 knows stays there once it is disconnected, and gets its new key there by one act', async () => {
  const c = await connect({ title: 'Made in a folder' });
  const keyDir = `${options().dataDir}-keys`;
  const folder = path.join(dir, 'A film');
  assert.deepEqual((await chat(c.lane)).folders, []);
  assert.equal(c.kept, undefined, 'one whose folder it does not know gets a line to paste');
  keepFolders(keyDir, c.lane, [{ folder, made: null, by: 'use' }]);
  assert.deepEqual((await chat(c.lane)).folders, [folder]);
  assert.equal((await disconnect(c.lane)).status, 201);
  const gone = await chat(c.lane);
  assert.deepEqual([gone.live, gone.refused, gone.folders], [false, null, [folder]]);
  assert.equal(readKey(keyDir, c.lane), null);
  const again = await connect({ lane: c.lane, again: true });
  assert.equal(again.kept, true);
  assert.equal(readKey(keyDir, c.lane).token, again.key);
  assert.deepEqual([(await chat(c.lane)).live, (await call(again.key, 'lane_resume')).status], [true, 200]);
  keepFolders(keyDir, c.lane, []);
  assert.equal((await disconnect(c.lane)).status, 201);
  assert.equal(await chat(c.lane), null, 'one with no folder is gone with its key, as before');
});

test('what the owner connects and disconnects is kept as the owner\'s, and no token can claim it', async () => {
  const last = d.store.db.prepare('SELECT max(id) AS n FROM events').get().n;
  const calls = () => d.store.db.prepare("SELECT count(*) AS n FROM calls WHERE tool IN ('token_mint', 'token_revoke')").get().n;
  const was = calls();
  const c = await connect();
  await connect({ lane: c.lane, again: true });
  await disconnect(c.lane);
  const events = d.store.db.prepare("SELECT id, kind, actor, actor_type, payload FROM events WHERE id > ? AND kind IN ('connect', 'disconnect', 'token', 'revoke', 'role_join') ORDER BY id").all(last).map((e) => ({ ...e, payload: JSON.parse(e.payload) }));
  const owners = events.filter((e) => e.actor === 'owner').map((e) => e.id);
  assert.equal(owners.length, 3);
  assert.deepEqual(events.filter((e) => ['token', 'revoke'].includes(e.kind)).map((e) => [e.kind, e.actor, owners.indexOf(e.payload.owner_event)]),
    [['token', 'cut0.daemon', 0], ['revoke', 'cut0.daemon', 1], ['token', 'cut0.daemon', 1], ['revoke', 'cut0.daemon', 2]]);
  assert.deepEqual(d.store.tokens().filter((t) => t.lane === c.lane).map((t) => t.by), ['owner', 'owner']);
  const join = events.find((e) => e.kind === 'role_join').payload;
  assert.deepEqual([join.by, join.team], ['owner', null]);
  assert.ok(!events.some((e) => e.actor === 'lead'));
  assert.equal(calls(), was, 'no call of the lead\'s in the activity log');

  // The lead's own, and those of a log written before this, stay the lead's; a token names no owner event.
  const r = await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(d.leadToken), body: { lane: 'by-the-lead', project: 'reel', owner_event: owners[0] } });
  keys.push(r.json.token);
  assert.equal(d.store.tokens().find((t) => t.lane === 'by-the-lead').by, 'lead');
  assert.throws(() => d.store.mintToken({ actor: 'lead', type: 'agent' }, { lane: 'forged', scopes: ['read'], owner_event: owners[0] }), /named by cut0 alone/);
  assert.throws(() => d.store.revokeTokens({ actor: 'lead', type: 'agent' }, { lane: 'by-the-lead', owner_event: owners[0] }), /named by cut0 alone/);
  assert.throws(() => d.store.mintToken(DAEMON, { lane: 'forged', scopes: ['read'], owner_event: 1 }), /an event the owner wrote/);
  assert.ok(!d.store.tokens().some((t) => t.lane === 'forged'));
  // Read from the log alone, so a rebuild says the same.
  const actors = () => d.store.db.prepare('SELECT lane, actor FROM tokens ORDER BY event').all().map((t) => `${t.lane} ${t.actor}`);
  const before = actors();
  assert.ok(before.includes(`${c.lane} owner`) && before.includes('by-the-lead lead'));
  d.store.rebuild();
  assert.deepEqual(actors(), before);
});

test('what was counted is there after a restart, and no key is in a file, a log or a read', async () => {
  const was = await chatsOf();
  assert.ok(was.chats.some((c) => c.refused) && was.chats.some((c) => c.heard) && was.unknown_keys.times > 0);
  const reads = ['chats', 'story', 'lanes', 'agents', 'activity', 'roles'].map((r) => `/api/board/${r}?project=reel`);
  for (const r of reads) noKeyIn((await boardGet(d, r)).text, r);
  await d.stop();
  assert.ok(said.length > 0, 'the daemon\'s own words are heard here');
  noKeyIn(kept(), 'what the daemon keeps or says');
  d = await startTestDaemon('chats', options());
  const now = await chatsOf();
  assert.deepEqual(now.unknown_keys, was.unknown_keys);
  assert.deepEqual(now.chats.map((c) => [c.lane, c.live, !!c.heard, c.refused]), was.chats.map((c) => [c.lane, c.live, !!c.heard, c.refused]));
});

test('the most chats kept are the ones heard of last, a broken file is begun anew, and an expired key is told like a revoked one', async () => {
  const data = tmpDir('chats-kept');
  const store = openStore(path.join(data, 'made-up.db'), { keyDir: `${data}-keys` });
  try {
    store.createProject(DAEMON, { id: 'made-film', title: 'A made-up film' });
    const file = path.join(data, FILE);
    for (const text of ['not json', '[]', JSON.stringify({ chats: { lead: { refused: { times: 4, last: '2030-01-01T00:00:00.000Z' } }, '../up': {}, 'made-1': { heard: 'never', refused: { times: -1 } } }, unknown: { times: 'many' } })]) {
      fs.writeFileSync(file, text);
      const c = createChats({ store, dataDir: data });
      assert.equal(c.refusedOf('lead'), null);
      assert.equal(c.refusedOf('made-1'), null);
      assert.deepEqual(c.route('/api/board/chats', new URLSearchParams({ project: 'made-film' })), { project: 'made-film', chats: [], everywhere: [], elsewhere: [], unknown_keys: { times: 0, last: null } });
      c.stop();
    }
    let at = Date.parse('2030-01-01T00:00:00.000Z');
    const c = createChats({ store, dataDir: data, now: () => (at += 1000), most: 3, writeMs: 1 });
    const raw = [1, 2, 3, 4].map((n) => store.mintToken(DAEMON, { lane: `made-${n}`, scopes: ['read'], expires: '2029-12-31T00:00:00.000Z' }).token);
    for (const n of [1, 2, 3, 4]) store.joinRole({ role: 'Cutting', lane: `made-${n}`, source: 'mint', by: 'lead', project: 'made-film' });
    const settle = () => new Promise((r) => setTimeout(r, 30));
    for (const i of [0, 1, 2, 0, 3]) { c.refused(`Bearer ${raw[i]}`); await settle(); }
    assert.deepEqual([1, 2, 3, 4].map((n) => c.refusedOf(`made-${n}`)?.times ?? 0), [2, 0, 1, 1], 'the quietest one went');
    const view = c.route('/api/board/chats', new URLSearchParams({ project: 'made-film' }));
    assert.deepEqual(view.chats.map((x) => [x.lane, x.live, x.refused.times]), [['made-4', false, 1], ['made-3', false, 1], ['made-1', false, 2]]);
    c.stop();
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).chats).sort(), ['made-1', 'made-3', 'made-4']);
    for (const k of raw) assert.ok(!fs.readFileSync(file, 'utf8').includes(k.slice(5, 13)));
  } finally { store.close(); }
});
