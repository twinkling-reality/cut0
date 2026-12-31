// Store DDL, SQLite triggers, view definitions, schema hash, and schema/job migrations.
import crypto from 'node:crypto';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_VERSION, SCHEMA_KEYED } from './records.mjs';
import { undo } from './sqlite-safe.mjs';
import { GRAPH_KINDS, GRAPH_TRIGGERS, GRAPH_VIEWS, GRAPH_TABLES } from './graph.mjs';
import { keptAsRecords } from './graph/withdraw.mjs';
import { CALLS } from './activity.mjs';
import { MOMENT_SEARCH } from './moment-search.mjs';
import { CHECK_VIEWS, CHECK_TABLES } from './learning.mjs';
import { PRIVATE_VIEWS, PRIVATE_TABLES } from './private-source.mjs';
import { LOG_FORMAT } from './log-format.mjs';
import { LEVEL_KINDS, LEVEL_TRIGGERS, LEVEL_VIEWS, LEVEL_TABLES } from './levels.mjs';
import { ROLE_KINDS, ROLE_VIEWS, ROLE_TABLES } from './roles.mjs';
import { SCENE_KINDS, SCENE_VIEWS, SCENE_TABLES } from './scenes.mjs';
import { BATCH_KINDS, BATCH_VIEWS, BATCH_TABLES, SEEN_TABLE } from './batches.mjs';
import { RANGE_FACT_KINDS, RANGE_FACT_VIEWS, RANGE_FACT_TABLES } from './range-facts-store.mjs';
import { NOTE_KINDS, NOTE_VIEWS, NOTE_TABLES } from './notes-store.mjs';
import { ASK_KINDS, ASK_VIEWS, ASK_TABLES, refillAsks } from './agent-asks.mjs';
import { PERSON_NAME_KINDS, PERSON_NAME_VIEWS, PERSON_NAME_TABLES } from './presence-store.mjs';
import { CLIP_LABEL_KINDS, CLIP_LABEL_VIEWS, CLIP_LABEL_TABLES } from './clip-labels-store.mjs';
import { FINE_VIEWS, FINE_TABLES } from './finding-fine.mjs';
import { DID_VIEWS, DID_TABLES } from './learned-did.mjs';
import { KEPT_VIEWS, KEPT_TABLES } from './learned-kept.mjs';
import { VERSION_RESULT_KINDS, VERSION_RESULT_VIEWS, VERSION_RESULT_TABLES } from './version-results-store.mjs';
import { STORY_PLAN_KINDS, STORY_PLAN_VIEWS, STORY_PLAN_TABLES } from './story-plan-store.mjs';
import { STORY_WAY_KINDS, STORY_WAY_VIEWS, STORY_WAY_TABLES } from './stories-store.mjs';
import { CLOCK_KINDS, CLOCK_VIEWS, CLOCK_TABLES } from './clock-kinds.mjs';
import { HAPPENING_KINDS, HAPPENING_VIEWS, HAPPENING_TABLES } from './happenings/store.mjs';
import { CLIP_ANSWER_KINDS, CLIP_ANSWER_VIEWS, CLIP_ANSWER_TABLES } from './clip-questions/store.mjs';
import { OUT_VIEWS, OUT_TABLES, show } from './clips-out.mjs';

// Owner events the session alone writes once a passkey is enrolled: they change nothing agents act
// on (a look at reasons before a pick, reasons.mjs).
export const SESSION_KINDS = ['reveal'];
export const OWNER_KINDS = ['answer', 'comment', 'verdict', 'owner_words', 'setting', 'hold', 'passkey', 'check', 'asset_tag', 'project_title', 'project_premise', ...STORY_PLAN_KINDS.owner, ...STORY_WAY_KINDS.owner, ...GRAPH_KINDS.owner, 'connector', ...LEVEL_KINDS.owner, 'run_decision', 'allow', ...ROLE_KINDS.owner, ...SCENE_KINDS.owner, 'listen_decision', 'connect', 'disconnect', ...BATCH_KINDS.owner, ...RANGE_FACT_KINDS.owner, ...NOTE_KINDS.owner, ...ASK_KINDS.owner, ...PERSON_NAME_KINDS.owner, ...CLIP_LABEL_KINDS.owner, ...CLIP_ANSWER_KINDS.owner, ...HAPPENING_KINDS.owner, ...CLOCK_KINDS.owner];
export const AGENT_KINDS = ['project', 'folder', 'claim', 'post', 'checkpoint', 'export', 'hold', 'token', 'revoke', 'answer', 'owner_words', 'project_premise', ...STORY_PLAN_KINDS.agent, ...STORY_WAY_KINDS.agent, ...GRAPH_KINDS.agent, ...LEVEL_KINDS.agent, ...SCENE_KINDS.agent, ...RANGE_FACT_KINDS.agent, ...ASK_KINDS.agent, ...HAPPENING_KINDS.agent, ...CLOCK_KINDS.agent];
export const EXTRACTOR_KINDS = ['run', 'observation', 'asset', 'asset-path', 'asset-media', 'asset-hash', 'claim'];
// Extractors that also log the steps they observe between two versions of an edit.
export const STEP_EXTRACTORS = ['cut0.fcp-library'];
// log_format: the log holds from here on what older versions would read wrongly (log-format.mjs).
// chain: a new chain begun after the key of the old one was lost (new-chain.mjs).
export const DAEMON_KINDS = ['chain', 'log_format', 'project', 'folder', 'token', 'revoke', 'post-media', 'hold', 'export', 'export_download', ...GRAPH_KINDS.daemon, ...ROLE_KINDS.daemon, ...SCENE_KINDS.daemon, ...BATCH_KINDS.daemon, ...RANGE_FACT_KINDS.daemon, ...VERSION_RESULT_KINDS.daemon, ...ASK_KINDS.daemon, ...HAPPENING_KINDS.daemon, ...CLOCK_KINDS.daemon];
export const RELAYED_KINDS = ['answer', 'owner_words', ...GRAPH_KINDS.relayed, ...LEVEL_KINDS.relayed, ...STORY_WAY_KINDS.relayed];
export const ZERO = '0'.repeat(64);
export const COLS = ['id', 'time', 'schema', 'kind', 'project', 'actor', 'actor_type', 'actor_tool', 'actor_version', 'run', 'ref',
  'about_asset', 'about_in', 'about_out', 'derived_from', 'class', 'payload'];

const sqlList = (a) => a.map((k) => `'${k}'`).join(', ');
const sha256 = (s) => crypto.hash('sha256', s, 'hex');

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  time TEXT NOT NULL,
  schema INTEGER NOT NULL,
  kind TEXT NOT NULL,
  project TEXT,
  actor TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('owner', 'agent', 'extractor', 'daemon')),
  actor_tool TEXT,
  actor_version TEXT,
  run TEXT,
  ref TEXT,
  about_asset TEXT,
  about_in TEXT,
  about_out TEXT,
  derived_from TEXT NOT NULL,
  class TEXT NOT NULL CHECK (class IN ('N', 'P', 'D')),
  payload TEXT NOT NULL,
  prev TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
  BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
  BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_owner_actor BEFORE INSERT ON events
  WHEN (NEW.actor = 'owner') <> (NEW.actor_type = 'owner')
  BEGIN SELECT RAISE(ABORT, 'only the owner writes as owner'); END;
CREATE TRIGGER IF NOT EXISTS events_kinds BEFORE INSERT ON events
  WHEN NOT ((NEW.actor_type = 'owner' AND NEW.kind IN (${sqlList(OWNER_KINDS)}))
    OR (NEW.actor_type = 'agent' AND NEW.kind IN (${sqlList(AGENT_KINDS)}))
    OR (NEW.actor_type = 'extractor' AND NEW.kind IN (${sqlList(EXTRACTOR_KINDS)}))
    OR (NEW.actor_type = 'extractor' AND NEW.kind = 'step' AND NEW.actor IN (${sqlList(STEP_EXTRACTORS)}))
    OR (NEW.actor_type = 'daemon' AND NEW.kind IN (${sqlList(DAEMON_KINDS)}))
    OR (NEW.actor_type = 'daemon' AND NEW.kind = 'connector' AND EXISTS (SELECT 1 FROM events p WHERE p.id = json_extract(NEW.payload, '$.owner_event')
      AND p.actor_type = 'owner' AND p.kind = 'connector')))
  BEGIN SELECT RAISE(ABORT, 'this actor may not write this kind of event'); END;
CREATE TRIGGER IF NOT EXISTS events_owner_only BEFORE INSERT ON events
  WHEN NEW.kind IN ('verdict', 'setting', 'comment', 'passkey', 'batch', 'asset_tag', 'project_title', 'version_hold', 'note_status', 'agent_ask', 'person_name', 'person_link', 'place_name', 'asset_label', 'clip_answer') AND NEW.actor_type <> 'owner'
  BEGIN SELECT RAISE(ABORT, 'only the owner gives verdicts, settings, comments, tags, titles, hold answers and batches, and enrols passkeys'); END;
CREATE TRIGGER IF NOT EXISTS events_owner_voice BEFORE INSERT ON events
  WHEN NEW.kind IN ('answer', 'owner_words') AND NEW.actor NOT IN ('owner', 'relayed')
  BEGIN SELECT RAISE(ABORT, 'answers and owner words are the owner''s, or relayed'); END;
CREATE TRIGGER IF NOT EXISTS events_relayed BEFORE INSERT ON events
  WHEN NEW.actor = 'relayed' AND (NEW.actor_type <> 'agent' OR NEW.kind NOT IN (${sqlList(RELAYED_KINDS)}))
  BEGIN SELECT RAISE(ABORT, 'relayed events are the owner''s words: answers, owner words, precedents and practice'); END;
CREATE TRIGGER IF NOT EXISTS events_release BEFORE INSERT ON events
  WHEN NEW.kind = 'hold' AND json_extract(NEW.payload, '$.release') = 1 AND NEW.actor_type <> 'owner'
  BEGIN SELECT RAISE(ABORT, 'only the owner releases a hold'); END;
CREATE TRIGGER IF NOT EXISTS events_observation_run BEFORE INSERT ON events
  WHEN NEW.kind = 'observation' AND (NEW.run IS NULL OR NEW.actor_type <> 'extractor')
  BEGIN SELECT RAISE(ABORT, 'observations come from an extractor run'); END;
CREATE TRIGGER IF NOT EXISTS events_daemon_names BEFORE INSERT ON events
  WHEN (NEW.actor_type IN ('extractor', 'daemon') AND NEW.actor NOT LIKE 'cut0.%')
    OR (NEW.actor_type = 'agent' AND NEW.actor LIKE 'cut0%')
  BEGIN SELECT RAISE(ABORT, 'cut0 names are the daemon''s own'); END;
${GRAPH_TRIGGERS}
${LEVEL_TRIGGERS}`;

export const VIEWS = `
CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, actor TEXT NOT NULL, title TEXT NOT NULL, last_worked TEXT,
  premise TEXT, premise_by TEXT, premise_by_type TEXT, premise_at TEXT, premise_class TEXT, premise_event INTEGER);
CREATE TABLE IF NOT EXISTS settings (project TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, event INTEGER NOT NULL, PRIMARY KEY (project, name));
CREATE TABLE IF NOT EXISTS folders (project TEXT NOT NULL, path TEXT NOT NULL, event INTEGER NOT NULL, actor TEXT NOT NULL, reference INTEGER NOT NULL, PRIMARY KEY (project, path));
CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL,
  media TEXT NOT NULL, full_hash TEXT);
CREATE TABLE IF NOT EXISTS asset_paths (project TEXT NOT NULL, path TEXT NOT NULL, asset TEXT NOT NULL, reference INTEGER NOT NULL, event INTEGER NOT NULL,
  PRIMARY KEY (project, path));
CREATE TABLE IF NOT EXISTS asset_tags (project TEXT NOT NULL, asset TEXT NOT NULL, tag TEXT NOT NULL, event INTEGER NOT NULL, time TEXT NOT NULL,
  PRIMARY KEY (project, asset, tag));
CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, extractor TEXT NOT NULL,
  tool TEXT, version TEXT, params TEXT NOT NULL, asset TEXT);
CREATE TABLE IF NOT EXISTS observations (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, run TEXT NOT NULL,
  extractor TEXT NOT NULL, asset TEXT, t_in TEXT, t_out TEXT, in_s REAL, out_s REAL, name TEXT NOT NULL, class TEXT NOT NULL,
  value TEXT NOT NULL, derived_from TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  actor_type TEXT NOT NULL, tool TEXT, version TEXT, subject TEXT NOT NULL, asset TEXT, t_in TEXT, t_out TEXT, in_s REAL, out_s REAL,
  predicate TEXT NOT NULL, value TEXT NOT NULL, confidence REAL, basis TEXT, how TEXT, evidence TEXT NOT NULL, supersedes TEXT,
  superseded_by TEXT, class TEXT NOT NULL, status TEXT NOT NULL, verdict_event INTEGER, owner_value TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS claims_subject ON claims (project, subject, predicate, event);
CREATE TABLE IF NOT EXISTS verdicts (event INTEGER PRIMARY KEY, time TEXT NOT NULL, project TEXT NOT NULL, target TEXT NOT NULL,
  verdict TEXT NOT NULL, value TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS owner_words (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  subject TEXT, asset TEXT, t_in TEXT, t_out TEXT, in_s REAL, out_s REAL, text TEXT NOT NULL, context TEXT, post TEXT, class TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS holds (key TEXT PRIMARY KEY, asset TEXT, path TEXT, hold TEXT NOT NULL, event INTEGER NOT NULL, actor TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, lane TEXT NOT NULL,
  kind TEXT NOT NULL, title TEXT NOT NULL, key TEXT NOT NULL, supersedes TEXT, superseded_by TEXT, data TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS posts_lane_key ON posts (lane, key);
CREATE TABLE IF NOT EXISTS media (post TEXT NOT NULL, n INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (post, n));
CREATE TABLE IF NOT EXISTS answers (event INTEGER PRIMARY KEY, post TEXT NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS post_comments (event INTEGER PRIMARY KEY, post TEXT NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lanes (name TEXT PRIMARY KEY, first_time TEXT NOT NULL, last_time TEXT NOT NULL, cursor INTEGER NOT NULL DEFAULT 0, checkpoint INTEGER);
CREATE TABLE IF NOT EXISTS checkpoints (event INTEGER PRIMARY KEY, lane TEXT NOT NULL, time TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS exports (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL,
  name TEXT NOT NULL, file TEXT NOT NULL, sha256 TEXT NOT NULL, data TEXT NOT NULL, downloaded TEXT);
-- The allows of a no for a run, auth-bearing events, and per-project non-N counts, found without reading every event.
CREATE INDEX IF NOT EXISTS events_allow ON events (id) WHERE kind = 'allow';
CREATE INDEX IF NOT EXISTS events_auth ON events (id) WHERE kind IN ('token', 'revoke', 'setting', 'hold', 'passkey');
CREATE INDEX IF NOT EXISTS events_owner ON events (id) WHERE actor_type = 'owner';
CREATE INDEX IF NOT EXISTS events_proj_id ON events (project, id, class) WHERE class <> 'N';
CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, lane TEXT NOT NULL, scopes TEXT NOT NULL, budget TEXT NOT NULL, event INTEGER NOT NULL,
  time TEXT NOT NULL, actor TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, note TEXT);
-- The words of the records: those every reader may read, and the others apart, whose number and words would else move the order of the open ones (word-fit.mjs).
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(text, ref UNINDEXED, type UNINDEXED, project UNINDEXED, class UNINDEXED, asset UNINDEXED);
CREATE VIRTUAL TABLE IF NOT EXISTS search_private USING fts5(text, ref UNINDEXED, type UNINDEXED, project UNINDEXED, class UNINDEXED, asset UNINDEXED);
${MOMENT_SEARCH}
${CHECK_VIEWS}
${PRIVATE_VIEWS}
${LEVEL_VIEWS}
${ROLE_VIEWS}
${SCENE_VIEWS}
${GRAPH_VIEWS}
${BATCH_VIEWS}
${RANGE_FACT_VIEWS}
${NOTE_VIEWS}
${VERSION_RESULT_VIEWS}
${ASK_VIEWS}
${PERSON_NAME_VIEWS}
${CLIP_LABEL_VIEWS}
${FINE_VIEWS}
${DID_VIEWS}
${KEPT_VIEWS}
${STORY_PLAN_VIEWS}
${STORY_WAY_VIEWS}
${HAPPENING_VIEWS}
${CLOCK_VIEWS}
${CLIP_ANSWER_VIEWS}
${OUT_VIEWS}`;

// Secondary indexes not read by apply(); built after the bulk event replay during rebuild().
export const VIEW_INDEXES = `
CREATE INDEX IF NOT EXISTS asset_paths_asset ON asset_paths (asset, project);
CREATE INDEX IF NOT EXISTS asset_paths_proj_event ON asset_paths (project, event, asset, path);
CREATE INDEX IF NOT EXISTS asset_tags_proj_tag ON asset_tags (project, tag, asset);
CREATE INDEX IF NOT EXISTS runs_proj_ext_asset ON runs (project, extractor, asset);
CREATE INDEX IF NOT EXISTS runs_proj_event ON runs (project, event);
CREATE INDEX IF NOT EXISTS holds_asset ON holds (asset) WHERE asset IS NOT NULL;
CREATE INDEX IF NOT EXISTS observations_asset ON observations (project, asset, name, event);
CREATE INDEX IF NOT EXISTS observations_proj_name ON observations (project, name, asset, in_s, event);
CREATE INDEX IF NOT EXISTS observations_run_asset ON observations (run, asset, project);
CREATE INDEX IF NOT EXISTS exports_author ON exports (author, project);
CREATE INDEX IF NOT EXISTS exports_proj_event ON exports (project, event);
CREATE INDEX IF NOT EXISTS posts_proj_kind_event ON posts (project, kind, superseded_by, event, id);
CREATE INDEX IF NOT EXISTS answers_post_author ON answers (post, author);
CREATE INDEX IF NOT EXISTS scene_proposals_proj_status_event ON scene_proposals (project, status, event);
CREATE INDEX IF NOT EXISTS precedents_proj_status_kind ON precedents (project, status, kind, event);
CREATE INDEX IF NOT EXISTS precedents_proj_event ON precedents (project, event);
CREATE INDEX IF NOT EXISTS precedents_decision ON precedents (project, decision, event) WHERE decision IS NOT NULL;
CREATE INDEX IF NOT EXISTS precedents_branches ON precedents (project, status, event) WHERE json_extract(data, '$.branches') IS NOT NULL;
CREATE INDEX IF NOT EXISTS precedents_relayed_pending ON precedents (project, status) WHERE author = 'relayed' AND superseded_by IS NULL;
CREATE INDEX IF NOT EXISTS checks_standing_event ON checks (event DESC) WHERE status = 'standing';
CREATE INDEX IF NOT EXISTS range_facts_intent_live ON range_facts (project, event DESC) WHERE superseded_by IS NULL AND checked != 'rejected' AND lower(kind) IN ('intent', 'edit_intent', 'callback', 'intended');
CREATE INDEX IF NOT EXISTS precedent_levels_above ON precedent_levels (level, event) WHERE level <> 'work';
CREATE INDEX IF NOT EXISTS claims_proj_live_event ON claims (project, event) WHERE superseded_by IS NULL;
CREATE INDEX IF NOT EXISTS claims_proj_pred_live ON claims (project, predicate, event) WHERE superseded_by IS NULL AND status <> 'rejected';
CREATE INDEX IF NOT EXISTS checkpoints_lane_event ON checkpoints (lane, event);
CREATE INDEX IF NOT EXISTS events_chain ON events (id) WHERE kind = 'chain';
CREATE INDEX IF NOT EXISTS events_kind ON events (kind);
CREATE INDEX IF NOT EXISTS events_format ON events (id) WHERE kind = 'log_format';
`;
const EACH_INDEX = VIEW_INDEXES.split(';\n').filter((x) => x.trim());
// Over a long log one of them can take a while when it is not there yet (onStep, start-progress.mjs).
export function makeIndexes(db, onStep = null) {
  EACH_INDEX.forEach((sql, i) => { onStep?.('order', i + 1, EACH_INDEX.length); db.exec(sql); });
}
export const CALLS_INDEXES = "CREATE INDEX IF NOT EXISTS calls_run_starts ON calls (project, time) WHERE via = 'runner' AND tool = 'run_start';";

// Jobs: what the worker does next. Each job uses one resource (the video encoder, video decoding,
// or the CPU) and has a tier: board media and proxies before any analysis but the words, analysis before the
// background hashes. waiting counts the jobs it waits on that have not finished (job_deps lists
// them), so the next job is one indexed query. jobs_trimmed counts the finished rows upkeep.mjs took away.
export const JOBS = `
CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY, project TEXT, ref TEXT, kind TEXT NOT NULL, status TEXT NOT NULL, after TEXT NOT NULL,
  progress REAL NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, error TEXT, note TEXT, data TEXT NOT NULL,
  created TEXT NOT NULL, started TEXT, ended TEXT, resource TEXT NOT NULL DEFAULT 'cpu', tier INTEGER NOT NULL DEFAULT 2, waiting INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS job_deps (job INTEGER NOT NULL, dep INTEGER NOT NULL, PRIMARY KEY (job, dep));
CREATE TABLE IF NOT EXISTS jobs_trimmed (project TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (project, kind, status));
`;
export const JOB_INDEXES = `
CREATE INDEX IF NOT EXISTS jobs_status ON jobs (status, id);
CREATE INDEX IF NOT EXISTS jobs_proj_status_kind ON jobs (project, status, kind);
CREATE INDEX IF NOT EXISTS jobs_pick ON jobs (status, resource, waiting, tier, id);
CREATE INDEX IF NOT EXISTS jobs_tier ON jobs (status, tier);
CREATE INDEX IF NOT EXISTS jobs_key ON jobs (kind, ref, project, status);
CREATE INDEX IF NOT EXISTS jobs_project_time ON jobs (project, coalesce(ended, started, created));
CREATE INDEX IF NOT EXISTS job_deps_dep ON job_deps (dep);
`;
// Operational queue for unfinished preview and still renders (non-chained, outside VIEW_TABLES).
export const PREVIEW_QUEUE = `
CREATE TABLE IF NOT EXISTS preview_queue (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('preview', 'still')),
  preview_id TEXT NOT NULL,
  render_key TEXT NOT NULL,
  qos TEXT NOT NULL CHECK (qos IN ('owner', 'agent')),
  lane TEXT,
  wait INTEGER NOT NULL DEFAULT 0,
  first INTEGER NOT NULL DEFAULT 0,
  spec TEXT,
  created TEXT NOT NULL,
  UNIQUE (kind, preview_id)
);
CREATE INDEX IF NOT EXISTS preview_queue_pick ON preview_queue (kind, qos DESC, first DESC, id ASC);
`;
export const VISUAL_EMBEDDINGS = `
CREATE TABLE IF NOT EXISTS visual_embeddings (
  project TEXT NOT NULL,
  asset TEXT NOT NULL,
  t REAL NOT NULL,
  model TEXT NOT NULL,
  dim INTEGER NOT NULL,
  vec BLOB NOT NULL,
  created TEXT NOT NULL,
  PRIMARY KEY (project, asset, t, model)
);
CREATE INDEX IF NOT EXISTS visual_embeddings_project ON visual_embeddings (project, model, asset, t);
`;
// Non-chain operational live progress state on jobs, batches, and batch_tasks (outside events & VIEW_TABLES).
export const PROGRESS_TABLE = `
CREATE TABLE IF NOT EXISTS live_progress (
  scope TEXT NOT NULL CHECK (scope IN ('job', 'batch', 'batch_task')),
  key TEXT NOT NULL,
  project TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 0,
  rate_per_min REAL,
  eta_s REAL,
  cost_usd REAL NOT NULL DEFAULT 0,
  started_at TEXT,
  updated_at TEXT NOT NULL,
  note TEXT,
  extra TEXT,
  PRIMARY KEY (scope, key)
);
CREATE INDEX IF NOT EXISTS live_progress_project ON live_progress (project, scope, updated_at);
`;
export const JOB_PLAN = {
  scan: ['cpu', 0], 'post-media': ['encode', 0], proxy: ['encode', 1],
  // Whether a new clip is a copy of one that is here is known before any analysis of it begins, but for its words (jobs-store.mjs).
  twin: ['decode', 1],
  loudness: ['cpu', 2], sound: ['cpu', 2], speech: ['cpu', 2], music: ['cpu', 2],
  motion: ['decode', 2], vision: ['decode', 2], faces: ['decode', 2], prints: ['decode', 2],
  'faces-reid': ['gpu', 2], 'visual-embed': ['gpu', 3],
  vlm: ['gpu', 2], 'vlm-batch': ['gpu', 2], 'look-here': ['gpu', 3], moments: ['gpu', 3],
  segment: ['cpu', 3], hash: ['cpu', 3],
  // The shots inside a clip: behind all that is needed to find and play it.
  shots: ['decode', 3],
  // What moves in it, ten times a second, and who comes and goes.
  follow: ['decode', 3],
  // And what was put on it, words, a logo or bars: the last of all.
  marks: ['decode', 4],
  // What clips have in common of what was measured of them, for the links between them: it reads no file.
  links: ['cpu', 3], 'link-words': ['gpu', 3],
  'fcp-read': ['light', 2], meta: ['light', 2],
};
export const RESOURCES = ['encode', 'decode', 'cpu', 'gpu', 'cloud', 'light'];
// Default multi-slot concurrency per resource pool, scaled to host CPU/RAM and throttled at runtime
// by --load-limit and macOS memory pressure.
export function defaultResourceSlots({ cpus = os.availableParallelism(), memGb = os.totalmem() / (1024 ** 3) } = {}) {
  const c = Math.max(1, Number(cpus) || 4);
  const m = Math.max(1, Number(memGb) || 16);
  return Object.freeze({
    encode: c >= 8 ? 2 : 1,
    decode: Math.min(4, Math.max(2, Math.floor(c / 4))),
    cpu: Math.min(4, Math.max(2, Math.floor(c / 4))),
    gpu: m >= 24 ? 2 : 1,
    cloud: 6,
    light: 4,
  });
}
// Tiers before this one are the media the board plays: no analysis starts while one is queued or running, but for songs and words (nextJob).
export const FIRST_ANALYSIS_TIER = 2;
// What stepped back with a part of it done, so that each new clip has its turn before any is finished.
export const BEGUN_TIER = 4;
// Work for clips that came in before cut0 did it: one at a time, and only while nothing else is queued or
// running and no preview the owner asked for waits.
export const LATER_TIER = 9;
// Among those the details of a file go first, when it was filmed and with what: a moment each, and the days hang on
// them. Then who is in a clip, since nobody in it counts until it is read. Then the quick ones,
// whatever they are and whenever they were queued: how long one takes, as SQL for a row of jobs, in steps of about
// half a minute. 0 is a look of a second or so, whatever the clip, and the shots of a clip that plays in a cut and
// what was put on it. What was put on the others comes last, and behind it what the model here describes: that takes hours.
const QUICK_KINDS = ['twin', 'hash'];
export const LATER_LENGTH_SQL = `CASE WHEN jobs.kind = 'moments' AND json_extract(jobs.data, '$.few') THEN -2 WHEN jobs.kind = 'meta' THEN -1.5 WHEN jobs.kind = 'faces-reid' THEN -1 WHEN jobs.kind = 'moments' THEN 19000 WHEN jobs.kind = 'look-here' THEN 20000 WHEN jobs.kind IN (${QUICK_KINDS.map((k) => `'${k}'`).join(', ')}) OR (jobs.kind IN ('shots', 'marks') AND json_extract(jobs.data, '$.used')) THEN 0
  ELSE coalesce((SELECT CASE a.type WHEN 'image' THEN 0 ELSE CAST(coalesce(json_extract(a.data, '$.duration'), 0) / 20 AS INTEGER) END FROM assets a WHERE a.id = jobs.ref), 0) + CASE jobs.kind WHEN 'marks' THEN 10000 ELSE 0 END END`;
export const planOf = (kind, data = null) => {
  if ((kind === 'vlm' || kind === 'vlm-batch') && data?.backend === 'cloud') return ['cloud', 2];
  const [resource, tier] = JOB_PLAN[kind] ?? ['cpu', 2];
  return [resource, data?.begun ? Math.max(tier, BEGUN_TIER) : tier];
};

export const VIEW_TABLES = ['projects', 'settings', 'folders', 'assets', 'asset_paths', 'asset_tags', 'runs', 'observations', 'claims', 'verdicts', 'owner_words',
  'holds', 'posts', 'media', 'answers', 'post_comments', 'lanes', 'checkpoints', 'exports', 'tokens', 'search', 'search_private', 'moment_search', ...OUT_TABLES, ...PRIVATE_TABLES, ...CHECK_TABLES, ...LEVEL_TABLES, ...ROLE_TABLES, ...GRAPH_TABLES, ...SCENE_TABLES, ...BATCH_TABLES, ...RANGE_FACT_TABLES, ...NOTE_TABLES, ...VERSION_RESULT_TABLES, ...ASK_TABLES, ...PERSON_NAME_TABLES, ...CLIP_LABEL_TABLES, ...FINE_TABLES, ...DID_TABLES, ...KEPT_TABLES, ...STORY_PLAN_TABLES, ...STORY_WAY_TABLES, ...HAPPENING_TABLES, ...CLOCK_TABLES, ...CLIP_ANSWER_TABLES];

export const SCHEMA_HASH = sha256(JSON.stringify({
  log_format: LOG_FORMAT,
  schema_version: SCHEMA_VERSION,
  schema_keyed: SCHEMA_KEYED,
  schema: SCHEMA,
  views: VIEWS,
  view_indexes: VIEW_INDEXES,
  view_tables: VIEW_TABLES,
  jobs: JOBS,
  job_indexes: JOB_INDEXES,
  preview_queue: PREVIEW_QUEUE,
  visual_embeddings: VISUAL_EMBEDDINGS,
  progress_table: PROGRESS_TABLE,
  seen_table: SEEN_TABLE,
  calls: CALLS,
  calls_indexes: CALLS_INDEXES,
}));

// A jobs table from before resources and tiers: add the columns and count what each job waits on.
export function migrateJobs(db) {
  const cols = new Set(db.prepare('PRAGMA table_info(jobs)').all().map((c) => c.name));
  if (!cols.has('waiting')) {
    db.exec("ALTER TABLE jobs ADD COLUMN resource TEXT NOT NULL DEFAULT 'cpu'");
    db.exec('ALTER TABLE jobs ADD COLUMN tier INTEGER NOT NULL DEFAULT 2');
    db.exec('ALTER TABLE jobs ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0');
    const set = db.prepare('UPDATE jobs SET resource = ?, tier = ? WHERE id = ?');
    for (const row of db.prepare('SELECT id, kind, data FROM jobs').all()) {
      let data = null;
      try { data = JSON.parse(row.data); } catch {}
      set.run(...planOf(row.kind, data), row.id);
    }
    const unfinished = db.prepare("SELECT 1 FROM jobs WHERE id = ? AND status IN ('queued', 'running')");
    const dep = db.prepare('INSERT OR IGNORE INTO job_deps (job, dep) VALUES (?, ?)');
    const wait = db.prepare('UPDATE jobs SET waiting = ? WHERE id = ?');
    for (const row of db.prepare("SELECT id, after FROM jobs WHERE status IN ('queued', 'running')").all()) {
      const deps = JSON.parse(row.after).filter((id) => unfinished.get(id));
      for (const id of deps) dep.run(row.id, id);
      wait.run(deps.length, row.id);
    }
    return;
  }
  // Keep queued jobs aligned when a job kind moves to a dedicated pool (e.g. gpu or cloud).
  const setQueued = db.prepare('UPDATE jobs SET resource = ?, tier = ? WHERE id = ?');
  for (const row of db.prepare("SELECT id, kind, data, resource, tier FROM jobs WHERE status = 'queued'").all()) {
    let data = null;
    try { data = JSON.parse(row.data); } catch {}
    const [res, usual] = planOf(row.kind, data);
    const tier = row.tier >= LATER_TIER ? row.tier : usual;
    if (res !== row.resource || tier !== row.tier) setQueued.run(res, tier, row.id);
  }
  // What is said in a clip waits for no look for a copy of it (queueAsset), also where it was queued when it still did.
  const held = db.prepare(`SELECT j.id, t.id AS look, t.after FROM jobs j JOIN job_deps d ON d.job = j.id JOIN jobs t ON t.id = d.dep
    WHERE j.status = 'queued' AND j.kind = 'sound' AND t.kind = 'twin' AND t.status IN ('queued', 'running')`).all();
  const free = db.prepare('UPDATE jobs SET waiting = max(0, waiting - 1), after = ? WHERE id = ?'); const cut = db.prepare('DELETE FROM job_deps WHERE job = ? AND dep = ?');
  for (const h of held) { cut.run(h.id, h.look); free.run(h.after, h.id); }
}

// Create each trigger of this version, and replace any older one of the same name whose text differs.
export function syncTriggers(db, text = SCHEMA) {
  const want = [...text.matchAll(/CREATE TRIGGER IF NOT EXISTS (\w+)([\s\S]*?END;)/g)].map(([, name, rest]) => ({ name, sql: `CREATE TRIGGER ${name}${rest}` }));
  const have = new Map(db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all().map((r) => [r.name, r.sql]));
  const stale = want.filter((t) => have.has(t.name) && have.get(t.name) !== t.sql.replace(/;$/, ''));
  if (!stale.length) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const t of stale) {
      db.exec(`DROP TRIGGER ${t.name}`);
      db.exec(t.sql);
    }
    db.exec('COMMIT');
  } catch (e) {
    undo(db);
    throw e;
  }
}

// The tables measurements are in: nearly all of a long log.
export const BIG = ['runs', 'observations', 'search', 'search_private', 'moment_search'];
// Where the number of a row says which event it is of: a search of the rules finds them by it (graph/precedents.mjs).
// So it is kept when the table is filled, and counts when it is compared.
export const NUMBERED = ['precedent_search'];
// The tables a database has in the given schema, by name: how each is made, with its indexes. What a
// search index is kept in goes by that index: of two whose names begin alike, by the later one in BIG.
export function madeOf(db, schema = 'main') {
  const of = new Map(VIEW_TABLES.map((t) => [t, []]));
  for (const x of db.prepare(`SELECT type, name, tbl_name, sql FROM ${schema}.sqlite_master ORDER BY name`).all()) {
    const t = of.has(x.tbl_name) ? x.tbl_name : BIG.findLast((b) => x.tbl_name.startsWith(`${b}_`));
    if (t) of.get(t).push([x.type, x.name, x.sql]);
  }
  return of;
}
// The tables whose columns are not the ones they have now, whatever is hung on them. A column an older cut0 was
// given later (ALTER TABLE) stands at the end and is the same one.
function otherColumns(db) {
  const now = new DatabaseSync(':memory:');
  try {
    now.exec(`CREATE TABLE events (${COLS.join(', ')}); ${VIEWS}`);
    const columns = (d, t) => JSON.stringify(d.prepare("SELECT name, type, pk FROM pragma_table_info(?, 'main')").all(t).map((c) => [c.name, c.type.toUpperCase(), c.pk]).sort());
    return VIEW_TABLES.filter((t) => columns(db, t) !== columns(now, t));
  } finally { now.close(); }
}

// Ensure all tables, views, triggers, and migrations exist. Returns true if views must be rebuilt.
// later: who asks checks all of the log next, so tables that can be kept until then are: filling them
// again is what takes long. log is told which had another shape.
export function ensureSchema(db, onStep = null, { later = false, log = () => {} } = {}) {
  let stale = false;
  // The tables themselves are looked at and made here, not the views in front of them (clips-out.mjs).
  show(db);
  db.exec('PRAGMA journal_mode = WAL');
  // What stands under the name of a table and is none can be neither filled nor dropped as one.
  for (const { name } of db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'view'").all()) if (VIEW_TABLES.includes(name)) db.exec(`DROP VIEW main.${name}`);
  db.exec(SCHEMA);
  syncTriggers(db);
  // Views an older cut0 made with other columns are made again, and filled from the log below.
  const hasCol = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
  const hasTable = (table) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  const hadEvents = !!db.prepare('SELECT 1 FROM events LIMIT 1').get();
  // Their old name is kept for an older cut0 (log-format.mjs).
  if (hasTable('comments')) db.exec('DROP TABLE IF EXISTS post_comments; ALTER TABLE comments RENAME TO post_comments');
  const were = new Set(VIEW_TABLES.filter(hasTable));
  // All of them are filled again, but those that measurements are in stay when they have their shape: they are
  // compared with the log first (store-parts.mjs).
  const anew = (other) => {
    for (const t of VIEW_TABLES) if (!later || !BIG.includes(t) || other.includes(t)) db.exec(`DROP TABLE IF EXISTS ${t}`);
    db.exec(VIEWS);
  };
  try {
    db.exec(VIEWS);
    // Purely additive nullable columns on existing tables upgrade in place without a full log rebuild.
    if (were.has('branch_states')) {
      for (const [col, def] of [
        ['version_date', 'TEXT'],
        ['verdict', 'TEXT'],
        ['verdict_class', 'TEXT'],
        ['verdict_owner_event', 'INTEGER'],
        ['export_ref', 'TEXT'],
        ['export_class', 'TEXT'],
        ['held_about', 'TEXT'],
      ]) {
        if (!hasCol('branch_states', col)) db.exec(`ALTER TABLE branch_states ADD COLUMN ${col} ${def}`);
      }
    }
    if (were.has('range_facts')) {
      for (const [col, def] of [
        ['raw', 'TEXT'],
        ['analyzer', 'TEXT'],
        ['analyzer_version', 'TEXT'],
        ['run_id', 'TEXT'],
      ]) {
        if (!hasCol('range_facts', col)) db.exec(`ALTER TABLE range_facts ADD COLUMN ${col} ${def}`);
      }
    }
    if (were.has('person_names') && !hasCol('person_names', 'faces')) db.exec('ALTER TABLE person_names ADD COLUMN faces TEXT');
    if (were.has('agent_asks') && !hasCol('agent_asks', 'answers')) refillAsks(db);
    if (were.has('batches')) {
      if (!hasCol('batches', 'shard')) db.exec('ALTER TABLE batches ADD COLUMN shard TEXT');
      if (!hasCol('batch_tasks', 'shard_assets')) db.exec('ALTER TABLE batch_tasks ADD COLUMN shard_assets TEXT');
    }
    // The words of the private records were beside the open ones: they go to their own place, in the order they
    // were written in, and nothing has to be filled again.
    if (were.has('search') && !were.has('search_private')) {
      const cols = 'text, ref, type, project, class, asset';
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(`INSERT INTO search_private (${cols}) SELECT ${cols} FROM search WHERE class <> 'D' ORDER BY rowid; DELETE FROM search WHERE class <> 'D'; COMMIT`);
      } catch (e) { undo(db); throw e; }
      were.add('search_private');
    }
    // One that was not there yet has to be filled with what the log says already.
    if (hadEvents && were.size < VIEW_TABLES.length) stale = true;
    // A table in any other shape is made anew.
    const other = otherColumns(db);
    if (other.length) log(`${other.length === 1 ? 'A table was' : 'Tables were'} made in another way than this cut0 makes ${other.length === 1 ? 'it' : 'them'}, as before an update, and ${other.length === 1 ? 'is' : 'are'} filled again from the log: ${other.join(', ')}.`);
    if (other.length || stale) { stale = true; anew(other); }
    makeIndexes(db, onStep);
    if (keptAsRecords(db)) stale = true;
  } catch {
    anew(otherColumns(db));
    makeIndexes(db, onStep);
    stale = true;
  }
  db.exec(JOBS);
  db.exec('BEGIN');
  try { migrateJobs(db); db.exec('COMMIT'); } catch (e) { undo(db); throw e; }
  db.exec(JOB_INDEXES);
  db.exec(PREVIEW_QUEUE);
  db.exec(VISUAL_EMBEDDINGS);
  db.exec(PROGRESS_TABLE);
  db.exec(SEEN_TABLE);
  db.exec(CALLS);
  syncTriggers(db, CALLS);
  db.exec(CALLS_INDEXES);
  return stale;
}
