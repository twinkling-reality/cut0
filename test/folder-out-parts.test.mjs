// The check of a long log in parts (src/store-parts.mjs), with a folder of footage taken out: it sees the
// tables themselves and not the views in front of them, finds nothing wrong where nothing is, and a table
// it fills again leaves the same clips out. Made-up data in the system temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { tempDir } from './temp-folder.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { createOwnerIngest } from '../src/ingest/owner.mjs';

const KEY = crypto.createHash('sha256').update('a made-up key').digest();
const ROOT = tempDir('folder-out-parts');
const A = '/Volumes/Work/first';
const B = '/Volumes/Work/second';
const id = (n) => `a${n.toString(16).padStart(16, '0')}`;
const BASE = path.join(ROOT, 'base.db');
{
  const s = openStore(BASE, { key: KEY });
  createOwnerIngest({ store: s, ingest: { stopHidden() {}, needs: null }, dataDir: ROOT });
  s.createProject(DAEMON, { id: 'film' });
  for (const folder of [A, B]) s.addFolder(DAEMON, 'film', { path: folder });
  const SP = extractorActor('speech', 'made', '1');
  for (let n = 1; n <= 8; n++) {
    s.recordAsset(SP, 'film', { id: id(n), path: `${n <= 4 ? A : B}/clip-${n}.mov`, type: 'video', probe: { type: 'video', duration: 20, width: 1920, height: 1080, fps: 25, rate: '25' } });
    s.observe(s.startRun(SP, 'film', { asset: id(n) }), Array.from({ length: 12 }, (_, i) => ({ name: 'speech.text', about: { asset: id(n), in: `${i}`, out: `${i + 1}` }, value: { text: `made up ${n}` }, text: `made up ${n}` })));
  }
  s.addBranch(agentActor('cutter'), 'film', { scene: 'film', label: 'First cut', rationale: 'made up', ranges: [{ asset: id(2), in: 0, out: 1 }] });
  const b = s.ownerBegin([{ op: 'take_out', project: 'film', folder: A }]);
  s.ownerFinish({ challenge: b.challenge, events: b.events });
  s.close();
}
const OUT = [id(1), id(3), id(4)];
const left = (s) => s.db.prepare('SELECT asset FROM main.clips_out ORDER BY asset').all().map((r) => r.asset);
const clips = (s) => s.listAssets('film').map((a) => a.id).sort();
let n = 0;
async function check(change = null, opts = {}) {
  const file = path.join(ROOT, `c${++n}.db`);
  fs.copyFileSync(BASE, file);
  if (change) {
    const db = new DatabaseSync(file);
    for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER ${t.name}`);
    change(db);
    db.close();
  }
  const said = [];
  const s = openStore(file, { key: KEY, log: (l) => said.push(l), ...opts });
  const res = await s.checkInParts({ from: 1, threads: 3, part: 40 });
  return { s, res, said };
}

test('with a folder out the check in parts finds every table as the log says, and leaves the same clips out', async () => {
  const { s, res, said } = await check();
  assert.ok(res, `the parts answer: ${said.join(' | ')}`);
  assert.deepEqual(res.views().changed, []);
  assert.deepEqual([left(s), clips(s)], [OUT, [2, 5, 6, 7, 8].map(id)]);
  assert.deepEqual(s.rebuildViews().changed, [], 'and the one long pass says the same');
  s.close();
});

test('a table filled again while a folder is out: its rows are back, and the same clips are out', async () => {
  const { s, res, said } = await check((db) => db.exec('DELETE FROM asset_paths WHERE rowid IN (SELECT rowid FROM asset_paths LIMIT 2); DELETE FROM folders_out'));
  assert.ok(res, `the parts answer: ${said.join(' | ')}`);
  res.views();
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM main.asset_paths').get().n, 8);
  assert.deepEqual([left(s), clips(s)], [OUT, [2, 5, 6, 7, 8].map(id)]);
  assert.deepEqual(s.rebuildViews().changed, []);
  s.close();
});

// A database from before one of the small tables: the tables are emptied as it is opened, but those with the
// measurements, and filled by the check that comes next, in parts or in one pass.
test('an update that fills the tables in its check leaves the same clips out', async () => {
  const before = (db) => db.exec('DROP TABLE place_names');
  const parts = await check(before, { checksNext: true });
  assert.ok(parts.res, `the parts answer: ${parts.said.join(' | ')}`);
  assert.deepEqual(parts.res.views().changed, []);
  assert.deepEqual([left(parts.s), clips(parts.s)], [OUT, [2, 5, 6, 7, 8].map(id)]);
  assert.deepEqual(parts.s.rebuildViews().changed, []);
  parts.s.close();
  fs.copyFileSync(BASE, path.join(ROOT, 'short.db'));
  const db = new DatabaseSync(path.join(ROOT, 'short.db'));
  before(db);
  db.close();
  const s = openStore(path.join(ROOT, 'short.db'), { key: KEY, checksNext: true });
  assert.deepEqual(s.rebuildViews().changed, []);
  assert.deepEqual([left(s), clips(s)], [OUT, [2, 5, 6, 7, 8].map(id)]);
  s.close();
});
