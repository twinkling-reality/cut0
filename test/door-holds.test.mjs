// Nothing a request holds ends cut0: a few thousand broken ones, on both loopback addresses, sent to
// a daemon in a process of its own. Each is sent as bytes, since no HTTP client would send it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { makeMedia, startTestDaemon, request, board, boardGet, bearer, tool, waitFor, rng, ROOT, BIN_DIR } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { freePort } from './free-port.mjs';

const HOSTS = ['127.0.0.1', '::1'];
let d;
let child;
let said = '';
let ended = null;
let dir;
let clip;

before(async () => {
  dir = tempDir('door-holds');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4']);
  const opts = {
    port: await freePort(), dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'no-chats'),
    binDir: BIN_DIR, pollMs: 100, loadLimit: 1e6, footage: [path.join(dir, 'footage')],
  };
  child = spawn(process.execPath, [path.join(ROOT, 'test', 'fixtures', 'own-daemon.mjs'), JSON.stringify(opts)], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.on('exit', (code, signal) => { ended = `code ${code}, signal ${signal}`; });
  const first = new Promise((resolve, reject) => {
    child.stdout.on('data', (b) => { said += b; const m = /^\{"port".*$/m.exec(said); if (m) resolve(JSON.parse(m[0])); });
    child.stderr.on('data', (b) => { said += b; });
    child.on('exit', () => reject(new Error(`the daemon ended before it listened: ${words()}`)));
  });
  const at = await first;
  d = { ...at, origin: `http://localhost:${at.port}`, api: `http://127.0.0.1:${at.port}` };
});
after(async () => {
  if (ended === null) { const gone = new Promise((resolve) => child.on('exit', resolve)); child.kill('SIGTERM'); await gone; }
});

// What it printed last, without its own key, session and link.
const words = () => said.replace(/cut0_[\w-]+|#code=[\w-]+|"ownerSession":"[^"]*"/g, '(left out)').slice(-1500);

const alive = async (what) => {
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ended, null, `cut0 ended after ${what}: ${words()}`);
  for (const host of HOSTS) {
    const r = await request(`http://${host === '::1' ? '[::1]' : host}:${d.port}/api/session/status`, { headers: board(d) });
    assert.equal(r.status, 200, what);
  }
};

// One request as bytes. `leave` is when the client goes: after the answer ended or stalled (the
// default), or 'reset' or 'end' as soon as the bytes are out, or 'first' at the first bytes back.
const raw = (host, bytes, { leave = null, waitMs = 300 } = {}) => new Promise((resolve) => {
  const s = net.connect({ host, port: d.port });
  let got = '';
  const done = () => { clearTimeout(timer); s.destroy(); resolve(got); };
  let timer = setTimeout(done, 5000);
  s.on('error', done);
  s.on('close', done);
  s.on('data', (b) => {
    got += b.toString('latin1');
    if (leave === 'first') { s.resetAndDestroy(); return; }
    clearTimeout(timer);
    timer = setTimeout(done, waitMs);
    if (/^HTTP\/1\.1 \d+[^]*\r\n\r\n/.test(got) && /connection: close/i.test(got)) done();
  });
  s.on('connect', () => s.write(bytes, () => {
    if (leave === 'reset') s.resetAndDestroy();
    else if (leave === 'end') s.end();
  }));
});
const lines = (method, target, headers = {}, body = '') => Buffer.from(
  `${method} ${target} HTTP/1.1\r\n${Object.entries({ Host: `localhost:${d.port}`, Connection: 'close', ...headers }).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n${body}`, 'latin1',
);
const asBoard = () => { const { host, ...rest } = board(d); return rest; };
const status = (text) => Number(/^HTTP\/1\.1 (\d+)/.exec(text)?.[1] ?? 0);
// Many at a time, and a look whether cut0 is still there after each part.
async function all(what, jobs, at = 40) {
  for (let i = 0; i < jobs.length; i += at) {
    await Promise.all(jobs.slice(i, i + at).map((j) => j()));
    assert.equal(ended, null, `cut0 ended in ${what}, request ${i} to ${i + at}: ${words()}`);
  }
  await alive(what);
  return jobs.length;
}

const NO_ADDRESS = ['//', '///', '////', '//?x', '//#x', 'http://', 'http://[', 'http://[::1', '//[::1', '//[', '//:80', '//a:99999', 'http://a:99999/', '//a:b', '//%', '//%zz', '//a b'.replace(' ', '%20'), '//<', '//^', 'http:///', 'https://', '//user@', '//\\'];

test('an address that cannot be read is answered 400, on both loopback addresses, and cut0 goes on', async () => {
  for (const host of HOSTS) {
    for (const target of NO_ADDRESS) {
      const r = await raw(host, lines('GET', target));
      assert.equal(status(r), 400, `${host} ${target}: ${r.slice(0, 60)}`);
      assert.match(r, /"line":"[^"]+"/, target);
      assert.ok(!/\n\s+at /.test(r), target);
    }
  }
  await alive('addresses that cannot be read');
});

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH', 'TRACE', 'CONNECT', 'PROPFIND', 'SEARCH', 'nothing', ''];
const ODD = ['*', '?', '#', '/%', '/%00', '/%zz', '/..', '/../..', '/%2e%2e/%2e%2e/etc', '/\\', '/a//b', '/?%', '/?=&=&', `/${'a'.repeat(15000)}`, `/${'%41'.repeat(4000)}`, 'ftp://x/y', 'file:///x', 'javascript:1', 'data:,x', 'http://other.test/', 'x', ''];

test('every method with every odd address leaves cut0 up', async () => {
  const jobs = [];
  for (const host of HOSTS) for (const m of METHODS) for (const t of [...NO_ADDRESS, ...ODD]) jobs.push(() => raw(host, lines(m, t)));
  assert.ok(await all('odd addresses', jobs) > 1000);
});

test('broken headers, bodies cut short, upgrades and clients that leave halfway leave cut0 up', async () => {
  const who = { ...asBoard(), Authorization: `Bearer ${d.leadToken}` };
  const heads = [
    { Host: null }, { Host: '' }, { Host: 'x' }, { Host: `localhost:${d.port}, x` }, { Origin: '' }, { Origin: 'null' }, { Origin: '\xff\xfe' }, { Cookie: '=;=;;' }, { Cookie: `cut0_session_${d.port}=` },
    { Cookie: `cut0_session_${d.port}=\xe9\xe9` }, { Authorization: 'Bearer' }, { Authorization: 'Bearer \xff' }, { Authorization: 'Basic x' }, { 'Content-Length': '-1' }, { 'Content-Length': 'x' }, { 'Content-Length': '99999999999999999999' },
    { 'Content-Length': '5' }, { 'Content-Length': '2000000' }, { 'Transfer-Encoding': 'chunked' }, { 'Transfer-Encoding': 'x' }, { 'Transfer-Encoding': 'chunked', 'Content-Length': '3' }, { 'Content-Type': 'application/json; charset=\xff' },
    { Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': 'x' }, { Upgrade: 'h2c', Connection: 'Upgrade, HTTP2-Settings', 'HTTP2-Settings': 'AA' }, { Expect: '100-continue' }, { Expect: 'x' },
    { Range: 'bytes=-' }, { Range: 'bytes=9-1' }, { Range: 'bytes=99999999999999999999-' }, { 'Last-Event-ID': 'x' }, { 'Last-Event-ID': '\xff.1.1' }, { 'If-None-Match': '\xff' }, { 'sec-fetch-site': '\xff' }, { 'x-cut0-session': '\xff'.repeat(43) },
    { 'Content-Type': 'application/json' }, { Connection: 'keep-alive' }, { 'X-Long': 'y'.repeat(20000) },
  ];
  const routes = ['/', '/mcp', '/api/status', '/api/tools/find', '/api/read?uri=cut0://projects', '/api/owner/begin', '/api/owner/finish', '/api/owner/stream', '/api/owner/frame-lookup?project=x', '/api/board/state', '/api/board/seen', '/api/board/lyrics', '/api/board/base?project=x', '/api/board/preview', '/api/session', '/api/session/passkey/begin', '/api/session/passkey/finish', '/api/session/status', '/api/tokens', '/media/asset/a0000000000000000/file', '/media/preview/x', '/media/still/x'];
  const jobs = [];
  for (const host of HOSTS) {
    for (const h of heads) {
      for (const [i, r] of routes.entries()) {
        const method = /^\/(mcp|api\/(tools|owner\/(?!stream)|session|tokens|board\/(seen|lyrics|base|preview)))/.test(r) && !/status/.test(r) ? 'POST' : 'GET';
        const leave = [null, 'reset', 'end', 'first'][(i + jobs.length) % 4];
        jobs.push(() => raw(host, lines(method, r, { ...who, ...h }, ['', '{', '{"a":', 'zz\r\n{}', '5\r\n{}'][jobs.length % 5]), { leave, waitMs: 60 }));
      }
    }
  }
  // A body of half its stated length, then gone.
  for (const host of HOSTS) for (const r of routes) for (const leave of ['reset', 'end']) jobs.push(() => raw(host, lines('POST', r, { ...who, 'Content-Type': 'application/json', 'Content-Length': '500' }, '{"project":"x","text":"'), { leave }));
  // Bytes that are no request at all.
  for (const host of HOSTS) for (const b of ['\r\n\r\n', '\0\0\0\0', '\x16\x03\x01\x02\x00\x01\x00\x01\xfc', 'GET', 'GET /', 'GET / HTTP/9.9\r\n\r\n', 'GET / HTTP/1.1\r\n x\r\n\r\n', 'GET / HTTP/1.1\r\nA\r\n\r\n', 'PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n']) jobs.push(() => raw(host, Buffer.from(b, 'latin1')));
  assert.ok(await all('broken headers and bodies', jobs) > 1500);
});

test('made-up calls from an agent, by HTTP and by MCP, and made-up owner actions leave cut0 up', async () => {
  const r = rng(20261218);
  const minted = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'lane-odd' }, headers: bearer(d.leadToken) });
  assert.equal(minted.status, 201, minted.text);
  const names = (await request(`${d.api}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: bearer(minted.json.token) })).json.result.tools.map((t) => t.name);
  assert.ok(names.length > 5);
  const VALUES = [null, true, 0, -1, 1e308, '', 'x', '\u0000', '\ud800', '%', '//', '__proto__', [], [[]], [null], {}, { toString: 1 }, { __proto__: null, constructor: 1 }, 'cut0://', 'cut0://scene/%E0%A4', 'a0000000000000000', '/'.repeat(3000)];
  const KEYS = ['project', 'text', 'id', 'uri', 'uris', 'claims', 'lane', 'media', 'ranges', 'kind', 'title', 'scene', 'type', 'op', 'ops', 'events', 'challenge', 'post', 'image', 'asset', 'made', 'detail', 'items', 'name', 'folder', 'version', 'option'];
  const odd = () => (r.chance(0.2) ? r.pick(VALUES) : Object.fromEntries(Array.from({ length: r.int(6) }, () => [r.pick(KEYS), r.chance(0.3) ? { [r.pick(KEYS)]: r.pick(VALUES) } : r.pick(VALUES)])));
  const post = (p, body, headers) => () => raw(r.pick(HOSTS), lines('POST', p, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(JSON.stringify(body)), ...headers }, Buffer.from(JSON.stringify(body)).toString('latin1')), { waitMs: 60 });
  const lead = bearer(d.leadToken);
  const jobs = [];
  for (let i = 0; i < 600; i++) {
    const args = odd();
    const name = r.chance(0.9) ? r.pick(names) : r.pick(['__proto__', 'constructor', 'x', 'toString']);
    const headers = r.chance(0.5) ? lead : bearer(minted.json.token);
    jobs.push(post(`/api/tools/${name}`, args, headers));
    jobs.push(post('/mcp', r.pick([{ jsonrpc: '2.0', id: r.pick(VALUES), method: 'tools/call', params: { name, arguments: args } }, { jsonrpc: '2.0', id: i, method: r.pick(['resources/read', 'prompts/get', 'initialize', 'ping', '__proto__', 'x']), params: args }, args, [args, args]]), headers));
    jobs.push(post(`/api/owner/${r.pick(['begin', 'finish', 'run', 'run/stop', 'passkey/begin', 'passkey/finish', 'reanalyse', 'listen', 'reveal', 'x', '__proto__'])}`, args, asBoard()));
    if (i % 3 === 0) jobs.push(post(r.pick(['/api/session', '/api/session/passkey/finish', '/api/board/seen', '/api/board/preview', '/api/board/stills', '/api/board/base/folder', '/api/tokens', '/api/tokens/revoke', '/api/import/board', '/api/import/fcp/watch']), args, { ...asBoard(), ...lead }));
    if (i % 3 === 1) jobs.push(() => raw(r.pick(HOSTS), lines('GET', `${r.pick(['/api/read?uri=', '/api/board/state?project=', '/api/board/story?project=', '/api/board/compare?a=', '/api/board/export/', '/api/board/post/', '/media/post/', '/media/preview/', '/media/still/'])}${r.pick(['%', '%zz', 'cut0://moments/%E0%A4', 'cut0://compare/%/%', '__proto__', '//', '%00', 'cut0://lane/..', 'x'.repeat(5000), 'cut0%3A%2F%2Fproject%2F%25'])}`, { ...asBoard(), ...lead }), { waitMs: 60 }));
  }
  assert.ok(await all('made-up calls', jobs) > 2000);
});

test('a player and a board that leave in the middle of a clip or of the live stream leave cut0 up', async () => {
  const r = await tool(d, d.leadToken, 'ingest', { project: 'odd', folder: path.join(dir, 'footage') });
  assert.equal(r.status, 200, r.text);
  clip = await waitFor(async () => (await boardGet(d, '/api/board/state?project=odd')).json.assets.find((a) => a.status === 'ready'), { timeoutMs: 120000 });
  const size = Number((await boardGet(d, `/media/asset/${clip.id}/file`)).headers['content-length']);
  assert.ok(size > 10000);
  const jobs = [];
  for (const host of HOSTS) {
    for (let i = 0; i < 120; i++) {
      const range = ['bytes=0-', `bytes=${i * 7}-`, `bytes=-${i}`, `bytes=${size - 1}-${size + 5}`, 'bytes=0-0,5-9', 'bytes=x', `bytes=${size}-`][i % 7];
      const leave = ['first', 'reset', 'end', null][i % 4];
      jobs.push(() => raw(host, lines('GET', `/media/asset/${clip.id}/file`, { ...asBoard(), Range: range }), { leave, waitMs: 60 }));
      jobs.push(() => raw(host, lines('GET', '/api/owner/stream', { ...asBoard(), 'Last-Event-ID': `${i}.${i}.x` }), { leave: leave ?? 'first', waitMs: 60 }));
    }
    // Two requests on one connection, and gone before the second is answered.
    for (let i = 0; i < 40; i++) jobs.push(() => raw(host, Buffer.concat([lines('GET', `/media/asset/${clip.id}/file`, { ...asBoard(), Connection: 'keep-alive' }), lines('GET', '//', { Connection: 'keep-alive' }), lines('GET', '/api/board/state?project=odd', asBoard())]), { leave: i % 2 ? 'first' : 'reset' }));
  }
  await all('clients that leave', jobs);
  assert.equal((await boardGet(d, `/media/asset/${clip.id}/file`, { range: 'bytes=0-9' })).status, 206);
});

test('a session of other letters is no session, and a body that is no object is refused with the fix', async () => {
  const odd = Buffer.from('\u00e9'.repeat(43), 'latin1').toString('latin1');
  for (const headers of [{ ...asBoard(), 'x-cut0-session': odd }, { ...asBoard(), 'x-cut0-session': null, Cookie: `cut0_session_${d.port}=${odd}` }]) {
    const r = await raw('127.0.0.1', lines('GET', '/api/session/status', headers));
    assert.equal(status(r), 200, r);
    assert.match(r, /"signed_in":false/);
    assert.equal(status(await raw('127.0.0.1', lines('GET', '/api/board/state', headers))), 401);
  }
  const far = Math.floor(Date.now() / 1000) + 60;
  for (const p of ['/media/asset/a0000000000000000/file', '/media/preview/v0000000000000000']) {
    const r = await raw('127.0.0.1', lines('GET', `${p}?exp=${far}&sig=${encodeURIComponent('\u00e9'.repeat(43))}`, { ...asBoard(), 'x-cut0-session': null }));
    assert.equal(status(r), 401, `${p}: ${r.slice(0, 80)}`);
  }
  for (const body of ['null', '5', '"x"', 'true']) {
    for (const [p, headers] of [['/api/owner/begin', board(d)], ['/api/tokens', bearer(d.leadToken)], ['/api/import/board', bearer(d.leadToken)], ['/api/tools/find', bearer(d.leadToken)]]) {
      const r = await request(`${d.api}${p}`, { method: 'POST', raw: Buffer.from(body), headers });
      assert.equal(r.status, 400, `${p} ${body}: ${r.text}`);
      assert.match(r.json.line, /JSON object/);
    }
  }
});

test('what the request listener itself cannot answer is a 500 and one line that holds nothing of the request', async () => {
  const own = await startTestDaemon('door-holds-own', { dataDir: tempDir('door-holds-own'), quiet: false, claudeProjects: path.join(dir, 'no-chats') });
  const kept = [];
  const print = console.log;
  console.log = (...a) => { kept.push(a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ')); };
  try {
    own.previews.board = async () => { throw new Error('made-up words of the request'); };
    own.door.scrub = () => { throw new TypeError('made-up words of the request'); };
    for (const host of HOSTS) {
      kept.length = 0;
      const r = await request(`http://${host === '::1' ? '[::1]' : host}:${own.port}/api/board/previews?project=made-up-words`, { headers: board(own) });
      assert.equal(r.status, 500, r.text);
      assert.doesNotMatch(r.text, /made-up/);
      const line = kept.filter((l) => /could not answer a request/.test(l));
      assert.equal(line.length, 1, kept.join('\n'));
      assert.doesNotMatch(line[0], /made-up|\n/);
    }
  } finally { console.log = print; await own.stop(); }
});
