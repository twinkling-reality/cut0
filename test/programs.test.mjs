// Agents in other programs than Claude Code, connected with the one yes (src/setup/programs.mjs): Codex, Gemini
// CLI, Cursor, Zed, Antigravity and Claude Desktop. Each one's own settings get cut0's tools and, where it has
// hooks, what makes it hear by itself; the person sees which files before the press; all of it goes again with
// the chat. In made-up homes and folders: no program is started, and no setting of this Mac is touched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { boardGet, ownerPost, startTestDaemon, tmpDir } from './helpers.mjs';
import { cut0, freePort, ok } from './loop-made.mjs';
import { foldersOf, readKey } from '../src/agent-loop/connection.mjs';
import { PROGRAMS, foundHere, whoAsks } from '../src/setup/programs.mjs';
import { jsonValue } from '../src/setup/settings-text.mjs';

const root = fs.realpathSync(tmpDir('programs'));
const home = path.join(root, 'home');
const keyDir = path.join(root, 'keys');
const dataDir = path.join(root, 'data');
let d;
before(async () => {
  fs.mkdirSync(home);
  d = await startTestDaemon('programs', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir, keyDir, port: await freePort(), claude: { home }, claudeProjects: tmpDir('programs-claude') });
});
after(async () => { await d?.stop(); });

const use = (cwd, args = [], env = {}) => cut0(['use', ...args, '--data', dataDir, '--keys', keyDir], { cwd, env: { HOME: home, ...env } });
const view = async (id) => ok(await boardGet(d, `/api/board/setup?id=${id}`));
const idIn = (text) => /#\/see\/(s\d+)/.exec(text)?.[1];
const press = async (id, take = ['hear', 'follow']) => ownerPost(d, 'turn_on', { offer: id, seen: (await view(id)).seen, take });
const film = (name, files = {}) => {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  return dir;
};
// Every file under a folder, with what is in it.
const all = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => { const p = path.join(f.parentPath, f.name); return [path.relative(dir, p), fs.readFileSync(p, 'utf8')]; }).sort());
const words = (line) => [...line.matchAll(/'((?:[^']|'\\'')*)'|(\S+)/g)].map((m) => (m[1] !== undefined ? m[1].replaceAll("'\\''", "'") : m[2]));
// What a program runs for a moment: the line in its settings, with what it says on its input; its answer.
const runs = async (line, input, cwd) => { const [, file, ...args] = words(line); assert.ok(path.isAbsolute(file)); const r = await cut0(args, { input: JSON.stringify(input), cwd, env: { HOME: home } }); assert.deepEqual([r.code, r.err], [0, '']); return r.out ? JSON.parse(r.out) : null; };
// The program of cut0's a chat keeps for its tools, as its settings say it, asked one thing after the other.
async function tools({ command, args }, cwd, questions) {
  const p = spawn(command, args, { cwd, env: { PATH: process.env.PATH, HOME: home } });
  let out = '';
  p.stdout.on('data', (c) => { out += c; });
  const answers = [];
  for (const [i, q] of questions.entries()) {
    p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: i + 1, ...q })}\n`);
    for (const end = Date.now() + 15000; out.split('\n').length <= i + 1;) { assert.ok(Date.now() < end, 'no answer'); await new Promise((r) => setTimeout(r, 10)); }
    answers.push(JSON.parse(out.split('\n')[i]).result);
    await new Promise((r) => setTimeout(r, 60));
  }
  p.stdin.end();
  await new Promise((r) => p.on('close', r));
  return answers;
}
const HELLO = { method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'made up', version: '1' } } };
const CALL = { method: 'tools/call', params: { name: 'lane_resume', arguments: {} } };
const decide = (project, text) => ownerPost(d, 'precedent', { project, kind: 'rule', scope: 'rule', scene: 'whole film', text });

const THEIRS = {
  codex: { '.codex/config.toml': 'model = "made-up"\n\n[mcp_servers.other]\ncommand = "x"' },
  gemini: { '.gemini/settings.json': '{\n  "theme": "night",\n  "hooks": { "AfterAgent": [{ "hooks": [{ "type": "command", "command": "say done" }] }] }\n}\n' },
  cursor: { '.cursor/mcp.json': '{ "mcpServers": { "other": { "command": "x" } } }\n' },
  zed: { '.zed/settings.json': '// how this folder looks\n{\n    "tab_size": 2, // small\n}\n', 'CLAUDE.md': '# Notes\n\nKeep it short.\n' },
  antigravity: {},
};
const SERVER = {
  codex: (f) => { const t = f['.codex/config.toml']; return { command: JSON.parse(/\[mcp_servers\.cut0\]\ncommand = (".*")/.exec(t)[1]), args: JSON.parse(/\nargs = (\[.*\])/.exec(t)[1]) }; },
  gemini: (f) => jsonValue(f['.gemini/settings.json']).mcpServers.cut0,
  cursor: (f) => jsonValue(f['.cursor/mcp.json']).mcpServers.cut0,
  zed: (f) => jsonValue(f['.zed/settings.json']).context_servers.cut0,
  antigravity: (f) => jsonValue(f['.agents/mcp_config.json']).mcpServers.cut0,
};
const WRITES = { codex: '.codex/config.toml, .codex/hooks.json', gemini: '.gemini/settings.json', cursor: '.cursor/mcp.json, .cursor/hooks.json', zed: '.zed/settings.json, CLAUDE.md', antigravity: '.agents/mcp_config.json, .agents/hooks.json' };
const ENV = { codex: { CODEX_THREAD_ID: 'made-up' }, gemini: { GEMINI_CLI: '1' }, cursor: { CURSOR_AGENT: '1' }, antigravity: { ANTIGRAVITY_AGENT: '1' } };

for (const id of Object.keys(THEIRS)) test(`${PROGRAMS[id].name}: one press connects the one that asks, the files are named first, and they are as before once it is disconnected`, async () => {
  const dir = film(`film of ${id}`, THEIRS[id]);
  const was = all(dir);
  const r = await use(dir, ENV[id] ? [] : ['--for', id], ENV[id]);
  assert.equal(r.code, 0, r.err);
  const o = await view(idIn(r.out));
  assert.equal(o.program, PROGRAMS[id].name);
  assert.equal(o.items[0].value, PROGRAMS[id].name);
  assert.deepEqual(o.items[0].facts.find(([k]) => k === 'Writes'), ['Writes', WRITES[id]]);
  assert.deepEqual(o.items[0].writes, WRITES[id].split(', '));
  assert.deepEqual(all(dir), was, 'nothing before the press');
  ok(await press(o.id), 201);
  const now = all(dir);
  assert.deepEqual(Object.keys(now).filter((f) => now[f] !== was[f]).sort(), WRITES[id].split(', ').sort());
  const lane = (await view(o.id)).project && Object.keys(ok(await boardGet(d, `/api/board/story?project=${o.project}`)).called ?? {}).at(-1);
  const on = await use(dir, ENV[id] ? [] : ['--for', id], ENV[id]);
  assert.match(on.out, new RegExp(`From its next start ${PROGRAMS[id].name} has these tools in its own list`));
  const chat = /this chat is (chat-\d+)/.exec(on.out)[1];
  if (lane) assert.equal(lane, chat);
  const { token } = readKey(keyDir, chat);
  assert.equal(Object.values(now).some((text) => text.includes(token)), false, 'no key in any of them');
  // Its tools, as its settings start them, with the brief in the first answer and no more than once.
  const server = SERVER[id](now);
  const [, first, second] = await tools(server, dir, [HELLO, CALL, CALL]);
  assert.equal(first.structuredContent.lane, chat);
  assert.match(first.content.at(-1).text, new RegExp(`This chat is chat-|${o.project}, titled`));
  assert.equal(first.structuredContent.from_cut0, first.content.at(-1).text);
  assert.equal(second.structuredContent.from_cut0, undefined);
  // What was decided since comes with the next answer, once.
  ok(await decide(o.project, 'Never two boats in a row'), 201);
  const [, news, none] = await tools(server, dir, [HELLO, CALL, CALL]);
  assert.match(news.structuredContent.from_cut0, /Never two boats in a row/);
  assert.equal(none.structuredContent.from_cut0, undefined);
  // Disconnected, every file is as it was; connected again by one press, they are back.
  ok(await ownerPost(d, 'disconnect', { lane: chat }), 201);
  assert.deepEqual(all(dir), was);
  ok(await ownerPost(d, 'connect', { project: o.project, lane: chat, again: true }), 201);
  assert.deepEqual(all(dir), now);
  const out = await cut0(['hooks', 'remove', chat, '--keys', keyDir], { cwd: dir, env: { HOME: home } });
  assert.match(out.out, new RegExp(`Took cut0's lines for ${chat} out of the settings of ${PROGRAMS[id].name}`));
  assert.deepEqual(all(dir), was);
  assert.deepEqual([foldersOf(keyDir, chat), readKey(keyDir, chat)], [[], null]);
});

// What each says as something happens, as its documentation gives it, and where its answer has the words.
const HOOKS = {
  codex: {
    file: '.codex/hooks.json', of: (s, e) => s.hooks[e].at(0).hooks[0].command,
    say: (e, more) => ({ session_id: 'th-1', hook_event_name: e, ...more }), context: (r) => r.hookSpecificOutput.additionalContext,
    start: 'SessionStart', turn: 'UserPromptSubmit', wrote: ['PostToolUse', (f) => ({ tool_name: 'apply_patch', tool_input: { command: `*** Begin Patch\n*** Add File: ${path.basename(f)}\n+{}` }, tool_response: 'ok' })], end: 'Stop', ends: (r) => r.decision === 'block' && r.reason, again: { stop_hook_active: true },
  },
  gemini: {
    file: '.gemini/settings.json', of: (s, e) => s.hooks[e].find((g) => /cut0\.mjs/.test(JSON.stringify(g))).hooks[0].command,
    say: (e, more) => ({ session_id: 'g-1', hook_event_name: e, ...more }), context: (r) => r.hookSpecificOutput.additionalContext,
    start: 'SessionStart', turn: 'BeforeAgent', wrote: ['AfterTool', (f) => ({ tool_name: 'write_file', tool_input: { file_path: f }, tool_response: {} })], end: 'AfterAgent', ends: (r) => r.decision === 'deny' && r.reason, again: { stop_hook_active: true },
  },
  cursor: {
    file: '.cursor/hooks.json', of: (s, e) => s.hooks[e][0].command,
    say: (e, more, dir) => ({ conversation_id: 'c-1', hook_event_name: e, workspace_roots: [dir], ...more }), context: (r) => r.additional_context,
    start: 'sessionStart', turn: ['postToolUse', { tool_name: 'MCP:brief', tool_input: {} }], wrote: ['postToolUse', (f) => ({ tool_name: 'Write', tool_input: { path: f } })], end: 'stop', ends: (r) => r.followup_message, again: { loop_count: 1 },
  },
  antigravity: {
    file: '.agents/hooks.json', of: (s, e) => s.cut0[e][0].command,
    say: (e, more, dir) => ({ conversationId: 'a-1', hookEventName: e, workspacePaths: [dir], ...more }), context: (r) => r.injectSteps[0].systemMessage.systemMessage,
    start: 'SessionStart', turn: 'PreInvocation', wrote: ['PreInvocation', () => ({})], end: 'Stop', ends: (r) => r.decision === 'continue' && r.reason, again: { continuationActive: true },
  },
};
for (const [id, H] of Object.entries(HOOKS)) test(`${PROGRAMS[id].name} hears by itself through its own hooks, in its own words, and then not a second time with its tools`, async () => {
  const dir = film(`hooks of ${id}`);
  const o = await view(idIn((await use(dir, [], ENV[id])).out));
  ok(await press(o.id), 201);
  const settings = jsonValue(fs.readFileSync(path.join(dir, H.file), 'utf8'));
  const fire = async (e, more = {}) => { const [event, with_] = Array.isArray(e) ? e : [e, {}]; return runs(H.of(settings, event), { cwd: id === 'cursor' || id === 'antigravity' ? undefined : dir, ...H.say(event, { ...with_, ...more }, dir) }, dir); };
  assert.match(H.context(await fire(H.start)), new RegExp(`This chat is chat-|${o.project}, titled`));
  assert.equal(await fire(H.turn), null, 'nothing new, no words');
  ok(await decide(o.project, 'The harbour comes first'), 201);
  assert.match(H.context(await fire(H.turn)), /The harbour comes first/);
  assert.equal(await fire(H.turn), null);
  // A version with a clip that is nowhere: said as it is saved.
  const file = path.join(dir, 'Opening-v1.json');
  fs.writeFileSync(file, JSON.stringify({ part: 'Opening', fps: 25, shots: [{ num: '1', rec: [0, 50], media: 'no such clip.mov', in: 0, out: 2, what: 'a boat', why: 'it starts there' }] }));
  d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick();
  const [event, more] = H.wrote;
  const said = H.context(await fire(event, more(file)));
  assert.match(said, /Opening/);
  assert.match(said, /clip/);
  assert.match(H.ends(await fire(H.end)), /no preview movie/, 'what it left behind keeps it at work');
  assert.equal(await fire(H.end, H.again), null, 'once');
  // Now that its hooks were seen to run, the answers of its tools carry nothing beside.
  ok(await decide(o.project, 'No music over the bell'), 201);
  const chat = /this chat is (chat-\d+)/.exec((await use(dir, [], ENV[id])).out)[1];
  const [, first] = await tools(SERVER[id](all(dir)), dir, [HELLO, CALL]);
  assert.equal(first.structuredContent.lane, chat);
  assert.equal(first.structuredContent.from_cut0, undefined);
});

test('Claude Desktop has no folder: its one file is written, for each film a server of its own, and goes back whole', async () => {
  const file = path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const was = '{\n  "globalShortcut": "",\n  "mcpServers": {\n    "files": { "command": "npx", "args": ["-y", "made-up"] }\n  }\n}\n';
  fs.writeFileSync(file, was);
  const chats = [];
  for (const name of ['desk one', 'desk two']) {
    const dir = film(name);
    const o = await view(idIn((await use(dir, ['--for', 'claude-desktop'])).out));
    assert.deepEqual(o.items[0].facts.find(([k]) => k === 'Writes'), ['Writes', '~/Library/Application Support/Claude/claude_desktop_config.json']);
    ok(await press(o.id), 201);
    assert.deepEqual(all(dir), {});
    const on = await use(dir, ['--for', 'claude-desktop']);
    assert.match(on.out, /quits it and opens it again/);
    chats.push(/this chat is (chat-\d+)/.exec(on.out)[1]);
  }
  const servers = jsonValue(fs.readFileSync(file, 'utf8')).mcpServers;
  assert.deepEqual(Object.keys(servers).sort(), ['cut0', 'cut0-desk-two', 'files']);
  assert.ok(servers.cut0.args.includes(chats[0]) && servers['cut0-desk-two'].args.includes(chats[1]));
  for (const lane of chats) ok(await ownerPost(d, 'disconnect', { lane }), 201);
  assert.equal(fs.readFileSync(file, 'utf8'), was);
});

test('two programs in one folder are two chats, each with its own name', async () => {
  const dir = film('shared');
  const a = await view(idIn((await use(dir, [], ENV.codex)).out));
  ok(await press(a.id), 201);
  const r = await use(dir, [], ENV.gemini);
  const b = await view(idIn(r.out));
  assert.deepEqual([b.program, b.items.map((x) => x.key)], ['Gemini CLI', ['hear']]);
  ok(await press(b.id, ['hear']), 201);
  const one = (await use(dir, [], ENV.codex)).out;
  const two = (await use(dir, [], ENV.gemini)).out;
  const chat = (s) => /this chat is (chat-\d+)/.exec(s)[1];
  assert.notEqual(chat(one), chat(two));
  assert.ok(one.includes(`call --lane ${chat(one)}`) && two.includes(`call --lane ${chat(two)}`), 'the line names the chat, since two work here');
  const names = d.store ? ok(await boardGet(d, `/api/board/setup?id=${b.id}`)) : null;
  assert.equal(names.items[0].done.value, 'On');
});

test('what cannot be written whole is said to the agent and asked of nobody', async () => {
  const cases = [
    ['codex', '.codex/config.toml', '[mcp_servers.cut0]\nurl = "http://127.0.0.1:1/mcp"\n', /has a server called cut0 already/],
    ['cursor', '.cursor/mcp.json', '{ "mcpServers": { "cut0": { "url": "http://127.0.0.1:1/mcp" } } }', /has a server called cut0 already/],
    ['gemini', '.gemini/settings.json', '{ "theme": ', /could not add to .*settings\.json/],
    ['zed', '.zed/settings.json', '{ "context_servers": [] }', /something else than cut0 can add to/],
  ];
  for (const [id, f, text, why] of cases) {
    const dir = film(`bad ${id}`, { [f]: text });
    const r = await use(dir, ['--for', id]);
    assert.equal(r.code, 2);
    assert.match(r.err, why);
    assert.deepEqual(all(dir), { [f]: text });
  }
  const dir = film('a link');
  fs.symlinkSync(home, path.join(dir, '.cursor'));
  assert.match((await use(dir, ['--for', 'cursor'])).err, /is a link, so cut0 writes nothing there/);
});

test('which program asks, and which are on this Mac', async () => {
  const up = (...names) => async () => names;
  const none = up('/bin/zsh', '/sbin/launchd');
  assert.equal(await whoAsks({ env: {}, up: none }), null);
  assert.equal(await whoAsks({ env: { CLAUDECODE: '1' }, up: none }), 'claude-code');
  assert.equal(await whoAsks({ env: { CODEX_SANDBOX: 'seatbelt' }, up: none }), 'codex');
  assert.equal(await whoAsks({ env: {}, up: up('/bin/zsh', '/Applications/Zed.app/Contents/MacOS/zed') }), 'zed');
  assert.equal(await whoAsks({ env: {}, up: up('zsh', '/opt/homebrew/bin/gemini', 'zsh', '/Applications/Cursor.app/Contents/MacOS/Cursor') }), 'gemini', 'the nearest');
  assert.equal(await whoAsks({ env: { CLAUDECODE: '1', CODEX_THREAD_ID: 'x' }, up: up('zsh', '/opt/homebrew/bin/codex', 'zsh', 'claude') }), 'codex', 'one that another started');
  assert.equal(await whoAsks({ env: {}, up: up('zsh', '/made/codex notes/run') }), null);
  const made = path.join(root, 'another home');
  for (const p of ['.codex', '.config/zed', '.gemini/antigravity-cli']) fs.mkdirSync(path.join(made, p), { recursive: true });
  fs.mkdirSync(path.join(made, 'Applications', 'Cursor.app'), { recursive: true });
  assert.deepEqual(foundHere({ home: made, apps: [path.join(made, 'Applications')] }), ['codex', 'cursor', 'zed', 'antigravity']);
  // One cut0 cannot tell is given the names of those that are here.
  const r = await use(film('who knows'), [], { HOME: made });
  assert.match(r.out, /cut0 cannot tell which program you run in\. If it is .*Codex.*run this again with --for codex/);
  // And what would be written is there to read, with nothing asked and nothing made.
  const dir = film('shown');
  const s = await use(dir, ['--show', '--for', 'codex']);
  assert.match(s.out, /\.codex\/config\.toml, which it makes:\n# cut0:/);
  assert.match(s.out, /"SessionStart"/);
  assert.deepEqual(all(dir), {});
});
