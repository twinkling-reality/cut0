// Batch schema, constants, SQLite event projection, store helpers, and strict input validators
// (including first-class clip-shard fan-out expansion).
import { Refusal, checkProjectId, isStr, isNum, isBool, unknownFields } from '../refusal.mjs';
import { round6, ASSET_ID } from '../records.mjs';
import { checkRole } from '../roles.mjs';
import { workFor } from '../scene-work.mjs';

export const BATCH_ID = /^bt[1-9]\d{0,11}$/;
export const TASK_KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._[\]-]{0,79}$/;
export const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;
export const BATCH_ACTIONS = ['start', 'pause', 'resume', 'stop'];
export const TASK_MODES = ['agent', 'ask'];
export const BATTERY_POLICIES = ['pause', 'continue'];
export const MAX_TASKS = 200;
export const MAX_SHARD_ASSETS = 2000;
export const MAX_SHARD_SIZE = 100;
export const TEXT_MAX = 4000;
export const TERMINAL_TASK = new Set(['done', 'blocked', 'failed', 'skipped', 'stopped']);
export const UNMET_DEP = new Set(['blocked', 'failed', 'skipped', 'stopped']);
export const TRANSIENT_STATUSES = new Set([429, 502, 503, 529]);
export const AUTH_STATUSES = new Set([401, 403]);
export const TRANSIENT_TEXT = /\b(?:API Error:?\s*|HTTP\s+|status\s+)(429|502|503|529)\b|overloaded_error|rate_limit_error/i;
export const MACHINE_REASON_RE = /^(?:owner_stopped|stopped|declined|interrupted(?:-with-exports)?|standing-noes|ruling-conflict|plan-waiting|held|missing-input|versions|cost|timeout|failed|turn|finished|max_runs|max_minutes|stop_at|max_cost_usd|max_versions|max_consecutive_failures|min_free_gb|battery|owner)(?: \(\d{3}\)| \d{3})?$/;

export const DEFAULT_BATCH_LIMITS = Object.freeze({
  max_runs: 100,
  max_minutes: 240,
  max_cost_usd: 25,
  max_versions: 100,
  max_consecutive_failures: 3,
  max_retries: 2,
  min_free_gb: 5,
  max_parallel: 1,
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
  shard TEXT,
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
  shard_assets TEXT,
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

export const json = (s, dflt = null) => (s === null || s === undefined ? dflt : JSON.parse(s));
export const fail = (field, fix, status = 422) => { throw new Refusal({ field, fix }, status); };

export function clampLimit(raw, dflt = 50, max = 200) {
  const n = Math.floor(Number(raw));
  return Number.isSafeInteger(n) && n >= 1 ? Math.min(max, n) : dflt;
}

// Replay one batch or batch_state event into batches and batch_tasks views.
export function applyBatches(db, ev, p) {
  if (ev.kind === 'batch') {
    const action = p.action;
    if (action === 'start') {
      db.prepare(`INSERT OR REPLACE INTO batches (
        id, event, last_event, time, project, actor, title, stop_at, limits, policy, shard, status, stop_reason, pause_reason,
        started_at, ended_at, updated_at, runs_count, versions_count, reported_cost_usd, consecutive_failures
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', NULL, NULL, ?, NULL, ?, 0, 0, 0, 0)`).run(
        ev.ref, ev.id, ev.id, ev.time, ev.project, ev.actor, p.title, p.stop_at ?? null,
        JSON.stringify(p.limits), JSON.stringify(p.policy), p.shard ? JSON.stringify(p.shard) : null,
        ev.time, ev.time,
      );
      const ins = db.prepare(`INSERT OR REPLACE INTO batch_tasks (
        batch, idx, key, scene, thread, role, mode, text, model, versions_max, after, shard_assets,
        status, attempts, run, runs, exports, cost_usd, reason, rulings, held, milestone, started_at, ended_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, NULL, '[]', '[]', 0, NULL, '[]', NULL, NULL, NULL, NULL, ?)`);
      (p.tasks ?? []).forEach((t, idx) => {
        ins.run(
          ev.ref, idx, t.key, t.scene ?? null, t.thread ?? null, t.role ?? null, t.mode, t.text,
          t.model ?? null, t.versions_max ?? null, JSON.stringify(t.after ?? []),
          Array.isArray(t.shard_assets) ? JSON.stringify(t.shard_assets) : null, ev.time,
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
    stop_at: r.stop_at, limits: json(r.limits, {}), policy: json(r.policy, {}), shard: json(r.shard, null),
    status: r.status, stop_reason: r.stop_reason, pause_reason: r.pause_reason,
    started_at: r.started_at, ended_at: r.ended_at, updated_at: r.updated_at,
    runs_count: r.runs_count, versions_count: r.versions_count,
    reported_cost_usd: round6(r.reported_cost_usd), consecutive_failures: r.consecutive_failures,
  });
  const taskOut = (r) => r && ({
    batch: r.batch, idx: r.idx, key: r.key, scene: r.scene, thread: r.thread, role: r.role,
    mode: r.mode, text: r.text, model: r.model, versions_max: r.versions_max,
    after: json(r.after, []), shard_assets: json(r.shard_assets, null),
    status: r.status, attempts: r.attempts,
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
export function validateLimits(input) {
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
  intRange('max_parallel', 1, 32);
  return out;
}

// Validate policy object strictly with unknownFields and defaults.
export function validatePolicy(input) {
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

function validateTaskCommon(store, door, project, t, pf, allowedFields) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) fail(pf, `${pf} must be an object.`);
  const bad = unknownFields(t, allowedFields, { prefix: pf, what: 'a batch task' });
  if (bad.length) throw new Refusal(bad);
  if (typeof t.key !== 'string' || !TASK_KEY.test(t.key)) {
    fail(`${pf}.key`, 'key must be lowercase letters, digits, dots, underscores or dashes (1 to 64 characters).');
  }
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
  let shardAssets = null;
  if (t.shard_assets !== undefined && t.shard_assets !== null) {
    if (!Array.isArray(t.shard_assets) || !t.shard_assets.length || t.shard_assets.length > MAX_SHARD_SIZE) {
      fail(`${pf}.shard_assets`, `shard_assets must be a list of 1 to ${MAX_SHARD_SIZE} asset ids.`);
    }
    const seen = new Set();
    for (let j = 0; j < t.shard_assets.length; j++) {
      const aid = t.shard_assets[j];
      if (typeof aid !== 'string' || !ASSET_ID.test(aid)) fail(`${pf}.shard_assets[${j}]`, 'each entry in shard_assets must be an asset id.');
      if (!store.inProject(project, aid)) fail(`${pf}.shard_assets[${j}]`, `asset ${aid} is not in project ${project}.`, 404);
      if (store.heldOf(aid) === true) fail(`${pf}.shard_assets[${j}]`, `asset ${aid} is held by the owner and cannot be sharded.`, 403);
      seen.add(aid);
    }
    shardAssets = [...seen];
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
    ...(shardAssets ? { shard_assets: shardAssets } : {}),
  };
}

// Validate tasks list strictly: unique keys, acyclic after[] DAG, valid refs within project.
export function validateTasks(store, door, project, rawTasks) {
  if (!Array.isArray(rawTasks) || rawTasks.length < 1 || rawTasks.length > MAX_TASKS) {
    fail('tasks', `tasks must be a list of 1 to ${MAX_TASKS} task objects.`);
  }
  const seenKeys = new Set();
  const allowed = ['key', 'scene', 'thread', 'role', 'mode', 'text', 'model', 'versions_max', 'after', 'shard_assets'];
  const tasks = rawTasks.map((t, i) => {
    const pf = `tasks[${i}]`;
    const base = validateTaskCommon(store, door, project, t, pf, allowed);
    if (seenKeys.has(base.key)) fail(`${pf}.key`, `duplicate task key "${base.key}": each task key in a batch must be unique.`);
    seenKeys.add(base.key);
    let after = [];
    if (t.after !== undefined && t.after !== null) {
      if (!Array.isArray(t.after) || t.after.length > MAX_TASKS) fail(`${pf}.after`, 'after must be a list of task keys.');
      const depSet = new Set();
      for (let j = 0; j < t.after.length; j++) {
        const dk = t.after[j];
        if (typeof dk !== 'string' || !TASK_KEY.test(dk)) fail(`${pf}.after[${j}]`, 'each entry in after must be a task key.');
        if (dk === base.key) fail(`${pf}.after[${j}]`, `task "${base.key}" cannot depend on itself.`);
        if (depSet.has(dk)) fail(`${pf}.after[${j}]`, `duplicate dependency "${dk}" in after.`);
        depSet.add(dk);
      }
      after = [...depSet];
    }
    return { ...base, after };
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

const LAYER_OBS_PREFIX = {
  loudness: 'loudness.',
  motion: 'motion.',
  vision: 'vision.frames',
  faces: 'vision.faces',
  sound: 'sound.',
  speech: 'speech.',
  vlm: 'vlm.',
  vlm_local: 'vlm.',
  vlm_cloud: 'vlm.',
  beats: 'music.',
  moments: 'segment.moment',
};

function assetHasLayer(store, project, assetId, layer) {
  const db = store.db;
  if (layer === 'visual_embed') {
    return !!db.prepare('SELECT 1 FROM visual_embeddings WHERE asset = ? LIMIT 1').get(assetId);
  }
  if (layer === 'vlm_local' || layer === 'vlm_cloud') {
    const want = layer === 'vlm_local' ? 'cut0.vlm.local' : 'cut0.vlm.cloud';
    return !!db.prepare('SELECT 1 FROM runs WHERE project = ? AND asset = ? AND extractor = ? LIMIT 1').get(project, assetId, want);
  }
  const pref = LAYER_OBS_PREFIX[layer] ?? `${layer}.`;
  return !!db.prepare('SELECT 1 FROM observations WHERE project = ? AND asset = ? AND name LIKE ? LIMIT 1').get(project, assetId, `${pref}%`);
}

// Expand a first-class clip-shard fan-out specification into disjoint shard tasks + optional reduce task.
export function expandShardSpec(store, door, project, shard) {
  if (!shard || typeof shard !== 'object' || Array.isArray(shard)) {
    fail('shard', 'shard must be an object with { text, assets? | filter?, shard_size?, max_parallel?, reduce? }.');
  }
  const bad = unknownFields(shard, [
    'assets', 'filter', 'shard_size', 'max_parallel', 'mode', 'role', 'model',
    'scene', 'thread', 'versions_max', 'text', 'key_prefix', 'reduce',
  ], { prefix: 'shard', what: 'batch shard spec' });
  if (bad.length) throw new Refusal(bad);

  const shardSize = shard.shard_size === undefined ? 25 : shard.shard_size;
  if (!Number.isInteger(shardSize) || shardSize < 1 || shardSize > MAX_SHARD_SIZE) {
    fail('shard.shard_size', `shard_size must be a whole number from 1 to ${MAX_SHARD_SIZE}.`);
  }
  let maxParallel = null;
  if (shard.max_parallel !== undefined && shard.max_parallel !== null) {
    if (!Number.isInteger(shard.max_parallel) || shard.max_parallel < 1 || shard.max_parallel > 32) {
      fail('shard.max_parallel', 'max_parallel must be a whole number from 1 to 32.');
    }
    maxParallel = shard.max_parallel;
  }
  const mode = shard.mode === undefined ? 'ask' : shard.mode;
  if (!TASK_MODES.includes(mode)) fail('shard.mode', `mode must be one of ${TASK_MODES.join(', ')}.`);
  if (!isStr(shard.text) || shard.text.length > 2000) {
    fail('shard.text', 'shard.text must be non-empty text of up to 2000 characters.');
  }
  const keyPrefix = shard.key_prefix === undefined ? 'shard' : shard.key_prefix;
  if (typeof keyPrefix !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,47}$/.test(keyPrefix)) {
    fail('shard.key_prefix', 'key_prefix must be lowercase letters, digits, dots, underscores or dashes (1 to 48 characters).');
  }

  // Validate filter if given.
  let filter = null;
  if (shard.filter !== undefined && shard.filter !== null) {
    if (typeof shard.filter !== 'object' || Array.isArray(shard.filter)) {
      fail('shard.filter', 'shard.filter must be an object.');
    }
    const badF = unknownFields(shard.filter, [
      'type', 'min_duration_s', 'max_duration_s', 'in_film', 'has_layer', 'missing_layer', 'camera', 'tag',
    ], { prefix: 'shard.filter', what: 'shard filter' });
    if (badF.length) throw new Refusal(badF);
    filter = {};
    if (shard.filter.type !== undefined) {
      if (!['video', 'image', 'audio'].includes(shard.filter.type)) fail('shard.filter.type', 'type must be video, image, or audio.');
      filter.type = shard.filter.type;
    }
    for (const k of ['min_duration_s', 'max_duration_s']) {
      if (shard.filter[k] !== undefined) {
        if (!isNum(shard.filter[k]) || shard.filter[k] < 0) fail(`shard.filter.${k}`, `${k} must be a non-negative number.`);
        filter[k] = round6(shard.filter[k]);
      }
    }
    if (shard.filter.in_film !== undefined) {
      if (!isBool(shard.filter.in_film)) fail('shard.filter.in_film', 'in_film must be true or false.');
      filter.in_film = shard.filter.in_film;
    }
    for (const k of ['has_layer', 'missing_layer', 'camera', 'tag']) {
      if (shard.filter[k] !== undefined) {
        if (!isStr(shard.filter[k]) || shard.filter[k].length > 80) fail(`shard.filter.${k}`, `${k} must be a non-empty string up to 80 characters.`);
        filter[k] = shard.filter[k].trim();
      }
    }
  }

  // Resolve candidate assets (always excluding wholly held assets!).
  let candidates = [];
  if (shard.assets !== undefined && shard.assets !== null) {
    if (!Array.isArray(shard.assets) || !shard.assets.length || shard.assets.length > MAX_SHARD_ASSETS) {
      fail('shard.assets', `shard.assets must be a list of 1 to ${MAX_SHARD_ASSETS} asset ids.`);
    }
    const seen = new Set();
    for (let i = 0; i < shard.assets.length; i++) {
      const aid = shard.assets[i];
      if (typeof aid !== 'string' || !ASSET_ID.test(aid)) fail(`shard.assets[${i}]`, 'each entry in shard.assets must be an asset id.');
      if (!store.inProject(project, aid)) fail(`shard.assets[${i}]`, `asset ${aid} is not in project ${project}.`, 404);
      if (store.heldOf(aid) === true) fail(`shard.assets[${i}]`, `asset ${aid} is held by the owner and cannot be included in a batch shard.`, 403);
      if (!seen.has(aid)) {
        seen.add(aid);
        const a = store.getAsset(aid);
        if (a) candidates.push(a);
      }
    }
  } else {
    candidates = store.listAssets(project, filter?.type ? { type: filter.type } : {})
      .filter((a) => store.heldOf(a.id) !== true);
  }

  if (filter) {
    let inFilmSet = null;
    if (filter.in_film !== undefined) {
      const rows = store.db.prepare("SELECT DISTINCT json_extract(value, '$.asset') AS aid FROM observations WHERE project = ? AND name = 'fcp.placement'").all(project);
      inFilmSet = new Set(rows.map((r) => r.aid).filter(Boolean));
    }
    let tagSet = null;
    if (filter.tag) {
      const rows = store.db.prepare('SELECT asset FROM tags WHERE project = ? AND lower(tag) = lower(?)').all(project, filter.tag);
      tagSet = new Set(rows.map((r) => r.asset));
    }
    const camSub = filter.camera ? filter.camera.toLowerCase() : null;
    candidates = candidates.filter((a) => {
      if (filter.type && a.type !== filter.type) return false;
      if (filter.min_duration_s !== undefined && !(typeof a.duration === 'number' && a.duration >= filter.min_duration_s)) return false;
      if (filter.max_duration_s !== undefined && !(typeof a.duration === 'number' && a.duration <= filter.max_duration_s)) return false;
      if (inFilmSet !== null && inFilmSet.has(a.id) !== filter.in_film) return false;
      if (tagSet !== null && !tagSet.has(a.id)) return false;
      if (camSub) {
        const label = `${a.make ?? ''} ${a.model ?? ''}`.toLowerCase();
        if (!label.includes(camSub)) return false;
      }
      if (filter.has_layer && !assetHasLayer(store, project, a.id, filter.has_layer)) return false;
      if (filter.missing_layer && assetHasLayer(store, project, a.id, filter.missing_layer)) return false;
      return true;
    });
  }

  const assetIds = candidates.map((a) => a.id);
  if (!assetIds.length) {
    fail('shard', 'no eligible unheld assets matched the shard specification.');
  }

  const shardCount = Math.ceil(assetIds.length / shardSize);
  const reduceRequested = shard.reduce !== undefined && shard.reduce !== null && shard.reduce !== false;
  if (shardCount + (reduceRequested ? 1 : 0) > MAX_TASKS) {
    fail('shard', `shard fan-out creates ${shardCount + (reduceRequested ? 1 : 0)} tasks, exceeding maximum ${MAX_TASKS}: increase shard_size or narrow the filter.`);
  }

  const shardTasks = [];
  const shardKeys = [];
  const baseTemplate = door.scrub(shard.text);
  for (let i = 0; i < shardCount; i++) {
    const chunk = assetIds.slice(i * shardSize, (i + 1) * shardSize);
    const key = `${keyPrefix}-${i + 1}`;
    shardKeys.push(key);
    const hasPlaceholder = baseTemplate.includes('{assets}');
    let rendered = baseTemplate
      .replaceAll('{shard_index}', String(i + 1))
      .replaceAll('{shard_count}', String(shardCount))
      .replaceAll('{clip_count}', String(chunk.length))
      .replaceAll('{assets}', chunk.join(', '));
    if (!hasPlaceholder) {
      rendered = `${rendered}\n\nShard ${i + 1}/${shardCount} clips (${chunk.length}): ${chunk.join(', ')}`;
    }
    if (rendered.length > TEXT_MAX) {
      fail('shard.text', `expanded shard prompt is ${rendered.length} characters (max ${TEXT_MAX}): shorten shard.text or reduce shard_size.`);
    }
    shardTasks.push({
      key,
      mode,
      text: rendered,
      ...(shard.scene !== undefined ? { scene: shard.scene } : {}),
      ...(shard.thread !== undefined ? { thread: shard.thread } : {}),
      ...(shard.role !== undefined ? { role: shard.role } : {}),
      ...(shard.model !== undefined ? { model: shard.model } : {}),
      ...(shard.versions_max !== undefined ? { versions_max: shard.versions_max } : {}),
      shard_assets: chunk,
      after: [],
    });
  }

  if (reduceRequested) {
    if (shard.reduce === true) {
      shardTasks.push({
        key: 'reduce',
        mode: 'ask',
        text: `Synthesize and summarize findings across all ${shardCount} clip shards (${assetIds.length} clips total).`,
        ...(shard.role !== undefined ? { role: shard.role } : {}),
        ...(shard.model !== undefined ? { model: shard.model } : {}),
        after: [...shardKeys],
      });
    } else if (typeof shard.reduce === 'object' && !Array.isArray(shard.reduce)) {
      const badR = unknownFields(shard.reduce, ['key', 'mode', 'role', 'model', 'scene', 'thread', 'versions_max', 'text'], { prefix: 'shard.reduce', what: 'shard reduce task' });
      if (badR.length) throw new Refusal(badR);
      const rKey = shard.reduce.key ?? 'reduce';
      const rMode = shard.reduce.mode ?? 'ask';
      const rText = shard.reduce.text ?? `Synthesize and summarize findings across all ${shardCount} clip shards (${assetIds.length} clips total).`;
      shardTasks.push({
        key: rKey,
        mode: rMode,
        text: rText,
        ...(shard.reduce.scene !== undefined ? { scene: shard.reduce.scene } : {}),
        ...(shard.reduce.thread !== undefined ? { thread: shard.reduce.thread } : {}),
        ...(shard.reduce.role !== undefined ? { role: shard.reduce.role } : shard.role !== undefined ? { role: shard.role } : {}),
        ...(shard.reduce.model !== undefined ? { model: shard.reduce.model } : shard.model !== undefined ? { model: shard.model } : {}),
        ...(shard.reduce.versions_max !== undefined ? { versions_max: shard.reduce.versions_max } : {}),
        after: [...shardKeys],
      });
    } else {
      fail('shard.reduce', 'shard.reduce must be true, false, or a reduce task object { text, key?, mode?, role?, model?, scene?, thread?, versions_max? }.');
    }
  }

  const effectiveParallel = maxParallel ?? Math.min(4, shardCount);
  return {
    tasks: shardTasks,
    suggestedMaxParallel: effectiveParallel,
    meta: {
      total_clips: assetIds.length,
      total_shards: shardCount,
      shard_size: shardSize,
      max_parallel: effectiveParallel,
      reduce: reduceRequested,
      ...(filter ? { filter } : {}),
    },
  };
}
