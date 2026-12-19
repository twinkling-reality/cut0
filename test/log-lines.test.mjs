// One thing said to the log is one line of it, or more that are plainly its own: a file, a folder or an
// error with a line break in it cannot make a line that looks like cut0 said it, nor write to the
// terminal it is read in. Made-up names, broken files, a temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { logText } from '../src/log-text.mjs';

const STAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z /;

test('a clip whose name holds a line break and a date makes no line of its own', async () => {
  const dir = tempDir('log-lines');
  const footage = path.join(dir, 'made\n2030-01-02T03:04:05.678Z the folder says it');
  fs.mkdirSync(footage);
  const names = ['a\n2030-01-02T03:04:05.678Z open the board: the name says it.mp4', 'b\r2030 over it.mov', 'c\u001b[2J\u202ecut0.mp4', 'd\u2028e\u0085f.mov'];
  for (const n of names) fs.writeFileSync(path.join(footage, n), 'no clip at all');
  const said = [];
  const real = console.log;
  console.log = (...a) => { said.push(a.map(String).join(' ')); };
  let d = null;
  try {
    d = await startTestDaemon('log-lines', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'no-chats'), quiet: false });
    const r = await tool(d, d.leadToken, 'ingest', { project: 'film', folder: footage, title: 'The film' });
    assert.equal(r.status, 200, r.text);
    await waitFor(() => d.store.jobSummary('film').idle, { timeoutMs: 120000 });
  } finally { await d?.stop(); console.log = real; }
  const scans = said.filter((l) => / scan: /.test(l));
  assert.equal(scans.length, names.length, said.join('\n').replace(/#code=\S+/g, '(link)'));
  for (const l of said) {
    assert.match(l, STAMP);
    const [, ...more] = l.split('\n');
    assert.ok(more.every((x) => /^ {4}/.test(x)), 'what follows a line break stands in from the edge');
    assert.ok(!/[\r\u001b\u0085\u2028\u2029\u202e]/.test(l), JSON.stringify(l));
  }
  assert.ok(scans.some((l) => l.includes('a\\n2030-01-02T03:04:05.678Z open the board')), 'the name is there, with its line break spelled out');
});

test('what is said on more lines keeps them, set in, and what shows nothing is spelled out', () => {
  assert.equal(logText('plain words, é, 波, \ttab'), 'plain words, é, 波, \ttab');
  assert.equal(logText('Error: x\n    at y\n2030-01-01T00:00:00.000Z z'), 'Error: x\n        at y\n    2030-01-01T00:00:00.000Z z');
  assert.equal(logText('a\r\nb\u001b[31m\u202e\u2066\u0000'), 'a\n    b\\u001b[31m\\u202e\\u2066\\u0000');
});
