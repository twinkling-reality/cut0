// The guard of cut0's own Chrome and the public-page check, with a stand-in for Chrome: nothing
// here starts a browser or asks DNS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { checkPublicUrl, publicAddress, normalHost, NOT_PUBLIC } from '../src/listen-address.mjs';
import { startProxy } from '../src/listen-proxy.mjs';
import { sweepProfiles } from '../src/listen-browser.mjs';

const GUARD = fileURLToPath(new URL('../src/listen-guard.mjs', import.meta.url));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (ok, ms = 5000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) return false; await new Promise((r) => { setTimeout(r, 50); }); } return true; };

async function guarded(maxS, holder) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-listen-chrome-'));
  fs.writeFileSync(path.join(profile, 'Cookies'), 'x');
  // The guard's parent: a process of its own, so the test can kill it as a crash would.
  const parent = spawn(process.execPath, ['-e', `
    const g = require('child_process').spawn(process.execPath, [${JSON.stringify(GUARD)}, '${maxS}', ${JSON.stringify(profile)}, '--', process.execPath, '-e', 'setInterval(() => {}, 1000)'], { stdio: ['pipe', 'pipe', 'inherit'] });
    g.stdout.pipe(process.stdout);
    ${holder}
    setInterval(() => {}, 1000);
  `], { stdio: ['ignore', 'pipe', 'inherit'] });
  const pid = await new Promise((resolve) => { let out = ''; parent.stdout.on('data', (c) => { out += c; const m = /"pid":(\d+)/.exec(out); if (m) resolve(Number(m[1])); }); });
  return { profile, pid, parent };
}

test('the guard ends the browser and removes its profile when the daemon dies', async () => {
  const { profile, pid, parent } = await guarded(600, '');
  assert.ok(alive(pid));
  parent.kill('SIGKILL');
  assert.ok(await until(() => !alive(pid)), 'the browser outlived the daemon');
  assert.ok(await until(() => !fs.existsSync(profile)), 'the profile was left');
});

// As the daemon starts it: the guard leads a group of its own, and the browser reads the
// daemon's end of a pipe on fd 3, as Chrome reads DevTools, and quits at its end.
async function guardedPipe() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-listen-chrome-'));
  const browser = "require('fs').createReadStream('', { fd: 3 }).on('end', () => process.exit(0)).on('error', () => process.exit(1)).resume(); setInterval(() => {}, 1000)";
  const parent = spawn(process.execPath, ['-e', `
    const g = require('child_process').spawn(process.execPath, [${JSON.stringify(GUARD)}, '--pipe', '600', ${JSON.stringify(profile)}, '--', process.execPath, '-e', ${JSON.stringify(browser)}], { detached: true, stdio: ['pipe', 'pipe', 'inherit', 'pipe', 'pipe'] });
    g.stdout.on('data', (c) => process.stdout.write(String(c).replace('}', ',"guard":' + g.pid + '}')));
    setInterval(() => {}, 1000);
  `], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [pid, guard] = await new Promise((resolve) => { let out = ''; parent.stdout.on('data', (c) => { out += c; const m = /"pid":(\d+),"guard":(\d+)/.exec(out); if (m) resolve([Number(m[1]), Number(m[2])]); }); });
  return { profile, pid, guard, parent };
}
const pgid = (pid) => Number(spawnSync('/bin/ps', ['-o', 'pgid=', '-p', String(pid)]).stdout.toString().trim());

test('the guard and the browser share a group of their own, which SIGHUP and SIGINT to the guard do not end', async () => {
  const { profile, pid, guard, parent } = await guardedPipe();
  assert.equal(pgid(guard), guard, 'the guard leads its group');
  assert.equal(pgid(pid), guard, 'the browser is in the guard\'s group');
  assert.notEqual(pgid(guard), pgid(process.pid));
  process.kill(guard, 'SIGHUP');
  process.kill(guard, 'SIGINT');
  await new Promise((r) => { setTimeout(r, 300); });
  assert.ok(alive(guard) && alive(pid), 'a SIGHUP or SIGINT ended the guard');
  parent.kill('SIGKILL');
  assert.ok(await until(() => !alive(pid) && !alive(guard)));
  assert.ok(await until(() => !fs.existsSync(profile)));
});

test('the browser quits at the end of its pipe when the daemon and the guard die at the same instant', async () => {
  const { profile, pid, guard, parent } = await guardedPipe();
  process.kill(guard, 'SIGKILL');
  parent.kill('SIGKILL');
  assert.ok(await until(() => !alive(pid), 3000), 'the browser outlived the daemon and its guard');
  fs.rmSync(profile, { recursive: true, force: true });
});

test('the guard ends the browser at its own limit, whatever the page does', async () => {
  const { profile, pid, parent } = await guarded(1, '');
  assert.ok(await until(() => !alive(pid), 6000), 'the browser outlived its limit');
  assert.ok(await until(() => !fs.existsSync(profile)));
  parent.kill('SIGKILL');
});

test('profile folders left by a crash are swept once their Chrome is gone, newer and running ones kept', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-sweep-'));
  const old = path.join(root, 'cut0-listen-chrome-old');
  const fresh = path.join(root, 'cut0-listen-chrome-new');
  const live = path.join(root, 'cut0-listen-chrome-live');
  const other = path.join(root, 'something-else');
  for (const p of [old, fresh, live, other]) fs.mkdirSync(p);
  // Chrome's own lock names the host and its pid: this process stands in for a Chrome that runs.
  fs.symlinkSync(`host-${process.pid}`, path.join(live, 'SingletonLock'));
  fs.symlinkSync('host-999999', path.join(old, 'SingletonLock'));
  const t = new Date(Date.now() - 2 * 60000);
  for (const p of [old, live, other]) fs.utimesSync(p, t, t);
  assert.equal(await sweepProfiles(root), 1);
  assert.deepEqual(fs.readdirSync(root).sort(), ['cut0-listen-chrome-live', 'cut0-listen-chrome-new', 'something-else']);
  fs.rmSync(root, { recursive: true, force: true });
});

test('public pages only: every numeric form, local name and private address refused with one answer', async () => {
  const lookup = async (h) => ({ 'rebind.example.com': [{ address: '10.0.0.5', family: 4 }], 'mixed.example.com': [{ address: '93.184.215.14', family: 4 }, { address: '::1', family: 6 }] }[h] ?? [{ address: '93.184.215.14', family: 4 }]);
  for (const url of ['http://127.0.0.1:4795/mcp', 'http://localhost', 'http://LOCALHOST.', 'http://[::1]', 'http://2130706433', 'http://0177.0.0.1', 'http://0x7f.1', 'http://127.1',
    'http://[::ffff:127.0.0.1]', 'http://[::ffff:a9fe:a9fe]', 'http://[64:ff9b::7f00:1]', 'http://[2002:7f00:1::]', 'http://[::]', 'http://[::127.0.0.1]', 'http://169.254.169.254',
    'http://192.168.1.1', 'http://router.local', 'http://nas.lan', 'http://intranet', 'http://a.localhost', 'https://rebind.example.com', 'https://mixed.example.com',
    'http://[fd12::1]', 'http://[fe80::1]', 'http://224.0.0.1', 'http://u:p@www.example.com', 'ftp://www.example.com', 'data:text/html,x']) {
    await assert.rejects(checkPublicUrl(url, { lookup }), (e) => e.problems?.[0]?.fix === NOT_PUBLIC, url);
  }
  assert.equal((await checkPublicUrl('https://www.youtube.com/watch?v=x', { lookup })).host, 'www.youtube.com');
  assert.equal((await checkPublicUrl('http://93.184.215.14/v', { lookup })).host, '93.184.215.14');
  assert.equal(publicAddress('2606:4700::1'), true);
  assert.equal(publicAddress('::ffff:8.8.8.8'), true);
  // Every written form of an IPv6 address is one address, and the ranges that are not public by
  // their place in IPv6: local-use NAT64, SIIT, site-local, Teredo.
  for (const a of ['64:ff9b:1::7f00:1', '64:ff9b:1::808:808', '::ffff:0:7f00:1', '::ffff:0:808:808', 'fec0::1', 'feff::1', '64:ff9b:0:0:0:0:7f00:1', '64:ff9b:0000:0000:0000:0000:127.0.0.1',
    '0:0:0:0:0:0:0:1', '0000::0001', '0:0:0:0:0:ffff:7f00:1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', 'fe80::1%en0']) assert.equal(publicAddress(a), false, a);
  assert.equal(publicAddress('64:ff9b::808:808'), true);
  // This Mac's own addresses, whatever range they are in.
  for (const list of Object.values(os.networkInterfaces())) for (const x of list ?? []) assert.equal(publicAddress(x.address), false, 'an address of this Mac');
  for (const url of ['http://[64:ff9b:1::7f00:1]', 'http://[::ffff:0:7f00:1]', 'http://[fec0::1]', 'http://[64:ff9b:0:0:0:0:7f00:1]']) {
    await assert.rejects(checkPublicUrl(url, { lookup }), (e) => e.problems?.[0]?.fix === NOT_PUBLIC, url);
  }
});

test('one normal host before every check: a final dot, upper case and another script', async () => {
  const lookup = async () => [{ address: '93.184.215.14', family: 4 }];
  for (const url of ['http://localhost./', 'http://LOCALHOST./', 'http://x.local./', 'http://box.localhost./', 'http://printer./', 'http://127.0.0.1./', 'http://0x7f.1./', 'http://192.168.1.1./']) {
    await assert.rejects(checkPublicUrl(url, { lookup }), (e) => e.problems?.[0]?.fix === NOT_PUBLIC, url);
  }
  assert.deepEqual(await checkPublicUrl('https://WWW.Example.com./v?x=1', { lookup }), { url: 'https://www.example.com/v?x=1', host: 'www.example.com' });
  assert.equal(normalHost('BÜCHER.example.'), 'xn--bcher-kva.example');
  assert.equal(normalHost('[::1]'), '::1');
});

test('loopback opens only to an explicit test host, never to the environment', async (t) => {
  process.env.CUT0_TEST_LISTEN_LOOPBACK = '1';
  t.after(() => { delete process.env.CUT0_TEST_LISTEN_LOOPBACK; });
  await assert.rejects(checkPublicUrl('http://127.0.0.1:4795/'), (e) => e.problems?.[0]?.fix === NOT_PUBLIC);
  assert.equal((await checkPublicUrl('http://127.0.0.1:4795/', { testHost: '127.0.0.1:4795' })).host, '127.0.0.1');
  await assert.rejects(checkPublicUrl('http://127.0.0.1:4796/', { testHost: '127.0.0.1:4795' }), (e) => e.problems?.[0]?.fix === NOT_PUBLIC);
  await assert.rejects(checkPublicUrl('http://localhost:4795/', { testHost: '127.0.0.1:4795' }), (e) => e.problems?.[0]?.fix === NOT_PUBLIC);
});

// A request through the proxy, with the listen's secret unless auth is false: the status line it
// answers.
const credentials = (proxy) => `Proxy-Authorization: Basic ${Buffer.from(`${proxy.user}:${proxy.secret}`).toString('base64')}\r\n`;
function viaProxy(proxy, raw, { auth = true } = {}) {
  const i = raw.indexOf('\r\n') + 2;
  const sent = auth ? raw.slice(0, i) + credentials(proxy) + raw.slice(i) : raw;
  return new Promise((resolve) => {
    const s = net.connect(proxy.port, '127.0.0.1', () => s.write(sent));
    let out = '';
    s.on('data', (c) => { out += c; if (out.includes('\r\n\r\n')) { s.destroy(); resolve(out.split('\r\n')[0]); } });
    s.on('close', () => resolve(out.split('\r\n')[0]));
    s.on('error', () => resolve(''));
  });
}
// The proxy's socket layer in tests: loopback only, and every other try written down.
const outward = [];
const loopbackOnly = (o) => {
  if (o.host !== '127.0.0.1' && o.host !== '::1') { outward.push(`${o.host}:${o.port}`); throw new Error('a test may not connect outside this Mac'); }
  return net.connect(o);
};

test('the proxy connects only to public addresses it resolved itself, by every way a page connects', async () => {
  const hits = [];
  const local = http.createServer((req, res) => { hits.push(req.url); res.end('local'); });
  local.on('upgrade', (req, sock) => { hits.push(`upgrade ${req.url}`); sock.end('HTTP/1.1 101 Switching Protocols\r\n\r\n'); });
  await new Promise((r) => local.listen(0, '127.0.0.1', r));
  const lp = local.address().port;
  const lookup = async (h) => (h === 'rebind.example.com' ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '93.184.215.14', family: 4 }]);
  const refused = [];
  const proxy = await startProxy({ lookup, connect: loopbackOnly, onRefused: (h) => refused.push(h) });
  try {
    for (const host of ['127.0.0.1', 'localhost', 'localhost.', '[::1]', '2130706433', 'rebind.example.com', 'printer', '[64:ff9b:0:0:0:0:7f00:1]', '[64:ff9b:1::7f00:1]', '[::ffff:0:7f00:1]', '[0:0:0:0:0:0:0:1]']) {
      assert.equal(await viaProxy(proxy, `CONNECT ${host}:${lp} HTTP/1.1\r\nHost: ${host}:${lp}\r\n\r\n`), 'HTTP/1.1 403 Forbidden', `CONNECT ${host}`);
      assert.equal(await viaProxy(proxy, `GET http://${host}:${lp}/x HTTP/1.1\r\nHost: ${host}:${lp}\r\n\r\n`), 'HTTP/1.1 403 Forbidden', `GET ${host}`);
      assert.equal(await viaProxy(proxy, `GET http://${host}:${lp}/ws HTTP/1.1\r\nHost: ${host}:${lp}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`), 'HTTP/1.1 403 Forbidden', `ws ${host}`);
    }
    assert.deepEqual(hits, [], 'nothing reached the local server');
    assert.ok(refused.includes('rebind.example.com'));
  } finally { await proxy.close(); }
  // The test host alone, exactly, gets through.
  const open = await startProxy({ lookup, connect: loopbackOnly, testHost: `127.0.0.1:${lp}` });
  try {
    assert.equal(await viaProxy(open, `GET http://127.0.0.1:${lp}/ok HTTP/1.1\r\nHost: 127.0.0.1:${lp}\r\n\r\n`), 'HTTP/1.1 200 OK');
    assert.equal(await viaProxy(open, `CONNECT 127.0.0.1:${lp} HTTP/1.1\r\n\r\n`), 'HTTP/1.1 200 Connection Established');
    assert.equal(await viaProxy(open, `GET http://localhost:${lp}/no HTTP/1.1\r\nHost: localhost:${lp}\r\n\r\n`), 'HTTP/1.1 403 Forbidden');
    assert.deepEqual(hits, ['/ok']);
  } finally { await open.close(); local.close(); }
});

test('the proxy serves only the listen that holds its secret, on loopback, with every field checked', async () => {
  const hits = [];
  const local = http.createServer((req, res) => { hits.push(req.url); res.end('local'); });
  await new Promise((r) => local.listen(0, '127.0.0.1', r));
  const lp = local.address().port;
  const proxy = await startProxy({ lookup: async () => [{ address: '93.184.215.14', family: 4 }], connect: loopbackOnly, testHost: `127.0.0.1:${lp}` });
  const other = await startProxy({ connect: loopbackOnly, testHost: `127.0.0.1:${lp}` });
  try {
    assert.notEqual(proxy.port, other.port);
    assert.notEqual(proxy.secret, other.secret);
    assert.ok(proxy.secret.length >= 24);
    const h = `Host: 127.0.0.1:${lp}\r\n`;
    for (const raw of [`GET http://127.0.0.1:${lp}/a HTTP/1.1\r\n${h}\r\n`, `CONNECT 127.0.0.1:${lp} HTTP/1.1\r\n${h}\r\n`, `GET http://127.0.0.1:${lp}/w HTTP/1.1\r\n${h}Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n`]) {
      assert.equal(await viaProxy(proxy, raw, { auth: false }), 'HTTP/1.1 407 Proxy Authentication Required', `no secret: ${raw.split(' ')[0]}`);
      assert.equal(await viaProxy({ ...proxy, secret: other.secret }, raw), 'HTTP/1.1 407 Proxy Authentication Required', `another listen's secret: ${raw.split(' ')[0]}`);
    }
    assert.deepEqual(hits, []);
    assert.equal(await viaProxy(proxy, `GET http://127.0.0.1:${lp}/ok HTTP/1.1\r\n${h}\r\n`), 'HTTP/1.1 200 OK');
    assert.deepEqual(hits, ['/ok']);
    // Ports out of range and hostile fields: an answer, never a throw.
    for (const target of ['1.1.1.1:99999', '1.1.1.1:65536', '1.1.1.1:0', '1.1.1.1:-1', '1.1.1.1:', '1.1.1.1', ':80', '[::1', '[]:80', '1.1.1.1:80:80', `127.0.0.1:${lp}0`, '%00:80', 'a b:80']) {
      assert.match(await viaProxy(proxy, `CONNECT ${target} HTTP/1.1\r\n${h}\r\n`), /^HTTP\/1\.1 (400|403)/, `CONNECT ${target}`);
    }
    for (const target of ['http://1.1.1.1:99999/', 'http://[::1/', 'http://a:b@1.1.1.1/', 'ftp://1.1.1.1/', '/relative', '*']) {
      assert.match(await viaProxy(proxy, `GET ${target} HTTP/1.1\r\n${h}\r\n`), /^HTTP\/1\.1 (400|403)/, `GET ${target}`);
    }
    assert.deepEqual(outward, [], 'nothing tried to connect outside this Mac');
    // Only on loopback.
    const listening = spawnSync('/usr/sbin/lsof', ['-nP', '-a', '-p', String(process.pid), `-iTCP:${proxy.port}`, '-sTCP:LISTEN']).stdout.toString();
    assert.match(listening, /127\.0\.0\.1:\d+ \(LISTEN\)/);
    assert.doesNotMatch(listening, /\*:\d+|\[::\]/);
  } finally { await proxy.close(); await other.close(); local.close(); }
});

test('a site that answers with a status no answer may have ends no process', async () => {
  const crashes = [];
  const onCrash = (e) => crashes.push(String(e?.message ?? e));
  process.on('uncaughtException', onCrash);
  const says = { '/000': 'HTTP/1.1 000 x', '/099': 'HTTP/1.1 099 x', '/999': 'HTTP/1.1 999 x', '/cut': 'HTTP/1.1 200 OK\r\nContent-Length: 500' };
  const site = net.createServer((s) => { s.on('error', () => {}); s.once('data', (b) => { s.end(`${says[String(b).split(' ')[1]]}\r\n\r\nhalf`); }); });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const at = `127.0.0.1:${site.address().port}`;
  const proxy = await startProxy({ lookup: async () => [{ address: '93.184.215.14', family: 4 }], connect: loopbackOnly, testHost: at });
  try {
    for (const [p, want] of [['/000', 502], ['/099', 502], ['/999', 999], ['/cut', 200]]) {
      assert.match(await viaProxy(proxy, `GET http://${at}${p} HTTP/1.1\r\nHost: ${at}\r\n\r\n`), new RegExp(`^HTTP/1\\.1 ${want} `), p);
    }
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(crashes, []);
  } finally { process.off('uncaughtException', onCrash); await proxy.close(); site.close(); }
});

test('random and hostile bytes at the proxy end no process', async () => {
  const crashes = [];
  const onCrash = (e) => crashes.push(String(e?.message ?? e));
  process.on('uncaughtException', onCrash);
  process.on('unhandledRejection', onCrash);
  const proxy = await startProxy({ lookup: async () => [{ address: '93.184.215.14', family: 4 }], connect: loopbackOnly });
  const hostile = ['CONNECT 1.1.1.1:99999 HTTP/1.1', 'CONNECT [64:ff9b::1.1.1.1]:99999 HTTP/1.1', 'GET http://1.1.1.1:99999/ HTTP/1.1', 'CONNECT \u0000:1 HTTP/1.1',
    'GET http://[::ffff:127.0.0.1]:1/ HTTP/1.1', 'CONNECT example.com:443 HTTP/1.1', 'GET http://example.com:80/ HTTP/1.1\r\nUpgrade: websocket\r\nConnection: upgrade'];
  const end = Date.now() + 5000;
  let n = 0;
  try {
    while (Date.now() < end) {
      const bytes = n % 3 === 0 ? crypto.randomBytes(1 + crypto.randomInt(600))
        : Buffer.from(`${hostile[n % hostile.length]}\r\n${n % 2 ? credentials(proxy) : ''}${'X-'.repeat(crypto.randomInt(50))}: ${crypto.randomBytes(8).toString('hex')}\r\n\r\n${crypto.randomBytes(crypto.randomInt(64)).toString('latin1')}`, 'latin1');
      await new Promise((resolve) => {
        const s = net.connect(proxy.port, '127.0.0.1', () => { s.write(bytes); setTimeout(() => s.destroy(), 20); });
        s.on('close', resolve);
        s.on('error', () => {});
      });
      n++;
    }
  } finally {
    await proxy.close();
    process.off('uncaughtException', onCrash);
    process.off('unhandledRejection', onCrash);
  }
  assert.ok(n > 100);
  assert.deepEqual(crashes, []);
  assert.deepEqual(outward.filter((x) => !x.startsWith('93.184.215.14')), []);
});

test('an unauthenticated local connection flood cannot exhaust proxy slots or stall an authenticated request', async () => {
  const local = http.createServer((req, res) => res.end('ok'));
  await new Promise((r) => local.listen(0, '127.0.0.1', r));
  const lp = local.address().port;
  const proxy = await startProxy({ lookup: async () => [{ address: '93.184.215.14', family: 4 }], connect: loopbackOnly, testHost: `127.0.0.1:${lp}`, unauthTimeoutMs: 400 });
  const flood = [];
  let closed = 0;
  try {
    // Open 280 idle unauthenticated sockets (exceeding MAX_CONNECTIONS = 256).
    for (let i = 0; i < 280; i++) {
      const s = net.connect(proxy.port, '127.0.0.1');
      s.on('error', () => {});
      s.on('close', () => { closed++; });
      flood.push(s);
    }
    await new Promise((r) => setTimeout(r, 100));
    // An authenticated request must still succeed promptly instead of hanging on a full slot table.
    const status = await Promise.race([
      viaProxy(proxy, `GET http://127.0.0.1:${lp}/fast HTTP/1.1\r\nHost: 127.0.0.1:${lp}\r\n\r\n`),
      new Promise((r) => setTimeout(() => r('TIMEOUT'), 1500)),
    ]);
    assert.equal(status, 'HTTP/1.1 200 OK', 'authenticated listen request must not stall behind unauth sockets');
    // Idle unauthenticated sockets are also dropped promptly after unauthTimeoutMs.
    assert.ok(await until(() => closed >= 250, 2000), `expected unauth sockets to close promptly, closed=${closed}`);
  } finally {
    for (const s of flood) s.destroy();
    await proxy.close();
    local.close();
  }
});

test('a half-open unauthenticated CONNECT, HTTP 407, or malformed flood cannot wedge proxy slots', async () => {
  const local = http.createServer((req, res) => res.end('ok'));
  await new Promise((r) => local.listen(0, '127.0.0.1', r));
  const lp = local.address().port;
  const proxy = await startProxy({ lookup: async () => [{ address: '93.184.215.14', family: 4 }], connect: loopbackOnly, testHost: `127.0.0.1:${lp}`, unauthTimeoutMs: 400 });
  const flood = [];
  let ended = 0;
  let closed = 0;
  try {
    // Open 260 half-open unauthenticated CONNECT sockets (exceeding MAX_CONNECTIONS = 256) plus
    // half-open unauthenticated HTTP GET and malformed clientError sockets, never closing client write side.
    const rawConnect = `CONNECT 127.0.0.1:${lp} HTTP/1.1\r\nHost: 127.0.0.1:${lp}\r\n\r\n`;
    const rawGet = `GET http://127.0.0.1:${lp}/nope HTTP/1.1\r\nHost: 127.0.0.1:${lp}\r\n\r\n`;
    const rawBad = 'BAD REQUEST LINE\r\n\r\n';
    for (let i = 0; i < 280; i++) {
      const payload = i < 260 ? rawConnect : i < 270 ? rawGet : rawBad;
      const s = net.connect({ port: proxy.port, host: '127.0.0.1', allowHalfOpen: true }, () => s.write(payload));
      s.resume();
      s.on('end', () => { ended++; });
      s.on('error', () => {});
      s.on('close', () => { closed++; });
      flood.push(s);
    }
    assert.ok(await until(() => ended >= 280, 1500), `expected all 280 responses to finish, ended=${ended}`);
    const status = await Promise.race([
      viaProxy(proxy, `CONNECT 127.0.0.1:${lp} HTTP/1.1\r\nHost: 127.0.0.1:${lp}\r\n\r\n`),
      new Promise((r) => setTimeout(() => r('TIMEOUT'), 1500)),
    ]);
    assert.equal(status, 'HTTP/1.1 200 Connection Established', 'authenticated CONNECT must succeed after half-open unauth flood');
    // Two probes on the half-open sockets trigger TCP RST -> EPIPE -> close only if the server
    // truly destroyed every socket (not merely half-closed with end()).
    for (const s of flood) if (!s.destroyed) s.write('x');
    await new Promise((r) => setTimeout(r, 50));
    for (const s of flood) if (!s.destroyed) s.write('y');
    assert.ok(await until(() => closed >= 280, 1500), `all 280 server sockets must be destroyed, closed=${closed}`);
  } finally {
    for (const s of flood) s.destroy();
    await proxy.close();
    local.close();
  }
});
