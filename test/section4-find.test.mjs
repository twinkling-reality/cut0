import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, request, board, forged, boardGet, ownerPost, mint, tool, bearer, ROOT } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { HIDDEN } from '../src/reasons.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');

test('GET /api/board/find searches decisions, reasons, precedents, notes, and run answers with marks and blind audition', async () => {
  const dir = tmpDir('sec4-find');
  const scriptsDir = path.join(dir, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4']);
  const idA = (await contentId(media['clip30.mp4'])).id;

  const initLine = { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' };
  fs.writeFileSync(path.join(scriptsDir, 'askfind.jsonl'), [
    initLine,
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Keep the ocean sound underneath the sunrise transition.' }] }, session_id: 's' },
    { type: 'result', subtype: 'success', is_error: false, result: 'Keep the ocean sound underneath the sunrise transition.', num_turns: 1, total_cost_usd: 0.01, duration_ms: 80, permission_denials: '$denials' },
  ].map((l) => JSON.stringify(l)).join('\n'));

  const d = await startTestDaemon('sec4-find-d', {
    agent: { command: [process.execPath, STUB, scriptsDir] },
  });

  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
    assert.equal((await ownerPost(d, 'setting', { project: 'reel', name: 'reasons.before_pick', value: false })).status, 201);
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'reel', {
      id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30' },
    });

    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Sunrise' })).status, 201);
    const scId = (await boardGet(d, '/api/board/story?project=reel')).json.film.children[0].id;

    // Mint an agent token for propose (decisions, branches, steps).
    const tok = await mint(d, 'editor-a', ['read', 'propose']);
    const prop = await tool(d, tok, 'propose', {
      project: 'reel',
      decisions: [{
        scene: scId,
        choice: 'sunrise.open',
        question: 'How should the sunrise open?',
        context: 'Comparing cold cut against gentle swell.',
        options: [
          { id: 'cold', label: 'Cold cut', note: 'SECRET_DECISION_NOTE_ALPHA wakes the viewer.' },
          { id: 'swell', label: 'Gentle swell', note: 'Slow horizon fade.' },
        ],
      }],
      branches: [
        {
          scene: scId, label: 'Cold', direction: 'Direct sunrise opener',
          rationale: 'SECRET_BRANCH_WHY_BETA hits hard on frame one.',
          ranges: [{ asset: idA, in: 0, out: 4 }],
        },
        {
          scene: scId, label: 'Swell', direction: 'Long sunrise breath',
          rationale: 'Lets the quiet room settle before the beach.',
          ranges: [{ asset: idA, in: 4, out: 8 }],
        },
      ],
    });
    assert.equal(prop.status, 201, prop.text);
    const decId = prop.json.records.decisions[0];
    const [b1] = prop.json.records.branches;

    // Add a step with a secret why on b1.
    const propStep = await tool(d, tok, 'propose', {
      project: 'reel',
      steps: [{ branch: b1, do: 'Cut straight into waves', check: 'waves hit on frame 1', why: 'SECRET_STEP_WHY_GAMMA avoids mushy fade.' }],
    });
    assert.equal(propStep.status, 201, propStep.text);

    // Owner adds a timecode note on b1 and an owner word.
    const noteRes = await ownerPost(d, 'note', {
      project: 'reel', sequence: b1, t: 1.5, text: 'Trim the gull squawk at sunrise.',
    });
    assert.equal(noteRes.status, 201, noteRes.text);
    const wordRes = await ownerPost(d, 'words', {
      project: 'reel', text: 'Always keep natural horizon wind audible.',
    });
    assert.equal(wordRes.status, 201, wordRes.text);

    // Run an ask-mode agent to produce a run_answer.
    const runRes = await request(`${d.origin}/api/owner/run`, {
      method: 'POST',
      headers: board(d),
      body: {
        project: 'reel', mode: 'ask', text: '[script:askfind] should we keep ocean sound?', scene: scId, version: b1,
      },
    });
    assert.equal(runRes.status, 202, runRes.text);
    const runId = runRes.json.run;
    await d.runner.live.get(runId)?.done;

    // 1) Blind audition check BEFORE picking: secret unrevealed rationales MUST NOT match q.
    for (const secret of ['SECRET_DECISION_NOTE_ALPHA', 'SECRET_BRANCH_WHY_BETA', 'SECRET_STEP_WHY_GAMMA']) {
      const r = await boardGet(d, `/api/board/find?project=reel&q=${encodeURIComponent(secret)}`);
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.hits.length, 0, `secret ${secret} must not leak before pick`);
    }

    // Listing with empty q surfaces withheld items with withheld: HIDDEN and text: null.
    const allBefore = await boardGet(d, '/api/board/find?project=reel');
    assert.equal(allBefore.status, 200);
    const withheldHits = allBefore.json.hits.filter((h) => h.withheld === HIDDEN);
    assert.ok(withheldHits.length >= 3, 'unrevealed decision option, branch why, and step why appear withheld');
    for (const h of withheldHits) assert.equal(h.text, null);

    // 2) Search across decisions, visible directions, notes, and run answers with exact marks.
    const sunRes = await boardGet(d, '/api/board/find?project=reel&q=sunrise');
    assert.equal(sunRes.status, 200, sunRes.text);
    const types = new Set(sunRes.json.hits.map((h) => h.type));
    assert.ok(types.has('decision'), 'matches decision');
    assert.ok(types.has('reason'), 'matches branch direction');
    assert.ok(types.has('note'), 'matches timecode note');
    assert.ok(types.has('run_answer'), 'matches run answer');
    for (const h of sunRes.json.hits) {
      assert.ok(Array.isArray(h.marks) && h.marks.length >= 1, `hit has marks: ${JSON.stringify(h)}`);
      for (const [a, b] of h.marks) {
        assert.equal(h.text.slice(a, b).toLowerCase(), 'sunrise');
      }
      assert.ok('ref' in h && 'scene' in h && 'version' in h && 'choice' in h && 'run' in h && 'by' in h && 'time' in h);
    }
    const noteHit = sunRes.json.hits.find((h) => h.type === 'note' && h.text.includes('gull squawk'));
    assert.equal(noteHit.scene, scId);
    assert.equal(noteHit.version, b1);
    const runHit = sunRes.json.hits.find((h) => h.type === 'run_answer');
    assert.equal(runHit.run, runId);
    assert.equal(runHit.scene, scId);
    assert.equal(runHit.version, b1);

    // 3) Alternate phrasing matches owner_word even when q does not match it.
    const phrRes = await boardGet(d, '/api/board/find?project=reel&q=zzzznomatch&phrasing=horizon+wind');
    assert.equal(phrRes.status, 200, phrRes.text);
    assert.ok(phrRes.json.hits.some((h) => h.text.includes('horizon wind')));
    const wh = phrRes.json.hits.find((h) => h.text.includes('horizon wind'));
    assert.equal(wh.text.slice(wh.marks[0][0], wh.marks[0][1]).toLowerCase(), 'horizon wind');

    // 4) Limit parameter caps returned hits while reporting total.
    const limRes = await boardGet(d, '/api/board/find?project=reel&q=sunrise&limit=2');
    assert.equal(limRes.status, 200);
    assert.equal(limRes.json.hits.length, 2);
    assert.ok(limRes.json.total >= 4);

    // 5) After picking both the decision and versions:<scId>, previously hidden reasons become searchable!
    assert.equal((await ownerPost(d, 'story_pick', { project: 'reel', choice: decId, option: 'cold', text: 'Prefer punchy cold open.' })).status, 201);
    assert.equal((await ownerPost(d, 'story_pick', { project: 'reel', choice: `versions:${scId}`, option: b1, text: 'Picked Cold over Swell.' })).status, 201);

    for (const secret of ['SECRET_DECISION_NOTE_ALPHA', 'SECRET_BRANCH_WHY_BETA', 'SECRET_STEP_WHY_GAMMA']) {
      const r = await boardGet(d, `/api/board/find?project=reel&q=${encodeURIComponent(secret)}`);
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.hits.length, 1, `secret ${secret} becomes searchable after pick`);
      const [a, b] = r.json.hits[0].marks[0];
      assert.equal(r.json.hits[0].text.slice(a, b), secret);
    }

    // Precedent created by story_pick is also searchable!
    const precRes = await boardGet(d, '/api/board/find?project=reel&q=punchy+cold+open');
    assert.equal(precRes.status, 200);
    assert.ok(precRes.json.hits.some((h) => h.type === 'precedent' && h.choice === decId));

    // 6) Auth: 401 without session, 403 for agent token (or forged headers without session -> 401).
    const noAuth = await request(`${d.origin}/api/board/find?project=reel&q=sunrise`, { headers: forged(d) });
    assert.equal(noAuth.status, 401);
    const agentAuth = await request(`${d.origin}/api/board/find?project=reel&q=sunrise`, { headers: bearer(tok) });
    assert.equal(agentAuth.status, 403);
  } finally {
    await d.stop();
  }
});
