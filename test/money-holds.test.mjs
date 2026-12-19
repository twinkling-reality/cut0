// The money limit of a run where it could be passed by: a plan that does not say what it cost, a batch of
// runs that do not, the session alone where a passkey is enrolled, and two windows that agree at once.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { board, boardGet, ownerPost, request, ROOT, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { softAuthenticator } from './soft-authenticator.mjs';
import { DAEMON } from '../src/store.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
let d;
let scripts;

const owner = (what, body) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: board(d) });
const script = (name, lines) => { fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n')); return `[script:${name.replace(/\.plan$/, '')}]`; };
const given = (name) => { const { flags } = JSON.parse(fs.readFileSync(path.join(scripts, `${name}.witness.json`), 'utf8')); return flags[flags.indexOf('--max-budget-usd') + 1]; };
const init = { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' };
// usd left out: the program ends without a word of what it cost.
const result = (text, usd, over = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, ...(usd === undefined ? {} : { total_cost_usd: usd }), permission_denials: '$denials', ...over });
const ended = async (run) => { await d.runner.live.get(run)?.done; return (await boardGet(d, `/api/board/runs/${run}`)).json; };
const started = async (body) => { const r = await owner('run', { project: 'demo', ...body }); assert.equal(r.status, 202, r.text); return r.json.run; };
const cost = async () => (await boardGet(d, '/api/board/run-cost?project=demo')).json;
const decisions = (run) => d.store.db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'run_decision' AND ref = ?").get(run).n;
async function batch(title, tasks, more = {}) {
  const r = await ownerPost(d, 'batch', { project: 'demo', action: 'start', title, tasks, policy: { auto_go: false }, ...more });
  assert.equal(r.status, 201, r.text);
  const done = await waitFor(() => { const x = d.store.listBatches({ project: 'demo' }).find((b) => b.title === title); return x && x.status !== 'running' && d.store.getBatch(x.id); }, { timeoutMs: 20000 });
  return { ...done, tasks: tasks.map((t) => d.store.getBatchTask(done.id, t.key).status), view: (await boardGet(d, `/api/board/batches/${done.id}`)).json };
}

before(async () => {
  const dir = tmpDir('money-holds');
  scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts);
  const claude = path.join(dir, 'claude');
  fs.writeFileSync(claude, `#!/bin/sh\nexec "${process.execPath}" "${STUB}" "${scripts}" "$@"\n`, { mode: 0o755 });
  d = await startTestDaemon('money-holds', { dataDir: path.join(dir, 'data'), agent: { command: [claude], limits: { ask: 20, plan: 20, agent: 20 } } });
  d.store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
});
after(async () => { await d?.stop(); });

test('a plan that does not say its cost counts as all it was given: the change never gets more than the page says', async () => {
  const text = script('quiet-plan.plan', [init, result('Trim the first clip')]);
  script('quiet-plan', [init, result('Made nothing.', 4.9)]);
  const run = await started({ mode: 'agent', text });
  const p = await ended(run);
  assert.deepEqual([p.plan.paid.spent_usd, p.plan.paid.counts_usd, p.plan.paid.left_usd, p.plan.paid.go_usd], [null, 5, 0, 10]);
  assert.equal(p.plan.paid.short, 'The plan\'s cost is not known, nothing is left');
  assert.match(p.plan.paid.line, /The plan did not say what it cost and counts as \$5 of the run's limit of \$5, so nothing is left/);
  const no = await owner('run/go', { run });
  assert.deepEqual([no.status, no.json.problems?.[0]?.field], [409, 'cost_max_usd'], no.text);
  assert.match(no.json.problems[0].fix, /did not say what it cost, so it counts as \$5, all it was given/);
  // "Go ahead, at most $10 in all": the plan may have cost 5, so the change gets 5.
  assert.equal((await owner('run/go', { run, cost_max_usd: p.plan.paid.go_usd })).status, 202);
  const v = await ended(run);
  assert.deepEqual([given('quiet-plan'), v.limit_usd, v.cost_usd, v.cost_known], ['5', 10, null, false]);
});

test('a batch counts a run that did not say its cost as its whole limit, and says so', async () => {
  const text = script('quiet', [init, result('One clip.')]);
  const b = await batch('Four', ['a', 'b', 'c', 'd'].map((key) => ({ key, mode: 'ask', text })), { limits: { max_cost_usd: 8 } });
  assert.deepEqual([b.status, b.stop_reason, b.tasks.filter((x) => x === 'done').length], ['stopped', 'max_cost_usd', 2], JSON.stringify(b.tasks));
  assert.deepEqual([b.reported_cost_usd, b.view.batch?.cost_not_known ?? b.view.cost_not_known], [0, { runs: 2, counts_usd: 10 }]);
});

test('a run stopped on its way says that its cost is not known, and is in no figure but the count of those', async () => {
  const before = await cost();
  const run = await started({ mode: 'ask', text: script('hang', [init, { stub: 'hang' }]) });
  await waitFor(() => fs.existsSync(path.join(scripts, 'hang.witness.json')));
  await owner('run/stop', { run });
  const v = await ended(run);
  assert.deepEqual([v.status, v.cost_usd, v.cost_known, v.steps.at(-1).line], ['stopped', null, false, 'Stopped by the owner. Its cost is not known']);
  const now = await cost();
  assert.deepEqual([now.not_known, now.so_far], [before.not_known + 1, before.so_far]);
});

test('a run stopped before its program said a word has cost nothing, and fills no limit', async () => {
  const before = await cost();
  const run = await started({ mode: 'ask', text: script('mute', [{ stub: 'hang' }]) });
  await waitFor(() => fs.existsSync(path.join(scripts, 'mute.witness.json')));
  await owner('run/stop', { run });
  const v = await ended(run);
  assert.deepEqual([v.status, v.cost_usd, v.cost_known ?? true, v.steps.at(-1).line], ['stopped', 0, true, 'Stopped by the owner']);
  assert.equal((await cost()).not_known, before.not_known);
});

test('a plan agreed to from two windows at once is agreed to once, in the record too', async () => {
  const text = script('twice.plan', [init, result('Trim the first clip', 0.5)]);
  script('twice', [init, { stub: 'sleep', ms: 300 }, result('Made nothing.', 1)]);
  const run = await started({ mode: 'agent', text });
  await ended(run);
  const begun = [];
  for (const op of ['run_go', 'run_go', 'run_decline']) begun.push((await owner('begin', { ops: [{ op, run }] })).json);
  const all = await Promise.all(begun.map((b) => owner('finish', { challenge: b.challenge, events: b.events })));
  assert.deepEqual(all.map((r) => r.status).sort(), [201, 409, 409], all.map((r) => r.text).join('\n'));
  assert.equal(decisions(run), 1);
  await ended(run);
  const other = await started({ mode: 'agent', text });
  await ended(other);
  const pair = (await owner('begin', { ops: [{ op: 'run_go', run: other }, { op: 'run_decline', run: other }] })).json;
  assert.equal((await owner('finish', { challenge: pair.challenge, events: pair.events })).status, 409, 'and never two answers in one act');
  assert.deepEqual([decisions(other), (await ended(other)).status], [0, 'planned']);
});

test('a run that its limit ended is asked again once: from a second window it is refused, and no second run is paid', async () => {
  const run = await started({ mode: 'ask', text: script('once', [init, result(undefined, 5.02, { subtype: 'error_max_budget_usd', is_error: true })]) });
  const { op } = (await ended(run)).again;
  const runs = () => d.store.db.prepare("SELECT COUNT(*) AS n FROM calls WHERE tool = 'run_start'").get().n;
  const before = runs();
  const begun = [];
  for (let i = 0; i < 2; i++) begun.push((await owner('begin', { ops: [op] })).json);
  const all = [];
  for (const b of begun) {
    all.push(await owner('finish', { challenge: b.challenge, events: b.events }));
    for (const r of all.at(-1).json?.runs ?? []) await ended(r.run);
  }
  assert.deepEqual(all.map((r) => r.status), [201, 409], all.map((r) => r.text).join('\n'));
  const next = all[0].json.runs[0].run;
  assert.equal(all[1].json.problems[0].fix, `${run} was asked again already, as ${next}.`);
  assert.equal((await owner('begin', { ops: [op] })).status, 409, 'nor later');
  assert.deepEqual([runs(), decisions(run)], [before + 1, 1]);
  assert.equal((await owner('begin', { ops: [(await ended(next)).again.op] })).status, 200, 'the new one can be, when its own limit ended it');
});

test('a run whose second one failed, was stopped or was turned down is asked again; not while that one goes, nor once it ended well', async () => {
  const over = [init, result(undefined, 5.02, { subtype: 'error_max_budget_usd', is_error: true })];
  const text = script('retry', over);
  const run = await started({ mode: 'ask', text });
  const op = (await ended(run)).again.op;
  const offered = async () => !!(await ended(run)).again;
  const refused = async (as) => {
    const r = await owner('begin', { ops: [op] });
    assert.deepEqual([r.status, r.json.problems?.[0]?.fix, await offered()], [409, `${run} was asked again already, as ${as}.`, false], r.text);
  };
  const again = async (lines) => {
    script('retry', lines);
    const r = await ownerPost(d, 'run_again', { run, cost_max_usd: op.cost_max_usd });
    assert.equal(r.status, 201, r.text);
    return r.json.runs[0].run;
  };
  const broke = await again([init, result('API Error: 529 overloaded', 0, { is_error: true, api_error_status: 529 })]);
  assert.deepEqual([(await ended(broke)).status, (await ended(broke)).again, await offered()], ['failed', undefined, true]);
  fs.rmSync(path.join(scripts, 'retry.witness.json'), { force: true });
  const slow = await again([init, { stub: 'hang' }]);
  await waitFor(() => fs.existsSync(path.join(scripts, 'retry.witness.json')));
  await refused(slow);
  await owner('run/stop', { run: slow });
  assert.deepEqual([(await ended(slow)).status, await offered()], ['stopped', true]);
  const well = await again([init, result('The opening holds.', 0.2)]);
  await ended(well);
  await refused(well);

  // A change is planned first: the new one waits for him, and he may turn it down.
  const change = await started({ mode: 'agent', text: script('retry-change.plan', over) });
  const c = (await ended(change)).again.op;
  script('retry-change.plan', [init, result('Trim the first clip', 0.1)]);
  const plans = (await ownerPost(d, 'run_again', { run: change, cost_max_usd: c.cost_max_usd })).json.runs[0].run;
  await ended(plans);
  assert.equal((await owner('begin', { ops: [c] })).status, 409);
  assert.equal((await ownerPost(d, 'run_decline', { run: plans })).status, 201);
  assert.equal((await owner('begin', { ops: [c] })).status, 200);
});

test('the request a run gives beside asking again starts one run, as the act does, and neither after the other', async () => {
  const over = [init, result(undefined, 5.02, { subtype: 'error_max_budget_usd', is_error: true })];
  const runs = () => d.store.db.prepare("SELECT COUNT(*) AS n FROM calls WHERE tool = 'run_start'").get().n;
  const first = await started({ mode: 'ask', text: script('by-address', over) });
  const { op, to, body } = (await ended(first)).again;
  assert.equal(to, '/api/owner/run');
  script('by-address', [init, { stub: 'sleep', ms: 300 }, result('The opening holds.', 0.2)]);
  const n = runs();
  // Sent three times at once, again while it goes and again when it has ended.
  const all = await Promise.all([1, 2, 3].map(() => owner('run', body)));
  assert.deepEqual(all.map((r) => r.status).sort(), [202, 409, 409], all.map((r) => r.text).join('\n'));
  const next = all.find((r) => r.status === 202).json.run;
  await ended(next);
  const late = await owner('run', body);
  assert.deepEqual([late.status, late.json.problems?.[0]?.fix], [409, `${first} was asked again already, as ${next}.`]);
  assert.deepEqual([(await owner('begin', { ops: [op] })).status, runs()], [409, n + 1]);

  // The act first, and then the request.
  const other = await started({ mode: 'ask', text: script('by-address', over) });
  const w = (await ended(other)).again;
  const as = (await ownerPost(d, 'run_again', { run: other, cost_max_usd: w.op.cost_max_usd })).json.runs[0].run;
  await ended(as);
  assert.equal((await owner('run', w.body)).status, 409);
  // Only what a run its limit ended gives, with more than that run had.
  const v = (await ended(as)).again;
  for (const cost_max_usd of [1, undefined]) assert.equal((await owner('run', { ...v.body, cost_max_usd })).status, 422);
  assert.equal((await owner('run', { ...v.body, again: next })).status, 409);
});

test('with a passkey, the session alone starts nothing above the saved limit; asked again and go ahead, it signs', async () => {
  assert.equal((await ownerPost(d, 'setting', { project: 'demo', name: 'run.cost_max_usd', value: 1 })).status, 201);
  const dear = script('dear', [init, result(undefined, 1.02, { subtype: 'error_max_budget_usd', is_error: true })]);
  const first = await started({ mode: 'ask', text: dear });
  const v = await ended(first);
  assert.deepEqual([v.stopped_by, v.again.op], ['cost', { op: 'run_again', run: first, cost_max_usd: 3 }]);
  const plan = script('full.plan', [init, result('Trim the first clip', 1)]);
  script('full', [init, result('Made nothing.', 0.2)]);
  const waits = await started({ mode: 'agent', text: plan });
  const p = await ended(waits);
  // Without a passkey the act is the session's, as every other.
  const session = (await owner('begin', { ops: [v.again.op] })).json;
  const by = await owner('finish', { challenge: session.challenge, events: session.events });
  assert.equal(by.status, 201, by.text);
  const second = by.json.runs[0].run;
  const w = await ended(second);
  assert.deepEqual([w.limit_usd, w.thread, given('dear')], [3, v.thread, '3']);

  const key = softAuthenticator();
  const enrol = await owner('passkey/begin', {});
  assert.equal((await owner('passkey/finish', { response: key.register({ challenge: enrol.json.publicKey.challenge, origin: d.origin }) })).status, 201);
  const signed = async (op) => { const b = (await owner('begin', { ops: [op] })).json; return owner('finish', { challenge: b.challenge, events: b.events, assertion: key.assert({ challenge: b.challenge, origin: d.origin }) }); };
  for (const body of [{ mode: 'ask', project: 'demo', text: dear, cost_max_usd: 100 }, v.again.body]) {
    const no = await owner('run', body);
    assert.deepEqual([no.status, no.json.problems?.[0]?.code], [401, 'passkey-required'], no.text);
  }
  assert.equal(given('dear'), '3', 'nothing was started');
  const bare = (await owner('begin', { ops: [w.again.op] })).json;
  assert.equal((await owner('finish', { challenge: bare.challenge, events: bare.events })).status, 401);
  // At or under the saved limit the session is enough, as it is for a run that says none.
  await ended(await started({ mode: 'ask', text: dear, cost_max_usd: 1 }));
  assert.equal(given('dear'), '1');
  const again = await signed({ ...w.again.op, cost_max_usd: 4 });
  assert.equal(again.status, 201, again.text);
  await ended(again.json.runs[0].run);
  assert.equal(given('dear'), '4');
  const go = await signed({ op: 'run_go', run: waits, cost_max_usd: p.plan.paid.go_usd });
  assert.equal(go.status, 201, go.text);
  await ended(waits);
  assert.deepEqual([given('full'), p.plan.paid.go_usd], ['1', 2]);
  // Only a run its limit ended, and only with more than it had.
  assert.equal((await owner('begin', { ops: [{ op: 'run_again', run: waits }] })).status, 409);
  assert.equal((await owner('begin', { ops: [{ op: 'run_again', run: again.json.runs[0].run, cost_max_usd: 1 }] })).status, 422);
});
