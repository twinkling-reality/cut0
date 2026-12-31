// Facts about a range of a clip, kept in one place.
// Covers open-vocabulary range facts, backward compatibility with platform facts in propose.facts,
// peer/critic/owner verification and anti-self-confirm/owner-protection rules, unified query API
// (/api/board/facts, cut0://facts/<project>, cut0://fact/rf<n>, MCP find) across both stored facts
// and measured observations (moments, music marks/phrases/entries/endings, speech, sound.windows
// merged events, opt-in vision.faces, lyric_line slots), holds + Class P + D-only cap + bound-token
// 404 isolation, cross-project persistence on shared assets, intelligence loops (rankMoments,
// assembleBeatFit, brief, explain clip detail), verifyChain(), and rebuildViews() parity.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, boardGet, ownerPost, tool, mint, request, bearer } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';

const readUri = (d, token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });

test('Unified Range Fact Memory: open-vocabulary writes, peer/owner verification, unified query, isolation, and cross-project persistence', async () => {
  const dir = tmpDir('range-facts-main');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'tone.wav']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;
  const idSong = (await contentId(media['tone.wav'])).id;

  const d = await startTestDaemon('rf-d', { dataDir: path.join(dir, 'data') });
  try {
    d.store.createProject(DAEMON, { id: 'film1', title: 'Primary Film' });
    d.store.createProject(DAEMON, { id: 'film2', title: 'Follow-Up Film' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'film1', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 12, rate: '30', width: 1920, height: 1080, sound: true } });
    d.store.recordAsset(probe, 'film1', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 10, rate: '25', width: 1920, height: 1080, sound: true } });
    d.store.recordAsset(probe, 'film1', { id: idSong, path: media['tone.wav'], type: 'audio', probe: { duration: 16, sound: true } });
    // Shared content-addressed asset idA also exists in film2.
    d.store.recordAsset(probe, 'film2', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 12, rate: '30', width: 1920, height: 1080, sound: true } });

    const lane1 = await mint(d, 'editor-a', ['read', 'propose']);
    const lane2 = await mint(d, 'critic-b', ['read', 'propose']);
    d.store.joinRole({ role: 'critic', lane: 'critic-b', source: 'mint', title: 'Fact checker', project: 'film1' });
    const boundFilm2 = d.store.mintToken(DAEMON, { lane: 'runner-film2', scopes: ['read', 'propose'], budget: { project: 'film2' } }).token;
    const dOnlyTok = d.store.mintToken(DAEMON, { lane: 'd-only', scopes: ['read'], classes: ['D'] }).token;

    // 1. Open-vocabulary range facts AND platform facts both work inside propose.facts.
    const prop1 = await tool(d, lane1, 'propose', {
      project: 'film1',
      facts: [
        { asset: idA, from_s: 2, to_s: 5, kind: 'talking_to_camera', label: 'direct glance', value: { framing: 'close' }, confidence: 0.9, note: 'Strong eye contact' },
        { asset: idA, from_s: 8, to_s: 11, kind: 'payoff', label: 'jump splash', confidence: 0.95, note: 'Main visual landing' },
        { platform: 'youtube', text: 'Shorts run up to 180 seconds', source: { title: 'YouTube Help' }, as_of: '2026-01-01' },
      ],
    });
    assert.equal(prop1.status, 201, prop1.text);
    assert.equal(prop1.json.records.facts.length, 3);
    const [rf1, rf2, platF] = prop1.json.records.facts;
    assert.match(rf1, /^rf\d+$/);
    assert.match(rf2, /^rf\d+$/);
    assert.match(platF, /^f\d+$/);

    // Verify canonical cut0://range/<asset>/<in>-<out> subject and initial unverified agent state.
    const rf1Read = await readUri(d, lane1, `cut0://fact/${rf1}`);
    assert.equal(rf1Read.status, 200, rf1Read.text);
    assert.equal(rf1Read.json.fact.source, 'agent');
    assert.equal(rf1Read.json.fact.checked, 'unverified');
    assert.ok(rf1Read.json.fact.subject.startsWith(`cut0://range/${idA}/`));
    assert.equal(rf1Read.json.fact.kind, 'talking_to_camera');

    // Platform fact remains readable at cut0://fact/f<n>.
    const platRead = await readUri(d, lane1, `cut0://fact/${platF}`);
    assert.equal(platRead.status, 200, platRead.text);
    assert.equal(platRead.json.fact.platform, 'youtube');

    // 2. Anti-spoofing and anti-self-confirm rules.
    const spoofSource = await tool(d, lane1, 'propose', {
      project: 'film1',
      range_facts: [{ asset: idA, from_s: 1, to_s: 2, kind: 'payoff', source: 'owner' }],
    });
    assert.equal(spoofSource.status, 403, spoofSource.text);

    const selfConfirm = await tool(d, lane1, 'propose', {
      project: 'film1',
      fact_checks: [{ fact: rf1, checked: 'confirmed', note: 'Trust me' }],
    });
    assert.equal(selfConfirm.status, 403, selfConfirm.text);

    // 3. Peer/critic lane confirms rf2 and disputes rf1.
    const peerCheck = await tool(d, lane2, 'propose', {
      project: 'film1',
      fact_checks: [
        { fact: rf2, checked: 'confirmed', note: 'Verified splash peak on frame check' },
        { fact: rf1, action: 'dispute', note: 'Subject looks off-axis' },
      ],
    });
    assert.equal(peerCheck.status, 201, peerCheck.text);
    const rf2After = await readUri(d, lane1, `cut0://fact/${rf2}`);
    assert.equal(rf2After.json.fact.checked, 'confirmed');
    assert.equal(rf2After.json.fact.checked_by, 'critic-b');
    const rf1After = await readUri(d, lane1, `cut0://fact/${rf1}`);
    assert.equal(rf1After.json.fact.checked, 'rejected');

    // 4. Owner writes a dead_range fact via op: "fact" (auto-dispatched to range fact) and verifies rf1 back to confirmed.
    const ownDead = await ownerPost(d, 'fact', {
      project: 'film1',
      asset: idA,
      from_s: 0,
      to_s: 2,
      kind: 'dead_range',
      label: 'lens cap fumble',
      note: 'Cut this setup fumbling',
    });
    assert.equal(ownDead.status, 201, ownDead.text);
    const rfDead = ownDead.json.ref;
    assert.match(rfDead, /^rf\d+$/);

    // Owner records a Class P private range fact and confirms rf1.
    const ownPriv = await ownerPost(d, 'range_fact', {
      project: 'film1',
      asset: idB,
      from_s: 1,
      to_s: 4,
      kind: 'private_note',
      label: 'off-camera personal remark',
      class: 'P',
    });
    assert.equal(ownPriv.status, 201, ownPriv.text);
    const rfPriv = ownPriv.json.ref;

    const ownCheck = await ownerPost(d, 'range_fact_check', {
      project: 'film1',
      fact: rf1,
      checked: 'confirmed',
      note: 'Actually looks great in context',
    });
    assert.equal(ownCheck.status, 201, ownCheck.text);

    // Lanes cannot supersede or modify an owner-authored or owner-verified fact (422).
    const touchOwner = await tool(d, lane2, 'propose', {
      project: 'film1',
      fact_checks: [{ fact: rfDead, checked: 'rejected' }],
    });
    assert.equal(touchOwner.status, 422, touchOwner.text);
    const touchOwnerChecked = await tool(d, lane2, 'propose', {
      project: 'film1',
      fact_checks: [{ fact: rf1, checked: 'rejected' }],
    });
    assert.equal(touchOwnerChecked.status, 422, touchOwnerChecked.text);

    // 5. Seed measured observations across all unified types: segment.moment, music.mark, music.phrase,
    // music.entry, music.ending, speech.text (Class P), sound.windows, and opt-in vision.faces.
    const segRun = d.store.startRun(extractorActor('segment', 'segment', '1'), 'film1', { asset: idA });
    d.store.observe(segRun, [
      { name: 'segment.moment', about: { asset: idA, in: '3', out: '6' }, value: { why: ['high motion', 'laughter'], motion: 6, loudness: -14, speech: 0.1 } },
    ]);
    const musRun = d.store.startRun(extractorActor('music', 'music', '1'), 'film1', { asset: idSong });
    d.store.observe(musRun, [
      { name: 'music.mark', about: { asset: idSong, in: '4', out: '4' }, value: { kind: 'drop', confidence: 0.92 } },
      { name: 'music.phrase', about: { asset: idSong, in: '0', out: '8' }, value: { n: 1, bars: 4, confidence: 0.88 } },
      { name: 'music.entry', about: { asset: idSong, in: '0', out: '0' }, value: { kind: 'intro', rank: 1, confidence: 0.9 } },
      { name: 'music.ending', about: { asset: idSong, in: '14', out: '16' }, value: { kind: 'decay', confidence: 0.85 } },
    ]);
    const sndRun = d.store.startRun(extractorActor('sound', 'sound', '1'), 'film1', { asset: idA });
    d.store.observe(sndRun, [
      {
        name: 'sound.windows',
        about: { asset: idA },
        value: {
          windows: [
            { t: 2, d: 1, speech: 0.1, top: [['wind', 0.72], ['ocean_waves', 0.5]] },
            { t: 3, d: 1, speech: 0.1, top: [['wind', 0.81], ['applause', 0.6]] },
            { t: 4.2, d: 1, speech: 0.1, top: [['wind', 0.65]] },
          ],
        },
      },
    ]);
    const spRun = d.store.startRun(extractorActor('speech', 'speech', '1'), 'film1', { asset: idB });
    d.store.observe(spRun, [
      {
        name: 'speech.text',
        class: 'P',
        about: { asset: idB, in: '5', out: '8' },
        value: { text: 'Watch the harbor lights turn on', speaker: 'speaker-1', words: [[5.0, 5.4, 'Watch'], [5.5, 5.7, 'the'], [5.8, 6.4, 'harbor']] },
      },
    ]);
    const faceRun = d.store.startRun(extractorActor('faces', 'faces', '1'), 'film1', { asset: idA });
    d.store.observe(faceRun, [
      { name: 'vision.faces', about: { asset: idA }, value: { frames: [{ t: 3.0, faces: [{ box: [0.1, 0.1, 0.2, 0.2], print: [1, 0, 0, 0] }] }, { t: 4.0, faces: [{ box: [0.1, 0.1, 0.2, 0.2], print: [0.99, 0.01, 0, 0] }] }] } },
    ]);

    // Owner board unified query sees stored + measured (speech + Class P + sound_event merged [2, 5.2], etc.),
    // and vision.faces stays OFF until setting vision.faces = true.
    const boardAll = await boardGet(d, '/api/board/facts?project=film1');
    assert.equal(boardAll.status, 200, boardAll.text);
    const kindsBoard = new Set(boardAll.json.facts.map((f) => f.kind));
    for (const k of ['talking_to_camera', 'payoff', 'dead_range', 'private_note', 'moment', 'music_mark', 'music_phrase', 'music_entry', 'music_ending', 'sound_event', 'speech']) {
      assert.ok(kindsBoard.has(k), `missing kind ${k} in ${[...kindsBoard].join(', ')}`);
    }
    assert.ok(!kindsBoard.has('face_appearance'), 'face_appearance must stay off until vision.faces=true');
    const windEv = boardAll.json.facts.find((f) => f.kind === 'sound_event' && f.label === 'wind');
    assert.ok(windEv, 'merged wind sound_event expected');
    assert.equal(windEv.from_s, 2);
    assert.equal(windEv.to_s, 5.2);
    assert.equal(windEv.value.windows, 3);

    // Enable vision.faces = true -> face_appearance now appears.
    assert.equal((await ownerPost(d, 'setting', { project: 'film1', name: 'vision.faces', value: true })).status, 201);
    const boardFaces = await boardGet(d, '/api/board/facts?project=film1&kind=face_appearance');
    assert.equal(boardFaces.status, 200, boardFaces.text);
    assert.ok(boardFaces.json.facts.length >= 1);
    assert.equal(boardFaces.json.facts[0].label, 'person-1');

    // 6. Agent privacy enforcement: Class P private_note and speech.text withheld by default; D-only cap hides P even when shared.
    const agDefault = await readUri(d, lane1, 'cut0://facts/film1');
    assert.equal(agDefault.status, 200, agDefault.text);
    assert.ok(!agDefault.json.facts.some((f) => f.kind === 'private_note'), 'Class P private_note must be withheld when share.private=false');
    assert.ok(!agDefault.json.facts.some((f) => f.kind === 'speech'), 'speech must be withheld when share.speech=false');

    // Turn on share.speech and share.private -> normal lane sees both, D-only capped token STILL sees neither.
    assert.equal((await ownerPost(d, 'setting', { project: 'film1', name: 'share.speech', value: true })).status, 201);
    assert.equal((await ownerPost(d, 'setting', { project: 'film1', name: 'share.private', value: true })).status, 201);

    const agShared = await readUri(d, lane1, 'cut0://facts/film1');
    assert.ok(agShared.json.facts.some((f) => f.kind === 'private_note'));
    assert.ok(agShared.json.facts.some((f) => f.kind === 'speech' && f.value.text.includes('harbor lights')));

    const capRes = await readUri(d, dOnlyTok, 'cut0://facts/film1');
    assert.equal(capRes.status, 200, capRes.text);
    assert.ok(!capRes.json.facts.some((f) => f.class === 'P'), 'D-only cap must block Class P range facts and speech');

    // 7. Hold enforcement: partial hold on idA [7.5, 11.5] hides rf2 (8..11) from agents, keeps rfDead (0..2) visible.
    assert.equal((await ownerPost(d, 'hold', { project: 'film1', asset: idA, hold: [[7.5, 11.5]] })).status, 201);
    const agHeld = await readUri(d, lane1, `cut0://facts/film1?asset=${idA}`);
    assert.ok(!agHeld.json.facts.some((f) => f.id === rf2), 'held range fact must not appear to agents');
    assert.ok(agHeld.json.facts.some((f) => f.id === rfDead), 'unheld range fact remains visible');
    const heldDirect = await readUri(d, lane1, `cut0://fact/${rf2}`);
    assert.equal(heldDirect.status, 403, heldDirect.text);

    // Release hold so cross-project persistence can be checked cleanly.
    assert.equal((await ownerPost(d, 'release', { project: 'film1', asset: idA })).status, 201);

    // 8. Cross-project persistence + bound-token 404 isolation.
    // film2 shares asset idA, so verified Class D facts on idA (rf2 payoff, rfDead dead_range, rf1 talking_to_camera)
    // persist into film2! Meanwhile boundFilm2 gets 404 on cut0://facts/film1 and cut0://fact/<rf2>, and never sees origin_project.
    const f2Facts = await readUri(d, boundFilm2, 'cut0://facts/film2');
    assert.equal(f2Facts.status, 200, f2Facts.text);
    const inheritedPayoff = f2Facts.json.facts.find((f) => f.id === rf2);
    assert.ok(inheritedPayoff, 'verified Class D fact on shared asset must persist into film2');
    assert.equal(inheritedPayoff.inherited, true);
    assert.equal(inheritedPayoff.origin_project, undefined, 'bound token must never see origin_project name');

    const boundCross = await readUri(d, boundFilm2, 'cut0://facts/film1');
    assert.equal(boundCross.status, 404, boundCross.text);
    const boundDirect = await readUri(d, boundFilm2, `cut0://fact/${rf2}`);
    assert.equal(boundDirect.status, 404, boundDirect.text);

    // 9. MCP find integration (type: "fact" and free-text FTS search) + brief verified_facts.
    const findFact = await tool(d, lane1, 'find', { project: 'film1', type: 'fact', kind: 'sound_event', label: 'wind' });
    assert.equal(findFact.status, 200, findFact.text);
    assert.equal(findFact.json.items.length, 1);
    assert.equal(findFact.json.items[0].label, 'wind');

    const findFts = await tool(d, lane1, 'find', { project: 'film1', text: 'splash' });
    assert.equal(findFts.status, 200, findFts.text);
    assert.ok(findFts.json.records.some((x) => x.id === rf2 && x.type === 'range_fact'));

    const briefRes = await tool(d, lane1, 'brief', { project: 'film1' });
    assert.equal(briefRes.status, 200, briefRes.text);
    assert.ok(Array.isArray(briefRes.json.verified_facts));
    assert.ok(briefRes.json.verified_facts.some((f) => f.id === rf2 && f.kind === 'payoff'));
    assert.ok(briefRes.json.verified_facts.some((f) => f.id === rfDead && f.kind === 'dead_range'));
    assert.ok(briefRes.json.read_next.includes('cut0://facts/film1'));

    // 10. Hash chain and rebuildViews() parity.
    assert.equal(d.store.verifyChain().ok, true);
    const rebuilt = d.store.rebuildViews();
    assert.deepEqual(rebuilt.changed, []);
  } finally {
    await d.stop();
  }
});

test('Intelligence loops: rankMoments and assembleBeatFit avoid dead_range and include verified payoff facts', async () => {
  const dir = tmpDir('range-facts-loops');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'tone.wav']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;
  const idSong = (await contentId(media['tone.wav'])).id;

  const d = await startTestDaemon('rf-loops', { dataDir: path.join(dir, 'data') });
  try {
    d.store.createProject(DAEMON, { id: 'loop', title: 'Loop Test' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'loop', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 12, rate: '30', width: 1920, height: 1080, sound: true } });
    d.store.recordAsset(probe, 'loop', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 12, rate: '25', width: 1920, height: 1080, sound: true } });
    d.store.recordAsset(probe, 'loop', { id: idSong, path: media['tone.wav'], type: 'audio', probe: { duration: 10, sound: true } });

    const segRunA = d.store.startRun(extractorActor('segment', 'segment', '1'), 'loop', { asset: idA });
    d.store.observe(segRunA, [
      { name: 'segment.moment', about: { asset: idA, in: '0', out: '4' }, value: { why: ['high motion'], motion: 9, loudness: -12, speech: 0 } },
      { name: 'segment.moment', about: { asset: idA, in: '5', out: '8' }, value: { why: ['motion'], motion: 4, loudness: -18, speech: 0 } },
    ]);
    const segRunB = d.store.startRun(extractorActor('segment', 'segment', '1'), 'loop', { asset: idB });
    d.store.observe(segRunB, [
      { name: 'segment.moment', about: { asset: idB, in: '1', out: '6' }, value: { why: ['motion'], motion: 5, loudness: -16, speech: 0 } },
    ]);
    const musRun = d.store.startRun(extractorActor('music', 'music', '1'), 'loop', { asset: idSong });
    d.store.observe(musRun, [
      { name: 'music.beats', about: { asset: idSong }, value: { bpm: 120, meter: '4/4', beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8], downbeats: [0, 2, 4, 6, 8] } },
      { name: 'music.mark', about: { asset: idSong, in: '4', out: '4' }, value: { kind: 'drop', confidence: 0.95 } },
    ]);

    // Mark [0, 4] on idA as verified dead_range, and [7.8, 8.8] on idA as verified payoff (just past the 5..8 segment!).
    assert.equal((await ownerPost(d, 'range_fact', { project: 'loop', asset: idA, from_s: 0, to_s: 4, kind: 'dead_range', label: 'shaky camera floor' })).status, 201);
    assert.equal((await ownerPost(d, 'range_fact', { project: 'loop', asset: idA, from_s: 7.8, to_s: 8.8, kind: 'payoff', label: 'landing cheer' })).status, 201);

    // 1. rankMoments must completely skip [0, 4] on idA, and extend [5, 8] to include payoff completion >= 8.8!
    const momRes = await boardGet(d, '/api/board/moments?project=loop');
    assert.equal(momRes.status, 200, momRes.text);
    const aMoments = momRes.json.moments.filter((m) => m.asset === idA);
    assert.ok(aMoments.length >= 1, 'idA should still yield clean moment');
    for (const m of aMoments) {
      assert.ok(m.in_s >= 4 - 1e-4, `moment ${m.in_s}-${m.out_s} must avoid dead_range 0..4`);
    }
    const payoffMom = aMoments.find((m) => m.out_s >= 8.8 - 1e-4);
    assert.ok(payoffMom, `expected moment extended past payoff 8.8 s, got ${JSON.stringify(aMoments)}`);
    assert.ok(payoffMom.why.some((w) => w.includes('payoff')), `expected payoff boost in why: ${JSON.stringify(payoffMom.why)}`);

    // 2. assembleBeatFit must NEVER place a clip from idA overlapping dead_range [0, 4],
    // and must NEVER clip idA right before the 7.8..8.8 payoff completes!
    const asmRes = await boardGet(d, `/api/board/assemble?project=loop&song=${idSong}&target_shot_s=4&start_s=0&end_s=8`);
    assert.equal(asmRes.status, 200, asmRes.text);
    const aShots = asmRes.json.shots.filter((s) => s.asset === idA);
    assert.ok(aShots.length >= 1, 'expected idA in assembled shots');
    for (const s of aShots) {
      assert.ok(s.in_s >= 4 - 1e-4, `assembled shot ${s.in_s}-${s.out_s} overlapped dead_range 0..4`);
      const clippedBeforePayoff = 7.8 <= s.out_s + 2.5 && 8.8 > s.out_s + 0.08 && 8.8 <= s.out_s + 4.0;
      assert.equal(clippedBeforePayoff, false, `assembled shot ${s.in_s}-${s.out_s} clipped before payoff 7.8..8.8`);
    }
  } finally {
    await d.stop();
  }
});
