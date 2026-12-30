// Frame lookup on synthetic frames: prints made at ingest (key frames about one a second, two a
// second where every frame is a key frame, a still once, a portrait frame also as its 16:9 band);
// lookups of clean frames, crops, small copies, phone photos of a screen (bezel, keystone, blur,
// noise) and editor screenshots; the margin as the confidence; duplicates as one media item; film
// time through the Final Cut placements and a time the film uses preferred; holds; the tool, the
// owner's route, and what the activity log keeps.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, board, tool, mint, bearer, ownerPost, waitFor } from './helpers.mjs';
import { makeClips, makeCopies, makeQuery, CLIPS } from './frame-media.mjs';
import { makeLibrary } from './fcp-library.mjs';
import { contentId } from '../src/media.mjs';
import { imageTypeOf } from '../src/image-type.mjs';
import { sequenceAssetId } from '../src/fcp/connector.mjs';
import { extractorActor } from '../src/store.mjs';
import { lineFor } from '../src/activity-lines.mjs';
import { IDS } from './fcp-library.mjs';
import {
  readPrints, printsFile, printPlan, confidenceOf, marginOf, filmTimesOf, argsForLog, CANON, FAR,
} from '../src/frame-lookup.mjs';

const P = 'frames';
let dir;
let d;
let lane;
let queries;
const files = {};
const ids = {};
const dataUrl = (f) => `data:image/jpeg;base64,${fs.readFileSync(f).toString('base64')}`;
const lookup = async (args, token = lane) => {
  const r = await tool(d, token, 'frame_lookup', { project: P, ...args });
  return r;
};
const look = async (file, extra = {}) => {
  const r = await lookup({ image: dataUrl(file), ...extra });
  assert.equal(r.status, 200, r.text);
  return r.json;
};
const query = (kind, clip, t, src = files[clip]) => makeQuery(kind, src, t, path.join(queries, `${clip}-${t}-${kind}.jpg`), [files['mini.mp4'], files['elephant.mov']]);

before(async () => {
  dir = tmpDir('frame-lookup');
  const folder = path.join(dir, 'Footage');
  queries = path.join(dir, 'queries');
  fs.mkdirSync(queries);
  const made = await makeClips(folder, Object.keys(CLIPS).filter((k) => k !== 'elsewhere.mp4'));
  Object.assign(files, made, await makeCopies(made['seahorse.mp4'], folder));
  files['copy.mp4'] = files.copy;
  files['excerpt.mp4'] = files.excerpt;
  // A clip the library does not hold, and one whose frames at t and 4 - t are the same.
  Object.assign(files, await makeClips(path.join(dir, 'elsewhere'), ['elsewhere.mp4']));
  Object.assign(files, await makeClips(folder, ['pingpong.mp4']));
  for (const [k, f] of Object.entries(files)) if (!['copy', 'excerpt'].includes(k)) ids[k] = (await contentId(f)).id;
  d = await startTestDaemon('frame-lookup', { dataDir: path.join(dir, 'data') });
  const r = await tool(d, d.leadToken, 'ingest', { project: P, folder, title: 'Frames' });
  assert.equal(r.status, 200, r.text);
  await waitFor(() => { const j = d.store.jobSummary(P); return j.total > 1 && j.idle ? j : null; }, { timeoutMs: 600000 });
  // A library whose film uses 2.002 s to 4.004 s of the seahorse clip at 0 s, then 0 to 3.003 s
  // of the ping-pong clip at 2.002 s.
  const lib = makeLibrary(path.join(dir, 'Library.fcpbundle'), { media: { m1: files['seahorse.mp4'], m2: files['pingpong.mp4'] } });
  const imp = await request(`${d.api}/api/import/fcp`, { method: 'POST', headers: bearer(d.leadToken), body: { project: P, bundle: lib } });
  assert.equal(imp.status, 201, imp.text);
  lane = await mint(d, 'lane-frames');
});
after(async () => { await d?.stop(); });

const film = () => sequenceAssetId(IDS.project);
const prints = (k) => d.store.listObservations({ project: P, asset: ids[k], name: 'frame.prints', full: true })[0];

test('ingest prints key frames about once a second, two a second for intra footage, a still once, a portrait frame also as its band', () => {
  const failed = d.store.listJobs({ project: P, status: 'failed' });
  assert.equal(failed.length, 0, JSON.stringify(failed));
  const sea = prints('seahorse.mp4');
  assert.equal(sea.value.entries, 6);
  assert.equal(sea.value.every_s, 1);
  assert.equal(sea.value.read, 'source');
  assert.equal(sea.value.canon, CANON);
  assert.equal(sea.value.revision, 2);
  const run = d.store.getRun(sea.run);
  assert.equal(run.extractor, 'cut0.prints');
  assert.match(run.version, /cut0-extract 7; macOS/);
  const pro = prints('elephant.mov');
  assert.equal(pro.value.rate, 'two a second');
  assert.equal(pro.value.entries, 12);
  assert.equal(prints('still.jpg').value.entries, 1);
  assert.equal(prints('still.jpg').value.rate, 'once');
  // a portrait frame: the whole frame and its centre band, at each time
  const por = readPrints(printsFile(path.join(dir, 'data'), ids['portrait.mp4']));
  assert.equal(por.entries.length, 8);
  assert.deepEqual([...new Set(por.entries.map((e) => e.variant))].sort(), [0, 1]);
  const sp = readPrints(printsFile(path.join(dir, 'data'), ids['seahorse.mp4']));
  assert.deepEqual(sp.entries.map((e) => Math.round(e.t)), [0, 1, 2, 3, 4, 5]);
  assert.equal(sp.dims, 768);
  for (const e of sp.entries) assert.ok(Math.abs(Math.hypot(...e.print) - 1) < 0.01, 'a print has unit length');
  // prints only, nothing of the pixels; the file is the owner's alone
  assert.equal(fs.statSync(printsFile(path.join(dir, 'data'), ids['seahorse.mp4'])).mode & 0o777, 0o600);
  assert.equal(sea.value.bytes, 32 + 6 * (8 + 4 * 768));
  assert.ok(!JSON.stringify(sea).includes(dir), 'no path in the observation');
});

test('how each kind of footage is printed', () => {
  assert.deepEqual(printPlan({ type: 'image' }), { every: 0, tolerance: 0, bands: true, rate: 'once' });
  assert.equal(printPlan({ type: 'video', codec: 'hevc' }).every, 1);
  assert.equal(printPlan({ type: 'video', codec: 'prores' }).every, 0.5);
  assert.equal(printPlan({ type: 'video', codec: 'h264', plan: { interlaced: true } }).every, 0.5);
});

// [clip, time] pairs the film does not use.
const SHOTS = [['whole.mp4', 1.6], ['elephant.mov', 4.2], ['spiral.mp4', 2.5], ['mini.mp4', 5.1]];
// How far off the time may be, by the kind of picture (a crop of a moving shot matches other
// moments: in the measurements its median error was 1.3 s).
const WITHIN = { clean: 0.001, small: 0.5, phone: 0.5, window: 0.5, crop: 2 };

test('clean frames, crops, small copies, phone photos of the screen and editor screenshots find their clip and time', async () => {
  const rows = [];
  for (const [clip, t] of SHOTS) {
    for (const kind of Object.keys(WITHIN)) {
      const r = await look(await query(kind, clip, t));
      rows.push({ clip, kind, got: r.asset === ids[clip], err: Math.abs(r.source_t - t), confidence: r.confidence, distance: r.distance, margin: r.margin, window: r.window });
      assert.equal(r.asset, ids[clip], `${kind} of ${clip} at ${t}: ${r.line}`);
      const fps = CLIPS[clip][1];
      assert.ok(Math.abs(r.source_t - t) <= WITHIN[kind] + 0.5 / fps, `${kind} of ${clip} at ${t}: got ${r.source_t}`);
      assert.equal(r.type, 'video');
      assert.equal(r.source_frame, Math.floor(r.source_t * fps + 1e-6));
      assert.ok(r.source_range[0] <= r.source_t && r.source_t <= r.source_range[1]);
      assert.match(r.uri, new RegExp(`^cut0://range/${ids[clip]}/`));
      if (kind === 'clean') assert.equal(r.confidence, 'high', r.line);
      if (kind === 'phone' || kind === 'window') assert.notEqual(r.window, 'whole', 'the screen or the viewer was found');
    }
  }
  const high = rows.filter((x) => x.confidence === 'high');
  assert.ok(high.length >= 16, JSON.stringify(rows));
  assert.ok(high.every((x) => x.got));
});

test('a portrait clip from its 16:9 band, and a still from a phone photo and a crop', async () => {
  const band = await look(await query('band', 'portrait.mp4', 2.3));
  assert.equal(band.asset, ids['portrait.mp4']);
  assert.ok(Math.abs(band.source_t - 2.3) < 0.04, band.line);
  for (const kind of ['phone', 'crop']) {
    const r = await look(await query(kind, 'still.jpg', 0));
    assert.equal(r.asset, ids['still.jpg'], r.line);
    assert.equal(r.type, 'image');
    assert.equal(r.source_t, undefined);
    assert.equal(r.uri, `cut0://asset/${ids['still.jpg']}`);
  }
});

test('a picture from no clip of the library is never claimed with high confidence', async () => {
  for (const kind of Object.keys(WITHIN)) {
    const r = await look(await query(kind, 'elsewhere.mp4', 2.0));
    assert.notEqual(r.confidence, 'high', `${kind}: ${r.line}`);
    assert.ok(r.candidates.length >= 1);
  }
});

test('a copy and an excerpt are one media item; the margin is to the next clip; the film\'s own copy is the answer', async () => {
  const clean = await look(await query('clean', 'seahorse.mp4', 3.4));
  assert.equal(clean.asset, ids['seahorse.mp4']);
  assert.equal(clean.source_t, 3.4);
  assert.equal(clean.confidence, 'high', clean.line);
  const dups = Object.fromEntries(clean.duplicates.map((x) => [x.asset, x]));
  assert.deepEqual(Object.keys(dups).sort(), [ids['copy.mp4'], ids['excerpt.mp4']].sort());
  assert.ok(Math.abs(dups[ids['excerpt.mp4']].source_t - 1.4) < 0.001, 'the excerpt starts 2 s in');
  assert.ok(Math.abs(dups[ids['copy.mp4']].source_t - 3.4) < 0.001);
  assert.ok(clean.candidates.every((c) => !dups[c.asset] && c.asset !== clean.asset));
  // the phone photo comes closest to the excerpt; the film uses the seahorse clip at that moment
  const phone = await look(await query('phone', 'seahorse.mp4', 3.4), { film: film() });
  assert.equal(phone.asset, ids['seahorse.mp4'], phone.line);
  assert.ok(Math.abs(phone.source_t - 3.4) <= 0.15, phone.line);
  assert.equal(phone.film_times.length, 1);
  assert.ok(phone.duplicates.some((x) => x.asset === ids['excerpt.mp4']));
  assert.equal(phone.confidence, 'high', phone.line);
});

test('film time through the placements: the frame on the sequence, and a note when the time is not in the film', async () => {
  const r = await look(await query('clean', 'seahorse.mp4', 3.4));
  assert.equal(r.film_times.length, 1, r.line);
  const f = r.film_times[0];
  assert.equal(f.sequence, film());
  assert.equal(f.lane, 0);
  assert.ok(Math.abs(f.film_t - (3.4 - 2.002)) < 0.002, JSON.stringify(f));
  assert.equal(f.film_frame, Math.floor(f.film_t * 24000 / 1001 + 1e-6));
  assert.equal(r.film_note, null);
  assert.match(r.line, /the film shows it at 1\.39\d s/);
  const late = await look(await query('clean', 'seahorse.mp4', 5.0));
  assert.equal(late.asset, ids['seahorse.mp4']);
  assert.deepEqual(late.film_times, []);
  assert.equal(late.film_note, 'the clip is in the film, but not at this time');
  const none = await look(await query('clean', 'spiral.mp4', 2.5));
  assert.equal(none.film_note, 'the clip is not in the film');
});

test('a moment that looks the same at two times: the time the film uses is preferred when the film is named', async () => {
  // In the ping-pong clip the frame at 4 s is the frame at 0 s; the film uses 0 to 3.003 s of it.
  const q = await query('clean', 'pingpong.mp4', 4);
  const free = await look(q);
  assert.equal(free.asset, ids['pingpong.mp4']);
  const both = [free.source_t, ...free.looks_the_same_at].sort((x, y) => x - y);
  assert.ok(Math.abs(both[0]) < 0.04 && Math.abs(both[both.length - 1] - 4) < 0.04, JSON.stringify(free));
  const r = await look(q, { film: film() });
  assert.equal(r.asset, ids['pingpong.mp4']);
  assert.ok(Math.abs(r.source_t) < 0.04, r.line);
  assert.equal(r.moved_into_cut, Math.abs(free.source_t - 4) < 0.04);
  assert.equal(r.film_times.length, 1);
  assert.ok(Math.abs(r.film_times[0].film_t - (2.002 + r.source_t)) < 0.002, JSON.stringify(r.film_times));
  // scope "film" searches only the clips the film uses
  const only = await look(await query('clean', 'spiral.mp4', 2.5), { film: film(), scope: 'film' });
  assert.ok([ids['seahorse.mp4'], ids['pingpong.mp4']].includes(only.asset));
  assert.equal(only.searched.assets, 2);
  assert.notEqual(only.confidence, 'high');
});

test('held media is never matched or decoded, and its prints are made again without it', async () => {
  const id = ids['mini.mp4'];
  const q = await query('clean', 'mini.mp4', 5.1);
  assert.equal((await ownerPost(d, 'hold', { asset: id, hold: [[4.5, 6]] })).status, 201);
  const held = await look(q);
  assert.ok(held.asset !== id || held.source_t < 4.5, held.line);
  // a frame inside the held range is not a query either
  assert.equal((await lookup({ image: { asset: id, t: 5 } })).status, 403);
  await waitFor(() => { const j = d.store.jobSummary(P); return j.idle ? j : null; }, { timeoutMs: 120000 });
  const again = readPrints(printsFile(path.join(dir, 'data'), id));
  assert.ok(again.entries.every((e) => e.t < 4.5), JSON.stringify(again.entries.map((e) => e.t)));
  assert.equal((await ownerPost(d, 'hold', { asset: id, hold: true })).status, 201);
  const whole = await look(q);
  assert.notEqual(whole.asset, id);
  assert.ok(whole.candidates.every((c) => c.asset !== id));
  await waitFor(() => { const j = d.store.jobSummary(P); return j.idle ? j : null; }, { timeoutMs: 120000 });
  assert.equal(fs.existsSync(printsFile(path.join(dir, 'data'), id)), false, 'the prints of a held file are removed');
  assert.equal((await ownerPost(d, 'release', { asset: id })).status, 201);
  await waitFor(() => (fs.existsSync(printsFile(path.join(dir, 'data'), id)) && d.store.jobSummary(P).idle) || null, { timeoutMs: 300000 });
  assert.equal((await look(q)).asset, id);
});

test('a frame of an asset or of a served file as the query; the asset itself is left out unless asked', async () => {
  const byAsset = await lookup({ image: { asset: ids['copy.mp4'], t: 3.4 } });
  assert.equal(byAsset.status, 200, byAsset.text);
  assert.notEqual(byAsset.json.asset, ids['copy.mp4']);
  assert.ok([ids['seahorse.mp4'], ids['excerpt.mp4']].includes(byAsset.json.asset));
  const self = await lookup({ image: { asset: ids['copy.mp4'], t: 3.4 }, include_self: true });
  assert.equal(self.status, 200);
  assert.ok([ids['copy.mp4'], ids['seahorse.mp4'], ids['excerpt.mp4']].includes(self.json.asset));
  const byPath = await lookup({ image: { path: files['spiral.mp4'], t: 2.5 }, include_self: true });
  assert.equal(byPath.status, 200, byPath.text);
  assert.equal(byPath.json.asset, ids['spiral.mp4']);
  assert.ok(Math.abs(byPath.json.source_t - 2.5) < 0.04);
  const outside = await lookup({ image: { path: files['elsewhere.mp4'], t: 1 } });
  assert.equal(outside.status, 422);
  assert.ok(!outside.text.includes(dir), 'a refusal names no path');
});

test('refusals: no picture, not a picture, a wrong project, scope or candidates', async () => {
  const bad = [
    [{}, 422], [{ image: 'hello' }, 422], [{ image: { data: Buffer.from('not a picture').toString('base64') } }, 422],
    [{ image: { asset: ids['seahorse.mp4'] } }, 422], [{ image: { asset: 'a0000000000000000' } }, 404],
    [{ image: { data: 'AAAA' }, scope: 'all' }, 422], [{ image: { data: 'AAAA' }, candidates: 0 }, 422], [{ image: { data: 'AAAA' }, film: ids['seahorse.mp4'] }, 404],
  ];
  for (const [args, status] of bad) {
    const r = await lookup(args);
    assert.equal(r.status, status, `${JSON.stringify(args).slice(0, 80)}: ${r.text}`);
  }
  assert.equal((await tool(d, lane, 'frame_lookup', { project: 'nope', image: { data: 'AAAA' } })).status, 404);
  // nothing of a looked up picture stays in the work folder
  const work = path.join(dir, 'data', 'work');
  assert.deepEqual(fs.existsSync(work) ? fs.readdirSync(work).filter((f) => f.startsWith('lookup-')) : [], []);
});

test('the activity log keeps the picture\'s size and hash, never its bytes', async () => {
  const f = await query('clean', 'whole.mp4', 1.6);
  const b64 = fs.readFileSync(f).toString('base64');
  assert.equal((await lookup({ image: { data: b64 } })).status, 200);
  const row = d.store.db.prepare("SELECT args FROM calls WHERE tool = 'frame_lookup' ORDER BY id DESC LIMIT 1").get();
  const args = JSON.parse(row.args);
  assert.equal(args.image.data.bytes, fs.statSync(f).size);
  assert.match(args.image.data.sha256, /^[0-9a-f]{64}$/);
  const all = d.store.db.prepare('SELECT group_concat(args) AS t FROM calls').get().t;
  assert.ok(!all.includes(b64.slice(1000, 1100)), 'no image bytes in the log');
  assert.equal(lineFor('frame_lookup', args), 'Looked up a picture');
  assert.equal(lineFor('frame_lookup', { project: P, image: { asset: ids['seahorse.mp4'], t: 1 }, film: film() }), 'Looked up a frame of a clip in the film');
});

test('the owner looks up a picture from the board: its bytes or JSON, with cards; never without the session, never an agent', async () => {
  const f = await query('clean', 'elephant.mov', 4.2);
  const raw = fs.readFileSync(f);
  const url = `http://127.0.0.1:${d.port}/api/owner/frame-lookup?project=${P}&candidates=3`;
  const r = await request(url, { method: 'POST', raw, headers: { ...board(d), 'content-type': 'image/jpeg' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.asset, ids['elephant.mov']);
  assert.equal(r.json.card.id, ids['elephant.mov']);
  assert.match(r.json.card.url, /^\/media\/asset\//);
  assert.ok(r.json.candidates.length <= 3 && r.json.candidates.every((c) => c.card.id === c.asset));
  const j = await request(`http://127.0.0.1:${d.port}/api/owner/frame-lookup`, { method: 'POST', body: { project: P, image: dataUrl(f) }, headers: board(d) });
  assert.equal(j.status, 200, j.text);
  assert.equal(j.json.asset, ids['elephant.mov']);
  const { 'x-cut0-session': _, ...noSession } = board(d);
  assert.equal((await request(url, { method: 'POST', raw, headers: { ...noSession, 'content-type': 'image/jpeg' } })).status, 401);
  assert.equal((await request(url, { method: 'POST', raw, headers: { ...bearer(lane), 'content-type': 'image/jpeg' } })).status, 403);
  assert.equal((await request(url, { method: 'POST', raw: Buffer.from('text'), headers: { ...board(d), 'content-type': 'text/plain' } })).status, 415);
});

test('confidence from the margin, duplicates grouped, film times, log arguments, picture types', () => {
  assert.equal(confidenceOf(0.2, 0.3), 'high');
  assert.equal(confidenceOf(0.2, FAR), 'medium', 'a far answer is never high');
  assert.equal(confidenceOf(0.08, 0.3), 'medium');
  assert.equal(confidenceOf(0.05, 0.3), 'low');
  assert.equal(confidenceOf(null, 0.1), 'low');
  const out = { answer: { asset: 'a1', d: 0.2 }, checked: [{ asset: 'a2', d: 0.22, to_answer: 0.03 }, { asset: 'a3', d: 0.4, to_answer: 0.5 }], coarse: [{ asset: 'a2', d: 0.3 }, { asset: 'a3', d: 0.45 }, { asset: 'a4', d: 0.35 }] };
  const m = marginOf(out);
  assert.deepEqual(m.duplicates.map((x) => x.asset), ['a2']);
  assert.equal(m.second, 0.35);
  assert.equal(m.margin, 0.15);
  assert.equal(marginOf({ answer: { asset: 'a1', d: 0.2 }, checked: [], coarse: [] }).margin, null);
  const use = (inS, outS, at, extra = {}) => ({ about: { in_s: inS, out_s: outS }, value: { sequence: 's1', item: 'i1', lane: 0, at: { in: at[0], out: at[1] }, ...extra } });
  assert.deepEqual(filmTimesOf([use(2, 4, ['10', '12'])], 3, { rateOf: () => 25 }), [{ sequence: 's1', lane: 0, item: 'i1', film_t: 11, film_frame: 275 }]);
  assert.deepEqual(filmTimesOf([use(2, 4, ['10', '12'])], 5), []);
  assert.equal(filmTimesOf([use(2, 4, ['10', '12'], { enabled: false })], 3).length, 0);
  assert.equal(filmTimesOf([use(2, 4, ['10', '12'])], 3, { retimed: () => true })[0].approx, true);
  assert.deepEqual(filmTimesOf([use(null, null, ['10', '12'])], null), [{ sequence: 's1', lane: 0, item: 'i1', film_t: 10, film_t_end: 12, whole: true }]);
  const logged = argsForLog({ project: 'p', image: 'data:image/png;base64,AAAA' });
  assert.deepEqual(logged.image, { data: { bytes: 3, sha256: logged.image.data.sha256 } });
  assert.deepEqual(argsForLog({ image: { asset: 'a1', t: 1 } }).image, { asset: 'a1', t: 1 });
  assert.equal(imageTypeOf(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(imageTypeOf(Buffer.from('\u0089PNG\r\n\u001a\n', 'latin1')), 'png');
  assert.equal(imageTypeOf(Buffer.from('hello world!!')), null);
});

test('a proxy queued again brings the prints after it when they did not finish', async () => {
  const id = ids['whole.mp4'];
  const last = (kind) => d.store.jobFor(kind, id, P);
  d.store.db.prepare("UPDATE jobs SET status = 'failed', error = 'a test failure' WHERE id = ?").run(last('proxy').id);
  d.store.db.prepare("UPDATE jobs SET status = 'skipped' WHERE id = ?").run(last('prints').id);
  const before = last('prints').id;
  const r = d.ingest.retryFailed(P, { all: true });
  assert.equal(r.by_kind.proxy, 1);
  assert.ok(r.then >= 1);
  await waitFor(() => { const j = d.store.jobSummary(P); return j.idle ? j : null; }, { timeoutMs: 300000 });
  assert.ok(last('prints').id > before);
  assert.equal(last('prints').status, 'done');
});

test('a file ingested before frame prints existed is printed when the daemon starts', async () => {
  const f = files['elsewhere.mp4'];
  const id = (await contentId(f)).id;
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id, path: f, reference: false, type: 'video', probe: { type: 'video', duration: 6, fps: 30, rate: '30', codec: 'h264', width: 640, height: 360 } });
  assert.equal(d.store.listJobs({ project: P, ref: id }).length, 0);
  await d.stop();
  d = await startTestDaemon('frame-lookup', { dataDir: path.join(dir, 'data') });
  const o = await waitFor(() => d.store.listObservations({ project: P, asset: id, name: 'frame.prints', full: true })[0], { timeoutMs: 120000 });
  assert.equal(o.value.entries, 6);
  assert.equal(d.store.listJobs({ project: P, ref: id }).filter((j) => j.kind === 'prints').length, 1);
});
