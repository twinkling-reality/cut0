// The work that waits, runs and is done (ingest/scheduler.mjs), how far each piece of it is, and the previews that
// are to be made: bookkeeping in tables of their own, and no part of the log.
import { round6 } from './records.mjs';
import { BEGUN_TIER, FIRST_ANALYSIS_TIER, JOB_PLAN, LATER_LENGTH_SQL, LATER_TIER, RESOURCES, planOf } from './store-schema.mjs';

// Jobs that read only file headers and library databases, and decode no footage: they need not
// wait for the media first.
const UNGATED = new Set(['light']);
const FINISHED = new Set(['done', 'failed', 'skipped']);
// A job that had no turn yet: none that stepped back with a part of it done (putBack).
const FRESH = "json_extract(data, '$.begun') IS NULL";
// What is said in a clip: heard, then written down. It is read while the small copies are still made, one step at a time.
const WORDS = "kind IN ('sound', 'speech')";
// So many clips whose look for a copy of them (twin) comes next wait for it with their words: it is a matter of moments, and
// a copy takes over what was read. The others are read before: that costs seconds, and their look may be hours away.
const LOOKS_NEXT = 2;
// Not while the same step runs on the same clip for another film: what it finds there is written here then (ingest/handlers/copy.mjs).
const APART = "AND NOT EXISTS (SELECT 1 FROM main.jobs r WHERE r.status = 'running' AND r.kind = jobs.kind AND r.ref = jobs.ref AND r.project <> jobs.project AND r.kind <> 'scan')";
// The rest waits for what makes a clip to be seen (its facts, its small copy). It waits for no look for copies: that is done
// before the steps of its own clip, and goes first where both want the same place, but the other clips go on beside it.
const NO_LOOK = "kind <> 'twin'";
const ON_TIME = "AND json_extract(data, '$.late') IS NULL";

// tx: one transaction of the store. now: its clock.
export function jobStore(db, { tx, now }) {
  const q = {
    job: db.prepare('SELECT * FROM main.jobs WHERE id = ?'),
    lastJob: db.prepare('SELECT max(coalesce(ended, started, created)) AS time FROM jobs WHERE project = ?'),
    progGet: db.prepare('SELECT * FROM live_progress WHERE scope = ? AND key = ?'),
    progUpsert: db.prepare(`INSERT INTO live_progress (
      scope, key, project, done, total, failed, skipped, active, rate_per_min, eta_s, cost_usd, started_at, updated_at, note, extra
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (scope, key) DO UPDATE SET
      project = coalesce(excluded.project, live_progress.project),
      done = excluded.done,
      total = excluded.total,
      failed = excluded.failed,
      skipped = excluded.skipped,
      active = excluded.active,
      rate_per_min = excluded.rate_per_min,
      eta_s = excluded.eta_s,
      cost_usd = excluded.cost_usd,
      started_at = coalesce(live_progress.started_at, excluded.started_at),
      updated_at = excluded.updated_at,
      note = coalesce(excluded.note, live_progress.note),
      extra = coalesce(excluded.extra, live_progress.extra)`),
    progStopJob: db.prepare("UPDATE live_progress SET active = 0, eta_s = 0, updated_at = ? WHERE scope = 'job' AND key = ?"),
    progRequeueJobs: db.prepare("UPDATE live_progress SET active = 0, updated_at = ? WHERE scope = 'job' AND active > 0"),
  };

  // Non-chain live progress state on jobs, batches, and batch_tasks (outside events & VIEW_TABLES).
  const PROGRESS_SCOPES = new Set(['job', 'batch', 'batch_task']);
  const progressWatchers = new Set();
  const nonNegInt = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : fallback);
  const optNonNegNum = (v, scale = 100) => {
    if (v === null || v === undefined) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * scale) / scale;
  };
  function progressOut(row, { includeMeta = false } = {}) {
    if (!row) return null;
    let extra = null;
    if (row.extra) {
      try {
        const parsed = JSON.parse(row.extra);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) extra = parsed;
      } catch { extra = null; }
    }
    const base = {
      done: row.done ?? 0,
      total: row.total ?? 0,
      failed: row.failed ?? 0,
      skipped: row.skipped ?? 0,
      active: row.active ?? 0,
      rate_per_min: row.rate_per_min ?? null,
      eta_s: row.eta_s ?? null,
      cost_usd: round6(row.cost_usd ?? 0),
      updated_at: row.updated_at,
      ...(row.note ? { note: row.note } : {}),
      ...(extra ?? {}),
    };
    return includeMeta ? { scope: row.scope, key: row.key, project: row.project ?? null, ...base } : base;
  }
  function notifyProgress(entry) {
    for (const fn of [...progressWatchers]) {
      try { fn(entry); } catch { /* listener error never breaks store */ }
    }
  }
  // The work for clips from before (LATER_TIER, store-schema.mjs): whether anything that goes before it is
  // there, and the one of it that may start now. Null for none.
  const beforeLater = () => !!db.prepare(`SELECT 1 FROM jobs WHERE status IN ('queued', 'running') AND tier < ${LATER_TIER} LIMIT 1`).get()
    || !!db.prepare("SELECT 1 FROM preview_queue WHERE qos = 'owner' LIMIT 1").get();
  const laterNow = (never = []) => (beforeLater() || db.prepare(`SELECT 1 FROM jobs WHERE status = 'running' AND tier >= ${LATER_TIER} LIMIT 1`).get() ? null
    : db.prepare(`SELECT * FROM jobs WHERE status = 'queued' AND waiting = 0 AND tier >= ${LATER_TIER} AND kind NOT IN (SELECT value FROM json_each(?)) ORDER BY ${LATER_LENGTH_SQL}, id LIMIT 1`).get(JSON.stringify(never)) ?? null);
  // The next step of the words of new clips while small copies are still to be made, or null: one at a time, so that the copies
  // keep the rest of the Mac. A clip that was heard is written down before the next is heard. Then the folders take turns, the one
  // that waited longest first: a folder that was just added does not wait for all the clips of one before it.
  function wordsNext(resources, late = '') {
    if (!resources.includes(JOB_PLAN.speech[0])) return null;
    const song = "kind = 'sound' AND (SELECT type FROM assets WHERE assets.id = jobs.ref) = 'audio'";
    if (db.prepare(`SELECT 1 FROM jobs WHERE status = 'running' AND ${WORDS} AND tier = ${FIRST_ANALYSIS_TIER} AND NOT (${song}) LIMIT 1`).get()) return null;
    const ready = `status = 'queued' AND resource = '${JOB_PLAN.speech[0]}' AND waiting = 0 AND tier = ${FIRST_ANALYSIS_TIER} ${late} ${APART}`;
    const heard = db.prepare(`SELECT * FROM jobs WHERE ${ready} AND kind = 'speech' ORDER BY id LIMIT 1`).get();
    if (heard) return { ...jobOut(heard), early: true };
    const looks = db.prepare(`SELECT ref || ' ' || project AS clip FROM jobs WHERE kind = 'twin' AND status IN ('queued', 'running') AND tier < ${FIRST_ANALYSIS_TIER} AND json_extract(data, '$.late') IS NULL ORDER BY status = 'queued', id LIMIT ${LOOKS_NEXT}`).all().map((r) => r.clip);
    const folders = db.prepare(`SELECT after, min(id) AS id FROM jobs WHERE ${ready} AND kind = 'sound' AND ref || ' ' || project NOT IN (SELECT value FROM json_each(?)) GROUP BY after ORDER BY min(id)`).all(JSON.stringify(looks));
    const last = folders.length > 1 ? new Map(db.prepare("SELECT after, max(started) AS at FROM jobs WHERE kind = 'sound' AND started IS NOT NULL GROUP BY after").all().map((r) => [r.after, r.at])) : new Map();
    const [turn] = folders.sort((a, b) => (last.get(a.after) ?? '').localeCompare(last.get(b.after) ?? ''));
    return turn ? { ...jobOut(q.job.get(turn.id)), early: true } : null;
  }
  function setProgress(scope, key, patch = {}) {
    if (!PROGRESS_SCOPES.has(scope)) throw new Error(`unknown progress scope ${JSON.stringify(scope)}`);
    const k = String(key);
    const prev = q.progGet.get(scope, k);
    const nowIso = typeof patch.updated_at === 'string' && patch.updated_at ? patch.updated_at : new Date(now()).toISOString();
    const startedAt = typeof patch.started_at === 'string' && patch.started_at ? patch.started_at : (prev?.started_at ?? nowIso);
    const project = patch.project !== undefined ? patch.project : (prev?.project ?? null);
    const done = patch.done !== undefined ? nonNegInt(patch.done, 0) : (prev?.done ?? 0);
    const total = patch.total !== undefined ? nonNegInt(patch.total, 0) : (prev?.total ?? 0);
    const failed = patch.failed !== undefined ? nonNegInt(patch.failed, 0) : (prev?.failed ?? 0);
    const skipped = patch.skipped !== undefined ? nonNegInt(patch.skipped, 0) : (prev?.skipped ?? 0);
    const active = patch.active !== undefined ? nonNegInt(patch.active, 0) : (prev?.active ?? 0);
    const costUsd = patch.cost_usd !== undefined ? round6(Math.max(0, Number(patch.cost_usd) || 0)) : round6(prev?.cost_usd ?? 0);
    const completed = done + failed + skipped;
    let ratePerMin;
    if (patch.rate_per_min !== undefined) {
      ratePerMin = optNonNegNum(patch.rate_per_min, 100);
    } else {
      const elapsedMs = Date.parse(nowIso) - Date.parse(startedAt);
      if (completed > 0 && Number.isFinite(elapsedMs) && elapsedMs >= 50) {
        ratePerMin = Math.round(((completed / elapsedMs) * 60000) * 100) / 100;
      } else {
        ratePerMin = prev?.rate_per_min ?? null;
      }
    }
    let etaS;
    if (patch.eta_s !== undefined) {
      etaS = optNonNegNum(patch.eta_s, 10);
    } else if (active === 0 && (total === 0 || completed >= total)) {
      etaS = 0;
    } else if (total > completed && ratePerMin !== null && ratePerMin > 0) {
      etaS = Math.round((((total - completed) / ratePerMin) * 60) * 10) / 10;
    } else {
      etaS = null;
    }
    const note = patch.note !== undefined ? (patch.note === null ? null : String(patch.note).slice(0, 400)) : null;
    let extraJson = null;
    if (patch.extra !== undefined) {
      if (patch.extra && typeof patch.extra === 'object' && !Array.isArray(patch.extra)) {
        const prevExtra = prev?.extra ? (() => { try { return JSON.parse(prev.extra); } catch { return {}; } })() : {};
        extraJson = JSON.stringify({ ...prevExtra, ...patch.extra });
      }
    }
    q.progUpsert.run(scope, k, project, done, total, failed, skipped, active, ratePerMin, etaS, costUsd, startedAt, nowIso, note, extraJson);
    const saved = q.progGet.get(scope, k);
    const metaOut = progressOut(saved, { includeMeta: true });
    notifyProgress(metaOut);
    return progressOut(saved);
  }

  function jobOut(row, liveProg = undefined) {
    if (!row) return null;
    const lp = liveProg !== undefined ? liveProg : progressOut(q.progGet.get('job', String(row.id)));
    return {
      id: row.id, project: row.project, ref: row.ref, kind: row.kind, status: row.status, after: JSON.parse(row.after),
      progress: row.progress, ...(lp ? { live_progress: lp } : {}), attempts: row.attempts, error: row.error, note: row.note, data: JSON.parse(row.data),
      created: row.created, started: row.started, ended: row.ended, resource: row.resource, tier: row.tier, waiting: row.waiting,
    };
  }

  let summed = { at: -1, span: 0, by: new Map() };
  const lately = new Map(); const LATE_SHARE = 40; const LATE_MOST_MS = 5000; const LATE_LEAST_MS = 15;
  const jobs = {
    // ---------- jobs (worker bookkeeping, not events) ----------

    // later: behind everything else (LATER_TIER). Asked for again in the usual way, it takes its usual place.
    enqueueJob({ project = null, ref = null, kind, after = [], data = {}, later = false }) {
      const live = kind === 'post-media' && Number.isInteger(data?.n)
        ? db.prepare("SELECT id FROM main.jobs WHERE kind = ? AND ref IS ? AND project IS ? AND json_extract(data, '$.n') = ? AND status IN ('queued', 'running')").get(kind, ref, project, data.n)
        : db.prepare("SELECT id FROM main.jobs WHERE kind = ? AND ref IS ? AND project IS ? AND status IN ('queued', 'running')").get(kind, ref, project);
      if (live) {
        if (!later) db.prepare("UPDATE main.jobs SET tier = ? WHERE id = ? AND status = 'queued' AND tier >= ?").run(planOf(kind, data)[1], live.id, LATER_TIER);
        return jobOut(q.job.get(live.id));
      }
      return tx(() => {
        const deps = [...new Set(after.filter((x) => Number.isInteger(x)))];
        const open = deps.filter((id) => !FINISHED.has(q.job.get(id)?.status ?? 'done'));
        const [resource, usual] = planOf(kind, data);
        const tier = later ? LATER_TIER : usual;
        const r = db.prepare('INSERT INTO main.jobs (project, ref, kind, status, after, data, created, resource, tier, waiting) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(project, ref, kind, 'queued', JSON.stringify(deps), JSON.stringify(data), new Date().toISOString(), resource, tier, open.length);
        const id = Number(r.lastInsertRowid);
        const dep = db.prepare('INSERT OR IGNORE INTO job_deps (job, dep) VALUES (?, ?)');
        for (const d of open) dep.run(id, d);
        return jobOut(q.job.get(id));
      });
    },
    // What waits or runs of one kind for new footage of a film: how many, since when, and how many of them wait
    // for no step before them. fresh: how many of them had no turn yet; ready is of those.
    waitedFor: (kind, project) => db.prepare(`SELECT count(*) AS clips, count(CASE WHEN ${FRESH} THEN 1 END) AS fresh, count(CASE WHEN ${FRESH} AND (status = 'running' OR waiting = 0) THEN 1 END) AS ready, min(coalesce(started, created)) AS since
      FROM jobs WHERE kind = ? AND project = ? AND status IN ('queued', 'running') AND tier < ${LATER_TIER}`).get(kind, project),
    // only: of these kinds, for new footage, where all else is held back: what waits of another kind does not go
    // before them then, only what runs. A song goes before the clips: there are few, and a cut is laid on its beats. not: kinds that are left out, but of what is
    // caught up on for clips from before, where never names them. onTime: without those that ran out of time
    // before, which are tried again when there is room: on a Mac that stays full they would only use up their tries. first: kinds that
    // go before the others of their tier, for all clips. The others run behind everything else on this Mac: once they have the places and
    // it fills up, they keep them for as long as it is full, and what somebody waits for of the next clip never began.
    // What listens to a file of sound, so a song, waits for no small copy of a clip: there are few, each takes seconds, and no
    // cut can be laid before.
    // Nor do the words of the clips (wordsNext), which are marked then: early.
    nextJob(resources = RESOURCES, { only = null, not = [], never = [], onTime = false, first: ahead = null } = {}) {
      const late = onTime ? ON_TIME : '';
      const song = `(kind IN ('sound', 'music') AND tier = ${FIRST_ANALYSIS_TIER} AND (SELECT type FROM assets WHERE assets.id = jobs.ref) = 'audio')`;
      if (only) {
        const kinds = JSON.stringify(only);
        const first = db.prepare(`SELECT 1 FROM jobs WHERE tier < ? AND ${NO_LOOK} AND (status = 'running' OR (status = 'queued' AND kind IN (SELECT value FROM json_each(?)) ${late})) LIMIT 1`).get(FIRST_ANALYSIS_TIER, kinds);
        const next = jobOut(db.prepare(`SELECT * FROM jobs WHERE status = 'queued' AND waiting = 0 AND (tier <= ? OR ${song}) AND resource IN (SELECT value FROM json_each(?)) AND kind IN (SELECT value FROM json_each(?)) ${late} ${APART} ORDER BY tier, coalesce((SELECT type FROM assets WHERE assets.id = jobs.ref), '') <> 'audio', id LIMIT 1`)
          .get(first && !resources.every((r) => UNGATED.has(r)) ? FIRST_ANALYSIS_TIER - 1 : LATER_TIER - 1, JSON.stringify(resources), kinds)); // what is ungated waits for no small copy here either
        return next ?? (first && only.includes('speech') ? wordsNext(resources, late) : null);
      }
      const media = db.prepare(`SELECT 1 FROM jobs WHERE tier < ? AND ${NO_LOOK} AND (status = 'running' OR (status = 'queued' ${late})) LIMIT 1`).get(FIRST_ANALYSIS_TIER);
      const most = LATER_TIER - 1;
      const top = media ? FIRST_ANALYSIS_TIER - 1 : most;
      const out = JSON.stringify(not);
      const pick = db.prepare(`SELECT * FROM jobs WHERE status = 'queued' AND resource = ? AND waiting = 0 AND tier <= ? AND kind NOT IN (SELECT value FROM json_each(?)) ${late} ${APART} ORDER BY tier, id LIMIT 1`);
      let best = null;
      for (const r of resources) {
        let row = pick.get(r, UNGATED.has(r) ? most : top, out);
        if (row && ahead && !ahead.includes(row.kind)) row = db.prepare(`SELECT * FROM jobs WHERE status = 'queued' AND resource = ? AND waiting = 0 AND tier = ? AND kind NOT IN (SELECT value FROM json_each(?)) AND kind IN (SELECT value FROM json_each(?)) ${late} ${APART} ORDER BY id LIMIT 1`).get(r, row.tier, out, JSON.stringify(ahead)) ?? row;
        if (row && (!best || row.tier < best.tier || (row.tier === best.tier && row.id < best.id))) best = row;
      }
      if (!best && media && ahead) best = db.prepare(`SELECT * FROM jobs WHERE status = 'queued' AND waiting = 0 AND resource IN (SELECT value FROM json_each(?)) AND ${song} ${APART} ORDER BY id LIMIT 1`).get(JSON.stringify(resources)) ?? null;
      if (!best && media && ahead?.includes('speech')) { const words = wordsNext(resources); if (words) return words; }
      best ??= laterNow(never);
      return best && resources.includes(best.resource) ? jobOut(best) : null;
    },
    // The steps of one clip that could start now, in every film that has it.
    // By the clip (jobs_key), and not through all that is queued.
    readyOn: (ref, kinds) => db.prepare("SELECT * FROM jobs WHERE +status = 'queued' AND +waiting = 0 AND ref = ? AND kind IN (SELECT value FROM json_each(?)) ORDER BY tier, id").all(ref, JSON.stringify(kinds)).map((r) => jobOut(r)),
    // The clips with such a step waiting that are in another film too.
    sharedWaiting: (kinds) => db.prepare(`SELECT DISTINCT ref FROM jobs WHERE status = 'queued' AND waiting = 0 AND kind IN (SELECT value FROM json_each(?))
      AND EXISTS (SELECT 1 FROM main.asset_paths p WHERE p.asset = jobs.ref AND p.project <> jobs.project)`).all(JSON.stringify(kinds)).map((r) => r.ref),
    startJob(id) {
      db.prepare("UPDATE main.jobs SET status = 'running', started = ?, attempts = attempts + 1, progress = 0 WHERE id = ?").run(new Date().toISOString(), id);
      return jobOut(q.job.get(id));
    },
    jobProgress(id, progress, note, detail = null) {
      db.prepare('UPDATE main.jobs SET progress = ?, note = coalesce(?, note) WHERE id = ?').run(Math.max(0, Math.min(1, progress)), note ?? null, id);
      if (detail && typeof detail === 'object') {
        const row = q.job.get(id);
        setProgress('job', String(id), { project: row?.project ?? null, ...(note ? { note } : {}), ...detail });
      }
    },
    setJobProgress(id, detail = {}) {
      const row = q.job.get(id);
      if (!row) return null;
      const p = setProgress('job', String(id), { project: row.project ?? null, started_at: row.started ?? undefined, ...detail });
      const completed = p.done + p.failed + p.skipped;
      const frac = typeof detail.progress === 'number' && Number.isFinite(detail.progress)
        ? Math.max(0, Math.min(1, detail.progress))
        : (p.total > 0 ? Math.max(0, Math.min(1, completed / p.total)) : row.progress);
      db.prepare('UPDATE main.jobs SET progress = ?, note = coalesce(?, note) WHERE id = ?').run(frac, detail.note ?? null, id);
      return p;
    },
    setProgress,
    setBatchProgress(batchId, detail = {}) {
      const b = db.prepare('SELECT project, started_at FROM batches WHERE id = ?').get(batchId);
      return setProgress('batch', batchId, { project: b?.project ?? null, started_at: b?.started_at ?? undefined, ...detail });
    },
    setBatchTaskProgress(batchId, taskKey, detail = {}) {
      const b = db.prepare('SELECT project FROM batches WHERE id = ?').get(batchId);
      return setProgress('batch_task', `${batchId}:${taskKey}`, { project: b?.project ?? null, ...detail });
    },
    getProgress(scope, key) {
      return progressOut(q.progGet.get(scope, String(key)));
    },
    listProgress({ project = null, scope = null, activeOnly = false, limit = 200 } = {}) {
      const where = [];
      const args = [];
      if (project) { where.push('project = ?'); args.push(project); }
      if (scope) { where.push('scope = ?'); args.push(scope); }
      if (activeOnly) where.push('active > 0');
      const lim = Math.max(1, Math.min(1000, Math.floor(Number(limit) || 200)));
      return db.prepare(`SELECT * FROM live_progress ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC LIMIT ?`)
        .all(...args, lim).map((r) => progressOut(r, { includeMeta: true }));
    },
    watchProgress(fn) { progressWatchers.add(fn); },
    unwatchProgress(fn) { progressWatchers.delete(fn); },
    finishJob(id, status, { error = null, note = null, data } = {}) {
      const row = q.job.get(id);
      const merged = data ? JSON.stringify({ ...JSON.parse(row.data), ...data }) : row.data;
      const out = tx(() => {
        const endedAt = new Date().toISOString();
        db.prepare('UPDATE main.jobs SET status = ?, ended = ?, error = ?, note = coalesce(?, note), progress = ?, data = ? WHERE id = ?')
          .run(status, endedAt, error, note, status === 'done' ? 1 : row.progress, merged, id);
        if (FINISHED.has(status)) {
          db.prepare('UPDATE main.jobs SET waiting = waiting - 1 WHERE id IN (SELECT job FROM job_deps WHERE dep = ?)').run(id);
          db.prepare('DELETE FROM job_deps WHERE dep = ?').run(id);
          q.progStopJob.run(endedAt, String(id));
        }
        return jobOut(q.job.get(id));
      });
      if (out?.live_progress) notifyProgress({ scope: 'job', key: String(id), project: out.project ?? null, ...out.live_progress });
      return out;
    },
    // later: behind everything else, as in enqueueJob.
    retryJob(id, note, { later = false } = {}) {
      const row = q.job.get(id);
      if (!row || row.status !== 'failed') return false;
      let data = null;
      try { data = JSON.parse(row.data); } catch {}
      const [resource, tier] = planOf(row.kind, data);
      // Why it failed goes with the error: what it ends as now is not held against the run before. Nor is that it ran out of time.
      return db.prepare(`UPDATE main.jobs SET status = 'queued', error = NULL, data = json_remove(data, '$.why', '$.saw', '$.late'), note = ?, progress = 0, attempts = 0, started = NULL, ended = NULL, waiting = 0, resource = ?, tier = ?
        WHERE id = ? AND status = 'failed'`).run(note ?? null, resource, later ? LATER_TIER : tier, id).changes === 1;
    },
    // A job that stepped back (ingest/scheduler.mjs) with a part of it done: it waits again, new footage behind what
    // had no turn yet (BEGUN_TIER), and that was no attempt at it. late: it ran out of time instead, which is counted.
    putBack(id, note, { late = null } = {}) {
      const n = db.prepare(`UPDATE main.jobs SET status = 'queued', note = ?1, attempts = attempts - ?2, data = CASE WHEN ?3 IS NULL THEN json_set(data, '$.begun', json('true')) ELSE json_set(data, '$.late', ?3) END,
        tier = CASE WHEN ?3 IS NULL AND tier < ${LATER_TIER} THEN max(tier, ${BEGUN_TIER}) ELSE tier END WHERE id = ?4 AND status = 'running'`)
        .run(note ?? null, late === null ? 1 : 0, late, id).changes;
      if (n) q.progStopJob.run(new Date().toISOString(), String(id));
      return n === 1;
    },
    // Whether other new footage waits for its first turn at the same kind of step; one that ran out of time had it. ready: whether some of it could start.
    firstTurnWaits: (job, { ready = false } = {}) => !!db.prepare(`SELECT 1 FROM jobs WHERE kind = ? AND id <> ? AND status = 'queued' AND tier < ${LATER_TIER} AND ${FRESH} AND json_extract(data, '$.late') IS NULL${ready ? ' AND waiting = 0' : ''} LIMIT 1`).get(job.kind, job.id),
    // Whether work goes before what is queued for clips from before.
    beforeLater,
    waitOn(job, dep) {
      if (job === dep || FINISHED.has(q.job.get(dep)?.status ?? 'done') || q.job.get(job)?.status !== 'queued') return false;
      if (!db.prepare('INSERT OR IGNORE INTO job_deps (job, dep) VALUES (?, ?)').run(job, dep).changes) return false;
      db.prepare('UPDATE main.jobs SET waiting = waiting + 1 WHERE id = ?').run(job);
      return true;
    },
    requeueRunning() {
      const n = db.prepare("UPDATE main.jobs SET status = 'queued', note = 'restarted after the daemon stopped' WHERE status = 'running'").run().changes;
      if (n) q.progRequeueJobs.run(new Date().toISOString());
      return n;
    },
    getJob(id) { return jobOut(q.job.get(id)); },
    jobFor(kind, ref, project) {
      return jobOut(db.prepare('SELECT * FROM main.jobs WHERE kind = ? AND ref IS ? AND project IS ? ORDER BY id DESC LIMIT 1').get(kind, ref, project ?? null));
    },
    listJobs({ project, ref, status, limit = 500 } = {}) {
      const where = [];
      const args = [];
      if (project) { where.push('project = ?'); args.push(project); }
      if (ref) { where.push('ref = ?'); args.push(ref); }
      if (status) { where.push('status = ?'); args.push(status); }
      const rows = db.prepare(`SELECT * FROM jobs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`).all(...args, limit);
      if (!rows.length) return [];
      const progMap = new Map();
      const keys = rows.map((r) => String(r.id));
      for (const pr of db.prepare(`SELECT * FROM live_progress WHERE scope = 'job' AND key IN (${keys.map(() => '?').join(', ')})`).all(...keys)) {
        progMap.set(pr.key, progressOut(pr));
      }
      return rows.map((r) => jobOut(r, progMap.get(String(r.id)) ?? null));
    },
    jobProgressSummary(project = null, how = {}) {
      const sum = jobs.jobSummary(project, how);
      return sum.progress;
    },
    // project: one, a list of them, or none for all. So is jobSummary's.
    batchProgressSummary(project = null) {
      const where = project ? 'WHERE b.project IN (SELECT value FROM json_each(?))' : '';
      const args = project ? [JSON.stringify([project].flat())] : [];
      const batches = db.prepare(`SELECT id, status, started_at, ended_at, updated_at, reported_cost_usd FROM batches b ${where} ORDER BY event DESC LIMIT 50`).all(...args);
      if (!batches.length) {
        return { done: 0, total: 0, failed: 0, skipped: 0, active: 0, rate_per_min: null, eta_s: 0, cost_usd: 0, updated_at: null };
      }
      const activeBatches = batches.filter((b) => b.status === 'running' || b.status === 'paused');
      const scope = activeBatches.length ? activeBatches : batches;
      const ids = scope.map((b) => b.id);
      const tRows = db.prepare(`SELECT batch, status, cost_usd, updated_at FROM batch_tasks WHERE batch IN (${ids.map(() => '?').join(', ')})`).all(...ids);
      let done = 0;
      let failed = 0;
      let skipped = 0;
      let active = 0;
      let costUsd = 0;
      let updatedAt = null;
      let earliestStart = null;
      for (const b of scope) {
        costUsd += Number(b.reported_cost_usd) || 0;
        if (b.updated_at && (!updatedAt || b.updated_at > updatedAt)) updatedAt = b.updated_at;
        if (b.started_at && (!earliestStart || b.started_at < earliestStart)) earliestStart = b.started_at;
      }
      for (const t of tRows) {
        if (t.status === 'done') done += 1;
        else if (t.status === 'failed' || t.status === 'blocked') failed += 1;
        else if (t.status === 'skipped' || t.status === 'stopped') skipped += 1;
        else if (t.status === 'running' || t.status === 'retrying') active += 1;
        if (t.updated_at && (!updatedAt || t.updated_at > updatedAt)) updatedAt = t.updated_at;
      }
      const progRows = db.prepare(`SELECT * FROM live_progress WHERE scope = 'batch' AND key IN (${ids.map(() => '?').join(', ')})`).all(...ids);
      for (const pr of progRows) {
        if (pr.updated_at && (!updatedAt || pr.updated_at > updatedAt)) updatedAt = pr.updated_at;
      }
      const total = tRows.length;
      const completed = done + failed + skipped;
      let ratePerMin = null;
      let etaS = active === 0 && completed >= total ? 0 : null;
      if (completed > 0 && earliestStart) {
        const elapsedMs = (activeBatches.length ? now() : Date.parse(updatedAt ?? new Date(now()).toISOString())) - Date.parse(earliestStart);
        if (Number.isFinite(elapsedMs) && elapsedMs >= 50) {
          ratePerMin = Math.round(((completed / elapsedMs) * 60000) * 100) / 100;
          if (total > completed && ratePerMin > 0) etaS = Math.round((((total - completed) / ratePerMin) * 60) * 10) / 10;
        }
      }
      return {
        done,
        total,
        failed,
        skipped,
        active,
        rate_per_min: ratePerMin,
        eta_s: etaS,
        cost_usd: round6(costUsd),
        updated_at: updatedAt,
      };
    },
    // Asked for by several at once (the page, its progress, the menu bar): counted once until a row changes.
    // late: for what is only shown as it goes on. With a long queue a count takes long and a row changes all the time,
    // so the last one does for so many times as long as it took.
    jobSummary(project, { late = false } = {}) {
      if (late) {
        const key = JSON.stringify(project ?? null); const had = lately.get(key); const t0 = performance.now();
        if (had && t0 - had.time < Math.min(LATE_MOST_MS, had.took * LATE_SHARE)) return had.sum;
        const sum = jobs.jobSummary(project); const time = performance.now(); const took = time - t0;
        if (took >= LATE_LEAST_MS) lately.set(key, { sum, time, took }); else lately.delete(key);
        return sum;
      }
      const at = db.prepare('SELECT total_changes() AS n').get().n; const key = JSON.stringify(project ?? null); const span = Math.floor(now() / 5000);
      if (summed.at !== at || summed.span !== span) summed = { at, span, by: new Map() };
      if (!summed.by.has(key)) summed.by.set(key, jobs.countJobs(project));
      return summed.by.get(key);
    },
    countJobs(project) {
      const single = typeof project === 'string';
      const of = !project ? [] : single ? [project] : [JSON.stringify([project].flat())];
      const match = single ? '= ?' : 'IN (SELECT value FROM json_each(?))';
      const rows = db.prepare(`SELECT kind, status, sum(n) AS n FROM (
          SELECT kind, status, count(*) AS n FROM jobs ${project ? `WHERE project ${match}` : ''} GROUP BY kind, status
          UNION ALL SELECT kind, status, n FROM jobs_trimmed ${project ? `WHERE project ${match}` : ''}) GROUP BY kind, status`).all(...of, ...of);
      const byStatus = {};
      const byKind = {};
      for (const r of rows) {
        byStatus[r.status] = (byStatus[r.status] ?? 0) + r.n;
        (byKind[r.kind] ??= {})[r.status] = r.n;
      }
      const runningRows = db.prepare(`SELECT * FROM jobs WHERE status = 'running' ${project ? `AND project ${match}` : ''}`).all(...of);
      const runProgMap = new Map();
      if (runningRows.length) {
        const keys = runningRows.map((r) => String(r.id));
        for (const pr of db.prepare(`SELECT * FROM live_progress WHERE scope = 'job' AND key IN (${keys.map(() => '?').join(', ')})`).all(...keys)) {
          runProgMap.set(pr.key, progressOut(pr));
        }
      }
      const running = runningRows.map((r) => jobOut(r, runProgMap.get(String(r.id)) ?? null));
      const done = byStatus.done ?? 0;
      const skipped = byStatus.skipped ?? 0;
      // A failed job is never counted as finished. One whose step was queued again since is not
      // counted at all: the newer run stands for it (by_status and by_kind still have both).
      const past = !byStatus.failed ? 0 : db.prepare(`SELECT count(*) AS n FROM jobs j WHERE j.status = 'failed' ${project ? `AND j.project ${match}` : ''} AND EXISTS (SELECT 1 FROM jobs k
        WHERE k.kind = j.kind AND k.ref IS j.ref AND k.project IS j.project AND k.id > j.id AND json_extract(k.data, '$.n') IS json_extract(j.data, '$.n'))`).get(...of).n;
      const failed = (byStatus.failed ?? 0) - past;
      const total = Object.values(byStatus).reduce((a, b) => a + b, 0) - past;
      const finished = done + skipped;
      const ended = finished + failed;
      const idle = total === ended;
      const costRow = db.prepare(`SELECT coalesce(sum(cost_usd), 0) AS c, max(updated_at) AS u FROM live_progress WHERE scope = 'job' ${project ? `AND project ${match}` : ''}`).get(...of);
      const lastJobRow = project
        ? { time: [project].flat().map((x) => q.lastJob.get(x)?.time ?? null).filter(Boolean).sort().at(-1) ?? null }
        : db.prepare('SELECT max(coalesce(ended, started, created)) AS time FROM jobs').get();
      let ratePerMin = null;
      let etaS = idle ? 0 : null;
      const activeRates = running.map((j) => j.live_progress?.rate_per_min).filter((x) => typeof x === 'number' && x > 0);
      const activeEtas = running.map((j) => j.live_progress?.eta_s).filter((x) => typeof x === 'number' && Number.isFinite(x));
      if (activeRates.length) {
        ratePerMin = Math.round(activeRates.reduce((a, b) => a + b, 0) * 100) / 100;
      } else if (!idle && ended > 0) {
        const cutoff = new Date(now() - 300000).toISOString();
        const rec = db.prepare(`SELECT count(*) AS n, min(ended) AS first_end FROM jobs WHERE status IN ('done', 'failed', 'skipped') AND ended >= ? ${project ? `AND project ${match}` : ''}`)
          .get(cutoff, ...of);
        if (rec?.n > 0 && rec.first_end) {
          const spanMs = Math.max(1000, now() - Date.parse(rec.first_end));
          ratePerMin = Math.round(((rec.n / spanMs) * 60000) * 100) / 100;
        }
      }
      if (!idle) {
        if (activeEtas.length && total - ended <= running.length) {
          etaS = Math.round(Math.max(...activeEtas) * 10) / 10;
        } else if (ratePerMin && ratePerMin > 0 && total > ended) {
          etaS = Math.round((((total - ended) / ratePerMin) * 60) * 10) / 10;
        } else if (activeEtas.length) {
          etaS = Math.round(Math.max(...activeEtas) * 10) / 10;
        }
      }
      const updatedAt = [costRow?.u ?? null, lastJobRow?.time ?? null].filter(Boolean).sort().at(-1) ?? null;
      const progress = {
        done,
        total,
        failed,
        skipped,
        active: running.length,
        rate_per_min: ratePerMin,
        eta_s: etaS,
        cost_usd: round6(costRow?.c ?? 0),
        updated_at: updatedAt,
      };
      return {
        total,
        finished,
        failed,
        by_status: byStatus,
        by_kind: byKind,
        progress,
        running: running.map((j) => ({
          id: j.id,
          kind: j.kind,
          ref: j.ref,
          progress: j.progress,
          note: j.note,
          ...(j.live_progress ? { live_progress: j.live_progress } : {}),
        })),
        idle,
      };
    },

    // ---------- preview queue (operational bookkeeping, not events) ----------

    enqueuePreviewQueue({ kind, preview_id, render_key, qos = 'agent', lane = null, wait = false, first = false, spec = null }) {
      const qVal = qos === 'owner' ? 'owner' : 'agent';
      const lVal = qVal === 'owner' ? null : (lane ?? null);
      const specJson = spec ? JSON.stringify(spec) : null;
      db.prepare(`INSERT INTO preview_queue (kind, preview_id, render_key, qos, lane, wait, first, spec, created)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (kind, preview_id) DO UPDATE SET
          render_key = excluded.render_key,
          qos = CASE WHEN preview_queue.qos = 'owner' OR excluded.qos = 'owner' THEN 'owner' ELSE 'agent' END,
          lane = CASE WHEN preview_queue.qos = 'owner' OR excluded.qos = 'owner' THEN NULL ELSE excluded.lane END,
          wait = CASE WHEN preview_queue.wait = 0 OR excluded.wait = 0 THEN 0 ELSE 1 END,
          first = CASE WHEN preview_queue.first = 1 OR excluded.first = 1 THEN 1 ELSE 0 END,
          spec = coalesce(excluded.spec, preview_queue.spec)`).run(
        kind, preview_id, render_key, qVal, lVal, wait ? 1 : 0, first ? 1 : 0, specJson, new Date().toISOString(),
      );
    },
    removePreviewQueue(kind, preview_id) {
      return db.prepare('DELETE FROM preview_queue WHERE kind = ? AND preview_id = ?').run(kind, preview_id).changes;
    },
    listPreviewQueue(kind = null) {
      const sql = kind
        ? "SELECT * FROM preview_queue WHERE kind = ? ORDER BY (qos = 'owner') DESC, first DESC, id ASC"
        : "SELECT * FROM preview_queue ORDER BY (qos = 'owner') DESC, first DESC, id ASC";
      return (kind ? db.prepare(sql).all(kind) : db.prepare(sql).all()).map((r) => {
        let spec = null;
        let invalid = false;
        if (r.spec !== null && r.spec !== undefined) {
          try {
            const parsed = JSON.parse(r.spec);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) spec = parsed;
            else invalid = true;
          } catch {
            invalid = true;
          }
        }
        return {
          id: r.id, kind: r.kind, preview_id: r.preview_id, render_key: r.render_key, qos: r.qos,
          lane: r.lane ?? null, wait: !!r.wait, first: !!r.first, spec, invalid, created: r.created,
        };
      });
    },
  };
  return jobs;
}
