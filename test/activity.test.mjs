// The activity log: every door and MCP call kept outside the hash chain, with its lane, tool,
// arguments (paths, tokens and class N records blanked), result summary, refusal, the records it
// wrote or changed, its duration and time; only ever added to; read by the owner alone, by lane,
// time and record, as a "now" view, and as lane profiles with the model each lane declared.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, startTestDaemon, request, bearer, mint, tool, boardGet } from './helpers.mjs';
import { MODERN } from '../src/mcp.mjs';
import { DAEMON } from '../src/store.mjs';
import { CALLS, createActivity } from '../src/activity.mjs';

const P = 'io.modelcontextprotocol/';
let d;
let lane;
let nextId = 1;
const mcp = (token, method, params = {}) => request(`${d.api}/mcp`, {
  method: 'POST',
  body: { jsonrpc: '2.0', id: nextId++, method, params: { ...params, _meta: { [`${P}protocolVersion`]: MODERN, [`${P}clientCapabilities`]: {}, [`${P}clientInfo`]: { name: 'test-client', version: '2.1' } } } },
  headers: { ...bearer(token), accept: 'application/json, text/event-stream', 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(method === 'tools/call' ? { 'mcp-name': params.name } : {}) },
});
const calls = (q = '') => boardGet(d, `/api/board/activity${q}`);
const claim = (value, extra = {}) => ({ subject: 'project', predicate: 'pace.note', value, confidence: 0.5, basis: 'judged', ...extra });

before(async () => {
  d = await startTestDaemon('activity');
  d.store.createProject(DAEMON, { id: 'act', title: 'Act' });
  lane = await mint(d, 'lane-act', ['read', 'propose', 'post']);
});
after(async () => { await d?.stop(); });

test('a call is kept with its lane, tool, arguments, result summary, records, duration and time', async () => {
  const head = d.store.head().id;
  const r = await tool(d, lane, 'propose', { project: 'act', claims: [claim('the middle drags')] });
  assert.equal(r.status, 201, r.text);
  const [id] = r.json.ids;
  const call = d.store.activity.list({ lane: 'lane-act', tool: 'propose' }).items[0];
  assert.deepEqual([call.lane, call.via, call.tool, call.project, call.status, call.class], ['lane-act', 'http', 'propose', 'act', 200, 'D']);
  assert.equal(call.args.claims[0].value, 'the middle drags');
  assert.ok(call.ms >= 0 && Date.parse(call.time) > 0);
  assert.ok(call.result.bytes > 0);
  const created = call.records.list.filter((x) => x.change === 'created');
  assert.equal(created.length, 1);
  assert.equal(created[0].record, id);
  assert.equal(created[0].kind, 'claim');
  assert.equal(d.store.head().id, head + 1, 'the log has the claim and nothing for the call itself');
  assert.equal(d.store.verifyChain().ok, true);
  // A supersede changes the claim it replaces.
  const c1 = created[0].record;
  const r2 = await tool(d, lane, 'propose', { project: 'act', claims: [claim('the middle drags a little', { supersedes: c1 })] });
  assert.equal(r2.status, 201, r2.text);
  const touched = d.store.activity.list({ record: c1 }).items;
  assert.deepEqual(touched.map((c) => c.records.list.find((x) => x.record === c1).change), ['changed', 'created']);
});

test('refusals are kept; paths, tokens and class N records are not', async () => {
  const folder = path.join(os.homedir(), 'Footage that is not there');
  const r = await tool(d, lane, 'ingest', { project: 'act', folder });
  assert.equal(r.status, 403, 'this lane has no ingest scope');
  const refused = d.store.activity.list({ lane: 'lane-act', tool: 'ingest' }).items[0];
  assert.equal(refused.status, 403);
  assert.match(refused.refusal.problems[0].fix, /ingest/);
  assert.equal(refused.args.folder, '[withheld: path]');
  const minted = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'lane-tmp', model: 'model-from-mint' }, headers: bearer(d.leadToken) });
  assert.equal(minted.status, 201);
  await request(`${d.api}/api/tokens/revoke`, { method: 'POST', body: { token: minted.json.token }, headers: bearer(d.leadToken) });
  const text = d.store.db.prepare('SELECT group_concat(args) || group_concat(coalesce(result, \'\')) AS t FROM calls').get().t;
  assert.ok(!text.includes(minted.json.token), 'no token in the activity log');
  assert.ok(!text.includes(folder) && !text.includes(os.homedir()), 'no path in the activity log');
  const n = await tool(d, lane, 'propose', { project: 'act', claims: [claim('a private aside', { class: 'N' })] });
  assert.equal(n.status, 201, n.text);
  const p = await tool(d, lane, 'propose', { project: 'act', claims: [claim('a shared aside', { class: 'P' })] });
  assert.equal(p.status, 201, p.text);
  const [pCall, nCall] = d.store.activity.list({ lane: 'lane-act', tool: 'propose', limit: 2 }).items;
  assert.deepEqual(nCall.args.claims[0], { class: 'N', withheld: 'class N' });
  assert.equal(nCall.class, 'D');
  assert.deepEqual([pCall.class, pCall.args.claims[0].value], ['P', 'a shared aside']);
});

test('only ever added to', () => {
  assert.throws(() => d.store.db.exec('UPDATE calls SET tool = \'x\''), /append-only/);
  assert.throws(() => d.store.db.exec('DELETE FROM calls'), /append-only/);
  assert.throws(() => d.store.db.exec('DELETE FROM call_records'), /append-only/);
});

test('MCP calls carry their client, and a model declared at lane_resume or at mint is the lane profile\'s', async () => {
  const resumed = await mcp(lane, 'tools/call', { name: 'lane_resume', arguments: { model: 'model-from-resume' } });
  assert.equal(resumed.status, 200, resumed.text);
  assert.ok(!resumed.json.result.isError, resumed.text);
  const call = d.store.activity.list({ lane: 'lane-act', tool: 'lane_resume' }).items[0];
  assert.deepEqual([call.via, call.client, call.model], ['mcp', { name: 'test-client', version: '2.1' }, 'model-from-resume']);
  const profile = d.store.activity.profile('lane-act');
  assert.deepEqual([profile.model, profile.client.name, profile.scopes, profile.tokens.live], ['model-from-resume', 'test-client', ['read', 'propose', 'post'], 1]);
  assert.equal(profile.budget.posts_per_hour, 120);
  assert.ok(profile.calls >= 6 && profile.refused >= 1 && profile.records_created >= 4);
  const tmp = d.store.activity.profile('lane-tmp');
  assert.deepEqual([tmp.model, tmp.tokens.live, tmp.tokens.revoked], ['model-from-mint', 0, 1]);
});

test('the owner reads it on the board: by lane, time and record, one call, now, and lane profiles', async () => {
  const cp = await tool(d, lane, 'lane_checkpoint', { done: 'read the edit', next: 'propose pace notes', open_questions: ['is the middle too long?'] });
  assert.equal(cp.status, 201, cp.text);
  const byLane = await calls('?lane=lane-act&limit=2');
  assert.equal(byLane.status, 200, byLane.text);
  assert.equal(byLane.json.items.length, 2);
  assert.equal(byLane.json.more, true);
  const older = await calls(`?lane=lane-act&before=${byLane.json.before}&limit=500`);
  assert.ok(older.json.items.every((c) => c.id < byLane.json.before));
  const future = await calls(`?since=${encodeURIComponent(new Date(Date.now() + 60000).toISOString())}`);
  assert.deepEqual(future.json.items, []);
  const one = await boardGet(d, `/api/board/activity/${byLane.json.items[0].id}`);
  assert.equal(one.json.tool, 'lane_checkpoint');
  assert.equal(one.json.records.list[0].kind, 'checkpoint');
  const now = await boardGet(d, '/api/board/activity/now');
  const me = now.json.lanes.find((l) => l.lane === 'lane-act');
  assert.deepEqual([me.active, me.last_call.tool, me.checkpoint.next, me.checkpoint.open_questions, me.model],
    [true, 'lane_checkpoint', 'propose pace notes', ['is the middle too long?'], 'model-from-resume']);
  // Its last call is said in the same plain words as in the list, also one cut0 did not allow.
  const line = async () => (await boardGet(d, '/api/board/activity/now')).json.lanes.find((l) => l.lane === 'lane-act').last_call.line;
  assert.equal(await line(), 'Saved a checkpoint');
  assert.ok((await tool(d, lane, 'token_mint', { lane: 'other' })).status >= 400);
  assert.equal(await line(), 'Connected a chat (not allowed)');
  const lanes = await boardGet(d, '/api/board/lanes');
  assert.ok(lanes.json.lanes.some((l) => l.lane === 'lane-act') && lanes.json.lanes.some((l) => l.lane === 'lane-tmp'));
  const profile = await boardGet(d, '/api/board/lanes/lane-act');
  assert.equal(profile.json.recent[1].tool, 'lane_checkpoint');
  assert.equal((await boardGet(d, '/api/board/lanes/nobody-here')).status, 404);
  assert.equal((await calls('?since=yesterday')).status, 422);
  // Not for agents, and not without the owner session.
  assert.equal((await request(`${d.api}/api/board/activity`, { headers: bearer(lane) })).status, 403);
  assert.equal((await boardGet(d, '/api/board/activity', { 'x-cut0-session': 'wrong' })).status, 401);
});

test('an arguments cut reads the sizes of a lane\'s oldest rows, then the arguments of only the rows it cuts', () => {
  const db = new DatabaseSync(path.join(tmpDir('activity-cut'), 'calls.db'));
  db.exec(CALLS);
  // The text of arguments the log reads back, counted.
  let read = 0;
  const counted = (rows) => { for (const r of [].concat(rows ?? [])) if (typeof r?.args === 'string') read += Buffer.byteLength(r.args); return rows; };
  const watched = new Proxy(db, {
    get: (t, k) => (k === 'prepare' ? (sql) => { const st = t.prepare(sql); return { all: (...a) => counted(st.all(...a)), get: (...a) => counted(st.get(...a)), run: (...a) => st.run(...a) }; }
      : typeof t[k] === 'function' ? t[k].bind(t) : t[k]),
  });
  const activity = createActivity(watched, { tokens: () => [] }, { maxBytes: 1024 * 1024 });
  const cuts = () => db.prepare("SELECT coalesce(sum(rows), 0) AS n FROM call_prunes WHERE kind = 'args'").get().n;
  let k = 0;
  while (!cuts()) {
    read = 0;
    activity.record({ time: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k++)).toISOString(), ctx: { lane: 'big' }, tool: 'find', args: { text: 'z'.repeat(7900) }, ms: 1 });
  }
  assert.ok(k > 120, 'the lane filled its share first');
  assert.ok(read <= cuts() * 8000, `the cut of ${cuts()} rows read ${read} bytes of arguments`);
  db.close();
});

test('the model a chat named last is found once, and after that only the calls since are read for it', () => {
  const db = new DatabaseSync(path.join(tmpDir('activity-model'), 'calls.db'));
  db.exec(CALLS);
  const asked = [];
  const watched = new Proxy(db, {
    get: (t, k) => (k === 'prepare' ? (sql) => { const st = t.prepare(sql); return /declared_model AS model/.test(sql) ? { get: (...a) => { asked.push(a[0]); return st.get(...a); } } : st; }
      : typeof t[k] === 'function' ? t[k].bind(t) : t[k]),
  });
  const activity = createActivity(watched, { tokens: () => [] }, {});
  let k = 0;
  const call = (lane, model, tool = 'read', args = {}) => activity.external({ key: `k${++k}`, time: new Date(Date.UTC(2026, 0, 1, 0, 0, k)).toISOString(), lane, via: 'test', tool, args, model });
  call('one', 'model-a');
  call('two', null);
  assert.deepEqual([activity.laneModel('one'), activity.laneModel('two'), activity.laneModel('one'), activity.laneModel('two')], ['model-a', null, 'model-a', null]);
  assert.deepEqual(asked, [0, 0], 'asked again with no call in between, nothing is read');
  call('two', null);
  assert.deepEqual([activity.laneModel('one'), activity.laneModel('two')], ['model-a', null]);
  assert.deepEqual(asked.slice(2), [2, 2], 'and only what came after the last look');
  call('one', 'model-b');
  call('lead', 'model-c', 'token_mint', { lane: 'two' });
  assert.deepEqual([activity.laneModel('one'), activity.laneModel('two'), activity.profile('one').model, activity.profile('two').model], ['model-b', 'model-c', 'model-b', 'model-c']);
  db.close();
});

test('summaryOf blanks class instances before slicing and deep objects stay stack-safe without dropping activity rows', () => {
  const db = new DatabaseSync(path.join(tmpDir('activity-deep'), 'calls.db'));
  db.exec(CALLS);
  const activity = createActivity(db, { tokens: () => [] });
  const SECRET = 'fw_secret_straddle_token_9876543210';
  const SECRET_PATH = '/Volumes/SecretDrive/private-clip.mp4';
  activity.secret(SECRET);
  const blankPath = (v) => (typeof v === 'string' && v.includes(SECRET_PATH) ? '[withheld: path]' : v);

  // 1. Class instance result whose line has a secret straddling char 500 and a path straddling char 500.
  class CustomResult {
    constructor(line) { this.line = line; }
  }
  const secretHead = SECRET.slice(0, 8);
  const pathHead = SECRET_PATH.slice(0, 12);
  const r1 = activity.record({
    time: new Date().toISOString(), ctx: { lane: 'cls-1' }, tool: 'find', args: {},
    result: new CustomResult(`${'a'.repeat(492)}${SECRET}`), ms: 1, blank: blankPath,
  });
  const row1 = activity.get(r1);
  assert.ok(!JSON.stringify(row1.result).includes(secretHead), `leaked secret prefix from class instance: ${JSON.stringify(row1.result)}`);
  assert.ok(row1.result.line.includes('[secret]'), JSON.stringify(row1.result));

  const r2 = activity.record({
    time: new Date().toISOString(), ctx: { lane: 'cls-1' }, tool: 'find', args: {},
    result: new CustomResult(`${'b'.repeat(492)}${SECRET_PATH}`), ms: 1, blank: blankPath,
  });
  const row2 = activity.get(r2);
  assert.ok(!JSON.stringify(row2.result).includes(pathHead), `leaked path prefix from class instance: ${JSON.stringify(row2.result)}`);
  assert.equal(row2.result.line, '[withheld: path]');

  // 2. String result straddling char 200 and refusal straddling char 1000.
  const r3 = activity.record({
    time: new Date().toISOString(), ctx: { lane: 'cls-1' }, tool: 'find', args: {},
    result: `${'c'.repeat(192)}${SECRET_PATH}`, ms: 1, blank: blankPath,
  });
  assert.equal(activity.get(r3).result.value, '[withheld: path]');

  const r4 = activity.record({
    time: new Date().toISOString(), ctx: { lane: 'cls-1' }, tool: 'find', args: {},
    error: { name: 'Refusal', status: 422, problems: [{ field: 'x', fix: `${'d'.repeat(992)}${SECRET_PATH}` }] },
    ms: 1, blank: blankPath,
  });
  assert.equal(activity.get(r4).refusal.problems[0].fix, '[withheld: path]');

  // 3. 2,000-deep nested object passed directly to activity.record never stack-overflows or drops the row.
  let deepObj = { leaf: SECRET };
  for (let i = 0; i < 2000; i++) deepObj = { n: deepObj };
  const r5 = activity.record({
    time: new Date().toISOString(), ctx: { lane: 'deep-1' }, tool: 'find', args: deepObj, result: { line: 'ok' }, ms: 1, blank: blankPath,
  });
  const row5 = activity.get(r5);
  assert.ok(row5 && row5.lane === 'deep-1', '2000-deep call kept its row');
  assert.ok(!JSON.stringify(row5).includes(secretHead), 'secret blanked even at depth 2000');
  db.close();
});
