// cut0's tools for a chat through a program the chat keeps running (src/mcp-stdio.mjs): it stays when cut0
// stops and finds it again by itself, what is asked meanwhile waits or is answered in one plain line, and
// nothing is written twice. Made-up films, and a stand-in for cut0 where its answer has to get lost.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, bearer, request, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { cut0, freePort, madeFilm, ok, HOME, P } from './loop-made.mjs';
import { createChatLine, eachLine, LIMITS } from '../src/mcp-stdio.mjs';
import { dropKey, writeKey } from '../src/agent-loop/connection.mjs';
import { mcpAdd } from '../src/agent-loop/lines.mjs';
import { proofForLane } from '../src/lead-door.mjs';
import { holdFolder } from '../src/folder-lock.mjs';
import { keepRecord } from '../src/key-folder.mjs';
import { startingAnswer } from '../src/starting-page.mjs';

const OPEN = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'made-up', version: '1' } };
const VIEWS = { ...OPEN, capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } };
const pause = (ms) => new Promise((res) => setTimeout(res, ms));
const textOf = (m) => m.result.content[0].text;

// Claude Code, as far as its side of the line goes: it runs the words a chat's settings hold.
function chat(words) {
  const p = spawn(words[0], words.slice(1), { cwd: HOME, env: { PATH: process.env.PATH, HOME, TMPDIR: process.env.TMPDIR } });
  const c = { id: 0, told: [], err: '', raw: '', left: false, pid: p.pid };
  const open = new Map();
  p.stderr.on('data', (x) => { c.err += x; });
  p.stdout.on('data', (x) => { c.raw += x; });
  p.on('close', (code) => { c.left = true; c.code = code; });
  eachLine(p.stdout, (line) => { const m = JSON.parse(line); if (m.id === undefined) c.told.push(m); else { open.get(m.id)(m); open.delete(m.id); } });
  c.send = (m) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  c.ask = (method, params) => new Promise((res) => { const id = ++c.id; open.set(id, res); c.send({ id, method, ...(params ? { params } : {}) }); });
  c.call = (name, args) => c.ask('tools/call', { name, arguments: args });
  c.close = async () => { p.stdin.end(); await waitFor(() => c.left, { timeoutMs: 5000 }); return c.code; };
  return c;
}

let film; let c; let again;
const extra = [];
before(async () => {
  film = await madeFilm('mcp-stdio', { parts: ['Opening'] });
  c = await film.chat();
  await film.hooksOn(c);
  // The same cut0, started again on the same port.
  again = async () => {
    const d = await startTestDaemon('mcp-stdio-again', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(film.root, 'data'), keyDir: film.keyDir, port: film.d.port, claudeProjects: tmpDir('mcp-stdio-claude') });
    extra.push(d);
    return d;
  };
});
after(async () => { for (const d of [film?.d, ...extra]) await d?.stop?.().catch(() => {}); });
const posts = (d) => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE payload LIKE '%made-up note%'").get().n;

test('a chat that is open goes on by itself after cut0 was stopped and started again', async () => {
  const line = mcpAdd(c.lane, film.keyDir);
  assert.ok(!line.includes(c.token), 'the line has no key in it');
  const words = line.split(' -- ')[1].split(' ');
  assert.deepEqual([words[1], words[2]], [path.join(ROOT, 'bin', 'cut0.mjs'), 'mcp']);
  const a = chat(words);
  const { result } = await a.ask('initialize', OPEN);
  assert.deepEqual([result.serverInfo.name, result.protocolVersion, result.capabilities.tools.listChanged], ['cut0', '2025-11-25', true]);
  a.send({ method: 'notifications/initialized' });
  const whole = (await a.ask('tools/list')).result.tools;
  const http = ok(await request(`http://127.0.0.1:${film.d.port}/mcp`, { method: 'POST', headers: bearer(c.token), body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).result.tools;
  assert.deepEqual(whole, http, 'the tools are those cut0 gives this chat');
  const note = (n) => a.call('board_post', { project: P, kind: 'document', title: `made-up note ${n}`, body: 'Made up.', made: { how: 'written', basis: 'judged' } });
  const first = await note(1);
  assert.equal(first.result.isError, false, textOf(first));
  const one = posts(film.d);
  assert.ok(one > 0);

  await film.d.stop();
  const wrote = note(2);
  const read = a.call('find', { project: P, text: 'boat' });
  assert.deepEqual((await a.ask('tools/list')).result.tools, whole, 'the list is there while cut0 is not');
  assert.deepEqual((await a.ask('ping')).result, {});
  await pause(2500);
  const d = await again();
  for (const r of await Promise.all([wrote, read])) assert.equal(r.result.isError, false, textOf(r));
  assert.equal(posts(d), 2 * one, 'each was written once');
  assert.deepEqual((await a.ask('tools/list')).result.tools, whole);
  assert.equal((await note(3)).result.isError, false);
  assert.equal(posts(d), 3 * one);
  assert.deepEqual([a.err, a.raw.includes(c.token)], ['', false]);
  assert.equal(await a.close(), 0, 'it ends with the chat');
});

// ---------- with a stand-in for cut0 ----------

const KEY = `cut0_${'k'.repeat(32)}`;
const FAST = { ...LIMITS, every: 20, gone: 200, starting: 900, rest: 60000, watch: 40, open: 2000 };
// What answers for cut0: it knows the key, writes down what it was sent, and can drop a question it has
// read before it answers.
async function standIn(port, { key = KEY, tools = [{ name: 'find' }], drop = () => false } = {}) {
  const got = []; const seen = [];
  const s = http.createServer(async (req, res) => {
    const { localAddress, localPort, remoteAddress, remotePort } = req.socket;
    const url = new URL(req.url, 'http://x');
    seen.push(JSON.stringify(req.headers));
    const json = (body, headers = {}) => { res.writeHead(200, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/api/proof') return json({ proof: proofForLane(key, url.searchParams.get('lane'), url.searchParams.get('n'), { localAddress, localPort, remoteAddress, remotePort }) });
    let text = '';
    for await (const x of req) text += x;
    const msg = JSON.parse(text);
    got.push({ ...msg, headers: req.headers });
    if (drop(msg)) return req.socket.destroy();
    return json({ jsonrpc: '2.0', id: msg.id, result: msg.method === 'initialize' ? { protocolVersion: '2025-11-25', capabilities: { tools: {} } } : msg.method === 'tools/list' ? { tools } : { content: [{ type: 'text', text: 'done' }], isError: false } }, msg.method === 'initialize' ? { 'mcp-session-id': 'ui-made-up' } : {});
  });
  await new Promise((res) => { s.listen(port, '127.0.0.1', res); });
  const gone = () => new Promise((res) => { s.close(res); s.closeAllConnections(); });
  extra.push({ stop: gone });
  return { got, seen, gone, of: (method) => got.filter((m) => m.method === method) };
}
// A chat's line in a key folder of its own.
async function made(limits = FAST) {
  const port = await freePort();
  const keyDir = fs.mkdtempSync(path.join(tmpDir('mcp-stdio-keys'), 'k'));
  const data = fs.mkdtempSync(path.join(tmpDir('mcp-stdio-data'), 'd'));
  keepRecord(keyDir, { data, clone: null });
  writeKey(keyDir, { lane: 'chat-1', api: `http://127.0.0.1:${port}`, token: KEY });
  const out = [];
  const line = createChatLine({ keyDir, lane: 'chat-1', write: (m) => out.push(m), limits });
  extra.push({ stop: async () => line.end() });
  let id = 0;
  return {
    port, keyDir, data, out, line,
    told: () => out.filter((m) => m.id === undefined),
    async ask(method, params, n = ++id) { const t = Date.now(); await line.take(JSON.stringify({ jsonrpc: '2.0', id: n, method, params })); const m = out.find((x) => x.id === n); return m && Object.assign(m, { ms: Date.now() - t }); },
    call(name, args = {}) { return this.ask('tools/call', { name, arguments: args }); },
  };
}

test('with no cut0 there: one plain line after a short wait, at once the next time, and the chat can open', async () => {
  const a = await made();
  const opened = (await a.ask('initialize', VIEWS)).result;
  assert.match(opened.instructions, /lane_resume/, 'cut0\'s own words, with no cut0');
  assert.equal(opened.capabilities.tools.listChanged, true);
  assert.ok((await a.ask('tools/list')).result.tools.some((t) => t.name === 'propose'));
  const r = await a.call('propose');
  assert.equal(r.result.isError, true);
  assert.match(textOf(r), /^cut0 is not running on this Mac, so nothing was asked and nothing was written\. .*To start it: .*dev\.zsh' start$|^cut0 is not running on this Mac, so nothing was asked and nothing was written\. .*To start it: .*dev\.zsh start$/);
  assert.ok(r.ms >= FAST.gone, `${r.ms} ms: it waits a moment for one that is being started again`);
  const next = await a.call('find');
  assert.ok(next.ms < FAST.gone, `${next.ms} ms: and not again right after`);
  assert.equal((await a.ask('resources/read', { uri: 'cut0://ask' })).error.message, textOf(r));
  // It comes, with other tools than the chat was told: the chat hears that, once, and asks.
  const s = await standIn(a.port);
  await waitFor(() => a.told().length, { timeoutMs: 5000 });
  assert.deepEqual(a.told(), [{ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }]);
  assert.deepEqual((await a.ask('tools/list')).result.tools, [{ name: 'find' }]);
  assert.equal(textOf(await a.call('find')), 'done');
  await pause(200);
  assert.deepEqual([a.told().length, s.of('tools/call').length], [1, 1], 'what was answered with the line is not sent later');
});

test('a write whose answer is lost is not sent again, and says so; what only reads is asked once more', async () => {
  const a = await made();
  let drops = 0;
  const s = await standIn(a.port, { drop: (m) => m.method === 'tools/call' && (m.params.name === 'propose' || m.params.name === 'look_at_frames' || (m.params.name === 'find' && drops++ === 0) || m.params.arguments?.q === 'never') });
  for (const name of ['propose', 'look_at_frames']) {
    assert.match(textOf(await a.call(name)), /^cut0 stopped before it answered, so this may have been written or not\. It was not sent a second time\./);
    assert.equal(s.of('tools/call').filter((m) => m.params.name === name).length, 1, name);
  }
  assert.equal(textOf(await a.call('find')), 'done');
  assert.equal(s.of('tools/call').filter((m) => m.params.name === 'find').length, 2);
  assert.match(textOf(await a.call('read', { q: 'never' })), /^cut0 stopped before it answered/);
  assert.equal(s.of('tools/call').filter((m) => m.params.name === 'read').length, 2, 'and no third time');
});

test('a question the chat took back while it waited is never sent, nor one of a chat that is gone', async () => {
  const a = await made({ ...FAST, gone: 5000 });
  const waits = a.ask('tools/call', { name: 'propose', arguments: {} }, 'p1');
  const left = a.ask('tools/call', { name: 'board_post', arguments: {} }, 'p2');
  await pause(60);
  await a.line.take(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'p1' } }));
  assert.equal(await waits, undefined, 'and gets no answer');
  a.line.end();
  const s = await standIn(a.port);
  assert.equal(await left, undefined);
  await pause(150);
  assert.deepEqual(s.of('tools/call'), []);
});

test('a cut0 that is starting is waited for longer, and the line says how far it is', async () => {
  const a = await made();
  const hold = await holdFolder(a.data);
  try {
    hold.say({ state: 'starting', doing: 'It checks that its log is whole: 10 of 20 events.' });
    const r = await a.call('find');
    assert.ok(r.ms >= FAST.starting, `${r.ms} ms`);
    assert.equal(textOf(r), 'cut0 is still starting on this Mac, so nothing was asked and nothing was written. It checks that its log is whole: 10 of 20 events. Ask again in a minute. Nothing has to be reconnected.');
    hold.say({ state: 'up', doing: null });
    assert.match(textOf(await a.call('find')), /^cut0 runs on this Mac and did not answer/);
  } finally { hold.release(); }
});

// What has the port while a long log is read (starting-page.mjs): it knows no key and is sent none.
async function starts(port) {
  const s = http.createServer(startingAnswer({ at: () => ['check', 10, 20], files: '/nowhere', headers: {}, port }));
  await new Promise((res) => { s.listen(port, '127.0.0.1', res); });
  const gone = () => new Promise((res) => { s.close(res); s.closeAllConnections(); });
  extra.push({ stop: gone });
  return { gone };
}

test('a cut0 that answers that it is starting is waited for too, and the chat goes on with it', async () => {
  const a = await made({ ...FAST, starting: 1500, gone: 10000 });
  const s = await starts(a.port);
  assert.match((await a.ask('initialize', VIEWS)).result.instructions, /lane_resume/, 'the chat opens');
  assert.ok((await a.ask('tools/list')).result.tools.length, 'with its tools');
  const r = await a.call('propose');
  assert.ok(r.ms >= 1500 && r.ms < 10000, `${r.ms} ms`);
  assert.match(textOf(r), /^cut0 is still starting on this Mac, so nothing was asked and nothing was written\./);
  const waits = a.call('propose');
  await pause(100);
  await s.gone();
  const up = await standIn(a.port);
  assert.equal(textOf(await waits), 'done');
  assert.equal(up.of('tools/call').length, 1, 'written once');
  await waitFor(() => a.told().length, { timeoutMs: 3000 });
  const { callTool } = await import('../src/setup/call.mjs');
  await up.gone();
  await starts(a.port);
  await assert.rejects(callTool({ lane: 'chat-1' }, ['find', '{}'], { keysOf: async () => a.keyDir, out: () => {} }), /cut0 is still starting\. It checks that its log is whole: 10 of 20 events\. Nothing was asked\. Run this again when it is up\.$/);
});

test('the key goes to the cut0 that knows it and to nothing else, and is read anew for each question', async () => {
  const a = await made();
  const s = await standIn(a.port, { key: `cut0_${'o'.repeat(32)}` });
  assert.match(textOf(await a.call('find')), /^cut0 has no key for chat-1 any more, so nothing was asked/);
  assert.deepEqual([s.got.length, s.seen.some((h) => h.includes(KEY))], [0, false]);
  await s.gone();
  dropKey(a.keyDir, 'chat-1');
  assert.match(textOf(await a.call('find')), /They connect it again in cut0, and nothing has to be restarted here\.$/);
  const now = await standIn(a.port, { key: `cut0_${'n'.repeat(32)}` });
  writeKey(a.keyDir, { lane: 'chat-1', api: `http://127.0.0.1:${a.port}`, token: `cut0_${'n'.repeat(32)}` });
  assert.equal(textOf(await a.call('find')), 'done', 'connected again, with nothing restarted');
  assert.ok(now.of('tools/call')[0].headers.authorization.endsWith('n'.repeat(32)));
  assert.ok(!JSON.stringify(a.out).includes('cut0_'), 'no key in what the chat is told');
});

test('each revision of the protocol gets the headers it asks for', async () => {
  const a = await made();
  const s = await standIn(a.port);
  await a.ask('initialize', VIEWS);
  await a.call('find');
  const old = s.of('tools/call')[0].headers;
  assert.deepEqual([old['mcp-protocol-version'], old['mcp-session-id'], old['mcp-method']], ['2025-11-25', 'ui-made-up', undefined]);
  const uri = 'cut0://search/café';
  await a.ask('resources/read', { uri, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } });
  const { headers } = s.of('resources/read')[0];
  assert.deepEqual([headers['mcp-protocol-version'], headers['mcp-method'], headers['mcp-name']], ['2026-07-28', 'resources/read', `=?base64?${Buffer.from(uri).toString('base64')}?=`]);
  await a.line.take('not json');
  await a.line.take('[]');
  assert.deepEqual(a.out.filter((m) => m.id === null).map((m) => m.error.code), [-32700, -32600]);
});

test('one message a line, whatever its words hold and however it comes', async () => {
  const said = [];
  const text = JSON.stringify({ a: 'one\u2028two é' });
  const bytes = Buffer.from(`${text}\r\n\n${text}\n`);
  await eachLine((async function* () { for (let i = 0; i < bytes.length; i += 3) yield bytes.subarray(i, i + 3); })(), (l) => said.push(l));
  assert.deepEqual(said, [text, text]);
});

test('run by hand with no chat it says what it is for', async () => {
  const r = await cut0(['mcp', '--keys', film.keyDir]);
  assert.equal(r.code, 2);
  assert.match(r.err, /^Say which chat this is for: cut0 mcp --lane <chat>\./);
});

test('a chat survives a port rebind even when another program takes the old port', async () => {
  const a = await made({ ...FAST, gone: 1500, starting: 1500 });
  const oldPort = a.port;
  const newPort = await freePort();
  const s1 = await standIn(oldPort);
  assert.equal(textOf(await a.call('find')), 'done');
  assert.equal(s1.of('tools/call').length, 1);
  await s1.gone();

  // Another program takes the old port while cut0 is starting and then comes up on a new port.
  const foreignSeen = [];
  const foreign = http.createServer((req, res) => {
    foreignSeen.push(JSON.stringify(req.headers));
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('not cut0');
  });
  await new Promise((res) => foreign.listen(oldPort, '127.0.0.1', res));
  extra.push({ stop: () => new Promise((res) => { foreign.close(res); foreign.closeAllConnections(); }) });

  const hold = await holdFolder(a.data);
  try {
    hold.say({ state: 'starting', doing: 'restarting on new port' });
    const pendingWrite = a.call('propose', { project: 'p1', claims: [] });
    const pendingRead = a.call('find', { project: 'p1', text: 'boat' });
    await pause(80);
    const s2 = await standIn(newPort);
    // Daemon binds newPort in running.json even before key.api or board-link is rewritten.
    hold.say({ state: 'up', port: newPort, doing: null });
    const [wr, rd] = await Promise.all([pendingWrite, pendingRead]);
    assert.equal(wr.result.isError, false, textOf(wr));
    assert.equal(rd.result.isError, false, textOf(rd));
    assert.equal(s2.of('tools/call').filter((m) => m.params.name === 'propose').length, 1, 'write sent once to new port');
    assert.equal(s2.of('tools/call').filter((m) => m.params.name === 'find').length, 1, 'read sent to new port');
    assert.equal(foreignSeen.some((h) => h.includes(KEY)), false, 'key never sent to foreign server on old port');
  } finally {
    hold.release();
  }
});

test('transient 503 during daemon shutdown retries reads safely and never duplicates writes', async () => {
  const a = await made({ ...FAST, gone: 400 });
  let reads = 0;
  let writes = 0;
  const s = http.createServer(async (req, res) => {
    const { localAddress, localPort, remoteAddress, remotePort } = req.socket;
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/proof') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ proof: proofForLane(KEY, url.searchParams.get('lane'), url.searchParams.get('n'), { localAddress, localPort, remoteAddress, remotePort }) }));
    }
    let text = '';
    for await (const x of req) text += x;
    const msg = JSON.parse(text);
    if (msg.params?.name === 'find' && reads++ === 0) {
      res.writeHead(503, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'shutting down' }));
    }
    if (msg.params?.name === 'propose') {
      writes++;
      res.writeHead(503, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'shutting down' }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'recovered' }], isError: false } }));
  });
  await new Promise((res) => s.listen(a.port, '127.0.0.1', res));
  extra.push({ stop: () => new Promise((res) => { s.close(res); s.closeAllConnections(); }) });

  assert.equal(textOf(await a.call('find')), 'recovered');
  assert.equal(reads, 2, 'read retried once after 503');
  const wr = await a.call('propose');
  assert.equal(wr.result.isError, true);
  assert.match(textOf(wr), /^cut0 stopped before it answered/);
  assert.equal(writes, 1, 'write never duplicated after 503');
});
