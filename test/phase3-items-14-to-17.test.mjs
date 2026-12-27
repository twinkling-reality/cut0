import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, boardGet, ownerPost, mint, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { parseEditTableTsv, checkEditTables } from '../src/edit-table.mjs';
import { compareIntendedVsStored } from '../src/fcp/readback.mjs';
import { MADE_RULES } from './taste-made.mjs';

function makeUnitVec(seed, dim = 128) {
  const arr = new Float32Array(dim);
  let sum = 0;
  for (let i = 0; i < dim; i++) {
    arr[i] = Math.sin((seed + 1) * (i + 1) * 0.41) + Math.cos((seed + 5) * (i + 2) * 0.17);
    sum += arr[i] * arr[i];
  }
  const n = Math.sqrt(sum);
  for (let i = 0; i < dim; i++) arr[i] /= n;
  return Buffer.from(arr.buffer).toString('base64');
}

test('song-maps, edit-table checker, advisory taste rules, and FCP readback', async () => {
  const d = await startTestDaemon('p3-14-to-17');
  try {
    const store = d.store;
    store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    assert.equal((await ownerPost(d, 'setting', { project: 'reel', name: 'vision.faces', value: true })).status, 201);

    const probe = extractorActor('probe', 'ffprobe', 'test');
    const songId = 'a0000000000000140';
    const c1 = 'a0000000000000141';
    const c2 = 'a0000000000000142';
    const c3 = 'a0000000000000143';
    const c4 = 'a0000000000000144';
    const c5 = 'a0000000000000145';
    const c6 = 'a0000000000000146';

    store.recordAsset(probe, 'reel', { id: songId, path: '/media/song.m4a', type: 'audio', probe: { duration: 120, audio: 'aac' } });
    for (const cid of [c1, c2, c3, c4, c5, c6]) {
      store.recordAsset(probe, 'reel', { id: cid, path: `/media/${cid}.mov`, type: 'video', probe: { duration: 15, width: 1920, height: 1080, fps: 23.976, rate: '24000/1001', audio: 'aac' } });
    }

    // Song map observations
    const rm = store.startRun(extractorActor('music', 'cut0-music', '1'), 'reel', { asset: songId });
    store.observe(rm, [
      { name: 'music.tempo', about: { asset: songId }, value: { bpm: 120, meter: 4 } },
      { name: 'music.beats', about: { asset: songId }, value: { beats: [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6] } },
      { name: 'music.section', about: { asset: songId, in: '0', out: '4' }, value: { n: 1, confidence: 1, level_db: -24 } },
      { name: 'music.section', about: { asset: songId, in: '4', out: '30' }, value: { n: 2, confidence: 0.9, level_db: -11 } },
      { name: 'music.mark', about: { asset: songId, in: '4', out: '4.5' }, value: { kind: 'drop', rise_db: 12, confidence: 0.9 } },
      { name: 'sound.windows', about: { asset: songId }, value: { windows: [{ t: 6, d: 4, speech: 0.7, top: [['singing', 0.85]] }] } },
    ]);

    // Person A appears in 3 consecutive shots (triggers person_streak); Person B is recurring but missing from cut (triggers missing_group_introduction)
    const vecA = makeUnitVec(1);
    const vecB = makeUnitVec(2);
    for (const cid of [c1, c2, c3]) {
      const r = store.startRun(extractorActor('ex', 'test', '6'), 'reel', { asset: cid });
      store.observe(r, [
        { name: 'vision.faces', about: { asset: cid }, value: { dims: 128, frames: [{ t: 2, faces: [{ box: [0.3, 0.2, 0.2, 0.28], print_b64: vecA, capture_quality: 0.9 }] }] } },
        { name: 'vision.frames', about: { asset: cid }, value: { frames: [{ t: 2, faces: 1, people: 1 }] } },
        { name: 'vlm.shot', about: { asset: cid, in: '0', out: '10' }, value: { shot_description: cid === c2 ? 'Baker posed, waving at the lens' : 'Baker carrying a tray', place_setting: 'Bakery kitchen' } },
      ]);
    }
    // c4 to c6: three empty views of the same setting ("Shop front") + Person B appears in them outside shot range to make Person B recurring!
    for (const cid of [c4, c5, c6]) {
      const r = store.startRun(extractorActor('ex', 'test', '6'), 'reel', { asset: cid });
      store.observe(r, [
        { name: 'vision.faces', about: { asset: cid }, value: { dims: 128, frames: [{ t: 12, faces: [{ box: [0.3, 0.2, 0.2, 0.28], print_b64: vecB, capture_quality: 0.9 }] }] } },
        { name: 'vision.frames', about: { asset: cid }, value: { frames: [{ t: 2, faces: 0, people: 0 }] } },
        { name: 'vlm.shot', about: { asset: cid, in: '0', out: '10' }, value: { shot_description: 'Empty shop with the lights on', place_setting: 'Shop front' } },
      ]);
    }

    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Intro' })).status, 201);
    const scId = (await boardGet(d, '/api/board/story?project=reel')).json.film.children[0].id;
    const laneTok = await mint(d, 'editor', ['read', 'propose']);
    const br = await tool(d, laneTok, 'propose', {
      project: 'reel',
      branches: [
        {
          scene: scId,
          label: 'Intro v1',
          rationale: 'test taste + edit table',
          ranges: [
            { asset: c1, in: 1, out: 5 }, // 4s hold without payoff
            { asset: c2, in: 1, out: 4 }, // posed look during chorus/drop
            { asset: c3, in: 1, out: 3 }, // 3rd consecutive shot of Person A
            { asset: c4, in: 1, out: 3 }, // empty view 1 of the shop front
            { asset: c5, in: 1, out: 3 }, // empty view 2 of the shop front
            { asset: c6, in: 1, out: 3 }, // empty view 3 of the shop front
          ],
        },
        { scene: scId, label: 'Intro alt', rationale: 'alt, for the light', ranges: [{ asset: c1, in: 5, out: 7 }] },
      ],
    });
    assert.equal(br.status, 201, br.text);
    const b1Id = br.json.records.branches[0];
    assert.equal((await ownerPost(d, 'story_pick', { project: 'reel', choice: `versions:${scId}`, option: b1Id })).status, 201);

    // Song maps board & door read
    const smBoard = await boardGet(d, '/api/board/song-maps?project=reel');
    assert.equal(smBoard.status, 200, smBoard.text);
    assert.equal(smBoard.json.song_count, 1);
    assert.equal(smBoard.json.songs[0].bpm, 120);
    assert.ok(smBoard.json.songs[0].bars.length >= 3);
    assert.ok(smBoard.json.songs[0].real_starts.some((r) => r.at_s === 0));
    assert.ok(smBoard.json.songs[0].real_starts.some((r) => Math.abs(r.at_s - 4) < 0.2));
    assert.ok(smBoard.json.songs[0].vocal_entries.length >= 1);

    // Edit table read + pre-FCP checker catches overlaps, gaps, duplicates, real starts, boundary continuity, speech fades, duplicate sound beds
    const etBoard = await boardGet(d, `/api/board/edit-table?project=reel&version=${b1Id}`);
    assert.equal(etBoard.status, 200, etBoard.text);
    assert.equal(etBoard.json.row_count, 6);
    assert.equal(etBoard.json.checks.ok, true);

    const syntheticTsv = [
      'kind\trow\tmedia\tfile\tsrc_in\tsrc_out\trec_in\trec_out\tlane\tlevel_db\tkeys\tfade_in\tfade_out\tchannels\tframing\tscale\tpos_x\tpos_y\tcrop_l\tcrop_r\tcrop_t\tcrop_b\tspeed\ttrans_out\trole\tnote',
      'pic\tR1\tclipA\t/tmp/a.mov\t0.000\t2.002\t0\t48\t0\tmute\t\t0\t0\tstereo\tfit\t\t\t\t\t\t\t\t100\tcut\tvideo\t',
      'pic\tR2\tclipA\t/tmp/a.mov\t0.500\t2.502\t60\t108\t0\tmute\t\t0\t0\tstereo\tfit\t\t\t\t\t\t\t\t100\tcut\tvideo\tgap + duplicate!',
      'snd\tM1\tsong\t/tmp/song.m4a\t17.500\t21.504\t0\t96\t-1\t-8\t\t0\t0\tstereo\t\t\t\t\t\t\t\t\t100\t\tmusic\tnon-real start!',
      'snd\tD1\tline1\t/tmp/d.mov\t1.000\t3.002\t0\t48\t-2\t0\t\t0\t0\tstereo\t\t\t\t\t\t\t\t\t100\t\tdialogue\tzero fade!',
      'snd\tE1\tbed\t/tmp/bed.mov\t0.000\t2.002\t0\t48\t-3\t-18\t\t4\t4\tstereo\t\t\t\t\t\t\t\t\t100\t\teffects\tbed 1',
      'snd\tE2\tbed\t/tmp/bed.mov\t0.000\t2.002\t48\t96\t-3\t-18\t\t4\t4\tstereo\t\t\t\t\t\t\t\t\t100\t\teffects\tbed 2 duplicate',
    ].join('\n');
    const parsed = parseEditTableTsv(syntheticTsv, { part: 'INTRO' });
    const chkNeutral = checkEditTables([parsed], {
      fps: 24000 / 1001,
      songRealStartsByKey: new Map([['song', [0, 12.84]]]),
    });
    assert.equal(chkNeutral.ok, true, 'without standing owner rules, taste checks stay neutral measurements');
    assert.ok(chkNeutral.measurement_count >= 5, 'all taste metrics are recorded neutrally');

    const chk = checkEditTables([parsed], {
      fps: 24000 / 1001,
      songRealStartsByKey: new Map([['song', [0, 12.84]]]),
      ownerChecks: [
        { measure: 'export.black' },
        { measure: 'footage.repeat' },
        { measure: 'music.real_start' },
        { measure: 'speech.fade' },
      ],
    });
    assert.equal(chk.ok, false);
    assert.ok(chk.faults.some((f) => f.check === 'gap'), 'detects unstated storyline gap');
    assert.ok(chk.faults.some((f) => f.check === 'clip_used_twice'), 'detects duplicate clip');
    assert.ok(chk.faults.some((f) => f.check === 'song_real_start'), 'detects non-real song start');
    assert.ok(chk.warnings.some((w) => w.check === 'speech_fade') || chk.faults.some((f) => f.check === 'speech_fade'), 'flags 0f dialogue fade when owner rule stands');
    assert.ok(chk.warnings.some((w) => w.check === 'duplicate_sound_bed') || chk.faults.some((f) => f.check === 'duplicate_sound_bed'), 'flags duplicate effects bed when owner rule stands');

    // The owner's taste rules (advisory only, never blocking): none until he records them.
    const none = await boardGet(d, `/api/board/taste?project=reel&version=${b1Id}`);
    assert.deepEqual([none.status, none.json.warnings], [200, []]);
    const words = await ownerPost(d, 'precedent', { project: 'reel', kind: 'rule', topics: ['pace'], text: 'six made-up rules for the bakery film' });
    assert.equal(words.status, 201, words.text);
    for (const { quote: _q, said: _s, ...rule } of MADE_RULES) {
      const r = await ownerPost(d, 'check', { project: 'reel', ...rule, precedent: words.json.ref });
      assert.equal(r.status, 201, r.text);
    }
    const tasteRes = await boardGet(d, `/api/board/taste?project=reel&version=${b1Id}`);
    assert.equal(tasteRes.status, 200, tasteRes.text);
    assert.equal(tasteRes.json.advisory_only, true);
    assert.equal(tasteRes.json.blocking, false);
    assert.ok(tasteRes.json.counts.person_streak >= 1, 'catches the same person in too many shots in a row');
    assert.ok(tasteRes.json.counts.posed_smile_on_drop >= 1, 'catches a posed look in a high-energy section');
    assert.ok(tasteRes.json.counts.long_hold_no_payoff >= 1, 'catches a long hold without a payoff');
    assert.ok(tasteRes.json.counts.duplicate_scenery_reveal >= 1, 'catches one empty view too many');
    assert.ok(tasteRes.json.counts.missing_group_introduction >= 1, 'catches a recurring person who is missing');

    // FCP readback comparison catches 1-frame early anchor drift, speed mismatch, and level mismatch!
    const rbCmp = compareIntendedVsStored(
      [
        { row: 'A1', clip: c1, film_in_frame: 100, film_frames: 48, speed: 100, level_db: -6.0 },
        { row: 'A2', clip: c2, film_in_frame: 148, film_frames: 48, speed: 95.9, level_db: -12.0 },
      ],
      [
        { row: 'A1', clip: c1, film_in_frame: 99, film_frames: 48, speed: 100, level_db: -6.0 }, // 1 frame early!
        { row: 'A2', clip: c2, film_in_frame: 148, film_frames: 48, speed: 100, level_db: -8.5 }, // speed & level drift!
      ],
    );
    assert.equal(rbCmp.ok, false);
    assert.equal(rbCmp.copies_only, true);
    assert.equal(rbCmp.frame_drifts.length, 1);
    assert.equal(rbCmp.frame_drifts[0].delta_in_frames, -1);
    assert.equal(rbCmp.speed_mismatches.length, 1);
    assert.equal(rbCmp.level_mismatches.length, 1);

    // Door reads for all 4 endpoints
    for (const uri of ['cut0://song-maps/reel', `cut0://edit-table/reel/${b1Id}`, `cut0://taste/reel/${b1Id}`, `cut0://readback/reel/${b1Id}`]) {
      const r = await tool(d, laneTok, 'read', { uri });
      assert.equal(r.status, 200, `${uri}: ${r.text}`);
    }
  } finally {
    await d.stop();
  }
});

test('multi-part TSV edit table boundary continuity check', () => {
  const part1 = parseEditTableTsv([
    'kind\trow\tmedia\tfile\tsrc_in\tsrc_out\trec_in\trec_out\tlane\tlevel_db\tkeys\tfade_in\tfade_out\tchannels\tframing\tscale\tpos_x\tpos_y\tcrop_l\tcrop_r\tcrop_t\tcrop_b\tspeed\ttrans_out\trole\tnote',
    'pic\tA1\tclip1\t/tmp/c1.mov\t0.000\t2.002\t0\t48\t0\tmute\t\t0\t0\tstereo\tfit\t\t\t\t\t\t\t\t100\tcut\tvideo\tpart 1 shot',
    'snd\tS1\tsong1\t/tmp/song1.m4a\t201.930\t203.932\t0\t48\t-1\t-8\t\t0\t0\tstereo\t\t\t\t\t\t\t\t\t100\t\tmusic\tends at 203.932',
  ].join('\n'), { part: 'PART-TWO' });
  const part2Bad = parseEditTableTsv([
    'kind\trow\tmedia\tfile\tsrc_in\tsrc_out\trec_in\trec_out\tlane\tlevel_db\tkeys\tfade_in\tfade_out\tchannels\tframing\tscale\tpos_x\tpos_y\tcrop_l\tcrop_r\tcrop_t\tcrop_b\tspeed\ttrans_out\trole\tnote',
    'pic\tC1\tclip2\t/tmp/c2.mov\t0.000\t2.002\t0\t48\t0\tmute\t\t0\t0\tstereo\tfit\t\t\t\t\t\t\t\t100\tcut\tvideo\tpart 2 shot',
    'snd\tS2\tsong1\t/tmp/song1.m4a\t203.980\t205.982\t0\t48\t-1\t-8\t\t0\t0\tstereo\t\t\t\t\t\t\t\t\t100\t\tmusic\t48ms off!',
  ].join('\n'), { part: 'PART-THREE' });
  const badChk = checkEditTables([part1, part2Bad], { fps: 24000 / 1001 });
  assert.ok(badChk.faults.some((f) => f.check === 'boundary_continuity'), 'catches 48 ms carry discontinuity');

  const part2Good = parseEditTableTsv([
    'kind\trow\tmedia\tfile\tsrc_in\tsrc_out\trec_in\trec_out\tlane\tlevel_db\tkeys\tfade_in\tfade_out\tchannels\tframing\tscale\tpos_x\tpos_y\tcrop_l\tcrop_r\tcrop_t\tcrop_b\tspeed\ttrans_out\trole\tnote',
    'pic\tC1\tclip2\t/tmp/c2.mov\t0.000\t2.002\t0\t48\t0\tmute\t\t0\t0\tstereo\tfit\t\t\t\t\t\t\t\t100\tcut\tvideo\tpart 2 shot',
    'snd\tS2\tsong1\t/tmp/song1.m4a\t203.932\t205.934\t0\t48\t-1\t-8\t\t0\t0\tstereo\t\t\t\t\t\t\t\t\t100\t\tmusic\tsample exact carry',
  ].join('\n'), { part: 'PART-THREE' });
  const goodChk = checkEditTables([part1, part2Good], { fps: 24000 / 1001 });
  assert.equal(goodChk.ok, true, JSON.stringify(goodChk.faults));
  assert.ok(goodChk.notes.some((n) => n.check === 'boundary_continuity'));
});
