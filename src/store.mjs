// The store: one append-only log of events (the system of record) and views rebuilt from it, plus
// a jobs table for the ingest worker. The daemon is the only writer.
//
// Every event carries its project, its actor (owner, agent, extractor or daemon, with the tool or
// model and its version), what it is about (an asset and a range), what it was derived from, its
// data class and the schema version. Events are hash-chained: each stores the hash of the one
// before it, so an edit made outside the daemon shows up when the chain is checked.
//
// The database itself refuses UPDATE and DELETE on events, any verdict, setting or comment not
// written by the owner, owner words or answers not written by the owner or relayed, an observation
// not written by an extractor run, and the release of a hold by anyone but the owner.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { Refusal, checkLane, checkProjectId, OWNER_VOICES, isStr } from './refusal.mjs';
import { validateAnswer, validateComment, validateRelay } from './posts.mjs';
import {
  SCHEMA_VERSION, validateClaim, validateVerdict, validateOwnerWords, validateSetting, parseSubject,
  mergeHolds, round6,
} from './records.mjs';
import { GRAPH_KINDS, GRAPH_TRIGGERS, GRAPH_VIEWS, GRAPH_TABLES, applyGraph, graphStore } from './graph.mjs';

export const VERSION = '0.1.0';
export const OWNER_KINDS = ['answer', 'comment', 'verdict', 'owner_words', 'setting', 'hold', ...GRAPH_KINDS.owner];
const AGENT_KINDS = ['project', 'folder', 'claim', 'post', 'checkpoint', 'export', 'hold', 'token', 'revoke', 'answer', 'owner_words', ...GRAPH_KINDS.agent];
const EXTRACTOR_KINDS = ['run', 'observation', 'asset', 'asset-path', 'asset-media', 'asset-hash', 'claim'];
const DAEMON_KINDS = ['project', 'folder', 'token', 'revoke', 'post-media', 'hold', 'export', ...GRAPH_KINDS.daemon];
const RELAYED_KINDS = ['answer', 'owner_words', ...GRAPH_KINDS.relayed];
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
    OR (NEW.actor_type = 'daemon' AND NEW.kind IN (${sqlList(DAEMON_KINDS)})))
  BEGIN SELECT RAISE(ABORT, 'this actor may not write this kind of event'); END;
CREATE TRIGGER IF NOT EXISTS events_owner_only BEFORE INSERT ON events
  WHEN NEW.kind IN ('verdict', 'setting', 'comment') AND NEW.actor_type <> 'owner'
  BEGIN SELECT RAISE(ABORT, 'only the owner gives verdicts, settings and comments'); END;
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
${GRAPH_TRIGGERS}`;

const VIEWS = `
CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, actor TEXT NOT NULL, title TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (project TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, event INTEGER NOT NULL, PRIMARY KEY (project, name));
CREATE TABLE IF NOT EXISTS folders (project TEXT NOT NULL, path TEXT NOT NULL, event INTEGER NOT NULL, actor TEXT NOT NULL, reference INTEGER NOT NULL, PRIMARY KEY (project, path));
CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL,
  media TEXT NOT NULL, full_hash TEXT);
CREATE TABLE IF NOT EXISTS asset_paths (project TEXT NOT NULL, path TEXT NOT NULL, asset TEXT NOT NULL, reference INTEGER NOT NULL, event INTEGER NOT NULL,
  PRIMARY KEY (project, path));
CREATE INDEX IF NOT EXISTS asset_paths_asset ON asset_paths (asset, project);
CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, extractor TEXT NOT NULL,
  tool TEXT, version TEXT, params TEXT NOT NULL, asset TEXT);
CREATE TABLE IF NOT EXISTS observations (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, run TEXT NOT NULL,
  extractor TEXT NOT NULL, asset TEXT, t_in TEXT, t_out TEXT, in_s REAL, out_s REAL, name TEXT NOT NULL, class TEXT NOT NULL,
  value TEXT NOT NULL, derived_from TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS observations_asset ON observations (project, asset, name, event);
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
  name TEXT NOT NULL, file TEXT NOT NULL, sha256 TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, lane TEXT NOT NULL, scopes TEXT NOT NULL, budget TEXT NOT NULL, event INTEGER NOT NULL,
  time TEXT NOT NULL, actor TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, note TEXT);
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(text, ref UNINDEXED, type UNINDEXED, project UNINDEXED, class UNINDEXED, asset UNINDEXED);
${GRAPH_VIEWS}`;

const JOBS = `
CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY, project TEXT, ref TEXT, kind TEXT NOT NULL, status TEXT NOT NULL, after TEXT NOT NULL,
  progress REAL NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, error TEXT, note TEXT, data TEXT NOT NULL,
  created TEXT NOT NULL, started TEXT, ended TEXT);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs (status, id);
`;
export const VIEW_TABLES = ['projects', 'settings', 'folders', 'assets', 'asset_paths', 'runs', 'observations', 'claims', 'verdicts', 'owner_words',
  'holds', 'posts', 'media', 'answers', 'comments', 'lanes', 'checkpoints', 'exports', 'tokens', 'search', ...GRAPH_TABLES];
const FINISHED = new Set(['done', 'failed', 'skipped']);
// What a browser sends with every fetch; a request made by a script outside a browser usually lacks it.
const requestMeta = (r = {}) => ({ sec_fetch_site: r.sec_fetch_site ?? null, sec_fetch_mode: r.sec_fetch_mode ?? null, user_agent: r.user_agent ?? null });
const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const COLS = ['id', 'time', 'schema', 'kind', 'project', 'actor', 'actor_type', 'actor_tool', 'actor_version', 'run', 'ref',
  'about_asset', 'about_in', 'about_out', 'derived_from', 'class', 'payload'];
const eventHash = (prev, row) => sha256(`${prev}\n${JSON.stringify(COLS.map((c) => row[c] ?? null))}`);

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

export function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = FULL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(SCHEMA);
  syncTriggers(db);
  db.exec(VIEWS);
  db.exec(JOBS);

  const q = {
    head: db.prepare('SELECT id, hash FROM events ORDER BY id DESC LIMIT 1'),
    insertEvent: db.prepare(`INSERT INTO events (${COLS.join(', ')}, prev, hash) VALUES (${COLS.map(() => '?').join(', ')}, ?, ?)`),
    project: db.prepare('SELECT * FROM projects WHERE id = ?'),
    asset: db.prepare('SELECT * FROM assets WHERE id = ?'),
    assetPath: db.prepare('SELECT * FROM asset_paths WHERE project = ? AND path = ?'),
    inProject: db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND asset = ? LIMIT 1'),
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
    fts: db.prepare('INSERT INTO search (text, ref, type, project, class, asset) VALUES (?, ?, ?, ?, ?, ?)'),
  };
  let head = q.head.get() ?? { id: 0, hash: ZERO };

  // One write transaction. Inside another, it joins the outer one, so several writes commit or fail together.
  let depth = 0;
  function tx(fn) {
    if (depth) return fn();
    db.exec('BEGIN IMMEDIATE');
    depth++;
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      head = q.head.get() ?? { id: 0, hash: ZERO };
      throw e;
    } finally {
      depth--;
    }
  }

  const index = (text, ref, type, project, cls, asset) => {
    const t = String(text ?? '').trim();
    if (t) q.fts.run(t.slice(0, 20000), ref, type, project ?? '', cls, asset ?? null);
  };
  const aboutCols = (ev) => [ev.about_asset, ev.about_in, ev.about_out,
    ev.about_in ? round6(Number(eval2(ev.about_in))) : null, ev.about_out ? round6(Number(eval2(ev.about_out))) : null];

  // Apply one event to the views. Used live and by rebuild(), so both always agree.
  function apply(ev) {
    const p = JSON.parse(ev.payload);
    const touchLane = (name) => db.prepare(
      'INSERT INTO lanes (name, first_time, last_time) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET last_time = excluded.last_time',
    ).run(name, ev.time, ev.time);
    switch (ev.kind) {
      case 'project':
        db.prepare('INSERT OR IGNORE INTO projects (id, event, time, actor, title) VALUES (?, ?, ?, ?, ?)').run(ev.project, ev.id, ev.time, ev.actor, p.title);
        break;
      case 'setting':
        db.prepare('INSERT OR REPLACE INTO settings (project, name, value, event) VALUES (?, ?, ?, ?)').run(ev.project, p.name, JSON.stringify(p.value), ev.id);
        break;
      case 'folder':
        db.prepare('INSERT OR IGNORE INTO folders (project, path, event, actor, reference) VALUES (?, ?, ?, ?, ?)')
          .run(ev.project, p.path, ev.id, ev.actor, p.reference ? 1 : 0);
        break;
      case 'asset':
        db.prepare("INSERT OR IGNORE INTO assets (id, event, time, type, data, media) VALUES (?, ?, ?, ?, ?, '{}')")
          .run(ev.ref, ev.id, ev.time, p.type, JSON.stringify(p.probe));
        break;
      case 'asset-path':
        db.prepare(`INSERT INTO asset_paths (project, path, asset, reference, event) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (project, path) DO UPDATE SET asset = excluded.asset, reference = excluded.reference, event = excluded.event`)
          .run(ev.project, p.path, ev.ref, p.reference ? 1 : 0, ev.id);
        break;
      case 'asset-media': {
        const row = q.asset.get(ev.ref);
        if (row) db.prepare('UPDATE assets SET media = ? WHERE id = ?').run(JSON.stringify({ ...JSON.parse(row.media), ...p }), ev.ref);
        break;
      }
      case 'asset-hash':
        db.prepare('UPDATE assets SET full_hash = ? WHERE id = ?').run(p.sha256, ev.ref);
        break;
      case 'run':
        db.prepare('INSERT INTO runs (id, event, time, project, extractor, tool, version, params, asset) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(ev.ref, ev.id, ev.time, ev.project, ev.actor, ev.actor_tool, ev.actor_version, JSON.stringify(p.params ?? {}), ev.about_asset);
        break;
      case 'observation':
        db.prepare(`INSERT INTO observations (id, event, time, project, run, extractor, asset, t_in, t_out, in_s, out_s, name, class, value, derived_from)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(ev.ref, ev.id, ev.time, ev.project, ev.run, ev.actor, ...aboutCols(ev),
          p.name, ev.class, JSON.stringify(p.value), ev.derived_from);
        index(p.text, ev.ref, 'observation', ev.project, ev.class, ev.about_asset);
        break;
      case 'claim':
        db.prepare(`INSERT INTO claims (id, event, time, project, author, actor_type, tool, version, subject, asset, t_in, t_out, in_s, out_s,
          predicate, value, confidence, basis, how, evidence, supersedes, class, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed')`).run(ev.ref, ev.id, ev.time, ev.project, ev.actor,
          ev.actor_type, ev.actor_tool, ev.actor_version, p.subject, ...aboutCols(ev), p.predicate, JSON.stringify(p.value), p.confidence,
          p.basis, p.how, JSON.stringify(p.evidence ?? []), p.supersedes, ev.class);
        if (p.supersedes) db.prepare('UPDATE claims SET superseded_by = ? WHERE id = ?').run(ev.ref, p.supersedes);
        index(`${p.predicate.replace(/[._]/g, ' ')} ${words(p.value).join(' ')} ${p.how ?? ''}`, ev.ref, 'claim', ev.project, ev.class, ev.about_asset);
        break;
      case 'verdict': {
        db.prepare('INSERT INTO verdicts (event, time, project, target, verdict, value, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(ev.id, ev.time, ev.project, p.target, p.verdict, p.value === undefined ? null : JSON.stringify(p.value), p.note ?? null);
        const set = db.prepare('UPDATE claims SET status = ?, verdict_event = ?, owner_value = ?, note = ? WHERE id = ?');
        const status = { accept: 'accepted', reject: 'rejected', edit: 'edited', pick: 'picked' }[p.verdict];
        set.run(status, ev.id, p.verdict === 'edit' ? JSON.stringify(p.value) : null, p.note ?? null, p.target);
        if (p.verdict === 'pick') {
          const t = q.claim.get(p.target);
          // A pick is "this one, not the others": every other live claim on the same subject and predicate is set aside.
          db.prepare(`UPDATE claims SET status = 'rejected', verdict_event = ?, owner_value = NULL, note = ? WHERE project = ? AND subject = ?
            AND predicate = ? AND id <> ? AND superseded_by IS NULL`).run(ev.id, `not picked: the owner picked ${p.target}`, t.project, t.subject, t.predicate, t.id);
        }
        break;
      }
      case 'owner_words':
        db.prepare(`INSERT INTO owner_words (id, event, time, project, author, subject, asset, t_in, t_out, in_s, out_s, text, context, post, class)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(ev.ref, ev.id, ev.time, ev.project, ev.actor, p.subject ?? null, ...aboutCols(ev),
          p.text, p.context ?? null, p.post ?? null, ev.class);
        index(p.text, ev.ref, 'owner_words', ev.project, ev.class, ev.about_asset);
        break;
      case 'hold': {
        const keys = [p.asset ? `asset:${p.asset}` : null, p.path ? `path:${p.path}` : null].filter(Boolean);
        for (const key of keys) {
          if (p.release) { db.prepare('DELETE FROM holds WHERE key = ?').run(key); continue; }
          const old = q.hold.get(key);
          const merged = mergeHolds(old ? JSON.parse(old.hold) : null, p.hold);
          db.prepare('INSERT OR REPLACE INTO holds (key, asset, path, hold, event, actor) VALUES (?, ?, ?, ?, ?, ?)')
            .run(key, p.asset ?? null, p.path ?? null, JSON.stringify(merged), ev.id, ev.actor);
        }
        break;
      }
      case 'export':
        db.prepare('INSERT INTO exports (id, event, time, project, author, name, file, sha256, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(ev.ref, ev.id, ev.time, ev.project, ev.actor, p.name, p.file, p.sha256, JSON.stringify(p.info ?? {}));
        break;
      case 'token':
        db.prepare('INSERT OR IGNORE INTO tokens (hash, lane, scopes, budget, event, time, actor, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(p.hash, p.lane, JSON.stringify(p.scopes), JSON.stringify(p.budget ?? {}), ev.id, ev.time, ev.actor, p.note ?? null);
        break;
      case 'revoke':
        if (p.hash) db.prepare('UPDATE tokens SET revoked = 1 WHERE hash = ?').run(p.hash);
        else db.prepare('UPDATE tokens SET revoked = 1 WHERE lane = ?').run(p.lane);
        break;
      case 'post': {
        const data = { body: p.body, made: p.made, detail: p.detail, ...(p.where ? { where: p.where } : {}) };
        db.prepare('INSERT INTO posts (id, event, time, project, lane, kind, title, key, supersedes, superseded_by, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)')
          .run(ev.ref, ev.id, ev.time, ev.project, p.lane, p.kind, p.title, p.key, p.supersedes ?? null, JSON.stringify(data));
        (p.media || []).forEach((m) => db.prepare('INSERT OR REPLACE INTO media (post, n, data) VALUES (?, ?, ?)').run(ev.ref, m.n, JSON.stringify(m)));
        if (p.supersedes) db.prepare('UPDATE posts SET superseded_by = ? WHERE id = ?').run(ev.ref, p.supersedes);
        touchLane(p.lane);
        index(`${p.title}\n${p.body ?? ''}`, ev.ref, 'post', ev.project, ev.class, null);
        break;
      }
      case 'post-media': {
        const row = db.prepare('SELECT data FROM media WHERE post = ? AND n = ?').get(ev.ref, p.n);
        const { n, ...rest } = p;
        db.prepare('INSERT OR REPLACE INTO media (post, n, data) VALUES (?, ?, ?)').run(ev.ref, n, JSON.stringify({ ...(row ? JSON.parse(row.data) : { n }), ...rest }));
        break;
      }
      case 'answer':
        db.prepare('INSERT INTO answers (event, post, time, author, data) VALUES (?, ?, ?, ?, ?)').run(ev.id, ev.ref, ev.time, ev.actor, ev.payload);
        break;
      case 'comment':
        db.prepare('INSERT INTO comments (event, post, time, author, data) VALUES (?, ?, ?, ?, ?)').run(ev.id, ev.ref, ev.time, ev.actor, ev.payload);
        break;
      case 'checkpoint':
        db.prepare('INSERT INTO checkpoints (event, lane, time, data) VALUES (?, ?, ?, ?)').run(ev.id, ev.actor, ev.time, ev.payload);
        touchLane(ev.actor);
        db.prepare('UPDATE lanes SET checkpoint = ? WHERE name = ?').run(ev.id, ev.actor);
        if (Number.isInteger(p.cursor)) db.prepare('UPDATE lanes SET cursor = ? WHERE name = ?').run(p.cursor, ev.actor);
        break;
      default:
        applyGraph({ db, index }, ev, p);
        break;
    }
  }

  // Append one event and apply it. `env` names the actor and what the event is about.
  function append(env, kind, payload) {
    const id = head.id + 1;
    const time = new Date().toISOString();
    const ref = typeof env.ref === 'function' ? env.ref(id) : env.ref ?? null;
    let body = payload;
    if (env.type === 'owner') {
      // Room for the owner's proof: a passkey assertion over this challenge (the event and the log head before it).
      const challenge = sha256(`${JSON.stringify([kind, env.project ?? null, ref, payload])}\n${head.hash}`);
      body = { ...payload, owner: { head: { id: head.id, hash: head.hash }, challenge, proof: null } };
    }
    const row = {
      id, time, schema: SCHEMA_VERSION, kind, project: env.project ?? null, actor: env.actor, actor_type: env.type,
      actor_tool: env.tool ?? null, actor_version: env.version ?? null, run: env.run ?? null, ref,
      about_asset: env.about?.asset ?? null, about_in: env.about?.in ?? null, about_out: env.about?.out ?? null,
      derived_from: JSON.stringify(env.derived ?? []), class: env.class ?? 'D', payload: JSON.stringify(body),
    };
    const hash = eventHash(head.hash, row);
    q.insertEvent.run(...COLS.map((c) => row[c]), head.hash, hash);
    head = { id, hash };
    apply(row);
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
  const settingsOf = (project) => Object.fromEntries(db.prepare('SELECT name, value FROM settings WHERE project = ?').all(project).map((r) => [r.name, JSON.parse(r.value)]));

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
    return out;
  }
  const answerOut = (row) => voice(row.event, row.time, row.author, row.data);

  function getPost(id) {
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
      status: answers.length ? 'answered' : 'open',
      answers, answer: answers.length ? answers[answers.length - 1] : null, comments,
    };
  }

  function jobOut(row) {
    if (!row) return null;
    return {
      id: row.id, project: row.project, ref: row.ref, kind: row.kind, status: row.status, after: JSON.parse(row.after),
      progress: row.progress, attempts: row.attempts, error: row.error, note: row.note, data: JSON.parse(row.data),
      created: row.created, started: row.started, ended: row.ended,
    };
  }

  // Check every event's hash against the one before it. Returns the first event that does not match.
  function verifyChain() {
    let prev = ZERO;
    let n = 0;
    for (const row of db.prepare(`SELECT ${COLS.join(', ')}, prev, hash FROM events ORDER BY id`).iterate()) {
      n++;
      if (row.prev !== prev || eventHash(prev, row) !== row.hash || row.id !== n) return { ok: false, events: n, bad: row.id };
      prev = row.hash;
    }
    return { ok: true, events: n, head: prev };
  }

  const store = {
    db,
    getPost,
    needProject,
    settingsOf,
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
      const counts = Object.fromEntries(db.prepare(`SELECT a.type, count(DISTINCT a.id) AS n FROM asset_paths p JOIN assets a ON a.id = p.asset
        WHERE p.project = ? GROUP BY a.type`).all(id).map((r) => [r.type, r.n]));
      return { id: row.id, title: row.title, actor: row.actor, time: row.time, assets: counts, settings: settingsOf(id) };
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
      return db.prepare(`SELECT project, path, reference FROM asset_paths WHERE asset = ? ${project ? 'AND project = ?' : ''} ORDER BY event`)
        .all(...(project ? [id, project] : [id])).map((r) => ({ project: r.project, path: r.path, reference: !!r.reference }));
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
      return tx(() => append({ ...env, project, class: 'N', about: asset ? { asset } : undefined }, 'hold', { asset, path, hold }));
    },
    ownerRelease({ asset = null, path = null, project = null }, request) {
      if (!asset && !path) throw new Refusal({ field: 'asset', fix: 'give the asset id (or the file path) whose hold the owner releases.' });
      return tx(() => append({ ...OWNER, project, class: 'N' }, 'hold', { asset, path, release: true, request: requestMeta(request) }));
    },
    // The hold on a file now: true, a list of ranges, or null.
    holdOf(asset, path) {
      let h = null;
      for (const key of [asset ? `asset:${asset}` : null, path ? `path:${path}` : null].filter(Boolean)) {
        const row = q.hold.get(key);
        if (row) h = mergeHolds(h, JSON.parse(row.hold));
      }
      return h;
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
      const clean = list.map((c, i) => {
        const v = validateClaim(c, i);
        const s = parseSubject(v.subject, { project, getAsset }, `claims[${i}].subject`);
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
    currentValues(project, subject) { return currentOf(store.listClaims({ project, subject, live: false })); },
    verdictsOn(id) {
      return db.prepare('SELECT * FROM verdicts WHERE target = ? ORDER BY event').all(id)
        .map((v) => ({ event: v.event, time: v.time, verdict: v.verdict, ...(v.value !== null ? { value: json(v.value) } : {}), ...(v.note ? { note: v.note } : {}) }));
    },

    // ---------- the owner's own records (owner routes in the daemon only) ----------

    ownerVerdict(input, request) {
      const v = validateVerdict(input || {});
      const row = q.claim.get(v.target);
      if (!row) throw new Refusal({ field: 'target', fix: `claim ${v.target} does not exist.` }, 404);
      return tx(() => append({ ...OWNER, project: row.project, ref: v.target, about: row.asset ? { asset: row.asset, in: row.t_in, out: row.t_out } : undefined },
        'verdict', { ...v, request: requestMeta(request) }));
    },
    ownerWords(input, request) { return store.words(OWNER, input, request); },
    words(env, input, request) {
      const project = input?.project;
      needProject(project);
      const w = validateOwnerWords(input || {});
      let s = null;
      if (input.about !== undefined) {
        const getAsset = (id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null);
        s = parseSubject(input.about, { project, getAsset }, 'about');
      }
      const payload = { ...w, ...(s ? { subject: s.subject } : {}), ...(env.type === 'owner' ? { request: requestMeta(request) } : {}) };
      if (env.relayed_by) payload.relayed_by = env.relayed_by;
      return tx(() => append({ actor: env.actor, type: env.type, project, ref: (id) => `w${id}`, about: s?.about ?? undefined, class: w.class }, 'owner_words', payload));
    },
    ownerSetting(input, request) {
      needProject(input?.project);
      const s = validateSetting(input || {});
      return tx(() => append({ ...OWNER, project: input.project }, 'setting', { ...s, request: requestMeta(request) }));
    },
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
    listExports(project) {
      return db.prepare('SELECT * FROM exports WHERE project = ? ORDER BY event').all(project)
        .map((r) => ({ id: r.id, time: r.time, author: r.author, name: r.name, file: r.file, sha256: r.sha256, ...JSON.parse(r.data) }));
    },
    getExport(id) {
      const r = db.prepare('SELECT * FROM exports WHERE id = ?').get(id);
      return r ? { id: r.id, time: r.time, project: r.project, author: r.author, name: r.name, file: r.file, sha256: r.sha256, ...JSON.parse(r.data) } : null;
    },

    // ---------- tokens: only the hash is stored ----------

    mintToken(env, { lane, scopes, budget = {}, note = null }) {
      checkLane(lane);
      const raw = `cut0_${crypto.randomBytes(24).toString('base64url')}`;
      const hash = sha256(raw);
      tx(() => append({ ...env, class: 'N', ref: lane }, 'token', { hash, lane, scopes, budget, note }));
      return { token: raw, lane, scopes, budget };
    },
    tokenFor(raw) {
      if (typeof raw !== 'string' || !raw.startsWith('cut0_')) return null;
      const row = q.token.get(sha256(raw));
      if (!row || row.revoked) return null;
      return { lane: row.lane, scopes: JSON.parse(row.scopes), budget: JSON.parse(row.budget), event: row.event };
    },
    revokeTokens(env, { lane, token }) {
      return tx(() => append({ ...env, class: 'N', ref: lane ?? null }, 'revoke', token ? { hash: sha256(token) } : { lane: checkLane(lane) }));
    },
    tokens() { return db.prepare('SELECT lane, scopes, budget, time, revoked, note FROM tokens ORDER BY event').all().map((r) => ({ ...r, scopes: JSON.parse(r.scopes), budget: JSON.parse(r.budget), revoked: !!r.revoked })); },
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

    ownerAnswer(input, request) {
      const post = getPost(input?.post);
      const a = validateAnswer(input || {}, post);
      return tx(() => append({ ...OWNER, project: post.project, ref: post.id }, 'answer', { ...a, request: requestMeta(request) }));
    },
    ownerComment(input, request) {
      const post = getPost(input?.post);
      const c = validateComment(input || {}, post);
      delete c.source;
      return tx(() => append({ ...OWNER, project: post.project, ref: post.id }, 'comment', { ...c, request: requestMeta(request) }));
    },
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
        AND NOT EXISTS (SELECT 1 FROM answers WHERE answers.post = posts.id) ORDER BY event`).all(...(project ? [project] : [])).map((r) => getPost(r.id));
    },

    // The owner's answers and comments on a lane's posts, and the owner's verdicts on its claims, after a cursor.
    inbox(lane, after = 0, limit = 100) {
      const rows = db.prepare(`SELECT e.* FROM events e WHERE e.id > ? AND (
          (e.kind IN ('answer', 'comment') AND e.actor IN (${OWNER_VOICES.map(() => '?').join(', ')}) AND e.ref IN (SELECT id FROM posts WHERE lane = ?))
          OR (e.kind = 'verdict' AND e.ref IN (SELECT id FROM claims WHERE author = ?)))
        ORDER BY e.id LIMIT ?`).all(after, ...OWNER_VOICES, lane, lane, limit + 1);
      const more = rows.length > limit;
      const items = rows.slice(0, limit).map((r) => {
        const { id, ...v } = voice(r.id, r.time, r.actor, r.payload);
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

    // Words in claims, observation labels and text, owner words and posts. Each word must appear;
    // the last may be a prefix. Returns { ref, type, class, project, asset, score } best first.
    search({ text, project, types, classes = ['D'], limit = 50 } = {}) {
      const terms = String(text ?? '').match(/[\p{L}\p{N}_]+/gu) ?? [];
      if (!terms.length) return [];
      const match = terms.slice(0, 12).map((t, i, a) => `"${t}"${i === a.length - 1 && t.length >= 3 ? '*' : ''}`).join(' ');
      const where = ['search MATCH ?'];
      const args = [match];
      // Records of no project (concepts) are found from every project.
      if (project) { where.push("(project = ? OR project = '')"); args.push(project); }
      if (types?.length) { where.push(`type IN (${types.map(() => '?').join(', ')})`); args.push(...types); }
      where.push(`class IN (${classes.map(() => '?').join(', ')})`);
      args.push(...classes);
      return db.prepare(`SELECT ref, type, class, project, asset, bm25(search) AS score FROM search WHERE ${where.join(' AND ')} ORDER BY score LIMIT ?`)
        .all(...args, limit);
    },

    // ---------- jobs (worker bookkeeping, not events) ----------

    enqueueJob({ project = null, ref = null, kind, after = [], data = {} }) {
      const live = db.prepare("SELECT id FROM jobs WHERE kind = ? AND ref IS ? AND project IS ? AND status IN ('queued', 'running')").get(kind, ref, project);
      if (live) return jobOut(q.job.get(live.id));
      const r = db.prepare('INSERT INTO jobs (project, ref, kind, status, after, data, created) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(project, ref, kind, 'queued', JSON.stringify(after.filter((x) => Number.isInteger(x))), JSON.stringify(data), new Date().toISOString());
      return jobOut(q.job.get(Number(r.lastInsertRowid)));
    },
    // The oldest queued job whose jobs it waits on have all finished.
    nextJob() {
      for (const row of db.prepare("SELECT * FROM jobs WHERE status = 'queued' ORDER BY id").all()) {
        const after = JSON.parse(row.after);
        if (after.every((id) => FINISHED.has(q.job.get(id)?.status ?? 'done'))) return jobOut(row);
      }
      return null;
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
      db.prepare('UPDATE jobs SET status = ?, ended = ?, error = ?, note = coalesce(?, note), progress = ?, data = ? WHERE id = ?')
        .run(status, new Date().toISOString(), error, note, status === 'done' ? 1 : row.progress, merged, id);
      return jobOut(q.job.get(id));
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

    // ---------- views and the log ----------

    snapshot() {
      const out = {};
      for (const t of VIEW_TABLES) out[t] = t === 'search' ? db.prepare('SELECT * FROM search ORDER BY ref, type, text').all() : db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all();
      return JSON.parse(JSON.stringify(out));
    },
    // Drop every view, create them again and replay the whole log into them.
    rebuild() {
      tx(() => {
        for (const t of VIEW_TABLES) db.exec(`DROP TABLE IF EXISTS ${t}`);
        db.exec(VIEWS);
        for (const ev of db.prepare('SELECT * FROM events ORDER BY id').all()) apply(ev);
      });
    },
    events(after = 0, limit = 1000) { return db.prepare('SELECT * FROM events WHERE id > ? ORDER BY id LIMIT ?').all(after, limit); },

    // Run several writes as one: all of them land, or none.
    atomic(fn) { return tx(fn); },
    close() { db.close(); },
  };
  Object.assign(store, graphStore({
    db, tx, append, needProject,
    assetIn: (project, id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null),
    getPost: (id) => (typeof id === 'string' && q.postRow.get(id) ? getPost(id) : null),
    getClaim: (id) => claimOut(q.claim.get(id)),
  }));
  return store;
}

// Create each trigger of this version, and replace any older one of the same name whose text differs.
function syncTriggers(db) {
  const want = [...SCHEMA.matchAll(/CREATE TRIGGER IF NOT EXISTS (\w+)([\s\S]*?END;)/g)].map(([, name, rest]) => ({ name, sql: `CREATE TRIGGER ${name}${rest}` }));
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
  const [a, b] = String(s).split('/');
  return Number(a) / Number(b ?? 1);
}

export { round6 };
