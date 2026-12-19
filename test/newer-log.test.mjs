// A log that a newer cut0 wrote to: this one says so, with the version, and refuses it, instead of
// skipping what it does not know. The newer cut0 here is a copy of this engine with a later version
// number and one more kind of event, or a later format. Made-up logs in the system temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTestDaemon, BIN_DIR, ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { VERSION } from '../src/refusal.mjs';
import { newerLog } from '../src/log-check.mjs';
import { lostKey } from '../src/new-chain.mjs';
import { restore } from '../src/restore.mjs';
import { defaultKeyDir } from '../src/key-folder.mjs';

// A copy of the engine with lines of it replaced: { daemon, store }, its own modules.
async function engine(dir, changes) {
  for (const f of ['bin', 'src', 'native', 'skills', 'package.json']) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  for (const [file, from, to] of changes) {
    const p = path.join(dir, 'src', file);
    const text = fs.readFileSync(p, 'utf8');
    assert.equal(text.split(from).length, 2, `${file}: ${from}`);
    fs.writeFileSync(p, text.replace(from, to));
  }
  return { start: (await import(pathToFileURL(path.join(dir, 'src', 'daemon.mjs')))).startDaemon, DAEMON: (await import(pathToFileURL(path.join(dir, 'src', 'refusal.mjs')))).DAEMON };
}
const later = [['refusal.mjs', `export const VERSION = '${VERSION}';`, "export const VERSION = '7.8.9';"]];
const kind = [['store-schema.mjs', "export const DAEMON_KINDS = ['chain', ", "export const DAEMON_KINDS = ['chain', 'from_later', "]];
const format = [['log-format.mjs', 'export const LOG_FORMAT = 2;', 'export const LOG_FORMAT = 3;'], ['log-format.mjs', "  if (kind === 'check')", "  if (kind === 'project') return 3;\n  if (kind === 'check')"]];

function place(tag) {
  const dir = tempDir(`newer-${tag}`);
  const at = (...p) => path.join(dir, ...p);
  const root = at('library', 'cut0');
  const opts = { dataDir: at('data'), keyDir: undefined, keysRoot: root };
  const mine = (more = {}) => startTestDaemon('newer', { ...opts, ...more });
  // As startTestDaemon starts one.
  const theirs = (e, more = {}) => e.start({ port: 0, quiet: true, binDir: BIN_DIR, pollMs: 100, loadLimit: Infinity, ...opts, ...more });
  return { dir, at, root, mine, theirs, keys: defaultKeyDir(at('data'), root), db: at('data', 'cut0.db') };
}
const message = async (p) => { try { const d = await p; await d.stop(); } catch (e) { return e.message; } return assert.fail('it started'); };
const once = async (p, fn = () => null) => { const d = await p; try { const then = await fn(d); return { head: d.store.head(), fast: d.store.fastPath, then }; } finally { await d.stop(); } };
const bytes = (w) => ['cut0.db', 'cut0.db-wal'].map((f) => { try { return fs.readFileSync(w.at('data', f)).toString('base64'); } catch { return null; } }).concat(fs.readFileSync(path.join(w.keys, 'head.json'), 'utf8'));

test('an event of a kind this cut0 does not know: refused with the version, whatever the start is asked, and nothing is written', async () => {
  const w = place('kind');
  const e = await engine(w.at('clone'), [...later, ...kind]);
  await once(w.mine());
  const { head } = await once(w.theirs(e), (d) => d.store.appendEvents([{ env: { ...e.DAEMON, class: 'N' }, kind: 'from_later', payload: { v: 1 } }]));
  const was = bytes(w);
  for (const more of [{}, {}, { acceptLog: true }, { verifyFull: true }, { newLog: true }]) {
    const why = await message(w.mine(more));
    assert.match(why, /^cut0 will not start: the log was written by a newer cut0, version 7\.8\.9, and this one is version /);
    assert.ok(why.includes(`1 event of the kind "from_later" (first at event ${head.id})`), why);
    assert.match(why, /Update this clone \(git pull\) and start cut0 again, or put back a backup/);
    assert.ok(!why.includes('\n'), 'one line');
  }
  assert.deepEqual(bytes(w), was);
  // The other commands that write do not touch it either.
  const lost = await lostKey({ dataDir: w.at('data'), root: w.root, port: 1, start: true });
  assert.equal(lost.code, 2);
  assert.match(lost.lines.join(' '), /version 7\.8\.9/);
  assert.deepEqual(bytes(w), was);
  // The newer one goes on with it, twice.
  for (let i = 0; i < 2; i++) assert.equal((await once(w.theirs(e))).head.id, head.id);
});

test('a known kind that comes to mean something else: the newer cut0 notes its format once, and this one refuses', async () => {
  const w = place('format');
  const e = await engine(w.at('clone'), [...later, ...format]);
  const old = await once(w.mine());
  assert.equal((await once(w.theirs(e))).head.id, old.head.id, 'its start alone says nothing');
  assert.equal((await once(w.mine())).head.id, old.head.id, 'so one can go back');
  const film = (id) => (d) => d.store.createProject(e.DAEMON, { id, title: 'Made up' });
  const first = await once(w.theirs(e), film('one'));
  assert.equal(first.head.id, old.head.id + 2, 'one event says the format, before the first that needs it');
  assert.equal((await once(w.theirs(e), film('two'))).head.id, first.head.id + 1, 'and only once');
  assert.match(await message(w.mine()), /version 7\.8\.9.* events in format 3, where this cut0 reads up to 2\./);
  // With the same number on both, it says that the number does not tell them apart.
  const same = place('same');
  const twin = await engine(same.at('clone'), format);
  await once(same.theirs(twin), (d) => d.store.createProject(twin.DAEMON, { id: 'one', title: 'Made up' }));
  assert.match(await message(same.mine()), new RegExp(`newer cut0 than this one \\(both are numbered ${VERSION.replaceAll('.', '\\.')}\\)`));
});

test('a log of this version, or of an earlier one, is not taken for a newer one, and a start stays fast', async () => {
  const w = place('own');
  await once(w.mine());
  assert.equal(newerLog(w.db), null);
  const again = await once(w.mine());
  assert.equal(again.fast, true);
  assert.equal(newerLog(w.at('nowhere.db')), null);
  fs.writeFileSync(w.at('words.db'), 'only words');
  assert.equal(newerLog(w.at('words.db')), null, 'the store says what is wrong with it');
});

test('a backup a newer cut0 made is not restored by this one; one from before the update goes back', async () => {
  const w = place('backup');
  const e = await engine(w.at('clone'), [...later, ...kind]);
  const before = (await once(w.mine(), (d) => d.backup())).then;
  const after = (await once(w.theirs(e), (d) => { d.store.appendEvents([{ env: { ...e.DAEMON, class: 'N' }, kind: 'from_later', payload: { v: 1 } }]); return d.backup(); })).then;
  const back = (backup, more = {}) => restore({ dataDir: w.at('data'), root: w.root, port: 1, backup, ...more });
  const no = await back(after.name, { replace: true });
  assert.equal(no.code, 2);
  assert.match(no.lines.join(' '), /version 7\.8\.9.*Nothing was changed.*git pull/);
  assert.equal((await back(before.name)).code, 2, 'what the newer one wrote would be lost: it asks');
  const yes = await back(before.name, { replace: true });
  assert.equal(yes.code, 0, yes.lines.join('\n'));
  for (let i = 0; i < 2; i++) assert.equal((await once(w.mine())).head.id, before.head);
});

test('the version is the one in package.json', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version, VERSION);
});
