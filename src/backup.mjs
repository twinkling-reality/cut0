// Backups of the database. VACUUM INTO writes a consistent copy of the whole log and its views
// while the daemon runs, into the data folder's backups folder, mode 600. One runs every night at
// the hour given (3 by default, local time) when the log has new events, or as soon as it can after a
//
// Putting one back is src/restore.mjs: cut0 restore. It is never copied over cut0.db.
import fs from 'node:fs';
import path from 'node:path';
import { command } from './key-folder.mjs';

const NAME = /^cut0-(\d{8}T\d{6}Z)-e(\d+)\.db$/;
// The time in a backup's name, 20260102T030405Z, as a time.
export const nameTime = (t) => t.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z');
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

// The backups in a folder, newest first.
export function listBackups(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).map((name) => {
    const m = NAME.exec(name);
    return m ? { name, time: m[1], head: Number(m[2]) } : null;
  }).filter(Boolean).sort((a, b) => (a.name < b.name ? 1 : -1));
}

// One backup now, unless the newest already holds every event (unless forced). Keeps the newest
// `keep`. Returns { name, bytes, head, skipped, pruned }.
export function backupNow(db, dir, { keep = 7, now = new Date(), force = false } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const last = db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT 1').get();
  const head = last?.id ?? 0;
  const newest = listBackups(dir)[0];
  const later = !!last?.time && !!newest && new Date(last.time) - new Date(nameTime(newest.time)) > 1000;
  if (!force && newest && newest.head === head && !later) return { name: newest.name, head, skipped: true, pruned: [] };
  const name = `cut0-${stamp(now)}-e${head}.db`;
  const file = path.join(dir, name);
  const tmp = path.join(dir, `.${name}.part-${process.pid}`);
  fs.rmSync(tmp, { force: true });
  try {
    db.prepare('VACUUM INTO ?').run(tmp);
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  const pruned = listBackups(dir).slice(Math.max(1, keep)).map((b) => b.name);
  for (const p of pruned) fs.rmSync(path.join(dir, p), { force: true });
  return { name, bytes: fs.statSync(file).size, head, skipped: false, pruned };
}

// The next time the clock shows `hour`:00 local time, after `now`.
export function nextRun(now, hour = 3) {
  const t = new Date(now);
  t.setHours(hour, 0, 0, 0);
  if (t <= now) t.setDate(t.getDate() + 1);
  return t;
}

export function nightMissed(db, dir, now, hour = 3) {
  const due = nextRun(now, hour);
  due.setDate(due.getDate() - 1);
  const newest = listBackups(dir)[0];
  const since = newest ? nameTime(newest.time) : db.prepare('SELECT time FROM events ORDER BY id LIMIT 1').get()?.time;
  return !!since && new Date(since) < due;
}

// log: { events, first, last } of the log now, first and last being times, or null when it cannot be
// read. own: dir is the usual folder. sameDisk: dir is on the volume the data folder is on; two
// volumes can still be one disk, which cannot be seen from here.
const FRESH_MS = 36 * 3600 * 1000;
export function backupsSeen({ dir, all, log, own = true, dataDir, sameDisk = false, now = new Date() }) {
  const disk = sameDisk ? ' That is the disk the data folder is on, so these backups do not survive it: start cut0 with --backups <folder on another disk> to make them there.' : '';
  const step = `With cut0 running: ${command('backup', '--data', dataDir)}`;
  const nightly = 'While it runs, cut0 makes one every night by itself, and makes up for a night it missed.';
  const where = own ? '' : ' If that folder is on a disk you take away, connect it.';
  if (!all.length) {
    if (!log) return { ok: false, line: `There is no backup in ${dir}, and cut0.db cannot be read.${where}`, fix: 'See the database above. If your backups are in another folder, name it: --backups <folder>.' };
    if (!log.events) return { ok: false, state: 'not_needed', line: 'None yet, and nothing in the log to back up.', fix: 'Start cut0: it backs up the database every night.' };
    if (log.first && now - new Date(log.first) < FRESH_MS) return { ok: false, state: 'not_needed', line: `None yet in ${dir}; cut0 makes the first one at 3:00 at night.${where}${disk}`, fix: step };
    return { ok: false, line: `There is no backup in ${dir}: ${events(log.events)} of the log ${log.events === 1 ? 'is' : 'are'} kept in this data folder only.${where}${disk}`, fix: `${step}. ${nightly}` };
  }
  const made = new Date(nameTime(all[0].time));
  const hours = Math.max(0, Math.round((now - made) / 3600000));
  const ago = hours < 1 ? 'less than an hour ago' : hours < 48 ? `${hours} ${hours === 1 ? 'hour' : 'hours'} ago` : `${Math.floor(hours / 24)} days ago`;
  // The id in a backup's name says how far it goes, unless an older backup was put back since: the
  // log then went on another way from there, and only the times tell that it did.
  const since = log ? log.events - all[0].head : 0;
  const apart = !!log && since <= 0 && !!log.last && new Date(log.last) - made > 1000;
  const then = !log ? '' : since > 0 ? `; ${events(since)} ${since === 1 ? 'was' : 'were'} written since` : apart ? '; the log was written to since' : ', and holds everything in the log';
  const line = `The newest of ${all.length} in ${dir} was made ${ago}${then}.${disk}`;
  if (now - made < FRESH_MS || (since <= 0 && !apart)) return { ok: true, line };
  return { ok: false, line, fix: `${step}. ${nightly}` };
}
const events = (n) => `${n} ${n === 1 ? 'event' : 'events'}`;

// A backup every night. The clock is looked at every quarter of an hour, since a timer stands still
// while the Mac sleeps; a night the Mac slept through or cut0 was not running is made up for, a
// minute after the start at the earliest. A backup that failed is tried again at the next look. The
// timer does not keep the process alive.
export function scheduleBackups({ db, dir, hour = 3, keep = 7, log = () => {}, now = () => new Date(), firstMs = 60000, everyMs = 15 * 60000 }) {
  let timer = null;
  let stopped = false;
  let failed = null;
  const arm = (ms) => {
    if (stopped) return;
    timer = setTimeout(look, ms);
    timer.unref?.();
  };
  function look() {
    try {
      if (nightMissed(db, dir, now(), hour)) {
        const r = backupNow(db, dir, { keep, now: now() });
        if (!r.skipped) log(`backup ${r.name}: ${r.bytes} bytes${r.pruned.length ? `; removed ${r.pruned.length} older` : ''}`);
      }
      failed = null;
    } catch (e) {
      if (failed !== e.message) log(`backup failed: ${e.message}; tried again every ${Math.round(everyMs / 60000)} minutes`);
      failed = e.message;
    }
    arm(Math.min(everyMs, Math.max(1000, nextRun(now(), hour) - now())));
  }
  arm(firstMs);
  return { stop() { stopped = true; clearTimeout(timer); } };
}
