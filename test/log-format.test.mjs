// Going back to an older cut0: it can read all of the log until the first event that it would read
// wrongly. That event is written together with the log's format, and with words that an older cut0
// meets even if it knows of no formats. Made-up logs in the system temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startTestDaemon, ownerPost, BIN_DIR, ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { openStore, DAEMON } from '../src/store.mjs';
import { newerLog } from '../src/log-check.mjs';
import { unpack } from '../src/packed.mjs';
import { LOG_FORMAT, formatOf } from '../src/log-format.mjs';
import { restore } from '../src/restore.mjs';

const OWNER = { actor: 'owner', type: 'owner', proof: null };
const ask = (store, payload, env = {}) => store.appendEvents([{ env: { ...OWNER, project: 'harbour', ref: (id) => `k${id}`, class: 'D', ...env }, kind: 'agent_ask', payload }])[0];
const formats = (db) => db.prepare("SELECT id, payload FROM events WHERE kind = 'log_format' ORDER BY id").all().map((e) => [e.id, JSON.parse(e.payload).format]);
// What a cut0 from before the format finds first, in a log it opens: what its statements on comments say.
const olderSays = (db) => ['INSERT INTO comments (event, post, time, author, data) VALUES (?, ?, ?, ?, ?)', 'SELECT * FROM comments WHERE post = ?', 'SELECT * FROM comments']
  .map((sql) => { try { db.prepare(sql); return null; } catch (e) { return e.message; } });
const REFUSES = /^no such column: cut0 will not start\. A newer cut0 wrote this log, and this older one cannot read all of it\..*\(git pull\).*docs\/how-to\/update\.md says how\.$/;

test('which events an older cut0 would read wrongly', () => {
  const two = [
    ['agent_ask', 'owner', { take_back: 'k3' }], ['agent_ask', 'owner', { text: 'made up', shot_back: { clip: 'a1' } }],
    ['agent_ask_reply', 'daemon', { asks: ['k3'] }], ['check', 'owner', { take_back: 'q3' }],
    ['check', 'owner', { measure: 'shot.kept' }], ['check', 'owner', { measure: 'part.locked' }],
  ];
  const one = [['agent_ask', 'owner', { text: 'made up' }], ['agent_ask_reply', 'agent', { asks: ['k3'] }], ['check', 'owner', { measure: 'shot.length' }], ['comment', 'owner', { text: 'made up' }], ['log_format', 'daemon', { format: 9 }]];
  assert.deepEqual(two.map((e) => formatOf(...e)), two.map(() => 2));
  assert.deepEqual(one.map((e) => formatOf(...e)), one.map(() => 1));
  assert.ok(LOG_FORMAT >= 2);
});

test('the format is written once, right before the first event that needs it, or not at all', () => {
  const store = openStore(path.join(tempDir('format-once'), 'cut0.db'));
  store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  const first = ask(store, { text: 'open on the water' });
  assert.deepEqual(formats(store.db), []);
  assert.ok(olderSays(store.db).every((m) => m === 'no such table: comments'), 'a table it makes itself');
  // A write that fails leaves neither.
  assert.throws(() => store.atomic(() => { ask(store, { take_back: first.ref }); throw new Error('made up'); }), /made up/);
  assert.deepEqual([formats(store.db), store.head().id], [[], first.id]);
  assert.ok(olderSays(store.db).every((m) => m === 'no such table: comments'));
  const back = ask(store, { take_back: first.ref });
  assert.deepEqual([formats(store.db), back.id], [[[first.id + 1, 2]], first.id + 2]);
  assert.equal(store.getAsk(first.ref).status, 'taken_back');
  for (const m of olderSays(store.db)) assert.match(m, REFUSES);
  ask(store, { take_back: ask(store, { text: 'hold the last frame' }).ref });
  assert.equal(formats(store.db).length, 1);
  assert.equal(store.verifyChain().ok, true);
  assert.deepEqual(store.rebuildViews().changed, []);
  store.close();
});

test('a log that holds such an event with no format noted is given one at the next start, and one that holds none is not', async () => {
  const dir = tempDir('format-start');
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys') };
  // A cut0 from between: it wrote such events, and no format.
  const clone = path.join(dir, 'clone');
  for (const f of ['bin', 'src', 'native', 'skills', 'package.json']) fs.cpSync(path.join(ROOT, f), path.join(clone, f), { recursive: true });
  const file = path.join(clone, 'src', 'store.mjs');
  const text = fs.readFileSync(file, 'utf8');
  const line = '    if (format > 1) noteFormat(db, append, { format });\n';
  assert.equal(text.split(line).length, 2);
  fs.writeFileSync(file, text.replace(line, ''));
  const { startDaemon } = await import(pathToFileURL(path.join(clone, 'src', 'daemon.mjs')));
  const once = async (fn = () => null, start = () => startTestDaemon('format', o)) => { const d = await start(); try { await fn(d); return { head: d.store.head().id, formats: formats(d.store.db), says: olderSays(d.store.db) }; } finally { await d.stop(); } };
  const between = (fn) => once(fn, () => startDaemon({ port: 0, quiet: true, binDir: BIN_DIR, pollMs: 100, loadLimit: Infinity, ...o }));
  let id;
  await between((d) => { d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' }); id = ask(d.store, { text: 'open on the water' }).ref; });
  assert.deepEqual((await once()).formats, []);
  const was = await between((d) => ask(d.store, { take_back: id }));
  assert.deepEqual([was.formats, was.says[2]], [[], 'no such table: comments']);
  for (let i = 0; i < 2; i++) {
    const now = await once();
    assert.deepEqual([now.head, now.formats], [was.head + 1, [[was.head + 1, 2]]]);
    for (const m of now.says) assert.match(m, REFUSES);
  }
});

test('comments an older cut0 kept under the old name are there, also after going back and forth', async () => {
  const dir = tempDir('format-names');
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys') };
  const file = path.join(o.dataDir, 'cut0.db');
  let post;
  const start = async (fn) => { const d = await startTestDaemon('format', o); try { return await fn(d); } finally { await d.stop(); } };
  const said = (d) => d.store.getPost(post).comments.map((c) => c.text);
  await start(async (d) => {
    d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
    post = d.store.addPost({ actor: 'lane-one', type: 'agent', tool: 'test', version: '1' }, { project: 'harbour', kind: 'document', title: 'Made up', body: 'made up' }).post.id;
    const r = await ownerPost(d, 'comment', { project: 'harbour', post, text: 'nice light' });
    assert.ok(r.status < 300, r.text);
  });
  // As the older one leaves it: its own table, beside the one it does not know.
  for (let i = 0; i < 2; i++) {
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE comments AS SELECT * FROM post_comments; DELETE FROM post_comments');
    db.close();
    fs.rmSync(path.join(o.keyDir, 'checkpoint.json'), { force: true });
    await start((d) => {
      assert.deepEqual(said(d), ['nice light']);
      assert.equal(d.store.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'comments'").get().n, 0);
    });
  }
  // Opened by a command, with no look at all of the log.
  const db = new DatabaseSync(file);
  db.exec('ALTER TABLE post_comments RENAME TO comments');
  db.close();
  const store = openStore(file);
  assert.equal(store.getPost(post).comments.length, 1);
  store.close();
});

test('a backup from before is one an older cut0 reads, and one from after tells it so too', async () => {
  const dir = tempDir('format-back');
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys') };
  const d = await startTestDaemon('format', o);
  d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  const k = ask(d.store, { text: 'open on the water' });
  const before = await d.backup();
  ask(d.store, { take_back: k.ref });
  const after = await d.backup();
  await d.stop();
  const says = (f) => { const db = new DatabaseSync(f, { readOnly: true }); try { return olderSays(db)[2]; } finally { db.close(); } };
  // As an older cut0 is given them: unpacked.
  const at = (b) => path.join(o.dataDir, `${b.name}.opened`);
  for (const b of [before, after]) await unpack(path.join(o.dataDir, 'backups', b.name), at(b));
  assert.equal(says(at(before)), 'no such table: comments');
  assert.match(says(at(after)), REFUSES);
  assert.match(newerLog(at(after), { format: 1 }), /events in format 2, where this cut0 reads up to 1\.$/);
  assert.equal(newerLog(at(before), { format: 1 }), null);
  const state = path.join(o.dataDir, 'work-folders', 'state.json');
  fs.mkdirSync(path.dirname(state), { recursive: true });
  fs.writeFileSync(state, JSON.stringify({ v: 1, files: { 'made-up.json': { size: 1 } }, previews: { wf1: 'kept' } }));
  assert.equal((await restore({ dataDir: o.dataDir, given: o.keyDir, backup: before.name, replace: true })).code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(state, 'utf8')), { v: 1, files: {}, previews: { wf1: 'kept' } }, 'the older one reads the version files saved since again');
  assert.equal(says(path.join(o.dataDir, 'cut0.db')), 'no such table: comments');
});

test('with the words for an older cut0 in the database: what SQLite still does to it, what it refuses, and the way round', async () => {
  const dir = tempDir('format-view');
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys') };
  const file = path.join(o.dataDir, 'cut0.db');
  const raw = (fn, at = file) => { const db = new DatabaseSync(at); try { return fn(db); } finally { db.close(); } };
  const view = (at) => raw((db) => db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'view' AND name = 'comments'").get().n, at);
  let d = await startTestDaemon('format', o);
  d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  ask(d.store, { take_back: ask(d.store, { text: 'open on the water' }).ref });
  const backup = await d.backup();
  await d.stop();

  const copy = path.join(dir, 'copy.db');
  for (const [sql, refused] of [
    ['ALTER TABLE projects ADD COLUMN made TEXT', false], ['CREATE TABLE made (id TEXT)', false], ['CREATE INDEX made ON projects (title)', false], ['DROP TABLE post_comments', false],
    ['VACUUM', false], [`VACUUM INTO '${path.join(dir, 'into.db')}'`, false], ['REINDEX', false], ['PRAGMA optimize', false],
    ['ALTER TABLE projects RENAME TO films', true], ['ALTER TABLE projects RENAME COLUMN title TO name', true], ['ALTER TABLE projects DROP COLUMN title', true],
  ]) {
    fs.copyFileSync(file, copy);
    raw((db) => {
      if (!refused) { db.exec(sql); return; }
      assert.throws(() => db.exec(sql), /^Error: error in view comments: no such column: cut0 will not start\./, sql);
      db.exec('DROP VIEW IF EXISTS comments');
      db.exec(sql);
    }, copy);
    assert.equal(raw((db) => db.prepare('PRAGMA integrity_check').get().integrity_check, copy), 'ok', sql);
  }
  assert.equal(view(path.join(dir, 'into.db')), 1, 'a copy says it too');

  // The view taken away, as for such a change: the next start puts it back, and writes nothing.
  const end = raw((db) => { db.exec('DROP VIEW comments'); return db.prepare('SELECT max(id) AS n FROM events').get().n; });
  for (const verifyFull of [false, true]) {
    d = await startTestDaemon('format', { ...o, verifyFull });
    assert.equal(d.store.head().id, end);
    await d.stop();
    assert.equal(view(), 1);
  }
  // A backup that has it is checked, put back and started on like any other.
  const r = await restore({ dataDir: o.dataDir, given: o.keyDir, backup: backup.name, replace: true });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(view(), 1);
  d = await startTestDaemon('format', o);
  assert.deepEqual([d.store.head().id, d.store.verifyChain().ok, d.store.rebuildViews().changed], [end, true, []]);
  await d.stop();
});
