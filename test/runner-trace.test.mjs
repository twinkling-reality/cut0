// Run trace linkage and timing: started/ended timestamps on every step, live in-flight running
// calls, stream-json parent_tool_use_id sub-agents, minted child lanes, and ?after= replay.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, board, boardGet, tool, bearer, waitFor, ROOT } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
let d;
let dir;
let scripts;
let asset;

const owner = (what, body) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: board(d) });
function script(name, lines) {
  fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  return `[script:${name}]`;
}
const init = () => ({ type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' });
const say = (text, uses = [], extra = {}) => ({
  type: 'assistant',
  message: { role: 'assistant', content: [...(text ? [{ type: 'text', text }] : []), ...uses.map(([id, name, input]) => ({ type: 'tool_use', id, name, input }))] },
  session_id: 's',
  ...extra,
});
const toolResult = (id, text, extra = {}) => ({
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: text }] },
  session_id: 's',
  ...extra,
});
const result = (text) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 2, total_cost_usd: 0, permission_denials: '$denials' });

async function started(body) {
  const r = await owner('run', body);
  assert.equal(r.status, 202, r.text);
  return r.json.run;
}
async function ended(run) {
  await d.runner.live.get(run)?.done;
  const v = await boardGet(d, `/api/board/runs/${run}`);
  assert.equal(v.status, 200, v.text);
  return v.json;
}

before(async () => {
  dir = tmpDir('runner-trace');
  scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts, { mode: 0o700 });
  const footage = path.join(dir, 'footage');
  await makeMedia(footage, ['tone.wav', 'clip30.mp4']);
  d = await startTestDaemon('runner-trace', {
    dataDir: path.join(dir, 'data'),
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
  });
  const r = await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage });
  assert.equal(r.status, 200, r.text);
  await waitFor(() => d.store.listAssets('demo').length === 2);
  asset = d.store.listAssets('demo').find((a) => a.type === 'video').id;
});
after(async () => { await d?.stop(); });

test('every step has ISO started <= ended, and live in-flight calls appear in running', async () => {
  const run = await started({
    mode: 'ask',
    project: 'demo',
    text: script('live-running', [
      init(),
      say('Parent asks a sub-agent to inspect.', [['p1', 'Agent', { description: 'Inspect audio' }]], { stub_defer: true }),
      say('Sub-agent lists clips first.', [['c0', 'mcp__cut0__find', { project: 'demo', type: 'asset' }]], { parent_tool_use_id: 'p1' }),
      say('Sub-agent checks the brief.', [['c1', 'mcp__cut0__brief', { project: 'demo' }]], { parent_tool_use_id: 'p1', stub_hold: true }),
    ]),
  });
  await waitFor(() => d.runner.live.get(run)?.steps === 1 && d.runner.live.get(run)?.uses.size === 2);
  try {
    const liveView = (await boardGet(d, `/api/board/runs/${run}`)).json;
    assert.equal(liveView.status, 'running');
    assert.equal(liveView.running.length, 2, JSON.stringify(liveView.running));
    const parentLive = liveView.running.find((x) => x.use_id === 'p1');
    const childLive = liveView.running.find((x) => x.use_id === 'c1');
    assert.ok(parentLive && childLive);
    assert.deepEqual([parentLive.lane, parentLive.parent_lane, parentLive.parent_use, parentLive.parent_call, parentLive.ended], [run, null, null, null, null]);
    assert.deepEqual([childLive.lane, childLive.parent_lane, childLive.parent_use, childLive.parent_call, childLive.ended], [run, run, 'p1', null, null]);
    assert.ok(Number.isFinite(Date.parse(parentLive.started)) && Number.isFinite(Date.parse(childLive.started)));
    // Completed child step c0 while parent p1 is still in flight has parent_call: null.
    const completedChild = liveView.steps.find((s) => s.use_id === 'c0');
    assert.ok(completedChild, JSON.stringify(liveView.steps));
    assert.deepEqual([completedChild.parent_lane, completedChild.parent_use, completedChild.parent_call], [run, 'p1', null]);
    // Sub-agent appears as running while in flight with its completed step count.
    assert.equal(liveView.subagents.length, 1);
    assert.deepEqual([liveView.subagents[0].id, liveView.subagents[0].status, liveView.subagents[0].ended, liveView.subagents[0].parent_call, liveView.subagents[0].steps], ['p1', 'running', null, null, 1]);
  } finally {
    if (d.runner.live.has(run)) await owner('run/stop', { run });
  }
  const doneView = await ended(run);
  assert.deepEqual(doneView.running, [], 'no in-flight calls once run ends');
  assert.ok(doneView.steps.length >= 4);
  for (const s of doneView.steps) {
    assert.equal(typeof s.started, 'string', `step ${s.id} started`);
    assert.equal(typeof s.ended, 'string', `step ${s.id} ended`);
    assert.ok(Date.parse(s.started) <= Date.parse(s.ended), `step ${s.id}: ${s.started} <= ${s.ended}`);
    assert.ok('parent_lane' in s && 'parent_call' in s);
  }
});

test('stream-json parent_tool_use_id sub-agent steps link via parent_lane, parent_call and parent_use, without mixing intents', async () => {
  const run = await started({
    mode: 'ask',
    project: 'demo',
    text: script('subagent-stream', [
      init(),
      say('Parent will delegate to a helper.', [['p1', 'Agent', { description: 'Audio helper' }]], { stub_defer: true }),
      say('Helper will list clips.', [['c1', 'mcp__cut0__find', { project: 'demo', type: 'asset' }]], { parent_tool_use_id: 'p1' }),
      say('Helper will read the clip.', [['c2', 'mcp__cut0__read', { uri: `cut0://asset/${asset}` }]], { parent_tool_use_id: 'p1' }),
      toolResult('p1', 'Helper finished.'),
      say('Parent summarises the result.', []),
      result('The clip is a steady tone.'),
    ]),
  });
  const v = await ended(run);
  assert.equal(v.status, 'done', JSON.stringify(v.steps.map((s) => [s.kind, s.tool, s.line])));
  assert.deepEqual(v.running, []);

  // Parent tool step has use_id "p1" and no parent.
  const parentStep = v.steps.find((s) => s.use_id === 'p1');
  assert.ok(parentStep, JSON.stringify(v.steps));
  assert.deepEqual([parentStep.parent_lane, parentStep.parent_call, parentStep.parent_use], [null, null, undefined]);
  assert.ok(Date.parse(parentStep.started) <= Date.parse(parentStep.ended));

  // Child tool steps and child intents link to parentStep.id via parent_call and carry parent_lane and parent_use.
  const childTool1 = v.steps.find((s) => s.use_id === 'c1');
  const childTool2 = v.steps.find((s) => s.use_id === 'c2');
  assert.ok(childTool1 && childTool2);
  for (const cs of [childTool1, childTool2]) {
    assert.equal(cs.parent_lane, run);
    assert.equal(cs.parent_call, parentStep.id);
    assert.equal(cs.parent_use, 'p1');
    assert.ok(Date.parse(cs.started) <= Date.parse(cs.ended));
  }
  // Parent and sub-agent intents stayed separate.
  const intents = v.steps.filter((s) => s.kind === 'intent');
  const parentIntent = intents.find((s) => s.args.intent === 'Parent will delegate to a helper.');
  const subIntent1 = intents.find((s) => s.args.intent === 'Helper will list clips.');
  const subIntent2 = intents.find((s) => s.args.intent === 'Helper will read the clip.');
  assert.ok(parentIntent && subIntent1 && subIntent2, JSON.stringify(intents));
  assert.deepEqual([parentIntent.parent_lane, parentIntent.parent_call], [null, null]);
  assert.deepEqual([subIntent1.parent_lane, subIntent1.parent_call, subIntent1.parent_use], [run, parentStep.id, 'p1']);
  assert.deepEqual([subIntent2.parent_lane, subIntent2.parent_call, subIntent2.parent_use], [run, parentStep.id, 'p1']);

  // subagents summarizes the stream-json sub-agent group.
  assert.equal(v.subagents.length, 1);
  const sub = v.subagents[0];
  assert.deepEqual([sub.id, sub.lane, sub.parent_lane, sub.parent_call, sub.parent_use, sub.tool, sub.name, sub.status, sub.steps], [
    'p1', run, run, parentStep.id, 'p1', 'Agent', 'Audio helper', 'done', 2,
  ]);
  assert.ok(typeof sub.started === 'string' && typeof sub.ended === 'string' && Date.parse(sub.started) <= Date.parse(sub.ended));

  // Polling with ?after= still resolves parent_call across the full run.
  const polled = (await boardGet(d, `/api/board/runs/${run}?after=${subIntent1.id}`)).json;
  const polledC1 = polled.steps.find((s) => s.use_id === 'c1');
  assert.equal(polledC1.parent_call, parentStep.id);
  assert.equal(polled.subagents.length, 1);
});

test('minted child lanes under a run link via parent_lane and parent_call, appear in steps and subagents, and replay cleanly with ?after=', async () => {
  const run = await started({
    mode: 'ask',
    project: 'demo',
    text: script('mint-parent', [init(), result('Done.')]),
  });
  const base = await ended(run);
  assert.equal(base.status, 'done');

  // Give the run lane a token with tokens scope (simulating a run authorised to mint sub-lanes)
  // and mint a child lane + a grandchild lane through POST /api/tokens so token_mint is logged.
  const runMintTok = d.store.mintToken(DAEMON, { lane: run, scopes: ['read', 'tokens'], budget: { calls_per_minute: 600 } }).token;
  const mintedChild = await request(`${d.api}/api/tokens`, {
    method: 'POST',
    body: { lane: 'sub-worker-1', scopes: ['read', 'tokens'], project: 'demo', role: 'sound', title: 'Sound check' },
    headers: bearer(runMintTok),
  });
  assert.equal(mintedChild.status, 201, mintedChild.text);
  const childTok = mintedChild.json.token;

  // Child makes two tool calls and mints a grandchild lane.
  assert.equal((await tool(d, childTok, 'find', { project: 'demo', type: 'asset' })).status, 200);
  const mintedGrand = await request(`${d.api}/api/tokens`, {
    method: 'POST',
    body: { lane: 'sub-worker-2', scopes: ['read'], project: 'demo' },
    headers: bearer(childTok),
  });
  assert.equal(mintedGrand.status, 201, mintedGrand.text);
  const grandTok = mintedGrand.json.token;
  assert.equal((await tool(d, grandTok, 'brief', { project: 'demo' })).status, 200);
  assert.equal((await tool(d, childTok, 'read', { uri: `cut0://asset/${asset}` })).status, 200);

  // While tokens are live, subagents report running with ended: null.
  const whileLive = (await boardGet(d, `/api/board/runs/${run}`)).json;
  const sub1Live = whileLive.subagents.find((x) => x.lane === 'sub-worker-1');
  assert.equal(sub1Live.status, 'running');
  assert.equal(sub1Live.ended, null);

  // Revoke child (cascades to grandchild).
  const rev = await request(`${d.api}/api/tokens/revoke`, { method: 'POST', body: { lane: 'sub-worker-1' }, headers: bearer(runMintTok) });
  assert.equal(rev.status, 200, rev.text);
  d.store.revokeTokens(DAEMON, { lane: run });

  const full = (await boardGet(d, `/api/board/runs/${run}`)).json;
  const mint1Step = full.steps.find((s) => s.lane === run && s.tool === 'token_mint' && s.args?.lane === 'sub-worker-1');
  const mint2Step = full.steps.find((s) => s.lane === 'sub-worker-1' && s.tool === 'token_mint' && s.args?.lane === 'sub-worker-2');
  assert.ok(mint1Step && mint2Step, JSON.stringify(full.steps.map((s) => [s.id, s.lane, s.tool])));

  // Child steps link to run and mint1Step; grandchild steps link to sub-worker-1 and mint2Step.
  const childSteps = full.steps.filter((s) => s.lane === 'sub-worker-1');
  const grandSteps = full.steps.filter((s) => s.lane === 'sub-worker-2');
  assert.equal(childSteps.length, 3, 'find, token_mint, read');
  assert.equal(grandSteps.length, 1, 'brief');
  for (const s of childSteps) {
    assert.equal(s.parent_lane, run);
    assert.equal(s.parent_call, mint1Step.id);
    assert.ok(Date.parse(s.started) <= Date.parse(s.ended));
  }
  for (const s of grandSteps) {
    assert.equal(s.parent_lane, 'sub-worker-1');
    assert.equal(s.parent_call, mint2Step.id);
    assert.ok(Date.parse(s.started) <= Date.parse(s.ended));
  }
  // Global calls.id ordering across parent, child, and grandchild.
  for (let i = 1; i < full.steps.length; i++) assert.ok(full.steps[i].id > full.steps[i - 1].id);

  // subagents lists both minted child lanes with status done and accurate step counts.
  const sub1 = full.subagents.find((x) => x.lane === 'sub-worker-1');
  const sub2 = full.subagents.find((x) => x.lane === 'sub-worker-2');
  assert.deepEqual([sub1.id, sub1.parent_lane, sub1.parent_call, sub1.parent_use, sub1.tool, sub1.status, sub1.steps], [
    'sub-worker-1', run, mint1Step.id, null, 'token_mint', 'done', 3,
  ]);
  assert.deepEqual([sub2.id, sub2.parent_lane, sub2.parent_call, sub2.parent_use, sub2.tool, sub2.status, sub2.steps], [
    'sub-worker-2', 'sub-worker-1', mint2Step.id, null, 'token_mint', 'done', 1,
  ]);
  assert.ok(typeof sub1.started === 'string' && typeof sub1.ended === 'string' && Date.parse(sub1.started) <= Date.parse(sub1.ended));

  // Replay with ?after= walks every step across parent + children cleanly in order with no drops or duplicates.
  const midId = mint1Step.id;
  const part1 = (await boardGet(d, `/api/board/runs/${run}?after=0`)).json;
  const part2 = (await boardGet(d, `/api/board/runs/${run}?after=${midId}`)).json;
  const expectedAfter = part1.steps.filter((s) => s.id > midId);
  assert.deepEqual(part2.steps.map((s) => s.id), expectedAfter.map((s) => s.id));
  assert.equal(part2.next, part1.next);
  // Step-by-step replay from after=midId to the end.
  const replayed = [];
  let cursor = midId;
  for (const target of expectedAfter) {
    const chunk = (await boardGet(d, `/api/board/runs/${run}?after=${cursor}`)).json;
    if (chunk.steps.length) {
      replayed.push(...chunk.steps.map((s) => s.id));
      cursor = chunk.next;
    }
    if (cursor >= target.id) break;
  }
  assert.deepEqual(replayed, expectedAfter.map((s) => s.id));
});

test('run view steps expose craft concept id and exact rational film_range, and /api/board/concepts serves concepts', async () => {
  const concepts = await boardGet(d, '/api/board/concepts');
  assert.equal(concepts.status, 200, concepts.text);
  assert.ok(Array.isArray(concepts.json.concepts) && concepts.json.concepts.some((c) => c.id === 'j-cut') && concepts.json.concepts.some((c) => c.id === 'l-cut') && concepts.json.concepts.some((c) => c.id === 'match-cut'));

  // Run an agent make phase that proposes a step with technique + film_range, a concept_link, and exports J-cut and L-cut versions.
  script('craft.plan', [init(), result('Plan: make two split-edit cuts.\nVersions: 2')]);
  const text = script('craft', [
    init(),
    say('', [['u_step', 'mcp__cut0__propose', { project: 'demo', steps: [{ do: 'cut on motion', why: 'smooth flow', check: 'motion matches', technique: 'match-cut', film_range: { in: '1/2', out: '5/2' } }] }]]),
    say('', [['u_link', 'mcp__cut0__propose', { project: 'demo', links: [{ from: `cut0://range/${asset}/1-3`, to: 'sound-bridge', relation: 'example' }] }]]),
    say('', [['u_jcut', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'jcut-cut', ranges: [{ asset, in: 0, out: 1 }, { asset, in: 2, out: 3, audioStart: 1.5, audioDuration: 1.5 }] }]]),
    say('', [['u_lcut', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'lcut-cut', ranges: [{ asset, in: 0, out: 1, audioStart: 0, audioDuration: 1.5 }, { asset, in: 2, out: 3 }] }]]),
    result('Two split-edit cuts ready.\nA: J-cut\nDirection A: Lead voice over picture\nWhy A: Pulls viewer ahead.\nB: L-cut\nDirection B: Carry sound past cut\nWhy B: Softens the turn.'),
  ]);
  const run = await started({ mode: 'agent', project: 'demo', text });
  assert.equal((await ended(run)).status, 'planned');
  const go = await owner('run/go', { run });
  assert.equal(go.status, 202, go.text);
  assert.equal((await ended(run)).status, 'choose');

  const view = (await boardGet(d, `/api/board/runs/${run}`)).json;
  const byUse = (u) => view.steps.find((s) => s.use_id === u);
  assert.equal(byUse('u_step').concept, 'match-cut');
  assert.deepEqual(byUse('u_step').film_range, { in: '1/2', out: '5/2', in_s: 0.5, out_s: 2.5 });
  assert.equal(byUse('u_link').concept, 'sound-bridge');
  assert.deepEqual(byUse('u_link').film_range, { in: '1', out: '3', in_s: 1, out_s: 3 });
  assert.equal(byUse('u_jcut').concept, 'j-cut');
  assert.deepEqual(byUse('u_jcut').film_range, { in: '1', out: '2', in_s: 1, out_s: 2 });
  assert.equal(byUse('u_lcut').concept, 'l-cut');
  assert.deepEqual(byUse('u_lcut').film_range, { in: '0', out: '1', in_s: 0, out_s: 1 });
  // Every step carries concept and film_range keys (null when none applies).
  assert.ok(view.steps.every((s) => Object.hasOwn(s, 'concept') && Object.hasOwn(s, 'film_range')));
  assert.equal(view.steps.find((s) => s.kind === 'start').concept, null);
  assert.equal(view.steps.find((s) => s.kind === 'start').film_range, null);

  // Malformed clip offset/duration or export duration in a stored export never crashes stepCraft.
  const badExp = d.store.recordExport(DAEMON, 'demo', {
    name: 'bad-tv',
    file: '/synthetic/bad-tv.fcpxml',
    sha256: 'b'.repeat(64),
    info: {
      clips: [{ frames: 24, offset: 'not-a-tv', duration: '1/0s', audio: { lead: 12, frames: 36 } }],
      duration: 'also-bad',
    },
  });
  const badCallId = d.store.activity.external({
    key: `${run}:badtv:1`, time: new Date().toISOString(), lane: run, via: 'runner', tool: 'export_fcpxml', project: 'demo',
    args: { project: 'demo', name: 'bad-tv' },
    result: { line: 'Exported bad-tv', run, use_id: 'u_badtv' },
    status: 201, refusal: null, ms: 0, model: null, client: null, cls: 'D',
  });
  d.store.db.prepare("INSERT INTO call_records (call, record, kind, change) VALUES (?, ?, 'export', 'created')").run(badCallId, badExp.ref);
  const badView = await boardGet(d, `/api/board/runs/${run}`);
  assert.equal(badView.status, 200, badView.text);
  const badStep = badView.json.steps.find((s) => s.use_id === 'u_badtv');
  assert.ok(badStep);
  assert.equal(badStep.concept, 'j-cut');
  assert.equal(badStep.film_range, null);
});
