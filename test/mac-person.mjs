// A made-up person who uses cut0 through the Mac app's keeper (mac/keeper.mjs) or by hand, for the tests
// of both: a home of their own, and the real command from a copy laid out as in the app (ENGINE) or as a
// clone (CLONE).
import { after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, tmpDir, waitFor } from './helpers.mjs';

export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
export const copies = tmpDir('mac-keeper');
const closing = [];
after(async () => { for (const f of closing.reverse()) await f(); fs.rmSync(copies, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const copyTo = (to) => { for (const d of ['bin', 'src', 'native', 'tools', 'mac', 'skills', 'package.json']) fs.cpSync(path.join(ROOT, d), path.join(to, d), { recursive: true }); return to; };
export const ENGINE = copyTo(path.join(copies, 'cut0.app', 'Contents', 'Resources', 'engine'));
export const CLONE = copyTo(path.join(copies, 'by-hand', 'cut0'));

// A person with a home of their own. app() is the Mac app's side of the keeper.
export function person(name) {
  const home = path.join(tmpDir(`keeper-${name}`), 'home');
  fs.mkdirSync(home);
  const env = { HOME: home, TMPDIR: process.env.TMPDIR ?? '/tmp', PATH: process.env.PATH, USER: 'made-up' };
  const p = { home, env, library: path.join(home, 'Library', 'Application Support', 'cut0'), all: [] };
  p.data = path.join(p.library, 'data');
  p.start = (script, args, stdio) => { const c = spawn(process.execPath, [script, ...args], { env, cwd: home, stdio }); p.all.push(c); c.ended = new Promise((r) => c.once('exit', (code, sig) => r(code ?? sig))); return c; };
  p.app = (port, more = []) => {
    const c = p.start(path.join(ENGINE, 'mac', 'keeper.mjs'), ['--port', String(port), ...more], ['pipe', 'pipe', 'inherit']);
    const a = { child: c, said: [], now: () => a.said.at(-1) ?? null, say: (w) => c.stdin.write(`${w}\n`), quit: () => { c.stdin.end(); return c.ended; } };
    let rest = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { const l = (rest + d).split('\n'); rest = l.pop(); for (const x of l) a.said.push(JSON.parse(x)); });
    a.is = (state, more2 = () => true) => waitFor(() => (a.now()?.state === state && more2(a.now()) ? a.now() : null), { timeoutMs: 60000, everyMs: 20 }).catch(() => { throw new Error(`not ${state}: ${JSON.stringify(a.said)}\n${p.log()}`); });
    return a;
  };
  p.byHand = (port, args = []) => p.start(path.join(CLONE, 'bin', 'cut0.mjs'), ['serve', '--port', String(port), ...args], 'ignore');
  p.note = (dir = p.data) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'running.json'), 'utf8')); } catch { return null; } };
  p.log = (dir = p.data) => { try { return fs.readFileSync(path.join(dir, 'daemon.log'), 'utf8').replace(/#code=\S+/g, '#code=(left out)'); } catch { return ''; } };
  closing.push(async () => {
    for (const c of p.all) { if (c.exitCode === null && c.signalCode === null) { c.stdin?.end(); c.kill('SIGTERM'); } await c.ended; }
    fs.rmSync(path.dirname(home), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return p;
}
export const link = (s) => /^http:\/\/localhost:(\d+)\/#code=/.exec(fs.readFileSync(path.join(s.keys, 'board-link'), 'utf8'))?.[1];
