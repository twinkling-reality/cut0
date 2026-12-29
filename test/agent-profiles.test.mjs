// Multi-account and agent profile switching (src/agent-profiles.mjs): one switch rotates
// CLAUDE_CONFIG_DIR, agent binary, model, and routing preset without breaking connected lanes or hooks.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, bearer, board, boardGet, mint, ownerPost, request, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';
import { activeProfile, listProfiles, removeProfile, setProfile, useProfile } from '../src/agent-profiles.mjs';
import { defaultRoot } from '../src/claude-code/connector.mjs';
import { serveArgsOf, optionsOf } from '../src/service.mjs';

const daemons = [];
after(async () => { for (const d of daemons) await d.stop().catch(() => {}); });

test('profile CRUD validates inputs, rejects secrets, and switches active profile cleanly', () => {
  const keyDir = tmpDir('profiles-keys');
  const dirA = tmpDir('claude-personal');
  const dirB = tmpDir('claude-work');

  assert.deepEqual(listProfiles(keyDir), { active: null, effective: null, profiles: [] });
  assert.throws(() => setProfile(keyDir, 'default', { model: 'sonnet' }), /not "default"/);
  assert.throws(() => setProfile(keyDir, 'bad', { note: 'key sk-ant-1234567890' }), /must not contain API keys/);
  assert.throws(() => setProfile(keyDir, 'bad', { model: 'bad model!' }), /model name/);
  assert.throws(() => setProfile(keyDir, 'bad', { model_routing: 'random' }), /same.*tiered/);

  setProfile(keyDir, 'personal', { claude_config_dir: dirA, model: 'sonnet', model_routing: 'tiered', note: 'Personal account' }, { use: true });
  setProfile(keyDir, 'work', { claude_config_dir: dirB, model: 'opus', model_routing: 'same', note: 'Work account' });
  assert.equal(activeProfile(keyDir).name, 'personal');
  assert.equal(activeProfile(keyDir).claude_config_dir, path.resolve(dirA));
  assert.equal(activeProfile(keyDir, { override: 'work' }).name, 'work');

  useProfile(keyDir, 'work');
  assert.equal(activeProfile(keyDir).name, 'work');
  assert.equal(activeProfile(keyDir).model, 'opus');

  useProfile(keyDir, 'default');
  assert.equal(activeProfile(keyDir), null);

  removeProfile(keyDir, 'work');
  assert.deepEqual(listProfiles(keyDir).profiles.map((p) => p.name), ['personal']);
});

test('CLI cut0 profile set/use/list/remove and service options round-trip cleanly', () => {
  const keyDir = tmpDir('profiles-cli-keys');
  const cfg = tmpDir('profiles-cli-cfg');
  const runCli = (...args) => execFileSync(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), ...args], { encoding: 'utf8' });

  const setOut = JSON.parse(runCli('profile', 'set', 'studio', '--claude-config', cfg, '--model', 'sonnet', '--routing', 'tiered', '--activate', '--keys', keyDir, '--json'));
  assert.equal(setOut.active, 'studio');
  const listed = JSON.parse(runCli('profile', 'list', '--keys', keyDir, '--json'));
  assert.equal(listed.effective, 'studio');
  assert.equal(listed.profiles[0].claude_config_dir, path.resolve(cfg));
  const cleared = JSON.parse(runCli('profile', 'use', 'default', '--keys', keyDir, '--json'));
  assert.equal(cleared.active, null);
  const removed = JSON.parse(runCli('profile', 'remove', 'studio', '--keys', keyDir, '--json'));
  assert.equal(removed.profiles.length, 0);

  // defaultRoot respects CLAUDE_CONFIG_DIR.
  assert.equal(defaultRoot({ CLAUDE_CONFIG_DIR: cfg }), path.join(path.resolve(cfg), 'projects'));

  // service.mjs round-trips --profile and --claude-config.
  const sa = serveArgsOf({ profile: 'studio', 'claude-config': cfg });
  assert.ok(sa.args.includes('--profile') && sa.args.includes('studio'));
  assert.ok(sa.args.includes('--claude-config') && sa.args.includes(path.resolve(cfg)));
  const parsed = optionsOf(sa.args);
  assert.equal(parsed.options.profile, 'studio');
  assert.equal(parsed.options['claude-config'], path.resolve(cfg));
});

test('switching active profile rotates CLAUDE_CONFIG_DIR and model mid-session without breaking connected lanes', async () => {
  const keyDir = tmpDir('profiles-live-keys');
  const cfgA = tmpDir('profiles-cfg-a');
  const cfgB = tmpDir('profiles-cfg-b');
  const logFile = path.join(tmpDir('profiles-agent-log'), 'runs.jsonl');

  // Fake agent records its CLAUDE_CONFIG_DIR and --model flag, then emits a valid Ask answer.
  const fakeAgent = path.join(tmpDir('profiles-fake-agent'), 'fake-claude.mjs');
  fs.writeFileSync(fakeAgent, `#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2);
const mi = args.indexOf('--model');
const model = mi >= 0 ? args[mi + 1] : null;
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ claudeConfigDir: process.env.CLAUDE_CONFIG_DIR ?? null, model }) + '\\n');
const line = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
line({ type: 'system', subtype: 'init', model: model ?? 'sonnet' });
line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Answer ready.\\nWhy: checked profile.' }] } });
line({ type: 'result', subtype: 'success', total_cost_usd: 0.001, num_turns: 1 });
`, { mode: 0o755 });

  setProfile(keyDir, 'acct-a', { claude_config_dir: cfgA, model: 'sonnet', model_routing: 'tiered' }, { use: true });
  setProfile(keyDir, 'acct-b', { claude_config_dir: cfgB, model: 'opus', model_routing: 'same' });

  const d = await startTestDaemon('profiles-live', {
    keyDir,
    agent: { command: [process.execPath, fakeAgent] },
    workFolders: false,
    claudeCode: false,
    fcpWatch: false,
  });
  daemons.push(d);

  // Create project and mint a connected chat lane.
  d.store.createProject(DAEMON, { id: 'p1', title: 'Test Film' });
  const laneToken = await mint(d, 'editor-chat', ['read', 'propose', 'post']);

  // 1. Run under acct-a (tiered -> haiku for ask, cfgA).
  const r1 = await request(`${d.api}/api/owner/run`, {
    method: 'POST', headers: board(d),
    body: { mode: 'ask', project: 'p1', text: 'Where is the boat?' },
  });
  assert.equal(r1.status, 202, r1.text);
  await waitFor(() => fs.existsSync(logFile) && fs.readFileSync(logFile, 'utf8').trim().split('\n').length >= 1, { timeoutMs: 10000 });
  await waitFor(async () => (await boardGet(d, `/api/board/runs/${r1.json.run}`)).json?.status !== 'running', { timeoutMs: 10000 });

  // 2. Switch profile via owner op agent_profile (as Settings does) with zero restart.
  const sw = await ownerPost(d, 'agent_profile', { name: 'acct-b' });
  assert.equal(sw.status, 201, sw.text);
  assert.equal(sw.json.profiles.effective, 'acct-b');

  // Verify GET /api/board/profiles reflects the switch.
  const bp = await boardGet(d, '/api/board/profiles');
  assert.equal(bp.status, 200);
  assert.equal(bp.json.effective, 'acct-b');

  // 3. Connected lane still works seamlessly after profile switch.
  const laneRead = await tool(d, laneToken, 'lane_resume', {});
  assert.equal(laneRead.status, 200);

  // 4. Next run immediately uses acct-b (same routing -> opus, cfgB) without daemon restart.
  const r2 = await request(`${d.api}/api/owner/run`, {
    method: 'POST', headers: board(d),
    body: { mode: 'ask', project: 'p1', text: 'How long is the opening?' },
  });
  assert.equal(r2.status, 202, r2.text);
  await waitFor(() => fs.readFileSync(logFile, 'utf8').trim().split('\n').length >= 2, { timeoutMs: 10000 });
  await waitFor(async () => (await boardGet(d, `/api/board/runs/${r2.json.run}`)).json?.status !== 'running', { timeoutMs: 10000 });

  const seen = fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(seen[0], { claudeConfigDir: path.resolve(cfgA), model: 'haiku' });
  assert.deepEqual(seen[1], { claudeConfigDir: path.resolve(cfgB), model: 'opus' });
});
