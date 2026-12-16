// The store: one append-only log of events (the system of record) and views rebuilt from it, plus
// a jobs table for the ingest worker. The daemon is the only writer.
//
// Every event carries its project, its actor (owner, agent, extractor or daemon, with the tool or
// model and its version), what it is about (an asset and a range), what it was derived from, its
// data class and the schema version. Events are chained: each stores a hash over itself and the hash
// of the one before it, an HMAC-SHA256 under a key kept outside the data folder (schema 2), so an
// edit made outside the daemon shows up when the chain is checked, even with the hashes recomputed.
// Tokens, settings and holds are read from the log itself, never from rows in the view tables.
//
// The database itself refuses UPDATE and DELETE on events, any verdict, setting or comment not
// written by the owner, owner words or answers not written by the owner or relayed, an observation
// not written by an extractor run, and the release of a hold by anyone but the owner.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Refusal, checkLane, checkProjectId, OWNER_VOICES, isStr } from './refusal.mjs';
import { validateAnswer, validateComment, validateRelay } from './posts.mjs';
import {
  SCHEMA_VERSION, SCHEMA_KEYED, validateClaim, validateVerdict, validateOwnerWords, validateSetting, settingsClash, parseSubject,
  mergeHolds, capHold, HOLD_RANGES, checkHold, checkRanges, round6, checkSceneRole, checkSceneLine,
} from './records.mjs';
import { ownerChallenge, eventHash as signedHash, challengeStore, CHALLENGE_TTL_MS } from './owner/owner.mjs';
import { b64u } from './owner/util.mjs';
import { GRAPH_KINDS, GRAPH_TRIGGERS, GRAPH_VIEWS, GRAPH_TABLES, applyGraph, graphStore } from './graph.mjs';
import { CALLS, eventList, createActivity } from './activity.mjs';
import { validateConnector } from './claude-code/settings.mjs';
import { MOMENT_SEARCH, momentRows, cleanText, LATEST_WITH } from './moment-search.mjs';
import { CHECK_VIEWS, CHECK_TABLES, applyCheck, checkDraft } from './learning.mjs';
import { LEVEL_KINDS, LEVEL_TRIGGERS, LEVEL_VIEWS, LEVEL_TABLES, applyLevels, levelStore } from './levels.mjs';
import { ROLE_KINDS, ROLE_VIEWS, ROLE_TABLES, applyRoles, roleStore } from './roles.mjs';
import { relayGuard } from './relays.mjs';
import { SCENE_KINDS, SCENE_VIEWS, SCENE_TABLES, applyScenes, sceneStore } from './scenes.mjs';
import { BATCH_KINDS, BATCH_VIEWS, BATCH_TABLES, SEEN_TABLE, applyBatches, batchStore } from './batches.mjs';

export const VERSION = '0.1.0';
// connector: the owner turning a connector on or off (claude-code/settings.mjs).
// Owner events the session alone writes once a passkey is enrolled: they change nothing agents act
// on (a look at reasons before a pick, reasons.mjs).
export const SESSION_KINDS = ['reveal'];
export const OWNER_KINDS = ['answer', 'comment', 'verdict', 'owner_words', 'setting', 'hold', 'passkey', 'check', ...GRAPH_KINDS.owner, 'connector', ...LEVEL_KINDS.owner, 'run_decision', 'allow', ...ROLE_KINDS.owner, ...SCENE_KINDS.owner, 'listen_decision', 'connect', 'disconnect', ...BATCH_KINDS.owner];
export const AGENT_KINDS = ['project', 'folder', 'claim', 'post', 'checkpoint', 'export', 'hold', 'token', 'revoke', 'answer', 'owner_words', ...GRAPH_KINDS.agent, ...LEVEL_KINDS.agent, ...SCENE_KINDS.agent];
const EXTRACTOR_KINDS = ['run', 'observation', 'asset', 'asset-path', 'asset-media', 'asset-hash', 'claim'];
// Extractors that also log the steps they observe between two versions of an edit.
const STEP_EXTRACTORS = ['cut0.fcp-library'];
const DAEMON_KINDS = ['project', 'folder', 'token', 'revoke', 'post-media', 'hold', 'export', 'export_download', ...GRAPH_KINDS.daemon, ...ROLE_KINDS.daemon, ...SCENE_KINDS.daemon, ...BATCH_KINDS.daemon];
export const RELAYED_KINDS = ['answer', 'owner_words', ...GRAPH_KINDS.relayed, ...LEVEL_KINDS.relayed];
export const OWNER = Object.freeze({ actor: 'owner', type: 'owner' });
export const DAEMON = Object.freeze({ actor: 'cut0.daemon', type: 'daemon', tool: 'cut0', version: VERSION });
export const extractorActor = (name, tool, version) => ({ actor: `cut0.${name}`, type: 'extractor', tool, version });
export const agentActor = (lane, { tool = null, version = null } = {}) => ({ actor: checkLane(lane), type: 'agent', tool, version });
const sqlList = (a) => a.map((k) => `'${k}'`).join(', ');
const ZERO = '0'.repeat(64);

const SCHEMA = `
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
    OR (NEW.actor_type = 'daemon' AND NEW.kind IN (${sqlList(DAEMON_KINDS)})))
  BEGIN SELECT RAISE(ABORT, 'this actor may not write this kind of event'); END;
CREATE TRIGGER IF NOT EXISTS events_owner_only BEFORE INSERT ON events
  WHEN NEW.kind IN ('verdict', 'setting', 'comment', 'passkey', 'batch') AND NEW.actor_type <> 'owner'
  BEGIN SELECT RAISE(ABORT, 'only the owner gives verdicts, settings, comments and batches, and enrols passkeys'); END;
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

const VIEWS = `
CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, actor TEXT NOT NULL, title TEXT NOT NULL, last_worked TEXT);
CREATE TABLE IF NOT EXISTS settings (project TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, event INTEGER NOT NULL, PRIMARY KEY (project, name));
CREATE TABLE IF NOT EXISTS folders (project TEXT NOT NULL, path TEXT NOT NULL, event INTEGER NOT NULL, actor TEXT NOT NULL, reference INTEGER NOT NULL, PRIMARY KEY (project, path));
CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL,
  media TEXT NOT NULL, full_hash TEXT);
CREATE TABLE IF NOT EXISTS asset_paths (project TEXT NOT NULL, path TEXT NOT NULL, asset TEXT NOT NULL, reference INTEGER NOT NULL, event INTEGER NOT NULL,
  PRIMARY KEY (project, path));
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
CREATE TABLE IF NOT EXISTS comments (event INTEGER PRIMARY KEY, post TEXT NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL, data TEXT NOT NULL);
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
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(text, ref UNINDEXED, type UNINDEXED, project UNINDEXED, class UNINDEXED, asset UNINDEXED);
${MOMENT_SEARCH}
${CHECK_VIEWS}
${LEVEL_VIEWS}
${ROLE_VIEWS}
${SCENE_VIEWS}
${GRAPH_VIEWS}
${BATCH_VIEWS}`;

// Secondary indexes not read by apply(); built after the bulk event replay during rebuild().
const VIEW_INDEXES = `
CREATE INDEX IF NOT EXISTS asset_paths_asset ON asset_paths (asset, project);
CREATE INDEX IF NOT EXISTS observations_asset ON observations (project, asset, name, event);
CREATE INDEX IF NOT EXISTS observations_proj_name ON observations (project, name, asset, in_s, event);
CREATE INDEX IF NOT EXISTS exports_author ON exports (author, project);
CREATE INDEX IF NOT EXISTS exports_proj_event ON exports (project, event);
CREATE INDEX IF NOT EXISTS posts_proj_kind_event ON posts (project, kind, superseded_by, event, id);
CREATE INDEX IF NOT EXISTS answers_post_author ON answers (post, author);
CREATE INDEX IF NOT EXISTS scene_proposals_proj_status_event ON scene_proposals (project, status, event);
CREATE INDEX IF NOT EXISTS precedents_proj_status_kind ON precedents (project, status, kind, event);
CREATE INDEX IF NOT EXISTS precedents_proj_event ON precedents (project, event);
CREATE INDEX IF NOT EXISTS precedents_decision ON precedents (project, decision, event) WHERE decision IS NOT NULL;
CREATE INDEX IF NOT EXISTS precedents_branches ON precedents (project, status, event) WHERE json_extract(data, '$.branches') IS NOT NULL;
CREATE INDEX IF NOT EXISTS precedent_levels_above ON precedent_levels (level, event) WHERE level <> 'work';
CREATE INDEX IF NOT EXISTS claims_proj_live_event ON claims (project, event) WHERE superseded_by IS NULL;
CREATE INDEX IF NOT EXISTS claims_proj_pred_live ON claims (project, predicate, event) WHERE superseded_by IS NULL AND status <> 'rejected';
`;
const CALLS_INDEXES = "CREATE INDEX IF NOT EXISTS calls_run_starts ON calls (project, time) WHERE via = 'runner' AND tool = 'run_start';";

// Jobs: what the worker does next. Each job uses one resource (the video encoder, video decoding,
// or the CPU) and has a tier: board media and proxies before any analysis, analysis before the
// background hashes. waiting counts the jobs it waits on that have not finished (job_deps lists
// them), so the next job is one indexed query.
const JOBS = `
CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY, project TEXT, ref TEXT, kind TEXT NOT NULL, status TEXT NOT NULL, after TEXT NOT NULL,
  progress REAL NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, error TEXT, note TEXT, data TEXT NOT NULL,
  created TEXT NOT NULL, started TEXT, ended TEXT, resource TEXT NOT NULL DEFAULT 'cpu', tier INTEGER NOT NULL DEFAULT 2, waiting INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS job_deps (job INTEGER NOT NULL, dep INTEGER NOT NULL, PRIMARY KEY (job, dep));
`;
const JOB_INDEXES = `
CREATE INDEX IF NOT EXISTS jobs_status ON jobs (status, id);
CREATE INDEX IF NOT EXISTS jobs_pick ON jobs (status, resource, waiting, tier, id);
CREATE INDEX IF NOT EXISTS jobs_tier ON jobs (status, tier);
CREATE INDEX IF NOT EXISTS jobs_key ON jobs (kind, ref, project, status);
CREATE INDEX IF NOT EXISTS jobs_project_time ON jobs (project, coalesce(ended, started, created));
CREATE INDEX IF NOT EXISTS job_deps_dep ON job_deps (dep);
`;
// Operational queue for unfinished preview and still renders (non-chained, outside VIEW_TABLES).
const PREVIEW_QUEUE = `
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
export const JOB_PLAN = {
  scan: ['cpu', 0], 'post-media': ['encode', 0], proxy: ['encode', 1],
  loudness: ['cpu', 2], sound: ['cpu', 2], speech: ['cpu', 2], motion: ['decode', 2], vision: ['decode', 2],
  segment: ['cpu', 3], hash: ['cpu', 3], 'fcp-read': ['light', 2], meta: ['light', 2], prints: ['decode', 2],
};
export const RESOURCES = ['encode', 'decode', 'cpu', 'light'];
// Jobs that read only file headers and library databases, and decode no footage: they need not
// wait for the media first.
const UNGATED = new Set(['light']);
// Tiers before this one are the media the board plays: no analysis starts while one is queued or running.
export const FIRST_ANALYSIS_TIER = 2;
const planOf = (kind) => JOB_PLAN[kind] ?? ['cpu', 2];

// A jobs table from before resources and tiers: add the columns and count what each job waits on.
function migrateJobs(db) {
  const cols = new Set(db.prepare('PRAGMA table_info(jobs)').all().map((c) => c.name));
  if (cols.has('waiting')) return;
  db.exec("ALTER TABLE jobs ADD COLUMN resource TEXT NOT NULL DEFAULT 'cpu'");
  db.exec('ALTER TABLE jobs ADD COLUMN tier INTEGER NOT NULL DEFAULT 2');
  db.exec('ALTER TABLE jobs ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0');
  const set = db.prepare('UPDATE jobs SET resource = ?, tier = ? WHERE kind = ?');
  for (const kind of db.prepare('SELECT DISTINCT kind FROM jobs').all().map((r) => r.kind)) set.run(...planOf(kind), kind);
  const unfinished = db.prepare("SELECT 1 FROM jobs WHERE id = ? AND status IN ('queued', 'running')");
  const dep = db.prepare('INSERT OR IGNORE INTO job_deps (job, dep) VALUES (?, ?)');
  const wait = db.prepare('UPDATE jobs SET waiting = ? WHERE id = ?');
  for (const row of db.prepare("SELECT id, after FROM jobs WHERE status IN ('queued', 'running')").all()) {
    const deps = JSON.parse(row.after).filter((id) => unfinished.get(id));
    for (const id of deps) dep.run(row.id, id);
    wait.run(deps.length, row.id);
  }
}
export const VIEW_TABLES = ['projects', 'settings', 'folders', 'assets', 'asset_paths', 'runs', 'observations', 'claims', 'verdicts', 'owner_words',
  'holds', 'posts', 'media', 'answers', 'comments', 'lanes', 'checkpoints', 'exports', 'tokens', 'search', 'moment_search', ...CHECK_TABLES, ...LEVEL_TABLES, ...ROLE_TABLES, ...GRAPH_TABLES, ...SCENE_TABLES, ...BATCH_TABLES];
const FINISHED = new Set(['done', 'failed', 'skipped']);
// What a browser sends with every fetch; a request made by a script outside a browser usually lacks it.
// The owner's level ops and the kind of event each writes.
const OWNER_LEVEL_OPS = { identity: 'identity', outlet: 'outlet', place: 'placement', lift: 'lift', override: 'override', arc: 'arc', series: 'series', reference: 'reference', fact: 'fact', setup: 'setup', payoff: 'payoff' };
export const requestMeta = (r = {}) => ({ sec_fetch_site: r?.sec_fetch_site ?? null, sec_fetch_mode: r?.sec_fetch_mode ?? null, user_agent: r?.user_agent ?? null });
const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
const sha256 = (s) => crypto.hash('sha256', s, 'hex');
const COLS = ['id', 'time', 'schema', 'kind', 'project', 'actor', 'actor_type', 'actor_tool', 'actor_version', 'run', 'ref',
  'about_asset', 'about_in', 'about_out', 'derived_from', 'class', 'payload'];
function eventHash(prev, row, key) {
  const text = `${prev}\n${JSON.stringify(COLS.map((c) => row[c] ?? null))}`;
  if (row.schema >= SCHEMA_KEYED) return key ? crypto.createHmac('sha256', key).update(text).digest('hex') : null;
  return sha256(text);
}
const plain = (v) => JSON.parse(JSON.stringify(v ?? {}));
const AUTH_KINDS = ['token', 'revoke', 'setting', 'hold', 'passkey'];
const ROW_SUM = (1n << 120n) - 1n;
const MOMENT_OBS = new Set(['speech.text', 'segment.moment', 'music.section', 'music.mark', 'sound.windows', 'vision.frames']);

export const CHECKPOINT_FILE = 'checkpoint.json';
const CHECKPOINT_VERSION = 1;
const CHECKPOINT_DOMAIN = 'cut0.startup-checkpoint.v1';
const CHECKPOINT_MAX_BYTES = 64 * 1024;
const HASH_CHUNK_BYTES = 4 * 1024 * 1024;
const HEX64 = /^[0-9a-f]{64}$/;
export const SCHEMA_HASH = sha256(JSON.stringify({
  schema_version: SCHEMA_VERSION,
  schema_keyed: SCHEMA_KEYED,
  schema: SCHEMA,
  views: VIEWS,
  view_indexes: VIEW_INDEXES,
  view_tables: VIEW_TABLES,
  jobs: JOBS,
  job_indexes: JOB_INDEXES,
  preview_queue: PREVIEW_QUEUE,
  seen_table: SEEN_TABLE,
  calls: CALLS,
  calls_indexes: CALLS_INDEXES,
}));

function sameHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !HEX64.test(a) || !HEX64.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function checkpointMac(hmacKey, cp) {
  const text = `${CHECKPOINT_DOMAIN}\n${JSON.stringify([
    cp.v,
    cp.last_event_id,
    cp.last_event_hash,
    cp.keyed,
    cp.schema_version,
    cp.schema_hash,
    cp.view_digests_hash,
    cp.db_size,
    cp.db_sha256,
  ])}`;
  return crypto.createHmac('sha256', hmacKey).update(text).digest('hex');
}

function emptySidecar(file) {
  try {
    const st = fs.lstatSync(file);
    return st.isFile() && st.size === 0;
  } catch (e) {
    return e?.code === 'ENOENT';
  }
}

const READ_NOFOLLOW_FLAGS = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | (fs.constants.O_NONBLOCK ?? 0);

function hashDbFile(file, expectedSize = null) {
  let fd = null;
  try {
    fd = fs.openSync(file, READ_NOFOLLOW_FLAGS);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size <= 0) return null;
    if (expectedSize !== null && st.size !== expectedSize) return null;
    const hash = crypto.createHash('sha256');
    const buf = Buffer.allocUnsafe(Math.min(HASH_CHUNK_BYTES, st.size));
    let total = 0;
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(n === buf.length ? buf : buf.subarray(0, n));
      total += n;
    }
    if (total !== st.size) return null;
    return { size: st.size, sha256: hash.digest('hex'), mtimeMs: st.mtimeMs, ino: st.ino, dev: st.dev };
  } catch {
    return null;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

function readCheckpoint(cpFile, hmacKey) {
  let fd = null;
  try {
    fd = fs.openSync(cpFile, READ_NOFOLLOW_FLAGS);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size <= 0 || st.size > CHECKPOINT_MAX_BYTES) return null;
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return null;
    if ((st.mode & 0o077) !== 0) return null;
    const raw = fs.readFileSync(fd, 'utf8');
    const cp = JSON.parse(raw);
    if (!cp || typeof cp !== 'object' || Array.isArray(cp)) return null;
    if (cp.v !== CHECKPOINT_VERSION) return null;
    if (!Number.isSafeInteger(cp.last_event_id) || cp.last_event_id < 0) return null;
    if (!HEX64.test(cp.last_event_hash)) return null;
    if (typeof cp.keyed !== 'boolean') return null;
    if (cp.schema_version !== SCHEMA_KEYED) return null;
    if (cp.schema_hash !== SCHEMA_HASH) return null;
    if (!HEX64.test(cp.view_digests_hash)) return null;
    if (!Number.isSafeInteger(cp.db_size) || cp.db_size <= 0) return null;
    if (!HEX64.test(cp.db_sha256)) return null;
    if (!HEX64.test(cp.hmac)) return null;
    if (!sameHex(checkpointMac(hmacKey, cp), cp.hmac)) return null;
    return cp;
  } catch {
    return null;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

export function readHeadFile(headFile) {
  let fd = null;
  try {
    fd = fs.openSync(headFile, READ_NOFOLLOW_FLAGS);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size <= 0 || st.size > CHECKPOINT_MAX_BYTES) return null;
    const h = JSON.parse(fs.readFileSync(fd, 'utf8'));
    if (!h || typeof h !== 'object' || Array.isArray(h)) return null;
    if (!Number.isSafeInteger(h.id) || h.id < 0 || !HEX64.test(h.hash)) return null;
    return h;
  } catch {
    return null;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

function writeCheckpointAtomic(keyDir, cp) {
  const cpFile = path.join(keyDir, CHECKPOINT_FILE);
  const tmp = path.join(keyDir, `${CHECKPOINT_FILE}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  let fd = null;
  try {
    fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    const data = Buffer.from(`${JSON.stringify(cp)}\n`, 'utf8');
    for (let off = 0; off < data.length;) {
      const written = fs.writeSync(fd, data, off, data.length - off, off);
      if (written <= 0) throw new Error('short write');
      off += written;
    }
    fs.fchmodSync(fd, 0o600);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, cpFile);
    let dfd = null;
    try {
      dfd = fs.openSync(keyDir, fs.constants.O_RDONLY);
      fs.fsyncSync(dfd);
    } catch { /* best-effort directory sync */ } finally {
      if (dfd !== null) try { fs.closeSync(dfd); } catch { /* ignore */ }
    }
    return true;
  } catch {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ }
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    return false;
  }
}

function removeCheckpoint(cpFile) {
  if (!cpFile) return;
  try { fs.unlinkSync(cpFile); } catch { /* absent */ }
}

function fastViewCommitment(db, headHash, prevHash) {
  const counts = VIEW_TABLES.map((t) => [t, db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n]);
  return sha256(JSON.stringify([prevHash ?? null, headHash, counts]));
}

function holdIndex() {
  const all = new Map();
  const paths = new Map();
  const byAsset = new Map();
  const drop = (k) => {
    const h = all.get(k);
    if (!h) return;
    all.delete(k);
    if (k.startsWith('path:')) paths.delete(k.slice('path:'.length));
    const keys = h.asset ? byAsset.get(h.asset) : null;
    keys?.delete(k);
    if (keys && !keys.size) byAsset.delete(h.asset);
  };
  const put = (k, h) => {
    drop(k);
    all.set(k, h);
    if (k.startsWith('path:')) paths.set(k.slice('path:'.length), h);
    if (h.asset) byAsset.set(h.asset, (byAsset.get(h.asset) ?? new Set()).add(k));
  };
  return { all, paths, byAsset, drop, put, clear() { all.clear(); paths.clear(); byAsset.clear(); } };
}

// The keys a hold event names: a release by asset clears every hold placed with that asset and the
const holdKeys = (p) => [p.asset ? `asset:${p.asset}` : null, p.path ? `path:${p.path}` : null, ...(p.paths ?? []).map((x) => `path:${x}`)].filter(Boolean);

// One hold event applied to the holds now.
function applyHold(ix, p, ev) {
  if (p.release) {
    for (const k of [...holdKeys(p), ...(p.asset ? ix.byAsset.get(p.asset) ?? [] : [])]) ix.drop(k);
    return;
  }
  for (const key of holdKeys(p)) {
    const old = ix.all.get(key);
    ix.put(key, { asset: p.asset ?? null, path: p.path ?? null, hold: mergeHolds(old ? old.hold : null, p.hold, { cap: false }), event: ev.id, actor: ev.actor });
  }
}

// Searchable words of a value: strings, and the strings inside lists and objects.
function words(v, out = []) {
  if (v === null || v === undefined) return out;
  if (typeof v === 'string') out.push(v);
  else if (typeof v === 'number' || typeof v === 'boolean') out.push(String(v));
  else if (Array.isArray(v)) v.forEach((x) => words(x, out));
  else if (typeof v === 'object') Object.values(v).forEach((x) => words(x, out));
  return out;
}

export function autoKey(p) {
  const basis = JSON.stringify([p.project, p.kind, p.title, p.body ?? '', p.media ?? [], p.made ?? {}, p.detail ?? {}, p.supersedes ?? null]);
  return `auto:${sha256(basis).slice(0, 20)}`;
}

// key: the HMAC key for the chain (new events are schema 2); without one, events are chained with
// SHA-256 (schema 1). keyDir: private key folder where the HMAC-signed startup checkpoint lives.
// verifyFull: bypass the authenticated startup checkpoint and run full DDL/chain/view checks.
// gives one; activityTotal: what the whole activity log holds.
export function openStore(file, {
  key = null, keyDir = null, verifyFull = false, expectedHead = undefined, requireHead = false,
  onHead = null, now = () => Date.now(), activityBytes, activityTotal,
} = {}) {
  const hmacKey = key ? crypto.createSecretKey(key) : null;
  let realKeyDir = null;
  if (hmacKey && typeof keyDir === 'string' && keyDir && file !== ':memory:') {
    try { realKeyDir = fs.realpathSync(keyDir); } catch { realKeyDir = path.resolve(keyDir); }
  }
  const cpFile = realKeyDir ? path.join(realKeyDir, CHECKPOINT_FILE) : null;

  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA cache_size = -64000');
  db.exec('PRAGMA synchronous = FULL');

  let fastCp = null;
  let verifiedDv = null;
  if (cpFile && hmacKey && !verifyFull) {
    const cp = readCheckpoint(cpFile, hmacKey);
    if (cp) {
      let headOk = true;
      if (expectedHead !== undefined) {
        headOk = expectedHead !== null && expectedHead.id === cp.last_event_id && expectedHead.hash === cp.last_event_hash;
      } else {
        const hf = path.join(realKeyDir, 'head.json');
        let hasHead = false;
        try { fs.lstatSync(hf); hasHead = true; } catch { hasHead = false; }
        if (hasHead) {
          const kept = readHeadFile(hf);
          headOk = kept !== null && kept.id === cp.last_event_id && kept.hash === cp.last_event_hash;
        } else if (requireHead && cp.last_event_id > 0) {
          headOk = false;
        }
      }
      if (headOk) {
        let inReadTx = false;
        try {
          const jm = db.prepare('PRAGMA journal_mode').get()?.journal_mode;
          if (jm === 'wal' && emptySidecar(`${file}-wal`) && emptySidecar(`${file}-journal`)) {
            db.exec('BEGIN DEFERRED');
            inReadTx = true;
            const dbHead = db.prepare('SELECT id, hash FROM events ORDER BY id DESC LIMIT 1').get() ?? { id: 0, hash: ZERO };
            const dv1 = db.prepare('PRAGMA data_version').get().data_version;
            let matched = false;
            if (dbHead.id === cp.last_event_id && dbHead.hash === cp.last_event_hash && emptySidecar(`${file}-wal`) && emptySidecar(`${file}-journal`)) {
              const hashed = hashDbFile(file, cp.db_size);
              if (hashed && sameHex(hashed.sha256, cp.db_sha256) && emptySidecar(`${file}-wal`) && emptySidecar(`${file}-journal`)) {
                matched = true;
              }
            }
            db.exec('COMMIT');
            inReadTx = false;
            // PRAGMA data_version only reflects concurrent external commits after COMMIT; check it now.
            if (matched) {
              const dvPost = db.prepare('PRAGMA data_version').get().data_version;
              if (dvPost === dv1 && emptySidecar(`${file}-wal`) && emptySidecar(`${file}-journal`)) {
                fastCp = cp;
                verifiedDv = dv1;
              }
            }
          }
        } catch {
          if (inReadTx) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } }
          fastCp = null;
          verifiedDv = null;
        }
      }
    }
  }

  let stale = false;
  if (!fastCp) {
    // Remove any stale or invalid checkpoint before full initialization so it can never validate a tampered DB.
    if (cpFile) removeCheckpoint(cpFile);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec(SCHEMA);
    syncTriggers(db);
    // Views an older cut0 made with other columns are made again, and filled from the log below.
    const hasCol = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
    const hasTable = (table) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
    const hadEvents = !!db.prepare('SELECT 1 FROM events LIMIT 1').get();
    const hadBranchStates = hasTable('branch_states');
    const hadPriorRoutes = hasTable('prior_routes');
    const hadBatches = hasTable('batches');
    try {
      db.exec(VIEWS);
      if (!hasCol('projects', 'last_worked') || !hasCol('exports', 'downloaded') || !hasCol('scenes', 'role') || !hasCol('scenes', 'line') || !hasCol('threads', 'kind') || !hasCol('batches', 'last_event') || (hadEvents && (!hadBranchStates || !hadPriorRoutes || !hadBatches))) {
        for (const t of VIEW_TABLES) db.exec(`DROP TABLE IF EXISTS ${t}`);
        db.exec(VIEWS);
        stale = true;
      }
      db.exec(VIEW_INDEXES);
    } catch {
      for (const t of VIEW_TABLES) db.exec(`DROP TABLE IF EXISTS ${t}`);
      db.exec(VIEWS);
      db.exec(VIEW_INDEXES);
      stale = true;
    }
    db.exec(JOBS);
    db.exec('BEGIN');
    try { migrateJobs(db); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    db.exec(JOB_INDEXES);
    db.exec(PREVIEW_QUEUE);
    db.exec(SEEN_TABLE);
    db.exec(CALLS);
    syncTriggers(db, CALLS);
    db.exec(CALLS_INDEXES);
  }

  const fastPath = fastCp !== null;
  let chainVerified = fastPath;
  let viewsVerified = fastPath;
  let checkpointBlocked = false;
  let cachedViewDigestsHash = fastCp ? fastCp.view_digests_hash : null;
  let cachedViewDigestsAt = fastCp ? fastCp.last_event_hash : null;
  let initialDataVersion = fastPath ? verifiedDv : null;
  let closed = false;

  const q = {
    head: db.prepare('SELECT id, hash FROM events ORDER BY id DESC LIMIT 1'),
    insertEvent: db.prepare(`INSERT INTO events (${COLS.join(', ')}, prev, hash) VALUES (${COLS.map(() => '?').join(', ')}, ?, ?)`),
    verifyRows: db.prepare(`SELECT ${COLS.join(', ')}, prev, hash FROM events WHERE id > ? ORDER BY id`),
    allEvents: db.prepare('SELECT id, time, kind, project, actor, actor_type, actor_tool, actor_version, run, ref, about_asset, about_in, about_out, derived_from, class, payload FROM events ORDER BY id'),
    project: db.prepare('SELECT * FROM projects WHERE id = ?'),
    asset: db.prepare('SELECT * FROM assets WHERE id = ?'),
    assetPath: db.prepare('SELECT * FROM asset_paths WHERE project = ? AND path = ?'),
    inProject: db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND asset = ? LIMIT 1'),
    pathsOf: db.prepare('SELECT path FROM asset_paths WHERE asset = ?'),
    assetsAt: db.prepare('SELECT DISTINCT asset FROM asset_paths WHERE path = ?'),
    assetPaths: db.prepare('SELECT project, path, reference FROM asset_paths WHERE asset = ? ORDER BY event'),
    assetPathsIn: db.prepare('SELECT project, path, reference FROM asset_paths WHERE asset = ? AND project = ? ORDER BY event'),
    claim: db.prepare('SELECT * FROM claims WHERE id = ?'),
    observation: db.prepare('SELECT * FROM observations WHERE id = ?'),
    run: db.prepare('SELECT * FROM runs WHERE id = ?'),
    postRow: db.prepare('SELECT * FROM posts WHERE id = ?'),
    postByKey: db.prepare('SELECT id FROM posts WHERE lane = ? AND key = ?'),
    mediaRows: db.prepare('SELECT n, data FROM media WHERE post = ? ORDER BY n'),
    answersOf: db.prepare('SELECT * FROM answers WHERE post = ? ORDER BY event'),
    commentsOf: db.prepare('SELECT * FROM comments WHERE post = ? ORDER BY event'),
    laneRow: db.prepare('SELECT * FROM lanes WHERE name = ?'),
    hold: db.prepare('SELECT * FROM holds WHERE key = ?'),
    token: db.prepare('SELECT * FROM tokens WHERE hash = ?'),
    job: db.prepare('SELECT * FROM jobs WHERE id = ?'),
    lastJob: db.prepare('SELECT max(coalesce(ended, started, created)) AS time FROM jobs WHERE project = ?'),
    projectAssetCounts: db.prepare('SELECT a.type, count(DISTINCT a.id) AS n FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? GROUP BY a.type'),
  };
  q.verifyRows.setReturnArrays(true);
  const prepApply = () => ({
    touchLane: db.prepare('INSERT INTO lanes (name, first_time, last_time) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET last_time = excluded.last_time'),
    touchProject: db.prepare('UPDATE projects SET last_worked = CASE WHEN last_worked IS NULL OR last_worked < ? THEN ? ELSE last_worked END WHERE id = ?'),
    project: db.prepare('INSERT OR IGNORE INTO projects (id, event, time, actor, title) VALUES (?, ?, ?, ?, ?)'),
    setting: db.prepare('INSERT OR REPLACE INTO settings (project, name, value, event) VALUES (?, ?, ?, ?)'),
    folder: db.prepare('INSERT OR IGNORE INTO folders (project, path, event, actor, reference) VALUES (?, ?, ?, ?, ?)'),
    asset: db.prepare("INSERT OR IGNORE INTO assets (id, event, time, type, data, media) VALUES (?, ?, ?, ?, ?, '{}')"),
    assetPath: db.prepare(`INSERT INTO asset_paths (project, path, asset, reference, event) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (project, path) DO UPDATE SET asset = excluded.asset, reference = excluded.reference, event = excluded.event`),
    assetMedia: db.prepare('UPDATE assets SET media = ? WHERE id = ?'),
    assetHash: db.prepare('UPDATE assets SET full_hash = ? WHERE id = ?'),
    run: db.prepare('INSERT INTO runs (id, event, time, project, extractor, tool, version, params, asset) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    observation: db.prepare(`INSERT INTO observations (id, event, time, project, run, extractor, asset, t_in, t_out, in_s, out_s, name, class, value, derived_from)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    claim: db.prepare(`INSERT INTO claims (id, event, time, project, author, actor_type, tool, version, subject, asset, t_in, t_out, in_s, out_s,
      predicate, value, confidence, basis, how, evidence, supersedes, class, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed')`),
    claimSupersede: db.prepare('UPDATE claims SET superseded_by = ? WHERE id = ?'),
    verdict: db.prepare('INSERT INTO verdicts (event, time, project, target, verdict, value, note) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    claimVerdict: db.prepare('UPDATE claims SET status = ?, verdict_event = ?, owner_value = ?, note = ? WHERE id = ?'),
    claimRejectOthers: db.prepare(`UPDATE claims SET status = 'rejected', verdict_event = ?, owner_value = NULL, note = ? WHERE project = ? AND subject = ?
      AND predicate = ? AND id <> ? AND superseded_by IS NULL`),
    ownerWords: db.prepare(`INSERT INTO owner_words (id, event, time, project, author, subject, asset, t_in, t_out, in_s, out_s, text, context, post, class)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    holdDelAsset: db.prepare('DELETE FROM holds WHERE asset = ?'),
    holdDelKey: db.prepare('DELETE FROM holds WHERE key = ?'),
    holdPut: db.prepare('INSERT OR REPLACE INTO holds (key, asset, path, hold, event, actor) VALUES (?, ?, ?, ?, ?, ?)'),
    exp: db.prepare('INSERT INTO exports (id, event, time, project, author, name, file, sha256, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    expDownload: db.prepare('UPDATE exports SET downloaded = coalesce(downloaded, ?) WHERE id = ?'),
    token: db.prepare('INSERT OR IGNORE INTO tokens (hash, lane, scopes, budget, event, time, actor, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    revokeHash: db.prepare('UPDATE tokens SET revoked = 1 WHERE hash = ?'),
    revokeLane: db.prepare('UPDATE tokens SET revoked = 1 WHERE lane = ?'),
    post: db.prepare('INSERT INTO posts (id, event, time, project, lane, kind, title, key, supersedes, superseded_by, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)'),
    media: db.prepare('INSERT OR REPLACE INTO media (post, n, data) VALUES (?, ?, ?)'),
    mediaGet: db.prepare('SELECT data FROM media WHERE post = ? AND n = ?'),
    postSupersede: db.prepare('UPDATE posts SET superseded_by = ? WHERE id = ?'),
    answer: db.prepare('INSERT INTO answers (event, post, time, author, data) VALUES (?, ?, ?, ?, ?)'),
    comment: db.prepare('INSERT INTO comments (event, post, time, author, data) VALUES (?, ?, ?, ?, ?)'),
    checkpoint: db.prepare('INSERT INTO checkpoints (event, lane, time, data) VALUES (?, ?, ?, ?)'),
    laneCheckpoint: db.prepare('UPDATE lanes SET checkpoint = ? WHERE name = ?'),
    laneCursor: db.prepare('UPDATE lanes SET cursor = ? WHERE name = ?'),
    fts: db.prepare('INSERT INTO search (text, ref, type, project, class, asset) VALUES (?, ?, ?, ?, ?, ?)'),
    moment: db.prepare('INSERT INTO moment_search (text, kind, ref, project, asset, in_s, out_s, post, n) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    assetGet: db.prepare('SELECT * FROM assets WHERE id = ?'),
    claimGet: db.prepare('SELECT * FROM claims WHERE id = ?'),
    holdGet: db.prepare('SELECT * FROM holds WHERE key = ?'),
  });
  let vq = prepApply();
  let head = q.head.get() ?? { id: 0, hash: ZERO };

  // Tokens, settings and holds as the log says, built from the events at open and kept up to date by
  // append(). Rows written into their view tables from outside change nothing here. passkey: whether
  // the owner has enrolled one (src/passkeys.mjs keeps the rest). at: counts the changes to tokens.
  const auth = { tokens: new Map(), settings: new Map(), holds: holdIndex(), passkey: false, at: 0 };
  const settingsCache = new Map();
  // heldOf's answers since the last event (head is a new object after each).
  const heldMemo = { at: null, of: new Map() };
  function authApply(ev) {
    if (!AUTH_KINDS.includes(ev.kind)) return;
    if (ev.kind === 'token' || ev.kind === 'revoke') auth.at++;
    if (ev.kind === 'passkey') { auth.passkey = true; return; }
    const p = JSON.parse(ev.payload);
    if (ev.kind === 'token') {
      if (!auth.tokens.has(p.hash)) auth.tokens.set(p.hash, { lane: p.lane, scopes: p.scopes, budget: p.budget ?? {}, event: ev.id, time: ev.time, actor: ev.actor, note: p.note ?? null, revoked: false, expires: p.expires ?? null, ...(p.classes ? { classes: p.classes } : {}), ...(Array.isArray(p.tools) ? { tools: p.tools } : {}) });
    } else if (ev.kind === 'revoke') {
      for (const [h, t] of auth.tokens) if (p.hash ? h === p.hash : t.lane === p.lane) { t.revoked = true; t.revokedAt ??= ev.time; }
    } else if (ev.kind === 'setting') {
      if (!auth.settings.has(ev.project)) auth.settings.set(ev.project, new Map());
      auth.settings.get(ev.project).set(p.name, p.value);
      settingsCache.delete(ev.project);
    } else applyHold(auth.holds, p, ev);
  }
  function loadAuth() {
    auth.at++;
    auth.tokens.clear();
    auth.settings.clear();
    settingsCache.clear();
    auth.holds.clear();
    auth.passkey = false;
    const kinds = AUTH_KINDS.map((k) => `'${k}'`).join(', ');
    for (const ev of db.prepare(`SELECT id, time, kind, project, actor, payload FROM events WHERE kind IN (${kinds}) ORDER BY id`).iterate()) authApply(ev);
  }
  loadAuth();

  // One write transaction. Inside another, it joins the outer one, so several writes commit or fail together.
  let depth = 0;
  let moved = false;
  function tx(fn) {
    if (depth) return fn();
    db.exec('BEGIN IMMEDIATE');
    depth++;
    try {
      const out = fn();
      db.exec('COMMIT');
      if (moved && onHead) onHead({ ...head });
      moved = false;
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      head = q.head.get() ?? { id: 0, hash: ZERO };
      moved = false;
      loadAuth();
      // The events that were rolled back were never written by the call.
      const seen = eventList();
      if (seen) for (let i = seen.length - 1; i >= 0; i--) if (seen[i].id > head.id) seen.splice(i, 1);
      throw e;
    } finally {
      depth--;
    }
  }

  const index = (text, ref, type, project, cls, asset) => {
    const t = String(text ?? '').trim();
    if (t) vq.fts.run(t.slice(0, 20000), ref, type, project ?? '', cls, asset ?? null);
  };
  // The rows of the owner's moment search an event adds (see moment-search.mjs).
  const momentIndex = (kind, p, ev, asset = ev.about_asset, inS = undefined, outS = undefined) => {
    if (inS === undefined) {
      inS = ev.about_in ? round6(eval2(ev.about_in)) : null;
      outS = ev.about_out ? round6(eval2(ev.about_out)) : null;
    }
    for (const r of momentRows(kind, p, { in_s: inS, out_s: outS })) {
      const t = cleanText(r.text);
      if (t) vq.moment.run(t, r.kind, ev.ref, ev.project ?? '', asset ?? null, r.in_s ?? null, r.out_s ?? null, r.post ?? null, Number.isInteger(r.n) ? r.n : null);
    }
  };
  const touchLane = (name, time) => vq.touchLane.run(name, time, time);

  // Apply one event to the views. Used live and by rebuild(), so both always agree.
  function apply(ev, lastWorked = null) {
    const p = JSON.parse(ev.payload);
    switch (ev.kind) {
      case 'project':
        vq.project.run(ev.project, ev.id, ev.time, ev.actor, p.title);
        break;
      case 'setting':
        vq.setting.run(ev.project, p.name, JSON.stringify(p.value), ev.id);
        break;
      case 'folder':
        vq.folder.run(ev.project, p.path, ev.id, ev.actor, p.reference ? 1 : 0);
        break;
      case 'asset':
        vq.asset.run(ev.ref, ev.id, ev.time, p.type, JSON.stringify(p.probe));
        break;
      case 'asset-path':
        vq.assetPath.run(ev.project, p.path, ev.ref, p.reference ? 1 : 0, ev.id);
        break;
      case 'asset-media': {
        const row = vq.assetGet.get(ev.ref);
        if (row) vq.assetMedia.run(JSON.stringify({ ...JSON.parse(row.media), ...p }), ev.ref);
        break;
      }
      case 'asset-hash':
        vq.assetHash.run(p.sha256, ev.ref);
        break;
      case 'run':
        vq.run.run(ev.ref, ev.id, ev.time, ev.project, ev.actor, ev.actor_tool, ev.actor_version, JSON.stringify(p.params ?? {}), ev.about_asset);
        break;
      case 'observation': {
        const inS = ev.about_in ? round6(eval2(ev.about_in)) : null;
        const outS = ev.about_out ? round6(eval2(ev.about_out)) : null;
        vq.observation.run(ev.ref, ev.id, ev.time, ev.project, ev.run, ev.actor, ev.about_asset, ev.about_in, ev.about_out, inS, outS,
          p.name, ev.class, JSON.stringify(p.value), ev.derived_from);
        if (p.text) index(p.text, ev.ref, 'observation', ev.project, ev.class, ev.about_asset);
        if (MOMENT_OBS.has(p.name)) momentIndex('observation', p, ev, ev.about_asset, inS, outS);
        break;
      }
      case 'claim': {
        const inS = ev.about_in ? round6(eval2(ev.about_in)) : null;
        const outS = ev.about_out ? round6(eval2(ev.about_out)) : null;
        vq.claim.run(ev.ref, ev.id, ev.time, ev.project, ev.actor,
          ev.actor_type, ev.actor_tool, ev.actor_version, p.subject, ev.about_asset, ev.about_in, ev.about_out, inS, outS, p.predicate, JSON.stringify(p.value), p.confidence,
          p.basis, p.how, JSON.stringify(p.evidence ?? []), p.supersedes, ev.class);
        if (p.supersedes) vq.claimSupersede.run(ev.ref, p.supersedes);
        const text = `${p.predicate.replace(/[._]/g, ' ')} ${words(p.value).join(' ')} ${p.how ?? ''}`;
        index(text, ev.ref, 'claim', ev.project, ev.class, ev.about_asset);
        momentIndex('claim', { text }, ev, ev.about_asset, inS, outS);
        break;
      }
      case 'verdict': {
        vq.verdict.run(ev.id, ev.time, ev.project, p.target, p.verdict, p.value === undefined ? null : JSON.stringify(p.value), p.note ?? null);
        const status = { accept: 'accepted', reject: 'rejected', edit: 'edited', pick: 'picked' }[p.verdict];
        vq.claimVerdict.run(status, ev.id, p.verdict === 'edit' ? JSON.stringify(p.value) : null, p.note ?? null, p.target);
        if (p.verdict === 'pick') {
          const t = vq.claimGet.get(p.target);
          // A pick is "this one, not the others": every other live claim on the same subject and predicate is set aside.
          vq.claimRejectOthers.run(ev.id, `not picked: the owner picked ${p.target}`, t.project, t.subject, t.predicate, t.id);
        }
        break;
      }
      case 'owner_words': {
        const inS = ev.about_in ? round6(eval2(ev.about_in)) : null;
        const outS = ev.about_out ? round6(eval2(ev.about_out)) : null;
        vq.ownerWords.run(ev.ref, ev.id, ev.time, ev.project, ev.actor, p.subject ?? null, ev.about_asset, ev.about_in, ev.about_out, inS, outS,
          p.text, p.context ?? null, p.post ?? null, ev.class);
        index(p.text, ev.ref, 'owner_words', ev.project, ev.class, ev.about_asset);
        momentIndex('owner_words', p, ev, ev.about_asset, inS, outS);
        break;
      }
      case 'hold': {
        if (p.release) {
          if (p.asset) vq.holdDelAsset.run(p.asset);
          for (const key of holdKeys(p)) vq.holdDelKey.run(key);
          break;
        }
        for (const key of holdKeys(p)) {
          const old = vq.holdGet.get(key);
          const merged = mergeHolds(old ? JSON.parse(old.hold) : null, p.hold, { cap: false });
          vq.holdPut.run(key, p.asset ?? null, p.path ?? null, JSON.stringify(merged), ev.id, ev.actor);
        }
        break;
      }
      case 'check':
        applyCheck(db, ev, p);
        break;
      case 'export':
        vq.exp.run(ev.ref, ev.id, ev.time, ev.project, ev.actor, p.name, p.file, p.sha256, JSON.stringify(p.info ?? {}));
        break;
      case 'export_download':
        vq.expDownload.run(ev.time, p.export ?? ev.ref);
        break;
      case 'token':
        vq.token.run(p.hash, p.lane, JSON.stringify(p.scopes), JSON.stringify(p.budget ?? {}), ev.id, ev.time, ev.actor, p.note ?? null);
        break;
      case 'revoke':
        if (p.hash) vq.revokeHash.run(p.hash);
        else vq.revokeLane.run(p.lane);
        break;
      case 'post': {
        const data = { body: p.body, made: p.made, detail: p.detail, ...(p.where ? { where: p.where } : {}) };
        vq.post.run(ev.ref, ev.id, ev.time, ev.project, p.lane, p.kind, p.title, p.key, p.supersedes ?? null, JSON.stringify(data));
        (p.media || []).forEach((m) => vq.media.run(ev.ref, m.n, JSON.stringify(m)));
        if (p.supersedes) vq.postSupersede.run(ev.ref, p.supersedes);
        touchLane(p.lane, ev.time);
        index(`${p.title}\n${p.body ?? ''}`, ev.ref, 'post', ev.project, ev.class, null);
        break;
      }
      case 'post-media': {
        const row = vq.mediaGet.get(ev.ref, p.n);
        const { n, ...rest } = p;
        vq.media.run(ev.ref, n, JSON.stringify({ ...(row ? JSON.parse(row.data) : { n }), ...rest }));
        break;
      }
      case 'answer':
        vq.answer.run(ev.id, ev.ref, ev.time, ev.actor, ev.payload);
        break;
      case 'comment': {
        vq.comment.run(ev.id, ev.ref, ev.time, ev.actor, ev.payload);
        const m = Number.isInteger(p.media) ? vq.mediaGet.get(ev.ref, p.media) : null;
        momentIndex('comment', { ...p, post: ev.ref }, { ...ev, ref: `e${ev.id}` }, m ? JSON.parse(m.data).asset ?? null : null);
        break;
      }
      case 'checkpoint':
        vq.checkpoint.run(ev.id, ev.actor, ev.time, ev.payload);
        touchLane(ev.actor, ev.time);
        vq.laneCheckpoint.run(ev.id, ev.actor);
        if (Number.isInteger(p.cursor)) vq.laneCursor.run(p.cursor, ev.actor);
        break;
      default:
        applyGraph({ db, index }, ev, p);
        applyLevels(db, ev, p);
        applyRoles(db, ev, p);
        applyScenes(db, ev, p);
        applyBatches(db, ev, p);
        break;
    }
    if (ev.project && ev.kind !== 'project') {
      if (lastWorked) {
        const cur = lastWorked.get(ev.project);
        if (!cur || cur < ev.time) lastWorked.set(ev.project, ev.time);
      } else {
        vq.touchProject.run(ev.time, ev.time, ev.project);
      }
    }
  }

  // Append one event and apply it. `env` names the actor and what the event is about. A lane's or a
  // relay's event is held to relays.mjs: never replacing what the owner set, never loosening a
  // standing no or a check; one that would is refused and not written.
  let relays = null;
  function append(env, kind, payload) {
    if (env.type === 'agent' && !depth) return tx(() => append(env, kind, payload));
    const watch = env.type === 'agent' ? (relays ??= relayGuard(store)).before(env, kind, payload) : null;
    const id = head.id + 1;
    const time = env.time ?? new Date().toISOString();
    const ref = typeof env.ref === 'function' ? env.ref(id) : env.ref ?? null;
    let body = payload;
    // An owner event carries its proof: how the owner's board sent it ("session"), with the challenge
    // it answered (see ownerBegin), or null when it was written without one.
    if (env.type === 'owner') body = { ...payload, owner: { proof: env.proof ?? null } };
    const row = {
      id, time, schema: key ? SCHEMA_KEYED : SCHEMA_VERSION, kind, project: env.project ?? null, actor: env.actor, actor_type: env.type,
      actor_tool: env.tool ?? null, actor_version: env.version ?? null, run: env.run ?? null, ref,
      about_asset: env.about?.asset ?? null, about_in: env.about?.in ?? null, about_out: env.about?.out ?? null,
      derived_from: JSON.stringify(env.derived ?? []), class: env.class ?? 'D', payload: JSON.stringify(body),
    };
    const hash = eventHash(head.hash, row, hmacKey);
    q.insertEvent.run(...COLS.map((c) => row[c]), head.hash, hash);
    head = { id, hash };
    moved = true;
    apply(row);
    authApply(row);
    eventList()?.push({ id, ref, kind, class: row.class, supersedes: typeof payload?.supersedes === 'string' ? payload.supersedes : null });
    if (watch) relays.after(watch);
    return { id, time, ref };
  }

  function needProject(id) {
    checkProjectId(id);
    const row = q.project.get(id);
    if (!row) {
      const known = db.prepare('SELECT id FROM projects ORDER BY id').all().map((r) => r.id);
      throw new Refusal({ field: 'project', fix: `project "${id}" does not exist. ${known.length ? `Projects: ${known.join(', ')}.` : 'There are no projects yet: create one first.'}` }, 404);
    }
    return row;
  }
  const settingOf = (project, name) => auth.settings.get(project)?.get(name);
  const settingsOf = (project) => {
    let cached = settingsCache.get(project);
    if (!cached) {
      cached = Object.fromEntries([...(auth.settings.get(project) ?? new Map())].sort(([a], [b]) => a.localeCompare(b)));
      settingsCache.set(project, cached);
    }
    return { ...cached };
  };

  // ---------- reading ----------

  function assetOut(row) {
    if (!row) return null;
    return { id: row.id, type: row.type, time: row.time, ...JSON.parse(row.data), media: JSON.parse(row.media), full_hash: row.full_hash };
  }
  const range = (r) => (r.asset ? { asset: r.asset, in: r.t_in, out: r.t_out, in_s: r.in_s, out_s: r.out_s } : null);
  function claimOut(row) {
    if (!row) return null;
    return {
      id: row.id, time: row.time, project: row.project, author: row.author, actor_type: row.actor_type, tool: row.tool, version: row.version,
      subject: row.subject, about: range(row), predicate: row.predicate, value: json(row.value), confidence: row.confidence,
      basis: row.basis, how: row.how, evidence: json(row.evidence), supersedes: row.supersedes, superseded_by: row.superseded_by,
      class: row.class, status: row.status, ...(row.owner_value !== null ? { owner_value: json(row.owner_value) } : {}),
      ...(row.note ? { note: row.note } : {}),
    };
  }
  function observationOut(row, { full = true } = {}) {
    if (!row) return null;
    const out = {
      id: row.id, time: row.time, project: row.project, run: row.run, extractor: row.extractor, about: range(row),
      name: row.name, class: row.class, derived_from: json(row.derived_from),
    };
    if (full) out.value = json(row.value);
    return out;
  }
  function wordsOut(row) {
    return { id: row.id, time: row.time, project: row.project, author: row.author, subject: row.subject, about: range(row), text: row.text, context: row.context, post: row.post, class: row.class };
  }

  // The value that counts on a subject, for each predicate: the owner's newest edit, accept or pick,
  // else the newest live proposal. Rejected and superseded claims never count. Agents cannot change the first.
  function currentOf(claims) {
    const by = new Map();
    for (const c of claims) {
      if (c.status === 'rejected' || c.superseded_by) continue;
      const owner = ['accepted', 'edited', 'picked'].includes(c.status);
      const rank = owner ? 2 : 1;
      const cur = by.get(c.predicate);
      if (!cur || rank > cur.rank || (rank === cur.rank && Number(c.id.slice(1)) > Number(cur.c.id.slice(1)))) by.set(c.predicate, { rank, c });
    }
    const out = {};
    for (const [pred, { c }] of [...by].sort(([a], [b]) => a.localeCompare(b))) {
      out[pred] = { value: c.owner_value !== undefined ? c.owner_value : c.value, claim: c.id, author: c.author, status: c.status };
    }
    return out;
  }

  function voice(id, time, author, data) {
    const { request, owner, ...rest } = JSON.parse(data);
    const out = { id, time, author, ...rest };
    if (author === 'owner') {
      if (!request?.sec_fetch_site || !request?.sec_fetch_mode) out.unverified = true;
      out.proof = owner?.proof ? owner.proof.type : 'none';
    }
    if (author === 'relayed') out.relayed = true;
    return out;
  }
  const answerOut = (row) => voice(row.event, row.time, row.author, row.data);

  function getPost(id) {
    if (typeof id !== 'string') return null;
    const row = q.postRow.get(id);
    if (!row) return null;
    const data = JSON.parse(row.data);
    const answers = q.answersOf.all(id).map(answerOut);
    const comments = q.commentsOf.all(id).map(answerOut);
    const older = [];
    for (let s = row.supersedes; s; s = q.postRow.get(s)?.supersedes) older.push(s);
    return {
      id: row.id, event: row.event, time: row.time, project: row.project, lane: row.lane, kind: row.kind, title: row.title,
      body: data.body, made: data.made, detail: data.detail, where: data.where ?? null, key: row.key,
      media: q.mediaRows.all(id).map((m) => ({ ...JSON.parse(m.data), n: m.n })),
      supersedes: row.supersedes, superseded_by: row.superseded_by, older,
      // A relayed answer stays open for the owner to confirm or correct; only the owner's own answer closes it.
      status: answers.some((a) => a.author === 'owner') ? 'answered' : answers.length ? 'relayed' : 'open',
      ...(answers.length && !answers.some((a) => a.author === 'owner') ? { confirm: 'relayed, confirm or correct' } : {}),
      answers, answer: answers.length ? answers[answers.length - 1] : null, comments,
    };
  }

  function jobOut(row) {
    if (!row) return null;
    return {
      id: row.id, project: row.project, ref: row.ref, kind: row.kind, status: row.status, after: JSON.parse(row.after),
      progress: row.progress, attempts: row.attempts, error: row.error, note: row.note, data: JSON.parse(row.data),
      created: row.created, started: row.started, ended: row.ended, resource: row.resource, tier: row.tier, waiting: row.waiting,
    };
  }

  // Check every event's hash against the one before it. Returns the first event that does not match.
  // Unkeyed (schema 1) events may only come before the first keyed one. With incremental, only the
  // events after the last check are read.
  let verified = fastCp ? { id: fastCp.last_event_id, hash: fastCp.last_event_hash, keyed: fastCp.keyed } : { id: 0, hash: ZERO, keyed: false };
  function verifyChain({ incremental = false } = {}) {
    const dvStart = incremental ? initialDataVersion : db.prepare('PRAGMA data_version').get().data_version;
    let { id: n, hash: prev, keyed } = incremental ? verified : { id: 0, hash: ZERO, keyed: false };
    for (const row of q.verifyRows.iterate(n)) {
      n++;
      const rowId = row[0];
      const schema = row[2];
      const rowPrev = row[17];
      const rowHash = row[18];
      if (schema >= SCHEMA_KEYED) keyed = true;
      else if (keyed) {
        chainVerified = false;
        viewsVerified = false;
        return { ok: false, events: n, bad: rowId, why: 'an unkeyed event after keyed ones' };
      }
      if (rowPrev !== prev || rowId !== n) {
        chainVerified = false;
        viewsVerified = false;
        return { ok: false, events: n, bad: rowId };
      }
      row.length = 17;
      const text = `${prev}\n${JSON.stringify(row)}`;
      const want = schema >= SCHEMA_KEYED ? (hmacKey ? crypto.createHmac('sha256', hmacKey).update(text).digest('hex') : null) : sha256(text);
      if (want !== rowHash) {
        chainVerified = false;
        viewsVerified = false;
        return { ok: false, events: n, bad: rowId };
      }
      prev = rowHash;
    }
    verified = { id: n, hash: prev, keyed };
    if (!incremental) {
      chainVerified = true;
      initialDataVersion = dvStart;
    }
    return { ok: true, events: n, head: prev, keyed };
  }

  // ---------- the owner's events: begin, then finish ----------
  //
  // Each owner action is built first, without writing: the events exactly as they will be stored
  // (actor, time, project, ref, about, class, payload). Begin returns them with a challenge:
  //   challenge = SHA-256("cut0.owner.v1" \n head \n nonce \n canonicalJSON([SHA-256(canonicalJSON(event)), ...]))
  // over the log head and a random nonce, single use, valid for 5 minutes. Finish takes the challenge
  // and the events back, checks they are the ones it was issued for, and only then appends them,
  // each with its proof: "session" (the board's per-launch session). A passkey assertion over the
  // same challenge fits the same place.
  const pending = challengeStore({ ttlMs: CHALLENGE_TTL_MS, now });
  const hold404 = (asset) => { if (typeof asset !== 'string' || !q.asset.get(asset)) throw new Refusal({ field: 'asset', fix: `no asset ${JSON.stringify(asset)}.` }, 404); };
  function wordsDraft(env, input, request) {
    const project = input?.project;
    needProject(project);
    const w = validateOwnerWords(input || {});
    let s = null;
    if (input.about !== undefined) {
      const getAsset = (id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null);
      s = parseSubject(input.about, { project, getAsset, getScene: (val, f) => store.sceneFor(project, val, f) }, 'about');
    }
    const payload = { ...w, ...(s ? { subject: s.subject } : {}), ...(env.type === 'owner' ? { request: requestMeta(request) } : {}) };
    if (env.relayed_by) payload.relayed_by = env.relayed_by;
    return { kind: 'owner_words', project, ref_prefix: 'w', about: s?.about ?? null, class: w.class, payload };
  }
  const own = {
    verdict(input, request) {
      const v = validateVerdict(input || {});
      const row = q.claim.get(v.target);
      if (!row) throw new Refusal({ field: 'target', fix: `claim ${v.target} does not exist.` }, 404);
      if (v.verdict === 'edit' && row.predicate === 'scene.role') v.value = checkSceneRole(v.value, 'value');
      if (v.verdict === 'edit' && row.predicate === 'scene.line') v.value = checkSceneLine(v.value, 'value');
      return { kind: 'verdict', project: row.project, ref: v.target, about: row.asset ? { asset: row.asset, in: row.t_in, out: row.t_out } : null, class: row.class === 'D' ? 'D' : row.class, payload: { ...v, request: requestMeta(request) } };
    },
    words: (input, request) => wordsDraft(OWNER, input, request),
    setting(input, request) {
      needProject(input?.project);
      const s = validateSetting(input || {});
      const clash = (earlier = []) => {
        const set = { ...settingsOf(input.project) };
        for (const e of earlier) if (e.kind === 'setting' && e.project === input.project) set[e.payload.name] = e.payload.value;
        const fix = settingsClash({ ...set, [s.name]: s.value }, input.project, s.name);
        if (fix) throw new Refusal({ field: 'value', fix }, 409);
      };
      clash();
      return { kind: 'setting', project: input.project, ref: null, about: null, class: 'D', payload: { ...s, request: requestMeta(request) }, check: clash };
    },
    answer(input, request) {
      const post = getPost(input?.post);
      const a = validateAnswer(input || {}, post);
      return { kind: 'answer', project: post.project, ref: post.id, about: null, class: 'D', payload: { ...a, request: requestMeta(request) } };
    },
    // The owner confirms an answer a lane relayed from chat: the owner's own answer, with the same words.
    confirm(input, request) {
      if (typeof input?.post !== 'string' || !/^p\d+$/.test(input.post)) {
        throw new Refusal({ field: 'post', fix: 'post is the id of a post on the board, e.g. "p12".' }, 422);
      }
      const post = getPost(input.post);
      if (!post) throw new Refusal({ field: 'post', fix: `post ${JSON.stringify(input.post)} does not exist.` }, 404);
      const r = post.answers.find((x) => x.id === input.event && x.author === 'relayed');
      if (!r) throw new Refusal({ field: 'event', fix: `event ${JSON.stringify(input.event)} is not a relayed answer on ${post.id}.` }, 404);
      const a = validateAnswer({ post: post.id, option: r.option, yes: r.yes, text: r.text }, post);
      return { kind: 'answer', project: post.project, ref: post.id, about: null, class: 'D', payload: { ...a, confirms: r.id, request: requestMeta(request) } };
    },
    comment(input, request) {
      const post = getPost(input?.post);
      const c = validateComment(input || {}, post);
      delete c.source;
      return { kind: 'comment', project: post.project, ref: post.id, about: null, class: 'D', payload: { ...c, request: requestMeta(request) } };
    },
    hold(input, request) {
      hold404(input?.asset);
      const hold = checkHold(input.hold, 'hold', { now: store.holdOf(input.asset, null), owner: true });
      return { kind: 'hold', project: input.project ?? null, ref: null, about: { asset: input.asset }, class: 'N', payload: { asset: input.asset, path: null, hold, request: requestMeta(request) } };
    },
    release(input, request) {
      const { asset = null, path = null, project = null } = input ?? {};
      if (!asset && !path) throw new Refusal({ field: 'asset', fix: 'give the asset id (or the file path) whose hold the owner releases.' });
      const only = (x) => q.assetsAt.all(x).every((r) => r.asset === asset);
      const paths = asset ? [...new Set(store.assetPaths(asset).map((x) => x.path))].filter((x) => auth.holds.paths.has(x) && only(x)) : [];
      return { kind: 'hold', project, ref: null, about: asset ? { asset } : null, class: 'N', payload: { asset, path, ...(paths.length ? { paths } : {}), release: true, request: requestMeta(request) } };
    },
    // Story records in the owner's voice: a pick, a no, a rule and the rest (graph.mjs), how a
    // guide's step went, and a link from a record or range to a concept.
    // A check: a measurable rule from a precedent (see learning.mjs). Only the owner writes one.
    check(input, request) {
      const { project, ...rest } = input ?? {};
      needProject(project);
      return { kind: 'check', project, ref_prefix: 'q', about: null, class: 'D', payload: { ...checkDraft(db, project, rest), request: requestMeta(request) } };
    },
    precedent(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.precedentDraft(OWNER, project, rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    practice(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.practiceDraft(OWNER, project, rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    link(input, request) {
      const { project = null, ...rest } = input ?? {};
      const d = store.linkDraft(OWNER, project, rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    version_state(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.versionStateDraft(OWNER, project, rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    // A connector on or off for one folder, or full text for one session. A folder's name comes
    // from a path on this Mac, so that event is class N.
    connector(input, request) {
      const c = validateConnector(input || {});
      if (c.project) needProject(c.project);
      return { kind: 'connector', project: c.project ?? null, ref: null, about: null, class: c.folder !== undefined ? 'N' : 'D', payload: { ...c, request: requestMeta(request) } };
    },
    // Identities, outlets, where a work sits, lifts and overrides, arcs, series, setups, payoffs,
    // references and platform facts (levels.mjs).
    ...Object.fromEntries(Object.entries(OWNER_LEVEL_OPS).map(([op, kind]) => [op, (input, request) => {
      const d = store.levelDraft(OWNER, kind, input ?? {});
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    }])),
    // One agent role merged into another (roles.mjs).
    role_merge(input, request) {
      const d = store.roleMergeDraft(input ?? {});
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
  };
  const external = new Set();
  // The event as it is signed: what will be stored, without its id and chain hashes.
  const signedForm = (d) => ({
    kind: d.kind, actor: 'owner', time: d.time, project: d.project ?? null, ref: d.ref ?? null,
    ...(d.ref_prefix ? { ref_prefix: d.ref_prefix } : {}), about: d.about ?? null, class: d.class, payload: d.payload,
  });
  // Once a passkey is enrolled, every owner event carries an assertion from one. The one exception
  // is a passkey's own registration, which src/passkeys.mjs allows only with a ticket or a recovery code.
  const passkeyOnly = () => new Refusal({ field: 'assertion', code: 'passkey-required', fix: 'a passkey is enrolled: owner events need its signature, and the session alone is refused.' }, 401);
  function writeOwner(drafts, proofFor = () => null) {
    return tx(() => drafts.map((d, i) => {
      const proof = proofFor(i);
      if (auth.passkey && proof?.type !== 'passkey' && !(d.kind === 'passkey' && proof?.type === 'registration') && !SESSION_KINDS.includes(d.kind)) throw passkeyOnly();
      d.check?.(drafts.slice(0, i));
      return append({
        ...OWNER, time: d.time, project: d.project ?? null, ref: d.ref_prefix ? (id) => `${d.ref_prefix}${id}` : d.ref ?? null,
        about: d.about ?? undefined, class: d.class, proof,
      }, d.kind, d.payload);
    }));
  }
  const draftsOf = (op, input, request) => {
    if (!Object.hasOwn(own, op)) throw new Refusal({ field: 'op', fix: `op is one of ${Object.keys(own).join(', ')}.` });
    const built = own[op](input, request);
    const time = new Date().toISOString();
    return (Array.isArray(built) ? built : [built]).map((d) => ({ ...d, time }));
  };
  const draftOf = (op, input, request) => draftsOf(op, input, request)[0];

  const store = {
    db,
    fastPath,
    get verifiedKeyed() { return verified.keyed; },
    getPost,
    needProject,
    settingOf,
    settingsOf,
    hasHolds: () => auth.holds.all.size > 0,
    hasPasskey: () => auth.passkey,
    verifyChain,
    head: () => ({ ...head }),

    // ---------- projects and folders ----------

    createProject(env, { id, title } = {}) {
      checkProjectId(id, 'id');
      if (title !== undefined && !isStr(title)) throw new Refusal({ field: 'title', fix: 'title is a short name for the project.' });
      return tx(() => {
        if (q.project.get(id)) return { project: store.getProject(id), created: false };
        append({ ...env, project: id, ref: id }, 'project', { title: title ?? id });
        return { project: store.getProject(id), created: true };
      });
    },
    getProject(id) {
      const row = q.project.get(id);
      if (!row) return null;
      const counts = Object.fromEntries(q.projectAssetCounts.all(id).map((r) => [r.type, r.n]));
      const times = [row.last_worked, store.activity?.lastProjectTime?.(id) ?? null, q.lastJob.get(id)?.time ?? null].filter(Boolean);
      const last_worked = times.length ? times.reduce((a, b) => (a > b ? a : b)) : null;
      return { id: row.id, title: row.title, actor: row.actor, time: row.time, last_worked, assets: counts, settings: settingsOf(id) };
    },
    listProjects() { return db.prepare('SELECT id FROM projects ORDER BY event').all().map((r) => store.getProject(r.id)); },

    addFolder(env, project, { path, reference = false }) {
      needProject(project);
      return tx(() => {
        const seen = db.prepare('SELECT 1 FROM folders WHERE project = ? AND path = ?').get(project, path);
        if (!seen) append({ ...env, project, class: 'N' }, 'folder', { path, reference: !!reference });
        return { added: !seen };
      });
    },
    folders(project) {
      return db.prepare('SELECT path, reference FROM folders WHERE project = ? ORDER BY event').all(project).map((f) => ({ path: f.path, reference: !!f.reference }));
    },
    allFolders() { return db.prepare('SELECT DISTINCT path FROM folders').all().map((r) => r.path); },

    // ---------- assets ----------

    // A probed file: the asset (by content id, class D) and where it lives in this project (class N).
    recordAsset(env, project, { id, path, reference = false, type, probe }) {
      needProject(project);
      return tx(() => {
        const created = !q.asset.get(id);
        if (created) append({ ...env, project, ref: id, class: 'D' }, 'asset', { type, probe });
        const at = q.assetPath.get(project, path);
        const moved = !at || at.asset !== id || !!at.reference !== !!reference;
        if (moved) append({ ...env, project, ref: id, class: 'N', about: { asset: id } }, 'asset-path', { path, reference: !!reference });
        return { asset: assetOut(q.asset.get(id)), created, added: moved };
      });
    },
    assetMedia(env, id, update) {
      if (!q.asset.get(id)) throw new Refusal({ field: 'asset', fix: `no asset ${id}.` }, 404);
      return tx(() => append({ ...env, ref: id, class: 'N', about: { asset: id } }, 'asset-media', update));
    },
    assetHash(env, id, sha) { return tx(() => append({ ...env, ref: id, class: 'D', about: { asset: id } }, 'asset-hash', { sha256: sha })); },
    getAsset(id) { return assetOut(q.asset.get(id)); },
    inProject(project, id) { return !!q.inProject.get(project, id); },
    assetPaths(id, project) {
      return (project ? q.assetPathsIn.all(id, project) : q.assetPaths.all(id)).map((r) => ({ project: r.project, path: r.path, reference: !!r.reference }));
    },
    assetFirstPaths(project) {
      const map = new Map();
      for (const r of db.prepare('SELECT asset, path FROM asset_paths WHERE project = ? ORDER BY event').all(project)) {
        if (!map.has(r.asset)) map.set(r.asset, r.path);
      }
      return map;
    },
    listAssets(project, { type, reference } = {}) {
      const where = ['p.project = ?'];
      const args = [project];
      if (type) { where.push('a.type = ?'); args.push(type); }
      if (reference !== undefined) { where.push('p.reference = ?'); args.push(reference ? 1 : 0); }
      return db.prepare(`SELECT a.*, min(p.event) AS first FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE ${where.join(' AND ')}
        GROUP BY a.id ORDER BY first`).all(...args).map(assetOut);
    },
    allPaths() {
      return [
        ...db.prepare('SELECT path FROM asset_paths').all().map((r) => r.path),
        ...db.prepare('SELECT DISTINCT path FROM folders').all().map((r) => r.path),
      ];
    },

    // ---------- holds, keyed by the file (content id and real path), never by post ----------

    hold(env, { asset = null, path = null, hold, project = null }) {
      return tx(() => {
        const at = path ? q.assetsAt.all(path).map((r) => r.asset) : [];
        const targets = at.length ? new Set(asset ? [asset, ...at] : at) : new Set([asset]);
        for (const a of targets) checkRanges(store.holdOf(a, path), hold);
        return append({ ...env, project, class: 'N', about: asset ? { asset } : undefined }, 'hold', { asset, path, hold });
      });
    },
    ownerRelease(input, request) { return writeOwner([draftOf('release', input, request)])[0]; },
    ownerHold(input, request) { return writeOwner([draftOf('hold', input, request)])[0]; },
    // The hold on a file now, as the log says: true, a list of ranges, or null. It merges the holds
    holdOf(asset, path) {
      const { all, paths, byAsset } = auth.holds;
      if (!all.size) return null;
      let h = null;
      if (asset) for (const k of byAsset.get(asset) ?? []) h = mergeHolds(h, all.get(k).hold, { cap: false });
      if (paths.size) {
        const at = asset ? q.pathsOf.all(asset).map((r) => r.path) : [];
        for (const p of path ? [path, ...at] : at) {
          const v = paths.get(p);
          if (v && !(asset && v.asset === asset)) h = mergeHolds(h, v.hold, { cap: false });
        }
      }
      if (!asset && path && Array.isArray(h) && h.length > HOLD_RANGES) {
        const v = paths.get(path);
        const owners = new Set([v?.asset, ...q.assetsAt.all(path).map((r) => r.asset)].filter(Boolean));
        if (owners.size === 1) {
          const [only] = owners;
          for (const k of byAsset.get(only) ?? []) h = mergeHolds(h, all.get(k).hold, { cap: false });
        }
      }
      return capHold(h);
    },
    heldOf(asset) {
      if (heldMemo.at !== head) { heldMemo.at = head; heldMemo.of.clear(); }
      if (!heldMemo.of.has(asset)) {
        const h = store.holdOf(asset, null);
        if (Array.isArray(h)) { h.forEach((r) => Object.freeze(r)); Object.freeze(h); }
        heldMemo.of.set(asset, h);
      }
      return heldMemo.of.get(asset);
    },

    // The owner's events, in two steps. ops: [{ op, ...input }], 1 to 50 of them.
    ownerBegin(ops, request) {
      const list = Array.isArray(ops) ? ops : [ops];
      if (list.length < 1 || list.length > 50) throw new Refusal({ field: 'ops', fix: 'send 1 to 50 owner actions in ops.' });
      const time = new Date().toISOString();
      const drafts = list.flatMap((o, i) => {
        if (!o || typeof o !== 'object') throw new Refusal({ field: `ops[${i}]`, fix: 'each action is an object with op, e.g. {"op": "verdict", "target": "c12", "verdict": "accept"}.' });
        const { op, ...input } = o;
        return draftsOf(op, input, request).map((d) => ({ ...d, time, about: d.about ? plain(d.about) : null, payload: plain(d.payload) }));
      });
      const events = drafts.map(signedForm);
      const hashes = events.map(signedHash);
      const nonce = b64u(crypto.randomBytes(16));
      const challenge = ownerChallenge({ head: head.hash, nonce, hashes });
      const key = pending.issue({ challenge, head: head.hash, nonce, hashes, drafts });
      return { challenge: key, head: head.hash, events, hashes, expires_in_s: CHALLENGE_TTL_MS / 1000 };
    },
    ownerFinish({ challenge, events } = {}, proof = { type: 'session' }) {
      let entry;
      try { entry = pending.take(typeof challenge === 'string' ? challenge : ''); } catch (e) {
        throw new Refusal({ field: 'challenge', fix: `${e.message}: begin again.` }, 401);
      }
      const same = Array.isArray(events) && events.length === entry.hashes.length && events.every((e, i) => { try { return signedHash(e) === entry.hashes[i]; } catch { return false; } });
      if (!same || !ownerChallenge({ head: entry.head, nonce: entry.nonce, hashes: entry.hashes }).equals(entry.challenge)) {
        throw new Refusal({ field: 'events', fix: 'the events differ from the ones this challenge was issued for: begin again.' }, 409);
      }
      // A passkey proof checks its assertion against this challenge before anything is written.
      const signed = proof.verify ? proof.verify(entry) : {};
      return writeOwner(entry.drafts, (i) => ({ type: proof.type, v: 1, head: entry.head, nonce: entry.nonce, batch: entry.hashes, index: i, ...signed }));
    },
    // An owner action defined outside the store (src/passkeys.mjs): build(input, request) returns
    // its event as a draft. The store's own ops cannot be replaced.
    ownerOp(name, build) {
      if (Object.hasOwn(own, name) && !external.has(name)) throw new Error(`owner op ${name} is the store's own`);
      external.add(name);
      own[name] = build;
    },
    // A passkey registered through the owner's session: its proof is the registration itself.
    ownerPasskey(payload, proof) {
      if (proof?.type !== 'registration') throw new Refusal({ field: 'proof', fix: 'a passkey is registered with its registration as proof.' }, 401);
      return writeOwner([{ kind: 'passkey', project: null, ref: null, about: null, class: 'N', time: new Date().toISOString(), payload: plain(payload) }], () => proof)[0];
    },

    // ---------- extractor runs and observations ----------

    startRun(env, project, { asset = null, params = {} } = {}) {
      return tx(() => append({ ...env, project, ref: (id) => `r${id}`, about: asset ? { asset } : undefined, class: 'D' }, 'run', { params })).ref;
    },
    // Observations from one run, in one transaction. Each: { name, value, about?, text?, class?, derived? }.
    observe(runId, items) {
      const run = q.run.get(runId);
      if (!run) throw new Error(`no run ${runId}`);
      const env = { actor: run.extractor, type: 'extractor', tool: run.tool, version: run.version, project: run.project, run: runId };
      return tx(() => items.map((o) => append({
        ...env, ref: (id) => `o${id}`, about: o.about ?? (run.asset ? { asset: run.asset } : undefined),
        class: o.class ?? 'D', derived: o.derived ?? [],
      }, 'observation', { name: o.name, value: o.value, ...(o.text ? { text: o.text } : {}) }).ref));
    },
    getObservation(id) { return observationOut(q.observation.get(id)); },
    getRun(id) {
      const r = q.run.get(id);
      return r ? { id: r.id, time: r.time, project: r.project, extractor: r.extractor, tool: r.tool, version: r.version, params: json(r.params), asset: r.asset } : null;
    },
    // The newest run's observations for each name on an asset (older runs stay in the log).
    listObservations({ project, asset, name, prefix, run, overlap, latest = true, full = false, limit = 5000 } = {}) {
      const where = [];
      const args = [];
      if (project) { where.push('o.project = ?'); args.push(project); }
      if (asset) { where.push('o.asset = ?'); args.push(asset); }
      if (name) { where.push('o.name = ?'); args.push(name); }
      if (prefix) { where.push('o.name LIKE ?'); args.push(`${prefix}%`); }
      if (run) { where.push('o.run = ?'); args.push(run); }
      if (overlap) { where.push('o.in_s < ? AND o.out_s > ?'); args.push(overlap[1], overlap[0]); }
      if (latest) {
        where.push(`CAST(substr(o.run, 2) AS INTEGER) = (SELECT max(CAST(substr(o2.run, 2) AS INTEGER)) FROM observations o2
          WHERE o2.project = o.project AND o2.asset IS o.asset AND o2.name = o.name)`);
        for (const [name, of] of Object.entries(LATEST_WITH)) where.push(`(o.name <> '${name}' OR CAST(substr(o.run, 2) AS INTEGER) = (SELECT max(CAST(substr(o3.run, 2) AS INTEGER))
          FROM observations o3 WHERE o3.project = o.project AND o3.asset IS o.asset AND o3.name = '${of}'))`);
      }
      const rows = db.prepare(`SELECT o.* FROM observations o ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY o.asset, o.in_s, o.event LIMIT ?`)
        .all(...args, limit);
      return rows.map((r) => observationOut(r, { full }));
    },

    // ---------- claims ----------

    // Claims from one agent or extractor, in one transaction. Returns their ids.
    propose(env, project, list) {
      needProject(project);
      if (!Array.isArray(list) || list.length === 0) throw new Refusal({ field: 'claims', fix: 'claims is a list of one or more claims.' });
      if (list.length > 500) throw new Refusal({ field: 'claims', fix: `send at most 500 claims at once; this had ${list.length}.` });
      const getAsset = (id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null);
      const getScene = (val, f) => store.sceneFor(project, val, f);
      const clean = list.map((c, i) => {
        const v = validateClaim(c, i);
        const s = parseSubject(v.subject, { project, getAsset, getScene }, `claims[${i}].subject`);
        if (v.predicate === 'scene.role') {
          if (!s.scene || s.scene === 'film') {
            throw new Refusal({ field: `claims[${i}].subject`, fix: 'scene.role claims apply to a scene inside the film: use "cut0://scene/<project>/<scene>" or {"scene": "<id or key>"}.' });
          }
          v.value = checkSceneRole(v.value, `claims[${i}].value`);
        }
        if (v.predicate === 'scene.line') {
          if (!s.scene || s.scene === 'film') {
            throw new Refusal({ field: `claims[${i}].subject`, fix: 'scene.line claims apply to a scene inside the film: use "cut0://scene/<project>/<scene>" or {"scene": "<id or key>"}.' });
          }
          v.value = checkSceneLine(v.value, `claims[${i}].value`);
        }
        if (v.supersedes) {
          const old = q.claim.get(v.supersedes);
          const fix = (why) => new Refusal({ field: `claims[${i}].supersedes`, fix: why });
          if (!old || old.project !== project) throw fix(`claim ${v.supersedes} does not exist in project ${project}.`);
          if (old.author !== env.actor) throw fix(`claim ${v.supersedes} is ${old.author}'s; you supersede only your own claims. To disagree, propose a new claim with it as evidence.`);
          if (old.superseded_by) throw fix(`claim ${v.supersedes} is already superseded by ${old.superseded_by}: supersede that one.`);
          if (old.status !== 'proposed') throw fix(`the owner has given a verdict on ${v.supersedes} (${old.status}); it cannot be superseded. Propose a new claim with it as evidence.`);
        }
        return { ...v, subject: s.subject, about: s.about };
      });
      return tx(() => clean.map((c) => append({ ...env, project, ref: (id) => `c${id}`, about: c.about ?? undefined, class: c.class, derived: c.evidence }, 'claim', {
        subject: c.subject, predicate: c.predicate, value: c.value, confidence: c.confidence, basis: c.basis, how: c.how,
        evidence: c.evidence, supersedes: c.supersedes,
      }).ref));
    },
    getClaim(id) { return claimOut(q.claim.get(id)); },
    listClaims({ project, subject, asset, predicate, status, author, live = true, overlap, limit = 2000 } = {}) {
      const where = [];
      const args = [];
      if (project) { where.push('project = ?'); args.push(project); }
      if (subject) { where.push('subject = ?'); args.push(subject); }
      if (asset) { where.push('asset = ?'); args.push(asset); }
      if (predicate) { where.push('predicate = ?'); args.push(predicate); }
      if (status) { where.push('status = ?'); args.push(status); }
      if (author) { where.push('author = ?'); args.push(author); }
      if (live) where.push('superseded_by IS NULL');
      if (overlap) { where.push('((in_s < ? AND out_s > ?) OR (asset IS NOT NULL AND in_s IS NULL))'); args.push(overlap[1], overlap[0]); }
      return db.prepare(`SELECT * FROM claims ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY event LIMIT ?`).all(...args, limit).map(claimOut);
    },
    currentValues(project, subject, { classes } = {}) { return currentOf(store.listClaims({ project, subject, live: false }).filter((c) => !classes || classes.includes(c.class))); },
    verdictsOn(id) {
      return db.prepare('SELECT * FROM verdicts WHERE target = ? ORDER BY event').all(id)
        .map((v) => ({ event: v.event, time: v.time, verdict: v.verdict, ...(v.value !== null ? { value: json(v.value) } : {}), ...(v.note ? { note: v.note } : {}) }));
    },

    // ---------- the owner's own records (owner routes in the daemon only) ----------

    ownerVerdict(input, request) { return writeOwner([draftOf('verdict', input, request)])[0]; },
    ownerWords(input, request) { return writeOwner([draftOf('words', input, request)])[0]; },
    words(env, input, request) {
      if (env.type === 'owner') return store.ownerWords(input, request);
      const d = wordsDraft(env, input, request);
      return tx(() => append({ actor: env.actor, type: env.type, project: d.project, ref: (id) => `w${id}`, about: d.about ?? undefined, class: d.class }, 'owner_words', d.payload));
    },
    ownerSetting(input, request) { return writeOwner([draftOf('setting', input, request)])[0]; },
    listOwnerWords({ project, overlap, asset, limit = 500 } = {}) {
      const where = [];
      const args = [];
      if (project) { where.push('project = ?'); args.push(project); }
      if (asset) { where.push('asset = ?'); args.push(asset); }
      if (overlap) { where.push('in_s < ? AND out_s > ?'); args.push(overlap[1], overlap[0]); }
      return db.prepare(`SELECT * FROM owner_words ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY event LIMIT ?`).all(...args, limit).map(wordsOut);
    },

    // ---------- exports ----------

    recordExport(env, project, { name, file, sha256: sha, info }) {
      needProject(project);
      return tx(() => append({ ...env, project, ref: (id) => `x${id}` }, 'export', { name, file, sha256: sha, info }));
    },
    recordExportDownload(env, id) {
      return tx(() => {
        const r = db.prepare('SELECT id, project, downloaded FROM exports WHERE id = ?').get(id);
        if (!r) throw new Refusal({ field: 'export', fix: `no export ${JSON.stringify(id)}.` }, 404);
        if (r.downloaded) return { id: r.id, downloaded: r.downloaded, recorded: false };
        const ev = append({ ...env, project: r.project, ref: r.id, class: 'D' }, 'export_download', { export: r.id });
        return { id: r.id, downloaded: ev.time, recorded: true };
      });
    },
    listExports(project) {
      return db.prepare('SELECT * FROM exports WHERE project = ? ORDER BY event').all(project)
        .map((r) => ({ id: r.id, time: r.time, author: r.author, name: r.name, file: r.file, sha256: r.sha256, ...JSON.parse(r.data), downloaded: r.downloaded ?? null }));
    },
    getExport(id) {
      const r = db.prepare('SELECT * FROM exports WHERE id = ?').get(id);
      return r ? { id: r.id, time: r.time, project: r.project, author: r.author, name: r.name, file: r.file, sha256: r.sha256, ...JSON.parse(r.data), downloaded: r.downloaded ?? null } : null;
    },

    // ---------- tokens: only the hash is stored ----------

    mintToken(env, { lane, scopes, budget = {}, note = null, expires = null, classes = null, tools = null }) {
      checkLane(lane);
      if (expires !== null && !Number.isFinite(Date.parse(expires))) throw new Error('expires is an ISO time');
      if (expires !== null && [].concat(scopes).includes('tokens')) throw new Error('a token that expires has no tokens scope');
      if (classes !== null && !(Array.isArray(classes) && classes.every((c) => ['D', 'P'].includes(c)))) throw new Error('classes is a list of D and P');
      if (tools !== null && !(Array.isArray(tools) && tools.length && tools.every((t) => typeof t === 'string' && /^[a-z_]{1,64}$/.test(t)))) throw new Error('tools is a non-empty list of tool names');
      const raw = `cut0_${crypto.randomBytes(24).toString('base64url')}`;
      const hash = sha256(raw);
      // One live token per lane: a new one revokes the lane's old ones.
      tx(() => {
        if ([...auth.tokens.values()].some((t) => t.lane === lane && !t.revoked)) append({ ...env, class: 'N', ref: lane }, 'revoke', { lane, replaced: true });
        append({ ...env, class: 'N', ref: lane }, 'token', { hash, lane, scopes, budget, note, ...(expires ? { expires } : {}), ...(classes ? { classes } : {}), ...(tools ? { tools } : {}) });
      });
      return { token: raw, lane, scopes, budget, ...(expires ? { expires } : {}), ...(classes ? { classes } : {}), ...(tools ? { tools: [...tools] } : {}) };
    },
    tokenFor(raw) {
      if (typeof raw !== 'string' || !raw.startsWith('cut0_')) return null;
      const t = auth.tokens.get(sha256(raw));
      if (!t || t.revoked || (t.expires && Date.now() >= Date.parse(t.expires))) return null;
      return { lane: t.lane, scopes: [...t.scopes], budget: { ...t.budget }, event: t.event, ...(t.classes ? { classes: [...t.classes] } : {}), ...(t.tools ? { tools: [...t.tools] } : {}) };
    },
    revokeTokens(env, { lane, token }) {
      return tx(() => append({ ...env, class: 'N', ref: lane ?? null }, 'revoke', token ? { hash: sha256(token) } : { lane: checkLane(lane) }));
    },
    tokens() { return [...auth.tokens.values()].sort((a, b) => a.event - b.event).map((t) => ({ lane: t.lane, scopes: [...t.scopes], budget: { ...t.budget }, time: t.time, revoked: t.revoked, revokedAt: t.revokedAt ?? null, note: t.note, expires: t.expires, by: t.actor, ...(t.classes ? { classes: [...t.classes] } : {}), ...(t.tools ? { tools: [...t.tools] } : {}) })); },
    tokensAt() { return auth.at; },
    // How many events of these kinds an actor wrote since a time (for budgets).
    countSince(actor, kinds, since) {
      return db.prepare(`SELECT count(*) AS n FROM events WHERE actor = ? AND kind IN (${kinds.map(() => '?').join(', ')}) AND time >= ?`).get(actor, ...kinds, since).n;
    },

    // ---------- posts (the review board) ----------

    // Agent operation: post. Returns the first post when the lane's key was seen before. The post
    // itself is class D; each media item's file location is a separate class N event.
    addPost(env, p, files = []) {
      const lane = env.actor;
      needProject(p.project);
      const key = p.key ?? autoKey(p);
      return tx(() => {
        const seen = q.postByKey.get(lane, key);
        if (seen) return { post: getPost(seen.id), duplicate: true };
        if (p.supersedes) {
          const target = q.postRow.get(p.supersedes);
          if (!target) throw new Refusal({ field: 'supersedes', fix: `post ${p.supersedes} does not exist: give the id your earlier post's reply returned.` });
          if (target.lane !== lane) throw new Refusal({ field: 'supersedes', fix: `post ${p.supersedes} belongs to lane ${target.lane}; a lane supersedes only its own posts.` }, 403);
          if (target.superseded_by) throw new Refusal({ field: 'supersedes', fix: `post ${p.supersedes} is already superseded by ${target.superseded_by}: supersede ${target.superseded_by} instead.` });
        }
        const payload = {
          lane, kind: p.kind, title: p.title, body: p.body ?? '', media: p.media ?? [],
          made: p.made ?? {}, detail: p.detail ?? {}, key,
        };
        if (p.supersedes) payload.supersedes = p.supersedes;
        if (p.where) payload.where = p.where;
        const ev = append({ ...env, project: p.project, ref: (id) => `p${id}` }, 'post', payload);
        files.forEach((f) => append({ ...DAEMON, project: p.project, ref: ev.ref, class: 'N', about: f.asset ? { asset: f.asset } : undefined }, 'post-media', f));
        return { post: getPost(ev.ref), duplicate: false };
      });
    },

    checkpoint(env, cp = {}) {
      const problems = [];
      const str = (k) => cp[k] === undefined || typeof cp[k] === 'string' || problems.push({ field: k, fix: `${k} must be text.` });
      const list = (k) => cp[k] === undefined || (Array.isArray(cp[k]) && cp[k].every((x) => typeof x === 'string')) || problems.push({ field: k, fix: `${k} must be a list of strings.` });
      str('done'); str('next'); list('open_questions'); list('files');
      if (cp.cursor !== undefined && !(Number.isInteger(cp.cursor) && cp.cursor >= 0)) problems.push({ field: 'cursor', fix: 'cursor must be the "next" number from your last inbox read.' });
      if (problems.length) throw new Refusal(problems);
      const payload = { done: cp.done ?? '', next: cp.next ?? '', open_questions: cp.open_questions ?? [], files: cp.files ?? [] };
      if (cp.cursor !== undefined) payload.cursor = cp.cursor;
      return tx(() => append(env, 'checkpoint', payload));
    },

    postMediaUpdate(postId, n, info) {
      const post = q.postRow.get(postId);
      if (!post || !db.prepare('SELECT 1 FROM media WHERE post = ? AND n = ?').get(postId, n)) throw new Refusal({ field: 'media', fix: `no media ${n} on post ${postId}.` });
      return tx(() => append({ ...DAEMON, project: post.project, ref: postId, class: 'N' }, 'post-media', { ...info, n }));
    },

    ownerAnswer(input, request) { return writeOwner([draftOf('answer', input, request)])[0]; },
    ownerConfirm(input, request) { return writeOwner([draftOf('confirm', input, request)])[0]; },
    ownerComment(input, request) { return writeOwner([draftOf('comment', input, request)])[0]; },
    // The owner's chat words, verbatim, recorded by a lane with the relay scope. Authored relayed, never owner.
    relay(lane, input) {
      const post = getPost(input?.post);
      const r = validateRelay(input || {}, post);
      return tx(() => append({ actor: 'relayed', type: 'agent', project: post.project, ref: post.id }, 'answer', { ...r, relayed_by: lane }));
    },

    listPosts({ project, lane, kind, all = false } = {}) {
      const where = [];
      const args = [];
      if (project) { where.push('project = ?'); args.push(project); }
      if (lane) { where.push('lane = ?'); args.push(lane); }
      if (kind) { where.push('kind = ?'); args.push(kind); }
      if (!all) where.push('superseded_by IS NULL');
      return db.prepare(`SELECT id FROM posts ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY event`).all(...args).map((r) => getPost(r.id));
    },
    queue(project) {
      return db.prepare(`SELECT id FROM posts WHERE kind = 'decision' AND superseded_by IS NULL ${project ? 'AND project = ?' : ''}
        AND NOT EXISTS (SELECT 1 FROM answers WHERE answers.post = posts.id AND answers.author = 'owner') ORDER BY event`).all(...(project ? [project] : [])).map((r) => getPost(r.id));
    },

    // The owner's answers and comments on a lane's posts, and the owner's verdicts on its claims, after a cursor.
    inbox(lane, after = 0, limit = 100) {
      const rows = db.prepare(`WITH mine AS (SELECT id, json_extract(data, '$.option.decision') AS answers FROM branches WHERE author = ?),
        asked AS (SELECT id FROM decisions WHERE author = ? UNION SELECT answers FROM mine WHERE answers IS NOT NULL
          UNION SELECT o.decision FROM options o WHERE json_extract(o.data, '$.branch') IN (SELECT id FROM mine)),
        ruled AS (SELECT p.id FROM precedents p WHERE p.decision IN (SELECT id FROM asked)
          OR EXISTS (SELECT 1 FROM json_each(p.data, '$.branches') j WHERE j.value IN (SELECT id FROM mine)))
        SELECT e.* FROM events e WHERE e.id > ? AND (
          (e.kind IN ('answer', 'comment') AND e.actor IN (${OWNER_VOICES.map(() => '?').join(', ')}) AND e.ref IN (SELECT id FROM posts WHERE lane = ?))
          OR (e.kind = 'verdict' AND e.ref IN (SELECT id FROM claims WHERE author = ?))
          OR (e.kind = 'precedent' AND (e.ref IN (SELECT id FROM ruled)
            OR EXISTS (SELECT 1 FROM json_each(e.payload, '$.supersedes') s WHERE s.value IN (SELECT id FROM ruled))))
          OR (e.kind = 'lift' AND json_extract(e.payload, '$.proposal') IN (SELECT id FROM level_records WHERE kind = 'lift_proposal' AND author = ?)))
        ORDER BY e.id LIMIT ?`).all(lane, lane, after, ...OWNER_VOICES, lane, lane, lane, limit + 1);
      const more = rows.length > limit;
      const items = rows.slice(0, limit).map((r) => {
        const { id, ...v } = voice(r.id, r.time, r.actor, r.payload);
        if (r.kind === 'precedent') {
          return { event: id, type: 'precedent', project: r.project, precedent: r.ref, class: r.class, ...v };
        }
        if (r.kind === 'lift') {
          // The owner's answer to this lane's lift proposal: lifted to a level, or declined.
          const { declined, from: _f, ...rest } = v;
          return { event: id, type: 'lift', project: r.project, outcome: declined ? 'declined' : 'lifted', ...rest };
        }
        const target = r.kind === 'verdict' ? q.claim.get(r.ref) : q.postRow.get(r.ref);
        const about = r.kind === 'verdict' ? { claim: r.ref, predicate: target?.predicate, subject: target?.subject } : { post: r.ref, post_title: target?.title, post_kind: target?.kind };
        return { event: id, type: r.kind, project: r.project, ...about, ...v };
      });
      return { lane, after, next: items.length ? items[items.length - 1].event : after, more, items };
    },
    lane(name) { return q.laneRow.get(name) ?? null; },
    lastCheckpoint(lane) {
      const row = db.prepare('SELECT * FROM checkpoints WHERE lane = ? ORDER BY event DESC LIMIT 1').get(lane);
      return row ? { event: row.event, time: row.time, ...JSON.parse(row.data) } : null;
    },
    pendingPostMedia() {
      return db.prepare('SELECT post, n, data FROM media').all()
        .map((r) => ({ post: r.post, ...JSON.parse(r.data), n: r.n }))
        .filter((m) => m.status === 'pending' || m.poster_status === 'pending');
    },
    allMediaPaths() {
      return db.prepare('SELECT data FROM media').all().flatMap((r) => {
        const d = JSON.parse(r.data);
        return [d.path, d.source, d.serve, d.poster].filter((x) => typeof x === 'string');
      });
    },

    // ---------- search (FTS5) ----------

    // Words in claims, observation labels and text, owner words, posts and story records. Each word
    // must appear, and the last may be a prefix; with any, a record needs only one of the words (or
    // the start of a longer one). Returns { ref, type, class, project, asset, score } best first.
    search({ text, project, types, classes = ['D'], limit = 50, any = false, reasons = false } = {}) {
      const from = reasons ? 'reason_search' : 'search';
      const terms = String(text ?? '').match(/[\p{L}\p{N}_]+/gu) ?? [];
      if (!terms.length) return [];
      const stem = (t) => t.replace(/(?:ings?|ed|es|s|ly)$/, '');
      const match = any
        ? [...new Set(terms.slice(0, 64).map((t) => t.toLowerCase()))].flatMap((t) => (t.length >= 5 && stem(t).length >= 4 ? [`"${t}"`, `"${stem(t)}"*`] : [`"${t}"`])).join(' OR ')
        : terms.slice(0, 12).map((t, i, a) => `"${t}"${i === a.length - 1 && t.length >= 3 ? '*' : ''}`).join(' ');
      const where = [`${from} MATCH ?`];
      const args = [match];
      // Records of no project (concepts) are found from every project.
      if (project) { where.push("(project = ? OR project = '')"); args.push(project); }
      if (types?.length) { where.push(`type IN (${types.map(() => '?').join(', ')})`); args.push(...types); }
      where.push(`class IN (${classes.map(() => '?').join(', ')})`);
      args.push(...classes);
      return db.prepare(`SELECT ref, type, class, project, asset, bm25(${from}) AS score FROM ${from} WHERE ${where.join(' AND ')} ORDER BY score LIMIT ?`)
        .all(...args, limit);
    },

    // ---------- jobs (worker bookkeeping, not events) ----------

    enqueueJob({ project = null, ref = null, kind, after = [], data = {} }) {
      const live = kind === 'post-media' && Number.isInteger(data?.n)
        ? db.prepare("SELECT id FROM jobs WHERE kind = ? AND ref IS ? AND project IS ? AND json_extract(data, '$.n') = ? AND status IN ('queued', 'running')").get(kind, ref, project, data.n)
        : db.prepare("SELECT id FROM jobs WHERE kind = ? AND ref IS ? AND project IS ? AND status IN ('queued', 'running')").get(kind, ref, project);
      if (live) return jobOut(q.job.get(live.id));
      return tx(() => {
        const deps = [...new Set(after.filter((x) => Number.isInteger(x)))];
        const open = deps.filter((id) => !FINISHED.has(q.job.get(id)?.status ?? 'done'));
        const [resource, tier] = planOf(kind);
        const r = db.prepare('INSERT INTO jobs (project, ref, kind, status, after, data, created, resource, tier, waiting) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(project, ref, kind, 'queued', JSON.stringify(deps), JSON.stringify(data), new Date().toISOString(), resource, tier, open.length);
        const id = Number(r.lastInsertRowid);
        const dep = db.prepare('INSERT OR IGNORE INTO job_deps (job, dep) VALUES (?, ?)');
        for (const d of open) dep.run(id, d);
        return jobOut(q.job.get(id));
      });
    },
    // The next job for one of these resources: nothing it waits on unfinished; board media and
    // proxies first (no analysis starts while one is queued or running, though a light job
    // may); then by tier and age.
    nextJob(resources = RESOURCES) {
      const media = db.prepare("SELECT 1 FROM jobs WHERE status IN ('queued', 'running') AND tier < ? LIMIT 1").get(FIRST_ANALYSIS_TIER);
      const top = media ? FIRST_ANALYSIS_TIER - 1 : 1e9;
      const pick = db.prepare("SELECT * FROM jobs WHERE status = 'queued' AND resource = ? AND waiting = 0 AND tier <= ? ORDER BY tier, id LIMIT 1");
      let best = null;
      for (const r of resources) {
        const row = pick.get(r, UNGATED.has(r) ? 1e9 : top);
        if (row && (!best || row.tier < best.tier || (row.tier === best.tier && row.id < best.id))) best = row;
      }
      return jobOut(best);
    },
    startJob(id) {
      db.prepare("UPDATE jobs SET status = 'running', started = ?, attempts = attempts + 1, progress = 0 WHERE id = ?").run(new Date().toISOString(), id);
      return jobOut(q.job.get(id));
    },
    jobProgress(id, progress, note) {
      db.prepare('UPDATE jobs SET progress = ?, note = coalesce(?, note) WHERE id = ?').run(Math.max(0, Math.min(1, progress)), note ?? null, id);
    },
    finishJob(id, status, { error = null, note = null, data } = {}) {
      const row = q.job.get(id);
      const merged = data ? JSON.stringify({ ...JSON.parse(row.data), ...data }) : row.data;
      return tx(() => {
        db.prepare('UPDATE jobs SET status = ?, ended = ?, error = ?, note = coalesce(?, note), progress = ?, data = ? WHERE id = ?')
          .run(status, new Date().toISOString(), error, note, status === 'done' ? 1 : row.progress, merged, id);
        // The jobs that waited on this one wait on one fewer.
        if (FINISHED.has(status)) {
          db.prepare('UPDATE jobs SET waiting = waiting - 1 WHERE id IN (SELECT job FROM job_deps WHERE dep = ?)').run(id);
          db.prepare('DELETE FROM job_deps WHERE dep = ?').run(id);
        }
        return jobOut(q.job.get(id));
      });
    },
    // A failed job queued again in place, so the failure is no longer counted.
    retryJob(id, note) {
      return db.prepare(`UPDATE jobs SET status = 'queued', error = NULL, note = ?, progress = 0, attempts = 0, started = NULL, ended = NULL, waiting = 0
        WHERE id = ? AND status = 'failed'`).run(note ?? null, id).changes === 1;
    },
    // Make a queued job wait on another one too, while that one is unfinished.
    waitOn(job, dep) {
      if (job === dep || FINISHED.has(q.job.get(dep)?.status ?? 'done') || q.job.get(job)?.status !== 'queued') return false;
      if (!db.prepare('INSERT OR IGNORE INTO job_deps (job, dep) VALUES (?, ?)').run(job, dep).changes) return false;
      db.prepare('UPDATE jobs SET waiting = waiting + 1 WHERE id = ?').run(job);
      return true;
    },
    requeueRunning() {
      return db.prepare("UPDATE jobs SET status = 'queued', note = 'restarted after the daemon stopped' WHERE status = 'running'").run().changes;
    },
    getJob(id) { return jobOut(q.job.get(id)); },
    jobFor(kind, ref, project) {
      return jobOut(db.prepare('SELECT * FROM jobs WHERE kind = ? AND ref IS ? AND project IS ? ORDER BY id DESC LIMIT 1').get(kind, ref, project ?? null));
    },
    listJobs({ project, ref, status, limit = 500 } = {}) {
      const where = [];
      const args = [];
      if (project) { where.push('project = ?'); args.push(project); }
      if (ref) { where.push('ref = ?'); args.push(ref); }
      if (status) { where.push('status = ?'); args.push(status); }
      return db.prepare(`SELECT * FROM jobs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`).all(...args, limit).map(jobOut);
    },
    jobSummary(project) {
      const rows = db.prepare(`SELECT kind, status, count(*) AS n FROM jobs ${project ? 'WHERE project = ?' : ''} GROUP BY kind, status`).all(...(project ? [project] : []));
      const byStatus = {};
      const byKind = {};
      for (const r of rows) {
        byStatus[r.status] = (byStatus[r.status] ?? 0) + r.n;
        (byKind[r.kind] ??= {})[r.status] = r.n;
      }
      const running = db.prepare(`SELECT * FROM jobs WHERE status = 'running' ${project ? 'AND project = ?' : ''}`).all(...(project ? [project] : [])).map(jobOut);
      const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
      const finished = (byStatus.done ?? 0) + (byStatus.failed ?? 0) + (byStatus.skipped ?? 0);
      return { total, finished, by_status: byStatus, by_kind: byKind, running: running.map((j) => ({ id: j.id, kind: j.kind, ref: j.ref, progress: j.progress, note: j.note })), idle: total === finished };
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

    // ---------- views and the log ----------

    snapshot() {
      const out = {};
      for (const t of VIEW_TABLES) out[t] = t === 'search' ? db.prepare('SELECT * FROM search ORDER BY ref, type, text').all() : t === 'moment_search' ? db.prepare('SELECT * FROM moment_search ORDER BY ref, kind, in_s, text').all() : db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all();
      return JSON.parse(JSON.stringify(out));
    },
    // Drop every view, create them again and replay the whole log into them.
    rebuild() {
      tx(() => {
        for (const t of VIEW_TABLES) db.exec(`DROP TABLE IF EXISTS ${t}`);
        db.exec(VIEWS);
        vq = prepApply();
        const lastWorked = new Map();
        for (const ev of q.allEvents.iterate()) apply(ev, lastWorked);
        for (const [id, time] of lastWorked) vq.touchProject.run(time, time, id);
        db.exec(VIEW_INDEXES);
      });
      viewsVerified = true;
    },
    // An order-free digest of each view table: its row count and a sum of row hashes.
    viewDigests() {
      const out = {};
      for (const t of VIEW_TABLES) {
        let sum = 0n;
        let n = 0;
        const stmt = db.prepare(`SELECT * FROM ${t}`);
        stmt.setReturnArrays(true);
        for (const row of stmt.iterate()) {
          const buf = crypto.hash('sha256', JSON.stringify(row), 'buffer');
          const v = (buf.readBigUInt64BE(0) << 56n) | (buf.readBigUInt64BE(8) >> 8n);
          sum = (sum + v) & ROW_SUM;
          n++;
        }
        out[t] = `${n}:${sum.toString(16)}`;
      }
      return out;
    },
    // Rebuild every view from the log and say which tables differed from what they held.
    rebuildViews() {
      const before = store.viewDigests();
      store.rebuild();
      const after = store.viewDigests();
      cachedViewDigestsHash = sha256(JSON.stringify(VIEW_TABLES.map((t) => [t, after[t]])));
      cachedViewDigestsAt = head.hash;
      return { changed: VIEW_TABLES.filter((t) => before[t] !== after[t]) };
    },
    invalidateCheckpoint() {
      checkpointBlocked = true;
      chainVerified = false;
      viewsVerified = false;
      removeCheckpoint(cpFile);
    },
    // Flush WAL and write an HMAC-signed startup checkpoint while open, only if verified clean.
    writeCheckpoint() {
      if (closed || !hmacKey || !realKeyDir || !cpFile || file === ':memory:' || !chainVerified || !viewsVerified || checkpointBlocked) {
        return { ok: false };
      }
      const dv1 = db.prepare('PRAGMA data_version').get().data_version;
      if (initialDataVersion === null || dv1 !== initialDataVersion) {
        removeCheckpoint(cpFile);
        return { ok: false };
      }
      const dbHead = q.head.get() ?? { id: 0, hash: ZERO };
      if (dbHead.id !== head.id || dbHead.hash !== head.hash) return { ok: false };
      const wc = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      if (!wc || wc.busy !== 0) {
        removeCheckpoint(cpFile);
        return { ok: false };
      }
      if (!emptySidecar(`${file}-wal`) || !emptySidecar(`${file}-journal`)) {
        removeCheckpoint(cpFile);
        return { ok: false };
      }
      const viewHash = cachedViewDigestsAt === head.hash && cachedViewDigestsHash
        ? cachedViewDigestsHash
        : fastViewCommitment(db, head.hash, cachedViewDigestsHash);
      const hashed = hashDbFile(file);
      const dv2 = db.prepare('PRAGMA data_version').get().data_version;
      if (!hashed || dv2 !== initialDataVersion || !emptySidecar(`${file}-wal`) || !emptySidecar(`${file}-journal`)) {
        removeCheckpoint(cpFile);
        return { ok: false };
      }
      const keyedNow = verified.keyed || (head.id > verified.id && !!hmacKey);
      const payload = {
        v: CHECKPOINT_VERSION,
        last_event_id: head.id,
        last_event_hash: head.hash,
        keyed: keyedNow,
        schema_version: SCHEMA_KEYED,
        schema_hash: SCHEMA_HASH,
        view_digests_hash: viewHash,
        db_size: hashed.size,
        db_sha256: hashed.sha256,
      };
      payload.hmac = checkpointMac(hmacKey, payload);
      const ok = writeCheckpointAtomic(realKeyDir, payload);
      if (ok) {
        cachedViewDigestsHash = viewHash;
        cachedViewDigestsAt = head.hash;
      }
      return ok ? { ok: true, file: cpFile, head: { ...head } } : { ok: false };
    },
    events(after = 0, limit = 1000) { return db.prepare('SELECT * FROM events WHERE id > ? ORDER BY id LIMIT ?').all(after, limit); },

    // Run several writes as one: all of them land, or none.
    atomic(fn) { return tx(fn); },
    close() {
      if (closed) return;
      let cpPayload = null;
      let preCloseStat = null;
      const eligible = !!hmacKey && !!realKeyDir && !!cpFile && file !== ':memory:' && chainVerified && viewsVerified && !checkpointBlocked;
      if (eligible) {
        try {
          const dv1 = db.prepare('PRAGMA data_version').get().data_version;
          const dbHead = q.head.get() ?? { id: 0, hash: ZERO };
          if (initialDataVersion !== null && dv1 === initialDataVersion && dbHead.id === head.id && dbHead.hash === head.hash) {
            const wc = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
            if (wc && wc.busy === 0 && emptySidecar(`${file}-wal`) && emptySidecar(`${file}-journal`)) {
              const viewHash = cachedViewDigestsAt === head.hash && cachedViewDigestsHash
                ? cachedViewDigestsHash
                : fastViewCommitment(db, head.hash, cachedViewDigestsHash);
              const hashed = hashDbFile(file);
              const dv2 = db.prepare('PRAGMA data_version').get().data_version;
              if (hashed && dv2 === initialDataVersion && emptySidecar(`${file}-wal`) && emptySidecar(`${file}-journal`)) {
                const keyedNow = verified.keyed || (head.id > verified.id && !!hmacKey);
                const payload = {
                  v: CHECKPOINT_VERSION,
                  last_event_id: head.id,
                  last_event_hash: head.hash,
                  keyed: keyedNow,
                  schema_version: SCHEMA_KEYED,
                  schema_hash: SCHEMA_HASH,
                  view_digests_hash: viewHash,
                  db_size: hashed.size,
                  db_sha256: hashed.sha256,
                };
                payload.hmac = checkpointMac(hmacKey, payload);
                cpPayload = payload;
                preCloseStat = hashed;
              }
            }
          }
        } catch {
          cpPayload = null;
          preCloseStat = null;
        }
      }
      closed = true;
      db.close();
      if (cpPayload && preCloseStat) {
        let postStat = null;
        try { postStat = fs.lstatSync(file); } catch { postStat = null; }
        const unchanged = postStat && postStat.isFile()
          && postStat.size === preCloseStat.size
          && postStat.mtimeMs === preCloseStat.mtimeMs
          && postStat.ino === preCloseStat.ino
          && postStat.dev === preCloseStat.dev;
        if (unchanged && emptySidecar(`${file}-wal`) && emptySidecar(`${file}-journal`)) {
          if (!writeCheckpointAtomic(realKeyDir, cpPayload)) removeCheckpoint(cpFile);
        } else {
          removeCheckpoint(cpFile);
        }
      } else if (cpFile) {
        removeCheckpoint(cpFile);
      }
    },
  };
  store.activity = createActivity(db, store, { maxBytes: activityBytes, totalBytes: activityTotal });
  Object.assign(store, roleStore({ db, tx, append, daemon: DAEMON, running: () => store.activity.running(), now }));
  Object.assign(store, sceneStore({ db, tx, append }));
  Object.assign(store, batchStore({ db, tx, append, needProject, head: () => head, daemon: DAEMON }));
  Object.assign(store, levelStore({
    db, tx, append, needProject,
    assetIn: (project, id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null),
  }));
  Object.assign(store, graphStore({
    db, tx, append, needProject,
    assetIn: (project, id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null),
    getPost: (id) => (typeof id === 'string' && q.postRow.get(id) ? getPost(id) : null),
    getClaim: (id) => claimOut(q.claim.get(id)),
    skills: () => store.skills(),
    sceneFor: store.sceneFor, scenesAround: store.scenesAround, scenesUnder: store.scenesUnder, getThread: store.getThread, threadsOver: store.threadsOver,
  }));
  if (stale) store.rebuild();
  return store;
}

// Create each trigger of this version, and replace any older one of the same name whose text differs.
function syncTriggers(db, text = SCHEMA) {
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
    db.exec('ROLLBACK');
    throw e;
  }
}

// "1001/30000" as a number.
function eval2(s) {
  const str = String(s);
  const sl = str.indexOf('/');
  return sl < 0 ? Number(str) : Number(str.slice(0, sl)) / Number(str.slice(sl + 1));
}

export { round6 };
