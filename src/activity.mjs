// The activity log: every call through the door (HTTP and MCP), kept beside the event log and
// outside its hash chain. A row holds who called (the lane, its client, any model the call
// declared), the tool, the arguments, a summary of the result, the refusal if there was one, the
// records the call wrote or changed, how long it took and when. Data classes apply to what is
// kept: file paths, file names and tokens are blanked, a record sent as class N is kept as its
// class only, and a row that holds a class P record is class P. Rows are only ever added. The owner reads it by lane, by time and by record, and
// as a "now" view of each lane's last call and checkpoint.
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
CREATE TABLE IF NOT EXISTS call_keys (key TEXT PRIMARY KEY, call INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS call_keys_no_update BEFORE UPDATE ON call_keys BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS call_keys_no_delete BEFORE DELETE ON call_keys BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TABLE IF NOT EXISTS call_links (call INTEGER PRIMARY KEY, other INTEGER NOT NULL, side TEXT NOT NULL CHECK (side IN ('door', 'external')));
CREATE TRIGGER IF NOT EXISTS call_links_no_update BEFORE UPDATE ON call_links BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS call_links_no_delete BEFORE DELETE ON call_links BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;
`;

// The events a call writes: the store adds each event it appends to the list of the call it runs in.
const scope = new AsyncLocalStorage();
export const withEvents = (list, fn) => scope.run(list, fn);
export const eventList = () => scope.getStore();

// A door row keeps its arguments up to ARGS_MAX bytes, else their size, hash and first HEAD
// characters, and a refusal's first PROBLEMS_MAX problems. A connector's row, from the owner's own
// transcripts, keeps up to EXTERNAL_MAX.
const ARGS_MAX = 8 * 1024;
const HEAD = 2000;
const PROBLEMS_MAX = 20;
const EXTERNAL_MAX = 64 * 1024;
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
// event's own) and changed otherwise; what a call supersedes, changed; what it read, read; the
// standing precedents its answer carried, pushed.
function recordsOf(events, tool, args, result) {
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
  for (const p of Array.isArray(result?.standing) ? result.standing : []) if (typeof p?.id === 'string') add(p.id, 'pushed', 'precedent');
  return [...out.values()].slice(0, RECORDS_MAX);
}

export function createActivity(db, store) {
  const insert = db.prepare(`INSERT INTO calls (time, lane, via, tool, project, args, result, status, refusal, records, ms, class, declared_model, client)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertRecord = db.prepare('INSERT OR IGNORE INTO call_records (call, record, change, kind) VALUES (?, ?, ?, ?)');
  const recordsFor = db.prepare('SELECT record, change, kind FROM call_records WHERE call = ? ORDER BY rowid LIMIT ?');
  const hasKey = db.prepare('SELECT call FROM call_keys WHERE key = ?');
  const insertKey = db.prepare('INSERT INTO call_keys (key, call) VALUES (?, ?)');
  const linkOf = db.prepare('SELECT l.other, l.side, c.* FROM call_links l JOIN calls c ON c.id = l.other WHERE l.call = ?');
  const insertLink = db.prepare('INSERT INTO call_links (call, other, side) VALUES (?, ?, ?)');
  const afterQ = db.prepare('SELECT * FROM calls WHERE id > ? ORDER BY id LIMIT ?');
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
      id: l.other, side: l.side === 'door' ? 'external' : 'door', lane: l.lane, via: l.via, tool: l.tool, time: l.time, ms: l.ms, status: l.status,
      line: r?.line ?? null, ...(r?.team ? { team: r.team, agent: r.agent ?? null, turn: r.turn ?? null } : {}), records: l.records,
    };
  };
  const callOut = (row, { records = 20 } = {}) => {
    if (!row) return row;
    const l = linkOf.get(row.id);
    return {
      id: row.id, time: row.time, lane: row.lane, via: row.via, tool: row.tool, project: row.project,
      args: json(row.args), result: json(row.result), status: row.status, refusal: json(row.refusal),
      records: { count: row.records, list: recordsFor.all(row.id, records) }, ms: row.ms, class: row.class,
      model: row.declared_model, client: json(row.client), ...(l ? { link: linkOut(l) } : {}),
    };
  };

  const activity = {
    // One call. blank: the door's filter for file paths and names.
    record({ time, ctx = {}, tool, args, result, error, events = [], ms, blank = (v) => v }) {
      const [kept, hasP] = classed(args ?? {});
      let argsText = JSON.stringify(noTokens(blank(kept))) ?? '{}';
      const size = Buffer.byteLength(argsText);
      if (size > ARGS_MAX) argsText = JSON.stringify({ truncated: true, bytes: size, sha256: sha256(argsText), head: argsText.slice(0, HEAD) });
      const summary = error ? null : blank(noTokens(summaryOf(result)));
      const problems = error?.problems ?? [];
      const refusal = !error ? null : blank(error.name === 'Refusal'
        ? { status: error.status, problems: problems.slice(0, PROBLEMS_MAX).map((p) => ({ field: short(p.field, 200), fix: short(p.fix, 1000) })), ...(problems.length > PROBLEMS_MAX ? { more: problems.length - PROBLEMS_MAX } : {}) }
        : { status: 500, error: short(String(error.message ?? error).split('\n')[0], 500) });
      const records = recordsOf(events, tool, args, error ? null : result);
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
        notify();
        return id;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },

    // A call seen outside the door, by a connector (an external lane): kept once per key, with its
    // arguments and result as the connector redacted them. Returns the call's id, or null when the
    // key was kept before.
    external({ key, time, lane, via, tool, project = null, args = {}, result = null, status = 200, refusal = null, ms = 0, model = null, client = null, cls = 'P' }) {
      if (typeof key !== 'string' || !key || typeof lane !== 'string' || typeof via !== 'string' || typeof tool !== 'string') throw new Error('an external call needs key, lane, via and tool');
      if (hasKey.get(key)) return null;
      let argsText = JSON.stringify(noTokens(args)) ?? '{}';
      if (argsText.length > EXTERNAL_MAX) argsText = JSON.stringify({ truncated: true, bytes: argsText.length });
      const resultText = result === null ? null : JSON.stringify(noTokens(result));
      db.exec('BEGIN');
      try {
        const r = insert.run(time, lane.slice(0, 120), via.slice(0, 40), tool.slice(0, 120), typeof project === 'string' ? project.slice(0, 64) : null,
          argsText, resultText && resultText.length > EXTERNAL_MAX ? JSON.stringify({ truncated: true, bytes: resultText.length, line: result?.line ?? null }) : resultText,
          status, refusal ? JSON.stringify(noTokens(refusal)) : null, 0, Math.max(0, Math.round(ms * 1000) / 1000), cls === 'D' ? 'D' : 'P', short(model, 120),
          client ? JSON.stringify({ name: short(client.name, 120), version: short(client.version, 60) }) : null);
        const id = Number(r.lastInsertRowid);
        insertKey.run(key, id);
        db.exec('COMMIT');
        notify();
        return id;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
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

    // One call seen from both sides: the door's row and a connector's row. Both stay; each shows
    // the other as its link, and the calls list shows the pair once. A row is linked at most once.
    link(door, external) {
      if (!Number.isInteger(door) || !Number.isInteger(external) || door === external) return false;
      db.exec('BEGIN');
      try {
        if (linkOf.get(door) || linkOf.get(external)) { db.exec('ROLLBACK'); return false; }
        insertLink.run(door, external, 'door');
        insertLink.run(external, door, 'external');
        db.exec('COMMIT');
        notify();
        return true;
      } catch (e) {
        db.exec('ROLLBACK');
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

    get(id) { return callOut(db.prepare('SELECT * FROM calls WHERE id = ?').get(id), { records: RECORDS_MAX }); },
    // Calls after a call id, oldest first, as the calls list shows each one: where a reader of new rows goes on.
    after(id, limit = 100) { return afterQ.all(id, limit).map((r) => callOut(r)); },

    // Calls newest first: by lane, tool, project, time (since and until, ISO times), a record they
    // touched, and before a call id (to page back). A call seen from both sides shows once: as the
    // door's row, with the connector's as its link, unless the list is of the connector's lane.
    list({ lane, tool, project, since, until, record, before, limit = 100 } = {}) {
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
      return { items, more, before: more ? items[items.length - 1].id : null };
    },

    // Each lane: its name, scopes and budget (from its live token), the model it declared last
    profiles() {
      const tokens = store.tokens();
      const lanes = new Set([...tokens.map((t) => t.lane), ...db.prepare('SELECT DISTINCT lane FROM calls WHERE lane IS NOT NULL').all().map((r) => r.lane)]);
      return [...lanes].sort().map((lane) => activity.profile(lane, tokens));
    },
    profile(lane, tokens = store.tokens()) {
      const own = tokens.filter((t) => t.lane === lane);
      // A token past its expiry time is refused like a revoked one.
      const live = own.filter((t) => !t.revoked && !(t.expires && Date.parse(t.expires) <= Date.now()));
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
        over_budget: { ...(over.get(lane) ?? { calls: 0, last: null }) },
      };
    },

    // What each lane is doing now: its state (running a call now, active in the last ten minutes,
    // or idle), the calls it is running, its last call, its calls in the last hour, its newest
    // checkpoint with what is next and its open questions, and its open decisions. A lane seen by a
    // connector also has its team (the session) and agent (a subagent's id, type and description).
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
          last_call: last ? { id: last.id, time: last.time, tool: last.tool, project: last.project, status: last.status, ms: last.ms, line: said?.line ?? json(last.refusal)?.problems?.[0]?.fix ?? null } : null,
          calls_last_hour: db.prepare('SELECT count(*) AS n FROM calls WHERE lane = ? AND time >= ?').get(p.lane, hourAgo).n,
          checkpoint: cp ? { event: cp.event, time: cp.time, done: cp.done, next: cp.next, open_questions: cp.open_questions } : null,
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
