// What the person or their program has in the settings cut0 writes in (src/setup/programs.mjs) is theirs: it is there
// after cut0's lines went, whatever was changed in between, and nothing is written where that is not sure, in a file the
// page did not name, or with no press for that program. In made-up homes and folders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, ownerPost, startTestDaemon, tmpDir } from './helpers.mjs';
import { cut0, freePort, ok } from './loop-made.mjs';
import { foldersOf } from '../src/agent-loop/connection.mjs';
import { planProgram, takeProgram, writeProgram } from '../src/setup/programs.mjs';
import { jsonValue } from '../src/setup/settings-text.mjs';

const root = fs.realpathSync(tmpDir('programs-theirs'));
const home = path.join(root, 'home');
const keyDir = path.join(root, 'keys');
const film = (name, files = {}) => {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  return dir;
};
const all = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => { const p = path.join(f.parentPath, f.name); return [path.relative(dir, p), fs.readFileSync(p, 'utf8')]; }).sort());
const plan = (id, folder, lane = 'chat-1') => planProgram(id, { folder, home, lane, keyDir, project: 'made', end: (l, k) => `node /made/cut0.mjs check --lane ${l} --keys ${k} --at end` });
const take = (id, folder, wrote, lane = 'chat-1') => takeProgram(id, { folder, home, lane, keyDir, wrote }).left.map((f) => path.relative(folder, f));
let n = 0;
// Connected, one file changed by the person, disconnected: what is there then, and what cut0 could not take out.
function after(id, files, file, change) {
  const dir = film(`${id} ${++n}`, files);
  const wrote = writeProgram(plan(id, dir));
  if (file) fs.writeFileSync(path.join(dir, file), change(fs.readFileSync(path.join(dir, file), 'utf8')));
  const left = take(id, dir, wrote);
  return { left, now: all(dir) };
}

test('what they put among cut0\'s lines stays when those go', () => {
  const edit = (change) => (text) => { const v = JSON.parse(text); change(v); return JSON.stringify(v, null, 2); };
  const mine = { type: 'command', command: 'say mine' };
  const codex = after('codex', {}, '.codex/hooks.json', edit((v) => v.hooks.Stop[0].hooks.push(mine)));
  assert.deepEqual([codex.left, JSON.parse(codex.now['.codex/hooks.json'])], [[], { hooks: { Stop: [{ hooks: [mine] }] } }]);
  const anti = after('antigravity', {}, '.agents/hooks.json', edit((v) => { v.cut0.PostToolUse = [mine]; }));
  assert.deepEqual([anti.left, JSON.parse(anti.now['.agents/hooks.json'])], [[], { cut0: { PostToolUse: [mine] } }]);
  const toml = 'model = "x"\n\n[mcp_servers.mine]\ncommand = "y"\n';
  assert.deepEqual(after('codex', { '.codex/config.toml': 'model = "x"\n' }, '.codex/config.toml', (t) => t.replace('# cut0: end', '\n[mcp_servers.mine]\ncommand = "y"\n# cut0: end')), { left: [], now: { '.codex/config.toml': toml } });
  // A file that ended in the middle of a line, and has more behind cut0's lines since.
  assert.deepEqual(after('codex', { '.codex/config.toml': 'model = "x"' }, '.codex/config.toml', (t) => `${t}[mcp_servers.mine]\ncommand = "y"\n`), { left: [], now: { '.codex/config.toml': 'model = "x"\n[mcp_servers.mine]\ncommand = "y"\n' } });
  assert.deepEqual(after('zed', { 'AGENTS.md': '# Notes\n' }, 'AGENTS.md', (t) => t.replace('<!-- cut0: end -->', 'Never cut the bell.\n<!-- cut0: end -->')), { left: [], now: { 'AGENTS.md': '# Notes\nNever cut the bell.\n' } });
  for (const text of ['// mine: ask Ana first\n{}\n', '{\n  // mine\n}\n', '{}\n']) assert.deepEqual(after('cursor', { '.cursor/hooks.json': text }), { left: [], now: { '.cursor/hooks.json': text } });
});

test('lines whose marks are gone are taken out where that is sure, and named where it is not', () => {
  const bare = (t) => t.replace(/^#.*\n/gm, '');
  assert.deepEqual(after('codex', { '.codex/config.toml': 'model = "x"\n' }, '.codex/config.toml', bare), { left: [], now: { '.codex/config.toml': 'model = "x"\n\n' } });
  const zed = after('zed', { 'AGENTS.md': '# Notes\n' }, 'AGENTS.md', (t) => t.replace(/^<!--.*\n/gm, ''));
  assert.deepEqual(zed.left, ['AGENTS.md']);
  assert.match(zed.now['AGENTS.md'], /^# Notes\n\n## The film in this folder\n/);
});

test('a chat that is disconnected takes its own lines out, and not those of the one that is there now', () => {
  for (const id of ['codex', 'zed', 'cursor']) {
    const dir = film(`${id} of two`);
    const first = writeProgram(plan(id, dir, 'chat-1'));
    writeProgram(plan(id, dir, 'chat-2'));
    const now = all(dir);
    assert.deepEqual(take(id, dir, first, 'chat-1'), []);
    assert.deepEqual(all(dir), now, id);
    assert.doesNotMatch(Object.values(now).join('\n'), /chat-1/);
  }
});

test('one that fails half way leaves every file as it was', () => {
  for (const [id, files] of [['codex', { '.codex/config.toml': 'model = "x"\n', '.codex/hooks.json': '{}\n' }], ['cursor', { '.cursor/hooks.json': '{}\n', '.cursor/mcp.json': '{}\n' }], ['codex', {}]]) {
    const dir = film(`${id} half ${++n}`, files);
    const p = plan(id, dir);
    p[1].mode = 'none'; // the second write fails, as on a full disk
    assert.throws(() => writeProgram(p), /mode/);
    assert.deepEqual(all(dir), files);
  }
});

test('nothing is written in a file that would not come back as it was, or that they made read only', () => {
  const refused = (id, files, change, why) => {
    const dir = film(`${id} no ${++n}`, files);
    const [file] = Object.keys(files);
    change?.(path.join(dir, file));
    assert.throws(() => plan(id, dir), why);
    fs.chmodSync(path.dirname(path.join(dir, file)), 0o755);
    fs.chmodSync(path.join(dir, file), 0o644);
    assert.deepEqual(fs.readFileSync(path.join(dir, file)), Buffer.from(Object.values(files)[0]));
  };
  refused('zed', { 'AGENTS.md': Buffer.from('caf\xe9\n', 'latin1') }, null, /is not written in UTF-8, so cut0 does not write it/);
  refused('codex', { '.codex/config.toml': `#${'x'.repeat(5e6)}\n` }, null, /is larger than any settings are/);
  refused('codex', { '.codex/config.toml': 'a = 1\n' }, (f) => fs.chmodSync(f, 0o444), /config\.toml is read only, so cut0 does not write it/);
  refused('codex', { '.codex/config.toml': 'a = 1\n' }, (f) => fs.chmodSync(f, 0), /cannot be read/);
  refused('codex', { '.codex/config.toml': 'a = 1\n' }, (f) => fs.chmodSync(path.dirname(f), 0o555), /\.codex is read only, so cut0 does not write there/);
  // Codex reads a file with one name twice not at all.
  refused('codex', { '.codex/config.toml': '[mcp_servers]\ncut0 = { command = "x" }\n' }, null, /has a server called cut0 already/);
  refused('codex', { '.codex/config.toml': 'a = """\nb\n' }, null, /a text is not closed/);
});

test('only a press that named the files writes them, also once Claude is connected for every folder', async (t) => {
  let who = null;
  const dataDir = path.join(root, 'data');
  const desktop = path.join(home, 'Library', 'Application Support', 'Claude');
  for (const p of [desktop, path.join(home, '.claude')]) fs.mkdirSync(p, { recursive: true });
  const d = await startTestDaemon('programs-theirs', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir, keyDir, port: await freePort(), claude: { home }, claudeProjects: tmpDir('programs-theirs-claude'), setup: { caller: async () => who, forward: ['/usr/bin/true'] } });
  t.after(() => d.stop());
  const use = async (cwd, args = [], env = {}) => (await cut0(['use', ...args, '--data', dataDir, '--keys', keyDir], { cwd, env: { HOME: home, ...env } })).out;
  const view = async (out) => ok(await boardGet(d, `/api/board/setup?id=${/#\/see\/(s\d+)/.exec(out)[1]}`));
  const press = (o, take = o.items.map((x) => x.key)) => ownerPost(d, 'turn_on', { offer: o.id, seen: o.seen, take });
  const chat = (out) => /this chat is (chat-\d+)/.exec(out)?.[1];
  ok(await ownerPost(d, 'connect_claude', { on: true }), 201);

  // In a chat of Claude Code, which that press connects at once, another program is asked about all the same.
  for (const [i, id] of ['codex', 'claude-desktop'].entries()) {
    const dir = film(`at once ${id}`);
    who = { folder: dir, pid: 10 + i };
    const out = await use(dir, ['--for', id], { CLAUDECODE: '1' });
    assert.match(out, /one press turns it on/);
    assert.deepEqual([all(dir), fs.readdirSync(desktop)], [{}, []]);
  }

  // The person connected Codex in a folder and disconnected it. A chat of Claude Code there gets one of its own.
  const dir = film('once codex');
  who = null;
  ok(await press(await view(await use(dir, ['--for', 'codex']))), 201);
  const codex = chat(await use(dir, ['--for', 'codex']));
  ok(await ownerPost(d, 'disconnect', { lane: codex }), 201);
  who = { folder: dir, pid: 20 };
  const claude = chat(await use(dir, [], { CLAUDECODE: '1' }));
  assert.notEqual(claude, codex);
  assert.deepEqual([all(dir), foldersOf(keyDir, codex)[0].program], [{}, 'codex']);

  // Another file comes first for Zed after the page named one: the press is for the one that was named.
  who = null;
  const zed = film('zed', { 'AGENTS.md': '# a\n' });
  const o = await view(await use(zed, ['--for', 'zed']));
  assert.deepEqual(o.items[0].writes, ['.zed/settings.json', 'AGENTS.md']);
  fs.writeFileSync(path.join(zed, '.rules'), '# b\n');
  const r = await press(o);
  assert.equal(r.status, 409);
  assert.match(r.text, /it would write in another file/);
  assert.deepEqual(all(zed), { '.rules': '# b\n', 'AGENTS.md': '# a\n' });
  const again = await view(`#/see/${o.id}`);
  assert.deepEqual(again.items[0].writes, ['.zed/settings.json', '.rules']);
  ok(await press(again), 201);
  assert.ok(jsonValue(all(zed)['.zed/settings.json']).context_servers.cut0);

  // Lines cut0 could not take out are not said to be out.
  const f = path.join(zed, '.zed', 'settings.json');
  const lane = chat(await use(zed, ['--for', 'zed']));
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('{', '{ broken'));
  ok(await ownerPost(d, 'disconnect', { lane }), 201);
  assert.equal(all(zed)['.rules'], '# b\n');
  const out = await cut0(['hooks', 'remove', lane, '--keys', keyDir], { cwd: zed, env: { HOME: home } });
  assert.match(out.out, /^cut0's lines are still in \S+settings\.json: .* Take them out by hand\./);
});

test('a film folder that is a link by now gets nothing written where it leads', () => {
  const dir = film('linked');
  const other = film('elsewhere', { 'AGENTS.md': '# Not the film\n' });
  const wrote = writeProgram(plan('zed', dir));
  take('zed', dir, wrote);
  fs.rmSync(dir, { recursive: true });
  fs.symlinkSync(other, dir);
  assert.throws(() => plan('zed', dir), /linked is a link, so cut0 writes nothing in it/);
  assert.deepEqual(all(other), { 'AGENTS.md': '# Not the film\n' });
});
