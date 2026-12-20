// A start that reads all of the log takes as long as the log is. It says what it is at and how far it
// is, in its log file and to whoever waits; nothing gives up on it, starts it twice or tells a person
// to stop it. Made-up data in the system temp folder; a start is held still to make it long.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { world, freePort, isUp, sleep, unlink, HERE } from './service-made.mjs';
import { startTestDaemon, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { openStore, DAEMON } from '../src/store.mjs';
import { VIEW_TABLES } from '../src/store-schema.mjs';
import { startMeter, doingLine, startingLine, DOING_LINE } from '../src/start-progress.mjs';
import { askAsLead } from '../src/lead-door.mjs';
import { notSent } from '../src/cli-said.mjs';
import { holdFolder, folderHolder } from '../src/folder-lock.mjs';
import { probePort } from '../src/doctor-probes.mjs';

const made = [];
after(async () => { for (const w of made) await w.end(); });

test('a short start says nothing; a long one what it is at, now and then, and when it is through', () => {
  let t = 0;
  const said = [];
  const logged = [];
  const meter = () => startMeter({ say: (o) => said.push(o.doing), log: (l) => logged.push(l), now: () => t });
  const quick = meter();
  t = 1000; quick.step('check', 2048, 4000);
  quick.end();
  assert.deepEqual([said, logged], [[], []]);
  t = 0;
  const long = meter();
  for (t = 0; t <= 30000; t += 100) long.step('check', t * 10, 300001);
  for (; t <= 31000; t += 100) long.step('compare', 3, 60);
  for (; t <= 45000; t += 100) long.step('build', (t - 31000) * 10, 300001);
  long.end();
  assert.deepEqual(logged.slice(0, 2), ['cut0 is still starting. It checks that its log is whole: 15,000 of 300,001 events.', 'cut0 is still starting. It checks that its log is whole: 115,000 of 300,001 events.']);
  assert.equal(logged.at(-1), 'cut0 has read its log, in 45 seconds.');
  assert.ok(logged.length >= 6 && logged.length <= 8, logged.join('\n'));
  assert.ok(said.length > 60 && said.length < 100, String(said.length));
  assert.equal(said.pop(), null);
  for (const l of said) assert.match(l, DOING_LINE);
});

test('a log is counted as it is read, up to its end', () => {
  const steps = [];
  const store = openStore(path.join(tempDir('long-log'), 'cut0.db'), { onStep: (...a) => steps.push(a) });
  store.atomic(() => { for (let i = 0; i < 5000; i++) store.createProject(DAEMON, { id: `film-${i}`, title: 'Made up' }); });
  steps.length = 0;
  assert.equal(store.verifyChain().ok, true);
  assert.deepEqual(steps.splice(0), [['check', 2048, store.head().id], ['check', 4096, store.head().id]]);
  assert.deepEqual(store.rebuildViews().changed, []);
  assert.deepEqual(steps.filter(([what]) => what === 'build'), [['build', 2048, store.head().id], ['build', 4096, store.head().id]]);
  for (const what of ['compare', 'order']) { const of = steps.filter(([w]) => w === what); assert.ok(of.length > 10 && of.at(-1)[1] === of.at(-1)[2], what); }
  store.close();
});

test('cut0 writes it into its log file as it starts, before its port is there, and then that it is through', async (t) => {
  const dir = tempDir('long-said');
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') };
  const first = await startTestDaemon('long', o);
  first.store.atomic(() => { for (let i = 0; i < 5000; i++) first.store.createProject(DAEMON, { id: `film-${i}`, title: 'Made up' }); });
  const end = first.store.head().id;
  await first.stop();
  const lines = [];
  const had = console.log;
  console.log = (...a) => lines.push(a.join(' ').replace(/^\S+ /, ''));
  let d;
  try { d = await startTestDaemon('long', { ...o, quiet: false, verifyFull: true, meter: { afterMs: 0 } }); } finally { console.log = had; }
  t.after(() => d.stop());
  const num = end.toLocaleString('en-US');
  const at = (line) => { const i = typeof line === 'string' ? lines.indexOf(line) : lines.findLastIndex((l) => line.test(l)); assert.ok(i >= 0, `${line}\n${lines.filter((l) => !l.includes('link')).join('\n')}`); return i; };
  const order = [`cut0 is still starting. It checks that its log is whole: 2,048 of ${num} events.`, `cut0 is still starting. It compares its tables with its log: 1 of ${VIEW_TABLES.length} tables.`, `cut0 is still starting. It builds its tables from its log: 2,048 of ${num} events.`, /^cut0 is still starting\. It puts its tables in order: 1 of \d+ steps\.$/].map(at);
  order.push(lines.findIndex((l) => /^cut0 has read its log, in \d+ seconds\.$/.test(l)), lines.findIndex((l) => l.startsWith('cut0 on http://localhost:')));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.equal(JSON.parse(fs.readFileSync(path.join(o.dataDir, 'running.json'), 'utf8')).doing ?? null, null);
});

test('a long start answers on its port from its beginning: how far it is, and nothing of what it holds', async (t) => {
  const dir = tempDir('long-answers');
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') };
  const first = await startTestDaemon('long', o);
  first.store.atomic(() => { for (let i = 0; i < 12000; i++) first.store.createProject(DAEMON, { id: `film-${i}`, title: 'Made up' }); });
  const total = first.store.head().id.toLocaleString('en-US');
  await first.stop();
  const port = await freePort();
  const ask = (p, o2 = {}) => fetch(`http://localhost:${port}${p}`, o2).then(async (r) => ({ status: r.status, type: r.headers.get('content-type'), realm: r.headers.get('www-authenticate'), text: await r.text() })).catch(() => null);
  const starting = startTestDaemon('long', { ...o, port, verifyFull: true, partsFrom: 1000 });
  let up = false;
  starting.then(() => { up = true; }, () => { up = true; });
  const said = [];
  while (!up) { const r = await Promise.all([ask('/'), ask('/api/status'), ask('/api/board/state?project=film-1', { headers: { 'sec-fetch-site': 'same-origin' } }), ask('/mcp', { method: 'POST', body: '{}' }), ask('/board.css'), probePort(port), askAsLead(`http://localhost:${port}`, 'made-up', { route: '/api/status' })]); if (!up && r.every(Boolean)) said.push(r); }
  const d = await starting;
  t.after(() => d.stop());
  // A round in which all of them found the port open; it may open in the middle of one.
  const [page, status, read, mcp, css, probe, lead] = said.find((r) => r.slice(0, 4).every((x) => x.status === 503) && r[5].state !== 'free' && r[6].why === 'starting') ?? assert.fail(JSON.stringify(said).slice(0, 400));
  const line = new RegExp(`^cut0 is still starting\\.( It (checks that its log is whole|compares its tables with its log): [\\d,]+ of (${total} events|\\d+ tables)\\.)?$`);
  assert.match(page.type, /^text\/html/);
  assert.match(page.text, /<h1 class="only-title">cut0 is starting<\/h1>/);
  assert.match(page.text, /http-equiv="refresh"/);
  for (const r of [status, read, mcp]) { assert.equal(r.status, 503); assert.match(JSON.parse(r.text).line, line); assert.deepEqual(Object.keys(JSON.parse(r.text)).filter((k) => k !== 'count'), ['error', 'line']); }
  // On the page one count of its records, which never goes back, whatever the start is at.
  const counts = said.map((r) => /Reading your records: ([\d,]+) of ([\d,]+)</.exec(r[0].text)).filter(Boolean).map((m) => [Number(m[1].replaceAll(',', '')), m[2]]);
  assert.ok(counts.length && counts.every(([n, all], i) => all === total && (!i || n >= counts[i - 1][0])), JSON.stringify(counts));
  assert.equal(css.status, 200);
  assert.equal(probe.state, 'cut0', 'whoever looks for it there knows it');
  // A command with the lead's key keeps it, and is told why.
  assert.match(lead.line, line);
  assert.deepEqual(notSent(lead, { api: `http://localhost:${port}`, data: o.dataDir }), { code: 1, line: `${lead.line} Nothing was asked. Run this again when it is up.` });
  assert.deepEqual([startingLine(`${lead.line} Open http://made.up/`), startingLine('cut0 is still starting. It asks for your key.x'), startingLine(null)], [null, null, null]);
  // Then the board itself, on the same port, with everything checked.
  assert.equal((await ask('/api/status')).status, 401);
  assert.equal(d.port, port);
  assert.deepEqual([d.chain.ok, d.views.changed], [true, []]);
});

test('a start that does not come up gives its port back', async () => {
  const dir = tempDir('long-fails');
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') };
  const first = await startTestDaemon('long', o);
  first.store.atomic(() => { for (let i = 0; i < 3000; i++) first.store.createProject(DAEMON, { id: `film-${i}`, title: 'Made up' }); });
  await first.stop();
  const head = path.join(o.keyDir, 'head.json');
  const kept = JSON.parse(fs.readFileSync(head, 'utf8'));
  fs.writeFileSync(head, JSON.stringify({ ...kept, id: kept.id + 5 }));
  const port = await freePort();
  for (const how of [{ partsFrom: 1000 }, { partsFrom: 1000, apartBytes: 0 }]) {
    await assert.rejects(startTestDaemon('long', { ...o, port, ...how }), /events were cut off the end/);
    assert.equal((await probePort(port)).state, 'free');
  }
});

test('a start that is busy with a large log answers all the same, from before the log is open', async (t) => {
  const dir = tempDir('long-busy');
  const o = { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') };
  const first = await startTestDaemon('long', o);
  first.store.atomic(() => { for (let i = 0; i < 3000; i++) first.store.createProject(DAEMON, { id: `film-${i}`, title: 'Made up' }); });
  await first.stop();
  const port = await freePort();
  // Asked from a thread of its own, at both addresses: this one is as busy as the start.
  const asker = new Worker(`const { parentPort, workerData: port } = require('node:worker_threads');
    const said = []; let over = false; parentPort.on('message', () => { over = true; });
    (async () => { for (let n = 0; !over; n++) {
      const at = n % 2 ? '127.0.0.1' : '[::1]';
      said.push(await fetch('http://' + at + ':' + port + '/').then(async (r) => ({ at, status: r.status, text: await r.text() }), () => ({ at, status: 0 })));
      await new Promise((r) => setTimeout(r, 20));
    } parentPort.postMessage(said); })();`, { eval: true, workerData: port });
  t.after(() => asker.terminate());
  // Nothing else is done for a while as it is opened, and again as it is read.
  const still = new Int32Array(new SharedArrayBuffer(4));
  let n = 0;
  const now = () => { if ([5, 60].includes(++n)) Atomics.wait(still, 0, 0, 1500); return performance.now(); };
  const d = await startTestDaemon('long', { ...o, port, verifyFull: true, apartBytes: 0, meter: { now } });
  let up = true;
  const stop = async () => { if (up) { up = false; await d.stop(); } };
  t.after(stop);
  asker.postMessage('over');
  const said = await new Promise((resolve) => asker.once('message', resolve));
  const line = (r) => /<p class="only-line">([^<]*)<\/p>/.exec(r.text)?.[1];
  const meanwhile = said.filter((r) => r.status === 503);
  for (const at of ['127.0.0.1', '[::1]']) assert.ok(meanwhile.filter((r) => r.at === at).length > 10, `${at}: ${meanwhile.length} of ${said.length}`);
  const far = meanwhile.map((r) => /^Reading your records: ([\d,]+) of ([\d,]+)$/.exec(line(r) ?? '')).filter(Boolean).map((m) => Number(m[1].replaceAll(',', '')) / Number(m[2].replaceAll(',', '')));
  assert.ok(far.some((x) => x >= 0.95) && far.every((x, i) => !i || x >= far[i - 1]), JSON.stringify([...new Set(meanwhile.map(line))]));
  // Once it has answered it is never found closed, up to the board's own answer.
  assert.deepEqual(said.slice(said.findIndex((r) => r.status === 503)).filter((r) => r.status === 0), []);
  assert.equal((await fetch(`http://localhost:${port}/api/status`)).status, 401);
  await stop();
  assert.equal((await probePort(port)).state, 'free');
});

test('the note of a data folder passes on such a line and no other text', async () => {
  const dir = tempDir('long-note');
  const hold = await holdFolder(dir);
  try {
    for (const [doing, want] of [[doingLine('build', 2048, 9000), 'It builds its tables from its log: 2,048 of 9,000 events.'], [doingLine('compare', 2, 60), 'It compares its tables with its log: 2 of 60 tables.'], [doingLine('order', 2, 40), 'It puts its tables in order: 2 of 40 steps.'], ['It asks for your key: 2 of 3 steps. Type it', null], ['open http://made.up/ now', null], [7, null], [null, null]]) {
      hold.say({ doing });
      assert.equal((await folderHolder(dir)).doing, want);
    }
  } finally { hold.release(); }
});

test('the start script waits for as long as it goes on, says how far it is, and never starts another', { timeout: 120000 }, async () => {
  const w = world('long-start');
  made.push(w);
  const port = await freePort();
  const env = { ...w.env, PATH: `${path.dirname(process.execPath)}:${w.env.PATH}`, CUT0_PORT: String(port), CUT0_DATA: w.data };
  const dev = (...args) => new Promise((resolve) => {
    execFile('/bin/zsh', [path.join(HERE, 'scripts', 'dev.zsh'), ...args], { cwd: w.dir, env }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: unlink(stdout + stderr) }));
  });
  const note = path.join(w.data, 'running.json');
  const t0 = Date.now();
  const start = dev('start', '--keys', w.keys, '--claude-projects', w.at('chats'));
  const pid = await waitFor(() => { try { const n = JSON.parse(fs.readFileSync(note, 'utf8')); if (n.state !== 'starting') return false; process.kill(n.pid, 'SIGSTOP'); return n.pid; } catch { return false; } }, { timeoutMs: 20000, everyMs: 1 });
  try {
    assert.equal(await isUp(port).catch(() => false), false, 'caught before it took its port');
    assert.match((await dev('status')).out, new RegExp(`^starting \\(pid ${pid}\\)\\. .*daemon\\.log says what it does`));
    // What a long log would have it say.
    const n = JSON.parse(fs.readFileSync(note, 'utf8'));
    assert.deepEqual([n.pid, n.state], [pid, 'starting']);
    fs.writeFileSync(note, `${JSON.stringify({ ...n, doing: doingLine('check', 412000, 1049432) })}\n`);
    assert.equal((await dev('status')).out.trim(), `starting (pid ${pid}). It checks that its log is whole: 412,000 of 1,049,432 events.`);
    // The other commands: no word of starting it, whether they were given the folder or not.
    for (const args of [['status', '--data', w.data], ['board-link', '--data', w.data], ['read', 'cut0://projects', '--data', w.data, '--token', 'made-up']]) {
      const r = await w.cut0([...args, '--keys', w.keys]);
      assert.deepEqual([r.code, r.stdout], [1, ''], `${args[0]} ${r.all}`);
      assert.match(r.stderr, /^cut0 is still starting on the data folder .*cut0 data\. It checks that its log is whole: 412,000 of 1,049,432 events\. Nothing was asked\. Run this again when it is up\.\n$/);
    }
    const second = dev('start', '--keys', w.keys);
    // The script gave up after ten seconds once.
    await sleep(Math.max(0, 12500 - (Date.now() - t0)));
    const early = await Promise.race([start, second, sleep(200).then(() => null)]);
    assert.equal(early, null, `both still wait ${early?.out}`);
    process.kill(pid, 'SIGCONT');
    const [a, b] = [await start, await second];
    for (const r of [a, b]) {
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, new RegExp(`up on http://localhost:${port} `));
      assert.match(r.out, /cut0 reads its log before it opens the board\. This waits for it\.\n {2}It checks that its log is whole: 412,000 of 1,049,432 events\./);
      assert.doesNotMatch(r.out, /stop|unclean/i);
    }
    assert.match(b.out, new RegExp(`^cut0 is starting already \\(pid ${pid}\\)\\. This waits for it\\.`));
    assert.equal(JSON.parse(fs.readFileSync(note, 'utf8')).doing, null);
    assert.match((await dev('status')).out, new RegExp(`^up on http://localhost:${port} \\(pid ${pid}\\)`));
  } finally {
    try { process.kill(pid, 'SIGCONT'); } catch { /* ended */ }
    assert.equal((await dev('stop')).out.trim(), 'stopped');
  }
});
