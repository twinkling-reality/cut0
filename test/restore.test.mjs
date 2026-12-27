// `cut0 restore`: what it checks, what it refuses, what it keeps, and that nothing is lost when a
// cut0 was killed in the middle of a write or the restore itself is stopped half way. Made-up logs
// and key roots in the system temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { execFile, spawn } from 'node:child_process';
import { startTestDaemon, ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { unpack } from '../src/packed.mjs';
import { restore } from '../src/restore.mjs';
import { lostKey } from '../src/new-chain.mjs';
import { defaultKeyDir } from '../src/key-folder.mjs';

let n = 0;
function place(tag) {
  const dir = tempDir(`restore-${tag}`);
  const root = path.join(dir, 'library', 'cut0');
  const at = (...p) => path.join(dir, ...p);
  const start = (data, more = {}) => startTestDaemon('restore', { dataDir: at(data), keyDir: undefined, keysRoot: root, ...more });
  const run = async (data, { add = 0, then = () => null, ...more } = {}) => {
    const d = await start(data, more);
    try {
      for (let i = 0; i < add; i++) d.store.createProject(DAEMON, { id: `p${++n}`, title: 'Made up' });
      return { ...d.store.head(), fast: d.store.fastPath, changed: d.views.changed, then: await then(d) };
    } finally { await d.stop(); }
  };
  const back = (data, backup, more = {}) => restore({ dataDir: at(data), backup, root, ...more });
  return { dir, root, at, start, run, back, own: (data) => defaultKeyDir(at(data), root), db: (data) => at(data, 'cut0.db') };
}
const last = (file) => { const db = new DatabaseSync(file, { readOnly: true }); try { return db.prepare('SELECT max(id) AS id FROM events').get().id; } finally { db.close(); } };
const aside = (data) => fs.readdirSync(data).filter((f) => f.startsWith('cut0.db.replaced-')).sort();
const said = (r) => r.lines.join('\n');
const message = async (p) => { try { const d = await p; await d.stop(); } catch (e) { return e.message; } return assert.fail('it started'); };
// A data folder with a backup of its first events and more after it.
async function withBackup(tag, more = 3) {
  const w = place(tag);
  const then = await w.run('data', { add: 2, then: (d) => d.backup() });
  const end = await w.run('data', { add: more });
  // As an earlier cut0 made it, unpacked: how a packed one goes back is in backup.test.mjs.
  const packed = w.at('data', 'backups', then.then.name);
  const file = packed.replace(/\.zst$/, '');
  await unpack(packed, file);
  fs.rmSync(packed);
  return { ...w, name: path.basename(file), saved: then.then.head, end, file };
}

test('a newer database: refused with what would be lost, and with --replace the old one is kept whole beside the new one', async () => {
  const w = await withBackup('newer');
  const bytes = fs.readFileSync(w.db('data'));
  const no = await w.back('data', w.name);
  assert.equal(no.code, 2);
  assert.ok(said(no).includes(`holds ${w.end.id - w.saved} events this backup does not`), said(no));
  assert.ok(said(no).includes(`node bin/cut0.mjs restore ${w.name} --data ${w.at('data')} --replace`), said(no));
  assert.deepEqual(fs.readFileSync(w.db('data')), bytes);
  assert.deepEqual(fs.readdirSync(w.at('data')).filter((f) => f.includes('restore')), [], 'its own copy is taken away');

  const yes = await w.back('data', w.name, { replace: true });
  assert.equal(yes.code, 0, said(yes));
  for (const part of ['proxies', 'posters', 'exports', 'key folder', 'lead token', 'is kept as', w.own('data')]) assert.ok(said(yes).includes(part), `${part}\n${said(yes)}`);
  assert.deepEqual(fs.readdirSync(w.at('data')).filter((f) => /^cut0\.db-/.test(f)), []);
  const [kept] = aside(w.at('data'));
  assert.deepEqual(fs.readFileSync(w.at('data', kept)), bytes, 'the database it replaced, byte for byte');
  assert.equal(fs.statSync(w.db('data')).mode & 0o777, 0o600);
  // Two ordinary starts: no --accept-log, and the second one fast.
  assert.deepEqual([(await w.run('data')).id, (await w.run('data')).fast], [w.saved, true]);
  // Cut off its end now, it is refused like any other.
  const db = new DatabaseSync(w.db('data'));
  db.exec('DROP TRIGGER events_no_delete');
  db.exec(`DELETE FROM events WHERE id = ${w.saved}; PRAGMA wal_checkpoint(TRUNCATE)`);
  db.close();
  assert.match(await message(w.start('data')), /events were cut off the end/);
  // And the one that was kept goes back the same way.
  const undo = await w.back('data', w.at('data', kept), { replace: true });
  assert.equal(undo.code, 0, said(undo));
  for (let i = 0; i < 2; i++) assert.equal((await w.run('data')).id, w.end.id);
});

test('an empty data folder, one that is not there, and an older database need no word', async () => {
  const w = await withBackup('empty');
  fs.mkdirSync(w.at('bare'));
  for (const to of ['bare', 'not yet']) {
    const r = await w.back(to, w.file);
    assert.equal(r.code, 0, said(r));
    assert.ok(said(r).includes(` and copied into ${w.own(to)}`), said(r));
    assert.match(said(r), /has no proxies or posters: copy them/);
    // The lead token is not in a backup, so the first start makes one: two events.
    for (let i = 0; i < 2; i++) assert.equal((await w.run(to)).id, w.saved + 2);
    assert.deepEqual(aside(w.at(to)), []);
  }
  const later = await w.run('data', { add: 1, then: (d) => d.backup() });
  const older = await w.back('not yet', w.at('data', 'backups', later.then.name));
  assert.equal(older.code, 2, 'it wrote events of its own since, so it went another way');
  assert.match(said(older), /went different ways/);
  await w.back('third', w.file);
  const on = await w.back('third', w.at('data', 'backups', later.then.name));
  assert.equal(on.code, 0, said(on));
  assert.equal(aside(w.at('third')).length, 1, 'the older database is kept too');
  assert.equal((await w.run('third')).id, later.then.head + 2);
  const same = await w.back('third', w.at('data', 'backups', later.then.name));
  assert.match(said(same), /holds 2 events this backup does not/);
  await w.back('third', w.at('data', 'backups', later.then.name), { replace: true });
  const none = await w.back('third', w.at('data', 'backups', later.then.name));
  assert.deepEqual([none.code, /already holds everything this backup does/.test(said(none))], [0, true]);
});

test('a database that is gone or damaged: the backup goes in, and what was there is kept', async () => {
  const w = await withBackup('damaged');
  fs.writeFileSync(w.db('data'), Buffer.concat([fs.readFileSync(w.db('data')).subarray(0, 4096 * 3), Buffer.alloc(9000, 7)]));
  const no = await w.back('data', w.name);
  assert.equal(no.code, 2, said(no));
  const yes = await w.back('data', w.name, { replace: true });
  assert.equal(yes.code, 0, said(yes));
  assert.equal((await w.run('data')).id, w.saved);
  fs.rmSync(w.db('data'));
  assert.match(await message(w.start('data')), /cut0\.mjs restore/);
  const gone = await w.back('data', w.name);
  assert.equal(gone.code, 0, said(gone));
  for (let i = 0; i < 2; i++) assert.equal((await w.run('data')).id, w.saved);
});

test('a backup that cannot be trusted or read is refused and nothing is changed', async () => {
  const w = await withBackup('bad');
  const bytes = fs.readFileSync(w.db('data'));
  const make = (name, fn) => { const f = w.at(name); fs.copyFileSync(w.file, f); fn(f); return f; };
  const changed = make('changed.db', (f) => { const db = new DatabaseSync(f); db.exec('DROP TRIGGER events_no_update'); db.exec("UPDATE events SET payload = payload || ' ' WHERE id = 3"); db.close(); });
  const first = make('first.db', (f) => { const db = new DatabaseSync(f); db.exec('DROP TRIGGER events_no_update'); db.exec("UPDATE events SET payload = payload || ' ' WHERE id = 1"); db.close(); });
  const torn = make('torn.db', (f) => { const fd = fs.openSync(f, 'r+'); fs.writeSync(fd, Buffer.alloc(4096 * 4, 9), 0, 4096 * 4, 4096 * 2); fs.closeSync(fd); });
  const text = make('text.db', (f) => fs.writeFileSync(f, 'not a database, only words '.repeat(400)));
  const other = make('other.db', (f) => { fs.rmSync(f); const db = new DatabaseSync(f); db.exec('CREATE TABLE things (id)'); db.close(); });
  const cases = [[changed, /changed outside cut0 \(event 3/], [first, /changed outside cut0 \(event 1/], [torn, /damaged|cannot be read/], [text, /cannot be read as a database/], [other, /not a cut0 database/], ['nothing-here', /There is no backup at/], [w.db('data'), /is the database itself/], [w.at('data', 'backups'), /is a folder/]];
  for (const [file, want] of cases) {
    for (const replace of [false, true]) {
      const r = await w.back('data', file, { replace });
      assert.equal(r.code, 2, file);
      assert.match(said(r), want, file);
    }
  }
  assert.deepEqual(fs.readFileSync(w.db('data')), bytes);
  assert.deepEqual([aside(w.at('data')), fs.readdirSync(w.at('data')).filter((f) => f.startsWith('.cut0'))], [[], []]);
  assert.equal((await w.run('data')).id, w.end.id);
});

test('another log, a key that is not here, and another log\'s key in this place', async () => {
  const w = await withBackup('others');
  await w.run('mine', { add: 1 });
  const no = await w.back('mine', w.file);
  assert.equal(no.code, 2);
  assert.match(said(no), /is another log than this backup/);
  const mine = fs.readFileSync(path.join(w.own('mine'), 'log.key'));
  const yes = await w.back('mine', w.file, { replace: true });
  assert.equal(yes.code, 0, said(yes));
  assert.deepEqual(fs.readFileSync(path.join(w.own('mine'), 'log.key')), mine, 'the other log\'s key is kept');
  for (let i = 0; i < 2; i++) assert.equal((await w.run('mine')).id, w.saved + 2);
  // A new Mac: the backup came, the key did not.
  const far = place('far');
  const bare = await far.back('data', w.file);
  assert.equal(bare.code, 0, said(bare));
  assert.match(said(bare), /Its key is not on this Mac/);
  assert.ok(said(bare).includes(far.root) && said(bare).includes('lost-key'), said(bare));
  assert.match(await message(far.start('data')), /chained with a key that is not in/);
  // Its key folder follows, under any name, from when its log was longer than the backup.
  fs.mkdirSync(far.root, { recursive: true });
  fs.cpSync(w.own('data'), path.join(far.root, 'old Mac'), { recursive: true });
  const again = await far.back('data', w.file, { replace: true });
  assert.equal(again.code, 0, said(again));
  for (let i = 0; i < 2; i++) assert.equal((await far.run('data')).id, w.saved + 2);
  // Or the key never comes.
  const never = place('never');
  await never.back('data', w.file);
  assert.equal((await lostKey({ dataDir: never.at('data'), root: never.root, start: true })).code, 0);
  for (let i = 0; i < 2; i++) await never.run('data');
});

test('never while a cut0 is using the data folder', async () => {
  const w = await withBackup('busy');
  const d = await w.start('data');
  try {
    const r = await w.back('data', w.name, { replace: true });
    assert.equal(r.code, 2);
    assert.equal(r.lines.length, 1);
    assert.match(said(r), new RegExp(`^cut0 is already running on this data folder, on port ${d.port} \\(process ${process.pid}\\): .*\\. Nothing was changed\\. Stop it first: CUT0_PORT=${d.port} zsh scripts/dev\\.zsh stop\\. Then run this again\\.$`));
    assert.equal(d.store.head().id, w.end.id);
    d.store.createProject(DAEMON, { id: 'after', title: 'Made up' });
  } finally { await d.stop(); }
  assert.deepEqual(aside(w.at('data')), []);
  assert.equal((await w.run('data')).id, w.end.id + 1);
});

// A program that writes events to the data folder's log, says so, and is killed while it goes on.
async function killedWhileWriting(w) {
  const file = w.at('writer.mjs');
  fs.writeFileSync(file, `
import fs from 'node:fs';
import { openStore, DAEMON } from ${JSON.stringify(path.join(ROOT, 'src', 'store.mjs'))};
const [db, dir] = process.argv.slice(2);
const key = Buffer.from(fs.readFileSync(dir + '/log.key', 'utf8').trim(), 'hex');
const store = openStore(db, { key, keyDir: dir, onHead: (h) => fs.writeFileSync(dir + '/head.json', JSON.stringify(h)) });
for (let i = 0; ; i++) {
  store.createProject(DAEMON, { id: 'k' + i, title: 'Made up, and long enough to fill a page or two. '.repeat(40) });
  if (i === 30) process.stdout.write('writing');
}
`);
  const child = spawn(process.execPath, [file, w.db('data'), w.own('data')], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise((r) => { child.on('exit', r); });
  await new Promise((r) => { child.stdout.once('data', r); });
  await new Promise((r) => { setTimeout(r, 30); });
  child.kill('SIGKILL');
  await ended;
}

test('after a kill in the middle of a write: the database and both side files are kept as one, and nothing of them is left beside the new one', async () => {
  const w = await withBackup('killed');
  await killedWhileWriting(w);
  assert.ok(fs.statSync(`${w.db('data')}-wal`).size > 0 && fs.existsSync(`${w.db('data')}-shm`), 'the kill left a write-ahead log');
  const wal = fs.readFileSync(`${w.db('data')}-wal`);
  const main = fs.readFileSync(w.db('data'));
  const no = await w.back('data', w.name);
  assert.match(said(no), /events this backup does not/);
  assert.deepEqual([fs.readFileSync(`${w.db('data')}-wal`), fs.readFileSync(w.db('data'))], [wal, main], 'asking changed nothing');
  const yes = await w.back('data', w.name, { replace: true });
  assert.equal(yes.code, 0, said(yes));
  assert.deepEqual(fs.readdirSync(w.at('data')).filter((f) => /^cut0\.db-/.test(f)), []);
  const kept = aside(w.at('data'));
  assert.deepEqual(kept.map((f) => f.replace(/^cut0\.db\.replaced-\d{8}T\d{6}Z/, '')), ['', '-shm', '-wal']);
  assert.deepEqual([fs.readFileSync(w.at('data', kept[2])), fs.readFileSync(w.at('data', kept[0]))], [wal, main]);
  for (let i = 0; i < 2; i++) assert.equal((await w.run('data')).id, w.saved);
  // Every event the killed cut0 had written is in the set that was kept, and comes back with it.
  const all = last(w.at('data', kept[0]));
  assert.ok(all > w.end.id + 30);
  const undo = await w.back('data', w.at('data', kept[0]), { replace: true });
  assert.equal(undo.code, 0, said(undo));
  for (let i = 0; i < 2; i++) assert.equal((await w.run('data')).id, all);
});

test('a restore killed at any step: no event is lost, cut0 never starts on half of it, and running it again finishes it', async () => {
  const file = path.join(tempDir('restore-killer'), 'restore.mjs');
  fs.writeFileSync(file, `
import { restore } from ${JSON.stringify(path.join(ROOT, 'src', 'restore.mjs'))};
const [dataDir, root, backup, at] = process.argv.slice(2);
await restore({ dataDir, root, backup, replace: true, onStep: (s) => { if (s === at) process.kill(process.pid, 'SIGKILL'); } });
`);
  for (const step of ['keys', 'mend', 'aside', 'aside-wal', 'aside-shm', 'in place', 'done']) {
    const w = await withBackup('stopped', 2);
    await killedWhileWriting(w);
    const signal = await new Promise((resolve) => { execFile(process.execPath, [file, w.at('data'), w.root, w.name, step], (err) => resolve(err?.signal ?? null)); });
    assert.equal(signal, 'SIGKILL', step);
    // The old log is whole somewhere: in place, or moved aside with its side files where they can be told.
    const r = await w.back('data', w.name, { replace: true });
    assert.equal(r.code, 0, `${step}: ${said(r)}`);
    assert.deepEqual(fs.readdirSync(w.at('data')).filter((f) => /^cut0\.db-|^\.cut0/.test(f)), [], step);
    assert.equal((await w.run('data')).id, w.saved, step);
    const most = Math.max(...aside(w.at('data')).filter((f) => !/-(wal|shm)$/.test(f)).map((f) => last(w.at('data', f))));
    assert.ok(most > w.end.id + 30, `${step}: ${most} of more than ${w.end.id + 30} events`);
  }
});

test('a backups folder named at a start is remembered by restore and by the doctor', async () => {
  const w = place('elsewhere');
  const r = await w.run('data', { add: 1, backupDir: w.at('other disk'), then: (d) => d.backup() });
  const list = await w.back('data', null);
  assert.equal(list.code, 0, said(list));
  assert.ok(said(list).includes(w.at('other disk')) && said(list).includes(r.then.name), said(list));
  const { runDoctor } = await import('../src/doctor.mjs');
  const { defaultKeyDir: usual } = await import('../src/key-folder.mjs');
  const seen = await runDoctor({ dataDir: w.at('data'), port: 1 }, { which: async () => null, run: async () => ({ code: 1, stdout: '', stderr: '' }), probePort: async () => ({ state: 'free' }), parts: { defaultKeyDir: (d) => usual(d, w.root) } });
  const row = seen.checks.find((c) => c.id === 'backups');
  assert.equal(row.state, 'ready', row.line);
  assert.ok(row.line.includes(w.at('other disk')), row.line);
  // Started without it again, the usual folder is the one they look in.
  await w.run('data');
  assert.match(said(await w.back('data', null)), new RegExp(`no backup in ${w.at('data', 'backups')}`));
});

test('the command: it lists, refuses with exit 2, and puts one back', async () => {
  const w = place('command');
  const home = w.at('home');
  const root = path.join(home, 'Library', 'Application Support', 'cut0');
  const start = () => startTestDaemon('restore', { dataDir: w.at('data'), keyDir: undefined, keysRoot: root });
  let d = await start();
  const { name, head } = await d.backup();
  d.store.createProject(DAEMON, { id: 'later', title: 'Made up' });
  await d.stop();
  const cut0 = (...args) => new Promise((resolve) => {
    execFile(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), 'restore', ...args, '--data', w.at('data')], { env: { HOME: home, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? '/tmp' } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
  });
  const list = await cut0();
  assert.equal(list.code, 0, list.stderr);
  assert.ok(list.stdout.includes(name) && list.stdout.includes(`${head} events`), list.stdout);
  const no = await cut0(name);
  assert.deepEqual([no.code, no.stdout], [2, '']);
  const yes = await cut0('--replace', name);
  assert.equal(yes.code, 0, yes.stderr);
  assert.match(yes.stdout, /^Put back /);
  d = await start();
  assert.equal(d.store.head().id, head);
  await d.stop();
});

test('what stands in the way of a restore is said with its step, names the right folder, and has changed nothing', async (t) => {
  const w = await withBackup('in-the-way', 0);
  await w.run('data', { add: 2 });
  const bytes = fs.readFileSync(w.db('data'));
  const keys = () => Object.fromEntries(fs.readdirSync(w.own('data')).sort().map((f) => [f, fs.readFileSync(path.join(w.own('data'), f), 'utf8')]));
  const was = [fs.readdirSync(w.at('data')).sort(), keys()];
  const same = () => { assert.deepEqual([fs.readdirSync(w.at('data')).sort(), keys()], was); assert.deepEqual(fs.readFileSync(w.db('data')), bytes); };
  const full = (e = {}) => Object.assign(new Error('ENOSPC: no space left on device, copyfile'), { code: 'ENOSPC', ...e });
  // A full disk, found by the copy or by SQLite.
  for (const [what, name, fail] of [['copy', 'copyFileSync', () => { throw full(); }], ['sqlite', 'chmodSync', () => { throw Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }); }]]) {
    const m = t.mock.method(fs, name, fail);
    const r = await w.back('data', w.name, { replace: true });
    m.mock.restore();
    assert.equal(r.code, 2, what);
    assert.match(said(r), /^The disk .*\/data is on is full: a restore needs room there, up to the size of the database\. Nothing was changed\.\nMake room on it, then run this again\.$/);
    same();
  }
  if (process.getuid() !== 0) {
    // The data folder cannot be written: never said of the backup.
    const copy = w.at('a backup.db');
    fs.copyFileSync(w.file, copy);
    fs.chmodSync(w.at('data'), 0o500);
    try {
      const r = await w.back('data', copy, { replace: true });
      assert.match(said(r), new RegExp(`^cut0 cannot write in ${w.at('data')}: its permissions are closed to you\\. Nothing was changed\\.\nTo open it: chmod u\\+rwX ${w.at('data')}\\. Then run this again\\.$`));
    } finally { fs.chmodSync(w.at('data'), 0o700); }
    same();
    fs.chmodSync(copy, 0o000);
    const shut = await w.back('data', copy, { replace: true });
    assert.match(said(shut), /^The backup .*\/a backup\.db cannot be read: its permissions are closed to you\. Nothing was changed\.\nTo open it: chmod u\+r '.*a backup\.db'/);
    same();
  }
  fs.symlinkSync(w.at('gone.db'), w.at('link.db'));
  const dead = await w.back('data', w.at('link.db'), { replace: true });
  assert.equal(dead.code, 2);
  assert.match(said(dead), /link\.db is a link to a file that is not there\. Connect the disk it is on, or take another backup/);
  same();
  // Full in the middle of the change: said as cut off, and the next one goes on.
  const cut = await w.back('data', w.name, { replace: true, onStep: (s) => { if (s === 'in place') throw full(); } });
  assert.match(said(cut), /is full.*The restore was cut off, and nothing is lost: run it again, and it goes on from there\./);
  assert.equal(fs.existsSync(w.db('data')), false);
  assert.equal((await w.back('data', w.name, { replace: true })).code, 0);
  assert.equal((await w.run('data')).id, w.saved);
  assert.deepEqual(fs.readFileSync(w.at('data', aside(w.at('data'))[0])), bytes);
});
