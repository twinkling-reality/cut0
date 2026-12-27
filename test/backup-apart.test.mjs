// A backup copies all of the database and reads its whole log. cut0 has that done by a process of its own, so it
// answers everybody meanwhile; it ends with cut0, and leaves nothing half made.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { bearer, boardGet, request, startTestDaemon, tmpDir } from './helpers.mjs';
import { listBackups } from '../src/backup.mjs';
import { chainBreak } from '../src/log-check.mjs';
import { unpack } from '../src/packed.mjs';
import { DAEMON } from '../src/store.mjs';

const ROOT = tmpDir('backup-apart');
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
// Where the log in a backup stops holding together: null when it does to its end.
const breakIn = async (d, name) => { const to = path.join(ROOT, `${name}.opened`); fs.rmSync(to, { force: true }); await unpack(path.join(d.backupDir, name), to); return chainBreak(to, keyOf(d)); };
const keyOf = (d) => Buffer.from(fs.readFileSync(path.join(d.keyDir, 'log.key'), 'utf8').trim(), 'hex');

test('while a backup is made cut0 answers and takes what is written, and the backup says how far it goes', async () => {
  const d = await startTestDaemon('backup-apart', { dataDir: path.join(ROOT, 'busy'), backup: false });
  try {
    for (let i = 0; i < 400; i++) d.store.createProject(DAEMON, { id: `film-${i}`, title: `Film ${i}` });
    const came = [];
    const backup = request(`${d.api}/api/backup`, { method: 'POST', body: {}, headers: bearer(d.leadToken) }).then((r) => { came.push('backup'); return r; });
    const asked = request(`${d.api}/api/status`, { headers: bearer(d.leadToken) }).then((r) => { came.push('status'); return r; });
    assert.equal((await asked).status, 200);
    d.store.createProject(DAEMON, { id: 'meanwhile', title: 'Meanwhile' });
    const b = await backup;
    assert.equal(b.status, 201, b.text);
    assert.deepEqual(came, ['status', 'backup']);
    assert.equal(await breakIn(d, b.json.name), null);
    assert.equal(listBackups(d.backupDir)[0].head, b.json.head);
    assert.match(b.json.line, new RegExp(`^Backed up ${b.json.head} events `));
    // Two at once are made one after the other, each whole.
    const two = await Promise.all([d.backup(), d.backup({ now: new Date(Date.now() + 60000) })]);
    assert.notEqual(two[0].name, two[1].name);
    for (const x of two) assert.equal(await breakIn(d, x.name), null);
    assert.deepEqual(fs.readdirSync(d.backupDir).filter((f) => f.startsWith('.')), []);
  } finally { await d.stop(); }
});

test('cut0 that is stopped in the middle of a backup stops at once, leaves nothing half made, and starts again without reading all', async () => {
  const o = { dataDir: path.join(ROOT, 'stopped'), backup: false };
  const d = await startTestDaemon('backup-apart', o);
  let made;
  try {
    for (let i = 0; i < 50; i++) d.store.createProject(DAEMON, { id: `film-${i}`, title: `Film ${i}` });
    made = assert.rejects(d.backup(), /cut0 was stopped/);
  } finally { await d.stop(); }
  await made;
  assert.deepEqual(fs.existsSync(d.backupDir) ? fs.readdirSync(d.backupDir) : [], []);
  const again = await startTestDaemon('backup-apart', o);
  try { assert.equal(again.chain.fastPath, true); } finally { await again.stop(); }
});

test('a backup that cannot be made is said in words, and the next one is', async () => {
  const d = await startTestDaemon('backup-apart', { dataDir: path.join(ROOT, 'fails'), backup: false, backupDir: path.join(ROOT, 'in the way', 'backups') });
  try {
    fs.writeFileSync(path.join(ROOT, 'in the way'), '');
    await assert.rejects(async () => d.backup(), (e) => e.code === 'ENOTDIR' || /ENOTDIR|not a directory/.test(e.message));
    const r = await request(`${d.api}/api/backup`, { method: 'POST', body: {}, headers: bearer(d.leadToken) });
    assert.ok(r.status >= 400, r.text);
    fs.rmSync(path.join(ROOT, 'in the way'));
    assert.equal((await d.backup()).broken, null);
    assert.equal((await boardGet(d, '/api/board/film')).status < 500, true);
  } finally { await d.stop(); }
});

test('the process that makes a backup is told the home folder, so it is made also when the Mac does not say it', async () => {
  // Here nobody says it but the environment.
  const deaf = `data:text/javascript,${encodeURIComponent("import os from 'node:os'; import { syncBuiltinESMExports as told } from 'node:module'; os.homedir = () => { if (process.env.HOME) return process.env.HOME; throw new Error('uv_os_homedir returned ENOENT'); }; told();")}`;
  const real = childProcess.fork; let env = null;
  childProcess.fork = (file, args, o) => { env = o.env; return real(file, args, { ...o, execArgv: ['--import', deaf] }); };
  syncBuiltinESMExports();
  const d = await startTestDaemon('backup-apart', { dataDir: path.join(ROOT, 'deaf'), backup: false });
  try {
    const b = await d.backup();
    assert.equal(await breakIn(d, b.name), null);
    assert.deepEqual(env, { HOME: os.homedir() });
  } finally { childProcess.fork = real; syncBuiltinESMExports(); await d.stop(); }
});
