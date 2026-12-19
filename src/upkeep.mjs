// What keeps a cut0 that runs for years from growing without end: its own log file is cut at a size,
//
import fs from 'node:fs';
import path from 'node:path';
import { alive } from './folder-lock.mjs';
import { undo } from './sqlite-safe.mjs';

// ---------- daemon.log ----------

const LOG_FILE = 'daemon.log';
const LOG_MAX = 10 * 1024 * 1024;
const LOG_KEEP = 3;
// What a cut that was itself cut off (the Mac went down) leaves: taken away at the next one.
const PART = /^daemon\.log\.part-(\d+)$/;

// Cut daemon.log when it has grown past max bytes: what is in it becomes daemon.log.1 (of one more
// than twice that size, from years without a cut, its newest max bytes), the earlier ones move up to
// .keep, the oldest goes, and the file itself is emptied where it is. It is not
// renamed, since the program that started cut0 (launchd, scripts/dev.zsh) opened it and cut0 goes on
// writing into that open file. fd is that open file: when it is not daemon.log (a terminal, a pipe)
// nothing is done. Returns whether it was cut.
export function cutLog(dataDir, { fd = 1, max = LOG_MAX, keep = LOG_KEEP } = {}) {
  const file = path.join(dataDir, LOG_FILE);
  let st;
  try {
    st = fs.lstatSync(file);
    const open = fs.fstatSync(fd);
    if (!st.isFile() || open.dev !== st.dev || open.ino !== st.ino || st.size <= max) return false;
  } catch { return false; }
  const from = fs.openSync(file, 'r+');
  try {
    // A file not opened to append keeps its old place after it was emptied and begins with a hole.
    // Cutting that one again and again would leave nothing to read, so it is left to grow.
    const head = Buffer.alloc(1);
    fs.readSync(from, head, 0, 1, 0);
    if (head[0] === 0) return false;
    const size = st.size > 2 * max ? max : st.size;
    const tail = Buffer.alloc(size);
    const n = fs.readSync(from, tail, 0, size, st.size - size);
    const line = size < st.size ? tail.indexOf(10) + 1 : 0;
    for (const f of fs.readdirSync(dataDir)) {
      const pid = Number(PART.exec(f)?.[1]);
      if (pid && pid !== process.pid && !alive(pid)) fs.rmSync(path.join(dataDir, f), { force: true });
    }
    const part = `${file}.part-${process.pid}`;
    try { fs.writeFileSync(part, tail.subarray(line > 0 && line < n ? line : 0, n), { mode: 0o600 }); } catch (e) { fs.rmSync(part, { force: true }); throw e; }
    for (let i = keep - 1; i >= 1; i--) { try { fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`); } catch (e) { if (e?.code !== 'ENOENT') throw e; } }
    fs.renameSync(part, `${file}.1`);
    fs.ftruncateSync(from, 0);
  } finally { fs.closeSync(from); }
  return true;
}

// ---------- finished jobs ----------

const JOBS_AFTER_MS = 30 * 24 * 3600 * 1000;

// Take away the rows of jobs that finished well more than 30 days ago and that a later job of the
// same kind on the same thing came after. What stays, whatever its age: every job that failed, is
// queued or runs; of each job its newest row, and its newest of each outcome; and a row that holds
// what a job cost. So what a clip still needs, what is tried again and what was measured reads the
// same as before. How many were taken away is kept by project, kind and outcome, and jobSummary
// counts them in. Returns how many rows went.
export async function trimJobs(db, { now = () => new Date(), olderMs = JOBS_AFTER_MS, batch = 500, stopped = () => false } = {}) {
  const before = new Date(now() - olderMs).toISOString();
  if (!db.prepare("SELECT 1 FROM jobs WHERE status IN ('done', 'skipped') AND ended < ? LIMIT 1").get(before)) return 0;
  // A post's media are one job for each picture, told apart by its number.
  const which = "kind, ref, project, CASE WHEN kind = 'post-media' THEN json_extract(data, '$.n') END";
  const ids = db.prepare(`SELECT id FROM (
      SELECT id, status, ended, row_number() OVER (PARTITION BY ${which} ORDER BY id DESC) AS place, row_number() OVER (PARTITION BY ${which}, status ORDER BY id DESC) AS alike FROM jobs)
    WHERE place > 1 AND alike > 1 AND status IN ('done', 'skipped') AND ended < ?
      AND NOT EXISTS (SELECT 1 FROM live_progress WHERE scope = 'job' AND key = CAST(id AS TEXT) AND cost_usd > 0) ORDER BY id`).all(before).map((r) => r.id);
  const count = db.prepare("INSERT INTO jobs_trimmed (project, kind, status, n) SELECT coalesce(project, ''), kind, status, 1 FROM jobs WHERE id = ? ON CONFLICT (project, kind, status) DO UPDATE SET n = n + 1");
  const gone = db.prepare('DELETE FROM jobs WHERE id = ?');
  const progress = db.prepare("DELETE FROM live_progress WHERE scope = 'job' AND key = ?");
  let n = 0;
  while (n < ids.length && !stopped()) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of ids.slice(n, n + batch)) { count.run(id); gone.run(id); progress.run(String(id)); }
      db.exec('COMMIT');
    } catch (e) { undo(db); throw e; }
    n = Math.min(ids.length, n + batch);
    // The daemon answers between two lots.
    await new Promise((r) => { setImmediate(r); });
  }
  return n;
}

// ---------- the daemon's own round ----------

// timer does not keep the process alive.
export function startUpkeep({ db, dataDir, look = null, log = () => {}, everyMs = 60000, jobsEveryMs = 24 * 3600 * 1000, logFile = {} }) {
  let timer = null;
  let stopped = false;
  let jobsAt = 0;
  const round = async () => {
    try { look?.(); } catch (e) { log(`the event log could not be looked at: ${e.message}`); }
    try { if (cutLog(dataDir, logFile)) log(`${LOG_FILE} was full: what was in it is in ${LOG_FILE}.1`); } catch (e) { log(`${LOG_FILE} could not be cut: ${e.message}`); }
    if (Date.now() - jobsAt >= jobsEveryMs) {
      jobsAt = Date.now();
      try {
        const n = await trimJobs(db, { stopped: () => stopped });
        if (n) log(`took away ${n} rows of finished jobs that were run again since, from more than 30 days ago`);
      } catch (e) { if (!stopped) log(`finished jobs could not be trimmed: ${e.message}`); }
    }
    arm();
  };
  const arm = () => { if (stopped) return; timer = setTimeout(round, everyMs); timer.unref?.(); };
  arm();
  return { stop() { stopped = true; clearTimeout(timer); } };
}
