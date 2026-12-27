// One press, "Connect Claude" (src/claude-code/every-folder.mjs), and from then on a chat that is told "use
// cut0" in the folder it works in is connected at once: its film is made, opens by itself, and can be undone
// (src/setup/offers.mjs). What is not only its own still asks. A folder of no film is never looked at. The
// home folder, its settings, the films and the chats are made up; nothing opens on this Mac.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, bearer, boardGet, makeMedia, ownerPost, request, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { cut0, freePort, ok } from './loop-made.mjs';
import { chatAt } from '../src/setup/caller.mjs';
import { LIST } from '../src/agent-loop/connection.mjs';

const root = fs.realpathSync(tmpDir('every-folder'));
const keyDir = path.join(root, 'keys folder');
const dataDir = path.join(root, 'data');
const home = path.join(root, 'home');
const SETTINGS = path.join(home, '.claude', 'settings.json');
const SKILL = path.join(home, '.claude', 'skills', 'cut0', 'SKILL.md');
const HEAR = path.join(keyDir, 'cut0-hear');
const opened = path.join(root, 'opened');
const OWN = `${JSON.stringify({ model: 'one', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say-done' }] }] } }, null, 2)}\n`;
const folder = (...names) => { const p = path.join(root, ...names); fs.mkdirSync(p, { recursive: true }); return p; };
const film = folder('Harbour film');
let port;
let d;
// The chat behind the next command, as the Mac would say it, and the bytes free.
let who = null;
let room = 1e12;

const start = async () => {
  port ??= await freePort();
  const opener = path.join(root, 'opener');
  fs.writeFileSync(opener, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${opened}'\n`, { mode: 0o755 });
  return startTestDaemon('every-folder', {
    workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir, keyDir, port, claudeProjects: tmpDir('every-folder-chats'),
    claude: { home }, setup: { caller: async (at) => (who === 'ask the Mac' ? chatAt(at) : who), forward: [opener], free: () => room },
  });
};
before(async () => {
  fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
  fs.writeFileSync(SETTINGS, OWN);
  await makeMedia(path.join(film, 'Clips'), ['clip30.mp4', 'clip25.mov']);
  d = await start();
});
after(async () => { await d?.stop(); });

const use = (cwd, ...args) => cut0(['use', ...args, '--data', dataDir, '--keys', keyDir], { cwd, env: { CLAUDECODE: '1' } });
const inIts = (cwd, pid = 100) => { who = { folder: cwd, pid }; };
const version = (dir, name, part = 'Opening') => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ part, fps: 25, shots: [{ num: '1', rec: [0, 50], media: 'clip30.mp4', in: 0, out: 2 }] }));
const films = () => d.store.listProjects().map((p) => p.title);
const chats = () => d.store.tokens().filter((t) => t.lane !== 'lead' && !t.revoked).map((t) => t.lane);
const owners = () => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE actor_type = 'owner'").get().n;
const list = () => fs.readFileSync(path.join(keyDir, LIST), 'utf8');
const openedNow = () => { try { return fs.readFileSync(opened, 'utf8').trim().split('\n'); } catch { return []; } };
const asks = (r) => /#\/see\/(s\d+)/.exec(r.out)?.[1];
const claude = async () => ok(await boardGet(d, '/api/board/claude'));
const taken = async (project) => ok(await boardGet(d, `/api/board/setup?project=${project}`)).taken;
const press = (on = true) => ownerPost(d, 'connect_claude', { on });
// Claude Code running the line its settings hold, for a chat in a folder.
const hear = (dir, event = 'SessionStart', more = {}) => new Promise((resolve) => {
  const line = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).hooks[event].flatMap((g) => g.hooks).find((h) => /cut0-hear/.test(h.command)).command;
  const t = process.hrtime.bigint();
  const p = spawn('/bin/sh', ['-c', line], { env: { PATH: '/usr/bin:/bin', HOME: home, CLAUDE_PROJECT_DIR: dir } });
  const said = { stdout: '', stderr: '' };
  for (const k of ['stdout', 'stderr']) p[k].setEncoding('utf8').on('data', (c) => { said[k] += c; });
  p.stdin.on('error', () => {});
  p.on('close', (status) => resolve({ ...said, status, ms: Number(process.hrtime.bigint() - t) / 1e6 }));
  p.stdin.end(JSON.stringify({ session_id: 'made-up', cwd: dir, hook_event_name: event, source: 'startup', ...more }));
});

test('before the press a chat asks, also in its own folder', async () => {
  version(film, 'opening-v1');
  inIts(film);
  const r = await use(film);
  assert.match(r.out, /one press turns it on/);
  assert.deepEqual([films(), chats(), openedNow()], [[], [], []]);
  assert.deepEqual(await claude(), { program: 'Claude', there: true, can: true, on: false });
  // No key an agent can have presses it.
  const token = fs.readFileSync(path.join(dataDir, 'lead.token'), 'utf8').trim();
  const no = await request(`http://127.0.0.1:${port}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'connect_claude', on: true }] }, headers: { ...bearer(token), origin: d.origin } });
  assert.ok([401, 403].includes(no.status), no.text);
  assert.equal(fs.readFileSync(SETTINGS, 'utf8'), OWN);
});

test('the press puts the lines beside the person\'s own, in their one file, and says how to use cut0', async () => {
  const r = ok(await press(), 201);
  assert.deepEqual(r.claude, { program: 'Claude', there: true, can: true, on: true });
  const s = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
  assert.equal(s.model, 'one');
  assert.equal(s.hooks.Stop[0].hooks[0].command, 'say-done');
  assert.deepEqual(Object.keys(s.hooks).sort(), ['PostToolUse', 'SessionStart', 'Stop', 'SubagentStart', 'SubagentStop', 'UserPromptSubmit']);
  assert.ok(!JSON.stringify(s).includes('Bearer'));
  assert.match(fs.readFileSync(SKILL, 'utf8'), /^---\nname: cut0\ndescription: .*use cut0/);
  assert.equal(spawnSync('/bin/sh', ['-n', HEAR]).status, 0);
  assert.equal(list(), '');
});

test('told "use cut0" in its own folder, a chat has its film at once, and cut0 opens on it', async () => {
  const before = owners();
  const r = await use(film);
  assert.equal(r.code, 0, r.err);
  const id = asks(r);
  assert.match(r.out, /cut0 opened Harbour film on your screen: http:\/\/localhost:\d+\/#\/see\/s\d+/);
  assert.match(r.out, /cut0 is on in this folder: the film is harbour-film, and this chat is chat-1 there\./);
  await waitFor(() => openedNow().length === 1);
  assert.deepEqual(openedNow(), [`http://localhost:${port}/#/see/${id}`]);
  assert.deepEqual([films(), chats(), list()], [['Harbour film'], ['chat-1'], `=\tchat-1\t${film}\n`]);
  assert.equal(fs.existsSync(path.join(film, '.claude')), false, 'nothing is written in the folder');
  // Nobody pressed: each thing cut0 wrote names the press it rests on.
  assert.equal(owners(), before);
  const mine = d.store.db.prepare("SELECT json_extract(payload, '$.owner_event') AS e FROM events WHERE actor_type = 'daemon' AND kind IN ('connector', 'project', 'token', 'folder') AND id > (SELECT max(id) FROM events WHERE actor_type = 'owner')").all();
  assert.ok(mine.length >= 5);
  const stands = d.store.db.prepare("SELECT id FROM events WHERE actor_type = 'owner' AND json_extract(payload, '$.source') = 'every-folder'").get().id;
  assert.deepEqual([...new Set(mine.map((x) => x.e))], [stands]);
  const t = await taken('harbour-film');
  assert.deepEqual([t.id, t.folder, t.chat, t.made, t.versions, t.clips, t.asks], [id, 'Harbour film', 'chat-1', true, 1, 2, undefined]);
  d.workFolders.tick();
  await d.workFolders.idle();
  assert.deepEqual(d.workFolders.status().folders.filter((x) => x.on).map((x) => x.folder), [film]);
  // Told again, there is nothing to do, and it does not open again.
  const again = await use(film);
  assert.match(again.out, /^cut0 is on in this folder/);
  assert.equal(openedNow().length, 1);
  // Where cut0 is, is said once. Each line below it is short, and runs as it stands in the folder: which chat works there is
  // found by the folder.
  assert.equal(again.out.split('bin/cut0.mjs').length - 1, again.out.includes('claude mcp add') ? 2 : 1, again.out);
  assert.match(again.out, /^Below, cut0 is short for: .*node .*bin\/cut0\.mjs$/m);
  const begin = /nothing new\): cut0 (inbox.*)$/m.exec(again.out)[1];
  const end = /nothing to add\): cut0 (check --at end.*)$/m.exec(again.out)[1];
  assert.ok(!/--lane/.test(begin + end));
  for (const line of [begin, end]) {
    const words = line.match(/'[^']*'|\S+/g).map((w) => w.replace(/^'|'$/g, ''));
    assert.deepEqual(await cut0(words, { cwd: film, env: {} }).then(({ code, err }) => ({ code, err })), { code: 0, err: '' }, line);
    const away = await cut0(words, { cwd: root, env: {} });
    assert.equal(away.code !== 0 && /No chat of cut0 works in this folder/.test(away.err), true, away.err);
  }
});

test('it hears cut0 by itself there, and a folder of no film is never looked at', async () => {
  const r = await hear(film);
  assert.equal(r.status, 0, r.stderr);
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /harbour-film|Harbour film/);
  const other = folder('A job of no film');
  const inner = folder('Harbour film', 'cuts');
  const heard = () => [d.store.activity.lastId(), d.store.db.prepare("SELECT count(*) AS n FROM events WHERE actor_type NOT IN ('daemon', 'extractor')").get().n];
  const was = heard();
  const ms = [];
  for (const dir of [other, inner, path.join(root, 'not there')]) for (const event of ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Stop']) { const x = await hear(dir, event); assert.deepEqual([x.status, x.stdout, x.stderr], [0, '', ''], `${dir} ${event}`); ms.push(x.ms); }
  assert.deepEqual(heard(), was);
  ms.sort((a, b) => a - b);
  console.log(`# a folder of no film: ${ms[ms.length >> 1].toFixed(0)} ms in the middle, ${ms.at(-1).toFixed(0)} at most`);
  // Not one other program is started there.
  assert.doesNotMatch(fs.readFileSync(HEAR, 'utf8').split('[ -n "$lane" ]')[0].replace(/^#.*$/gm, ''), /node|curl|cat |grep|sed /);
});

test('what is not only its own still asks', async () => {
  const was = [films(), chats()];
  const nothing = async (r) => { assert.match(r.out, /#\/see\/s\d+/); assert.deepEqual([films(), chats()], was); };
  const told = folder('Told to go here');
  // Another folder than the one Claude Code runs in, a command of no chat, and one chat's second film.
  inIts(film);
  await nothing(await use(told));
  who = null;
  await nothing(await use(told));
  inIts(told);
  await nothing(await use(told));
  // A folder that holds everything of theirs.
  const documents = folder('home', 'Documents');
  inIts(documents, 150);
  await nothing(await use(documents));
  // In and around a known film's folder.
  const around = path.join(film, 'cuts');
  inIts(around, 200);
  await nothing(await use(around));
  // Footage from outside its folder is one question on the film that is there already.
  const card = folder('Card');
  await makeMedia(card, ['clip30.mp4']);
  const own = folder('Wedding film');
  inIts(own, 300);
  const r = await use(own, '--footage', card);
  assert.match(r.out, /cut0 opened Wedding film on your screen/);
  assert.match(r.out, /1 clip outside this folder can be added too, with one press there\./);
  const t = await taken('wedding-film');
  assert.deepEqual([t.clips, t.asks.clips, t.asks.from], [0, 1, ['Card']]);
  assert.equal(d.store.allFolders().some((f) => (f.path ?? f) === card), false);
  ok(await ownerPost(d, 'turn_on', { offer: t.asks.id, seen: t.asks.seen, take: t.asks.take }), 201);
  assert.ok(d.store.folders('wedding-film').some((f) => f.path === card));
  // Footage the disk has not room enough for, also inside.
  room = 1000;
  const large = folder('Large film');
  await makeMedia(path.join(large, 'Clips'), ['clip30.mp4']);
  inIts(large, 400);
  await use(large);
  assert.deepEqual([(await taken('large-film')).clips, (await taken('large-film')).asks.clips], [0, 1]);
  room = 1e12;
});

test('a folder inside a film\'s asks once, and then every folder inside counts as the same chat', async () => {
  const cuts = path.join(film, 'cuts');
  inIts(cuts, 200);
  const id = asks(await use(cuts));
  const v = ok(await boardGet(d, `/api/board/setup?id=${id}`));
  assert.equal(v.question, 'Add this to Harbour film?');
  assert.deepEqual(v.items[0].facts[0], ['Folder', `${film}, and every folder in it`]);
  const was = chats();
  ok(await ownerPost(d, 'turn_on', { offer: id, seen: v.seen, take: ['hear'] }), 201);
  assert.deepEqual(chats(), was, 'it is the film\'s own chat');
  assert.match(list(), new RegExp(`^\\+\tchat-1\t${film}$`, 'm'));
  assert.match((await hear(cuts)).stdout, /arbour/);
  const deep = folder('Harbour film', 'other cuts', 'two');
  inIts(deep, 201);
  assert.match((await use(deep)).out, /this chat is chat-1 there/);
  assert.match((await hear(deep)).stdout, /arbour/);
});

test('a chat whose key has ended is connected again at once, and so is every chat after cut0 starts again', async () => {
  ok(await ownerPost(d, 'disconnect', { lane: 'chat-1' }), 201);
  assert.equal((await hear(film)).stdout, '');
  inIts(film);
  const r = await use(film);
  assert.match(r.out, /This chat is in Harbour film again/);
  assert.match(r.out, /this chat is chat-1 there/);
  assert.equal(openedNow().filter((x) => x.endsWith(asks(r))).length, 0, 'it was shown to this chat a moment ago');
  const lines = fs.readFileSync(SETTINGS, 'utf8');
  await d.stop();
  fs.writeFileSync(HEAR, '#!/bin/sh\nexit 3\n');
  d = await start();
  assert.equal(fs.readFileSync(SETTINGS, 'utf8'), lines, 'the lines never change');
  assert.match((await hear(film)).stdout, /arbour/);
  // Another folder put in its place is not it.
  ok(await ownerPost(d, 'disconnect', { lane: 'chat-1' }), 201);
  fs.renameSync(film, `${film} of before`);
  fs.mkdirSync(film);
  const other = await use(film);
  assert.match(other.out, /one press turns it on/);
  fs.rmdirSync(film);
  fs.renameSync(`${film} of before`, film);
  assert.match((await use(film)).out, /cut0 opened Harbour film on your screen/);
});

test('a film they have worked in is not taken away again', async () => {
  const t = await taken('large-film');
  assert.equal(t.undo, true);
  ok(await ownerPost(d, 'scene', { project: 'large-film', action: 'add', name: 'Opening' }), 201);
  assert.equal((await taken('large-film')).undo, false);
  const no = await ownerPost(d, 'setup_undo', { offer: t.id });
  assert.equal(no.status, 409);
  assert.match(no.text, /You have worked in this film since, so it stays\. Remove its footage or its chat in Settings\./);
  assert.ok(films().includes('Large film'));
});

test('undo takes all of it back, and is a no until the person asks', async () => {
  const t = await taken('wedding-film');
  const own = path.join(root, 'Wedding film');
  ok(await ownerPost(d, 'setup_undo', { offer: t.id }), 201);
  assert.ok(!films().includes('Wedding film'));
  assert.equal(await taken('wedding-film'), null);
  assert.equal((await hear(own)).stdout, '');
  assert.ok(!list().includes('Wedding film'));
  inIts(own, 500);
  assert.match((await use(own)).out, /The person said no to cut0 in this folder/);
  const again = await use(own, '--again');
  assert.match(again.out, /one press turns it on/, 'that they asked is the agent\'s word: they press');
  assert.ok(!films().includes('Wedding film'));
  assert.equal((await ownerPost(d, 'setup_undo', { offer: t.id })).status, 409);
});

test('the log is sound, and taking it out again leaves the settings as they were', async () => {
  assert.equal(d.store.verifyChain().ok, true);
  assert.deepEqual(d.store.rebuildViews().changed, []);
  ok(await press(false), 201);
  assert.equal(fs.readFileSync(SETTINGS, 'utf8'), OWN);
  assert.equal(fs.existsSync(path.dirname(SKILL)), false);
  assert.equal((await claude()).on, false);
  const late = folder('Late film');
  inIts(late, 600);
  assert.match((await use(late)).out, /one press turns it on/);
});

test('a program called claude in a folder of its own: the Mac says which, and its film is there', async () => {
  // As the chat's program starts the command: claude, a shell, cut0. It is nobody's child, so that no other
  // program of that name stands above it here.
  const own = folder('Ferry film');
  const elsewhere = folder('Not its folder');
  const claude = path.join(folder('programs'), 'claude');
  fs.symlinkSync(process.execPath, claude);
  const script = path.join(root, 'chat.cjs');
  const said = path.join(root, 'said');
  const run = async (from, where) => {
    fs.rmSync(said, { force: true });
    fs.writeFileSync(script, `const { execFileSync } = require('node:child_process'); const fs = require('node:fs');
      let out; try { out = execFileSync('/bin/sh', ['-c', 'cd "$1" && "$2" "$3" use --data "$4" --keys "$5"', 'sh', ...${JSON.stringify([where, process.execPath, path.join(ROOT, 'bin', 'cut0.mjs'), dataDir, keyDir])}], { encoding: 'utf8', env: { ...process.env, CLAUDECODE: '1' } }); } catch (e) { out = String(e.stderr || e); }
      fs.writeFileSync(${JSON.stringify(`${said}.part`)}, out); fs.renameSync(${JSON.stringify(`${said}.part`)}, ${JSON.stringify(said)});`);
    spawnSync('/bin/sh', ['-c', '"$0" "$1" >/dev/null 2>&1 &', claude, script], { cwd: from, env: { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR } });
    await waitFor(() => fs.existsSync(said), 20000);
    return fs.readFileSync(said, 'utf8');
  };
  who = 'ask the Mac';
  ok(await press(), 201);
  assert.match(await run(own, elsewhere), /one press turns it on/, 'told to go to another folder first');
  assert.ok(!films().includes('Not its folder'));
  assert.match(await run(own, own), /cut0 opened Ferry film on your screen/);
  assert.ok(films().includes('Ferry film'));
});

test('who connected a folder before there was the one press is not asked for it, and the film just opens', async () => {
  const at = { dataDir: path.join(root, 'earlier data'), keyDir: path.join(root, 'earlier keys') };
  const house = path.join(root, 'earlier home');
  fs.mkdirSync(path.join(house, '.claude'), { recursive: true });
  const file = path.join(root, 'earlier opened');
  const opener = path.join(root, 'earlier opener');
  fs.writeFileSync(opener, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${file}'\n`, { mode: 0o755 });
  const shown = () => { try { return fs.readFileSync(file, 'utf8').trim().split('\n'); } catch { return []; } };
  const own = folder('Canal film');
  version(own, 'opening-v1');
  let from = null;
  const up = async (more) => startTestDaemon('every-folder-earlier', { workFolders: false, claudeCode: false, fcpWatch: false, ...at, port: await freePort(), claudeProjects: tmpDir('every-folder-earlier-chats'), setup: { caller: async () => from, forward: [opener] }, ...more });
  const told = async (cwd, pid, ...args) => { from = { folder: cwd, pid }; return cut0(['use', ...args, '--data', at.dataDir, '--keys', at.keyDir], { cwd, env: { CLAUDECODE: '1' } }); };
  // The cut0 they had knows nothing of one press for all: they said yes for this folder, on its page.
  let e = await up();
  try {
    const q = asks(await told(own, 1));
    const { seen } = ok(await boardGet(e, `/api/board/setup?id=${q}`));
    ok(await ownerPost(e, 'turn_on', { offer: q, seen, take: ['hear', 'follow'] }), 201);
    assert.match(fs.readFileSync(path.join(own, '.claude', 'settings.local.json'), 'utf8'), / hook chat-1 /);
    assert.deepEqual(shown(), []);
    await e.stop();
    // After the update: the page has nothing to ask them, and the film opens with no press at all.
    e = await up({ claude: { home: house } });
    assert.deepEqual(ok(await boardGet(e, '/api/board/claude')), { program: 'Claude', there: true, can: true, on: false, folders: 1 });
    const events = () => e.store.db.prepare("SELECT count(*) AS n FROM events WHERE actor_type = 'owner' OR kind IN ('connector', 'token', 'folder', 'project')").get().n;
    const was = events();
    const r = await told(own, 2);
    const url = `http://localhost:${e.port}/?project=canal-film`;
    assert.match(r.out, new RegExp(`cut0 opened Canal film on your screen: ${url.replace('?', '\\?')}\n`));
    assert.match(r.out, /cut0 is on in this folder: the film is canal-film, and this chat is chat-1 there\./);
    await waitFor(() => shown().length === 1);
    assert.deepEqual([shown(), ok(await boardGet(e, '/api/board/setup')).offers], [[url], []]);
    // The same chat again does not bring it forward over and over; the next one does.
    assert.match((await told(own, 2)).out, /^cut0 is on in this folder/);
    await told(own, 3);
    await waitFor(() => shown().length === 2);
    // Nor does a chat that runs somewhere else and only names that folder, or what is no chat of Claude Code.
    assert.match((await told(folder('Not the canal'), 4, own)).out, /^cut0 is on in this folder/);
    from = null;
    assert.match((await cut0(['use', '--data', at.dataDir, '--keys', at.keyDir], { cwd: own, env: {} })).out, /^cut0 is on in this folder/);
    assert.equal(shown().length, 2);
    assert.deepEqual([events(), fs.readdirSync(path.join(house, '.claude'))], [was, []], 'nothing was written for it, in cut0 or in their settings');
  } finally { await e.stop(); }
});

test('which chat runs a command is asked of the Mac, upward from that command and never as a list of all programs', async () => {
  const made = ({ programs, folders, from = 40 }) => async (cmd, args) => {
    if (cmd === '/bin/ps') assert.deepEqual([args.length, args.at(-2)], [5, '-p'], 'one program, by its number');
    if (cmd === '/bin/ps') { const x = programs.find(([p]) => p === Number(args.at(-1))); return { code: x ? 0 : 1, stdout: x ? `  ${x[1]} ${x[2]}\n` : '' }; }
    if (args.includes('cwd')) return { code: 0, stdout: args.at(-1).split(',').filter((p) => folders[p]).map((p) => `p${p}\nfcwd\nn${folders[p]}`).join('\n') };
    return { code: 0, stdout: `p1\nf9\nn127.0.0.1:4756->127.0.0.1:5000\np${from}\nf12\nn127.0.0.1:5000->127.0.0.1:4756\n` };
  };
  const at = (x) => chatAt(5000, { run: made(x), me: 1 });
  const usual = [[1, 0, '/sbin/launchd'], [10, 1, '/Applications/Claude.app/Contents/MacOS/Claude'], [20, 10, '/opt/some one/claude-code/claude.app/Contents/MacOS/claude'], [30, 20, '/bin/zsh'], [40, 30, 'node']];
  assert.deepEqual(await at({ programs: usual, folders: { 20: '/films/Harbour film' } }), { folder: '/films/Harbour film', pid: 20 });
  assert.equal(await at({ programs: usual.map((x) => (x[0] === 20 ? [20, 10, '/bin/zsh'] : x)), folders: {} }), null, 'typed in Terminal');
  assert.equal(await at({ programs: usual, folders: {} }), null, 'lsof does not say');
  // A chat started by another: only where both work in one folder.
  const two = [[1, 0, '/sbin/launchd'], [20, 1, 'claude'], [25, 20, '/bin/zsh'], [30, 25, 'claude'], [40, 30, 'node']];
  assert.equal(await at({ programs: two, folders: { 20: '/films/a', 30: '/private/pictures' } }), null);
  assert.deepEqual(await at({ programs: two, folders: { 20: '/films/a', 30: '/films/a' } }), { folder: '/films/a', pid: 20 });
  assert.equal(await chatAt(5000, { run: async () => ({ code: 1, stdout: '' }), me: 1 }), null);
  assert.equal(await chatAt(undefined), null);
});
