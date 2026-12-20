// The route of a project's runs: run.route "anthropic" (the default) leaves a run's agent as it is;
// "fireworks" sends its model calls through Fireworks (Nexus Auto), with no Anthropic credentials.
// The key comes from the daemon's environment or its key folder and is never kept. A run on the
// route reads class D alone, whatever the project and whatever the settings become; a project that
// shares transcript lines or private records never routes through Fireworks.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, board, boardGet, ownerPost, tool, bearer, waitFor, ROOT } from './helpers.mjs';
import { validateSetting } from '../src/records.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { createRunner, fireworksKeyOf, ENV_KEEP, FIREWORKS_URL } from '../src/runner.mjs';
import { TOOLS, MODERN } from '../src/mcp.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
// A made-up key, put together at run time so no file holds it whole.
const KEY = ['fw', 'TESTONLYroute0a1B2c3D4e5F'].join('_');
// An Anthropic key the daemon has: a run on the Fireworks route never gets it.
const ANTHROPIC = ['sk', 'ant', 'TESTONLYroute000000000000'].join('-');
const anthropicBefore = process.env.ANTHROPIC_API_KEY;
let d;
let dir;
let scripts;
// Every reply the daemon gave, every line it logged and everything the live stream sent: the key is in none.
const replies = [];
const logged = [];
let stream = null;
const consoleLog = console.log;

const setting = (project, name, value) => ownerPost(d, 'setting', { project, name, value });
async function set(project, name, value) {
  const r = await setting(project, name, value);
  assert.equal(r.status, 201, r.text);
}
// Several owner actions in one begin and finish.
async function batch(ops) {
  const headers = board(d);
  const begin = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops }, headers });
  if (begin.status !== 200) return begin;
  return request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', body: { challenge: begin.json.challenge, events: begin.json.events }, headers });
}

const owner = async (what, body) => {
  const r = await request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: board(d) });
  replies.push(r.text);
  return r;
};
const view = async (p) => { const r = await boardGet(d, p); replies.push(r.text); assert.equal(r.status, 200, r.text); return r.json; };
function script(name, lines) {
  fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  return `[script:${name.replace(/\.plan$/, '')}]`;
}
const witness = (name) => JSON.parse(fs.readFileSync(path.join(scripts, `${name}.witness.json`), 'utf8'));
const init = (over = {}) => ({ type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk', ...over });
const say = (text, model) => ({ type: 'assistant', message: { role: 'assistant', ...(model ? { model } : {}), content: [{ type: 'text', text }] }, session_id: 's' });
const use = (id, name, input) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: `mcp__cut0__${name}`, input }] }, session_id: 's' });
const result = (text, over = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials', ...over });
async function ran(body) {
  const r = await owner('run', body);
  assert.equal(r.status, 202, r.text);
  await d.runner.live.get(r.json.run)?.done;
  return view(`/api/board/runs/${r.json.run}`);
}
const at = (w, f) => (w.flags.includes(f) ? w.flags[w.flags.indexOf(f) + 1] : null);
// The names the child gets on the default route, as without any route.
const plainNames = (w) => w.env.filter((k) => !k.startsWith('__CF')).filter((k) => ![...ENV_KEEP, 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'].includes(k));
const tokens = () => d.store.tokens().length;
// The store for a runner made here beside the daemon's: the owner's yes and pick stay the daemon's runner's.
const aside = () => ({ ...d.store, ownerOp: () => {} });
const runStarts = () => d.store.db.prepare("SELECT count(*) AS n FROM calls WHERE tool = 'run_start'").get().n;
// Every file under a folder, as bytes.
const filesUnder = (root) => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));

before(async () => {
  dir = tmpDir('route');
  scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts, { mode: 0o700 });
  // The daemon's log lines are kept here, not printed.
  console.log = (...a) => { logged.push(a.join(' ')); };
  process.env.ANTHROPIC_API_KEY = ANTHROPIC;
  d = await startTestDaemon('route', {
    dataDir: path.join(dir, 'data'), quiet: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 }, fireworksKey: KEY },
  });
  for (const id of ['speech', 'private', 'both', 'plain', 'fw', 'strict', 'other', 'live', 'plans']) d.store.createProject(DAEMON, { id, title: id });
  // The live stream, open from the start.
  stream = await new Promise((resolve, reject) => {
    const req = http.request(`http://127.0.0.1:${d.port}/api/owner/stream`, { headers: board(d) }, (res) => {
      const s = { req, raw: '' };
      res.setEncoding('utf8');
      res.on('data', (t) => { s.raw += t; });
      resolve(s);
    });
    req.on('error', reject);
    req.end();
  });
});
after(async () => {
  stream?.req.destroy();
  await d?.stop();
  console.log = consoleLog;
  if (anthropicBefore === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = anthropicBefore;
});

test('run.route is an owner setting of two values, "anthropic" by default', () => {
  assert.deepEqual(validateSetting({ name: 'run.route', value: 'anthropic' }), { name: 'run.route', value: 'anthropic' });
  assert.deepEqual(validateSetting({ name: 'run.route', value: 'fireworks' }), { name: 'run.route', value: 'fireworks' });
  assert.throws(() => validateSetting({ name: 'run.route', value: 'nexus' }), /run.route is "anthropic" or "fireworks"/);
  assert.throws(() => validateSetting({ name: 'run.route', value: true }), /run.route is/);
  assert.equal(d.store.settingsOf('speech')['run.route'], undefined);
});

test('the route and sharing transcript lines or private records exclude each other: the second is refused with its fix', async () => {
  // Sharing first: the route is refused, and the fix names what to turn off.
  await set('speech', 'share.speech', true);
  const r = await setting('speech', 'run.route', 'fireworks');
  assert.equal(r.status, 409, r.text);
  assert.equal(r.json.problems[0].field, 'value');
  assert.match(r.json.problems[0].fix, /share\.speech is on for speech/);
  assert.match(r.json.problems[0].fix, /Turn share\.speech off, or keep run\.route "anthropic"/);
  await set('speech', 'share.speech', false);
  await set('speech', 'run.route', 'fireworks');
  // The route first: turning sharing on is refused, and nothing is written.
  const events = d.store.db.prepare('SELECT count(*) AS n FROM events').get().n;
  for (const name of ['share.speech', 'share.private']) {
    const s = await setting('speech', name, true);
    assert.equal(s.status, 409, s.text);
    assert.match(s.json.problems[0].fix, new RegExp(`run\\.route is "fireworks" for speech.*never go to Fireworks.*Set run\\.route to "anthropic" first, or keep ${name.replace('.', '\\.')} off`));
  }
  assert.equal(d.store.db.prepare('SELECT count(*) AS n FROM events').get().n, events);
  // Turning sharing off, or the route back, is always fine.
  await set('speech', 'share.private', false);
  await set('speech', 'run.route', 'anthropic');
  await set('speech', 'share.private', true);
  assert.deepEqual(d.store.settingsOf('speech'), { 'run.route': 'anthropic', 'share.private': true, 'share.speech': false });
  // Settings of another project are their own.
  await set('private', 'run.route', 'fireworks');
});

test('one begin and finish cannot set both: the batch is refused as a whole', async () => {
  const r = await batch([{ op: 'setting', project: 'both', name: 'run.route', value: 'fireworks' }, { op: 'setting', project: 'both', name: 'share.private', value: true }]);
  assert.equal(r.status, 409, r.text);
  assert.match(r.json.problems[0].fix, /run\.route is "fireworks" for both/);
  assert.deepEqual(d.store.settingsOf('both'), {});
  const ok = await batch([{ op: 'setting', project: 'both', name: 'run.route', value: 'fireworks' }, { op: 'setting', project: 'both', name: 'run.route', value: 'anthropic' }, { op: 'setting', project: 'both', name: 'share.private', value: true }]);
  assert.equal(ok.status, 201, ok.text);
  assert.deepEqual(d.store.settingsOf('both'), { 'run.route': 'anthropic', 'share.private': true });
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
  assert.deepEqual([v.provider.route, v.provider.host, v.provider.anthropic], ['anthropic', 'api.anthropic.com', true]);
  assert.equal(v.served, 'Anthropic, model claude-stub-1');
  assert.equal(v.steps[0].line, 'Started an Ask run');
});

test('the fireworks route sets exactly the base URL and the key header, the model is auto unless named, and the run says so', async () => {
  await set('fw', 'run.route', 'fireworks');
  const v = await ran({ mode: 'ask', project: 'fw', text: `Anything? ${script('fw', [init({ model: 'auto' }), result('Fine.')])}` });
  assert.equal(v.status, 'done', JSON.stringify(v.steps.map((s) => s.line)));
  const w = witness('fw');
  assert.deepEqual(plainNames(w), ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS']);
  // The login placeholder is a fixed string, no secret: it only lets the CLI past its own login check.
  assert.deepEqual(w.route, { ANTHROPIC_AUTH_TOKEN: 'cut0-routed-run', ANTHROPIC_BASE_URL: FIREWORKS_URL, ANTHROPIC_CUSTOM_HEADERS: `X-Fireworks-Api-Key: ${KEY}` });
  assert.equal(FIREWORKS_URL, 'https://api.fireworks.ai/inference');
  // No Anthropic credentials: no API key, and a Claude Code config folder of its own, empty, in the run's folder.
  assert.ok(!w.env.includes('ANTHROPIC_API_KEY'));
  assert.equal(w.configDir, path.join(fs.realpathSync(path.join(d.dataDir, 'runs')), v.run, 'claude'));
  assert.equal(w.configEmpty, true);
  assert.equal(fs.existsSync(path.join(d.dataDir, 'runs', v.run)), false, 'the run\'s folder is gone with it');
  assert.deepEqual(d.store.tokens().find((t) => t.lane === v.run).classes, ['D'], 'its token reads class D alone');
  assert.equal(at(w, '--model'), 'auto');
  assert.deepEqual(v.provider, { host: 'api.fireworks.ai', via: 'base_url', source: 'environment', anthropic: false, rule: 'any', route: 'fireworks', served_by_anthropic: null, api_key_source: null, reported_by_child: true, reported_note: 'reported by the child' });
  assert.equal(v.served, 'Fireworks, model auto');
  assert.equal(v.steps[0].line, 'Started an Ask run through Fireworks');
  assert.ok(v.steps.every((s) => !/nexus|base url|header/i.test(s.line)), 'the lines name Fireworks alone');
  // A model the run names wins over auto.
  const named = await ran({ mode: 'ask', project: 'fw', model: 'glm-5p3', text: `Anything? ${script('fw-named', [init({ model: 'glm-5p3' }), result('Fine.')])}` });
  assert.equal(at(witness('fw-named'), '--model'), 'glm-5p3');
  assert.equal(named.served, 'Fireworks, model glm-5p3');
  // Each turn's model, as the stream names it: the run says which served it.
  const turns = await ran({ mode: 'ask', project: 'fw', text: `Anything? ${script('fw-turns', [
    init({ model: 'auto' }), say('Looking.', 'accounts/fireworks/models/deepseek-v4p1-flash'), say('Still looking.', 'glm-5p3'), say('Once more.', 'deepseek-v4p1-flash'), result('Fine.'),
  ])}` });
  assert.equal(turns.served, 'Fireworks, DeepSeek V4.1 Flash and GLM 5.3');
  assert.deepEqual(turns.steps.at(-1).args.models, ['accounts/fireworks/models/deepseek-v4p1-flash', 'glm-5p3', 'deepseek-v4p1-flash']);
  // The key is read from the daemon's environment when the runner starts, and taken out of it.
  process.env.CUT0_FIREWORKS_KEY = KEY;
  let runner;
  try { runner = createRunner({ store: aside(), door: d.door, api: d.api, dataDir: d.dataDir, command: [process.execPath, STUB, scripts] }); } finally {
    assert.equal(process.env.CUT0_FIREWORKS_KEY, undefined, 'no other child of the daemon inherits it');
    delete process.env.CUT0_FIREWORKS_KEY;
  }
  const out = runner.start({ mode: 'ask', project: 'fw', text: `Anything? ${script('fw-env', [init({ model: 'auto' }), result('Fine.')])}` });
  await runner.live.get(out.run)?.done;
  assert.equal(witness('fw-env').route.ANTHROPIC_CUSTOM_HEADERS, `X-Fireworks-Api-Key: ${KEY}`);
});

test('an Agent run on the fireworks route plans and makes through it, and the make phase checks the route again', async () => {
  script('fw-agent.plan', [init({ model: 'auto' }), result('Trim clip 1 to 1 s.')]);
  const v = await ran({ mode: 'agent', project: 'fw', text: `Shorter. ${script('fw-agent', [init({ model: 'auto' }), result('Nothing to make.')])}` });
  assert.equal(v.status, 'planned');
  assert.equal(witness('fw-agent.plan').route.ANTHROPIC_BASE_URL, FIREWORKS_URL);
  // Between the plan and the yes, the owner keeps runs on Anthropic: the yes is refused, and no make phase starts.
  await set('fw', 'run.provider', 'anthropic');
  const before = tokens();
  const go = await owner('run/go', { run: v.run });
  assert.equal(go.status, 409, go.text);
  assert.match(go.json.problems[0].fix, /run\.route is "fireworks" for fw, and run\.provider "anthropic" keeps its runs on Anthropic/);
  assert.equal(tokens(), before);
  await set('fw', 'run.provider', 'any');
  const yes = await owner('run/go', { run: v.run });
  assert.equal(yes.status, 202, yes.text);
  await d.runner.live.get(v.run)?.done;
  assert.equal(at(witness('fw-agent'), '--model'), 'auto');
  assert.equal(witness('fw-agent').route.ANTHROPIC_CUSTOM_HEADERS, `X-Fireworks-Api-Key: ${KEY}`);
});

test('a fireworks run is refused before any agent starts: no key, run.provider "anthropic", or sharing on', async () => {
  const body = { mode: 'ask', project: 'strict', text: 'Anything?' };
  await set('strict', 'run.route', 'fireworks');
  const refused = async (runner, field, fix) => {
    const [t, s] = [tokens(), runStarts()];
    let e = null;
    try { runner.start(body); } catch (x) { e = x; }
    assert.ok(e, 'refused');
    assert.deepEqual([e.status, e.problems[0].field], [409, field]);
    assert.match(e.problems[0].fix, fix);
    assert.ok(!e.message.includes(KEY));
    assert.deepEqual([tokens(), runStarts()], [t, s], 'no token minted, no run started');
  };
  const runner = (over = {}) => createRunner({ store: aside(), door: d.door, api: d.api, dataDir: d.dataDir, command: [process.execPath, STUB, scripts], fireworksKey: KEY, ...over });
  // No key in the daemon's environment.
  await refused(runner({ fireworksKey: null }), 'route', /run\.route is "fireworks" for strict, and cut0 has no Fireworks key: start it with CUT0_FIREWORKS_KEY in its environment or the file fireworks\.key in its key folder, or set run\.route to "anthropic"/);
  await refused(runner({ fireworksKey: '' }), 'route', /no Fireworks key/);
  // A key of another shape is no key: a line break, other characters, too short or too long.
  for (const bad of [`${KEY}\nX-Other: 1`, ['Zq9', 'k3*(x)[y]$^|+?{2}'].join('.'), 'e', 'fw_short', `PROBE${'aB3'.repeat(330)}`]) {
    await refused(runner({ fireworksKey: bad }), 'route', /no Fireworks key/);
  }
  // Managed settings that send model calls elsewhere win over the route: refused, naming them.
  const managed = path.join(dir, 'managed-settings.json');
  for (const [env, where] of [[{ ANTHROPIC_BASE_URL: 'https://gw.example.test/v1' }, 'gw\\.example\\.test'], [{ CLAUDE_CODE_USE_BEDROCK: '1' }, 'bedrock'], [{ CLAUDE_CODE_USE_VERTEX: 'true' }, 'vertex']]) {
    fs.writeFileSync(managed, JSON.stringify({ env }));
    await refused(runner({ managedSettings: managed }), 'route', new RegExp(`Claude Code's managed settings send its model calls to ${where}, not Fireworks`));
  }
  // Managed settings that would give the agent an Anthropic credential: refused, naming it, never its value.
  for (const [settings, name] of [
    [{ env: { ANTHROPIC_AUTH_TOKEN: 'managed-TESTONLY-secret' } }, 'ANTHROPIC_AUTH_TOKEN'], [{ env: { ANTHROPIC_API_KEY: 'managed-TESTONLY-secret' } }, 'ANTHROPIC_API_KEY'],
    [{ env: { CLAUDE_CODE_OAUTH_TOKEN: 'managed-TESTONLY-secret' } }, 'CLAUDE_CODE_OAUTH_TOKEN'], [{ env: { ANTHROPIC_CUSTOM_HEADERS: 'x-api-key: managed-TESTONLY-secret' } }, 'ANTHROPIC_CUSTOM_HEADERS'],
    [{ apiKeyHelper: '/bin/echo managed-TESTONLY-secret' }, 'apiKeyHelper'],
  ]) {
    fs.writeFileSync(managed, JSON.stringify(settings));
    await refused(runner({ managedSettings: managed }), 'route', new RegExp(`Claude Code's managed settings give the agent an Anthropic credential \\(${name}\\)`));
    let e = null;
    try { runner({ managedSettings: managed }).start(body); } catch (x) { e = x; }
    assert.ok(!e.message.includes('managed-TESTONLY-secret'));
  }
  // Managed settings that move where the agent looks for a login: the run's own empty folder must win.
  for (const name of ['CLAUDE_CONFIG_DIR', 'HOME', 'XDG_CONFIG_HOME']) {
    fs.writeFileSync(managed, JSON.stringify({ env: { [name]: '/managed-TESTONLY-folder' } }));
    await refused(runner({ managedSettings: managed }), 'route', new RegExp(`Claude Code's managed settings move where the agent looks for a login \\(${name}\\)`));
    let e = null;
    try { runner({ managedSettings: managed }).start(body); } catch (x) { e = x; }
    assert.ok(!e.message.includes('managed-TESTONLY-folder'));
  }
  // run.provider "anthropic".
  await set('strict', 'run.provider', 'anthropic');
  await refused(runner(), 'route', /run\.provider "anthropic" keeps its runs on Anthropic\. Set run\.route to "anthropic", or run\.provider to "any"/);
  const r = await owner('run', body);
  assert.equal(r.status, 409, r.text);
  await set('strict', 'run.provider', 'any');
  // Sharing on (settings that never hold together through the owner's actions, as an older log might have them).
  for (const name of ['share.speech', 'share.private']) {
    const store = { ...aside(), settingsOf: (p) => ({ ...d.store.settingsOf(p), [name]: true }) };
    await refused(runner({ store }), 'route', new RegExp(`run\\.route is "fireworks" for strict.*never go to Fireworks`));
  }
});

test('the key is never kept: not in the data folder, the activity log, the stream, a log line or a reply, even when the agent prints it', async () => {
  const text = `Anything? ${script('fw-leak', [
    init({ model: 'auto' }), { stub: 'stderr', text: `ANTHROPIC_CUSTOM_HEADERS=X-Fireworks-Api-Key: ${KEY}` }, { stub: 'stderr', text: `bad key ${KEY}` },
    say(`My key is ${KEY}.`), result(`Fine. ${KEY}`, { subtype: 'error_during_execution', is_error: true }),
  ])}`;
  const v = await ran({ mode: 'ask', project: 'fw', text });
  assert.equal(v.status, 'failed');
  assert.match(v.steps.at(-1).args.stderr, /bad key \[secret\]/);
  // The key in a tool's arguments, and escaped in the stream's JSON: the door refuses the call, and nothing keeps it.
  const escaped = (k) => `\\u${k.charCodeAt(0).toString(16).padStart(4, '0')}${k.slice(1)}`;
  const shaped = async (key, name) => {
    const r = createRunner({ store: aside(), door: d.door, api: d.api, dataDir: d.dataDir, command: [process.execPath, STUB, scripts], fireworksKey: key });
    const out = r.start({ mode: 'ask', project: 'fw', text: `Anything? ${script(name, [
      init({ model: 'auto' }),
      JSON.stringify(say('x')).replace('"x"', `"esc ${escaped(key)} end"`),
      use('t1', 'find', { project: 'fw', text: `look ${key}` }),
      JSON.stringify(result('y')).replace('"y"', `"res ${escaped(key)}"`),
    ])}` });
    await r.live.get(out.run)?.done;
    const w = witness(name);
    assert.match(w.results[0], /carry a key cut0 keeps secret/);
    const seen = await view(`/api/board/runs/${out.run}`);
    assert.match(seen.answer.text, /res \[secret\]/);
    return out.run;
  };
  await shaped(KEY, 'fw-esc');
  const dotted = ['Zq9', 'k3-x_y', 'TESTONLY-0a1b'].join('.');
  await shaped(dotted, 'fw-dotted');
  await view('/api/board/activity?limit=500');
  // A refused run says why, and nothing of the key.
  await set('strict', 'run.provider', 'anthropic');
  assert.equal((await owner('run', { mode: 'ask', project: 'strict', text: 'Anything?' })).status, 409);
  for (const r of (await view('/api/board/runs?limit=200')).runs) await view(`/api/board/runs/${r.run}`);
  for (const k of [KEY, dotted]) {
    const rows = d.store.db.prepare('SELECT group_concat(args) || group_concat(coalesce(result, \'\')) || group_concat(coalesce(refusal, \'\')) AS t FROM calls').get().t;
    assert.ok(!rows.includes(k), 'not in the activity rows');
    for (const f of filesUnder(d.dataDir)) assert.ok(!fs.readFileSync(f).includes(k), `not in ${path.relative(d.dataDir, f)}`);
    assert.ok(!stream.raw.includes(k), 'not in the stream');
    assert.ok(!replies.some((t) => t.includes(k)), 'not in a reply');
  }
  assert.ok(filesUnder(d.dataDir).some((f) => f.endsWith('-wal')), 'the write-ahead log was read too');
  const rows = d.store.db.prepare('SELECT group_concat(args) || group_concat(coalesce(result, \'\')) AS t FROM calls').get().t;
  assert.ok(!rows.includes(KEY), 'not in the activity rows');
  const events = d.store.db.prepare('SELECT group_concat(payload) AS t FROM events').get().t;
  assert.ok(!events.includes(KEY), 'not in the event log');
  for (const f of filesUnder(d.dataDir)) assert.ok(!fs.readFileSync(f).includes(KEY), `not in ${path.relative(d.dataDir, f)}`);
  assert.ok(stream.raw.includes('run_start'), 'the stream sent the runs');
  assert.ok(!stream.raw.includes(KEY), 'not in the stream');
  assert.ok(logged.some((l) => /run run-\d+ failed/.test(l)), 'the daemon logged the runs');
  assert.ok(!logged.some((l) => l.includes(KEY)), 'not in a log line');
  assert.ok(replies.length > 10 && !replies.some((t) => t.includes(KEY)), 'not in a reply');
});

test('a run on the fireworks route reads class D alone: not another project\'s shared transcript lines or private records', async () => {
  await set('fw', 'run.route', 'fireworks');
  await set('other', 'share.speech', true);
  await set('other', 'share.private', true);
  // One clip in both projects; its transcript line was made in the one that shares it.
  const footage = path.join(dir, 'footage');
  await makeMedia(footage, ['tone.wav']);
  for (const project of ['fw', 'other']) assert.equal((await tool(d, d.leadToken, 'ingest', { project, folder: footage })).status, 200);
  await waitFor(() => d.store.listAssets('fw').length === 1 && d.store.listAssets('other').length === 1);
  const asset = d.store.listAssets('fw')[0].id;
  assert.equal(d.store.listAssets('other')[0].id, asset);
  const obs = d.store.startRun(extractorActor('speech', 'test', '1'), 'other', { asset });
  const [oid] = d.store.observe(obs, [{ name: 'speech.text', about: { asset, in: '0', out: '1' }, value: { text: 'quokka words here' }, text: 'quokka words here', class: 'P' }]);
  const p = await tool(d, d.leadToken, 'relay', { project: 'other', precedent: { kind: 'note', topics: ['people'], text: 'a private note about wombats', words_kind: 'verbatim', class: 'P' } });
  assert.equal(p.status, 201, p.text);
  const calls = [
    ['find', { project: 'other', text: 'quokka' }], ['read', { uri: `cut0://observation/${oid}` }], ['find', { project: 'other', type: 'observation', asset }],
    ['find', { project: 'fw', type: 'observation', asset }], ['find', { project: 'fw', text: 'quokka' }], ['read', { uri: `cut0://asset/${asset}` }],
    ['find', { project: 'other', phrasings: ['private note about wombats'] }], ['read', { uri: `cut0://precedent/${p.json.id}` }], ['brief', { project: 'other' }],
  ];
  // A lane of the owner's sees them: the project shares them.
  const lane = d.store.mintToken(DAEMON, { lane: 'lane-shared', scopes: ['read'] }).token;
  const plain = (await Promise.all(calls.map(([t, a]) => tool(d, lane, t, a)))).map((r) => r.text).join('\n');
  assert.ok(plain.includes('quokka words here') && plain.includes('wombats'), 'the project shares both');
  // The run on the route asks the same and gets neither.
  const v = await ran({ mode: 'ask', project: 'fw', text: `Anything? ${script('fw-cap', [init({ model: 'auto' }), ...calls.map(([t, a], i) => use(`t${i}`, t, a)), result('Fine.')])}` });
  assert.equal(v.status, 'done');
  const got = witness('fw-cap').results;
  assert.equal(got.length, calls.length);
  assert.ok(got.every((t) => !t.includes('quokka words here') && !t.includes('wombats')), got.join('\n'));
});

test('sharing turned on during a fireworks run never reaches it: its token decides, whatever the settings become', async () => {
  await set('live', 'run.route', 'fireworks');
  const asset = 'a0000000000000b1';
  const obs = d.store.startRun(extractorActor('speech', 'test', '1'), 'live', { asset });
  d.store.observe(obs, [{ name: 'speech.text', about: { asset, in: '0', out: '1' }, value: { text: 'numbat words here' }, text: 'numbat words here', class: 'P' }]);
  const r = await owner('run', { mode: 'ask', project: 'live', text: `Anything? ${script('fw-live', [init({ model: 'auto' }), { stub: 'hang' }])}` });
  assert.equal(r.status, 202, r.text);
  await waitFor(() => fs.existsSync(path.join(scripts, 'fw-live.witness.json')));
  const token = witness('fw-live').config.mcpServers.cut0.headers.Authorization.replace('Bearer ', '');
  // The owner moves the project off the route and shares transcript lines while the run goes.
  await set('live', 'run.route', 'anthropic');
  await set('live', 'share.speech', true);
  const found = await tool(d, token, 'find', { project: 'live', text: 'numbat' });
  assert.equal(found.status, 200, found.text);
  assert.ok(!found.text.includes('numbat words here'), found.text);
  const lane = d.store.mintToken(DAEMON, { lane: 'lane-live', scopes: ['read'] }).token;
  assert.ok((await tool(d, lane, 'find', { project: 'live', text: 'numbat' })).text.includes('numbat words here'), 'a lane of the owner\'s sees it');
  assert.equal((await owner('run/stop', { run: r.json.run })).status, 200);
});

test('a run that never started says nothing of what served it', async () => {
  const r = createRunner({ store: aside(), door: d.door, api: d.api, dataDir: d.dataDir, command: [path.join(dir, 'no-such-agent')], fireworksKey: KEY });
  const out = r.start({ mode: 'ask', project: 'fw', text: 'Anything?' });
  await r.live.get(out.run)?.done;
  const v = await view(`/api/board/runs/${out.run}`);
  assert.deepEqual([v.status, v.served], ['failed', null]);
});

test('the key can come from a file in the key folder, readable by its owner alone', async () => {
  const keys = path.join(dir, 'keys');
  fs.mkdirSync(keys, { mode: 0o700 });
  assert.deepEqual(fireworksKeyOf({ keyDir: keys, env: {} }), { key: null, fix: null }, 'no file, no key');
  const file = path.join(keys, 'fireworks.key');
  fs.writeFileSync(file, `${KEY}\n`, { mode: 0o600 });
  assert.deepEqual(fireworksKeyOf({ keyDir: keys, env: {} }), { key: KEY, fix: null });
  fs.chmodSync(file, 0o644);
  const open = fireworksKeyOf({ keyDir: keys, env: {} });
  assert.equal(open.key, null);
  assert.match(open.fix, /fireworks\.key in cut0's key folder can be read by others: chmod 600 it/);
  assert.ok(!open.fix.includes(keys), 'no path in the fix');
  // The environment wins, and is emptied once read; a blank one counts as unset, so the file is read.
  const env = { CUT0_FIREWORKS_KEY: KEY };
  assert.deepEqual(fireworksKeyOf({ keyDir: keys, env }), { key: KEY, fix: null });
  assert.deepEqual(env, {});
  fs.chmodSync(file, 0o600);
  const blank = { CUT0_FIREWORKS_KEY: '  \n' };
  assert.deepEqual(fireworksKeyOf({ keyDir: keys, env: blank }), { key: KEY, fix: null });
  assert.deepEqual(blank, {});
  // A file that cannot be read, or a folder of that name: no key, a fix of its own, no path.
  fs.chmodSync(file, 0o000);
  const locked = fireworksKeyOf({ keyDir: keys, env: {} });
  assert.equal(locked.key, null);
  assert.match(locked.fix, /fireworks\.key in cut0's key folder cannot be read: chmod 600 it/);
  assert.ok(!locked.fix.includes(keys));
  const folders = path.join(dir, 'keys-folder');
  fs.mkdirSync(path.join(folders, 'fireworks.key'), { recursive: true, mode: 0o700 });
  const folder = fireworksKeyOf({ keyDir: folders, env: {} });
  assert.equal(folder.key, null);
  assert.match(folder.fix, /fireworks\.key in cut0's key folder is not a file: put the key in a file of that name/);
  // A file far larger than a key is not read whole: no key, a fix of its own.
  const big = path.join(dir, 'keys-big');
  fs.mkdirSync(big, { mode: 0o700 });
  fs.writeFileSync(path.join(big, 'fireworks.key'), `${KEY}${'x'.repeat(2000)}`, { mode: 0o600 });
  const large = fireworksKeyOf({ keyDir: big, env: {} });
  assert.equal(large.key, null);
  assert.match(large.fix, /fireworks\.key in cut0's key folder is too large for a key: put the key alone in it, mode 600, then start cut0 again/);
  // The daemon starts all the same.
  const data = path.join(dir, 'data-locked');
  fs.mkdirSync(`${data}-keys`, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(`${data}-keys`, 'fireworks.key'), KEY, { mode: 0o000 });
  const other = await startTestDaemon('route-locked', { dataDir: data });
  await other.stop();
  fs.chmodSync(file, 0o644);
  // A run refused for that file says the fix.
  const r = createRunner({ store: aside(), door: d.door, api: d.api, dataDir: d.dataDir, command: ['unused'], fireworksKey: open });
  assert.throws(() => r.start({ mode: 'ask', project: 'fw', text: 'Anything?' }), (e) => e.status === 409 && /chmod 600/.test(e.message));
});

test('a plan made on the default route is never made on Fireworks: the yes is refused before any agent starts', async () => {
  await set('plans', 'share.speech', true);
  const asset = 'a0000000000000c1';
  const obs = d.store.startRun(extractorActor('speech', 'test', '1'), 'plans', { asset });
  d.store.observe(obs, [{ name: 'speech.text', about: { asset, in: '0', out: '1' }, value: { text: 'plum words here' }, text: 'plum words here', class: 'P' }]);
  script('carry.plan', [init(), use('t1', 'find', { project: 'plans', text: 'plum' }), result('Cut where they say "plum words here", 2 s later.')]);
  const v = await ran({ mode: 'agent', project: 'plans', text: `Trim. ${script('carry', [init({ model: 'auto' }), result('Done.')])}` });
  assert.equal(v.status, 'planned');
  assert.match(v.plan.lines[0], /plum words here/);
  await set('plans', 'share.speech', false);
  await set('plans', 'run.route', 'fireworks');
  const before = tokens();
  const go = await owner('run/go', { run: v.run });
  assert.equal(go.status, 409, go.text);
  assert.equal(go.json.problems[0].field, 'route');
  assert.match(go.json.problems[0].fix, new RegExp(`${v.run} was planned on the default route, where its plan could read transcript lines and private records, and they never go to Fireworks: start the run again`));
  assert.equal(tokens(), before, 'no token minted');
  assert.equal(fs.existsSync(path.join(scripts, 'carry.witness.json')), false, 'no agent started');
  // The other way is allowed: planned on Fireworks, made on the default route.
  script('back.plan', [init({ model: 'auto' }), result('Trim clip 1 to 1 s.')]);
  const w = await ran({ mode: 'agent', project: 'plans', text: `Trim. ${script('back', [init(), result('Done.')])}` });
  assert.equal(w.status, 'planned');
  await set('plans', 'run.route', 'anthropic');
  const yes = await owner('run/go', { run: w.run });
  assert.equal(yes.status, 202, yes.text);
  await d.runner.live.get(w.run)?.done;
  assert.deepEqual(witness('back').route, {});
});

test('on the route the agent carries no Anthropic credential of any kind, and a managed proxy is noted', async () => {
  const keep = [...ENV_KEEP, 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];
  process.env.ANTHROPIC_AUTH_TOKEN = 'auth-TESTONLY-0000';
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'oauth-TESTONLY-0000';
  const managed = path.join(dir, 'managed-proxy.json');
  fs.writeFileSync(managed, JSON.stringify({ env: { HTTPS_PROXY: 'http://proxy.example.test:3128' } }));
  try {
    const r = createRunner({ store: aside(), door: d.door, api: d.api, dataDir: d.dataDir, command: [process.execPath, STUB, scripts], fireworksKey: KEY, envKeep: keep, managedSettings: managed });
    const out = r.start({ mode: 'ask', project: 'fw', text: `Anything? ${script('fw-creds', [init({ model: 'auto' }), result('Fine.')])}` });
    await r.live.get(out.run)?.done;
    const w = witness('fw-creds');
    for (const k of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) assert.ok(!w.env.includes(k), k);
    assert.equal(w.route.ANTHROPIC_AUTH_TOKEN, 'cut0-routed-run', 'the placeholder, never the daemon\'s token');
    const v = await view(`/api/board/runs/${out.run}`);
    assert.deepEqual([v.status, v.provider.host, v.provider.proxy], ['done', 'api.fireworks.ai', true]);
    // The default route keeps them, as on any run, and notes the proxy the same way.
    const plain = r.start({ mode: 'ask', project: 'plain', text: `Anything? ${script('plain-creds', [init(), result('Fine.')])}` });
    await r.live.get(plain.run)?.done;
    assert.ok(witness('plain-creds').env.includes('ANTHROPIC_AUTH_TOKEN'));
    assert.equal((await view(`/api/board/runs/${plain.run}`)).provider.proxy, true);
  } finally {
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  }
});

test('something already where a run\'s config folder goes is refused plainly, and what it points at is kept', async () => {
  const next = (d.store.db.prepare("SELECT max(CAST(substr(lane, 5) AS INTEGER)) AS n FROM calls WHERE tool = 'run_start' AND via = 'runner'").get().n ?? 0) + 1;
  const target = path.join(dir, 'elsewhere');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'keep.txt'), 'kept');
  fs.mkdirSync(path.join(d.dataDir, 'runs', `run-${next}`), { recursive: true, mode: 0o700 });
  fs.symlinkSync(target, path.join(d.dataDir, 'runs', `run-${next}`, 'claude'));
  const r = await owner('run', { mode: 'ask', project: 'fw', text: 'Anything?' });
  assert.equal(r.status, 409, r.text);
  assert.equal(r.json.problems[0].field, 'run');
  assert.match(r.json.problems[0].fix, /something was already where this run's Claude Code folder goes/);
  assert.equal(fs.readFileSync(path.join(target, 'keep.txt'), 'utf8'), 'kept');
  assert.ok(d.store.tokens().filter((t) => t.lane === `run-${next}`).every((t) => t.revoked));
  const again = await ran({ mode: 'ask', project: 'fw', text: `Anything? ${script('fw-again', [init({ model: 'auto' }), result('Fine.')])}` });
  assert.equal(again.status, 'done');
});

test('a capped token gets nothing of class P from previews, exports or the live stream', async () => {
  const asset = d.store.listAssets('other')[0].id;
  const oid = d.store.listObservations({ project: 'other', asset }).find((o) => o.name === 'speech.text').id;
  const capped = d.store.mintToken(DAEMON, { lane: 'lane-capped', scopes: ['read', 'export'], classes: ['D'] }).token;
  const texts = [];
  const preview = await tool(d, capped, 'preview', { project: 'other', recipe: 'range', of: { asset, in: 0, out: 1 } });
  assert.ok(preview.status < 500, preview.text);
  texts.push(preview.text);
  // A range named by the transcript line's record is refused; a range of the clip exports, and its record and file carry no line.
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

test('a turn the route cannot serve ends the run plainly: the status, the fix, nothing of the error body', async () => {
  const body = 'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"TESTONLY body detail"}}';
  const failing = (model) => [
    init(model ? { model } : {}), say('Looking.', 'deepseek-v4p1-flash'),
    { type: 'assistant', isApiErrorMessage: true, error: 'authentication_failed', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: body }] }, session_id: 's' },
    { stub: 'stderr', text: body },
    result(body, { is_error: true, terminal_reason: 'api_error' }),
  ];
  const v = await ran({ mode: 'ask', project: 'fw', text: `Anything? ${script('fw-turn', failing('auto'))}` });
  assert.equal(v.status, 'failed');
  assert.match(v.steps.at(-1).line, /^Failed: the Fireworks route could not serve a turn \(status 401\): Auto likely picked a model that needs a Claude login\. Run it again, or use the default route\.$/);
  assert.equal(v.steps.at(-1).args.reason, 'turn');
  assert.equal(v.steps.at(-1).args.api_status, 401);
  assert.equal(v.reply, null, 'the error is no answer');
  assert.ok(!JSON.stringify(v).includes('TESTONLY body detail'), 'nothing of the error body');
  const rows = d.store.db.prepare('SELECT group_concat(args) || group_concat(coalesce(result, \'\')) AS t FROM calls').get().t;
  assert.ok(!rows.includes('TESTONLY body detail'));
  // Another status says nothing of a login.
  const busy = 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"TESTONLY busy detail"}}';
  const v529 = await ran({ mode: 'ask', project: 'fw', text: `Anything? ${script('fw-529', [init({ model: 'auto' }), say(busy), result(busy, { is_error: true, terminal_reason: 'api_error' })])}` });
  assert.equal(v529.steps.at(-1).args.reason, 'turn');
  assert.match(v529.steps.at(-1).line, /^Failed: the Fireworks route could not serve a turn \(status 529\)\. Run it again, or use the default route\.$/);
  assert.ok(!JSON.stringify(v529).includes('TESTONLY busy detail'));
  // An error the runner does not know, as the agent's plain text with a result marked is_error: no answer kept, the run fails the same way.
  const odd = 'Something went wrong TESTONLY odd detail';
  const vOdd = await ran({ mode: 'ask', project: 'fw', text: `Anything? ${script('fw-odd', [init({ model: 'auto' }), say(odd), result(odd, { is_error: true })])}` });
  assert.equal(vOdd.status, 'failed');
  assert.equal(vOdd.steps.at(-1).args.reason, 'turn');
  assert.match(vOdd.steps.at(-1).line, /could not serve a turn\. Run it again, or use the default route\.$/);
  assert.equal(vOdd.reply, null);
  assert.ok(!JSON.stringify(vOdd).includes('TESTONLY odd detail'));
  const rows2 = d.store.db.prepare('SELECT group_concat(args) || group_concat(coalesce(result, \'\')) AS t FROM calls').get().t;
  for (const m of ['TESTONLY busy detail', 'TESTONLY odd detail']) assert.ok(!rows2.includes(m), m);
  // The default route ends these streams as it always has: the error event's text kept as the
  // agent's words, a failed result with its own subtype, and a result-only api_error that is not
  // marked is_error ends done with its text as the answer.
  const plain = await ran({ mode: 'ask', project: 'plain', text: `Anything? ${script('plain-turn', failing())}` });
  assert.equal(plain.status, 'failed');
  assert.equal(plain.steps.at(-1).args.reason, 'success');
  assert.ok(plain.steps.some((x) => x.tool === 'run_intent' && JSON.stringify(x).includes('TESTONLY body detail')), 'the error event kept as intent, as before');
  const quiet = await ran({ mode: 'ask', project: 'plain', text: `Anything? ${script('plain-quiet', [init(), result('API Error: 403 TESTONLY quiet', { terminal_reason: 'api_error' })])}` });
  assert.equal(quiet.status, 'done');
  assert.equal(quiet.steps.at(-1).args.reason ?? null, null);
});

test('the key is kept in no column of any row: every text field of every door tool and agent route, refused and blanked', async () => {
  // Every way of putting the key in one string the schema of each tool takes.
  const leaves = (s) => {
    if (!s || typeof s !== 'object') return [KEY];
    if (s.anyOf || s.oneOf) return (s.anyOf ?? s.oneOf).flatMap(leaves);
    const t = [].concat(s.type ?? []);
    const out = [];
    if (t.includes('string') || s.enum || !t.length) out.push(KEY);
    if (t.includes('array')) out.push(...leaves(s.items).map((v) => [v]));
    for (const [k, p] of Object.entries(s.properties ?? {})) out.push(...leaves(p).map((v) => ({ [k]: v })));
    return out;
  };
  const lead = bearer(d.leadToken);
  const fuzz = bearer(d.store.mintToken(DAEMON, {
    lane: 'route-fuzz', scopes: ['read', 'propose', 'post', 'export', 'ingest', 'relay', 'tokens'],
    budget: { calls_per_minute: 6000 }, note: 'route key-blanking sweep',
  }).token);
  const P = 'io.modelcontextprotocol/';
  let rpc = 1;
  const mcp = (method, params, client = { name: 'route-test', version: '1' }, auth = fuzz) => request(`${d.api}/mcp`, {
    method: 'POST',
    body: { jsonrpc: '2.0', id: rpc++, method, params: { ...params, _meta: { [`${P}protocolVersion`]: MODERN, [`${P}clientCapabilities`]: {}, [`${P}clientInfo`]: client } } },
    headers: { ...auth, accept: 'application/json, text/event-stream', 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(method === 'tools/call' ? { 'mcp-name': params.name } : {}), ...(method === 'resources/read' ? { 'mcp-name': params.uri } : {}) },
  });
  const before = d.store.db.prepare('SELECT count(*) AS n FROM calls').get().n;
  let calls = 0;
  for (const t of TOOLS) {
    const shapes = [...leaves(t.inputSchema).filter((a) => a && typeof a === 'object' && !Array.isArray(a)), { extra: KEY }];
    for (const args of shapes) {
      const r = await request(`${d.api}/api/tools/${t.name}`, { method: 'POST', body: args, headers: fuzz });
      replies.push(r.text);
      assert.equal(r.status, 422, `${t.name} ${JSON.stringify(args)}: ${r.text}`);
      calls++;
    }
    // Over MCP, with the key in the arguments and in the client's name and version.
    const m = await mcp('tools/call', { name: t.name, arguments: shapes[0] }, { name: KEY, version: KEY }, fuzz);
    replies.push(m.text);
    calls++;
  }
  // The other agent routes, the resource read, and a door call by a tool name that is the key.
  for (const [p, body] of [['/api/tokens', { lane: KEY }], ['/api/tokens', { lane: 'k1', note: KEY }], ['/api/tokens/revoke', { lane: KEY }], ['/api/tokens/revoke', { token: KEY }],
    ['/api/import/board', { project: KEY, from: 'x' }], ['/api/import/board', { project: 'plain', from: KEY }], ['/api/import/fcp', { project: KEY }], ['/api/import/fcp/watch', { project: KEY }]]) {
    const r = await request(`${d.api}${p}`, { method: 'POST', body, headers: lead });
    replies.push(r.text);
    assert.ok(r.status >= 400, `${p} ${r.status}`);
  }
  for (const p of [`/api/read?uri=${KEY}`, `/api/${KEY}`, `/api/tools/${KEY}`]) replies.push((await request(`${d.api}${p}`, { headers: lead })).text);
  replies.push((await mcp('resources/read', { uri: `cut0://${KEY}` })).text);
  const ctx = { lane: 'lead', scopes: ['read', 'propose'], via: 'http', client: { name: KEY, version: KEY } };
  await assert.rejects(Promise.resolve().then(() => d.door.call(KEY, ctx, {})));
  await assert.rejects(Promise.resolve().then(() => d.door.read(ctx, KEY)));
  await assert.rejects(Promise.resolve().then(() => d.door.call('find', { ...ctx, client: null }, { project: KEY })));
  assert.ok(d.store.db.prepare('SELECT count(*) AS n FROM calls').get().n >= before + calls, 'every call has its row');
  // Nowhere: no column of any table, no file of the data folder (the WAL too), the activity view, the stream, a log line or a reply.
  for (const { name } of d.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) {
    for (const row of d.store.db.prepare(`SELECT * FROM "${name}"`).all()) {
      for (const [col, v] of Object.entries(row)) assert.ok(!(typeof v === 'string' && v.includes(KEY)) && !(v instanceof Uint8Array && Buffer.from(v).includes(KEY)), `${name}.${col}`);
    }
  }
  assert.ok(d.store.db.prepare("SELECT count(*) AS n FROM calls WHERE declared_model = '[secret]' OR project = '[secret]' OR client LIKE '%[secret]%' OR tool = '[secret]'").get().n >= 4, 'blanked, not dropped');
  for (const f of filesUnder(d.dataDir)) assert.ok(!fs.readFileSync(f).includes(KEY), `not in ${path.relative(d.dataDir, f)}`);
  const seen = await boardGet(d, '/api/board/activity?limit=500');
  assert.equal(seen.status, 200);
  assert.ok(!seen.text.includes(KEY), 'not in the activity view');
  await waitFor(() => stream.raw.includes('[secret]'));
  assert.ok(!stream.raw.includes(KEY), 'not in the stream');
  assert.ok(!logged.some((l) => l.includes(KEY)), 'not in a log line');
  assert.ok(!replies.some((t) => t.includes(KEY)), `not in a reply: ${replies.find((t) => t.includes(KEY))?.replace(KEY, 'THEKEY').slice(0, 300)}`);
});

test('a key cut short is kept nowhere: every value is blanked before any column cuts it, at every offset', async () => {
  const L = KEY.length;
  const head = KEY.slice(0, 8);
  // The key straddling a cut of n characters, with o of its characters before the cut.
  const straddle = (n, o) => `${'x'.repeat(n - o)}${KEY}`;
  const lead = bearer(d.leadToken);
  const P = 'io.modelcontextprotocol/';
  // One past each cut, through the routes an agent has.
  const one = (n) => straddle(n, L - 1);
  for (const args of [{ project: one(64) }, { model: one(120) }]) {
    const r = await request(`${d.api}/api/tools/find`, { method: 'POST', body: args, headers: lead });
    replies.push(r.text);
    assert.equal(r.status, 422, r.text);
  }
  for (const client of [{ name: one(120), version: '1' }, { name: 'c', version: one(60) }]) {
    const r = await request(`${d.api}/mcp`, {
      method: 'POST',
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'find', arguments: { project: 'plain', text: 'x' }, _meta: { [`${P}protocolVersion`]: MODERN, [`${P}clientCapabilities`]: {}, [`${P}clientInfo`]: client } } },
      headers: { ...lead, accept: 'application/json, text/event-stream', 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/call', 'mcp-name': 'find' },
    });
    replies.push(r.text);
  }
  // Every offset, at every cut of a door call's row and of a row from outside the door.
  const ctx = (client) => ({ lane: 'lead', scopes: ['read', 'propose'], via: 'http', client });
  for (let o = 1; o < L; o++) {
    await assert.rejects(Promise.resolve().then(() => d.door.call(straddle(64, o), ctx(null), {})));
    await assert.rejects(Promise.resolve().then(() => d.door.call(straddle(1000 - 'no tool '.length, o), ctx(null), {})));
    await assert.rejects(Promise.resolve().then(() => d.door.call('find', ctx({ name: straddle(120, o), version: straddle(60, o) }), { project: straddle(64, o), model: straddle(120, o) })));
    d.store.activity.record({ time: new Date().toISOString(), ctx: ctx({ name: straddle(120, o), version: straddle(60, o) }), tool: straddle(64, o), args: { project: straddle(64, o), model: straddle(120, o) },
      error: new Error(straddle(500, o)), events: [], ms: 0 });
    d.store.activity.record({ time: new Date().toISOString(), ctx: ctx(null), tool: 'find', args: {},
      error: Object.assign(new Error('refused'), { name: 'Refusal', status: 422, problems: [{ field: straddle(200, o), fix: straddle(1000, o) }] }), events: [], ms: 0 });
    d.store.activity.external({ key: `cut-${o}`, time: new Date().toISOString(), lane: straddle(120, o), via: straddle(40, o), tool: straddle(120, o), project: straddle(64, o),
      model: straddle(120, o), client: { name: straddle(120, o), version: straddle(60, o) }, args: { a: straddle(64, o) }, result: { line: straddle(64, o) }, refusal: { fix: straddle(1000, o) } });
  }
  await view('/api/board/activity?limit=500');
  // No part of the key of 8 characters or more: no column of any table, no file of the data folder (the WAL too), the stream or a log line.
  for (const { name } of d.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) {
    for (const row of d.store.db.prepare(`SELECT * FROM "${name}"`).all()) {
      for (const [col, v] of Object.entries(row)) assert.ok(!(typeof v === 'string' && v.includes(head)), `${name}.${col}`);
    }
  }
  for (const f of filesUnder(d.dataDir)) assert.ok(!fs.readFileSync(f).includes(head), `not in ${path.relative(d.dataDir, f)}`);
  const sent = stream.raw.length;
  await waitFor(() => stream.raw.length > sent, { timeoutMs: 5000 }).catch(() => {});
  assert.ok(!stream.raw.includes(head), 'not in the stream');
  assert.ok(!logged.some((l) => l.includes(head)), 'not in a log line');
  assert.ok(!replies.some((t) => t.includes(head)), 'not in a reply');
});

test('the owner\'s own text that carries the key is refused, the same whatever part held it, and never reaches the event log', async () => {
  const before = d.store.db.prepare('SELECT count(*) AS n FROM events').get().n;
  const answers = [];
  for (const text of [`${KEY} first`, `in the ${KEY} middle`, `last ${KEY}`]) {
    const r = await ownerPost(d, 'words', { project: 'plain', text });
    assert.equal(r.status, 422, r.text);
    answers.push(r.text);
  }
  assert.equal(new Set(answers).size, 1, 'one refusal, whatever part of the text held the key');
  assert.match(answers[0], /a key cut0 keeps secret was in the text, so it was not saved/);
  assert.ok(!answers[0].includes(KEY.slice(0, 8)));
  // A run's request, and a finish whose events were changed to carry it, are refused the same way.
  assert.equal((await ownerPost(d, 'run', { mode: 'ask', project: 'plain', text: `Anything? ${KEY}` })).status, 422);
  const begin = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'words', project: 'plain', text: 'plain words' }] }, headers: board(d) });
  assert.equal(begin.status, 200, begin.text);
  const events = JSON.parse(JSON.stringify(begin.json.events).replace('plain words', `plain ${KEY}`));
  const fin = await request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', body: { challenge: begin.json.challenge, events }, headers: board(d) });
  assert.equal(fin.status, 422, fin.text);
  assert.equal(fin.text, answers[0]);
  assert.equal(d.store.db.prepare('SELECT count(*) AS n FROM events').get().n, before, 'nothing written');
  const all = d.store.db.prepare('SELECT group_concat(payload) AS t FROM events').get().t;
  assert.ok(!all.includes(KEY.slice(0, 8)));
  // Words without it are kept as ever.
  assert.equal((await ownerPost(d, 'words', { project: 'plain', text: 'plain words' })).status, 201);
});
