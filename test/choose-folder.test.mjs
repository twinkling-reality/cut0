// Choosing a folder in the Mac's own window, for the board in a browser (src/ingest/choose.mjs), and what
// is in it before it is added (src/ingest/owner.mjs look). A made-up program stands in for osascript: no
// window is opened. Every folder and clip is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, board, forged } from './helpers.mjs';
import { WINDOWS, chooserProgram, createChooser } from '../src/ingest/choose.mjs';

const FAKE = new URL('./made-chooser.cjs', import.meta.url).pathname;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const made = (dir) => {
  const file = path.join(dir, 'answer.json');
  return {
    command: [process.execPath, FAKE, file],
    says: (a) => fs.writeFileSync(file, JSON.stringify(a)),
    started: () => { try { return fs.readFileSync(`${file}.started`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } },
  };
};
const runs = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (f, what) => { for (let i = 0; i < 200; i++) { const x = f(); if (x) return x; await pause(50); } throw new Error(`not in time: ${what}`); };

test('only a person\'s own cut0 on a Mac opens the window, and what it runs is fixed', () => {
  const own = { usual: true, dataDir: '/Volumes/Work/cut0-data', env: {}, platform: 'darwin' };
  assert.deepEqual(chooserProgram(own), ['/usr/bin/osascript']);
  assert.equal(chooserProgram({ ...own, usual: false }), null, 'nobody asked for it');
  assert.equal(chooserProgram({ ...own, platform: 'linux' }), null, 'no Mac');
  assert.equal(chooserProgram({ ...own, env: { NODE_TEST_CONTEXT: 'child' } }), null, 'a test');
  assert.equal(chooserProgram({ ...own, dataDir: path.join(os.tmpdir(), 'cut0-x') }), null, 'a trial film');
  assert.equal(chooserProgram({ ...own, env: { CUT0_CHOOSER: '0' } }), null, 'turned off');
  for (const args of Object.values(WINDOWS)) {
    assert.deepEqual(args.filter((_, i) => i % 2 === 0), ['-e', '-e', '-e', '-e'], 'a list of arguments, each a line of its own');
    assert.match(args.at(-1), /^POSIX path of \(choose folder with prompt "[^"\\]+"\)$/);
    assert.ok(!/do shell script|System Events|tell application/.test(args.join(' ')), 'no shell and no other program, which macOS would ask about');
    assert.ok(Object.isFrozen(args));
  }
});

test('the owner is given the folder chosen; a request puts nothing into what runs, and an agent starts nothing', { timeout: 60000 }, async () => {
  const dir = tmpDir('choose');
  const m = made(dir);
  const d = await startTestDaemon('choose', { dataDir: path.join(dir, 'data'), chooser: { command: m.command } });
  const post = (body, headers = board(d), what = 'choose-folder') => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers });
  try {
    const folder = path.join(dir, 'Made-up "trip" $(touch x) é');
    m.says({ folder });
    // An agent, the lead, a page without the session, another page: refused, and nothing is started.
    for (const [headers, status] of [[{ authorization: `Bearer ${d.leadToken}` }, 403], [forged(d), 401], [{ ...board(d), origin: 'http://localhost:1' }, 403]]) {
      assert.equal((await post({}, headers)).status, status);
      assert.equal((await post({ folder: dir }, headers, 'count-folder')).status, status);
    }
    assert.equal((await post({ what: 'footage"; do shell script "x' })).status, 422);
    assert.equal((await post({ what: 'constructor' })).status, 422);
    assert.equal((await post({ prompt: 'x' })).status, 422);
    assert.deepEqual(m.started(), []);

    assert.deepEqual((await post({})).json, { folder }, 'the whole path, with no slash and no line at its end');
    assert.deepEqual((await post({ what: 'versions' })).json, { folder });
    assert.deepEqual(m.started().map((x) => x.args), [[...WINDOWS.footage], [...WINDOWS.versions]]);
    assert.deepEqual(m.started()[0].env.filter((k) => /KEY|TOKEN|CUT0/.test(k)), [], 'no key goes with it');
    // Cancelled; and no window can open there.
    m.says({ error: -128 });
    assert.deepEqual((await post({})).json, { folder: null });
    m.says({ error: -1713 });
    assert.deepEqual((await post({})).json, { none: true });
    m.says({ folder: 'not a path' });
    assert.deepEqual((await post({})).json, { none: true });
  } finally { await d.stop(); }
  // Started by nobody who may: the path is typed.
  const plain = await startTestDaemon('choose-none');
  try {
    assert.deepEqual((await request(`http://127.0.0.1:${plain.port}/api/owner/choose-folder`, { method: 'POST', body: {}, headers: board(plain) })).json, { none: true });
  } finally { await plain.stop(); }
});

test('one window at a time: another press closes the first, and it goes with the page and with cut0', { timeout: 60000 }, async () => {
  const dir = tmpDir('choose-one');
  const m = made(dir);
  const d = await startTestDaemon('choose-one', { dataDir: path.join(dir, 'data'), chooser: { command: m.command } });
  const ask = () => {
    const data = '{}';
    const out = { text: '' };
    out.req = http.request({ host: '127.0.0.1', port: d.port, path: '/api/owner/choose-folder', method: 'POST', headers: { ...board(d), 'content-type': 'application/json', 'content-length': data.length } });
    out.done = new Promise((r) => { out.req.on('response', (res) => { res.on('data', (c) => { out.text += c; }); res.on('end', () => r(JSON.parse(out.text))); res.on('error', () => r(null)); }); out.req.on('error', () => r(null)); });
    out.req.end(data);
    return out;
  };
  const alive = () => m.started().filter((x) => runs(x.pid));
  try {
    m.says({ wait: true });
    const first = ask();
    await until(() => m.started().length === 1, 'the first window');
    const second = ask();
    assert.deepEqual(await first.done, { folder: null }, 'the first counts as cancelled');
    await until(() => m.started().length === 2, 'the second window');
    assert.equal(alive().length, 1);
    // The page is closed.
    second.req.destroy();
    await until(() => !alive().length, 'the window goes with the page');
    // cut0 stops.
    ask();
    await until(() => alive().length === 1, 'the third window');
  } finally { await d.stop(); }
  assert.deepEqual(alive(), [], 'the window goes with cut0');
});

test('a browser that waits long hears a sign of life, and the answer is still whole', { timeout: 20000 }, async () => {
  const dir = tmpDir('choose-beat');
  const m = made(dir);
  m.says({ wait: true });
  const chooser = createChooser({ program: m.command, beatMs: 20, openMs: 1500 });
  const server = http.createServer((req, res) => chooser.serve(res, {}));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const text = await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text();
    assert.match(text, /^ {5,}\{/);
    assert.deepEqual(JSON.parse(text), { folder: null }, 'a window nobody answers is closed');
  } finally { server.close(); }
});

test('a folder chosen says its name and its clips before it is added, and why it cannot be', { timeout: 60000 }, async () => {
  const dir = tmpDir('count');
  const data = path.join(dir, 'data');
  const d = await startTestDaemon('count', { dataDir: data });
  const count = (folder) => request(`http://127.0.0.1:${d.port}/api/owner/count-folder`, { method: 'POST', body: { folder }, headers: board(d) });
  const put = (...p) => { const f = path.join(dir, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); };
  try {
    put('Second day', 'a.mov'); put('Second day', 'b.MP4'); put('Second day', 'card 2', 'c.wav'); put('Second day', 'card 2', 'd.jpg');
    put('Second day', 'notes.txt'); put('Second day', '.hidden.mov'); put('Second day', 'raw.braw'); put('Papers', 'notes.txt');
    const before = d.store.head().id;
    assert.deepEqual((await count(path.join(dir, 'Second day'))).json, { name: 'Second day', clips: 4 });
    assert.deepEqual((await count(path.join(dir, 'Papers'))).json, { name: 'Papers', clips: 0 });
    for (const [folder, status, says] of [[os.homedir(), 422, /whole disk or your home folder/], ['/', 422, /whole disk/], [path.join(dir, 'gone'), 404, /no folder at that path/], [data, 422, /its own files/], ['Papers', 422, /absolute path/], [7, 422, /absolute path/]]) {
      const r = await count(folder);
      assert.equal(r.status, status, String(folder));
      assert.match(r.json.line, says);
      assert.ok(!r.text.includes(dir), 'no refusal names a path');
    }
    assert.equal(d.store.head().id, before, 'nothing is written');
  } finally { await d.stop(); }
});
