// Durable unattended batch scheduler with DAG-parallel dispatch, per-scene and per-shard
// write-lock isolation, ceiling enforcement under concurrency, morning digests, and live progress.
import fs from 'node:fs';
import { Refusal, checkProjectId, isStr, unknownFields, requestMeta } from '../refusal.mjs';
import { round6 } from '../records.mjs';
import { cleanName, NAME_MAX } from '../scenes.mjs';
import {
  BATCH_ID, ISO_TS, BATCH_ACTIONS, TERMINAL_TASK, UNMET_DEP,
  json, fail, validateLimits, validatePolicy, validateTasks, expandShardSpec,
} from './schema.mjs';
import {
  defaultRetryDelayMs, defaultPowerStatus, standingNoRulingsInRun,
  detectTransientFailure, hasDispatchConflict, checkBatchCeilings,
} from './limits.mjs';
import { createBatchViews, batchMetricsOf, taskCountsOf, elapsedSecondsOf } from './digest.mjs';
import { diskFull, waitsForRoom } from '../sqlite-safe.mjs';

export { batchMetricsOf, taskCountsOf, elapsedSecondsOf };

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
  roomMs = 5000,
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
      const bad = unknownFields(input, ['action', 'project', 'title', 'stop_at', 'limits', 'policy', 'tasks', 'shard'], { what: 'a batch start' });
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
      let rawTasks = input.tasks;
      let shardMeta = null;
      if (input.shard !== undefined && input.shard !== null) {
        const expanded = expandShardSpec(store, door, project, input.shard);
        shardMeta = expanded.meta;
        if (input.limits?.max_parallel === undefined) {
          limits.max_parallel = expanded.suggestedMaxParallel;
        }
        if (rawTasks === undefined || rawTasks === null) {
          rawTasks = expanded.tasks;
        } else if (Array.isArray(rawTasks)) {
          rawTasks = [...expanded.tasks, ...rawTasks];
        } else {
          fail('tasks', 'tasks must be a list of task objects.');
        }
      }
      const tasks = validateTasks(store, door, project, rawTasks);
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
          ...(shardMeta ? { shard: shardMeta } : {}),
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
  // batchId -> Map<taskKey, { key, run, project, scene, mode, shardAssets: Set<string>|null }>
  const liveTasks = new Map();

  function batchLiveMap(batchId, create = false) {
    let m = liveTasks.get(batchId);
    if (!m && create) {
      m = new Map();
      liveTasks.set(batchId, m);
    }
    return m;
  }

  function allActiveEntries() {
    const out = [];
    for (const m of liveTasks.values()) {
      for (const entry of m.values()) out.push(entry);
    }
    return out;
  }

  function notifyActive() {
    try { onActiveChange(); } catch { /* ignore */ }
  }

  // With no room on the disk, what a batch does next is written once there is some, and how far it is
  // shows later.
  const room = waitsForRoom({ log, stopping: () => stopping, nap: (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); }), everyMs: roomMs, what: 'the batches' });
  const noted = (e) => { if (!diskFull(e)) log(`batches: ${e.message}`); };
  function syncBatchProgress(batchId, taskKey = null) {
    try { countProgress(batchId, taskKey); } catch (e) { if (!diskFull(e) && !stopping) throw e; }
  }
  function countProgress(batchId, taskKey) {
    if (!store.setBatchProgress) return;
    const b = store.getBatch(batchId);
    if (!b) return;
    const tasks = store.listBatchTasks(batchId);
    let done = 0;
    let failed = 0;
    let skipped = 0;
    let active = 0;
    for (const t of tasks) {
      if (t.status === 'done') done += 1;
      else if (t.status === 'failed' || t.status === 'blocked') failed += 1;
      else if (t.status === 'skipped' || t.status === 'stopped') skipped += 1;
      else if (t.status === 'running' || t.status === 'retrying') active += 1;
    }
    store.setBatchProgress(batchId, {
      project: b.project,
      done,
      total: tasks.length,
      failed,
      skipped,
      active,
      cost_usd: b.reported_cost_usd,
      started_at: b.started_at,
    });
    if (taskKey) {
      const t = tasks.find((x) => x.key === taskKey);
      if (t) {
        const tDone = t.status === 'done' ? 1 : 0;
        const tFailed = t.status === 'failed' || t.status === 'blocked' ? 1 : 0;
        const tSkipped = t.status === 'skipped' || t.status === 'stopped' ? 1 : 0;
        const tActive = t.status === 'running' || t.status === 'retrying' ? 1 : 0;
        store.setBatchTaskProgress(batchId, taskKey, {
          project: b.project,
          done: tDone,
          total: 1,
          failed: tFailed,
          skipped: tSkipped,
          active: tActive,
          cost_usd: t.cost_usd,
          started_at: t.started_at ?? b.started_at,
        });
      }
    }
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

  function scheduleIdlePump(ms = 200) {
    if (!idleTimer && !stopping) {
      idleTimer = setTimeout(() => { idleTimer = null; schedulePump(); }, ms);
      idleTimer.unref?.();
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
      room(() => store.getBatchTask(batchId, taskKey)?.status === 'retrying' && store.recordBatchState(b.project, b.id, { op: 'task', key: taskKey, status: 'queued' })).then(schedulePump, noted);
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
      try { store.recordBatchState(again.project, again.id, { op: 'batch', status: 'running', pause_reason: null }); } catch (e) {
        // Written at the next look.
        noted(e);
        scheduleBatteryRecheck(batchId);
        return;
      }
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
    syncBatchProgress(batch.id);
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
          syncBatchProgress(batch.id, t.key);
          changed = true;
        }
      }
    }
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
    if (Array.isArray(task.shard_assets) && task.shard_assets.some((aid) => store.heldOf(aid) === true)) {
      return { reason: 'held', held: 'one or more shard clips are held by the owner' };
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
      const noes = standingNoRulingsInRun(q, runId, endArgs);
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
      // Its own money limit ended it: the versions it made are kept; with none, it failed, and is not
      // tried again, which would spend the same again.
      if (endArgs.reason === 'cost') {
        store.recordBatchState(freshBatch.project, freshBatch.id, {
          op: 'task', key: task.key, status: exportsList.length ? 'done' : 'failed', run: runId, exports: exportsList,
          cost_usd: totalTaskCost, reason: 'cost', consecutive_failures: exportsList.length ? 0 : freshBatch.consecutive_failures + 1, milestone,
        });
        if (freshBatch.policy.prerender && exportsList.length) triggerPrerender(freshBatch.project, exportsList);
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
    const { transient, apiStatus } = s.status === 'failed' ? detectTransientFailure(q, runId, endArgs) : { transient: false, apiStatus: null };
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

  async function monitorTask(batch, task, runId, batchMaxParallel) {
    try {
      await runner.live.get(runId)?.done;
      if (stopping) return;
      const midBatch = store.getBatch(batch.id);
      if (!midBatch || midBatch.status === 'stopped') {
        await room(() => reconcileFinishedRun(batch, task, runId));
        return;
      }
      const st = runner.stateOf(runId);
      if (st.status === 'planned') {
        const curTask = store.getBatchTask(batch.id, task.key);
        const planCost = round6((curTask?.cost_usd ?? 0) + runCostOf(runId));
        if (!midBatch.policy.auto_go) {
          await room(() => store.recordBatchState(midBatch.project, midBatch.id, {
            op: 'task', key: task.key, status: 'blocked', run: runId, cost_usd: planCost,
            reason: 'plan-waiting', held: 'waiting for owner approval of plan', milestone: buildMilestone(runId),
          }));
          return;
        }
        let goRes;
        for (;;) {
          try {
            goRes = runner.autoGo(runId, {
              parkOnConflict: midBatch.policy.park_on_ruling_conflict,
              versionsMax: task.versions_max,
              maxConcurrent: batchMaxParallel,
            });
            break;
          } catch (e) {
            if (e instanceof Refusal && e.status === 409 && e.problems?.[0]?.field === 'run' && !stopping) {
              const latest = store.getBatch(batch.id);
              if (latest && latest.status !== 'stopped') {
                await new Promise((r) => { setTimeout(r, 100).unref?.(); });
                continue;
              }
            }
            const nextFails = (store.getBatch(batch.id)?.consecutive_failures ?? midBatch.consecutive_failures) + 1;
            await room(() => store.recordBatchState(midBatch.project, midBatch.id, {
              op: 'task', key: task.key, status: 'failed', run: runId, cost_usd: planCost,
              reason: e instanceof Refusal ? (e.problems?.[0]?.fix ?? e.message) : String(e.message ?? e),
              consecutive_failures: nextFails, milestone: buildMilestone(runId),
            }));
            return;
          }
        }
        if (goRes?.parked) {
          await room(() => store.recordBatchState(midBatch.project, midBatch.id, {
            op: 'task', key: task.key, status: 'blocked', run: runId, cost_usd: planCost,
            reason: goRes.reason ?? 'ruling-conflict', rulings: goRes.rulings ?? [], milestone: buildMilestone(runId),
          }));
          return;
        }
        await runner.live.get(runId)?.done;
        if (stopping) return;
      }
      await room(() => reconcileFinishedRun(batch, task, runId));
    } catch (e) {
      log(`batch ${batch.id} task ${task.key}: ${e.message}`);
    } finally {
      const m = liveTasks.get(batch.id);
      if (m?.get(task.key)?.run === runId) {
        m.delete(task.key);
        if (m.size === 0) liveTasks.delete(batch.id);
      }
      syncBatchProgress(batch.id, task.key);
      notifyActive();
      if (!stopping) schedulePump();
    }
  }

  // Synchronously launch one runnable task and attach an async monitor.
  // Returns 'launched' | 'blocked' | 'busy' | 'failed'.
  function dispatchTask(batch, task, effectiveMaxParallel) {
    const freshBatch = store.getBatch(batch.id);
    if (!freshBatch || freshBatch.status !== 'running' || stopping) return 'busy';

    const blocker = preflightBlocker(freshBatch, task);
    if (blocker) {
      store.recordBatchState(freshBatch.project, freshBatch.id, {
        op: 'task', key: task.key, status: 'blocked', reason: blocker.reason, held: blocker.held,
      }, { cls: 'P' });
      syncBatchProgress(freshBatch.id, task.key);
      return 'blocked';
    }

    const runnerCap = runner.batchMaxRuns ?? runner.maxRuns ?? 1;
    if (runner.live.size >= Math.max(runner.maxRuns ?? 1, Math.min(effectiveMaxParallel, runnerCap))) {
      scheduleIdlePump(200);
      return 'busy';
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
        maxConcurrent: effectiveMaxParallel,
      });
    } catch (e) {
      if (e instanceof Refusal && e.status === 409 && e.problems?.[0]?.field === 'run') {
        scheduleIdlePump(200);
        return 'busy';
      }
      const nextFails = freshBatch.consecutive_failures + 1;
      store.recordBatchState(freshBatch.project, freshBatch.id, {
        op: 'task', key: task.key, status: 'failed', attempts: attempt,
        reason: e instanceof Refusal ? (e.problems?.[0]?.fix ?? e.message) : String(e.message ?? e),
        consecutive_failures: nextFails,
      });
      syncBatchProgress(freshBatch.id, task.key);
      return 'failed';
    }

    const runId = started.run;
    const bLive = batchLiveMap(freshBatch.id, true);
    bLive.set(task.key, {
      key: task.key,
      run: runId,
      project: freshBatch.project,
      scene: task.scene ?? null,
      mode: task.mode,
      shardAssets: Array.isArray(task.shard_assets) && task.shard_assets.length ? new Set(task.shard_assets) : null,
    });
    try {
      store.recordBatchState(freshBatch.project, freshBatch.id, {
        op: 'task', key: task.key, status: 'running', run: runId, attempts: attempt, run_started: true,
      });
    } catch (e) {
      // A run the batch could not write down does not go on: the task is started again later.
      bLive.delete(task.key);
      if (!bLive.size) liveTasks.delete(freshBatch.id);
      runner.stopLive(runId).catch(noted);
      throw e;
    }
    syncBatchProgress(freshBatch.id, task.key);
    notifyActive();

    monitorTask(freshBatch, task, runId, effectiveMaxParallel);
    return 'launched';
  }

  function schedulePump() {
    if (stopping) return;
    if (pumping) { repump = true; return; }
    setImmediate(() => { pump().catch((e) => { noted(e); if (diskFull(e)) scheduleIdlePump(roomMs); }); });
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
        const runnerCap = runner.batchMaxRuns ?? runner.maxRuns ?? 1;

        for (const batch of activeBatches) {
          if (stopping) break;
          cascadeSkip(batch);
          const tasks = store.listBatchTasks(batch.id);
          const byKey = new Map(tasks.map((t) => [t.key, t]));
          const bLive = liveTasks.get(batch.id);
          const inFlightCount = bLive?.size ?? 0;
          const pending = tasks.filter((t) => !TERMINAL_TASK.has(t.status));

          if (!pending.length && inFlightCount === 0) {
            store.recordBatchState(batch.project, batch.id, {
              op: 'batch', status: 'done', stop_reason: 'finished', pause_reason: null, ended: true,
            });
            syncBatchProgress(batch.id);
            notifyActive();
            progressed = true;
            continue;
          }

          // Collect ALL ready queued tasks whose after[] dependencies are all done.
          const runnableList = tasks.filter(
            (t) => t.status === 'queued' && !bLive?.has(t.key) && t.after.every((k) => byKey.get(k)?.status === 'done'),
          );
          if (!runnableList.length) {
            const anyInFlight = inFlightCount > 0 || tasks.some((t) => t.status === 'running' || t.status === 'retrying');
            if (!anyInFlight) {
              store.recordBatchState(batch.project, batch.id, {
                op: 'batch', status: 'done', stop_reason: 'finished', pause_reason: null, ended: true,
              });
              syncBatchProgress(batch.id);
              notifyActive();
              progressed = true;
            }
            continue;
          }

          const batchMaxParallel = Math.max(1, Math.min(batch.limits?.max_parallel ?? 1, runnerCap));
          if (inFlightCount >= batchMaxParallel) continue;
          if (runner.live.size >= Math.max(runner.maxRuns ?? 1, batchMaxParallel)) {
            scheduleIdlePump(200);
            continue;
          }

          // Run ceiling + disk + battery checks immediately before dispatching tasks.
          const gate = await checkBatchCeilings({
            store,
            batch,
            inFlightCount,
            dataDir,
            statfs,
            powerStatus,
            now,
            isStopping: () => stopping,
            stopBatchEarly,
            onBatteryPause: (again) => {
              store.recordBatchState(again.project, again.id, { op: 'batch', status: 'paused', pause_reason: 'battery' });
              notifyActive();
              scheduleBatteryRecheck(again.id);
            },
          });
          if (!gate.ok) {
            if (gate.stopped) progressed = true;
            continue;
          }

          // Dispatch as many conflict-free ready tasks as batchMaxParallel, runnerCap, and hard ceilings allow.
          for (const task of runnableList) {
            if (stopping) break;
            const curBatch = store.getBatch(batch.id);
            if (!curBatch || curBatch.status !== 'running') break;
            const curLive = liveTasks.get(batch.id);
            const curInFlight = curLive?.size ?? 0;
            if (curInFlight >= batchMaxParallel) break;
            if (runner.live.size >= Math.max(runner.maxRuns ?? 1, batchMaxParallel)) {
              scheduleIdlePump(200);
              break;
            }
            // Never launch beyond max_runs ceiling!
            if (curBatch.runs_count >= curBatch.limits.max_runs) break;
            // After a failure, throttle speculative parallel launches so in-flight failures cannot overshoot max_consecutive_failures.
            if (curBatch.consecutive_failures > 0 && curBatch.consecutive_failures + curInFlight >= curBatch.limits.max_consecutive_failures) break;
            // Never launch more concurrent agent writers than remaining max_versions budget!
            if (task.mode === 'agent') {
              const inFlightAgents = curLive ? [...curLive.values()].filter((x) => x.mode === 'agent').length : 0;
              if (curBatch.versions_count + inFlightAgents >= curBatch.limits.max_versions) continue;
            }
            // Enforce per-scene and per-asset-shard write-lock isolation across all active lanes.
            if (hasDispatchConflict(curBatch.project, task, allActiveEntries())) continue;

            const outcome = dispatchTask(curBatch, task, batchMaxParallel);
            if (outcome === 'busy') break;
            if (outcome === 'blocked' || outcome === 'failed') {
              progressed = true;
              cascadeSkip(curBatch);
              // Re-check ceilings immediately if a synchronous dispatch failure bumped consecutive_failures.
              if (outcome === 'failed') {
                const afterFail = store.getBatch(batch.id);
                if (afterFail && afterFail.consecutive_failures >= afterFail.limits.max_consecutive_failures) break;
              }
            }
          }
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
        syncBatchProgress(id);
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
        const bLive = liveTasks.get(id);
        if (bLive?.size) {
          await Promise.all([...bLive.values()].map((entry) => runner.stopLive(entry.run)));
        }
        for (const t of store.listBatchTasks(id)) {
          if (!TERMINAL_TASK.has(t.status)) {
            store.recordBatchState(ev.project, id, {
              op: 'task', key: t.key, status: 'stopped', reason: 'owner_stopped',
              ...(t.run ? { run: t.run, milestone: buildMilestone(t.run) } : {}),
            });
          }
        }
        syncBatchProgress(id);
        notifyActive();
        out = { id, action: 'stop', status: 'stopped' };
      }
    }
    return out ? { batch: out } : {};
  }

  // ---------- morning digest & board views ----------

  const { view, markSeen: markSeenRoute } = createBatchViews({ store, runner, previews, door, q, liveTasks, now });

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
