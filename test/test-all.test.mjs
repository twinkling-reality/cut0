// The runner of the tests (scripts/test-all.mjs) and how it finds the ones near a change (scripts/tests-near.mjs), on
// a small folder of made-up tests: what failed, what was cut off, what was skipped and what ended without a word is
// told, each file runs once, the long ones first and those that measure time by themselves at the end.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempDir } from './temp-folder.mjs';
import { named, partsFor, planOf, readArgs, runTests, told, wants } from '../scripts/test-all.mjs';
import { changedFiles, nearTests } from '../scripts/tests-near.mjs';

let root;
const put = (name, text) => { const f = path.join(root, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const HEAD = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport fs from 'node:fs';\n";
// Writes down when a file began and ended.
const clock = (name, ms = 0) => `fs.appendFileSync(new URL('../times.txt', import.meta.url), '${name} begins\\n'); await new Promise((r) => setTimeout(r, ${ms})); process.once('exit', () => fs.appendFileSync(new URL('../times.txt', import.meta.url), '${name} ends\\n'));\n`;
before(() => {
  root = tempDir('test-all');
  put('src/deep.mjs', 'export const deep = () => 1;\n');
  put('src/a.mjs', "import { deep } from './deep.mjs';\nexport const a = () => deep();\n");
  put('src/hub.mjs', "import { a } from './a.mjs';\nexport const hub = () => a();\n");
  put('test/made.mjs', "export { hub } from '../src/hub.mjs';\n");
  put('test/good.test.mjs', `${HEAD}import { a } from '../src/a.mjs';\n${clock('good', 300)}test('good', () => { assert.equal(a(), 1); });\ntest('not here', { skip: 'no such program' }, () => {});\n`);
  put('test/bad.test.mjs', `${HEAD}import { hub } from './made.mjs';\n${clock('bad')}test('outer', async (t) => { await t.test('one is two', () => { assert.equal(hub(), 2, 'one is not two'); }); });\ntest('too slow', { timeout: 100 }, () => new Promise((r) => { setTimeout(r, 1000); }));\n`);
  put('test/gone.test.mjs', `${HEAD}${clock('gone')}test('never told', () => { process.kill(process.ppid, 'SIGKILL'); });\n`);
  put('test/timed.test.mjs', `// test-all: alone, it measures time\n${HEAD}${clock('timed')}test('fast', () => {});\n`);
});

test('all of them are run once, and what is not clean is told by name, with what it said', async () => {
  const { plan } = planOf(root, { names: [] }, { kept: path.join(root, 'kept') });
  assert.deepEqual(plan.map((f) => [f.file, f.alone]), [['test/bad.test.mjs', false], ['test/gone.test.mjs', false], ['test/good.test.mjs', false], ['test/timed.test.mjs', true]]);
  const said = [];
  const whole = await runTests(plan, { root, parts: 3, out: path.join(root, 'out'), say: (l) => said.push(l) });
  const of = (n) => whole.results.find((r) => r.file === `test/${n}.test.mjs`);
  assert.deepEqual(['good', 'bad', 'gone', 'timed'].map((n) => of(n).clean), [true, false, false, true], JSON.stringify(whole.results.map((r) => [r.file, r.code, r.stopped])));
  const times = fs.readFileSync(path.join(root, 'times.txt'), 'utf8').trim().split('\n');
  assert.ok(times.indexOf('timed begins') > Math.max(...['good', 'bad'].map((n) => times.indexOf(`${n} ends`))), `what measures time runs by itself: ${times}`);
  assert.equal(times.filter((l) => l.endsWith('begins')).length, 4, 'each once');
  const text = told(whole);
  assert.match(text, /^NOT CLEAN: 2 of 4 files, /);
  assert.match(text, /failed: one is two \(test\/bad\.test\.mjs:\d+\)\n {4}one is not two\n {4}1 !== 2/, text);
  assert.match(text, /cut off: too slow .*\n {4}test timed out after 100ms/, text);
  assert.doesNotMatch(text, /failed: outer/, 'a test that failed for one inside it is told by that one');
  assert.match(text, /^gone: it ended before its report did/m, text);
  assert.match(text, /^ {2}1 in good: no such program$/m, text);
  assert.ok(of('good').cpu > 0 && of('good').ms >= 300, 'what it took of the processor and of the clock');
});

test('a file that runs too long is cut off with all it started, and what was not begun is told too', async () => {
  put('test/long.test.mjs', `${HEAD}import { spawn } from 'node:child_process';\nspawn('sleep', ['31.4159']);\ntest('waits', () => new Promise((r) => { setTimeout(r, 60000); }));\n`);
  const plan = ['long', 'good'].map((n) => ({ file: `test/${n}.test.mjs`, seconds: 1 }));
  const whole = await runTests([plan[0]], { root, parts: 1, out: path.join(root, 'out-2'), say: () => {}, minutes: 1.5 / 60 });
  assert.match(told(whole), /long: stopped: it ran for /);
  assert.equal(execFileSync('/bin/ps', ['-axo', 'args='], { encoding: 'utf8' }).split('\n').filter((l) => l.startsWith('sleep 31.4159')).length, 0);
  const stop = new AbortController();
  stop.abort();
  assert.match(told(await runTests(plan, { root, parts: 1, out: path.join(root, 'out-3'), say: () => {}, stop })), /NOT CLEAN: 2 of 2 files[^]*good: stopped: never started/);
  fs.rmSync(path.join(root, 'test/long.test.mjs'));
});

test('the tests near a change: those that use it, those named as it, and none that only starts it on its way', () => {
  const near = (f) => nearTests(root, [f]).filter((x) => x.near >= 1).map((x) => x.test);
  assert.deepEqual(near('src/a.mjs'), ['test/good.test.mjs']);
  assert.deepEqual(near('src/hub.mjs'), ['test/bad.test.mjs'], 'through a helper of the tests');
  assert.deepEqual(near('test/made.mjs'), ['test/bad.test.mjs']);
  assert.deepEqual(near('test/gone.test.mjs'), ['test/gone.test.mjs']);
  assert.deepEqual(nearTests(root, ['src/a.mjs']).map((x) => x.test), ['test/good.test.mjs', 'test/bad.test.mjs'], 'and the far ones after them');
});

test('what changed is what is not committed and what no other branch has', () => {
  const git = (...a) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe', encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('add', 'src', 'test'); git('commit', '-qm', 'one'); git('checkout', '-qb', 'mine');
  fs.writeFileSync(path.join(root, '.gitignore'), 'out*\nkept\ntimes.txt\n');
  git('add', '.gitignore');
  assert.deepEqual(changedFiles(root), ['.gitignore']);
  put('src/a.mjs', "import { deep } from './deep.mjs';\nexport const a = () => deep() + 0;\n");
  git('commit', '-qam', 'two');
  put('src/new.mjs', 'export const n = 1;\n');
  assert.deepEqual(changedFiles(root).sort(), ['.gitignore', 'src/a.mjs', 'src/new.mjs']);
  git('branch', 'joined');
  assert.deepEqual(changedFiles(root), ['src/new.mjs'], 'what another branch has too was tested there');
});

test('names, options and the marks a test gives itself', () => {
  const all = ['test/chats.test.mjs', 'test/canvas-1.test.mjs', 'test/canvas-2.test.mjs'];
  assert.deepEqual(named(all, ['canvas*', 'test/chats.test.mjs']), all);
  assert.throws(() => named(all, ['chat']), /no test is named chat/);
  assert.throws(() => readArgs(['--parts']), /--parts needs a value/);
  assert.throws(() => readArgs(['--fast']), /no such option/);
  assert.deepEqual(readArgs(['--near']), { names: ['changed'], near: true });
  assert.deepEqual(wants('// test-all: many programs, it tries the limit\n'), { alone: false, many: true });
  assert.deepEqual([partsFor({ cores: 18, memory_gb: 64 }), partsFor({ cores: 8, memory_gb: 16 }), partsFor({ cores: 18, memory_gb: 64 }, true), partsFor({ cores: 1, memory_gb: 2 })], [14, 4, 3, 1]);
});

test('a file no test names still has tests near it: those named after it first, then the next that reach it', () => {
  put('src/kit/deeper.mjs', 'export const deeper = () => 1;\n');
  put('src/a.mjs', "import { deep } from './deep.mjs';\nimport { deeper } from './kit/deeper.mjs';\nexport const a = () => deep() * deeper();\n");
  const near = (names) => planOf(root, { names, near: true }, { kept: path.join(root, 'kept') }).plan.map((f) => f.file).sort();
  assert.deepEqual(near(['src/kit/deeper.mjs']), ['test/bad.test.mjs', 'test/good.test.mjs'], 'both reach it through a.mjs, and neither names it');
  put('test/kit-deeper.test.mjs', "import { test } from 'node:test';\ntest('fine', () => {});\n");
  assert.equal(nearTests(root, ['src/kit/deeper.mjs'])[0].test, 'test/kit-deeper.test.mjs', 'its own test, though it only runs the program');
});
