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

const { install, uninstall, status, agentText, readAgent, agentState, serveArgsOf, servicePath, lastingNode, AGENT_NAME, LABEL, MARK } = service;
const UID = 4242;
const mode = (f) => fs.statSync(f).mode & 0o777;
const plist = (file) => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' }));
const closing = [];
after(async () => { for (const f of closing.reverse()) await f(); });
// A folder of the test's, taken away at the end.
const made = (name) => { const dir = tmpDir(name); closing.push(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

// A loader that keeps what it was asked and holds the agent as launchd would: loaded by bootstrap,
function loader({ loaded = false, slow = 0, answers = {} } = {}) {
  const l = { calls: [], loaded, left: null };
  l.load = async (args) => {
    l.calls.push(args);
    const own = answers[args[0]];
    if (own) return own(l);
    if (args[0] === 'print') {
      if (l.left !== null && l.left-- <= 0) { l.loaded = false; l.left = null; }
      return l.loaded ? { code: 0, stdout: `${args[1]} = {\n\tstate = running\n\tpid = 77\n}\n`, stderr: '' } : { code: 113, stdout: '', stderr: 'Could not find service' };
    }
    if (args[0] === 'bootstrap') { l.loaded = true; return { code: 0, stdout: '', stderr: '' }; }
    if (args[0] === 'bootout') { if (!l.loaded) return { code: 3, stdout: '', stderr: 'No such process' }; l.left = slow; return { code: 0, stdout: '', stderr: '' }; }
    return assert.fail(`the loader was asked ${args}`);
  };
  l.verbs = () => l.calls.map((c) => c[0]);
  return l;
}
const READY = { checks: [{ id: 'data', name: 'Data folder', required: true, state: 'ready' }, { id: 'port', name: 'Port', required: true, state: 'ready', found: 'free' }] };
const portIs = (found) => ({ checks: READY.checks.map((c) => (c.id === 'port' ? { ...c, found, state: found === 'other' ? 'missing' : 'ready' } : c)) });
function world(name, over = {}) {
  const dir = made(`service-${name}`);
  const l = loader(over.loader);
  const w = { dir, l, agents: path.join(dir, 'Library', 'LaunchAgents'), data: path.join(dir, 'cut0-data') };
  w.file = path.join(w.agents, AGENT_NAME);
  w.base = { agentsDir: w.agents, load: l.load, uid: UID, probe: async () => ({ state: l.loaded ? 'cut0' : 'free' }), everyMs: 5, letGoMs: 400, answerMs: 30 };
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
    EnvironmentVariables: { PATH: '/made/bin:/usr/bin', CUT0_PYTHON: '/made/python' },
    WorkingDirectory: '/made/cut0', RunAtLoad: true, KeepAlive: true, ProcessType: 'Interactive', Nice: 10, Umask: 0o077,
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
  for (const k of ['accept-log', 'verify-full']) assert.match(serveArgsOf({ [k]: true }).refused, new RegExp(`^--${k} is for one start`));
  // Every option serve takes is either kept or refused here, so a new one is not dropped unsaid.
  const serve = /case 'serve': \{([\s\S]*?)\n    case 'demo'/.exec(fs.readFileSync(path.join(ROOT, 'bin', 'cut0.mjs'), 'utf8'))[1];
  const taken = new Set([...serve.matchAll(/\ba\.(\w+)|\ba\['([\w-]+)'\]/g)].map((m) => m[1] ?? m[2]));
  assert.ok(taken.size > 15);
  for (const k of taken) {
    if (k === 'data' || k === 'port') continue;
    const value = ['remux-hevc', 'accept-log', 'verify-full'].includes(k) ? true : ['footage', 'notes'].includes(k) ? ['/v'] : '/v';
    const r = serveArgsOf({ [k]: value });
    assert.ok(r.refused || r.args.includes(`--${k}`), `serve's --${k}`);
  }
});

test('the PATH holds node, the folders of the tools that were found, and the system\'s', async () => {
  const at = { ffmpeg: '/made/tools/ffmpeg', claude: '/made/agent/claude', python3: '/usr/bin/python3' };
  assert.equal(await servicePath({ node: '/made/node/bin/node', which: async (n) => at[n] ?? null }),
    '/made/node/bin:/made/tools:/usr/bin:/made/agent:/opt/homebrew/bin:/usr/local/bin:/bin:/usr/sbin:/sbin');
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
  assert.deepEqual(w.l.calls, [['print', `gui/${UID}/${LABEL}`], ['bootstrap', `gui/${UID}`, w.file]]);
  const said = r.lines.join('\n');
  assert.ok(said.startsWith(`Wrote ${w.file}: a launch agent named cut0.daemon.`));
  for (const part of [`Made the data folder ${w.data}`, 'It runs: /made/node/bin/node /made/cut0/bin/cut0.mjs serve --port 4902', `${w.data}/daemon.log`, 'It is answering on http://localhost:4902.', `To undo: /made/node/bin/node /made/cut0/bin/cut0.mjs service uninstall --agents ${w.agents}`]) assert.ok(said.includes(part), part);
  assert.ok((await agentState(w.agents)).ours);
});

test('installed again, the new file is written and the old agent is let go before the new one is loaded', async () => {
  const w = world('again', { loader: { slow: 3 } });
  await w.install();
  w.l.calls.length = 0;
  const r = await w.install({ port: 4903, checks: async () => portIs('free') });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines[0], /^Wrote again /);
  assert.deepEqual(w.l.verbs(), ['print', 'bootout', 'print', 'print', 'print', 'print', 'bootstrap']);
  assert.equal(readAgent(fs.readFileSync(w.file, 'utf8')).port, 4903);
  // Its own running cut0 does not stand in the way of installing again.
  assert.equal((await w.install({ checks: async () => portIs('cut0') })).code, 0);
  w.l.calls.length = 0;
  const stuck = await w.install({ load: async (a) => { w.l.calls.push(a); return { code: 0, stdout: '', stderr: '' }; } });
  assert.equal(stuck.code, 1);
  assert.match(stuck.lines[0], /has not let the cut0 it had started go/);
  assert.ok(!w.l.verbs().includes('bootstrap'));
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
  await refused({ checks: async () => portIs('other') }, /Another program is answering on port 4902/);
  await refused({ checks: async () => portIs('cut0') }, /started by hand, so nothing was installed[\s\S]*dev\.zsh stop/);
  for (const port of [0, 70000, NaN, '4902']) await refused({ port }, /is not a port/);
  await refused({ serveArgs: ['--keys', '/made\nup'] }, /line break/);
  assert.ok(!w.l.verbs().some((v) => v !== 'print'));
  // What the caller must give has no default, so leaving it out can never reach the real folder.
  for (const k of ['agentsDir', 'load', 'uid']) {
    for (const f of [install, uninstall, status]) await assert.rejects(f({ ...w.opts, [k]: undefined }), new RegExp(`${k} must be given`));
  }
});

test('no key or token of the environment is in the file or in what install says; the ones left out are named', async () => {
  const w = world('secrets');
  const env = { CUT0_FIREWORKS_KEY: 'made-up-fireworks', ANTHROPIC_API_KEY: 'made-up-anthropic', CUT0_LANE_TOKEN: 'made-up-lane', SOME_TOKEN: 'made-up-other', CUT0_PYTHON: '/made/python', CLAUDE_CONFIG_DIR: '/made/claude' };
  const r = await w.install({ env });
  const text = fs.readFileSync(w.file, 'utf8');
  for (const v of ['made-up-fireworks', 'made-up-anthropic', 'made-up-lane', 'made-up-other']) assert.ok(!text.includes(v) && !JSON.stringify(r).includes(v), v);
  assert.deepEqual(plist(w.file).EnvironmentVariables, { PATH: '/made/node/bin:/usr/bin:/bin', CUT0_PYTHON: '/made/python', CLAUDE_CONFIG_DIR: '/made/claude' });
  assert.match(r.lines.join('\n'), /CUT0_FIREWORKS_KEY and ANTHROPIC_API_KEY are set here and not kept in the file/);
});

test('when launchd does not load it, or cut0 does not answer yet, install says so', async () => {
  for (const [answer, want] of [[{ code: 5, stdout: '', stderr: 'Bootstrap failed: 5: made up\n' }, /\(Bootstrap failed: 5: made up\)/], [{ timedOut: true }, /did not answer in time/], [{ missing: true }, /was not found/]]) {
    const w = world('unloaded', { loader: { answers: { bootstrap: () => answer } } });
    const r = await w.install();
    assert.equal(r.code, 1);
    assert.match(r.lines.join('\n'), want);
    assert.match(r.lines.join('\n'), /The file is in place and loads at your next login/);
    assert.ok(fs.existsSync(w.file));
  }
  const w = world('quiet');
  const r = await w.install({ probe: async () => ({ state: 'free' }) });
  assert.equal(r.code, 0);
  assert.equal(r.answering, false);
  assert.match(r.lines.join('\n'), /It has not answered on port 4902 yet: see that log/);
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
  assert.match(a.said, /cut0 is answering on port 4902, started by hand\.$/);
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
  a = await ask({ load: async () => ({ timedOut: true }) });
  assert.match(a.said, /could not be asked/);
  await w.install({ cli: '/made/up/cut0.mjs', node: process.execPath });
  a = await ask();
  assert.equal(a.s.gone, '/made/up/cut0.mjs');
  assert.match(a.said, /is no longer there\. Run the install again/);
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
  assert.match(r.stdout, new RegExp(`It is answering on http://localhost:${port}\\.`));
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
  assert.deepEqual(facts, { installed: true, file: at(`agents/${AGENT_NAME}`), foreign: false, loaded: true, running: true, gone: null, port, data: at('cut0 data'), answering: true });
  const doc = JSON.parse((await cut0(['doctor', '--json', ...opts, '--agents', at('agents')])).stdout);
  assert.equal(doc.ok, true, JSON.stringify(doc.stops));
  assert.equal(doc.checks.find((c) => c.id === 'service').state, 'ready');
  assert.equal(doc.checks.find((c) => c.id === 'port').found, 'cut0');

  const again = await cut0(['service', 'install', ...opts, '--max-runs', '1', ...mine]);
  assert.equal(again.code, 0, again.all);
  assert.match(again.stdout, /^Wrote again/);
  assert.notEqual(running(), pid, 'the old one was stopped and a new one started');
  assert.ok(plist(at(`agents/${AGENT_NAME}`)).ProgramArguments.includes('--max-runs'));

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
