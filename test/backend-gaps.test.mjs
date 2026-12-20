// Tests for agent-reported active parts (lane_checkpoint scene), numeric sample_still times
// accepted by POST /api/board/stills, and exact answer model provenance across runs, asks,
// posts, and decision rulings.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  tmpDir, makeMedia, startTestDaemon, board, boardGet, request, ownerPost, tool, bearer, waitFor, ROOT,
} from './helpers.mjs';
import { extractorActor } from '../src/refusal.mjs';
import { DAEMON } from '../src/store.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');

async function mintWith(daemon, body) {
  const r = await request(`${daemon.api}/api/tokens`, {
    method: 'POST',
    body,
    headers: bearer(daemon.leadToken),
  });
  assert.equal(r.status, 201, `mint ${body.lane}: ${r.status} ${r.text}`);
  return r.json.token;
}

function writeScript(scriptsDir, name, lines) {
  fs.writeFileSync(path.join(scriptsDir, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  return `[script:${name}]`;
}

let d;
let dir;
let scriptsDir;
let clipA;
let clipB;
let scene1;
let scene1Child;
let scene2;

const vec = (a, b, c) => [a, b, c, 0, 0, 0, 0, 0];

before(async () => {
  dir = tmpDir('backend-gaps');
  scriptsDir = path.join(dir, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4', 'late.mp4']);
  d = await startTestDaemon('backend-gaps', {
    dataDir: path.join(dir, 'data'),
    agent: { command: [process.execPath, STUB, scriptsDir] },
  });

  const ing = await tool(d, d.leadToken, 'ingest', { project: 'proj', folder: path.join(dir, 'footage') });
  assert.equal(ing.status, 200, ing.text);
  await waitFor(() => d.store.listAssets('proj').length === 2);
  const assets = d.store.listAssets('proj');
  clipA = assets.find((x) => Math.round(x.duration ?? 0) === 4).id;
  clipB = assets.find((x) => Math.round(x.duration ?? 0) === 2).id;

  assert.equal((await ownerPost(d, 'scene', { project: 'proj', action: 'add', name: 'Arrival' })).status, 201);
  assert.equal((await ownerPost(d, 'scene', { project: 'proj', action: 'add', name: 'Overlook' })).status, 201);
  let story = (await boardGet(d, '/api/board/story?project=proj')).json;
  scene1 = story.film.children.find((s) => s.name === 'Arrival').id;
  scene2 = story.film.children.find((s) => s.name === 'Overlook').id;
  assert.equal((await ownerPost(d, 'scene', { project: 'proj', action: 'add', name: 'Arrival Close', parent: scene1 })).status, 201);
  story = (await boardGet(d, '/api/board/story?project=proj')).json;
  scene1Child = story.film.children.find((s) => s.id === scene1).children[0].id;
});

after(async () => { await d?.stop(); });

test('lane_checkpoint reports active scene across agents, lanes, and story without widening write scope', async () => {
  // Unscoped (project-wide) lane with a role.
  const tok = await mintWith(d, {
    lane: 'scene-editor',
    scopes: ['read', 'propose', 'post'],
    role: 'Scene Editor',
    project: 'proj',
    model: 'claude-sonnet-4-6',
  });

  // Invalid scene refs are refused cleanly.
  const badFilm = await tool(d, tok, 'lane_checkpoint', { project: 'proj', scene: 'film', done: 'nope' });
  assert.equal(badFilm.status, 422, badFilm.text);
  const badMissing = await tool(d, tok, 'lane_checkpoint', { project: 'proj', scene: 'sc9999', done: 'nope' });
  assert.equal(badMissing.status, 404, badMissing.text);
  const unboundTok = await mintWith(d, { lane: 'unbound-editor', scopes: ['read', 'post'] });
  d.store.createProject(DAEMON, { id: 'other', title: 'Other Project' });
  const badNoProject = await tool(d, unboundTok, 'lane_checkpoint', { scene: scene1, done: 'missing project' });
  assert.equal(badNoProject.status, 422, badNoProject.text);
  // Project-bound lane can omit project and infer its bound project cleanly even with multiple projects.
  const boundInfer = await tool(d, tok, 'lane_checkpoint', { scene: scene1, done: 'inferred project' });
  assert.equal(boundInfer.status, 201, boundInfer.text);
  assert.equal(boundInfer.json.project, 'proj');
  assert.equal(boundInfer.json.scene, scene1);

  // Report active scene by key slug.
  const cp1 = await tool(d, tok, 'lane_checkpoint', {
    project: 'proj', scene: 'arrival', cursor: 0, done: 'Shaping arrival beat',
  });
  assert.equal(cp1.status, 201, cp1.text);
  assert.equal(cp1.json.project, 'proj');
  assert.equal(cp1.json.scene, scene1);

  // Subsequent checkpoint without scene preserves the reported active scene.
  const cp2 = await tool(d, tok, 'lane_checkpoint', { cursor: 1, done: 'Still on arrival' });
  assert.equal(cp2.status, 201, cp2.text);

  // Surfaced on /api/board/lanes and /api/board/lanes/<lane>.
  const lanesRes = await boardGet(d, '/api/board/lanes');
  assert.equal(lanesRes.status, 200, lanesRes.text);
  const laneEntry = lanesRes.json.lanes.find((l) => l.lane === 'scene-editor');
  assert.equal(laneEntry?.work?.project, 'proj');
  assert.equal(laneEntry?.work?.scene, scene1);
  assert.equal(laneEntry?.work?.scene_name, 'Arrival');
  assert.equal(laneEntry?.work?.reported, true);

  const laneOne = await boardGet(d, '/api/board/lanes/scene-editor');
  assert.equal(laneOne.status, 200, laneOne.text);
  assert.equal(laneOne.json.work?.scene, scene1);
  assert.equal(laneOne.json.work?.reported, true);

  // Surfaced on /api/board/agents and /api/board/agents/<role>.
  const roster = await boardGet(d, '/api/board/agents');
  assert.equal(roster.status, 200, roster.text);
  const agent = roster.json.agents.find((a) => a.name === 'Scene Editor');
  assert.ok(agent, 'Scene Editor role present');
  assert.equal(agent.work?.scene, scene1);
  assert.equal(agent.work?.reported, true);
  assert.ok(agent.scenes.some((s) => s.scene === scene1 && s.reported === true));

  const roleHist = await boardGet(d, `/api/board/agents/${encodeURIComponent(agent.role)}`);
  assert.equal(roleHist.status, 200, roleHist.text);
  assert.equal(roleHist.json.works[0]?.work?.scene, scene1);

  // Surfaced on /api/board/story (top-level working + scene-level working).
  const story = await boardGet(d, '/api/board/story?project=proj');
  assert.equal(story.status, 200, story.text);
  const topW = story.json.working.find((w) => w.lane === 'scene-editor');
  assert.equal(topW?.scene, scene1);
  assert.equal(topW?.reported, true);
  const arrNode = story.json.film.children.find((s) => s.id === scene1);
  assert.ok(arrNode.working.some((w) => w.lane === 'scene-editor' && w.reported === true));

  // Switch active scene to scene2, then clear with scene: null.
  const cpSwitch = await tool(d, tok, 'lane_checkpoint', { project: 'proj', scene: scene2, done: 'Moving to overlook' });
  assert.equal(cpSwitch.status, 201, cpSwitch.text);
  const storySwitched = await boardGet(d, '/api/board/story?project=proj');
  assert.equal(storySwitched.json.working.find((w) => w.lane === 'scene-editor')?.scene, scene2);

  const cpClear = await tool(d, tok, 'lane_checkpoint', { project: 'proj', scene: null, done: 'Done for now' });
  assert.equal(cpClear.status, 201, cpClear.text);
  assert.equal(cpClear.json.scene, null);
  const laneCleared = await boardGet(d, '/api/board/lanes/scene-editor');
  assert.equal(laneCleared.json.work, null);
  const storyCleared = await boardGet(d, '/api/board/story?project=proj');
  assert.ok(!storyCleared.json.working.some((w) => w.lane === 'scene-editor'));

  // Scoped lane assigned to scene1 can checkpoint inside scene1 (including child scene1Child),
  // is refused on scene2, and its write permissions are NEVER widened.
  const scopedTok = await mintWith(d, {
    lane: 'scoped-editor',
    scopes: ['read', 'propose', 'post'],
    project: 'proj',
    scene: scene1,
    role: 'Scoped Editor',
  });
  const okChild = await tool(d, scopedTok, 'lane_checkpoint', { project: 'proj', scene: scene1Child, done: 'On child beat' });
  assert.equal(okChild.status, 201, okChild.text);
  assert.equal(okChild.json.scene, scene1Child);

  const scopedLane = await boardGet(d, '/api/board/lanes/scoped-editor');
  assert.equal(scopedLane.json.work?.scene, scene1Child);
  assert.equal(scopedLane.json.work?.reported, true);

  const outsideCp = await tool(d, scopedTok, 'lane_checkpoint', { project: 'proj', scene: scene2, done: 'Trying outside' });
  assert.equal(outsideCp.status, 403, outsideCp.text);

  const outsideWrite = await tool(d, scopedTok, 'propose', {
    project: 'proj',
    branches: [{ scene: scene2, label: 'Illegal', rationale: 'Outside scope', ranges: [{ asset: clipB, in: 0, out: 1 }] }],
  });
  assert.equal(outsideWrite.status, 403, outsideWrite.text);

  // Still allowed to write inside its assigned scene1.
  const insideWrite = await tool(d, scopedTok, 'propose', {
    project: 'proj',
    branches: [{ scene: scene1, label: 'Allowed', rationale: 'Inside scope', ranges: [{ asset: clipA, in: 0, out: 1 }] }],
  });
  assert.equal(insideWrite.status, 201, insideWrite.text);
});

test('faces, presence, and media emit numeric sample_still times accepted by POST /api/board/stills', async () => {
  assert.equal((await ownerPost(d, 'setting', { project: 'proj', name: 'vision.faces', value: true })).status, 201);

  const ext = extractorActor('vision', 'cut0-extract', '6');
  const runA = d.store.startRun(ext, 'proj', { asset: clipA, params: {} });
  d.store.observe(runA, [
    {
      name: 'vision.faces',
      value: {
        frames: [
          { t: 1.52, faces: [{ print: vec(1, 0, 0), box: [0.12, 0.18, 0.25, 0.3], capture_quality: 0.91 }] },
          { t: 2.52, faces: [{ print: vec(1, 0, 0), box: [0.14, 0.2, 0.24, 0.29], capture_quality: 0.88 }] },
        ],
      },
    },
    { name: 'meta.place', value: { lat: 37.81, lon: -122.41 }, class: 'N' },
  ]);

  const facesRes = await boardGet(d, '/api/board/faces?project=proj');
  assert.equal(facesRes.status, 200, facesRes.text);
  assert.ok(facesRes.json.clusters.length >= 1, 'at least one face cluster');
  const cluster = facesRes.json.clusters[0];
  assert.ok(cluster.sample_still, 'cluster carries sample_still');
  assert.equal(typeof cluster.sample_still.of.in, 'number');
  assert.equal(typeof cluster.sample_still.of.out, 'number');
  assert.ok(cluster.sample_still.of.out > cluster.sample_still.of.in);
  assert.equal('box' in cluster.sample_still, false, 'no unknown box field inside sample_still');
  assert.equal('box' in cluster.sample_still.of, false, 'no unknown box field inside sample_still.of');
  assert.deepEqual(cluster.sample_box, [0.12, 0.18, 0.25, 0.3]);

  const presRes = await boardGet(d, '/api/board/presence?project=proj');
  assert.equal(presRes.status, 200, presRes.text);
  const presPerson = presRes.json.unused.people[0] ?? presRes.json.film.people[0];
  assert.ok(presPerson?.sample_still, 'presence person carries sample_still');
  assert.equal(typeof presPerson.sample_still.of.in, 'number');
  assert.equal(typeof presPerson.sample_still.of.out, 'number');
  assert.equal('box' in presPerson.sample_still, false);
  assert.deepEqual(presPerson.sample_box, [0.12, 0.18, 0.25, 0.3]);

  const unnamedPlace = presRes.json.unnamed_places?.[0];
  assert.ok(unnamedPlace?.sample_still, 'unnamed GPS place carries sample_still');
  assert.equal(typeof unnamedPlace.sample_still.of.in, 'number');
  assert.equal(typeof unnamedPlace.sample_still.of.out, 'number');

  const mediaRes = await boardGet(d, '/api/board/media?project=proj');
  assert.equal(mediaRes.status, 200, mediaRes.text);
  const mediaPerson = mediaRes.json.people?.[0];
  assert.ok(mediaPerson?.sample_still, 'media person carries sample_still');
  assert.equal(typeof mediaPerson.sample_still.of.in, 'number');
  assert.equal(typeof mediaPerson.sample_still.of.out, 'number');
  assert.equal('box' in mediaPerson.sample_still, false);
  assert.deepEqual(mediaPerson.sample_box, [0.12, 0.18, 0.25, 0.3]);

  // Every emitted sample_still is accepted cleanly by POST /api/board/stills (never refused).
  const stillsReq = await request(`${d.api}/api/board/stills`, {
    method: 'POST',
    headers: board(d),
    body: {
      stills: [
        cluster.sample_still,
        presPerson.sample_still,
        unnamedPlace.sample_still,
        mediaPerson.sample_still,
      ],
    },
  });
  assert.equal(stillsReq.status, 200, stillsReq.text);
  assert.equal(stillsReq.json.stills.length, 4);
  for (const item of stillsReq.json.stills) {
    assert.notEqual(item.status, 'refused', `still refused: ${JSON.stringify(item)}`);
    assert.ok(item.id, `still missing id: ${JSON.stringify(item)}`);
  }
});

test('exact model provenance on Ask run replies, /api/board/asks replies, and post/decision answers', async () => {
  // 1. Ask run reply records exact assistant model (distinct from init model).
  const tag = writeScript(scriptsDir, 'ask-model', [
    {
      type: 'system', subtype: 'init', session_id: 's-m', tools: '$allowed',
      mcp_servers: '$mcp', model: 'claude-sonnet-4-6-init', permissionMode: 'dontAsk',
    },
    {
      type: 'assistant',
      message: {
        role: 'assistant',
        model: 'claude-opus-4-6-20261201',
        content: [{ type: 'text', text: 'Arrival runs cleanly for 4 seconds.' }],
      },
      session_id: 's-m',
    },
    {
      type: 'result', subtype: 'success', is_error: false, num_turns: 1, total_cost_usd: 0.01,
      duration_ms: 50, permission_denials: '$denials',
      result: 'Arrival runs cleanly for 4 seconds.\nWhy: measured on clipA.',
    },
  ]);

  const startRes = await request(`${d.api}/api/owner/run`, {
    method: 'POST',
    headers: board(d),
    body: { project: 'proj', mode: 'ask', scene: scene1, text: `${tag} How does Arrival pace?` },
  });
  assert.equal(startRes.status, 202, startRes.text);
  const runId = startRes.json.run;
  await d.runner.live.get(runId)?.done;

  const runView = await boardGet(d, `/api/board/runs/${runId}`);
  assert.equal(runView.status, 200, runView.text);
  assert.equal(runView.json.model, 'claude-opus-4-6-20261201');
  assert.equal(runView.json.reply?.model, 'claude-opus-4-6-20261201');
  assert.equal(runView.json.answer?.model, 'claude-opus-4-6-20261201');
  assert.equal(runView.json.work?.agent?.model, 'claude-opus-4-6-20261201');

  const runsList = await boardGet(d, '/api/board/runs?project=proj');
  assert.equal(runsList.status, 200, runsList.text);
  const listedRun = runsList.json.runs.find((r) => r.run === runId);
  assert.equal(listedRun?.model, 'claude-opus-4-6-20261201');

  // 2. /api/board/asks replies from propose (inherited lane model) and board_post (explicit call model).
  const askLaneTok = await mintWith(d, {
    lane: 'ask-responder',
    scopes: ['read', 'propose', 'post'],
    project: 'proj',
    model: 'claude-sonnet-4-6',
    role: 'Ask Responder',
  });
  const k1 = (await ownerPost(d, 'ask_agent', { project: 'proj', lane: 'ask-responder', text: 'Trim opening?' })).json.ref;
  const k2 = (await ownerPost(d, 'ask_agent', { project: 'proj', lane: 'ask-responder', text: 'Post a note?' })).json.ref;

  const propAns = await tool(d, askLaneTok, 'propose', {
    project: 'proj',
    answers_asks: [k1],
    branches: [{ scene: scene1, label: 'Trimmed', rationale: 'Tighter', ranges: [{ asset: clipA, in: 0, out: 2 }] }],
  });
  assert.equal(propAns.status, 201, propAns.text);

  const postAns = await tool(d, askLaneTok, 'board_post', {
    project: 'proj',
    kind: 'document',
    title: 'Answer note',
    body: 'Done.',
    made: { how: 'written', basis: 'judged' },
    answers_asks: [k2],
    model: 'claude-opus-4-6-override',
  });
  assert.equal(postAns.status, 201, postAns.text);

  const asksBoard = await boardGet(d, '/api/board/asks?project=proj&lane=ask-responder');
  assert.equal(asksBoard.status, 200, asksBoard.text);
  const row1 = asksBoard.json.asks.find((a) => a.id === k1);
  const row2 = asksBoard.json.asks.find((a) => a.id === k2);
  assert.equal(row1?.status, 'answered');
  assert.equal(row1?.model, 'claude-sonnet-4-6');
  assert.equal(row2?.status, 'answered');
  assert.equal(row2?.model, 'claude-opus-4-6-override');

  // 3. Post answers (owner direct -> model: null; relayed -> exact model) and relayed decision rulings.
  const pDirectRes = await tool(d, askLaneTok, 'board_post', {
    project: 'proj', kind: 'decision', title: 'Direct post',
    made: { how: 'written', basis: 'judged' },
    detail: {
      type: 'taste',
      question: 'Pick A or B?',
      answer: 'pick',
      options: [{ id: 'a', label: 'Option A' }, { id: 'b', label: 'Option B' }],
    },
  });
  assert.equal(pDirectRes.status, 201, pDirectRes.text);
  const pDirect = pDirectRes.json.id;
  const directAns = await ownerPost(d, 'answer', { post: pDirect, option: 'a', text: 'Direct owner pick' });
  assert.equal(directAns.status, 201, directAns.text);
  const pDirectRead = await boardGet(d, `/api/board/post/${pDirect}`);
  assert.equal(pDirectRead.status, 200, pDirectRead.text);
  assert.equal(pDirectRead.json.answers[0]?.model, null);

  const pRelayedRes = await tool(d, askLaneTok, 'board_post', {
    project: 'proj', kind: 'decision', title: 'Relayed post',
    made: { how: 'written', basis: 'judged' },
    detail: {
      type: 'taste',
      question: 'Pick X or Y?',
      answer: 'pick',
      options: [{ id: 'x', label: 'Option X' }, { id: 'y', label: 'Option Y' }],
    },
  });
  assert.equal(pRelayedRes.status, 201, pRelayedRes.text);
  const pRelayed = pRelayedRes.json.id;
  const relayPostRes = await tool(d, d.leadToken, 'relay', {
    post: pRelayed,
    option: 'x',
    text: 'Relayed pick from chat',
    chat_time: '2026-12-18T05:00:00Z',
    model: 'claude-opus-4-6-relay',
  });
  assert.equal(relayPostRes.status, 201, relayPostRes.text);
  const pRelayedRead = await boardGet(d, `/api/board/post/${pRelayed}`);
  assert.equal(pRelayedRead.status, 200, pRelayedRead.text);
  assert.equal(pRelayedRead.json.answers[0]?.model, 'claude-opus-4-6-relay');

  const postViaDoor = await tool(d, askLaneTok, 'read', { uri: `cut0://post/${pRelayed}` });
  assert.equal(postViaDoor.status, 200, postViaDoor.text);
  assert.equal(postViaDoor.json.post.answers[0]?.model, 'claude-opus-4-6-relay');

  // Relayed decision ruling carries exact model on precedent, decision, story choice, and inbox.
  const decProp = await tool(d, askLaneTok, 'propose', {
    project: 'proj',
    decisions: [{
      scene: scene2,
      choice: 'overlook-pace',
      question: 'Fast or slow overlook?',
      options: [{ id: 'fast', label: 'Fast' }, { id: 'slow', label: 'Slow' }],
    }],
  });
  assert.equal(decProp.status, 201, decProp.text);
  const decId = decProp.json.records.decisions[0];

  const relayDecRes = await tool(d, d.leadToken, 'relay', {
    project: 'proj',
    precedent: {
      kind: 'pick',
      decision: decId,
      pick: 'fast',
      scene: scene2,
      text: 'Go fast on the overlook.',
      words_kind: 'verbatim',
    },
    model: 'claude-sonnet-4-6-ruling',
  });
  assert.equal(relayDecRes.status, 201, relayDecRes.text);
  const precId = relayDecRes.json.id;

  const precRead = await tool(d, askLaneTok, 'read', { uri: `cut0://precedent/${precId}` });
  assert.equal(precRead.status, 200, precRead.text);
  assert.equal(precRead.json.precedent.model, 'claude-sonnet-4-6-ruling');

  const decRead = await tool(d, askLaneTok, 'read', { uri: `cut0://decision/${decId}` });
  assert.equal(decRead.status, 200, decRead.text);
  assert.equal(decRead.json.decision.model, 'claude-sonnet-4-6-ruling');

  const storyAfter = await boardGet(d, '/api/board/story?project=proj');
  const ovScene = storyAfter.json.film.children.find((s) => s.id === scene2);
  const decChoice = ovScene.choices.find((c) => c.id === decId);
  assert.equal(decChoice?.model, 'claude-sonnet-4-6-ruling');

  const inbox = await tool(d, askLaneTok, 'board_inbox', { after: 0 });
  assert.equal(inbox.status, 200, inbox.text);
  assert.equal(inbox.json.items.find((i) => i.type === 'answer' && i.post === pRelayed)?.model, 'claude-opus-4-6-relay');
  assert.equal(inbox.json.items.find((i) => i.type === 'precedent' && i.precedent === precId)?.model, 'claude-sonnet-4-6-ruling');

  // Hash chain stays valid and rebuildViews() preserves every field identically.
  assert.equal(d.store.verifyChain().ok, true);
  assert.deepEqual(d.store.rebuildViews().changed, []);

  const asksAfterRebuild = await boardGet(d, '/api/board/asks?project=proj&lane=ask-responder');
  assert.equal(asksAfterRebuild.json.asks.find((a) => a.id === k1)?.model, 'claude-sonnet-4-6');
  assert.equal(asksAfterRebuild.json.asks.find((a) => a.id === k2)?.model, 'claude-opus-4-6-override');
});
