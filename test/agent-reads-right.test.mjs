// What an agent reads is right: the check of a version's movie reaches it, an upright clip is cropped
// to the face the picture step saw, and a place the person named is the place of the clips around it.
// Every film, clip and place here is made up, and each is written the way the programs write it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, tmpDir, ownerPost, boardGet, mint, tool } from './helpers.mjs';
import { makeMovie } from './movie-compare-made.mjs';
import { execFileSync } from 'node:child_process';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { computeShotCrop, loadShotSignals } from '../src/shots.mjs';
import { metaOfTags } from '../src/media.mjs';

const probe = extractorActor('probe', 'ffprobe', 'test');
const id = (n) => `a${n.toString(16).padStart(16, '0')}`;
const read = async (d, token, uri) => tool(d, token, 'read', { uri });

test('the check cut0 made of a followed version\'s movie is what an agent reads, and "passed" is said of a measured movie alone', async () => {
  const work = tmpDir('reads-work');
  const d = await startTestDaemon('reads-movie', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  try {
    d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
    d.store.recordAsset(probe, 'film', { id: id(1), path: '/media/kite.mov', type: 'video', probe: { duration: 10, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
    assert.equal((await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'Harbour' })).status, 201);
    assert.equal((await ownerPost(d, 'check', { project: 'film', measure: 'export.silence', text: 'no silent stretches in export' })).status, 201);
    assert.equal((await ownerPost(d, 'check', { project: 'film', measure: 'export.black', text: 'no black frames in export' })).status, 201);
    const save = (name, movie) => {
      fs.writeFileSync(path.join(work, `${name}.json`), JSON.stringify({ part: 'Harbour', version: name.split('-')[1], fps: 25, shots: [{ media: 'kite.mov', in: 1, out: 7 }] }));
      if (movie) fs.copyFileSync(movie, path.join(work, `${name}-preview.mp4`));
    };
    const media = tmpDir('reads-media');
    const hole = path.join(media, 'hole.mp4');
    execFileSync('ffmpeg', ['-nostdin', '-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=2:r=25', '-f', 'lavfi', '-i', 'sine=f=440:d=2',
      '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=2:r=25', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=2',
      '-f', 'lavfi', '-i', 'color=c=green:s=320x180:d=2:r=25', '-f', 'lavfi', '-i', 'sine=f=440:d=2',
      '-filter_complex', '[0:v][1:a][2:v][3:a][4:v][5:a]concat=n=3:v=1:a=1[v][a]', '-map', '[v]', '-map', '[a]',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', hole]);
    save('harbour-h1', hole);
    save('harbour-h2', makeMovie(media, 'whole', [{ pic: 'bars', s: 3, tone: 440 }, { pic: 'busy', s: 3, tone: 440 }]));
    save('harbour-h3', null);
    assert.equal((await ownerPost(d, 'work_folder', { project: 'film', folder: work, on: true })).status, 201);
    for (let i = 0; i < 3; i++) { d.workFolders.tick(); await d.workFolders.idle(); }
    const all = (await boardGet(d, '/api/board/work-folders?project=film')).json.versions;
    const of = (name) => all.find((v) => v.file === `${name}.json`);
    assert.ok(of('harbour-h1').movie_checks.kinds.silent_stretch >= 1, 'the check itself found silence');

    const token = await mint(d, 'cutter', ['read', 'propose']);
    const bad = (await read(d, token, `cut0://export-checks/film?version=${of('harbour-h1').branch}`)).json;
    assert.equal(bad.measured_file, true);
    assert.ok(bad.findings.some((f) => f.kind === 'silent_stretch') && bad.findings.some((f) => f.kind === 'black_frames'), JSON.stringify(bad.findings));
    assert.ok(bad.silent_stretches.length >= 1 && bad.black_frames.length >= 1);
    assert.equal(bad.total, bad.findings.length);
    assert.ok(!/passed/.test(bad.line), bad.line);

    // The list of what is wrong says so too: with a movie that was measured it is checked, with none it says why not.
    const said = async (name) => (await read(d, token, `cut0://problems/film/${of(name).branch}`)).json.checked.movie;
    assert.deepEqual([await said('harbour-h1'), await said('harbour-h3')], ['checked', 'not checked: cut0 has no finished movie of it']);

    const good = (await read(d, token, `cut0://export-checks/film?version=${of('harbour-h2').branch}`)).json;
    assert.deepEqual([good.measured_file, good.silent_stretches, good.black_frames], [true, [], []]);
    const none = (await read(d, token, `cut0://export-checks/film?version=${of('harbour-h3').branch}`)).json;
    assert.equal(none.measured_file, false);
    assert.match(none.line, /No movie of it was measured/);
    assert.ok(!/passed/.test(none.line), none.line);

    // The whole film names the version whose movie has something wrong; the owner's read says the same.
    const whole = (await read(d, token, 'cut0://export-checks/film')).json;
    assert.deepEqual([whole.movies.measured, whole.movies.with_findings, whole.movies.versions.map((x) => x.version)], [2, 1, [of('harbour-h1').branch]]);
    assert.ok(!/passed/.test(whole.line), whole.line);
    const owner = (await boardGet(d, `/api/board/export-checks?project=film&version=${of('harbour-h1').branch}`)).json;
    assert.equal(owner.silent_stretches.length, bad.silent_stretches.length);

    // A version or an export that is not there is refused, never said to be fine.
    assert.equal((await read(d, token, 'cut0://export-checks/film?version=b99999')).status, 404);
    assert.equal((await read(d, token, 'cut0://export-checks/film/x99999')).status, 404);
  } finally { await d.stop(); }
});

test('an upright clip is cropped to the faces the picture step saw, and nothing is said of faces when none was seen', async () => {
  const d = await startTestDaemon('reads-crop', { workFolders: false, claudeCode: false, fcpWatch: false });
  try {
    d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
    const tall = (n) => { d.store.recordAsset(probe, 'film', { id: id(n), path: `/media/tall-${n}.mov`, type: 'video', probe: { duration: 10, width: 1080, height: 1920, fps: 25, rate: '25' } }); return id(n); };
    const see = (asset, frames) => d.store.observe(d.store.startRun(extractorActor('vision', 'Vision', 'test'), 'film', { asset }), [{ name: 'vision.frames', about: { asset }, value: { frames } }]);
    const cropOf = (asset) => computeShotCrop(d.store.getAsset(asset), 1, 5, loadShotSignals(d.store.db, 'film', new Set([asset])).get(asset), null);
    const frame = (t, more) => ({ t, labels: [], people: 1, faces: more.face_boxes?.length ?? 0, ...more });

    // Low in the picture, where a cut at 40 percent of the height loses the head.
    const low = tall(2);
    see(low, [frame(2, { face_boxes: [{ box: [0.4, 0.7, 0.2, 0.12], yaw: 0.1 }] }), frame(3, { face_boxes: [{ box: [0.4, 0.72, 0.2, 0.12] }] })]);
    const c = cropOf(low);
    assert.deepEqual([c.anchor_source, c.faces_in_band], ['face_boxes', true]);
    assert.ok(c.normalized_box.y <= 0.7 && c.normalized_box.y + c.normalized_box.h >= 0.84, JSON.stringify(c.normalized_box));

    // Two faces that fit the band together: both stay in. Two that do not: it says so.
    const two = tall(3);
    see(two, [frame(2, { face_boxes: [{ box: [0.1, 0.1, 0.2, 0.1] }, { box: [0.6, 0.28, 0.2, 0.1] }] })]);
    assert.equal(cropOf(two).faces_in_band, true);
    const apart = tall(4);
    see(apart, [frame(2, { face_boxes: [{ box: [0.1, 0.05, 0.2, 0.1] }, { box: [0.6, 0.8, 0.2, 0.1] }] })]);
    assert.equal(cropOf(apart).faces_in_band, false);

    // No face: where the eye goes, and no word on faces.
    const look = tall(5);
    see(look, [frame(2, { saliency: [0.2, 0.6, 0.5, 0.2] })]);
    assert.deepEqual([cropOf(look).anchor_source, cropOf(look).band_center_y, cropOf(look).faces_in_band], ['saliency', 0.7, null]);
    assert.deepEqual([cropOf(tall(6)).anchor_source, cropOf(id(6)).faces_in_band], ['default_upper_mid', null]);
  } finally { await d.stop(); }
});

test('a place the person named is the place of its clips and of the clips around them, for an agent too once it is shared', async () => {
  const d = await startTestDaemon('reads-places', { workFolders: false, claudeCode: false, fcpWatch: false });
  try {
    d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
    const clip = (n, taken, at) => {
      d.store.recordAsset(probe, 'film', { id: id(n), path: `/media/c${n}.mov`, type: 'video', probe: { duration: 5, width: 1920, height: 1080, fps: 25, rate: '25' } });
      const m = metaOfTags({ 'com.apple.quicktime.creationdate': taken, ...(at ? { 'com.apple.quicktime.location.iso6709': at } : {}) }, []);
      d.store.observe(d.store.startRun(extractorActor('meta', 'ffprobe format tags', 'test'), 'film', { asset: id(n) }), [
        { name: 'meta.taken', about: { asset: id(n) }, value: { time: m.taken, day: m.taken.slice(0, 10) } }, ...(m.place ? [{ name: 'meta.place', about: { asset: id(n) }, value: m.place, class: 'N' }] : []),
      ]);
      return id(n);
    };
    const pier = clip(11, '2025-03-01T10:00:00+0000', '+12.3456+045.6789+010.000/');
    const near = clip(12, '2025-03-01T10:10:00+0000');
    const hill = clip(13, '2025-03-01T12:00:00+0000', '+13.1111+046.2222+010.000/');
    const nearHill = clip(14, '2025-03-01T12:05:00+0000');
    const token = await mint(d, 'cutter', ['read', 'propose']);
    const of = (r, a) => r.json.places.find((x) => x.asset === a);
    const agent = () => read(d, token, 'cut0://places/film');

    // Named by the person and kept to themselves: they read it, an agent is told there is one it may ask for.
    assert.equal((await ownerPost(d, 'name_place', { project: 'film', cell: '12.3,45.7', name: 'The Pier' })).status, 201);
    const owner = await boardGet(d, '/api/board/places?project=film');
    assert.deepEqual([of(owner, pier).place, of(owner, pier).source, of(owner, near).place, of(owner, near).inferred], ['The Pier', 'gps_named', 'The Pier', true]);
    const closed = await agent();
    assert.ok(!closed.text.includes('Pier') && !closed.text.includes('12.3'), closed.text);
    assert.deepEqual([of(closed, pier).place, of(closed, pier).source, of(closed, near).source], [null, 'not_told', 'not_told']);
    assert.match(closed.json.line, /ask them for it/);

    // Shared: an agent reads it, and a clip near the hill is not said to be at the pier.
    assert.equal((await ownerPost(d, 'name_place', { project: 'film', cell: '12.3,45.7', name: 'The Pier', class: 'D' })).status, 201);
    const open = await agent();
    assert.deepEqual([of(open, pier).place, of(open, near).place, of(open, near).inferred, of(open, near).inferred_from.asset], ['The Pier', 'The Pier', true, pier]);
    assert.deepEqual([of(open, hill).place, of(open, nearHill).place, of(open, nearHill).source], [null, null, 'not_told']);
    assert.ok(!open.text.includes('12.3') && !open.text.includes('13.1'), 'no position goes to an agent');
  } finally { await d.stop(); }
});
