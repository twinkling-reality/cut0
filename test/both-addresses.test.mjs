// cut0 has its port on both addresses a Mac has for itself, or it does not run: http://localhost leads to
// either, so a program that had one of them alone would be shown instead of the board, and be sent what is
// meant for it. Real sockets and made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { freePort } from './free-port.mjs';
import { startTestDaemon, waitFor, ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { probePort } from '../src/doctor-probes.mjs';
import { beforeStart } from '../src/cli-said.mjs';
import { listenOnBoth } from '../src/loopback.mjs';
import { startingApart } from '../src/starting-page.mjs';

const listen = (port, host, answer = (q, s) => s.end('hello')) => new Promise((resolve, reject) => {
  const s = http.createServer(answer).once('error', reject).listen(port, host, () => resolve(s));
});
const shut = (s) => new Promise((resolve) => { s.closeAllConnections(); s.close(resolve); });
const opens = (port, host) => new Promise((resolve) => { const s = net.createServer().once('error', (e) => resolve(e.code)).listen(port, host, () => s.close(() => resolve('free'))); });
const folders = (name) => { const dir = tempDir(name); return { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') }; };

for (const [how, more] of [['a short start', {}], ['one that answers from a second process', { apartBytes: 0 }]]) {
  test(`${how}: with another program on ::1 alone cut0 does not run, and holds nothing; then it has both`, async () => {
    const port = await freePort();
    const other = await listen(port, '::1');
    const o = { ...folders('both'), port, ...more };
    const refused = await startTestDaemon('both', o).then(async (d) => { await d.stop(); return 'it ran all the same'; }, (e) => [e.code, e.syscall]);
    if (!Array.isArray(refused)) await shut(other);
    assert.deepEqual(refused, ['EADDRINUSE', 'listen']);
    assert.equal(await opens(port, '127.0.0.1'), 'free');
    await shut(other);
    const d = await startTestDaemon('both', o);
    try {
      for (const host of ['127.0.0.1', '::1']) assert.equal(await opens(port, host), 'EADDRINUSE', `${host} is cut0's`);
      for (const host of ['127.0.0.1', '[::1]', 'localhost']) {
        const r = await fetch(`http://${host}:${port}/api/status`); assert.equal(r.status, 401, host);
        assert.ok(Number(/timeout=(\d+)/.exec(r.headers.get('keep-alive'))[1]) >= 60, 'a connection is kept for longer than a full Mac lets cut0 stand still, or a question that lies on it is lost unread');
      }
    } finally { await d.stop(); }
  });
}

test('a port that another program has on one of the two is taken, whichever it is, and it is said before cut0 starts', async () => {
  for (const host of ['127.0.0.1', '::1']) {
    const port = await freePort();
    const other = await listen(port, host);
    try {
      assert.equal((await probePort(port)).state, 'other', host);
      assert.match(await beforeStart({ port, dataDir: path.join(tempDir('both-said'), 'data'), probe: probePort, holder: async () => null }), new RegExp(`^Port ${port} is taken by another program\\.`));
    } finally { await shut(other); }
    assert.equal((await probePort(port)).state, 'free', host);
  }
});

test('a cut0 beside which another program has the other address is known as that', async () => {
  const port = await freePort();
  const cut0 = await listen(port, '127.0.0.1', (q, s) => { s.writeHead(401, { 'www-authenticate': 'Bearer realm="cut0"' }); s.end(); });
  try {
    assert.deepEqual(await probePort(port), { state: 'cut0' }, 'an older one, with nobody on the other');
    const other = await listen(port, '::1');
    try { assert.deepEqual(await probePort(port), { state: 'cut0', beside: true }); } finally { await shut(other); }
  } finally { await shut(cut0); }
});

test('the second process gone and ::1 taken meanwhile: cut0 does not go on with the other address alone', async () => {
  const servers = [];
  await listenOnBoth(servers, 0);
  const { port } = servers[0].address();
  const apart = await startingApart(servers, { files: path.join(ROOT, 'src', 'board'), headers: {}, port });
  assert.equal((await fetch(`http://[::1]:${port}/`)).status, 503);
  const front = execFileSync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().split(/\s+/)).find((l) => Number(l[1]) === process.pid && l.join(' ').includes(path.join(ROOT, 'src', 'starting-front.mjs')));
  process.kill(Number(front[0]), 'SIGKILL');
  let other = null;
  await waitFor(async () => { other ??= await listen(port, '::1').catch(() => null); return other; }, { timeoutMs: 5000, everyMs: 5 });
  try { await assert.rejects(apart.back(), { code: 'EADDRINUSE' }); } finally { for (const s of servers) s.close(); await shut(other); }
  await waitFor(async () => await opens(port, '127.0.0.1') === 'free', { timeoutMs: 5000 });
});

test('only where the Mac has no second address is cut0 on the first alone; any free port is one that is free on both', async () => {
  const tries = [];
  const on = (says) => async (server, port, host) => {
    tries.push([port, host]);
    const code = says(host, tries.length);
    if (code) throw Object.assign(new Error(code), { code });
    return { address: () => ({ port: port || 5000 + tries.length }), close: (done) => done() };
  };
  for (const code of ['EADDRNOTAVAIL', 'EAFNOSUPPORT']) {
    const servers = [];
    await listenOnBoth(servers, 4901, { make: () => null, listen: on((host) => host === '::1' && code) });
    assert.equal(servers.length, 1, code);
  }
  for (const code of ['EADDRINUSE', 'EACCES', 'EMFILE']) {
    const servers = [];
    await assert.rejects(listenOnBoth(servers, 4901, { make: () => null, listen: on((host) => host === '::1' && code) }), { code });
    assert.equal(servers.length, 1, 'what listens already is there to be closed');
  }
  tries.length = 0;
  const servers = [];
  await listenOnBoth(servers, 0, { make: () => null, listen: on((host, n) => host === '::1' && n === 2 && 'EADDRINUSE') });
  assert.deepEqual([tries, servers.length], [[[0, '127.0.0.1'], [5001, '::1'], [0, '127.0.0.1'], [5003, '::1']], 2]);
});
