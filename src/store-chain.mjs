// Store event hashing, chain verification, view projection/rebuild, and signed startup checkpoints.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { openRegularNoFollow, readRegularNoFollow, writeFileAtomic } from './io-safe.mjs';
import { ALL_FILMS, SCHEMA_KEYED, mergeHolds, round6 } from './records.mjs';
import { momentRows, cleanText } from './moment-search.mjs';
import { applyGraph } from './graph.mjs';
import { applyWithdrawal, keptAsRecords, takesBack } from './graph/withdraw.mjs';
import { applyCheck } from './learning.mjs';
import { classFrom } from './private-source.mjs';
import { applyLevels } from './levels.mjs';
import { applyRoles } from './roles.mjs';
import { applyScenes, standsAgain } from './scenes.mjs';
import { applyBatches } from './batches.mjs';
import { applyRangeFacts } from './range-facts-store.mjs';
import { applyNoteStates } from './notes-store.mjs';
import { applyVersionResults } from './version-results-store.mjs';
import { applyAgentAsks } from './agent-asks.mjs';
import { applyPersonNames } from './presence-store.mjs';
import { applyAssetLabels } from './clip-labels-store.mjs';
import { applyFindingsFine } from './finding-fine.mjs';
import { applyLearnedDid } from './learned-did.mjs';
import { applyLearnedKept } from './learned-kept.mjs';
import { applyStoryPlan } from './story-plan-store.mjs';
import { applyStoryWay } from './stories-store.mjs';
import { applyClock } from './clock-kinds.mjs';
import { applyHappening } from './happenings/store.mjs';
import { applyClipAnswer } from './clip-questions/store.mjs';
import { COLS, NUMBERED, ZERO, VIEWS, VIEW_TABLES, SCHEMA_HASH, makeIndexes } from './store-schema.mjs';
import { OUT, folderIn, folderOut, settleAll, show } from './clips-out.mjs';

export const CHECKPOINT_FILE = 'checkpoint.json';
const CHECKPOINT_VERSION = 1;
const CHECKPOINT_DOMAIN = 'cut0.startup-checkpoint.v1';
const CHECKPOINT_MAX_BYTES = 64 * 1024;
const HASH_CHUNK_BYTES = 4 * 1024 * 1024;
const HEX64 = /^[0-9a-f]{64}$/;
export const ROW_SUM = (1n << 120n) - 1n;
const MOMENT_OBS = new Set(['speech.text', 'segment.moment', 'music.section', 'music.mark', 'sound.windows', 'vision.frames']);

export const sha256 = (s) => crypto.hash('sha256', s, 'hex');

// What an event's hash is taken over: the hash before it, and its columns in the order of COLS.
export const eventText = (prev, cols) => `${prev}\n${JSON.stringify(cols)}`;
// One event, whole, into a digest over many: its columns, the hash before it and its own.
export const digestRow = (digest, row) => digest.update(JSON.stringify(row)).update('\n');

export function hashEvent(prev, row, hmacKey) {
  const text = eventText(prev, COLS.map((c) => row[c] ?? null));
  if (row.schema >= SCHEMA_KEYED) return hmacKey ? crypto.createHmac('sha256', hmacKey).update(text).digest('hex') : null;
  return sha256(text);
}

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

export function emptySidecar(file) {
  try {
    const st = fs.lstatSync(file);
    return st.isFile() && st.size === 0;
  } catch (e) {
    return e?.code === 'ENOENT';
  }
}

export function hashDbFile(file, expectedSize = null) {
  let fd = null;
  try {
    const opened = openRegularNoFollow(file, { minBytes: 1 });
    fd = opened.fd;
    const st = opened.stat;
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

export function readCheckpoint(cpFile, hmacKey) {
  try {
    const raw = readRegularNoFollow(cpFile, {
      minBytes: 1,
      maxBytes: CHECKPOINT_MAX_BYTES,
      sameUid: true,
      modeMask: 0o077,
      encoding: 'utf8',
    });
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
  }
}

export function readHeadFile(headFile) {
  try {
    const raw = readRegularNoFollow(headFile, {
      minBytes: 1,
      maxBytes: CHECKPOINT_MAX_BYTES,
      encoding: 'utf8',
    });
    const h = JSON.parse(raw);
    if (!h || typeof h !== 'object' || Array.isArray(h)) return null;
    if (!Number.isSafeInteger(h.id) || h.id < 0 || !HEX64.test(h.hash)) return null;
    return h;
  } catch {
    return null;
  }
}

export function writeCheckpointAtomic(keyDir, cp) {
  try {
    writeFileAtomic(path.join(keyDir, CHECKPOINT_FILE), `${JSON.stringify(cp)}\n`, {
      mode: 0o600,
      fsync: true,
      syncDir: true,
    });
    return true;
  } catch {
    return false;
  }
}

export function removeCheckpoint(cpFile) {
  if (!cpFile) return;
  try { fs.unlinkSync(cpFile); } catch { /* absent */ }
}

export function fastViewCommitment(db, headHash, prevHash) {
  const counts = VIEW_TABLES.map((t) => [t, db.prepare(`SELECT count(*) AS n FROM main.${t}`).get().n]);
  return sha256(JSON.stringify([prevHash ?? null, headHash, counts]));
}

// Attempt the authenticated fast-start path. Validates checkpoint MAC, head.json agreement,
// WAL quiescence, full DB SHA-256, and post-COMMIT PRAGMA data_version invariance.
export function tryFastCheckpoint({ db, file, cpFile, realKeyDir, hmacKey, verifyFull, expectedHead, requireHead }) {
  if (!cpFile || !hmacKey || verifyFull) return { fastCp: null, verifiedDv: null };
  const cp = readCheckpoint(cpFile, hmacKey);
  if (!cp) return { fastCp: null, verifiedDv: null };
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
  if (!headOk) return { fastCp: null, verifiedDv: null };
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
          matched = !keptAsRecords(db);
        }
      }
      db.exec('COMMIT');
      inReadTx = false;
      // PRAGMA data_version only reflects concurrent external commits after COMMIT; check it now.
      if (matched) {
        const dvPost = db.prepare('PRAGMA data_version').get().data_version;
        if (dvPost === dv1 && emptySidecar(`${file}-wal`) && emptySidecar(`${file}-journal`)) {
          return { fastCp: cp, verifiedDv: dv1 };
        }
      }
    }
  } catch {
    if (inReadTx) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } }
  }
  return { fastCp: null, verifiedDv: null };
}

// Build a signed checkpoint payload while the database is open and verified clean.
function prepareCleanCheckpoint({
  db, file, headStmt, head, verified, hmacKey, initialDataVersion, cachedViewDigestsHash, cachedViewDigestsAt,
}) {
  const dv1 = db.prepare('PRAGMA data_version').get().data_version;
  if (initialDataVersion === null || dv1 !== initialDataVersion) return { ok: false, stale: true };
  const dbHead = headStmt.get() ?? { id: 0, hash: ZERO };
  if (dbHead.id !== head.id || dbHead.hash !== head.hash) return { ok: false, stale: false };
  const wc = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  if (!wc || wc.busy !== 0) return { ok: false, stale: true };
  if (!emptySidecar(`${file}-wal`) || !emptySidecar(`${file}-journal`)) return { ok: false, stale: true };
  const viewHash = cachedViewDigestsAt === head.hash && cachedViewDigestsHash
    ? cachedViewDigestsHash
    : fastViewCommitment(db, head.hash, cachedViewDigestsHash);
  const hashed = hashDbFile(file);
  const dv2 = db.prepare('PRAGMA data_version').get().data_version;
  if (!hashed || dv2 !== initialDataVersion || !emptySidecar(`${file}-wal`) || !emptySidecar(`${file}-journal`)) {
    return { ok: false, stale: true };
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
  return { ok: true, payload, stat: hashed, viewHash };
}

// Flush WAL and write an HMAC-signed startup checkpoint while open, only if verified clean.
export function writeCleanCheckpoint({
  db, file, realKeyDir, cpFile, headStmt, head, verified, hmacKey, initialDataVersion, cachedViewDigestsHash, cachedViewDigestsAt,
}) {
  const built = prepareCleanCheckpoint({
    db, file, headStmt, head, verified, hmacKey, initialDataVersion, cachedViewDigestsHash, cachedViewDigestsAt,
  });
  if (!built.ok) {
    if (built.stale) removeCheckpoint(cpFile);
    return { ok: false };
  }
  const ok = writeCheckpointAtomic(realKeyDir, built.payload);
  return ok ? { ok: true, file: cpFile, head: { ...head }, viewHash: built.viewHash } : { ok: false };
}

// Prepare checkpoint before db.close(), close db, verify file identity post-close, then commit atomically.
export function closeWithCheckpoint({
  db, file, realKeyDir, cpFile, headStmt, head, verified, hmacKey, initialDataVersion, cachedViewDigestsHash, cachedViewDigestsAt, eligible,
}) {
  let cpPayload = null;
  let preCloseStat = null;
  if (eligible) {
    try {
      const built = prepareCleanCheckpoint({
        db, file, headStmt, head, verified, hmacKey, initialDataVersion, cachedViewDigestsHash, cachedViewDigestsAt,
      });
      if (built.ok) {
        cpPayload = built.payload;
        preCloseStat = built.stat;
      }
    } catch {
      cpPayload = null;
      preCloseStat = null;
    }
  }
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
}

export function invalidateCheckpoint(cpFile) {
  removeCheckpoint(cpFile);
}

// What an event of kind "chain" says, or null.
export function chainPayload(text) {
  try { const p = JSON.parse(text); return p && typeof p === 'object' && HEX64.test(p.digest) ? p : null; } catch { return null; }
}

// How many events are read between two looks at how far it is (onStep, start-progress.mjs).
const STEP_ROWS = 2048;

// The first event with a number below 1, or null: cut0 gives none, so another program added it.
export const beforeFirst = (db) => db.prepare('SELECT id FROM events WHERE id < 1 ORDER BY id LIMIT 1').get()?.id ?? null;

// Check every event's hash against the one before it. Returns { ok, events, head, keyed, verified, dvStart } or failure.
//
// When a new chain was begun after a key was lost, the newest event of kind "chain" is its first.
// The hashes of the events before it cannot be checked any more, as the key they were made with is
// gone, so they are checked against the digest that event holds of all of them; it is itself under
// the present key, like everything after it. since: the id of that event, when there is one.
export function verifyChain(db, verifyStmt, hmacKey, verified, { incremental = false, initialDataVersion = null, onStep = null } = {}) {
  const odd = beforeFirst(db);
  if (odd !== null) return { ok: false, events: 0, bad: odd };
  const turn = db.prepare("SELECT id FROM events WHERE kind = 'chain' ORDER BY id DESC LIMIT 1").get()?.id ?? null;
  if (incremental && turn !== null && turn > verified.id) incremental = false;
  const before = turn !== null && !incremental ? crypto.createHash('sha256') : null;
  const dvStart = incremental ? initialDataVersion : db.prepare('PRAGMA data_version').get().data_version;
  let { id: n, hash: prev, keyed } = incremental ? verified : { id: 0, hash: ZERO, keyed: false };
  const total = onStep ? db.prepare('SELECT max(id) AS n FROM events').get().n ?? 0 : 0;
  for (const row of verifyStmt.iterate(n)) {
    n++;
    if (onStep && n % STEP_ROWS === 0) onStep('check', n, total);
    const rowId = row[0];
    const schema = row[2];
    const rowPrev = row[17];
    const rowHash = row[18];
    if (schema >= SCHEMA_KEYED) keyed = true;
    else if (keyed) {
      return { ok: false, events: n, bad: rowId, why: 'an unkeyed event after keyed ones' };
    }
    if (rowPrev !== prev || rowId !== n) {
      return { ok: false, events: n, bad: rowId };
    }
    if (before && rowId < turn) digestRow(before, row);
    row.length = 17;
    if (before && rowId < turn && schema >= SCHEMA_KEYED) { prev = rowHash; continue; }
    const text = eventText(prev, row);
    const want = schema >= SCHEMA_KEYED ? (hmacKey ? crypto.createHmac('sha256', hmacKey).update(text).digest('hex') : null) : sha256(text);
    if (want !== rowHash) {
      return { ok: false, events: n, bad: rowId };
    }
    if (before && rowId === turn && chainPayload(row[16])?.digest !== before.digest('hex')) {
      return { ok: false, events: n, bad: rowId, earlier: true, why: `one of events 1 to ${rowId - 1} was changed after the new chain began at event ${rowId}` };
    }
    prev = rowHash;
  }
  return { ok: true, events: n, head: prev, keyed, verified: { id: n, hash: prev, keyed }, dvStart, ...(turn === null ? {} : { since: turn }) };
}

// An order-free digest of each view table: its row count and a sum of row hashes. So it is the same of
// parts of a table, added up (store-parts.mjs).
export function rowSum(row) {
  const buf = crypto.hash('sha256', JSON.stringify(row), 'buffer');
  return (buf.readBigUInt64BE(0) << 56n) | (buf.readBigUInt64BE(8) >> 8n);
}
export function tableSum(db, table, where = '', ...args) {
  let sum = 0n;
  let n = 0;
  const stmt = db.prepare(`SELECT ${NUMBERED.includes(table.replace('main.', '')) ? 'rowid, ' : ''}* FROM ${table} ${where}`);
  stmt.setReturnArrays(true);
  for (const row of stmt.iterate(...args)) {
    sum = (sum + rowSum(row)) & ROW_SUM;
    n++;
  }
  return { n, sum };
}
export const addSum = (a, b) => ({ n: a.n + b.n, sum: (a.sum + b.sum) & ROW_SUM });
export const sumText = ({ n, sum }) => `${n}:${sum.toString(16)}`;
export function viewDigests(db, onStep = null) {
  const out = {};
  for (const [i, t] of VIEW_TABLES.entries()) {
    onStep?.('compare', i + 1, VIEW_TABLES.length);
    out[t] = sumText(tableSum(db, `main.${t}`));
  }
  return out;
}
export const digestsHash = (of) => sha256(JSON.stringify(VIEW_TABLES.map((t) => [t, of[t]])));

export function snapshotViews(db) {
  const out = {};
  for (const t of VIEW_TABLES) {
    out[t] = t === 'search' || t === 'search_private'
      ? db.prepare(`SELECT * FROM ${t} ORDER BY ref, type, text`).all()
      : t === 'moment_search'
        ? db.prepare('SELECT * FROM moment_search ORDER BY ref, kind, in_s, text').all()
        : db.prepare(`SELECT * FROM main.${t} ORDER BY 1, 2`).all();
  }
  return JSON.parse(JSON.stringify(out));
}

// The holds now, by key ("asset:<id>", "path:<path>", "copy:<id>:<id>" or "like:<id>:<id>"), with two indexes: each
// held path to its hold, and each asset to the keys of the holds placed with it. apart: the pairs of files the
// owner let go of as two clips (held-copies.mjs).
export function holdIndex() {
  const all = new Map();
  const paths = new Map();
  const byAsset = new Map();
  const apart = new Set();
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
  return { all, paths, byAsset, apart, drop, put, clear() { all.clear(); paths.clear(); byAsset.clear(); apart.clear(); } };
}

// The keys a hold event names: a release by asset clears every hold placed with that asset and the
// holds on the paths it was recorded at when it was released (paths, written into the event). A hold taken
// over from another file of the clip (copy_of), or from a held one it looks like (like), is kept apart from
// the file's own (held-copies.mjs).
export const holdKeys = (p) => [p.asset ? (p.copy_of ? `copy:${p.asset}:${p.copy_of}` : p.like ? `like:${p.asset}:${p.like}` : `asset:${p.asset}`) : null, p.path ? `path:${p.path}` : null, ...(p.paths ?? []).map((x) => `path:${x}`)].filter(Boolean);

export const pairKey = (a, b) => (a < b ? `${a} ${b}` : `${b} ${a}`);

// One hold event applied to the holds now.
export function applyHold(ix, p, ev) {
  if (p.release) {
    for (const [a, b] of p.apart ?? []) ix.apart.add(pairKey(a, b));
    for (const k of [...holdKeys(p), ...(p.asset ? ix.byAsset.get(p.asset) ?? [] : [])]) ix.drop(k);
    return;
  }
  for (const key of holdKeys(p)) {
    const old = ix.all.get(key);
    ix.put(key, { asset: p.asset ?? null, path: p.path ?? null, copy_of: p.copy_of ?? null, like: p.like ?? null, hold: mergeHolds(old ? old.hold : null, p.hold, { cap: false }), event: ev.id, actor: ev.actor });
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

// "1001/30000" as a number.
export function eval2(s) {
  const str = String(s);
  const sl = str.indexOf('/');
  return sl < 0 ? Number(str) : Number(str.slice(0, sl)) / Number(str.slice(sl + 1));
}

export function prepApply(db) {
  return {
    keptPrivate: db.prepare('INSERT OR REPLACE INTO kept_private (event, class) VALUES (?, ?)'),
    touchLane: db.prepare('INSERT INTO lanes (name, first_time, last_time) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET last_time = excluded.last_time'),
    touchProject: db.prepare('UPDATE projects SET last_worked = CASE WHEN last_worked IS NULL OR last_worked < ? THEN ? ELSE last_worked END WHERE id = ?'),
    project: db.prepare('INSERT OR IGNORE INTO projects (id, event, time, actor, title) VALUES (?, ?, ?, ?, ?)'),
    projectTitle: db.prepare('UPDATE projects SET title = ? WHERE id = ?'),
    projectPremise: db.prepare('UPDATE projects SET premise = ?, premise_by = ?, premise_by_type = ?, premise_at = ?, premise_class = ?, premise_event = ? WHERE id = ?'),
    setting: db.prepare('INSERT OR REPLACE INTO settings (project, name, value, event) VALUES (?, ?, ?, ?)'),
    settingDel: db.prepare('DELETE FROM settings WHERE project = ? AND name = ?'),
    folder: db.prepare('INSERT OR IGNORE INTO main.folders (project, path, event, actor, reference) VALUES (?, ?, ?, ?, ?)'),
    asset: db.prepare("INSERT OR IGNORE INTO assets (id, event, time, type, data, media) VALUES (?, ?, ?, ?, ?, '{}')"),
    assetPath: db.prepare(`INSERT INTO main.asset_paths (project, path, asset, reference, event) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (project, path) DO UPDATE SET asset = excluded.asset, reference = excluded.reference, event = excluded.event`),
    assetMedia: db.prepare('UPDATE assets SET media = ? WHERE id = ?'),
    assetData: db.prepare('UPDATE assets SET data = ? WHERE id = ?'),
    assetHash: db.prepare('UPDATE assets SET full_hash = ? WHERE id = ?'),
    assetTagPut: db.prepare('INSERT OR REPLACE INTO main.asset_tags (project, asset, tag, event, time) VALUES (?, ?, ?, ?, ?)'),
    assetTagDel: db.prepare('DELETE FROM main.asset_tags WHERE project = ? AND asset = ? AND tag = ?'),
    run: db.prepare('INSERT INTO main.runs (id, event, time, project, extractor, tool, version, params, asset) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    observation: db.prepare(`INSERT INTO main.observations (id, event, time, project, run, extractor, asset, t_in, t_out, in_s, out_s, name, class, value, derived_from)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    claim: db.prepare(`INSERT INTO main.claims (id, event, time, project, author, actor_type, tool, version, subject, asset, t_in, t_out, in_s, out_s,
      predicate, value, confidence, basis, how, evidence, supersedes, class, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed')`),
    claimSupersede: db.prepare('UPDATE main.claims SET superseded_by = ? WHERE id = ?'),
    verdict: db.prepare('INSERT INTO verdicts (event, time, project, target, verdict, value, note) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    claimVerdict: db.prepare('UPDATE main.claims SET status = ?, verdict_event = ?, owner_value = ?, note = ? WHERE id = ?'),
    claimRejectOthers: db.prepare(`UPDATE main.claims SET status = 'rejected', verdict_event = ?, owner_value = NULL, note = ? WHERE project = ? AND subject = ?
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
    comment: db.prepare('INSERT INTO post_comments (event, post, time, author, data) VALUES (?, ?, ?, ?, ?)'),
    checkpoint: db.prepare('INSERT INTO checkpoints (event, lane, time, data) VALUES (?, ?, ?, ?)'),
    laneCheckpoint: db.prepare('UPDATE lanes SET checkpoint = ? WHERE name = ?'),
    laneCursor: db.prepare('UPDATE lanes SET cursor = ? WHERE name = ?'),
    fts: db.prepare('INSERT INTO search (text, ref, type, project, class, asset) VALUES (?, ?, ?, ?, ?, ?)'),
    ftsPrivate: db.prepare('INSERT INTO search_private (text, ref, type, project, class, asset) VALUES (?, ?, ?, ?, ?, ?)'),
    moment: db.prepare('INSERT INTO moment_search (text, kind, ref, project, asset, in_s, out_s, post, n) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    assetGet: db.prepare('SELECT * FROM assets WHERE id = ?'),
    claimGet: db.prepare('SELECT * FROM main.claims WHERE id = ?'),
    holdGet: db.prepare('SELECT * FROM holds WHERE key = ?'),
  };
}

// Who a project, a folder or a key is kept as made by: the owner, when cut0 wrote it to carry out an
// event of the owner's (store.mjs carriesOut); else who wrote it.
export const makerOf = (ev, p) => (ev.actor_type === 'daemon' && Number.isInteger(p.owner_event) ? 'owner' : ev.actor);

// Apply one event to the views. Used live and by rebuildViews(), so both always agree.
export function applyEvent(db, vq, ev, lastWorked = null) {
  const index = (text, ref, type, project, cls, asset) => {
    const t = String(text ?? '').trim();
    if (t) (cls === 'D' ? vq.fts : vq.ftsPrivate).run(t.slice(0, 20000), ref, type, project ?? '', cls, asset ?? null);
  };
  const momentIndex = (kind, p, e, asset = e.about_asset, inS = undefined, outS = undefined) => {
    if (inS === undefined) {
      inS = e.about_in ? round6(eval2(e.about_in)) : null;
      outS = e.about_out ? round6(eval2(e.about_out)) : null;
    }
    for (const r of momentRows(kind, p, { in_s: inS, out_s: outS })) {
      const t = cleanText(r.text);
      if (t) vq.moment.run(t, r.kind, e.ref, e.project ?? '', asset ?? null, r.in_s ?? null, r.out_s ?? null, r.post ?? null, Number.isInteger(r.n) ? r.n : null);
    }
  };
  const touchLane = (name, time) => vq.touchLane.run(name, time, time);

  const p = JSON.parse(ev.payload);
  // One that rests on something private and stands open in the log, as from before cut0 saw to it, is read
  // as private in every view.
  const cls = classFrom(db, { id: ev.id, kind: ev.kind, project: ev.project, type: ev.actor_type, ref: ev.ref, class: ev.class, payload: p });
  if (cls !== ev.class) {
    vq.keptPrivate.run(ev.id, cls);
    ev = { ...ev, class: cls };
  }
  switch (ev.kind) {
    case 'project':
      vq.project.run(ev.project, ev.id, ev.time, makerOf(ev, p), p.title);
      break;
    case 'project_title':
      vq.projectTitle.run(p.title, ev.project);
      break;
    case 'project_premise':
      vq.projectPremise.run(
        p.premise ?? null,
        p.premise === null || p.premise === undefined ? null : ev.actor,
        p.premise === null || p.premise === undefined ? null : ev.actor_type,
        p.premise === null || p.premise === undefined ? null : ev.time,
        p.premise === null || p.premise === undefined ? null : ev.class,
        p.premise === null || p.premise === undefined ? null : ev.id,
        ev.project,
      );
      break;
    case 'story_plan':
      applyStoryPlan(db, ev, p);
      break;
    case 'story_way':
      applyStoryWay(db, ev, p);
      break;
    case 'happening':
      applyHappening(db, ev, p);
      break;
    case 'clock':
      applyClock(db, ev, p);
      break;
    case 'clip_answer':
      applyClipAnswer(db, ev, p);
      break;
    case 'setting': {
      const target = ev.project ?? ALL_FILMS;
      if (p.inherit === true || p.value === null) vq.settingDel.run(target, p.name);
      else vq.setting.run(target, p.name, JSON.stringify(p.value), ev.id);
      break;
    }
    case 'folder':
      vq.folder.run(ev.project, p.path, ev.id, makerOf(ev, p), p.reference ? 1 : 0);
      folderIn(db, ev.project, p.path);
      break;
    case 'connector':
      if (p.source === OUT) folderOut(db, ev.project, p.folder, ev.id);
      applyFindingsFine(db, ev, p);
      applyLearnedDid(db, ev, p);
      applyLearnedKept(db, ev, p);
      break;
    case 'asset':
      vq.asset.run(ev.ref, ev.id, ev.time, p.type, JSON.stringify(p.probe));
      break;
    case 'asset-path':
      vq.assetPath.run(ev.project, p.path, ev.ref, p.reference ? 1 : 0, ev.id);
      break;
    case 'asset-media': {
      const row = vq.assetGet.get(ev.ref);
      // probe: what was read of the file wrongly before, as it is.
      const { probe, ...media } = p;
      if (row) vq.assetMedia.run(JSON.stringify({ ...JSON.parse(row.media), ...media }), ev.ref);
      if (row && probe) vq.assetData.run(JSON.stringify({ ...JSON.parse(row.data), ...probe }), ev.ref);
      break;
    }
    case 'asset-hash':
      vq.assetHash.run(p.sha256, ev.ref);
      break;
    case 'asset_tag':
      if (p.remove) vq.assetTagDel.run(ev.project, p.asset, p.tag);
      else vq.assetTagPut.run(ev.project, p.asset, p.tag, ev.id, ev.time);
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
      standsAgain(db, ev.project, p.subject);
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
      if (typeof p.target === 'string' && /^b\d+$/.test(p.target)) {
        const cur = db.prepare('SELECT * FROM branch_states WHERE branch = ?').get(p.target);
        const brow = cur ? null : db.prepare('SELECT data, class, author, time FROM branches WHERE id = ?').get(p.target);
        const bdata = brow ? (() => { try { return JSON.parse(brow.data); } catch { return {}; } })() : {};
        const verdictObj = { status: p.verdict, text: p.note ?? null, by: 'owner', verified: true, at: ev.time, event: ev.id };
        const stateClass = ev.class === 'P' ? 'P' : (cur?.state_class ?? brow?.class ?? 'D');
        db.prepare(`INSERT OR REPLACE INTO branch_states (branch, project, state, built_s, row, held, held_options, held_by, held_time, hold_response, declined_event, row_class, held_class, state_class, author, owner_event, event, time, version_date, verdict, verdict_class, verdict_owner_event, export_ref, export_class, held_about)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          p.target, ev.project,
          cur ? cur.state : (bdata.state ?? null),
          cur ? cur.built_s : (bdata.built_s ?? null),
          cur ? cur.row : (bdata.row ?? null),
          cur ? cur.held : (bdata.held ?? null),
          cur ? cur.held_options : (bdata.held !== undefined && Array.isArray(bdata.held_options) ? JSON.stringify(bdata.held_options) : null),
          cur ? cur.held_by : (bdata.held ? (brow?.author ?? null) : null),
          cur ? cur.held_time : (bdata.held ? (brow?.time ?? null) : null),
          cur ? cur.hold_response : null,
          cur ? cur.declined_event : null,
          cur ? cur.row_class : (bdata.row !== undefined ? (brow?.class ?? 'D') : null),
          cur ? cur.held_class : (bdata.held !== undefined ? (brow?.class ?? 'D') : null),
          stateClass, ev.actor, cur?.owner_event ?? ev.id, ev.id, ev.time,
          cur ? cur.version_date : (bdata.date ?? null),
          JSON.stringify(verdictObj), ev.class, ev.id,
          cur ? cur.export_ref : (bdata.export ? JSON.stringify(bdata.export) : null),
          cur ? cur.export_class : (bdata.export?.file ? 'N' : (bdata.export ? (brow?.class ?? 'D') : null)),
          cur ? cur.held_about ?? null : (bdata.held !== undefined && bdata.held_about?.length ? JSON.stringify(bdata.held_about) : null),
        );
        break;
      }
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
      standsAgain(db, ev.project, p.subject);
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
      vq.token.run(p.hash, p.lane, JSON.stringify(p.scopes), JSON.stringify(p.budget ?? {}), ev.id, ev.time, makerOf(ev, p), p.note ?? null);
      break;
    case 'revoke':
      if (p.hash) vq.revokeHash.run(p.hash);
      else vq.revokeLane.run(p.lane);
      break;
    case 'post': {
      if (takesBack(p)) { applyWithdrawal(db, ev, p); touchLane(p.lane, ev.time); break; }
      standsAgain(db, ev.project, p.scene);
      const data = { body: p.body, made: p.made, detail: p.detail, ...(p.where ? { where: p.where } : {}), ...(p.scene ? { scene: p.scene } : {}) };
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
      applyRangeFacts({ db, index }, ev, p);
      applyNoteStates(db, ev, p);
      applyVersionResults(db, ev, p);
      applyAgentAsks(db, ev, p);
      applyPersonNames(db, ev, p);
      applyAssetLabels(db, ev, p);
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

// Drop every view, create them again, replay the whole log, build secondary indexes, and return fresh vq.
export function rebuildAllViews(db, allEventsStmt, onStep = null) {
  show(db);
  for (const t of VIEW_TABLES) db.exec(`DROP TABLE IF EXISTS ${t}`);
  db.exec(VIEWS);
  const vq = prepApply(db);
  const lastWorked = new Map();
  const total = onStep ? db.prepare('SELECT max(id) AS n FROM events').get().n ?? 0 : 0;
  for (const ev of allEventsStmt.iterate()) {
    applyEvent(db, vq, ev, lastWorked);
    if (onStep && ev.id % STEP_ROWS === 0) onStep('build', ev.id, total);
  }
  for (const [id, time] of lastWorked) vq.touchProject.run(time, time, id);
  makeIndexes(db, onStep);
  settleAll(db);
  return vq;
}

// Rebuild every view from the log and report which tables differed from before, plus new digest hash.
export function rebuildViews(db, rebuildFn, onStep = null) {
  const before = viewDigests(db, onStep);
  rebuildFn();
  const after = viewDigests(db, onStep);
  return {
    changed: VIEW_TABLES.filter((t) => before[t] !== after[t]),
    digestHash: digestsHash(after),
  };
}
