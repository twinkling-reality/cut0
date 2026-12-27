// The link that opens the board as the owner is shown to a person at a terminal and to nobody else: into
// a file or a pipe, where the login service and scripts/dev.zsh keep a log, every command that starts a
// cut0 says how to see it instead. Made-up folders, a port of its own, the example film's test patterns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, atTerminal, waitFor } from './helpers.mjs';
import { freePort } from './free-port.mjs';
import { tempDir } from './temp-folder.mjs';

const CLI = path.join(ROOT, 'bin', 'cut0.mjs');
const GUARD = path.join(ROOT, 'test', 'never-the-real-port.mjs');
const dir = tempDir('sign-in-link');
fs.mkdirSync(path.join(dir, 'home'));
const env = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, HOME: path.join(dir, 'home') };
const run = (args) => new Promise((resolve) => { execFile(process.execPath, ['--import', GUARD, CLI, ...args], { env, encoding: 'utf8' }, (e, stdout, stderr) => resolve({ code: e?.code ?? 0, stdout, stderr })); });
// A command that goes on running, its words into a pipe, until it has said what it waits for.
async function upto(args, done, t) {
  const child = spawn(process.execPath, ['--import', GUARD, CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => new Promise((resolve) => { if (child.exitCode !== null) resolve(); else { child.once('exit', resolve); child.kill('SIGTERM'); } }));
  let said = '';
  for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', (c) => { said += c; });
  await waitFor(() => done.test(said) || (child.exitCode !== null && assert.fail(`it ended: ${said.replace(/#code=\S+/g, '(link)')}`)), { timeoutMs: 120000 });
  return () => said;
}
const holds = (text) => /#code=/.test(text);
// It goes on working meanwhile: a file of its own that it took away since it was listed holds nothing.
const read = (file) => { try { return fs.readFileSync(file, 'latin1'); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; } };
const inFiles = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && holds(read(path.join(f.parentPath, f.name)))).map((f) => f.name);

for (const [what, args, done] of [
  ['serve', async (p) => ['serve', '--port', String(await freePort()), '--data', p('data'), '--keys', p('data-keys'), '--claude-projects', p('chats')], /To see it: .*\n/],
  ['demo', async (p) => ['demo', '--port', String(await freePort()), '--data', p('data'), '--keys', p('data-keys'), '--cache', p('cache')], /Ctrl-C stops it[\s\S]*\n/],
]) {
  test(`${what} into a file or a pipe prints no link and says how to see it, and that works`, async (t) => {
    const p = (name) => path.join(dir, what, name);
    fs.mkdirSync(path.join(dir, what));
    const said = await upto(await args(p), done, t);
    assert.ok(!holds(said()), 'the link is in what it printed');
    assert.match(said(), /node bin\/cut0\.mjs board-link .*--keys /);
    assert.deepEqual(inFiles(p('data')), []);
    const line = /node bin\/cut0\.mjs (board-link .*)/.exec(said())[1].trim();
    const words = line.split(' ').map((w) => w.replace(/^'|'$/g, ''));
    const r = await atTerminal([process.execPath, '--import', GUARD, CLI, ...words], { env });
    assert.deepEqual([r.code, holds(r.out)], [0, true]);
    const piped = await run(words);
    assert.deepEqual([piped.code, piped.stdout === '', piped.stderr], [2, true, 'Run this yourself in Terminal: it signs you in.\n']);
  });
}
