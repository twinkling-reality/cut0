// Keep-awake: hold macOS sleep prevention (/usr/bin/caffeinate -i -s -w <pid>) only while runs
// or an active batch are running, gated by owner setting run.keep_awake (default false) or
// explicit batch policy.keep_awake, released immediately on idle or daemon.stop().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createKeepAwake, DEFAULT_CAFFEINATE } from '../src/keep-awake.mjs';
import { tmpDir, makeMedia, startTestDaemon, request, board, ownerPost, tool, waitFor, ROOT } from './helpers.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');

function fakeSpawner() {
  const calls = [];
  const children = [];
  let nextPid = 90000;
  const spawnFn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.pid = ++nextPid;
    child.killed = false;
    child.signals = [];
    child.unrefCalled = false;
    child.refCalled = false;
    child.unref = () => { child.unrefCalled = true; };
    child.ref = () => { child.refCalled = true; };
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

test('createKeepAwake spawns caffeinate -i -s -w <pid> only while active and releases via SIGTERM on idle or stop', async () => {
  const { spawnFn, calls, children } = fakeSpawner();
  const ka = createKeepAwake({ spawnFn, pid: 4242, exists: () => true });

  assert.equal(DEFAULT_CAFFEINATE, '/usr/bin/caffeinate');
  assert.equal(ka.active, false);
  assert.equal(ka.count, 0);
  assert.equal(calls.length, 0);

  // sync(1, false) must NOT spawn when disabled.
  ka.sync(1, false);
  assert.equal(ka.active, false);
  assert.equal(calls.length, 0);

  // sync(0, true) must NOT spawn when nothing is active.
  ka.sync(0, true);
  assert.equal(ka.active, false);
  assert.equal(calls.length, 0);

  // acquire() 0 -> 1 spawns /usr/bin/caffeinate -i -s -w 4242.
  const rel1 = ka.acquire();
  assert.equal(ka.active, true);
  assert.equal(ka.count, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, '/usr/bin/caffeinate');
  assert.deepEqual(calls[0].args, ['-i', '-s', '-w', '4242']);
  assert.equal(calls[0].opts.stdio, 'ignore');

  // Second acquire() does not spawn a second child.
  const rel2 = ka.acquire();
  assert.equal(ka.count, 2);
  assert.equal(calls.length, 1);

  // First release keeps child alive (count 2 -> 1).
  rel1();
  assert.equal(ka.active, true);
  assert.equal(ka.count, 1);
  assert.deepEqual(children[0].signals, []);

  // Releasing once more via returned handle is idempotent.
  rel1();
  assert.equal(ka.count, 1);

  // Final release (1 -> 0) sends SIGTERM immediately.
  rel2();
  assert.equal(ka.active, false);
  assert.equal(ka.count, 0);
  assert.deepEqual(children[0].signals, ['SIGTERM']);

  // sync(2, true) spawns a fresh assertion, sync(0, true) releases via SIGTERM.
  ka.sync(2, true);
  assert.equal(ka.active, true);
  assert.equal(calls.length, 2);
  ka.sync(1, true);
  assert.equal(ka.active, true);
  assert.equal(calls.length, 2);
  ka.sync(0, true);
  assert.equal(ka.active, false);
  assert.deepEqual(children[1].signals, ['SIGTERM']);

  // stop() while active releases via SIGTERM and refuses further spawns.
  ka.sync(1, true);
  assert.equal(ka.active, true);
  assert.equal(calls.length, 3);
  await ka.stop();
  assert.equal(ka.active, false);
  assert.equal(children[2].refCalled, true, 'killChild refs unrefd child while awaiting exit');
  assert.deepEqual(children[2].signals, ['SIGTERM']);

  ka.acquire();
  ka.sync(1, true);
  assert.equal(ka.active, false);
  assert.equal(calls.length, 3, 'stopped keepAwake never spawns again');
});

test('createKeepAwake degrades cleanly when caffeinate binary is absent', async () => {
  const { spawnFn, calls } = fakeSpawner();
  const logged = [];
  const ka = createKeepAwake({ spawnFn, exists: () => false, log: (m) => logged.push(m) });
  ka.acquire();
  assert.equal(ka.active, false);
  assert.equal(calls.length, 0);
  assert.ok(logged.length >= 1);
  ka.release();
  await ka.stop();
});

test('run.keep_awake setting defaults to false, gates caffeinate during live runs, and releases on run end and daemon.stop()', async () => {
  const dir = tmpDir('keep-awake-daemon');
  const scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts, { mode: 0o700 });
  const footage = path.join(dir, 'footage');
  await makeMedia(footage, ['tone.wav']);

  const { spawnFn, calls, children } = fakeSpawner();
  const d = await startTestDaemon('keep-awake', {
    dataDir: path.join(dir, 'data'),
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
    keepAwake: { spawnFn, exists: () => true },
  });
  const init = { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' };
  const result = (text) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials' });
  const writeScript = (name, lines) => {
    fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
    return `[script:${name}]`;
  };
  const owner = (what, body) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: board(d) });

  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1);

    // Invalid value for run.keep_awake is refused 422.
    const bad = await ownerPost(d, 'setting', { project: 'demo', name: 'run.keep_awake', value: 'yes' });
    assert.equal(bad.status, 422, bad.text);

    // Default run.keep_awake is false: a live run must NOT spawn caffeinate.
    const rOff = await owner('run', { mode: 'ask', project: 'demo', text: writeScript('ka-off', [init, { stub: 'sleep', ms: 120 }, result('Done.')]) });
    assert.equal(rOff.status, 202, rOff.text);
    await d.runner.live.get(rOff.json.run)?.done;
    assert.equal(calls.length, 0, 'run.keep_awake defaults to false');

    // Enable run.keep_awake = true: live run acquires caffeinate and releases on completion.
    const setOn = await ownerPost(d, 'setting', { project: 'demo', name: 'run.keep_awake', value: true });
    assert.equal(setOn.status, 201, setOn.text);
    assert.equal(d.store.settingsOf('demo')['run.keep_awake'], true);

    const rOn = await owner('run', { mode: 'ask', project: 'demo', text: writeScript('ka-on', [init, { stub: 'hang' }]) });
    assert.equal(rOn.status, 202, rOn.text);
    await waitFor(() => calls.length === 1);
    assert.equal(d.keepAwake.active, true);
    assert.deepEqual(calls[0].args, ['-i', '-s', '-w', String(process.pid)]);

    const stopped = await owner('run/stop', { run: rOn.json.run });
    assert.equal(stopped.status, 200, stopped.text);
    assert.equal(d.keepAwake.active, false);
    assert.deepEqual(children[0].signals, ['SIGTERM']);

    // Active run during daemon.stop() releases caffeinate immediately too.
    const rStop = await owner('run', { mode: 'ask', project: 'demo', text: writeScript('ka-daemon-stop', [init, { stub: 'hang' }]) });
    assert.equal(rStop.status, 202, rStop.text);
    await waitFor(() => calls.length === 2);
    assert.equal(d.keepAwake.active, true);
  } finally {
    await d.stop();
  }
  assert.equal(d.keepAwake.active, false);
  assert.deepEqual(children[1].signals, ['SIGTERM']);
});
