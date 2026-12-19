// A folder of footage taken out of a film in a running cut0: the owner's act and nobody else's, what it
// stops, what an agent that had a clip of it is told, and that the same folder added again is read from
// what is there, with nothing analysed twice. Every folder and clip is made here with ffmpeg.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeMedia, startTestDaemon, request, board, boardGet, ownerPost, bearer, tool, mint, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { agentActor } from '../src/store.mjs';
import { MODERN } from '../src/mcp.mjs';

const P = 'io.modelcontextprotocol/';
const META = { [`${P}protocolVersion`]: MODERN, [`${P}clientCapabilities`]: {}, [`${P}clientInfo`]: { name: 'test-client', version: '1.0' } };

let d;
let dir;
let level = 1;
const F = {};
const ok = (r, status = 201) => { assert.equal(r.status, status, `${r.status} ${r.text}`); return r.json; };
const leaving = (folder, project = 'film') => request(`http://127.0.0.1:${d.port}/api/owner/leaving`, { method: 'POST', body: { project, folder }, headers: board(d) });
const idle = (project = 'film') => waitFor(() => d.store.jobSummary(project).idle, { timeoutMs: 240000, everyMs: 50 });
const inFilm = async (project = 'film') => ok(await boardGet(d, `/api/board/media?project=${project}&limit=24&offset=0`), 200).assets.map((a) => a.id).sort();
const clipsIn = (folder) => d.store.db.prepare('SELECT DISTINCT asset FROM main.asset_paths').all().map((r) => r.asset)
  .filter((id) => d.store.assetPaths(id, 'film', { ever: true }).some((p) => p.path.startsWith(`${folder}/`))).sort();

before(async () => {
  dir = tempDir('folder-out-live');
  for (const [name, files] of Object.entries({ first: ['clip30.mp4', 'late.mp4', 'tone.wav'], second: ['clip2398.mov'] })) {
    F[name] = path.join(dir, `made-up-${name}`);
    await makeMedia(F[name], files);
  }
  d = await startTestDaemon('folder-out-live', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), fcpWatch: false, fcpBases: false, claudeCode: false, workFolders: false, backup: false, pollMs: 20, pressure: async () => level });
  ok(await ownerPost(d, 'ingest', { project: 'film', folder: F.first, title: 'A made-up film' }));
  ok(await ownerPost(d, 'ingest', { project: 'film', folder: F.second }));
  await idle();
});
after(async () => { level = 1; await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test('only the owner takes a folder out, and only one that is in the film', async () => {
  const lane = await mint(d, 'cutter', ['read', 'propose', 'post', 'export']);
  for (const token of [lane, d.leadToken]) {
    const r = await request(`${d.api}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'take_out', project: 'film', folder: F.first }] }, headers: bearer(token) });
    assert.ok([401, 403].includes(r.status), `${r.status}`);
    assert.ok([401, 403].includes((await request(`${d.api}/api/owner/leaving`, { method: 'POST', body: { project: 'film', folder: F.first }, headers: bearer(token) })).status));
    assert.ok([403, 404].includes((await tool(d, token, 'take_out', { project: 'film', folder: F.first })).status), 'and no tool of that name is there');
  }
  for (const folder of [dir, 'relative', null, path.join(F.first, 'inner')]) {
    const r = await ownerPost(d, 'take_out', { project: 'film', folder });
    assert.deepEqual([r.status, r.json.problems.map((p) => p.fix)], [404, ['that folder is not in this film.']], String(folder));
    assert.ok(!r.text.includes(dir), 'no path is said');
  }
  assert.equal(d.store.folders('film').length, 2);
});

test('its clips are in no answer, an agent that had one is told, and added again it is as it was with nothing read twice', async () => {
  const typeOf = (id) => d.store.getAsset(id).type;
  const [one, two] = clipsIn(F.first).filter((id) => typeOf(id) === 'video');
  const sound = clipsIn(F.first).find((id) => typeOf(id) === 'audio');
  const other = clipsIn(F.second);
  assert.equal((await inFilm()).length, 4);
  const jobs = () => d.store.db.prepare('SELECT count(*) AS n FROM main.jobs').get().n;
  const runs = () => d.store.db.prepare('SELECT count(*) AS n FROM main.runs').get().n;
  const before = { media: ok(await boardGet(d, '/api/board/media?project=film&limit=24&offset=0'), 200), folders: ok(await boardGet(d, '/api/board/folders?project=film'), 200), state: ok(await boardGet(d, '/api/board/state?project=film'), 200).projects[0].assets };
  const at = { jobs: jobs(), runs: runs() };
  const token = await mint(d, 'reader', ['read', 'propose', 'post', 'export']);
  const file = `/media/asset/${one}/poster`;
  assert.equal((await boardGet(d, file)).status, 200);

  assert.deepEqual(ok(await leaving(F.first), 200), { name: 'made-up-first', clips: 3, stay: 0, shared: 0 });
  ok(await ownerPost(d, 'take_out', { project: 'film', folder: F.first }));
  assert.deepEqual(await inFilm(), other);
  assert.deepEqual(ok(await boardGet(d, '/api/board/folders?project=film'), 200).folders.map((f) => f.name), ['made-up-second']);
  assert.equal((await boardGet(d, file)).status, 404, 'no picture of it is given');
  const told = /is not in the film any more: the owner took the folder it came from out/;
  for (const [name, args] of [
    ['read', { uri: `cut0://asset/${one}` }], ['read', { uri: `cut0://range/${one}/0-1` }], ['find', { project: 'film', type: 'observation', asset: one }],
    ['propose', { project: 'film', claims: [{ subject: `cut0://asset/${one}`, predicate: 'shows', value: 'a test', basis: 'judged', how: 'looked' }] }],
    ['propose', { project: 'film', branches: [{ scene: 'film', label: 'One', rationale: 'made up', ranges: [{ asset: one, in: 0, out: 1 }] }] }],
    ['export_fcpxml', { project: 'film', name: 'one', ranges: [{ asset: two, in: 0, out: 1 }] }],
    ['preview', { project: 'film', recipe: 'range', range: { asset: one, in: 0, out: 1 } }],
  ]) {
    const r = await tool(d, token, name, args);
    assert.ok(r.status >= 400 && told.test(r.text), `${name}: ${r.status} ${r.text.slice(0, 300)}`);
    assert.ok(!r.text.includes(dir), 'no path is said');
  }
  // The same through the door agents come in by, for a tool and for an address read as it is.
  const mcp = async (method, params, name) => (await request(`${d.api}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }, headers: { ...bearer(token), accept: 'application/json, text/event-stream', 'mcp-protocol-version': MODERN, 'mcp-method': method, 'mcp-name': name } })).text;
  assert.match(await mcp('tools/call', { name: 'read', arguments: { uri: `cut0://asset/${one}` } }, 'read'), told);
  assert.match(await mcp('resources/read', { uri: `cut0://asset/${one}` }, `cut0://asset/${one}`), told);
  for (const args of [{ project: 'film', type: 'asset' }, { project: 'film', type: 'observation' }, { project: 'film', type: 'run' }, { project: 'film', text: 'clip30' }]) {
    const r = await tool(d, token, 'find', args);
    for (const id of [one, two, sound]) assert.ok(!r.text.includes(id), `${JSON.stringify(args)} finds ${id}`);
  }
  for (const route of ['search?project=film&q=clip', 'moments?project=film', 'faces?project=film', 'presence?project=film', 'coverage?project=film', 'analyzers?project=film']) {
    const r = await boardGet(d, `/api/board/${route}`);
    for (const id of [one, two, sound]) assert.ok(!r.text.includes(id), `${route} gives ${id}`);
  }
  // A rebuild of every table while cut0 runs says the same.
  assert.deepEqual(d.store.rebuildViews().changed, []);
  assert.deepEqual(await inFilm(), other);

  ok(await ownerPost(d, 'ingest', { project: 'film', folder: F.first }));
  await idle();
  const back = { media: ok(await boardGet(d, '/api/board/media?project=film&limit=24&offset=0'), 200), folders: ok(await boardGet(d, '/api/board/folders?project=film'), 200), state: ok(await boardGet(d, '/api/board/state?project=film'), 200).projects[0].assets };
  const plain = (x) => JSON.parse(JSON.stringify(x).replace(/([?&](?:t|s|sig|exp)=)[^"&]+/g, '$1'));
  assert.deepEqual(plain(back.state), plain(before.state));
  assert.deepEqual(back.media.assets.map((a) => [a.id, a.duration, a.has]), before.media.assets.map((a) => [a.id, a.duration, a.has]));
  assert.deepEqual(back.folders.folders.map((f) => [f.name, f.count, f.ingest?.line]), before.folders.folders.map((f) => [f.name, f.count, f.ingest?.line]));
  assert.deepEqual([jobs() - at.jobs, runs() - at.runs], [1, 0], 'one more look through the folder, and nothing analysed again');
  assert.equal((await tool(d, token, 'read', { uri: `cut0://asset/${one}` })).status, 200);
});

test('what a version uses stays and the question says so; taken out again, the folder is out of the list', async () => {
  const one = clipsIn(F.first).find((id) => d.store.getAsset(id).type === 'video');
  d.store.addBranch(agentActor('cutter'), 'film', { scene: 'film', label: 'First cut', rationale: 'made up', ranges: [{ asset: one, in: 0, out: 1 }] });
  assert.deepEqual(ok(await leaving(F.first), 200), { name: 'made-up-first', clips: 3, stay: 1, shared: 0 });
  ok(await ownerPost(d, 'take_out', { project: 'film', folder: F.first }));
  assert.deepEqual(await inFilm(), [one, ...clipsIn(F.second)].sort());
  ok(await ownerPost(d, 'ingest', { project: 'film', folder: F.first }));
  await idle();
  assert.equal((await inFilm()).length, 4);
});

test('work that has started on it stops, waits, and goes on when the folder is back', async () => {
  const project = 'stopped';
  const folder = path.join(dir, 'made-up-third');
  await makeMedia(folder, ['clip25.mov', 'held.mp4']);
  ok(await ownerPost(d, 'ingest', { project, folder }));
  await waitFor(() => d.store.db.prepare("SELECT 1 FROM main.jobs WHERE project = ? AND kind = 'scan' AND status = 'done'").get(project), { timeoutMs: 60000, everyMs: 5 });
  await waitFor(() => d.ingest.running().length || d.store.jobSummary(project).idle, { everyMs: 2 });
  const waiting = () => d.store.db.prepare("SELECT count(*) AS n FROM main.jobs WHERE project = ? AND status IN ('queued', 'running')").get(project).n;
  ok(await ownerPost(d, 'take_out', { project, folder }));
  await waitFor(() => !d.ingest.running().some((j) => j.project === project), { timeoutMs: 30000, everyMs: 10 });
  const left = waiting();
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual([waiting(), d.ingest.running().filter((j) => j.project === project)], [left, []], 'nothing goes on with it');
  assert.ok(left > 0, 'there was work left to stop');
  assert.equal(d.store.db.prepare("SELECT count(*) AS n FROM main.jobs WHERE project = ? AND status = 'failed'").get(project).n, 0, 'a stop is no failure');
  ok(await ownerPost(d, 'ingest', { project, folder }));
  await idle(project);
  assert.deepEqual([waiting(), (await inFilm(project)).length], [0, 2]);
  const twice = d.store.db.prepare("SELECT kind, ref, count(*) AS n FROM main.jobs WHERE project = ? AND kind != 'scan' GROUP BY kind, ref HAVING n > 1").all(project);
  assert.deepEqual(twice, [], 'no work is there twice');
});
