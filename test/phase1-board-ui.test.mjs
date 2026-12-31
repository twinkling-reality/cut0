// Phase 1 end-to-end headless Chrome verification at BOTH desktop (1280x800) and phone (390x844) viewports:
// 1. Rule-Gated Review ("Measured notes", "Make this a rule for this film?" scope picker, "Agent-marked intent" badge + approve/override)
// 2. Sent Cuts ledger (--told, phone MP4 size, shot + credits-photo diff)
// 3. Phone-First Tap-to-Note Watch Player (tap video / big thumb button -> pause -> resolve shot -> Keep / Cut / Note / Rule -> saved pin on scrubber)
// 4. People A..H letter labels + 20-card Face Precision Eye-Check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { startTestDaemon, tmpDir, makeMedia, tool, ownerPost, waitFor } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';
import { recordLedger } from './sent-ledger.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function openTab(chrome, url, { width, height, mobile = false }) {
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  tab.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 15000) => {
    for (let i = 0; i < ms / 100; i++) {
      const v = await ev(js).catch(() => null);
      if (v) return v;
      await pause(100);
    }
    throw new Error(`timed out waiting for: ${js}; errors: ${errors.join(' | ')}`);
  };
  return { tab, errors, ev, wait, navigate: (u) => tab.navigate(u), close: () => tab.send('Page.close').catch(() => {}) };
}

test('Phase 1 live board UI works at desktop (1280x800) and phone (390x844) with zero errors', { skip, timeout: 240000 }, async () => {
  const dir = tmpDir('phase1-board-ui');
  const projRoot = path.join(dir, 'film-work');
  const v5 = path.join(projRoot, 'film', 'v5');
  const renders = path.join(projRoot, 'film', 'renders');
  const sent1 = path.join(v5, 'sent', 'film-v1');
  const sent2 = path.join(v5, 'sent', 'film-v2');
  const footage = path.join(dir, 'footage');
  for (const p of [v5, renders, sent1, sent2, footage]) fs.mkdirSync(p, { recursive: true });

  const media = await makeMedia(footage, ['clip30.mp4', 'clip25.mov', 'clip2398.mov', 'still.jpg']);
  const clipFile = media['clip30.mp4'];
  // Use the real synthetic MP4 as the sent phone preview (< 30 MB).
  const phoneMp4 = path.join(renders, 'film-v2-phone.mp4');
  fs.copyFileSync(clipFile, phoneMp4);

  const header = 'kind\trow\tmedia\tfile\tsrc_in\tsrc_out\trec_in\trec_out\tlane\tlevel_db\tkeys\tfade_in\tfade_out\tchannels\tframing\tscale\tpos_x\tpos_y\tcrop_l\tcrop_r\tcrop_t\tcrop_b\tspeed\ttrans_out\trole\tnote';
  const row = (id, sin, sout, rin, rout, note) => [
    'pic', id, 'clip30.mp4', clipFile, sin, sout, rin, rout, 0, -6, '', 0, 0, '', 'fill', 100, 0, 0, 0, 0, 0, 0, 100, 'cut', 'video', note,
  ].join('\t');

  fs.writeFileSync(path.join(v5, 'FILM.tsv'), [
    'part\tfile\tframes\tstarts',
    'Intro\tfilm/renders/film-v2-phone.mp4\t120\t0',
  ].join('\n'));
  fs.writeFileSync(path.join(v5, 'LAST-SENT.txt'), 'film/renders/film-v2-phone.mp4\n');
  fs.writeFileSync(path.join(sent1, 'INTRO.tsv'), [header, row('S1', 0, 3, 0, 72, 'Opening harbor shot')].join('\n'));
  fs.writeFileSync(path.join(sent2, 'INTRO.tsv'), [header, row('S1', 0, 3, 0, 72, 'Opening harbor shot'), row('S2', 3, 5, 72, 120, 'Added close-up')].join('\n'));
  fs.copyFileSync(path.join(sent2, 'INTRO.tsv'), path.join(v5, 'INTRO.tsv'));

  const d = await startTestDaemon('phase1-board-ui', { dataDir: path.join(dir, 'data'), workFolders: false, claudeCode: false, fcpWatch: false });
  const chrome = await launchChrome();
  try {
    const ing = await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage });
    assert.equal(ing.status, 200, ing.text);
    await waitFor(() => d.store.listAssets('demo').length >= 4);
    const assets = d.store.listAssets('demo');
    const assetId = assets.find((a) => a.path?.endsWith('clip30.mp4'))?.id ?? assets[0].id;
    const stillAssetId = assets.find((a) => a.type === 'image')?.id;
    const otherAssets = assets.filter((a) => a.id !== assetId && a.id !== stillAssetId);
    const asset2Id = otherAssets[0].id;
    const asset3Id = otherAssets[1].id;

    // Project format + sent ledger.
    saveProjectFormat(d.store, DAEMON, 'demo', {
      project_root: projRoot,
      manifest: { path: 'film/v5/FILM.tsv' },
      parts_dir: 'film/v5',
      sent_dir: 'film/v5/sent',
      last_sent_file: 'film/v5/LAST-SENT.txt',
      previews_dir: 'film/renders',
      fps: '24',
      delivery: { mode: 'external', tool: 'cut0 kit export' },
    });
    recordLedger(d.store, 'demo', {
      root: projRoot,
      toldByName: {
        'film-v1': 'First rough intro cut.',
        'film-v2': 'Added close-up at 0:03 in Intro.',
      },
    });

    // Seed a scene + branch with duplicate footage (unruled measurement!) and an agent-marked intent range fact.
    const sc = await ownerPost(d, 'scene', { project: 'demo', action: 'add', name: 'Intro' });
    assert.equal(sc.status, 201, sc.text);
    const sceneId = d.store.db.prepare("SELECT id FROM scenes WHERE project = ? AND name = 'Intro'").get('demo')?.id;
    assert.ok(sceneId);
    const br = await tool(d, d.leadToken, 'propose', {
      project: 'demo',
      branches: [{
        scene: sceneId,
        label: 'v2 draft',
        ranges: [`cut0://range/${assetId}/0-2`, `cut0://range/${assetId}/0-2`, `cut0://range/${asset2Id}/0-2`, `cut0://range/${asset3Id}/0-2`],
        why: 'Callback opening twice plus second and third angle',
      }],
      range_facts: [{
        asset: assetId,
        from_s: 0,
        to_s: 2,
        kind: 'intent',
        label: 'intended callback',
        note: 'Intentional repeat for opening motif',
      }],
    });
    assert.equal(br.status, 201, br.text);

    // Batch-relay 3 rules (1 pacing, 1 photos, 1 kept shot candidate).
    const rel = await tool(d, d.leadToken, 'relay', {
      project: 'demo',
      version: 'film-v2',
      verdicts: [
        { text: 'Keep cuts brisk in Intro.', verdict: 'rule', topics: ['pacing'], class: 'D' },
        { text: 'Skip the blurry still.', verdict: 'no', scope: 'item', topics: ['photos'], class: 'D' },
        { text: 'Keep the laugh at 1.0 to 3.0.', verdict: 'yes', topics: ['sound'], origin: `keep:${assetId}:1-3`, class: 'D' },
      ],
    });
    assert.equal(rel.status, 201, rel.text);

    // Find Faces is on; two people come back in thirteen clips and one is seen in a single one, in passing: the
    // letters are for those, the check is of this one.
    await ownerPost(d, 'setting', { project: 'demo', name: 'vision.faces', value: true });
    // The clips themselves are looked through first: what is really in them would else take the place of the two made up here.
    const looked = {};
    await waitFor(() => assets.every((x) => (looked[x.id] = d.store.jobFor('faces', x.id, 'demo')?.status) === 'done'), { timeoutMs: 60000, everyMs: 50 }).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(looked)}`); });
    const faceActor = extractorActor('faces', 'apple-vision');
    const faceRun = d.store.startRun(faceActor, 'demo', { params: { model: 'test-faces' } });
    const vec = (seed) => {
      const f = new Float32Array(128);
      let n = 0;
      for (let i = 0; i < 128; i++) { f[i] = Math.sin((seed + 1) * (i + 1) * 1.37); n += f[i] * f[i]; }
      const inv = 1 / Math.sqrt(n);
      for (let i = 0; i < 128; i++) f[i] *= inv;
      return Buffer.from(f.buffer).toString('base64');
    };
    const probe = extractorActor('probe', 'ffprobe');
    const extraObs = [];
    for (let i = 1; i <= 10; i++) {
      const id = `a20000000000000${String(i).padStart(2, '0')}`;
      d.store.recordAsset(probe, 'demo', {
        id,
        path: path.join(footage, `extra-${i}.mp4`),
        type: 'video',
        probe: { width: 640, height: 360, duration: 3, fps: 30, bytes: 12000 + i },
      });
      extraObs.push({
        name: 'vision.faces',
        about: { asset: id },
        value: {
          dims: 128,
          frames: [0.5, 1.5, 2.5].map((t) => ({ t, faces: [{ box: [0.15, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(1) }, { box: [0.45, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(42) }] })),
        },
        class: 'D',
      });
    }
    d.store.observe(faceRun, [
      {
        name: 'vision.faces',
        about: { asset: assetId },
        value: {
          dims: 128,
          frames: [
            { t: 0.2, faces: [{ box: [0.1, 0.1, 0.2, 0.2], capture_quality: 0.9, print_b64: vec(1) }, { box: [0.4, 0.1, 0.2, 0.2], capture_quality: 0.9, print_b64: vec(42) }] },
            { t: 1.2, faces: [{ box: [0.12, 0.1, 0.2, 0.2], capture_quality: 0.9, print_b64: vec(1) }, { box: [0.42, 0.1, 0.2, 0.2], capture_quality: 0.9, print_b64: vec(42) }] },
            { t: 2.2, faces: [{ box: [0.12, 0.1, 0.2, 0.2], capture_quality: 0.9, print_b64: vec(1) }, { box: [0.42, 0.1, 0.2, 0.2], capture_quality: 0.9, print_b64: vec(42) }] },
            { t: 3.2, faces: [{ box: [0.12, 0.1, 0.2, 0.2], capture_quality: 0.9, print_b64: vec(1) }, { box: [0.42, 0.1, 0.2, 0.2], capture_quality: 0.9, print_b64: vec(42) }] },
          ],
        },
        class: 'D',
      },
      {
        name: 'vision.faces',
        about: { asset: asset2Id },
        value: {
          dims: 128,
          frames: [
            { t: 0.2, faces: [{ box: [0.15, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(1) }, { box: [0.45, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(42) }] },
            { t: 1.2, faces: [{ box: [0.15, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(1) }, { box: [0.45, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(42) }] },
            { t: 2.2, faces: [{ box: [0.15, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(1) }, { box: [0.45, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(42) }] },
          ],
        },
        class: 'D',
      },
      {
        name: 'vision.faces',
        about: { asset: asset3Id },
        value: {
          dims: 128,
          frames: [
            { t: 0.2, faces: [{ box: [0.14, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(1) }, { box: [0.44, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(42) }, { box: [0.72, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(99) }] },
            { t: 1.2, faces: [{ box: [0.14, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(1) }, { box: [0.44, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(42) }, { box: [0.72, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(99) }] },
            { t: 2.2, faces: [{ box: [0.14, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(1) }, { box: [0.44, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(42) }, { box: [0.72, 0.12, 0.22, 0.22], capture_quality: 0.9, print_b64: vec(99) }] },
          ],
        },
        class: 'D',
      },
      {
        name: 'vision.faces',
        about: { asset: stillAssetId },
        value: {
          dims: 128,
          frames: [
            { t: 0, faces: [{ box: [0.6, 0.2, 0.18, 0.22], capture_quality: 0.9, print_b64: vec(99) }] },
          ],
        },
        class: 'D',
      },
      ...extraObs,
    ]);

    // 1. Desktop (1280x800): sign in via one-time bootstrap code, Review, Sent, Breakdown!
    const base = new URL(d.bootstrap).origin;
    const desktop = await openTab(chrome, d.bootstrap, { width: 1280, height: 800, mobile: false });
    await desktop.wait("return !!document.querySelector('.frame-views')");
    // Open Review -> verify Measured notes, Agent-marked intent badge, and Make this a rule action!
    await desktop.navigate(`${base}/?project=demo&view=review`);
    await desktop.wait("return !!document.querySelector('.pg-groups .grp-row[data-row^=\"measured:\"]')");
    await desktop.ev("document.querySelector('.pg-groups .grp-row[data-row^=\"measured:\"]').click();");
    await desktop.wait("return !!document.querySelector('[data-testid=agent-intent-badge]')");
    const intentText = await desktop.ev("return document.querySelector('[data-testid=agent-intent-badge]').textContent;");
    assert.match(intentText, /Agent-marked intent/i);
    // Override the intent mark so the duplicate clip becomes an unruled suggestion!
    await desktop.ev("document.querySelector('[data-intent-override]').click();");
    await desktop.wait("return !!document.querySelector('[data-testid=make-rule-btn]')");
    await desktop.ev("document.querySelector('[data-testid=make-rule-btn]').click();");
    await desktop.wait("return !!document.querySelector('[data-testid=save-suggested-rule]')");
    await desktop.ev("document.querySelector('[data-testid=save-suggested-rule]').click();");
    await waitFor(() => d.store.db.prepare("SELECT COUNT(*) AS c FROM checks WHERE project = ? AND status = 'standing'").get('demo').c >= 1, 8000);

    // Open Sent Cuts view at desktop (1280x800) -> verify timeline, --told, phone size, and diff!
    await desktop.navigate(`${base}/?project=demo&view=sent`);
    await desktop.wait("return document.querySelectorAll('.sn-card').length === 2 && !!document.querySelector('[data-testid=sent-diff-panel] .sn-change-row')");
    const sentText = await desktop.ev("return document.querySelector('.sn-view').textContent;");
    assert.match(sentText, /Added close-up at 0:03 in Intro/);
    assert.match(sentText, /film-v2/);
    assert.match(sentText, /S2/);

    // Footage, People: the first one's letter is given while they are named; then Settings, Analysed: the strangers are checked.
    await desktop.navigate(`${base}/?project=demo&view=breakdown`);
    await desktop.wait("return !!document.querySelector('.footage-page [data-command=name]')");
    await desktop.ev("document.querySelector('.footage-page [data-command=name]').click();");
    await desktop.wait("return !!document.querySelector('[data-testid=person-letters]')");
    await desktop.ev("document.querySelector('[data-letter=A]').click();");
    await desktop.wait("return !!document.querySelector('[data-letter=A].on')");
    await desktop.navigate(`${base}/?project=demo&view=settings`);
    await desktop.wait("return !!document.querySelector('.pg-groups .grp-strip[data-section=analysed]')");
    await desktop.ev("document.querySelector('.pg-groups .grp-strip[data-section=analysed]').click();");
    await desktop.wait("return !!document.querySelector('.st-row[data-row=strangers]')");
    await desktop.ev("document.querySelector('.st-row[data-row=strangers]').click();");
    await desktop.wait("return document.querySelector('.st-row.chosen')?.dataset.row === 'strangers'");
    await desktop.ev("document.querySelector('.settings-page [data-command=change]').click();");
    await desktop.wait("return !!document.querySelector('[data-testid=face-sample-card]')");
    await desktop.ev("document.querySelector('[data-vote=stranger]').click();");
    await desktop.wait("return !!document.querySelector('[data-testid=save-face-precision]')");
    await desktop.ev("document.querySelector('[data-testid=save-face-precision]').click();");
    await desktop.wait("return !!document.querySelector('[data-testid=saved-precision]')");

    assert.deepEqual(desktop.errors, [], `desktop JS errors: ${desktop.errors.join(' | ')}`);

    // 2. Mobile Phone Viewport (390x844): Watch Player tap-to-note flow + Sent Cuts + Phone Dock!
    await desktop.tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await desktop.navigate(`${base}/?project=demo&view=watch&version=film-v2`);
    await desktop.wait("return !!document.querySelector('[data-testid=tap-to-note-btn]') && !!document.querySelector('[data-testid=watch-video]')");

    // Check mobile viewport fit: zero horizontal overflow and touch-friendly thumb button (>= 48px)!
    const mobileMetrics = await desktop.ev(`
      const thumb = document.querySelector('[data-testid=tap-to-note-btn]').getBoundingClientRect();
      const dock = document.querySelector('[data-testid=phone-dock]');
      return {
        scrollW: document.documentElement.scrollWidth,
        innerW: innerWidth,
        thumbH: thumb.height,
        dockVisible: dock ? getComputedStyle(dock).display !== 'none' : false,
      };
    `);
    assert.ok(mobileMetrics.scrollW <= mobileMetrics.innerW + 2, `mobile overflow: ${JSON.stringify(mobileMetrics)}`);
    assert.ok(mobileMetrics.thumbH >= 48, `thumb button must be >=48px tall, got ${mobileMetrics.thumbH}`);
    assert.equal(mobileMetrics.dockVisible, true, 'phone dock should be visible at 390x844');

    // Seek video to 3.5s (which falls on row S2 "Added close-up"), tap big thumb button, verify shot resolution, and save a Note + Keep shot!
    await desktop.ev("const v = document.querySelector('[data-testid=watch-video]'); if (v) v.currentTime = 3.5;");
    await pause(150);
    await desktop.ev("document.querySelector('[data-testid=tap-to-note-btn]').click();");
    await desktop.wait("return (document.querySelector('[data-testid=resolved-shot]')?.textContent || '').includes('Row S2')");

    // Save a Note at 3.5s
    await desktop.ev(`
      const ta = document.querySelector('[data-testid=watch-note-input]');
      ta.value = 'Love this close-up timing.';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-testid=watch-save-btn]').click();
    `);
    await desktop.wait("return (document.querySelector('[data-testid=watch-pin-count]')?.textContent || '').startsWith('1 saved pin')");

    // Switch chip to Keep shot and save!
    await desktop.ev("document.querySelector('[data-chip=keep]').click();");
    await pause(100);
    await desktop.ev("document.querySelector('[data-testid=watch-save-btn]').click();");
    await desktop.wait("return (document.querySelector('[data-testid=watch-pin-count]')?.textContent || '').startsWith('2 saved pins')");

    // Switch chip to Cut / No and Rule and save both!
    await desktop.ev("document.querySelector('[data-chip=cut]').click();");
    await pause(100);
    await desktop.ev("document.querySelector('[data-testid=watch-save-btn]').click();");
    await desktop.wait("return (document.querySelector('[data-testid=watch-pin-count]')?.textContent || '').startsWith('3 saved pins')");

    await desktop.ev("document.querySelector('[data-chip=rule]').click();");
    await pause(100);
    await desktop.ev("document.querySelector('[data-testid=watch-save-btn]').click();");
    await desktop.wait("return (document.querySelector('[data-testid=watch-pin-count]')?.textContent || '').startsWith('4 saved pins')");

    // Verify 4 saved pin dots rendered on the scrubber AND all 4 owner-signed records exist in the store!
    const pinDots = await desktop.ev("return document.querySelectorAll('.wp-pin').length;");
    assert.equal(pinDots, 4, 'scrubber should show 4 saved pin dots');
    const ownerPrecs = d.store.listPrecedents({ project: 'demo' }).filter((p) => p.voice === 'owner');
    const noteMatch = ownerPrecs.find((p) => p.kind === 'note' && /Love this close-up timing/.test(p.words?.text ?? p.text ?? ''));
    assert.ok(noteMatch, `owner-signed watch note persisted; got: ${JSON.stringify(ownerPrecs.map((p) => ({ kind: p.kind, text: p.words?.text ?? p.text, origin: p.origin })))}`);
    assert.ok(ownerPrecs.some((p) => p.kind === 'pick' && String(p.origin ?? '').startsWith('watch:film-v2:')), 'owner-signed keep shot persisted');
    assert.ok(ownerPrecs.some((p) => p.kind === 'rejection' && p.scope === 'item' && String(p.origin ?? '').startsWith('watch:film-v2:')), 'owner-signed cut/no persisted without widening');
    assert.ok(ownerPrecs.some((p) => p.kind === 'rule' && p.scope === 'rule' && String(p.origin ?? '').startsWith('watch:film-v2:')), 'owner-signed watch rule persisted');

    // Reload Watch Player at 390x844 and verify all 4 saved pins reload cleanly from cut0's log!
    await desktop.navigate(`${base}/?project=demo&view=watch&version=film-v2`);
    await desktop.wait("return (document.querySelector('[data-testid=watch-pin-count]')?.textContent || '').startsWith('4 saved pins')");
    assert.equal(await desktop.ev("return document.querySelectorAll('.wp-pin').length;"), 4, 'all 4 saved pins persist across reload');

    // Check Sent Cuts on 390x844 phone viewport: zero horizontal overflow!
    await desktop.navigate(`${base}/?project=demo&view=sent`);
    await desktop.wait("return document.querySelectorAll('.sn-card').length === 2");
    const sentMobileW = await desktop.ev("return { scrollW: document.documentElement.scrollWidth, innerW: innerWidth };");
    assert.ok(sentMobileW.scrollW <= sentMobileW.innerW + 2, `sent view mobile overflow: ${JSON.stringify(sentMobileW)}`);

    assert.deepEqual(desktop.errors, [], `mobile JS errors: ${desktop.errors.join(' | ')}`);
    await desktop.close();
  } finally {
    await chrome.close();
    await d.stop();
  }
});
