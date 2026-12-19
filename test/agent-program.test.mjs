// No test and no made-up film starts a real agent: the program is named, or none starts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { test } from 'node:test';
import { board, ownerPost, request, ROOT, startTestDaemon, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { agentCommand, agentLine, agentProgram, trialOf } from '../src/agent-program.mjs';
import { createRunner } from '../src/runner.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
const CLI = path.join(ROOT, 'bin', 'cut0.mjs');
const HOME_DATA = '/home/somebody/cut0';
const ask = (d) => request(`http://127.0.0.1:${d.port}/api/owner/run`, { method: 'POST', body: { project: 'film', mode: 'ask', text: 'ready?' }, headers: board(d) });

test('one place decides: the usual program for a person\'s own cut0 alone, and none in a trial unless it is named', () => {
  const env = { ANTHROPIC_API_KEY: 'made-up' };
  assert.deepEqual(agentProgram({ usual: true, dataDir: HOME_DATA, env }), { command: ['claude'], key: 'made-up', why: null });
  assert.deepEqual(agentProgram({ named: ['/made/agent', '-x'], usual: true, dataDir: HOME_DATA, env }), { command: ['/made/agent', '-x'], key: 'made-up', why: null });

  // Whatever is no `cut0 serve` names its program, wherever its data is.
  assert.equal(agentProgram({ dataDir: HOME_DATA, env }).command, null);
  // A trial: started by a test, or with its data in a temp folder, under any name of it.
  for (const at of [{ dataDir: HOME_DATA, env: { ...env, NODE_TEST_CONTEXT: 'child-v8' } }, { dataDir: tempDir('trial'), env }, { dataDir: '/tmp/film/data', env }, { dataDir: '/private/tmp/film', env }, { dataDir: '/var/folders/xx/T/film', env }]) {
    const none = agentProgram({ usual: true, ...at });
    assert.deepEqual([none.command, none.key], [null, null], JSON.stringify(at.dataDir));
    assert.match(none.why, /^cut0 starts no agent here: .*start cut0 with --agent claude; its runs can cost money\.$/);
    assert.throws(() => agentCommand(none), (e) => e.status === 409 && e.problems[0].field === 'agent');
    // Named, it starts that one, and the person's key still stays out of it.
    assert.deepEqual(agentProgram({ named: [STUB], usual: true, ...at }), { command: [STUB], key: null, why: null });
  }
  assert.equal(trialOf({ dataDir: '/home/somebody/tmp/film', env }), null);
  for (const named of [[], [''], ['a', 1], 'claude']) assert.throws(() => agentProgram({ named }), /the agent is a program: its name or path/);
  assert.equal(agentLine({ command: ['claude'] }), 'Ask and Agent runs start claude on your own account: each can cost money. To use another program: --agent <program>.');
});

test('a test daemon with no agent named starts none, by a request or by a batch, and says why', async () => {
  const d = await startTestDaemon('no-agent', { dataDir: path.join(tempDir('no-agent'), 'data') });
  try {
    d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
    const asked = await ask(d);
    assert.equal(asked.status, 409, asked.text);
    assert.match(asked.json.problems[0].fix, /^cut0 starts no agent here: /);
    assert.equal((await ownerPost(d, 'batch', { project: 'film', action: 'start', title: 'One', tasks: [{ key: 'a', mode: 'ask', text: 'ready?' }], policy: { auto_go: false } })).status, 201);
    const b = await waitFor(() => { const [x] = d.store.listBatches({ project: 'film' }); return x.status !== 'running' && x; }, { timeoutMs: 10000 });
    assert.equal(d.store.db.prepare("SELECT count(*) AS n FROM calls WHERE tool = 'run_start'").get().n, 0);
    assert.match(JSON.stringify(d.store.db.prepare('SELECT payload FROM events WHERE ref = ?').all(b.id)), /starts no agent here/);
    const on = createRunner({ store: d.store, door: d.door, api: d.api, dataDir: d.dataDir });
    assert.throws(() => on.start({ project: 'film', mode: 'ask', text: 'ready?' }), /starts no agent here/);
  } finally { await d.stop(); }
});

test('the stub agent can be given as one path, and answers without a scripts folder', async () => {
  const d = await startTestDaemon('one-path', { dataDir: path.join(tempDir('one-path'), 'data'), agent: { command: [STUB] } });
  try {
    d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
    const r = await ask(d);
    assert.equal(r.status, 202, r.text);
    await d.runner.live.get(r.json.run)?.done;
    const end = d.store.db.prepare("SELECT args FROM calls WHERE tool = 'run_end' ORDER BY id DESC LIMIT 1").get();
    assert.match(end.args, /"status":"done"/);
  } finally { await d.stop(); }
});

test('cut0 serve says at its start which agent program it uses, and none for a film in a temp folder', async () => {
  const dir = tempDir('serve-agent');
  const start = async (name, more, env) => {
    const child = spawn(process.execPath, ['--import', path.join(ROOT, 'test', 'never-the-real-port.mjs'), CLI, 'serve', '--port', '0', '--data', path.join(dir, name), '--keys', path.join(dir, `${name}-keys`), '--claude-projects', path.join(dir, 'none'), ...more], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (c) => { out += c; });
    const ended = new Promise((r) => { child.on('close', r); });
    try { return await waitFor(() => /.*Agent run.*/.exec(out)?.[0], { timeoutMs: 30000 }); } finally { child.kill('SIGTERM'); await ended; }
  };
  // With none of the test runner's own signs in its environment, as a command typed in a terminal has none.
  const env = { HOME: path.join(dir, 'home'), PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? '/tmp' };
  fs.mkdirSync(env.HOME);
  assert.match(await start('a', [], env), /no Ask or Agent run can start: cut0 starts no agent here: its data folder is in the temp folder/);
  assert.match(await start('b', ['--agent', STUB], env), /Ask and Agent runs start .*stub-agent\.mjs on your own account: each can cost money, up to \$5 unless you set another limit \(run\.cost_max_usd\)\./);
});

test('claude by its name is a stand-in that refuses, in every test', async () => {
  const r = await new Promise((resolve) => { execFile('claude', ['--version'], (e, stdout, stderr) => resolve({ code: e?.code, stderr })); });
  assert.equal(r.code, 97);
  assert.match(r.stderr, /name a made-up agent instead/);
  for (const k of ['ANTHROPIC_API_KEY', 'CUT0_FIREWORKS_KEY']) assert.equal(process.env[k], undefined);
});
