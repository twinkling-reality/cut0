// Importing an earlier board: read with GET only from a local origin; decisions with their options
// and versions, answers and comments as relayed precedents in the owner's words, media as assets by
// reference with cut0's content ids; held media never fetched; everything from the board class P;
// a second run writes nothing. The board here is a fake one serving synthetic media.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { tmpDir, makeMedia, startTestDaemon, request, ownerPost, tool, mint, bearer, ROOT } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { boardOrigin, fetchPosts, MAX_POSTS } from '../src/board-import.mjs';

let d;
let board;
let origin;
let lane;
let media;
const seen = [];
let redirect = false;

const posts = () => [
  { id: 'p1', time: '2026-01-01T10:00:00.000Z', kind: 'preview', lane: 'film', key: 'open-preview', title: 'Opening preview', body: '', media: [{ n: 0, label: 'v1', url: '/media/p1/0', type: 'video', duration: 4, width: 320, height: 180, fps: 30, status: 'ready' }], detail: {}, where: { section: 'Intro: the opening' }, answers: [], comments: [] },
  {
    id: 'p2', time: '2026-01-01T10:01:00.000Z', kind: 'decision', lane: 'film', key: 'Open-BG_1', title: 'Opening background', body: 'Lane notes: Sam liked the still.',
    media: [{ n: 0, label: 'A', url: '/media/p2/0', type: 'image', width: 640, height: 360, status: 'ready' }, { n: 1, label: 'B', url: '/media/p2/1', type: 'video', duration: 2, status: 'ready' }],
    detail: { type: 'taste', answer: 'pick', question: 'Which background opens the film?', recommend: 'A', options: [{ id: 'A', label: 'the still', media: [0], evidence: 'calmer' }, { id: 'B', label: 'the late clip', media: [1] }] },
    where: { section: 'Intro: the opening', film_t: 0, film_t_end: 4 }, supersedes: null,
    answers: [{ id: 7, time: '2026-01-01T10:05:00.000Z', author: 'owner-replay', text: 'the still, keep it slow', source: 'notes/film/story.md:12, 1 Jan 10:00', said_at: '2026-01-01T15:00:00Z' }], comments: [],
  },
  {
    id: 'p3', time: '2026-01-01T10:10:00.000Z', kind: 'decision', lane: 'film', key: 'open-bg-v2', title: 'Opening background, again', body: '', media: [],
    detail: { type: 'taste', answer: 'yes-no', question: 'Keep the still?' }, where: { section: 'Intro: the opening' }, supersedes: 'p2',
    answers: [{ id: 8, time: '2026-01-01T10:12:00.000Z', author: 'relayed', words: 'yes keep it', chat_time: '1 Jan before 11:00', by: 'the lead' }], comments: [],
  },
  {
    id: 'p4', time: '2026-01-01T10:20:00.000Z', kind: 'comparison', lane: 'film', key: 'cmp', title: 'v1 against held', body: '',
    media: [{ n: 0, label: 'v1', url: '/media/p4/0', type: 'video', duration: 4, status: 'ready' }, { n: 1, label: 'private', url: '/media/p4/1', type: 'video', status: 'held', hold: true }],
    detail: { items: [{ media: 0, label: 'v1' }, { media: 1, label: 'private' }] }, where: { section: 'Intro: the opening' },
    answers: [], comments: [{ id: 9, author: 'owner-replay', media: 0, t: 1, t_end: 2, text: 'a stutter here', source: 'notes/film/story.md:20', said_at: '2026-01-01T15:30:00Z' }],
  },
  { id: 'p5', time: '2026-01-01T10:30:00.000Z', kind: 'document', lane: 'film', key: 'doc', title: 'Notes', body: 'a document', media: [], detail: {}, answers: [], comments: [] },
];

before(async () => {
  const dir = tmpDir('board-import');
  media = await makeMedia(path.join(dir, 'board-media'), ['clip30.mp4', 'still.jpg', 'late.mp4', 'held.mp4']);
  const files = { '/media/p1/0': media['clip30.mp4'], '/media/p2/0': media['still.jpg'], '/media/p2/1': media['late.mp4'], '/media/p4/0': media['clip30.mp4'], '/media/p4/1': media['held.mp4'] };
  board = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url });
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    if (redirect && req.url === '/api/posts') { res.writeHead(302, { location: 'http://127.0.0.1:9/api/posts' }); return res.end(); }
    if (req.url === '/api/posts') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ items: posts() })); }
    const f = files[req.url];
    if (!f) { res.writeHead(404); return res.end(); }
    const bytes = fs.readFileSync(f);
    // One answer comes without its size, in pieces.
    if (req.url === '/media/p2/1') {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      for (let i = 0; i < bytes.length; i += 1000) res.write(bytes.subarray(i, i + 1000));
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': bytes.length });
    return res.end(bytes);
  });
  await new Promise((r) => board.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${board.address().port}`;
  d = await startTestDaemon('board-import', { seed: false });
  lane = await mint(d, 'lane-reader');
});
after(async () => { await d?.stop(); board?.close(); });

const importIt = (token, body) => request(`${d.api}/api/import/board`, { method: 'POST', body, headers: bearer(token) });

test('only the lead imports, and only from a board on this Mac', async () => {
  assert.equal((await importIt(lane, { project: 'film', from: origin })).status, 403);
  for (const from of ['http://example.com:4747', 'https://127.0.0.1:4747', `${origin}/api`, 'http://user:pw@127.0.0.1:4747', 'file:///tmp']) {
    assert.throws(() => boardOrigin(from), /from is the board/, from);
  }
  assert.equal((await importIt(d.leadToken, { project: 'film', from: 'http://example.com' })).status, 422);
});

test('decisions, answers, comments and media come in; held media is never fetched; only GET is sent', async () => {
  const r = await importIt(d.leadToken, { project: 'film', from: origin });
  assert.equal(r.status, 201, r.text);
  const out = r.json;
  assert.deepEqual(out.decisions, { added: 2, known: 0, skipped: 0 });
  assert.deepEqual(out.precedents, { added: 3, known: 0, skipped: 0 });
  assert.deepEqual(out.assets, { added: 3, known: 1, held: 1, failed: 0 }, JSON.stringify(out.problems));
  assert.deepEqual(out.other, { preview: 1, comparison: 1, document: 1 });
  assert.ok(seen.every((s) => s.method === 'GET'));
  assert.ok(!seen.some((s) => s.url === '/media/p4/1'), 'the held media was not read');

  // Assets by reference: cut0's own content ids; the board's address is class N.
  const clip = (await contentId(media['clip30.mp4'])).id;
  const still = (await contentId(media['still.jpg'])).id;
  const late = (await contentId(media['late.mp4'])).id;
  assert.deepEqual(d.store.listAssets('film').map((a) => a.id).sort(), [clip, still, late].sort());
  assert.deepEqual(d.store.assetPaths(still, 'film'), [{ project: 'film', path: `${origin}/media/p2/0`, reference: true }]);
  assert.equal(d.store.getAsset(still).source, 'board');

  // Decisions: versions chain by the first post's choice; options point at the assets.
  const first = d.store.db.prepare("SELECT * FROM decisions WHERE src = 'board:p2'").get();
  const second = d.store.db.prepare("SELECT * FROM decisions WHERE src = 'board:p3'").get();
  assert.equal(first.choice, 'board.p2.open-bg_1');
  assert.equal(second.choice, first.choice);
  assert.equal(first.superseded_by, second.id);
  assert.equal(first.class, 'P');
  const data = JSON.parse(first.data);
  assert.deepEqual(data.options.map((o) => [o.id, o.media, o.recommended ?? false]), [['A', [`cut0://asset/${still}`], true], ['B', [`cut0://asset/${late}`], false]]);
  assert.equal(data.context, 'Lane notes: Sam liked the still.');
  assert.deepEqual(JSON.parse(second.data).options.map((o) => o.id), ['yes', 'no']);

  // Answers and comments: relayed, the owner's words verbatim, the file without its line number.
  const ts = d.store.db.prepare("SELECT * FROM precedents WHERE project = 'film' ORDER BY event").all();
  assert.deepEqual(ts.map((t) => [t.src, t.author, t.kind, t.scope, t.class, t.decision]), [
    ['board:p2/a7', 'relayed', 'note', 'item', 'P', first.id],
    ['board:p3/a8', 'relayed', 'note', 'item', 'P', second.id],
    ['board:p4/c9', 'relayed', 'note', 'item', 'P', null],
  ]);
  const [a7, a8, c9] = ts.map((t) => JSON.parse(t.data));
  assert.deepEqual([a7.text, a7.words_kind, a7.source, a7.said_at, a7.relayed_by], ['the still, keep it slow', 'verbatim', [{ file: 'notes/film/story.md', quote: 'the still, keep it slow' }], '2026-01-01T15:00:00Z', 'lead']);
  assert.equal(a8.context, 'said 1 Jan before 11:00');
  assert.match(a8.origin, /relayed by the lead/);
  assert.equal(c9.context, `on "v1" at 1 to 2 s, cut0://range/${clip}/1-2`);
});

test('agents see none of it until the owner shares private records, and never the board\'s addresses', async () => {
  const find = async (type) => (await tool(d, lane, 'find', { project: 'film', type })).json;
  assert.equal((await find('decision')).count, 0);
  assert.equal((await find('precedent')).count, 0);
  assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'share.private', value: true })).status, 201);
  assert.equal((await find('decision')).count, 1, 'the live version');
  assert.equal((await find('precedent')).count, 3);
  const assets = await find('asset');
  assert.equal(assets.count, 3);
  assert.ok(!JSON.stringify(assets).includes('/media/p'), 'no board address reaches an agent');
  assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'share.private', value: false })).status, 201);
});

test('a second run, from the command line, writes nothing new', async () => {
  const before = d.store.db.prepare('SELECT max(id) AS id FROM events').get().id;
  const cli = await new Promise((resolve) => execFile(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), 'import-board', '--project', 'film', '--from', origin, '--data', d.dataDir],
    { env: { PATH: process.env.PATH, CUT0_API: d.api } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr })));
  assert.equal(cli.code, 0, cli.stderr);
  assert.match(cli.stdout, /0 decisions \(2 already here\), 0 answers and comments as precedents \(3 already here\)/);
  assert.equal(d.store.db.prepare('SELECT max(id) AS id FROM events').get().id, before);
  // A board that answers with a redirect is not followed.
  redirect = true;
  const moved = await importIt(d.leadToken, { project: 'film', from: origin });
  redirect = false;
  assert.equal(moved.status, 502);
  assert.match(moved.json.problems[0].fix, /did not give its posts/);
});

test('the content id from a stream equals the one from the file, at every size the sampling treats apart', async () => {
  const { contentIdOfStream } = await import('../src/media.mjs');
  const crypto = await import('node:crypto');
  const dir = tmpDir('stream-id');
  const MiB = 1024 * 1024;
  for (const size of [0, 1, 4 * MiB, 4 * MiB + 1, 9 * MiB + 7]) {
    const bytes = crypto.randomBytes(size);
    const file = path.join(dir, `b${size}`);
    fs.writeFileSync(file, bytes);
    async function* pieces() { for (let i = 0; i < size; i += 777777) yield new Uint8Array(bytes.subarray(i, i + 777777)); }
    assert.equal((await contentIdOfStream(size, pieces())).id, (await contentId(file)).id, `size ${size}`);
  }
  await assert.rejects(contentIdOfStream(5, [Buffer.alloc(4)]), /4 bytes arrived of the 5 expected/);
});

test('fetchPosts streams and aborts immediately once the body exceeds the byte cap', async () => {
  assert.equal(MAX_POSTS, 64 * 1024 * 1024);
  const chunk = Buffer.alloc(16 * 1024, 0x20);
  const totalChunks = 6400; // 100 MiB if read to completion
  let sentBytes = 0;
  let closedEarly = false;
  let onClosed = null;
  let sendHeaderLen = false;
  const bigServer = http.createServer((req, res) => {
    if (sendHeaderLen) {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': String(100 * 1024 * 1024) });
      res.write(chunk);
      return;
    }
    sentBytes = 0;
    closedEarly = false;
    res.writeHead(200, { 'content-type': 'application/json' });
    let i = 0;
    res.on('close', () => { if (i < totalChunks) closedEarly = true; onClosed?.(); });
    const pump = () => {
      while (i < totalChunks && !res.destroyed && !res.writableEnded) {
        i++;
        sentBytes += chunk.length;
        if (!res.write(chunk)) { res.once('drain', pump); return; }
      }
      if (!res.destroyed && !res.writableEnded) res.end();
    };
    pump();
  });
  await new Promise((r) => bigServer.listen(0, '127.0.0.1', r));
  const bigOrigin = boardOrigin(`http://127.0.0.1:${bigServer.address().port}`);
  try {
    const closed = new Promise((r) => { onClosed = r; });
    const t0 = performance.now();
    await assert.rejects(fetchPosts(bigOrigin, { maxBytes: 64 * 1024 }), /too large/);
    const dt = performance.now() - t0;
    await closed;
    assert.ok(dt < 2000, `expected immediate abort, took ${dt.toFixed(0)} ms`);
    assert.ok(sentBytes < 16 * 1024 * 1024, `server should not stream full 100 MiB, sent ${(sentBytes / 1048576).toFixed(1)} MiB`);
    assert.equal(closedEarly, true, 'response stream aborted early');

    // Oversized Content-Length header is refused immediately too
    sendHeaderLen = true;
    await assert.rejects(fetchPosts(bigOrigin, { maxBytes: 64 * 1024 }), /too large/);
  } finally {
    bigServer.closeAllConnections?.();
    await new Promise((r) => bigServer.close(r));
  }
});
