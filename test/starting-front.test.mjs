// The second process that has cut0's port while a long log is opened (src/starting-front.mjs), with real
// processes: whatever happens to the first one meanwhile, the second never outlives it, the port and the
// data are free for the next cut0, and no two run on one set of data.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, fork, spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { world, freePort, isUp, sleep, unlink, CLI, HERE } from './service-made.mjs';
import { waitFor, ROOT } from './helpers.mjs';
import { SERVICE_ENV } from '../src/cli-said.mjs';
import { alive } from '../src/folder-lock.mjs';
import { probePort } from '../src/doctor-probes.mjs';
import { readAhead } from '../src/read-ahead.mjs';
import { startingApart } from '../src/starting-page.mjs';
import { Worker } from 'node:worker_threads';

const FRONT = path.join(HERE, 'src', 'starting-front.mjs');
const LONG = path.join(ROOT, 'test', 'fixtures', 'long-log.mjs');
// What cut0 says of a log that two wrote to, or that was cut off.
const ALARM = /cut off|differed|changed outside|does not match|--accept-log|UNIQUE|rebuilt/i;
const made = [];
after(async () => { for (const w of made) await w.end(); });

// The second processes of the cut0 these tests start: { pid, ppid }.
const fronts = () => execFileSync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(FRONT)).map((l) => l.trim().split(/\s+/).slice(0, 2).map(Number)).map(([pid, ppid]) => ({ pid, ppid }));
const none = (at) => waitFor(() => !fronts().length, { timeoutMs: 2000, everyMs: 20 }).catch(() => assert.fail(`${at}: left behind ${JSON.stringify(fronts())}`));

function begin(w, port, { ms = 300, more = {} } = {}) {
  const out = w.at(`said-${w.hands.length}`);
  const fd = fs.openSync(out, 'w');
  const c = spawn(process.execPath, ['--import', LONG, CLI, 'serve', '--port', String(port), ...w.base], { cwd: w.dir, stdio: ['ignore', fd, fd], env: { ...w.env, LONG_MS: String(ms), ...more } });
  fs.closeSync(fd);
  w.hands.push(c);
  c.ended = new Promise((r) => c.once('exit', (code, sig) => r(code ?? sig)));
  c.over = () => c.exitCode !== null || c.signalCode !== null;
  c.said = () => unlink(fs.readFileSync(out, 'utf8'));
  return c;
}
const up = async (c, port, at) => { await waitFor(async () => c.over() || await isUp(port), { timeoutMs: 30000, everyMs: 10 }); assert.ok(!c.over(), `${at}: ${c.said()}`); };
// The log is there before: a new one is no long one.
async function used(name) {
  const w = world(name);
  made.push(w);
  const port = await freePort();
  const c = begin(w, port, { ms: 0 });
  await up(c, port, 'the first start');
  assert.equal(await w.mint(port, 'before'), 201);
  assert.equal(await w.stop(c), 0);
  return { w, port };
}
const asks = (port) => fetch(`http://127.0.0.1:${port}/api/status`).then((r) => r.status, () => 0);

test('while a long log is opened the port is held by a direct child of that cut0, which has nothing of its folders open', async () => {
  const { w, port } = await used('front-is');
  const c = begin(w, port, { ms: 1500 });
  await waitFor(async () => await asks(port) === 503, { timeoutMs: 20000, everyMs: 10 });
  const [f, ...others] = fronts();
  assert.deepEqual(others, []);
  assert.equal(f.ppid, c.pid);
  assert.equal(JSON.parse(fs.readFileSync(path.join(w.data, 'running.json'), 'utf8')).pid, c.pid);
  const { state } = await probePort(port);
  assert.equal(state, 'cut0', 'whoever looks for cut0 there knows it');
  assert.equal(await isUp(port), false, 'and does not take it for one that is up');
  const has = execFileSync('/usr/sbin/lsof', ['-nP', '-w', '-a', '-p', String(f.pid), '-F', 'n'], { encoding: 'utf8' }).split('\n').filter((l) => l[0] === 'n');
  assert.ok(has.length > 2);
  assert.deepEqual(has.filter((l) => l.includes(w.data) || l.includes(w.keys) || l.includes(path.basename(w.dir))), []);
  await up(c, port, 'and then');
  await none('once it is up');
  assert.equal(await w.stop(c), 0);
});

test('cut0 killed at any moment of a long start leaves nobody, and the next one starts at once on the same port and data', { timeout: 240000 }, async () => {
  const { w, port } = await used('front-killed');
  let met = 0;
  // On a busy Mac the second process comes later than a second: go on until it was met often enough.
  for (let ms = 40; ms <= 1000 || (met <= 5 && ms <= 4000); ms += ms < 1000 ? 40 : 250) {
    const at = `killed after ${ms} ms`;
    const c = begin(w, port);
    await sleep(ms);
    const had = fronts();
    met += had.length;
    c.kill('SIGKILL');
    assert.equal(await c.ended, 'SIGKILL', at);
    const next = begin(w, port, { ms: 0 });
    await up(next, port, at);
    assert.ok(had.every((f) => !alive(f.pid)), `${at}: the second process outlived it`);
    await none(at);
    assert.doesNotMatch(next.said(), ALARM, at);
    // Asleep or not, the next is stopped, or killed while it is up.
    if (ms % 80) assert.equal(await w.stop(next), 0, at); else await w.stop(next, 'SIGKILL');
  }
  assert.ok(met > 5, `the second process was there ${met} times`);
  assert.deepEqual(w.lanes().filter((l) => l !== 'lead'), ['before']);
});

test('two started in the same moment on one set of data: one runs, the other says so and ends, and no second process is left', { timeout: 240000 }, async () => {
  const { w, port } = await used('front-two');
  for (let n = 0; n < 12; n++) {
    const at = `round ${n}`;
    const ports = n % 2 ? [port, port] : [port, await freePort()];
    const both = ports.map((p) => begin(w, p));
    await waitFor(async () => both.some((c) => c.over()) && (both.every((c) => c.over()) || await isUp(ports[both.findIndex((c) => !c.over())])), { timeoutMs: 30000, everyMs: 10 });
    const lost = both.filter((c) => c.over());
    assert.equal(lost.length, 1, `${at}: ${both.map((c) => c.said()).join('\n')}`);
    assert.equal(await lost[0].ended, 2, at);
    assert.match(lost[0].said(), /cut0 is already (starting|running) (on|with) this (data|key) folder|has a cut0 on another data folder already|is taken/, at);
    await none(at);
    const won = both.find((c) => !c.over());
    assert.equal(await w.stop(won), 0, at);
    assert.doesNotMatch(won.said() + lost[0].said(), ALARM, at);
  }
});

test('two sets of data and one port: one gets it, the other ends and leaves nobody', { timeout: 120000 }, async () => {
  const [a, b] = [await used('front-a'), await used('front-b')];
  const port = await freePort();
  for (let n = 0; n < 6; n++) {
    const both = [a.w, b.w].map((w) => begin(w, port));
    await waitFor(async () => both.some((c) => c.over()) && await isUp(port), { timeoutMs: 30000, everyMs: 10 });
    assert.deepEqual(both.map((c) => c.over()).sort(), [false, true], `round ${n}`);
    await none(`round ${n}`);
    for (const [i, w] of [a.w, b.w].entries()) if (!both[i].over()) assert.equal(await w.stop(both[i]), 0);
  }
});

test('told to stop while a long log is opened, it ends with its second process, as a service and by hand', async () => {
  const { w, port } = await used('front-stop');
  for (const more of [{}, { [SERVICE_ENV]: '1' }]) {
    const c = begin(w, port, { ms: 800, more });
    await waitFor(async () => await asks(port) === 503, { timeoutMs: 20000, everyMs: 10 });
    assert.equal(fronts().length, 1);
    await w.stop(c);
    await none('stopped');
    assert.equal((await probePort(port)).state, 'free');
  }
});

test('the second process gone, for whatever reason: cut0 comes up on its port all the same', async () => {
  const { w, port } = await used('front-gone');
  const c = begin(w, port, { ms: 1000 });
  await waitFor(async () => await asks(port) === 503, { timeoutMs: 20000, everyMs: 10 });
  process.kill(fronts()[0].pid, 'SIGKILL');
  await up(c, port, 'without it');
  await none('without it');
  assert.equal(await w.mint(port, 'after'), 201);
  assert.equal(await w.stop(c), 0);
});

test('a stop right after the first answer of the board is a stop, also when somebody still has a connection to the second process', async () => {
  const { w, port } = await used('front-soon');
  for (let n = 0; n < 5; n++) {
    const c = begin(w, port);
    await waitFor(async () => await asks(port) === 503, { timeoutMs: 20000, everyMs: 5 });
    const sock = net.connect(port, '127.0.0.1').on('error', () => {});
    await waitFor(async () => c.over() || await isUp(port), { timeoutMs: 30000, everyMs: 1 });
    assert.equal(await w.stop(c), 0, `round ${n}`);
    sock.destroy();
    await none(`round ${n}`);
  }
});

// After an update all of a long log is looked through before it is opened, which can take longest of all.
test('the port answers from before the log is looked at, and a start that is refused then leaves nobody', async () => {
  const { w, port } = await used('front-look');
  const done = w.at('looked');
  const c = begin(w, port, { ms: 0, more: { LOOK_MS: '1200', LOOK_DONE: done } });
  await waitFor(async () => c.over() || fs.existsSync(done) || await asks(port) === 503, { timeoutMs: 20000, everyMs: 5 });
  assert.equal(fs.existsSync(done), false, 'it answers while it looks');
  await up(c, port, 'and then');
  assert.equal(await w.stop(c), 0);
  const db = new DatabaseSync(path.join(w.data, 'cut0.db'));
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER ${name}`);
  db.exec("UPDATE events SET kind = 'made_later' WHERE id = (SELECT max(id) FROM events)");
  db.close();
  fs.rmSync(path.join(w.keys, 'checkpoint.json'), { force: true });
  const refused = begin(w, port);
  assert.equal(await refused.ended, 2, refused.said());
  assert.match(refused.said(), /made_later/);
  await none('refused');
  assert.equal((await probePort(port)).state, 'free');
});

test('a database is read ahead with what stands beside it, when it is large enough for that to matter', () => {
  const w = world('front-ahead');
  made.push(w);
  const { dir } = w;
  const file = path.join(dir, 'made.db');
  fs.writeFileSync(file, Buffer.alloc(3 * 2 ** 20));
  fs.writeFileSync(`${file}-wal`, Buffer.alloc(2 ** 20 + 5));
  assert.equal(readAhead(file, { from: 2 ** 20, piece: 700000 }), 4 * 2 ** 20 + 5);
  assert.equal(readAhead(file), 0);
  assert.equal(readAhead(path.join(dir, 'not-there.db'), { from: 0 }), 0);
});

test('should the line to cut0 stay open after it is gone, the second process sees that its parent is another', async () => {
  const c = fork(FRONT, ['1'], { env: {}, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const late = setTimeout(() => c.kill('SIGKILL'), 5000);
  const how = await new Promise((r) => c.once('exit', (code, sig) => r(code ?? sig)));
  clearTimeout(late);
  assert.equal(how, 0);
});

// The two servers of a cut0 in this process, and what the second one is told to answer.
async function both(t) {
  const servers = [];
  const at = ['127.0.0.1', '::1'];
  let port = 0;
  for (const host of at) { const s = http.createServer((req, res) => { res.setHeader('connection', 'close'); res.end('here'); }); await new Promise((r) => s.listen(port, host, r)); ({ port } = s.address()); servers.push(s); }
  t.after(() => { for (const s of servers) { s.close(); s.closeAllConnections(); } });
  return { servers, port, page: { port, files: '/', headers: { connection: 'close' } } };
}

test('whoever came in before the second process had the port is answered, however late the question comes', async (t) => {
  const { servers, port, page } = await both(t);
  const came = new Promise((r) => servers[0].once('connection', r));
  const sock = net.connect(port, '127.0.0.1');
  let said = '';
  sock.on('data', (x) => { said += x; });
  const over = new Promise((r) => { sock.on('close', r); sock.on('error', r); });
  await came;
  const apart = await startingApart(servers, page);
  t.after(() => apart.end());
  if (!sock.destroyed) sock.write(`GET / HTTP/1.1\r\nhost: localhost:${port}\r\n\r\n`);
  await over;
  assert.match(said, /^HTTP\/1\.1 200 [\s\S]*here/);
  await apart.back();
});

test('the port goes to the second process and back again and again while it is asked without a pause, and nobody is refused', { timeout: 60000 }, async (t) => {
  const { servers, port, page } = await both(t);
  const asker = new Worker(`const { parentPort, workerData: port } = require('node:worker_threads');
    const http = require('node:http');
    const said = {}; let over = false; parentPort.on('message', () => { over = true; });
    const ask = (host) => new Promise((ok) => { http.get({ host, port, path: '/', agent: false, headers: { host: 'localhost:' + port } }, (r) => { r.resume(); r.on('end', () => ok(r.statusCode)); r.on('error', (e) => ok(e.code)); }).on('error', (e) => ok(e.code)); });
    Promise.all(Array.from({ length: 8 }, async (_, i) => { while (!over) { const s = await ask(i % 2 ? '127.0.0.1' : '::1'); said[s] = (said[s] ?? 0) + 1; } })).then(() => parentPort.postMessage(said));
    parentPort.postMessage('asks');`, { eval: true, workerData: port });
  t.after(() => asker.terminate());
  await new Promise((r) => asker.once('message', r));
  let apart = null;
  t.after(() => apart.end());
  for (let n = 0; n < 12; n++) { apart = await startingApart(servers, page); await sleep(30); await apart.back(); await sleep(10); }
  asker.postMessage('over');
  const said = await new Promise((r) => asker.once('message', r));
  assert.deepEqual(Object.keys(said).sort(), ['200', '503'], JSON.stringify(said));
});
