// A disk that is full for a moment: what could not be written is not in the log and is said to have
// failed, what was written is never said to have failed, and the log is whole afterwards.
//
// A full disk is made up here, in SQLite itself: a trigger of this connection alone fails the write
// and undoes the whole transaction, as SQLite does by itself when the disk has no room for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, StatementSync } from 'node:sqlite';
import { openStore, DAEMON } from '../src/store.mjs';
import { tmpDir, startTestDaemon, request, bearer, ownerPost } from './helpers.mjs';

const noRoom = (db, table = 'owner_words') => db.exec(`CREATE TEMP TRIGGER made_up_full BEFORE INSERT ON main.${table} BEGIN SELECT RAISE(ROLLBACK, 'database or disk is full'); END`);
const roomAgain = (db) => db.exec('DROP TRIGGER temp.made_up_full');
function made(t, opts = {}) {
  const dir = tmpDir('full-disk');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'cut0.db');
  const key = crypto.randomBytes(32);
  const open = (more = {}) => openStore(file, { key, ...opts, ...more });
  const store = open();
  store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  return { dir, file, key, open, store };
}
const say = (store, text) => store.words({ actor: 'relayed', type: 'agent', relayed_by: 'lane-a' }, { project: 'harbour', text });
const inLog = (file) => { const db = new DatabaseSync(file, { readOnly: true }); try { return db.prepare('SELECT id, kind, hash FROM events ORDER BY id').all(); } finally { db.close(); } };

test('after a write SQLite undid by itself, the next events are chained to the last one that is there', (t) => {
  const { file, open, store } = made(t);
  say(store, 'before');
  const last = store.head();
  noRoom(store.db);
  for (let i = 0; i < 3; i++) assert.throws(() => say(store, `full ${i}`), /^Error: database or disk is full$/, 'the caller reads what was wrong');
  assert.equal(store.db.isTransaction, false);
  assert.deepEqual(store.head(), last, 'the head kept in memory is the last event in the database');
  roomAgain(store.db);
  for (let i = 0; i < 3; i++) say(store, `with room again ${i}`);
  const whole = store.verifyChain();
  assert.equal(whole.ok, true, `the chain breaks at event ${whole.bad}`);
  const n = inLog(file);
  assert.equal(n.at(-1).id, n.length, 'no number is left out');
  store.close();
  const again = open({ verifyFull: true });
  t.after(() => again.close());
  assert.equal(again.verifyChain().ok, true);
});

test('tokens, settings and holds are as the log says after a failed write', (t) => {
  const { store } = made(t);
  t.after(() => store.close());
  const kept = store.mintToken(DAEMON, { lane: 'kept', scopes: ['read'] }).token;
  noRoom(store.db, 'tokens');
  // A new token for the lane ends the old one first: neither is written.
  assert.throws(() => store.mintToken(DAEMON, { lane: 'kept', scopes: ['read'] }), /full/);
  assert.throws(() => store.mintToken(DAEMON, { lane: 'late', scopes: ['read'] }), /full/);
  assert.ok(store.tokenFor(kept), 'the token whose end was not written still works');
  assert.deepEqual(store.tokens().map((x) => [x.lane, x.revoked]), [['kept', false]], 'only tokens the log holds are known');
  roomAgain(store.db);
  store.mintToken(DAEMON, { lane: 'late', scopes: ['read'] });
  assert.equal(store.verifyChain().ok, true);
});

test('a failure inside a longer write that is passed over ends the whole of it', (t) => {
  const { store } = made(t);
  t.after(() => store.close());
  const before = store.head();
  store.db.exec("CREATE TRIGGER made_up BEFORE INSERT ON folders WHEN NEW.path = '/made-up/full' BEGIN SELECT RAISE(ROLLBACK, 'made up: the disk is full'); END");
  assert.throws(() => store.atomic(() => {
    say(store, 'first');
    try { store.addFolder(DAEMON, 'harbour', { path: '/made-up/full' }); } catch { /* passed over */ }
    say(store, 'last');
  }), /nothing of it was kept/);
  assert.throws(() => store.atomic(() => {
    say(store, 'first');
    try { store.addFolder(DAEMON, 'harbour', { path: '/made-up/full' }); } catch { /* passed over, and nothing more written */ }
  }), /nothing of it was kept/);
  assert.deepEqual(store.head(), before);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM events').get().n, before.id);
  say(store, 'after');
  assert.equal(store.verifyChain().ok, true);
});

test('when the log cannot be read again after a failure either, it is before the next write', (t) => {
  const { store } = made(t);
  t.after(() => store.close());
  const kept = store.mintToken(DAEMON, { lane: 'kept', scopes: ['read'] }).token;
  const before = store.head();
  const { all } = StatementSync.prototype;
  let failing = false;
  StatementSync.prototype.all = function (...a) {
    if (failing && /FROM events WHERE kind IN/.test(this.sourceSQL)) throw new Error('made up: cannot be read');
    return all.apply(this, a);
  };
  t.after(() => { StatementSync.prototype.all = all; });
  noRoom(store.db);
  failing = true;
  assert.throws(() => say(store, 'full'), /database or disk is full/, 'the first failure is the one that is said');
  assert.deepEqual(store.head(), before);
  assert.ok(store.tokenFor(kept), 'the tokens known before are still known');
  roomAgain(store.db);
  assert.throws(() => say(store, 'too early'), /cannot be read/);
  failing = false;
  say(store, 'with room again');
  assert.equal(store.verifyChain().ok, true);
});

test('a head that cannot be kept does not fail the write, and is tried again at the next event and at the stop', (t) => {
  const heads = [];
  const said = [];
  let full = false;
  const { file, store } = made(t, { log: (line) => said.push(line), onHead: (h) => { if (full) throw new Error('ENOSPC: no space left on device, write'); heads.push(h.id); } });
  full = true;
  const w = say(store, 'Cut the storm.');
  say(store, 'Keep the gull.');
  assert.ok(w.id > 0);
  assert.equal(said.length, 1, 'said once, not at every event');
  assert.match(said[0], /could not be kept.*ENOSPC.*log itself is whole/s);
  full = false;
  const next = say(store, 'Room again.');
  assert.equal(heads.at(-1), next.id);
  assert.match(said.at(-1), /kept again/);
  full = true;
  const last = say(store, 'Full at the last one.');
  full = false;
  store.close();
  assert.equal(heads.at(-1), last.id, 'the stop keeps it');
  assert.equal(inLog(file).filter((e) => e.kind === 'owner_words').length, 4, 'each is there once');
});

test('cut0 goes on after a full disk, says what failed, and starts on the same log', async (t) => {
  const d = await startTestDaemon('full-disk-daemon');
  const { dataDir } = d;
  t.after(async () => { await d.stop(); for (const x of [dataDir, `${dataDir}-keys`]) fs.rmSync(x, { recursive: true, force: true }); });
  const token = (lane) => request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(d.leadToken), body: { lane } });
  d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  noRoom(d.store.db, 'tokens');
  for (let i = 0; i < 3; i++) {
    const r = await token(`full-${i}`);
    assert.equal(r.status, 507);
    assert.match(r.text, /full/);
    assert.doesNotMatch(r.text, /rollback/);
  }
  roomAgain(d.store.db);
  for (let i = 0; i < 3; i++) assert.equal((await token(`room-${i}`)).status, 201);
  const status = await request(`${d.api}/api/status`, { headers: bearer(d.leadToken) });
  assert.equal(status.json.chain.ok, true);

  // The key folder cannot be written: what the owner said is in the log once, and is answered so.
  fs.chmodSync(d.keyDir, 0o500);
  const r = await ownerPost(d, 'words', { project: 'harbour', text: 'Cut the storm scene.' });
  fs.chmodSync(d.keyDir, 0o700);
  assert.equal(r.status, 201, r.text);
  assert.equal(d.store.listOwnerWords({ project: 'harbour' }).length, 1);
  const head = () => JSON.parse(fs.readFileSync(path.join(d.keyDir, 'head.json'), 'utf8')).id;
  assert.ok(head() < d.store.head().id);

  assert.deepEqual(d.store.tokens().map((x) => x.lane).filter((x) => /^(full|room)/.test(x)), ['room-0', 'room-1', 'room-2']);
  const end = d.store.head();
  await d.stop();
  assert.equal(head(), end.id, 'the stop keeps the head');
  const again = await startTestDaemon('full-disk-daemon', { dataDir, verifyFull: true });
  assert.equal(again.chain.ok, true);
  assert.ok(again.store.head().id >= end.id);
  await again.stop();
});
