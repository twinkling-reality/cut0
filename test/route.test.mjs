// Run route and legacy Fireworks project compatibility:
// - run.route is no longer a valid setting for new changes.
// - Runs go through the default agent route with no routing overrides.
// - Capped tokens with classes: ['D'] still withhold class P across previews, exports, and live streams.
// - Old projects whose event logs still record run.route: "fireworks" and past Fireworks runs open,
//   verify, read, update sharing settings, and start new runs without error.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, board, boardGet, ownerPost, tool, waitFor, ROOT } from './helpers.mjs';
import { validateSetting } from '../src/records.mjs';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import { hashEvent } from '../src/store-chain.mjs';
import { COLS } from '../src/store-schema.mjs';
import { createRunner, ENV_KEEP } from '../src/runner.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
const ANTHROPIC = ['sk', 'ant', 'TESTONLYroute000000000000'].join('-');
const anthropicBefore = process.env.ANTHROPIC_API_KEY;
let d;
let dir;
let scripts;

const owner = (what, body) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, {
  method: 'POST',
  body,
  headers: board(d),
});
const view = async (p) => { const r = await boardGet(d, p); assert.equal(r.status, 200, r.text); return r.json; };
function script(name, lines) {
  fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  return `[script:${name.replace(/\.plan$/, '')}]`;
}
const witness = (name) => JSON.parse(fs.readFileSync(path.join(scripts, `${name}.witness.json`), 'utf8'));
const init = (over = {}) => ({ type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk', ...over });
const result = (text, over = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials', ...over });
async function ran(body) {
  const r = await owner('run', body);
  assert.equal(r.status, 202, r.text);
  await d.runner.live.get(r.json.run)?.done;
  return view(`/api/board/runs/${r.json.run}`);
}
const at = (w, f) => (w.flags.includes(f) ? w.flags[w.flags.indexOf(f) + 1] : null);
const plainNames = (w) => w.env.filter((k) => !k.startsWith('__CF')).filter((k) => ![...ENV_KEEP, 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'].includes(k));
const aside = () => ({ ...d.store, ownerOp: () => {} });

before(async () => {
  dir = tmpDir('route');
  scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts, { mode: 0o700 });
  process.env.ANTHROPIC_API_KEY = ANTHROPIC;
  d = await startTestDaemon('route', {
    dataDir: path.join(dir, 'data'),
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
  });
  for (const id of ['plain', 'other']) d.store.createProject(DAEMON, { id, title: id });
  const ext = extractorActor('probe', 'ffprobe', 'test');
  const aid = 'a1000000000000001';
  d.store.recordAsset(ext, 'other', { id: aid, path: path.join(dir, 'other.mp4'), type: 'video', probe: { duration: 4, width: 640, height: 360, rate: '24/1' } });
  const run = d.store.startRun(extractorActor('speech', 'test', '1'), 'other', { asset: aid });
  d.store.observe(run, [{ name: 'speech.text', class: 'P', about: { asset: aid, in: 0, out: 1 }, value: { text: 'quokka words here' } }]);
});

after(async () => {
  await d?.stop();
  if (anthropicBefore === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = anthropicBefore;
});

test('run.route is rejected as a setting', () => {
  assert.throws(() => validateSetting({ name: 'run.route', value: 'fireworks' }), /name is one of/);
  assert.throws(() => validateSetting({ name: 'run.route', value: 'anthropic' }), /name is one of/);
});

test('the default route leaves the agent as it is: no routing variables, no model named, recorded as Anthropic', async () => {
  const v = await ran({ mode: 'ask', project: 'plain', text: `Anything? ${script('plain', [init(), result('Fine.')])}` });
  assert.equal(v.status, 'done');
  const w = witness('plain');
  assert.deepEqual(plainNames(w), [], 'the child got only the kept names');
  assert.deepEqual(w.route, {});
  assert.ok(w.env.includes('ANTHROPIC_API_KEY'), 'the default route keeps the Anthropic key');
  assert.equal(w.configDir, process.env.CLAUDE_CONFIG_DIR ?? null);
  assert.equal(at(w, '--model'), null);
  assert.deepEqual(d.store.tokens().find((t) => t.lane === v.run).classes, undefined, 'its token reads what the project shares');
  assert.deepEqual([v.provider.host, v.provider.anthropic], ['api.anthropic.com', true]);
  assert.equal(v.served, 'Anthropic, model claude-stub-1');
  assert.equal(v.steps[0].line, 'Started an Ask run');
});

test('a run that never started says nothing of what served it', async () => {
  const r = createRunner({ store: aside(), door: d.door, api: d.api, dataDir: d.dataDir, command: [path.join(dir, 'no-such-agent')] });
  const out = r.start({ mode: 'ask', project: 'plain', text: 'Anything?' });
  await r.live.get(out.run)?.done;
  const v = await view(`/api/board/runs/${out.run}`);
  assert.deepEqual([v.status, v.served], ['failed', null]);
});

test('a capped token gets nothing of class P from previews, exports or the live stream', async () => {
  const asset = d.store.listAssets('other')[0].id;
  const oid = d.store.listObservations({ project: 'other', asset }).find((o) => o.name === 'speech.text').id;
  const capped = d.store.mintToken(DAEMON, { lane: 'lane-capped', scopes: ['read', 'export'], classes: ['D'] }).token;
  const texts = [];
  const preview = await tool(d, capped, 'preview', { project: 'other', recipe: 'range', of: { asset, in: 0, out: 1 } });
  assert.ok(preview.status < 500, preview.text);
  texts.push(preview.text);
  const byLine = await tool(d, capped, 'export_fcpxml', { project: 'other', name: 'by line', ranges: [`cut0://observation/${oid}`] });
  assert.equal(byLine.status, 422, byLine.text);
  texts.push(byLine.text);
  const exp = await tool(d, capped, 'export_fcpxml', { project: 'other', name: 'capped cut', ranges: [{ asset, in: 0, out: 1 }] });
  assert.equal(exp.status, 201, exp.text);
  texts.push(exp.text);
  const xid = exp.json.id;
  texts.push((await tool(d, capped, 'read', { uri: `cut0://export/${xid}` })).text, fs.readFileSync(d.store.getExport(xid).file, 'utf8'));
  const stream = await request(`http://127.0.0.1:${d.port}/api/owner/stream`, { headers: { authorization: `Bearer ${capped}`, host: `127.0.0.1:${d.port}` } });
  assert.ok([401, 403].includes(stream.status), `${stream.status}`);
  texts.push(stream.text);
  assert.ok(texts.every((t) => !t.includes('quokka words here')), texts.join('\n'));
});

test('an old project that still names run.route "fireworks" and past Fireworks runs opens cleanly', async () => {
  const legacyDir = tmpDir('route-legacy');
  const legacyData = path.join(legacyDir, 'data');
  const legacyScripts = path.join(legacyDir, 'scripts');
  fs.mkdirSync(legacyData, { recursive: true, mode: 0o700 });
  fs.mkdirSync(legacyScripts, { recursive: true, mode: 0o700 });
  const dbPath = path.join(legacyData, 'cut0.db');

  // Seed a project DB with a valid hash-chained legacy setting event (run.route = "fireworks")
  // and a past Fireworks run in the activity log.
  const seed = openStore(dbPath);
  seed.createProject(DAEMON, { id: 'old-fw', title: 'Old Fireworks Project' });
  const settingPayload = { name: 'run.route', value: 'fireworks', request: { by: 'owner' } };
  const prevEv = seed.db.prepare('SELECT id, schema, hash FROM events ORDER BY id DESC LIMIT 1').get();
  const now = new Date().toISOString();
  const rec = {
    id: prevEv.id + 1, time: now, schema: 1, kind: 'setting', project: 'old-fw', ref: null, actor: 'owner', actor_type: 'owner',
    actor_tool: null, actor_version: null, run: null, about_asset: null, about_in: null, about_out: null,
    derived_from: '[]', class: 'D', payload: JSON.stringify(settingPayload), prev: prevEv.hash,
  };
  rec.hash = hashEvent(prevEv.hash, rec, null);
  seed.db.prepare(`INSERT INTO events (${COLS.join(', ')}, prev, hash) VALUES (${COLS.map(() => '?').join(', ')}, ?, ?)`)
    .run(...COLS.map((c) => rec[c]), rec.prev, rec.hash);

  // Add a legacy Fireworks run record into the activity table.
  const fwProvider = { host: 'api.fireworks.ai', via: 'base_url', source: 'environment', anthropic: false, rule: 'any', route: 'fireworks', served_by_anthropic: null, api_key_source: null };
  seed.activity.external({
    key: 'run-1:ask:start', time: now, lane: 'run-1', via: 'runner', tool: 'run_start', project: 'old-fw',
    args: { run: 'run-1', project: 'old-fw', mode: 'ask', request: 'Old question?', model: 'auto', provider: fwProvider, limit_usd: 5 },
    result: { line: 'Started an Ask run through Fireworks', run: 'run-1' }, status: 200, ms: 0, cls: 'P',
  });
  seed.activity.external({
    key: 'run-1:ask:ready', time: now, lane: 'run-1', via: 'runner', tool: 'run_ready', project: 'old-fw',
    args: { run: 'run-1', project: 'old-fw', connected: true, tools: 3, provider: fwProvider },
    result: { line: 'Connected to cut0', run: 'run-1' }, status: 200, ms: 0, cls: 'D',
  });
  seed.activity.external({
    key: 'run-1:ask:end', time: now, lane: 'run-1', via: 'runner', tool: 'run_end', project: 'old-fw',
    args: { run: 'run-1', project: 'old-fw', mode: 'ask', status: 'failed', reason: 'turn', api_status: 529, models: ['accounts/fireworks/models/deepseek-v4p1-flash'], steps: 0 },
    result: { line: 'Failed: the Fireworks route could not serve a turn (status 529).', run: 'run-1' }, status: 200, ms: 10, cls: 'D',
  });
  seed.close();

  // Reopen with the daemon (removing run.route must not break opening, chain checks, views, or new runs).
  const legacy = await startTestDaemon('route-legacy', {
    dataDir: legacyData,
    agent: { command: [process.execPath, STUB, legacyScripts], limits: { ask: 20, plan: 20, agent: 20 } },
  });
  try {
    assert.equal(legacy.store.verifyChain().ok, true);
    assert.deepEqual(legacy.store.rebuildViews().changed, []);
    assert.equal(Object.hasOwn(legacy.store.settingsOf('old-fw'), 'run.route'), false);

    const state = await boardGet(legacy, '/api/board/state');
    assert.equal(state.status, 200, state.text);
    const proj = state.json.projects.find((p) => p.id === 'old-fw');
    assert.ok(proj);
    assert.equal(Object.hasOwn(proj.settings, 'run.route'), false);

    const cost = await boardGet(legacy, '/api/board/run-cost?project=old-fw');
    assert.equal(cost.status, 200, cost.text);
    assert.equal(cost.json.paid.account, null);
    assert.equal(cost.json.paid.program, path.basename(process.execPath));

    const runs = await boardGet(legacy, '/api/board/runs?project=old-fw');
    assert.equal(runs.status, 200, runs.text);
    const oldRun = runs.json.runs.find((r) => r.run === 'run-1');
    assert.ok(oldRun);
    assert.equal(oldRun.served, 'api.fireworks.ai, model deepseek-v4p1-flash');

    const runDetail = await boardGet(legacy, '/api/board/runs/run-1');
    assert.equal(runDetail.status, 200, runDetail.text);
    assert.equal(runDetail.json.served, 'api.fireworks.ai, model deepseek-v4p1-flash');
    assert.equal(runDetail.json.steps.at(-1).line, 'Failed: the Fireworks route could not serve a turn (status 529).');

    // Turning sharing on succeeds (no stale Fireworks clash).
    assert.equal((await ownerPost(legacy, 'setting', { project: 'old-fw', name: 'share.speech', value: true })).status, 201);
    assert.equal((await ownerPost(legacy, 'setting', { project: 'old-fw', name: 'share.private', value: true })).status, 201);

    // Starting a new run on the old project works normally on Anthropic.
    fs.writeFileSync(path.join(legacyScripts, 'legacy-new.jsonl'), [init(), result('Works.')].map((l) => JSON.stringify(l)).join('\n'));
    const started = await request(`http://127.0.0.1:${legacy.port}/api/owner/run`, {
      method: 'POST',
      body: { mode: 'ask', project: 'old-fw', text: 'Check [script:legacy-new]' },
      headers: board(legacy),
    });
    assert.equal(started.status, 202, started.text);
    await waitFor(() => !legacy.runner.live.has(started.json.run));
    const freshRun = await boardGet(legacy, `/api/board/runs/${started.json.run}`);
    assert.equal(freshRun.status, 200);
    assert.equal(freshRun.json.status, 'done');
    assert.equal(freshRun.json.provider.host, 'api.anthropic.com');
  } finally {
    await legacy.stop();
  }
});
