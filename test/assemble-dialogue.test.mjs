import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, request, boardGet, ownerPost, bearer, mint, tool } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { readFcpxml } from '../src/fcpxml.mjs';

const readUri = (d, token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });

test('Assemble applies speech-pause cutting, J/L-cut split edits, and music ducking that round-trip through FCPXML and pass critic', async () => {
  const dir = tmpDir('assemble-dialogue');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'clip2398.mov', 'tone.wav']);
  const idTalkA = (await contentId(media['clip30.mp4'])).id;
  const idBroll = (await contentId(media['clip25.mov'])).id;
  const idTalkB = (await contentId(media['clip2398.mov'])).id;
  const idSong = (await contentId(media['tone.wav'])).id;

  const d = await startTestDaemon('assemble-dlg-d');
  try {
    d.store.createProject(DAEMON, { id: 'doc', title: 'Dialogue Doc' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const musicEnv = extractorActor('music', 'cut0-music', '1');
    const segEnv = extractorActor('segment', 'cut0-seg', '1');
    const speechEnv = extractorActor('speech', 'SpeechTranscriber', '1');
    const metaEnv = extractorActor('meta', 'cut0-meta', '1');

    // All video clips carry sound so J/L-cut split edits are valid in FCPXML.
    d.store.recordAsset(probe, 'doc', { id: idTalkA, path: media['clip30.mp4'], type: 'video', probe: { duration: 12, rate: '30', fps: 30, width: 1920, height: 1080, sound: { channels: 2, rate: 48000 } } });
    d.store.recordAsset(probe, 'doc', { id: idBroll, path: media['clip25.mov'], type: 'video', probe: { duration: 12, rate: '30', fps: 30, width: 1920, height: 1080, sound: { channels: 2, rate: 48000 } } });
    d.store.recordAsset(probe, 'doc', { id: idTalkB, path: media['clip2398.mov'], type: 'video', probe: { duration: 12, rate: '30', fps: 30, width: 1920, height: 1080, sound: { channels: 2, rate: 48000 } } });
    d.store.recordAsset(probe, 'doc', { id: idSong, path: media['tone.wav'], type: 'audio', probe: { duration: 16, channels: 2, sample_rate: 48000, sound: { channels: 2, rate: 48000 } } });

    // Different cameras on TalkA (Sony) vs Broll (DJI) vs TalkB (Canon) so J/L-cuts bridge camera switches.
    const rMeta = d.store.startRun(metaEnv, 'doc', {});
    d.store.observe(rMeta, [
      { name: 'meta.camera', about: { asset: idTalkA }, value: { make: 'Sony', model: 'FX3' } },
      { name: 'meta.camera', about: { asset: idBroll }, value: { make: 'DJI', model: 'Action' } },
      { name: 'meta.camera', about: { asset: idTalkB }, value: { make: 'Canon', model: 'R5' } },
    ]);

    // Song: 120 BPM, 3 slots of 2.0 s each over [0, 6]:
    //   slot 0 [0..2]: plain beat (idTalkA wins)
    //   slot 1 [2..4]: plain beat (idBroll wins, no speech -> receives L-cut from TalkA!)
    //   slot 2 [4..6]: drop hero (idTalkB wins -> receives J-cut leading into its dialogue!)
    const beats = [];
    const downbeats = [];
    for (let t = 0; t <= 8; t += 0.5) {
      beats.push(t);
      if (Math.round(t * 2) % 4 === 0) downbeats.push(t);
    }
    const rMusic = d.store.startRun(musicEnv, 'doc', { asset: idSong });
    d.store.observe(rMusic, [
      { name: 'music.beats', about: { asset: idSong }, value: { bpm: 120, beats, downbeats } },
      { name: 'music.mark', about: { asset: idSong, in: 4, out: 4.2 }, value: { kind: 'drop', strength: 0.95 } },
    ]);

    // Moments:
    //   idTalkB [4, 6] is the top climax (lands on slot 2 drop [4..6]); naive center window [4.0, 6.0]
    //     would slice directly through word "morning" at [3.8, 4.3] and word "today" at [5.7, 6.2]!
    //     Clean pauses exist at 3.7, 4.35, 5.65, 6.35 -> pause-aware fitter shifts cleanly to avoid mid-word cuts.
    //   idTalkA [2, 4] has spoken words with clean pauses and trailing dialogue for L-cut into idBroll.
    //   idBroll [3, 5] has no speech (reaction / scenery shot).
    const rSeg = d.store.startRun(segEnv, 'doc', {});
    d.store.observe(rSeg, [
      { name: 'segment.moment', about: { asset: idTalkB, in: 4, out: 6 }, value: { motion: 0.95, loudness: -8, speech: 0.8 } },
      { name: 'segment.moment', about: { asset: idTalkA, in: 2, out: 4 }, value: { motion: 0.75, loudness: -10, speech: 0.8 } },
      { name: 'segment.moment', about: { asset: idBroll, in: 3, out: 5 }, value: { motion: 0.60, loudness: -14, speech: 0.0 } },
    ]);

    const rSpA = d.store.startRun(speechEnv, 'doc', { asset: idTalkA, params: { muted: [], held: [] } });
    d.store.observe(rSpA, [{
      name: 'speech.text',
      about: { asset: idTalkA, in: '1.5', out: '4.5' },
      class: 'P',
      text: 'we left early by the harbor',
      value: {
        text: 'we left early by the harbor',
        words: [
          [1.6, 1.85, 'we'],
          [2.1, 2.55, 'left'],
          [2.65, 3.15, 'early'],
          [3.25, 3.55, 'by'],
          [3.65, 3.85, 'the'],
          [4.05, 4.45, 'harbor'],
        ],
      },
    }]);

    const rSpB = d.store.startRun(speechEnv, 'doc', { asset: idTalkB, params: { muted: [], held: [] } });
    d.store.observe(rSpB, [{
      name: 'speech.text',
      about: { asset: idTalkB, in: '3.0', out: '6.6' },
      class: 'P',
      text: 'good morning everyone out here today',
      value: {
        text: 'good morning everyone out here today',
        words: [
          [3.1, 3.5, 'good'],
          [3.8, 4.3, 'morning'],
          [4.4, 5.0, 'everyone'],
          [5.1, 5.5, 'out'],
          [5.7, 6.2, 'today'],
        ],
      },
    }]);

    // 1. Owner assemble with all dialogue features enabled (defaults).
    const res = await boardGet(d, `/api/board/assemble?project=doc&song=${idSong}&end_s=6&target_shot_s=2`);
    assert.equal(res.status, 200, res.text);
    const body = res.json;
    assert.equal(body.shots.length, 3);
    assert.ok(body.summary.speech_pauses_aligned >= 2, `expected pause-aligned shots, got ${JSON.stringify(body.summary)}`);
    assert.ok(body.summary.j_cuts + body.summary.l_cuts >= 1, `expected J/L-cuts, got ${JSON.stringify(body.summary)}`);
    assert.ok(body.summary.music_ducks >= 1, `expected music ducking, got ${JSON.stringify(body.summary)}`);
    assert.equal(body.summary.duck_db, -12);
    assert.ok(body.ducks.length >= 1);

    // Connected music clip carries volume_keyframes dipping to -12 dB.
    const musicConn = body.cut_list.connected[0];
    assert.ok(Array.isArray(musicConn.volume_keyframes) && musicConn.volume_keyframes.length >= 3, JSON.stringify(musicConn));
    assert.ok(musicConn.volume_keyframes.some((k) => k.db === -12), JSON.stringify(musicConn.volume_keyframes));

    // At least one spine clip carries audioStart/audioDuration split-edit attributes.
    const splitClips = body.cut_list.spine.filter((s) => s.kind === 'clip' && (s.audioStart !== undefined || s.audioDuration !== undefined));
    assert.ok(splitClips.length >= 1, JSON.stringify(body.cut_list.spine));

    // Never leaks raw transcript words in assemble output.
    assert.ok(!res.text.includes('harbor') && !res.text.includes('everyone'), 'assemble output must not leak transcript text');

    // 2. Export cut_list -> FCPXML 1.14 round-trips split edits AND volume keyframes -> critic PASSES with 0 blocking!
    const tok = await mint(d, 'edit-dlg', ['read', 'export']);
    const exp = await tool(d, tok, 'export_fcpxml', {
      project: 'doc',
      name: 'dialogue rough cut',
      cut_list: body.cut_list,
    });
    assert.equal(exp.status, 201, exp.text);
    const expId = exp.json.id;
    const expRec = d.store.getExport(expId);
    const parsed = readFcpxml(fs.readFileSync(expRec.file, 'utf8'));

    const parsedClips = parsed.timeline.filter((it) => it.kind === 'clip' && it.lane === 0);
    assert.ok(parsedClips.some((c) => c.audio && (c.audio.lead > 0 || c.audio.trail > 0)), `expected split audio in FCPXML: ${JSON.stringify(parsedClips)}`);
    const parsedMusic = parsed.timeline.flatMap((it) => it.connected ?? []).find((c) => c.lane === -1);
    assert.ok(parsedMusic?.volume?.keyframes >= 3, `expected volume keyframes in FCPXML: ${JSON.stringify(parsedMusic)}`);
    assert.ok(parsedMusic.volume.values.includes(-12), JSON.stringify(parsedMusic.volume));

    const contClean = await boardGet(d, `/api/board/continuity?project=doc&version=${expId}`);
    assert.equal(contClean.status, 200, contClean.text);
    assert.equal(contClean.json.counts.mid_word_cut, 0, JSON.stringify(contClean.json.mid_word_cut));
    assert.equal(contClean.json.counts.unducked_music, 0, JSON.stringify(contClean.json.unducked_music));
    assert.equal(contClean.json.counts.camera_clash, 0, JSON.stringify(contClean.json.camera_clash));

    const criticClean = await boardGet(d, `/api/board/critic?project=doc&version=${expId}`);
    assert.equal(criticClean.status, 200, criticClean.text);
    assert.equal(criticClean.json.verdict, 'pass', JSON.stringify(criticClean.json));
    assert.equal(criticClean.json.blocking, 0, JSON.stringify(criticClean.json.findings));

    // 3. Disabling speech_aware + split_edits + duck_music creates mid-word cut + unducked music -> critic HOLDS!
    const naive = await boardGet(d, `/api/board/assemble?project=doc&song=${idSong}&end_s=6&target_shot_s=2&speech_aware=false&split_edits=false&duck_music=false`);
    assert.equal(naive.status, 200, naive.text);
    assert.equal(naive.json.summary.speech_pauses_aligned, 0);
    assert.equal(naive.json.summary.j_cuts, 0);
    assert.equal(naive.json.summary.l_cuts, 0);
    assert.equal(naive.json.summary.music_ducks, 0);
    assert.equal(naive.json.cut_list.connected[0].volume_keyframes, undefined);

    const expBad = await tool(d, tok, 'export_fcpxml', {
      project: 'doc',
      name: 'naive rough cut',
      cut_list: naive.json.cut_list,
    });
    assert.equal(expBad.status, 201, expBad.text);
    const badId = expBad.json.id;

    const contBad = await boardGet(d, `/api/board/continuity?project=doc&version=${badId}`);
    assert.equal(contBad.status, 200, contBad.text);
    assert.ok(contBad.json.counts.mid_word_cut >= 1, `expected mid_word_cut on naive cut: ${JSON.stringify(contBad.json.counts)}`);
    assert.ok(contBad.json.counts.unducked_music >= 1, `expected unducked_music on naive cut: ${JSON.stringify(contBad.json.counts)}`);

    // Without standing owner rules, critic stays neutral ('pass') and records measurements only.
    const criticNeutral = await boardGet(d, `/api/board/critic?project=doc&version=${badId}`);
    assert.equal(criticNeutral.status, 200, criticNeutral.text);
    assert.equal(criticNeutral.json.verdict, 'pass', JSON.stringify(criticNeutral.json));

    // Once the owner sets standing rules for mid-word cuts and music ducking, critic HOLDS!
    assert.equal((await ownerPost(d, 'check', { project: 'doc', measure: 'word.cut', text: 'do not cut mid-word' })).status, 201);
    assert.equal((await ownerPost(d, 'check', { project: 'doc', measure: 'sound.duck', text: 'duck music under speech' })).status, 201);

    const criticBad = await boardGet(d, `/api/board/critic?project=doc&version=${badId}`);
    assert.equal(criticBad.status, 200, criticBad.text);
    assert.equal(criticBad.json.verdict, 'hold', JSON.stringify(criticBad.json));
    const badKinds = new Set(criticBad.json.findings.filter((f) => f.severity === 'blocking').map((f) => f.kind));
    assert.ok(badKinds.has('mid_word_cut'), JSON.stringify([...badKinds]));
    assert.ok(badKinds.has('unducked_music'), JSON.stringify([...badKinds]));
  } finally {
    await d.stop();
  }
});

test('Continuity and critic verify J/L-cut bridges, mid-word cuts, music ducking, Class P privacy, holds, and 422 validation', async () => {
  const dir = tmpDir('cont-dialogue');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'tone.wav']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;
  const idSong = (await contentId(media['tone.wav'])).id;

  const d = await startTestDaemon('cont-dlg-d');
  try {
    d.store.createProject(DAEMON, { id: 'p', title: 'Privacy Film' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const speechEnv = extractorActor('speech', 'SpeechTranscriber', '1');
    const metaEnv = extractorActor('meta', 'cut0-meta', '1');
    const musicEnv = extractorActor('music', 'cut0-music', '1');
    const segEnv = extractorActor('segment', 'cut0-seg', '1');

    d.store.recordAsset(probe, 'p', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30', fps: 30, width: 1920, height: 1080, sound: { channels: 2, rate: 48000 } } });
    d.store.recordAsset(probe, 'p', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 10, rate: '30', fps: 30, width: 1920, height: 1080, sound: { channels: 2, rate: 48000 } } });
    d.store.recordAsset(probe, 'p', { id: idSong, path: media['tone.wav'], type: 'audio', probe: { duration: 12, channels: 2, sample_rate: 48000, sound: { channels: 2, rate: 48000 } } });

    const rMeta = d.store.startRun(metaEnv, 'p', {});
    d.store.observe(rMeta, [
      { name: 'meta.camera', about: { asset: idA }, value: { make: 'Sony', model: 'A7S3' } },
      { name: 'meta.camera', about: { asset: idB }, value: { make: 'Canon', model: 'C70' } },
    ]);
    const rMusic = d.store.startRun(musicEnv, 'p', { asset: idSong });
    d.store.observe(rMusic, [{ name: 'music.beats', about: { asset: idSong }, value: { bpm: 120, beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6], downbeats: [0, 2, 4, 6] } }]);
    const rSeg = d.store.startRun(segEnv, 'p', {});
    d.store.observe(rSeg, [
      { name: 'segment.moment', about: { asset: idA, in: 1, out: 4 }, value: { motion: 0.7, loudness: -12, speech: 0.9 } },
      { name: 'segment.moment', about: { asset: idB, in: 1, out: 4 }, value: { motion: 0.6, loudness: -14, speech: 0.1 } },
    ]);
    const rSp = d.store.startRun(speechEnv, 'p', { asset: idA, params: { muted: [], held: [] } });
    d.store.observe(rSp, [{
      name: 'speech.text',
      about: { asset: idA, in: '1.0', out: '4.0' },
      class: 'P',
      text: 'SECRET_SPOKEN_TOKEN across the cut',
      value: {
        text: 'SECRET_SPOKEN_TOKEN across the cut',
        words: [
          [1.2, 2.1, 'SECRET_SPOKEN_TOKEN'],
          [2.2, 2.8, 'across'],
          [2.9, 3.4, 'the'],
          [3.5, 3.9, 'cut'],
        ],
      },
    }]);

    const tok = await mint(d, 'edit-priv', ['read', 'export']);

    // Bad cut: idA [1.5..3.2] slices through "SECRET_SPOKEN_TOKEN" (1.2-2.1) AND "the" (2.9-3.4),
    // straight cuts to Canon idB (camera_clash), and plays unducked music at 0 dB!
    const badExp = await tool(d, tok, 'export_fcpxml', {
      project: 'p',
      name: 'bad cut',
      cut_list: {
        spine: [
          { kind: 'clip', asset: idA, in: 1.5, out: 3.2 },
          { kind: 'clip', asset: idB, in: 2.0, out: 4.0 },
        ],
        connected: [
          { lane: -1, at_s: 0, asset: idSong, in: 0, out: 3.7, role: 'music' },
        ],
      },
    });
    assert.equal(badExp.status, 201, badExp.text);
    const badId = badExp.json.id;

    // Owner sees mid_word_cut (2 edges), unducked_music (1), camera_clash (1), and critic holds.
    const ownCont = await boardGet(d, `/api/board/continuity?project=p&version=${badId}`);
    assert.equal(ownCont.status, 200);
    assert.equal(ownCont.json.counts.mid_word_cut, 2, JSON.stringify(ownCont.json.mid_word_cut));
    assert.equal(ownCont.json.counts.unducked_music, 1, JSON.stringify(ownCont.json.unducked_music));
    assert.equal(ownCont.json.counts.camera_clash, 1, JSON.stringify(ownCont.json.camera_clash));

    // Agent while share.speech is OFF must see ZERO speech-derived issues and ZERO Class P leakage!
    const agContPrivate = await readUri(d, tok, `cut0://continuity/p?version=${badId}`);
    assert.equal(agContPrivate.status, 200, agContPrivate.text);
    assert.equal(agContPrivate.json.counts.mid_word_cut, 0);
    assert.equal(agContPrivate.json.counts.unducked_music, 0);
    assert.ok(!agContPrivate.text.includes('SECRET_SPOKEN_TOKEN'));

    // Agent assemble while share.speech is OFF does not use Class P speech for ducking or pause alignment.
    const agAsmPrivate = await readUri(d, tok, `cut0://assemble/p/${idSong}?end_s=4&target_shot_s=2`);
    assert.equal(agAsmPrivate.status, 200, agAsmPrivate.text);
    assert.equal(agAsmPrivate.json.summary.speech_pauses_aligned, 0);
    assert.equal(agAsmPrivate.json.summary.music_ducks, 0);

    // Enable share.speech -> agent now sees mid_word_cut + unducked_music!
    const shareRes = await ownerPost(d, 'setting', { project: 'p', name: 'share.speech', value: true });
    assert.equal(shareRes.status, 201, shareRes.text);
    const agContShared = await readUri(d, tok, `cut0://continuity/p?version=${badId}`);
    assert.equal(agContShared.status, 200);
    assert.equal(agContShared.json.counts.mid_word_cut, 2);
    assert.equal(agContShared.json.counts.unducked_music, 1);

    // A D-only token must still see ZERO speech findings even when share.speech is ON!
    const dOnlyTok = d.store.mintToken(DAEMON, { lane: 'd-only-dlg', scopes: ['read'], classes: ['D'] }).token;
    const dOnlyCont = await readUri(d, dOnlyTok, `cut0://continuity/p?version=${badId}`);
    assert.equal(dOnlyCont.status, 200);
    assert.equal(dOnlyCont.json.counts.mid_word_cut, 0);
    assert.equal(dOnlyCont.json.counts.unducked_music, 0);
    assert.ok(!dOnlyCont.text.includes('SECRET_SPOKEN_TOKEN'));
    const dOnlyAsm = await readUri(d, dOnlyTok, `cut0://assemble/p/${idSong}?end_s=4&target_shot_s=2`);
    assert.equal(dOnlyAsm.status, 200);
    assert.equal(dOnlyAsm.json.summary.speech_pauses_aligned, 0);
    assert.equal(dOnlyAsm.json.summary.music_ducks, 0);

    // Fixed cut: L-cut on idA extends audio to 4.0 (past "cut" ending at 3.9, bridging 0.8 s into idB!)
    // and starts audio at 1.0 (before "SECRET_SPOKEN_TOKEN" at 1.2), and ducks music to -12 dB!
    const goodExp = await tool(d, tok, 'export_fcpxml', {
      project: 'p',
      name: 'fixed split duck cut',
      cut_list: {
        spine: [
          { kind: 'clip', asset: idA, in: 1.0, out: 3.2, audioStart: 1.0, audioDuration: 3.0 },
          { kind: 'clip', asset: idB, in: 2.0, out: 4.0 },
        ],
        connected: [
          {
            lane: -1, at_s: 0, asset: idSong, in: 0, out: 4.2, role: 'music',
            volume_keyframes: [
              { at_s: 0, db: -12 },
              { at_s: 3.0, db: -12 },
              { at_s: 3.5, db: 0 },
            ],
          },
        ],
      },
    });
    assert.equal(goodExp.status, 201, goodExp.text);
    const goodId = goodExp.json.id;
    const goodCont = await boardGet(d, `/api/board/continuity?project=p&version=${goodId}`);
    assert.equal(goodCont.status, 200);
    assert.equal(goodCont.json.counts.mid_word_cut, 0, JSON.stringify(goodCont.json.mid_word_cut));
    assert.equal(goodCont.json.counts.unducked_music, 0, JSON.stringify(goodCont.json.unducked_music));
    assert.equal(goodCont.json.counts.camera_clash, 0, JSON.stringify(goodCont.json.camera_clash));

    const goodCritic = await boardGet(d, `/api/board/critic?project=p&version=${goodId}`);
    assert.equal(goodCritic.status, 200);
    assert.equal(goodCritic.json.verdict, 'pass', JSON.stringify(goodCritic.json));

    // Partial hold on idA [3.0, 4.5] hides speech inside held range from agent continuity/assemble.
    d.store.hold(DAEMON, { asset: idA, hold: [[3.0, 4.5]], project: 'p' });
    const agAfterHold = await readUri(d, tok, `cut0://continuity/p?version=${badId}`);
    assert.equal(agAfterHold.status, 200);
    assert.equal(agAfterHold.json.counts.mid_word_cut, 0, 'held clip issues must disappear for agent');

    // Validation: bad split_s, duck_db, and bad volume_keyframes return 422.
    assert.equal((await boardGet(d, `/api/board/assemble?project=p&song=${idSong}&split_s=0.05`)).status, 422);
    assert.equal((await boardGet(d, `/api/board/assemble?project=p&song=${idSong}&duck_db=2`)).status, 422);
    const badKf = await tool(d, tok, 'export_fcpxml', {
      project: 'p',
      name: 'bad kf',
      cut_list: {
        spine: [{ kind: 'clip', asset: idB, in: 0, out: 2 }],
        connected: [{ lane: -1, at_s: 0, asset: idSong, in: 0, out: 2, volume_keyframes: [{ at_s: -1, db: -12 }] }],
      },
    });
    assert.equal(badKf.status, 422);
  } finally {
    await d.stop();
  }
});
