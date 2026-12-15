// An export is a file and its record, never a file alone: a daemon killed between writing the file
// and recording it, or between recording it and putting it in place, leaves after its restart either
// no file and no record, or both.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { tmpDir, makeMedia, startTestDaemon, tool, mint, waitFor, ROOT } from './helpers.mjs';

const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'export-crash.mjs');
let dir;
let dataDir;
let token;
let asset;

before(async () => {
  dir = tmpDir('export-crash');
  dataDir = path.join(dir, 'data');
  await makeMedia(path.join(dir, 'footage'), ['late.mp4']);
  const d = await startTestDaemon('export-crash', { dataDir });
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'crash', folder: path.join(dir, 'footage') })).status, 200);
  await waitFor(() => d.store.listAssets('crash').length === 1);
  asset = d.store.listAssets('crash')[0].id;
  token = await mint(d, 'lane-crash');
  await d.stop();
});

// The daemon in a child process, killed at one step of the export; resolves with how it ended.
async function exportAndDie(step) {
  const child = spawn(process.execPath, [FIXTURE, dataDir, step], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  const port = await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (b) => { out += b; const m = /PORT (\d+)/.exec(out); if (m) resolve(Number(m[1])); });
    child.on('exit', () => reject(new Error(`the daemon ended before it listened: ${out}`)));
  });
  const got = await tool({ api: `http://127.0.0.1:${port}` }, token, 'export_fcpxml', { project: 'crash', name: `cut ${step}`, ranges: [{ asset, in: 0, out: 1 }] }).catch((e) => ({ error: e.message }));
  return Promise.race([ended, new Promise((resolve) => setTimeout(() => { child.kill('SIGKILL'); resolve({ alive: true, status: got.status ?? got.error }); }, 5000))]);
}

// After a restart: the files in the project's export folder and the exports recorded.
async function afterRestart() {
  const d = await startTestDaemon('export-crash', { dataDir });
  try {
    const folder = path.join(dataDir, 'exports', 'crash');
    const files = fs.existsSync(folder) ? fs.readdirSync(folder).sort() : [];
    const recorded = d.store.listExports('crash').map((x) => path.basename(x.file)).sort();
    return { files, recorded };
  } finally { await d.stop(); }
}

test('killed after the file is written and before it is recorded: no file and no record after the restart', async () => {
  const how = await exportAndDie('written');
  assert.equal(how.signal, 'SIGKILL', JSON.stringify(how));
  const { files, recorded } = await afterRestart();
  assert.deepEqual({ files, recorded }, { files: [], recorded: [] });
});

test('killed after the record and before the file is in place: the file and its record after the restart', async () => {
  const how = await exportAndDie('recorded');
  assert.equal(how.signal, 'SIGKILL', JSON.stringify(how));
  const { files, recorded } = await afterRestart();
  assert.equal(recorded.length, 1);
  assert.deepEqual(files, recorded);
});
