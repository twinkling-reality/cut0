// cut0 that was ended without a stop, with a long log: when nothing but it wrote to the database since all of
// it was checked, the next start opens at once and checks every event and table while cut0 is used. When
// anything else did, or cannot be excluded, all of it is checked first, as ever. What only the check beside
// can find is found by it, and until then it can be seen: here it is made by signing a changed file, which
// takes the key.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fork } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as nap } from 'node:timers/promises';
import { bearer, boardGet, request, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { LEFT_FILE, filesNow, readLeft, writeLeft } from '../src/as-left.mjs';
import { COLS } from '../src/store-schema.mjs';
import { hashEvent } from '../src/store-chain.mjs';
import { emptyWal } from '../src/sqlite-safe.mjs';

const ROOT = tmpDir('as-left');
const running = new Set();
after(() => { for (const p of running) p.kill('SIGKILL'); fs.rmSync(ROOT, { recursive: true, force: true }); });

let n = 0;
const place = (more = {}) => { const dataDir = path.join(ROOT, `d${n++}`); return { dataDir, keyDir: `${dataDir}-keys`, partsFrom: 1, backup: false, seed: false, ...more }; };
const dbOf = (o) => path.join(o.dataDir, 'cut0.db');
const keyOf = (o) => Buffer.from(fs.readFileSync(path.join(o.keyDir, 'log.key'), 'utf8').trim(), 'hex');
const leftOf = (o) => JSON.parse(fs.readFileSync(path.join(o.keyDir, LEFT_FILE), 'utf8'));
async function process_(o) {
  const p = fork(new URL('./fixtures/cut0-process.mjs', import.meta.url), [JSON.stringify(o)], { silent: true });
  running.add(p);
  const heard = [];
  p.on('message', (m) => heard.push(m));
  const gone = new Promise((r) => { p.on('exit', () => { running.delete(p); r(); }); });
  const hears = (what) => waitFor(() => heard.find((m) => m[what] || m.failed), { everyMs: 5, timeoutMs: 20000 });
  const { up, failed } = await hears('up');
  assert.ok(up, failed);
  return {
    up, heard, write: async (k) => { heard.length = 0; p.send({ write: k }); return (await hears('wrote')).wrote; }, on: (ms) => p.send({ writeOn: ms }),
    kill: async () => { p.kill('SIGKILL'); await gone; }, stop: async () => { p.send({ stop: true }); await gone; },
  };
}
// A cut0 that wrote k events, was left alone for a moment, and was then ended without a stop.
async function killed(k = 30, more) {
  const o = place(more);
  const p = await process_(o);
  const head = await p.write(k);
  await waitFor(() => { try { return readLeft(o.keyDir, keyOf(o), dbOf(o))?.id === head; } catch { return false; } }, { everyMs: 20, timeoutMs: 8000 });
  await p.kill();
  return { o, head };
}
const raw = (o, change) => { const db = new DatabaseSync(dbOf(o)); try { for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER ${t.name}`); if (typeof change === 'function') change(db); else db.exec(change); } finally { db.close(); } };
// Bytes written into the file itself, past SQLite: every place that holds the one text holds the other.
function bytes(file, from, to) {
  const all = fs.readFileSync(file);
  const fd = fs.openSync(file, 'r+');
  let n = 0;
  for (let i = all.indexOf(from); i >= 0; i = all.indexOf(from, i + 1)) { fs.writeSync(fd, to, i); n++; }
  fs.closeSync(fd);
  return n;
}
async function said(fn) {
  const lines = [];
  const was = console.log;
  console.log = (...a) => lines.push(a.slice(1).join(' '));
  try { return { r: await fn(), lines }; } finally { console.log = was; }
}

test('after an end without a stop the log is there at once, is written to, and all of it is checked beside', async () => {
  const { o, head } = await killed();
  assert.equal(fs.statSync(path.join(o.keyDir, LEFT_FILE)).mode & 0o777, 0o600);
  const { r: d, lines } = await said(async () => {
    const d = await startTestDaemon('as-left', { ...o, quiet: false });
    assert.deepEqual([d.chain.asLeft, d.chain.events, d.views.changed], [true, head, []]);
    d.store.createProject(DAEMON, { id: 'while-it-is-checked', title: 'Made up' });
    assert.equal((await request(`${d.api}/api/status`, { headers: bearer(d.leadToken) })).json.chain.ok, true);
    assert.deepEqual(await d.checked, { ok: true, events: head, changed: [] });
    return d;
  });
  assert.ok(lines.includes(`the log and its tables are as cut0 left them, ${head} events: all of it is checked while cut0 runs`), lines.join('\n'));
  assert.ok(lines.some((l) => l.startsWith(`the whole log was read through while cut0 ran: intact, ${head} events`)), lines.join('\n'));
  const end = d.store.head().id;
  await d.stop();
  const next = await startTestDaemon('as-left', o);
  assert.equal(next.chain.fastPath, true, 'checked, so a stop is a clean one');
  assert.equal(next.chain.events, end);
  assert.equal(next.checked, null);
  assert.deepEqual([next.store.verifyChain().ok, next.store.rebuildViews().changed], [true, []]);
  await next.stop();
});

test('whatever else wrote to the database, or took its place, is met by the whole check first', async () => {
  const cases = {
    'an event changed': [(o) => raw(o, "UPDATE events SET payload = replace(payload, 'Made up', 'Made down') WHERE id = 7"), /at event 7/],
    'events cut off': [(o) => raw(o, 'DELETE FROM events WHERE id > 20'), /cut off the end/],
    'a table changed': [(o) => raw(o, "UPDATE projects SET title = 'Changed'"), null, ['projects']],
    'a time set back': [(o) => { const st = fs.statSync(dbOf(o)); raw(o, "UPDATE projects SET title = 'Changed'"); fs.utimesSync(dbOf(o), st.atime, st.mtime); }, null, ['projects']],
    'a copy in its place': [(o) => { fs.copyFileSync(dbOf(o), `${dbOf(o)}.new`); fs.renameSync(`${dbOf(o)}.new`, dbOf(o)); }, null, []],
    'its log beside it gone': [(o) => { fs.rmSync(`${dbOf(o)}-wal`); }, /./],
    'words of somebody without the key': [(o) => { const f = path.join(o.keyDir, LEFT_FILE); const m = leftOf(o); raw(o, "UPDATE projects SET title = 'Changed'"); fs.writeFileSync(f, JSON.stringify({ ...m, files: filesNow(dbOf(o)) }), { mode: 0o600 }); }, null, ['projects']],
    'a Mac that was started again': [(o) => { const f = path.join(o.keyDir, LEFT_FILE); fs.writeFileSync(f, JSON.stringify({ ...leftOf(o), booted: leftOf(o).booted - 3600 })); }, null, []],
  };
  for (const [what, [change, refused, changed]] of Object.entries(cases)) {
    const { o } = await killed(25);
    change(o);
    if (refused) { await assert.rejects(startTestDaemon('as-left', o), refused, what); continue; }
    const d = await startTestDaemon('as-left', o);
    assert.deepEqual([d.chain.asLeft, d.views.changed, d.checked], [undefined, changed, null], what);
    await d.stop();
  }
});

test('an end in the middle of writing loses nothing that was written, whatever the next start could open with', async () => {
  const o = place();
  let last = 0;
  const seen = [];
  for (const ms of [3, 40, 90, 150, 260]) {
    const p = await process_(o);
    seen.push(!!p.up.chain.asLeft);
    assert.ok(p.up.head.id >= last, `${p.up.head.id} after ${last}`);
    p.on(4);
    await waitFor(() => p.heard.some((m) => m.wrote), { everyMs: 2 });
    await nap(ms);
    await p.kill();
    last = p.heard.at(-1).wrote;
  }
  const d = await startTestDaemon('as-left', { ...o, verifyFull: true });
  assert.ok(d.store.head().id >= last);
  assert.deepEqual([d.chain.ok, d.views.changed, d.chain.asLeft], [true, [], undefined], JSON.stringify(seen));
  await d.stop();
});

// Changes the database and signs it as if cut0 had left it so.
async function changedAndSigned(change, past = null) {
  const { o, head } = await killed(40);
  raw(o, change);
  const db = new DatabaseSync(dbOf(o), { readOnly: true });
  const last = { ...db.prepare('SELECT id, hash FROM events ORDER BY id DESC LIMIT 1').get() };
  db.close();
  past?.(dbOf(o));
  fs.writeFileSync(path.join(o.keyDir, 'head.json'), `${JSON.stringify(last)}\n`, { mode: 0o600 });
  writeLeft(o.keyDir, keyOf(o), { head: last, keyed: true, files: filesNow(dbOf(o)) });
  return { o, head };
}
// An event as anybody can write one who has no key: chained with SHA-256 alone, as before there was one.
const unkeyed = (id, { after: prev, ...more } = {}) => (db) => {
  const was = prev ?? db.prepare('SELECT hash FROM events WHERE id = ?').get(id - 1)?.hash ?? '0'.repeat(64);
  const row = { time: '2026-01-01T00:00:00.000Z', schema: 1, kind: 'project', project: 'added', actor: 'cut0.daemon', actor_type: 'daemon', actor_tool: 'cut0', actor_version: '1', run: null, ref: null, about_asset: null, about_in: null, about_out: null, derived_from: '[]', class: 'D', payload: '{"id":"added","title":"Added"}', ...more, id };
  db.prepare(`INSERT INTO events (${COLS.join(', ')}, prev, hash) VALUES (${COLS.map(() => '?').join(', ')}, ?, ?)`).run(...COLS.map((c) => row[c]), was, hashEvent(was, row, null));
};

test('a changed event that only the check beside can find is named by it, and nothing more is written to the log', async () => {
  const { o } = await changedAndSigned("UPDATE events SET payload = replace(payload, 'Made up', 'Made down') WHERE id = 9");
  const { r: d, lines } = await said(async () => { const d = await startTestDaemon('as-left', { ...o, quiet: false }); assert.equal(d.chain.asLeft, true); assert.equal((await d.checked).ok, false); return d; });
  assert.ok(lines.some((l) => /THE LOG IS BROKEN: .* at event 9,/.test(l)), lines.join('\n'));
  assert.throws(() => d.store.createProject(DAEMON, { id: 'after', title: 'x' }), /does not hold together at event 9/);
  const st = await request(`${d.api}/api/status`, { headers: bearer(d.leadToken) });
  assert.equal(st.json.chain.ok, false);
  assert.equal(fs.existsSync(path.join(o.keyDir, LEFT_FILE)), false);
  await d.stop();
  assert.equal(fs.existsSync(path.join(o.keyDir, LEFT_FILE)), false, 'nor by the stop');
  await assert.rejects(startTestDaemon('as-left', o), /at event 9/);
});

test('a changed table that only the check beside can find is made again by it, and that is said', async () => {
  const { o } = await changedAndSigned("UPDATE projects SET title = 'Changed' WHERE rowid = 3");
  const { r: d, lines } = await said(async () => {
    const d = await startTestDaemon('as-left', { ...o, quiet: false });
    assert.equal(d.store.db.prepare("SELECT count(*) AS n FROM projects WHERE title = 'Changed'").get().n, 1, 'seen until then');
    assert.deepEqual((await d.checked).changed, ['projects']);
    return d;
  });
  assert.equal(d.store.db.prepare("SELECT count(*) AS n FROM projects WHERE title = 'Changed'").get().n, 0);
  assert.ok(lines.some((l) => /^The tables were not as the log says \(projects\)/.test(l)), lines.join('\n'));
  assert.equal((await boardGet(d, '/api/board/film')).status < 500, true);
  await d.stop();
});

test('an event that needed no key, after the ones under it, is found by the check beside too', async () => {
  const { o, head } = await changedAndSigned((db) => unkeyed(db.prepare('SELECT max(id) AS n FROM events').get().n + 1)(db));
  const d = await startTestDaemon('as-left', o);
  assert.equal(d.chain.asLeft, true);
  assert.equal((await d.checked).ok, false);
  assert.throws(() => d.store.createProject(DAEMON, { id: 'after', title: 'x' }), new RegExp(`does not hold together at event ${head + 1}`));
  await d.stop();
  await assert.rejects(startTestDaemon('as-left', o), new RegExp(`at event ${head + 1}`));
});

test('a page of the log that the disk gives back as something else ends nothing: it is said, nothing more is written, and the next start checks first', async () => {
  // A leaf of a table begins with 13. One in the middle of the log: a start reads the first and the last of it anyway.
  const spoil = (file) => {
    const all = fs.readFileSync(file);
    const pages = new Set();
    for (let i = all.indexOf('"title":"Made up"'); i >= 0; i = all.indexOf('"title":"Made up"', i + 1)) if (all[i - (i % 4096)] === 13) pages.add(i - (i % 4096));
    assert.ok(pages.size > 2, `${pages.size}`);
    const fd = fs.openSync(file, 'r+');
    fs.writeSync(fd, Buffer.alloc(4096, 0xa5), 0, 4096, [...pages][Math.floor(pages.size / 2)]);
    fs.closeSync(fd);
  };
  const { o } = await changedAndSigned('PRAGMA wal_checkpoint(TRUNCATE)', spoil);
  const { r: d, lines } = await said(async () => { const d = await startTestDaemon('as-left', { ...o, quiet: false }); assert.equal(d.chain.asLeft, true); assert.equal((await d.checked).ok, false); return d; });
  assert.ok(lines.some((l) => /THE LOG IS BROKEN: the event log cannot be read from event 1 on \(.*malformed/.test(l)), lines.join('\n'));
  assert.throws(() => d.store.createProject(DAEMON, { id: 'after', title: 'x' }), /cannot be read from event 1/);
  assert.equal(fs.existsSync(path.join(o.keyDir, LEFT_FILE)), false);
  await d.stop();
  await assert.rejects(startTestDaemon('as-left', o), /malformed/);
});

test('what another program changed while the check went on is not taken for checked, whoever asked for the log to be read meanwhile', async () => {
  const { o } = await killed(40);
  const open = () => openStore(dbOf(o), { key: keyOf(o), keyDir: o.keyDir, asLeftFrom: 1, checksNext: true });
  const s = open();
  assert.equal(s.asLeft, true);
  const beside = await s.checkBeside();
  const other = new DatabaseSync(dbOf(o));
  other.exec("UPDATE projects SET title = 'Changed' WHERE rowid = 3");
  other.close();
  assert.equal(s.verifyChain().ok, true);
  assert.equal((await beside.done).ok, true, 'what it read was whole');
  assert.equal(s.keepLeft(), false);
  s.close();
  const next = open();
  assert.deepEqual([next.fastPath, next.asLeft], [false, false]);
  next.verifyChain();
  assert.deepEqual(next.rebuildViews().changed, ['projects']);
  next.close();
});

test('tables that cannot be made again while cut0 runs, as on a full disk, are made at the next start, and cut0 goes on', async () => {
  const { o } = await changedAndSigned("UPDATE projects SET title = 'Changed' WHERE rowid = 3");
  const open = (more = {}) => openStore(dbOf(o), { key: keyOf(o), keyDir: o.keyDir, asLeftFrom: 1, checksNext: true, ...more });
  const told = [];
  const s = open({ log: (l) => told.push(l) });
  assert.equal(s.asLeft, true);
  s.rebuildViews = () => { throw new Error('database or disk is full'); };
  assert.deepEqual((await (await s.checkBeside()).done), { ok: true, events: s.head().id, changed: ['projects'] });
  assert.ok(told.some((l) => /could not be made again now: database or disk is full/.test(l)), told.join('\n'));
  s.createProject(DAEMON, { id: 'after', title: 'Made up' });
  s.keepLeft();
  s.close();
  const next = open();
  assert.deepEqual([next.fastPath, next.asLeft], [false, false]);
  assert.equal(next.verifyChain().ok, true);
  assert.deepEqual(next.rebuildViews().changed, ['projects']);
  next.close();
});

test('bytes written into the file itself while cut0 had nothing to write are not signed as its own, by a stop or without one', async () => {
  for (const end of ['kill', 'stop']) {
    const o = place();
    const first = await process_(o);
    await first.write(30);
    await first.stop();
    const p = await process_(o);
    await nap(1500);
    assert.ok(bytes(dbOf(o), 'Made up', 'Made do') > 0);
    await waitFor(() => !fs.existsSync(path.join(o.keyDir, LEFT_FILE)), { everyMs: 20, timeoutMs: 8000 });
    await p[end]();
    await assert.rejects(startTestDaemon('as-left', o), /at event \d+: it was changed outside the daemon/, end);
  }
});

test('what cut0 does to the files itself is not taken for another program, also when it writes no line', async () => {
  const { o } = await killed(30);
  const told = [];
  const s = openStore(dbOf(o), { key: keyOf(o), keyDir: o.keyDir, asLeftFrom: 1, checksNext: true, log: (l) => told.push(l) });
  assert.equal((await (await s.checkBeside()).done).ok, true);
  for (const work of [
    () => s.createProject(DAEMON, { id: 'one', title: 'Made up' }),
    () => emptyWal(s.db),
    () => { s.db.exec("BEGIN; UPDATE projects SET title = 'x'; ROLLBACK"); },
    () => s.rebuildViews(),
    () => {},
  ]) {
    work();
    s.keepLeft();
    assert.ok(readLeft(o.keyDir, keyOf(o), dbOf(o)), String(work));
  }
  assert.deepEqual(told.filter((l) => /had nothing to write/.test(l)), []);
  s.close();
});

test('a disk whose times are round says too little of when a file was changed, so nothing is kept of it', async (t) => {
  const { o } = await killed(5);
  const was = fs.lstatSync;
  t.after(() => { fs.lstatSync = was; });
  assert.ok(filesNow(dbOf(o)));
  for (const round of [1_000_000_000n, 10_000_000n]) {
    fs.lstatSync = (...a) => { const st = was(...a); if (st && typeof st.ctimeNs === 'bigint') st.ctimeNs -= st.ctimeNs % round; return st; };
    assert.equal(filesNow(dbOf(o)), null);
    assert.equal(readLeft(o.keyDir, keyOf(o), dbOf(o)), null);
  }
});

test('a stop before that check is through is as quick as any, and the next start does the same again', async () => {
  const { o, head } = await killed(60);
  const d = await startTestDaemon('as-left', o);
  assert.equal(d.chain.asLeft, true);
  const done = d.checked;
  await d.stop();
  const r = await done;
  const again = await startTestDaemon('as-left', o);
  assert.ok(r === null ? again.chain.asLeft : again.chain.fastPath, JSON.stringify([r, again.chain]));
  assert.ok(again.store.head().id >= head);
  await again.stop();
});

test('a start that is asked to check everything does, and so does one that takes the log as it is', async () => {
  for (const more of [{ verifyFull: true }, { acceptLog: true }]) {
    const { o } = await killed(20);
    const d = await startTestDaemon('as-left', { ...o, ...more });
    assert.deepEqual([d.chain.asLeft, d.chain.fastPath], [undefined, undefined], JSON.stringify(more));
    await d.stop();
  }
});

test('a stop that is cut short while it reads the whole file, as it can be with a long log, leaves a log that opens at once', async (t) => {
  const o = place();
  const d = await startTestDaemon('as-left', o);
  for (let i = 0; i < 20; i++) d.store.createProject(DAEMON, { id: `one-${i}`, title: 'Made up' });
  const head = d.store.head().id;
  const was = fs.readSync;
  let known;
  t.after(() => { fs.readSync = was; });
  // The one read of a stop that takes the file in large pieces is the one for its digest.
  fs.readSync = function readSync(fd, buf, ...r) { if (known === undefined && buf.length >= 1 << 20) { known = null; known = readLeft(o.keyDir, keyOf(o), dbOf(o)); } return was.call(this, fd, buf, ...r); };
  await d.stop();
  fs.readSync = was;
  assert.equal(known?.id, head, 'known before the file is read');
  assert.equal(readLeft(o.keyDir, keyOf(o), dbOf(o))?.id, head, 'and after the stop');
});
