// Open-until-answered owner notes on time, whole-film pin, grouped board & agent
// reads (/api/board/notes, cut0://notes/<project>[/<scene>]), branch/export answers_notes lifecycle,
// owner note_verify & note_reopen ops, brief / promptFor / explain / critic surfacing, strict Class P /
// D-only class cap / hold / bound-token isolation, and verifyChain + rebuildViews parity.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, boardGet, ownerPost, tool, mint, request, bearer } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, agentActor, DAEMON } from '../src/store.mjs';
import { promptFor } from '../src/runner.mjs';
import { reviewVersion } from '../src/critic.mjs';

const readUri = (d, token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });

test('time-anchored notes lifecycle (open -> answered -> verified -> reopened -> re-answered), pinning, brief, promptFor, explain, critic, and isolation', async () => {
  const dir = tmpDir('notes-lifecycle');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'tone.wav']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;
  const idSong = (await contentId(media['tone.wav'])).id;

  const d = await startTestDaemon('notes-d', { dataDir: path.join(dir, 'data') });
  try {
    d.store.createProject(DAEMON, { id: 'film', title: 'Notes Lifecycle Film' });
    d.store.createProject(DAEMON, { id: 'other', title: 'Other Project' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'film', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'film', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 10, rate: '25', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'film', { id: idSong, path: media['tone.wav'], type: 'audio', probe: { duration: 30, rate: '48000' } });

    const editTok = await mint(d, 'editor-1', ['read', 'propose', 'export']);
    const otherTok = await mint(d, 'other-lane', ['read']);
    const boundTok = d.store.mintToken(DAEMON, { lane: 'bound-other', scopes: ['read'], budget: { project: 'other' } }).token;
    const dOnlyTok = d.store.mintToken(DAEMON, { lane: 'd-only', scopes: ['read'], classes: ['D'] }).token;

    // Create two scenes in film order: Part 1 (4s) and Part 2 (4s) so Part 2 starts at film_in = 4s.
    const sc1Res = await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'Opening', role: 'Establish pace.' });
    assert.equal(sc1Res.status, 201, sc1Res.text);
    const sc2Res = await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'Middle', role: 'Build energy.' });
    assert.equal(sc2Res.status, 201, sc2Res.text);
    const story0 = await boardGet(d, '/api/board/story?project=film');
    const sc1 = story0.json.film.children[0].id;
    const sc2 = story0.json.film.children[1].id;

    // Create two branches per scene and pick b1 (0..4s on sc1) and b2 (0..4s on sc2) so sc1 plays 0..4s and sc2 plays 4..8s.
    const b1Res = await tool(d, editTok, 'propose', {
      project: 'film',
      branches: [
        {
          scene: sc1,
          label: 'Opening v1',
          rationale: 'Establish opening visual cadence.',
          ranges: [{ asset: idA, in: '0', out: '4' }],
        },
        {
          scene: sc1,
          label: 'Opening alt',
          rationale: 'Shorter alternate opening.',
          ranges: [{ asset: idA, in: '0', out: '2' }],
        },
      ],
    });
    assert.equal(b1Res.status, 201, b1Res.text);
    const b1 = b1Res.json.records.branches[0];

    const b2Res = await tool(d, editTok, 'propose', {
      project: 'film',
      branches: [
        {
          scene: sc2,
          label: 'Middle v1',
          rationale: 'Build energy over main track.',
          song: { asset: idSong, song_in: 10, film_in: 0 },
          ranges: [{ asset: idB, in: '1', out: '5' }],
        },
        {
          scene: sc2,
          label: 'Middle alt',
          rationale: 'Alternate slower middle.',
          ranges: [{ asset: idB, in: '2', out: '5' }],
        },
      ],
    });
    assert.equal(b2Res.status, 201, b2Res.text);
    const b2 = b2Res.json.records.branches[0];

    const pick1 = await ownerPost(d, 'story_pick', { project: 'film', choice: `versions:${sc1}`, option: b1 });
    assert.equal(pick1.status, 201, pick1.text);
    const pick2 = await ownerPost(d, 'story_pick', { project: 'film', choice: `versions:${sc2}`, option: b2 });
    assert.equal(pick2.status, 201, pick2.text);

    // 1) Owner adds time-anchored note on branch b2 at t=2s (which is film_s = 4 + 2 = 6s, song_s = 12s, source_at_s = 3s).
    const n1Res = await ownerPost(d, 'note', {
      project: 'film',
      sequence: b2,
      t: 2,
      text: 'Trim this beat by half a second before the turn.',
    });
    assert.equal(n1Res.status, 201, n1Res.text);
    const n1 = n1Res.json.ref;

    // Owner also adds a Class P time-anchored note on sc1 (hidden when share.private=false and always from D-only token).
    const nPrivRes = await ownerPost(d, 'note', {
      project: 'film',
      sequence: b1,
      t: 1,
      class: 'P',
      text: 'Private family framing reminder for opening.',
    });
    assert.equal(nPrivRes.status, 201, nPrivRes.text);
    const nPriv = nPrivRes.json.ref;

    // 2) Verify GET /api/board/notes returns both notes open, grouped per part, with exact whole-film pin on n1.
    const boardNotes1 = await boardGet(d, '/api/board/notes?project=film');
    assert.equal(boardNotes1.status, 200, boardNotes1.text);
    assert.equal(boardNotes1.json.counts.open, 2);
    assert.equal(boardNotes1.json.counts.answered, 0);
    assert.equal(boardNotes1.json.counts.verified, 0);
    assert.equal(boardNotes1.json.parts.length, 2);
    assert.equal(boardNotes1.json.parts[0].part.id, sc1);
    assert.equal(boardNotes1.json.parts[1].part.id, sc2);

    const n1View = boardNotes1.json.notes.find((x) => x.id === n1);
    assert.ok(n1View, 'n1 returned');
    assert.equal(n1View.status, 'open');
    assert.equal(n1View.verified, false);
    assert.equal(n1View.time_anchored, true);
    assert.equal(n1View.t, 2);
    assert.equal(n1View.pin.film_s, 6, 'scene 2 starts at film_s 4 + local t 2 = 6');
    assert.equal(n1View.pin.part.id, sc2);
    assert.equal(n1View.pin.clip.asset, idB);
    assert.equal(n1View.pin.source_s, 3, 'clip B starts at source_in 1 + 2s = 3s');
    assert.deepEqual(n1View.pin.song, { asset: idSong, song_s: 12 });

    // Status filter: status=answered should be empty right now; status=open returns 2; scene=sc2 returns 1.
    const onlyAns = await boardGet(d, '/api/board/notes?project=film&status=answered');
    assert.equal(onlyAns.status, 200);
    assert.equal(onlyAns.json.notes.length, 0);
    const onlySc2 = await boardGet(d, `/api/board/notes?project=film&scene=${sc2}&status=open`);
    assert.equal(onlySc2.status, 200);
    assert.equal(onlySc2.json.notes.length, 1);
    assert.equal(onlySc2.json.notes[0].id, n1);

    // 3) Agent door cut0://notes/film respects Class P (share.private defaults false -> hides nPriv).
    const agNotes1 = await readUri(d, editTok, 'cut0://notes/film');
    assert.equal(agNotes1.status, 200, agNotes1.text);
    assert.deepEqual(agNotes1.json.notes.map((x) => x.id), [n1]);

    // Bound token on "other" project gets 404 on cut0://notes/film.
    const bound404 = await readUri(d, boundTok, 'cut0://notes/film');
    assert.equal(bound404.status, 404, bound404.text);

    // Enable share.private -> normal agent sees nPriv, D-only token STILL does NOT see nPriv.
    const spOn = await ownerPost(d, 'setting', { project: 'film', name: 'share.private', value: true });
    assert.equal(spOn.status, 201, spOn.text);
    const agNotesPriv = await readUri(d, editTok, 'cut0://notes/film');
    assert.equal(agNotesPriv.status, 200);
    assert.equal(agNotesPriv.json.notes.length, 2);
    const dOnlyNotes = await readUri(d, dOnlyTok, 'cut0://notes/film');
    assert.equal(dOnlyNotes.status, 200);
    assert.deepEqual(dOnlyNotes.json.notes.map((x) => x.id), [n1], 'D-only class cap hides Class P note');

    // 4) Open notes surface in brief, promptFor, explain, and critic!
    const briefRes = await tool(d, editTok, 'brief', { project: 'film', scene: sc2 });
    assert.equal(briefRes.status, 200, briefRes.text);
    assert.ok(Array.isArray(briefRes.json.open_notes), 'brief exposes open_notes');
    assert.deepEqual(briefRes.json.open_notes.map((x) => x.id), [n1]);
    assert.ok(briefRes.json.read_next.some((u) => u.startsWith('cut0://notes/film')), 'read_next lists cut0://notes');

    const promptText = promptFor({
      mode: 'agent',
      phase: 'plan',
      project: 'film',
      work: { scene: sc2 },
      text: 'Tighten Middle pacing.',
      openNotes: briefRes.json.open_notes,
    });
    assert.ok(promptText.includes('Open owner notes to answer'), 'promptFor includes open notes header');
    assert.ok(promptText.includes(n1), 'promptFor includes open note id');
    assert.ok(promptText.includes('film 6s'), 'promptFor includes whole-film pin time');

    const explainOpen = await boardGet(d, '/api/board/explain?project=film');
    assert.equal(explainOpen.status, 200);
    const sc2Explain = explainOpen.json.film.arc.find((p) => p.id === sc2);
    assert.ok(sc2Explain.open_notes.some((x) => x.id === n1), 'explain part lists open note');

    const criticOpen = reviewVersion(d.store, 'film', b2);
    const noteFindings = criticOpen.findings.filter((c) => c.kind === 'unanswered_owner_note');
    assert.equal(noteFindings.length, 1, 'critic flags unanswered open owner note as advisory');
    assert.equal(noteFindings[0].severity, 'advisory');
    assert.equal(noteFindings[0].note, n1);
    assert.equal(noteFindings[0].pin.film_s, 6);

    // 5) Subsequent branch declares answers_notes: [n1] -> transitions n1 to status "answered"!
    const b2v2Res = await tool(d, editTok, 'propose', {
      project: 'film',
      branches: [{
        scene: sc2,
        label: 'Middle v2 (trimmed)',
        rationale: 'Trimmed half a second before the turn to answer the owner note.',
        parent: b2,
        answers_notes: [n1],
        ranges: [{ asset: idB, in: 1, out: 4.5 }],
      }],
    });
    assert.equal(b2v2Res.status, 201, b2v2Res.text);
    const b2v2 = b2v2Res.json.records.branches[0];

    const afterAns = await boardGet(d, `/api/board/notes?project=film&scene=${sc2}`);
    assert.equal(afterAns.status, 200);
    assert.equal(afterAns.json.counts.open, 0);
    assert.equal(afterAns.json.counts.answered, 1);
    assert.equal(afterAns.json.counts.verified, 0);
    const n1Ans = afterAns.json.notes[0];
    assert.equal(n1Ans.status, 'answered');
    assert.equal(n1Ans.verified, false);
    assert.equal(n1Ans.latest_answer.id, b2v2);
    assert.equal(n1Ans.latest_answer.kind, 'branch');

    // Critic on b2v2 now has 0 unanswered_owner_note findings for sc2!
    const criticAns = reviewVersion(d.store, 'film', b2v2);
    assert.equal(criticAns.findings.filter((c) => c.kind === 'unanswered_owner_note').length, 0);

    // 6) Owner verifies n1 (note_verify), then reopens n1 (note_reopen), then a subsequent export answers it again!
    const verifyRes = await ownerPost(d, 'note_verify', { project: 'film', note: n1, version: b2v2, reason: 'Timing feels right now.' });
    assert.equal(verifyRes.status, 201, verifyRes.text);
    const afterVerify = await boardGet(d, `/api/board/notes?project=film&scene=${sc2}`);
    assert.equal(afterVerify.json.notes[0].status, 'answered');
    assert.equal(afterVerify.json.notes[0].verified, true);
    assert.equal(afterVerify.json.counts.verified, 1);

    const reopenRes = await ownerPost(d, 'note_reopen', { project: 'film', note: n1, reason: 'Still a hair late on the beat.' });
    assert.equal(reopenRes.status, 201, reopenRes.text);
    const afterReopen = await boardGet(d, `/api/board/notes?project=film&scene=${sc2}`);
    assert.equal(afterReopen.json.notes[0].status, 'open', 'note_reopen returns note to open');
    assert.equal(afterReopen.json.notes[0].verified, false);
    assert.equal(afterReopen.json.notes[0].owner_state.reason, 'Still a hair late on the beat.');

    // Explain reflects reopened status too.
    const explainReopen = await boardGet(d, '/api/board/explain?project=film');
    const sc2Reopen = explainReopen.json.film.arc.find((p) => p.id === sc2);
    assert.ok(sc2Reopen.open_notes.some((x) => x.id === n1), 'explain shows reopened note as open again');
    assert.equal(sc2Reopen.open_notes.find((x) => x.id === n1).reopened.reason, 'Still a hair late on the beat.');

    // Subsequent export with answers_notes: [n1] answers it again after the reopen!
    const exp2v3 = await tool(d, editTok, 'export_fcpxml', {
      project: 'film',
      name: 'Middle v3',
      answers_notes: [n1],
      ranges: [{ asset: idB, in: '1', out: '4' }],
    });
    assert.equal(exp2v3.status, 201, exp2v3.text);
    const x3 = exp2v3.json.id;

    const afterReAns = await boardGet(d, `/api/board/notes?project=film&scene=${sc2}`);
    assert.equal(afterReAns.json.notes[0].status, 'answered', 'newer export answers reopened note');
    assert.equal(afterReAns.json.notes[0].latest_answer.id, x3);
    assert.equal(afterReAns.json.notes[0].latest_answer.kind, 'export');
    assert.equal(afterReAns.json.notes[0].answered_by.length, 2);

    // 7) Hold privacy: holding clip B hides n1 from agents while owner still sees it.
    const holdRes = await ownerPost(d, 'hold', { project: 'film', asset: idB, hold: true });
    assert.equal(holdRes.status, 201, holdRes.text);
    const agAfterHold = await readUri(d, editTok, `cut0://notes/film/${sc2}`);
    assert.equal(agAfterHold.status, 200);
    assert.equal(agAfterHold.json.notes.length, 0, 'note pinned to held clip is hidden from agents');
    const ownerAfterHold = await boardGet(d, `/api/board/notes?project=film&scene=${sc2}`);
    assert.equal(ownerAfterHold.json.notes.length, 1, 'owner still sees note pinned to held clip');

    // 8) Agent cannot append owner-only note_status event directly.
    assert.throws(
      () => d.store.db.prepare(`INSERT INTO events (time, schema, kind, project, actor, actor_type, ref, derived_from, class, payload, prev, hash)
        VALUES ('2026-01-01T00:00:00Z', 1, 'note_status', 'film', 'editor-1', 'agent', ?, '[]', 'D', '{}', '', 'bad')`).run(n1),
      /actor may not write|only the owner/i,
      'SQLite triggers block agent note_status write',
    );

    // 9) Chain verification and rebuildViews parity!
    const vc = d.store.verifyChain();
    assert.equal(vc.ok, true, JSON.stringify(vc));
    const rb = d.store.rebuildViews();
    assert.deepEqual(rb.changed, [], `rebuildViews mismatch: ${JSON.stringify(rb)}`);
  } finally {
    await d.stop();
  }
});
