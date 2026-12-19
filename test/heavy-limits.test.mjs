// The limits of This Mac: what they are worked out to be, the ranges a Mac can stand, and the copy on
// the disk that `cut0 run` reads. Nothing here starts a program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { defaultsFor, rangesFor, limitsFor, gateFolder, readLimits, writeLimits, LIMITS_FILE, MAC_LIMITS } from '../src/heavy/limits.mjs';
import { defaultResourceSlots } from '../src/store-schema.mjs';
import { keyFolders } from '../src/key-folder.mjs';

const mac = (cores, memory_gb) => ({ cores, memory_gb });

test('the defaults follow the Mac: its cores and its memory', () => {
  assert.deepEqual(defaultsFor(mac(18, 64)), { jobs_at_once: 12, job_memory_gb: 16, job_minutes: 120, free_memory_gb: 12 });
  assert.deepEqual(defaultsFor(mac(10, 32)), { jobs_at_once: 8, job_memory_gb: 8, job_minutes: 120, free_memory_gb: 6 });
  assert.deepEqual(defaultsFor(mac(8, 16)), { jobs_at_once: 7, job_memory_gb: 8, job_minutes: 120, free_memory_gb: 3 });
  assert.deepEqual(defaultsFor(mac(8, 8)), { jobs_at_once: 4, job_memory_gb: 4, job_minutes: 120, free_memory_gb: 1 });
  assert.deepEqual(defaultsFor(mac(4, 8)), { jobs_at_once: 4, job_memory_gb: 4, job_minutes: 240, free_memory_gb: 1 });
});

test('on a Mac with memory to spare every kind of work cut0 does side by side still does', () => {
  for (const [cores, memory] of [[8, 24], [12, 36], [18, 64], [24, 128]]) {
    const s = defaultResourceSlots({ cpus: cores, memGb: memory });
    assert.equal(defaultsFor(mac(cores, memory)).jobs_at_once, s.encode + s.decode + s.cpu + s.gpu, `${cores} cores, ${memory} GB`);
  }
});

test('every default is inside its range, and what the owner set is held inside it too', () => {
  for (const m of [mac(2, 4), mac(4, 8), mac(8, 8), mac(10, 16), mac(18, 64), mac(32, 512)]) {
    const ranges = rangesFor(m);
    const usual = defaultsFor(m);
    for (const k of MAC_LIMITS) assert.ok(Number.isInteger(usual[k]) && usual[k] >= ranges[k][0] && usual[k] <= ranges[k][1], `${k} is ${usual[k]} on ${JSON.stringify(m)}`);
  }
  assert.equal(limitsFor(mac(8, 16), { job_memory_gb: 5 }).job_memory_gb, 5);
  assert.equal(limitsFor(mac(8, 16), { job_memory_gb: 500 }).job_memory_gb, 16);
  assert.equal(limitsFor(mac(8, 16), { job_memory_gb: 'a lot' }).job_memory_gb, 8);
});

test('the copy on the disk holds for the Mac it was written on alone', () => {
  const dir = path.join(tempDir('heavy-limits'), 'this-mac');
  assert.deepEqual(readLimits(dir, mac(8, 16)), {}, 'none yet');
  writeLimits(dir, { mac: mac(8, 16), set: { jobs_at_once: 2 } });
  assert.deepEqual(readLimits(dir, mac(8, 16)), { jobs_at_once: 2 });
  assert.deepEqual(readLimits(dir, mac(18, 64)), {}, 'a folder that came along to another Mac');
  assert.equal(fs.statSync(path.join(dir, LIMITS_FILE)).mode & 0o777, 0o600);
  fs.writeFileSync(path.join(dir, LIMITS_FILE), '{"mac": ');
  assert.deepEqual(readLimits(dir, mac(8, 16)), {}, 'a damaged one is as none');
});

test('every cut0 with its keys in the usual place shares one folder; one with keys elsewhere has its own', () => {
  const root = tempDir('heavy-root');
  const shared = path.join(root, 'this-mac');
  assert.equal(gateFolder(path.join(root, '0123456789abcdef'), root), shared);
  assert.equal(gateFolder(path.join(root, 'fedcba9876543210'), root), shared);
  assert.equal(gateFolder(null, root), shared);
  assert.equal(gateFolder('/elsewhere/keys', root), '/elsewhere/keys/this-mac');
  // It stands beside the key folders and is never taken for one.
  fs.mkdirSync(shared);
  fs.mkdirSync(path.join(root, '0123456789abcdef'));
  assert.deepEqual(keyFolders(root).map((f) => f.name), ['0123456789abcdef']);
});
