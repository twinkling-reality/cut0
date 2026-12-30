// The read that explains a film (/api/board/explain, /api/board/explain/clip,
// cut0://explain/<project>[/<version>]), strict provenance, blind audition reason_status
// (stated | hidden | missing), craft method definitions, changed_since_last diff, on-demand clip
// detail, additive premise/methods/references/answers_notes writes, and privacy/bound isolation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, boardGet, ownerPost, tool, mint, request, bearer } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { HIDDEN } from '../src/reasons.mjs';

const readUri = (d, token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });

test('Glass-box explain read: empty fields stay null/[], premise/methods/reasons/notes/verdicts/diffs/clip detail work with strict provenance', async () => {
  const dir = tmpDir('explain-main');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;

  const d = await startTestDaemon('explain-d', { dataDir: path.join(dir, 'data') });
  try {
    d.store.createProject(DAEMON, { id: 'doc', title: 'Coastal Sketch' });
    d.store.createProject(DAEMON, { id: 'other', title: 'Other Project' });
    // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
    assert.equal((await ownerPost(d, 'setting', { project: 'doc', name: 'reasons.before_pick', value: false })).status, 201);
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const refCopy = path.join(dir, 'media', 'ref.mp4');
    fs.copyFileSync(media['clip30.mp4'], refCopy);
    d.store.recordAsset(probe, 'doc', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'doc', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 10, rate: '25', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'doc', { id: 'a9999888877776666', path: refCopy, reference: true, type: 'video', probe: { duration: 6, rate: '30', width: 1920, height: 1080 } });

    const editTok = await mint(d, 'editor-1', ['read', 'propose', 'export']);
    d.store.joinRole({ role: 'editor', lane: 'editor-1', source: 'mint', title: 'Rough assembly', project: 'doc' });

    // 1. Fresh empty project: premise is null, arc is [], changed_since_last.has_prior is false (never fabricated).
    const emptyRes = await boardGet(d, '/api/board/explain?project=doc');
    assert.equal(emptyRes.status, 200, emptyRes.text);
    assert.equal(emptyRes.json.film.premise, null);
    assert.deepEqual(emptyRes.json.film.arc, []);
    assert.equal(emptyRes.json.film.changed_since_last.has_prior, false);

    // 2. Agent proposes a premise, then owner sets authoritative premise; agent can no longer overwrite owner premise.
    const agPrem = await tool(d, editTok, 'propose', { project: 'doc', premise: 'Draft premise from editor.' });
    assert.equal(agPrem.status, 201, agPrem.text);
    let exp1 = await boardGet(d, '/api/board/explain?project=doc');
    assert.equal(exp1.json.film.premise.text, 'Draft premise from editor.');
    assert.equal(exp1.json.film.premise.by.kind, 'agent');
    assert.equal(exp1.json.film.premise.by.lane, 'editor-1');
    assert.ok(exp1.json.film.premise.at);

    const ownPrem = await ownerPost(d, 'project_premise', { project: 'doc', premise: 'Three days by the sea told through sound first.' });
    assert.equal(ownPrem.status, 201, ownPrem.text);
    const blockedPrem = await tool(d, editTok, 'propose', { project: 'doc', premise: 'Agent trying to overwrite.' });
    assert.equal(blockedPrem.status, 422, blockedPrem.text);

    // 3. Create two scenes (parts) with role and line.
    const sc1Res = await ownerPost(d, 'scene', { project: 'doc', action: 'add', name: 'Arrival' });
    assert.equal(sc1Res.status, 201, sc1Res.text);
    const sc2Res = await ownerPost(d, 'scene', { project: 'doc', action: 'add', name: 'Quiet Harbor' });
    assert.equal(sc2Res.status, 201, sc2Res.text);
    const story0 = await boardGet(d, '/api/board/story?project=doc');
    const sc1 = story0.json.film.children[0].id;
    const sc2 = story0.json.film.children[1].id;

    assert.equal((await ownerPost(d, 'scene', { project: 'doc', action: 'role', scene: sc1, role: 'hook' })).status, 201);
    assert.equal((await ownerPost(d, 'scene', { project: 'doc', action: 'line', scene: sc1, line: 'Drop the viewer straight into harbor sound.' })).status, 201);

    // 4. Owner creates a version with NO rationale (tests reason_status: "missing") on sc2,
    // and agent proposes v1 on sc1 WITH rationale + methods + clip role + reference link.
    const vNoWhy = await ownerPost(d, 'version', {
      project: 'doc', scene: sc2, label: 'Harbor plain',
      ranges: [{ asset: idB, in: 0, out: 4 }],
    });
    assert.equal(vNoWhy.status, 201, vNoWhy.text);

    const v1Prop = await tool(d, editTok, 'propose', {
      project: 'doc',
      branches: [{
        scene: sc1,
        label: 'Arrival v1',
        direction: 'Sound-led cold open',
        why: 'Leading with harbor audio establishes place before the first cut.',
        methods: ['j-cut'],
        reference: { asset: 'a9999888877776666', metric: 'opening pacing', note: 'Matches two-second visual entry.' },
        ranges: [
          {
            asset: idA, in: 0, out: 4,
            role: 'Establishing wide of the harbor entrance',
            concepts: ['hard-cut'],
            reference: { asset: 'a9999888877776666', metric: 'avg_shot_s' },
          },
        ],
      }],
    });
    assert.equal(v1Prop.status, 201, v1Prop.text);
    const b1 = v1Prop.json.records.branches[0];

    // Before pick/reveal, v1's reason MUST be hidden (reason_status: "hidden", reason: null, withheld: HIDDEN),
    // while sc2's unreasoned version MUST report reason_status: "missing" (so UI shows "no reason given").
    const prePick = await boardGet(d, '/api/board/explain?project=doc');
    assert.equal(prePick.status, 200, prePick.text);
    assert.equal(prePick.json.film.premise.text, 'Three days by the sea told through sound first.');
    assert.equal(prePick.json.film.premise.by.kind, 'owner');
    assert.equal(prePick.json.film.arc.length, 2);

    const p1Before = prePick.json.film.arc[0];
    assert.equal(p1Before.id, sc1);
    assert.equal(p1Before.role.text, 'hook');
    assert.equal(p1Before.role.by.kind, 'owner');
    assert.equal(p1Before.line.text, 'Drop the viewer straight into harbor sound.');
    assert.equal(p1Before.reason_status, 'hidden');
    assert.equal(p1Before.reason, null);
    assert.equal(p1Before.withheld, HIDDEN);
    assert.ok(!prePick.text.includes('Leading with harbor audio'), 'blind audition must not leak unrevealed reason');

    // Methods joined with plain-English craft sentence from concepts.json!
    const jCut = p1Before.methods.find((m) => m.concept === 'j-cut');
    assert.ok(jCut, 'j-cut method present');
    assert.equal(jCut.label, 'J-cut');
    assert.ok(jCut.plain && jCut.plain.toLowerCase().includes('heard'), `expected plain-English sentence, got ${jCut.plain}`);
    assert.equal(jCut.by.kind, 'agent');

    const p2Before = prePick.json.film.arc[1];
    assert.equal(p2Before.id, sc2);
    assert.equal(p2Before.role, null);
    assert.equal(p2Before.reason_status, 'missing');
    assert.equal(p2Before.reason, null);
    assert.equal(p2Before.owner_verdict, null);

    // 5. Owner leaves a timecode-anchored note on b1, then agent proposes v2 answering that note + adding a new method!
    const noteRes = await ownerPost(d, 'note', {
      project: 'doc', sequence: b1, t: 1.5, text: 'Hold the harbor shot one second longer before cutting.',
    });
    assert.equal(noteRes.status, 201, noteRes.text);
    const noteId = noteRes.json.ref;

    const v2Prop = await tool(d, editTok, 'propose', {
      project: 'doc',
      branches: [{
        scene: sc1,
        parent: b1,
        label: 'Arrival v2',
        direction: 'Longer harbor hold',
        why: 'Extended harbor hold to five seconds and bridged with an L-cut.',
        methods: ['j-cut', 'l-cut'],
        answers_notes: [noteId],
        ranges: [
          {
            asset: idA, in: 0, out: 5,
            role: 'Extended harbor wide answering owner pacing note',
            answers_notes: [noteId],
            concepts: ['l-cut'],
            reference: { asset: 'a9999888877776666', metric: 'opening hold' },
          },
        ],
      }],
    });
    assert.equal(v2Prop.status, 201, v2Prop.text);
    const b2 = v2Prop.json.records.branches[0];

    // Owner picks b2 with their own words!
    const pickRes = await ownerPost(d, 'story_pick', {
      project: 'doc', choice: `versions:${sc1}`, option: b2,
      text: 'The extra beat lets the harbor breathe.',
    });
    assert.equal(pickRes.status, 201, pickRes.text);

    // 6. Read explain after pick: reason is now stated, owner verdict in owner words, alternatives listed,
    // answered note linked, and changed_since_last captures method addition + newly answered note!
    const afterPick = await boardGet(d, '/api/board/explain?project=doc');
    assert.equal(afterPick.status, 200, afterPick.text);
    const p1After = afterPick.json.film.arc[0];
    assert.equal(p1After.version.id, b2);
    assert.equal(p1After.reason_status, 'stated');
    assert.equal(p1After.reason.text, 'Extended harbor hold to five seconds and bridged with an L-cut.');
    assert.equal(p1After.reason.by.kind, 'agent');
    assert.equal(p1After.owner_verdict.text, 'The extra beat lets the harbor breathe.');
    assert.equal(p1After.owner_verdict.by.kind, 'owner');
    assert.equal(p1After.alternatives.length, 1);
    assert.equal(p1After.alternatives[0].id, b1);
    assert.equal(p1After.alternatives[0].reason_status, 'stated');
    assert.equal(p1After.answers_notes.length, 1);
    assert.equal(p1After.answers_notes[0].id, noteId);
    assert.equal(p1After.answers_notes[0].status, 'answered');
    assert.equal(p1After.open_notes.length, 0);

    const diff = afterPick.json.film.changed_since_last;
    assert.equal(diff.has_prior, true);
    assert.ok(diff.changed_methods.some((cm) => cm.part_id === sc1 && cm.added.includes('l-cut')), JSON.stringify(diff));
    assert.ok(diff.newly_answered_notes.some((n) => n.id === noteId), JSON.stringify(diff));

    // Version-focused explain with explicit compare_to gives clip_diff and critic_delta.
    const verExp = await boardGet(d, `/api/board/explain?project=doc&version=${b2}&compare_to=${b1}`);
    assert.equal(verExp.status, 200, verExp.text);
    assert.equal(verExp.json.film.changed_since_last.compare_to, b1);
    assert.equal(verExp.json.film.changed_since_last.clip_diff.duration_delta_s, 1);

    // 7. On-demand placed clip detail via BOTH /api/board/explain?clip= AND /api/board/explain/clip!
    const clipItem = p1After.clips[0].item;
    const clipRes = await boardGet(d, `/api/board/explain/clip?project=doc&clip=${encodeURIComponent(clipItem)}`);
    assert.equal(clipRes.status, 200, clipRes.text);
    assert.equal(clipRes.json.clip.asset, idA);
    assert.equal(clipRes.json.clip.role.text, 'Extended harbor wide answering owner pacing note');
    assert.equal(clipRes.json.clip.role.by.kind, 'agent');
    assert.ok(clipRes.json.clip.answers_notes.some((n) => n.id === noteId));
    assert.ok(clipRes.json.clip.references.some((r) => r.asset === 'a9999888877776666'));
    assert.ok(clipRes.json.clip.concepts.some((c) => c.concept === 'l-cut' && c.plain));

    const inlineClip = await boardGet(d, `/api/board/explain?project=doc&clip=${encodeURIComponent(clipItem)}`);
    assert.equal(inlineClip.status, 200, inlineClip.text);
    assert.equal(inlineClip.json.clip.item, clipItem);

    // 8. Agent mirror cut0://explain/<project> + bound-token 404 isolation + hold protection!
    const agentExp = await readUri(d, editTok, `cut0://explain/doc?clip=${encodeURIComponent(clipItem)}`);
    assert.equal(agentExp.status, 200, agentExp.text);
    assert.equal(agentExp.json.film.premise.text, 'Three days by the sea told through sound first.');
    assert.equal(agentExp.json.clip.asset, idA);

    // Hold idA: agent sees withheld on held clip, owner still sees it.
    assert.equal((await ownerPost(d, 'hold', { project: 'doc', asset: idA, hold: true })).status, 201);
    const heldAgent = await readUri(d, editTok, `cut0://explain/doc?clip=${encodeURIComponent(clipItem)}`);
    assert.equal(heldAgent.status, 200, heldAgent.text);
    assert.ok(heldAgent.json.clip.withheld, 'held clip withheld for agent');
    assert.equal(heldAgent.json.clip.asset, undefined);

    // Project-bound token gets 404 on another project's explain URI.
    const boundTok = d.store.mintToken(DAEMON, { lane: 'run-bound-exp', scopes: ['read'], budget: { project: 'other' } }).token;
    const cross = await readUri(d, boundTok, 'cut0://explain/doc');
    assert.equal(cross.status, 404, cross.text);

    // 9. Verify chain integrity and rebuildViews parity!
    assert.equal(d.store.verifyChain().ok, true);
    const rebuilt = d.store.rebuildViews();
    assert.deepEqual(rebuilt.changed, []);
    assert.equal(d.store.getProjectPremise('doc').text, 'Three days by the sea told through sound first.');
  } finally {
    await d.stop();
  }
});

test('Explain enforces Class P privacy, aggregates scene concept_links and steps, and diffs prior_routes', async () => {
  const dir = tmpDir('explain-priv');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4']);
  const idA = (await contentId(media['clip30.mp4'])).id;

  const d = await startTestDaemon('explain-p', { dataDir: path.join(dir, 'data') });
  try {
    d.store.createProject(DAEMON, { id: 'priv', title: 'Private Study' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'priv', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 8, rate: '30', width: 1920, height: 1080 } });

    const tok = await mint(d, 'agent-p', ['read', 'propose']);
    assert.equal((await ownerPost(d, 'project_premise', { project: 'priv', premise: 'Secret family milestone story.', class: 'P' })).status, 201);
    assert.equal((await ownerPost(d, 'scene', { project: 'priv', action: 'add', name: 'Intro' })).status, 201);
    const st = await boardGet(d, '/api/board/story?project=priv');
    const sc1 = st.json.film.children[0].id;

    // Link scene to sound-bridge concept and propose a branch + step with technique match-cut.
    const prop = await tool(d, tok, 'propose', {
      project: 'priv',
      branches: [{ scene: sc1, label: 'Intro v1', rationale: 'Open quietly.', ranges: [{ asset: idA, in: 0, out: 4 }] }],
      links: [{ from: `cut0://scene/priv/${sc1}`, to: 'sound-bridge', relation: 'uses', note: 'Carries room tone into shot two.' }],
    });
    assert.equal(prop.status, 201, prop.text);
    const b1 = prop.json.records.branches[0];
    const stepProp = await tool(d, tok, 'propose', {
      project: 'priv',
      steps: [{
        do: 'Match silhouette across the doorway cut',
        why: 'Keeps spatial momentum smooth.',
        check: 'Horizon lines align across the edit.',
        technique: 'match-cut',
        branch: b1,
        film_range: { in: 0, out: 4 },
      }],
    });
    assert.equal(stepProp.status, 201, stepProp.text);

    // Record a prior route so compare_to=<rt> shows added/removed parts cleanly.
    const rtRes = await ownerPost(d, 'prior_route', {
      project: 'priv', action: 'add', name: 'Old Montage', dropped_at: '2026-03-16',
      why: 'Felt too generic.', pieces: [{ name: 'Old Cold Open', duration_s: 3 }],
    });
    assert.equal(rtRes.status, 201, rtRes.text);
    const rtId = rtRes.json.ref;

    // Owner sees Class P premise, both methods (sound-bridge from scene link + match-cut from step), and prior route diff!
    const ownExp = await boardGet(d, `/api/board/explain?project=priv&compare_to=${rtId}`);
    assert.equal(ownExp.status, 200, ownExp.text);
    assert.equal(ownExp.json.film.premise.text, 'Secret family milestone story.');
    const methodIds = ownExp.json.film.arc[0].methods.map((m) => m.concept);
    assert.ok(methodIds.includes('sound-bridge'), JSON.stringify(methodIds));
    assert.ok(methodIds.includes('match-cut'), JSON.stringify(methodIds));
    assert.equal(ownExp.json.film.changed_since_last.has_prior, true);
    assert.equal(ownExp.json.film.changed_since_last.removed_parts[0].name, 'Old Cold Open');
    assert.equal(ownExp.json.film.changed_since_last.added_parts[0].id, sc1);

    // Agent WITHOUT share.private does NOT see Class P premise!
    const agHidden = await readUri(d, tok, 'cut0://explain/priv');
    assert.equal(agHidden.status, 200, agHidden.text);
    assert.equal(agHidden.json.film.premise, null);
    assert.ok(!agHidden.text.includes('Secret family milestone'));

    // Turn on share.private: agent NOW sees Class P premise!
    assert.equal((await ownerPost(d, 'setting', { project: 'priv', name: 'share.private', value: true })).status, 201);
    const agShown = await readUri(d, tok, 'cut0://explain/priv');
    assert.equal(agShown.status, 200, agShown.text);
    assert.equal(agShown.json.film.premise.text, 'Secret family milestone story.');

    // Token capped to class D ONLY still cannot see Class P premise even with share.private on!
    const dOnlyTok = d.store.mintToken(DAEMON, { lane: 'fw-d-only', scopes: ['read'], classes: ['D'], budget: { project: 'priv' } }).token;
    const fwRes = await readUri(d, dOnlyTok, 'cut0://explain/priv');
    assert.equal(fwRes.status, 200, fwRes.text);
    assert.equal(fwRes.json.film.premise, null);
    assert.ok(!fwRes.text.includes('Secret family milestone'));
  } finally {
    await d.stop();
  }
});

test('What the film is about is what they agreed to in the story plan, also where nobody said it on the film', async () => {
  const d = await startTestDaemon('explain-plan', { dataDir: tmpDir('explain-plan') });
  try {
    d.store.createProject(DAEMON, { id: 'boat', title: 'Boat' });
    const tok = await mint(d, 'editor-1', ['read', 'propose']);
    const both = async () => { const [own, ag] = [await boardGet(d, '/api/board/explain?project=boat'), await readUri(d, tok, 'cut0://explain/boat')]; return [own, ag].map((r) => { assert.equal(r.status, 200, r.text); return r.json; }); };
    // Proposed, it is an agent's word.
    assert.equal((await tool(d, tok, 'propose', { project: 'boat', story_plan: { premise: 'A boat that leaks.' } })).status, 201);
    for (const r of await both()) assert.deepEqual([r.film.premise.text, r.film.premise.by.kind, r.film.premise.by.lane], ['A boat that leaks.', 'agent', 'editor-1']);
    // Agreed to, it is theirs, and goes before what was said on the film.
    assert.equal((await ownerPost(d, 'project_premise', { project: 'boat', premise: 'A week by the lake.' })).status, 201);
    for (const r of await both()) assert.equal(r.film.premise.text, 'A week by the lake.');
    assert.equal((await ownerPost(d, 'story_plan', { project: 'boat', premise: 'Two friends and a boat that leaks.' })).status, 201);
    for (const r of await both()) { assert.deepEqual([r.film.premise.text, r.film.premise.by.kind], ['Two friends and a boat that leaks.', 'owner']); assert.ok(r.film.premise.at); assert.match(r.line, /; premise stated\.$/); }
    // Their newest word holds: what they say on the film after they agreed to the plan goes before it.
    assert.equal((await ownerPost(d, 'project_premise', { project: 'boat', premise: 'A boat that floats after all.' })).status, 201);
    for (const r of await both()) assert.deepEqual([r.film.premise.text, r.film.premise.by.kind], ['A boat that floats after all.', 'owner']);
    // One they keep to themselves is told to them alone, and what they said on the film to an agent.
    assert.equal((await ownerPost(d, 'story_plan', { project: 'boat', premise: 'The boat is a present.', class: 'P' })).status, 201);
    assert.deepEqual((await both()).map((r) => r.film.premise.text), ['The boat is a present.', 'A boat that floats after all.']);
    // What an agent says on the film goes before no plan they agreed to, however new it is.
    d.store.createProject(DAEMON, { id: 'raft', title: 'Raft' });
    assert.equal((await ownerPost(d, 'story_plan', { project: 'raft', premise: 'A raft of old doors.' })).status, 201);
    assert.equal((await tool(d, tok, 'propose', { project: 'raft', premise: 'A raft race.' })).status, 201);
    assert.equal((await boardGet(d, '/api/board/explain?project=raft')).json.film.premise.text, 'A raft of old doors.');
  } finally {
    await d.stop();
  }
});
