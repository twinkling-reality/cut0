// `cut0 lost-key`: what it says and leaves alone, the new chain it starts when told to, two starts
// after it, and what is still noticed when a log with a new chain is changed. Key roots and data are
// made up and in the system temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { startTestDaemon, ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { freePort } from './free-port.mjs';
import { openStore, DAEMON } from '../src/store.mjs';
import { lostKey, lookAtLog } from '../src/new-chain.mjs';
import { folderInUse, openElsewhere } from '../src/in-use.mjs';
import { defaultKeyDir, readKey } from '../src/key-folder.mjs';

let n = 0;
function place(tag) {
  const dir = tempDir(`lost-${tag}`);
  const root = path.join(dir, 'library', 'cut0');
  const at = (...p) => path.join(dir, ...p);
  const start = (data, more = {}) => startTestDaemon('lost', { dataDir: at(data), keyDir: undefined, keysRoot: root, ...more });
  const run = async (data, { add = 0, look = () => {}, ...more } = {}) => {
    const d = await start(data, more);
    try {
      await look(d);
      for (let i = 0; i < add; i++) d.store.createProject(DAEMON, { id: `p${++n}`, title: 'Made up' });
      return d.store.head();
    } finally { await d.stop(); }
  };
  const lost = (data, more = {}) => lostKey({ dataDir: at(data), root, port: 1, ...more });
  return { dir, root, at, start, run, lost, own: (data) => defaultKeyDir(at(data), root), db: (data) => at(data, 'cut0.db') };
}
const raw = (file, fn) => {
  const db = new DatabaseSync(file);
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER ${t.name}`);
  try { return fn(db); } finally { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close(); }
};
const message = async (p) => { try { const d = await p; await d.stop(); } catch (e) { return e.message; } return assert.fail('it started'); };
const said = (r) => r.lines.join('\n');
const all = (file) => raw(file, (db) => db.prepare('SELECT * FROM events ORDER BY id').all());

test('a lost key: said with its consequence and changed by nothing; with the flag a new chain starts, and every start after it is fast', async () => {
  const w = place('gone');
  const end = await w.run('one', { add: 5 });
  fs.rmSync(w.own('one'), { recursive: true });
  const bytes = fs.readFileSync(w.db('one'));
  const ask = await w.lost('one');
  assert.equal(ask.code, 2);
  for (const part of [`holds ${end.id} events`, 'made with a key cut0 does not have', 'can no longer be proven', 'cannot be undone', `node bin/cut0.mjs lost-key --data ${w.at('one')} --start-new-chain`]) assert.ok(said(ask).includes(part), `${part}\n${said(ask)}`);
  assert.deepEqual(fs.readFileSync(w.db('one')), bytes);
  assert.deepEqual(fs.readdirSync(w.at('one')).filter((f) => f.startsWith('cut0.db')), ['cut0.db']);
  assert.equal(fs.existsSync(w.own('one')), false);

  const before = all(w.db('one'));
  const done = await w.lost('one', { start: true });
  assert.equal(done.code, 0, said(done));
  assert.ok(said(done).includes(`starts at event ${end.id + 1}`), said(done));
  const key = fs.readFileSync(path.join(w.own('one'), 'log.key'), 'utf8').trim();
  assert.ok(!said(done).includes(key) && !said(ask).includes(key));
  const after = all(w.db('one'));
  assert.deepEqual(after.slice(0, end.id), before, 'not one earlier event was rewritten');
  const turn = after.at(-1);
  assert.deepEqual([turn.kind, turn.actor, turn.class, JSON.parse(turn.payload).events, JSON.parse(turn.payload).last], ['chain', 'cut0.daemon', 'N', end.id, end.hash]);
  assert.ok(!turn.payload.includes(key));

  await w.run('one', { add: 2, look: (d) => { assert.equal(d.chain.ok, true); } });
  for (let i = 0; i < 2; i++) await w.run('one', { look: (d) => assert.equal(d.store.fastPath, true) });
  await w.run('one', { verifyFull: true, look: (d) => { assert.equal(d.chain.ok, true); assert.equal(d.chain.since, end.id + 1); assert.deepEqual(d.views.changed, []); } });
  // Asked again, there is nothing to do, and a second new chain is not begun.
  const again = await w.lost('one', { start: true });
  assert.equal(again.code, 0);
  assert.match(said(again), /is not lost/);
});

test('after a new chain a change to either half is refused at every start: the later event by its number, an earlier one as one of them', async () => {
  const w = place('tampered');
  const end = await w.run('one', { add: 5 });
  fs.rmSync(w.own('one'), { recursive: true });
  await w.lost('one', { start: true });
  const last = await w.run('one', { add: 3 });
  const good = fs.readFileSync(w.db('one'));
  const c = end.id + 1;
  const earlier = new RegExp(`at event ${c}: one of events 1 to ${end.id} was changed after the new chain began`);
  for (const [why, sql, want] of [
    ['an early event\'s text', 'UPDATE events SET payload = payload || \' \' WHERE id = 3', earlier],
    ['an early event\'s text, with its hash made again as anyone could', null, /one of events 1 to|does not match its chain at event/],
    ['the last event before the new chain', `UPDATE events SET time = '2026-01-01T00:00:00.000Z' WHERE id = ${end.id}`, earlier],
    ['an early event taken out', 'DELETE FROM events WHERE id = 2', /does not match its chain/],
    ['the new chain\'s own event', `UPDATE events SET payload = json_set(payload, '$.digest', '${'0'.repeat(64)}') WHERE id = ${c}`, new RegExp(`at event ${c}`)],
    ['a later event', `UPDATE events SET payload = payload || ' ' WHERE id = ${last.id}`, new RegExp(`at event ${last.id}: it was changed`)],
    ['the end cut off', `DELETE FROM events WHERE id > ${last.id - 1}`, /events were cut off the end/],
    ['the new chain taken away whole', `DELETE FROM events WHERE id >= ${c}`, /cut off the end|does not match its chain/],
  ]) {
    fs.writeFileSync(w.db('one'), good);
    raw(w.db('one'), (db) => {
      if (sql) { db.exec(sql); return; }
      // Change event 3 and make every unkeyed thing about it right again: its links onward.
      db.prepare("UPDATE events SET payload = '{}', hash = ? WHERE id = 3").run('a'.repeat(64));
      db.prepare('UPDATE events SET prev = ? WHERE id = 4').run('a'.repeat(64));
    });
    for (let i = 0; i < 2; i++) assert.match(await message(w.start('one')), want, why);
    const look = lookAtLog({ dataDir: w.at('one'), root: w.root });
    assert.ok(['changed', 'cut'].includes(look.state), `${why}: ${look.state}`);
    assert.equal((await w.lost('one', { start: true })).code, 2, `${why}: no new chain over a changed log`);
  }
  fs.writeFileSync(w.db('one'), good);
  assert.equal((await w.run('one')).id, last.id);
});

// What an earlier cut0 left after a start with --accept-log and no key: later events under a new key.
function underNewKey(w, data, add) {
  const dir = w.own(data);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const key = crypto.randomBytes(32);
  fs.writeFileSync(path.join(dir, 'log.key'), `${key.toString('hex')}\n`, { mode: 0o600 });
  const store = openStore(w.db(data), { key });
  for (let i = 0; i < add; i++) store.createProject(DAEMON, { id: `p${++n}`, title: 'Made up' });
  const head = store.head();
  store.close();
  fs.writeFileSync(path.join(dir, 'head.json'), JSON.stringify(head), { mode: 0o600 });
  return head;
}

test('a log an earlier cut0 was made to accept with no key: refused at every start until now, whole again after', async () => {
  const w = place('accepted');
  const end = await w.run('one', { add: 3 });
  fs.rmSync(w.own('one'), { recursive: true });
  const head = underNewKey(w, 'one', 2);
  for (let i = 0; i < 2; i++) {
    const why = await message(w.start('one'));
    assert.match(why, /does not match its chain at event 1/);
    assert.ok(why.includes('node bin/cut0.mjs lost-key'), why);
  }
  const ask = await w.lost('one');
  assert.ok(said(ask).includes(`made the events from ${end.id + 1} on`), said(ask));
  const key = readKey(w.own('one'));
  assert.equal((await w.lost('one', { start: true })).code, 0);
  assert.ok(readKey(w.own('one')).equals(key), 'the key that is there is kept');
  for (let i = 0; i < 2; i++) await w.run('one', { look: (d) => assert.equal(d.store.head().id, head.id + 1) });
});

test('not lost: whole here, in another folder, or the log was changed; a new chain is started in none of these', async () => {
  const w = place('not');
  await w.run('one', { add: 4 });
  const here = await w.lost('one', { start: true });
  assert.deepEqual([here.code, /is not lost: it is in/.test(said(here))], [0, true]);
  fs.renameSync(w.own('one'), path.join(w.root, 'elsewhere'));
  const there = await w.lost('one', { start: true });
  assert.equal(there.code, 0);
  assert.ok(said(there).includes(path.join(w.root, 'elsewhere')));
  fs.renameSync(path.join(w.root, 'elsewhere'), w.own('one'));
  // The first events changed, the rest whole: it looks like a lost key, and the key folder knows better.
  for (const sql of ["UPDATE events SET payload = payload || ' ' WHERE id = 1", "UPDATE events SET payload = payload || ' ' WHERE id = 4"]) {
    const good = fs.readFileSync(w.db('one'));
    raw(w.db('one'), (db) => db.exec(sql));
    const changed = await w.lost('one', { start: true });
    assert.equal(changed.code, 2);
    assert.match(said(changed), /This is not a lost key: the log in .* was changed outside cut0/);
    fs.writeFileSync(w.db('one'), good);
  }
  assert.match(said(await w.lost('no such folder', { start: true })), /There is no event log in/);
  assert.equal(fs.existsSync(w.at('no such folder')), false);
});

test('another log\'s key in this place is kept, and the new chain gets a folder of its own', async () => {
  const w = place('taken');
  await w.run('one', { add: 2 });
  await w.run('two', { add: 2 });
  fs.rmSync(w.own('two'), { recursive: true });
  fs.renameSync(w.at('one'), w.at('old'));
  fs.renameSync(w.at('two'), w.at('one'));
  const kept = fs.readFileSync(path.join(w.own('one'), 'log.key'));
  const named = await w.lost('one', { given: w.own('one'), start: true });
  assert.match(said(named), /belongs to another log, so it is left alone/);
  assert.equal((await w.lost('one', { start: true })).code, 0);
  assert.deepEqual(fs.readFileSync(path.join(w.own('one'), 'log.key')), kept);
  for (let i = 0; i < 2; i++) await w.run('one', { look: (d) => assert.equal(d.keyDir, `${w.own('one')}-2`) });
  await w.run('old');
});

test('a try that was cut short before its event is taken up again with the key it made', async () => {
  const w = place('short');
  const end = await w.run('one', { add: 2 });
  fs.rmSync(w.own('one'), { recursive: true });
  fs.mkdirSync(w.own('one'), { recursive: true });
  const key = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(path.join(w.own('one'), 'head.json'), JSON.stringify({ id: end.id, hash: end.hash }), { mode: 0o600 });
  fs.writeFileSync(path.join(w.own('one'), 'log.key'), `${key}\n`, { mode: 0o600 });
  assert.equal((await w.lost('one', { start: true })).code, 0);
  assert.equal(fs.readFileSync(path.join(w.own('one'), 'log.key'), 'utf8').trim(), key);
  for (let i = 0; i < 2; i++) await w.run('one');
});

test('after a new chain the data folder moves and finds the new key, and losing that one too has an end', async () => {
  const w = place('twice');
  await w.run('one', { add: 2 });
  fs.renameSync(w.own('one'), w.at('old key folder'));
  await w.lost('one', { start: true });
  await w.run('one', { add: 1 });
  // The first key turns up again: it is not the one this log goes on with.
  fs.renameSync(w.at('old key folder'), path.join(w.root, 'turned up'));
  fs.renameSync(w.at('one'), w.at('two'));
  for (let i = 0; i < 2; i++) await w.run('two', { look: (d) => assert.equal(d.chain.ok, true) });
  assert.ok(readKey(w.own('two')).equals(readKey(w.own('one'))));
  fs.rmSync(w.root, { recursive: true });
  assert.equal((await w.lost('two', { start: true })).code, 0);
  for (let i = 0; i < 2; i++) await w.run('two', { add: 1 });
  await w.run('two', { verifyFull: true });
});

test('never on a data folder a cut0 is using: asked of the database, and of the port', async () => {
  const w = place('busy');
  const d = await w.start('one');
  try {
    assert.equal(openElsewhere(w.db('one')), 'open');
    assert.match(await folderInUse(w.at('one'), { port: 1 }), /cut0 is running on this data folder/);
    fs.mkdirSync(w.at('same'));
    fs.copyFileSync(w.at('one', 'lead.token'), w.at('same', 'lead.token'));
    assert.match(await folderInUse(w.at('same'), { port: d.port }), new RegExp(`cut0 on port ${d.port} answers`));
    fs.writeFileSync(w.at('same', 'lead.token'), 'cut0_made-up\n');
    assert.equal(await folderInUse(w.at('same'), { port: d.port }), null);
  } finally { await d.stop(); }
  assert.equal(openElsewhere(w.db('one')), null);
  assert.equal(await folderInUse(w.at('one'), { port: 1 }), null);
  // Started with no key while a cut0 of an earlier version holds it open.
  fs.rmSync(w.own('one'), { recursive: true });
  const holder = new DatabaseSync(w.db('one'));
  holder.prepare('SELECT count(*) FROM events').get();
  try {
    const r = await w.lost('one', { start: true });
    assert.equal(r.code, 2);
    assert.match(said(r), /Stop cut0 first/);
    assert.equal(fs.existsSync(w.own('one')), false);
  } finally { holder.close(); }
});

test('the command: exit 2 and the words without the flag, exit 0 with it, then serve starts', async () => {
  const w = place('command');
  const port = String(await freePort());
  const home = w.at('home');
  const root = path.join(home, 'Library', 'Application Support', 'cut0');
  await (await startTestDaemon('lost', { dataDir: w.at('my data'), keyDir: undefined, keysRoot: root })).stop();
  fs.rmSync(root, { recursive: true });
  const cut0 = (...args) => new Promise((resolve) => {
    execFile(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), ...args], { env: { HOME: home, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? '/tmp' } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
  });
  const ask = await cut0('lost-key', '--data', w.at('my data'), '--port', port);
  assert.equal(ask.code, 2);
  assert.equal(ask.stdout, '');
  assert.ok(ask.stderr.includes(`lost-key --data '${w.at('my data')}' --start-new-chain`), ask.stderr);
  const done = await cut0('lost-key', '--data', w.at('my data'), '--port', port, '--start-new-chain');
  assert.equal(done.code, 0, done.stderr);
  assert.match(done.stdout, /^A new chain starts at event/);
  for (let i = 0; i < 2; i++) await (await startTestDaemon('lost', { dataDir: w.at('my data'), keyDir: undefined, keysRoot: root })).stop();
});
