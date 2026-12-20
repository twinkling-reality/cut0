import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, startTestDaemon, makeMedia, request, board, boardGet, ownerPost, bearer, mint, tool } from './helpers.mjs';
import { openStore, DAEMON, OWNER, extractorActor, agentActor } from '../src/store.mjs';
import { contentId } from '../src/media.mjs';
import { storyOf } from '../src/story.mjs';
import { assembleBeatFit } from '../src/assemble.mjs';
import { boardFind } from '../src/board-find.mjs';
import { projectReferences } from '../src/reference-metrics.mjs';
import { reviewVersion } from '../src/critic.mjs';

const readUri = (d, token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });

function readFirstSseWaiting(d, project) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${d.origin}/api/owner/stream?project=${encodeURIComponent(project)}`, { headers: board(d) }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buf += chunk;
        const blocks = buf.split('\n\n');
        buf = blocks.pop() ?? '';
        for (const block of blocks) {
          let ev = null;
          let data = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (ev === 'waiting' && data) {
            req.destroy();
            resolve(JSON.parse(data));
            return;
          }
        }
      });
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

test('A database from before tags, queued previews and planned parts upgrades cleanly on openStore with intact hash chain and deterministic rebuildViews', async () => {
  const dir = tmpDir('phase3-upgrade');
  const dbPath = path.join(dir, 'cut0.db');
  const key = crypto.randomBytes(32);

  // 1. Seed a valid chained database, then close it.
  let store = openStore(dbPath, { key });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const laneA = agentActor('editor-a', { tool: 'test', version: '1' });
  const musicEnv = extractorActor('music', 'cut0-music', '1');
  const segEnv = extractorActor('segment', 'cut0-seg', '1');

  store.createProject(DAEMON, { id: 'reel', title: 'Legacy Film' });
  store.recordAsset(probe, 'reel', { id: 'a1111111111111111', path: '/tmp/legacy-a.mp4', type: 'video', probe: { duration: 10, rate: '30', width: 1920, height: 1080 } });
  store.recordAsset(probe, 'reel', { id: 'a2222222222222222', path: '/tmp/legacy-song.wav', type: 'audio', probe: { duration: 10, channels: 2, sample_rate: 48000 } });
  const rMusic = store.startRun(musicEnv, 'reel', { asset: 'a2222222222222222' });
  store.observe(rMusic, [{ name: 'music.beats', about: { asset: 'a2222222222222222' }, value: { bpm: 120, beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4], downbeats: [0, 2, 4] } }]);
  const rSeg = store.startRun(segEnv, 'reel', {});
  store.observe(rSeg, [{ name: 'segment.moment', about: { asset: 'a1111111111111111', in: 0, out: 4 }, value: { motion: 0.7, loudness: -12, speech: 0.1 } }]);

  const br = store.addBranch(laneA, 'reel', {
    scene: 'Opening',
    label: 'Legacy cut',
    rationale: 'Opening cut before upgrade',
    ranges: [{ asset: 'a1111111111111111', in: 0, out: 4 }],
  });
  const brId = br.id ?? br.ref;
  store.setVersionState(laneA, 'reel', { branch: brId, state: 'building', held: 'Needs owner choice' });
  store.close();

  // 2. Downgrade SQLite schema directly to mimic the main tables of an older cut0 (no asset_tags, no preview_queue,
  //    no branch_states.held_options/held_by/held_time/hold_response/declined_event, no scenes.planned_after).
  const raw = new DatabaseSync(dbPath);
  raw.exec(`
    DROP TABLE IF EXISTS asset_tags;
    DROP TABLE IF EXISTS preview_queue;
    DROP TABLE IF EXISTS branch_states;
    CREATE TABLE branch_states (
      branch TEXT PRIMARY KEY,
      project TEXT NOT NULL,
      state TEXT,
      built_s REAL,
      row INTEGER,
      held TEXT,
      owner_event INTEGER,
      event INTEGER NOT NULL
    );
    DROP TABLE IF EXISTS scenes;
    CREATE TABLE scenes (
      id TEXT NOT NULL,
      project TEXT NOT NULL,
      name TEXT NOT NULL,
      key TEXT NOT NULL,
      parent TEXT,
      position INTEGER,
      status TEXT NOT NULL DEFAULT 'live',
      cut TEXT,
      made TEXT NOT NULL,
      ended TEXT,
      class TEXT NOT NULL DEFAULT 'D',
      event INTEGER NOT NULL,
      role TEXT,
      role_owner_event INTEGER,
      line TEXT,
      line_owner_event INTEGER,
      PRIMARY KEY (project, id)
    );
  `);
  raw.close();

  // 3. Reopen with current openStore: ensureSchema must migrate & rebuild cleanly.
  store = openStore(dbPath, { key });
  try {
    assert.equal(store.verifyChain().ok, true);
    assert.deepEqual(store.rebuildViews().changed, []);

    // All new columns & tables exist and work immediately on upgraded DB.
    const brCols = store.db.prepare('PRAGMA table_info(branch_states)').all().map((c) => c.name);
    for (const col of ['held_options', 'held_by', 'held_time', 'hold_response', 'declined_event']) {
      assert.ok(brCols.includes(col), `missing migrated column branch_states.${col}`);
    }
    const scCols = store.db.prepare('PRAGMA table_info(scenes)').all().map((c) => c.name);
    assert.ok(scCols.includes('planned_after'), 'missing migrated column scenes.planned_after');

    // Exercise the newer APIs on the upgraded DB.
    store.setVersionState(laneA, 'reel', {
      branch: brId,
      held: 'Pick opening pacing',
      held_options: [
        { id: 'fast', label: 'Fast intro', note: 'Secret fast note', recommended: true },
        { id: 'slow', label: 'Slow intro' },
      ],
    });
    const st = storyOf(store, 'reel', { reader: { owner: true, seen: () => true, shown: () => true } });
    assert.ok(st.film.children.length >= 1);
    const assembled = assembleBeatFit(store, 'reel', { song: 'a2222222222222222', endS: 4 });
    assert.ok(assembled.shots.length >= 1);
    assert.ok(Array.isArray(boardFind(store, new URLSearchParams({ project: 'reel', q: 'Legacy' })).hits));
    assert.equal(projectReferences(store, 'reel').references.length, 0);
    assert.equal(reviewVersion(store, 'reel', brId).verdict, 'pass');
    assert.equal(store.verifyChain().ok, true);
    assert.deepEqual(store.rebuildViews().changed, []);
  } finally {
    store.close();
  }
});

test('SQLite triggers enforce owner-only event kinds and refuse forged agent/daemon inserts', () => {
  const dir = tmpDir('phase3-triggers');
  const dbPath = path.join(dir, 'cut0.db');
  const store = openStore(dbPath, { key: crypto.randomBytes(32) });
  try {
    store.createProject(DAEMON, { id: 'reel', title: 'Trigger Test' });
    const head = store.head();

    const insert = store.db.prepare(
      'INSERT INTO events (time, schema, kind, project, actor, actor_type, derived_from, class, payload, prev, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const kind of ['version_hold', 'asset_tag', 'project_title']) {
      for (const [actor, actorType] of [['forged', 'agent'], ['cut0.daemon', 'daemon'], ['cut0.probe', 'extractor']]) {
        assert.throws(() => {
          insert.run(new Date().toISOString(), 1, kind, 'reel', actor, actorType, '[]', 'D', '{}', head.hash, 'f'.repeat(64));
        }, /owner|kind|event/i, `${kind} by ${actorType} must be refused by trigger`);
      }
    }

    // Unknown event kind refused by events_kinds trigger.
    assert.throws(() => {
      insert.run(new Date().toISOString(), 1, 'forged_unknown_kind', 'reel', OWNER.actor, 'owner', '[]', 'D', '{}', head.hash, 'e'.repeat(64));
    }, /kind|event/i);
  } finally {
    store.close();
  }
});

test('Adversarial blind-audition, cross-project hold ops, alias holds, and bound-token 404 parity', async () => {
  const dir = tmpDir('phase3-adversarial');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'tone.wav']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;
  const idSong = (await contentId(media['tone.wav'])).id;
  const idLibA = 'a0000aaaa1111bbbb';

  const d = await startTestDaemon('phase3-adv-d');
  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    d.store.createProject(DAEMON, { id: 'other', title: 'Other' });
    // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
    assert.equal((await ownerPost(d, 'setting', { project: 'reel', name: 'reasons.before_pick', value: false })).status, 201);
    const probe = extractorActor('probe', 'ffprobe', 'test');
    const fcpEnv = extractorActor('fcp', 'cut0-fcp', '1');
    const segEnv = extractorActor('segment', 'cut0-seg', '1');
    const musicEnv = extractorActor('music', 'cut0-music', '1');
    const faceEnv = extractorActor('faces', 'cut0-faces', '1');

    d.store.recordAsset(probe, 'reel', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'reel', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 10, rate: '30', width: 1920, height: 1080 } });
    d.store.recordAsset(probe, 'reel', { id: idSong, path: media['tone.wav'], type: 'audio', probe: { duration: 10, channels: 2, sample_rate: 48000 } });
    d.store.recordAsset(fcpEnv, 'reel', { id: idLibA, path: 'fcp://lib/event/clipA', reference: true, type: 'video', probe: { duration: 10, rate: '30' } });
    const rFcp = d.store.startRun(fcpEnv, 'reel', {});
    d.store.observe(rFcp, [{ name: 'fcp.file', about: { asset: idLibA }, value: { asset: idA } }]);

    const rMusic = d.store.startRun(musicEnv, 'reel', { asset: idSong });
    d.store.observe(rMusic, [{ name: 'music.beats', about: { asset: idSong }, value: { bpm: 120, beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4], downbeats: [0, 2, 4] } }]);
    const rSeg = d.store.startRun(segEnv, 'reel', {});
    d.store.observe(rSeg, [
      { name: 'segment.moment', about: { asset: idA, in: 0, out: 4 }, value: { motion: 0.9, loudness: -10, speech: 0.2 } },
      { name: 'segment.moment', about: { asset: idB, in: 0, out: 4 }, value: { motion: 0.6, loudness: -14, speech: 0.1 } },
    ]);
    const rFace = d.store.startRun(faceEnv, 'reel', {});
    d.store.observe(rFace, [
      { name: 'vision.face_cluster', about: { asset: idA, in: 1, out: 2 }, value: { embedding: [1, 0, 0, 0] } },
      { name: 'vision.face_cluster', about: { asset: idB, in: 1, out: 2 }, value: { embedding: [0, 1, 0, 0] } },
    ]);
    assert.equal((await ownerPost(d, 'setting', { project: 'reel', name: 'vision.faces', value: true })).status, 201);

    // 1. Blind audition probe: secret branch why + secret held_options note/recommended never leak.
    const tokA = await mint(d, 'edit-a', ['read', 'propose']);
    const tokB = await mint(d, 'edit-b', ['read', 'propose']);
    const prop1 = await tool(d, tokA, 'propose', {
      project: 'reel',
      branches: [{
        scene: 'Beach',
        label: 'Cut A',
        direction: 'Fast beach pace',
        why: 'TOPSECRET_WHY_ALPHA_999',
        ranges: [{ asset: idB, in: 0, out: 2 }],
      }],
    });
    assert.equal(prop1.status, 201, prop1.text);
    const brA = prop1.json.records.branches[0];

    const prop2 = await tool(d, tokB, 'propose', {
      project: 'reel',
      branches: [{
        scene: 'Beach',
        label: 'Cut B',
        direction: 'Calm beach pace',
        why: 'TOPSECRET_WHY_BETA_888',
        ranges: [{ asset: idB, in: 2, out: 4 }],
      }],
    });
    assert.equal(prop2.status, 201, prop2.text);
    const brB = prop2.json.records.branches[0];

    const holdRes = await tool(d, tokA, 'propose', {
      project: 'reel',
      version_states: [{
        branch: brA,
        held: 'Waiting on owner music choice',
        held_options: [
          { id: 'opt1', label: 'Keep waves', note: 'TOPSECRET_HOLD_NOTE_777', recommended: true },
          { id: 'opt2', label: 'Mute waves', note: 'TOPSECRET_HOLD_NOTE_666' },
        ],
      }],
    });
    assert.equal(holdRes.status, 201, holdRes.text);

    // Neither secret why nor secret held_options note leaks in /api/board/find.
    for (const secret of ['TOPSECRET_WHY_ALPHA_999', 'TOPSECRET_WHY_BETA_888', 'TOPSECRET_HOLD_NOTE_777', 'TOPSECRET_HOLD_NOTE_666']) {
      const f = await boardGet(d, `/api/board/find?project=reel&q=${encodeURIComponent(secret)}`);
      assert.equal(f.status, 200);
      assert.equal(f.json.hits.length, 0, `blind-audition leak in /api/board/find for ${secret}`);
    }

    // Peer agent reading cut0://branch/brA sees no why (blind audition).
    const peerRead = await readUri(d, tokB, `cut0://branch/${brA}`);
    assert.equal(peerRead.status, 200);
    assert.ok(peerRead.json.why === undefined || peerRead.json.why === null);
    assert.ok(!peerRead.text.includes('TOPSECRET_WHY_ALPHA_999'));

    // Live SSE waiting.held strips note and recommended from held_options!
    const waiting = await readFirstSseWaiting(d, 'reel');
    assert.ok(waiting.held.length === 1);
    assert.equal(waiting.held[0].branch, brA);
    assert.equal(waiting.held[0].held_options.length, 2);
    for (const o of waiting.held[0].held_options) {
      assert.equal(o.note, undefined, 'held_options.note stripped in SSE waiting.held');
      assert.equal(o.recommended, undefined, 'held_options.recommended stripped in SSE waiting.held');
    }

    // 2. Cross-project and invalid hold ops refused cleanly.
    const crossHold = await ownerPost(d, 'hold_answer', { project: 'other', branch: brA, text: 'wrong project' });
    assert.equal(crossHold.status, 404);
    const badOpt = await ownerPost(d, 'hold_answer', { project: 'reel', branch: brA, option: 'nonexistent' });
    assert.equal(badOpt.status, 422);
    const notHeld = await ownerPost(d, 'hold_lift', { project: 'reel', branch: brB });
    assert.equal(notHeld.status, 409);

    // 3. Pure bidirectional fcp.file alias hold: holding ONLY idLibA (never idA directly) MUST gate idA across moments, faces, and assemble!
    d.store.hold(DAEMON, { asset: idLibA, hold: true, project: 'reel' });

    const mom = await readUri(d, tokA, 'cut0://moments/reel');
    assert.equal(mom.status, 200);
    assert.ok(mom.json.moments.every((m) => m.asset !== idA), 'alias-held asset excluded from moments');

    const fac = await readUri(d, tokA, 'cut0://faces/reel');
    assert.equal(fac.status, 200);
    assert.ok(fac.json.clusters.every((c) => !c.assets.includes(idA)), 'alias-held asset excluded from faces');

    const asm = await readUri(d, tokA, `cut0://assemble/reel/${idSong}?end_s=4`);
    assert.equal(asm.status, 200);
    assert.ok(asm.json.shots.every((s) => s.asset !== idA), 'alias-held asset excluded from assemble');

    // 4. Bound-token 404 parity matrix across all the newer cut0:// resources.
    const boundTok = d.store.mintToken(DAEMON, { lane: 'other-run', scopes: ['read'], budget: { project: 'other' } }).token;
    const templates = [
      (p) => `cut0://moments/${p}`,
      (p) => `cut0://resolve/${p}/film?t=0`,
      (p) => `cut0://references/${p}`,
      (p) => `cut0://critic/${p}/film`,
      (p) => `cut0://faces/${p}`,
      (p) => `cut0://assemble/${p}/${idSong}`,
      (p) => `cut0://continuity/${p}`,
    ];
    for (const makeUri of templates) {
      const a = await readUri(d, boundTok, makeUri('reel'));
      const b = await readUri(d, boundTok, makeUri('does-not-exist'));
      assert.equal(a.status, 404, `expected 404 for cross-project ${makeUri('reel')}, got ${a.status}`);
      assert.equal(b.status, 404, `expected 404 for missing ${makeUri('does-not-exist')}, got ${b.status}`);
    }
  } finally {
    await d.stop();
  }
});
