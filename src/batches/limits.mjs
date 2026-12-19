// Batch ceilings, retry backoff, disk/power checks, transient failure detection, and conflict locks.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { TRANSIENT_STATUSES, AUTH_STATUSES, TRANSIENT_TEXT, json } from './schema.mjs';

const execFileP = promisify(execFile);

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

export function standingNoRulingsInRun(q, runId, endArgs) {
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

export function detectTransientFailure(q, runId, endArgs) {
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

// Per-scene and per-asset-shard write-lock isolation so concurrent lanes never stomp on the same
// scene/branch or duplicate work on overlapping clip shards.
export function hasDispatchConflict(project, task, activeEntries) {
  for (const cur of activeEntries) {
    if (cur.project !== project) continue;
    if (task.scene && cur.scene && task.scene === cur.scene && (task.mode === 'agent' || cur.mode === 'agent')) {
      return true;
    }
    if (Array.isArray(task.shard_assets) && task.shard_assets.length && cur.shardAssets?.size) {
      for (const aid of task.shard_assets) {
        if (cur.shardAssets.has(aid)) return true;
      }
    }
  }
  return false;
}

// The runs of a batch that did not say what they cost, every try of every task: how many, and what they
// count as against its limit, which is all each was given (run-cost.mjs costOfRows).
export function unsaidCosts({ store, runner }) {
  const runsOf = store.db.prepare(`SELECT lane FROM calls WHERE via = 'runner' AND tool = 'run_start' AND project = ? AND time >= ? AND json_extract(args, '$.batch_id') = ?`);
  return (b) => {
    const list = runsOf.all(b.project, b.started_at, b.id).map((r) => runner.costOf(r.lane)).filter((c) => !c.known);
    return { runs: list.length, counts_usd: Math.round(list.reduce((sum, c) => sum + c.counts - c.usd, 0) * 1e6) / 1e6 };
  };
}

// Evaluate all hard ceilings and battery/disk gates safely under parallel dispatch.
// When inFlightCount > 0 and a ceiling is hit, defers stopping the batch (and blocks any new
// dispatch) until in-flight runs reconcile cleanly, so completed work is never dropped.
export async function checkBatchCeilings({
  store,
  batch,
  countsOf = (b) => b.reported_cost_usd,
  inFlightCount = 0,
  dataDir,
  statfs,
  powerStatus,
  now,
  isStopping,
  stopBatchEarly,
  onBatteryPause,
}) {
  const b = store.getBatch(batch.id);
  if (!b || b.status !== 'running') return { ok: false };
  const { limits, policy } = b;
  const nowMs = now();

  const hitCeiling = (reason) => {
    if (inFlightCount > 0) return { ok: false, defer: true, reason };
    stopBatchEarly(b, reason);
    return { ok: false, stopped: true, reason };
  };

  if (b.stop_at && nowMs >= Date.parse(b.stop_at)) return hitCeiling('stop_at');
  const elapsedMin = (nowMs - Date.parse(b.started_at)) / 60000;
  if (elapsedMin >= limits.max_minutes) return hitCeiling('max_minutes');
  if (b.runs_count >= limits.max_runs) return hitCeiling('max_runs');
  if (countsOf(b) >= limits.max_cost_usd) return hitCeiling('max_cost_usd');
  if (b.versions_count >= limits.max_versions) return hitCeiling('max_versions');
  if (b.consecutive_failures >= limits.max_consecutive_failures) return hitCeiling('max_consecutive_failures');

  if (limits.min_free_gb > 0) {
    const freeGb = freeDiskGb(dataDir, statfs);
    if (freeGb < limits.min_free_gb) return hitCeiling('min_free_gb');
  }

  if (policy.on_battery === 'pause') {
    const pwr = await powerStatus().catch(() => ({ onBattery: false }));
    const again = store.getBatch(b.id);
    if (isStopping() || !again || again.status !== 'running') return { ok: false };
    if (pwr?.onBattery) {
      onBatteryPause(again);
      return { ok: false, paused: true };
    }
  }
  return { ok: true };
}
