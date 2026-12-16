// Runner resilience: persist starts_at and held across daemon restart, re-arm unexpired unheld
// starts_at timers in recover(), and park plans that conflict with standing noes inside autoGo()
// instead of starting into a guaranteed 409.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, board, boardGet, ownerPost, tool, waitFor, ROOT } from './helpers.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
const init = { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' };
const say = (text, uses = []) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }, ...uses.map(([id, name, input]) => ({ type: 'tool_use', id, name, input }))] }, session_id: 's' });
const result = (text, over = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials', ...over });

test('recover() re-arms unexpired unheld starts_at timers after daemon restart, and never re-arms held or expired plans', async () => {
  const dir = tmpDir('runner-recover-autostart');
  const dataDir = path.join(dir, 'data');
  const keyDir = path.join(dir, 'keys');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['tone.wav']);

  const writeScript = (name, lines) => {
    fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
    return `[script:${name.replace(/\.plan$/, '')}]`;
  };
  const startD = () => startTestDaemon('runner-recover', {
    dataDir, keyDir, fcpWatch: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
  });

  let d = await startD();
  let asset;
  let unheldRun;
  let heldRun;
  let expiredRun;
  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1);
    asset = d.store.listAssets('demo')[0].id;

    // 1. Create an already-expired plan by setting start_after_s = 1, waiting past it with a busy
    // or manual row? Better: create with start_after_s = 1 while holding another run or use a
    // short 3s delay for unheldRun, hold heldRun immediately, and backdate expiredRun's starts_at
    // cleanly? Note calls is append-only, so instead: set start_after_s = 2 for expiredRun, stop
    // daemon right away, sleep 2.2s, restart -> expiredRun is expired! Meanwhile start unheldRun
    // with start_after_s = 3 so after a brief 300ms restart it is STILL unexpired!
    const setStart = (v) => ownerPost(d, 'setting', { project: 'demo', name: 'run.start_after_s', value: v });
    const owner = (what, body) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: board(d) });

    // Start heldRun first with start_after_s = 5 and hold it immediately, then start unheldRun
    // right before stopping the daemon so unheldRun has nearly the full 5 s window across restart.
    assert.equal((await setStart(5)).status, 201);
    writeScript('stayheld.plan', [init, result('Trim clip 1 to 2 s.\nVersions: 1')]);
    const heldMark = writeScript('stayheld', [
      init,
      say('Should never run.', [['e2', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'held-bad', ranges: [{ asset, in: 0, out: 2 }] }]]),
      result('Should not run.'),
    ]);
    const r2 = await owner('run', { mode: 'agent', project: 'demo', text: `Stay held ${heldMark}` });
    assert.equal(r2.status, 202, r2.text);
    heldRun = r2.json.run;
    await d.runner.live.get(heldRun)?.done;
    assert.equal((await owner('run/hold', { run: heldRun })).status, 200);

    writeScript('rearm.plan', [init, result('Trim clip 1 to 1 s.\nVersions: 1')]);
    const rearmMark = writeScript('rearm', [
      init,
      say('Export trimmed clip.', [['e1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'rearmed', ranges: [{ asset, in: 0, out: 1 }] }]]),
      result('Trimmed clip 1 to 1 s.\nWhy: re-armed after restart.'),
    ]);
    const r1 = await owner('run', { mode: 'agent', project: 'demo', text: `Rearm ${rearmMark}` });
    assert.equal(r1.status, 202, r1.text);
    unheldRun = r1.json.run;
    await d.runner.live.get(unheldRun)?.done;
    const v1 = (await boardGet(d, `/api/board/runs/${unheldRun}`)).json;
    assert.equal(v1.status, 'planned');
    assert.ok(typeof v1.starts_at === 'string' && Date.parse(v1.starts_at) > Date.now());

    // Stop daemon while unheldRun's 5 s starts_at timer has not expired yet.
    await d.stop();
    d = null;

    // Restart daemon immediately: recover() MUST re-arm unheldRun and leave heldRun held.
    d = await startD();
    const afterRestartHeld = (await boardGet(d, `/api/board/runs/${heldRun}`)).json;
    assert.deepEqual([afterRestartHeld.status, afterRestartHeld.held, afterRestartHeld.starts_at], ['planned', true, null]);

    // unheldRun should auto-start and finish as done without any owner click!
    await waitFor(async () => (await boardGet(d, `/api/board/runs/${unheldRun}`)).json.status === 'done', { timeoutMs: 15000, everyMs: 50 });
    const doneUnheld = (await boardGet(d, `/api/board/runs/${unheldRun}`)).json;
    assert.equal(doneUnheld.status, 'done');
    assert.ok(doneUnheld.version);
    assert.equal(doneUnheld.steps.find((s) => s.kind === 'go')?.args?.auto, true);

    // heldRun MUST still be planned and held after unheldRun finishes.
    const stillHeld = (await boardGet(d, `/api/board/runs/${heldRun}`)).json;
    assert.deepEqual([stillHeld.status, stillHeld.held, stillHeld.starts_at], ['planned', true, null]);

    // Now test expired starts_at: plan with start_after_s = 1, stop daemon immediately, wait 1.2s, restart.
    assert.equal((await ownerPost(d, 'setting', { project: 'demo', name: 'run.start_after_s', value: 1 })).status, 201);
    writeScript('expired.plan', [init, result('Trim clip 1 to 3 s.\nVersions: 1')]);
    const expMark = writeScript('expired', [
      init,
      say('Should not auto-run after expiry.', [['e3', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'exp-bad', ranges: [{ asset, in: 0, out: 3 }] }]]),
      result('Should not run.'),
    ]);
    const r3 = await request(`http://127.0.0.1:${d.port}/api/owner/run`, { method: 'POST', body: { mode: 'agent', project: 'demo', text: `Expired ${expMark}` }, headers: board(d) });
    assert.equal(r3.status, 202, r3.text);
    expiredRun = r3.json.run;
    await d.runner.live.get(expiredRun)?.done;
    await d.stop();
    d = null;

    await new Promise((r) => setTimeout(r, 1200));
    d = await startD();
    await new Promise((r) => setTimeout(r, 400));
    const expView = (await boardGet(d, `/api/board/runs/${expiredRun}`)).json;
    assert.equal(expView.status, 'planned', 'expired starts_at must NOT auto-start on restart');
    assert.equal(expView.starts_at, null, 'expired plan clears starts_at');
    assert.equal(expView.held, false);
  } finally {
    await d?.stop();
  }
});

test('autoGo() parks plans with conflicting standing noes instead of launching into a guaranteed 409, and proceeds once allowed', async () => {
  const dir = tmpDir('runner-park-conflict');
  const dataDir = path.join(dir, 'data');
  const keyDir = path.join(dir, 'keys');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['tone.wav']);

  const writeScript = (name, lines) => {
    fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
    return `[script:${name.replace(/\.plan$/, '')}]`;
  };
  let d = await startTestDaemon('runner-park', {
    dataDir, keyDir, fcpWatch: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
  });
  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1);
    const asset = d.store.listAssets('demo')[0].id;

    // Standing no with an asset-scoped check so a plan naming that asset/range triggers rulings.list.
    const noRes = await ownerPost(d, 'precedent', { project: 'demo', kind: 'rejection', scope: 'rule', topics: ['pace'], text: 'Never trim clip 1 under 3 s.' });
    assert.equal(noRes.status, 201, noRes.text);
    const noId = noRes.json.ref;
    assert.equal((await ownerPost(d, 'check', { project: 'demo', measure: 'shot.length', min: 3, asset, precedent: noId })).status, 201);
    assert.equal((await ownerPost(d, 'setting', { project: 'demo', name: 'run.start_after_s', value: 1 })).status, 201);

    const owner = (what, body) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: board(d) });

    // Plan names the conflicting standing no and asset range.
    writeScript('conflict.plan', [init, result(`Trim cut0://range/${asset}/0-1 even though ${noId} stands.\nVersions: 1`)]);
    const mark = writeScript('conflict', [
      init,
      say('Should never spawn make phase automatically.', [['c1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'conflict-cut', ranges: [{ asset, in: 0, out: 1 }] }]]),
      result('Done.'),
    ]);
    const r = await owner('run', { mode: 'agent', project: 'demo', text: `Conflict test ${mark}` });
    assert.equal(r.status, 202, r.text);
    const runId = r.json.run;
    await d.runner.live.get(runId)?.done;

    // Wait past the 1s auto-start window: autoGo() MUST park the plan instead of starting make phase.
    await waitFor(async () => (await boardGet(d, `/api/board/runs/${runId}`)).json.parked_reason === 'ruling-conflict', { timeoutMs: 5000, everyMs: 50 });
    const parked = (await boardGet(d, `/api/board/runs/${runId}`)).json;
    assert.equal(parked.status, 'planned');
    assert.equal(parked.needs, 'plan');
    assert.equal(parked.starts_at, null);
    assert.equal(parked.held, true);
    assert.equal(parked.parked_reason, 'ruling-conflict');
    assert.deepEqual(parked.parked_rulings, [noId]);
    assert.equal(parked.steps.some((s) => s.kind === 'go'), false, 'make phase was NOT launched into a 409');
    assert.equal(fs.existsSync(path.join(scripts, 'conflict.witness.json')), false, 'make stub was never spawned');
    // Still appears in runner.waiting() for the owner.
    const waitEntry = d.runner.waiting().find((w) => w.run === runId);
    assert.ok(waitEntry, 'parked run appears in waiting()');
    assert.equal(waitEntry.parked_reason, 'ruling-conflict');
    assert.deepEqual(waitEntry.parked_rulings, [noId]);

    // Survives daemon restart as parked and held.
    await d.stop();
    d = null;
    d = await startTestDaemon('runner-park-2', {
      dataDir, keyDir, fcpWatch: false,
      agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
    });
    const afterRestart = (await boardGet(d, `/api/board/runs/${runId}`)).json;
    assert.equal(afterRestart.status, 'planned');
    assert.equal(afterRestart.held, true);
    assert.equal(afterRestart.starts_at, null);
    assert.equal(afterRestart.parked_reason, 'ruling-conflict');
    assert.deepEqual(afterRestart.parked_rulings, [noId]);

    // Normal plan with NO ruling conflicts still auto-starts cleanly!
    writeScript('clean.plan', [init, result('Trim the opening cleanly.\nVersions: 1')]);
    const cleanMark = writeScript('clean', [
      init,
      say('Export valid 4s clip.', [['ok1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'valid-4s', ranges: [{ asset, in: 0, out: 4 }] }]]),
      result('Exported a 4s opening.\nWhy: meets the 3s minimum.'),
    ]);
    const rClean = await request(`http://127.0.0.1:${d.port}/api/owner/run`, { method: 'POST', body: { mode: 'agent', project: 'demo', text: `Clean ${cleanMark}` }, headers: board(d) });
    assert.equal(rClean.status, 202, rClean.text);
    await waitFor(async () => (await boardGet(d, `/api/board/runs/${rClean.json.run}`)).json.status === 'done', { timeoutMs: 10000, everyMs: 50 });
    const doneClean = (await boardGet(d, `/api/board/runs/${rClean.json.run}`)).json;
    assert.equal(doneClean.status, 'done');
    assert.ok(doneClean.version);

    // If the owner explicitly allows the standing no for a conflicting run before starts_at fires,
    // autoGo() proceeds normally instead of parking.
    assert.equal((await ownerPost(d, 'setting', { project: 'demo', name: 'run.start_after_s', value: 2 })).status, 201);
    writeScript('allowed-conflict.plan', [init, result(`Trim cut0://range/${asset}/0-1 even though ${noId} stands.\nVersions: 1`)]);
    const allowMark = writeScript('allowed-conflict', [
      init,
      say('Export 1s clip once allowed.', [['al1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'allowed-1s', ranges: [{ asset, in: 0, out: 1 }] }]]),
      result('Exported 1s clip after owner allowed the standing no.\nWhy: owner allowed it for this run.'),
    ]);
    const rAllow = await request(`http://127.0.0.1:${d.port}/api/owner/run`, { method: 'POST', body: { mode: 'agent', project: 'demo', text: `Allow test ${allowMark}` }, headers: board(d) });
    assert.equal(rAllow.status, 202, rAllow.text);
    const allowRunId = rAllow.json.run;
    await d.runner.live.get(allowRunId)?.done;
    assert.equal((await ownerPost(d, 'allow', { ruling: noId, run: allowRunId })).status, 201);
    await waitFor(async () => (await boardGet(d, `/api/board/runs/${allowRunId}`)).json.status === 'done', { timeoutMs: 10000, everyMs: 50 });
    const doneAllow = (await boardGet(d, `/api/board/runs/${allowRunId}`)).json;
    assert.equal(doneAllow.status, 'done');
    assert.ok(doneAllow.version);
  } finally {
    await d?.stop();
  }
});
