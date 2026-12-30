import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openStore, OWNER, DAEMON, extractorActor } from '../src/store.mjs';
import { projectCoverage } from '../src/coverage.mjs';
import { projectCopies } from '../src/copies.mjs';
import { rankMoments, filmUsesByAsset } from '../src/moments.mjs';
import { moments as segmentMoments } from '../src/ingest.mjs';
import { createDoor } from '../src/door.mjs';
import { startTestDaemon, boardGet, ownerPost, mint, tool, tmpDir } from './helpers.mjs';

function makeStore() {
  const dir = tmpDir('p3-1to4');
  const store = openStore(path.join(dir, 'cut0.db'));
  return { store, dir };
}

test('coverage reports all layers broken down by source as the files say, and segment clamps duration_exact', () => {
  const { store, dir } = makeStore();
  try {
    store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const phoneId = 'a0000000000000001';
    const tapeId = 'a0000000000000002';
    const otherTapeId = 'a0000000000000004';
    store.recordAsset(probe, 'reel', {
      id: phoneId, path: '/media/clip1.mov', type: 'video',
      probe: { duration: 10, width: 1920, height: 1080, fps: 30, rate: '30', audio: 'aac', codec: 'hevc' },
    });
    // A made-up file name that starts like no camera's: the source comes from what the file says.
    store.recordAsset(probe, 'reel', {
      id: tapeId, path: '/media/ZQX00017.MPG', type: 'video',
      probe: { duration: 6.034, duration_exact: '89089/15000', width: 854, height: 480, fps: 29.97, rate: '30000/1001', audio: 'ac3', codec: 'mpeg2video', field_order: 'tt', plan: { interlaced: true } },
    });
    // Same kind of source, a file name with no shared start.
    store.recordAsset(probe, 'reel', {
      id: otherTapeId, path: '/media/holiday-two.MPG', type: 'video',
      probe: { duration: 4, width: 854, height: 480, fps: 29.97, rate: '30000/1001', audio: 'ac3', codec: 'mpeg2video', field_order: 'tt', plan: { interlaced: true } },
    });
    const rm = store.startRun(extractorActor('meta', 'cut0-extract', '6'), 'reel', { asset: phoneId });
    store.observe(rm, [{ name: 'meta.camera', about: { asset: phoneId }, value: { make: 'Madeup', model: 'Phone 9', software: null, lens: null } }]);

    const segs = segmentMoments({ duration: 6.034, duration_exact: '89089/15000' }, {});
    assert.equal(segs.length, 1);
    assert.ok(segs[0].t_end <= 5.94, `expected t_end <= 5.94, got ${segs[0].t_end}`);

    const r = store.startRun(extractorActor('vision', 'cut0-extract', '6'), 'reel', { asset: tapeId });
    store.observe(r, [
      { name: 'vision.frames', about: { asset: tapeId }, value: { frames: [{ t: 1, faces: 1, people: 1 }] } },
      { name: 'vision.faces', about: { asset: tapeId }, value: { faces: [] } },
      { name: 'sound.windows', about: { asset: tapeId }, value: { windows: [{ t: 0, d: 1, speech: 0.8 }] } },
      { name: 'motion.ydif', about: { asset: tapeId }, value: { times: [0, 1, 2], values: [1, 2, 1] } },
      { name: 'segment.moment', about: { asset: tapeId, in: '0', out: '5' }, value: { why: ['start'] } },
    ]);
    const rv = store.startRun(extractorActor('vlm', 'Anthropic Claude Sonnet Vision', 'claude-sonnet-4-6'), 'reel', { asset: tapeId });
    store.observe(rv, [
      { name: 'vlm.shot', about: { asset: tapeId, in: '0', out: '5' }, value: { shot_description: 'A tape scene', action: 'talking' } },
    ]);

    const cov = projectCoverage(store, 'reel');
    assert.equal(cov.total_videos, 3);
    assert.equal(cov.sources, 2);
    assert.equal(cov.fully_labelled_videos, 1);
    assert.equal(cov.layers.vlm.covered, 1);
    assert.equal(cov.layers.vlm_cloud.covered, 1);
    assert.ok(cov.missing_by_layer.vlm.includes(phoneId));
    // No field is named for one camera or one file name prefix: the breakdown is by source.
    assert.deepEqual(Object.keys(cov).filter((k) => /videos$/.test(k)), ['total_videos', 'board_videos', 'filtered_videos', 'fully_labelled_videos']);

    const tape = cov.by_source.find((g) => g.codec === 'mpeg2video');
    assert.deepEqual([tape.key, tape.camera, tape.container, tape.interlaced, tape.videos, tape.fully_labelled, tape.layers.vlm], ['no camera named, mpeg2video, .mpg, interlaced', null, 'mpg', true, 2, 1, 1]);
    const phone = cov.by_source.find((g) => g.camera === 'Madeup Phone 9');
    assert.deepEqual([phone.key, phone.videos, phone.fully_labelled], ['Madeup Phone 9, hevc, .mov', 1, 0]);

    const oneSource = projectCoverage(store, 'reel', { source: tape.key });
    assert.equal(oneSource.filtered_videos, 2);
    assert.equal(oneSource.fully_labelled_videos, 1);

    // The general prefix filter is kept: any start of a file name.
    const byPrefix = projectCoverage(store, 'reel', { prefix: 'zqx' });
    assert.equal(byPrefix.filtered_videos, 1);
    assert.equal(byPrefix.fully_labelled_videos, 1);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a clip that was listened to and has no words is not waited for', () => {
  const { store, dir } = makeStore();
  try {
    store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    const probe = extractorActor('probe', 'ffprobe', 'test'); const ids = {};
    ['talk', 'wind', 'mumble', 'mute', 'later'].forEach((name, i) => {
      ids[name] = `a000000000000001${i}`;
      store.recordAsset(probe, 'reel', { id: ids[name], path: `/media/${name}.mov`, type: 'video', probe: { duration: 10, width: 1920, height: 1080, fps: 24, rate: '24', audio: name === 'mute' ? null : 'aac', codec: 'h264' } });
    });
    const heard = (name, spans) => store.observe(store.startRun(extractorActor('sound', 'SoundAnalysis', '6'), 'reel', { asset: ids[name] }), [
      { name: 'sound.windows', about: { asset: ids[name] }, value: { windows: [] } }, { name: 'sound.speech', about: { asset: ids[name] }, value: { spans, seconds: spans.length } }]);
    const words = (name) => store.startRun(extractorActor('speech', 'SpeechTranscriber', '6'), 'reel', { asset: ids[name] });
    const read = () => { const c = projectCoverage(store, 'reel'); return { ...c.layers.speech, left: c.missing_by_layer.speech, line: c.line.replace(/^.*?\)\. /, '') }; };
    assert.deepEqual(read(), { covered: 1, nothing_found: 1, total: 5, missing: 4, pct: 20, left: ['talk', 'wind', 'mumble', 'later'].map((n) => ids[n]), line: 'Listened to 1 of 5 videos for spoken words: 0 have words and 1 has none. Not to the rest yet, or it could not be read: the line of cut0://speech/reel says how many of each, and why.' });
    heard('talk', [[1, 2]]); heard('wind', []); heard('mumble', [[3, 4]]); heard('later', [[5, 6]]);
    // Speech was heard in three of them, which nobody has written down yet.
    assert.deepEqual([read().covered, read().left], [2, ['talk', 'mumble', 'later'].map((n) => ids[n])]);
    store.observe(words('talk'), [{ name: 'speech.text', about: { asset: ids.talk, in: '1', out: '2' }, value: { text: 'over here' }, class: 'P' }]); words('mumble');
    assert.deepEqual([read().covered, read().nothing_found, read().left], [4, 3, [ids.later]]);
    store.observe(words('later'), [{ name: 'speech.text', about: { asset: ids.later, in: '5', out: '6' }, value: { text: 'now this' }, class: 'P' }]);
    assert.deepEqual(read(), { covered: 5, nothing_found: 3, total: 5, missing: 0, pct: 100, left: [], line: 'Listened to every video for spoken words: 2 have words and 3 have none.' });
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('moments carry setup_s, peak_s, payoff_s and extend past naive boundary before a peak', () => {
  const { store, dir } = makeStore();
  try {
    store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    const aId = 'a0000000000000003';
    store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'reel', {
      id: aId, path: '/media/slide.mov', type: 'video',
      probe: { duration: 35, width: 1920, height: 1080, fps: 30, rate: '30', audio: 'aac' },
    });
    const run = store.startRun(extractorActor('ex', 'test', '1'), 'reel', { asset: aId });
    const times = Array.from({ length: 35 }, (_, i) => i);
    const motionVals = times.map((t) => (t >= 26 && t <= 29 ? 9.5 : 1.5));
    const loudVals = Array.from({ length: 700 }, (_, i) => {
      const t = i * 0.05;
      return (t >= 26 && t <= 29.5) ? -8 : -34;
    });
    store.observe(run, [
      { name: 'segment.moment', about: { asset: aId, in: '18', out: '25' }, value: { why: ['moving'], motion: 2.0, loudness: -30 } },
      { name: 'motion.ydif', about: { asset: aId }, value: { times, values: motionVals } },
      { name: 'loudness.momentary', about: { asset: aId }, value: { t0: 0, step: 0.05, values: loudVals } },
      { name: 'sound.windows', about: { asset: aId }, value: { windows: [{ t: 26.5, d: 2, speech: 0.2, top: [['laughter', 0.9]] }] } },
      { name: 'vision.frames', about: { asset: aId }, value: { frames: [{ t: 27, faces: 2, people: 2, aesthetics: 0.85 }] } },
    ]);

    const res = rankMoments(store, 'reel', { limit: 20 });
    assert.ok(res.moments.length >= 1);
    const top = res.moments[0];
    assert.equal(typeof top.setup_s, 'number');
    assert.equal(typeof top.peak_s, 'number');
    assert.equal(typeof top.payoff_s, 'number');
    assert.ok(top.setup_s <= top.peak_s && top.peak_s <= top.payoff_s);
    assert.ok(top.peak_s >= 26 && top.peak_s <= 29.5, `expected peak inside crash [26,29.5], got ${top.peak_s}`);
    assert.ok(top.payoff_s >= 28.5, `expected payoff past peak, got ${top.payoff_s}`);
    assert.ok(top.score_5 >= 4, `expected score_5 >= 4, got ${top.score_5}`);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('copies link best resolution, propagate film uses, and ledger tracks unused/duplicates/claims', async () => {
  const d = await startTestDaemon('p3-copies-ledger');
  try {
    const store = d.store;
    store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const hdId = 'a0000000000000010';
    const sdId = 'a0000000000000011';
    const otherId = 'a0000000000000012';
    store.recordAsset(probe, 'reel', {
      id: hdId, path: '/media/d3013cdb.mov', type: 'video',
      probe: { duration: 17.8, width: 1920, height: 1080, bytes: 30_000_000, fps: 30, rate: '30', audio: 'aac' },
    });
    store.recordAsset(probe, 'reel', {
      id: sdId, path: '/media/d3aef956.mp4', type: 'video',
      probe: { duration: 17.8, width: 1280, height: 720, bytes: 9_000_000, fps: 30, rate: '30', audio: 'aac' },
    });
    store.recordAsset(probe, 'reel', {
      id: otherId, path: '/media/unused_climax.mov', type: 'video',
      probe: { duration: 10, width: 1920, height: 1080, bytes: 20_000_000, fps: 30, rate: '30', audio: 'aac' },
    });

    const loudVals = Array.from({ length: 180 }, (_, i) => -28 + 12 * Math.sin(i * 0.25) + 4 * Math.cos(i * 0.7));
    const moved = loudVals.map((_, i) => 4 + 2 * Math.sin(i * 0.4) + Math.cos(i * 0.13));
    for (const aid of [hdId, sdId]) {
      const r = store.startRun(extractorActor('ex', 'test', '1'), 'reel', { asset: aid });
      store.observe(r, [
        { name: 'loudness.momentary', about: { asset: aid }, value: { t0: 0, step: 0.1, values: loudVals } },
        { name: 'motion.ydif', about: { asset: aid }, value: { times: moved.map((_, i) => i / 10), values: moved } },
        { name: 'segment.moment', about: { asset: aid, in: '2', out: '6' }, value: { why: ['moving'], motion: 7, loudness: -12 } },
        { name: 'vision.frames', about: { asset: aid }, value: { frames: [{ t: 3, faces: 2, people: 2, aesthetics: 0.8 }] } },
      ]);
    }
    const r3 = store.startRun(extractorActor('ex', 'test', '1'), 'reel', { asset: otherId });
    store.observe(r3, [
      { name: 'loudness.momentary', about: { asset: otherId }, value: { t0: 0, step: 0.1, values: Array.from({ length: 100 }, () => -10) } },
      { name: 'motion.ydif', about: { asset: otherId }, value: { times: [0, 1, 2, 3, 4, 5], values: [8, 9, 9, 8, 7, 6] } },
      { name: 'sound.windows', about: { asset: otherId }, value: { windows: [{ t: 1, d: 3, speech: 0.9, top: [['laughter', 0.9]] }] } },
      { name: 'vision.frames', about: { asset: otherId }, value: { frames: [{ t: 2, faces: 2, people: 2, aesthetics: 0.9 }] } },
      { name: 'segment.moment', about: { asset: otherId, in: '1', out: '5' }, value: { why: ['moving'], motion: 9, loudness: -10 } },
    ]);

    const copRes = await boardGet(d, '/api/board/copies?project=reel');
    assert.equal(copRes.status, 200, copRes.text);
    assert.equal(copRes.json.group_count, 1);
    assert.equal(copRes.json.groups[0].canonical, hdId, 'should prefer 1080p HD over 720p SD');

    // Two parts: Intro uses HD 2-6s, Ending uses SD copy 3-6s!
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Intro' })).status, 201);
    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Ending' })).status, 201);
    const story0 = await boardGet(d, '/api/board/story?project=reel');
    const sc1Id = story0.json.film.children.find((s) => s.name === 'Intro').id;
    const sc2Id = story0.json.film.children.find((s) => s.name === 'Ending').id;

    const laneTok = await mint(d, 'editor', ['read', 'propose']);
    const br = await tool(d, laneTok, 'propose', {
      project: 'reel',
      branches: [
        { scene: sc1Id, label: 'Intro v1', rationale: 'hd copy', ranges: [{ asset: hdId, in: 2, out: 6 }] },
        { scene: sc1Id, label: 'Intro alt', rationale: 'alt, for the light', ranges: [{ asset: otherId, in: 0, out: 2 }] },
        { scene: sc2Id, label: 'Ending v1', rationale: 'sd copy', ranges: [{ asset: sdId, in: 3, out: 6 }] },
        { scene: sc2Id, label: 'Ending alt', rationale: 'alt, for the light', ranges: [{ asset: otherId, in: 6, out: 8 }] },
      ],
    });
    assert.equal(br.status, 201, br.text);
    const [b1Id, , b2Id] = br.json.records.branches;
    assert.equal((await ownerPost(d, 'story_pick', { project: 'reel', choice: `versions:${sc1Id}`, option: b1Id })).status, 201);
    assert.equal((await ownerPost(d, 'story_pick', { project: 'reel', choice: `versions:${sc2Id}`, option: b2Id })).status, 201);

    const uses = filmUsesByAsset(store, 'reel');
    assert.ok(uses.has(hdId) && uses.has(sdId));
    assert.ok(uses.get(sdId).uses.some((u) => u.via_copy === hdId));

    const led1Res = await boardGet(d, '/api/board/ledger?project=reel&view=all&min_score=4');
    assert.equal(led1Res.status, 200, led1Res.text);
    const led1 = led1Res.json;
    assert.ok(led1.duplicate_uses.length >= 1, 'should detect duplicate across HD & SD copies');
    assert.equal(led1.duplicate_uses[0].cross_part, true);
    assert.equal(led1.duplicate_uses[0].via_linked_copy, true);
    assert.ok(led1.unused_moments.some((m) => m.asset === otherId));

    const verLed = (await boardGet(d, `/api/board/ledger?project=reel&view=version&version=${b1Id}`)).json;
    assert.equal(verLed.version_uses.length, 1);
    assert.equal(verLed.version_uses[0].asset, hdId);

    const claim = (asset, from_s, to_s, note) => store.addRangeFact(OWNER, 'reel', { asset, from_s, to_s, kind: 'moment_claim', label: sc2Id, value: { action: 'claim', scene: sc2Id, part: sc2Id, reason: note }, source: 'owner', note });
    const cl1 = claim(otherId, 1, 5, 'closing reserved');
    const clConflict = claim(sdId, 2, 5, 'Reserved for Ending');
    const led2 = (await boardGet(d, '/api/board/ledger?project=reel&view=all&min_score=4')).json;
    assert.equal(led2.claims.length, 2);
    assert.ok(!led2.unused_moments.some((m) => m.asset === otherId), 'claimed moment excluded from unused');
    assert.ok(led2.claim_conflicts.some((c) => c.claim_id === clConflict.id && c.used_by_scene === sc1Id), 'conflict caught across linked copies');

    store.addRangeFact(OWNER, 'reel', { asset: otherId, from_s: 1, to_s: 5, kind: 'moment_claim', label: sc2Id, value: { action: 'release', scene: sc2Id }, source: 'owner', supersedes: cl1.id, note: 'released' });
    const led3 = (await boardGet(d, '/api/board/ledger?project=reel&view=all&min_score=4')).json;
    assert.ok(led3.unused_moments.some((m) => m.asset === otherId));

    // Verify board coverage & door reads
    const covBoard = await boardGet(d, '/api/board/coverage?project=reel');
    assert.equal(covBoard.status, 200, covBoard.text);
    assert.equal(covBoard.json.total_videos, 3);

    const covDoor = await tool(d, laneTok, 'read', { uri: 'cut0://coverage/reel' });
    assert.equal(covDoor.status, 200, covDoor.text);
    assert.equal(covDoor.json.total_videos, 3);
    const copDoor = await tool(d, laneTok, 'read', { uri: 'cut0://copies/reel' });
    assert.equal(copDoor.status, 200, copDoor.text);
    assert.equal(copDoor.json.group_count, 1);
    const ledDoor = await tool(d, laneTok, 'read', { uri: 'cut0://ledger/reel?view=all&min_score=4' });
    assert.equal(ledDoor.status, 200, ledDoor.text);
    assert.equal(ledDoor.json.summary.cross_part_duplicates, 1);
  } finally {
    await d.stop();
  }
});
