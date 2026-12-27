// The owner's media views, on synthetic media: what each file says about itself (camera, when,
// where) read at ingest and for files ingested before; facets by day, device, place, kind, held
// state, use in the film, sequence and observation type, each also a filter; one asset's whole
// record in one call; and the place kept from agents (class N).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir, makeMedia, startTestDaemon, request, bearer, boardGet, ownerPost, tool, mint, withExif, setMp4Encoder } from './helpers.mjs';
import { cameraWrote, contentId, metaOfTags, iso6709, cameraOfStreams } from '../src/media.mjs';
import { mediaAssetId, sequenceAssetId } from '../src/fcp/connector.mjs';
import { extractorActor, DAEMON, LATER_TIER } from '../src/store.mjs';
import { makeLibrary, IDS } from './fcp-library.mjs';

const ff = promisify(execFile);
let dir;
let d;
const ids = {};
const files = {};
const media = (q = '') => boardGet(d, `/api/board/media?project=views${q}`);
const facet = (r, f) => Object.fromEntries(r.json.facets[f].map((x) => [x.value, x.count]));

before(async () => {
  dir = tmpDir('media-views');
  const folder = path.join(dir, 'Footage');
  const made = await makeMedia(path.join(dir, 'gen'), ['clip30.mp4', 'tone.wav', 'still.jpg']);
  fs.mkdirSync(folder, { recursive: true });
  files.mov = path.join(folder, 'camera.mov');
  await ff('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-movflags', 'use_metadata_tags', '-metadata', 'com.apple.quicktime.make=TestMake', '-metadata', 'com.apple.quicktime.model=Test Camera 1',
    '-metadata', 'com.apple.quicktime.location.ISO6709=+12.3456-045.6789+010.000/', '-metadata', 'com.apple.quicktime.creationdate=2025-03-01T10:20:30+0530', files.mov]);
  files.jpg = path.join(folder, 'photo.jpg');
  fs.writeFileSync(files.jpg, withExif(fs.readFileSync(made['still.jpg']), { make: 'ExifMake', model: 'Exif Camera', taken: '2025:03:02 08:00:00', offset: '+05:30', lat: -10.5, lon: 20.2, alt: 3 }));
  files.mp4 = path.join(folder, 'plain.mp4');
  fs.copyFileSync(made['clip30.mp4'], files.mp4);
  files.wav = path.join(folder, 'tone.wav');
  fs.copyFileSync(made['tone.wav'], files.wav);
  for (const [k, f] of Object.entries(files)) ids[k] = (await contentId(f)).id;
  d = await startTestDaemon('media-views', { dataDir: path.join(dir, 'data') });
  const r = await tool(d, d.leadToken, 'ingest', { project: 'views', folder, title: 'Views' });
  assert.equal(r.status, 200, r.text);
  await d.ingest.idle();
  // A library whose clips use the movie and the plain clip.
  const live = makeLibrary(path.join(dir, 'Library.fcpbundle'), { media: { m1: files.mov, m2: files.mp4 } });
  const imp = await request(`${d.api}/api/import/fcp`, { method: 'POST', headers: bearer(d.leadToken), body: { project: 'views', bundle: live } });
  assert.equal(imp.status, 201, imp.text);
});
after(async () => { await d?.stop(); });

test('what a file says about itself, from ffprobe tags and from ImageIO', async () => {
  assert.deepEqual(metaOfTags({ 'com.apple.quicktime.make': 'A', 'com.apple.quicktime.model': 'B', 'com.apple.quicktime.location.ISO6709': '-33.8650+151.2094+005.000/' }),
    { camera: { make: 'A', model: 'B', software: null }, taken: null, place: { lat: -33.865, lon: 151.2094, alt: 5 } });
  assert.deepEqual(metaOfTags({ location: '+01.5000-002.2500/', encoder: 'x' }).place, { lat: 1.5, lon: -2.25 });
  assert.equal(iso6709('+95.0+010.0/'), null, 'a latitude past the pole is no place');
  const still = await d.extractor.meta(files.jpg);
  assert.deepEqual(still, { make: 'ExifMake', model: 'Exif Camera', taken: '2025-03-02T08:00:00+05:30', place: { lat: -10.5, lon: 20.2, alt: 3 } });
  const meta = d.store.listJobs({ project: 'views' }).filter((j) => j.kind === 'meta');
  assert.equal(meta.length, 4);
  assert.ok(meta.every((j) => j.status === 'done' && j.resource === 'light'), JSON.stringify(meta));
  const [place] = d.store.listObservations({ project: 'views', asset: ids.mov, name: 'meta.place', full: true });
  assert.deepEqual([place.class, place.value.lat, place.value.lon], ['N', 12.3456, -45.6789]);
});

test('facets by day, device, place, kind, held state, use in the film, sequence and observation type', async () => {
  const r = await media();
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.json.total, r.json.matching, r.json.assets.length], [4, 4, 4]);
  assert.deepEqual(facet(r, 'device'), { 'TestMake Test Camera 1': 1, 'ExifMake Exif Camera': 1, unknown: 2 });
  assert.equal(facet(r, 'day')['2025-03-01'], 1);
  assert.equal(facet(r, 'day')['2025-03-02'], 1);
  assert.deepEqual(facet(r, 'place'), { none: 2, '12.3,-45.7': 1, '-10.5,20.2': 1 });
  assert.deepEqual(facet(r, 'kind'), { video: 2, image: 1, audio: 1 });
  assert.deepEqual(facet(r, 'used'), { used: 2, unused: 2 });
  assert.deepEqual(facet(r, 'sequence'), { [sequenceAssetId(IDS.project)]: 2 });
  assert.equal(facet(r, 'has')['meta.camera'], 4);
  assert.deepEqual(facet(r, 'held'), { open: 4 });
  // A filter narrows the list and the other facets, and leaves its own facet's choices in view.
  const one = await media('&device=TestMake%20Test%20Camera%201');
  assert.deepEqual([one.json.matching, one.json.assets[0].id], [1, ids.mov]);
  assert.deepEqual(Object.keys(facet(one, 'day')), ['2025-03-01']);
  assert.equal(Object.keys(facet(one, 'device')).length, 3);
  assert.equal((await media('&used=used&kind=video')).json.matching, 2);
  assert.equal((await media('&place=none')).json.matching, 2);
  assert.equal((await ownerPost(d, 'hold', { asset: ids.wav, hold: true })).status, 201);
  assert.deepEqual(facet(await media(), 'held'), { open: 3, held: 1 });
  // The library's own assets are their own source.
  const lib = await media('&sources=library');
  assert.deepEqual(lib.json.assets.map((a) => a.id).sort(), [mediaAssetId(IDS.m1), mediaAssetId(IDS.m2), mediaAssetId(IDS.still)].sort());
  assert.equal((await media('&sources=everything')).status, 422);
  assert.equal((await boardGet(d, '/api/board/media?project=nope')).status, 404);
});

test('one asset whole in one call: details, observations, claims, owner words, steps, timeline uses, jobs', async () => {
  const lane = await mint(d, 'lane-views', ['read', 'propose']);
  const c = await tool(d, lane, 'propose', { project: 'views', claims: [{ subject: { asset: ids.mov, in: 0.5, out: 1.5 }, predicate: 'shot.type', value: 'wide', confidence: 0.6, basis: 'judged' }] });
  assert.equal(c.status, 201, c.text);
  assert.equal((await ownerPost(d, 'words', { project: 'views', text: 'keep the opening of this one', about: `cut0://asset/${ids.mov}` })).status, 201);
  const r = await boardGet(d, `/api/board/asset/${ids.mov}/record?project=views`);
  assert.equal(r.status, 200, r.text);
  const x = r.json;
  assert.deepEqual([x.camera.make, x.camera.model, x.taken.day, x.place.lat], ['TestMake', 'Test Camera 1', '2025-03-01', 12.3456]);
  assert.equal(x.paths[0].path, fs.realpathSync(files.mov), 'the owner sees where the file is');
  assert.ok(x.observations.some((o) => o.name === 'vision.frames' || o.name.startsWith('vision')), 'what Vision found');
  assert.deepEqual(x.claims.map((k) => k.predicate), ['shot.type']);
  assert.deepEqual(x.owner_words.map((w) => w.text), ['keep the opening of this one']);
  assert.equal(x.uses.length, 1);
  assert.deepEqual([x.uses[0].value.sequence, x.uses[0].value.item], [sequenceAssetId(IDS.project), IDS.c1]);
  assert.deepEqual(x.library, [mediaAssetId(IDS.m1)]);
  assert.ok(x.jobs.some((j) => j.kind === 'meta' && j.status === 'done'));
  assert.equal(x.asset.url.startsWith('/media/asset/'), true);
  assert.equal((await boardGet(d, '/api/board/asset/a0000000000000000/record')).status, 404);
});

test('the place stays with the owner; agents do not get the media views', async () => {
  const lane = await mint(d, 'lane-views-2', ['read']);
  const seen = await tool(d, lane, 'read', { uri: `cut0://asset/${ids.mov}` });
  assert.equal(seen.status, 200, seen.text);
  assert.ok(!seen.text.includes('12.3456') && !seen.text.includes('45.6789'), 'no place through the door');
  assert.ok(seen.text.includes('TestMake'), 'the camera is class D');
  assert.equal((await request(`${d.api}/api/board/media?project=views`, { headers: bearer(lane) })).status, 403);
});

test('files ingested before the details job get theirs when the ingest starts', async () => {
  await d.ingest.stop();
  const extra = path.join(dir, 'Footage', 'later.jpg');
  fs.writeFileSync(extra, withExif(fs.readFileSync(files.jpg).subarray(0), { make: 'LaterMake', model: 'Later Camera', taken: '2025:03:03 09:00:00', offset: '+05:30', lat: 1, lon: 2, alt: 0 }));
  const id = (await contentId(extra)).id;
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'views', { id, path: fs.realpathSync(extra), type: 'image', probe: { width: 320, height: 180 } });
  d.ingest.start();
  await d.ingest.idle();
  const [cam] = d.store.listObservations({ project: 'views', asset: id, name: 'meta.camera', full: true });
  assert.equal(cam?.value.make, 'LaterMake');
});

test('file details skip assets with no file on this Mac and read a still ImageIO does not take with ffprobe', async () => {
  await d.ingest.stop();
  const env = extractorActor('probe', 'ffprobe', 'test');
  const board = extractorActor('board-import', 'cut0', 'test');
  d.store.createProject(DAEMON, { id: 'board-first' });
  // Media of an earlier board, by reference to its address: a picture and a movie.
  const pic = 'b'.repeat(16);
  const mov = 'c'.repeat(16);
  d.store.recordAsset(board, 'views', { id: pic, path: 'http://127.0.0.1:9/media/p1/0', reference: true, type: 'image', probe: { type: 'image', source: 'board' } });
  d.store.recordAsset(board, 'views', { id: mov, path: 'http://127.0.0.1:9/media/p1/1', reference: true, type: 'video', probe: { type: 'video', source: 'board' } });
  // The same movie as a file here, first known by its board address in another project.
  d.store.recordAsset(board, 'board-first', { id: ids.mp4, path: 'http://127.0.0.1:9/media/p2/0', reference: true, type: 'video', probe: { type: 'video', source: 'board' } });
  // A GIF: a still cut0-extract meta does not read.
  const gif = path.join(dir, 'Footage', 'loop.gif');
  await ff('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=64x36:rate=5:duration=1', gif]);
  const gifId = (await contentId(gif)).id;
  d.store.recordAsset(env, 'views', { id: gifId, path: fs.realpathSync(gif), type: 'image', probe: { width: 64, height: 36 } });
  for (const [project, ref] of [['views', pic], ['views', mov], ['board-first', ids.mp4]]) d.store.enqueueJob({ project, ref, kind: 'meta' });
  d.ingest.start();
  await d.ingest.idle();
  const jobs = d.store.listJobs({}).filter((j) => j.kind === 'meta');
  assert.deepEqual(jobs.filter((j) => j.status === 'failed').map((j) => j.error), [], 'no file details job fails');
  for (const ref of [pic, mov]) {
    const j = jobs.filter((x) => x.ref === ref);
    assert.equal(j.length, 1, 'an asset by reference is not queued again by the backfill');
    assert.equal(j[0].status, 'skipped');
    assert.match(j[0].note, /no file on this Mac/);
  }
  const first = jobs.find((j) => j.ref === ids.mp4 && j.project === 'board-first');
  assert.equal(first.status, 'done', 'the file here is read, not the board address');
  assert.equal(jobs.find((j) => j.ref === gifId).status, 'done');
  const [cam] = d.store.listObservations({ project: 'views', asset: gifId, name: 'meta.camera', full: true });
  assert.ok(cam, 'the GIF has its details');
});

test('a camera that names itself only in its encoder tag or stream handlers, as DJI cameras do', async () => {
  assert.deepEqual(cameraOfStreams({ encoder: 'DJI OsmoPocket3' }), { make: 'DJI', model: 'Osmo Pocket 3' });
  assert.deepEqual(cameraOfStreams({ encoder: 'DJIMini3Pro' }), { make: 'DJI', model: 'Mini 3 Pro' });
  assert.deepEqual(cameraOfStreams({ encoder: 'Lavf62.12.101' }, [{ tags: { handler_name: 'DJI.AVC' } }]), { make: 'DJI', model: null });
  assert.deepEqual(cameraOfStreams({}, [{ codec_type: 'data', codec_tag_string: 'djmd' }]), { make: 'DJI', model: null });
  assert.equal(cameraOfStreams({ encoder: 'Lavf62.12.101' }, [{ tags: { handler_name: 'VideoHandler' } }]), null);
  assert.equal(metaOfTags({ encoder: 'Lavf62', creation_time: '2025-01-01T00:00:00Z' }).taken, null, 'an editor\'s creation time is not when it was taken');
  assert.equal(metaOfTags({ make: 'Sony', encoder: 'DJI x' }).camera.make, 'Sony', 'a make tag wins');

  await d.ingest.stop();
  const file = path.join(dir, 'Footage', 'DJI_0001.MP4');
  await ff('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=1', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-pix_fmt', 'yuv420p', '-metadata', 'creation_time=2025-03-04T05:06:07Z', '-metadata:s:v:0', 'handler_name=DJI.AVC', '-f', 'mp4', file]);
  setMp4Encoder(file, 'DJI OsmoPocket3');
  const tags = (await ff('ffprobe', ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', file])).stdout;
  assert.match(tags, /DJI OsmoPocket3/, 'the file reads back with the encoder tag');
  const id = (await contentId(file)).id;
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'views', { id, path: fs.realpathSync(file), type: 'video', probe: { width: 320, height: 180 } });
  // Read before by an older reader, which found no camera in it: it is read again at start, behind all other work.
  d.store.observe(d.store.startRun(extractorActor('meta', 'ffprobe format tags', 'test'), 'views', { asset: id, params: { reader: 2 } }), [{ name: 'meta.camera', value: { make: null, model: null, software: null } }]);
  d.ingest.start();
  assert.deepEqual(d.store.db.prepare("SELECT status, tier FROM jobs WHERE kind = 'meta' AND ref = ?").all(id).map((j) => ({ ...j })), [{ status: 'queued', tier: LATER_TIER }]);
  await d.ingest.idle();
  const [cam] = d.store.listObservations({ project: 'views', asset: id, name: 'meta.camera', full: true });
  assert.deepEqual([cam?.value.make, cam?.value.model], ['DJI', 'Osmo Pocket 3']);
  const metaJobs = d.store.listJobs({ project: 'views' }).filter((j) => j.kind === 'meta');
  await d.ingest.stop();
  d.ingest.start();
  await d.ingest.idle();
  assert.equal(d.store.listJobs({ project: 'views' }).filter((j) => j.kind === 'meta').length, metaJobs.length, 'a file read by this reader is not read again');
  const [taken] = d.store.listObservations({ project: 'views', asset: id, name: 'meta.taken', full: true });
  assert.equal(taken?.value.day, '2025-03-04');
  const devices = (await media('&sources=files')).json.facets.device.map((x) => x.value);
  assert.ok(devices.includes('DJI Osmo Pocket 3'), devices.join(', '));
});

test('a file is taken for one its camera wrote when it names the camera and no other program left a trace in it', () => {
  const apple = { 'com.apple.quicktime.make': 'Apple', 'com.apple.quicktime.model': 'iPhone 15 Pro', 'com.apple.quicktime.software': '17.1', 'com.apple.quicktime.creationdate': '2026-05-01T10:00:00+0200', creation_time: '2026-05-01T08:00:09.000000Z' };
  const film = (tags = {}, tag = {}, duration = 9) => ({ format: { duration: String(duration), tags }, streams: [{ codec_type: 'video', tags: tag }] });
  const by = (what, probed, yes) => assert.equal(cameraWrote(probed), yes, what);
  by('a phone', film(apple, { handler_name: 'Core Media Video', encoder: 'HEVC' }), true);
  by('a camera', film({ make: 'Canon', model: 'Canon EOS R6' }, { handler_name: 'VideoHandler', encoder: 'AVC Coding' }), true);
  by('one that names itself where the encoder stands', film({ encoder: 'DJI OsmoPocket3' }, { handler_name: 'DJI.AVC' }), true);
  by('one whose software is its own', film({ make: 'Acme', model: 'Eyes 2', software: 'Acme OS 4' }), true);
  by('no camera named', film({ encoder: 'Lavf62.12.101' }, { handler_name: 'VideoHandler' }), false); by('nothing at all', {}, false);
  // ffmpeg keeps the plain names of a .mov through a cut and a join, and what stands in the streams always.
  by('cut by ffmpeg', film({ make: 'Canon', model: 'Canon EOS R6', encoder: 'Lavf62.12.101' }), false); by('the same of a DJI', film({ encoder: 'Lavf62.12.101' }, { handler_name: 'DJI.AVC' }), false);
  by('written again by x264', film({ make: 'Canon' }, { encoder: 'Lavc62.28.101 libx264' }), false);
  by('saved by another program', film({ ...apple, 'com.apple.quicktime.software': 'Captions 3.2' }), false);
  // Apple's export keeps the names too, also where words were laid over the picture.
  by('exported on a Mac', film({ make: 'Canon', model: 'Canon EOS R6' }, { handler_name: 'Core Media Video', encoder: 'H.264' }), false);
  by('exported a day after it was taken', film({ ...apple, creation_time: '2026-05-02T08:00:00.000000Z' }, { handler_name: 'Core Media Video' }), false);
  by('a long one, whose time is that of its end', film({ ...apple, creation_time: '2026-05-01T09:00:00.000000Z' }, {}, 3590), true);
});

test('meta jobs are never queued for non-local, gone, symlinked, sequence, or held-whole assets', async () => {
  await d.ingest.stop();
  d.store.createProject(DAEMON, { id: 'no-skip-meta' });
  const env = extractorActor('probe', 'ffprobe', 'test');
  const board = extractorActor('board-import', 'cut0', 'test');
  const fcp = extractorActor('fcp', 'cut0', 'test');
  const sub = path.join(dir, 'NoSkip');
  fs.mkdirSync(sub, { recursive: true });
  d.store.addFolder(DAEMON, 'no-skip-meta', { path: fs.realpathSync(sub) });

  // Board-reference movie and sound, library-only movie, sequence, gone local movie, symlinked local sound, held-whole local movie.
  const boardMov = 'a1000000000000001';
  const boardSnd = 'a1000000000000002';
  const libMov = 'a1000000000000003';
  const seqId = 'a1000000000000004';
  const goneMov = 'a1000000000000005';
  const linkSnd = 'a1000000000000006';
  const heldMov = 'a1000000000000007';

  d.store.recordAsset(board, 'no-skip-meta', { id: boardMov, path: 'http://127.0.0.1:9/media/p9/0', reference: true, type: 'video', probe: { type: 'video', source: 'board' } });
  d.store.recordAsset(board, 'no-skip-meta', { id: boardSnd, path: 'http://127.0.0.1:9/media/p9/1', reference: true, type: 'audio', probe: { type: 'audio', source: 'board' } });
  d.store.recordAsset(fcp, 'no-skip-meta', { id: libMov, path: 'fcp://library/x/media/m1', reference: true, type: 'video', probe: { type: 'video' } });
  d.store.recordAsset(fcp, 'no-skip-meta', { id: seqId, path: path.join(sub, 'fake-sequence'), reference: true, type: 'sequence', probe: { type: 'sequence' } });
  d.store.recordAsset(env, 'no-skip-meta', { id: goneMov, path: path.join(sub, 'gone.mov'), type: 'video', probe: { type: 'video' } });
  const linkPath = path.join(sub, 'link.wav');
  fs.symlinkSync(files.wav, linkPath);
  d.store.recordAsset(env, 'no-skip-meta', { id: linkSnd, path: linkPath, type: 'audio', probe: { type: 'audio' } });
  const heldFile = path.join(sub, 'held.mp4');
  fs.copyFileSync(files.mp4, heldFile);
  d.store.recordAsset(env, 'no-skip-meta', { id: heldMov, path: fs.realpathSync(heldFile), type: 'video', probe: { type: 'video' } });
  d.store.hold(DAEMON, { asset: heldMov, hold: true });

  // 1. backfillMeta at start queues zero meta jobs for any of these assets.
  d.ingest.start();
  await d.ingest.idle();
  assert.deepEqual(d.store.listJobs({ project: 'no-skip-meta' }).filter((j) => j.kind === 'meta'), []);

  // 2. retryFailed does not requeue failed meta jobs for assets that cannot run meta.
  for (const ref of [boardMov, goneMov, heldMov]) {
    const j = d.store.enqueueJob({ project: 'no-skip-meta', ref, kind: 'meta' });
    d.store.startJob(j.id);
    d.store.finishJob(j.id, 'failed', { error: "Protocol 'http' not on whitelist 'file'!" });
  }
  const r1 = d.ingest.retryFailed('no-skip-meta');
  assert.equal(r1.by_kind.meta ?? 0, 0);
  assert.equal(r1.left.meta, 3);
  const r2 = d.ingest.retryFailed('no-skip-meta', { all: true });
  assert.equal(r2.by_kind.meta ?? 0, 0);
  assert.equal(r2.left.meta, 3);
  assert.equal(d.store.listJobs({ project: 'no-skip-meta' }).filter((j) => j.kind === 'meta' && j.status === 'skipped').length, 0);

  // 3. Scanning a folder with a file held whole by path queues zero meta jobs for it.
  const scanDir = path.join(dir, 'HeldScan');
  fs.mkdirSync(scanDir, { recursive: true });
  const preHeld = path.join(scanDir, 'preheld.mp4');
  fs.copyFileSync(files.mp4, preHeld);
  fs.appendFileSync(preHeld, Buffer.from('0'));
  const preHeldReal = fs.realpathSync(preHeld);
  const preHeldId = (await contentId(preHeldReal)).id;
  d.store.hold(DAEMON, { path: preHeldReal, hold: true });
  const scanRes = await tool(d, d.leadToken, 'ingest', { project: 'no-skip-meta', folder: scanDir });
  assert.equal(scanRes.status, 200, scanRes.text);
  await d.ingest.idle();
  assert.equal(d.store.listJobs({ project: 'no-skip-meta', ref: preHeldId }).filter((j) => j.kind === 'meta').length, 0);

  // 4. Releasing the hold on heldMov allows reanalyse to queue meta and finish done.
  assert.equal((await ownerPost(d, 'release', { asset: heldMov })).status, 201);
  await d.ingest.idle();
  const heldMeta = d.store.listJobs({ project: 'no-skip-meta', ref: heldMov }).filter((j) => j.kind === 'meta');
  assert.equal(heldMeta.length, 2, 'one newly queued meta job after the earlier failed one');
  assert.equal(heldMeta[0].status, 'done');

  // 5. reanalyse queues zero meta jobs for non-local, sequence, gone, symlinked, or held-whole assets.
  const metaBefore = d.store.listJobs({ project: 'no-skip-meta' }).filter((j) => j.kind === 'meta').length;
  await d.ingest.stop();
  for (const ref of [boardMov, boardSnd, libMov, seqId, goneMov, linkSnd, preHeldId]) d.ingest.reanalyse('no-skip-meta', ref);
  assert.equal(d.store.listJobs({ project: 'no-skip-meta' }).filter((j) => j.kind === 'meta').length, metaBefore);
});
