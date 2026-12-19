// Asking in threads:
//   - thread on an Ask run (auto-assigned and continued, with earlier turns in prompt, cross-project isolated)
//   - version as anchor (branch b<n> and export x<n>) beside scene
//   - reply_line (+ clip, suggest) in GET /api/board/runs list
//   - step timing (duration_ms, at_ms, elapsed_ms) and run duration_ms / steps_ms
//   - suggested owner act (op + target + body) validated and scrubbed on answers, withheld on blind audition
//   - scene on /api/board/runs and /api/board/runs/<run>, plus scene/thread/version/mode list filters
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, request, board, boardGet, ownerPost, tool, mint, ROOT } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { parseReply } from '../src/runner.mjs';
import { HIDDEN } from '../src/reasons.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');

const initLine = {
  type: 'system', subtype: 'init', session_id: 's', tools: '$allowed',
  mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk',
};

function writeScript(scriptsDir, name, lines) {
  fs.writeFileSync(path.join(scriptsDir, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  return `[script:${name}]`;
}

test('parseReply parses Act / Suggest lines (JSON, labeled JSON, and shorthand) without altering plain replies', () => {
  const plain = parseReply('Quiet at the start.\nWhy: measured -40 LUFS.');
  assert.equal('suggest' in plain, false, 'plain reply omits suggest property');

  const labeled = parseReply('Warm cut fits better.\nWhy: matches drop.\nAct: Pick Warm Cut | {"op":"story_pick","choice":"d1","option":"b2"}');
  assert.equal(labeled.line, 'Warm cut fits better.');
  assert.equal(labeled.why, 'matches drop.');
  assert.deepEqual(labeled.suggest, {
    op: 'story_pick',
    label: 'Pick Warm Cut',
    body: { op: 'story_pick', choice: 'd1', option: 'b2' },
  });

  const shorthand = parseReply('Hold can be lifted.\nWhy: song is chosen.\nAct: hold_lift b12');
  assert.deepEqual(shorthand.suggest, {
    op: 'hold_lift',
    body: { op: 'hold_lift', branch: 'b12' },
  });

  const jsonOnly = parseReply('Run an agent pass.\nSuggest: {"op":"run","mode":"agent","scene":"sc3","text":"Tighten intro"}');
  assert.deepEqual(jsonOnly.suggest, {
    op: 'run',
    body: { op: 'run', mode: 'agent', scene: 'sc3', text: 'Tighten intro' },
  });
});

test('asking in threads: thread continuation, version anchors, reply_line, step timing, suggested acts, and filters', async () => {
  const dir = tmpDir('ask-threads');
  const scriptsDir = path.join(dir, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4']);
  const idA = (await contentId(media['clip30.mp4'])).id;

  const d = await startTestDaemon('ask-threads-d', { agent: { command: [process.execPath, STUB, scriptsDir] } });
  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'Reel Film' });
    d.store.createProject(DAEMON, { id: 'other', title: 'Other Film' });
    // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
    assert.equal((await ownerPost(d, 'setting', { project: 'reel', name: 'reasons.before_pick', value: false })).status, 201);
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'reel', {
      id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30' },
    });

    // Build two scenes, two versions on Intro (one held), and an export x<n>.
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Intro' })).status, 201);
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Ending' })).status, 201);
    const st = (await boardGet(d, '/api/board/story?project=reel')).json;
    const scIntro = st.film.children.find((c) => c.name === 'Intro').id;
    const scEnding = st.film.children.find((c) => c.name === 'Ending').id;

    const v1 = await ownerPost(d, 'version', {
      project: 'reel', scene: scIntro, label: 'Warm Cut', direction: 'Slow start', ranges: [{ asset: idA, in: 0, out: 4 }],
    });
    assert.equal(v1.status, 201, v1.text);
    const b1 = v1.json.ref;
    const v2 = await ownerPost(d, 'version', {
      project: 'reel', scene: scIntro, label: 'Fast Cut', direction: 'Punchy start', ranges: [{ asset: idA, in: 4, out: 8 }],
    });
    assert.equal(v2.status, 201, v2.text);
    const b2 = v2.json.ref;

    // Export an FCPXML version x<n> so we can also anchor an Ask run to an export version.
    const tok = await mint(d, 'editor-1', ['read', 'export']);
    const expRes = await tool(d, tok, 'export_fcpxml', {
      project: 'reel', name: 'intro-export', ranges: [{ asset: idA, in: 0, out: 3 }],
    });
    assert.equal(expRes.status, 201, expRes.text);
    const x1 = expRes.json.id;

    const postRun = (body) => request(`http://127.0.0.1:${d.port}/api/owner/run`, { method: 'POST', headers: board(d), body });
    const waitRun = async (runId) => {
      await d.runner.live.get(runId)?.done;
      const r = await boardGet(d, `/api/board/runs/${runId}`);
      assert.equal(r.status, 200, r.text);
      return r.json;
    };

    // --- Turn 1: Ask anchored to scene + version b1, with a tool step and a suggested owner act ---
    const tag1 = writeScript(scriptsDir, 'turn1', [
      initLine,
      {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Checking project brief for Intro.' },
            { type: 'tool_use', id: 'tu_brief', name: 'mcp__cut0__brief', input: { project: 'reel', scene: scIntro } },
          ],
        },
        session_id: 's',
      },
      { stub: 'sleep', ms: 35 },
      {
        type: 'result', subtype: 'success', is_error: false, num_turns: 2, total_cost_usd: 0.01, duration_ms: 90, permission_denials: '$denials',
        result: [
          'Warm Cut runs 4 s and matches the slow opening.',
          `Clip: cut0://range/${idA}/0-4`,
          `Why: branch ${b1} uses the first four seconds cleanly.`,
          `Act: Pick Warm Cut | {"op":"story_pick","choice":"versions:${scIntro}","option":"${b1}"}`,
        ].join('\n'),
      },
    ]);

    const r1Start = await postRun({ project: 'reel', mode: 'ask', scene: scIntro, version: b1, text: `${tag1} How does Warm Cut compare?` });
    assert.equal(r1Start.status, 202, r1Start.text);
    const run1 = r1Start.json.run;
    const threadId = r1Start.json.thread;
    assert.match(threadId, /^ask-\d+$/, 'first Ask auto-assigns an ask-<n> thread id');
    assert.equal(r1Start.json.scene, scIntro);
    assert.equal(r1Start.json.branch, b1);
    assert.equal(r1Start.json.version, b1);

    const vRun1 = await waitRun(run1);
    assert.equal(vRun1.thread, threadId);
    assert.equal(vRun1.scene, scIntro);
    assert.equal(vRun1.branch, b1);
    assert.equal(vRun1.version, b1);
    assert.equal(vRun1.reply_line, 'Warm Cut runs 4 s and matches the slow opening.');
    assert.equal(vRun1.reply.line, 'Warm Cut runs 4 s and matches the slow opening.');
    assert.equal(vRun1.clip, `cut0://range/${idA}/0-4`);
    assert.deepEqual(vRun1.suggest, {
      op: 'story_pick',
      label: 'Pick Warm Cut',
      target: { scene: scIntro, branch: b1, choice: `versions:${scIntro}`, option: b1 },
      body: { op: 'story_pick', project: 'reel', choice: `versions:${scIntro}`, option: b1 },
    });
    assert.deepEqual(vRun1.reply.suggest, vRun1.suggest);

    // Step timing fields on every step + run duration_ms / steps_ms.
    assert.equal(typeof vRun1.duration_ms, 'number');
    assert.ok(vRun1.duration_ms >= 0);
    assert.equal(typeof vRun1.steps_ms, 'number');
    assert.ok(vRun1.steps_ms >= 0);
    assert.ok(vRun1.steps.length >= 4);
    for (const s of vRun1.steps) {
      assert.equal(typeof s.started, 'string');
      assert.equal(typeof s.ended, 'string');
      assert.equal(typeof s.duration_ms, 'number', `step ${s.id} has duration_ms`);
      assert.ok(s.duration_ms >= 0);
      assert.equal(typeof s.at_ms, 'number', `step ${s.id} has at_ms`);
      assert.ok(s.at_ms >= 0);
    }
    const briefStep = vRun1.steps.find((s) => s.kind === 'tool');
    assert.ok(briefStep && briefStep.duration_ms >= 0);
    assert.ok(vRun1.work.reads.length >= 1 && typeof vRun1.work.reads[0].ms === 'number' && typeof vRun1.work.reads[0].time === 'string');

    // Verify Turn 1 prompt was cold (no Earlier turns block).
    const w1 = JSON.parse(fs.readFileSync(path.join(scriptsDir, 'turn1.witness.json'), 'utf8'));
    assert.ok(!w1.prompt.includes('Earlier turns in this thread'), w1.prompt);

    // --- Turn 2: Continue the same thread WITHOUT repeating scene/version (inherits both + sees Turn 1 in prompt!) ---
    const tag2 = writeScript(scriptsDir, 'turn2', [
      initLine,
      {
        type: 'result', subtype: 'success', is_error: false, num_turns: 1, total_cost_usd: 0.005, duration_ms: 40, permission_denials: '$denials',
        result: [
          'Yes, trimming 0.5 s from the start tightens the entry.',
          'Why: the first half second is static.',
          `Act: Tighten Warm Cut | {"op":"run","mode":"agent","branch":"${b1}","text":"Trim 0.5 s from start"}`,
        ].join('\n'),
      },
    ]);
    const r2Start = await postRun({ project: 'reel', mode: 'ask', thread: threadId, text: `${tag2} Should we trim the entry?` });
    assert.equal(r2Start.status, 202, r2Start.text);
    const run2 = r2Start.json.run;
    assert.equal(r2Start.json.thread, threadId);
    assert.equal(r2Start.json.scene, scIntro, 'inherited scene from thread');
    assert.equal(r2Start.json.version, b1, 'inherited version from thread');
    const vRun2 = await waitRun(run2);

    const w2 = JSON.parse(fs.readFileSync(path.join(scriptsDir, 'turn2.witness.json'), 'utf8'));
    assert.ok(w2.prompt.includes(`Earlier turns in this thread (${threadId}):`), w2.prompt);
    assert.ok(w2.prompt.includes('How does Warm Cut compare?'), w2.prompt);
    assert.ok(w2.prompt.includes('Warm Cut runs 4 s and matches the slow opening.'), w2.prompt);
    assert.ok(w2.prompt.includes(`Scene: ${scIntro}`), w2.prompt);
    assert.ok(w2.prompt.includes(`Version: ${b1}`), w2.prompt);
    assert.deepEqual(vRun2.suggest, {
      op: 'run',
      label: 'Tighten Warm Cut',
      target: { scene: scIntro, branch: b1, version: b1 },
      body: { op: 'run', project: 'reel', mode: 'agent', scene: scIntro, branch: b1, text: 'Trim 0.5 s from start' },
    });

    // Cross-project thread continuation is refused (403) so another project's Ask history never leaks.
    const crossProj = await postRun({ project: 'other', mode: 'ask', thread: threadId, text: 'Leak check' });
    assert.equal(crossProj.status, 403, crossProj.text);

    // --- Turn 3: Ask anchored to an export version x1 and testing invalid/cross-project suggested acts are rejected ---
    const tag3 = writeScript(scriptsDir, 'turn3', [
      initLine,
      {
        type: 'result', subtype: 'success', is_error: false, num_turns: 1, total_cost_usd: 0.004, duration_ms: 30, permission_denials: '$denials',
        result: [
          'Export x1 runs 3 s.',
          'Why: checked export metadata.',
          'Act: Bad cross-project | {"op":"project_title","project":"other","title":"Hacked"}',
        ].join('\n'),
      },
    ]);
    const r3Start = await postRun({ project: 'reel', mode: 'ask', scene: scEnding, version: x1, thread: 'board-thread-ending', text: `${tag3} How long is export ${x1}?` });
    assert.equal(r3Start.status, 202, r3Start.text);
    const run3 = r3Start.json.run;
    assert.equal(r3Start.json.thread, 'board-thread-ending');
    assert.equal(r3Start.json.version, x1);
    assert.equal(r3Start.json.scene, scEnding);
    const vRun3 = await waitRun(run3);
    assert.equal(vRun3.version, x1);
    assert.equal(vRun3.branch, null);
    assert.equal(vRun3.scene, scEnding);
    assert.equal(vRun3.suggest, null, 'cross-project suggested act is dropped');

    // --- Single GET /api/board/runs read gives full thread in one request (scene, thread, version, reply_line, suggest, duration_ms) ---
    const allList = (await boardGet(d, '/api/board/runs?project=reel')).json.runs;
    assert.equal(allList.length, 3);
    const row1 = allList.find((r) => r.run === run1);
    const row2 = allList.find((r) => r.run === run2);
    const row3 = allList.find((r) => r.run === run3);
    assert.equal(row1.scene, scIntro);
    assert.equal(row1.thread, threadId);
    assert.equal(row1.version, b1);
    assert.equal(row1.reply_line, 'Warm Cut runs 4 s and matches the slow opening.');
    assert.equal(row1.suggest.op, 'story_pick');
    assert.equal(typeof row1.duration_ms, 'number');
    assert.equal(typeof row1.steps_ms, 'number');

    assert.equal(row2.scene, scIntro);
    assert.equal(row2.thread, threadId);
    assert.equal(row2.version, b1);
    assert.equal(row2.reply_line, 'Yes, trimming 0.5 s from the start tightens the entry.');
    assert.equal(row2.suggest.op, 'run');

    assert.equal(row3.scene, scEnding);
    assert.equal(row3.thread, 'board-thread-ending');
    assert.equal(row3.version, x1);
    assert.equal(row3.reply_line, 'Export x1 runs 3 s.');
    assert.equal(row3.suggest, null);

    // Filter queries: ?thread=, ?scene=, ?version=, ?mode=ask
    const byThread = (await boardGet(d, `/api/board/runs?project=reel&thread=${encodeURIComponent(threadId)}`)).json.runs;
    assert.deepEqual(byThread.map((r) => r.run).sort(), [run1, run2].sort());

    const byScene = (await boardGet(d, `/api/board/runs?project=reel&scene=${scEnding}`)).json.runs;
    assert.deepEqual(byScene.map((r) => r.run), [run3]);

    const byVersion = (await boardGet(d, `/api/board/runs?project=reel&version=${b1}`)).json.runs;
    assert.deepEqual(byVersion.map((r) => r.run).sort(), [run1, run2].sort());

    const byVersionX = (await boardGet(d, `/api/board/runs?project=reel&version=${x1}`)).json.runs;
    assert.deepEqual(byVersionX.map((r) => r.run), [run3]);

    // Verify blind audition hides suggest on an unpicked two-version Agent run!
    writeScript(scriptsDir, 'twov.plan', [
      initLine,
      { type: 'result', subtype: 'success', is_error: false, num_turns: 1, total_cost_usd: 0.01, duration_ms: 20, permission_denials: '$denials', result: 'Make A and B.\nVersions: 2' },
    ]);
    writeScript(scriptsDir, 'twov', [
      initLine,
      {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'e1', name: 'mcp__cut0__export_fcpxml', input: { project: 'reel', name: 'Alpha', ranges: [{ asset: idA, in: 0, out: 2 }] } },
            { type: 'tool_use', id: 'e2', name: 'mcp__cut0__export_fcpxml', input: { project: 'reel', name: 'Beta', ranges: [{ asset: idA, in: 2, out: 4 }] } },
          ],
        },
        session_id: 's',
      },
      {
        type: 'result', subtype: 'success', is_error: false, num_turns: 2, total_cost_usd: 0.02, duration_ms: 40, permission_denials: '$denials',
        result: `Made two versions.\nA: Alpha\nB: Beta\nWhy A: smooth.\nWhy B: punchy.\nWhy: compare both.\nAct: Pick Warm | {"op":"story_pick","choice":"versions:${scIntro}","option":"${b1}"}`,
      },
    ]);
    const agStart = await postRun({ project: 'reel', mode: 'agent', scene: scIntro, text: '[script:twov] Make two cuts' });
    assert.equal(agStart.status, 202, agStart.text);
    const agRun = agStart.json.run;
    await d.runner.live.get(agRun)?.done;
    const goRes = await request(`http://127.0.0.1:${d.port}/api/owner/run/go`, { method: 'POST', headers: board(d), body: { run: agRun } });
    assert.equal(goRes.status, 202, goRes.text);
    const agDone = await waitRun(agRun);
    assert.equal(agDone.status, 'choose');
    assert.equal(agDone.suggest, null, 'suggest hidden while two-version run awaits pick');
    assert.equal(agDone.reply.suggest, null, 'reply.suggest hidden while awaiting pick');
    const ansStep = agDone.steps.find((s) => s.kind === 'answer');
    assert.equal(ansStep.args.suggest, HIDDEN, 'activity step hides suggest while awaiting pick');
    assert.equal(b2.startsWith('b'), true);
  } finally {
    await d.stop();
  }
});
