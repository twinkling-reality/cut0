// A log that no longer holds together while cut0 runs: nothing more is written to it, and everybody
// who asks is told, in one plain line: whoever sent something, the board, /api/status and cut0 doctor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, startTestDaemon, request, bearer, ownerPost, boardGet, mint, tool, waitFor } from './helpers.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { runDoctor } from '../src/doctor.mjs';
import { linkBreak } from '../src/log-look.mjs';
import { startUpkeep } from '../src/upkeep.mjs';

const status = async (d) => (await request(`${d.api}/api/status`, { headers: bearer(d.leadToken) })).json.chain;
const words = (d, text) => ownerPost(d, 'words', { project: 'harbour', text });
// What the board's live stream was sent.
function streamOf(d) {
  let sent = '';
  d.stream.attach(new Writable({ write(c, _, done) { sent += c; done(); } }));
  return () => sent;
}
// One more event that was not written by this cut0: numbered and chained to one that was never there,
// as a cut0 that went on after a full disk left it.
function outside(file) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const cols = db.prepare('PRAGMA table_info(events)').all().map((c) => c.name).filter((c) => !['id', 'prev', 'hash'].includes(c)).join(', ');
    db.exec(`INSERT INTO events (id, prev, hash, ${cols}) SELECT id + 3, '${'b'.repeat(64)}', '${'c'.repeat(64)}', ${cols} FROM events ORDER BY id DESC LIMIT 1`);
    return db.prepare('SELECT max(id) AS id FROM events').get().id;
  } finally { db.close(); }
}
async function made(t, name, opts = {}) {
  const dir = tmpDir(name);
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats'), doctor: { options: { agentsDir: path.join(dir, 'agents') } }, ...opts };
  const d = await startTestDaemon(name, o);
  t.after(async () => { await d.stop().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); });
  d.store.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  return { d, dir, o, file: path.join(o.dataDir, 'cut0.db') };
}

test('once the log is broken, what is sent is refused with the reason, and the board, the status and the doctor say it', async (t) => {
  const { d, o, file } = await made(t, 'log-trouble');
  const lane = await mint(d, 'lane-a', ['read', 'propose', 'post']);
  assert.equal((await words(d, 'before')).status, 201);
  assert.deepEqual(Object.keys(await status(d)), ['ok', 'events']);
  const ask = () => runDoctor({ dataDir: o.dataDir, keyDir: o.keyDir, port: d.port, only: 'start', claudeProjects: path.join(o.dataDir, '..', 'chats'), agentsDir: path.join(o.dataDir, '..', 'agents') });
  const logOf = (r) => r.checks.find((c) => c.id === 'log-version');
  assert.equal(logOf(await ask()).state, 'ready');

  const at = outside(file);
  const n = () => d.store.db.prepare('SELECT count(*) AS n FROM events').get().n;
  const had = n();
  const r = await words(d, 'after');
  assert.equal(r.status, 503, r.text);
  assert.match(r.json.line, new RegExp(`^Refused: not saved: the event log does not hold together at event ${at}, so cut0 writes nothing more to it\\. Stop cut0: cut0 doctor then says how`));
  const p = await tool(d, lane, 'propose', { project: 'harbour', claims: [{ subject: 'project', predicate: 'mood', value: 'calm' }] });
  assert.deepEqual([p.status, n()], [503, had], 'nothing was added');
  const s = await status(d);
  assert.deepEqual([s.ok, /does not hold together at event/.test(s.line)], [false, true]);

  const said = logOf(await ask());
  assert.deepEqual([said.state, said.required], ['missing', true]);
  assert.match(said.line, new RegExp(`does not hold together at event ${at}`));
  assert.match(said.fix, /^Stop cut0\. Then put a backup from before event \d+ in its place.*restore --data /);
  const own = (await boardGet(d, '/api/board/doctor')).json.checks.find((c) => c.id === 'log-version');
  assert.equal(own.state, 'missing');
  const sent = streamOf(d);
  d.stream.tick();
  await waitFor(() => /event: log\ndata: /.test(sent()));
  assert.equal(JSON.parse(/event: log\ndata: (.*)/.exec(sent())[1]).event, at);
  await d.stop();
  await assert.rejects(startTestDaemon('log-trouble', o), new RegExp(`does not match its chain at event ${at}`));
});

test('a whole log sends the board nothing about it, and cut0 looks at it every minute by itself', async (t) => {
  const { d, dir } = await made(t, 'log-whole');
  const sent = streamOf(d);
  d.stream.tick();
  await waitFor(() => /event: jobs/.test(sent()));
  assert.doesNotMatch(sent(), /event: log/);
  let looked = 0;
  const u = startUpkeep({ db: d.store.db, dataDir: dir, look: () => { looked++; }, everyMs: 5 });
  await waitFor(() => looked > 1);
  u.stop();
});

test('it is said once in the log, however often it is found', (t) => {
  const dir = tmpDir('log-said');
  const file = path.join(dir, 'cut0.db');
  const lines = [];
  const s = openStore(file, { key: Buffer.alloc(32, 7), log: (l) => lines.push(l) });
  t.after(() => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  s.createProject(DAEMON, { id: 'harbour', title: 'Made up' });
  outside(file);
  for (let i = 0; i < 3; i++) assert.throws(() => s.createProject(DAEMON, { id: `quay-${i}`, title: 'Made up' }), /not saved: the event log does not hold together/);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /^THE LOG IS BROKEN: the event log does not hold together at event \d+, so cut0 writes nothing more to it\./);
});

test('the look at a closed database ends at the first event that does not fit, or when its time is up', async (t) => {
  const dir = tmpDir('log-links');
  const file = path.join(dir, 'cut0.db');
  const s = openStore(file, { key: Buffer.alloc(32, 7) });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  s.db.exec('PRAGMA synchronous = OFF');
  for (let i = 0; i < 1200; i++) s.createProject(DAEMON, { id: `quay-${i}`, title: 'Made up' });
  const last = s.head().id;
  const links = async (...a) => { const { broken, seen } = await linkBreak(...a); return { broken, seen }; };
  s.close();
  assert.deepEqual(await links(file), { broken: null, seen: last });
  assert.deepEqual(await links(file, { budgetMs: 0 }), { broken: null, seen: 1000 });
  const at = outside(file);
  assert.deepEqual(await links(file), { broken: at, seen: last });
  assert.deepEqual(fs.readdirSync(dir), ['cut0.db'], 'nothing was made beside it');
});

test('a log the owner took as it is with --accept-log still takes what is sent', async (t) => {
  const { d, o, file } = await made(t, 'log-taken');
  await d.stop();
  outside(file);
  const again = await startTestDaemon('log-taken', { ...o, acceptLog: true });
  t.after(() => again.stop().catch(() => {}));
  assert.equal((await words(again, 'taken as it is')).status, 201);
  assert.equal((await status(again)).ok, false);
  assert.equal((await words(again, 'and again')).status, 201);
});

test('with no room on the disk the sender reads what to do, over each way in', async (t) => {
  const { d } = await made(t, 'log-full');
  const lane = await mint(d, 'lane-a', ['read', 'propose', 'post']);
  d.store.db.exec("CREATE TEMP TRIGGER made_up_full BEFORE INSERT ON main.events BEGIN SELECT RAISE(ROLLBACK, 'database or disk is full'); END");
  const line = 'Not saved: the disk cut0 keeps its data on is full. Make room on it, then send this again.';
  const r = await words(d, 'full');
  assert.deepEqual([r.status, r.json.line], [507, line]);
  const m = await request(`${d.api}/mcp`, {
    method: 'POST', headers: { ...bearer(lane), accept: 'application/json, text/event-stream' },
    body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'propose', arguments: { project: 'harbour', claims: [{ subject: 'project', predicate: 'mood', value: 'calm' }] } } },
  });
  assert.deepEqual([m.json.result.isError, m.json.result.content[0].text], [true, line]);
  d.store.db.exec('DROP TRIGGER temp.made_up_full');
  assert.equal((await words(d, 'full')).status, 201);
});
