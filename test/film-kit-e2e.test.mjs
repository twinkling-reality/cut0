// Phase 3 verification:
// 1. Real-data read-only dry run (gated on CUT0_REAL_FILM_DIR, ZERO writes to the source repo).
// 2. Complete synthetic film lifecycle E2E:
//    kit init -> story & songs agreed -> synthetic clips/audio/stills ingested -> draft cut ->
//    kit preview + < 30 MB phone MP4 -> mobile tap-to-note feedback in headless Chrome (390x844) ->
//    second cut with declared-change enforcement + --sent --told -> kit export + frame/audio
//    verification -> voice cleanup + stabilize + smart 9:16 vertical social cut + contact/crop/credits sheets!
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { CHROME, launchChrome } from './cdp.mjs';
import { makeMedia, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { probeMedia } from '../src/kit/render-part.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';
import { buildKitPreview, inspectFilmKit, PHONE_MAX_BYTES } from '../src/kit/preview.mjs';
import { buildKitExport } from '../src/kit/export.mjs';
import {
  voiceClean,
  stabilizeClip,
  smartVerticalCrop,
  buildContactSheet,
  buildCropSheet,
  buildCreditsPhotoTable,
} from '../src/kit/helpers.mjs';

const REAL_DIR = process.env.CUT0_REAL_FILM_DIR || '';
const BIN = path.resolve(new URL('../bin/cut0.mjs', import.meta.url).pathname);

test('Phase 3 real-data read-only dry run: kit inspect reads manifest, declared diff, and neutral repeats without modifying repo', { skip: !REAL_DIR || !fs.existsSync(REAL_DIR) }, () => {
  const beforeStatus = execFileSync('git', ['-C', REAL_DIR, 'status', '--porcelain'], { encoding: 'utf8' });
  const info = inspectFilmKit(REAL_DIR);
  assert.ok(info.manifest && info.manifest.part_count >= 5, `expected multi-part manifest, got ${info.manifest?.part_count}`);
  assert.ok(info.manifest.total_frames > 10000);
  assert.ok(info.sent_count >= 5);
  assert.ok(info.compare && typeof info.compare.counts.total_changes === 'number');
  assert.equal(info.repeats.status, 'measured', 'repeats must stay neutral without standing owner rule');

  // Verify CLI inspect --json runs cleanly too
  const cliOut = execFileSync(process.execPath, [BIN, 'kit', 'inspect', REAL_DIR, '--json'], { encoding: 'utf8' });
  const parsed = JSON.parse(cliOut);
  assert.equal(parsed.manifest.total_frames, info.manifest.total_frames);
  assert.equal(parsed.sent_count, info.sent_count);

  const afterStatus = execFileSync('git', ['-C', REAL_DIR, 'status', '--porcelain'], { encoding: 'utf8' });
  assert.equal(afterStatus, beforeStatus, 'real film directory must remain completely untouched');
});

test('Phase 3 complete synthetic film lifecycle: init -> story -> preview -> phone note -> declared cut -> export+verify -> all helpers', async (t) => {
  const dir = tempDir('cut0-kit-e2e-');
  const workDir = path.join(dir, 'my-next-film');
  const mediaDir = path.join(dir, 'footage');
  fs.mkdirSync(mediaDir, { recursive: true });

  // 1. Scaffold new film via real CLI `cut0 kit init`
  const initRaw = execFileSync(process.execPath, [
    BIN, 'kit', 'init', workDir,
    '--fps', '24',
    '--parts', 'Opening,Finale',
    '--title', 'Synthetic Next Film',
    '--project', 'kitfilm',
    '--json',
  ], { encoding: 'utf8' });
  const initOut = JSON.parse(initRaw);
  assert.equal(initOut.rate, '24');
  assert.equal(initOut.parts.length, 2);
  for (const rel of [
    'cut0.project.json',
    'film/v1/FILM.tsv',
    'film/v1/OPENING.tsv',
    'film/v1/FINALE.tsv',
    'film/v1/PIECES.tsv',
    'film/v1/LIKED.tsv',
    'film/v1/REJECTED.tsv',
  ]) {
    assert.ok(fs.existsSync(path.join(workDir, rel)), `missing scaffolded file ${rel}`);
  }

  // 2. Create synthetic clips, audio, and still photo, start daemon, ingest, and agree Story & Songs
  const media = await makeMedia(mediaDir, ['clip30.mp4', 'clip25.mov', 'tone.wav', 'still.jpg']);
  const clip1 = media['clip30.mp4'];
  const clip2 = media['clip25.mov'];
  const song1 = media['tone.wav'];
  const photo1 = media['still.jpg'];

  const d = await startTestDaemon('kit-e2e', {
    dataDir: path.join(dir, 'data'),
    keyDir: path.join(dir, 'keys'),
    footage: [mediaDir],
    workFolders: false,
    claudeCode: false,
    fcpWatch: false,
  });
  t.after(async () => { await d.stop(); });

  const ing = await tool(d, d.leadToken, 'ingest', { project: 'kitfilm', folder: mediaDir, title: 'Synthetic Next Film' });
  assert.equal(ing.status, 200, ing.text);
  await waitFor(() => d.store.listAssets('kitfilm').length >= 4, 15000);
  const assets = d.store.listAssets('kitfilm');
  const videoAsset1 = assets.find((a) => a.type === 'video' && a.path?.endsWith('clip30.mp4')) ?? assets.find((a) => a.type === 'video');
  const audioAsset1 = assets.find((a) => a.type === 'audio');
  const stillAsset1 = assets.find((a) => a.type === 'image');

  // Seed vision.frames face/subject tracking on videoAsset1 + stillAsset1 for smart 9:16 crop & credits table
  const vRun = d.store.startRun(extractorActor('vision'), 'kitfilm', { asset: videoAsset1.id });
  d.store.observe(vRun, [
    {
      name: 'vision.frames',
      about: { asset: videoAsset1.id },
      value: {
        frames: [
          { t: 0.0, face_boxes: [[0.15, 0.2, 0.2, 0.3]] },
          { t: 0.5, face_boxes: [[0.35, 0.2, 0.2, 0.3]] },
          { t: 1.0, face_boxes: [[0.62, 0.2, 0.2, 0.3]] },
          { t: 1.5, face_boxes: [[0.72, 0.2, 0.2, 0.3]] },
        ],
      },
    },
    {
      name: 'vision.faces',
      about: { asset: stillAsset1.id },
      value: {
        frames: [{ t: 0, faces: [{ box: [0.65, 0.15, 0.22, 0.28], capture_quality: 0.9 }] }],
      },
    },
  ]);

  // Register project format pointing to our kit workDir
  saveProjectFormat(d.store, DAEMON, 'kitfilm', {
    project_root: workDir,
    manifest: { path: 'film/v1/FILM.tsv' },
    parts_dir: 'film/v1',
    sent_dir: 'film/v1/sent',
    last_sent_file: 'film/v1/LAST-SENT.txt',
    previews_dir: 'renders',
    fps: '24',
    delivery: { mode: 'kit', tool: 'cut0 kit export' },
  });

  // Owner agrees on Story & Songs Plan first
  const spRes = await ownerPost(d, 'story_plan', {
    project: 'kitfilm',
    premise: 'A crisp two-part synthetic showcase moving from wide intro into a clean still finale.',
    parts: [
      { order: 1, name: 'Opening', role: 'Intro movement', feel: 'Bright and brisk' },
      { order: 2, name: 'Finale', role: 'Closing still', feel: 'Calm finish' },
    ],
    songs: [{ asset: audioAsset1.id, title: 'Synthetic Bed', part: 'Opening', feel: 'Steady tone' }],
  });
  assert.equal(spRes.status, 201, spRes.text);

  // 3. Author draft cut TSVs (24 fps: 2.0 s opening with dissolve + audio bed, 1.5 s finale with clip + photo)
  const hdr = EDIT_TABLE_COLUMNS.join('\t');
  const mkRow = (o) => EDIT_TABLE_COLUMNS.map((c) => o[c] ?? '').join('\t');

  fs.writeFileSync(path.join(workDir, 'film/v1/OPENING.tsv'), [
    hdr,
    mkRow({ kind: 'pic', row: 'O1', media: 'clip30.mp4', file: clip1, src_in: 0, src_out: 1.0, rec_in: 0, rec_out: 24, lane: 0, level_db: -6, framing: 'fill', scale: 100, speed: 100, trans_out: 'dissolve:6', role: 'video', note: 'Opening wide' }),
    mkRow({ kind: 'pic', row: 'O2', media: 'clip25.mov', file: clip2, src_in: 0, src_out: 1.0, rec_in: 24, rec_out: 48, lane: 0, level_db: -6, framing: 'fit', scale: 100, speed: 100, trans_out: 'cut', role: 'video', note: 'Second angle' }),
    mkRow({ kind: 'snd', row: 'M1', media: 'tone.wav', file: song1, src_in: 0, src_out: 2.0, rec_in: 0, rec_out: 48, lane: -1, level_db: -14, fade_in: 4, fade_out: 6, role: 'music', note: 'Music bed' }),
  ].join('\n') + '\n', 'utf8');

  fs.writeFileSync(path.join(workDir, 'film/v1/FINALE.tsv'), [
    hdr,
    mkRow({ kind: 'pic', row: 'F1', media: 'still.jpg', file: photo1, src_in: 0, src_out: 1.5, rec_in: 0, rec_out: 36, lane: 0, level_db: -96, framing: 'fill', scale: 105, speed: 100, trans_out: 'cut', role: 'photo', note: 'Closing photo' }),
    mkRow({ kind: 'snd', row: 'M2', media: 'tone.wav', file: song1, src_in: 2.0, src_out: 3.5, rec_in: 0, rec_out: 36, lane: -1, level_db: -16, fade_out: 8, role: 'music', note: 'Tail fade' }),
  ].join('\n') + '\n', 'utf8');

  // 4. Build cut-v1 preview + < 30 MB phone MP4 + mark sent in cut0!
  const v1 = await buildKitPreview(workDir, {
    name: 'cut-v1',
    sent: true,
    told: 'First synthetic draft with Opening dissolve and Finale still.',
    store: d.store,
    project: 'kitfilm',
  });
  assert.equal(v1.total_frames, 84);
  assert.ok(fs.existsSync(v1.preview.path));
  assert.ok(fs.existsSync(v1.phone.path));
  assert.ok(v1.phone.size_bytes > 0 && v1.phone.size_bytes < PHONE_MAX_BYTES, 'phone MP4 must be under 30 MB');
  assert.equal(v1.phone.under_30mb, true);
  assert.equal(v1.rule_failures.length, 0, 'no hardcoded failures without standing owner rule');
  assert.equal(v1.measurements.repeats.status, 'measured');
  assert.ok(fs.existsSync(path.join(workDir, 'film/v1/sent/cut-v1/OPENING.tsv')));
  assert.ok(fs.existsSync(path.join(workDir, 'film/v1/LAST-SENT.txt')));

  // 5. Mobile tap-to-note feedback on cut-v1 phone MP4 in headless Chrome (390x844)!
  if (fs.existsSync(CHROME) && process.env.CUT0_TEST_CHROME !== '0') {
    const chrome = await launchChrome();
    t.after(() => chrome.close());
    const tab = await chrome.tab();
    const errors = [];
    tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    tab.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await tab.navigate(d.bootstrap);
    const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
    const wait = async (js, ms = 15000) => {
      for (let i = 0; i < ms / 100; i++) {
        const v = await ev(js).catch(() => null);
        if (v) return v;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`timed out: ${js}; errors: ${errors.join(' | ')}`);
    };
    await wait('return !!document.querySelector(".phone-dock")');
    const base = new URL(d.bootstrap).origin;
    await tab.navigate(`${base}/?project=kitfilm&view=watch&version=cut-v1`);
    await wait('return !!document.querySelector("[data-testid=watch-video]") && !!document.querySelector("[data-testid=tap-to-note-btn]")');
    await ev('const v = document.querySelector("[data-testid=watch-video]"); if (v) v.currentTime = 0.5;');
    await new Promise((r) => setTimeout(r, 150));
    await ev('document.querySelector("[data-testid=tap-to-note-btn]").click();');
    await wait('return (document.querySelector("[data-testid=resolved-shot]")?.textContent || "").includes("Row O1")');
    await ev('document.querySelector("[data-chip=keep]").click(); const ta = document.querySelector("[data-testid=watch-note-input]"); ta.value = "Keep opening wide shot"; ta.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("[data-testid=watch-save-btn]").click();');
    await wait('return (document.querySelector("[data-testid=watch-pin-count]")?.textContent || "").startsWith("1 saved pin")');
    const overflow = await ev('return document.documentElement.scrollWidth - window.innerWidth');
    assert.ok(overflow <= 2, `mobile watch overflow ${overflow}px`);
    assert.deepEqual(errors, []);
  }

  // 6. Second cut (cut-v2): verify declared-change contract rejects undeclared edit, then passes when declared!
  fs.writeFileSync(path.join(workDir, 'film/v1/FINALE.tsv'), [
    hdr,
    mkRow({ kind: 'pic', row: 'F1', media: 'still.jpg', file: photo1, src_in: 0, src_out: 1.0, rec_in: 0, rec_out: 24, lane: 0, level_db: -96, framing: 'fill', scale: 110, speed: 100, trans_out: 'cut', role: 'photo', note: 'Tightened closing photo' }),
    mkRow({ kind: 'pic', row: 'F2', media: 'clip30.mp4', file: clip1, src_in: 0.2, src_out: 0.7, rec_in: 24, rec_out: 36, lane: 0, level_db: -6, framing: 'fill', scale: 100, speed: 100, trans_out: 'cut', role: 'video', note: 'Added closing button' }),
    mkRow({ kind: 'snd', row: 'M2', media: 'tone.wav', file: song1, src_in: 2.0, src_out: 3.5, rec_in: 0, rec_out: 36, lane: -1, level_db: -16, fade_out: 8, role: 'music', note: 'Tail fade' }),
  ].join('\n') + '\n', 'utf8');

  // Undeclared change in Finale while only declaring Opening MUST fail!
  await assert.rejects(
    () => buildKitPreview(workDir, {
      name: 'cut-v2',
      declared: 'Opening',
      sent: true,
      told: 'Only touched opening',
      store: d.store,
      project: 'kitfilm',
    }),
    /changed since cut-v1 that you did not say\.\n- Finale:[\s\S]*\n--declared "[^"]*Finale/,
  );

  // Declaring Finale succeeds cleanly (and Opening is cache-skipped since unchanged!)
  const v2 = await buildKitPreview(workDir, {
    name: 'cut-v2',
    declared: 'Finale',
    sent: true,
    told: 'Tightened closing photo and added closing button in Finale.',
    store: d.store,
    project: 'kitfilm',
  });
  assert.equal(v2.parts.find((p) => p.name === 'Opening').skipped, true, 'unchanged Opening should reuse render cache');
  assert.equal(v2.parts.find((p) => p.name === 'Finale').skipped, false, 'changed Finale should re-render');
  assert.equal(v2.diff.declared_ok, true);
  assert.ok(v2.diff.counts.shot_changes >= 2);
  assert.ok(v2.phone.size_bytes < PHONE_MAX_BYTES);

  // 7. Full No-Final-Cut Export (1080p SDR) + frame-by-frame & 0.1 s audio verification against preview!
  const exp = await buildKitExport(workDir, {
    name: 'final-master',
    res: '1080p',
    color: 'sdr',
    preset: 'veryfast',
    previewFile: v2.preview.path,
    verify: true,
    store: d.store,
    project: 'kitfilm',
  });
  assert.ok(fs.existsSync(exp.out_path));
  assert.ok(fs.existsSync(exp.report_path));
  const expProbe = await probeMedia(exp.out_path);
  const expVs = expProbe.streams.find((s) => s.codec_type === 'video');
  assert.equal(Number(expVs.width), 1920);
  assert.equal(Number(expVs.height), 1080);
  assert.equal(exp.verification.ok, true, `export verification failed: ${exp.verification.line}`);
  assert.equal(exp.verification.video.frame_count_match, true);

  // 8. Real-footage helpers (strictly local, non-generative, derived links recorded in cut0)
  const helpersDir = path.join(dir, 'helpers-out');
  const vc = await voiceClean({
    input: clip1,
    output: path.join(helpersDir, 'clip1-clean.mp4'),
    strength: 'gentle',
    store: d.store,
    project: 'kitfilm',
    sourceAsset: videoAsset1.id,
  });
  assert.ok(fs.existsSync(vc.output) && vc.size_bytes > 0);
  assert.ok(vc.derived_link?.observation);

  const stab = await stabilizeClip({
    input: clip1,
    output: path.join(helpersDir, 'clip1-stab.mp4'),
    compareOutput: path.join(helpersDir, 'clip1-stab-compare.mp4'),
    smoothing: 12,
    zoom: 4,
    store: d.store,
    project: 'kitfilm',
    sourceAsset: videoAsset1.id,
  });
  assert.ok(fs.existsSync(stab.output) && stab.size_bytes > 0);
  assert.ok(fs.existsSync(stab.compare.path) && stab.compare.size_bytes > 0);
  assert.ok(stab.derived_link?.observation);

  const vert = await smartVerticalCrop({
    input: clip1,
    output: path.join(helpersDir, 'clip1-9x16.mp4'),
    startS: 0,
    endS: 1.5,
    width: 720,
    height: 1280,
    store: d.store,
    project: 'kitfilm',
    sourceAsset: videoAsset1.id,
  });
  assert.ok(fs.existsSync(vert.output));
  assert.equal(vert.under_30mb, true);
  assert.ok(vert.track.length >= 2, 'should track face boxes smoothly across frames');
  const vertProbe = await probeMedia(vert.output);
  const vertVs = vertProbe.streams.find((s) => s.codec_type === 'video');
  assert.equal(Number(vertVs.width), 720);
  assert.equal(Number(vertVs.height), 1280);
  assert.ok(vert.derived_link?.observation);

  const sheet = await buildContactSheet({
    input: clip1,
    output: path.join(helpersDir, 'contact-sheet.png'),
    cols: 2,
    rows: 2,
    tileW: 240,
  });
  assert.ok(fs.existsSync(sheet.output) && sheet.size_bytes > 0);

  const cropSheet = await buildCropSheet({
    clips: [{ path: clip1, t: 0.2 }, { path: clip2, t: 0.2 }],
    output: path.join(helpersDir, 'crop-sheet.png'),
    cols: 2,
  });
  assert.ok(fs.existsSync(cropSheet.output) && cropSheet.size_bytes > 0);

  const credits = await buildCreditsPhotoTable({
    store: d.store,
    project: 'kitfilm',
    outputJson: path.join(helpersDir, 'table-prints.json'),
    outputSheet: path.join(helpersDir, 'credits-sheet.png'),
    cols: 2,
  });
  assert.equal(credits.photo_count, 1);
  assert.equal(credits.entries[0].face_count, 1);
  assert.ok(fs.existsSync(credits.output_json));
  assert.ok(fs.existsSync(credits.sheet.output));

  // Verify derived_link observations were persisted cleanly as class N (zero host path leaks to agents)
  const derivedRows = d.store.db.prepare("SELECT class, value FROM observations WHERE project = 'kitfilm' AND name = 'media.derived_link'").all();
  assert.equal(derivedRows.length, 3);
  for (const r of derivedRows) assert.equal(r.class, 'N');
});
