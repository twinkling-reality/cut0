// Each test here makes an attack on the daemon and checks that it is refused.
// T1 to T15 name the attacks.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { tmpDir, makeMedia, startTestDaemon, request, board, forged, boardGet, ownerPost, tool, mint, bearer, waitFor, ROOT } from './helpers.mjs';

let d;
let dir;
let folder;
let media;
let tokA;
let tokB;
const made = { how: 'script', basis: 'judged', rough: true, silent: false, unseen: 'a test pattern' };
const CSP = "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; require-trusted-types-for 'script'";

before(async () => {
  dir = tmpDir('security');
  folder = path.join(dir, 'footage');
  media = await makeMedia(folder, ['clip30.mp4', 'held.mp4', 'still.jpg']);
  d = await startTestDaemon('security', { dataDir: path.join(dir, 'data'), footage: [folder] });
  tokA = await mint(d, 'lane-a');
  tokB = await mint(d, 'lane-b');
  const r = await tool(d, d.leadToken, 'ingest', { project: 'demo', folder });
  assert.equal(r.status, 200, r.text);
  await waitFor(() => { const j = d.store.jobSummary('demo'); return j.total > 1 && j.idle; }, { timeoutMs: 120000 });
});
after(async () => { await d?.stop(); });

const post = (token, body) => tool(d, token, 'board_post', { project: 'demo', kind: 'preview', title: 'look', made, media: [{ path: media['clip30.mp4'] }], ...body });
const settled = (id) => waitFor(() => { const m = d.store.getPost(id).media[0]; return m.status !== 'pending' && m.poster_status !== 'pending' ? m : null; });

test('T1: every response sends CSP, frame-ancestors none, X-Frame-Options DENY, no referrer, same-origin resources', async () => {
  const id = (await post(tokA, { media: [{ path: media['clip30.mp4'] }], key: 't1' })).json.id;
  await settled(id);
  const responses = [
    await boardGet(d, '/'),
    await boardGet(d, `/media/post/${id}/0`, { range: 'bytes=0-1' }),
    await boardGet(d, '/api/board/state'),
    await request(`${d.api}/api/tools/find`, { method: 'POST', body: {} }),
    await request(`${d.api}/mcp`, { method: 'POST', body: {}, headers: bearer(tokA) }),
  ];
  for (const r of responses) {
    assert.equal(r.headers['content-security-policy'], CSP);
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
  }
});

test('T12: agent-written text never becomes markup: the page holds no data and the board\'s scripts set text only', async () => {
  const probeTitle = '<b data-probe>bold</b><img src=x onerror=alert(1)>';
  await tool(d, d.leadToken, 'ingest', { project: 'probe-project', folder, title: probeTitle });
  await tool(d, tokA, 'board_post', { project: 'demo', kind: 'decision', title: probeTitle, made: { how: 'written', basis: 'judged' }, key: 't12',
    detail: { type: 'taste', question: 'which?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }], answer: 'pick' } });
  const page = (await boardGet(d, '/')).text;
  assert.ok(!page.includes('data-probe'), 'the page carries no agent text');
  const dir = path.join(ROOT, 'src', 'board');
  const scripts = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  assert.ok(scripts.some((s) => /textContent/.test(s)));
  for (const script of scripts) assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/.test(script), 'no HTML parsing in the board\'s scripts');
  const state = await boardGet(d, '/api/board/state');
  assert.match(state.headers['content-type'], /^application\/json/);
  assert.ok(state.json.queue.some((p) => p.title === probeTitle), 'kept verbatim as data');
});

test('T2, T13: no token, no access: 401 with a fix line', async () => {
  for (const [p, body] of [['/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }], ['/api/tools/find', { text: 'x' }], ['/api/tools/board_post', {}]]) {
    const r = await request(`${d.api}${p}`, { method: 'POST', body });
    assert.equal(r.status, 401, p);
    assert.match(r.headers['www-authenticate'], /^Bearer/);
    assert.match(r.json.line, /lane token/);
  }
  const bad = await request(`${d.api}/api/tools/find`, { method: 'POST', body: { text: 'x' }, headers: bearer('cut0_not-a-real-token') });
  assert.equal(bad.status, 401);
  const r = await request(`${d.api}/api/read?uri=cut0://projects`);
  assert.equal(r.status, 401);
});

test('T7, T8: the lane comes from the token; naming another lane is refused', async () => {
  const r = await post(tokA, { lane: 'lane-b', key: 't7' });
  assert.equal(r.status, 403);
  assert.match(r.json.line, /lane-a/);
  const c = await tool(d, tokA, 'lane_checkpoint', { lane: 'lane-b', done: 'x' });
  assert.equal(c.status, 403);
  const ok = await post(tokB, { key: 't7-own' });
  assert.equal(ok.status, 201);
  assert.equal(d.store.getPost(ok.json.id).lane, 'lane-b');
  // A token is not a lane's to share: lane B cannot supersede lane A's post.
  const a = await post(tokA, { key: 't7-a' });
  const sup = await post(tokB, { key: 't7-sup', supersedes: a.json.id });
  assert.equal(sup.status, 403);
});

test('T6: relaying the owner\'s words needs the relay scope: a lane token gets 403, the lead\'s 201', async () => {
  const dec = await tool(d, tokA, 'board_post', { project: 'demo', kind: 'decision', title: 'relay me', made: { how: 'written', basis: 'judged' }, key: 't6',
    detail: { type: 'taste', question: 'which?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }], answer: 'pick' } });
  const words = { post: dec.json.id, option: 'B', text: 'B, the slower one', chat_time: '2026-01-31T16:00:00Z' };
  const lane = await tool(d, tokA, 'relay', words);
  assert.equal(lane.status, 403);
  assert.match(lane.json.line, /relay/);
  const lead = await tool(d, d.leadToken, 'relay', words);
  assert.equal(lead.status, 201, lead.text);
  const a = d.store.getPost(dec.json.id).answers[0];
  assert.deepEqual([a.author, a.option, a.text, a.relayed_by], ['relayed', 'B', 'B, the slower one', 'lead']);
  // Minting tokens is the lead's alone.
  const m = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'lane-c' }, headers: bearer(tokA) });
  assert.equal(m.status, 403);
});

test('T10: a file swapped for a link after it was checked is not served', async () => {
  const src = path.join(folder, 'swap.mp4');
  fs.copyFileSync(media['held.mp4'], src);
  const id = (await post(tokA, { media: [{ path: src }], key: 't10' })).json.id;
  await settled(id);
  assert.equal((await boardGet(d, `/media/post/${id}/0`, { range: 'bytes=0-1' })).status, 206);
  const outside = path.join(dir, 'outside.mp4');
  fs.copyFileSync(media['clip30.mp4'], outside);
  fs.rmSync(src);
  fs.symlinkSync(outside, src);
  const r = await boardGet(d, `/media/post/${id}/0`, { range: 'bytes=0-1' });
  assert.ok([403, 404].includes(r.status), String(r.status));
});

test('T11: an HLS playlist is refused at post time, with a fix', async () => {
  const list = path.join(folder, 'list.m3u8');
  fs.writeFileSync(list, `#EXTM3U\n#EXTINF:4,\n${media['clip30.mp4']}\n#EXT-X-ENDLIST\n`);
  const r = await post(tokA, { media: [{ path: list }], key: 't11' });
  assert.equal(r.status, 422);
  assert.match(r.json.line, /video, still or sound file/i);
  assert.ok(!r.text.includes(folder), 'the refusal does not echo the folder path');
});

test('T9: a hold stays on the file: posting the same file again, or a copy, without the hold is still refused', async () => {
  const first = await post(tokA, { media: [{ path: media['still.jpg'], hold: true }], key: 't9-held' });
  assert.equal(first.status, 201, first.text);
  assert.equal((await boardGet(d, `/media/post/${first.json.id}/0`)).status, 403);
  const again = await post(tokB, { media: [{ path: media['still.jpg'] }], key: 't9-again' });
  assert.equal((await boardGet(d, `/media/post/${again.json.id}/0`)).status, 403);
  assert.equal((await boardGet(d, `/media/post/${again.json.id}/0/poster`)).status, 403);
  const copy = path.join(folder, 'copy-of-still.jpg');
  fs.copyFileSync(media['still.jpg'], copy);
  const viaCopy = await post(tokB, { media: [{ path: copy }], key: 't9-copy' });
  assert.equal(viaCopy.status, 201);
  assert.equal((await boardGet(d, `/media/post/${viaCopy.json.id}/0`)).status, 403);
  // The asset route is held too.
  const asset = d.store.getPost(first.json.id).media[0].asset;
  assert.equal((await boardGet(d, `/media/asset/${asset}/file`)).status, 403);
});

test('T13b: a body over 1 MB gets 413 before the rest is read', async () => {
  const declared = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: d.port, path: '/mcp', method: 'POST', headers: { ...bearer(tokA), 'content-type': 'application/json', 'content-length': String(12 * 1024 * 1024) } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.write(Buffer.alloc(64 * 1024, 32)); // only 64 KB of the 12 MB it says it sends
  });
  assert.equal(declared, 413);
  // Without a length: a raw socket streams 12 MB in chunks and reads whatever the daemon answers.
  const streamed = await new Promise((resolve) => {
    let sent = 0;
    let reply = '';
    let done = false;
    const finish = () => { if (!done) { done = true; sock.destroy(); resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(reply)?.[1] ?? 0), sent }); } };
    const sock = net.connect(d.port, '127.0.0.1', () => {
      sock.write(`POST /api/tools/find HTTP/1.1\r\nHost: 127.0.0.1:${d.port}\r\nAuthorization: Bearer ${tokA}\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n`);
      const chunk = Buffer.alloc(256 * 1024, 32);
      const frame = Buffer.concat([Buffer.from(`${chunk.length.toString(16)}\r\n`), chunk, Buffer.from('\r\n')]);
      const pump = () => { while (!done && sent < 12 * 1024 * 1024) { sent += chunk.length; if (!sock.write(frame)) { sock.once('drain', pump); return; } } };
      pump();
    });
    sock.on('data', (b) => { reply += b.toString('latin1'); if (/\r\n\r\n/.test(reply)) finish(); });
    sock.on('error', finish);
    sock.on('close', finish);
  });
  assert.equal(streamed.status, 413);
  assert.ok(streamed.sent < 12 * 1024 * 1024, `the daemon answered after ${streamed.sent} bytes`);
});

test('T15: the data folder is 700 and its files 600', async () => {
  const mode = (p) => fs.statSync(p).mode & 0o777;
  assert.equal(mode(d.dataDir), 0o700);
  for (const f of ['cut0.db', 'lead.token']) assert.equal(mode(path.join(d.dataDir, f)), 0o600, f);
  for (const sub of ['proxies', 'posters', 'work']) if (fs.existsSync(path.join(d.dataDir, sub))) assert.equal(mode(path.join(d.dataDir, sub)), 0o700, sub);
  for (const f of fs.readdirSync(path.join(d.dataDir, 'posters'))) assert.equal(mode(path.join(d.dataDir, 'posters', f)), 0o600, f);
  assert.equal(process.umask() & 0o077, 0o077);
});

test('T4: only our own loopback names; T3: foreign or null origins are refused', async () => {
  const raw = (p, headers, method = 'GET', body) => request(`http://127.0.0.1:${d.port}${p}`, { method, headers, body });
  for (const host of [`evil.example:${d.port}`, '127.0.0.1.evil.example', `localhost.evil.example:${d.port}`]) {
    for (const p of ['/', '/api/board/state', '/media/asset/a0000000000000000/file', '/mcp']) assert.equal((await raw(p, { ...board(d), host })).status, 403, `${host} ${p}`);
  }
  for (const origin of ['https://evil.example', 'null', `http://127.0.0.1:${d.port}`, `http://localhost:${d.port + 1}`]) {
    assert.equal((await raw('/api/owner/words', { ...board(d), origin }, 'POST', { project: 'demo', text: 'x' })).status, 403, origin);
    assert.equal((await raw('/api/tools/find', { ...bearer(tokA), origin }, 'POST', { text: 'x' })).status, 403, origin);
  }
});

test('the media server and the board reads answer only the board page, never an agent with a token', async () => {
  const id = (await post(tokA, { media: [{ path: media['clip30.mp4'] }], key: 't1' })).json.id;
  const url = `http://127.0.0.1:${d.port}/media/post/${id}/0`;
  assert.equal((await request(url, { headers: { ...bearer(tokA), host: `127.0.0.1:${d.port}` } })).status, 403);
  assert.equal((await request(url, { headers: { ...board(d), 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await request(url, { headers: { ...board(d), host: `127.0.0.1:${d.port}` } })).status, 403, 'the board is http://localhost, not 127.0.0.1');
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/state`, { headers: bearer(tokA) })).status, 403);
  const page = await request(`http://127.0.0.1:${d.port}/`, { headers: { host: `127.0.0.1:${d.port}` } });
  assert.equal(page.status, 302);
  assert.equal(page.headers.location, `http://localhost:${d.port}/`);
});

test('owner routes: board page only; without browser fetch metadata, refused; T3 forged metadata without the session gets 401', async () => {
  const [c] = (await tool(d, tokA, 'propose', { project: 'demo', claims: [{ subject: 'project', predicate: 'mood', value: 'calm' }] })).json.ids;
  const begin = `http://127.0.0.1:${d.port}/api/owner/begin`;
  const body = { ops: [{ op: 'verdict', target: c, verdict: 'accept' }] };
  const noMeta = await request(begin, { method: 'POST', body, headers: { host: `localhost:${d.port}`, origin: d.origin, 'x-cut0-session': d.ownerSession } });
  assert.equal(noMeta.status, 403);
  const agent = await request(begin, { method: 'POST', body, headers: bearer(tokA) });
  assert.equal(agent.status, 403);
  // A local script that forges the browser's headers, without the session the board page holds.
  const fake = await request(begin, { method: 'POST', body, headers: forged(d) });
  assert.equal(fake.status, 401);
  assert.equal(d.store.getClaim(c).status, 'proposed');
  const ok = await ownerPost(d, 'verdict', { target: c, verdict: 'accept' });
  assert.equal(ok.status, 201, ok.text);
  const item = d.store.inbox('lane-a', 0).items.find((i) => i.type === 'verdict' && i.claim === c);
  assert.equal(item.proof, 'session');
  const plain = await ownerPost(d, 'words', { project: 'demo', text: 'x' }, { 'content-type': 'text/plain' });
  assert.equal(plain.status, 415);
});

test('deeply nested JSON bodies (2000 and 9000 deep) return 400 instead of 500 across HTTP and MCP', async () => {
  const nested = (depth) => `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`;
  for (const depth of [2000, 9000]) {
    const raw = Buffer.from(nested(depth));
    const toolRes = await request(`${d.api}/api/tools/find`, {
      method: 'POST', raw, headers: { ...bearer(tokA), 'content-type': 'application/json' },
    });
    assert.equal(toolRes.status, 400, `tool depth ${depth}: ${toolRes.status} ${toolRes.text}`);
    assert.equal(toolRes.json.problems[0].field, 'body');

    const ownerRes = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, {
      method: 'POST', raw, headers: { ...board(d), 'content-type': 'application/json' },
    });
    assert.equal(ownerRes.status, 400, `owner depth ${depth}: ${ownerRes.status} ${ownerRes.text}`);

    const mcpRes = await request(`${d.api}/mcp`, {
      method: 'POST', raw, headers: { ...bearer(tokA), 'content-type': 'application/json' },
    });
    assert.equal(mcpRes.status, 400, `mcp depth ${depth}: ${mcpRes.status} ${mcpRes.text}`);
    assert.equal(mcpRes.json.error?.code, -32700);
  }
  // Direct door.guard on a 2000-deep object also stays stack-safe.
  let deepObj = { leaf: media['clip30.mp4'] };
  for (let i = 0; i < 2000; i++) deepObj = { n: deepObj };
  const guarded = d.door.guard(deepObj);
  let cur = guarded;
  for (let i = 0; i < 2000; i++) cur = cur.n;
  assert.equal(cur.leaf, '[withheld: path]');
});
