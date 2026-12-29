// The runner's fixed rules, without a daemon: how stream-json events become steps, the flags and
// prompt each phase gets, how the agent's last message is read, and the plain lines of run steps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stepsOf, agentArgs, promptFor, parseReply, planOf, titleOf, providerOf, SYSTEM, resolvePhaseModel } from '../src/runner.mjs';
import { lineFor } from '../src/activity-lines.mjs';
import { validateSetting } from '../src/records.mjs';
import { tmpDir } from './helpers.mjs';

const A = 'a0123456789abcdef';

test('stream-json events become steps; anything unknown gives none', () => {
  assert.deepEqual(stepsOf({ type: 'system', subtype: 'init', model: 'm', tools: ['mcp__cut0__find', 7], mcp_servers: [{ name: 'cut0', status: 'connected' }], permissionMode: 'dontAsk', claude_code_version: '2.1.346', served_by_anthropic: true, apiKeySource: 'none' }), [
    { kind: 'init', model: 'm', tools: ['mcp__cut0__find'], mcp: [{ name: 'cut0', status: 'connected' }], permission: 'dontAsk', version: '2.1.346', served: true, keySource: 'none' },
  ]);
  assert.equal(stepsOf({ type: 'system', subtype: 'init' })[0].served, null, 'no word on the provider is no word');
  assert.deepEqual(stepsOf({ type: 'assistant', message: { content: [{ type: 'text', text: 'I will look.' }, { type: 'tool_use', id: 't1', name: 'mcp__cut0__read', input: { uri: 'x' } }, { type: 'thinking', thinking: 'no' }] } }), [
    { kind: 'text', text: 'I will look.' }, { kind: 'tool_use', id: 't1', name: 'mcp__cut0__read', input: { uri: 'x' } },
  ]);
  assert.deepEqual(stepsOf({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: [{ type: 'text', text: 'denied' }] }] } }), [
    { kind: 'tool_result', id: 't1', error: true, text: 'denied' },
  ]);
  // Sub-agent events carry parent_tool_use_id on text, tool_use and tool_result items.
  assert.deepEqual(stepsOf({ type: 'assistant', parent_tool_use_id: 'p1', message: { content: [{ type: 'text', text: 'Sub.' }, { type: 'tool_use', id: 'c1', name: 'mcp__cut0__find', input: {} }] } }), [
    { kind: 'text', text: 'Sub.', parent_tool_use_id: 'p1' },
    { kind: 'tool_use', id: 'c1', name: 'mcp__cut0__find', input: {}, parent_tool_use_id: 'p1' },
  ]);
  assert.deepEqual(stepsOf({ type: 'user', parent_tool_use_id: 'p1', message: { content: [{ type: 'tool_result', tool_use_id: 'c1', is_error: false, content: 'ok' }] } }), [
    { kind: 'tool_result', id: 'c1', error: false, text: 'ok', parent_tool_use_id: 'p1' },
  ]);
  const r = stepsOf({ type: 'result', subtype: 'error_max_turns', is_error: true, result: 'x', total_cost_usd: 0.5, num_turns: 9, duration_ms: 10, permission_denials: [{}, {}] })[0];
  assert.deepEqual([r.ok, r.subtype, r.cost, r.turns, r.denials], [false, 'error_max_turns', 0.5, 9, 2]);
  for (const e of [null, 'x', {}, { type: 'stream_event' }, { type: 'assistant' }, { type: 'user', message: { content: 'typed' } }]) assert.deepEqual(stepsOf(e), []);
});

test('each phase gets its own tools and prompt; the request and plan go on stdin', () => {
  const at = (args, f) => args[args.indexOf(f) + 1];
  const ask = agentArgs({ mode: 'ask', config: '/c' });
  assert.equal(at(ask, '--allowedTools'), 'mcp__cut0__find,mcp__cut0__read,mcp__cut0__brief');
  assert.equal(at(ask, '--system-prompt'), SYSTEM.ask);
  const plan = agentArgs({ mode: 'agent', phase: 'plan', config: '/c' });
  assert.equal(at(plan, '--allowedTools'), 'mcp__cut0__find,mcp__cut0__read,mcp__cut0__brief');
  assert.equal(at(plan, '--system-prompt'), SYSTEM.plan);
  const make = agentArgs({ mode: 'agent', config: '/c', model: 'sonnet', maxBudgetUsd: 1 });
  assert.equal(at(make, '--allowedTools'), 'mcp__cut0__find,mcp__cut0__read,mcp__cut0__brief,mcp__cut0__propose,mcp__cut0__export_fcpxml');
  assert.deepEqual([at(make, '--tools'), at(make, '--model'), at(make, '--max-budget-usd')], ['', 'sonnet', '1']);
  for (const s of Object.values(SYSTEM)) assert.match(s, /Do not suggest anything the owner did not ask for\./);
  assert.equal(promptFor({ mode: 'ask', project: 'demo', text: 'Why?' }), 'Mode: Ask\nProject: demo\nRequest:\nWhy?');
  assert.equal(promptFor({ mode: 'agent', phase: 'plan', project: 'demo', text: 'Shorter.', plan: 'ignored' }), 'Mode: Agent\nPhase: plan\nProject: demo\nRequest:\nShorter.');
  assert.equal(promptFor({ mode: 'agent', phase: 'make', project: 'demo', range: `cut0://asset/${A}`, text: 'Shorter.', plan: 'Trim clip 1.' }),
    `Mode: Agent\nPhase: make\nProject: demo\nRange: cut0://asset/${A}\nRequest:\nShorter.\n\nPlan the owner agreed to:\nTrim clip 1.`);
  assert.equal(promptFor({ mode: 'ask', project: 'demo', work: { thread: 'th12' }, text: 'How?' }), 'Mode: Ask\nProject: demo\nThread: th12\nRequest:\nHow?');
});

test('per-phase model routing and prompt context budgeting keep costs bounded', () => {
  assert.equal(resolvePhaseModel({}, { phase: 'ask', fallback: 'sonnet' }), 'sonnet');
  assert.equal(resolvePhaseModel({ 'run.model_routing': 'tiered' }, { phase: 'ask' }), 'haiku');
  assert.equal(resolvePhaseModel({ 'run.model_routing': 'tiered' }, { phase: 'plan' }), 'haiku');
  assert.equal(resolvePhaseModel({ 'run.model_routing': 'tiered' }, { phase: 'make' }), 'sonnet');
  assert.equal(resolvePhaseModel({ 'run.model_routing': 'tiered', 'run.model_make': 'opus' }, { phase: 'make' }), 'opus');
  assert.equal(resolvePhaseModel({ 'run.model_routing': 'tiered', 'run.model_ask': 'haiku' }, { phase: 'ask', explicit: 'opus' }), 'opus');
  const history = Array.from({ length: 12 }, (_, i) => ({
    run: `run-${i + 1}`,
    request: `Question ${i + 1} ${'word '.repeat(90)}`,
    reply_line: `Answer ${i + 1} ${'note '.repeat(80)}`,
    why: `Evidence ${i + 1} ${'fact '.repeat(60)}`,
  }));
  const p = promptFor({ mode: 'ask', project: 'demo', text: 'Latest?', askThread: 'ask-1', history });
  assert.ok(p.includes('Turn 12 (run-12):'), 'keeps most recent turn');
  assert.ok(!p.includes('Turn 1 (run-1):'), 'drops oldest turns past budget');
  assert.ok(p.length < 7500, `history prompt stays tight (${p.length} chars)`);
  const notes = Array.from({ length: 20 }, (_, i) => ({ id: `t${i + 1}`, text: `Note ${i + 1} ${'n'.repeat(300)}` }));
  const np = promptFor({ mode: 'agent', phase: 'plan', project: 'demo', text: 'Tighten', openNotes: notes });
  assert.ok(np.includes('more open notes: read cut0://notes/demo'));
  assert.ok(np.length < 3200, `open notes stay bounded (${np.length} chars)`);
});

test('the last message is read by fixed rules: the reply line, its reason, a clip, two versions', () => {
  assert.deepEqual(parseReply('**Slip on clip 3, 4 frames later.**\nWhy: the cut lands on the beat.\nMore words.'), {
    line: 'Slip on clip 3, 4 frames later.', direction: null, why: 'the cut lands on the beat.', clip: null, options: [], rest: ['More words.'],
  });
  const singleDir = parseReply('Slip on clip 3.\nDirection: one two three four five six seven eight nine ten\nWhy: lands on beat.');
  assert.equal(singleDir.direction, 'one two three four five six seven eight');
  const two = parseReply('Made two versions.\nA: "J-cut"\nB: hard cut\nDirection A: Voice enters before picture cuts\nDirection B: Picture and voice cut together cleanly on the exact beat\nWhy A: the voice leads in.\nWhy B: it lands on the clap.');
  assert.deepEqual(two.options, [
    { key: 'A', label: 'J-cut', direction: 'Voice enters before picture cuts', why: 'the voice leads in.' },
    { key: 'B', label: 'hard cut', direction: 'Picture and voice cut together cleanly on the', why: 'it lands on the clap.' },
  ]);
  assert.deepEqual(parseReply('One version.\nA: only one').options, [], 'one label is no choice');
  assert.equal(parseReply(`Quiet at 2 s.\nClip: cut0://range/${A}/2-4`).clip, `cut0://range/${A}/2-4`);
  assert.equal(parseReply('').line, null);
  assert.deepEqual(planOf('1. Trim clip 2 by 12 frames.\n\n- Move clip 3 first.\n- And more.'), ['Trim clip 2 by 12 frames.', 'Move clip 3 first.']);
  const long = planOf(`${'Trim the start of clip 1 by two seconds '.repeat(10)}\nWhich clip opens the film?`);
  assert.ok(long[0].length <= 300 && long[0].endsWith(' ...'), long[0]);
  assert.equal(long[1], 'Which clip opens the film?');
  assert.equal(titleOf('  Make the opening shorter.  Then the end. '), 'Make the opening shorter');
  assert.equal(titleOf('word '.repeat(40)).length <= 60, true);
  assert.equal(titleOf(''), null);
});

test('run steps have plain lines from their arguments alone', () => {
  const cases = [
    [['run_start', { mode: 'agent', project: 'demo', range: `cut0://range/${A}/48000/48000-3` }], 'Started an Agent run on a stretch of a clip'],
    [['run_start', { mode: 'ask', project: 'demo', range: `cut0://asset/${A}` }], 'Started an Ask run on a clip'],
    [['run_ready', { phase: 'make', tools: ['find', 'read'], connected: true }], 'Connected to cut0 to make the change'],
    [['run_ready', { connected: false }], 'Could not connect to cut0'],
    [['run_ready', {}], 'Started the agent'],
    [['run_intent', { intent: 'I will look at the brief.' }], 'Stated its intent'],
    [['run_plan', { plan: ['a', 'b'] }], 'Planned the change, for the owner to agree to'],
    [['run_go', { changed: false }], 'The owner agreed to the plan'],
    [['run_go', { changed: true }], 'The owner changed the plan and started the change'],
    [['run_answer', { mode: 'ask', answer: 'It is quiet.', clip: `cut0://range/${A}/0-2` }], 'Answered with a stretch of a clip'],
    [['run_answer', { mode: 'agent', answer: 'Slip on clip 3.' }], 'Reported the change'],
    [['run_pick', { version: 'x6', label: 'J-cut' }], 'The owner picked a version ("J-cut")'],
    [['run_end', { mode: 'agent', status: 'done', version: 'x5', steps: 5 }], 'Finished with a new version'],
    [['run_end', { mode: 'agent', status: 'choose', options: [{ version: 'x5' }, { version: 'x6' }], steps: 2 }], 'Finished with two versions to choose from'],
    [['run_end', { mode: 'agent', phase: 'plan', status: 'incomplete', steps: 0 }], 'Finished without a plan'],
    [['run_end', { mode: 'agent', status: 'declined', steps: 1 }], 'Declined by the owner: the plan did not run'],
    [['run_end', { mode: 'ask', status: 'timeout', limit_s: 300, steps: 2 }], 'Stopped at the time limit. Its cost is not known'],
    [['run_end', { mode: 'ask', status: 'stopped', cost_usd: 0.2, steps: 2 }], 'Stopped by the owner'],
    [['run_end', { mode: 'ask', status: 'failed', reason: 'exit', exit: 3, steps: 0 }], 'Failed: the agent exited with code 3'],
    [['run_pick', { version: 'x6', label: 'J-cut', guide: 'g4' }], 'The owner picked a version ("J-cut"); with a guide to make it in Final Cut Pro'],
    [['run_pick', { version: 'x6', label: 'J-cut', guides_not_made: 1 }], 'The owner picked a version ("J-cut"); cut0 could not make its Final Cut Pro guide'],
    [['run_end', { mode: 'agent', status: 'done', version: 'x5', steps: 5, guide: 'g2' }], 'Finished with a new version; with a guide to make it in Final Cut Pro'],
    [['run_end', { mode: 'agent', status: 'done', version: 'x5', steps: 5, guides_not_made: 1 }], 'Finished with a new version; cut0 could not make its Final Cut Pro guide'],
    [['run_capped', { kept: 500 }], 'Kept the first steps of this phase; the rest are only counted'],
    [['run_end', { mode: 'ask', status: 'failed', reason: 'something new' }], 'Failed: the agent reported an error'],
    [['run_end', { status: 'odd' }], 'Ended'],
  ];
  for (const [[tool, args], want] of cases) assert.equal(lineFor(tool, args), want, `${tool} ${JSON.stringify(args)}`);
  // A line never quotes the agent's own words, nor counts them.
  assert.ok(!lineFor('run_intent', { intent: 'secret plan words' }).includes('secret'));
});

test('where a run\'s model calls would go: managed settings, then the environment, then Anthropic; a host, never a key', () => {
  const none = path.join(tmpDir('provider'), 'none.json');
  assert.deepEqual(providerOf({}, none), { host: 'api.anthropic.com', via: 'default', source: 'default', anthropic: true });
  const routed = providerOf({ ANTHROPIC_BASE_URL: 'https://user:pw-0000@router.example.test:8443/v1?key=k-0000' }, none);
  assert.deepEqual(routed, { host: 'router.example.test:8443', via: 'base_url', source: 'environment', anthropic: false });
  assert.ok(!JSON.stringify(routed).includes('pw-0000') && !JSON.stringify(routed).includes('k-0000'));
  assert.equal(providerOf({ ANTHROPIC_BASE_URL: 'https://api.anthropic.com' }, none).anthropic, true);
  assert.equal(providerOf({ ANTHROPIC_BASE_URL: 'https://api.anthropic.com.example.test' }, none).anthropic, false);
  assert.deepEqual(providerOf({ CLAUDE_CODE_USE_BEDROCK: '1' }, none), { host: null, via: 'bedrock', source: 'environment', anthropic: false });
  assert.equal(providerOf({ CLAUDE_CODE_USE_VERTEX: '0' }, none).via, 'default');
  assert.equal(providerOf({ ANTHROPIC_BASE_URL: 'not a url' }, none).host, null);
  const managed = path.join(path.dirname(none), 'managed.json');
  fs.writeFileSync(managed, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://gateway.example.test' } }));
  assert.deepEqual(providerOf({ ANTHROPIC_BASE_URL: 'https://api.anthropic.com' }, managed), { host: 'gateway.example.test', via: 'base_url', source: 'managed settings', anthropic: false });
  fs.writeFileSync(managed, '{ not json');
  assert.equal(providerOf({}, managed).source, 'default');
});

test('run.provider is an owner setting of two values', () => {
  assert.deepEqual(validateSetting({ name: 'run.provider', value: 'anthropic' }), { name: 'run.provider', value: 'anthropic' });
  assert.deepEqual(validateSetting({ name: 'run.provider', value: 'any' }), { name: 'run.provider', value: 'any' });
  assert.throws(() => validateSetting({ name: 'run.provider', value: 'other' }), /run.provider is "anthropic" or "any"/);
  assert.throws(() => validateSetting({ name: 'run.provider', value: true }), /run.provider is/);
  assert.deepEqual(validateSetting({ name: 'share.speech', value: false }), { name: 'share.speech', value: false });
  assert.equal(lineFor('run_end', { mode: 'ask', status: 'failed', reason: 'provider', steps: 0 }), 'Failed: the agent would not use Anthropic, and run.provider is anthropic');
});
