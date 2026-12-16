//
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Refusal, checkProjectId, isStr, isNum, isBool, unknownFields } from './refusal.mjs';
import { requestMeta } from './store.mjs';
import { round6 } from './records.mjs';
import { checkRole } from './roles.mjs';
import { workFor } from './scene-work.mjs';
import { cleanName, NAME_MAX } from './scenes.mjs';
import { runWaits, shownIn } from './reasons.mjs';

const execFileP = promisify(execFile);

export const BATCH_ID = /^bt[1-9]\d{0,11}$/;
export const TASK_KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._[\]-]{0,79}$/;
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const BATCH_ACTIONS = ['start', 'pause', 'resume', 'stop'];
const TASK_MODES = ['agent', 'ask'];
const BATTERY_POLICIES = ['pause', 'continue'];
const MAX_TASKS = 100;
const TEXT_MAX = 4000;
const TERMINAL_TASK = new Set(['done', 'blocked', 'failed', 'skipped', 'stopped']);
const UNMET_DEP = new Set(['blocked', 'failed', 'skipped', 'stopped']);
const TRANSIENT_STATUSES = new Set([429, 502, 503, 529]);
const AUTH_STATUSES = new Set([401, 403]);
const TRANSIENT_TEXT = /\b(?:API Error:?\s*|HTTP\s+|status\s+)(429|502|503|529)\b|overloaded_error|rate_limit_error/i;

export const DEFAULT_BATCH_LIMITS = Object.freeze({
  max_runs: 100,
  max_minutes: 240,
  max_cost_usd: 25,
  max_versions: 100,
  max_consecutive_failures: 3,
  max_retries: 2,
  min_free_gb: 5,
});

export const DEFAULT_BATCH_POLICY = Object.freeze({
  auto_go: true,
  park_on_ruling_conflict: true,
  prerender: true,
  keep_awake: false,
  on_battery: 'continue',
});

export const BATCH_KINDS = Object.freeze({ owner: ['batch'], daemon: ['batch_state'] });

export const BATCH_VIEWS = `
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  event INTEGER NOT NULL,
  last_event INTEGER NOT NULL DEFAULT 0,
  time TEXT NOT NULL,
  project TEXT NOT NULL,
  actor TEXT NOT NULL,
  title TEXT NOT NULL,
  stop_at TEXT,
  limits TEXT NOT NULL,
  policy TEXT NOT NULL,
  status TEXT NOT NULL,
  stop_reason TEXT,
  pause_reason TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  updated_at TEXT NOT NULL,
  runs_count INTEGER NOT NULL DEFAULT 0,
  versions_count INTEGER NOT NULL DEFAULT 0,
  reported_cost_usd REAL NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS batches_project ON batches (project, event);
CREATE INDEX IF NOT EXISTS batches_project_last ON batches (project, last_event);
CREATE INDEX IF NOT EXISTS batches_status ON batches (status, event);
CREATE TABLE IF NOT EXISTS batch_tasks (
  batch TEXT NOT NULL,
  idx INTEGER NOT NULL,
  key TEXT NOT NULL,
  scene TEXT,
  thread TEXT,
  role TEXT,
  mode TEXT NOT NULL,
  text TEXT NOT NULL,
  model TEXT,
  versions_max INTEGER,
  after TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  run TEXT,
  runs TEXT NOT NULL DEFAULT '[]',
  exports TEXT NOT NULL DEFAULT '[]',
  cost_usd REAL NOT NULL DEFAULT 0,
  reason TEXT,
  rulings TEXT NOT NULL DEFAULT '[]',
  held TEXT,
  milestone TEXT,
  started_at TEXT,
  ended_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (batch, key)
);
CREATE INDEX IF NOT EXISTS batch_tasks_order ON batch_tasks (batch, idx);
CREATE INDEX IF NOT EXISTS batch_tasks_blocked ON batch_tasks (status, batch, updated_at) WHERE status = 'blocked';
`;

export const BATCH_TABLES = ['batches', 'batch_tasks'];

// Non-view local UI watermark table (outside the event chain, survives rebuildViews and restart).
export const SEEN_TABLE = `
CREATE TABLE IF NOT EXISTS owner_seen (
  project TEXT PRIMARY KEY,
  event_id INTEGER NOT NULL,
  time TEXT NOT NULL
);
`;

const json = (s, dflt = null) => (s === null || s === undefined ? dflt : JSON.parse(s));
const fail = (field, fix, status = 422) => { throw new Refusal({ field, fix }, status); };
const MACHINE_REASON_RE = /^(?:owner_stopped|stopped|declined|interrupted(?:-with-exports)?|standing-noes|ruling-conflict|plan-waiting|held|missing-input|versions|timeout|failed|turn|finished|max_runs|max_minutes|stop_at|max_cost_usd|max_versions|max_consecutive_failures|min_free_gb|battery|owner)(?: \(\d{3}\)| \d{3})?$/;

function clampLimit(raw, dflt = 50, max = 200) {
  const n = Math.floor(Number(raw));
  return Number.isSafeInteger(n) && n >= 1 ? Math.min(max, n) : dflt;
}

export function defaultRetryDelayMs(attempt) {
  if (attempt <= 1) return 30000;
  if (attempt === 2) return 120000;
  return Math.min(300000, 30000 * (2 ** (attempt - 1)));
}

export async function defaultPowerStatus() {
  try {
    const { stdout } = await execFileP('/usr/bin/pmset', ['-g', 'batt'], { timeout: 3000 });
    return { onBattery: /'Battery Power'/i.test(stdout) };
  } catch {
    return { onBattery: false };
  }
}

export function freeDiskGb(dir, statfs = (d) => fs.statfsSync(d)) {
  try {
    const st = statfs(dir);
    if (!st || st.bavail === undefined || st.bsize === undefined) return Infinity;
    const bytes = Number(BigInt(st.bavail) * BigInt(st.bsize));
    return Number.isFinite(bytes) ? bytes / (1024 ** 3) : Infinity;
  } catch {
    return Infinity;
  }
}

// Replay one batch or batch_state event into batches and batch_tasks views.
export function applyBatches(db, ev, p) {
  if (ev.kind === 'batch') {
    const action = p.action;
    if (action === 'start') {
      db.prepare(`INSERT OR REPLACE INTO batches (
        id, event, last_event, time, project, actor, title, stop_at, limits, policy, status, stop_reason, pause_reason,
        started_at, ended_at, updated_at, runs_count, versions_count, reported_cost_usd, consecutive_failures
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', NULL, NULL, ?, NULL, ?, 0, 0, 0, 0)`).run(
        ev.ref, ev.id, ev.id, ev.time, ev.project, ev.actor, p.title, p.stop_at ?? null,
        JSON.stringify(p.limits), JSON.stringify(p.policy), ev.time, ev.time,
      );
      const ins = db.prepare(`INSERT OR REPLACE INTO batch_tasks (
        batch, idx, key, scene, thread, role, mode, text, model, versions_max, after,
        status, attempts, run, runs, exports, cost_usd, reason, rulings, held, milestone, started_at, ended_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, NULL, '[]', '[]', 0, NULL, '[]', NULL, NULL, NULL, NULL, ?)`);
      (p.tasks ?? []).forEach((t, idx) => {
        ins.run(
          ev.ref, idx, t.key, t.scene ?? null, t.thread ?? null, t.role ?? null, t.mode, t.text,
          t.model ?? null, t.versions_max ?? null, JSON.stringify(t.after ?? []), ev.time,
        );
      });
      return;
    }
    const id = p.batch ?? ev.ref;
    if (action === 'pause') {
      db.prepare("UPDATE batches SET status = 'paused', pause_reason = 'owner', updated_at = ?, last_event = ? WHERE id = ? AND status = 'running'").run(ev.time, ev.id, id);
    } else if (action === 'resume') {
      db.prepare("UPDATE batches SET status = 'running', pause_reason = NULL, updated_at = ?, last_event = ? WHERE id = ? AND status = 'paused'").run(ev.time, ev.id, id);
    } else if (action === 'stop') {
      db.prepare("UPDATE batches SET status = 'stopped', stop_reason = 'owner_stopped', pause_reason = NULL, ended_at = coalesce(ended_at, ?), updated_at = ?, last_event = ? WHERE id = ? AND status IN ('running', 'paused')").run(ev.time, ev.time, ev.id, id);
      db.prepare("UPDATE batch_tasks SET status = 'stopped', reason = 'owner_stopped', ended_at = coalesce(ended_at, ?), updated_at = ? WHERE batch = ? AND status IN ('queued', 'retrying')").run(ev.time, ev.time, id);
    }
    return;
  }

  if (ev.kind !== 'batch_state') return;
  const id = p.batch ?? ev.ref;
  if (p.op === 'task') {
    const cur = db.prepare('SELECT * FROM batch_tasks WHERE batch = ? AND key = ?').get(id, p.key);
    if (!cur) return;
    const prevRuns = json(cur.runs, []);
    const nextRun = p.run !== undefined ? p.run : cur.run;
    const runs = nextRun && !prevRuns.includes(nextRun) ? [...prevRuns, nextRun] : prevRuns;
    const prevExports = json(cur.exports, []);
    const exportsList = Array.isArray(p.exports) ? [...new Set([...prevExports, ...p.exports])] : prevExports;
    const attempts = Number.isInteger(p.attempts) ? p.attempts : cur.attempts;
    const costUsd = typeof p.cost_usd === 'number' && Number.isFinite(p.cost_usd) ? round6(p.cost_usd) : cur.cost_usd;
    const reason = p.reason !== undefined ? p.reason : cur.reason;
    const rulings = Array.isArray(p.rulings) ? p.rulings : json(cur.rulings, []);
    const held = p.held !== undefined ? p.held : cur.held;
    const milestone = p.milestone !== undefined ? JSON.stringify(p.milestone) : cur.milestone;
    const startedAt = cur.started_at ?? (p.status === 'running' ? ev.time : null);
    const endedAt = TERMINAL_TASK.has(p.status) ? (cur.ended_at ?? ev.time) : null;
    db.prepare(`UPDATE batch_tasks SET status = ?, attempts = ?, run = ?, runs = ?, exports = ?, cost_usd = ?,
      reason = ?, rulings = ?, held = ?, milestone = ?, started_at = ?, ended_at = ?, updated_at = ?
      WHERE batch = ? AND key = ?`).run(
      p.status, attempts, nextRun, JSON.stringify(runs), JSON.stringify(exportsList), costUsd,
      reason, JSON.stringify(rulings), held, milestone, startedAt, endedAt, ev.time, id, p.key,
    );
    const agg = db.prepare('SELECT coalesce(sum(json_array_length(exports)), 0) AS versions, coalesce(sum(cost_usd), 0) AS cost FROM batch_tasks WHERE batch = ?').get(id);
    const bRow = db.prepare('SELECT runs_count, consecutive_failures FROM batches WHERE id = ?').get(id);
    if (bRow) {
      const nextRunsCount = bRow.runs_count + (p.run_started ? 1 : 0);
      const nextFails = Number.isInteger(p.consecutive_failures) ? p.consecutive_failures : bRow.consecutive_failures;
      db.prepare('UPDATE batches SET runs_count = ?, versions_count = ?, reported_cost_usd = ?, consecutive_failures = ?, updated_at = ?, last_event = ? WHERE id = ?').run(
        nextRunsCount, agg.versions, round6(agg.cost), nextFails, ev.time, ev.id, id,
      );
    }
    return;
  }

  if (p.op === 'batch') {
    const cur = db.prepare('SELECT status, pause_reason FROM batches WHERE id = ?').get(id);
    if (!cur || cur.status === 'stopped' || cur.status === 'done') return;
    // Daemon battery pause only applies while running (never overrides an owner pause or stop).
    if (p.status === 'paused' && cur.status !== 'running') return;
    // Daemon auto-resume only applies to a battery-paused batch (never resumes an owner pause).
    if (p.status === 'running' && (cur.status !== 'paused' || cur.pause_reason !== 'battery')) return;
    const sets = ['status = ?', 'updated_at = ?', 'last_event = ?'];
    const args = [p.status, ev.time, ev.id];
    if (p.stop_reason !== undefined) { sets.push('stop_reason = ?'); args.push(p.stop_reason); }
    if (p.pause_reason !== undefined) { sets.push('pause_reason = ?'); args.push(p.pause_reason); }
    if (p.ended === true || p.status === 'done' || p.status === 'stopped') { sets.push('ended_at = coalesce(ended_at, ?)'); args.push(ev.time); }
    const guard = p.status === 'paused'
      ? "WHERE id = ? AND status = 'running'"
      : "WHERE id = ? AND status NOT IN ('stopped', 'done')";
    const res = db.prepare(`UPDATE batches SET ${sets.join(', ')} ${guard}`).run(...args, id);
    if (res.changes && p.skip_remaining === true) {
      db.prepare("UPDATE batch_tasks SET status = 'skipped', reason = ?, ended_at = coalesce(ended_at, ?), updated_at = ? WHERE batch = ? AND status IN ('queued', 'retrying')").run(
        p.stop_reason ?? 'stopped', ev.time, ev.time, id,
      );
    }
  }
}

// Store-level read/write helpers attached to openStore().
export function batchStore({ db, tx, append, needProject, head, daemon }) {
  const batchOut = (r) => r && ({
    id: r.id, event: r.event, last_event: r.last_event ?? r.event, time: r.time, project: r.project, actor: r.actor, title: r.title,
    stop_at: r.stop_at, limits: json(r.limits, {}), policy: json(r.policy, {}),
    status: r.status, stop_reason: r.stop_reason, pause_reason: r.pause_reason,
    started_at: r.started_at, ended_at: r.ended_at, updated_at: r.updated_at,
    runs_count: r.runs_count, versions_count: r.versions_count,
    reported_cost_usd: round6(r.reported_cost_usd), consecutive_failures: r.consecutive_failures,
  });
  const taskOut = (r) => r && ({
    batch: r.batch, idx: r.idx, key: r.key, scene: r.scene, thread: r.thread, role: r.role,
    mode: r.mode, text: r.text, model: r.model, versions_max: r.versions_max,
    after: json(r.after, []), status: r.status, attempts: r.attempts,
    run: r.run, runs: json(r.runs, []), exports: json(r.exports, []),
    cost_usd: round6(r.cost_usd), reason: r.reason, rulings: json(r.rulings, []),
    held: r.held, milestone: json(r.milestone, null),
    started_at: r.started_at, ended_at: r.ended_at, updated_at: r.updated_at,
  });

  function getSeen(project) {
    const row = db.prepare('SELECT event_id, time FROM owner_seen WHERE project = ?').get(project);
    return { event_id: row?.event_id ?? 0, time: row?.time ?? null };
  }

  function markSeen(project, eventId = null) {
    checkProjectId(project, 'project');
    needProject(project);
    const curHead = head().id;
    let id = curHead;
    if (eventId !== undefined && eventId !== null) {
      if (!Number.isSafeInteger(eventId) || eventId < 0 || eventId > curHead) {
        fail('event_id', `event_id must be a whole number from 0 to ${curHead}.`);
      }
      id = eventId;
    }
    const time = new Date().toISOString();
    db.prepare('INSERT OR REPLACE INTO owner_seen (project, event_id, time) VALUES (?, ?, ?)').run(project, id, time);
    return { event_id: id, time };
  }

  const seenRowOut = (r) => ({
    event_id: r.event_id ?? 0,
    time: r.time ?? null,
    events: r.events ?? 0,
    exports: r.exports ?? 0,
    runs: r.runs ?? 0,
    batches: r.batches ?? 0,
    blocked: r.blocked ?? 0,
    decisions: r.decisions ?? 0,
    scene_proposals: r.scene_proposals ?? 0,
  });

  const qSinceOne = db.prepare(`
    SELECT
      coalesce(s.event_id, 0) AS event_id,
      s.time AS time,
      (SELECT count(*) FROM events e WHERE e.project = p.id AND e.id > coalesce(s.event_id, 0) AND e.class <> 'N') AS events,
      (SELECT count(*) FROM exports x WHERE x.project = p.id AND x.event > coalesce(s.event_id, 0)) AS exports,
      (SELECT count(*) FROM batches b WHERE b.project = p.id AND b.last_event > coalesce(s.event_id, 0)) AS batches,
      (SELECT count(*) FROM calls c WHERE c.via = 'runner' AND c.tool = 'run_start' AND c.project = p.id AND c.time > coalesce(s.time, '')) AS runs,
      (SELECT count(*) FROM batch_tasks t JOIN batches b ON b.id = t.batch WHERE b.project = p.id AND t.status = 'blocked' AND t.updated_at > coalesce(s.time, '')) AS blocked,
      (SELECT count(*) FROM posts po WHERE po.project = p.id AND po.kind = 'decision' AND po.superseded_by IS NULL AND po.event > coalesce(s.event_id, 0) AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.post = po.id AND a.author = 'owner')) AS decisions,
      (SELECT count(*) FROM scene_proposals sp WHERE sp.project = p.id AND sp.status = 'open' AND sp.event > coalesce(s.event_id, 0)) AS scene_proposals
    FROM projects p
    LEFT JOIN owner_seen s ON s.project = p.id
    WHERE p.id = ?
  `);

  const qSinceAll = db.prepare(`
    SELECT
      p.id AS project,
      coalesce(s.event_id, 0) AS event_id,
      s.time AS time,
      (SELECT count(*) FROM events e WHERE e.project = p.id AND e.id > coalesce(s.event_id, 0) AND e.class <> 'N') AS events,
      (SELECT count(*) FROM exports x WHERE x.project = p.id AND x.event > coalesce(s.event_id, 0)) AS exports,
      (SELECT count(*) FROM batches b WHERE b.project = p.id AND b.last_event > coalesce(s.event_id, 0)) AS batches,
      (SELECT count(*) FROM calls c WHERE c.via = 'runner' AND c.tool = 'run_start' AND c.project = p.id AND c.time > coalesce(s.time, '')) AS runs,
      (SELECT count(*) FROM batch_tasks t JOIN batches b ON b.id = t.batch WHERE b.project = p.id AND t.status = 'blocked' AND t.updated_at > coalesce(s.time, '')) AS blocked,
      (SELECT count(*) FROM posts po WHERE po.project = p.id AND po.kind = 'decision' AND po.superseded_by IS NULL AND po.event > coalesce(s.event_id, 0) AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.post = po.id AND a.author = 'owner')) AS decisions,
      (SELECT count(*) FROM scene_proposals sp WHERE sp.project = p.id AND sp.status = 'open' AND sp.event > coalesce(s.event_id, 0)) AS scene_proposals
    FROM projects p
    LEFT JOIN owner_seen s ON s.project = p.id
    ORDER BY p.id
  `);

  function sinceSeen(project) {
    checkProjectId(project, 'project');
    needProject(project);
    return seenRowOut(qSinceOne.get(project) ?? {});
  }

  function sinceSeenAll() {
    const out = {};
    for (const r of qSinceAll.all()) out[r.project] = seenRowOut(r);
    return out;
  }

  return {
    getBatch(id) {
      if (typeof id !== 'string' || !BATCH_ID.test(id)) return null;
      return batchOut(db.prepare('SELECT * FROM batches WHERE id = ?').get(id));
    },
    listBatches({ project, status, limit = 50 } = {}) {
      const where = [];
      const args = [];
      if (project) { where.push('project = ?'); args.push(project); }
      if (status) {
        const list = Array.isArray(status) ? status : [status];
        where.push(`status IN (${list.map(() => '?').join(', ')})`);
        args.push(...list);
      }
      const order = status ? 'ORDER BY event ASC' : 'ORDER BY event DESC';
      const safeLimit = clampLimit(limit, 50, 200);
      return db.prepare(`SELECT * FROM batches ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ${order} LIMIT ?`).all(...args, safeLimit).map(batchOut);
    },
    listBatchTasks(batchId) {
      return db.prepare('SELECT * FROM batch_tasks WHERE batch = ? ORDER BY idx').all(batchId).map(taskOut);
    },
    listBatchTasksFor(batchIds) {
      const map = new Map();
      if (!Array.isArray(batchIds) || !batchIds.length) return map;
      for (const id of batchIds) map.set(id, []);
      const rows = db.prepare(`SELECT * FROM batch_tasks WHERE batch IN (${batchIds.map(() => '?').join(', ')}) ORDER BY batch, idx`).all(...batchIds);
      for (const r of rows) map.get(r.batch)?.push(taskOut(r));
      return map;
    },
    getBatchTask(batchId, key) {
      return taskOut(db.prepare('SELECT * FROM batch_tasks WHERE batch = ? AND key = ?').get(batchId, key));
    },
    recordBatchState(project, batchId, payload, { cls } = {}) {
      const hasFreeText = Boolean(
        (Array.isArray(payload?.milestone?.plan_lines) && payload.milestone.plan_lines.length > 0)
        || (typeof payload?.held === 'string' && payload.held.length > 0)
        || (typeof payload?.reason === 'string' && payload.reason.length > 0 && !MACHINE_REASON_RE.test(payload.reason)),
      );
      const evClass = (cls === 'P' || hasFreeText) ? 'P' : (cls ?? 'D');
      return tx(() => append({ ...daemon, project, ref: batchId, class: evClass }, 'batch_state', { ...payload, batch: batchId }));
    },
    getSeen,
    markSeen,
    sinceSeen,
    sinceSeenAll,
  };
}

// Validate limits object strictly with unknownFields and sane bounds.
function validateLimits(input) {
  if (input === undefined || input === null) return { ...DEFAULT_BATCH_LIMITS };
  if (typeof input !== 'object' || Array.isArray(input)) fail('limits', 'limits must be an object.');
  const bad = unknownFields(input, Object.keys(DEFAULT_BATCH_LIMITS), { prefix: 'limits', what: 'batch limits' });
  if (bad.length) throw new Refusal(bad);
  const out = { ...DEFAULT_BATCH_LIMITS };
  const intRange = (k, min, max) => {
    if (input[k] === undefined) return;
    if (!Number.isInteger(input[k]) || input[k] < min || input[k] > max) {
      fail(`limits.${k}`, `${k} must be a whole number from ${min} to ${max}.`);
    }
    out[k] = input[k];
  };
  const numRange = (k, min, max) => {
    if (input[k] === undefined) return;
    if (!isNum(input[k]) || input[k] < min || input[k] > max) {
      fail(`limits.${k}`, `${k} must be a number from ${min} to ${max}.`);
    }
    out[k] = round6(input[k]);
  };
  intRange('max_runs', 1, 500);
  numRange('max_minutes', 0.01, 1440);
  numRange('max_cost_usd', 0, 1000);
  intRange('max_versions', 1, 500);
  intRange('max_consecutive_failures', 1, 50);
  intRange('max_retries', 0, 10);
  numRange('min_free_gb', 0, 10000);
  return out;
}

// Validate policy object strictly with unknownFields and defaults.
function validatePolicy(input) {
  if (input === undefined || input === null) return { ...DEFAULT_BATCH_POLICY };
  if (typeof input !== 'object' || Array.isArray(input)) fail('policy', 'policy must be an object.');
  const bad = unknownFields(input, Object.keys(DEFAULT_BATCH_POLICY), { prefix: 'policy', what: 'batch policy' });
  if (bad.length) throw new Refusal(bad);
  const out = { ...DEFAULT_BATCH_POLICY };
  for (const k of ['auto_go', 'park_on_ruling_conflict', 'prerender', 'keep_awake']) {
    if (input[k] !== undefined) {
      if (!isBool(input[k])) fail(`policy.${k}`, `${k} must be true or false.`);
      out[k] = input[k];
    }
  }
  if (input.on_battery !== undefined) {
    if (!BATTERY_POLICIES.includes(input.on_battery)) {
      fail('policy.on_battery', `on_battery must be one of ${BATTERY_POLICIES.join(', ')}.`);
    }
    out.on_battery = input.on_battery;
  }
  return out;
}

// Validate tasks list strictly: unique keys, acyclic after[] DAG, valid refs within project.
function validateTasks(store, door, project, rawTasks) {
  if (!Array.isArray(rawTasks) || rawTasks.length < 1 || rawTasks.length > MAX_TASKS) {
    fail('tasks', `tasks must be a list of 1 to ${MAX_TASKS} task objects.`);
  }
  const seenKeys = new Set();
  const tasks = rawTasks.map((t, i) => {
    const pf = `tasks[${i}]`;
    if (!t || typeof t !== 'object' || Array.isArray(t)) fail(pf, `${pf} must be an object.`);
    const bad = unknownFields(t, ['key', 'scene', 'thread', 'role', 'mode', 'text', 'model', 'versions_max', 'after'], { prefix: pf, what: 'a batch task' });
    if (bad.length) throw new Refusal(bad);
    if (typeof t.key !== 'string' || !TASK_KEY.test(t.key)) {
      fail(`${pf}.key`, 'key must be lowercase letters, digits, dots, underscores or dashes (1 to 64 characters).');
    }
    if (seenKeys.has(t.key)) fail(`${pf}.key`, `duplicate task key "${t.key}": each task key in a batch must be unique.`);
    seenKeys.add(t.key);
    if (!TASK_MODES.includes(t.mode)) fail(`${pf}.mode`, `mode must be one of ${TASK_MODES.join(', ')}.`);
    if (!isStr(t.text) || t.text.length > TEXT_MAX) fail(`${pf}.text`, `text must be non-empty text of up to ${TEXT_MAX} characters.`);
    const work = workFor(store, project, { scene: t.scene, thread: t.thread });
    let role = null;
    if (t.role !== undefined && t.role !== null) {
      role = checkRole(t.role);
      if (door.scrub(role) !== role) fail(`${pf}.role`, 'role must be plain words, never a file path or media file name.');
    }
    let model = null;
    if (t.model !== undefined && t.model !== null) {
      if (typeof t.model !== 'string' || !MODEL_RE.test(t.model)) fail(`${pf}.model`, 'model must be a model name or alias.');
      model = t.model;
    }
    let versionsMax = null;
    if (t.versions_max !== undefined && t.versions_max !== null) {
      if (!Number.isInteger(t.versions_max) || t.versions_max < 1 || t.versions_max > 10) {
        fail(`${pf}.versions_max`, 'versions_max must be a whole number from 1 to 10.');
      }
      versionsMax = t.versions_max;
    }
    let after = [];
    if (t.after !== undefined && t.after !== null) {
      if (!Array.isArray(t.after) || t.after.length > MAX_TASKS) fail(`${pf}.after`, 'after must be a list of task keys.');
      const depSet = new Set();
      for (let j = 0; j < t.after.length; j++) {
        const dk = t.after[j];
        if (typeof dk !== 'string' || !TASK_KEY.test(dk)) fail(`${pf}.after[${j}]`, 'each entry in after must be a task key.');
        if (dk === t.key) fail(`${pf}.after[${j}]`, `task "${t.key}" cannot depend on itself.`);
        if (depSet.has(dk)) fail(`${pf}.after[${j}]`, `duplicate dependency "${dk}" in after.`);
        depSet.add(dk);
      }
      after = [...depSet];
    }
    return {
      key: t.key,
      ...(work?.scene ? { scene: work.scene } : {}),
      ...(work?.thread ? { thread: work.thread } : {}),
      ...(role ? { role } : {}),
      mode: t.mode,
      text: door.scrub(t.text),
      ...(model ? { model } : {}),
      ...(versionsMax !== null ? { versions_max: versionsMax } : {}),
      after,
    };
  });

  // Verify every after[] references a task key in this batch and the graph is acyclic (3-color DFS).
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  for (let i = 0; i < tasks.length; i++) {
    for (let j = 0; j < tasks[i].after.length; j++) {
      const dk = tasks[i].after[j];
      if (!byKey.has(dk)) fail(`tasks[${i}].after[${j}]`, `unknown dependency "${dk}": every key in after must match a task in this batch.`);
    }
  }
  const color = new Map(); // 0 = unvisited, 1 = visiting, 2 = done
  const visit = (key, trail) => {
    const c = color.get(key) ?? 0;
    if (c === 1) fail('tasks', `dependency cycle detected involving "${key}" (${[...trail, key].join(' -> ')}).`);
    if (c === 2) return;
    color.set(key, 1);
    for (const dep of byKey.get(key).after) visit(dep, [...trail, key]);
    color.set(key, 2);
  };
  for (const t of tasks) visit(t.key, []);
  return tasks;
}

export function createBatches({
  store,
  runner,
  previews = null,
  door,
  dataDir,
  log = () => {},
  onActiveChange = () => {},
  statfs = (d) => fs.statfsSync(d),
  powerStatus = defaultPowerStatus,
  now = () => Date.now(),
  retryDelayMs = defaultRetryDelayMs,
  batteryPollMs = 60000,
} = {}) {
  const db = store.db;
  const R = "via = 'runner'";
  const q = {
    event: db.prepare('SELECT id, kind, project, ref, payload FROM events WHERE id = ?'),
    newestCall: db.prepare(`SELECT * FROM calls WHERE lane = ? AND tool = ? AND ${R} ORDER BY id DESC LIMIT 1`),
    toolCalls: db.prepare(`SELECT tool, status, refusal FROM calls WHERE lane = ? AND ${R} AND substr(tool, 1, 4) <> 'run_' ORDER BY id`),
    exportsOfLane: db.prepare('SELECT id FROM exports WHERE author = ? ORDER BY event'),
    branchHeldByLane: db.prepare('SELECT branch, held FROM branch_states WHERE author = ? AND held IS NOT NULL ORDER BY event DESC LIMIT 1'),
    ownerHeldOnScene: db.prepare(`SELECT bs.branch, bs.held FROM branch_states bs
      JOIN branches b ON b.id = bs.branch
      WHERE bs.project = ? AND b.scene = ? AND bs.held IS NOT NULL AND bs.owner_event IS NOT NULL
      ORDER BY bs.event DESC LIMIT 1`),
    projectHeldBranches: db.prepare(`SELECT bs.branch, bs.held, bs.author, b.scene, b.label
      FROM branch_states bs JOIN branches b ON b.id = bs.branch
      WHERE bs.project = ? AND bs.held IS NOT NULL ORDER BY bs.event DESC`),
  };

  // ---------- owner op: batch (start | pause | resume | stop) ----------

  function batchDraft(input, request) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      fail('batch', 'batch must be an object with action: start, pause, resume or stop.');
    }
    const { action } = input;
    if (!BATCH_ACTIONS.includes(action)) fail('action', `action must be one of ${BATCH_ACTIONS.join(', ')}.`);

    if (action === 'start') {
      const bad = unknownFields(input, ['action', 'project', 'title', 'stop_at', 'limits', 'policy', 'tasks'], { what: 'a batch start' });
      if (bad.length) throw new Refusal(bad);
      const project = checkProjectId(input.project, 'project');
      store.needProject(project);
      if (!isStr(input.title) || input.title.length > NAME_MAX) fail('title', `title must be non-empty text of up to ${NAME_MAX} characters.`);
      const title = cleanName(input.title, NAME_MAX);
      if (!title) fail('title', `title must be non-empty text of up to ${NAME_MAX} characters.`);
      let stopAt = null;
      if (input.stop_at !== undefined && input.stop_at !== null) {
        if (!isStr(input.stop_at) || input.stop_at.length > 64 || !ISO_TS.test(input.stop_at.trim()) || !Number.isFinite(Date.parse(input.stop_at.trim()))) {
          fail('stop_at', 'stop_at must be an ISO 8601 timestamp, e.g. "2026-12-17T07:00:00Z".');
        }
        if (Date.parse(input.stop_at.trim()) <= now()) {
          fail('stop_at', 'stop_at must be a future ISO 8601 timestamp.');
        }
        stopAt = new Date(Date.parse(input.stop_at.trim())).toISOString();
      }
      const limits = validateLimits(input.limits);
      const policy = validatePolicy(input.policy);
      const tasks = validateTasks(store, door, project, input.tasks);
      return {
        kind: 'batch',
        project,
        ref_prefix: 'bt',
        ref: null,
        about: null,
        class: 'P',
        payload: {
          action: 'start',
          title,
          ...(stopAt ? { stop_at: stopAt } : {}),
          limits,
          policy,
          tasks,
          request: requestMeta(request),
        },
      };
    }

    const bad = unknownFields(input, ['action', 'batch', 'project'], { what: `a batch ${action}` });
    if (bad.length) throw new Refusal(bad);
    if (typeof input.batch !== 'string' || !BATCH_ID.test(input.batch)) {
      fail('batch', 'batch must be a batch id, e.g. "bt12".');
    }
    const checkState = () => {
      const b = store.getBatch(input.batch);
      if (!b) fail('batch', `no batch ${input.batch}.`, 404);
      if (input.project !== undefined && b.project !== input.project) {
        fail('project', `batch ${b.id} belongs to project ${b.project}.`, 409);
      }
      if (action === 'pause' && b.status !== 'running') fail('batch', `${b.id} is ${b.status}: only a running batch can be paused.`, 409);
      if (action === 'resume' && b.status !== 'paused') fail('batch', `${b.id} is ${b.status}: only a paused batch can be resumed.`, 409);
      if (action === 'stop' && !['running', 'paused'].includes(b.status)) fail('batch', `${b.id} is already ${b.status}.`, 409);
      return b;
    };
    const b = checkState();
    return {
      kind: 'batch',
      project: b.project,
      ref: b.id,
      about: null,
      class: 'D',
      payload: { action, batch: b.id, request: requestMeta(request) },
      check: () => { checkState(); },
    };
  }

  store.ownerOp?.('batch', batchDraft);

  // ---------- scheduler internals ----------

  let stopping = false;
  let pumping = false;
  let repump = false;
  const retryTimers = new Map(); // `${batchId}:${taskKey}` -> timer
  const batteryTimers = new Map(); // batchId -> timer
  let idleTimer = null;
  const liveTasks = new Map();

  function notifyActive() {
    try { onActiveChange(); } catch { /* ignore */ }
  }

  function clearRetryTimers(batchId = null) {
    for (const [k, t] of retryTimers) {
      if (!batchId || k.startsWith(`${batchId}:`)) {
        clearTimeout(t);
        retryTimers.delete(k);
      }
    }
  }

  function clearBatteryTimer(batchId = null) {
    for (const [k, t] of batteryTimers) {
      if (!batchId || k === batchId) {
        clearTimeout(t);
        batteryTimers.delete(k);
      }
    }
  }

  function runCostOf(runId) {
    const planRow = q.newestCall.get(runId, 'run_plan');
    const endRow = q.newestCall.get(runId, 'run_end');
    const pCost = planRow ? json(planRow.args)?.cost_usd : null;
    const eCost = endRow ? json(endRow.args)?.cost_usd : null;
    return round6((typeof pCost === 'number' && Number.isFinite(pCost) ? pCost : 0) + (typeof eCost === 'number' && Number.isFinite(eCost) ? eCost : 0));
  }

  function buildMilestone(runId) {
    const planRow = q.newestCall.get(runId, 'run_plan');
    const endRow = q.newestCall.get(runId, 'run_end');
    const holdRow = q.newestCall.get(runId, 'run_hold');
    const planArgs = planRow ? json(planRow.args, {}) : null;
    const endArgs = endRow ? json(endRow.args, {}) : null;
    const holdArgs = holdRow ? json(holdRow.args, {}) : null;
    const toolCounts = {};
    for (const r of q.toolCalls.all(runId)) {
      const name = String(r.tool).replace(/^mcp__cut0__/, '');
      toolCounts[name] = (toolCounts[name] ?? 0) + 1;
    }
    const tools = Object.entries(toolCounts).map(([tool, count]) => ({ tool, count }));
    const exportsList = Array.isArray(endArgs?.exports) ? endArgs.exports : q.exportsOfLane.all(runId).map((r) => r.id);
    return {
      run: runId,
      planned: !!planRow,
      ...(Array.isArray(planArgs?.plan) ? { plan_lines: planArgs.plan } : {}),
      tools,
      exports: exportsList,
      outcome: endArgs?.status ?? (holdArgs?.reason ? 'parked' : planRow ? 'planned' : 'unknown'),
      ...(endArgs?.reason ? { reason: endArgs.reason } : holdArgs?.reason ? { reason: holdArgs.reason } : {}),
      ...(Number.isInteger(endArgs?.api_status) ? { api_status: endArgs.api_status } : {}),
      steps: Number.isInteger(endArgs?.steps) ? endArgs.steps : 0,
      phase_ms: typeof endArgs?.phase_ms === 'number' ? endArgs.phase_ms : null,
      cost_usd: runCostOf(runId),
    };
  }

  function standingNoRulingsInRun(runId, endArgs) {
    const set = new Set(Array.isArray(endArgs?.rulings) ? endArgs.rulings : []);
    for (const r of q.toolCalls.all(runId)) {
      if (!r.refusal) continue;
      const ref = json(r.refusal, {});
      if (ref.code === 'standing-no') {
        if (typeof ref.ruling === 'string' && ref.ruling) set.add(ref.ruling);
        if (Array.isArray(ref.rulings)) for (const x of ref.rulings) if (typeof x === 'string' && x) set.add(x);
      }
    }
    return [...set];
  }

  function detectTransientFailure(runId, endArgs) {
    const reason = endArgs?.reason ?? null;
    const apiStatus = Number.isInteger(endArgs?.api_status) ? endArgs.api_status : null;
    if (apiStatus !== null && AUTH_STATUSES.has(apiStatus)) return { transient: false, apiStatus };
    if (reason === 'turn') return { transient: apiStatus === null || TRANSIENT_STATUSES.has(apiStatus), apiStatus };
    if (apiStatus !== null && TRANSIENT_STATUSES.has(apiStatus)) return { transient: true, apiStatus };
    const ansRow = q.newestCall.get(runId, 'run_answer');
    const ansText = ansRow ? String(json(ansRow.args)?.answer ?? '') : '';
    const stderrText = String(endArgs?.stderr ?? '');
    const combined = `${ansText}\n${stderrText}`;
    const m = TRANSIENT_TEXT.exec(combined);
    if (m) {
      const code = m[1] ? Number(m[1]) : null;
      return { transient: true, apiStatus: code };
    }
    return { transient: false, apiStatus };
  }

  function scheduleRetry(batchId, taskKey, attempt) {
    const key = `${batchId}:${taskKey}`;
    if (retryTimers.has(key)) clearTimeout(retryTimers.get(key));
    const delay = Math.max(0, Number(retryDelayMs(attempt, { batchId, taskKey })) || 0);
    const timer = setTimeout(() => {
      retryTimers.delete(key);
      if (stopping) return;
      const b = store.getBatch(batchId);
      const t = store.getBatchTask(batchId, taskKey);
      if (!b || b.status !== 'running' || !t || t.status !== 'retrying') return;
      store.recordBatchState(b.project, b.id, { op: 'task', key: taskKey, status: 'queued' });
      schedulePump();
    }, delay);
    timer.unref?.();
    retryTimers.set(key, timer);
  }

  function scheduleBatteryRecheck(batchId) {
    if (batteryTimers.has(batchId) || stopping) return;
    const timer = setTimeout(async () => {
      batteryTimers.delete(batchId);
      if (stopping) return;
      const b = store.getBatch(batchId);
      if (!b || b.status !== 'paused' || b.pause_reason !== 'battery') return;
      const pwr = await powerStatus().catch(() => ({ onBattery: false }));
      if (stopping) return;
      const again = store.getBatch(batchId);
      if (!again || again.status !== 'paused' || again.pause_reason !== 'battery') return;
      if (pwr?.onBattery) {
        scheduleBatteryRecheck(batchId);
        return;
      }
      store.recordBatchState(again.project, again.id, { op: 'batch', status: 'running', pause_reason: null });
      notifyActive();
      schedulePump();
    }, Math.max(10, batteryPollMs));
    timer.unref?.();
    batteryTimers.set(batchId, timer);
  }

  function stopBatchEarly(batch, stopReason) {
    clearRetryTimers(batch.id);
    clearBatteryTimer(batch.id);
    store.recordBatchState(batch.project, batch.id, {
      op: 'batch', status: 'stopped', stop_reason: stopReason, pause_reason: null, skip_remaining: true, ended: true,
    });
    notifyActive();
  }

  // Cascade-skip any queued task whose after[] names a failed, blocked, stopped, or skipped task.
  function cascadeSkip(batch) {
    let changed = true;
    while (changed) {
      changed = false;
      const tasks = store.listBatchTasks(batch.id);
      const byKey = new Map(tasks.map((t) => [t.key, t]));
      for (const t of tasks) {
        if (t.status !== 'queued') continue;
        const badDep = t.after.map((k) => byKey.get(k)).find((d) => d && UNMET_DEP.has(d.status));
        if (badDep) {
          store.recordBatchState(batch.project, batch.id, {
            op: 'task', key: t.key, status: 'skipped', reason: `unmet dependency "${badDep.key}" (${badDep.status})`,
          });
          changed = true;
        }
      }
    }
  }

  async function checkCeilings(batch) {
    const b = store.getBatch(batch.id);
    if (!b || b.status !== 'running') return { ok: false };
    const { limits, policy } = b;
    const nowMs = now();
    if (b.stop_at && nowMs >= Date.parse(b.stop_at)) {
      stopBatchEarly(b, 'stop_at');
      return { ok: false, stopped: true };
    }
    const elapsedMin = (nowMs - Date.parse(b.started_at)) / 60000;
    if (elapsedMin >= limits.max_minutes) {
      stopBatchEarly(b, 'max_minutes');
      return { ok: false, stopped: true };
    }
    if (b.runs_count >= limits.max_runs) {
      stopBatchEarly(b, 'max_runs');
      return { ok: false, stopped: true };
    }
    if (b.reported_cost_usd >= limits.max_cost_usd) {
      stopBatchEarly(b, 'max_cost_usd');
      return { ok: false, stopped: true };
    }
    if (b.versions_count >= limits.max_versions) {
      stopBatchEarly(b, 'max_versions');
      return { ok: false, stopped: true };
    }
    if (b.consecutive_failures >= limits.max_consecutive_failures) {
      stopBatchEarly(b, 'max_consecutive_failures');
      return { ok: false, stopped: true };
    }
    if (limits.min_free_gb > 0) {
      const freeGb = freeDiskGb(dataDir, statfs);
      if (freeGb < limits.min_free_gb) {
        stopBatchEarly(b, 'min_free_gb');
        return { ok: false, stopped: true };
      }
    }
    if (policy.on_battery === 'pause') {
      const pwr = await powerStatus().catch(() => ({ onBattery: false }));
      const again = store.getBatch(b.id);
      if (stopping || !again || again.status !== 'running') return { ok: false };
      if (pwr?.onBattery) {
        store.recordBatchState(again.project, again.id, { op: 'batch', status: 'paused', pause_reason: 'battery' });
        notifyActive();
        scheduleBatteryRecheck(again.id);
        return { ok: false, paused: true };
      }
    }
    return { ok: true };
  }

  function preflightBlocker(batch, task) {
    if (task.scene) {
      const row = store.sceneRow(batch.project, task.scene);
      if (!row || row.status !== 'live') {
        return { reason: 'missing-input', held: `scene ${task.scene} is no longer live` };
      }
      if (task.mode === 'agent') {
        const ownerHeld = q.ownerHeldOnScene.get(batch.project, task.scene);
        if (ownerHeld) return { reason: 'held', held: ownerHeld.held };
      }
    }
    if (task.thread) {
      const th = store.getThread(task.thread);
      if (!th || th.status !== 'live') {
        return { reason: 'missing-input', held: `thread ${task.thread} was ended` };
      }
    }
    return null;
  }

  function triggerPrerender(project, exportIds) {
    if (!previews?.prerenderExport || !Array.isArray(exportIds)) return;
    for (const id of exportIds) {
      try {
        Promise.resolve(previews.prerenderExport(project, id)).catch((e) => log(`batch prerender ${id}: ${e.message}`));
      } catch (e) { log(`batch prerender ${id}: ${e.message}`); }
    }
  }

  // Reconcile a finished run (called live after run completes, and during recover() on restart).
  function reconcileFinishedRun(batch, task, runId) {
    const freshBatch = store.getBatch(batch.id);
    const freshTask = store.getBatchTask(batch.id, task.key);
    if (!freshBatch || !freshTask) return;
    if (freshBatch.status === 'stopped') {
      if (!TERMINAL_TASK.has(freshTask.status)) {
        store.recordBatchState(freshBatch.project, freshBatch.id, {
          op: 'task', key: task.key, status: 'stopped', run: runId, reason: 'owner_stopped', milestone: buildMilestone(runId),
        });
      }
      return;
    }

    const s = runner.stateOf(runId);
    const endRow = q.newestCall.get(runId, 'run_end');
    const endArgs = endRow ? json(endRow.args, {}) : {};
    const exportsList = Array.isArray(endArgs.exports) && endArgs.exports.length
      ? endArgs.exports
      : q.exportsOfLane.all(runId).map((r) => r.id);
    const totalTaskCost = round6(freshTask.cost_usd + runCostOf(runId));
    const milestone = buildMilestone(runId);

    // 1. Completed cleanly (ask done, agent done, or agent choose).
    if (s.status === 'done' || s.status === 'choose') {
      store.recordBatchState(freshBatch.project, freshBatch.id, {
        op: 'task', key: task.key, status: 'done', run: runId, exports: exportsList,
        cost_usd: totalTaskCost, reason: null, consecutive_failures: 0, milestone,
      });
      if (freshBatch.policy.prerender && exportsList.length) triggerPrerender(freshBatch.project, exportsList);
      return;
    }

    // 2. Stopped or declined by owner.
    if (s.status === 'stopped' || s.status === 'declined') {
      store.recordBatchState(freshBatch.project, freshBatch.id, {
        op: 'task', key: task.key, status: 'stopped', run: runId, exports: exportsList,
        cost_usd: totalTaskCost, reason: s.status, milestone,
      });
      return;
    }

    // 3. Interrupted (daemon restart recovery).
    if (s.status === 'interrupted') {
      if (exportsList.length > 0) {
        store.recordBatchState(freshBatch.project, freshBatch.id, {
          op: 'task', key: task.key, status: 'done', run: runId, exports: exportsList,
          cost_usd: totalTaskCost, reason: 'interrupted-with-exports', consecutive_failures: 0, milestone,
        });
        if (freshBatch.policy.prerender) triggerPrerender(freshBatch.project, exportsList);
        return;
      }
      if (freshTask.attempts <= freshBatch.limits.max_retries) {
        store.recordBatchState(freshBatch.project, freshBatch.id, {
          op: 'task', key: task.key, status: 'queued', run: runId, cost_usd: totalTaskCost,
          reason: 'interrupted', milestone,
        });
        return;
      }
      const nextFails = freshBatch.consecutive_failures + 1;
      store.recordBatchState(freshBatch.project, freshBatch.id, {
        op: 'task', key: task.key, status: 'failed', run: runId, cost_usd: totalTaskCost,
        reason: 'interrupted', consecutive_failures: nextFails, milestone,
      });
      return;
    }

    // 4. Incomplete: standing noes, held version_state, partial exports, or missing inputs/question.
    if (s.status === 'incomplete') {
      const noes = standingNoRulingsInRun(runId, endArgs);
      if (endArgs.reason === 'standing-noes' || noes.length > 0) {
        store.recordBatchState(freshBatch.project, freshBatch.id, {
          op: 'task', key: task.key, status: 'blocked', run: runId, exports: exportsList,
          cost_usd: totalTaskCost, reason: 'standing-noes', rulings: noes, milestone,
        });
        return;
      }
      const heldRow = q.branchHeldByLane.get(runId);
      if (heldRow) {
        store.recordBatchState(freshBatch.project, freshBatch.id, {
          op: 'task', key: task.key, status: 'blocked', run: runId, exports: exportsList,
          cost_usd: totalTaskCost, reason: 'held', held: heldRow.held, milestone,
        }, { cls: 'P' });
        return;
      }
      if (endArgs.reason === 'versions' && exportsList.length > 0) {
        store.recordBatchState(freshBatch.project, freshBatch.id, {
          op: 'task', key: task.key, status: 'done', run: runId, exports: exportsList,
          cost_usd: totalTaskCost, reason: 'versions', consecutive_failures: 0, milestone,
        });
        if (freshBatch.policy.prerender) triggerPrerender(freshBatch.project, exportsList);
        return;
      }
      const ansRow = q.newestCall.get(runId, 'run_answer');
      const ansLine = ansRow ? (json(ansRow.args)?.reply?.line ?? null) : null;
      store.recordBatchState(freshBatch.project, freshBatch.id, {
        op: 'task', key: task.key, status: 'blocked', run: runId, exports: exportsList,
        cost_usd: totalTaskCost, reason: 'missing-input', held: ansLine ?? 'could not complete without owner input', milestone,
      }, { cls: 'P' });
      return;
    }

    // 5. Failed or timeout: retry transient provider turn errors up to max_retries.
    const { transient, apiStatus } = s.status === 'failed' ? detectTransientFailure(runId, endArgs) : { transient: false, apiStatus: null };
    const failReason = s.status === 'timeout' ? 'timeout' : (endArgs.reason ?? 'failed');
    if (transient && exportsList.length === 0 && freshTask.attempts <= freshBatch.limits.max_retries) {
      store.recordBatchState(freshBatch.project, freshBatch.id, {
        op: 'task', key: task.key, status: 'retrying', run: runId, cost_usd: totalTaskCost,
        reason: apiStatus ? `turn ${apiStatus}` : failReason, milestone,
      });
      if (store.getBatch(batch.id)?.status === 'running') scheduleRetry(batch.id, task.key, freshTask.attempts);
      return;
    }

    const nextFails = freshBatch.consecutive_failures + 1;
    store.recordBatchState(freshBatch.project, freshBatch.id, {
      op: 'task', key: task.key, status: 'failed', run: runId, exports: exportsList,
      cost_usd: totalTaskCost, reason: apiStatus ? `${failReason} (${apiStatus})` : failReason,
      consecutive_failures: nextFails, milestone,
    });
  }

  async function executeTask(batch, task) {
    const freshBatch = store.getBatch(batch.id);
    if (!freshBatch || freshBatch.status !== 'running' || stopping) return;

    const blocker = preflightBlocker(freshBatch, task);
    if (blocker) {
      store.recordBatchState(freshBatch.project, freshBatch.id, {
        op: 'task', key: task.key, status: 'blocked', reason: blocker.reason, held: blocker.held,
      }, { cls: 'P' });
      return;
    }

    if (runner.live.size >= (runner.maxRuns ?? 1)) {
      if (!idleTimer && !stopping) {
        idleTimer = setTimeout(() => { idleTimer = null; schedulePump(); }, 200);
        idleTimer.unref?.();
      }
      return;
    }

    const attempt = task.attempts + 1;
    let started;
    try {
      started = runner.start({
        mode: task.mode,
        project: freshBatch.project,
        text: task.text,
        ...(task.scene ? { scene: task.scene } : {}),
        ...(task.thread ? { thread: task.thread } : {}),
        ...(task.role ? { role: task.role } : {}),
        ...(task.model ? { model: task.model } : {}),
      }, {
        batchId: freshBatch.id,
        taskKey: task.key,
        versionsMax: task.versions_max,
        managedAutoGo: true,
      });
    } catch (e) {
      if (e instanceof Refusal && e.status === 409 && e.problems?.[0]?.field === 'run') {
        if (!idleTimer && !stopping) {
          idleTimer = setTimeout(() => { idleTimer = null; schedulePump(); }, 200);
          idleTimer.unref?.();
        }
        return;
      }
      const nextFails = freshBatch.consecutive_failures + 1;
      store.recordBatchState(freshBatch.project, freshBatch.id, {
        op: 'task', key: task.key, status: 'failed', attempts: attempt,
        reason: e instanceof Refusal ? (e.problems?.[0]?.fix ?? e.message) : String(e.message ?? e),
        consecutive_failures: nextFails,
      });
      return;
    }

    const runId = started.run;
    liveTasks.set(freshBatch.id, { key: task.key, run: runId });
    store.recordBatchState(freshBatch.project, freshBatch.id, {
      op: 'task', key: task.key, status: 'running', run: runId, attempts: attempt, run_started: true,
    });
    notifyActive();

    try {
      await runner.live.get(runId)?.done;
      if (stopping) return;
      const midBatch = store.getBatch(freshBatch.id);
      if (!midBatch || midBatch.status === 'stopped') {
        reconcileFinishedRun(freshBatch, task, runId);
        return;
      }
      const st = runner.stateOf(runId);
      if (st.status === 'planned') {
        const curTask = store.getBatchTask(freshBatch.id, task.key);
        const planCost = round6((curTask?.cost_usd ?? 0) + runCostOf(runId));
        if (!midBatch.policy.auto_go) {
          store.recordBatchState(midBatch.project, midBatch.id, {
            op: 'task', key: task.key, status: 'blocked', run: runId, cost_usd: planCost,
            reason: 'plan-waiting', held: 'waiting for owner approval of plan', milestone: buildMilestone(runId),
          });
          return;
        }
        let goRes;
        try {
          goRes = runner.autoGo(runId, {
            parkOnConflict: midBatch.policy.park_on_ruling_conflict,
            versionsMax: task.versions_max,
          });
        } catch (e) {
          const nextFails = midBatch.consecutive_failures + 1;
          store.recordBatchState(midBatch.project, midBatch.id, {
            op: 'task', key: task.key, status: 'failed', run: runId, cost_usd: planCost,
            reason: e instanceof Refusal ? (e.problems?.[0]?.fix ?? e.message) : String(e.message ?? e),
            consecutive_failures: nextFails, milestone: buildMilestone(runId),
          });
          return;
        }
        if (goRes?.parked) {
          store.recordBatchState(midBatch.project, midBatch.id, {
            op: 'task', key: task.key, status: 'blocked', run: runId, cost_usd: planCost,
            reason: goRes.reason ?? 'ruling-conflict', rulings: goRes.rulings ?? [], milestone: buildMilestone(runId),
          });
          return;
        }
        await runner.live.get(runId)?.done;
        if (stopping) return;
      }
      reconcileFinishedRun(freshBatch, task, runId);
    } finally {
      if (liveTasks.get(freshBatch.id)?.run === runId) liveTasks.delete(freshBatch.id);
      notifyActive();
    }
  }

  function schedulePump() {
    if (stopping) return;
    if (pumping) { repump = true; return; }
    setImmediate(() => { pump().catch((e) => log(`batches: ${e.message}`)); });
  }

  async function pump() {
    if (stopping || pumping) { repump = true; return; }
    pumping = true;
    try {
      for (;;) {
        repump = false;
        if (stopping) break;
        const activeBatches = store.listBatches({ status: 'running', limit: 50 });
        let progressed = false;
        for (const batch of activeBatches) {
          if (stopping) break;
          cascadeSkip(batch);
          const tasks = store.listBatchTasks(batch.id);
          const byKey = new Map(tasks.map((t) => [t.key, t]));
          const pending = tasks.filter((t) => !TERMINAL_TASK.has(t.status));
          if (!pending.length) {
            store.recordBatchState(batch.project, batch.id, {
              op: 'batch', status: 'done', stop_reason: 'finished', pause_reason: null, ended: true,
            });
            notifyActive();
            progressed = true;
            continue;
          }
          const runnable = tasks.find((t) => t.status === 'queued' && t.after.every((k) => byKey.get(k)?.status === 'done'));
          if (!runnable) {
            const inFlight = tasks.some((t) => t.status === 'running' || t.status === 'retrying');
            if (!inFlight) {
              store.recordBatchState(batch.project, batch.id, {
                op: 'batch', status: 'done', stop_reason: 'finished', pause_reason: null, ended: true,
              });
              notifyActive();
            }
            continue;
          }
          const gate = await checkCeilings(batch);
          if (!gate.ok) {
            if (gate.stopped) progressed = true;
            continue;
          }
          await executeTask(batch, runnable);
          progressed = true;
          break;
        }
        if (!progressed && !repump) break;
      }
    } finally {
      pumping = false;
      notifyActive();
      if (repump && !stopping) schedulePump();
    }
  }

  // Recover active batches after daemon restart without re-running completed tasks or duplicating exports.
  function recover() {
    const candidates = store.listBatches({ status: ['running', 'paused'], limit: 100 });
    for (const batch of candidates) {
      if (batch.status === 'paused') {
        if (batch.pause_reason === 'battery') scheduleBatteryRecheck(batch.id);
        continue;
      }
      const tasks = store.listBatchTasks(batch.id);
      for (const task of tasks) {
        if (TERMINAL_TASK.has(task.status) || task.status === 'queued') continue;
        if (task.status === 'retrying') {
          store.recordBatchState(batch.project, batch.id, { op: 'task', key: task.key, status: 'queued' });
          continue;
        }
        if (task.status === 'running') {
          if (!task.run) {
            store.recordBatchState(batch.project, batch.id, { op: 'task', key: task.key, status: 'queued' });
            continue;
          }
          const st = runner.stateOf(task.run);
          if (st.status === 'planned') {
            if (st.parked_reason === 'ruling-conflict') {
              store.recordBatchState(batch.project, batch.id, {
                op: 'task', key: task.key, status: 'blocked', run: task.run,
                reason: 'ruling-conflict', rulings: st.parked_rulings ?? [], milestone: buildMilestone(task.run),
              });
            } else if (!batch.policy.auto_go || st.held) {
              store.recordBatchState(batch.project, batch.id, {
                op: 'task', key: task.key, status: 'blocked', run: task.run,
                reason: 'plan-waiting', held: 'waiting for owner approval of plan', milestone: buildMilestone(task.run),
              });
            } else {
              const canRetry = task.attempts <= batch.limits.max_retries;
              store.recordBatchState(batch.project, batch.id, {
                op: 'task', key: task.key, status: canRetry ? 'queued' : 'failed', run: task.run,
                reason: 'interrupted', ...(canRetry ? {} : { consecutive_failures: batch.consecutive_failures + 1 }),
                milestone: buildMilestone(task.run),
              });
            }
          } else {
            reconcileFinishedRun(batch, task, task.run);
          }
        }
      }
    }
    notifyActive();
    if (store.listBatches({ status: 'running', limit: 1 }).length > 0) schedulePump();
  }

  // Called by daemon after POST /api/owner/finish writes owner events.
  async function written(list) {
    let out = null;
    for (const w of list ?? []) {
      const ev = q.event.get(w.id);
      if (ev?.kind !== 'batch') continue;
      const p = json(ev.payload, {});
      const id = ev.ref ?? p.batch;
      if (p.action === 'start') {
        notifyActive();
        schedulePump();
        out = { id, action: 'start', status: store.getBatch(id)?.status ?? 'running' };
      } else if (p.action === 'pause') {
        clearRetryTimers(id);
        clearBatteryTimer(id);
        notifyActive();
        out = { id, action: 'pause', status: store.getBatch(id)?.status ?? 'paused' };
      } else if (p.action === 'resume') {
        clearBatteryTimer(id);
        for (const t of store.listBatchTasks(id)) {
          if (t.status === 'retrying') {
            store.recordBatchState(ev.project, id, { op: 'task', key: t.key, status: 'queued' });
          }
        }
        notifyActive();
        schedulePump();
        out = { id, action: 'resume', status: store.getBatch(id)?.status ?? 'running' };
      } else if (p.action === 'stop') {
        clearRetryTimers(id);
        clearBatteryTimer(id);
        const live = liveTasks.get(id);
        if (live?.run) {
          await runner.stopLive(live.run);
        }
        for (const t of store.listBatchTasks(id)) {
          if (!TERMINAL_TASK.has(t.status)) {
            store.recordBatchState(ev.project, id, {
              op: 'task', key: t.key, status: 'stopped', reason: 'owner_stopped',
              ...(t.run ? { run: t.run, milestone: buildMilestone(t.run) } : {}),
            });
          }
        }
        notifyActive();
        out = { id, action: 'stop', status: 'stopped' };
      }
    }
    return out ? { batch: out } : {};
  }

  // ---------- morning digest & board views ----------

  const elapsedOf = (b) => {
    const t0 = Date.parse(b.started_at);
    const t1 = b.ended_at ? Date.parse(b.ended_at) : now();
    if (!Number.isFinite(t0) || !Number.isFinite(t1)) return 0;
    return round6(Math.max(0, (t1 - t0) / 1000));
  };

  function taskCounts(tasks, batch) {
    const c = {
      total: tasks.length, queued: 0, running: 0, retrying: 0, done: 0, blocked: 0, failed: 0, skipped: 0, stopped: 0,
      runs: batch.runs_count, versions: batch.versions_count, steps: 0,
    };
    for (const t of tasks) {
      if (Object.hasOwn(c, t.status)) c[t.status] += 1;
      if (Number.isInteger(t.milestone?.steps)) c.steps += t.milestone.steps;
    }
    return c;
  }

  function batchSummary(b, { tasks = null, seen = null } = {}) {
    const list = tasks ?? store.listBatchTasks(b.id);
    const curSeen = seen ?? store.getSeen(b.project);
    const lastEv = b.last_event ?? b.event ?? 0;
    return {
      id: b.id,
      project: b.project,
      title: b.title,
      status: b.status,
      stop_reason: b.stop_reason,
      pause_reason: b.pause_reason,
      stop_at: b.stop_at,
      started_at: b.started_at,
      ended_at: b.ended_at,
      updated_at: b.updated_at,
      elapsed_s: elapsedOf(b),
      reported_cost_usd: b.reported_cost_usd,
      limits: b.limits,
      policy: b.policy,
      counts: taskCounts(list, b),
      updated_since_seen: lastEv > curSeen.event_id,
    };
  }

  async function exportMediaStatus(project, exportId) {
    if (!previews) return { still: { id: null, status: 'not made' }, preview: { id: null, status: 'not made' } };
    const req = { project, recipe: 'range', of: { export: exportId } };
    let preview;
    try { preview = previews.lookup(req, { owner: true }); } catch { preview = { id: null, status: 'none' }; }
    const still = await previews.lookupStill(req, { owner: true });
    return { still, preview };
  }

  async function batchDigest(b) {
    const tasks = store.listBatchTasks(b.id);
    const sceneNameOf = (sid) => (sid ? (store.sceneRow(b.project, sid)?.name ?? null) : null);
    const taskByRun = new Map();
    for (const t of tasks) for (const r of t.runs) taskByRun.set(r, t);

    const groups = new Map();
    const waiting = [];
    const seenWaitingKey = new Set();
    const pushWaiting = (key, item) => {
      if (seenWaitingKey.has(key)) return;
      seenWaitingKey.add(key);
      waiting.push(item);
    };
    const revealedRuns = new Set(store.listReveals(b.project).filter((r) => r.choice.startsWith('run:')).map((r) => r.choice.slice(4)));

    let readyTotal = 0;
    for (const t of tasks) {
      const sKey = t.scene ?? '';
      for (const expId of t.exports) {
        const exp = store.getExport(expId);
        if (!exp) continue;
        const runId = t.runs.find((r) => exp.author === r) ?? t.run;
        const runState = runId ? runner.stateOf(runId) : null;
        const ansRow = runId ? q.newestCall.get(runId, 'run_answer') : null;
        const ansArgs = ansRow ? json(ansRow.args, {}) : null;
        const reply = ansArgs?.reply ?? null;
        const endOpts = Array.isArray(runState?.end?.options) ? runState.end.options : null;
        const matchedOpt = endOpts?.find((o) => o.version === expId) ?? null;
        const ansOpt = matchedOpt ? reply?.options?.find((o) => o.key === matchedOpt.key) : null;
        const picked = !!matchedOpt && runState?.pick?.version === expId;
        const needsPick = runState?.status === 'choose' && !runState?.pick;
        const hide = runId ? runWaits(store, b.project, runId, reply) : false;
        const revealed = runId ? revealedRuns.has(runId) : false;
        let why;
        if (matchedOpt) {
          if (picked) why = runState.pick.why ?? ansOpt?.why ?? null;
          else if (revealed && !hide) why = ansOpt?.why ?? null;
        } else if (!hide) {
          why = reply?.why ?? null;
        }
        const direction = matchedOpt ? (matchedOpt.direction ?? ansOpt?.direction ?? null) : (reply?.direction ?? null);
        const { still, preview } = await exportMediaStatus(b.project, expId);
        if (!groups.has(sKey)) groups.set(sKey, { scene: t.scene ?? null, scene_name: sceneNameOf(t.scene), versions: [] });
        groups.get(sKey).versions.push({
          id: expId,
          name: exp.name,
          task_key: t.key,
          run: runId ?? null,
          run_url: runId ? `/api/board/runs/${runId}` : null,
          direction,
          ...(why !== undefined ? { why } : {}),
          picked,
          needs_pick: needsPick,
          option_key: matchedOpt?.key ?? null,
          option_label: matchedOpt?.label ?? null,
          downloaded: exp.downloaded ?? null,
          still,
          preview,
          created_at: exp.time,
        });
        readyTotal += 1;
      }

      if (t.status === 'blocked') {
        const isStandingNo = t.reason === 'standing-noes' || t.reason === 'ruling-conflict' || t.rulings.length > 0;
        const kind = isStandingNo ? 'standing-no' : t.reason === 'plan-waiting' ? 'plan' : t.reason === 'held' ? 'held' : 'missing-input';
        pushWaiting(`task:${t.key}`, {
          kind,
          task_key: t.key,
          scene: t.scene ?? null,
          scene_name: sceneNameOf(t.scene),
          run: t.run ?? null,
          run_url: t.run ? `/api/board/runs/${t.run}` : null,
          reason: t.reason,
          ...(t.rulings.length ? { ruling: t.rulings[0], rulings: t.rulings } : {}),
          ...(t.held ? { held: t.held } : {}),
        });
      }
      if (t.run) {
        const st = runner.stateOf(t.run);
        if (st.status === 'choose' && !st.pick) {
          pushWaiting(`pick:${t.run}`, {
            kind: 'pick',
            task_key: t.key,
            scene: t.scene ?? null,
            scene_name: sceneNameOf(t.scene),
            run: t.run,
            run_url: `/api/board/runs/${t.run}`,
            options: (st.end?.options ?? []).map((o) => ({ key: o.key, label: o.label, direction: o.direction ?? null, version: o.version })),
          });
        }
      }
    }

    const shown = shownIn(store, b.project);
    for (const p of store.listSceneProposals(b.project, { status: 'open' })) {
      const fromTask = taskByRun.get(p.author) ?? null;
      pushWaiting(`sp:${p.id}`, {
        kind: 'scene_proposal',
        proposal: p.id,
        action: p.action,
        scene: p.scene ?? null,
        scene_name: sceneNameOf(p.scene),
        author: p.author,
        ...(fromTask ? { task_key: fromTask.key, run: p.author, run_url: `/api/board/runs/${p.author}` } : {}),
        ...(shown.proposal(p) && p.reason ? { reason: p.reason } : {}),
        time: p.time,
      });
    }

    for (const h of q.projectHeldBranches.all(b.project)) {
      const fromTask = taskByRun.get(h.author) ?? null;
      pushWaiting(`held:${h.branch}`, {
        kind: 'version_held',
        branch: h.branch,
        label: h.label ?? null,
        scene: h.scene ?? null,
        scene_name: sceneNameOf(h.scene),
        held: h.held,
        author: h.author,
        ...(fromTask ? { task_key: fromTask.key, run: h.author, run_url: `/api/board/runs/${h.author}` } : {}),
      });
    }

    for (const p of store.queue(b.project)) {
      const fromTask = taskByRun.get(p.lane) ?? null;
      pushWaiting(`post:${p.id}`, {
        kind: 'question',
        post: p.id,
        title: p.title,
        lane: p.lane,
        ...(fromTask ? { task_key: fromTask.key, run: p.lane, run_url: `/api/board/runs/${p.lane}` } : {}),
        time: p.time,
      });
    }

    const failures = tasks.filter((t) => t.status === 'failed').map((t) => ({
      task_key: t.key,
      scene: t.scene ?? null,
      scene_name: sceneNameOf(t.scene),
      mode: t.mode,
      status: t.status,
      reason: t.reason,
      attempts: t.attempts,
      api_status: t.milestone?.api_status ?? null,
      cost_usd: t.cost_usd,
      run: t.run ?? null,
      run_url: t.run ? `/api/board/runs/${t.run}` : null,
      runs: t.runs,
      milestone: t.milestone,
      ended_at: t.ended_at,
    }));

    const timeline = tasks.map((t) => ({
      key: t.key,
      idx: t.idx,
      scene: t.scene ?? null,
      scene_name: sceneNameOf(t.scene),
      thread: t.thread ?? null,
      role: t.role ?? null,
      mode: t.mode,
      text: t.text,
      model: t.model ?? null,
      versions_max: t.versions_max ?? null,
      after: t.after,
      status: t.status,
      attempts: t.attempts,
      run: t.run ?? null,
      run_url: t.run ? `/api/board/runs/${t.run}` : null,
      runs: t.runs.map((r) => ({ run: r, url: `/api/board/runs/${r}` })),
      exports: t.exports,
      cost_usd: t.cost_usd,
      reason: t.reason,
      rulings: t.rulings,
      held: t.held,
      milestone: t.milestone,
      started_at: t.started_at,
      ended_at: t.ended_at,
      updated_at: t.updated_at,
    }));

    const counts = {
      ...taskCounts(tasks, b),
      ready_versions: readyTotal,
      waiting_on_owner: waiting.length,
      failures: failures.length,
    };

    return door.guard({
      id: b.id,
      project: b.project,
      title: b.title,
      status: b.status,
      stop_reason: b.stop_reason,
      pause_reason: b.pause_reason,
      stop_at: b.stop_at,
      started_at: b.started_at,
      ended_at: b.ended_at,
      updated_at: b.updated_at,
      elapsed_s: elapsedOf(b),
      reported_cost_usd: b.reported_cost_usd,
      limits: b.limits,
      policy: b.policy,
      counts,
      since_seen: store.sinceSeen(b.project),
      ready_versions: [...groups.values()],
      waiting_on_owner: waiting,
      failures,
      tasks: timeline,
    });
  }

  function view(p, params) {
    if (p === '/api/board/batches') {
      const project = params.get('project');
      const limit = clampLimit(params.get('limit'), 50, 200);
      if (project !== null && project !== '') {
        checkProjectId(project, 'project');
        store.needProject(project);
        const rows = store.listBatches({ project, limit });
        const tasksByBatch = store.listBatchTasksFor(rows.map((b) => b.id));
        const since = store.sinceSeen(project);
        const list = rows.map((b) => batchSummary(b, { tasks: tasksByBatch.get(b.id) ?? [], seen: since }));
        return door.guard({ project, since_seen: since, batches: list });
      }
      const rows = store.listBatches({ limit });
      const tasksByBatch = store.listBatchTasksFor(rows.map((b) => b.id));
      const since = store.sinceSeenAll();
      const list = rows.map((b) => batchSummary(b, { tasks: tasksByBatch.get(b.id) ?? [], seen: since[b.project] ?? { event_id: 0, time: null } }));
      return door.guard({ batches: list, since_seen: since });
    }
    const m = /^\/api\/board\/batches\/(bt[1-9]\d{0,11})$/.exec(p);
    if (!m) return undefined;
    const b = store.getBatch(m[1]);
    if (!b) throw new Refusal({ field: 'batch', fix: `no batch ${m[1]}.` }, 404);
    return batchDigest(b);
  }

  function markSeenRoute(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      fail('seen', 'seen body must be an object: {"project", "event_id"?}.');
    }
    const bad = unknownFields(body, ['project', 'event_id'], { what: 'seen' });
    if (bad.length) throw new Refusal(bad);
    const project = checkProjectId(body.project, 'project');
    store.needProject(project);
    const seen = store.markSeen(project, body.event_id);
    return { project, seen, since_seen: store.sinceSeen(project) };
  }

  function active() {
    const running = store.listBatches({ status: 'running', limit: 50 });
    const ids = new Set(running.map((b) => b.id));
    for (const batchId of liveTasks.keys()) {
      if (!ids.has(batchId)) {
        const b = store.getBatch(batchId);
        if (b) running.push(b);
      }
    }
    return running;
  }

  function start() {
    stopping = false;
    recover();
  }

  async function stopAll() {
    stopping = true;
    clearRetryTimers();
    clearBatteryTimer();
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    notifyActive();
  }

  return {
    start,
    recover,
    written,
    view,
    markSeen: markSeenRoute,
    active,
    stopAll,
  };
}
