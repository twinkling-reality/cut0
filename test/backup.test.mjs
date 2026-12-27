// Backups: VACUUM INTO a private folder while the daemon runs, only when the log has new events,
// the newest seven kept; a backup holds the whole chained log; one put back by hand needs --accept-log
// because the head kept in the key folder is newer (cut0 restore settles that: restore.test.mjs). A
// night that was missed is made up for, and what cut0 doctor says of the backups. Which ones are deleted:
// only nights of the same log, never the one just made, and never the newest whose log holds together,
// also when the clock was wrong.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { execFile, spawnSync } from 'node:child_process';
import { tmpDir, startTestDaemon, request, tool, mint, bearer, ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { backupNow, backupsSeen, listBackups, nextRun, nightMissed, scheduleBackups, tidyBackups } from '../src/backup.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { chainBreak } from '../src/log-check.mjs';
import { labelOf, packedSame, unpack } from '../src/packed.mjs';
import { restore } from '../src/restore.mjs';
import { runDoctor } from '../src/doctor.mjs';

const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };
// The database in a packed backup, beside it.
const opened = async (file) => { const to = `${file}.opened`; fs.rmSync(to, { force: true }); await unpack(file, to); return to; };
const eventsIn = (file) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare('SELECT count(*) AS n, max(id) AS head FROM events').get(); } finally { db.close(); }
};

test('the lead backs up the running daemon; the copy holds every event, private to the owner, and its chain verifies', async () => {
  const dir = tmpDir('backup');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(path.join(dir, 'footage'));
  const d = await startTestDaemon('backup', { dataDir });
  try {
    ok(await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: path.join(dir, 'footage') }));
    const lane = await mint(d, 'lane-backup');
    assert.equal((await request(`${d.api}/api/backup`, { method: 'POST', body: {}, headers: bearer(lane) })).status, 403, 'a lane cannot');
    const b = ok(await request(`${d.api}/api/backup`, { method: 'POST', body: {}, headers: bearer(d.leadToken) }));
    const file = path.join(dataDir, 'backups', b.name);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
    const head = d.store.db.prepare('SELECT max(id) AS id FROM events').get().id;
    assert.equal(b.head, head);
    assert.deepEqual({ ...eventsIn(await opened(file)) }, { n: head, head });
    assert.match(b.line, new RegExp(`Backed up ${head} events`));
    // The copy verifies with the daemon's key.
    const key = Buffer.from(fs.readFileSync(path.join(d.keyDir, 'log.key'), 'utf8').trim(), 'hex');
    const copy = path.join(dir, 'copy.db');
    await unpack(file, copy);
    const s = openStore(copy, { key });
    assert.deepEqual([s.verifyChain().ok, s.verifyChain().events], [true, head]);
    s.close();
    // Nothing new since: the night's run writes nothing.
    assert.equal(backupNow(d.store.db, path.join(dataDir, 'backups')).skipped, true);
    // From the command line, with the lead token in the data folder.
    const cli = await new Promise((resolve) => execFile(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), 'backup', '--data', dataDir],
      { env: { PATH: process.env.PATH, CUT0_API: d.api } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr })));
    assert.equal(cli.code, 0, cli.stderr);
    assert.match(cli.stdout, /Backed up \d+ events/);
    // Every backup is named by its time and its last event; each holds every event up to it.
    for (const k of listBackups(path.join(dataDir, 'backups'))) assert.equal(eventsIn(await opened(path.join(dataDir, 'backups', k.name))).head, k.head);
  } finally {
    await d.stop();
  }
});

test('restoring a backup: the daemon will not start on it until --accept-log, then it serves the log as it was', async () => {
  const dir = tmpDir('restore');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(path.join(dir, 'footage'));
  let d = await startTestDaemon('restore', { dataDir });
  let saved;
  try {
    ok(await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: path.join(dir, 'footage') }));
    saved = await d.backup();
    const lane = await mint(d, 'lane-later');
    ok(await tool(d, lane, 'propose', { project: 'demo', claims: [{ subject: 'project', predicate: 'mood', value: 'calm' }] }));
  } finally {
    await d.stop();
  }
  for (const f of ['cut0.db', 'cut0.db-wal', 'cut0.db-shm']) fs.rmSync(path.join(dataDir, f), { force: true });
  await unpack(path.join(dataDir, 'backups', saved.name), path.join(dataDir, 'cut0.db'));
  await assert.rejects(startTestDaemon('restore', { dataDir }), /events were cut off the end/);
  d = await startTestDaemon('restore', { dataDir, acceptLog: true });
  try {
    assert.equal(d.store.db.prepare('SELECT max(id) AS id FROM events').get().id, saved.head);
    assert.equal(d.store.listClaims({ project: 'demo' }).length, 0, 'the later claim is not in the backup');
  } finally {
    await d.stop();
  }
});

test('the newest seven backups are kept; the nightly run falls at the next 3:00', () => {
  const dir = tmpDir('backup-keep');
  const db = new DatabaseSync(path.join(dir, 'cut0.db'));
  db.exec('CREATE TABLE events (id INTEGER PRIMARY KEY, kind TEXT, hash TEXT)');
  const t0 = Date.UTC(2026, 0, 1);
  for (let i = 1; i <= 9; i++) {
    db.prepare('INSERT INTO events (kind, hash) VALUES (?, ?)').run('x', String(i).repeat(64));
    const r = backupNow(db, path.join(dir, 'backups'), { now: new Date(t0 + i * 86400000) });
    assert.equal(r.head, i);
  }
  const kept = listBackups(path.join(dir, 'backups'));
  assert.deepEqual(kept.map((b) => b.head), [9, 8, 7, 6, 5, 4, 3]);
  assert.equal(fs.readdirSync(path.join(dir, 'backups')).length, 7, 'no part files left behind');
  db.close();
  const at = nextRun(new Date(2026, 5, 10, 2, 59), 3);
  assert.deepEqual([at.getDate(), at.getHours(), at.getMinutes()], [10, 3, 0]);
  const after = nextRun(new Date(2026, 5, 10, 3, 0), 3);
  assert.deepEqual([after.getDate(), after.getHours()], [11, 3]);
});

function log(dir, times) {
  const db = new DatabaseSync(path.join(dir, 'cut0.db'));
  db.exec('CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, time TEXT, hash TEXT)');
  const add = (t) => db.prepare('INSERT INTO events (time, hash) VALUES (?, ?)').run(t.toISOString(), crypto.createHash('sha256').update(t.toISOString()).digest('hex'));
  for (const t of times) add(t);
  return { db, add };
}

test('a night the Mac slept through or cut0 was not running is made up for, once', async () => {
  const dir = tempDir('backup-missed');
  const backups = path.join(dir, 'backups');
  const { db, add } = log(dir, [new Date(2026, 5, 10, 12, 0)]);
  assert.equal(nightMissed(db, backups, new Date(2026, 5, 10, 23, 0)), false, 'its first night has not come yet');
  assert.equal(nightMissed(db, backups, new Date(2026, 5, 11, 2, 59)), false);
  assert.equal(nightMissed(db, backups, new Date(2026, 5, 11, 9, 0)), true);
  // The clock jumps as it does when a Mac wakes: the timer looks at the clock, not at what it had left.
  let now = new Date(2026, 5, 10, 23, 0);
  const lines = [];
  const s = scheduleBackups({ db, dir: backups, now: () => now, log: (l) => lines.push(l), firstMs: 5, everyMs: 10 });
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
  try {
    await wait(60);
    assert.deepEqual(listBackups(backups), []);
    now = new Date(2026, 5, 12, 9, 0);
    for (let i = 0; i < 200 && !lines.length; i++) await wait(10);
    await wait(60);
    assert.equal(listBackups(backups).length, 1);
    assert.equal(lines.length, 1);
    add(now);
    await wait(60);
    assert.equal(listBackups(backups).length, 1, 'the next one waits for its night');
  } finally { s.stop(); }
  const name = listBackups(backups)[0].name;
  now = new Date(2026, 5, 13, 9, 0);
  await wait(60);
  assert.deepEqual(listBackups(backups).map((b) => b.name), [name], 'stopped');
  db.close();
});

test('a nightly backup that fails is said once and tried again', async () => {
  const dir = tempDir('backup-fails');
  const { db } = log(dir, [new Date(2026, 5, 10, 12, 0)]);
  const backups = path.join(dir, 'a-file', 'backups');
  fs.writeFileSync(path.join(dir, 'a-file'), '');
  const lines = [];
  const s = scheduleBackups({ db, dir: backups, now: () => new Date(2026, 5, 12, 9, 0), log: (l) => lines.push(l), firstMs: 5, everyMs: 10 });
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
  try {
    await wait(120);
    assert.equal(lines.length, 1, lines.join('\n'));
    assert.match(lines[0], /^backup failed: /);
    fs.rmSync(path.join(dir, 'a-file'));
    for (let i = 0; i < 200 && lines.length < 2; i++) await wait(10);
    assert.equal(listBackups(backups).length, 1);
  } finally { s.stop(); db.close(); }
});

test('after an older backup was put back, a newer one of the same length does not stand for the log', () => {
  const dir = tempDir('backup-apart');
  const backups = path.join(dir, 'backups');
  const { db, add } = log(dir, [new Date(Date.UTC(2026, 5, 1)), new Date(Date.UTC(2026, 5, 2)), new Date(Date.UTC(2026, 5, 3))]);
  backupNow(db, backups, { now: new Date(Date.UTC(2026, 5, 4)) });
  assert.equal(backupNow(db, backups, { now: new Date(Date.UTC(2026, 5, 5)) }).skipped, true);
  db.exec('DELETE FROM events WHERE id = 3');
  add(new Date(Date.UTC(2026, 5, 6)));
  const seen = (at) => backupsSeen({ dir: backups, all: listBackups(backups), log: { events: 3, first: '2026-06-01T00:00:00Z', last: '2026-06-06T00:00:00Z' }, dataDir: dir, now: new Date(at) });
  assert.equal(seen(Date.UTC(2026, 5, 9)).ok, false);
  assert.match(seen(Date.UTC(2026, 5, 9)).line, /5 days ago; the log was written to since/);
  assert.equal(backupNow(db, backups, { now: new Date(Date.UTC(2026, 5, 7)) }).skipped, false);
  assert.match(seen(Date.UTC(2026, 5, 9)).line, /2 days ago, and holds everything in the log\./);
  assert.equal(seen(Date.UTC(2026, 5, 30)).ok, true, 'an old backup of a log nothing was written to is a good one');
  db.close();
});

// ---------- which backups stay ----------

const KEY = Buffer.alloc(32, 5);
const whole = (file) => chainBreak(file, KEY);
const at = (day, hour = 12) => new Date(2026, 5, day, hour);
// A real log with a key, in a data folder of its own, on a clock that can be set.
function real(dir, name, { key = KEY, backups = path.join(dir, name, 'backups') } = {}) {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  const w = { data: path.join(dir, name), backups, now: at(1), n: 0 };
  w.store = openStore(path.join(w.data, 'cut0.db'), { key, now: () => w.now.getTime() });
  closing.push(() => { try { w.store.close(); } catch { /* closed by the test */ } });
  w.write = (n = 1) => { for (let i = 0; i < n; i++) w.store.createProject({ ...DAEMON, time: w.now.toISOString() }, { id: `quay-${++w.n}`, title: `Made up ${name}` }); };
  w.night = (day, o = {}) => { w.now = at(day, 3); w.write(); return backupNow(w.store.db, w.backups, { now: w.now, whole, ...o }); };
  w.hand = (day, hour = 12) => backupNow(w.store.db, w.backups, { now: at(day, hour), force: true, hand: true, whole });
  w.names = (now = w.now) => listBackups(w.backups, { now }).map((b) => b.name);
  w.days = () => listBackups(w.backups, { now: w.now }).map((b) => `${new Date(b.time.replace(/^(....)(..)(..)T(..)(..)(..)Z$/, '$1-$2-$3T$4:$5:$6Z')).getDate()}${b.hand ? ' hand' : ''}${b.broken ? ' broken' : ''}`);
  return w;
}
const closing = [];
after(() => { for (const f of closing) f(); });

test('a backup says which log it is of, and one made by hand says so', () => {
  const w = real(tempDir('backup-names'), 'a');
  const mark = () => w.store.db.prepare('SELECT hash FROM events WHERE id = 1').get().hash.slice(0, 8);
  const n = w.night(2);
  const h = w.hand(2);
  assert.match(n.name, new RegExp(`^cut0-\\d{8}T\\d{6}Z-e${w.store.head().id}-${mark()}\\.db$`));
  assert.match(h.name, new RegExp(`^cut0-\\d{8}T\\d{6}Z-e${w.store.head().id}-${mark()}-hand\\.db$`));
  assert.deepEqual([n.broken, h.broken, n.events, whole(path.join(w.backups, n.name))], [null, null, w.store.head().id, null]);
});

test('the clock was ahead for seven nights and is put right: the backup just made stays, and nights go on', () => {
  const w = real(tempDir('backup-ahead'), 'a');
  for (let d = 20; d <= 26; d++) w.night(d);
  w.now = at(10, 9);
  assert.equal(nightMissed(w.store.db, w.backups, w.now), true, 'nights that are still to come do not stand for tonight');
  const r = w.night(10);
  assert.ok(fs.existsSync(path.join(w.backups, r.name)), 'the one just made is there');
  assert.deepEqual(r.pruned.length, 1);
  assert.equal(w.names()[0], r.name, 'and is the newest');
  assert.equal(nightMissed(w.store.db, w.backups, at(10, 12)), false);
  assert.equal(nightMissed(w.store.db, w.backups, at(11, 9)), true);
  // The days the wrong clock had named come: the newest is still the one that holds the most.
  for (let d = 18; d <= 21; d++) { const b = w.night(d); assert.equal(w.names()[0], b.name, `night ${d}`); }
  assert.equal(nightMissed(w.store.db, w.backups, at(22, 9)), true);
});

test('the clock goes back a day: the backup that holds more is listed and offered first', async () => {
  const dir = tempDir('backup-back');
  const w = real(dir, 'a');
  const first = w.night(12);
  const second = w.night(11);
  assert.ok(second.head > first.head);
  assert.deepEqual(w.names(at(13)), [second.name, first.name]);
  const r = await restore({ dataDir: w.data, root: path.join(dir, 'keys') });
  assert.match(r.lines.at(-1), new RegExp(`restore ${second.name} `));
});

test('restore lists the backups of this log first, says which were made by hand or cannot be put back, and offers one that can', async () => {
  const dir = tempDir('backup-list');
  const backups = path.join(dir, 'shared');
  const [a, b] = [real(dir, 'a', { backups }), real(dir, 'b', { backups })];
  const good = a.night(2);
  const hand = a.hand(3);
  const bad = a.night(4, { whole: () => 2 });
  const other = b.night(5);
  const old = 'cut0-20250101T030000Z-e1.db';
  fs.copyFileSync(path.join(backups, other.name), path.join(backups, old));
  const r = await restore({ dataDir: a.data, root: path.join(dir, 'keys'), backupsDir: backups });
  assert.deepEqual(r.lines.map((l) => l.trim().split('  ')[0]).slice(1, -1), [bad.name, hand.name, good.name, 'Of another log than the one of this data folder:', other.name, old]);
  assert.match(r.lines[1], /-broken\.db .*Its log does not hold together, so it cannot be put back$/);
  assert.match(r.lines[2], /, made by hand$/);
  assert.match(r.lines.at(-1), new RegExp(`restore ${hand.name} `));
});

test('an older backup put back: the newest is the one of the log as it went on, not the longer one from before', () => {
  const dir = tempDir('backup-put-back');
  const w = real(dir, 'a');
  const short = w.night(2);
  w.write(5);
  const long = w.night(3);
  const b = real(dir, 'b', { backups: w.backups });
  b.store.close();
  fs.rmSync(path.join(b.data, 'cut0.db'));
  fs.copyFileSync(path.join(w.backups, short.name), path.join(b.data, 'cut0.db'));
  b.store = openStore(path.join(b.data, 'cut0.db'), { key: KEY, now: () => b.now.getTime() });
  b.n = 100;
  const on = b.night(4);
  assert.ok(on.head < long.head);
  assert.deepEqual(b.names(at(5)), [on.name, long.name, short.name]);
});

test('seven backups made by hand take away no night, and stay', () => {
  const w = real(tempDir('backup-hand'), 'a');
  for (let d = 2; d <= 8; d++) w.night(d);
  for (let i = 0; i < 8; i++) assert.deepEqual(w.hand(8, 10 + i).pruned, []);
  const r = w.night(9);
  assert.equal(r.pruned.length, 1);
  assert.deepEqual([w.days().filter((d) => /hand/.test(d)).length, w.days().filter((d) => !/hand/.test(d))], [8, ['9', '8', '7', '6', '5', '4', '3']]);
  assert.equal(nightMissed(w.store.db, w.backups, at(10, 9)), true);
  w.hand(10, 8);
  assert.equal(nightMissed(w.store.db, w.backups, at(10, 9)), true, 'one made by hand is not the night\'s');
});

test('two data folders with one backups folder, and backups from before the name said the log: each counts its own alone', async () => {
  const dir = tempDir('backup-two');
  const backups = path.join(dir, 'shared');
  const [busy, quiet] = [real(dir, 'busy', { backups }), real(dir, 'quiet', { backups })];
  const only = quiet.night(2);
  const old = ['cut0-20250101T030000Z-e3.db', 'cut0-20250102T030000Z-e4.db'];
  for (const f of old) fs.copyFileSync(path.join(backups, only.name), path.join(backups, f));
  for (let d = 2; d <= 14; d++) busy.night(d);
  const left = busy.names();
  for (const f of [only.name, ...old]) assert.ok(left.includes(f), `${f} stays`);
  assert.equal(left.length, 7 + 3);
  assert.equal(nightMissed(quiet.store.db, backups, at(14, 9)), true, 'the nights of the other log are not its own');
  // The doctor of each speaks of its own.
  quiet.store.close();
  const ask = async (w) => (await runDoctor({ dataDir: w.data, keyDir: path.join(dir, 'keys'), backupDir: backups, port: 1, claudeProjects: path.join(dir, 'chats'), agentsDir: path.join(dir, 'agents') })).checks.find((c) => c.id === 'backups');
  const seen = await ask(quiet);
  assert.match(seen.line, /^The newest of \d in .* 7 there are of another log\./);
  for (const f of [only.name, ...old]) fs.rmSync(path.join(backups, f));
  const none = await ask(quiet);
  assert.deepEqual([none.state, /^There is no backup in .* kept in this data folder only\. 7 there are of another log\./.test(none.line)], ['missing', true], none.line);
});

test('a log changed while cut0 ran on: the last whole night stays, the others say what they are, and the doctor says it', async () => {
  const dir = tempDir('backup-changed');
  const w = real(dir, 'a');
  w.write(3);
  const good = w.night(2);
  const db = new DatabaseSync(path.join(w.data, 'cut0.db'));
  // Without the count of changes to the tables that a running cut0 looks at (tables-kept.test.mjs).
  const count = db.prepare('PRAGMA schema_version').get().schema_version;
  db.exec('DROP TRIGGER events_no_update');
  db.prepare("UPDATE events SET payload = replace(payload, 'Made up', 'Changed') WHERE id = 2").run();
  db.enableDefensive?.(false);
  db.exec(`PRAGMA schema_version = ${count}`);
  assert.equal(db.prepare('PRAGMA schema_version').get().schema_version, count);
  db.close();
  for (let d = 3; d <= 14; d++) {
    const r = w.night(d);
    assert.equal(r.broken, 2, `night ${d}`);
    assert.ok(fs.existsSync(path.join(w.backups, good.name)), `night ${d}: the last whole one stays`);
  }
  assert.deepEqual(w.days(), ['14', '13', '12', '11', '10', '9', '8'].map((d) => `${d} broken`).concat('2'));
  w.store.close();
  const ask = async () => (await runDoctor({ dataDir: w.data, keyDir: path.join(dir, 'keys'), port: 1, claudeProjects: path.join(dir, 'chats'), agentsDir: path.join(dir, 'agents') })).checks.find((c) => c.id === 'backups');
  const seen = await ask();
  assert.equal(seen.state, 'missing');
  assert.match(seen.line, /^The newest in .* cannot be used: the log in it does not hold together\. The newest that can was made/);
  fs.rmSync(path.join(w.backups, good.name));
  assert.match((await ask()).line, /^None of the 7 backups in .* can be used: the log in it does not hold together\./);
});

test('the doctor opens the newest backup: one that is damaged is not called ready', async () => {
  const dir = tempDir('backup-torn');
  const w = real(dir, 'a');
  w.now = new Date(Date.now() - 3600000);
  w.write(40);
  const b = backupNow(w.store.db, w.backups, { whole });
  w.store.close();
  const ask = async () => (await runDoctor({ dataDir: w.data, keyDir: path.join(dir, 'keys'), port: 1, claudeProjects: path.join(dir, 'chats'), agentsDir: path.join(dir, 'agents') })).checks.find((c) => c.id === 'backups');
  assert.equal((await ask()).state, 'ready');
  fs.writeFileSync(path.join(w.backups, b.name), 'not a database any more '.repeat(400));
  const seen = await ask();
  assert.deepEqual([seen.state, /^The backup in .* cannot be used: it does not open as a database/.test(seen.line)], ['missing', true], seen.line);
});

test('what a backup that was cut off left behind is taken away by the next one', () => {
  const w = real(tempDir('backup-part'), 'a');
  fs.mkdirSync(w.backups);
  const pid = spawnSync(process.execPath, ['-e', '']).pid;
  const left = ['.cut0-20260601T030000Z-e3.db.part-PID', '.cut0-20260601T030000Z-e3.db.part-PID-journal'].map((f) => f.replace('PID', pid));
  for (const f of [...left, '.cut0-20260601T030000Z-e3.db.part-1']) fs.writeFileSync(path.join(w.backups, f), 'cut off');
  const r = w.night(2);
  assert.deepEqual(fs.readdirSync(w.backups).sort(), ['.cut0-20260601T030000Z-e3.db.part-1', r.name], 'one still being written by another program is left');
});

// ---------- packed ----------

const tidy = (w, name, o = {}) => tidyBackups(w.backups, name, { now: w.now, whole, ...o });

test('a backup is packed once it is made, comes back the same to the byte, and says what is in it without being opened', async () => {
  const w = real(tempDir('backup-packed'), 'a');
  w.write(400);
  const n = w.night(2);
  const file = path.join(w.backups, n.name);
  const was = fs.readFileSync(file);
  const r = await tidy(w, n.name);
  assert.deepEqual([r.packed, r.pruned], [[`${n.name}.zst`], []]);
  assert.deepEqual(fs.readdirSync(w.backups), [`${n.name}.zst`], 'the unpacked one is gone, and nothing half made is left');
  const packed = `${file}.zst`;
  assert.equal(fs.statSync(packed).mode & 0o777, 0o600);
  assert.ok(fs.statSync(packed).size < was.length / 2, `${fs.statSync(packed).size} of ${was.length}`);
  assert.equal(r.bytes, was.length - fs.statSync(packed).size);
  assert.deepEqual(fs.readFileSync(await opened(packed)), was);
  const head = w.store.head();
  assert.deepEqual([labelOf(packed).last, labelOf(packed).whole, labelOf(packed).size], [{ id: head.id, hash: head.hash }, true, was.length]);
  // Any zstd reads it, also one that knows nothing of the label.
  if (spawnSync('zstd', ['--version']).status === 0) assert.deepEqual(spawnSync('zstd', ['-dc', '--long=27', packed], { maxBuffer: 1 << 28 }).stdout, was);
  // Nothing new since: no second one is made, whichever way the first is kept.
  assert.equal(backupNow(w.store.db, w.backups, { now: at(3, 3), whole }).skipped, true);
});

test('a packed backup that is cut short or has a changed byte is never taken for a good one', async () => {
  const w = real(tempDir('backup-torn'), 'a');
  w.write(300);
  const n = w.night(2);
  const db = path.join(w.backups, 'as-it-was');
  fs.copyFileSync(path.join(w.backups, n.name), db);
  await tidy(w, n.name);
  const file = path.join(w.backups, `${n.name}.zst`);
  const good = fs.readFileSync(file);
  assert.equal(await packedSame(file, db), true);
  const short = path.join(w.backups, 'short.db.zst');
  fs.writeFileSync(short, good.subarray(0, good.length - 40));
  assert.equal(labelOf(short), null);
  await assert.rejects(unpack(short, path.join(w.backups, 'out')), (e) => e.damaged === true);
  const bad = path.join(w.backups, 'bad.db.zst');
  const bytes = Buffer.from(good);
  bytes[bytes.length - 500] ^= 1;
  fs.writeFileSync(bad, bytes);
  await assert.rejects(unpack(bad, path.join(w.backups, 'out-2')), (e) => e.damaged === true);
  assert.equal(await packedSame(bad, db), false);
  // One that does not come back the same is not kept in the place of the one it was made of.
  w.night(3);
  const other = path.join(w.backups, 'other');
  fs.copyFileSync(db, other);
  fs.appendFileSync(other, 'x');
  assert.equal(await packedSame(file, other), false);
});

test('what an earlier cut0 left is packed and named, what a newer whole one holds goes, and another log is left alone', async () => {
  const dir = tempDir('backup-tidy');
  const w = real(dir, 'a');
  for (let d = 2; d <= 8; d++) w.night(d);
  // Three from before the name said the log, older than the seven nights, and one of another log in the same folder.
  const first = w.names().at(-1);
  for (const [i, d] of [['1', '20260501'], ['2', '20260502'], ['3', '20260503']]) fs.copyFileSync(path.join(w.backups, first), path.join(w.backups, `cut0-${d}T030000Z-e${i}.db`));
  const b = real(dir, 'b', { backups: w.backups });
  const others = b.night(2).name;
  w.now = at(9, 3);
  w.write();
  const n = w.night(9);
  const r = await tidy(w, n.name);
  assert.equal(r.pruned.length, 3, 'the three oldest go: the newest night holds everything in them');
  assert.deepEqual(w.names().filter((f) => f !== others).map((f) => /\.db\.zst$/.test(f)), Array(7).fill(true));
  assert.ok(fs.existsSync(path.join(w.backups, others)), 'the other log is not packed by this one, and stays');
  assert.deepEqual(w.days().filter((d) => d !== '2'), ['9', '8', '7', '6', '5', '4', '3']);
  // Again: nothing is left to do.
  assert.deepEqual(await tidy(w, w.names()[0]), { packed: [], pruned: [], bytes: 0 });
});

test('one made by hand stays 30 days, and longer when no newer one holds everything in it', async () => {
  const w = real(tempDir('backup-hand-days'), 'a');
  w.night(2);
  const h = w.hand(2);
  const early = w.night(20);
  assert.deepEqual((await tidy(w, early.name, { now: at(20) })).pruned, []);
  // The log goes another way from here on, as after an older backup was put back.
  const other = path.join(w.backups, `cut0-20260603T120000Z-e999-${h.name.slice(-16, -8)}-hand.db`);
  const db = new DatabaseSync(path.join(w.backups, 'made'));
  db.exec('CREATE TABLE events (id INTEGER PRIMARY KEY, kind TEXT, time TEXT, hash TEXT)');
  db.prepare('INSERT INTO events VALUES (1, ?, ?, ?)').run('x', '2026-06-01', w.store.db.prepare('SELECT hash FROM events WHERE id = 1').get().hash);
  db.prepare('INSERT INTO events VALUES (999, ?, ?, ?)').run('x', '2026-06-03', 'f'.repeat(64));
  db.close();
  fs.renameSync(path.join(w.backups, 'made'), other);
  w.now = new Date(2026, 6, 20, 3);
  w.write();
  const late = backupNow(w.store.db, w.backups, { now: w.now, whole });
  const r = await tidy(w, late.name);
  assert.deepEqual(r.pruned, [`${h.name}.zst`]);
  assert.ok(w.names().some((f) => /-e999-/.test(f)), 'nothing else holds what is in it');
  assert.ok(w.names().some((f) => f === `${early.name}.zst`), 'a night among the newest seven stays, however old');
});

test('a disk that fills up while a backup is packed: the unpacked one stays, and the next time goes on', async (t) => {
  const w = real(tempDir('backup-full'), 'a');
  const n = w.night(2);
  const m = t.mock.method(fs, 'fsyncSync', () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); });
  await assert.rejects(tidy(w, n.name), /ENOSPC/);
  m.mock.restore();
  assert.deepEqual(fs.readdirSync(w.backups), [n.name]);
  assert.deepEqual((await tidy(w, n.name)).packed, [`${n.name}.zst`]);
});

test('restore puts a packed backup back, also by the name it had before it was packed, and refuses a damaged one', async () => {
  const dir = tempDir('backup-packed-back');
  const root = path.join(dir, 'keys');
  const start = (o = {}) => startTestDaemon('packed-back', { dataDir: path.join(dir, 'data'), keyDir: undefined, keysRoot: root, backup: false, ...o });
  let d = await start();
  let saved;
  try {
    d.store.createProject(DAEMON, { id: 'before', title: 'Made up' });
    saved = await d.backup();
    d.store.createProject(DAEMON, { id: 'after', title: 'Made up' });
  } finally { await d.stop(); }
  assert.match(saved.name, /-hand\.db\.zst$/);
  const file = path.join(dir, 'data', 'backups', saved.name);
  const bytes = fs.readFileSync(file);
  const back = (backup) => restore({ dataDir: path.join(dir, 'data'), backup, root, replace: true });
  fs.writeFileSync(file, bytes.subarray(0, bytes.length - 100));
  const bad = await back(saved.name);
  assert.equal(bad.code, 2);
  assert.match(bad.lines.join(' '), /This backup cannot be used: it is not all there.*Nothing was changed/);
  fs.writeFileSync(file, bytes);
  const good = await back(saved.name.replace(/\.zst$/, ''));
  assert.equal(good.code, 0, good.lines.join('\n'));
  d = await start();
  try { assert.deepEqual(d.store.listProjects().map((p) => p.id), ['before']); } finally { await d.stop(); }
  const listed = await restore({ dataDir: path.join(dir, 'data'), root });
  assert.match(listed.lines.join('\n'), new RegExp(`${saved.name}.*made by hand`));
});
