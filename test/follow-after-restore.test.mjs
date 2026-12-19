// After an older backup was put back: how far the followed folders and chats were read is kept in
// files beside the database, which a restore does not set back. What came in since the backup is
// still on the disk, so it is read again, and nothing is taken in twice. Every folder, chat and word
// here is made up, in the temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, boardGet, ownerPost, makeMedia, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { restore } from '../src/restore.mjs';
import { createFcpWatch, readWatches } from '../src/fcp/watch.mjs';

const CHAT = '-made-up-harbour';
const S1 = 'aa11bb22-0000-4000-8000-000000000001';
const S2 = 'cc33dd44-0000-4000-8000-000000000002';
const jsonl = (...lines) => lines.map((l) => `${JSON.stringify(l)}\n`).join('');

async function made(t, tag, more = {}) {
  const dir = tempDir(`follow-${tag}`);
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats'), claudeCode: false, workFolders: false, fcpWatch: false, workFoldersSettleMs: 0, ...more };
  const w = { o, dir, work: path.join(dir, 'versions'), chat: path.join(dir, 'chats', CHAT, `${S1}.jsonl`) };
  fs.mkdirSync(w.work, { recursive: true });
  fs.mkdirSync(path.dirname(w.chat), { recursive: true });
  w.start = async (extra = {}) => { w.d = await startTestDaemon('follow', { ...o, ...extra }); };
  await w.start();
  t.after(() => w.d.stop().catch(() => {}));
  let clock = Date.now() - 3600 * 1000;
  let n = 0;
  const base = (session, extra) => ({ sessionId: session, version: '9.9.9-test', cwd: '/srv/made-up/harbour', isSidechain: false, uuid: `made-up-${++n}`, timestamp: new Date(clock += 1000).toISOString(), ...extra });
  w.typed = (text, extra = {}, session = S1) => ({ ...base(session, extra), type: 'user', message: { role: 'user', content: text } });
  w.use = (id, name = 'Bash', input = { command: 'echo hi' }, session = S1) => ({ ...base(session), type: 'assistant', message: { id: `msg_${id}`, role: 'assistant', model: 'model-test-1', usage: { input_tokens: 10, output_tokens: 3 }, content: [{ type: 'tool_use', id, name, input }] } });
  w.result = (id, session = S1) => ({ ...base(session), type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'done' }] } });
  w.say = (...lines) => fs.appendFileSync(w.chat, jsonl(...lines));
  w.ok = async (p) => { const r = await p; assert.ok(r.status < 300, r.text); return r.json; };
  w.owner = (what, body) => w.ok(ownerPost(w.d, what, body));
  w.save = (name, doc = {}) => {
    const [part, version] = name.split('-');
    const f = path.join(w.work, `${name}.json`);
    fs.writeFileSync(f, JSON.stringify({ part, version, line: `made up ${name}`, shots: [{ media: 'pier.mp4', in: 0, out: 1, what: 'the pier' }], ...doc }));
    return f;
  };
  w.look = async () => { w.d.claudeCode.tick(); w.d.workFolders.tick(); await w.d.workFolders.idle(); w.d.workFolders.tick(); await w.d.workFolders.idle(); };
  w.versions = async () => (await w.ok(boardGet(w.d, '/api/board/work-folders?project=harbour'))).versions;
  w.names = async () => (await w.versions()).map((v) => v.file).sort();
  w.branches = () => w.d.store.listBranches({ project: 'harbour' }).length;
  w.calls = () => w.d.store.db.prepare("SELECT id, tool, lane, time FROM calls WHERE via = 'claude-code' ORDER BY id").all();
  w.heard = async () => (await w.ok(boardGet(w.d, '/api/board/heard?project=harbour'))).items.map((i) => i.text ?? 'dropped').sort();
  w.usage = async (session = S1) => (await w.ok(boardGet(w.d, `/api/board/claude-code/session?session=${session}`))).lanes[0].usage;
  // The folder and the chats are followed, with one version, one call and one typed message taken in.
  w.d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  await w.owner('scene', { project: 'harbour', action: 'add', name: 'pier' });
  await w.owner('work_folder', { project: 'harbour', folder: w.work, on: true });
  await w.owner('connector', { source: 'claude-code', folder: CHAT, on: true, project: 'harbour', heard: true });
  clock = Date.now();
  w.save('pier-v1');
  w.say(w.typed('open on the water'), w.use('toolu_1'), w.result('toolu_1'));
  await w.look();
  assert.deepEqual([await w.names(), w.calls().length, await w.heard()], [['pier-v1.json'], 1, ['open on the water']]);
  w.backup = () => { w.b = w.d.backup(); };
  w.putBack = async () => {
    await w.d.stop();
    const r = await restore({ dataDir: o.dataDir, given: o.keyDir, backup: w.b.name, replace: true });
    assert.equal(r.code, 0, r.lines.join('\n'));
    return r.lines.join('\n');
  };
  // By hand, as the page says: the key folder still keeps the later head, and no restore is noted.
  w.byHand = async () => {
    const keptHead = fs.readFileSync(path.join(o.keyDir, 'head.json'));
    await w.d.stop();
    const head = fs.readFileSync(path.join(o.keyDir, 'head.json'));
    assert.ok(keptHead.length && head.length);
    fs.mkdirSync(path.join(dir, 'replaced'));
    for (const f of fs.readdirSync(o.dataDir).filter((x) => /^cut0\.db/.test(x))) fs.renameSync(path.join(o.dataDir, f), path.join(dir, 'replaced', f));
    fs.copyFileSync(path.join(o.dataDir, 'backups', w.b.name), path.join(o.dataDir, 'cut0.db'));
    fs.chmodSync(path.join(o.dataDir, 'cut0.db'), 0o600);
  };
  return w;
}

// What both ways of putting a backup back must bring in again, once each.
async function backAgain(w) {
  await w.look();
  assert.deepEqual(await w.names(), ['pier-v1.json', 'pier-v2.json']);
  assert.equal(w.branches(), 2);
  assert.deepEqual(w.calls().map((c) => c.tool), ['Bash', 'Read']);
  assert.deepEqual(await w.heard(), ['hold the last frame', 'open on the water']);
  assert.deepEqual(await w.usage(), w.used, 'tokens are counted once');
  const sessions = (await w.ok(boardGet(w.d, `/api/board/claude-code/sessions?folder=${CHAT}`))).sessions;
  assert.deepEqual(sessions.map((s) => s.calls), [2], 'a call kept before the backup counts too');
  const events = w.d.store.head().id;
  await w.look();
  await w.look();
  assert.deepEqual([w.d.store.head().id, w.branches(), w.calls().length, (await w.heard()).length], [events, 2, 2, 2], 'nothing is taken in twice');
  assert.equal(w.d.store.verifyChain().ok, true);
}
async function since(w) {
  w.backup();
  w.save('pier-v2', { after: 'v1' });
  w.say(w.use('toolu_2', 'Read', { file_path: '/srv/made-up/harbour/a.txt' }), w.result('toolu_2'), w.typed('hold the last frame'));
  await w.look();
  assert.deepEqual([await w.names(), w.calls().length], [['pier-v1.json', 'pier-v2.json'], 2]);
  w.used = await w.usage();
  assert.equal(w.used.input_tokens, 20);
}

test('a version saved, a call made and words typed after the backup come back by themselves after a restore, once', async (t) => {
  const w = await made(t, 'restore');
  await since(w);
  const said = await w.putBack();
  assert.match(said, /comes? back by (itself|themselves)/);
  await w.start();
  assert.deepEqual([w.branches(), w.calls().length], [1, 1], 'as the backup has it');
  await backAgain(w);
  // The next start has nothing to read again.
  await w.d.stop();
  await w.start();
  const events = w.d.store.head().id;
  assert.equal(w.d.claudeCode.tick().read, 0);
  await w.look();
  assert.equal(w.d.store.head().id, events);
});

test('the same after a backup was put back by hand and accepted', async (t) => {
  const w = await made(t, 'hand');
  await since(w);
  await w.byHand();
  await assert.rejects(w.start(), /events were cut off the end/);
  await w.start({ acceptLog: true });
  await backAgain(w);
});

test('calls and words come back also when the log itself had no event after the backup', async (t) => {
  const w = await made(t, 'no-event');
  w.backup();
  const end = w.d.store.head().id;
  w.say(w.use('toolu_2', 'Read', { file_path: '/srv/made-up/harbour/a.txt' }), w.result('toolu_2'), w.typed('hold the last frame'));
  w.d.claudeCode.tick();
  assert.equal(w.calls().length, 2);
  assert.equal(w.d.store.head().id, end, 'calls and typed words are kept beside the log');
  await w.putBack();
  await w.start();
  await w.look();
  assert.deepEqual([w.calls().length, await w.heard()], [2, ['hold the last frame', 'open on the water']]);
});

test('a state that is not of this database is not believed: an old one, one from another cut0, one with no mark', async (t) => {
  const w = await made(t, 'state');
  const files = ['work-folders', 'claude-code'].map((f) => path.join(w.o.dataDir, f, 'state.json'));
  await w.d.stop();
  const old = files.map((f) => fs.readFileSync(f));
  // An old state with a newer log: only what is new to it is read, and nothing is kept twice.
  await w.start();
  await since(w);
  const all = async () => [await w.names(), w.branches(), w.calls().length, await w.heard(), (await w.usage()).input_tokens];
  const right = await all();
  await w.d.stop();
  const now = files.map((f) => fs.readFileSync(f));
  for (const [i, f] of files.entries()) fs.writeFileSync(f, old[i]);
  await w.start();
  const events = w.d.store.head().id;
  await w.look();
  assert.deepEqual([await all(), w.d.store.head().id], [right, events]);
  // A state from another cut0 that claims to have read all of it, beside a log that has none of it.
  const x = await made(t, 'other');
  fs.writeFileSync(path.join(x.work, 'pier-v2.json'), fs.readFileSync(path.join(w.work, 'pier-v2.json')));
  x.say(x.use('toolu_2', 'Read', { file_path: '/srv/made-up/harbour/a.txt' }), x.result('toolu_2'), x.typed('hold the last frame'));
  await x.d.stop();
  const st = (f) => { const s = fs.statSync(f); return { size: s.size, mtime: s.mtimeMs }; };
  for (const unmarked of [true, false]) {
    for (const f of files) {
      const s = JSON.parse(fs.readFileSync(path.join(x.o.dataDir, path.basename(path.dirname(f)), 'state.json'), 'utf8'));
      // As far as that other one says, every file here was read to its end.
      if (f.includes('work-folders')) {
        const one = Object.values(s.files)[0];
        for (const name of ['pier-v1.json', 'pier-v2.json']) { const p = path.join(fs.realpathSync(x.work), name); s.files[p] = { ...one, ...st(p), hash: 'f'.repeat(64) }; }
      } else {
        const size = fs.statSync(x.chat).size;
        for (const k of ['files', 'heard']) for (const v of Object.values(s[k])) v.offset = size;
      }
      const marked = JSON.parse(now[files.indexOf(f)]);
      for (const k of Object.keys(s)) if (!['v', 'files', 'heard', 'previews', 'pending', 'stats'].includes(k)) { if (unmarked) delete s[k]; else if (Object.hasOwn(marked, k)) s[k] = marked[k]; }
      fs.writeFileSync(path.join(x.o.dataDir, path.basename(path.dirname(f)), 'state.json'), JSON.stringify(s));
    }
    await x.start();
    await x.look();
    assert.deepEqual([await x.names(), x.branches(), x.calls().length, await x.heard()], [['pier-v1.json', 'pier-v2.json'], 2, 2, ['hold the last frame', 'open on the water']], unmarked ? 'no mark' : 'another mark');
    await x.d.stop();
  }
});

test('a data folder copied whole goes on where it stopped', async (t) => {
  const w = await made(t, 'copy');
  await since(w);
  const all = async () => [await w.names(), w.branches(), w.calls().length, await w.heard()];
  const right = await all();
  await w.d.stop();
  const to = path.join(w.dir, 'copied');
  fs.cpSync(w.o.dataDir, to, { recursive: true });
  w.o.dataDir = to;
  await w.start();
  const events = w.d.store.head().id;
  assert.equal(w.d.claudeCode.tick().read, 0, 'no chat is read again');
  await w.look();
  assert.deepEqual([await all(), w.d.store.head().id], [right, events]);
});

test('what was off, and words that were dropped, stay out when the chats are read again', async (t) => {
  const w = await made(t, 'left-out');
  w.backup();
  const now = () => ({ timestamp: new Date().toISOString() });
  const pause = () => new Promise((r) => setTimeout(r, 15));
  w.say(w.typed('drop these words', now()), w.typed('keep these words', now()));
  await w.look();
  const board = await w.ok(boardGet(w.d, '/api/board/heard?project=harbour'));
  await w.owner('heard', { id: board.items.find((i) => i.text === 'drop these words').id, drop: true });
  await pause();
  await w.owner('connector', { source: 'claude-code', folder: CHAT, heard: false });
  await w.owner('connector', { source: 'claude-code', session: S1, full_text: true });
  await pause();
  w.say(w.typed('typed while words were off', now()));
  await pause();
  await w.owner('connector', { source: 'claude-code', folder: CHAT, heard: true });
  await pause();
  w.say(w.typed('typed once on again', now()));
  await w.look();
  assert.deepEqual(await w.heard(), ['dropped', 'keep these words', 'open on the water', 'typed once on again']);
  await pause();
  await w.owner('connector', { source: 'claude-code', folder: CHAT, on: false, heard: false });
  await pause();
  w.say(w.typed('typed while all was off', now()), { ...w.use('toolu_off'), ...now() }, { ...w.result('toolu_off'), ...now() });
  await w.look();
  await w.putBack();
  await w.start();
  await w.look();
  // The log says again that the folder is on, so what is said from now on is taken in.
  await pause();
  w.say(w.typed('typed after the restore', now()));
  await w.look();
  assert.deepEqual(await w.heard(), ['keep these words', 'open on the water', 'typed after the restore', 'typed once on again']);
  assert.deepEqual(w.calls().map((c) => c.tool), ['Bash'], 'the call made while the folder was off');
  // Also after one more restore: what was left out then is left out still.
  await w.putBack();
  await w.start();
  await w.look();
  assert.deepEqual(await w.heard(), ['keep these words', 'open on the water', 'typed after the restore', 'typed once on again']);
  assert.equal(w.calls().length, 1);
});

test('full text that was turned off for a session stays off for what is read again', async (t) => {
  const w = await made(t, 'full');
  const now = () => ({ timestamp: new Date().toISOString() });
  const write = (id, content) => w.say({ ...w.use(id, 'Write', { file_path: '/srv/made-up/harbour/note.txt', content }), ...now() }, { ...w.result(id), ...now() });
  await w.owner('connector', { source: 'claude-code', session: S1, full_text: true });
  w.backup();
  write('toolu_2', 'kept as text');
  await w.look();
  await new Promise((r) => setTimeout(r, 15));
  await w.owner('connector', { source: 'claude-code', session: S1, full_text: false });
  await new Promise((r) => setTimeout(r, 15));
  write('toolu_3', 'kept as a size');
  await w.look();
  const contents = () => w.d.store.db.prepare("SELECT args FROM calls WHERE tool = 'Write' ORDER BY id").all().map((r) => JSON.parse(r.args).content);
  const before = contents();
  assert.deepEqual([before[0], before[1].withheld], ['kept as text', 'text']);
  await w.putBack();
  await w.start();
  await w.look();
  assert.deepEqual(contents(), before);
});

test('the movie of a version plays at once after a restore, and who made the version is known again', async (t) => {
  const w = await made(t, 'movie', { claudeCodeMs: 40, workFoldersMs: 40 });
  const { 'clip30.mp4': movie } = await makeMedia(path.join(w.dir, 'media'), ['clip30.mp4']);
  w.backup();
  const file = path.join(w.work, 'pier-v2.json');
  w.say(w.use('toolu_2', 'Write', { file_path: fs.realpathSync(w.work) + '/pier-v2.json', content: 'x' }), w.result('toolu_2'));
  w.d.claudeCode.tick();
  fs.copyFileSync(movie, path.join(w.work, 'pier-v2-preview.mp4'));
  w.save('pier-v2', { after: 'v1' });
  assert.ok(fs.existsSync(file));
  await w.look();
  const of = async () => (await w.versions()).find((v) => v.file === 'pier-v2.json');
  const was = await of();
  const authorOf = (v) => w.d.store.getBranch(v.branch);
  assert.match(authorOf(was).author, /^claude-code:/);
  const state = () => JSON.parse(fs.readFileSync(path.join(w.o.dataDir, 'work-folders', 'state.json'), 'utf8')).previews;
  assert.equal(Object.values(state())[0].status, 'ready');
  await w.putBack();
  // Both started as cut0 starts them: the chats are read first.
  await w.start({ claudeCode: true, workFolders: true });
  await waitFor(async () => (await of())?.branch, { timeoutMs: 20000 });
  const is = await of();
  assert.equal(authorOf(is).author, authorOf(was).author);
  assert.equal(authorOf(is).state, 'done');
  await w.d.workFolders.idle();
  await waitFor(() => Object.values(state())[0]?.checks?.status === 'done', { timeoutMs: 30000 });
});

test('1,000 version files are read again in a few seconds, and none is written twice', { timeout: 180000 }, async (t) => {
  const w = await made(t, 'thousand');
  for (let i = 2; i <= 1000; i++) w.save(`pier-v${i}`);
  await w.look();
  assert.equal(w.branches(), 1000);
  w.backup();
  w.save('pier-v1001');
  await w.look();
  await w.putBack();
  await w.start();
  const events = w.d.store.head().id;
  const began = performance.now();
  w.d.workFolders.tick();
  const took = performance.now() - began;
  t.diagnostic(`1,001 version files read again in ${Math.round(took)} ms`);
  assert.equal(w.branches(), 1001);
  assert.ok(w.d.store.head().id - events < 10, `${w.d.store.head().id - events} events for one new version`);
  assert.ok(took < 30000, `${Math.round(took)} ms`);
});

test('a Final Cut library read after the backup is read again', async (t) => {
  const w = await made(t, 'library');
  const list = () => [{ finished: true, bundle: 'made-up', inode: 1, lastWriteMs: 5 }];
  const watch = () => createFcpWatch({ store: w.d.store, dataDir: w.o.dataDir, list });
  watch().set({ project: 'harbour' });
  w.backup();
  assert.equal(watch().tick().length, 1, 'read once');
  assert.equal(watch().tick().length, 0, 'and not again');
  await w.putBack();
  await w.start();
  assert.equal(watch().tick().length, 1, 'the log has no read of it any more');
  assert.equal(watch().tick().length, 0);
  assert.equal(readWatches(w.o.dataDir).length, 1);
});

test('a chat whose key works again after a restore is not shown as refused', async (t) => {
  const w = await made(t, 'chats');
  const on = await w.owner('connect', { project: 'harbour', title: 'made up' });
  const lane = on.connect.lane;
  const of = async () => (await w.ok(boardGet(w.d, '/api/board/chats?project=harbour'))).chats.find((c) => c.lane === lane);
  w.backup();
  await w.d.stop();
  const file = path.join(w.o.dataDir, 'chats.json');
  fs.writeFileSync(file, JSON.stringify({ v: 1, unknown: { times: 0, last: null }, chats: { [lane]: { heard: null, refused: { times: 3, first: new Date().toISOString(), last: new Date().toISOString() } } } }), { mode: 0o600 });
  await w.start();
  w.d.store.createProject(DAEMON, { id: 'late', title: 'Made up' });
  assert.equal((await of()).refused.times, 3);
  await w.putBack();
  await w.start();
  const now = await of();
  assert.deepEqual([now.live, now.refused], [true, null]);
});
