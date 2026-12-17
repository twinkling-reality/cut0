// Tests for Screen Needs B1 + B5:
// - FCP library reads always record project and event names as Class P fcp.name for the owner
//   (never leaking to agents while share.private is off), refreshing automatically on library read.
// - GET /api/board/film returns real project names, event names, and suggested.parts / parts_op.
// - Final Cut projects from database-only automatic backup reads resolve playable cut0 files via
//   prior fcp.file / (basename, size) fallback so POST /api/board/stills returns ready (not
//   "none: not in cut0") and POST /api/board/preview renders a playable MP4.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, board, boardGet, request, bearer, mint, waitFor } from './helpers.mjs';
import { makeLibrary, IDS, NAMES } from './fcp-library.mjs';
import { sequenceAssetId } from '../src/fcp/connector.mjs';

const boardPost = (d, p, body) => request(`${d.api}${p}`, { method: 'POST', headers: board(d), body });

test('FCP project/event names always populate for owner (Class P gated for agents) and database-only backup sequences render stills and previews', async () => {
  const dir = tmpDir('fcp-stills-playback');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'still.jpg']);
  const liveBundle = path.join(dir, 'Live.fcpbundle');
  makeLibrary(liveBundle, { media: { m1: media['clip30.mp4'], m2: media['clip25.mov'], still: media['still.jpg'] } });

  // Database-only automatic backup (v2, with originalMediaRep rows + empty Original Media folder,
  // matching real Final Cut Pro automatic backups).
  const backupRoot = path.join(dir, 'Backups');
  const backupBundle = path.join(backupRoot, 'Live', '20261217_1200_EST.fcpbundle');
  makeLibrary(backupBundle, { v2: true, backupDate: '2026-12-17T17:00:00Z', media: { m1: media['clip30.mp4'], m2: media['clip25.mov'], still: media['still.jpg'] } });
  for (const ent of fs.readdirSync(backupBundle, { withFileTypes: true })) {
    const om = path.join(backupBundle, ent.name, 'Original Media');
    if (ent.isDirectory() && fs.existsSync(om)) {
      for (const f of fs.readdirSync(om)) fs.unlinkSync(path.join(om, f));
    }
  }

  const d = await startTestDaemon('fcp-stills-d', { dataDir: path.join(dir, 'data'), fcpWait: { quiet: 0, settle: 0 } });
  try {
    // 1. Import live bundle (share.private is OFF by default!).
    const r1 = await request(`${d.api}/api/import/fcp`, {
      method: 'POST', headers: bearer(d.leadToken), body: { project: 'film', bundle: liveBundle },
    });
    assert.equal(r1.status, 201, r1.text);
    assert.equal(r1.json.files.found >= 2, true, r1.text);

    // Wait for auto-ingested media proxy/poster jobs to finish.
    await waitFor(() => {
      const jobs = d.store.listJobs({ project: 'film', limit: 200 });
      return jobs.length > 0 && jobs.every((j) => j.status === 'done' || j.status === 'failed' || j.status === 'skipped');
    }, 30000);

    // 2. Owner sees real project name, event name, and suggested.parts with versions even though share.private is OFF.
    const seqId = sequenceAssetId(IDS.project);
    const ownerFilm = await boardGet(d, '/api/board/film?project=film');
    assert.equal(ownerFilm.status, 200, ownerFilm.text);
    const proj = ownerFilm.json.projects.find((p) => p.sequence === seqId);
    assert.ok(proj, 'project sequence present');
    assert.equal(proj.name, NAMES.project);
    assert.equal(proj.event, NAMES.event);
    assert.ok(Array.isArray(ownerFilm.json.suggested?.parts) && ownerFilm.json.suggested.parts.length >= 1, 'suggested.parts populated');
    assert.equal(ownerFilm.json.suggested.parts_op.op, 'film');

    // Agent sees ZERO project/event names while share.private is OFF!
    const agTok = await mint(d, 'editor-a', ['read']);
    const agFilm = await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://film/film')}`, { headers: bearer(agTok) });
    assert.equal(agFilm.status, 200, agFilm.text);
    assert.ok(!agFilm.text.includes(NAMES.project), 'project name withheld from agent while share.private is off');
    assert.ok(!agFilm.text.includes(NAMES.event), 'event name withheld from agent while share.private is off');

    // 3. Now import the database-only automatic backup (even with an empty Original Media dir).
    for (const ent of fs.readdirSync(backupBundle, { withFileTypes: true })) {
      if (ent.isDirectory() && fs.existsSync(path.join(backupBundle, ent.name, 'CurrentVersion.fcpevent'))) {
        fs.mkdirSync(path.join(backupBundle, ent.name, 'Original Media'), { recursive: true });
      }
    }
    const r2 = await request(`${d.api}/api/import/fcp`, {
      method: 'POST', headers: bearer(d.leadToken),
      body: { project: 'film', backups: { root: backupRoot, library: 'Live' } },
    });
    assert.equal(r2.status, 201, r2.text);
    assert.equal(r2.json.unchanged, false);
    assert.ok(r2.json.files.found >= 2, `expected automatic backup to carry forward file links, got ${JSON.stringify(r2.json.files)}`);

    // Owner still sees real project and event names after the backup read!
    const ownerFilm2 = await boardGet(d, '/api/board/film?project=film');
    assert.equal(ownerFilm2.status, 200);
    const proj2 = ownerFilm2.json.projects.find((p) => p.sequence === seqId);
    assert.equal(proj2.name, NAMES.project);
    assert.equal(proj2.event, NAMES.event);

    // 4. POST /api/board/stills for the Final Cut sequence from the backup read MUST become ready (NOT "none: not in cut0")!
    let stillStatus = null;
    let stillObj = null;
    for (let i = 0; i < 40; i++) {
      const sr = await boardPost(d, '/api/board/stills', {
        stills: [{ project: 'film', recipe: 'range', of: { asset: seqId, in: 0, out: 4 } }],
        focus: true,
      });
      assert.equal(sr.status, 200, sr.text);
      stillObj = sr.json.stills[0];
      stillStatus = stillObj?.status;
      if (stillStatus === 'ready' || stillStatus === 'none' || stillStatus === 'failed') break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(stillStatus, 'ready', `expected Final Cut project still to be ready, got ${JSON.stringify(stillObj)}`);
    assert.ok(stillObj.url, 'ready still carries signed URL');

    // 5. POST /api/board/preview for the Final Cut sequence renders a playable MP4!
    const pr0 = await boardPost(d, '/api/board/preview', {
      project: 'film', recipe: 'range', of: { asset: seqId, in: 0, out: 3 },
    });
    assert.ok(pr0.status === 200 || pr0.status === 201 || pr0.status === 202, pr0.text);
    const pid = pr0.json.id;
    let pView = pr0.json;
    for (let i = 0; i < 60 && pView.status !== 'ready' && pView.status !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const g = await boardGet(d, `/api/board/preview/${pid}`);
      pView = g.json;
    }
    assert.equal(pView.status, 'ready', `expected Final Cut preview ready, got ${JSON.stringify(pView)}`);
    assert.ok(pView.url, 'ready preview carries playable URL');
  } finally {
    await d.stop();
  }
});
