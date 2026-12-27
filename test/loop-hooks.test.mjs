// The lines in a project's Claude Code settings (src/claude-code/hook-settings.mjs): shown before they
// are put in, in that project alone, by a command the owner runs; what was in the file stays as it was;
// and one command takes all of it away. The home folder here is a made-up one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpDir, ownerPost, request, bearer } from './helpers.mjs';
import { claudeProgram, madeFilm, cut0, HOME, P, ok } from './loop-made.mjs';
import { askFor, hookEntries, answerFor } from '../src/claude-code/hooks.mjs';
import { foldersOf, isLaneName, keyFile, readKey, writeKey } from '../src/agent-loop/connection.mjs';
import { askCut0 } from '../src/agent-loop/ask.mjs';
import { proofForLane } from '../src/lead-door.mjs';
import { addLine, hookLine, mcpAdd, nodePath, removeLine } from '../src/agent-loop/lines.mjs';
import { CLONE, defaultKeyDir, realOf } from '../src/key-folder.mjs';

let f;
let chat;
let n = 0;
const keys = () => ['--keys', f.keyDir];
const project = (name = `project ${++n}`) => { const dir = path.join(fs.realpathSync(tmpDir('loop-hooks')), name); fs.mkdirSync(dir); return dir; };
const at = (dir) => path.join(dir, '.claude', 'settings.local.json');
const put = (dir, text) => { fs.mkdirSync(path.join(dir, '.claude'), { recursive: true }); fs.writeFileSync(at(dir), text); return text; };
const add = (dir, lane = chat.lane, more = ['--yes']) => cut0(['hooks', 'add', lane, ...more, ...keys()], { cwd: dir });
const remove = (dir, lane = chat.lane) => cut0(['hooks', 'remove', ...(lane ? [lane] : []), ...keys()], { cwd: dir });
const read = (dir) => JSON.parse(fs.readFileSync(at(dir), 'utf8'));

before(async () => { f = await madeFilm('hooks'); chat = await f.chat(); });
after(async () => { await f?.d.stop(); });

test('what will be added is shown first, with where, and nothing is written without a yes', async () => {
  const dir = project();
  const asked = await cut0(['hooks', 'add', chat.lane, ...keys()], { cwd: dir });
  assert.equal(asked.code, 2);
  assert.match(asked.err, /Nothing was changed: nobody is here to say yes/);
  assert.equal(fs.existsSync(path.join(dir, '.claude')), false);
  for (const word of [at(dir), 'SessionStart', 'UserPromptSubmit', 'PostToolUse', 'SubagentStart', 'SubagentStop', 'Stop', `hook ${chat.lane} --keys`, `hooks remove ${chat.lane}`]) assert.ok(asked.out.includes(word), `${word} is not shown:\n${asked.out}`);

  const done = await add(dir);
  assert.equal(done.code, 0, done.err);
  assert.ok(done.out.startsWith(asked.out.trimEnd()), 'the same words, then what was done');
  const { hooks } = read(dir);
  const shown = JSON.parse((await cut0(['hooks', 'show', chat.lane, ...keys()], { cwd: dir })).out);
  assert.deepEqual({ hooks }, shown);
  for (const command of Object.values(hooks).flat().flatMap((g) => g.hooks).map((h) => h.command)) {
    assert.ok(asked.out.includes(command.replace(/ --(wait|again)$/, '')), command);
    assert.doesNotMatch(command, /\b(sh|bash|zsh) -c|\beval\b|cut0_/);
  }
  assert.doesNotMatch(fs.readFileSync(at(dir), 'utf8') + done.out, /cut0_[A-Za-z0-9_-]{32}/, 'no key in a project\'s file, or on the screen');
  assert.deepEqual(fs.readdirSync(dir), ['.claude']);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.claude')), ['settings.local.json']);
  assert.match((await add(dir)).out, /has these lines already\. Nothing was changed\./);

  const out = await remove(dir);
  assert.equal(out.code, 0, out.err);
  assert.equal(fs.existsSync(path.join(dir, '.claude')), false, 'the file and the folder cut0 made go too');
  assert.match((await remove(dir)).out, /holds no lines of chat-1\. Nothing was changed\./);
  assert.match((await cut0(['hooks', 'remove', chat.lane, '--yes', ...keys()], { cwd: dir })).out, /holds no lines of chat-1\. Nothing was changed\./, 'with a yes given before it was asked');
  assert.deepEqual(fs.readdirSync(HOME), [], 'nothing in the home folder');
});

test('what was in the file stays, and taking the lines out gives back the same bytes', async () => {
  const own = {
    permissions: { allow: ['Bash(ls:*)'] }, env: { NAME: 'a "quoted" caf\u00e9' },
    hooks: { PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'make check' }] }], Stop: [], Notification: [{ hooks: [{ type: 'command', command: '/usr/bin/say done' }] }] }, after: [1, 2.5],
  };
  for (const text of [`${JSON.stringify(own, null, 2)}\n`, JSON.stringify(own, null, 4), JSON.stringify(own, null, '\t'), JSON.stringify(own), '{}', '{}\n', JSON.stringify({ hooks: {} }, null, 2)]) {
    const dir = project();
    put(dir, text);
    const r = await add(dir);
    assert.equal(r.code, 0, r.err);
    const now = read(dir);
    const was = JSON.parse(text);
    for (const k of Object.keys(was).filter((x) => x !== 'hooks')) assert.deepEqual(now[k], was[k]);
    for (const [event, groups] of Object.entries(was.hooks ?? {})) assert.deepEqual(now.hooks[event].slice(0, groups.length), groups);
    assert.doesNotMatch(r.out, /laid out anew/);
    await remove(dir);
    assert.equal(fs.readFileSync(at(dir), 'utf8'), text);
  }
  // Laid out by hand: every value stays, and the person is told the layout will not.
  const dir = project();
  put(dir, '{ "env": {"A": "1"},\n\n     "model": "x" }');
  assert.match((await add(dir)).out, /Everything else in the file stays, laid out anew\./);
  // A line of the person's own, added later beside cut0's, stays when cut0's go.
  const now = read(dir);
  now.hooks.Stop[0].hooks.push({ type: 'command', command: 'echo mine' });
  now.later = true;
  put(dir, JSON.stringify(now, null, 2));
  await remove(dir);
  assert.deepEqual(read(dir), { env: { A: '1' }, model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] }, later: true });
});

test('another chat in the same folder takes the place of the one before it', async () => {
  const dir = project();
  const second = await f.chat();
  await add(dir);
  const r = await add(dir, second.lane);
  assert.match(r.out, new RegExp(`It takes the place of the lines for ${chat.lane}\\.`));
  const commands = Object.values(read(dir).hooks).flat().flatMap((g) => g.hooks).map((h) => h.command);
  assert.equal(commands.length, 8);
  assert.ok(commands.every((c) => c.includes(`hook ${second.lane} `)));
  assert.equal(foldersOf(f.keyDir, chat.lane).some((x) => x.folder === dir), false);
  assert.match((await remove(dir)).out, /holds no lines of chat-1/);
  assert.equal((await remove(dir, null)).code, 0, 'with no name, whoever they are for');
  assert.equal(fs.existsSync(path.join(dir, '.claude')), false);
});

test('where it will not write: the home folder, the root, a link, a file it cannot read back whole', async () => {
  const no = async (dir, re, before = null) => {
    const r = await add(dir);
    assert.equal(r.code, 2, r.out);
    assert.match(r.err, re);
    if (before !== null) assert.equal(fs.readFileSync(at(dir), 'utf8'), before);
  };
  await no(HOME, /not a project's folder/);
  await no('/', /not a project's folder/);
  const broken = project();
  await no(broken, /is not valid JSON .*Correct it/, put(broken, '{"hooks": '));
  const twice = project();
  await no(twice, /says something twice/, put(twice, '{"env": {"A": "1"}, "env": {"B": "2"}}'));
  const odd = project();
  await no(odd, /its hooks are not a list by event/, put(odd, '{"hooks": []}'));
  const elsewhere = project();
  const linked = project();
  fs.mkdirSync(path.join(elsewhere, '.claude'));
  fs.symlinkSync(path.join(elsewhere, '.claude'), path.join(linked, '.claude'));
  await no(linked, /is a link, so cut0 writes nothing there/);
  fs.mkdirSync(path.join(elsewhere, 'two', '.claude'), { recursive: true });
  put(elsewhere, '{}');
  fs.symlinkSync(at(elsewhere), at(path.join(elsewhere, 'two')));
  await no(path.join(elsewhere, 'two'), /is a link, so cut0 does not write it/);
  assert.equal(fs.readFileSync(at(elsewhere), 'utf8'), '{}');
  const unknown = await cut0(['hooks', 'add', 'chat-77', '--yes', ...keys()], { cwd: project() });
  assert.equal(unknown.code, 2);
  assert.match(unknown.err, /has no key of chat-77 at hand.*Connect the chat again.*\n.*Nothing was changed/);
  const off = project();
  put(off, JSON.stringify({ disableAllHooks: true }, null, 2));
  assert.match((await add(off)).out, /switches hooks off \(disableAllHooks\), so nothing is heard/);
  assert.equal(isLaneName('../x'), false);
});

test('disconnecting the chat takes its key away, says how to take the lines out, and the lines then do nothing', async () => {
  const dir = project();
  const c = await f.chat();
  await add(dir, c.lane);
  const file = keyFile(f.keyDir, c.lane);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  const line = ok(await ownerPost(f.d, 'disconnect', { lane: c.lane }), 201).disconnect.line;
  assert.match(line, new RegExp(`^claude mcp remove --scope local cut0; \\S*node \\S+cut0\\.mjs hooks remove ${c.lane} --keys `));
  assert.equal(fs.existsSync(file), false);
  assert.equal(foldersOf(f.keyDir, c.lane).length, 1, 'where its lines still are stays known');
  const run = (event) => cut0(['hook', c.lane, ...keys()], { cwd: dir, input: JSON.stringify({ session_id: 's', cwd: dir, hook_event_name: event }) });
  for (const event of ['UserPromptSubmit', 'Stop', 'SubagentStart']) assert.deepEqual(await run(event).then(({ code, out, err }) => [code, out, err]), [0, '', '']);
  const start = await run('SessionStart');
  assert.match(JSON.parse(start.out).hookSpecificOutput.additionalContext, new RegExp(`cut0 is not connected to this chat any more \\(${c.lane}\\).*hooks remove ${c.lane}`));
  await remove(dir, c.lane);
  assert.equal(fs.existsSync(path.join(dir, '.claude')), false);
  assert.equal(foldersOf(f.keyDir, c.lane).length, 0);
});

test('a chat\'s key goes to the cut0 that has it, and to no program that knows only what the log keeps of it', async () => {
  const c = await f.chat();
  const dir = project();
  await add(dir, c.lane);
  const kept = readKey(f.keyDir, c.lane);
  // Another program on this Mac, which answers the question with the key it is given here.
  const sent = [];
  let keyed;
  const other = http.createServer((req, res) => {
    sent.push(req.headers.authorization ?? null);
    const q = new URL(req.url, 'http://x').searchParams;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(q.has('n') ? { proof: proofForLane(keyed, c.lane, q.get('n'), req.socket) } : { text: 'asked' }));
  });
  await new Promise((resolve) => { other.listen(0, '127.0.0.1', resolve); });
  const alone = project('a key folder of its own');
  fs.mkdirSync(path.join(alone, 'keys'), { mode: 0o700 });
  writeKey(path.join(alone, 'keys'), { ...kept, api: `http://127.0.0.1:${other.address().port}` });
  const ask = () => askCut0({ keyDir: path.join(alone, 'keys'), lane: c.lane, tool: 'turn_news', args: {}, most: 0 });
  const hash = crypto.createHash('sha256').update(c.token);
  for (const wrong of [hash.copy().digest(), hash.copy().digest('hex'), 'nothing']) { keyed = wrong; assert.deepEqual(await ask(), { why: 'ended' }); }
  assert.deepEqual(sent, [null, null, null], 'asked three times, and never sent the key');
  keyed = c.token;
  assert.equal((await ask()).text, 'asked', 'the same program is answered once it knows the key itself');
  other.close();
  // The real one answers for a chat it keeps a key for, and for no other.
  assert.equal((await askCut0({ keyDir: f.keyDir, lane: c.lane, tool: 'turn_news', args: {}, most: 0 })).why, undefined);
  await remove(dir, c.lane);
  writeKey(f.keyDir, kept);
  assert.equal((await askCut0({ keyDir: f.keyDir, lane: c.lane, tool: 'turn_news', args: {}, most: 0 })).why, undefined);
  fs.rmSync(keyFile(f.keyDir, c.lane));
});

test('a chat\'s key: on the disk only while its hooks are on, closed to others, and nowhere else', async () => {
  const c = await f.chat();
  const everywhere = () => { const out = []; const walk = (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const x = path.join(p, e.name); if (e.isDirectory()) walk(x); else if (e.isFile()) out.push([x, fs.readFileSync(x).toString('latin1')]); } }; walk(f.root); return out; };
  const holds = (token) => everywhere().filter(([, text]) => text.includes(token)).map(([x]) => x);
  assert.deepEqual(holds(c.token), [], 'connected, and kept nowhere');
  const on = async () => { const x = (await f.board(`/api/board/told?project=${P}`)).chats.find((y) => y.lane === c.lane); return [x.hooks, x.by_itself]; };
  assert.deepEqual(await on(), [false, false]);
  const [one, two] = [project(), project()];
  await add(one, c.lane);
  await add(two, c.lane);
  const file = keyFile(f.keyDir, c.lane);
  assert.deepEqual(holds(c.token), [file]);
  assert.doesNotMatch(file, new RegExp(c.lane), 'no name anybody gave is in the path');
  // In no backup, and in nothing cut0 says of itself.
  const backup = await cut0(['backup', ...keys(), '--data', f.d.dataDir]);
  assert.equal(backup.code, 0, backup.err);
  assert.deepEqual(holds(c.token), [file]);
  const said = [backup, ...await Promise.all([['status'], ['hooks', 'show', c.lane]].map((x) => cut0([...x, ...keys(), '--data', f.d.dataDir])))];
  for (const r of said) assert.ok(!(r.out + r.err).includes(c.token));

  // Connected again, the new key takes its place; the lines stay as they are.
  const again = ok(await ownerPost(f.d, 'connect', { project: P, lane: c.lane, again: true }), 201).connect;
  const token = /Bearer (\S+?)"/.exec(again.line)[1];
  assert.notEqual(token, c.token);
  assert.deepEqual([holds(c.token), holds(token)], [[], [file]]);
  // Off in one project, it is still needed in the other; off in both, it goes.
  await remove(one, c.lane);
  assert.deepEqual(holds(token), [file]);
  assert.deepEqual(await on(), [true, true]);
  await remove(two, c.lane);
  assert.deepEqual(holds(token), []);
  assert.deepEqual(await on(), [false, false], 'taken out, it hears only what it asks for');

  // Only the owner's command has it kept: not the chat itself, nor one that may mint.
  for (const t of [token, await f.lane('minter', ['read', 'tokens'])]) assert.equal((await request(`${f.d.api}/api/tokens/keep`, { method: 'POST', body: { lane: c.lane }, headers: bearer(t) })).status, 403);
  assert.deepEqual(holds(token), []);

  // A place that is a link is not written through.
  const gone = project();
  fs.symlinkSync(path.join(gone, 'taken'), file);
  const r = await add(gone, c.lane);
  assert.equal(r.code, 2, r.out);
  assert.match(r.err, /is a link, so cut0 puts no key there/);
  assert.deepEqual([fs.existsSync(path.join(gone, 'taken')), fs.existsSync(path.join(gone, '.claude'))], [false, false]);
  fs.rmSync(file);
  const other = path.join(project(), 'keys');
  assert.throws(() => writeKey(other, { lane: 'x', api: 'http://127.0.0.1:1', token }), /There is no key folder/);
  fs.mkdirSync(other);
  fs.symlinkSync(gone, path.join(other, 'chats'));
  assert.throws(() => writeKey(other, { lane: 'x', api: 'http://127.0.0.1:1', token }), /is a link/);
  assert.deepEqual(fs.readdirSync(gone), []);
  assert.equal(readKey(other, 'x'), null);
});

test('what Claude Code says happened, as a question to cut0: names of .json files, and nothing else of it', () => {
  const h = { session_id: 's1', cwd: '/made/up', hook_event_name: 'PostToolUse', tool_name: 'Bash' };
  const ask = (more, opts) => askFor({ ...h, ...more }, opts);
  assert.deepEqual(ask({ tool_input: { command: 'node cut.mjs --out "cuts/market v2.json" && cat secret.txt' }, tool_response: { stdout: 'wrote cuts/opening-v3.json, 12 shots', stderr: '' } }), {
    tool: 'version_faults', limit: 'step', args: { session: 's1', cwd: '/made/up', files: ['/made/up/cuts/market v2.json', '/made/up/cuts/opening-v3.json'], at: 'step' },
  });
  assert.deepEqual(ask({ tool_name: 'Write', agent_id: 'h1', tool_input: { file_path: '/made/up/a-v1.json', content: 'see b-v1.json' } }).args, { session: 's1', helper: 'h1', cwd: '/made/up', files: ['/made/up/a-v1.json'], at: 'step' });
  assert.equal(ask({ tool_name: 'Edit', tool_input: { file_path: '/made/up/notes.md' } }).args.files, undefined);
  assert.equal(ask({ tool_name: 'Read', tool_input: { file_path: '/made/up/a-v1.json' } }), null);
  assert.deepEqual(ask({ tool_name: 'Agent' }).args, { session: 's1', cwd: '/made/up', at: 'helper' });
  assert.equal(ask({ hook_event_name: 'Stop', stop_hook_active: true }), null);
  assert.equal(ask({ hook_event_name: 'SubagentStop', agent_id: 'h1' }).args.at, 'end');
  assert.deepEqual(ask({ hook_event_name: 'Stop', stop_hook_active: true }, { wait: true }), { tool: 'turn_news', args: { session: 's1', wait: true }, limit: null });
  for (const bad of [null, 'x', {}, { session_id: '../x', hook_event_name: 'Stop' }, { session_id: 's', hook_event_name: 'Other' }]) assert.equal(askFor(bad), null);
  assert.deepEqual(JSON.parse(answerFor('Stop', 'a "b"')), { hookSpecificOutput: { hookEventName: 'Stop', additionalContext: 'a "b"' } });
  const entries = hookEntries('x hook chat-1');
  assert.deepEqual(entries.Stop[1].hooks, [{ type: 'command', command: 'x hook chat-1 --wait', asyncRewake: true, timeout: 43200 }]);
  assert.ok(Object.values(entries).flat().flatMap((g) => g.hooks).every((x) => x.asyncRewake || x.timeout <= 5));
  assert.ok(path.isAbsolute(nodePath()));
  assert.equal(nodePath({ PATH: '' }, '/made/up/node'), '/made/up/node');
  // The key folder cut0 finds by itself is not in a line a person pastes; another is.
  const own = defaultKeyDir(realOf(path.resolve(CLONE, '..', 'cut0-data')));
  assert.deepEqual([addLine('chat-1', own), removeLine('chat-1', own)].map((x) => x.split('cut0.mjs ')[1]), ['hooks add chat-1', 'hooks remove chat-1']);
  assert.match(addLine('chat-1', '/made/up keys'), / --keys '\/made\/up keys'$/);
  assert.match(hookLine('chat-1', own), / --keys /);
  assert.ok(P);
});

test('its tools through cut0\'s own program: shown first, done by Claude Code\'s own command after the yes, with no key', async () => {
  const dir = project();
  const c = await f.chat();
  const words = ['hooks', 'add', c.lane, '--tools', ...keys()];
  const ran = claudeProgram();
  const asked = await cut0(words, { cwd: dir, env: ran.env });
  assert.equal(asked.code, 2, 'nobody said yes');
  const own = mcpAdd(c.lane, f.keyDir);
  assert.ok(asked.out.includes('\n  claude mcp remove --scope local cut0\n') && asked.out.includes(`\n  ${own}\n`), asked.out);
  assert.deepEqual([ran.asked(), fs.readdirSync(dir)], [[], []]);
  const done = await cut0([...words, '--yes'], { cwd: dir, env: ran.env });
  assert.equal(done.code, 0, done.err);
  assert.match(done.out, /Its tools come through cut0's own program now\. Restart the chat once\./);
  assert.deepEqual(ran.asked().map(([at, ...w]) => [at, `claude ${w.join(' ')}`]), [[dir, 'claude mcp remove --scope local cut0'], [dir, own]]);
  assert.doesNotMatch(done.out + JSON.stringify(ran.asked()), /cut0_[A-Za-z0-9_-]{32}/);
  // A chat whose hooks are on already: that alone, and what to do when Claude Code does not take it.
  const no = claudeProgram(1);
  const late = await cut0([...words, '--yes'], { cwd: dir, env: no.env });
  assert.equal(late.code, 1);
  assert.match(late.out, /has the lines already that let the chat hear cut0\./);
  assert.ok(late.err.includes(own), late.err);
  assert.equal(no.asked().length, 2);
});
