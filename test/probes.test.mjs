// Probes of the daemon's security and correctness. Each test tries one attack or edge case and
// checks that it is refused or handled. Synthetic media only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, makeMedia, startTestDaemon, request, board, forged, boardGet, ownerPost, tool, mint, bearer, waitFor, ROOT } from './helpers.mjs';
import { contentId, selfContained, checkInput } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { listMedia } from '../src/ingest.mjs';
import { buildFcpxml } from '../src/fcpxml.mjs';
// What a text finds in a film: the shots, and the records beside them that have all of its words.
const both = (r) => [...r.items, ...(r.records ?? [])];

let d;
let dir;
let folder;
let media;
let laneA;
let laneB;
const made = { how: 'script', basis: 'judged', rough: true, silent: false, unseen: 'a test pattern' };
const written = { how: 'written', basis: 'judged' };
const idle = (project) => waitFor(() => { const j = d.store.jobSummary(project); return j.total > 1 && j.idle; }, { timeoutMs: 180000 });
const idOf = async (file) => (await contentId(file)).id;
const readUri = (token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });

before(async () => {
  dir = tmpDir('probes');
  folder = path.join(dir, 'footage');
  media = await makeMedia(folder, ['clip30.mp4', 'held.mp4', 'tone.wav', 'clip25.mov', 'still.jpg']);
  d = await startTestDaemon('probes', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [folder] });
  laneA = await mint(d, 'lane-a');
  laneB = await mint(d, 'lane-b');
  const r = await tool(d, d.leadToken, 'ingest', { project: 'demo', folder, title: 'Probe footage secret-title' });
  assert.equal(r.status, 200, r.text);
  await idle('demo');
});
after(async () => { await d?.stop(); });

// ---------- 1 and 2: the owner's session ----------

test('1: owner routes need the session the board got from a one-time code; owner events record proof "session"', async () => {
  const c = (await tool(d, laneA, 'propose', { project: 'demo', claims: [{ subject: 'project', predicate: 'mood', value: 'calm' }] })).json.ids[0];
  const fake = await request(`http://127.0.0.1:${d.port}/api/owner/verdict`, { method: 'POST', body: { target: c, verdict: 'accept' }, headers: forged(d) });
  assert.equal(fake.status, 401, fake.text);
  assert.equal(d.store.getClaim(c).status, 'proposed');
  const wrong = await request(`http://127.0.0.1:${d.port}/api/owner/verdict`, { method: 'POST', body: { target: c, verdict: 'accept' }, headers: { ...forged(d), 'x-cut0-session': 'x'.repeat(43) } });
  assert.equal(wrong.status, 401);
  // The printed URL's code gives the session to the first page that asks, once.
  const code = new URLSearchParams(new URL(d.bootstrap).hash.slice(1)).get('code');
  assert.ok(code && code.length >= 20);
  const first = await request(`http://127.0.0.1:${d.port}/api/session`, { method: 'POST', body: { code }, headers: forged(d) });
  assert.equal(first.status, 200, first.text);
  // The session is in the cookie, which no page script can read, and in no reply's body.
  assert.ok(!first.text.includes(d.ownerSession));
  assert.match(String(first.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
  const again = await request(`http://127.0.0.1:${d.port}/api/session`, { method: 'POST', body: { code }, headers: forged(d) });
  assert.equal(again.status, 403);
  // The secret lives outside the data folder, mode 600.
  const file = path.join(d.keyDir, 'session');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!d.keyDir.startsWith(d.dataDir));
  const ok = await ownerPost(d, 'verdict', { target: c, verdict: 'accept' });
  assert.equal(ok.status, 201, ok.text);
  const item = d.store.inbox('lane-a', 0).items.find((i) => i.claim === c);
  assert.equal(item.proof, 'session');
});

test('2: board reads and media need the session or a URL it signed; the page lists nothing without it', async () => {
  const id = await idOf(media['clip30.mp4']);
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/state?project=demo`, { headers: forged(d) })).status, 401);
  assert.equal((await request(`http://127.0.0.1:${d.port}/media/asset/${id}/file`, { headers: { ...forged(d), range: 'bytes=0-1' } })).status, 401);
  assert.ok(!(await request(`http://127.0.0.1:${d.port}/`, { headers: forged(d) })).text.includes('secret-title'));
  const state = await boardGet(d, '/api/board/state?project=demo');
  assert.equal(state.status, 200);
  const card = state.json.assets.find((a) => a.id === id);
  assert.match(card.url, /sig=/);
  // A <video> element sends no custom header: the signed URL is enough, and only it.
  assert.equal((await request(`http://127.0.0.1:${d.port}${card.url}`, { headers: { ...forged(d), range: 'bytes=0-1' } })).status, 206);
  const bad = card.url.replace(/sig=([^&]+)/, (m, s) => `sig=${s.slice(0, -1)}${s.endsWith('A') ? 'B' : 'A'}`);
  assert.equal((await request(`http://127.0.0.1:${d.port}${bad}`, { headers: { ...forged(d), range: 'bytes=0-1' } })).status, 401);
  const other = card.url.replace(id, await idOf(media['tone.wav']));
  assert.equal((await request(`http://127.0.0.1:${d.port}${other}`, { headers: { ...forged(d), range: 'bytes=0-1' } })).status, 401, 'a signature covers one path');
  // A signature covers an expiry an hour on: one without it, one past it, or one too far on is refused.
  const p = `/media/asset/${id}/file`;
  assert.match(card.url, new RegExp(`^${p}\\?exp=\\d+&sig=[\\w-]+$`));
  const hmac = (text) => crypto.createHmac('sha256', d.ownerSession).update(text).digest('base64url');
  const now = Math.floor(Date.now() / 1000);
  for (const [query, why] of [[`sig=${hmac(`media\n${p}`)}`, 'no expiry'], [`exp=${now - 60}&sig=${hmac(`media\n${p}\n${now - 60}`)}`, 'expired'], [`exp=${now + 3 * 3600}&sig=${hmac(`media\n${p}\n${now + 3 * 3600}`)}`, 'too far on']]) {
    assert.equal((await request(`http://127.0.0.1:${d.port}${p}?${query}`, { headers: { ...forged(d), range: 'bytes=0-1' } })).status, 401, why);
  }
});

// ---------- 3: holds cover derived data ----------

test('3a: a file held whole: no observations, moments, transcripts or claims about it reach an agent', async () => {
  const id = await idOf(media['clip25.mov']);
  const before = (await readUri(laneB, `cut0://asset/${id}`)).json;
  assert.ok(before.observations.length > 0);
  const loud = before.observations.find((o) => o.name === 'loudness.momentary');
  assert.equal((await ownerPost(d, 'hold', { asset: id, hold: true })).status, 201);
  const held = (await readUri(laneB, `cut0://asset/${id}`)).json;
  assert.equal(held.asset.media.status, 'held');
  assert.deepEqual([held.observations.length, held.moments.length, held.speech.length, held.claims.length], [0, 0, 0, 0]);
  const range = (await readUri(laneB, `cut0://range/${id}/0-1`)).json;
  assert.equal(range.loudness, null);
  assert.equal((await readUri(laneB, `cut0://observation/${loud.id}`)).status, 403);
  const hits = both((await tool(d, laneB, 'find', { project: 'demo', text: 'loudness' })).json);
  assert.ok(!hits.some((h) => JSON.stringify(h).includes(id)));
});

test('3b: a hold covers transcript lines made before it, whatever their class', async () => {
  const id = await idOf(media['held.mp4']);
  const run = d.store.startRun(extractorActor('speech', 'test', '1'), 'demo', { asset: id });
  d.store.observe(run, [{ name: 'speech.text', about: { asset: id, in: '1', out: '2' }, value: { text: 'zebra secret words' }, text: 'zebra secret words', class: 'P' }]);
  await ownerPost(d, 'setting', { project: 'demo', name: 'share.speech', value: true });
  assert.equal((await tool(d, laneB, 'find', { project: 'demo', text: 'zebra' })).json.records.length, 1);
  assert.equal((await ownerPost(d, 'hold', { asset: id, hold: [[0.5, 2.5]] })).status, 201);
  assert.equal(both((await tool(d, laneB, 'find', { project: 'demo', text: 'zebra' })).json).length, 0);
  const a = (await readUri(laneB, `cut0://asset/${id}`)).json;
  assert.ok(!JSON.stringify(a).includes('zebra'));
  const r = (await readUri(laneB, `cut0://range/${id}/0-3`)).json;
  assert.ok(!JSON.stringify(r).includes('zebra'));
  assert.ok(!(r.motion?.held_frames ?? []).some((f) => f.t >= 0.5 && f.t < 2.5), 'samples inside the held range are dropped');
  await ownerPost(d, 'setting', { project: 'demo', name: 'share.speech', value: false });
});

test('3c: no ingest of a folder that holds cut0\'s data or keys, and listing skips them', async () => {
  for (const f of [dir, path.dirname(dir)]) {
    const r = await tool(d, d.leadToken, 'ingest', { project: 'launder', folder: f });
    assert.equal(r.status, 422, r.text);
    assert.match(r.json.line, /data folder/);
  }
  const listed = await listMedia(dir, { skip: [d.dataDir, d.keyDir] });
  assert.ok(!listed.some((f) => f.startsWith(d.dataDir)));
});

test('3d: a hold follows the content id: the same bytes under another name and folder stay held and are not analysed', async () => {
  const id = await idOf(media['clip30.mp4']);
  assert.equal((await ownerPost(d, 'hold', { asset: id, hold: true })).status, 201);
  const other = path.join(dir, 'elsewhere');
  fs.mkdirSync(other);
  fs.copyFileSync(media['clip30.mp4'], path.join(other, 'renamed copy.mp4'));
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'other', folder: other })).status, 200);
  await waitFor(() => { const j = d.store.jobSummary('other'); return j.total >= 1 && j.idle; }, { timeoutMs: 60000 });
  const a = (await readUri(laneB, `cut0://asset/${id}`)).json;
  assert.equal(a.asset.media.status, 'held');
  assert.equal(d.store.listObservations({ project: 'other', asset: id }).length, 0, 'held files are not analysed');
  assert.equal((await ownerPost(d, 'release', { asset: id })).status, 201);
});

// ---------- 4, 5 ----------

test('4: claim.current shows only what the reader may see', async () => {
  const subject = `cut0://asset/${await idOf(media['tone.wav'])}`;
  await tool(d, laneA, 'propose', { project: 'demo', claims: [
    { subject, predicate: 'speech.quote', value: 'private words P', class: 'P' },
    { subject, predicate: 'person.name', value: 'never-leaves N', class: 'N' }] });
  const mine = (await tool(d, laneB, 'propose', { project: 'demo', claims: [{ subject, predicate: 'shot.type', value: 'wide' }] })).json.ids[0];
  const r = await readUri(laneB, `cut0://claim/${mine}`);
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes('private words P') && !r.text.includes('never-leaves N'), r.text);
  assert.ok(r.json.current['speech.quote'].withheld);
});

test('5: propose refuses by shape alone: a real and an invented file name get the same answer', async () => {
  const say = (v) => tool(d, laneB, 'propose', { project: 'demo', claims: [{ subject: 'project', predicate: 'note', value: v }] });
  const invented = await say('about Bob-birthday.mov');
  const real = await say(`about ${path.basename(media['clip30.mp4'])}`);
  assert.equal(invented.status, 422);
  assert.equal(real.status, 422);
  assert.equal(invented.json.line, real.json.line);
  assert.equal((await say('the story.role of the party scene')).status, 201);
  assert.equal((await say('see /Volumes/x/y')).status, 422);
});

// ---------- 6: the log is the authority ----------

test('6a: tokens and settings come from the log, never from rows written into the views', async () => {
  const raw = `cut0_${crypto.randomBytes(24).toString('base64url')}`;
  d.store.db.prepare("INSERT INTO tokens (hash, lane, scopes, budget, event, time, actor) VALUES (?, 'evil', ?, '{}', 1, 't', 'x')")
    .run(crypto.createHash('sha256').update(raw).digest('hex'), JSON.stringify(['read', 'propose', 'tokens', 'relay']));
  assert.equal((await tool(d, raw, 'find', { text: 'x' })).status, 401);
  const id = await idOf(media['tone.wav']);
  const run = d.store.startRun(extractorActor('speech', 'test', '1'), 'demo', { asset: id });
  d.store.observe(run, [{ name: 'speech.text', about: { asset: id, in: '1', out: '2' }, value: { text: 'quokka words' }, text: 'quokka words', class: 'P' }]);
  d.store.db.prepare("INSERT OR REPLACE INTO settings (project, name, value, event) VALUES ('demo', 'share.speech', 'true', 1)").run();
  assert.equal(both((await tool(d, laneB, 'find', { project: 'demo', text: 'quokka' })).json).length, 0);
});

async function smallDaemon(name) {
  const base = tmpDir(name);
  const opts = { dataDir: path.join(base, 'data'), keyDir: path.join(base, 'keys') };
  const x = await startTestDaemon(name, opts);
  const lane = await mint(x, 'lane-t');
  x.store.createProject(DAEMON, { id: 'p', title: 'P' });
  const id = (await tool(x, lane, 'propose', { project: 'p', claims: [{ subject: 'project', predicate: 'mood', value: 'calm' }] })).json.ids[0];
  assert.equal((await ownerPost(x, 'verdict', { target: id, verdict: 'accept' })).status, 201);
  for (let i = 0; i < 3; i++) await tool(x, lane, 'propose', { project: 'p', claims: [{ subject: 'project', predicate: `n${i}`, value: i }] });
  await x.stop();
  return { opts, claim: id, file: path.join(opts.dataDir, 'cut0.db') };
}
const COLS = ['id', 'time', 'schema', 'kind', 'project', 'actor', 'actor_type', 'actor_tool', 'actor_version', 'run', 'ref', 'about_asset', 'about_in', 'about_out', 'derived_from', 'class', 'payload'];
const plain = (prev, row) => crypto.createHash('sha256').update(`${prev}\n${JSON.stringify(COLS.map((k) => row[k] ?? null))}`).digest('hex');
const dropTriggers = (db) => { for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) db.exec(`DROP TRIGGER ${t.name}`); };

test('6b: a verdict rewritten with every hash recomputed, and the tail cut, stops the daemon at start', async () => {
  const s = await smallDaemon('rewrite');
  const db = new DatabaseSync(s.file);
  dropTriggers(db);
  const ev = db.prepare("SELECT * FROM events WHERE kind = 'verdict'").get();
  const p = JSON.parse(ev.payload);
  p.verdict = 'reject';
  db.prepare('UPDATE events SET payload = ? WHERE id = ?').run(JSON.stringify(p), ev.id);
  let prev = db.prepare('SELECT hash FROM events WHERE id = ?').get(ev.id - 1).hash;
  for (const row of db.prepare('SELECT * FROM events WHERE id >= ? ORDER BY id').all(ev.id)) {
    const h = plain(prev, row);
    db.prepare('UPDATE events SET prev = ?, hash = ? WHERE id = ?').run(prev, h, row.id);
    prev = h;
  }
  db.close();
  await assert.rejects(startTestDaemon('rewrite2', s.opts), /log/);
});

test('6c: cutting events off the end is caught by the head kept outside the data folder', async () => {
  const s = await smallDaemon('truncate');
  const db = new DatabaseSync(s.file);
  dropTriggers(db);
  const max = db.prepare('SELECT max(id) AS m FROM events').get().m;
  db.prepare('DELETE FROM events WHERE id > ?').run(max - 2);
  db.close();
  await assert.rejects(startTestDaemon('truncate2', s.opts), /head/);
});

test('6d: views are rebuilt from the log at every start', async () => {
  const s = await smallDaemon('views');
  const db = new DatabaseSync(s.file);
  db.prepare("UPDATE claims SET status = 'rejected' WHERE id = ?").run(s.claim);
  db.close();
  const x = await startTestDaemon('views2', s.opts);
  try {
    assert.equal(x.store.getClaim(s.claim).status, 'accepted');
    assert.ok(x.views.changed.includes('claims'));
  } finally { await x.stop(); }
});

// ---------- 7 ----------

test('7: a relayed answer waits for the owner to confirm; relayed words are labelled; "none" budgets are zero; a lane gets a new token once its old one is revoked', async () => {
  const dec = (await tool(d, laneA, 'board_post', { project: 'demo', kind: 'decision', title: 'Which opening?', made: written, key: 'r7',
    detail: { type: 'taste', question: 'Which opening?', options: [{ id: 'A', label: 'fast' }, { id: 'B', label: 'slow' }], answer: 'pick' } })).json.id;
  const rel = await tool(d, d.leadToken, 'relay', { post: dec, option: 'B', text: 'B', chat_time: '2026-01-31T10:00:00Z' });
  assert.equal(rel.status, 201);
  assert.equal(d.store.getPost(dec).status, 'relayed');
  const q = (await boardGet(d, '/api/board/state?project=demo')).json.queue;
  assert.ok(q.some((x) => x.id === dec), 'still in the owner\'s queue');
  assert.equal((await ownerPost(d, 'confirm', { post: dec, event: rel.json.id })).status, 201);
  assert.equal(d.store.getPost(dec).status, 'answered');
  assert.ok(!(await boardGet(d, '/api/board/state?project=demo')).json.queue.some((x) => x.id === dec));
  await tool(d, d.leadToken, 'relay', { project: 'demo', text: 'drop the drone shots' });
  const line = both((await tool(d, laneB, 'find', { project: 'demo', text: 'drone' })).json)[0].line;
  assert.match(line, /^relayed/);
  const none = (await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'budget-none', budget: { calls_per_minute: 'none' } }, headers: bearer(d.leadToken) })).json.token;
  assert.equal((await tool(d, none, 'find', { text: 'x' })).status, 429);
  const old = await mint(d, 'lane-c');
  assert.equal((await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'lane-c' }, headers: bearer(d.leadToken) })).status, 409, 'not while its token is live');
  await request(`${d.api}/api/tokens/revoke`, { method: 'POST', body: { lane: 'lane-c' }, headers: bearer(d.leadToken) });
  await mint(d, 'lane-c');
  assert.equal((await tool(d, old, 'find', { text: 'x' })).status, 401);
});

// ---------- 8: open, then check ----------

test('8: swapping a parent folder for a link while the board reads never serves a file from outside the roots', async (t) => {
  const race = path.join(folder, 'race');
  fs.mkdirSync(path.join(race, 'sub'), { recursive: true });
  fs.copyFileSync(media['clip30.mp4'], path.join(race, 'sub', 'clip.mp4'));
  const outside = path.join(dir, 'outside', 'real');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'clip.mp4'), `CANARY ${'x'.repeat(4096)}`);
  const post = await tool(d, laneA, 'board_post', { project: 'demo', kind: 'preview', title: 'race', key: 'race', made, media: [{ path: path.join(race, 'sub', 'clip.mp4') }] });
  assert.equal(post.status, 201, post.text);
  await waitFor(async () => (await boardGet(d, `/media/post/${post.json.id}/0`, { range: 'bytes=0-31' })).status === 206);
  const swapper = spawn(process.execPath, [path.join(ROOT, 'test', 'fixtures', 'swap.mjs'), path.join(race, 'sub'), outside, '2500'], { stdio: 'ignore' });
  const done = new Promise((r) => swapper.on('close', r));
  let canary = 0;
  let served = 0;
  let asked = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 2300) {
    const rs = await Promise.all(Array.from({ length: 8 }, () => boardGet(d, `/media/post/${post.json.id}/0`, { range: 'bytes=0-31' })));
    for (const r of rs) {
      asked++;
      if (r.status === 206) served++;
      if (r.body.toString('latin1').startsWith('CANARY')) canary++;
    }
  }
  await done;
  t.diagnostic(`${asked} requests: ${served} answered 206, ${canary} carried the file from outside`);
  assert.equal(canary, 0, `served from outside the roots ${canary} times`);
  assert.ok(served > 0);
});

// ---------- 9, 10 ----------

test('9: the owner holds from the board; a release by asset id clears every hold on that file', async () => {
  const file = media['still.jpg'];
  const id = await idOf(file);
  const p = await tool(d, laneA, 'board_post', { project: 'demo', kind: 'preview', title: 'held still', key: 'r9', made: { ...made, silent: true }, media: [{ path: file, hold: true }] });
  assert.equal(p.status, 201, p.text);
  assert.equal(d.store.holdOf(id, file), true);
  assert.equal((await ownerPost(d, 'release', { asset: id })).status, 201);
  assert.equal(d.store.holdOf(id, file), null);
  assert.equal((await ownerPost(d, 'hold', { asset: id, hold: true })).status, 201);
  assert.equal(d.store.holdOf(id, null), true);
  assert.equal((await ownerPost(d, 'release', { asset: id })).status, 201);
});

test('10: lanes cannot ingest; board_post answers alike for missing, folder, non-media and outside paths', async () => {
  assert.equal((await tool(d, laneA, 'ingest', { project: 'x', folder })).status, 403);
  const outside = path.join(dir, 'outside', 'tone-copy.wav');
  fs.copyFileSync(media['tone.wav'], outside);
  fs.writeFileSync(path.join(folder, 'notes.txt'), 'plain text');
  const answers = [];
  for (const p of [path.join(folder, 'nothing-here.mov'), path.join(folder, 'race'), path.join(folder, 'notes.txt'), outside]) {
    const r = await tool(d, laneA, 'board_post', { project: 'demo', kind: 'preview', title: 'probe', key: `r10-${answers.length}`, made, media: [{ path: p }] });
    answers.push(`${r.status} ${r.json.line}`);
  }
  assert.equal(new Set(answers).size, 1, answers.join('\n'));
  assert.match(answers[0], /^422/);
});

// ---------- 11: content id collisions ----------

test('11: two files with one content id but different bytes become two assets', async () => {
  const pair = path.join(dir, 'pair');
  fs.mkdirSync(pair);
  // Over 4 MiB, so the id samples the bytes; B differs from A only between two samples.
  const { execFileSync } = await import('node:child_process');
  execFileSync('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'aevalsrc=0.1*sin(2*PI*440*t):s=48000:d=60', '-c:a', 'pcm_s16le', path.join(pair, 'mixA.wav')]);
  const a = fs.readFileSync(path.join(pair, 'mixA.wav'));
  const b = Buffer.from(a);
  const at = Math.floor((b.length * 2) / 9) + 100000;
  for (let i = at; i < at + 100000; i++) b[i] ^= 0x55;
  fs.writeFileSync(path.join(pair, 'mixB.wav'), b);
  assert.equal(await idOf(path.join(pair, 'mixA.wav')), await idOf(path.join(pair, 'mixB.wav')), 'the sampled id collides');
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'pair', folder: pair })).status, 200);
  await waitFor(() => { const j = d.store.jobSummary('pair'); return j.total > 1 && j.idle; }, { timeoutMs: 60000 });
  const assets = d.store.listAssets('pair');
  assert.equal(assets.length, 2);
  const byPath = Object.fromEntries(assets.map((x) => [path.basename(d.store.assetPaths(x.id, 'pair')[0].path), x.id]));
  assert.notEqual(byPath['mixA.wav'], byPath['mixB.wav']);
});

// ---------- 12, 13 ----------

test('12: one field with a path is blanked; the rest of the reply still comes', async () => {
  const doc = (await tool(d, laneA, 'board_post', { project: 'demo', kind: 'document', title: 'plan', body: 'plan text', made: written, key: 'r12' })).json.id;
  await ownerPost(d, 'comment', { post: doc, text: 'Use the take in /Volumes/someone/Movies/final take.mov instead' });
  const inbox = await tool(d, laneA, 'board_inbox', { after: 0 });
  assert.equal(inbox.status, 200, inbox.text);
  assert.ok(inbox.json.items.some((i) => i.text === '[withheld: path]'));
  assert.equal((await tool(d, laneB, 'lane_checkpoint', { done: 'notes', files: [path.join(dir, 'notes.md')] })).status, 201);
  const resume = await tool(d, laneB, 'lane_resume', {});
  assert.equal(resume.status, 200, resume.text);
  assert.deepEqual(resume.json.checkpoint.files, ['[withheld: path]']);
});

test('13: a range read lists only owner words about that asset', async () => {
  const tone = await idOf(media['tone.wav']);
  assert.equal((await ownerPost(d, 'words', { project: 'demo', text: 'only about the tone', about: { asset: tone, in: 0, out: 2 } })).status, 201);
  const other = await idOf(media['clip30.mp4']);
  const r = (await readUri(laneB, `cut0://range/${other}/0-1`)).json;
  assert.ok(Array.isArray(r.owner_words), JSON.stringify(r));
  assert.ok(!JSON.stringify(r.owner_words).includes('only about the tone'));
  assert.ok((await readUri(laneB, `cut0://range/${tone}/0-1`)).text.includes('only about the tone'));
});

// ---------- 14, 15, 16 ----------

test('14: the last frame is kept: a 13-frame 23.976 clip exports as 13 frames', async () => {
  const short = path.join(dir, 'short');
  fs.mkdirSync(short);
  const { execFileSync } = await import('node:child_process');
  execFileSync('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24000/1001', '-frames:v', '13', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(short, 'short.mov')]);
  await tool(d, d.leadToken, 'ingest', { project: 'short', folder: short });
  await waitFor(() => { const j = d.store.jobSummary('short'); return j.total > 1 && j.idle; }, { timeoutMs: 60000 });
  const [a] = d.store.listAssets('short');
  assert.equal(a.duration_exact, '13013/24000');
  const x = await tool(d, laneA, 'export_fcpxml', { project: 'short', name: 'whole', ranges: [{ asset: a.id, in: 0, out: '13013/24000' }], rate: '24000/1001' });
  assert.equal(x.status, 201, x.text);
  const text = fs.readFileSync(d.store.getExport(x.json.id).file, 'utf8');
  assert.match(text, /<asset-clip[^>]*duration="13013\/24000s"/);
});

test('15: the rate the refusal names is accepted', async () => {
  const id = await idOf(media['tone.wav']);
  const r = await tool(d, laneA, 'export_fcpxml', { project: 'demo', name: 'rate', ranges: [{ asset: id, in: 0, out: 1 }], rate: '29.97' });
  assert.equal(r.status, 201, r.text);
});

test('16: a zero denominator is refused, not a crash; an odd client name does not break MCP', async () => {
  const id = await idOf(media['tone.wav']);
  assert.equal((await readUri(laneA, `cut0://range/${id}/1/00-2`)).status, 422);
  assert.equal((await tool(d, laneA, 'propose', { project: 'demo', claims: [{ subject: `cut0://range/${id}/1/00-2`, predicate: 'x', value: 1 }] })).status, 422);
  const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: { nested: true }, version: 1 } };
  const r = await request(`${d.api}/mcp`, { method: 'POST', headers: { ...bearer(laneA), accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'propose' },
    body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'propose', arguments: { project: 'demo', claims: [{ subject: 'project', predicate: 'x', value: 1 }] }, _meta: meta } } });
  assert.equal(r.status, 200);
  assert.ok(!r.json.result.isError, r.text);
});

// ---------- 17, 18 ----------

test('17: field order is the order fields are shown: tb is lower first, bt upper first', () => {
  const asset = (f) => ({ id: `a${'0'.repeat(15)}${f.length}`, type: 'video', width: 720, height: 480, rate: '30000/1001', duration: 2, field_order: f, color: {} });
  const order = (f) => /fieldOrder="([^"]+)"/.exec(buildFcpxml({ title: 't', event: 'e', clips: [{ asset: asset(f), src: '/Volumes/x/a.mpg', in: '0', out: '1' }] }).text)?.[1];
  assert.deepEqual(['tt', 'bb', 'tb', 'bt'].map(order), ['upper first', 'lower first', 'lower first', 'upper first']);
});

test('18: Vision and sips read only files that pass the same format check, and no QuickTime file that points at others', async () => {
  const mp4 = media['clip30.mp4'];
  assert.equal(await selfContained(mp4), true);
  const buf = fs.readFileSync(mp4);
  const at = buf.indexOf(Buffer.from('url '));
  assert.ok(at > 0);
  buf[at + 7] = 0;
  const ref = path.join(dir, 'reference.mp4');
  fs.writeFileSync(ref, buf);
  assert.equal(await selfContained(ref), false);
  const fake = path.join(dir, 'fake.jpg');
  fs.copyFileSync(media['tone.wav'], fake);
  await assert.rejects(checkInput(fake, 'image'), /format/);
  await checkInput(media['still.jpg'], 'image');
  await assert.rejects(checkInput(ref, 'video'), /points at other files/);
});

test('19: find and read filter fcp.placement observations by whole, partial, split-audio and path-key holds', async () => {
  d.store.createProject(DAEMON, { id: 'fcp-hold' });
  const ext = extractorActor('fcp-library', 'test', '1');
  const clipA = 'a000000000000001a';
  const clipB = 'a000000000000001b';
  const clipC = 'a000000000000001c';
  const seqId = 'a0000000000000020';
  const pathC = path.join(dir, 'footage', 'path-held-c.mov');
  d.store.recordAsset(ext, 'fcp-hold', { id: clipA, path: path.join(dir, 'footage', 'a.mov'), type: 'video', probe: { duration: 10 } });
  d.store.recordAsset(ext, 'fcp-hold', { id: clipB, path: path.join(dir, 'footage', 'b.mov'), type: 'video', probe: { duration: 10 } });
  d.store.recordAsset(ext, 'fcp-hold', { id: clipC, path: pathC, type: 'video', probe: { duration: 10 } });
  d.store.recordAsset(ext, 'fcp-hold', { id: seqId, path: 'fcp://library/test/sequence/1', type: 'sequence', probe: { duration: 30 } });
  const run = d.store.startRun(ext, 'fcp-hold', { asset: seqId, params: {} });
  const [pWhole, pOver, pSafe, pSplitAudio, pPathWhole, pPathOver, pPathSafe] = d.store.observe(run, [
    { name: 'fcp.placement', about: { asset: seqId, in: '0', out: '3' }, value: { item: 'i-whole', kind: 'clip', lane: 0, files: [`cut0://range/${clipA}/0-3`], sources: [`cut0://range/${clipA}/0-3`] }, text: 'placement-marker-whole' },
    { name: 'fcp.placement', about: { asset: seqId, in: '3', out: '6' }, value: { item: 'i-over', kind: 'clip', lane: 0, files: [`cut0://range/${clipB}/1-4`], sources: [`cut0://range/${clipB}/1-4`] }, text: 'placement-marker-over' },
    { name: 'fcp.placement', about: { asset: seqId, in: '6', out: '9' }, value: { item: 'i-safe', kind: 'clip', lane: 0, files: [`cut0://range/${clipB}/6-9`], sources: [`cut0://range/${clipB}/6-9`] }, text: 'placement-marker-safe' },
    { name: 'fcp.placement', about: { asset: seqId, in: '9', out: '10' }, value: { item: 'i-split', kind: 'clip', lane: 0, files: [`cut0://range/${clipB}/0-1`], sources: [`cut0://range/${clipB}/0-1`], audio: { in: '9', out: '12', files: [`cut0://range/${clipB}/2-5`], sources: [`cut0://range/${clipB}/2-5`] } }, text: 'placement-marker-split' },
    { name: 'fcp.placement', about: { asset: seqId, in: '12', out: '15' }, value: { item: 'i-path-whole', kind: 'clip', lane: 0, files: [`cut0://asset/${clipC}`], sources: [`cut0://asset/${clipC}`] }, text: 'placement-marker-pathwhole' },
    { name: 'fcp.placement', about: { asset: seqId, in: '15', out: '18' }, value: { item: 'i-path-over', kind: 'clip', lane: 0, files: [`cut0://range/${clipC}/2-5`], sources: [`cut0://range/${clipC}/2-5`] }, text: 'placement-marker-pathover' },
    { name: 'fcp.placement', about: { asset: seqId, in: '18', out: '21' }, value: { item: 'i-path-safe', kind: 'clip', lane: 0, files: [`cut0://range/${clipC}/7-10`], sources: [`cut0://range/${clipC}/7-10`] }, text: 'placement-marker-pathsafe' },
  ]);

  // Whole hold on clipA, partial hold [2, 4] on clipB, path-key partial hold [3, 6] on pathC.
  assert.equal((await ownerPost(d, 'hold', { asset: clipA, hold: true })).status, 201);
  assert.equal((await ownerPost(d, 'hold', { asset: clipB, hold: [[2, 4]] })).status, 201);
  d.store.hold(DAEMON, { path: pathC, hold: [[3, 6]] });

  const listed = await tool(d, laneB, 'find', { project: 'fcp-hold', type: 'observation', name: 'fcp.placement' });
  assert.equal(listed.status, 200, listed.text);
  const ids = listed.json.items.map((x) => x.id);
  assert.ok(!ids.includes(pWhole), `whole-held placement leaked: ${listed.text}`);
  assert.ok(!ids.includes(pOver), `partially held placement leaked: ${listed.text}`);
  assert.ok(!ids.includes(pSplitAudio), `split-audio held placement leaked: ${listed.text}`);
  assert.ok(!ids.includes(pPathWhole), `path-held whole-asset ref leaked: ${listed.text}`);
  assert.ok(!ids.includes(pPathOver), `path-held overlapping placement leaked: ${listed.text}`);
  assert.ok(ids.includes(pSafe), `unheld range placement should stay visible: ${listed.text}`);
  assert.ok(ids.includes(pPathSafe), `path-held non-overlapping placement should stay visible: ${listed.text}`);

  // Text search must also omit held placements.
  const searched = await tool(d, laneB, 'find', { project: 'fcp-hold', text: 'placement-marker' });
  const sIds = both(searched.json).map((x) => x.id);
  assert.deepEqual(sIds.sort(), [pSafe, pPathSafe].sort());

  // Direct observation read and sequence asset read must withhold held placements too.
  assert.equal((await readUri(laneB, `cut0://observation/${pWhole}`)).status, 403);
  assert.equal((await readUri(laneB, `cut0://observation/${pOver}`)).status, 403);
  assert.equal((await readUri(laneB, `cut0://observation/${pSplitAudio}`)).status, 403);
  assert.equal((await readUri(laneB, `cut0://observation/${pPathOver}`)).status, 403);
  assert.equal((await readUri(laneB, `cut0://observation/${pSafe}`)).status, 200);
  const seqView = await readUri(laneB, `cut0://asset/${seqId}`);
  assert.equal(seqView.status, 200);
  const seqObsIds = seqView.json.observations.map((o) => o.id);
  assert.deepEqual(seqObsIds.sort(), [pSafe, pPathSafe].sort());

  // Path-key whole hold on pathC omits pPathSafe as well.
  d.store.hold(DAEMON, { path: pathC, hold: true });
  const afterWholePath = await tool(d, laneB, 'find', { project: 'fcp-hold', type: 'observation', name: 'fcp.placement' });
  assert.deepEqual(afterWholePath.json.items.map((x) => x.id), [pSafe]);
});

test('the test helpers still reach the board', async () => { assert.equal((await boardGet(d, '/api/board/state')).status, 200); assert.ok(board(d)); });
