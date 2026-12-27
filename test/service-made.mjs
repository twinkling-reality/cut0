// A made-up home for the tests that run the real command: folders of the test's own, a stand-in for
// launchd (fixtures/stub-launchd.mjs), and cut0 started by hand or by that stand-in. Nothing here
// looks at the home folder of whoever runs the tests, at ~/Library/LaunchAgents or at launchctl.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { BIN_DIR, tmpDir, waitFor, ROOT } from './helpers.mjs';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
export const isUp = async (port) => { try { return (await fetch(`http://127.0.0.1:${port}/api/status`)).status === 401; } catch { return false; } };
// The command always runs from a copy of this clone in which cut0's own default port is another one:
// whatever a test leaves out, and however wrong the code under test is, nothing here can ask for,
// look at or start anything on the port or in the data folder of a cut0 that is really in use.
const REAL_PORT = '4756';
export const OWN_PORT = String(await freePort());
function copyOf(to) {
  fs.mkdirSync(to, { recursive: true });
  for (const n of ['bin', 'src', 'native', 'tools', 'scripts', 'docs', 'package.json']) fs.cpSync(path.join(ROOT, n), path.join(to, n), { recursive: true });
  for (const n of ['bin/cut0.mjs', 'scripts/dev.zsh', ...fs.readdirSync(path.join(to, 'src')).filter((f) => f.endsWith('.mjs')).map((f) => `src/${f}`)]) {
    const file = path.join(to, n);
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes(REAL_PORT)) fs.writeFileSync(file, text.replaceAll(REAL_PORT, OWN_PORT));
  }
  return path.join(to, 'bin', 'cut0.mjs');
}
const copies = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-made-copy-')));
process.on('exit', () => fs.rmSync(copies, { recursive: true, force: true }));
export const CLI = copyOf(path.join(copies, 'cut0'));
export const HERE = path.dirname(path.dirname(CLI));

const going = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// A one-time link is never kept in a failing test's output.
export const unlink = (text) => String(text).replace(/#code=\S+/g, '#code=(left out)');

export function world(name, { speed = 10 } = {}) {
  const dir = tmpDir(name);
  const at = (n) => path.join(dir, n);
  for (const n of ['home', 'launchd', 'chats']) fs.mkdirSync(at(n));
  const clone = (folder) => copyOf(path.join(dir, folder, 'cut0'));
  fs.writeFileSync(at('launchd/speed'), String(speed));
  fs.writeFileSync(at('loader'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(ROOT, 'test', 'fixtures', 'stub-launchd.mjs')}" "${at('launchd')}" "$@"\n`, { mode: 0o700 });
  const env = { HOME: at('home'), TMPDIR: process.env.TMPDIR ?? '/tmp', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
  const w = {
    dir, at, env, clone,
    data: at('cut0 data'), keys: at('keys'),
    mine: ['--agents', at('agents'), '--loader', at('loader')],
    agent: at('agents/cut0.daemon.plist'),
    hands: [],
  };
  w.base = ['--data', w.data, '--keys', w.keys, '--claude-projects', at('chats')];
  w.cut0 = (args, { more = {}, cli = CLI } = {}) => new Promise((resolve) => {
    execFile(process.execPath, [cli, ...args], { cwd: dir, env: { ...env, ...more }, maxBuffer: 1 << 26 }, (err, stdout, stderr) => resolve({ code: err ? err.code ?? err.signal : 0, stdout, stderr, all: unlink(stdout + stderr) }));
  });
  w.service = (what, args = [], o = {}) => w.cut0(['service', what, ...args, ...w.mine], o);
  // cut0 serve as a person starts it, its output kept apart. Resolves when it answers or has ended.
  w.serve = async (args, port, { wait = true, log = at('hand.log'), more = {} } = {}) => {
    const out = fs.openSync(log, 'a');
    const child = spawn(process.execPath, [CLI, 'serve', '--port', String(port), ...args], { cwd: dir, env: { ...env, CUT0_EXTRACT_CACHE: BIN_DIR, ...more }, stdio: ['ignore', out, out] }); // it makes the program that looks at footage soon after it is up: one for all tests
    fs.closeSync(out);
    w.hands.push(child);
    child.ended = new Promise((resolve) => child.once('exit', (code, signal) => resolve(code ?? signal)));
    child.over = () => child.exitCode !== null || child.signalCode !== null;
    if (wait) await waitFor(async () => child.over() || await isUp(port), { timeoutMs: 30000, everyMs: 25 });
    return child;
  };
  w.stop = async (child, signal = 'SIGTERM') => { if (!child.over()) child.kill(signal); return child.ended; };
  w.handLog = () => { try { return unlink(fs.readFileSync(at('hand.log'), 'utf8')); } catch { return ''; } };
  w.daemonLog = (data = w.data) => { try { return unlink(fs.readFileSync(path.join(data, 'daemon.log'), 'utf8')); } catch { return ''; } };
  w.api = (port, data = w.data) => async (method, route, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { authorization: `Bearer ${fs.readFileSync(path.join(data, 'lead.token'), 'utf8').trim()}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  w.mint = async (port, lane, data) => (await w.api(port, data)('POST', '/api/tokens', { lane, scopes: ['read'] })).status;
  // The log as it stands, read with no cut0 on it or beside one: how many events, and their tokens' lanes.
  w.events = (data = w.data) => { const db = new DatabaseSync(path.join(data, 'cut0.db'), { readOnly: true }); try { return db.prepare('SELECT count(*) AS n FROM events').get().n; } finally { db.close(); } };
  w.lanes = (data = w.data) => { const db = new DatabaseSync(path.join(data, 'cut0.db'), { readOnly: true }); try { return db.prepare("SELECT json_extract(payload, '$.lane') AS lane FROM events WHERE kind = 'token'").all().map((r) => r.lane); } finally { db.close(); } };
  w.launchd = {
    pid: () => { const pid = Number((() => { try { return fs.readFileSync(at('launchd/pid'), 'utf8'); } catch { return 0; } })()); return pid > 0 && going(pid) ? pid : null; },
    loaded: () => { const pid = Number((() => { try { return fs.readFileSync(at('launchd/launchd'), 'utf8'); } catch { return 0; } })()); return pid > 0 && going(pid); },
    runs: () => { try { return Number(fs.readFileSync(at('launchd/runs'), 'utf8')); } catch { return 0; } },
    load: () => new Promise((resolve) => execFile(at('loader'), ['bootstrap', 'gui/1', w.agent], { env }, (err) => resolve(err ? err.code : 0))),
    leave: async () => {
      const pid = Number((() => { try { return fs.readFileSync(at('launchd/launchd'), 'utf8'); } catch { return 0; } })());
      if (pid > 0 && going(pid)) { process.kill(pid, 'SIGTERM'); await waitFor(() => !going(pid), { timeoutMs: 30000 }); }
    },
  };
  // Everything started here is ended, and the folder goes.
  w.end = async () => {
    await w.launchd.leave();
    for (const c of w.hands) await w.stop(c, 'SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  return w;
}
