// The chats on one Mac take turns: none has all places while another waits, the film the owner gave the first place goes
// ahead, and cut0's own background work steps back. With jobs that only wait, through a running cut0 and `cut0 run`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, boardGet, mint, ownerPost, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { createGate } from '../src/heavy/gate.mjs';
import { readFirst } from '../src/heavy/limits.mjs';
import { turnsOf } from '../src/heavy/places.mjs';
import { createScheduler } from '../src/ingest/scheduler.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { jobSignalNow } from '../src/media.mjs';

const e = (name, who, film) => ({ name, who, film }); const of = (list) => list.join(' ');
test('who is next: the owner, the first film, whoever has least and waited longest, and background work last', () => {
  const line = [e('1a', 'chat-A'), e('1b', 'chat-A'), e('1c', 'chat-A'), e('1d', 'chat-B'), e('2e', 'cut0'), e('0f', 'cut0'), e('1g', 'chat-C', 'winter')];
  assert.equal(of(turnsOf({ line, places: [], most: 8 })), '0f 1a 1d 1g 1b 1c 2e');
  assert.equal(of(turnsOf({ line, places: [], most: 8, first: 'winter' })), '0f 1g 1a 1d 1b 1c 2e');
  assert.equal(of(turnsOf({ line, places: [e('1', 'chat-A')], most: 8 })), '0f 1d 1g 1a 1b 1c 2e', 'A has one already');
  assert.equal(of(turnsOf({ line: line.slice(0, 4), places: [], most: 1, served: new Map([['chat-A', 9], ['chat-B', 5]]) })), '1d 1a 1b 1c', 'with one place, whoever had it longest ago');
  assert.equal(of(turnsOf({ line: [e('1a', 'chat-A'), e('1b', 'chat-B')], places: [e('1', 'chat-A'), e('2', 'chat-A')], most: 3 })), '1b', 'the last place is not for the chat that has the others');
  // The first film has all places but one while another waits, and all of them where none does.
  const w = ['1a', '1b', '1c'].map((n) => e(n, `chat-${n}`, 'winter'));
  assert.equal(of(turnsOf({ line: [...w, e('1z', 'chat-Z')], places: [], most: 3, first: 'winter' })), '1a 1b 1z 1c');
  assert.equal(of(turnsOf({ line: w, places: [e('1', 'x', 'winter'), e('2', 'y', 'winter')], most: 3, first: 'winter' })), '1a 1b 1c');
  assert.equal(of(turnsOf({ line: [e('1a'), e('1b'), e('1c', 'chat-C')], places: [], most: 4 })), '1a 1b 1c', 'one that says no name stands for itself');
});

const dir = tmpDir('heavy-turns'); const footage = path.join(dir, 'winter'); const chat = path.join(dir, 'chat'); let d; let n = 0;
before(async () => {
  for (const f of [footage, chat]) fs.mkdirSync(f);
  d = await startTestDaemon('heavy-turns', { fcpWatch: false, fcpBases: false, claudeCode: false, workFolders: false, backup: false, dataDir: path.join(dir, 'data') });
  for (const [id, folder] of [['winter', footage], ['summer', path.join(dir, 'summer')]]) { fs.mkdirSync(folder, { recursive: true }); assert.ok((await ownerPost(d, 'ingest', { project: id, title: id, folder })).status < 300); }
  await d.ingest.idle();
  await set({ limit: 'free_memory_gb', value: 1 }); await set({ limit: 'jobs_at_once', value: 3 });
});
after(async () => { await d?.stop(); });
const set = async (x) => { const r = await ownerPost(d, 'this_mac', x); assert.equal(r.status, 201, r.text); };
// One command of a chat, which says in a file when it began and when it ended. session: the chat; at: the folder it is typed in.
function job(log, session, { at = dir, s = 0.6, until = null } = {}) {
  const name = `${session}${++n}`; const env = { ...process.env, CUT0_RUN: '', CLAUDE_CODE_SESSION_ID: session };
  const c = spawn(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), 'run', '--keys', d.keyDir, '/bin/sh', '-c', `echo + ${name} >> ${log}; ${until ? `while [ ! -e ${until} ]; do sleep 0.05; done` : `sleep ${s}`}; echo - ${name} >> ${log}`], { cwd: at, env, stdio: ['ignore', 'ignore', 'pipe'] });
  const r = { name, err: '' }; c.stderr.on('data', (x) => { r.err += x; }); r.end = new Promise((go) => { c.on('close', (code) => go(code)); }); return r;
}
const told = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split(' ')) : []);
const begun = (log) => told(log).filter(([k]) => k === '+').map(([, x]) => x);
// The most that ran at once of each chat, by the first letter of its name.
function mostOf(log) { const now = {}; const most = {}; for (const [k, x] of told(log)) { now[x[0]] = (now[x[0]] ?? 0) + (k === '+' ? 1 : -1); most[x[0]] = Math.max(most[x[0]] ?? 0, now[x[0]]); } return most; }
const inLine = (k) => waitFor(() => d.heavy.places.waiting() >= k, { everyMs: 20 });

test('a chat with many commands leaves a place free, and another one\'s begin before the rest of its own', async () => {
  const log = path.join(dir, 'fair.txt'); const go = path.join(dir, 'fair.go'); const a = Array.from({ length: 6 }, () => job(log, 'A', { until: go }));
  await waitFor(() => begun(log).length === 2); await inLine(4);
  assert.equal(begun(log).length, 2, 'two of three places');
  const t0 = Date.now(); const b = job(log, 'B', { s: 0.2 }); await waitFor(() => begun(log).includes(b.name), { everyMs: 10 }); const waited = Date.now() - t0; fs.writeFileSync(go, '');
  assert.deepEqual(await Promise.all([...a, b].map((x) => x.end)), Array(7).fill(0));
  assert.equal(mostOf(log).A, 2); assert.equal(begun(log).indexOf(b.name), 2);
  if (process.env.TELL) console.log(`another chat waited ${waited} ms from its start`);
});

test('with one place the chats take it in turn, however many commands one of them has in the line', async () => {
  await set({ limit: 'jobs_at_once', value: 1 });
  try {
    const log = path.join(dir, 'one.txt'); const go = path.join(dir, 'one.go'); const a = [job(log, 'A', { until: go })]; await waitFor(() => begun(log).length === 1);
    for (let i = 0; i < 4; i++) a.push(job(log, 'A')); await inLine(4); const b = [job(log, 'B'), job(log, 'B')]; await inLine(6); fs.writeFileSync(go, '');
    assert.deepEqual(await Promise.all([...a, ...b].map((x) => x.end)), Array(7).fill(0));
    assert.equal(begun(log).map((x) => x[0]).join(''), 'ABABAAA');
  } finally { await set({ limit: 'jobs_at_once', value: 3 }); }
});

test('the film with the first place goes ahead, known by the folder a command runs in, and only the owner gives it', async () => {
  const lane = await mint(d, 'cutter', ['read', 'propose', 'post']);
  assert.equal((await tool(d, lane, 'this_mac', { first_place: 'winter' })).status, 404);
  for (const [x, re] of [[{ first_place: 'autumn' }, /the id of a film of cut0, or null for none/], [{ first_place: 'winter', limit: 'jobs_at_once' }, /limit/]]) { const r = await ownerPost(d, 'this_mac', x); assert.equal(r.status, 422); assert.match(r.text, re); }
  await set({ first_place: 'winter' });
  await waitFor(() => readFirst(d.heavy.dir), { timeoutMs: 8000 });
  assert.equal((await boardGet(d, '/api/board/this-mac')).json.first_place, 'winter');
  assert.deepEqual(readFirst(d.heavy.dir), { film: 'winter', folders: [fs.realpathSync(footage)] });
  // One place is let go after the other, so that it is seen who gets each of them.
  const log = path.join(dir, 'first.txt'); const go = (x) => path.join(dir, `first-${x}.go`); const free = (x) => fs.writeFileSync(go(x), '');
  const a = ['A', 'B', 'C'].map((x) => job(log, x, { until: go(x) })); await waitFor(() => begun(log).length === 3);
  const late = ['D', 'E'].map((x) => job(log, x, { until: go('rest') })); await inLine(2); const w = ['W', 'W', 'X'].map((x) => job(log, x, { at: footage, until: go('rest') })); await inLine(5);
  for (const [k, x] of ['A', 'B', 'C'].entries()) { free(x); await waitFor(() => begun(log).length === 4 + k, { everyMs: 10 }); }
  const order = begun(log).slice(3).map((x) => x[0]); free('rest');
  assert.deepEqual(await Promise.all([...a, ...late, ...w].map((x) => x.end)), Array(8).fill(0));
  assert.deepEqual([order.slice(0, 2).every((x) => 'WX'.includes(x)), 'DE'.includes(order[2])], [true, true], `two of the first film, then one that waited before them: ${order.join('')}`);
  await set({ first_place: null }); await waitFor(() => readFirst(d.heavy.dir) === null, { timeoutMs: 8000 });
  assert.equal((await boardGet(d, '/api/board/this-mac')).json.first_place, null);
});

test('background work that has every place makes room within seconds, the youngest of it first, and nothing of it starts while a chat waits', async () => {
  const back = async (name) => { const turn = await d.heavy.ask({ kind: name, back: true, yields: true }); const x = { name, over: null }; x.end = turn.run(() => new Promise((ok, no) => { x.go = ok; jobSignalNow().addEventListener('abort', () => no(new Error('stopped')), { once: true }); })).catch((err) => { x.over = err.over?.why; }).finally(() => turn.release()); return x; };
  const three = [await back('one'), await back('two'), await back('three')]; let four = null; const waits = back('four').then((x) => { four = x; });
  const log = path.join(dir, 'back.txt'); const t0 = Date.now(); const a = job(log, 'A', { s: 0.5 }); await waitFor(() => begun(log).length === 1, { everyMs: 10 }); const waited = Date.now() - t0;
  assert.deepEqual(three.map((x) => x.over), [null, null, 'turn']); assert.equal(four, null);
  assert.equal(await a.end, 0); await waits; assert.ok(four, 'then background work goes on');
  for (const x of [...three.slice(0, 2), four]) x.go(); await Promise.all([...three, four].map((x) => x.end));
  assert.ok(waited < 9000, `${waited} ms`); if (process.env.TELL) console.log(`a chat waited ${waited} ms while background work had every place`);
});

test('the analysis nobody waits for makes room and is done again later, and a job is stopped for it no more than twice', async (t) => {
  const store = openStore(path.join(tmpDir('heavy-turns-jobs'), 'cut0.db')); store.createProject(DAEMON, { id: 'film', title: 'Film' });
  const id = (k) => `a${String(k).padStart(16, '0')}`; for (const k of [1, 2]) store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id: id(k), path: `/made-up/clip_${k}.mov`, type: 'video', probe: { type: 'video', duration: 4 } });
  const gate = createGate({ dir: path.join(tmpDir('heavy-turns-gate'), 'mac'), limits: () => ({ jobs_at_once: 2, job_memory_gb: 8, job_minutes: 60, free_memory_gb: 1 }), every: 10, tickMs: 20, pressedMs: 60, memory: async () => ({ level: 100, pressure: 1 }), makeWatch: () => ({ on() {}, off() {}, end() {}, stop: async () => ({ left: 0 }), close() {} }) });
  const open = new Map(); const tries = {};
  const step = (j) => new Promise((ok, no) => { tries[j.id] = (tries[j.id] ?? 0) + 1; open.set(j.id, ok); jobSignalNow().addEventListener('abort', () => no(Object.assign(new Error('stopped'), { name: 'AbortError' })), { once: true }); }).then(() => ({}));
  const jobs = [1, 2].map((k) => store.enqueueJob({ project: 'film', ref: id(k), kind: 'motion' }).id);
  const s = createScheduler({ store, handlers: { motion: step }, pollMs: 5, pools: { encode: 1, decode: 2, cpu: 2, gpu: 1 }, loadOf: () => 0, pressure: async () => 1, heavy: gate });
  s.startLoops(); t.after(async () => { for (const go of open.values()) go(); await s.stop?.(); gate.close(); store.close(); });
  const running = () => store.listJobs({ status: 'running' }).map((j) => j.id);
  await waitFor(() => running().length === 2, { everyMs: 5 });
  const last = []; for (let round = 0; round < 4; round++) {
    const got = await gate.ask({ kind: 'a preview', party: 'chat-x', signal: AbortSignal.timeout(20000) }); const left = running(); assert.equal(left.length, 1); last.push(jobs.find((j) => !left.includes(j)));
    assert.equal(store.getJob(last.at(-1)).status, 'queued'); assert.match(store.getJob(last.at(-1)).note, /made room for work somebody waits for/);
    got.release(); await waitFor(() => running().length === 2, { everyMs: 5 });
  }
  assert.deepEqual(jobs.map((j) => tries[j]), [3, 3], 'each was stopped twice');
  const stop = new AbortController(); const waits = gate.ask({ kind: 'a preview', party: 'chat-x', signal: stop.signal }).catch(() => 'waited'); await new Promise((r) => { setTimeout(r, 400); });
  assert.equal(running().length, 2, 'and not a third time'); stop.abort(); assert.equal(await waits, 'waited');
});
