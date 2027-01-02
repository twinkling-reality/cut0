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
  Refusal, checkProjectId, requestMeta,
  VERSION, OWNER, DAEMON, extractorActor, agentActor,
} from './refusal.mjs';
import { SCHEMA_VERSION, SCHEMA_KEYED, round6 } from './records.mjs';
import { graphStore } from './graph.mjs';
import { eventList, createActivity } from './activity.mjs';
import { keyIn, keyRefusal } from './own-keys.mjs';
import { forgetAll, newestRuns } from './newest.mjs';
import { anyOut, hide, moves, outAgain, settle } from './clips-out.mjs';
import { checkProposalDraft } from './learning.mjs';
import { classFrom } from './private-source.mjs';
import { levelStore } from './levels.mjs';
import { checkPlace, placeAlready } from './places.mjs';
import { roleStore } from './roles.mjs';
import { relayGuard } from './relays.mjs';
import { sceneStore } from './scenes.mjs';
import { batchStore } from './batches.mjs';
import { rangeFactStore } from './range-facts-store.mjs';
import { clockStore } from './clock-kinds.mjs';
import { happeningStore } from './happenings/store.mjs';
import { noteStateStore } from './notes-store.mjs';
import { jobStore } from './jobs-store.mjs';
import { askStore } from './agent-asks.mjs';
import { personNameStore } from './presence-store.mjs';
import { clipLabelStore } from './clip-labels-store.mjs';
import { formatOf, noteFormat } from './log-format.mjs';
import { versionShotsOf } from './version-shots.mjs';
import {
  SESSION_KINDS, OWNER_KINDS, AGENT_KINDS, RELAYED_KINDS, ZERO, COLS,
  JOB_PLAN, RESOURCES, defaultResourceSlots, FIRST_ANALYSIS_TIER, LATER_TIER, VIEW_TABLES, SCHEMA_HASH, ensureSchema,
  PROGRESS_TABLE,
} from './store-schema.mjs';
import {
  CHECKPOINT_FILE, hashEvent, readHeadFile, removeCheckpoint,
  tryFastCheckpoint, prepApply, applyEvent,
} from './store-chain.mjs';
import { filesNow, readLeft, removeLeft, sameFiles } from './as-left.mjs';
import { mayHold } from './held-copies.mjs';
import { asTyped } from './own-film.mjs';
import { createAuthState, createChainLifecycle } from './store/events.mjs';
import { assetOut, createAssetsStore } from './store/assets.mjs';
import { claimOut, createClaimsStore } from './store/claims.mjs';
import { autoKey, createPostsStore } from './store/posts.mjs';

export {
  VERSION, SESSION_KINDS, OWNER_KINDS, AGENT_KINDS, RELAYED_KINDS,
  OWNER, DAEMON, extractorActor, agentActor, JOB_PLAN, RESOURCES,
  defaultResourceSlots,
  FIRST_ANALYSIS_TIER, LATER_TIER, VIEW_TABLES, PROGRESS_TABLE, requestMeta, CHECKPOINT_FILE,
  SCHEMA_HASH, readHeadFile, round6, autoKey,
};

// key: the HMAC key for the chain (new events are schema 2); without one, events are chained with
// SHA-256 (schema 1). keyDir: private key folder where the HMAC-signed startup checkpoint lives.
// verifyFull: bypass the authenticated startup checkpoint and run full DDL/chain/view checks.
// onHead(head) is called after each commit that moved the log head; when it throws the write stands, log
// is told, and it is called again later. onStep(what, done, total): how far it is when all of the log
// is read (start-progress.mjs). now: the clock owner challenges expire by (tests move it). activityBytes: each lane's share of the activity log, unless its budget
// gives one; activityTotal: what the whole activity log holds. readOnly: for a program beside the cut0 that holds the
// folder (cut0 kit): it reads what is there, checks and makes nothing, and SQLite itself refuses a write. The log is
// one cut0's to write (folder-lock.mjs): an event another program adds is not signed, and cut0 saves nothing after it.
// asLeftFrom: a log of that many events or more may be opened as this cut0 left it (as-left.mjs); who asks for that
// has all of it checked beside (asLeft, checkBeside).
export function openStore(file, {
  key = null, keyDir = null, verifyFull = false, expectedHead = undefined, requireHead = false,
  onHead = null, log = () => {}, now = () => Date.now(), activityBytes, activityTotal, asItIs = false, onStep = null, checksNext = false,
  readOnly = false, asLeftFrom = Infinity,
} = {}) {
  const hmacKey = key ? crypto.createSecretKey(key) : null;
  let realKeyDir = null;
  if (hmacKey && typeof keyDir === 'string' && keyDir && file !== ':memory:') {
    try { realKeyDir = fs.realpathSync(keyDir); } catch { realKeyDir = path.resolve(keyDir); }
  }
  const cpFile = realKeyDir ? path.join(realKeyDir, CHECKPOINT_FILE) : null;

  const kept = realKeyDir && !verifyFull && !asItIs && !readOnly && asLeftFrom !== Infinity ? readLeft(realKeyDir, hmacKey, file) : null;
  const db = new DatabaseSync(file, { readOnly });
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA cache_size = -64000');
  db.exec('PRAGMA synchronous = FULL');

  const { fastCp, verifiedDv } = tryFastCheckpoint({
    db, file, cpFile, realKeyDir, hmacKey, verifyFull, expectedHead, requireHead,
  });

  // As it was left: the head beside the key is this one too, and nobody wrote to the files while they were opened.
  const leftAt = !fastCp && kept?.id >= asLeftFrom && (!expectedHead || (expectedHead.id === kept.id && expectedHead.hash === kept.hash)) && !(expectedHead === null && requireHead) ? asItWasLeft() : null;
  function asItWasLeft() {
    const others = db.prepare('PRAGMA data_version').get().data_version;
    const last = db.prepare('SELECT id, hash FROM events ORDER BY id DESC LIMIT 1').get();
    return last?.id === kept.id && last.hash === kept.hash && sameFiles(kept.files, filesNow(file)) ? { ...kept, others } : null;
  }

  let initialStale = false;
  if (!fastCp && !leftAt && !readOnly) {
    // Remove any stale or invalid checkpoint before full initialization so it can never validate a tampered DB.
    if (cpFile) removeCheckpoint(cpFile);
    if (realKeyDir) removeLeft(realKeyDir);
    initialStale = ensureSchema(db, onStep, { later: checksNext, log });
  }

  const q = {
    head: db.prepare('SELECT id, hash FROM events ORDER BY id DESC LIMIT 1'),
    insertEvent: db.prepare(`INSERT INTO events (${COLS.join(', ')}, prev, hash) VALUES (${COLS.map(() => '?').join(', ')}, ?, ?)`),
    verifyRows: db.prepare(`SELECT ${COLS.join(', ')}, prev, hash FROM events WHERE id > ? ORDER BY id`),
    allEvents: db.prepare('SELECT id, time, kind, project, actor, actor_type, actor_tool, actor_version, run, ref, about_asset, about_in, about_out, derived_from, class, payload FROM events ORDER BY id'),
    project: db.prepare('SELECT * FROM projects WHERE id = ?'),
    listed: db.prepare(`SELECT project, json_extract(payload, '$.list') AS list FROM events INDEXED BY events_owner WHERE actor_type = 'owner' AND kind = 'connector'
      AND ((json_extract(payload, '$.source') = 'setup' AND json_extract(payload, '$.undo') = 'film') OR (json_extract(payload, '$.source') = 'films' AND json_extract(payload, '$.list') IS NOT NULL)) ORDER BY id`),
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
    lastJob: db.prepare('SELECT max(coalesce(ended, started, created)) AS time FROM jobs WHERE project = ?'),
    projectAssetKinds: db.prepare("SELECT a.id, a.type, max(p.path NOT LIKE 'fcp://%') AS file FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? GROUP BY a.id"),
  };
  q.verifyRows.setReturnArrays(true);
  const newestRun = newestRuns(db);
  let vq = prepApply(db);
  let head = q.head.get() ?? { id: 0, hash: ZERO };

  const { auth, authApply, loadAuth, settingOf, settingsOf, ownSettingsOf, globalSettings } = createAuthState(db);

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

  const tableCount = db.prepare('PRAGMA schema_version');
  const tablesNow = () => tableCount.get().schema_version;
  let tablesAt = tablesNow();
  // Moves only with what another program, or another part of this one, writes.
  const writeCount = db.prepare('PRAGMA data_version');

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

  const store = { db };

  const chain = createChainLifecycle({
    db, q, file, key, hmacKey, realKeyDir, cpFile, fastCp, verifiedDv, leftAt, initialStale,
    asItIs, readOnly, asLeftFrom, onStep, log,
    getHead: () => head,
    getDepth: () => depth,
    getTablesAt: () => tablesAt,
    setTablesAt: (v) => { tablesAt = v; },
    getTablesNow: tablesNow,
    writeCount,
    setVq: (next) => { vq = next; },
    tx,
    keepHead,
    isHeadLate: () => headLate,
    readAgain,
    store,
  });

  const UNDONE = 'SQLite undid this write before it was done, as on a full disk: nothing of it was kept';
  function tx(fn) {
    if (depth) return fn();
    if (reread) readAgain();
    chain.keepTables();
    // Something else wrote to the log: whether it is still whole is asked before anything is added.
    if ((q.head.get()?.id ?? 0) !== head.id) chain.verifyChain({ incremental: true });
    db.exec('BEGIN IMMEDIATE');
    depth++;
    const before = head;
    const ours = chain.isMaking() || tablesNow() === tablesAt;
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

  // Append one event and apply it. `env` names the actor and what the event is about. A lane's or a
  // relay's event is held to relays.mjs: never replacing what the owner set, never loosening a
  // standing no or a check; one that would is refused and not written.
  let relays = null;
  function append(env, kind, payload) {
    if (!depth) return tx(() => append(env, kind, payload));
    if (!db.isTransaction) throw new Error(UNDONE);
    const broken = chain.isBroken();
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

  function needProject(id) {
    checkProjectId(id);
    const row = q.project.get(id);
    if (!row) {
      const known = db.prepare('SELECT id FROM projects ORDER BY id').all().map((r) => r.id);
      throw new Refusal({ field: 'project', fix: `project "${id}" does not exist. ${known.length ? `Projects: ${known.join(', ')}.` : 'There are no projects yet: create one first.'}` }, 404);
    }
    return row;
  }

  // What cut0 writes to carry out an event of the owner's names it by its id. Only cut0's own writes
  // name one, and only one the owner wrote.
  const carriesOut = (env, event) => {
    if (event === undefined || event === null) return {};
    if (env.type !== 'daemon' || !q.ownerEvent.get(event)) throw new Error('owner_event is the id of an event the owner wrote, named by cut0 alone');
    return { owner_event: event };
  };

  const assets = createAssetsStore({ db, q, tx, append, appendEvents, needProject, settingsOf, ownSettingsOf, carriesOut, newestRun, getHead: () => head, store });
  const claims = createClaimsStore({
    db, q, tx, append, appendEvents, needProject, auth, getHead: () => head,
    getPost: (id) => store.getPost(id), carriesOut, now, store,
  });
  const posts = createPostsStore({
    db, q, tx, append, needProject, auth, getHead: () => head, carriesOut,
    writeOwner: claims.writeOwner, draftOf: claims.draftOf, store,
  });

  Object.defineProperties(store, {
    asLeft: { enumerable: true, get: () => chain.isAsLeft() },
    verifiedKeyed: { enumerable: true, get: () => chain.verifiedKeyed() },
  });
  Object.assign(store, {
    fastPath: chain.fastPath,
    checkBeside: chain.checkBeside,
    stopBeside: chain.stopBeside,
    keepLeft: chain.keepLeft,
    needProject,
    settingOf,
    settingsOf,
    ownSettingsOf,
    globalSettings,
    hasHolds: () => auth.holds.all.size > 0,
    hasPasskey: () => auth.passkey,
    verifyChain: chain.verifyChain,
    checkInParts: chain.checkInParts,
    keepTables: chain.keepTables,
    logTrouble: () => chain.isBroken(),
    head: () => ({ ...head }),
    snapshot: chain.snapshot,
    rebuild: chain.rebuild,
    rebuildViews: chain.rebuildViews,
    invalidateCheckpoint: chain.invalidateCheckpoint,
    writeCheckpoint: chain.writeCheckpoint,
    events(after = 0, limit = 1000) { return db.prepare('SELECT * FROM events WHERE id > ? ORDER BY id LIMIT ?').all(after, limit); },
    appendEvents,
    atomic(fn) { return tx(fn); },
    close: chain.close,
  }, assets, claims.methods, posts);

  store.activity = createActivity(db, store, { maxBytes: activityBytes, totalBytes: activityTotal });
  Object.assign(store, jobStore(db, { tx, now }));
  Object.assign(store, roleStore({ db, tx, append, daemon: DAEMON, running: () => store.activity.running(), now }));
  Object.assign(store, sceneStore({ db, tx, append }));
  Object.assign(store, batchStore({ db, tx, append, needProject, head: () => head, daemon: DAEMON }));
  Object.assign(store, rangeFactStore(db, {
    append, tx, needProject,
    getAsset: (id) => assetOut(q.asset.get(id)),
    inProject: (project, id) => !!q.inProject.get(project, id),
  }));
  Object.assign(store, happeningStore({ tx, append }), clockStore({ tx, append }));
  Object.assign(store, noteStateStore(db, { needProject }));
  Object.assign(store, askStore({ db, tx, append }));
  store.readOnly = readOnly;
  Object.assign(store, personNameStore({ db }));
  Object.assign(store, clipLabelStore({ db }));
  Object.assign(store, levelStore({
    db, tx, append, needProject, proposeCheck: (project, input, fail) => checkProposalDraft(db, project, input, fail, { mayCite: (act) => store.mayCite?.(project, act) ?? true, holds: (act) => store.holdsAct?.(project, act) ?? true }),
    assetIn: (project, id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null),
    placeIn: (project, place, fail) => checkPlace(store, project, place, fail), placeHad: (project, place, but) => placeAlready(store, project, place, { but }),
  }));
  Object.assign(store, graphStore({
    db, tx, append, needProject,
    assetIn: (project, id) => (q.inProject.get(project, id) ? assetOut(q.asset.get(id)) : null),
    versionShots: () => versionShotsOf(store),
    getPost: (id) => (typeof id === 'string' && q.postRow.get(id) ? posts.getPost(id) : null),
    getClaim: (id) => claimOut(q.claim.get(id)),
    skills: (of) => store.skills(of),
    laneModel: (lane) => store.activity?.laneModel?.(lane) ?? null,
    sceneFor: store.sceneFor, scenesAround: store.scenesAround, scenesUnder: store.scenesUnder, getThread: store.getThread, threadsOver: store.threadsOver,
  }));
  // The check that comes next fills them again (checksNext): checkInParts or rebuildViews.
  if (chain.isStale()) { if (!checksNext) { store.rebuild(); chain.clearStale(); } }
  // Clips that are out of a film: with nothing written since the last stop, only the views are missing.
  else if (!chain.fastPath && !leftAt && !readOnly && anyOut(db)) tx(() => { if (outAgain(db)) chain.clearDigestCache(); });
  hide(db);
  return store;
}
