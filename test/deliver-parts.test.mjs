// What a film file may be made of: held footage never, the movie saved with a followed version, and a
// part the person leaves out.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { tmpDir, ownerPost } from './helpers.mjs';
import { makePart, startFilms, makeFilm, pickVersion, act, stands, finished, makeIt, pictureMarks } from './deliver-made.mjs';

let d;
let dir;
before(async () => {
  dir = tmpDir('deliver-parts');
  d = await startFilms('deliver-parts', { workFoldersSettleMs: 0 });
});
after(async () => { await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
const at = (name) => path.join(dir, name);
const ok = (r, n = 201) => { assert.equal(r.status, n, r.text); return r.json; };

test('a part that plays held footage is refused with the place, and can only be left out', async () => {
  const parts = await makeFilm(d, 'held', [{ name: 'Harbour', seconds: 2 }, { name: 'Night', seconds: 20 }]);
  const files = { [parts[0].scene]: await makePart(at('h1.mp4'), { frames: 50 }), [parts[1].scene]: await makePart(at('h2.mp4'), { frames: 500 }) };
  const v = await makeIt(d, 'held', { files });
  // Its version plays the clip from 10 s to 30 s: 14 to 17 s of the clip are 4 to 7 s of the part.
  ok(await ownerPost(d, 'hold', { asset: parts[1].clip, hold: [[14, 17]], project: 'held' }));
  const s = await stands(d, 'held');
  assert.match(s.line, /Night plays footage that is held back now: the film file still shows it\. Delete that file, or make the film again\./);
  for (const body of [{}, { anyway: [parts[1].scene] }]) {
    const r = await act(d, 'make', { project: 'held', ...body });
    assert.equal(r.status, 409);
    assert.deepEqual(r.json.problems.map((p) => [p.part, p.kind, p.can]), [[2, 'held', ['without']]]);
    assert.equal(r.json.problems[0].line, 'Night: it plays footage the owner holds back, from 0:04 to 0:07 of the part. Take that footage out of the part, or release it, or go on without it.');
  }
  const without = await makeIt(d, 'held', { without: [parts[1].scene] });
  assert.equal(without.film.parts.length, 1);
  assert.equal(without.film.file, v.film.file, 'the film that showed it is gone with it');
  assert.equal((await pictureMarks(without.film.file)).length, 50);
  // Taken back, and released: the part is in the film again.
  ok(await ownerPost(d, 'release', { asset: parts[1].clip }));
  assert.equal((await act(d, 'look', { project: 'held', back: [parts[1].scene] })).json.parts.length, 2);
});

test('a film file that was made is told to show held footage, whatever its part became since', async () => {
  const parts = await makeFilm(d, 'shown', [{ name: 'Harbour', seconds: 2 }, { name: 'Night', seconds: 2 }]);
  const files = { [parts[0].scene]: await makePart(at('s1.mp4'), { frames: 50 }), [parts[1].scene]: await makePart(at('s2.mp4'), { frames: 50 }) };
  await makeIt(d, 'shown', { files });
  // Night plays another stretch now, and the one it played when the film was made is held.
  await pickVersion(d, 'shown', parts[1], [{ asset: parts[1].clip, in: 40, out: 42 }]);
  assert.match((await stands(d, 'shown')).line, /Night has another cut in the film now\.$/);
  ok(await ownerPost(d, 'hold', { asset: parts[1].clip, hold: [[11, 11.5]], project: 'shown' }));
  const s = await stands(d, 'shown');
  assert.match(s.line, /Night plays footage that is held back now: the film file still shows it\./);
  assert.ok(!JSON.stringify(s).includes('"shows"'));
  // The new cut plays none of it: exported again, it may be in the film.
  await makePart(files[parts[1].scene], { frames: 50, hue: 50 });
  assert.equal((await makeIt(d, 'shown')).film.since.length, 0);
});

test('a part the person leaves out stays out until it is taken back or has another cut', async () => {
  const parts = await makeFilm(d, 'left', [{ name: 'Harbour', seconds: 2 }, { name: 'Night', seconds: 2 }]);
  const files = { [parts[0].scene]: await makePart(at('e1.mp4'), { frames: 50 }), [parts[1].scene]: await makePart(at('e2.mp4'), { frames: 50 }) };
  const names = async (body = {}) => (await act(d, 'look', { project: 'left', ...body })).json.parts.map((p) => p.name);
  await makeIt(d, 'left', { files, without: [parts[1].scene] });
  assert.deepEqual(await names(), ['Harbour']);
  assert.deepEqual(await names({ back: [parts[1].scene] }), ['Harbour', 'Night']);
  assert.deepEqual(await names(), ['Harbour'], 'looking settles nothing');
  await pickVersion(d, 'left', parts[1], [{ asset: parts[1].clip, in: 40, out: 42 }]);
  await makePart(files[parts[1].scene], { frames: 50 });
  assert.deepEqual(await names(), ['Harbour', 'Night']);
});

test('footage held while the film is being made does not end up in it', async () => {
  const parts = await makeFilm(d, 'late', [{ name: 'Harbour', seconds: 2 }, { name: 'Night', seconds: 2 }]);
  const files = { [parts[0].scene]: await makePart(at('l1.mp4'), { frames: 50 }), [parts[1].scene]: await makePart(at('l2.mp4'), { frames: 50, settings: ['-bf', '0'] }) };
  assert.equal((await act(d, 'make', { project: 'late', files })).status, 202);
  ok(await ownerPost(d, 'hold', { asset: parts[0].clip, hold: true, project: 'late' }));
  const v = await finished(d, 'late');
  assert.equal(v.status, 'failed');
  assert.match(v.failed, /^Harbour plays footage the owner holds back, from 0:00 to 0:02 of the part: no film file was made\.$/);
  const folder = path.join(d.dataDir, 'films', 'late');
  assert.deepEqual(fs.existsSync(folder) ? fs.readdirSync(folder) : [], [], 'nothing is left of it');
  // A file the owner holds by its path is refused too.
  ok(await ownerPost(d, 'release', { asset: parts[0].clip }));
  d.store.hold(DAEMON, { path: fs.realpathSync(files[parts[1].scene]), hold: true, project: 'late' });
  assert.deepEqual((await act(d, 'make', { project: 'late' })).json.problems.map((p) => [p.part, p.kind]), [[2, 'held']]);
});

test('the movie saved with a followed version is the part\'s file, until its version changes', async () => {
  const work = at('work');
  fs.mkdirSync(work);
  d.store.createProject(DAEMON, { id: 'follow', title: 'Followed' });
  ok(await ownerPost(d, 'scene', { project: 'follow', action: 'add', name: 'Opening' }));
  const clip = 'a00000000000000f1';
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'follow', { id: clip, path: '/made-up/wide.mov', type: 'video', probe: { duration: 100, rate: '25', width: 320, height: 180 } });
  ok(await ownerPost(d, 'work_folder', { project: 'follow', folder: work, on: true }));
  const save = (s) => fs.writeFileSync(path.join(work, 'opening-v1.json'), JSON.stringify({ part: 'Opening', version: 'v1', shots: [{ media: 'wide.mov', in: 1, out: 1 + s, what: 'the wide' }] }));
  const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
  const movie = path.join(work, 'opening-v1-preview.mp4');
  await makePart(movie, { frames: 50 });
  save(2);
  await look();
  const scene = d.store.sceneRows('follow').find((r) => r.name === 'Opening').id;
  const version = (await d.workFolders.status()).versions.find((v) => v.project === 'follow').branch;
  ok(await ownerPost(d, 'version', { project: 'follow', scene, label: 'other', ranges: [{ asset: clip, in: 0, out: 1 }] }));
  const other = d.store.listBranches({ project: 'follow' }).find((b) => b.label === 'other').id;
  const pick = () => ownerPost(d, 'precedent', { project: 'follow', kind: 'pick', scene, branches: [version, other], pick: version, text: 'this one' });
  ok(await pick());
  const r = await act(d, 'look', { project: 'follow' });
  assert.deepEqual(r.json.problems, [], r.text);
  assert.equal(r.json.parts[0].file, movie);

  // The version changes and its movie does not: the film plays it as it was picked, and the movie is still of that.
  await new Promise((done) => { setTimeout(done, 1100); });
  save(3);
  await look();
  assert.deepEqual((await act(d, 'look', { project: 'follow' })).json.problems, [], 'the film plays the version as it was picked');
  ok(await pick());
  const late = await act(d, 'look', { project: 'follow' });
  assert.deepEqual(late.json.problems.map((p) => p.kind), ['older']);
  assert.match(late.json.problems[0].line, /^Opening: its file was made at .*, before the version that is in the film/);
  // Exported again: nothing stands in the way.
  await makePart(movie, { frames: 75 });
  await look();
  assert.deepEqual((await act(d, 'look', { project: 'follow' })).json.problems, []);
  // Picked again at two seconds' length while the movie is of three: made after the version had changed.
  save(2);
  await look();
  ok(await pick());
  save(3);
  fs.utimesSync(movie, new Date(), new Date(Date.now() + 1000));
  await look();
  assert.deepEqual((await act(d, 'look', { project: 'follow' })).json.problems.map((p) => p.kind), ['newer']);
});
