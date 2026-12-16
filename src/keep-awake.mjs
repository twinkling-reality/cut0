// Keep-awake: hold a macOS sleep assertion (/usr/bin/caffeinate -i -s -w <pid>) only while
// unattended work is actively running, releasing it immediately via SIGTERM when idle or when the
// daemon stops. Because -w ties the assertion to the daemon's PID in the kernel, even a hard
// SIGKILL of the daemon releases sleep prevention automatically.
import fs from 'node:fs';
import { spawn } from 'node:child_process';

export const DEFAULT_CAFFEINATE = '/usr/bin/caffeinate';
const KILL_GRACE_MS = 1500;

export function createKeepAwake({
  spawnFn = spawn,
  command = DEFAULT_CAFFEINATE,
  pid = process.pid,
  exists = fs.existsSync,
  log = () => {},
} = {}) {
  let heldCount = 0;
  let syncedCount = 0;
  let syncedEnabled = false;
  let child = null;
  let stopping = false;
  let missingLogged = false;
  const exiting = new Set();

  const effectiveCount = () => heldCount + (syncedEnabled ? syncedCount : 0);

  function killChild(target) {
    if (!target) return Promise.resolve();
    let doneResolve;
    const done = new Promise((r) => { doneResolve = r; });
    let finished = false;
    let fallback = null;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (fallback) clearTimeout(fallback);
      exiting.delete(done);
      doneResolve();
    };
    exiting.add(done);
    if (target.exitCode !== null && target.exitCode !== undefined) {
      finish();
      return done;
    }
    target.ref?.();
    target.once?.('exit', finish);
    target.once?.('close', finish);
    target.once?.('error', finish);
    try { target.kill?.('SIGTERM'); } catch { finish(); return done; }
    fallback = setTimeout(() => {
      try { target.kill?.('SIGKILL'); } catch { /* gone */ }
      finish();
    }, KILL_GRACE_MS);
    fallback.unref?.();
    return done;
  }

  function startChild() {
    if (child || stopping) return;
    if (command === DEFAULT_CAFFEINATE && !exists(command)) {
      if (!missingLogged) {
        missingLogged = true;
        log(`keep-awake: ${command} is not available on this machine; sleep assertion disabled`);
      }
      return;
    }
    try {
      const c = spawnFn(command, ['-i', '-s', '-w', String(pid)], { stdio: 'ignore' });
      c.unref?.();
      child = c;
      c.on?.('error', (e) => {
        if (child === c) child = null;
        log(`keep-awake: ${e.message}`);
      });
      c.on?.('exit', () => {
        if (child === c) child = null;
      });
    } catch (e) {
      log(`keep-awake: could not start ${command}: ${e.message}`);
    }
  }

  function releaseChild() {
    if (!child) return Promise.resolve();
    const target = child;
    child = null;
    return killChild(target);
  }

  function reconcile() {
    if (stopping || effectiveCount() <= 0) {
      releaseChild();
      return;
    }
    startChild();
  }

  function acquire() {
    if (stopping) return () => {};
    heldCount += 1;
    reconcile();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      release();
    };
  }

  function release() {
    if (heldCount > 0) heldCount -= 1;
    reconcile();
  }

  function sync(activeCount, enabled = true) {
    syncedCount = Number.isInteger(activeCount) && activeCount > 0 ? activeCount : 0;
    syncedEnabled = enabled === true;
    reconcile();
  }

  async function stop() {
    stopping = true;
    heldCount = 0;
    syncedCount = 0;
    syncedEnabled = false;
    await releaseChild();
    if (exiting.size) await Promise.all([...exiting]);
  }

  return {
    get active() { return child !== null; },
    get count() { return effectiveCount(); },
    get pid() { return child?.pid ?? null; },
    acquire,
    release,
    sync,
    stop,
  };
}
