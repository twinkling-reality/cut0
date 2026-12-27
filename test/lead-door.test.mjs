// The lead's key goes from the command line to the cut0 it belongs to and to nothing else: whatever
// answers has to show first that it knows the key, and a key that is printed has a key's shape.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { startTestDaemon, request, ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { freePort } from './free-port.mjs';
import { askAsLead, proofFor, QUESTION } from '../src/lead-door.mjs';
import { notAnswered } from '../src/setup/call.mjs';
import { claudeAdd } from '../src/connect.mjs';

const CLI = path.join(ROOT, 'bin', 'cut0.mjs');
const KEY = /cut0_[A-Za-z0-9_-]{16}/;
let dir;
let d;
let lead;
const open = [];
const cut0 = (args, env = {}) => new Promise((resolve) => {
  execFile(process.execPath, ['--import', path.join(ROOT, 'test', 'never-the-real-port.mjs'), CLI, ...args], { env: { HOME: path.join(dir, 'home'), TMPDIR: process.env.TMPDIR ?? '/tmp', PATH: process.env.PATH, ...env }, cwd: dir }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr, all: stdout + stderr }));
});
// A program that is not cut0, and all it was sent.
async function pretend(answer, { port = 0, host = '127.0.0.1' } = {}) {
  const got = [];
  const s = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { got.push({ url: req.url, text: JSON.stringify(req.headers) + Buffer.concat(chunks) }); answer(req, res); });
  });
  await new Promise((r, j) => { s.once('error', j); s.listen(port, host, r); });
  open.push(s);
  return { got, port: s.address().port, holdsKey: () => got.some((g) => g.text.includes(lead)) };
}
const asCut0 = (req, res) => { res.writeHead(401, { 'www-authenticate': 'Bearer realm="cut0"', 'content-type': 'application/json' }); res.end('{"error":"refused","line":"made up"}'); };
const passOn = (port) => (req, res) => { http.get({ host: '127.0.0.1', port, path: req.url, headers: { host: `127.0.0.1:${port}` } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }); };
const mine = () => ['--data', d.dataDir, '--keys', d.keyDir];

let shadow;
before(async () => {
  dir = tempDir('lead-door');
  fs.mkdirSync(path.join(dir, 'home'));
  const port = await freePort();
  // cut0 holds its port on both addresses or does not run (both-addresses.test.mjs), so another program has it
  // on ::1 only where that address came after cut0 started: there is none while this one does.
  const { listen } = net.Server.prototype;
  net.Server.prototype.listen = function (...at) {
    if (at[1] !== '::1') return listen.apply(this, at);
    process.nextTick(() => this.emit('error', Object.assign(new Error('made up'), { code: 'EADDRNOTAVAIL' })));
    return this;
  };
  try { d = await startTestDaemon('lead-door', { port, dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'no-chats') }); } finally { net.Server.prototype.listen = listen; }
  lead = d.leadToken;
  shadow = await pretend((req, res) => (req.url.startsWith(QUESTION) ? passOn(port) : asCut0)(req, res), { port, host: '::1' });
});
after(async () => { await d?.stop(); for (const s of open) { s.close(); s.closeAllConnections(); } });

const COMMANDS = () => [
  ['status'], ['backup'], ['token', 'mint', '--lane', 'x'], ['token', 'revoke', '--lane', 'x'], ['connect', '--lane', 'x'], ['disconnect', '--lane', 'x'],
  ['import-board', '--project', 'x'], ['import-fcp', '--project', 'x', '--copy', dir], ['import-fcp', '--project', 'x', '--watch'],
  ['ingest', '--project', 'x', '--retry-failed'],
];

test('a program on cut0\'s port at another address, that passes the question on to cut0, is not sent the key', async () => {
  for (const c of COMMANDS()) {
    const r = await cut0([...c, ...mine(), '--api', `http://[::1]:${d.port}`]);
    assert.ok(!shadow.holdsKey(), c.join(' '));
    assert.equal(r.code, 2, `${c.join(' ')}: ${r.all}`);
    assert.match(r.stderr, /does not know the key in/);
  }
  assert.ok(shadow.got.length > 0, 'it was asked');
  await cut0(['status', ...mine(), '--api', `http://localhost:${d.port}`]);
  assert.ok(!shadow.holdsKey());
});

test('a program that passes the question on from another port, says yes to everything, or answers like an older cut0, is not sent the key', async () => {
  const relay = await pretend(passOn(d.port));
  const yes = await pretend((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ proof: 'x'.repeat(43), token: 'x', line: 'yes' })); });
  const away = await pretend((req, res) => { res.writeHead(307, { location: `http://127.0.0.1:${d.port}${req.url}` }); res.end(); });
  const long = await pretend((req, res) => { res.writeHead(200); const t = setInterval(() => res.write('x'.repeat(65536)), 1); res.on('close', () => clearInterval(t)); });
  const older = await pretend(asCut0);
  for (const [who, p, words] of [['relay', relay, /does not know the key in/], ['yes', yes, /does not know the key in/], ['away', away, /^Another program/], ['long', long, /^Another program/], ['older', older, /stop it and start it again from here/]]) {
    for (const c of who === 'older' ? COMMANDS() : [['status'], ['connect', '--lane', 'x']]) {
      const r = await cut0([...c, ...mine(), '--api', `http://127.0.0.1:${p.port}`]);
      assert.equal(r.code, 2, `${who} ${c.join(' ')}: ${r.all}`);
      assert.match(r.stderr, words, who);
      assert.equal(r.stderr.trim().split('\n').length, 1, r.stderr);
      assert.equal(r.stdout, '');
      assert.ok(p.got.length > 0 && !p.holdsKey(), `${who} ${c.join(' ')}`);
    }
  }
});

test('the key goes to no address but this Mac\'s own', async () => {
  for (const api of ['http://192.0.2.7:4999', 'http://cut0.example:4999', 'https://127.0.0.1:4999', 'http://127.0.0.1.example:4999', 'http://0.0.0.0:4999']) {
    const r = await cut0(['status', ...mine(), '--api', api]);
    assert.equal(r.code, 2, r.all);
    assert.match(r.stderr, /on this Mac/);
    assert.equal(r.stderr.trim().split('\n').length, 1);
    assert.doesNotMatch(r.all, KEY);
  }
});

test('a chat is told that cut0 does not run only where nobody is at its port', () => {
  assert.match(notAnswered({ why: 'none', cause: 'ECONNREFUSED' }, { reads: true }), /^cut0 is not running: run cut0 use here/);
  for (const r of [{ why: 'none', cause: 'it did not answer in time' }, { why: 'none', cause: 'ECONNRESET', sent: true }]) assert.match(notAnswered(r, { reads: true }), /^cut0 did not answer, .* Run this again\.$/);
  // Something may have been written before the answer was lost, so it is not to be written twice.
  assert.match(notAnswered({ why: 'none', cause: 'ECONNRESET', sent: true }, { reads: false }), /may have been done: read whether it is/);
  assert.match(notAnswered({ why: 'none', cause: 'it did not answer in time' }, { reads: false }), / Run this again\.$/);
});

test('the cut0 the key belongs to gets it and does what was asked', async () => {
  for (const at of [[], ['--api', `http://127.0.0.1:${d.port}`]]) {
    const st = await cut0(['status', ...mine(), ...at]);
    assert.equal(st.code, 0, st.all);
  }
  const c = await cut0(['connect', '--lane', 'made-up', ...mine()]);
  assert.equal(c.code, 0, c.stderr);
  assert.match(c.stdout, new RegExp(`^claude mcp add --transport http --scope local cut0 http://127\\.0\\.0\\.1:${d.port}/mcp --header "Authorization: Bearer cut0_[A-Za-z0-9_-]{32}" && \\S+ \\S+/bin/cut0\\.mjs hooks add made-up --keys \\S+ --tools\\n`));
  assert.equal((await cut0(['disconnect', '--lane', 'made-up', ...mine()])).code, 0);
});

test('the question tells nothing but the answer, and the answer is for one number and one connection', async () => {
  const n = 'n'.repeat(43);
  const ask = (q) => request(`${d.api}${QUESTION}${q}`);
  const a = await ask(`?n=${n}`);
  assert.equal(a.status, 200, a.text);
  assert.deepEqual(Object.keys(a.json), ['proof']);
  assert.doesNotMatch(a.text, KEY);
  assert.notEqual((await ask(`?n=${'m'.repeat(43)}`)).json.proof, a.json.proof);
  for (const q of ['', '?n=', '?n=x', `?n=${n}x`, `?n=${'%00'.repeat(43)}`]) assert.equal((await ask(q)).status, 400, q);
  assert.equal((await request(`${d.api}${QUESTION}?n=${n}`, { method: 'POST', body: {} })).status, 405);
  const asked = await new Promise((resolve, reject) => {
    http.get(`${d.api}${QUESTION}?n=${n}`, { agent: false }, async (res) => {
      const { localPort } = res.socket;
      resolve({ localPort, proof: JSON.parse((await res.toArray()).join('')).proof });
    }).on('error', reject);
  });
  const ends = { localAddress: '127.0.0.1', localPort: d.port, remoteAddress: '127.0.0.1', remotePort: asked.localPort };
  assert.equal(proofFor(lead, n, ends), asked.proof);
  for (const other of [{ localAddress: '::1' }, { localPort: d.port + 1 }, { remoteAddress: '::1' }, { remotePort: asked.localPort + 1 }]) assert.notEqual(proofFor(lead, n, { ...ends, ...other }), asked.proof);
});

test('a program that held the port while cut0 was stopped, and asks cut0 once it starts there, is not sent the key', async () => {
  const at = { dataDir: path.join(dir, 'late', 'data'), keyDir: path.join(dir, 'late', 'keys'), claudeProjects: path.join(dir, 'no-chats') };
  fs.mkdirSync(path.join(dir, 'late'));
  let late = await startTestDaemon('lead-door-late', { port: await freePort(), ...at });
  const key = late.leadToken;
  const { port } = late;
  await late.stop();
  const sent = [];
  let answered = null;
  const p = await pretend(async (req, res) => {
    sent.push(JSON.stringify(req.headers));
    open.at(-1).close();
    late = await startTestDaemon('lead-door-late', { port, ...at });
    assert.equal(late.leadToken, key);
    const r = await request(`http://127.0.0.1:${port}${req.url}`);
    answered = r.status;
    res.writeHead(r.status, { 'content-type': 'application/json' });
    res.end(r.text);
  }, { port });
  try {
    const r = await askAsLead(`http://127.0.0.1:${port}`, key, { route: '/api/status' });
    assert.equal(answered, 200, 'cut0 answered it');
    assert.deepEqual(r, { why: 'unknown' });
    assert.ok(!sent.concat(p.got.map((g) => g.text)).some((x) => x.includes(key)));
    // cut0 itself, on that port, is sent it.
    assert.equal((await askAsLead(`http://127.0.0.1:${port}`, key, { route: '/api/status' })).status, 200);
  } finally { await late.stop(); }
});

test('the key goes out on the connection that was asked, or not at all', async () => {
  // It shows that it knows the key, then closes: what answers on the next connection was not asked.
  const p = await pretend((req, res) => {
    const n = new URL(req.url, 'http://x').searchParams.get('n');
    res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
    res.end(JSON.stringify({ proof: n ? proofFor(lead, n, req.socket) : 'x' }));
  });
  const r = await askAsLead(`http://127.0.0.1:${p.port}`, lead, { method: 'GET', route: '/api/status' });
  assert.ok(r.why, JSON.stringify(r));
  assert.ok(!p.holdsKey());
});

test('a key is printed only when it has a key\'s shape, and nothing else goes into the line to paste', async () => {
  for (const token of [`cut0_${'a'.repeat(30)}"; echo made-up; "`, 'cut0_short', `x${'a'.repeat(40)}`, `cut0_${'a'.repeat(32)}\n`, { a: 1 }, 7, null]) {
    const p = await pretend((req, res) => { res.statusCode = 201; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ token, lane: 'x', line: 'made' })); });
    const api = ['--api', `http://127.0.0.1:${p.port}`, '--token', `cut0_${'b'.repeat(32)}`];
    for (const c of [['connect', '--lane', 'x'], ['connect', '--lane', 'x', '--json'], ['token', 'mint', '--lane', 'x']]) {
      const r = await cut0([...c, ...api]);
      assert.equal(r.code, 1, `${c.join(' ')} ${JSON.stringify(token)}: ${r.all}`);
      assert.doesNotMatch(r.all, /echo|claude mcp add|aaaa|short/);
      assert.match(r.stderr, /no key/);
    }
  }
  const key = `cut0_${'a'.repeat(32)}`;
  for (const api of ['http://127.0.0.1:4999/$(echo made-up)', 'http://127.0.0.1:4999/"; echo made-up; "', 'http://127.0.0.1:4999;echo', 'http://a b:1', 'http://x:y@127.0.0.1:4999', 'nothing']) assert.throws(() => claudeAdd(api, key), /address/, api);
  assert.match(claudeAdd('http://[::1]:4999', key), / "http:\/\/\[::1\]:4999\/mcp" /);
  assert.match(claudeAdd('http://127.0.0.1:4999/', key), / http:\/\/127\.0\.0\.1:4999\/mcp /);
});
