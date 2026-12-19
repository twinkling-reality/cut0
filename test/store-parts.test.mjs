// The check of a long log at a start, done in parts by several threads (src/store-parts.mjs): it finds
// what the one long pass finds (verifyChain, rebuildViews), and leaves tables that are as the log says
// as they are. Made-up data in the system temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { tempDir } from './temp-folder.mjs';
import { makeRealSize } from './real-size-made.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { createStory } from '../src/story.mjs';
import { createScenePlans } from '../src/scene-plan.mjs';

const KEY = crypto.createHash('sha256').update('a made-up key').digest();
const ROOT = tempDir('store-parts');
const BASE = path.join(ROOT, 'base.db');
const END = {};
{
  const s = openStore(BASE, { key: KEY });
  createStory({ store: s, previews: null });
  createScenePlans({ store: s });
  makeRealSize(s, { size: { clips: 12, parts: 2, versions: 2, shots: 4, rules: 4, reads: 2 } });
  const asset = s.db.prepare("SELECT id FROM assets WHERE type = 'video' LIMIT 1").get().id;
  // Texts that no table gives back as they were written, words in other scripts, and a number that is whole.
  const run = s.startRun(extractorActor('speech', 'made', '1'), 'film', { asset, params: { words: 'a\ud800b' } });
  s.observe(run, ['half \ud83c sign', 'a zero\0 in it', 'un café 東京 🎬', 'plain words'].map((text, i) => ({ name: 'speech.text', class: i % 2 ? 'P' : 'D', about: { asset, in: `${i}`, out: `${i + 1}` }, text, value: { text, words: [] } })));
  const lane = agentActor('lane-a', { tool: 'made', version: '1' });
  const claims = s.propose(lane, 'film', ['calm', 'loud'].map((value) => ({ subject: { asset, in: 1, out: 2 }, predicate: 'mood', value, confidence: 0.5 })));
  s.ownerVerdict({ target: claims[0], verdict: 'pick' });
  s.ownerWords({ project: 'film', text: 'keep the quiet part', subject: { asset, in: 1, out: 2 } });
  s.hold(lane, { asset, hold: [[0, 1]] });
  s.checkpoint(lane, { done: 'x', next: 'y', cursor: 3 });
  s.mintToken(DAEMON, { lane: 'lane-a', scopes: ['read'] });
  s.createProject(DAEMON, { id: 'second', title: 'Second' });
  Object.assign(END, { events: s.head().id, head: s.head().hash });
  s.close();
}
let n = 0;
// A copy of that log, changed from outside as a program with the file open could.
function copy(change = null, opts = {}) {
  const file = path.join(ROOT, `c${++n}.db`);
  fs.copyFileSync(BASE, file);
  if (change) {
    const db = new DatabaseSync(file);
    for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER ${t.name}`);
    change(db);
    db.close();
  }
  const steps = [];
  const said = [];
  const s = openStore(file, { key: KEY, onStep: (...a) => steps.push(a), log: (l) => said.push(l), ...opts });
  steps.length = 0;
  return { s, file, steps, said };
}
// Small parts, so that every table and the log have several.
const small = { from: 1, threads: 3, part: 70 };

test('a log that is whole and its tables: the same answer as the one pass, and nothing is written', async () => {
  const { s, file, steps, said } = copy();
  assert.ok(END.events > 500, String(END.events));
  const before = s.db.prepare('PRAGMA data_version').get().data_version;
  const r = await s.checkInParts(small);
  assert.deepEqual(said, []);
  assert.deepEqual(r.chain, { ok: true, events: END.events, head: END.head, keyed: true });
  const wal = fs.statSync(`${file}-wal`).size;
  assert.deepEqual(r.views(), { changed: [] });
  assert.equal(fs.statSync(`${file}-wal`).size, wal, 'no table was made again');
  assert.equal(s.db.prepare('PRAGMA data_version').get().data_version, before);
  // It says how far it is, up to the end of both.
  const of = (what) => steps.filter(([w]) => w === what);
  assert.deepEqual(of('check').at(-1).slice(1).every((x) => x <= END.events), true);
  assert.equal(of('compare').at(-1)[1], of('compare').at(-1)[2]);
  assert.deepEqual(of('build'), []);
  assert.deepEqual(s.verifyChain(), r.chain);
  assert.deepEqual(s.rebuildViews().changed, [], 'the one pass finds the tables the same');
  s.close();
});

test('an event that was changed, taken out or put in is found wherever it is, and the one pass names it', async () => {
  const at = [1, 2, 70, 71, 72, 200, END.events - 1, END.events];
  const ways = [
    (id) => (db) => db.prepare("UPDATE events SET payload = replace(payload, '\"', ' \"') WHERE id = ?").run(id),
    (id) => (db) => db.prepare("UPDATE events SET hash = ? WHERE id = ?").run('0'.repeat(64), id),
    (id) => (db) => db.prepare('UPDATE events SET prev = ? WHERE id = ?').run('1'.repeat(64), id),
    (id) => (db) => db.prepare('UPDATE events SET schema = 1 WHERE id = ?').run(id),
  ];
  for (const [i, id] of at.entries()) {
    const { s } = copy(ways[i % ways.length](id));
    assert.equal(await s.checkInParts(small), null, `event ${id}`);
    const one = s.verifyChain();
    assert.equal(one.ok, false);
    assert.ok([id, id + 1].includes(one.bad), `event ${id}: ${one.bad}`);
    s.close();
  }
  const { s } = copy((db) => db.exec('DELETE FROM events WHERE id = 140'));
  assert.equal(await s.checkInParts(small), null);
  assert.equal(s.verifyChain().ok, false);
  s.close();
});

test('a small table that is not as the log says is put right and named; measurements are left to the one pass', async () => {
  const { s, file } = copy((db) => db.exec("UPDATE claims SET status = 'accepted'; DELETE FROM holds; UPDATE projects SET last_worked = 'never'"));
  const r = await s.checkInParts(small);
  assert.deepEqual(r.views().changed.sort(), ['claims', 'holds', 'projects']);
  assert.equal(fs.existsSync(`${file}-made`), false);
  assert.deepEqual((await s.checkInParts(small)).views(), { changed: [] });
  assert.deepEqual(s.rebuildViews().changed, []);
  s.close();
  for (const [sql, table] of [
    ["UPDATE observations SET value = '{}' WHERE rowid = 90", 'observations'], ['DELETE FROM runs WHERE rowid = 1', 'runs'],
    ["INSERT INTO search (text, ref, type, project, class, asset) VALUES ('put in', 'c1', 'claim', 'film', 'D', NULL)", 'search'],
    ['DELETE FROM moment_search WHERE rowid = 3', 'moment_search'],
  ]) {
    const big = copy((db) => db.exec(sql));
    assert.equal(await big.s.checkInParts(small), null, table);
    assert.deepEqual(big.s.verifyChain().ok, true);
    assert.deepEqual(big.s.rebuildViews().changed, [table]);
    assert.deepEqual((await big.s.checkInParts(small)).views(), { changed: [] }, `${table} after`);
    big.s.close();
  }
});

test('a table made another way, or with something hung on it, is made again', async () => {
  const how = (s) => JSON.stringify(s.db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name').all());
  const plain = copy();
  const want = how(plain.s);
  plain.s.close();
  for (const [sql, changed] of [
    ['ALTER TABLE claims ADD COLUMN extra TEXT', ['claims']], ['CREATE TRIGGER put_on AFTER INSERT ON tokens BEGIN DELETE FROM holds; END', []],
    ['CREATE INDEX put_on ON claims (value)', []], ['ALTER TABLE post_comments RENAME TO comments; ALTER TABLE comments RENAME TO post_comments', []],
  ]) {
    const { s } = copy((db) => db.exec(sql));
    assert.notEqual(how(s), want, sql);
    assert.deepEqual((await s.checkInParts(small)).views(), { changed }, sql);
    assert.equal(how(s), want, `${sql}, after`);
    // It goes on as after any start: what is written next lands in the tables, and they are still the log's.
    s.hold(agentActor('lane-a', { tool: 'made', version: '1' }), { path: '/made-up/new.mov', hold: true });
    assert.deepEqual(s.rebuildViews().changed, []);
    s.close();
  }
  // One that measurements are in is left to the one pass.
  const { s, said } = copy((db) => db.exec('CREATE TRIGGER put_on AFTER INSERT ON runs BEGIN DELETE FROM holds; END'));
  assert.equal(await s.checkInParts(small), null);
  assert.deepEqual(said, ['The tables are made again from the log: the table runs was made in another way.']);
  s.verifyChain();
  s.rebuildViews();
  assert.equal(how(s), want);
  s.close();
});

test('after an update the tables measurements are in stay, and the others are filled by the check that comes next', async () => {
  const plain = copy();
  const want = plain.s.snapshot();
  plain.s.close();
  const many = (s) => ['runs', 'observations', 'search', 'moment_search', 'projects', 'claims'].map((t) => s.db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n);
  // As an older cut0 left it, from before there was a table of place names.
  const { s, steps } = copy((db) => db.exec('DROP TABLE place_names'), { checksNext: true });
  assert.deepEqual(many(s), [...['runs', 'observations', 'search', 'moment_search'].map((t) => want[t].length), 0, 0]);
  assert.deepEqual((await s.checkInParts(small)).views(), { changed: [] }, 'nobody changed them');
  assert.deepEqual(s.snapshot(), want);
  assert.deepEqual(steps.filter(([w]) => w === 'build'), [], 'the log was not gone through one by one');
  assert.deepEqual(s.rebuildViews().changed, []);
  s.close();
  // The one pass fills them as well, and so does a store that nobody checks next.
  const short = copy((db) => db.exec('DROP TABLE place_names'), { checksNext: true });
  assert.equal(await short.s.checkInParts(), null);
  assert.deepEqual(short.s.rebuildViews(), { changed: [] });
  assert.deepEqual(short.s.snapshot(), want);
  short.s.close();
  const alone = copy((db) => db.exec('DROP TABLE place_names'));
  assert.deepEqual(alone.s.snapshot(), want);
  alone.s.close();
  // One of the big tables in an older shape goes with the others.
  const older = copy((db) => db.exec('DROP TABLE place_names; ALTER TABLE runs ADD COLUMN extra TEXT'), { checksNext: true });
  assert.deepEqual(many(older.s), [0, 0, 0, 0, 0, 0]);
  assert.equal(await older.s.checkInParts(small), null);
  assert.deepEqual(older.s.rebuildViews(), { changed: [] });
  assert.deepEqual(older.s.snapshot(), want);
  older.s.close();
});

test('a short log is left to the one pass, and so is one that something else writes to meanwhile', async () => {
  const { s, file } = copy();
  assert.equal(await s.checkInParts(), null);
  const other = new DatabaseSync(file);
  const asked = s.checkInParts(small);
  other.exec("UPDATE lanes SET cursor = 9 WHERE name = 'lane-a'");
  assert.equal(await asked, null);
  other.close();
  s.close();
});
