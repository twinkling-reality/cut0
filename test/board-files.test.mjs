// The board's files: the daemon serves the page in src/board (or the folder --board names) on the
// board's own origin, only files inside that folder, never a dotfile, and with the security headers
// on every answer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestDaemon, tmpDir, boardGet, request, ROOT } from './helpers.mjs';

let d;
let other;
before(async () => {
  d = await startTestDaemon('board-files');
  const dir = tmpDir('board-files-other');
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>another board</title>');
  fs.writeFileSync(path.join(dir, '.secret'), 'no');
  fs.symlinkSync(path.join(ROOT, 'package.json'), path.join(dir, 'outside.json'));
  fs.writeFileSync(path.join(dir, 'page.css'), 'p { margin: 0 }');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a page file');
  fs.writeFileSync(path.join(dir, 'blob'), 'no extension');
  fs.symlinkSync('.secret', path.join(dir, 'dot-link.css'));
  fs.mkdirSync(path.join(dir, '.hidden'));
  fs.writeFileSync(path.join(dir, '.hidden', 'x.css'), 'hidden');
  fs.symlinkSync('.hidden', path.join(dir, 'hidden-link'));
  fs.symlinkSync('notes.txt', path.join(dir, 'notes-link.css'));
  other = await startTestDaemon('board-files-2', { boardDir: dir });
});
after(async () => { await d?.stop(); await other?.stop(); });

test('the page and its files are served from src/board, each with its type and the security headers', async () => {
  for (const p of ['/', '/index.html']) {
    const r = await boardGet(d, p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers['content-type'], /^text\/html/);
    assert.match(r.headers['content-security-policy'], /default-src 'self'/);
    // The file itself, and nothing more than the names of the modules it needs (board-ahead.mjs).
    assert.match(r.text, /<link rel="modulepreload" href="\/live-sync\.js">\n/);
    assert.equal(r.text.replace(/<link rel="modulepreload" href="\/[\w./-]+">\n/g, ''), fs.readFileSync(path.join(ROOT, 'src', 'board', 'index.html'), 'utf8'));
  }
  for (const [p, type] of [['/app.js', /^text\/javascript/], ['/board.css', /^text\/css/], ['/style.html', /^text\/html/], ['/style.css', /^text\/css/], ['/style.js', /^text\/javascript/]]) {
    const r = await boardGet(d, p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers['content-type'], type);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
  }
  const head = await request(`http://127.0.0.1:${d.port}/app.js`, { method: 'HEAD', headers: { host: `localhost:${d.port}` } });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0, 'HEAD sends no body');
  assert.equal(Number(head.headers['content-length']), fs.statSync(path.join(ROOT, 'src', 'board', 'app.js')).size);
});

test('nothing outside the folder is served: no old script path, no dotfile, no way up, no link out', async () => {
  for (const p of ['/board.js', '/nowhere.js', '/.hidden', '/%2e%2e/package.json', '/..%2fpackage.json', '/../src/daemon.mjs', '/src/daemon.mjs', '/board/app.js']) {
    const r = await boardGet(d, p);
    assert.equal(r.status, 404, p);
  }
  const r = await request(`http://127.0.0.1:${d.port}/`, { method: 'POST', headers: { host: `localhost:${d.port}` } });
  assert.equal(r.status, 405, 'only GET and HEAD');
});

test('--board serves another folder in its place, and only that folder', async () => {
  const page = await boardGet(other, '/');
  assert.equal(page.status, 200);
  assert.match(page.text, /another board/);
  for (const p of ['/app.js', '/.secret', '/outside.json']) assert.equal((await boardGet(other, p)).status, 404, p);
  const css = await boardGet(other, '/page.css');
  assert.deepEqual([css.status, css.text], [200, 'p { margin: 0 }']);
  assert.match(css.headers['content-type'], /^text\/css/);
});

test('--board serves only the kinds of file a page is made of, and the dot rule holds for where a link leads', async () => {
  for (const p of ['/notes.txt', '/blob', '/notes-link.css']) assert.equal((await boardGet(other, p)).status, 404, `${p}: not a kind of file a page is made of`);
  for (const p of ['/dot-link.css', '/hidden-link/x.css']) assert.equal((await boardGet(other, p)).status, 404, `${p}: a link to a dotfile or into a dot folder`);
});

test('--board will not serve a folder that is, holds or sits in the data, key, footage or notes folders, or that holds the home folder', async () => {
  const base = tmpDir('board-refused');
  const data = path.join(base, 'data');
  const footage = path.join(base, 'footage');
  const notes = path.join(base, 'notes');
  for (const f of [data, `${data}-keys`, footage, notes, path.join(data, 'inside'), path.join(footage, 'inside')]) fs.mkdirSync(f, { recursive: true });
  const cases = [data, `${data}-keys`, footage, notes, path.join(data, 'inside'), path.join(footage, 'inside'), base, os.homedir(), path.dirname(os.homedir()), '/'];
  for (const boardDir of cases) {
    await assert.rejects(startTestDaemon('board-refused', { dataDir: data, footage: [footage], notes: [notes], boardDir }), /cut0 will not start: --board/, boardDir);
  }
});

test('the board\'s typeface is the pinned Inter file, its licence beside it, served as a font and the licence not served', async () => {
  const dir = path.join(ROOT, 'src', 'board', 'fonts');
  const font = fs.readFileSync(path.join(dir, 'InterVariable.woff2'));
  assert.equal(font.length, 352240);
  assert.equal(crypto.createHash('sha256').update(font).digest('hex'), '693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3', 'Inter 4.1, InterVariable.woff2');
  assert.match(fs.readFileSync(path.join(dir, 'OFL.txt'), 'utf8'), /^Copyright \(c\) 2016 The Inter Project Authors[\s\S]*SIL OPEN FONT LICENSE Version 1\.1/);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['InterVariable.woff2', 'OFL.txt']);
  const r = await boardGet(d, '/fonts/InterVariable.woff2');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'font/woff2');
  assert.equal(Number(r.headers['content-length']), 352240);
  assert.equal((await boardGet(d, '/fonts/OFL.txt')).status, 404, 'only page files are served');
});
