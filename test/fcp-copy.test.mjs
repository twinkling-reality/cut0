// The copy step: where it may write, what it copies, and what it flags. Synthetic bundles only,
// copied into a temporary allowed root.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { copyLibrary, checkDestination, removeCopy, listBundle } from '../src/fcp/copy.mjs';
import { readLibrary, MOVIES } from '../src/fcp/reader.mjs';
import { makeBundle } from './fcp-library.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fcp-connector-copy-'));
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'fcp-connector-copies-'));
const ROOTS = [SCRATCH];
const made = [];
test.after(() => {
  for (const d of made) if (fs.existsSync(d)) removeCopy(d, ROOTS);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});
const name = () => `test-${crypto.randomBytes(4).toString('hex')}`;

test('destinations under ~/Movies, inside the source or outside the allowed roots are refused', () => {
  assert.throws(() => checkDestination(path.join(MOVIES, 'x'), null, ROOTS), /under ~\/Movies/);
  assert.throws(() => checkDestination(path.join(tmp, 'a.fcpbundle', 'copy'), path.join(tmp, 'a.fcpbundle'), [tmp]), /inside the source/);
  assert.throws(() => checkDestination(path.join(tmp, 'copy'), null, ROOTS), /outside the allowed/);
  assert.throws(() => checkDestination(path.join(SCRATCH, 'x'), null), /no allowed copy roots/);
  assert.doesNotThrow(() => checkDestination(path.join(SCRATCH, 'x'), null, ROOTS));
  assert.throws(() => readLibrary(MOVIES), /refusing/);
});

test('a clean copy: databases and plists only, links skipped, files read only, quick_check ok', async () => {
  const src = makeBundle(path.join(tmp, 'Clean.fcpbundle'));
  const { dest, report } = await copyLibrary(src, { scratch: SCRATCH, name: name() });
  made.push(dest);
  assert.equal(path.dirname(dest), fs.realpathSync(SCRATCH));
  assert.equal(report.clean, true);
  assert.equal(report.files, 4);
  assert.equal(report.symlinks_skipped, 1);
  assert.equal(report.quick_check_failed, 0);
  const copied = listBundle(dest).files.map((f) => f.rel).sort();
  assert.deepEqual(copied, ['CurrentVersion.flexolibrary', 'CurrentVersion.plist', 'Event 1/CurrentVersion.fcpevent', 'Settings.plist']);
  for (const f of listBundle(dest).files) assert.equal(Number(f.stat.mode) & 0o777, 0o444);
  assert.ok(!fs.existsSync(path.join(dest, 'Event 1', 'Original Media')), 'media folders are not copied');
});

test('a leftover journal marks the copy not clean, and names no folder', async () => {
  const src = makeBundle(path.join(tmp, 'Busy.fcpbundle'), { journal: true });
  const { dest, report } = await copyLibrary(src, { scratch: SCRATCH, name: name(), retries: 1 });
  made.push(dest);
  assert.equal(report.clean, false);
  assert.deepEqual(report.journal_present, [0], 'depth only');
});

test('sources that are not a bundle folder, or are a link, are refused', async () => {
  const src = makeBundle(path.join(tmp, 'Real.fcpbundle'));
  fs.symlinkSync(src, path.join(tmp, 'Link.fcpbundle'));
  await assert.rejects(copyLibrary(path.join(tmp, 'Link.fcpbundle'), { scratch: SCRATCH, name: name() }), /not a bundle/);
  fs.mkdirSync(path.join(tmp, 'plain'));
  await assert.rejects(copyLibrary(path.join(tmp, 'plain'), { scratch: SCRATCH, name: name() }), /not a \.fcpbundle/);
  await assert.rejects(copyLibrary(src, { scratch: tmp, allowedRoots: ROOTS, name: name() }), /outside the allowed/);
  await assert.rejects(copyLibrary(src, { name: name() }), /no copy folder/);
});
