// What keeps cut0 from growing for years: daemon.log cut at a size while a program writes into it,
// and old rows of finished jobs taken away with every answer read from job rows the same as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { makeMedia, startTestDaemon, tool, waitFor, ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { createKeptCheck, cutLog, keptSaid, trimJobs, startUpkeep } from '../src/upkeep.mjs';
import { found } from '../src/newest.mjs';
import { openStore, DAEMON } from '../src/store.mjs';

// A program with its output in daemon.log, opened as given, that writes numbered lines and cuts the
// log after each lot. Resolves with the files it left.
async function writer(dir, flags, { lots = 30, lines = 40, max = 4000 } = {}) {
  const script = path.join(dir, 'writer.mjs');
  fs.writeFileSync(script, `
import { cutLog } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'upkeep.mjs')).href)};
let n = 0;
let cut = 0;
for (let i = 0; i < ${lots}; i++) {
  for (let k = 0; k < ${lines}; k++) console.log('line ' + String(++n).padStart(6, '0') + ' of a made up log');
  if (cutLog(${JSON.stringify(dir)}, { max: ${max} })) cut++;
}
process.stderr.write(String(cut));
`);
  const fd = fs.openSync(path.join(dir, 'daemon.log'), flags, 0o600);
  let said = '';
  const child = spawn(process.execPath, [script], { stdio: ['ignore', fd, 'pipe'] });
  child.stderr.on('data', (b) => { said += b; });
  const code = await new Promise((r) => { child.on('exit', r); });
  fs.closeSync(fd);
  assert.equal(code, 0, said);
  const files = fs.readdirSync(dir).filter((f) => f.startsWith('daemon.log')).sort();
  return { cut: Number(said), files, text: (f) => fs.readFileSync(path.join(dir, f), 'utf8') };
}

test('daemon.log is cut while a program goes on writing into it: no line is lost, and three files are kept', async () => {
  const dir = tempDir('upkeep-log');
  const w = await writer(dir, 'a');
  assert.ok(w.cut > 4, `${w.cut} cuts`);
  assert.deepEqual(w.files, ['daemon.log', 'daemon.log.1', 'daemon.log.2', 'daemon.log.3']);
  for (const f of w.files) {
    assert.ok(fs.statSync(path.join(dir, f)).size <= 8000, f);
    assert.equal(fs.statSync(path.join(dir, f)).mode & 0o777, 0o600, f);
    assert.ok(!w.text(f).includes('\0'), f);
  }
  const numbers = ['daemon.log.3', 'daemon.log.2', 'daemon.log.1', 'daemon.log'].map(w.text).join('').trim().split('\n').map((l) => { assert.match(l, /^line \d{6} of a made up log$/); return Number(l.slice(5, 11)); });
  assert.equal(numbers.at(-1), 30 * 40);
  assert.ok(numbers.every((x, i) => i === 0 || x === numbers[i - 1] + 1), 'every line once, in order');
  // One grown for years before there was a cut: its newest part, from the start of a line.
  const old = tempDir('upkeep-years');
  fs.writeFileSync(path.join(old, 'daemon.log'), Array.from({ length: 5000 }, (_, i) => `an old line ${i}\n`).join(''));
  const fd = fs.openSync(path.join(old, 'daemon.log'), 'a');
  assert.equal(cutLog(old, { fd, max: 3000 }), true);
  fs.closeSync(fd);
  const kept = fs.readFileSync(path.join(old, 'daemon.log.1'), 'utf8');
  assert.ok(kept.length <= 3000 && kept.startsWith('an old line ') && kept.endsWith('an old line 4999\n'));
  assert.equal(fs.statSync(path.join(old, 'daemon.log')).size, 0);
});

test('a cut that was cut off leaves nothing for good, and loses nothing of the log', async (t) => {
  const dir = tempDir('upkeep-cut-off');
  const file = path.join(dir, 'daemon.log');
  fs.writeFileSync(file, 'a made up line\n'.repeat(400));
  const gone = spawn(process.execPath, ['-e', '']);
  await new Promise((r) => { gone.on('exit', r); });
  const theirs = `daemon.log.part-${process.ppid}`;
  for (const f of [`daemon.log.part-${gone.pid}`, theirs]) fs.writeFileSync(path.join(dir, f), 'x');
  const fd = fs.openSync(file, 'a');
  const write = fs.writeFileSync;
  const m = t.mock.method(fs, 'writeFileSync', (p, data, ...more) => { write(p, data.subarray(0, 100), ...more); throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); });
  assert.throws(() => cutLog(dir, { fd, max: 3000 }), { code: 'ENOSPC' });
  m.mock.restore();
  assert.deepEqual(fs.readdirSync(dir).sort(), ['daemon.log', theirs], 'the part of a program that is gone is taken away, and the one of one that runs is not');
  assert.equal(fs.statSync(file).size, 6000);
  assert.equal(cutLog(dir, { fd, max: 3000 }), true);
  fs.closeSync(fd);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['daemon.log', 'daemon.log.1', theirs]);
});

test('a log that is small, is not this program\'s output or was not opened to append is left as it is', async () => {
  const dir = tempDir('upkeep-other');
  const file = path.join(dir, 'daemon.log');
  fs.writeFileSync(file, 'x'.repeat(9000));
  assert.equal(cutLog(dir, { max: 100 }), false, 'this test writes somewhere else');
  const fd = fs.openSync(file, 'a');
  assert.equal(cutLog(dir, { fd, max: 9000 }), false);
  assert.equal(cutLog(dir, { fd, max: 8999 }), true);
  fs.closeSync(fd);
  assert.equal(cutLog(tempDir('upkeep-none'), { max: 1 }), false);
  // Opened at a place and not to append, it comes back with a hole: cut once and not again.
  const held = tempDir('upkeep-held');
  const w = await writer(held, 'w');
  assert.equal(w.cut, 1);
  assert.match(w.text('daemon.log'), /line 001200 of a made up log\n$/);
});

// ---------- jobs ----------

const DAY = 24 * 3600 * 1000;
function store(tag) {
  const dir = tempDir(`upkeep-${tag}`);
  const key = crypto.randomBytes(32);
  const s = openStore(path.join(dir, 'cut0.db'), { key });
  s.createProject(DAEMON, { id: 'demo', title: 'Made up' });
  // One job run and ended so many days ago.
  const job = (kind, ref, status, days, { data = {}, project = 'demo', cost = 0 } = {}) => {
    const j = s.enqueueJob({ project, ref, kind, data });
    if (cost) s.setJobProgress(j.id, { done: 1, total: 1, cost_usd: cost });
    s.finishJob(j.id, status, status === 'failed' ? { error: 'made up' } : {});
    const at = new Date(Date.now() - days * DAY).toISOString();
    s.db.prepare('UPDATE jobs SET created = ?, started = ?, ended = ? WHERE id = ?').run(at, at, at, j.id);
    return j.id;
  };
  return { dir, key, s, job };
}

test('old finished jobs go and no answer changes: counts, the newest of each, failures, costs, pictures of a post', async () => {
  const { dir, key, s, job } = store('jobs');
  const gone = [job('proxy', 'a1', 'done', 90), job('proxy', 'a1', 'done', 80), job('music', 'a1', 'skipped', 70), job('post-media', 'p1', 'done', 60, { data: { n: 1 } }), job('scan', '/made/up', 'done', 50, { project: null })];
  const stays = [
    job('proxy', 'a1', 'done', 70), job('proxy', 'a1', 'failed', 65), // the newest, and the newest that was done
    job('music', 'a1', 'skipped', 60), job('music', 'a1', 'done', 59),
    job('prints', 'a1', 'failed', 400), job('prints', 'a1', 'failed', 300), job('prints', 'a1', 'done', 200),
    job('post-media', 'p1', 'done', 59, { data: { n: 1 } }), job('post-media', 'p1', 'done', 58, { data: { n: 2 } }),
    job('vlm', 'a1', 'done', 90, { cost: 0.25 }), job('vlm', 'a1', 'done', 80),
    job('proxy', 'a2', 'done', 500), job('scan', '/made/up', 'done', 40, { project: null }),
    job('speech', 'a1', 'done', 20), job('speech', 'a1', 'done', 10), // not a month old yet
  ];
  const open = s.enqueueJob({ project: 'demo', ref: 'a1', kind: 'proxy' }).id;
  const kinds = [['proxy', 'a1'], ['proxy', 'a2'], ['music', 'a1'], ['prints', 'a1'], ['vlm', 'a1'], ['speech', 'a1'], ['post-media', 'p1']];
  const answers = (x) => JSON.stringify({
    all: { ...x.jobSummary(), running: [] }, demo: { ...x.jobSummary('demo'), running: [] }, scan: x.jobFor('scan', '/made/up', null),
    newest: kinds.map(([k, r]) => x.jobFor(k, r, 'demo')), failed: x.listJobs({ project: 'demo', status: 'failed', limit: 1e6 }), queued: x.listJobs({ status: 'queued' }),
    heard: x.db.prepare("SELECT DISTINCT project, ref FROM jobs WHERE kind = 'music'").all(),
  });
  const was = answers(s);
  const head = s.head();
  assert.equal(await trimJobs(s.db), gone.length);
  assert.deepEqual(s.db.prepare('SELECT id FROM jobs ORDER BY id').all().map((r) => r.id), [...stays, open].sort((a, b) => a - b));
  assert.equal(answers(s), was);
  assert.deepEqual(s.head(), head, 'the log is not touched');
  assert.equal(await trimJobs(s.db), 0);
  // A job that names one that went as the one to wait for does not wait for ever, and no id comes twice.
  const next = s.enqueueJob({ project: 'demo', ref: 'a9', kind: 'motion', after: [gone[0]] });
  assert.ok(next.id > open);
  assert.equal(s.db.prepare('SELECT waiting FROM jobs WHERE id = ?').get(next.id).waiting, 0);
  // The counts are there after a start, and go on.
  const total = s.jobSummary('demo').total;
  s.close();
  const again = openStore(path.join(dir, 'cut0.db'), { key, verifyFull: true });
  assert.equal(again.jobSummary('demo').total, total);
  again.db.prepare('UPDATE jobs SET ended = ? WHERE ended IS NOT NULL').run(new Date(Date.now() - 99 * DAY).toISOString());
  assert.equal(await trimJobs(again.db), 1, 'the older speech');
  assert.equal(again.jobSummary('demo').total, total);
  again.close();
});

test('after old jobs went, a start and an ingest of the same folder queue nothing they would not have queued', async () => {
  const dir = tempDir('upkeep-ingest');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4', 'tone.wav']);
  const opts = { dataDir: path.join(dir, 'data') };
  const idle = (d) => waitFor(() => { const s = d.store.jobSummary().by_status; return !s.queued && !s.running; }, { timeoutMs: 120000 });
  const ingest = async (d) => { const r = await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: path.join(dir, 'footage') }); assert.ok(r.status < 300, r.text); await idle(d); };
  let d = await startTestDaemon('upkeep', opts);
  const added = [];
  try {
    await ingest(d);
    // Every job once more, as a later version of a measurement does, and all of it long ago.
    for (const j of d.store.listJobs({ limit: 1e4 })) if (j.kind !== 'scan') { const k = d.store.enqueueJob({ project: j.project, ref: j.ref, kind: j.kind, data: j.data }); d.store.finishJob(k.id, j.status, {}); }
    await idle(d);
    d.store.db.prepare('UPDATE jobs SET ended = ?').run(new Date(Date.now() - 99 * DAY).toISOString());
    const count = d.store.jobSummary().total;
    const n = await trimJobs(d.store.db);
    assert.ok(n > 5, `${n} rows`);
    assert.equal(d.store.jobSummary().total, count);
  } finally { await d.stop(); }
  for (let i = 0; i < 2; i++) {
    d = await startTestDaemon('upkeep', opts);
    try {
      await idle(d);
      const from = d.store.db.prepare('SELECT max(id) AS id FROM jobs').get().id;
      await ingest(d);
      added.push(d.store.db.prepare('SELECT kind FROM jobs WHERE id > ? ORDER BY id').all(from).map((r) => r.kind));
    } finally { await d.stop(); }
  }
  assert.deepEqual(added, [['scan'], ['scan']]);
});

test('the daemon does both by itself, and stops with it', async () => {
  const { dir, s, job } = store('round');
  for (let i = 0; i < 3; i++) job('proxy', 'a1', 'done', 90 - i);
  const file = path.join(dir, 'daemon.log');
  fs.writeFileSync(file, 'a line of a made up log\n'.repeat(100));
  const fd = fs.openSync(file, 'a');
  const lines = [];
  const u = startUpkeep({ db: s.db, dataDir: dir, log: (l) => lines.push(l), everyMs: 5, logFile: { fd, max: 1000 } });
  await waitFor(() => lines.length === 2, { timeoutMs: 5000 });
  assert.match(lines[0], /^daemon\.log was full: what was in it is in daemon\.log\.1$/);
  assert.match(lines[1], /^took away 2 rows of finished jobs/);
  u.stop();
  fs.closeSync(fd);
  s.close();
});

// ---------- what is kept of the films ----------

test('the daemon holds what it keeps of the films beside a full read by itself, empties what differs and says so', async () => {
  const { dir, s } = store('kept');
  const lines = [];
  const kept = createKeptCheck({ store: s, dataDir: dir, log: (l) => lines.push(l) });
  assert.equal(await kept(), null, 'no film was opened: nothing is kept');
  assert.equal(keptSaid(dir), null);
  const run = s.startRun({ actor: 'cut0.made', type: 'extractor', tool: 'made', version: '1' }, 'demo', {});
  s.observe(run, [1, 2].map((n) => ({ name: 'made.up', value: n })));
  assert.equal(found(s, 'demo').count, 2);
  const [first, second] = await Promise.all([kept(), kept()]);
  assert.equal(first, second, 'two who ask together share one');
  assert.deepEqual([first.compared, first.differed, first.last], [1, [], null]);
  assert.deepEqual(keptSaid(dir), first);
  assert.deepEqual(lines, []);

  // A record that went without a word in the log.
  s.db.exec("DELETE FROM observations WHERE id = (SELECT max(id) FROM observations)");
  assert.equal(found(s, 'demo').count, 2, 'what is kept missed it');
  const u = startUpkeep({ db: s.db, dataDir: dir, log: (l) => lines.push(l), everyMs: 5, keptFirstMs: 20, kept });
  await waitFor(() => lines.length, { timeoutMs: 5000 });
  u.stop();
  assert.deepEqual(lines, ['what was kept of a film was not what a full read says, so it was emptied and is read again: what was found in each clip']);
  assert.equal(found(s, 'demo').count, 1);
  const said = await waitFor(() => (keptSaid(dir)?.differed.length ? keptSaid(dir) : null), { timeoutMs: 5000 });
  assert.deepEqual([said.differed, said.last.what], [['what was found in each clip'], ['what was found in each clip']]);
  const next = await kept();
  assert.deepEqual([next.differed, next.last], [[], said.last], 'the next time it is the same, and the last time it was not is still known');
  fs.writeFileSync(path.join(dir, 'kept.json'), '{"time":');
  assert.equal(keptSaid(dir), null, 'a file cut off says nothing');
  s.close();
});

test('a clock set far back does not put off the daily comparison', async () => {
  const dir = tempDir('upkeep-clock');
  const s = openStore(path.join(dir, 'cut0.db'), { key: crypto.randomBytes(32) });
  const real = Date.now;
  let times = 0;
  const u = startUpkeep({ db: s.db, dataDir: dir, everyMs: 5, keptFirstMs: 20, kept: async () => { times += 1; } });
  try {
    await waitFor(() => times === 1, { timeoutMs: 5000 });
    Date.now = () => real() - 400 * 24 * 3600 * 1000;
    const until = performance.now() + 5000;
    while (times < 2 && performance.now() < until) await new Promise((r) => { setTimeout(r, 10); });
    assert.equal(times, 2, 'compared again, and then once a day by the new clock');
    await new Promise((r) => { setTimeout(r, 60); });
    assert.equal(times, 2);
  } finally { Date.now = real; u.stop(); s.close(); }
});

test('what a cut0 that was ended in the middle of a write left behind goes at the next start, and nothing else does', async () => {
  const dir = tempDir('upkeep-cut');
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys') };
  await (await startTestDaemon('upkeep', o)).stop();
  const gone = spawn(process.execPath, ['-e', '']);
  await new Promise((r) => { gone.on('exit', r); });
  const put = (at, f) => { fs.writeFileSync(path.join(at, f), 'half'); return path.join(at, f); };
  const left = [
    put(o.dataDir, `.running.json.tmp-${gone.pid}-0a3ce2614347`), put(o.keyDir, `.head.json.tmp-${gone.pid}-0a3ce2614347`), put(o.keyDir, 'head.before.json.tmp'),
    put(o.dataDir, `.cut0.db.restore-${gone.pid}-1f79bf0a`), put(o.dataDir, `.cut0.db.restore-${gone.pid}-1f79bf0a-wal`), put(o.dataDir, 'cut0.db-made'), put(o.dataDir, 'cut0.db-made-3'), put(o.dataDir, 'cut0.db-made-3-journal'),
  ];
  const stay = [
    put(o.dataDir, `.running.json.tmp-${process.pid}-0a3ce2614347`), put(o.dataDir, `.cut0.db.restore-${process.pid}-1f79bf0a`), put(o.dataDir, 'cut0.db.replaced-20260102T030405Z'), put(o.dataDir, 'cut0.db-made-by-me'),
    put(o.dataDir, '.notes.tmp-1'), put(o.keyDir, 'head.json.replaced-20260102T030405Z'), put(o.keyDir, '.my-file'),
  ];
  const d = await startTestDaemon('upkeep', o);
  try {
    assert.deepEqual(left.filter((f) => fs.existsSync(f)), []);
    assert.deepEqual(stay.filter((f) => !fs.existsSync(f)), []);
  } finally { await d.stop(); }
});
