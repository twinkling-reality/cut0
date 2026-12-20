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
import {
  Refusal, checkLane, checkProjectId, OWNER_VOICES, isStr, singleLine, requestMeta, unknownFields,
  VERSION, OWNER, DAEMON, extractorActor, agentActor,
} from './refusal.mjs';
import { validateAnswer, validateComment, validateRelay } from './posts.mjs';
import {
  SCHEMA_VERSION, SCHEMA_KEYED, validateClaim, validateVerdict, validateOwnerWords, validateSetting, settingsClash, parseSubject,
  mergeHolds, capHold, HOLD_RANGES, checkHold, checkRanges, round6, checkSceneRole, checkSceneLine, checkPremise,
} from './records.mjs';
import { ownerChallenge, eventHash as signedHash, challengeStore, CHALLENGE_TTL_MS } from './owner/owner.mjs';
import { b64u } from './owner/util.mjs';
import { graphStore } from './graph.mjs';
import { backOf, isBack } from './graph/withdraw.mjs';
import { STOP } from './graph/schema.mjs';
import { namesSaid } from './footage/common.mjs';
import { eventList, createActivity } from './activity.mjs';
import { keyIn, keyRefusal } from './own-keys.mjs';
import { validateConnector } from './claude-code/settings.mjs';
import { LATEST_WITH } from './moment-search.mjs';
import { copyIndexOf } from './copies.mjs';
import { fileLinks, forgetAll, newestRuns } from './newest.mjs';
import { STAYS, anyOut, hide, moves, outAgain, rowsByRun, settle } from './clips-out.mjs';
import { checkDraft, checkProposalDraft } from './learning.mjs';
import { classFrom, eventClass } from './private-source.mjs';
import { levelStore } from './levels.mjs';
import { roleStore } from './roles.mjs';
import { relayGuard } from './relays.mjs';
import { sceneStore } from './scenes.mjs';
import { batchStore } from './batches.mjs';
import { rangeFactStore, isRangeFactInput } from './range-facts-store.mjs';
import { noteStateStore } from './notes-store.mjs';
import { askStore, checkAskInput, checkTargetLane } from './agent-asks.mjs';
import { personNameStore, checkPersonNameInput, checkPlaceNameInput } from './presence-store.mjs';
import { joinedFaces, laterFaces, namedAlike, namedFace, partedFaces } from './people.mjs';
import { clipLabelStore, checkAssetLabelInput } from './clip-labels-store.mjs';
import { workFor } from './scene-work.mjs';
import { formatOf, noteFormat } from './log-format.mjs';
import { saidWhen, sinceSaid, versionShotsOf } from './version-shots.mjs';
import {
  SESSION_KINDS, OWNER_KINDS, AGENT_KINDS, RELAYED_KINDS, ZERO, COLS,
  JOB_PLAN, RESOURCES, DEFAULT_RESOURCE_SLOTS, defaultResourceSlots, FIRST_ANALYSIS_TIER, LATER_TIER, LATER_LENGTH_SQL, planOf, VIEW_TABLES, SCHEMA_HASH, ensureSchema,
  PROGRESS_TABLE,
} from './store-schema.mjs';
import {
  CHECKPOINT_FILE, sha256, hashEvent, readHeadFile, removeCheckpoint,
  tryFastCheckpoint, writeCleanCheckpoint, closeWithCheckpoint, invalidateCheckpoint,
  verifyChain as verifyChainRows, viewDigests as computeViewDigests, snapshotViews,
  holdIndex, applyHold, pairKey, prepApply, makerOf, applyEvent, rebuildAllViews, rebuildViews as rebuildViewsDiff,
} from './store-chain.mjs';
import { checkInParts, fillTables } from './store-parts.mjs';
import { filesOf, holdsToAdd, letGoWith, mayHold } from './held-copies.mjs';
import { asTyped, heard } from './own-film.mjs';

export {
  VERSION, SESSION_KINDS, OWNER_KINDS, AGENT_KINDS, RELAYED_KINDS,
  OWNER, DAEMON, extractorActor, agentActor, JOB_PLAN, RESOURCES,
  DEFAULT_RESOURCE_SLOTS, defaultResourceSlots,
  FIRST_ANALYSIS_TIER, LATER_TIER, VIEW_TABLES, PROGRESS_TABLE, requestMeta, CHECKPOINT_FILE,
  SCHEMA_HASH, readHeadFile, round6,
};

// Jobs that read only file headers and library databases, and decode no footage: they need not
// wait for the media first.
const UNGATED = new Set(['light']);
const FINISHED = new Set(['done', 'failed', 'skipped']);
// The owner's level ops and the kind of event each writes.
const OWNER_LEVEL_OPS = {
  identity: 'identity', outlet: 'outlet', place: 'placement', lift: 'lift', override: 'override',
  arc: 'arc', series: 'series', reference: 'reference', fact: 'fact', setup: 'setup', payoff: 'payoff',
};
const AUTH_KINDS = ['token', 'revoke', 'setting', 'hold', 'passkey'];
const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
const plain = (v) => JSON.parse(JSON.stringify(v ?? {}));

export function autoKey(p) {
  const basis = JSON.stringify([p.project, p.kind, p.title, p.body ?? '', p.media ?? [], p.made ?? {}, p.detail ?? {}, p.supersedes ?? null]);
  return `auto:${sha256(basis).slice(0, 20)}`;
}

// key: the HMAC key for the chain (new events are schema 2); without one, events are chained with
// SHA-256 (schema 1). keyDir: private key folder where the HMAC-signed startup checkpoint lives.
// verifyFull: bypass the authenticated startup checkpoint and run full DDL/chain/view checks.
// onHead(head) is called after each commit that moved the log head; when it throws the write stands, log
// is told, and it is called again later. onStep(what, done, total): how far it is when all of the log
// is read (start-progress.mjs). now: the clock owner challenges expire by (tests move it). activityBytes: each lane's share of the activity log, unless its budget
// gives one; activityTotal: what the whole activity log holds.
export function openStore(file, {
  key = null, keyDir = null, verifyFull = false, expectedHead = undefined, requireHead = false,
  onHead = null, log = () => {}, now = () => Date.now(), activityBytes, activityTotal, asItIs = false, onStep = null, checksNext = false,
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

  const { fastCp, verifiedDv } = tryFastCheckpoint({
    db, file, cpFile, realKeyDir, hmacKey, verifyFull, expectedHead, requireHead,
  });

  let stale = false;
  if (!fastCp) {
    // Remove any stale or invalid checkpoint before full initialization so it can never validate a tampered DB.
    if (cpFile) removeCheckpoint(cpFile);
    stale = ensureSchema(db, onStep, { later: checksNext });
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
    ownerEvent: db.prepare("SELECT 1 FROM events WHERE id = ? AND actor_type = 'owner'"),
    asset: db.prepare('SELECT * FROM assets WHERE id = ?'),
    // Also of a clip that is out of the film: found again where it was, it is not written down again.
    assetPath: db.prepare('SELECT * FROM main.asset_paths WHERE project = ? AND path = ?'),
    inProject: db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND asset = ? LIMIT 1'),
    // A hold reaches a clip that is out of its film too (clips-out.mjs).
    pathsOf: db.prepare('SELECT path FROM main.asset_paths WHERE asset = ?'),
    assetsAt: db.prepare('SELECT DISTINCT asset FROM main.asset_paths WHERE path = ?'),
    everAt: db.prepare('SELECT project, path, reference FROM main.asset_paths WHERE asset = ? ORDER BY event'),
    assetPaths: db.prepare('SELECT project, path, reference FROM asset_paths WHERE asset = ? ORDER BY event'),
    assetPathsIn: db.prepare('SELECT project, path, reference FROM asset_paths WHERE asset = ? AND project = ? ORDER BY event'),
    claim: db.prepare('SELECT * FROM claims WHERE id = ?'),
    observation: db.prepare('SELECT * FROM observations WHERE id = ?'),
    run: db.prepare('SELECT * FROM runs WHERE id = ?'),
    runAtAll: db.prepare('SELECT * FROM main.runs WHERE id = ?'),
    postRow: db.prepare('SELECT * FROM posts WHERE id = ?'),
    postByKey: db.prepare('SELECT id FROM posts WHERE lane = ? AND key = ?'),
    mediaRows: db.prepare('SELECT n, data FROM media WHERE post = ? ORDER BY n'),
    answersOf: db.prepare('SELECT * FROM answers WHERE post = ? ORDER BY event'),
    commentsOf: db.prepare('SELECT * FROM post_comments WHERE post = ? ORDER BY event'),
    laneRow: db.prepare('SELECT * FROM lanes WHERE name = ?'),
    hold: db.prepare('SELECT * FROM holds WHERE key = ?'),
    token: db.prepare('SELECT * FROM tokens WHERE hash = ?'),
    job: db.prepare('SELECT * FROM main.jobs WHERE id = ?'),
    lastJob: db.prepare('SELECT max(coalesce(ended, started, created)) AS time FROM jobs WHERE project = ?'),
    projectAssetKinds: db.prepare("SELECT a.id, a.type, max(p.path NOT LIKE 'fcp://%') AS file FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? GROUP BY a.id"),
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
    progDel: db.prepare('DELETE FROM live_progress WHERE scope = ? AND key = ?'),
    progStopJob: db.prepare("UPDATE live_progress SET active = 0, eta_s = 0, updated_at = ? WHERE scope = 'job' AND key = ?"),
    progRequeueJobs: db.prepare("UPDATE live_progress SET active = 0, updated_at = ? WHERE scope = 'job' AND active > 0"),
  };
  q.verifyRows.setReturnArrays(true);
  const newestRun = newestRuns(db);
  let vq = prepApply(db);
  let head = q.head.get() ?? { id: 0, hash: ZERO };

  // Tokens, settings and holds as the log says, built from the events at open and kept up to date by
  // append(). Rows written into their view tables from outside change nothing here. passkey: whether
  // the owner has enrolled one (src/passkeys.mjs keeps the rest). at: counts the changes to tokens.
  const auth = { tokens: new Map(), settings: new Map(), holds: holdIndex(), passkey: false, at: 0 };
  const settingsCache = new Map();
  // heldOf's answers since the last event (head is a new object after each).
  const heldMemo = { at: null, of: new Map() };
  // What a film holds by kind, kept until the next event: the one count of its clips, each clip once.
  // Final Cut's own entry for a clip whose file is here is that clip and no second one, and so are the
  // other files of a clip (copies.mjs). `no_file`: the entries among them whose file cut0 does not have,
  // so that no view can show them.
  const holdsMemo = { at: null, of: new Map() };
  function holdsOf(project) {
    if (holdsMemo.at !== head) { holdsMemo.at = head; holdsMemo.of.clear(); }
    if (!holdsMemo.of.has(project)) {
      const rows = q.projectAssetKinds.all(project);
      const files = new Set(rows.filter((r) => r.file).map((r) => r.id));
      const { newest } = fileLinks(store, project);
      const { siblingsOf } = copyIndexOf(store, project);
      const counted = new Set();
      const assets = {};
      const no_file = {};
      for (const r of rows) {
        if (counted.has(r.id)) continue;
        for (const id of siblingsOf.get(r.id) ?? []) if (id !== r.id) counted.add(id);
        if (!r.file && r.type !== 'sequence') {
          if (files.has(newest.get(r.id))) continue;
          no_file[r.type] = (no_file[r.type] ?? 0) + 1;
        }
        assets[r.type] = (assets[r.type] ?? 0) + 1;
      }
      holdsMemo.of.set(project, Object.keys(no_file).length ? { assets, no_file } : { assets });
    }
    return holdsMemo.of.get(project);
  }
  function authApply(ev) {
    if (!AUTH_KINDS.includes(ev.kind)) return;
    if (ev.kind === 'token' || ev.kind === 'revoke') auth.at++;
    if (ev.kind === 'passkey') { auth.passkey = true; return; }
    const p = JSON.parse(ev.payload);
    if (ev.kind === 'token') {
      if (!auth.tokens.has(p.hash)) auth.tokens.set(p.hash, { lane: p.lane, scopes: p.scopes, budget: p.budget ?? {}, event: ev.id, time: ev.time, actor: makerOf(ev, p), note: p.note ?? null, revoked: false, expires: p.expires ?? null, ...(p.classes ? { classes: p.classes } : {}), ...(Array.isArray(p.tools) ? { tools: p.tools } : {}) });
    } else if (ev.kind === 'revoke') {
      for (const [h, t] of auth.tokens) if (p.hash ? h === p.hash : t.lane === p.lane) { t.revoked = true; t.revokedAt ??= ev.time; }
    } else if (ev.kind === 'setting') {
      if (!auth.settings.has(ev.project)) auth.settings.set(ev.project, new Map());
      auth.settings.get(ev.project).set(p.name, p.value);
      settingsCache.delete(ev.project);
    } else applyHold(auth.holds, p, ev);
  }
  function loadAuth() {
    const kinds = AUTH_KINDS.map((k) => `'${k}'`).join(', ');
    const rows = db.prepare(`SELECT id, time, kind, project, actor, payload FROM events WHERE kind IN (${kinds}) ORDER BY id`).all();
    auth.at++;
    auth.tokens.clear();
    auth.settings.clear();
    settingsCache.clear();
    auth.holds.clear();
    auth.passkey = false;
    for (const ev of rows) authApply(ev);
  }
  loadAuth();

  // One write transaction. Inside another, it joins the outer one, so several writes commit or fail together.
  //
  // SQLite can undo a transaction by itself when a write in it fails, as it does on a full disk: so what
  // is left of one is asked, never assumed. After a failed write the head is the last event that is in
  // the database, and the tokens, settings and holds kept here are read again from the log; if even
  // that fails, they are before the next write.
  let depth = 0;
  let moved = false;
  // The films of this write in which clips may have left or come back (clips-out.mjs), worked out once
  // at its end, as part of it.
  const unsettled = new Set();
  let resettled = false;
  function settleNow() {
    for (const project of unsettled) if (settle(db, project)) resettled = true;
    unsettled.clear();
    if (resettled) forgetAll(db);
  }
  let reread = false;
  function readAgain() {
    reread = true;
    if (db.isTransaction) db.exec('ROLLBACK');
    head = q.head.get() ?? { id: 0, hash: ZERO };
    loadAuth();
    reread = false;
  }
  // An older cut0 started on this data folder by mistake, beside this one, makes the tables and
  // triggers again in its own shape before it finds its port taken. SQLite counts every such change:
  // a count that did not come from here means the tables are made again, from the log, as they are at a
  // start. Asked before a write and before each request (daemon.mjs).
  const tableCount = db.prepare('PRAGMA schema_version');
  const tablesNow = () => tableCount.get().schema_version;
  let tablesAt = tablesNow();
  // Moves only with what another program, or another part of this one, writes.
  const writeCount = db.prepare('PRAGMA data_version');
  let othersAt = writeCount.get().data_version;
  let making = false;
  let told = null;
  function keepTables() {
    if (depth || making || closed || db.isTransaction || tablesNow() === tablesAt) return;
    const others = writeCount.get().data_version;
    if (others === othersAt) { tablesAt = tablesNow(); return; }
    making = true;
    try {
      if (told !== tablesNow()) log('Something else made the tables of this data folder again while cut0 was running, perhaps an older cut0 started on it. They are built from the log again now'
        + `${(q.head.get()?.id ?? 0) < head.id ? `, but the log itself ends earlier than it did: it had ${head.id} events and has ${q.head.get()?.id ?? 0}, as when an older copy is put in its place. What came after that is not in it; a backup may have it: cut0 restore` : ', and nothing is lost'}. If another cut0 still runs on this folder, stop it.`);
      told = tablesNow();
      viewsVerified = false;
      // All of the log, as at a start: what reached for the tables may have reached for the events too.
      if (!verifyChain().ok && !asItIs) { tablesAt = tablesNow(); return; }
      ensureSchema(db);
      readAgain();
      store.rebuild();
      othersAt = others;
    } finally { making = false; }
  }
  const UNDONE = 'SQLite undid this write before it was done, as on a full disk: nothing of it was kept';
  function tx(fn) {
    if (depth) return fn();
    if (reread) readAgain();
    keepTables();
    // Something else wrote to the log: whether it is still whole is asked before anything is added.
    if ((q.head.get()?.id ?? 0) !== head.id) verifyChain({ incremental: true });
    db.exec('BEGIN IMMEDIATE');
    depth++;
    const before = head;
    const ours = making || tablesNow() === tablesAt;
    let out;
    try {
      out = fn();
      if (!db.isTransaction) throw new Error(UNDONE);
      settleNow();
      const tables = tablesNow();
      db.exec('COMMIT');
      if (ours) tablesAt = tables;
    } catch (e) {
      head = before;
      moved = false;
      unsettled.clear();
      if (resettled) forgetAll(db);
      try { readAgain(); } catch { /* before the next write */ }
      // The events that were rolled back were never written by the call.
      const seen = eventList();
      if (seen) for (let i = seen.length - 1; i >= 0; i--) if (seen[i].id > head.id) seen.splice(i, 1);
      // The number this call was to write is taken: something else wrote the log meanwhile. A cut0
      // from before the hold on the data folder (folder-lock.mjs) can, when it is started later.
      if (/UNIQUE constraint failed: events\.id/.test(e?.message ?? '')) throw new Error('another program, perhaps an older cut0, wrote to this data folder while this cut0 was running, so this was not saved. Stop the other one, then try again.', { cause: e });
      throw e;
    } finally {
      depth--;
      resettled = false;
    }
    if (moved) keepHead();
    return out;
  }
  // The head is handed on once the events are in the log, so a failure there never says that they are
  // not. It is tried again at the next event, and at the stop.
  let headLate = false;
  function keepHead() {
    moved = false;
    if (!onHead) return;
    try {
      onHead({ ...head });
      if (headLate) log('the head of the log is kept again');
      headLate = false;
    } catch (e) {
      if (!headLate) log(`the head of the log could not be kept in the key folder: ${e.message}. The log itself is whole. It is tried again at the next event, and when cut0 stops.`);
      headLate = true;
    }
  }

  // Append one event and apply it. `env` names the actor and what the event is about. A lane's or a
  // relay's event is held to relays.mjs: never replacing what the owner set, never loosening a
  // standing no or a check; one that would is refused and not written.
  let relays = null;
  function append(env, kind, payload) {
    if (!depth) return tx(() => append(env, kind, payload));
    if (!db.isTransaction) throw new Error(UNDONE);
    if (broken && !asItIs) throw new Refusal({ field: 'log', code: 'log-broken', fix: `not saved: ${broken.line}` }, 503);
    const watch = env.type === 'agent' ? (relays ??= relayGuard(store)).before(env, kind, payload) : null;
    // One that an older cut0 would read wrongly: the log says first that it holds such events.
    const format = formatOf(kind, env.type, payload);
    if (format > 1) noteFormat(db, append, { format });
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
      about_asset: env.about?.asset ?? null,
      about_in: env.about?.in === undefined || env.about?.in === null ? null : String(env.about.in),
      about_out: env.about?.out === undefined || env.about?.out === null ? null : String(env.about.out),
      derived_from: JSON.stringify(env.derived ?? []), class: env.class ?? 'D', payload: JSON.stringify(asTyped(body)),
    };
    // What rests on something private is private. The owner's has its class already, in what he signed.
    if (env.type !== 'owner') row.class = classFrom(db, { kind, project: row.project, type: env.type, ref, class: row.class, payload });
    // The last door before the log, for what the owner or an agent wrote, whichever way it came.
    const held = env.type === 'owner' || env.type === 'agent' ? keyIn(row.payload) : null;
    if (held) throw keyRefusal(held);
    const hash = hashEvent(head.hash, row, hmacKey);
    q.insertEvent.run(...COLS.map((c) => row[c]), head.hash, hash);
    head = { id, hash };
    moved = true;
    applyEvent(db, vq, row);
    if (row.project && moves(kind, payload)) unsettled.add(row.project);
    authApply(row);
    // Every file of a held clip is held, from this same write on (held-copies.mjs).
    if (auth.holds.all.size) for (const asset of mayHold(store, row, payload)) store.holdFilesOf(asset, row.project);
    eventList()?.push({ id, ref, kind, class: row.class, supersedes: typeof payload?.supersedes === 'string' ? payload.supersedes : null });
    if (watch) relays.after(watch);
    return { id, time, ref };
  }

  // Atomic multi-event hash-chain commit in one SQLite transaction. Parallel workers and batch MCP
  // tools submit a batch of { env, kind, payload } records and acquire the write lock once.
  function appendEvents(events) {
    if (!Array.isArray(events)) throw new Error('appendEvents expects an array of { env, kind, payload }');
    if (events.length === 0) return [];
    return tx(() => events.map((e, i) => {
      if (!e || typeof e !== 'object' || !e.env || typeof e.kind !== 'string') {
        throw new Error(`appendEvents[${i}] must be { env, kind, payload }`);
      }
      return append(e.env, e.kind, e.payload ?? {});
    }));
  }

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
  const laterNow = () => (beforeLater() || db.prepare(`SELECT 1 FROM jobs WHERE status = 'running' AND tier >= ${LATER_TIER} LIMIT 1`).get() ? null
    : db.prepare(`SELECT * FROM jobs WHERE status = 'queued' AND waiting = 0 AND tier >= ${LATER_TIER} ORDER BY ${LATER_LENGTH_SQL}, id LIMIT 1`).get() ?? null);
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
  const commentOut = (row) => voice(row.event, row.time, row.author, row.data);
  const answerOut = (row) => {
    const out = voice(row.event, row.time, row.author, row.data);
    const model = out.model ?? (out.relayed_by ? store.activity?.laneModel?.(out.relayed_by) ?? null : null);
    return { ...out, model: model ?? null };
  };

  function getPost(id) {
    if (typeof id !== 'string') return null;
    const row = q.postRow.get(id);
    if (!row) return null;
    const data = JSON.parse(row.data);
    const answers = q.answersOf.all(id).map(answerOut);
    const comments = q.commentsOf.all(id).map(commentOut);
    const older = [];
    for (let s = row.supersedes; s; s = q.postRow.get(s)?.supersedes) older.push(s);
    return {
      id: row.id, event: row.event, time: row.time, project: row.project, lane: row.lane, kind: row.kind, title: row.title,
      body: data.body, made: data.made, detail: data.detail, where: data.where ?? null, scene: data.scene ?? null, key: row.key,
      media: q.mediaRows.all(id).map((m) => ({ ...JSON.parse(m.data), n: m.n })),
      supersedes: row.supersedes, ...backOf(row, data), older,
      // A relayed answer stays open for the owner to confirm or correct; only the owner's own answer closes it.
      status: answers.some((a) => a.author === 'owner') ? 'answered' : answers.length ? 'relayed' : data.withdrawn ? 'withdrawn' : 'open',
      ...(answers.length && !answers.some((a) => a.author === 'owner') ? { confirm: 'relayed, confirm or correct' } : {}),
      answers, answer: answers.length ? answers[answers.length - 1] : null, comments,
    };
  }

  // The post a lane has under a key, or null. A question it took back is asked again under the same one:
  // that is a new post, in the place of the one taken back, with the key the log takes for it.
  function postUnder(lane, key) {
    for (let at = key, again = null; ;) {
      const post = getPost(q.postByKey.get(lane, at)?.id);
      if (post?.status !== 'withdrawn') return { post, key: at, again };
      again = post.id;
      at = `${key}:again:${again}`;
      const next = getPost(post.superseded_by);
      if (next && next.key !== at) return { post: next, key: at, again };
    }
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

  let verified = fastCp ? { id: fastCp.last_event_id, hash: fastCp.last_event_hash, keyed: fastCp.keyed } : { id: 0, hash: ZERO, keyed: false };
  let back = null;
  const toldBack = new Set();
  // What is wrong with the log as last looked at: { event, line, saves }, or null; `saves` is whether
  // it is written to all the same. Nothing is added to a
  // log that does not hold together, unless the owner took it as it is (asItIs, --accept-log).
  let broken = null;
  function verifyChain({ incremental = false } = {}) {
    const res = verifyChainRows(db, q.verifyRows, hmacKey, verified, { incremental, initialDataVersion, onStep });
    if (!res.ok) {
      chainVerified = false;
      viewsVerified = false;
      const line = `the event log does not hold together at event ${res.bad}${asItIs ? '' : ', so cut0 writes nothing more to it'}. Stop cut0: cut0 doctor then says how to put it right.`;
      if (broken?.event !== res.bad) log(`THE LOG IS BROKEN: ${line}`);
      broken = { event: res.bad, line, saves: !!asItIs };
      return res;
    }
    broken = null;
    verified = res.verified;
    if (!incremental) {
      chainVerified = true;
      initialDataVersion = res.dvStart;
    }
    return { ok: true, events: res.events, head: res.head, keyed: res.keyed, ...(res.since ? { since: res.since } : {}) };
  }

  // The check of a start whose log is long, by several threads while this one goes on (store-parts.mjs):
  // { chain, views } as verifyChain and rebuildViews say it, or null, when those are to be asked. Nothing
  // may write meanwhile; if anything did, it is asked again in one pass.
  let made = null;
  // Tables this cut0 emptied itself, to make them in its own way, were not changed by anybody.
  const changedOf = (changed) => { const own = stale; stale = false; return own ? [] : changed; };
  async function checkParts(o = {}) {
    if (!key || file === ':memory:') return null;
    const others = writeCount.get().data_version;
    const res = await checkInParts({ db, file, key, onStep, log, scratch: () => `${file}-made`, ...o });
    if (closed) { if (res?.made) fs.rmSync(res.made, { force: true }); return null; }
    made = res?.made ?? null;
    if (!res || writeCount.get().data_version !== others || head.id !== res.events || head.hash !== res.head || tablesNow() !== tablesAt) return null;
    broken = null;
    verified = { id: res.events, hash: res.head, keyed: res.keyed };
    initialDataVersion = others;
    chainVerified = true;
    return {
      chain: { ok: true, events: res.events, head: res.head, keyed: res.keyed },
      // The tables that were not as the log says are put right; the others stay as they are.
      views() {
        if (made) { fillTables(db, res.fill, made, tx); forgetAll(db); }
        made = null;
        viewsVerified = true;
        cachedViewDigestsHash = res.digestHash;
        cachedViewDigestsAt = head.hash;
        return { changed: changedOf(res.changed) };
      },
    };
  }

  // ---------- the owner's events: begin, then finish ----------
  //
  // Each owner action is built first, without writing: the events exactly as they will be stored
  // (actor, time, project, ref, about, class, payload). Begin returns them with a challenge over the
  // log head and a random nonce, single use, valid for 5 minutes. Finish verifies and appends them.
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
  // What the owner says of who is who, besides a name: with the faces he said it of (people.mjs).
  const linkOf = (project, { key, ...said }, act, request) => ({ kind: 'person_link', project, ref: key, about: null, class: 'P', payload: { act, ...said, request: requestMeta(request) } });
  const own = {
    verdict(input, request) {
      const v = validateVerdict(input || {});
      if (/^b\d+$/.test(v.target)) {
        const brow = db.prepare('SELECT id, project, class FROM branches WHERE id = ?').get(v.target);
        if (!brow) throw new Refusal({ field: 'target', fix: `version ${v.target} does not exist.` }, 404);
        const cls = input?.class === 'P' ? 'P' : (brow.class === 'P' ? 'P' : 'D');
        return { kind: 'verdict', project: brow.project, ref: v.target, about: null, class: cls, payload: { ...v, request: requestMeta(request) } };
      }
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
    // Letting one file of a clip go lets every file of it go, and what was held only for looking like it: one
    // event each, all signed at once.
    release(input, request) {
      const { asset = null, path: filePath = null, project = null } = input ?? {};
      if (!asset && !filePath) throw new Refusal({ field: 'asset', fix: 'give the asset id (or the file path) whose hold the owner releases.' });
      const letGo = (id, at = null, more = {}) => {
        const only = (x) => q.assetsAt.all(x).every((r) => r.asset === id);
        const paths = id ? [...new Set(store.assetPaths(id, null, { ever: true }).map((x) => x.path))].filter((x) => auth.holds.paths.has(x) && only(x)) : [];
        return { kind: 'hold', project, ref: null, about: id ? { asset: id } : null, class: 'N', payload: { asset: id, path: at, ...(paths.length ? { paths } : {}), release: true, ...more, request: requestMeta(request) } };
      };
      // A file let go by its path is free when nothing else holds it.
      const free = asset ? [asset] : store.assetsAt(filePath).filter((id) => !store.holdOf(id, null, (h, key) => key === `path:${filePath}`));
      const others = new Set(free.flatMap((id) => [...filesOf(store, id).keys()]).filter((id) => !free.includes(id) && store.heldOf(id)));
      const { apart, with: also } = letGoWith(store, [...free, ...others]);
      return [letGo(asset, filePath, apart.length ? { apart } : {}), ...[...others].map((id) => letGo(id)), ...[...also].map(([id, like]) => letGo(id, null, { like }))];
    },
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
    hold_answer(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.versionHoldDraft(OWNER, project, 'answer', rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    hold_lift(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.versionHoldDraft(OWNER, project, 'lift', rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    hold_decline(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.versionHoldDraft(OWNER, project, 'decline', rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    version(input, request) {
      const { project, ...rest } = input ?? {};
      const d = store.branchDraft(OWNER, project, rest);
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    project_title(input, request) {
      const { project, title } = input ?? {};
      needProject(project);
      if (typeof title !== 'string' || !singleLine(title, 200)) {
        throw new Refusal({ field: 'title', fix: 'title is a short single-line name for the film, up to 200 characters.' });
      }
      const clean = singleLine(title, 200);
      return { kind: 'project_title', project, ref: project, about: null, class: 'D', payload: { title: clean, request: requestMeta(request) } };
    },
    project_premise(input, request) {
      const { project, premise, class: cls } = input ?? {};
      needProject(project);
      if (cls !== undefined && cls !== 'D' && cls !== 'P') {
        throw new Refusal({ field: 'class', fix: 'class is "D" or "P".' });
      }
      const clean = checkPremise(premise, 'premise', { allowNull: true });
      return { kind: 'project_premise', project, ref: project, about: null, class: cls ?? 'D', payload: { premise: clean, request: requestMeta(request) } };
    },
    connector(input, request) {
      const c = validateConnector(input || {});
      if (c.project) needProject(c.project);
      return { kind: 'connector', project: c.project ?? null, ref: null, about: null, class: c.folder !== undefined ? 'N' : 'D', payload: { ...c, request: requestMeta(request) } };
    },
    ...Object.fromEntries(Object.entries(OWNER_LEVEL_OPS).map(([op, kind]) => [op, (input, request) => {
      if (op === 'fact' && isRangeFactInput(input)) {
        const d = store.rangeFactDraft(OWNER, input?.project, input);
        return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
      }
      const d = store.levelDraft(OWNER, kind, input ?? {});
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    }])),
    range_fact(input, request) {
      const d = store.rangeFactDraft(OWNER, input?.project, input ?? {});
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    range_fact_check(input, request) {
      const d = store.rangeFactCheckDraft(OWNER, input?.project, input ?? {});
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    note_status(input, request) {
      return store.noteStatusDraft(input ?? {}, request);
    },
    note_verify(input, request) {
      return store.noteStatusDraft(input ?? {}, request, { forceStatus: 'answered', forceVerified: true });
    },
    note_reopen(input, request) {
      return store.noteStatusDraft(input ?? {}, request, { forceStatus: 'open', forceVerified: false });
    },
    role_merge(input, request) {
      const d = store.roleMergeDraft(input ?? {});
      return { ...d, payload: { ...d.payload, request: requestMeta(request) } };
    },
    tag(input, request) {
      const { project, asset, tag } = input ?? {};
      needProject(project);
      if (typeof asset !== 'string' || !/^a[0-9a-f]{16}$/.test(asset) || !q.inProject.get(project, asset)) {
        throw new Refusal({ field: 'asset', fix: `no asset ${JSON.stringify(asset)} in project ${project}.` }, 404);
      }
      if (typeof tag !== 'string' || !tag.trim() || tag.trim().length > 64 || /[\r\n\0]/.test(tag)) {
        throw new Refusal({ field: 'tag', fix: 'tag is a short label up to 64 characters (e.g. "favourite", "reject", or a custom mark).' });
      }
      const clean = tag.trim().toLowerCase();
      return { kind: 'asset_tag', project, ref: null, about: { asset }, class: 'D', payload: { asset, tag: clean, remove: false, request: requestMeta(request) } };
    },
    untag(input, request) {
      const { project, asset, tag } = input ?? {};
      needProject(project);
      if (typeof asset !== 'string' || !/^a[0-9a-f]{16}$/.test(asset) || !q.inProject.get(project, asset)) {
        throw new Refusal({ field: 'asset', fix: `no asset ${JSON.stringify(asset)} in project ${project}.` }, 404);
      }
      if (typeof tag !== 'string' || !tag.trim() || tag.trim().length > 64 || /[\r\n\0]/.test(tag)) {
        throw new Refusal({ field: 'tag', fix: 'tag is a short label up to 64 characters.' });
      }
      const clean = tag.trim().toLowerCase();
      return { kind: 'asset_tag', project, ref: null, about: { asset }, class: 'D', payload: { asset, tag: clean, remove: true, request: requestMeta(request) } };
    },
    assign_work(input, request) {
      const { project, lane, scene, thread } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      const targetLane = checkTargetLane(lane, 'lane');
      const work = workFor(store, project, { scene, thread }) ?? {};
      return { kind: 'scene_work', project, ref: targetLane, about: null, class: 'D', payload: { lane: targetLane, ...work, by: 'owner', request: requestMeta(request) } };
    },
    ask_agent(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      // The shot a version lost, asked back (shot-back.mjs).
      if (input.shot_back !== undefined) return store.shotBackDraft(input, request);
      if (input.take_back !== undefined) {
        const bad = unknownFields(input, ['op', 'project', 'take_back'], { what: 'ask_agent with take_back' });
        if (bad.length) throw new Refusal(bad);
        const old = isStr(input.take_back) ? store.getAsk(input.take_back) : null;
        if (!old || old.project !== project) throw new Refusal({ field: 'take_back', fix: `no ask ${JSON.stringify(input.take_back)} in project ${project}: give an ask's id, like "k12".` }, 404);
        if (old.status !== 'open') throw new Refusal({ field: 'take_back', fix: `${old.id} is ${old.status === 'answered' ? 'answered' : 'taken back'} already.` }, 409);
        return {
          kind: 'agent_ask', project, ref_prefix: 'k', about: null, class: old.class,
          payload: { take_back: old.id, ...(old.lane ? { lane: old.lane } : {}), ...(old.role ? { role: old.role } : {}), ...(old.scene ? { scene: old.scene } : {}), request: requestMeta(request) },
        };
      }
      const ask = checkAskInput(input, store, project);
      return {
        kind: 'agent_ask', project, ref_prefix: 'k', about: null, class: ask.cls,
        payload: {
          text: ask.text,
          ...(ask.lane ? { lane: ask.lane } : {}),
          ...(ask.role ? { role: ask.role } : {}),
          ...(ask.scene ? { scene: ask.scene } : {}),
          ...(ask.branch ? { branch: ask.branch } : {}),
          ...(ask.at ? { at: ask.at } : {}),
          request: requestMeta(request),
        },
      };
    },
    name_person(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      const { person, name, cls, face } = checkPersonNameInput(input);
      // Asked who somebody is, and not now: cut0 does not ask of them again.
      if (input.later === true) return linkOf(project, laterFaces(store, project, input), 'later', request);
      const known = namedFace(store, project, { person, face });
      // A name somebody here has already: the same person, or two of one name. Only the owner knows.
      const twin = known && name ? namedAlike(store, project, { person, face, name }) : null;
      if (twin && input.same === true) return linkOf(project, joinedFaces(store, project, { person: twin, with: person, withFace: face }), 'join', request);
      if (twin && input.same !== false) throw new Refusal({ field: 'same', fix: `${name} is somebody in this film already. If they are one person send "same": true, and if they are two of one name "same": false.` }, 409);
      return {
        kind: 'person_name', project, ref: known?.key ?? person, about: null, class: cls,
        payload: { person: known?.key ?? person, name, ...(known ? { faces: known.faces } : {}), request: requestMeta(request) },
      };
    },
    // Two people of the film are one, and somebody in a clip is not who they were taken for (people.mjs).
    join_people(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      return linkOf(project, joinedFaces(store, project, input), 'join', request);
    },
    part_person(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      return linkOf(project, partedFaces(store, project, input), 'part', request);
    },
    name_place(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      const { cell, name, cls } = checkPlaceNameInput(input);
      return {
        kind: 'place_name', project, ref: cell, about: null, class: cls,
        payload: { cell, name, request: requestMeta(request) },
      };
    },
    asset_label(input, request) {
      const { project } = input ?? {};
      checkProjectId(project, 'project');
      needProject(project);
      const { asset, label, cls } = checkAssetLabelInput(input);
      if (!q.inProject.get(project, asset)) {
        throw new Refusal({ field: 'asset', fix: `no asset ${JSON.stringify(asset)} in project ${project}.` }, 404);
      }
      return {
        kind: 'asset_label', project, ref: asset, about: { asset }, class: cls,
        payload: { asset, label, request: requestMeta(request) },
      };
    },
  };
  const external = new Set();
  const signedForm = (d) => ({
    kind: d.kind, actor: 'owner', time: d.time, project: d.project ?? null, ref: d.ref ?? null,
    ...(d.ref_prefix ? { ref_prefix: d.ref_prefix } : {}), about: d.about ?? null, class: d.class, payload: d.payload,
  });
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
    const drafts = (Array.isArray(built) ? built : [built]).map((d) => ({ ...d, class: classFrom(db, { ...d, type: 'owner' }), time }));
    // What the owner marks private is kept private or refused, never stored where every agent reads it.
    const kept = { D: 0, P: 1, N: 2 };
    if (kept[input?.class] > 0 && drafts.some((d) => kept[d.class] < kept[input.class])) {
      throw new Refusal({ field: 'class', fix: `${op} has nothing that can be kept private: every agent may read it. Leave out class, and write in it only what they may know.` });
    }
    return drafts;
  };
  const draftOf = (op, input, request) => draftsOf(op, input, request)[0];

  // What cut0 writes to carry out an event of the owner's names it by its id. Only cut0's own writes
  // name one, and only one the owner wrote.
  const carriesOut = (env, event) => {
    if (event === undefined || event === null) return {};
    if (env.type !== 'daemon' || !q.ownerEvent.get(event)) throw new Error('owner_event is the id of an event the owner wrote, named by cut0 alone');
    return { owner_event: event };
  };

  const store = {
    db,
    fastPath,
    get verifiedKeyed() { return verified.keyed; },
    getPost,
    postUnder: (lane, key) => postUnder(lane, key).post,
    needProject,
    settingOf,
    settingsOf,
    hasHolds: () => auth.holds.all.size > 0,
    hasPasskey: () => auth.passkey,
    verifyChain,
    checkInParts: checkParts,
    keepTables,
    logTrouble: () => broken,
    head: () => ({ ...head }),

    // ---------- projects and folders ----------

    createProject(env, { id, title, owner_event } = {}) {
      checkProjectId(id, 'id');
      if (title !== undefined && !isStr(title)) throw new Refusal({ field: 'title', fix: 'title is a short name for the project.' });
      return tx(() => {
        if (q.project.get(id)) return { project: store.getProject(id), created: false };
        append({ ...env, project: id, ref: id }, 'project', { title: title ?? id, ...carriesOut(env, owner_event) });
        return { project: store.getProject(id), created: true };
      });
    },
    getProject(id) {
      const row = q.project.get(id);
      if (!row) return null;
      const times = [row.last_worked, store.activity?.lastProjectTime?.(id) ?? null, q.lastJob.get(id)?.time ?? null].filter(Boolean);
      const last_worked = times.length ? times.reduce((a, b) => (a > b ? a : b)) : null;
      // What it holds is counted when it is asked for: most who ask want its title.
      return {
        id: row.id, title: row.title, actor: row.actor, time: row.time, last_worked,
        get assets() { return { ...holdsOf(id).assets }; },
        get no_file() { const { no_file } = holdsOf(id); return no_file && { ...no_file }; },
        settings: settingsOf(id),
      };
    },
    // undone: also the films the owner took back as cut0 had made them by itself (setup/offers.mjs).
    listProjects({ undone = false } = {}) {
      const gone = new Set(undone ? [] : db.prepare(`SELECT project FROM events INDEXED BY events_owner WHERE actor_type = 'owner' AND kind = 'connector'
        AND json_extract(payload, '$.source') = 'setup' AND json_extract(payload, '$.undo') = 'film'`).all().map((r) => r.project));
      return db.prepare('SELECT id FROM projects ORDER BY event').all().filter((r) => !gone.has(r.id)).map((r) => store.getProject(r.id));
    },
    getProjectPremise(id) {
      const row = q.project.get(id);
      if (!row || !row.premise) return null;
      return {
        text: row.premise,
        by: row.premise_by ?? null,
        by_type: row.premise_by_type ?? null,
        at: row.premise_at ?? null,
        class: row.premise_class ?? 'D',
        event: row.premise_event ?? null,
      };
    },
    setProjectPremise(env, project, input) {
      needProject(project);
      const raw = typeof input === 'string' ? { premise: input } : (input ?? {});
      const textVal = raw.premise !== undefined ? raw.premise : raw.text;
      const clean = checkPremise(textVal, 'premise', { allowNull: env.type === 'owner' });
      const cls = raw.class ?? 'D';
      if (cls !== 'D' && cls !== 'P') throw new Refusal({ field: 'class', fix: 'class is "D" or "P".' });
      return tx(() => append({ ...env, project, ref: project, class: cls }, 'project_premise', { premise: clean }));
    },

    addFolder(env, project, { path: folderPath, reference = false, owner_event }) {
      needProject(project);
      return tx(() => {
        const seen = db.prepare('SELECT 1 FROM folders WHERE project = ? AND path = ?').get(project, folderPath);
        if (!seen) append({ ...env, project, class: 'N' }, 'folder', { path: folderPath, reference: !!reference, ...carriesOut(env, owner_event) });
        return { added: !seen };
      });
    },
    // The folders of a film. ever: with those taken out of it, whose files a clip that stays is read from.
    folders(project, { ever = false } = {}) {
      return db.prepare(`SELECT path, reference FROM ${ever ? 'main.' : ''}folders WHERE project = ? ORDER BY event`).all(project).map((f) => ({ path: f.path, reference: !!f.reference }));
    },
    allFolders({ ever = true } = {}) { return db.prepare(`SELECT DISTINCT path FROM ${ever ? 'main.' : ''}folders`).all().map((r) => r.path); },

    // ---------- assets ----------

    recordAsset(env, project, { id, path: assetPath, reference = false, type, probe }) {
      needProject(project);
      return tx(() => {
        const created = !q.asset.get(id);
        if (created) append({ ...env, project, ref: id, class: 'D' }, 'asset', { type, probe });
        const at = q.assetPath.get(project, assetPath);
        const moved = !at || at.asset !== id || !!at.reference !== !!reference;
        if (moved) append({ ...env, project, ref: id, class: 'N', about: { asset: id } }, 'asset-path', { path: assetPath, reference: !!reference });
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
    assetPaths(id, project, { ever = false } = {}) {
      // ever: where its files were found in any film, also one it is out of.
      return (ever ? q.everAt.all(id) : project ? q.assetPathsIn.all(id, project) : q.assetPaths.all(id)).map((r) => ({ project: r.project, path: r.path, reference: !!r.reference }));
    },
    assetFirstPaths(project) {
      const map = new Map();
      for (const r of db.prepare('SELECT asset, path FROM asset_paths WHERE project = ? ORDER BY event').all(project)) {
        if (!map.has(r.asset)) map.set(r.asset, r.path);
      }
      return map;
    },
    assetTags(project, asset = null) {
      if (asset !== null) {
        return db.prepare('SELECT tag FROM asset_tags WHERE project = ? AND asset = ? ORDER BY tag').all(project, asset).map((r) => r.tag);
      }
      const map = new Map();
      for (const r of db.prepare('SELECT asset, tag FROM asset_tags WHERE project = ? ORDER BY asset, tag').all(project)) {
        if (!map.has(r.asset)) map.set(r.asset, []);
        map.get(r.asset).push(r.tag);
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
    // Every path cut0 knows, also of what was taken out: they are withheld from agents (door-filter.mjs).
    allPaths() {
      return [...db.prepare('SELECT path FROM main.asset_paths').all().map((r) => r.path), ...store.allFolders()];
    },

    // ---------- holds, keyed by the file (content id and real path), never by post ----------

    hold(env, { asset = null, path: filePath = null, hold, project = null }) {
      return tx(() => {
        const at = filePath ? q.assetsAt.all(filePath).map((r) => r.asset) : [];
        const targets = at.length ? new Set(asset ? [asset, ...at] : at) : new Set([asset]);
        for (const a of targets) checkRanges(store.holdOf(a, filePath), hold);
        return append({ ...env, project, class: 'N', about: asset ? { asset } : undefined }, 'hold', { asset, path: filePath, hold });
      });
    },
    ownerRelease(input, request) { return writeOwner(draftsOf('release', input, request))[0]; },
    ownerHold(input, request) { return writeOwner([draftOf('hold', input, request)])[0]; },
    // except(hold, key): the holds that do not count.
    holdOf(asset, filePath, except = () => false) {
      const { all, paths, byAsset } = auth.holds;
      if (!all.size) return null;
      let h = null;
      if (asset) for (const k of byAsset.get(asset) ?? []) if (!except(all.get(k), k)) h = mergeHolds(h, all.get(k).hold, { cap: false });
      if (paths.size) {
        const at = asset ? q.pathsOf.all(asset).map((r) => r.path) : [];
        for (const p of filePath ? [filePath, ...at] : at) {
          const v = paths.get(p);
          if (v && !(asset && v.asset === asset) && !except(v, `path:${p}`)) h = mergeHolds(h, v.hold, { cap: false });
        }
      }
      if (!asset && filePath && Array.isArray(h) && h.length > HOLD_RANGES) {
        const v = paths.get(filePath);
        const owners = new Set([v?.asset, ...q.assetsAt.all(filePath).map((r) => r.asset)].filter(Boolean));
        if (owners.size === 1) {
          const [only] = owners;
          for (const k of byAsset.get(only) ?? []) h = mergeHolds(h, all.get(k).hold, { cap: false });
        }
      }
      return capHold(h);
    },
    // Holds each other file of the clip this one is of as this one is held, where it is not yet.
    holdFilesOf(asset, project = null) {
      tx(() => { for (const p of holdsToAdd(store, asset)) append({ ...DAEMON, project, class: 'N', about: { asset: p.asset } }, 'hold', p); });
    },
    // Every file held now, in whole or in part, by the same holds heldOf goes by.
    filesHeld: () => [...new Set([...auth.holds.byAsset.keys(), ...[...auth.holds.paths.keys()].flatMap((x) => store.assetsAt(x))])],
    // Whether the owner let one of these two go as no copy of the other.
    letApart: (a, b) => auth.holds.apart.has(pairKey(a, b)),
    assetsAt: (filePath) => q.assetsAt.all(filePath ?? null).map((r) => r.asset),
    heldOf(asset) {
      if (heldMemo.at !== head) { heldMemo.at = head; heldMemo.of.clear(); }
      if (!heldMemo.of.has(asset)) {
        const h = store.holdOf(asset, null);
        if (Array.isArray(h)) { h.forEach((r) => Object.freeze(r)); Object.freeze(h); }
        heldMemo.of.set(asset, h);
      }
      return heldMemo.of.get(asset);
    },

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
      const signed = proof.verify ? proof.verify(entry) : {};
      return writeOwner(entry.drafts, (i) => ({ type: proof.type, v: 1, head: entry.head, nonce: entry.nonce, batch: entry.hashes, index: i, ...signed }));
    },
    // What a press of the owner's that stands (claude-code/every-folder.mjs) lets cut0 do without another.
    // The same events as by a press of its own, but written by cut0, and each names the one it rests on.
    carry(press, drafts) {
      return tx(() => drafts.map((d, i) => {
        d.check?.(drafts.slice(0, i));
        const { request, ...payload } = d.payload;
        return append({ ...DAEMON, project: d.project ?? null, ref: d.ref ?? null, class: d.class }, d.kind, { ...payload, ...carriesOut(DAEMON, press) });
      }));
    },
    ownerOp(name, build) {
      if (Object.hasOwn(own, name) && !external.has(name)) throw new Error(`owner op ${name} is the store's own`);
      external.add(name);
      own[name] = build;
    },
    ownerPasskey(payload, proof) {
      if (proof?.type !== 'registration') throw new Refusal({ field: 'proof', fix: 'a passkey is registered with its registration as proof.' }, 401);
      return writeOwner([{ kind: 'passkey', project: null, ref: null, about: null, class: 'N', time: new Date().toISOString(), payload: plain(payload) }], () => proof)[0];
    },

    // ---------- extractor runs and observations ----------

    startRun(env, project, { asset = null, params = {} } = {}) {
      return tx(() => append({ ...env, project, ref: (id) => `r${id}`, about: asset ? { asset } : undefined, class: 'D' }, 'run', { params })).ref;
    },
    observe(runId, items) {
      const run = q.runAtAll.get(runId);
      if (!run) throw new Error(`no run ${runId}`);
      const env = { actor: run.extractor, type: 'extractor', tool: run.tool, version: run.version, project: run.project, run: runId };
      return appendEvents(items.map((o) => ({
        env: {
          ...env, ref: (id) => `o${id}`, about: o.about ?? (run.asset ? { asset: run.asset } : undefined),
          class: o.class ?? 'D', derived: o.derived ?? [],
        },
        kind: 'observation',
        payload: { name: o.name, value: o.value, ...(o.text ? { text: o.text } : {}) },
      }))).map((ev) => ev.ref);
    },
    getObservation(id) { return observationOut(q.observation.get(id)); },
    getRun(id) {
      const r = q.run.get(id);
      return r ? { id: r.id, time: r.time, project: r.project, extractor: r.extractor, tool: r.tool, version: r.version, params: json(r.params), asset: r.asset } : null;
    },
    listObservations({ project, asset, name, prefix, run, overlap, latest = true, full = false, limit = 5000 } = {}) {
      // The newest run of each name on each clip is looked up once, not once for each record: a clip's
      // records grow with every read of a library, and that search would grow with their square.
      const newestOf = (p, a, n) => {
        const at = newestRun(p, a, n);
        return at && (!LATEST_WITH[n] || newestRun(p, a, LATEST_WITH[n]) === at) ? at : null;
      };
      if (latest && project && asset && name) {
        const at = newestOf(project, asset, name);
        if (!at || (run && run !== at)) return [];
        run = at;
        latest = false;
      }
      const where = [];
      const args = [];
      if (project) { where.push('o.project = ?'); args.push(project); }
      if (asset) { where.push('o.asset = ?'); args.push(asset); }
      if (name) { where.push('o.name = ?'); args.push(name); }
      if (prefix) { where.push('o.name LIKE ?'); args.push(`${prefix}%`); }
      if (run) { where.push('o.run = ?'); args.push(run); }
      if (overlap) { where.push('o.in_s < ? AND o.out_s > ?'); args.push(overlap[1], overlap[0]); }
      const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const byRuns = rowsByRun(db, 'o');
      let rows;
      if (latest) {
        const newest = db.prepare(`SELECT DISTINCT o.project, o.asset, o.name FROM observations o ${filter}`).all(...args)
          .map((k) => [k.project, k.asset, k.name, newestOf(k.project, k.asset, k.name)]).filter((k) => k[3]);
        rows = newest.length ? db.prepare(`SELECT o.* FROM json_each(?) n CROSS JOIN ${byRuns.from}
          ON o.run = n.value ->> 3 AND o.asset IS n.value ->> 1 AND o.project = n.value ->> 0 AND o.name = n.value ->> 2
          WHERE ${[...where, byRuns.stays].join(' AND ')} ORDER BY o.asset, o.in_s, o.event LIMIT ?`).all(JSON.stringify(newest), ...args, limit) : [];
      } else {
        rows = db.prepare(`SELECT o.* FROM ${run ? `${byRuns.from} WHERE ${[...where, byRuns.stays].join(' AND ')}` : `observations o ${filter}`} ORDER BY o.asset, o.in_s, o.event LIMIT ?`).all(...args, limit);
      }
      return rows.map((r) => observationOut(r, { full }));
    },

    // ---------- claims ----------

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
      return appendEvents(clean.map((c) => ({
        env: { ...env, project, ref: (id) => `c${id}`, about: c.about ?? undefined, class: c.class, derived: c.evidence },
        kind: 'claim',
        payload: {
          subject: c.subject, predicate: c.predicate, value: c.value, confidence: c.confidence, basis: c.basis, how: c.how,
          evidence: c.evidence, supersedes: c.supersedes,
        },
      }))).map((ev) => ev.ref);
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

    recordExport(env, project, { name, file: exportFile, sha256: sha, info }) {
      needProject(project);
      return tx(() => append({ ...env, project, ref: (id) => `x${id}` }, 'export', { name, file: exportFile, sha256: sha, info }));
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

    mintToken(env, { lane, scopes, budget = {}, note = null, expires = null, classes = null, tools = null, owner_event }) {
      checkLane(lane);
      if (expires !== null && !Number.isFinite(Date.parse(expires))) throw new Error('expires is an ISO time');
      if (expires !== null && [].concat(scopes).includes('tokens')) throw new Error('a token that expires has no tokens scope');
      if (classes !== null && !(Array.isArray(classes) && classes.every((c) => ['D', 'P'].includes(c)))) throw new Error('classes is a list of D and P');
      if (tools !== null && !(Array.isArray(tools) && tools.length && tools.every((t) => typeof t === 'string' && /^[a-z_]{1,64}$/.test(t)))) throw new Error('tools is a non-empty list of tool names');
      const raw = `cut0_${crypto.randomBytes(24).toString('base64url')}`;
      const hash = sha256(raw);
      const owned = carriesOut(env, owner_event);
      tx(() => {
        if ([...auth.tokens.values()].some((t) => t.lane === lane && !t.revoked)) append({ ...env, class: 'N', ref: lane }, 'revoke', { lane, replaced: true, ...owned });
        append({ ...env, class: 'N', ref: lane }, 'token', { hash, lane, scopes, budget, note, ...(expires ? { expires } : {}), ...(classes ? { classes } : {}), ...(tools ? { tools } : {}), ...owned });
      });
      return { token: raw, lane, scopes, budget, ...(expires ? { expires } : {}), ...(classes ? { classes } : {}), ...(tools ? { tools: [...tools] } : {}) };
    },
    tokenFor(raw) {
      if (typeof raw !== 'string' || !raw.startsWith('cut0_')) return null;
      const t = auth.tokens.get(sha256(raw));
      if (!t || t.revoked || (t.expires && Date.now() >= Date.parse(t.expires))) return null;
      return { lane: t.lane, scopes: [...t.scopes], budget: { ...t.budget }, event: t.event, ...(t.classes ? { classes: [...t.classes] } : {}), ...(t.tools ? { tools: [...t.tools] } : {}) };
    },
    // Whether the key an event made still holds: a call that waits asks again before it answers.
    keyHolds(event) {
      for (const t of auth.tokens.values()) if (t.event === event) return !t.revoked && !(t.expires && Date.now() >= Date.parse(t.expires));
      return false;
    },
    // The lane of a key cut0 made, ended or not, or null: how a refused call is told by its chat (chats.mjs).
    laneOfKey(raw) { return typeof raw === 'string' && raw.startsWith('cut0_') ? auth.tokens.get(sha256(raw))?.lane ?? null : null; },
    revokeTokens(env, { lane, token, owner_event }) {
      return tx(() => append({ ...env, class: 'N', ref: lane ?? null }, 'revoke', { ...(token ? { hash: sha256(token) } : { lane: checkLane(lane) }), ...carriesOut(env, owner_event) }));
    },
    tokens() { return [...auth.tokens.values()].sort((a, b) => a.event - b.event).map((t) => ({ lane: t.lane, scopes: [...t.scopes], budget: { ...t.budget }, time: t.time, revoked: t.revoked, revokedAt: t.revokedAt ?? null, note: t.note, expires: t.expires, by: t.actor, ...(t.classes ? { classes: [...t.classes] } : {}), ...(t.tools ? { tools: [...t.tools] } : {}) })); },
    tokensAt() { return auth.at; },
    countSince(actor, kinds, since) {
      return db.prepare(`SELECT count(*) AS n FROM events WHERE actor = ? AND kind IN (${kinds.map(() => '?').join(', ')}) AND time >= ?`).get(actor, ...kinds, since).n;
    },

    // ---------- posts (the review board) ----------

    addPost(env, p, files = []) {
      const lane = env.actor;
      needProject(p.project);
      const postKey = p.key ?? autoKey(p);
      return tx(() => {
        const under = postUnder(lane, postKey);
        if (under.post) return { post: under.post, duplicate: true };
        if (p.supersedes) {
          const target = q.postRow.get(p.supersedes);
          if (!target) throw new Refusal({ field: 'supersedes', fix: `post ${p.supersedes} does not exist: give the id your earlier post's reply returned.` });
          if (target.lane !== lane) throw new Refusal({ field: 'supersedes', fix: `post ${p.supersedes} belongs to lane ${target.lane}; a lane supersedes only its own posts.` }, 403);
          if (target.superseded_by && !isBack(getPost(target.id))) throw new Refusal({ field: 'supersedes', fix: `post ${p.supersedes} is already superseded by ${target.superseded_by}: supersede ${target.superseded_by} instead.` });
        }
        const payload = {
          lane, kind: p.kind, title: p.title, body: p.body ?? '', media: p.media ?? [],
          made: p.made ?? {}, detail: p.detail ?? {}, key: under.key,
        };
        const before = p.supersedes ?? under.again;
        if (before) payload.supersedes = before;
        if (p.where) payload.where = p.where;
        // The scene the post is about, when the agent named one the project has.
        if (p.scene) payload.scene = p.scene;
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
      if (cp.project !== undefined && cp.project !== null && typeof cp.project !== 'string') problems.push({ field: 'project', fix: 'project must be a project id.' });
      if (cp.scene !== undefined && cp.scene !== null && typeof cp.scene !== 'string') problems.push({ field: 'scene', fix: 'scene must be a scene id or null.' });
      if (problems.length) throw new Refusal(problems);
      const payload = { done: cp.done ?? '', next: cp.next ?? '', open_questions: cp.open_questions ?? [], files: cp.files ?? [] };
      if (cp.cursor !== undefined) payload.cursor = cp.cursor;
      if (typeof cp.project === 'string' && cp.project) payload.project = cp.project;
      if (cp.scene !== undefined) payload.scene = cp.scene;
      return tx(() => append({ ...env, ...(payload.project ? { project: payload.project } : {}) }, 'checkpoint', payload));
    },

    postMediaUpdate(postId, n, info) {
      const post = q.postRow.get(postId);
      if (!post || !db.prepare('SELECT 1 FROM media WHERE post = ? AND n = ?').get(postId, n)) throw new Refusal({ field: 'media', fix: `no media ${n} on post ${postId}.` });
      return tx(() => append({ ...DAEMON, project: post.project, ref: postId, class: 'N' }, 'post-media', { ...info, n }));
    },

    ownerAnswer(input, request) { return writeOwner([draftOf('answer', input, request)])[0]; },
    ownerConfirm(input, request) { return writeOwner([draftOf('confirm', input, request)])[0]; },
    ownerComment(input, request) { return writeOwner([draftOf('comment', input, request)])[0]; },
    relay(lane, input, { model = null } = {}) {
      const post = getPost(input?.post);
      const r = validateRelay(input || {}, post);
      const cleanModel = typeof model === 'string' && model.trim() ? singleLine(model, 120) : null;
      return tx(() => append({ actor: 'relayed', type: 'agent', project: post.project, ref: post.id }, 'answer', { ...r, relayed_by: lane, ...(cleanModel ? { model: cleanModel } : {}) }));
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

    // The last time an older log was put in the place of a longer one, { end, time }, or null.
    wentBack(at) { back = at ?? null; },
    // The time that is in no log since: from its last event then to when it was put back.
    lostSpan: () => (back ? { from: db.prepare('SELECT time FROM events WHERE id <= ? ORDER BY id DESC LIMIT 1').get(back.end)?.time ?? '', to: back.time } : null),
    // Where a lane goes on in its inbox: { from }, and with line when the log went back since it last
    // read it. after: the place it names, or its last checkpoint's. A place from before that is not
    // one in this log: the events after the end it was put back to are others now.
    inboxPlace(lane, after = null, { tell = false } = {}) {
      const own = q.laneRow.get(lane)?.cursor ?? 0;
      const calls = (sql) => db.prepare(`SELECT 1 FROM calls WHERE lane = ? AND ${sql} LIMIT 1`).get(lane, back.time);
      const since = !!back && !toldBack.has(lane) && !calls("time > ? AND status < 400 AND tool IN ('board_inbox', 'lane_resume')");
      const end = since ? Math.min(back.end, head.id) : head.id;
      const asked = after ?? own;
      const past = asked > end;
      const from = past ? (own > end ? 0 : own) : asked;
      if (!past && !(since && calls('time <= ?'))) return { from };
      if (tell) toldBack.add(lane);
      return {
        from,
        line: `The log went back${since ? `: an older backup was put in its place on ${back.time}` : ''}. ${since ? `What was written after its event ${end} then is not in it` : `It ends at event ${end}`}${past ? `, so ${asked} is no place in it, and this begins ${from ? `after your last checkpoint's, ${from}` : 'at its start'}` : ''}. Posts, claims and answers of yours from after that backup are gone: read what you go on from again.`,
      };
    },

    inbox(lane, after = 0, limit = 100) {
      const roleObj = store.roleOfLane?.(lane) ?? null;
      const roleKeyStr = roleObj?.role ?? null;
      const wRow = store.activeWorkOf?.(lane) ?? store.workOf?.(lane) ?? null;
      const workJoin = store.workOfLane?.(lane) ?? null;
      const workProject = wRow?.project ?? workJoin?.project ?? null;
      const films = heard() ? JSON.stringify(heard()) : null;
      const workParts = JSON.stringify(workProject ? [...store.askPartsOf(workProject, lane)] : []);
      const rows = db.prepare(`WITH mine AS (SELECT id, json_extract(data, '$.option.decision') AS answers FROM branches WHERE author = ?),
        asked AS (SELECT id FROM decisions WHERE author = ? UNION SELECT answers FROM mine WHERE answers IS NOT NULL
          UNION SELECT o.decision FROM options o WHERE json_extract(o.data, '$.branch') IN (SELECT id FROM mine)),
        ruled AS (SELECT p.id FROM precedents p WHERE p.decision IN (SELECT id FROM asked)
          OR EXISTS (SELECT 1 FROM json_each(p.data, '$.branches') j WHERE j.value IN (SELECT id FROM mine)))
        SELECT e.* FROM events e WHERE e.id > ? AND (
          (e.kind IN ('answer', 'comment') AND e.actor IN (${OWNER_VOICES.map(() => '?').join(', ')}) AND e.ref IN (SELECT id FROM posts WHERE lane = ?))
          OR (e.kind = 'verdict' AND (e.ref IN (SELECT id FROM claims WHERE author = ?) OR e.ref IN (SELECT id FROM mine)))
          OR (e.kind = 'version_state' AND e.actor_type = 'owner' AND json_type(e.payload, '$.verdict') IS NOT NULL AND e.ref IN (SELECT id FROM mine))
          OR (e.kind = 'version_result' AND json_extract(e.payload, '$.branch') IN (SELECT id FROM mine)
            AND EXISTS (SELECT 1 FROM json_each(e.payload, '$.rules') j WHERE json_extract(j.value, '$.breaks') > 0
              AND (json_type(j.value, '$.kept') IS NOT NULL OR json_type(j.value, '$.locked') IS NOT NULL)))
          OR (e.kind = 'precedent' AND (e.ref IN (SELECT id FROM ruled)
            OR EXISTS (SELECT 1 FROM json_each(e.payload, '$.supersedes') s WHERE s.value IN (SELECT id FROM ruled))))
          OR (e.kind = 'version_hold' AND (json_extract(e.payload, '$.to') = ? OR e.ref IN (SELECT id FROM mine)))
          OR (e.kind = 'lift' AND json_extract(e.payload, '$.proposal') IN (SELECT id FROM level_records WHERE kind = 'lift_proposal' AND author = ?))
          OR (e.kind = 'agent_ask' AND (
            json_extract(e.payload, '$.lane') = ?
            OR (json_extract(e.payload, '$.lane') IS NULL AND ? IS NOT NULL AND json_extract(e.payload, '$.role') = ? AND (? IS NULL OR e.project = ?))
            OR (json_extract(e.payload, '$.lane') IS NULL AND json_extract(e.payload, '$.role') IS NULL AND e.project = ? AND json_extract(e.payload, '$.scene') IN (SELECT value FROM json_each(?)))
          ))) AND (? IS NULL OR e.project IS NULL OR e.project IN (SELECT value FROM json_each(?)))
        ORDER BY e.id LIMIT ?`).all(lane, lane, after, ...OWNER_VOICES, lane, lane, lane, lane, lane, roleKeyStr, roleKeyStr, workProject, workProject, workProject, workParts, films, films, limit + 1);
      const more = rows.length > limit;
      const versionAt = db.prepare('SELECT label, scene, class FROM branches WHERE id = ?');
      const items = rows.slice(0, limit).map((r) => {
        r.class = eventClass(db, r.id, r.class);
        const { id, ...v } = voice(r.id, r.time, r.actor, r.payload);
        if (r.kind === 'precedent') {
          const model = v.model ?? (v.relayed_by ? store.activity?.laneModel?.(v.relayed_by) ?? null : null);
          return { event: id, type: 'precedent', project: r.project, precedent: r.ref, class: r.class, ...v, model: model ?? null };
        }
        if (r.kind === 'version_hold') {
          return { event: id, type: 'version_hold', project: r.project, branch: r.ref, class: r.class, ...v };
        }
        if (r.kind === 'agent_ask') {
          const { take_back: back, ...rest } = v;
          return { event: id, type: 'agent_ask', project: r.project, ask: back ?? r.ref, class: r.class, ...rest, ...(back ? { taken_back: true } : {}) };
        }
        // What a version this lane made breaks of what the owner keeps (keeps.mjs), found by cut0 as the
        // version appeared or changed.
        if (r.kind === 'version_result') {
          const b = versionAt.get(v.branch);
          const broke = (v.rules ?? []).filter((x) => x.breaks > 0 && (x.kept || x.locked));
          return {
            event: id, type: 'keep_broken', project: r.project, branch: v.branch, label: b?.label ?? null, scene: b?.scene ?? null, time: v.time, author: v.author, class: b?.class ?? r.class,
            broken: broke.filter((x) => x.kept).map((x) => ({ check: x.check, ...x.kept })), locked: broke.filter((x) => x.locked).map((x) => ({ check: x.check, ...x.locked })),
            line: broke.map((x) => x.line).join(' '),
          };
        }
        // The owner's verdict on a version this lane made, whichever action wrote it. A verdict he
        // took back reads as verdict null.
        if (r.kind === 'version_state' || (r.kind === 'verdict' && /^b\d+$/.test(r.ref))) {
          const b = versionAt.get(r.ref);
          const said = r.kind === 'verdict' ? { status: v.verdict, text: v.note ?? null } : v.verdict;
          const since = said ? sinceSaid(versionShotsOf(store).changedSince(r.ref, saidWhen(id))) : null;
          return {
            event: id, type: 'verdict', project: r.project, branch: r.ref, label: b?.label ?? null, scene: b?.scene ?? null, time: v.time, author: v.author,
            verdict: said?.status ?? null, note: said?.text ?? null, ...(since ? { changed_since: since } : {}), class: r.class === 'P' || b?.class === 'P' ? 'P' : r.class, proof: v.proof, ...(v.unverified ? { unverified: true } : {}),
          };
        }
        if (r.kind === 'lift') {
          const { declined, from: _f, ...rest } = v;
          return { event: id, type: 'lift', project: r.project, outcome: declined ? 'declined' : 'lifted', ...(r.class === 'D' ? {} : { class: r.class }), ...rest };
        }
        const target = r.kind === 'verdict' ? q.claim.get(r.ref) : q.postRow.get(r.ref);
        const about = r.kind === 'verdict' ? { claim: r.ref, predicate: target?.predicate, subject: target?.subject } : { post: r.ref, post_title: target?.title, post_kind: target?.kind };
        const answerModel = r.kind === 'answer' ? { model: (v.model ?? (v.relayed_by ? store.activity?.laneModel?.(v.relayed_by) ?? null : null)) ?? null } : {};
        return { event: id, type: r.kind, project: r.project, ...about, ...v, ...answerModel };
      });
      return { lane, after, next: items.length ? items[items.length - 1].event : after, more, items };
    },
    lane(name) { return q.laneRow.get(name) ?? null; },
    lastCheckpoint(lane) {
      const row = db.prepare('SELECT * FROM checkpoints WHERE lane = ? ORDER BY event DESC LIMIT 1').get(lane);
      return row ? { event: row.event, time: row.time, ...JSON.parse(row.data) } : null;
    },
    reportedPartOf(lane) {
      if (typeof lane !== 'string' || !lane) return null;
      const row = db.prepare("SELECT event, time, data FROM checkpoints WHERE lane = ? AND json_type(data, '$.scene') IS NOT NULL ORDER BY event DESC LIMIT 1").get(lane);
      if (!row) return null;
      let d;
      try { d = JSON.parse(row.data); } catch { return null; }
      if (d.scene === null || typeof d.scene !== 'string' || typeof d.project !== 'string') return null;
      const sc = store.sceneRow?.(d.project, d.scene);
      if (!sc || sc.status !== 'live' || sc.ended) return null;
      return { event: row.event, time: row.time, project: d.project, scene: d.scene, scene_name: sc.name ?? null, reported: true };
    },
    activeWorkOf(lane) {
      if (typeof lane !== 'string' || !lane) return null;
      const assigned = store.workOf?.(lane) ?? null;
      const hasAssigned = !!(assigned && (assigned.scene || assigned.thread));
      const reported = store.reportedPartOf(lane);
      if (reported && (!hasAssigned || (assigned.project === reported.project && reported.event > assigned.event))) {
        return {
          project: reported.project,
          scene: reported.scene,
          ...(reported.scene_name ? { scene_name: reported.scene_name } : {}),
          thread: hasAssigned ? (assigned.thread ?? null) : null,
          run: hasAssigned ? (assigned.run ?? null) : null,
          by: 'agent',
          reported: true,
          time: reported.time,
          event: reported.event,
        };
      }
      if (!hasAssigned) return null;
      const sc = assigned.scene ? store.sceneRow?.(assigned.project, assigned.scene) : null;
      return {
        project: assigned.project,
        scene: assigned.scene ?? null,
        ...(sc && sc.status === 'live' && !sc.ended && sc.name ? { scene_name: sc.name } : {}),
        thread: assigned.thread ?? null,
        run: assigned.run ?? null,
        by: assigned.by ?? null,
        time: assigned.time,
        event: assigned.event,
      };
    },
    listReportedParts(project) {
      const rows = db.prepare(`
        SELECT c.lane, c.event, c.time, c.data
        FROM checkpoints c
        JOIN (
          SELECT lane, max(event) AS event
          FROM checkpoints
          WHERE json_type(data, '$.scene') IS NOT NULL
          GROUP BY lane
        ) m ON c.lane = m.lane AND c.event = m.event
        ORDER BY c.event
      `).all();
      const out = [];
      for (const r of rows) {
        let d;
        try { d = JSON.parse(r.data); } catch { continue; }
        if (d.project !== project || typeof d.scene !== 'string') continue;
        const sc = store.sceneRow?.(project, d.scene);
        if (!sc || sc.status !== 'live' || sc.ended) continue;
        out.push({ lane: r.lane, event: r.event, time: r.time, project, scene: d.scene, scene_name: sc.name ?? null, reported: true });
      }
      return out;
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

    // privateTypes: the types whose class P records are searched too, beside classes.
    search({ text, project, types, classes = ['D'], privateTypes = [], limit = 50, any = false, reasons = false } = {}) {
      const from = reasons ? 'reason_search' : 'search';
      const terms = String(text ?? '').match(/[\p{L}\p{N}_]+/gu) ?? [];
      if (!terms.length) return [];
      const stem = (t) => t.replace(/(?:ings?|ed|es|s|ly)$/, '');
      // What is seen and heard is indexed as macOS names it, so a word cut0 says for it asks for that name too.
      const named = (t, begins = false) => (reasons ? [] : namesSaid(t, begins).map((n) => `"${n}"`));
      const match = any
        ? [...new Set(terms.slice(0, 64).map((t) => t.toLowerCase()))].flatMap((t) => [`"${t}"`, ...(t.length >= 5 && stem(t).length >= 4 ? [`"${stem(t)}"*`] : []), ...(STOP.has(t) ? [] : named(t))]).join(' OR ')
        : terms.slice(0, 12).map((t, i, a) => {
          const begins = i === a.length - 1 && t.length >= 3;
          return `(${[`"${t}"${begins ? '*' : ''}`, ...named(t, begins)].join(' OR ')})`;
        }).join(' AND ');
      // The words of a clip that is out of its film are not found; why a version was made still is.
      const where = [`${from} MATCH ?`, ...(reasons ? [] : [STAYS('search')])];
      const args = [match];
      if (project) { where.push("(project = ? OR project = '')"); args.push(project); }
      if (types?.length) { where.push(`type IN (${types.map(() => '?').join(', ')})`); args.push(...types); }
      where.push(`(class IN (${classes.map(() => '?').join(', ')})${privateTypes.length ? ` OR (class = 'P' AND type IN (${privateTypes.map(() => '?').join(', ')}))` : ''})`);
      args.push(...classes, ...privateTypes);
      return db.prepare(`SELECT ref, type, class, project, asset, bm25(${from}) AS score FROM ${from} WHERE ${where.join(' AND ')} ORDER BY score LIMIT ?`)
        .all(...args, limit);
    },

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
    // for no step before them.
    waitedFor: (kind, project) => db.prepare(`SELECT count(*) AS clips, count(CASE WHEN status = 'running' OR waiting = 0 THEN 1 END) AS ready, min(coalesce(started, created)) AS since
      FROM jobs WHERE kind = ? AND project = ? AND status IN ('queued', 'running') AND tier < ${LATER_TIER}`).get(kind, project),
    // only: of these kinds, for new footage, where all else is held back: what waits of another kind does not go
    // before them then, only what runs. not: a kind that is left out.
    nextJob(resources = RESOURCES, { only = null, not = null } = {}) {
      if (only) {
        const kinds = JSON.stringify(only);
        const first = db.prepare("SELECT 1 FROM jobs WHERE tier < ? AND (status = 'running' OR (status = 'queued' AND kind IN (SELECT value FROM json_each(?)))) LIMIT 1").get(FIRST_ANALYSIS_TIER, kinds);
        return jobOut(db.prepare(`SELECT * FROM jobs WHERE status = 'queued' AND waiting = 0 AND tier <= ? AND resource IN (SELECT value FROM json_each(?)) AND kind IN (SELECT value FROM json_each(?)) ORDER BY tier, id LIMIT 1`)
          .get(first ? FIRST_ANALYSIS_TIER - 1 : LATER_TIER - 1, JSON.stringify(resources), kinds));
      }
      const media = db.prepare("SELECT 1 FROM jobs WHERE status IN ('queued', 'running') AND tier < ? LIMIT 1").get(FIRST_ANALYSIS_TIER);
      const most = LATER_TIER - 1;
      const top = media ? FIRST_ANALYSIS_TIER - 1 : most;
      const pick = db.prepare("SELECT * FROM jobs WHERE status = 'queued' AND resource = ? AND waiting = 0 AND tier <= ? AND kind IS NOT ? ORDER BY tier, id LIMIT 1");
      let best = null;
      for (const r of resources) {
        const row = pick.get(r, UNGATED.has(r) ? most : top, not);
        if (row && (!best || row.tier < best.tier || (row.tier === best.tier && row.id < best.id))) best = row;
      }
      best ??= laterNow();
      return best && resources.includes(best.resource) ? jobOut(best) : null;
    },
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
    clearProgress(scope, key) {
      return q.progDel.run(scope, String(key)).changes > 0;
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
      // Why it failed goes with the error: what it ends as now is not held against the run before.
      return db.prepare(`UPDATE main.jobs SET status = 'queued', error = NULL, data = json_remove(data, '$.why', '$.saw'), note = ?, progress = 0, attempts = 0, started = NULL, ended = NULL, waiting = 0, resource = ?, tier = ?
        WHERE id = ? AND status = 'failed'`).run(note ?? null, resource, later ? LATER_TIER : tier, id).changes === 1;
    },
    // A job that stepped back (ingest/scheduler.mjs): it waits again in its place, and that was no attempt at it.
    // late: it ran out of time instead, which is counted.
    putBack(id, note, { late = null } = {}) {
      const n = db.prepare("UPDATE main.jobs SET status = 'queued', note = ?1, attempts = attempts - ?2, data = CASE WHEN ?3 IS NULL THEN data ELSE json_set(data, '$.late', ?3) END WHERE id = ?4 AND status = 'running'")
        .run(note ?? null, late === null ? 1 : 0, late, id).changes;
      if (n) q.progStopJob.run(new Date().toISOString(), String(id));
      return n === 1;
    },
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
    jobProgressSummary(project = null) {
      const sum = store.jobSummary(project);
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
    jobSummary(project) {
      const of = project ? [JSON.stringify([project].flat())] : [];
      const IN = 'IN (SELECT value FROM json_each(?))';
      const rows = db.prepare(`SELECT kind, status, sum(n) AS n FROM (
          SELECT kind, status, count(*) AS n FROM jobs ${project ? `WHERE project ${IN}` : ''} GROUP BY kind, status
          UNION ALL SELECT kind, status, n FROM jobs_trimmed ${project ? `WHERE project ${IN}` : ''}) GROUP BY kind, status`).all(...of, ...of);
      const byStatus = {};
      const byKind = {};
      for (const r of rows) {
        byStatus[r.status] = (byStatus[r.status] ?? 0) + r.n;
        (byKind[r.kind] ??= {})[r.status] = r.n;
      }
      const runningRows = db.prepare(`SELECT * FROM jobs WHERE status = 'running' ${project ? `AND project ${IN}` : ''}`).all(...of);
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
      const past = !byStatus.failed ? 0 : db.prepare(`SELECT count(*) AS n FROM jobs j WHERE j.status = 'failed' ${project ? `AND j.project ${IN}` : ''} AND EXISTS (SELECT 1 FROM jobs k
        WHERE k.kind = j.kind AND k.ref IS j.ref AND k.project IS j.project AND k.id > j.id AND json_extract(k.data, '$.n') IS json_extract(j.data, '$.n'))`).get(...of).n;
      const failed = (byStatus.failed ?? 0) - past;
      const total = Object.values(byStatus).reduce((a, b) => a + b, 0) - past;
      const finished = done + skipped;
      const ended = finished + failed;
      const idle = total === ended;
      const costRow = db.prepare(`SELECT coalesce(sum(cost_usd), 0) AS c, max(updated_at) AS u FROM live_progress WHERE scope = 'job' ${project ? `AND project ${IN}` : ''}`).get(...of);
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
        const rec = db.prepare(`SELECT count(*) AS n, min(ended) AS first_end FROM jobs WHERE status IN ('done', 'failed', 'skipped') AND ended >= ? ${project ? `AND project ${IN}` : ''}`)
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

    // ---------- views and the log ----------

    snapshot() { return snapshotViews(db); },
    rebuild() {
      tx(() => { vq = rebuildAllViews(db, q.allEvents, onStep); hide(db); forgetAll(db); });
      viewsVerified = true;
    },
    viewDigests() { return computeViewDigests(db); },
    rebuildViews() {
      const { changed, digestHash } = rebuildViewsDiff(db, () => store.rebuild(), onStep);
      cachedViewDigestsHash = digestHash;
      cachedViewDigestsAt = head.hash;
      return { changed: changedOf(changed) };
    },
    invalidateCheckpoint() {
      checkpointBlocked = true;
      chainVerified = false;
      viewsVerified = false;
      invalidateCheckpoint(cpFile);
    },
    writeCheckpoint() {
      if (closed || !hmacKey || !realKeyDir || !cpFile || file === ':memory:' || !chainVerified || !viewsVerified || checkpointBlocked) {
        return { ok: false };
      }
      if (tablesNow() !== tablesAt) return { ok: false };
      const res = writeCleanCheckpoint({
        db, file, realKeyDir, cpFile, headStmt: q.head, head, verified, hmacKey,
        initialDataVersion, cachedViewDigestsHash, cachedViewDigestsAt,
      });
      if (res.ok) {
        cachedViewDigestsHash = res.viewHash;
        cachedViewDigestsAt = head.hash;
        return { ok: true, file: res.file, head: res.head };
      }
      return { ok: false };
    },
    events(after = 0, limit = 1000) { return db.prepare('SELECT * FROM events WHERE id > ? ORDER BY id LIMIT ?').all(after, limit); },

    appendEvents,
    atomic(fn) { return tx(fn); },
    close() {
      if (closed) return;
      if (made) fs.rmSync(made, { force: true });
      try { store.activity?.flush?.(); } catch { /* db closing */ }
      if (headLate) keepHead();
      const eligible = !!hmacKey && !!realKeyDir && !!cpFile && file !== ':memory:' && chainVerified && viewsVerified && !checkpointBlocked && tablesNow() === tablesAt;
      closed = true;
      closeWithCheckpoint({
        db, file, realKeyDir, cpFile, headStmt: q.head, head, verified, hmacKey,
        initialDataVersion, cachedViewDigestsHash, cachedViewDigestsAt, eligible,
      });
    },
  };
  store.activity = createActivity(db, store, { maxBytes: activityBytes, totalBytes: activityTotal });
  Object.assign(store, roleStore({ db, tx, append, daemon: DAEMON, running: () => store.activity.running(), now }));
  Object.assign(store, sceneStore({ db, tx, append }));
  Object.assign(store, batchStore({ db, tx, append, needProject, head: () => head, daemon: DAEMON }));
  Object.assign(store, rangeFactStore(db, {
    append, tx, needProject,
    getAsset: (id) => assetOut(q.asset.get(id)),
    inProject: (project, id) => !!q.inProject.get(project, id),
  }));
  Object.assign(store, noteStateStore(db, { needProject }));
  Object.assign(store, askStore({ db, tx, append }));
  Object.assign(store, personNameStore({ db }));
  Object.assign(store, clipLabelStore({ db }));
  Object.assign(store, levelStore({
    db, tx, append, needProject, proposeCheck: (project, input, fail) => checkProposalDraft(db, project, input, fail, { mayCite: (act) => store.mayCite?.(project, act) ?? true, holds: (act) => store.holdsAct?.(project, act) ?? true }),
    assetIn: (project, id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null),
  }));
  Object.assign(store, graphStore({
    db, tx, append, needProject,
    assetIn: (project, id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null),
    versionShots: () => versionShotsOf(store),
    getPost: (id) => (typeof id === 'string' && q.postRow.get(id) ? getPost(id) : null),
    getClaim: (id) => claimOut(q.claim.get(id)),
    skills: (of) => store.skills(of),
    laneModel: (lane) => store.activity?.laneModel?.(lane) ?? null,
    sceneFor: store.sceneFor, scenesAround: store.scenesAround, scenesUnder: store.scenesUnder, getThread: store.getThread, threadsOver: store.threadsOver,
  }));
  // The check that comes next fills them again (checksNext): checkInParts or rebuildViews.
  if (stale) { if (!checksNext) { store.rebuild(); stale = false; } }
  // Clips that are out of a film: with nothing written since the last stop, only the views are missing.
  else if (!fastPath && anyOut(db)) tx(() => { if (outAgain(db)) cachedViewDigestsHash = null; });
  hide(db);
  return store;
}
