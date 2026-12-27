// An older cut0 started by mistake on the data folder of a running one finds the port taken and ends,
// but has made tables and triggers in its own shape before that. The running one notices, and builds
// them from its log again; a start after it does too. Made-up data in the system temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { startTestDaemon, ownerPost, request, bearer } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';

// What the older one leaves: a table with columns missing, a table of its own, a trigger that knows
// fewer kinds of event, and what it read into a table that looks the same.
function older(d) {
  const db = new DatabaseSync(path.join(d.dataDir, 'cut0.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('BEGIN IMMEDIATE');
  db.exec(`CREATE TABLE IF NOT EXISTS comments (event INTEGER PRIMARY KEY, post TEXT NOT NULL, time TEXT NOT NULL, author TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE asks_then AS SELECT id, event, time, project, lane, role, scene, branch, text, status FROM agent_asks;
    DROP TABLE agent_asks;
    ALTER TABLE asks_then RENAME TO agent_asks;
    DROP TRIGGER events_kinds;
    CREATE TRIGGER events_kinds BEFORE INSERT ON events WHEN NEW.kind NOT IN ('project', 'agent_ask') BEGIN SELECT RAISE(ABORT, 'a kind made up later'); END;
    UPDATE projects SET title = 'read by the older one';`);
  db.exec('COMMIT');
  db.close();
}
const shape = (d) => d.store.db.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name").all().map((r) => ({ ...r }));
const ask = async (d, body) => { const r = await ownerPost(d, 'ask_agent', { project: 'harbour', ...body }); return { status: r.status, ref: r.json?.ref, text: r.text }; };
const look = async (d) => (await request(`${d.api}/api/status`, { headers: bearer(d.leadToken) })).status;
// What cut0 writes into its log file.
let lines = [];
console.log = (time, ...a) => { lines.push(a.join(' ')); };
const start = (o) => startTestDaemon('tables-kept', { ...o, quiet: false });
const folder = (name) => { const dir = tempDir(name); return { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys') }; };
const NOTICE = /^Something else made the tables of this data folder again while cut0 was running/;

test('the running cut0 notices before its next write and its next answer, says so once, and loses nothing', async () => {
  const o = folder('tables-running');
  lines = [];
  const d = await start(o);
  try {
    d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
    const one = await ask(d, { text: 'open on the water' });
    assert.equal(one.status, 201, one.text);
    const was = shape(d);
    const said = () => lines.filter((l) => NOTICE.test(l)).length;
    older(d);
    // A write from inside, as the jobs do.
    d.store.createProject(DAEMON, { id: 'pier', title: 'Made up too' });
    assert.equal(said(), 1);
    assert.deepEqual(shape(d), was);
    older(d);
    const two = await ask(d, { text: 'hold the last frame' });
    assert.equal(two.status, 201, two.text);
    assert.equal(said(), 2);
    older(d);
    assert.equal(await look(d), 200);
    assert.deepEqual(shape(d), was, 'a look is enough');
    assert.equal((await ask(d, { take_back: one.ref })).status, 201, 'a kind of event that the older one did not know');
    assert.equal(said(), 3);
    assert.equal(d.store.db.prepare("SELECT title FROM projects WHERE id = 'harbour'").get().title, 'Made up');
    assert.deepEqual(d.store.rebuildViews().changed, []);
    assert.equal(d.store.verifyChain().ok, true);
    assert.equal(said(), 3, 'what cut0 makes itself is not taken for another\'s');
  } finally { await d.stop(); }
});

test('what the older one left is never remembered as right, also when nothing asked again before the stop', async () => {
  const o = folder('tables-stop');
  lines = [];
  let d = await start(o);
  d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  const was = shape(d);
  older(d);
  // As an open board has it done.
  assert.equal(d.store.verifyChain().ok, true);
  assert.deepEqual(d.store.writeCheckpoint(), { ok: false });
  await d.stop();
  d = await start(o);
  try {
    assert.equal(d.store.fastPath, false);
    assert.deepEqual(shape(d), was);
    const r = await ask(d, { text: 'open on the water' });
    assert.equal(r.status, 201, r.text);
  } finally { await d.stop(); }
  // And what follows starts fast again.
  d = await start(o);
  assert.equal(d.store.fastPath, true);
  await d.stop();
});

test('a backup, a rebuild and the first event of a later format are cut0\'s own', async () => {
  lines = [];
  const d = await start(folder('tables-own'));
  try {
    d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
    const k = await ask(d, { text: 'open on the water' });
    await d.backup();
    assert.equal((await ask(d, { take_back: k.ref })).status, 201);
    d.store.rebuildViews();
    assert.throws(() => d.store.atomic(() => { d.store.rebuild(); throw new Error('made up'); }), /made up/);
    assert.equal(await look(d), 200);
    assert.equal(d.store.verifyChain().ok, true);
    assert.equal(d.store.writeCheckpoint().ok, true);
    assert.deepEqual(lines.filter((l) => NOTICE.test(l)), []);
  } finally { await d.stop(); }
});

test('events changed along with the tables are found then, and nothing more is written to that log', async () => {
  lines = [];
  const d = await start(folder('tables-events'));
  try {
    d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
    const db = new DatabaseSync(path.join(d.dataDir, 'cut0.db'));
    db.exec("DROP TRIGGER events_no_update; UPDATE events SET payload = replace(payload, 'Made up', 'Changed') WHERE kind = 'project' AND ref = 'harbour'");
    db.close();
    await look(d);
    assert.match(lines.find((l) => /THE LOG IS BROKEN/.test(l)) ?? lines.join('\n'), /does not hold together at event \d+, so cut0 writes nothing more to it/);
    assert.throws(() => d.store.createProject(DAEMON, { id: 'pier', title: 'Made up' }), /does not hold together/);
    assert.equal(d.store.db.prepare("SELECT title FROM projects WHERE id = 'harbour'").get().title, 'Made up');
  } finally { await d.stop(); }
});

test('an older copy put into the folder while it runs: what is gone is said, not that nothing is', async () => {
  const at = folder('tables-older-copy');
  const d = await start(at);
  try {
    d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
    const old = path.join(at.dataDir, '..', 'old.db');
    const file = path.join(at.dataDir, 'cut0.db');
    const from = new DatabaseSync(file, { readOnly: true });
    await backup(from, old);
    from.close();
    const then = d.store.db.prepare('SELECT max(id) AS n FROM events').get().n;
    for (let i = 0; i < 3; i++) d.store.createProject(DAEMON, { id: `later-${i}`, title: 'Made up' });
    const now = d.store.db.prepare('SELECT max(id) AS n FROM events').get().n;
    assert.ok(now > then, `${then} to ${now}`);
    lines = [];
    const copy = new DatabaseSync(old, { readOnly: true });
    await backup(copy, file);
    copy.close();
    await look(d);
    const said = lines.filter((l) => NOTICE.test(l));
    assert.equal(said.length, 1, lines.join('\n'));
    assert.match(said[0], new RegExp(`it had ${now} events and has ${then}`));
    assert.doesNotMatch(said[0], /nothing is lost/);
  } finally { await d.stop(); }
});
