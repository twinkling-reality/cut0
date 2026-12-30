// The places of This Mac, as files, so that cut0 and every `cut0 run` share one line whether or not
// cut0 is running. A folder with two folders in it:
//   line/<0 or 1><when>-<process>-<n>   who waits, the first in front ('0': the owner waits for it)
//   places/<n>                          a place that is taken, n from 1 to the number of jobs at once
//   places/now-<...>                    work that does not wait for a place but fills one (what the
//                                       owner pressed play on)
// Each file says whose it is: { pid, at, kind }. One whose process has ended is nobody's, and the next
// who looks takes it away.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const aborted = () => Object.assign(new Error('the wait for a place was stopped'), { name: 'AbortError' });
// A file that was made but not yet written in is whole within this time.
const WRITTEN_MS = 5000;

function alivePid(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
// When a process started, in ms; null when it cannot be told.
function startOf(pid) {
  try {
    const t = Date.parse(execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000, env: { LC_ALL: 'C' } }).trim());
    return Number.isFinite(t) ? t : null;
  } catch { return null; }
}

export function createPlaces({ dir, every = 250, pid = process.pid, now = Date.now, alive = alivePid, started = startOf, bootedAt = () => Date.now() - os.uptime() * 1000 } = {}) {
  const lineDir = path.join(dir, 'line');
  const placesDir = path.join(dir, 'places');
  const pokes = new Set();
  let count = 0;
  let broken = null;
  // Where the folder cannot be written, the places are counted in this process alone.
  let own = 0;

  function ready() {
    try {
      for (const d of [lineDir, placesDir]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
      broken = null;
    } catch (e) { broken = e; }
    return !broken;
  }
  // Whether the process of a file still runs, and is the one that wrote it: a number is used again.
  const sure = new Map();
  function live(file) {
    let at;
    let text;
    try { at = fs.statSync(file).mtimeMs; text = fs.readFileSync(file, 'utf8'); } catch { return null; }
    let m = null;
    try { m = JSON.parse(text); } catch { /* just made */ }
    if (!m) return now() - at < WRITTEN_MS ? {} : null;
    if (!alive(m.pid) || m.at < bootedAt() - 60000) return null;
    if (m.pid !== pid) {
      const key = `${file}\0${m.pid}\0${m.at}`;
      if (!sure.has(key)) { const s = started(m.pid); sure.set(key, s === null || s <= m.at + 2000); }
      if (!sure.get(key)) return null;
    }
    return m;
  }
  function listed(folder) {
    let names = [];
    try { names = fs.readdirSync(folder).sort(); } catch { return []; }
    return names.filter((n) => {
      const file = path.join(folder, n);
      if (live(file)) return true;
      try { fs.unlinkSync(file); } catch { /* another one did */ }
      return false;
    });
  }
  const put = (file, kind) => {
    try { fs.writeFileSync(file, JSON.stringify({ pid, at: now(), kind }), { flag: 'wx', mode: 0o600 }); return true; } catch (e) {
      if (e.code === 'EEXIST') return false;
      throw e;
    }
  };
  const poke = () => { for (const w of [...pokes]) w(); };
  // A moment, shorter when a place comes free here or the wait is stopped.
  const nap = (signal) => new Promise((r) => {
    const go = () => { clearTimeout(t); pokes.delete(go); signal?.removeEventListener('abort', go); r(); };
    const t = setTimeout(go, every);
    pokes.add(go);
    signal?.addEventListener('abort', go, { once: true });
  });
  function placeOf(name) {
    let held = true;
    return {
      name,
      release() {
        if (!held) return;
        held = false;
        if (name === null) own--;
        else try { fs.unlinkSync(path.join(placesDir, name)); } catch { /* the folder was taken away */ }
        poke();
      },
    };
  }

  return {
    taken: () => (ready() ? listed(placesDir).length : own),
    waiting: () => (ready() ? listed(lineDir).length : 0),
    broken: () => broken,
    // Whether a place that a command says it runs in is still there.
    has: (name) => /^[\w.-]+$/.test(name) && !!live(path.join(placesDir, name)),
    poke,
    // A place without a wait: for what the owner is looking at.
    now(kind) {
      if (!ready()) { own++; return placeOf(null); }
      const name = `now-${pid}-${++count}`;
      try { put(path.join(placesDir, name), kind); } catch (e) { broken = e; own++; return placeOf(null); }
      return placeOf(name);
    },
    // A place for work that stands in no line, or null: only where one stays free beyond it and everybody in the line.
    async spare({ kind, most, why = async () => null }) {
      if (await why() || !ready()) return null;
      const taken = listed(placesDir);
      if (most() - taken.length - listed(lineDir).length < 2) return null;
      for (let n = 1; n <= most(); n++) if (!taken.includes(String(n)) && put(path.join(placesDir, String(n)), kind)) return placeOf(String(n));
      return null;
    },
    // Waits for a place. most(): how many there are now. why(): a reason that nothing new starts now,
    // or null. onWait(reason) is told once it has to wait, and each time the reason changes.
    async take({ kind, first = false, most, why = async () => null, signal, onWait = () => {} }) {
      let ticket = null;
      let said = null;
      try {
        for (;;) {
          if (signal?.aborted) throw aborted();
          const fine = ready();
          let reason = await why();
          if (signal?.aborted) throw aborted();
          if (!reason && !fine) {
            if (own < most()) { own++; return placeOf(null); }
            reason = 'place';
          } else if (!reason) {
            const taken = listed(placesDir);
            const free = most() - taken.length;
            const line = listed(lineDir);
            const at = ticket ? line.indexOf(path.basename(ticket)) : line.filter((n) => first ? n.startsWith('0') : true).length;
            if (at >= 0 && at < free) {
              for (let n = 1; n <= most(); n++) {
                if (!taken.includes(String(n)) && put(path.join(placesDir, String(n)), kind)) return placeOf(String(n));
              }
            }
            reason = 'place';
          }
          if (fine && (!ticket || !fs.existsSync(ticket))) {
            ticket = path.join(lineDir, `${first ? 0 : 1}${String(now()).padStart(15, '0')}-${pid}-${++count}`);
            put(ticket, kind);
          }
          if (reason !== said) { said = reason; onWait(reason); }
          await nap(signal);
        }
      } finally {
        if (ticket) try { fs.unlinkSync(ticket); } catch { /* gone */ }
      }
    },
    nap,
    // How much memory each place takes, told while the Mac is short, so that the biggest job of all is
    // found whichever process runs it.
    size(name, bytes) {
      if (name === null) return;
      const file = path.join(placesDir, name);
      const m = live(file);
      if (!m?.pid) return;
      const tmp = path.join(dir, `size-${pid}-${++count}`);
      try { fs.writeFileSync(tmp, JSON.stringify({ ...m, bytes }), { mode: 0o600 }); fs.renameSync(tmp, file); } catch { try { fs.unlinkSync(tmp); } catch { /* not made */ } }
    },
    biggest: () => Math.max(0, ...listed(placesDir).map((n) => live(path.join(placesDir, n))?.bytes ?? 0)),
  };
}
