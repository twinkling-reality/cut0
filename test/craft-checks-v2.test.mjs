// The craft checks a version goes through before the owner sees it (song_mid_phrase_cut, join_level_jump,
// clipped_before_payoff, clip_used_twice parity, opt-in outside_group_face with hold filtering),
// structured song_joins[] report, canonical whole-film coordinate pinning (pin) on every finding,
// and assembleBeatFit passing the critic with 0 blocking issues.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, boardGet, ownerPost, tool, mint, request, bearer } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';

const readUri = (d, token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });

function makeLoudness(durationS, lufs) {
  const step = 0.05;
  const n = Math.ceil(durationS / step) + 1;
  return { t0: 0.4, step, values: Array.from({ length: n }, () => lufs), unit: 'LUFS momentary' };
}

test('craft checks: song_mid_phrase_cut, join_level_jump, clipped_before_payoff, clip_used_twice parity, outside_group_face, song_joins[], and whole-film pin', async () => {
  const dir = tmpDir('craft-v2');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'held.mp4', 'tone.wav']);
  const song2Path = path.join(dir, 'media', 'song2.wav');
  fs.copyFileSync(media['tone.wav'], song2Path);
  // Make song2 have a distinct content hash by appending 16 zero bytes? No, keep valid WAV or copy clip30 as audio id.
  // Actually copy tone.wav with a slight metadata tweak via appending a harmless LIST/INFO chunk or just use a distinct contentId directly!
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;
  const idC = (await contentId(media['held.mp4'])).id;
  const idSong1 = (await contentId(media['tone.wav'])).id;
  const idSong2 = 'a5555666677778888';

  const d = await startTestDaemon('craft-v2-d', { dataDir: path.join(dir, 'data') });
  try {
    d.store.createProject(DAEMON, { id: 'doc', title: 'Craft Check Film' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'doc', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 12, rate: '30', width: 1920, height: 1080, sound: true } });
    d.store.recordAsset(probe, 'doc', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 12, rate: '25', width: 1920, height: 1080, sound: true } });
    d.store.recordAsset(probe, 'doc', { id: idC, path: media['held.mp4'], type: 'video', probe: { duration: 12, rate: '30', width: 1920, height: 1080, sound: true } });
    d.store.recordAsset(probe, 'doc', { id: idSong1, path: media['tone.wav'], type: 'audio', probe: { duration: 24, sound: true } });
    d.store.recordAsset(probe, 'doc', { id: idSong2, path: song2Path, type: 'audio', probe: { duration: 24, sound: true } });

    // Create two scenes in order: sc1 plays [0, 6] s (6 s), sc2 plays after sc1 starting at whole-film film_s = 6.0!
    assert.equal((await ownerPost(d, 'scene', { project: 'doc', action: 'add', name: 'Act One' })).status, 201);
    assert.equal((await ownerPost(d, 'scene', { project: 'doc', action: 'add', name: 'Act Two' })).status, 201);
    const story0 = await boardGet(d, '/api/board/story?project=doc');
    const sc1 = story0.json.film.children[0].id;
    const sc2 = story0.json.film.children[1].id;

    // Pick a 6 s version on sc1 so sc2 starts at whole-film 6.0 s!
    const b1Res = await ownerPost(d, 'version', {
      project: 'doc', scene: sc1, label: 'Act One Cut',
      ranges: [{ asset: idC, in: 0, out: 6 }],
    });
    assert.equal(b1Res.status, 201, b1Res.text);
    const b1 = b1Res.json.ref;
    const b1AltRes = await ownerPost(d, 'version', {
      project: 'doc', scene: sc1, label: 'Act One Alt',
      ranges: [{ asset: idC, in: 0, out: 3 }],
    });
    assert.equal(b1AltRes.status, 201, b1AltRes.text);
    const b1Alt = b1AltRes.json.ref;
    assert.equal((await ownerPost(d, 'precedent', { project: 'doc', kind: 'pick', scene: sc1, branches: [b1, b1Alt], pick: b1, text: 'Pick Act One' })).status, 201);

    // Seed music structure on Song1 (phrases [0,8], [8,16], [16,24]; entry at 0; ending at 15.8..16.2)
    // and Song2 (phrases [0,8], [8,16]; entry at 0).
    const mus1 = d.store.startRun(extractorActor('music', 'music', '5'), 'doc', { asset: idSong1, params: { muted: [] } });
    d.store.observe(mus1, [
      { name: 'music.beats', about: { asset: idSong1 }, value: { bpm: 120, meter: 4, beats: Array.from({ length: 48 }, (_, i) => i * 0.5), downbeats: Array.from({ length: 12 }, (_, i) => i * 2) } },
      { name: 'music.phrase', about: { asset: idSong1, in: '0', out: '8' }, value: { n: 1, bars: 4, confidence: 0.9 } },
      { name: 'music.phrase', about: { asset: idSong1, in: '8', out: '16' }, value: { n: 2, bars: 4, confidence: 0.88 } },
      { name: 'music.entry', about: { asset: idSong1, in: '0', out: '0.5' }, value: { kind: 'intro', rank: 1, score: 0.95 } },
      { name: 'music.ending', about: { asset: idSong1, in: '15.8', out: '16.2' }, value: { kind: 'cadence', confidence: 0.85, phrase_end: true } },
      { name: 'music.section', about: { asset: idSong1, in: '0', out: '16' }, value: { n: 1 } },
    ]);
    const mus2 = d.store.startRun(extractorActor('music', 'music', '5'), 'doc', { asset: idSong2, params: { muted: [] } });
    d.store.observe(mus2, [
      { name: 'music.beats', about: { asset: idSong2 }, value: { bpm: 120, meter: 4, beats: Array.from({ length: 48 }, (_, i) => i * 0.5), downbeats: Array.from({ length: 12 }, (_, i) => i * 2) } },
      { name: 'music.phrase', about: { asset: idSong2, in: '0', out: '8' }, value: { n: 1, bars: 4, confidence: 0.9 } },
      { name: 'music.entry', about: { asset: idSong2, in: '0', out: '0.5' }, value: { kind: 'intro', rank: 1, score: 0.95 } },
      { name: 'music.section', about: { asset: idSong2, in: '0', out: '8' }, value: { n: 1 } },
    ]);

    // Seed loudness: Song1 at -18 LUFS, Song2 at -6 LUFS (+12 LU song join jump!), idA at -14 LUFS, idB at -14 LUFS.
    const lRun1 = d.store.startRun(extractorActor('loudness', 'ebur128', '1'), 'doc', { asset: idSong1 });
    d.store.observe(lRun1, [{ name: 'loudness.momentary', about: { asset: idSong1 }, value: makeLoudness(24, -18) }]);
    const lRun2 = d.store.startRun(extractorActor('loudness', 'ebur128', '1'), 'doc', { asset: idSong2 });
    d.store.observe(lRun2, [{ name: 'loudness.momentary', about: { asset: idSong2 }, value: makeLoudness(24, -6) }]);

    // Seed a verified payoff on idA [6.2, 7.6]: cutting idA at 6.5 s clips 1.1 s before payoff completes!
    assert.equal((await ownerPost(d, 'range_fact', {
      project: 'doc', asset: idA, from_s: 6.2, to_s: 7.6, kind: 'payoff', label: 'jump splash landing',
    })).status, 201);

    // Seed vision.faces: recurring group member (person-1: [1,0,0,0]) in idA and idC;
    // outlier person (person-2: [0,1,0,0]) ONLY in idB at t = 2.0 s!
    const fRunA = d.store.startRun(extractorActor('faces', 'faces', '1'), 'doc', { asset: idA });
    d.store.observe(fRunA, [{ name: 'vision.faces', about: { asset: idA }, value: { frames: [{ t: 2, faces: [{ box: [0.1, 0.1, 0.2, 0.2], print: [1, 0, 0, 0] }] }] } }]);
    const fRunC = d.store.startRun(extractorActor('faces', 'faces', '1'), 'doc', { asset: idC });
    d.store.observe(fRunC, [{ name: 'vision.faces', about: { asset: idC }, value: { frames: [{ t: 2, faces: [{ box: [0.1, 0.1, 0.2, 0.2], print: [0.99, 0.01, 0, 0] }] }] } }]);
    const fRunB = d.store.startRun(extractorActor('faces', 'faces', '1'), 'doc', { asset: idB });
    d.store.observe(fRunB, [{ name: 'vision.faces', about: { asset: idB }, value: { frames: [{ t: 2, faces: [{ box: [0.2, 0.2, 0.2, 0.2], print: [0, 1, 0, 0] }] }] } }]);

    const tok = await mint(d, 'editor-v2', ['read', 'propose', 'export']);

    // Build an export with:
    //   - idA [2.5, 6.5] (clips before 6.2..7.6 payoff!)
    //   - idB [1, 4] (contains outlier person-2 at t = 2.0!)
    //   - idA [2.5, 4.5] (duplicate footage -> clip_used_twice!)
    //   - Song1 [3, 6] (enters mid-phrase at 3.0 AND exits mid-phrase at 6.0!)
    //   - Song2 [0, 3] at film 3..6 (song join with +12 LU level jump from -18 to -6 LUFS!)
    const expRes = await tool(d, tok, 'export_fcpxml', {
      project: 'doc',
      name: 'flawed-v2',
      cut_list: {
        spine: [
          { asset: idA, in: 2.5, out: 6.5 },
          { asset: idB, in: 1, out: 4 },
          { asset: idA, in: 2.5, out: 4.5 },
        ],
        connected: [
          { lane: -1, at_s: 0, asset: idSong1, in: 3, out: 6, role: 'music' },
          { lane: -1, at_s: 3.5, asset: idSong2, in: 0, out: 3, role: 'music' },
        ],
      },
    });
    assert.equal(expRes.status, 201, expRes.text);
    const expId = expRes.json.id;

    // 0. With ZERO standing owner checks, measurements exist neutrally without failing anything!
    const contNeutral = await boardGet(d, `/api/board/continuity?project=doc&version=${expId}`);
    assert.equal(contNeutral.status, 200, contNeutral.text);
    assert.equal(contNeutral.json.findings.length, 0, 'no hardcoded findings before owner sets checks');
    assert.ok((contNeutral.json.measurements?.length ?? 0) >= 5, 'measurements are reported neutrally');

    // Now the owner records a standing precedent and enables standing checks for this film.
    const rulePrec = (await ownerPost(d, 'precedent', { project: 'doc', kind: 'rule', scope: 'rule', text: 'Enforce continuity craft checks for this film.' })).json.ref;
    for (const chk of [
      { project: 'doc', precedent: rulePrec, measure: 'footage.repeat', min_overlap_s: 0.2 },
      { project: 'doc', precedent: rulePrec, measure: 'music.phrase_cut', max_margin_s: 0.5 },
      { project: 'doc', precedent: rulePrec, measure: 'sound.level_jump', max_db: 6 },
      { project: 'doc', precedent: rulePrec, measure: 'payoff.clipped', enabled: true },
      { project: 'doc', precedent: rulePrec, measure: 'face.outside_group', enabled: true },
    ]) {
      const cr = await ownerPost(d, 'check', chk);
      assert.equal(cr.status, 201, cr.text);
    }

    // 1. With vision.faces OFF (default), outside_group_face MUST be 0, while all other standing checks fire!
    const contOff = await boardGet(d, `/api/board/continuity?project=doc&version=${expId}`);
    assert.equal(contOff.status, 200, contOff.text);
    assert.equal(contOff.json.counts.outside_group_face, 0, 'outside_group_face must not run when vision.faces is off');
    assert.ok(contOff.json.counts.song_mid_phrase_cut >= 2, `expected mid-phrase entry + exit, got ${JSON.stringify(contOff.json.song_mid_phrase_cut)}`);
    assert.ok(contOff.json.counts.join_level_jump >= 1, `expected song join_level_jump, got ${JSON.stringify(contOff.json.join_level_jump)}`);
    assert.equal(contOff.json.counts.clipped_before_payoff, 1, JSON.stringify(contOff.json.clipped_before_payoff));
    assert.equal(contOff.json.counts.duplicate_footage, contOff.json.counts.clip_used_twice);
    assert.ok(contOff.json.counts.clip_used_twice >= 1);
    assert.ok(contOff.json.findings.some((f) => f.check === 'duplicate_footage' && f.alias === 'clip_used_twice'));

    // Structured song_joins[] report covers entry, change (live video audio bridges the 0.5 s gap -> ambient_sfx), and exit.
    assert.equal(contOff.json.song_joins.length, 3, JSON.stringify(contOff.json.song_joins));
    assert.equal(contOff.json.song_joins[0].kind, 'entry');
    assert.equal(contOff.json.song_joins[1].kind, 'change');
    assert.equal(contOff.json.song_joins[1].outgoing.asset, idSong1);
    assert.equal(contOff.json.song_joins[1].outgoing.phrase.position, 'mid');
    assert.equal(contOff.json.song_joins[1].bridge.kind, 'ambient_sfx');
    assert.equal(contOff.json.song_joins[1].incoming.asset, idSong2);
    assert.equal(contOff.json.song_joins[1].incoming.entry_kind, 'intro');
    assert.equal(contOff.json.song_joins[2].kind, 'exit');

    // EVERY continuity finding MUST carry canonical pin { film_s, part, clip, source_s, song }.
    assert.ok(contOff.json.findings.length >= 5);
    for (const f of contOff.json.findings) {
      assert.ok(f.pin && typeof f.pin.film_s === 'number', `missing pin on ${f.check}: ${JSON.stringify(f)}`);
      assert.ok('part' in f.pin && 'clip' in f.pin && 'source_s' in f.pin && 'song' in f.pin);
    }

    // 2. Enable vision.faces = true -> outside_group_face now flags unnamed person-2!
    assert.equal((await ownerPost(d, 'setting', { project: 'doc', name: 'vision.faces', value: true })).status, 201);
    const critOn = await boardGet(d, `/api/board/critic?project=doc&version=${expId}`);
    assert.equal(critOn.status, 200, critOn.text);
    assert.equal(critOn.json.verdict, 'hold');
    const blockingKinds = new Set(critOn.json.findings.filter((f) => f.severity === 'blocking').map((f) => f.kind));
    for (const reqKind of ['song_mid_phrase_cut', 'join_level_jump', 'clipped_before_payoff', 'duplicate_footage', 'outside_group_face']) {
      assert.ok(blockingKinds.has(reqKind), `expected blocking kind ${reqKind}, got ${[...blockingKinds].join(', ')}`);
    }
    assert.equal(critOn.json.song_joins.length, 3);
    for (const f of critOn.json.findings) {
      assert.ok(f.pin && typeof f.pin.film_s === 'number', `critic finding missing pin: ${JSON.stringify(f)}`);
    }

    // 3. Partial hold on idB [1.5, 2.5] hides outlier face from agent critic/continuity!
    assert.equal((await ownerPost(d, 'hold', { project: 'doc', asset: idB, hold: [[1.5, 2.5]] })).status, 201);
    const agCrit = await readUri(d, tok, `cut0://critic/doc/${expId}`);
    assert.equal(agCrit.status, 200, agCrit.text);
    assert.ok(!agCrit.json.findings.some((f) => f.kind === 'outside_group_face'), 'held outlier face must not leak to agent');

    // 4. Whole-film coordinate pinning on scene 2 version: sc2 starts at film_s = 6.0 s,
    // so a clipped_before_payoff finding at local t = 4.0 s pins to whole-film film_s = 10.0 s!
    const b2Res = await ownerPost(d, 'version', {
      project: 'doc', scene: sc2, label: 'Act Two Clipped',
      ranges: [{ asset: idA, in: 2.5, out: 6.5 }],
    });
    assert.equal(b2Res.status, 201, b2Res.text);
    const b2 = b2Res.json.ref;
    const sc2Crit = await boardGet(d, `/api/board/critic?project=doc&version=${b2}`);
    assert.equal(sc2Crit.status, 200, sc2Crit.text);
    const payFinding = sc2Crit.json.findings.find((f) => f.kind === 'clipped_before_payoff');
    assert.ok(payFinding, `expected clipped_before_payoff on ${b2}`);
    assert.equal(payFinding.pin.part.id, sc2);
    assert.equal(payFinding.pin.part.name, 'Act Two');
    assert.equal(payFinding.pin.film_s, 10, `expected whole-film film_s 6 + 4 = 10, got ${payFinding.pin.film_s}`);
    assert.equal(payFinding.pin.clip.asset, idA);
    assert.equal(payFinding.pin.source_s, 6.5);
  } finally {
    await d.stop();
  }
});

test('assembleBeatFit respects music.phrase, music.entry, music.ending, and payoff/dead_range facts, and passes the critic with 0 blocking issues', async () => {
  const dir = tmpDir('assemble-v2');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'held.mp4', 'tone.wav']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;
  const idC = (await contentId(media['held.mp4'])).id;
  const idSong = (await contentId(media['tone.wav'])).id;

  const d = await startTestDaemon('asm-v2-d', { dataDir: path.join(dir, 'data') });
  try {
    d.store.createProject(DAEMON, { id: 'clean', title: 'Clean Phrased Cut' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'clean', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 12, rate: '30', width: 1920, height: 1080, sound: true } });
    d.store.recordAsset(probe, 'clean', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 12, rate: '25', width: 1920, height: 1080, sound: true } });
    d.store.recordAsset(probe, 'clean', { id: idC, path: media['held.mp4'], type: 'video', probe: { duration: 12, rate: '30', width: 1920, height: 1080, sound: true } });
    d.store.recordAsset(probe, 'clean', { id: idSong, path: media['tone.wav'], type: 'audio', probe: { duration: 16, sound: true } });

    // Song with explicit 4-bar phrases [0,8] and [8,16], clean entry at 0, natural ending at 15.8..16.0, drop at 8.0.
    const musRun = d.store.startRun(extractorActor('music', 'music', '5'), 'clean', { asset: idSong, params: { muted: [] } });
    d.store.observe(musRun, [
      { name: 'music.beats', about: { asset: idSong }, value: { bpm: 120, meter: 4, beats: Array.from({ length: 33 }, (_, i) => i * 0.5), downbeats: Array.from({ length: 9 }, (_, i) => i * 2) } },
      { name: 'music.phrase', about: { asset: idSong, in: '0', out: '8' }, value: { n: 1, bars: 4, confidence: 0.92 } },
      { name: 'music.phrase', about: { asset: idSong, in: '8', out: '16' }, value: { n: 2, bars: 4, confidence: 0.90 } },
      { name: 'music.entry', about: { asset: idSong, in: '0', out: '0.5' }, value: { kind: 'intro', rank: 1, score: 0.96 } },
      { name: 'music.ending', about: { asset: idSong, in: '15.8', out: '16' }, value: { kind: 'resolution', confidence: 0.92, phrase_end: true } },
      { name: 'music.mark', about: { asset: idSong, in: '8', out: '8.2' }, value: { kind: 'drop', strength: 0.95 } },
    ]);

    // Segments across 3 video clips, dead_range on idA [0, 3] and payoff on idA [8.0, 9.2].
    const segRun = d.store.startRun(extractorActor('segment', 'segment', '1'), 'clean', {});
    d.store.observe(segRun, [
      { name: 'segment.moment', about: { asset: idA, in: '0', out: '3' }, value: { motion: 9, loudness: -12, speech: 0 } },
      { name: 'segment.moment', about: { asset: idA, in: '6', out: '9' }, value: { motion: 6, loudness: -13, speech: 0 } },
      { name: 'segment.moment', about: { asset: idB, in: '1', out: '5' }, value: { motion: 7, loudness: -14, speech: 0 } },
      { name: 'segment.moment', about: { asset: idB, in: '6', out: '10' }, value: { motion: 6.5, loudness: -14, speech: 0 } },
      { name: 'segment.moment', about: { asset: idC, in: '1', out: '5' }, value: { motion: 8, loudness: -13, speech: 0 } },
      { name: 'segment.moment', about: { asset: idC, in: '6', out: '10' }, value: { motion: 7.5, loudness: -13, speech: 0 } },
    ]);
    assert.equal((await ownerPost(d, 'range_fact', { project: 'clean', asset: idA, from_s: 0, to_s: 3, kind: 'dead_range', label: 'floor pan' })).status, 201);
    assert.equal((await ownerPost(d, 'range_fact', { project: 'clean', asset: idA, from_s: 8.0, to_s: 9.2, kind: 'payoff', label: 'peak action' })).status, 201);

    // Assemble WITHOUT specifying start_s / end_s -> automatically picks clean entry (0) and natural ending (16)!
    const asmRes = await boardGet(d, `/api/board/assemble?project=clean&song=${idSong}&target_shot_s=4`);
    assert.equal(asmRes.status, 200, asmRes.text);
    assert.equal(asmRes.json.song.start_s, 0);
    assert.equal(asmRes.json.song.end_s, 16);
    assert.equal(asmRes.json.song.chosen_entry.kind, 'intro');
    assert.equal(asmRes.json.song.chosen_ending.kind, 'resolution');

    // Export the generated cut_list and run the UPGRADED critic -> MUST pass with 0 blocking issues!
    const tok = await mint(d, 'asm-editor', ['read', 'export']);
    const exp = await tool(d, tok, 'export_fcpxml', {
      project: 'clean',
      name: 'phrased-rough-cut',
      cut_list: asmRes.json.cut_list,
    });
    assert.equal(exp.status, 201, exp.text);

    const crit = await boardGet(d, `/api/board/critic?project=clean&version=${exp.json.id}`);
    assert.equal(crit.status, 200, crit.text);
    assert.equal(crit.json.verdict, 'pass', `expected pass, got ${JSON.stringify(crit.json.findings)}`);
    assert.equal(crit.json.blocking, 0, JSON.stringify(crit.json.findings));
    assert.ok(crit.json.song_joins.length >= 2);
  } finally {
    await d.stop();
  }
});
