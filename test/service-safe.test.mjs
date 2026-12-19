// cut0 service on a record that matters: an install that did not work says so and puts the earlier
// one back, installing again keeps what was installed, a start that cannot work is not repeated, and
// no road ends with two cut0s on one data folder. The whole command runs, with a stand-in for
// launchd that starts jobs again as launchd.plist(5) says. Every folder is made here.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { world, freePort, isUp, sleep } from './service-made.mjs';
import { waitFor, ROOT } from './helpers.mjs';
import { agentText, readAgent } from '../src/service.mjs';

const closing = [];
after(async () => { for (const f of closing.reverse()) await f(); });
const made = (name, o) => { const w = world(name, o); closing.push(w.end); return w; };
const ALARM = /cut off|differed|changed outside|does not match|UNIQUE|rebuilt/i;
const program = (w) => readAgent(fs.readFileSync(w.agent, 'utf8'));
const agentsIn = (w) => (fs.existsSync(w.at('agents')) ? fs.readdirSync(w.at('agents')) : []);
// Long enough for the stand-in, at ten times the speed, to start a job again several times over.
const A_WHILE = 4500;

test('install beside a cut0 started by hand on the same data folder installs nothing, whatever the port', async () => {
  const w = made('safe-beside');
  const p1 = await freePort();
  const hand = await w.serve(w.base, p1);
  for (const port of [await freePort(), p1]) {
    const r = await w.service('install', [...w.base, '--port', String(port)]);
    assert.equal(r.code, 2, r.all);
    assert.match(r.all, new RegExp(`cut0 is already running on this data folder, on port ${p1} \\(process ${hand.pid}\\)`));
    assert.match(r.all, /nothing was installed/i);
    assert.deepEqual(agentsIn(w), []);
    assert.equal(w.launchd.loaded(), false);
  }
  assert.equal(await w.mint(p1, 'still-mine'), 201);
  await w.stop(hand);
});

test('install while a cut0 started by hand is still reading its log installs nothing', async () => {
  const w = made('safe-reading');
  const port = await freePort();
  const hand = await w.serve(w.base, port, { wait: false });
  await waitFor(() => { const there = fs.existsSync(path.join(w.data, 'running.json')) || fs.existsSync(path.join(w.data, 'cut0.db')); if (there) hand.kill('SIGSTOP'); return there; }, { timeoutMs: 20000, everyMs: 1 });
  let r;
  try { r = await w.service('install', [...w.base, '--port', String(port)]); } finally { hand.kill('SIGCONT'); }
  assert.equal(r.code, 2, r.all);
  assert.match(r.all, new RegExp(`already starting on this data folder \\(process ${hand.pid}\\)`));
  assert.deepEqual(agentsIn(w), []);
  await waitFor(() => isUp(port), { timeoutMs: 20000 });
  await w.stop(hand);
});

// Starts that cannot work. Each gives the options to add, and is made after cut0 ran once here.
const ranOnce = async (w, port) => w.stop(await w.serve(w.base, port));
const CANNOT = {
  'a board folder that is not there': async (w) => ({ extra: ['--board', w.at('nope')], want: /--board .*nope is not there/ }),
  'a board folder that holds the data folder': async (w) => ({ extra: ['--board', w.dir], want: /--board .* holds or sits in a folder cut0 keeps private/ }),
  'the data folder empty and the key folder kept': async (w, port) => { await ranOnce(w, port); fs.renameSync(w.data, w.at('moved away')); return { want: /There is no log in the data folder, and the head kept in .* is event \d+/ }; },
  'an older backup in place': async (w, port) => {
    await ranOnce(w, port);
    fs.copyFileSync(path.join(w.data, 'cut0.db'), w.at('older.db'));
    const c = await w.serve(w.base, port);
    assert.equal(await w.mint(port, 'later'), 201);
    await w.stop(c);
    fs.copyFileSync(w.at('older.db'), path.join(w.data, 'cut0.db'));
    return { want: /ends at event \d+, and the head kept in .* is event \d+/ };
  },
  'a log.key that is no key': async (w, port) => { await ranOnce(w, port); fs.writeFileSync(path.join(w.keys, 'log.key'), 'short\n'); return { want: /log\.key .* is not a key/ }; },
  'a database that can be read and not written': async (w, port) => { await ranOnce(w, port); fs.chmodSync(path.join(w.data, 'cut0.db'), 0o400); return { want: /cut0\.db .*not written/ }; },
  'a word where a number goes': async () => ({ extra: ['--max-runs', 'many'], want: /--max-runs many/ }),
};
for (const [what, make] of Object.entries(CANNOT)) {
  test(`install refuses a start that cannot work, and installs nothing: ${what}`, async () => {
    const w = made('safe-cannot');
    const port = await freePort();
    const { extra = [], want } = await make(w, port);
    const r = await w.service('install', [...w.base, '--port', String(port), ...extra]);
    assert.equal(r.code, 2, r.all);
    assert.match(r.all, want);
    assert.deepEqual(agentsIn(w), []);
    assert.equal(w.launchd.loaded(), false);
  });
  test(`the same start, already in an agent file, is tried once and not for ever: ${what}`, async () => {
    if (what === 'a word where a number goes') return; // the daemon takes its own number instead
    const w = made('safe-once');
    const port = await freePort();
    const { extra = [] } = await make(w, port);
    fs.mkdirSync(w.data, { recursive: true });
    fs.mkdirSync(w.at('agents'));
    fs.writeFileSync(w.agent, agentText({ port, dataDir: w.data, serveArgs: [...w.base.slice(2), ...extra], pathVar: '/usr/bin:/bin' }));
    assert.equal(await w.launchd.load(), 0);
    await sleep(A_WHILE);
    assert.equal(w.launchd.runs(), 1, w.daemonLog());
    const log = w.daemonLog();
    assert.equal(log.trim().split('\n').length, 1, `one line: ${log}`);
    assert.match(log, /cut0 did not start: /);
    const s = await w.service('status');
    assert.match(s.all, /did not start/, 'status says why');
  });
}

test('a working service installed again with an option that cannot work goes on as it was', async () => {
  const w = made('safe-bad-option');
  const port = await freePort();
  const first = await w.service('install', [...w.base, '--port', String(port)]);
  assert.equal(first.code, 0, first.all);
  const text = fs.readFileSync(w.agent, 'utf8');
  assert.equal(await w.mint(port, 'kept'), 201);
  const r = await w.service('install', [...w.base, '--port', String(port), '--board', w.at('typo')]);
  assert.notEqual(r.code, 0, r.all);
  assert.equal(fs.readFileSync(w.agent, 'utf8'), text);
  assert.equal(await isUp(port), true);
  assert.ok(w.lanes().includes('kept'));
});

test('when the new one does not come up, the earlier service is put back, runs again, and the command fails', async () => {
  const w = made('safe-put-back');
  const port = await freePort();
  const first = await w.service('install', [...w.base, '--port', String(port)]);
  assert.equal(first.code, 0, first.all);
  const text = fs.readFileSync(w.agent, 'utf8');
  assert.equal(await w.mint(port, 'kept'), 201);
  // Another clone whose cut0 fails only once it runs: no check before the install can see it.
  const broken = w.clone('broken');
  const seed = path.join(path.dirname(path.dirname(broken)), 'src', 'seed.mjs');
  fs.writeFileSync(seed, fs.readFileSync(seed, 'utf8').replace('export function seedConcepts(', "export function seedConcepts() { throw new Error('made up: this clone is broken'); }\nfunction unused("));
  const r = await w.service('install', [...w.base, '--port', String(port)], { cli: broken });
  assert.equal(r.code, 1, r.all);
  assert.match(r.all, /made up: this clone is broken/, 'it says why');
  assert.match(r.all, /The earlier service was put back and is answering/);
  assert.equal(fs.readFileSync(w.agent, 'utf8'), text);
  assert.equal(await isUp(port), true);
  assert.equal(await w.mint(port, 'after'), 201);
  assert.deepEqual(agentsIn(w), ['cut0.daemon.plist']);
  // With nothing installed before, nothing is left installed.
  assert.equal((await w.service('uninstall')).code, 0);
  const alone = await w.service('install', [...w.base, '--port', String(port)], { cli: broken });
  assert.equal(alone.code, 1, alone.all);
  assert.match(alone.all, /made up: this clone is broken[\s\S]*Nothing is installed/);
  assert.deepEqual(agentsIn(w), []);
  assert.equal(w.launchd.loaded(), false);
});

test('Ctrl-C while the new one is starting puts the earlier service back', async () => {
  const w = made('safe-ctrl-c');
  const port = await freePort();
  assert.equal((await w.service('install', [...w.base, '--port', String(port)])).code, 0);
  const text = fs.readFileSync(w.agent, 'utf8');
  const was = w.launchd.pid();
  // A clone whose cut0 takes a long time over its start, as with a long log.
  const slow = w.clone('slow');
  const seed = path.join(path.dirname(path.dirname(slow)), 'src', 'seed.mjs');
  fs.writeFileSync(seed, fs.readFileSync(seed, 'utf8').replace('export function seedConcepts(', 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000);\nexport function seedConcepts('));
  const child = spawn(process.execPath, [slow, 'service', 'install', ...w.mine], { env: w.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let all = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (x) => { all += x; });
  const ended = new Promise((resolve) => child.once('exit', resolve));
  await waitFor(() => (w.launchd.pid() ?? was) !== was, { timeoutMs: 30000, everyMs: 20 });
  child.kill('SIGINT');
  assert.equal(await ended, 1, all);
  assert.match(all, /the install was stopped before cut0 was up\.[\s\S]*The earlier service was put back and is answering/);
  assert.equal(fs.readFileSync(w.agent, 'utf8'), text);
  assert.equal(await isUp(port), true);
});

test('install again with no options, from this clone or another, keeps the data folder, the port and the rest', async () => {
  const w = made('safe-again');
  const port = await freePort();
  const mine = w.clone('dev');
  const data = w.at('work data');
  fs.mkdirSync(w.at('page'));
  fs.writeFileSync(w.at('page/index.html'), '<!doctype html>');
  const options = ['--data', data, '--port', String(port), '--claude-projects', w.at('chats'), '--board', w.at('page'), '--footage', w.at('a'), '--footage', w.at('b'), '--max-runs', '2', '--remux-hevc'];
  const first = await w.service('install', options, { cli: mine, more: { CUT0_PYTHON: '/made/python' } });
  assert.equal(first.code, 0, first.all);
  assert.equal(await w.mint(port, 'kept', data), 201);
  const was = program(w).program.slice(2);
  for (const [n, cli] of [mine, w.clone('second')].entries()) {
    const r = await w.service('install', [], { cli });
    assert.equal(r.code, 0, r.all);
    assert.deepEqual(program(w).program.slice(2), was);
    assert.equal(program(w).program[1], fs.realpathSync(cli));
    assert.equal(await w.mint(port, `again-${n}`, data), 201, 'the lead token still works: it is the same record');
    assert.match(fs.readFileSync(w.agent, 'utf8'), /\/made\/python/);
    assert.ok(!fs.existsSync(w.at('dev/cut0-data')) && !fs.existsSync(w.at('second/cut0-data')), 'no other data folder was made');
  }
  // One option named changes that one.
  const one = await w.service('install', ['--max-runs', '3', '--footage', w.at('c')], { cli: mine });
  assert.equal(one.code, 0, one.all);
  assert.deepEqual(program(w).program.slice(2), was.filter((a, i) => a !== '--footage' && was[i - 1] !== '--footage').map((a, i, l) => (l[i - 1] === '--max-runs' ? '3' : a)).flatMap((a) => (a === '--max-runs' ? ['--footage', w.at('c'), a] : [a])));
  // Another data folder only when it is named, and both are said.
  const other = await w.service('install', ['--data', w.at('new data')], { cli: mine });
  assert.equal(other.code, 0, other.all);
  assert.match(other.all, new RegExp(`data folder changes from ${data.replace(' ', '\\ ')} to ${w.at('new data').replace(' ', '\\ ')}`.replace(/\\ /g, ' ')));
  assert.equal(program(w).dataDir, w.at('new data'));
  assert.ok(fs.existsSync(path.join(data, 'cut0.db')));
});

test('a service whose folder a cut0 started by hand has taken: no false alarm, no restarts, and no false success', async () => {
  const w = made('safe-taken');
  const port = await freePort();
  const hand = await w.serve(w.base, port);
  fs.mkdirSync(w.at('agents'));
  fs.writeFileSync(w.agent, agentText({ port, dataDir: w.data, serveArgs: w.base.slice(2), pathVar: '/usr/bin:/bin' }));
  assert.equal(await w.launchd.load(), 0);
  const until = Date.now() + A_WHILE;
  let writes = 0;
  while (Date.now() < until) { assert.equal(await w.mint(port, `live-${writes++}`), 201); await sleep(50); }
  assert.doesNotMatch(w.daemonLog(), ALARM);
  assert.equal(w.launchd.runs(), 1);
  assert.match(w.daemonLog(), new RegExp(`cut0 did not start: cut0 is already running on this data folder, on port ${port} \\(process ${hand.pid}\\)`));
  const s = await w.service('status');
  assert.match(s.all, /started by hand/);
  const r = await w.service('install');
  assert.equal(r.code, 2, r.all);
  assert.match(r.all, /already running on this data folder/);
  assert.equal(await w.mint(port, 'last'), 201);
  // Once the one started by hand has stopped, the same command takes over.
  await w.stop(hand);
  const taken = await w.service('install');
  assert.equal(taken.code, 0, taken.all);
  assert.equal(await isUp(port), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(w.data, 'running.json'), 'utf8')).pid, w.launchd.pid());
});

test('a cut0 on another data folder that answers on the port is not taken for this service\'s', async () => {
  const w = made('safe-other-folder');
  const port = await freePort();
  const other = ['--data', w.at('other data'), '--keys', w.at('other keys'), ...w.base.slice(4)];
  const hand = await w.serve(other, port);
  const r = await w.service('install', [...w.base, '--port', String(port)]);
  assert.equal(r.code, 2, r.all);
  assert.match(r.all, new RegExp(`A cut0 with another data folder is answering on port ${port}`));
  assert.deepEqual(agentsIn(w), []);
  await w.stop(hand);
});

test('the service is started again after a crash, stays stopped when it is stopped, and gives up on one that keeps crashing', async () => {
  const w = made('safe-crash');
  const port = await freePort();
  const r = await w.service('install', [...w.base, '--port', String(port)]);
  assert.equal(r.code, 0, r.all);
  const one = w.launchd.pid();
  process.kill(one, 'SIGKILL');
  await waitFor(async () => w.launchd.pid() && w.launchd.pid() !== one && await isUp(port), { timeoutMs: 20000 });
  process.kill(w.launchd.pid(), 'SIGTERM');
  await waitFor(() => !w.launchd.pid(), { timeoutMs: 20000 });
  const runs = w.launchd.runs();
  await sleep(2500);
  assert.equal(w.launchd.runs(), runs, 'a stop that was asked for is a stop');
  assert.match((await w.service('status')).all, /stopped/);
  const again = await w.service('install');
  assert.equal(again.code, 0, again.all);
  // Killed each time it is up: it is started again a few times, then no more.
  for (let i = 0; i < 12; i++) {
    const pid = await waitFor(() => w.launchd.pid() ?? (/did not start: .*times in a row/.test(w.daemonLog()) ? -1 : null), { timeoutMs: 20000, everyMs: 20 });
    if (pid < 0) break;
    const up = await waitFor(async () => (await isUp(port) ? 'up' : !w.launchd.pid() ? 'over' : null), { timeoutMs: 20000, everyMs: 20 });
    if (up === 'up' && w.launchd.pid() === pid) process.kill(pid, 'SIGKILL');
    await waitFor(() => w.launchd.pid() !== pid, { timeoutMs: 20000, everyMs: 20 });
  }
  const end = w.launchd.runs();
  assert.ok(end <= 7, `${end} starts`);
  await sleep(2500);
  assert.equal(w.launchd.runs(), end, 'it is not started again');
  assert.match(w.daemonLog(), /did not start: .*ended 5 times in a row/);
  // Asked for again, it runs.
  const back = await w.service('install');
  assert.equal(back.code, 0, back.all);
});

test('a mistyped option stops the command, and nothing is installed', async () => {
  const w = made('safe-typo');
  const port = await freePort();
  for (const [args, want] of [
    [['--footge', '/made/up'], /--footge .*Did you mean --footage\?/],
    [['--backup', '/made/up'], /--backup .*Did you mean --backups\?/],
    [['--made-up-option'], /--made-up-option/],
    [['--remux-hevc', 'yes'], /--remux-hevc takes no value/],
    [['extra'], /extra/],
    [['--accept-log'], /for one start/],
  ]) {
    const r = await w.service('install', [...w.base, '--port', String(port), ...args]);
    assert.equal(r.code, 2, r.all);
    assert.match(r.stderr, want);
    assert.equal(r.stdout, '');
    assert.deepEqual(agentsIn(w), []);
  }
  for (const what of ['status', 'uninstall']) {
    const r = await w.service(what, ['--dta', '/x']);
    assert.equal(r.code, 2, what);
    assert.match(r.stderr, /--dta/);
  }
});

test('the advice for an installed service is the whole command, and it works as printed', async () => {
  const w = made('safe-advice');
  const port = await freePort();
  const mine = w.clone('dev');
  const first = await w.service('install', [...w.base, '--port', String(port), '--max-runs', '2'], { cli: mine });
  assert.equal(first.code, 0, first.all);
  // The clone moved: what it starts is gone, and the step names the folders it was installed with.
  await w.launchd.leave();
  fs.renameSync(w.at('dev'), w.at('dev moved'));
  const moved = w.at('dev moved/cut0/bin/cut0.mjs');
  const s = await w.service('status', [], { cli: moved });
  const line = /service install .*/.exec(s.all)?.[0] ?? '';
  for (const part of [`--data '${w.data}'`, `--keys ${w.keys}`, `--port ${port}`, '--max-runs 2', `--agents ${w.at('agents')}`, `--loader ${w.at('loader')}`]) assert.ok(line.includes(part), `${part} in ${line}`);
  const doc = JSON.parse((await w.cut0(['doctor', '--json', ...w.base, '--port', String(port), '--agents', w.at('agents')], { cli: moved })).stdout);
  const fix = doc.checks.find((c) => c.id === 'service').fix;
  for (const part of [`--data '${w.data}'`, `--keys ${w.keys}`, `--port ${port}`, '--max-runs 2']) assert.ok(fix.includes(part), `${part} in ${fix}`);
  // Run as it is printed, from a file and by a shell.
  const command = s.all.split('\n').find((l) => l.includes('service install')).replace(/^.*?(?=\S+node|'[^']*node')/, '').trim();
  fs.writeFileSync(w.at('as-printed'), `#!/bin/sh\nexec ${command}\n`, { mode: 0o700 });
  const { execFile } = await import('node:child_process');
  const r = await new Promise((resolve) => execFile(w.at('as-printed'), [], { cwd: '/', env: w.env }, (err, out, errout) => resolve({ code: err ? err.code : 0, all: out + errout })));
  assert.equal(r.code, 0, `${command}\n${r.all}`);
  assert.equal(await isUp(port), true);
});
