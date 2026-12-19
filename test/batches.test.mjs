// Unattended batches: durable work queue, sequential dependency-aware scheduling, transient
// provider retries, standing-no/held blocker parking, hard ceilings (cost, time, runs, versions,
// consecutive failures, free disk, battery), background pre-rendering, morning digest reads,
// blind-audition gating, owner_seen watermark, passkey enforcement, restart recovery, and DB
// upgrade compatibility.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, board, forged, boardGet, ownerPost, tool, mint, bearer, waitFor, ROOT } from './helpers.mjs';
import { softAuthenticator } from './soft-authenticator.mjs';
import { openStore, DAEMON, OWNER_KINDS, AGENT_KINDS, RELAYED_KINDS, agentActor } from '../src/store.mjs';
import { OWNER_ONLY } from '../src/relays.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
const init = (over = {}) => ({ type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk', ...over });
const say = (text, uses = []) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }, ...uses.map(([id, name, input]) => ({ type: 'tool_use', id, name, input }))] }, session_id: 's' });
const result = (text, over = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials', ...over });

// Tiny attempt-aware wrapper around test/fixtures/stub-agent.mjs written inside each test's tmpDir.
// If <base>.try<n>.jsonl exists in scripts/, it rewrites [script:<base>] to [script:<base>.try<n>]
// on the nth invocation of <base> (plan phase keeps <base>.plan.jsonl if present).
function writeAttemptWrapper(dir) {
  const file = path.join(dir, 'attempt-stub.mjs');
  const code = [
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    "import { spawn } from 'node:child_process';",
    'const [stubPath, scriptsDir, ...rest] = process.argv.slice(2);',
    'const chunks = [];',
    'for await (const c of process.stdin) chunks.push(c);',
    "let prompt = Buffer.concat(chunks).toString('utf8');",
    'const m = /\\[script:([a-z0-9-]+)\\]/.exec(prompt);',
    'if (m && !/^Phase: plan$/m.test(prompt)) {',
    '  const base = m[1];',
    "  const countFile = path.join(scriptsDir, `${base}.count`);",
    "  const n = (fs.existsSync(countFile) ? Number(fs.readFileSync(countFile, 'utf8').trim()) : 0) + 1;",
    '  fs.writeFileSync(countFile, String(n));',
    "  const tryName = `${base}-try${n}`;",
    "  if (fs.existsSync(path.join(scriptsDir, `${tryName}.jsonl`))) {",
    '    prompt = prompt.replace(`[script:${base}]`, `[script:${tryName}]`);',
    '  }',
    '}',
    "const child = spawn(process.execPath, [stubPath, scriptsDir, ...rest], { stdio: ['pipe', 'inherit', 'inherit'] });",
    'child.stdin.end(prompt);',
    'child.on("exit", (code, sig) => { if (sig) process.kill(process.pid, sig); else process.exit(code ?? 0); });',
  ].join('\n');
  fs.writeFileSync(file, code, { mode: 0o700 });
  return [process.execPath, file, STUB];
}

function fakeSpawner() {
  const calls = [];
  const children = [];
  let nextPid = 80000;
  const spawnFn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.pid = ++nextPid;
    child.killed = false;
    child.signals = [];
    child.unref = () => {};
    child.kill = (sig = 'SIGTERM') => {
      child.signals.push(sig);
      if (!child.killed) {
        child.killed = true;
        queueMicrotask(() => child.emit('exit', null, sig));
      }
      return true;
    };
    calls.push({ cmd, args, opts, child });
    children.push(child);
    return child;
  };
  return { spawnFn, calls, children };
}

function scriptWriter(scripts) {
  return (name, lines) => {
    fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
    return `[script:${name.replace(/\.plan$/, '')}]`;
  };
}

test('4-scene unattended batch: 2-version prerender + blind audition, transient 529 retry, standing-no blocker parking, scene 4 completion, keep-awake release, and morning digest', { timeout: 120000 }, async () => {
  const dir = tmpDir('batch-4scene');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['clip30.mp4']);
  const wrapper = writeAttemptWrapper(dir);
  const writeScript = scriptWriter(scripts);
  const ka = fakeSpawner();
  const retrySleeps = [];

  const d = await startTestDaemon('batch-4scene', {
    dataDir: path.join(dir, 'data'),
    footage: [footage],
    fcpWatch: false,
    agent: { command: [...wrapper, scripts], limits: { ask: 30, plan: 30, agent: 30 } },
    keepAwake: { spawnFn: ka.spawnFn, exists: () => true },
    batches: {
      retryDelayMs: (attempt) => { retrySleeps.push(attempt); return 25; },
      statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }),
      powerStatus: async () => ({ onBattery: false }),
    },
  });

  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'film', folder: footage })).status, 200);
    await waitFor(() => { const j = d.store.jobSummary('film'); return d.store.listAssets('film').length === 1 && j.total > 0 && j.idle; }, { timeoutMs: 60000 });
    const clip = d.store.listAssets('film')[0].id;
    // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
    assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'reasons.before_pick', value: false })).status, 201);

    // Create 4 scenes.
    const scenes = {};
    for (const name of ['Opening', 'Harbor', 'Bridge', 'Ending']) {
      const r = await ownerPost(d, 'scene', { project: 'film', action: 'add', name });
      assert.equal(r.status, 201, r.text);
      scenes[name] = d.store.sceneFor('film', name).id;
    }

    // Add a standing no + check on clip for shots < 2 s (Scene 3 will break it).
    const noRes = await ownerPost(d, 'precedent', { project: 'film', kind: 'rejection', scope: 'rule', topics: ['pace'], text: 'No shots under 2 seconds.' });
    assert.equal(noRes.status, 201, noRes.text);
    const noId = noRes.json.ref;
    assert.equal((await ownerPost(d, 'check', { project: 'film', measure: 'shot.length', min: 2, asset: clip, precedent: noId })).status, 201);

    // Also create waiting_on_owner artifacts on the project: open scene_proposal, version_state.held, open decision post.
    const laneA = await mint(d, 'lane-digest');
    const propRes = await tool(d, laneA, 'propose', {
      project: 'film',
      scenes: [{ action: 'rename', scene: scenes.Ending, name: 'Quiet Ending', reason: 'secret proposal rationale' }],
      branches: [{ scene: scenes.Harbor, label: 'rough-harbor', rationale: 'initial rough harbor pass', ranges: [{ asset: clip, in: 0, out: 3 }], state: 'building', held: 'waiting on STILL-PHOTO' }],
    });
    assert.equal(propRes.status, 201, propRes.text);
    const decPost = await tool(d, laneA, 'board_post', {
      project: 'film', kind: 'decision', title: 'Keep harbor gull sound?',
      made: { how: 'written', basis: 'judged' },
      detail: { type: 'taste', question: 'Keep the gulls?', options: [{ id: 'A', label: 'Keep' }, { id: 'B', label: 'Mute' }], answer: 'pick' },
    });
    assert.equal(decPost.status, 201, decPost.text);

    // Scene 1: plans 2 versions, exports 2 versions with directions and hidden blind-audition whys.
    writeScript('s1.plan', [init(), result('Try two openings.\nVersions: 2', { total_cost_usd: 0.05 })]);
    const s1Mark = writeScript('s1', [
      init(),
      say('Export J-cut.', [['s1a', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'J-cut', ranges: [{ asset: clip, in: 0, out: 2.5 }] }]]),
      say('Export hard cut.', [['s1b', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'Hard cut', ranges: [{ asset: clip, in: 1, out: 3.5 }] }]]),
      result('Made two versions.\nA: J-cut\nB: Hard cut\nDirection A: Sound leads the picture in\nDirection B: Clean cut on the beat\nWhy A: secret rationale alpha\nWhy B: secret rationale beta', { total_cost_usd: 0.15 }),
    ]);

    // Scene 2: attempt 1 fails with transient 529, attempt 2 succeeds and exports 1 version.
    writeScript('s2.plan', [init(), result('Trim harbor clip to 3 s.\nVersions: 1', { total_cost_usd: 0.02 })]);
    const s2Mark = '[script:s2]';
    writeScript('s2-try1', [
      init(),
      result('API Error: 529 overloaded_error', { subtype: 'error_during_execution', is_error: true, total_cost_usd: 0.01 }),
    ]);
    writeScript('s2-try2', [
      init(),
      say('Export harbor cut.', [['s2a', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'Harbor 3s', ranges: [{ asset: clip, in: 0, out: 3 }] }]]),
      result('Trimmed harbor clip to 3 s.\nDirection: Hold on the wide harbor frame\nWhy: Gives the scene room to breathe.', { total_cost_usd: 0.10 }),
    ]);

    // Scene 3: tries short exports that hit standing no 3 times -> ends incomplete (standing-noes) -> parks as blocked!
    writeScript('s3.plan', [init(), result('Tighten bridge cut.\nVersions: 1', { total_cost_usd: 0.02 })]);
    const s3Mark = writeScript('s3', [
      init(),
      say('Try short 1.', [['s3a', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'bridge-a', ranges: [{ asset: clip, in: 0, out: 0.5 }] }]]),
      say('Try short 2.', [['s3b', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'bridge-b', ranges: [{ asset: clip, in: 0.5, out: 1.0 }] }]]),
      say('Try short 3.', [['s3c', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'bridge-c', ranges: [{ asset: clip, in: 1.0, out: 1.5 }] }]]),
      result(`Stopped because ${noId} stands.`, { total_cost_usd: 0.05 }),
    ]);

    // Scene 4: independent task that must run and complete even after Scene 3 blocked!
    writeScript('s4.plan', [init(), result('Export ending hold.\nVersions: 1', { total_cost_usd: 0.02 })]);
    const s4Mark = writeScript('s4', [
      init(),
      say('Export ending.', [['s4a', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'Ending hold', ranges: [{ asset: clip, in: 1, out: 4 }] }]]),
      result('Exported 3 s ending.\nDirection: Let the last shot linger\nWhy: Clean emotional landing.', { total_cost_usd: 0.08 }),
    ]);

    // Start the 4-scene batch with keep_awake: true and prerender: true!
    const startRes = await ownerPost(d, 'batch', {
      action: 'start',
      project: 'film',
      title: 'Overnight 4-scene pass',
      // Scene 3 is stopped on its way and says no cost, so it counts as all it was given, 5.
      limits: { max_minutes: 30, max_cost_usd: 10, max_consecutive_failures: 2, max_retries: 2, min_free_gb: 1 },
      policy: { auto_go: true, park_on_ruling_conflict: true, prerender: true, keep_awake: true, on_battery: 'continue' },
      tasks: [
        { key: 'scene-1', scene: scenes.Opening, mode: 'agent', text: `Opening pass ${s1Mark}`, versions_max: 2 },
        { key: 'scene-2', scene: scenes.Harbor, mode: 'agent', text: `Harbor pass ${s2Mark}`, versions_max: 1 },
        { key: 'scene-3', scene: scenes.Bridge, mode: 'agent', text: `Bridge pass ${s3Mark}`, versions_max: 1 },
        { key: 'scene-4', scene: scenes.Ending, mode: 'agent', text: `Ending pass ${s4Mark}`, versions_max: 1 },
      ],
    });
    assert.equal(startRes.status, 201, startRes.text);
    const batchId = startRes.json.ref;
    assert.match(batchId, /^bt\d+$/);

    // Wait for batch to finish all 4 tasks.
    await waitFor(async () => {
      const r = await boardGet(d, `/api/board/batches/${batchId}`);
      return r.status === 200 && r.json.status === 'done';
    }, { timeoutMs: 60000, everyMs: 100 });

    // Keep-awake was acquired during batch and released immediately when batch finished!
    assert.ok(ka.calls.length >= 1, 'caffeinate was acquired during batch');
    assert.equal(d.keepAwake.active, false, 'caffeinate released immediately on batch finish');
    assert.ok(ka.children.every((c) => c.signals.includes('SIGTERM')), 'every caffeinate child received SIGTERM');

    // Wait for background pre-rendered stills and previews to finish!
    await d.previews.idle();
    await waitFor(async () => {
      const r = await boardGet(d, `/api/board/batches/${batchId}`);
      const allV = r.json.ready_versions.flatMap((g) => g.versions);
      return allV.length === 4 && allV.every((v) => v.still.status === 'ready' && v.preview.status === 'ready');
    }, { timeoutMs: 30000, everyMs: 100 });

    const digest = (await boardGet(d, `/api/board/batches/${batchId}`)).json;
    assert.equal(digest.status, 'done');
    assert.equal(digest.stop_reason, 'finished');
    assert.ok(typeof digest.elapsed_s === 'number' && digest.elapsed_s >= 0);
    assert.ok(digest.reported_cost_usd > 0.4, `reported_cost_usd=${digest.reported_cost_usd}`);
    assert.deepEqual(retrySleeps, [1], 'Scene 2 retried once with backoff');

    // Verify task outcomes.
    const taskBy = Object.fromEntries(digest.tasks.map((t) => [t.key, t]));
    assert.equal(taskBy['scene-1'].status, 'done');
    assert.equal(taskBy['scene-1'].exports.length, 2);
    assert.equal(taskBy['scene-2'].status, 'done');
    assert.equal(taskBy['scene-2'].attempts, 2);
    assert.equal(taskBy['scene-2'].exports.length, 1, 'no duplicate export on retry');
    assert.equal(taskBy['scene-3'].status, 'blocked');
    assert.equal(taskBy['scene-3'].reason, 'standing-noes');
    assert.deepEqual(taskBy['scene-3'].rulings, [noId]);
    assert.equal(taskBy['scene-4'].status, 'done');
    assert.equal(taskBy['scene-4'].exports.length, 1);

    // Every task carries milestone summary and run link!
    for (const k of ['scene-1', 'scene-2', 'scene-3', 'scene-4']) {
      assert.ok(taskBy[k].run && taskBy[k].run_url === `/api/board/runs/${taskBy[k].run}`);
      assert.ok(taskBy[k].milestone && taskBy[k].milestone.planned === true);
    }

    // ready_versions[] grouped by scene, with direction, still/preview ready, and blind-audition why gated!
    const openingGroup = digest.ready_versions.find((g) => g.scene === scenes.Opening);
    assert.ok(openingGroup && openingGroup.versions.length === 2);
    assert.equal(openingGroup.versions[0].direction, 'Sound leads the picture in');
    assert.equal(openingGroup.versions[1].direction, 'Clean cut on the beat');
    assert.equal(openingGroup.versions[0].needs_pick, true);
    assert.equal(openingGroup.versions[0].why, undefined, 'blind-audition why hidden before pick/reveal');
    assert.equal(openingGroup.versions[1].why, undefined, 'blind-audition why hidden before pick/reveal');
    assert.ok(!JSON.stringify(digest).includes('secret rationale alpha'), 'unpicked option why never leaks');
    assert.ok(!JSON.stringify(digest).includes('secret rationale beta'), 'unpicked option why never leaks');
    assert.ok(!JSON.stringify(digest).includes('secret proposal rationale'), 'unanswered scene_proposal reason never leaks');
    assert.equal(openingGroup.versions[0].still.status, 'ready');
    assert.match(openingGroup.versions[0].still.url, /^\/media\/still\/v/);
    assert.equal(openingGroup.versions[0].preview.status, 'ready');
    assert.match(openingGroup.versions[0].preview.url, /^\/media\/preview\/v/);

    // Single-version done runs DO show direction and why.
    const harborGroup = digest.ready_versions.find((g) => g.scene === scenes.Harbor);
    assert.ok(harborGroup && harborGroup.versions.length === 1);
    assert.equal(harborGroup.versions[0].direction, 'Hold on the wide harbor frame');
    assert.match(harborGroup.versions[0].why, /room to breathe/);

    // Once the owner picks option A on Scene 1's run, A's why becomes visible while B stays hidden!
    const pickRes = await ownerPost(d, 'run_pick', { run: taskBy['scene-1'].run, version: openingGroup.versions[0].id });
    assert.equal(pickRes.status, 201, pickRes.text);
    const afterPick = (await boardGet(d, `/api/board/batches/${batchId}`)).json;
    const pickedGroup = afterPick.ready_versions.find((g) => g.scene === scenes.Opening);
    assert.equal(pickedGroup.versions[0].picked, true);
    assert.equal(pickedGroup.versions[0].why, 'secret rationale alpha');
    assert.equal(pickedGroup.versions[1].why, undefined);

    // waiting_on_owner[] collects standing-no conflict, open scene_proposal, version_state.held, and open question!
    assert.ok(digest.waiting_on_owner.some((w) => w.kind === 'standing-no' && w.ruling === noId && w.task_key === 'scene-3'));
    assert.ok(digest.waiting_on_owner.some((w) => w.kind === 'scene_proposal' && w.action === 'rename'));
    assert.ok(digest.waiting_on_owner.some((w) => w.kind === 'version_held' && w.held === 'waiting on STILL-PHOTO'));
    assert.ok(digest.waiting_on_owner.some((w) => w.kind === 'question' && w.post === decPost.json.id));
    assert.deepEqual(digest.failures, []);

    // List endpoint returns batch summary + since_seen counts.
    const listRes = await boardGet(d, '/api/board/batches?project=film');
    assert.equal(listRes.status, 200, listRes.text);
    assert.equal(listRes.json.batches.length, 1);
    assert.equal(listRes.json.batches[0].id, batchId);
    assert.ok(listRes.json.since_seen.exports >= 4);
    assert.ok(listRes.json.since_seen.batches >= 1);

    // Chain and rebuildViews stay 100% clean.
    assert.equal(d.store.verifyChain().ok, true);
    assert.deepEqual(d.store.rebuildViews().changed, []);
  } finally {
    await d.stop();
  }
});

test('kill and restart mid-batch: completed Scene 1 is never re-run, interrupted Scene 2 recovers, remaining Scene 3 finishes, and rebuildViews stays clean', { timeout: 120000 }, async () => {
  const dir = tmpDir('batch-restart');
  const dataDir = path.join(dir, 'data');
  const keyDir = path.join(dir, 'keys');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['tone.wav']);
  const writeScript = scriptWriter(scripts);

  const startD = () => startTestDaemon('batch-restart', {
    dataDir, keyDir, fcpWatch: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 30, plan: 30, agent: 30 } },
    batches: {
      retryDelayMs: () => 20,
      statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }),
      powerStatus: async () => ({ onBattery: false }),
    },
  });

  let d = await startD();
  let batchId;
  let asset;
  let s1Export;
  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'film', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('film').length === 1);
    asset = d.store.listAssets('film')[0].id;

    writeScript('r1.plan', [init(), result('Export clip 1.\nVersions: 1')]);
    const m1 = writeScript('r1', [
      init(),
      say('Export 1.', [['r1a', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'Scene 1 v1', ranges: [{ asset, in: 0, out: 1 }] }]]),
      result('Done 1.\nWhy: scene 1 done.'),
    ]);
    // Scene 2 hangs mid-make so we can stop/kill the daemon right while Scene 2 is live!
    writeScript('r2.plan', [init(), result('Export clip 2.\nVersions: 1')]);
    const m2 = writeScript('r2', [init(), { stub: 'hang' }]);
    writeScript('r3.plan', [init(), result('Export clip 3.\nVersions: 1')]);
    const m3 = writeScript('r3', [
      init(),
      say('Export 3.', [['r3a', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'Scene 3 v1', ranges: [{ asset, in: 2, out: 3 }] }]]),
      result('Done 3.\nWhy: scene 3 done.'),
    ]);

    const started = await ownerPost(d, 'batch', {
      action: 'start',
      project: 'film',
      title: 'Restart test',
      limits: { max_retries: 2, min_free_gb: 1 },
      policy: { auto_go: true, prerender: false },
      tasks: [
        { key: 't1', mode: 'agent', text: `Task 1 ${m1}` },
        { key: 't2', mode: 'agent', text: `Task 2 ${m2}` },
        { key: 't3', mode: 'agent', text: `Task 3 ${m3}` },
      ],
    });
    assert.equal(started.status, 201, started.text);
    batchId = started.json.ref;

    // Wait until t1 is done AND t2 is live in its make phase!
    await waitFor(async () => {
      const b = (await boardGet(d, `/api/board/batches/${batchId}`)).json;
      const t1 = b.tasks.find((t) => t.key === 't1');
      const t2 = b.tasks.find((t) => t.key === 't2');
      return t1?.status === 'done' && t2?.status === 'running' && fs.existsSync(path.join(scripts, 'r2.witness.json'));
    }, { timeoutMs: 30000, everyMs: 50 });

    const beforeStop = (await boardGet(d, `/api/board/batches/${batchId}`)).json;
    s1Export = beforeStop.tasks[0].exports[0];
    const s1Run = beforeStop.tasks[0].run;
    assert.ok(s1Export);

    // Simulate daemon kill/restart mid-batch!
    await d.stop();
    d = null;

    // Swap r2 so recovery succeeds on retry, and make r1 fail if it were ever re-run!
    writeScript('r1', [init(), { stub: 'exit', code: 9 }]);
    writeScript('r2', [
      init(),
      say('Export 2 recovered.', [['r2a', 'mcp__cut0__export_fcpxml', { project: 'film', name: 'Scene 2 recovered', ranges: [{ asset, in: 1, out: 2 }] }]]),
      result('Done 2.\nWhy: recovered cleanly.'),
    ]);

    d = await startD();
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${batchId}`)).json.status === 'done', { timeoutMs: 30000, everyMs: 100 });

    const final = (await boardGet(d, `/api/board/batches/${batchId}`)).json;
    assert.equal(final.status, 'done');
    assert.equal(final.stop_reason, 'finished');
    // Scene 1 was NOT re-run and kept its exact single export and single run!
    assert.equal(final.tasks[0].status, 'done');
    assert.equal(final.tasks[0].attempts, 1);
    assert.equal(final.tasks[0].run, s1Run);
    assert.deepEqual(final.tasks[0].exports, [s1Export]);
    // Scene 2 recovered (attempt 1 interrupted, attempt 2 done) and Scene 3 finished!
    assert.equal(final.tasks[1].status, 'done');
    assert.equal(final.tasks[1].attempts, 2);
    assert.equal(final.tasks[1].exports.length, 1);
    assert.equal(final.tasks[2].status, 'done');
    assert.equal(final.tasks[2].exports.length, 1);
    assert.equal(d.store.listExports('film').length, 3, 'exact 3 exports, zero duplicates');
    assert.equal(d.store.verifyChain().ok, true);
    assert.deepEqual(d.store.rebuildViews().changed, []);
  } finally {
    await d?.stop();
  }
});

test('ceilings and circuit breakers: max_cost_usd, max_consecutive_failures, max_runs, max_versions, max_minutes, min_free_gb, and on_battery pause/resume', { timeout: 120000 }, async () => {
  const dir = tmpDir('batch-ceilings');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['tone.wav']);
  const writeScript = scriptWriter(scripts);

  let freeGb = 50;
  let onBattery = false;
  const ka = fakeSpawner();
  const d = await startTestDaemon('batch-ceilings', {
    dataDir: path.join(dir, 'data'),
    fcpWatch: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
    keepAwake: { spawnFn: ka.spawnFn, exists: () => true },
    batches: {
      retryDelayMs: () => 15,
      batteryPollMs: 40,
      statfs: () => ({ bavail: BigInt(Math.floor(freeGb * 1024 * 1024)), bsize: 1024n }),
      powerStatus: async () => ({ onBattery }),
    },
  });

  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1);
    const asset = d.store.listAssets('demo')[0].id;

    // 1. max_cost_usd breach: task 1 costs $0.60 against $0.50 ceiling -> task 2 & 3 skipped!
    const expensive = writeScript('expensive', [init(), result('Costly answer.', { total_cost_usd: 0.6 })]);
    const cheap = writeScript('cheap', [init(), result('Cheap answer.', { total_cost_usd: 0.01 })]);
    const bCost = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Cost cap test',
      limits: { max_cost_usd: 0.5, min_free_gb: 1 },
      policy: { prerender: false },
      tasks: [
        { key: 'c1', mode: 'ask', text: `Cost 1 ${expensive}` },
        { key: 'c2', mode: 'ask', text: `Cost 2 ${cheap}` },
        { key: 'c3', mode: 'ask', text: `Cost 3 ${cheap}` },
      ],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bCost}`)).json.status === 'stopped', { timeoutMs: 15000, everyMs: 50 });
    const costView = (await boardGet(d, `/api/board/batches/${bCost}`)).json;
    assert.equal(costView.stop_reason, 'max_cost_usd');
    assert.equal(costView.tasks[0].status, 'done');
    assert.equal(costView.tasks[1].status, 'skipped');
    assert.equal(costView.tasks[1].reason, 'max_cost_usd');
    assert.equal(costView.tasks[2].status, 'skipped');

    // 2. max_consecutive_failures breach: 2 non-transient failures -> task 3 skipped!
    const failHard = writeScript('fail-hard', [init(), { stub: 'exit', code: 2 }]);
    const bFail = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Breaker test',
      limits: { max_consecutive_failures: 2, max_retries: 0, min_free_gb: 1 },
      policy: { prerender: false },
      tasks: [
        { key: 'f1', mode: 'ask', text: `Fail 1 ${failHard}` },
        { key: 'f2', mode: 'ask', text: `Fail 2 ${failHard}` },
        { key: 'f3', mode: 'ask', text: `Should skip ${cheap}` },
      ],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bFail}`)).json.status === 'stopped', { timeoutMs: 15000, everyMs: 50 });
    const failView = (await boardGet(d, `/api/board/batches/${bFail}`)).json;
    assert.equal(failView.stop_reason, 'max_consecutive_failures');
    assert.equal(failView.failures.length, 2);
    assert.equal(failView.tasks[2].status, 'skipped');
    assert.equal(failView.tasks[2].reason, 'max_consecutive_failures');

    // 3. max_versions breach: task 1 exports 1 version against max_versions: 1 -> task 2 skipped!
    writeScript('v1.plan', [init(), result('Export 1.\nVersions: 1')]);
    const v1Mark = writeScript('v1', [
      init(),
      say('Export.', [['va', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'ver1', ranges: [{ asset, in: 0, out: 1 }] }]]),
      result('Exported 1.'),
    ]);
    const bVer = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Versions cap test',
      limits: { max_versions: 1, min_free_gb: 1 },
      policy: { prerender: false },
      tasks: [
        { key: 'v1', mode: 'agent', text: `Ver 1 ${v1Mark}` },
        { key: 'v2', mode: 'ask', text: `Ver 2 ${cheap}` },
      ],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bVer}`)).json.status === 'stopped', { timeoutMs: 15000, everyMs: 50 });
    const verView = (await boardGet(d, `/api/board/batches/${bVer}`)).json;
    assert.equal(verView.stop_reason, 'max_versions');
    assert.equal(verView.tasks[1].status, 'skipped');

    // 4. min_free_gb breach: low disk stops before dispatching task 1!
    freeGb = 2;
    const bDisk = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Disk floor test',
      limits: { min_free_gb: 5 },
      policy: { prerender: false },
      tasks: [{ key: 'd1', mode: 'ask', text: `Disk 1 ${cheap}` }],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bDisk}`)).json.status === 'stopped', { timeoutMs: 10000, everyMs: 50 });
    const diskView = (await boardGet(d, `/api/board/batches/${bDisk}`)).json;
    assert.equal(diskView.stop_reason, 'min_free_gb');
    assert.equal(diskView.tasks[0].status, 'skipped');
    freeGb = 50;

    // 5. on_battery: 'pause' pauses dispatch while on battery (and releases keep-awake!), then resumes when AC returns!
    onBattery = true;
    const bBatt = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Battery pause test',
      limits: { min_free_gb: 1 },
      policy: { on_battery: 'pause', keep_awake: true, prerender: false },
      tasks: [{ key: 'b1', mode: 'ask', text: `Battery 1 ${cheap}` }],
    })).json.ref;
    await waitFor(async () => {
      const v = (await boardGet(d, `/api/board/batches/${bBatt}`)).json;
      return v.status === 'paused' && v.pause_reason === 'battery';
    }, { timeoutMs: 10000, everyMs: 30 });
    assert.equal(d.keepAwake.active, false, 'keep-awake released while paused on battery');
    onBattery = false;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bBatt}`)).json.status === 'done', { timeoutMs: 10000, everyMs: 30 });
    assert.equal(d.keepAwake.active, false, 'keep-awake released after battery-resumed batch completes');
  } finally {
    await d.stop();
  }
});

test('dependency after[] ordering, cascade skip on blocked/failed dependency, pause/resume, and owner stop', { timeout: 60000 }, async () => {
  const dir = tmpDir('batch-deps');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['tone.wav']);
  const writeScript = scriptWriter(scripts);

  const d = await startTestDaemon('batch-deps', {
    dataDir: path.join(dir, 'data'),
    fcpWatch: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
    batches: {
      retryDelayMs: () => 15,
      statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }),
      powerStatus: async () => ({ onBattery: false }),
    },
  });

  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1);

    const okMark = writeScript('dep-ok', [init(), result('Ok.')]);
    const failMark = writeScript('dep-fail', [init(), { stub: 'exit', code: 3 }]);
    const hangMark = writeScript('dep-hang', [init(), { stub: 'hang' }]);

    // DAG:
    //   a (succeeds) -> b (after: ['a'], succeeds)
    //   x (fails) -> y (after: ['x'], cascade skips) -> z (after: ['y'], cascade skips)
    //   w (independent, succeeds)
    const bDep = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Dependency DAG',
      limits: { max_consecutive_failures: 5, max_retries: 0, min_free_gb: 1 },
      policy: { prerender: false },
      tasks: [
        { key: 'b', mode: 'ask', text: `B ${okMark}`, after: ['a'] },
        { key: 'a', mode: 'ask', text: `A ${okMark}` },
        { key: 'x', mode: 'ask', text: `X ${failMark}` },
        { key: 'y', mode: 'ask', text: `Y ${okMark}`, after: ['x'] },
        { key: 'z', mode: 'ask', text: `Z ${okMark}`, after: ['y'] },
        { key: 'w', mode: 'ask', text: `W ${okMark}` },
      ],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bDep}`)).json.status === 'done', { timeoutMs: 20000, everyMs: 50 });
    const depView = (await boardGet(d, `/api/board/batches/${bDep}`)).json;
    const byKey = Object.fromEntries(depView.tasks.map((t) => [t.key, t]));
    assert.equal(byKey.a.status, 'done');
    assert.equal(byKey.b.status, 'done');
    assert.ok(byKey.a.ended_at <= byKey.b.started_at, 'b started after a finished');
    assert.equal(byKey.x.status, 'failed');
    assert.equal(byKey.y.status, 'skipped');
    assert.match(byKey.y.reason, /x/);
    assert.equal(byKey.z.status, 'skipped');
    assert.match(byKey.z.reason, /y/);
    assert.equal(byKey.w.status, 'done');

    // Owner stop while task 1 is live stops live task and marks queued task 2 stopped.
    const bStop = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Stop mid-run',
      limits: { min_free_gb: 1 },
      policy: { prerender: false },
      tasks: [
        { key: 'live-1', mode: 'ask', text: `Hang ${hangMark}` },
        { key: 'queued-2', mode: 'ask', text: `Queued ${okMark}` },
      ],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bStop}`)).json.tasks[0].status === 'running', { timeoutMs: 10000, everyMs: 30 });
    const stopRes = await ownerPost(d, 'batch', { action: 'stop', batch: bStop });
    assert.equal(stopRes.status, 201, stopRes.text);
    const stopped = (await boardGet(d, `/api/board/batches/${bStop}`)).json;
    assert.equal(stopped.status, 'stopped');
    assert.equal(stopped.stop_reason, 'owner_stopped');
    assert.equal(stopped.tasks[0].status, 'stopped');
    assert.equal(stopped.tasks[1].status, 'stopped');
  } finally {
    await d.stop();
  }
});

test('validation rejects unknown fields, cycles, duplicate keys, bad refs; passkey required when enrolled; agents get 403 everywhere', async () => {
  const dir = tmpDir('batch-security');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['tone.wav']);
  const writeScript = scriptWriter(scripts);

  const d = await startTestDaemon('batch-security', {
    dataDir: path.join(dir, 'data'),
    fcpWatch: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
    batches: {
      statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }),
      powerStatus: async () => ({ onBattery: false }),
    },
  });

  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1);
    const agentTok = await mint(d, 'lane-untrusted');

    // Contract checks: batch is in OWNER_KINDS and OWNER_ONLY, never in AGENT_KINDS or RELAYED_KINDS.
    assert.ok(OWNER_KINDS.includes('batch'));
    assert.ok(OWNER_ONLY.includes('batch'));
    assert.ok(!AGENT_KINDS.includes('batch'));
    assert.ok(!RELAYED_KINDS.includes('batch'));

    // Validation checks: unknownFields, cycles, duplicate keys, past stop_at, bad limits/policy.
    const bads = [
      { action: 'start', project: 'demo', title: 'Bad extra', extra_field: 1, tasks: [{ key: 'a', mode: 'ask', text: 'hi' }] },
      { action: 'start', project: 'demo', title: 'Bad limit key', limits: { bogus: 1 }, tasks: [{ key: 'a', mode: 'ask', text: 'hi' }] },
      { action: 'start', project: 'demo', title: 'Bad policy key', policy: { bogus: true }, tasks: [{ key: 'a', mode: 'ask', text: 'hi' }] },
      { action: 'start', project: 'demo', title: 'Bad task key', tasks: [{ key: 'a', mode: 'ask', text: 'hi', bogus: 1 }] },
      { action: 'start', project: 'demo', title: 'Dup keys', tasks: [{ key: 'a', mode: 'ask', text: '1' }, { key: 'a', mode: 'ask', text: '2' }] },
      { action: 'start', project: 'demo', title: 'Self dep', tasks: [{ key: 'a', mode: 'ask', text: '1', after: ['a'] }] },
      { action: 'start', project: 'demo', title: 'Missing dep', tasks: [{ key: 'a', mode: 'ask', text: '1', after: ['nope'] }] },
      { action: 'start', project: 'demo', title: 'Cycle', tasks: [{ key: 'a', mode: 'ask', text: '1', after: ['b'] }, { key: 'b', mode: 'ask', text: '2', after: ['a'] }] },
      { action: 'start', project: 'demo', title: 'Past stop_at', stop_at: '2020-01-01T00:00:00Z', tasks: [{ key: 'a', mode: 'ask', text: '1' }] },
      { action: 'start', project: 'demo', title: 'Negative cost', limits: { max_cost_usd: -1 }, tasks: [{ key: 'a', mode: 'ask', text: '1' }] },
      { action: 'start', project: 'demo', title: 'Bad battery', policy: { on_battery: 'hibernate' }, tasks: [{ key: 'a', mode: 'ask', text: '1' }] },
      { action: 'start', project: 'demo', title: 'Empty tasks', tasks: [] },
    ];
    for (const body of bads) {
      const r = await ownerPost(d, 'batch', body);
      assert.equal(r.status, 422, `${body.title}: got ${r.status} ${r.text}`);
    }

    // Agent token gets 403 on every batch and seen route; forged board headers get 401.
    for (const [method, p, body] of [
      ['GET', '/api/board/batches?project=demo'],
      ['GET', '/api/board/batches/bt1'],
      ['POST', '/api/board/seen', { project: 'demo' }],
      ['POST', '/api/owner/begin', { ops: [{ op: 'batch', action: 'start', project: 'demo', title: 'hack', tasks: [{ key: 'a', mode: 'ask', text: 'x' }] }] }],
    ]) {
      const rAgent = await request(`${d.api}${p}`, { method, headers: bearer(agentTok), ...(body ? { body } : {}) });
      assert.equal(rAgent.status, 403, `agent ${method} ${p}: ${rAgent.status}`);
      const rLead = await request(`${d.api}${p}`, { method, headers: bearer(d.leadToken), ...(body ? { body } : {}) });
      assert.equal(rLead.status, 403, `lead ${method} ${p}: ${rLead.status}`);
      const rForged = await request(`http://127.0.0.1:${d.port}${p}`, { method, headers: forged(d), ...(body ? { body } : {}) });
      assert.equal(rForged.status, 401, `forged ${method} ${p}: ${rForged.status}`);
    }

    // Direct SQLite insert of batch or batch_state as agent is refused by DB triggers!
    assert.throws(() => d.store.db.prepare(`INSERT INTO events (time, schema, kind, project, actor, actor_type, derived_from, class, payload, prev, hash)
      VALUES ('t', 1, 'batch', 'demo', 'lane-untrusted', 'agent', '[]', 'P', '{}', 'x', 'y')`).run(), /owner|may not write/);
    assert.throws(() => d.store.db.prepare(`INSERT INTO events (time, schema, kind, project, actor, actor_type, derived_from, class, payload, prev, hash)
      VALUES ('t', 1, 'batch_state', 'demo', 'lane-untrusted', 'agent', '[]', 'D', '{}', 'x', 'y')`).run(), /may not write/);

    // Enrol a passkey: batch start & stop now REQUIRE a passkey signature!
    const auth = softAuthenticator();
    const post = (p, body) => request(`http://127.0.0.1:${d.port}${p}`, { method: 'POST', body, headers: board(d) });
    const pb = await post('/api/owner/passkey/begin', {});
    assert.equal(pb.status, 200);
    const userId = pb.json.publicKey.user.id;
    const pf = await post('/api/owner/passkey/finish', { response: auth.register({ challenge: pb.json.publicKey.challenge, origin: d.origin }) });
    assert.equal(pf.status, 201);

    const hangMark = writeScript('pk-hang', [init(), { stub: 'hang' }]);
    const startOp = { op: 'batch', action: 'start', project: 'demo', title: 'Signed batch', policy: { prerender: false }, tasks: [{ key: 'a', mode: 'ask', text: `Signed ${hangMark}` }] };
    // Session-only finish is refused 401 passkey-required.
    const b1 = await post('/api/owner/begin', { ops: [startOp] });
    assert.equal(b1.status, 200);
    assert.equal(b1.json.sign, 'passkey');
    const unsigned = await post('/api/owner/finish', { challenge: b1.json.challenge, events: b1.json.events });
    assert.equal(unsigned.status, 401, unsigned.text);
    assert.equal(unsigned.json.problems[0].code, 'passkey-required');

    // Signed start succeeds 201!
    const b2 = await post('/api/owner/begin', { ops: [startOp] });
    const a2 = auth.assert({ challenge: b2.json.publicKey.challenge, origin: d.origin, userHandle: userId });
    const fin2 = await post('/api/owner/finish', { challenge: b2.json.challenge, events: b2.json.events, assertion: a2 });
    assert.equal(fin2.status, 201, fin2.text);
    const btId = fin2.json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${btId}`)).json.tasks[0].status === 'running', { timeoutMs: 10000, everyMs: 30 });

    // Unsigned stop is refused 401; signed stop succeeds 201!
    const sb1 = await post('/api/owner/begin', { ops: [{ op: 'batch', action: 'stop', batch: btId }] });
    assert.equal((await post('/api/owner/finish', { challenge: sb1.json.challenge, events: sb1.json.events })).status, 401);
    const sb2 = await post('/api/owner/begin', { ops: [{ op: 'batch', action: 'stop', batch: btId }] });
    const sa2 = auth.assert({ challenge: sb2.json.publicKey.challenge, origin: d.origin, userHandle: userId });
    const sfin = await post('/api/owner/finish', { challenge: sb2.json.challenge, events: sb2.json.events, assertion: sa2 });
    assert.equal(sfin.status, 201, sfin.text);
    assert.equal((await boardGet(d, `/api/board/batches/${btId}`)).json.status, 'stopped');

    // POST /api/board/seen works with session alone even with a passkey enrolled (local UI watermark).
    const seenRes = await post('/api/board/seen', { project: 'demo' });
    assert.equal(seenRes.status, 200, seenRes.text);
    assert.equal(seenRes.json.since_seen.exports, 0);
  } finally {
    await d.stop();
  }
});

test('owner_seen watermark, since_seen counts on /api/board/state and /api/board/batches, and DB upgrade from pre-batch schema', async () => {
  const dir = tmpDir('batch-seen-upgrade');
  const dataDir = path.join(dir, 'data');
  const keyDir = path.join(dir, 'keys');
  const footage = path.join(dir, 'footage');
  await makeMedia(footage, ['tone.wav']);

  // First create a DB with existing events, then drop batches/batch_tasks/owner_seen to simulate an older DB!
  const dbFile = path.join(dir, 'upgrade.db');
  const oldStore = openStore(dbFile);
  oldStore.createProject(DAEMON, { id: 'legacy', title: 'Legacy' });
  oldStore.propose(agentActor('lane-old'), 'legacy', [{ subject: 'project', predicate: 'mood', value: 'warm' }]);
  oldStore.db.exec('DROP TABLE IF EXISTS batches; DROP TABLE IF EXISTS batch_tasks; DROP TABLE IF EXISTS owner_seen;');
  oldStore.close();

  const upgraded = openStore(dbFile);
  assert.equal(upgraded.verifyChain().ok, true);
  assert.deepEqual(upgraded.rebuildViews().changed, []);
  assert.equal(upgraded.sinceSeen('legacy').event_id, 0);
  assert.ok(upgraded.sinceSeen('legacy').events >= 1);
  upgraded.markSeen('legacy');
  assert.equal(upgraded.sinceSeen('legacy').events, 0);
  assert.deepEqual(upgraded.rebuildViews().changed, [], 'owner_seen survives rebuildViews');
  assert.equal(upgraded.sinceSeen('legacy').events, 0);
  upgraded.close();

  // Also verify upgrading a DB whose batches table predates last_event rebuilds cleanly.
  const preLastEventDb = openStore(dbFile);
  preLastEventDb.db.exec('DROP TABLE batches; CREATE TABLE batches (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, actor TEXT NOT NULL, title TEXT NOT NULL, stop_at TEXT, limits TEXT NOT NULL, policy TEXT NOT NULL, status TEXT NOT NULL, stop_reason TEXT, pause_reason TEXT, started_at TEXT NOT NULL, ended_at TEXT, updated_at TEXT NOT NULL, runs_count INTEGER NOT NULL DEFAULT 0, versions_count INTEGER NOT NULL DEFAULT 0, reported_cost_usd REAL NOT NULL DEFAULT 0, consecutive_failures INTEGER NOT NULL DEFAULT 0);');
  preLastEventDb.close();
  const upgraded2 = openStore(dbFile);
  assert.equal(upgraded2.db.prepare('PRAGMA table_info(batches)').all().some((c) => c.name === 'last_event'), true);
  assert.equal(upgraded2.verifyChain().ok, true);
  assert.deepEqual(upgraded2.rebuildViews().changed, []);
  upgraded2.close();

  // Daemon-level POST /api/board/seen + since_seen across restart.
  let d = await startTestDaemon('seen-1', { dataDir, keyDir, fcpWatch: false });
  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1);
    const clip = d.store.listAssets('demo')[0].id;
    assert.equal((await tool(d, d.leadToken, 'export_fcpxml', { project: 'demo', name: 'e1', ranges: [{ asset: clip, in: 0, out: 1 }] })).status, 201);

    const beforeSeen = (await boardGet(d, '/api/board/state?project=demo')).json;
    assert.equal(beforeSeen.since_seen.event_id, 0);
    assert.equal(beforeSeen.since_seen.exports, 1);

    const mark = await request(`http://127.0.0.1:${d.port}/api/board/seen`, { method: 'POST', body: { project: 'demo' }, headers: board(d) });
    assert.equal(mark.status, 200, mark.text);
    assert.equal(mark.json.since_seen.exports, 0);
    const seenAt = mark.json.seen.event_id;
    assert.ok(seenAt > 0);

    // Unknown field on /api/board/seen is refused 422.
    assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/seen`, { method: 'POST', body: { project: 'demo', bogus: 1 }, headers: board(d) })).status, 422);

    // New export after seen increments since_seen.exports to 1.
    assert.equal((await tool(d, d.leadToken, 'export_fcpxml', { project: 'demo', name: 'e2', ranges: [{ asset: clip, in: 1, out: 2 }] })).status, 201);
    const afterWork = (await boardGet(d, '/api/board/state?project=demo')).json;
    assert.equal(afterWork.since_seen.event_id, seenAt);
    assert.equal(afterWork.since_seen.exports, 1);

    const batchesRead = (await boardGet(d, '/api/board/batches?project=demo')).json;
    assert.equal(batchesRead.since_seen.event_id, seenAt);
    assert.equal(batchesRead.since_seen.exports, 1);

    // Restart daemon: owner_seen persists cleanly!
    await d.stop();
    d = null;
    d = await startTestDaemon('seen-2', { dataDir, keyDir, fcpWatch: false });
    const afterRestart = (await boardGet(d, '/api/board/state?project=demo')).json;
    assert.equal(afterRestart.since_seen.event_id, seenAt);
    assert.equal(afterRestart.since_seen.exports, 1);
    assert.equal(d.store.verifyChain().ok, true);
  } finally {
    await d?.stop();
  }
});

test('batch plan ruling-conflict parking, auto_go:false, owner-held scene blocker, max_runs/max_minutes/stop_at ceilings, pause/resume, prerender holds, and live stream events', { timeout: 120000 }, async () => {
  const dir = tmpDir('batch-extra');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['clip30.mp4']);
  const writeScript = scriptWriter(scripts);

  let clockOffsetMs = 0;
  const d = await startTestDaemon('batch-extra', {
    dataDir: path.join(dir, 'data'),
    footage: [footage],
    fcpWatch: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
    batches: {
      now: () => Date.now() + clockOffsetMs,
      retryDelayMs: () => 15,
      statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }),
      powerStatus: async () => ({ onBattery: false }),
    },
  });

  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => { const j = d.store.jobSummary('demo'); return d.store.listAssets('demo').length === 1 && j.total > 0 && j.idle; }, { timeoutMs: 60000 });
    const clip = d.store.listAssets('demo')[0].id;

    // Create scenes: HeldScene (with owner-set held on current branch), ConflictScene, ManualScene, OkScene.
    const sc = {};
    for (const name of ['HeldScene', 'ConflictScene', 'ManualScene', 'OkScene']) {
      assert.equal((await ownerPost(d, 'scene', { project: 'demo', action: 'add', name })).status, 201);
      sc[name] = d.store.sceneFor('demo', name).id;
    }
    const lane = await mint(d, 'lane-prep');
    const br = await tool(d, lane, 'propose', {
      project: 'demo',
      branches: [{ scene: sc.HeldScene, label: 'cur-v1', rationale: 'baseline', ranges: [{ asset: clip, in: 0, out: 2 }] }],
    });
    assert.equal(br.status, 201, br.text);
    const heldBranchId = br.json.records.branches[0];
    assert.equal((await ownerPost(d, 'version_state', { project: 'demo', branch: heldBranchId, held: 'waiting on STILL-PHOTO' })).status, 201);

    const noId = (await ownerPost(d, 'precedent', { project: 'demo', kind: 'rejection', scope: 'rule', topics: ['pace'], text: 'No short shots on clip.' })).json.ref;
    assert.equal((await ownerPost(d, 'check', { project: 'demo', measure: 'shot.length', min: 2, asset: clip, precedent: noId })).status, 201);

    // Connect a stream client to verify batch and batch_state events flow over SSE!
    const streamChunks = [];
    const { Writable } = await import('node:stream');
    const sink = new Writable({ write(c, _e, cb) { streamChunks.push(c.toString('utf8')); cb(); } });
    d.stream.attach(sink);

    // 1. Plan ruling-conflict + owner-held scene + independent ok task in one batch.
    writeScript('bconf.plan', [init(), result(`Trim cut0://range/${clip}/0-1 despite ${noId}.\nVersions: 1`)]);
    const bconfMark = writeScript('bconf', [init(), result('Should not spawn make.')]);
    writeScript('bok.plan', [init(), result('Trim clip cleanly to 3 s.\nVersions: 1')]);
    const bokMark = writeScript('bok', [
      init(),
      say('Export valid 3s.', [['bk1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'ok-3s', ranges: [{ asset: clip, in: 0, out: 3 }] }]]),
      result('Done 3s.\nWhy: meets check.'),
    ]);
    const b1 = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Blockers pass',
      limits: { min_free_gb: 1 },
      policy: { auto_go: true, park_on_ruling_conflict: true, prerender: false },
      tasks: [
        { key: 'held-task', scene: sc.HeldScene, mode: 'agent', text: `Work held ${bokMark}` },
        { key: 'conf-task', scene: sc.ConflictScene, mode: 'agent', text: `Work conflict ${bconfMark}` },
        { key: 'ok-task', scene: sc.OkScene, mode: 'agent', text: `Work ok ${bokMark}` },
      ],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${b1}`)).json.status === 'done', { timeoutMs: 20000, everyMs: 50 });
    const v1 = (await boardGet(d, `/api/board/batches/${b1}`)).json;
    const t1 = Object.fromEntries(v1.tasks.map((t) => [t.key, t]));
    assert.equal(t1['held-task'].status, 'blocked');
    assert.equal(t1['held-task'].reason, 'held');
    assert.equal(t1['held-task'].held, 'waiting on STILL-PHOTO');
    assert.equal(t1['conf-task'].status, 'blocked');
    assert.equal(t1['conf-task'].reason, 'ruling-conflict');
    assert.deepEqual(t1['conf-task'].rulings, [noId]);
    assert.equal(fs.existsSync(path.join(scripts, 'bconf.witness.json')), false, 'conflicting make phase never ran');
    assert.equal(t1['ok-task'].status, 'done');

    // Verify stream emitted batch + batch_state events!
    await waitFor(() => streamChunks.join('').includes('"kind":"batch"') && streamChunks.join('').includes('"kind":"batch_state"'), { timeoutMs: 5000, everyMs: 20 });
    sink.destroy();

    // 2. auto_go: false parks planned task as waiting on owner without running make.
    writeScript('man.plan', [init(), result('Plan only.\nVersions: 1')]);
    const manMark = writeScript('man', [init(), result('Should not run.')]);
    const bMan = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Manual go policy',
      limits: { min_free_gb: 1 },
      policy: { auto_go: false, prerender: false },
      tasks: [{ key: 'm1', scene: sc.ManualScene, mode: 'agent', text: `Manual ${manMark}` }],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bMan}`)).json.status === 'done', { timeoutMs: 15000, everyMs: 50 });
    const vMan = (await boardGet(d, `/api/board/batches/${bMan}`)).json;
    assert.equal(vMan.tasks[0].status, 'blocked');
    assert.equal(vMan.tasks[0].reason, 'plan-waiting');
    assert.ok(vMan.waiting_on_owner.some((w) => w.kind === 'plan' && w.task_key === 'm1'));
    assert.equal(fs.existsSync(path.join(scripts, 'man.witness.json')), false);

    // 3. max_runs ceiling: max_runs = 1 -> task 2 skipped with stop_reason max_runs.
    const askOk = writeScript('ask-ok', [init(), result('Answered.')]);
    const bRuns = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Max runs',
      limits: { max_runs: 1, min_free_gb: 1 },
      policy: { prerender: false },
      tasks: [
        { key: 'r1', mode: 'ask', text: `R1 ${askOk}` },
        { key: 'r2', mode: 'ask', text: `R2 ${askOk}` },
      ],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bRuns}`)).json.status === 'stopped', { timeoutMs: 15000, everyMs: 50 });
    const vRuns = (await boardGet(d, `/api/board/batches/${bRuns}`)).json;
    assert.equal(vRuns.stop_reason, 'max_runs');
    assert.equal(vRuns.tasks[0].status, 'done');
    assert.equal(vRuns.tasks[1].status, 'skipped');

    // 4. max_minutes and stop_at ceilings via injectable clock.
    const slowAsk = writeScript('slow-ask', [init(), { stub: 'sleep', ms: 120 }, result('Slow done.')]);
    const stopAtIso = new Date(Date.now() + 60000).toISOString();
    const bStopAt = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Stop-at test',
      stop_at: stopAtIso,
      limits: { min_free_gb: 1 },
      policy: { prerender: false },
      tasks: [
        { key: 'sa1', mode: 'ask', text: `SA1 ${slowAsk}` },
        { key: 'sa2', mode: 'ask', text: `SA2 ${askOk}` },
      ],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bStopAt}`)).json.tasks[0].status === 'running', { timeoutMs: 10000, everyMs: 20 });
    clockOffsetMs = 120000; // jump past stop_at while task 1 finishes!
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bStopAt}`)).json.status === 'stopped', { timeoutMs: 15000, everyMs: 50 });
    assert.equal((await boardGet(d, `/api/board/batches/${bStopAt}`)).json.stop_reason, 'stop_at');
    clockOffsetMs = 0;

    // 4b. max_minutes ceiling via injectable clock.
    const bMaxMin = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Max-minutes test',
      limits: { max_minutes: 0.5, min_free_gb: 1 },
      policy: { prerender: false },
      tasks: [
        { key: 'mm1', mode: 'ask', text: `MM1 ${slowAsk}` },
        { key: 'mm2', mode: 'ask', text: `MM2 ${askOk}` },
      ],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bMaxMin}`)).json.tasks[0].status === 'running', { timeoutMs: 10000, everyMs: 20 });
    clockOffsetMs = 60000; // 1 min elapsed > 0.5 min ceiling!
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bMaxMin}`)).json.status === 'stopped', { timeoutMs: 15000, everyMs: 50 });
    assert.equal((await boardGet(d, `/api/board/batches/${bMaxMin}`)).json.stop_reason, 'max_minutes');
    assert.equal((await boardGet(d, `/api/board/batches/${bMaxMin}`)).json.tasks[1].status, 'skipped');
    clockOffsetMs = 0;

    // 5. Pause and resume mid-batch.
    const bPR = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Pause resume',
      limits: { min_free_gb: 1 },
      policy: { prerender: false },
      tasks: [
        { key: 'p1', mode: 'ask', text: `P1 ${slowAsk}` },
        { key: 'p2', mode: 'ask', text: `P2 ${askOk}` },
      ],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bPR}`)).json.tasks[0].status === 'running', { timeoutMs: 10000, everyMs: 20 });
    assert.equal((await ownerPost(d, 'batch', { action: 'pause', batch: bPR })).status, 201);
    await waitFor(async () => {
      const v = (await boardGet(d, `/api/board/batches/${bPR}`)).json;
      return v.status === 'paused' && v.tasks[0].status === 'done' && v.tasks[1].status === 'queued';
    }, { timeoutMs: 15000, everyMs: 30 });
    assert.equal((await ownerPost(d, 'batch', { action: 'resume', batch: bPR })).status, 201);
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bPR}`)).json.status === 'done', { timeoutMs: 15000, everyMs: 50 });
    assert.equal((await boardGet(d, `/api/board/batches/${bPR}`)).json.tasks[1].status, 'done');

    // 6. Prerender NEVER bypasses owner holds:
    //    (a) An export created while clip is held has only a gap (no picture) -> still status 'none', 'no picture'.
    //    (b) An export created BEFORE clip was held (b1's ok-task) becomes still status 'none', why 'held' once the hold is applied!
    assert.equal((await ownerPost(d, 'hold', { asset: clip, hold: true, project: 'demo' })).status, 201);
    const b1AfterHold = (await boardGet(d, `/api/board/batches/${b1}`)).json;
    const okVerAfterHold = b1AfterHold.ready_versions.flatMap((g) => g.versions).find((v) => v.task_key === 'ok-task');
    assert.equal(okVerAfterHold.still.status, 'none', 'holding clip invalidates still readiness');
    assert.equal(okVerAfterHold.still.why, 'held');

    writeScript('held-pre.plan', [init(), result('Export held clip.\nVersions: 1')]);
    const hpMark = writeScript('held-pre', [
      init(),
      say('Export.', [['hp1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'held-exp', ranges: [{ asset: clip, in: 0, out: 3 }] }]]),
      result('Done held.'),
    ]);
    const bHeld = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Prerender hold check',
      limits: { min_free_gb: 1 },
      policy: { auto_go: true, prerender: true },
      tasks: [{ key: 'h1', mode: 'agent', text: `Held ${hpMark}` }],
    })).json.ref;
    await waitFor(async () => (await boardGet(d, `/api/board/batches/${bHeld}`)).json.status === 'done', { timeoutMs: 20000, everyMs: 50 });
    await d.previews.idle();
    const heldDigest = (await boardGet(d, `/api/board/batches/${bHeld}`)).json;
    assert.equal(heldDigest.ready_versions.length, 1);
    const heldVer = heldDigest.ready_versions[0].versions[0];
    assert.equal(heldVer.still.status, 'none', 'held asset never renders a still');
    assert.equal(heldVer.still.why, 'no picture');

    // 7. Data class consistency: batch_state events carrying plan_lines or free-text held/reason must be Class 'P'.
    const planStateEvents = d.store.db.prepare("SELECT id, class, payload FROM events WHERE kind = 'batch_state'").all();
    assert.ok(planStateEvents.length > 0);
    for (const ev of planStateEvents) {
      const p = JSON.parse(ev.payload);
      const hasPlan = Array.isArray(p.milestone?.plan_lines) && p.milestone.plan_lines.length > 0;
      const hasHeld = typeof p.held === 'string' && p.held.length > 0;
      if (hasPlan || hasHeld) {
        assert.equal(ev.class, 'P', `batch_state event ${ev.id} carrying plan_lines/held must be class P`);
      }
    }
  } finally {
    await d.stop();
  }
});

test('async powerStatus() race never overrides owner batch pause or batch stop, and replay guards terminal/owner states', { timeout: 60000 }, async () => {
  const dir = tmpDir('batch-power-race');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['clip30.mp4']);
  const writeScript = scriptWriter(scripts);

  let pendingPowerResolve = null;
  let powerCalls = 0;
  let defaultOnBattery = false;
  const powerStatus = () => {
    powerCalls += 1;
    if (pendingPowerResolve === 'ARM') {
      return new Promise((resolve) => { pendingPowerResolve = resolve; });
    }
    return Promise.resolve({ onBattery: defaultOnBattery });
  };

  const d = await startTestDaemon('batch-power-race', {
    dataDir: path.join(dir, 'data'),
    footage: [footage],
    fcpWatch: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 30, plan: 30, agent: 30 } },
    batches: {
      statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }),
      powerStatus,
      batteryPollMs: 40,
    },
  });

  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1 && d.store.jobSummary('demo').idle, { timeoutMs: 30000 });
    const askOk = writeScript('pwr-ok', [init(), result('Done.')]);

    // 1. Race against owner batch pause: arm deferred powerStatus, start batch, pause while awaiting, then resolve onBattery: true.
    pendingPowerResolve = 'ARM';
    const bPause = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Race pause',
      limits: { min_free_gb: 1 },
      policy: { on_battery: 'pause', prerender: false },
      tasks: [{ key: 't1', mode: 'ask', text: `One ${askOk}` }],
    })).json.ref;
    await waitFor(() => typeof pendingPowerResolve === 'function', { timeoutMs: 5000, everyMs: 10 });
    assert.equal((await ownerPost(d, 'batch', { action: 'pause', batch: bPause })).status, 201);
    const resolvePause = pendingPowerResolve;
    pendingPowerResolve = null;
    defaultOnBattery = false; // AC returns immediately
    resolvePause({ onBattery: true });

    await new Promise((r) => setTimeout(r, 200));
    const afterPause = (await boardGet(d, `/api/board/batches/${bPause}`)).json;
    assert.equal(afterPause.status, 'paused', 'owner pause must hold');
    assert.equal(afterPause.pause_reason, 'owner', 'battery check must NOT overwrite owner pause_reason');
    assert.equal(afterPause.tasks[0].status, 'queued', 'owner-paused batch must NEVER auto-resume on AC return');

    // 2. Race against owner batch stop: arm deferred powerStatus, start batch, stop while awaiting, then resolve onBattery: true.
    pendingPowerResolve = 'ARM';
    const bStop = (await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Race stop',
      limits: { min_free_gb: 1 },
      policy: { on_battery: 'pause', prerender: false },
      tasks: [{ key: 't1', mode: 'ask', text: `Two ${askOk}` }],
    })).json.ref;
    await waitFor(() => typeof pendingPowerResolve === 'function', { timeoutMs: 5000, everyMs: 10 });
    assert.equal((await ownerPost(d, 'batch', { action: 'stop', batch: bStop })).status, 201);
    const resolveStop = pendingPowerResolve;
    pendingPowerResolve = null;
    defaultOnBattery = false;
    resolveStop({ onBattery: true });

    await new Promise((r) => setTimeout(r, 200));
    const afterStop = (await boardGet(d, `/api/board/batches/${bStop}`)).json;
    assert.equal(afterStop.status, 'stopped', 'stopped batch must NEVER be resurrected to paused or done');
    assert.equal(afterStop.stop_reason, 'owner_stopped');

    // 3. Replay guard in applyBatches: even if a stale daemon batch_state event is recorded after owner stop/pause,
    //    both live apply and store.rebuildViews() keep stopped and owner-paused states intact.
    d.store.recordBatchState('demo', bStop, { op: 'batch', status: 'paused', pause_reason: 'battery' });
    d.store.recordBatchState('demo', bStop, { op: 'batch', status: 'running', pause_reason: null });
    d.store.recordBatchState('demo', bPause, { op: 'batch', status: 'paused', pause_reason: 'battery' });
    d.store.recordBatchState('demo', bPause, { op: 'batch', status: 'running', pause_reason: null });
    assert.equal(d.store.getBatch(bStop).status, 'stopped');
    assert.equal(d.store.getBatch(bPause).status, 'paused');
    assert.equal(d.store.getBatch(bPause).pause_reason, 'owner');
    assert.deepEqual(d.store.rebuildViews().changed, []);
    assert.equal(d.store.getBatch(bStop).status, 'stopped');
    assert.equal(d.store.getBatch(bPause).status, 'paused');
    assert.equal(d.store.getBatch(bPause).pause_reason, 'owner');
    assert.ok(powerCalls >= 2);
  } finally {
    await d.stop();
  }
});

test('250k-event scale benchmark: indexed sinceSeen(), GET /api/board/state, and GET /api/board/batches stay under 50 ms', { timeout: 90000 }, async () => {
  const dir = tmpDir('batch-scale-250k');
  const d = await startTestDaemon('batch-scale-250k', {
    dataDir: path.join(dir, 'data'),
    fcpWatch: false,
  });

  try {
    const db = d.store.db;
    const PROJECTS = 20;
    const TOTAL_EVENTS = 250000;
    const BATCHES = 50;
    const baseTime = '2026-01-01T00:00:00.000Z';

    // Seed 20 projects, 250,000 events, 50 batches, exports, posts, answers, scene_proposals directly in a transaction.
    const baseId = d.store.head().id;
    db.exec('BEGIN');
    const insProj = db.prepare('INSERT INTO projects (id, event, time, actor, title, last_worked) VALUES (?, ?, ?, ?, ?, ?)');
    for (let p = 0; p < PROJECTS; p++) {
      insProj.run(`proj${p}`, baseId + p + 1, baseTime, 'owner', `Project ${p}`, baseTime);
    }
    const insEv = db.prepare(`INSERT INTO events (id, time, schema, kind, project, actor, actor_type, actor_tool, actor_version, run, ref,
      about_asset, about_in, about_out, derived_from, class, payload, prev, hash)
      VALUES (?, ?, 1, 'observation', ?, 'cut0.meta', 'extractor', 'meta', '1', 'r1', NULL, NULL, NULL, NULL, '[]', 'D', '{}', '0', 'h')`);
    for (let i = 1; i <= TOTAL_EVENTS; i++) {
      insEv.run(baseId + i, baseTime, `proj${i % PROJECTS}`);
    }
    const insExp = db.prepare("INSERT INTO exports (id, event, time, project, author, name, file, sha256, data) VALUES (?, ?, ?, ?, 'lane1', 'cut', '/tmp/x.fcpxml', '0', '{}')");
    for (let i = 1; i <= 200; i++) {
      insExp.run(`x${i}`, baseId + i * 100, baseTime, `proj${i % PROJECTS}`);
    }
    const insPost = db.prepare("INSERT INTO posts (id, event, time, project, lane, kind, title, key, supersedes, superseded_by, data) VALUES (?, ?, ?, ?, 'lane1', 'decision', 'Q', ?, NULL, NULL, '{}')");
    const insAns = db.prepare("INSERT INTO answers (event, post, time, author, data) VALUES (?, ?, ?, 'owner', '{}')");
    for (let i = 1; i <= 120; i++) {
      insPost.run(`p${i}`, baseId + i * 200, baseTime, `proj${i % PROJECTS}`, `k${i}`);
      if (i % 2 === 0) insAns.run(baseId + i * 200 + 1, `p${i}`, baseTime);
    }
    const hasLastEvent = db.prepare('PRAGMA table_info(batches)').all().some((c) => c.name === 'last_event');
    assert.equal(hasLastEvent, true, 'batches table must have last_event column');
    const insBatch = db.prepare(`INSERT INTO batches (id, event, last_event, time, project, actor, title, stop_at, limits, policy, status,
      stop_reason, pause_reason, started_at, ended_at, updated_at, runs_count, versions_count, reported_cost_usd, consecutive_failures)
      VALUES (?, ?, ?, ?, ?, 'owner', 'Batch', NULL, '{}', '{}', 'done', 'finished', NULL, ?, ?, ?, 1, 1, 0.1, 0)`);
    const insTask = db.prepare(`INSERT INTO batch_tasks (batch, idx, key, scene, thread, role, mode, text, model, versions_max, after,
      status, attempts, run, runs, exports, cost_usd, reason, rulings, held, milestone, started_at, ended_at, updated_at)
      VALUES (?, 0, 't1', NULL, NULL, NULL, 'ask', 'hello', NULL, NULL, '[]', 'done', 1, NULL, '[]', '[]', 0.1, NULL, '[]', NULL, NULL, ?, ?, ?)`);
    for (let i = 1; i <= BATCHES; i++) {
      const evId = baseId + 200000 + i;
      insBatch.run(`bt${evId}`, evId, evId + 10, baseTime, `proj${i % PROJECTS}`, baseTime, baseTime, baseTime);
      insTask.run(`bt${evId}`, baseTime, baseTime, baseTime);
    }
    db.exec('COMMIT');

    // Check query plans without ANALYZE: covering indexes on events, exports, posts, and answers.
    const planOf = (sql, ...args) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => r.detail).join(' | ');
    const evPlan = planOf("SELECT count(*) FROM events WHERE project = ? AND id > ? AND class <> 'N'", 'proj0', 0);
    assert.ok(/USING COVERING INDEX events_proj_id/i.test(evPlan), `expected covering index on events, got: ${evPlan}`);
    const expPlan = planOf('SELECT count(*) FROM exports WHERE project = ? AND event > ?', 'proj0', 0);
    assert.ok(/USING COVERING INDEX exports_proj_event/i.test(expPlan), `expected covering index on exports, got: ${expPlan}`);
    const postPlan = planOf("SELECT count(*) FROM posts WHERE project = ? AND kind = 'decision' AND superseded_by IS NULL AND event > ? AND NOT EXISTS (SELECT 1 FROM answers WHERE answers.post = posts.id AND answers.author = 'owner')", 'proj0', 0);
    assert.ok(/posts_proj_kind_event/i.test(postPlan) && /answers_post_author/i.test(postPlan), `expected indexes on posts+answers, got: ${postPlan}`);

    // Warm once, then time worst-case (event_id = 0 across all 20 projects / 250k events / 50 batches).
    const timeWarmMedian = async (label, fn) => {
      const warm = await fn();
      assert.equal(warm.status, 200, `${label}: ${warm.status} ${warm.text?.slice(0, 200)}`);
      const runs = [];
      let last = warm;
      for (let i = 0; i < 3; i++) {
        const ts = performance.now();
        last = await fn();
        runs.push(performance.now() - ts);
        assert.equal(last.status, 200, `${label}: ${last.status}`);
      }
      const med = [...runs].sort((a, b) => a - b)[1];
      assert.ok(med < 50, `${label} median took ${med.toFixed(1)} ms (must be < 50 ms)`);
      return last;
    };

    d.store.sinceSeen('proj0');
    const t0 = performance.now();
    const s0 = d.store.sinceSeen('proj0');
    const singleMs = performance.now() - t0;
    assert.equal(s0.events, Math.floor(TOTAL_EVENTS / PROJECTS));
    assert.ok(singleMs < 50, `sinceSeen(proj0) took ${singleMs.toFixed(1)} ms (must be < 50 ms)`);

    const stateRes = await timeWarmMedian('GET /api/board/state', () => boardGet(d, '/api/board/state'));
    assert.equal(Object.keys(stateRes.json.since_seen).length, PROJECTS);

    const batchesRes = await timeWarmMedian('GET /api/board/batches', () => boardGet(d, '/api/board/batches'));
    assert.equal(batchesRes.json.batches.length, BATCHES);
    assert.equal(batchesRes.json.batches[0].updated_since_seen, true);
  } finally {
    await d.stop();
  }
});

test('background prerender promotes to owner QoS in place, never causes 429 for live agents, and lookupStill returns ready url', { timeout: 60000 }, async () => {
  const dir = tmpDir('batch-prerender-qos');
  const footage = path.join(dir, 'footage');
  await makeMedia(footage, ['clip30.mp4']);

  // First ingest media cleanly with loadLimit: Infinity, then restart with loadLimit: 0 so
  // runs.agents stalls on load while runs.owner renders immediately!
  const dataDir = path.join(dir, 'data');
  let d = await startTestDaemon('batch-prerender-qos', {
    dataDir,
    footage: [footage],
    fcpWatch: false,
  });

  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1 && d.store.jobSummary('demo').idle, { timeoutMs: 30000 });
    const clip = d.store.listAssets('demo')[0].id;
    const agentTok = await mint(d, 'editor', ['read', 'propose', 'export']);

    // Create 7 distinct exports (exceeding RENDERS_ALL = 6).
    const exportIds = [];
    for (let i = 0; i < 7; i++) {
      const start = Number((i * 0.4).toFixed(2));
      const end = Number((start + 0.35).toFixed(2));
      const ex = await tool(d, agentTok, 'export_fcpxml', { project: 'demo', name: `bg-${i}`, ranges: [{ asset: clip, in: start, out: end }] });
      assert.equal(ex.status, 201, ex.text);
      exportIds.push(ex.json.id);
    }

    await d.stop();
    d = await startTestDaemon('batch-prerender-qos', {
      dataDir,
      footage: [footage],
      fcpWatch: false,
      loadLimit: 0,
      pollMs: 50,
    });

    for (const id of exportIds) {
      d.previews.prerenderExport('demo', id);
    }

    // 1. Live agent requesting a fresh preview must NOT receive 429 even though 7 background prerenders are queued/running!
    const agentPrev = await tool(d, agentTok, 'preview', { project: 'demo', recipe: 'range', of: { asset: clip, in: 3.0, out: 3.5 } });
    assert.equal(agentPrev.status, 200, `agent must not get 429 from background prerenders: ${agentPrev.text}`);

    // 2. Owner requesting one of the queued background previews (exportIds[6], deep in the background queue while loadLimit=0)
    //    MUST promote it in place to owner QoS and render it to ready immediately without stalling behind runs.agents!
    const targetExport = exportIds[6];
    const ownerReq = await request(`http://127.0.0.1:${d.port}/api/board/preview`, {
      method: 'POST',
      headers: board(d),
      body: { project: 'demo', recipe: 'range', of: { export: targetExport } },
    });
    assert.equal(ownerReq.status, 201, ownerReq.text);
    const targetPreviewId = ownerReq.json.id;
    await waitFor(async () => {
      const r = await boardGet(d, `/api/board/preview/${targetPreviewId}`);
      return r.status === 200 && r.json.status === 'ready';
    }, { timeoutMs: 15000, everyMs: 50 });

    // 3. lookupStill must return a working signed url whenever the still file is ready on disk, even if no rec file exists yet for this request id.
    const firstFrameReqA = { project: 'demo', recipe: 'range', of: { asset: clip, in: 0, out: 1 } };
    const firstFrameReqB = { project: 'demo', recipe: 'range', of: { asset: clip, in: 0, out: 2 } };
    const madeStill = await d.previews.stillFor(firstFrameReqA);
    assert.equal(madeStill.status, 'ready');
    // firstFrameReqB shares the exact same first frame (still file already on disk) but has NO preview record JSON yet!
    const looked = await d.previews.lookupStill(firstFrameReqB, { owner: true });
    assert.equal(looked.status, 'ready');
    assert.ok(Number.isInteger(looked.width) && looked.width > 0 && Number.isInteger(looked.height) && looked.height > 0 && typeof looked.aspect === 'number');
    assert.ok(typeof looked.url === 'string' && looked.url.startsWith('/media/still/'), `ready lookupStill must include signed url, got ${JSON.stringify(looked)}`);
    const fetchedStill = await request(`http://127.0.0.1:${d.port}${looked.url}`, { headers: forged(d) });
    assert.equal(fetchedStill.status, 200, `signed still url from lookupStill must serve 200 JPEG, got ${fetchedStill.status}`);
    assert.equal(fetchedStill.headers['content-type'], 'image/jpeg');

    // 4. Real agent requests dequeue ahead of queued background prerenders in pump().
    await d.stop();
    d = await startTestDaemon('batch-prerender-qos', {
      dataDir,
      footage: [footage],
      fcpWatch: false,
      loadLimit: Infinity,
      pollMs: 25,
    });
    const bgReqs = [0.05, 0.15, 0.25, 0.35].map((s) => ({ project: 'demo', recipe: 'range', of: { asset: clip, in: s, out: Number((s + 3.2).toFixed(2)) } }));
    for (const r of bgReqs) d.previews.prerender(r);
    const agentPrioReq = { project: 'demo', recipe: 'range', of: { asset: clip, in: 0.45, out: 3.65 } };
    const agentPrio = await tool(d, agentTok, 'preview', agentPrioReq);
    assert.equal(agentPrio.status, 200, agentPrio.text);
    // Wait until the real agent's preview finishes; the tail background prerender (bgReqs[3]) must still be pending!
    await waitFor(() => d.previews.lookup(agentPrioReq).status === 'ready', { timeoutMs: 20000, everyMs: 20 });
    assert.notEqual(d.previews.lookup(bgReqs[3]).status, 'ready', 'real agent preview must render ahead of queued background prerenders');
    await d.previews.idle();
    assert.equal(d.previews.lookup(bgReqs[3]).status, 'ready');
  } finally {
    await d.stop();
  }
});

test('GET /api/board/batches handles non-integer and invalid limit parameters without HTTP 500', { timeout: 30000 }, async () => {
  const dir = tmpDir('batch-limit-float');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['still.jpg']);
  const writeScript = scriptWriter(scripts);

  const d = await startTestDaemon('batch-limit-float', {
    dataDir: path.join(dir, 'data'),
    footage: [footage],
    fcpWatch: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 30, plan: 30, agent: 30 } },
    batches: { statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }), powerStatus: async () => ({ onBattery: false }) },
  });

  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1 && d.store.jobSummary('demo').idle, { timeoutMs: 30000 });
    const askOk = writeScript('lim-ok', [init(), result('Ok.')]);

    for (const title of ['One', 'Two', 'Three']) {
      const r = await ownerPost(d, 'batch', {
        action: 'start', project: 'demo', title,
        limits: { min_free_gb: 1 }, policy: { prerender: false },
        tasks: [{ key: 't1', mode: 'ask', text: `${title} ${askOk}` }],
      });
      assert.equal(r.status, 201);
      await waitFor(async () => (await boardGet(d, `/api/board/batches/${r.json.ref}`)).json.status === 'done', { timeoutMs: 10000, everyMs: 30 });
    }

    const rFloat = await boardGet(d, '/api/board/batches?project=demo&limit=1.5');
    assert.equal(rFloat.status, 200, `float limit must not 500: ${rFloat.text}`);
    assert.equal(rFloat.json.batches.length, 1);

    for (const q of ['limit=0', 'limit=-5', 'limit=abc', 'limit=Infinity', 'limit=2.9', 'limit=9999']) {
      const r = await boardGet(d, `/api/board/batches?project=demo&${q}`);
      assert.equal(r.status, 200, `${q} must return 200, got ${r.status}: ${r.text}`);
      assert.ok(r.json.batches.length >= 1 && r.json.batches.length <= 3);
    }

    assert.equal(d.store.listBatches({ project: 'demo', limit: 1.5 }).length, 1);
  } finally {
    await d.stop();
  }
});
