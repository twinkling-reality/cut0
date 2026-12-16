// Once the owner has a passkey, a run's yes and pick are owner writes like any other: signed with
// the passkey through begin and finish, and refused with the session alone. Starting a run stays
// a session action. A daemon of its own, since a passkey once enrolled stays.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, board, tool, waitFor, ROOT } from './helpers.mjs';
import { softAuthenticator } from './soft-authenticator.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
let d;
let scripts;
let asset;
let auth;
let userId;

const post = (p, body) => request(`http://127.0.0.1:${d.port}${p}`, { method: 'POST', body, headers: board(d) });
const view = async (run) => {
  await d.runner.live.get(run)?.done;
  return (await request(`http://127.0.0.1:${d.port}/api/board/runs/${run}`, { headers: board(d) })).json;
};
function script(name, lines) {
  fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  return `[script:${name.replace(/\.plan$/, '')}]`;
}
const init = { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' };
const result = (text) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials' });
const exportUse = (id, name, a, b) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `I will export ${name}.` }, { type: 'tool_use', id, name: 'mcp__cut0__export_fcpxml', input: { project: 'demo', name, ranges: [{ asset, in: a, out: b }] } }] } });
// One owner action signed with the passkey: begin, sign its challenge, finish.
async function signed(ops) {
  const begin = await post('/api/owner/begin', { ops });
  assert.equal(begin.status, 200, begin.text);
  assert.equal(begin.json.sign, 'passkey');
  const assertion = auth.assert({ challenge: begin.json.publicKey.challenge, origin: d.origin, userHandle: userId });
  return post('/api/owner/finish', { challenge: begin.json.challenge, events: begin.json.events, assertion });
}
async function planned(text) {
  const r = await post('/api/owner/run', { mode: 'agent', project: 'demo', text });
  assert.equal(r.status, 202, r.text);
  const v = await view(r.json.run);
  assert.equal(v.status, 'planned');
  return r.json.run;
}
const decision = (id) => {
  const row = d.store.db.prepare('SELECT kind, ref, payload FROM events WHERE id = ?').get(id);
  return { kind: row.kind, ref: row.ref, ...JSON.parse(row.payload) };
};

before(async () => {
  const dir = tmpDir('runner-passkey');
  scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts, { mode: 0o700 });
  const footage = path.join(dir, 'footage');
  await makeMedia(footage, ['tone.wav']);
  d = await startTestDaemon('runner-passkey', { dataDir: path.join(dir, 'data'), agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } } });
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
  await waitFor(() => d.store.listAssets('demo').length === 1);
  asset = d.store.listAssets('demo')[0].id;
  // Without a passkey, the yes is an owner event signed with the session.
  script('early.plan', [init, result('Trim clip 1 to 1 s.')]);
  const early = await planned(script('early', [init, result('I cannot make that change from what cut0 holds.')]));
  const go = await post('/api/owner/run/go', { run: early });
  assert.equal(go.status, 202, go.text);
  await view(early);
  const goRow = (await view(early)).steps.find((s) => s.kind === 'go');
  assert.equal(goRow.args.signed, 'session');
  assert.deepEqual([decision(goRow.args.event).kind, decision(goRow.args.event).action, decision(goRow.args.event).owner.proof.type], ['run_decision', 'go', 'session']);
  // Then the owner enrols a passkey.
  auth = softAuthenticator();
  const begin = await post('/api/owner/passkey/begin', {});
  assert.equal(begin.status, 200, begin.text);
  userId = begin.json.publicKey.user.id;
  const finish = await post('/api/owner/passkey/finish', { response: auth.register({ challenge: begin.json.publicKey.challenge, origin: d.origin }) });
  assert.equal(finish.status, 201, finish.text);
});
after(async () => { await d?.stop(); });

test('once a passkey is enrolled, a run starts with the session, but its yes needs the passkey', async () => {
  script('gated.plan', [init, result('Trim clip 1 to 1 s.')]);
  const run = await planned(script('gated', [init, exportUse('e1', 'shorter', 0, 1), result('Trimmed clip 1 to 1 s.\nWhy: asked for.')]));
  const bare = await post('/api/owner/run/go', { run });
  assert.equal(bare.status, 401, bare.text);
  assert.equal(bare.json.problems[0].code, 'passkey-required');
  assert.match(bare.json.problems[0].fix, /"op": "run_go"/);
  assert.equal((await view(run)).status, 'planned', 'nothing started');
  const r = await signed([{ op: 'run_go', run, plan: 'Trim clip 1 to its first second.' }]);
  assert.equal(r.status, 201, r.text);
  assert.deepEqual([r.json.runs[0].run, r.json.runs[0].status, r.json.runs[0].changed], [run, 'running', true]);
  const v = await view(run);
  assert.equal(v.status, 'done', JSON.stringify(v.steps.map((s) => s.line)));
  const go = v.steps.find((s) => s.kind === 'go');
  assert.deepEqual([go.args.signed, go.args.event, go.line], ['passkey', r.json.id, 'The owner changed the plan and started the change']);
  const ev = decision(r.json.id);
  assert.deepEqual([ev.kind, ev.ref, ev.action, ev.plan, ev.owner.proof.type], ['run_decision', run, 'go', 'Trim clip 1 to its first second.', 'passkey']);
  // A second yes to the same run is refused at begin.
  const again = await post('/api/owner/begin', { ops: [{ op: 'run_go', run }] });
  assert.equal(again.status, 409, again.text);
});

test('the pick of two versions needs the passkey too, and gives the reason once signed', async () => {
  script('pair.plan', [init, result('Cut clip 1 at 1 s.\nJ-cut or hard cut.\nVersions: 2')]);
  const run = await planned(script('pair', [
    init, exportUse('p1', 'J-cut', 0, 1), exportUse('p2', 'hard cut', 1, 2),
    result('Made two versions.\nA: J-cut\nB: hard cut\nWhy A: the sound leads in.\nWhy B: it lands on the change.'),
  ]));
  assert.equal((await signed([{ op: 'run_go', run }])).status, 201);
  const v = await view(run);
  assert.equal(v.status, 'choose', JSON.stringify(v.steps.map((s) => s.line)));
  const b = v.options[1].version;
  const bare = await post('/api/owner/run/pick', { run, version: b });
  assert.deepEqual([bare.status, bare.json.problems[0].code], [401, 'passkey-required']);
  assert.equal((await view(run)).status, 'choose');
  const r = await signed([{ op: 'run_pick', run, version: b }]);
  assert.equal(r.status, 201, r.text);
  assert.deepEqual([r.json.runs[0].version, r.json.runs[0].why], [b, 'it lands on the change.']);
  const after = await view(run);
  assert.deepEqual([after.status, after.version, after.steps.at(-1).args.signed], ['done', b, 'passkey']);
  assert.match(r.json.runs[0].guide, /^g\d+$/, 'a signed pick makes the guide too');
  assert.equal(after.steps.at(-1).args.guide, r.json.runs[0].guide);
  assert.equal(decision(r.json.id).action, 'pick');
});

test('declining a waiting plan needs the passkey and writes run_decision, while stopping a live run stays a session action', async () => {
  script('decline-me.plan', [init, result('Trim clip 1 to 1 s.')]);
  const run = await planned(script('decline-me', [init, result('Unused.')]));
  const bareStop = await post('/api/owner/run/stop', { run });
  assert.deepEqual([bareStop.status, bareStop.json.problems[0].code], [401, 'passkey-required']);
  assert.match(bareStop.json.problems[0].fix, /"op": "run_decline"/);
  const bareDecline = await post('/api/owner/run/decline', { run });
  assert.deepEqual([bareDecline.status, bareDecline.json.problems[0].code], [401, 'passkey-required']);
  assert.equal((await view(run)).status, 'planned', 'plan still waiting after refused session decline');

  const r = await signed([{ op: 'run_decline', run }]);
  assert.equal(r.status, 201, r.text);
  assert.deepEqual([r.json.runs[0].run, r.json.runs[0].status], [run, 'declined']);
  const after = await view(run);
  assert.equal(after.status, 'declined');
  assert.deepEqual([after.steps.at(-1).args.by, after.steps.at(-1).args.event, after.steps.at(-1).args.signed], ['owner', r.json.id, 'passkey']);
  const ev = decision(r.json.id);
  assert.deepEqual([ev.kind, ev.ref, ev.action, ev.owner.proof.type], ['run_decision', run, 'decline', 'passkey']);

  // Stopping a live run stays a session action even with a passkey enrolled.
  const liveRun = await post('/api/owner/run', { mode: 'ask', project: 'demo', text: script('live-stop', [init, { stub: 'hang' }]) });
  assert.equal(liveRun.status, 202, liveRun.text);
  const stopped = await post('/api/owner/run/stop', { run: liveRun.json.run });
  assert.deepEqual([stopped.status, stopped.json.status], [200, 'stopped']);
});
