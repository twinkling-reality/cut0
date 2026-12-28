// Going back to a copy from the Mac app (mac/back.mjs, mac/keeper.mjs), in a made-up home: from a cut0
// that runs, from one that cannot open its film, after a stop in the middle of it, and on a full disk. What
// was there before is kept each time, and nothing is put back that was not asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { waitFor } from './helpers.mjs';
import { ENGINE, person } from './mac-person.mjs';
import { freePort, sleep } from './service-made.mjs';
import { BACK, createKeeper } from '../mac/keeper.mjs';
import { whenSaid } from '../src/local-time.mjs';
import { go, look, unfinished } from '../mac/back.mjs';
import { nameTime } from '../src/backup.mjs';

const lanes = (file) => { const db = new DatabaseSync(file, { readOnly: true }); try { return db.prepare("SELECT json_extract(payload, '$.lane') AS lane FROM events WHERE kind = 'token'").all().map((r) => r.lane).filter((l) => l !== 'lead'); } finally { db.close(); } };
const aside = (p) => fs.readdirSync(p.data).filter((f) => /^cut0\.db\.replaced-[^-]*$/.test(f)).sort();
const everything = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const f = path.join(e.parentPath, e.name); return [path.relative(dir, f), crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')]; }));

// A person whose cut0 made one copy with "kept" in it and went on to "later".
async function withCopy(name) {
  const p = person(name);
  const port = await freePort();
  const a = p.app(port);
  await a.is('up');
  const cut0 = (...args) => { const r = spawnSync(process.execPath, [path.join(ENGINE, 'bin', 'cut0.mjs'), ...args, '--data', p.data], { env: p.env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr.replace(/cut0_\w+/g, '(left out)')); };
  cut0('token', 'mint', '--lane', 'kept');
  cut0('backup');
  cut0('token', 'mint', '--lane', 'later');
  const copy = fs.readdirSync(path.join(p.data, 'backups')).filter((f) => /\.db(\.zst)?$/.test(f)).at(-1);
  return { p, a, port, copy, db: path.join(p.data, 'cut0.db'), at: { dataDir: p.data, root: p.library } };
}
const stopped = async ({ p, a }) => { process.kill(p.note().pid, 'SIGTERM'); await a.is('off'); };

test('back to a copy from a cut0 that runs: it stops, and starts again on the film as it was then', async () => {
  const w = await withCopy('runs');
  const { p, a, port, copy, db } = w;
  a.say('back cut0.db');
  a.say('back ../../cut0-20260101T000000Z-e1.db');
  await sleep(1500);
  assert.equal(a.now().state, 'up', 'only a copy of cut0\'s own is gone back to');
  const from = a.said.length;
  a.say(`back ${copy}`);
  await waitFor(() => a.said.slice(from).some((x) => /^Going back to the copy from today, \d\d:\d\d$/.test(x.line)), { timeoutMs: 60000 });
  const s = await a.is('up');
  assert.equal(s.port, port);
  assert.deepEqual(lanes(db), ['kept']);
  const [was] = aside(p);
  assert.deepEqual(lanes(path.join(p.data, was)), ['kept', 'later'], 'what came after it is kept');
  assert.equal(fs.existsSync(path.join(p.data, 'going-back.json')), false);
  assert.equal(a.said.slice(from).some((x) => x.state === 'off'), false);
  await a.quit();
});

test('a film that cannot be opened: the app says what the last good copy is, and one press goes back to it', async () => {
  const w = await withCopy('hurt');
  const { p, a, copy, db } = w;
  await stopped(w);
  // A newer copy that is damaged too is passed over, and so is the one whose name says it is.
  const copies = path.join(p.data, 'backups');
  const time = nameTime(copy.slice(5, 21));
  const newer = (s, name) => fs.writeFileSync(path.join(copies, copy.replace(copy.slice(5, 21), new Date(Date.parse(time) + s * 1000).toISOString().replace(/[-:]|\.\d+/g, '')).replace(/-hand\.db(\.zst)?$/, name)), 'not a database');
  newer(1, '.db');
  newer(2, '-broken.db');
  const hurt = 'made up: not a database any more'.repeat(200);
  for (const s of ['-wal', '-shm']) fs.rmSync(db + s, { force: true });
  fs.writeFileSync(db, hurt);
  a.say('start');
  const off = await a.is('off', (x) => x.does === 'back');
  assert.deepEqual(off, { state: 'off', act: 'Go back to the last good copy', line: 'cut0 cannot open your film.', more: [`Last good copy: ${whenSaid(time)}. What came after it is kept in a folder, nothing is deleted.`], does: 'back' });
  assert.equal(BACK, off.act);
  await sleep(2500);
  assert.equal(fs.readFileSync(db, 'utf8'), hurt, 'nothing is changed before the press');
  a.say('back');
  await a.is('up');
  assert.deepEqual(lanes(db), ['kept']);
  assert.equal(fs.readFileSync(path.join(p.data, aside(p)[0]), 'utf8'), hurt);
  await a.quit();
  // With no copy left that can be used it says so, and shows its log.
  for (const f of fs.readdirSync(copies)) fs.writeFileSync(path.join(copies, f), 'not a database');
  for (const s of ['-wal', '-shm']) fs.rmSync(db + s, { force: true });
  fs.writeFileSync(db, hurt);
  const b = p.app(await freePort());
  assert.deepEqual(await b.is('off'), { state: 'off', act: 'Show the log', line: 'cut0 cannot open your film.', more: ['There is no good copy to go back to.'], does: 'log', file: path.join(p.data, 'daemon.log') });
  await b.quit();
});

test('the Mac goes down at any step of it: opened again, the app has the one film or the other, whole, and nothing is lost', async () => {
  const steps = ['keys', 'mend', 'aside', 'in place', 'done'];
  for (const step of steps) {
    const w = await withCopy(`down-${step.replace(' ', '-')}`);
    const { p, a, copy, db } = w;
    await a.quit();
    // Killed in the middle, with no word to anybody.
    const script = path.join(p.home, 'down.mjs');
    fs.writeFileSync(script, `import { go } from ${JSON.stringify(pathToFileURL(path.join(ENGINE, 'mac', 'back.mjs')).href)};\nawait go(${JSON.stringify(copy)}, ${JSON.stringify(w.at)}, { onStep: (s) => { if (s === ${JSON.stringify(step)}) process.kill(process.pid, 'SIGKILL'); } });\n`);
    const c = spawn(process.execPath, [script], { env: p.env, stdio: 'ignore' });
    assert.equal(await new Promise((r) => c.once('exit', (code, sig) => r(sig))), 'SIGKILL');
    const half = !fs.existsSync(db);
    assert.equal(half, step === 'in place', step);
    assert.equal(unfinished(p.data), half ? copy : null, step);
    const b = p.app(await freePort());
    await b.is('up');
    assert.equal(b.said.some((x) => x.state === 'off'), false, `${step}: nothing is asked`);
    assert.equal(b.said.some((x) => /^Going back/.test(x.line)), half, step);
    const back = ['in place', 'done'].includes(step);
    assert.deepEqual(lanes(db), back ? ['kept'] : ['kept', 'later'], step);
    if (back) assert.deepEqual(lanes(path.join(p.data, aside(p)[0])), ['kept', 'later'], step);
    await b.quit();
    assert.deepEqual(fs.readdirSync(p.data).filter((f) => f.startsWith('.cut0.db.restore') || f === 'going-back.json'), [], step);
  }
});

test('a full disk: nothing is changed, the app says so, and the same press goes back once there is room', async () => {
  const w = await withCopy('full');
  const { p, a, copy, at } = w;
  await a.quit();
  const was = everything(p.home);
  const full = () => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); };
  assert.deepEqual(await go(copy, at, { onStep: full }), { full: true });
  assert.deepEqual(everything(p.home), was);
  assert.deepEqual(await look(at), { name: copy });
  assert.deepEqual(everything(p.home), was, 'a look changes nothing');
  // As the app says it.
  const said = [];
  const asked = [];
  let room = false;
  const child = () => { const c = spawn(process.execPath, ['-e', 'process.stdin.resume(); process.stdin.on("end", () => process.exit(0)); process.on("SIGTERM", () => process.exit(0))'], { stdio: ['pipe', 'ignore', 'ignore'] }); return c; };
  const k = createKeeper({ say: (x) => said.push(x), look: async () => ({ do: 'start', data: p.data, port: 4940, args: [] }), serve: child, restMs: 20, everyMs: 20,
    back: async (what) => { asked.push(what); return room ? { done: true } : { full: true }; } });
  await waitFor(() => said.at(-1)?.state === 'starting');
  await sleep(300);
  k.hear(`back ${copy}`);
  await waitFor(() => said.at(-1).does === 'back');
  assert.deepEqual(said.at(-1), { state: 'off', act: BACK, line: 'Your disk is full. Free some space, then go back again.', more: ['Nothing is lost.'], does: 'back' });
  room = true;
  k.hear('back');
  await waitFor(() => said.at(-1).state === 'starting' && said.at(-1).line === 'Starting your cut0');
  assert.deepEqual(asked, [['go', copy], ['go', copy]]);
  await k.stop();
});

test('when a copy was made is said as a person says it', () => {
  const now = new Date(2026, 11, 19, 9, 5);
  assert.equal(whenSaid(new Date(2026, 11, 19, 3, 0), now), 'today, 03:00');
  assert.equal(whenSaid(new Date(2026, 11, 18, 23, 59), now), 'yesterday, 23:59');
  assert.equal(whenSaid(new Date(2026, 10, 2, 14, 20), now), '2 November, 14:20');
  assert.equal(whenSaid(new Date(2025, 11, 31, 14, 20), now), '31 December 2025, 14:20');
});
