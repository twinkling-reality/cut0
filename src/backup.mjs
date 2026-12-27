// Backups of the database. VACUUM INTO writes a consistent copy of the whole log and its views
// while the daemon runs, into the data folder's backups folder, mode 600. One runs every night at
// the hour given (3 by default, local time) when the log has new events, or as soon as it can after a
// night it missed, and on request.
//
// A backup's name says when it was made, the id of the last event in it, which log it is of (the start
// of the hash of that log's first event), and, when so, that it was made by hand or that the log in it
// does not hold together: cut0-<time>-e<events>-<log>[-hand][-broken].db.zst. Of each log the newest seven
// nights are kept, and always the newest night whose log holds together. Never deleted are the one just made
// and those of another log.
//
// Once made, a backup is packed (packed.mjs, tidyBackups below), to about a sixth. The same step packs what an
// earlier cut0 left there unpacked, gives it the name that says its log, and takes away one made by hand more than
// 30 days ago when a newer one holds everything in it.
//
// Putting one back is src/restore.mjs: cut0 restore. It is never copied over cut0.db.
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { alive } from './folder-lock.mjs';
import { command } from './key-folder.mjs';
import { openToRead } from './log-check.mjs';
import { PACKED, labelOf, pack, packedSame } from './packed.mjs';

const NAME = /^cut0-(\d{8}T\d{6}Z)-e(\d+)(?:-([0-9a-f]{8})(-hand)?(-broken)?)?\.db(\.zst)?$/;
const PART = /^\.cut0-.*\.db(?:\.zst)?\.part-(\d+)(-journal)?$/;
const HAND_MS = 30 * 24 * 3600 * 1000;
// A name this far ahead of the clock was made while the clock was wrong.
const AHEAD_MS = 5 * 60000;
// The time in a backup's name, 20260102T030405Z, as a time.
export const nameTime = (t) => t.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z');
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
// Which log it is, as a backup's name says it: the start of the hash of its first event.
export const markOf = (hash) => (/^[0-9a-f]{8}/.test(hash ?? '') ? hash.slice(0, 8) : null);

function ask(file, sql, ...args) {
  let db = null;
  try { db = openToRead(file); return db.prepare(sql).get(...args) ?? null; } catch { return null; } finally { db?.close(); }
}
// The last event in a backup, and the hash of one event in it. A packed one says of itself how it ends and how
// those it was put beside end (packed.mjs), which is what is asked for here.
const lastOf = (file) => (PACKED.test(file) ? labelOf(file)?.last ?? null : ask(file, 'SELECT id, hash FROM events ORDER BY id DESC LIMIT 1'));
function hashIn(file, id) {
  if (!PACKED.test(file)) return ask(file, 'SELECT hash FROM events WHERE id = ?', id)?.hash ?? null;
  const l = labelOf(file);
  return [l?.last, l?.first, ...(l?.marks ?? [])].find((e) => e?.id === id)?.hash ?? null;
}
// The hash of the first event in a backup: which log it is of, when its name does not say it.
export const firstIn = (file) => hashIn(file, 1);

// The backups in a folder, newest first: { name, time, head, log, hand, broken, packed, ahead }. log is null for
// one from before the name said it. ahead: its time is still to come, so when it was made is not known,
// and it comes after those whose time is. A clock can also have gone back between two backups: one that
// holds all another does, and more, is the newer whatever their names say.
export function listBackups(dir, { now = new Date() } = {}) {
  if (!fs.existsSync(dir)) return [];
  const all = fs.readdirSync(dir).map((name) => {
    const m = NAME.exec(name);
    return m ? { name, time: m[1], head: Number(m[2]), log: m[3] ?? null, hand: !!m[4], broken: !!m[5], packed: !!m[6], ahead: new Date(nameTime(m[1])) - now > AHEAD_MS } : null;
  }).filter(Boolean).sort((a, b) => a.ahead - b.ahead || (a.name < b.name ? 1 : -1));
  const at = (b) => path.join(dir, b.name);
  const holds = (more, less) => {
    if (more.head <= less.head || (more.log && less.log && more.log !== less.log)) return false;
    const last = lastOf(at(less));
    return !!last?.hash && hashIn(at(more), last.id) === last.hash;
  };
  for (let j = 1; j < all.length; j++) {
    const i = all.slice(0, j).findIndex((b) => holds(all[j], b));
    if (i >= 0) all.splice(i, 0, ...all.splice(j, 1));
  }
  return all;
}

function clearParts(dir, of) {
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir)) {
    const pid = Number(PART.exec(f)?.[1] ?? 0);
    if (pid && of(pid)) fs.rmSync(path.join(dir, f), { force: true });
  }
}

// All that such a process is told of the environment. Without it the process asks the Mac where the home folder is, and
// a Mac on which cut0 had run for a day and a half gave no answer any more: no backup was made from then on.
const HOME = (() => { try { return { HOME: os.homedir() }; } catch { return {}; } })();

// Backups made by a process of its own (backup-process.mjs), one at a time, so that whoever has them made goes on
// answering. make(o) as backupNow with those options; stop() ends the one that is being made.
export function backupsApart({ file, dir, key }) {
  let last = Promise.resolve();
  let child = null;
  let stopped = false;
  const over = () => new Error('the backup was not finished: cut0 was stopped');
  const one = (o) => new Promise((resolve, reject) => {
    if (stopped) { reject(over()); return; }
    let said = null;
    const p = child = fork(new URL('./backup-process.mjs', import.meta.url), [], { cwd: '/', execArgv: [], env: HOME, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let words = '';
    p.stderr.setEncoding('utf8').on('data', (c) => { words = (words + c).slice(-2000); });
    p.on('message', (m) => { if (m === 'awake') p.send({ file, dir, key: key.toString('hex'), now: Date.now(), ...o, ...(o.now ? { now: o.now.getTime() } : {}) }, () => {}); else said = m; });
    p.on('error', reject);
    p.on('close', (code, signal) => {
      child = null;
      if (said?.made) { resolve(said.made); return; }
      try { clearParts(dir, (pid) => pid === p.pid); } catch { /* the next one takes it away */ }
      if (said) reject(Object.assign(new Error(said.failed.message), said.failed));
      else reject(stopped ? over() : new Error(`the backup ended early (${signal ?? code})${words.trim() ? `: ${words.trim().split('\n').find((l) => /Error/.test(l)) ?? ''}` : ''}`));
    });
  });
  return {
    make(o = {}) { const made = last.then(() => one(o)); last = made.catch(() => {}); return made; },
    async stop() { stopped = true; child?.kill('SIGKILL'); await last; },
  };
}

// One backup now, unless the newest of this log already ends where the log does (unless forced).
// hand: somebody asked for it, so it does not count among the nights. whole(file): null when the log in
// a backup holds together, else the first event that shows it does not (0 when it cannot be read).
// Returns { name, bytes, head, events, broken, skipped, pruned }, with broken as whole() said it.
export function backupNow(db, dir, { keep = 7, now = new Date(), force = false, hand = false, whole = () => null } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  // What a backup that was cut off (the Mac went down, cut0 was killed) left behind.
  clearParts(dir, (pid) => pid === process.pid || !alive(pid));
  const last = db.prepare('SELECT id, hash FROM events ORDER BY id DESC LIMIT 1').get();
  let head = last?.id ?? 0;
  const log = markOf(db.prepare('SELECT hash FROM events ORDER BY id LIMIT 1').get()?.hash);
  const mine = () => listBackups(dir, { now }).filter((b) => log && b.log === log);
  const newest = mine()[0];
  if (!force && newest && !newest.broken && newest.head === head && lastOf(path.join(dir, newest.name))?.hash === last.hash) return { name: newest.name, head, skipped: true, pruned: [] };
  const nameOf = (broken) => `cut0-${stamp(now)}-e${head}${log ? `-${log}${hand ? '-hand' : ''}${broken ? '-broken' : ''}` : ''}.db`;
  const tmp = path.join(dir, `.cut0-${stamp(now)}.db.part-${process.pid}`);
  let name;
  let broken;
  let events;
  try {
    db.prepare('VACUUM INTO ?').run(tmp);
    fs.chmodSync(tmp, 0o600);
    broken = whole(tmp);
    events = ask(tmp, 'SELECT count(*) AS n FROM events')?.n ?? 0;
    // The log may have gone on until the copy was begun.
    head = lastOf(tmp)?.id ?? 0;
    name = nameOf(broken !== null);
    fs.renameSync(tmp, path.join(dir, name));
  } catch (e) {
    for (const s of ['', '-journal']) fs.rmSync(tmp + s, { force: true });
    throw e;
  }
  const made = { name, bytes: fs.statSync(path.join(dir, name)).size, head, events, broken, skipped: false, pruned: [] };
  if (hand || !log) return made;
  // ---------- the nights before the newest seven ----------
  const nights = mine().filter((b) => !b.hand);
  const old = nights.slice(Math.max(1, keep)).filter((b) => b.name !== name);
  if (!old.length) return made;
  // The newest that holds together stays, however old it is. One found out now gets its name.
  const stays = nights.find((b) => {
    if (b.broken) return false;
    // A packed one was read whole before it was packed.
    if (b.name === name || (b.packed ? labelOf(path.join(dir, b.name))?.whole === true : whole(path.join(dir, b.name)) === null)) return true;
    const said = b.name.replace(/\.db(\.zst)?$/, '-broken.db$1');
    fs.renameSync(path.join(dir, b.name), path.join(dir, said));
    b.name = said;
    return false;
  });
  made.pruned = old.filter((b) => b !== stays).map((b) => b.name);
  for (const p of made.pruned) fs.rmSync(path.join(dir, p), { force: true });
  return made;
}

// What stands in the backups folder, made as small as it can be. Of the log that this backup (name) is of: first
// goes what a whole one holds everything of, that is the nights before the newest seven, also those from before the
// name said the log, and those made by hand more than 30 days ago. Then every one that is not packed is packed, and
// gets the name that says its log. The unpacked one goes only after the packed one was read back and is the same to
// the byte. It stops at the first that cannot be done (a full disk), with everything in its place, and goes on from
// there the next time. alone: only this backup is packed and nothing goes, for one that somebody waits for.
// Returns { packed: [names now], pruned: [names], bytes: how much room it made }.
export async function tidyBackups(dir, name, { now = new Date(), keep = 7, whole = () => null, alone = false } = {}) {
  const at = (f) => path.join(dir, f);
  const out = { packed: [], pruned: [], bytes: 0 };
  const first = firstIn(at(name));
  const log = markOf(first);
  if (!log) return out;
  clearParts(dir, (pid) => pid === process.pid || !alive(pid));
  const mine = () => listBackups(dir, { now }).filter((b) => (b.log ? b.log === log : firstIn(at(b.name)) === first));
  // Read from end to end, now or before it was packed.
  const isWhole = (b) => !b.broken && (b.name === name || (b.packed && labelOf(at(b.name))?.whole === true));
  if (!alone) {
    const all = mine();
    const heldBy = (b) => { const last = lastOf(at(b.name)); return !!last?.hash && all.slice(0, all.indexOf(b)).some((x) => isWhole(x) && hashIn(at(x.name), last.id) === last.hash); };
    const old = [...all.filter((b) => !b.hand).slice(Math.max(1, keep)), ...all.filter((b) => b.hand && now - new Date(nameTime(b.time)) > HAND_MS)].filter((b) => b.name !== name && !b.ahead && heldBy(b));
    for (const b of old) {
      out.bytes += fs.statSync(at(b.name)).size;
      for (const s of ['', '-shm', '-wal']) fs.rmSync(at(b.name) + s, { force: true });
      out.pruned.push(b.name);
    }
  }
  for (const b of mine().filter((x) => !x.packed && (!alone || x.name === name))) {
    const from = at(b.name);
    // One with events beside it was opened by something, and is not all there by itself.
    if ((fs.statSync(`${from}-wal`, { throwIfNoEntry: false })?.size ?? 0) > 0) continue;
    const last = lastOf(from);
    if (!last) continue;
    const holds = !b.broken && (b.name === name || whole(from) === null);
    const said = `cut0-${b.time}-e${b.head}-${log}${b.hand ? '-hand' : ''}${holds ? '' : '-broken'}.db.zst`;
    const part = at(`.${said}.part-${process.pid}`);
    try {
      const marks = mine().filter((x) => x.name !== b.name && x.head <= last.id).map((x) => lastOf(at(x.name))).filter((e) => e?.hash && hashIn(from, e.id) === e.hash).map(({ id, hash }) => ({ id, hash }));
      await pack(from, part, { whole: holds, first: { id: 1, hash: first }, last: { id: last.id, hash: last.hash }, marks });
      if (!(await packedSame(part, from))) throw new Error(`${b.name} did not come back the same after it was packed, so it stays as it is`);
    } catch (e) { fs.rmSync(part, { force: true }); throw e; }
    const room = fs.statSync(from).size - fs.statSync(part).size;
    fs.renameSync(part, at(said));
    for (const s of ['', '-shm', '-wal']) fs.rmSync(from + s, { force: true });
    out.packed.push(said);
    out.bytes += room;
  }
  return out;
}

// The next time the clock shows `hour`:00 local time, after `now`.
export function nextRun(now, hour = 3) {
  const t = new Date(now);
  t.setHours(hour, 0, 0, 0);
  if (t <= now) t.setDate(t.getDate() + 1);
  return t;
}

// Whether a night went by without its backup: the newest night of this log, or with none the log
// itself, is from before the last `hour`:00, or from a time that is still to come.
export function nightMissed(db, dir, now, hour = 3) {
  const due = nextRun(now, hour);
  due.setDate(due.getDate() - 1);
  const first = db.prepare('SELECT time, hash FROM events ORDER BY id LIMIT 1').get();
  if (!first) return false;
  const newest = listBackups(dir, { now }).find((b) => b.log && b.log === markOf(first.hash) && !b.hand && !b.ahead);
  const since = new Date(newest ? nameTime(newest.time) : first.time);
  return since < due || since - now > AHEAD_MS;
}

// What cut0 doctor says of the backups in a folder: { ok, state, line, fix }. all: those of this log,
// newest first. newest: the first of them that can be used, or null. bad: what is wrong with the newest
// one when that is another, in words. others: how many there are of other logs.
// log: { events, first, last } of the log now, first and last being times, or null when it cannot be
// read. own: dir is the usual folder. sameDisk: dir is on the volume the data folder is on; two
// volumes can still be one disk, which cannot be seen from here.
const FRESH_MS = 36 * 3600 * 1000;
export function backupsSeen({ dir, all, newest = all[0] ?? null, bad = null, others = 0, log, own = true, dataDir, sameDisk = false, now = new Date() }) {
  const disk = sameDisk ? ' That is the disk the data folder is on, so these backups do not survive it: start cut0 with --backups <folder on another disk> to make them there.' : '';
  const step = `With cut0 running: ${command('backup', '--data', dataDir)}`;
  const nightly = 'While it runs, cut0 makes one every night by itself, and makes up for a night it missed.';
  const where = own ? '' : ' If that folder is on a disk you take away, connect it.';
  const apartFrom = others ? ` ${others === 1 ? 'One there is' : `${others} there are`} of another log.` : '';
  if (!all.length) {
    if (!log) return { ok: false, line: `There is no backup in ${dir}, and cut0.db cannot be read.${where}`, fix: 'See the database above. If your backups are in another folder, name it: --backups <folder>.' };
    if (!log.events) return { ok: false, state: 'not_needed', line: 'None yet, and nothing in the log to back up.', fix: 'Start cut0: it backs up the database every night.' };
    if (log.first && now - new Date(log.first) < FRESH_MS) return { ok: false, state: 'not_needed', line: `None yet in ${dir}; cut0 makes the first one at 3:00 at night.${apartFrom}${where}${disk}`, fix: step };
    return { ok: false, line: `There is no backup in ${dir}: ${events(log.events)} of the log ${log.events === 1 ? 'is' : 'are'} kept in this data folder only.${apartFrom}${where}${disk}`, fix: `${step}. ${nightly}` };
  }
  if (!newest) return { ok: false, line: `${all.length === 1 ? `The backup in ${dir} cannot` : `None of the ${all.length} backups in ${dir} can`} be used: ${bad}.${apartFrom}`, fix: `${step}. ${nightly}` };
  const made = new Date(nameTime(newest.time));
  const hours = Math.max(0, Math.round((now - made) / 3600000));
  const ago = hours < 1 ? 'less than an hour ago' : hours < 48 ? `${hours} ${hours === 1 ? 'hour' : 'hours'} ago` : `${Math.floor(hours / 24)} days ago`;
  // The id in a backup's name says how far it goes, unless an older backup was put back since: the
  // log then went on another way from there, and only the times tell that it did.
  const since = log ? log.events - newest.head : 0;
  const apart = !!log && since <= 0 && !newest.ahead && !!log.last && new Date(log.last) - made > 1000;
  const then = !log ? '' : since > 0 ? `; ${events(since)} ${since === 1 ? 'was' : 'were'} written since` : apart ? '; the log was written to since' : ', and holds everything in the log';
  const when = newest.ahead ? `when this Mac's clock was ahead, so cut0 cannot say how old it is${then}` : `${ago}${then}`;
  const line = `${bad ? `The newest in ${dir} cannot be used: ${bad}. The newest that can` : `The newest of ${all.length} in ${dir}`} was made ${when}.${apartFrom}${disk}`;
  if (!bad && ((!newest.ahead && now - made < FRESH_MS) || (since <= 0 && !apart))) return { ok: true, line };
  return { ok: false, line, fix: `${step}. ${nightly}` };
}
const events = (n) => `${n} ${n === 1 ? 'event' : 'events'}`;

// A backup every night. The clock is looked at every quarter of an hour, since a timer stands still
// while the Mac sleeps; a night the Mac slept through or cut0 was not running is made up for, a
// minute after the start at the earliest. A backup that failed is tried again at the next look. The
// timer does not keep the process alive.
// make: makes one, as backupNow does. onBroken: told when the night's backup does not hold together.
export function scheduleBackups({ db, dir, hour = 3, keep = 7, make = (o) => backupNow(db, dir, o), onBroken = () => {}, log = () => {}, now = () => new Date(), firstMs = 60000, everyMs = 15 * 60000 }) {
  let timer = null;
  let stopped = false;
  let failed = null;
  const arm = (ms) => {
    if (stopped) return;
    timer = setTimeout(look, ms);
    timer.unref?.();
  };
  async function look() {
    try {
      if (nightMissed(db, dir, now(), hour)) {
        const r = await make({ keep, now: now() });
        if (!r.skipped) log(`backup ${r.name}: ${r.bytes} bytes${r.pruned.length ? `; removed ${r.pruned.length} older` : ''}${r.untidy ? `; the backups could not all be packed: ${r.untidy}` : ''}`);
        if (Number.isInteger(r.broken)) { log(`backup ${r.name}: the log in it does not hold together${r.broken ? ` at event ${r.broken}` : ''}; the newest one that does is kept`); onBroken(); }
      }
      failed = null;
    } catch (e) {
      if (stopped) return;
      if (failed !== e.message) log(`backup failed: ${e.message}; tried again every ${Math.round(everyMs / 60000)} minutes`);
      failed = e.message;
    }
    arm(Math.min(everyMs, Math.max(1000, nextRun(now(), hour) - now())));
  }
  arm(firstMs);
  return { stop() { stopped = true; clearTimeout(timer); } };
}
