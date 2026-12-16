// Safe file I/O primitives, bounded line reader, shared refusal helpers, and module export contracts.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  READ_NOFOLLOW_FLAGS,
  openRegularNoFollow,
  readRegularNoFollow,
  writeFileAtomic,
  createBoundedLineReader,
} from '../src/io-safe.mjs';
import { isObj, singleLine, requestMeta, unknownFields } from '../src/refusal.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-io-safe-'));
after(() => { fs.rmSync(dir, { recursive: true, force: true }); });

test('READ_NOFOLLOW_FLAGS includes O_RDONLY, O_NOFOLLOW, and O_NONBLOCK', () => {
  assert.equal((READ_NOFOLLOW_FLAGS & fs.constants.O_NOFOLLOW) !== 0, true);
  if (fs.constants.O_NONBLOCK !== undefined) {
    assert.equal((READ_NOFOLLOW_FLAGS & fs.constants.O_NONBLOCK) !== 0, true);
  }
});

test('openRegularNoFollow reads regular files as fd, buffer, or utf8 and enforces size bounds', () => {
  const file = path.join(dir, 'hello.txt');
  fs.writeFileSync(file, 'hello world', { mode: 0o600 });

  const opened = openRegularNoFollow(file, { minBytes: 1, maxBytes: 11, sameUid: true, modeMask: 0o077 });
  try {
    assert.equal(typeof opened.fd, 'number');
    assert.equal(opened.stat.isFile(), true);
    assert.equal(opened.stat.size, 11);
  } finally {
    fs.closeSync(opened.fd);
  }

  const bigStat = openRegularNoFollow(file, { bigint: true });
  try {
    assert.equal(typeof bigStat.stat.size, 'bigint');
    assert.equal(bigStat.stat.size, 11n);
  } finally {
    fs.closeSync(bigStat.fd);
  }

  const buf = openRegularNoFollow(file, { maxBytes: 11, buffer: true });
  assert.ok(Buffer.isBuffer(buf));
  assert.equal(buf.toString('utf8'), 'hello world');

  const str = readRegularNoFollow(file, { maxBytes: 11, encoding: 'utf8' });
  assert.equal(str, 'hello world');

  assert.throws(() => readRegularNoFollow(file, { maxBytes: 10 }), (e) => e.code === 'EIO_TOO_LARGE');
  assert.throws(() => readRegularNoFollow(file, { minBytes: 12 }), (e) => e.code === 'EIO_TOO_SMALL');
  assert.throws(() => openRegularNoFollow(path.join(dir, 'missing.txt')), (e) => e.code === 'ENOENT');
});

test('openRegularNoFollow refuses symlinks, directories, and FIFOs without hanging', () => {
  const real = path.join(dir, 'target.txt');
  const link = path.join(dir, 'link.txt');
  const sub = path.join(dir, 'subdir');
  const fifo = path.join(dir, 'pipe.fifo');
  fs.writeFileSync(real, 'secret', { mode: 0o600 });
  fs.symlinkSync(real, link);
  fs.mkdirSync(sub, { mode: 0o700 });
  execFileSync('/usr/bin/mkfifo', [fifo]);

  assert.throws(() => openRegularNoFollow(link), (e) => e.code === 'ELOOP');
  assert.throws(() => readRegularNoFollow(link, { encoding: 'utf8' }), (e) => e.code === 'ELOOP');
  assert.throws(() => openRegularNoFollow(sub), (e) => e.code === 'EIO_NOT_REGULAR');

  const t0 = Date.now();
  assert.throws(() => openRegularNoFollow(fifo), (e) => e.code === 'EIO_NOT_REGULAR');
  assert.throws(() => readRegularNoFollow(fifo), (e) => e.code === 'EIO_NOT_REGULAR');
  assert.ok(Date.now() - t0 < 1000, 'FIFO check must return immediately without blocking');
});

test('openRegularNoFollow enforces modeMask and noGroupWorldWrite while preserving OS EACCES', () => {
  const priv = path.join(dir, 'priv.key');
  const grpRead = path.join(dir, 'grp-read.key');
  const grpWrite = path.join(dir, 'grp-write.bin');
  const locked = path.join(dir, 'locked.key');

  fs.writeFileSync(priv, 'k', { mode: 0o600 });
  fs.chmodSync(priv, 0o600);
  fs.writeFileSync(grpRead, 'k', { mode: 0o640 });
  fs.chmodSync(grpRead, 0o640);
  fs.writeFileSync(grpWrite, 'k', { mode: 0o660 });
  fs.chmodSync(grpWrite, 0o660);
  fs.writeFileSync(locked, 'k', { mode: 0o600 });
  fs.chmodSync(locked, 0o000);

  assert.equal(readRegularNoFollow(priv, { modeMask: 0o077, sameUid: true, encoding: 'utf8' }), 'k');
  assert.throws(() => readRegularNoFollow(grpRead, { modeMask: 0o077 }), (e) => e.code === 'EIO_MODE');
  assert.equal(readRegularNoFollow(grpRead, { noGroupWorldWrite: true, encoding: 'utf8' }), 'k');
  assert.throws(() => readRegularNoFollow(grpWrite, { noGroupWorldWrite: true }), (e) => e.code === 'EIO_MODE');
  assert.throws(() => readRegularNoFollow(locked, { modeMask: 0o077 }), (e) => e.code === 'EACCES');

  fs.chmodSync(locked, 0o600);
});

test('writeFileAtomic writes with exact mode, overwrites atomically, and leaves no temp files', () => {
  const outDir = path.join(dir, 'atomic');
  fs.mkdirSync(outDir, { mode: 0o700 });
  const file = path.join(outDir, 'state.json');

  writeFileAtomic(file, '{"v":1}\n', { mode: 0o600, syncDir: true });
  assert.equal(fs.readFileSync(file, 'utf8'), '{"v":1}\n');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(outDir), ['state.json']);

  writeFileAtomic(file, Buffer.from('{"v":2}\n'), { mode: 0o640, fsync: true });
  assert.equal(fs.readFileSync(file, 'utf8'), '{"v":2}\n');
  assert.equal(fs.statSync(file).mode & 0o777, 0o640);
  assert.deepEqual(fs.readdirSync(outDir), ['state.json']);

  assert.throws(() => writeFileAtomic(path.join(dir, 'no-such-dir', 'x.txt'), 'nope'));
});

test('createBoundedLineReader frames split chunks, UTF-8, CRLF, stop predicates, and overflow', () => {
  const lines = [];
  let overflowed = 0;
  const reader = createBoundedLineReader({
    maxBytes: 16,
    onLine: (line) => lines.push(line),
    onOverflow: () => { overflowed++; },
  });

  // Split multi-byte UTF-8 ("café" = 5 bytes) and CRLF across chunks.
  const utf8 = Buffer.from('caf\u00e9\r\nsecond\n');
  reader.push(utf8.subarray(0, 4));
  reader.push(utf8.subarray(4, 6));
  reader.push(utf8.subarray(6));
  reader.push(Buffer.from('tail'));
  reader.end();
  assert.deepEqual(lines, ['caf\u00e9', 'second', 'tail']);
  assert.equal(overflowed, 0);

  // Exact maxBytes line succeeds; maxBytes + 1 triggers overflow and stops further reads.
  const exact = [];
  let ov2 = 0;
  const r2 = createBoundedLineReader({
    maxBytes: 8,
    onLine: (line) => exact.push(line),
    onOverflow: () => { ov2++; },
  });
  r2.push(Buffer.from('12345678\n'));
  assert.deepEqual(exact, ['12345678']);
  assert.equal(ov2, 0);
  r2.push(Buffer.from('12345'));
  r2.push(Buffer.from('6789\nignored\n'));
  r2.end();
  assert.deepEqual(exact, ['12345678']);
  assert.equal(ov2, 1);
  assert.equal(r2.overflowed, true);

  // shouldStop halts mid-chunk emission cleanly.
  const stopped = [];
  let halt = false;
  const r3 = createBoundedLineReader({
    maxBytes: 64,
    shouldStop: () => halt,
    onLine: (line) => { stopped.push(line); if (line === 'stop') halt = true; },
  });
  r3.push(Buffer.from('one\nstop\nnever\n'));
  r3.end();
  assert.deepEqual(stopped, ['one', 'stop']);
});

test('refusal helpers singleLine, isObj, requestMeta, and unknownFields behave consistently', () => {
  assert.equal(isObj({ a: 1 }), true);
  assert.equal(isObj(null), false);
  assert.equal(isObj([]), false);
  assert.equal(isObj('x'), false);

  assert.equal(singleLine('  hello\r\n\tworld  '), 'hello world');
  assert.equal(singleLine('a\u0000b\u0007c'), 'a b c');
  assert.equal(singleLine('abcdef', 4), 'abcd');
  // Surrogate pair at boundary is never split into a lone high surrogate.
  assert.equal(singleLine('ab\u{1F3AC}cd', 3), 'ab');
  assert.equal(singleLine(123), '');

  assert.deepEqual(requestMeta({ sec_fetch_site: 'same-origin', user_agent: 'ua' }), {
    sec_fetch_site: 'same-origin',
    sec_fetch_mode: null,
    user_agent: 'ua',
  });
  assert.equal(unknownFields({ a: 1, b: 2 }, ['a']).length, 1);
});

test('public exports of store, door, runner, and fcp/reader stay intact', async () => {
  const expected = {
    'src/store.mjs': [
      'VERSION', 'SESSION_KINDS', 'OWNER_KINDS', 'AGENT_KINDS', 'RELAYED_KINDS',
      'OWNER', 'DAEMON', 'extractorActor', 'agentActor', 'JOB_PLAN', 'RESOURCES',
      'FIRST_ANALYSIS_TIER', 'VIEW_TABLES', 'requestMeta', 'CHECKPOINT_FILE',
      'SCHEMA_HASH', 'readHeadFile', 'autoKey', 'openStore', 'round6',
    ],
    'src/door.mjs': [
      'SCOPES', 'LANE_SCOPES', 'LEAD_SCOPES', 'MINTS_PER_HOUR', 'LANES_LIVE',
      'DEFAULT_BUDGET', 'budgetOf', 'WITHHELD', 'looksLikeFile', 'SPLIT_EDIT_LINE',
      'checkShape', 'TOOL_SCOPES', 'TOOL_KINDS', 'ROUTE_KINDS', 'createDoor', 'DAEMON',
    ],
    'src/runner.mjs': [
      'MODES', 'PHASES', 'MODE_SCOPES', 'MODE_TOOLS', 'RUN_BUDGET',
      'DEFAULT_VERSIONS_MAX', 'DEFAULT_LIMITS', 'ENV_KEEP', 'MAX_LINE_BYTES',
      'PENDING_MAX', 'USES_KEPT', 'USES_MAX', 'SYSTEM', 'promptFor', 'agentArgs',
      'stepsOf', 'parseReply', 'versionsOf', 'planOf', 'titleOf', 'MANAGED_SETTINGS',
      'managedOf', 'providerOf', 'FIREWORKS_URL', 'FIREWORKS_KEY_FILE', 'ROUTE_LOGIN',
      'routeOf', 'fireworksKeyOf', 'createRunner',
    ],
    'src/fcp/reader.mjs': [
      'VERSION', 'PORT_VERSION', 'MOVIES', 'MAX_ITEMS', 'builtInEffect',
      'realish', 'isUnder', 'frac', 'pair', 'secs', 'ozTime', 'num',
      'ozmlParams', 'Store', 'Names', 'Library', 'toJson', 'readLibrary',
    ],
  };

  for (const [rel, names] of Object.entries(expected)) {
    const mod = await import(path.join(ROOT, rel));
    for (const name of names) {
      assert.ok(name in mod, `${rel} must export ${name}`);
    }
  }
});

test('src/ module graph has zero circular static imports', () => {
  const srcRoot = path.join(ROOT, 'src');
  const files = [];
  const walk = (d) => {
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.mjs') || name.endsWith('.js')) files.push(p);
    }
  };
  walk(srcRoot);

  const graph = new Map();
  const re = /(?:^|\n)\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  for (const f of files) {
    const txt = fs.readFileSync(f, 'utf8');
    const deps = [];
    let m;
    while ((m = re.exec(txt))) {
      if (!m[1].startsWith('.')) continue;
      deps.push(path.resolve(path.dirname(f), m[1]));
    }
    graph.set(f, deps);
  }

  const state = new Map();
  const stack = [];
  const cycles = [];
  const dfs = (node) => {
    state.set(node, 1);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      const s = state.get(next) ?? 0;
      if (s === 1) {
        cycles.push(stack.slice(stack.indexOf(next)).concat(next).map((p) => path.relative(ROOT, p)).join(' -> '));
      } else if (s === 0 && graph.has(next)) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  };
  for (const f of files) if ((state.get(f) ?? 0) === 0) dfs(f);

  assert.deepEqual(cycles, [], `circular imports detected:\n${cycles.join('\n')}`);
});
