import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, request, boardGet, bearer, mint, tool } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { readFcpxml } from '../src/fcpxml.mjs';

const readUri = (d, token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });

test('Beat-locked rough-cut assembly hits hero drops, adopts reference pacing, exports FCPXML, and passes critic', async () => {
  const dir = tmpDir('assemble-main');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'clip2398.mov', 'tone.wav']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;
  const idC = (await contentId(media['clip2398.mov'])).id;
  const idSong = (await contentId(media['tone.wav'])).id;

  const refCopy = path.join(dir, 'media', 'ref.mp4');
  fs.copyFileSync(media['clip30.mp4'], refCopy);
  const idRef = 'a9999000011112222';

  const d = await startTestDaemon('assemble-d');
  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'Reel Film' });
    d.store.createProject(DAEMON, { id: 'other', title: 'Other Film' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const musicEnv = extractorActor('music', 'cut0-music', '1');
    const motionEnv = extractorActor('motion', 'cut0-motion', '1');
    const segEnv = extractorActor('segment', 'cut0-seg', '1');
    const metaEnv = extractorActor('meta', 'cut0-meta', '1');

    // Three candidate video clips (all 12 s long) + one song (16 s) + one reference video (6 s).
    d.store.recordAsset(probe, 'reel', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 12, rate: '30', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'reel', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 12, rate: '30', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'reel', { id: idC, path: media['clip2398.mov'], type: 'video', probe: { duration: 12, rate: '30', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'reel', { id: idSong, path: media['tone.wav'], type: 'audio', probe: { duration: 16, channels: 2, sample_rate: 48000 } });
    d.store.recordAsset(probe, 'reel', { id: idRef, path: refCopy, reference: true, type: 'video', probe: { duration: 6, rate: '30', width: 1920, height: 1080 } });

    // Cameras: A and B share Sony A7S3, C is DJI Action (so plain beats prefer A/B continuity, while drops can hand over to C).
    const rMeta = d.store.startRun(metaEnv, 'reel', {});
    d.store.observe(rMeta, [
      { name: 'meta.camera', about: { asset: idA }, value: { make: 'Sony', model: 'A7S3' } },
      { name: 'meta.camera', about: { asset: idB }, value: { make: 'Sony', model: 'A7S3' } },
      { name: 'meta.camera', about: { asset: idC }, value: { make: 'DJI', model: 'Action' } },
    ]);

    // Reference video measured at 2.0 s average shot length (cuts at 2.0 and 4.0 in a 6.0 s clip).
    const times = [];
    const ydif = [];
    for (let i = 0; i < 60; i++) {
      times.push(i * 0.1);
      ydif.push((i === 20 || i === 40) ? 48 : 0.8);
    }
    const rRef = d.store.startRun(motionEnv, 'reel', { asset: idRef });
    d.store.observe(rRef, [{ name: 'motion.ydif', about: { asset: idRef }, value: { times, values: ydif } }]);

    // Song: 120 BPM (beat every 0.5 s), downbeat every 2.0 s, drop at 6.0 s, lift at 2.0 s, accent at 10.0 s.
    const beats = [];
    const downbeats = [];
    for (let t = 0; t <= 12; t += 0.5) {
      beats.push(t);
      if (Math.round(t * 2) % 4 === 0) downbeats.push(t);
    }
    const rMusic = d.store.startRun(musicEnv, 'reel', { asset: idSong });
    d.store.observe(rMusic, [
      { name: 'music.beats', about: { asset: idSong }, value: { bpm: 120, beats, downbeats } },
      { name: 'music.mark', about: { asset: idSong, in: 2, out: 2.2 }, value: { kind: 'lift', strength: 0.8 } },
      { name: 'music.mark', about: { asset: idSong, in: 6, out: 6.2 }, value: { kind: 'drop', strength: 0.98 } },
      { name: 'music.mark', about: { asset: idSong, in: 10, out: 10.2 }, value: { kind: 'accent', strength: 0.85 } },
      { name: 'music.section', about: { asset: idSong, in: 0, out: 6 }, value: { n: 1, label: 'Build' } },
      { name: 'music.section', about: { asset: idSong, in: 6, out: 12 }, value: { n: 2, label: 'Drop' } },
    ]);

    // Candidate moments: idC [4, 7] is the #1 hero climax moment; idA and idB have multiple solid moments.
    const rSeg = d.store.startRun(segEnv, 'reel', {});
    d.store.observe(rSeg, [
      { name: 'segment.moment', about: { asset: idA, in: 0, out: 3 }, value: { motion: 0.55, loudness: -14, speech: 0.2 } },
      { name: 'segment.moment', about: { asset: idA, in: 5, out: 8 }, value: { motion: 0.62, loudness: -12, speech: 0.1 } },
      { name: 'segment.moment', about: { asset: idB, in: 1, out: 4 }, value: { motion: 0.72, loudness: -11, speech: 0.2 } },
      { name: 'segment.moment', about: { asset: idB, in: 6, out: 9 }, value: { motion: 0.48, loudness: -15, speech: 0.1 } },
      { name: 'segment.moment', about: { asset: idC, in: 4, out: 7 }, value: { motion: 0.98, loudness: -7, speech: 0.1 } },
      { name: 'segment.moment', about: { asset: idC, in: 0, out: 3 }, value: { motion: 0.50, loudness: -16, speech: 0.1 } },
    ]);

    // 1. Owner HTTP endpoint adopts reference video pacing automatically.
    const res = await boardGet(d, `/api/board/assemble?project=reel&song=${idSong}&end_s=12`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.pacing.source, 'reference');
    assert.equal(res.json.pacing.reference, idRef);
    assert.equal(res.json.pacing.target_shot_s, 2);
    assert.ok(res.json.summary.shot_count >= 5, `expected >=5 shots, got ${res.json.summary.shot_count}`);
    assert.equal(res.json.summary.drops_hit, 1);
    assert.equal(res.json.summary.lifts_hit, 1);
    assert.equal(res.json.summary.accents_hit, 1);
    assert.equal(res.json.summary.beat_aligned_share, 1);

    // The #1 hero moment (idC) MUST land squarely on the drop slot!
    const dropShot = res.json.shots.find((s) => s.aligned_to === 'drop');
    assert.ok(dropShot, 'drop slot exists');
    assert.equal(dropShot.asset, idC);
    assert.equal(dropShot.song_at_s, 6);

    // Verify ZERO duplicate footage overlap and ZERO adjacent same-clip cuts across all shots.
    for (let i = 0; i < res.json.shots.length; i++) {
      const a = res.json.shots[i];
      if (i > 0) assert.notEqual(res.json.shots[i - 1].asset, a.asset, 'no adjacent same-clip cut');
      for (let j = i + 1; j < res.json.shots.length; j++) {
        const b = res.json.shots[j];
        if (a.asset !== b.asset) continue;
        assert.ok(a.out_s <= b.in_s + 1e-6 || b.out_s <= a.in_s + 1e-6, `duplicate overlap on ${a.asset}`);
      }
    }

    // 2. Agent door resource + direct export_fcpxml({ cut_list }) round-trip + critic review.
    const tok = await mint(d, 'edit-1', ['read', 'export']);
    const doorRes = await readUri(d, tok, `cut0://assemble/reel/${idSong}?end_s=12&target_shot_s=2`);
    assert.equal(doorRes.status, 200, doorRes.text);
    assert.equal(doorRes.json.pacing.source, 'explicit');
    assert.equal(doorRes.json.pacing.target_shot_s, 2);
    assert.ok(doorRes.json.cut_list.spine.length >= 5);
    assert.equal(doorRes.json.cut_list.connected.length, 1);
    assert.equal(doorRes.json.cut_list.connected[0].asset, idSong);
    assert.ok(doorRes.json.cut_list.markers.length >= 3);

    const exp = await tool(d, tok, 'export_fcpxml', {
      project: 'reel',
      name: 'beat-fit rough cut',
      cut_list: doorRes.json.cut_list,
    });
    assert.equal(exp.status, 201, exp.text);
    const expId = exp.json.id ?? exp.json.export?.id;
    assert.ok(expId, JSON.stringify(exp.json));
    const expRec = d.store.getExport(expId);
    const xml = fs.readFileSync(expRec.file, 'utf8');
    const parsed = readFcpxml(xml);
    const clips = parsed.timeline.filter((it) => it.kind === 'clip' && it.lane === 0);
    const musicLane = parsed.timeline.flatMap((it) => it.connected ?? []).filter((c) => c.lane === -1);
    assert.equal(clips.length, doorRes.json.shots.length);
    assert.equal(musicLane.length, 1);

    // Critic check on the exported beat-fit rough cut passes cleanly with zero blocking findings.
    const criticRes = await readUri(d, tok, `cut0://critic/reel/${expId}`);
    assert.equal(criticRes.status, 200, criticRes.text);
    assert.equal(criticRes.json.verdict, 'pass', JSON.stringify(criticRes.json));
    assert.equal(criticRes.json.blocking, 0, JSON.stringify(criticRes.json.findings));
    const badKinds = (criticRes.json.findings ?? []).filter((f) => f.severity === 'blocking').map((f) => f.kind);
    assert.deepEqual(badKinds, []);

    // 3. Bound token project isolation -> 404 on other project (identical to nonexistent project).
    const boundTok = d.store.mintToken(DAEMON, { lane: 'other-1', scopes: ['read'], budget: { project: 'other' } }).token;
    const cross = await readUri(d, boundTok, `cut0://assemble/reel/${idSong}`);
    const missing = await readUri(d, boundTok, `cut0://assemble/no-such-project/${idSong}`);
    assert.equal(cross.status, 404);
    assert.equal(missing.status, 404);

    // 4. Holds enforcement: whole hold on video clip and partial/whole hold on song.
    d.store.hold(DAEMON, { asset: idC, hold: true, project: 'reel' });
    const afterClipHold = await readUri(d, tok, `cut0://assemble/reel/${idSong}?end_s=12`);
    assert.equal(afterClipHold.status, 200, afterClipHold.text);
    assert.ok(afterClipHold.json.shots.every((s) => s.asset !== idC), 'held video clip excluded');

    // Partial hold on song [4, 8] excludes slots overlapping [4, 8] and trims connected music outside [4, 8].
    d.store.hold(DAEMON, { asset: idSong, hold: [[4, 8]], project: 'reel' });
    const rMusicMuted = d.store.startRun(musicEnv, 'reel', { asset: idSong, params: { muted: [[4, 8]] } });
    d.store.observe(rMusicMuted, [{ name: 'music.beats', about: { asset: idSong }, value: { bpm: 120, beats, downbeats } }]);

    const partialSong = await readUri(d, tok, `cut0://assemble/reel/${idSong}?end_s=12`);
    assert.equal(partialSong.status, 200, partialSong.text);
    for (const s of partialSong.json.shots) {
      assert.ok(s.song_at_s + s.duration_s <= 4 + 1e-6 || s.song_at_s >= 8 - 1e-6, `slot ${s.song_at_s}-${s.song_at_s + s.duration_s} overlapped held song [4,8]`);
    }
    for (const c of partialSong.json.cut_list.connected) {
      assert.ok(c.out <= 4 + 1e-6 || c.in >= 8 - 1e-6, `connected song ${c.in}-${c.out} overlapped held song [4,8]`);
    }

    // Whole hold on song -> 403 refused.
    d.store.hold(DAEMON, { asset: idSong, hold: true, project: 'reel' });
    const heldSong = await readUri(d, tok, `cut0://assemble/reel/${idSong}`);
    assert.equal(heldSong.status, 403);

    // Invalid parameters refused cleanly with 422.
    const badRange = await boardGet(d, `/api/board/assemble?project=reel&song=${idSong}&start_s=8&end_s=4`);
    assert.equal(badRange.status, 422);
    const badUnknown = await boardGet(d, `/api/board/assemble?project=reel&song=${idSong}&bogus=1`);
    assert.equal(badUnknown.status, 422);
  } finally {
    await d.stop();
  }
});

test('a song with a quiet opening and a quiet end is filled whole, and no clip comes again while another was used less', async () => {
  const d = await startTestDaemon('assemble-whole');
  try {
    const P = 'lake'; const song = 'a00000000000000f0'; const clips = Array.from({ length: 6 }, (_, i) => `a00000000000000f${i + 1}`);
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.createProject(DAEMON, { id: P, title: 'Lake' });
    d.store.recordAsset(probe, P, { id: song, path: '/made-up/song.wav', type: 'audio', probe: { duration: 40, channels: 2, sample_rate: 48000 } });
    for (const id of clips) d.store.recordAsset(probe, P, { id, path: `/made-up/${id}.mov`, type: 'video', probe: { duration: 24, rate: '24', width: 1280, height: 720 } });
    // 120 beats a minute, heard from 12 s to 30 s. The first two clips move the most.
    const beats = Array.from({ length: 37 }, (_, i) => 12 + i / 2);
    const heard = (opening) => d.store.observe(d.store.startRun(extractorActor('music', 'cut0-music', '1'), P, { asset: song }), [
      { name: 'music.beats', about: { asset: song }, value: { bpm: 120, beats, downbeats: beats.filter((_, i) => i % 4 === 0) } },
      { name: 'music.entry', about: { asset: song, in: 12, out: 12.5 }, value: { kind: 'intro', rank: 1, score: 0.9, confidence: 0.9 } },
      { name: 'music.section', about: { asset: song, in: 0, out: 12 }, value: { n: 1, level_db: opening } },
      { name: 'music.section', about: { asset: song, in: 12, out: 40 }, value: { n: 2, level_db: -20 } },
    ]);
    d.store.observe(d.store.startRun(extractorActor('segment', 'cut0-seg', '1'), P, {}), clips.map((asset, i) => ({ name: 'segment.moment', about: { asset, in: 0, out: 24 }, value: { motion: i < 2 ? 0.95 : 0.1, loudness: -14, speech: 0 } })));
    const cut = async (q = '') => { const r = await boardGet(d, `/api/board/assemble?project=${P}&song=${song}&target_shot_s=2${q}`); assert.equal(r.status, 200, r.text); return r.json; };

    heard(-31);
    const whole = await cut();
    assert.deepEqual([whole.summary.total_s, whole.summary.unfilled_slots, whole.summary.beat_aligned_share], [40, 0, 1]);
    const uses = clips.map((id) => whole.shots.filter((x) => x.asset === id).length);
    assert.ok(Math.min(...uses) >= 1 && Math.max(...uses) - Math.min(...uses) <= 1, JSON.stringify(uses));
    assert.ok(whole.shots.every((x, i) => !i || x.asset !== whole.shots[i - 1].asset));
    // Asked to begin elsewhere, it does; and a beginning with nothing to hear is left out.
    assert.equal((await cut('&start_s=12')).summary.total_s, 28);
    heard(-70);
    assert.equal((await cut()).summary.total_s, 28);
  } finally { await d.stop(); }
});
