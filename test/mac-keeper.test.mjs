// What keeps cut0 on for the Mac app (mac/keeper.mjs): it starts one for a new person in the Mac's own
// place for what an app keeps, joins one that runs already and never starts a second, starts it again
// after a crash and not after a stop, waits for a port another program has, asks before it starts one a
// person started by hand from a clone, and stops its own when the app is gone. Every cut0 here is the
// real command, from a copy laid out as in the app, in a made-up home and on free ports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpDir, waitFor } from './helpers.mjs';
import { CLONE, ENGINE, alive, copies, link, person } from './mac-person.mjs';
import { freePort, isUp, sleep } from './service-made.mjs';
import { asking, createKeeper, shortPath, whyLine, builtName, bringTools, roomFor } from '../mac/keeper.mjs';
import { holdFolder } from '../src/folder-lock.mjs';
import { usualData } from '../src/usual-data.mjs';

test('a new person gets a cut0 in the place for app data, and it stops when the app is gone, however it went', async () => {
  const p = person('new');
  const port = await freePort();
  const a = p.app(port);
  const s = await a.is('up');
  assert.equal(s.ours, true);
  assert.equal(s.port, port);
  assert.equal(await isUp(port), true);
  assert.equal(link(s), String(port), 'the link the window opens is there');
  assert.equal(path.dirname(s.keys), p.library, 'the keys are beside the data, not in it');
  assert.equal(fs.existsSync(path.join(p.data, 'cut0.db')), true);
  assert.equal(fs.existsSync(path.join(ENGINE, '..', 'cut0-data')), false, 'nothing is kept in the app');
  assert.deepEqual(fs.readdirSync(path.join(p.home, 'Library', 'Application Support')), ['cut0']);
  const { pid } = p.note();
  assert.equal(await a.quit(), 0);
  assert.equal(alive(pid), false, 'the app waits until cut0 has ended');
  assert.match(p.log(), /cut0 stopped\./);
  // Opened again: the same data and the same port, so that chats connected to it still reach it.
  const b = p.app(await freePort());
  const again = await b.is('up');
  assert.deepEqual([again.port, again.keys, again.ours], [port, s.keys, true]);
  // The app is killed, with no word to anybody.
  const its = p.note().pid;
  b.child.kill('SIGKILL');
  await waitFor(() => !alive(its), { timeoutMs: 30000 });
  assert.equal(p.note(), null, 'it stopped as it does when asked');
});

test('a cut0 that runs already is joined, however it was started, and is not stopped or replaced', async () => {
  const p = person('joins');
  const port = await freePort();
  const first = p.byHand(port, ['--data', path.join(p.home, 'elsewhere')]);
  // It holds its key folder from its first moments, where the app looks: one that is still starting is waited for.
  const keyed = () => fs.existsSync(p.library) && fs.readdirSync(p.library).some((d) => p.note(path.join(p.library, d)));
  await waitFor(keyed, { timeoutMs: 60000, everyMs: 5 });
  const a = p.app(await freePort());
  const s = await a.is('up');
  assert.deepEqual([s.ours, s.port, link(s)], [false, port, String(port)]);
  assert.equal(fs.existsSync(p.data), false, 'no second one was made');
  // A second app beside it joins the same one.
  const b = p.app(await freePort());
  assert.deepEqual(await b.is('up'), s);
  assert.equal(await b.quit(), 0);
  assert.equal(first.exitCode, null, 'it goes on when the app quits');
  // Whoever started it stops it: the app says so and starts none in its place.
  first.kill('SIGTERM');
  await first.ended;
  const off = await a.is('off');
  assert.equal(off.line, 'Your cut0 was stopped outside this app.');
  await sleep(3000);
  assert.equal(p.note(path.join(p.home, 'elsewhere')), null);
  // Started again by hand, it is joined again.
  const second = p.byHand(port, ['--data', path.join(p.home, 'elsewhere')]);
  await a.is('up');
  assert.equal(await a.quit(), 0);
  assert.equal(second.exitCode, null);
});

test('one that has taken its key folder and written nothing in it yet is waited for', async () => {
  const p = person('first-moment');
  const port = await freePort();
  const keys = path.join(p.library, 'elsewhere-12345678');
  fs.mkdirSync(keys, { recursive: true });
  const hold = await holdFolder(keys, { keys: true });
  hold.say({});
  const a = p.app(port);
  assert.deepEqual(await a.is('waiting'), { state: 'waiting', line: 'cut0 is starting.' });
  await sleep(1000);
  assert.equal(a.said.some((x) => ['starting', 'off'].includes(x.state)), false);
  hold.release();
  // It ended before it was one: a new person's start, and nothing is asked.
  assert.equal((await a.is('up')).ours, true);
  assert.equal(await a.quit(), 0);
});

test('one with a key folder of its own is joined on the usual port', async () => {
  const p = person('own-keys');
  const port = await freePort();
  const first = p.byHand(port, ['--data', path.join(p.home, 'elsewhere'), '--keys', path.join(p.home, 'my keys')]);
  await waitFor(() => isUp(port), { timeoutMs: 60000 });
  const a = p.app(port);
  const s = await a.is('up');
  assert.deepEqual([s.ours, s.port, fs.realpathSync(s.keys)], [false, port, fs.realpathSync(path.join(p.home, 'my keys'))]);
  assert.equal(await a.quit(), 0);
  assert.equal(first.exitCode, null);
  assert.equal(fs.existsSync(p.data), false);
});

test('one that has only just taken the data is waited for, and one on the data with keys elsewhere is joined', async () => {
  const p = person('close');
  const port = await freePort();
  // It has the data folder and not yet its key folder, where the app looks first. For a new person too.
  for (const when of ['new', 'used']) {
    fs.mkdirSync(p.data, { recursive: true });
    const hold = await holdFolder(p.data);
    hold.say({});
    const a = p.app(port);
    assert.deepEqual(await a.is('waiting'), { state: 'waiting', line: 'cut0 is starting.' }, when);
    await sleep(1000);
    assert.equal(a.said.some((x) => ['starting', 'off'].includes(x.state)), false, `${when}: none is started beside it`);
    hold.release();
    await a.is('up');
    assert.equal(await a.quit(), 0);
  }
  const keys = path.join(p.library, fs.readdirSync(p.library).find((d) => fs.existsSync(path.join(p.library, d, 'log.key'))));
  const mine = path.join(p.home, 'my keys');
  fs.cpSync(keys, mine, { recursive: true });
  const other = await freePort();
  const first = p.byHand(other, ['--data', p.data, '--keys', mine]);
  await waitFor(() => isUp(other), { timeoutMs: 60000 });
  const a = p.app(port);
  const s = await a.is('up');
  assert.deepEqual([s.ours, s.port, fs.realpathSync(s.keys)], [false, other, fs.realpathSync(mine)]);
  assert.equal(await a.quit(), 0);
  assert.equal(first.exitCode, null);
});

test('a cut0 on other data that took the port a moment before is joined, not waited out', async () => {
  const p = person('port-cut0');
  const port = await freePort();
  const a = p.app(port);
  await a.is('up');
  await a.quit();
  // Where the app does not look: its keys are elsewhere, and its port is not the usual one.
  const first = p.byHand(port, ['--data', path.join(p.home, 'elsewhere'), '--keys', path.join(p.home, 'my keys')]);
  await waitFor(() => isUp(port), { timeoutMs: 60000 });
  const b = p.app(await freePort());
  const s = await b.is('up');
  assert.deepEqual([s.ours, s.port], [false, port]);
  assert.equal(b.said.some((x) => /is using port/.test(x.line)), false);
  assert.equal(p.note(), null, 'the one the app had begun is gone');
  assert.equal(await b.quit(), 0);
  assert.equal(first.exitCode, null);
});

test('one that cannot be opened is named as what it is, and cut0 goes on by itself when it has gone', async () => {
  const said = [];
  let there = { do: 'shut', port: 4940 };
  const k = createKeeper({ say: (x) => said.push(x), look: async () => there, restMs: 20, everyMs: 20 });
  await waitFor(() => said.length > 1);
  assert.deepEqual(said.at(-1), { state: 'waiting', line: 'Another cut0 is running that this app cannot open. Quit it and cut0 starts.', you: true });
  there = { do: 'wait', line: 'cut0 is stopping.' };
  await waitFor(() => said.at(-1).line === 'cut0 is stopping.');
  await k.stop();
  assert.equal(whyLine('cut0 is already running on this data folder, on port 4940 (process 12): /Made/up/data. Nothing was changed.'), said[1].line);
});

test('a person with a cut0 that does not run is asked, and it keeps its place and its port', async () => {
  const p = person('asked');
  const port = await freePort();
  const data = path.join(p.home, 'elsewhere');
  const first = p.byHand(port, ['--data', data]);
  await waitFor(() => isUp(port), { timeoutMs: 60000 });
  first.kill('SIGTERM');
  await first.ended;
  const a = p.app(await freePort());
  const off = await a.is('off');
  assert.equal(off.act, 'Start cut0');
  assert.deepEqual([off.line, off.more], Object.values(asking(fs.realpathSync(CLONE), p.home)));
  assert.deepEqual(asking('/made/up/code/cut0', '/made/up'), { line: 'Your cut0 is off. Start it in this app?', more: ['Your films stay where they are. An older cut0 may not open them afterwards.', 'Last started from ~/code/cut0'] });
  assert.equal(shortPath('/made/up/one folder/another folder/a third folder/code/cut0', '/made/up'), '~/\u2026/another folder/a third folder/code/cut0');
  assert.equal(shortPath('/Volumes/Disk/one folder/another folder/a third folder/cut0', '/made/up'), '/Volumes/\u2026/another folder/a third folder/cut0');
  await sleep(2500);
  assert.equal(p.note(data), null, 'nothing starts before the yes');
  a.say('start');
  const s = await a.is('up');
  assert.deepEqual([s.ours, s.port], [true, port]);
  assert.ok(p.note(data));
  assert.equal(fs.existsSync(p.data), false, 'nothing was moved or begun elsewhere');
  await a.quit();
  // From then on it is this app's.
  const b = p.app(await freePort());
  assert.equal((await b.is('up')).port, port);
  assert.equal(b.said.some((x) => x.state === 'off'), false);
  await b.quit();
});

test('cut0 that ends by itself is started again; one that was stopped is not, until the person says so', async () => {
  const p = person('crash');
  const port = await freePort();
  const a = p.app(port);
  await a.is('up');
  const one = p.note().pid;
  process.kill(one, 'SIGKILL');
  await a.is('starting', (x) => /Starting it again/.test(x.line));
  await a.is('up');
  const two = p.note().pid;
  assert.notEqual(two, one);
  assert.equal(await isUp(port), true);
  process.kill(two, 'SIGTERM');
  const off = await a.is('off');
  assert.deepEqual(off, { state: 'off', line: 'cut0 was stopped.', act: 'Start cut0' });
  await sleep(2500);
  assert.equal(await isUp(port), false);
  a.say('start');
  await a.is('up');
  await a.quit();
});

test('cut0 that ends right after each start is not tried for ever', async () => {
  const p = person('again');
  const a = p.app(await freePort());
  await a.is('up');
  for (let n = 0; n < 8 && a.now().state !== 'off'; n++) {
    const s = await waitFor(() => (['up', 'off'].includes(a.now().state) ? a.now() : null), { timeoutMs: 60000, everyMs: 10 });
    if (s.state === 'off') break;
    const { pid } = p.note();
    process.kill(pid, 'SIGKILL');
    await waitFor(() => a.now().state !== 'up', { timeoutMs: 30000, everyMs: 10 });
  }
  const off = { state: 'off', line: 'cut0 keeps stopping right after it starts.', more: ['It gave no reason.'] };
  assert.deepEqual(a.now(), { ...off, act: 'Show the log', does: 'log', file: path.join(p.data, 'daemon.log') });
  assert.match(p.log(), /it ended 5 times in a row just after it started/);
  a.say('shown');
  assert.deepEqual(await a.is('off', (x) => !x.does), { ...off, act: 'Start cut0' });
  a.say('start');
  await a.is('up');
  await a.quit();
});

test('with its port taken by another program it says so and waits, and starts when the port is free', async () => {
  const p = person('port');
  const port = await freePort();
  const a = p.app(port);
  await a.is('up');
  await a.quit();
  const other = http.createServer((_q, r) => r.end('another program'));
  await new Promise((r) => other.listen(port, '127.0.0.1', r));
  const b = p.app(port);
  const w = await b.is('waiting', (x) => /is using port/.test(x.line));
  assert.deepEqual(w, { state: 'waiting', line: `node is using port ${port}, which cut0 needs. Quit node and cut0 starts.`, you: true });
  await new Promise((r) => { other.closeAllConnections(); other.close(r); });
  assert.equal((await b.is('up')).port, port);
  await b.quit();
});

test('for a new person the first free port is taken, and kept from then on', async () => {
  const p = person('next-port');
  let other;
  let port;
  for (;;) {
    port = await freePort();
    if (await isUp(port + 1).catch(() => false)) continue;
    other = http.createServer((_q, r) => r.end('another program'));
    await new Promise((r) => other.listen(port, '127.0.0.1', r));
    break;
  }
  const a = p.app(port);
  const s = await a.is('up');
  assert.ok(s.port > port && s.port <= port + 50, String(s.port));
  await a.quit();
  await new Promise((r) => { other.closeAllConnections(); other.close(r); });
  const b = p.app(port);
  assert.equal((await b.is('up')).port, s.port, 'a chat connected to it finds it there again');
  await b.quit();
});

test('a Mac that slept: cut0 goes on where it was, and nothing is started again', async () => {
  const p = person('sleeps');
  const port = await freePort();
  const a = p.app(port);
  await a.is('up');
  const { pid } = p.note();
  // What sleep is to a program: it stands still, and the clock goes on.
  for (const x of [a.child.pid, pid]) process.kill(x, 'SIGSTOP');
  await sleep(6000);
  for (const x of [pid, a.child.pid]) process.kill(x, 'SIGCONT');
  a.say('look');
  await sleep(2500);
  assert.equal(p.note().pid, pid);
  assert.equal(a.now().state, 'up');
  assert.equal(await isUp(port), true);
  await a.quit();
});

test('data on a disk that is not connected is waited for, and no empty film is begun in its place', async () => {
  const p = person('disk');
  const keys = path.join(p.library, 'a'.repeat(16));
  fs.mkdirSync(keys, { recursive: true });
  fs.writeFileSync(path.join(keys, 'data-folder.json'), JSON.stringify({ v: 1, data: '/Volumes/No Such Disk 4940/films', clone: path.join(copies, 'gone'), time: '2026-01-01T00:00:00.000Z' }), { mode: 0o600 });
  const a = p.app(await freePort());
  const off = await a.is('off');
  assert.equal(off.line, 'Your films are on No Such Disk 4940, which is not connected. Connect it and cut0 starts.');
  assert.equal(off.act, undefined);
  await a.quit();
  assert.equal(fs.existsSync(p.data), false);
});

test('where an older cut0 was used that did not note its data, a new one is begun only when asked for', async () => {
  const p = person('older');
  const keys = path.join(p.library, 'b'.repeat(16));
  fs.mkdirSync(keys, { recursive: true });
  fs.writeFileSync(path.join(keys, 'board-link'), 'http://localhost:4949/#code=made-up\n', { mode: 0o600 });
  const port = await freePort();
  const a = p.app(port);
  const off = await a.is('off');
  assert.match(off.line, /^cut0 was used on this Mac before, but this app cannot see where its films are\./);
  assert.equal(off.act, 'Start fresh');
  await sleep(2500);
  assert.equal(fs.existsSync(p.data), false);
  a.say('start');
  assert.equal((await a.is('up')).port, port);
  await a.quit();
  const b = p.app(port);
  await b.is('up');
  assert.equal(b.said.some((x) => x.state === 'off'), false, 'asked once');
  await b.quit();
});

test('the tools the app brings are put where cut0 looks first, and its own programs come before the Mac\'s', async () => {
  const p = person('tools');
  const tools = path.join(path.dirname(p.home), 'tools');
  fs.mkdirSync(tools);
  for (const n of ['cut0-extract', 'cut0-voice', 'cut0-listen']) fs.writeFileSync(path.join(tools, builtName(n)), `made-up ${n}`);
  bringTools(tools, p.home);
  for (const n of ['cut0-extract', 'cut0-voice', 'cut0-listen']) {
    const f = path.join(p.home, 'bin', builtName(n));
    assert.equal(fs.readFileSync(f, 'utf8'), `made-up ${n}`);
    assert.equal(fs.statSync(f).mode & 0o777, 0o700);
  }
  // One that is there is left as it is.
  fs.writeFileSync(path.join(p.home, 'bin', builtName('cut0-extract')), 'mine');
  bringTools(tools, p.home);
  assert.equal(fs.readFileSync(path.join(p.home, 'bin', builtName('cut0-extract')), 'utf8'), 'mine');
});

test('a clone keeps its data beside it and the app in the place for app data', () => {
  assert.equal(usualData('/Applications/cut0.app/Contents/Resources/engine', '/Made/up'), '/Made/up/Library/Application Support/cut0/data');
  assert.equal(usualData('/Made/up/code/cut0', '/Made/up'), '/Made/up/code/cut0-data');
});

test('why cut0 is not on is said in plain words, with no command for a terminal', () => {
  const lines = [
    whyLine('port 4756 is taken by another program.', { port: 4756 }),
    whyLine('The disk /Made/up is on is full. Free some space, then run this again.'),
    whyLine('this log was written to by a newer cut0. Nothing was changed. Update this clone (git pull) and start cut0 again.'),
    whyLine('cut0 is already starting on this data folder (process 12): /Made/up/data. Nothing was changed.'),
    whyLine('it ended 5 times in a row just after it started, each time without saying why.'),
    whyLine('the log key /Made/up/keys/log.key is not a 32-byte key. Put it back from your copy of the key folder. Then run this again.'),
  ];
  for (const l of lines) assert.doesNotMatch(l, /zsh|node bin|git pull|run this again|--\w/, l);
  assert.equal(lines.at(-1), 'cut0 did not start: the log key /Made/up/keys/log.key is not a 32-byte key.');
});

test('with-app.mjs ignores worker thread stdin EOF and still stops on main stdin close', async () => {
  const { spawn } = await import('node:child_process');
  const script = `
    import { Worker } from 'node:worker_threads';
    let gotTerm = false;
    process.on('SIGTERM', () => { gotTerm = true; console.log('TERM'); process.exit(0); });
    const w = new Worker('setTimeout(() => process.exit(0), 50)', { eval: true });
    w.on('exit', () => setTimeout(() => { console.log(gotTerm ? 'FAIL' : 'ALIVE'); }, 100));
    setTimeout(() => { console.log('TIMEOUT'); process.exit(1); }, 5000);
  `;
  const c = spawn(process.execPath, ['--import', path.join(ENGINE, 'mac', 'with-app.mjs'), '--input-type=module', '-e', script], { stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  c.stdout.setEncoding('utf8');
  c.stdout.on('data', (d) => { out += d; });
  await waitFor(() => out.includes('ALIVE'), { timeoutMs: 5000, everyMs: 25 });
  assert.equal(out.includes('TERM'), false, 'worker exit must not SIGTERM parent');
  c.stdin.end();
  const code = await new Promise((r) => c.once('exit', (code2) => r(code2)));
  assert.equal(code, 0);
  assert.equal(out.includes('TERM'), true, 'closing main stdin must SIGTERM parent');
});

test('keeper surfaces live background status from running.json and clears it when idle', async () => {
  const dir = tmpDir('keeper-status-data');
  const keys = tmpDir('keeper-status-keys');
  const hold = await holdFolder(dir);
  hold.say({ state: 'up', port: 4950, status: 'Reading footage (3 left)' });
  const said = [];
  const k = createKeeper({
    say: (x) => said.push(x),
    look: async () => ({ do: 'join', pid: process.pid, port: 4950, keys, data: dir }),
    restMs: 30, everyMs: 20,
  });
  try {
    await waitFor(() => said.some((x) => x.state === 'up' && x.status === 'Reading footage (3 left)'), { timeoutMs: 5000, everyMs: 20 });
    hold.say({ state: 'up', port: 4950, status: '1 agent running' });
    await waitFor(() => said.some((x) => x.state === 'up' && x.status === '1 agent running'), { timeoutMs: 5000, everyMs: 20 });
    hold.say({ state: 'up', port: 4950, status: null });
    await waitFor(() => said.at(-1)?.state === 'up' && said.at(-1)?.status === undefined, { timeoutMs: 5000, everyMs: 20 });
  } finally {
    await k.stop();
    hold.release();
  }
});

test('daemon liveStatus writes queued and running ingest jobs into folder lock and clears when done', async () => {
  const { startDaemon } = await import('../src/daemon.mjs');
  const { DAEMON } = await import('../src/store.mjs');
  const { folderHolder } = await import('../src/folder-lock.mjs');
  const dataDir = tmpDir('daemon-status-data');
  const keyDir = tmpDir('daemon-status-keys');
  const d = await startDaemon({
    dataDir, keyDir, port: 0, quiet: true, backup: false, readerMs: null,
    fcpWatch: false, fcpBases: false, claudeCode: false, workFolders: false,
    statusMs: 40,
  });
  try {
    await d.ingest.stop();
    d.store.createProject(DAEMON, { id: 'p1', title: 'Status Film' });
    const j1 = d.store.enqueueJob({ project: 'p1', kind: 'probe', ref: 'a0000000000000001' });
    const j2 = d.store.enqueueJob({ project: 'p1', kind: 'probe', ref: 'a0000000000000002' });
    await waitFor(async () => (await folderHolder(dataDir))?.status === 'Reading footage (2 left)', { timeoutMs: 5000, everyMs: 25 });
    d.store.db.prepare("UPDATE jobs SET status = 'done' WHERE id IN (?, ?)").run(j1.id, j2.id);
    await waitFor(async () => (await folderHolder(dataDir))?.status === null, { timeoutMs: 5000, everyMs: 25 });
  } finally {
    await d.stop();
  }
});

test('keeper does not offer last-good-copy restore when log.key is missing on a healthy database', async () => {
  const { EventEmitter } = await import('node:events');
  const data = tmpDir('keeper-missing-key-data');
  const keys = tmpDir('keeper-missing-key-keys');
  let backCalls = 0;
  const said = [];
  const k = createKeeper({
    say: (x) => said.push(x),
    look: async () => ({ do: 'start', fresh: false, port: 4951, data, args: ['--keys', keys] }),
    back: async () => { backCalls += 1; return { name: 'cut0-20260101-000000.db' }; },
    serve: (_p, logFd) => {
      const child = new EventEmitter();
      child.pid = process.pid;
      child.stdin = new EventEmitter();
      child.kill = () => {};
      const line = `2026-12-29T00:00:00.000Z cut0 did not start: the event log was chained with a key that is not in ${keys}. Put the original key folder back.\n`;
      fs.writeSync(logFd, line);
      setTimeout(() => child.emit('exit', 0), 10);
      return child;
    },
    restMs: 20, everyMs: 10,
  });
  try {
    await waitFor(() => said.some((x) => x.state === 'off'), { timeoutMs: 5000, everyMs: 15 });
    const off = said.find((x) => x.state === 'off');
    assert.equal(backCalls, 0, 'missing log.key must never trigger backup scan/restore offer');
    assert.equal(off.does, undefined);
    assert.match(off.line, /the event log was chained with a key that is not in/);
  } finally {
    await k.stop();
  }
});

test('after a joined cut0 with custom keys stops, Start cut0 restarts that exact cut0 instead of an empty one', async () => {
  const p = person('joined-restart');
  const port = await freePort();
  const customData = path.join(p.home, 'custom-films');
  const customKeys = path.join(p.home, 'custom-keys');
  const first = p.byHand(port, ['--data', customData, '--keys', customKeys]);
  await waitFor(() => isUp(port), { timeoutMs: 60000 });
  const a = p.app(port);
  const s = await a.is('up');
  assert.deepEqual([s.ours, s.port, fs.realpathSync(s.keys)], [false, port, fs.realpathSync(customKeys)]);
  first.kill('SIGTERM');
  await first.ended;
  const off = await a.is('off');
  assert.equal(off.line, 'Your cut0 was stopped outside this app.');
  assert.equal(off.act, 'Start cut0');
  a.say('start');
  const backUp = await a.is('up');
  assert.deepEqual([backUp.ours, backUp.port, fs.realpathSync(backUp.keys)], [true, port, fs.realpathSync(customKeys)]);
  assert.equal(fs.existsSync(p.data), false, 'never creates an empty app-data cut0 in place of the joined one');
  assert.ok(p.note(customData), 'restarted cut0 holds the joined data folder');
  await a.quit();
});

test('after a joined cut0 with unknown data folder stops, keeper never offers Start cut0 to spawn an empty one', async () => {
  const { spawn } = await import('node:child_process');
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const keys = tmpDir('keeper-unknown-keys');
  let phase = 'join';
  let serveCalls = 0;
  const said = [];
  const k = createKeeper({
    say: (x) => said.push(x),
    look: async () => (phase === 'join'
      ? { do: 'join', pid: sleeper.pid, port: 4952, keys, data: null }
      : { do: 'start', data: tmpDir('should-not-start'), port: 4952, args: [], fresh: true }),
    serve: () => { serveCalls += 1; throw new Error('must not start an empty cut0'); },
    restMs: 20, everyMs: 10,
  });
  try {
    await waitFor(() => said.some((x) => x.state === 'up'), { timeoutMs: 5000, everyMs: 15 });
    phase = 'stopped';
    sleeper.kill('SIGTERM');
    await waitFor(() => said.some((x) => x.state === 'off'), { timeoutMs: 5000, everyMs: 15 });
    const off = said.at(-1);
    assert.equal(off.act, undefined, 'no Start cut0 button when joined data folder is unknown');
    k.hear('start');
    await sleep(80);
    assert.equal(serveCalls, 0);
  } finally {
    try { sleeper.kill('SIGKILL'); } catch { /* gone */ }
    await k.stop();
  }
});

test('a slow cut0 on the usual port (>3s silent probe) with custom keys is joined or waited for, never replaced by an empty cut0', async () => {
  const { lookFor } = await import('../mac/place.mjs');
  const root = tmpDir('slow-cut0-root');
  const usual = path.join(tmpDir('slow-cut0-usual'), 'data');
  const customKeys = tmpDir('slow-cut0-keys');
  const customData = tmpDir('slow-cut0-data');
  fs.writeFileSync(path.join(customKeys, 'data-folder.json'), JSON.stringify({ v: 1, data: customData, time: new Date().toISOString() }), { mode: 0o600 });

  // Case 1: silent probe (>3s), custom key folder is held with state: 'up' -> joins it immediately!
  const joined = await lookFor({
    root, usual, usualPort: 4756,
    probe: async (port) => (port === 4756 ? { state: 'other', silent: true } : { state: 'free' }),
    listens: async () => ({ pid: 99999, name: 'node' }),
    heldBy: async () => customKeys,
    holder: async (dir) => (dir === customKeys ? { pid: 99999, state: 'up', port: 4756 } : null),
    isCut0: async () => true,
  });
  assert.deepEqual(joined, { do: 'join', keys: customKeys, port: 4756, pid: 99999, data: customData });

  // Case 2: silent probe (>3s), custom key folder still starting (no lock yet) -> waits instead of starting empty cut0 on 4757!
  const waitedKeys = await lookFor({
    root, usual, usualPort: 4756,
    probe: async (port) => (port === 4756 ? { state: 'other', silent: true } : { state: 'free' }),
    listens: async () => ({ pid: 99999, name: 'node' }),
    heldBy: async () => customKeys,
    holder: async () => null,
    isCut0: async () => true,
  });
  assert.equal(waitedKeys.do, 'wait');

  // Case 3: silent probe (>3s), keys not open yet, but process is cut0 -> waits instead of starting empty cut0 on 4757!
  const waitedProc = await lookFor({
    root, usual, usualPort: 4756,
    probe: async (port) => (port === 4756 ? { state: 'other', silent: true } : { state: 'free' }),
    listens: async () => ({ pid: 99999, name: 'node' }),
    heldBy: async () => null,
    holder: async () => null,
    isCut0: async () => true,
  });
  assert.equal(waitedProc.do, 'wait');

  // Case 4: silent probe (>3s) of an unrelated non-cut0 program -> still picks next free port!
  const otherProg = await lookFor({
    root, usual, usualPort: 4756,
    probe: async (port) => (port === 4756 ? { state: 'other', silent: true } : { state: 'free' }),
    listens: async () => ({ pid: 88888, name: 'python3' }),
    heldBy: async () => null,
    holder: async () => null,
    isCut0: async () => false,
  });
  assert.equal(otherProg.do, 'start');
  assert.equal(otherProg.port, 4757);
});

test('a Mac with much memory gives cut0 more of it, and one with little is left as it is', () => {
  const GB = 2 ** 30; assert.deepEqual([8, 16, 24].map((n) => roomFor(n * GB)), [[], [], []]);
  assert.deepEqual([32, 48, 64, 128].map((n) => roomFor(n * GB)), [4096, 6144, 8192, 8192].map((mb) => [`--max-old-space-size=${mb}`]));
});
