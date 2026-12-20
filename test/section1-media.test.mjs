import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, request, boardGet, ownerPost, bearer, mint, tool } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';

test('media film use, version ranges, names, folders and tags, and music.timing', async () => {
  const dir = tmpDir('sec1-media');
  const day1Dir = path.join(dir, 'footage', 'day1');
  const day2Dir = path.join(dir, 'footage', 'day2');
  const m1 = await makeMedia(day1Dir, ['clip2398.mov', 'clip30.mp4']);
  const m2 = await makeMedia(day2Dir, ['clip25.mov', 'still.jpg']);
  const idA = (await contentId(m1['clip2398.mov'])).id;
  const idB = (await contentId(m1['clip30.mp4'])).id;
  const idC = (await contentId(m2['clip25.mov'])).id;
  const idStill = (await contentId(m2['still.jpg'])).id;
  const idSongOk = 'a' + '11'.repeat(8);
  const idSongNoBeat = 'a' + '22'.repeat(8);
  const seqOther = sequenceAssetId('other-seq');

  const d = await startTestDaemon('sec1-d');
  try {
    d.store.createProject(DAEMON, { id: 'reel' });
    d.store.addFolder(DAEMON, 'reel', { path: path.join(dir, 'footage') });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'reel', { id: idA, path: m1['clip2398.mov'], type: 'video', probe: { duration: 10, rate: '24000/1001' } });
    d.store.recordAsset(probe, 'reel', { id: idB, path: m1['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30' } });
    d.store.recordAsset(probe, 'reel', { id: idC, path: m2['clip25.mov'], type: 'video', probe: { duration: 10, rate: '25' } });
    d.store.recordAsset(probe, 'reel', { id: idStill, path: m2['still.jpg'], type: 'image', probe: { width: 640, height: 360 } });
    d.store.recordAsset(probe, 'reel', { id: idSongOk, path: path.join(day2Dir, 'anthem.wav'), type: 'audio', probe: { duration: 120 } });
    d.store.recordAsset(probe, 'reel', { id: idSongNoBeat, path: path.join(day2Dir, 'ambient.wav'), type: 'audio', probe: { duration: 120 } });
    d.store.recordAsset(probe, 'reel', { id: seqOther, path: 'fcp://library/l1/project/other-seq', reference: true, type: 'sequence', probe: { duration: 6, duration_exact: '6', rate: '25' } });

    // Put idC in an unchosen FCP timeline so used=used while film=out!
    const fcpRun = d.store.startRun(extractorActor(EXTRACTOR, TOOL, 'test'), 'reel', { params: { library: 'l1' } });
    d.store.observe(fcpRun, [
      { name: 'fcp.sequence', about: { asset: seqOther, in: null, out: null }, value: { project: 'other-seq', fps: 25, frame_duration: '1/25', duration: 6 } },
      { name: 'fcp.placement', about: { asset: seqOther, in: '0', out: '4' }, value: { item: 'i1', kind: 'clip', lane: 0, connected_to: null, sources: [], files: [`cut0://range/${idC}/1-5`], roles: ['video'], enabled: true } },
      { name: 'fcp.use', about: { asset: idC, in: '1', out: '5' }, value: { sequence: seqOther, at: '0', duration: '4' } },
    ]);

    // Music timing: idSongOk has beats, idSongNoBeat has empty beats (no steady beat).
    const rMus1 = d.store.startRun(extractorActor('music', 'cut0', 'test'), 'reel', { asset: idSongOk });
    d.store.observe(rMus1, [{ name: 'music.beats', value: { beats: [0.5, 1.0, 1.5], downbeats: [0.5] } }]);
    const rMus2 = d.store.startRun(extractorActor('music', 'cut0', 'test'), 'reel', { asset: idSongNoBeat });
    d.store.observe(rMus2, [{ name: 'music.beats', value: { beats: [], downbeats: [] } }]);

    // Create two scenes and branches: pick v1 (idA) on Opening; leave v2 (idB) and vSeq (seqOther) unpicked.
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Opening' })).status, 201);
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Middle' })).status, 201);
    const story0 = await boardGet(d, '/api/board/story?project=reel');
    const scOpen = story0.json.film.children.find((s) => s.name === 'Opening').id;
    const scMid = story0.json.film.children.find((s) => s.name === 'Middle').id;

    const lane = await mint(d, 'lane-s1', ['read', 'propose']);
    const prop = await tool(d, lane, 'propose', {
      project: 'reel',
      branches: [
        { scene: scOpen, label: 'v1-picked', rationale: 'uses A twice', ranges: [{ asset: idA, in: 1, out: 3 }, { asset: idA, in: 5, out: 7 }] },
        { scene: scOpen, label: 'v2-alt', rationale: 'uses B', ranges: [{ asset: idB, in: 2, out: 6 }] },
        { scene: scOpen, label: 'v3-seq', rationale: 'uses seq', ranges: [{ asset: seqOther, in: 0, out: 4 }] },
        { scene: scMid, label: 'mid-v1', rationale: 'uses B in middle', ranges: [{ asset: idB, in: 0, out: 1 }] },
      ],
    });
    assert.equal(prop.status, 201, prop.text);
    const [bV1, bV2, bV3, bMid] = prop.json.records.branches;
    assert.equal((await ownerPost(d, 'story_pick', { project: 'reel', choice: `versions:${scOpen}`, option: bV1 })).status, 201);

    // 1.1 Film use on media read + film=in|out + used vs film distinction + 1.5 name + music.timing.
    const medAll = await boardGet(d, '/api/board/media?project=reel');
    assert.equal(medAll.status, 200, medAll.text);
    const byId = new Map(medAll.json.assets.map((a) => [a.id, a]));
    const aRow = byId.get(idA);
    const bRow = byId.get(idB);
    const cRow = byId.get(idC);
    assert.equal(aRow.name, 'clip2398.mov');
    assert.equal(bRow.name, 'clip30.mp4');
    assert.equal(cRow.name, 'clip25.mov');
    assert.ok(aRow.film, 'idA plays in the film');
    assert.ok(Math.abs(aRow.film.s - 4.004) < 1e-5, `expected NTSC-snapped ~4.004 s, got ${aRow.film.s}`);
    assert.equal(aRow.film.ranges.length, 2);
    assert.equal(aRow.film.uses.length, 2);
    assert.equal(aRow.film.uses[0].scene, scOpen);
    assert.equal(aRow.film.uses[0].version, bV1);
    assert.equal(aRow.film.uses[0].at_s, 0);
    assert.ok(Math.abs(aRow.film.uses[1].at_s - 2.002) < 1e-5);
    assert.equal(bRow.film, null, 'unpicked v2 does not count as in the film');
    assert.equal(cRow.film, null, 'unchosen FCP timeline does not count as in the film');
    assert.equal(cRow.uses, 1, 'existing used/uses count still reflects FCP timelines');
    assert.ok(byId.get(idSongOk).has.includes('music.timing'));
    assert.ok(!byId.get(idSongNoBeat).has.includes('music.timing'));

    const medIn = await boardGet(d, '/api/board/media?project=reel&film=in');
    assert.deepEqual(medIn.json.assets.map((a) => a.id), [idA]);
    const medOut = await boardGet(d, '/api/board/media?project=reel&film=out');
    assert.ok(!medOut.json.assets.some((a) => a.id === idA));
    assert.ok(medOut.json.assets.some((a) => a.id === idC));
    assert.deepEqual(medAll.json.facets.film.find((x) => x.value === 'in')?.count, 1);

    // 1.2 A version's ranges via /api/board/scene?version=<branch id> and cut0://scene/...
    const scAlt = await boardGet(d, `/api/board/scene?project=reel&scene=${scOpen}&version=${bV2}`);
    assert.equal(scAlt.status, 200, scAlt.text);
    assert.equal(scAlt.json.version, bV2);
    assert.equal(scAlt.json.duration_s, 4);
    assert.equal(scAlt.json.ranges.length, 1);
    assert.equal(scAlt.json.ranges[0].file, idB);

    const scSeq = await boardGet(d, `/api/board/scene?project=reel&scene=${scOpen}&version=${bV3}`);
    assert.equal(scSeq.status, 200, scSeq.text);
    assert.equal(scSeq.json.version, bV3);
    assert.equal(scSeq.json.ranges.length, 1);
    assert.equal(scSeq.json.ranges[0].file, idC);

    // Cross-scene version refused with 404.
    const wrongScene = await boardGet(d, `/api/board/scene?project=reel&scene=${scOpen}&version=${bMid}`);
    assert.equal(wrongScene.status, 404);

    // Agent cut0://scene with version respects holds.
    assert.equal((await ownerPost(d, 'hold', { project: 'reel', asset: idB, hold: true })).status, 201);
    const agScene = await request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent(`cut0://scene/reel/${scOpen}?version=${bV2}`)}`, { headers: bearer(lane) });
    assert.equal(agScene.status, 200, agScene.text);
    assert.equal(agScene.json.ranges[0].withheld, 'about media the owner holds');
    assert.equal(agScene.json.ranges[0].file, undefined);

    // 1.6 Folders route, facet, and filter (by id and by path).
    const fRes = await boardGet(d, '/api/board/folders?project=reel');
    assert.equal(fRes.status, 200, fRes.text);
    const fDay1 = fRes.json.folders.find((f) => f.name === 'day1');
    const fDay2 = fRes.json.folders.find((f) => f.name === 'day2');
    const fRoot = fRes.json.folders.find((f) => f.name === 'footage');
    assert.ok(fDay1 && fDay2 && fRoot, JSON.stringify(fRes.json.folders));
    assert.equal(fDay1.count, 2);
    assert.equal(fDay2.count, 4);
    assert.equal(fRoot.count, 6);

    const byFolderId = await boardGet(d, `/api/board/media?project=reel&folder=${fDay1.id}`);
    assert.deepEqual(byFolderId.json.assets.map((a) => a.id).sort(), [idA, idB].sort());
    const byFolderPath = await boardGet(d, `/api/board/media?project=reel&folder=${encodeURIComponent(fDay1.path)}`);
    assert.deepEqual(byFolderPath.json.assets.map((a) => a.id).sort(), [idA, idB].sort());

    // 1.7 Owner tags: tag, untag, facet, filter, record read, and rebuildViews parity.
    assert.equal((await ownerPost(d, 'tag', { project: 'reel', asset: idA, tag: 'Favourite' })).status, 201);
    assert.equal((await ownerPost(d, 'tag', { project: 'reel', asset: idA, tag: 'hero' })).status, 201);
    assert.equal((await ownerPost(d, 'tag', { project: 'reel', asset: idB, tag: 'reject' })).status, 201);

    const favs = await boardGet(d, '/api/board/media?project=reel&tag=favourite');
    assert.deepEqual(favs.json.assets.map((a) => a.id), [idA]);
    assert.deepEqual(favs.json.assets[0].tags, ['favourite', 'hero']);
    assert.ok(favs.json.facets.tag.some((t) => t.value === 'favourite' && t.count === 1));
    assert.ok(favs.json.facets.tag.some((t) => t.value === 'reject' && t.count === 1));

    const recA = await boardGet(d, `/api/board/asset/${idA}/record?project=reel`);
    assert.equal(recA.status, 200);
    assert.equal(recA.json.name, 'clip2398.mov');
    assert.deepEqual(recA.json.tags, ['favourite', 'hero']);
    assert.ok(Math.abs(recA.json.film.s - 4.004) < 1e-5);

    assert.equal((await ownerPost(d, 'untag', { project: 'reel', asset: idA, tag: 'hero' })).status, 201);
    const afterUntag = await boardGet(d, '/api/board/media?project=reel&tag=hero');
    assert.equal(afterUntag.json.assets.length, 0);

    // Rebuild views preserves tags identically.
    const rebuilt = d.store.rebuildViews();
    assert.deepEqual(rebuilt.changed, []);
    assert.deepEqual(d.store.assetTags('reel', idA), ['favourite']);
    assert.deepEqual(d.store.assetTags('reel', idB), ['reject']);
  } finally {
    await d.stop();
  }
});
