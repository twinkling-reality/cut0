// What cut0 doctor says of a database it cannot read this minute, and that no step it prints, nor the
// page it points to, can cost a person their record. Folders, databases and cut0s are made here.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { world, freePort, isUp, sleep, CLI } from './service-made.mjs';
import { startTestDaemon, tmpDir, ROOT } from './helpers.mjs';
import { runDoctor } from '../src/doctor.mjs';
import { DAEMON } from '../src/store.mjs';

const closing = [];
after(async () => { for (const f of closing.reverse()) await f(); });
const made = (name) => { const w = world(name); closing.push(w.end); return w; };
const PAGE = /docs\/how-to\/back-up-and-restore\.md/;
const OVERWRITE = /backup|in its place|replace|delete|remove|rm /i;
const ask = (w, over = {}, deps = {}) => runDoctor({ dataDir: w.data, keyDir: w.keys, port: w.port, only: 'start', ...over }, deps);
const of = (r, id) => r.checks.find((c) => c.id === id);
// A data folder cut0 ran on, left as a kill leaves it (cut0.db-wal and cut0.db-shm there) or closed.
async function used(name, { killed = false, writes = 5 } = {}) {
  const w = made(name);
  w.port = await freePort();
  const c = await w.serve(w.base, w.port);
  for (let i = 0; i < writes; i++) assert.equal(await w.mint(w.port, `early-${i}`), 201);
  await w.stop(c, killed ? 'SIGKILL' : 'SIGTERM');
  return w;
}

test('a database another program holds for a moment is waited for, and then called busy, never broken', async () => {
  const w = await used('ds-busy', { killed: true });
  const holder = new DatabaseSync(path.join(w.data, 'cut0.db'));
  holder.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
  const busy = of(await ask(w), 'database');
  assert.equal(busy.state, 'missing');
  assert.match(busy.line, /busy/);
  assert.match(busy.fix, /again/);
  assert.doesNotMatch(`${busy.line} ${busy.fix}`, OVERWRITE);
  // Let go while the doctor waits: it is simply read.
  setTimeout(() => { holder.exec('ROLLBACK'); holder.close(); }, 600);
  const read = of(await ask(w), 'database');
  assert.equal(read.state, 'ready', read.line);
});

test('a database this program may not open gets its own reason and a step that changes nothing in it', async () => {
  const w = await used('ds-shut');
  const db = path.join(w.data, 'cut0.db');
  fs.chmodSync(db, 0o000);
  let c = of(await ask(w), 'database');
  assert.equal(c.state, 'missing');
  assert.match(c.line, /may not read/);
  assert.equal(c.fix, `chmod 600 '${db}'`);
  fs.chmodSync(db, 0o400);
  c = of(await ask(w), 'database');
  assert.equal(c.state, 'missing');
  assert.match(c.line, /not written/);
  assert.equal(c.fix, `chmod 600 '${db}'`);
  fs.chmodSync(db, 0o600);
  assert.equal(of(await ask(w), 'database').state, 'ready');
});

test('a folder macOS keeps this program out of is said to be that, and no step touches the database', async (t) => {
  if (!fs.existsSync('/usr/bin/sandbox-exec')) return t.skip('no sandbox-exec here');
  const w = await used('ds-privacy');
  const c = await w.serve(w.base, w.port); // cut0 itself runs on it meanwhile, as it would
  for (const rule of [`(deny file-read-data (subpath "${w.data}"))`, `(deny file-read-data (subpath "${w.data}"))(deny file-write* (subpath "${w.data}"))`, `(deny file-read-data (literal "${path.join(w.data, 'cut0.db')}"))`]) {
    const r = await new Promise((resolve) => execFile('/usr/bin/sandbox-exec', ['-p', `(version 1)(allow default)${rule}`, process.execPath, CLI, 'doctor', '--json', ...w.base, '--port', String(w.port), '--agents', w.at('agents')],
      { env: w.env }, (err, out, errout) => resolve({ code: err?.code ?? 0, out, errout })));
    assert.equal(r.code, 1, r.errout);
    const j = JSON.parse(r.out);
    const bad = j.checks.filter((x) => ['data', 'database'].includes(x.id) && x.state !== 'ready');
    assert.ok(bad.length, rule);
    assert.ok(bad.some((x) => /macOS/.test(x.line) && /System Settings > Privacy & Security/.test(x.fix)), JSON.stringify(bad));
    for (const x of bad) assert.doesNotMatch(`${x.line} ${x.fix}`, OVERWRITE);
  }
  await w.stop(c);
});

test('a database that cannot be opened on a full disk is said to be that, and the disk is not called broken', async () => {
  const w = await used('ds-full');
  const unread = { lookAtLog: async () => ({ why: 'unread', error: 'disk I/O error' }) };
  const seen = async (free) => of(await ask(w, {}, { parts: unread, statfs: async () => ({ bavail: free / 4096, bsize: 4096 }) }), 'database');
  const full = await seen(8192);
  assert.deepEqual([full.state, full.line, full.fix], ['missing', 'cut0.db cannot be opened: the disk it is on is full. That does not mean that it is damaged.', 'Free some space on that disk, then run this again.']);
  assert.match((await seen(10 * 1024 ** 3)).fix, /First Aid/, 'with room on it, the fault is another one');
});

test('only a database that is damaged, seen more than once, is pointed to the page about backups', async () => {
  const w = await used('ds-damaged');
  const db = path.join(w.data, 'cut0.db');
  const whole = fs.readFileSync(db);
  fs.writeFileSync(db, Buffer.concat([Buffer.from('made up words, no database at all'), whole.subarray(33)]));
  const c = of(await ask(w), 'database');
  assert.equal(c.state, 'missing');
  assert.match(c.line, /damaged/);
  assert.match(c.fix, PAGE);
  assert.match(c.fix, /keeps? (it|the old one|this one)/);
  // Damage that is there for one look and gone at the next is a file caught while it was written.
  setTimeout(() => fs.writeFileSync(db, whole), 250);
  assert.equal(of(await ask(w), 'database').state, 'ready');
});

test('events that still wait in cut0.db-wal are not left out without a word', async () => {
  const w = await used('ds-wal', { killed: true, writes: 12 });
  const all = w.events();
  const before = fs.readFileSync(path.join(w.data, 'cut0.db'));
  assert.ok(fs.statSync(path.join(w.data, 'cut0.db-wal')).size > 0);
  fs.rmSync(path.join(w.data, 'cut0.db-shm'));
  const r = await ask(w);
  const c = of(r, 'database');
  assert.equal(c.state, 'ready');
  assert.doesNotMatch(c.line, /: \d+ events? in its log\.$/);
  assert.match(c.line, /cut0\.db-wal/);
  assert.equal(of(r, 'keys').state, 'ready', of(r, 'keys').line);
  assert.ok(!fs.existsSync(path.join(w.data, 'cut0.db-shm')), 'the look made no file');
  assert.deepEqual(fs.readFileSync(path.join(w.data, 'cut0.db')), before);
  const c2 = await w.serve(w.base, w.port);
  await w.stop(c2);
  assert.ok(w.events() >= all);
});

test('asked all through starts and stops, the doctor never calls the database broken', async () => {
  const dataDir = tmpDir('ds-loop');
  closing.push(() => { for (const d of [dataDir, `${dataDir}-keys`]) fs.rmSync(d, { recursive: true, force: true }); });
  const port = await freePort();
  let on = true;
  const starts = (async () => { let n = 0; const until = Date.now() + 12000; while (Date.now() < until) { const d = await startTestDaemon('ds', { dataDir }); for (let i = 0; i < 20; i++) d.store.mintToken(DAEMON, { lane: `l-${n}-${i}`, scopes: ['read'], note: 'x'.repeat(1500) }); await d.stop(); n += 1; } return n; })().finally(() => { on = false; });
  let asks = 0;
  const said = new Map();
  while (on) { const c = of(await runDoctor({ dataDir, keyDir: `${dataDir}-keys`, port, only: 'start' }), 'database'); asks += 1; if (c.state !== 'ready') said.set(c.line, c.fix); }
  const n = await starts;
  assert.ok(n > 5 && asks > 5, `${n} starts, ${asks} asks`);
  assert.deepEqual([...said], []);
});

test('the port: which cut0 has it, and no step that starts a second cut0 on the same data folder', async () => {
  const w = await used('ds-port');
  const c = await w.serve(w.base, w.port);
  let p = of(await ask(w), 'port');
  assert.equal(p.state, 'ready');
  assert.match(p.line, new RegExp(`already answering on ${w.port} .*process ${c.pid}`));
  // Asked about another port while it runs: another start on this folder would be refused.
  const other = await freePort();
  p = of(await ask(w, { port: other }), 'port');
  assert.equal(p.state, 'missing');
  assert.match(p.line, new RegExp(`already running on this data folder, on port ${w.port}`));
  // Stuck: it holds the port and says nothing.
  c.kill('SIGSTOP');
  try { p = of(await ask(w, {}, { limitMs: 2000 }), 'port'); } finally { c.kill('SIGCONT'); }
  assert.equal(p.state, 'missing');
  assert.match(p.line, new RegExp(`cut0 \\(process ${c.pid}\\) has port ${w.port}`));
  assert.doesNotMatch(p.fix, /another port|CUT0_PORT/);
  // A cut0 of another data folder on the port: this one cannot start there.
  p = of(await ask(w, { dataDir: w.at('new data'), keyDir: w.at('new keys') }), 'port');
  assert.equal(p.state, 'missing');
  assert.match(p.line, /another data folder/);
  assert.match(p.fix, new RegExp(`^CUT0_PORT=\\d+ CUT0_DATA='${w.at('new data')}' zsh `));
  await w.stop(c);
  // Another program: the step names this data folder, and starts cut0 on it.
  const mute = net.createServer((s) => s.end('something else')).listen(0, '127.0.0.1');
  await new Promise((resolve) => mute.once('listening', resolve));
  p = of(await ask(w, { port: mute.address().port }), 'port');
  mute.close();
  assert.equal(p.state, 'missing');
  assert.match(p.fix, new RegExp(`^CUT0_PORT=${mute.address()?.port ?? '\\d+'}? ?|CUT0_DATA='${w.data}'`));
  assert.match(p.fix, new RegExp(`CUT0_DATA='${w.data}' zsh `));
});

test('what stops a start without the log being opened by cut0: the head beyond the log, a key folder of another log, a key that is none', async () => {
  const w = await used('ds-head');
  const older = fs.readFileSync(path.join(w.data, 'cut0.db'));
  const c = await w.serve(w.base, w.port);
  // While cut0 writes, its head moves between two looks: that is no fault.
  const asks = Promise.all(Array.from({ length: 4 }, () => ask(w)));
  for (let i = 0; i < 30; i++) await w.mint(w.port, `moving-${i}`);
  for (const r of await asks) assert.equal(of(r, 'keys').state, 'ready', of(r, 'keys').line);
  await w.stop(c);
  fs.writeFileSync(path.join(w.data, 'cut0.db'), older);
  let k = of(await ask(w), 'keys');
  assert.equal(k.state, 'missing');
  assert.match(k.line, /The log ends at event \d+, and the head kept in .* is event \d+/);
  assert.match(k.fix, PAGE);
  fs.renameSync(w.data, w.at('moved'));
  k = of(await ask(w), 'keys');
  assert.equal(k.state, 'missing');
  assert.match(k.line, /There is no log in the data folder, and the head kept in .* is event \d+/);
  assert.match(k.fix, /--data <folder>/);
  fs.renameSync(w.at('moved'), w.data);
  fs.writeFileSync(path.join(w.keys, 'log.key'), 'short\n');
  k = of(await ask(w), 'keys');
  assert.equal(k.state, 'missing');
  assert.match(k.line, /log\.key .* is not a key/);
});

// The page's own steps, run as they are printed, in a shell, on a folder left by a crash.
test('the steps of the page about backups put a backup in, keep the old database whole, and can be undone', async () => {
  const text = fs.readFileSync(path.join(ROOT, 'docs', 'how-to', 'back-up-and-restore.md'), 'utf8');
  const blocks = [...text.matchAll(/<!-- steps: (\w+) -->\s*```sh\n([\s\S]*?)```/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(blocks.map(([n]) => n), ['aside', 'put', 'start', 'undo']);
  const step = Object.fromEntries(blocks);
  const w = await used('ds-page');
  let c = await w.serve(w.base, w.port);
  assert.equal((await w.cut0(['backup', '--api', `http://127.0.0.1:${w.port}`, '--data', w.data])).code, 0);
  const inBackup = w.events();
  for (let i = 0; i < 60; i++) await w.mint(w.port, `later-${i}`);
  await w.stop(c, 'SIGKILL');
  const all = w.events();
  assert.ok(all > inBackup && fs.statSync(path.join(w.data, 'cut0.db-wal')).size > 0);
  const name = fs.readdirSync(path.join(w.data, 'backups')).sort().pop();
  const shell = (lines) => new Promise((resolve) => {
    fs.writeFileSync(w.at('typed'), `set -e\n${lines.replaceAll('../cut0-data', w.data.replaceAll(' ', '\\ ')).replace('cut0-20260101T030000Z-e1200-3f9a0c21.db.zst', name).replace(/^node /, `'${process.execPath}' `)}`);
    execFile('/bin/zsh', ['-f', w.at('typed')], { cwd: ROOT, env: w.env }, (err, out, errout) => resolve({ code: err ? err.code : 0, all: out + errout }));
  });
  for (const s of ['aside', 'put']) { const r = await shell(step[s]); assert.equal(r.code, 0, r.all); }
  assert.deepEqual(fs.readdirSync(w.data).filter((n) => n.startsWith('cut0.db')), ['cut0.db']);
  assert.equal(fs.statSync(path.join(w.data, 'cut0.db')).mode & 0o777, 0o600);
  assert.match(step.start, /--accept-log/);
  c = await w.serve([...w.base, '--accept-log'], w.port);
  assert.equal(c.over(), false, w.handLog());
  assert.equal(await w.mint(w.port, 'after'), 201);
  await w.stop(c);
  assert.ok(w.events() >= inBackup && w.events() < all);
  c = await w.serve(w.base, w.port);
  assert.equal(c.over(), false, `the next start needs nothing: ${w.handLog()}`);
  await w.stop(c);
  // The old database is whole beside it, and goes back with every event it had.
  const kept = fs.readdirSync(w.data).find((n) => n.startsWith('replaced'));
  assert.deepEqual(fs.readdirSync(path.join(w.data, kept)).sort(), ['cut0.db', 'cut0.db-shm', 'cut0.db-wal']);
  const r = await shell(step.undo);
  assert.equal(r.code, 0, r.all);
  assert.equal(w.events(), all);
  assert.equal(await isUp(w.port), false);
  await sleep(0);
});
