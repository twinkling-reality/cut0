import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startTestDaemon, boardGet, ownerPost, mint, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { runExportChecks, buildPlainExportFindings } from '../src/export-checks.mjs';

test('ordered shots storyboard with portrait 16:9 crop + verbatim timecode note by part name', async () => {
  const d = await startTestDaemon('p3-shots-notes');
  try {
    const store = d.store;
    store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const vertId = 'a0000000000000021';
    const wideId = 'a0000000000000022';
    // Portrait 9:16 phone clip
    store.recordAsset(probe, 'reel', {
      id: vertId, path: '/media/portrait.mov', type: 'video',
      probe: { duration: 10, width: 1080, height: 1920, fps: 23.976, rate: '24000/1001', audio: 'aac' },
    });
    // Landscape 16:9 clip
    store.recordAsset(probe, 'reel', {
      id: wideId, path: '/media/wide.mov', type: 'video',
      probe: { duration: 10, width: 1920, height: 1080, fps: 23.976, rate: '24000/1001', audio: 'aac' },
    });

    // A face in the upper third, as the picture step writes it: [x, y, w, h] from the top left (top 0.15, centre 0.25)
    const rv = store.startRun(extractorActor('vision', 'cut0-extract', '6'), 'reel', { asset: vertId });
    store.observe(rv, [
      {
        name: 'vision.frames',
        about: { asset: vertId },
        value: {
          frames: [
            { t: 2, faces: 1, people: 1, aesthetics: 0.7, face_boxes: [{ box: [0.35, 0.15, 0.3, 0.2] }] },
            { t: 3, faces: 1, people: 1, aesthetics: 0.9, face_boxes: [{ box: [0.35, 0.15, 0.3, 0.2] }] },
          ],
        },
      },
      { name: 'motion.ydif', about: { asset: vertId }, value: { times: [1, 2, 3, 4], values: [1, 2, 9.5, 2] } },
    ]);

    assert.equal((await ownerPost(d, 'scene', { project: 'reel', action: 'add', name: 'Part Two' })).status, 201);
    const story0 = await boardGet(d, '/api/board/story?project=reel');
    const partTwoId = story0.json.film.children.find((s) => s.name === 'Part Two').id;
    const laneTok = await mint(d, 'editor', ['read', 'propose']);
    const br = await tool(d, laneTok, 'propose', {
      project: 'reel',
      branches: [
        {
          scene: partTwoId,
          label: 'Part Two v1',
          rationale: 'two shots',
          ranges: [
            { asset: vertId, in: 1, out: 5 },
            { asset: wideId, in: 0, out: 4 },
          ],
        },
        { scene: partTwoId, label: 'Part Two alt', rationale: 'alt', ranges: [{ asset: wideId, in: 4, out: 8 }] },
      ],
    });
    assert.equal(br.status, 201, br.text);
    const b1Id = br.json.records.branches[0];
    assert.equal((await ownerPost(d, 'story_pick', { project: 'reel', choice: `versions:${partTwoId}`, option: b1Id })).status, 201);

    // Board + door shots read
    const shBoard = await boardGet(d, `/api/board/shots?project=reel&version=${b1Id}`);
    assert.equal(shBoard.status, 200, shBoard.text);
    assert.equal(shBoard.json.total_shots, 2);
    assert.equal(shBoard.json.portrait_shots, 1);
    const s1 = shBoard.json.shots[0];
    assert.equal(s1.index, 1);
    assert.equal(s1.clip, vertId);
    assert.ok(Math.abs(s1.source_in_s - 1) <= 0.05, `expected ~1s, got ${s1.source_in_s}`);
    assert.ok(Math.abs(s1.source_out_s - 5) <= 0.05, `expected ~5s, got ${s1.source_out_s}`);
    assert.equal(s1.film_in_frame, 0);
    assert.ok(s1.film_out_frame > 90 && s1.film_out_frame <= 100);
    assert.ok(s1.action_frame_s >= 2.2 && s1.action_frame_s <= 3.8, `expected peak near 3s, got ${s1.action_frame_s}`);
    assert.equal(typeof s1.sample_still.of.in, 'number');
    assert.equal(typeof s1.sample_still.of.out, 'number');
    assert.equal(s1.crop.mode, 'fill_16x9_band');
    assert.equal(s1.crop.portrait, true);
    assert.equal(s1.crop.anchor_source, 'face_boxes');
    assert.equal(s1.crop.faces_in_band, true);
    assert.ok(s1.crop.band_center_y < 0.35, `expected band anchored on upper face, got ${s1.crop.band_center_y}`);

    const s2 = shBoard.json.shots[1];
    assert.equal(s2.index, 2);
    assert.equal(s2.crop.mode, 'fit_16x9');
    assert.equal(s2.crop.portrait, false);

    // Door shots read works by part name too!
    const shDoor = await tool(d, laneTok, 'read', { uri: 'cut0://shots/reel/Part%20Two' });
    assert.equal(shDoor.status, 200, shDoor.text);
    assert.equal(shDoor.json.total_shots, 2);

    // Resolve timecode by part name "Part Two" & store verbatim owner note against that version
    const resPart = await boardGet(d, '/api/board/resolve?project=reel&part=Part%20Two&t=0:02');
    assert.equal(resPart.status, 200, resPart.text);
    assert.equal(resPart.json.clip, vertId);
    assert.equal(resPart.json.version, b1Id);
    assert.equal(resPart.json.shot.index, 1);
    assert.ok(Math.abs(resPart.json.shot.source_at_s - 3) <= 0.05, `expected ~3s, got ${resPart.json.shot.source_at_s}`);

    const verbatimText = '  dont cut her head off here, hold 6 more frames  ';
    const noteRes = await ownerPost(d, 'note', { project: 'reel', part: 'Part Two', t: '0:02', text: verbatimText });
    assert.equal(noteRes.status, 201, noteRes.text);
    assert.equal(noteRes.json.resolution.version, b1Id);
    assert.equal(noteRes.json.resolution.clip, vertId);
    assert.equal(noteRes.json.resolution.shot.index, 1);
    assert.equal(noteRes.json.notes[0].text, verbatimText, 'note must be stored word for word');
  } finally {
    await d.stop();
  }
});

test('export checks detect silent stretches, black frames, loudness, and deduplicated plain sentences', async () => {
  const d = await startTestDaemon('p3-export-checks');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-exp-'));
  try {
    const store = d.store;
    store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    // Synthesize a 6s MP4: 0-2s blue + 440Hz tone, 2-4s black + silence, 4-6s green + 440Hz tone
    const mp4 = path.join(tmp, 'export.mp4');
    execFileSync('ffmpeg', [
      '-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=2:r=24',
      '-f', 'lavfi', '-i', 'sine=f=440:d=2',
      '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=2:r=24',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=2',
      '-f', 'lavfi', '-i', 'color=c=green:s=320x180:d=2:r=24',
      '-f', 'lavfi', '-i', 'sine=f=440:d=2',
      '-filter_complex', '[0:v][1:a][2:v][3:a][4:v][5:a]concat=n=3:v=1:a=1[v][a]',
      '-map', '[v]', '-map', '[a]',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      mp4,
    ]);

    const rep = await runExportChecks(store, 'reel', { exportId: 'x99', file: mp4 });
    assert.equal(rep.measured_file, true);
    assert.ok(rep.silent_stretches.length >= 1, `expected silent stretch, got ${JSON.stringify(rep.silent_stretches)}`);
    assert.ok(rep.black_frames.length >= 1, `expected black frames, got ${JSON.stringify(rep.black_frames)}`);
    assert.equal(typeof rep.loudness.integrated_lufs, 'number');
    assert.ok(rep.loudness.windows.length >= 4);
    assert.equal(rep.total, rep.findings.length, 'total must match deduplicated findings length');

    for (const f of rep.findings) {
      assert.match(f.time, /^\d+:\d{2}$/, `expected M:SS time, got ${f.time}`);
      assert.ok(!/\ba[0-9a-f]{16}\b/.test(f.sentence), `no raw clip IDs in plain sentence: ${f.sentence}`);
      assert.ok(!/LUFS/i.test(f.sentence), `no LUFS jargon in plain sentence: ${f.sentence}`);
    }

    // Subsequent board read serves persisted measured report cleanly!
    const boardRep = await boardGet(d, '/api/board/export-checks?project=reel&export=x99');
    assert.equal(boardRep.status, 200, boardRep.text);
    assert.equal(boardRep.json.measured_file, true);
    assert.equal(boardRep.json.total, rep.total);

    // Deduplication check: overlapping black_frames + timeline gap at same time produce 1 finding, never 2!
    const dedup = buildPlainExportFindings({
      measured: { black_frames: [{ from_s: 84, to_s: 86, duration_s: 2 }], silent_stretches: [] },
      cont: { gaps: [{ film_in_s: 84.1, duration_s: 1.9 }], loudness_jumps: [], beat_sync: { off_beat_cuts: [] }, mid_word_cut: [], song_fade_cut: [] },
    });
    assert.equal(dedup.length, 1);
    assert.equal(dedup[0].time, '1:24');
  } finally {
    await d.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
