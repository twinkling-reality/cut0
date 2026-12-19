// The key folder is found again after the data folder, the clone or both were moved: two starts in
// each new place, a changed log refused in each, and what is said when a key is not to be found.
// Every key root is a made-up folder in the system temp folder, never the owner's Library.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync, spawn } from 'node:child_process';
import { startTestDaemon, request, waitFor, ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { runDoctor } from '../src/doctor.mjs';
import { lostKey } from '../src/new-chain.mjs';
import { restore } from '../src/restore.mjs';
import { CLONE, defaultKeyDir, findKeyFolder, keyDirOf, keyFolders, readKey, readRecord } from '../src/key-folder.mjs';

let n = 0;
// A place with a key root of its own, and daemons started in it.
function place(tag) {
  const dir = tempDir(`keys-${tag}`);
  const root = path.join(dir, 'library', 'cut0');
  const at = (...p) => path.join(dir, ...p);
  const start = (data, more = {}) => startTestDaemon('keys', { dataDir: at(data), keyDir: undefined, keysRoot: root, ...more });
  // Start, look, add `add` projects (one event each), stop. Gives the log's end.
  const run = async (data, { add = 0, look = () => {}, ...more } = {}) => {
    const d = await start(data, more);
    try {
      await look(d);
      for (let i = 0; i < add; i++) d.store.createProject(DAEMON, { id: `p${++n}`, title: 'Made up' });
      return d.store.head();
    } finally { await d.stop(); }
  };
  return { dir, root, at, start, run, own: (data) => defaultKeyDir(at(data), root) };
}
const head = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'head.json'), 'utf8'));
const treeOf = (dir) => (fs.existsSync(dir) ? Object.fromEntries(fs.readdirSync(dir, { recursive: true }).sort().filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => [f, crypto.hash('sha256', fs.readFileSync(path.join(dir, f)), 'hex')])) : null);
const openRaw = (file, fn) => {
  const db = new DatabaseSync(file);
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER ${t.name}`);
  try { return fn(db); } finally { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close(); }
};
const change = (data) => openRaw(path.join(data, 'cut0.db'), (db) => db.exec("UPDATE events SET payload = payload || ' ' WHERE id = 2"));
const cutTo = (data, id) => openRaw(path.join(data, 'cut0.db'), (db) => db.exec(`DELETE FROM events WHERE id > ${id}`));
const message = async (p) => { try { const d = await p; await d.stop(); } catch (e) { return e.message; } return assert.fail('it started'); };

test('a moved data folder finds its own key folder: two starts there, the second one fast, and the old folder left as it was', async () => {
  const w = place('moved');
  const first = await w.run('one', { add: 3 });
  fs.writeFileSync(path.join(w.own('one'), 'fireworks.key'), 'a made-up model key\n', { mode: 0o600 });
  const before = treeOf(w.own('one'));
  fs.renameSync(w.at('one'), w.at('two'));
  const second = await w.run('two', { add: 2, look: (d) => { assert.equal(d.chain.ok, true); assert.equal(d.store.fastPath, false, 'the first start in a new place reads the whole log'); assert.equal(d.keyDir, w.own('two')); } });
  assert.equal(second.id, first.id + 2);
  await w.run('two', { look: (d) => { assert.equal(d.store.fastPath, true); assert.equal(d.views.changed.length, 0); } });
  assert.deepEqual(treeOf(w.own('one')), before, 'nothing in the old key folder was changed');
  assert.ok(readKey(w.own('two')).equals(readKey(w.own('one'))));
  assert.equal(fs.readFileSync(path.join(w.own('two'), 'fireworks.key'), 'utf8'), 'a made-up model key\n');
  for (const f of ['log.key', 'head.json', 'fireworks.key', 'data-folder.json']) assert.equal(fs.statSync(path.join(w.own('two'), f)).mode & 0o777, 0o600, f);
  assert.deepEqual([readRecord(w.own('two')).data, readRecord(w.own('two')).clone, readRecord(w.own('two')).moved], [w.at('two'), CLONE, true]);
  // Never in the data folder: not the key, not its folder's name.
  const key = fs.readFileSync(path.join(w.own('two'), 'log.key'), 'utf8').trim();
  const files = execFileSync('/usr/bin/find', [w.at('two'), '-type', 'f'], { encoding: 'utf8' }).trim().split('\n');
  for (const f of files) assert.ok(!fs.readFileSync(f).includes(key), f);
});

test('a key folder made by an earlier cut0, with no word of where its data folder was, is found too', async () => {
  const w = place('earlier');
  const first = await w.run('one', { add: 2 });
  fs.rmSync(path.join(w.own('one'), 'data-folder.json'));
  await w.run('one', { look: (d) => assert.equal(d.store.fastPath, true, 'and in its own place it starts as it did') });
  fs.rmSync(path.join(w.own('one'), 'data-folder.json'));
  fs.renameSync(w.at('one'), w.at('deep folder, with "signs"'));
  for (let i = 0; i < 2; i++) assert.equal((await w.run('deep folder, with "signs"')).id, first.id);
});

test('a changed log is refused in its new place, at every start, whichever way it was changed', async () => {
  for (const [how, want] of [[(d) => change(d), /does not match its chain at event 2/], [(d) => cutTo(d, 4), /events were cut off the end/]]) {
    const w = place('tampered');
    await w.run('one', { add: 4 });
    fs.renameSync(w.at('one'), w.at('two'));
    how(w.at('two'));
    const bytes = fs.readFileSync(w.at('two', 'cut0.db'));
    for (let i = 0; i < 2; i++) assert.match(await message(w.start('two')), want);
    openRaw(w.at('two', 'cut0.db'), (db) => assert.ok(db.prepare('SELECT count(*) AS n FROM events').get().n > 0));
    assert.ok(bytes.length > 0);
  }
});

test('away and back again: the log goes on, and one cut back to where it was before the trip is refused', async () => {
  const w = place('back');
  await w.run('one', { add: 2 });
  fs.cpSync(w.at('one'), w.at('kept'), { recursive: true });
  fs.renameSync(w.at('one'), w.at('two'));
  const there = await w.run('two', { add: 3 });
  fs.renameSync(w.at('two'), w.at('one'));
  for (let i = 0; i < 2; i++) assert.equal((await w.run('one')).id, there.id);
  // The very database from before the trip: its key folder here knew no later head once.
  fs.renameSync(w.at('one'), w.at('three'));
  const later = await w.run('three', { add: 1 });
  assert.equal(later.id, there.id + 1);
  fs.renameSync(w.at('three'), w.at('gone'));
  fs.renameSync(w.at('kept'), w.at('one'));
  assert.match(await message(w.start('one')), /events were cut off the end/);
  // The owner's word for it holds for the starts after it, too.
  for (const more of [{ acceptLog: true }, {}, {}]) await w.run('one', more);
});

test('cut back to exactly where it was before the trip, with the old key folder in step: the later head is still found', async () => {
  const w = place('exact');
  await w.run('one', { add: 2 });
  fs.cpSync(w.at('one'), w.at('kept'), { recursive: true });
  fs.renameSync(w.at('one'), w.at('two'));
  const there = await w.run('two', { add: 3 });
  fs.renameSync(w.at('two'), w.at('elsewhere'));
  fs.renameSync(w.at('kept'), w.at('one'));
  const said = await message(w.start('one'));
  assert.match(said, /events were cut off the end/);
  assert.ok(said.includes(w.own('two')) && said.includes(`event ${there.id}`), said);
  await w.run('one', { acceptLog: true });
  await w.run('one', { look: (d) => assert.equal(d.store.fastPath, true) });
});

test('a copy with the original still there: each goes on by itself, and neither stands in the other\'s way', async () => {
  const w = place('copy');
  await w.run('one', { add: 2 });
  fs.cpSync(w.at('one'), w.at('copy'), { recursive: true });
  const copy = await w.run('copy', { add: 5 });
  const one = await w.run('one', { add: 1 });
  assert.ok(copy.id > one.id);
  await w.run('copy');
  // A copy tried and thrown away never stops the original from starting, nor the other way round.
  fs.rmSync(w.at('copy'), { recursive: true });
  for (let i = 0; i < 2; i++) await w.run('one', { add: 1 });
  // A copy taken before the original went on.
  fs.cpSync(w.at('one'), w.at('older'), { recursive: true });
  const went = await w.run('one', { add: 4 });
  const older = await w.run('older');
  assert.ok(older.id < went.id);
  await w.run('older');
  fs.rmSync(w.at('one'), { recursive: true });
  for (let i = 0; i < 2; i++) await w.run('older', { add: 1 });
});

test('one key folder named for a data folder and for its copy, one after the other: the second is refused, says which one it is of, and what it names works', async () => {
  // keys: a key folder anywhere, and one in the key root.
  for (const keys of ['mine', 'library/cut0/mine']) {
    const w = place('shared');
    const keyDir = w.at(keys);
    const lost = (data, more) => lostKey({ dataDir: w.at(data), root: w.root, ...more });
    await w.run('one', { keyDir, add: 2 });
    const backup = await w.run('one', { keyDir, look: (d) => { w.backup = d.backup().name; } });
    fs.cpSync(w.at('one'), w.at('copy'), { recursive: true });
    const kept = treeOf(keyDir);
    const bytes = fs.readFileSync(w.at('copy', 'cut0.db'));
    const inRoot = keys !== 'mine';
    const way = inRoot ? `start it without --keys, and it gets a key folder of its own: node bin/cut0.mjs serve --data ${w.at('copy')}.` : `give it a key of its own: node bin/cut0.mjs lost-key --data ${w.at('copy')} --start-new-chain.`;
    const names = [`the one of the data folder ${w.at('one')}, which is still there`, `If ${w.at('copy')} is the copy, ${way}`, `If ${w.at('one')} is only left over from a move, move it away`];
    const same = (said) => { for (const part of names) assert.ok(said.includes(part), `${part}\n${said}`); assert.deepEqual(treeOf(keyDir), kept, 'the key folder is as it was'); assert.deepEqual(fs.readFileSync(w.at('copy', 'cut0.db')), bytes); };
    for (const more of [{}, { acceptLog: true }]) same(await message(w.start('copy', { keyDir, ...more })));
    for (const start of [false, true]) {
      const r = await lost('copy', { given: keyDir, start });
      assert.equal(r.code, 2);
      same(r.lines.join('\n'));
    }
    const put = await restore({ dataDir: w.at('copy'), given: keyDir, backup: w.backup, root: w.root, replace: true });
    assert.equal(put.code, 2);
    assert.match(put.lines.join('\n'), new RegExp(`the one of the data folder ${w.at('one')}, .*Nothing was changed\\..*restore .* --data ${w.at('one')} .*run this again without --keys`, 's'));
    const asked = await runDoctor({ dataDir: w.at('copy'), keyDir, port: await freePort(), only: 'start', claudeProjects: w.at('chats'), agentsDir: w.at('agents') }, { parts: { defaultKeyDir: (d) => defaultKeyDir(d, w.root) } });
    const check = asked.checks.find((c) => c.id === 'keys');
    same(`${check.line} ${check.fix}`);

    // Started with no key folder named: in the key root it is found, and copied; elsewhere the one it
    // was last used with is not given as advice, since it is the other one's.
    if (!inRoot) {
      const said = await message(w.start('copy'));
      for (const part of [`looks like a copy of the data folder ${w.at('one')}`, 'Do not start this one with that folder', way]) assert.ok(said.includes(part), `${part}\n${said}`);
      assert.doesNotMatch(said, /If you have its key folder|If you know it as yours/);
      const told = (await lost('copy')).lines.join('\n');
      assert.ok(told.includes('looks like a copy') && told.includes('for the copy alone') && !told.includes('name it with --keys <folder>'), told);
      assert.equal((await lost('copy', { start: true })).code, 0);
    }
    const copy = await w.run('copy', { add: 3 });
    assert.equal((await w.run('copy')).id, copy.id);
    assert.equal(readRecord(w.own('copy')).data, w.at('copy'));
    // The first one goes on with its own.
    const one = await w.run('one', { keyDir, add: 1 });
    assert.deepEqual([one.id, head(keyDir).id, head(w.own('copy')).id], [backup.id + 1, backup.id + 1, copy.id]);

    // Moved by copying, with the old one put away: the key folder goes along.
    fs.cpSync(w.at('one'), w.at('moved'), { recursive: true });
    assert.match(await message(w.start('moved', { keyDir })), /only left over from a move/);
    fs.renameSync(w.at('one'), w.at('one old'));
    for (let i = 0; i < 2; i++) await w.run('moved', { keyDir, add: 1 });
    // Put back beside it, the old one is now the second.
    assert.match(await message(w.start('one old', { keyDir })), new RegExp(`the one of the data folder ${w.at('moved')}, which is still there`));
    // The other one got a key of its own: this one may have the key folder.
    if (!inRoot) {
      assert.equal((await lost('moved', { start: true })).code, 0);
      assert.match(await message(w.start('one old', { keyDir })), /events were cut off the end/);
      await w.run('one old', { keyDir, acceptLog: true });
    }
  }
});

test('a copy put where another log was: an empty folder named for it gets the key, and the first one keeps its own', async () => {
  const w = place('swapped-copy');
  await w.run('one', { add: 1 });
  await w.run('two', { add: 4 });
  fs.renameSync(w.at('one'), w.at('old'));
  fs.cpSync(w.at('two'), w.at('one'), { recursive: true });
  const kept = treeOf(w.own('two'));
  const said = await message(w.start('one'));
  assert.match(said, /belongs to another log that was here/);
  assert.ok(said.includes(`The data folder ${w.at('two')} uses that one and is still there, so this is a copy`) && said.includes('--keys <empty folder>'), said);
  assert.doesNotMatch(said, new RegExp(`--keys ${w.own('two')}`));
  assert.match(await message(w.start('one', { keyDir: w.own('two') })), /Two data folders never share a key folder/);
  assert.match(await message(w.start('one', { keyDir: w.at('not there') })), /start without --keys\.$/);
  fs.mkdirSync(w.at('its own'));
  for (let i = 0; i < 2; i++) await w.run('one', { keyDir: w.at('its own'), add: 1 });
  assert.deepEqual(treeOf(w.own('two')), kept);
  await w.run('two');
  await w.run('old');
});

test('a cut-back copy left where the data folder was does not pass a cut-back log for an older copy', async () => {
  const w = place('decoy');
  await w.run('one', { add: 4 });
  fs.renameSync(w.at('one'), w.at('two'));
  cutTo(w.at('two'), 4);
  fs.cpSync(w.at('two'), w.at('one'), { recursive: true });
  for (const at of ['two', 'one', 'two']) assert.match(await message(w.start(at)), /events were cut off the end/);
});

test('no key to be found: refused before anything is made, naming the folder looked in and the commands', async () => {
  const w = place('lost');
  await w.run('one', { add: 1 });
  fs.rmSync(w.own('one'), { recursive: true });
  const bytes = fs.readFileSync(w.at('one', 'cut0.db'));
  for (const more of [{}, { acceptLog: true }, {}]) {
    const said = await message(w.start('one', more));
    assert.match(said, /^cut0 will not start: the event log in .* was chained with a key that is not in/);
    for (const part of [w.at('one'), w.own('one'), w.root, `node bin/cut0.mjs serve --data ${w.at('one')} --keys`, `node bin/cut0.mjs lost-key --data ${w.at('one')}`]) assert.ok(said.includes(part), `${part}\n${said}`);
    assert.equal(fs.existsSync(w.own('one')), false, 'no empty key folder is made');
    assert.deepEqual(fs.readFileSync(w.at('one', 'cut0.db')), bytes);
  }
});

test('the key folder put into the key root under any name is found, and one named with --keys once is remembered', async () => {
  const w = place('brought');
  const first = await w.run('one', { add: 1 });
  fs.renameSync(w.own('one'), path.join(w.root, 'from the old Mac'));
  for (let i = 0; i < 2; i++) assert.equal((await w.run('one')).id, first.id);
  const v = place('named');
  await v.run('one', { add: 1 });
  fs.renameSync(v.own('one'), path.join(v.root, 'mine'));
  await v.run('one', { keyDir: path.join(v.root, 'mine'), add: 1 });
  await v.run('one', { look: (d) => assert.equal(d.keyDir, path.join(v.root, 'mine')) });
  assert.equal(fs.existsSync(v.own('one')), false);
  assert.equal(keyDirOf(v.at('one'), { root: v.root }), path.join(v.root, 'mine'));
});

test('another log in this place: refused with both key folders named, and the one command given is enough', async () => {
  const w = place('swap');
  await w.run('one', { add: 1 });
  await w.run('two', { add: 4 });
  fs.renameSync(w.at('one'), w.at('old'));
  fs.renameSync(w.at('two'), w.at('one'));
  const said = await message(w.start('one'));
  assert.match(said, /belongs to another log/);
  assert.ok(said.includes(w.own('one')) && said.includes(`--keys ${w.own('two')}`), said);
  assert.match(await message(w.start('one', { acceptLog: true })), /belongs to another log/);
  await w.run('one', { keyDir: w.own('two') });
  for (let i = 0; i < 2; i++) await w.run('one', { look: (d) => assert.equal(d.keyDir, w.own('two')) });
  await w.run('old');
});

test('the data folder taken away: no empty log is begun in its place without --new, and the moved one still starts', async () => {
  const w = place('away');
  const first = await w.run('one', { add: 2 });
  fs.renameSync(w.at('one'), w.at('two'));
  const said = await message(w.start('one'));
  assert.match(said, /there is no event log in .*events were cut off the end/s);
  assert.ok(!fs.existsSync(w.at('one')), 'nothing was made');
  const fresh = await w.run('one', { newLog: true, look: (d) => assert.equal(d.keyDir, `${w.own('one')}-2`) });
  assert.ok(fresh.id > 0);
  await w.run('one', { look: (d) => assert.equal(d.keyDir, `${w.own('one')}-2`) });
  assert.equal(head(w.own('one')).id, first.id, 'the head of the moved log is as it was');
  for (let i = 0; i < 2; i++) assert.equal((await w.run('two')).id, first.id);
});

test('a key file or a word for one inside the data folder is never believed', () => {
  const w = place('planted');
  fs.mkdirSync(w.at('one'), { recursive: true });
  const key = crypto.randomBytes(32);
  fs.writeFileSync(w.at('one', 'log.key'), `${key.toString('hex')}\n`, { mode: 0o600 });
  fs.writeFileSync(w.at('one', 'data-folder.json'), JSON.stringify({ v: 1, data: w.at('one'), keys: w.at('one'), time: '2026-01-01T00:00:00.000Z' }));
  const r = findKeyFolder({ dataDir: w.at('one'), root: w.root });
  assert.equal(r.dir, w.own('one'));
  assert.equal(r.from, null);
  // A link to another folder in the key root is not followed, nor is a key others could write.
  fs.mkdirSync(w.root, { recursive: true });
  fs.symlinkSync(w.at('one'), path.join(w.root, 'linked'));
  fs.mkdirSync(path.join(w.root, 'open'));
  fs.symlinkSync(w.at('one', 'log.key'), path.join(w.root, 'open', 'log.key'));
  assert.equal(readKey(path.join(w.root, 'open')), null);
  assert.equal(keyDirOf(w.at('one'), { root: w.root }), w.own('one'));
});

test('cut0 doctor says the same beforehand, and opens no key', async () => {
  const w = place('doctor');
  const ask = async (data, more = {}) => {
    const r = await runDoctor({ dataDir: w.at(data), port: await freePort(), only: 'start', ...more }, { parts: { defaultKeyDir: (d) => defaultKeyDir(d, w.root) } });
    return r.checks.find((c) => c.id === 'keys');
  };
  // Every key is another one while it is asked: an answer that had opened one would be another.
  const closed = async (fn) => {
    const keys = fs.readdirSync(w.root).map((f) => path.join(w.root, f, 'log.key')).filter((f) => fs.existsSync(f)).map((f) => [f, fs.readFileSync(f)]);
    for (const [f] of keys) fs.writeFileSync(f, '0'.repeat(64));
    try { return await fn(); } finally { for (const [f, was] of keys) fs.writeFileSync(f, was); }
  };
  await w.run('one', { add: 2 });
  assert.equal((await closed(() => ask('one'))).state, 'ready');
  fs.cpSync(w.at('one'), w.at('kept'), { recursive: true });
  fs.renameSync(w.at('one'), w.at('two'));
  const moved = await closed(() => ask('two'));
  assert.equal(moved.state, 'ready');
  assert.ok(moved.line.includes(w.own('one')) && moved.line.includes('was moved or copied'), moved.line);
  const away = await closed(() => ask('one'));
  assert.equal(away.state, 'missing');
  assert.match(away.line, /was moved or taken away/);
  assert.match(away.fix, /--new/);
  await w.run('two', { add: 1 });
  fs.rmSync(w.at('two', 'cut0.db'));
  fs.copyFileSync(w.at('kept', 'cut0.db'), w.at('two', 'cut0.db'));
  const cut = await closed(() => ask('two'));
  assert.equal(cut.state, 'missing');
  assert.match(cut.line, /events were cut off its end, or an older backup was put in its place by hand/);
  await w.run('three', { add: 1 });
  fs.renameSync(w.at('three'), w.at('third'));
  fs.renameSync(w.at('kept'), w.at('three'));
  const other = await closed(() => ask('three'));
  assert.match(other.line, /keeps the key of another log/);
  // The clone moved and its data did not: the clone's own place is empty.
  const file = path.join(w.own('third'), 'data-folder.json');
  await w.run('third');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), clone: w.at('gone', 'cut0') }));
  const asked = await closed(() => ask('new place', { usualData: w.at('new place') }));
  assert.equal(asked.state, 'missing');
  assert.ok(asked.fix.includes(`--data ${w.at('third')}`), asked.fix);
  assert.equal((await closed(() => ask('new place'))).state, 'ready');
  fs.rmSync(w.root, { recursive: true });
  const lost = await ask('third');
  assert.equal(lost.state, 'missing');
  assert.ok(lost.fix.includes(`node bin/cut0.mjs lost-key --data ${w.at('third')}`), lost.fix);
});

// ---------- the command, from a clone that moves ----------

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
function clone(to) {
  fs.mkdirSync(to, { recursive: true });
  for (const f of ['bin', 'src', 'native', 'skills', 'package.json']) fs.cpSync(path.join(ROOT, f), path.join(to, f), { recursive: true });
}
// Start `cut0 serve` from a clone with a made-up home folder; resolves with what it said, and what
// it answers as, after it was stopped again.
async function serve(from, home, args = []) {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(from, 'bin', 'cut0.mjs'), 'serve', '--port', String(port), ...args], { env: { HOME: home, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? '/tmp' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  child.stdout.on('data', (b) => { said += b; });
  child.stderr.on('data', (b) => { said += b; });
  const ended = new Promise((resolve) => { child.on('exit', (code) => resolve(code)); });
  let up = false;
  try {
    await Promise.race([ended, waitFor(async () => { up = await request(`http://127.0.0.1:${port}/`).then((r) => r.status > 0, () => false); return up; }, { timeoutMs: 20000 })]);
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await ended;
  }
  return { up, said };
}

test('the command: the clone moves, the data folder moves, both move, twice started each time', async () => {
  const dir = tempDir('keys-clone');
  const at = (...p) => path.join(dir, ...p);
  const root = at('home', 'Library', 'Application Support', 'cut0');
  fs.mkdirSync(at('home'));
  clone(at('a', 'cut0'));
  const twice = async (from, args) => { for (let i = 0; i < 2; i++) { const r = await serve(from, at('home'), args); assert.equal(r.up, true, r.said); } };
  await twice(at('a', 'cut0'));
  assert.ok(fs.existsSync(path.join(defaultKeyDir(at('a', 'cut0-data'), root), 'log.key')));
  // Both move together.
  fs.renameSync(at('a'), at('b'));
  await twice(at('b', 'cut0'));
  // The clone alone: its own place for data is empty now, so it asks; the data folder named, it starts.
  fs.mkdirSync(at('c'));
  fs.renameSync(at('b', 'cut0'), at('c', 'cut0'));
  const asked = await serve(at('c', 'cut0'), at('home'));
  assert.equal(asked.up, false);
  assert.match(asked.said, /cut0 will not start: there is no event log in/);
  assert.ok(asked.said.includes(`node bin/cut0.mjs serve --data ${at('b', 'cut0-data')}`), asked.said);
  assert.equal(fs.existsSync(at('c', 'cut0-data')), false, 'no empty data folder was made');
  await twice(at('c', 'cut0'), ['--data', at('b', 'cut0-data')]);
  // The data folder alone.
  fs.renameSync(at('b', 'cut0-data'), at('my data'));
  await twice(at('c', 'cut0'), ['--data', at('my data')]);
  // A changed log, after all these moves.
  change(at('my data'));
  for (let i = 0; i < 2; i++) {
    const r = await serve(at('c', 'cut0'), at('home'), ['--data', at('my data')]);
    assert.equal(r.up, false);
    assert.match(r.said, /does not match its chain at event 2/);
  }
});

test('a data folder named in another letter case, or with its accent written the other way, keeps its one key folder', async (t) => {
  const w = place('letters');
  const name = 'Caf\u00e9 Data';
  const first = await w.run(name, { add: 2 });
  if (!fs.existsSync(w.at(name.toUpperCase()))) { t.skip('this disk tells letter case apart'); return; }
  const said = [];
  for (const other of [name.toUpperCase(), name.normalize('NFD'), name.toLowerCase(), name]) {
    const end = await w.run(other, { quiet: false, log: (l) => said.push(l), look: (d) => assert.equal(d.store.fastPath, true, other) });
    assert.equal(end.id, first.id);
    assert.equal(keyDirOf(w.at(other), { root: w.root }), w.own(name), other);
  }
  assert.deepEqual(keyFolders(w.root).map((f) => f.name), [path.basename(w.own(name))]);
  assert.doesNotMatch(said.join('\n'), /a copy of it/);
  // One named so before its folder was there, and one an earlier cut0 noted in the letters typed.
  const file = path.join(w.own(name), 'data-folder.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), data: w.at(name.toUpperCase()) }));
  await w.run(name);
  assert.equal(keyFolders(w.root).length, 1);
});

test('a key folder named once is used from then on, also after the clock was ahead when another one was', async () => {
  const w = place('clock');
  await w.run('one', { add: 2 });
  await w.run('two', { add: 4 });
  // The log of two put in the place of one, whose key folder was last used with the clock years ahead.
  const file = path.join(w.own('one'), 'data-folder.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), time: '2039-05-06T07:08:09.123Z' }));
  fs.rmSync(w.at('one'), { recursive: true });
  fs.renameSync(w.at('two'), w.at('one'));
  assert.match(await message(w.start('one')), /start once with its key folder: .*cut0 remembers it/);
  const end = await w.run('one', { keyDir: w.own('two') });
  for (let i = 0; i < 2; i++) assert.equal((await w.run('one', { look: (d) => assert.equal(d.keyDir, w.own('two')) })).id, end.id);
});
