// A start that reads all of the log takes as long as the log is. It says what it is at and how far it
// is, in its log file and to whoever waits; nothing gives up on it, starts it twice or tells a person
// to stop it. Made-up data in the system temp folder; a start is held still to make it long.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { world, freePort, isUp, sleep, unlink, HERE } from './service-made.mjs';
import { startTestDaemon, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { openStore, DAEMON } from '../src/store.mjs';
import { VIEW_TABLES } from '../src/store-schema.mjs';
import { startMeter, doingLine, DOING_LINE } from '../src/start-progress.mjs';
import { holdFolder, folderHolder } from '../src/folder-lock.mjs';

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
