// cut0 service: the launch agent's file, what install, uninstall and status say and refuse, and the
// whole of it once through the command with a stand-in for launchd that starts what the file names.
// The agents folder is always one made here and the loader always a stand-in: the folder in the
// home folder and launchctl are never touched.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { tmpDir, waitFor, ROOT } from './helpers.mjs';
import * as service from '../src/service.mjs';
import { probePort } from '../src/doctor-probes.mjs';
import { runServe } from '../src/cli-serve.mjs';
import { folderHolder, holdFolder } from '../src/folder-lock.mjs';

const { install, uninstall, status, agentText, readAgent, agentState, serveArgsOf, servicePath, lastingNode, planInstall, installCommand, lastSaid, AGENT_NAME, LABEL, MARK } = service;
const UID = 4242;
const mode = (f) => fs.statSync(f).mode & 0o777;
const plist = (file) => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' }));
const closing = [];
after(async () => { for (const f of closing.reverse()) await f(); });
// A folder of the test's, taken away at the end.
const made = (name) => { const dir = tmpDir(name); closing.push(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

// A loader that keeps what it was asked and holds the agent as launchd would: loaded by bootstrap,
// let go by bootout after `slow` more questions. What it runs is a made-up cut0 that has the data
// folder of the file it was given and answers on its port, unless `up` says otherwise.
function loader({ loaded = false, slow = 0, answers = {} } = {}) {
  const l = { calls: [], loaded, left: null, runs: null, up: () => true };
  l.load = async (args) => {
    l.calls.push(args);
    const own = answers[args[0]];
    if (own) return own(l);
    if (args[0] === 'print') {
      if (l.left !== null && l.left-- <= 0) { l.loaded = false; l.left = null; }
      return l.loaded ? { code: 0, stdout: `${args[1]} = {\n\tstate = running\n\tpid = 77\n}\n`, stderr: '' } : { code: 113, stdout: '', stderr: 'Could not find service' };
    }
    if (args[0] === 'bootstrap') { l.loaded = true; l.runs = readAgent(fs.readFileSync(args[2], 'utf8')); return { code: 0, stdout: '', stderr: '' }; }
    if (args[0] === 'bootout') { if (!l.loaded) return { code: 3, stdout: '', stderr: 'No such process' }; l.left = slow; return { code: 0, stdout: '', stderr: '' }; }
    return assert.fail(`the loader was asked ${args}`);
  };
  l.holder = async (dir) => (l.loaded && l.runs?.dataDir === dir && l.up(l.runs) ? { pid: 77, port: l.runs.port, state: 'up', service: true } : null);
  l.verbs = () => l.calls.map((c) => c[0]);
  return l;
}
const READY = { checks: [{ id: 'data', name: 'Data folder', required: true, state: 'ready' }] };
function world(name, over = {}) {
  const dir = made(`service-${name}`);
  const l = loader(over.loader);
  const w = { dir, l, agents: path.join(dir, 'Library', 'LaunchAgents'), data: path.join(dir, 'cut0-data') };
  w.file = path.join(w.agents, AGENT_NAME);
  w.base = { agentsDir: w.agents, load: l.load, uid: UID, probe: async (port) => ({ state: l.loaded && l.up(l.runs) && l.runs?.port === port ? 'cut0' : 'free' }), holder: l.holder, everyMs: 5, letGoMs: 400, quietMs: 60, waitsMs: 60, startMs: 400 };
  w.opts = { ...w.base, dataDir: w.data, port: 4902, node: '/made/node/bin/node', cli: '/made/cut0/bin/cut0.mjs', repo: '/made/cut0', pathVar: '/made/node/bin:/usr/bin:/bin', checks: async () => READY, env: {} };
  w.install = (o = {}) => install({ ...w.opts, ...o });
  return w;
}

test('the agent file says what launchd starts, and Apple\'s own parser reads it back', () => {
  const dir = made('service-text');
  const data = path.join(dir, 'data & <more> "it\'s"');
  const text = agentText({ node: '/made/bin/node', cli: '/made/cut0/bin/cut0.mjs', repo: '/made/cut0', port: 4902, dataDir: data, serveArgs: ['--keys', '/made/keys', '--remux-hevc'], pathVar: '/made/bin:/usr/bin', env: { CUT0_PYTHON: '/made/python', OTHER: 'no' } });
  const file = path.join(dir, AGENT_NAME);
  fs.writeFileSync(file, text);
  execFileSync('/usr/bin/plutil', ['-lint', '-s', file]);
  assert.deepEqual(plist(file), {
    Label: 'cut0.daemon',
    ProgramArguments: ['/made/bin/node', '/made/cut0/bin/cut0.mjs', 'serve', '--port', '4902', '--data', data, '--keys', '/made/keys', '--remux-hevc'],
    EnvironmentVariables: { PATH: '/made/bin:/usr/bin', CUT0_SERVICE: '1', CUT0_PYTHON: '/made/python' },
    WorkingDirectory: '/made/cut0', RunAtLoad: true, KeepAlive: { SuccessfulExit: false }, ThrottleInterval: 30, ProcessType: 'Interactive', Nice: 10, Umask: 0o077,
    StandardOutPath: path.join(data, 'daemon.log'), StandardErrorPath: path.join(data, 'daemon.log'),
  });
  assert.deepEqual(readAgent(text), { program: plist(file).ProgramArguments, port: 4902, dataDir: data });
  assert.ok(text.includes(`<!-- ${MARK} -->`));
});

test('the serve options an install keeps, as absolute paths; options for one start are refused', () => {
  assert.deepEqual(serveArgsOf({ _: ['service', 'install'], data: 'x', port: '1', keys: 'k', footage: ['a', '/b'], notes: ['n'], cache: '/c', qos: 'off', 'max-runs': '2', 'remux-hevc': true, agent: 'claude', agents: '/z', loader: '/y' }).args, [
    '--keys', path.resolve('k'), '--cache', '/c', '--footage', path.resolve('a'), '--footage', '/b', '--notes', path.resolve('n'), '--qos', 'off', '--max-runs', '2', '--remux-hevc', '--agent', 'claude',
  ]);
  assert.deepEqual(serveArgsOf({ agent: './mine' }).args, ['--agent', path.resolve('mine')]);
  for (const k of ['accept-log', 'verify-full', 'new']) assert.match(serveArgsOf({ [k]: true }).refused, new RegExp(`^--${k} is for one start`));
  assert.deepEqual(service.optionsOf(['--keys', '/k', '--footage', '/a', '--footage', '/b', '--remux-hevc', '--max-runs', '2', '--from-later', 'x']),
    { options: { footage: ['/a', '/b'], notes: [], keys: '/k', 'remux-hevc': true, 'max-runs': '2' }, unknown: '--from-later' });
  // Every option serve takes is either kept or refused here, so a new one is not dropped unsaid.
  const serve = /\n    case 'serve'([\s\S]*?)\n    case 'demo'/.exec(fs.readFileSync(path.join(ROOT, 'bin', 'cut0.mjs'), 'utf8'))[1];
  const taken = new Set([...serve.matchAll(/\ba\.(\w+)|\ba\['([\w-]+)'\]/g)].map((m) => m[1] ?? m[2]));
  assert.ok(taken.size > 15);
  for (const k of taken) {
    if (k === 'data' || k === 'port') continue;
    const value = ['remux-hevc', 'accept-log', 'verify-full', 'new'].includes(k) ? true : ['footage', 'notes'].includes(k) ? ['/v'] : '/v';
    const r = serveArgsOf({ [k]: value });
    assert.ok(r.refused || r.args.includes(`--${k}`), `serve's --${k}`);
    assert.ok(service.SERVE_OPTIONS.includes(k), `serve takes --${k}`);
  }
});

test('the PATH holds the folders of the tools that were found, in the order the shell has them, node\'s and the system\'s', async () => {
  const at = { ffmpeg: '/made/tools/ffmpeg', claude: '/made/agent/claude', python3: '/usr/bin/python3' };
  const of = (o) => servicePath({ node: '/made/node/bin/node', which: async (n) => at[n] ?? null, ...o });
  const rest = '/opt/homebrew/bin:/usr/local/bin:/bin:/usr/sbin:/sbin';
  // The shell's own order decides which of two programs of one name runs: there too.
  assert.equal(await of({ shellPath: '/made/agent:/made/unused:/made/tools:/usr/bin:relative' }), `/made/agent:/made/tools:/usr/bin:/made/node/bin:${rest}`);
  assert.equal(await of({ shellPath: '/usr/bin:/made/tools' }), `/usr/bin:/made/tools:/made/agent:/made/node/bin:${rest}`);
  // A program named by --agent as a bare word is looked for as well; one named by its path is not.
  at['made-up-agent'] = '/made/own/made-up-agent';
  assert.equal(await of({ shellPath: '/made/own:/made/tools:/usr/bin', agent: 'made-up-agent' }), `/made/own:/made/tools:/usr/bin:/made/agent:/made/node/bin:${rest}`);
  assert.ok(!(await of({ shellPath: '/made/own:/made/tools:/usr/bin', agent: '/made/own/made-up-agent' })).includes('/made/own'));
  // The folders of the service that was installed before are kept, after those found now.
  assert.equal(await of({ shellPath: '/made/tools', before: ['/made/earlier', '/usr/bin'] }), `/made/tools:/usr/bin:/made/agent:/made/node/bin:/made/earlier:${rest}`);
});

test('a Node that Homebrew keeps is named by the link that outlives an upgrade', async () => {
  const dir = made('service-node');
  const old = path.join(dir, 'Cellar', 'node@24', '24.4.0');
  fs.mkdirSync(path.join(old, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(old, 'bin', 'node'), '');
  const node = path.join(old, 'bin', 'node');
  assert.equal(await lastingNode(node), node, 'no link: as it is');
  fs.mkdirSync(path.join(dir, 'opt'));
  fs.symlinkSync('../Cellar/node@24/24.4.0', path.join(dir, 'opt', 'node@24'));
  assert.equal(await lastingNode(node), path.join(dir, 'opt', 'node@24', 'bin', 'node'));
  const w = world('node');
  await w.install({ node });
  assert.equal(plist(w.file).ProgramArguments[0], path.join(dir, 'opt', 'node@24', 'bin', 'node'));
  fs.mkdirSync(path.join(dir, 'Cellar', 'node@24', '24.5.0', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Cellar', 'node@24', '24.5.0', 'bin', 'node'), '');
  fs.rmSync(path.join(dir, 'opt', 'node@24'));
  fs.symlinkSync('../Cellar/node@24/24.5.0', path.join(dir, 'opt', 'node@24'));
  assert.equal(await lastingNode(node), node, 'the link is another version: as it is');
  assert.equal(await lastingNode('/made/versions/v24/bin/node'), '/made/versions/v24/bin/node');
});

test('install writes one file, asks launchd to load it, and says what, where and how to undo it', async () => {
  const w = world('install');
  const r = await w.install();
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(fs.readdirSync(w.agents), [AGENT_NAME]);
  assert.equal(mode(w.file), 0o644);
  assert.equal(mode(w.data), 0o700);
  assert.deepEqual(fs.readdirSync(w.data), []);
  assert.deepEqual(plist(w.file).ProgramArguments, ['/made/node/bin/node', '/made/cut0/bin/cut0.mjs', 'serve', '--port', '4902', '--data', w.data]);
  assert.deepEqual(w.l.calls, [['print', `gui/${UID}/${LABEL}`], ['bootstrap', `gui/${UID}`, w.file], ['print', `gui/${UID}/${LABEL}`]]);
  const said = r.lines.join('\n');
  assert.ok(said.startsWith(`Wrote ${w.file}: a launch agent named cut0.daemon.`));
  for (const part of [`Made the data folder ${w.data}`, 'It runs: /made/node/bin/node /made/cut0/bin/cut0.mjs serve --port 4902', `${w.data}/daemon.log`, 'it is answering on http://localhost:4902.', `To undo: /made/node/bin/node /made/cut0/bin/cut0.mjs service uninstall --agents ${w.agents}`]) assert.ok(said.includes(part), part);
  assert.ok((await agentState(w.agents)).ours);
});

test('installed again, the old agent is let go before the new file is written and loaded', async () => {
  const w = world('again', { loader: { slow: 3 } });
  await w.install();
  w.l.calls.length = 0;
  const r = await w.install({ port: 4903 });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines[0], /^Wrote again /);
  assert.deepEqual(w.l.verbs(), ['print', 'bootout', 'print', 'print', 'print', 'print', 'bootstrap', 'print']);
  assert.equal(readAgent(fs.readFileSync(w.file, 'utf8')).port, 4903);
  // Its own running cut0 does not stand in the way of installing again.
  assert.equal((await w.install({ port: 4903 })).code, 0);
  // An agent that is not let go in time: said, nothing is loaded over it and its file is as it was.
  w.l.calls.length = 0;
  const text = fs.readFileSync(w.file, 'utf8');
  const stuck = await w.install({ port: 4904, letGoMs: 40, load: async (a) => { w.l.calls.push(a); return { code: 0, stdout: '\tstate = running\n\tpid = 77\n', stderr: '' }; } });
  assert.equal(stuck.code, 1);
  assert.match(stuck.lines[0], /asked to stop the cut0 it had started and has not done so yet, so nothing was changed/);
  assert.ok(!w.l.verbs().includes('bootstrap'));
  assert.equal(fs.readFileSync(w.file, 'utf8'), text);
});

test('install refuses, and writes nothing: a file or link that is not cut0\'s', async () => {
  const w = world('foreign');
  fs.mkdirSync(w.agents, { recursive: true });
  const other = path.join(w.dir, 'other.plist');
  fs.writeFileSync(other, agentText({ port: 1, dataDir: '/x', pathVar: '/usr/bin' }));
  const ways = {
    'another program\'s file': () => fs.writeFileSync(w.file, '<plist version="1.0"><dict><key>Label</key><string>cut0.daemon</string></dict></plist>\n'),
    'the mark with no program': () => fs.writeFileSync(w.file, `<!-- ${MARK} --><string>${LABEL}</string>`),
    'a link, even to a file of cut0\'s': () => fs.symlinkSync(other, w.file),
    'a folder': () => fs.mkdirSync(w.file),
  };
  for (const [what, make] of Object.entries(ways)) {
    make();
    const before = fs.lstatSync(w.file);
    const r = await w.install();
    assert.equal(r.code, 2, what);
    assert.match(r.lines.join(' '), /that cut0 did not write, so cut0 leaves it alone and installed nothing/, what);
    const out = await uninstall(w.base);
    assert.equal(out.code, 2, what);
    assert.match(out.lines[0], /left as it is/, what);
    assert.equal(fs.lstatSync(w.file).mtimeMs, before.mtimeMs, what);
    const s = await status({ ...w.base, port: 4902 });
    assert.deepEqual([s.installed, s.foreign], [false, true], what);
    fs.rmSync(w.file, { recursive: true });
  }
  assert.ok(!w.l.verbs().some((v) => v !== 'print'), 'the loader was asked to change nothing');
  assert.ok(!fs.existsSync(w.data));
  assert.ok(fs.existsSync(other));
});

test('install refuses, and writes nothing: a start that cannot work, a port that is taken, a bad port or path', async () => {
  const w = world('refuse');
  const refused = async (o, want) => {
    const r = await w.install(o);
    assert.equal(r.code, 2, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), want);
    assert.ok(!fs.existsSync(w.agents) && !fs.existsSync(w.data));
  };
  await refused({ checks: async () => ({ checks: [{ id: 'keys', name: 'Key folder', required: true, state: 'missing', line: 'The made-up key is gone.', fix: 'Put it back.' }] }) }, /cannot start yet, so nothing was installed[\s\S]*Key folder: The made-up key is gone\.\n +Fix: Put it back\./);
  await refused({ probe: async () => ({ state: 'other' }) }, /Another program is answering on port 4902/);
  await refused({ probe: async () => ({ state: 'cut0' }) }, /A cut0 with another data folder is answering on port 4902, so nothing was installed[\s\S]*--port <number>/);
  await refused({ holder: async () => ({ pid: 78, port: 4950, state: 'up' }) }, /already running on this data folder, on port 4950 \(process 78\)[\s\S]*CUT0_PORT=4950 zsh scripts\/dev\.zsh stop/);
  await refused({ holder: async () => ({ pid: 78, port: null, state: 'up', older: true }) }, /^An older cut0 is already running on this data folder[\s\S]*kill 78/);
  for (const [args, want] of [[['--qos', 'fast'], /--qos fast is none of/], [['--load-limit', 'much'], /--load-limit much/], [['--max-runs', '1.5'], /--max-runs 1\.5/], [['--separate-device', 'tpu'], /--separate-device tpu/], [['--board', path.join(w.dir, 'nope')], /--board .*nope is not there/]]) await refused({ serveArgs: args }, want);
  for (const port of [0, 70000, NaN, '4902']) await refused({ port }, /is not a port/);
  await refused({ serveArgs: ['--keys', '/made\nup'] }, /line break/);
  assert.ok(!w.l.verbs().some((v) => v !== 'print'));
  // What the caller must give has no default, so leaving it out can never reach the real folder.
  for (const k of ['agentsDir', 'load', 'uid']) {
    for (const f of [install, uninstall, status]) await assert.rejects(f({ ...w.opts, [k]: undefined }), new RegExp(`${k} must be given`));
  }
});

test('install holds the data folder from before it stops or writes anything until launchd starts the new one', async () => {
  const w = world('holds');
  const busy = async () => (await folderHolder(w.data))?.what ?? null;
  const looks = [];
  const look = (more) => ({ probe: async (p) => { looks.push(['port', await busy()]); return w.base.probe(p); }, load: async (args) => { if (args[0] !== 'print') looks.push([args[0], await busy()]); return w.l.load(args); }, ...more });
  // A folder that is there and that nobody has: from the look at it on.
  fs.mkdirSync(w.data);
  assert.equal((await w.install(look())).code, 0);
  assert.deepEqual(looks.slice(0, 2), [['port', 'cut0 service install'], ['bootstrap', null]]);
  assert.equal(await busy(), null);
  // Its own service has it: taken as soon as that one is stopped, and before the file is written.
  const before = fs.readFileSync(w.file, 'utf8');
  const steps = [];
  const hold = async (dir, o) => { steps.push([o.what, fs.readFileSync(w.file, 'utf8') === before]); return { release: () => steps.push('let go') }; };
  assert.equal((await w.install({ port: 4903, hold, load: async (args) => { if (args[0] !== 'print') steps.push(args[0]); return w.l.load(args); } })).code, 0);
  assert.deepEqual(steps, ['bootout', ['cut0 service install', true], 'let go', 'bootstrap']);
  // Another one that gets there first is not stopped for, and one refused for something else lets go.
  const other = await holdFolder(w.data, { what: 'cut0 restore' });
  const r = await w.install({ holder: async () => null, dataDir: w.data });
  other.release();
  assert.equal(r.code, 2, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /^cut0 restore is at work on this data folder .*so nothing was installed\.\nRun the install again in a moment\.$/);
  assert.equal((await w.install({ holder: async () => null, probe: async () => ({ state: 'other' }), port: 4904 })).code, 2);
  assert.equal(await busy(), null);
});

test('no key or token of the environment is in the file or in what install says; the ones left out are named', async () => {
  const w = world('secrets');
  const env = { CUT0_FIREWORKS_KEY: 'made-up-fireworks', ANTHROPIC_API_KEY: 'made-up-anthropic', CUT0_LANE_TOKEN: 'made-up-lane', SOME_TOKEN: 'made-up-other', CUT0_PYTHON: '/made/python', CLAUDE_CONFIG_DIR: '/made/claude' };
  const r = await w.install({ env });
  const text = fs.readFileSync(w.file, 'utf8');
  for (const v of ['made-up-fireworks', 'made-up-anthropic', 'made-up-lane', 'made-up-other']) assert.ok(!text.includes(v) && !JSON.stringify(r).includes(v), v);
  assert.deepEqual(plist(w.file).EnvironmentVariables, { PATH: '/made/node/bin:/usr/bin:/bin', CUT0_SERVICE: '1', CUT0_PYTHON: '/made/python', CLAUDE_CONFIG_DIR: '/made/claude' });
  assert.match(r.lines.join('\n'), /CUT0_FIREWORKS_KEY and ANTHROPIC_API_KEY are set here and not kept in the file/);
});

test('when launchd does not load it, or cut0 does not come up, the install fails and says what is there now', async () => {
  for (const [answer, want] of [[{ code: 5, stdout: '', stderr: 'Bootstrap failed: 5: made up\n' }, /did not load it: Bootstrap failed: 5: made up\./], [{ timedOut: true }, /did not answer in time/], [{ missing: true }, /was not found/]]) {
    const w = world('unloaded', { loader: { answers: { bootstrap: () => answer } } });
    const r = await w.install();
    assert.equal(r.code, 1);
    assert.match(r.lines.join('\n'), want);
    assert.match(r.lines.join('\n'), /Nothing is installed now: the file was taken away again\.$/);
    assert.deepEqual(fs.readdirSync(w.agents), []);
  }
  // Each end a start can have: without a word, with its reason, and waiting for something.
  const said = { '': /it did not answer on port 4902, and its log says nothing/, 'cut0 did not start: the made-up reason.': /not installed: the made-up reason\.$/m, 'cut0 waits to start: the made-up port is taken.': /not installed: the made-up port is taken\.$/m };
  for (const [line, want] of Object.entries(said)) {
    const w = world('quiet');
    w.l.up = () => { if (line) fs.appendFileSync(path.join(w.data, 'daemon.log'), `2026-01-01T00:00:00.000Z ${line}\n`); return false; };
    const r = await w.install();
    assert.equal(r.code, 1);
    assert.match(r.lines.join('\n'), want);
    assert.equal(w.l.loaded, false, 'it is let go, not left to be started for ever');
    assert.deepEqual(fs.readdirSync(w.agents), []);
  }
  // Over one that works, that one is put back as it was and answers again.
  const w = world('back');
  await w.install();
  const text = fs.readFileSync(w.file, 'utf8');
  w.l.up = (job) => job.port === 4902;
  const r = await w.install({ port: 4903 });
  assert.equal(r.code, 1);
  assert.match(r.lines.join('\n'), /^The new cut0 did not come up, so it was not installed: [\s\S]*The earlier service was put back and is answering on http:\/\/localhost:4902\.$/);
  assert.equal(fs.readFileSync(w.file, 'utf8'), text);
  assert.deepEqual([w.l.loaded, w.l.runs.port], [true, 4902]);
  // Stopped in the middle, for example with Ctrl-C: the same.
  const halted = await w.install({ port: 4903, stopped: () => true, holder: async (d) => (w.l.runs.port === 4902 ? w.l.holder(d) : null) });
  assert.match(halted.lines.join('\n'), /not installed: the install was stopped before cut0 was up\.[\s\S]*put back and is answering/);
  assert.deepEqual([halted.code, fs.readFileSync(w.file, 'utf8')], [1, text]);
  // An old line in the log is not taken for this start's.
  fs.writeFileSync(path.join(w.data, 'daemon.log'), '2026-01-01T00:00:00.000Z cut0 did not start: an older reason.\n');
  w.l.up = () => true;
  assert.equal((await w.install({ port: 4903 })).code, 0);
  assert.equal(lastSaid(path.join(w.data, 'daemon.log')).why, 'an older reason.');
});

test('a start that reads a long log is waited for as long as it goes on, and says how far it is', async () => {
  const w = world('long');
  const t0 = Date.now();
  let done = 0;
  // Three times as long as a start may take that does not go on.
  const up = () => Date.now() - t0 > 1200;
  const holder = async (dir) => { const h = await w.l.holder(dir); return h && !up() ? { ...h, port: null, state: 'starting', doing: `It checks that its log is whole: ${done += 10} of 90,000 events.` } : h; };
  const said = [];
  const probe = async (port) => ({ state: w.l.loaded && up() && w.l.runs?.port === port ? 'cut0' : 'free' });
  const r = await w.install({ holder, probe, sayMs: 100, say: (l) => said.push(l) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.match(said[0], /^cut0 has started and reads its whole log first\. This waits for it\. It checks that its log is whole: \d+ of 90,000 events\.$/);
  assert.ok(said.length >= 4 && said.length <= 13, said.join('\n'));
  for (const l of said.slice(1)) assert.match(l, /^It checks that its log is whole: \d+ of 90,000 events\.$/);
  const look = await status({ ...w.base, port: 4902, probe: async () => ({ state: 'free' }), holder: async () => ({ pid: 77, port: null, state: 'starting', service: true, doing: 'It compares its tables with its log: 3 of 60 tables.' }) });
  assert.match(look.lines.join('\n'), /\ncut0 is still starting: it reads its log first\. It compares its tables with its log: 3 of 60 tables\.$/);
  // One that says the same for longer than that does not go on.
  const still = world('still');
  const stands = async (dir) => { const h = await still.l.holder(dir); return h && { ...h, port: null, state: 'starting', doing: 'It checks that its log is whole: 10 of 90,000 events.' }; };
  const no = await still.install({ holder: stands, probe: async () => ({ state: 'free' }) });
  assert.equal(no.code, 1);
  assert.match(no.lines.join('\n'), /it did not answer on port 4902 within/);
});

test('installed again, what is not named is kept, and another data folder has to be named', () => {
  const usual = { dataDir: '/made/usual', port: 4910 };
  assert.deepEqual(planInstall({ usual }), { dataDir: '/made/usual', port: 4910, serveArgs: [], lines: [] });
  const text = agentText({ node: '/n', cli: '/c', repo: '/r', port: 4902, dataDir: '/made/data', serveArgs: ['--keys', '/made/keys', '--footage', '/a', '--footage', '/b', '--max-runs', '2', '--remux-hevc'], pathVar: '/usr/bin' });
  const again = (given) => planInstall({ given, text, usual });
  assert.deepEqual(again({ _: [], footage: [], notes: [] }), { dataDir: '/made/data', port: 4902, serveArgs: ['--keys', '/made/keys', '--footage', '/a', '--footage', '/b', '--max-runs', '2', '--remux-hevc'], lines: [] });
  assert.deepEqual(again({ port: '4903', footage: ['/z'] }).serveArgs, ['--keys', '/made/keys', '--footage', '/z', '--max-runs', '2', '--remux-hevc']);
  assert.equal(again({ port: '4903' }).port, 4903);
  assert.match(again({ data: '/made/other' }).refused.join(' '), /--keys \/made\/keys\. Name the one for \/made\/other too: --keys <folder>\. Nothing was changed/);
  const moved = again({ data: '/made/other', keys: '/made/other-keys' });
  assert.deepEqual([moved.dataDir, moved.lines], ['/made/other', ['The data folder changes from /made/data to /made/other. The first one stays as it is.']]);
  assert.match(again({ 'accept-log': true }).refused[0], /is for one start/);
  assert.match(planInstall({ text: text.replace('--max-runs', '--from-later'), usual }).refused[0], /does not know: --from-later/);
  // The whole command for what is installed, from the cut0 that is here now.
  assert.equal(installCommand(text, { node: '/my node', cli: '/clone/cut0.mjs', agentsDir: '/made/agents', loader: '/made/loader' }),
    "'/my node' /clone/cut0.mjs service install --data /made/data --port 4902 --keys /made/keys --footage /a --footage /b --max-runs 2 --remux-hevc --agents /made/agents --loader /made/loader");
});

test('uninstall lets the agent go and removes its own file and nothing else', async () => {
  const w = world('uninstall', { loader: { slow: 2 } });
  fs.mkdirSync(w.agents, { recursive: true });
  fs.writeFileSync(path.join(w.agents, 'made.up.other.plist'), 'other');
  await w.install();
  fs.writeFileSync(path.join(w.data, 'cut0.db'), 'made up');
  w.l.calls.length = 0;
  const r = await uninstall(w.base);
  assert.equal(r.code, 0);
  assert.deepEqual(w.l.verbs(), ['print', 'bootout', 'print', 'print', 'print']);
  assert.match(r.lines.join('\n'), /^Removed .*\. cut0 no longer starts at login\.\nlaunchd let it go, so the cut0 it had started has stopped\.\nThe data folder, the key folder and the log are as they were\.$/);
  assert.deepEqual(fs.readdirSync(w.agents), ['made.up.other.plist']);
  assert.deepEqual(fs.readdirSync(w.data), ['cut0.db']);
  const again = await uninstall(w.base);
  assert.equal(again.code, 0);
  assert.match(again.lines.join('\n'), /^cut0 is not installed as a service: .* Nothing was changed\.$/);
  // Its file removed by hand while launchd still holds it: the step that lets it go is named.
  w.l.loaded = true;
  assert.match((await uninstall(w.base)).lines[1], new RegExp(`still holds .*launchctl bootout gui/${UID}/cut0\\.daemon$`));
});

test('uninstall says when launchd did not have it, did not let it go, or gave no answer', async () => {
  const run = async (o) => {
    const w = world('let-go', { loader: o });
    fs.mkdirSync(w.agents, { recursive: true });
    fs.writeFileSync(w.file, agentText({ port: 4902, dataDir: w.data, pathVar: '/usr/bin' }));
    const r = await uninstall({ ...w.base, letGoMs: 40 });
    assert.ok(!fs.existsSync(w.file));
    return [r.code, r.lines[1]];
  };
  assert.deepEqual(await run({}), [0, 'launchd did not have it loaded.']);
  const held = await run({ loaded: true, answers: { bootout: () => ({ code: 1, stdout: '', stderr: 'no' }) } });
  assert.equal(held[0], 1);
  assert.match(held[1], /runs until you log out\. To stop it now: launchctl bootout/);
  const silent = await run({ answers: { print: () => ({ missing: true }) } });
  assert.equal(silent[0], 1);
  assert.match(silent[1], /launchd could not be asked/);
});

test('status says whether it is installed, whether launchd runs it, and whether cut0 answers', async () => {
  const w = world('status');
  const ask = async (o = {}) => { const s = await status({ ...w.base, port: 4902, ...o }); return { s, said: s.lines.join('\n') }; };
  let a = await ask();
  assert.match(a.said, /^Not installed: .*\nNothing is answering on port 4902\.$/);
  a = await ask({ probe: async () => ({ state: 'cut0' }) });
  assert.match(a.said, /A cut0 with its own data folder is answering on port 4902\.$/);
  a = await ask({ probe: async () => ({ state: 'cut0' }), dataDir: w.data, holder: async () => ({ pid: 78, port: 4902, state: 'up' }) });
  assert.match(a.said, /cut0 is answering on port 4902, started by hand \(process 78\)\.$/);
  await w.install({ node: process.execPath, cli: service.CLI, port: 4905 });
  a = await ask();
  assert.match(a.said, /^Installed: .* on port 4905, with the data folder .*\nlaunchd has it loaded and running \(process 77\)\.\ncut0 is answering on port 4905\.$/);
  assert.deepEqual([a.s.installed, a.s.loaded, a.s.running, a.s.pid, a.s.port, a.s.data, a.s.answering, a.s.gone, a.s.code], [true, true, true, 77, 4905, w.data, true, null, 0]);
  a = await ask({ probe: async () => ({ state: 'free' }) });
  assert.match(a.said, /Nothing is answering on port 4905\. See .*daemon\.log for why\.$/);
  a = await ask({ probe: async () => ({ state: 'other' }) });
  assert.match(a.said, /Another program is answering on port 4905, not cut0\.$/);
  w.l.loaded = false;
  a = await ask();
  assert.match(a.said, /launchd has not loaded it/);
  a = await ask({ load: async () => ({ timedOut: true }), probe: async () => ({ state: 'cut0' }), holder: async () => ({ pid: 77, port: 4905, state: 'up', service: true }) });
  assert.match(a.said, /could not be asked/);
  assert.doesNotMatch(a.said, /by hand/, 'without launchd\'s answer nobody knows who started it');
  // What it says of a service that does not run, from the last word in its log.
  const idle = async () => ({ code: 0, stdout: '\tstate = not running\n', stderr: '' });
  for (const [line, want] of [['cut0 did not start: the made-up reason.', /it did not start: the made-up reason\. It is not tried again until your next login\./], ['cut0 stopped', /it was stopped\. It stays stopped until your next login\./], ['some line', /ended without saying why\. launchd starts it again within 30 seconds/]]) {
    fs.writeFileSync(path.join(w.data, 'daemon.log'), `2026-01-01T00:00:00.000Z ${line}\n`);
    a = await ask({ load: idle, probe: async () => ({ state: 'free' }), holder: async () => null });
    assert.match(a.said, want);
    assert.match(a.said, /To start it now: .* service install --data .* --port 4905/);
  }
  await w.install({ cli: '/made/up/cut0.mjs', node: process.execPath });
  a = await ask();
  assert.equal(a.s.gone, '/made/up/cut0.mjs');
  assert.match(a.said, /is no longer there\.\nTo put it right, from where cut0 is now: .*bin\/cut0\.mjs service install --data /);
});

test('started by launchd: what passes is waited for, what does not is said once and ends with 0, a crash keeps its trace', async () => {
  const before = Object.fromEntries(['SIGINT', 'SIGTERM', 'SIGHUP'].map((s) => [s, process.listeners(s)]));
  const run = async (start, o = {}) => {
    const said = { out: [], err: [], tries: 0 };
    const at = { port: 4902, data: path.join(ROOT, 'made-up-and-not-there'), named: [], check: async () => ({ checks: [] }) };
    const code = await runServe({ start: async () => { said.tries += 1; return start(said.tries); }, at, service: true, probe: async () => ({ state: 'free' }), waits: [1, 2], waitMs: 60, out: (l) => said.out.push(l.replace(/^\S+Z /, '')), err: (l) => said.err.push(l), exit: () => assert.fail('it ended by itself'), ...o });
    for (const [s, was] of Object.entries(before)) for (const l of process.listeners(s)) if (!was.includes(l)) process.removeListener(s, l);
    return { code, ...said };
  };
  const daemon = { stop: async () => {} };
  const busy = Object.assign(new Error('listen EADDRINUSE'), { code: 'EADDRINUSE' });
  let r = await run((n) => { if (n < 3) throw busy; return daemon; });
  assert.deepEqual([r.code, r.tries, r.out.length], [null, 3, 1], 'it says once what it waits for');
  assert.match(r.out[0], /^cut0 waits to start: /);
  r = await run(() => { throw Object.assign(new Error('cut0 will not start: the made-up disk is away.'), { passing: true }); });
  assert.equal(r.code, 0);
  assert.ok(r.tries > 2);
  assert.deepEqual([r.out.length, r.out[1]], [2, 'cut0 did not start: the made-up disk is away.']);
  let asked = 0;
  r = await run(() => daemon, { probe: async () => ({ state: (asked += 1) < 3 ? 'other' : 'free' }) });
  assert.deepEqual([r.code, r.tries], [null, 1], 'a port that becomes free');
  assert.match(r.out[0], /^cut0 waits to start: port 4902 is taken by another program\./);
  r = await run(() => { throw new Error('cut0 will not start: the made-up log does not match.'); });
  assert.deepEqual([r.code, r.tries, r.out], [0, 1, ['cut0 did not start: the made-up log does not match.']]);
  r = await run(() => { throw new TypeError('a made-up fault of cut0 itself'); });
  assert.deepEqual([r.code, r.tries], [0, 1]);
  assert.match(r.out[0], /^cut0 did not start: a made-up fault of cut0 itself/);
  assert.match(r.err[0], /TypeError: a made-up fault[\s\S]* at /);

  // A disk with no room: waited for as long as it takes, however SQLite says it, and said once. The same
  // number on a disk with room is a file that does not open, which no waiting mends.
  const sqlite = (errcode, words) => Object.assign(new Error(words), { code: 'ERR_SQLITE_ERROR', errcode });
  const here = { port: 4902, data: path.join(ROOT, 'made-up-and-not-there'), named: [], check: async () => ({ checks: [] }) };
  for (const [errcode, words] of [[14, 'unable to open database file'], [10, 'disk I/O error'], [13, 'database or disk is full']]) {
    const began = Date.now();
    r = await run(() => { if (Date.now() - began < 100) throw sqlite(errcode, words); return daemon; }, { at: { ...here, free: () => 1024 }, waitMs: 20 });
    assert.deepEqual([r.code, r.out.length], [null, 1], `${errcode}: ${r.out.join(' / ')}`);
    assert.match(r.out[0], /^cut0 waits to start: .*full.* It tries again until there is room\.$/);
  }
  r = await run(() => { throw sqlite(14, 'unable to open database file'); }, { at: { ...here, free: () => 1e12 } });
  assert.deepEqual([r.code, r.tries], [0, 1]);
});

test('the command, whole: install starts cut0 from the file alone, status and doctor see it, uninstall stops it', async () => {
  const dir = made('service-command');
  const at = (n) => path.join(dir, n);
  for (const n of ['home', 'launchd', 'chats']) fs.mkdirSync(at(n));
  const stub = at('loader');
  fs.writeFileSync(stub, `#!/bin/sh\nexec "${process.execPath}" "${path.join(ROOT, 'test', 'fixtures', 'stub-launchd.mjs')}" "${at('launchd')}" "$@"\n`, { mode: 0o700 });
  const running = () => { try { const pid = Number(fs.readFileSync(at('launchd/pid'), 'utf8')); process.kill(pid, 0); return pid; } catch { return null; } };
  closing.push(async () => { const pid = running(); if (pid) { process.kill(pid, 'SIGKILL'); await waitFor(() => !running()); } });
  const port = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => resolve(p)); }); });
  const cut0 = (args, env = {}) => new Promise((resolve) => {
    execFile(process.execPath, [service.CLI, ...args], { cwd: dir, env: { HOME: at('home'), TMPDIR: process.env.TMPDIR ?? '/tmp', PATH: '/usr/bin:/bin', CUT0_LANE_TOKEN: 'made-up-lane-token', ...env } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr, all: stdout + stderr }));
  });
  const mine = ['--agents', at('agents'), '--loader', stub];
  const opts = ['--data', 'cut0 data', '--keys', at('keys'), '--port', String(port), '--claude-projects', at('chats')];

  const r = await cut0(['service', 'install', ...opts, ...mine]);
  assert.equal(r.code, 0, r.all);
  assert.match(r.stdout, new RegExp(`it is answering on http://localhost:${port}\\.`));
  assert.deepEqual(await probePort(port), { state: 'cut0' });
  const job = plist(at(`agents/${AGENT_NAME}`));
  assert.deepEqual(job.ProgramArguments.slice(1), [service.CLI, 'serve', '--port', String(port), '--data', at('cut0 data'), '--keys', at('keys'), '--claude-projects', at('chats')]);
  assert.ok(path.isAbsolute(job.ProgramArguments[0]));
  assert.ok(!fs.readFileSync(at(`agents/${AGENT_NAME}`), 'utf8').includes('made-up-lane-token'));
  assert.equal(mode(at('cut0 data/daemon.log')), 0o600);
  assert.equal(mode(at('cut0 data')), 0o700);

  const s = await cut0(['service', 'status', '--json', ...mine]);
  assert.equal(s.code, 0, s.all);
  const { pid, ...facts } = JSON.parse(s.stdout);
  assert.equal(pid, running());
  assert.deepEqual(facts, { installed: true, file: at(`agents/${AGENT_NAME}`), foreign: false, loaded: true, running: true, gone: null, port, data: at('cut0 data'), answering: true, reason: null });
  const doc = JSON.parse((await cut0(['doctor', '--json', ...opts, '--agents', at('agents')])).stdout);
  assert.equal(doc.ok, true, JSON.stringify(doc.stops));
  assert.equal(doc.checks.find((c) => c.id === 'service').state, 'ready');
  assert.equal(doc.checks.find((c) => c.id === 'port').found, 'cut0');

  const again = await cut0(['service', 'install', '--max-runs', '1', ...mine]);
  assert.equal(again.code, 0, again.all);
  assert.match(again.stdout, /^Wrote again/);
  assert.notEqual(running(), pid, 'the old one was stopped and a new one started');
  assert.deepEqual(plist(at(`agents/${AGENT_NAME}`)).ProgramArguments, [...job.ProgramArguments, '--max-runs', '1'], 'the rest is kept');

  const u = await cut0(['service', 'uninstall', ...mine]);
  assert.equal(u.code, 0, u.all);
  assert.match(u.stdout, /launchd let it go, so the cut0 it had started has stopped\./);
  assert.equal(running(), null);
  assert.deepEqual(await probePort(port), { state: 'free' });
  assert.deepEqual(fs.readdirSync(at('agents')), []);
  assert.ok(fs.existsSync(at('cut0 data/cut0.db')) && fs.existsSync(at('keys/log.key')));
  assert.ok(!fs.existsSync(at('home/Library/LaunchAgents')), 'the home folder\'s own agents folder was not made');
  const verbs = fs.readFileSync(at('launchd/calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(verbs.find(([v]) => v === 'bootstrap'), ['bootstrap', `gui/${process.getuid()}`, at(`agents/${AGENT_NAME}`)]);

  // What it refuses, with exit 2 and the fix on stderr.
  const other = http.createServer((q, res) => res.end('something else')).listen(0, '127.0.0.1');
  await new Promise((resolve) => other.once('listening', resolve));
  const taken = await cut0(['service', 'install', '--data', at('cut0 data'), '--keys', at('keys'), '--port', String(other.address().port), ...mine]);
  other.close();
  for (const [x, want] of [
    [taken, /Another program is answering on port/],
    [await cut0(['service', 'install', ...opts, '--accept-log', ...mine]), /--accept-log is for one start/],
    [await cut0(['service', 'install', ...opts, ...mine, '--board']), /--board needs a value/],
    [await cut0(['service', 'install', ...opts, ...mine, '--bord', at('x')]), /--bord is not an option of service install\. Did you mean --board\?/],
    [await cut0(['service', 'install', ...opts, '--keys', at('cut0 data/keys'), ...mine]), /cannot start yet[\s\S]*Key folder:/],
    [await cut0(['service', 'restart', ...mine]), /usage: cut0 service install/],
  ]) {
    assert.equal(x.code, 2, x.all);
    assert.match(x.stderr, want);
    assert.equal(x.stdout, '');
  }
  assert.deepEqual(fs.readdirSync(at('agents')), []);
  const none = await cut0(['service', 'status', '--port', String(port), ...mine]);
  assert.match(none.stdout, /^Not installed: /);
});
