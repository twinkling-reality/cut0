// A version's state (state, built_s, row, held), not-built parts and versions, live
// version_state updates via owner op and agent propose (HTTP + MCP), owner authority locks,
// scene scope, class P withholding, old-DB upgrade, and deterministic log replay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, makeMedia, startTestDaemon, ownerPost, boardGet, tool, mint, request, bearer, waitFor } from './helpers.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { createStory, storyOf } from '../src/story.mjs';
import { createScenePlans, planFilmParts } from '../src/scene-plan.mjs';
import { recordsOf, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { MODERN } from '../src/mcp.mjs';

const OWNER_READER = { owner: true, seen: () => true, shown: () => true };
const AGENT_NO_P = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true, lane: 'lane-a' };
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

function sampleLib() {
  const clip = (id, s, d) => ({ kind: 'clip', id, lane: 0, startR: at(s), durationR: at(d), sourceStartR: '0s', assetUIDs: ['U1'], tc: '00:00:00:00' });
  const proj = (id, name, event, frames) => ({
    id, name, event, durationR: at(frames), duration: frames, frameDuration: `${F24}s`, fps: 23.976, frameSize: [320, 180], modDate: '2025-06-10T10:00:00Z',
    timeline: [clip(`${id}-c`, 0, frames)], markers: [],
  });
  return {
    library: { libraryID: 'LIB-VS' },
    assets: [{ uid: 'U1', startR: '0s', durationR: '200s', uttype: 'public.quicktime-movie', fps: 23.976, video: true, audio: true, ref: 'clip.mov' }],
    projects: [
      proj('P-INTRO-V1', 'Intro v1', 'Opening', 960),
      proj('P-ONE-V2', 'Part One v2', 'Second cut', 1200),
      proj('P-TWO-V2', 'Part Two v2', 'Second cut', 2400),
    ],
  };
}

function setupStore(name) {
  const dir = tmpDir(name);
  const dbFile = path.join(dir, 'cut0.db');
  const s = openStore(dbFile);
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createStory({ store: s, previews: null });
  createScenePlans({ store: s });
  const { assets, items } = recordsOf(sampleLib(), { keepNames: true });
  const r = s.startRun(fcpEnv, 'demo', { params: { library: 'LIB-VS', digest: 'd1', names: true } });
  for (const a of assets) s.recordAsset(fcpEnv, 'demo', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  s.observe(r, items);
  return { s, dbFile };
}

const INTRO_V1 = sequenceAssetId('P-INTRO-V1');
const ONE_V2 = sequenceAssetId('P-ONE-V2');
const TWO_V2 = sequenceAssetId('P-TWO-V2');

test('version state validation, never guessed, not-built parts & versions in film and film_parts, and deterministic replay', () => {
  const { s, dbFile } = setupStore('vs-film-parts');

  // Invalid states, built_s, row, held and invalid unbuilt combinations are refused 422.
  for (const bad of [
    { name: 'X', current: ONE_V2, versions: [{ sequence: ONE_V2, state: 'finished' }] },
    { name: 'X', current: ONE_V2, versions: [{ sequence: ONE_V2, built_s: -1 }] },
    { name: 'X', current: ONE_V2, versions: [{ sequence: ONE_V2, built_s: '65' }] },
    { name: 'X', current: ONE_V2, versions: [{ sequence: ONE_V2, built_s: 86400 * 8 }] },
    { name: 'X', current: ONE_V2, versions: [{ sequence: ONE_V2, row: -1 }] },
    { name: 'X', current: ONE_V2, versions: [{ sequence: ONE_V2, row: 5.5 }] },
    { name: 'X', current: ONE_V2, versions: [{ sequence: ONE_V2, row: '   ' }] },
    { name: 'X', current: ONE_V2, versions: [{ sequence: ONE_V2, row: 'r'.repeat(201) }] },
    { name: 'X', current: ONE_V2, versions: [{ sequence: ONE_V2, held: '' }] },
    { name: 'X', current: ONE_V2, versions: [{ sequence: ONE_V2, held: 'h'.repeat(501) }] },
    { name: 'X', current: ONE_V2, versions: [{ label: 'Missing seq', state: 'building' }] },
    { name: 'X', current: ONE_V2, versions: [{ state: 'not built' }] },
    { current: null, versions: [{ label: 'No part name', state: 'not built' }] },
  ]) {
    assert.throws(() => ownerCommit(s, { op: 'film', project: 'demo', parts: [bad] }), refusal(/.+/, 422), JSON.stringify(bad));
  }

  // A film shape: Intro with superseded sequence + not-built v2 held on a title card; Part One done;
  // Part Two building with built_s, numeric row -> string, held; Part Three current: null (empty scene) with not-built version.
  ownerCommit(s, {
    op: 'film',
    project: 'demo',
    parts: [
      {
        name: 'Intro',
        current: INTRO_V1,
        versions: [
          { sequence: INTRO_V1, label: 'Intro v1', state: 'superseded', direction: 'Opens on the street' },
          { label: 'Intro v2', state: 'not built', planned_s: 30.5, direction: 'Opens on the ovens', held: 'TITLE-CARD' },
        ],
      },
      {
        name: 'Part One',
        current: ONE_V2,
        versions: [
          { sequence: ONE_V2, label: 'Part One v2', state: 'done', built_s: 48.5 },
        ],
      },
      {
        name: 'Part Two',
        current: TWO_V2,
        versions: [
          { sequence: TWO_V2, label: 'Part Two v2', state: 'building', built_s: 62.125, planned_s: 90.5, row: 14, held: 'owner go' },
        ],
      },
      {
        name: 'Part Three',
        current: null,
        versions: [
          { label: 'Part Three v2', state: 'not built', duration_s: 45.5, direction: 'Ends on the empty shop' },
        ],
      },
      {
        name: 'Unstated part',
        current: null,
        versions: [
          { label: 'Draft v1', state: 'not built' },
        ],
      },
    ],
  });

  const st = storyOf(s, 'demo', { reader: OWNER_READER });
  assert.deepEqual(st.film.children.map((c) => c.name), ['Intro', 'Part One', 'Part Two', 'Part Three', 'Unstated part']);

  // Intro: 1 sequence version (superseded) + 1 unbuilt version (not built, planned 30.5 s, held TITLE-CARD, side/preview null).
  const introOpts = st.film.children[0].choices.find((c) => c.kind === 'versions').options;
  assert.equal(introOpts.length, 2);
  assert.deepEqual(
    introOpts.map((o) => [o.label, o.state, o.built_s, o.row, o.held, o.sequence ?? null, o.current ?? false, o.side === null]),
    [
      ['Intro v1', 'superseded', null, null, null, INTRO_V1, true, false],
      ['Intro v2', 'not built', null, null, 'TITLE-CARD', null, false, true],
    ],
  );
  assert.equal(introOpts[1].duration_s, 30.5);
  assert.equal(introOpts[1].preview, null);

  // Part Two: building, built_s 62.125, row converted from integer 14 to string "14", held "owner go".
  const partTwoOpt = st.film.children[2].choices.find((c) => c.kind === 'versions').options[0];
  assert.deepEqual([partTwoOpt.state, partTwoOpt.built_s, partTwoOpt.row, partTwoOpt.held], ['building', 62.125, '14', 'owner go']);

  // Part Three: current: null creates empty scene (cut: null, made: 'empty', plays.from: 'nothing') with not-built version attached.
  const partThree = st.film.children[3];
  assert.equal(partThree.cut, null);
  assert.equal(partThree.plays.from, 'nothing');
  assert.equal(s.sceneRow('demo', partThree.id).made, 'empty');
  const partThreeOpt = partThree.choices.find((c) => c.kind === 'versions').options[0];
  assert.deepEqual([partThreeOpt.label, partThreeOpt.state, partThreeOpt.duration_s, partThreeOpt.built_s, partThreeOpt.row, partThreeOpt.held], ['Part Three v2', 'not built', 45.5, null, null, null]);

  // Never guessed when omitted: a branch with no state fields exposes all nulls.
  const plainBranch = s.addBranch(laneA, 'demo', { scene: partThree.id, label: 'Plain', rationale: 'no state given', ranges: [{ asset: ONE_V2, in: 0, out: 1 }] }).id;
  const plainRead = s.getBranch(plainBranch);
  assert.deepEqual([plainRead.state, plainRead.built_s, plainRead.row, plainRead.held], [null, null, null, null]);

  // Replace cleanly ends earlier current: null parts too without name collisions!
  ownerCommit(s, {
    op: 'film',
    project: 'demo',
    replace: true,
    parts: [
      { name: 'Part Three', current: ONE_V2, versions: [{ sequence: ONE_V2, label: 'Part Three now built', state: 'done' }] },
    ],
  });
  const afterReplace = storyOf(s, 'demo', { reader: OWNER_READER });
  assert.deepEqual(afterReplace.film.children.map((c) => c.name), ['Part Three']);
  assert.equal(afterReplace.film.children[0].cut.pieces[0].sequence, ONE_V2);

  // Replay and old-DB upgrade.
  const snap = s.snapshot();
  assert.deepEqual(s.rebuildViews().changed, []);
  assert.deepEqual(s.snapshot(), snap);
  assert.equal(s.verifyChain().ok, true);
  s.close();

  const raw = new DatabaseSync(dbFile);
  raw.exec('DROP TABLE branch_states');
  raw.close();
  const reopened = openStore(dbFile);
  const reStory = storyOf(reopened, 'demo', { reader: OWNER_READER });
  assert.equal(reStory.film.children[0].choices.find((c) => c.kind === 'versions').options[0].state, 'done');
  assert.equal(reopened.verifyChain().ok, true);
  reopened.close();
});

test('live version_state updates, owner authority lock, class P withholding, scene work scope, and HTTP/MCP parity', async () => {
  const dir = tmpDir('vs-live-daemon');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4']);
  const d = await startTestDaemon('vs-live', { dataDir: path.join(dir, 'data') });
  try {
    const ing = await tool(d, d.leadToken, 'ingest', { project: 'film', folder: path.join(dir, 'footage') });
    assert.equal(ing.status, 200, ing.text);
    await waitFor(() => d.store.listAssets('film').length === 1);
    const clip = d.store.listAssets('film')[0].id;

    // Import FCP library for film_parts lock test.
    const { assets: fcpAssets, items: fcpItems } = recordsOf(sampleLib(), { keepNames: true });
    const fcpRun = d.store.startRun(fcpEnv, 'film', { params: { library: 'LIB-VS', digest: 'd2', names: true } });
    for (const a of fcpAssets) d.store.recordAsset(fcpEnv, 'film', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
    d.store.observe(fcpRun, fcpItems);

    const tokA = await mint(d, 'lane-a');
    const tokB = await mint(d, 'lane-b');

    // Agent A groups parts with film_parts including a building version and a current: null part.
    const grouped = await tool(d, tokA, 'film_parts', {
      project: 'film',
      parts: [
        { name: 'Part Two', current: TWO_V2, versions: [{ sequence: TWO_V2, label: 'Part Two v2', state: 'building', built_s: 40, row: 'Row 8', held: 'sound pass' }] },
        { name: 'Part Three', current: null, versions: [{ label: 'Part Three v2', state: 'not built', planned_s: 45.5, held: 'owner go' }] },
      ],
    });
    assert.equal(grouped.status, 201, grouped.text);
    const bTwo = grouped.json.branches[0].id;
    const scTwo = grouped.json.scenes[0].id;
    const scThree = grouped.json.scenes[1].id;

    // Lane A updates its own branch state via propose version_states (partial update, int row -> string, clear held with null).
    const upA = await tool(d, tokA, 'propose', {
      project: 'film',
      version_states: [{ branch: bTwo, built_s: 65.5, row: 19, held: null }],
    });
    assert.equal(upA.status, 201, upA.text);

    const st1 = (await boardGet(d, '/api/board/story?project=film')).json;
    const opt1 = st1.film.children[0].choices.find((c) => c.kind === 'versions').options[0];
    assert.deepEqual([opt1.state, opt1.built_s, opt1.row, opt1.held], ['building', 65.5, '19', null]);

    // Lane B cannot update lane A's branch (403).
    const upB = await tool(d, tokB, 'propose', {
      project: 'film',
      version_states: [{ branch: bTwo, state: 'done' }],
    });
    assert.equal(upB.status, 403, upB.text);

    // Propose also supports branches with state fields and not-built branches without ranges.
    const propBr = await tool(d, tokA, 'propose', {
      project: 'film',
      branches: [
        { scene: scThree, label: 'Planned alt', rationale: 'later cut', state: 'not built', planned_s: 55, held: 'waiting on clip' },
        { scene: scTwo, label: 'Clip alt', rationale: 'tighter', state: 'building', built_s: 1.5, row: 'clip 1', ranges: [{ asset: clip, in: 0, out: 2 }] },
      ],
    });
    assert.equal(propBr.status, 201, propBr.text);
    const bPlanned = propBr.json.records.branches[0];
    const bClipAlt = propBr.json.records.branches[1];

    // Scene-scoped lane cannot update version_state on a branch outside its scene (403), CAN update its own inside its scene.
    const scoped = await request(`${d.api}/api/tokens`, {
      method: 'POST',
      body: { lane: 'lane-scoped', project: 'film', scene: scThree },
      headers: bearer(d.leadToken),
    });
    assert.equal(scoped.status, 201, scoped.text);
    const tokScoped = scoped.json.token;
    const scBr = (await tool(d, tokScoped, 'propose', {
      project: 'film',
      branches: [{ scene: scThree, label: 'Scoped draft', rationale: 'It waits for the clip of the boat', state: 'building', built_s: 10, ranges: [{ asset: clip, in: 0, out: 1 }] }],
    })).json.records.branches[0];
    assert.equal((await tool(d, tokScoped, 'propose', { project: 'film', version_states: [{ branch: scBr, built_s: 15, row: 'beat 2' }] })).status, 201);
    assert.equal((await tool(d, tokScoped, 'propose', { project: 'film', version_states: [{ branch: bTwo, built_s: 90 }] })).status, 403);

    // Owner updates version_state on lane A's branch with class: 'P' held & row text.
    const ownUp = await ownerPost(d, 'version_state', {
      project: 'film',
      branch: bTwo,
      row: 'Private row note',
      held: 'Waiting on family photo',
      class: 'P',
    });
    assert.equal(ownUp.status, 201, ownUp.text);

    // Owner sees class P row & held; agent without share.private gets PRIVATE withheld on both story read and cut0://branch/<id>!
    const ownerStory = (await boardGet(d, '/api/board/story?project=film')).json;
    const ownerOpt = ownerStory.film.children[0].choices.find((c) => c.kind === 'versions').options.find((o) => o.id === bTwo);
    assert.deepEqual([ownerOpt.state, ownerOpt.built_s, ownerOpt.row, ownerOpt.held], ['building', 65.5, 'Private row note', 'Waiting on family photo']);

    const agentStory = (await tool(d, tokA, 'read', { uri: 'cut0://story/film' })).json;
    const agentOpt = agentStory.film.children[0].choices.find((c) => c.kind === 'versions').options.find((o) => o.id === bTwo);
    assert.equal(agentOpt.state, 'building');
    assert.equal(agentOpt.built_s, 65.5);
    assert.match(agentOpt.row?.withheld, /^class P:/);
    assert.match(agentOpt.held?.withheld, /^class P:/);

    const branchRead = (await tool(d, tokA, 'read', { uri: `cut0://branch/${bTwo}` })).json.branch;
    assert.equal(branchRead.state, 'building');
    assert.match(branchRead.row?.withheld, /^class P:/);
    assert.match(branchRead.held?.withheld, /^class P:/);

    // Once owner has written version_state on lane A's branch, lane A CANNOT overwrite or clear it (HTTP 409 & MCP error & relays)!
    const blockedHttp = await tool(d, tokA, 'propose', {
      project: 'film',
      version_states: [{ branch: bTwo, held: null }],
    });
    assert.equal(blockedHttp.status, 409, blockedHttp.text);

    const META = { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1.0' } };
    const mcpRes = await request(`${d.api}/mcp`, {
      method: 'POST',
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'propose', arguments: { project: 'film', version_states: [{ branch: bTwo, state: 'done' }] }, _meta: META } },
      headers: { ...bearer(tokA), accept: 'application/json, text/event-stream', 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/call', 'mcp-name': 'propose' },
    });
    assert.equal(mcpRes.json?.result?.isError, true, mcpRes.text);

    // Owner version_state on an agent-grouped film_parts scene also locks film_parts replace: true!
    const hijack = await tool(d, tokB, 'film_parts', { project: 'film', replace: true, parts: [{ name: 'Hijack', current: ONE_V2 }] });
    assert.equal(hijack.status, 409, hijack.text);

    // Owner can still update or clear the state, and clearing held removes class P withholding.
    const ownClear = await ownerPost(d, 'version_state', { project: 'film', branch: bTwo, state: 'done', row: null, held: null });
    assert.equal(ownClear.status, 201, ownClear.text);
    const afterClear = (await tool(d, tokA, 'read', { uri: `cut0://branch/${bTwo}` })).json.branch;
    assert.deepEqual([afterClear.state, afterClear.built_s, afterClear.row, afterClear.held], ['done', 65.5, null, null]);

    // Owner-authored branch (from owner film op) cannot be updated by any agent (403), and bound tokens stay inside their project (403).
    d.store.createProject(DAEMON, { id: 'other', title: 'Other' });
    const fcpRunOther = d.store.startRun(fcpEnv, 'other', { params: { library: 'LIB-VS-2', digest: 'd3', names: true } });
    for (const a of fcpAssets) d.store.recordAsset(fcpEnv, 'other', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
    d.store.observe(fcpRunOther, fcpItems);
    const ownFilm = await ownerPost(d, 'film', {
      project: 'other',
      parts: [{ name: 'Owner Scene', current: ONE_V2, versions: [{ sequence: ONE_V2, label: 'Owner v1', state: 'building', built_s: 10 }] }],
    });
    assert.equal(ownFilm.status, 201, ownFilm.text);
    const ownBranch = (await boardGet(d, '/api/board/story?project=other')).json.film.children[0].choices.find((c) => c.kind === 'versions').options[0].id;
    assert.equal((await tool(d, tokA, 'propose', { project: 'other', version_states: [{ branch: ownBranch, state: 'done' }] })).status, 403);
    const boundTok = d.store.mintToken(DAEMON, { lane: 'run-999001', scopes: ['read', 'propose'], budget: { project: 'other' } }).token;
    assert.equal((await tool(d, boundTok, 'propose', { project: 'film', version_states: [{ branch: bClipAlt, state: 'done' }] })).status, 403);

    // Class P branch itself is completely withheld from agents without share.private (label, row, held hidden).
    const privBr = (await tool(d, tokA, 'propose', {
      project: 'film',
      branches: [{ scene: scThree, label: 'Secret label', rationale: 'private', state: 'building', row: 'Secret row', held: 'Secret person', class: 'P', ranges: [{ asset: clip, in: 0, out: 1 }] }],
    })).json.records.branches[0];
    assert.equal((await tool(d, tokA, 'read', { uri: `cut0://branch/${privBr}` })).status, 404);
    const agentStory2 = (await tool(d, tokA, 'read', { uri: 'cut0://story/film' })).json;
    assert.ok(!JSON.stringify(agentStory2).includes('Secret label'));
    assert.ok(!JSON.stringify(agentStory2).includes('Secret row'));
    assert.ok(!JSON.stringify(agentStory2).includes('Secret person'));

    // Missing all 4 fields on version_state is refused 422; unknown branch is 404.
    assert.equal((await ownerPost(d, 'version_state', { project: 'film', branch: bTwo })).status, 422);
    assert.equal((await ownerPost(d, 'version_state', { project: 'film', branch: 'b999999', state: 'done' })).status, 404);

    // Verify rebuild & chain integrity.
    assert.deepEqual(d.store.rebuildViews().changed, []);
    assert.equal(d.store.verifyChain().ok, true);
    assert.ok(bPlanned && bClipAlt);
  } finally {
    await d.stop();
  }
});
