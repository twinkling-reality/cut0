// Pointing at a held clip's file in the Mac's Finder (src/ingest/finder.mjs): for the owner's own page only, and
// for a clip held whole. A made-up program stands in for `open`: no window is opened. Every clip is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, board, boardGet, forged, bearer, mint, ownerPost, waitFor, makeMedia } from './helpers.mjs';
import { finderProgram } from '../src/ingest/finder.mjs';

const FAKE = new URL('./made-chooser.cjs', import.meta.url).pathname;

test('only a person\'s own cut0 on a Mac opens Finder', () => {
  const own = { usual: true, dataDir: '/Volumes/Work/cut0-data', env: {}, platform: 'darwin' };
  assert.deepEqual(finderProgram(own), ['/usr/bin/open']);
  for (const not of [{ usual: false }, { platform: 'linux' }, { env: { NODE_TEST_CONTEXT: 'child' } }, { env: { CUT0_CHOOSER: '0' } }, { dataDir: path.join(os.tmpdir(), 'cut0-x') }]) {
    assert.equal(finderProgram({ ...own, ...not }), null, JSON.stringify(not));
  }
});

test('the owner is shown the file of a held clip, by the record cut0 has of where it is; nobody else starts anything', { timeout: 180000 }, async () => {
  const dir = tmpDir('finder');
  const answer = path.join(dir, 'answer.json');
  fs.writeFileSync(answer, JSON.stringify({ folder: 'x' }));
  const started = () => { try { return fs.readFileSync(`${answer}.started`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
  const folder = path.join(dir, 'Second day');
  const card = path.join(folder, 'card 2');
  fs.mkdirSync(card, { recursive: true });
  const made = await makeMedia(path.join(dir, 'made'), ['clip30.mp4', 'late.mp4']);
  // Names a shell or a program would read as more than a name.
  const name = '-a "b" $(touch x) é.mp4';
  const file = path.join(card, name);
  fs.copyFileSync(made['clip30.mp4'], file);
  fs.copyFileSync(made['late.mp4'], path.join(folder, 'late.mp4'));
  const d = await startTestDaemon('finder', { dataDir: path.join(dir, 'data'), fcpWatch: false, claudeCode: false, chooser: { finder: [process.execPath, FAKE, answer] } });
  const show = (body, headers = board(d), more = '', method = 'POST') => request(`http://127.0.0.1:${d.port}/api/owner/show-in-finder${more}`, { method, ...(method === 'POST' ? { body } : {}), headers });
  try {
    assert.equal((await ownerPost(d, 'ingest', { project: 'film', folder, title: 'Film' })).status, 201);
    await waitFor(() => d.store.jobSummary('film').idle, { timeoutMs: 120000 });
    const clips = (await boardGet(d, '/api/board/media?project=film')).json.assets;
    const clip = clips.find((a) => a.file_name === name);
    const body = { project: 'film', asset: clip.id };
    // Not held: it plays on the page, and the record says nothing more of its file.
    assert.equal((await show(body)).status, 409);
    const record = async () => (await boardGet(d, `/api/board/asset/${clip.id}/record?project=film`)).json;
    assert.equal((await record()).held_file, undefined);
    assert.equal((await request(`http://127.0.0.1:${d.port}${clip.poster}`, { headers: forged(d) })).status, 200, 'a signed link to its picture');
    assert.equal((await ownerPost(d, 'hold', { project: 'film', asset: clip.id, hold: true })).status, 201);

    // Held: its pictures and sound go to nobody, the owner's page included.
    for (const u of [clip.poster, clip.url]) for (const headers of [board(d), forged(d)]) assert.equal((await request(`http://127.0.0.1:${d.port}${u}`, { headers })).status, 403);
    const still = (await request(`http://127.0.0.1:${d.port}/api/board/stills`, { method: 'POST', headers: board(d), body: { stills: [{ project: 'film', recipe: 'range', of: { asset: clip.id, in: 1, out: 1.5 } }] } })).json.stills[0];
    assert.deepEqual([still.status, still.url], ['none', undefined]);
    assert.deepEqual((await record()).held_file, { name, folder: 'Second day/card 2', size: fs.statSync(file).size });

    // An agent, the lead, a page without the session, another page, a signed link: refused, and nothing is started.
    const agent = await mint(d, 'reader', ['read', 'propose', 'post', 'ingest', 'export']);
    for (const [headers, status] of [[bearer(agent), 403], [bearer(d.leadToken), 403], [forged(d), 401], [{ ...board(d), origin: 'http://localhost:1' }, 403]]) assert.equal((await show(body, headers)).status, status);
    assert.equal((await show(body, forged(d), new URL(clip.poster, 'http://x').search)).status, 401);
    assert.equal((await show(null, board(d), `?project=film&asset=${clip.id}`, 'GET')).status, 405);
    // A path is nothing a request can name, nor a clip that is not in the film.
    for (const [x, status] of [[{ ...body, path: '/etc/hosts' }, 422], [{ ...body, asset: file }, 404], [{ ...body, asset: 'a0123456789abcdef' }, 404], [{ project: 'other', asset: clip.id }, 404], [{}, 422]]) assert.equal((await show(x)).status, status, JSON.stringify(x));
    assert.deepEqual(started(), []);

    const before = d.store.head().id;
    const yes = await show(body);
    assert.deepEqual([yes.status, yes.json], [200, { shown: true }], 'no path goes back');
    assert.deepEqual(started().map((x) => x.args), [['-R', file]], 'the file as one argument');
    assert.deepEqual(started()[0].env.filter((k) => /KEY|TOKEN|CUT0/.test(k)), [], 'no key goes with it');
    assert.equal(d.store.head().id, before, 'nothing is written');
    fs.writeFileSync(answer, JSON.stringify({ error: 1 }));
    assert.deepEqual((await show(body)).json, { none: true }, 'Finder could not be opened');
    assert.equal(started().length, 2);

    // Another file has taken its name; then there is none. Neither is shown.
    fs.copyFileSync(made['late.mp4'], file);
    for (const when of ['another file', 'no file']) {
      const gone = await show(body);
      assert.deepEqual([gone.status, gone.json.problems[0].fix], [404, 'The file is not there any more.'], when);
      assert.ok(!gone.text.includes(dir), 'no path in what is said');
      fs.rmSync(file, { force: true });
    }
    assert.equal(started().length, 2);
  } finally { await d.stop(); }
});

test('where no window may open, nothing is started and the page is told so', { timeout: 120000 }, async () => {
  const dir = tmpDir('finder-none');
  const folder = path.join(dir, 'Second day');
  await makeMedia(folder, ['late.mp4']);
  const d = await startTestDaemon('finder-none', { fcpWatch: false, claudeCode: false, chooser: { usual: true } });
  try {
    assert.equal((await ownerPost(d, 'ingest', { project: 'film', folder, title: 'Film' })).status, 201);
    await waitFor(() => d.store.jobSummary('film').idle, { timeoutMs: 120000 });
    const [clip] = (await boardGet(d, '/api/board/media?project=film')).json.assets;
    await ownerPost(d, 'hold', { project: 'film', asset: clip.id, hold: true });
    const r = await request(`http://127.0.0.1:${d.port}/api/owner/show-in-finder`, { method: 'POST', headers: board(d), body: { project: 'film', asset: clip.id } });
    assert.deepEqual([r.status, r.json], [200, { none: true }]);
  } finally { await d.stop(); }
});
