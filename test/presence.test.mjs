// Presence read and owner person naming: seconds on screen per person, place, and object across
// the film, each part, each version, and unused footage; Class P/N, hold, and bound-token privacy.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, boardGet, ownerPost, tool, waitFor } from './helpers.mjs';
import { extractorActor } from '../src/refusal.mjs';

let d;
let dir;
let clipA;
let clipB;
let scene1;
let scene2;
let branch1;
let branch2;

const vec = (a, b, c) => [a, b, c, 0, 0, 0, 0, 0];

before(async () => {
  dir = tmpDir('presence');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4', 'late.mp4']);
  d = await startTestDaemon('presence', { dataDir: path.join(dir, 'data') });
  const ing = await tool(d, d.leadToken, 'ingest', { project: 'proj', folder: path.join(dir, 'footage') });
  assert.equal(ing.status, 200, ing.text);
  await waitFor(() => d.store.listAssets('proj').length === 2);
  const assets = d.store.listAssets('proj');
  clipA = assets.find((x) => Math.round(x.duration ?? 0) === 4).id;
  clipB = assets.find((x) => Math.round(x.duration ?? 0) === 2).id;

  // Enable vision.faces for proj.
  const setFaces = await ownerPost(d, 'setting', { project: 'proj', name: 'vision.faces', value: true });
  assert.equal(setFaces.status, 201, setFaces.text);

  // Inject deterministic local observations (faces, vision.frames, owner-only meta.place).
  const ext = extractorActor('vision', 'test', '1');
  const runA = d.store.startRun(ext, 'proj', { asset: clipA, params: {} });
  d.store.observe(runA, [
    {
      name: 'vision.faces',
      value: {
        frames: [
          { t: 0.5, faces: [{ print: vec(1, 0, 0) }] },
          { t: 1.5, faces: [{ print: vec(1, 0, 0) }, { print: vec(0, 1, 0) }] },
          { t: 2.5, faces: [{ print: vec(0, 1, 0) }] },
          { t: 3.5, faces: [{ print: vec(0, 1, 0) }] },
        ],
      },
    },
    {
      name: 'vision.frames',
      value: {
        frames: [
          { t: 0.5, people: 1, faces: 1, labels: [['beach', 0.9], ['guitar', 0.8]] },
          { t: 1.5, people: 2, faces: 2, labels: [['beach', 0.85], ['guitar', 0.7]] },
          { t: 2.5, people: 1, faces: 1, labels: [['beach', 0.8], ['hat', 0.75]] },
          { t: 3.5, people: 1, faces: 1, labels: [['beach', 0.8], ['hat', 0.75]] },
        ],
      },
    },
    { name: 'meta.place', value: { lat: 37.8, lon: -122.4, name: 'Harbor Cove' }, class: 'N' },
  ]);

  const runB = d.store.startRun(ext, 'proj', { asset: clipB, params: {} });
  d.store.observe(runB, [
    {
      name: 'vision.faces',
      value: {
        frames: [
          { t: 0.5, faces: [{ print: vec(1, 0, 0) }] },
          { t: 1.5, faces: [{ print: vec(1, 0, 0) }] },
        ],
      },
    },
    {
      name: 'vision.frames',
      value: {
        frames: [
          { t: 0.5, people: 1, faces: 1, labels: [['mountain', 0.9], ['backpack', 0.8]] },
          { t: 1.5, people: 1, faces: 1, labels: [['mountain', 0.9], ['backpack', 0.8]] },
        ],
      },
    },
  ]);

  // Create two scenes and two versions: Part 1 picks clipA [0..2], Part 2 picks clipB [0..2];
  // clipA [2..4] remains unused footage!
  assert.equal((await ownerPost(d, 'scene', { project: 'proj', action: 'add', name: 'Arrival' })).status, 201);
  assert.equal((await ownerPost(d, 'scene', { project: 'proj', action: 'add', name: 'Overlook' })).status, 201);
  const story = await boardGet(d, '/api/board/story?project=proj');
  scene1 = story.json.film.children.find((s) => s.name === 'Arrival').id;
  scene2 = story.json.film.children.find((s) => s.name === 'Overlook').id;

  const p1 = await tool(d, d.leadToken, 'propose', {
    project: 'proj',
    branches: [
      { scene: scene1, label: 'Arrival A', rationale: 'Establish arrival shot.', state: 'done', ranges: [{ asset: clipA, in: 0, out: 2 }] },
      { scene: scene1, label: 'Arrival Alt', rationale: 'Hold longer on second subject.', state: 'done', ranges: [{ asset: clipA, in: 1, out: 4 }] },
      { scene: scene2, label: 'Overlook A', rationale: 'Follow up with wide overlook.', state: 'done', ranges: [{ asset: clipB, in: 0, out: 2 }] },
      { scene: scene2, label: 'Overlook Alt', rationale: 'Short overlook cut.', state: 'done', ranges: [{ asset: clipB, in: 0, out: 1 }] },
    ],
  });
  assert.equal(p1.status, 201, p1.text);
  branch1 = p1.json.records.branches[0];
  branch2 = p1.json.records.branches[2];

  // Pick Arrival A for scene1 and Overlook A for scene2 so they play in the film.
  assert.equal((await ownerPost(d, 'precedent', { project: 'proj', kind: 'pick', scene: scene1, branches: [branch1, p1.json.records.branches[1]], pick: branch1 })).status, 201);
  assert.equal((await ownerPost(d, 'precedent', { project: 'proj', kind: 'pick', scene: scene2, branches: [branch2, p1.json.records.branches[3]], pick: branch2 })).status, 201);
});

after(async () => { await d?.stop(); });

test('presence computes seconds per named person, place, and object across film, parts, versions, and unused footage', async () => {
  // Owner names person-1 (Class P default) and person-2 (Class D).
  const n1 = await ownerPost(d, 'name_person', { project: 'proj', person: 'person-1', name: 'Speaker Alpha' });
  assert.equal(n1.status, 201, n1.text);
  const n2 = await ownerPost(d, 'name_person', { project: 'proj', person: 'person-2', name: 'Speaker Beta', class: 'D' });
  assert.equal(n2.status, 201, n2.text);

  // Verify faces read also exposes owner-assigned names to the owner and gates Class P from agents.
  const facesOwner = await boardGet(d, '/api/board/faces?project=proj');
  assert.equal(facesOwner.status, 200, facesOwner.text);
  assert.equal(facesOwner.json.clusters.find((c) => c.id === 'person-1').name, 'Speaker Alpha');
  assert.equal(facesOwner.json.clusters.find((c) => c.id === 'person-2').name, 'Speaker Beta');

  // Who is in a clip stands in its record by the same numbers and names.
  const inClip = facesOwner.json.clusters.find((c) => c.id === 'person-1').assets[0];
  const rec = await boardGet(d, `/api/board/asset/${inClip}/record?project=proj`);
  const there = facesOwner.json.clusters.filter((c) => c.assets.includes(inClip)).map((c) => [c.id, c.name ?? null]);
  assert.ok(there.length);
  assert.deepEqual(rec.json.who.map((x) => [x.id, x.name]).sort(), there.sort());

  // Owner board presence read.
  const res = await boardGet(d, '/api/board/presence?project=proj');
  assert.equal(res.status, 200, res.text);
  const body = res.json;
  assert.equal(body.vision_faces_enabled, true);
  assert.equal(body.film.duration_s, 4);

  // Person-1 appears in clipA [0..2] (2s) + clipB [0..2] (2s) = 4s in the film.
  const pAlpha = body.film.people.find((p) => p.id === 'person-1');
  assert.ok(pAlpha);
  assert.equal(pAlpha.name, 'Speaker Alpha');
  assert.equal(pAlpha.named, true);
  assert.equal(pAlpha.seconds, 4);

  // Person-2 appears in clipA [1..2] (1s) in film, and [2..4] (2s) in unused footage!
  const pBeta = body.film.people.find((p) => p.id === 'person-2');
  assert.ok(pBeta);
  assert.equal(pBeta.name, 'Speaker Beta');
  assert.equal(pBeta.seconds, 1);

  // Places include owner-only meta.place ("Harbor Cove") + Vision places ("beach", "mountain").
  assert.ok(body.film.places.some((pl) => pl.label === 'Harbor Cove' && pl.seconds === 2));
  assert.ok(body.film.places.some((pl) => pl.label === 'beach' && pl.seconds === 2));
  assert.ok(body.film.places.some((pl) => pl.label === 'mountain' && pl.seconds === 2));

  // Objects include guitar (2s) and backpack (2s) in film, while hat is ONLY in unused footage!
  assert.ok(body.film.objects.some((o) => o.label === 'guitar' && o.seconds === 2));
  assert.ok(body.film.objects.some((o) => o.label === 'backpack' && o.seconds === 2));
  assert.ok(!body.film.objects.some((o) => o.label === 'hat'));

  // Parts and versions breakdown.
  assert.equal(body.parts.length, 2);
  const part1 = body.parts.find((pt) => pt.id === scene1);
  assert.equal(part1.versions.length, 2);
  const altV = part1.versions.find((v) => v.label === 'Arrival Alt');
  assert.equal(altV.duration_s, 3);
  assert.ok(altV.objects.some((o) => o.label === 'hat' && o.seconds === 2));

  // Unused footage shows clipA [2..4] with person-2 (2s) and hat (2s)!
  assert.ok(body.unused.duration_s >= 2);
  assert.ok(body.unused.people.some((p) => p.id === 'person-2' && p.name === 'Speaker Beta' && p.seconds === 2));
  assert.ok(body.unused.objects.some((o) => o.label === 'hat' && o.seconds === 2));

  // Agent read: Class P name ("Speaker Alpha") and Class N meta.place ("Harbor Cove") stay withheld!
  const agentRead = await tool(d, d.leadToken, 'read', { uri: 'cut0://presence/proj' });
  assert.equal(agentRead.status, 200, agentRead.text);
  const agentAlpha = agentRead.json.film.people.find((p) => p.id === 'person-1');
  assert.equal(agentAlpha.name, null);
  assert.equal(agentAlpha.label, 'person-1');
  const agentBeta = agentRead.json.film.people.find((p) => p.id === 'person-2');
  assert.equal(agentBeta.name, 'Speaker Beta');
  assert.ok(!agentRead.json.film.places.some((pl) => pl.label === 'Harbor Cove'));

  // Sample stills appear for owner face clusters and unnamed GPS cells; name_place names the cell everywhere.
  assert.ok(pAlpha.sample_still?.of?.asset, 'person cluster carries sample_still for owner');
  assert.ok(Array.isArray(body.unnamed_places) && body.unnamed_places.some((u) => u.cell === '37.8,-122.4' && u.sample_still?.of?.asset));
  const np = await ownerPost(d, 'name_place', { project: 'proj', cell: '37.8,-122.4', name: 'Coastal Bluff' });
  assert.equal(np.status, 201, np.text);
  const resAfterPlace = await boardGet(d, '/api/board/presence?project=proj');
  assert.equal(resAfterPlace.status, 200, resAfterPlace.text);
  assert.ok(resAfterPlace.json.named_places.some((pl) => pl.cell === '37.8,-122.4' && pl.name === 'Coastal Bluff'));
  assert.ok(!resAfterPlace.json.unnamed_places.some((u) => u.cell === '37.8,-122.4'));
  assert.ok(resAfterPlace.json.film.places.some((pl) => pl.label === 'Coastal Bluff' && pl.seconds === 2));

  // Chain and view rebuild verify cleanly.
  assert.equal(d.store.verifyChain().ok, true);
  assert.deepEqual(d.store.rebuildViews().changed, []);
});
