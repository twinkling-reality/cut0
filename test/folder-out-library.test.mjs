// A folder taken out of a film that a Final Cut library is connected to as well. The library names the same
// clips a second time: such an entry goes out and comes back with its clip, for the page and for agents,
// a clip that is used in a timeline stays with its entry, and a later read of the library, as after each
// backup Final Cut makes, brings nothing back by itself. The library and the clips are made here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeMedia, startTestDaemon, request, board, boardGet, ownerPost, bearer, mint, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { makeLibrary, IDS } from './fcp-library.mjs';
import { mediaAssetId } from '../src/fcp/connector.mjs';
import { contentId } from '../src/media.mjs';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';

let d;
let agent;
const dir = tempDir('folder-out-library');
const folder = path.join(dir, 'shot-in-spring');
const second = path.join(dir, 'songs');
const ids = {};
const entry = { m1: mediaAssetId(IDS.m1), m2: mediaAssetId(IDS.m2), still: mediaAssetId(IDS.still) };
Object.assign(entry, { n1: entry.m1, n2: entry.m2, song: mediaAssetId('D4'.repeat(16)) });
let files;
let others;
const ok = (r, status = 201) => { assert.equal(r.status, status, `${r.status} ${r.text}`); return r.json; };
const idle = (project = 'film') => waitFor(() => d.store.jobSummary(project).idle, { timeoutMs: 240000, everyMs: 50 });
const readLibrary = async (name, opts = {}, project = 'film') => {
  const bundle = makeLibrary(path.join(dir, name, 'Library.fcpbundle'), { media: files, ...opts });
  const r = ok(await request(`http://127.0.0.1:${d.port}/api/import/fcp`, { method: 'POST', headers: bearer(d.leadToken), body: { project, bundle } }));
  await idle(project);
  return r;
};
const media = async (sources, project = 'film') => ok(await boardGet(d, `/api/board/media?project=${project}&sources=${sources}&limit=24&offset=0`), 200);
const onPage = async (project) => (await media('all', project)).assets.map((a) => a.id).sort();
const forAgents = async (project = 'film') => ok(await tool(d, agent, 'find', { type: 'asset', project }), 200).items.filter((x) => !x.line.startsWith('sequence')).map((x) => x.id).sort();
const agentReads = (uri) => request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(agent) });
// These clips, each with what the library calls it.
const both = (...names) => names.flatMap((k) => [ids[k], entry[k]]).sort();
// And the picture the second library has no file of: it is of no folder, so no folder takes it out.
const withStill = (...names) => [...both(...names), entry.still].sort();
const leaving = async (project, of = folder) => ok(await request(`http://127.0.0.1:${d.port}/api/owner/leaving`, { method: 'POST', body: { project, folder: of }, headers: board(d) }), 200);
const places = () => d.store.db.prepare('SELECT asset, path, event FROM main.asset_paths ORDER BY event').all().map((r) => ({ ...r }));

before(async () => {
  const made = await makeMedia(folder, ['clip2398.mov', 'clip30.mp4', 'still.jpg']);
  files = { m1: made['clip2398.mov'], m2: made['clip30.mp4'], still: made['still.jpg'] };
  const more = await makeMedia(second, ['clip25.mov', 'held.mp4', 'tone.wav']);
  others = { m1: more['clip25.mov'], m2: more['held.mp4'], song: more['tone.wav'] };
  for (const [k, f] of Object.entries({ ...files, n1: others.m1, n2: others.m2, song: others.song })) ids[k] = (await contentId(f)).id;
  d = await startTestDaemon('folder-out-library', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), fcpWatch: false, fcpBases: false, claudeCode: false, workFolders: false, backup: false });
  ok(await ownerPost(d, 'ingest', { project: 'film', folder, title: 'A made-up film' }));
  await idle();
  agent = await mint(d, 'reader', ['read']);
});
after(async () => { await d?.stop(); });

test('what a library calls a clip goes out with it and is back with it, and a clip in a timeline stays', async () => {
  await readLibrary('One');
  assert.deepEqual([await onPage(), await forAgents()], [both('m1', 'm2', 'still'), both('m1', 'm2', 'still')]);
  const whole = await media('all');
  assert.deepEqual(await leaving('film'), { name: 'shot-in-spring', clips: 3, stay: 2, shared: 0 });

  ok(await ownerPost(d, 'take_out', { project: 'film', folder }));
  assert.deepEqual([await onPage(), await forAgents()], [both('m1', 'm2'), both('m1', 'm2')]);
  for (const id of both('still')) {
    const r = await agentReads(`cut0://asset/${id}`);
    assert.equal(r.status, 410);
    assert.match(r.text, /the owner took the folder it came from out/);
  }
  const film = await agentReads('cut0://project/film');
  for (const id of both('still')) assert.equal(film.text.includes(id), false);

  // Final Cut makes a backup every quarter of an hour, and cut0 reads each: the library has the clip still.
  const [was, jobs] = [places(), d.store.db.prepare('SELECT count(*) AS n FROM main.jobs').get().n];
  const again = await readLibrary('Two', { v2: true });
  assert.equal(again.unchanged, false);
  assert.deepEqual([await onPage(), await forAgents()], [both('m1', 'm2'), both('m1', 'm2')]);
  assert.deepEqual([places(), d.store.db.prepare('SELECT count(*) AS n FROM main.jobs').get().n], [was, jobs], 'nothing is copied, written down or looked at again');

  ok(await ownerPost(d, 'ingest', { project: 'film', folder }));
  await idle();
  assert.deepEqual((await media('all')).assets.map((a) => [a.id, a.name, a.uses]), whole.assets.map((a) => [a.id, a.name, a.uses]), 'the same clips, names and uses in the same order');
  assert.deepEqual(await forAgents(), both('m1', 'm2', 'still'));
});

test('a library connected while the folder is out brings the clips of its timelines, and one it begins to use', async () => {
  ok(await ownerPost(d, 'ingest', { project: 'later', folder, title: 'Another made-up film' }));
  await idle('later');
  ok(await ownerPost(d, 'take_out', { project: 'later', folder }));
  assert.deepEqual(await onPage('later'), []);
  const read = await readLibrary('Three', {}, 'later');
  assert.deepEqual([await onPage('later'), await forAgents('later')], [both('m1', 'm2'), both('m1', 'm2')]);

  // A read in which the still is in a timeline and the two others are in none.
  const library = JSON.parse(d.store.db.prepare('SELECT params FROM main.runs WHERE id = ?').get(read.run).params).library;
  const run = d.store.startRun(extractorActor('fcp-library', 'fcp-connector', 'made'), 'later', { params: { library } });
  d.store.observe(run, [{ name: 'fcp.use', about: { asset: ids.still, in: null, out: null }, value: { sequence: 'a0000000000000001', item: 'made-up' } }]);
  assert.deepEqual([await onPage('later'), await forAgents('later')], [both('still'), both('still')]);
});

test('a clip the library brought in before its folder was added stays when the folder goes, as it was before', async () => {
  d.store.createProject(DAEMON, { id: 'first', title: 'The library came first' });
  await readLibrary('Four', { media: others }, 'first');
  const was = await onPage('first');
  assert.deepEqual(was, withStill('n1', 'n2', 'song'));
  ok(await ownerPost(d, 'ingest', { project: 'first', folder: second }));
  await idle('first');
  assert.deepEqual(await leaving('first', second), { name: 'songs', clips: 0, stay: 0, shared: 0 }, 'none leaves, and no other folder of the film has them');
  ok(await ownerPost(d, 'take_out', { project: 'first', folder: second }));
  assert.deepEqual([await onPage('first'), await forAgents('first')], [was, was]);
});

test('a version that names a clip as the library calls it keeps the clip', async () => {
  ok(await ownerPost(d, 'ingest', { project: 'song', folder: second, title: 'A film with a song' }));
  await idle('song');
  await readLibrary('Five', { media: others }, 'song');
  const b = d.store.addBranch(agentActor('cutter'), 'song', { scene: 'film', label: 'ends on the song', rationale: 'made up', ranges: [{ asset: entry.song, in: 1, out: 2 }] });
  ok(await ownerPost(d, 'take_out', { project: 'song', folder: second }));
  assert.deepEqual([await onPage('song'), await forAgents('song')], [withStill('n1', 'n2', 'song'), withStill('n1', 'n2', 'song')]);
  ok(await ownerPost(d, 'verdict', { target: b.id, verdict: 'cut' }));
  assert.deepEqual([await onPage('song'), await forAgents('song')], [withStill('n1', 'n2'), withStill('n1', 'n2')]);
});
