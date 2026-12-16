// The copy step: where it may write, what it copies, and what it flags. Synthetic bundles only,
// copied into a temporary allowed root.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { copyLibrary, checkDestination, removeCopy, listBundle, MAX_COPY_TOTAL_BYTES, MAX_COPY_FILES } from '../src/fcp/copy.mjs';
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

test('sparse files, total byte cap, file count cap, symlinked flexolibrary and partial failures leave zero copies behind', async () => {
  assert.equal(MAX_COPY_TOTAL_BYTES, 2 * 1024 * 1024 * 1024);
  assert.equal(MAX_COPY_FILES, 20000);

  // 1) Sparse file with minimal allocated blocks is refused and leaves no copy
  const sparseSrc = makeBundle(path.join(tmp, 'Sparse.fcpbundle'));
  const sfd = fs.openSync(path.join(sparseSrc, 's0.plist'), 'w');
  fs.ftruncateSync(sfd, 1024 * 1024);
  fs.closeSync(sfd);
  const sparseName = name();
  await assert.rejects(copyLibrary(sparseSrc, { scratch: SCRATCH, name: sparseName, retries: 1 }), /sparse/);
  assert.equal(fs.existsSync(path.join(SCRATCH, sparseName)), false, 'failed sparse copy removed');

  // 2) Total byte cap is refused and leaves no copy
  const byteSrc = makeBundle(path.join(tmp, 'Bytes.fcpbundle'));
  fs.writeFileSync(path.join(byteSrc, 'pad.plist'), Buffer.alloc(4096, 0x41));
  const byteName = name();
  await assert.rejects(copyLibrary(byteSrc, { scratch: SCRATCH, name: byteName, retries: 1, maxTotalBytes: 2048 }), /byte limit/);
  assert.equal(fs.existsSync(path.join(SCRATCH, byteName)), false, 'failed over-bytes copy removed');

  // 3) File count cap is refused and leaves no copy
  const countName = name();
  await assert.rejects(copyLibrary(byteSrc, { scratch: SCRATCH, name: countName, retries: 1, maxFiles: 2 }), /file limit/);
  assert.equal(fs.existsSync(path.join(SCRATCH, countName)), false, 'failed over-files copy removed');

  // 4) Unreadable file mid-copy throws and removes partial copy
  const badSrc = makeBundle(path.join(tmp, 'Unreadable.fcpbundle'));
  const unrd = path.join(badSrc, 'zz.plist');
  fs.writeFileSync(unrd, 'x');
  fs.chmodSync(unrd, 0o000);
  const badName = name();
  try {
    await assert.rejects(copyLibrary(badSrc, { scratch: SCRATCH, name: badName, retries: 1 }));
    assert.equal(fs.existsSync(path.join(SCRATCH, badName)), false, 'partial copy cleaned up on mid-copy error');
  } finally {
    fs.chmodSync(unrd, 0o644);
  }

  // 5) Symlinked CurrentVersion.flexolibrary inside a bundle is refused
  const linkSrc = makeBundle(path.join(tmp, 'LinkLib.fcpbundle'));
  const realDb = path.join(tmp, 'outside.flexolibrary');
  fs.renameSync(path.join(linkSrc, 'CurrentVersion.flexolibrary'), realDb);
  fs.symlinkSync(realDb, path.join(linkSrc, 'CurrentVersion.flexolibrary'));
  const linkName = name();
  await assert.rejects(copyLibrary(linkSrc, { scratch: SCRATCH, name: linkName, retries: 1 }), /symbolic link/);
  assert.equal(fs.existsSync(path.join(SCRATCH, linkName)), false);
});
