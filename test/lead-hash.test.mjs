// What cut0 keeps of the lead's key, its SHA-256, opens nothing: not the question the command line
// asks before it sends the key. And no read, stream, command or answer gives that hash, not even when
// a chat on this Mac printed the key and its output is kept as a size and a hash.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { startTestDaemon, request, board, boardGet, ownerPost, tool, mint, bearer, ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { askAsLead } from '../src/lead-door.mjs';

const SESSION = '1a2b3c4d-0000-4000-8000-00000000000a';
const FOLDER = '-synthetic-work-harbour';
const sha = (s) => crypto.createHash('sha256').update(s).digest();
let dir;
let d;
let lane;
before(async () => {
  dir = tempDir('lead-hash');
  const chats = path.join(dir, 'chats');
  fs.mkdirSync(path.join(chats, FOLDER), { recursive: true });
  fs.mkdirSync(path.join(dir, 'home'));
  d = await startTestDaemon('lead-hash', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: chats, claudeCode: false });
  d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  lane = await mint(d, 'lane-a');
  const on = await ownerPost(d, 'connector', { source: 'claude-code', folder: FOLDER, on: true, project: 'film' });
  assert.equal(on.status, 201, on.text);
  // A chat that printed the key, wrote it, sent a helper off with it, and was given it as its whole prompt.
  let clock = Date.now();
  const line = (type, message, extra = {}) => `${JSON.stringify({ sessionId: SESSION, version: '9.9.9-test', cwd: '/srv/synthetic', isSidechain: false, uuid: crypto.randomUUID(), type, timestamp: new Date(clock += 5).toISOString(), message, ...extra })}\n`;
  const key = d.leadToken;
  const use = (id, name, input) => line('assistant', { role: 'assistant', model: 'model-test-1', content: [{ type: 'tool_use', id, name, input }] });
  const result = (id, content) => line('user', { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] });
  fs.writeFileSync(path.join(chats, FOLDER, `${SESSION}.jsonl`), [
    line('user', { role: 'user', content: key }),
    use('toolu_1', 'Bash', { command: 'cat lead.token' }), result('toolu_1', key),
    use('toolu_2', 'Write', { file_path: 'a.txt', content: key }), result('toolu_2', [{ type: 'text', text: key }]),
    use('toolu_3', 'Bash', { command: `cat <<END\n${key}\nEND\n` }), result('toolu_3', 'done'),
    use('toolu_4', 'Task', { prompt: key, description: 'look', subagent_type: 'helper' }), result('toolu_4', 'done'),
  ].join(''));
  assert.equal(d.claudeCode.tick().calls, 4);
});
after(async () => { await d?.stop(); });

// Every way the hash is written, and its start, as a short form of it gives it.
const hashes = (token) => { const h = sha(token); return [h.toString('hex').slice(0, 16), h.toString('base64').slice(0, 20), h.toString('base64url').slice(0, 20), token]; };
const tells = (text) => hashes(d.leadToken).some((h) => String(text).includes(h));

test('what the log keeps of the key does not answer the question, so it does not bring the key out', async () => {
  const kept = JSON.parse(d.store.db.prepare("SELECT payload FROM events WHERE kind = 'token' AND json_extract(payload, '$.lane') = 'lead'").get().payload).hash;
  assert.equal(kept, sha(d.leadToken).toString('hex'), 'the log keeps the hash');
  const sent = [];
  for (const secret of [Buffer.from(kept, 'hex'), kept, Buffer.from(kept, 'hex').toString('base64url')]) {
    // A program that has read the log, or a copy of it.
    const s = http.createServer((req, res) => {
      sent.push(JSON.stringify(req.headers));
      const n = new URL(req.url, 'http://x').searchParams.get('n');
      const { localAddress, localPort } = req.socket;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ proof: crypto.createHmac('sha256', secret).update(`cut0 lead\n${n}\n${localAddress}\n${localPort}`).digest('base64url') }));
    });
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    try {
      const r = await askAsLead(`http://127.0.0.1:${s.address().port}`, d.leadToken, { method: 'GET', route: '/api/status' });
      assert.equal(r.why, 'unknown');
    } finally { s.close(); s.closeAllConnections(); }
  }
  assert.equal(sent.length, 3);
  assert.ok(!sent.some((t) => t.includes(d.leadToken)), 'the key was sent');
  assert.equal((await askAsLead(d.api, d.leadToken, { method: 'GET', route: '/api/status' })).status, 200);
});

// What the daemon's streams say from their start.
const streamed = (p, headers) => new Promise((resolve, reject) => {
  const req = http.get({ host: '127.0.0.1', port: d.port, path: p, headers }, (res) => {
    let text = '';
    res.on('data', (c) => { text += c; });
    setTimeout(() => { req.destroy(); resolve(text); }, 1200);
  });
  req.on('error', (e) => (e.code === 'ECONNRESET' ? null : reject(e)));
});

test('no read of the owner\'s session gives it: every address the docs name, each call and session, and the streams', async () => {
  const docs = fs.readFileSync(path.join(ROOT, 'docs', 'reference', 'http-api.md'), 'utf8');
  const named = [...new Set([...docs.matchAll(/`(?:GET )?(\/api\/(?:board|import|session)\/[^`?\s[]*|\/api\/(?:status|proof))/g)].map((m) => m[1]))].filter((p) => !/[<.]/.test(p));
  assert.ok(named.length > 40, String(named.length));
  const calls = (await boardGet(d, '/api/board/activity?limit=500')).json.items;
  assert.ok(calls.length >= 4);
  const q = `project=film&session=${SESSION}&folder=${FOLDER}&q=key&text=key&scene=film&version=b1&limit=200&n=${'n'.repeat(43)}`;
  const all = [
    ...named.flatMap((p) => [p, `${p}?project=film`, `${p}?${q}`]),
    ...calls.map((c) => `/api/board/activity/${c.id}`), ...['lead', 'lane-a', `claude-code:${SESSION.slice(0, 8)}`].map((l) => `/api/board/lanes/${encodeURIComponent(l)}`),
    `/api/board/claude-code/session?session=${SESSION}`, `/api/board/claude-code/sessions?folder=${FOLDER}`, '/api/board/activity?limit=500&via=claude-code',
  ];
  let answered = 0;
  for (const p of all) {
    const r = await boardGet(d, p);
    if (r.status === 200) answered++;
    assert.ok(!tells(r.text), `${p} gives it`);
  }
  assert.ok(answered > 60, String(answered));
  for (const p of ['/api/owner/stream', '/api/owner/stream?after=0', '/api/board/events?after=0']) {
    const text = await streamed(p, { ...board(d), 'last-event-id': '0' });
    assert.ok(text.length > 100 && !tells(text), p);
  }
});

test('no agent gets it, from any address or list, by HTTP or by MCP, the lead included', async () => {
  for (const token of [lane, d.leadToken]) {
    const mcp = async (method, params = {}) => {
      const r = await request(`${d.api}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params }, headers: { ...bearer(token), accept: 'application/json, text/event-stream' } });
      assert.ok(!tells(r.text), method);
      return r.json?.result ?? {};
    };
    const uris = new Set(['cut0://projects']);
    for (const x of (await mcp('resources/list')).resources ?? []) uris.add(x.uri);
    for (const x of (await mcp('resources/templates/list')).resourceTemplates ?? []) uris.add(x.uriTemplate.replace('{project}', 'film').replace(/\{[^}]+\}/g, '1'));
    assert.ok(uris.size > 20, String(uris.size));
    await mcp('tools/list');
    for (const uri of uris) {
      const r = await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });
      assert.ok(!tells(r.text), uri);
    }
    for (const [name, args] of [['find', { project: 'film', text: 'lead' }], ['find', { text: hashes(d.leadToken)[0] }], ['brief', { project: 'film' }], ['lane_resume', {}], ['board_inbox', {}]]) {
      const r = await tool(d, token, name, args);
      assert.ok(r.status === 200 && !tells(r.text.replace(/"(?:text|phrasing)":"[^"]*"/g, '')), name);
    }
    const st = await request(`${d.api}/api/status`, { headers: bearer(token) });
    assert.ok(!tells(st.text));
  }
});

test('no command prints it: status, doctor, backup and the reads', async () => {
  const cut0 = (args) => new Promise((resolve) => {
    execFile(process.execPath, ['--import', path.join(ROOT, 'test', 'never-the-real-port.mjs'), path.join(ROOT, 'bin', 'cut0.mjs'), ...args, '--data', d.dataDir, '--keys', d.keyDir], { env: { HOME: path.join(dir, 'home'), TMPDIR: process.env.TMPDIR ?? '/tmp', PATH: process.env.PATH }, cwd: dir, maxBuffer: 1 << 26 }, (err, stdout, stderr) => resolve(stdout + stderr));
  });
  for (const args of [['status'], ['backup'], ['doctor', '--json', '--port', String(d.port)], ['doctor', '--port', String(d.port)], ['passkeys', 'verify'], ['read', 'cut0://projects', '--lead']]) {
    const out = await cut0(args);
    assert.ok(out.length > 10 && !tells(out), args.join(' '));
  }
});

test('a text with a key in it is kept by the hash of the text without it, the same on both sides of a call', async () => {
  const { measure } = await import('../src/redact.mjs');
  const { agrees } = await import('../src/claude-code/link.mjs');
  const { outputOf } = await import('../src/claude-code/transcript.mjs');
  for (const t of [d.leadToken, `x ${d.leadToken}`]) {
    assert.notEqual(measure(t).sha256, sha(t).toString('hex'));
    assert.notEqual(outputOf(t).sha256, sha(t).toString('hex'));
    assert.ok(agrees(d.store.activity.unsecret(t), measure(t)));
  }
  assert.equal(measure('plain words').sha256, sha('plain words').toString('hex'));
});
