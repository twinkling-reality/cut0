// A chat stays connected when cut0 is moved: its data folder, its program, or both, as from a clone to the Mac app.
// Its lines are written again only where the person had them put, and a chat that was disconnected stays so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { HOME, P, claudeCode, cut0, madeFilm } from './loop-made.mjs';
import { startTestDaemon } from './helpers.mjs';
import { foldersOf, readKey } from '../src/agent-loop/connection.mjs';
import { connectProgram } from '../src/setup/programs.mjs';
import { CUT0, endLine } from '../src/agent-loop/lines.mjs';
import { lost } from '../src/agent-loop/mend-connections.mjs';
import { defaultKeyDir } from '../src/key-folder.mjs';

const at = (dir) => path.join(dir, '.claude', 'settings.local.json');
const read = (file) => fs.readFileSync(file, 'utf8');
const OWN = `${JSON.stringify({ model: 'one', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say-done' }] }] } }, null, 2)}\n`;

test('cut0 and its data are moved: chats go on hearing it, and only those that were connected', async () => {
  const w = fs.realpathSync(tempDir('moved-connections'));
  const root = path.join(w, 'library'); const one = path.join(w, 'one'); const two = path.join(w, 'the app', 'two');
  const old = path.join(w, 'old-clone', 'bin', 'cut0.mjs');
  const f = await madeFilm('moved', { dataDir: one, keyDir: undefined, keysRoot: root, claude: { home: HOME } });
  const keys = defaultKeyDir(one, root);
  const port = f.d.port;
  const folder = (name) => { const dir = path.join(w, name); fs.mkdirSync(dir); return dir; };
  const add = async (dir, lane) => { const r = await cut0(['hooks', 'add', lane, '--yes', '--keys', keys], { cwd: dir }); assert.equal(r.code, 0, r.err); };
  const [heard, takenOut, cursor, ended] = [await f.chat(), await f.chat(), await f.chat(), await f.chat()];
  const dirs = { heard: folder('Harbour film'), takenOut: folder('taken out'), cursor: folder('in cursor'), ended: folder('ended') };
  fs.mkdirSync(path.join(dirs.heard, '.claude')); fs.writeFileSync(at(dirs.heard), OWN);
  for (const k of ['heard', 'takenOut', 'ended']) await add(dirs[k], { heard, takenOut, ended }[k].lane);
  await add(folder('for its key'), cursor.lane);
  connectProgram('cursor', { folder: dirs.cursor, home: HOME, lane: cursor.lane, keyDir: keys, project: P, end: endLine });
  await f.d.stop();
  // The clone they were connected from: gone afterwards. The person took one chat's lines out by hand.
  const files = [at(dirs.heard), at(dirs.ended), path.join(dirs.cursor, '.cursor', 'mcp.json'), path.join(dirs.cursor, '.cursor', 'hooks.json')];
  for (const file of files) fs.writeFileSync(file, read(file).replaceAll(CUT0, old));
  assert.ok(read(files[0]).includes(old));
  fs.writeFileSync(at(dirs.takenOut), '{}\n');
  fs.mkdirSync(path.dirname(two)); fs.renameSync(one, two);

  const start = (more = {}) => startTestDaemon('moved', { dataDir: two, keyDir: undefined, keysRoot: root, port, workFolders: false, claudeCode: false, fcpWatch: false, claude: { home: HOME }, log: (l) => logs.push(l), ...more });
  const logs = [];
  let d = await start();
  const now = defaultKeyDir(two, root);
  try {
    assert.notEqual(now, keys);
    for (const file of files) { const text = read(file); assert.deepEqual([text.includes(old), text.includes(keys), text.includes(CUT0), text.includes(now)], [false, false, true, true], `${file} ${text.slice(0, 700)}`); }
    assert.equal(JSON.parse(read(at(dirs.heard))).hooks.Stop[0].hooks[0].command, 'say-done', 'what the person had stays');
    assert.equal(read(at(dirs.takenOut)), '{}\n', 'lines taken out are not put back');
    const said = await claudeCode({ settings: at(dirs.heard), cwd: dirs.heard, session: 'made-1' }).start();
    assert.match(said, /cut0/, 'the chat hears cut0 in its new place');
    assert.doesNotMatch(said, /not connected/);
    assert.equal(fs.statSync(path.join(now, 'chats')).mode & 0o777, 0o700);
    // Disconnected from here on: the lines go as they came, and the next start brings nothing back from the old key folder.
    const out = await cut0(['hooks', 'remove', heard.lane, '--yes', '--keys', now], { cwd: dirs.heard });
    assert.equal(out.code, 0, out.err);
    assert.equal(read(at(dirs.heard)), OWN);
  } finally { await d.stop(); }
  const before = files.map((x) => read(x));
  d = await start();
  try {
    assert.equal(readKey(now, heard.lane), null);
    assert.deepEqual(foldersOf(now, heard.lane), []);
    assert.deepEqual(files.map((x) => read(x)), before, 'a start with nothing lost writes nothing');
  } finally { await d.stop(); }
});

test('a copy whose first one is still there leaves the chats with the first', async () => {
  const w = fs.realpathSync(tempDir('copied-connections'));
  const root = path.join(w, 'library'); const one = path.join(w, 'one'); const two = path.join(w, 'two');
  const f = await madeFilm('copied', { dataDir: one, keyDir: undefined, keysRoot: root, claude: { home: HOME } });
  const chat = await f.chat(); const dir = path.join(w, 'film'); fs.mkdirSync(dir);
  assert.equal((await cut0(['hooks', 'add', chat.lane, '--yes', '--keys', defaultKeyDir(one, root)], { cwd: dir })).code, 0);
  await f.d.stop();
  fs.cpSync(one, two, { recursive: true });
  const was = read(at(dir));
  const d = await startTestDaemon('copied', { dataDir: two, keyDir: undefined, keysRoot: root, workFolders: false, claudeCode: false, fcpWatch: false, claude: { home: HOME } });
  try { assert.equal(readKey(defaultKeyDir(two, root), chat.lane), null); assert.equal(read(at(dir)), was); } finally { await d.stop(); }
});

test('which lines lead nowhere', () => {
  const gone = '/made up/old clone/bin/cut0.mjs';
  assert.equal(lost([`/usr/bin/node '${gone}' hook chat-1 --keys /k`], 'chat-1'), true);
  assert.equal(lost([`/usr/bin/node '${gone}' hook chat-1 --keys /k`], 'chat-2'), false, 'another chat\'s');
  assert.equal(lost(['/usr/bin/node', gone, 'mcp', '--lane', 'chat-1'], 'chat-1'), true, 'a program and its words one by one');
  assert.equal(lost([`/usr/bin/node ${CUT0} hook chat-1 --keys /k`], 'chat-1'), false);
  assert.equal(lost([`/usr/bin/node ${CUT0} hook chat-1 --keys /k`], 'chat-1', ['/k']), true, 'the key folder from before the move');
  assert.equal(lost([], 'chat-1', ['/k']), false);
});
