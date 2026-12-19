// What must never be taken for a lost key or an empty place: a log.key that is there and cannot be read,
// a key folder whose name was mistyped, newest events whose database was moved away, a data folder that
// is away, and a backup of another log. Nothing is written over, and what is said names the file and the
// step. Key roots and data are made up and in the system temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { lostKey } from '../src/new-chain.mjs';
import { restore } from '../src/restore.mjs';
import { runDoctor } from '../src/doctor.mjs';
import { defaultKeyDir, takeKeys } from '../src/key-folder.mjs';

let n = 0;
function place(tag) {
  const dir = tempDir(`kept-${tag}`);
  const root = path.join(dir, 'library', 'cut0');
  const at = (...p) => path.join(dir, ...p);
  const start = (data, more = {}) => startTestDaemon('kept', { dataDir: at(data), keyDir: undefined, keysRoot: root, ...more });
  const run = async (data, { add = 0, then = () => null, ...more } = {}) => {
    const d = await start(data, more);
    try {
      for (let i = 0; i < add; i++) d.store.createProject(DAEMON, { id: `p${++n}`, title: 'Made up' });
      return { ...d.store.head(), then: await then(d) };
    } finally { await d.stop(); }
  };
  const lost = (data, more = {}) => lostKey({ dataDir: at(data), root, ...more });
  const back = (data, backup, more = {}) => restore({ dataDir: at(data), backup, root, ...more });
  const ask = async (data, id, more = {}) => (await runDoctor({ dataDir: at(data), port: 1, only: 'start', claudeProjects: at('chats'), agentsDir: at('agents'), ...more }, { parts: { defaultKeyDir: (d) => defaultKeyDir(d, root), keysRoot: () => root } })).checks.find((c) => c.id === id);
  return { dir, root, at, start, run, lost, back, ask, own: (data) => defaultKeyDir(at(data), root), db: (data) => at(data, 'cut0.db') };
}
const said = (r) => r.lines.join('\n');
const message = async (p) => { try { const d = await p; await d.stop(); } catch (e) { return e.message; } return assert.fail('it started'); };
const headOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'head.json'), 'utf8'));
// A closed key is compared by what the file is, and by its bytes once it is open again.
const bytesOf = (file) => { const { mode } = fs.statSync(file); fs.chmodSync(file, 0o600); try { return fs.readFileSync(file); } finally { fs.chmodSync(file, mode); } };

test('a log key that is there and closed: each command names the file and the chmod, and it is never written over', async () => {
  const w = place('closed');
  const end = await w.run('one', { add: 3 });
  const file = path.join(w.own('one'), 'log.key');
  const was = fs.readFileSync(file);
  fs.chmodSync(file, 0o000);
  const step = new RegExp(`the log key ${file} is there and cannot be read: its permissions are closed\\. To open it: chmod 600 ${file}\\. Then run this again`);
  assert.match(await message(w.start('one')), step);
  assert.match(await message(w.start('one', { acceptLog: true })), step);
  assert.match(said(await w.lost('one')), step);
  const go = await w.lost('one', { start: true });
  assert.deepEqual([go.code, step.test(said(go))], [2, true], said(go));
  assert.ok(bytesOf(file).equals(was), 'the key is as it was');
  assert.equal(headOf(w.own('one')).id, end.id);
  const row = await w.ask('one', 'keys', { keyDir: w.own('one') });
  assert.deepEqual([row.state, row.fix], ['missing', `chmod 600 ${file}`]);
  fs.chmodSync(file, 0o600);
  assert.equal((await w.run('one')).id, end.id, 'the one step was enough');
});

test('a closed key in another key folder, or one that is a link to nothing, is said too, and is not taken for a lost one', async () => {
  const w = place('other');
  const end = await w.run('one', { add: 3 });
  fs.renameSync(w.at('one'), w.at('two'));
  const file = path.join(w.own('one'), 'log.key');
  fs.chmodSync(file, 0o000);
  for (const line of [await message(w.start('two')), said(await w.lost('two')), said(await w.lost('two', { start: true }))]) assert.match(line, new RegExp(`${file} is there and cannot be read.*chmod 600 ${file}`));
  assert.equal(fs.existsSync(w.own('two')), false, 'no new key was made');
  fs.chmodSync(file, 0o600);
  assert.equal((await w.run('two')).id, end.id);
  const key = path.join(w.own('two'), 'log.key');
  fs.renameSync(key, w.at('kept key'));
  fs.symlinkSync(w.at('a disk that is away', 'log.key'), key);
  for (const line of [await message(w.start('two')), said(await w.lost('two', { start: true }))]) assert.match(line, /is a link to a file that is not there\. Connect the disk it is on/);
  assert.equal(fs.lstatSync(key).isSymbolicLink(), true);
  // Whatever calls it, the copying of keys never writes over one.
  assert.throws(() => takeKeys(w.own('one'), w.own('two')), /there is a log key in .* already, and cut0 never writes over one/);
  assert.equal(fs.lstatSync(key).isSymbolicLink(), true);
});

test('a mistyped --keys: the folder is said not to be there, no new chain is begun for it, and the right one is named', async () => {
  const w = place('mistyped');
  const keys = w.at('my keys');
  const end = await w.run('one', { add: 3, keyDir: keys });
  const wrong = w.at('my kyes');
  const no = await message(w.start('one', { keyDir: wrong }));
  for (const part of [`There is no folder ${wrong}: see that its name is right.`, `This data folder was last used with the key folder ${keys}.`]) assert.ok(no.includes(part), `${part}\n${no}`);
  for (const start of [false, true]) {
    const r = await w.lost('one', { given: wrong, start });
    assert.equal(r.code, 2);
    assert.ok(said(r).includes(`There is no key folder at ${wrong}: see that its name is right. Nothing was changed.`) && said(r).includes(keys), said(r));
  }
  assert.equal(fs.existsSync(wrong), false);
  assert.ok(said(await w.lost('one')).includes(`This data folder was last used with the key folder ${keys}.`));
  assert.equal((await w.run('one', { keyDir: keys })).id, end.id);

  // Begun all the same, with the key in a folder that is there: the right key is not called wrong.
  const second = w.at('second');
  fs.mkdirSync(second);
  assert.equal((await w.lost('one', { given: second, start: true })).code, 0);
  const at = end.id + 1;
  const turned = await message(w.start('one', { keyDir: keys }));
  assert.match(turned, new RegExp(`a new chain was begun in the event log in .* at event ${at} \\(.*\\), with a key that is not in ${keys}`));
  assert.doesNotMatch(turned, /changed outside/);
  const look = await w.lost('one', { given: keys });
  assert.deepEqual([look.code, new RegExp(`A new chain was begun in this log at event ${at} .* with a key that is not in ${keys}`).test(said(look))], [2, true], said(look));
  // That start notes the log's format after the new chain (log-format.mjs).
  assert.equal((await w.run('one', { keyDir: second })).id, at + 1);
  // A log that was changed after it is still called changed.
  assert.match(await message(w.start('one', { keyDir: keys })), new RegExp(`This data folder was last used with the key folder ${second}`));
});

test('the newest events of a database that was moved away: no empty log is begun over them, with --new and --accept-log too', async () => {
  const w = place('side');
  await w.run('one', { add: 2 });
  // As a cut0 that was killed leaves it: the newest events are in cut0.db-wal.
  const d = await w.start('one');
  for (let i = 0; i < 4; i++) d.store.createProject(DAEMON, { id: `late-${i}`, title: 'Made up' });
  const saved = w.at('as it was');
  fs.mkdirSync(saved);
  for (const f of ['cut0.db', 'cut0.db-wal', 'cut0.db-shm']) fs.copyFileSync(w.at('one', f), path.join(saved, f));
  const end = d.store.head();
  await d.stop();
  for (const f of ['cut0.db-wal', 'cut0.db-shm']) fs.copyFileSync(path.join(saved, f), w.at('one', f));
  fs.rmSync(w.db('one'));
  const wal = fs.readFileSync(`${w.db('one')}-wal`);
  const keys = fs.readdirSync(w.root);
  for (const more of [{}, { newLog: true }, { acceptLog: true }, { newLog: true, acceptLog: true }]) {
    const no = await message(w.start('one', more));
    assert.match(no, /There is no cut0\.db in .*, but the newest events of one are still there, in cut0\.db-wal.*Put the cut0\.db they belong to back beside them\..*cut0\.mjs restore <backup> --data /, JSON.stringify(more));
  }
  const row = await w.ask('one', 'database');
  assert.deepEqual([row.state, /no cut0\.db in .* newest events/.test(row.line)], ['missing', true], row.line);
  assert.deepEqual([fs.readFileSync(`${w.db('one')}-wal`).equals(wal), fs.existsSync(w.db('one')), fs.readdirSync(w.root)], [true, false, keys]);
  // One a restore had set aside is named, and one move brings all of it back.
  const aside = `${w.db('one')}.replaced-20260102T030405Z`;
  fs.copyFileSync(path.join(saved, 'cut0.db'), aside);
  assert.ok((await message(w.start('one', { newLog: true }))).includes(`They belong to ${path.basename(aside)}, which a restore had set aside when it was cut off.`));
  fs.renameSync(aside, w.db('one'));
  assert.equal((await w.run('one')).id, end.id);
});

test('--accept-log with the data folder away begins no empty log, and the head that was kept stays', async () => {
  const w = place('away');
  const end = await w.run('one', { add: 3 });
  fs.renameSync(w.at('one'), w.at('moved'));
  for (let i = 0; i < 2; i++) assert.match(await message(w.start('one', { acceptLog: true })), new RegExp(`there is no event log in ${w.at('one')}, but the head kept in its key folder .* is event ${end.id}.*start once with --new`));
  assert.equal(fs.existsSync(w.at('one')), false);
  assert.equal(headOf(w.own('one')).id, end.id);
  fs.renameSync(w.at('moved'), w.at('one'));
  assert.equal((await w.run('one')).id, end.id);
});

test('a backup of another log with the database gone: said, and put in only with --replace', async () => {
  const w = place('film');
  const keysOf = (f) => ({ keyDir: w.at(`${f} keys`), backupDir: w.at('all backups') });
  const a = await w.run('a', { add: 3, ...keysOf('a'), then: (d) => d.backup() });
  const b = await w.run('b', { add: 2, ...keysOf('b'), then: (d) => d.backup() });
  const given = { given: w.at('b keys'), backupsDir: w.at('all backups') };
  fs.rmSync(w.db('b'));
  const list = await w.back('b', null, given);
  assert.match(list.lines.at(-1), new RegExp(`restore ${b.then.name} --data ${w.at('b')} --keys '${w.at('b keys')}' --backups '${w.at('all backups')}'$`));
  const no = await w.back('b', a.then.name, given);
  assert.deepEqual([no.code, fs.existsSync(w.db('b'))], [2, false]);
  assert.match(said(no), new RegExp(`^This backup is of another log than the one that was in ${w.at('b')}, which had ${b.id} events: .* Nothing was changed\\.`));
  assert.ok(said(no).includes(`restore ${a.then.name} --data ${w.at('b')} --keys '${w.at('b keys')}' --backups '${w.at('all backups')}' --replace`), said(no));
  const yes = await w.back('b', b.then.name, given);
  assert.equal(yes.code, 0, said(yes));
  assert.ok(said(yes).includes(`serve --data ${w.at('b')} --keys '${w.at('b keys')}' --backups '${w.at('all backups')}'`), said(yes));
  assert.equal((await w.run('b', keysOf('b'))).id, b.then.head);
  // With the usual key folder too, and then at the person's word.
  const c = await w.run('c', { add: 1 });
  fs.rmSync(w.db('c'));
  const file = path.join(w.at('all backups'), a.then.name);
  assert.equal((await w.back('c', file)).code, 2);
  fs.cpSync(w.at('a keys'), path.join(w.root, 'a'), { recursive: true });
  const all = await w.back('c', file, { replace: true });
  assert.equal(all.code, 0, said(all));
  assert.equal(headOf(w.own('c')).id, c.id, 'the key folder of the log that was here is kept');
  // The lead token is not in a backup, so the first start here makes one: two events.
  assert.equal((await w.run('c')).id, a.then.head + 2);
});

test('a missing head and a copy that went on by itself are said for what they are, with the step', async () => {
  const w = place('words');
  await w.run('one', { add: 2 });
  fs.cpSync(w.at('one'), w.at('copy'), { recursive: true });
  const end = await w.run('one', { add: 1 });
  const head = path.join(w.own('one'), 'head.json');
  fs.renameSync(head, `${head}.away`);
  assert.match(await message(w.start('one')), /the log head kept in the key folder is missing/);
  const gone = said(await w.lost('one'));
  assert.match(gone, new RegExp(`^The key of this log is not lost: .* head\\.json, which cut0 keeps beside it, is missing`));
  assert.match(gone, /start once so: node bin\/cut0\.mjs serve --data .* --accept-log$/);
  fs.renameSync(`${head}.away`, head);
  await w.run('copy', { add: 4 });
  fs.renameSync(w.at('one'), w.at('old one'));
  fs.renameSync(w.at('copy'), w.at('one'));
  const other = said(await w.lost('one'));
  assert.match(other, /They are not the ones that cut0 last wrote here: this is a copy of the log that went on by itself\./);
  assert.doesNotMatch(other, /cut off/);
  assert.ok(end.id > 0);
});
