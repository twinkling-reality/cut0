// The lookups `cut0 doctor` and `cut0 service` make on this Mac: a program on the PATH, a program's
// answer, and what answers on a port. Each has a time limit and none of them writes, fetches or
// installs anything. Only Node's own modules are imported here, and loopback.mjs, which does the same, so
// this file loads on an older Node too and the doctor can still say that Node is too old.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { LOOPBACK, isNotHere } from './loopback.mjs';

// What is kept of a program's answer: a version line is short, and nothing longer is ever shown.
export const OUTPUT_MAX = 64 * 1024;

// A word as a shell takes it, so a printed command works with a space in a path.
export const quoted = (s) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? String(s) : `'${String(s).replace(/'/g, "'\\''")}'`);

// The programs still going. Each runs in a process group of its own, so one that is stopped takes
// what it started with it, and the last of them go when this process ends.
const live = new Set();
const stopGroup = (child) => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } };
let hooked = false;

// The first program of that name in the PATH's folders, or null. A name with a slash is a path.
export async function whichOn(name, pathVar = process.env.PATH ?? '') {
  const runnable = async (file) => {
    try {
      await fsp.access(file, fs.constants.X_OK);
      return (await fsp.stat(file)).isFile();
    } catch { return false; }
  };
  if (name.includes('/')) return (await runnable(name)) ? path.resolve(name) : null;
  for (const dir of String(pathVar).split(':')) {
    if (!dir.startsWith('/')) continue;
    const file = path.join(dir, name);
    if (await runnable(file)) return file;
  }
  return null;
}

// What of this environment a program asked for its answer is given: what it needs to run and to find
// its own files. A key or a token set here is never handed on.
const PLAIN = /^(PATH|HOME|TMPDIR|USER|LOGNAME|SHELL|LANG|LC_\w+|TZ|DEVELOPER_DIR|SDKROOT|TOOLCHAINS|PYTHONHOME|PYTHONPATH|VIRTUAL_ENV|CONDA_PREFIX|__CF_USER_TEXT_ENCODING)$/;
export const plainEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => PLAIN.test(k)));

// Run a program and wait for its answer, with nothing on its stdin. It never throws:
// { code, stdout, stderr } when it ran, { missing: true } when there is no such program,
// { timedOut: true } when it was stopped at the limit, or by the caller's signal (SIGKILL to it and
// what it started, so nothing is left running).
export function runProgram(cmd, args = [], { timeoutMs = 5000, env = plainEnv(), signal } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env });
    } catch (e) {
      resolve(e?.code === 'ENOENT' || e?.code === 'EACCES' ? { missing: true } : { code: null, stdout: '', stderr: String(e?.message ?? e) });
      return;
    }
    if (!hooked) { hooked = true; process.on('exit', () => { for (const c of live) stopGroup(c); }); }
    if (child.pid) live.add(child);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const end = () => {
      timedOut = true;
      if (child.pid) stopGroup(child);
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const timer = setTimeout(end, timeoutMs);
    if (signal?.aborted) end();
    else signal?.addEventListener('abort', end, { once: true });
    child.stdout.on('data', (c) => { if (stdout.length < OUTPUT_MAX) stdout += c; });
    child.stderr.on('data', (c) => { if (stderr.length < OUTPUT_MAX) stderr += c; });
    child.on('error', (e) => {
      live.delete(child);
      clearTimeout(timer);
      signal?.removeEventListener('abort', end);
      resolve(e?.code === 'ENOENT' || e?.code === 'EACCES' ? { missing: true } : { code: null, stdout, stderr: String(e?.message ?? e) });
    });
    child.on('close', (code) => {
      live.delete(child);
      clearTimeout(timer);
      signal?.removeEventListener('abort', end);
      resolve(timedOut ? { timedOut: true } : { code, stdout: stdout.slice(0, OUTPUT_MAX), stderr: stderr.slice(0, OUTPUT_MAX) });
    });
  });
}

// What answers on a port of this Mac: { state: 'free' } when nothing listens there, 'cut0' when it
// is the daemon (it refuses a request with no token in its own name), 'other' for anything else,
// with silent: true when it took the connection and said nothing in time. Both addresses the Mac has for
// itself are asked (loopback.mjs): what has one of them alone has the port, and a cut0 beside which another
// program has the other one is cut0 with beside: true. One GET with no token and no body to each: nothing is
// written and nothing is read from the daemon.
export async function probePort(port, { timeoutMs = 3000 } = {}) {
  const [first, second] = await Promise.all(LOOPBACK.map((host) => asked(host, port, timeoutMs)));
  const other = [first, second].find((r) => r.state === 'other');
  if (first.state === 'cut0' || second.state === 'cut0') return { state: 'cut0', ...(other ? { beside: true } : {}) };
  return other ?? { state: 'free' };
}
function asked(host, port, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const end = (r) => { if (!done) { done = true; clearTimeout(timer); req.destroy(); resolve(r); } };
    const req = http.request({ host, port, path: '/api/status', method: 'GET', headers: { host: `${host.includes(':') ? `[${host}]` : host}:${port}` } }, (res) => {
      res.resume();
      end({ state: [401, 503].includes(res.statusCode) && /realm="cut0"/.test(String(res.headers['www-authenticate'] ?? '')) ? 'cut0' : 'other' });
    });
    const timer = setTimeout(() => end({ state: 'other', silent: true }), timeoutMs);
    req.on('error', (e) => end({ state: e?.code === 'ECONNREFUSED' || isNotHere(e) ? 'free' : 'other' }));
    req.end();
  });
}
