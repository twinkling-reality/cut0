// What a person meets in their first hour at the keyboard: every command that cannot go on says why in
// one line with the step that fixes it, ingest finds cut0 and the key by itself and says what it
// found, the demo asks for nothing, and the start script gives the board's link to a person only.
// A fault in cut0 itself keeps its trace.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { atTerminal, tmpDir, makeMedia, startTestDaemon, mint, tool, request, bearer, boardGet, ROOT } from './helpers.mjs';
import {
  Said, nodeLine, unknownCommand, plainError, lastPort, startStep, noAnswer, keyLine, beforeStart, whyNotStarted,
} from '../src/cli-said.mjs';
import { folderLine, holds, scanLines } from '../src/cli-ingest.mjs';
import { makeLibrary } from './fcp-library.mjs';
import { createDemo, demoPort, DEMO_DEFAULT_PORT } from '../src/demo.mjs';
import { pickNewestBackup } from '../src/fcp/backups.mjs';

const CLI = path.join(ROOT, 'bin', 'cut0.mjs');
const DEV = path.join(ROOT, 'scripts', 'dev.zsh');
const TRACE = /\n\s+at /;
let dir;
let d;
let lane;
const env = (more = {}) => ({ HOME: path.join(dir, 'home'), TMPDIR: process.env.TMPDIR ?? '/tmp', PATH: process.env.PATH, ...more });
const run = (cmd, args, more) => new Promise((resolve) => {
  execFile(cmd, args, { env: env(more), cwd: dir }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr, all: stdout + stderr }));
});
// With no address and no token: the data and key folders alone, as a person's own cut0 has them.
const cut0 = (args, more) => run(process.execPath, [CLI, ...args], more);
// The same from a person at a terminal, where what it says to both comes out in one.
const byHand = async (args) => { const { code, out } = await atTerminal([process.execPath, CLI, ...args], { env: env(), cwd: dir }); return { code, stdout: out, stderr: code ? out : '', all: out }; };
const mine = () => ['--data', d.dataDir, '--keys', d.keyDir];
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const said = (r, code, words) => {
  assert.equal(r.code, code, r.all);
  assert.doesNotMatch(r.all, TRACE);
  assert.equal(r.stderr.trim().split('\n').length, 1, r.stderr);
  assert.match(r.stderr, words);
};

before(async () => {
  dir = tmpDir('first-hour');
  fs.mkdirSync(path.join(dir, 'home'));
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4', 'tone.wav']);
  d = await startTestDaemon('first-hour', { dataDir: path.join(dir, 'data') });
  lane = await mint(d, 'lane-hour');
});
after(async () => {
  await d?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ingest finds cut0 and the key from the data folder alone, and says what it found', async () => {
  const r = await byHand(['ingest', '--project', 'my-film', '--title', 'My film', '--folder', path.join(dir, 'footage'), ...mine()]);
  assert.equal(r.code, 0, r.all);
  assert.match(r.stdout, /^Created project my-film; /);
  assert.match(r.stdout, /my-film now holds 1 video and 1 sound file\./);
  assert.match(r.stdout, /Next, connect the chat that will cut: node bin\/cut0\.mjs connect --lane editor --project my-film/);
  assert.doesNotMatch(r.all, /cut0:\/\/|cut0_/);
  const again = await byHand(['ingest', '--project', 'my-film', '--folder', path.join(dir, 'footage'), ...mine()]);
  assert.equal(again.code, 0, again.all);
  assert.doesNotMatch(again.stdout, /Next,/);
  const json = await byHand(['ingest', '--project', 'my-film', '--folder', path.join(dir, 'footage'), '--json', ...mine()]);
  assert.equal(JSON.parse(json.stdout).project, 'my-film');
  const st = await cut0(['status', '--project', 'my-film', ...mine()]);
  assert.equal(st.code, 0, st.all);
  assert.equal(JSON.parse(st.stdout).assets.length, 2);
  // The line that connects a chat names the port cut0 really is on.
  const c = await cut0(['connect', '--lane', 'lane-port', ...mine()]);
  assert.ok(c.stdout.includes(`http://127.0.0.1:${d.port}/mcp`));
  // There is one film, so the chat is connected to that one, and that is said.
  assert.match(c.stdout, /^Hears Of: My film, the one film there is\.$/m);
  const chats = (await boardGet(d, '/api/board/chats?project=my-film')).json;
  assert.deepEqual([chats.chats.map((x) => [x.lane, x.hears]), chats.everywhere.some((x) => x.lane === 'lane-port')], [[['lane-port', ['My film']]], false]);
});

test('what failed is queued again the same way: cut0 and the key are found, and one line says what was done', async () => {
  for (const how of [[], ['all'], ['ffprobe']]) {
    const r = await cut0(['ingest', '--project', 'my-film', ...mine(), '--retry-failed', ...how]);
    assert.equal(r.code, 0, r.all);
    assert.match(r.stdout, /^Queued 0 failed jobs of my-film again[^\n]*\n$/);
    assert.equal(r.stderr, '');
  }
  said(await cut0(['ingest', '--project', 'my-film', ...mine(), '--retry-failed', 'ffprob']), 2, /^--retry-failed takes nothing after it, all, or one cause: ffmpeg, ffprobe, /);
  said(await cut0(['ingest', '--project', 'no-film', ...mine(), '--retry-failed']), 2, /no-film/);
});

test('a folder with nothing in it, or one that cannot be opened, makes no project', async () => {
  const empty = path.join(dir, 'empty');
  const shut = path.join(dir, 'shut');
  const renders = path.join(dir, 'only-renders');
  fs.mkdirSync(empty);
  fs.writeFileSync(path.join(empty, 'notes.txt'), 'x');
  fs.mkdirSync(path.join(renders, 'thumbnails'), { recursive: true });
  fs.writeFileSync(path.join(renders, 'thumbnails', 'a.jpg'), 'x');
  fs.mkdirSync(shut, { mode: 0o000 });
  try {
    said(await byHand(['ingest', '--project', 'none', '--folder', empty, ...mine()]), 2, /no video, still or sound file in .*\/empty.*Give the folder that holds the footage/);
    said(await byHand(['ingest', '--project', 'none', '--folder', renders, ...mine()]), 2, /--derived takes them in too/);
    said(await byHand(['ingest', '--project', 'none', '--folder', shut, ...mine()]), 2, /shut is not open to you\. Change its permissions/);
  } finally { fs.chmodSync(shut, 0o700); }
  said(await byHand(['ingest', '--project', 'none', '--folder', path.join(dir, 'nowhere'), ...mine()]), 2, /does not exist on this Mac/);
  assert.equal(d.store.getProject('none') ?? null, null);
  assert.equal(await folderLine(path.join(dir, 'footage')), null);
});

test('a Final Cut library read says that a chat still has to make the film of it', async () => {
  const library = makeLibrary(path.join(dir, 'Library.fcpbundle'));
  const args = ['import-fcp', '--project', 'cut-already', '--bundle', library, ...mine()];
  const first = await cut0(args);
  assert.equal(first.code, 0, first.all);
  assert.match(first.stdout, /^Read the library into cut-already[^]*\nThe board shows no film from it yet\. Ask the connected chat to group/);
  const tok = await mint(d, 'lane-group');
  const of = (p) => request(`${d.api}${p}`, { headers: bearer(tok) });
  const { projects } = (await of('/api/read?uri=cut0://film/cut-already')).json;
  const made = await tool(d, tok, 'film_parts', { project: 'cut-already', parts: [{ name: 'Opening', current: projects[0].sequence }] });
  assert.equal(made.status, 201, made.text);
  const again = await cut0(args);
  assert.equal(again.code, 0, again.all);
  assert.doesNotMatch(again.stdout, /shows no film/);
});

test('every wrong command ends in one line that says what to do, and none in a trace', async () => {
  const bad = path.join(dir, 'bad.json');
  const file = path.join(dir, 'a-file');
  fs.writeFileSync(bad, '{"not json');
  fs.writeFileSync(file, 'x');
  const asLane = { CUT0_LANE_TOKEN: lane };
  const rows = [
    [['ingest', '--folder', dir], 2, /needs a project.*--project my-film/],
    [['ingest', '--project', 'My Film', '--folder', dir], 2, /"My Film" cannot be a project's id.*--title/],
    [['ingest', '--project', 'my-film'], 2, /needs a folder: --folder/],
    [['ingest', '--project', 'my-film', '--folder'], 2, /--folder needs a value/],
    [['injest'], 2, /injest is not a cut0 command\. Did you mean ingest\?/],
    [['token'], 2, /token mint --lane/],
    [['listen-check'], 2, /needs what to listen to: --url/],
    [['listen-check', '--pid', '1', '--seconds', 'soon'], 2, /--seconds soon is not a number/],
    [['propose', '--project', 'my-film'], 2, /needs --file/],
    [['propose', '--project', 'my-film', '--file', path.join(dir, 'no.json')], 2, /no\.json is not there/],
    [['post', '--file', bad], 2, /bad\.json is not valid JSON/],
    [['import-fcp', '--project', 'my-film', '--bundle', dir, '--watch'], 2, /not --bundle or --copy/],
    [['import-fcp', '--project', 'my-film', '--backups-root', path.join(dir, 'empty')], 2, /no finished automatic backup.*--bundle/],
    [['import-fcp', '--project', 'my-film', '--backups-root', path.join(dir, 'nowhere')], 2, /no folder of Final Cut backups.*--bundle/],
    [['status', '--api', 'localhost'], 2, /localhost is not an address/],
    [['find', 'x'], 2, /needs a lane token.*The owner makes one/],
    [['status'], 2, /does not know this lane token.*If you are the owner/, { CUT0_LANE_TOKEN: 'cut0_made-up-token-that-nobody-has' }],
    [['ingest', '--project', 'my-film', '--folder', path.join(dir, 'footage')], 2, /"ingest" scope\. If you are the owner/, asLane],
    [['md', '--project', 'my-film', '--out', file], 2, /a-file is there already and is not a folder/, asLane],
  ];
  // listen-check asks no cut0, so it takes no data folder.
  for (const [args, code, words, more] of rows) said(await cut0([...args, ...(args[0] === 'listen-check' ? [] : mine())], more), code, words);
  // A data folder that is no cut0's, for a cut0 that answers.
  const other = path.join(dir, 'other-data');
  fs.mkdirSync(other);
  said(await cut0(['status', '--data', other, '--api', d.api]), 2, /there is no key in .*other-data\/lead\.token/);
  fs.writeFileSync(path.join(other, 'lead.token'), 'cut0_made-up-token-that-nobody-has\n');
  said(await cut0(['status', '--data', other, '--api', d.api]), 2, /does not know the key in .*runs on another data folder/);
  // Nothing there: the step names the port and the folder the command was looking for.
  const port = await freePort();
  said(await cut0(['status', '--api', `http://127.0.0.1:${port}`]), 1, new RegExp(`cannot reach cut0 at .*it is not running\\. Start it: CUT0_PORT=${port} zsh scripts/dev\\.zsh start`));
});

test('a fault in cut0 keeps its trace', async () => {
  // An answer no cut0 gives, so the command itself breaks on it.
  const odd = http.createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.end('null'); });
  await new Promise((r) => odd.listen(0, '127.0.0.1', r));
  try {
    const r = await cut0(['resume', '--api', `http://127.0.0.1:${odd.address().port}`]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, TRACE);
  } finally { odd.close(); }
  assert.equal(plainError(new TypeError('x is undefined')), null);
  // A file of cut0's own that is missing is a fault; one under a path the person gave is theirs to fix.
  const gone = Object.assign(new Error('ENOENT'), { code: 'ENOENT', path: '/made/cut0/src/x.mjs' });
  assert.equal(plainError(gone, { named: ['/made/footage'], data: '/made/data' }), null);
  assert.match(plainError({ ...gone, path: '/made/footage/a.mp4' }, { named: ['/made/footage'] }).line, /is not there/);
  const good = { checks: [{ required: true, state: 'ready', line: 'fine' }] };
  assert.equal(await whyNotStarted(new TypeError('x is undefined'), { port: 4900, data: '/made/data', check: async () => good }), null);
  assert.equal(await whyNotStarted(new TypeError('x is undefined'), { port: 4900, data: '/made/data', check: async () => { throw new Error('no'); } }), null);
});

test('a start on a full disk says that the disk is full, whatever SQLite calls it', async () => {
  // As the doctor has it, who cannot open the database there either.
  const check = async () => ({ checks: [{ required: true, state: 'missing', line: 'cut0.db could not be read (disk I/O error).', fix: 'See that its disk has no errors.' }] });
  const why = (e, left) => whyNotStarted(Object.assign(new Error('made up'), e), { port: 4900, data: '/made/data', check, free: () => left });
  const FULL = 'cut0 did not start. The disk /made/data is on is full. Free some space, then run this again.';
  // Making room for the file it shares, writing to the log, opening a file beside it, and cut0's own files.
  for (const e of [{ code: 'ERR_SQLITE_ERROR', errcode: 4874 }, { code: 'ERR_SQLITE_ERROR', errcode: 13 }, { code: 'ERR_SQLITE_ERROR', errcode: 14 }, { code: 'ENOSPC' }]) assert.equal(await why(e, 1_900_000), FULL, e.errcode ?? e.code);
  assert.match(await why({ code: 'ERR_SQLITE_ERROR', errcode: 4874 }, 5e9), /no errors/, 'a disk with room on it has another fault');
  // His keys are on another disk than his data.
  assert.equal(await why({ code: 'ENOSPC' }, 5e9), 'cut0 did not start. A disk it writes to is full. Free some space, then run this again.');
});

test('serve says why it did not start and opens nothing when the port or the data folder is taken', async () => {
  said(await cut0(['serve', '--port', 'abc', '--data', path.join(dir, 's0')]), 2, /--port abc is not a port/);
  said(await cut0(['serve', '--port', '99999', '--data', path.join(dir, 's0')]), 2, /99999 is not a port/);
  said(await cut0(['serve', '--port', String(d.port), ...mine()]), 2, new RegExp(`already running on port ${d.port}\\. To open it: node bin/cut0\\.mjs board-link\\. To stop it: CUT0_PORT=${d.port}`));
  said(await cut0(['serve', '--port', String(d.port), '--data', path.join(dir, 's0')]), 2, new RegExp(`Port ${d.port} has a cut0 on another data folder already\\. .*CUT0_PORT=${d.port + 1} CUT0_DATA=.*s0 zsh scripts/dev\\.zsh start`));
  const other = http.createServer((q, s) => s.end('hello'));
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  const busy = other.address().port;
  try { said(await cut0(['serve', '--port', String(busy), '--data', path.join(dir, 's0')]), 2, new RegExp(`Port ${busy} is taken by another program.*CUT0_PORT=${busy + 1} CUT0_DATA=.*s0 zsh scripts/dev\\.zsh start`)); } finally { other.close(); }
  assert.equal(fs.existsSync(path.join(dir, 's0')), false);
  // Two cut0s on one data folder would write one log: the second is turned away.
  const events = d.store.head().id;
  said(await cut0(['serve', '--port', String(await freePort()), ...mine()]), 2, new RegExp(`already running on this data folder, on port ${d.port}`));
  assert.equal(d.store.head().id, events);
  assert.equal(lastPort(d.keyDir), d.port);
  // A link left by a cut0 that stopped, with something on that port since, stops nothing: the folder
  // itself is asked who has it, and what answers on a port is never sent the folder's key to find out.
  const left = path.join(dir, 'left');
  fs.mkdirSync(left);
  fs.writeFileSync(path.join(left, 'board-link'), 'http://localhost:4999/#made-up\n');
  fs.writeFileSync(path.join(left, 'lead.token'), 'made-up\n');
  const clear = { port: 4998, dataDir: left, probe: async () => ({ state: 'free' }) };
  assert.equal(await beforeStart({ ...clear, holder: async () => null }), null);
  assert.equal(await beforeStart(clear), null);
  assert.match(await beforeStart({ ...clear, holder: async () => ({ pid: 77, port: 4999, state: 'up' }) }), /^cut0 is already running on this data folder, on port 4999 \(process 77\)\. To open it: /);
  assert.match(await beforeStart({ ...clear, holder: async () => ({ pid: 77, port: 4999, state: 'up', older: true }) }), /^An older cut0 is already running on this data folder, on port 4999/);
  assert.equal(await beforeStart({ ...clear, holder: async () => ({ pid: 77, port: null, state: 'starting' }) }), 'cut0 is already starting on this data folder (process 77). Only one can at a time.');
  assert.equal(await beforeStart({ ...clear, holder: async () => ({ pid: 77, port: 4999, state: 'stopping' }) }), 'cut0 is still stopping on this data folder (process 77). Run this again in a moment.');
  const port = String(await freePort());
  const junk = path.join(dir, 'junk');
  fs.mkdirSync(junk);
  fs.writeFileSync(path.join(junk, 'cut0.db'), 'not a database '.repeat(100));
  said(await cut0(['serve', '--port', port, '--data', junk]), 2, /cut0\.db is damaged .*docs\/how-to\/back-up-and-restore\.md/);
  said(await cut0(['passkeys', 'verify', '--data', junk]), 2, /is not a database cut0 can read/);
  fs.writeFileSync(path.join(dir, 'plain'), 'x');
  said(await cut0(['serve', '--port', port, '--data', path.join(dir, 'plain')]), 2, /is a file, not a folder\. Name a folder for the data/);
  said(await cut0(['serve', '--port', port, '--data', path.join(dir, 's1'), '--keys', path.join(dir, 's1', 'keys')]), 2, /the key folder must be outside the data folder/);
  said(await cut0(['serve', '--port', port, '--data', path.join(dir, 's2'), '--board', path.join(dir, 'nowhere')]), 2, /nowhere is not there/);
});

test('a program that only says it is cut0 is never sent the lead key', async () => {
  const asked = [];
  const liar = http.createServer((q, s) => {
    asked.push(q.headers.authorization ?? null);
    s.statusCode = 401;
    s.setHeader('www-authenticate', 'Bearer realm="cut0"');
    s.setHeader('content-type', 'application/json');
    s.end('{"error":"unauthorized","line":"made up"}');
  });
  await new Promise((r) => liar.listen(0, '127.0.0.1', r));
  const { port } = liar.address();
  const data = path.join(dir, 'lied-to');
  const keys = path.join(dir, 'lied-to-keys');
  for (const p of [data, keys]) fs.mkdirSync(p);
  fs.writeFileSync(path.join(data, 'lead.token'), 'cut0_made-up-lead-key\n');
  fs.writeFileSync(path.join(keys, 'board-link'), `http://localhost:${port}/#made-up\n`);
  const on = ['--data', data, '--keys', keys];
  const there = ['--api', `http://127.0.0.1:${port}`];
  try {
    for (const c of [['status', ...on, ...there], ['connect', '--lane', 'x', ...on, ...there]]) {
      said(await cut0(c), 2, new RegExp(`cannot show that it is the cut0 of .*lied-to, so the key was not sent\\. If it is a cut0 from before this version, stop it .*: CUT0_PORT=${port} zsh scripts/dev\\.zsh stop, then CUT0_PORT=${port} CUT0_DATA=.*lied-to zsh scripts/dev\\.zsh start`));
    }
    // It answers on the port this folder's cut0 had, which runs no more: it is not even asked.
    const before = asked.length;
    said(await cut0(['status', ...on]), 1, /^No cut0 runs on the data folder .*lied-to, so nothing was asked/);
    assert.equal(asked.length, before);
    said(await cut0(['serve', '--port', String(port), ...on]), 2, /Port \d+ (has a cut0 on another data folder already|is taken by another program)/);
    const doc = await cut0(['doctor', '--port', String(port), '--claude-projects', path.join(dir, 'home'), '--agents', path.join(dir, 'agents'), ...on]);
    assert.match(doc.stdout, /Port/);
    assert.ok(asked.length > 0);
    assert.deepEqual(asked.filter(Boolean), []);
  } finally { liar.close(); }
  // Nor is it sent anywhere when nothing runs on the folder and nothing answers.
  said(await cut0(['status', ...on, ...there]), 1, /it is not running\. Start it: /);
});

test('board-link gives no link that opens nothing', async () => {
  const keys = path.join(dir, 'old-keys');
  fs.mkdirSync(keys);
  fs.writeFileSync(path.join(keys, 'board-link'), `http://localhost:${await freePort()}/#made-up\n`);
  const r = await cut0(['board-link', '--keys', keys]);
  said(r, 1, /cut0 is not running, so its last link opens nothing\. Start it: /);
  assert.doesNotMatch(r.all, /made-up/);
});

test('the demo takes the next free port, and says what is missing before it makes anything', async () => {
  const on = (taken) => async (p) => ({ state: taken.includes(p) ? 'other' : 'free' });
  assert.equal(await demoPort(undefined, on([])), DEMO_DEFAULT_PORT);
  assert.equal(await demoPort(undefined, on([DEMO_DEFAULT_PORT, DEMO_DEFAULT_PORT + 1])), DEMO_DEFAULT_PORT + 2);
  assert.equal(await demoPort(4900, on([])), 4900);
  assert.equal(await demoPort(0, on([])), 0);
  await assert.rejects(() => demoPort(4900, on([4900])), (e) => e.name === 'Refusal' && /leave --port out/.test(e.message));
  const data = path.join(dir, 'demo-none');
  await assert.rejects(() => createDemo({ port: 0, dataDir: data, which: async () => null }), (e) => e.name === 'Refusal' && /brew install ffmpeg/.test(e.message));
  assert.equal(fs.existsSync(data), false);
  const only = path.join(dir, 'only-node');
  fs.mkdirSync(only);
  fs.symlinkSync(process.execPath, path.join(only, 'node'));
  said(await cut0(['demo', '--port', '0', '--data', data], { PATH: `${only}:/usr/bin:/bin` }), 2, /not on your PATH: brew install ffmpeg/);
  assert.equal(fs.existsSync(data), false);
  said(await cut0(['demo', '--port', String(d.port), '--data', data]), 2, /is taken: pick another/);
});

test('the start script: up, up already, and not started, with the link on a terminal only', async () => {
  const port = await freePort();
  const at = { CUT0_PORT: String(port), CUT0_DATA: path.join(dir, 'dev data') };
  const dev = (args, more = {}) => run('/bin/zsh', [DEV, ...args], { ...at, ...more });
  try {
    const up = await dev(['start']);
    assert.equal(up.code, 0, up.all);
    assert.ok(up.stdout.startsWith(`up on http://localhost:${port} `), up.stdout);
    assert.match(up.stdout, /board-link prints the one-time link/);
    assert.doesNotMatch(up.all, /#code=/);
    const seen = (await atTerminal(['/bin/zsh', DEV, 'start'], { env: env(at), cwd: dir })).out;
    assert.match(seen, new RegExp(`already up on http://localhost:${port}[^]*http://localhost:${port}/#code=`));
    const elsewhere = await dev(['start'], { CUT0_DATA: path.join(dir, 'third') });
    assert.equal(elsewhere.code, 1);
    assert.match(elsewhere.stdout, new RegExp(`a cut0 on another data folder already\\..*CUT0_PORT=${port + 1}`));
  } finally {
    assert.match((await dev(['stop'])).stdout, /stopped/);
  }
  const taken = http.createServer((q, s) => s.end('x'));
  await new Promise((r) => taken.listen(port, '127.0.0.1', r));
  try {
    const r = await dev(['start']);
    assert.equal(r.code, 1);
    assert.match(r.stdout, new RegExp(`taken by another program\\. .*CUT0_PORT=${port + 1}`));
  } finally { await new Promise((r) => taken.close(r)); }
  const no = await dev(['start'], { CUT0_DATA: path.join(dir, 'junk') });
  assert.equal(no.code, 1);
  assert.match(no.stdout, /^cut0 did not start\. cut0\.db is damaged/);
  assert.doesNotMatch(no.all, TRACE);
});

test('the words on their own', async () => {
  assert.equal(nodeLine(process.versions.node), null);
  assert.match(nodeLine('20.11.0'), /needs Node\.js 24 or later, and this is 20\.11\.0\. Install it/);
  assert.equal(unknownCommand('statsu', ['status', 'serve']), 'statsu is not a cut0 command. Did you mean status? node bin/cut0.mjs help lists them.');
  assert.doesNotMatch(unknownCommand('frobnicate', ['status', 'serve']), /Did you mean/);
  assert.equal(startStep(), 'zsh scripts/dev.zsh start');
  assert.equal(startStep({ port: 4900, data: '/a b' }), "CUT0_PORT=4900 CUT0_DATA='/a b' zsh scripts/dev.zsh start");
  assert.deepEqual(noAnswer('http://127.0.0.1:4756', 'ECONNREFUSED'), { line: 'cannot reach cut0 at http://127.0.0.1:4756: it is not running. Start it: zsh scripts/dev.zsh start', code: 1 });
  assert.equal(keyLine(404, { from: 'lead' }), null);
  assert.equal(keyLine(403, { from: 'given', api: 'x' }), null);
  assert.deepEqual(plainError(new Said('Do this.', 1)), { line: 'Do this.', code: 1 });
  assert.equal(holds({ video: 3 }), '3 videos');
  assert.equal(holds({ video: 1, image: 2, audio: 1 }), '1 video, 2 stills and 1 sound file');
  assert.equal(holds({ sequence: 1 }), null);
  await assert.rejects(() => pickNewestBackup({ root: path.join(dir, 'nowhere') }), (e) => e.name === 'Refusal' && e.status === 404);
});

test('what is said of a scan: slow, failed, in part, with a fix, and gone quiet', async () => {
  const project = (scan, assets, scans) => ({ project: { assets }, ingest: { by_kind: { scan }, ...(scans ? { scans } : {}) } });
  const look = (r, more = {}) => scanLines({ read: async () => r, project: 'p', job: 7, waitMs: 0, everyMs: 1, ...more });
  assert.match((await look(project({ running: 1 }, {}))).out[0], /still looking through the folder\. It goes on by itself/);
  assert.match((await look(project({ queued: 1 }, {}))).out[0], /waits for this Mac to be less busy/);
  const told = [];
  await look(project({ running: 1 }, {}), { waitMs: 20, sayMs: 0, say: (l) => told.push(l) });
  assert.equal(told.length, 1);
  const none = await look(project({ done: 1 }, {}));
  assert.equal(none.code, 2);
  assert.match(none.err[0], /None of the files in that folder could be read\. .*doctor/);
  // Where the daemon says what a scan left out, its words are the ones said, of this scan alone.
  assert.deepEqual((await look(project({ failed: 1 }, {}, [{ job: 7, line: '2 files were not read: ffprobe is missing. Fix: brew install ffmpeg.' }]))).err, ['2 files were not read: ffprobe is missing. Fix: brew install ffmpeg. Then run this again.']);
  const part = await look(project({ done: 2 }, { video: 2 }, [{ job: 6, line: 'Another folder.' }, { job: 7, line: '1 file could not be read.' }]));
  assert.deepEqual([part.code, part.err], [0, ['1 file could not be read.']]);
  assert.match(part.out[0], /^p now holds 2 videos\./);
  assert.deepEqual(await look(null), { out: [], err: [], code: 0 });
});
