// One cut0 per data folder, and one per key folder.
//
// A cut0 keeps the newest event of its log in memory and writes the next one after it, so two on one
// data folder would each refuse the other's writes, hand out each other's revoked tokens, and take
// the other's new events for a log that was cut. So a cut0 holds its data folder from before it
// opens the database until it has closed it, and a second one is told who has it and ends.
//
// The hold is a lock the system keeps on the folder itself, taken as the folder is opened (open(2)
// with O_EXLOCK). The system drops it with the process, however that ends, so nothing is ever left
// that blocks the next start, and there is no lock file to take for a stale one and delete. It is on
// the folder and not on its name: another path, a link, another letter case or the folder moved
// while cut0 runs all meet the same hold. Where the system or the disk has no such lock, an
// exclusive transaction on a small SQLite file of its own (LOCK_FILE) does the same.
//
// Who holds it is said in NOTE, in the data folder (mode 600): the process, its port once it has
// one, and how far it is, with a line of what a long start is at (doing, start-progress.mjs). It is
// only ever read when the folder is held, so one left by a crash is never believed, and it is the one
// place a cut0 says which folder and process it is: whoever may read the data folder may know, and
// nothing on the port tells it to a page or a program.
//
// A cut0 from before the hold takes none. Its open database is found instead (olderCut0).
//
// A command that writes to a data folder by itself takes the same hold for as long as it works, under
// its own name (what: "cut0 restore"): holdFolder, then release.
//
// The key folder is held in the same way (keys: true). It keeps the head of one log, so two data
// folders used with one key folder would each write over the other's.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { readRegularNoFollow, writeFileAtomic } from './io-safe.mjs';
import { DOING_LINE } from './start-progress.mjs';

export const NOTE = 'running.json';
export const LOCK_FILE = 'lock.db';
const LSOF = '/usr/sbin/lsof';
// From <fcntl.h> of macOS and the BSDs; Node has no names for them.
const SHLOCK = 0x10;
const EXLOCK = 0x20;
const FOLDER_LOCKS = new Set(['darwin', 'freebsd', 'openbsd', 'netbsd']);
const HELD = new Set(['EAGAIN', 'EWOULDBLOCK']);
// A disk with no such lock says ENOTSUP, EOPNOTSUPP or ENOLCK; Node names only the first two, and one by its number.
const NO_LOCKS = (e) => ['ENOTSUP', 'EOPNOTSUPP', 'ENOLCK'].includes(e?.code) || [-45, -102, -77].includes(e?.errno);
// A look by another program (cut0 doctor) holds the folder for microseconds, so a start asks for
// this long before it says the folder is taken; a cut0 that is stopping is waited for.
export const LOOK_MS = 250;
export const STOP_MS = 60000;
// A service that ends this soon after it started, this many times in a row, is not tried again.
export const SOON_MS = 60000;
export const TRIES = 5;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; } };

// The words for a folder another cut0 has: one plain line.
export function inUseLine({ pid = null, port = null, state = null, older = false, what = null, keys = false, dir }) {
  const folder = keys ? 'this key folder' : 'this data folder';
  if (what) return `${what} is at work on ${folder}${pid ? ` (process ${pid})` : ''}: ${dir}. Nothing was changed.`;
  const doing = state === 'starting' ? 'already starting' : state === 'stopping' ? 'still stopping' : 'already running';
  const who = `${port && doing === 'already running' ? `, on port ${port}` : ''}${pid ? ` (process ${pid})` : ''}`;
  return `${older ? 'An older cut0' : 'cut0'} is ${doing} ${keys ? 'with' : 'on'} ${folder}${who}: ${dir}. Nothing was changed.`;
}

// Another that has the folder only for a while: a command at work on it, or a cut0 that is stopping.
export const soonOver = (who) => !!who?.what || who?.state === 'stopping';

// A folder that another cut0 has: who says what is known of it.
export class InUse extends Error {
  constructor(who) { super(`${inUseLine(who)}${who.keys && !who.what ? ' A key folder is for one data folder at a time: stop that cut0 first, or name another folder with --keys <folder>.' : ''}`); this.name = 'InUse'; this.who = who; }
}

// Take the lock on a folder: a function that lets it go, or null when another has it. shared is for a
// look: it is refused while a cut0 has the folder and never left in place.
async function lockOn(dir, { shared = false, folderLocks = FOLDER_LOCKS.has(process.platform) } = {}) {
  if (folderLocks) {
    try {
      const fd = fs.openSync(dir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NONBLOCK | (shared ? SHLOCK : EXLOCK));
      return () => fs.closeSync(fd);
    } catch (e) {
      if (HELD.has(e?.code)) return null;
      if (!NO_LOCKS(e)) throw e;
    }
  }
  const file = path.join(dir, LOCK_FILE);
  if (shared && !fs.existsSync(file)) return () => {};
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { timeout: 0 });
  try {
    db.exec('BEGIN EXCLUSIVE');
    if (!shared) fs.chmodSync(file, 0o600);
    return () => db.close();
  } catch (e) {
    db.close();
    if ([5, 6].includes(e?.errcode & 0xff)) return null;
    throw e;
  }
}

const STATUS_LINE = /^[A-Za-z0-9][A-Za-z0-9 .,/\u00b7:()_-]{0,95}$/;
// What the one that has the folder says of itself, or null: no note, or one that is not its own.
function noteIn(dir) {
  try {
    const n = JSON.parse(readRegularNoFollow(path.join(dir, NOTE), { maxBytes: 4096, sameUid: true, encoding: 'utf8' }));
    if (!Number.isSafeInteger(n?.pid) || n.pid < 1) return null;
    return {
      pid: n.pid, port: Number.isInteger(n.port) && n.port > 0 ? n.port : null, state: ['starting', 'up', 'stopping'].includes(n.state) ? n.state : null,
      what: /^cut0 [a-z -]{1,20}$/.test(n.what) ? n.what : null, doing: typeof n.doing === 'string' && DOING_LINE.test(n.doing) ? n.doing : null,
      status: typeof n.status === 'string' && STATUS_LINE.test(n.status) ? n.status : null,
      since: Number.isFinite(n.since) ? n.since : 0, service: n.service === true, tries: Number.isSafeInteger(n.tries) ? n.tries : 0,
    };
  } catch { return null; }
}

const lsof = (args) => new Promise((resolve) => {
  execFile(LSOF, ['-nP', '-w', ...args], { timeout: 5000, maxBuffer: 1 << 20 }, (_err, stdout) => resolve(String(stdout ?? '')));
});

// A cut0 that takes no hold (one from before it) and has this folder's database open to write:
// { pid, port, older: true }, or null. SQLite keeps cut0.db-wal and cut0.db-shm for as long as any
// program has the database open, so when neither is there nobody has, and nothing more is asked.
// After a crash they are there too, and lsof says whether a Node program still has the file. What
// stays unseen: one that has not opened the database yet, one of another user, and one started later.
export async function olderCut0(dir) {
  const file = path.join(dir, 'cut0.db');
  if (!['-wal', '-shm'].some((s) => fs.existsSync(file + s))) return null;
  let pid = null;
  let found = null;
  for (const l of (await lsof(['-a', '-c', 'node', '-F', 'pa', '--', file])).split('\n')) {
    if (l[0] === 'p') pid = Number(l.slice(1));
    else if (l[0] === 'a' && /[uw]/.test(l) && pid && pid !== process.pid) { found = pid; break; }
  }
  if (!found) return null;
  const port = Number(/^n(?:127\.0\.0\.1|\*|\[::1\]):(\d+)$/m.exec(await lsof(['-a', '-p', String(found), '-iTCP', '-sTCP:LISTEN', '-F', 'n']))?.[1]);
  return { pid: found, port: port > 0 ? port : null, state: 'up', service: false, older: true };
}

// Who has a data folder: null when nobody, else { pid, port, state, service, older, what }, each as
// far as it is known. It changes nothing.
export async function folderHolder(dir, opts = {}) {
  let real;
  try { real = fs.realpathSync(dir); } catch { return null; }
  for (let left = 10; ; left--) {
    const free = await lockOn(real, { ...opts, shared: true });
    if (free) { free(); return olderCut0(real); }
    const n = noteIn(real);
    if ((n?.state && alive(n.pid)) || !left) return n && alive(n.pid) ? { ...n, older: false } : { pid: null, port: null, state: null, service: false, older: false };
    await sleep(25);
  }
}

// The holds of this process, so that one told to stop before its start is through lets go cleanly.
const holds = new Set();
export function letGoAll() { for (const h of [...holds]) h.release(); }

// Hold a data folder that is there, or with keys a key folder, or throw InUse. Returns
//   is(dir)    whether that is the folder held, by whatever name
//   before     the note a cut0 left that ended without stopping, or null
//   say(o)     what the note says from now on
//   release()  let go: the note first, then the folder
export async function holdFolder(dir, { service = false, what = null, keys = false, lookMs = LOOK_MS, stopMs = STOP_MS, ...opts } = {}) {
  const real = fs.realpathSync(dir);
  const t0 = Date.now();
  let free;
  for (;;) {
    free = await lockOn(real, opts);
    if (free) break;
    const n = noteIn(real);
    const who = n && alive(n.pid) ? n : null;
    if (Date.now() - t0 >= (who?.state === 'stopping' ? stopMs : lookMs)) throw new InUse({ ...who, keys, dir: real });
    await sleep(25);
  }
  try {
    const older = keys ? null : await olderCut0(real);
    if (older) throw new InUse({ ...older, dir: real });
  } catch (e) { free(); throw e; }
  const st = fs.statSync(real);
  // The folder may be moved while it is held, and another put in its place: only its own is written to.
  const is = (p) => { try { const now = fs.statSync(p); return now.ino === st.ino && now.dev === st.dev; } catch { return false; } };
  const here = () => is(real);
  const note = { pid: process.pid, port: null, state: 'starting', since: Date.now(), service, tries: 0, ...(what ? { what } : {}) };
  const hold = {
    before: noteIn(real), dir: real, is,
    // The note is for others to read: when it cannot be written, cut0 runs all the same.
    say(o) { if (!holds.has(hold) || !here()) return; Object.assign(note, o); try { writeFileAtomic(path.join(real, NOTE), `${JSON.stringify(note)}\n`, { fsync: false }); } catch { /* nothing depends on it */ } },
    release() {
      if (!holds.has(hold)) return;
      try { if (here()) fs.rmSync(path.join(real, NOTE), { force: true }); } catch { /* nothing depends on it */ }
      holds.delete(hold);
      free();
    },
  };
  holds.add(hold);
  if (what) hold.say({});
  return hold;
}

// Start a daemon that holds its data folder and its key folder for as long as it runs. start(opts,
// take, say) is the daemon's own start and resolves to the daemon; it awaits take(folder), and
// take(folder, { keys: true }), once the folder is there and before it opens or writes anything in it,
// and say(o) puts what it is at in their notes. Both are let go when the daemon has stopped or did not
// start. opts.held is a hold on the data folder that the caller has already, and that is this daemon's
// from here on.
export async function startHeld(opts, start) {
  // The service was installed on a folder that was there. One that is gone was moved, or its disk is
  // not connected: an empty one in its place would be another record, and could hide the first.
  if (opts.service && !fs.existsSync(opts.dataDir)) throw Object.assign(new Error(`cut0 will not start: the data folder ${opts.dataDir} is not there. If it is on a disk, connect the disk.`), { passing: true });
  const held = [];
  const say = (o) => { for (const h of held) h.say(o); };
  const letGo = () => { for (const h of held.splice(0)) h.release(); opts.held?.release(); };
  const take = async (dir, { keys = false } = {}) => {
    if (held.some((h) => h.is(dir))) return;
    const hold = !keys && opts.held?.is(dir) ? opts.held : await holdFolder(dir, { keys, service: opts.service === true, ...(opts.hold ?? {}) });
    held.push(hold);
    if (keys) { hold.say({}); return; }
    const was = hold.before;
    const tries = opts.service && was?.service && (was.state === 'starting' || (was.state === 'up' && Date.now() - was.since < SOON_MS)) ? was.tries + 1 : 0;
    if (tries >= TRIES) throw new Error(`cut0 will not start: it ended ${tries} times in a row just after it started, each time without saying why.`);
    hold.say({ tries, what: null });
  };
  try {
    const d = await start(opts, take, say);
    say({ state: 'up', port: d.port, doing: null });
    const stop = d.stop;
    const end = async () => { say({ state: 'stopping' }); try { return await stop(); } finally { letGo(); } };
    let ending = null;
    d.stop = () => (ending ??= end());
    return d;
  } catch (e) {
    letGo();
    throw e;
  }
}
