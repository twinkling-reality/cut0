// The live stream: GET /api/owner/stream sends the owner what agents are doing as it happens, as
// Server-Sent Events. Rows of the activity log and events of the event log go out in order, each
// once, with an id that resumes the stream after a disconnect; what is in flight, the roster, the
// choices waiting on the owner and ingest progress go out as state when they change. A slow client
// is paused, never buffered without bound, and gets a resync marker when it is too far behind.
// Only the owner's board opens it, and class N never goes out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { Writable } from 'node:stream';
import { tmpDir, startTestDaemon, request, board, forged, bearer, mint, tool, ownerPost, waitFor, ROOT } from './helpers.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { createStream, parseCursor } from '../src/stream.mjs';
import { createScenePlans, proposeScene } from '../src/scene-plan.mjs';
import { createThreads } from '../src/threads.mjs';
import { within } from '../src/own-film.mjs';
import { giveWork } from '../src/scene-work.mjs';

// The messages of an event stream as the WHATWG parser reads them: each complete block's id, event,
// retry and data (parsed as JSON), and whether it was a comment.
function parse(text) {
  return text.split('\n\n').slice(0, -1).map((block) => {
    const m = {};
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) { m.comment = true; continue; }
      const i = line.indexOf(':');
      const [field, value] = i < 0 ? [line, ''] : [line.slice(0, i), line.slice(i + 1).replace(/^ /, '')];
      if (field === 'data') m.data = m.data === undefined ? value : `${m.data}\n${value}`;
      else if (['id', 'event', 'retry'].includes(field)) m[field] = value;
    }
    if (m.data !== undefined) m.json = JSON.parse(m.data);
    return m;
  });
}
const kept = (ms) => ms.filter((m) => m.event === 'call' || m.event === 'event');
const lastOf = (ms, event) => ms.filter((m) => m.event === event).at(-1);
const settle = () => new Promise((r) => { setImmediate(r); });
// Wait for the hub's next rounds, never for the clock.
async function until(fn) {
  for (let i = 0; i < 2000; i++) {
    if (fn()) return;
    await settle();
  }
  throw new Error('until: the condition never held');
}

// A writable that stands for the owner's connection. With hold, it accepts nothing until released,
// as a client that stops reading.
function sink({ hwm = 1 << 20, hold = false } = {}) {
  const chunks = [];
  const held = [];
  const w = new Writable({
    highWaterMark: hwm,
    write(chunk, enc, cb) { chunks.push(chunk.toString('utf8')); if (w.holding) held.push(cb); else cb(); },
  });
  w.holding = hold;
  w.release = () => { w.holding = false; held.splice(0).forEach((cb) => cb()); };
  w.messages = () => parse(chunks.join(''));
  return w;
}

// A hub on its own store; timers far off, so only the tests move state and heartbeats.
function hub(opts = {}) {
  const dir = tmpDir('stream-unit');
  let s = null;
  const store = openStore(path.join(dir, 'cut0.db'), { key: crypto.randomBytes(32), onHead: () => s?.wake() });
  s = createStream({ store, heartbeatMs: 3600000, stateMs: 3600000, ...opts });
  return { store, s, close: () => { s.stop(); store.close(); } };
}
let n = 0;
const row = (store, extra = {}) => store.activity.external({
  key: `k${++n}`, time: new Date().toISOString(), lane: 'lane-a', via: 'test', tool: 'find', args: { text: `call ${n}` }, result: { line: `Found ${n}` }, cls: 'D', ...extra,
});
// The log's fingerprint, and the id of where its head stands.
const logOf = (store) => store.db.prepare('SELECT hash FROM events ORDER BY id LIMIT 1').get()?.hash.slice(0, 8) ?? '00000000';
const heads = (store) => `${logOf(store)}-${store.head().id}-${store.db.prepare('SELECT coalesce(max(id), 0) AS id FROM calls').get().id}`;
// A stand-in for the door's output filter: any string carrying one of these is withheld.
const filter = (secrets) => (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'string' && secrets.some((t) => x.includes(t)) ? '[withheld: path]' : x)));

test('a cursor is "<log>-<event>-<call>"; anything else is refused with the fix', () => {
  assert.deepEqual(parseCursor('3f9a0c21-12-34'), { log: '3f9a0c21', event: 12, call: 34 });
  assert.deepEqual(parseCursor('00000000-0-0'), { log: '00000000', event: 0, call: 0 });
  assert.equal(parseCursor(undefined), null);
  assert.equal(parseCursor(''), null);
  for (const bad of ['abc', '12-34', '3f9a0c21-1-2-3', '3F9A0C21-1-2', '3f9a0c2-1-2', '3f9a0c21--1-2', '3f9a0c21-1.5-2', ' 3f9a0c21-12-34', '3f9a0c21-12', '3f9a0c21-99999999999999999-1']) {
    assert.throws(() => parseCursor(bad), (e) => e.name === 'Refusal' && e.status === 400 && e.problems[0].field === 'last-event-id', bad);
  }
});

test('scene changes, proposals, threads and who works where go out as events with their fields; a proposal\'s reason waits', async () => {
  const { store, s, close } = hub();
  try {
    createScenePlans({ store });
    createThreads({ store });
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    const lane = agentActor('lane-a', { tool: 'test' });
    const owner = (op) => { const b = store.ownerBegin([op]); return store.ownerFinish({ challenge: b.challenge, events: b.events })[0]; };
    owner({ op: 'scene', project: 'demo', action: 'add', name: 'Opening' });
    owner({ op: 'scene', project: 'demo', action: 'add', name: 'Ending' });
    const out = sink();
    s.attach(out);
    const opening = store.sceneFor('demo', 'opening').id;
    const sp = proposeScene(store, lane, 'demo', { action: 'rename', scene: opening, name: 'The opening', reason: 'a secret reason' }).id;
    owner({ op: 'scene_answer', project: 'demo', proposal: sp, answer: 'accept', text: 'fine' });
    const th = owner({ op: 'thread', project: 'demo', action: 'add', name: 'Tone', spans: [{ scene: opening, line: 'low' }] }).ref;
    giveWork(store, 'lane-a', 'demo', { scene: opening }, { by: 'lead' });
    await until(() => kept(out.messages()).length === 4);
    await settle();
    const ev = kept(out.messages()).map((m) => [m.json.kind, m.json.ref, m.json.data]);
    assert.deepEqual(ev, [
      ['scene_proposal', sp, { action: 'rename', scene: opening, name: 'The opening' }],
      ['scene', null, { action: 'rename', scene: opening, name: 'The opening', accepts: sp, text: 'fine' }],
      ['thread', th, { action: 'add', name: 'Tone', spans: [{ scene: opening, line: 'low' }] }],
      ['scene_work', 'lane-a', { lane: 'lane-a', scene: opening, by: 'lead' }],
    ]);
    assert.ok(!out.messages().some((m) => m.data?.includes('a secret reason')));
    proposeScene(store, lane, 'demo', { action: 'remove', scene: 'ending', reason: 'x' });
    s.wake();
    await until(() => (lastOf(out.messages(), 'waiting')?.json.scenes ?? []).length === 1);
    assert.deepEqual(Object.keys(lastOf(out.messages(), 'waiting').json.scenes[0]).sort(), ['action', 'by', 'lane', 'project', 'proposal', 'time']);
  } finally { close(); }
});

test('a fresh client starts at the head: hello first, then each new row and event once, with its lane\'s role and mark', async () => {
  const { store, s, close } = hub();
  try {
    row(store);
    store.joinRole({ role: 'Sound', lane: 'lane-a', source: 'mint' });
    const out = sink();
    s.attach(out);
    const [hello] = out.messages();
    assert.equal(hello.event, 'hello');
    assert.equal(hello.id, heads(store));
    assert.equal(hello.retry, '2000');
    assert.equal(hello.json.resumed, false);
    const id = row(store);
    store.joinRole({ role: 'Picks', lane: 'lane-b', source: 'mint' });
    await until(() => kept(out.messages()).length === 3);
    await settle();
    const ms = kept(out.messages());
    assert.equal(ms.length, 3, 'nothing from before the client connected, nothing twice');
    const call = ms.find((m) => m.event === 'call');
    assert.deepEqual([call.json.id, call.json.lane, call.json.tool, call.json.result.line], [id, 'lane-a', 'find', `Found ${n}`]);
    assert.equal(call.json.line, `Found ${n}`, 'a connector\'s call keeps the line its connector wrote');
    assert.deepEqual([call.json.role.role, call.json.role.name], ['sound', 'Sound']);
    assert.deepEqual(Object.keys(call.json.role.mark).sort(), ['colour', 'shape']);
    const events = ms.filter((m) => m.event === 'event');
    assert.deepEqual(events.map((m) => m.json.kind), ['role', 'role_join']);
    assert.deepEqual([events[0].json.data.role, events[0].json.data.name], ['picks', 'Picks']);
    assert.deepEqual([events[1].json.data.lane, events[1].json.data.role, events[1].json.data.source], ['lane-b', 'picks', 'mint']);
    assert.deepEqual(events[1].json.data.mark, events[0].json.data.mark);
    // Each id is where the client stands in both logs after that message.
    const at = ms.map((m) => parseCursor(m.id));
    for (let i = 1; i < at.length; i++) assert.ok(at[i].event >= at[i - 1].event && at[i].call >= at[i - 1].call && (at[i].event > at[i - 1].event || at[i].call > at[i - 1].call));
    assert.equal(at.at(-1).call, id);
    assert.equal(at.at(-1).event, events[1].json.id);
  } finally { close(); }
});

test('resume: a client that comes back with the last id it read gets everything after it, nothing twice and nothing missed', async () => {
  const { store, s, close } = hub();
  try {
    const start = parseCursor(heads(store));
    const a = sink();
    s.attach(a);
    for (let i = 0; i < 6; i++) {
      row(store);
      if (i % 2) store.joinRole({ role: `Role ${i}`, lane: `lane-${i}`, source: 'mint' });
    }
    await until(() => kept(a.messages()).length === 12);
    // The connection drops after the fifth message.
    const read = kept(a.messages()).slice(0, 5);
    a.destroy();
    await settle();
    assert.equal(s.clients().length, 0, 'a closed connection leaves the hub');
    for (let i = 6; i < 9; i++) { row(store); store.joinRole({ role: `Role ${i}`, lane: `lane-${i}`, source: 'mint' }); }
    const b = sink();
    s.attach(b, { after: parseCursor(read.at(-1).id) });
    assert.deepEqual([b.messages()[0].event, b.messages()[0].id, b.messages()[0].json.resumed], ['hello', read.at(-1).id, true]);
    const calls = store.db.prepare('SELECT id FROM calls WHERE id > ? ORDER BY id').all(start.call).map((r) => `c${r.id}`);
    const events = store.db.prepare("SELECT id FROM events WHERE id > ? AND kind IN ('role', 'role_join') ORDER BY id").all(start.event).map((r) => `e${r.id}`);
    await until(() => read.length + kept(b.messages()).length >= calls.length + events.length);
    await settle();
    const got = [...read, ...kept(b.messages())].map((m) => (m.event === 'call' ? `c${m.json.id}` : `e${m.json.id}`));
    assert.equal(new Set(got).size, got.length, 'nothing twice');
    assert.deepEqual([...got].sort(), [...calls, ...events].sort(), 'nothing missed');
    // Within each log the order is the log's own.
    for (const p of ['c', 'e']) {
      const ids = got.filter((x) => x[0] === p).map((x) => Number(x.slice(1)));
      assert.deepEqual(ids, [...ids].sort((x, y) => x - y));
    }
  } finally { close(); }
});

test('calls that finish out of the order they started still go out each once, in the log\'s order', async () => {
  const { store, s, close } = hub();
  try {
    const out = sink();
    s.attach(out);
    // The longer call started first and is kept second; an event comes between.
    const late = row(store, { time: '2026-01-01T10:00:05.000Z' });
    store.joinRole({ role: 'Between', lane: 'lane-z', source: 'mint' });
    const early = row(store, { time: '2026-01-01T10:00:01.000Z' });
    const next = row(store);
    await until(() => kept(out.messages()).filter((m) => m.event === 'call').length >= 3);
    await settle();
    const calls = kept(out.messages()).filter((m) => m.event === 'call').map((m) => m.json.id);
    assert.deepEqual(calls, [late, early, next]);
    const at = kept(out.messages()).map((m) => parseCursor(m.id).call);
    assert.deepEqual(at, [...at].sort((x, y) => x - y), 'the cursor never goes back');
  } finally { close(); }
});

test('an id this log never had, or one too far behind, gets a resync marker and goes on from the head', async () => {
  const { store, s, close } = hub({ backlogMax: 3 });
  try {
    store.joinRole({ role: 'Sound', lane: 'lane-a', source: 'mint' });
    for (let i = 0; i < 10; i++) row(store);
    const log = logOf(store);
    assert.notEqual(log, '00000000');
    // Ahead of this log (a log restored from a backup), and from another log at all.
    for (const after of [{ log, event: 9999, call: 9999 }, { log: 'ffffffff', event: 0, call: 1 }]) {
      const unknown = sink();
      s.attach(unknown, { after });
      const [hello, resync] = unknown.messages();
      assert.deepEqual([hello.event, resync.event, resync.json.reason, resync.id], ['hello', 'resync', 'unknown', heads(store)], JSON.stringify(after));
      assert.match(resync.json.line, /read the views again/);
      unknown.destroy();
    }
    const behind = sink();
    s.attach(behind, { after: { log, event: 0, call: 0 } });
    const [, resync] = behind.messages();
    assert.deepEqual([resync.event, resync.json.reason, resync.id], ['resync', 'behind', heads(store)]);
    // Within the limit, the client gets what it missed instead.
    const near = sink();
    const c = parseCursor(heads(store));
    s.attach(near, { after: { ...c, call: c.call - 2 } });
    await until(() => kept(near.messages()).length === 2);
    assert.equal(near.messages().some((m) => m.event === 'resync'), false);
    // Both go on from the head.
    const id = row(store);
    for (const out of [behind, near]) await until(() => kept(out.messages()).some((m) => m.json.id === id));
    assert.equal(kept(behind.messages()).length, 1, 'nothing from before the resync');
  } finally { close(); }
});

test('a slow client is paused at the high-water mark, nothing more is buffered for it, and it resyncs after it drains far behind', async () => {
  const { store, s, close } = hub({ backlogMax: 5 });
  try {
    const big = { args: { text: 'x'.repeat(1000) } };
    const out = sink({ hwm: 4096, hold: true });
    s.attach(out);
    for (let made = 0; !s.clients()[0].blocked; made++) {
      assert.ok(made < 200, 'the client never filled');
      row(store, big);
      await settle();
    }
    const { buffered } = s.clients()[0];
    assert.ok(buffered >= 4096 && buffered < 4096 + 4096, `buffered ${buffered}`);
    const skipped = [];
    for (let i = 0; i < 20; i++) skipped.push(row(store, big));
    await settle();
    await settle();
    assert.equal(s.clients()[0].buffered, buffered, 'nothing more is written while the client does not read');
    out.release();
    await until(() => out.messages().some((m) => m.event === 'resync'));
    const r = lastOf(out.messages(), 'resync');
    assert.deepEqual([r.json.reason, r.id], ['behind', heads(store)]);
    assert.ok(r.json.skipped >= 20, JSON.stringify(r.json));
    assert.equal(kept(out.messages()).some((m) => skipped.includes(m.json.id)), false, 'the backlog is skipped, not sent');
    const id = row(store);
    await until(() => kept(out.messages()).some((m) => m.json.id === id));
  } finally { close(); }
});

test('a slow client that is not far behind when it drains goes on from where it was, with no gap', async () => {
  const { store, s, close } = hub({ backlogMax: 1000 });
  try {
    const out = sink({ hwm: 2048, hold: true });
    s.attach(out);
    const first = n + 1;
    while (!s.clients()[0].blocked) { row(store, { args: { text: 'y'.repeat(800) } }); await settle(); }
    for (let i = 0; i < 4; i++) row(store);
    out.release();
    await until(() => kept(out.messages()).length === n - first + 1);
    await settle();
    const ids = kept(out.messages()).map((m) => m.json.id);
    assert.deepEqual(ids, ids.map((_, i) => ids[0] + i), 'every row once, in order');
    assert.equal(out.messages().some((m) => m.event === 'resync'), false);
  } finally { close(); }
});

test('state: calls in flight with their lane\'s role and mark, the jobs and the choices waiting, sent at connect and when they change', async () => {
  let waiting = [{ run: 'run-1', needs: 'plan', project: 'demo', title: 'Trim the intro' }];
  const { store, s, close } = hub({ waiting: () => waiting });
  try {
    store.joinRole({ role: 'Sound', lane: 'lane-a', source: 'mint' });
    let flying = [{ lane: 'lane-a', tool: 'find', line: 'Searching for "quiet"', since: '2026-01-01T10:00:00.000Z', project: 'demo' }];
    store.activity.addRunning(() => flying);
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    const post = store.addPost(agentActor('lane-a'), {
      project: 'demo', kind: 'decision', title: 'Which song', made: { how: 'written', basis: 'judged' },
      detail: { type: 'taste', question: 'Which song?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }], answer: 'pick' },
    }).post;
    const job = store.enqueueJob({ project: 'demo', ref: 'a0123456789abcdef', kind: 'loudness' }).id;
    store.startJob(job);
    store.jobProgress(job, 0.5);
    const out = sink();
    s.attach(out);
    const ms = out.messages();
    const running = lastOf(ms, 'running');
    assert.equal(running.id, undefined, 'state carries no id: the resume point stays where it was');
    assert.deepEqual(running.json.running.map((r) => [r.lane, r.tool, r.line, r.role.name]), [['lane-a', 'find', 'Searching for "quiet"', 'Sound']]);
    assert.ok(Number.isInteger(running.json.running[0].role.mark.shape));
    const wait = lastOf(ms, 'waiting');
    assert.deepEqual(wait.json.decisions.map((x) => [x.post, x.title, x.lane, x.project]), [[post.id, 'Which song', 'lane-a', 'demo']]);
    assert.deepEqual(wait.json.runs, waiting);
    assert.deepEqual(lastOf(ms, 'jobs').json.running.map((j) => [j.id, j.kind, j.progress]), [[job, 'loudness', 0.5]]);
    assert.deepEqual(lastOf(ms, 'agents').json.agents.map((a) => [a.role, a.name, a.state]), [['sound', 'Sound', 'running']]);
    const count = (event) => out.messages().filter((m) => m.event === event).length;
    // A call ends: the source tells the activity log's watchers, and the calls in flight go out at once.
    flying = [];
    store.activity.changed();
    await until(() => count('running') === 2);
    assert.deepEqual(lastOf(out.messages(), 'running').json.running, []);
    // An event makes the roster and the choices waiting again, never the calls in flight.
    flying = [{ lane: 'lane-a', tool: 'read', line: 'Read the brief', since: '2026-01-01T10:01:00.000Z', project: 'demo' }];
    waiting = [];
    store.joinRole({ role: 'Picks', lane: 'lane-b', source: 'mint' });
    await until(() => count('waiting') === 2);
    await settle();
    assert.deepEqual(lastOf(out.messages(), 'waiting').json.runs, []);
    assert.ok(lastOf(out.messages(), 'agents').json.agents.some((a) => a.name === 'Picks'));
    assert.equal(count('running'), 2, 'calls in flight are made again only when the activity log says so');
    // Each second, ingest progress, and only that: nothing else is made again, nothing unchanged sent again.
    waiting = [{ run: 'run-2', needs: 'pick', project: 'demo', title: 'Pick a cut' }];
    store.jobProgress(job, 0.75);
    s.tick();
    assert.equal(lastOf(out.messages(), 'jobs').json.running[0].progress, 0.75);
    s.tick();
    assert.deepEqual([count('waiting'), count('jobs'), count('running')], [2, 2, 2]);
  } finally { close(); }
});

test('what they liked and turned down is a mark, sent when it moves: at a word of theirs, and when its source says a copy is there', async () => {
  let copies = 0;
  const { store, s, close } = hub({ places: () => ({ mark: `${store?.head().id ?? 0}-${copies}` }) });
  const none = hub();
  try {
    const out = sink(), plain = sink();
    s.attach(out);
    none.s.attach(plain);
    assert.equal(lastOf(plain.messages(), 'places'), undefined, 'nothing of it where no source is given');
    const marks = () => out.messages().filter((m) => m.event === 'places').map((m) => m.json.mark);
    const [first] = marks();
    assert.equal(lastOf(out.messages(), 'places').id, undefined);
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    await until(() => marks().length === 2);
    assert.notEqual(marks()[1], first);
    // A call in an agent's lane says nothing of it, and a copy that is there does.
    row(store);
    await settle();
    await settle();
    assert.equal(marks().length, 2);
    copies = 1;
    s.wake(['places']);
    await until(() => marks().length === 3);
  } finally { close(); none.close(); }
});

test('the roster is made again on a slow timer, for a role going from active to idle', async () => {
  const { store, s, close } = hub({ rosterMs: 5 });
  try {
    store.joinRole({ role: 'Sound', lane: 'lane-a', source: 'mint' });
    const out = sink();
    s.attach(out);
    const state = () => lastOf(out.messages(), 'agents').json.agents.find((a) => a.name === 'Sound').state;
    assert.notEqual(state(), 'running');
    // A call in flight that no one tells the watchers of shows on the roster at the next round.
    store.activity.addRunning(() => [{ lane: 'lane-a', tool: 'find', line: 'Searching', since: '2026-01-01T10:00:00.000Z' }]);
    await waitFor(() => state() === 'running', { everyMs: 5, timeoutMs: 10000 });
    assert.deepEqual(lastOf(out.messages(), 'running').json.running, [], 'the timer makes the roster again, not the calls in flight');
  } finally { close(); }
});

test('what an agent that hears of one film alone sets off is told to the owner whole', async () => {
  const { store, s, close } = hub();
  try {
    for (const [lane, project, role] of [['lane-a', 'meadow', 'Picks'], ['lane-b', 'harbour', 'Sound']]) {
      store.createProject(DAEMON, { id: project, title: project });
      store.joinRole({ role, lane, source: 'mint', by: 'owner', title: null, project });
    }
    const out = sink();
    s.attach(out);
    const before = out.messages().length;
    within(['meadow'], () => store.joinRole({ role: 'Words', lane: 'lane-c', source: 'mint', by: 'lane-a', title: null, project: 'meadow' }));
    const agents = () => lastOf(out.messages().slice(before), 'agents')?.json.agents;
    await until(agents);
    assert.deepEqual(agents().map((a) => [a.name, typeof a.mark?.shape]).sort(), [['Picks', 'number'], ['Sound', 'number'], ['Words', 'number']]);
  } finally { close(); }
});

test('a state is filtered again once the head moves, so a path that came in later is caught', async () => {
  const secrets = [];
  const { store, s, close } = hub({ guard: filter(secrets) });
  try {
    store.activity.addRunning(() => [{ lane: 'lane-a', tool: 'read', line: 'Reading beach.mov', since: '2026-01-01T10:00:00.000Z', project: 'demo' }]);
    const out = sink();
    s.attach(out);
    assert.equal(lastOf(out.messages(), 'running').json.running[0].line, 'Reading beach.mov');
    // The file comes in (the head moves): the same line, made again, is caught.
    secrets.push('beach.mov');
    store.joinRole({ role: 'Sound', lane: 'lane-z', source: 'mint' });
    store.activity.changed();
    await until(() => lastOf(out.messages(), 'running').json.running[0].line === '[withheld: path]');
  } finally { close(); }
});

test('an error while serving one client disconnects that client alone, never the daemon', async () => {
  let armed = false;
  const lines = [];
  let filtered = 0;
  // A filter that throws once on a row of the activity log, when armed.
  const guard = (v) => {
    if (v?.tool !== undefined && v?.args !== undefined) {
      filtered++;
      if (armed) { armed = false; throw new Error('the filter failed'); }
    }
    return v;
  };
  const { store, s, close } = hub({ guard, log: (l) => lines.push(l) });
  try {
    // While a client connects and is sent what it missed: its headers are out, so its response
    // ends, and nothing is thrown.
    row(store);
    const back = heads(store);
    row(store);
    const res = Object.assign(sink(), { writeHead() {}, flushHeaders() {} });
    armed = true;
    s.serve({ headers: { 'last-event-id': back } }, res);
    assert.equal(res.destroyed, true);
    assert.equal(s.clients().length, 0);
    // While a row goes out live: the client it failed for is cut, the next one gets it.
    const a = sink();
    const b = sink();
    s.attach(a);
    s.attach(b);
    armed = true;
    let id = row(store);
    await until(() => kept(b.messages()).some((m) => m.json.id === id));
    assert.equal(a.destroyed, true);
    assert.equal(s.clients().length, 1);
    // While a paused client drains.
    const c = sink({ hwm: 1024, hold: true });
    s.attach(c);
    while (!s.clients().some((x) => x.blocked)) { row(store, { args: { text: 'w'.repeat(600) } }); await settle(); }
    let last = null;
    for (let i = 0; i < 3; i++) last = row(store);
    await until(() => kept(b.messages()).some((m) => m.json.id === last));
    s.wake();
    armed = true;
    c.release();
    await until(() => c.destroyed);
    assert.deepEqual(lines.filter((l) => l === 'stream: a client was disconnected (the filter failed)').length, 3);
    // The rest goes on, and each row is filtered once for all its clients.
    const d0 = sink();
    s.attach(d0);
    const before = filtered;
    id = row(store);
    await until(() => [b, d0].every((x) => kept(x.messages()).some((m) => m.json.id === id)));
    assert.equal(filtered - before, 1);
  } finally { close(); }
});

test('a client paused longer than pauseMs is disconnected, and comes back with its last id', async () => {
  const { store, s, close } = hub({ pauseMs: 20, backlogMax: 2 });
  try {
    const out = sink({ hwm: 1024, hold: true });
    s.attach(out);
    while (!s.clients()[0].blocked) { row(store, { args: { text: 'p'.repeat(600) } }); await settle(); }
    await waitFor(() => out.destroyed, { everyMs: 5, timeoutMs: 10000 });
    assert.equal(s.clients().length, 0);
    for (let i = 0; i < 5; i++) row(store);
    const back = sink();
    s.attach(back, { after: parseCursor(out.messages().filter((m) => m.id).at(-1).id) });
    const r = lastOf(back.messages(), 'resync');
    assert.deepEqual([r.json.reason, r.id], ['behind', heads(store)]);
  } finally { close(); }
});

test('heartbeats are comments, and shutdown sends close and ends each response', async () => {
  const { store, s, close } = hub({ heartbeatMs: 5 });
  try {
    const out = sink();
    s.attach(out);
    await waitFor(() => out.messages().some((m) => m.comment), { everyMs: 5, timeoutMs: 10000 });
    assert.equal(out.messages().filter((m) => m.comment).every((m) => m.id === undefined && m.event === undefined), true);
    s.stop();
    assert.equal(out.messages().at(-1).event, 'close');
    assert.equal(out.writableEnded, true);
    assert.equal(s.clients().length, 0);
    assert.throws(() => s.attach(sink()), (e) => e.name === 'Refusal' && e.status === 503, 'a stopped hub takes no one');
  } finally { close(); }
});

test('past the most open streams, the oldest gets close and ends, and the new one is served', async () => {
  const { s, close } = hub({ maxClients: 2 });
  try {
    const [a, b, c] = [sink(), sink(), sink()];
    s.attach(a);
    s.attach(b);
    s.attach(c);
    assert.equal(s.clients().length, 2);
    const bye = a.messages().at(-1);
    assert.deepEqual([bye.event, bye.id, a.writableEnded], ['close', undefined, true]);
    assert.match(bye.json.line, /a newer stream took this one's place/);
    assert.deepEqual([b.writableEnded, c.writableEnded, c.messages()[0].event], [false, false, 'hello']);
  } finally { close(); }
});

test('a stream opens whenever fewer than the most are open; past them, at most so many a minute end another, and one more is refused', async () => {
  let t = 0;
  const { s, close } = hub({ maxClients: 2, opensPerMinute: 3, now: () => t });
  try {
    // A board reloaded again and again: each stream ends before the next opens, and each opens.
    for (let i = 0; i < 20; i++) {
      const x = sink();
      s.attach(x);
      assert.equal(x.messages()[0].event, 'hello', `reload ${i + 1}`);
      t += 1000;
      x.destroy();
      await new Promise((r) => x.on('close', r));
    }
    const opened = [sink(), sink(), sink(), sink(), sink()].map((x) => { s.attach(x); t += 1000; return x; });
    assert.deepEqual(opened.map((x) => x.writableEnded), [true, true, true, false, false], 'the third, fourth and fifth each ended the oldest');
    assert.throws(() => s.attach(sink()), (e) => e.status === 429 && /3 streams opened in the last minute in place of another: open it again in 57 s/.test(e.problems[0].fix));
    assert.deepEqual(opened.map((x) => x.writableEnded), [true, true, true, false, false], 'a stream refused ends none');
    t += 60000;
    const later = sink();
    s.attach(later);
    assert.deepEqual([later.messages()[0].event, opened[3].writableEnded], ['hello', true]);
  } finally { close(); }
});

// ---------- the route, on a daemon ----------

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
let d;
let scripts;
let lane;
const url = (d0) => `http://127.0.0.1:${d0.port}/api/owner/stream`;
// One open stream: its status, headers and every message so far.
function open(headers = board(d)) {
  return new Promise((resolve, reject) => {
    const req = http.request(url(d), { headers }, (res) => {
      const s = { req, res, status: res.statusCode, headers: res.headers, raw: '', ended: false, messages: () => parse(s.raw) };
      res.setEncoding('utf8');
      res.on('data', (t) => { s.raw += t; });
      res.on('end', () => { s.ended = true; });
      resolve(s);
    });
    req.on('error', reject);
    req.end();
  });
}
const shut = (s) => { s.req.destroy(); };
const owner = (what, body) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: board(d) });
function script(name, lines) {
  fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  return `[script:${name}]`;
}
const init = { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' };

before(async () => {
  const dir = tmpDir('stream');
  scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts, { mode: 0o700 });
  d = await startTestDaemon('stream', {
    dataDir: path.join(dir, 'data'), stream: { heartbeatMs: 200, stateMs: 100, backlogMax: 20, opensPerMinute: 1000 },
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
  });
  d.store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  lane = await mint(d, 'lane-live');
});
after(async () => { await d?.stop(); });

test('only the owner\'s board opens the stream: 401 without the session, 403 for a lane token or another origin, 405 for other methods', async () => {
  const get = (headers, method = 'GET') => request(url(d), { method, headers });
  let r = await get(forged(d));
  assert.equal(r.status, 401, r.text);
  r = await get({ host: `127.0.0.1:${d.port}`, ...bearer(lane) });
  assert.equal(r.status, 403, 'a lane token is not the owner');
  r = await get({ ...bearer(lane), 'x-cut0-session': d.ownerSession });
  assert.equal(r.status, 403, 'the session alone, from outside the board page');
  r = await get({ ...board(d), origin: 'http://localhost:9' });
  assert.equal(r.status, 403, 'a page on another origin');
  r = await get({ ...board(d), 'sec-fetch-site': 'cross-site' });
  assert.equal(r.status, 403);
  r = await get(board(d), 'POST');
  assert.equal(r.status, 405);
  r = await get({ ...board(d), 'last-event-id': 'yesterday' });
  assert.equal(r.status, 400);
  assert.equal(r.json.problems[0].field, 'last-event-id');
  // A same-origin GET from the board carries no Origin at all (Fetch); that is the board too.
  const { origin, ...noOrigin } = board(d);
  const s = await open(noOrigin);
  assert.equal(s.status, 200);
  shut(s);
});

test('the stream: event-stream headers, hello first, then each door call as it happens, and heartbeats', async () => {
  const s = await open();
  try {
    assert.equal(s.status, 200);
    assert.match(s.headers['content-type'], /^text\/event-stream; charset=utf-8$/);
    assert.equal(s.headers['cache-control'], 'no-store');
    assert.equal(s.headers['x-accel-buffering'], 'no');
    await waitFor(() => s.messages().length);
    assert.equal(s.messages()[0].event, 'hello');
    const r = await tool(d, lane, 'find', { project: 'demo', text: 'quiet' });
    assert.equal(r.status, 200, r.text);
    const call = await waitFor(() => kept(s.messages()).find((m) => m.event === 'call' && m.json.lane === 'lane-live' && m.json.tool === 'find'));
    assert.deepEqual([call.json.via, call.json.project, call.json.status, call.json.role.name], ['http', 'demo', 200, 'lane-live']);
    assert.equal(call.json.args.text, 'quiet');
    assert.equal(call.json.line, 'Searched the project memory for "quiet"', 'a door call gets its plain line from the template, not from its reply');
    const no = await tool(d, lane, 'find', { project: 'nowhere', text: 'quiet' });
    assert.equal(no.status, 404, no.text);
    const refused = await waitFor(() => kept(s.messages()).find((m) => m.event === 'call' && m.json.project === 'nowhere'));
    assert.equal(refused.json.line, 'Searched the project memory for "quiet" (not allowed)');
    await waitFor(() => s.messages().some((m) => m.comment));
  } finally { shut(s); }
});

test('resume over HTTP: after a disconnect, Last-Event-ID gives every call after it and none twice', async () => {
  const a = await open();
  const seen = [];
  try {
    for (let i = 0; i < 3; i++) assert.equal((await tool(d, lane, 'find', { project: 'demo', text: `first ${i}` })).status, 200);
    await waitFor(() => kept(a.messages()).filter((m) => m.event === 'call').length >= 3);
    seen.push(...kept(a.messages()));
  } finally { shut(a); }
  for (let i = 0; i < 3; i++) assert.equal((await tool(d, lane, 'find', { project: 'demo', text: `while away ${i}` })).status, 200);
  const b = await open({ ...board(d), 'last-event-id': seen.at(-1).id });
  try {
    await waitFor(() => kept(b.messages()).filter((m) => m.json.args?.text?.startsWith('while away')).length === 3);
    const texts = [...seen, ...kept(b.messages())].filter((m) => m.event === 'call' && m.json.lane === 'lane-live').map((m) => m.json.args.text);
    assert.deepEqual(texts.filter((t) => /^(first|while away) /.test(t)), ['first 0', 'first 1', 'first 2', 'while away 0', 'while away 1', 'while away 2']);
    const ids = [...seen, ...kept(b.messages())].map((m) => `${m.event}${m.json.id}`);
    assert.equal(new Set(ids).size, ids.length);
  } finally { shut(b); }
});

test('a client that stops reading is paused with its buffer bounded, and resyncs when it reads again', async () => {
  const s = await open();
  try {
    await waitFor(() => d.stream.clients().length >= 1 && s.messages().length);
    s.res.pause();
    const big = 'z'.repeat(60000);
    const mine = () => d.stream.clients().find((c) => c.blocked);
    for (let made = 0; !mine(); made += 4) {
      assert.ok(made < 2000, 'the socket never filled');
      for (let i = 0; i < 4; i++) row(d.store, { lane: 'lane-slow', args: { text: big } });
      await settle();
    }
    const { buffered, hwm } = mine();
    for (let i = 0; i < 30; i++) row(d.store, { lane: 'lane-slow', args: { text: 'later' } });
    await settle();
    assert.ok(mine().buffered <= buffered, 'nothing more is written while the client does not read');
    assert.ok(buffered <= hwm + 70000, `buffered ${buffered} of ${hwm}`);
    s.res.resume();
    const r = await waitFor(() => lastOf(s.messages(), 'resync'));
    assert.equal(r.json.reason, 'behind');
    const id = row(d.store, { lane: 'lane-slow', args: { text: 'after' } });
    await waitFor(() => kept(s.messages()).some((m) => m.event === 'call' && m.json.id === id));
  } finally { shut(s); }
});

test('class N never goes out: no folder, path, file name or hold, while the calls that touched them do', async () => {
  const folder = path.join(tmpDir('stream-n'), 'Beach Day With Robin');
  const file = path.join(folder, 'Robin Laughing At Sea.mov');
  const s = await open();
  try {
    d.store.addFolder(DAEMON, 'demo', { path: folder });
    const asset = 'a00112233445566aa';
    d.store.recordAsset(extractorActor('probe', 'ffprobe', '7'), 'demo', { id: asset, path: file, type: 'video', probe: { duration: 3 } });
    assert.equal((await ownerPost(d, 'hold', { asset, hold: true })).status, 201);
    const since = d.store.db.prepare('SELECT max(id) AS id FROM calls').get().id;
    assert.equal((await tool(d, lane, 'ingest', { project: 'demo', folder })).status, 403);
    await tool(d, lane, 'find', { project: 'demo', text: path.basename(file) });
    const calls = await waitFor(() => {
      const c = kept(s.messages()).filter((m) => m.event === 'call' && m.json.lane === 'lane-live' && m.json.id > since);
      return c.some((m) => m.json.tool === 'ingest') && c.some((m) => m.json.tool === 'find') && c;
    });
    assert.equal(calls.find((m) => m.json.tool === 'ingest').json.args.folder, '[withheld: path]');
    await waitFor(() => lastOf(s.messages(), 'agents'));
    for (const secret of [folder, file, 'Robin Laughing', 'Beach Day With Robin', path.dirname(folder)]) {
      assert.equal(s.raw.includes(secret), false, `the stream carried ${secret}`);
      assert.equal(s.raw.includes(JSON.stringify(secret).slice(1, -1)), false);
    }
    assert.equal(kept(s.messages()).some((m) => m.event === 'event' && ['hold', 'folder', 'asset', 'asset-path', 'post-media', 'connector'].includes(m.json.kind)), false);
  } finally { shut(s); }
});

test('the output filter runs on the stream: a row and a call in flight that name a file come out withheld', async () => {
  const folder = path.join(tmpDir('stream-guard'), 'Lake Trip With Sam');
  const file = path.join(folder, 'Sam Diving Off The Dock.mov');
  d.store.addFolder(DAEMON, 'demo', { path: folder });
  d.store.recordAsset(extractorActor('probe', 'ffprobe', '7'), 'demo', { id: 'a00112233445566bb', path: file, type: 'video', probe: { duration: 2 } });
  const flying = () => [{ lane: 'lane-raw', tool: 'read', line: `Reading ${path.basename(file)}`, since: new Date().toISOString(), project: 'demo' }];
  const s = await open();
  try {
    // A source that kept them as they were (rows are meant to be kept blanked).
    const id = row(d.store, { lane: 'lane-raw', args: { text: folder }, result: { line: `Made a proxy of ${path.basename(file)}` } });
    d.store.activity.addRunning(flying);
    d.store.activity.changed();
    const call = await waitFor(() => kept(s.messages()).find((m) => m.event === 'call' && m.json.id === id));
    assert.deepEqual([call.json.args.text, call.json.result.line], ['[withheld: path]', '[withheld: path]']);
    const going = await waitFor(() => lastOf(s.messages(), 'running')?.json.running.find((r) => r.lane === 'lane-raw'));
    assert.equal(going.line, '[withheld: path]');
    for (const secret of [folder, file, path.basename(file), 'Sam Diving', 'Lake Trip With Sam']) {
      assert.equal(s.raw.includes(secret), false, `the stream carried ${secret}`);
    }
  } finally { d.store.activity.dropRunning(flying); shut(s); }
});

test('at most four streams are open at once: a fifth ends the oldest, which can come back with its last id', async () => {
  await waitFor(() => d.stream.clients().length === 0);
  const streams = [];
  try {
    for (let i = 0; i < 5; i++) streams.push(await open());
    assert.deepEqual(streams.map((x) => x.status), [200, 200, 200, 200, 200]);
    await waitFor(() => streams[0].ended);
    assert.equal(streams[0].messages().at(-1).event, 'close');
    assert.deepEqual(streams.slice(1).map((x) => x.ended), [false, false, false, false]);
    assert.equal(d.stream.clients().length, 4);
    const last = streams[0].messages().filter((m) => m.id).at(-1).id;
    const back = await open({ ...board(d), 'last-event-id': last });
    streams.push(back);
    await waitFor(() => back.messages().length > 0);
    assert.equal(back.messages()[0].json.resumed, true);
    await waitFor(() => streams[1].ended);
  } finally {
    streams.forEach(shut);
    await waitFor(() => d.stream.clients().length === 0);
  }
});

test('a run\'s steps arrive live with its role and mark: each row as it is kept, its tool call while it is in flight, its intent (class P) to the owner', async () => {
  const s = await open();
  try {
    const text = `Find the quiet parts. ${script('hold', [
      init,
      { type: 'assistant', stub_hold: true, message: { role: 'assistant', content: [{ type: 'text', text: 'I will look for the quiet parts first.' }, { type: 'tool_use', id: 'toolu_live_1', name: 'mcp__cut0__find', input: { project: 'demo', text: 'quiet' } }] }, session_id: 's' },
    ])}`;
    const r = await owner('run', { mode: 'ask', project: 'demo', text, role: 'Sound' });
    assert.equal(r.status, 202, r.text);
    const run = r.json.run;
    const flying = await waitFor(() => lastOf(s.messages(), 'running')?.json.running.find((x) => x.lane === run));
    assert.deepEqual([flying.tool, flying.line, flying.project, flying.role.name], ['mcp__cut0__find', 'Searched the project memory for "quiet"', 'demo', 'Sound']);
    assert.ok(Number.isInteger(flying.role.mark.colour));
    const rows = () => kept(s.messages()).filter((m) => m.event === 'call' && m.json.lane === run);
    await waitFor(() => rows().some((m) => m.json.tool === 'run_intent'));
    assert.deepEqual(rows().map((m) => m.json.tool), ['run_start', 'run_ready', 'run_intent']);
    assert.ok(rows().every((m) => m.json.role.name === 'Sound' && m.json.role.mark.shape === flying.role.mark.shape));
    const intent = rows().find((m) => m.json.tool === 'run_intent').json;
    assert.deepEqual([intent.class, intent.args.intent], ['P', 'I will look for the quiet parts first.']);
    const join = kept(s.messages()).find((m) => m.event === 'event' && m.json.kind === 'role_join' && m.json.data.lane === run);
    assert.deepEqual([join.json.class, join.json.data.name, join.json.data.source], ['P', 'Sound', 'run']);
    assert.equal((await owner('run/stop', { run })).status, 200);
    await waitFor(() => rows().some((m) => m.json.tool === 'run_end'));
    await waitFor(() => !lastOf(s.messages(), 'running').json.running.some((x) => x.lane === run));
  } finally { shut(s); }
});

test('choices waiting on the owner: a plan that waits for a yes and a decision post, gone once the owner answers', async () => {
  const s = await open();
  try {
    const text = `Trim the intro. ${script('plan-live', [init, { type: 'result', subtype: 'success', is_error: false, result: 'Trim clip 1 by 2 s at its start.', num_turns: 1, total_cost_usd: 0, permission_denials: '$denials' }])}`;
    const r = await owner('run', { mode: 'agent', project: 'demo', text });
    assert.equal(r.status, 202, r.text);
    const run = r.json.run;
    const w = await waitFor(() => lastOf(s.messages(), 'waiting')?.json.runs.find((x) => x.run === run));
    assert.deepEqual([w.needs, w.project, w.title], ['plan', 'demo', 'Trim the intro']);
    const p = await tool(d, lane, 'board_post', {
      project: 'demo', kind: 'decision', title: 'Which song', made: { how: 'written', basis: 'judged' }, key: 'song',
      detail: { type: 'taste', question: 'Which song?', options: [{ id: 'A', label: 'warm' }, { id: 'B', label: 'cool' }], answer: 'pick' },
    });
    assert.equal(p.status, 201, p.text);
    await waitFor(() => lastOf(s.messages(), 'waiting')?.json.decisions.some((x) => x.post === p.json.id));
    const post = kept(s.messages()).find((m) => m.event === 'event' && m.json.kind === 'post' && m.json.ref === p.json.id);
    assert.deepEqual([post.json.by, post.json.data.kind, post.json.data.title], ['lane-live', 'decision', 'Which song']);
    assert.equal((await ownerPost(d, 'answer', { post: p.json.id, option: 'A' })).status, 201);
    const answer = await waitFor(() => kept(s.messages()).find((m) => m.event === 'event' && m.json.kind === 'answer' && m.json.ref === p.json.id));
    assert.deepEqual([answer.json.by, answer.json.data.option], ['owner', 'A']);
    assert.equal('request' in answer.json.data, false, 'never the payload whole');
    await waitFor(() => !lastOf(s.messages(), 'waiting').json.decisions.some((x) => x.post === p.json.id));
    assert.equal((await owner('run/stop', { run })).status, 200);
    await waitFor(() => !lastOf(s.messages(), 'waiting').json.runs.some((x) => x.run === run));
  } finally { shut(s); }
});

test('export_download emits an SSE event for cross-tab board updates', async () => {
  const s = await open();
  try {
    const exp = d.store.recordExport(DAEMON, 'demo', { name: 'sse-cut', file: '/synthetic/sse-cut.fcpxml', sha256: 'e'.repeat(64), info: {} });
    d.store.recordExportDownload(DAEMON, exp.ref);
    const ev = await waitFor(() => kept(s.messages()).find((m) => m.event === 'event' && m.json.kind === 'export_download' && m.json.ref === exp.ref), { timeoutMs: 2000 });
    assert.deepEqual(ev.json.data, { export: exp.ref });
    assert.equal(ev.json.project, 'demo');
    assert.equal(ev.json.class, 'D');
  } finally { shut(s); }
});

test('when the daemon stops, an open stream gets close and ends', async () => {
  const s = await open();
  await waitFor(() => s.messages().length);
  await d.stop();
  d = null;
  await waitFor(() => s.ended);
  assert.equal(s.messages().at(-1).event, 'close');
  assert.match(s.messages().at(-1).json.line, /stopping/);
});
