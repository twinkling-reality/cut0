// A key of cut0's own, or the link that opens the board, pasted in a text: refused before anything is
// kept, whoever wrote it and whichever way it came, with a line that says what it was and not what it is.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, request, board, boardGet, ownerPost, tool, mint, bearer } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { isKey, keyIn, withoutKeys } from '../src/own-keys.mjs';
import { unkeyAll } from '../src/runner-stream.mjs';
import { redactText } from '../src/redact.mjs';

let dir;
let d;
let tok;
let key;
let link;
const made = { how: 'script', basis: 'judged', rough: true, silent: false, unseen: 'a test pattern' };
before(async () => {
  dir = tempDir('own-keys');
  d = await startTestDaemon('own-keys', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'no-chats'), claudeCode: false, workFolders: false, workFoldersSettleMs: 0 });
  fs.mkdirSync(path.join(dir, 'footage'));
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'film', folder: path.join(dir, 'footage'), title: 'The film' })).status, 200);
  tok = await mint(d, 'lane-a');
  // A chat is connected, and its line copied.
  const c = await ownerPost(d, 'connect', { project: 'film', title: 'The cutter' });
  assert.equal(c.status, 201, c.text);
  key = /Bearer (\S+)"/.exec(c.json.connect.line)[1];
  link = d.bootstrap;
  assert.ok(isKey(key));
});
after(async () => { await d?.stop(); });

// Everything kept: the whole database, the log of calls with it, and every other file of the folder.
const kept = (word) => {
  const tables = d.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
  const rows = tables.filter((t) => { try { return d.store.db.prepare(`SELECT * FROM "${t}"`).all().some((r) => JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? String(v) : ArrayBuffer.isView(v) ? Buffer.from(v).toString('latin1') : v)).includes(word)); } catch { return false; } });
  d.store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const files = fs.readdirSync(d.dataDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
  return [...rows, ...files.filter((f) => fs.readFileSync(f).includes(word)).map((f) => path.relative(d.dataDir, f))];
};
const refused = (r, what, said = /a key to cut0 was in the text/) => {
  assert.equal(r.status, 422, `${what}: ${r.status}`);
  assert.match(r.json.line, said, what);
  for (const w of [key, key.slice(5), link, link.split('code=')[1]]) assert.ok(!r.text.includes(w), `${what} repeats it`);
};

test('the owner: an ask, a keep, a title, a note, a film and a folder with a chat\'s key in it are refused, and nothing of it is kept', async () => {
  const pasted = `claude mcp add --transport http cut0 http://127.0.0.1:1/mcp --header "Authorization: Bearer ${key}"`;
  const events = d.store.head().id;
  for (const [op, body] of [
    ['agent_ask', { project: 'film', text: pasted, to: 'chat-1' }], ['connect', { project: 'film', title: key }], ['connect', { project: 'film', title: 'x', role: `x ${key} x` }],
    ['shot', { project: 'film', action: 'keep', text: pasted }], ['comment', { post: 'p1', text: key }], ['setting', { project: 'film', name: 'x', value: key }], ['anything', { deep: [{ [key]: 1 }] }],
  ]) refused(await ownerPost(d, op, body), op);
  for (const p of ['/api/owner/run', '/api/owner/finish', '/api/owner/passkey/begin', '/api/board/preview', '/api/board/base/folder', '/api/board/seen']) {
    refused(await request(`${d.api}${p}`, { method: 'POST', body: { project: 'film', text: pasted, folder: key, title: key }, headers: board(d) }), p);
  }
  assert.equal(d.store.head().id, events);
  assert.deepEqual(kept(key), []);
});

test('the link that opens the board is refused the same way, and says so', async () => {
  const r = await ownerPost(d, 'agent_ask', { project: 'film', text: `look: ${link}`, to: 'chat-1' });
  refused(r, 'link', /a link that opens the board as the owner was in the text/);
  refused(await tool(d, tok, 'lane_checkpoint', { done: link }), 'link from an agent', /a link that opens the board/);
  assert.deepEqual(kept(link.split('code=')[1]), []);
});

test('an agent: its own key or another\'s in any tool, by HTTP and by MCP, in a mint and in its name, is refused and not kept', async () => {
  for (const k of [tok, key]) {
    for (const [name, args] of [
      ['lane_checkpoint', { done: `I call with ${k}` }], ['board_post', { project: 'film', kind: 'note', title: k, made }], ['propose', { project: 'film', claims: [{ subject: 'project', predicate: 'mood', value: k, confidence: 0.5 }] }],
      ['find', { text: k }], ['listen', { project: 'film', url: `https://page.example/?q=${encodeURIComponent(k)}` }], ['read', { uri: `cut0://${k}` }],
    ]) {
      const r = await tool(d, tok, name, args);
      assert.equal(r.status, 422, `${name}: ${r.text.replaceAll(k, '...')}`);
      assert.ok(!r.text.includes(k), name);
      assert.match(r.json.line, /a key to cut0 was in the text/, name);
      const m = await request(`${d.api}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { 'io.modelcontextprotocol/clientInfo': { name: k, version: k } } } }, headers: bearer(tok) });
      assert.ok(!m.text.includes(k), `${name} by MCP`);
    }
    for (const body of [{ lane: 'lane-b', note: k }, { lane: 'lane-b', title: k }, { lane: 'lane-b', goal: `x${k}` }, { lane: 'lane-b', model: k }, { lane: k }]) {
      const r = await request(`${d.api}/api/tokens`, { method: 'POST', body, headers: bearer(d.leadToken) });
      assert.ok(r.status === 422 && !r.text.includes(k), Object.keys(body).join());
    }
  }
  assert.deepEqual([...kept(tok), ...kept(key)], []);
});

test('a key is still revoked by naming it', async () => {
  const gone = await mint(d, 'lane-gone');
  const r = await request(`${d.api}/api/tokens/revoke`, { method: 'POST', body: { token: gone }, headers: bearer(d.leadToken) });
  assert.equal(r.status, 200, r.text);
  assert.equal((await tool(d, gone, 'find', { text: 'x' })).status, 401);
  assert.deepEqual(kept(gone), []);
});

test('a version file with a key in it makes no version, and the folder says why', async () => {
  const folder = path.join(dir, 'work');
  fs.mkdirSync(folder);
  const scene = d.store.db.prepare('SELECT count(*) AS n FROM branches').get().n;
  fs.writeFileSync(path.join(folder, 'opening-v1.json'), JSON.stringify({ part: 'Opening', version: 'v1', line: `my key is ${tok}`, shots: [{ media: 'a.mp4', in: 0, out: 1, why: 'calm' }] }));
  const on = await ownerPost(d, 'work_folder', { project: 'film', folder, on: true });
  assert.equal(on.status, 201, on.text);
  d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick();
  const read = (await boardGet(d, '/api/board/work-folders?project=film')).json;
  assert.equal(read.versions.length, 0);
  assert.match(read.problems[0].reason, /^a key to cut0, or a link .*take it out/);
  assert.equal(d.store.db.prepare('SELECT count(*) AS n FROM branches').get().n, scene);
  assert.deepEqual(kept(tok), []);
});

test('the log takes no event of the owner or an agent with a key in it, whichever way it came', () => {
  for (const env of [{ actor: 'lane-a', type: 'agent' }, { actor: 'owner', type: 'owner' }]) {
    assert.throws(() => d.store.appendEvents([{ env: { ...env, project: 'film' }, kind: 'checkpoint', payload: { done: `x ${key}` } }]), (e) => e.name === 'Refusal' && !e.message.includes(key));
  }
  assert.deepEqual(kept(key), []);
});

test('what a run says, a call\'s result and the daemon\'s own lines have it blanked', () => {
  assert.deepEqual(unkeyAll({ a: [`x ${key}`, { [key]: link }] }, null), { a: ['x [secret]', { '[secret]': `${link.split('#')[0]}[secret]` }] });
  assert.equal(d.store.activity.unsecret(`a ${key} b`), 'a [secret] b');
  // What cut0 keeps of the chats on this Mac is read through the same shape.
  const heard = redactText(`it printed x${key} and ${link}`);
  assert.ok(!heard.includes(key.slice(5)) && !heard.includes(link.split('code=')[1]));
});

test('what is a key and what only starts like one', () => {
  const a = `cut0_${'aB3-'.repeat(8)}`;
  for (const t of [a, `x${a}`, `"${a}"`, `${a}more`, `${a}\n`, `Bearer ${a}`]) assert.equal(keyIn(t), 'key', t);
  for (const t of ['', null, 7, 'cut0', 'cut0_', 'mcp__cut0__export_fcpxml', 'cut0_session_4756', a.slice(0, 36), 'cut0_the-long-interview-by-the-harbour-take-3.mov', 'http://localhost:4999/#code=', 'page#code=short']) assert.equal(keyIn(t), null, String(t));
  assert.equal(keyIn(`http://localhost:4999/#code=${'aB3-x_'.repeat(4).slice(0, 22)}`), 'link');
  assert.equal(withoutKeys(`1 ${a} 2 ${a} 3`), '1 [secret] 2 [secret] 3');
  assert.equal(withoutKeys('nothing here'), 'nothing here');
  for (let i = 0; i < 2000; i++) assert.ok(keyIn(`cut0_${crypto.randomBytes(24).toString('base64url')}`) === 'key');
});
