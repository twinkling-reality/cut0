// The Final Cut library connector, on synthetic libraries only: what a read writes (run, assets,
// observations on ranges), names only with share.private on, nothing written when the library is
// unchanged, observed steps between two reads, the backups source, who may import, each media
// file joined to the asset of the same bytes with where the film uses it, and a watch that reads
// each new finished backup.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpDir, startTestDaemon, request, bearer, ownerPost, mint, tool, makeMedia } from './helpers.mjs';
import { recordsOf, mediaAssetId, sequenceAssetId, copiesRoot, usesOf } from '../src/fcp/connector.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { readLibrary, toJson, MOVIES } from '../src/fcp/reader.mjs';
import { toRange } from '../src/records.mjs';
import { makeLibrary, IDS, NAMES } from './fcp-library.mjs';

const dir = tmpDir('fcp-connector');
const v1 = makeLibrary(path.join(dir, 'Library.fcpbundle'));
const v2 = makeLibrary(path.join(dir, 'Later', 'Library.fcpbundle'), { v2: true });
const seq = sequenceAssetId(IDS.project);
const m1 = mediaAssetId(IDS.m1);
const m2 = mediaAssetId(IDS.m2);
const still = mediaAssetId(IDS.still);
const leaks = (text) => Object.values(NAMES).filter((n) => text.includes(n));

let d;
const importFcp = (body, token = d.leadToken) => request(`http://127.0.0.1:${d.port}/api/import/fcp`, { method: 'POST', headers: bearer(token), body });
before(async () => { d = await startTestDaemon('fcp-connector'); });
after(async () => { await d?.stop(); });

test('the records of a read: media and project assets, ranges from the start of each asset, no names', () => {
  const doc = JSON.parse(toJson(readLibrary(v1)));
  const r = recordsOf(doc);
  assert.deepEqual(r.assets.map((a) => [a.id, a.type]), [[m1, 'video'], [m2, 'video'], [still, 'image'], [seq, 'sequence']]);
  const a1 = r.assets[0];
  assert.equal(a1.probe.rate, '24000/1001');
  assert.equal(a1.probe.tc_start, '18018/5', 'the asset starts at its start timecode');
  assert.match(a1.path, /^fcp:\/\/library\/[0-9a-f]{16}\/asset\/A1A1/);
  const placements = r.items.filter((o) => o.name === 'fcp.placement');
  assert.deepEqual(placements.map((o) => [o.value.item, o.about.in, o.about.out, o.value.lane]), [
    [IDS.c1, '0', '1001/500', 0], [IDS.title, '1001/1000', '3003/1000', 1], [IDS.c2, '1001/500', '1001/200', 0]]);
  assert.deepEqual(placements[0].value.sources, [`cut0://range/${m1}/1001/500-1001/250`], 'clip 1 is 2.002 s to 4.004 s of its media, from the file\'s start');
  assert.equal(placements[1].value.connected_to, IDS.c1);
  const blur = r.items.find((o) => o.name === 'fcp.effect');
  assert.deepEqual([blur.value.name, blur.value.params], ['Gaussian Blur', [{ param: 'Amount', value: 10 }]]);
  const title = r.items.find((o) => o.name === 'fcp.title');
  assert.deepEqual([title.value.template, title.value.text_values], ['Basic Title', 0]);
  const marker = r.items.find((o) => o.name === 'fcp.marker');
  assert.deepEqual([marker.about.in, marker.value.text_chars, marker.value.on], ['1001/2000', NAMES.marker.length, IDS.c1]);
  assert.ok(!r.items.some((o) => o.class === 'P'));
  assert.deepEqual(leaks(JSON.stringify(r)), [], 'no project, event, media or marker names');
});

test('an import writes a run, the assets and the observations; a read of the same library writes nothing', async () => {
  const res = await importFcp({ project: 'film', bundle: v1 });
  assert.equal(res.status, 201, res.text);
  const out = res.json;
  assert.equal(out.unchanged, false);
  assert.deepEqual([out.sequences, out.assets.added, out.steps, out.names, out.copy.clean], [1, 3, 0, false, true]);
  assert.doesNotMatch(res.text, /\/(Users|private|var|tmp)\//, 'no paths in the answer');
  const run = d.store.getRun(out.run);
  assert.deepEqual([run.extractor, run.tool], ['cut0.fcp-library', 'fcp-connector']);
  assert.match(run.version, /^fcp-connector 0\.2\.0; catalog 1220$/);
  assert.equal(run.params.library, IDS.library);
  assert.deepEqual(d.store.listAssets('film').map((a) => a.type).sort(), ['image', 'sequence', 'video', 'video']);
  const obs = d.store.listObservations({ project: 'film', asset: seq });
  assert.ok(obs.length >= 6);
  assert.ok(obs.every((o) => o.extractor === 'cut0.fcp-library' && (o.class === 'D' || (o.name === 'fcp.name' && o.class === 'P'))));
  // A range on the edit is something an agent can point at.
  const lane = await mint(d, 'lane-a', ['read', 'propose']);
  const claim = await tool(d, lane, 'propose', { project: 'film', claims: [{ subject: { asset: seq, in: 1, out: 2 }, predicate: 'pace.note', value: 'the title comes in early', confidence: 0.4, basis: 'judged' }] });
  assert.equal(claim.status, 201, claim.text);
  const head = d.store.head().id;
  const again = await importFcp({ project: 'film', bundle: v1 });
  assert.equal(again.status, 201, again.text);
  assert.equal(again.json.unchanged, true);
  assert.equal(d.store.head().id, head, 'no event written');
  assert.equal(fs.readdirSync(copiesRoot(fs.realpathSync(d.dataDir))).filter((f) => !f.startsWith('.')).length, 1, 'the unchanged copy was removed');
});

test('a later version: a new run, the edit\'s new length, and the steps between the two as observed steps', async () => {
  const res = await importFcp({ project: 'film', bundle: v2 });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.json.steps, 2);
  const steps = d.store.db.prepare("SELECT data FROM steps WHERE project = 'film' ORDER BY event").all().map((r) => JSON.parse(r.data));
  assert.deepEqual(steps.map((s) => [s.change, s.action, s.who, s.panel]), [
    ['clip.trimmed', 'c2pa.trimmed', 'unknown', 'timeline'], ['parameter.changed', 'c2pa.edited', 'unknown', 'inspector']]);
  assert.equal(steps[1].control, 'Gaussian Blur Amount');
  assert.equal(steps[1].value, '{"value":10} -> {"value":20}');
  assert.equal(steps[0].observed.run, res.json.run);
  assert.equal(steps[0].about.asset, seq);
  assert.ok(steps.every((s) => !s.why && !s.check), 'nobody said why: no why is made up');
  // The same changes as the steps to make them in Final Cut Pro, in a guide of the project.
  const guides = d.store.listGuides({ project: 'film' });
  assert.deepEqual([res.json.guides, guides.length, guides[0].author], [1, 1, DAEMON.actor]);
  assert.deepEqual(guides[0].source_runs.map((r) => r.run), [res.json.run]);
  const how = guides[0].subgoals.flatMap((sg) => sg.steps);
  assert.ok(how.some((s) => /^Trim > Trim (Start|End)$|^Clip edge/.test(s.control)), JSON.stringify(how.map((s) => s.control)));
  assert.deepEqual(how.filter((s) => s.control === 'Video inspector > Gaussian Blur > Amount').map((s) => s.value), ['20']);
  assert.ok(how.every((s) => s.evidence.includes(seq) && s.evidence.includes(res.json.run)));
  assert.deepEqual(leaks(JSON.stringify(guides)), [], 'no names in the guide');
  assert.match(guides[0].why, / Times count from 00:00:00:00, non-drop frame: cut0 does not read the project's start timecode/, 'what a library read does not give is said');
  const a = d.store.getAsset(seq);
  assert.equal(a.media.duration_exact, '9009/2000', 'the edit is 4.504 s now');
  assert.throws(() => toRange(a, 4, 4.9), /past the end/);
  const [blur] = d.store.listObservations({ project: 'film', asset: seq, name: 'fcp.effect', full: true });
  assert.deepEqual(blur.value.params, [{ param: 'Amount', value: 20 }], 'the newest run is the one read');
  const copies = fs.readdirSync(copiesRoot(fs.realpathSync(d.dataDir))).filter((f) => !f.startsWith('.'));
  assert.equal(copies.length, 2, 'this copy and the one before');
});

test('project/event names are always stored as class P for the owner; media/marker names need share.private; agents see none until share.private is on', async () => {
  const ev = () => d.store.db.prepare("SELECT payload FROM events WHERE kind IN ('observation', 'asset', 'step', 'run') AND project = 'film'").all().map((r) => r.payload).join('\n');
  // Project and event names are already recorded as Class P fcp.name so the owner board sees them,
  // while media/marker names stay absent until share.private is turned on.
  assert.ok(ev().includes(NAMES.project), 'project name stored as Class P for owner');
  assert.ok(!ev().includes(NAMES.marker), 'marker text not stored while share.private is off');
  const lane = await mint(d, 'lane-b', ['read']);
  const found = async (text) => { const { json } = await tool(d, lane, 'find', { project: 'film', text }); return [...json.items, ...(json.records ?? []).filter((r) => r.type !== 'concept')].length; };
  assert.equal(await found('Ocean Cut'), 0, 'agents never see Class P project name while share.private is off');
  assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'share.private', value: true })).status, 201);
  const res = await importFcp({ project: 'film', bundle: v2 });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.json.names, true);
  assert.equal(res.json.unchanged, false, 'the same library read with full names is a new read');
  const named = d.store.listObservations({ project: 'film', name: 'fcp.name' }).concat(d.store.listObservations({ project: 'film', name: 'fcp.marker_text' }));
  assert.ok(named.length >= 5);
  assert.ok(named.every((o) => o.class === 'P'));
  assert.ok(ev().includes(NAMES.project) && ev().includes(NAMES.marker));
  assert.ok(await found('Ocean Cut') > 0, 'found while shared');
  assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'share.private', value: false })).status, 201);
  assert.equal(await found('Ocean Cut'), 0, 'withheld once share.private is off');
});

test('the newest finished automatic backup is the default source', async () => {
  const root = path.join(dir, 'Backups');
  makeLibrary(path.join(root, 'Library', '20250301_1033_EST.fcpbundle'), { backupDate: '2025-03-01T15:33:54Z' });
  makeLibrary(path.join(root, 'Library', '20250301_1049_EST.fcpbundle'), { backupDate: '2025-03-01T15:49:04Z', v2: true });
  const d2 = await startTestDaemon('fcp-backups', { fcpWait: { quiet: 0, settle: 0 } });
  try {
    const r = await request(`http://127.0.0.1:${d2.port}/api/import/fcp`, { method: 'POST', headers: bearer(d2.leadToken), body: { project: 'film', backups: { root, library: 'Library' } } });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.backup, '2025-03-01T15:49:04+00:00');
    assert.equal(d2.store.getRun(r.json.run).params.automatic_backup, true);
  } finally { await d2.stop(); }
});

test('only the lead imports; one source at a time; nothing under ~/Movies is read as a copy', async () => {
  const lane = await mint(d, 'lane-c', ['read', 'propose']);
  assert.equal((await importFcp({ project: 'film', bundle: v1 }, lane)).status, 403);
  const two = await importFcp({ project: 'film', bundle: v1, copy: dir });
  assert.equal(two.status, 422);
  assert.match(two.text, /name one source/);
  assert.equal((await importFcp({ project: 'film', bundle: 'Library.fcpbundle' })).status, 422);
  const movies = await importFcp({ project: 'film', copy: path.join(MOVIES, 'not-there') });
  assert.equal(movies.status, 422);
  assert.match(movies.text, /outside ~\/Movies/);
  assert.equal((await importFcp({ project: 'film', copy: dir })).status, 422, 'a folder that is not a copy');
});

// Synthetic media inside a library: regular files in its "Original Media" folder.
async function liveLibrary(where) {
  const media = await makeMedia(path.join(dir, 'media'), ['clip2398.mov', 'clip30.mp4', 'still.jpg']);
  const files = { m1: media['clip2398.mov'], m2: media['clip30.mp4'], still: media['still.jpg'] };
  const ids = {};
  for (const [k, f] of Object.entries(files)) ids[k] = (await contentId(f)).id;
  return { live: makeLibrary(where, { media: files }), files, ids };
}

test('each media file is joined to the asset of the same bytes, which then knows where the film uses it', async () => {
  const { live, files, ids } = await liveLibrary(path.join(dir, 'Live', 'Library.fcpbundle'));
  d.store.createProject(DAEMON, { id: 'joined' });
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'joined', { id: ids.m1, path: files.m1, type: 'video', probe: { duration: 3 } });
  const res = await importFcp({ project: 'joined', bundle: live });
  assert.equal(res.status, 201, res.text);
  assert.deepEqual(res.json.files, { found: 3, missing: 0, read: 3, ingested: 3 });
  assert.equal(d.store.inProject('joined', ids.m2), true, 'played clip not yet in cut0 is auto-ingested');
  assert.equal(d.store.inProject('joined', ids.still), true, 'library still is auto-ingested and queued for analysis');
  assert.doesNotMatch(res.text, /\/(Users|private|var|tmp)\/|Original Media/, 'no paths in the answer');
  const [link] = d.store.listObservations({ project: 'joined', asset: m1, name: 'fcp.file', full: true });
  assert.equal(link.value.asset, ids.m1);
  assert.equal(link.value.bytes, fs.statSync(files.m1).size);
  // On the file: the range a clip uses, from the file's start, and where it sits on the edit.
  const uses = usesOf(d.store, 'joined', ids.m1);
  assert.equal(uses.length, 1);
  assert.deepEqual([uses[0].about.in, uses[0].about.out], ['1001/500', '1001/250']);
  assert.deepEqual([uses[0].value.sequence, uses[0].value.item, uses[0].value.at], [seq, IDS.c1, { in: '0', out: '1001/500' }]);
  assert.deepEqual([ids.m2, ids.still].map((id) => usesOf(d.store, 'joined', id).length), [1, 0], 'the still is in the library but on no timeline');
  const [place] = d.store.listObservations({ project: 'joined', asset: seq, name: 'fcp.placement', full: true });
  assert.deepEqual(place.value.files, [`cut0://range/${ids.m1}/1001/500-1001/250`]);
  const written = d.store.db.prepare("SELECT payload FROM events WHERE project = 'joined' AND actor = 'cut0.fcp-library'").all().map((r) => r.payload).join('\n');
  assert.ok(!written.includes(dir) && !written.includes(fs.realpathSync(dir)) && !written.includes('Original Media'), 'no media path in the log');
  // Read again: the content ids come from the cache, and nothing is written.
  const again = await importFcp({ project: 'joined', bundle: live });
  assert.deepEqual([again.json.unchanged, again.json.files.read], [true, 0]);
  // A link that goes nowhere: that file is no longer joined, and its uses go with the new read.
  fs.unlinkSync(path.join(live, 'Event 1', 'Original Media', 'm2.mp4'));
  const third = await importFcp({ project: 'joined', bundle: live });
  assert.deepEqual([third.json.unchanged, third.json.files.found, third.json.files.missing], [false, 2, 1]);
  assert.deepEqual(usesOf(d.store, 'joined', ids.m2), []);
  assert.equal(usesOf(d.store, 'joined', ids.m1).length, 1);
});

test('a watch reads each new finished backup once, as a background job on the light loop', async () => {
  const { live, files } = await liveLibrary(path.join(dir, 'Watched live', 'Library.fcpbundle'));
  const root = path.join(dir, 'Watched backups');
  const name = 'Trip Library 7';
  const backup = (stamp, iso, v2 = false) => makeLibrary(path.join(root, name, `${stamp}_EST.fcpbundle`), { backupDate: iso, originalURL: pathToFileURL(live).href, media: files, v2 });
  backup('20250302_1000', '2025-03-02T15:00:00Z');
  const d3 = await startTestDaemon('fcp-watch', { qos: 'tier', fcpWait: { quiet: 0, settle: 0 }, fcpWatchMs: 3600000 });
  const watch = (body) => request(`http://127.0.0.1:${d3.port}/api/import/fcp/watch`, { method: body ? 'POST' : 'GET', headers: bearer(d3.leadToken), ...(body ? { body } : {}) });
  try {
    const lane = await mint(d3, 'lane-w', ['read', 'propose']);
    assert.equal((await request(`http://127.0.0.1:${d3.port}/api/import/fcp/watch`, { method: 'POST', headers: bearer(lane), body: { project: 'watched' } })).status, 403);
    assert.equal((await watch({ project: 'watched', bundle: live })).status, 422, 'a watch reads backups only');
    const on = await watch({ project: 'watched', backups: { root, library: name } });
    assert.equal(on.status, 201, on.text);
    assert.equal(on.json.queued, 1);
    await d3.ingest.idle();
    const reads = () => d3.store.listJobs({ project: 'watched', limit: 50 }).filter((j) => j.kind === 'fcp-read');
    const [first] = reads();
    assert.equal(first.status, 'done', JSON.stringify(first));
    assert.deepEqual([first.resource, first.data.qos, first.data.unchanged, first.data.files.found], ['light', 'background', false, 3]);
    assert.deepEqual(d3.fcpWatch.tick(), [], 'the same backup is not read twice');
    backup('20250302_1015', '2025-03-02T15:15:00Z', true);
    assert.equal(d3.fcpWatch.tick().length, 1);
    await d3.ingest.idle();
    const second = reads().find((j) => j.id !== first.id);
    assert.deepEqual([second.status, second.data.steps], ['done', 2]);
    assert.equal(d3.store.db.prepare("SELECT count(*) AS n FROM steps WHERE project = 'watched'").get().n, 2, 'the steps between the two backups');
    const listed = await watch();
    assert.equal(listed.json.watches.length, 1);
    assert.equal(listed.json.watches[0].library_named, true);
    const shown = listed.text + JSON.stringify(reads());
    assert.ok(!shown.includes(name) && !shown.includes(root), 'no library name or folder in the watch list or the jobs');
    assert.equal((await watch({ project: 'watched', backups: { root, library: name }, on: false })).json.off, true);
    assert.deepEqual((await watch()).json.watches, []);
  } finally { await d3.stop(); }
});

test('a guide that cannot be made leaves the read and its steps as they are, counted in the read and in one log line', async () => {
  const { importFcp: read } = await import('../src/fcp/connector.mjs');
  const lines = [];
  const store = Object.assign(Object.create(d.store), { addGuide() { throw new Error('the guide does not fit'); } });
  const opts = { store, project: 'unguided', dataDir: fs.realpathSync(d.dataDir), log: (l) => lines.push(l), child: false };
  await read({ ...opts, source: { bundle: v1 } });
  const out = await read({ ...opts, source: { bundle: v2 } });
  assert.deepEqual([out.unchanged, out.steps, out.guides, out.guides_not_made], [false, 2, 0, 1]);
  assert.ok(out.observations > 0);
  assert.match(out.line, / cut0 could not make the guide of 1 project with changes\.$/);
  assert.deepEqual(lines.filter((l) => /guide/.test(l)).map((l) => l.replace(/run \S+:/, 'run R:')), ['fcp: run R: no guide for 1 project with changes'], 'a count, no names');
  assert.deepEqual(d.store.listGuides({ project: 'unguided' }), []);
});
