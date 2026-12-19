// Analysis-driven plain clip labels (what, who, where, when) with file name kept as a detail and
// optional owner rename via hash-chained asset_label events.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, boardGet, ownerPost, tool, waitFor } from './helpers.mjs';
import { extractorActor } from '../src/refusal.mjs';
import { loadProjectLabelContext } from '../src/clip-labels.mjs';

let d;
let dir;
let clipA;
let clipB;

const vec = (a, b) => [a, b, 0, 0, 0, 0, 0, 0];

before(async () => {
  dir = tmpDir('clip-labels');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4', 'late.mp4']);
  // A name as a camera gives one.
  fs.renameSync(path.join(dir, 'footage', 'late.mp4'), path.join(dir, 'footage', 'IMG_0002.mp4'));
  d = await startTestDaemon('clip-labels', { dataDir: path.join(dir, 'data') });
  const ing = await tool(d, d.leadToken, 'ingest', { project: 'proj', folder: path.join(dir, 'footage') });
  assert.equal(ing.status, 200, ing.text);
  await waitFor(() => d.store.listAssets('proj').length === 2);
  const assets = d.store.listAssets('proj');
  clipA = assets.find((x) => Math.round(x.duration ?? 0) === 4).id;
  clipB = assets.find((x) => Math.round(x.duration ?? 0) === 2).id;

  assert.equal((await ownerPost(d, 'setting', { project: 'proj', name: 'vision.faces', value: true })).status, 201);
  const ext = extractorActor('vision', 'test', '1');
  const runA = d.store.startRun(ext, 'proj', { asset: clipA, params: {} });
  d.store.observe(runA, [
    { name: 'vision.labels', value: { labels: [['guitar', 0.92], ['beach', 0.85], ['outdoor', 0.99]] } },
    { name: 'vision.people', value: { max: 1, frames_with_people: 3, frames: 4 } },
    { name: 'vision.faces', value: { frames: [{ t: 1.0, faces: [{ print: vec(1, 0) }] }] } },
    { name: 'meta.place', value: { lat: 37.8, lon: -122.4, name: 'South Cove' }, class: 'N' },
    { name: 'meta.taken', value: { time: '2026-03-14T09:30:00Z', day: '2026-03-14' } },
  ]);
  assert.equal((await ownerPost(d, 'name_person', { project: 'proj', person: 'person-1', name: 'Alex' })).status, 201);
});

after(async () => { await d?.stop(); });

test('plain clip labels derive from local analysis, keep file_name detail, and support owner rename and clear', async () => {
  const m1 = await boardGet(d, '/api/board/media?project=proj');
  assert.equal(m1.status, 200, m1.text);
  const rowA = m1.json.assets.find((a) => a.id === clipA);
  const rowB = m1.json.assets.find((a) => a.id === clipB);

  assert.equal(rowA.file_name, 'clip30.mp4');
  assert.equal(rowA.name, 'clip30.mp4');
  assert.equal(rowA.label_source, 'analysis');
  assert.deepEqual(rowA.label_parts, {
    what: 'guitar',
    who: 'Alex',
    where: 'South Cove',
    when: 'Mar 14 morning',
  });
  assert.equal(rowA.label, 'Guitar at South Cove, Alex, Mar 14 morning');

  // Unanalyzed clip falls back cleanly to its file name.
  assert.equal(rowB.file_name, 'IMG_0002.mp4');
  assert.equal(rowB.label_source, 'filename');
  assert.equal(rowB.label, 'IMG_0002.mp4');

  // Record view returns the same label and file_name detail.
  const rec1 = await boardGet(d, `/api/board/asset/${clipA}/record?project=proj`);
  assert.equal(rec1.status, 200, rec1.text);
  assert.equal(rec1.json.label, 'Guitar at South Cove, Alex, Mar 14 morning');
  assert.equal(rec1.json.file_name, 'clip30.mp4');
  assert.equal(rec1.json.label_source, 'analysis');

  // Owner renames clipA; file_name stays preserved.
  const ren = await ownerPost(d, 'asset_label', { project: 'proj', asset: clipA, label: 'Opening acoustic solo' });
  assert.equal(ren.status, 201, ren.text);

  const m2 = await boardGet(d, '/api/board/media?project=proj');
  const rowA2 = m2.json.assets.find((a) => a.id === clipA);
  assert.equal(rowA2.label, 'Opening acoustic solo');
  assert.equal(rowA2.label_source, 'owner');
  assert.equal(rowA2.owner_label, 'Opening acoustic solo');
  assert.equal(rowA2.file_name, 'clip30.mp4');

  // Owner clears the rename (label: null) -> reverts cleanly to analysis label.
  const clr = await ownerPost(d, 'asset_label', { project: 'proj', asset: clipA, label: null });
  assert.equal(clr.status, 201, clr.text);

  const m3 = await boardGet(d, '/api/board/media?project=proj');
  const rowA3 = m3.json.assets.find((a) => a.id === clipA);
  assert.equal(rowA3.label_source, 'analysis');
  assert.equal(rowA3.label, 'Guitar at South Cove, Alex, Mar 14 morning');
  assert.equal(rowA3.owner_label, undefined);

  // Naming a GPS cell via name_place updates both the clip's plain label and place facets.
  const np = await ownerPost(d, 'name_place', { project: 'proj', cell: '37.8,-122.4', name: 'North Harbor' });
  assert.equal(np.status, 201, np.text);
  const m4 = await boardGet(d, '/api/board/media?project=proj');
  const rowA4 = m4.json.assets.find((a) => a.id === clipA);
  assert.equal(rowA4.label_parts.where, 'North Harbor');
  assert.equal(rowA4.label, 'Guitar at North Harbor, Alex, Mar 14 morning');
  const placeFacet = m4.json.facets.place.find((f) => f.value === '37.8,-122.4');
  assert.equal(placeFacet?.label, 'North Harbor');

  // Talking clip with no specific Vision labels falls back cleanly to a concise speech snippet.
  const spExt = extractorActor('speech', 'test', '1');
  const runB = d.store.startRun(spExt, 'proj', { asset: clipB, params: {} });
  d.store.observe(runB, [{ name: 'speech.text', in: 0, out: 1.5, class: 'P', value: { text: 'Let us head up to the ridge now' } }]);
  const m5 = await boardGet(d, '/api/board/media?project=proj');
  const rowB5 = m5.json.assets.find((a) => a.id === clipB);
  assert.equal(rowB5.label_source, 'analysis');
  assert.equal(rowB5.label_parts.what, '"Let us head up to the ridge now"');
  assert.equal(rowB5.label, '"Let us head up to the ridge now"');

  assert.equal(d.store.verifyChain().ok, true);
  assert.deepEqual(d.store.rebuildViews().changed, []);
});

test('a file somebody named keeps that name in every view of the owner, and an agent never hears it', async () => {
  // The same two clips in another film, the first in a file somebody named; macOS saw glass in it, a third sure.
  const folder = path.join(dir, 'second');
  await makeMedia(folder, ['clip30.mp4']);
  fs.renameSync(path.join(folder, 'clip30.mp4'), path.join(folder, 'door shut.mp4'));
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'two', folder })).status, 200);
  await waitFor(() => d.store.listAssets('two').length === 1);
  const id = d.store.listAssets('two')[0].id;
  const unsure = [0, 1, 2].map((t) => ({ t, labels: [['material', 0.34], ['raw_glass', 0.33]] }));
  d.store.observe(d.store.startRun(extractorActor('vision', 'test', '1'), 'two', { asset: id, params: {} }), [
    { name: 'vision.frames', value: { frames: unsure } },
    { name: 'vision.labels', value: { labels: [['material', 0.5], ['raw_glass', 0.5]] } },
    { name: 'vision.people', value: { max: 1, frames_with_people: 2, frames: 3 } },
  ]);
  const row = (await boardGet(d, '/api/board/media?project=two')).json.assets[0];
  const record = (await boardGet(d, `/api/board/asset/${id}/record?project=two`)).json;
  const mine = loadProjectLabelContext(d.store, 'two').forAsset(d.store.getAsset(id));
  for (const x of [row, record, mine]) assert.deepEqual([x.label, x.label_source, x.file_name], ['door shut', 'given', 'door shut.mp4']);
  const heard = loadProjectLabelContext(d.store, 'two', { isOwner: false, seen: () => true }).forAsset(d.store.getAsset(id));
  assert.deepEqual([heard.label, heard.label_source], ['1 person', 'analysis']);
  assert.doesNotMatch(JSON.stringify(heard), /door|shut|glass/);
});
