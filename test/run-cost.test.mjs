// What a run may spend: the limit reaches the agent program, cut0 checks what is reported against it, and
// every answer says before and after whose account it is, with which program and up to how much.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { bearer, board, boardGet, makeMedia, ownerPost, request, ROOT, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { checkRunLimit, costsOf, DEFAULT_COST_MAX_USD, leftFor, paidBy, usd } from '../src/run-cost.mjs';
import { DEFAULT_BATCH_LIMITS } from '../src/batches/schema.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
let d;
let dir;
let scripts;
let asset;

const owner = (what, body) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: board(d) });
const set = (value, project = 'demo') => ownerPost(d, 'setting', { project, name: 'run.cost_max_usd', value });
const cost = async () => (await boardGet(d, '/api/board/run-cost?project=demo')).json;
const script = (name, lines) => { fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n')); return `[script:${name.replace(/\.plan$/, '')}]`; };
const given = (name) => { const { flags } = JSON.parse(fs.readFileSync(path.join(scripts, `${name}.witness.json`), 'utf8')); return flags[flags.indexOf('--max-budget-usd') + 1]; };
const init = { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' };
const say = (text, uses = []) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }, ...uses.map(([id, name, input]) => ({ type: 'tool_use', id, name, input }))] }, session_id: 's' });
const result = (text, usdSpent, over = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: usdSpent, permission_denials: '$denials', ...over });
const spentOut = (usdSpent) => result(undefined, usdSpent, { subtype: 'error_max_budget_usd', is_error: true });
async function ended(run) { await d.runner.live.get(run)?.done; return (await boardGet(d, `/api/board/runs/${run}`)).json; }
async function started(body) { const r = await owner('run', { project: 'demo', ...body }); assert.equal(r.status, 202, r.text); return r.json; }
const planOf = (name, usdSpent) => script(`${name}.plan`, [init, result('Trim the first clip by 4 frames', usdSpent)]);

before(async () => {
  dir = tmpDir('run-cost');
  scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts);
  await makeMedia(path.join(dir, 'footage'), ['tone.wav']);
  // Named as the real one is, so that the words are those a person reads; it is the stand-in.
  const claude = path.join(dir, 'claude');
  fs.writeFileSync(claude, `#!/bin/sh\nexec "${process.execPath}" "${STUB}" "${scripts}" "$@"\n`, { mode: 0o755 });
  d = await startTestDaemon('run-cost', { dataDir: path.join(dir, 'data'), agent: { command: [claude], limits: { ask: 20, plan: 20, agent: 20 } } });
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: path.join(dir, 'footage') })).status, 200);
  await waitFor(() => d.store.listAssets('demo').length === 1);
  asset = d.store.listAssets('demo')[0].id;
});
after(async () => { await d?.stop(); });

test('the figures: what is left, what runs cost, and words that are true with a bill and without one', () => {
  assert.equal(DEFAULT_COST_MAX_USD, DEFAULT_BATCH_LIMITS.max_cost_usd / 5);
  assert.deepEqual([usd(5), usd(5.034), usd(0.0812), usd(0.004), usd(0)], ['$5', '$5.03', '$0.08', '$0.004', '$0']);
  assert.deepEqual([leftFor('run-1', 5, 0), leftFor('run-1', 5, 0.0812), leftFor('run-1', 5, null)], [5, 4.91, 5]);
  assert.throws(() => leftFor('run-1', 5, 5.2), (e) => e.status === 409 && e.problems[0].field === 'cost_max_usd' && /cost \$5\.20, and the limit of this run is \$5\. .*"cost_max_usd": 11/.test(e.problems[0].fix));
  for (const bad of [0, 101, 2.5, '5', true]) assert.throws(() => checkRunLimit(bad), /whole dollars from 1 to 100/);
  assert.deepEqual([costsOf([]), costsOf([null, 0])], [null, null]);
  assert.deepEqual(costsOf([0.3, null, 0.1, 2]), { runs: 3, middle_usd: 0.3, highest_usd: 2 });
  assert.deepEqual(costsOf([0.1, 0.3]), { runs: 2, middle_usd: 0.2, highest_usd: 0.3 });
  assert.deepEqual(paidBy({ program: 'claude', limit_usd: 5 }), { account: 'Claude', program: 'claude', limit_usd: 5, line: 'It runs on your own Claude account, with claude, and stops at $5. On a plan with no bill for each run, that is what it would have cost.', short: 'Claude answers, on your account, at most $5' });
  // The one line the board has room for, before a run and at its plan.
  const short = (more) => paidBy({ program: 'claude', limit_usd: 5, ...more }).short;
  assert.deepEqual([short({ route: 'fireworks' }), short({ program: 'my-agent' }), short({ free: true })], ['Fireworks answers, on your account, at most $5', 'my-agent answers, on the account it uses, at most $5', 'The example film\'s stand-in answers, at no cost']);
  assert.deepEqual([0.42, null, 5.2].map((spent_usd) => short({ plan: true, spent_usd })), ['The plan cost $0.42, at most $4.58 more', 'The plan\'s cost is not known, nothing is left', 'The plan cost $5.20, nothing is left']);
  assert.deepEqual([0.42, null, 5.2].map((spent_usd) => paidBy({ program: 'claude', limit_usd: 5, plan: true, spent_usd }).go_usd), [undefined, 10, 11]);
  assert.match(paidBy({ program: 'claude', route: 'fireworks', limit_usd: 5 }).line, /on your own Fireworks account, with claude/);
  assert.match(paidBy({ program: 'my-agent', limit_usd: 5 }).line, /^It runs with my-agent, on the account it is signed in to, and stops at \$5\./);
});

test('before a run: the read says whose account, which program, the limit and that nothing has been spent yet; only the owner reads it', async () => {
  const c = await cost();
  assert.deepEqual(c.limit, { setting: 'run.cost_max_usd', usd: 5, by: 'cut0', default_usd: 5, min_usd: 1, max_usd: 100 });
  assert.deepEqual([c.can_start, c.paid.account, c.paid.program, c.paid.limit_usd, c.so_far], [true, 'Claude', 'claude', 5, null]);
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/run-cost?project=demo`, { headers: bearer(d.leadToken) })).status, 403);
  assert.equal((await boardGet(d, '/api/board/run-cost?project=nothing')).status, 404);
});

test('the limit reaches the program, by the film or for one run, and the start says it', async () => {
  const text = script('small', [init, result('One short clip.', 0.04)]);
  const r = await started({ mode: 'ask', text });
  assert.deepEqual([r.paid.account, r.paid.program, r.paid.limit_usd], ['Claude', 'claude', 5]);
  assert.ok(r.line.includes('on your own Claude account, with claude, and stops at $5.'), r.line);
  const v = await ended(r.run);
  assert.deepEqual([given('small'), v.status, v.cost_usd, v.limit_usd, v.again], ['5', 'done', 0.04, 5, undefined]);
  for (const bad of [0, 101, 1.5, '3']) assert.equal((await set(bad)).status, 422);
  assert.equal((await set(3)).status, 201);
  assert.deepEqual([(await cost()).limit.usd, (await cost()).limit.by], [3, 'owner']);
  await ended((await started({ mode: 'ask', text })).run);
  assert.equal(given('small'), '3');
  assert.equal((await ended((await started({ mode: 'ask', text, cost_max_usd: 12 })).run)).limit_usd, 12);
  assert.equal(given('small'), '12');
  assert.equal((await owner('run', { project: 'demo', mode: 'ask', text, cost_max_usd: 1000 })).status, 422);
});

test('a plan says what it cost and what is left, and the change gets what is left', async () => {
  const text = planOf('two', 0.25);
  script('two', [init, say('I will export it.', [['e1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'trim', ranges: [{ asset, in: 0, out: 1 }] }]]), result('Trimmed the first clip by 4 frames', 1)]);
  const { run } = await started({ mode: 'agent', text });
  const p = await ended(run);
  assert.deepEqual([p.status, p.plan.paid.spent_usd, p.plan.paid.left_usd, p.plan.paid.limit_usd], ['planned', 0.25, 2.75, 3]);
  assert.equal(p.plan.paid.line, 'Making it runs on your own Claude account, with claude. The plan cost $0.25 of the run\'s limit of $3, so $2.75 is left. On a plan with no bill for each run, that is what it would have cost.');
  assert.equal((await owner('run/go', { run })).status, 202);
  const v = await ended(run);
  assert.deepEqual([v.status, v.cost_usd, given('two.plan'), given('two')], ['done', 1.25, '3', '2.75'], JSON.stringify(v.steps.map((s) => s.line)));
});

test('a plan that used the whole limit waits: agreeing asks for a higher one for that run', async () => {
  const text = planOf('dear', 3);
  script('dear', [init, result('Made nothing.', 0.5)]);
  const { run } = await started({ mode: 'agent', text });
  const p = await ended(run);
  assert.deepEqual([p.status, p.plan.paid.left_usd], ['planned', 0]);
  assert.match(p.plan.paid.line, /The plan cost \$3 of the run's limit of \$3, so nothing is left: agree to it with a higher limit for this run\./);
  const no = await owner('run/go', { run });
  assert.deepEqual([no.status, no.json.problems[0].field], [409, 'cost_max_usd'], no.text);
  assert.equal((await ended(run)).status, 'planned', 'nothing started and the plan still waits');
  assert.equal(p.plan.paid.go_usd, 6);
  assert.equal((await owner('run/go', { run, cost_max_usd: 8 })).status, 202);
  const v = await ended(run);
  assert.deepEqual([given('dear'), v.limit_usd], ['5', 8]);
});

test('a run its limit ends says both figures, keeps what it made, and can be asked again with more', async () => {
  const text = planOf('stopped', 0.5);
  script('stopped', [init, say('I will export the first.', [['e1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'first', ranges: [{ asset, in: 0, out: 0.5 }] }]]), spentOut(2.53)]);
  const { run, team } = await started({ mode: 'agent', text });
  await ended(run);
  assert.equal((await owner('run/go', { run })).status, 202);
  const v = await ended(run);
  assert.deepEqual([v.status, v.stopped_by, v.cost_usd, v.limit_usd], ['incomplete', 'cost', 3.03, 3]);
  assert.match(v.version, /^x\d+$/);
  assert.equal(v.line, 'Stopped by its limit: it cost $3.03 of the $3 it may. The version it made is kept. To go on, ask again with a higher limit for that run.');
  assert.deepEqual([v.again.to, v.again.least_usd, v.again.body.cost_max_usd, v.again.body.team, v.again.body.text], ['/api/owner/run', 5, 6, team.id, text]);
  const more = await owner('run', v.again.body);
  assert.equal(more.status, 202, more.text);
  assert.deepEqual([more.json.team.id, (await ended(more.json.run)).limit_usd], [team.id, 6]);
  // A question that ran out gave no answer, and says so; asked again it is in the same talk.
  const ask = await started({ mode: 'ask', text: script('asked', [init, spentOut(3.01)]) });
  const a = await ended(ask.run);
  assert.equal(a.line, 'Stopped by its limit: it cost $3.01 of the $3 it may. It gave no answer. To go on, ask again with a higher limit for that run.');
  assert.equal(a.again.body.thread, ask.thread);
});

test('a program that reports more than the limit and goes on is ended; a finished answer over it still counts', async () => {
  const on = script('goes-on', [init, result('Half of it.', 4.2, { is_error: true, subtype: 'error_during_execution' }), { stub: 'hang', ignoreTerm: false }]);
  const t0 = Date.now();
  const v = await ended((await started({ mode: 'ask', text: on })).run);
  assert.ok(Date.now() - t0 < 15000, 'ended at the report, not at its time limit');
  assert.deepEqual([v.status, v.stopped_by, v.cost_usd], ['incomplete', 'cost', 4.2]);
  const done = await ended((await started({ mode: 'ask', text: script('over', [init, result('One clip.', 3.4)]) })).run);
  assert.deepEqual([done.status, done.reply.line, done.cost_usd, done.limit_usd], ['done', 'One clip.', 3.4, 3]);
});

test('what runs really cost so far, for the owner to set the limit by; a batch goes on past a run its limit ended', async () => {
  const c = (await cost()).so_far;
  const runs = (await boardGet(d, '/api/board/runs?project=demo&limit=200')).json.runs.filter((r) => r.ended && r.cost_usd > 0).map((r) => r.cost_usd).sort((a, b) => a - b);
  assert.deepEqual([c.runs, c.highest_usd, c.ask.runs + c.agent.runs], [runs.length, runs.at(-1), runs.length]);
  assert.ok(c.middle_usd >= runs[0] && c.middle_usd <= runs.at(-1));
  const tasks = [{ key: 'a', mode: 'ask', text: '[script:asked]' }, { key: 'b', mode: 'ask', text: '[script:small]' }];
  assert.equal((await ownerPost(d, 'batch', { project: 'demo', action: 'start', title: 'Two', tasks, policy: { auto_go: false } })).status, 201);
  const b = await waitFor(() => { const [x] = d.store.listBatches({ project: 'demo' }); return x.status !== 'running' && d.store.getBatch(x.id); }, { timeoutMs: 20000 });
  assert.deepEqual(['a', 'b'].map((k) => { const t = d.store.getBatchTask(b.id, k); return [t.status, t.reason]; }), [['failed', 'cost'], ['done', null]]);
});
