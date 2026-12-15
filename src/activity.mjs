// The activity log: every call through the door (HTTP and MCP), kept beside the event log and
// outside its hash chain. A row holds who called (the lane, its client, any model the call
// declared), the tool, the arguments, a summary of the result, the refusal if there was one, the
// records the call wrote or changed, how long it took and when. Data classes apply to what is
// kept: file paths, file names and tokens are blanked, a record sent as class N is kept as its
// class only, and a row that holds a class P record is class P. Rows are only ever added. The owner reads it by lane, by time and by record, and
// as a "now" view of each lane's last call and checkpoint.
import { AsyncLocalStorage } from 'node:async_hooks';

export const CALLS = `
CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY, time TEXT NOT NULL, lane TEXT, via TEXT NOT NULL, tool TEXT NOT NULL,
  project TEXT, args TEXT NOT NULL, result TEXT, status INTEGER NOT NULL, refusal TEXT, records INTEGER NOT NULL, ms REAL NOT NULL,
  class TEXT NOT NULL CHECK (class IN ('P', 'D')), declared_model TEXT, client TEXT);
CREATE INDEX IF NOT EXISTS calls_lane ON calls (lane, id);
CREATE INDEX IF NOT EXISTS calls_time ON calls (time);
CREATE INDEX IF NOT EXISTS calls_tool ON calls (tool, id);
CREATE TABLE IF NOT EXISTS call_records (call INTEGER NOT NULL, record TEXT NOT NULL, change TEXT NOT NULL, kind TEXT, PRIMARY KEY (record, call, change));
CREATE INDEX IF NOT EXISTS call_records_call ON call_records (call);
CREATE TRIGGER IF NOT EXISTS calls_no_update BEFORE UPDATE ON calls BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS calls_no_delete BEFORE DELETE ON calls BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS call_records_no_update BEFORE UPDATE ON call_records BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS call_records_no_delete BEFORE DELETE ON call_records BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
`;

// The events a call writes: the store adds each event it appends to the list of the call it runs in.
const scope = new AsyncLocalStorage();
export const withEvents = (list, fn) => scope.run(list, fn);
export const eventList = () => scope.getStore();

const ARGS_MAX = 64 * 1024;
const RECORDS_MAX = 5000;
const TOKEN = /^cut0_[A-Za-z0-9_-]{16,}$/;
const RECORD_URI = /^cut0:\/\/[a-z_]+\/(?:[a-z0-9_-]+\/)?([a-z]\d+|a[0-9a-f]{16})$/;
const ACTIVE_MS = 10 * 60 * 1000;
const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
const short = (s, n) => (typeof s === 'string' ? s.slice(0, n) : null);

function noTokens(v) {
  if (typeof v === 'string') return TOKEN.test(v) ? '[token]' : v;
  if (Array.isArray(v)) return v.map(noTokens);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'token' ? '[token]' : noTokens(x)]));
  return v;
}

// Arguments as kept: every object marked class N reduced to its class. Returns [args, has class P].
function classed(v, seen = { p: false }) {
  if (Array.isArray(v)) return [v.map((x) => classed(x, seen)[0]), seen.p];
  if (v && typeof v === 'object') {
    if (v.class === 'N') return [{ class: 'N', withheld: 'class N' }, seen.p];
    if (v.class === 'P') seen.p = true;
    return [Object.fromEntries(Object.entries(v).map(([k, x]) => [k, classed(x, seen)[0]])), seen.p];
  }
  return [v, seen.p];
}

// What a result was, without its content: its line, the sizes of its lists, and its ids.
export function summaryOf(result) {
  if (result === undefined || result === null) return null;
  if (typeof result !== 'object') return { value: typeof result === 'string' ? result.slice(0, 200) : result };
  const s = { bytes: Buffer.byteLength(JSON.stringify(result) ?? '') };
  if (typeof result.line === 'string') s.line = result.line.slice(0, 500);
  const counts = {};
  for (const [k, v] of Object.entries(result)) {
    if (Array.isArray(v)) counts[k] = v.length;
    else if (v && typeof v === 'object' && Array.isArray(v.items)) counts[k] = v.items.length;
  }
  if (Object.keys(counts).length) s.counts = counts;
  for (const k of ['id', 'ref', 'run', 'uri', 'duplicate', 'unchanged', 'lane']) {
    if (['string', 'number', 'boolean'].includes(typeof result[k])) s[k] = result[k];
  }
  return s;
}

// The records of a call: each event's record, created when the event made it (its id is the
// event's own) and changed otherwise; what a call supersedes, changed; what it read, read.
function recordsOf(events, tool, args) {
  const out = new Map();
  const add = (record, change, kind) => { if (record && !out.has(`${record}\u0000${change}`)) out.set(`${record}\u0000${change}`, { record, change, kind }); };
  for (const e of events) {
    const m = /^[a-z]+(\d+)$/.exec(e.ref ?? '');
    if (!e.ref) add(`e${e.id}`, 'created', e.kind);
    else add(e.ref, m && Number(m[1]) === e.id ? 'created' : 'changed', e.kind);
    if (typeof e.supersedes === 'string') add(e.supersedes, 'changed', e.kind);
  }
  if (tool === 'read' && typeof args?.uri === 'string') {
    const m = RECORD_URI.exec(args.uri);
    if (m) add(m[1], 'read', null);
  }
  return [...out.values()].slice(0, RECORDS_MAX);
}

export function createActivity(db, store) {
  const insert = db.prepare(`INSERT INTO calls (time, lane, via, tool, project, args, result, status, refusal, records, ms, class, declared_model, client)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertRecord = db.prepare('INSERT OR IGNORE INTO call_records (call, record, change, kind) VALUES (?, ?, ?, ?)');
  const recordsFor = db.prepare('SELECT record, change, kind FROM call_records WHERE call = ? ORDER BY rowid LIMIT ?');

  const callOut = (row, { records = 20 } = {}) => row && {
    id: row.id, time: row.time, lane: row.lane, via: row.via, tool: row.tool, project: row.project,
    args: json(row.args), result: json(row.result), status: row.status, refusal: json(row.refusal),
    records: { count: row.records, list: recordsFor.all(row.id, records) }, ms: row.ms, class: row.class,
    model: row.declared_model, client: json(row.client),
  };

  const activity = {
    // One call. blank: the door's filter for file paths and names.
    record({ time, ctx = {}, tool, args, result, error, events = [], ms, blank = (v) => v }) {
      const [kept, hasP] = classed(args ?? {});
      let argsText = JSON.stringify(noTokens(blank(kept))) ?? '{}';
      if (argsText.length > ARGS_MAX) argsText = JSON.stringify({ truncated: true, bytes: argsText.length, head: argsText.slice(0, 16000) });
      const summary = error ? null : blank(noTokens(summaryOf(result)));
      const refusal = !error ? null : blank(error.name === 'Refusal'
        ? { status: error.status, problems: (error.problems ?? []).map((p) => ({ field: p.field, fix: short(p.fix, 1000) })) }
        : { status: 500, error: short(String(error.message ?? error).split('\n')[0], 500) });
      const records = recordsOf(events, tool, args);
      const cls = hasP ? 'P' : 'D';
      const client = ctx.client && typeof ctx.client === 'object' ? JSON.stringify({ name: short(ctx.client.name, 120), version: short(ctx.client.version, 60) }) : null;
      db.exec('BEGIN');
      try {
        const r = insert.run(time, ctx.lane ?? null, ctx.via ?? 'http', tool, typeof args?.project === 'string' ? args.project.slice(0, 64) : null,
          argsText, summary === null ? null : JSON.stringify(summary), error ? (error.status ?? 500) : 200, refusal ? JSON.stringify(refusal) : null,
          records.length, Math.round(ms * 1000) / 1000, cls, short(args?.model, 120), client);
        const id = Number(r.lastInsertRowid);
        for (const x of records) insertRecord.run(id, x.record, x.change, x.kind ?? null);
        db.exec('COMMIT');
        return id;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },

    get(id) { return callOut(db.prepare('SELECT * FROM calls WHERE id = ?').get(id), { records: RECORDS_MAX }); },

    // Calls newest first: by lane, tool, project, time (since and until, ISO times), a record they
    // touched, and before a call id (to page back).
    list({ lane, tool, project, since, until, record, before, limit = 100 } = {}) {
      const where = [];
      const args = [];
      const add = (sql, v) => { where.push(sql); args.push(v); };
      if (lane) add('c.lane = ?', lane);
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
      return { items, more, before: more ? items[items.length - 1].id : null };
    },

    // Each lane: its name, scopes and budget (from its live token), the model it declared last
    // (in a call, or when its token was minted), its client, and its counts.
    profiles() {
      const tokens = store.tokens();
      const lanes = new Set([...tokens.map((t) => t.lane), ...db.prepare('SELECT DISTINCT lane FROM calls WHERE lane IS NOT NULL').all().map((r) => r.lane)]);
      return [...lanes].sort().map((lane) => activity.profile(lane, tokens));
    },
    profile(lane, tokens = store.tokens()) {
      const own = tokens.filter((t) => t.lane === lane);
      const live = own.filter((t) => !t.revoked);
      const declared = db.prepare(`SELECT declared_model AS model, time FROM calls WHERE declared_model IS NOT NULL
        AND ((lane = ? AND tool <> 'token_mint') OR (tool = 'token_mint' AND json_extract(args, '$.lane') = ?)) ORDER BY id DESC LIMIT 1`).get(lane, lane);
      const client = db.prepare('SELECT client FROM calls WHERE lane = ? AND client IS NOT NULL ORDER BY id DESC LIMIT 1').get(lane);
      const n = db.prepare('SELECT count(*) AS calls, coalesce(sum(status >= 400), 0) AS refused, min(time) AS first, max(time) AS last FROM calls WHERE lane = ?').get(lane);
      const made = db.prepare("SELECT count(*) AS n FROM call_records r JOIN calls c ON c.id = r.call WHERE c.lane = ? AND r.change = 'created'").get(lane).n;
      return {
        lane, scopes: [...new Set(live.flatMap((t) => t.scopes))], budget: live.at(-1)?.budget ?? null,
        tokens: { live: live.length, revoked: own.length - live.length, minted: own[0]?.time ?? null },
        model: declared?.model ?? null, model_declared: declared?.time ?? null, client: json(client?.client ?? null),
        calls: n.calls, refused: n.refused, records_created: made, first_call: n.first, last_call: n.last,
      };
    },

    // What each lane is doing now: its last call, whether it called in the last ten minutes, its
    // calls in the last hour, its newest checkpoint with what is next and its open questions, and
    // its open decisions.
    now({ now = Date.now(), activeMs = ACTIVE_MS } = {}) {
      const hourAgo = new Date(now - 3600000).toISOString();
      const lanes = activity.profiles().map((p) => {
        const last = db.prepare('SELECT * FROM calls WHERE lane = ? ORDER BY id DESC LIMIT 1').get(p.lane);
        const cp = store.lastCheckpoint(p.lane);
        const open = store.listPosts({ lane: p.lane }).filter((x) => x.kind === 'decision' && x.status === 'open').length;
        return {
          lane: p.lane, model: p.model, client: p.client,
          active: !!last && now - Date.parse(last.time) < activeMs,
          last_call: last ? { id: last.id, time: last.time, tool: last.tool, project: last.project, status: last.status, ms: last.ms, line: json(last.result)?.line ?? json(last.refusal)?.problems?.[0]?.fix ?? null } : null,
          calls_last_hour: db.prepare('SELECT count(*) AS n FROM calls WHERE lane = ? AND time >= ?').get(p.lane, hourAgo).n,
          checkpoint: cp ? { event: cp.event, time: cp.time, done: cp.done, next: cp.next, open_questions: cp.open_questions } : null,
          open_decisions: open,
        };
      });
      lanes.sort((a, b) => String(b.last_call?.time ?? '').localeCompare(String(a.last_call?.time ?? '')));
      const { running } = store.jobSummary();
      return { time: new Date(now).toISOString(), lanes, jobs: running.map((j) => ({ id: j.id, kind: j.kind, project: j.project, progress: j.progress })) };
    },
  };
  return activity;
}
