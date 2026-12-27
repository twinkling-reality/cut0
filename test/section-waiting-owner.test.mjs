// What waits on the owner:
// 1. Owner hold ops (hold_answer, hold_lift, hold_decline) + structured held_options
// 2. Non-null time and roster by on every waiting thing (choice, held version, proposal, post, plan)
// 3. planned_after / planned_position ordering for unbuilt/empty parts
// 4. Decision options that are versions carry branch (or version) and preview side
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  tmpDir, startTestDaemon, makeMedia, request, bearer, board, ownerPost, tool,
} from './helpers.mjs';
import { softAuthenticator } from './soft-authenticator.mjs';
import { auditPasskeys } from '../src/passkey-audit.mjs';
import { extractorActor } from '../src/store.mjs';
import { recordsOf, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { MODERN } from '../src/mcp.mjs';

const ok = (r, label = '') => {
  assert.ok(r.status >= 200 && r.status < 300, `${label} status ${r.status}: ${r.text}`);
  return r.json;
};

const META = { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const mcp = (d, token, method, params) => request(`${d.api}/mcp`, {
  method: 'POST',
  headers: {
    ...bearer(token),
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': MODERN,
    'mcp-method': method,
    ...(params?.name ? { 'mcp-name': params.name } : {}),
  },
  body: { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } },
});

async function mintLane(d, lane, opts = {}) {
  return ok(await request(`${d.api}/api/tokens`, {
    method: 'POST',
    body: { lane, scopes: ['read', 'propose', 'post', 'export', 'ingest'], ...opts },
    headers: bearer(d.leadToken),
  }), `mint ${lane}`).token;
}

async function setupFilm(name) {
  const dir = tmpDir(name);
  const foot = path.join(dir, 'footage');
  await makeMedia(foot, ['clip30.mp4', 'clip25.mov', 'tone.wav']);
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [foot] });
  const lead = d.leadToken;
  ok(await tool(d, lead, 'ingest', { project: 'film', folder: foot, title: 'Test Film' }), 'ingest');
  await d.ingest.idle();
  const media = ok(await request(`${d.origin}/api/board/media?project=film`, { headers: board(d) }), 'board media');
  const assetByName = new Map(media.assets.map((a) => [a.name, a.id]));
  const clipA = assetByName.get('clip30.mp4');
  const clipB = assetByName.get('clip25.mov');
  const doc = {
    library: { libraryID: `LIB-${name}` },
    assets: [
      { uid: 'U-A', startR: '0s', durationR: '4s', uttype: 'public.mpeg-4', fps: 30, video: true, audio: true },
      { uid: 'U-B', startR: '0s', durationR: '4s', uttype: 'com.apple.quicktime-movie', fps: 25, video: true, audio: true },
    ],
    projects: [
      { id: 'P1A', name: 'Part 1 Cut A', event: 'Main', durationR: '2s', duration: 2, frameDuration: '1/30s', fps: 30, frameSize: [320, 180], timeline: [{ kind: 'clip', id: 'c1', lane: 0, startR: '0s', durationR: '2s', sourceStartR: '0s', assetUIDs: ['U-A'], tc: '00:00:00:00' }] },
      { id: 'P1B', name: 'Part 1 Cut B', event: 'Main', durationR: '3/2s', duration: 1.5, frameDuration: '1/30s', fps: 30, frameSize: [320, 180], timeline: [{ kind: 'clip', id: 'c2', lane: 0, startR: '0s', durationR: '3/2s', sourceStartR: '0s', assetUIDs: ['U-B'], tc: '00:00:00:00' }] },
      { id: 'P2', name: 'Part 2 Main', event: 'Main', durationR: '2s', duration: 2, frameDuration: '1/30s', fps: 30, frameSize: [320, 180], timeline: [{ kind: 'clip', id: 'c3', lane: 0, startR: '0s', durationR: '2s', sourceStartR: '1s', assetUIDs: ['U-A'], tc: '00:00:01:00' }] },
    ],
  };
  const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const { assets, items } = recordsOf(doc, { keepNames: true, files: { 'U-A': clipA, 'U-B': clipB } });
  const runId = d.store.startRun(env, 'film', { params: { library: `LIB-${name}`, digest: `d-${name}`, names: true } });
  for (const a of assets) d.store.recordAsset(env, 'film', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(runId, items);
  return {
    dir, d, lead,
    seq1a: sequenceAssetId('P1A'),
    seq1b: sequenceAssetId('P1B'),
    seq2: sequenceAssetId('P2'),
    clipA,
    clipB,
    song: assetByName.get('tone.wav'),
  };
}

test('hold_answer, hold_lift, hold_decline, held_options, inbox delivery, blind audition, class P, passkey, and rebuildViews', { timeout: 60000 }, async () => {
  const { d, clipA, clipB } = await setupFilm('hold-ops');
  try {
    // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
    assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'reasons.before_pick', value: false })).status, 201);
    const editor = await mintLane(d, 'lane-edit', { role: 'Editor', title: 'Cut scenes' });
    const critic = await mintLane(d, 'lane-critic', { role: 'Critic', title: 'Review cuts' });
    const other = await mintLane(d, 'lane-other', { role: 'Music', title: 'Score' });

    // Create 3 branches: b1 held with options, b2 held without options (to lift), b3 held by critic (to decline without picking sibling).
    const prop = ok(await tool(d, editor, 'propose', {
      project: 'film',
      branches: [
        {
          scene: 'Ending', label: 'Ending v1', rationale: 'Waiting on song', state: 'not built',
          held: 'Which closing song?',
          held_options: [
            { id: 'A', label: 'Acoustic guitar', note: 'Warmer fade', recommended: true },
            { id: 'B', label: 'Piano solo', note: 'Quieter close' },
          ],
          ranges: [],
        },
        {
          scene: 'Opening', label: 'Opening v1', rationale: 'Needs go-ahead', state: 'not built',
          held: 'Ready to build full opening?',
          ranges: [],
        },
        {
          scene: 'Middle', label: 'Middle v1', rationale: 'Fast cut',
          ranges: [{ asset: clipA, in: 0, out: 2 }],
        },
        {
          scene: 'Middle', label: 'Middle v2', rationale: 'Alt cut, for the light',
          ranges: [{ asset: clipB, in: 0, out: 1.5 }],
        },
      ],
    }), 'propose branches');
    const [bEnd, bOpen, bMid1, bMid2] = prop.records.branches;

    // Critic places a hold with options on Editor's bMid2 (via MCP to verify MCP schema parity too).
    const criticHold = await mcp(d, critic, 'tools/call', {
      name: 'propose',
      arguments: {
        project: 'film',
        version_states: [{
          branch: bMid2,
          held: 'Too abrupt on the cut',
          held_options: [
            { id: 'keep', label: 'Keep abrupt cut', branch: bMid2 },
            { id: 'drop', label: 'Drop this cut', branch: bMid1 },
          ],
        }],
      },
    });
    assert.equal(criticHold.json.result.isError, false, JSON.stringify(criticHold.json));

    // Read story as owner: blind audition hides note/recommended on held_options before reveal.
    const story1 = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 'owner story 1');
    const findOpt = (story, bid) => {
      const walk = (n) => {
        for (const c of n.choices ?? []) for (const o of c.options ?? []) if (o.branch === bid || o.id === bid) return { choice: c, opt: o };
        for (const ch of n.children ?? []) { const h = walk(ch); if (h) return h; }
        return null;
      };
      return walk(story.film);
    };

    const endHit = findOpt(story1, bEnd);
    assert.equal(endHit.opt.held, 'Which closing song?');
    assert.equal(endHit.opt.held_by.name, 'Editor');
    assert.equal(endHit.opt.held_by.role, 'editor');
    assert.ok(endHit.opt.held_time);
    assert.deepEqual(endHit.opt.held_options, [
      { id: 'A', label: 'Acoustic guitar' },
      { id: 'B', label: 'Piano solo' },
    ], 'blind audition omits note and recommended on held_options until revealed');

    // Another agent reads branch directly: note & recommended withheld.
    const otherBr = ok(await tool(d, other, 'read', { uri: `cut0://branch/${bEnd}` }), 'other reads branch');
    assert.equal(otherBr.branch.held_options[0].note, 'hidden until you pick');
    assert.equal(otherBr.branch.held_options[0].recommended, 'hidden until you pick');

    // Validation checks on hold_answer: bad option refused 422, missing text+option refused 422, non-held branch refused 409.
    assert.equal((await ownerPost(d, 'hold_answer', { project: 'film', branch: bEnd, option: 'Z' })).status, 422);
    assert.equal((await ownerPost(d, 'hold_answer', { project: 'film', branch: bEnd })).status, 422);
    assert.equal((await ownerPost(d, 'hold_answer', { project: 'film', branch: bMid1, text: 'not held' })).status, 409);

    // Owner answers hold on bEnd with option 'A' + note.
    const ans = ok(await ownerPost(d, 'hold_answer', {
      project: 'film', branch: bEnd, option: 'A', text: 'Go with acoustic guitar at 0:10.',
    }), 'hold_answer');
    assert.equal(ans.hold.action, 'answer');
    assert.equal(ans.hold.branch, bEnd);
    assert.equal(ans.hold.option, 'A');
    assert.equal(ans.hold.option_label, 'Acoustic guitar');
    assert.equal(ans.hold.to, 'lane-edit');
    assert.equal(ans.hold.cleared, true);

    // Editor receives the hold answer in board_inbox AND lane_resume, AND can go on updating version_state!
    const editInbox = ok(await tool(d, editor, 'board_inbox', { after: 0 }), 'editor inbox');
    const ansItem = editInbox.items.find((x) => x.type === 'version_hold' && x.branch === bEnd);
    assert.ok(ansItem, 'hold_answer delivered in board_inbox');
    assert.equal(ansItem.action, 'answer');
    assert.equal(ansItem.option, 'A');
    assert.equal(ansItem.option_label, 'Acoustic guitar');
    assert.equal(ansItem.text, 'Go with acoustic guitar at 0:10.');
    const editResume = ok(await tool(d, editor, 'lane_resume', {}), 'editor resume');
    assert.ok(editResume.inbox.items.some((x) => x.type === 'version_hold' && x.branch === bEnd), 'hold_answer in lane_resume');

    // Editor updates state -> 'building' after hold_answer (not locked out!).
    ok(await tool(d, editor, 'propose', {
      project: 'film',
      version_states: [{ branch: bEnd, state: 'building', built_s: 12 }],
    }), 'editor continues building after hold_answer');

    // Searchable via /api/board/find.
    const found = ok(await request(`${d.origin}/api/board/find?project=film&q=acoustic+guitar`, { headers: board(d) }), 'board find hold answer');
    assert.ok(found.hits.some((h) => h.version === bEnd && h.text.includes('Acoustic guitar')));

    // Owner lifts hold on bOpen.
    const lift = ok(await ownerPost(d, 'hold_lift', { project: 'film', branch: bOpen, text: 'Build it.' }), 'hold_lift');
    assert.equal(lift.hold.action, 'lift');
    assert.equal(lift.hold.cleared, true);
    // Editor can update state after lift too.
    ok(await tool(d, editor, 'propose', {
      project: 'film',
      version_states: [{ branch: bOpen, state: 'building', built_s: 5 }],
    }), 'editor continues building after hold_lift');

    // Owner declines critic-held bMid2 WITHOUT picking bMid1!
    const dec = ok(await ownerPost(d, 'hold_decline', { project: 'film', branch: bMid2, text: 'Skip the abrupt cut.' }), 'hold_decline');
    assert.equal(dec.hold.action, 'decline');
    assert.equal(dec.hold.to, 'lane-critic');

    const story2 = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 'owner story 2');
    const mid1 = findOpt(story2, bMid1);
    const mid2 = findOpt(story2, bMid2);
    assert.equal(mid1.choice.status, 'open', 'choice stays open, no other version picked');
    assert.equal(mid1.opt.status, 'open', 'sibling bMid1 is NOT picked');
    assert.equal(mid2.opt.held, null, 'declined branch hold is cleared');
    assert.equal(mid2.opt.status, 'rejected', 'declined branch status is rejected');
    assert.equal(mid2.opt.hold_response.action, 'decline');

    // BOTH critic (holder) AND editor (branch author) receive the decline in board_inbox!
    const criticInbox = ok(await tool(d, critic, 'board_inbox', { after: 0 }), 'critic inbox');
    assert.ok(criticInbox.items.some((x) => x.type === 'version_hold' && x.branch === bMid2 && x.action === 'decline'));
    const editInbox2 = ok(await tool(d, editor, 'board_inbox', { after: 0 }), 'editor inbox 2');
    assert.ok(editInbox2.items.some((x) => x.type === 'version_hold' && x.branch === bMid2 && x.action === 'decline'));

    // Class P hold answer stays private when share.private is off.
    const pProp = ok(await tool(d, editor, 'propose', {
      project: 'film',
      branches: [{
        scene: 'Secret', label: 'Secret v1', rationale: 'priv', state: 'not built', class: 'P',
        held: 'PRIVATE-HOLD-REASON',
        held_options: [{ id: 'X', label: 'PRIVATE-OPT-X' }, { id: 'Y', label: 'PRIVATE-OPT-Y' }],
        ranges: [],
      }],
    }), 'class P held branch');
    const [bPriv] = pProp.records.branches;
    ok(await ownerPost(d, 'hold_answer', { project: 'film', branch: bPriv, option: 'X', text: 'PRIVATE-ANSWER-TEXT' }), 'class P hold_answer');
    const editPrivInbox = ok(await tool(d, editor, 'board_inbox', { after: 0 }), 'editor private inbox');
    const privItem = editPrivInbox.items.find((x) => x.type === 'version_hold' && x.branch === bPriv);
    assert.ok(privItem && privItem.withheld, 'class P hold answer withheld when share.private is off');
    assert.ok(!JSON.stringify(privItem).includes('PRIVATE-ANSWER-TEXT'));

    // Passkey enforcement: once passkey enrolled, session-only hold_lift returns 401 passkey-required, and passkey-signed succeeds and passes audit.
    const [bPk] = ok(await tool(d, editor, 'propose', {
      project: 'film',
      branches: [{ scene: 'Passkey', label: 'PK v1', rationale: 'pk, for the light', state: 'not built', held: 'Wait for passkey', ranges: [] }],
    }), 'pk branch').records.branches;
    const auth = softAuthenticator();
    const pkBegin = ok(await request(`${d.origin}/api/owner/passkey/begin`, { method: 'POST', body: {}, headers: board(d) }), 'pk begin');
    ok(await request(`${d.origin}/api/owner/passkey/finish`, {
      method: 'POST',
      body: { response: auth.register({ challenge: pkBegin.publicKey.challenge, origin: d.origin }) },
      headers: board(d),
    }), 'pk finish');
    const noPk = await ownerPost(d, 'hold_lift', { project: 'film', branch: bPk });
    assert.equal(noPk.status, 401);
    assert.equal(noPk.json.problems[0].code, 'passkey-required');
    const liftBegin = ok(await request(`${d.origin}/api/owner/begin`, {
      method: 'POST', body: { ops: [{ op: 'hold_lift', project: 'film', branch: bPk }] }, headers: board(d),
    }), 'pk hold_lift begin');
    assert.equal(liftBegin.sign, 'passkey');
    const liftFin = ok(await request(`${d.origin}/api/owner/finish`, {
      method: 'POST',
      body: { challenge: liftBegin.challenge, events: liftBegin.events, assertion: auth.assert({ challenge: liftBegin.challenge, origin: d.origin }) },
      headers: board(d),
    }), 'pk hold_lift finish');
    assert.equal(liftFin.hold.action, 'lift');
    assert.deepEqual(auditPasskeys(d.store.db).problems, []);

    // Views rebuild cleanly with zero diffs and chain intact.
    assert.deepEqual(d.store.rebuildViews().changed, []);
    assert.equal(d.store.verifyChain().ok, true);
  } finally {
    await d.stop();
  }
});

test('time and roster by on every waiting thing (decision, versions, order, held version, proposal, post)', { timeout: 60000 }, async () => {
  const { d, seq1a, seq2, clipA, clipB } = await setupFilm('waiting-by-time');
  try {
    const editor = await mintLane(d, 'lane-edit', { role: 'Pacing', title: 'Pacing pass' });
    const music = await mintLane(d, 'lane-music', { role: 'Sound', title: 'Music pass' });

    ok(await ownerPost(d, 'film', { project: 'film', sequences: [seq1a, seq2], names: ['Act One', 'Act Two'] }), 'owner film');
    const story0 = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 'story0');
    const [sc1, sc2] = story0.film.children;

    // Decision, versions (including a held version whose built_s is later updated), order proposal, and decision post.
    const p1 = ok(await tool(d, editor, 'propose', {
      project: 'film',
      decisions: [{ choice: 'act1.open', scene: sc1.id, question: 'Start cold?', options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] }],
      branches: [
        { scene: sc1.id, label: 'Act One tight', rationale: 'Tighter', held: 'Waiting on music cue', ranges: [{ asset: clipA, in: 0, out: 1.5 }] },
        { scene: sc2.id, label: 'Act Two alt', rationale: 'Alt, for the light', ranges: [{ asset: clipB, in: 0, out: 1.5 }] },
      ],
      scenes: [{ action: 'order', scene: 'film', children: [sc2.id, sc1.id], reason: 'Try reverse order' }],
    }), 'propose waiting items');
    const [bHeld] = p1.records.branches;

    // Record original held_time, then update built_s later to verify held_by & held_time stay anchored to the hold.
    const beforeUpdate = d.store.getBranch(bHeld);
    await new Promise((r) => setTimeout(r, 15));
    ok(await tool(d, editor, 'propose', { project: 'film', version_states: [{ branch: bHeld, built_s: 1.5 }] }), 'update built_s');
    const afterUpdate = d.store.getBranch(bHeld);
    assert.equal(afterUpdate.held_time, beforeUpdate.held_time, 'held_time stays anchored when built_s changes');
    assert.equal(afterUpdate.held_by, 'lane-edit');

    // Post a waiting decision on the board.
    const post = ok(await tool(d, music, 'board_post', {
      project: 'film', kind: 'decision', title: 'Which tempo?',
      made: { how: 'written', basis: 'judged' },
      detail: { type: 'taste', question: 'Fast or slow?', options: [{ id: 'A', label: 'Fast' }, { id: 'B', label: 'Slow' }], answer: 'pick' },
    }), 'waiting post');

    // Check GET /api/board/story: EVERY choice, option, held version, and proposal has non-null time and roster by.
    const st = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 'story');
    const allChoices = [];
    const walk = (n) => { allChoices.push(...(n.choices ?? [])); for (const c of n.children ?? []) walk(c); };
    walk(st.film);
    assert.ok(allChoices.some((c) => c.kind === 'decision'));
    assert.ok(allChoices.some((c) => c.kind === 'versions'));
    assert.ok(allChoices.some((c) => c.kind === 'order'));
    for (const c of allChoices) {
      assert.ok(c.time && Number.isFinite(Date.parse(c.time)), `choice ${c.id} has ISO time`);
      assert.ok(c.by && (c.by.owner || (c.by.lane && c.by.role && c.by.name && c.by.mark)), `choice ${c.id} has roster by: ${JSON.stringify(c.by)}`);
      for (const o of c.options) {
        assert.ok(o.time && Number.isFinite(Date.parse(o.time)), `option ${o.id} on ${c.id} has ISO time`);
        assert.ok(o.by && (o.by.owner || (o.by.lane && o.by.name)), `option ${o.id} on ${c.id} has by`);
        if (o.held) {
          assert.equal(o.held_by.role, 'pacing');
          assert.equal(o.held_by.name, 'Pacing');
          assert.equal(o.held_time, beforeUpdate.held_time);
        }
      }
    }
    assert.equal(st.proposals.length, 1);
    assert.equal(st.proposals[0].by.role, 'pacing');
    assert.ok(st.proposals[0].time);

    // Check GET /api/board/state: waiting post in queue carries roster by & time.
    const state = ok(await request(`${d.origin}/api/board/state?project=film`, { headers: board(d) }), 'board state');
    const qPost = state.queue.find((x) => x.id === post.id);
    assert.ok(qPost, 'waiting post in queue');
    assert.equal(qPost.by.role, 'sound');
    assert.equal(qPost.by.name, 'Sound');
    assert.ok(qPost.by.mark);
    assert.ok(qPost.time);

    // Check SSE waiting state: decisions (posts), scenes (proposals), and held all carry by & time.
    const chunks = [];
    const sink = {
      writableLength: 0, writableHighWaterMark: 16384,
      write(t) { chunks.push(t); return true; },
      on() {}, end() {}, destroy() {},
    };
    d.stream.attach(sink);
    const waitingChunk = chunks.find((c) => c.includes('event: waiting\n'));
    assert.ok(waitingChunk, 'waiting SSE frame emitted');
    const waitingData = JSON.parse(waitingChunk.split('data: ')[1].split('\n')[0]);
    const wPost = waitingData.decisions.find((x) => x.post === post.id);
    assert.equal(wPost.by.role, 'sound');
    assert.ok(wPost.time);
    const wScene = waitingData.scenes[0];
    assert.equal(wScene.by.role, 'pacing');
    assert.ok(wScene.time);
    const wHeld = waitingData.held.find((x) => x.branch === bHeld);
    assert.ok(wHeld, 'held version listed in SSE waiting.held');
    assert.equal(wHeld.by.role, 'pacing');
    assert.equal(wHeld.time, beforeUpdate.held_time);
  } finally {
    await d.stop();
  }
});

test('planned_after and planned_position order unbuilt parts in place across decisions, claims, scene ops, and film_parts', { timeout: 60000 }, async () => {
  const { d, seq1a, seq2 } = await setupFilm('planned-after');
  try {
    const editor = await mintLane(d, 'lane-edit', { role: 'Story', title: 'Plan structure' });

    // Owner places the 2 built parts first.
    ok(await ownerPost(d, 'film', { project: 'film', sequences: [seq1a, seq2], names: ['Act One', 'Act Two'] }), 'owner film');
    const s0 = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 's0');
    const [act1, act2] = s0.film.children;

    // Agent proposes decisions on 3 unbuilt planned parts with planned_after:
    // - "Cold Open" after "start" (slot 0)
    // - "Title Card" after "Cold Open" (slot 1, chained!)
    // - "Bridge" after act1 (slot 3, between Act One and Act Two!)
    // - "Unplaced Question" with NO planned_after (lands at the end, planned_after: null)
    ok(await tool(d, editor, 'propose', {
      project: 'film',
      decisions: [
        { choice: 'cold.open', scene: 'Cold Open', planned_after: 'start', question: 'Start on ocean?', options: [{ id: 'a', label: 'Ocean' }, { id: 'b', label: 'City' }] },
      ],
    }), 'propose cold open');
    const sCold = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 'sCold');
    const cold = sCold.film.children.find((c) => c.key === 'cold-open');
    assert.ok(cold);

    ok(await tool(d, editor, 'propose', {
      project: 'film',
      decisions: [
        { choice: 'title.card', scene: 'Title Card', planned_after: cold.id, question: 'Big title?', options: [{ id: 'a', label: 'Big' }, { id: 'b', label: 'Small' }] },
        { choice: 'bridge.q', scene: 'Bridge', planned_after: act1.id, question: 'Need bridge?', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }] },
        { choice: 'loose.q', scene: 'Loose Ideas', question: 'Bonus reel?', options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }] },
      ],
    }), 'propose planned scenes');

    const s1 = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 's1');
    const names = s1.film.children.map((c) => c.name);
    assert.deepEqual(names, ['Cold Open', 'Title Card', 'Act One', 'Bridge', 'Act Two', 'Loose Ideas']);
    assert.equal(s1.film.children[0].planned_after, 'start');
    assert.equal(s1.film.children[0].planned_position, 0);
    assert.equal(s1.film.children[1].planned_after, cold.id);
    assert.equal(s1.film.children[1].planned_position, 1);
    // Built scenes keep planned_after: null, planned_position: null, and intact film times.
    assert.equal(s1.film.children[2].planned_after, null);
    assert.equal(s1.film.children[2].planned_position, null);
    assert.equal(s1.film.children[2].film_in_s, 0);
    assert.equal(s1.film.children[3].planned_after, act1.id);
    assert.equal(s1.film.children[3].planned_position, 3);
    assert.equal(s1.film.children[3].film_in_s, 2);
    assert.equal(s1.film.children[4].film_in_s, 2);
    assert.equal(s1.film.children[5].planned_after, null);
    assert.equal(s1.film.children[5].planned_position, null);

    // Agent can also place an already-created unplaced scene via a scene.planned_after claim!
    const loose = s1.film.children[5];
    ok(await tool(d, editor, 'propose', {
      project: 'film',
      claims: [{ subject: `cut0://scene/film/${loose.id}`, predicate: 'scene.planned_after', value: act2.id, basis: 'judged' }],
    }), 'scene.planned_after claim');
    const s2 = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 's2');
    const looseAfter = s2.film.children.find((c) => c.id === loose.id);
    assert.equal(looseAfter.planned_after, act2.id);
    assert.equal(looseAfter.planned_position, 5);

    // Owner op scene action: "planned_after" moves Bridge to after Act Two.
    const bridge = s2.film.children.find((c) => c.key === 'bridge');
    ok(await ownerPost(d, 'scene', { project: 'film', action: 'planned_after', scene: bridge.id, planned_after: act2.id }), 'owner planned_after');
    const s3 = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 's3');
    assert.deepEqual(s3.film.children.map((c) => c.name), ['Cold Open', 'Title Card', 'Act One', 'Act Two', 'Bridge', 'Loose Ideas']);

    // Owner film patch upsert_part with planned_after inserts a new empty part right after Act One.
    ok(await ownerPost(d, 'film', {
      project: 'film',
      patch: [{ op: 'upsert_part', name: 'Interlude', current: null, planned_after: act1.id }],
    }), 'upsert_part planned_after');
    const s4 = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 's4');
    const interludeIdx = s4.film.children.findIndex((c) => c.name === 'Interlude');
    const act1Idx = s4.film.children.findIndex((c) => c.id === act1.id);
    assert.equal(interludeIdx, act1Idx + 1, 'Interlude inserted right after Act One');
    assert.equal(s4.film.children[interludeIdx].planned_after, act1.id);
    assert.equal(s4.film.children[interludeIdx].planned_position, interludeIdx);

    assert.deepEqual(d.store.rebuildViews().changed, []);
  } finally {
    await d.stop();
  }
});

test('decision options referencing versions carry branch or export version id and preview side', { timeout: 60000 }, async () => {
  const { d, seq1a, seq1b, clipA, clipB } = await setupFilm('decision-branch-ids');
  try {
    const editor = await mintLane(d, 'lane-edit', { role: 'Editor', title: 'Options' });
    const other = await mintLane(d, 'lane-other', { role: 'Guest', title: 'Reader' });

    // Create Part 1 with two sequence-backed branches via film_parts.
    const fp = ok(await tool(d, editor, 'film_parts', {
      project: 'film',
      parts: [{
        name: 'Opening',
        current: seq1a,
        versions: [
          { sequence: seq1a, label: 'Cut A wide', direction: 'Wide opener' },
          { sequence: seq1b, label: 'Cut B tight', direction: 'Tight opener' },
        ],
      }],
    }), 'film_parts');
    const scOpen = fp.scenes[0].id;
    const [bA, bB] = fp.branches.map((b) => b.id);

    // Also create a real export so we can test options[].version with an export id x<n>.
    const exp = ok(await tool(d, editor, 'export_fcpxml', {
      project: 'film', name: 'Opening Export',
      ranges: [{ asset: clipA, in: 0, out: 1.5 }],
    }), 'export');

    // Propose 3 decisions testing ALL ways options refer to versions:
    // d1: explicit `branch` and `version: b<n>` (normalized to branch)
    // d2: matched by `media` (sequence asset) AND by unique `label` (no media!)
    // d3: matched by option `id === b<n>` AND explicit export `version: x<n>`
    const decs = ok(await tool(d, editor, 'propose', {
      project: 'film',
      decisions: [
        {
          choice: 'open.explicit', scene: scOpen, question: 'Explicit branch vs version alias?',
          options: [
            { id: 'A', label: 'Option A', branch: bA },
            { id: 'B', label: 'Option B', version: bB },
          ],
        },
        {
          choice: 'open.inferred', scene: scOpen, question: 'Inferred by media and by label?',
          options: [
            { id: 'A', label: 'First cut', media: [`cut0://asset/${seq1a}`] },
            { id: 'B', label: 'Cut B tight' },
          ],
        },
        {
          choice: 'open.id_export', scene: scOpen, question: 'Branch id vs export version?',
          options: [
            { id: bA, label: 'By branch id' },
            { id: 'exp', label: 'Exported cut', version: exp.id },
          ],
        },
      ],
    }), 'propose decisions');
    const [d1, d2, d3] = decs.records.decisions;

    const st = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 'owner story');
    const openScene = st.film.children.find((c) => c.id === scOpen);
    const byId = new Map(openScene.choices.map((c) => [c.id, c]));

    // d1: both options carry branch + preview side.
    assert.equal(byId.get(d1).options[0].branch, bA);
    assert.equal(byId.get(d1).options[1].branch, bB);
    assert.ok(byId.get(d1).options[0].preview && byId.get(d1).options[1].preview);

    // d2: option A matched via sequence media -> carries branch bA; option B matched via unique label -> carries branch bB AND preview side!
    assert.equal(byId.get(d2).options[0].branch, bA);
    assert.ok(byId.get(d2).options[0].side);
    assert.equal(byId.get(d2).options[1].branch, bB);
    assert.deepEqual(byId.get(d2).options[1].side, { asset: seq1b, in: '0', out: '3/2' });
    assert.ok(byId.get(d2).options[1].preview, 'label-matched option gets preview so screen can show its picture');
    assert.equal(byId.get(d2).options[1].duration_s, 1.5);

    // d3: option 0 matched by option id === bA; option 1 carries export version x<n> + export preview side!
    assert.equal(byId.get(d3).options[0].branch, bA);
    assert.equal(byId.get(d3).options[1].version, exp.id);
    assert.deepEqual(byId.get(d3).options[1].side, { export: exp.id });
    assert.equal(byId.get(d3).options[1].duration_s, 1.5);
    assert.ok(byId.get(d3).options[1].preview);

    // Class P isolation: a class-P branch on a shared public scene is NEVER inferred onto a class-D decision for an agent without share.private!
    const [dPub] = ok(await tool(d, editor, 'propose', {
      project: 'film',
      decisions: [{ choice: 'secret.pick', scene: 'SharedScene', question: 'Which?', options: [{ id: 'A', label: 'Private Label' }, { id: 'B', label: 'Other' }] }],
    }), 'pub decision').records.decisions;
    const [bPriv] = ok(await tool(d, editor, 'propose', {
      project: 'film',
      branches: [{ scene: 'SharedScene', label: 'Private Label', rationale: 'secret', class: 'P', ranges: [{ asset: clipB, in: 0, out: 1 }] }],
    }), 'priv branch').records.branches;
    const otherStory = ok(await tool(d, other, 'read', { uri: 'cut0://story/film' }), 'other reads story');
    const secretNode = otherStory.film.children.find((c) => c.choices.some((x) => x.id === dPub));
    const pubChoice = secretNode.choices.find((x) => x.id === dPub);
    assert.equal(pubChoice.options[0].branch, undefined, 'class P branch never inferred for unshared agent');
    // Owner DOES see the match.
    const ownerStory2 = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 'owner story 2');
    const ownerSec = ownerStory2.film.children.find((c) => c.choices.some((x) => x.id === dPub));
    assert.equal(ownerSec.choices.find((x) => x.id === dPub).options[0].branch, bPriv);

    // Picking label-matched option B on d2 plays bB in filmOf!
    ok(await ownerPost(d, 'story_pick', { project: 'film', choice: d2, option: 'B' }), 'pick label-matched option');
    const afterPick = ok(await request(`${d.origin}/api/board/story?project=film`, { headers: board(d) }), 'after pick');
    const pickedScene = afterPick.film.children.find((c) => c.id === scOpen);
    assert.equal(pickedScene.plays.from, 'pick');
    assert.deepEqual(pickedScene.plays.version, { branch: bB });

    assert.deepEqual(d.store.rebuildViews().changed, []);
  } finally {
    await d.stop();
  }
});
