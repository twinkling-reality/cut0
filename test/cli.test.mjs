// The command line: a lane token from CUT0_LANE_TOKEN, one line out, exit 0 done, 2 refused,
// 1 when the daemon cannot be reached.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { atTerminal, tmpDir, makeMedia, startTestDaemon, mint, waitFor, BIN_DIR } from './helpers.mjs';
import { CLI, OWN_PORT } from './service-made.mjs';
import { DAEMON } from '../src/store.mjs';

let d;
let dir;
let tok;
// Async on purpose: the daemon runs in this process.
const cli = (args, env = {}) => new Promise((resolve) => {
  execFile(process.execPath, [CLI, ...args], { env: { HOME: dir, PATH: process.env.PATH, CUT0_API: d.api, ...env } }, (err, stdout, stderr) => {
    resolve({ code: err ? err.code : 0, stdout, stderr });
  });
});

before(async () => {
  dir = tmpDir('cli');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4']);
  d = await startTestDaemon('cli', { dataDir: path.join(dir, 'data') });
  tok = await mint(d, 'lane-cli');
});
after(async () => { await d?.stop(); });

test('ingest with the lead token; status, find, read and propose with a lane token', async () => {
  const env = { CUT0_LANE_TOKEN: tok };
  const ing = await cli(['ingest', '--project', 'demo', '--folder', path.join(dir, 'footage')], { CUT0_LANE_TOKEN: d.leadToken });
  assert.equal(ing.code, 0, ing.stderr);
  assert.match(ing.stdout, /Created project demo/);
  await waitFor(() => { const j = d.store.jobSummary('demo'); return j.total > 1 && j.idle; }, { timeoutMs: 120000 });
  const st = await cli(['status', '--project', 'demo', '--json'], env);
  assert.equal(st.code, 0);
  assert.equal(JSON.parse(st.stdout).ingest.idle, true);
  const f = await cli(['find', 'loudness', '--project', 'demo', '--json'], env);
  assert.equal(JSON.parse(f.stdout).records[0].name, 'loudness.summary');
  const claims = path.join(dir, 'claims.json');
  fs.writeFileSync(claims, JSON.stringify([{ subject: 'project', predicate: 'mood', value: 'calm', confidence: 0.5 }]));
  const p = await cli(['propose', '--project', 'demo', '--file', claims], env);
  assert.equal(p.code, 0, p.stderr);
  assert.match(p.stdout, /Proposed 1 claim/);
  const r = await cli(['read', 'cut0://projects', '--json'], env);
  assert.ok(JSON.parse(r.stdout).projects.some((x) => x.id === 'demo'));
  // A brief and a find for a scene; a --part left from before scenes is refused with the fix.
  const b = await cli(['brief', '--project', 'demo', '--scene', 'Opening', '--json'], env);
  assert.equal(b.code, 0, b.stderr);
  assert.equal(JSON.parse(b.stdout).scene_name, 'Opening');
  assert.equal((await cli(['find', 'loudness', '--project', 'demo', '--scene', 'Opening', '--json'], env)).code, 0);
  for (const cmd of [['brief', '--project', 'demo'], ['find', 'loudness', '--project', 'demo']]) {
    const old = await cli([...cmd, '--part', 'Opening'], env);
    assert.equal(old.code, 2, cmd[0]);
    assert.match(old.stderr, /parts are scenes now: send scene/);
  }
});

test('exit 2 with the fix on stderr when refused; exit 1 when the daemon is not there', async () => {
  const none = await cli(['find', 'x']);
  assert.equal(none.code, 2);
  assert.match(none.stderr, /lane token/);
  const bad = await cli(['ingest', '--project', 'demo', '--folder', '/no/such/folder'], { CUT0_LANE_TOKEN: d.leadToken });
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /does not exist/);
  const lane = await cli(['ingest', '--project', 'demo', '--folder', '/no/such/folder'], { CUT0_LANE_TOKEN: tok });
  assert.equal(lane.code, 2);
  assert.match(lane.stderr, /"ingest" scope/);
  const free = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
  const down = await cli(['status'], { CUT0_LANE_TOKEN: tok, CUT0_API: `http://127.0.0.1:${free}` });
  assert.equal(down.code, 1);
  assert.match(down.stderr, /cannot reach/);
  const help = await cli([]);
  assert.equal(help.code, 0);
  assert.match(help.stderr, /usage: cut0/);
});

test('the lead mints a lane token with the lead token from the data folder; a lane token cannot', async () => {
  const m = await cli(['token', 'mint', '--lane', 'lane-new', '--data', d.dataDir]);
  assert.equal(m.code, 0, m.stderr);
  const token = m.stdout.trim().split('\n').pop();
  assert.match(token, /^cut0_/);
  const use = await cli(['resume'], { CUT0_LANE_TOKEN: token });
  assert.equal(use.code, 0);
  assert.match(use.stdout, /lane-new/);
  const lane = await cli(['token', 'mint', '--lane', 'lane-x'], { CUT0_LANE_TOKEN: tok });
  assert.equal(lane.code, 2);
});

test('board-link shows the unused one-time link from the key folder at a terminal, and into a pipe only who runs it; without one it says how to get one', async () => {
  const r = await atTerminal([process.execPath, CLI, 'board-link', '--keys', d.keyDir], { env: { HOME: dir, PATH: process.env.PATH, CUT0_API: d.api } });
  assert.deepEqual([r.code, r.out.trim() === d.bootstrap], [0, true]);
  const piped = await cli(['board-link', '--keys', d.keyDir]);
  assert.deepEqual([piped.code, piped.stdout === '', piped.stderr], [2, true, 'Run this yourself in Terminal: it signs you in.\n']);
  assert.equal(fs.statSync(path.join(d.keyDir, 'board-link')).mode & 0o777, 0o600);
  const none = await cli(['board-link', '--keys', path.join(dir, 'no-keys-here')]);
  assert.equal(none.code, 2);
  assert.match(none.stderr, /start cut0 serve/);
});

test('cut0 demo refuses reserved ports and non-empty folders with exit code 2', async () => {
  const reserved = await cli(['demo', '--port', OWN_PORT, '--no-serve']);
  assert.equal(reserved.code, 2);
  assert.match(reserved.stderr, /reserved/);
  const full = path.join(dir, 'demo-existing');
  fs.mkdirSync(full, { recursive: true });
  fs.writeFileSync(path.join(full, 'x.txt'), 'keep');
  const blocked = await cli(['demo', '--port', '0', '--data', full, '--no-serve']);
  assert.equal(blocked.code, 2);
  assert.match(blocked.stderr, /not empty/);

  // Non-empty sibling -keys and -footage folders are refused cleanly with exit code 2.
  const sibKeysBase = path.join(dir, 'demo-sib-keys');
  fs.mkdirSync(`${sibKeysBase}-keys`, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(`${sibKeysBase}-keys`, 'keep'), 'x');
  const blockedKeys = await cli(['demo', '--port', '0', '--data', sibKeysBase, '--no-serve']);
  assert.equal(blockedKeys.code, 2);
  assert.match(blockedKeys.stderr, /keys/);
  assert.equal(fs.existsSync(sibKeysBase), false);

  const sibFootBase = path.join(dir, 'demo-sib-footage');
  fs.mkdirSync(`${sibFootBase}-footage`, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(`${sibFootBase}-footage`, 'keep'), 'x');
  const blockedFoot = await cli(['demo', '--port', '0', '--data', sibFootBase, '--no-serve']);
  assert.equal(blockedFoot.code, 2);
  assert.match(blockedFoot.stderr, /footage/);
  assert.equal(fs.existsSync(sibFootBase), false);

  // --cache without a path is refused cleanly.
  const badCacheFlag = await cli(['demo', '--port', '0', '--data', path.join(dir, 'demo-bad-cache'), '--cache', '--no-serve']);
  assert.equal(badCacheFlag.code, 2);
  assert.match(badCacheFlag.stderr, /--cache/);

  // --cache <dir> and CUT0_EXTRACT_CACHE reuse the cached Swift extractor without running swiftc.
  const failSwiftDir = path.join(dir, 'fail-swiftc');
  fs.mkdirSync(failSwiftDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(failSwiftDir, 'swiftc'), `#!${process.execPath}\nconsole.error('swiftc should not run');\nprocess.exit(99);\n`, { mode: 0o700 });
  const noSwiftPath = `${failSwiftDir}:${process.env.PATH}`;

  const freshDir = path.join(dir, 'demo-fresh');
  const okDemo = await cli(['demo', '--port', '0', '--data', freshDir, '--cache', BIN_DIR, '--no-serve'], { PATH: noSwiftPath });
  assert.equal(okDemo.code, 0, okDemo.stderr);
  assert.match(okDemo.stdout, /Demo ready in/);
  assert.ok(fs.readdirSync(path.join(freshDir, 'bin')).some((f) => f.startsWith('cut0-extract-')));

  const freshEnvDir = path.join(dir, 'demo-fresh-env');
  const okEnvDemo = await cli(['demo', '--port', '0', '--data', freshEnvDir, '--no-serve'], { PATH: noSwiftPath, CUT0_EXTRACT_CACHE: BIN_DIR });
  assert.equal(okEnvDemo.code, 0, okEnvDemo.stderr);
  assert.match(okEnvDemo.stdout, /Demo ready in/);
  assert.ok(fs.readdirSync(path.join(freshEnvDir, 'bin')).some((f) => f.startsWith('cut0-extract-')));
});

test('a command told which cut0 to ask, by its data folder or its port, asks that one or none', async () => {
  const other = await startTestDaemon('cli-other', { dataDir: path.join(dir, 'other') });
  const lane = await mint(other, 'lane-other');
  const env = { CUT0_LANE_TOKEN: lane };
  const id = 'quay';
  other.store.createProject(DAEMON, { id, title: 'Made up' });
  const read = (args, more = {}) => cli(['read', 'cut0://projects', '--json', ...args], { ...env, ...more });
  const films = (r) => JSON.parse(r.stdout).projects.map((p) => p.id);
  try {
    // CUT0_API names the first one all along.
    assert.equal((await read([])).code, 2, 'its key is not one of the first');
    assert.deepEqual(films(await read(['--data', other.dataDir])), [id]);
    assert.deepEqual(films(await read(['--port', String(other.port)])), [id]);
    assert.deepEqual(films(await read(['--port', String(other.port), '--data', other.dataDir])), [id]);
    const apart = await read(['--port', String(d.port), '--data', other.dataDir]);
    assert.deepEqual([apart.code, apart.stdout], [2, '']);
    assert.equal(apart.stderr.trim(), `The cut0 of the data folder ${other.dataDir} runs on port ${other.port}, not on ${d.port}. Nothing was asked of either.`);
    const both = await read(['--port', String(other.port), '--api', other.api]);
    assert.deepEqual([both.code, both.stderr.trim()], [2, '--api and --port both say where cut0 is. Give one of them.']);
    // The lead's commands too: the backup is of the one that was named.
    const b = await cli(['backup', '--data', other.dataDir]);
    assert.deepEqual([b.code, fs.readdirSync(path.join(other.dataDir, 'backups')).length], [0, 1], b.stderr);
    assert.equal(fs.existsSync(path.join(d.dataDir, 'backups')) && fs.readdirSync(path.join(d.dataDir, 'backups')).length > 0, false);
  } finally { await other.stop(); }
  // Stopped: the first one still answers, on the address in CUT0_API, and is not asked.
  for (const args of [['read', 'cut0://projects'], ['backup'], ['md', '--project', id, '--out', path.join(dir, 'md')]]) {
    const r = await cli([...args, '--data', other.dataDir], env);
    assert.deepEqual([r.code, r.stdout], [1, ''], args[0]);
    assert.match(r.stderr, /^No cut0 runs on the data folder .*other, so nothing was asked\. Start it: .*CUT0_DATA=.*other zsh scripts\/dev\.zsh start\n$/);
  }
  assert.match((await cli(['status', '--data', path.join(dir, 'never')])).stderr, /^No cut0 runs on the data folder .*never, so nothing was asked/);
});
