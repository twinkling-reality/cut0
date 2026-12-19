// After a data folder was moved, every command looks in the key folder that goes with it: before the
// first start there it still knows on which port that cut0 last was, and after it finds the new one. A
// copy does not talk to the cut0 of the folder it was copied from. The commands run as a person types
// them, with a home folder made here and with the usual port shut to them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { atTerminal, makeMedia, startTestDaemon, ROOT } from './helpers.mjs';
import { CLI } from './service-made.mjs';
import { tempDir } from './temp-folder.mjs';
import { freePort } from './free-port.mjs';
import { listBackups } from '../src/backup.mjs';
import { keyDirOf } from '../src/key-folder.mjs';

function place(tag) {
  const dir = tempDir(`moved-${tag}`);
  const home = path.join(dir, 'home');
  const root = path.join(home, 'Library', 'Application Support', 'cut0');
  fs.mkdirSync(home);
  const env = { HOME: home, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? '/tmp', NODE_OPTIONS: `--import ${pathToFileURL(path.join(ROOT, 'test', 'never-the-real-port.mjs'))}` };
  const cut0 = (...args) => new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { env, cwd: dir }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr, all: stdout + stderr }));
  });
  const terminal = (...args) => atTerminal([process.execPath, CLI, ...args], { env, cwd: dir });
  const at = (...p) => path.join(dir, ...p);
  return { dir, root, at, cut0, atTerminal: terminal, start: (data, port) => startTestDaemon('moved', { dataDir: at(data), keyDir: undefined, keysRoot: root, port }) };
}

test('a moved data folder: status, backup and ingest find its cut0 before and after the first start there', async () => {
  const w = place('data');
  await makeMedia(w.at('footage'), ['tone.wav']);
  const [one, two] = [await freePort(), await freePort()];
  let d = await w.start('data', one);
  await d.stop();
  fs.renameSync(w.at('data'), w.at('elsewhere'));
  const commands = [['status'], ['backup'], ['ingest', '--project', 'my-film', '--folder', w.at('footage')]].map((c) => [...c, '--data', w.at('elsewhere')]);
  // Not started in its new place yet: nothing is asked, and they say how to start it on its last port.
  for (const c of commands) {
    const r = await w.cut0(...c);
    assert.equal(r.code, 1, r.all);
    assert.match(r.stderr, new RegExp(`^No cut0 runs on the data folder ${w.at('elsewhere')}, so nothing was asked\\. Start it: CUT0_PORT=${one} CUT0_DATA=${w.at('elsewhere')} zsh`), c[0]);
  }
  for (const port of [two, await freePort()]) {
    d = await w.start('elsewhere', port);
    try {
      assert.equal(d.keyDir, keyDirOf(w.at('elsewhere'), { root: w.root }));
      const had = listBackups(w.at('elsewhere', 'backups')).length;
      for (const c of commands) {
        const r = await (c[0] === 'ingest' ? w.atTerminal : w.cut0)(...c);
        assert.equal(r.code, 0, `${c[0]}: ${r.all ?? r.out}`);
      }
      assert.ok(listBackups(w.at('elsewhere', 'backups')).length > had || had > 0, 'the backup is in the folder that was moved');
      assert.ok(d.store.db.prepare("SELECT 1 FROM projects WHERE id = 'my-film'").get(), 'the footage went into its log');
      const link = await w.atTerminal('board-link', '--data', w.at('elsewhere'));
      assert.ok(new RegExp(`^http://localhost:${port}/#code=`).test(link.out), 'the link of the cut0 that runs there');
    } finally { await d.stop(); }
  }
  assert.ok(!fs.existsSync(w.at('data')), 'nothing was made where it was before');
});

test('a copy that was never started does not talk to the cut0 of the folder it was copied from, and starts beside it', async () => {
  const w = place('copy');
  const [one, two] = [await freePort(), await freePort()];
  let d = await w.start('data', one);
  await d.stop();
  fs.cpSync(w.at('data'), w.at('copy'), { recursive: true });
  d = await w.start('data', one);
  try {
    const r = await w.cut0('backup', '--data', w.at('copy'));
    assert.equal(r.code, 1, r.all);
    assert.match(r.stderr, new RegExp(`^No cut0 runs on the data folder ${w.at('copy')}, so nothing was asked\\. Start it: CUT0_DATA=${w.at('copy')} zsh`), 'it asks no other cut0, and does not name the first one\'s port');
    assert.deepEqual(listBackups(w.at('data', 'backups')), []);
    const copy = await w.start('copy', two);
    try {
      const b = await w.cut0('backup', '--data', w.at('copy'));
      assert.equal(b.code, 0, b.all);
      assert.deepEqual([listBackups(w.at('copy', 'backups')).length, listBackups(w.at('data', 'backups')).length], [1, 0]);
    } finally { await copy.stop(); }
  } finally { await d.stop(); }
});
