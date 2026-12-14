// Backups of the database. VACUUM INTO writes a consistent copy of the whole log and its views
// while the daemon runs, into the data folder's backups folder, mode 600. One runs every night at
// the hour given (3 by default, local time) when the log has new events, and on request; the newest
// seven are kept. A backup is named by its time and the id of the last event in it.
//
// Restoring one: stop the daemon, put the backup in place of cut0.db, and start with --accept-log.
// The head kept in the key folder is newer than the backup, so the daemon will not start without it.
import fs from 'node:fs';
import path from 'node:path';

const NAME = /^cut0-(\d{8}T\d{6}Z)-e(\d+)\.db$/;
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
  const head = db.prepare('SELECT coalesce(max(id), 0) AS id FROM events').get().id;
  const newest = listBackups(dir)[0];
  if (!force && newest && newest.head === head) return { name: newest.name, head, skipped: true, pruned: [] };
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

// A backup every night. The timer does not keep the process alive.
export function scheduleBackups({ db, dir, hour = 3, keep = 7, log = () => {} }) {
  let timer = null;
  let stopped = false;
  const arm = () => {
    if (stopped) return;
    const at = nextRun(new Date(), hour);
    timer = setTimeout(run, Math.max(1000, at - Date.now()));
    timer.unref?.();
  };
  function run() {
    try {
      const r = backupNow(db, dir, { keep });
      if (!r.skipped) log(`backup ${r.name}: ${r.bytes} bytes${r.pruned.length ? `; removed ${r.pruned.length} older` : ''}`);
    } catch (e) {
      log(`backup failed: ${e.message}`);
    }
    arm();
  }
  arm();
  return { stop() { stopped = true; clearTimeout(timer); } };
}
