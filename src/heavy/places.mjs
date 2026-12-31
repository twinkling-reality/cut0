// The places of This Mac, as files, so that cut0 and every `cut0 run` share one line whether or not
// cut0 is running. A folder with two folders in it:
//   line/<0, 1 or 2><when>-<process>-<n>   who waits ('0': the owner waits for it; '2': nobody does, it is cut0's own
//                                       background work)
//   places/<n>                          a place that is taken, n from 1 to the number of jobs at once
//   places/now-<...>                    work that does not wait for a place but fills one (what the
//                                       owner pressed play on)
//   served/<who>                        when somebody last got a place
// Each file says whose it is: { pid, at, kind, who, film }. One whose process has ended is nobody's, and the next
// who looks takes it away.
//
// Who is next (turnsOf): what the owner waits for; then the film that has the first place; then whoever has the fewest places now,
// and of those the one who got one longest ago, so that a chat with ten commands does not go before another's only one; and
// cut0's background work last. The film with the first place takes all places but one while others wait. A chat never takes the
// last place, where there are three or more, so that another one that comes can begin at once.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const aborted = () => Object.assign(new Error('the wait for a place was stopped'), { name: 'AbortError' });
// A file that was made but not yet written in is whole within this time.
const WRITTEN_MS = 5000;
const CHAT = 'chat-';
const LEAST_FOR_ALL = 3; // places there are to be for the last to be kept free
const BACK = '2';

// The names of those who wait, in the order they are to get a place. line and places: [{ name, at, who, film }], in which one that says no
// who counts for itself; first: the film with the first place; served: Map of who to when they last got one.
export function turnsOf({ line, places, most, first = null, served = new Map() }) {
  const whoOf = (e) => e.who ?? e.name; const held = new Map(); const add = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const p of places) add(held, whoOf(p));
  let ofFirst = first ? places.filter((p) => p.film === first).length : 0; const last = new Map(served); let n = 0;
  const left = [...line]; const out = [];
  const full = (e) => most >= LEAST_FOR_ALL && String(e.who ?? '').startsWith(CHAT) && (held.get(e.who) ?? 0) >= most - 1;
  while (left.length) {
    const others = left.some((e) => e.name[0] !== BACK && e.film !== first); const before = !!first && (most <= 1 || !others || ofFirst < most - 1);
    const rank = (e) => (e.name[0] === '0' ? 0 : e.name[0] === BACK ? 3 : first && e.film === first ? (before ? 1 : 2.5) : 2);
    const fair = (e) => (rank(e) >= 1 && rank(e) < 3 ? [held.get(whoOf(e)) ?? 0, last.get(whoOf(e)) ?? 0] : rank(e) === 3 ? [first && e.film === first ? 0 : 1] : []);
    const key = (e) => [full(e) ? 1 : 0, rank(e), ...fair(e)];
    const ahead = (a, b) => { const [x, y] = [key(a), key(b)]; for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0); return a.name < b.name ? -1 : 1; };
    const next = left.reduce((a, b) => (ahead(b, a) < 0 ? b : a)); if (full(next)) break;
    left.splice(left.indexOf(next), 1); out.push(next.name); add(held, whoOf(next)); if (first && next.film === first) ofFirst++; last.set(whoOf(next), Number.MAX_SAFE_INTEGER / 2 + n++);
  }
  return out;
}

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

export function createPlaces({ dir, every = 250, pid = process.pid, now = Date.now, alive = alivePid, started = startOf, bootedAt = () => Date.now() - os.uptime() * 1000, first = () => null } = {}) {
  // These files hold no name of a film: only a short sum of it, to compare.
  const sumOf = (film) => (film ? crypto.createHash('sha256').update(film).digest('hex').slice(0, 12) : undefined);
  const firstFilm = () => sumOf(first());
  const lineDir = path.join(dir, 'line');
  const servedDir = path.join(dir, 'served');
  const placesDir = path.join(dir, 'places');
  const pokes = new Set();
  let count = 0;
  let broken = null;
  // Where the folder cannot be written, the places are counted in this process alone.
  let own = 0;

  function ready() {
    try {
      for (const d of [lineDir, placesDir, servedDir]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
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
  // What stands in a folder, as [{ name, pid, at, kind, who, film }].
  function whole(folder) {
    let names = [];
    try { names = fs.readdirSync(folder).sort(); } catch { return []; }
    return names.flatMap((name) => {
      const file = path.join(folder, name); const m = live(file);
      if (m) return [{ ...m, name }];
      try { fs.unlinkSync(file); } catch { /* another one did */ }
      return [];
    });
  }
  const listed = (folder) => whole(folder).map((x) => x.name);
  // One at a time looks who is next and takes a place: two that looked at once would both take the last one. What is done in it
  // takes a millisecond or so, and a file left by one that ended in it is taken away after two seconds.
  const choosing = path.join(dir, 'choosing');
  async function alone(fn) {
    for (let i = 0; i < 100; i++) {
      try { fs.closeSync(fs.openSync(choosing, 'wx', 0o600)); } catch (e) {
        if (e.code !== 'EEXIST') return fn();
        try { if (Date.now() - fs.statSync(choosing).mtimeMs > 2000) fs.unlinkSync(choosing); } catch { /* another one did */ }
        await new Promise((r) => { setTimeout(r, 2 + Math.random() * 20); });
        continue;
      }
      try { return fn(); } finally { try { fs.unlinkSync(choosing); } catch { /* gone */ } }
    }
    return fn();
  }
  // When each of them last got a place. One that is in no line for a day begins anew.
  const servedAt = (who) => { try { return fs.statSync(path.join(servedDir, who)).mtimeMs; } catch { return 0; } };
  function serve(who) {
    if (!who || !/^[\w-]{1,80}$/.test(who)) return;
    try {
      fs.writeFileSync(path.join(servedDir, who), '', { mode: 0o600 }); const t = new Date(now()); fs.utimesSync(path.join(servedDir, who), t, t);
      for (const n of fs.readdirSync(servedDir)) if (now() - servedAt(n) > 24 * 3600 * 1000) fs.rmSync(path.join(servedDir, n), { force: true });
    } catch { /* the order is a little less fair */ }
  }
  const put = (file, kind, more = {}) => {
    try { fs.writeFileSync(file, JSON.stringify({ pid, at: now(), kind, ...more, film: sumOf(more.film) }), { flag: 'wx', mode: 0o600 }); return true; } catch (e) {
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
    now(kind, more = {}) {
      if (!ready()) { own++; return placeOf(null); }
      const name = `now-${pid}-${++count}`;
      try { put(path.join(placesDir, name), kind, more); } catch (e) { broken = e; own++; return placeOf(null); }
      return placeOf(name);
    },
    // A place for work that stands in no line, or null: only where one stays free beyond it and everybody in the line.
    async spare({ kind, most, who, film, why = async () => null }) {
      if (await why() || !ready()) return null;
      const taken = listed(placesDir);
      if (most() - taken.length - listed(lineDir).length < 2) return null;
      for (let n = 1; n <= most(); n++) if (!taken.includes(String(n)) && put(path.join(placesDir, String(n)), kind, { who, film })) return placeOf(String(n));
      return null;
    },
    // Whether somebody waits that long while every place is taken, but for background work.
    pressed({ most, ms }) {
      if (!ready() || listed(placesDir).length < most()) return false;
      return whole(lineDir).some((e) => e.name[0] !== BACK && e.at <= now() - ms);
    },
    // Waits for a place. most(): how many there are now. why(): a reason that nothing new starts now,
    // or null. onWait(reason) is told once it has to wait, and each time the reason changes: what why() says, 'place', or 'own' where
    // only a place is free that this chat leaves for others. who, film: whose it is, and of which film; back: nobody waits for it.
    async take({ kind, first = false, back = false, who, film, most, why = async () => null, signal, onWait = () => {} }) {
      const row = first ? 0 : back ? BACK : 1;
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
            const got = await alone(() => {
              if (signal?.aborted) return 'place';
              const places = whole(placesDir); const taken = places.map((x) => x.name);
              const free = most() - taken.length;
              const line = free > 0 ? whole(lineDir) : [];
              const me = ticket ? path.basename(ticket) : `${row}${String(now()).padStart(15, '0')}-new`;
              if (!ticket) line.push({ name: me, who, film: sumOf(film) });
              const turns = free > 0 ? turnsOf({ line, places, most: most(), first: firstFilm(), served: new Map(line.filter((e) => e.who).map((e) => [e.who, servedAt(e.who)])) }) : [];
              const at = turns.indexOf(me);
              if (at >= 0 && at < free) {
                for (let n = 1; n <= most(); n++) {
                  if (!taken.includes(String(n)) && put(path.join(placesDir, String(n)), kind, { who, film })) { serve(who); return placeOf(String(n)); }
                }
              }
              return free > 0 && at < 0 && line.some((e) => e.name === me) ? 'own' : 'place';
            });
            if (typeof got !== 'string') return got;
            reason = got;
          }
          if (fine && (!ticket || !fs.existsSync(ticket))) {
            ticket = path.join(lineDir, `${row}${String(now()).padStart(15, '0')}-${pid}-${++count}`);
            put(ticket, kind, { who, film });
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
