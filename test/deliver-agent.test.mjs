// What an agent may do with the film file: ask for it and ask how it stands. It settles nothing, works
// in its own film alone, and learns no path, no file name and no part name it may not read.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DAEMON } from '../src/store.mjs';
import { tmpDir, ownerPost, mint, tool, request, bearer, waitFor } from './helpers.mjs';
import { makePart, startFilms, makeFilm, pickVersion, stands, makeIt, act } from './deliver-made.mjs';

let d;
let dir;
let lane;
before(async () => { dir = tmpDir('deliver-agent'); d = await startFilms('deliver-agent'); lane = await mint(d, 'lane-a', ['read', 'export']); });
after(async () => { await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
const at = (name) => path.join(dir, name);
const ask = (project, action, more = {}, token = lane) => tool(d, token, 'deliver', { project, action, ...more });
// No path, no file name, no name of a version, anywhere in an answer.
const plain = (r, ...secrets) => {
  for (const x of [dir, d.dataDir, '/made-up', '.mp4', '.mov', '"file"', '"folder"', '"label"', '"mark"', ...secrets]) assert.ok(!r.text.includes(x), `${x} in ${r.text}`);
  return r.json;
};

test('an agent asks for the film file and how it stands, and gets no path and no file name', async () => {
  const parts = await makeFilm(d, 'asked', [{ name: 'Harbour', seconds: 2 }, { name: 'Night', seconds: 2 }]);
  const files = { [parts[0].scene]: await makePart(at('first.mp4'), { frames: 50 }), [parts[1].scene]: await makePart(at('second.mp4'), { frames: 50 }) };
  const no = plain(await ask('asked', 'make'));
  assert.equal(no.status, 'waits');
  assert.deepEqual(no.problems.map((p) => p.line), ['Harbour: cut0 has no movie of the version that is in the film, and cannot make one, because the file of one of its shots is not on this Mac now. Export it and name the file.', 'Night: cut0 has no movie of the version that is in the film, and cannot make one, because the file of one of its shots is not on this Mac now. Export it and name the file.']);
  assert.equal(no.line, 'Nothing was made: 2 parts are not ready. What is not exported again, the person settles.');
  await makeIt(d, 'asked', { files });
  const is = plain(await ask('asked', 'status'));
  assert.deepEqual([is.status, is.film.parts.map((p) => [p.name, p.starts_at]), is.film.check.line], ['made', [['Harbour', '0:00'], ['Night', '0:02']], 'Nothing found.']);
  assert.match(plain(await ask('asked', 'make')).line, /^Nothing changed since the film file was made/);

  // A part exported again: the agent asks, and asks again while it is made. One film file is made.
  await pickVersion(d, 'asked', parts[1], [{ asset: parts[1].clip, in: 20, out: 22 }]);
  assert.deepEqual(plain(await ask('asked', 'make')).problems.map((p) => [p.part, p.kind]), [[2, 'older']]);
  await makePart(files[parts[1].scene], { frames: 50, hue: 90, settings: ['-bf', '0'] });
  const [a, b, c] = [plain(await ask('asked', 'make')), plain(await ask('asked', 'make')), plain(await ask('asked', 'status'))];
  assert.equal(a.status, 'queued');
  assert.equal(b.line, 'A film file is being made already.');
  assert.ok(['queued', 'being made'].includes(c.status));
  await waitFor(async () => (await stands(d, 'asked')).status === 'made');
  assert.equal(d.store.listJobs({ project: 'asked', ref: 'film', limit: 50 }).length, 2);
  assert.equal((await stands(d, 'asked')).film.by, 'lane-a');

  // A file that is gone is said without its name.
  fs.rmSync(files[parts[0].scene]);
  assert.equal(plain(await ask('asked', 'make'), 'first').problems[0].line, 'Harbour: its file is not there any more. Export it again.');
  assert.match((await act(d, 'make', { project: 'asked' })).json.problems[0].line, /its file first\.mp4 is not there any more/, 'the person is told which');
});

test('an agent settles nothing: loudness, limit, folder, phone copy and a part in the way are the person\'s', async () => {
  const parts = await makeFilm(d, 'settle', [{ name: 'Harbour', seconds: 2 }, { name: 'Night', seconds: 20 }]);
  const files = { [parts[0].scene]: await makePart(at('s1.mp4'), { frames: 50 }), [parts[1].scene]: await makePart(at('s2.mp4'), { frames: 500 }) };
  for (const more of [{ without: [parts[0].scene] }, { anyway: [parts[0].scene] }, { back: [parts[0].scene] }, { files }, { phone_mb: 5 }, { folder: dir }, { loudness: -10 }, { peak: 0 }, { most: 12 }, { level: false }]) {
    const r = await ask('settle', 'make', more);
    assert.equal(r.status, 403, r.text);
    assert.equal(r.json.problems[0].field, Object.keys(more)[0]);
    assert.match(r.json.problems[0].fix, /is the person's to say: ask them\./);
  }
  assert.equal((await ask('settle', 'make', { bogus: 1 })).status, 422);
  assert.equal((await ask('settle', 'stop')).status, 422);
  // Held footage is named by the part and its time alone, whoever exported it.
  await makeIt(d, 'settle', { files });
  assert.equal((await ownerPost(d, 'hold', { asset: parts[1].clip, hold: [[14, 17]], project: 'settle' })).status, 201);
  const r = plain(await ask('settle', 'make'), parts[1].clip);
  assert.deepEqual(r.problems, [{ scene: parts[1].scene, part: 2, name: 'Night', kind: 'held', line: 'Night: it plays footage the owner holds back, from 0:04 to 0:07 of the part. Take that footage out of the part.' }]);
  // The owner's own routes are closed to a lane's token.
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/owner/deliver/make`, { method: 'POST', body: { project: 'settle', without: [parts[1].scene] }, headers: bearer(lane) })).status >= 401, true);
});

test('it takes the export scope, and a chat bound to one film has that film alone', async () => {
  const reader = await mint(d, 'lane-r', ['read', 'propose']);
  for (const action of ['make', 'status']) assert.equal((await ask('asked', action, {}, reader)).status, 403);
  const minted = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'lane-bound', scopes: ['read', 'export'], project: 'settle' }, headers: bearer(d.leadToken) });
  assert.equal(minted.status, 201, minted.text);
  assert.equal((await ask('settle', 'status', {}, minted.json.token)).json.status, 'made');
  for (const action of ['make', 'status']) {
    // Another film is answered as one that is not there.
    const r = await ask('asked', action, {}, minted.json.token);
    const none = await ask('nowhere', action, {}, minted.json.token);
    assert.deepEqual([r.status, r.text], [404, none.text.replaceAll('nowhere', 'asked')]);
  }
});

test('a part whose name agents may not read is said by its number, in every line', async () => {
  d.store.createProject(DAEMON, { id: 'shy', title: 'Shy' });
  const parts = await makeFilm(d, 'shy', [{ name: 'Harbour', seconds: 2 }, { name: 'Grandma waits', seconds: 2 }]);
  assert.equal((await ownerPost(d, 'scene', { project: 'shy', action: 'rename', scene: parts[1].scene, name: 'Grandma waits', class: 'P' })).status, 201);
  const files = { [parts[0].scene]: await makePart(at('y1.mp4'), { frames: 50 }), [parts[1].scene]: await makePart(at('y2.mp4'), { frames: 50, size: '160x90' }) };
  assert.equal(plain(await ask('shy', 'make'), 'Grandma').problems[1].line, 'Part 2: cut0 has no movie of the version that is in the film, and cannot make one, because the file of one of its shots is not on this Mac now. Export it and name the file.');
  await makeIt(d, 'shy', { files, without: [parts[1].scene] });
  const r = plain(await ask('shy', 'status'), 'Grandma');
  assert.match(r.line, /without Part 2/);
  assert.equal((await ownerPost(d, 'setting', { project: 'shy', name: 'share.private', value: true })).status, 201);
  assert.match((await ask('shy', 'status')).json.line, /without Grandma waits/);
});

test('a film file that could not be made tells an agent so, and the person why', async () => {
  const parts = await makeFilm(d, 'stuck', [{ name: 'Harbour', seconds: 2 }]);
  const files = { [parts[0].scene]: await makePart(at('stuck-1.mp4'), { frames: 50 }) };
  const folder = path.join(d.dataDir, 'films', 'stuck');
  fs.mkdirSync(folder, { recursive: true, mode: 0o500 });
  try {
    assert.equal((await act(d, 'make', { project: 'stuck', files })).status, 202);
    await waitFor(async () => !['queued', 'being made'].includes((await stands(d, 'stuck')).status));
    const his = await stands(d, 'stuck');
    assert.match(his.line, /^The film file could not be made: .*permission denied/i);
    const its = plain(await ask('stuck', 'status'), 'ermission');
    assert.equal(its.line, 'The film file could not be made, for a reason the person can read on the board.');
    assert.equal(its.failed, its.line);
  } finally { fs.chmodSync(folder, 0o700); }
  // The same request goes through once that is put right.
  assert.equal(plain(await ask('stuck', 'make')).status, 'queued');
  await waitFor(async () => (await stands(d, 'stuck')).status === 'made');
});

test('the two exports say in their first words which is for the editor and which is for watching', async () => {
  const { TOOLS } = await import('../src/mcp.mjs');
  const of = (name) => TOOLS.find((t) => t.name === name).description;
  assert.match(of('export_fcpxml'), /^For the editor: /);
  assert.match(of('deliver'), /^For watching: /);
});
