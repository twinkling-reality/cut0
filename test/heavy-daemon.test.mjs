// The limits of This Mac in a running cut0: set by the owner alone and kept for this Mac; reading
// footage, previews and the film file inside them, each stopped in plain words with nothing left half,
// and ready to be tried again once the limit is raised. The clips are test patterns. A stand-in for
// ffmpeg does the real work and then takes memory while the test wants it to: 0.4 GB at most.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpDir, startTestDaemon, makeMedia, ownerPost, boardGet, board, forged, request, tool, mint, waitFor } from './helpers.mjs';
import { makeFilm, makePart, act, finished } from './deliver-made.mjs';
import { catchStrays } from './heavy-net.mjs';
import { makeLibrary } from './fcp-library.mjs';
import { createPlaces } from '../src/heavy/places.mjs';
import { defaultsFor, readLimits, thisMac } from '../src/heavy/limits.mjs';

const TAKES = fileURLToPath(new URL('./fixtures/takes.mjs', import.meta.url));
const QUIET = { fcpWatch: false, fcpBases: false, claudeCode: false, workFolders: false, backup: false, pollMs: 20 };
const dir = tmpDir('heavy-daemon');
const PATH = process.env.PATH;
const flag = path.join(dir, 'takes-memory');
const heavyTools = (on) => { if (on) fs.writeFileSync(flag, ''); else fs.rmSync(flag, { force: true }); };
// What the tests hand in: the limits where a small number does, and the memory of the Mac.
const lim = { jobs_at_once: 2, job_memory_gb: 0.2, job_minutes: 10, free_memory_gb: 4 };
let mem = { level: 90, pressure: 1 };
const GATE = { limits: () => ({ ...lim }), memory: async () => mem, totalGb: 64, every: 20, readMs: 0, lookMs: 100 };
const ok = (r, status = 200) => { assert.equal(r.status, status, r.text); return r.json; };
const halves = (at) => fs.readdirSync(at, { recursive: true }).filter((f) => /\.part-|\.cut0-[0-9a-f]{12}\./.test(String(f)));
const alive = () => execFileSync('/bin/ps', ['-axo', 'pid=,args='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(`${TAKES} 400 32 of-${process.pid}`)).length;
let d;
// Every heavy program this cut0 starts outside all jobs, from its start to the last test.
const strays = catchStrays();

before(async () => {
  const real = execFileSync('/usr/bin/which', ['ffmpeg'], { encoding: 'utf8' }).trim();
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  // What makes a movie takes memory once it is done, so a whole file stands where a half one would.
  fs.writeFileSync(path.join(bin, 'ffmpeg'), `#!/bin/sh\nif [ -e '${flag}' ]; then case "$*" in *faststart*|*.mov|*.m4a) '${real}' "$@"; exec '${process.execPath}' '${TAKES}' 400 32 of-${process.pid};; esac; fi\nexec '${real}' "$@"\n`, { mode: 0o755 });
  await makeMedia(path.join(dir, 'footage'), ['late.mp4', 'tone.wav']);
  await makeMedia(path.join(dir, 'three'), ['clip25.mov', 'clip2398.mov', 'held.mp4']);
  process.env.PATH = `${bin}:${PATH}`;
  d = await startTestDaemon('heavy-daemon', { ...QUIET, dataDir: path.join(dir, 'data'), pressure: async () => mem.pressure, heavy: { gate: GATE } });
});
after(async () => { mem = { level: 90, pressure: 1 }; heavyTools(false); await d?.stop(); process.env.PATH = PATH; });
const quiet = (project) => waitFor(() => d.store.jobSummary(project).idle, { timeoutMs: 120000, everyMs: 50 });
const folder = async (project) => ok(await boardGet(d, `/api/board/folders?project=${project}`)).folders[0];

test('the four limits are the owner\'s: shown with what cut0 works out, set and set back, refused outside their range', async () => {
  const own = await startTestDaemon('heavy-daemon-own', { ...QUIET, dataDir: path.join(dir, 'own') });
  const view = async (x = own) => ok(await boardGet(x, '/api/board/this-mac'));
  const set = (limit, value, more = {}) => ownerPost(own, 'this_mac', { limit, value, ...more });
  const usual = defaultsFor(thisMac());
  let again;
  try {
    const v = await view();
    assert.deepEqual(v.mac, thisMac());
    assert.deepEqual(Object.fromEntries(Object.entries(v.limits).map(([k, x]) => [k, x.value])), usual);
    assert.ok(Object.values(v.limits).every((x) => x.set === false && x.least <= x.usual && x.usual <= x.most));
    ok(await set('jobs_at_once', 1), 201);
    assert.deepEqual([(await view()).limits.jobs_at_once.value, (await view()).limits.jobs_at_once.set, own.heavy.limits().jobs_at_once], [1, true, 1]);
    const file = JSON.parse(fs.readFileSync(path.join(own.heavy.dir, 'limits.json'), 'utf8'));
    assert.deepEqual([file.mac, file.set], [thisMac(), { jobs_at_once: 1 }], 'and cut0 run finds it');
    for (const [limit, value, re] of [['jobs_at_once', 0, /whole number from 1 to/], ['job_memory_gb', 1.5, /whole number/], ['job_minutes', '9', /whole number/], ['free_memory_gb', 10000, /whole number from 1 to/], ['speed', 1, /limit is one of/]]) {
      const r = await set(limit, value);
      assert.equal(r.status, 422, r.text);
      assert.match(r.json.problems[0].fix, re);
    }
    assert.equal((await set('jobs_at_once', 2, { project: 'film' })).status, 422, 'it is of no film');
    // No agent sets it, sees it, or hears of it.
    const lane = await mint(own, 'cutter', ['read', 'propose', 'post']);
    const begin = { method: 'POST', body: { ops: [{ op: 'this_mac', limit: 'jobs_at_once', value: 9 }] } };
    const at = `http://127.0.0.1:${own.port}`;
    assert.ok([401, 403].includes((await request(`${at}/api/owner/begin`, { ...begin, headers: { authorization: `Bearer ${lane}` } })).status));
    assert.ok([401, 403].includes((await request(`${at}/api/owner/begin`, { ...begin, headers: forged(own) })).status));
    assert.ok([401, 403].includes((await request(`${at}/api/board/this-mac`, { headers: { authorization: `Bearer ${lane}` } })).status));
    assert.equal((await tool(own, lane, 'this_mac', { limit: 'jobs_at_once', value: 9 })).status, 404);
    assert.deepEqual(own.store.db.prepare("SELECT class, actor_type FROM events WHERE kind = 'connector'").all().map((x) => [x.class, x.actor_type]), [['N', 'owner']]);
    ok(await set('job_minutes', 33), 201);
    ok(await set('jobs_at_once', null), 201);
    assert.deepEqual([(await view()).limits.jobs_at_once.set, own.heavy.limits()], [false, { ...usual, job_minutes: 33 }]);
    // It is there after a start, and not on another Mac.
    const keep = { ...QUIET, dataDir: path.join(dir, 'own') };
    await own.stop();
    again = await startTestDaemon('heavy-daemon-own', keep);
    assert.equal(again.heavy.limits().job_minutes, 33);
    await again.stop();
    again = await startTestDaemon('heavy-daemon-own', { ...keep, heavy: { mac: { cores: 8, memory_gb: 16 } } });
    assert.deepEqual(again.heavy.limits(), defaultsFor({ cores: 8, memory_gb: 16 }));
  } finally { await again?.stop(); await own.stop().catch(() => {}); }
});

test('two cut0 of one person share the places, and the second, where nothing was set, leaves alone what was set in the first', async () => {
  const root = path.join(dir, 'library');
  const start = (name) => startTestDaemon(name, { ...QUIET, dataDir: path.join(dir, name), keyDir: undefined, keysRoot: root });
  const a = await start('one');
  const b = await start('two');
  try {
    assert.deepEqual([a.heavy.dir, b.heavy.dir], Array(2).fill(path.join(root, 'this-mac')));
    ok(await ownerPost(a, 'this_mac', { limit: 'jobs_at_once', value: 1 }), 201);
    a.heavy.limits();
    await b.stop();
    const again = await start('two');
    await again.stop();
    assert.deepEqual(readLimits(path.join(root, 'this-mac')), { jobs_at_once: 1 });
    ok(await ownerPost(a, 'this_mac', { limit: 'jobs_at_once', value: null }), 201);
    a.heavy.limits();
    assert.deepEqual(readLimits(path.join(root, 'this-mac')), {});
  } finally { await a.stop(); await b.stop().catch(() => {}); }
});

test('a clip whose job takes more memory than it may: stopped, said where the folder is, nothing half left, and tried again once more is allowed', async () => {
  heavyTools(true);
  ok(await ownerPost(d, 'ingest', { project: 'made', title: 'Made', folder: path.join(dir, 'footage') }), 201);
  await quiet('made');
  const failed = d.store.listJobs({ project: 'made', status: 'failed', limit: 100 });
  const first = failed.find((j) => j.kind === 'proxy');
  assert.ok(first, JSON.stringify(failed.map((j) => [j.kind, j.error])));
  assert.equal(first.data.why, 'job-memory');
  assert.equal(first.data.saw.limit, 0.2);
  assert.match(first.error, /^Stopped: it took 0\.\d GB of memory and a job may take 0\.2 GB\. Change it in Settings, This Mac\.$/);
  assert.equal(alive(), 0, 'nothing it started runs on');
  assert.deepEqual(halves(path.join(dir, 'data')), [], 'and nothing half written is left');
  assert.equal(d.heavy.places.taken(), 0);
  const p = (await folder('made')).ingest.problems.find((x) => x.why === 'job-memory');
  assert.equal(p.ready, false, JSON.stringify(p));
  assert.match(p.line, /^\d+ tasks? (was stopped because it|were stopped because they) took too much memory\.$/);
  assert.equal(p.fix, 'Change Memory per job in Settings, This Mac.');
  // The owner allows more: the folder offers to try it again, and it goes through.
  lim.job_memory_gb = 2;
  heavyTools(false);
  const now = (await folder('made')).ingest.problems.find((x) => x.why === 'job-memory');
  assert.equal(now.ready, true, JSON.stringify(now));
  assert.match(now.line, /^\d+ tasks? can run again\.$/);
  ok(await request(`http://127.0.0.1:${d.port}/api/owner/try-again`, { method: 'POST', body: { project: 'made', folder: path.join(dir, 'footage') }, headers: board(d) }), 201);
  await quiet('made');
  assert.deepEqual(d.store.listJobs({ project: 'made', status: 'failed', limit: 100 }).map((j) => `${j.kind} ${j.error}`), []);
});

test('reading footage waits while other heavy work has the places, or while memory is short, says which, and goes on by itself', async () => {
  lim.jobs_at_once = 1;
  const places = createPlaces({ dir: d.heavy.dir, every: 20 });
  // As a `cut0 run` of an agent holds it.
  const held = await places.take({ kind: 'cut0 run', most: () => 1 });
  ok(await ownerPost(d, 'ingest', { project: 'waits', title: 'Waits', folder: path.join(dir, 'three') }), 201);
  await waitFor(() => d.ingest.waitNote() === 'waiting for other heavy work on this Mac to end', { timeoutMs: 30000, everyMs: 10 });
  const before = d.store.jobSummary('waits').finished;
  await new Promise((r) => { setTimeout(r, 400); });
  assert.ok(d.store.jobSummary('waits').finished - before <= 1, 'nothing heavy was done meanwhile');
  mem = { level: 3, pressure: 1 };
  held.release();
  await waitFor(() => d.ingest.waitNote() === 'waiting on memory pressure', { timeoutMs: 10000, everyMs: 10 });
  mem = { level: 90, pressure: 1 };
  let most = 0;
  const look = setInterval(() => { most = Math.max(most, places.taken()); }, 5);
  await quiet('waits');
  clearInterval(look);
  assert.equal(most, 1, 'one at a time, as the owner set it');
  assert.equal(d.store.jobSummary('waits').failed, 0);
  lim.jobs_at_once = 2;
});

test('a preview over the limit says so, and one that waits for memory says that', async () => {
  const lane = await mint(d, 'cutter', ['read', 'propose']);
  const asset = d.store.db.prepare("SELECT a.id FROM assets a JOIN asset_paths p ON p.asset = a.id WHERE p.project = 'made' AND a.type = 'video'").get().id;
  const ask = (out) => tool(d, lane, 'preview', { project: 'made', recipe: 'range', of: { asset, in: 0, out } });
  lim.job_memory_gb = 0.2;
  heavyTools(true);
  let p = ok(await ask(1));
  await d.previews.idle();
  p = ok(await ask(1));
  assert.equal(p.status, 'failed', JSON.stringify(p));
  assert.match(p.error ?? p.line, /^Stopped: it took 0\.\d GB of memory and a job may take 0\.2 GB\. Change it in Settings, This Mac\.$/);
  assert.deepEqual([alive(), halves(path.join(dir, 'data'))], [0, []]);
  heavyTools(false);
  lim.job_memory_gb = 2;
  mem = { level: 3, pressure: 1 };
  ok(await ask(1.5));
  await waitFor(async () => (await ask(1.5)).json.waiting === 'memory', { timeoutMs: 10000, everyMs: 50 });
  mem = { level: 90, pressure: 1 };
  await d.previews.idle();
  assert.equal(ok(await ask(1.5)).status, 'ready');
});

test('a film file over the limit: said where the film is made, nothing half left, and the parts that are done are kept', async () => {
  const parts = await makeFilm(d, 'film', [{ name: 'Opening', seconds: 2 }, { name: 'Evening', seconds: 2 }]);
  const files = {};
  for (const [i, p] of parts.entries()) files[p.scene] = await makePart(path.join(dir, `${p.name}.mp4`), { frames: 50, hue: i * 90 });
  lim.job_memory_gb = 0.2;
  heavyTools(true);
  ok(await act(d, 'make', { project: 'film', files }), 202);
  const v = await finished(d, 'film');
  assert.notEqual(v.status, 'made');
  assert.match(JSON.stringify(v), /The film file was not finished\. Stopped: it took 0\.\d GB of memory and a job may take 0\.2 GB\. Change it in Settings, This Mac\. Then ask again: the parts that are made are kept\./);
  assert.deepEqual([alive(), halves(dir)], [0, []]);
  heavyTools(false);
  lim.job_memory_gb = 2;
  ok(await act(d, 'make', { project: 'film', files }), 202);
  assert.equal((await finished(d, 'film')).status, 'made');
});

test('a Final Cut library is read inside the limits, and not at all while memory is short', async () => {
  const clip = (f) => path.join(dir, 'footage', f);
  const bundle = makeLibrary(path.join(dir, 'Library.fcpbundle'), { media: { m1: clip('late.mp4'), m2: clip('tone.wav') } });
  const read = () => request(`${d.api}/api/import/fcp`, { method: 'POST', headers: { authorization: `Bearer ${d.leadToken}` }, body: { project: 'made', bundle } });
  mem = { level: 3, pressure: 1 };
  const no = await read();
  assert.equal(no.status, 503, no.text);
  assert.match(no.text, /short of memory/);
  mem = { level: 90, pressure: 1 };
  ok(await read(), 201);
  await quiet('made');
});

test('in all of the above nothing heavy was started past the gate', () => {
  assert.deepEqual(strays, []);
});
