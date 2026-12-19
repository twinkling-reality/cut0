// A disk that is full for a moment, for everything that keeps something beside the event log: the
// activity log, the jobs, the measuring of versions, what was typed, the batches and the list of paths
// no agent may see. Each says what was wrong, goes on once there is room, and loses nothing.
//
// The full disk is made up in SQLite itself, as in full-disk.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { openStore, extractorActor, DAEMON, OWNER, RESOURCES } from '../src/store.mjs';
import { createScheduler } from '../src/ingest/scheduler.mjs';
import { createOutputFilter } from '../src/door-filter.mjs';
import { keepHeard, sync } from '../src/claude-code/heard.mjs';
import { createVersionResults } from '../src/version-results.mjs';
import { trimJobs } from '../src/upkeep.mjs';
import { diskFull, waitsForRoom } from '../src/sqlite-safe.mjs';
import { tmpDir, startTestDaemon, ownerPost, waitFor, ROOT } from './helpers.mjs';

const FULL = /^(Error: )?database or disk is full$/;
let n = 0;
// No room for this kind of write on this table, until the function it returns is called.
function noRoom(db, table, op = 'INSERT') {
  const name = `made_up_full_${++n}`;
  db.exec(`CREATE TEMP TRIGGER ${name} BEFORE ${op} ON main.${table} BEGIN SELECT RAISE(ROLLBACK, 'database or disk is full'); END`);
  return () => db.exec(`DROP TRIGGER temp.${name}`);
}
function made(t) {
  const dir = tmpDir('full-disk-work');
  const store = openStore(path.join(dir, 'cut0.db'), { key: crypto.randomBytes(32) });
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  return { dir, store, db: store.db };
}
const ONE = Object.fromEntries(RESOURCES.map((r) => [r, 1]));
const until = async (what, ms = 5000) => { const t0 = Date.now(); while (!what()) { if (Date.now() - t0 > ms) throw new Error('it did not come'); await new Promise((r) => { setTimeout(r, 5); }); } };

test('a call that could not be kept says so in the words of the disk, and the next one is kept', (t) => {
  const { store, db } = made(t);
  const call = (key) => ({ key, time: '2026-01-02T03:04:05.000Z', lane: 'lane-a', via: 'made-up', tool: 'look' });
  const room = noRoom(db, 'calls');
  assert.throws(() => store.activity.external(call('one')), FULL);
  room();
  const a = store.activity.external(call('one'));
  const again = noRoom(db, 'call_links');
  const b = store.activity.external(call('two'));
  assert.throws(() => store.activity.link(a, b), FULL);
  again();
  assert.equal(store.activity.link(a, b), true);
  assert.equal(db.isTransaction, false);
});

test('old finished jobs that could not be taken away are said with the reason, and all still there', async (t) => {
  const { store, db } = made(t);
  for (let i = 0; i < 2; i++) store.finishJob(store.enqueueJob({ project: 'harbour', ref: 'a', kind: 'probe' }).id, 'done');
  db.exec("UPDATE jobs SET ended = '2020-01-01T00:00:00.000Z'");
  const room = noRoom(db, 'jobs', 'DELETE');
  await assert.rejects(trimJobs(db), FULL);
  room();
  assert.equal(db.prepare('SELECT count(*) AS n FROM jobs').get().n, 2);
  assert.equal(await trimJobs(db), 1);
});

test('a message the owner dropped is dropped at the next look when the first had no room', (t) => {
  const { store, db } = made(t);
  keepHeard(db, { key: 'k1', project: 'harbour', session: 's', time: '2026-01-02T03:04:05.000Z', text: 'made-up words' });
  store.appendEvents([{ env: { ...OWNER, class: 'P' }, kind: 'connector', payload: { source: 'claude-code', record: 'hd1', drop: true } }]);
  const room = noRoom(db, 'heard', 'UPDATE');
  assert.throws(() => sync(db), FULL);
  assert.equal(db.isTransaction, false);
  room();
  sync(db);
  assert.deepEqual({ ...db.prepare('SELECT text, dropped IS NOT NULL AS gone FROM heard').get() }, { text: null, gone: 1 });
});

test('a version made while the disk was full is measured once there is room', async (t) => {
  const { store, db } = made(t);
  const results = createVersionResults({ store });
  t.after(() => results.stop());
  const room = noRoom(db, 'version_results');
  const scene = store.sceneCreate?.(DAEMON, 'harbour', { name: 'Opening' })?.id ?? 'film';
  const lane = { actor: 'lane-a', type: 'agent' };
  const d = store.branchDraft(lane, 'harbour', { scene, label: 'one', rationale: 'made up', state: 'not built', ranges: [] });
  store.appendEvents([{ env: { ...lane, project: 'harbour', ref: (id) => `b${id}`, class: d.class }, kind: 'branch', payload: d.payload }]);
  results.soon();
  await new Promise((r) => { setTimeout(r, 50); });
  assert.equal(db.prepare('SELECT count(*) AS n FROM version_results').get().n, 0);
  room();
  store.words({ actor: 'relayed', type: 'agent', relayed_by: 'lane-a' }, { project: 'harbour', text: 'later' });
  results.soon();
  await until(() => db.prepare('SELECT count(*) AS n FROM version_results').get().n === 1);
});

test('a job whose start or end could not be written waits for room, and the others go on after it', async (t) => {
  const { store, db } = made(t);
  const jobs = ['a', 'b'].map((ref) => store.enqueueJob({ project: 'harbour', ref, kind: 'probe' }));
  const lines = [];
  const ran = [];
  let room = noRoom(db, 'jobs', 'UPDATE OF status');
  const s = createScheduler({
    store, log: (l) => lines.push(l), loadLimit: Infinity, pools: ONE, pollMs: 10, pressure: async () => 1,
    handlers: { probe: async (job) => { ran.push(job.ref); if (job.ref === 'a') room = noRoom(db, 'jobs', 'UPDATE OF status'); return { status: 'done' }; } },
  });
  s.startLoops();
  t.after(() => s.stop());
  await until(() => lines.length);
  assert.deepEqual([ran, lines], [[], ['the disk is full: the jobs wait until there is room on it']]);
  room();
  await until(() => ran.length);
  await until(() => lines.length === 3);
  assert.equal(store.getJob(jobs[0].id).status, 'running', 'its end waits');
  room();
  await s.idle();
  assert.deepEqual(jobs.map((j) => store.getJob(j.id).status), ['done', 'done']);
  assert.deepEqual([ran, lines.length], [['a', 'b'], 4]);
});

test('cut0 stops while its jobs wait for room, and the next start does what was running again', async (t) => {
  const { store, db } = made(t);
  const job = store.enqueueJob({ project: 'harbour', ref: 'a', kind: 'probe' });
  const lines = [];
  let room;
  const s = createScheduler({
    store, log: (l) => lines.push(l), loadLimit: Infinity, pools: ONE, pollMs: 10, pressure: async () => 1,
    handlers: { probe: async () => { room = noRoom(db, 'jobs', 'UPDATE OF status'); return { status: 'done' }; } },
  });
  s.startLoops();
  await until(() => lines.length);
  await s.stop();
  room();
  assert.equal(store.getJob(job.id).status, 'running');
  store.requeueRunning();
  assert.equal(store.getJob(job.id).status, 'queued');
});

test('a path of an event that took the number of one that failed is kept from agents too', (t) => {
  const { dir, store } = made(t);
  const filter = createOutputFilter({ store, dataDir: dir });
  const said = { line: 'harbour-wall.braw is in it' };
  const video = (id, file) => store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'harbour', { id, path: file, type: 'video', probe: { duration: 1 } });
  assert.throws(() => store.atomic(() => {
    video('a000000000000001', '/made-up/first.braw');
    filter.guard({ line: 'seen inside the write' });
    throw new Error('database or disk is full');
  }), FULL);
  video('a000000000000002', '/made-up/harbour-wall.braw');
  assert.equal(filter.guard(said).line, '[withheld: path]');
});

test('a batch goes on once there is room: a task that could not be started or ended is, and none is left standing', { timeout: 60000 }, async (t) => {
  const dir = tmpDir('full-disk-batch');
  const scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts, { mode: 0o700 });
  fs.writeFileSync(path.join(scripts, 'short.jsonl'), [
    { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'made-up-1', permissionMode: 'dontAsk' },
    { type: 'result', subtype: 'success', is_error: false, result: 'Ok.', num_turns: 1, total_cost_usd: 0, permission_denials: '$denials' },
  ].map((l) => JSON.stringify(l)).join('\n'));
  const d = await startTestDaemon('full-disk-batch', {
    dataDir: path.join(dir, 'data'), fcpWatch: false,
    agent: { command: [process.execPath, path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs'), scripts], limits: { ask: 20, plan: 20, agent: 20 } },
    batches: { roomMs: 20, statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }), powerStatus: async () => ({ onBattery: false }) },
  });
  t.after(() => d.stop());
  d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  const status = (b) => d.store.listBatchTasks(b).map((x) => x.status);
  let room = noRoom(d.store.db, 'batch_tasks', 'UPDATE');
  const r = await ownerPost(d, 'batch', { action: 'start', project: 'harbour', title: 'Made up', limits: { min_free_gb: 1 }, policy: { prerender: false }, tasks: ['a', 'b'].map((key) => ({ key, mode: 'ask', text: 'Short [script:short]' })) });
  assert.equal(r.status, 201, r.text);
  await new Promise((done) => { setTimeout(done, 400); });
  assert.deepEqual(status(r.json.ref), ['queued', 'queued'], 'no start is said that was not written');
  room();
  await waitFor(() => status(r.json.ref).includes('running'), { timeoutMs: 20000, everyMs: 2 });
  room = noRoom(d.store.db, 'batch_tasks', 'UPDATE');
  await new Promise((done) => { setTimeout(done, 1500); });
  assert.equal(status(r.json.ref).filter((x) => x === 'queued').length, 1);
  room();
  await waitFor(() => d.store.getBatch(r.json.ref).status === 'done', { timeoutMs: 20000 });
  assert.deepEqual(status(r.json.ref), ['done', 'done']);
  assert.equal(d.store.verifyChain().ok, true);
});

test('only a full disk is waited for', async () => {
  const lines = [];
  let stop = false;
  const room = waitsForRoom({ log: (l) => lines.push(l), stopping: () => stop, nap: async () => {}, what: 'made-up things' });
  await assert.rejects(room(() => { throw new Error('another fault'); }), /another fault/);
  let left = 3;
  assert.equal(await room(() => { if (left--) throw Object.assign(new Error('full'), { errcode: 13 }); return 'kept'; }), 'kept');
  assert.deepEqual(lines, ['the disk is full: made-up things wait until there is room on it', 'there is room on the disk again: made-up things go on']);
  stop = true;
  assert.equal(await room(() => { throw Object.assign(new Error('no space left'), { code: 'ENOSPC' }); }), undefined);
  assert.deepEqual([diskFull(new Error('x')), diskFull(null)], [false, false]);
});
