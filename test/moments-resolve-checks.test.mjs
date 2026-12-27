import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, request, boardGet, ownerPost, bearer, mint, tool } from './helpers.mjs';
import { makeLibrary, IDS } from './fcp-library.mjs';
import { sequenceAssetId, mediaAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';

test('ranked moments score climax signals, filter by date/max_s/in_film, and enforce holds for agents', async () => {
  const dir = tmpDir('moments-8-1');
  const media = await makeMedia(path.join(dir, 'media'), ['clip2398.mov', 'clip30.mp4', 'clip25.mov']);
  const ids = {};
  for (const [k, f] of Object.entries(media)) ids[k] = (await contentId(f)).id;

  const d = await startTestDaemon('moments-d');
  try {
    d.store.createProject(DAEMON, { id: 'reel' });
    d.store.addFolder(DAEMON, 'reel', { path: path.join(dir, 'media') });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const aPeak = ids['clip30.mp4'];
    const aCalm = ids['clip25.mov'];
    const aUsed = ids['clip2398.mov'];
    d.store.recordAsset(probe, 'reel', { id: aPeak, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30' } });
    d.store.recordAsset(probe, 'reel', { id: aCalm, path: media['clip25.mov'], type: 'video', probe: { duration: 8, rate: '25' } });
    d.store.recordAsset(probe, 'reel', { id: aUsed, path: media['clip2398.mov'], type: 'video', probe: { duration: 6, rate: '24000/1001' } });

    const metaEnv = extractorActor('meta', 'ffprobe', 'test');
    const rMeta = d.store.startRun(metaEnv, 'reel', {});
    d.store.observe(rMeta, [
      { name: 'meta.taken', about: { asset: aPeak, in: null, out: null }, value: { time: '2025-06-05T14:00:00Z', day: '2025-06-05' } },
      { name: 'meta.taken', about: { asset: aCalm, in: null, out: null }, value: { time: '2025-06-05T15:00:00Z', day: '2025-06-05' } },
      { name: 'meta.taken', about: { asset: aUsed, in: null, out: null }, value: { time: '2025-06-10T10:00:00Z', day: '2025-06-10' } },
    ]);

    // Rich signals on aPeak: high motion, loud sound, laughter, faces, and spoken line around [2, 5].
    const runM = d.store.startRun(extractorActor('motion', 'ffmpeg', 'test'), 'reel', { asset: aPeak });
    d.store.observe(runM, [{ name: 'motion.ydif', value: { times: [0, 1, 2, 3, 4, 5, 6, 7], values: [0.3, 0.4, 9.5, 11.2, 8.8, 1.0, 0.2, 0.2] } }]);
    const runL = d.store.startRun(extractorActor('loudness', 'ffmpeg', 'test'), 'reel', { asset: aPeak });
    d.store.observe(runL, [{ name: 'loudness.momentary', value: { t0: 0, step: 0.5, values: [-35, -35, -35, -35, -10, -8, -9, -11, -12, -14, -32, -34] } }]);
    const runS = d.store.startRun(extractorActor('sound', 'SoundAnalysis', 'test'), 'reel', { asset: aPeak });
    d.store.observe(runS, [{ name: 'sound.windows', value: { windows: [{ t: 2, d: 2, speech: 0.9, top: [['laughter', 0.85], ['speech', 0.9]] }] } }]);
    const runV = d.store.startRun(extractorActor('vision', 'Vision', 'test'), 'reel', { asset: aPeak });
    d.store.observe(runV, [{ name: 'vision.frames', value: { frames: [{ t: 2, people: 3, faces: 2, aesthetics: 0.7 }, { t: 3, people: 3, faces: 2, aesthetics: 0.8 }] } }]);
    const runSp = d.store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), 'reel', { asset: aPeak, params: { muted: [], held: [] } });
    d.store.observe(runSp, [{ name: 'speech.text', about: { asset: aPeak, in: '2', out: '4' }, value: { text: 'SECRET PRIVATE JOKE LINE' }, text: 'SECRET PRIVATE JOKE LINE', class: 'P' }]);
    const runSegPeak = d.store.startRun(extractorActor('segment', 'cut0', 'test'), 'reel', { asset: aPeak });
    d.store.observe(runSegPeak, [
      { name: 'segment.moment', about: { asset: aPeak, in: '0', out: '8' }, value: { why: ['start'], speech: 0.5, loudness: -14, motion: 5 } },
    ]);

    // Low-energy segment on aCalm.
    const runSegCalm = d.store.startRun(extractorActor('segment', 'cut0', 'test'), 'reel', { asset: aCalm });
    d.store.observe(runSegCalm, [
      { name: 'segment.moment', about: { asset: aCalm, in: '0', out: '4' }, value: { why: ['start'], speech: 0, loudness: -38, motion: 0.2 } },
    ]);

    // Moment on aUsed, and put aUsed in the film via a picked branch so in_film=false excludes it.
    const runSegUsed = d.store.startRun(extractorActor('segment', 'cut0', 'test'), 'reel', { asset: aUsed });
    d.store.observe(runSegUsed, [
      { name: 'segment.moment', about: { asset: aUsed, in: '0', out: '3' }, value: { why: ['start'], speech: 0.8, loudness: -12, motion: 6 } },
    ]);
    const addSc = await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Intro' });
    assert.equal(addSc.status, 201, addSc.text);
    const story0 = await boardGet(d, '/api/board/story?project=reel');
    assert.equal(story0.status, 200, story0.text);
    const introId = story0.json.film.children.find((s) => s.name === 'Intro').id;
    const laneProp = await mint(d, 'lane-p', ['read', 'propose']);
    const br = await tool(d, laneProp, 'propose', {
      project: 'reel',
      branches: [
        { scene: introId, label: 'v1', rationale: 'use clip', ranges: [{ asset: aUsed, in: 0, out: 3 }] },
        { scene: introId, label: 'v2', rationale: 'alt calm', ranges: [{ asset: aCalm, in: 0, out: 2 }] },
      ],
    });
    assert.equal(br.status, 201, br.text);
    const brId = br.json.records.branches[0];
    const pick = await ownerPost(d, 'story_pick', { project: 'reel', choice: `versions:${introId}`, option: brId });
    assert.equal(pick.status, 201, pick.text);

    // Query with date filter, max_s=3 (forces peak sub-window slicing on 8 s segment!), in_film=false, sort=climax.
    const q = await boardGet(d, '/api/board/moments?project=reel&from=2025-06-01&to=2025-06-06&max_s=3&in_film=false&sort=climax&limit=5');
    assert.equal(q.status, 200, q.text);
    assert.equal(q.json.moments.length, 2);
    const top = q.json.moments[0];
    assert.equal(top.asset, aPeak);
    assert.ok(top.out_s - top.in_s <= 3.01, `expected sliced peak <= 3 s, got ${top.out_s - top.in_s}`);
    assert.ok(top.score > q.json.moments[1].score, `expected peak (${top.score}) > calm (${q.json.moments[1].score})`);
    assert.ok(top.why.includes('laughter'), JSON.stringify(top.why));
    assert.ok(top.why.includes('faces'), JSON.stringify(top.why));
    assert.ok(top.why.includes('line said'), JSON.stringify(top.why));
    assert.ok(!q.text.includes('SECRET PRIVATE JOKE LINE'), 'transcript text must never leak into moments why');

    // Without date filter, in_film=false still excludes aUsed while in_film=true returns only aUsed.
    const unused = await boardGet(d, '/api/board/moments?project=reel&in_film=false');
    assert.ok(!unused.json.moments.some((m) => m.asset === aUsed));
    const usedOnly = await boardGet(d, '/api/board/moments?project=reel&in_film=true');
    assert.equal(usedOnly.json.moments.length, 1);
    assert.equal(usedOnly.json.moments[0].asset, aUsed);

    // Agent access via cut0://moments/reel?... respects holds and never leaks Class P speech text.
    const lane = await mint(d, 'lane-m', ['read']);
    const ag1 = await request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent('cut0://moments/reel?in_film=false&max_s=3&sort=climax&limit=5')}`, { headers: bearer(lane) });
    assert.equal(ag1.status, 200, ag1.text);
    assert.equal(ag1.json.moments[0].asset, aPeak);
    assert.ok(!ag1.text.includes('SECRET PRIVATE JOKE LINE'));

    // Hold aPeak: agent moments must exclude aPeak completely.
    assert.equal((await ownerPost(d, 'hold', { project: 'reel', asset: aPeak, hold: true })).status, 201);
    const ag2 = await request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent('cut0://moments/reel?in_film=false')}`, { headers: bearer(lane) });
    assert.equal(ag2.status, 200);
    assert.ok(!ag2.json.moments.some((m) => m.asset === aPeak), 'held asset must be excluded from agent moments');
  } finally {
    await d.stop();
  }
});

test('resolve maps timecodes to clip/source/row/scene/version, and note op stores and returns the same resolution', async () => {
  const dir = tmpDir('resolve-8-2');
  const media = await makeMedia(path.join(dir, 'media'), ['clip2398.mov', 'clip30.mp4', 'still.jpg']);
  const files = { m1: media['clip2398.mov'], m2: media['clip30.mp4'], still: media['still.jpg'] };
  const ids = {};
  for (const [k, f] of Object.entries(files)) ids[k] = (await contentId(f)).id;
  const live = makeLibrary(path.join(dir, 'Cut.fcpbundle'), { media: files });
  const seq = sequenceAssetId(IDS.project);

  const d = await startTestDaemon('resolve-d');
  try {
    const imp = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, {
      method: 'POST', headers: bearer(d.leadToken), body: { project: 'cut', bundle: live },
    });
    assert.equal(imp.status, 201, imp.text);
    await d.ingest.idle();

    const filmRes = await ownerPost(d, 'film', {
      project: 'cut',
      parts: [{ name: 'Opening', current: seq, versions: [{ sequence: seq, label: 'v1', direction: 'First pass' }] }],
    });
    assert.equal(filmRes.status, 201, filmRes.text);
    const story = (await boardGet(d, '/api/board/story?project=cut')).json;
    const partId = story.film.children[0].id;
    const branchId = story.film.children[0].choices[0].options[0].branch;

    // Resolve t=1.0 s (clip c1: m1, source 2.002 to 4.004 s) and t="00:00:03.0" (clip c2: m2).
    const r1 = await boardGet(d, `/api/board/resolve?project=cut&sequence=${seq}&t=1.0`);
    assert.equal(r1.status, 200, r1.text);
    assert.equal(r1.json.asset, ids.m1);
    assert.equal(r1.json.row, IDS.c1);
    assert.equal(r1.json.row_index, 1);
    assert.equal(r1.json.scene, partId);
    assert.equal(r1.json.version, branchId);
    assert.ok(Math.abs(r1.json.source_in_s - 2.002) < 0.01, JSON.stringify(r1.json));
    assert.ok(Math.abs(r1.json.source_out_s - 4.004) < 0.01, JSON.stringify(r1.json));

    const r2 = await boardGet(d, `/api/board/resolve?project=cut&sequence=film&t=${encodeURIComponent('00:00:03.0')}`);
    assert.equal(r2.status, 200, r2.text);
    assert.equal(r2.json.asset, ids.m2);
    assert.equal(r2.json.row, IDS.c2);
    assert.equal(r2.json.row_index, 2);

    // Owner op `note` stores the note and returns the exact resolution.
    const noteRes = await ownerPost(d, 'note', { project: 'cut', sequence: seq, t: '00:00:03.0', text: 'Trim the head of this pan.' });
    assert.equal(noteRes.status, 201, noteRes.text);
    assert.equal(noteRes.json.resolution.asset, ids.m2);
    assert.equal(noteRes.json.resolution.row, IDS.c2);
    assert.equal(noteRes.json.resolution.scene, partId);
    assert.equal(noteRes.json.resolution.version, branchId);
    assert.equal(noteRes.json.notes.length, 1);
    assert.equal(noteRes.json.notes[0].text, 'Trim the head of this pan.');

    // Agent cut0://resolve respects holds.
    const lane = await mint(d, 'lane-r', ['read']);
    const agOk = await request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent(`cut0://resolve/cut/${seq}?t=3`)}`, { headers: bearer(lane) });
    assert.equal(agOk.status, 200, agOk.text);
    assert.equal(agOk.json.asset, ids.m2);

    assert.equal((await ownerPost(d, 'hold', { project: 'cut', asset: ids.m2, hold: true })).status, 201);
    const agHeld = await request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent(`cut0://resolve/cut/${seq}?t=3`)}`, { headers: bearer(lane) });
    assert.equal(agHeld.status, 200, agHeld.text);
    assert.equal(agHeld.json.withheld, 'held');
    assert.equal(agHeld.json.asset, null);
    assert.equal(agHeld.json.row, null);
  } finally {
    await d.stop();
  }
});

test('per-version cut checks detect all six findings, cross-film duplicates, and surface on story options', async () => {
  const dir = tmpDir('checks-8-3');
  const d = await startTestDaemon('checks-d');
  try {
    d.store.createProject(DAEMON, { id: 'edit' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const aPhone = 'a1111111111111111';
    const aCam = 'a2222222222222222';
    const aSong1 = 'a3333333333333333';
    const aSong2 = 'a4444444444444444';
    const seq1 = 'a5555555555555555';
    const seq2 = 'a6666666666666666';

    d.store.recordAsset(probe, 'edit', { id: aPhone, path: path.join(dir, 'phone.mov'), type: 'video', probe: { duration: 20, rate: '25', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'edit', { id: aCam, path: path.join(dir, 'cam.mpg'), type: 'video', probe: { duration: 20, rate: '25', width: 720, height: 480 } });
    d.store.recordAsset(probe, 'edit', { id: aSong1, path: path.join(dir, 'song1.mp3'), type: 'audio', probe: { duration: 60 } });
    d.store.recordAsset(probe, 'edit', { id: aSong2, path: path.join(dir, 'song2.mp3'), type: 'audio', probe: { duration: 60 } });
    d.store.recordAsset(probe, 'edit', { id: seq1, path: 'fcp://library/l1/project/p1', reference: true, type: 'sequence', probe: { duration: 12, duration_exact: '12', rate: '25' } });
    d.store.recordAsset(probe, 'edit', { id: seq2, path: 'fcp://library/l1/project/p2', reference: true, type: 'sequence', probe: { duration: 4, duration_exact: '4', rate: '25' } });

    // Camera metadata: iPhone vs Sony camcorder.
    const rMeta = d.store.startRun(extractorActor('meta', 'ffprobe', 'test'), 'edit', {});
    d.store.observe(rMeta, [
      { name: 'meta.camera', about: { asset: aPhone, in: null, out: null }, value: { make: 'Apple', model: 'iPhone 15 Pro' } },
      { name: 'meta.camera', about: { asset: aCam, in: null, out: null }, value: { make: 'Sony', model: 'DCR-TRV' } },
    ]);

    // Low energy on aCam [0, 4] (where song1 drop lands!).
    const rMot = d.store.startRun(extractorActor('motion', 'ffmpeg', 'test'), 'edit', { asset: aCam });
    d.store.observe(rMot, [{ name: 'motion.ydif', value: { times: [0, 1, 2, 3, 4], values: [0.1, 0.1, 0.2, 0.1, 0.1] } }]);
    const rLoud = d.store.startRun(extractorActor('loudness', 'ffmpeg', 'test'), 'edit', { asset: aCam });
    d.store.observe(rLoud, [{ name: 'loudness.momentary', value: { t0: 0, step: 0.5, values: [-36, -36, -36, -36, -36, -36, -36, -36] } }]);

    // Song 1 drop at source 5 s -> film 5 s (inside aCam shot [4, 8]!).
    const rMus = d.store.startRun(extractorActor('music', 'cut0', 'test'), 'edit', { asset: aSong1, params: { muted: [], held: [] } });
    d.store.observe(rMus, [
      { name: 'music.beats', value: { beats: [1, 2, 3, 4, 5, 6], downbeats: [1, 5] } },
      { name: 'music.mark', about: { asset: aSong1, in: '5', out: '5' }, value: { kind: 'drop' } },
    ]);

    // FCP read placing:
    // seq1 (12 s):
    //   [0, 2]: aPhone 0..2
    //   [2, 4]: aPhone 0..2 (adjacent same moment + intra-version duplicate!)
    //   [4, 8]: aCam 0..4 (camera clash iPhone -> Sony with no transition/bridge + weak drop pick at 5 s!)
    //   [8, 10]: gap (placeholder in done version!)
    //   [10, 12]: aPhone 10..12 (cross-film duplicate with seq2!)
    //   audio lane -1 [0, 6]: aSong1 with quick fadeOutOffset=1.0
    //   audio lane -1 [6.5, 12]: aSong2 with quick fadeInOffset=0.8 (quick fade-out then fade-in!)
    //   marker todo at 9 s (placeholder marker!)
    const fcpRun = d.store.startRun(extractorActor(EXTRACTOR, TOOL, 'test'), 'edit', { params: { library: 'l1', files: 4 } });
    d.store.observe(fcpRun, [
      { name: 'fcp.sequence', about: { asset: seq1, in: null, out: null }, value: { project: 'p1', frame_size: [1920, 1080], fps: 25, frame_duration: '1/25', duration: 12 } },
      { name: 'fcp.placement', about: { asset: seq1, in: '0', out: '2' }, value: { item: 'i1', kind: 'clip', lane: 0, connected_to: null, sources: [], files: [`cut0://range/${aPhone}/0-2`], roles: ['video'], enabled: true } },
      { name: 'fcp.placement', about: { asset: seq1, in: '2', out: '4' }, value: { item: 'i2', kind: 'clip', lane: 0, connected_to: null, sources: [], files: [`cut0://range/${aPhone}/0-2`], roles: ['video'], enabled: true } },
      { name: 'fcp.placement', about: { asset: seq1, in: '4', out: '8' }, value: { item: 'i3', kind: 'clip', lane: 0, connected_to: null, sources: [], files: [`cut0://range/${aCam}/0-4`], roles: ['video'], enabled: true } },
      { name: 'fcp.placement', about: { asset: seq1, in: '8', out: '10' }, value: { item: 'i4', kind: 'gap', lane: 0, connected_to: null, sources: [], files: [], roles: [], enabled: true } },
      { name: 'fcp.placement', about: { asset: seq1, in: '10', out: '12' }, value: { item: 'i5', kind: 'clip', lane: 0, connected_to: null, sources: [], files: [`cut0://range/${aPhone}/10-12`], roles: ['video'], enabled: true } },
      { name: 'fcp.placement', about: { asset: seq1, in: '0', out: '6' }, value: { item: 's1', kind: 'clip', lane: -1, connected_to: 'i1', sources: [], files: [`cut0://range/${aSong1}/0-6`], roles: ['music'], enabled: true } },
      { name: 'fcp.audio_fades', about: { asset: seq1, in: '0', out: '6' }, value: { item: 's1', fadeOutOffset: 1.0 } },
      { name: 'fcp.placement', about: { asset: seq1, in: '13/2', out: '12' }, value: { item: 's2', kind: 'clip', lane: -1, connected_to: 'i3', sources: [], files: [`cut0://range/${aSong2}/0-11/2`], roles: ['music'], enabled: true } },
      { name: 'fcp.audio_fades', about: { asset: seq1, in: '13/2', out: '12' }, value: { item: 's2', fadeInOffset: 0.8 } },
      { name: 'fcp.marker', about: { asset: seq1, in: '9', out: '9' }, value: { marker: 'mk1', kind: 'todo' } },
      { name: 'fcp.marker_text', about: { asset: seq1, in: '9', out: '9' }, value: { marker: 'mk1', text: 'PLACEHOLDER SECRET TEXT' }, text: 'PLACEHOLDER SECRET TEXT', class: 'P' },

      // seq2 (Part 2): reuses aPhone 10..12 (cross-film duplicate!)
      { name: 'fcp.sequence', about: { asset: seq2, in: null, out: null }, value: { project: 'p2', frame_size: [1920, 1080], fps: 25, frame_duration: '1/25', duration: 4 } },
      { name: 'fcp.placement', about: { asset: seq2, in: '0', out: '4' }, value: { item: 'j1', kind: 'clip', lane: 0, connected_to: null, sources: [], files: [`cut0://range/${aPhone}/10-14`], roles: ['video'], enabled: true } },
    ]);

    const laid = await ownerPost(d, 'film', {
      project: 'edit',
      parts: [
        { name: 'Part 1', current: seq1, versions: [{ sequence: seq1, label: 'v1', direction: 'Main pass', state: 'done' }] },
        { name: 'Part 2', current: seq2, versions: [{ sequence: seq2, label: 'v1', direction: 'Outro', state: 'building' }] },
      ],
    });
    assert.equal(laid.status, 201, laid.text);

    for (const measure of ['footage.repeat', 'clip.adjacent', 'music.drop_energy', 'music.fade_cut', 'camera.clash', 'placeholder.done']) {
      assert.equal((await ownerPost(d, 'check', { project: 'edit', measure, text: `rule for ${measure}` })).status, 201);
    }

    const story = (await boardGet(d, '/api/board/story?project=edit')).json;
    const part1Opt = story.film.children[0].choices[0].options[0];
    const b1 = part1Opt.branch;

    // Story read surfaces per-version checks right on the part's option!
    assert.ok(part1Opt.checks && part1Opt.checks.count >= 6, JSON.stringify(part1Opt.checks));

    // Per-version continuity read detects ALL 6 checks.
    const chk = await boardGet(d, `/api/board/continuity?project=edit&version=${b1}`);
    assert.equal(chk.status, 200, chk.text);
    const kinds = new Set(chk.json.findings.map((f) => f.check));
    for (const expected of ['duplicate_footage', 'adjacent_same_moment', 'weak_drop_pick', 'song_fade_cut', 'camera_clash', 'placeholder_done']) {
      assert.ok(kinds.has(expected), `missing expected check ${expected} in ${JSON.stringify([...kinds])}`);
    }
    // Cross-film duplicate against Part 2 was caught while checking Part 1's version!
    assert.ok(chk.json.duplicate_footage.some((x) => !x.same_scene), 'expected cross-film duplicate against Part 2');
    // Placeholder check caught both the gap and the todo marker on the done version.
    assert.ok(chk.json.placeholder_done.some((x) => x.placeholder_kind === 'gap'));
    assert.ok(chk.json.placeholder_done.some((x) => x.placeholder_kind === 'marker'));

    // Agent cut0://continuity/edit?version=b1 enforces Class P (never leaks marker text) and holds.
    const lane = await mint(d, 'lane-c', ['read']);
    const ag = await request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent(`cut0://continuity/edit?version=${b1}`)}`, { headers: bearer(lane) });
    assert.equal(ag.status, 200, ag.text);
    assert.ok(!ag.text.includes('PLACEHOLDER SECRET TEXT'), 'Class P marker text must not leak to agent');
    assert.ok(ag.json.placeholder_done.some((x) => x.placeholder_kind === 'marker'), 'todo marker finding stays visible without Class P text');

    // Hold aCam: weak_drop_pick and camera_clash touching aCam must disappear for the agent.
    assert.equal((await ownerPost(d, 'hold', { project: 'edit', asset: aCam, hold: true })).status, 201);
    const agHeld = await request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent(`cut0://continuity/edit?version=${b1}`)}`, { headers: bearer(lane) });
    assert.equal(agHeld.status, 200);
    assert.equal(agHeld.json.camera_clash.length, 0, 'held camera clash must not leak to agent');
    assert.equal(agHeld.json.weak_drop_pick.length, 0, 'held weak drop pick must not leak to agent');
  } finally {
    await d.stop();
  }
});
