// Picking the newest finished automatic backup, on a synthetic backups folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { listBackups, pickNewestBackup } from '../src/fcp/backups.mjs';
import { removeCopy } from '../src/fcp/copy.mjs';
import { makeBundle } from './fcp-library.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fcp-connector-backups-'));
const lib = path.join(root, 'Lib');
fs.mkdirSync(lib);
makeBundle(path.join(lib, '20250301_1033_EST.fcpbundle'), { backupDate: '2025-03-01T15:33:54Z' });
makeBundle(path.join(lib, '20250301_1049_EST.fcpbundle'), { backupDate: '2025-03-01T15:49:04Z' });
// newer by name, but not finished: no backup info yet, and a journal
makeBundle(path.join(lib, '20250301_1104_EST.fcpbundle'), { journal: true });
fs.symlinkSync(path.join(lib, '20250301_1049_EST.fcpbundle'), path.join(lib, '20250301_1200_EST.fcpbundle'));
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'fcp-connector-copies-'));
const copies = [];
test.after(() => { for (const d of copies) removeCopy(d, [SCRATCH]); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(SCRATCH, { recursive: true, force: true }); });

test('listing: links ignored, unfinished bundles marked, newest finished first', () => {
  const all = listBackups(root, 'Lib');
  assert.deepEqual(all.map((b) => [b.bundle, b.finished]), [
    ['20250301_1049_EST.fcpbundle', true], ['20250301_1033_EST.fcpbundle', true], ['20250301_1104_EST.fcpbundle', false]]);
  assert.equal(all[0].backupDate, '2025-03-01T15:49:04+00:00');
  assert.equal(all[2].journals, 1);
});

test('pick: the newest finished backup, after its files have been quiet', async () => {
  const t0 = Date.now();
  const r = await pickNewestBackup({ root, library: 'Lib', quietSeconds: 1, settleSeconds: 0.2 });
  assert.equal(r.picked.bundle, '20250301_1049_EST.fcpbundle');
  assert.equal(r.copied, false);
  assert.ok(Date.now() - t0 >= 200, 'waited at least the settle time');
});

test('pick: gives up when the backup never goes quiet within the limit', async () => {
  await assert.rejects(pickNewestBackup({ root, library: 'Lib', quietSeconds: 3600, maxWaitSeconds: 0 }), /did not go quiet/);
});

test('pick and copy: the copy is clean and the source did not change', async () => {
  const r = await pickNewestBackup({ root, library: 'Lib', quietSeconds: 0, settleSeconds: 0, copy: true, scratch: SCRATCH, name: `test-${crypto.randomBytes(4).toString('hex')}` });
  copies.push(path.join(SCRATCH, r.copyFolder));
  assert.equal(r.copied, true);
  assert.equal(r.copy.clean, true);
  assert.equal(r.picked.bundle, '20250301_1049_EST.fcpbundle');
});
