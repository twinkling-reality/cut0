import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, request, board, boardGet, ownerPost, ROOT } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');

test('owner op version (planned and range-built), 409 on container scene, and project_title', async () => {
  const dir = tmpDir('sec3-ops');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4']);
  const idA = (await contentId(media['clip30.mp4'])).id;

  const d = await startTestDaemon('sec3-ops-d');
  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'reel' });
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'reel', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30' } });

    // Create a parent section ("Act 1") with a child leaf scene ("Beach").
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Act 1' })).status, 201);
    let st = (await boardGet(d, '/api/board/story?project=reel')).json;
    const scAct1 = st.film.children.find((c) => c.name === 'Act 1').id;
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Beach', parent: scAct1 })).status, 201);
    st = (await boardGet(d, '/api/board/story?project=reel')).json;
    const scBeach = st.film.children.find((c) => c.id === scAct1).children.find((c) => c.name === 'Beach').id;

    // 3.1: Refused with 409 on a scene that plays scenes inside it.
    const badContainer = await ownerPost(d, 'version', {
      project: 'reel', scene: scAct1, direction: 'Faster pacing', state: 'not built', planned_s: 30,
    });
    assert.equal(badContainer.status, 409, badContainer.text);

    // 3.1: Plan an unbuilt version on leaf scene scBeach without rebuilding the film.
    const v1Res = await ownerPost(d, 'version', {
      project: 'reel', scene: scBeach, label: 'Beach v1', direction: 'Slow golden hour', state: 'not built', planned_s: 24,
    });
    assert.equal(v1Res.status, 201, v1Res.text);
    const b1 = v1Res.json.ref;
    assert.match(b1, /^b\d+$/);

    // Plan a child version with parent: b1 (label defaulted from direction).
    const v2Res = await ownerPost(d, 'version', {
      project: 'reel', scene: scBeach, direction: 'Punchier sunset cut', parent: b1, state: 'not built', planned_s: 18,
    });
    assert.equal(v2Res.status, 201, v2Res.text);
    const b2 = v2Res.json.ref;

    // 3.4: Build an owner version directly from chosen ranges.
    const v3Res = await ownerPost(d, 'version', {
      project: 'reel', scene: scBeach, label: 'Owner rough', direction: 'From first 4 s', parent: b1,
      ranges: [{ asset: idA, in: 1, out: 5 }],
    });
    assert.equal(v3Res.status, 201, v3Res.text);
    const b3 = v3Res.json.ref;

    // Story shows all three as options of versions:<scBeach> with parents, states, and durations.
    st = (await boardGet(d, '/api/board/story?project=reel')).json;
    const beach = st.film.children.find((c) => c.id === scAct1).children.find((c) => c.id === scBeach);
    const choice = beach.choices.find((c) => c.id === `versions:${scBeach}`);
    assert.ok(choice, 'versions choice exists');
    const opt1 = choice.options.find((o) => o.id === b1);
    const opt2 = choice.options.find((o) => o.id === b2);
    const opt3 = choice.options.find((o) => o.id === b3);
    assert.equal(opt1.state, 'not built');
    assert.equal(opt1.duration_s, 24);
    assert.equal(opt1.parent, null);
    assert.equal(opt2.parent, b1);
    assert.equal(opt2.label, 'Punchier sunset cut');
    assert.equal(opt2.state, 'not built');
    assert.equal(opt2.duration_s, 18);
    assert.equal(opt3.parent, b1);
    assert.equal(opt3.state, 'done');
    assert.equal(opt3.duration_s, 4);

    // 3.5: Owner sets the film title via project_title op; survives rebuildViews.
    const titleRes = await ownerPost(d, 'project_title', { project: 'reel', title: 'Summer Coast 2026' });
    assert.equal(titleRes.status, 201, titleRes.text);
    assert.equal(d.store.getProject('reel').title, 'Summer Coast 2026');
    const stateRes = await boardGet(d, '/api/board/state?project=reel');
    assert.equal(stateRes.json.projects.find((p) => p.id === 'reel').title, 'Summer Coast 2026');
    assert.deepEqual(d.store.rebuildViews().changed, []);
    assert.equal(d.store.getProject('reel').title, 'Summer Coast 2026');
  } finally {
    await d.stop();
  }
});

test('POST /api/owner/run accepts branch (carried to brief and export parent) and version on ask mode', async () => {
  const dir = tmpDir('sec3-run-branch');
  const scriptsDir = path.join(dir, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4']);
  const idA = (await contentId(media['clip30.mp4'])).id;

  // Plan script + Make script (exports a version via export_fcpxml) + Ask script.
  const initLine = { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' };
  fs.writeFileSync(path.join(scriptsDir, 'frombr.plan.jsonl'), [
    initLine,
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Trim clip to 3 s\nVersions: 1' }] }, session_id: 's' },
    { type: 'result', subtype: 'success', is_error: false, result: 'Trim clip to 3 s\nVersions: 1', num_turns: 1, total_cost_usd: 0.01, duration_ms: 100, permission_denials: '$denials' },
  ].map((l) => JSON.stringify(l)).join('\n'));
  fs.writeFileSync(path.join(scriptsDir, 'frombr.jsonl'), [
    initLine,
    {
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Exporting refined version.' },
          { type: 'tool_use', id: 'tu_exp', name: 'mcp__cut0__export_fcpxml', input: { project: 'reel', name: 'refined-v2', ranges: [{ asset: idA, in: 0, out: 3 }] } },
        ],
      },
      session_id: 's',
    },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Trimmed to 3 s.\nWhy: tighter start.' }] }, session_id: 's' },
    { type: 'result', subtype: 'success', is_error: false, result: 'Trimmed to 3 s.\nWhy: tighter start.', num_turns: 2, total_cost_usd: 0.02, duration_ms: 200, permission_denials: '$denials' },
  ].map((l) => JSON.stringify(l)).join('\n'));
  fs.writeFileSync(path.join(scriptsDir, 'askver.jsonl'), [
    initLine,
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'The opening runs 4 s.\nWhy: checked branch.' }] }, session_id: 's' },
    { type: 'result', subtype: 'success', is_error: false, result: 'The opening runs 4 s.\nWhy: checked branch.', num_turns: 1, total_cost_usd: 0.005, duration_ms: 80, permission_denials: '$denials' },
  ].map((l) => JSON.stringify(l)).join('\n'));

  const d = await startTestDaemon('sec3-run-d', { agent: { command: [process.execPath, STUB, scriptsDir] } });
  try {
    d.store.createProject(DAEMON, { id: 'reel' });
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'reel', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30' } });
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Intro' })).status, 201);
    const scIntro = (await boardGet(d, '/api/board/story?project=reel')).json.film.children[0].id;
    const v1 = await ownerPost(d, 'version', { project: 'reel', scene: scIntro, label: 'Intro v1', direction: 'Baseline', ranges: [{ asset: idA, in: 0, out: 4 }] });
    const b1 = v1.json.ref;

    // 1) Agent run starting from branch b1 (auto-binds scene scIntro, includes b1 in brief, sets parent on export!).
    const startAgent = await request(`http://127.0.0.1:${d.port}/api/owner/run`, {
      method: 'POST', headers: board(d),
      body: { project: 'reel', mode: 'agent', branch: b1, text: '[script:frombr] Tighten intro' },
    });
    assert.equal(startAgent.status, 202, startAgent.text);
    const runAgent = startAgent.json.run;
    await d.runner.live.get(runAgent)?.done;

    const planWitness = JSON.parse(fs.readFileSync(path.join(scriptsDir, 'frombr.plan.witness.json'), 'utf8'));
    assert.ok(planWitness.prompt.includes(`Version: ${b1}`), planWitness.prompt);
    assert.ok(planWitness.prompt.includes(`Scene: ${scIntro}`), planWitness.prompt);

    const goRes = await request(`http://127.0.0.1:${d.port}/api/owner/run/go`, {
      method: 'POST', headers: board(d), body: { run: runAgent },
    });
    assert.equal(goRes.status, 202, goRes.text);
    await d.runner.live.get(runAgent)?.done;

    const runView = (await boardGet(d, `/api/board/runs/${runAgent}`)).json;
    assert.equal(runView.branch, b1);
    assert.equal(runView.scene, scIntro);
    assert.ok(runView.version, 'export created');
    const exp = d.store.getExport(runView.version);
    assert.equal(exp.parent, b1, 'export carries parent branch from run');

    // 2) Ask run targeting version: b1.
    const startAsk = await request(`http://127.0.0.1:${d.port}/api/owner/run`, {
      method: 'POST', headers: board(d),
      body: { project: 'reel', mode: 'ask', version: b1, text: '[script:askver] How long is this version?' },
    });
    assert.equal(startAsk.status, 202, startAsk.text);
    const runAsk = startAsk.json.run;
    await d.runner.live.get(runAsk)?.done;
    const askWitness = JSON.parse(fs.readFileSync(path.join(scriptsDir, 'askver.witness.json'), 'utf8'));
    assert.ok(askWitness.prompt.includes(`Version: ${b1}`), askWitness.prompt);
    const askView = (await boardGet(d, `/api/board/runs/${runAsk}`)).json;
    assert.equal(askView.branch, b1);
    assert.equal(askView.scene, scIntro);

    // 3) A version the owner keeps private: a run about it has its id, and its title and direction once they share it.
    const hidden = (await ownerPost(d, 'version', { project: 'reel', scene: scIntro, label: 'Marzipan cut', direction: 'Marzipan first', ranges: [{ asset: idA, in: 0, out: 3 }], class: 'P' })).json.ref;
    const sent = async () => {
      const r = await request(`http://127.0.0.1:${d.port}/api/owner/run`, { method: 'POST', headers: board(d), body: { project: 'reel', mode: 'ask', version: hidden, text: '[script:askver] And this one?' } });
      assert.equal(r.status, 202, r.text);
      await d.runner.live.get(r.json.run)?.done;
      return JSON.parse(fs.readFileSync(path.join(scriptsDir, 'askver.witness.json'), 'utf8')).prompt;
    };
    const kept = await sent();
    assert.match(kept, new RegExp(`Version: ${hidden} \\(read`));
    assert.doesNotMatch(kept, /Marzipan/);
    assert.equal((await ownerPost(d, 'setting', { project: 'reel', name: 'share.private', value: true })).status, 201);
    assert.match(await sent(), /"Marzipan cut"\), direction: "Marzipan first"/);
  } finally {
    await d.stop();
  }
});
