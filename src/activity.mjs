// The activity log: every call through the door (HTTP and MCP), kept beside the event log and
// outside its hash chain. A row holds who called (the lane, its client, any model the call
// declared), the tool, the arguments, a summary of the result, the refusal if there was one, the
// records the call wrote or changed, how long it took and when. Data classes apply to what is
// kept: file paths, file names and tokens are blanked, a record sent as class N is kept as its
// class only, and a row that holds a class P record is class P. A row is never changed. The owner
// reads it by lane, by time and by record, and as a "now" view of each lane's last call and
// checkpoint.
//
// The log is bounded lane by lane, tree by tree and in all: each lane keeps at most its own share
// of text, its prunes and kept reads counted (activity_bytes in its newest token's budget; a lane
// with no token, such as a connector's, has the default), each minting tree (trees.mjs) at most its
// head's, and the log at most its total. Only what is over is pruned (added()), down to LOW of it: a
// tree's revoked lanes first, the one revoked longest ago first, then its largest; past the total,
// revoked lanes anywhere, then the trees by max-min fairness (overTotal()), the lead's and the
// owner's own sessions last. Each lane is pruned (prune()) in this order: its oldest refused rows
// that wrote nothing, then its oldest rows' arguments, cut to their size and SHA-256, then its
// oldest rows whole. The assets and ranges a row read are kept (call_reads, one row for each lane
// and asset) before the row goes, so what each lane saw stays known. Each prune is a row of
// call_prunes first, and the database refuses any other change: a row goes, or has its arguments
// cut, only when a prune of its lane and kind covers it and the assets it read are kept, never the
// newest row (so ids keep growing), and its records and links only once it is gone. A prune goes
// only into a newer one that holds its counts, and a kept read only grows: a lane keeps one prune
// of each kind, and a revoked lane with no rows left gives its prunes and kept reads to its heir,
// its tree's head or REVOKED (foldSome(), a bounded part in each call). The runner's rows that hold
// a run's state are never pruned and count nowhere (RUN_STATE). The event log is not touched: what a
// call wrote stays there.
//
// Connectors add the calls of agents that work outside the door as external lanes (external()):
// each kept once by its key, with arguments and results already redacted by the connector.
// A call seen from both sides (the door's row and a connector's) is linked (link()): both rows stay,
// each shows the other, and the calls list shows the pair once. Connectors also tell the "now" view
// what is running (addRunning()), so a lane shows the calls it is making while it makes them.
//
// Watchers (watch()) are told after each row or link is committed, and when a source of calls in
// flight says its calls changed (changed()): the live stream (stream.mjs) reads what is new then.
import { AsyncLocalStorage } from 'node:async_hooks';
import { sha256 } from './redact.mjs';
import { keyIn, withoutKeys } from './own-keys.mjs';
import { treesOf } from './trees.mjs';
import { callLine } from './activity-lines.mjs';
import { jsonBufLength, getPushedIds } from './media.mjs';
import { diskFull, undo } from './sqlite-safe.mjs';

const flushByDb = new WeakMap();
const pendingByDb = new WeakMap();
export function flushActivityDb(db) {
  const fn = db ? flushByDb.get(db) : null;
  if (fn) fn();
}
export function pendingPushedForDb(db) {
  return db ? (pendingByDb.get(db) ?? null) : null;
}

// The runner's rows that are a run's state (runner.mjs), among them whether its reasons still wait
// for the owner's pick (reasons.mjs): one or two of each a run, and no prune cuts or removes them.
// They count in no share and not in the total: each run is the owner's, and only the runner writes
// them (a tool call of the run's agent with such a name is kept as agent:<name>, runner.mjs).
const STATE_TOOLS = ['run_start', 'run_ready', 'run_plan', 'run_hold', 'run_go', 'run_answer', 'run_critic', 'run_end', 'run_pick'];
const RUN_STATE = `IN (${STATE_TOOLS.map((t) => `'${t}'`).join(', ')})`;
const STATE_ROW = (c = '') => `(${c}via = 'runner' AND ${c}tool ${RUN_STATE})`;
// Whether every range of one kept read's ranges lies inside a range of another's.
const covers = (wide, narrow) => `NOT EXISTS (SELECT 1 FROM json_each(${narrow}) o WHERE NOT EXISTS (SELECT 1 FROM json_each(${wide}) w
      WHERE json_extract(w.value, '$[0]') <= json_extract(o.value, '$[0]') AND json_extract(w.value, '$[1]') >= json_extract(o.value, '$[1]')))`;
const ASSET_GLOB = `a${'[0-9a-f]'.repeat(16)}`;

export const CALLS = `
CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY, time TEXT NOT NULL, lane TEXT, via TEXT NOT NULL, tool TEXT NOT NULL,
  project TEXT, args TEXT NOT NULL, result TEXT, status INTEGER NOT NULL, refusal TEXT, records INTEGER NOT NULL, ms REAL NOT NULL,
  class TEXT NOT NULL CHECK (class IN ('P', 'D')), declared_model TEXT, client TEXT);
CREATE INDEX IF NOT EXISTS calls_lane ON calls (lane, id);
CREATE INDEX IF NOT EXISTS calls_time ON calls (time);
CREATE INDEX IF NOT EXISTS calls_tool ON calls (tool, id);
CREATE INDEX IF NOT EXISTS calls_project ON calls (project, id);
CREATE TABLE IF NOT EXISTS call_records (call INTEGER NOT NULL, record TEXT NOT NULL, change TEXT NOT NULL, kind TEXT, PRIMARY KEY (record, call, change));
CREATE INDEX IF NOT EXISTS call_records_call ON call_records (call);
CREATE INDEX IF NOT EXISTS call_records_call_change ON call_records (call, change);
CREATE INDEX IF NOT EXISTS calls_refused ON calls (lane, id) WHERE status >= 400 AND records = 0;
CREATE TABLE IF NOT EXISTS call_prunes (id INTEGER PRIMARY KEY, time TEXT NOT NULL, lane TEXT, kind TEXT NOT NULL CHECK (kind IN ('refused', 'args', 'rows')),
  upto INTEGER NOT NULL, rows INTEGER NOT NULL, bytes INTEGER NOT NULL, heir TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS call_prunes_lane ON call_prunes (lane, kind, upto);
CREATE TRIGGER IF NOT EXISTS call_prunes_no_update BEFORE UPDATE ON call_prunes BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS call_prunes_no_delete BEFORE DELETE ON call_prunes
  WHEN NOT EXISTS (SELECT 1 FROM call_prunes p WHERE p.id > old.id AND p.kind = old.kind AND p.rows >= old.rows AND p.bytes >= old.bytes
    AND ((p.lane IS old.lane AND p.upto >= old.upto) OR (p.lane IS old.heir AND NOT EXISTS (SELECT 1 FROM calls WHERE lane IS old.lane AND NOT ${STATE_ROW()}))))
  BEGIN SELECT RAISE(ABORT, 'the activity log is append-only: a prune goes only into a newer one of its lane, or of its heir once its lane is empty'); END;
CREATE TABLE IF NOT EXISTS call_reads (lane TEXT NOT NULL, asset TEXT NOT NULL, heir TEXT NOT NULL, whole INTEGER NOT NULL, ranges TEXT NOT NULL,
  calls INTEGER NOT NULL, first TEXT NOT NULL, last TEXT NOT NULL, folded TEXT NOT NULL DEFAULT '[]', folded_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (lane, asset)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS call_reads_asset ON call_reads (asset);
CREATE TRIGGER IF NOT EXISTS call_reads_no_update BEFORE UPDATE ON call_reads
  WHEN new.lane IS NOT old.lane OR new.asset IS NOT old.asset OR new.heir IS NOT old.heir OR new.whole < old.whole OR new.calls < old.calls
    OR new.first > old.first OR new.last < old.last OR new.folded_count < old.folded_count OR NOT ${covers('new.ranges', 'old.ranges')}
  BEGIN SELECT RAISE(ABORT, 'the activity log is append-only: a kept read only grows'); END;
CREATE TRIGGER IF NOT EXISTS call_reads_no_delete BEFORE DELETE ON call_reads
  WHEN EXISTS (SELECT 1 FROM calls WHERE lane IS nullif(old.lane, '') AND NOT ${STATE_ROW()}) OR NOT EXISTS (SELECT 1 FROM call_reads n WHERE n.lane = old.heir
    AND n.asset = old.asset AND n.lane <> old.lane AND n.whole >= old.whole AND n.calls >= old.calls AND n.first <= old.first AND n.last >= old.last
    AND n.folded_count > old.folded_count AND ${covers('n.ranges', 'old.ranges')})
  BEGIN SELECT RAISE(ABORT, 'the activity log is append-only: a kept read goes only to its heir, which holds it'); END;
CREATE TRIGGER IF NOT EXISTS calls_no_update BEFORE UPDATE OF id, time, lane, via, tool, project, result, status, refusal, records, ms, class, declared_model, client ON calls
  BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS calls_args_cut BEFORE UPDATE OF args ON calls
  WHEN old.id >= (SELECT max(id) FROM calls) OR json_extract(new.args, '$.cut') IS NOT 1 OR json_extract(old.args, '$.cut') IS 1
    OR ${STATE_ROW('old.')}
    OR NOT EXISTS (SELECT 1 FROM call_prunes WHERE lane IS old.lane AND kind = 'args' AND upto >= old.id)
  BEGIN SELECT RAISE(ABORT, 'the activity log is append-only: only a prune cuts the arguments of its oldest rows'); END;
CREATE TRIGGER IF NOT EXISTS calls_no_delete BEFORE DELETE ON calls
  WHEN old.id >= (SELECT max(id) FROM calls) OR ${STATE_ROW('old.')}
    OR NOT EXISTS (SELECT 1 FROM call_prunes WHERE lane IS old.lane AND upto >= old.id
    AND (kind = 'rows' OR (kind = 'refused' AND old.status >= 400 AND old.records = 0)))
    OR EXISTS (SELECT 1 FROM call_records r WHERE r.call = old.id AND r.change = 'read' AND r.record GLOB '${ASSET_GLOB}'
      AND NOT EXISTS (SELECT 1 FROM call_reads k WHERE k.lane = coalesce(old.lane, '') AND k.asset = r.record))
  BEGIN SELECT RAISE(ABORT, 'the activity log is append-only: only a prune removes its oldest rows'); END;
CREATE TRIGGER IF NOT EXISTS call_records_no_update BEFORE UPDATE ON call_records BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS call_records_no_delete BEFORE DELETE ON call_records WHEN EXISTS (SELECT 1 FROM calls WHERE id = old.call)
  BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TABLE IF NOT EXISTS call_keys (key TEXT PRIMARY KEY, call INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS call_keys_no_update BEFORE UPDATE ON call_keys BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS call_keys_no_delete BEFORE DELETE ON call_keys BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TABLE IF NOT EXISTS call_links (call INTEGER PRIMARY KEY, other INTEGER NOT NULL, side TEXT NOT NULL CHECK (side IN ('door', 'external')));
CREATE INDEX IF NOT EXISTS call_links_other ON call_links (other);
CREATE TRIGGER IF NOT EXISTS call_links_no_update BEFORE UPDATE ON call_links BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS call_links_no_delete BEFORE DELETE ON call_links
  WHEN EXISTS (SELECT 1 FROM calls WHERE id = old.call) AND EXISTS (SELECT 1 FROM calls WHERE id = old.other)
  BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
`;

// The events a call writes: the store adds each event it appends to the list of the call it runs in.
const scope = new AsyncLocalStorage();
export const withEvents = (list, fn) => scope.run(list, fn);
export const eventList = () => scope.getStore();
// What cut0 writes for itself while it answers a call is not the call's.
export const outsideCall = (fn) => scope.run(undefined, fn);

// A door row keeps its arguments up to ARGS_MAX bytes, else their size, hash and first HEAD
// characters, and a refusal's first PROBLEMS_MAX problems. A connector's row, from the owner's own
// transcripts, keeps up to EXTERNAL_MAX.
const ARGS_MAX = 8 * 1024;
const HEAD = 2000;
const PROBLEMS_MAX = 20;
const EXTERNAL_MAX = 64 * 1024;
// The text one lane keeps, in bytes, its prunes and kept reads counted: by default LANE_BYTES, never
// less than LANE_FLOOR (so each prune frees enough to be worth its row). Over it, the lane is pruned
// to below LOW of its share. A minting tree (trees.mjs) keeps at most its head's share, and the
// whole log at most TOTAL_BYTES. A kept read (call_reads) is one asset a lane read, with whether it
// was read whole and at most RANGES_MAX of its ranges (the closest are joined): every asset a lane
// read stays kept, so its kept reads are bounded by the library, not by its share. A prune and a
// kept read name their heir: the lane's head, or REVOKED for a head, where they go once their lane
// is revoked and has no rows but the runner's state; a kept read names the first FOLDED_NAMES lanes
// folded into it, and how many. So that no call waits long on what is over, each call does only a
// part of it, counted in units: a lane, a prune or a kept read folded is one, a step of a prune and
// each row it removes or cuts PRUNED_COST (they take about that much longer). How many units a call
// does is sized from how long the units of the call before took, so that it spends about FOLD_MS on
// them: at least FOLD_MIN, at most FOLD_ROWS, and at most twice as many as before. Later calls do
// the rest.
export const LANE_BYTES = 64 * 1024 * 1024;
export const TOTAL_BYTES = 4 * LANE_BYTES;
export const REVOKED = 'cut0:revoked';
export const FOLD_ROWS = 800;
export const FOLD_MS = 15;
const FOLD_START = FOLD_ROWS / 4;
const FOLD_MIN = 50;
const READ_UNIT_BYTES = 128;
const PRUNED_COST = 4;
const FOLDED_NAMES = 8;
const LANE_FLOOR = 64 * 1024;
const LOW = 0.9;
const RANGES_MAX = 16;
// Lanes pruned only once every other tree is down to them: the lead's, and the owner's own Claude
// Code sessions (a subagent's lane has a part after the session's).
const LAST = /^(?:lead|claude-code:[a-z0-9]+)$/;
const PRUNABLE = `NOT ${STATE_ROW()}`;
// Arguments are cut only where that frees something: from more than CUT_ABOVE bytes. A cut keeps
// their size and SHA-256 (cutOf), in cutBytes of text.
const CUT_ABOVE = 160;
const cutOf = (size, args) => JSON.stringify({ cut: true, bytes: size, sha256: sha256(args) });
const cutBytes = (size) => Buffer.byteLength(cutOf(size, ''));
// What one row counts for: its text columns, its lane, way in and tool name, and a fixed part for
// the rest.
const ROW_FIXED = 100;
const ROW_BYTES = `length(CAST(args AS BLOB)) + coalesce(length(CAST(result AS BLOB)), 0) + coalesce(length(CAST(refusal AS BLOB)), 0) + coalesce(length(CAST(client AS BLOB)), 0)
  + coalesce(length(CAST(lane AS BLOB)), 0) + length(CAST(via AS BLOB)) + length(CAST(tool AS BLOB)) + ${ROW_FIXED}`;
const bytesOf = (...texts) => texts.reduce((n, t) => n + (typeof t === 'string' ? Buffer.byteLength(t) : 0), ROW_FIXED);
const READ_BYTES = `length(CAST(ranges AS BLOB)) + length(CAST(folded AS BLOB)) + ${ROW_FIXED}`;
const readBytes = (ranges, folded) => Buffer.byteLength(ranges) + Buffer.byteLength(folded) + ROW_FIXED;
const readWeight = (r) => Math.max(1, Math.ceil((Buffer.byteLength(r.ranges) + Buffer.byteLength(r.folded)) / READ_UNIT_BYTES));
const RECORDS_MAX = 5000;
const TOKEN = /^cut0_[A-Za-z0-9_-]{16,}$/;
const RECORD_URI = /^cut0:\/\/[a-z_]+\/(?:[a-z0-9_-]+\/)?([a-z]\d+|a[0-9a-f]{16})$/;
const RANGE_URI = /^cut0:\/\/range\/a[0-9a-f]{16}\//;
const ASSET = /^a[0-9a-f]{16}$/;
const ACTIVE_MS = 10 * 60 * 1000;
const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
const short = (s, n) => (typeof s === 'string' ? s.slice(0, n) : null);

// Iterative deep transform over arrays and objects (plain or class instances), stack-safe at any
// nesting depth and cycle-safe so deep inputs never blow the call stack or drop an activity row.
function mapTree(root, { onString, onKey, onObject, onProp } = {}) {
  const leaf = (v) => (typeof v === 'string' ? (onString ? onString(v) : v) : v);
  if (!root || typeof root !== 'object' || ArrayBuffer.isView(root)) return leaf(root);
  const active = new WeakSet();
  const done = new WeakMap();
  const prep = (v) => {
    if (Array.isArray(v)) return { dst: new Array(v.length), walk: true };
    if (typeof v.toJSON === 'function') {
      try {
        const j = v.toJSON();
        if (!j || typeof j !== 'object' || ArrayBuffer.isView(j)) return { dst: leaf(j), walk: false };
      } catch { /* fall through to own properties */ }
    }
    if (onObject) {
      const hit = onObject(v);
      if (hit !== undefined) return { dst: hit, walk: false };
    }
    return { dst: {}, walk: true };
  };
  const first = prep(root);
  if (!first.walk) return first.dst;
  done.set(root, first.dst);
  const stack = [{ src: root, dst: first.dst }];
  while (stack.length) {
    const frame = stack.pop();
    if (frame.exit) { active.delete(frame.exit); continue; }
    const { src, dst } = frame;
    active.add(src);
    stack.push({ exit: src });
    if (Array.isArray(src)) {
      for (let i = 0; i < src.length; i++) {
        const v = src[i];
        if (v && typeof v === 'object' && !ArrayBuffer.isView(v)) {
          if (active.has(v)) { dst[i] = '[circular]'; continue; }
          if (done.has(v)) { dst[i] = done.get(v); continue; }
          const sub = prep(v);
          dst[i] = sub.dst;
          if (sub.walk) { done.set(v, sub.dst); stack.push({ src: v, dst: sub.dst }); }
        } else dst[i] = leaf(v);
      }
    } else {
      for (const [k, v] of Object.entries(src)) {
        const nk = onKey ? onKey(k) : k;
        if (onProp) {
          const hit = onProp(k, v);
          if (hit !== undefined) { dst[nk] = hit; continue; }
        }
        if (v && typeof v === 'object' && !ArrayBuffer.isView(v)) {
          if (active.has(v)) { dst[nk] = '[circular]'; continue; }
          if (done.has(v)) { dst[nk] = done.get(v); continue; }
          const sub = prep(v);
          dst[nk] = sub.dst;
          if (sub.walk) { done.set(v, sub.dst); stack.push({ src: v, dst: sub.dst }); }
        } else dst[nk] = leaf(v);
      }
    }
  }
  return first.dst;
}

function noTokens(v) {
  return mapTree(v, {
    onString: (s) => (TOKEN.test(s) ? '[token]' : s),
    onProp: (k) => (k === 'token' ? '[token]' : undefined),
  });
}

// Arguments as kept: every object marked class N reduced to its class. Returns [args, has class P].
function classed(v) {
  let hasP = false;
  const kept = mapTree(v, {
    onObject: (o) => {
      if (o.class === 'N') return { class: 'N', withheld: 'class N' };
      if (o.class === 'P') hasP = true;
      return undefined;
    },
  });
  return [kept, hasP];
}

// What a result was, without its content: its line, the sizes of its lists, and its ids.
// Strings are blanked/unsecreted before slicing so a secret or path straddling a cut never leaks.
export function summaryOf(result, { clean = (s) => s } = {}) {
  if (result === undefined || result === null) return null;
  if (typeof result !== 'object') return { value: typeof result === 'string' ? clean(result).slice(0, 200) : result };
  let bytes = 0;
  const cachedLen = jsonBufLength(result);
  if (cachedLen !== null) bytes = cachedLen;
  else { try { bytes = Buffer.byteLength(JSON.stringify(result) ?? ''); } catch { bytes = 0; } }
  const s = { bytes };
  if (typeof result.line === 'string') s.line = clean(result.line).slice(0, 500);
  const counts = {};
  for (const [k, v] of Object.entries(result)) {
    if (Array.isArray(v)) counts[k] = v.length;
    else if (v && typeof v === 'object' && Array.isArray(v.items)) counts[k] = v.items.length;
  }
  if (Object.keys(counts).length) s.counts = counts;
  for (const k of ['id', 'ref', 'run', 'uri', 'duplicate', 'unchanged', 'lane']) {
    if (typeof result[k] === 'string') s[k] = clean(result[k]);
    else if (typeof result[k] === 'number' || typeof result[k] === 'boolean') s[k] = result[k];
  }
  return s;
}

// The records of a call: each event's record, created when the event made it (its id is the
// event's own) and changed otherwise; what a call supersedes, changed; what a read that succeeded
// read, by what it returned; the standing precedents its answer carried, pushed.
function recordsOf(events, tool, result) {
  const out = new Map();
  const add = (record, change, kind) => { if (record && !out.has(`${record}\u0000${change}`)) out.set(`${record}\u0000${change}`, { record, change, kind }); };
  for (const e of events) {
    const m = /^[a-z]+(\d+)$/.exec(e.ref ?? '');
    if (!e.ref) add(`e${e.id}`, 'created', e.kind);
    else add(e.ref, m && Number(m[1]) === e.id ? 'created' : 'changed', e.kind);
    if (typeof e.supersedes === 'string') add(e.supersedes, 'changed', e.kind);
  }
  if (tool === 'read' && typeof result?.uri === 'string') {
    const m = RECORD_URI.exec(result.uri);
    if (m) add(m[1], 'read', null);
    if (RANGE_URI.test(result.uri) && ASSET.test(result.asset) && [result.in_s, result.out_s].every(Number.isFinite)) add(result.asset, 'read', `range ${result.in_s}-${result.out_s}`);
  }
  for (const p of Array.isArray(result?.standing) ? result.standing : []) if (typeof p?.id === 'string') add(p.id, 'pushed', 'precedent');
  return [...out.values()].slice(0, RECORDS_MAX);
}

// Seconds from a range record's time, to the millisecond.
const secondsOf = (t) => Math.round(Number(t) * 1000) / 1000;
// The assets that read records read (and that earlier summaries of them say were read): whole, or
// which ranges (joined where they overlap, and the closest joined past RANGES_MAX), with how many
// calls and the first and last time.
export function readsOf(records, summaries = []) {
  const by = new Map();
  const of = (asset, time) => {
    if (!by.has(asset)) by.set(asset, { asset, whole: false, ranges: [], calls: 0, first: time, last: time });
    return by.get(asset);
  };
  const seen = (a, first, last) => { if (first < a.first) a.first = first; if (last > a.last) a.last = last; };
  for (const x of summaries) {
    const a = of(x.asset, x.first);
    a.whole ||= x.whole;
    a.ranges.push(...x.ranges.map((r) => [...r]));
    a.calls += x.calls;
    seen(a, x.first, x.last);
  }
  for (const r of records) {
    if (!ASSET.test(r.record)) continue;
    const a = of(r.record, r.time);
    const m = /^range (\S+)-(\S+)$/.exec(r.kind ?? '');
    if (m) a.ranges.push([secondsOf(m[1]), secondsOf(m[2])]);
    else a.whole = true;
    a.calls++;
    seen(a, r.time, r.time);
  }
  for (const a of by.values()) {
    const joined = [];
    for (const x of a.ranges.sort((u, v) => u[0] - v[0])) { const l = joined.at(-1); if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else joined.push([...x]); }
    // Past RANGES_MAX, the smallest gaps between them are closed (the first of equal ones first).
    // Joining two ranges leaves the gaps on either side as they were, so closing the smallest all at
    // once, after one sort, is closing them one by one.
    const close = new Set(joined.slice(1).map((x, i) => [x[0] - joined[i][1], i]).sort((u, v) => u[0] - v[0] || u[1] - v[1])
      .slice(0, Math.max(0, joined.length - RANGES_MAX)).map(([, i]) => i));
    a.ranges = [];
    for (const [i, x] of joined.entries()) {
      if (close.has(i - 1)) a.ranges.at(-1)[1] = Math.max(a.ranges.at(-1)[1], x[1]);
      else a.ranges.push(x);
    }
  }
  return [...by.values()].sort((x, y) => (x.asset < y.asset ? -1 : 1));
}

// The level at which pruning each size over it down to it frees need: max-min fairness.
function levelOf(sizes, need) {
  const s = [...sizes].sort((a, b) => b - a);
  let sum = 0;
  for (let k = 0; k < s.length; k++) {
    sum += s[k];
    const level = (sum - need) / (k + 1);
    if (level >= (s[k + 1] ?? 0)) return Math.max(0, Math.floor(level));
  }
  return 0;
}

export function createActivity(base, store, { maxBytes = LANE_BYTES, totalBytes = TOTAL_BYTES, clock = () => performance.now() } = {}) {
  // Keys cut0 keeps secret: blanked in every row kept. A key holds only
  // letters, digits and _ . -, so it is the same in JSON text as in the value. Every statement of
  // the log blanks them in each text it is given, so no column, now or added later, keeps one. cut0's
  // own keys are blanked by their shape (own-keys.mjs).
  const secrets = new Set();
  const unsecret = (text) => { let s = text; for (const k of secrets) s = s.split(k).join('[secret]'); return withoutKeys(s); };
  // Every string in a value (plain or class instance), blanked before anything cuts, sums up or
  // joins it: a key cut short would no longer be found.
  const deep = (v) => mapTree(v, { onString: unsecret, onKey: unsecret });
  const sealed = (v) => mapTree(v, { onString: unsecret });
  const db = {
    exec: (sql) => base.exec(sql),
    get isTransaction() { return base.isTransaction; },
    prepare(sql) {
      const st = base.prepare(sql);
      const by = (fn) => (...a) => fn.apply(st, a.map(sealed));
      return { run: by(st.run), get: by(st.get), all: by(st.all), iterate: by(st.iterate) };
    },
  };
  const insert = db.prepare(`INSERT INTO calls (time, lane, via, tool, project, args, result, status, refusal, records, ms, class, declared_model, client)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertRecord = db.prepare('INSERT OR IGNORE INTO call_records (call, record, change, kind) VALUES (?, ?, ?, ?)');
  const RECORD_BATCH = 200;
  const insertRecordBatch = db.prepare(
    `INSERT OR IGNORE INTO call_records (call, record, change, kind) VALUES ${Array(RECORD_BATCH).fill('(?, ?, ?, ?)').join(', ')}`,
  );
  const insertRecordsFast = (callId, recs) => {
    const n = recs.length;
    let i = 0;
    if (n >= RECORD_BATCH) {
      const batchParams = new Array(RECORD_BATCH * 4);
      for (; i + RECORD_BATCH <= n; i += RECORD_BATCH) {
        for (let j = 0; j < RECORD_BATCH; j++) {
          const x = recs[i + j];
          const off = j * 4;
          batchParams[off] = callId;
          batchParams[off + 1] = x.record;
          batchParams[off + 2] = x.change;
          batchParams[off + 3] = x.kind ?? null;
        }
        insertRecordBatch.run(...batchParams);
      }
    }
    for (; i < n; i++) {
      const x = recs[i];
      insertRecord.run(callId, x.record, x.change, x.kind ?? null);
    }
  };
  let lastRowId = db.prepare('SELECT coalesce(max(id), 0) AS id FROM calls').get()?.id ?? 0;
  const pendingPushed = [];
  let flushTimer = null;
  const DEFER_THRESHOLD = 64;
  const FLUSH_CHUNK = 250;
  function insertPushedSlice(callId, ids, from, to) {
    let i = from;
    if (to - i >= RECORD_BATCH) {
      const batchParams = new Array(RECORD_BATCH * 4);
      for (; i + RECORD_BATCH <= to; i += RECORD_BATCH) {
        for (let j = 0; j < RECORD_BATCH; j++) {
          const off = j * 4;
          batchParams[off] = callId;
          batchParams[off + 1] = ids[i + j];
          batchParams[off + 2] = 'pushed';
          batchParams[off + 3] = 'precedent';
        }
        insertRecordBatch.run(...batchParams);
      }
    }
    for (; i < to; i++) insertRecord.run(callId, ids[i], 'pushed', 'precedent');
  }
  function scheduleFlush() {
    if (flushTimer || !pendingPushed.length) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      if (!pendingPushed.length) return;
      const head = pendingPushed[0];
      const nextEnd = Math.min(head.ids.length, head.offset + FLUSH_CHUNK);
      try {
        db.exec('BEGIN');
        insertPushedSlice(head.callId, head.ids, head.offset, nextEnd);
        db.exec('COMMIT');
        head.offset = nextEnd;
        if (head.offset >= head.ids.length) pendingPushed.shift();
      } catch {
        // Nothing of this lot was written, as on a full disk: it waits for the next call or read.
        try { undo(db); } catch { /* closed */ }
        return;
      }
      if (pendingPushed.length) scheduleFlush();
    }, 150);
    flushTimer.unref?.();
  }
  function flushPending() {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    if (!pendingPushed.length) return;
    db.exec('BEGIN');
    try {
      for (const p of pendingPushed) insertPushedSlice(p.callId, p.ids, p.offset, p.ids.length);
      db.exec('COMMIT');
    } catch (e) {
      undo(db);
      throw e;
    }
    pendingPushed.length = 0;
  }
  // Before a read: what cannot be written now is left out of the read, which still answers.
  function flushed() { try { flushPending(); } catch (e) { if (!diskFull(e)) throw e; } }
  flushByDb.set(db, flushPending);
  pendingByDb.set(db, pendingPushed);
  const recordsFor = db.prepare('SELECT record, change, kind FROM call_records WHERE call = ? ORDER BY rowid LIMIT ?');
  const hasKey = db.prepare('SELECT call FROM call_keys WHERE key = ?');
  const laneOfKey = db.prepare('SELECT c.lane FROM call_keys k LEFT JOIN calls c ON c.id = k.call WHERE k.key = ?');
  const insertKey = db.prepare('INSERT INTO call_keys (key, call) VALUES (?, ?)');
  const linkOf = db.prepare('SELECT l.other, l.side, c.* FROM call_links l JOIN calls c ON c.id = l.other WHERE l.call = ?');
  const insertLink = db.prepare('INSERT INTO call_links (call, other, side) VALUES (?, ?, ?)');
  const exists = db.prepare('SELECT 1 FROM calls WHERE id = ?');
  const afterQ = db.prepare('SELECT * FROM calls WHERE id > ? ORDER BY id LIMIT ?');
  const lastProjectQ = db.prepare('SELECT time FROM calls WHERE project = ? ORDER BY id DESC LIMIT 1');
  // A lane and the lanes under it (<lane>.<sub>): '/' is the character after '.'.
  const tallyQ = db.prepare('SELECT lane, count(*) AS steps, min(time) AS first, max(time) AS last, max(id) AS id FROM calls WHERE lane = ? OR (lane >= ? AND lane < ?) GROUP BY lane');
  const tallySpanQ = db.prepare('SELECT lane, time, ms FROM calls WHERE lane = ? OR (lane >= ? AND lane < ?) ORDER BY lane, time, id');
  const byId = db.prepare('SELECT * FROM calls WHERE id = ?');
  const planRowsQ = db.prepare("SELECT id, time, tool, args, status FROM calls WHERE lane = ? AND (tool = 'TodoWrite' OR tool LIKE '%update_plan') ORDER BY id DESC LIMIT ?");
  const recentLanesQ = db.prepare('SELECT lane, max(time) AS last FROM calls WHERE time >= ? AND via = ? AND lane IS NOT NULL GROUP BY lane');
  const laneModelQ = db.prepare(`SELECT declared_model AS model, time FROM calls WHERE id > ? AND declared_model IS NOT NULL
    AND ((lane = ? AND tool <> 'token_mint') OR (tool = 'token_mint' AND json_extract(args, '$.lane') = ?)) ORDER BY id DESC LIMIT 1`);
  const newestQ = db.prepare('SELECT max(id) AS id FROM calls');
  // The model a lane named last: { model, time }. Every word of theirs that is read asks for it, and one that named none is looked for in the
  // whole log, so what was found stays, and only the calls since are read.
  const named = new Map();
  const declaredBy = (lane) => {
    const had = named.get(lane) ?? { upto: 0, row: null };
    const upto = newestQ.get().id ?? 0;
    if (upto !== had.upto) named.set(lane, Object.assign(had, { row: laneModelQ.get(had.upto, lane, lane) ?? had.row, upto }));
    return had.row;
  };
  // A lane's oldest rows for each kind of prune; never the newest row of the log.
  const oldestRefused = db.prepare(`SELECT id, ${ROW_BYTES} AS bytes FROM calls INDEXED BY calls_refused WHERE lane IS ? AND status >= 400 AND records = 0
    AND ${PRUNABLE} AND id < (SELECT max(id) FROM calls) ORDER BY id LIMIT ?`);
  const oldestArgs = db.prepare(`SELECT id, length(CAST(args AS BLOB)) AS size FROM calls WHERE lane IS ? AND id > max(?, (SELECT coalesce(max(upto), 0) FROM call_prunes WHERE lane IS ? AND kind = 'args'))
    AND ${PRUNABLE} AND id < (SELECT max(id) FROM calls) AND length(CAST(args AS BLOB)) > ${CUT_ABOVE} ORDER BY id LIMIT ?`);
  const argsOf = db.prepare('SELECT args FROM calls WHERE id = ?');
  const newestId = db.prepare('SELECT coalesce(max(id), 0) AS id FROM calls');
  const oldest = db.prepare(`SELECT id, ${ROW_BYTES} AS bytes FROM calls WHERE lane IS ? AND ${PRUNABLE} AND id < (SELECT max(id) FROM calls) ORDER BY id LIMIT ?`);
  const readsFor = db.prepare(`SELECT r.record, r.kind, c.time FROM call_records r JOIN calls c ON c.id = r.call WHERE c.lane IS ? AND c.id <= ? AND r.change = 'read'
    AND NOT ${STATE_ROW('c.')}`);
  const insertPrune = db.prepare('INSERT INTO call_prunes (time, lane, kind, upto, rows, bytes, heir) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const cutArgs = db.prepare('UPDATE calls SET args = ? WHERE id = ?');
  const dropCall = db.prepare('DELETE FROM calls WHERE id = ?');
  const dropRecords = db.prepare('DELETE FROM call_records WHERE call = ?');
  const dropLinks = db.prepare('DELETE FROM call_links WHERE call = ? OR other = ?');
  const prunedOf = db.prepare(`SELECT coalesce(sum(CASE WHEN kind <> 'args' THEN rows END), 0) AS calls, coalesce(sum(CASE WHEN kind = 'args' THEN rows END), 0) AS cut,
    coalesce(sum(bytes), 0) AS bytes, max(CASE WHEN kind = 'rows' THEN upto END) AS upto, max(time) AS last FROM call_prunes WHERE lane IS ?`);
  const prunesOf = db.prepare('SELECT id, lane, kind, upto, rows, bytes, heir FROM call_prunes WHERE lane IS ? AND kind = ? ORDER BY id');
  const prunesAll = db.prepare('SELECT id, lane, kind, upto, rows, bytes, heir FROM call_prunes WHERE lane IS ? ORDER BY id');
  const dropPrune = db.prepare('DELETE FROM call_prunes WHERE id = ?');
  const KEPT = 'lane, asset, heir, whole, ranges, calls, first, last, folded, folded_count';
  const keptOf = db.prepare(`SELECT ${KEPT} FROM call_reads WHERE lane = ? AND asset = ?`);
  const keptAll = db.prepare(`SELECT ${KEPT} FROM call_reads WHERE lane = ? ORDER BY asset`);
  const keptSome = db.prepare(`SELECT ${KEPT} FROM call_reads WHERE lane = ? LIMIT ?`);
  const keptOfAsset = db.prepare(`SELECT ${KEPT} FROM call_reads WHERE asset = ? ORDER BY lane`);
  const keep = db.prepare(`INSERT INTO call_reads (${KEPT}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (lane, asset) DO UPDATE SET whole = excluded.whole, ranges = excluded.ranges, calls = excluded.calls, first = excluded.first, last = excluded.last,
    folded = excluded.folded, folded_count = excluded.folded_count`);
  const unkeep = db.prepare('DELETE FROM call_reads WHERE lane = ? AND asset = ?');
  // A kept read as readsOf gives it, with the lanes folded into it; a lane's key in call_reads (a row
  // of no lane is kept under '').
  const readOf = (r) => ({ asset: r.asset, whole: !!r.whole, ranges: json(r.ranges), calls: r.calls, first: r.first, last: r.last,
    ...(r.folded_count ? { folded: json(r.folded), folded_count: r.folded_count } : {}) });
  const keyOf = (lane) => lane ?? '';
  const laneOf = (key) => (key === '' ? null : key);
  // A lane's share: activity_bytes of its newest token's budget, or maxBytes; never under LANE_FLOOR.
  function shareOf(trees, lane) {
    const b = trees.budgetOf(lane)?.activity_bytes;
    return Math.max(LANE_FLOOR, Number.isSafeInteger(b) ? b : maxBytes);
  }
  // Where a lane's prunes and kept reads go once it is revoked and has no rows: its head, or REVOKED.
  const heirOf = (trees, lane) => { const head = trees.headOf(lane); return head !== lane ? head : REVOKED; };
  // What each lane holds, its rows (not the runner's state) apart from its prunes and kept reads;
  // each lane's head as last seen, and each head's lanes and what they hold; all summed once at the
  // first row kept, then kept up to date, so a call costs the same however many lanes there are.
  let rowBytes = null;
  const keptBytes = new Map();
  const headBy = new Map();
  const byHead = new Map();
  let total = 0;
  const size = (lane) => (rowBytes.get(lane) ?? 0) + (keptBytes.get(lane) ?? 0);
  const hasRows = (lane) => (rowBytes.get(lane) ?? 0) > 0;
  function sized(trees) {
    if (rowBytes) return;
    rowBytes = new Map(db.prepare(`SELECT lane, sum(${ROW_BYTES}) AS bytes FROM calls WHERE ${PRUNABLE} GROUP BY lane`).all().map((r) => [r.lane, r.bytes]));
    for (const q of [`SELECT lane, count(*) * ${ROW_FIXED} AS bytes FROM call_prunes GROUP BY lane`, `SELECT nullif(lane, '') AS lane, sum(${READ_BYTES}) AS bytes FROM call_reads GROUP BY lane`]) {
      for (const r of db.prepare(q).all()) keptBytes.set(r.lane, (keptBytes.get(r.lane) ?? 0) + r.bytes);
    }
    for (const lane of new Set([...rowBytes.keys(), ...keptBytes.keys()])) place(trees, lane);
  }
  // A lane in its head's tree (moved there if its head changed); returns the head.
  function place(trees, lane) {
    const head = trees.headOf(lane);
    const was = headBy.get(lane);
    if (was === head) return head;
    const n = size(lane);
    if (was === undefined) total += n;
    else leave(lane, was, n);
    if (!byHead.has(head)) byHead.set(head, { lanes: new Set(), bytes: 0 });
    byHead.get(head).lanes.add(lane);
    byHead.get(head).bytes += n;
    headBy.set(lane, head);
    return head;
  }
  function leave(lane, head, n) {
    const t = byHead.get(head);
    t.lanes.delete(lane);
    t.bytes -= n;
    if (!t.lanes.size) byHead.delete(head);
  }
  function grow(trees, lane, rows, kept) {
    const head = place(trees, lane);
    for (const [map, n] of [[rowBytes, rows], [keptBytes, kept]]) {
      const v = (map.get(lane) ?? 0) + n;
      if (v > 0) map.set(lane, v); else map.delete(lane);
    }
    byHead.get(head).bytes += rows + kept;
    total += rows + kept;
    if (!size(lane)) { leave(lane, head, 0); headBy.delete(lane); }
  }
  // The total when the log last could not get under it, and the trees then: it tries again once it
  // holds LANE_FLOOR more, or the tokens change.
  let stuck = null;
  // The units of work done in this call, and the most it may do (see FOLD_MS); the size of the last
  // call that folded, from which a call starts once more lanes wait to fold, as cheap calls between
  // say nothing of what folding costs.
  let work = 0;
  let units = FOLD_START;
  let foldUnits = units;
  let folded = false;
  const room = () => units - work;
  const wait = (lane) => {
    if (pending.has(lane)) return;
    pending.add(lane);
    units = Math.min(units, foldUnits, FOLD_START);
  };
  // A row kept: count it, then prune while its lane is over its share, its tree over its head's,
  // or the log over its total, then fold some of what waits to fold. A prune or fold that fails is
  // rolled back, and tried again after the next row.
  function added(lane, bytes) {
    const trees = treesOf(store);
    if (rowBytes) grow(trees, lane, bytes, 0); else sized(trees);
    work = 0;
    folded = false;
    const began = clock();
    try {
      const head = place(trees, lane);
      const own = shareOf(trees, lane);
      if (size(lane) > own) free(trees, [lane], size(lane) - Math.floor(own * LOW));
      const share = shareOf(trees, head);
      const tree = byHead.get(head);
      if (tree && tree.bytes > share) free(trees, order(trees, [...tree.lanes]), tree.bytes - Math.floor(share * LOW));
      if (total > totalBytes && !(stuck?.trees === trees && total < stuck.total + LANE_FLOOR)) {
        const need = total - Math.floor(totalBytes * LOW);
        const before = total;
        overTotal(trees, need);
        stuck = before - total < need && room() > 0 && !pending.size ? { trees, total } : null;
      }
      if (pending.size && room() > 0) foldSome(trees);
    } catch { /* tried again after the next row */ }
    if (work) units = Math.max(FOLD_MIN, Math.min(FOLD_ROWS, units * 2, Math.floor((FOLD_MS * work) / Math.max(clock() - began, 0.001))));
    if (folded) foldUnits = units;
  }
  // Lanes in the order they are pruned: revoked lanes first, the one revoked longest ago first,
  // then the others, the largest first.
  function order(trees, lanes) {
    const at = (l) => trees.revokedAt(l) ?? '';
    const gone = lanes.filter((l) => trees.revoked(l)).sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
    return [...gone, ...lanes.filter((l) => !trees.revoked(l)).sort((a, b) => size(b) - size(a))];
  }
  // Revoked lanes in the order they go past the total, listed once for each state of the tokens; the
  // lanes before at have no rows left.
  let revokedFirst = { trees: null, lanes: [], at: 0 };
  // Past the total: revoked lanes first, anywhere, each left with no rows waiting to fold; while any
  // waits, what the folds free comes before any other prune. Then the trees by max-min fairness, the
  // lead's and the owner's own sessions (LAST) only after all others: each round finds the level at
  // which pruning every tree over it down to it frees what is still needed (levelOf), so the largest
  // goes only down to the next largest before both go on down. A tree that frees nothing drops out.
  function overTotal(trees, need) {
    const before = total;
    const left = () => need - (before - total);
    const g = revokedFirst.trees === trees ? revokedFirst : (revokedFirst = { trees, lanes: order(trees, [...headBy.keys()].filter((l) => trees.revoked(l))), at: 0 });
    while (left() > 0 && g.at < g.lanes.length && room() > 0) {
      const lane = g.lanes[g.at];
      const was = total;
      if (hasRows(lane)) prune(trees, lane, left());
      if (!hasRows(lane)) {
        if (lane !== REVOKED && size(lane)) wait(lane);
        g.at++;
      } else if (total === was) break;
    }
    if (pending.size) return;
    for (const last of [false, true]) {
      let heads = [...byHead.keys()].filter((h) => LAST.test(h ?? '') === last);
      while (left() > 0 && heads.length && room() > 0) {
        const level = levelOf(heads.map((h) => byHead.get(h)?.bytes ?? 0), left());
        const out = new Set();
        for (const h of heads) {
          const t = byHead.get(h);
          if (!t) out.add(h);
          else if (t.bytes > level && free(trees, order(trees, [...t.lanes]), t.bytes - level) === 0 && room() > 0) out.add(h);
        }
        heads = heads.filter((h) => !out.has(h));
      }
    }
  }
  // Prune these lanes in turn until they free need bytes; a lane with no rows is passed over, and a
  // revoked one waits to fold. Returns the bytes freed.
  function free(trees, lanes, need) {
    const before = total;
    for (const lane of lanes) {
      if (before - total >= need || room() <= 0) break;
      if (hasRows(lane)) prune(trees, lane, need - (before - total));
      else if (lane !== REVOKED && trees.revoked(lane)) wait(lane);
    }
    return before - total;
  }
  // Per lane, the newest id below which no row has arguments left to cut (looked for since cut0 started).
  const argsSeen = new Map();
  // One prune: its row first, holding the lane's earlier prune of its kind, then the reads of the
  // rows it removes kept, then what it covers, in one transaction.
  function step(trees, lane, kind, rows, freed, records, apply) {
    if (!rows.length) return;
    const prev = prunesOf.all(lane, kind);
    let grew = 0;
    db.exec('BEGIN');
    try {
      insertPrune.run(new Date().toISOString(), lane, kind, Math.max(rows.at(-1).id, ...prev.map((p) => p.upto)), rows.length + prev.reduce((n, p) => n + p.rows, 0),
        freed + prev.reduce((n, p) => n + p.bytes, 0), heirOf(trees, lane));
      for (const p of prev) dropPrune.run(p.id);
      if (records) grew = keepReads(trees, lane, readsOf(records));
      for (const r of rows) apply(r);
      db.exec('COMMIT');
    } catch (e) {
      undo(db);
      throw e;
    }
    grow(trees, lane, -freed, ROW_FIXED * (1 - prev.length) + grew);
    work += (rows.length + 1) * PRUNED_COST;
  }
  // Reads kept for a lane, each merged with its kept read of that asset; returns the bytes added.
  function keepReads(trees, lane, reads) {
    let grew = 0;
    for (const r of reads) {
      const was = keptOf.get(keyOf(lane), r.asset);
      const [m] = readsOf([], was ? [readOf(was), r] : [r]);
      const ranges = JSON.stringify(m.ranges);
      const folded = was?.folded ?? '[]';
      keep.run(keyOf(lane), m.asset, was?.heir ?? heirOf(trees, lane), m.whole ? 1 : 0, ranges, m.calls, m.first, m.last, folded, was?.folded_count ?? 0);
      grew += readBytes(ranges, folded) - (was ? readBytes(was.ranges, was.folded) : 0);
    }
    return grew;
  }
  // Revoked lanes with no rows but the runner's state, whose prunes and kept reads wait to go to
  // their heirs, in the order they were found.
  const pending = new Set();
  // Some of what waits to fold, at most FOLD_ROWS prunes and kept reads, in one transaction: each
  // lane's prunes into its heir's, kind by kind, and its kept reads into its heir's, asset by asset,
  // naming the lanes folded in. A lane and its heir never fold in the same transaction; an heir
  // revoked with no rows waits to fold in turn.
  function foldSome(trees) {
    const prunes = [];
    const reads = [];
    const taken = new Set();
    const into = new Set();
    const done = [];
    const start = room();
    let left = start;
    for (const lane of pending) {
      if (left <= 0) break;
      if (hasRows(lane) || !trees.revoked(lane)) { done.push(lane); continue; }
      if (into.has(lane)) continue;
      const p = prunesAll.all(lane);
      const space = Math.max(0, left - 1 - p.length);
      const fetched = space > 0 ? keptSome.all(keyOf(lane), space) : [];
      const r = [];
      let used = 1 + p.length;
      for (const row of fetched) {
        const w = readWeight(row);
        if (r.length > 0 && used + w > left) break;
        r.push(row);
        used += w;
      }
      const heirs = new Set([...p, ...r].map((x) => x.heir));
      if ([...heirs].some((h) => taken.has(h))) continue;
      taken.add(lane);
      for (const h of heirs) into.add(h);
      prunes.push(...p);
      reads.push(...r);
      if (r.length === fetched.length && fetched.length < space) done.push(lane);
      left -= used;
    }
    work += start - left;
    if (start > left) folded = true;
    const by = (rows, key) => {
      const m = new Map();
      for (const r of rows) { if (!m.has(key(r))) m.set(key(r), []); m.get(key(r)).push(r); }
      return m;
    };
    const delta = new Map();
    const add = (lane, n) => delta.set(lane, (delta.get(lane) ?? 0) + n);
    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
      for (const mine of by(prunes, (p) => `${p.heir}\u0000${p.kind}`).values()) {
        const { heir, kind } = mine[0];
        const theirs = prunesOf.all(heir, kind);
        const all = [...theirs, ...mine];
        insertPrune.run(now, heir, kind, Math.max(0, ...theirs.map((p) => p.upto)), all.reduce((n, p) => n + p.rows, 0), all.reduce((n, p) => n + p.bytes, 0), heirOf(trees, heir));
        for (const p of all) dropPrune.run(p.id);
        add(heir, ROW_FIXED * (1 - theirs.length));
        for (const p of mine) add(p.lane, -ROW_FIXED);
      }
      for (const mine of by(reads, (r) => `${r.heir}\u0000${r.asset}`).values()) {
        const { heir, asset } = mine[0];
        const was = keptOf.get(heir, asset);
        const [m] = readsOf([], [...(was ? [was] : []), ...mine].map(readOf));
        const ranges = JSON.stringify(m.ranges);
        const folded = JSON.stringify([...json(was?.folded ?? '[]'), ...mine.flatMap((r) => [r.lane, ...json(r.folded)])].slice(0, FOLDED_NAMES));
        const count = (was?.folded_count ?? 0) + mine.reduce((n, r) => n + 1 + r.folded_count, 0);
        keep.run(heir, asset, was?.heir ?? heirOf(trees, heir), m.whole ? 1 : 0, ranges, m.calls, m.first, m.last, folded, count);
        add(heir, readBytes(ranges, folded) - (was ? readBytes(was.ranges, was.folded) : 0));
        for (const r of mine) {
          unkeep.run(r.lane, asset);
          add(laneOf(r.lane), -readBytes(r.ranges, r.folded));
        }
      }
      db.exec('COMMIT');
    } catch (e) {
      undo(db);
      throw e;
    }
    for (const [lane, n] of delta) grow(trees, lane, 0, n);
    for (const lane of done) pending.delete(lane);
    for (const h of into) if (h !== REVOKED && !hasRows(h) && trees.revoked(h) && size(h)) wait(h);
  }
  // The oldest of rows whose bytes bring the lane down to its target, and the bytes they free.
  const enough = (rows, over, bytesOf) => {
    let freed = 0;
    let n = 0;
    while (n < rows.length && freed < over) freed += bytesOf(rows[n++]);
    return [rows.slice(0, n), freed];
  };
  function prune(trees, lane, need) {
    flushPending();
    const before = total;
    const over = () => need - (before - total);
    const rows = () => Math.max(0, Math.floor(room() / PRUNED_COST));
    // Refused rows that wrote nothing: they go first.
    if (over() > 0 && rows()) {
      const [some, freed] = enough(oldestRefused.all(lane, rows()), over(), (r) => r.bytes);
      step(trees, lane, 'refused', some, freed, null, (r) => { dropCall.run(r.id); dropLinks.run(r.id, r.id); });
    }
    // Then the oldest rows' arguments, cut to their size and SHA-256: their sizes read first, and
    // the arguments of only the rows cut.
    if (over() > 0 && rows()) {
      const newest = newestId.get().id;
      const cuts = oldestArgs.all(lane, argsSeen.get(lane) ?? 0, lane, rows()).map((r) => ({ ...r, saves: r.size - cutBytes(r.size) }));
      if (!cuts.length) argsSeen.set(lane, newest - 1);
      const [some, freed] = enough(cuts, over(), (r) => r.saves);
      step(trees, lane, 'args', some, freed, null, (r) => cutArgs.run(cutOf(r.size, argsOf.get(r.id).args), r.id));
    }
    // Then whole rows, the assets and ranges they read kept first.
    if (over() > 0 && rows()) {
      const [some, freed] = enough(oldest.all(lane, rows()), over(), (r) => r.bytes);
      if (some.length) step(trees, lane, 'rows', some, freed, readsFor.all(lane, some.at(-1).id), (r) => { dropCall.run(r.id); dropRecords.run(r.id); dropLinks.run(r.id, r.id); });
    }
    if (lane !== REVOKED && trees.revoked(lane) && !hasRows(lane) && size(lane)) wait(lane);
  }
  // Whatever else is running now, by lane: each source a function that lists its calls in flight.
  const runningSources = new Set();
  const watchers = new Set();
  // Calls refused for the budget, by lane, since cut0 started: counted, never kept as rows.
  const over = new Map();
  const notify = () => { for (const fn of watchers) { try { fn(); } catch { /* a watcher that fails misses this one */ } } };

  // The other side of a linked call, in short: who made it and how it went there.
  const linkOut = (l) => {
    const r = json(l.result);
    return {
      id: l.other, side: l.side === 'door' ? 'external' : 'door', lane: l.lane, via: l.via, tool: l.tool, time: l.time, ms: l.ms, status: l.status === 0 ? null : l.status,
      line: r?.line ?? null, ...(r?.team ? { team: r.team, agent: r.agent ?? null, turn: r.turn ?? null } : {}), records: l.records,
    };
  };
  const callOut = (row, { records = 20 } = {}) => {
    if (!row) return row;
    const l = linkOf.get(row.id);
    return {
      id: row.id, time: row.time, lane: row.lane, via: row.via, tool: row.tool, project: row.project,
      args: json(row.args), result: json(row.result), status: row.status === 0 ? null : row.status, refusal: json(row.refusal),
      records: { count: row.records, list: recordsFor.all(row.id, records) }, ms: row.ms, class: row.class,
      model: row.declared_model, client: json(row.client), ...(l ? { link: linkOut(l) } : {}),
    };
  };

  const activity = {
    // A key to keep secret from here on, and what a text carries: 'kept' for one of those, 'key' or
    // 'link' for cut0's own (keyIn), or null.
    secret(key) { if (typeof key === 'string' && key) secrets.add(key); },
    unsecret: (text) => (typeof text === 'string' ? unsecret(text) : text),
    carries: (text) => ([...secrets].some((k) => String(text).includes(k)) ? 'kept' : keyIn(text)),
    // One call. blank: the door's filter for file paths and names.
    record({ time, ctx = {}, tool, args, result, error, events = [], ms, blank = (v) => v }) {
      if (secrets.size) {
        ({ ctx, tool, args } = deep({ ctx: { lane: ctx.lane, via: ctx.via, client: ctx.client }, tool, args }));
        if (error) error = { name: error.name, status: error.status, problems: deep(error.problems), message: unsecret(String(error.message ?? error)) };
      }
      const cleanText = (s) => {
        if (typeof s !== 'string') return null;
        const u = unsecret(s);
        const b = blank(u);
        return typeof b === 'string' ? unsecret(b) : String(b);
      };
      const [kept, hasP] = classed(args ?? {});
      let argsText = unsecret(JSON.stringify(noTokens(blank(kept))) ?? '{}');
      const size = Buffer.byteLength(argsText);
      if (size > ARGS_MAX) argsText = JSON.stringify({ truncated: true, bytes: size, sha256: sha256(argsText), head: argsText.slice(0, HEAD) });
      const summary = error ? null : blank(noTokens(summaryOf(result, { clean: cleanText })));
      const problems = error?.problems ?? [];
      const refusal = !error ? null : (error.name === 'Refusal'
        ? {
          status: error.status,
          problems: problems.slice(0, PROBLEMS_MAX).map((p) => ({
            field: short(cleanText(p.field), 200),
            ...(typeof p.code === 'string' && p.code ? { code: short(cleanText(p.code), 80) } : {}),
            ...(typeof p.ruling === 'string' && p.ruling ? { ruling: short(cleanText(p.ruling), 80) } : {}),
            fix: short(cleanText(p.fix), 1000),
          })),
          ...(problems.length > PROBLEMS_MAX ? { more: problems.length - PROBLEMS_MAX } : {}),
        }
        : { status: 500, error: short(cleanText(String(error.message ?? error).split('\n')[0]), 500) });
      const proj = typeof args?.project === 'string' ? unsecret(args.project).slice(0, 64) : null;
      const cachedIds = !error && events.length === 0 && tool !== 'read' ? getPushedIds(result) : null;
      const deferPushed = !!(cachedIds && cachedIds.length > DEFER_THRESHOLD);
      let records = null;
      let recordCount = 0;
      if (deferPushed) {
        recordCount = cachedIds.length;
      } else {
        records = recordsOf(events, tool, error ? null : result);
        if (secrets.size && records.length) {
          records = records.map((x) => ({
            record: unsecret(x.record),
            change: unsecret(x.change),
            kind: x.kind ? unsecret(x.kind) : null,
          }));
        }
        recordCount = records.length;
      }
      const cls = hasP ? 'P' : 'D';
      const client = ctx.client && typeof ctx.client === 'object' ? JSON.stringify({
        name: typeof ctx.client.name === 'string' ? unsecret(ctx.client.name).slice(0, 120) : null,
        version: typeof ctx.client.version === 'string' ? unsecret(ctx.client.version).slice(0, 60) : null,
      }) : null;
      const summaryText = summary === null ? null : unsecret(JSON.stringify(summary));
      const refusalText = refusal ? unsecret(JSON.stringify(refusal)) : null;
      let id;
      db.exec('BEGIN');
      try {
        const r = insert.run(time, ctx.lane ?? null, ctx.via ?? 'http', tool, proj,
          argsText, summaryText, error ? (error.status ?? 500) : 200, refusalText, recordCount, Math.round(ms * 1000) / 1000, cls, short(typeof args?.model === 'string' ? unsecret(args.model) : null, 120), client);
        id = Number(r.lastInsertRowid);
        if (!deferPushed) insertRecordsFast(id, records);
        db.exec('COMMIT');
        if (id > lastRowId) lastRowId = id;
      } catch (e) {
        undo(db);
        throw e;
      }
      if (deferPushed) {
        pendingPushed.push({ callId: id, lane: ctx.lane ?? null, time, project: proj, ids: cachedIds, offset: 0 });
        scheduleFlush();
      }
      notify();
      added(ctx.lane ?? null, bytesOf(argsText, summaryText, refusalText, client, ctx.lane, ctx.via ?? 'http', tool));
      return id;
    },

    // A call seen outside the door, by a connector (an external lane): kept once per key, with its
    // arguments and result as the connector redacted them. Returns the call's id, or null when the
    // key was kept before.
    external(call) {
      let { key, time, lane, via, tool, project = null, args = {}, result = null, status = 200, refusal = null, ms = 0, model = null, client = null, cls = 'P' } = call;
      if (secrets.size) ({ key, lane, via, tool, project, args, result, refusal, model, client } = deep({ key, lane, via, tool, project, args, result, refusal, model, client }));
      if (typeof key !== 'string' || !key || typeof lane !== 'string' || typeof via !== 'string' || typeof tool !== 'string') throw new Error('an external call needs key, lane, via and tool');
      if (hasKey.get(key)) return null;
      let argsText = unsecret(JSON.stringify(noTokens(args)) ?? '{}');
      if (argsText.length > EXTERNAL_MAX) argsText = JSON.stringify({ truncated: true, bytes: argsText.length });
      const full = result === null ? null : unsecret(JSON.stringify(noTokens(result)));
      const resultText = full && full.length > EXTERNAL_MAX ? JSON.stringify({ truncated: true, bytes: full.length, line: result?.line ?? null }) : full;
      const refusalText = refusal ? unsecret(JSON.stringify(noTokens(refusal))) : null;
      const clientText = client ? JSON.stringify({ name: short(client.name, 120), version: short(client.version, 60) }) : null;
      const names = [lane.slice(0, 120), via.slice(0, 40), tool.slice(0, 120)];
      let id;
      db.exec('BEGIN');
      try {
        const r = insert.run(time, names[0], names[1], names[2], typeof project === 'string' ? project.slice(0, 64) : null,
          argsText, resultText, status === null ? 0 : status, refusalText, 0, Math.max(0, Math.round(ms * 1000) / 1000), cls === 'D' ? 'D' : 'P', short(model, 120), clientText);
        id = Number(r.lastInsertRowid);
        insertKey.run(key, id);
        db.exec('COMMIT');
        if (id > lastRowId) lastRowId = id;
      } catch (e) {
        undo(db);
        throw e;
      }
      notify();
      added(names[0], via === 'runner' && STATE_TOOLS.includes(tool) ? 0 : bytesOf(argsText, resultText, refusalText, clientText, ...names));
      return id;
    },
    // A call of a lane refused for its budget: counted, not kept.
    overBudget(lane, now = Date.now()) {
      const o = over.get(lane) ?? { calls: 0, last: null };
      o.calls++;
      o.last = new Date(now).toISOString();
      over.set(lane, o);
    },

    // Whether an external call with this key is kept.
    hasExternal(key) { return !!hasKey.get(key); },
    // The same with the lane it was kept for: { lane }, null once its row was pruned; or null for a
    // call that was never kept.
    externalOf(key) { return laneOfKey.get(key) ?? null; },
    // How many were ever kept whose keys begin with this; a pruned row keeps its key.
    externalCount(prefix) { return db.prepare('SELECT count(*) AS n FROM call_keys WHERE substr(key, 1, ?) = ?').get(prefix.length, prefix).n; },

    // One call seen from both sides: the door's row and a connector's row. Both stay; each shows
    // the other as its link, and the calls list shows the pair once. A row is linked at most once,
    // and only while both rows are kept.
    link(door, external) {
      if (!Number.isInteger(door) || !Number.isInteger(external) || door === external) return false;
      db.exec('BEGIN');
      try {
        if (linkOf.get(door) || linkOf.get(external) || !exists.get(door) || !exists.get(external)) { undo(db); return false; }
        insertLink.run(door, external, 'door');
        insertLink.run(external, door, 'external');
        db.exec('COMMIT');
        notify();
        return true;
      } catch (e) {
        undo(db);
        throw e;
      }
    },
    // Door rows of one tool in a span of time not linked yet, oldest first: where a connector
    // looks for the door's side of a call it saw.
    doorCandidates({ tool, from, to, limit = 20 }) {
      return db.prepare(`SELECT id, time, args, client FROM calls WHERE tool = ? AND via IN ('mcp', 'http') AND time >= ? AND time <= ?
        AND id NOT IN (SELECT call FROM call_links) ORDER BY id LIMIT ?`).all(tool, from, to, limit)
        .map((r) => ({ id: r.id, time: r.time, args: json(r.args), client: json(r.client) }));
    },

    // A source of calls in flight: fn() returns [{ lane, tool, line, since, project, team, agent }].
    addRunning(fn) { runningSources.add(fn); },
    dropRunning(fn) { runningSources.delete(fn); },
    // A source's calls in flight changed: its watchers read them again.
    changed: notify,
    watch(fn) { watchers.add(fn); },
    unwatch(fn) { watchers.delete(fn); },
    running() {
      const out = [];
      for (const fn of runningSources) {
        try { out.push(...(fn() ?? []).filter((x) => x && typeof x.lane === 'string')); } catch { /* a source that fails shows nothing */ }
      }
      return out;
    },

    flush: flushPending,
    get(id) { flushed(); return callOut(db.prepare('SELECT * FROM calls WHERE id = ?').get(id), { records: RECORDS_MAX }); },
    // Calls after a call id, oldest first, as the calls list shows each one: where a reader of new rows goes on.
    after(id, limit = 100) { flushed(); return afterQ.all(id, limit).map((r) => callOut(r)); },
    lastProjectTime(project) { return lastProjectQ.get(project)?.time ?? null; },
    // A lane and each lane under it (<lane>.<sub>): its steps kept, the times of its first and last,
    // and its last step as the calls list shows it.
    tally(lane) {
      const MAX_ACTIVE_GAP_MS = 5 * 60 * 1000;
      const activeByLane = new Map();
      const prevEndByLane = new Map();
      for (const r of tallySpanQ.all(lane, `${lane}.`, `${lane}/`)) {
        const durMs = Number.isFinite(r.ms) && r.ms > 0 ? r.ms : 0;
        const startMs = Date.parse(r.time);
        let acc = activeByLane.get(r.lane) ?? 0;
        acc += durMs;
        if (Number.isFinite(startMs)) {
          const prevEnd = prevEndByLane.get(r.lane);
          if (prevEnd !== undefined) {
            const gap = startMs - prevEnd;
            if (gap > 0 && gap <= MAX_ACTIVE_GAP_MS) acc += gap;
          }
          const endMs = startMs + durMs;
          prevEndByLane.set(r.lane, prevEnd !== undefined ? Math.max(prevEnd, endMs) : endMs);
        }
        activeByLane.set(r.lane, acc);
      }
      return tallyQ.all(lane, `${lane}.`, `${lane}/`).map((r) => ({
        lane: r.lane, steps: r.steps, first: r.first, last: r.last,
        active_s: Math.round(((activeByLane.get(r.lane) ?? 0) / 1000) * 10) / 10,
        last_call: callOut(byId.get(r.id), { records: 0 }),
      }));
    },
    // A lane's task-list calls (TodoWrite, and tools whose name ends in update_plan), the newest
    // limit of them, oldest first.
    planRows(lane, limit = 200) {
      return planRowsQ.all(lane, limit).filter((r) => r.tool === 'TodoWrite' || r.tool.endsWith('update_plan')).reverse()
        .map((r) => ({ id: r.id, time: r.time, tool: r.tool, args: json(r.args), status: r.status === 0 ? null : r.status }));
    },
    // The lanes of one via with a call kept since a time, each with its newest call's time.
    recentLanes(via, since) { return recentLanesQ.all(since, via); },

    // Calls newest first: by lane, tool, project, time (since and until, ISO times), a record they
    // touched, and before a call id (to page back). A call seen from both sides shows once: as the
    // door's row, with the connector's as its link, unless the list is of the connector's lane. By
    // an asset, it also lists the reads of it kept in prunes, by lane (pruned_reads).
    list({ lane, tool, project, since, until, record, before, limit = 100 } = {}) {
      flushed();
      const where = [];
      const args = [];
      const add = (sql, v) => { where.push(sql); args.push(v); };
      if (lane) add('c.lane = ?', lane);
      else where.push("c.id NOT IN (SELECT call FROM call_links WHERE side = 'external')");
      if (tool) add('c.tool = ?', tool);
      if (project) add('c.project = ?', project);
      if (since) add('c.time >= ?', since);
      if (until) add('c.time < ?', until);
      if (Number.isInteger(before)) add('c.id < ?', before);
      if (record) add('c.id IN (SELECT call FROM call_records WHERE record = ?)', record);
      const n = Math.max(1, Math.min(500, Number.isInteger(limit) ? limit : 100));
      const rows = db.prepare(`SELECT c.* FROM calls c ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.id DESC LIMIT ?`).all(...args, n + 1);
      const more = rows.length > n;
      const items = rows.slice(0, n).map((r) => callOut(r));
      const kept = record && ASSET.test(record) ? keptOfAsset.all(record).filter((r) => !lane || r.lane === lane) : [];
      return { items, more, before: more ? items[items.length - 1].id : null, ...(kept.length ? { pruned_reads: kept.map((r) => ({ lane: laneOf(r.lane), ...readOf(r) })) } : {}) };
    },

    // Each lane: its name, scopes and budget (from its live token), the model it declared last
    // (in a call, or when its token was minted), its client, and its counts: the calls kept, the
    // calls refused for the budget since cut0 started, which are not kept, and the rows pruned.
    laneModel(lane) {
      if (typeof lane !== 'string' || !lane) return null;
      return declaredBy(lane)?.model ?? null;
    },
    profiles() {
      const tokens = store.tokens();
      const lanes = new Set([...tokens.map((t) => t.lane), ...db.prepare('SELECT DISTINCT lane FROM calls WHERE lane IS NOT NULL').all().map((r) => r.lane)]);
      return [...lanes].sort().map((lane) => activity.profile(lane, tokens));
    },
    profile(lane, tokens = store.tokens()) {
      const own = tokens.filter((t) => t.lane === lane);
      // A token past its expiry time is refused like a revoked one.
      const live = own.filter((t) => !t.revoked && !(t.expires && Date.parse(t.expires) <= Date.now()));
      const declared = declaredBy(lane);
      const client = db.prepare('SELECT client FROM calls WHERE lane = ? AND client IS NOT NULL ORDER BY id DESC LIMIT 1').get(lane);
      const n = db.prepare('SELECT count(*) AS calls, coalesce(sum(status >= 400), 0) AS refused, min(time) AS first, max(time) AS last FROM calls WHERE lane = ?').get(lane);
      const made = db.prepare("SELECT count(*) AS n FROM call_records r JOIN calls c ON c.id = r.call WHERE c.lane = ? AND r.change = 'created'").get(lane).n;
      const trees = treesOf(store);
      const head = trees.headOf(lane);
      sized(trees);
      return {
        lane, scopes: [...new Set(live.flatMap((t) => t.scopes))], budget: live.at(-1)?.budget ?? null,
        tokens: { live: live.length, revoked: own.length - live.length, minted: own[0]?.time ?? null },
        model: declared?.model ?? null, model_declared: declared?.time ?? null, client: json(client?.client ?? null),
        calls: n.calls, refused: n.refused, records_created: made, first_call: n.first, last_call: n.last,
        over_budget: { ...(over.get(lane) ?? { calls: 0, last: null }) },
        share: shareOf(trees, lane), bytes: size(lane),
        tree: { head, share: shareOf(trees, head), bytes: byHead.get(head)?.bytes ?? 0 },
        pruned: { ...prunedOf.get(lane), reads: keptAll.all(keyOf(lane)).map(readOf) },
      };
    },

    // What each lane is doing now: its state (running a call now, active in the last ten minutes,
    // or idle), the calls it is running, its last call, its calls in the last hour, its newest
    // checkpoint with what is next and its open questions, and its open decisions. A lane seen by a
    // connector also has its team (the session) and agent (a subagent's id, type and description).
    lastId: () => lastRowId,
    now({ now = Date.now(), activeMs = ACTIVE_MS } = {}) {
      const hourAgo = new Date(now - 3600000).toISOString();
      const inFlight = new Map();
      for (const r of activity.running()) {
        if (!inFlight.has(r.lane)) inFlight.set(r.lane, []);
        inFlight.get(r.lane).push({ tool: r.tool ?? null, line: r.line ?? null, since: r.since ?? null, project: r.project ?? null, ...(r.team ? { team: r.team, agent: r.agent ?? null } : {}) });
      }
      const profiles = activity.profiles();
      const known = new Set(profiles.map((p) => p.lane));
      const lanes = [...profiles, ...[...inFlight.keys()].filter((l) => !known.has(l)).map((lane) => ({ lane, model: null, client: null }))].map((p) => {
        const last = db.prepare('SELECT * FROM calls WHERE lane = ? ORDER BY id DESC LIMIT 1').get(p.lane);
        const cp = store.lastCheckpoint(p.lane);
        const open = store.listPosts({ lane: p.lane }).filter((x) => x.kind === 'decision' && x.status === 'open').length;
        const running = (inFlight.get(p.lane) ?? []).sort((a, b) => String(b.since ?? '').localeCompare(String(a.since ?? '')));
        const active = running.length > 0 || (!!last && now - Date.parse(last.time) < activeMs);
        const said = json(last?.result ?? null);
        const who = running.find((r) => r.team) ?? (said?.team ? said : null);
        return {
          lane: p.lane, model: p.model, client: p.client, state: running.length ? 'running' : active ? 'active' : 'idle', active, running,
          ...(who ? { team: who.team, agent: who.agent ?? null } : {}),
          last_call: last ? { id: last.id, time: last.time, tool: last.tool, project: last.project, status: last.status === 0 ? null : last.status, ms: last.ms, line: callLine({ ...last, args: json(last.args), result: said }) } : null,
          calls_last_hour: db.prepare('SELECT count(*) AS n FROM calls WHERE lane = ? AND time >= ?').get(p.lane, hourAgo).n,
          checkpoint: cp ? {
            event: cp.event, time: cp.time, done: cp.done, next: cp.next, open_questions: cp.open_questions,
            ...(cp.project ? { project: cp.project } : {}),
            ...(cp.scene !== undefined ? { scene: cp.scene } : {}),
          } : null,
          open_decisions: open,
        };
      });
      const latest = (l) => [l.running[0]?.since ?? '', l.last_call?.time ?? ''].sort().at(-1);
      lanes.sort((a, b) => (b.state === 'running') - (a.state === 'running') || String(latest(b)).localeCompare(String(latest(a))));
      const { running } = store.jobSummary();
      return { time: new Date(now).toISOString(), lanes, jobs: running.map((j) => ({ id: j.id, kind: j.kind, project: j.project, progress: j.progress })) };
    },
  };
  return activity;
}
