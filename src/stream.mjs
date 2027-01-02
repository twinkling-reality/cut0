// The live stream: what agents are doing as it happens, for the owner's board, as Server-Sent
// Events (WHATWG HTML, "Server-sent events"). The daemon serves it at GET /api/owner/stream to the
// owner's board alone.
//
// Kept messages come from the two logs, in order, each once, with an id:
//   call   one row of the activity log, as the calls list shows it, with its lane's role and mark
//          and its plain line
//   event  one event of the event log of a kind in EVENT_KINDS, with a fixed set of its fields;
//          and as kind version_result, each version measured against a standing rule of the
//          owner's, with what it broke (version-results.mjs)
// The id is "<log>-<event id>-<call id>": the log's fingerprint (the start of its first event's
// hash), then where the client stands in both logs after that message. Both logs only append and
// their ids only grow, so a client that comes back with Last-Event-ID gets everything after it and
// nothing twice; an id of another log, or one ahead of this log, gets resync.
//
// State messages carry no id (the resume point stays where it was) and replace what the client
// holds; each goes out when a client connects and when it changes:
//   running  every call in flight, with its lane's role and mark
//   agents   the roster by role: mark, state, what it is doing, title, team
//   waiting  the choices waiting on the owner: open decision posts, runs waiting for a yes or a
//            pick, agents' scene changes waiting for an answer,
//            and agents' requests to listen to a clip
//   jobs     ingest progress
//   sent     a mark for each film that moves when a cut of it is sent (sent-films.mjs): that is done by
//            another program, and an open page plays the cut as it comes
//   log      only when the event log does not hold together: the first event that shows it, the line
//            for the owner, and whether cut0 writes to it all the same; whole again, it says so
//   followed the Claude Code sessions followed now, each with its lanes and its task list (only
//            when the daemon gives a source of them)
//   work_folders the work folders followed now: how many are on, how many versions were found
//            and how many files cannot be used, the newest of each by id, and a mark that changes
//            with anything in them, so the board reads the story and the work folders again (only
//            when the daemon gives a source of them; made again when that source says so)
//   places   a mark that moves with what they liked and turned down, and as the small copy of such a place is there (place-pages.mjs; only
//            when the daemon gives a source of it)
// running and followed are made again when the activity log's watchers are told (a row, a link, a
// call in flight starting or ending); agents, waiting and places also after each event, and agents on a slow timer, for a
// role going from active to idle; jobs each second.
// show, without an id and kept nowhere: a chat was told to use cut0 for a film ({ project }), and the page
// opened last shows it.
// Control: hello first (with the cursor, and `page`, the mark of the board's files as they are now:
// a page that met another mark before was opened on other files), resync (read the views again; the
// stream goes on from the head), close (the stream ends: cut0 is stopping, or a newer stream took
// its place), and a comment at each heartbeat.
//
// A wake-up reads what comes after each client's cursor from the database, so live delivery and
// resume are one path, and a write that was rolled back is never sent. A connection that stops
// taking data pauses its client: nothing more is written or buffered for it until it drains, and if
// it is then more than backlogMax kept messages behind, it gets resync instead of the backlog. A
// client paused longer than pauseMs is disconnected, and an error while serving a client
// disconnects that client alone; either comes back with its last id.
//
// Everything here is the owner's, so class P goes out. Class N never does: rows are kept without
// paths and names, events go out only of the kinds above, never of class N, each as a fixed set of
// its fields, and every message made from the logs or the views passes the door's output filter
// (guard), once a message until the next commit.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Refusal } from './refusal.mjs';
import { boardCall } from './reasons.mjs';
import { callLine } from './activity-lines.mjs';
import { createSentMarks } from './sent-films.mjs';

// opensPerMinute: the streams the owner's session opens in a minute in place of another (with
// maxClients open); past them one more is refused.
const STREAM = Object.freeze({ heartbeatMs: 15000, stateMs: 1000, rosterMs: 30000, progressThrottleMs: 250, pauseMs: 60000, retryMs: 2000, batch: 100, backlogMax: 1000, maxClients: 4, opensPerMinute: 12, now: Date.now });
const EVENT_KINDS = ['role', 'role_join', 'role_merge', 'post', 'answer', 'comment', 'run_decision', 'scene', 'scene_proposal', 'thread', 'scene_work', 'listen_decision', 'version_state', 'version_hold', 'prior_route', 'batch', 'batch_state', 'export_download', 'asset_tag', 'project', 'project_title', 'project_premise', 'story_plan', 'story_way', 'happening', 'clock', 'range_fact', 'range_fact_check', 'note_status', 'agent_ask', 'agent_ask_reply', 'person_name', 'person_link', 'place_name', 'asset_label', 'clip_answer'];
// A scene change's fields as the scene op takes them (scene-plan.mjs); a proposal's reason waits.
const SCENE_FIELDS = ['action', 'scene', 'scenes', 'parent', 'after', 'planned_after', 'at_s', 'name', 'names', 'children', 'sequences', 'role', 'line'];
const STATES = ['running', 'agents', 'waiting', 'jobs', 'progress', 'log', 'sent'];
// The states an event can change, and those a row of the activity log or a call in flight can.
const ON_EVENT = ['agents', 'waiting'];
const ON_CALL = ['running', 'agents', 'waiting'];
const CURSOR = /^([0-9a-f]{8})-(\d{1,15})-(\d{1,15})$/;
const NO_LOG = '0'.repeat(8);
const ROUNDS = 4;
const MADE_MAX = 1000;
const KINDS_SQL = EVENT_KINDS.map((k) => `'${k}'`).join(', ');
// Kept too: a version measured against at least one standing rule of the owner's
// (version-results.mjs).
const KEPT_SQL = `(kind IN (${KINDS_SQL}) OR (kind = 'version_result' AND json_extract(payload, '$.rule_count') > 0))`;
const pick = (p, keys) => Object.fromEntries(keys.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
// Two lists, each in its own log's order, as one list by time: each log's order is kept.
function merge(a, b) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) out.push(j >= b.length || (i < a.length && a[i].time <= b[j].time) ? a[i++] : b[j++]);
  return out;
}

// The cursor a client sends back as Last-Event-ID, or null when it sends none.
export function parseCursor(text) {
  if (text === undefined || text === null || text === '') return null;
  const m = CURSOR.exec(String(text));
  if (!m) throw new Refusal({ field: 'last-event-id', fix: 'Last-Event-ID is the id of the last message read, "<log>-<event>-<call>" such as "3f9a0c21-120-884", or leave it out to start from the head.' }, 400);
  return { log: m[1], event: Number(m[2]), call: Number(m[3]) };
}

const frame = ({ id, event, data, retry }) => `${retry ? `retry: ${retry}\n` : ''}${id ? `id: ${id}\n` : ''}event: ${event}\ndata: ${data}\n\n`;

// guard: the door's output filter. waiting(): the runs waiting on the owner (runner.mjs);
// listens(): the listens waiting for a yes (listen.mjs); followed(): the Claude Code sessions
// followed now (claude-code/connector.mjs), or null for none; workFolders(): the work folders
// followed now (work-folders/follower.mjs), or null for none.
export function createStream({ store, guard = (x) => x, waiting = () => [], listens = () => [], followed = null, workFolders = null, places = null, page = null, full = () => false, little = () => null, log = () => {}, ...options } = {}) {
  const o = { ...STREAM, ...Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) };
  const states = [...STATES, ...(followed ? ['followed'] : []), ...(workFolders ? ['work_folders'] : []), ...(places ? ['places'] : [])];
  const onEvent = places ? [...ON_EVENT, 'places'] : ON_EVENT;
  const onCall = followed ? [...ON_CALL, 'followed'] : ON_CALL;
  const db = store.db;
  const sentMarks = createSentMarks(store);
  const q = {
    events: db.prepare(`SELECT id, time, kind, project, actor, ref, class, payload FROM events WHERE id > ? AND id <= ? AND ${KEPT_SQL} AND class != 'N' ORDER BY id LIMIT ?`),
    lastCall: db.prepare('SELECT coalesce(max(id), 0) AS id FROM calls'),
    behind: db.prepare(`SELECT (SELECT count(*) FROM (SELECT 1 FROM events WHERE id > ? AND ${KEPT_SQL} AND class != 'N' LIMIT ?))
      + (SELECT count(*) FROM (SELECT 1 FROM calls WHERE id > ? LIMIT ?)) AS n`),
    first: db.prepare('SELECT hash FROM events ORDER BY id LIMIT 1'),
  };
  const clients = new Set();
  // Each state as it went out (after guard), and the head and source value it was made from.
  const current = {};
  const keys = {};
  const dirty = new Set();
  // Each kept message's data after guard, made once for every client until the next commit (a
  // later link changes a row; a later event can bring a path the filter must catch).
  const made = new Map();
  let logId = null;
  let scheduled = false;
  // What an agent's call sets off is made for the owner, not as that agent may read it.
  const outside = AsyncLocalStorage.snapshot();
  let stopped = false;
  let timers = null;

  function logOf() {
    if (logId === null) logId = q.first.get()?.hash?.slice(0, 8) ?? null;
    return logId ?? NO_LOG;
  }
  const head = () => ({ event: store.head().id, call: q.lastCall.get().id });
  const idOf = (c) => `${logOf()}-${c.event}-${c.call}`;
  // Kept messages after a client's cursor, counted up to limit.
  const behind = (c, limit) => q.behind.get(c.event, limit, c.call, limit).n;
  const json = (v) => JSON.stringify(guard(v));
  function once(key, make) {
    let v = made.get(key);
    if (v === undefined) {
      v = json(make());
      if (made.size >= MADE_MAX) made.delete(made.keys().next().value);
      made.set(key, v);
    }
    return v;
  }

  // The role a lane has now, with its mark, or null: asked once a lane each round.
  const roles = new Map();
  const roleOf = (lane) => {
    if (typeof lane !== 'string') return null;
    if (!roles.has(lane)) roles.set(lane, store.roleOfLane(lane));
    return roles.get(lane);
  };
  const byOf = (lane) => (lane === 'owner' ? { owner: true } : { lane, ...(roleOf(lane) ?? { role: null, name: null, mark: null }) });

  const DATA = {
    role: (p) => ({ role: p.key, name: p.name, mark: { shape: p.shape, colour: p.colour } }),
    role_join: (p) => ({ ...pick(p, ['role', 'name', 'lane', 'source', 'agent', 'team', 'title']), mark: store.getRole(p.role)?.mark ?? null }),
    role_merge: (p) => pick(p, ['from', 'into', 'note']),
    post: (p) => pick(p, ['kind', 'title', 'where', 'supersedes']),
    answer: (p) => pick(p, ['option', 'yes', 'text', 'confirms', 'relayed_by']),
    comment: (p) => pick(p, ['text']),
    run_decision: (p) => pick(p, ['action', 'run', 'plan', 'version']),
    scene: (p) => pick(p, [...SCENE_FIELDS, 'accepts', 'declines', 'text']),
    scene_proposal: (p) => pick(p, SCENE_FIELDS),
    thread: (p) => pick(p, ['action', 'thread', 'name', 'purpose', 'kind', 'spans', 'scenes']),
    scene_work: (p) => pick(p, ['lane', 'scene', 'thread', 'run', 'by']),
    listen_decision: (p) => pick(p, ['action', 'listen', 'name', 'seconds', 'label']),
    version_state: (p) => {
      const out = pick(p, ['branch', 'state', 'built_s', 'row', 'held']);
      if (Array.isArray(p.held_options)) out.held_options = p.held_options.map((o) => pick(o, ['id', 'label', 'branch']));
      else if (p.held_options === null) out.held_options = null;
      return out;
    },
    version_hold: (p) => pick(p, ['action', 'branch', 'held_was', 'to', 'option', 'option_label', 'text']),
    prior_route: (p) => pick(p, ['action', 'route', 'name', 'sequence', 'dropped_at', 'why', 'pieces']),
    batch: (p) => pick(p, ['action', 'batch', 'title', 'stop_at', 'limits', 'policy']),
    batch_state: (p) => pick(p, ['op', 'batch', 'key', 'status', 'stop_reason', 'pause_reason', 'run', 'attempts', 'reason', 'rulings', 'held', 'exports']),
    export_download: (p) => pick(p, ['export']),
    asset_tag: (p) => pick(p, ['asset', 'tag', 'remove']),
    project: (p) => pick(p, ['title']),
    project_title: (p) => pick(p, ['title']),
    project_premise: (p) => pick(p, ['premise']),
    story_plan: (p) => pick(p, ['premise', 'parts', 'songs']),
    story_way: (p) => pick(p, ['action', 'from', 'name']),
    happening: (p) => pick(p, ['act', 'happening']),
    clock: (p) => pick(p, ['act', 'camera']),
    range_fact: (p) => pick(p, ['asset', 'subject', 'from_s', 'to_s', 'kind', 'label', 'source', 'checked']),
    range_fact_check: (p) => pick(p, ['fact', 'checked', 'dispute']),
    note_status: (p) => pick(p, ['note', 'status', 'version', 'verified', 'reason']),
    agent_ask: (p) => pick(p, ['lane', 'role', 'scene', 'branch', 'text', 'shot_back', 'take_back']),
    agent_ask_reply: (p) => pick(p, ['asks', 'ref', 'by', 'note', 'model']),
    person_name: (p) => pick(p, ['person', 'name']),
    person_link: (p) => pick(p, ['act']),
    place_name: (p) => pick(p, ['cell', 'name']),
    asset_label: (p) => pick(p, ['asset', 'label']),
    clip_answer: (p) => pick(p, ['act', 'key']),
    version_result: (p) => ({
      ...pick(p, ['branch', 'scene', 'state', 'rule_count', 'breaks', 'line']),
      rules: (p.rules ?? []).map((r) => pick(r, ['check', 'measure', 'level', 'says', 'breaks', 'of', 'cuts', 'unmeasured', 'shots', 'kept', 'locked', 'line'])),
    }),
  };
  const eventOut = (ev) => ({
    id: ev.id, time: ev.time, kind: ev.kind, project: ev.project, ref: ev.ref, class: ev.class, by: ev.actor, data: DATA[ev.kind](JSON.parse(ev.payload)),
  });

  // Whether the log was broken at any time since this stream was made.
  let broke = false;
  const SOURCES = {
    running: () => ({
      running: store.activity.running().map((r) => ({
        lane: r.lane, tool: r.tool ?? null, line: r.line ?? null, since: r.since ?? null, project: r.project ?? null,
        ...(r.team ? { team: r.team, agent: r.agent ?? null } : {}), role: roleOf(r.lane),
      })).sort((a, b) => String(b.since ?? '').localeCompare(String(a.since ?? '')) || a.lane.localeCompare(b.lane) || String(a.tool).localeCompare(String(b.tool))),
    }),
    agents: () => ({
      agents: store.roleRoster().agents.map((a) => ({
        role: a.role, name: a.name, mark: a.mark, state: a.state, doing: a.doing, title: a.title, team: a.team, lane: a.lane, last_seen: a.last_seen,
      })),
    }),
    waiting: () => ({
      decisions: store.queue().map((p) => ({ post: p.id, project: p.project, lane: p.lane, by: byOf(p.lane), title: p.title, time: p.time })),
      runs: waiting(),
      scenes: store.listProjects().flatMap((x) => store.listSceneProposals(x.id, { status: 'open' }))
        .map((p) => ({ proposal: p.id, project: p.project, lane: p.author, by: byOf(p.author), action: p.action, time: p.time })),
      held: db.prepare(`SELECT bs.branch, bs.project, bs.held, bs.held_options, bs.held_by, bs.held_time, bs.author, bs.time, b.scene, b.label, b.author AS branch_author, b.time AS branch_time
        FROM branch_states bs JOIN branches b ON b.id = bs.branch WHERE bs.held IS NOT NULL ORDER BY bs.event`).all()
        .map((r) => {
          const actor = r.held_by ?? r.author ?? r.branch_author;
          let opts = null;
          if (r.held_options) {
            try { opts = JSON.parse(r.held_options).map((o) => pick(o, ['id', 'label', 'branch'])); } catch { opts = null; }
          }
          return {
            branch: r.branch, project: r.project, scene: r.scene, label: r.label, held: r.held,
            ...(opts ? { held_options: opts } : {}),
            lane: actor, by: byOf(actor), time: r.held_time ?? r.time ?? r.branch_time,
          };
        }),
      listens: listens(),
    }),
    jobs: () => {
      const j = store.jobSummary(undefined, { late: true });
      return { total: j.total, finished: j.finished, idle: j.idle, by_status: j.by_status, progress: j.progress, running: j.running };
    },
    progress: () => ({
      jobs: store.jobProgressSummary?.(undefined, { late: true }) ?? null,
      batches: store.batchProgressSummary?.() ?? null,
      items: store.listProgress?.({ limit: 100 }) ?? [],
    }),
    sent: () => ({ films: sentMarks() }),
    // Nothing while cut0 can save and there is room for more, so nothing is sent.
    log: () => {
      const t = store.logTrouble?.();
      const none = full(); const low = none ? null : little();
      broke ||= !!t || none || !!low;
      return t ? { whole: false, saves: t.saves, event: t.event, line: t.line } : none ? { whole: true, full: true } : broke ? { whole: true, ...(low ? { little: true } : {}) } : undefined;
    },
    followed: () => ({ sessions: followed() }),
    work_folders: () => workFolders(),
    places: () => places(),
  };
  // A state is filtered again only when its source gives another value or the head moved (a path
  // the filter must catch may have come in). A source that fails keeps its last state.
  function compute(kinds) {
    roles.clear();
    const h = store.head().id;
    for (const k of kinds) {
      try {
        const v = SOURCES[k]();
        const key = `${h}\n${JSON.stringify(v)}`;
        if (key !== keys[k]) { keys[k] = key; current[k] = json(v); }
      } catch (e) { log(`stream: ${k}: ${e.message}`); }
    }
  }

  function drop(c) {
    if (c.closed) return;
    c.closed = true;
    clearTimeout(c.pause);
    clients.delete(c);
    if (!clients.size && timers) { timers.forEach(clearInterval); timers = null; }
  }
  // A client the stream disconnects: after an error, or paused too long.
  function cut(c, why) {
    if (c.closed) return;
    log(`stream: a client was disconnected (${why})`);
    drop(c);
    c.out.destroy();
  }
  // One client's work: a throw disconnects that client, never the daemon.
  function safely(c, fn) {
    try { fn(); } catch (e) { cut(c, e.message); }
  }

  // One message to one client. False once its connection stops taking data: the client is paused.
  function send(c, text) {
    if (c.out.write(text)) return true;
    c.blocked = true;
    clearTimeout(c.pause);
    c.pause = setTimeout(() => cut(c, `paused longer than ${o.pauseMs / 1000} s`), o.pauseMs);
    c.pause.unref?.();
    return false;
  }
  function sendState(c) {
    for (const k of states) {
      if (c.blocked) return;
      if (current[k] === undefined || c.sent[k] === current[k]) continue;
      c.sent[k] = current[k];
      send(c, frame({ event: k, data: current[k] }));
    }
  }
  // The client goes on from the head: what it missed is for the views.
  function resync(c, reason, skipped = null) {
    Object.assign(c, head());
    const line = reason === 'unknown'
      ? 'That id is not from this log (another data folder, or a log restored from a backup): read the views again; the stream goes on from the head.'
      : `This stream fell ${skipped} changes behind: read the views again; the stream goes on from the head.`;
    return send(c, frame({ id: idOf(c), event: 'resync', data: JSON.stringify({ reason, skipped, line }) }));
  }

  // What comes after one client's cursor in both logs, oldest first, a batch of each a round. A
  // client with more to read goes on in the next turn of the event loop.
  function pump(c) {
    if (c.blocked || c.closed || stopped) return;
    roles.clear();
    for (let round = 0; round < ROUNDS; round++) {
      const top = store.head().id;
      const events = q.events.all(c.event, top, o.batch);
      const calls = store.activity.after(c.call, o.batch);
      const items = merge(events.map((ev) => ({ time: ev.time, ev })), calls.map((row) => ({ time: row.time, row })));
      for (const it of items) {
        if (it.ev) c.event = it.ev.id;
        else c.call = it.row.id;
        const text = it.ev ? frame({ id: idOf(c), event: 'event', data: once(`e${it.ev.id}`, () => eventOut(it.ev)) })
          : frame({ id: idOf(c), event: 'call', data: once(`c${it.row.id}`, () => { const row = boardCall(store, it.row); return { ...row, role: roleOf(it.row.lane), line: callLine(row) }; }) });
        if (!send(c, text)) return;
      }
      // Every event up to the head that goes out has gone out.
      if (events.length < o.batch) c.event = Math.max(c.event, top);
      if (events.length < o.batch && calls.length < o.batch) return;
    }
    c.more = true;
    setImmediate(() => safely(c, () => { c.more = false; pump(c); }));
  }

  function flush() {
    scheduled = false;
    if (stopped) return;
    compute([...dirty]);
    dirty.clear();
    for (const c of [...clients]) safely(c, () => { if (!c.more) pump(c); sendState(c); });
  }
  // Something was committed: read what is new, and make again the states it can change.
  function wake(kinds = onEvent) {
    made.clear();
    if (stopped || !clients.size) return;
    for (const k of kinds) dirty.add(k);
    if (scheduled) return;
    scheduled = true;
    outside(setImmediate, flush);
  }
  const onCalls = () => wake(onCall);
  let progressTimer = null;
  let lastProgressAt = 0;
  function flushProgress() {
    progressTimer = null;
    if (stopped || !clients.size) return;
    lastProgressAt = o.now();
    compute(['progress']);
    for (const c of [...clients]) safely(c, () => sendState(c));
  }
  function onProgress() {
    if (stopped || !clients.size || progressTimer) return;
    const wait = Math.max(0, o.progressThrottleMs - (o.now() - lastProgressAt));
    progressTimer = outside(setTimeout, flushProgress, wait);
    progressTimer.unref?.();
  }
  function tick() {
    if (stopped) return;
    compute(['jobs', 'progress', 'sent', 'log']);
    for (const c of [...clients]) safely(c, () => sendState(c));
  }
  // Paused clients get no heartbeat: nothing is written to them until they drain.
  function beat() {
    for (const c of [...clients]) if (!c.blocked) safely(c, () => send(c, ': keep-alive\n\n'));
  }

  function drained(c) {
    if (c.closed || stopped) return;
    clearTimeout(c.pause);
    c.blocked = false;
    if (behind(c, o.backlogMax + 1) > o.backlogMax && !resync(c, 'behind', behind(c, Number.MAX_SAFE_INTEGER))) return;
    sendState(c);
    if (!c.more) pump(c);
  }

  // A stream opens whenever fewer than the most are open. Past them, the oldest gets close and
  // ends, so the newest is served and the one ended can come back with its last id; at most
  // opensPerMinute opens a minute end another: one more is refused (429), and ends none.
  const opens = [];
  function admit() {
    if (stopped) throw new Refusal({ field: 'stream', fix: 'cut0 is stopping: open the stream again once it has started.' }, 503);
    if (clients.size >= o.maxClients) {
      const t = o.now();
      while (opens.length && t - opens[0] >= 60000) opens.shift();
      if (opens.length >= o.opensPerMinute) {
        throw new Refusal({ field: 'stream', fix: `${opens.length} streams opened in the last minute in place of another: open it again in ${Math.ceil((opens[0] + 60000 - t) / 1000)} s, and share one stream across the board's tabs.` }, 429);
      }
      opens.push(t);
    }
    const bye = frame({ event: 'close', data: JSON.stringify({ line: `a newer stream took this one's place (cut0 keeps ${o.maxClients} open): share one stream across the board's tabs, or open it again with the last id read.` }) });
    for (const c of [...clients].slice(0, Math.max(0, clients.size - o.maxClients + 1))) {
      safely(c, () => c.out.end(bye));
      drop(c);
    }
  }
  // hello, a resync when the client's id cannot be resumed, the state, then what it missed.
  function open(c, after) {
    Object.assign(c, head());
    let why = null;
    let skipped = null;
    if (after && (after.log !== logOf() || after.event > c.event || after.call > c.call)) why = 'unknown';
    else if (after) {
      const from = { event: after.event, call: after.call };
      if (behind(from, o.backlogMax + 1) > o.backlogMax) { why = 'behind'; skipped = behind(from, Number.MAX_SAFE_INTEGER); } else Object.assign(c, from);
    }
    const mark = page?.();
    send(c, frame({
      retry: o.retryMs, id: idOf(c), event: 'hello',
      data: JSON.stringify({ line: 'What agents are doing, as it happens. Send the id of the last message read back as Last-Event-ID to go on from there.', resumed: !!after && !why, heartbeat_s: o.heartbeatMs / 1000, ...(mark ? { page: mark } : {}) }),
    }));
    if (why) resync(c, why, skipped);
    compute(states);
    sendState(c);
    pump(c);
  }
  // One client on a writable (the owner's response).
  function attach(out, { after = null, admitted = false } = {}) {
    if (!admitted) admit();
    const c = { out, event: 0, call: 0, blocked: false, more: false, closed: false, sent: {}, pause: null };
    clients.add(c);
    out.on('drain', () => safely(c, () => drained(c)));
    out.on('close', () => drop(c));
    out.on('error', () => drop(c));
    if (!timers) {
      timers = [setInterval(tick, o.stateMs), setInterval(() => wake(['agents']), o.rosterMs), setInterval(beat, o.heartbeatMs)];
      timers.forEach((t) => t.unref?.());
    }
    safely(c, () => open(c, after));
    return c;
  }

  store.activity.watch(onCalls);
  store.watchProgress?.(onProgress);
  return {
    wake,
    tick,
    attach,
    // Where both logs stand now, as a client would say it: what the board's first read gives, so that its
    // stream goes on from there and nothing is lost between the two.
    cursor: () => idOf(head()),
    // GET /api/owner/stream and GET /api/board/events, once the daemon has checked it is the owner's board.
    serve(req, res) {
      const after = parseCursor(req.headers['last-event-id']);
      admit();
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      res.flushHeaders();
      // The headers are sent: an error from here ends this response, never the daemon's error reply.
      try { attach(res, { after, admitted: true }); } catch (e) { log(`stream: ${e.message}`); res.destroy(); }
    },
    // Shows a film on the page that was opened last. False where no page is open that can be told.
    show(project) {
      const c = [...clients].filter((x) => !x.blocked).at(-1);
      if (!c || stopped) return false;
      safely(c, () => send(c, frame({ event: 'show', data: JSON.stringify({ project }) })));
      return true;
    },
    // Each open stream: its cursor, whether it is paused, and what its connection holds.
    clients: () => [...clients].map((c) => ({ event: c.event, call: c.call, blocked: c.blocked, buffered: c.out.writableLength, hwm: c.out.writableHighWaterMark })),
    // When the daemon stops: each client gets close and its response ends.
    stop() {
      if (stopped) return;
      stopped = true;
      store.activity.unwatch(onCalls);
      store.unwatchProgress?.(onProgress);
      if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }
      const bye = frame({ event: 'close', data: JSON.stringify({ line: 'cut0 is stopping: open the stream again once it has started.' }) });
      for (const c of [...clients]) {
        safely(c, () => c.out.end(bye));
        drop(c);
      }
      if (timers) { timers.forEach(clearInterval); timers = null; }
    },
  };
}
