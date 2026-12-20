import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { tmpDir, startTestDaemon, makeMedia, request, board, boardGet, ownerPost, bearer, tool, waitFor, ROOT } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { laneOf } from '../src/claude-code/connector.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');

test('followed session title, eager meta hydration, active_s, and per-lane usage', async () => {
  const root = tmpDir('sec2-cc-root');
  const folder = '-synthetic-sec2-film';
  fs.mkdirSync(path.join(root, folder), { recursive: true });
  const s = '22222222-0000-4000-8000-000000000022';
  const subId = 'sub1234567890abc';
  const subDir = path.join(root, folder, s, 'subagents');
  fs.mkdirSync(subDir, { recursive: true });

  const t0 = Date.now() - 60000;
  const iso = (offMs) => new Date(t0 + offMs).toISOString();
  const base = (extra = {}) => ({ sessionId: s, version: '9.9.9-test', cwd: '/srv/synthetic', userType: 'external', isSidechain: false, uuid: crypto.randomUUID(), ...extra });
  const fakeSecret = ['sk', 'ant', 'api03', 'TESTSECRETKEY000000000000000'].join('-');
  const fakePath = path.join(os.homedir(), 'Projects', 'secret.mov');
  const lines = [
    { ...base(), type: 'user', timestamp: iso(0), message: { role: 'user', content: `Review opening pacing with ${fakePath} and ${fakeSecret}` } },
    {
      ...base(), type: 'assistant', timestamp: iso(1000), costUSD: 0.012,
      message: {
        id: 'msg_main_1', role: 'assistant', model: 'claude-test',
        usage: { input_tokens: 1200, output_tokens: 250, cache_read_input_tokens: 400 },
        content: [{ type: 'tool_use', id: 'tu_m1', name: 'Bash', input: { command: 'echo check' } }],
      },
    },
    // Streaming duplicate chunk with same message id and updated output_tokens must not double-count input_tokens.
    {
      ...base(), type: 'assistant', timestamp: iso(1500), costUSD: 0.015,
      message: {
        id: 'msg_main_1', role: 'assistant', model: 'claude-test',
        usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 400 },
        content: [],
      },
    },
    { ...base(), type: 'user', timestamp: iso(3000), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_m1', content: 'ok' }] } },
    // Call 2 after 10 s gap (counts toward active_s <= 5 min).
    {
      ...base(), type: 'assistant', timestamp: iso(13000), costUSD: 0.005,
      message: {
        id: 'msg_main_2', role: 'assistant', model: 'claude-test',
        usage: { input_tokens: 800, output_tokens: 100, cache_read_input_tokens: 600 },
        content: [{ type: 'tool_use', id: 'tu_m2', name: 'Read', input: { file_path: 'src/story.mjs' } }],
      },
    },
    { ...base(), type: 'user', timestamp: iso(14000), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_m2', content: 'data' }] } },
  ];
  const mainFile = path.join(root, folder, `${s}.jsonl`);
  fs.writeFileSync(mainFile, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));

  const side = { isSidechain: true, agentId: subId };
  const subLines = [
    {
      ...base(side), type: 'assistant', timestamp: iso(4000), costUSD: 0.004,
      message: {
        id: 'msg_sub_1', role: 'assistant', model: 'claude-test',
        usage: { input_tokens: 500, output_tokens: 120, cache_read_input_tokens: 100 },
        content: [{ type: 'tool_use', id: 'tu_s1', name: 'Glob', input: { pattern: '*.mjs' } }],
      },
    },
    { ...base(side), type: 'user', timestamp: iso(6000), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_s1', content: 'a.mjs' }] } },
  ];
  fs.writeFileSync(path.join(subDir, `agent-${subId}.jsonl`), subLines.map((l) => `${JSON.stringify(l)}\n`).join(''));

  const d = await startTestDaemon('sec2-cc-d', { claudeProjects: root, claudeCode: false });
  try {
    d.store.createProject(DAEMON, { id: 'reel' });
    assert.equal((await ownerPost(d, 'connector', { source: 'claude-code', folder, on: true, project: 'reel' })).status, 201);
    d.claudeCode.tick();

    // Write subagent meta.json AFTER tick (simulating first minute before next tick): session read hydrates it eagerly!
    fs.writeFileSync(path.join(subDir, `agent-${subId}.meta.json`), JSON.stringify({
      agentType: 'Explorer', description: 'Inspect opening pacing', finished: true,
    }));

    const r1 = await boardGet(d, `/api/board/claude-code/session?session=${s}`);
    assert.equal(r1.status, 200, r1.text);
    const [mainLane, subLane] = r1.json.lanes;
    assert.ok(mainLane.title && mainLane.title.includes('Review opening pacing'), mainLane.title);
    assert.ok(!mainLane.title.includes('TESTSECRETKEY'), 'secret must be redacted from title');
    assert.ok(!mainLane.title.includes(os.homedir()), 'path must be redacted from title');
    assert.equal(r1.json.title, mainLane.title);

    // Subagent meta hydrated eagerly without needing another tick!
    assert.equal(subLane.title, 'Inspect opening pacing');
    assert.equal(subLane.type, 'Explorer');
    assert.equal(subLane.finished, true);

    // active_s and per-lane usage.
    assert.ok(mainLane.active_s >= 12.5 && mainLane.active_s <= 13.5, `expected ~13 s active_s, got ${mainLane.active_s}`);
    assert.equal(subLane.active_s, 2);
    assert.deepEqual(mainLane.usage, { input_tokens: 2000, output_tokens: 400, cache_read_tokens: 1000, cost_usd: 0.02 });
    assert.deepEqual(subLane.usage, { input_tokens: 500, output_tokens: 120, cache_read_tokens: 100, cost_usd: 0.004 });

    // Explicit Claude Code custom-title / summary overrides first-prompt summary.
    fs.appendFileSync(mainFile, `${JSON.stringify({ type: 'custom-title', sessionId: s, customTitle: 'Trip Cut Polish' })}\n`);
    d.claudeCode.tick();
    const r2 = await boardGet(d, `/api/board/claude-code/session?session=${s}`);
    assert.equal(r2.json.lanes[0].title, 'Trip Cut Polish');
    assert.equal(r2.json.title, 'Trip Cut Polish');
  } finally {
    await d.stop();
  }
});

test('askers and times on decisions and held versions, plain line on every activity row, and steps[].concept', async () => {
  const dir = tmpDir('sec2-story-act');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4']);
  const idA = (await contentId(media['clip30.mp4'])).id;

  const d = await startTestDaemon('sec2-story-d');
  try {
    d.store.createProject(DAEMON, { id: 'reel' });
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'reel', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 6, rate: '30' } });
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Intro' })).status, 201);
    const scIntro = (await boardGet(d, '/api/board/story?project=reel')).json.film.children[0].id;

    const mintRes = await request(`${d.api}/api/tokens`, {
      method: 'POST', headers: bearer(d.leadToken),
      body: { lane: 'lane-editor', scopes: ['read', 'propose'], role: 'Pacing' },
    });
    assert.equal(mintRes.status, 201, mintRes.text);
    const lane = mintRes.json.token;
    const p1 = await tool(d, lane, 'propose', {
      project: 'reel',
      decisions: [{
        scene: scIntro, choice: 'opening.hook', question: 'Start cold or with title?',
        options: [{ id: 'cold', label: 'Cold open', note: 'Immediate energy' }, { id: 'title', label: 'Title card', note: 'Sets context' }],
      }],
      branches: [{
        scene: scIntro, label: 'Cut A', rationale: 'Tight opening', state: 'building', held: 'waiting on song approval',
        ranges: [{ asset: idA, in: 0, out: 3 }],
      }],
    });
    assert.equal(p1.status, 201, p1.text);
    const branchId = p1.json.records.branches[0];

    // Add a step referencing a glossary concept ("j-cut") on the branch.
    const concepts = (await boardGet(d, '/api/board/concepts')).json.concepts;
    const conceptId = concepts[0].id;
    const p2 = await tool(d, lane, 'propose', {
      project: 'reel',
      steps: [{ branch: branchId, do: 'Lead audio by 12 frames', why: 'Smooth handover', check: 'No click at cut', technique: conceptId }],
    });
    assert.equal(p2.status, 201, p2.text);

    // Check story: decision choice has by + time; held version has by + time + held_by + held_time; steps[].concept is set.
    const st = await boardGet(d, '/api/board/story?project=reel');
    assert.equal(st.status, 200, st.text);
    const intro = st.json.film.children.find((c) => c.id === scIntro);
    const dec = intro.choices.find((c) => c.kind === 'decision');
    assert.ok(dec.by && dec.by.lane === 'lane-editor' && dec.by.name === 'Pacing' && dec.by.mark, JSON.stringify(dec.by));
    assert.ok(typeof dec.time === 'string' && Number.isFinite(Date.parse(dec.time)), dec.time);
    for (const o of dec.options) {
      assert.ok(o.by && o.by.lane === 'lane-editor', JSON.stringify(o.by));
      assert.ok(typeof o.time === 'string' && Number.isFinite(Date.parse(o.time)), o.time);
    }

    const verChoice = intro.choices.find((c) => c.kind === 'versions');
    const heldOpt = verChoice.options.find((o) => o.id === branchId);
    assert.equal(heldOpt.held, 'waiting on song approval');
    assert.ok(heldOpt.by && heldOpt.by.lane === 'lane-editor' && heldOpt.by.name === 'Pacing', JSON.stringify(heldOpt.by));
    assert.ok(typeof heldOpt.time === 'string' && Number.isFinite(Date.parse(heldOpt.time)), heldOpt.time);
    assert.ok(heldOpt.held_by && heldOpt.held_by.lane === 'lane-editor', JSON.stringify(heldOpt.held_by));
    assert.ok(typeof heldOpt.held_time === 'string' && Number.isFinite(Date.parse(heldOpt.held_time)), heldOpt.held_time);
    assert.equal(heldOpt.steps.length, 1);
    assert.equal(heldOpt.steps[0].concept, conceptId);

    // Every row of /api/board/activity and /api/board/activity/<id> has a non-empty plain `line`.
    const act = await boardGet(d, '/api/board/activity?lane=lane-editor');
    assert.equal(act.status, 200);
    assert.ok(act.json.items.length >= 2);
    for (const item of act.json.items) {
      assert.ok(typeof item.line === 'string' && item.line.length > 0, `missing plain line on ${JSON.stringify(item)}`);
    }
    const single = await boardGet(d, `/api/board/activity/${act.json.items[0].id}`);
    assert.equal(single.status, 200);
    assert.equal(single.json.line, act.json.items[0].line);
  } finally {
    await d.stop();
  }
});

test('waiting plan run carries scene, thread, by, plan, roster name, one-word state, and run stats', async () => {
  const dir = tmpDir('sec2-runner');
  const scriptsDir = path.join(dir, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  const planLines = [
    { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Tighten the intro to 4 seconds\nVersions: 1' }] }, session_id: 's' },
    { type: 'result', subtype: 'success', is_error: false, result: 'Tighten the intro to 4 seconds\nVersions: 1', num_turns: 2, total_cost_usd: 0.042, duration_ms: 1234, permission_denials: '$denials' },
  ];
  fs.writeFileSync(path.join(scriptsDir, 'sec2plan.plan.jsonl'), planLines.map((l) => JSON.stringify(l)).join('\n'));

  const d = await startTestDaemon('sec2-runner-d', {
    agent: { command: [process.execPath, STUB, scriptsDir] },
  });
  try {
    d.store.createProject(DAEMON, { id: 'reel' });
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Opening' })).status, 201);
    const scOpen = (await boardGet(d, '/api/board/story?project=reel')).json.film.children[0].id;

    // Start an agent run with role "Sound" on scene scOpen.
    const started = await request(`http://127.0.0.1:${d.port}/api/owner/run`, {
      method: 'POST', headers: board(d),
      body: { project: 'reel', mode: 'agent', role: 'Sound', scene: scOpen, text: '[script:sec2plan] Tighten the intro' },
    });
    assert.equal(started.status, 202, started.text);
    const runId = started.json.run;
    assert.equal(started.json.agent.name, 'Sound', 'roster name used instead of Agent 1');

    // Wait until plan is waiting.
    await d.runner.live.get(runId)?.done;
    await waitFor(() => d.runner.waiting().find((w) => w.run === runId), { timeoutMs: 10000 });
    const w = d.runner.waiting().find((x) => x.run === runId);
    assert.equal(w.needs, 'plan');
    assert.equal(w.state, 'plan');
    assert.equal(w.scene, scOpen);
    assert.equal(w.thread, null);
    assert.equal(w.by.name, 'Sound');
    assert.equal(w.by.role, 'sound');
    assert.ok(w.by.mark, 'roster mark present');
    assert.ok(Array.isArray(w.plan) && w.plan.length >= 1, JSON.stringify(w.plan));

    // Check /api/board/runs row: roster name, one-word state, scene/thread, and turns/cost_usd/agent_ms!
    const runsRes = await boardGet(d, '/api/board/runs?project=reel');
    const row = runsRes.json.runs.find((r) => r.run === runId);
    assert.equal(row.agent.name, 'Sound');
    assert.equal(row.state, 'plan');
    assert.equal(row.scene, scOpen);
    assert.equal(row.thread, null);
    assert.equal(row.turns, 2);
    assert.equal(row.cost_usd, 0.042);
    assert.equal(row.agent_ms, 1234);

    // Decline the run and verify scene/thread and stats persist after run ends and token is revoked!
    const decRes = await request(`http://127.0.0.1:${d.port}/api/owner/run/decline`, {
      method: 'POST', headers: board(d), body: { run: runId },
    });
    assert.equal(decRes.status, 200, decRes.text);
    const after = (await boardGet(d, `/api/board/runs/${runId}`)).json;
    assert.equal(after.state, 'declined');
    assert.equal(after.scene, scOpen);
    assert.equal(after.turns, 2);
    assert.equal(after.cost_usd, 0.042);
    assert.equal(after.agent_ms, 1234);
  } finally {
    await d.stop();
  }
});
