// The listen tool through the door: an agent asks for a page and a length, the owner says yes on
// the board, cut0 listens with the stand-in capture and separation (test/fixtures), the line shows
// in the live stream, and only numbers are kept, as observations. Nothing here taps a process,
// loads a model or asks DNS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, request, board, forged, ownerPost, tool, mint, waitFor, tmpDir, STUB_CAPTURE, STUB_SEPARATE, STUB_BROWSERS } from './helpers.mjs';
import { createListener } from '../src/listen.mjs';
import { NOT_PUBLIC } from '../src/listen-address.mjs';
import { openStore, DAEMON } from '../src/store.mjs';

let d;
let dir;
let token;
// Every name is public but these two, which resolve to this Mac.
const lookup = async (h) => (['rebind.example.com', 'router.example.net'].includes(h) ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '93.184.215.14', family: 4 }]);
const LISTEN = { capture: STUB_CAPTURE, separate: STUB_SEPARATE, osRelease: '25.0.0', platform: 'darwin', chrome: '/nonexistent/Google Chrome', opener: [process.execPath, '-e', '0', '--'], lookup, browsers: STUB_BROWSERS };
const PAGE = 'https://www.youtube.com/watch?v=fountain&secret=abc123';
const ask = (args, t = token) => tool(d, t, 'listen', args);
const owner = (what, body, headers) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: headers ?? board(d) });
const status = async (id, t = token) => (await ask({ id }, t)).json;
// Not the list of chats: cut0 writes it by itself a moment after a call, names and times and no key (src/chats.mjs).
const files = (root) => fs.readdirSync(root, { recursive: true }).filter((f) => !/^(cut0\.db|bin|backups|chats\.json)/.test(f)).sort();
const ended = (id) => waitFor(async () => { const s = await status(id); return !['waiting', 'running'].includes(s.status) && s; }, { timeoutMs: 30000 });
const events = () => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'listen_decision'").get().n;

before(async () => {
  dir = tmpDir('listen');
  d = await startTestDaemon('listen', { dataDir: path.join(dir, 'data'), listen: LISTEN, claudeCode: false, fcpWatch: false });
  const r = await request(`${d.api}/api/tools/ingest`, { method: 'POST', body: { project: 'demo', folder: fs.mkdtempSync(path.join(dir, 'empty-')) }, headers: { authorization: `Bearer ${d.leadToken}` } });
  assert.equal(r.status, 200, r.text);
  token = await mint(d, 'lane-listen');
});
after(async () => { await d?.stop(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

test('every refusal of a request is plain, and nothing waits after one', async () => {
  const ok = { project: 'demo', url: PAGE, seconds: 30, label: 'the fountain scene' };
  const cases = [
    [{ ...ok, project: 'nope' }, 'project'],
    [{ project: 'demo', seconds: 30, label: 'x' }, 'url'],
    [{ ...ok, url: 'ftp://example.com/v' }, 'url'],
    [{ ...ok, url: `https://example.com/${'a'.repeat(2000)}` }, 'url'],
    [{ ...ok, seconds: 0 }, 'seconds'],
    [{ ...ok, seconds: 601 }, 'seconds'],
    [{ ...ok, seconds: 1.5 }, 'seconds'],
    [{ ...ok, start_s: -1 }, 'start_s'],
    [{ ...ok, label: '' }, 'label'],
    [{ ...ok, label: 'see ~/Movies/clip.mov' }, 'label'],
    [{ ...ok, browser: 'default' }, 'browser'],
    [{ ...ok, browser: 'com.apple.Safari' }, 'browser'],
    [{ ...ok, app: 'com.test.player' }, 'app'],
  ];
  for (const [args, field] of cases) {
    const r = await ask(args);
    assert.ok(r.status >= 400, `${JSON.stringify(args)}: ${r.text}`);
    assert.equal(r.json.problems?.[0]?.field ?? r.json.error, field, r.text);
  }
  const reader = await mint(d, 'lane-reader', ['read']);
  assert.equal((await ask(ok, reader)).status, 403);
  assert.deepEqual(d.listener.waiting(), []);
});

test('pages on this Mac or the local network, in every form, are refused with one answer before the owner is asked', async () => {
  const bad = [
    `http://127.0.0.1:${d.port}/mcp`, 'http://localhost/', 'http://[::1]/', 'http://2130706433/', 'http://0177.0.0.1/', 'http://0x7f.1/',
    'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://169.254.169.254/latest/', 'http://192.168.1.1/', 'http://10.0.0.1/', 'http://172.16.0.1/',
    'http://100.64.0.1/', 'http://0.0.0.0/', 'http://[fe80::1]/', 'http://[fd00::1]/', 'http://router.local/', 'http://printer/', 'http://box.localhost/',
    'https://rebind.example.com/v', 'http://router.example.net/', 'http://user:pw@www.example.com/', 'file:///etc/hosts', 'javascript:alert(1)',
  ];
  for (const url of bad) {
    const r = await ask({ project: 'demo', url, seconds: 5, label: 'x' });
    assert.equal(r.status, 422, `${url}: ${r.text}`);
    assert.deepEqual(r.json.problems.map((p) => [p.field, p.fix]), [['url', NOT_PUBLIC]], url);
  }
  assert.deepEqual(d.listener.waiting(), []);
});

test('a page that carries a key cut0 keeps secret is refused, and the key is nowhere', async () => {
  const key = 'fw-test-key-0123456789abcdef';
  d.store.activity.secret(key);
  const r = await ask({ project: 'demo', url: `https://www.youtube.com/watch?v=x&k=${key}`, seconds: 5, label: 'keyed' });
  assert.equal(r.status, 422, r.text);
  assert.equal(r.json.problems[0].field, 'arguments');
  // Percent escapes, once or twice over, are the same key.
  const escaped = [...key].map((c, i) => (i % 3 ? c : `%${c.charCodeAt(0).toString(16)}`)).join('');
  for (const url of [`https://www.youtube.com/watch?v=x&k=${escaped}`, `https://www.youtube.com/watch?v=x&k=${escaped.replace(/%/g, '%25')}`, `https://www.youtube.com/watch/${escaped}`]) {
    const e = await ask({ project: 'demo', url, seconds: 5, label: 'keyed' });
    assert.equal(e.status, 422, url);
    assert.equal(e.json.problems[0].field, 'arguments');
  }
  assert.deepEqual(d.listener.waiting(), []);
  for (const { name } of d.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) {
    assert.ok(!JSON.stringify(d.store.db.prepare(`SELECT * FROM "${name}"`).all()).includes(key), name);
  }
});

test('an app is never an agent\'s to name: one answer whatever is installed or running', async () => {
  const texts = new Set();
  for (const app of ['com.test.player', 'com.test.absent', 'com.test.nothere', 'com.apple.FinalCut', 'us.zoom.xos']) {
    const r = await ask({ project: 'demo', app, seconds: 5, label: 'x' });
    assert.equal(r.status, 422);
    texts.add(r.text);
  }
  assert.equal(texts.size, 1, [...texts].join('\n'));
});

test('a request waits for the owner\'s yes; then cut0 listens and keeps the numbers as observations', async () => {
  const before = files(d.dataDir);
  const r = await ask({ project: 'demo', url: PAGE, seconds: 40, label: 'stub fountain scene' });
  assert.equal(r.status, 200, r.text);
  const id = r.json.id;
  assert.match(id, /^listen-\d+$/);
  assert.equal(r.json.status, 'waiting');
  assert.equal(r.json.host, 'www.youtube.com');
  assert.equal(r.json.consent, `cut0 plays www.youtube.com (${PAGE}) for 40 s in a small player window of its own, or where the page does not play there in a headless Chrome of its own, muted, keeps only numbers, and closes it after.`);
  // Nothing plays until the owner says yes; the request shows in the stream's waiting state.
  assert.equal((await status(id)).status, 'waiting');
  assert.ok(d.listener.waiting().some((l) => l.id === id));
  assert.equal(d.store.activity.list({ tool: 'listen_start' }).items.length, 0);
  // Another lane cannot read it.
  const other = await mint(d, 'lane-other');
  assert.equal((await ask({ id }, other)).status, 404);
  // An agent cannot say yes for the owner, and neither can a page without the session.
  assert.equal((await request(`${d.api}/api/owner/listen/go`, { method: 'POST', body: { listen: id }, headers: { authorization: `Bearer ${token}` } })).status, 403);
  assert.equal((await owner('listen/go', { listen: id }, forged(d))).status, 401);
  const go = await owner('listen/go', { listen: id });
  assert.equal(go.status, 202, go.text);
  assert.equal(go.json.status, 'running');
  const s = await ended(id);
  assert.equal(s.status, 'done', s.line);
  assert.ok(s.result.music.entry_s > 26 && s.result.music.entry_s <= 30.1, s.result.music.entry_s);
  assert.equal(s.result.heard_s, 40);
  const { music, loudness } = s.result.observations;
  const read = (await request(`${d.api}/api/read?uri=cut0://observation/${music}`, { headers: { authorization: `Bearer ${token}` } })).json;
  assert.equal(read.observation.name, 'listen.music');
  assert.equal(read.observation.value.label, 'stub fountain scene');
  assert.equal(read.observation.value.host, 'www.youtube.com');
  assert.equal(read.observation.extractor, 'cut0.listen');
  const series = (await request(`${d.api}/api/read?uri=cut0://observation/${loudness}`, { headers: { authorization: `Bearer ${token}` } })).json;
  assert.equal(series.observation.value.seconds.music.length, 40);
  // find matches the label; the event is the owner's, class P, written through begin and finish.
  const found = (await tool(d, token, 'find', { text: 'fountain', project: 'demo' })).json;
  assert.ok(found.records.some((i) => i.id === music), JSON.stringify(found));
  const ev = d.store.db.prepare("SELECT actor, kind, ref, class FROM events WHERE kind = 'listen_decision'").all();
  assert.deepEqual({ ...ev.at(-1) }, { actor: 'owner', kind: 'listen_decision', ref: id, class: 'P' });
  // The activity log has the start and the end, with plain lines, on the asking lane.
  const rows = d.store.activity.list({ lane: 'lane-listen' }).items.map((c) => [c.tool, c.result?.line]);
  assert.ok(rows.some(([t, l]) => t === 'listen_start' && /Started listening to a page on www\.youtube\.com for 40 s/.test(l)), JSON.stringify(rows));
  assert.ok(rows.some(([t, l]) => t === 'listen_end' && /Listened for 40 s and kept the numbers/.test(l)), JSON.stringify(rows));
  // The full address is nowhere but the owner's own event (class P): no call, run or observation.
  for (const { name } of d.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) {
    const rows = d.store.db.prepare(`SELECT * FROM "${name}"`).all().filter((x) => !(name === 'events' && x.kind === 'listen_decision'));
    assert.ok(!JSON.stringify(rows).includes('secret=abc123'), `the full address is in ${name}`);
  }
  // No sound was written anywhere in the data folder.
  assert.deepEqual(files(d.dataDir), before);
  assert.equal((await owner('listen/go', { listen: id })).status, 409);
});

test('the yes through begin and finish, the running line in the stream, and a stop that ends it within 2 s', async () => {
  const id = (await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=long', seconds: 600, label: 'a long one' })).json.id;
  const fin = await ownerPost(d, 'listen_go', { listen: id });
  assert.equal(fin.status, 201, fin.text);
  assert.equal(fin.json.listens[0].status, 'running');
  const line = await waitFor(() => d.store.activity.running().find((x) => x.tool === 'listen'));
  assert.deepEqual({ lane: line.lane, line: line.line, project: line.project }, { lane: 'lane-listen', line: 'Listening to a page on www.youtube.com for 600 s', project: 'demo' });
  // One at a time: a second yes waits for this one to end, and writes no event.
  const lane2 = await mint(d, 'lane-two');
  const other = (await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=next', seconds: 5, label: 'next' }, lane2)).json.id;
  const n = events();
  assert.equal((await owner('listen/go', { listen: other })).status, 409);
  assert.equal((await ownerPost(d, 'listen_go', { listen: other })).status, 409);
  assert.equal(events(), n, 'a yes that does nothing writes no event');
  const t0 = Date.now();
  const stop = await owner('listen/stop', { listen: id });
  assert.ok(Date.now() - t0 < 2000, `stopped in ${Date.now() - t0} ms`);
  assert.equal(stop.status, 200, stop.text);
  assert.equal(stop.json.status, 'stopped');
  assert.equal((await status(id)).result, undefined);
  assert.equal(d.store.activity.running().filter((x) => x.tool === 'listen').length, 0);
  // The owner's no to the other: declined, and it no longer waits.
  assert.equal((await owner('listen/stop', { listen: other })).json.status, 'declined');
  assert.ok(!d.listener.waiting().some((l) => l.id === other));
});

test('a yes that the state changed under between begin and finish writes no event', async () => {
  const id = (await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=b', seconds: 5, label: 'raced' })).json.id;
  const headers = board(d);
  const begin = await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'listen_go', listen: id }] }, headers });
  assert.equal(begin.status, 200, begin.text);
  assert.equal((await owner('listen/stop', { listen: id })).json.status, 'declined');
  const n = events();
  const fin = await request(`http://127.0.0.1:${d.port}/api/owner/finish`, { method: 'POST', body: { challenge: begin.json.challenge, events: begin.json.events }, headers });
  assert.equal(fin.status, 409, fin.text);
  assert.equal(events(), n);
});

test('a page that plays in neither of cut0\'s own: cut0 itself asks the owner about their browser, naming it', async () => {
  const id = (await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=error', seconds: 5, label: 'stopped by the site' })).json.id;
  assert.equal((await owner('listen/go', { listen: id })).status, 202);
  const s = await ended(id);
  assert.equal(s.status, 'failed');
  assert.match(s.line, /did not play in cut0's player .* or in cut0's Chrome/);
  const next = await waitFor(async () => (await status(id)).next);
  assert.match(s.line + (await status(id)).line, /cut0 asked the owner whether to play it in their own browser instead/);
  const n = await status(next);
  assert.equal(n.status, 'waiting');
  assert.equal(n.asked_by, 'cut0');
  assert.equal(n.browser, 'Test Browser');
  assert.equal(n.after, id);
  assert.match(n.consent, /^cut0 opens www\.youtube\.com \(https:\/\/www\.youtube\.com\/watch\?v=error\) in Test Browser, your own browser, and listens for 5 s/);
  assert.equal((await owner('listen/stop', { listen: next })).json.status, 'declined');
});

test('a lane has one listen from ask to end; cut0\'s own ask takes its slot with no gap', async () => {
  const lane = await mint(d, 'lane-slot');
  const id = (await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=error', seconds: 5, label: 'slot' }, lane)).json.id;
  assert.equal((await owner('listen/go', { listen: id })).status, 202);
  // While it runs, the lane cannot ask again.
  assert.equal((await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=b', seconds: 5, label: 'b' }, lane)).status, 429);
  // The status never leaves running without naming cut0's own ask.
  const s = await waitFor(async () => { const x = await status(id, lane); return x.status !== 'running' && x; }, { timeoutMs: 30000, everyMs: 5 });
  assert.equal(s.status, 'failed');
  assert.ok(s.next, JSON.stringify(s));
  assert.equal((await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=c', seconds: 5, label: 'c' }, lane)).status, 429, 'the ask holds the lane\'s slot');
  assert.equal((await owner('listen/stop', { listen: s.next })).json.status, 'declined');
  assert.equal((await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=d', seconds: 5, label: 'd' }, lane)).status, 200);
  await owner('listen/stop', { listen: (await d.listener.waiting()).find((x) => x.lane === 'lane-slot').id });
});

test('a yes begun before a listen expires and finished after writes no event', async () => {
  const alone = tmpDir('listen-expiry');
  const store = openStore(path.join(alone, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'demo' });
    const l = createListener({ store, ...LISTEN, expiresMs: 300 });
    const id = (await l.request({ lane: 'lane-x' }, { project: 'demo', url: PAGE, seconds: 5, label: 'x' })).id;
    const begun = store.ownerBegin([{ op: 'listen_go', listen: id }], {});
    await new Promise((r) => { setTimeout(r, 400); });
    const n = store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'listen_decision'").get().n;
    assert.throws(() => store.ownerFinish({ challenge: begun.challenge, events: begun.events }, { type: 'session' }), /expired/);
    assert.equal(store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'listen_decision'").get().n, n);
    await l.stopAll();
  } finally { store.close(); fs.rmSync(alone, { recursive: true, force: true }); }
});

test('a run\'s token reaches its own project\'s listens alone, and another\'s answers as none', async () => {
  const alone = tmpDir('listen-bound');
  const store = openStore(path.join(alone, 'cut0.db'));
  try {
    for (const id of ['work-a', 'work-b']) store.createProject(DAEMON, { id, title: id });
    const l = createListener({ store, ...LISTEN });
    const id = (await l.request({ lane: 'lane-run' }, { project: 'work-a', url: PAGE, seconds: 5, label: 'x' })).id;
    const run = (project) => ({ lane: 'lane-run', budget: { project } });
    assert.equal((await l.request(run('work-a'), { id })).id, id);
    const other = await l.request(run('work-b'), { id }).then(() => null, (e) => e);
    const none = await l.request(run('work-b'), { id: 'listen-999' }).then(() => null, (e) => e);
    assert.equal(other?.status, 404);
    assert.equal(other.message.replace(id, 'X'), none.message.replace('listen-999', 'X'));
    await l.stopAll();
  } finally { store.close(); fs.rmSync(alone, { recursive: true, force: true }); }
});

test('one waiting listen per lane, five at most in all', async () => {
  const first = await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=1', seconds: 5, label: 'one' });
  assert.equal(first.status, 200, first.text);
  assert.equal((await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=2', seconds: 5, label: 'two' })).status, 429);
  const made = [first.json.id];
  for (let i = 0; i < 4; i++) {
    const r = await ask({ project: 'demo', url: `https://www.youtube.com/watch?v=${i}`, seconds: 5, label: `clip ${i}` }, await mint(d, `lane-many-${i}`));
    assert.equal(r.status, 200, r.text);
    made.push(r.json.id);
  }
  assert.equal(d.listener.waiting().length, 5);
  assert.equal((await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=6', seconds: 5, label: 'one more' }, await mint(d, 'lane-sixth'))).status, 429);
  for (const id of made) await owner('listen/stop', { listen: id });
});

test('cut0\'s own ask waits under the same cap of five as the agents\' asks', async () => {
  const lanes = await Promise.all([0, 1, 2, 3, 4].map((i) => mint(d, `lane-full-${i}`)));
  const failing = (await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=error', seconds: 5, label: 'fails' }, lanes[0])).json.id;
  const made = [];
  for (let i = 1; i < 5; i++) made.push((await ask({ project: 'demo', url: `https://www.youtube.com/watch?v=f${i}`, seconds: 5, label: `f${i}` }, lanes[i])).json.id);
  assert.equal(d.listener.waiting().length, 5);
  assert.equal((await owner('listen/go', { listen: failing })).status, 202);
  const fifth = await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=f5', seconds: 5, label: 'f5' }, await mint(d, 'lane-full-5'));
  assert.equal(fifth.status, 200, fifth.text);
  made.push(fifth.json.id);
  const s = await waitFor(async () => { const x = await status(failing, lanes[0]); return !['waiting', 'running'].includes(x.status) && x; }, { timeoutMs: 30000 });
  assert.equal(s.status, 'failed');
  assert.equal(s.next, undefined, 'no sixth listen waits');
  assert.match(s.line, /5 listens wait for the owner already, so cut0 does not offer the owner's browser now/);
  assert.equal(d.listener.waiting().length, 5);
  for (const id of made) await owner('listen/stop', { listen: id });
});

test('silence from macOS is relayed plainly, and the board lists every listen', async () => {
  const id = (await ask({ project: 'demo', url: 'https://www.youtube.com/watch?v=silent', seconds: 10, label: 'quiet' })).json.id;
  assert.equal((await owner('listen/go', { listen: id })).status, 202);
  const s = await ended(id);
  assert.equal(s.status, 'silent');
  assert.match(s.line, /System Audio Recording/);
  const v = await request(`http://127.0.0.1:${d.port}/api/board/listens`, { headers: board(d) });
  assert.equal(v.status, 200);
  assert.equal(v.json.listens[0].id, id);
});

test('no listen without macOS 14.2, and ids never repeat on a new listener', async () => {
  const ctx = { lane: 'lane-listen' };
  const a = { project: 'demo', url: PAGE, seconds: 5, label: 'x' };
  const alone = tmpDir('listen-alone');
  try {
    for (const [over, said] of [[{ osRelease: '23.1.0' }, /macOS 14\.2/], [{ platform: 'linux' }, /macOS 14\.2/]]) {
      const store = openStore(path.join(alone, `${Object.keys(over)[0]}.db`));
      store.createProject(DAEMON, { id: 'demo', title: 'demo' });
      const l = createListener({ store, ...LISTEN, ...over });
      await assert.rejects(l.request(ctx, a), said);
      await l.stopAll();
      store.close();
    }
    const store = openStore(path.join(alone, 'ids.db'));
    store.createProject(DAEMON, { id: 'demo', title: 'demo' });
    const one = createListener({ store, ...LISTEN });
    const first = (await one.request(ctx, a)).id;
    await one.owner('listen/stop', { listen: first });
    await one.stopAll();
    const two = createListener({ store, ...LISTEN });
    const second = (await two.request(ctx, a)).id;
    assert.ok(Number(second.slice(7)) > Number(first.slice(7)), `${second} after ${first}`);
    await two.stopAll();
    store.close();
  } finally { fs.rmSync(alone, { recursive: true, force: true }); }
});

test('without the model that splits sound a listen tells how loud the whole is, and that nobody knows what in it is music', async () => {
  const dir = tmpDir('listen-whole'); const store = openStore(path.join(dir, 'cut0.db')); store.createProject(DAEMON, { id: 'demo', title: 'demo' }); const l = createListener({ store, ...LISTEN, separate: null }); const ctx = { lane: 'lane-listen' };
  try {
    const { id } = await l.request(ctx, { project: 'demo', url: PAGE, seconds: 5, label: 'made-up song' }); await l.owner('listen/go', { listen: id });
    const t0 = Date.now(); let s; do { await new Promise((r) => setTimeout(r, 50)); s = await l.request(ctx, { id }); } while (['waiting', 'running'].includes(s.status) && Date.now() - t0 < 30000);
    assert.equal(s.status, 'done', s.line); assert.equal(s.result.split, false); assert.equal(s.result.music, null, 'unknown, and not a zero'); assert.deepEqual(Object.keys(s.result.integrated), ['mix']); assert.match(s.line, /not split: what in it is music/);
    const v = JSON.parse(store.db.prepare("SELECT value FROM observations WHERE name = 'listen.loudness'").get().value); assert.ok(v.mix.length > 20 && v.split === false && !('music' in v) && !('speech' in v.seconds));
  } finally { await l.stopAll(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
