// The route before (prior_routes) via owner op prior_route, agent propose prior_routes,
// and film / film_parts prior_routes, with replaced_by scene tracking across split/merge,
// owner authority locks, class P withholding, scene work scope, HTTP/MCP parity, old-DB upgrade,
// and deterministic replay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, makeMedia, startTestDaemon, ownerPost, boardGet, tool, mint, request, bearer, waitFor } from './helpers.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { createStory, storyOf } from '../src/story.mjs';
import { createScenePlans } from '../src/scene-plan.mjs';
import { createPriorRoutes, priorRouteChange } from '../src/prior-routes.mjs';
import { recordsOf, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { MODERN } from '../src/mcp.mjs';

const OWNER_READER = { owner: true, seen: () => true, shown: () => true };
const AGENT_NO_P = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true, lane: 'lane-a' };
const AGENT_WITH_P = { owner: false, seen: () => true, shown: () => true, lane: 'lane-a' };
const refusal = (re, status) => (e) => e.name === 'Refusal' && re.test(e.message) && (!status || e.status === status);
const laneA = agentActor('lane-a', { tool: 'test-model' });
const laneB = agentActor('lane-b', { tool: 'test-model' });
const fcpEnv = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
const F24 = '1001/24000';
const at = (frames) => `${frames * 1001}/24000s`;

function ownerCommit(store, ops) {
  const b = store.ownerBegin(Array.isArray(ops) ? ops : [ops]);
  return store.ownerFinish({ challenge: b.challenge, events: b.events });
}

function routeLib() {
  const clip = (id, s, d) => ({ kind: 'clip', id, lane: 0, startR: at(s), durationR: at(d), sourceStartR: '0s', assetUIDs: ['U1'], tc: '00:00:00:00' });
  const proj = (id, name, event, frames) => ({
    id, name, event, durationR: at(frames), duration: frames, frameDuration: `${F24}s`, fps: 23.976, frameSize: [320, 180], modDate: '2025-06-10T10:00:00Z',
    timeline: [clip(`${id}-c`, 0, frames)], markers: [],
  });
  return {
    library: { libraryID: 'LIB-ROUTE' },
    assets: [{ uid: 'U1', startR: '0s', durationR: '600s', uttype: 'public.quicktime-movie', fps: 23.976, video: true, audio: true, ref: 'clip.mov' }],
    projects: [
      proj('P-FILM-V1', 'Film v1', 'Film', 4800),
      proj('P-S1', 'Bread at dawn', 'Days', 720),
      proj('P-S2', 'Market', 'Days', 1440),
      proj('P-S3', 'Ferry', 'Days', 480),
      proj('P-S4', 'Night shift', 'Days', 960),
      proj('P-CODA', 'Epilogue', 'Days', 360),
      proj('P-TAG', 'Postcard', 'Ending', 120),
      proj('P-ONE', 'Part One v2', 'Second cut', 2400),
      proj('P-TWO', 'Part Two v2', 'Second cut', 2160),
    ],
  };
}

const FILM_V1 = sequenceAssetId('P-FILM-V1');
const S1 = sequenceAssetId('P-S1');
const S2 = sequenceAssetId('P-S2');
const S3 = sequenceAssetId('P-S3');
const S4 = sequenceAssetId('P-S4');
const CODA = sequenceAssetId('P-CODA');
const TAG = sequenceAssetId('P-TAG');
const PART_ONE = sequenceAssetId('P-ONE');
const PART_TWO = sequenceAssetId('P-TWO');

function setupStore(name) {
  const dir = tmpDir(name);
  const dbFile = path.join(dir, 'cut0.db');
  const s = openStore(dbFile);
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createStory({ store: s, previews: null });
  createScenePlans({ store: s });
  createPriorRoutes({ store: s });
  const { assets, items } = recordsOf(routeLib(), { keepNames: true });
  const r = s.startRun(fcpEnv, 'demo', { params: { library: 'LIB-ROUTE', digest: 'd1', names: true } });
  for (const a of assets) s.recordAsset(fcpEnv, 'demo', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  s.observe(r, items);
  return { s, dbFile };
}

test('prior_route add/update/end, library durations, live_replaced_by through split/merge, class P withholding, old-DB upgrade, rebuild', () => {
  const { s, dbFile } = setupStore('pr-unit');

  // Build film parts AND attach an owner prior route referencing new parts in one film op!
  ownerCommit(s, {
    op: 'film',
    project: 'demo',
    parts: [
      { name: 'Part One', current: PART_ONE, versions: [{ sequence: PART_ONE, label: 'Part One v2', state: 'done' }] },
      { name: 'Part Two', current: PART_TWO, versions: [{ sequence: PART_TWO, label: 'Part Two v2', state: 'building', built_s: 40 }] },
      { name: 'Part Three', current: null, versions: [{ label: 'Part Three v2', state: 'not built', planned_s: 50 }] },
    ],
    prior_routes: [
      {
        name: 'Whole Film v1',
        sequence: FILM_V1,
        dropped_at: '2025-06-10',
        why: 'Dropped for a cut in three parts.',
        pieces: [
          { name: 'Bread at dawn', sequence: S1, replaced_by: 'Part One', why: 'The ovens open the film now' },
          { name: 'Market', sequence: S2, replaced_by: 'Part One' },
          { name: 'Ferry', sequence: S3, replaced_by: 'Part Two' },
          { name: 'Night shift', sequence: S4, replaced_by: 'Part Two' },
          { name: 'Epilogue', sequence: CODA, replaced_by: 'Part Three' },
          { name: 'Postcard', sequence: TAG, replaced_by: null, why: 'Left out of the second cut' },
        ],
      },
    ],
  });

  const st1 = storyOf(s, 'demo', { reader: OWNER_READER });
  const scA = st1.film.children[0].id;
  const scB = st1.film.children[1].id;
  const scC = st1.film.children[2].id;
  assert.equal(st1.prior_routes.length, 1);
  const rt1 = st1.prior_routes[0];
  assert.match(rt1.id, /^rt\d+$/);
  assert.equal(rt1.name, 'Whole Film v1');
  assert.equal(rt1.sequence, FILM_V1);
  assert.ok(rt1.duration_s > 200 && rt1.duration_s < 201, `got ${rt1.duration_s}`);
  assert.equal(rt1.dropped_at, '2025-06-10');
  assert.deepEqual(rt1.by, { owner: true });
  assert.equal(rt1.class, 'D');
  assert.deepEqual(rt1.pieces.map((p) => [p.name, p.replaced_by, p.live_replaced_by, p.why]), [
    ['Bread at dawn', scA, [scA], 'The ovens open the film now'],
    ['Market', scA, [scA], null],
    ['Ferry', scB, [scB], null],
    ['Night shift', scB, [scB], null],
    ['Epilogue', scC, [scC], null],
    ['Postcard', null, [], 'Left out of the second cut'],
  ]);
  assert.ok(rt1.pieces[0].duration_s > 30 && rt1.pieces[0].duration_s < 31);

  // Split Part One into two scenes -> live_replaced_by follows split into both new live scenes!
  const spEv = ownerCommit(s, { op: 'scene', project: 'demo', action: 'split', scene: scA, at_s: 60, names: ['Part One first', 'Part One second'] })[0].id;
  const scA1 = `sc${spEv}`;
  const scA2 = `sc${spEv}-2`;
  const stAfterSplit = storyOf(s, 'demo', { reader: OWNER_READER });
  assert.deepEqual(stAfterSplit.prior_routes[0].pieces[0].replaced_by, scA);
  assert.deepEqual(stAfterSplit.prior_routes[0].pieces[0].live_replaced_by, [scA1, scA2]);

  // Single-scene read filters prior_routes to those whose pieces map into the subtree!
  const subC = storyOf(s, 'demo', { reader: OWNER_READER, scene: scC });
  assert.equal(subC.prior_routes.length, 1);

  // Owner updates and adds a class P prior route (default dropped_at = event time).
  ownerCommit(s, { op: 'prior_route', project: 'demo', action: 'update', route: rt1.id, why: 'Updated drop rationale.' });
  assert.equal(storyOf(s, 'demo', { reader: OWNER_READER }).prior_routes[0].why, 'Updated drop rationale.');

  const privEv = ownerCommit(s, {
    op: 'prior_route',
    project: 'demo',
    action: 'add',
    name: 'Private rough cut',
    why: 'Mentions private family scene',
    class: 'P',
    pieces: [{ name: 'Secret opening', duration_s: 12.5, replaced_by: scA1 }],
  })[0];
  const rtPriv = privEv.ref;
  const ownerRoutes = storyOf(s, 'demo', { reader: OWNER_READER }).prior_routes;
  const ownPriv = ownerRoutes.find((r) => r.id === rtPriv);
  assert.equal(ownPriv.name, 'Private rough cut');
  assert.equal(ownPriv.dropped_at, privEv.time);
  assert.equal(ownPriv.duration_s, null);
  assert.equal(ownPriv.pieces[0].duration_s, 12.5);

  // Agent without share.private sees class P route withheld; agent with share.private sees full route.
  const agNoP = storyOf(s, 'demo', { reader: AGENT_NO_P }).prior_routes.find((r) => r.id === rtPriv);
  assert.equal(agNoP.name, undefined);
  assert.equal(agNoP.why, undefined);
  assert.equal(agNoP.pieces, undefined);
  assert.match(agNoP.withheld, /^class P:/);
  const agWithP = storyOf(s, 'demo', { reader: AGENT_WITH_P }).prior_routes.find((r) => r.id === rtPriv);
  assert.equal(agWithP.name, 'Private rough cut');

  // Validation refusals.
  for (const [bad, status] of [
    [{ action: 'add', why: 'no name', pieces: [{ name: 'p' }] }, 422],
    [{ action: 'add', name: 'No why', pieces: [{ name: 'p' }] }, 422],
    [{ action: 'add', name: 'Ctrl why', why: '\u0000\u0007\u001b', pieces: [{ name: 'p' }] }, 422],
    [{ action: 'add', name: 'Ctrl piece why', why: 'ok', pieces: [{ name: 'p', why: '\u0000\u0007\u001b' }] }, 422],
    [{ action: 'update', route: rt1.id, why: '\u0000\u001f' }, 422],
    [{ action: 'add', name: 'No pieces', why: 'x', pieces: [] }, 422],
    [{ action: 'add', name: 'Bad date', why: 'x', dropped_at: 'yesterday', pieces: [{ name: 'p' }] }, 422],
    [{ action: 'add', name: 'Bad seq', why: 'x', sequence: 'a0000000000000000', pieces: [{ name: 'p' }] }, 404],
    [{ action: 'add', name: 'Bad scene', why: 'x', pieces: [{ name: 'p', replaced_by: 'NoSuchScene' }] }, 404],
    [{ action: 'update', route: 'rt999999', why: 'x' }, 404],
    [{ action: 'update', route: rt1.id }, 422],
  ]) {
    assert.throws(() => ownerCommit(s, { op: 'prior_route', project: 'demo', ...bad }), refusal(/.+/, status), JSON.stringify(bad));
  }
  // Control characters inside why on route and piece are stripped cleanly.
  const cleanEv = ownerCommit(s, {
    op: 'prior_route', project: 'demo', action: 'add', name: 'Ctrl stripped',
    why: 'Dropped\u0000\u0007early\u001b!', pieces: [{ name: 'P1', why: 'Folded\u0007in' }],
  })[0];
  const cleaned = s.getPriorRoute(cleanEv.ref);
  assert.equal(cleaned.why, 'Dropped early !');
  assert.equal(cleaned.pieces[0].why, 'Folded in');
  ownerCommit(s, { op: 'prior_route', project: 'demo', action: 'end', route: cleanEv.ref });

  // End route hides it from story.prior_routes and blocks further updates (409).
  ownerCommit(s, { op: 'prior_route', project: 'demo', action: 'end', route: rtPriv });
  assert.deepEqual(storyOf(s, 'demo', { reader: OWNER_READER }).prior_routes.map((r) => r.id), [rt1.id]);
  assert.throws(() => ownerCommit(s, { op: 'prior_route', project: 'demo', action: 'update', route: rtPriv, why: 'late' }), refusal(/ended/, 409));

  // Agent cannot update or end owner's prior route (403).
  assert.throws(() => priorRouteChange(s, laneA, 'demo', { action: 'update', route: rt1.id, why: 'hijack' }), refusal(/owner's/, 403));
  assert.throws(() => priorRouteChange(s, laneA, 'demo', { action: 'end', route: rt1.id }), refusal(/owner's/, 403));

  // Rebuild, verifyChain, and old-DB upgrade.
  const snap = s.snapshot();
  assert.deepEqual(s.rebuildViews().changed, []);
  assert.deepEqual(s.snapshot(), snap);
  assert.equal(s.verifyChain().ok, true);
  s.close();

  const raw = new DatabaseSync(dbFile);
  raw.exec('DROP TABLE prior_routes');
  raw.close();
  const reopened = openStore(dbFile);
  assert.equal(reopened.listPriorRoutes('demo').filter((r) => r.status === 'live').length, 1);
  assert.equal(reopened.getPriorRoute(rt1.id).why, 'Updated drop rationale.');
  assert.equal(reopened.verifyChain().ok, true);
  reopened.close();
});

test('prior_routes via HTTP & MCP propose and film_parts, author locks, scene scope, and owner scene lock', async () => {
  const dir = tmpDir('pr-daemon');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4']);
  const d = await startTestDaemon('pr-daemon', { dataDir: path.join(dir, 'data') });
  try {
    await tool(d, d.leadToken, 'ingest', { project: 'film', folder: path.join(dir, 'footage') });
    await waitFor(() => d.store.listAssets('film').length === 1);
    const { assets: fcpAssets, items: fcpItems } = recordsOf(routeLib(), { keepNames: true });
    const fcpRun = d.store.startRun(fcpEnv, 'film', { params: { library: 'LIB-ROUTE', digest: 'd2', names: true } });
    for (const a of fcpAssets) d.store.recordAsset(fcpEnv, 'film', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
    d.store.observe(fcpRun, fcpItems);

    const tokA = await mint(d, 'lane-a');
    const tokB = await mint(d, 'lane-b');

    // Agent A groups parts AND adds a prior route in one film_parts call!
    const fp = await tool(d, tokA, 'film_parts', {
      project: 'film',
      parts: [
        { name: 'Part One', current: PART_ONE },
        { name: 'Part Two', current: PART_TWO },
      ],
      prior_routes: [
        {
          name: 'Agent v1 route',
          sequence: FILM_V1,
          why: 'Replaced by Part One and Part Two',
          pieces: [
            { name: 'Bread', sequence: S1, replaced_by: 'Part One' },
            { name: 'Ferry', sequence: S3, replaced_by: 'Part Two' },
          ],
        },
      ],
    });
    assert.equal(fp.status, 201, fp.text);
    assert.equal(fp.json.prior_routes.length, 1);
    const rtAgent = fp.json.prior_routes[0].id;
    const scA = fp.json.scenes[0].id;
    const scB = fp.json.scenes[1].id;

    // Lane A updates its own prior route via MCP propose; lane B is refused 403!
    const META = { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1.0' } };
    const mcpPropose = (token, args) => request(`${d.api}/mcp`, {
      method: 'POST',
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'propose', arguments: args, _meta: META } },
      headers: { ...bearer(token), accept: 'application/json, text/event-stream', 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/call', 'mcp-name': 'propose' },
    });
    const upA = await mcpPropose(tokA, { project: 'film', prior_routes: [{ action: 'update', route: rtAgent, why: 'Clarified drop reason' }] });
    assert.equal(upA.json?.result?.isError, false, upA.text);

    const upB = await tool(d, tokB, 'propose', { project: 'film', prior_routes: [{ action: 'update', route: rtAgent, why: 'lane B hijack' }] });
    assert.equal(upB.status, 403, upB.text);
    const endB = await tool(d, tokB, 'propose', { project: 'film', prior_routes: [{ action: 'end', route: rtAgent }] });
    assert.equal(endB.status, 403, endB.text);

    // Scene-scoped lane cannot create/update a prior route pointing to a scene outside its work (403).
    const scoped = await request(`${d.api}/api/tokens`, {
      method: 'POST',
      body: { lane: 'lane-scoped', project: 'film', scene: scA },
      headers: bearer(d.leadToken),
    });
    const tokScoped = scoped.json.token;
    assert.equal((await tool(d, tokScoped, 'propose', {
      project: 'film',
      prior_routes: [{ action: 'add', name: 'Outside', why: 'touches B', pieces: [{ name: 'P', replaced_by: scB }] }],
    })).status, 403);
    const addedScoped = await tool(d, tokScoped, 'propose', {
      project: 'film',
      prior_routes: [{ action: 'add', name: 'Inside A', why: 'only A', pieces: [{ name: 'P', replaced_by: scA }] }],
    });
    assert.equal(addedScoped.status, 201, addedScoped.text);
    const rtScoped = addedScoped.json.records.prior_routes[0];

    // Owner splits scA into two scenes -> scene-scoped lane can still update and end its own prior route via liveSpans!
    const splitA = await ownerPost(d, 'scene', { project: 'film', action: 'split', scene: scA, at_s: 30, names: ['Part One first', 'Part One second'] });
    assert.equal(splitA.status, 201, splitA.text);
    const scA1 = `sc${splitA.json.id}`;
    const upScoped = await tool(d, tokScoped, 'propose', {
      project: 'film',
      prior_routes: [{ action: 'update', route: rtScoped, why: 'still my route after split' }],
    });
    assert.equal(upScoped.status, 201, upScoped.text);
    assert.equal(d.store.getPriorRoute(rtScoped).why, 'still my route after split');
    // Unrelated scene-scoped lane on scB still gets 403 when touching rtScoped.
    const scopedB = await request(`${d.api}/api/tokens`, {
      method: 'POST',
      body: { lane: 'lane-scoped-b', project: 'film', scene: scB },
      headers: bearer(d.leadToken),
    });
    assert.equal((await tool(d, scopedB.json.token, 'propose', {
      project: 'film',
      prior_routes: [{ action: 'update', route: rtScoped, why: 'outside B' }],
    })).status, 403);
    // Re-add another route on scA1, merge scA1 + Part One second back together, and verify update/end works across merge too.
    const merged = await ownerPost(d, 'scene', { project: 'film', action: 'merge', scenes: [scA1, `sc${splitA.json.id}-2`], name: 'Part One merged' });
    assert.equal(merged.status, 201, merged.text);
    const scAMerged = `sc${merged.json.id}`;
    const endScoped = await tool(d, tokScoped, 'propose', {
      project: 'film',
      prior_routes: [{ action: 'end', route: rtScoped }],
    });
    assert.equal(endScoped.status, 201, endScoped.text);
    const reAdded = await tool(d, tokScoped, 'propose', {
      project: 'film',
      prior_routes: [{ action: 'add', name: 'Inside A merged', why: 'only A', pieces: [{ name: 'P', replaced_by: scAMerged }] }],
    });
    assert.equal(reAdded.status, 201, reAdded.text);

    // Owner adds a prior_route pointing to agent-grouped scAMerged -> locks film_parts replace: true (409)!
    const ownRt = await ownerPost(d, 'prior_route', {
      project: 'film',
      action: 'add',
      name: 'Owner v0',
      why: 'Owner rejected v0',
      pieces: [{ name: 'Old opening', replaced_by: scAMerged }],
    });
    assert.equal(ownRt.status, 201, ownRt.text);
    const rtOwner = ownRt.json.ref;
    assert.equal((await tool(d, tokA, 'propose', { project: 'film', prior_routes: [{ action: 'update', route: rtOwner, why: 'no' }] })).status, 403);
    assert.equal((await tool(d, tokB, 'film_parts', { project: 'film', replace: true, parts: [{ name: 'Wiped', current: PART_ONE }] })).status, 409);

    // Story read exposes all live routes cleanly.
    const st = (await boardGet(d, '/api/board/story?project=film')).json;
    assert.equal(st.prior_routes.length, 3);
    assert.deepEqual(d.store.rebuildViews().changed, []);
    assert.equal(d.store.verifyChain().ok, true);
  } finally {
    await d.stop();
  }
});
