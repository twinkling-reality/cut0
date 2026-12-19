// Backups: VACUUM INTO a private folder while the daemon runs, only when the log has new events,
// the newest seven kept; a backup holds the whole chained log; one put back by hand needs --accept-log
// because the head kept in the key folder is newer (cut0 restore settles that: restore.test.mjs). A
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { tmpDir, startTestDaemon, request, tool, mint, bearer, ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { backupNow, backupsSeen, listBackups, nextRun, nightMissed, scheduleBackups } from '../src/backup.mjs';
import { openStore } from '../src/store.mjs';

const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };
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
    assert.deepEqual({ ...eventsIn(file) }, { n: head, head });
    assert.match(b.line, new RegExp(`Backed up ${head} events`));
    // The copy verifies with the daemon's key.
    const key = Buffer.from(fs.readFileSync(path.join(d.keyDir, 'log.key'), 'utf8').trim(), 'hex');
    const copy = path.join(dir, 'copy.db');
    fs.copyFileSync(file, copy);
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
    for (const k of listBackups(path.join(dataDir, 'backups'))) assert.equal(eventsIn(path.join(dataDir, 'backups', k.name)).head, k.head);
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
    saved = d.backup();
    const lane = await mint(d, 'lane-later');
    ok(await tool(d, lane, 'propose', { project: 'demo', claims: [{ subject: 'project', predicate: 'mood', value: 'calm' }] }));
  } finally {
    await d.stop();
  }
  for (const f of ['cut0.db', 'cut0.db-wal', 'cut0.db-shm']) fs.rmSync(path.join(dataDir, f), { force: true });
  fs.copyFileSync(path.join(dataDir, 'backups', saved.name), path.join(dataDir, 'cut0.db'));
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
  db.exec('CREATE TABLE events (id INTEGER PRIMARY KEY, kind TEXT)');
  const t0 = Date.UTC(2026, 0, 1);
  for (let i = 1; i <= 9; i++) {
    db.prepare('INSERT INTO events (kind) VALUES (?)').run('x');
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
  db.exec('CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, time TEXT)');
  const add = (t) => db.prepare('INSERT INTO events (time) VALUES (?)').run(t.toISOString());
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
