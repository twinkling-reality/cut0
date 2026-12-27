// One cut0 per data folder: whatever way a second one is started it changes nothing and says which
// one has the folder; the hold ends with the process, however it ends; and a cut0 from before the
// hold, which takes none, is noticed. Every cut0 here is the real command on folders made here.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { world, freePort, isUp, sleep, unlink, CLI } from './service-made.mjs';
import { startTestDaemon, tmpDir, waitFor, board, request, ROOT } from './helpers.mjs';
import { holdFolder, folderHolder } from '../src/folder-lock.mjs';
import { restore } from '../src/restore.mjs';
import { lostKey } from '../src/new-chain.mjs';
import { createDemo } from '../src/demo.mjs';
import { MAC_FOLDER } from '../src/key-folder.mjs';

const closing = [];
after(async () => { for (const f of closing.reverse()) await f(); });
const made = (name) => { const w = world(name); closing.push(w.end); return w; };
// What is in the data folder, but for what a running cut0 and SQLite move by themselves, and the program that looks at footage, which
// the first cut0 makes for itself some seconds after it is up.
const kept = (dir) => fs.readdirSync(dir).filter((n) => !/^cut0\.db/.test(n) && n !== 'bin').sort();
const logOf = (w) => w.handLog().split('\n').filter((l) => !/ cut0-extract \([0-9a-f]+\)$/.test(l)).join('\n');
// What a second start ends with; one that came up all the same is told apart by its time.
const endOf = (child) => Promise.race([child.ended, sleep(15000).then(() => 'still running')]);
const ALARM = /cut off|differed|changed outside|does not match|--accept-log|UNIQUE|rebuilt/i;

test('a second cut0 on the same data folder, by any road, changes nothing, says which one has it, and ends', async () => {
  const w = made('one-roads');
  const p1 = await freePort();
  const first = await w.serve(w.base, p1);
  assert.equal(first.over(), false, w.handLog());
  assert.equal(await w.mint(p1, 'before'), 201);
  const events = w.events();
  const files = kept(w.data);
  const log = logOf(w);
  fs.symlinkSync(w.data, w.at('a link'));
  const other = path.join(w.dir, path.basename(w.data).toUpperCase());
  const sameDisk = fs.existsSync(other);
  const roads = {
    'another port': [w.base, await freePort()],
    'the same port': [w.base, p1],
    'a link to the folder': [['--data', w.at('a link'), ...w.base.slice(2)], await freePort()],
    ...(sameDisk ? { 'another letter case': [['--data', other, ...w.base.slice(2)], await freePort()] } : {}),
    'another key folder': [['--data', w.data, '--keys', w.at('other keys'), ...w.base.slice(4)], await freePort()],
    '--accept-log': [[...w.base, '--accept-log'], await freePort()],
  };
  for (const [road, [args, port]] of Object.entries(roads)) {
    const said = w.at(`said ${road.replace(/\W/g, '-')}`);
    const code = await endOf(await w.serve(args, port, { log: said, wait: false }));
    const text = unlink(fs.readFileSync(said, 'utf8'));
    assert.equal(code, 2, `${road}: ${text}`);
    assert.match(text, road === 'the same port' ? new RegExp(`^cut0 is already running on port ${p1}\\. `) : new RegExp(`^cut0 is already running on this data folder, on port ${p1} \\(process ${first.pid}\\)\\. `), road);
    assert.equal(text.trim().split('\n').length, 1, `${road}: one plain line: ${text}`);
    assert.doesNotMatch(text, ALARM, road);
  }
  assert.equal(await isUp(p1), true);
  assert.equal(w.events(), events, 'the others wrote nothing');
  assert.deepEqual(kept(w.data), files, 'the others left nothing in the data folder');
  assert.equal(logOf(w), log);
  for (let n = 0; n < 6; n++) assert.equal(await w.mint(p1, `after-${n}`), 201);
  assert.equal(await w.stop(first), 0);
  // With the first one gone the folder is free again, and its log is whole.
  const next = await w.serve([...w.base, '--verify-full'], p1);
  assert.equal(next.over(), false, w.handLog());
  assert.doesNotMatch(w.handLog(), ALARM);
  await w.stop(next);
});

test('a second one started while the first is still reading its log is told so, and the first comes up unharmed', async () => {
  const w = made('one-reading');
  const p1 = await freePort();
  const first = await w.serve(w.base, p1, { wait: false });
  // Held still as soon as it has the folder and before it takes its port: a long log, made long by a stop.
  await waitFor(() => { const there = fs.existsSync(path.join(w.data, 'running.json')) || fs.existsSync(path.join(w.data, 'cut0.db')); if (there) first.kill('SIGSTOP'); return there; }, { timeoutMs: 20000, everyMs: 1 });
  try {
    assert.equal(await isUp(p1).catch(() => false), false, 'caught before it took its port');
    for (const port of [p1, await freePort()]) {
      const second = await w.serve(w.base, port, { log: w.at('second.log'), wait: false });
      assert.equal(await endOf(second), 2, unlink(fs.readFileSync(w.at('second.log'), 'utf8')));
    }
    assert.match(fs.readFileSync(w.at('second.log'), 'utf8'), new RegExp(`cut0 is already starting on this data folder \\(process ${first.pid}\\)`));
  } finally { first.kill('SIGCONT'); }
  await waitFor(() => isUp(p1), { timeoutMs: 20000 });
  assert.equal(await w.mint(p1, 'after'), 201);
  assert.doesNotMatch(w.handLog(), ALARM);
});

test('fifty times two starts in the same instant: one runs, the other ends', async () => {
  const w = made('one-instant');
  const ports = [await freePort(), await freePort()];
  let wins = 0;
  for (let i = 0; i < 50; i++) {
    const two = await Promise.all(ports.map((p) => w.serve(w.base, p, { wait: false })));
    const settled = () => Promise.all(two.map(async (c, n) => (c.over() ? 'over' : await isUp(ports[n]) ? 'up' : null)));
    const now = await waitFor(async () => { const s = await settled(); return s.every(Boolean) && s; }, { timeoutMs: 30000, everyMs: 20 });
    assert.deepEqual([...now].sort(), ['over', 'up'], `round ${i}: ${w.handLog().split('\n').slice(-6).join('\n')}`);
    const up = two[now.indexOf('up')];
    if (up === two[0]) wins += 1;
    assert.equal(await two[now.indexOf('over')].ended, 2);
    // Half of them are stopped, half killed: the next round starts at once either way.
    await w.stop(up, i % 2 ? 'SIGKILL' : 'SIGTERM');
  }
  assert.doesNotMatch(w.handLog(), ALARM);
  console.log(`the first of the two won ${wins} of 50`);
});

test('fifty times two starts in the same instant inside one program: one runs, the other is refused', async () => {
  const dataDir = tmpDir('one-inside');
  closing.push(() => { for (const d of [dataDir, `${dataDir}-keys`]) fs.rmSync(d, { recursive: true, force: true }); });
  for (let i = 0; i < 50; i++) {
    const two = await Promise.allSettled([startTestDaemon('one', { dataDir }), startTestDaemon('one', { dataDir })]);
    const up = two.filter((r) => r.status === 'fulfilled');
    for (const r of up.slice(1)) await r.value.stop();
    assert.deepEqual(two.map((r) => r.status).sort(), ['fulfilled', 'rejected'], `round ${i}`);
    assert.equal(two.find((r) => r.status === 'rejected').reason.name, 'InUse');
    await up[0].value.stop();
  }
});

test('killed in the middle of writing, the next start comes up at once with every write that was answered', async () => {
  const w = made('one-killed');
  const port = await freePort();
  const answered = [];
  let n = 0;
  for (let round = 0; round < 5; round++) {
    const c = await w.serve(w.base, port);
    assert.equal(c.over(), false, w.handLog());
    let on = true;
    const writers = Array.from({ length: 4 }, async () => {
      while (on) { const lane = `lane-${n++}`; try { if (await w.mint(port, lane) === 201) answered.push(lane); } catch { return; } }
    });
    await sleep(250 + round * 60);
    c.kill('SIGKILL');
    on = false;
    await c.ended;
    await Promise.all(writers);
  }
  assert.ok(answered.length > 20, `${answered.length} writes answered`);
  const t0 = Date.now();
  const last = await w.serve(w.base, port);
  assert.equal(last.over(), false, w.handLog());
  assert.ok(Date.now() - t0 < 10000);
  const lanes = new Set(w.lanes());
  assert.deepEqual(answered.filter((l) => !lanes.has(l)), [], 'nothing that was answered is gone');
  assert.equal((await w.api(port)('GET', '/api/status')).body.chain.ok, true);
  assert.doesNotMatch(w.handLog(), ALARM);
  await w.stop(last);
});

// The lock is the system's on the folder itself, or, on a disk that has none, SQLite's on a file in it.
const HOLDER = `
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
const { holdFolder } = await import(${JSON.stringify(path.join(ROOT, 'src', 'folder-lock.mjs'))});
const h = await holdFolder(process.argv[2], { folderLocks: process.argv[3] === 'folder' });
h.say({ state: 'up', port: 4999 });
const left = spawn('/bin/sleep', ['60'], { detached: true, stdio: 'ignore' });
left.unref();
console.log(left.pid);
setInterval(() => {}, 1000);
`;
test('the hold is gone when its process is killed, while a program that one started still runs, with either kind of lock', async () => {
  const dir = tmpDir('one-kinds');
  closing.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'holder.mjs'), HOLDER);
  for (const kind of process.platform === 'darwin' ? ['folder', 'file'] : ['file']) {
    const data = path.join(dir, kind);
    fs.mkdirSync(data);
    const opts = { folderLocks: kind === 'folder' };
    const child = spawn(process.execPath, [path.join(dir, 'holder.mjs'), data, kind], { stdio: ['ignore', 'pipe', 'inherit'] });
    const ended = new Promise((resolve) => child.once('exit', resolve));
    const left = Number(await new Promise((resolve) => child.stdout.once('data', resolve)));
    closing.push(async () => { child.kill('SIGKILL'); await ended; });
    try {
      assert.deepEqual(await folderHolder(data, opts).then(({ pid, port, state }) => [pid, port, state]), [child.pid, 4999, 'up'], kind);
      await assert.rejects(holdFolder(data, opts), (e) => e.name === 'InUse' && e.who.port === 4999);
      child.kill('SIGKILL');
      await ended;
      assert.doesNotThrow(() => process.kill(left, 0), 'the program it started still runs');
      assert.equal(await folderHolder(data, opts), null, `${kind}: free at once`);
      const h = await holdFolder(data, opts);
      assert.equal(h.before.pid, child.pid, 'what the killed one left is told apart');
      h.release();
      assert.deepEqual(fs.readdirSync(data), kind === 'file' ? ['lock.db'] : [], 'a look and a hold leave nothing else');
    } finally { process.kill(left, 'SIGKILL'); }
  }
  // A whole cut0 with the second kind: the folder is refused to another, and free after a stop.
  const dataDir = path.join(dir, 'whole');
  const hold = { folderLocks: false };
  const one = await startTestDaemon('one-kinds', { dataDir, hold });
  await assert.rejects(startTestDaemon('one-kinds', { dataDir, hold }), { name: 'InUse' });
  await one.stop();
  await (await startTestDaemon('one-kinds', { dataDir, hold })).stop();
});

test('a data folder moved while cut0 runs on it is still held, by its new path too', async () => {
  const w = made('one-moved');
  const p1 = await freePort();
  const first = await w.serve(w.base, p1);
  const moved = w.at('moved data');
  fs.renameSync(w.data, moved);
  const second = await w.serve(['--data', moved, ...w.base.slice(2)], await freePort(), { log: w.at('second.log'), wait: false });
  assert.equal(await endOf(second), 2);
  assert.match(fs.readFileSync(w.at('second.log'), 'utf8'), new RegExp(`already running on this data folder, on port ${p1} `));
  await w.stop(first);
  const third = await w.serve(['--data', moved, ...w.base.slice(2)], p1);
  assert.equal(third.over(), false, w.handLog());
  await w.stop(third);
});

// A cut0 from before the hold: the same store, opened with no hold, and a port.
const OLD = `
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { openStore, DAEMON } from ${JSON.stringify(path.join(ROOT, 'src', 'store.mjs'))};
const [data, keys, port] = process.argv.slice(2);
const store = openStore(path.join(data, 'cut0.db'), { key: Buffer.from(fs.readFileSync(path.join(keys, 'log.key'), 'utf8').trim(), 'hex'), keyDir: keys });
store.mintToken(DAEMON, { lane: 'old-one', scopes: ['read'] });
http.createServer((q, r) => r.end()).listen(Number(port), '127.0.0.1', () => console.log('up'));
process.on('SIGTERM', () => { store.close(); process.exit(0); });
`;

test('a cut0 from before the hold is noticed at the start, and after it ended the folder is free', async () => {
  const w = made('one-older');
  const port = await freePort();
  await w.stop(await w.serve(w.base, port));
  const script = w.at('old.mjs');
  fs.writeFileSync(script, OLD);
  const oldPort = await freePort();
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    const old = spawn(process.execPath, [script, w.data, w.keys, String(oldPort)], { stdio: ['ignore', 'pipe', 'inherit'] });
    old.ended = new Promise((resolve) => old.once('exit', resolve));
    closing.push(async () => { if (old.exitCode === null && old.signalCode === null) { old.kill('SIGKILL'); await old.ended; } });
    await new Promise((resolve) => old.stdout.once('data', resolve));
    const second = await w.serve(w.base, port, { log: w.at('second.log'), wait: false });
    assert.equal(await endOf(second), 2);
    const said = fs.readFileSync(w.at('second.log'), 'utf8').trim().split('\n').pop();
    assert.match(said, new RegExp(`an older cut0 is already running on this data folder, on port ${oldPort} \\(process ${old.pid}\\)`, 'i'));
    old.kill(signal);
    await old.ended;
    const next = await w.serve(w.base, port);
    assert.equal(next.over(), false, `after ${signal}: ${w.handLog()}`);
    await w.stop(next);
  }
});

test('a cut0 from before the hold that is started later: each refuses a write of the other, says so, and the log stays whole', async () => {
  const w = made('one-later');
  const port = await freePort();
  const c = await w.serve(w.base, port);
  assert.equal(await w.mint(port, 'before'), 201);
  fs.writeFileSync(w.at('old.mjs'), OLD);
  const old = spawn(process.execPath, [w.at('old.mjs'), w.data, w.keys, String(await freePort())], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise((resolve) => old.once('exit', resolve));
  closing.push(async () => { old.kill('SIGKILL'); await ended; });
  await new Promise((resolve) => old.stdout.once('data', resolve));
  const r = await w.api(port)('POST', '/api/tokens', { lane: 'lost', scopes: ['read'] });
  assert.equal(r.status, 500);
  assert.match(r.body.line, /another program, perhaps an older cut0, wrote to this data folder .* so this was not saved\. Stop the other one/);
  old.kill('SIGTERM');
  await ended;
  assert.equal(await w.mint(port, 'after'), 201);
  await w.stop(c);
  assert.deepEqual(w.lanes().filter((l) => ['before', 'old-one', 'lost', 'after'].includes(l)), ['before', 'old-one', 'after']);
  const next = await w.serve([...w.base, '--verify-full'], port);
  assert.equal(next.over(), false, w.handLog());
  assert.doesNotMatch(w.handLog(), ALARM);
  await w.stop(next);
});

test('what holds the folder is said in a file only its owner can read, never by the port, and is taken away at a stop', async () => {
  const w = made('one-note');
  const port = await freePort();
  const c = await w.serve(w.base, port);
  const file = path.join(w.data, 'running.json');
  const note = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual([note.pid, note.port, note.state], [c.pid, port, 'up']);
  const text = JSON.stringify(note);
  for (const f of [path.join(w.data, 'lead.token'), path.join(w.keys, 'log.key'), path.join(w.keys, 'session')]) assert.ok(!text.includes(fs.readFileSync(f, 'utf8').trim()));
  // Nothing on the port says which folder or process this is to a caller with no token and no session.
  for (const p of ['/', '/api/status', '/api/session/status', '/api/board/doctor', '/running.json', '/api/read?uri=cut0://projects']) {
    const r = await request(`http://127.0.0.1:${port}${p}`, { headers: { host: `localhost:${port}`, origin: 'http://elsewhere.test', 'sec-fetch-site': 'cross-site' } });
    assert.ok(!r.text.includes(w.data) && !r.text.includes(String(c.pid)), p);
  }
  await w.stop(c);
  assert.equal(fs.existsSync(file), false);
});

test('another program that writes to the log itself asks for the same hold', async () => {
  const w = made('one-writers');
  const port = await freePort();
  const c = await w.serve(w.base, port);
  const before = w.events();
  const run = () => new Promise((resolve) => { const p = spawn(process.execPath, [path.join(ROOT, 'test', 'fixtures', 'log-writer.mjs'), w.data, w.keys, 'made-up'], { env: w.env, stdio: ['ignore', 'pipe', 'pipe'] }); let text = ''; p.stdout.on('data', (x) => { text += x; }); p.stderr.on('data', (x) => { text += x; }); p.once('exit', (code) => resolve({ code, text })); });
  const r = await run();
  assert.equal(r.code, 2, r.text);
  assert.match(r.text, /already running on this data folder/);
  assert.equal(w.events(), before);
  await w.stop(c);
  const alone = await run();
  assert.deepEqual([alone.code, alone.text.trim()], [0, '6 suggestions recorded'], 'with no cut0 on the folder it writes');
  assert.equal(w.events(), before + 7);
});

// A program on a port that says it is a cut0, and keeps what it was sent.
async function pretender(port) {
  const heard = [];
  const server = http.createServer((q, r) => { heard.push(`${q.method} ${q.url} ${q.headers.authorization ? 'with a key' : 'no key'}`); r.writeHead(q.url === '/api/status' && !q.headers.authorization ? 401 : 200, { 'content-type': 'application/json', 'www-authenticate': 'Bearer realm="cut0"' }); r.end('{"ok":true}'); });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  closing.push(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  return heard;
}

test('cut0 restore and cut0 lost-key are refused beside a running cut0, and they and cut0 serve give no key to a program on its port', async () => {
  const w = made('one-commands');
  const port = await freePort();
  const c = await w.serve(w.base, port);
  assert.equal((await w.cut0(['backup', '--data', w.data, '--keys', w.keys])).code, 0);
  const name = fs.readdirSync(path.join(w.data, 'backups'))[0];
  const own = ['--data', w.data, '--keys', w.keys];
  assert.equal(await w.mint(port, 'later'), 201);
  const [events, files] = [w.events(), kept(w.data)];
  for (const args of [['restore', name, ...own, '--replace'], ['lost-key', ...own, '--start-new-chain']]) {
    const r = await w.cut0(args);
    assert.equal(r.code, 2, r.all);
    assert.equal(r.all.trim().split('\n').length, 1, `one plain line: ${r.all}`);
    assert.match(r.all, new RegExp(`^cut0 is already running on this data folder, on port ${port} \\(process ${c.pid}\\): .*\\. Nothing was changed\\. Stop it first: .*\\. Then run this again\\.$`, 'm'));
  }
  assert.equal(w.events(), events);
  assert.deepEqual(kept(w.data), files);
  assert.equal(await w.mint(port, 'goes-on'), 201);
  await w.stop(c);
  // Another program has taken its port since: it is never asked, and never gets the lead key.
  const heard = await pretender(port);
  for (const args of [['lost-key', ...own, '--start-new-chain'], ['restore', name, ...own, '--replace']]) {
    const r = await w.cut0(args);
    assert.equal(r.code, 0, r.all);
  }
  assert.deepEqual(heard, [], 'the two commands asked it nothing');
  const next = await w.cut0(['serve', '--port', String(port), ...w.base]);
  assert.equal(next.code, 2, next.all);
  assert.match(next.all, /another data folder/);
  assert.ok(heard.length > 0 && heard.every((h) => h === 'GET /api/status no key'), heard.join());
});

test('no cut0 starts while cut0 restore or cut0 lost-key is at work, and a service waits for them', async () => {
  const w = made('one-at-work');
  const port = await freePort();
  let c = await w.serve(w.base, port);
  assert.equal((await w.cut0(['backup', '--data', w.data, '--keys', w.keys])).code, 0);
  assert.equal(await w.mint(port, 'later'), 201);
  await w.stop(c);
  const backup = path.join(w.data, 'backups', fs.readdirSync(path.join(w.data, 'backups'))[0]);
  const started = [];
  const start = () => { const r = spawnSync(process.execPath, [CLI, 'serve', '--port', String(port), ...w.base], { env: w.env, encoding: 'utf8', timeout: 20000 }); started.push([r.status, unlink(r.stdout + r.stderr)]); };
  // Started at every step of the restore that changes something, and just before lost-key is through.
  const steps = [];
  const r = await restore({ dataDir: w.data, given: w.keys, root: w.at('home/Library/Application Support/cut0'), backup, replace: true, onStep: (s) => { steps.push(s); start(); } });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(steps.includes('keys') && steps.includes('aside') && steps.includes('in place') && steps.includes('done'), steps.join());
  fs.renameSync(w.keys, w.at('lost keys'));
  const l = await lostKey({ dataDir: w.data, given: w.keys, root: w.at('home/Library/Application Support/cut0'), start: true, now: () => { start(); return new Date(); } });
  assert.equal(l.code, 0, l.lines.join('\n'));
  assert.equal(started.length, steps.length + 1);
  for (const [i, [code, text]] of started.entries()) {
    const what = i < steps.length ? 'cut0 restore' : 'cut0 lost-key';
    assert.equal(code, 2, `${steps[i] ?? what}: ${text}`);
    assert.match(text, new RegExp(`^${what} is at work on this data folder \\(process ${process.pid}\\)\\. Run this again when it has ended\\.\\n$`), steps[i] ?? what);
  }
  assert.equal(await folderHolder(w.data), null, 'both let go');
  // The one launchd starts meanwhile waits, and comes up by itself.
  const hold = await holdFolder(w.data, { what: 'cut0 restore' });
  c = await w.serve(w.base, port, { wait: false, more: { CUT0_SERVICE: '1' } });
  try { await waitFor(() => /cut0 waits to start: cut0 restore is at work/.test(w.handLog()), { timeoutMs: 20000 }); } finally { hold.release(); }
  await waitFor(() => isUp(port), { timeoutMs: 30000 });
  assert.equal(await w.mint(port, 'after'), 201);
  await w.stop(c);
  assert.deepEqual(w.lanes().filter((x) => ['later', 'after'].includes(x)), ['after']);
});

test('one folder under two spellings of its name is one folder: the second cut0 is refused before it makes a key folder', async () => {
  const w = made('one-spelling');
  const [one, two] = ['donn\u00e9es', 'donne\u0301es'].map((n) => w.at(n));
  fs.mkdirSync(one);
  if (!fs.existsSync(two)) return; // a disk that tells the two apart has two folders
  const root = w.at('home/Library/Application Support/cut0');
  const port = await freePort();
  // With no --keys each spelling has a key folder of its own: what is held is the folder.
  const c = await w.serve(['--data', one, '--claude-projects', w.at('chats')], port);
  assert.equal(c.over(), false, w.handLog());
  const folders = () => fs.readdirSync(root).filter((f) => f !== MAC_FOLDER);
  const had = folders();
  assert.equal(had.length, 1);
  for (const name of [two, two.toUpperCase()]) {
    const second = await w.serve(['--data', name, '--claude-projects', w.at('chats')], await freePort(), { log: w.at('second.log'), wait: false });
    const code = await endOf(second);
    const text = unlink(fs.readFileSync(w.at('second.log'), 'utf8'));
    assert.equal(code, 2, text);
    assert.match(text, new RegExp(`already running on this data folder, on port ${port} \\(process ${c.pid}\\)`));
  }
  assert.deepEqual(folders(), had);
  await w.stop(c);
});

test('one key folder named for two data folders: the second is refused in plain words, also to restore and lost-key, and the first goes on', async () => {
  const w = made('one-keys');
  const port = await freePort();
  let c = await w.serve(w.base, port);
  assert.equal((await w.cut0(['backup', '--data', w.data, '--keys', w.keys])).code, 0);
  await w.stop(c);
  fs.cpSync(w.data, w.at('a copy'), { recursive: true });
  c = await w.serve(w.base, port);
  assert.equal(await w.mint(port, 'first-goes-on'), 201);
  const head = fs.readFileSync(path.join(w.keys, 'head.json'), 'utf8');
  const copy = fs.readFileSync(path.join(w.at('a copy'), 'cut0.db'));
  const on = (data) => ['--data', w.at(data), '--keys', w.keys];
  const name = fs.readdirSync(path.join(w.data, 'backups'))[0];
  const who = `cut0 is already running with this key folder, on port ${port} \\(process ${c.pid}\\): `;
  const other = String(await freePort());
  for (const [args, then] of [
    [['serve', '--port', other, ...on('a copy'), '--claude-projects', w.at('chats')], 'A key folder is for one data folder at a time'],
    [['serve', '--port', other, ...on('a copy'), '--claude-projects', w.at('chats'), '--accept-log'], 'A key folder is for one data folder at a time'],
    [['serve', '--port', other, ...on('an empty one'), '--claude-projects', w.at('chats'), '--accept-log'], 'A key folder is for one data folder at a time'],
    [['restore', name, ...on('a copy'), '--backups', path.join(w.data, 'backups'), '--replace'], 'Stop it first'],
    [['lost-key', ...on('a copy'), '--start-new-chain'], 'Stop it first'],
  ]) {
    const r = await w.cut0(args);
    assert.equal(r.code, 2, `${args[0]}: ${r.all}`);
    assert.match(r.all, new RegExp(`^${who}.*\\. Nothing was changed\\. ${then}`), args[0]);
    assert.equal(r.all.trim().split('\n').length, 1, r.all);
    assert.doesNotMatch(r.all, /cut off|changed outside/);
  }
  assert.equal(fs.readFileSync(path.join(w.keys, 'head.json'), 'utf8'), head, 'the head is still the first one\'s');
  assert.deepEqual(fs.readFileSync(path.join(w.at('a copy'), 'cut0.db')), copy);
  assert.equal(fs.existsSync(path.join(w.at('a copy'), 'running.json')), false);
  assert.equal(await w.mint(port, 'first-still'), 201);
  await w.stop(c);
  assert.equal(fs.existsSync(path.join(w.keys, 'running.json')), false);
  c = await w.serve(w.base, port);
  assert.equal(c.over(), false, w.handLog());
  assert.doesNotMatch(w.handLog(), ALARM);
  await w.stop(c);
  // A key folder inside the data folder, or the data folder itself, is still said to be that.
  fs.mkdirSync(w.at('new/keys'), { recursive: true });
  for (const keys of [w.at('new'), w.at('new/keys')]) {
    const r = await w.cut0(['serve', '--port', other, '--data', w.at('new'), '--keys', keys, '--claude-projects', w.at('chats')]);
    assert.equal(r.code, 2, r.all);
    assert.match(r.all, /outside/);
  }
});

test('both folders are held from before anything is looked at until the log is closed', async () => {
  const w = made('one-whole');
  const port = await freePort();
  const start = (args = w.base) => { const r = spawnSync(process.execPath, [CLI, 'serve', '--port', String(port), ...args], { env: w.env, encoding: 'utf8', timeout: 20000 }); return [r.status, unlink(r.stdout + r.stderr)]; };
  const d = await startTestDaemon('one', { dataDir: w.data, keyDir: w.keys, port });
  // The start that is refused does not even set the modes of the key folder right.
  fs.chmodSync(w.keys, 0o750);
  assert.equal(start()[0], 2);
  assert.equal(start(['--data', w.at('another'), ...w.base.slice(2)])[0], 2);
  assert.equal(fs.statSync(w.keys).mode & 0o777, 0o750);
  fs.chmodSync(w.keys, 0o700);
  // The checkpoint is written as the log closes: until then no other start gets in.
  const said = [];
  const close = d.store.close;
  d.store.close = () => { said.push(start()); close.call(d.store); said.push(start()); };
  await d.stop();
  assert.equal(said.length, 2);
  for (const [code, text] of said) { assert.equal(code, 2, text); assert.match(text, /still stopping on this data folder/); }
  assert.equal(await folderHolder(w.data), null);
  assert.equal(await folderHolder(w.keys), null);
});

test('cut0 demo holds its data folder from when it was found empty, and hands the hold to the cut0 it starts', async () => {
  const w = made('one-demo');
  const port = await freePort();
  const data = w.at('a demo');
  let seen = null;
  const made1 = createDemo({
    port, dataDir: data, which: async () => '/made/up',
    begin: () => { const r = spawnSync(process.execPath, [CLI, 'serve', '--port', String(port), '--data', data, '--keys', w.keys, '--claude-projects', w.at('chats')], { env: w.env, encoding: 'utf8', timeout: 20000 }); seen = [r.status, unlink(r.stdout + r.stderr)]; throw new Error('far enough'); },
  });
  await assert.rejects(made1, /far enough/);
  assert.equal(seen[0], 2, seen[1]);
  assert.match(seen[1], /^cut0 demo is at work on this data folder/);
  assert.equal(await folderHolder(data), null, 'let go when the demo could not be made');
  assert.deepEqual(fs.readdirSync(data), []);
  const held = await holdFolder(data, { what: 'cut0 demo' });
  const d = await startTestDaemon('one', { dataDir: data, held });
  try {
    const who = await folderHolder(data);
    assert.deepEqual([who.pid, who.port, who.state, who.what], [process.pid, d.port, 'up', null]);
  } finally { await d.stop(); }
  assert.equal(await folderHolder(data), null);
});
