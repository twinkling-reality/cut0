// Thin barrel preserving all public exports of src/batches.mjs across modular submodules:
//   - src/batches/schema.mjs (tables, event projection, store helpers, validators, clip sharding)
//   - src/batches/limits.mjs (ceilings, backoff, power/disk gates, conflict write-locks)
//   - src/batches/scheduler.mjs (DAG-parallel dispatcher, recovery, morning digests, board views)
export {
  BATCH_ID,
  TASK_KEY,
  DEFAULT_BATCH_LIMITS,
  DEFAULT_BATCH_POLICY,
  BATCH_KINDS,
  BATCH_VIEWS,
  BATCH_TABLES,
  SEEN_TABLE,
  applyBatches,
  batchStore,
  validateLimits,
  validatePolicy,
  validateTasks,
  expandShardSpec,
} from './batches/schema.mjs';

export {
  defaultRetryDelayMs,
  defaultPowerStatus,
  freeDiskGb,
  hasDispatchConflict,
} from './batches/limits.mjs';

export {
  createBatches,
  batchMetricsOf,
  taskCountsOf,
  elapsedSecondsOf,
} from './batches/scheduler.mjs';
