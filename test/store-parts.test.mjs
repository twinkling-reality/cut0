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
    const { chain, views } = await s.checkInParts(small);
    assert.equal(views, undefined, 'the tables of such a log are not touched');
    assert.equal(chain.ok, false);
    assert.ok([id, id + 1].includes(chain.bad), `event ${id}: ${chain.bad}`);
    assert.deepEqual(chain, s.verifyChain(), `event ${id}: said as the one pass from the start says it`);
    assert.throws(() => s.createProject(DAEMON, { id: 'more', title: 'More' }), /does not hold together/);
    s.close();
  }
  // Of several the first one, whichever part is read first; one that is gone; and one from before the key after it.
  for (const [sql, bad] of [
    ["UPDATE events SET payload = '{}' WHERE id IN (150, 300, 303, 500)", 150], ['DELETE FROM events WHERE id = 140', 141], ['DELETE FROM events WHERE id BETWEEN 71 AND 140', 141],
    ["UPDATE events SET hash = 'x' WHERE id IN (71, 72)", 71],
  ]) {
    const { s } = copy((db) => db.exec(sql));
    assert.equal((await s.checkInParts(small)).chain.bad, bad, sql);
    assert.equal(s.verifyChain().bad, bad, sql);
    s.close();
  }
});

test('a table that is not as the log says is put right and named, also one that measurements are in', async () => {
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
    ["UPDATE search_private SET text = 'other words' WHERE rowid = 2", 'search_private'],
    ['DELETE FROM moment_search WHERE rowid = 3', 'moment_search'],
  ]) {
    const big = copy((db) => db.exec(sql));
    const r = await big.s.checkInParts(small);
    assert.deepEqual(r.views(), { changed: [table] });
    assert.deepEqual(big.said, [`The table ${table} is made again from the log: it is not as the log says.`]);
    assert.deepEqual(fs.readdirSync(ROOT).filter((f) => f.startsWith(`${path.basename(big.file)}-made`)), []);
    assert.deepEqual((await big.s.checkInParts(small)).views(), { changed: [] }, `${table} after`);
    assert.deepEqual(big.s.rebuildViews().changed, []);
    big.s.close();
  }
});

// Every row of the tables that measurements are in, in the order it stands in.
const rowsOf = (s) => ['runs', 'observations', 'search', 'search_private', 'moment_search'].map((t) => s.db.prepare(`SELECT * FROM main.${t} ORDER BY rowid`).all());
test('such a table is filled in the order of the log, from parts of any size, as the one pass fills it, and is searched and written to as before', async () => {
  const plain = copy();
  plain.s.rebuildViews();
  const want = rowsOf(plain.s);
  const found = (s) => s.db.prepare("SELECT ref, type, text FROM search WHERE search MATCH 'quiet OR made' ORDER BY rank, rowid").all();
  const hits = found(plain.s);
  assert.ok(hits.length > 1 && want.every((rows) => rows.length > 10), JSON.stringify(want.map((r) => r.length)));
  plain.s.close();
  for (const part of [7, 70, 400, 5000]) {
    const { s, steps } = copy((db) => db.exec("DELETE FROM observations; DELETE FROM runs WHERE rowid % 3 = 0; DELETE FROM search; DELETE FROM search_private WHERE rowid > 3; UPDATE moment_search SET text = 'x' WHERE rowid = 2"));
    const r = await s.checkInParts({ from: 1, threads: 4, part });
    assert.deepEqual(r.views().changed.sort(), ['moment_search', 'observations', 'runs', 'search', 'search_private']);
    assert.deepEqual(rowsOf(s), want, `parts of ${part}`);
    assert.deepEqual(found(s), hits);
    const build = steps.filter(([w]) => w === 'build').map(([, done, total]) => [done, total]);
    assert.ok(build.length && build.every(([done, total], i) => total === END.events && done <= total && (!i || done >= build[i - 1][0])), JSON.stringify(build));
    s.ownerWords({ project: 'film', text: 'one more thing', subject: null });
    assert.deepEqual(s.rebuildViews().changed, []);
    s.close();
  }
});

test('a search of the rules finds them also after their tables were filled from the parts, and a table where it does not is found', async () => {
  const rules = (s) => s.searchPrecedents({ phrasings: ['breathe'], project: 'film' }).map((p) => p.id);
  const whole = copy();
  const want = rules(whole.s);
  assert.ok(want.length > 1, want.join());
  whole.s.close();
  for (const [how, change] of [
    ['a table of an earlier version', (db) => db.exec('ALTER TABLE projects DROP COLUMN last_worked')],
    ['a rule that is not in it', (db) => db.exec('DELETE FROM precedent_search WHERE rowid = (SELECT max(rowid) FROM precedent_search)')],
    // What cut0 itself left so far.
    ['its rows with other numbers', (db) => db.exec(`CREATE TEMP TABLE was AS SELECT * FROM precedent_search ORDER BY rowid; DELETE FROM precedent_search;
      INSERT INTO precedent_search SELECT * FROM was`)],
  ]) {
    for (const inParts of [true, false]) {
      const { s } = copy(change, { checksNext: true });
      const r = inParts ? await s.checkInParts(small) : null;
      if (inParts) r.views(); else { s.verifyChain(); s.rebuildViews(); }
      assert.deepEqual(rules(s), want, `${how}, ${inParts ? 'in parts' : 'in one pass'}`);
      s.close();
    }
  }
});

test('what a start that was cut off left of filling its tables is in nobody\'s way', async () => {
  const { s, file } = copy((db) => db.exec("DELETE FROM holds; DELETE FROM runs"));
  for (const f of ['-made', '-made-1', '-made-7', '-made-journal']) fs.writeFileSync(file + f, 'cut off');
  assert.deepEqual((await s.checkInParts(small)).views().changed.sort(), ['holds', 'runs']);
  assert.deepEqual(fs.readdirSync(ROOT).filter((f) => f.startsWith(`${path.basename(file)}-made`)), []);
  s.close();
});

test('a table made another way, or with something hung on it, is made again', async () => {
  const how = (s) => JSON.stringify(s.db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name').all());
  const plain = copy();
  const want = how(plain.s);
  plain.s.close();
  for (const [sql, changed] of [
    ['CREATE TRIGGER put_on AFTER INSERT ON tokens BEGIN DELETE FROM holds; END', []],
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
  // One with another column is made anew as it is opened, and told.
  const wide = copy((db) => db.exec('ALTER TABLE claims ADD COLUMN extra TEXT'), { checksNext: true });
  assert.deepEqual(wide.said, ['A table was made in another way than this cut0 makes it, as before an update, and is filled again from the log: claims.']);
  assert.deepEqual((await wide.s.checkInParts(small)).views(), { changed: [] });
  assert.equal(how(wide.s), want);
  assert.deepEqual(wide.s.rebuildViews().changed, []);
  wide.s.close();
  // Something else under the name of one, also of one that measurements are in.
  for (const t of ['claims', 'runs']) {
    const { s } = copy((db) => db.exec(`DROP TABLE ${t}; CREATE VIEW ${t} AS SELECT 1 AS id`), { checksNext: true });
    (await s.checkInParts(small)).views();
    assert.equal(how(s), want, t);
    assert.deepEqual(s.rebuildViews().changed, [], t);
    s.close();
  }
  // One that measurements are in as well.
  const { s, said } = copy((db) => db.exec('CREATE TRIGGER put_on AFTER INSERT ON runs BEGIN DELETE FROM holds; END'));
  assert.deepEqual((await s.checkInParts(small)).views(), { changed: [] });
  assert.deepEqual(said, ['The table runs is made again from the log: it was made in another way.']);
  assert.deepEqual(s.rebuildViews().changed, []);
  assert.equal(how(s), want);
  s.close();
});

test('after an update the tables measurements are in stay, and the others are filled by the check that comes next', async () => {
  const plain = copy();
  const want = plain.s.snapshot();
  plain.s.close();
  const many = (s) => ['runs', 'observations', 'search', 'search_private', 'moment_search', 'projects', 'claims'].map((t) => s.db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n);
  // As an older cut0 left it, from before there was a table of place names.
  const { s, steps } = copy((db) => db.exec('DROP TABLE place_names'), { checksNext: true });
  assert.deepEqual(many(s), [...['runs', 'observations', 'search', 'search_private', 'moment_search'].map((t) => want[t].length), 0, 0]);
  assert.deepEqual((await s.checkInParts(small)).views(), { changed: [] }, 'nobody changed them');
  assert.deepEqual(s.snapshot(), want);
  assert.deepEqual(steps.filter(([w]) => w === 'build'), [], 'the log was not gone through one by one');
  assert.deepEqual(s.rebuildViews().changed, []);
  s.close();
  // From before the words of private records had a place of their own: they are moved there, and nothing is filled
  // again, whether somebody checks next or not.
  const beside = 'INSERT INTO search SELECT * FROM search_private; DROP TABLE search_private';
  assert.ok(want.search_private.length > 10 && want.search.every((r) => r.class === 'D'));
  for (const checksNext of [true, false]) {
    const moved = copy((db) => db.exec(beside), { checksNext });
    assert.deepEqual(moved.s.snapshot(), want);
    assert.deepEqual((await moved.s.checkInParts(small)).views(), { changed: [] });
    assert.deepEqual([moved.said, moved.steps.filter(([w]) => w === 'build')], [[], []]);
    moved.s.close();
  }
  // The one pass fills them as well, and so does a store that nobody checks next.
  const short = copy((db) => db.exec('DROP TABLE place_names'), { checksNext: true });
  assert.equal(await short.s.checkInParts(), null);
  assert.deepEqual(short.s.rebuildViews(), { changed: [] });
  assert.deepEqual(short.s.snapshot(), want);
  short.s.close();
  const alone = copy((db) => db.exec('DROP TABLE place_names'));
  assert.deepEqual(alone.s.snapshot(), want);
  alone.s.close();
  // One of the big tables in an older shape is made again too, whatever its shape was, and the others stay.
  for (const sql of ['DROP TABLE place_names; ALTER TABLE runs ADD COLUMN extra TEXT', 'ALTER TABLE runs DROP COLUMN version', 'ALTER TABLE runs ADD COLUMN extra TEXT', 'ALTER TABLE runs RENAME COLUMN tool TO made_with']) {
    const older = copy((db) => db.exec(sql), { checksNext: true });
    assert.deepEqual(many(older.s), [0, ...['observations', 'search', 'search_private', 'moment_search'].map((t) => want[t].length), 0, 0], sql);
    assert.deepEqual((await older.s.checkInParts(small)).views(), { changed: [] }, sql);
    assert.deepEqual(older.s.snapshot(), want);
    assert.deepEqual(older.s.rebuildViews(), { changed: [] });
    older.s.close();
    // And by a store that nobody checks next.
    const alone = copy((db) => db.exec(sql));
    assert.deepEqual(alone.s.snapshot(), want, sql);
    alone.s.close();
  }
});

test('a data folder with any name is checked in parts: an apostrophe, a per cent sign, a hash, a question mark', async () => {
  for (const name of ["Someone's film", '100% done', 'cut #2', 'which one?', 'a "quoted" ; name', 'café 東京']) {
    const dir = path.join(ROOT, name);
    fs.mkdirSync(dir);
    const file = path.join(dir, 'cut0.db');
    fs.copyFileSync(BASE, file);
    const db = new DatabaseSync(file);
    db.exec('DELETE FROM holds');
    db.close();
    const said = [];
    const s = openStore(file, { key: KEY, log: (l) => said.push(l) });
    const r = await s.checkInParts(small);
    assert.deepEqual(said, [], name);
    assert.deepEqual(r?.views().changed, ['holds'], name);
    assert.deepEqual(s.rebuildViews().changed, [], name);
    s.close();
  }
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
