// Incremental film_parts patching (upsert_part, add_version, set_current, reorder_parts)
// across owner film op, agent HTTP/MCP film_parts tool, ownerSceneLock, relayGuard, and rebuildViews().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, request, board, bearer, ownerPost, tool, mint } from './helpers.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { recordsOf, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { createScenePlans, planFilmParts, planFilmPatch } from '../src/scene-plan.mjs';
import { createThreads } from '../src/threads.mjs';
import { createPriorRoutes } from '../src/prior-routes.mjs';
import { createStory, storyOf } from '../src/story.mjs';
import { MODERN } from '../src/mcp.mjs';

const OWNER_READER = { owner: true, seen: () => true, shown: () => true };
const META = { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };

const P1A = sequenceAssetId('PROJ-1A');
const P1B = sequenceAssetId('PROJ-1B');
const P2A = sequenceAssetId('PROJ-2A');
const P2B = sequenceAssetId('PROJ-2B');
const P3A = sequenceAssetId('PROJ-3A');

function fcpDoc() {
  const mk = (id, name, dur) => ({
    id, name, event: 'Main', durationR: `${dur}s`, duration: dur, frameDuration: '1/25s', fps: 25, frameSize: [320, 180],
    timeline: [{ kind: 'clip', id: `${id}-c1`, lane: 0, startR: '0s', durationR: `${dur}s`, sourceStartR: '0s', assetUIDs: ['U-A'], tc: '00:00:00:00' }],
  });
  return {
    library: { libraryID: 'PATCH-LIB' },
    assets: [{ uid: 'U-A', startR: '0s', durationR: '30s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: false }],
    projects: [
      mk('PROJ-1A', 'Private Intro A', 4),
      mk('PROJ-1B', 'Private Intro B', 5),
      mk('PROJ-2A', 'Private Middle A', 6),
      mk('PROJ-2B', 'Private Middle B', 7),
      mk('PROJ-3A', 'Private Ending A', 8),
    ],
  };
}

function seedProject(store, project = 'film') {
  store.createProject(DAEMON, { id: project });
  const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const { assets, items } = recordsOf(fcpDoc(), { keepNames: true, files: {} });
  const runId = store.startRun(env, project, { params: { library: 'PATCH-LIB', digest: `seed-${project}`, names: true } });
  for (const a of assets) store.recordAsset(env, project, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  store.observe(runId, items);
}

const mcp = (d, token, method, params) => request(`${d.api}/mcp`, {
  method: 'POST',
  body: { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } },
  headers: {
    ...bearer(token),
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': MODERN,
    'mcp-method': method,
    ...(params?.name ? { 'mcp-name': params.name } : {}),
  },
});

test('agent film_parts patch supports upsert_part, add_version, set_current, reorder_parts over HTTP and MCP, preserves rebuildViews and verifyChain', async () => {
  const d = await startTestDaemon('film-parts-patch-agent', { fcpWatch: false });
  try {
    seedProject(d.store, 'film');
    const tok = await mint(d, 'editor', ['read', 'propose']);

    // 1. Create two initial parts (one built, one unbuilt) via patch upsert_part without wiping.
    const r1 = await tool(d, tok, 'film_parts', {
      project: 'film',
      patch: [
        { op: 'upsert_part', name: 'Intro', role: 'hook', line: 'Sets the question.', current: P1A, versions: [{ sequence: P1A, label: 'Cut A', direction: 'Slow open', why: 'Lets the room breathe.' }] },
        { op: 'upsert_part', name: 'Finale', role: 'payoff', line: 'Closes the loop.', current: null },
      ],
    });
    assert.equal(r1.status, 201, r1.text);
    assert.equal(r1.json.scenes.length, 2);
    const introId = r1.json.scenes[0].id;
    const finaleId = r1.json.scenes[1].id;

    // 2. Add a third part via upsert_part WITHOUT wiping Intro or Finale.
    const r2 = await tool(d, tok, 'film_parts', {
      project: 'film',
      patch: [{ op: 'upsert_part', name: 'Middle', role: 'build', current: P2A }],
    });
    assert.equal(r2.status, 201, r2.text);
    const middleId = r2.json.scenes[0].id;

    let story = storyOf(d.store, 'film', { reader: OWNER_READER });
    assert.deepEqual(story.film.children.map((c) => c.name), ['Intro', 'Finale', 'Middle']);
    assert.equal(story.film.children[1].cut, null, 'Finale starts unbuilt');

    // 3. Reorder parts cleanly to [Intro, Middle, Finale].
    const r3 = await tool(d, tok, 'film_parts', {
      project: 'film',
      patch: [{ op: 'reorder_parts', order: [introId, middleId, finaleId] }],
    });
    assert.equal(r3.status, 201, r3.text);
    story = storyOf(d.store, 'film', { reader: OWNER_READER });
    assert.deepEqual(story.film.children.map((c) => c.id), [introId, middleId, finaleId]);

    // 4. Add a built version to Intro and a not-built version to Finale via MCP tools/call.
    const r4 = await mcp(d, tok, 'tools/call', {
      name: 'film_parts',
      arguments: {
        project: 'film',
        patch: [
          { op: 'add_version', scene: introId, sequence: P1B, label: 'Cut B', direction: 'Cold open', why: 'Starts on action.', state: 'done', built_s: 5 },
          { op: 'add_version', scene: finaleId, label: 'Planned Ending', state: 'not built', direction: 'Quiet callback', planned_s: 8, row: 'Row 4', held: 'waiting on pick' },
        ],
      },
    });
    assert.equal(r4.status, 200, r4.text);
    assert.ok(!r4.json.result.isError, r4.text);
    const mcpData = JSON.parse(r4.json.result.content[0].text);
    assert.equal(mcpData.branches.length, 2);
    const cutBBranch = mcpData.branches[0].id;

    // 5. Switch Intro current via set_current (by branch), and build Finale via upsert_part (by scene id).
    const r5 = await tool(d, tok, 'film_parts', {
      project: 'film',
      patch: [
        { op: 'set_current', scene: introId, branch: cutBBranch },
        { op: 'upsert_part', scene: finaleId, name: 'Ending', line: 'Final beat lands.', current: P3A, versions: [{ sequence: P3A, label: 'Ending v1', state: 'done' }] },
      ],
    });
    assert.equal(r5.status, 201, r5.text);

    story = storyOf(d.store, 'film', { reader: OWNER_READER });
    const intro = story.film.children[0];
    const finale = story.film.children[2];
    assert.equal(intro.cut.pieces[0].sequence, P1B);
    const introOpts = intro.choices.find((c) => c.id === `versions:${introId}`).options;
    assert.deepEqual(introOpts.map((o) => [o.sequence, o.current]), [[P1A, false], [P1B, true]]);
    assert.equal(finale.name, 'Ending');
    assert.equal(finale.line.text, 'Final beat lands.');
    assert.equal(finale.cut.pieces[0].sequence, P3A);

    // 6. Switch Middle current by sequence (auto-adding branch for P2B).
    const r6 = await tool(d, tok, 'film_parts', {
      project: 'film',
      patch: [{ op: 'set_current', scene: middleId, sequence: P2B }],
    });
    assert.equal(r6.status, 201, r6.text);
    story = storyOf(d.store, 'film', { reader: OWNER_READER });
    const mid = story.film.children[1];
    assert.equal(mid.cut.pieces[0].sequence, P2B);
    const midOpts = mid.choices.find((c) => c.id === `versions:${middleId}`).options;
    assert.deepEqual(midOpts.map((o) => [o.sequence, o.current]), [[P2A, false], [P2B, true]]);

    // 7. Determinism: rebuildViews() reports zero drift and verifyChain() passes.
    assert.equal(d.store.verifyChain().ok, true);
    assert.deepEqual(d.store.rebuildViews().changed, []);
    const afterRebuild = storyOf(d.store, 'film', { reader: OWNER_READER });
    assert.deepEqual(afterRebuild.film.children.map((c) => [c.id, c.name, c.cut?.pieces?.[0]?.sequence]), [
      [introId, 'Intro', P1B],
      [middleId, 'Middle', P2B],
      [finaleId, 'Ending', P3A],
    ]);
  } finally {
    await d.stop();
  }
});

test('film_parts patch strict validation: mutual exclusion, unknownFields (422), and MCP schema additionalProperties: false', async () => {
  const d = await startTestDaemon('film-parts-patch-validate', { fcpWatch: false });
  try {
    seedProject(d.store, 'film');
    const tok = await mint(d, 'editor', ['read', 'propose']);

    // Mutual exclusion: patch with parts, replace, prior_routes, or neither.
    for (const body of [
      { project: 'film', patch: [{ op: 'upsert_part', name: 'A', current: null }], parts: [{ name: 'A', current: null }] },
      { project: 'film', patch: [{ op: 'upsert_part', name: 'A', current: null }], replace: true },
      { project: 'film', patch: [{ op: 'upsert_part', name: 'A', current: null }], prior_routes: [{ name: 'Old', why: 'w', pieces: [{ name: 'P1' }] }] },
      { project: 'film' },
      { project: 'film', patch: [] },
    ]) {
      const r = await tool(d, tok, 'film_parts', body);
      assert.equal(r.status, 422, `${JSON.stringify(body)} -> ${r.status} ${r.text}`);
    }

    // Unknown fields inside patch operations and nested versions must be refused with 422 unknown-field.
    const unknownCases = [
      [[{ op: 'upsert_part', name: 'A', current: null, bogus: 1 }], 'patch[0].bogus'],
      [[{ op: 'upsert_part', name: 'A', current: null, versions: [{ state: 'not built', label: 'v1', bogus: 1 }] }], 'patch[0].versions[0].bogus'],
      [[{ op: 'add_version', scene: 'a', label: 'v1', state: 'not built', bogus: 1 }], 'patch[0].bogus'],
      [[{ op: 'set_current', scene: 'a', sequence: P1A, bogus: 1 }], 'patch[0].bogus'],
      [[{ op: 'reorder_parts', order: ['a'], bogus: 1 }], 'patch[0].bogus'],
    ];
    for (const [patch, field] of unknownCases) {
      const r = await tool(d, tok, 'film_parts', { project: 'film', patch });
      assert.equal(r.status, 422, `${field}: ${r.status} ${r.text}`);
      assert.equal(r.json.problems[0].code, 'unknown-field', `${field}: ${r.text}`);
      assert.equal(r.json.problems[0].field, field, `${field}: ${r.text}`);
    }

    // MCP schema advertises additionalProperties: false on patch and every patch op variant.
    const list = (await mcp(d, d.leadToken, 'tools/list', {})).json.result.tools;
    const fp = list.find((t) => t.name === 'film_parts').inputSchema;
    assert.equal(fp.additionalProperties, false);
    assert.ok(fp.properties.patch, 'MCP schema exposes patch');
    const patch = await tool(d, d.leadToken, 'read', { uri: 'cut0://ask/film_parts/patch' });
    const variants = patch.json.shape.items.anyOf;
    assert.equal(variants.length, 4, '4 patch op variants');
    for (const v of variants) {
      assert.equal(v.additionalProperties, false, `variant ${JSON.stringify(v.properties?.op)} additionalProperties`);
    }
    const upsertSchema = variants.find((v) => v.properties?.op?.const === 'upsert_part' || v.properties?.op?.enum?.includes('upsert_part'));
    assert.equal(upsertSchema.properties.versions.items.anyOf[1].additionalProperties, false);
  } finally {
    await d.stop();
  }
});

test('ownerSceneLock refuses agent film_parts patch with 409 across HTTP, MCP and relayGuard once owner arranges or rules on a scene, while owner film patch succeeds without replace', async () => {
  const d = await startTestDaemon('film-parts-patch-lock', { fcpWatch: false });
  try {
    const tokA = await mint(d, 'agent-a', ['read', 'propose']);
    const tokB = await mint(d, 'agent-b', ['read', 'propose']);

    // Test every owner authority mechanism: owner film op, owner scene op, pick, note, verdict, owner_words, thread, version_state, prior_route.
    const lockCases = [
      ['owner-film', async (proj) => ownerPost(d, 'film', { project: proj, parts: [{ name: 'Owner Part', current: P1A }] })],
      ['owner-scene-add', async (proj) => ownerPost(d, 'scene', { project: proj, action: 'add', name: 'Owner Added' })],
      ['owner-pick', async (proj, res) => ownerPost(d, 'story_pick', { project: proj, choice: `versions:${res.scenes[0].id}`, option: res.branches[0].id })],
      ['owner-note', async (proj, res) => ownerPost(d, 'precedent', { project: proj, kind: 'note', scene: res.scenes[0].id, text: 'Keep crisp.' })],
      ['owner-verdict', async (proj, res) => ownerPost(d, 'verdict', { target: res.claims[0].id, verdict: 'accept' })],
      ['owner-words', async (proj, res) => ownerPost(d, 'words', { project: proj, about: `cut0://scene/${proj}/${res.scenes[0].id}`, text: 'Works great.' })],
      ['owner-thread', async (proj, res) => ownerPost(d, 'thread', { project: proj, action: 'add', name: 'Arc', spans: [{ scene: res.scenes[0].id }] })],
      ['owner-version-state', async (proj, res) => ownerPost(d, 'version_state', { project: proj, branch: res.branches[0].id, state: 'done' })],
      ['owner-prior-route', async (proj, res) => ownerPost(d, 'prior_route', { project: proj, action: 'add', name: 'Old Cut', why: 'rebuilt', pieces: [{ name: 'P1', replaced_by: res.scenes[0].id }] })],
    ];

    for (const [label, applyOwner] of lockCases) {
      const proj = `lk-${label.slice(0, 14)}`;
      seedProject(d.store, proj);
      const grouped = await tool(d, tokA, 'film_parts', {
        project: proj,
        parts: [
          { name: 'Intro', role: 'hook', current: P1A, versions: [P1A, P1B] },
          { name: 'Ending', current: null },
        ],
      });
      assert.equal(grouped.status, 201, `${label}: ${grouped.text}`);
      const sc1 = grouped.json.scenes[0].id;
      const sc2 = grouped.json.scenes[1].id;

      // Pre-compute a patch plan BEFORE the owner touches scenes so we can also test relayGuard directly.
      const stalePlan = planFilmPatch(d.store, proj, {
        patch: [{ op: 'set_current', scene: sc1, sequence: P1B }],
      }, { owner: false });

      const touched = await applyOwner(proj, grouped.json);
      assert.equal(touched.status, 201, `${label} owner op: ${touched.text}`);

      const patchArgs = { project: proj, patch: [{ op: 'upsert_part', scene: sc1, name: 'Hijacked' }] };
      const httpTry = await tool(d, tokB, 'film_parts', patchArgs);
      assert.equal(httpTry.status, 409, `${label} HTTP must refuse 409: ${httpTry.status} ${httpTry.text}`);

      const mcpTry = await mcp(d, tokB, 'tools/call', { name: 'film_parts', arguments: { project: proj, patch: [{ op: 'reorder_parts', order: [sc2, sc1] }] } });
      assert.equal(mcpTry.json.result.isError, true, `${label} MCP must refuse: ${mcpTry.text}`);
      assert.match(mcpTry.json.result.content[0].text, /owner/, `${label} MCP refusal text`);

      // Direct store/relayGuard bypass attempt MUST also refuse 409!
      assert.throws(
        () => d.store.addFilmParts(agentActor('agent-b', { tool: 'test' }), proj, stalePlan),
        (e) => e.name === 'Refusal' && e.status === 409 && /set by the owner/.test(e.message),
        `${label} relayGuard must refuse 409`,
      );
    }

    // Owner film op with patch CAN mutate owner-arranged and owner-ruled scenes cleanly without replace: true!
    const ownedProj = 'owner-patch-ok';
    seedProject(d.store, ownedProj);
    const init = await ownerPost(d, 'film', {
      project: ownedProj,
      parts: [
        { name: 'Opening', role: 'hook', current: P1A, versions: [P1A, P1B] },
        { name: 'Close', current: null },
      ],
    });
    assert.equal(init.status, 201, init.text);
    const before = storyOf(d.store, ownedProj, { reader: OWNER_READER });
    const [s1, s2] = before.film.children.map((c) => c.id);

    const ownerPatched = await ownerPost(d, 'film', {
      project: ownedProj,
      patch: [
        { op: 'upsert_part', name: 'Bridge', role: 'turn', line: 'Shifts the tension.', current: P2A },
        { op: 'add_version', scene: s2, label: 'Unbuilt Sketch', state: 'not built', direction: 'Quiet fade', planned_s: 6 },
        { op: 'set_current', scene: s1, sequence: P1B },
        { op: 'reorder_parts', order: [s1, 'bridge', s2] },
      ],
    });
    assert.equal(ownerPatched.status, 201, ownerPatched.text);

    const after = storyOf(d.store, ownedProj, { reader: OWNER_READER });
    assert.deepEqual(after.film.children.map((c) => c.name), ['Opening', 'Bridge', 'Close']);
    assert.equal(after.film.children[0].cut.pieces[0].sequence, P1B);
    assert.equal(after.film.children[1].role.text, 'turn');
    assert.equal(after.film.children[1].role.by.owner, true);
    assert.equal(after.film.children[1].line.text, 'Shifts the tension.');
    const closeOpts = after.film.children[2].choices[0].options;
    assert.equal(closeOpts[0].label, 'Unbuilt Sketch');
    assert.equal(closeOpts[0].state, 'not built');

    assert.equal(d.store.verifyChain().ok, true);
    assert.deepEqual(d.store.rebuildViews().changed, []);
  } finally {
    await d.stop();
  }
});

test('ownerSceneLock refuses agent film_parts patch on an owner-ruled UNBUILT (current: null) scene', () => {
  const dir = tmpDir('film-parts-unbuilt-lock');
  const s = openStore(path.join(dir, 'cut0.db'));
  try {
    createScenePlans({ store: s });
    createThreads({ store: s });
    createPriorRoutes({ store: s });
    createStory({ store: s });
    seedProject(s, 'demo');
    const lane = agentActor('agent-a', { tool: 'test' });
    const p1 = planFilmPatch(s, 'demo', { patch: [{ op: 'upsert_part', name: 'Unbuilt Intro', current: null }] }, { owner: false });
    const res = s.addFilmParts(lane, 'demo', p1);
    const unbuiltId = res.scenes[0].id;
    const stalePlan = planFilmPatch(s, 'demo', { patch: [{ op: 'add_version', scene: unbuiltId, label: 'Sketch', state: 'not built' }] }, { owner: false });

    // Owner writes a standing note on the unbuilt scene.
    const b = s.ownerBegin([{ op: 'precedent', project: 'demo', kind: 'note', scene: unbuiltId, text: 'Hold off until sound is ready.' }]);
    s.ownerFinish({ challenge: b.challenge, events: b.events });

    assert.throws(
      () => planFilmPatch(s, 'demo', { patch: [{ op: 'add_version', scene: unbuiltId, label: 'Sketch', state: 'not built' }] }, { owner: false }),
      (e) => e.name === 'Refusal' && e.status === 409,
    );
    assert.throws(
      () => s.addFilmParts(lane, 'demo', stalePlan),
      (e) => e.name === 'Refusal' && e.status === 409,
    );
  } finally {
    s.close();
  }
});

test('film_parts patch enforces scene-scoped 403, hides unshared class P names, and refuses stale owner begin/finish with 409', async () => {
  const d = await startTestDaemon('film-parts-patch-security', { fcpWatch: false });
  try {
    seedProject(d.store, 'film');
    const tokA = await mint(d, 'agent-a', ['read', 'propose']);
    const tokB = await mint(d, 'agent-b', ['read', 'propose']);

    // Agent A creates a Class P scene and a Class D scene via patch.
    const init = await tool(d, tokA, 'film_parts', {
      project: 'film',
      patch: [
        { op: 'upsert_part', name: 'Secret Opening', class: 'P', current: P1A },
        { op: 'upsert_part', name: 'Public Middle', current: P2A },
      ],
    });
    assert.equal(init.status, 201, init.text);
    const secretId = init.json.scenes[0].id;
    const pubId = init.json.scenes[1].id;

    // With share.private off, Agent B cannot locate the Class P scene by name, and touching by id does not leak its private name.
    const byName = await tool(d, tokB, 'film_parts', {
      project: 'film',
      patch: [{ op: 'add_version', scene: 'secret-opening', label: 'v2', state: 'not built' }],
    });
    assert.equal(byName.status, 404, byName.text);

    const byId = await tool(d, tokB, 'film_parts', {
      project: 'film',
      patch: [{ op: 'add_version', scene: secretId, label: 'v2', state: 'not built' }],
    });
    assert.equal(byId.status, 201, byId.text);
    assert.equal(byId.json.scenes.find((s) => s.id === secretId)?.name, null, 'private scene name withheld from response');

    // A scene-scoped lane is refused 403 on film_parts patch.
    const minted = await request(`${d.api}/api/tokens`, {
      method: 'POST', headers: bearer(d.leadToken),
      body: { lane: 'scoped', scopes: ['read', 'propose'], project: 'film', scene: pubId },
    });
    assert.equal(minted.status, 201, minted.text);
    const scopedTry = await tool(d, minted.json.token, 'film_parts', {
      project: 'film',
      patch: [{ op: 'add_version', scene: pubId, label: 'Scoped v2', state: 'not built' }],
    });
    assert.equal(scopedTry.status, 403, scopedTry.text);

    // Owner begin/finish staleness check: if another scene op lands between begin and finish, finish refuses 409.
    const beginA = await request(`${d.api}/api/owner/begin`, {
      method: 'POST', headers: board(d),
      body: { ops: [{ op: 'film', project: 'film', patch: [{ op: 'set_current', scene: pubId, sequence: P2B }] }] },
    });
    assert.equal(beginA.status, 200, beginA.text);

    const between = await ownerPost(d, 'scene', { project: 'film', action: 'rename', scene: pubId, name: 'Renamed Middle' });
    assert.equal(between.status, 201, between.text);

    // Stale patch that still changes the same cut is re-checked cleanly; a patch whose result changed refuses 409.
    const beginOrder = await request(`${d.api}/api/owner/begin`, {
      method: 'POST', headers: board(d),
      body: { ops: [{ op: 'film', project: 'film', patch: [{ op: 'reorder_parts', order: [pubId, secretId] }] }] },
    });
    assert.equal(beginOrder.status, 200, beginOrder.text);
    assert.equal((await ownerPost(d, 'film', { project: 'film', patch: [{ op: 'upsert_part', name: 'Added In Between', current: null }] })).status, 201);
    const staleFinish = await request(`${d.api}/api/owner/finish`, {
      method: 'POST', headers: board(d),
      body: { challenge: beginOrder.json.challenge, events: beginOrder.json.events },
    });
    assert.equal(staleFinish.status, 409, staleFinish.text);
  } finally {
    await d.stop();
  }
});

test('planFilmPatch never writes a Class P scene name into a Class D event payload, succeeds after scene split, and refuses unknown top-level fields on owner film patch', async () => {
  const d = await startTestDaemon('film-parts-patch-regressions', { fcpWatch: false });
  try {
    seedProject(d.store, 'film');
    const tokA = await mint(d, 'agent-a', ['read', 'propose']);
    const tokB = await mint(d, 'agent-b', ['read', 'propose']);

    // 1. Class P name must NEVER leak into a Class D film_parts event payload when touching by scene id without name.
    const created = await tool(d, tokA, 'film_parts', {
      project: 'film',
      patch: [{ op: 'upsert_part', name: 'UltraSecretSceneName42', class: 'P', current: P1A }],
    });
    assert.equal(created.status, 201, created.text);
    const secretId = created.json.scenes[0].id;

    // Agent B (share.private is off) updates the Class P scene by id with only a line (no name passed).
    const patched = await tool(d, tokB, 'film_parts', {
      project: 'film',
      patch: [{ op: 'upsert_part', scene: secretId, line: 'Public line note.' }],
    });
    assert.equal(patched.status, 201, patched.text);

    // Check EVERY Class D event in SQLite: none may carry UltraSecretSceneName42!
    const classDEvents = d.store.db.prepare("SELECT id, kind, class, payload FROM events WHERE project = 'film' AND class = 'D'").all();
    for (const ev of classDEvents) {
      assert.ok(!String(ev.payload).includes('UltraSecretSceneName42'), `Class D event ${ev.id} (${ev.kind}) leaked Class P scene name: ${ev.payload}`);
    }

    // 2. Owner film patch touching a Class P scene must also never put a Class P scene name into a Class D event.
    const ownerTouch = await ownerPost(d, 'film', {
      project: 'film',
      patch: [{ op: 'upsert_part', scene: secretId, line: 'Owner public line.' }],
    });
    assert.equal(ownerTouch.status, 201, ownerTouch.text);
    const classDAfterOwner = d.store.db.prepare("SELECT id, kind, class, payload FROM events WHERE project = 'film' AND class = 'D'").all();
    for (const ev of classDAfterOwner) {
      assert.ok(!String(ev.payload).includes('UltraSecretSceneName42'), `Owner Class D event ${ev.id} leaked Class P scene name: ${ev.payload}`);
    }

    // 3. Owner film patch refuses unknown top-level keys with 422 code 'unknown-field'.
    const badTop = await request(`${d.api}/api/owner/begin`, {
      method: 'POST', headers: board(d),
      body: { ops: [{ op: 'film', project: 'film', patch: [{ op: 'upsert_part', name: 'X', current: null }], bogus: 1 }] },
    });
    assert.equal(badTop.status, 422, badTop.text);
    assert.equal(badTop.json.problems[0].code, 'unknown-field');
    assert.equal(badTop.json.problems[0].field, 'bogus');

    // 4. Splitting a Final Cut scene MUST NOT break subsequent owner film patch calls!
    const splitProj = 'split-then-patch';
    seedProject(d.store, splitProj);
    const init = await ownerPost(d, 'film', {
      project: splitProj,
      parts: [
        { name: 'Act One', current: P1A },
        { name: 'Act Two', current: P2A },
      ],
    });
    assert.equal(init.status, 201, init.text);
    const before = storyOf(d.store, splitProj, { reader: OWNER_READER });
    const actOneId = before.film.children[0].id;
    const actTwoId = before.film.children[1].id;

    // Split Act One at 2s into two sub-ranges of P1A.
    const split = await ownerPost(d, 'scene', { project: splitProj, action: 'split', scene: actOneId, at_s: 2, names: ['Act One A', 'Act One B'] });
    assert.equal(split.status, 201, split.text);

    // Subsequent owner film patch MUST succeed (previously failed 422 "sequence is listed as current for two parts")!
    const afterSplit = await ownerPost(d, 'film', {
      project: splitProj,
      patch: [
        { op: 'upsert_part', name: 'Act Three', current: P3A },
        { op: 'add_version', scene: actTwoId, sequence: P2B, label: 'Alt Act Two', current: true },
      ],
    });
    assert.equal(afterSplit.status, 201, afterSplit.text);

    const story = storyOf(d.store, splitProj, { reader: OWNER_READER });
    assert.deepEqual(story.film.children.map((c) => c.name), ['Act One A', 'Act One B', 'Act Two', 'Act Three']);
    assert.equal(story.film.children[2].cut.pieces[0].sequence, P2B);
    assert.equal(story.film.children[3].cut.pieces[0].sequence, P3A);
    assert.equal(d.store.verifyChain().ok, true);
    assert.deepEqual(d.store.rebuildViews().changed, []);
  } finally {
    await d.stop();
  }
});
