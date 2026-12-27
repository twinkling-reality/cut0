import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, request, board, boardGet, ownerPost, mint, tool, ROOT } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');

test('critic stage reviews versions against craft checks and references, and holds back flawed branches and run exports', async () => {
  const dir = tmpDir('sec8-critic');
  const scriptsDir = path.join(dir, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idRef = (await contentId(media['clip25.mov'])).id;

  const initLine = { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' };

  // Bad run script: exports duplicate footage [0,2] then [0,2].
  fs.writeFileSync(path.join(scriptsDir, 'badcut.plan.jsonl'), [
    initLine,
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Build rough cut\nVersions: 1' }] }, session_id: 's' },
    { type: 'result', subtype: 'success', is_error: false, result: 'Build rough cut\nVersions: 1', num_turns: 1, total_cost_usd: 0.01, duration_ms: 80, permission_denials: '$denials' },
  ].map((l) => JSON.stringify(l)).join('\n'));
  fs.writeFileSync(path.join(scriptsDir, 'badcut.jsonl'), [
    initLine,
    {
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Exporting duplicate rough cut.' },
          {
            type: 'tool_use', id: 'tu_bad', name: 'mcp__cut0__export_fcpxml',
            input: { project: 'reel', name: 'dup rough', ranges: [{ asset: idA, in: 0, out: 2 }, { asset: idA, in: 0, out: 2 }] },
          },
        ],
      },
      session_id: 's',
    },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Exported rough cut.\nWhy: assembled clips.' }] }, session_id: 's' },
    { type: 'result', subtype: 'success', is_error: false, result: 'Exported rough cut.\nWhy: assembled clips.', num_turns: 2, total_cost_usd: 0.02, duration_ms: 120, permission_denials: '$denials' },
  ].map((l) => JSON.stringify(l)).join('\n'));

  // Good run script: exports two clean disjoint 2 s shots matching reference pacing!
  fs.writeFileSync(path.join(scriptsDir, 'goodcut.plan.jsonl'), [
    initLine,
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Build clean cut\nVersions: 1' }] }, session_id: 's' },
    { type: 'result', subtype: 'success', is_error: false, result: 'Build clean cut\nVersions: 1', num_turns: 1, total_cost_usd: 0.01, duration_ms: 80, permission_denials: '$denials' },
  ].map((l) => JSON.stringify(l)).join('\n'));
  fs.writeFileSync(path.join(scriptsDir, 'goodcut.jsonl'), [
    initLine,
    {
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Exporting clean cut.' },
          {
            type: 'tool_use', id: 'tu_good', name: 'mcp__cut0__export_fcpxml',
            input: { project: 'reel', name: 'clean cut', ranges: [{ asset: idA, in: 0, out: 2 }, { asset: idA, in: 2, out: 4 }] },
          },
        ],
      },
      session_id: 's',
    },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Exported clean cut.\nWhy: disjoint shots matching ref.' }] }, session_id: 's' },
    { type: 'result', subtype: 'success', is_error: false, result: 'Exported clean cut.\nWhy: disjoint shots matching ref.', num_turns: 2, total_cost_usd: 0.02, duration_ms: 120, permission_denials: '$denials' },
  ].map((l) => JSON.stringify(l)).join('\n'));

  const d = await startTestDaemon('sec8-critic-d', {
    agent: { command: [process.execPath, STUB, scriptsDir] },
  });

  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'reel', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'reel', { id: idRef, path: media['clip25.mov'], reference: true, type: 'video', probe: { duration: 6, rate: '25', width: 1920, height: 1080 } });

    // Seed fast 2 s shot reference metrics on idRef (cuts at 2.0 s and 4.0 s -> 3 shots of 2 s each).
    const times = [];
    const ydif = [];
    for (let i = 0; i < 60; i++) {
      times.push(i * 0.1);
      ydif.push((i === 20 || i === 40) ? 45 : 1.0);
    }
    const rM = d.store.startRun(extractorActor('motion', 'test', '1'), 'reel', { asset: idRef });
    d.store.observe(rM, [{ name: 'motion.ydif', value: { times, values: ydif } }]);

    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Intro' })).status, 201);
    const scId = (await boardGet(d, '/api/board/story?project=reel')).json.film.children[0].id;

    // Enable the critic stage and standing owner checks on project reel (taste checks only hold when the owner enables them).
    assert.equal((await ownerPost(d, 'setting', { project: 'reel', name: 'run.critic', value: true })).status, 201);
    const critRule = (await ownerPost(d, 'precedent', { project: 'reel', kind: 'rule', scope: 'rule', text: 'No repeats and match reference pacing.' })).json.ref;
    assert.equal((await ownerPost(d, 'check', { project: 'reel', precedent: critRule, measure: 'footage.repeat', min_overlap_s: 0.2 })).status, 201);
    assert.equal((await ownerPost(d, 'check', { project: 'reel', precedent: critRule, measure: 'reference.pacing', enabled: true })).status, 201);

    // 1) Proposing a flawed branch (duplicate range + slow 8 s shot vs 2 s ref) is auto-held by critic!
    const edTok = await mint(d, 'editor-1', ['read', 'propose']);
    const badBr = await tool(d, edTok, 'propose', {
      project: 'reel',
      branches: [{
        scene: scId,
        label: 'Dup branch',
        direction: 'Repeats opening',
        rationale: 'Test duplicate',
        ranges: [{ asset: idA, in: 0, out: 2 }, { asset: idA, in: 0, out: 2 }],
      }],
    });
    assert.equal(badBr.status, 201, badBr.text);
    const bBad = badBr.json.records.branches[0];
    assert.ok(badBr.json.critic?.length === 1 && badBr.json.critic[0].verdict === 'hold', JSON.stringify(badBr.json));

    // Story read shows bBad held back with critic findings as reason!
    const st = (await boardGet(d, '/api/board/story?project=reel')).json;
    const optBad = st.film.children[0].choices.find((c) => c.id === `versions:${scId}`).options.find((o) => o.id === bBad);
    assert.ok(typeof optBad.held === 'string' && optBad.held.startsWith('Held by critic'), optBad.held);
    assert.equal(optBad.held_by?.lane, 'cut0.critic');

    // Board & door critic reads return full structured findings and reference comparison.
    const boardCrit = await boardGet(d, `/api/board/critic?project=reel&version=${bBad}`);
    assert.equal(boardCrit.status, 200, boardCrit.text);
    assert.equal(boardCrit.json.verdict, 'hold');
    assert.ok(boardCrit.json.findings.some((f) => f.kind === 'duplicate_footage'));

    const agentCrit = await tool(d, edTok, 'read', { uri: `cut0://critic/reel/${bBad}` });
    assert.equal(agentCrit.status, 200, agentCrit.text);
    assert.equal(agentCrit.json.verdict, 'hold');

    // 2) A critic-role agent can explicitly hold back another lane's branch via version_states,
    //    without being able to overwrite an owner-set version state.
    const cleanBr = await tool(d, edTok, 'propose', {
      project: 'reel',
      branches: [{
        scene: scId,
        label: 'Clean branch',
        direction: 'Two 2 s shots',
        rationale: 'Matches ref pace',
        ranges: [{ asset: idA, in: 0, out: 2 }, { asset: idA, in: 2, out: 4 }],
      }],
    });
    assert.equal(cleanBr.status, 201, cleanBr.text);
    const bClean = cleanBr.json.records.branches[0];
    assert.equal(cleanBr.json.critic, undefined, 'clean branch passes critic');

    const criticTok = await mint(d, 'critic-lane', ['read', 'propose']);
    d.store.joinRole({ role: 'critic', lane: 'critic-lane', source: 'run', title: 'Review', project: 'reel' });
    const manualHold = await tool(d, criticTok, 'propose', {
      project: 'reel',
      version_states: [{ branch: bClean, held: 'Held by critic agent: ending beat feels soft.' }],
    });
    assert.equal(manualHold.status, 201, manualHold.text);
    assert.equal(d.store.getBranch(bClean).held, 'Held by critic agent: ending beat feels soft.');

    // Owner overrides version_state -> critic agent can no longer overwrite it (409).
    assert.equal((await ownerPost(d, 'version_state', { project: 'reel', branch: bClean, held: null })).status, 201);
    const blockedHold = await tool(d, criticTok, 'propose', {
      project: 'reel',
      version_states: [{ branch: bClean, held: 'Should not override owner' }],
    });
    assert.equal(blockedHold.status, 409, blockedHold.text);

    // 3) Runner critic stage: flawed export is held back with status "held" and findings kept as reason.
    const badRunStart = await request(`${d.origin}/api/owner/run`, {
      method: 'POST', headers: board(d),
      body: { project: 'reel', mode: 'agent', scene: scId, text: '[script:badcut] Make rough cut' },
    });
    assert.equal(badRunStart.status, 202, badRunStart.text);
    const badRunId = badRunStart.json.run;
    await d.runner.live.get(badRunId)?.done;
    const badGo = await request(`${d.origin}/api/owner/run/go`, {
      method: 'POST', headers: board(d), body: { run: badRunId },
    });
    assert.equal(badGo.status, 202, badGo.text);
    await d.runner.live.get(badRunId)?.done;

    const badRunView = (await boardGet(d, `/api/board/runs/${badRunId}`)).json;
    assert.equal(badRunView.status, 'held');
    assert.equal(badRunView.state, 'held');
    assert.equal(badRunView.critic_held, true);
    assert.ok(badRunView.critic_reason?.includes('Held by critic'), badRunView.critic_reason);
    assert.equal(badRunView.critic?.verdict, 'hold');

    // 4) Runner critic stage: clean export passes normally as status "done".
    const goodRunStart = await request(`${d.origin}/api/owner/run`, {
      method: 'POST', headers: board(d),
      body: { project: 'reel', mode: 'agent', scene: scId, text: '[script:goodcut] Make clean cut' },
    });
    assert.equal(goodRunStart.status, 202, goodRunStart.text);
    const goodRunId = goodRunStart.json.run;
    await d.runner.live.get(goodRunId)?.done;
    const goodGo = await request(`${d.origin}/api/owner/run/go`, {
      method: 'POST', headers: board(d), body: { run: goodRunId },
    });
    assert.equal(goodGo.status, 202, goodGo.text);
    await d.runner.live.get(goodRunId)?.done;

    const goodRunView = (await boardGet(d, `/api/board/runs/${goodRunId}`)).json;
    assert.equal(goodRunView.status, 'done');
    assert.equal(goodRunView.critic_held, undefined);
    assert.equal(goodRunView.critic?.verdict, 'pass');
  } finally {
    await d.stop();
  }
});
