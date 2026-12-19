// Film agents and lanes: URL-encoded colon lanes (claude-code:<id>), scene_work assignment and
// visibility across board views, connect with role/title/scene + mcp_json, owner asks delivered
// to a film's connected agents via inbox/resume/brief and answered on propose, and runs inheriting lane work.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, board, boardGet, request, ownerPost, tool, waitFor } from './helpers.mjs';

let d;
let dir;
let clip;
let sceneId;

before(async () => {
  dir = tmpDir('film-agents-lanes');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4']);
  const fakeAgent = path.join(dir, 'fake-agent.mjs');
  fs.writeFileSync(fakeAgent, `
    import fs from 'node:fs';
    fs.readFileSync(0, 'utf8');
    console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Answered.' }] } }));
    console.log(JSON.stringify({ type: 'result', subtype: 'success', result: 'Answered.' }));
  `);
  d = await startTestDaemon('film-agents-lanes', {
    dataDir: path.join(dir, 'data'),
    agent: { command: [process.execPath, fakeAgent], envKeep: [] },
  });
  const ing = await tool(d, d.leadToken, 'ingest', { project: 'proj', folder: path.join(dir, 'footage') });
  assert.equal(ing.status, 200, ing.text);
  await waitFor(() => d.store.listAssets('proj').length === 1);
  clip = d.store.listAssets('proj')[0].id;
  const sc = await ownerPost(d, 'scene', { project: 'proj', action: 'add', name: 'Opening Sequence' });
  assert.equal(sc.status, 201, sc.text);
  const story = await boardGet(d, '/api/board/story?project=proj');
  assert.equal(story.status, 200, story.text);
  sceneId = story.json.film.children.find((s) => s.name === 'Opening Sequence').id;
});

after(async () => { await d?.stop(); });

test('GET /api/board/lanes/<lane> decodes %3A for real claude-code lanes and exposes assigned scene_work', async () => {
  const ccLane = 'claude-code:a1b2c3d4.e5f6a7b8';
  d.store.joinRole({ role: 'Opening Editor', lane: ccLane, source: 'claude-code', project: 'proj', title: 'Draft opening cut' });

  const assign = await ownerPost(d, 'assign_work', { project: 'proj', lane: ccLane, scene: sceneId });
  assert.equal(assign.status, 201, assign.text);

  const enc = encodeURIComponent(ccLane);
  assert.ok(enc.includes('%3A'));
  const one = await boardGet(d, `/api/board/lanes/${enc}`);
  assert.equal(one.status, 200, one.text);
  assert.equal(one.json.lane, ccLane);
  assert.equal(one.json.work?.project, 'proj');
  assert.equal(one.json.work?.scene, sceneId);
  assert.equal(one.json.work?.scene_name, 'Opening Sequence');

  const bad = await boardGet(d, '/api/board/lanes/%E0%A4%A');
  assert.equal(bad.status, 422, bad.text);

  const roster = await boardGet(d, '/api/board/agents');
  assert.equal(roster.status, 200, roster.text);
  const agent = roster.json.agents.find((a) => a.name === 'Opening Editor');
  assert.ok(agent, 'role present in roster');
  assert.equal(agent.work?.scene, sceneId);
  assert.equal(agent.scenes.length, 1);
  assert.equal(agent.scenes[0].scene, sceneId);

  const hist = await boardGet(d, `/api/board/agents/${encodeURIComponent(agent.role)}`);
  assert.equal(hist.status, 200, hist.text);
  assert.equal(hist.json.works[0].work?.scene, sceneId);
});

test('connect gives a connected agent a role, scene_work, mcp_json, write access, and two-way owner asks', async () => {
  const begin = await request(`${d.api}/api/owner/begin`, {
    method: 'POST',
    headers: board(d),
    body: { ops: [{ op: 'connect', project: 'proj', scene: sceneId, role: 'Story Editor', title: 'Shape opening beats' }] },
  });
  assert.equal(begin.status, 200, begin.text);
  const fin = await request(`${d.api}/api/owner/finish`, {
    method: 'POST',
    headers: board(d),
    body: { challenge: begin.json.challenge, events: begin.json.events },
  });
  assert.equal(fin.status, 201, fin.text);
  const conn = fin.json.connect;
  assert.ok(conn?.lane, 'connect returns lane');
  assert.equal(conn.scene, sceneId);
  assert.equal(conn.role, 'Story Editor');
  assert.ok(conn.line.includes('claude mcp add'));
  const authHeader = conn.mcp_json?.mcpServers?.cut0?.headers?.Authorization;
  assert.ok(authHeader && authHeader.startsWith('Bearer '));
  const chatToken = authHeader.slice('Bearer '.length);

  // Lane profile carries its assigned scene_work.
  const laneRes = await boardGet(d, `/api/board/lanes/${encodeURIComponent(conn.lane)}`);
  assert.equal(laneRes.status, 200, laneRes.text);
  assert.equal(laneRes.json.work?.scene, sceneId);

  // Owner sends an ask from the screen to this connected agent.
  const askOp = await ownerPost(d, 'ask_agent', {
    project: 'proj', lane: conn.lane, text: 'Try tightening the first 4 seconds before the music hits.',
  });
  assert.equal(askOp.status, 201, askOp.text);
  const askId = askOp.json.ref;
  assert.match(askId, /^k\d+$/);

  // Private Class P ask stays hidden while share.private is off.
  const privAskOp = await ownerPost(d, 'ask_agent', {
    project: 'proj', lane: conn.lane, text: 'Private note for owner only', class: 'P',
  });
  assert.equal(privAskOp.status, 201, privAskOp.text);

  // Connected agent receives the ask via lane_resume, board_inbox, and brief.
  const resume = await tool(d, chatToken, 'lane_resume', {});
  assert.equal(resume.status, 200, resume.text);
  assert.equal(resume.json.work.scene, sceneId);
  const askItems = resume.json.inbox.items.filter((i) => i.type === 'agent_ask');
  assert.equal(askItems.length, 2);
  const shownAsk = askItems.find((i) => i.ask === askId);
  assert.equal(shownAsk.text, 'Try tightening the first 4 seconds before the music hits.');
  const hiddenAsk = askItems.find((i) => i.ask === privAskOp.json.ref);
  assert.equal(hiddenAsk.text, undefined);
  assert.ok(hiddenAsk.withheld);

  const brief = await tool(d, chatToken, 'brief', { project: 'proj' });
  assert.equal(brief.status, 200, brief.text);
  assert.ok(brief.json.open_asks.some((a) => a.id === askId));
  assert.ok(!brief.json.open_asks.some((a) => a.id === privAskOp.json.ref));

  // Connected agent proposes a new version with state + why and answers the owner's ask.
  const prop = await tool(d, chatToken, 'propose', {
    project: 'proj',
    answers_asks: [askId],
    branches: [{
      scene: sceneId,
      label: 'Tighter intro v2',
      direction: '4 seconds tighter before the beat',
      why: 'Removes dead air before the first entrance.',
      state: 'done',
      ranges: [{ asset: clip, in: 1, out: 3 }],
    }],
  });
  assert.equal(prop.status, 201, prop.text);
  const branchId = prop.json.records.branches[0];
  assert.ok(branchId);
  assert.ok(prop.json.ask_reply_event);

  // Connected agent can also update version_states on its version.
  const upd = await tool(d, chatToken, 'propose', {
    project: 'proj',
    version_states: [{ branch: branchId, state: 'building', built_s: 2 }],
  });
  assert.equal(upd.status, 201, upd.text);

  // Board asks read shows the ask is now answered and linked to the new version.
  const asksRead = await boardGet(d, `/api/board/asks?project=proj&lane=${encodeURIComponent(conn.lane)}`);
  assert.equal(asksRead.status, 200, asksRead.text);
  const row = asksRead.json.asks.find((a) => a.id === askId);
  assert.equal(row.status, 'answered');
  assert.equal(row.answered_by, conn.lane);
  assert.equal(row.answered_ref, branchId);

  // Starting an Ask run targeting the lane automatically ties the run to its scene_work and role.
  const runRes = await request(`${d.api}/api/owner/run`, {
    method: 'POST',
    headers: board(d),
    body: { mode: 'ask', project: 'proj', lane: conn.lane, text: 'How long is the opening clip?' },
  });
  assert.equal(runRes.status, 202, runRes.text);
  assert.equal(runRes.json.scene, sceneId);
  assert.equal(runRes.json.agent.role.name, 'Story Editor');
  const runWork = d.store.workOf(runRes.json.run);
  assert.equal(runWork?.scene, sceneId);
  await waitFor(async () => {
    const r = await boardGet(d, `/api/board/runs/${runRes.json.run}`);
    return r.json?.status !== 'running';
  });

  // Hash chain and view rebuild stay exact.
  assert.equal(d.store.verifyChain().ok, true);
  assert.deepEqual(d.store.rebuildViews().changed, []);
});
